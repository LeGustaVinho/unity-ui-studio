import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  FontAsset,
  PrefabAsset,
  SpriteAsset,
  SpriteAtlasAsset,
  SyncedAssetRecord,
  UIStudioProject,
  UNITY_SYNC_PROTOCOL_VERSION,
  UnityIncrementalSyncState,
  UnityPrefabSummary,
  UnitySyncCatalog,
  UnitySyncCatalogSummary,
  UnitySyncDeltaPayload,
  UnitySyncStats,
} from '@unity-ui-studio/schema';
import {
  DiskFileFingerprint,
  normalizeScanFolders,
} from './incrementalDiskDiff.js';
import {
  parseMultiSpriteSheetMeta,
  parseUnityPsdImporterMeta,
  readImageDimensions,
} from './metaParser.js';
import { isPsdExt, PsdRasterCache } from './psdRasterizer.js';
import {
  getCachedTmpStyles,
  hydrateStaticSdfFontsSync,
  loadTmpStylesFromUnityProject,
} from './tmpAssetHydrator.js';
import { normalizeUnityProjectPath } from './unityCli.js';
import {
  isPathWithinRoot,
  normalizeRelativeAssetPath,
  resolveLocalPlatformPath,
} from './unityPathUtils.js';

export interface UnityAssetIndexEntry {
  guid: string;
  absolutePath: string;
  unityAssetPath: string;
  mimeType: string;
}

export interface UnityIncrementalRequestPayload {
  jobId: string;
  bridgeUrl: string;
  scanFolders: string[];
  forceFull: boolean;
  previousHashesByGuid: Record<string, string>;
  previousPathsByGuid: Record<string, string>;
  existingRasterGuids: string[];
  knownSpriteIdsByGuid: Record<string, string[]>;
  knownFontIdsByGuid: Record<string, string[]>;
  knownAtlasIdsByGuid: Record<string, string[]>;
  knownPrefabIdsByGuid: Record<string, string[]>;
  knownFontIdByTmpGuid: Record<string, string>;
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

function nextPowerOfTwo(v: number): number {
  let n = 1;
  while (n < v && n < 8192) n <<= 1;
  return Math.max(n, v);
}

function hashPrefabContent(prefab: PrefabAsset): string {
  return crypto
    .createHash('sha1')
    .update(
      JSON.stringify({
        name: prefab.name,
        rootNodeId: prefab.rootNodeId,
        nodes: prefab.nodes,
      })
    )
    .digest('hex')
    .slice(0, 16);
}

function sanitizePrefabFileName(prefabId: string): string {
  const safe = prefabId.replace(/[^a-zA-Z0-9._-]/g, '_');
  return `${safe || 'prefab'}.json`;
}

interface ShardedCatalogMeta {
  format: 'sharded-v1';
  projectPath: string;
  syncedAt: string;
  source: UnitySyncCatalog['source'];
  sprites: SpriteAsset[];
  fonts: FontAsset[];
  spriteAtlases?: SpriteAtlasAsset[];
  tmpStyles?: UnitySyncCatalog['tmpStyles'];
  warnings: string[];
  lastSyncStats?: UnitySyncStats;
  prefabFiles: Record<string, string>;
  prefabSummaries?: UnityPrefabSummary[];
}

export interface LoadCatalogOptions {
  /**
   * When true, reads `catalog-meta.json` (sprites, fonts, atlases, tmpStyles,
   * prefab summaries/file map) without eagerly parsing hundreds of MB of
   * `prefabs/*.json` shards into memory. Individual prefabs are loaded on demand.
   */
  metadataOnly?: boolean;
}

interface ReadCatalogDirResult {
  catalog: UnitySyncCatalog;
  prefabsLoaded: boolean;
  prefabFiles: Record<string, string>;
  prefabSummaries: UnityPrefabSummary[] | null;
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  let nextIdx = 0;
  const count = Math.min(limit, items.length);
  const runners: Promise<void>[] = [];
  for (let i = 0; i < count; i++) {
    runners.push(
      (async () => {
        while (nextIdx < items.length) {
          const idx = nextIdx++;
          await worker(items[idx]);
        }
      })()
    );
  }
  await Promise.all(runners);
}

export function getProjectSyncHash(projectPath: string): string {
  return crypto
    .createHash('sha256')
    .update(normalizeUnityProjectPath(projectPath))
    .digest('hex')
    .slice(0, 16);
}

/**
 * Single unified Unity catalog & incremental sync state manager.
 * Replaces the legacy Tier 1 / Tier 2 split with one authoritative Unity-resolved catalog
 * persisted per Unity project under `<projectsRoot>/_unity-sync/<projectHash>/`.
 */
export class UnityCatalogManager {
  private guidIndex = new Map<string, UnityAssetIndexEntry>();
  private activeCatalog: UnitySyncCatalog | null = null;
  private activeSyncState: UnityIncrementalSyncState | null = null;
  private activeCatalogDir: string | null = null;
  private lazyPrefabFiles = new Map<string, string>();
  private lazyPrefabSummaries: UnityPrefabSummary[] | null = null;
  private lazyPrefabCache = new Map<string, PrefabAsset>();
  private prefabsLoadedInMemory = true;
  private prefabSummariesBackfillInFlight: Promise<UnityPrefabSummary[]> | null = null;
  private allPrefabsLoadInFlight: Promise<UnitySyncCatalog | null> | null = null;
  private catalogGeneration = 0;
  private prefabHashCache = new Map<string, string>();
  private persistedPrefabHashes = new Map<string, string>();
  private lastEditorPingAt: number | null = null;
  private rasterCache?: PsdRasterCache;
  private syncStorageRoot?: string;

  private static readonly MAX_LAZY_PREFAB_CACHE = 64;

  constructor(rasterCache?: PsdRasterCache, syncStorageRoot?: string) {
    this.rasterCache = rasterCache;
    this.syncStorageRoot = syncStorageRoot;
  }

  setRasterCache(rasterCache?: PsdRasterCache): void {
    this.rasterCache = rasterCache;
  }

  setSyncStorageRoot(syncStorageRoot?: string): void {
    this.syncStorageRoot = syncStorageRoot;
  }

  resetActiveState(): void {
    this.catalogGeneration++;
    this.guidIndex.clear();
    this.activeCatalog = null;
    this.activeSyncState = null;
    this.activeCatalogDir = null;
    this.lazyPrefabFiles.clear();
    this.lazyPrefabSummaries = null;
    this.lazyPrefabCache.clear();
    this.prefabsLoadedInMemory = true;
    this.prefabSummariesBackfillInFlight = null;
    this.allPrefabsLoadInFlight = null;
    this.prefabHashCache.clear();
    this.persistedPrefabHashes.clear();
  }

  getAssetByGuid(guid: string): UnityAssetIndexEntry | undefined {
    return this.guidIndex.get(guid);
  }

  isUnityEditorConnected(): boolean {
    if (!this.lastEditorPingAt) return false;
    return Date.now() - this.lastEditorPingAt < 60_000;
  }

  recordEditorHeartbeat(): void {
    this.lastEditorPingAt = Date.now();
  }

  getActiveCatalog(): UnitySyncCatalog | null {
    return this.activeCatalog;
  }

  getActiveSyncState(): UnityIncrementalSyncState | null {
    return this.activeSyncState;
  }

