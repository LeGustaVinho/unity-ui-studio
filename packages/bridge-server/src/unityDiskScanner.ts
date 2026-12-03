import fs from 'node:fs/promises';
import path from 'node:path';
import {
  FontAsset,
  PrefabAsset,
  SpriteAsset,
  SpriteAtlasAsset,
  UIStudioProject,
  UnitySyncCatalog,
} from '@unity-ui-studio/schema';
import {
  parseMultiSpriteSheetMeta,
  parseSimpleMetaGuid,
  parseSimpleUnityPrefabYaml,
  parseTextureMeta,
  parseUnityPsdImporterMeta,
  parseUnitySpriteAtlasYaml,
  readImageDimensions,
} from './metaParser.js';
import { isPsdExt, PsdRasterCache } from './psdRasterizer.js';

export interface UnityAssetIndexEntry {
  guid: string;
  absolutePath: string;
  unityAssetPath: string;
  mimeType: string;
}

export interface UnityPrefabSummary {
  id: string;
  name: string;
  category: string;
  source: 'local' | 'unity-sync';
  unityPrefabGuid?: string;
  unityAssetPath?: string;
  nodeCount: number;
}

export interface UnitySyncCatalogSummary {
  projectPath: string;
  syncedAt: string;
  source: 'disk-scan' | 'unity-editor' | 'hybrid';
  sprites: SpriteAsset[];
  fonts: FontAsset[];
  spriteAtlases: SpriteAtlasAsset[];
  prefabs: UnityPrefabSummary[];
  warnings: string[];
}

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const PSD_EXTS = new Set(['.psd', '.psb']);
const FONT_EXTS = new Set(['.ttf', '.otf']);

function nextPowerOfTwo(v: number): number {
  let n = 1;
  while (n < v && n < 8192) n <<= 1;
  return Math.max(n, v);
}

/** Reads width/height directly from the 26-byte Photoshop PSD/PSB binary header (`8BPS`). */
function readPsdHeaderDimensions(
  buf: Buffer
): { width: number; height: number } | null {
  if (buf.length < 22) return null;
  if (buf.toString('ascii', 0, 4) !== '8BPS') return null;
  const height = buf.readUInt32BE(14);
  const width = buf.readUInt32BE(18);
  if (width > 0 && height > 0) return { width, height };
  return null;
}

function getMimeType(ext: string): string {
  switch (ext.toLowerCase()) {
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    case '.ttf':
      return 'font/ttf';
    case '.otf':
      return 'font/otf';
    default:
      return 'application/octet-stream';
  }
}

async function walkFiles(
  dir: string,
  maxFiles = 4000,
  collected: string[] = []
): Promise<string[]> {
  if (collected.length >= maxFiles) return collected;
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return collected;
  }
  for (const entry of entries) {
    if (collected.length >= maxFiles) break;
    if (
      entry.name.startsWith('.') ||
      entry.name === 'Library' ||
      entry.name === 'Temp' ||
      entry.name === 'node_modules'
    ) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walkFiles(full, maxFiles, collected);
    } else if (entry.isFile()) {
      collected.push(full);
    }
  }
  return collected;
}

export class UnityCatalogManager {
  private guidIndex = new Map<string, UnityAssetIndexEntry>();
  private editorCatalog: UnitySyncCatalog | null = null;
  private diskCatalog: UnitySyncCatalog | null = null;
  private lastEditorPingAt: number | null = null;
  private rasterCache?: PsdRasterCache;

  constructor(rasterCache?: PsdRasterCache) {
    this.rasterCache = rasterCache;
  }

  setRasterCache(rasterCache?: PsdRasterCache): void {
    this.rasterCache = rasterCache;
  }

  getAssetByGuid(guid: string): UnityAssetIndexEntry | undefined {
    return this.guidIndex.get(guid);
  }

