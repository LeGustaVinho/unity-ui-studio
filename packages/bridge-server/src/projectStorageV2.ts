import crypto from 'node:crypto';
import {
  collectProjectUsedReferences,
  compactAlternativePayload,
  compactFontAsset,
  compactPrefabPayload,
  compactScreenPayload,
  compactSpriteAsset,
  type CompactObject,
  type FontAsset,
  hydrateAlternativePayload,
  hydrateFontAsset,
  hydratePrefabPayload,
  hydrateScreenPayload,
  hydrateSpriteAsset,
  type PrefabAsset,
  type ScreenAlternative,
  type ScreenDocument,
  type SpriteAsset,
  type SpriteAtlasAsset,
  STORAGE_V2_CODEC_VERSION,
  stringifyGitFriendlyJson,
  type TmpTextStyleDefinition,
  type UIStudioProject,
  type UnityPreservedComponentData,
  type UnityPreservedEventData,
  type UnityPreservedNodeData,
  type UnitySupportedComponentExtra,
} from '@unity-ui-studio/schema';

/**
 * Hard per-file target ceiling (2 MiB) for every JSON file written under `sharded-v2`,
 * keeping every file well below GitHub's 50 MB warning and 100 MB hard limit.
 */
export const DEFAULT_MAX_SHARD_BYTES = 2 * 1024 * 1024;

/**
 * Minimum byte length for extracting `serializedJson` strings into the deduplicated
 * `preserved/` pool (avoids indirection overhead for tiny strings).
 */
const MIN_DEDUP_JSON_BYTES = 128;

export type ProjectStorageFormat = 'sharded-v2' | 'sharded-v1' | 'monolithic';

export interface ShardedV2AssetsFiles {
  meta?: string;
  sprites: string[];
  fonts: string[];
  atlases: string[];
}

export interface ShardedV2ProjectManifest {
  storageFormat: 'sharded-v2';
  codecVersion: typeof STORAGE_V2_CODEC_VERSION;
  schemaVersion: UIStudioProject['schemaVersion'];
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  canvasConfig: UIStudioProject['canvasConfig'];
  devicePresets: UIStudioProject['devicePresets'];
  activeDevicePresetId: string;
  unityLink?: UIStudioProject['unityLink'];
  features: UIStudioProject['features'];
  featureOrder: string[];
  transitions: UIStudioProject['transitions'];
  assetsFiles: ShardedV2AssetsFiles;
  screenFiles: Record<string, string>;
  screenAlternativeFiles?: Record<string, Record<string, string>>;
  templateFiles: Record<string, string>;
  preservedIndexFile?: string;
}

export interface ProjectMigrationFileMetric {
  relPath: string;
  bytes: number;
}

export interface ProjectMigrationReport {
  projectId: string;
  projectName: string;
  projectDir: string;
  from: 'monolithic' | 'sharded-v1';
  to: 'sharded-v2';
  bytesBefore: number;
  bytesAfter: number;
  savedBytes: number;
  savedPercent: number;
  largestFileBefore: ProjectMigrationFileMetric | null;
  largestFileAfter: ProjectMigrationFileMetric | null;
  prunedUnreferencedUnityAssets: {
    sprites: number;
    fonts: number;
    atlases: number;
    prefabs: number;
  };
  preservedBlobsDeduplicated: number;
  filesRemoved: number;
  filesWritten: number;
  dryRun?: boolean;
}

export interface PreservedPoolIndex {
  format: 'preserved-pool-v1';
  chunks: string[];
}

export interface AssetsMetaPayload {
  tmpStyles?: Record<string, TmpTextStyleDefinition>;
  favorites?: string[];
}

export interface ChunkedContainerHeader extends CompactObject {
  nodes?: Record<string, CompactObject>;
  nodeChunkFiles?: string[];
}

// ---------------------------------------------------------------------------
// Canonical Hashing & 2-Level Content-Addressed Preserved Data Pool
// ---------------------------------------------------------------------------

function shortHash24(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 24);
}

