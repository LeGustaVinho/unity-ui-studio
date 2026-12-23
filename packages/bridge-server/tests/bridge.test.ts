import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  createBlankProject,
  createScreenDocument,
} from '@unity-ui-studio/schema';
import {
  parseMultiSpriteSheetMeta,
  parseSimpleUnityPrefabYaml,
  parseTextureMeta,
  parseUnityPsdImporterMeta,
  parseUnitySpriteAtlasYaml,
  readImageDimensions,
} from '../src/metaParser.js';
import { encodeRgbaToPng } from '../src/psdRasterizer.js';
import { UnityCatalogManager } from '../src/unityCatalogManager.js';
import { LocalProjectStore } from '../src/projectStore.js';
import { buildUnityExportBundle } from '../src/bundleExporter.js';
import { createBridgeServer } from '../src/server.js';

describe('@unity-ui-studio/bridge-server', () => {
  it('parses Unity TextureImporter .meta with 9-slice borders & PPU', () => {
    const sampleMeta = `fileFormatVersion: 2
guid: cf5d55bb364aa1048b8520f9e6a5bc72
TextureImporter:
  spriteMode: 1
  spritePivot: {x: 0.5, y: 0.5}
  spritePixelsToUnits: 100
  spriteBorder: {x: 30, y: 27, z: 29, w: 25}
  textureType: 8
`;
    const parsed = parseTextureMeta(sampleMeta);
    expect(parsed).not.toBeNull();
    expect(parsed!.guid).toBe('cf5d55bb364aa1048b8520f9e6a5bc72');
    expect(parsed!.textureType).toBe(8);
    expect(parsed!.spritePixelsPerUnit).toBe(100);
    expect(parsed!.border).toEqual({
      left: 30,
      bottom: 27,
      right: 29,
      top: 25,
    });
  });

  it('decodes PNG dimensions from binary header', () => {
    const pngHeader = Buffer.alloc(24);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(
      pngHeader,
      0
    );
    pngHeader.writeUInt32BE(256, 16);
    pngHeader.writeUInt32BE(128, 20);
    expect(readImageDimensions(pngHeader)).toEqual({ width: 256, height: 128 });
  });

  it('parses a standalone Unity UI prefab YAML into UINode tree', () => {
    const sampleYaml = `%YAML 1.1
%TAG !u! tag:unity3d.com,2011:
--- !u!1 &100
GameObject:
  m_Name: ButtonBack
  m_IsActive: 1
--- !u!224 &200
RectTransform:
  m_GameObject: {fileID: 100}
  m_LocalScale: {x: 1, y: 1, z: 1}
  m_Children:
  - {fileID: 201}
  m_Father: {fileID: 0}
  m_LocalEulerAnglesHint: {x: 0, y: 0, z: 0}
  m_AnchorMin: {x: 0, y: 0.5}
  m_AnchorMax: {x: 0, y: 0.5}
  m_AnchoredPosition: {x: 0, y: -10}
  m_SizeDelta: {x: 144, y: 131}
  m_Pivot: {x: 0, y: 0.5}
--- !u!114 &300
MonoBehaviour:
  m_GameObject: {fileID: 100}
  m_Script: {fileID: 11500000, guid: 4e29b1a8efbd4b44bb3f3716e73f07ff, type: 3}
  m_Interactable: 1
  m_Transition: 1
--- !u!1 &101
GameObject:
  m_Name: Icon
  m_IsActive: 1
--- !u!224 &201
RectTransform:
  m_GameObject: {fileID: 101}
  m_LocalScale: {x: 1, y: 1, z: 1}
  m_Children: []
  m_Father: {fileID: 200}
  m_LocalEulerAnglesHint: {x: 0, y: 0, z: 0}
  m_AnchorMin: {x: 0, y: 0}
  m_AnchorMax: {x: 1, y: 1}
  m_AnchoredPosition: {x: 0, y: 0}
  m_SizeDelta: {x: 0, y: 0}
  m_Pivot: {x: 0.5, y: 0.5}
--- !u!114 &301
MonoBehaviour:
  m_GameObject: {fileID: 101}
  m_Script: {fileID: 11500000, guid: fe87c0e1cc204ed48ad3b37840f39efc, type: 3}
  m_Color: {r: 1, g: 1, b: 1, a: 1}
  m_Sprite: {fileID: 21300000, guid: 690e698380a4af9419586dcc7b157eb2, type: 3}
  m_Type: 1
`;
    const spriteMap = new Map([
      ['690e698380a4af9419586dcc7b157eb2', 'unity_spr_back'],
    ]);
    const prefab = parseSimpleUnityPrefabYaml(
      sampleYaml,
      'ButtonBack',
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      'Assets/UI/Buttons/Prefabs/ButtonBack.prefab',
      spriteMap
    );
    expect(prefab).not.toBeNull();
    expect(prefab!.name).toBe('ButtonBack');
    const root = prefab!.nodes[prefab!.rootNodeId];
    expect(root.rectTransform.sizeDelta).toEqual({ x: 144, y: 131 });
    expect(root.components.some((c) => c.type === 'Button')).toBe(true);
    expect(root.childrenIds).toHaveLength(1);
    const child = prefab!.nodes[root.childrenIds[0]];
    const img = child.components.find((c) => c.type === 'Image');
    expect(img && img.type === 'Image' && img.imageType).toBe('Sliced');
    expect(img && img.type === 'Image' && img.spriteId).toBe('unity_spr_back');
  });

  it('parses Unity HorizontalLayoutGroup and LayoutElement from YAML', () => {
    const sampleYaml = `%YAML 1.1
--- !u!1 &10
GameObject:
  m_Name: ButtonRow
  m_IsActive: 1
--- !u!224 &20
RectTransform:
  m_GameObject: {fileID: 10}
  m_Children: []
  m_Father: {fileID: 0}
  m_AnchorMin: {x: 0.5, y: 0.5}
  m_AnchorMax: {x: 0.5, y: 0.5}
  m_AnchoredPosition: {x: 0, y: 0}
  m_SizeDelta: {x: 400, y: 120}
  m_Pivot: {x: 0.5, y: 0.5}
  m_LocalScale: {x: 1, y: 1, z: 1}
--- !u!114 &30
MonoBehaviour:
  m_GameObject: {fileID: 10}
  m_Enabled: 1
  m_Script: {fileID: 11500000, guid: 30649d3a9faa99c48a7b1166b86bf2a0, type: 3}
  m_Padding:
    m_Left: 25
    m_Right: 25
    m_Top: 0
    m_Bottom: 0
  m_ChildAlignment: 4
  m_Spacing: 10
  m_ChildForceExpandWidth: 0
  m_ChildForceExpandHeight: 0
  m_ChildControlWidth: 1
  m_ChildControlHeight: 0
  m_ChildScaleWidth: 0
  m_ChildScaleHeight: 0
  m_ReverseArrangement: 0
--- !u!114 &31
MonoBehaviour:
  m_GameObject: {fileID: 10}
  m_Enabled: 1
  m_Script: {fileID: 11500000, guid: 306cc8c2b49d7114eaa3623786fc2126, type: 3}
  m_IgnoreLayout: 1
  m_MinWidth: -1
  m_MinHeight: -1
  m_PreferredWidth: 240
  m_PreferredHeight: -1
  m_FlexibleWidth: -1
  m_FlexibleHeight: -1
  m_LayoutPriority: 2
`;
    const prefab = parseSimpleUnityPrefabYaml(
      sampleYaml,
      'ButtonRow',
      'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      'Assets/UI/ButtonRow.prefab',
      new Map()
    );
    expect(prefab).not.toBeNull();
    const root = prefab!.nodes[prefab!.rootNodeId];
    const hlg = root.components.find((c) => c.type === 'HorizontalLayoutGroup');
    expect(hlg && hlg.type === 'HorizontalLayoutGroup' && hlg.spacing).toBe(10);
    expect(hlg && hlg.type === 'HorizontalLayoutGroup' && hlg.childAlignment).toBe(
      'MiddleCenter'
    );
    expect(hlg && hlg.type === 'HorizontalLayoutGroup' && hlg.padding.left).toBe(25);
    const le = root.components.find((c) => c.type === 'LayoutElement');
    expect(le && le.type === 'LayoutElement' && le.ignoreLayout).toBe(true);
    expect(le && le.type === 'LayoutElement' && le.preferredWidth).toBe(240);
    expect(le && le.type === 'LayoutElement' && le.layoutPriority).toBe(2);
  });

  it('saves project locally and builds deterministic .uistudio.zip bundle', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-test-'));
    try {
      const store = new LocalProjectStore(tmpDir);
      const project = createBlankProject('Export Test');
      await store.saveProject(project);
      const loaded = await store.loadProject(project.id);
      expect(loaded?.name).toBe('Export Test');

      const bundle = await buildUnityExportBundle(loaded!, store);
      expect(bundle.zipBuffer.length).toBeGreaterThan(200);
      expect(bundle.manifestJson).toContain('"schemaVersion": "1.0.0"');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('hydrates synced Unity sprite/font GUIDs cold-start from a saved project', async () => {
    const tmpUnity = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-unity-'));
    try {
      const spritesDir = path.join(tmpUnity, 'Assets', 'UI', 'Sprites');
      fs.mkdirSync(spritesDir, { recursive: true });
      const pngHeader = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
        0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
        0x00, 0x00, 0x00, 0x40, 0x00, 0x00, 0x00, 0x20,
        0x08, 0x06, 0x00, 0x00, 0x00,
      ]);
      fs.writeFileSync(path.join(spritesDir, 'Panel9Slice.png'), pngHeader);

      const panelSprite = {
        id: 'unity_spr_11223344556677889900aabbccddeeff',
        name: 'Panel9Slice',
        path: 'Assets/UI/Sprites/Panel9Slice.png',
        unityGuid: '11223344556677889900aabbccddeeff',
        unityAssetPath: 'Assets/UI/Sprites/Panel9Slice.png',
        width: 64,
        height: 32,
        pixelsPerUnit: 100,
        border: { left: 30, bottom: 27, right: 29, top: 25 },
        pivot: { x: 0.5, y: 0.5 },
        source: 'unity-sync' as const,
      };

      const project = createBlankProject('Hydrate Test');
      project.unityLink = {
        projectPath: tmpUnity,
        scanFolders: ['Assets/UI'],
      };
      project.assets.sprites[panelSprite.id] = panelSprite;
      const freshMgr = new UnityCatalogManager();
      expect(freshMgr.getAssetByGuid(panelSprite.unityGuid)).toBeUndefined();
      const hydratedCount = freshMgr.hydrateFromProject(project);
      expect(hydratedCount).toBeGreaterThanOrEqual(1);
      const entry = freshMgr.getAssetByGuid(panelSprite.unityGuid);
      expect(entry).toBeDefined();
      expect(fs.existsSync(entry!.absolutePath)).toBe(true);
    } finally {
      fs.rmSync(tmpUnity, { recursive: true, force: true });
    }
  });

  it('accepts gzip-compressed Unity catalog uploads on POST /api/unity/catalog', async () => {
    const tmpProjects = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-srv-'));
    const { server } = createBridgeServer({ port: 0, projectsRoot: tmpProjects });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    try {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      const payload = {
        projectPath: tmpProjects,
        syncedAt: new Date().toISOString(),
        source: 'unity-editor',
        sprites: [],
        fonts: [],
        prefabs: [],
        warnings: [],
      };
      const gzipped = zlib.gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'));
      const res = await fetch(`http://127.0.0.1:${port}/api/unity/catalog`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Encoding': 'gzip',
        },
        body: gzipped,
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { ok: boolean; source: string };
      expect(body.ok).toBe(true);
      expect(body.source).toBe('unity-editor');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(tmpProjects, { recursive: true, force: true });
    }
  });

  it('parses Unity .spriteatlas YAML metadata cleanly', () => {
    const sampleAtlasYaml = `%YAML 1.1
%TAG !u! tag:unity3d.com,2011:
--- !u!687078895 &4343727234628468602
SpriteAtlas:
  m_Name: CommonUIAtlas
  m_EditorData:
    packables:
    - {fileID: 102900000, guid: 11111111111111111111111111111111, type: 3}
  m_MasterAtlas: {fileID: 0}
  m_PackedSprites:
  - {fileID: 21300000, guid: 22222222222222222222222222222222, type: 3}
`;
    const parsed = parseUnitySpriteAtlasYaml(sampleAtlasYaml);
    expect(parsed.name).toBe('CommonUIAtlas');
    expect(parsed.isVariant).toBe(false);
    expect(parsed.packedSpriteGuids).toEqual(['22222222222222222222222222222222']);
    expect(parsed.packableGuids).toEqual([
      { fileId: '102900000', guid: '11111111111111111111111111111111' },
    ]);
  });

  it('parses Multi-Sprite sheet sub-rects and converts Unity bottom-left Y to top-left CSS Y', () => {
    const sampleMeta = `fileFormatVersion: 2
guid: 79b35294bd1dca340940f8b645f67155
TextureImporter:
  spriteMode: 2
  textureType: 8
  spriteSheet:
    serializedVersion: 2
    sprites:
    - serializedVersion: 2
      name: icons_flat_0
      rect:
        serializedVersion: 2
        x: 0
        y: 192
        width: 64
        height: 64
      pivot: {x: 0.5, y: 0.5}
      border: {x: 4, y: 5, z: 6, w: 7}
      internalID: 609165403
    - serializedVersion: 2
      name: icons_flat_2
      rect:
        serializedVersion: 2
        x: 128
        y: 64
        width: 64
        height: 64
      pivot: {x: 0.5, y: 0.5}
      border: {x: 0, y: 0, z: 0, w: 0}
      internalID: 1362215458
    outline: []
`;
    const subs = parseMultiSpriteSheetMeta(sampleMeta, 512, 256);
    expect(subs).toHaveLength(2);
    expect(subs[0]).toMatchObject({
      name: 'icons_flat_0',
      internalId: '609165403',
      rect: { x: 0, y: 0, width: 64, height: 64, textureWidth: 512, textureHeight: 256 },
      border: { left: 4, bottom: 5, right: 6, top: 7 },
    });
    expect(subs[1]).toMatchObject({
      name: 'icons_flat_2',
      internalId: '1362215458',
      rect: { x: 128, y: 128, width: 64, height: 64, textureWidth: 512, textureHeight: 256 },
    });
  });

  it('parses Unity 2D PSD Importer ScriptedImporter .psd.meta with duplicate layer names', () => {
    const samplePsdMeta = `fileFormatVersion: 2
guid: 41803c3df6b64d341897b4ac39ac48a0
ScriptedImporter:
  spritePixelsToUnits: 100
  layeredSpriteImportData:
  - name: BannerLayer
    rect:
      serializedVersion: 2
      x: 4
      y: 256
      width: 512
      height: 128
    pivot: {x: 0.5, y: 0.5}
    border: {x: 10, y: 12, z: 14, w: 16}
    spriteID: aaaa1111bbbb2222cccc3333dddd4444
  - name: rock
    rect:
      serializedVersion: 2
      x: 520
      y: 256
      width: 64
      height: 48
    pivot: {x: 0.5, y: 0.5}
    border: {x: 0, y: 0, z: 0, w: 0}
    spriteID: 11111111222222223333333344444444
  - name: rock
    rect:
      serializedVersion: 2
      x: 590
      y: 256
      width: 40
      height: 36
    pivot: {x: 0.5, y: 0.5}
    border: {x: 0, y: 0, z: 0, w: 0}
    spriteID: 55555555666666667777777788888888
  m_PSDLayerData:
  - spriteID: aaaa1111bbbb2222cccc3333dddd4444
    layerID: 101
    isImported: 1
    isVisible: 1
  - spriteID: 11111111222222223333333344444444
    layerID: 583
    isImported: 1
    isVisible: 1
  - spriteID: 55555555666666667777777788888888
    layerID: 584
    isImported: 1
    isVisible: 1
`;
    const parsed = parseUnityPsdImporterMeta(samplePsdMeta);
    expect(parsed).not.toBeNull();
    expect(parsed!.isLayeredPsdImporter).toBe(true);
    expect(parsed!.guid).toBe('41803c3df6b64d341897b4ac39ac48a0');
    expect(parsed!.layers).toHaveLength(3);
    expect(parsed!.layers[0]).toMatchObject({
      name: 'BannerLayer',
      layerId: 101,
      unityRect: { x: 4, y: 256, width: 512, height: 128 },
      border: { left: 10, bottom: 12, right: 14, top: 16 },
    });
    expect(parsed!.layers[1].name).toBe('rock');
    expect(parsed!.layers[1].layerId).toBe(583);
    expect(parsed!.layers[2].name).toBe('rock');
    expect(parsed!.layers[2].layerId).toBe(584);
    expect(parsed!.minMosaicWidth).toBe(630);
    expect(parsed!.minMosaicHeight).toBe(384);
  });

  it('encodes RGBA buffer to valid PNG and serves cached Unity rasterized PNG for .psd GUID', async () => {
    const rgba = new Uint8Array(4 * 2 * 4);
    rgba.fill(255);
    const png = encodeRgbaToPng(rgba, 4, 2);
    expect(readImageDimensions(png)).toEqual({ width: 4, height: 2 });

    const tmpProjects = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-psd-srv-'));
    const { server } = createBridgeServer({ port: 0, projectsRoot: tmpProjects });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    try {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      const guid = 'abcdef0123456789abcdef0123456789';

      const putRes = await fetch(`http://127.0.0.1:${port}/api/unity/asset-cache/${guid}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/png' },
        body: new Uint8Array(png),
      });
      expect(putRes.status).toBe(200);
      const putJson = (await putRes.json()) as {
        ok: boolean;
        meta: { width: number; height: number; source: string };
      };
      expect(putJson.ok).toBe(true);
      expect(putJson.meta.source).toBe('unity-editor');
      expect(putJson.meta.width).toBe(4);
      expect(putJson.meta.height).toBe(2);

      const getRes = await fetch(`http://127.0.0.1:${port}/api/unity/asset/${guid}`);
      expect(getRes.status).toBe(200);
      expect(getRes.headers.get('content-type')).toContain('image/png');
      const servedBuf = Buffer.from(await getRes.arrayBuffer());
      expect(readImageDimensions(servedBuf)).toEqual({ width: 4, height: 2 });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(tmpProjects, { recursive: true, force: true });
    }
  });

  it('requires user-declared features root folder before reading/writing projects and persists it via PUT /api/workspace', async () => {
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-ws-'));
    const configPath = path.join(tmpBase, 'workspace.json');
    const declaredRoot = path.join(tmpBase, 'MyFeaturesRoot');

    const { server } = createBridgeServer({
      port: 0,
      projectsRoot: null,
      configFilePath: configPath,
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    try {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;

      // 1. Unconfigured health & blocked project access (HTTP 412)
      const healthBefore = (await (
        await fetch(`http://127.0.0.1:${port}/api/health`)
      ).json()) as { workspaceConfigured: boolean; projectsRoot: string | null };
      expect(healthBefore.workspaceConfigured).toBe(false);
      expect(healthBefore.projectsRoot).toBeNull();

      const listBlocked = await fetch(`http://127.0.0.1:${port}/api/projects`);
      expect(listBlocked.status).toBe(412);
      const blockedJson = (await listBlocked.json()) as { code?: string };
      expect(blockedJson.code).toBe('WORKSPACE_NOT_CONFIGURED');

      // 2. Rejects relative path
      const relRes = await fetch(`http://127.0.0.1:${port}/api/workspace`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectsRoot: 'relative/projects' }),
      });
      expect(relRes.status).toBe(400);

      // 3. Accepts absolute folder, creates it, persists config, and unlocks projects CRUD
      const setRes = await fetch(`http://127.0.0.1:${port}/api/workspace`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectsRoot: declaredRoot }),
      });
      expect(setRes.status).toBe(200);
      const setJson = (await setRes.json()) as {
        ok: boolean;
        configured: boolean;
        projectsRoot: string;
        projects: unknown[];
      };
      expect(setJson.ok).toBe(true);
      expect(setJson.configured).toBe(true);
      expect(setJson.projectsRoot).toBe(path.resolve(declaredRoot));
      // Empty workspace folder must remain clean (no Monster Market auto-creation)
      expect(setJson.projects).toEqual([]);
      expect(fs.existsSync(configPath)).toBe(true);

      const healthAfter = (await (
        await fetch(`http://127.0.0.1:${port}/api/health`)
      ).json()) as { workspaceConfigured: boolean; projectsRoot: string | null };
      expect(healthAfter.workspaceConfigured).toBe(true);
      expect(healthAfter.projectsRoot).toBe(path.resolve(declaredRoot));
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    // 4. Restarting a new server pointing to the same configFilePath automatically remembers declaredRoot
    const { server: server2, getProjectsRoot } = createBridgeServer({
      port: 0,
      configFilePath: configPath,
    });
    await new Promise<void>((resolve) => server2.listen(0, resolve));
    try {
      expect(getProjectsRoot()).toBe(path.resolve(declaredRoot));
    } finally {
      await new Promise<void>((resolve) => server2.close(() => resolve()));
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });

  it('stores each screen/popup and template in its own JSON file, cleans up renamed/deleted files, and supports incremental screen saves', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-sharded-'));
    try {
      const store = new LocalProjectStore(tmpRoot);
      const project = createBlankProject('Sharded UI');
      await store.saveProject(project);

      const projDir = store.getProjectDir(project.id);
      const manifestRaw = fs.readFileSync(
        path.join(projDir, 'project.uistudio.json'),
        'utf8'
      );
      const manifest = JSON.parse(manifestRaw) as {
        storageFormat: string;
        screenFiles: Record<string, string>;
        templateFiles: Record<string, string>;
        assetsFiles: { sprites: string[]; fonts: string[]; atlases: string[]; meta?: string };
      };
      expect(manifest.storageFormat).toBe('sharded-v2');
      expect(Array.isArray(manifest.assetsFiles.sprites)).toBe(true);
      expect(fs.existsSync(path.join(projDir, 'assets.json'))).toBe(false);

      const screenIds = Object.keys(project.screens);
      expect(Object.keys(manifest.screenFiles)).toHaveLength(screenIds.length);
      for (const sid of screenIds) {
        const rel = manifest.screenFiles[sid];
        expect(rel).toMatch(/^features\/[^/]+\/.+\.json$/);
        expect(fs.existsSync(path.join(projDir, rel))).toBe(true);
      }
      for (const pid of Object.keys(project.prefabs)) {
        const rel = manifest.templateFiles[pid];
        expect(rel).toMatch(/^templates\/.+\.json$/);
        expect(fs.existsSync(path.join(projDir, rel))).toBe(true);
      }

      // Reload reconstructs full project identically
      const loaded = await store.loadProject(project.id);
      expect(loaded).not.toBeNull();
      expect(Object.keys(loaded!.screens).sort()).toEqual(screenIds.sort());
      expect(Object.keys(loaded!.prefabs).sort()).toEqual(
        Object.keys(project.prefabs).sort()
      );

      // Incremental single-screen save via PUT /api/projects/:id/screens/:screenId updates only that screen
      const { server } = createBridgeServer({ port: 0, projectsRoot: tmpRoot });
      await new Promise<void>((resolve) => server.listen(0, resolve));
      try {
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : 0;
        const targetId = screenIds[0];
        const oldRel = manifest.screenFiles[targetId];
        const renamedScreen = {
          ...loaded!.screens[targetId],
          name: 'RenamedMainScreen',
        };
        const res = await fetch(
          `http://127.0.0.1:${port}/api/projects/${project.id}/screens/${targetId}`,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ screen: renamedScreen }),
          }
        );
        expect(res.status).toBe(200);
        const body = (await res.json()) as { ok: boolean; relPath: string };
        expect(body.ok).toBe(true);
        expect(body.relPath).toContain('RenamedMainScreen');
        expect(fs.existsSync(path.join(projDir, body.relPath))).toBe(true);
        expect(fs.existsSync(path.join(projDir, oldRel))).toBe(false);

        const reloadedAfterRename = await store.loadProject(project.id);
        expect(reloadedAfterRename!.screens[targetId].name).toBe('RenamedMainScreen');
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }

      // Legacy monolithic project.uistudio.json loads cleanly & migrates to sharded on save
      const legacy = createBlankProject('Legacy Monolithic');
      const legacyDir = store.getProjectDir(legacy.id);
      fs.mkdirSync(legacyDir, { recursive: true });
      fs.writeFileSync(
        path.join(legacyDir, 'project.uistudio.json'),
        JSON.stringify(legacy),
        'utf8'
      );
      const loadedLegacy = await store.loadProject(legacy.id);
      expect(loadedLegacy?.name).toBe('Legacy Monolithic');
      expect(Object.keys(loadedLegacy!.screens)).toEqual(Object.keys(legacy.screens));
      await store.saveProject(loadedLegacy!);
      const upgradedManifest = JSON.parse(
        fs.readFileSync(path.join(legacyDir, 'project.uistudio.json'), 'utf8')
      ) as { storageFormat: string };
      expect(upgradedManifest.storageFormat).toBe('sharded-v2');
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('retains unityPrefabLink in exported manifest and emits warnings for direct and variant screens', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-link-exp-'));
    try {
      const store = new LocalProjectStore(tmpRoot);
      const project = createBlankProject('Linked Export Warnings');
      const featId = project.featureOrder[0];
      const mainScreenId = project.features[featId].screenIds[0];
      const popup = createScreenDocument(featId, 'ConfirmPopup', 'popup');
      project.screens[popup.id] = popup;
      project.features[featId].screenIds.push(popup.id);

      project.screens[mainScreenId].unityPrefabLink = {
        mode: 'direct',
        unityPrefabGuid: 'deadbeef000011112222333344445555',
        unityAssetPath: 'Assets/UI/Screens/ShopMain.prefab',
        sourcePrefabName: 'ShopMain',
        importedAt: new Date().toISOString(),
        originalNodeMap: {
          [project.screens[mainScreenId].rootNodeId]: {
            hierarchyPath: '',
            siblingIndices: [],
            originalName: 'ShopMain',
          },
        },
      };
      project.screens[popup.id].unityPrefabLink = {
        mode: 'variant',
        unityPrefabGuid: 'cafebabe000011112222333344445555',
        unityAssetPath: 'Assets/UI/Popups/ConfirmPopup.prefab',
        sourcePrefabName: 'ConfirmPopup',
        importedAt: new Date().toISOString(),
        originalNodeMap: {},
      };

      const bundle = await buildUnityExportBundle(project, store);
      const parsedManifest = JSON.parse(bundle.manifestJson);

      expect(
        parsedManifest.screens[mainScreenId].unityPrefabLink.unityPrefabGuid
      ).toBe('deadbeef000011112222333344445555');
      expect(parsedManifest.screens[mainScreenId].unityPrefabLink.mode).toBe(
        'direct'
      );
      expect(parsedManifest.screens[popup.id].unityPrefabLink.mode).toBe(
        'variant'
      );

      expect(
        bundle.warnings.some(
          (w) =>
            w.includes('Direct Unity Prefab overwrite') &&
            w.includes('deadbeef000011112222333344445555')
        )
      ).toBe(true);
      expect(
        bundle.warnings.some(
          (w) =>
            w.includes('Unity Prefab Variant') &&
            w.includes('cafebabe000011112222333344445555')
        )
      ).toBe(true);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('persists ScreenComments via incremental saveScreen and strips them on Unity export bundle', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-comments-'));
    try {
      const store = new LocalProjectStore(tmpRoot);
      const project = createBlankProject('Comments Persist Test');
      const mainScreenId = Object.keys(project.screens)[0];
      await store.saveProject(project);

      const now = new Date().toISOString();
      const targetScreen = {
        ...project.screens[mainScreenId],
        comments: [
          {
            id: 'cmt_persist_1',
            number: 1,
            alternativeId: null,
            nodeId: null,
            position: { x: 0.4, y: 0.3 },
            fallbackCanvasPosition: { x: 0.4, y: 0.3 },
            category: 'fix' as const,
            author: 'Gustavo',
            body: 'Increase contrast on subtitle',
            resolved: false,
            createdAt: now,
            replies: [
              {
                id: 'rep_persist_1',
                author: 'Designer',
                body: 'Updated to #E4E4E7',
                createdAt: now,
              },
            ],
          },
        ],
      };

      const saved = await store.saveScreen(project.id, targetScreen);
      expect(saved).not.toBeNull();

      const reloaded = await store.loadProject(project.id);
      expect(reloaded).not.toBeNull();
      expect(reloaded!.screens[mainScreenId].comments).toHaveLength(1);
      expect(reloaded!.screens[mainScreenId].comments![0].body).toBe(
        'Increase contrast on subtitle'
      );
      expect(reloaded!.screens[mainScreenId].comments![0].replies).toHaveLength(1);

      // Unity export bundle must omit comments cleanly
      const bundle = await buildUnityExportBundle(reloaded!, store);
      const parsedManifest = JSON.parse(bundle.manifestJson);
      expect(parsedManifest.screens[mainScreenId].comments).toBeUndefined();
      // Original reloaded object remains untouched
      expect(reloaded!.screens[mainScreenId].comments).toHaveLength(1);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('opens, edits, and saves projects located in any arbitrary folder on disk and tracks recent projects + saved device presets', async () => {
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-anyfolder-'));
    const workspaceRoot = path.join(tmpBase, 'DefaultWorkspace');
    const externalFolder = path.join(tmpBase, 'ArbitraryExternalLocation', 'CustomUIProject');
    const emptyFolder = path.join(tmpBase, 'EmptyTargetFolder');
    const configPath = path.join(tmpBase, 'workspace.json');
    fs.mkdirSync(workspaceRoot, { recursive: true });
    fs.mkdirSync(externalFolder, { recursive: true });
    fs.mkdirSync(emptyFolder, { recursive: true });

    // Seed an existing Unity UI Studio project directly inside externalFolder (outside workspaceRoot)
    const extStore = new LocalProjectStore(null);
    const externalProject = createBlankProject('Standalone External UI');
    await extStore.saveProjectAtDir(externalProject, externalFolder);

    const { server } = createBridgeServer({
      port: 0,
      projectsRoot: workspaceRoot,
      configFilePath: configPath,
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    try {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;

      // 1. Open arbitrary external project folder
      const openRes = await fetch(`http://127.0.0.1:${port}/api/projects/open-path`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: externalFolder }),
      });
      expect(openRes.status).toBe(200);
      const openJson = (await openRes.json()) as {
        kind: string;
        project: { id: string; name: string };
        projectDir: string;
        recentProjects: Array<{ id: string; dirPath: string }>;
      };
      expect(openJson.kind).toBe('opened');
      expect(openJson.project.id).toBe(externalProject.id);
      expect(openJson.project.name).toBe('Standalone External UI');
      expect(openJson.projectDir).toBe(path.resolve(externalFolder));
      expect(openJson.recentProjects[0]?.id).toBe(externalProject.id);

      // 2. Saving changes writes directly in-place inside externalFolder
      const renamed = { ...externalProject, name: 'External UI Updated' };
      const saveRes = await fetch(
        `http://127.0.0.1:${port}/api/projects/${encodeURIComponent(externalProject.id)}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ project: renamed }),
        }
      );
      expect(saveRes.status).toBe(200);
      const diskManifest = JSON.parse(
        fs.readFileSync(path.join(externalFolder, 'project.uistudio.json'), 'utf8')
      ) as { name: string };
      expect(diskManifest.name).toBe('External UI Updated');

      // 3. Opening an empty folder reports empty-folder, and createIfEmpty creates a clean blank project there
      const emptyRes = await fetch(`http://127.0.0.1:${port}/api/projects/open-path`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: emptyFolder }),
      });
      expect(emptyRes.status).toBe(200);
      const emptyJson = (await emptyRes.json()) as { kind: string };
      expect(emptyJson.kind).toBe('empty-folder');

      const createEmptyRes = await fetch(
        `http://127.0.0.1:${port}/api/projects/open-path`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            path: emptyFolder,
            createIfEmpty: true,
            projectName: 'InPlaceNewProject',
          }),
        }
      );
      expect(createEmptyRes.status).toBe(201);
      expect(fs.existsSync(path.join(emptyFolder, 'project.uistudio.json'))).toBe(true);

      // 4. Persisting global custom device presets works via /api/workspace/device-presets
      const putPresets = await fetch(
        `http://127.0.0.1:${port}/api/workspace/device-presets`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            presets: [
              {
                id: 'custom-ultrawide',
                name: 'Ultrawide 21:9',
                width: 2560,
                height: 1080,
                dpi: 96,
                category: 'desktop',
              },
            ],
          }),
        }
      );
      expect(putPresets.status).toBe(200);
      const getPresets = (await (
        await fetch(`http://127.0.0.1:${port}/api/workspace/device-presets`)
      ).json()) as { savedDevicePresets: Array<{ id: string; width: number }> };
      expect(getPresets.savedDevicePresets).toHaveLength(1);
      expect(getPresets.savedDevicePresets[0].width).toBe(2560);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });

  it('persists machine-local editor visibility state in gitignored _editor-state.json via /editor-state', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-edstate-'));
    const store = new LocalProjectStore(tmpRoot);
    const project = createBlankProject('Editor State Test');
    await store.saveProject(project);
    const projDir = store.getProjectDir(project.id);

    const { server } = createBridgeServer({ port: 0, projectsRoot: tmpRoot });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    try {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      const base = `http://127.0.0.1:${port}/api/projects/${encodeURIComponent(project.id)}/editor-state`;

      // Before saving -> exists: false, empty map
      const before = (await (await fetch(base)).json()) as {
        exists: boolean;
        hiddenNodesByView: Record<string, Record<string, true>>;
      };
      expect(before.exists).toBe(false);
      expect(before.hiddenNodesByView).toEqual({});

      // Save hidden nodes map
      const viewKey = `${project.id}::screen:s1:default`;
      const putRes = await fetch(base, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hiddenNodesByView: {
            [viewKey]: { node_a: true, node_b: true },
          },
        }),
      });
      expect(putRes.status).toBe(200);
      expect(fs.existsSync(path.join(projDir, '_editor-state.json'))).toBe(true);
      const gitignore = fs.readFileSync(path.join(projDir, '.gitignore'), 'utf8');
      expect(gitignore).toContain('_editor-state.json');

      // Reload -> returns persisted hidden nodes
      const after = (await (await fetch(base)).json()) as {
        exists: boolean;
        hiddenNodesByView: Record<string, Record<string, true>>;
      };
      expect(after.exists).toBe(true);
      expect(after.hiddenNodesByView).toEqual({
        [viewKey]: { node_a: true, node_b: true },
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
