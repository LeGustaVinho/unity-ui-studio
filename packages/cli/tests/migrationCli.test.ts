import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createBlankProject,
  type UIStudioProject,
} from '@unity-ui-studio/schema';
import {
  createBridgeServer,
  type ShardedProjectManifest,
} from '@unity-ui-studio/bridge-server';

const execFileAsync = promisify(execFile);
const CLI_BIN = path.resolve(process.cwd(), 'packages/cli/dist/cli.js');

async function seedLegacyProjects(root: string): Promise<{
  monoId: string;
  v1Id: string;
}> {
  const mono = createBlankProject('CLI Legacy Mono');
  const monoDir = path.join(root, mono.id);
  await fs.mkdir(monoDir, { recursive: true });
  await fs.writeFile(
    path.join(monoDir, 'project.uistudio.json'),
    JSON.stringify(mono, null, 2),
    'utf8'
  );

  const v1 = createBlankProject('CLI Legacy V1');
  for (let i = 0; i < 50; i++) {
    v1.assets.sprites[`unity_spr_extra_${i}`] = {
      id: `unity_spr_extra_${i}`,
      name: `Extra_${i}`,
      path: `Assets/UI/Extra_${i}.png`,
      unityGuid: String(i).padStart(32, 'a'),
      unityAssetPath: `Assets/UI/Extra_${i}.png`,
      width: 64,
      height: 64,
      pixelsPerUnit: 100,
      border: { left: 0, bottom: 0, right: 0, top: 0 },
      pivot: { x: 0.5, y: 0.5 },
      source: 'unity-sync',
    };
  }
  const v1Dir = path.join(root, v1.id);
  await fs.mkdir(path.join(v1Dir, 'features', 'Core'), { recursive: true });
  await fs.mkdir(path.join(v1Dir, 'templates'), { recursive: true });
  const screenFiles: Record<string, string> = {};
  for (const [sid, sc] of Object.entries(v1.screens)) {
    const rel = `features/Core/${sc.name}__${sid}.json`;
    screenFiles[sid] = rel;
    await fs.writeFile(
      path.join(v1Dir, rel),
      JSON.stringify(sc, null, 2) + '\n',
      'utf8'
    );
  }
  await fs.writeFile(
    path.join(v1Dir, 'assets.json'),
    JSON.stringify(v1.assets, null, 2) + '\n',
    'utf8'
  );
  const v1Manifest: ShardedProjectManifest = {
    storageFormat: 'sharded-v1',
    schemaVersion: v1.schemaVersion,
    id: v1.id,
    name: v1.name,
    createdAt: v1.createdAt,
    updatedAt: v1.updatedAt,
    canvasConfig: v1.canvasConfig,
    devicePresets: v1.devicePresets,
    activeDevicePresetId: v1.activeDevicePresetId,
    features: v1.features,
    featureOrder: v1.featureOrder,
    transitions: v1.transitions,
    assetsFile: 'assets.json',
    screenFiles,
    templateFiles: {},
  };
  await fs.writeFile(
    path.join(v1Dir, 'project.uistudio.json'),
    JSON.stringify(v1Manifest, null, 2) + '\n',
    'utf8'
  );

  return { monoId: mono.id, v1Id: v1.id };
}