  private getProjectStorageDir(projectPath: string): string | null {
    if (!this.syncStorageRoot) return null;
    return path.join(this.syncStorageRoot, getProjectSyncHash(projectPath));
  }

  /**
   * Re-populates the in-memory GUID -> disk path index from a loaded/saved project
   * so /api/unity/asset/:guid works immediately across Bridge Server restarts.
   *
   * When a project JSON committed from another OS (e.g. Windows `D:\...` opened on macOS)
   * contains a non-local `unityLink.projectPath`, automatically falls back to the local
   * machine's `fallbackUnityProjectPath`.
   */
  hydrateFromProject(
    project: UIStudioProject,
    fallbackUnityProjectPath?: string
  ): number {
    const pickValidUnityRoot = (): string | null => {
      const candidates = [project.unityLink?.projectPath, fallbackUnityProjectPath];
      let firstPlatformValid: string | null = null;
      for (const raw of candidates) {
        if (!raw) continue;
        const res = resolveLocalPlatformPath(raw);
        if (!res.ok) continue;
        if (!firstPlatformValid) firstPlatformValid = res.resolved;
        try {
          if (fsSync.existsSync(path.join(res.resolved, 'Assets'))) {
            return res.resolved;
          }
        } catch {
          // try next candidate
        }
      }
      return firstPlatformValid;
    };

    const resolvedRoot = pickValidUnityRoot();
    if (!resolvedRoot) return 0;

    let added = 0;

    for (const s of Object.values(project.assets?.sprites ?? {})) {
      if (s.unityGuid && (s.unityAssetPath || s.path)) {
        const rel = normalizeRelativeAssetPath(s.unityAssetPath || s.path);
        const abs = path.resolve(resolvedRoot, rel);
        if (isPathWithinRoot(abs, resolvedRoot)) {
          this.guidIndex.set(s.unityGuid, {
            guid: s.unityGuid,
            absolutePath: abs,
            unityAssetPath: rel,
            mimeType: getMimeType(path.extname(abs)),
          });
          added++;
        }
      }
    }

    for (const f of Object.values(project.assets?.fonts ?? {})) {
      if (f.unityFontGuid && (f.unityAssetPath || f.path)) {
        const rel = normalizeRelativeAssetPath(f.unityAssetPath || f.path);
        const abs = path.resolve(resolvedRoot, rel);
        if (isPathWithinRoot(abs, resolvedRoot)) {
          this.guidIndex.set(f.unityFontGuid, {
            guid: f.unityFontGuid,
            absolutePath: abs,
            unityAssetPath: rel,
            mimeType: getMimeType(path.extname(abs)),
          });
          added++;
        }
      }
    }

    // Hydrate Static SDF TMP fonts whose sourceFontFile was unset during export
    const fontList = Object.values(project.assets?.fonts ?? {});
    if (fontList.length > 0) {
      hydrateStaticSdfFontsSync(fontList, resolvedRoot, (resolved) => {
        this.guidIndex.set(resolved.guid, {
          guid: resolved.guid,
          absolutePath: resolved.absolutePath,
          unityAssetPath: resolved.unityAssetPath,
          mimeType: resolved.mimeType,
        });
        added++;
      });
    }

    // Hydrate project-level TMP_StyleSheet definitions when missing (never block sync with Assets/ walk)
    if (
      project.assets &&
      (!project.assets.tmpStyles ||
        Object.keys(project.assets.tmpStyles).length === 0)
    ) {
      const diskStyles =
        this.activeCatalog?.tmpStyles ?? getCachedTmpStyles(resolvedRoot);
      if (diskStyles && Object.keys(diskStyles).length > 0) {
        project.assets.tmpStyles = diskStyles;
      } else {
        void loadTmpStylesFromUnityProject(resolvedRoot).catch(() => undefined);
      }
    }

    return added;
  }

  private hydrateCatalogFontsAndStyles(catalog: UnitySyncCatalog): void {
    if (Array.isArray(catalog.fonts) && catalog.fonts.length > 0) {
      hydrateStaticSdfFontsSync(catalog.fonts, catalog.projectPath, (resolved) => {
        this.guidIndex.set(resolved.guid, {
          guid: resolved.guid,
          absolutePath: resolved.absolutePath,
          unityAssetPath: resolved.unityAssetPath,
          mimeType: resolved.mimeType,
        });
      });
    }
    if (!catalog.tmpStyles || Object.keys(catalog.tmpStyles).length === 0) {
      const cachedStyles = getCachedTmpStyles(catalog.projectPath);
      if (cachedStyles && Object.keys(cachedStyles).length > 0) {
        catalog.tmpStyles = cachedStyles;
      } else if (catalog.projectPath) {
        // Warm TMP styles asynchronously without blocking Electron/Bridge startup
        void loadTmpStylesFromUnityProject(catalog.projectPath)
          .then((diskStyles) => {
            if (
              diskStyles &&
              Object.keys(diskStyles).length > 0 &&
              this.activeCatalog === catalog &&
              (!catalog.tmpStyles || Object.keys(catalog.tmpStyles).length === 0)
            ) {
              catalog.tmpStyles = diskStyles;
            }
          })
          .catch(() => undefined);
      }
    }
  }

  private indexCatalogAssets(catalog: UnitySyncCatalog): void {
    if (!catalog.projectPath) return;
    const rootRes = resolveLocalPlatformPath(catalog.projectPath);
    if (!rootRes.ok) return;
    const resolvedRoot = rootRes.resolved;
    for (const s of catalog.sprites) {
      if (s.unityGuid && s.unityAssetPath) {
        const rel = normalizeRelativeAssetPath(s.unityAssetPath);
        const abs = path.resolve(resolvedRoot, rel);
        if (isPathWithinRoot(abs, resolvedRoot)) {
          this.guidIndex.set(s.unityGuid, {
            guid: s.unityGuid,
            absolutePath: abs,
            unityAssetPath: rel,
            mimeType: getMimeType(path.extname(abs)),
          });
        }
      }
    }
    for (const f of catalog.fonts) {
      if (f.unityFontGuid && f.unityAssetPath) {
        const rel = normalizeRelativeAssetPath(f.unityAssetPath);
        const abs = path.resolve(resolvedRoot, rel);
        if (isPathWithinRoot(abs, resolvedRoot)) {
          this.guidIndex.set(f.unityFontGuid, {
            guid: f.unityFontGuid,
            absolutePath: abs,
            unityAssetPath: rel,
            mimeType: getMimeType(path.extname(abs)),
          });
        }
      }
    }
  }

  private buildPrefabSummary(
    prefab: PrefabAsset,
    contentHash?: string
  ): UnityPrefabSummary {
    const hash =
      contentHash ?? this.prefabHashCache.get(prefab.id) ?? hashPrefabContent(prefab);
    this.prefabHashCache.set(prefab.id, hash);
    return {
      id: prefab.id,
      name: prefab.name,
      category: prefab.category,
      source: prefab.source,
      unityPrefabGuid: prefab.unityPrefabGuid,
      unityAssetPath: prefab.unityAssetPath,
      nodeCount: Object.keys(prefab.nodes ?? {}).length,
      contentHash: hash,
    };
  }

