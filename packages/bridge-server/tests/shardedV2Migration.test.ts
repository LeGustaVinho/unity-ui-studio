import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createBlankProject,
  createDefaultComponent,
  createNode,
  type PrefabAsset,
  type ScreenAlternative,
  type SpriteAsset,
  type UIStudioProject,
  type UnityPreservedNodeData,
  validateProject,
} from '@unity-ui-studio/schema';
import {
  buildUnityExportBundle,
  createBridgeServer,
  ensureWorkspaceGitignore,
  LocalProjectStore,
  type ProjectMigrationReport,
  type ShardedProjectManifest,
  type ShardedV2ProjectManifest,
  WORKSPACE_GITIGNORE_BEGIN,
} from '../src/server.js';

function makeHeavyPreserved(sourcePath: string, repeatedPayloadSeed = 'btn'): UnityPreservedNodeData {
  // Simulate typical Unity EditorJsonUtility.ToJson payloads (~2 KB each)
  const hugeImgJson = JSON.stringify({
    m_ObjectHideFlags: 0,
    m_Material: { fileID: 0 },
    m_Color: { r: 1, g: 1, b: 1, a: 1 },
    m_RaycastTarget: 1,
    m_RaycastPadding: { x: 0, y: 0, z: 0, w: 0 },
    m_Maskable: 1,
    m_Sprite: { fileID: 21300000, guid: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', type: 3 },
    m_Type: 1,
    m_PreserveAspect: 0,
    m_FillCenter: 1,
    m_FillMethod: 4,
    m_FillAmount: 1,
    m_FillClockwise: 1,
    m_FillOrigin: 0,
    m_UseSpriteMesh: 0,
    m_PixelsPerUnitMultiplier: 1,
    seed: repeatedPayloadSeed,
    paddingBlob: 'x'.repeat(1200),
  });
  const hugeCustomJson = JSON.stringify({
    m_Enabled: 1,
    m_Script: { fileID: 11500000, guid: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', type: 3 },
    animCurve: Array.from({ length: 24 }, (_, idx) => ({
      time: idx / 24,
      value: Math.sin(idx),
      inSlope: 0,
      outSlope: 0,
    })),
    seed: repeatedPayloadSeed,
  });

  return {
    unitySourcePath: sourcePath,
    tag: 'Untagged',
    layer: 5,
    supportedComponentExtras: {
      Image: {
        serializedJson: hugeImgJson,
      },
    },
    customComponents: [
      {
        typeName: 'Game.UI.TweenPunch, Assembly-CSharp',
        shortName: 'TweenPunch',
        scriptGuid: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        serializedJson: hugeCustomJson,
      },
    ],
  };
}

function buildHeavyLegacyProject(name: string): UIStudioProject {
  const project = createBlankProject(name);
  const screenId = Object.keys(project.screens)[0];
  const screen = project.screens[screenId];

  // Add 1 local sprite + 1 referenced unity-sync sprite + 1 favorited unity-sync sprite + 600 unused unity-sync sprites
  project.assets.sprites['local_logo'] = {
    id: 'local_logo',
    name: 'LocalLogo',
    path: 'assets/sprites/local_logo.png',
    width: 128,
    height: 128,
    pixelsPerUnit: 100,
    border: { left: 0, bottom: 0, right: 0, top: 0 },
    pivot: { x: 0.5, y: 0.5 },
    source: 'local',
  };

  project.assets.sprites['unity_spr_used'] = {
    id: 'unity_spr_used',
    name: 'UsedButtonBg',
    path: 'Assets/UI/UsedButtonBg.png',
    url: '/api/unity/asset/11111111111111111111111111111111',
    unityGuid: '11111111111111111111111111111111',
    unityAssetPath: 'Assets/UI/UsedButtonBg.png',
    width: 256,
    height: 128,
    pixelsPerUnit: 100,
    border: { left: 16, bottom: 16, right: 16, top: 16 },
    pivot: { x: 0.5, y: 0.5 },
    source: 'unity-sync',
  };

  project.assets.sprites['unity_spr_fav'] = {
    id: 'unity_spr_fav',
    name: 'FavoriteStar',
    path: 'Assets/UI/FavoriteStar.png',
    unityGuid: '22222222222222222222222222222222',
    unityAssetPath: 'Assets/UI/FavoriteStar.png',
    width: 64,
    height: 64,
    pixelsPerUnit: 100,
    border: { left: 0, bottom: 0, right: 0, top: 0 },
    pivot: { x: 0.5, y: 0.5 },
    source: 'unity-sync',
  };

  for (let i = 0; i < 600; i++) {
    const id = `unity_spr_unused_${i}`;
    project.assets.sprites[id] = {
      id,
      name: `UnusedIcon_${i}`,
      path: `Assets/Art/Icons/UnusedIcon_${i}.png`,
      url: `/api/unity/asset/${String(i).padStart(32, '0')}`,
      unityGuid: String(i).padStart(32, '0'),
      unityAssetPath: `Assets/Art/Icons/UnusedIcon_${i}.png`,
      width: 128,
      height: 128,
      pixelsPerUnit: 100,
      border: { left: 0, bottom: 0, right: 0, top: 0 },
      pivot: { x: 0.5, y: 0.5 },
      source: 'unity-sync',
    };
  }

  project.assets.favorites = ['sprite:unity_spr_fav'];
  project.assets.tmpStyles = {
    GoldTitle: {
      name: 'GoldTitle',
      openingDefinition: '<color=#FFD700><b>',
      closingDefinition: '</b></color>',
    },
  };

  // Add 1 unused cached unity-sync prefab and 1 local template
  const unusedUnityPrefab: PrefabAsset = {
    id: 'unity_prefab_unused',
    name: 'UnusedUnityModal',
    category: 'Popups',
    source: 'unity-sync',
    unityPrefabGuid: 'cccccccccccccccccccccccccccccccc',
    unityAssetPath: 'Assets/Prefabs/UnusedUnityModal.prefab',
    rootNodeId: 'up_root',
    nodes: {
      up_root: {
        ...createNode('UnusedUnityModal', null, {}, [], 'up_root'),
        unityPreservedData: makeHeavyPreserved('', 'unused_modal'),
      },
    },
  };
  const localTemplate: PrefabAsset = {
    id: 'tpl_local_badge',
    name: 'LocalBadge',
    category: 'Badges',
    source: 'local',
    rootNodeId: 'lb_root',
    nodes: {
      lb_root: createNode('LocalBadge', null, { sizeDelta: { x: 100, y: 40 } }, [
        createDefaultComponent('Image'),
      ], 'lb_root'),
    },
  };
  project.prefabs[unusedUnityPrefab.id] = unusedUnityPrefab;
  project.prefabs[localTemplate.id] = localTemplate;

  // Populate 30 nodes on MainScreen with repeated Unity preserved payloads & used sprite
  for (let i = 0; i < 30; i++) {
    const id = `card_${i}`;
    const img = createDefaultComponent('Image');
    if (img.type === 'Image') {
      img.spriteId = 'unity_spr_used';
      img.imageType = 'Sliced';
    }
    screen.nodes[id] = {
      ...createNode(
        `Card_${i}`,
        screen.rootNodeId,
        { anchoredPosition: { x: (i % 5) * 180, y: -Math.floor(i / 5) * 200 }, sizeDelta: { x: 160, y: 180 } },
        [img, createDefaultComponent('Button')],
        id
      ),
      unityPreservedData: makeHeavyPreserved(`Cards/Card_${i}`, 'shared_card'),
    };
    screen.nodes[screen.rootNodeId].childrenIds.push(id);
  }

  // Add 6 alternatives cloning the heavy node tree (simulating states: Loading, Empty, Error, Sale, VIP, Event)
  screen.alternatives = {};
  screen.alternativeOrder = [];
  for (const stateName of ['Loading', 'Empty', 'Error', 'Sale', 'VIP', 'Event']) {
    const altId = `alt_${stateName.toLowerCase()}`;
    const alt: ScreenAlternative = {
      id: altId,
      name: stateName,
      kind: 'state',
      rootNodeId: screen.rootNodeId,
      nodes: JSON.parse(JSON.stringify(screen.nodes)),
    };
    screen.alternatives[altId] = alt;
    screen.alternativeOrder.push(altId);
  }

  return project;
}

function writeLegacyShardedV1(projectDir: string, project: UIStudioProject): void {
  fs.mkdirSync(path.join(projectDir, 'features', 'Core'), { recursive: true });
  fs.mkdirSync(path.join(projectDir, 'templates'), { recursive: true });

  const screenFiles: Record<string, string> = {};
  for (const [sid, sc] of Object.entries(project.screens)) {
    const rel = `features/Core/${sc.name}__${sid}.json`;
    screenFiles[sid] = rel;
    fs.writeFileSync(
      path.join(projectDir, rel),
      JSON.stringify(sc, null, 2) + '\n',
      'utf8'
    );
  }
  const templateFiles: Record<string, string> = {};
  for (const [pid, pf] of Object.entries(project.prefabs)) {
    const rel = `templates/${pf.name}__${pid}.json`;
    templateFiles[pid] = rel;
    fs.writeFileSync(
      path.join(projectDir, rel),
      JSON.stringify(pf, null, 2) + '\n',
      'utf8'
    );
  }
  fs.writeFileSync(
    path.join(projectDir, 'assets.json'),
    JSON.stringify(project.assets, null, 2) + '\n',
    'utf8'
  );

  const manifest: ShardedProjectManifest = {
    storageFormat: 'sharded-v1',
    schemaVersion: project.schemaVersion,
    id: project.id,
    name: project.name,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    canvasConfig: project.canvasConfig,
    devicePresets: project.devicePresets,
    activeDevicePresetId: project.activeDevicePresetId,
    features: project.features,
    featureOrder: project.featureOrder,
    transitions: project.transitions,
    assetsFile: 'assets.json',
    screenFiles,
    templateFiles,
  };
  fs.writeFileSync(
    path.join(projectDir, 'project.uistudio.json'),
    JSON.stringify(manifest, null, 2) + '\n',
    'utf8'
  );
}

function collectAllJsonFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (cur: string) => {
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith('.json')) out.push(full);
    }
  };
  walk(dir);
  return out;
}

