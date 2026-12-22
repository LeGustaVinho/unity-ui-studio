import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import {
  type CompactObject,
  type PrefabAsset,
  type ScreenAlternative,
  type ScreenDocument,
  type SpriteAtlasAsset,
  type UIStudioProject,
  validateProject,
} from '@unity-ui-studio/schema';
import {
  type AssetsMetaPayload,
  type ChunkedContainerHeader,
  hydrateAlternativeFromShardedV2,
  hydrateAtlasesFromChunks,
  hydrateFontsFromChunks,
  hydratePrefabFromShardedV2,
  hydrateScreenFromShardedV2,
  hydrateSpritesFromChunks,
  PreservedDataPool,
  type PreservedPoolIndex,
  type ProjectStorageFormat,
  type ShardedV2ProjectManifest,
} from './projectStorageV2.js';
import type {
  LocalProjectStore,
  ShardedProjectManifest,
} from './projectStore.js';
import {
  isPathWithinRoot,
  normalizeRelativeAssetPath,
} from './unityPathUtils.js';

const gzipAsync = promisify(zlib.gzip);
const gunzipAsync = promisify(zlib.gunzip);

export const DEFAULT_BACKUP_INTERVAL_MS = 5 * 60 * 1000;
export const DEFAULT_MAX_SNAPSHOTS_PER_PROJECT = 12;
export const BACKUP_ENVELOPE_FORMAT = 'uistudio-backup-v1' as const;
export const BACKUP_INDEX_FORMAT = 'uistudio-backup-index-v1' as const;
export const BACKUP_FILE_SUFFIX = '.uistudio-backup.gz';

export type BackupTrigger =
  | 'interval'
  | 'open-baseline'
  | 'manual'
  | 'pre-delete'
  | 'pre-restore'
  | 'shutdown';

export interface BackupSnapshotStats {
  featureCount: number;
  screenCount: number;
  prefabCount: number;
  jsonFileCount: number;
  localAssetCount: number;
  uncompressedJsonBytes: number;
}

export interface BackupLocalAssetRef {
  relPath: string;
  sha256: string;
  sizeBytes: number;
}

export interface ProjectBackupEnvelope {
  format: typeof BACKUP_ENVELOPE_FORMAT;
  snapshotId: string;
  projectId: string;
  projectName: string;
  sourceDir: string;
  storageFormat: ProjectStorageFormat;
  createdAt: string;
  projectUpdatedAt: string;
  trigger: BackupTrigger;
  contentHash: string;
  stats: BackupSnapshotStats;
  files: Record<string, string>;
  fileSha256: Record<string, string>;
  localAssets: BackupLocalAssetRef[];
}

export interface BackupSnapshotSummary {
  snapshotId: string;
  filename: string;
  projectId: string;
  projectName: string;
  sourceDir: string;
  storageFormat: ProjectStorageFormat;
  createdAt: string;
  projectUpdatedAt: string;
  trigger: BackupTrigger;
  contentHash: string;
  archiveSha256: string;
  sizeBytes: number;
  stats: BackupSnapshotStats;
  localAssetHashes: string[];
}

export interface BackupProjectIndex {
  format: typeof BACKUP_INDEX_FORMAT;
  projectId: string;
  projectName: string;
  sourceDir: string;
  updatedAt: string;
  snapshots: BackupSnapshotSummary[];
}

export interface BackedUpProjectSummary {
  projectId: string;
  projectName: string;
  sourceDir: string;
  backupDir: string;
  snapshotCount: number;
  latestSnapshotAt: string | null;
  totalSizeBytes: number;
  existsInWorkspace: boolean;
}

export interface BackupProjectStatus {
  projectId: string;
  backupsRootDir: string;
  projectBackupDir: string;
  intervalMs: number;
  maxSnapshotsPerProject: number;
  enabled: boolean;
  lastError: string | null;
  snapshots: BackupSnapshotSummary[];
}

export interface BackupsOverview {
  backupsRootDir: string;
  intervalMs: number;
  maxSnapshotsPerProject: number;
  enabled: boolean;
  projects: BackedUpProjectSummary[];
}

export type BackupSnapshotResult =
  | {
      status: 'created';
      snapshot: BackupSnapshotSummary;
      prunedCount: number;
    }
  | {
      status: 'skipped-unchanged';
      latestSnapshot: BackupSnapshotSummary | null;
    }
  | {
      status: 'skipped-corrupt';
      reason: string;
    }
  | {
      status: 'skipped-missing';
      reason: string;
    }
  | {
      status: 'skipped-busy';
    }
  | {
      status: 'error';
      error: string;
    };

export interface BackupVerificationResult {
  ok: boolean;
  snapshotId: string;
  error?: string;
  envelope?: ProjectBackupEnvelope;
}

export interface RestoreBackupResult {
  ok: true;
  projectId: string;
  projectName: string;
  snapshotId: string;
  restoredDir: string;
  restoredJsonFiles: number;
  restoredLocalAssets: number;
  preRestoreSnapshotId?: string;
}

export interface ProjectBackupManagerOptions {
  getStore: () => LocalProjectStore | null;
  getProjectsRoot: () => string | null;
  backupsRootDir?: string;
  intervalMs?: number;
  maxSnapshotsPerProject?: number;
  enabled?: boolean;
}