  private cacheLazyPrefab(prefab: PrefabAsset): void {
    if (this.lazyPrefabCache.has(prefab.id)) {
      this.lazyPrefabCache.delete(prefab.id);
    } else if (this.lazyPrefabCache.size >= UnityCatalogManager.MAX_LAZY_PREFAB_CACHE) {
      const oldestKey = this.lazyPrefabCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.lazyPrefabCache.delete(oldestKey);
      }
    }
    this.lazyPrefabCache.set(prefab.id, prefab);
  }

  private rebuildPrefabHashes(
    catalog: UnitySyncCatalog,
    preserveExisting = false
  ): void {
    if (!preserveExisting) {
      this.prefabHashCache.clear();
    }
    const validIds = new Set<string>();
    for (const p of catalog.prefabs) {
      validIds.add(p.id);
      if (!preserveExisting || !this.prefabHashCache.has(p.id)) {
        this.prefabHashCache.set(p.id, hashPrefabContent(p));
      }
    }
    if (preserveExisting) {
      for (const key of this.prefabHashCache.keys()) {
        if (!validIds.has(key)) {
          this.prefabHashCache.delete(key);
        }
      }
    }
  }

  private async readCatalogFromDir(
    dir: string,
    options?: LoadCatalogOptions
  ): Promise<ReadCatalogDirResult | null> {
    // 1. Prefer sharded format (catalog-meta.json + prefabs/*.json) — immune to V8 512 MiB string limit
    try {
      const rawMeta = await fs.readFile(path.join(dir, 'catalog-meta.json'), 'utf8');
      const meta = JSON.parse(rawMeta) as ShardedCatalogMeta;
      if (
        meta &&
        meta.format === 'sharded-v1' &&
        Array.isArray(meta.sprites) &&
        Array.isArray(meta.fonts)
      ) {
        const prefabFiles = meta.prefabFiles ?? {};
        const entries = Object.entries(prefabFiles);

        if (options?.metadataOnly) {
          const hasValidSummaries =
            entries.length === 0 ||
            (Array.isArray(meta.prefabSummaries) &&
              meta.prefabSummaries.length === entries.length);
          const prefabSummaries: UnityPrefabSummary[] | null = hasValidSummaries
            ? entries.length === 0
              ? []
              : meta.prefabSummaries!
            : null;

          const catalog: UnitySyncCatalog = {
            projectPath: meta.projectPath,
            syncedAt: meta.syncedAt,
            source: meta.source,
            sprites: meta.sprites,
            fonts: meta.fonts,
            spriteAtlases: meta.spriteAtlases ?? [],
            ...(meta.tmpStyles ? { tmpStyles: meta.tmpStyles } : {}),
            prefabs: [],
            warnings: meta.warnings ?? [],
            ...(meta.lastSyncStats ? { lastSyncStats: meta.lastSyncStats } : {}),
          };
          await this.hydrateMissingSpriteRects(catalog);
          return {
            catalog,
            prefabsLoaded: entries.length === 0,
            prefabFiles,
            prefabSummaries,
          };
        }

        const prefabsDir = path.join(dir, 'prefabs');
        const loadedPrefabs: PrefabAsset[] = [];
        const prefabSummaries: UnityPrefabSummary[] = [];
        await runWithConcurrency(entries, 12, async ([prefabId, fileName]) => {
          const safeName = path.basename(fileName);
          try {
            const rawPrefab = await fs.readFile(
              path.join(prefabsDir, safeName),
              'utf8'
            );
            const parsed = JSON.parse(rawPrefab) as PrefabAsset;
            if (parsed && parsed.id) {
              loadedPrefabs.push(parsed);
              const h = hashPrefabContent(parsed);
              this.prefabHashCache.set(parsed.id, h);
              this.persistedPrefabHashes.set(`${dir}:${prefabId}`, h);
              prefabSummaries.push(this.buildPrefabSummary(parsed, h));
            }
          } catch {
            // Skip missing/corrupt shard
          }
          await yieldToEventLoop();
        });
        loadedPrefabs.sort((a, b) => a.name.localeCompare(b.name));
        prefabSummaries.sort((a, b) => a.name.localeCompare(b.name));
        const catalog: UnitySyncCatalog = {
          projectPath: meta.projectPath,
          syncedAt: meta.syncedAt,
          source: meta.source,
          sprites: meta.sprites,
          fonts: meta.fonts,
          spriteAtlases: meta.spriteAtlases ?? [],
          ...(meta.tmpStyles ? { tmpStyles: meta.tmpStyles } : {}),
          prefabs: loadedPrefabs,
          warnings: meta.warnings ?? [],
          ...(meta.lastSyncStats ? { lastSyncStats: meta.lastSyncStats } : {}),
        };
        await this.hydrateMissingSpriteRects(catalog);
        return {
          catalog,
          prefabsLoaded: true,
          prefabFiles,
          prefabSummaries,
        };
      }
    } catch {
      // fall back to legacy monolithic catalog.json
    }

    // 2. Legacy monolithic catalog.json fallback
    try {
      const rawCat = await fs.readFile(path.join(dir, 'catalog.json'), 'utf8');
      const parsed = JSON.parse(rawCat) as UnitySyncCatalog;
      if (parsed && Array.isArray(parsed.sprites) && Array.isArray(parsed.prefabs)) {
        await this.hydrateMissingSpriteRects(parsed);
        return {
          catalog: parsed,
          prefabsLoaded: true,
          prefabFiles: {},
          prefabSummaries: parsed.prefabs.map((p) => this.buildPrefabSummary(p)),
        };
      }
    } catch {
      // no cached catalog for this project yet
    }

    return null;
  }

  private activateLoadedCatalog(
    dir: string,
    loaded: ReadCatalogDirResult,
    syncState: UnityIncrementalSyncState | null
  ): void {
    this.catalogGeneration++;
    this.activeCatalog = loaded.catalog;
    this.activeSyncState = syncState;
    this.activeCatalogDir = dir;
    this.lazyPrefabFiles = new Map(Object.entries(loaded.prefabFiles));
    this.lazyPrefabSummaries = loaded.prefabSummaries;
    this.lazyPrefabCache.clear();
    this.prefabsLoadedInMemory = loaded.prefabsLoaded;
    this.prefabSummariesBackfillInFlight = null;
    this.allPrefabsLoadInFlight = null;
    this.indexCatalogAssets(loaded.catalog);
    this.hydrateCatalogFontsAndStyles(loaded.catalog);
    if (loaded.prefabsLoaded) {
      this.rebuildPrefabHashes(loaded.catalog, true);
    } else {
      this.prefabHashCache.clear();
      if (loaded.prefabSummaries) {
        for (const s of loaded.prefabSummaries) {
          if (s.contentHash) {
            this.prefabHashCache.set(s.id, s.contentHash);
            this.persistedPrefabHashes.set(`${dir}:${s.id}`, s.contentHash);
          }
        }
      }
    }
  }