describe('CLI project migrate & storage format listing', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  it('lists legacy formats, previews via --dry-run, and migrates all projects via --all in offline disk mode', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'uistudio-cli-mig-'));
    cleanups.push(() => fs.rm(tmpRoot, { recursive: true, force: true }));

    const { monoId, v1Id } = await seedLegacyProjects(tmpRoot);

    const runCli = async (args: string[]) => {
      const { stdout } = await execFileAsync(process.execPath, [CLI_BIN, ...args], {
        env: { ...process.env },
      });
      return JSON.parse(stdout) as { ok: boolean; data: Record<string, unknown> };
    };

    // 1. project list exposes storageFormat & needsMigration
    const listRes = await runCli([
      'project',
      'list',
      '--root',
      tmpRoot,
      '--offline',
      '--json',
    ]);
    expect(listRes.ok).toBe(true);
    const listed = listRes.data.projects as Array<{
      id: string;
      storageFormat: string;
      needsMigration: boolean;
    }>;
    expect(listed.find((p) => p.id === monoId)?.storageFormat).toBe('monolithic');
    expect(listed.find((p) => p.id === v1Id)?.storageFormat).toBe('sharded-v1');

    // 2. --dry-run previews migration without modifying disk
    const dryRes = await runCli([
      'project',
      'migrate',
      '--all',
      '--dry-run',
      '--root',
      tmpRoot,
      '--offline',
      '--json',
    ]);
    expect(dryRes.ok).toBe(true);
    expect(dryRes.data.dryRun).toBe(true);
    expect(dryRes.data.migratedCount).toBe(2);
    // Still legacy on disk after dry-run
    const v1ManifestAfterDry = JSON.parse(
      await fs.readFile(path.join(tmpRoot, v1Id, 'project.uistudio.json'), 'utf8')
    ) as { storageFormat: string };
    expect(v1ManifestAfterDry.storageFormat).toBe('sharded-v1');

    // 3. Actual migration converts both monolithic and sharded-v1 -> sharded-v2
    const migRes = await runCli([
      'project',
      'migrate',
      '--all',
      '--root',
      tmpRoot,
      '--offline',
      '--json',
    ]);
    expect(migRes.ok).toBe(true);
    expect(migRes.data.migratedCount).toBe(2);

    const afterList = await runCli([
      'project',
      'list',
      '--root',
      tmpRoot,
      '--offline',
      '--json',
    ]);
    const afterProjects = afterList.data.projects as Array<{
      id: string;
      storageFormat: string;
      needsMigration: boolean;
    }>;
    expect(afterProjects.every((p) => p.storageFormat === 'sharded-v2')).toBe(true);
    expect(afterProjects.every((p) => p.needsMigration === false)).toBe(true);

    // 4. Running migrate again reports alreadyMigrated
    const repeatRes = await runCli([
      'project',
      'migrate',
      '--all',
      '--root',
      tmpRoot,
      '--offline',
      '--json',
    ]);
    expect(repeatRes.ok).toBe(true);
    expect(repeatRes.data.migratedCount).toBe(0);
    expect(repeatRes.data.alreadyMigratedCount).toBe(2);
  });

  it('migrates via Bridge Live Mode HTTP endpoint POST /api/projects/:id/migrate', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'uistudio-cli-bmig-'));
    const cfgPath = path.join(tmpRoot, '_cfg', 'workspace.json');
    cleanups.push(() => fs.rm(tmpRoot, { recursive: true, force: true }));

    const { v1Id } = await seedLegacyProjects(tmpRoot);
    const { server } = createBridgeServer({
      port: 0,
      projectsRoot: tmpRoot,
      configFilePath: cfgPath,
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));

    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const bridgeUrl = `http://127.0.0.1:${port}`;

    const { stdout } = await execFileAsync(process.execPath, [
      CLI_BIN,
      'project',
      'migrate',
      v1Id,
      '--bridge-url',
      bridgeUrl,
      '--json',
    ]);
    const parsed = JSON.parse(stdout) as {
      ok: boolean;
      data: { migratedCount: number };
      meta: { mode: string };
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.meta.mode).toBe('bridge');
    expect(parsed.data.migratedCount).toBe(1);

    // Verify upgraded project loads cleanly via Bridge
    const getRes = await fetch(`${bridgeUrl}/api/projects/${v1Id}`);
    const getData = (await getRes.json()) as {
      project: UIStudioProject;
      migration?: unknown;
    };
    expect(getData.project.name).toBe('CLI Legacy V1');
    expect(getData.migration).toBeUndefined();
  });
});