function sha256Text(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function sha256Buffer(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function toPosix(relPath: string): string {
  return relPath.replace(/\\/g, '/');
}

function sanitizeProjectFolderKey(projectId: string): string {
  const cleaned = projectId
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 96);
  if (cleaned && cleaned !== '.' && cleaned !== '..') {
    return cleaned;
  }
  return `proj_${sha256Text(projectId).slice(0, 16)}`;
}

function formatSnapshotTimestamp(iso: string): string {
  return iso.replace(/[:.]/g, '-');
}

function normalizeComparePath(p: string): string {
  const resolved = path.resolve(p).replace(/[\\/]+$/, '');
  return process.platform === 'win32' || process.platform === 'darwin'
    ? resolved.toLowerCase()
    : resolved;
}

/**
 * Deterministic cross-platform OS user-data directory for Unity UI Studio backups,
 * always located OUTSIDE the primary project persistence / Git repository folder.
 */
export function getDefaultBackupsRootDir(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir(),
  ignoreEnvOverride = false
): string {
  if (!ignoreEnvOverride) {
    const override = env.UISTUDIO_BACKUPS_DIR?.trim();
    if (override && path.isAbsolute(override)) {
      return path.resolve(override);
    }
  }
  if (platform === 'win32') {
    const localAppData =
      env.LOCALAPPDATA || path.win32.join(homeDir, 'AppData', 'Local');
    return path.win32.join(localAppData, 'unity-ui-studio', 'backups');
  }
  if (platform === 'darwin') {
    return path.posix.join(
      homeDir,
      'Library',
      'Application Support',
      'unity-ui-studio',
      'backups'
    );
  }
  const xdgData =
    env.XDG_DATA_HOME || path.posix.join(homeDir, '.local', 'share');
  return path.posix.join(xdgData, 'unity-ui-studio', 'backups');
}

/**
 * Returns true only when `backupDir` is strictly isolated from every persistence
 * directory (neither inside a persistence folder nor containing one).
 */
export function isBackupDirIsolatedFromPersistence(
  backupDir: string,
  persistenceDirs: Array<string | null | undefined>
): boolean {
  const resolvedBackup = path.resolve(backupDir);
  for (const raw of persistenceDirs) {
    if (!raw || !raw.trim()) continue;
    const resolvedPersist = path.resolve(raw);
    if (
      normalizeComparePath(resolvedBackup) ===
        normalizeComparePath(resolvedPersist) ||
      isPathWithinRoot(resolvedBackup, resolvedPersist) ||
      isPathWithinRoot(resolvedPersist, resolvedBackup)
    ) {
      return false;
    }
  }
  return true;
}

async function writeFileAtomic(
  targetPath: string,
  data: string | Buffer
): Promise<void> {
  const resolved = path.resolve(targetPath);
  await fs.mkdir(path.dirname(resolved), { recursive: true });
  const tmpPath = `${resolved}.${process.pid}.${Date.now()}.${crypto
    .randomBytes(4)
    .toString('hex')}.tmp`;
  try {
    if (typeof data === 'string') {
      await fs.writeFile(tmpPath, data, 'utf8');
    } else {
      await fs.writeFile(tmpPath, data);
    }
    const maxAttempts = process.platform === 'win32' ? 4 : 1;
    let lastErr: unknown;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        await fs.rename(tmpPath, resolved);
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        const code = (err as NodeJS.ErrnoException | undefined)?.code;
        if (
          attempt + 1 < maxAttempts &&
          (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES')
        ) {
          await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
          continue;
        }
        throw err;
      }
    }
    if (lastErr) throw lastErr;
  } catch (err) {
    await fs.rm(tmpPath, { force: true }).catch(() => undefined);
    throw err;
  }
}

async function pruneEmptyDirs(dir: string, keepRoot = true): Promise<void> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      await pruneEmptyDirs(path.join(dir, entry.name), false);
    }
  }
  if (!keepRoot) {
    try {
      const remaining = await fs.readdir(dir);
      if (remaining.length === 0) {
        await fs.rmdir(dir);
      }
    } catch {
      // ignore non-empty or race
    }
  }
}

async function cleanupStaleTempFiles(
  dir: string,
  maxAgeMs = 60_000
): Promise<void> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  const now = Date.now();
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.tmp')) continue;
    const full = path.join(dir, entry.name);
    try {
      const st = await fs.stat(full);
      if (now - st.mtimeMs >= maxAgeMs) {
        await fs.rm(full, { force: true }).catch(() => undefined);
      }
    } catch {
      // ignore
    }
  }
}

function detectFormat(parsed: unknown): ProjectStorageFormat {
  if (parsed && typeof parsed === 'object') {
    const fmt = (parsed as { storageFormat?: unknown }).storageFormat;
    if (fmt === 'sharded-v2') return 'sharded-v2';
    if (fmt === 'sharded-v1') return 'sharded-v1';
  }
  return 'monolithic';
}

function normalizeJsonRelPath(relPath: string): string {
  return normalizeRelativeAssetPath(relPath);
}

/**
 * Strict, zero-tolerance parser & schema validator for a project's persistence JSON files.
 * Unlike `loadShardedV2` (which gracefully skips unreadable shards when opening),
 * this function FAILS on ANY missing referenced file, malformed JSON, or schema violation
 * so corrupted project states NEVER overwrite healthy rotating backups.
 */