  /**
   * Loads persisted catalog + incremental sync state for a specific Unity project.
   */
  async loadProjectState(
    projectPath: string,
    options?: LoadCatalogOptions
  ): Promise<{
    catalog: UnitySyncCatalog | null;
    syncState: UnityIncrementalSyncState | null;
  }> {
    const dir = this.getProjectStorageDir(projectPath);
    if (!dir) {
      const matchesActive =
        this.activeCatalog &&
        normalizeUnityProjectPath(this.activeCatalog.projectPath) ===
          normalizeUnityProjectPath(projectPath);
      if (matchesActive && !options?.metadataOnly && !this.prefabsLoadedInMemory) {
        await this.ensureAllPrefabsLoaded();
      }
      return {
        catalog: matchesActive ? this.activeCatalog : null,
        syncState:
          matchesActive && this.activeSyncState ? this.activeSyncState : null,
      };
    }

    const loaded = await this.readCatalogFromDir(dir, options);
    let syncState: UnityIncrementalSyncState | null = null;

    try {
      const rawState = await fs.readFile(path.join(dir, 'sync-state.json'), 'utf8');
      const parsed = JSON.parse(rawState) as UnityIncrementalSyncState;
      if (parsed && parsed.schemaVersion === 2 && parsed.assetsByGuid) {
        syncState = parsed;
      }
    } catch {
      // no sync state yet
    }

    if (loaded) {
      this.activateLoadedCatalog(dir, loaded, syncState);
    }

    return { catalog: loaded?.catalog ?? null, syncState };
  }

  async loadMostRecentCachedCatalog(
    legacyCachePath?: string,
    options?: LoadCatalogOptions
  ): Promise<boolean> {
    if (this.syncStorageRoot) {
      try {
        const entries = await fs.readdir(this.syncStorageRoot, {
          withFileTypes: true,
        });
        const candidates: Array<{ dir: string; mtimeMs: number }> = [];
        for (const entry of entries) {
          if (!entry.isDirectory()) continue;
          const candidateDir = path.join(this.syncStorageRoot, entry.name);
          let dirNewest = 0;
          for (const fname of ['catalog-meta.json', 'catalog.json']) {
            try {
              const st = await fs.stat(path.join(candidateDir, fname));
              if (st.mtimeMs > dirNewest) {
                dirNewest = st.mtimeMs;
              }
            } catch {
              // ignore missing file
            }
          }
          if (dirNewest > 0) {
            candidates.push({ dir: candidateDir, mtimeMs: dirNewest });
          }
        }
        // Check newest caches first, preferring a catalog valid for the current OS
        // (prevents a shared/Git Windows cache from shadowing a Mac developer's local cache!)
        candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
        let fallbackParsed: { dir: string; loaded: ReadCatalogDirResult } | null =
          null;
        let chosen: { dir: string; loaded: ReadCatalogDirResult } | null = null;

        for (const cand of candidates) {
          // Always peek metadata first so foreign-OS catalogs never trigger full prefab reads
          const peeked = await this.readCatalogFromDir(cand.dir, {
            metadataOnly: true,
          });
          if (!peeked) continue;
          if (resolveLocalPlatformPath(peeked.catalog.projectPath).ok) {
            const loaded = options?.metadataOnly
              ? peeked
              : (await this.readCatalogFromDir(cand.dir, options)) ?? peeked;
            chosen = { dir: cand.dir, loaded };
            break;
          }
          if (!fallbackParsed) {
            fallbackParsed = { dir: cand.dir, loaded: peeked };
          }
        }

        let selected = chosen ?? fallbackParsed;
        if (
          selected &&
          !options?.metadataOnly &&
          !selected.loaded.prefabsLoaded
        ) {
          const full = await this.readCatalogFromDir(selected.dir, options);
          if (full) {
            selected = { dir: selected.dir, loaded: full };
          }
        }

        if (selected) {
          let syncState: UnityIncrementalSyncState | null = null;
          try {
            const rawState = await fs.readFile(
              path.join(selected.dir, 'sync-state.json'),
              'utf8'
            );
            syncState = JSON.parse(rawState) as UnityIncrementalSyncState;
          } catch {
            syncState = null;
          }
          this.activateLoadedCatalog(selected.dir, selected.loaded, syncState);
          return true;
        }
      } catch {
        // no sync storage root yet
      }
    }

    // Legacy migration from `_unity-catalog-cache.json`
    if (legacyCachePath) {
      try {
        const raw = await fs.readFile(legacyCachePath, 'utf8');
        const parsed = JSON.parse(raw) as UnitySyncCatalog;
        if (parsed && Array.isArray(parsed.sprites) && Array.isArray(parsed.prefabs)) {
          await this.hydrateMissingSpriteRects(parsed);
          this.setFullCatalog(parsed, false);
          return true;
        }
      } catch {
        // no legacy cache
      }
    }

    return false;
  }

  private async persistActiveState(): Promise<void> {
    if (!this.activeCatalog) return;
    const dir = this.getProjectStorageDir(this.activeCatalog.projectPath);
    if (!dir) return;
    try {
      const prefabsDir = path.join(dir, 'prefabs');
      await fs.mkdir(prefabsDir, { recursive: true });

      const prefabFiles: Record<string, string> = {};
      const desiredFiles = new Set<string>();
      const prefabsToWrite: Array<{
        prefab: PrefabAsset;
        fileName: string;
        hash: string;
      }> = [];

      for (const prefab of this.activeCatalog.prefabs) {
        const fileName = sanitizePrefabFileName(prefab.id);
        prefabFiles[prefab.id] = fileName;
        desiredFiles.add(fileName);
        const hash =
          this.prefabHashCache.get(prefab.id) ?? hashPrefabContent(prefab);
        const cacheKey = `${dir}:${prefab.id}`;
        if (this.persistedPrefabHashes.get(cacheKey) !== hash) {
          prefabsToWrite.push({ prefab, fileName, hash });
        }
      }

      await runWithConcurrency(prefabsToWrite, 24, async ({ prefab, fileName, hash }) => {
        const fullPath = path.join(prefabsDir, fileName);
        await fs.writeFile(fullPath, JSON.stringify(prefab), 'utf8');
        this.persistedPrefabHashes.set(`${dir}:${prefab.id}`, hash);
      });

      // Prune removed prefab shards
      try {
        const existingFiles = await fs.readdir(prefabsDir);
        for (const f of existingFiles) {
          if (!desiredFiles.has(f)) {
            await fs.rm(path.join(prefabsDir, f), { force: true }).catch(() => undefined);
          }
        }
      } catch {
        // ignore
      }

      const prefabSummaries: UnityPrefabSummary[] = this.activeCatalog.prefabs.map(
        (p) => this.buildPrefabSummary(p)
      );
      const meta: ShardedCatalogMeta = {
        format: 'sharded-v1',
        projectPath: this.activeCatalog.projectPath,
        syncedAt: this.activeCatalog.syncedAt,
        source: this.activeCatalog.source,
        sprites: this.activeCatalog.sprites,
        fonts: this.activeCatalog.fonts,
        spriteAtlases: this.activeCatalog.spriteAtlases ?? [],
        ...(this.activeCatalog.tmpStyles
          ? { tmpStyles: this.activeCatalog.tmpStyles }
          : {}),
        warnings: this.activeCatalog.warnings ?? [],
        ...(this.activeCatalog.lastSyncStats
          ? { lastSyncStats: this.activeCatalog.lastSyncStats }
          : {}),
        prefabFiles,
        prefabSummaries,
      };
      await fs.writeFile(
        path.join(dir, 'catalog-meta.json'),
        JSON.stringify(meta),
        'utf8'
      );
      this.activeCatalogDir = dir;
      this.lazyPrefabFiles = new Map(Object.entries(prefabFiles));
      this.lazyPrefabSummaries = prefabSummaries;
      this.prefabsLoadedInMemory = true;

      if (this.activeSyncState) {
        await fs.writeFile(
          path.join(dir, 'sync-state.json'),
          JSON.stringify(this.activeSyncState),
          'utf8'
        );
      }

      // Clean up legacy monolithic catalog.json once sharded state is safely written
      await fs.rm(path.join(dir, 'catalog.json'), { force: true }).catch(() => undefined);
    } catch {
      // non-fatal cache write error
    }
  }