function canonicalizeForHash(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(canonicalizeForHash);
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort((a, b) =>
    a.localeCompare(b)
  )) {
    const v = (value as Record<string, unknown>)[key];
    if (v !== undefined) {
      out[key] = canonicalizeForHash(v);
    }
  }
  return out;
}

function cloneJson<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

/**
 * Two-level content-addressed deduplication pool for opaque Unity round-trip payloads:
 * - Level 1 (`pj_<24hex>`): deduplicates repeated `EditorJsonUtility.ToJson` strings (>= 128 B).
 * - Level 2 (`pn_<24hex>`): deduplicates identical `UnityPreservedNodeData` structures (e.g. across Screen Alternatives).
 *
 * Restoration is 100% character-for-character lossless.
 */
export class PreservedDataPool {
  readonly blobs = new Map<string, unknown>();
  totalNodeRefsEncoded = 0;
  totalJsonRefsEncoded = 0;

  constructor(initialEntries?: Iterable<[string, unknown]>) {
    if (initialEntries) {
      for (const [k, v] of initialEntries) {
        this.blobs.set(k, v);
      }
    }
  }

  get size(): number {
    return this.blobs.size;
  }

  get deduplicatedReferences(): number {
    const totalRefs = this.totalNodeRefsEncoded + this.totalJsonRefsEncoded;
    return Math.max(0, totalRefs - this.blobs.size);
  }

  private internJsonString(raw: string): { serializedJson?: string; $serializedJsonRef?: string } {
    if (Buffer.byteLength(raw, 'utf8') < MIN_DEDUP_JSON_BYTES) {
      return { serializedJson: raw };
    }
    const key = `pj_${shortHash24(raw)}`;
    if (!this.blobs.has(key)) {
      this.blobs.set(key, raw);
    }
    this.totalJsonRefsEncoded += 1;
    return { $serializedJsonRef: key };
  }

  private resolveJsonString(entry: Record<string, unknown>): string | undefined {
    if (typeof entry.$serializedJsonRef === 'string') {
      const resolved = this.blobs.get(entry.$serializedJsonRef);
      if (typeof resolved === 'string') return resolved;
    }
    if (typeof entry.serializedJson === 'string') {
      return entry.serializedJson;
    }
    return undefined;
  }

  encodeNodeData(data: UnityPreservedNodeData): string {
    const normalized: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(data)) {
      if (v === undefined) continue;
      if (k === 'supportedComponentExtras' && v && typeof v === 'object') {
        const nextExtras: Record<string, unknown> = {};
        for (const [compType, extra] of Object.entries(
          v as Record<string, UnitySupportedComponentExtra>
        ).sort(([a], [b]) => a.localeCompare(b))) {
          const item: Record<string, unknown> = { ...extra };
          if (typeof extra.serializedJson === 'string') {
            delete item.serializedJson;
            Object.assign(item, this.internJsonString(extra.serializedJson));
          }
          nextExtras[compType] = item;
        }
        normalized[k] = nextExtras;
      } else if (k === 'customComponents' && Array.isArray(v)) {
        normalized[k] = (v as UnityPreservedComponentData[]).map((cc) => {
          const item: Record<string, unknown> = { ...cc };
          if (typeof cc.serializedJson === 'string') {
            delete item.serializedJson;
            Object.assign(item, this.internJsonString(cc.serializedJson));
          }
          return item;
        });
      } else if (k === 'unityEvents' && Array.isArray(v)) {
        normalized[k] = (v as UnityPreservedEventData[]).map((ev) => {
          const item: Record<string, unknown> = { ...ev };
          if (typeof ev.serializedJson === 'string') {
            delete item.serializedJson;
            Object.assign(item, this.internJsonString(ev.serializedJson));
          }
          return item;
        });
      } else {
        // canonicalizeForHash below already deep-clones plain objects/arrays
        normalized[k] = v;
      }
    }

