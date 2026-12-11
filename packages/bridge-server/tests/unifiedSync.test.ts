import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import {
  createRectTransform,
  UNITY_SYNC_PROTOCOL_VERSION,
  type UnitySyncDeltaPayload,
  type UnitySyncJobSnapshot,
} from '@unity-ui-studio/schema';
import { computeIncrementalDiskDiff } from '../src/incrementalDiskDiff.js';
import { encodeRgbaToPng, PsdRasterCache } from '../src/psdRasterizer.js';
import { createBridgeServer } from '../src/server.js';
import { UnityCatalogManager } from '../src/unityCatalogManager.js';
import {
  discoverUnityEditorsOnDisk,
  extractCompileErrorsFromLog,
  getCandidateUnityCliPaths,
  inferUnityVersionFromPath,
  isUnity6OrNewer,
  normalizeUnityVersion,
  parseProjectVersionText,
  parseUnityCliJsonEnvelope,
  parseUnityInstallNdjsonLine,
  resolveUnityEditorExecutable,
  type UnityCliClient,
} from '../src/unityCli.js';
import { getCustomUnityEditorPaths } from '../src/workspaceConfig.js';
import {
  ensureUnityPackageInstalled,
  getStableUnityPackageCacheDir,
  toUpmFileReference,
  UNITY_STUDIO_PACKAGE_NAME,
} from '../src/unityPackageInstaller.js';

const BUNDLED_UNITY_PACKAGE_DIR = path.resolve(
  process.cwd(),
  'packages',
  'unity-package'
);