  /**
   * Backward-compatible full catalog replacement (used by legacy POST /api/unity/catalog).
   */
  setFullCatalog(
    catalog: UnitySyncCatalog,
    markConnected = true
  ): UnitySyncCatalog {
    if (markConnected) {
      this.lastEditorPingAt = Date.now();
    }
    const normalizedFonts = catalog.fonts.map((f) => ({
      ...f,
      url: f.unityFontGuid ? `/api/unity/asset/${f.unityFontGuid}` : f.url,
    }));
    hydrateStaticSdfFontsSync(normalizedFonts, catalog.projectPath, (resolved) => {
      this.guidIndex.set(resolved.guid, {
        guid: resolved.guid,
        absolutePath: resolved.absolutePath,
        unityAssetPath: resolved.unityAssetPath,
        mimeType: resolved.mimeType,
      });
    });

    const normalizedTmpStyles =
      catalog.tmpStyles && Object.keys(catalog.tmpStyles).length > 0
        ? catalog.tmpStyles
        : getCachedTmpStyles(catalog.projectPath);

    const normalized: UnitySyncCatalog = {
      ...catalog,
      source: 'unity-editor',
      sprites: catalog.sprites.map((s) => ({
        ...s,
        url: s.unityGuid ? `/api/unity/asset/${s.unityGuid}` : s.url,
      })),
      fonts: normalizedFonts,
      spriteAtlases: catalog.spriteAtlases ?? [],
      ...(normalizedTmpStyles ? { tmpStyles: normalizedTmpStyles } : {}),
    };
    this.catalogGeneration++;
    this.activeCatalog = normalized;
    this.activeCatalogDir = this.getProjectStorageDir(normalized.projectPath);
    this.lazyPrefabFiles.clear();
    this.lazyPrefabCache.clear();
    this.prefabsLoadedInMemory = true;
    this.prefabSummariesBackfillInFlight = null;
    this.allPrefabsLoadInFlight = null;
    this.indexCatalogAssets(normalized);
    this.rebuildPrefabHashes(normalized);
    this.lazyPrefabSummaries = normalized.prefabs.map((p) =>
      this.buildPrefabSummary(p)
    );
    if (!normalizedTmpStyles && normalized.projectPath) {
      void loadTmpStylesFromUnityProject(normalized.projectPath)
        .then((diskStyles) => {
          if (
            diskStyles &&
            Object.keys(diskStyles).length > 0 &&
            this.activeCatalog === normalized &&
            (!normalized.tmpStyles || Object.keys(normalized.tmpStyles).length === 0)
          ) {
            normalized.tmpStyles = diskStyles;
          }
        })
        .catch(() => undefined);
    }
    void this.persistActiveState();
    return normalized;
  }

  /**
   * Builds the incremental request JSON payload sent to Unity CLI / Pipeline / Live Editor.
   */
  async buildIncrementalSyncRequest(options: {
    projectPath: string;
    scanFolders: string[];
    forceFull: boolean;
    jobId: string;
    bridgeUrl: string;
  }): Promise<UnityIncrementalRequestPayload> {
    const { syncState } = await this.loadProjectState(options.projectPath, {
      metadataOnly: true,
    });
    const prevHashes: Record<string, string> = {};
    const prevPaths: Record<string, string> = {};
    const knownSpriteIdsByGuid: Record<string, string[]> = {};
    const knownFontIdsByGuid: Record<string, string[]> = {};
    const knownAtlasIdsByGuid: Record<string, string[]> = {};
    const knownPrefabIdsByGuid: Record<string, string[]> = {};
    const knownFontIdByTmpGuid: Record<string, string> = {};

    const canReuse =
      !options.forceFull &&
      syncState &&
      syncState.exporterVersion === UNITY_SYNC_PROTOCOL_VERSION;

    if (canReuse && syncState) {
      for (const rec of Object.values(syncState.assetsByGuid)) {
        if (rec.unityDependencyHash) {
          prevHashes[rec.guid] = rec.unityDependencyHash;
        }
        prevPaths[rec.guid] = rec.assetPath;
        if (rec.producedSpriteIds?.length) {
          knownSpriteIdsByGuid[rec.guid] = rec.producedSpriteIds;
        }
        if (rec.producedFontIds?.length) {
          knownFontIdsByGuid[rec.guid] = rec.producedFontIds;
        }
        if (rec.producedAtlasIds?.length) {
          knownAtlasIdsByGuid[rec.guid] = rec.producedAtlasIds;
        }
        if (rec.producedPrefabIds?.length) {
          knownPrefabIdsByGuid[rec.guid] = rec.producedPrefabIds;
        }
      }
      for (const fn of this.activeCatalog?.fonts ?? []) {
        if (fn.unityTmpFontAssetGuid) {
          knownFontIdByTmpGuid[fn.unityTmpFontAssetGuid] = fn.id;
        }
      }
    }

    const existingRasterGuids = this.rasterCache
      ? await this.rasterCache.listCachedGuids()
      : [];

    return {
      jobId: options.jobId,
      bridgeUrl: options.bridgeUrl,
      scanFolders: normalizeScanFolders(options.scanFolders),
      forceFull: options.forceFull,
      previousHashesByGuid: prevHashes,
      previousPathsByGuid: prevPaths,
      existingRasterGuids,
      knownSpriteIdsByGuid,
      knownFontIdsByGuid,
      knownAtlasIdsByGuid,
      knownPrefabIdsByGuid,
      knownFontIdByTmpGuid,
    };
  }