    const canonical = canonicalizeForHash(normalized);
    const key = `pn_${shortHash24(JSON.stringify(canonical))}`;
    if (!this.blobs.has(key)) {
      this.blobs.set(key, canonical);
    }
    this.totalNodeRefsEncoded += 1;
    return key;
  }

  resolveNodeData(ref: string): UnityPreservedNodeData | undefined {
    const raw = this.blobs.get(ref);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return undefined;
    }
    const record = raw as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(record)) {
      if (v === undefined) continue;
      if (k === 'supportedComponentExtras' && v && typeof v === 'object') {
        const nextExtras: Record<string, UnitySupportedComponentExtra> = {};
        for (const [compType, rawExtra] of Object.entries(
          v as Record<string, Record<string, unknown>>
        )) {
          const restored: Record<string, unknown> = cloneJson(rawExtra);
          const json = this.resolveJsonString(rawExtra);
          delete restored.$serializedJsonRef;
          if (json !== undefined) {
            restored.serializedJson = json;
          }
          nextExtras[compType] = restored as UnitySupportedComponentExtra;
        }
        out[k] = nextExtras;
      } else if (k === 'customComponents' && Array.isArray(v)) {
        out[k] = (v as Record<string, unknown>[]).map((rawCc) => {
          const restored: Record<string, unknown> = cloneJson(rawCc);
          const json = this.resolveJsonString(rawCc) ?? '';
          delete restored.$serializedJsonRef;
          restored.serializedJson = json;
          return restored as unknown as UnityPreservedComponentData;
        });
      } else if (k === 'unityEvents' && Array.isArray(v)) {
        out[k] = (v as Record<string, unknown>[]).map((rawEv) => {
          const restored: Record<string, unknown> = cloneJson(rawEv);
          const json = this.resolveJsonString(rawEv) ?? '';
          delete restored.$serializedJsonRef;
          restored.serializedJson = json;
          return restored as unknown as UnityPreservedEventData;
        });
      } else {
        out[k] = cloneJson(v);
      }
    }
    return out as UnityPreservedNodeData;
  }

  /**
   * Serializes all pool entries into sorted, compact 1-entry-per-line JSON chunk files,
   * each capped at `maxShardBytes`.
   */
  serializeToFiles(maxShardBytes: number): Map<string, string> {
    const files = new Map<string, string>();
    if (this.blobs.size === 0) return files;

    const sortedKeys = Array.from(this.blobs.keys()).sort((a, b) =>
      a.localeCompare(b)
    );
    const chunkNames: string[] = [];
    let currentLines: string[] = [];
    let currentBytes = 4; // "{\n}\n"

    const flushChunk = () => {
      if (currentLines.length === 0) return;
      const chunkIndex = chunkNames.length + 1;
      const fileName = `blobs.part-${String(chunkIndex).padStart(3, '0')}.json`;
      chunkNames.push(fileName);
      files.set(
        `preserved/${fileName}`,
        `{\n${currentLines.join(',\n')}\n}\n`
      );
      currentLines = [];
      currentBytes = 4;
    };

    for (const key of sortedKeys) {
      const line = `  ${JSON.stringify(key)}: ${JSON.stringify(this.blobs.get(key))}`;
      const lineBytes = Buffer.byteLength(line, 'utf8') + 2; // ",\n"
      if (currentLines.length > 0 && currentBytes + lineBytes - 1 > maxShardBytes) {
        flushChunk();
      }
      currentLines.push(line);
      currentBytes += lineBytes;
    }
    flushChunk();

    const index: PreservedPoolIndex = {
      format: 'preserved-pool-v1',
      chunks: chunkNames,
    };
    files.set('preserved/index.json', stringifyGitFriendlyJson(index));
    return files;
  }
}

// ---------------------------------------------------------------------------
// Deterministic Byte-Budget Chunker (guarantees <= maxShardBytes per file)
// ---------------------------------------------------------------------------

/**
 * Splits a sorted record into 1 or more deterministic JSON files, each strictly
 * respecting `maxShardBytes` (unless a single entry alone exceeds the budget,
 * in which case that entry is isolated in its own chunk).
 */
interface FormattedRecordEntry {
  key: string;
  line: string;
  bytes: number;
  lineCount: number;
}