describe('sharded-v2 persistence, chunking, automatic migration, rollback, and .gitignore', () => {
  it('detects and migrates legacy sharded-v1 projects with massive size reduction, 2-level preserved dedup, sharded alternatives, and lossless round-trip', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-v2-mig-'));
    try {
      const project = buildHeavyLegacyProject('Heavy Sharded V1');
      const store = new LocalProjectStore(tmpRoot);
      const projDir = store.getProjectDir(project.id);
      writeLegacyShardedV1(projDir, project);

      // Summary detects legacy sharded-v1 and flags needsMigration
      const beforeList = await store.listProjects();
      expect(beforeList).toHaveLength(1);
      expect(beforeList[0].storageFormat).toBe('sharded-v1');
      expect(beforeList[0].needsMigration).toBe(true);

      // Dry-run does NOT mutate disk
      const dryReport = await store.migrateProject(project.id, { dryRun: true });
      expect(dryReport).not.toBeNull();
      expect(dryReport!.dryRun).toBe(true);
      expect(dryReport!.from).toBe('sharded-v1');
      expect(dryReport!.to).toBe('sharded-v2');
      expect(dryReport!.savedPercent).toBeGreaterThan(80);
      expect(dryReport!.prunedUnreferencedUnityAssets.sprites).toBe(600);
      expect(dryReport!.prunedUnreferencedUnityAssets.prefabs).toBe(1);
      expect(dryReport!.preservedBlobsDeduplicated).toBeGreaterThan(100);
      expect(fs.existsSync(path.join(projDir, 'assets.json'))).toBe(true);

      // Opening via loadProjectWithMigration auto-migrates to sharded-v2
      const opened = await store.loadProjectWithMigration(project.id, {
        autoMigrate: true,
      });
      expect(opened).not.toBeNull();
      expect(opened!.storageFormat).toBe('sharded-v2');
      expect(opened!.migration).toBeDefined();
      expect(opened!.migration!.bytesAfter).toBeLessThan(
        opened!.migration!.bytesBefore * 0.2
      );

      // Legacy assets.json is removed and sharded-v2 manifest + alternatives + preserved pool exist
      expect(fs.existsSync(path.join(projDir, 'assets.json'))).toBe(false);
      const manifest = JSON.parse(
        fs.readFileSync(path.join(projDir, 'project.uistudio.json'), 'utf8')
      ) as ShardedV2ProjectManifest;
      expect(manifest.storageFormat).toBe('sharded-v2');
      expect(manifest.preservedIndexFile).toBe('preserved/index.json');
      const mainScreenId = Object.keys(project.screens)[0];
      expect(
        Object.keys(manifest.screenAlternativeFiles?.[mainScreenId] ?? {})
      ).toHaveLength(6);

      // Loaded project retains 100% of screens, alternatives, unityPreservedData, local/used/fav sprites, tmpStyles, favorites, and local templates
      const loaded = opened!.project;
      expect(validateProject(loaded).success).toBe(true);
      // Legacy full-tree alternatives auto-migrate to kind: 'standalone' with 100% lossless nodes/preserved data
      const expectedScreen = JSON.parse(
        JSON.stringify(project.screens[mainScreenId])
      );
      for (const alt of Object.values(expectedScreen.alternatives ?? {})) {
        (alt as ScreenAlternative).kind = 'standalone';
      }
      expect(loaded.screens[mainScreenId]).toEqual(expectedScreen);
      expect(loaded.assets.tmpStyles).toEqual(project.assets.tmpStyles);
      expect(loaded.assets.favorites).toEqual(project.assets.favorites);
      expect(loaded.assets.sprites['local_logo']).toBeDefined();
      expect(loaded.assets.sprites['unity_spr_used']).toBeDefined();
      expect(loaded.assets.sprites['unity_spr_fav']).toBeDefined();
      expect(loaded.assets.sprites['unity_spr_unused_0']).toBeUndefined();
      expect(loaded.prefabs['tpl_local_badge']).toEqual(
        project.prefabs['tpl_local_badge']
      );
      expect(loaded.prefabs['unity_prefab_unused']).toBeUndefined();

      // Re-migrating an already v2 project is a no-op
      expect(await store.migrateProject(project.id)).toBeNull();

      // Export bundle still produces a clean valid Unity manifest
      const bundle = await buildUnityExportBundle(loaded, store);
      const exportedManifest = JSON.parse(bundle.manifestJson) as UIStudioProject;
      expect(validateProject(exportedManifest).success).toBe(true);
      expect(
        exportedManifest.screens[mainScreenId].nodes['card_0'].unityPreservedData
      ).toEqual(project.screens[mainScreenId].nodes['card_0'].unityPreservedData);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('enforces maxShardBytes ceiling across assets, screen nodes, alternatives, templates, and preserved pool', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-v2-chunks-'));
    try {
      // Use a tight 4 KB budget to deterministically exercise multi-chunk splitting everywhere
      const budget = 4096;
      const store = new LocalProjectStore(tmpRoot, undefined, {
        maxShardBytes: budget,
      });
      const project = buildHeavyLegacyProject('Chunked Stress');
      // Also add 40 local sprites so assets/sprites splits into multiple parts
      for (let i = 0; i < 40; i++) {
        project.assets.sprites[`local_spr_${i}`] = {
          id: `local_spr_${i}`,
          name: `LocalBadgeIconNumber_${i}`,
          path: `assets/sprites/local_spr_${i}_LocalBadgeIconNumber_${i}.png`,
          width: 128,
          height: 128,
          pixelsPerUnit: 100,
          border: { left: 8, bottom: 8, right: 8, top: 8 },
          pivot: { x: 0.5, y: 0.5 },
          source: 'local',
        };
      }

      await store.saveProject(project);
      const projDir = store.getProjectDir(project.id);
      const manifest = JSON.parse(
        fs.readFileSync(path.join(projDir, 'project.uistudio.json'), 'utf8')
      ) as ShardedV2ProjectManifest;

      // Verify multi-part chunking triggered for assets, screen nodes, and preserved pool
      expect(manifest.assetsFiles.sprites.length).toBeGreaterThan(1);
      expect(manifest.assetsFiles.sprites[0]).toMatch(/assets\/sprites\.part-001\.json$/);

      const mainScreenId = Object.keys(project.screens)[0];
      const screenHeader = JSON.parse(
        fs.readFileSync(path.join(projDir, manifest.screenFiles[mainScreenId]), 'utf8')
      ) as { nodeChunkFiles?: string[] };
      expect(screenHeader.nodeChunkFiles?.length ?? 0).toBeGreaterThan(1);

      const poolIdx = JSON.parse(
        fs.readFileSync(path.join(projDir, manifest.preservedIndexFile!), 'utf8')
      ) as { chunks: string[] };
      expect(poolIdx.chunks.length).toBeGreaterThan(1);

      // Every single chunk file stays strictly within maxShardBytes
      for (const jsonFile of collectAllJsonFiles(projDir)) {
        const size = fs.statSync(jsonFile).size;
        expect(size).toBeLessThanOrEqual(budget);
      }

      // Full reload reconstructs every screen, alternative, preserved payload, and local sprite identically
      const reloaded = await store.loadProject(project.id);
      expect(reloaded).not.toBeNull();
      expect(validateProject(reloaded!).success).toBe(true);
      const expectedReloadedScreen = JSON.parse(
        JSON.stringify(project.screens[mainScreenId])
      );
      for (const alt of Object.values(expectedReloadedScreen.alternatives ?? {})) {
        (alt as ScreenAlternative).kind = 'standalone';
      }
      expect(reloaded!.screens[mainScreenId]).toEqual(expectedReloadedScreen);
      expect(Object.keys(reloaded!.assets.sprites).filter((k) => k.startsWith('local_spr_'))).toHaveLength(40);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('rolls back cleanly without losing any data if an error occurs mid-migration', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-v2-rollback-'));
    try {
      const project = buildHeavyLegacyProject('Rollback Safety');
      const store = new LocalProjectStore(tmpRoot);
      const projDir = store.getProjectDir(project.id);
      writeLegacyShardedV1(projDir, project);

      const originalManifest = fs.readFileSync(
        path.join(projDir, 'project.uistudio.json'),
        'utf8'
      );
      const originalAssets = fs.readFileSync(
        path.join(projDir, 'assets.json'),
        'utf8'
      );

      await expect(
        store.migrateProject(project.id, {
          _injectFailureBeforeCommit: () => {
            throw new Error('Simulated disk write failure');
          },
        })
      ).rejects.toThrow('Simulated disk write failure');

      // Legacy files restored byte-for-byte, no backup dir or v2 preserved dir left behind
      expect(
        fs.readFileSync(path.join(projDir, 'project.uistudio.json'), 'utf8')
      ).toBe(originalManifest);
      expect(fs.readFileSync(path.join(projDir, 'assets.json'), 'utf8')).toBe(
        originalAssets
      );
      expect(fs.existsSync(path.join(projDir, 'preserved'))).toBe(false);
      const leftovers = fs
        .readdirSync(projDir)
        .filter((e) => e.startsWith('.uistudio-migration-backup-'));
      expect(leftovers).toEqual([]);

      // Legacy project still loads cleanly after failed migration
      const loaded = await store.loadProject(project.id);
      expect(loaded?.name).toBe('Rollback Safety');
      expect(Object.keys(loaded!.assets.sprites)).toHaveLength(
        Object.keys(project.assets.sprites).length
      );
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('auto-migrates legacy monolithic projects via Bridge HTTP open, persists newly referenced Unity sprites on incremental saveScreen, and manages workspace .gitignore idempotently', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-v2-http-'));
    const configPath = path.join(tmpRoot, '_cfg', 'workspace.json');
    try {
      // Seed a user .gitignore with custom rules before starting Bridge
      fs.writeFileSync(
        path.join(tmpRoot, '.gitignore'),
        '*.log\ncustom-ignore/\n',
        'utf8'
      );

      // Seed a legacy monolithic project on disk
      const mono = createBlankProject('Monolithic Legacy');
      const monoDir = path.join(tmpRoot, mono.id);
      fs.mkdirSync(monoDir, { recursive: true });
      fs.writeFileSync(
        path.join(monoDir, 'project.uistudio.json'),
        JSON.stringify(mono, null, 2),
        'utf8'
      );

      const { server } = createBridgeServer({
        port: 0,
        projectsRoot: tmpRoot,
        configFilePath: configPath,
      });
      await new Promise<void>((resolve) => server.listen(0, resolve));
      try {
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : 0;

        // Wait for health & verify .gitignore updated idempotently preserving user rules
        await fetch(`http://127.0.0.1:${port}/api/health`);
        const gitignoreText = fs.readFileSync(
          path.join(tmpRoot, '.gitignore'),
          'utf8'
        );
        expect(gitignoreText).toContain('*.log');
        expect(gitignoreText).toContain('custom-ignore/');
        expect(gitignoreText).toContain(WORKSPACE_GITIGNORE_BEGIN);
        expect(gitignoreText).toContain('_unity-sync/');
        expect(gitignoreText).toContain('_unity-raster-cache/');

        // Calling ensureWorkspaceGitignore again is a no-op
        const second = await ensureWorkspaceGitignore(tmpRoot);
        expect(second.updated).toBe(false);

        // Open monolithic project via GET /api/projects/:id -> auto-migrates and returns migration report
        const openRes = await fetch(
          `http://127.0.0.1:${port}/api/projects/${mono.id}`
        );
        expect(openRes.status).toBe(200);
        const openData = (await openRes.json()) as {
          project: UIStudioProject;
          migration?: ProjectMigrationReport;
        };
        expect(openData.migration).toBeDefined();
        expect(openData.migration!.from).toBe('monolithic');
        expect(openData.migration!.to).toBe('sharded-v2');

        const migratedManifest = JSON.parse(
          fs.readFileSync(path.join(monoDir, 'project.uistudio.json'), 'utf8')
        ) as ShardedV2ProjectManifest;
        expect(migratedManifest.storageFormat).toBe('sharded-v2');

        // Incremental saveScreen referencing a brand-new unity-sync sprite + atlas persists them
        const screenId = Object.keys(openData.project.screens)[0];
        const screen = JSON.parse(
          JSON.stringify(openData.project.screens[screenId])
        );
        const newSprite: SpriteAsset = {
          id: 'unity_spr_picked_live',
          name: 'PickedLiveIcon',
          path: 'Assets/UI/PickedLiveIcon.png',
          unityGuid: 'dddddddddddddddddddddddddddddddd',
          unityAssetPath: 'Assets/UI/PickedLiveIcon.png',
          width: 96,
          height: 96,
          pixelsPerUnit: 100,
          border: { left: 0, bottom: 0, right: 0, top: 0 },
          pivot: { x: 0.5, y: 0.5 },
          source: 'unity-sync',
        };
        const secondSprite: SpriteAsset = {
          id: 'unity_spr_picked_live_2',
          name: 'PickedLiveIcon2',
          path: 'Assets/UI/PickedLiveIcon2.png',
          unityGuid: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
          unityAssetPath: 'Assets/UI/PickedLiveIcon2.png',
          width: 96,
          height: 96,
          pixelsPerUnit: 100,
          border: { left: 0, bottom: 0, right: 0, top: 0 },
          pivot: { x: 0.5, y: 0.5 },
          source: 'unity-sync',
        };
        const imgComp = createDefaultComponent('Image');
        if (imgComp.type === 'Image') {
          imgComp.spriteId = newSprite.id;
          imgComp.spriteAtlasId = 'unity_atlas_ui';
        }
        screen.nodes['live_icon'] = createNode(
          'LiveIcon',
          screen.rootNodeId,
          {},
          [imgComp],
          'live_icon'
        );
        screen.nodes[screen.rootNodeId].childrenIds.push('live_icon');

        const saveRes = await fetch(
          `http://127.0.0.1:${port}/api/projects/${mono.id}/screens/${screenId}`,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              screen,
              referencedAssets: {
                sprites: [newSprite],
                spriteAtlases: [
                  {
                    id: 'unity_atlas_ui',
                    name: 'UIAtlas',
                    path: 'Assets/UI/UIAtlas.spriteatlas',
                    spriteIds: [newSprite.id],
                    source: 'unity-sync',
                  },
                ],
              },
            }),
          }
        );
        expect(saveRes.status).toBe(200);

        // Second incremental save picking another sprite from the SAME existing SpriteAtlas unions spriteIds
        const imgComp2 = createDefaultComponent('Image');
        if (imgComp2.type === 'Image') {
          imgComp2.spriteId = secondSprite.id;
          imgComp2.spriteAtlasId = 'unity_atlas_ui';
        }
        screen.nodes['live_icon_2'] = createNode(
          'LiveIcon2',
          screen.rootNodeId,
          {},
          [imgComp2],
          'live_icon_2'
        );
        screen.nodes[screen.rootNodeId].childrenIds.push('live_icon_2');

        const saveRes2 = await fetch(
          `http://127.0.0.1:${port}/api/projects/${mono.id}/screens/${screenId}`,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              screen,
              referencedAssets: {
                sprites: [secondSprite],
                spriteAtlases: [
                  {
                    id: 'unity_atlas_ui',
                    name: 'UIAtlas',
                    path: 'Assets/UI/UIAtlas.spriteatlas',
                    spriteIds: [secondSprite.id],
                    source: 'unity-sync',
                  },
                ],
              },
            }),
          }
        );
        expect(saveRes2.status).toBe(200);

        // Reload and confirm BOTH newly referenced Unity sprites and unioned SpriteAtlas persisted on disk
        const reloadRes = await fetch(
          `http://127.0.0.1:${port}/api/projects/${mono.id}`
        );
        const reloadData = (await reloadRes.json()) as {
          project: UIStudioProject;
          migration?: ProjectMigrationReport;
        };
        expect(reloadData.migration).toBeUndefined();
        expect(reloadData.project.assets.sprites[newSprite.id]).toBeDefined();
        expect(reloadData.project.assets.sprites[secondSprite.id]).toBeDefined();
        expect(
          reloadData.project.assets.spriteAtlases?.['unity_atlas_ui']?.spriteIds
        ).toEqual([newSprite.id, secondSprite.id]);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('serializes concurrent auto-migrations on the same legacy project safely without racing', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-v2-race-'));
    try {
      const project = buildHeavyLegacyProject('Concurrent Open');
      const store = new LocalProjectStore(tmpRoot);
      const projDir = store.getProjectDir(project.id);
      writeLegacyShardedV1(projDir, project);

      const [r1, r2, r3] = await Promise.all([
        store.loadProjectWithMigration(project.id, { autoMigrate: true }),
        store.loadProjectWithMigration(project.id, { autoMigrate: true }),
        store.loadProjectWithMigration(project.id, { autoMigrate: true }),
      ]);

      expect(r1?.storageFormat).toBe('sharded-v2');
      expect(r2?.storageFormat).toBe('sharded-v2');
      expect(r3?.storageFormat).toBe('sharded-v2');
      const migrationReports = [r1?.migration, r2?.migration, r3?.migration].filter(
        Boolean
      );
      expect(migrationReports).toHaveLength(1);
      expect(validateProject(r1!.project).success).toBe(true);
      expect(validateProject(r2!.project).success).toBe(true);
      expect(validateProject(r3!.project).success).toBe(true);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('persists linked state/visual alternatives without empty node chunks and cleans up obsolete standalone chunks on conversion', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-v2-linked-alts-'));
    try {
      const store = new LocalProjectStore(tmpRoot, undefined, { maxShardBytes: 4096 });
      const project = createBlankProject('Linked Alternatives Sharded V2');
      const screenId = Object.keys(project.screens)[0];
      const screen = project.screens[screenId];
      const titleNode = createNode('Title', screen.rootNodeId, {}, [
        createDefaultComponent('TMP_Text'),
      ]);
      screen.nodes[titleNode.id] = titleNode;
      screen.nodes[screen.rootNodeId].childrenIds.push(titleNode.id);

      // Add 1 linked state, 1 linked visual with extraNode, and 1 heavy standalone alt (triggers node chunking)
      const standaloneNodes: Record<string, UINode> = {};
      const stRoot = createNode('StandaloneRoot', null, {}, []);
      standaloneNodes[stRoot.id] = stRoot;
      for (let i = 0; i < 40; i++) {
        const c = createNode(`Item_${i}`, stRoot.id, {}, [createDefaultComponent('Image')]);
        standaloneNodes[c.id] = c;
        stRoot.childrenIds.push(c.id);
      }

      const extraDecor = createNode('PromoBadge', screen.rootNodeId, {}, [
        createDefaultComponent('Image'),
      ]);
      screen.alternatives = {
        alt_state: {
          id: 'alt_state',
          name: 'Loading',
          kind: 'state',
          overrides: [
            {
              targetNodeId: titleNode.id,
              propertyPath: 'component:TMP_Text.text',
              value: 'Loading...',
            },
          ],
        },
        alt_visual: {
          id: 'alt_visual',
          name: 'DarkTheme',
          kind: 'visual',
          overrides: [
            {
              targetNodeId: titleNode.id,
              propertyPath: 'component:TMP_Text.fontSize',
              value: 36,
            },
          ],
          extraNodes: { [extraDecor.id]: extraDecor },
          extraNodeInsertionOrder: { [extraDecor.id]: 0 },
        },
        alt_stand: {
          id: 'alt_stand',
          name: 'LegacyFork',
          kind: 'standalone',
          rootNodeId: stRoot.id,
          nodes: standaloneNodes,
        },
      };
      screen.alternativeOrder = ['alt_state', 'alt_visual', 'alt_stand'];

      await store.saveProject(project);
      const projDir = store.getProjectDir(project.id);
      const manifestBefore = JSON.parse(
        fs.readFileSync(path.join(projDir, 'project.uistudio.json'), 'utf8')
      ) as ShardedV2ProjectManifest;

      // Linked state/visual files should NOT carry an empty nodes map or nodeChunkFiles
      const stateRel = manifestBefore.screenAlternativeFiles![screenId].alt_state;
      const stateJson = JSON.parse(fs.readFileSync(path.join(projDir, stateRel), 'utf8'));
      expect(stateJson.nodes).toBeUndefined();
      expect(stateJson.nodeChunkFiles).toBeUndefined();

      // Standalone alt should have emitted nodeChunkFiles
      const standRel = manifestBefore.screenAlternativeFiles![screenId].alt_stand;
      const standJson = JSON.parse(fs.readFileSync(path.join(projDir, standRel), 'utf8')) as {
        nodeChunkFiles?: string[];
      };
      expect(standJson.nodeChunkFiles?.length ?? 0).toBeGreaterThan(0);
      const oldChunkAbs = path.join(projDir, standJson.nodeChunkFiles![0]);
      expect(fs.existsSync(oldChunkAbs)).toBe(true);

      // Round-trip reload preserves all 3 alternative kinds losslessly
      const reloaded = await store.loadProject(project.id);
      expect(reloaded?.screens[screenId].alternatives?.alt_state.kind).toBe('state');
      expect(reloaded?.screens[screenId].alternatives?.alt_visual.extraNodes?.[extraDecor.id]).toBeDefined();
      expect(Object.keys(reloaded?.screens[screenId].alternatives?.alt_stand.nodes ?? {})).toHaveLength(41);

      // Convert standalone -> linked state and persist via saveScreen; obsolete .nodes.part-*.json must be deleted!
      screen.alternatives.alt_stand = {
        id: 'alt_stand',
        name: 'LegacyFork',
        kind: 'state',
        overrides: [{ targetNodeId: titleNode.id, propertyPath: 'active', value: false }],
      };
      await store.saveScreen(project.id, screen);
      expect(fs.existsSync(oldChunkAbs)).toBe(false);

      const reloadedAfter = await store.loadProject(project.id);
      expect(reloadedAfter?.screens[screenId].alternatives?.alt_stand.kind).toBe('state');
      expect(reloadedAfter?.screens[screenId].alternatives?.alt_stand.nodes).toBeUndefined();
      expect(reloadedAfter?.screens[screenId].alternatives?.alt_stand.overrides).toHaveLength(1);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