  /**
   * Applies an authoritative incremental delta from Unity to the unified catalog & sync state.
   * Cleanly handles additions, modifications (including multi-sprite sub-sprite cleanup), and removals.
   */
  async applyDelta(
    delta: UnitySyncDeltaPayload,
    diskFingerprints?: Map<string, DiskFileFingerprint>,
    scriptSignature?: string
  ): Promise<UnitySyncCatalog> {
    this.lastEditorPingAt = Date.now();

    const sameProject =
      this.activeCatalog &&
      normalizeUnityProjectPath(this.activeCatalog.projectPath) ===
        normalizeUnityProjectPath(delta.projectPath);

    if (!sameProject && !delta.fullReplace) {
      await this.loadProjectState(delta.projectPath);
    } else if (sameProject && !delta.fullReplace && !this.prefabsLoadedInMemory) {
      await this.ensureAllPrefabsLoaded();
    }

    const baseCatalog: UnitySyncCatalog =
      delta.fullReplace ||
      !this.activeCatalog ||
      normalizeUnityProjectPath(this.activeCatalog.projectPath) !==
        normalizeUnityProjectPath(delta.projectPath)
        ? {
            projectPath: delta.projectPath,
            syncedAt: delta.syncedAt,
            source: 'unity-editor',
            sprites: [],
            fonts: [],
            spriteAtlases: [],
            prefabs: [],
            warnings: [],
          }
        : this.activeCatalog;

    const prevAssetsByGuid: Record<string, SyncedAssetRecord> =
      delta.fullReplace || !this.activeSyncState
        ? {}
        : { ...this.activeSyncState.assetsByGuid };

    const spriteMap = new Map<string, SpriteAsset>(
      baseCatalog.sprites.map((s) => [s.id, s])
    );
    const fontMap = new Map<string, FontAsset>(
      baseCatalog.fonts.map((f) => [f.id, f])
    );
    const atlasMap = new Map<string, SpriteAtlasAsset>(
      (baseCatalog.spriteAtlases ?? []).map((a) => [a.id, a])
    );
    const prefabMap = new Map<string, PrefabAsset>(
      baseCatalog.prefabs.map((p) => [p.id, p])
    );

    const removeOutputsForRecord = (rec: SyncedAssetRecord | undefined) => {
      if (!rec) return;
      for (const id of rec.producedSpriteIds ?? []) spriteMap.delete(id);
      for (const id of rec.producedFontIds ?? []) fontMap.delete(id);
      for (const id of rec.producedAtlasIds ?? []) atlasMap.delete(id);
      for (const id of rec.producedPrefabIds ?? []) prefabMap.delete(id);
    };

    // 1. Remove deleted GUIDs & clean up orphan raster cache files
    for (const removedGuid of delta.removedGuids) {
      const oldRec = prevAssetsByGuid[removedGuid];
      removeOutputsForRecord(oldRec);
      delete prevAssetsByGuid[removedGuid];
      this.guidIndex.delete(removedGuid);
      if (this.rasterCache) {
        await this.rasterCache.deleteCached(removedGuid);
      }
      // Defensive cleanup by GUID in case previous record was incomplete
      for (const [id, sp] of spriteMap.entries()) {
        if (sp.unityGuid === removedGuid) spriteMap.delete(id);
      }
      for (const [id, fn] of fontMap.entries()) {
        if (fn.unityFontGuid === removedGuid || fn.unityTmpFontAssetGuid === removedGuid) {
          fontMap.delete(id);
        }
      }
      for (const [id, at] of atlasMap.entries()) {
        if (at.unityGuid === removedGuid) atlasMap.delete(id);
      }
      for (const [id, pr] of prefabMap.entries()) {
        if (pr.unityPrefabGuid === removedGuid) prefabMap.delete(id);
      }
    }

    // 2. For any GUID whose sprites/atlases were re-exported in this delta, clear its old produced IDs
    // so deleted sub-sprites in a Multi-Sprite sheet or PSD layer never linger as ghosts!
    const upsertedSpriteGuids = new Set(
      delta.upsertedSprites.map((s) => s.unityGuid).filter((g): g is string => Boolean(g))
    );
    for (const guid of upsertedSpriteGuids) {
      const oldRec = prevAssetsByGuid[guid];
      if (oldRec?.producedSpriteIds) {
        for (const oldId of oldRec.producedSpriteIds) spriteMap.delete(oldId);
      }
      if (oldRec?.producedAtlasIds) {
        for (const oldAtlasId of oldRec.producedAtlasIds) atlasMap.delete(oldAtlasId);
      }
    }

    // 3. Upsert all new/modified items
    for (const sp of delta.upsertedSprites) {
      spriteMap.set(sp.id, {
        ...sp,
        url: sp.unityGuid ? `/api/unity/asset/${sp.unityGuid}` : sp.url,
      });
    }
    for (const fn of delta.upsertedFonts) {
      fontMap.set(fn.id, {
        ...fn,
        url: fn.unityFontGuid ? `/api/unity/asset/${fn.unityFontGuid}` : fn.url,
      });
    }
    for (const at of delta.upsertedSpriteAtlases ?? []) {
      atlasMap.set(at.id, at);
    }
    for (const pr of delta.upsertedPrefabs) {
      prefabMap.set(pr.id, pr);
      this.prefabHashCache.delete(pr.id);
    }

    // 4. Rebuild sync-state records with disk mtime/size fingerprints attached
    const nextAssetsByGuid: Record<string, SyncedAssetRecord> = {};
    const resolvedRoot = path.resolve(delta.projectPath);

    for (const rec of delta.assetRecords) {
      let fp = diskFingerprints?.get(rec.guid);
      if (!fp && rec.assetPath) {
        fp = await this.statAssetFingerprint(resolvedRoot, rec.guid, rec.assetPath);
      }
      nextAssetsByGuid[rec.guid] = {
        ...rec,
        fileMtimeMs: fp?.fileMtimeMs ?? prevAssetsByGuid[rec.guid]?.fileMtimeMs,
        fileSize: fp?.fileSize ?? prevAssetsByGuid[rec.guid]?.fileSize,
        metaMtimeMs: fp?.metaMtimeMs ?? prevAssetsByGuid[rec.guid]?.metaMtimeMs,
        metaSize: fp?.metaSize ?? prevAssetsByGuid[rec.guid]?.metaSize,
      };
    }

    // Record remaining scanned non-UI disk files (e.g. non-Sprite textures, non-TMP .asset files)
    // as kind='other' so Stage 1 disk diff accurately detects zero changes on the next run!
    if (diskFingerprints) {
      for (const [guid, fp] of diskFingerprints.entries()) {
        if (!nextAssetsByGuid[guid]) {
          nextAssetsByGuid[guid] = {
            guid,
            assetPath: fp.relUnityPath,
            kind: 'other',
            fileMtimeMs: fp.fileMtimeMs,
            fileSize: fp.fileSize,
            metaMtimeMs: fp.metaMtimeMs,
            metaSize: fp.metaSize,
            dependencyGuids: [],
          };
        }
      }
    }

    const resolvedFontsList = Array.from(fontMap.values()).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
    hydrateStaticSdfFontsSync(resolvedFontsList, delta.projectPath, (resolved) => {
      this.guidIndex.set(resolved.guid, {
        guid: resolved.guid,
        absolutePath: resolved.absolutePath,
        unityAssetPath: resolved.unityAssetPath,
        mimeType: resolved.mimeType,
      });
    });
    const nextTmpStyles =
      delta.upsertedTmpStyles && Object.keys(delta.upsertedTmpStyles).length > 0
        ? delta.upsertedTmpStyles
        : (baseCatalog.tmpStyles ??
          (await loadTmpStylesFromUnityProject(delta.projectPath)));

    const updatedCatalog: UnitySyncCatalog = {
      projectPath: delta.projectPath,
      syncedAt: delta.syncedAt,
      source: 'unity-editor',
      sprites: Array.from(spriteMap.values()).sort((a, b) =>
        a.name.localeCompare(b.name)
      ),
      fonts: resolvedFontsList,
      spriteAtlases: Array.from(atlasMap.values()).sort((a, b) =>
        a.name.localeCompare(b.name)
      ),
      ...(nextTmpStyles ? { tmpStyles: nextTmpStyles } : {}),
      prefabs: Array.from(prefabMap.values()).sort((a, b) =>
        a.name.localeCompare(b.name)
      ),
      warnings: delta.warnings ?? [],
      lastSyncStats: delta.stats,
    };

    await this.hydrateMissingSpriteRects(updatedCatalog);

    this.catalogGeneration++;
    this.activeCatalog = updatedCatalog;
    this.lazyPrefabCache.clear();
    this.prefabsLoadedInMemory = true;
    this.prefabSummariesBackfillInFlight = null;
    this.allPrefabsLoadInFlight = null;
    this.activeSyncState = {
      schemaVersion: 2,
      exporterVersion: delta.exporterVersion || UNITY_SYNC_PROTOCOL_VERSION,
      projectPath: delta.projectPath,
      scanFolders: normalizeScanFolders(delta.scanFolders),
      lastSyncedAt: delta.syncedAt,
      assetsByGuid: nextAssetsByGuid,
      scriptSignature: scriptSignature ?? this.activeSyncState?.scriptSignature,
    };

    this.indexCatalogAssets(updatedCatalog);
    this.rebuildPrefabHashes(updatedCatalog, !delta.fullReplace);
    await this.persistActiveState();

    return updatedCatalog;
  }