function formatRecordEntries<T>(
  record: Record<string, T>,
  formatEntry: (value: T) => unknown,
  compactLines: boolean
): FormattedRecordEntry[] {
  const keys = Object.keys(record).sort((a, b) => a.localeCompare(b));
  const out: FormattedRecordEntry[] = new Array(keys.length);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const formatted = formatEntry(record[k]);
    let line: string;
    let lineCount = 1;
    if (compactLines) {
      line = `  ${JSON.stringify(k)}: ${JSON.stringify(formatted)}`;
    } else {
      const valText = stringifyGitFriendlyJson(formatted).trimEnd();
      if (valText.includes('\n')) {
        const indentedVal = valText.replace(/\n/g, '\n  ');
        line = `  ${JSON.stringify(k)}: ${indentedVal}`;
        let nl = 0;
        for (let idx = 0; idx < valText.length; idx++) {
          if (valText.charCodeAt(idx) === 10) nl++;
        }
        lineCount = nl + 1;
      } else {
        line = `  ${JSON.stringify(k)}: ${valText}`;
      }
    }
    const bytes = Buffer.byteLength(line, 'utf8') + 2; // ",\n"
    out[i] = { key: k, line, bytes, lineCount };
  }
  return out;
}

function packFormattedEntriesIntoChunks(
  entries: FormattedRecordEntry[],
  baseRelPathWithoutExt: string,
  maxShardBytes: number,
  allowSingleFile: boolean
): { files: Map<string, string>; relPaths: string[] } {
  const files = new Map<string, string>();
  const relPaths: string[] = [];
  if (entries.length === 0) {
    return { files, relPaths };
  }

  if (allowSingleFile) {
    let totalBytes = 4; // "{\n}\n"
    for (let i = 0; i < entries.length; i++) {
      totalBytes += entries[i].bytes;
    }
    // Last entry has no trailing comma (-1 byte)
    if (totalBytes - 1 <= maxShardBytes) {
      const singleRel = `${baseRelPathWithoutExt}.json`;
      const lines = entries.map((e) => e.line);
      files.set(singleRel, `{\n${lines.join(',\n')}\n}\n`);
      relPaths.push(singleRel);
      return { files, relPaths };
    }
  }

  let partNum = 1;
  let bucketLines: string[] = [];
  let bucketBytes = 4;

  const flushBucket = () => {
    if (bucketLines.length === 0) return;
    const rel = `${baseRelPathWithoutExt}.part-${String(partNum).padStart(3, '0')}.json`;
    partNum += 1;
    files.set(rel, `{\n${bucketLines.join(',\n')}\n}\n`);
    relPaths.push(rel);
    bucketLines = [];
    bucketBytes = 4;
  };

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (bucketLines.length > 0 && bucketBytes + entry.bytes - 1 > maxShardBytes) {
      flushBucket();
    }
    bucketLines.push(entry.line);
    bucketBytes += entry.bytes;
  }
  flushBucket();

  return { files, relPaths };
}

export function serializeRecordIntoChunks<T>(
  record: Record<string, T>,
  baseRelPathWithoutExt: string,
  maxShardBytes: number,
  formatEntry: (value: T) => unknown = (v) => v,
  compactLines = false
): { files: Map<string, string>; relPaths: string[] } {
  const entries = formatRecordEntries(record, formatEntry, compactLines);
  return packFormattedEntriesIntoChunks(
    entries,
    baseRelPathWithoutExt,
    maxShardBytes,
    true
  );
}

/**
 * Serializes a node-bearing container (Screen, Alternative, or Template) into
 * either a single JSON file (`<= maxShardBytes`) or a lightweight header file +
 * sorted `.nodes.part-NNN.json` chunks (`<= maxShardBytes` each).
 * Formats each node strictly once (eliminates multi-MB double/triple stringification).
 */