  /**
   * Re-populates the in-memory GUID -> disk path index from a loaded/saved project
   * so /api/unity/asset/:guid works immediately across Bridge Server restarts
   * without requiring the user to re-run Unity Sync manually.
   */
  hydrateFromProject(
    project: UIStudioProject,
    fallbackUnityProjectPath?: string
  ): number {
    const unityRoot = project.unityLink?.projectPath || fallbackUnityProjectPath;
    if (!unityRoot) return 0;

    const resolvedRoot = path.resolve(unityRoot);
    let added = 0;

    for (const s of Object.values(project.assets?.sprites ?? {})) {
      if (s.unityGuid && (s.unityAssetPath || s.path)) {
        const rel = s.unityAssetPath || s.path;
        const abs = path.resolve(resolvedRoot, rel);
        if (abs.startsWith(resolvedRoot)) {
          this.guidIndex.set(s.unityGuid, {
            guid: s.unityGuid,
            absolutePath: abs,
            unityAssetPath: rel.replace(/\\/g, '/'),
            mimeType: getMimeType(path.extname(abs)),
          });
          added++;
        }
      }
    }

    for (const f of Object.values(project.assets?.fonts ?? {})) {
      if (f.unityFontGuid && (f.unityAssetPath || f.path)) {
        const rel = f.unityAssetPath || f.path;
        const abs = path.resolve(resolvedRoot, rel);
        if (abs.startsWith(resolvedRoot)) {
          this.guidIndex.set(f.unityFontGuid, {
            guid: f.unityFontGuid,
            absolutePath: abs,
            unityAssetPath: rel.replace(/\\/g, '/'),
            mimeType: getMimeType(path.extname(abs)),
          });
          added++;
        }
      }
    }

    return added;
  }

  isUnityEditorConnected(): boolean {
    if (!this.lastEditorPingAt) return false;
    return Date.now() - this.lastEditorPingAt < 60_000;
  }

  recordEditorHeartbeat(): void {
    this.lastEditorPingAt = Date.now();
  }

  setEditorCatalog(catalog: UnitySyncCatalog): UnitySyncCatalog {
    this.lastEditorPingAt = Date.now();
    this.editorCatalog = {
      ...catalog,
      sprites: catalog.sprites.map((s) => ({
        ...s,
        url: s.unityGuid ? `/api/unity/asset/${s.unityGuid}` : s.url,
      })),
      fonts: catalog.fonts.map((f) => ({
        ...f,
        url: f.unityFontGuid ? `/api/unity/asset/${f.unityFontGuid}` : f.url,
      })),
    };

    // Index absolute paths for sprites & fonts if projectPath is present
    if (catalog.projectPath) {
      for (const s of catalog.sprites) {
        if (s.unityGuid && s.unityAssetPath) {
          const abs = path.join(catalog.projectPath, s.unityAssetPath);
          this.guidIndex.set(s.unityGuid, {
            guid: s.unityGuid,
            absolutePath: abs,
            unityAssetPath: s.unityAssetPath,
            mimeType: getMimeType(path.extname(abs)),
          });
        }
      }
      for (const f of catalog.fonts) {
        if (f.unityFontGuid && f.unityAssetPath) {
          const abs = path.join(catalog.projectPath, f.unityAssetPath);
          this.guidIndex.set(f.unityFontGuid, {
            guid: f.unityFontGuid,
            absolutePath: abs,
            unityAssetPath: f.unityAssetPath,
            mimeType: getMimeType(path.extname(abs)),
          });
        }
      }
    }

    return this.getMergedCatalog()!;
  }

