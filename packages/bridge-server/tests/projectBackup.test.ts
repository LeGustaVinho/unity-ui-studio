import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createBlankProject,
  createScreenDocument,
  type UIStudioProject,
} from '@unity-ui-studio/schema';
import {
  createBridgeServer,
  DEFAULT_BACKUP_INTERVAL_MS,
  DEFAULT_MAX_SNAPSHOTS_PER_PROJECT,
  getDefaultBackupsRootDir,
  isBackupDirIsolatedFromPersistence,
  LocalProjectStore,
  ProjectBackupManager,
} from '../src/server.js';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
});

describe('ProjectBackupManager (rotating async backups outside persistence)', () => {
  it('resolves cross-platform OS backup directories outside persistence and rejects overlapping paths', () => {
    expect(DEFAULT_BACKUP_INTERVAL_MS).toBe(5 * 60 * 1000);
    expect(DEFAULT_MAX_SNAPSHOTS_PER_PROJECT).toBe(12);

    expect(
      getDefaultBackupsRootDir(
        'win32',
        { LOCALAPPDATA: 'C:\\Users\\Alice\\AppData\\Local' },
        'C:\\Users\\Alice'
      )
    ).toBe('C:\\Users\\Alice\\AppData\\Local\\unity-ui-studio\\backups');

    expect(
      getDefaultBackupsRootDir('darwin', {}, '/Users/alice')
    ).toBe('/Users/alice/Library/Application Support/unity-ui-studio/backups');

    expect(
      getDefaultBackupsRootDir(
        'linux',
        { XDG_DATA_HOME: '/home/alice/.local/share' },
        '/home/alice'
      )
    ).toBe('/home/alice/.local/share/unity-ui-studio/backups');

    const persistRoot = path.resolve(os.tmpdir(), 'uistudio-persist-check');
    const insidePersist = path.join(persistRoot, '_backups');
    const outsidePersist = path.resolve(os.tmpdir(), 'uistudio-backups-outside');

    expect(
      isBackupDirIsolatedFromPersistence(insidePersist, [persistRoot])
    ).toBe(false);
    expect(
      isBackupDirIsolatedFromPersistence(persistRoot, [persistRoot])
    ).toBe(false);
    expect(
      isBackupDirIsolatedFromPersistence(outsidePersist, [persistRoot])
    ).toBe(true);

    // Manager falls back to OS default if configured inside projectsRoot
    const mgr = new ProjectBackupManager({
      getStore: () => null,
      getProjectsRoot: () => persistRoot,
      backupsRootDir: insidePersist,
    });
    const effective = mgr.getBackupsRootDir();
    expect(isBackupDirIsolatedFromPersistence(effective, [persistRoot])).toBe(true);
  });

  it('rotates strictly at 12 snapshots per project independently and skips unchanged ticks', async () => {
    const projectsRoot = await makeTempDir('uistudio-proj-');
    const backupsRoot = await makeTempDir('uistudio-bkp-');
    const store = new LocalProjectStore(projectsRoot);
    const mgr = new ProjectBackupManager({
      getStore: () => store,
      getProjectsRoot: () => projectsRoot,
      backupsRootDir: backupsRoot,
      maxSnapshotsPerProject: 12,
    });

    let projA = createBlankProject('Project Alpha');
    let projB = createBlankProject('Project Beta');
    projA = await store.saveProject(projA);
    projB = await store.saveProject(projB);

    const createdIdsA: string[] = [];
    for (let i = 1; i <= 15; i++) {
      const next: UIStudioProject = {
        ...projA,
        name: `Project Alpha Rev ${i}`,
      };
      projA = await store.saveProject(next);
      // Small delay so createdAt timestamps are strictly ordered
      await new Promise((r) => setTimeout(r, 4));
      const res = await mgr.createSnapshot(projA.id, { trigger: 'interval' });
      expect(res.status).toBe('created');
      if (res.status === 'created') {
        createdIdsA.push(res.snapshot.snapshotId);
      }
    }

    // Idle ticks without changes must NOT create duplicate snapshots or evict real history
    const unchanged = await mgr.createSnapshot(projA.id, { trigger: 'interval' });
    expect(unchanged.status).toBe('skipped-unchanged');

    // Project B has its own independent 12-slot rotating pool
    for (let i = 1; i <= 3; i++) {
      projB = await store.saveProject({ ...projB, name: `Project Beta Rev ${i}` });
      await new Promise((r) => setTimeout(r, 4));
      const res = await mgr.createSnapshot(projB.id, { trigger: 'interval' });
      expect(res.status).toBe('created');
    }

    const statusA = await mgr.listSnapshots(projA.id);
    const statusB = await mgr.listSnapshots(projB.id);

    expect(statusA.snapshots).toHaveLength(12);
    expect(statusB.snapshots).toHaveLength(3);
    // The 3 oldest snapshots of Project A were pruned, keeping revisions 4..15
    expect(statusA.snapshots[0].snapshotId).toBe(createdIdsA[14]);
    expect(statusA.snapshots[11].snapshotId).toBe(createdIdsA[3]);

    // Verify backup files live strictly outside projectsRoot and no .tmp files remain
    expect(
      isBackupDirIsolatedFromPersistence(statusA.projectBackupDir, [projectsRoot])
    ).toBe(true);
    const onDiskFiles = await fs.readdir(
      path.join(statusA.projectBackupDir, 'snapshots')
    );
    expect(onDiskFiles).toHaveLength(12);
    expect(onDiskFiles.some((f) => f.endsWith('.tmp'))).toBe(false);
  });

  it('refuses to snapshot corrupted shards, preserves healthy backups, and self-heals index.json', async () => {
    const projectsRoot = await makeTempDir('uistudio-corrupt-proj-');
    const backupsRoot = await makeTempDir('uistudio-corrupt-bkp-');
    const store = new LocalProjectStore(projectsRoot);
    const mgr = new ProjectBackupManager({
      getStore: () => store,
      getProjectsRoot: () => projectsRoot,
      backupsRootDir: backupsRoot,
    });

    const project = await store.saveProject(createBlankProject('Integrity Test'));
    const snap1 = await mgr.createSnapshot(project.id, { trigger: 'interval' });
    expect(snap1.status).toBe('created');
    if (snap1.status !== 'created') throw new Error('expected snapshot');

    // Corrupt a screen JSON shard on disk (simulating partial write / disk corruption)
    const projectDir = store.getProjectDir(project.id);
    const jsonFiles = await store.listProjectPersistenceJsonFiles(projectDir);
    const screenFile = jsonFiles.find((f) =>
      f.replace(/\\/g, '/').includes('/features/')
    );
    expect(screenFile).toBeTruthy();
    await fs.writeFile(screenFile!, '{ "id": "broken-truncated-json', 'utf8');

    // Attempt backup on corrupt project -> MUST refuse silently without overwriting good backups
    const corruptAttempt = await mgr.createSnapshot(project.id, {
      trigger: 'interval',
    });
    expect(corruptAttempt.status).toBe('skipped-corrupt');

    // Corrupt index.json inside the backup folder -> listSnapshots must self-heal from .gz archives
    const statusBefore = await mgr.listSnapshots(project.id);
    await fs.writeFile(
      path.join(statusBefore.projectBackupDir, 'index.json'),
      '{not-valid-json',
      'utf8'
    );
    const rebuiltStatus = await mgr.listSnapshots(project.id);
    expect(rebuiltStatus.snapshots).toHaveLength(1);
    expect(rebuiltStatus.snapshots[0].snapshotId).toBe(snap1.snapshot.snapshotId);

    // Restore healthy snapshot over the corrupted live project dir
    const restored = await mgr.restoreSnapshot(
      project.id,
      snap1.snapshot.snapshotId
    );
    expect(restored.ok).toBe(true);
    const reloaded = await store.loadProject(project.id);
    expect(reloaded).not.toBeNull();
    expect(reloaded!.name).toBe('Integrity Test');
    expect(Object.keys(reloaded!.screens)).toHaveLength(
      Object.keys(project.screens).length
    );
  });

  it('backs up and restores deduplicated local binary assets, rejects tampered archives, and GCs orphaned blobs', async () => {
    const projectsRoot = await makeTempDir('uistudio-blob-proj-');
    const backupsRoot = await makeTempDir('uistudio-blob-bkp-');
    const store = new LocalProjectStore(projectsRoot);
    const mgr = new ProjectBackupManager({
      getStore: () => store,
      getProjectsRoot: () => projectsRoot,
      backupsRootDir: backupsRoot,
      maxSnapshotsPerProject: 2,
    });

    let project = await store.saveProject(createBlankProject('Local Assets Project'));
    const pngV1 = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6, 7, 8,
    ]);
    const sprite1 = await store.saveLocalSprite(
      project.id,
      'hero.png',
      pngV1,
      'spr_local_1'
    );
    project.assets.sprites[sprite1.id] = sprite1;
    project = await store.saveProject(project);

    const s1 = await mgr.createSnapshot(project.id, { trigger: 'manual' });
    expect(s1.status).toBe('created');
    if (s1.status !== 'created') throw new Error('expected s1');
    expect(s1.snapshot.localAssetHashes).toHaveLength(1);
    const blobHash1 = s1.snapshot.localAssetHashes[0];

    // Wipe the entire project directory (simulating accidental deletion)
    const projectDir = store.getProjectDir(project.id);
    await fs.rm(projectDir, { recursive: true, force: true });

    // Restore from snapshot -> both JSON shards and PNG binary are restored byte-for-byte
    const restoreRes = await mgr.restoreSnapshot(
      project.id,
      s1.snapshot.snapshotId
    );
    expect(restoreRes.restoredLocalAssets).toBe(1);
    const restoredPng = await fs.readFile(path.join(projectDir, sprite1.path));
    expect(Buffer.compare(restoredPng, pngV1)).toBe(0);

    // Replace local asset and rotate out snapshot 1 -> blobHash1 should be garbage collected
    await fs.rm(path.join(projectDir, sprite1.path), { force: true });
    delete project.assets.sprites[sprite1.id];
    const pngV2 = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9, 9, 9, 9, 9, 9, 9,
    ]);
    const sprite2 = await store.saveLocalSprite(
      project.id,
      'hero2.png',
      pngV2,
      'spr_local_2'
    );
    project.assets.sprites[sprite2.id] = sprite2;
    project = await store.saveProject({ ...project, name: 'Rev 2' });
    await new Promise((r) => setTimeout(r, 5));
    await mgr.createSnapshot(project.id, { trigger: 'interval' });

    project = await store.saveProject({ ...project, name: 'Rev 3' });
    await new Promise((r) => setTimeout(r, 5));
    const s3 = await mgr.createSnapshot(project.id, { trigger: 'interval' });
    expect(s3.status).toBe('created');

    const status = await mgr.listSnapshots(project.id);
    expect(status.snapshots).toHaveLength(2);
    const blobs = await fs.readdir(path.join(status.projectBackupDir, 'blobs'));
    expect(blobs).not.toContain(blobHash1);
    expect(blobs).toHaveLength(1);

    // Tamper with a snapshot archive -> restore must fail checksum verification
    const latestFile = path.join(
      status.projectBackupDir,
      'snapshots',
      status.snapshots[0].filename
    );
    const rawArchive = await fs.readFile(latestFile);
    rawArchive[rawArchive.length - 1] ^= 0xff;
    await fs.writeFile(latestFile, rawArchive);

    await expect(
      mgr.restoreSnapshot(project.id, status.snapshots[0].snapshotId)
    ).rejects.toThrow(/checksum|decompress/i);
  });

  it('runs periodic async silent snapshots on schedule and flushes cleanly on dispose', async () => {
    const projectsRoot = await makeTempDir('uistudio-sched-proj-');
    const backupsRoot = await makeTempDir('uistudio-sched-bkp-');
    const store = new LocalProjectStore(projectsRoot);
    const mgr = new ProjectBackupManager({
      getStore: () => store,
      getProjectsRoot: () => projectsRoot,
      backupsRootDir: backupsRoot,
      intervalMs: 40,
    });

    let project = await store.saveProject(createBlankProject('Scheduled Project'));
    mgr.start();
    mgr.markProjectTouched(project.id, 'write');

    // Wait for at least one periodic tick
    await new Promise((r) => setTimeout(r, 140));
    const afterTick = await mgr.listSnapshots(project.id);
    expect(afterTick.snapshots.length).toBeGreaterThanOrEqual(1);
    expect(afterTick.snapshots[0].trigger).toBe('interval');

    // Make one more edit and immediately dispose -> shutdown flush captures it
    const featId = project.featureOrder[0];
    const extraScreen = createScreenDocument('PopupSettings', featId, 'popup');
    project = {
      ...project,
      screens: { ...project.screens, [extraScreen.id]: extraScreen },
      features: {
        ...project.features,
        [featId]: {
          ...project.features[featId],
          screenIds: [...project.features[featId].screenIds, extraScreen.id],
        },
      },
    };
    project = await store.saveProject(project);
    mgr.markProjectTouched(project.id, 'write');

    await mgr.dispose(2000);

    const afterDispose = await mgr.listSnapshots(project.id);
    expect(afterDispose.snapshots.length).toBeGreaterThanOrEqual(2);
    expect(afterDispose.snapshots[0].trigger).toBe('shutdown');
    expect(afterDispose.snapshots[0].stats.screenCount).toBe(2);
  });

  it('exposes Bridge Server backup/restore HTTP routes and preserves pre-delete backups', async () => {
    const projectsRoot = await makeTempDir('uistudio-http-proj-');
    const backupsRoot = await makeTempDir('uistudio-http-bkp-');
    const configDir = await makeTempDir('uistudio-http-cfg-');

    const { server, backupManager } = createBridgeServer({
      port: 0,
      projectsRoot,
      configFilePath: path.join(configDir, 'workspace.json'),
      backupsRootDir: backupsRoot,
      backupIntervalMs: 60_000,
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // 1. Create a project via HTTP
      const createRes = await fetch(`${baseUrl}/api/projects`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Recovery Demo' }),
      });
      expect(createRes.status).toBe(201);
      const { project } = (await createRes.json()) as { project: UIStudioProject };

      // 2. Create an explicit manual snapshot via HTTP
      const bkpRes = await fetch(
        `${baseUrl}/api/projects/${encodeURIComponent(project.id)}/backups`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ force: true }),
        }
      );
      expect(bkpRes.status).toBe(201);

      // 3. Edit the project, then accidentally DELETE it
      const renamed: UIStudioProject = { ...project, name: 'Recovery Demo Edited' };
      const putRes = await fetch(
        `${baseUrl}/api/projects/${encodeURIComponent(project.id)}?ack=1`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ project: renamed }),
        }
      );
      expect(putRes.ok).toBe(true);

      const delRes = await fetch(
        `${baseUrl}/api/projects/${encodeURIComponent(project.id)}`,
        { method: 'DELETE' }
      );
      expect(delRes.ok).toBe(true);

      // 4. Overview still lists the deleted project's backups (with pre-delete safety snapshot!)
      const ovRes = await fetch(`${baseUrl}/api/backups`);
      expect(ovRes.ok).toBe(true);
      const overview = (await ovRes.json()) as {
        backupsRootDir: string;
        projects: Array<{ projectId: string; existsInWorkspace: boolean; snapshotCount: number }>;
      };
      expect(
        isBackupDirIsolatedFromPersistence(overview.backupsRootDir, [projectsRoot])
      ).toBe(true);
      const entry = overview.projects.find((p) => p.projectId === project.id);
      expect(entry).toBeTruthy();
      expect(entry!.existsInWorkspace).toBe(false);
      expect(entry!.snapshotCount).toBe(2);

      // 5. Recover the deleted project via POST /restore
      const restoreRes = await fetch(
        `${baseUrl}/api/projects/${encodeURIComponent(
          project.id
        )}/backups/latest/restore`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        }
      );
      expect(restoreRes.ok).toBe(true);
      const restoredPayload = (await restoreRes.json()) as {
        ok: boolean;
        project: UIStudioProject;
      };
      expect(restoredPayload.ok).toBe(true);
      expect(restoredPayload.project.name).toBe('Recovery Demo Edited');
    } finally {
      await backupManager.dispose(1000);
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('safely restores the oldest rotating snapshot with a unique local binary even when pre-restore rotates it out', async () => {
    const projectsRoot = await makeTempDir('uistudio-oldest-proj-');
    const backupsRoot = await makeTempDir('uistudio-oldest-bkp-');
    const store = new LocalProjectStore(projectsRoot);
    const mgr = new ProjectBackupManager({
      getStore: () => store,
      getProjectsRoot: () => projectsRoot,
      backupsRootDir: backupsRoot,
      maxSnapshotsPerProject: 2,
    });

    // Snapshot 1 (will become oldest slot #2 of 2) owns unique PNG binary A
    let project = await store.saveProject(createBlankProject('Oldest Binary Rev 1'));
    const pngUniqueOld = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 42, 43, 44, 45,
    ]);
    const sprOld = await store.saveLocalSprite(
      project.id,
      'unique-old.png',
      pngUniqueOld,
      'spr_unique_old'
    );
    project.assets.sprites[sprOld.id] = sprOld;
    project = await store.saveProject(project);
    const snapOldest = await mgr.createSnapshot(project.id, { trigger: 'interval' });
    expect(snapOldest.status).toBe('created');
    if (snapOldest.status !== 'created') throw new Error('expected snapOldest');

    // Snapshot 2 removes the PNG so ONLY snapshot 1 references its blob
    const projectDir = store.getProjectDir(project.id);
    await fs.rm(path.join(projectDir, sprOld.path), { force: true });
    delete project.assets.sprites[sprOld.id];
    project = await store.saveProject({ ...project, name: 'Rev 2 Without Binary' });
    await new Promise((r) => setTimeout(r, 5));
    const snap2 = await mgr.createSnapshot(project.id, { trigger: 'interval' });
    expect(snap2.status).toBe('created');

    // Live edit Rev 3 (not yet backed up): restoring snapOldest triggers pre-restore
    // backup which fills slot #1, rotates snapOldest out of the 2-slot pool & runs blob GC!
    project = await store.saveProject({ ...project, name: 'Rev 3 Live Unsaved' });
    await new Promise((r) => setTimeout(r, 5));

    const restoreRes = await mgr.restoreSnapshot(
      project.id,
      snapOldest.snapshot.snapshotId,
      { createPreRestoreBackup: true }
    );
    expect(restoreRes.ok).toBe(true);
    expect(restoreRes.preRestoreSnapshotId).toBeTruthy();
    expect(restoreRes.restoredLocalAssets).toBe(1);

    const restoredPng = await fs.readFile(path.join(projectDir, sprOld.path));
    expect(Buffer.compare(restoredPng, pngUniqueOld)).toBe(0);
    const reloaded = await store.loadProject(project.id);
    expect(reloaded?.name).toBe('Oldest Binary Rev 1');
  });

  it('preserves dirty state when a new edit arrives while a snapshot is already in-flight', async () => {
    const projectsRoot = await makeTempDir('uistudio-race-proj-');
    const backupsRoot = await makeTempDir('uistudio-race-bkp-');
    const store = new LocalProjectStore(projectsRoot);
    const mgr = new ProjectBackupManager({
      getStore: () => store,
      getProjectsRoot: () => projectsRoot,
      backupsRootDir: backupsRoot,
    });

    let project = await store.saveProject(createBlankProject('Race Rev 1'));
    mgr.markProjectTouched(project.id, 'write');

    // Start snapshot 1 and immediately simulate a concurrent Rev 2 edit while snap 1 is in-flight
    const inFlight = mgr.createSnapshot(project.id, { trigger: 'interval' });
    project = await store.saveProject({ ...project, name: 'Race Rev 2' });
    mgr.markProjectTouched(project.id, 'write');

    await inFlight;

    // The next scheduled tick MUST still see the project as dirty and capture Race Rev 2
    await new Promise((r) => setTimeout(r, 5));
    await mgr.runScheduledTick();

    const status = await mgr.listSnapshots(project.id);
    expect(status.snapshots.length).toBeGreaterThanOrEqual(1);
    expect(status.snapshots[0].projectName).toBe('Race Rev 2');
  });
});