  /**
   * Fast-path removals-only update (prunes deleted GUIDs without spawning Unity).
   */
  async applyRemovalsOnly(
    projectPath: string,
    removedGuids: string[],
    scanFolders: string[],
    scriptSignature?: string
  ): Promise<{ catalog: UnitySyncCatalog; stats: UnitySyncStats }> {
    await this.loadProjectState(projectPath);
    if (!this.activeCatalog || !this.activeSyncState) {
      throw new Error('Cannot apply removals-only fast path without existing catalog.');
    }

    const removedSet = new Set(removedGuids);
    const remainingRecords = Object.values(
      this.activeSyncState.assetsByGuid
    ).filter((r) => !removedSet.has(r.guid));

    const stats: UnitySyncStats = {
      added: 0,
      modified: 0,
      removed: removedGuids.length,
      unchanged: remainingRecords.filter((r) => r.kind !== 'other').length,
      rasterized: 0,
    };

    const delta: UnitySyncDeltaPayload = {
      projectPath,
      syncedAt: new Date().toISOString(),
      exporterVersion: this.activeSyncState.exporterVersion,
      scanFolders,
      fullReplace: false,
      upsertedSprites: [],
      upsertedFonts: [],
      upsertedSpriteAtlases: [],
      upsertedPrefabs: [],
      removedGuids,
      assetRecords: remainingRecords,
      stats,
      warnings: [],
    };

    const catalog = await this.applyDelta(delta, undefined, scriptSignature);
    return { catalog, stats };
  }

  private async statAssetFingerprint(
    resolvedRoot: string,
    guid: string,
    relUnityPath: string
  ): Promise<DiskFileFingerprint | undefined> {
    try {
      const normalizedRel = normalizeRelativeAssetPath(relUnityPath);
      const abs = path.resolve(resolvedRoot, normalizedRel);
      if (!isPathWithinRoot(abs, resolvedRoot)) return undefined;
      const [fileStat, metaStat] = await Promise.all([
        fs.stat(abs),
        fs.stat(`${abs}.meta`),
      ]);
      return {
        guid,
        relUnityPath: normalizedRel,
        fileMtimeMs: Math.round(fileStat.mtimeMs),
        fileSize: fileStat.size,
        metaMtimeMs: Math.round(metaStat.mtimeMs),
        metaSize: metaStat.size,
      };
    } catch {
      return undefined;
    }
  }

  private async backfillPrefabSummariesFromDisk(): Promise<UnityPrefabSummary[]> {
    if (this.lazyPrefabSummaries) return this.lazyPrefabSummaries;
    if (!this.activeCatalog || !this.activeCatalogDir || this.lazyPrefabFiles.size === 0) {
      return [];
    }
    if (this.prefabSummariesBackfillInFlight) {
      return this.prefabSummariesBackfillInFlight;
    }

    const gen = this.catalogGeneration;
    const dir = this.activeCatalogDir;
    const entries = Array.from(this.lazyPrefabFiles.entries());
    const prefabsDir = path.join(dir, 'prefabs');

    const task = (async (): Promise<UnityPrefabSummary[]> => {
      const summaries: UnityPrefabSummary[] = [];
      // Stream prefab shards one at a time with cooperative yields so
      // legacy catalog-meta.json files upgrade without freezing Electron or bloating RAM
      for (const [prefabId, fileName] of entries) {
        if (this.catalogGeneration !== gen) break;
        const safeName = path.basename(fileName);
        try {
          const rawPrefab = await fs.readFile(
            path.join(prefabsDir, safeName),
            'utf8'
          );
          if (this.catalogGeneration !== gen) break;
          await yieldToEventLoop();
          if (this.catalogGeneration !== gen) break;
          const parsed = JSON.parse(rawPrefab) as PrefabAsset;
          if (parsed && parsed.id) {
            const h = hashPrefabContent(parsed);
            this.prefabHashCache.set(parsed.id, h);
            this.persistedPrefabHashes.set(`${dir}:${prefabId}`, h);
            summaries.push(this.buildPrefabSummary(parsed, h));
          }
        } catch {
          // Skip missing/corrupt shard
        }
        await yieldToEventLoop();
      }

      if (this.catalogGeneration !== gen) {
        return summaries;
      }

      summaries.sort((a, b) => a.name.localeCompare(b.name));
      this.lazyPrefabSummaries = summaries;

      // Persist summaries back to catalog-meta.json so subsequent launches are instant (<5ms)
      void (async () => {
        const metaPath = path.join(dir, 'catalog-meta.json');
        const tmpPath = `${metaPath}.tmp-${process.pid}-${Date.now()}`;
        let wroteTmp = false;
        try {
          const rawMeta = await fs.readFile(metaPath, 'utf8');
          const parsedMeta = JSON.parse(rawMeta) as ShardedCatalogMeta;
          if (
            parsedMeta &&
            parsedMeta.format === 'sharded-v1' &&
            this.catalogGeneration === gen
          ) {
            parsedMeta.prefabSummaries = summaries;
            const serialized = JSON.stringify(parsedMeta);
            await fs.writeFile(tmpPath, serialized, 'utf8');
            wroteTmp = true;
            try {
              await fs.rename(tmpPath, metaPath);
              wroteTmp = false;
            } catch {
              // Windows fallback if destination is briefly locked by AV/scanner
              await fs.writeFile(metaPath, serialized, 'utf8');
            }
          }
        } catch {
          // Non-fatal metadata backfill write error
        } finally {
          if (wroteTmp) {
            await fs.rm(tmpPath, { force: true }).catch(() => undefined);
          }
        }
      })();

      return summaries;
    })();

    this.prefabSummariesBackfillInFlight = task;
    try {
      return await task;
    } finally {
      if (this.prefabSummariesBackfillInFlight === task) {
        this.prefabSummariesBackfillInFlight = null;
      }
    }
  }

