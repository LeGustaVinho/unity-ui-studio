import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  createBlankProject,
  createRectTransform,
  createScreenDocument,
  type UIStudioProject,
} from '@unity-ui-studio/schema';
import { syncInstalledAgentPluginsIfPresent } from '../src/agentPluginInstaller.js';
import { LocalProjectStore } from '../src/projectStore.js';
import { createBridgeServer } from '../src/server.js';
import {
  clearTmpStyleDiskCache,
  getCachedTmpStyles,
  loadTmpStylesFromUnityProject,
} from '../src/tmpAssetHydrator.js';
import { UnityCatalogManager } from '../src/unityCatalogManager.js';

function buildMultiScreenProject(screenCount = 60): UIStudioProject {
  const project = createBlankProject('PerfBenchmarkProject');
  const featureId = project.featureOrder[0];
  const sharedJson = JSON.stringify({
    m_CustomPayload: 'x'.repeat(320),
    m_Flags: [1, 2, 3, 4, 5],
  });

  for (let i = 0; i < screenCount; i++) {
    const sc = createScreenDocument(featureId, `Screen ${i}`, 'screen');
    sc.id = `scr_${String(i).padStart(3, '0')}`;
    const root = sc.nodes[sc.rootNodeId];
    root.unityPreservedData = {
      customComponents: [
        {
          typeName: 'Game.UI.CustomScreenController',
          shortName: 'CustomScreenController',
          scriptGuid: '11111111111111111111111111111111',
          serializedJson: sharedJson,
        },
      ],
    };
    project.screens[sc.id] = sc;
    project.features[featureId].screenIds.push(sc.id);
  }
  return project;
}