export function serializeNodeContainer(
  header: CompactObject,
  nodes: Record<string, CompactObject>,
  headerRelPath: string,
  maxShardBytes: number
): Map<string, string> {
  const files = new Map<string, string>();
  const nodeKeys = Object.keys(nodes);
  if (nodeKeys.length === 0) {
    const combined: ChunkedContainerHeader =
      'overrides' in header ? { ...header } : { ...header, nodes };
    files.set(headerRelPath, stringifyGitFriendlyJson(combined));
    return files;
  }

  const entries = formatRecordEntries(nodes, (v) => v, false);
  const headerText = stringifyGitFriendlyJson(header);
  const headerBytes = Buffer.byteLength(headerText, 'utf8');

  let nestedNodesBytes = 18; // ',\n  "nodes": {\n  }\n'
  for (let i = 0; i < entries.length; i++) {
    // Nested inside "nodes": each line of the entry gets 2 extra spaces
    nestedNodesBytes += entries[i].bytes + entries[i].lineCount * 2;
  }

  if (headerBytes + nestedNodesBytes - 1 <= maxShardBytes) {
    if (
      !('nodes' in header) &&
      headerText.startsWith('{\n') &&
      headerText.endsWith('\n}\n')
    ) {
      const nestedLines = entries.map(
        (e) => `  ${e.line.replace(/\n/g, '\n  ')}`
      );
      const singleText = `${headerText.slice(0, -3)},\n  "nodes": {\n${nestedLines.join(',\n')}\n  }\n}\n`;
      if (Buffer.byteLength(singleText, 'utf8') <= maxShardBytes) {
        files.set(headerRelPath, singleText);
        return files;
      }
    } else {
      const combined: ChunkedContainerHeader = { ...header, nodes };
      const singleText = stringifyGitFriendlyJson(combined);
      if (Buffer.byteLength(singleText, 'utf8') <= maxShardBytes) {
        files.set(headerRelPath, singleText);
        return files;
      }
    }
  }

  // Split pre-formatted node entries directly into deterministic <= maxShardBytes chunks
  const stem = headerRelPath.replace(/\.json$/i, '');
  const { files: nodeFiles, relPaths } = packFormattedEntriesIntoChunks(
    entries,
    `${stem}.nodes`,
    maxShardBytes,
    true
  );
  for (const [p, content] of nodeFiles.entries()) {
    files.set(p, content);
  }
  const chunkedHeader: ChunkedContainerHeader = {
    ...header,
    nodeChunkFiles: relPaths,
  };
  files.set(headerRelPath, stringifyGitFriendlyJson(chunkedHeader));
  return files;
}

// ---------------------------------------------------------------------------
// Persistable Asset & Prefab Selection (prunes unreferenced unity-sync entries)
// ---------------------------------------------------------------------------

export interface PersistableProjectSubset {
  sprites: Record<string, SpriteAsset>;
  fonts: Record<string, FontAsset>;
  spriteAtlases: Record<string, SpriteAtlasAsset>;
  prefabs: Record<string, PrefabAsset>;
  tmpStyles?: Record<string, TmpTextStyleDefinition>;
  favorites?: string[];
  prunedCounts: {
    sprites: number;
    fonts: number;
    atlases: number;
    prefabs: number;
  };
}

/**
 * Selects only assets and templates that belong in Git-tracked project files:
 * - All `source === 'local'` sprites, fonts, atlases, and templates.
 * - All `source === 'unity-sync'` sprites, fonts, atlases, and templates
 *   transitively referenced by any screen, popup, alternative, template, or favorite.
 * - All project-level `tmpStyles` and `favorites`.
 */