export function validateSnapshotFilesStrict(
  rawJsonFiles: Record<string, string>
):
  | {
      ok: true;
      project: UIStudioProject;
      storageFormat: ProjectStorageFormat;
    }
  | {
      ok: false;
      reason: string;
    } {
  const files = new Map<string, string>();
  for (const [k, v] of Object.entries(rawJsonFiles)) {
    const norm = normalizeJsonRelPath(k);
    files.set(norm, v);
  }

  const parsedCache = new Map<string, unknown>();

  const readJsonStrict = <T>(relPath: string): T => {
    const norm = normalizeJsonRelPath(relPath);
    if (parsedCache.has(norm)) {
      return parsedCache.get(norm) as T;
    }
    const raw = files.get(norm);
    if (typeof raw !== 'string') {
      throw new Error(`Missing referenced persistence file: ${norm}`);
    }
    try {
      const parsed = JSON.parse(raw) as T;
      parsedCache.set(norm, parsed);
      return parsed;
    } catch (err) {
      throw new Error(
        `Corrupted JSON in "${norm}": ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
  };

  try {
    // 1. Parse EVERY captured JSON file once (catches stray/corrupted shards & warms parsedCache)
    for (const [relPath, raw] of files.entries()) {
      try {
        parsedCache.set(relPath, JSON.parse(raw));
      } catch (err) {
        throw new Error(
          `Corrupted JSON in "${relPath}": ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      }
    }

    const parsedManifest = readJsonStrict<
      ShardedV2ProjectManifest | ShardedProjectManifest | UIStudioProject
    >('project.uistudio.json');
    const storageFormat = detectFormat(parsedManifest);

    let hydrated: UIStudioProject;

    if (storageFormat === 'monolithic') {
      hydrated = parsedManifest as UIStudioProject;
    } else if (storageFormat === 'sharded-v1') {
      const manifest = parsedManifest as ShardedProjectManifest;
      const assets = readJsonStrict<UIStudioProject['assets']>(
        manifest.assetsFile || 'assets.json'
      );
      const screens: Record<string, ScreenDocument> = {};
      for (const [screenId, rel] of Object.entries(manifest.screenFiles ?? {})) {
        screens[screenId] = readJsonStrict<ScreenDocument>(rel);
      }
      const prefabs: Record<string, PrefabAsset> = {};
      for (const [prefabId, rel] of Object.entries(
        manifest.templateFiles ?? {}
      )) {
        prefabs[prefabId] = readJsonStrict<PrefabAsset>(rel);
      }
      hydrated = {
        schemaVersion: manifest.schemaVersion,
        id: manifest.id,
        name: manifest.name,
        createdAt: manifest.createdAt,
        updatedAt: manifest.updatedAt,
        canvasConfig: manifest.canvasConfig,
        devicePresets: manifest.devicePresets,
        activeDevicePresetId: manifest.activeDevicePresetId,
        ...(manifest.unityLink ? { unityLink: manifest.unityLink } : {}),
        assets: {
          sprites: assets?.sprites ?? {},
          fonts: assets?.fonts ?? {},
          ...(assets?.spriteAtlases
            ? { spriteAtlases: assets.spriteAtlases }
            : {}),
          ...(assets?.tmpStyles ? { tmpStyles: assets.tmpStyles } : {}),
          ...(assets?.favorites ? { favorites: assets.favorites } : {}),
        },
        prefabs,
        features: manifest.features ?? {},
        featureOrder: manifest.featureOrder ?? [],
        screens,
        transitions: manifest.transitions ?? {},
      };
    } else {
      const manifest = parsedManifest as ShardedV2ProjectManifest;

      // Preserved pool
      const pool = new PreservedDataPool();
      if (manifest.preservedIndexFile) {
        const idx = readJsonStrict<PreservedPoolIndex>(
          manifest.preservedIndexFile
        );
        const indexDirRel = toPosix(path.dirname(manifest.preservedIndexFile));
        const chunks = Array.isArray(idx.chunks) ? idx.chunks : [];
        for (const chunkFile of chunks) {
          const chunkRel =
            indexDirRel && indexDirRel !== '.'
              ? `${indexDirRel}/${path.basename(chunkFile)}`
              : path.basename(chunkFile);
          const parsedChunk = readJsonStrict<Record<string, unknown>>(chunkRel);
          for (const [k, v] of Object.entries(parsedChunk)) {
            pool.blobs.set(k, v);
          }
        }
      }

      // Assets
      const af = manifest.assetsFiles ?? { sprites: [], fonts: [], atlases: [] };
      const spriteChunks = (af.sprites ?? []).map((rel) =>
        readJsonStrict<Record<string, CompactObject>>(rel)
      );
      const fontChunks = (af.fonts ?? []).map((rel) =>
        readJsonStrict<Record<string, CompactObject>>(rel)
      );
      const atlasChunks = (af.atlases ?? []).map((rel) =>
        readJsonStrict<Record<string, SpriteAtlasAsset>>(rel)
      );
      const meta = af.meta ? readJsonStrict<AssetsMetaPayload>(af.meta) : null;

      const sprites = hydrateSpritesFromChunks(spriteChunks);
      const fonts = hydrateFontsFromChunks(fontChunks);
      const spriteAtlases = hydrateAtlasesFromChunks(atlasChunks);

      const readNodesStrict = (
        header: ChunkedContainerHeader
      ): Record<string, CompactObject> => {
        if (header.nodes && typeof header.nodes === 'object') {
          return header.nodes;
        }
        const merged: Record<string, CompactObject> = {};
        const chunkFiles = Array.isArray(header.nodeChunkFiles)
          ? header.nodeChunkFiles
          : [];
        for (const chunkRel of chunkFiles) {
          const chunk = readJsonStrict<Record<string, CompactObject>>(chunkRel);
          for (const [nodeId, nodeObj] of Object.entries(chunk)) {
            merged[nodeId] = nodeObj;
          }
        }
        return merged;
      };

      const screens: Record<string, ScreenDocument> = {};
      for (const [screenId, rel] of Object.entries(manifest.screenFiles ?? {})) {
        const header = readJsonStrict<ChunkedContainerHeader>(rel);
        const rawNodes = readNodesStrict(header);
        const altRelMap = manifest.screenAlternativeFiles?.[screenId];
        let alternatives: Record<string, ScreenAlternative> | undefined;
        if (altRelMap && Object.keys(altRelMap).length > 0) {
          alternatives = {};
          for (const [altId, altRel] of Object.entries(altRelMap)) {
            const altHeader = readJsonStrict<ChunkedContainerHeader>(altRel);
            const altRawNodes = readNodesStrict(altHeader);
            alternatives[altId] = hydrateAlternativeFromShardedV2(
              altHeader,
              altRawNodes,
              pool
            );
          }
        }
        screens[screenId] = hydrateScreenFromShardedV2(
          header,
          rawNodes,
          alternatives,
          pool
        );
      }

      const prefabs: Record<string, PrefabAsset> = {};
      for (const [prefabId, rel] of Object.entries(
        manifest.templateFiles ?? {}
      )) {
        const header = readJsonStrict<ChunkedContainerHeader>(rel);
        const rawNodes = readNodesStrict(header);
        prefabs[prefabId] = hydratePrefabFromShardedV2(header, rawNodes, pool);
      }

      hydrated = {
        schemaVersion: manifest.schemaVersion,
        id: manifest.id,
        name: manifest.name,
        createdAt: manifest.createdAt,
        updatedAt: manifest.updatedAt,
        canvasConfig: manifest.canvasConfig,
        devicePresets: manifest.devicePresets,
        activeDevicePresetId: manifest.activeDevicePresetId,
        ...(manifest.unityLink ? { unityLink: manifest.unityLink } : {}),
        assets: {
          sprites,
          fonts,
          ...(Object.keys(spriteAtlases).length > 0 ? { spriteAtlases } : {}),
          ...(meta?.tmpStyles && Object.keys(meta.tmpStyles).length > 0
            ? { tmpStyles: meta.tmpStyles }
            : {}),
          ...(meta?.favorites && meta.favorites.length > 0
            ? { favorites: meta.favorites }
            : {}),
        },
        prefabs,
        features: manifest.features ?? {},
        featureOrder: manifest.featureOrder ?? [],
        screens,
        transitions: manifest.transitions ?? {},
      };
    }

    const validation = validateProject(hydrated);
    if (!validation.success) {
      const issues = validation.error.issues
        .slice(0, 3)
        .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
        .join('; ');
      return {
        ok: false,
        reason: `Project schema validation failed: ${issues}`,
      };
    }

    return { ok: true, project: hydrated, storageFormat };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}

interface TrackedProjectState {
  dirty: boolean;
  writeGeneration: number;
  baselineScheduled: boolean;
  lastBackupAt: number | null;
  lastError: string | null;
}

export class ProjectBackupManager {
  private readonly getStore: () => LocalProjectStore | null;
  private readonly getProjectsRoot: () => string | null;
  private readonly configuredBackupsRootDir?: string;
  private readonly intervalMs: number;
  private readonly maxSnapshotsPerProject: number;
  private readonly enabled: boolean;

  private readonly trackedProjects = new Map<string, TrackedProjectState>();
  private readonly inFlightByProject = new Map<string, Promise<unknown>>();
  private intervalTimer: NodeJS.Timeout | null = null;
  private tickInFlight: Promise<void> | null = null;
  private disposed = false;

  constructor(options: ProjectBackupManagerOptions) {
    this.getStore = options.getStore;
    this.getProjectsRoot = options.getProjectsRoot;
    this.configuredBackupsRootDir = options.backupsRootDir;
    this.intervalMs =
      options.intervalMs && options.intervalMs > 0
        ? options.intervalMs
        : DEFAULT_BACKUP_INTERVAL_MS;
    this.maxSnapshotsPerProject =
      options.maxSnapshotsPerProject && options.maxSnapshotsPerProject > 0
        ? Math.floor(options.maxSnapshotsPerProject)
        : DEFAULT_MAX_SNAPSHOTS_PER_PROJECT;
    this.enabled = options.enabled !== false;
  }

  getIntervalMs(): number {
    return this.intervalMs;
  }

  getMaxSnapshotsPerProject(): number {
    return this.maxSnapshotsPerProject;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * Resolves the effective backups root directory, guaranteeing it is strictly
   * outside the primary persistence folder(s).
   */
  getBackupsRootDir(extraPersistenceDirs: Array<string | null | undefined> = []): string {
    const persistenceDirs: Array<string | null | undefined> = [
      this.getProjectsRoot(),
      ...extraPersistenceDirs,
    ];
    const candidate = this.configuredBackupsRootDir
      ? path.resolve(this.configuredBackupsRootDir)
      : getDefaultBackupsRootDir();

    if (isBackupDirIsolatedFromPersistence(candidate, persistenceDirs)) {
      return candidate;
    }

    const fallback = getDefaultBackupsRootDir(
      process.platform,
      process.env,
      os.homedir(),
      true
    );
    return fallback;
  }

  getProjectBackupDir(
    projectId: string,
    extraPersistenceDirs: Array<string | null | undefined> = []
  ): string {
    return path.join(
      this.getBackupsRootDir(extraPersistenceDirs),
      sanitizeProjectFolderKey(projectId)
    );
  }

  start(): void {
    if (!this.enabled || this.disposed || this.intervalTimer) return;
    this.intervalTimer = setInterval(() => {
      void this.runScheduledTick().catch(() => undefined);
    }, this.intervalMs);
    this.intervalTimer.unref?.();
  }

  stop(): void {
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer);
      this.intervalTimer = null;
    }
  }

  /**
   * Clean shutdown: stops periodic timer, attempts a bounded-timeout flush of dirty
   * projects, and waits for any in-flight snapshots so no `.tmp` files are stranded.
   */
  async dispose(timeoutMs = 1500): Promise<void> {
    this.disposed = true;
    this.stop();

    const flushPromise = (async () => {
      if (this.enabled) {
        const dirtyIds: string[] = [];
        for (const [projectId, state] of this.trackedProjects.entries()) {
          if (state.dirty) dirtyIds.push(projectId);
        }
        for (const projectId of dirtyIds) {
          await this.createSnapshot(projectId, {
            trigger: 'shutdown',
          }).catch(() => undefined);
        }
      }
      const pending = Array.from(this.inFlightByProject.values());
      if (pending.length > 0) {
        await Promise.allSettled(pending);
      }
    })();

    if (timeoutMs <= 0) {
      await flushPromise;
      return;
    }

    await Promise.race([
      flushPromise,
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, timeoutMs);
        timer.unref?.();
      }),
    ]);
  }

  /**
   * Marks a project as opened or modified. Fully non-blocking & silent.
   */
  markProjectTouched(projectId: string, reason: 'open' | 'write'): void {
    if (!this.enabled || this.disposed || !projectId.trim()) return;
    let state = this.trackedProjects.get(projectId);
    if (!state) {
      state = {
        dirty: false,
        writeGeneration: 0,
        baselineScheduled: false,
        lastBackupAt: null,
        lastError: null,
      };
      this.trackedProjects.set(projectId, state);
    }

    if (reason === 'write') {
      state.dirty = true;
      state.writeGeneration += 1;
      return;
    }

    // On project open: schedule a single silent async baseline snapshot check
    // (content-hash deduplicated, so zero disk write if already backed up).
    if (!state.baselineScheduled) {
      state.baselineScheduled = true;
      setImmediate(() => {
        if (this.disposed) return;
        void this.createSnapshot(projectId, {
          trigger: 'open-baseline',
        }).catch(() => undefined);
      });
    }
  }

  /**
   * Executes one periodic 5-minute cycle across all dirty tracked projects.
   */
  async runScheduledTick(): Promise<void> {
    if (!this.enabled || this.disposed) return;
    if (this.tickInFlight) return this.tickInFlight;

    const run = (async () => {
      const store = this.getStore();
      if (!store) return;

      const targets: string[] = [];
      for (const [projectId, state] of this.trackedProjects.entries()) {
        if (state.dirty || state.lastBackupAt === null) {
          targets.push(projectId);
        }
      }

      for (const projectId of targets) {
        if (this.disposed) break;
        await this.createSnapshot(projectId, { trigger: 'interval' }).catch(
          () => undefined
        );
        // Yield back to the event loop between projects to keep Bridge responsive
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    })();

    this.tickInFlight = run;
    try {
      await run;
    } finally {
      if (this.tickInFlight === run) {
        this.tickInFlight = null;
      }
    }
  }

  /**
   * Creates an async, atomic, integrity-validated snapshot for `projectId`,
   * enforcing content-hash deduplication (unless `force: true`) and strict
   * rotation to `maxSnapshotsPerProject` (default 12).
   */
  async createSnapshot(
    projectId: string,
    options?: {
      trigger?: BackupTrigger;
      force?: boolean;
    }
  ): Promise<BackupSnapshotResult> {
    const trigger: BackupTrigger = options?.trigger ?? 'manual';
    const force = Boolean(options?.force);

    const shouldWait =
      trigger === 'manual' ||
      trigger === 'pre-restore' ||
      trigger === 'pre-delete' ||
      trigger === 'shutdown';

    while (this.inFlightByProject.has(projectId)) {
      if (shouldWait) {
        await this.inFlightByProject.get(projectId)?.catch(() => undefined);
      } else {
        return { status: 'skipped-busy' };
      }
    }

    const task = this.createSnapshotInternal(projectId, trigger, force);
    this.inFlightByProject.set(projectId, task);
    try {
      return await task;
    } finally {
      if (this.inFlightByProject.get(projectId) === task) {
        this.inFlightByProject.delete(projectId);
      }
    }
  }

  private async createSnapshotInternal(
    projectId: string,
    trigger: BackupTrigger,
    force: boolean
  ): Promise<BackupSnapshotResult> {
    const state = this.trackedProjects.get(projectId);
    const capturedWriteGen = state?.writeGeneration ?? 0;
    const setProjectError = (msg: string | null) => {
      if (state) state.lastError = msg;
    };

    try {
      const store = this.getStore();
      if (!store) {
        return { status: 'skipped-missing', reason: 'Workspace store unavailable' };
      }

      // 1. Capture consistent point-in-time files under the per-project lock
      //    (lock is immediately released before validation, hashing & gzip).
      const captured = await store.readConsistentProjectSnapshot(projectId);
      if (!captured) {
        if (state && state.writeGeneration === capturedWriteGen) {
          state.dirty = false;
        }
        return {
          status: 'skipped-missing',
          reason: `Project "${projectId}" not found on disk`,
        };
      }

      // 2. Strict zero-tolerance validation: never snapshot a corrupt project
      //    so healthy rotating backups are never overwritten by broken state.
      const strict = validateSnapshotFilesStrict(captured.jsonFiles);
      if (!strict.ok) {
        setProjectError(strict.reason);
        return { status: 'skipped-corrupt', reason: strict.reason };
      }

      const { project, storageFormat } = strict;
      const effectiveProjectId = project.id || projectId;

      // 3. Read & hash local binary assets (outside the JSON write lock)
      const localAssets: BackupLocalAssetRef[] = [];
      const binaryBuffers = new Map<string, Buffer>();
      for (const bin of captured.localBinaryFiles) {
        try {
          const buf = await fs.readFile(bin.absPath);
          const hash = sha256Buffer(buf);
          localAssets.push({
            relPath: bin.relPath,
            sha256: hash,
            sizeBytes: buf.byteLength,
          });
          if (!binaryBuffers.has(hash)) {
            binaryBuffers.set(hash, buf);
          }
        } catch {
          // Local binary asset may have been deleted concurrently; skip safely
        }
      }
      localAssets.sort((a, b) => a.relPath.localeCompare(b.relPath));

      // 4. Compute per-file SHA-256 and canonical contentHash for deduplication
      const sortedJsonPaths = Object.keys(captured.jsonFiles).sort((a, b) =>
        a.localeCompare(b)
      );
      const orderedFiles: Record<string, string> = {};
      const fileSha256: Record<string, string> = {};
      let uncompressedJsonBytes = 0;

      const contentHasher = crypto.createHash('sha256');
      for (const rel of sortedJsonPaths) {
        const content = captured.jsonFiles[rel];
        orderedFiles[rel] = content;
        const hash = sha256Text(content);
        fileSha256[rel] = hash;
        uncompressedJsonBytes += Buffer.byteLength(content, 'utf8');
        contentHasher.update(`json:${rel}:${hash}\n`);
      }
      for (const asset of localAssets) {
        contentHasher.update(`bin:${asset.relPath}:${asset.sha256}\n`);
      }
      const contentHash = contentHasher.digest('hex');

      // 5. Resolve isolated backup directory (strictly outside persistence dirs)
      const projectBackupDir = this.getProjectBackupDir(effectiveProjectId, [
        captured.projectDir,
      ]);
      const snapshotsDir = path.join(projectBackupDir, 'snapshots');
      const blobsDir = path.join(projectBackupDir, 'blobs');

      const existingIndex = await this.readOrRebuildProjectIndex(
        effectiveProjectId,
        projectBackupDir
      );
      const latestExisting = existingIndex.snapshots[0] ?? null;

      if (!force && latestExisting && latestExisting.contentHash === contentHash) {
        if (state) {
          if (state.writeGeneration === capturedWriteGen) {
            state.dirty = false;
          }
          state.lastBackupAt = Date.now();
          state.lastError = null;
        }
        return { status: 'skipped-unchanged', latestSnapshot: latestExisting };
      }

      // 6. Persist deduplicated local binary blobs atomically before snapshot commit
      if (binaryBuffers.size > 0) {
        await fs.mkdir(blobsDir, { recursive: true });
        for (const [hash, buf] of binaryBuffers.entries()) {
          const blobPath = path.join(blobsDir, hash);
          try {
            const st = await fs.stat(blobPath);
            if (st.isFile() && st.size === buf.byteLength) {
              continue;
            }
          } catch {
            // Blob doesn't exist yet
          }
          await writeFileAtomic(blobPath, buf);
        }
      }

      // 7. Build envelope and compress asynchronously in libuv worker threadpool
      const createdAt = new Date().toISOString();
      const shortRand = crypto.randomBytes(3).toString('hex');
      const snapshotId = `${formatSnapshotTimestamp(createdAt)}_${shortRand}`;
      const filename = `${snapshotId}${BACKUP_FILE_SUFFIX}`;

      const stats: BackupSnapshotStats = {
        featureCount: Object.keys(project.features ?? {}).length,
        screenCount: Object.keys(project.screens ?? {}).length,
        prefabCount: Object.keys(project.prefabs ?? {}).length,
        jsonFileCount: sortedJsonPaths.length,
        localAssetCount: localAssets.length,
        uncompressedJsonBytes,
      };

      const envelope: ProjectBackupEnvelope = {
        format: BACKUP_ENVELOPE_FORMAT,
        snapshotId,
        projectId: effectiveProjectId,
        projectName: project.name,
        sourceDir: captured.projectDir,
        storageFormat,
        createdAt,
        projectUpdatedAt: project.updatedAt,
        trigger,
        contentHash,
        stats,
        files: orderedFiles,
        fileSha256,
        localAssets,
      };

      const envelopeBuffer = Buffer.from(JSON.stringify(envelope), 'utf8');
      const compressed = await gzipAsync(envelopeBuffer, { level: 6 });
      const archiveSha256 = sha256Buffer(compressed);

      // 8. Atomically write snapshot file (.tmp -> rename)
      await fs.mkdir(snapshotsDir, { recursive: true });
      const snapshotFullPath = path.join(snapshotsDir, filename);
      await writeFileAtomic(snapshotFullPath, compressed);

      const summary: BackupSnapshotSummary = {
        snapshotId,
        filename,
        projectId: effectiveProjectId,
        projectName: project.name,
        sourceDir: captured.projectDir,
        storageFormat,
        createdAt,
        projectUpdatedAt: project.updatedAt,
        trigger,
        contentHash,
        archiveSha256,
        sizeBytes: compressed.byteLength,
        stats,
        localAssetHashes: Array.from(new Set(localAssets.map((a) => a.sha256))),
      };

      // 9. Commit updated index FIRST, then rotate oldest beyond maxSnapshotsPerProject
      const combined = [
        summary,
        ...existingIndex.snapshots.filter((s) => s.snapshotId !== snapshotId),
      ].sort((a, b) => {
        const cmp = b.createdAt.localeCompare(a.createdAt);
        return cmp !== 0 ? cmp : b.filename.localeCompare(a.filename);
      });

      const kept = combined.slice(0, this.maxSnapshotsPerProject);
      const evicted = combined.slice(this.maxSnapshotsPerProject);

      const nextIndex: BackupProjectIndex = {
        format: BACKUP_INDEX_FORMAT,
        projectId: effectiveProjectId,
        projectName: project.name,
        sourceDir: captured.projectDir,
        updatedAt: createdAt,
        snapshots: kept,
      };
      await writeFileAtomic(
        path.join(projectBackupDir, 'index.json'),
        JSON.stringify(nextIndex, null, 2)
      );

      // 10. Prune evicted snapshot archives and garbage-collect unreferenced blobs
      for (const old of evicted) {
        const oldPath = path.join(snapshotsDir, old.filename);
        await fs.rm(oldPath, { force: true }).catch(() => undefined);
      }

      await this.garbageCollectBlobs(projectBackupDir, kept);
      await Promise.all([
        cleanupStaleTempFiles(projectBackupDir),
        cleanupStaleTempFiles(snapshotsDir),
        cleanupStaleTempFiles(blobsDir),
      ]);

      if (state) {
        if (state.writeGeneration === capturedWriteGen) {
          state.dirty = false;
        }
        state.lastBackupAt = Date.now();
        state.lastError = null;
      }

      return {
        status: 'created',
        snapshot: summary,
        prunedCount: evicted.length,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setProjectError(message);
      return { status: 'error', error: message };
    }
  }

  private async garbageCollectBlobs(
    projectBackupDir: string,
    keptSnapshots: BackupSnapshotSummary[]
  ): Promise<void> {
    const blobsDir = path.join(projectBackupDir, 'blobs');
    let entries;
    try {
      entries = await fs.readdir(blobsDir, { withFileTypes: true });
    } catch {
      return;
    }

    const activeHashes = new Set<string>();
    for (const snap of keptSnapshots) {
      for (const h of snap.localAssetHashes ?? []) {
        activeHashes.add(h);
      }
    }

    for (const entry of entries) {
      if (!entry.isFile() || entry.name.endsWith('.tmp')) continue;
      if (!activeHashes.has(entry.name)) {
        await fs
          .rm(path.join(blobsDir, entry.name), { force: true })
          .catch(() => undefined);
      }
    }
  }

  private async readOrRebuildProjectIndex(
    projectId: string,
    projectBackupDir: string
  ): Promise<BackupProjectIndex> {
    const indexPath = path.join(projectBackupDir, 'index.json');
    const snapshotsDir = path.join(projectBackupDir, 'snapshots');

    try {
      const raw = await fs.readFile(indexPath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<BackupProjectIndex>;
      if (
        parsed?.format === BACKUP_INDEX_FORMAT &&
        Array.isArray(parsed.snapshots)
      ) {
        // Filter out entries whose archive file no longer exists on disk
        const verifiedEntries: BackupSnapshotSummary[] = [];
        for (const item of parsed.snapshots) {
          if (!item?.filename || !item?.snapshotId) continue;
          try {
            const st = await fs.stat(path.join(snapshotsDir, item.filename));
            if (st.isFile()) {
              verifiedEntries.push(item);
            }
          } catch {
            // Archive missing externally; drop from list
          }
        }
        verifiedEntries.sort((a, b) => {
          const cmp = b.createdAt.localeCompare(a.createdAt);
          return cmp !== 0 ? cmp : b.filename.localeCompare(a.filename);
        });
        return {
          format: BACKUP_INDEX_FORMAT,
          projectId: parsed.projectId || projectId,
          projectName: parsed.projectName || projectId,
          sourceDir: parsed.sourceDir || '',
          updatedAt: parsed.updatedAt || new Date().toISOString(),
          snapshots: verifiedEntries,
        };
      }
    } catch {
      // Fall through to self-healing rebuild from snapshots/
    }

    return await this.rebuildProjectIndexFromArchives(projectId, projectBackupDir);
  }

  private async rebuildProjectIndexFromArchives(
    projectId: string,
    projectBackupDir: string
  ): Promise<BackupProjectIndex> {
    const snapshotsDir = path.join(projectBackupDir, 'snapshots');
    const rebuilt: BackupSnapshotSummary[] = [];
    let projectName = projectId;
    let sourceDir = '';
    let effectiveProjectId = projectId;

    let entries;
    try {
      entries = await fs.readdir(snapshotsDir, { withFileTypes: true });
    } catch {
      return {
        format: BACKUP_INDEX_FORMAT,
        projectId,
        projectName,
        sourceDir,
        updatedAt: new Date().toISOString(),
        snapshots: [],
      };
    }

    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(BACKUP_FILE_SUFFIX)) continue;
      const full = path.join(snapshotsDir, entry.name);
      try {
        const compressed = await fs.readFile(full);
        const archiveSha256 = sha256Buffer(compressed);
        const decompressed = await gunzipAsync(compressed);
        const env = JSON.parse(
          decompressed.toString('utf8')
        ) as Partial<ProjectBackupEnvelope>;
        if (env?.format !== BACKUP_ENVELOPE_FORMAT || !env.snapshotId || !env.files) {
          continue;
        }
        effectiveProjectId = env.projectId || effectiveProjectId;
        projectName = env.projectName || projectName;
        sourceDir = env.sourceDir || sourceDir;
        rebuilt.push({
          snapshotId: env.snapshotId,
          filename: entry.name,
          projectId: effectiveProjectId,
          projectName: env.projectName || projectName,
          sourceDir: env.sourceDir || '',
          storageFormat: env.storageFormat ?? 'sharded-v2',
          createdAt: env.createdAt || new Date().toISOString(),
          projectUpdatedAt: env.projectUpdatedAt || env.createdAt || new Date().toISOString(),
          trigger: env.trigger ?? 'interval',
          contentHash: env.contentHash || '',
          archiveSha256,
          sizeBytes: compressed.byteLength,
          stats: env.stats ?? {
            featureCount: 0,
            screenCount: 0,
            prefabCount: 0,
            jsonFileCount: Object.keys(env.files).length,
            localAssetCount: env.localAssets?.length ?? 0,
            uncompressedJsonBytes: 0,
          },
          localAssetHashes: Array.from(
            new Set((env.localAssets ?? []).map((a) => a.sha256))
          ),
        });
      } catch {
        // Skip corrupt archive during index rebuild
      }
    }

    rebuilt.sort((a, b) => {
      const cmp = b.createdAt.localeCompare(a.createdAt);
      return cmp !== 0 ? cmp : b.filename.localeCompare(a.filename);
    });

    const index: BackupProjectIndex = {
      format: BACKUP_INDEX_FORMAT,
      projectId: effectiveProjectId,
      projectName: rebuilt[0]?.projectName ?? projectName,
      sourceDir: rebuilt[0]?.sourceDir ?? sourceDir,
      updatedAt: new Date().toISOString(),
      snapshots: rebuilt,
    };

    if (rebuilt.length > 0) {
      await writeFileAtomic(
        path.join(projectBackupDir, 'index.json'),
        JSON.stringify(index, null, 2)
      ).catch(() => undefined);
    }

    return index;
  }

  async listSnapshots(projectId: string): Promise<BackupProjectStatus> {
    const store = this.getStore();
    const knownDir = store?.getProjectDirIfKnown(projectId) ?? null;
    const backupsRootDir = this.getBackupsRootDir([knownDir]);
    const projectBackupDir = this.getProjectBackupDir(projectId, [knownDir]);
    const index = await this.readOrRebuildProjectIndex(projectId, projectBackupDir);
    const tracked = this.trackedProjects.get(projectId);

    return {
      projectId: index.projectId || projectId,
      backupsRootDir,
      projectBackupDir,
      intervalMs: this.intervalMs,
      maxSnapshotsPerProject: this.maxSnapshotsPerProject,
      enabled: this.enabled,
      lastError: tracked?.lastError ?? null,
      snapshots: index.snapshots,
    };
  }

  async listBackedUpProjects(): Promise<BackupsOverview> {
    const backupsRootDir = this.getBackupsRootDir();
    const store = this.getStore();
    const workspaceIds = new Set<string>();
    if (store) {
      try {
        const list = await store.listProjects();
        for (const p of list) workspaceIds.add(p.id);
      } catch {
        // ignore
      }
    }

    const projects: BackedUpProjectSummary[] = [];
    let entries;
    try {
      entries = await fs.readdir(backupsRootDir, { withFileTypes: true });
    } catch {
      return {
        backupsRootDir,
        intervalMs: this.intervalMs,
        maxSnapshotsPerProject: this.maxSnapshotsPerProject,
        enabled: this.enabled,
        projects: [],
      };
    }

    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const dir = path.join(backupsRootDir, entry.name);
      const index = await this.readOrRebuildProjectIndex(entry.name, dir);
      if (index.snapshots.length === 0) continue;
      const totalSizeBytes = index.snapshots.reduce(
        (sum, s) => sum + (s.sizeBytes || 0),
        0
      );
      projects.push({
        projectId: index.projectId,
        projectName: index.projectName,
        sourceDir: index.sourceDir,
        backupDir: dir,
        snapshotCount: index.snapshots.length,
        latestSnapshotAt: index.snapshots[0]?.createdAt ?? null,
        totalSizeBytes,
        existsInWorkspace: workspaceIds.has(index.projectId),
      });
    }

    projects.sort((a, b) =>
      (b.latestSnapshotAt ?? '').localeCompare(a.latestSnapshotAt ?? '')
    );

    return {
      backupsRootDir,
      intervalMs: this.intervalMs,
      maxSnapshotsPerProject: this.maxSnapshotsPerProject,
      enabled: this.enabled,
      projects,
    };
  }

  async verifySnapshot(
    projectId: string,
    snapshotId: string
  ): Promise<BackupVerificationResult> {
    const store = this.getStore();
    const knownDir = store?.getProjectDirIfKnown(projectId) ?? null;
    const projectBackupDir = this.getProjectBackupDir(projectId, [knownDir]);
    const index = await this.readOrRebuildProjectIndex(projectId, projectBackupDir);

    const target =
      snapshotId === 'latest'
        ? index.snapshots[0]
        : index.snapshots.find((s) => s.snapshotId === snapshotId);

    if (!target) {
      return {
        ok: false,
        snapshotId,
        error: `Backup snapshot "${snapshotId}" not found for project "${projectId}".`,
      };
    }

    const archivePath = path.join(projectBackupDir, 'snapshots', target.filename);
    try {
      const compressed = await fs.readFile(archivePath);
      const actualArchiveSha = sha256Buffer(compressed);
      if (target.archiveSha256 && actualArchiveSha !== target.archiveSha256) {
        return {
          ok: false,
          snapshotId: target.snapshotId,
          error: `Backup archive checksum mismatch (expected ${target.archiveSha256.slice(0, 12)}, got ${actualArchiveSha.slice(0, 12)}).`,
        };
      }

      const rawBuf = await gunzipAsync(compressed);
      const envelope = JSON.parse(
        rawBuf.toString('utf8')
      ) as ProjectBackupEnvelope;
      if (
        envelope?.format !== BACKUP_ENVELOPE_FORMAT ||
        !envelope.files ||
        typeof envelope.files !== 'object'
      ) {
        return {
          ok: false,
          snapshotId: target.snapshotId,
          error: 'Invalid backup envelope format.',
        };
      }

      // Verify per-file SHA-256 checksums
      for (const [relPath, content] of Object.entries(envelope.files)) {
        const expectedHash = envelope.fileSha256?.[relPath];
        if (expectedHash && sha256Text(content) !== expectedHash) {
          return {
            ok: false,
            snapshotId: target.snapshotId,
            error: `Integrity check failed for file "${relPath}".`,
          };
        }
      }

      // Strict schema & sharded-v2 structural validation
      const strict = validateSnapshotFilesStrict(envelope.files);
      if (!strict.ok) {
        return {
          ok: false,
          snapshotId: target.snapshotId,
          error: `Snapshot payload failed validation: ${strict.reason}`,
        };
      }

      // Verify all referenced local binary blobs exist & match SHA-256
      const blobsDir = path.join(projectBackupDir, 'blobs');
      for (const asset of envelope.localAssets ?? []) {
        const blobPath = path.join(blobsDir, asset.sha256);
        try {
          const buf = await fs.readFile(blobPath);
          if (sha256Buffer(buf) !== asset.sha256) {
            return {
              ok: false,
              snapshotId: target.snapshotId,
              error: `Local asset blob checksum mismatch for "${asset.relPath}".`,
            };
          }
        } catch {
          return {
            ok: false,
            snapshotId: target.snapshotId,
            error: `Missing local asset blob for "${asset.relPath}".`,
          };
        }
      }

      return { ok: true, snapshotId: target.snapshotId, envelope };
    } catch (err) {
      return {
        ok: false,
        snapshotId: target.snapshotId,
        error: `Failed to read/decompress backup snapshot: ${
          err instanceof Error ? err.message : String(err)
        }`,
      };
    }
  }

  /**
   * Restores a verified snapshot back to its original project directory (or a custom
   * `targetDir`) with pre-restore safety backup and transactional rollback on failure.
   */
  async restoreSnapshot(
    projectId: string,
    snapshotId: string,
    options?: {
      targetDir?: string;
      createPreRestoreBackup?: boolean;
    }
  ): Promise<RestoreBackupResult> {
    const verification = await this.verifySnapshot(projectId, snapshotId);
    if (!verification.ok || !verification.envelope) {
      throw new Error(verification.error || 'Backup verification failed.');
    }

    const envelope = verification.envelope;
    const store = this.getStore();
    const knownDir = store?.getProjectDirIfKnown(envelope.projectId) ?? null;
    const rawDestDir =
      options?.targetDir?.trim() || knownDir || envelope.sourceDir;
    if (!rawDestDir) {
      throw new Error(
        `No target directory available to restore project "${envelope.projectId}".`
      );
    }

    const destDir = path.resolve(rawDestDir);
    const projectBackupDir = this.getProjectBackupDir(envelope.projectId, [
      knownDir,
      destDir,
    ]);
    const blobsDir = path.join(projectBackupDir, 'blobs');

    // Validate all relative paths inside envelope stay strictly inside destDir
    const resolvedJsonTargets: Array<{ relPath: string; fullPath: string; content: string }> = [];
    for (const [relPath, content] of Object.entries(envelope.files)) {
      const normalized = normalizeRelativeAssetPath(relPath);
      const fullPath = path.resolve(destDir, normalized);
      if (!isPathWithinRoot(fullPath, destDir)) {
        throw new Error(`Unsafe restore path rejected: ${relPath}`);
      }
      resolvedJsonTargets.push({ relPath: normalized, fullPath, content });
    }

    const resolvedBinaryTargets: Array<{
      relPath: string;
      fullPath: string;
      buffer: Buffer;
    }> = [];
    // Load verified binary blobs into memory BEFORE taking a pre-restore safety
    // snapshot so rotating out the oldest (12th) snapshot + blob GC can never delete
    // a blob needed by the very restore in progress.
    for (const asset of envelope.localAssets ?? []) {
      const normalized = normalizeRelativeAssetPath(asset.relPath);
      const fullPath = path.resolve(destDir, normalized);
      if (!isPathWithinRoot(fullPath, destDir)) {
        throw new Error(`Unsafe restore asset path rejected: ${asset.relPath}`);
      }
      const blobPath = path.join(blobsDir, asset.sha256);
      const buffer = await fs.readFile(blobPath);
      if (sha256Buffer(buffer) !== asset.sha256) {
        throw new Error(
          `Local asset blob checksum mismatch for "${asset.relPath}".`
        );
      }
      resolvedBinaryTargets.push({
        relPath: normalized,
        fullPath,
        buffer,
      });
    }

    // Take a silent pre-restore safety snapshot if restoring in-place over an existing live project
    let preRestoreSnapshotId: string | undefined;
    const isInPlace =
      !options?.targetDir ||
      (knownDir !== null &&
        normalizeComparePath(destDir) === normalizeComparePath(knownDir));
    if (options?.createPreRestoreBackup !== false && isInPlace && store) {
      const preRes = await this.createSnapshot(envelope.projectId, {
        trigger: 'pre-restore',
      }).catch(() => null);
      if (preRes?.status === 'created') {
        preRestoreSnapshotId = preRes.snapshot.snapshotId;
      }
    }

    const runRestore = async (): Promise<RestoreBackupResult> => {
      await fs.mkdir(destDir, { recursive: true });

      const rollbackDir = path.join(
        this.getBackupsRootDir([destDir]),
        '.restore-staging',
        `${Date.now()}_${crypto.randomBytes(4).toString('hex')}`
      );
      await fs.mkdir(rollbackDir, { recursive: true });

      const existingJsonPaths = store
        ? await store.listProjectPersistenceJsonFiles(destDir)
        : await (async () => {
            const { LocalProjectStore: StoreCtor } = await import('./projectStore.js');
            return await new StoreCtor(null).listProjectPersistenceJsonFiles(destDir);
          })();
      const backedUpRelPaths: string[] = [];
      const newlyWrittenAbsPaths: string[] = [];

      try {
        // 1. Copy existing persistence JSONs to rollback staging
        for (const absPath of existingJsonPaths) {
          const rel = toPosix(path.relative(destDir, absPath));
          const stagePath = path.join(rollbackDir, rel);
          await fs.mkdir(path.dirname(stagePath), { recursive: true });
          await fs.copyFile(absPath, stagePath);
          backedUpRelPaths.push(rel);
        }

        const existingSet = new Set(existingJsonPaths.map((p) => path.resolve(p)));
        const desiredSet = new Set(
          resolvedJsonTargets.map((t) => path.resolve(t.fullPath))
        );

        // 2. Write all restored JSON files (shards first, manifest last)
        const shardTargets = resolvedJsonTargets.filter(
          (t) => t.relPath !== 'project.uistudio.json'
        );
        const manifestTarget = resolvedJsonTargets.find(
          (t) => t.relPath === 'project.uistudio.json'
        );

        for (const item of shardTargets) {
          if (!existingSet.has(path.resolve(item.fullPath))) {
            newlyWrittenAbsPaths.push(item.fullPath);
          }
          await writeFileAtomic(item.fullPath, item.content);
        }

        // 3. Restore verified local binary assets from in-memory buffers
        for (const bin of resolvedBinaryTargets) {
          await writeFileAtomic(bin.fullPath, bin.buffer);
        }

        // 4. Commit project.uistudio.json atomically last
        if (manifestTarget) {
          if (!existingSet.has(path.resolve(manifestTarget.fullPath))) {
            newlyWrittenAbsPaths.push(manifestTarget.fullPath);
          }
          await writeFileAtomic(manifestTarget.fullPath, manifestTarget.content);
        }

        // 5. Remove stale JSON persistence files not part of the restored snapshot
        for (const oldAbs of existingJsonPaths) {
          const resolvedOld = path.resolve(oldAbs);
          if (!desiredSet.has(resolvedOld)) {
            await fs.rm(resolvedOld, { force: true }).catch(() => undefined);
          }
        }

        await Promise.all([
          pruneEmptyDirs(path.join(destDir, 'features'), true),
          pruneEmptyDirs(path.join(destDir, 'templates'), true),
          pruneEmptyDirs(path.join(destDir, 'preserved'), false),
          pruneEmptyDirs(path.join(destDir, 'assets'), true),
        ]);

        store?.invalidateProjectCache(destDir);
        const projectsRoot = this.getProjectsRoot();
        if (
          store &&
          (!projectsRoot || !isPathWithinRoot(destDir, path.resolve(projectsRoot)))
        ) {
          store.registerExternalProject(envelope.projectId, destDir);
        }

        await fs.rm(rollbackDir, { recursive: true, force: true }).catch(() => undefined);

        const state = this.trackedProjects.get(envelope.projectId);
        if (state) {
          state.dirty = false;
          state.lastError = null;
        }

        return {
          ok: true,
          projectId: envelope.projectId,
          projectName: envelope.projectName,
          snapshotId: envelope.snapshotId,
          restoredDir: destDir,
          restoredJsonFiles: resolvedJsonTargets.length,
          restoredLocalAssets: resolvedBinaryTargets.length,
          ...(preRestoreSnapshotId ? { preRestoreSnapshotId } : {}),
        };
      } catch (err) {
        // Automatic rollback on failure
        for (const abs of newlyWrittenAbsPaths) {
          await fs.rm(abs, { force: true }).catch(() => undefined);
        }
        for (const rel of backedUpRelPaths) {
          const src = path.join(rollbackDir, rel);
          const dst = path.join(destDir, rel);
          await fs.mkdir(path.dirname(dst), { recursive: true }).catch(() => undefined);
          await fs.copyFile(src, dst).catch(() => undefined);
        }
        await fs.rm(rollbackDir, { recursive: true, force: true }).catch(() => undefined);
        store?.invalidateProjectCache(destDir);
        throw err;
      }
    };

    if (store) {
      return await store.withProjectLock(envelope.projectId, runRestore, destDir);
    }
    return await runRestore();
  }

  async deleteSnapshot(projectId: string, snapshotId: string): Promise<boolean> {
    while (this.inFlightByProject.has(projectId)) {
      await this.inFlightByProject.get(projectId)?.catch(() => undefined);
    }

    const task = (async (): Promise<boolean> => {
      const store = this.getStore();
      const knownDir = store?.getProjectDirIfKnown(projectId) ?? null;
      const projectBackupDir = this.getProjectBackupDir(projectId, [knownDir]);
      const index = await this.readOrRebuildProjectIndex(
        projectId,
        projectBackupDir
      );
      const target = index.snapshots.find((s) => s.snapshotId === snapshotId);
      if (!target) return false;

      const snapshotsDir = path.join(projectBackupDir, 'snapshots');
      await fs
        .rm(path.join(snapshotsDir, target.filename), { force: true })
        .catch(() => undefined);

      const remaining = index.snapshots.filter(
        (s) => s.snapshotId !== snapshotId
      );
      const nextIndex: BackupProjectIndex = {
        ...index,
        updatedAt: new Date().toISOString(),
        snapshots: remaining,
      };
      await writeFileAtomic(
        path.join(projectBackupDir, 'index.json'),
        JSON.stringify(nextIndex, null, 2)
      );
      await this.garbageCollectBlobs(projectBackupDir, remaining);
      return true;
    })();

    this.inFlightByProject.set(projectId, task);
    try {
      return await task;
    } finally {
      if (this.inFlightByProject.get(projectId) === task) {
        this.inFlightByProject.delete(projectId);
      }
    }
  }
}