  getMergedCatalog(): UnitySyncCatalog | null {
    if (!this.diskCatalog && !this.editorCatalog) return null;
    if (!this.editorCatalog) return this.diskCatalog;
    if (!this.diskCatalog) return this.editorCatalog;

    // Merge: Unity Editor resolved prefabs & sprites override disk fallback by GUID (preserving multi-sprites)
    const spriteKey = (s: SpriteAsset) =>
      s.unitySpriteName
        ? `${s.unityGuid ?? s.id}::${s.unitySpriteName}`
        : (s.unityGuid ?? s.id);
    const spriteMap = new Map<string, SpriteAsset>();
    for (const s of this.diskCatalog.sprites) {
      spriteMap.set(spriteKey(s), s);
    }
    for (const s of this.editorCatalog.sprites) {
      const k = spriteKey(s);
      const prev = spriteMap.get(k);
      spriteMap.set(k, {
        ...s,
        spriteRect: s.spriteRect ?? prev?.spriteRect,
      });
    }

    const fontMap = new Map<string, FontAsset>();
    for (const f of this.diskCatalog.fonts) {
      fontMap.set(f.unityFontGuid ?? f.id, f);
    }
    for (const f of this.editorCatalog.fonts) {
      fontMap.set(f.unityFontGuid ?? f.id, f);
    }

    const prefabMap = new Map<string, PrefabAsset>();
    for (const p of this.diskCatalog.prefabs) {
      prefabMap.set(p.unityPrefabGuid ?? p.id, p);
    }
    for (const p of this.editorCatalog.prefabs) {
      prefabMap.set(p.unityPrefabGuid ?? p.id, p);
    }

    const atlasMap = new Map<string, SpriteAtlasAsset>();
    for (const a of this.diskCatalog.spriteAtlases ?? []) {
      atlasMap.set(a.unityGuid ?? a.id, a);
    }
    for (const a of this.editorCatalog.spriteAtlases ?? []) {
      atlasMap.set(a.unityGuid ?? a.id, a);
    }

    return {
      projectPath: this.editorCatalog.projectPath || this.diskCatalog.projectPath,
      syncedAt: new Date().toISOString(),
      source: 'hybrid',
      sprites: Array.from(spriteMap.values()),
      fonts: Array.from(fontMap.values()),
      spriteAtlases: Array.from(atlasMap.values()),
      prefabs: Array.from(prefabMap.values()),
      warnings: [
        ...this.diskCatalog.warnings,
        ...this.editorCatalog.warnings,
      ],
    };
  }

  getCatalogSummary(): UnitySyncCatalogSummary | null {
    const merged = this.getMergedCatalog();
    if (!merged) return null;
    return {
      projectPath: merged.projectPath,
      syncedAt: merged.syncedAt,
      source: merged.source,
      sprites: merged.sprites,
      fonts: merged.fonts,
      spriteAtlases: merged.spriteAtlases ?? [],
      prefabs: merged.prefabs.map((p) => ({
        id: p.id,
        name: p.name,
        category: p.category,
        source: p.source,
        unityPrefabGuid: p.unityPrefabGuid,
        unityAssetPath: p.unityAssetPath,
        nodeCount: Object.keys(p.nodes ?? {}).length,
      })),
      warnings: merged.warnings,
    };
  }

  getPrefabById(
    id: string,
    mode: 'full' | 'preview' = 'full'
  ): PrefabAsset | null {
    const merged = this.getMergedCatalog();
    if (!merged) return null;
    const found = merged.prefabs.find(
      (p) => p.id === id || p.unityPrefabGuid === id
    );
    if (!found) return null;
    if (mode === 'full') return found;

    const previewNodes: PrefabAsset['nodes'] = {};
    for (const [nid, node] of Object.entries(found.nodes)) {
      const { unityPreservedData: _stripped, ...rest } = node;
      previewNodes[nid] = rest;
    }
    return {
      ...found,
      nodes: previewNodes,
    };
  }

  async saveCachedCatalog(cachePath: string): Promise<void> {
    const merged = this.getMergedCatalog();
    if (!merged) return;
    try {
      await fs.mkdir(path.dirname(cachePath), { recursive: true });
      await fs.writeFile(cachePath, JSON.stringify(merged), 'utf8');
    } catch {
      // non-fatal cache write failure
    }
  }

  async loadCachedCatalog(cachePath: string): Promise<boolean> {
    try {
      const raw = await fs.readFile(cachePath, 'utf8');
      const parsed = JSON.parse(raw) as UnitySyncCatalog;
      if (parsed && Array.isArray(parsed.sprites) && Array.isArray(parsed.prefabs)) {
        await this.hydrateMissingSpriteRects(parsed);
        this.setEditorCatalog(parsed);
        // Cached catalog does not imply a live heartbeat right now
        this.lastEditorPingAt = null;
        return true;
      }
    } catch {
      // no cache yet or corrupt cache
    }
    return false;
  }