  async ensureAllPrefabsLoaded(): Promise<UnitySyncCatalog | null> {
    const catalog = this.activeCatalog;
    if (!catalog) return null;
    if (this.prefabsLoadedInMemory) return catalog;
    if (!this.activeCatalogDir || this.lazyPrefabFiles.size === 0) {
      this.prefabsLoadedInMemory = true;
      return catalog;
    }
    if (this.allPrefabsLoadInFlight) {
      return this.allPrefabsLoadInFlight;
    }

    const gen = this.catalogGeneration;
    const dir = this.activeCatalogDir;
    const entries = Array.from(this.lazyPrefabFiles.entries());
    const prefabsDir = path.join(dir, 'prefabs');

    const task = (async (): Promise<UnitySyncCatalog | null> => {
      const loadedPrefabs: PrefabAsset[] = [];
      const summaries: UnityPrefabSummary[] = [];
      await runWithConcurrency(entries, 8, async ([prefabId, fileName]) => {
        if (this.catalogGeneration !== gen) return;
        const cached = this.lazyPrefabCache.get(prefabId);
        if (cached) {
          loadedPrefabs.push(cached);
          const h = this.prefabHashCache.get(cached.id) ?? hashPrefabContent(cached);
          this.prefabHashCache.set(cached.id, h);
          this.persistedPrefabHashes.set(`${dir}:${prefabId}`, h);
          summaries.push(this.buildPrefabSummary(cached, h));
          return;
        }
        const safeName = path.basename(fileName);
        try {
          const rawPrefab = await fs.readFile(
            path.join(prefabsDir, safeName),
            'utf8'
          );
          if (this.catalogGeneration !== gen) return;
          const parsed = JSON.parse(rawPrefab) as PrefabAsset;
          if (parsed && parsed.id) {
            loadedPrefabs.push(parsed);
            const h =
              this.prefabHashCache.get(parsed.id) ?? hashPrefabContent(parsed);
            this.prefabHashCache.set(parsed.id, h);
            this.persistedPrefabHashes.set(`${dir}:${prefabId}`, h);
            summaries.push(this.buildPrefabSummary(parsed, h));
          }
        } catch {
          // Skip missing/corrupt shard
        }
        await yieldToEventLoop();
      });

      if (this.catalogGeneration !== gen || this.activeCatalog !== catalog) {
        return this.activeCatalog;
      }

      loadedPrefabs.sort((a, b) => a.name.localeCompare(b.name));
      summaries.sort((a, b) => a.name.localeCompare(b.name));
      catalog.prefabs = loadedPrefabs;
      this.lazyPrefabSummaries = summaries;
      this.prefabsLoadedInMemory = true;
      return catalog;
    })();

    this.allPrefabsLoadInFlight = task;
    try {
      return await task;
    } finally {
      if (this.allPrefabsLoadInFlight === task) {
        this.allPrefabsLoadInFlight = null;
      }
    }
  }

  async getActiveCatalogAsync(): Promise<UnitySyncCatalog | null> {
    return this.ensureAllPrefabsLoaded();
  }

  getCatalogSummary(): UnitySyncCatalogSummary | null {
    const catalog = this.activeCatalog;
    if (!catalog) return null;
    const prefabs: UnityPrefabSummary[] =
      !this.prefabsLoadedInMemory && this.lazyPrefabSummaries
        ? this.lazyPrefabSummaries
        : catalog.prefabs.map((p) => this.buildPrefabSummary(p));
    return {
      projectPath: catalog.projectPath,
      syncedAt: catalog.syncedAt,
      source: catalog.source,
      sprites: catalog.sprites,
      fonts: catalog.fonts,
      spriteAtlases: catalog.spriteAtlases ?? [],
      ...(catalog.tmpStyles ? { tmpStyles: catalog.tmpStyles } : {}),
      prefabs,
      warnings: catalog.warnings,
      lastSyncStats: catalog.lastSyncStats,
    };
  }

  async getCatalogSummaryAsync(): Promise<UnitySyncCatalogSummary | null> {
    const catalog = this.activeCatalog;
    if (!catalog) return null;
    if (!this.prefabsLoadedInMemory && !this.lazyPrefabSummaries) {
      await this.backfillPrefabSummariesFromDisk();
    }
    return this.getCatalogSummary();
  }

  private formatPrefabMode(
    found: PrefabAsset,
    mode: 'full' | 'preview'
  ): PrefabAsset {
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

  getPrefabById(
    id: string,
    mode: 'full' | 'preview' = 'full'
  ): PrefabAsset | null {
    const catalog = this.activeCatalog;
    if (!catalog) return null;
    const found =
      catalog.prefabs.find((p) => p.id === id || p.unityPrefabGuid === id) ??
      this.lazyPrefabCache.get(id) ??
      Array.from(this.lazyPrefabCache.values()).find(
        (p) => p.unityPrefabGuid === id
      );
    if (!found) return null;
    return this.formatPrefabMode(found, mode);
  }

  async getPrefabByIdAsync(
    id: string,
    mode: 'full' | 'preview' = 'full'
  ): Promise<PrefabAsset | null> {
    const inMem = this.getPrefabById(id, mode);
    if (inMem) return inMem;

    const catalog = this.activeCatalog;
    if (!catalog || this.prefabsLoadedInMemory || !this.activeCatalogDir) {
      return null;
    }

    let fileName =
      this.lazyPrefabFiles.get(id) ??
      this.lazyPrefabFiles.get(`unity_prefab_${id}`);

    if (!fileName && this.lazyPrefabSummaries) {
      const summary = this.lazyPrefabSummaries.find(
        (s) => s.id === id || s.unityPrefabGuid === id
      );
      if (summary) {
        fileName = this.lazyPrefabFiles.get(summary.id);
      }
    }

    if (!fileName && !this.lazyPrefabSummaries) {
      const summaries = await this.backfillPrefabSummariesFromDisk();
      const summary = summaries.find(
        (s) => s.id === id || s.unityPrefabGuid === id
      );
      if (summary) {
        fileName = this.lazyPrefabFiles.get(summary.id);
      }
    }

    if (!fileName) return null;

    const gen = this.catalogGeneration;
    const dir = this.activeCatalogDir;
    const safeName = path.basename(fileName);
    try {
      const rawPrefab = await fs.readFile(
        path.join(dir, 'prefabs', safeName),
        'utf8'
      );
      const parsed = JSON.parse(rawPrefab) as PrefabAsset;
      if (!parsed || !parsed.id) return null;
      if (this.catalogGeneration === gen) {
        this.cacheLazyPrefab(parsed);
        if (!this.prefabHashCache.has(parsed.id)) {
          const h = hashPrefabContent(parsed);
          this.prefabHashCache.set(parsed.id, h);
          this.persistedPrefabHashes.set(`${dir}:${parsed.id}`, h);
        }
      }
      return this.formatPrefabMode(parsed, mode);
    } catch {
      return null;
    }
  }

  /**
   * Populates missing `spriteRect` on Multi-Sprite entries (`unitySpriteName` set)
   * when loading legacy cached catalogs.
   */
  private async hydrateMissingSpriteRects(
    catalog: UnitySyncCatalog
  ): Promise<void> {
    if (!catalog.projectPath) return;
    const rootRes = resolveLocalPlatformPath(catalog.projectPath);
    if (!rootRes.ok) return;
    const root = rootRes.resolved;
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
      const absImg = path.resolve(
        root,
        normalizeRelativeAssetPath(sp.unityAssetPath)
      );
      if (!isPathWithinRoot(absImg, root)) continue;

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
            const topY =
              Math.round(Math.max(0, entry.texH - (ry + rh)) * 1000) / 1000;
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
          subs = dims
            ? parseMultiSpriteSheetMeta(metaText, dims.width, dims.height)
            : [];
        } catch {
          subs = [];
        }
        metaCache.set(absImg, subs);
      }
      if (!subs || subs.length === 0) continue;

      const hashIdx = sp.unitySpriteName.lastIndexOf('#');
      const baseName =
        hashIdx > 0 ? sp.unitySpriteName.slice(0, hashIdx) : sp.unitySpriteName;
      const internalId =
        hashIdx > 0 ? sp.unitySpriteName.slice(hashIdx + 1) : null;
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
}