export function selectPersistableProjectSubset(
  project: UIStudioProject
): PersistableProjectSubset {
  const refs = collectProjectUsedReferences(project);

  const sprites: Record<string, SpriteAsset> = {};
  let prunedSprites = 0;
  for (const [id, sp] of Object.entries(project.assets?.sprites ?? {})) {
    if (sp.source === 'local' || refs.spriteIds.has(id)) {
      sprites[id] = sp;
    } else {
      prunedSprites += 1;
    }
  }

  const fonts: Record<string, FontAsset> = {};
  let prunedFonts = 0;
  for (const [id, fn] of Object.entries(project.assets?.fonts ?? {})) {
    if (fn.source === 'local' || refs.fontIds.has(id)) {
      fonts[id] = fn;
    } else {
      prunedFonts += 1;
    }
  }

  const spriteAtlases: Record<string, SpriteAtlasAsset> = {};
  let prunedAtlases = 0;
  for (const [id, atlas] of Object.entries(project.assets?.spriteAtlases ?? {})) {
    const keptMemberIds = (atlas.spriteIds ?? []).filter((sid) =>
      Boolean(sprites[sid])
    );
    if (
      atlas.source === 'local' ||
      refs.atlasIds.has(id) ||
      keptMemberIds.length > 0
    ) {
      spriteAtlases[id] = {
        ...atlas,
        spriteIds: atlas.source === 'local' ? atlas.spriteIds : keptMemberIds,
      };
    } else {
      prunedAtlases += 1;
    }
  }

  const prefabs: Record<string, PrefabAsset> = {};
  let prunedPrefabs = 0;
  for (const [id, pf] of Object.entries(project.prefabs ?? {})) {
    if (pf.source === 'local' || refs.prefabIds.has(id)) {
      prefabs[id] = pf;
    } else {
      prunedPrefabs += 1;
    }
  }

  const tmpStyles =
    project.assets?.tmpStyles && Object.keys(project.assets.tmpStyles).length > 0
      ? project.assets.tmpStyles
      : undefined;
  const favorites =
    project.assets?.favorites && project.assets.favorites.length > 0
      ? project.assets.favorites
      : undefined;

  return {
    sprites,
    fonts,
    spriteAtlases,
    prefabs,
    tmpStyles,
    favorites,
    prunedCounts: {
      sprites: prunedSprites,
      fonts: prunedFonts,
      atlases: prunedAtlases,
      prefabs: prunedPrefabs,
    },
  };
}

// ---------------------------------------------------------------------------
// Complete Sharded-v2 Project Serialization Planner (pure in-memory, supports dry-run)
// ---------------------------------------------------------------------------

export interface PlannedShardedV2Write {
  manifest: ShardedV2ProjectManifest;
  /** Map of relative POSIX path (from projectDir) -> UTF-8 JSON file content */
  files: Map<string, string>;
  prunedCounts: PersistableProjectSubset['prunedCounts'];
  preservedBlobsDeduplicated: number;
  totalBytes: number;
  largestFile: ProjectMigrationFileMetric | null;
}

export interface ShardedV2PathBuilders {
  computeScreenRelPath: (
    screen: ScreenDocument,
    features: UIStudioProject['features']
  ) => string;
  computeAlternativeRelPath: (
    screen: ScreenDocument,
    alt: ScreenAlternative,
    features: UIStudioProject['features']
  ) => string;
  computeTemplateRelPath: (prefab: PrefabAsset) => string;
}

function sortRecordKeys<T>(rec: Record<string, T>): Record<string, T> {
  const out: Record<string, T> = {};
  for (const key of Object.keys(rec).sort((a, b) => a.localeCompare(b))) {
    out[key] = rec[key];
  }
  return out;
}