function createFakeUnityProject(
  editorVersion = '6000.3.20f1',
  changeset = 'abcdef123456'
): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-fake-unity-'));
  fs.mkdirSync(path.join(dir, 'Assets', 'UI'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'ProjectSettings'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'Packages'), { recursive: true });

  fs.writeFileSync(
    path.join(dir, 'ProjectSettings', 'ProjectVersion.txt'),
    `m_EditorVersion: ${editorVersion}\nm_EditorVersionWithRevision: ${editorVersion} (${changeset})\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'Packages', 'manifest.json'),
    JSON.stringify(
      {
        dependencies: {
          'com.unity.ugui': '2.0.0',
        },
      },
      null,
      2
    ) + '\n',
    'utf8'
  );
  return dir;
}

function writeFakeAsset(
  projectDir: string,
  relAssetPath: string,
  guid: string,
  content: Buffer | string = 'fake-content'
): void {
  const abs = path.join(projectDir, relAssetPath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  fs.writeFileSync(
    `${abs}.meta`,
    `fileFormatVersion: 2\nguid: ${guid}\n`,
    'utf8'
  );
}

async function waitForJobState(
  baseUrl: string,
  jobId: string,
  predicate: (job: UnitySyncJobSnapshot) => boolean,
  timeoutMs = 5000
): Promise<UnitySyncJobSnapshot> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await fetch(`${baseUrl}/api/unity/sync/jobs/${jobId}`);
    const body = (await res.json()) as { job: UnitySyncJobSnapshot };
    if (predicate(body.job)) return body.job;
    await new Promise((r) => setTimeout(r, 25));
  }
  const finalRes = await fetch(`${baseUrl}/api/unity/sync/jobs/${jobId}`);
  const finalBody = (await finalRes.json()) as { job: UnitySyncJobSnapshot };
  throw new Error(
    `Timed out waiting for job ${jobId}. Last status=${finalBody.job.status}, stage="${finalBody.job.stageLabel}", err="${finalBody.job.error?.message ?? ''}"`
  );
}

function createMockCliClient(
  overrides: Partial<UnityCliClient> = {}
): UnityCliClient {
  return {
    resolveCliPath: vi.fn(async () => '/mock/unity'),
    getVersion: vi.fn(async () => '1.1.0'),
    installCli: vi.fn(async () => '/mock/unity'),
    listInstalledEditors: vi.fn(async () => [
      {
        version: '6000.3.20f1',
        architecture: 'x86_64',
        location: '/mock/Unity/6000.3.20f1',
      },
    ]),
    listRunningEditors: vi.fn(async () => []),
    listRegisteredProjects: vi.fn(async () => []),
    getAuthStatus: vi.fn(async () => ({ loggedIn: true, user: 'dev@test.com' })),
    getLicenseStatus: vi.fn(async () => ({ active: true, signedIn: true })),
    getPipelineStatus: vi.fn(async () => ({ ready: false })),
    installEditor: vi.fn(async (_cli, _ver, _cs, onProgress) => {
      onProgress?.({ phase: 'download', percent: 50, message: 'Downloading 50%' });
      onProgress?.({ phase: 'install', percent: 90, message: 'Installing...' });
      return { ok: true };
    }),
    runRecompile: vi.fn(async () => ({ ok: true })),
    runPackageResolve: vi.fn(async () => ({ ok: true })),
    runPipelineSync: vi.fn(async () => ({ ok: true })),
    runHeadlessSync: vi.fn(async () => ({
      ok: true,
      exitCode: 0,
      compileErrors: [],
    })),
    loginAuth: vi.fn(async () => ({ ok: true })),
    activateLicense: vi.fn(async () => ({ ok: true })),
    ...overrides,
  };
}

describe('Unified Incremental Unity Sync', () => {
  it('parses ProjectVersion.txt, Unity 6 checks, JSON envelopes, NDJSON install frames, compile errors, and cross-platform CLI paths', () => {
    const ver = parseProjectVersionText(
      'm_EditorVersion: 6000.3.20f1\nm_EditorVersionWithRevision: 6000.3.20f1 (9f8e7d6c5b4a)\n'
    );
    expect(ver).toEqual({
      editorVersion: '6000.3.20f1',
      majorVersion: 6000,
      changeset: '9f8e7d6c5b4a',
    });
    expect(isUnity6OrNewer('6000.0.47f1')).toBe(true);
    expect(isUnity6OrNewer('2022.3.40f1')).toBe(false);

    const env = parseUnityCliJsonEnvelope<{ count: number }>(
      '{"success":true,"command":"status","data":{"count":1},"errors":[],"warnings":[]}'
    );
    expect(env?.success).toBe(true);
    expect(env?.data?.count).toBe(1);

    const dl = parseUnityInstallNdjsonLine(
      '{"type":"progress","phase":"download","pct":42,"name":"Unity 6000.3.20f1"}'
    );
    expect(dl).toMatchObject({ phase: 'download', percent: 42 });

    const inst = parseUnityInstallNdjsonLine(
      '{"type":"progress","phase":"install","pct":50,"name":"Unity 6000.3.20f1"}'
    );
    expect(inst).toMatchObject({ phase: 'install', percent: 50 });

    const errors = extractCompileErrorsFromLog(
      `Some info line\nAssets/Scripts/Broken.cs(12,5): error CS1002: ; expected\nCompilation failed`
    );
    expect(errors).toEqual([
      'Assets/Scripts/Broken.cs(12,5): error CS1002: ; expected',
    ]);

    const winPaths = getCandidateUnityCliPaths(
      'win32',
      { LOCALAPPDATA: 'C:\\Users\\Alice\\AppData\\Local' },
      'C:\\Users\\Alice'
    );
    expect(
      winPaths.some((p) => p.includes('Unity') && p.endsWith('unity.exe'))
    ).toBe(true);

    const macPaths = getCandidateUnityCliPaths('darwin', {}, '/Users/alice');
    expect(macPaths).toContain('/Users/alice/.local/bin/unity');
    expect(macPaths).toContain('/opt/homebrew/bin/unity');
    expect(
      getStableUnityPackageCacheDir('darwin', {}, '/Users/alice')
    ).toBe('/Users/alice/.unity-ui-studio/unity-package');
  });

  it('installs com.cozyorchards.unity-ui-studio idempotently into Packages/manifest.json and preserves existing compatible versions', async () => {
    const projectDir = createFakeUnityProject();
    const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-pkg-cache-'));
    try {
      expect(toUpmFileReference('/Users/alice/.unity-ui-studio/unity-package')).toBe(
        'file:/Users/alice/.unity-ui-studio/unity-package'
      );

      // 1. Fresh install writes file: reference and preserves existing dependencies
      const first = await ensureUnityPackageInstalled(
        projectDir,
        BUNDLED_UNITY_PACKAGE_DIR,
        cacheDir
      );
      expect(first.status).toBe('installed');
      expect(first.changed).toBe(true);
      const manifest1 = JSON.parse(
        fs.readFileSync(path.join(projectDir, 'Packages', 'manifest.json'), 'utf8')
      ) as { dependencies: Record<string, string> };
      expect(manifest1.dependencies['com.unity.ugui']).toBe('2.0.0');
      expect(manifest1.dependencies[UNITY_STUDIO_PACKAGE_NAME]).toBe(
        toUpmFileReference(cacheDir)
      );

      // 2. Second run detects already-installed and leaves manifest untouched
      const second = await ensureUnityPackageInstalled(
        projectDir,
        BUNDLED_UNITY_PACKAGE_DIR,
        cacheDir
      );
      expect(second.status).toBe('already-installed');
      expect(second.changed).toBe(false);

      // 3. Respects existing team Git URL package when packages-lock.json has >= 1.1.0
      manifest1.dependencies[UNITY_STUDIO_PACKAGE_NAME] =
        'https://github.com/LeGustaVinho/unity-ui-studio.git?path=/packages/unity-package#v1.1.0';
      fs.writeFileSync(
        path.join(projectDir, 'Packages', 'manifest.json'),
        JSON.stringify(manifest1, null, 2) + '\n',
        'utf8'
      );
      fs.writeFileSync(
        path.join(projectDir, 'Packages', 'packages-lock.json'),
        JSON.stringify({
          dependencies: {
            [UNITY_STUDIO_PACKAGE_NAME]: { version: UNITY_SYNC_PROTOCOL_VERSION },
          },
        }),
        'utf8'
      );
      const third = await ensureUnityPackageInstalled(
        projectDir,
        BUNDLED_UNITY_PACKAGE_DIR,
        cacheDir
      );
      expect(third.status).toBe('already-installed');
      expect(third.changed).toBe(false);
      expect(third.manifestReference).toContain('github.com');
    } finally {
      fs.rmSync(projectDir, { recursive: true, force: true });
      fs.rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  it('detects noop, removals-only, renames, and transitive dependency invalidation in Stage 1 incremental disk diff', async () => {
    const projectDir = createFakeUnityProject();
    const storageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-sync-store-'));
    try {
      const spriteGuid = '11111111111111111111111111111111';
      const unusedSpriteGuid = '22222222222222222222222222222222';
      const prefabGuid = '33333333333333333333333333333333';

      writeFakeAsset(projectDir, 'Assets/UI/Button.png', spriteGuid, 'png1');
      writeFakeAsset(projectDir, 'Assets/UI/Unused.png', unusedSpriteGuid, 'png2');
      writeFakeAsset(projectDir, 'Assets/UI/ShopCard.prefab', prefabGuid, 'prefab1');

      // 1. Initial diff -> unity-required
      const diff1 = await computeIncrementalDiskDiff(projectDir, ['Assets/UI'], null, false);
      expect(diff1.classification).toBe('unity-required');

      // Persist simulated sync delta referencing spriteGuid -> prefabGuid dependency
      const mgr = new UnityCatalogManager(undefined, storageDir);
      const delta: UnitySyncDeltaPayload = {
        projectPath: projectDir,
        syncedAt: new Date().toISOString(),
        exporterVersion: UNITY_SYNC_PROTOCOL_VERSION,
        scanFolders: ['Assets/UI'],
        fullReplace: true,
        upsertedSprites: [
          {
            id: `unity_spr_${spriteGuid}`,
            name: 'Button',
            path: 'Assets/UI/Button.png',
            unityGuid: spriteGuid,
            unityAssetPath: 'Assets/UI/Button.png',
            width: 64,
            height: 64,
            pixelsPerUnit: 100,
            border: { left: 0, bottom: 0, right: 0, top: 0 },
            pivot: { x: 0.5, y: 0.5 },
            source: 'unity-sync',
          },
          {
            id: `unity_spr_${unusedSpriteGuid}`,
            name: 'Unused',
            path: 'Assets/UI/Unused.png',
            unityGuid: unusedSpriteGuid,
            unityAssetPath: 'Assets/UI/Unused.png',
            width: 32,
            height: 32,
            pixelsPerUnit: 100,
            border: { left: 0, bottom: 0, right: 0, top: 0 },
            pivot: { x: 0.5, y: 0.5 },
            source: 'unity-sync',
          },
        ],
        upsertedFonts: [],
        upsertedSpriteAtlases: [],
        upsertedPrefabs: [
          {
            id: `unity_prefab_${prefabGuid}`,
            name: 'ShopCard',
            category: 'Unity Prefabs',
            source: 'unity-sync',
            unityPrefabGuid: prefabGuid,
            unityAssetPath: 'Assets/UI/ShopCard.prefab',
            rootNodeId: 'root',
            nodes: {
              root: {
                id: 'root',
                name: 'ShopCard',
                active: true,
                parentId: null,
                childrenIds: [],
                rectTransform: createRectTransform(),
                components: [],
              },
            },
          },
        ],
        removedGuids: [],
        assetRecords: [
          {
            guid: spriteGuid,
            assetPath: 'Assets/UI/Button.png',
            kind: 'sprite',
            unityDependencyHash: 'h1',
            dependencyGuids: [],
            producedSpriteIds: [`unity_spr_${spriteGuid}`],
          },
          {
            guid: unusedSpriteGuid,
            assetPath: 'Assets/UI/Unused.png',
            kind: 'sprite',
            unityDependencyHash: 'h2',
            dependencyGuids: [],
            producedSpriteIds: [`unity_spr_${unusedSpriteGuid}`],
          },
          {
            guid: prefabGuid,
            assetPath: 'Assets/UI/ShopCard.prefab',
            kind: 'prefab',
            unityDependencyHash: 'h3',
            dependencyGuids: [spriteGuid],
            producedPrefabIds: [`unity_prefab_${prefabGuid}`],
          },
        ],
        stats: { added: 3, modified: 0, removed: 0, unchanged: 0 },
        warnings: [],
      };
      await mgr.applyDelta(delta, diff1.currentFilesByGuid, diff1.scriptSignature);

      // 2. No changes -> noop!
      const diff2 = await computeIncrementalDiskDiff(
        projectDir,
        ['Assets/UI'],
        mgr.getActiveSyncState(),
        false
      );
      expect(diff2.classification).toBe('noop');

      // 3. Delete Unused.png (no dependents) -> removals-only fast path!
      fs.rmSync(path.join(projectDir, 'Assets', 'UI', 'Unused.png'));
      fs.rmSync(path.join(projectDir, 'Assets', 'UI', 'Unused.png.meta'));
      const diff3 = await computeIncrementalDiskDiff(
        projectDir,
        ['Assets/UI'],
        mgr.getActiveSyncState(),
        false
      );
      expect(diff3.classification).toBe('removals-only');
      expect(diff3.removedGuids).toEqual([unusedSpriteGuid]);

      // Apply fast prune & confirm Unused sprite is gone while Button + ShopCard remain
      const pruned = await mgr.applyRemovalsOnly(
        projectDir,
        diff3.removedGuids,
        ['Assets/UI'],
        diff3.scriptSignature
      );
      expect(pruned.catalog.sprites.map((s) => s.name)).toEqual(['Button']);
      expect(pruned.catalog.prefabs).toHaveLength(1);

      // 4. Modify Button.png.meta -> invalidates ShopCard.prefab transitively!
      fs.writeFileSync(
        path.join(projectDir, 'Assets', 'UI', 'Button.png.meta'),
        `fileFormatVersion: 2\nguid: ${spriteGuid}\n# border edited\n`,
        'utf8'
      );
      const diff4 = await computeIncrementalDiskDiff(
        projectDir,
        ['Assets/UI'],
        mgr.getActiveSyncState(),
        false
      );
      expect(diff4.classification).toBe('unity-required');
      expect(diff4.modifiedGuids).toContain(spriteGuid);
      expect(diff4.dirtyDependentGuids).toContain(prefabGuid);
    } finally {
      fs.rmSync(projectDir, { recursive: true, force: true });
      fs.rmSync(storageDir, { recursive: true, force: true });
    }
  });

  it('cleans up ghost sub-sprites on multi-sprite update and deletes stale raster cache on GUID removal', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-delta-mgr-'));
    try {
      const rasterCache = new PsdRasterCache(path.join(tmpRoot, 'raster'));
      const mgr = new UnityCatalogManager(rasterCache, path.join(tmpRoot, 'sync'));
      const sheetGuid = 'aaaa1111aaaa1111aaaa1111aaaa1111';
      const psdGuid = 'bbbb2222bbbb2222bbbb2222bbbb2222';

      // Seed cached PNG for PSD
      const rgba = new Uint8Array(4 * 4 * 4).fill(255);
      await rasterCache.saveUnityRasterizedPng(psdGuid, encodeRgbaToPng(rgba, 4, 4));
      expect(await rasterCache.listCachedGuids()).toContain(psdGuid);

      await mgr.applyDelta({
        projectPath: tmpRoot,
        syncedAt: new Date().toISOString(),
        exporterVersion: UNITY_SYNC_PROTOCOL_VERSION,
        scanFolders: ['Assets'],
        fullReplace: true,
        upsertedSprites: [
          {
            id: `unity_spr_${sheetGuid}_subA_1`,
            name: 'subA',
            path: 'Assets/Sheet.png',
            unityGuid: sheetGuid,
            unityAssetPath: 'Assets/Sheet.png',
            unitySpriteName: 'subA#1',
            width: 32,
            height: 32,
            pixelsPerUnit: 100,
            border: { left: 0, bottom: 0, right: 0, top: 0 },
            pivot: { x: 0.5, y: 0.5 },
            source: 'unity-sync',
          },
          {
            id: `unity_spr_${sheetGuid}_subB_2`,
            name: 'subB',
            path: 'Assets/Sheet.png',
            unityGuid: sheetGuid,
            unityAssetPath: 'Assets/Sheet.png',
            unitySpriteName: 'subB#2',
            width: 32,
            height: 32,
            pixelsPerUnit: 100,
            border: { left: 0, bottom: 0, right: 0, top: 0 },
            pivot: { x: 0.5, y: 0.5 },
            source: 'unity-sync',
          },
          {
            id: `unity_spr_${psdGuid}`,
            name: 'Banner',
            path: 'Assets/Banner.psd',
            unityGuid: psdGuid,
            unityAssetPath: 'Assets/Banner.psd',
            width: 64,
            height: 32,
            pixelsPerUnit: 100,
            border: { left: 0, bottom: 0, right: 0, top: 0 },
            pivot: { x: 0.5, y: 0.5 },
            source: 'unity-sync',
          },
        ],
        upsertedFonts: [],
        upsertedSpriteAtlases: [],
        upsertedPrefabs: [],
        removedGuids: [],
        assetRecords: [
          {
            guid: sheetGuid,
            assetPath: 'Assets/Sheet.png',
            kind: 'sprite',
            unityDependencyHash: 'h1',
            dependencyGuids: [],
            producedSpriteIds: [
              `unity_spr_${sheetGuid}_subA_1`,
              `unity_spr_${sheetGuid}_subB_2`,
            ],
          },
          {
            guid: psdGuid,
            assetPath: 'Assets/Banner.psd',
            kind: 'sprite',
            unityDependencyHash: 'h2',
            dependencyGuids: [],
            producedSpriteIds: [`unity_spr_${psdGuid}`],
          },
        ],
        stats: { added: 2, modified: 0, removed: 0, unchanged: 0 },
        warnings: [],
      });

      // Update sheet (subB deleted, subC added) and delete Banner.psd
      const updated = await mgr.applyDelta({
        projectPath: tmpRoot,
        syncedAt: new Date().toISOString(),
        exporterVersion: UNITY_SYNC_PROTOCOL_VERSION,
        scanFolders: ['Assets'],
        fullReplace: false,
        upsertedSprites: [
          {
            id: `unity_spr_${sheetGuid}_subA_1`,
            name: 'subA',
            path: 'Assets/Sheet.png',
            unityGuid: sheetGuid,
            unityAssetPath: 'Assets/Sheet.png',
            unitySpriteName: 'subA#1',
            width: 32,
            height: 32,
            pixelsPerUnit: 100,
            border: { left: 0, bottom: 0, right: 0, top: 0 },
            pivot: { x: 0.5, y: 0.5 },
            source: 'unity-sync',
          },
          {
            id: `unity_spr_${sheetGuid}_subC_3`,
            name: 'subC',
            path: 'Assets/Sheet.png',
            unityGuid: sheetGuid,
            unityAssetPath: 'Assets/Sheet.png',
            unitySpriteName: 'subC#3',
            width: 32,
            height: 32,
            pixelsPerUnit: 100,
            border: { left: 0, bottom: 0, right: 0, top: 0 },
            pivot: { x: 0.5, y: 0.5 },
            source: 'unity-sync',
          },
        ],
        upsertedFonts: [],
        upsertedSpriteAtlases: [],
        upsertedPrefabs: [],
        removedGuids: [psdGuid],
        assetRecords: [
          {
            guid: sheetGuid,
            assetPath: 'Assets/Sheet.png',
            kind: 'sprite',
            unityDependencyHash: 'h1-v2',
            dependencyGuids: [],
            producedSpriteIds: [
              `unity_spr_${sheetGuid}_subA_1`,
              `unity_spr_${sheetGuid}_subC_3`,
            ],
          },
        ],
        stats: { added: 0, modified: 1, removed: 1, unchanged: 0 },
        warnings: [],
      });

      expect(updated.sprites.map((s) => s.name)).toEqual(['subA', 'subC']);
      expect(await rasterCache.listCachedGuids()).not.toContain(psdGuid);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('orchestrates full headless sync, instant noop second sync, and missing-editor confirmation with installed-version choice', async () => {
    const projectDir = createFakeUnityProject('6000.4.0f1');
    const projectsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-ws-sync-'));
    const pkgCacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-pkg-orch-'));
    const sprGuid = '55555555555555555555555555555555';
    writeFakeAsset(projectDir, 'Assets/UI/Icon.png', sprGuid, 'png-bytes');

    const usedEditorVersions: string[] = [];
    const installEditorMock = vi.fn(async () => ({ ok: true }));

    const mockCli = createMockCliClient({
      listInstalledEditors: vi.fn(async () => [
        {
          version: '6000.3.20f1',
          architecture: 'x86_64',
          location: '/mock/6000.3.20f1',
        },
      ]),
      installEditor: installEditorMock,
      runHeadlessSync: vi.fn(async (_cli, projPath, editorVer, args) => {
        usedEditorVersions.push(editorVer);
        // Simulate Unity C# pushing gzipped incremental delta back to Bridge!
        const delta: UnitySyncDeltaPayload = {
          jobId: args.jobId,
          projectPath: projPath,
          syncedAt: new Date().toISOString(),
          exporterVersion: UNITY_SYNC_PROTOCOL_VERSION,
          scanFolders: ['Assets/UI'],
          fullReplace: true,
          upsertedSprites: [
            {
              id: `unity_spr_${sprGuid}`,
              name: 'Icon',
              path: 'Assets/UI/Icon.png',
              unityGuid: sprGuid,
              unityAssetPath: 'Assets/UI/Icon.png',
              width: 48,
              height: 48,
              pixelsPerUnit: 100,
              border: { left: 0, bottom: 0, right: 0, top: 0 },
              pivot: { x: 0.5, y: 0.5 },
              source: 'unity-sync',
            },
          ],
          upsertedFonts: [],
          upsertedSpriteAtlases: [],
          upsertedPrefabs: [],
          removedGuids: [],
          assetRecords: [
            {
              guid: sprGuid,
              assetPath: 'Assets/UI/Icon.png',
              kind: 'sprite',
              unityDependencyHash: 'hash-icon-1',
              dependencyGuids: [],
              producedSpriteIds: [`unity_spr_${sprGuid}`],
            },
          ],
          stats: { added: 1, modified: 0, removed: 0, unchanged: 0 },
          warnings: [],
        };
        const gz = zlib.gzipSync(Buffer.from(JSON.stringify(delta), 'utf8'));
        const res = await fetch(`${args.bridgeUrl}/api/unity/sync/delta`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Encoding': 'gzip',
          },
          body: gz,
        });
        expect(res.status).toBe(200);
        return { ok: true, exitCode: 0, compileErrors: [] };
      }),
    });

    const { server } = createBridgeServer({
      port: 0,
      projectsRoot,
      bundledUnityPackageDir: BUNDLED_UNITY_PACKAGE_DIR,
      unityCliClient: mockCli,
      unityPackageCacheDir: pkgCacheDir,
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

    try {
      // 1. Start sync -> project requires 6000.4.0f1, machine has 6000.3.20f1 -> MUST pause & ask user!
      const startRes = await fetch(`${baseUrl}/api/unity/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectPath: projectDir, scanFolders: ['Assets/UI'] }),
      });
      expect(startRes.status).toBe(202);
      const { job: initialJob } = (await startRes.json()) as {
        job: UnitySyncJobSnapshot;
      };

      const pausedJob = await waitForJobState(
        baseUrl,
        initialJob.jobId,
        (j) => j.status === 'awaiting-action'
      );
      expect(pausedJob.actionRequired?.kind).toBe('missing-editor-version');
      expect(pausedJob.actionRequired?.requiredEditorVersion).toBe('6000.4.0f1');
      expect(pausedJob.actionRequired?.installedEditors?.[0]?.version).toBe(
        '6000.3.20f1'
      );
      expect(installEditorMock).not.toHaveBeenCalled();

      // 2. User chooses to use the already-installed Unity 6000.3.20f1!
      const resolveRes = await fetch(
        `${baseUrl}/api/unity/sync/jobs/${initialJob.jobId}/resolve-editor`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'use-installed',
            editorVersion: '6000.3.20f1',
          }),
        }
      );
      expect(resolveRes.status).toBe(200);

      const doneJob = await waitForJobState(
        baseUrl,
        initialJob.jobId,
        (j) => j.status === 'completed'
      );
      expect(doneJob.mode).toBe('headless-cli');
      expect(doneJob.summary?.sprites).toBe(1);
      expect(usedEditorVersions).toEqual(['6000.3.20f1']);
      expect(installEditorMock).not.toHaveBeenCalled();

      // 3. Second sync with ZERO changes -> finishes immediately via fast-noop WITHOUT launching Unity again!
      const startRes2 = await fetch(`${baseUrl}/api/unity/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectPath: projectDir, scanFolders: ['Assets/UI'] }),
      });
      const { job: job2 } = (await startRes2.json()) as {
        job: UnitySyncJobSnapshot;
      };
      const doneJob2 = await waitForJobState(
        baseUrl,
        job2.jobId,
        (j) => j.status === 'completed'
      );
      expect(doneJob2.mode).toBe('fast-noop');
      expect(doneJob2.stats?.unchanged).toBe(1);
      expect(usedEditorVersions).toHaveLength(1); // Unity was NOT launched a second time!
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(projectDir, { recursive: true, force: true });
      fs.rmSync(projectsRoot, { recursive: true, force: true });
      fs.rmSync(pkgCacheDir, { recursive: true, force: true });
    }
  });

  it('installs missing Unity Editor only after explicit user confirmation via resolve-editor', async () => {
    const projectDir = createFakeUnityProject('6000.4.0f1');
    const projectsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-ws-inst-'));
    const pkgCacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-pkg-inst-'));
    const sprGuid = '66666666666666666666666666666666';
    writeFakeAsset(projectDir, 'Assets/UI/Panel.png', sprGuid, 'png-bytes');

    const installEditorMock = vi.fn(async (_cli, _ver, _cs, onProgress) => {
      onProgress?.({ phase: 'download', percent: 60, message: 'Downloading 60%' });
      return { ok: true };
    });

    const mockCli = createMockCliClient({
      listInstalledEditors: vi.fn(async () => []),
      installEditor: installEditorMock,
      runHeadlessSync: vi.fn(async (_cli, projPath, _ver, args) => {
        const delta: UnitySyncDeltaPayload = {
          jobId: args.jobId,
          projectPath: projPath,
          syncedAt: new Date().toISOString(),
          exporterVersion: UNITY_SYNC_PROTOCOL_VERSION,
          scanFolders: ['Assets'],
          fullReplace: true,
          upsertedSprites: [],
          upsertedFonts: [],
          upsertedSpriteAtlases: [],
          upsertedPrefabs: [],
          removedGuids: [],
          assetRecords: [],
          stats: { added: 0, modified: 0, removed: 0, unchanged: 0 },
          warnings: [],
        };
        await fetch(`${args.bridgeUrl}/api/unity/sync/delta`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(delta),
        });
        return { ok: true, exitCode: 0, compileErrors: [] };
      }),
    });

    const { server } = createBridgeServer({
      port: 0,
      projectsRoot,
      bundledUnityPackageDir: BUNDLED_UNITY_PACKAGE_DIR,
      unityCliClient: mockCli,
      unityPackageCacheDir: pkgCacheDir,
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

    try {
      const startRes = await fetch(`${baseUrl}/api/unity/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectPath: projectDir, scanFolders: ['Assets'] }),
      });
      const { job } = (await startRes.json()) as { job: UnitySyncJobSnapshot };
      const paused = await waitForJobState(
        baseUrl,
        job.jobId,
        (j) => j.status === 'awaiting-action'
      );
      expect(paused.actionRequired?.kind).toBe('missing-editor-version');
      expect(installEditorMock).not.toHaveBeenCalled();

      // User confirms install
      await fetch(`${baseUrl}/api/unity/sync/jobs/${job.jobId}/resolve-editor`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'install' }),
      });
      const done = await waitForJobState(
        baseUrl,
        job.jobId,
        (j) => j.status === 'completed'
      );
      expect(done.status).toBe('completed');
      expect(installEditorMock).toHaveBeenCalledTimes(1);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(projectDir, { recursive: true, force: true });
      fs.rmSync(projectsRoot, { recursive: true, force: true });
      fs.rmSync(pkgCacheDir, { recursive: true, force: true });
    }
  });

  it('supports queued async Pipeline sync with chunked delta upload, sharded catalog disk persistence, and workspace Unity link persistence', async () => {
    const projectDir = createFakeUnityProject('6000.3.20f1');
    const projectsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-ws-chunked-'));
    const pkgCacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-pkg-chunked-'));
    const configFilePath = path.join(projectsRoot, 'workspace.json');
    const sprGuid = '77777777777777777777777777777777';
    const prefabGuid = '88888888888888888888888888888888';
    writeFakeAsset(projectDir, 'Assets/UI/Hero.png', sprGuid, 'png-bytes');
    writeFakeAsset(projectDir, 'Assets/UI/MainMenu.prefab', prefabGuid, 'prefab-bytes');

    const runPipelineSyncMock = vi.fn(async (_cli, projPath, args) => {
      // Simulate non-blocking Pipeline command: return immediately with queued=true,
      // then stream progress and chunked delta asynchronously on a timer!
      setTimeout(async () => {
        await fetch(`${args.bridgeUrl}/api/unity/sync/jobs/${args.jobId}/progress`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ progress: 0.4, stageLabel: 'Scanning prefabs...' }),
        });

        const beginRes = await fetch(`${args.bridgeUrl}/api/unity/sync/delta/begin`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jobId: args.jobId,
            projectPath: projPath,
            syncedAt: new Date().toISOString(),
            exporterVersion: UNITY_SYNC_PROTOCOL_VERSION,
            scanFolders: ['Assets/UI'],
            fullReplace: true,
            removedGuids: [],
            stats: { added: 2, modified: 0, removed: 0, unchanged: 0 },
            warnings: [],
          }),
        });
        const { sessionId } = (await beginRes.json()) as { sessionId: string };

        // Chunk 1: sprite + assetRecords
        await fetch(`${args.bridgeUrl}/api/unity/sync/delta/chunk`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId,
            upsertedSprites: [
              {
                id: `unity_spr_${sprGuid}`,
                name: 'Hero',
                path: 'Assets/UI/Hero.png',
                unityGuid: sprGuid,
                unityAssetPath: 'Assets/UI/Hero.png',
                width: 64,
                height: 64,
                pixelsPerUnit: 100,
                border: { left: 0, bottom: 0, right: 0, top: 0 },
                pivot: { x: 0.5, y: 0.5 },
                source: 'unity-sync',
              },
            ],
            assetRecords: [
              {
                guid: sprGuid,
                assetPath: 'Assets/UI/Hero.png',
                kind: 'sprite',
                unityDependencyHash: 'h-hero',
                dependencyGuids: [],
                producedSpriteIds: [`unity_spr_${sprGuid}`],
              },
              {
                guid: prefabGuid,
                assetPath: 'Assets/UI/MainMenu.prefab',
                kind: 'prefab',
                unityDependencyHash: 'h-menu',
                dependencyGuids: [sprGuid],
                producedPrefabIds: [`unity_prefab_${prefabGuid}`],
              },
            ],
          }),
        });

        // Chunk 2: prefab (gzipped)
        const prefabChunk = zlib.gzipSync(
          Buffer.from(
            JSON.stringify({
              sessionId,
              upsertedPrefabs: [
                {
                  id: `unity_prefab_${prefabGuid}`,
                  name: 'MainMenu',
                  category: 'Unity Prefabs',
                  source: 'unity-sync',
                  unityPrefabGuid: prefabGuid,
                  unityAssetPath: 'Assets/UI/MainMenu.prefab',
                  rootNodeId: 'root',
                  nodes: {
                    root: {
                      id: 'root',
                      name: 'MainMenu',
                      active: true,
                      parentId: null,
                      childrenIds: [],
                      rectTransform: createRectTransform(),
                      components: [],
                    },
                  },
                },
              ],
            }),
            'utf8'
          )
        );
        await fetch(`${args.bridgeUrl}/api/unity/sync/delta/chunk`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Encoding': 'gzip',
          },
          body: prefabChunk,
        });

        // Commit session
        await fetch(`${args.bridgeUrl}/api/unity/sync/delta/commit`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId }),
        });
      }, 40);

      return { ok: true, queued: true };
    });

    const mockCli = createMockCliClient({
      listRunningEditors: vi.fn(async () => [
        {
          pid: 9999,
          projectPath: projectDir,
          projectName: 'FakeGame',
          editorVersion: '6000.3.20f1',
          port: 7800,
          hasPipeline: true,
          reachable: true,
        },
      ]),
      getPipelineStatus: vi.fn(async () => ({ ready: true, state: 'ready' })),
      runPipelineSync: runPipelineSyncMock,
    });

    const { server } = createBridgeServer({
      port: 0,
      projectsRoot,
      configFilePath,
      bundledUnityPackageDir: BUNDLED_UNITY_PACKAGE_DIR,
      unityCliClient: mockCli,
      unityPackageCacheDir: pkgCacheDir,
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

    try {
      const startRes = await fetch(`${baseUrl}/api/unity/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectPath: projectDir, scanFolders: ['Assets/UI'] }),
      });
      expect(startRes.status).toBe(202);
      const { job } = (await startRes.json()) as { job: UnitySyncJobSnapshot };

      const done = await waitForJobState(
        baseUrl,
        job.jobId,
        (j) => j.status === 'completed'
      );
      expect(done.mode).toBe('live-pipeline');
      expect(done.summary?.sprites).toBe(1);
      expect(done.summary?.prefabs).toBe(1);
      expect(runPipelineSyncMock).toHaveBeenCalledTimes(1);

      // Verify /api/health persisted configured Unity projectPath & scanFolders
      const healthRes = await fetch(`${baseUrl}/api/health`);
      const health = (await healthRes.json()) as {
        defaultUnityProjectPath: string | null;
        defaultUnityScanFolders: string[] | null;
      };
      expect(path.resolve(health.defaultUnityProjectPath!)).toBe(path.resolve(projectDir));
      expect(health.defaultUnityScanFolders).toEqual(['Assets/UI']);

      // Verify sharded catalog-meta.json + prefabs/*.json persisted & reloads cleanly
      const mgr2 = new UnityCatalogManager(undefined, path.join(projectsRoot, '_unity-sync'));
      const reloaded = await mgr2.loadProjectState(projectDir);
      expect(reloaded.catalog?.sprites).toHaveLength(1);
      expect(reloaded.catalog?.prefabs).toHaveLength(1);
      expect(reloaded.syncState?.exporterVersion).toBe(UNITY_SYNC_PROTOCOL_VERSION);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(projectDir, { recursive: true, force: true });
      fs.rmSync(projectsRoot, { recursive: true, force: true });
      fs.rmSync(pkgCacheDir, { recursive: true, force: true });
    }
  });

  it('fails open-editor sync job immediately when Unity reports an error instead of hanging', async () => {
    const projectDir = createFakeUnityProject('6000.3.20f1');
    const projectsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-ws-err-'));
    const pkgCacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-pkg-err-'));
    writeFakeAsset(projectDir, 'Assets/UI/Hero.png', '99999999999999999999999999999999', 'png');

    const mockCli = createMockCliClient({
      listRunningEditors: vi.fn(async () => [
        {
          pid: 1234,
          projectPath: projectDir,
          projectName: 'FakeGame',
          editorVersion: '6000.3.20f1',
          port: 7800,
          hasPipeline: true,
          reachable: true,
        },
      ]),
      getPipelineStatus: vi.fn(async () => ({ ready: true, state: 'ready' })),
      runPipelineSync: vi.fn(async (_cli, _projPath, args) => {
        setTimeout(async () => {
          await fetch(`${args.bridgeUrl}/api/unity/sync/jobs/${args.jobId}/progress`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              progress: 0,
              stageLabel: 'Upload failed',
              error: 'Simulated Unity upload failure',
            }),
          });
        }, 30);
        return { ok: true, queued: true };
      }),
    });

    const { server } = createBridgeServer({
      port: 0,
      projectsRoot,
      bundledUnityPackageDir: BUNDLED_UNITY_PACKAGE_DIR,
      unityCliClient: mockCli,
      unityPackageCacheDir: pkgCacheDir,
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

    try {
      const startRes = await fetch(`${baseUrl}/api/unity/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectPath: projectDir, scanFolders: ['Assets/UI'] }),
      });
      const { job } = (await startRes.json()) as { job: UnitySyncJobSnapshot };
      const failed = await waitForJobState(
        baseUrl,
        job.jobId,
        (j) => j.status === 'failed',
        3000
      );
      expect(failed.status).toBe('failed');
      expect(failed.error?.message).toContain('Simulated Unity upload failure');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(projectDir, { recursive: true, force: true });
      fs.rmSync(projectsRoot, { recursive: true, force: true });
      fs.rmSync(pkgCacheDir, { recursive: true, force: true });
    }
  });

  it('normalizes versions, resolves Unity executables from binary or folder, and discovers editors from Hub configs and custom paths', async () => {
    expect(normalizeUnityVersion(' 6.3.20f1 ')).toBe('6000.3.20f1');
    expect(normalizeUnityVersion('6000.3.20f1 (abcdef1234)')).toBe('6000.3.20f1');
    expect(inferUnityVersionFromPath('E:\\Unity\\6000.3.20f1\\Editor\\Unity.exe')).toBe(
      '6000.3.20f1'
    );

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-unity-disc-'));
    try {
      const secondaryRoot = path.join(tmpRoot, 'SecondaryEditors');
      const customRoot = path.join(tmpRoot, 'CustomUnity');
      const appDataDir = path.join(tmpRoot, 'AppData');
      const hubConfigDir = path.join(appDataDir, 'UnityHub');
      fs.mkdirSync(hubConfigDir, { recursive: true });

      const exeRel =
        process.platform === 'win32'
          ? path.join('Editor', 'Unity.exe')
          : process.platform === 'darwin'
            ? path.join('Unity.app', 'Contents', 'MacOS', 'Unity')
            : path.join('Editor', 'Unity');

      const secVersionDir = path.join(secondaryRoot, '6000.0.41f1');
      const secExe = path.join(secVersionDir, exeRel);
      fs.mkdirSync(path.dirname(secExe), { recursive: true });
      fs.writeFileSync(secExe, 'fake-unity-bin', 'utf8');

      const customVersionDir = path.join(customRoot, '6000.3.20f1');
      const customExe = path.join(customVersionDir, exeRel);
      fs.mkdirSync(path.dirname(customExe), { recursive: true });
      fs.writeFileSync(customExe, 'fake-unity-bin', 'utf8');

      // Resolve from version root folder, Editor folder (or .app), and direct executable
      expect(resolveUnityEditorExecutable(secVersionDir)?.executablePath).toBe(
        path.resolve(secExe)
      );
      expect(resolveUnityEditorExecutable(secExe)?.executablePath).toBe(
        path.resolve(secExe)
      );
      expect(resolveUnityEditorExecutable(path.join(tmpRoot, 'does-not-exist'))).toBeNull();

      // Write Unity Hub secondaryInstallPath.json
      fs.writeFileSync(
        path.join(hubConfigDir, 'secondaryInstallPath.json'),
        JSON.stringify(secondaryRoot),
        'utf8'
      );

      const discovered = await discoverUnityEditorsOnDisk({
        platform: process.platform,
        env: {
          ...process.env,
          APPDATA: appDataDir,
          XDG_CONFIG_HOME: appDataDir,
        },
        homeDir: tmpRoot,
        customPaths: [customVersionDir],
      });

      const versions = discovered.map((e) => e.version);
      expect(versions).toContain('6000.3.20f1');
      if (process.platform === 'win32' || process.platform === 'linux') {
        expect(versions).toContain('6000.0.41f1');
      }
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('allows resolving missing-editor-version with a manual Unity path, rejects invalid paths, persists it, and passes editorPath to headless sync', async () => {
    const projectDir = createFakeUnityProject('6000.3.20f1');
    const projectsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-ws-manual-'));
    const pkgCacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-pkg-manual-'));
    const configFilePath = path.join(projectsRoot, 'workspace.json');
    const fakeUnityDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-fake-unity-'));
    const sprGuid = '99999999999999999999999999999999';
    writeFakeAsset(projectDir, 'Assets/UI/Manual.png', sprGuid, 'png-bytes');

    const exeRel =
      process.platform === 'win32'
        ? path.join('6000.3.20f1', 'Editor', 'Unity.exe')
        : process.platform === 'darwin'
          ? path.join('6000.3.20f1', 'Unity.app', 'Contents', 'MacOS', 'Unity')
          : path.join('6000.3.20f1', 'Editor', 'Unity');
    const fakeUnityExe = path.join(fakeUnityDir, exeRel);
    fs.mkdirSync(path.dirname(fakeUnityExe), { recursive: true });
    fs.writeFileSync(fakeUnityExe, 'fake-unity-bin', 'utf8');
    const fakeVersionRoot = path.join(fakeUnityDir, '6000.3.20f1');

    let capturedEditorPath: string | undefined;
    const registerEditorPathMock = vi.fn(async () => true);

    const mockCli = createMockCliClient({
      listInstalledEditors: vi.fn(async () => []),
      registerEditorPath: registerEditorPathMock,
      runHeadlessSync: vi.fn(async (_cli, projPath, _ver, args) => {
        capturedEditorPath = args.editorPath;
        const delta: UnitySyncDeltaPayload = {
          jobId: args.jobId,
          projectPath: projPath,
          syncedAt: new Date().toISOString(),
          exporterVersion: UNITY_SYNC_PROTOCOL_VERSION,
          scanFolders: ['Assets'],
          fullReplace: true,
          upsertedSprites: [],
          upsertedFonts: [],
          upsertedSpriteAtlases: [],
          upsertedPrefabs: [],
          removedGuids: [],
          assetRecords: [],
          stats: { added: 0, modified: 0, removed: 0, unchanged: 0 },
          warnings: [],
        };
        await fetch(`${args.bridgeUrl}/api/unity/sync/delta`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(delta),
        });
        return { ok: true, exitCode: 0, compileErrors: [] };
      }),
    });

    const { server } = createBridgeServer({
      port: 0,
      projectsRoot,
      configFilePath,
      bundledUnityPackageDir: BUNDLED_UNITY_PACKAGE_DIR,
      unityCliClient: mockCli,
      unityPackageCacheDir: pkgCacheDir,
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

    try {
      const startRes = await fetch(`${baseUrl}/api/unity/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectPath: projectDir, scanFolders: ['Assets'] }),
      });
      const { job } = (await startRes.json()) as { job: UnitySyncJobSnapshot };
      const paused = await waitForJobState(
        baseUrl,
        job.jobId,
        (j) => j.status === 'awaiting-action'
      );
      expect(paused.actionRequired?.kind).toBe('missing-editor-version');

      // Invalid manual path must return 400 and leave job paused
      const badRes = await fetch(
        `${baseUrl}/api/unity/sync/jobs/${job.jobId}/resolve-editor`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'use-manual-path',
            editorPath: path.join(fakeUnityDir, 'nonexistent'),
          }),
        }
      );
      expect(badRes.status).toBe(400);

      // Valid manual path (version root folder) resolves executable and completes sync
      const goodRes = await fetch(
        `${baseUrl}/api/unity/sync/jobs/${job.jobId}/resolve-editor`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'use-manual-path',
            editorPath: fakeVersionRoot,
          }),
        }
      );
      expect(goodRes.status).toBe(200);

      const done = await waitForJobState(
        baseUrl,
        job.jobId,
        (j) => j.status === 'completed'
      );
      expect(done.status).toBe('completed');
      expect(capturedEditorPath).toBe(path.resolve(fakeUnityExe));
      expect(registerEditorPathMock).toHaveBeenCalledWith(
        '/mock/unity',
        path.resolve(fakeUnityExe)
      );

      // Verify custom editor path was persisted in workspace config
      const savedPaths = getCustomUnityEditorPaths(configFilePath);
      expect(savedPaths).toContain(path.resolve(fakeUnityExe));
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(projectDir, { recursive: true, force: true });
      fs.rmSync(projectsRoot, { recursive: true, force: true });
      fs.rmSync(pkgCacheDir, { recursive: true, force: true });
      fs.rmSync(fakeUnityDir, { recursive: true, force: true });
    }
  });
});
