import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createBlankProject,
  createScreenDocument,
  type UIStudioProject,
} from '@unity-ui-studio/schema';
import { LocalProjectStore } from '../src/projectStore.js';
import { createBridgeServer } from '../src/server.js';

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
});