  /**
   * Populates missing `spriteRect` on Multi-Sprite entries (`unitySpriteName` set)
   * by reading their Unity `.meta` + image dimensions from disk.
   */
  private async hydrateMissingSpriteRects(catalog: UnitySyncCatalog): Promise<void> {
    if (!catalog.projectPath) return;
    const root = path.resolve(catalog.projectPath);
    const metaCache = new Map<
      string,
      ReturnType<typeof parseMultiSpriteSheetMeta>
    >();
    const psdMetaCache = new Map<
      string,
      {
        parsed: ReturnType<typeof parseUnityPsdImporterMeta>;
        texW: number;
        texH: number;
        usedIndices: Set<number>;
      } | null
    >();

    for (const sp of catalog.sprites) {
      if (sp.spriteRect || !sp.unitySpriteName || !sp.unityAssetPath) continue;
      if (
        sp.unityAssetPath.startsWith('Resources/') ||
        sp.unityAssetPath.startsWith('Library/')
      ) {
        continue;
      }
      const absImg = path.resolve(root, sp.unityAssetPath);
      if (!absImg.startsWith(root)) continue;

      if (isPsdExt(path.extname(absImg))) {
        let entry = psdMetaCache.get(absImg);
        if (entry === undefined) {
          try {
            const metaText = await fs.readFile(`${absImg}.meta`, 'utf8');
            const parsed = parseUnityPsdImporterMeta(metaText);
            if (parsed?.isLayeredPsdImporter && parsed.layers.length > 0) {
              const cachedRaster = sp.unityGuid
                ? await this.rasterCache?.readCachedMeta(sp.unityGuid)
                : null;
              const texW =
                cachedRaster && cachedRaster.width > 0
                  ? cachedRaster.width
                  : nextPowerOfTwo(parsed.minMosaicWidth + 4);
              const texH =
                cachedRaster && cachedRaster.height > 0
                  ? cachedRaster.height
                  : nextPowerOfTwo(parsed.minMosaicHeight + 4);
              entry = { parsed, texW, texH, usedIndices: new Set<number>() };
            } else {
              entry = null;
            }
          } catch {
            entry = null;
          }
          psdMetaCache.set(absImg, entry);
        }

        if (entry?.parsed) {
          const hashIdx = sp.unitySpriteName.lastIndexOf('#');
          const baseName =
            hashIdx > 0 ? sp.unitySpriteName.slice(0, hashIdx) : sp.unitySpriteName;
          const layers = entry.parsed.layers;
          const metaMinW = Math.max(1, entry.parsed.minMosaicWidth);
          const pngScale =
            entry.texW < metaMinW * 0.75
              ? entry.texW / nextPowerOfTwo(metaMinW)
              : 1;

          // Match by exact name + dimensions (allowing Unity maxTextureSize power-of-two downscaling)
          let idx = -1;
          let bestScore = Infinity;
          for (let i = 0; i < layers.length; i++) {
            if (entry.usedIndices.has(i)) continue;
            const l = layers[i];
            if (l.name !== baseName) continue;
            for (const sc of [1, 0.5, 0.25, 0.125]) {
              const dw = Math.abs(l.unityRect.width * sc - sp.width);
              const dh = Math.abs(l.unityRect.height * sc - sp.height);
              if (dw <= 1.5 && dh <= 1.5) {
                const score = dw + dh;
                if (score < bestScore) {
                  bestScore = score;
                  idx = i;
                }
              }
            }
          }
          if (idx === -1) {
            idx = layers.findIndex(
              (l, i) => !entry!.usedIndices.has(i) && l.name === baseName
            );
          }
          if (idx !== -1) {
            entry.usedIndices.add(idx);
            const r = layers[idx].unityRect;
            const rx = Math.round(r.x * pngScale * 1000) / 1000;
            const ry = r.y * pngScale;
            const rw = Math.round(r.width * pngScale * 1000) / 1000;
            const rh = Math.round(r.height * pngScale * 1000) / 1000;
            const topY = Math.round(Math.max(0, entry.texH - (ry + rh)) * 1000) / 1000;
            sp.spriteRect = {
              x: rx,
              y: topY,
              width: rw,
              height: rh,
              textureWidth: entry.texW,
              textureHeight: entry.texH,
            };
          }
        }
        continue;
      }

      let subs = metaCache.get(absImg);
      if (!subs) {
        try {
          const [imgBuf, metaText] = await Promise.all([
            fs.readFile(absImg),
            fs.readFile(`${absImg}.meta`, 'utf8'),
          ]);
          const dims = readImageDimensions(imgBuf);
          subs = dims ? parseMultiSpriteSheetMeta(metaText, dims.width, dims.height) : [];
        } catch {
          subs = [];
        }
        metaCache.set(absImg, subs);
      }
      if (!subs || subs.length === 0) continue;

      const hashIdx = sp.unitySpriteName.lastIndexOf('#');
      const baseName = hashIdx > 0 ? sp.unitySpriteName.slice(0, hashIdx) : sp.unitySpriteName;
      const internalId = hashIdx > 0 ? sp.unitySpriteName.slice(hashIdx + 1) : null;
      const match =
        (internalId && subs.find((s) => s.internalId === internalId)) ||
        subs.find((s) => s.name === baseName) ||
        subs.find((s) => s.name === sp.name);
      if (match) {
        const r = match.rect;
        if (
          r.x > 0.5 ||
          r.y > 0.5 ||
          r.width < r.textureWidth - 0.5 ||
          r.height < r.textureHeight - 0.5
        ) {
          sp.spriteRect = r;
          sp.width = Math.round(r.width);
          sp.height = Math.round(r.height);
        }
      }
    }
  }