export function planShardedV2Write(
  project: UIStudioProject,
  pathBuilders: ShardedV2PathBuilders,
  maxShardBytes: number = DEFAULT_MAX_SHARD_BYTES
): PlannedShardedV2Write {
  const subset = selectPersistableProjectSubset(project);
  const pool = new PreservedDataPool();
  const files = new Map<string, string>();
  const hooks = {
    encodePreservedData: (data: UnityPreservedNodeData) =>
      pool.encodeNodeData(data),
  };

  // 1. Screens & sharded alternatives
  const screenFiles: Record<string, string> = {};
  const screenAlternativeFiles: Record<string, Record<string, string>> = {};

  for (const screenId of Object.keys(project.screens ?? {}).sort((a, b) =>
    a.localeCompare(b)
  )) {
    const screen = project.screens[screenId];
    const screenRelPath = pathBuilders.computeScreenRelPath(
      screen,
      project.features ?? {}
    );
    screenFiles[screenId] = screenRelPath;

    const { header, nodes } = compactScreenPayload(screen, hooks);
    const screenFileMap = serializeNodeContainer(
      header,
      nodes,
      screenRelPath,
      maxShardBytes
    );
    for (const [rel, content] of screenFileMap.entries()) {
      files.set(rel, content);
    }

    if (screen.alternatives && Object.keys(screen.alternatives).length > 0) {
      const altRelMap: Record<string, string> = {};
      for (const altId of Object.keys(screen.alternatives).sort((a, b) =>
        a.localeCompare(b)
      )) {
        const alt = screen.alternatives[altId];
        const altRelPath = pathBuilders.computeAlternativeRelPath(
          screen,
          alt,
          project.features ?? {}
        );
        altRelMap[altId] = altRelPath;
        const compactAlt = compactAlternativePayload(alt, hooks);
        const altFileMap = serializeNodeContainer(
          compactAlt.header,
          compactAlt.nodes,
          altRelPath,
          maxShardBytes
        );
        for (const [rel, content] of altFileMap.entries()) {
          files.set(rel, content);
        }
      }
      screenAlternativeFiles[screenId] = sortRecordKeys(altRelMap);
    }
  }

  // 2. Templates (local + referenced/favorited unity-sync)
  const templateFiles: Record<string, string> = {};
  for (const prefabId of Object.keys(subset.prefabs).sort((a, b) =>
    a.localeCompare(b)
  )) {
    const prefab = subset.prefabs[prefabId];
    const tplRelPath = pathBuilders.computeTemplateRelPath(prefab);
    templateFiles[prefabId] = tplRelPath;
    const { header, nodes } = compactPrefabPayload(prefab, hooks);
    const tplFileMap = serializeNodeContainer(
      header,
      nodes,
      tplRelPath,
      maxShardBytes
    );
    for (const [rel, content] of tplFileMap.entries()) {
      files.set(rel, content);
    }
  }

  // 3. Assets (split by kind, sparse, chunked <= maxShardBytes)
  const spriteChunks = serializeRecordIntoChunks(
    subset.sprites,
    'assets/sprites',
    maxShardBytes,
    (sp) => compactSpriteAsset(sp),
    false
  );
  for (const [rel, content] of spriteChunks.files.entries()) {
    files.set(rel, content);
  }

  const fontChunks = serializeRecordIntoChunks(
    subset.fonts,
    'assets/fonts',
    maxShardBytes,
    (fn) => compactFontAsset(fn),
    false
  );
  for (const [rel, content] of fontChunks.files.entries()) {
    files.set(rel, content);
  }

  const atlasChunks = serializeRecordIntoChunks(
    subset.spriteAtlases,
    'assets/atlases',
    maxShardBytes,
    (at) => at,
    false
  );
  for (const [rel, content] of atlasChunks.files.entries()) {
    files.set(rel, content);
  }

  let assetsMetaRel: string | undefined;
  if (subset.tmpStyles || subset.favorites) {
    assetsMetaRel = 'assets/meta.json';
    const metaPayload: AssetsMetaPayload = {
      ...(subset.tmpStyles ? { tmpStyles: subset.tmpStyles } : {}),
      ...(subset.favorites ? { favorites: subset.favorites } : {}),
    };
    files.set(assetsMetaRel, stringifyGitFriendlyJson(metaPayload));
  }

  // 4. Content-addressed deduplicated Unity preserved data pool
  let preservedIndexFile: string | undefined;
  if (pool.size > 0) {
    const poolFiles = pool.serializeToFiles(maxShardBytes);
    for (const [rel, content] of poolFiles.entries()) {
      files.set(rel, content);
    }
    preservedIndexFile = 'preserved/index.json';
  }

  // 5. Lightweight sharded-v2 manifest
  const manifest: ShardedV2ProjectManifest = {
    storageFormat: 'sharded-v2',
    codecVersion: STORAGE_V2_CODEC_VERSION,
    schemaVersion: project.schemaVersion,
    id: project.id,
    name: project.name,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    canvasConfig: project.canvasConfig,
    devicePresets: project.devicePresets,
    activeDevicePresetId: project.activeDevicePresetId,
    ...(project.unityLink ? { unityLink: project.unityLink } : {}),
    features: project.features,
    featureOrder: project.featureOrder,
    transitions: project.transitions,
    assetsFiles: {
      ...(assetsMetaRel ? { meta: assetsMetaRel } : {}),
      sprites: spriteChunks.relPaths,
      fonts: fontChunks.relPaths,
      atlases: atlasChunks.relPaths,
    },
    screenFiles: sortRecordKeys(screenFiles),
    ...(Object.keys(screenAlternativeFiles).length > 0
      ? { screenAlternativeFiles: sortRecordKeys(screenAlternativeFiles) }
      : {}),
    templateFiles: sortRecordKeys(templateFiles),
    ...(preservedIndexFile ? { preservedIndexFile } : {}),
  };

  files.set('project.uistudio.json', stringifyGitFriendlyJson(manifest));

  // Compute deterministic size metrics
  let totalBytes = 0;
  let largestFile: ProjectMigrationFileMetric | null = null;
  for (const [relPath, content] of files.entries()) {
    const bytes = Buffer.byteLength(content, 'utf8');
    totalBytes += bytes;
    if (!largestFile || bytes > largestFile.bytes) {
      largestFile = { relPath, bytes };
    }
  }

  return {
    manifest,
    files,
    prunedCounts: subset.prunedCounts,
    preservedBlobsDeduplicated: pool.deduplicatedReferences,
    totalBytes,
    largestFile,
  };
}