describe('Bridge Server Persistence & API Performance', () => {
  it('supports surgical loadScreen, assets-only load, cached preserved pool, /meta save, ?ack=1, and 404 negative cache', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'uistudio-perf-'));
    const projectsRoot = path.join(tmpRoot, 'projects');
    const configPath = path.join(tmpRoot, 'workspace.json');
    await fs.mkdir(projectsRoot, { recursive: true });

    const store = new LocalProjectStore(projectsRoot);
    const project = buildMultiScreenProject(60);

    // 1. Save 60-screen sharded-v2 project
    const tSave0 = performance.now();
    const saved = await store.saveProject(project);
    const fullSaveMs = performance.now() - tSave0;
    expect(fullSaveMs).toBeLessThan(5000);

    // 2. Surgical single-screen load reads only target screen + cached preserved pool
    const loadedScreen = await store.loadScreen(saved.id, 'scr_025');
    expect(loadedScreen?.screen?.id).toBe('scr_025');
    expect(
      loadedScreen?.screen?.nodes[loadedScreen.screen.rootNodeId].unityPreservedData
        ?.customComponents?.[0]?.shortName
    ).toBe('CustomScreenController');

    // 3. Assets-only load skips all 60 screens
    const assetsOnly = await store.loadProjectAssetsOnly(saved.id);
    expect(assetsOnly?.id).toBe(saved.id);
    expect(Object.keys(assetsOnly?.screens ?? {}).length).toBe(0);

    // 4. Consecutive incremental saveScreen reuses cached preserved pool and stays fast
    const targetScreen = structuredClone(saved.screens['scr_025']);
    targetScreen.name = 'Screen 25 Renamed';
    const tInc0 = performance.now();
    const incRes = await store.saveScreen(saved.id, targetScreen);
    const incMs = performance.now() - tInc0;
    expect(incRes?.screen.name).toBe('Screen 25 Renamed');
    expect(incMs).toBeLessThan(500);

    // 4b. Regression: concurrent saveScreen calls adding distinct preserved blobs must NEVER clobber each other
    const scrA = structuredClone(saved.screens['scr_001']);
    scrA.nodes[scrA.rootNodeId].unityPreservedData = {
      customComponents: [
        {
          typeName: 'Game.UI.AlphaController',
          shortName: 'AlphaController',
          scriptGuid: '22222222222222222222222222222222',
          serializedJson: JSON.stringify({ alpha: 'A'.repeat(260) }),
        },
      ],
    };
    const scrB = structuredClone(saved.screens['scr_002']);
    scrB.nodes[scrB.rootNodeId].unityPreservedData = {
      customComponents: [
        {
          typeName: 'Game.UI.BetaController',
          shortName: 'BetaController',
          scriptGuid: '33333333333333333333333333333333',
          serializedJson: JSON.stringify({ beta: 'B'.repeat(260) }),
        },
      ],
    };
    await Promise.all([
      store.saveScreen(saved.id, scrA),
      store.saveScreen(saved.id, scrB),
    ]);
    const reloadedA = await store.loadScreen(saved.id, 'scr_001');
    const reloadedB = await store.loadScreen(saved.id, 'scr_002');
    expect(
      reloadedA?.screen?.nodes[scrA.rootNodeId].unityPreservedData?.customComponents?.[0]?.shortName
    ).toBe('AlphaController');
    expect(
      reloadedB?.screen?.nodes[scrB.rootNodeId].unityPreservedData?.customComponents?.[0]?.shortName
    ).toBe('BetaController');

    // 5. Manifest-only saveProjectMeta updates project.uistudio.json without touching screens
    const metaRes = await store.saveProjectMeta(saved.id, {
      name: 'PerfBenchmarkProject v2',
      activeDevicePresetId: saved.activeDevicePresetId,
    });
    expect(metaRes?.name).toBe('PerfBenchmarkProject v2');

    // 5b. Regression: invalid meta patch is rejected by Zod validation
    await expect(
      store.saveProjectMeta(saved.id, {
        // @ts-expect-error intentional invalid payload for validation test
        canvasConfig: { referenceResolution: 'invalid' },
      })
    ).rejects.toThrow(/validation failed/i);

    // 6. Verify HTTP routes via createBridgeServer
    const { server } = createBridgeServer({
      projectsRoot,
      configFilePath: configPath,
      port: 0,
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // GET surgical screen
      const scrResp = await fetch(
        `${baseUrl}/api/projects/${encodeURIComponent(saved.id)}/screens/scr_025`
      );
      expect(scrResp.status).toBe(200);
      const scrJson = (await scrResp.json()) as { screen: { name: string } };
      expect(scrJson.screen.name).toBe('Screen 25 Renamed');

      // PUT /meta
      const metaResp = await fetch(
        `${baseUrl}/api/projects/${encodeURIComponent(saved.id)}/meta`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ meta: { name: 'PerfBenchmarkProject v3' } }),
        }
      );
      expect(metaResp.status).toBe(200);
      const metaJson = (await metaResp.json()) as { ok: boolean; updatedAt: string };
      expect(metaJson.ok).toBe(true);
      expect(typeof metaJson.updatedAt).toBe('string');

      // PUT full project with ?ack=1 returns tiny ack payload without echoing project
      const ackResp = await fetch(
        `${baseUrl}/api/projects/${encodeURIComponent(saved.id)}?ack=1`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ project: { ...saved, name: 'PerfBenchmarkProject v4' } }),
        }
      );
      expect(ackResp.status).toBe(200);
      const ackJson = (await ackResp.json()) as Record<string, unknown>;
      expect(ackJson.ok).toBe(true);
      expect(ackJson.project).toBeUndefined();

      // GET missing Unity GUID twice: second request hits 15s negative cache immediately
      const missingGuid = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
      const r1 = await fetch(`${baseUrl}/api/unity/asset/${missingGuid}`);
      expect(r1.status).toBe(404);
      const tNeg0 = performance.now();
      const r2 = await fetch(`${baseUrl}/api/unity/asset/${missingGuid}`);
      const negMs = performance.now() - tNeg0;
      expect(r2.status).toBe(404);
      expect(negMs).toBeLessThan(100);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('loads cached Unity catalog metadata lazily on startup without eagerly parsing prefab shards, backfills legacy prefabSummaries, and serves prefabs on demand', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'uistudio-lazy-cat-'));
    const projectsRoot = path.join(tmpRoot, 'projects');
    const unityRoot = path.join(tmpRoot, 'UnityGame');
    const configPath = path.join(tmpRoot, 'workspace.json');
    await fs.mkdir(path.join(unityRoot, 'Assets', 'Resources'), { recursive: true });
    await fs.mkdir(projectsRoot, { recursive: true });

    // Seed a TMP_StyleSheet so async TMP discovery is also verified
    await fs.writeFile(
      path.join(unityRoot, 'Assets', 'Resources', 'Default Style Sheet.asset'),
      `%YAML 1.1\n--- !u!114 &11400000\nMonoBehaviour:\n  m_Name: Default Style Sheet\n  m_StyleList:\n  - m_Name: titleGold\n    m_HashCode: 7\n    m_OpeningDefinition: <color=#ffd700>\n    m_ClosingDefinition: </color>\n`,
      'utf8'
    );

    try {
      clearTmpStyleDiskCache();
      expect(getCachedTmpStyles(unityRoot)).toBeUndefined();
      const asyncStyles = await loadTmpStylesFromUnityProject(unityRoot);
      expect(asyncStyles?.['titleGold']?.openingDefinition).toBe('<color=#ffd700>');
      expect(getCachedTmpStyles(unityRoot)?.['titleGold']?.name).toBe('titleGold');

      // 1. Seed a sharded catalog using UnityCatalogManager.setFullCatalog
      const syncRoot = path.join(projectsRoot, '_unity-sync');
      const writer = new UnityCatalogManager(undefined, syncRoot);
      const prefabGuid = '44444444444444444444444444444444';
      const prefabId = `unity_prefab_${prefabGuid}`;
      await writer.applyDelta({
        projectPath: unityRoot,
        syncedAt: '2026-06-01T00:00:00.000Z',
        exporterVersion: 2,
        scanFolders: ['Assets'],
        fullReplace: true,
        upsertedSprites: [],
        upsertedFonts: [],
        upsertedSpriteAtlases: [],
        upsertedPrefabs: [
          {
            id: prefabId,
            name: 'HeroBanner',
            category: 'Unity Prefabs',
            source: 'unity-sync',
            unityPrefabGuid: prefabGuid,
            unityAssetPath: 'Assets/UI/HeroBanner.prefab',
            rootNodeId: 'root',
            nodes: {
              root: {
                id: 'root',
                name: 'HeroBanner',
                active: true,
                parentId: null,
                childrenIds: [],
                rectTransform: createRectTransform(),
                components: [],
                unityPreservedData: {
                  customComponents: [
                    {
                      typeName: 'Game.UI.BannerCtrl',
                      shortName: 'BannerCtrl',
                      scriptGuid: '55555555555555555555555555555555',
                      serializedJson: '{}',
                    },
                  ],
                },
              },
            },
          },
        ],
        removedGuids: [],
        assetRecords: [],
        stats: { added: 1, modified: 0, removed: 0, unchanged: 0 },
        warnings: [],
      });

      // Verify catalog-meta.json persisted prefabSummaries
      const syncDirs = await fs.readdir(syncRoot);
      const metaPath = path.join(syncRoot, syncDirs[0], 'catalog-meta.json');
      const metaRaw = JSON.parse(await fs.readFile(metaPath, 'utf8')) as {
        prefabSummaries?: Array<{ id: string; name: string; contentHash?: string }>;
      };
      expect(metaRaw.prefabSummaries).toHaveLength(1);
      expect(metaRaw.prefabSummaries?.[0].id).toBe(prefabId);
      expect(metaRaw.prefabSummaries?.[0].contentHash).toBeTruthy();

      // 2. Boot Bridge Server — /api/health, /api/unity/catalog/summary, and on-demand /prefab/:id all work lazily
      const { server, unityCatalog } = createBridgeServer({
        projectsRoot,
        configFilePath: configPath,
        port: 0,
      });
      await new Promise<void>((resolve) => server.listen(0, resolve));
      const addr = server.address();
      const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
      try {
        const healthRes = await fetch(`${baseUrl}/api/health`);
        expect(healthRes.status).toBe(200);
        // Active catalog loaded metadata-only (did not eagerly populate full prefabs array)
        expect(unityCatalog.getActiveCatalog()?.prefabs).toHaveLength(0);

        const summaryRes = await fetch(`${baseUrl}/api/unity/catalog/summary`);
        expect(summaryRes.status).toBe(200);
        const summaryJson = (await summaryRes.json()) as {
          catalog: { prefabs: Array<{ id: string; name: string }> };
        };
        expect(summaryJson.catalog.prefabs).toHaveLength(1);
        expect(summaryJson.catalog.prefabs[0].name).toBe('HeroBanner');

        // On-demand single prefab load works in both preview and full modes
        const previewRes = await fetch(
          `${baseUrl}/api/unity/catalog/prefab/${encodeURIComponent(prefabId)}?mode=preview`
        );
        expect(previewRes.status).toBe(200);
        const previewJson = (await previewRes.json()) as {
          prefab: { id: string; nodes: Record<string, { unityPreservedData?: unknown }> };
        };
        expect(previewJson.prefab.id).toBe(prefabId);
        expect(previewJson.prefab.nodes.root.unityPreservedData).toBeUndefined();

        const fullRes = await fetch(
          `${baseUrl}/api/unity/catalog/prefab/${encodeURIComponent(prefabGuid)}?mode=full`
        );
        expect(fullRes.status).toBe(200);
        const fullJson = (await fullRes.json()) as {
          prefab: { id: string; nodes: Record<string, { unityPreservedData?: unknown }> };
        };
        expect(fullJson.prefab.nodes.root.unityPreservedData).toBeDefined();
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }

      // 3. Simulate legacy catalog-meta.json (without prefabSummaries) -> backfills on demand
      delete metaRaw.prefabSummaries;
      await fs.writeFile(metaPath, JSON.stringify(metaRaw), 'utf8');

      const legacyReader = new UnityCatalogManager(undefined, syncRoot);
      const loadedLegacy = await legacyReader.loadMostRecentCachedCatalog(undefined, {
        metadataOnly: true,
      });
      expect(loadedLegacy).toBe(true);
      expect(legacyReader.getActiveCatalog()?.prefabs).toHaveLength(0);
      const backfilled = await legacyReader.getCatalogSummaryAsync();
      expect(backfilled?.prefabs).toHaveLength(1);
      expect(backfilled?.prefabs[0].name).toBe('HeroBanner');
    } finally {
      clearTmpStyleDiskCache();
      await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('syncInstalledAgentPluginsIfPresent skips synchronous shell command lookups when checking installed plugins', async () => {
    const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'uistudio-agent-fast-'));
    const commandExistsSpy = vi.fn(() => null);
    try {
      const res = await syncInstalledAgentPluginsIfPresent({
        homeDir: tmpHome,
        cwd: tmpHome,
        commandExists: commandExistsSpy,
      });
      expect(res.updated).toHaveLength(0);
      expect(commandExistsSpy).not.toHaveBeenCalled();
    } finally {
      await fs.rm(tmpHome, { recursive: true, force: true }).catch(() => undefined);
    }
  });
});