  async scanLocalUnityProject(
    projectPath: string,
    scanFolders: string[] = ['Assets']
  ): Promise<UnitySyncCatalog> {
    const resolvedRoot = path.resolve(projectPath);
    const warnings: string[] = [];
    const sprites: SpriteAsset[] = [];
    const fonts: FontAsset[] = [];
    const spriteAtlases: SpriteAtlasAsset[] = [];
    const prefabs: PrefabAsset[] = [];
    const spriteGuidToId = new Map<string, string>();
    const spriteGuidToIds = new Map<string, string[]>();
    const folderGuidToRelPath = new Map<string, string>();
    const tmpAssetGuidByStem = new Map<string, string>();

    try {
      await fs.access(path.join(resolvedRoot, 'Assets'));
    } catch {
      throw new Error(
        `Invalid Unity project path: "${resolvedRoot}" does not contain an Assets/ folder.`
      );
    }

    const foldersToScan =
      scanFolders.length > 0 ? scanFolders : ['Assets'];
    const allFiles: string[] = [];

    for (const folder of foldersToScan) {
      const targetDir = path.resolve(resolvedRoot, folder);
      if (!targetDir.startsWith(resolvedRoot)) {
        warnings.push(`Skipped folder outside project root: ${folder}`);
        continue;
      }
      const files = await walkFiles(targetDir);
      allFiles.push(...files);
    }

    // Pass 1: Collect TMP_FontAsset .asset.meta GUIDs & folder .meta GUIDs (for SpriteAtlas folder packables)
    for (const file of allFiles) {
      const lower = file.toLowerCase();
      if (lower.endsWith('sdf.asset.meta')) {
        try {
          const metaText = await fs.readFile(file, 'utf8');
          const guid = parseSimpleMetaGuid(metaText);
          if (guid) {
            const stem = path
              .basename(file, '.asset.meta')
              .replace(/\s*SDF$/i, '')
              .toLowerCase();
            tmpAssetGuidByStem.set(stem, guid);
          }
        } catch {
          // ignore unreadable meta
        }
      } else if (lower.endsWith('.meta')) {
        try {
          const metaText = await fs.readFile(file, 'utf8');
          if (metaText.includes('folderAsset: yes')) {
            const guid = parseSimpleMetaGuid(metaText);
            if (guid) {
              const folderAbs = file.slice(0, -'.meta'.length);
              const relFolder = path
                .relative(resolvedRoot, folderAbs)
                .replace(/\\/g, '/');
              folderGuidToRelPath.set(guid, relFolder);
            }
          }
        } catch {
          // ignore unreadable meta
        }
      }
    }

    // Pass 2: Sprites & Fonts
    for (const file of allFiles) {
      const ext = path.extname(file).toLowerCase();
      const relUnityPath = path.relative(resolvedRoot, file).replace(/\\/g, '/');

      if (IMAGE_EXTS.has(ext)) {
        const metaPath = `${file}.meta`;
        try {
          const metaText = await fs.readFile(metaPath, 'utf8');
          const parsed = parseTextureMeta(metaText);
          if (!parsed) continue;
          // Unity textureType 8 = Sprite (2D and UI)
          if (parsed.textureType !== 8) continue;

          const buf = await fs.readFile(file);
          const dims = readImageDimensions(buf) ?? { width: 128, height: 128 };

          this.guidIndex.set(parsed.guid, {
            guid: parsed.guid,
            absolutePath: file,
            unityAssetPath: relUnityPath,
            mimeType: getMimeType(ext),
          });

          const subSprites =
            parsed.spriteMode === 2
              ? parseMultiSpriteSheetMeta(metaText, dims.width, dims.height)
              : [];

          if (subSprites.length > 0) {
            const sheetMemberIds: string[] = [];
            for (const sub of subSprites) {
              const safeName = sub.name.replace(/[^a-zA-Z0-9_-]/g, '_');
              const subId = `unity_spr_${parsed.guid}_${safeName}_${sub.internalId}`;
              sheetMemberIds.push(subId);
              if (!spriteGuidToId.has(parsed.guid)) {
                spriteGuidToId.set(parsed.guid, subId);
              }
              const list = spriteGuidToIds.get(parsed.guid) ?? [];
              list.push(subId);
              spriteGuidToIds.set(parsed.guid, list);

              const isSubRect =
                sub.rect.x > 0.5 ||
                sub.rect.y > 0.5 ||
                sub.rect.width < dims.width - 0.5 ||
                sub.rect.height < dims.height - 0.5;

              sprites.push({
                id: subId,
                name: sub.name,
                path: relUnityPath,
                url: `/api/unity/asset/${parsed.guid}`,
                unityGuid: parsed.guid,
                unityAssetPath: relUnityPath,
                unitySpriteName: `${sub.name}#${sub.internalId}`,
                ...(isSubRect ? { spriteRect: sub.rect } : {}),
                width: Math.round(sub.rect.width),
                height: Math.round(sub.rect.height),
                pixelsPerUnit: parsed.spritePixelsPerUnit,
                border: sub.border,
                pivot: sub.pivot,
                source: 'unity-sync',
              });
            }

            if (sheetMemberIds.length > 1) {
              spriteAtlases.push({
                id: `unity_sheet_${parsed.guid}`,
                name: path.basename(file, ext),
                path: relUnityPath,
                unityGuid: parsed.guid,
                unityAssetPath: relUnityPath,
                spriteIds: sheetMemberIds,
                source: 'unity-sync',
              });
            }
          } else {
            const id = `unity_spr_${parsed.guid}`;
            spriteGuidToId.set(parsed.guid, id);
            const list = spriteGuidToIds.get(parsed.guid) ?? [];
            list.push(id);
            spriteGuidToIds.set(parsed.guid, list);

            sprites.push({
              id,
              name: path.basename(file, ext),
              path: relUnityPath,
              url: `/api/unity/asset/${parsed.guid}`,
              unityGuid: parsed.guid,
              unityAssetPath: relUnityPath,
              width: dims.width,
              height: dims.height,
              pixelsPerUnit: parsed.spritePixelsPerUnit,
              border: parsed.border,
              pivot: parsed.pivot,
              source: 'unity-sync',
            });
          }
        } catch {
          // skip image without .meta
        }
      } else if (PSD_EXTS.has(ext)) {
        const metaPath = `${file}.meta`;
        try {
          const metaText = await fs.readFile(metaPath, 'utf8');
          const psdMeta = parseUnityPsdImporterMeta(metaText);
          if (!psdMeta) continue;

          this.guidIndex.set(psdMeta.guid, {
            guid: psdMeta.guid,
            absolutePath: file,
            unityAssetPath: relUnityPath,
            mimeType: 'image/png',
          });

          if (psdMeta.isLayeredPsdImporter && psdMeta.layers.length > 0) {
            const cachedRaster = await this.rasterCache?.readCachedMeta(psdMeta.guid);
            const texW =
              cachedRaster && cachedRaster.width > 0
                ? cachedRaster.width
                : nextPowerOfTwo(psdMeta.minMosaicWidth + 4);
            const texH =
              cachedRaster && cachedRaster.height > 0
                ? cachedRaster.height
                : nextPowerOfTwo(psdMeta.minMosaicHeight + 4);

            const layerSpriteIds: string[] = [];
            for (const layer of psdMeta.layers) {
              const safeName = layer.name.replace(/[^a-zA-Z0-9_-]/g, '_');
              const subId = `unity_spr_${psdMeta.guid}_${safeName}_${layer.layerId ?? layer.spriteId}`;
              layerSpriteIds.push(subId);
              if (!spriteGuidToId.has(psdMeta.guid)) {
                spriteGuidToId.set(psdMeta.guid, subId);
              }
              const list = spriteGuidToIds.get(psdMeta.guid) ?? [];
              list.push(subId);
              spriteGuidToIds.set(psdMeta.guid, list);

              const r = layer.unityRect;
              const topY = Math.max(0, texH - (r.y + r.height));
              sprites.push({
                id: subId,
                name: layer.name,
                path: relUnityPath,
                url: `/api/unity/asset/${psdMeta.guid}`,
                unityGuid: psdMeta.guid,
                unityAssetPath: relUnityPath,
                unitySpriteName: `${layer.name}#${layer.layerId ?? layer.spriteId}`,
                spriteRect: {
                  x: r.x,
                  y: topY,
                  width: r.width,
                  height: r.height,
                  textureWidth: texW,
                  textureHeight: texH,
                },
                width: Math.round(r.width),
                height: Math.round(r.height),
                pixelsPerUnit: psdMeta.spritePixelsPerUnit,
                border: layer.border,
                pivot: layer.pivot,
                source: 'unity-sync',
              });
            }

            if (layerSpriteIds.length > 0) {
              spriteAtlases.push({
                id: `unity_psd_${psdMeta.guid}`,
                name: path.basename(file, ext),
                path: relUnityPath,
                unityGuid: psdMeta.guid,
                unityAssetPath: relUnityPath,
                spriteIds: layerSpriteIds,
                source: 'unity-sync',
              });
            }
          } else {
            const parsedTex = parseTextureMeta(metaText);
            if (parsedTex && parsedTex.textureType !== 8) continue;
            const buf = await fs.readFile(file);
            const dims = readPsdHeaderDimensions(buf) ?? { width: 128, height: 128 };
            const id = `unity_spr_${psdMeta.guid}`;
            spriteGuidToId.set(psdMeta.guid, id);
            const list = spriteGuidToIds.get(psdMeta.guid) ?? [];
            list.push(id);
            spriteGuidToIds.set(psdMeta.guid, list);

            sprites.push({
              id,
              name: path.basename(file, ext),
              path: relUnityPath,
              url: `/api/unity/asset/${psdMeta.guid}`,
              unityGuid: psdMeta.guid,
              unityAssetPath: relUnityPath,
              width: dims.width,
              height: dims.height,
              pixelsPerUnit: parsedTex?.spritePixelsPerUnit ?? 100,
              border: parsedTex?.border ?? { left: 0, bottom: 0, right: 0, top: 0 },
              pivot: parsedTex?.pivot ?? { x: 0.5, y: 0.5 },
              source: 'unity-sync',
            });
          }
        } catch {
          // skip unreadable PSD
        }
      } else if (FONT_EXTS.has(ext)) {
        const metaPath = `${file}.meta`;
        try {
          const metaText = await fs.readFile(metaPath, 'utf8');
          const guid = parseSimpleMetaGuid(metaText);
          if (!guid) continue;
          const baseName = path.basename(file, ext);
          const tmpGuid = tmpAssetGuidByStem.get(baseName.toLowerCase());

          this.guidIndex.set(guid, {
            guid,
            absolutePath: file,
            unityAssetPath: relUnityPath,
            mimeType: getMimeType(ext),
          });

          fonts.push({
            id: `unity_font_${guid}`,
            name: baseName,
            familyName: baseName.replace(/[^a-zA-Z0-9_-]/g, '_'),
            path: relUnityPath,
            url: `/api/unity/asset/${guid}`,
            format: ext === '.otf' ? 'otf' : 'ttf',
            unityFontGuid: guid,
            unityTmpFontAssetGuid: tmpGuid,
            unityAssetPath: relUnityPath,
            source: 'unity-sync',
          });
        } catch {
          // skip font without .meta
        }
      }
    }

    // Pass 2.5: Unity SpriteAtlas (.spriteatlas / .spriteatlasv2)
    const spriteById = new Map(sprites.map((s) => [s.id, s]));
    for (const file of allFiles) {
      const lower = file.toLowerCase();
      if (!lower.endsWith('.spriteatlas') && !lower.endsWith('.spriteatlasv2')) {
        continue;
      }
      const metaPath = `${file}.meta`;
      try {
        const [metaText, yamlText] = await Promise.all([
          fs.readFile(metaPath, 'utf8'),
          fs.readFile(file, 'utf8'),
        ]);
        const guid = parseSimpleMetaGuid(metaText);
        if (!guid) continue;
        const parsed = parseUnitySpriteAtlasYaml(yamlText);
        const relUnityPath = path
          .relative(resolvedRoot, file)
          .replace(/\\/g, '/');
        const ext = path.extname(file);
        const atlasName = parsed.name || path.basename(file, ext);

        const memberIds = new Set<string>();
        for (const sGuid of parsed.packedSpriteGuids) {
          const ids = spriteGuidToIds.get(sGuid);
          if (ids) {
            for (const id of ids) memberIds.add(id);
          }
        }
        for (const packable of parsed.packableGuids) {
          const folderRel = folderGuidToRelPath.get(packable.guid);
          if (folderRel) {
            const prefix = `${folderRel.replace(/\/+$/, '')}/`;
            for (const sp of sprites) {
              const p = sp.unityAssetPath ?? sp.path;
              if (p.startsWith(prefix)) {
                memberIds.add(sp.id);
              }
            }
          } else {
            const ids = spriteGuidToIds.get(packable.guid);
            if (ids) {
              for (const id of ids) memberIds.add(id);
            }
          }
        }

        const sortedMemberIds = Array.from(memberIds).sort((a, b) =>
          (spriteById.get(a)?.name ?? a).localeCompare(
            spriteById.get(b)?.name ?? b
          )
        );

        spriteAtlases.push({
          id: `unity_atlas_${guid}`,
          name: atlasName,
          path: relUnityPath,
          unityGuid: guid,
          unityAssetPath: relUnityPath,
          spriteIds: sortedMemberIds,
          isVariant: parsed.isVariant || undefined,
          masterAtlasId: parsed.masterAtlasGuid
            ? `unity_atlas_${parsed.masterAtlasGuid}`
            : null,
          source: 'unity-sync',
        });
      } catch {
        // skip unreadable spriteatlas
      }
    }

    // Pass 3: Fallback YAML parsing for UI prefabs (capped for responsiveness)
    let parsedPrefabsCount = 0;
    for (const file of allFiles) {
      if (parsedPrefabsCount >= 200) break;
      if (!file.toLowerCase().endsWith('.prefab')) continue;
      const metaPath = `${file}.meta`;
      try {
        const [metaText, yamlText] = await Promise.all([
          fs.readFile(metaPath, 'utf8'),
          fs.readFile(file, 'utf8'),
        ]);
        // Only scan UI prefabs (those containing RectTransform classId 224)
        if (!yamlText.includes('--- !u!224 ')) continue;
        const guid = parseSimpleMetaGuid(metaText);
        if (!guid) continue;
        const relUnityPath = path
          .relative(resolvedRoot, file)
          .replace(/\\/g, '/');
        const prefab = parseSimpleUnityPrefabYaml(
          yamlText,
          path.basename(file, '.prefab'),
          guid,
          relUnityPath,
          spriteGuidToId
        );
        if (prefab) {
          prefabs.push(prefab);
          parsedPrefabsCount++;
        }
      } catch {
        // skip unreadable prefab
      }
    }

    this.diskCatalog = {
      projectPath: resolvedRoot,
      syncedAt: new Date().toISOString(),
      source: 'disk-scan',
      sprites: sprites.sort((a, b) => a.name.localeCompare(b.name)),
      fonts: fonts.sort((a, b) => a.name.localeCompare(b.name)),
      spriteAtlases: spriteAtlases.sort((a, b) => a.name.localeCompare(b.name)),
      prefabs: prefabs.sort((a, b) => a.name.localeCompare(b.name)),
      warnings,
    };

    return this.getMergedCatalog()!;
  }
}