// ---------------------------------------------------------------------------
// Hydration helpers for reading sharded-v2 shards
// ---------------------------------------------------------------------------

export function hydrateSpritesFromChunks(
  rawChunks: Record<string, CompactObject>[]
): Record<string, SpriteAsset> {
  const out: Record<string, SpriteAsset> = {};
  for (const chunk of rawChunks) {
    for (const [id, raw] of Object.entries(chunk)) {
      out[id] = hydrateSpriteAsset(raw);
    }
  }
  return out;
}

export function hydrateFontsFromChunks(
  rawChunks: Record<string, CompactObject>[]
): Record<string, FontAsset> {
  const out: Record<string, FontAsset> = {};
  for (const chunk of rawChunks) {
    for (const [id, raw] of Object.entries(chunk)) {
      out[id] = hydrateFontAsset(raw);
    }
  }
  return out;
}

export function hydrateAtlasesFromChunks(
  rawChunks: Record<string, SpriteAtlasAsset>[]
): Record<string, SpriteAtlasAsset> {
  const out: Record<string, SpriteAtlasAsset> = {};
  for (const chunk of rawChunks) {
    for (const [id, raw] of Object.entries(chunk)) {
      out[id] = raw;
    }
  }
  return out;
}

export function hydrateScreenFromShardedV2(
  header: ChunkedContainerHeader,
  rawNodes: Record<string, CompactObject>,
  alternatives: Record<string, ScreenAlternative> | undefined,
  pool: PreservedDataPool
): ScreenDocument {
  return hydrateScreenPayload(header, rawNodes, alternatives, {
    resolvePreservedData: (ref) => pool.resolveNodeData(ref),
  });
}

export function hydrateAlternativeFromShardedV2(
  header: ChunkedContainerHeader,
  rawNodes: Record<string, CompactObject>,
  pool: PreservedDataPool
): ScreenAlternative {
  return hydrateAlternativePayload(header, rawNodes, {
    resolvePreservedData: (ref) => pool.resolveNodeData(ref),
  });
}

export function hydratePrefabFromShardedV2(
  header: ChunkedContainerHeader,
  rawNodes: Record<string, CompactObject>,
  pool: PreservedDataPool
): PrefabAsset {
  return hydratePrefabPayload(header, rawNodes, {
    resolvePreservedData: (ref) => pool.resolveNodeData(ref),
  });
}
