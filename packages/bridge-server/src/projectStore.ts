import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  compactAlternativePayload,
  compactFontAsset,
  compactPrefabPayload,
  compactScreenPayload,
  compactSpriteAsset,
  type CompactObject,
  type FontAsset,
  type PrefabAsset,
  prefabAssetSchema,
  type ScreenAlternative,
  type ScreenDocument,
  screenDocumentSchema,
  type SpriteAsset,
  type SpriteAtlasAsset,
  stringifyGitFriendlyJson,
  type UIStudioProject,
  uiStudioProjectSchema,
  type UnityPreservedNodeData,
  validateProject,
} from '@unity-ui-studio/schema';
import { readImageDimensions } from './metaParser.js';
import {
  type AssetsMetaPayload,
  type ChunkedContainerHeader,
  DEFAULT_MAX_SHARD_BYTES,
  hydrateAlternativeFromShardedV2,
  hydrateAtlasesFromChunks,
  hydrateFontsFromChunks,
  hydratePrefabFromShardedV2,
  hydrateScreenFromShardedV2,
  hydrateSpritesFromChunks,
  planShardedV2Write,
  PreservedDataPool,
  type PreservedPoolIndex,
  type ProjectMigrationFileMetric,
  type ProjectMigrationReport,
  type ProjectStorageFormat,
  serializeNodeContainer,
  serializeRecordIntoChunks,
  type ShardedV2ProjectManifest,
} from './projectStorageV2.js';
import {
  isPathWithinRoot,
  normalizeRelativeAssetPath,
} from './unityPathUtils.js';

export type {
  ProjectMigrationFileMetric,
  ProjectMigrationReport,
  ProjectStorageFormat,
  ShardedV2ProjectManifest,
} from './projectStorageV2.js';

export interface LocalProjectStoreOptions {
  /** Maximum byte budget per JSON shard file in `sharded-v2` (default: 2 MiB) */
  maxShardBytes?: number;
}

export interface ExtraReferencedAssetsInput {
  sprites?: SpriteAsset[];
  fonts?: FontAsset[];
  spriteAtlases?: SpriteAtlasAsset[];
}

export interface ProjectSummary {
  id: string;
  name: string;
  updatedAt: string;
  featureCount: number;
  screenCount: number;
  prefabCount: number;
  storageFormat?: ProjectStorageFormat;
  needsMigration?: boolean;
  projectDir?: string;
  isExternal?: boolean;
}

export interface ProjectLoadProgress {
  stage: 'manifest' | 'assets' | 'screens' | 'templates' | 'done';
  completed: number;
  total: number;
  percent: number;
  currentItem?: string;
  screenCount?: number;
  templateCount?: number;
}

export interface LoadProjectWithMigrationResult {
  project: UIStudioProject;
  storageFormat: ProjectStorageFormat;
  migration?: ProjectMigrationReport;
}

export interface LocalBinaryAssetFileInfo {
  relPath: string;
  absPath: string;
  sizeBytes: number;
}

export interface ConsistentProjectSnapshotFiles {
  projectId: string;
  projectDir: string;
  jsonFiles: Record<string, string>;
  localBinaryFiles: LocalBinaryAssetFileInfo[];
}

export type PathInspectionResult =
  | {
      kind: 'single-project';
      dirPath: string;
      summary: ProjectSummary;
    }
  | {
      kind: 'manifest-file';
      filePath: string;
      dirPath: string;
      summary: ProjectSummary;
      project: UIStudioProject;
    }
  | {
      kind: 'multi-project';
      dirPath: string;
      projects: ProjectSummary[];
    }
  | {
      kind: 'empty-folder';
      dirPath: string;
    };

export interface ShardedProjectManifest {
  storageFormat: 'sharded-v1';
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
  assetsFile: string;
  screenFiles: Record<string, string>;
  templateFiles: Record<string, string>;
}

type AnyProjectManifest =
  | ShardedV2ProjectManifest
  | ShardedProjectManifest
  | UIStudioProject;

function detectManifestStorageFormat(parsed: unknown): ProjectStorageFormat {
  if (parsed && typeof parsed === 'object') {
    const fmt = (parsed as { storageFormat?: unknown }).storageFormat;
    if (fmt === 'sharded-v2') return 'sharded-v2';
    if (fmt === 'sharded-v1') return 'sharded-v1';
  }
  return 'monolithic';
}

function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_');
}

function sanitizeSegment(name: string, fallback: string): string {
  const cleaned = (name ?? '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 60);
  return cleaned || fallback;
}

function sha256(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function toPosix(relPath: string): string {
  return relPath.replace(/\\/g, '/');
}

function sortRecordKeys<T>(rec: Record<string, T>): Record<string, T> {
  const out: Record<string, T> = {};
  for (const key of Object.keys(rec).sort((a, b) => a.localeCompare(b))) {
    out[key] = rec[key];
  }
  return out;
}

async function listJsonFilesRecursive(dir: string): Promise<string[]> {
  const results: string[] = [];
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return results;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await listJsonFilesRecursive(full)));
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.json')) {
      results.push(full);
    }
  }
  return results;
}

async function listTopLevelJsonFiles(dir: string): Promise<string[]> {
  const results: string[] = [];
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return results;
  }
  for (const entry of entries) {
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.json')) {
      results.push(path.join(dir, entry.name));
    }
  }
  return results;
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

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let nextIdx = 0;
  const workerCount = Math.min(concurrency, items.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const idx = nextIdx++;
        if (idx >= items.length) break;
        results[idx] = await worker(items[idx], idx);
      }
    })
  );
  return results;
}

interface CachedPreservedPoolEntry {
  indexPath: string;
  indexMtimeMs: number;
  indexSize: number;
  chunks: Array<{ fullPath: string; mtimeMs: number; size: number }>;
  pool: PreservedDataPool;
}

const projectMetaValidationSchema = uiStudioProjectSchema.pick({
  name: true,
  updatedAt: true,
  canvasConfig: true,
  devicePresets: true,
  activeDevicePresetId: true,
  unityLink: true,
  features: true,
  featureOrder: true,
  transitions: true,
});

export type ProjectMetaPatch = Partial<
  Omit<
    Pick<
      UIStudioProject,
      | 'name'
      | 'updatedAt'
      | 'canvasConfig'
      | 'devicePresets'
      | 'activeDevicePresetId'
      | 'unityLink'
      | 'features'
      | 'featureOrder'
      | 'transitions'
    >,
    'unityLink'
  > & { unityLink?: UIStudioProject['unityLink'] | null }
>;

export class LocalProjectStore {
  private readonly fileHashCache = new Map<string, string>();
  private readonly preservedPoolCache = new Map<string, CachedPreservedPoolEntry>();
  private readonly projectWriteLocks = new Map<string, Promise<unknown>>();
  private readonly projectDirById = new Map<string, string>();
  private readonly externalDirById = new Map<string, string>();
  private readonly migrationInFlight = new Map<
    string,
    Promise<ProjectMigrationReport | null>
  >();
  private readonly maxShardBytes: number;

  constructor(
    private readonly projectsRoot: string | null,
    externalProjectDirs?: Record<string, string>,
    options?: LocalProjectStoreOptions
  ) {
    this.maxShardBytes =
      options?.maxShardBytes && options.maxShardBytes > 0
        ? options.maxShardBytes
        : DEFAULT_MAX_SHARD_BYTES;
    if (externalProjectDirs) {
      this.setExternalProjectDirs(externalProjectDirs);
    }
  }

  getMaxShardBytes(): number {
    return this.maxShardBytes;
  }

  getProjectsRoot(): string | null {
    return this.projectsRoot;
  }

  setExternalProjectDirs(dirs: Record<string, string>): void {
    this.externalDirById.clear();
    for (const [id, dirPath] of Object.entries(dirs)) {
      if (id.trim() && dirPath.trim()) {
        this.externalDirById.set(id.trim(), path.resolve(dirPath.trim()));
      }
    }
  }

  registerExternalProject(projectId: string, dirPath: string): void {
    const resolved = path.resolve(dirPath);
    this.externalDirById.set(projectId, resolved);
    this.projectDirById.set(projectId, resolved);
  }

  unregisterExternalProject(projectId: string): void {
    this.externalDirById.delete(projectId);
    this.projectDirById.delete(projectId);
  }

  isExternalProject(projectId: string): boolean {
    const extDir = this.externalDirById.get(projectId);
    if (!extDir) return false;
    if (!this.projectsRoot) return true;
    return !isPathWithinRoot(extDir, path.resolve(this.projectsRoot));
  }

  async ensureRoot(): Promise<void> {
    if (this.projectsRoot) {
      await fs.mkdir(this.projectsRoot, { recursive: true });
    }
  }

  getProjectDirIfKnown(projectId: string): string | null {
    const ext = this.externalDirById.get(projectId);
    if (ext) return ext;
    const mapped = this.projectDirById.get(projectId);
    if (mapped) return mapped;
    if (this.projectsRoot) {
      const safeId = sanitizeFilename(projectId);
      return path.join(this.projectsRoot, safeId);
    }
    return null;
  }

  getProjectDir(projectId: string): string {
    const resolved = this.getProjectDirIfKnown(projectId);
    if (!resolved) {
      throw new Error(
        `No directory configured for project "${projectId}" and no workspace root is set.`
      );
    }
    return resolved;
  }

  getProjectFilePath(projectId: string): string {
    return path.join(this.getProjectDir(projectId), 'project.uistudio.json');
  }

  private async readSummaryFromProjectDir(
    dirPath: string,
    isExternal: boolean
  ): Promise<ProjectSummary | null> {
    const jsonPath = path.join(dirPath, 'project.uistudio.json');
    try {
      const raw = await fs.readFile(jsonPath, 'utf8');
      const parsed = JSON.parse(raw) as AnyProjectManifest;
      if (!parsed || typeof parsed.id !== 'string' || !parsed.id.trim()) {
        return null;
      }
      const storageFormat = detectManifestStorageFormat(parsed);
      const isSharded =
        storageFormat === 'sharded-v1' || storageFormat === 'sharded-v2';
      const screenCount = isSharded
        ? Object.keys(
            (parsed as ShardedProjectManifest | ShardedV2ProjectManifest)
              .screenFiles ?? {}
          ).length
        : Object.keys((parsed as UIStudioProject).screens ?? {}).length;
      const prefabCount = isSharded
        ? Object.keys(
            (parsed as ShardedProjectManifest | ShardedV2ProjectManifest)
              .templateFiles ?? {}
          ).length
        : Object.keys((parsed as UIStudioProject).prefabs ?? {}).length;

      return {
        id: parsed.id,
        name: parsed.name || path.basename(dirPath),
        updatedAt: parsed.updatedAt || new Date().toISOString(),
        featureCount: Object.keys(parsed.features ?? {}).length,
        screenCount,
        prefabCount,
        storageFormat,
        needsMigration: storageFormat !== 'sharded-v2',
        projectDir: path.resolve(dirPath),
        isExternal,
      };
    } catch {
      return null;
    }
  }

  private computeScreenRelPath(
    screen: ScreenDocument,
    features: UIStudioProject['features']
  ): string {
    const featName = features[screen.featureId]?.name ?? '_unassigned';
    const safeFeat = sanitizeSegment(featName, '_unassigned');
    const safeScreen = sanitizeSegment(screen.name, 'Screen');
    const safeId = sanitizeSegment(screen.id, 'scr');
    return toPosix(path.join('features', safeFeat, `${safeScreen}__${safeId}.json`));
  }

  private computeAlternativeRelPath(
    screen: ScreenDocument,
    alt: ScreenAlternative,
    features: UIStudioProject['features']
  ): string {
    const screenRel = this.computeScreenRelPath(screen, features);
    const altsDir = `${screenRel.replace(/\.json$/i, '')}.alts`;
    const safeAlt = sanitizeSegment(alt.name, 'Alt');
    const safeAltId = sanitizeSegment(alt.id, 'alt');
    return toPosix(path.join(altsDir, `${safeAlt}__${safeAltId}.json`));
  }

  private computeTemplateRelPath(prefab: PrefabAsset): string {
    const safeName = sanitizeSegment(prefab.name, 'Template');
    const safeId = sanitizeSegment(prefab.id, 'prefab');
    return toPosix(path.join('templates', `${safeName}__${safeId}.json`));
  }

  private getPathBuilders() {
    return {
      computeScreenRelPath: (
        screen: ScreenDocument,
        features: UIStudioProject['features']
      ) => this.computeScreenRelPath(screen, features),
      computeAlternativeRelPath: (
        screen: ScreenDocument,
        alt: ScreenAlternative,
        features: UIStudioProject['features']
      ) => this.computeAlternativeRelPath(screen, alt, features),
      computeTemplateRelPath: (prefab: PrefabAsset) =>
        this.computeTemplateRelPath(prefab),
    };
  }

  private async writeTextIfChanged(
    fullPath: string,
    content: string
  ): Promise<boolean> {
    const resolved = path.resolve(fullPath);
    const nextHash = sha256(content);
    const cached = this.fileHashCache.get(resolved);
    if (cached === nextHash) {
      try {
        await fs.access(resolved);
        return false;
      } catch {
        // File removed externally; fall through and write it
      }
    } else {
      try {
        const existing = await fs.readFile(resolved, 'utf8');
        const existingHash = sha256(existing);
        this.fileHashCache.set(resolved, existingHash);
        if (existingHash === nextHash) {
          return false;
        }
      } catch {
        // File does not exist yet
      }
    }

    await fs.mkdir(path.dirname(resolved), { recursive: true });
    const tmpPath = `${resolved}.${process.pid}.${Date.now()}.${Math.random()
      .toString(36)
      .slice(2, 6)}.tmp`;
    await fs.writeFile(tmpPath, content, 'utf8');
    await fs.rename(tmpPath, resolved);
    this.fileHashCache.set(resolved, nextHash);
    return true;
  }

  private invalidateCacheUnderDir(dir: string): void {
    const resolved = path.resolve(dir);
    for (const key of Array.from(this.fileHashCache.keys())) {
      if (isPathWithinRoot(key, resolved)) {
        this.fileHashCache.delete(key);
      }
    }
    for (const [projId, entry] of Array.from(this.preservedPoolCache.entries())) {
      if (isPathWithinRoot(entry.indexPath, resolved)) {
        this.preservedPoolCache.delete(projId);
      }
    }
  }

  invalidateProjectCache(dir: string): void {
    this.invalidateCacheUnderDir(dir);
  }

  /**
   * Lists all persistence JSON files belonging to a project directory
   * (excluding local binary uploads under assets/sprites/ and assets/fonts/).
   */
  async listProjectPersistenceJsonFiles(
    projectDir: string
  ): Promise<string[]> {
    const resolvedDir = path.resolve(projectDir);
    const files: string[] = [];

    for (const rootFile of ['project.uistudio.json', 'assets.json']) {
      const full = path.join(resolvedDir, rootFile);
      try {
        const st = await fs.stat(full);
        if (st.isFile()) files.push(full);
      } catch {
        // ignore missing
      }
    }

    const [assetJsonFiles, featureFiles, templateFiles, preservedFiles] =
      await Promise.all([
        listTopLevelJsonFiles(path.join(resolvedDir, 'assets')),
        listJsonFilesRecursive(path.join(resolvedDir, 'features')),
        listJsonFilesRecursive(path.join(resolvedDir, 'templates')),
        listJsonFilesRecursive(path.join(resolvedDir, 'preserved')),
      ]);

    files.push(
      ...assetJsonFiles,
      ...featureFiles,
      ...templateFiles,
      ...preservedFiles
    );

    return files.map((f) => path.resolve(f));
  }

  private async measurePersistenceFiles(projectDir: string): Promise<{
    totalBytes: number;
    largestFile: ProjectMigrationFileMetric | null;
    relPaths: string[];
  }> {
    const resolvedDir = path.resolve(projectDir);
    const absFiles = await this.listProjectPersistenceJsonFiles(resolvedDir);
    let totalBytes = 0;
    let largestFile: ProjectMigrationFileMetric | null = null;
    const relPaths: string[] = [];

    for (const abs of absFiles) {
      try {
        const st = await fs.stat(abs);
        const rel = toPosix(path.relative(resolvedDir, abs));
        relPaths.push(rel);
        totalBytes += st.size;
        if (!largestFile || st.size > largestFile.bytes) {
          largestFile = { relPath: rel, bytes: st.size };
        }
      } catch {
        // ignore race
      }
    }

    return { totalBytes, largestFile, relPaths };
  }

  async listProjects(): Promise<ProjectSummary[]> {
    const summariesById = new Map<string, ProjectSummary>();

    if (this.projectsRoot) {
      await this.ensureRoot();
      const rootResolved = path.resolve(this.projectsRoot);

      // 1. Check if projectsRoot itself directly contains a project.uistudio.json
      const directRootSummary = await this.readSummaryFromProjectDir(
        rootResolved,
        false
      );
      if (directRootSummary) {
        this.projectDirById.set(directRootSummary.id, rootResolved);
        summariesById.set(directRootSummary.id, directRootSummary);
      }

      // 2. Scan direct child folders of projectsRoot
      const entries = await fs.readdir(rootResolved, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        if (entry.name.startsWith('_')) continue;
        const childDir = path.join(rootResolved, entry.name);
        const summary = await this.readSummaryFromProjectDir(childDir, false);
        if (summary) {
          this.projectDirById.set(summary.id, path.resolve(childDir));
          summariesById.set(summary.id, summary);
        }
      }
    }

    // 3. Include registered external projects located anywhere on disk
    for (const [extId, extDir] of this.externalDirById.entries()) {
      if (summariesById.has(extId)) continue;
      const isExt =
        !this.projectsRoot ||
        !isPathWithinRoot(extDir, path.resolve(this.projectsRoot));
      const summary = await this.readSummaryFromProjectDir(extDir, isExt);
      if (summary) {
        this.projectDirById.set(summary.id, path.resolve(extDir));
        summariesById.set(summary.id, summary);
      }
    }

    return Array.from(summariesById.values()).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt)
    );
  }

  /**
   * Inspects an arbitrary folder or .uistudio.json file on disk to determine
   * whether it is a single project, a multi-project root, a standalone manifest
   * file, or an empty folder ready to initialize a new project.
   */
  async inspectPath(targetPath: string): Promise<PathInspectionResult> {
    const resolved = path.resolve(targetPath);
    const stat = await fs.stat(resolved);

    if (stat.isFile()) {
      const base = path.basename(resolved).toLowerCase();
      if (base === 'project.uistudio.json') {
        const parentDir = path.dirname(resolved);
        const summary = await this.readSummaryFromProjectDir(
          parentDir,
          !this.projectsRoot ||
            !isPathWithinRoot(parentDir, path.resolve(this.projectsRoot))
        );
        if (!summary) {
          throw new Error(`Invalid Unity UI Studio project file: "${resolved}"`);
        }
        return {
          kind: 'single-project',
          dirPath: parentDir,
          summary,
        };
      }
      // Standalone exported monolithic .uistudio.json manifest file
      const raw = await fs.readFile(resolved, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      const validation = validateProject(parsed);
      if (!validation.success) {
        throw new Error(
          `Invalid Unity UI Studio project file: ${validation.error.issues
            .slice(0, 5)
            .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
            .join('; ')}`
        );
      }
      const project = validation.data as UIStudioProject;
      const dirPath = path.dirname(resolved);
      return {
        kind: 'manifest-file',
        filePath: resolved,
        dirPath,
        project,
        summary: {
          id: project.id,
          name: project.name,
          updatedAt: project.updatedAt,
          featureCount: Object.keys(project.features ?? {}).length,
          screenCount: Object.keys(project.screens ?? {}).length,
          prefabCount: Object.keys(project.prefabs ?? {}).length,
          storageFormat: 'monolithic',
          needsMigration: true,
          projectDir: dirPath,
          isExternal: true,
        },
      };
    }

    if (!stat.isDirectory()) {
      throw new Error(`Path is neither a folder nor a file: "${resolved}"`);
    }

    // 1. Direct project folder (contains project.uistudio.json)
    const isExt =
      !this.projectsRoot ||
      !isPathWithinRoot(resolved, path.resolve(this.projectsRoot));
    const direct = await this.readSummaryFromProjectDir(resolved, isExt);
    if (direct) {
      return {
        kind: 'single-project',
        dirPath: resolved,
        summary: direct,
      };
    }

    // 2. Folder containing project subdirectories
    const entries = await fs.readdir(resolved, { withFileTypes: true });
    const childProjects: ProjectSummary[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('_')) continue;
      const childDir = path.join(resolved, entry.name);
      const childIsExt =
        !this.projectsRoot ||
        !isPathWithinRoot(childDir, path.resolve(this.projectsRoot));
      const summary = await this.readSummaryFromProjectDir(childDir, childIsExt);
      if (summary) {
        childProjects.push(summary);
      }
    }

    if (childProjects.length > 0) {
      childProjects.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      return {
        kind: 'multi-project',
        dirPath: resolved,
        projects: childProjects,
      };
    }

    return {
      kind: 'empty-folder',
      dirPath: resolved,
    };
  }

  // -------------------------------------------------------------------------
  // Sharded-v2 Read Helpers
  // -------------------------------------------------------------------------

  /**
   * Serializes operations per project directory so concurrent writes, backups,
   * and restores never race on `preserved/` blobs or `project.uistudio.json`.
   */
  withProjectLock<T>(
    projectId: string,
    fn: () => Promise<T>,
    explicitDir?: string
  ): Promise<T> {
    const key = path.resolve(explicitDir ?? this.getProjectDir(projectId));
    const prev = this.projectWriteLocks.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const cleanup = next.then(
      () => {
        if (this.projectWriteLocks.get(key) === cleanup) {
          this.projectWriteLocks.delete(key);
        }
      },
      () => {
        if (this.projectWriteLocks.get(key) === cleanup) {
          this.projectWriteLocks.delete(key);
        }
      }
    );
    this.projectWriteLocks.set(key, cleanup);
    return next;
  }

  private withProjectWriteLock<T>(
    projectId: string,
    fn: () => Promise<T>
  ): Promise<T> {
    return this.withProjectLock(projectId, fn);
  }

  /**
   * Captures a consistent point-in-time copy of all JSON persistence files and
   * local binary asset descriptors for a project under its per-project write lock,
   * releasing the lock immediately before heavier backup compression/IO runs.
   */
  async readConsistentProjectSnapshot(
    projectId: string
  ): Promise<ConsistentProjectSnapshotFiles | null> {
    let projectDir = this.getProjectDirIfKnown(projectId);
    if (!projectDir) {
      await this.listProjects();
      projectDir = this.getProjectDirIfKnown(projectId);
    }
    if (!projectDir) return null;

    const resolvedDir = path.resolve(projectDir);
    return await this.withProjectLock(
      projectId,
      async () => {
        const manifestPath = path.join(resolvedDir, 'project.uistudio.json');
        try {
          await fs.access(manifestPath);
        } catch {
          return null;
        }

        const absJsonFiles = await this.listProjectPersistenceJsonFiles(resolvedDir);
        const jsonEntries = await mapWithConcurrency(
          absJsonFiles,
          24,
          async (absPath): Promise<[string, string] | null> => {
            try {
              const rel = toPosix(path.relative(resolvedDir, absPath));
              const content = await fs.readFile(absPath, 'utf8');
              return [rel, content];
            } catch {
              return null;
            }
          }
        );

        const jsonFiles: Record<string, string> = {};
        for (const entry of jsonEntries) {
          if (entry) {
            jsonFiles[entry[0]] = entry[1];
          }
        }

        const localBinaryFiles: LocalBinaryAssetFileInfo[] = [];
        const binarySubdirs = [
          path.join(resolvedDir, 'assets', 'sprites'),
          path.join(resolvedDir, 'assets', 'fonts'),
        ];
        for (const subDir of binarySubdirs) {
          const walk = async (dir: string): Promise<void> => {
            let entries;
            try {
              entries = await fs.readdir(dir, { withFileTypes: true });
            } catch {
              return;
            }
            for (const entry of entries) {
              const full = path.join(dir, entry.name);
              if (entry.isDirectory()) {
                await walk(full);
              } else if (entry.isFile()) {
                try {
                  const st = await fs.stat(full);
                  localBinaryFiles.push({
                    relPath: toPosix(path.relative(resolvedDir, full)),
                    absPath: path.resolve(full),
                    sizeBytes: st.size,
                  });
                } catch {
                  // ignore transient race
                }
              }
            }
          };
          await walk(subDir);
        }

        localBinaryFiles.sort((a, b) => a.relPath.localeCompare(b.relPath));

        return {
          projectId,
          projectDir: resolvedDir,
          jsonFiles,
          localBinaryFiles,
        };
      },
      resolvedDir
    );
  }

  private async readPreservedPool(
    projectId: string,
    preservedIndexFile?: string
  ): Promise<PreservedDataPool> {
    if (!preservedIndexFile) return new PreservedDataPool();
    const indexFull = this.resolveProjectAssetPath(projectId, preservedIndexFile);
    if (!indexFull) return new PreservedDataPool();

    const resolvedIndex = path.resolve(indexFull);
    try {
      const indexStat = await fs.stat(resolvedIndex);
      const cached = this.preservedPoolCache.get(projectId);
      if (
        cached &&
        cached.indexPath === resolvedIndex &&
        cached.indexMtimeMs === indexStat.mtimeMs &&
        cached.indexSize === indexStat.size
      ) {
        let chunksValid = true;
        if (cached.chunks.length > 0) {
          const stats = await Promise.all(
            cached.chunks.map((c) => fs.stat(c.fullPath).catch(() => null))
          );
          for (let i = 0; i < cached.chunks.length; i++) {
            const st = stats[i];
            if (
              !st ||
              st.mtimeMs !== cached.chunks[i].mtimeMs ||
              st.size !== cached.chunks[i].size
            ) {
              chunksValid = false;
              break;
            }
          }
        }
        if (chunksValid) {
          return new PreservedDataPool(cached.pool.blobs);
        }
      }

      const pool = new PreservedDataPool();
      const rawIdx = await fs.readFile(resolvedIndex, 'utf8');
      const idx = JSON.parse(rawIdx) as PreservedPoolIndex;
      const indexDirRel = toPosix(path.dirname(preservedIndexFile));
      const chunks = Array.isArray(idx.chunks) ? idx.chunks : [];
      const chunkMetas: Array<{ fullPath: string; mtimeMs: number; size: number }> = [];
      let failedAnyChunk = false;

      await mapWithConcurrency(chunks, 16, async (chunkFile) => {
        const chunkRel =
          indexDirRel && indexDirRel !== '.'
            ? `${indexDirRel}/${path.basename(chunkFile)}`
            : path.basename(chunkFile);
        const chunkFull = this.resolveProjectAssetPath(projectId, chunkRel);
        if (!chunkFull) {
          failedAnyChunk = true;
          return;
        }
        const resolvedChunk = path.resolve(chunkFull);
        try {
          const [st, rawChunk] = await Promise.all([
            fs.stat(resolvedChunk),
            fs.readFile(resolvedChunk, 'utf8'),
          ]);
          const parsedChunk = JSON.parse(rawChunk) as Record<string, unknown>;
          for (const [k, v] of Object.entries(parsedChunk)) {
            pool.blobs.set(k, v);
          }
          chunkMetas.push({
            fullPath: resolvedChunk,
            mtimeMs: st.mtimeMs,
            size: st.size,
          });
        } catch {
          failedAnyChunk = true;
        }
      });

      if (!failedAnyChunk) {
        this.preservedPoolCache.set(projectId, {
          indexPath: resolvedIndex,
          indexMtimeMs: indexStat.mtimeMs,
          indexSize: indexStat.size,
          chunks: chunkMetas,
          pool: new PreservedDataPool(pool.blobs),
        });
      } else {
        this.preservedPoolCache.delete(projectId);
      }
      return pool;
    } catch {
      this.preservedPoolCache.delete(projectId);
      return new PreservedDataPool();
    }
  }

  private async updatePreservedPoolCacheAfterWrite(
    projectId: string,
    dir: string,
    poolFiles: Map<string, string>,
    pool: PreservedDataPool
  ): Promise<void> {
    const indexAbs = path.resolve(dir, 'preserved/index.json');
    try {
      const indexStat = await fs.stat(indexAbs);
      const chunkPaths = Array.from(poolFiles.keys())
        .filter((r) => r !== 'preserved/index.json')
        .map((r) => path.resolve(dir, r));
      const chunkStats = await Promise.all(
        chunkPaths.map(async (fullPath) => {
          const st = await fs.stat(fullPath);
          return { fullPath, mtimeMs: st.mtimeMs, size: st.size };
        })
      );
      this.preservedPoolCache.set(projectId, {
        indexPath: indexAbs,
        indexMtimeMs: indexStat.mtimeMs,
        indexSize: indexStat.size,
        chunks: chunkStats,
        pool: new PreservedDataPool(pool.blobs),
      });
    } catch {
      this.preservedPoolCache.delete(projectId);
    }
  }

  private async readNodeContainerNodes(
    projectId: string,
    header: ChunkedContainerHeader
  ): Promise<Record<string, CompactObject>> {
    if (header.nodes && typeof header.nodes === 'object') {
      return header.nodes;
    }
    const merged: Record<string, CompactObject> = {};
    const chunkFiles = Array.isArray(header.nodeChunkFiles)
      ? header.nodeChunkFiles
      : [];
    const loadedChunks = await Promise.all(
      chunkFiles.map(async (relPath) => {
        const full = this.resolveProjectAssetPath(projectId, relPath);
        if (!full) return null;
        try {
          const txt = await fs.readFile(full, 'utf8');
          return JSON.parse(txt) as Record<string, CompactObject>;
        } catch {
          return null;
        }
      })
    );
    for (const chunk of loadedChunks) {
      if (!chunk) continue;
      for (const [nodeId, nodeObj] of Object.entries(chunk)) {
        merged[nodeId] = nodeObj;
      }
    }
    return merged;
  }

  private async readJsonChunks<T>(
    projectId: string,
    relPaths: string[] | undefined
  ): Promise<Record<string, T>[]> {
    if (!relPaths || relPaths.length === 0) return [];
    const results = await Promise.all(
      relPaths.map(async (relPath) => {
        const full = this.resolveProjectAssetPath(projectId, relPath);
        if (!full) return null;
        try {
          const txt = await fs.readFile(full, 'utf8');
          return JSON.parse(txt) as Record<string, T>;
        } catch {
          return null;
        }
      })
    );
    return results.filter((r): r is Record<string, T> => r !== null);
  }

  private async loadShardedV1(
    projectId: string,
    projectDir: string,
    manifest: ShardedProjectManifest,
    onProgress?: (progress: ProjectLoadProgress) => void
  ): Promise<UIStudioProject> {
    const screenEntries = Object.entries(manifest.screenFiles ?? {});
    const templateEntries = Object.entries(manifest.templateFiles ?? {});
    const totalParts = 1 + screenEntries.length + templateEntries.length;
    let completedParts = 0;

    const emitPartProgress = (
      stage: ProjectLoadProgress['stage'],
      currentItem?: string
    ) => {
      completedParts += 1;
      const ratio = totalParts > 0 ? completedParts / totalParts : 1;
      const percent = Math.min(98, Math.max(15, Math.round(15 + ratio * 83)));
      onProgress?.({
        stage,
        completed: completedParts,
        total: totalParts,
        percent,
        currentItem,
        screenCount: screenEntries.length,
        templateCount: templateEntries.length,
      });
    };

    const assetsPath = path.join(projectDir, manifest.assetsFile || 'assets.json');
    const assetsPromise = fs
      .readFile(assetsPath, 'utf8')
      .then((txt) => JSON.parse(txt) as UIStudioProject['assets'])
      .catch(() => ({ sprites: {}, fonts: {} } as UIStudioProject['assets']))
      .finally(() =>
        emitPartProgress('assets', manifest.assetsFile || 'assets.json')
      );

    const screensPromise = Promise.all(
      screenEntries.map(async ([screenId, relPath]) => {
        const full = this.resolveProjectAssetPath(projectId, relPath);
        if (!full) {
          emitPartProgress('screens', relPath);
          return null;
        }
        try {
          const txt = await fs.readFile(full, 'utf8');
          const doc = JSON.parse(txt) as ScreenDocument;
          emitPartProgress('screens', doc.name || relPath);
          return [screenId, doc] as const;
        } catch {
          emitPartProgress('screens', relPath);
          return null;
        }
      })
    );

    const templatesPromise = Promise.all(
      templateEntries.map(async ([prefabId, relPath]) => {
        const full = this.resolveProjectAssetPath(projectId, relPath);
        if (!full) {
          emitPartProgress('templates', relPath);
          return null;
        }
        try {
          const txt = await fs.readFile(full, 'utf8');
          const prefab = JSON.parse(txt) as PrefabAsset;
          emitPartProgress('templates', prefab.name || relPath);
          return [prefabId, prefab] as const;
        } catch {
          emitPartProgress('templates', relPath);
          return null;
        }
      })
    );

    const [assets, loadedScreens, loadedTemplates] = await Promise.all([
      assetsPromise,
      screensPromise,
      templatesPromise,
    ]);

    const screens: Record<string, ScreenDocument> = {};
    for (const pair of loadedScreens) {
      if (pair) screens[pair[0]] = pair[1];
    }

    const prefabs: Record<string, PrefabAsset> = {};
    for (const pair of loadedTemplates) {
      if (pair) prefabs[pair[0]] = pair[1];
    }

    onProgress?.({
      stage: 'done',
      completed: totalParts,
      total: totalParts,
      percent: 100,
      screenCount: Object.keys(screens).length,
      templateCount: Object.keys(prefabs).length,
    });

    return {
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
        ...(assets?.spriteAtlases ? { spriteAtlases: assets.spriteAtlases } : {}),
        ...(assets?.tmpStyles ? { tmpStyles: assets.tmpStyles } : {}),
        ...(assets?.favorites ? { favorites: assets.favorites } : {}),
      },
      prefabs,
      features: manifest.features ?? {},
      featureOrder: manifest.featureOrder ?? [],
      screens,
      transitions: manifest.transitions ?? {},
    };
  }

  private async loadShardedV2(
    projectId: string,
    manifest: ShardedV2ProjectManifest,
    onProgress?: (progress: ProjectLoadProgress) => void
  ): Promise<UIStudioProject> {
    const screenEntries = Object.entries(manifest.screenFiles ?? {});
    const templateEntries = Object.entries(manifest.templateFiles ?? {});
    const totalParts = 2 + screenEntries.length + templateEntries.length;
    let completedParts = 0;

    const emitPartProgress = (
      stage: ProjectLoadProgress['stage'],
      currentItem?: string
    ) => {
      completedParts += 1;
      const ratio = totalParts > 0 ? completedParts / totalParts : 1;
      const percent = Math.min(98, Math.max(15, Math.round(15 + ratio * 83)));
      onProgress?.({
        stage,
        completed: completedParts,
        total: totalParts,
        percent,
        currentItem,
        screenCount: screenEntries.length,
        templateCount: templateEntries.length,
      });
    };

    // 1. Load preserved pool + assets shards in parallel
    const poolPromise = this.readPreservedPool(
      projectId,
      manifest.preservedIndexFile
    ).finally(() =>
      emitPartProgress('assets', manifest.preservedIndexFile || 'preserved')
    );

    const assetsPromise = (async () => {
      const af = manifest.assetsFiles ?? { sprites: [], fonts: [], atlases: [] };
      const [spriteChunks, fontChunks, atlasChunks, meta] = await Promise.all([
        this.readJsonChunks<CompactObject>(projectId, af.sprites),
        this.readJsonChunks<CompactObject>(projectId, af.fonts),
        this.readJsonChunks<SpriteAtlasAsset>(projectId, af.atlases),
        (async (): Promise<AssetsMetaPayload | null> => {
          if (!af.meta) return null;
          const full = this.resolveProjectAssetPath(projectId, af.meta);
          if (!full) return null;
          try {
            const txt = await fs.readFile(full, 'utf8');
            return JSON.parse(txt) as AssetsMetaPayload;
          } catch {
            return null;
          }
        })(),
      ]);

      const sprites = hydrateSpritesFromChunks(spriteChunks);
      const fonts = hydrateFontsFromChunks(fontChunks);
      const spriteAtlases = hydrateAtlasesFromChunks(atlasChunks);

      return {
        sprites,
        fonts,
        ...(Object.keys(spriteAtlases).length > 0 ? { spriteAtlases } : {}),
        ...(meta?.tmpStyles && Object.keys(meta.tmpStyles).length > 0
          ? { tmpStyles: meta.tmpStyles }
          : {}),
        ...(meta?.favorites && meta.favorites.length > 0
          ? { favorites: meta.favorites }
          : {}),
      } satisfies UIStudioProject['assets'];
    })().finally(() => emitPartProgress('assets', 'assets/'));

    const [pool, assets] = await Promise.all([poolPromise, assetsPromise]);

    // 2. Load screens (+ sharded alternatives) and templates with bounded concurrency (24)
    const screensPromise = mapWithConcurrency(
      screenEntries,
      24,
      async ([screenId, relPath]) => {
        const full = this.resolveProjectAssetPath(projectId, relPath);
        if (!full) {
          emitPartProgress('screens', relPath);
          return null;
        }
        try {
          const txt = await fs.readFile(full, 'utf8');
          const header = JSON.parse(txt) as ChunkedContainerHeader;
          const rawNodes = await this.readNodeContainerNodes(projectId, header);

          // Load sharded alternatives if present
          const altRelMap = manifest.screenAlternativeFiles?.[screenId];
          let alternatives: Record<string, ScreenAlternative> | undefined;
          if (altRelMap && Object.keys(altRelMap).length > 0) {
            const loadedAlts = await Promise.all(
              Object.entries(altRelMap).map(async ([altId, altRel]) => {
                const altFull = this.resolveProjectAssetPath(projectId, altRel);
                if (!altFull) return null;
                try {
                  const altTxt = await fs.readFile(altFull, 'utf8');
                  const altHeader = JSON.parse(altTxt) as ChunkedContainerHeader;
                  const altRawNodes = await this.readNodeContainerNodes(
                    projectId,
                    altHeader
                  );
                  return [
                    altId,
                    hydrateAlternativeFromShardedV2(altHeader, altRawNodes, pool),
                  ] as const;
                } catch {
                  return null;
                }
              })
            );
            alternatives = {};
            for (const pair of loadedAlts) {
              if (pair) alternatives[pair[0]] = pair[1];
            }
          }

          const doc = hydrateScreenFromShardedV2(
            header,
            rawNodes,
            alternatives,
            pool
          );
          emitPartProgress('screens', doc.name || relPath);
          return [screenId, doc] as const;
        } catch {
          emitPartProgress('screens', relPath);
          return null;
        }
      }
    );

    const templatesPromise = mapWithConcurrency(
      templateEntries,
      24,
      async ([prefabId, relPath]) => {
        const full = this.resolveProjectAssetPath(projectId, relPath);
        if (!full) {
          emitPartProgress('templates', relPath);
          return null;
        }
        try {
          const txt = await fs.readFile(full, 'utf8');
          const header = JSON.parse(txt) as ChunkedContainerHeader;
          const rawNodes = await this.readNodeContainerNodes(projectId, header);
          const prefab = hydratePrefabFromShardedV2(header, rawNodes, pool);
          emitPartProgress('templates', prefab.name || relPath);
          return [prefabId, prefab] as const;
        } catch {
          emitPartProgress('templates', relPath);
          return null;
        }
      }
    );

    const [loadedScreens, loadedTemplates] = await Promise.all([
      screensPromise,
      templatesPromise,
    ]);

    const screens: Record<string, ScreenDocument> = {};
    for (const pair of loadedScreens) {
      if (pair) screens[pair[0]] = pair[1];
    }

    const prefabs: Record<string, PrefabAsset> = {};
    for (const pair of loadedTemplates) {
      if (pair) prefabs[pair[0]] = pair[1];
    }

    onProgress?.({
      stage: 'done',
      completed: totalParts,
      total: totalParts,
      percent: 100,
      screenCount: Object.keys(screens).length,
      templateCount: Object.keys(prefabs).length,
    });

    return {
      schemaVersion: manifest.schemaVersion,
      id: manifest.id,
      name: manifest.name,
      createdAt: manifest.createdAt,
      updatedAt: manifest.updatedAt,
      canvasConfig: manifest.canvasConfig,
      devicePresets: manifest.devicePresets,
      activeDevicePresetId: manifest.activeDevicePresetId,
      ...(manifest.unityLink ? { unityLink: manifest.unityLink } : {}),
      assets,
      prefabs,
      features: manifest.features ?? {},
      featureOrder: manifest.featureOrder ?? [],
      screens,
      transitions: manifest.transitions ?? {},
    };
  }

  private async resolveProjectDirAndManifest(projectId: string): Promise<{
    projectDir: string;
    parsed: AnyProjectManifest;
    storageFormat: ProjectStorageFormat;
  } | null> {
    let projectDir = this.getProjectDirIfKnown(projectId);
    if (!projectDir) {
      await this.listProjects();
      projectDir = this.getProjectDirIfKnown(projectId);
    }
    if (!projectDir) return null;

    const manifestFilePath = path.join(projectDir, 'project.uistudio.json');
    let raw: string;
    try {
      raw = await fs.readFile(manifestFilePath, 'utf8');
    } catch {
      // Directory might have been renamed inside projectsRoot — rescan once
      await this.listProjects();
      const rescannedDir = this.getProjectDirIfKnown(projectId);
      if (!rescannedDir || rescannedDir === projectDir) return null;
      projectDir = rescannedDir;
      try {
        raw = await fs.readFile(
          path.join(projectDir, 'project.uistudio.json'),
          'utf8'
        );
      } catch {
        return null;
      }
    }

    let parsed: AnyProjectManifest;
    try {
      parsed = JSON.parse(raw) as AnyProjectManifest;
    } catch {
      return null;
    }

    const resolvedDir = path.resolve(projectDir);
    this.projectDirById.set(parsed.id || projectId, resolvedDir);
    const storageFormat = detectManifestStorageFormat(parsed);
    return { projectDir: resolvedDir, parsed, storageFormat };
  }

  /**
   * Surgical single-screen load for sharded-v2 (reads ONLY manifest + target screen shard,
   * its node chunks, its alternatives, and cached preserved pool). Falls back to full load
   * for legacy projects. Returns `null` if the project does not exist.
   */
  async loadScreen(
    projectId: string,
    screenId: string
  ): Promise<{ screen: ScreenDocument | null; updatedAt: string } | null> {
    const resolved = await this.resolveProjectDirAndManifest(projectId);
    if (!resolved) return null;

    if (resolved.storageFormat !== 'sharded-v2') {
      const full = await this.loadProject(projectId);
      if (!full) return null;
      return {
        screen: full.screens?.[screenId] ?? null,
        updatedAt: full.updatedAt,
      };
    }

    const manifest = resolved.parsed as ShardedV2ProjectManifest;
    const effectiveId = manifest.id || projectId;
    const relPath = manifest.screenFiles?.[screenId];
    if (!relPath) {
      return { screen: null, updatedAt: manifest.updatedAt };
    }
    const full = this.resolveProjectAssetPath(effectiveId, relPath);
    if (!full) {
      return { screen: null, updatedAt: manifest.updatedAt };
    }

    try {
      const [txt, pool] = await Promise.all([
        fs.readFile(full, 'utf8'),
        this.readPreservedPool(effectiveId, manifest.preservedIndexFile),
      ]);
      const header = JSON.parse(txt) as ChunkedContainerHeader;
      const rawNodes = await this.readNodeContainerNodes(effectiveId, header);

      const altRelMap = manifest.screenAlternativeFiles?.[screenId];
      let alternatives: Record<string, ScreenAlternative> | undefined;
      if (altRelMap && Object.keys(altRelMap).length > 0) {
        const loadedAlts = await Promise.all(
          Object.entries(altRelMap).map(async ([altId, altRel]) => {
            const altFull = this.resolveProjectAssetPath(effectiveId, altRel);
            if (!altFull) return null;
            try {
              const altTxt = await fs.readFile(altFull, 'utf8');
              const altHeader = JSON.parse(altTxt) as ChunkedContainerHeader;
              const altRawNodes = await this.readNodeContainerNodes(
                effectiveId,
                altHeader
              );
              return [
                altId,
                hydrateAlternativeFromShardedV2(altHeader, altRawNodes, pool),
              ] as const;
            } catch {
              return null;
            }
          })
        );
        alternatives = {};
        for (const pair of loadedAlts) {
          if (pair) alternatives[pair[0]] = pair[1];
        }
      }

      const screen = hydrateScreenFromShardedV2(
        header,
        rawNodes,
        alternatives,
        pool
      );
      return { screen, updatedAt: manifest.updatedAt };
    } catch {
      return { screen: null, updatedAt: manifest.updatedAt };
    }
  }

  /**
   * Surgical single-template load for sharded-v2. Returns `null` if project does not exist.
   */
  async loadTemplate(
    projectId: string,
    templateId: string
  ): Promise<{ prefab: PrefabAsset | null; updatedAt: string } | null> {
    const resolved = await this.resolveProjectDirAndManifest(projectId);
    if (!resolved) return null;

    if (resolved.storageFormat !== 'sharded-v2') {
      const full = await this.loadProject(projectId);
      if (!full) return null;
      return {
        prefab: full.prefabs?.[templateId] ?? null,
        updatedAt: full.updatedAt,
      };
    }

    const manifest = resolved.parsed as ShardedV2ProjectManifest;
    const effectiveId = manifest.id || projectId;
    const relPath = manifest.templateFiles?.[templateId];
    if (!relPath) {
      return { prefab: null, updatedAt: manifest.updatedAt };
    }
    const full = this.resolveProjectAssetPath(effectiveId, relPath);
    if (!full) {
      return { prefab: null, updatedAt: manifest.updatedAt };
    }

    try {
      const [txt, pool] = await Promise.all([
        fs.readFile(full, 'utf8'),
        this.readPreservedPool(effectiveId, manifest.preservedIndexFile),
      ]);
      const header = JSON.parse(txt) as ChunkedContainerHeader;
      const rawNodes = await this.readNodeContainerNodes(effectiveId, header);
      const prefab = hydratePrefabFromShardedV2(header, rawNodes, pool);
      return { prefab, updatedAt: manifest.updatedAt };
    } catch {
      return { prefab: null, updatedAt: manifest.updatedAt };
    }
  }

  /**
   * Lightweight assets-only project load for Unity catalog GUID hydration on startup
   * (skips loading all screens, templates, and preserved blobs in sharded-v2 / sharded-v1).
   */
  async loadProjectAssetsOnly(
    projectId: string
  ): Promise<UIStudioProject | null> {
    const resolved = await this.resolveProjectDirAndManifest(projectId);
    if (!resolved) return null;

    if (resolved.storageFormat === 'sharded-v2') {
      const manifest = resolved.parsed as ShardedV2ProjectManifest;
      const effectiveId = manifest.id || projectId;
      const af = manifest.assetsFiles ?? { sprites: [], fonts: [], atlases: [] };
      const [spriteChunks, fontChunks, atlasChunks, meta] = await Promise.all([
        this.readJsonChunks<CompactObject>(effectiveId, af.sprites),
        this.readJsonChunks<CompactObject>(effectiveId, af.fonts),
        this.readJsonChunks<SpriteAtlasAsset>(effectiveId, af.atlases),
        (async (): Promise<AssetsMetaPayload | null> => {
          if (!af.meta) return null;
          const full = this.resolveProjectAssetPath(effectiveId, af.meta);
          if (!full) return null;
          try {
            const txt = await fs.readFile(full, 'utf8');
            return JSON.parse(txt) as AssetsMetaPayload;
          } catch {
            return null;
          }
        })(),
      ]);

      const sprites = hydrateSpritesFromChunks(spriteChunks);
      const fonts = hydrateFontsFromChunks(fontChunks);
      const spriteAtlases = hydrateAtlasesFromChunks(atlasChunks);

      return {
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
        prefabs: {},
        features: manifest.features ?? {},
        featureOrder: manifest.featureOrder ?? [],
        screens: {},
        transitions: manifest.transitions ?? {},
      };
    }

    if (resolved.storageFormat === 'sharded-v1') {
      const manifest = resolved.parsed as ShardedProjectManifest;
      const assetsPath = path.join(
        resolved.projectDir,
        manifest.assetsFile || 'assets.json'
      );
      const assets = await fs
        .readFile(assetsPath, 'utf8')
        .then((txt) => JSON.parse(txt) as UIStudioProject['assets'])
        .catch(() => ({ sprites: {}, fonts: {} } as UIStudioProject['assets']));
      return {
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
          ...(assets?.spriteAtlases ? { spriteAtlases: assets.spriteAtlases } : {}),
          ...(assets?.tmpStyles ? { tmpStyles: assets.tmpStyles } : {}),
          ...(assets?.favorites ? { favorites: assets.favorites } : {}),
        },
        prefabs: {},
        features: manifest.features ?? {},
        featureOrder: manifest.featureOrder ?? [],
        screens: {},
        transitions: manifest.transitions ?? {},
      };
    }

    return await this.loadProject(projectId);
  }

  /**
   * Manifest-only metadata save for sharded-v2 projects (writes ONLY `project.uistudio.json`
   * when transitions, device presets, canvas config, feature metadata, or project name changed).
   */
  async saveProjectMeta(
    projectId: string,
    metaPatch: ProjectMetaPatch
  ): Promise<{ id: string; name: string; updatedAt: string } | null> {
    return this.withProjectWriteLock(projectId, () =>
      this.saveProjectMetaUnlocked(projectId, metaPatch)
    );
  }

  private async saveProjectMetaUnlocked(
    projectId: string,
    metaPatch: ProjectMetaPatch
  ): Promise<{ id: string; name: string; updatedAt: string } | null> {
    const resolved = await this.resolveProjectDirAndManifest(projectId);
    if (!resolved) return null;

    if (resolved.storageFormat !== 'sharded-v2') {
      const full = await this.loadProject(projectId);
      if (!full) return null;
      const merged: UIStudioProject = {
        ...full,
        ...(metaPatch.name !== undefined ? { name: metaPatch.name } : {}),
        ...(metaPatch.canvasConfig !== undefined
          ? { canvasConfig: metaPatch.canvasConfig }
          : {}),
        ...(metaPatch.devicePresets !== undefined
          ? { devicePresets: metaPatch.devicePresets }
          : {}),
        ...(metaPatch.activeDevicePresetId !== undefined
          ? { activeDevicePresetId: metaPatch.activeDevicePresetId }
          : {}),
        ...(metaPatch.unityLink !== undefined && metaPatch.unityLink !== null
          ? { unityLink: metaPatch.unityLink }
          : {}),
        ...(metaPatch.features !== undefined
          ? { features: metaPatch.features }
          : {}),
        ...(metaPatch.featureOrder !== undefined
          ? { featureOrder: metaPatch.featureOrder }
          : {}),
        ...(metaPatch.transitions !== undefined
          ? { transitions: metaPatch.transitions }
          : {}),
        updatedAt: metaPatch.updatedAt || new Date().toISOString(),
      };
      if (metaPatch.unityLink === null) {
        delete merged.unityLink;
      }
      const saved = await this.saveProjectUnlocked(merged);
      return { id: saved.id, name: saved.name, updatedAt: saved.updatedAt };
    }

    const manifest = resolved.parsed as ShardedV2ProjectManifest;
    const nextUpdatedAt = metaPatch.updatedAt || new Date().toISOString();
    const nextManifest: ShardedV2ProjectManifest = {
      ...manifest,
      ...(metaPatch.name !== undefined ? { name: metaPatch.name } : {}),
      ...(metaPatch.canvasConfig !== undefined
        ? { canvasConfig: metaPatch.canvasConfig }
        : {}),
      ...(metaPatch.devicePresets !== undefined
        ? { devicePresets: metaPatch.devicePresets }
        : {}),
      ...(metaPatch.activeDevicePresetId !== undefined
        ? { activeDevicePresetId: metaPatch.activeDevicePresetId }
        : {}),
      ...(metaPatch.unityLink !== undefined && metaPatch.unityLink !== null
        ? { unityLink: metaPatch.unityLink }
        : {}),
      ...(metaPatch.features !== undefined
        ? { features: metaPatch.features }
        : {}),
      ...(metaPatch.featureOrder !== undefined
        ? { featureOrder: metaPatch.featureOrder }
        : {}),
      ...(metaPatch.transitions !== undefined
        ? { transitions: metaPatch.transitions }
        : {}),
      updatedAt: nextUpdatedAt,
    };
    if (metaPatch.unityLink === null) {
      delete nextManifest.unityLink;
    }

    const validation = projectMetaValidationSchema.safeParse(nextManifest);
    if (!validation.success) {
      throw new Error(
        `Project metadata validation failed: ${validation.error.issues
          .map((i) => `${i.path.join('.')}: ${i.message}`)
          .join('; ')}`
      );
    }

    const manifestPath = path.join(resolved.projectDir, 'project.uistudio.json');
    await this.writeTextIfChanged(
      manifestPath,
      stringifyGitFriendlyJson(nextManifest)
    );
    return {
      id: nextManifest.id,
      name: nextManifest.name,
      updatedAt: nextUpdatedAt,
    };
  }

  /**
   * Read-only project load (supports `monolithic`, `sharded-v1`, and `sharded-v2`).
   * Does NOT mutate disk; use `loadProjectWithMigration` when opening a project
   * interactively to automatically migrate legacy projects to `sharded-v2`.
   */
  async loadProject(
    projectId: string,
    onProgress?: (progress: ProjectLoadProgress) => void
  ): Promise<UIStudioProject | null> {
    onProgress?.({
      stage: 'manifest',
      completed: 0,
      total: 1,
      percent: 10,
      currentItem: 'project.uistudio.json',
    });

    const resolved = await this.resolveProjectDirAndManifest(projectId);
    if (!resolved) return null;

    const { projectDir, parsed, storageFormat } = resolved;

    if (storageFormat === 'monolithic') {
      const mono = parsed as UIStudioProject;
      onProgress?.({
        stage: 'done',
        completed: 1,
        total: 1,
        percent: 100,
        screenCount: Object.keys(mono.screens ?? {}).length,
        templateCount: Object.keys(mono.prefabs ?? {}).length,
      });
      return mono;
    }

    if (storageFormat === 'sharded-v1') {
      return await this.loadShardedV1(
        parsed.id || projectId,
        projectDir,
        parsed as ShardedProjectManifest,
        onProgress
      );
    }

    return await this.loadShardedV2(
      parsed.id || projectId,
      parsed as ShardedV2ProjectManifest,
      onProgress
    );
  }

  /**
   * Loads a project and, when `autoMigrate` is true (default) and the project on disk
   * uses a legacy persistence format (`monolithic` or `sharded-v1`), transactionally
   * migrates it to `sharded-v2` with rollback safety and returns the migration report.
   */
  async loadProjectWithMigration(
    projectId: string,
    options?: {
      onProgress?: (progress: ProjectLoadProgress) => void;
      autoMigrate?: boolean;
    }
  ): Promise<LoadProjectWithMigrationResult | null> {
    const resolved = await this.resolveProjectDirAndManifest(projectId);
    if (!resolved) return null;

    const effectiveId = resolved.parsed.id || projectId;
    const autoMigrate = options?.autoMigrate !== false;

    if (autoMigrate && resolved.storageFormat !== 'sharded-v2') {
      const migration = await this.migrateProject(effectiveId, {
        dryRun: false,
        onProgress: options?.onProgress,
      });
      const reloaded = await this.loadProject(effectiveId);
      if (!reloaded) return null;
      return {
        project: reloaded,
        storageFormat: 'sharded-v2',
        ...(migration ? { migration } : {}),
      };
    }

    const project = await this.loadProject(effectiveId, options?.onProgress);
    if (!project) return null;
    return {
      project,
      storageFormat: resolved.storageFormat,
    };
  }

  /**
   * Detects a legacy `monolithic` or `sharded-v1` project and migrates it
   * transactionally to `sharded-v2` (with backup & full rollback on error).
   * Returns `null` if the project is already in `sharded-v2`.
   */
  async migrateProject(
    projectId: string,
    options?: {
      dryRun?: boolean;
      onProgress?: (progress: ProjectLoadProgress) => void;
      /** Test-only hook to simulate a write failure before manifest commit for rollback verification */
      _injectFailureBeforeCommit?: () => void;
    }
  ): Promise<ProjectMigrationReport | null> {
    const resolved = await this.resolveProjectDirAndManifest(projectId);
    if (!resolved) {
      throw new Error(`Project "${projectId}" not found on disk.`);
    }

    if (resolved.storageFormat === 'sharded-v2') {
      return null;
    }

    if (options?.dryRun) {
      return await this.runMigrateProjectInternal(
        projectId,
        resolved.projectDir,
        resolved.parsed.id || projectId,
        resolved.storageFormat,
        options
      );
    }

    const lockKey = path.resolve(resolved.projectDir);
    const existingFlight = this.migrationInFlight.get(lockKey);
    if (existingFlight) {
      await existingFlight;
      return null;
    }

    const task = this.runMigrateProjectInternal(
      projectId,
      resolved.projectDir,
      resolved.parsed.id || projectId,
      resolved.storageFormat,
      options
    );
    this.migrationInFlight.set(lockKey, task);
    try {
      return await task;
    } finally {
      if (this.migrationInFlight.get(lockKey) === task) {
        this.migrationInFlight.delete(lockKey);
      }
    }
  }

  private async runMigrateProjectInternal(
    _requestedProjectId: string,
    projectDir: string,
    effectiveId: string,
    fromFormat: 'monolithic' | 'sharded-v1',
    options?: {
      dryRun?: boolean;
      onProgress?: (progress: ProjectLoadProgress) => void;
      _injectFailureBeforeCommit?: () => void;
    }
  ): Promise<ProjectMigrationReport> {

    // 1. Measure legacy disk footprint before migration
    const beforeMetrics = await this.measurePersistenceFiles(projectDir);

    // 2. Load full project cleanly into memory (preserving original updatedAt)
    const loaded = await this.loadProject(effectiveId, options?.onProgress);
    if (!loaded) {
      throw new Error(`Failed to load legacy project "${effectiveId}" for migration.`);
    }

    const validation = validateProject(loaded);
    if (!validation.success) {
      throw new Error(
        `Cannot migrate invalid project "${loaded.name}": ${validation.error.issues
          .slice(0, 5)
          .map((i) => `${i.path.join('.')}: ${i.message}`)
          .join('; ')}`
      );
    }

    // 3. Plan deterministic sharded-v2 layout
    const planned = planShardedV2Write(
      loaded,
      this.getPathBuilders(),
      this.maxShardBytes
    );

    const plannedRelPaths = new Set(planned.files.keys());
    const obsoleteRelPaths = beforeMetrics.relPaths.filter(
      (rel) => !plannedRelPaths.has(rel)
    );

    const buildReport = (
      bytesAfter: number,
      largestFileAfter: ProjectMigrationFileMetric | null,
      filesWritten: number,
      filesRemoved: number,
      dryRun: boolean
    ): ProjectMigrationReport => {
      const savedBytes = Math.max(0, beforeMetrics.totalBytes - bytesAfter);
      const savedPercent =
        beforeMetrics.totalBytes > 0
          ? Math.round((savedBytes / beforeMetrics.totalBytes) * 1000) / 10
          : 0;
      return {
        projectId: loaded.id,
        projectName: loaded.name,
        projectDir,
        from: fromFormat,
        to: 'sharded-v2',
        bytesBefore: beforeMetrics.totalBytes,
        bytesAfter,
        savedBytes,
        savedPercent,
        largestFileBefore: beforeMetrics.largestFile,
        largestFileAfter,
        prunedUnreferencedUnityAssets: planned.prunedCounts,
        preservedBlobsDeduplicated: planned.preservedBlobsDeduplicated,
        filesRemoved,
        filesWritten,
        ...(dryRun ? { dryRun: true } : {}),
      };
    };

    if (options?.dryRun) {
      return buildReport(
        planned.totalBytes,
        planned.largestFile,
        planned.files.size,
        obsoleteRelPaths.length,
        true
      );
    }

    // 4. Transactional migration with full backup & rollback on failure
    const backupDir = path.join(
      projectDir,
      `.uistudio-migration-backup-${process.pid}-${Date.now()}`
    );
    const originalRelSet = new Set(beforeMetrics.relPaths);
    const newlyCreatedAbsPaths: string[] = [];

    await fs.mkdir(backupDir, { recursive: true });
    try {
      // 4a. Back up all existing persistence JSON files
      for (const rel of beforeMetrics.relPaths) {
        const src = path.join(projectDir, rel);
        const dst = path.join(backupDir, rel);
        await fs.mkdir(path.dirname(dst), { recursive: true });
        await fs.copyFile(src, dst);
      }

      // 4b. Write all sharded-v2 shard files EXCEPT project.uistudio.json first
      let filesWritten = 0;
      const writeShardTasks: Promise<void>[] = [];
      for (const [rel, content] of planned.files.entries()) {
        if (rel === 'project.uistudio.json') continue;
        const abs = path.resolve(projectDir, rel);
        if (!originalRelSet.has(rel)) {
          newlyCreatedAbsPaths.push(abs);
        }
        writeShardTasks.push(
          this.writeTextIfChanged(abs, content).then((wrote) => {
            if (wrote) filesWritten += 1;
          })
        );
      }
      await Promise.all(writeShardTasks);

      // 4c. Optional test failure injection before committing manifest
      if (options?._injectFailureBeforeCommit) {
        options._injectFailureBeforeCommit();
      }

      // 4d. Commit sharded-v2 manifest atomically
      const manifestContent = planned.files.get('project.uistudio.json')!;
      const manifestWrote = await this.writeTextIfChanged(
        path.join(projectDir, 'project.uistudio.json'),
        manifestContent
      );
      if (manifestWrote) filesWritten += 1;

      // 4e. Verify readback integrity before deleting legacy files
      const verified = await this.loadProject(effectiveId);
      if (!verified) {
        throw new Error('Migration verification failed: unable to reload migrated project.');
      }
      const verifyCheck = validateProject(verified);
      if (!verifyCheck.success) {
        throw new Error(
          `Migration verification failed schema check: ${verifyCheck.error.issues
            .slice(0, 3)
            .map((i) => `${i.path.join('.')}: ${i.message}`)
            .join('; ')}`
        );
      }

      // 4f. Clean up obsolete legacy files & prune empty dirs
      let filesRemoved = 0;
      for (const rel of obsoleteRelPaths) {
        const abs = path.resolve(projectDir, rel);
        await fs.rm(abs, { force: true }).catch(() => undefined);
        this.fileHashCache.delete(abs);
        filesRemoved += 1;
      }
      await Promise.all([
        pruneEmptyDirs(path.join(projectDir, 'features'), true),
        pruneEmptyDirs(path.join(projectDir, 'templates'), true),
        pruneEmptyDirs(path.join(projectDir, 'preserved'), false),
        pruneEmptyDirs(path.join(projectDir, 'assets'), true),
      ]);

      // 4g. Remove temporary backup folder now that migration is verified & committed
      await fs.rm(backupDir, { recursive: true, force: true }).catch(() => undefined);
      this.invalidateCacheUnderDir(projectDir);

      const afterMetrics = await this.measurePersistenceFiles(projectDir);
      return buildReport(
        afterMetrics.totalBytes,
        afterMetrics.largestFile,
        filesWritten,
        filesRemoved,
        false
      );
    } catch (err) {
      // Rollback: restore every backed-up file and remove newly created v2-only files
      for (const abs of newlyCreatedAbsPaths) {
        await fs.rm(abs, { force: true }).catch(() => undefined);
      }
      for (const rel of beforeMetrics.relPaths) {
        const src = path.join(backupDir, rel);
        const dst = path.join(projectDir, rel);
        await fs.mkdir(path.dirname(dst), { recursive: true }).catch(() => undefined);
        await fs.copyFile(src, dst).catch(() => undefined);
      }
      await Promise.all([
        pruneEmptyDirs(path.join(projectDir, 'features'), true),
        pruneEmptyDirs(path.join(projectDir, 'templates'), true),
        pruneEmptyDirs(path.join(projectDir, 'preserved'), false),
        pruneEmptyDirs(path.join(projectDir, 'assets'), true),
      ]).catch(() => undefined);
      await fs.rm(backupDir, { recursive: true, force: true }).catch(() => undefined);
      this.invalidateCacheUnderDir(projectDir);
      throw err;
    }
  }

  async saveProjectAtDir(
    project: UIStudioProject,
    targetDir: string
  ): Promise<UIStudioProject> {
    this.registerExternalProject(project.id, targetDir);
    return await this.saveProject(project);
  }

  async saveProject(project: UIStudioProject): Promise<UIStudioProject> {
    return this.withProjectWriteLock(project.id, () =>
      this.saveProjectUnlocked(project)
    );
  }

  private async saveProjectUnlocked(
    project: UIStudioProject
  ): Promise<UIStudioProject> {
    const validation = validateProject(project);
    if (!validation.success) {
      throw new Error(
        `Project validation failed: ${validation.error.issues
          .map((i) => `${i.path.join('.')}: ${i.message}`)
          .join('; ')}`
      );
    }

    const dir = path.resolve(this.getProjectDir(project.id));
    await fs.mkdir(dir, { recursive: true });

    const updated: UIStudioProject = {
      ...project,
      updatedAt: new Date().toISOString(),
    };

    const planned = planShardedV2Write(
      updated,
      this.getPathBuilders(),
      this.maxShardBytes
    );

    const desiredAbsolutePaths = new Set<string>();
    const shardEntries: Array<[string, string]> = [];

    // 1. Write all shard files first (everything except project.uistudio.json) with bounded concurrency
    for (const [relPath, content] of planned.files.entries()) {
      const fullPath = path.resolve(dir, relPath);
      desiredAbsolutePaths.add(fullPath);
      if (relPath === 'project.uistudio.json') continue;
      shardEntries.push([fullPath, content]);
    }
    await mapWithConcurrency(shardEntries, 24, ([fullPath, content]) =>
      this.writeTextIfChanged(fullPath, content)
    );

    // 2. Write lightweight sharded-v2 manifest atomically
    await this.writeTextIfChanged(
      this.getProjectFilePath(updated.id),
      planned.files.get('project.uistudio.json')!
    );

    // Invalidate preserved pool cache so next incremental read sees fresh stat/blobs
    this.preservedPoolCache.delete(updated.id);

    // 3. Remove stale/renamed/deleted JSON files (never touching binary local uploads in assets/sprites/ or assets/fonts/)
    const existingJsonFiles = await this.listProjectPersistenceJsonFiles(dir);
    for (const filePath of existingJsonFiles) {
      const resolved = path.resolve(filePath);
      if (!desiredAbsolutePaths.has(resolved)) {
        await fs.rm(resolved, { force: true }).catch(() => undefined);
        this.fileHashCache.delete(resolved);
      }
    }

    await Promise.all([
      pruneEmptyDirs(path.join(dir, 'features'), true),
      pruneEmptyDirs(path.join(dir, 'templates'), true),
      pruneEmptyDirs(path.join(dir, 'preserved'), false),
      pruneEmptyDirs(path.join(dir, 'assets'), true),
    ]);

    return updated;
  }

  /**
   * Persists newly referenced Unity assets into `assets/*.json` during incremental
   * `saveScreen` / `saveTemplate` without rewriting untouched screens/templates.
   */
  private async mergeExtraReferencedAssetsIntoV2(
    projectId: string,
    dir: string,
    manifest: ShardedV2ProjectManifest,
    extra?: ExtraReferencedAssetsInput
  ): Promise<boolean> {
    if (!extra) return false;
    let changed = false;
    const af = manifest.assetsFiles ?? { sprites: [], fonts: [], atlases: [] };

    if (extra.sprites && extra.sprites.length > 0) {
      const existingChunks = await this.readJsonChunks<CompactObject>(
        projectId,
        af.sprites
      );
      const sprites = hydrateSpritesFromChunks(existingChunks);
      let added = false;
      for (const sp of extra.sprites) {
        if (!sprites[sp.id]) {
          sprites[sp.id] = sp;
          added = true;
        }
      }
      if (added) {
        const oldSet = new Set(af.sprites.map((r) => path.resolve(dir, r)));
        const nextChunks = serializeRecordIntoChunks(
          sprites,
          'assets/sprites',
          this.maxShardBytes,
          (sp) => compactSpriteAsset(sp),
          false
        );
        await Promise.all(
          Array.from(nextChunks.files.entries()).map(([rel, content]) =>
            this.writeTextIfChanged(path.resolve(dir, rel), content)
          )
        );
        const nextSet = new Set(
          nextChunks.relPaths.map((r) => path.resolve(dir, r))
        );
        for (const oldAbs of oldSet) {
          if (!nextSet.has(oldAbs)) {
            await fs.rm(oldAbs, { force: true }).catch(() => undefined);
            this.fileHashCache.delete(oldAbs);
          }
        }
        af.sprites = nextChunks.relPaths;
        changed = true;
      }
    }

    if (extra.fonts && extra.fonts.length > 0) {
      const existingChunks = await this.readJsonChunks<CompactObject>(
        projectId,
        af.fonts
      );
      const fonts = hydrateFontsFromChunks(existingChunks);
      let added = false;
      for (const fn of extra.fonts) {
        if (!fonts[fn.id]) {
          fonts[fn.id] = fn;
          added = true;
        }
      }
      if (added) {
        const oldSet = new Set(af.fonts.map((r) => path.resolve(dir, r)));
        const nextChunks = serializeRecordIntoChunks(
          fonts,
          'assets/fonts',
          this.maxShardBytes,
          (fn) => compactFontAsset(fn),
          false
        );
        await Promise.all(
          Array.from(nextChunks.files.entries()).map(([rel, content]) =>
            this.writeTextIfChanged(path.resolve(dir, rel), content)
          )
        );
        const nextSet = new Set(
          nextChunks.relPaths.map((r) => path.resolve(dir, r))
        );
        for (const oldAbs of oldSet) {
          if (!nextSet.has(oldAbs)) {
            await fs.rm(oldAbs, { force: true }).catch(() => undefined);
            this.fileHashCache.delete(oldAbs);
          }
        }
        af.fonts = nextChunks.relPaths;
        changed = true;
      }
    }

    if (extra.spriteAtlases && extra.spriteAtlases.length > 0) {
      const existingChunks = await this.readJsonChunks<SpriteAtlasAsset>(
        projectId,
        af.atlases
      );
      const atlases = hydrateAtlasesFromChunks(existingChunks);
      let added = false;
      for (const at of extra.spriteAtlases) {
        const existing = atlases[at.id];
        if (!existing) {
          atlases[at.id] = at;
          added = true;
        } else {
          const existingSet = new Set(existing.spriteIds ?? []);
          const missingIds = (at.spriteIds ?? []).filter(
            (sid) => !existingSet.has(sid)
          );
          if (missingIds.length > 0) {
            atlases[at.id] = {
              ...existing,
              spriteIds: [...(existing.spriteIds ?? []), ...missingIds],
            };
            added = true;
          }
        }
      }
      if (added) {
        const oldSet = new Set(af.atlases.map((r) => path.resolve(dir, r)));
        const nextChunks = serializeRecordIntoChunks(
          atlases,
          'assets/atlases',
          this.maxShardBytes,
          (at) => at,
          false
        );
        await Promise.all(
          Array.from(nextChunks.files.entries()).map(([rel, content]) =>
            this.writeTextIfChanged(path.resolve(dir, rel), content)
          )
        );
        const nextSet = new Set(
          nextChunks.relPaths.map((r) => path.resolve(dir, r))
        );
        for (const oldAbs of oldSet) {
          if (!nextSet.has(oldAbs)) {
            await fs.rm(oldAbs, { force: true }).catch(() => undefined);
            this.fileHashCache.delete(oldAbs);
          }
        }
        af.atlases = nextChunks.relPaths;
        changed = true;
      }
    }

    if (changed) {
      manifest.assetsFiles = af;
    }
    return changed;
  }

  private async collectExistingContainerFiles(
    projectId: string,
    headerRelPath?: string
  ): Promise<string[]> {
    if (!headerRelPath) return [];
    const out: string[] = [];
    const headerFull = this.resolveProjectAssetPath(projectId, headerRelPath);
    if (!headerFull) return out;
    out.push(path.resolve(headerFull));
    try {
      const txt = await fs.readFile(headerFull, 'utf8');
      const header = JSON.parse(txt) as ChunkedContainerHeader;
      if (Array.isArray(header.nodeChunkFiles)) {
        for (const chunkRel of header.nodeChunkFiles) {
          const chunkFull = this.resolveProjectAssetPath(projectId, chunkRel);
          if (chunkFull) out.push(path.resolve(chunkFull));
        }
      }
    } catch {
      // ignore missing/unreadable old file
    }
    return out;
  }

  /**
   * Incremental single-screen save: writes ONLY the changed screen JSON file(s),
   * its sharded alternatives, any new preserved blobs, and any newly referenced assets.
   */
  async saveScreen(
    projectId: string,
    screen: ScreenDocument,
    updatedAt?: string,
    extraReferencedAssets?: ExtraReferencedAssetsInput
  ): Promise<{ screen: ScreenDocument; updatedAt: string; relPath: string } | null> {
    return this.withProjectWriteLock(projectId, () =>
      this.saveScreenUnlocked(projectId, screen, updatedAt, extraReferencedAssets)
    );
  }

  private async saveScreenUnlocked(
    projectId: string,
    screen: ScreenDocument,
    updatedAt?: string,
    extraReferencedAssets?: ExtraReferencedAssetsInput
  ): Promise<{ screen: ScreenDocument; updatedAt: string; relPath: string } | null> {
    const validation = screenDocumentSchema.safeParse(screen);
    if (!validation.success) {
      throw new Error(
        `Screen validation failed: ${validation.error.issues
          .map((i) => `${i.path.join('.')}: ${i.message}`)
          .join('; ')}`
      );
    }

    const dir = path.resolve(this.getProjectDir(projectId));
    const manifestPath = this.getProjectFilePath(projectId);
    let raw: string;
    try {
      raw = await fs.readFile(manifestPath, 'utf8');
    } catch {
      return null;
    }

    const parsed = JSON.parse(raw) as AnyProjectManifest;
    const storageFormat = detectManifestStorageFormat(parsed);

    if (storageFormat !== 'sharded-v2') {
      // Legacy monolithic or sharded-v1 project: load full project and upgrade cleanly to sharded-v2
      const full = await this.loadProject(projectId);
      if (!full) return null;
      full.screens[screen.id] = screen;
      if (extraReferencedAssets?.sprites) {
        for (const sp of extraReferencedAssets.sprites) {
          if (!full.assets.sprites[sp.id]) full.assets.sprites[sp.id] = sp;
        }
      }
      if (extraReferencedAssets?.fonts) {
        for (const fn of extraReferencedAssets.fonts) {
          if (!full.assets.fonts[fn.id]) full.assets.fonts[fn.id] = fn;
        }
      }
      if (extraReferencedAssets?.spriteAtlases) {
        full.assets.spriteAtlases = full.assets.spriteAtlases ?? {};
        for (const at of extraReferencedAssets.spriteAtlases) {
          if (!full.assets.spriteAtlases[at.id]) {
            full.assets.spriteAtlases[at.id] = at;
          }
        }
      }
      const saved = await this.saveProjectUnlocked(full);
      const relPath = this.computeScreenRelPath(screen, saved.features);
      return { screen, updatedAt: saved.updatedAt, relPath };
    }

    const manifest = parsed as ShardedV2ProjectManifest;
    const pool = await this.readPreservedPool(
      projectId,
      manifest.preservedIndexFile
    );
    const poolSizeBefore = pool.size;
    const hooks = {
      encodePreservedData: (data: UnityPreservedNodeData) =>
        pool.encodeNodeData(data),
    };

    const prevRelPath = manifest.screenFiles?.[screen.id];
    const prevAltMap = manifest.screenAlternativeFiles?.[screen.id] ?? {};
    const oldFiles = new Set<string>(
      await this.collectExistingContainerFiles(projectId, prevRelPath)
    );
    for (const prevAltRel of Object.values(prevAltMap)) {
      for (const f of await this.collectExistingContainerFiles(
        projectId,
        prevAltRel
      )) {
        oldFiles.add(f);
      }
    }

    const relPath = this.computeScreenRelPath(screen, manifest.features ?? {});
    const { header, nodes } = compactScreenPayload(screen, hooks);
    const nextFileMap = serializeNodeContainer(
      header,
      nodes,
      relPath,
      this.maxShardBytes
    );

    const nextAltRelMap: Record<string, string> = {};
    if (screen.alternatives && Object.keys(screen.alternatives).length > 0) {
      for (const altId of Object.keys(screen.alternatives).sort((a, b) =>
        a.localeCompare(b)
      )) {
        const alt = screen.alternatives[altId];
        const altRel = this.computeAlternativeRelPath(
          screen,
          alt,
          manifest.features ?? {}
        );
        nextAltRelMap[altId] = altRel;
        const compactAlt = compactAlternativePayload(alt, hooks);
        const altFiles = serializeNodeContainer(
          compactAlt.header,
          compactAlt.nodes,
          altRel,
          this.maxShardBytes
        );
        for (const [r, c] of altFiles.entries()) {
          nextFileMap.set(r, c);
        }
      }
    }

    const writtenAbs = new Set<string>();
    await Promise.all(
      Array.from(nextFileMap.entries()).map(([r, content]) => {
        const abs = path.resolve(dir, r);
        writtenAbs.add(abs);
        return this.writeTextIfChanged(abs, content);
      })
    );

    // If new preserved blobs were added, persist updated preserved pool
    if (pool.size > poolSizeBefore) {
      const poolFiles = pool.serializeToFiles(this.maxShardBytes);
      const poolAbsSet = new Set<string>();
      await Promise.all(
        Array.from(poolFiles.entries()).map(([r, content]) => {
          const abs = path.resolve(dir, r);
          poolAbsSet.add(abs);
          return this.writeTextIfChanged(abs, content);
        })
      );
      const existingPoolFiles = await listJsonFilesRecursive(
        path.join(dir, 'preserved')
      );
      for (const f of existingPoolFiles) {
        const abs = path.resolve(f);
        if (!poolAbsSet.has(abs)) {
          await fs.rm(abs, { force: true }).catch(() => undefined);
          this.fileHashCache.delete(abs);
        }
      }
      manifest.preservedIndexFile = 'preserved/index.json';
      await this.updatePreservedPoolCacheAfterWrite(
        projectId,
        dir,
        poolFiles,
        pool
      );
    }

    // Persist any newly referenced Unity catalog assets
    await this.mergeExtraReferencedAssetsIntoV2(
      projectId,
      dir,
      manifest,
      extraReferencedAssets
    );

    // Remove obsolete screen / node chunk / alternative files for this screen
    let removedAny = false;
    for (const oldAbs of oldFiles) {
      if (!writtenAbs.has(oldAbs)) {
        await fs.rm(oldAbs, { force: true }).catch(() => undefined);
        this.fileHashCache.delete(oldAbs);
        removedAny = true;
      }
    }
    if (removedAny) {
      await pruneEmptyDirs(path.join(dir, 'features'), true);
    }

    const nextUpdatedAt = updatedAt || new Date().toISOString();
    manifest.updatedAt = nextUpdatedAt;
    manifest.screenFiles = sortRecordKeys({
      ...(manifest.screenFiles ?? {}),
      [screen.id]: relPath,
    });

    const nextAllAlts = { ...(manifest.screenAlternativeFiles ?? {}) };
    if (Object.keys(nextAltRelMap).length > 0) {
      nextAllAlts[screen.id] = sortRecordKeys(nextAltRelMap);
    } else {
      delete nextAllAlts[screen.id];
    }
    if (Object.keys(nextAllAlts).length > 0) {
      manifest.screenAlternativeFiles = sortRecordKeys(nextAllAlts);
    } else {
      delete manifest.screenAlternativeFiles;
    }

    await this.writeTextIfChanged(
      manifestPath,
      stringifyGitFriendlyJson(manifest)
    );

    return { screen, updatedAt: nextUpdatedAt, relPath };
  }

  /**
   * Incremental single-template save: writes ONLY the changed template JSON file(s),
   * any new preserved blobs, and any newly referenced assets.
   */
  async saveTemplate(
    projectId: string,
    prefab: PrefabAsset,
    updatedAt?: string,
    extraReferencedAssets?: ExtraReferencedAssetsInput
  ): Promise<{ prefab: PrefabAsset; updatedAt: string; relPath: string } | null> {
    return this.withProjectWriteLock(projectId, () =>
      this.saveTemplateUnlocked(projectId, prefab, updatedAt, extraReferencedAssets)
    );
  }

  private async saveTemplateUnlocked(
    projectId: string,
    prefab: PrefabAsset,
    updatedAt?: string,
    extraReferencedAssets?: ExtraReferencedAssetsInput
  ): Promise<{ prefab: PrefabAsset; updatedAt: string; relPath: string } | null> {
    const validation = prefabAssetSchema.safeParse(prefab);
    if (!validation.success) {
      throw new Error(
        `Template validation failed: ${validation.error.issues
          .map((i) => `${i.path.join('.')}: ${i.message}`)
          .join('; ')}`
      );
    }

    const dir = path.resolve(this.getProjectDir(projectId));
    const manifestPath = this.getProjectFilePath(projectId);
    let raw: string;
    try {
      raw = await fs.readFile(manifestPath, 'utf8');
    } catch {
      return null;
    }

    const parsed = JSON.parse(raw) as AnyProjectManifest;
    const storageFormat = detectManifestStorageFormat(parsed);

    if (storageFormat !== 'sharded-v2') {
      const full = await this.loadProject(projectId);
      if (!full) return null;
      full.prefabs[prefab.id] = prefab;
      if (extraReferencedAssets?.sprites) {
        for (const sp of extraReferencedAssets.sprites) {
          if (!full.assets.sprites[sp.id]) full.assets.sprites[sp.id] = sp;
        }
      }
      if (extraReferencedAssets?.fonts) {
        for (const fn of extraReferencedAssets.fonts) {
          if (!full.assets.fonts[fn.id]) full.assets.fonts[fn.id] = fn;
        }
      }
      if (extraReferencedAssets?.spriteAtlases) {
        full.assets.spriteAtlases = full.assets.spriteAtlases ?? {};
        for (const at of extraReferencedAssets.spriteAtlases) {
          if (!full.assets.spriteAtlases[at.id]) {
            full.assets.spriteAtlases[at.id] = at;
          }
        }
      }
      const saved = await this.saveProjectUnlocked(full);
      const relPath = this.computeTemplateRelPath(prefab);
      return { prefab, updatedAt: saved.updatedAt, relPath };
    }

    const manifest = parsed as ShardedV2ProjectManifest;
    const pool = await this.readPreservedPool(
      projectId,
      manifest.preservedIndexFile
    );
    const poolSizeBefore = pool.size;
    const hooks = {
      encodePreservedData: (data: UnityPreservedNodeData) =>
        pool.encodeNodeData(data),
    };

    const prevRelPath = manifest.templateFiles?.[prefab.id];
    const oldFiles = new Set<string>(
      await this.collectExistingContainerFiles(projectId, prevRelPath)
    );

    const relPath = this.computeTemplateRelPath(prefab);
    const { header, nodes } = compactPrefabPayload(prefab, hooks);
    const nextFileMap = serializeNodeContainer(
      header,
      nodes,
      relPath,
      this.maxShardBytes
    );

    const writtenAbs = new Set<string>();
    await Promise.all(
      Array.from(nextFileMap.entries()).map(([r, content]) => {
        const abs = path.resolve(dir, r);
        writtenAbs.add(abs);
        return this.writeTextIfChanged(abs, content);
      })
    );

    if (pool.size > poolSizeBefore) {
      const poolFiles = pool.serializeToFiles(this.maxShardBytes);
      const poolAbsSet = new Set<string>();
      await Promise.all(
        Array.from(poolFiles.entries()).map(([r, content]) => {
          const abs = path.resolve(dir, r);
          poolAbsSet.add(abs);
          return this.writeTextIfChanged(abs, content);
        })
      );
      const existingPoolFiles = await listJsonFilesRecursive(
        path.join(dir, 'preserved')
      );
      for (const f of existingPoolFiles) {
        const abs = path.resolve(f);
        if (!poolAbsSet.has(abs)) {
          await fs.rm(abs, { force: true }).catch(() => undefined);
          this.fileHashCache.delete(abs);
        }
      }
      manifest.preservedIndexFile = 'preserved/index.json';
      await this.updatePreservedPoolCacheAfterWrite(
        projectId,
        dir,
        poolFiles,
        pool
      );
    }

    await this.mergeExtraReferencedAssetsIntoV2(
      projectId,
      dir,
      manifest,
      extraReferencedAssets
    );

    for (const oldAbs of oldFiles) {
      if (!writtenAbs.has(oldAbs)) {
        await fs.rm(oldAbs, { force: true }).catch(() => undefined);
        this.fileHashCache.delete(oldAbs);
      }
    }

    const nextUpdatedAt = updatedAt || new Date().toISOString();
    manifest.updatedAt = nextUpdatedAt;
    manifest.templateFiles = sortRecordKeys({
      ...(manifest.templateFiles ?? {}),
      [prefab.id]: relPath,
    });
    await this.writeTextIfChanged(
      manifestPath,
      stringifyGitFriendlyJson(manifest)
    );

    return { prefab, updatedAt: nextUpdatedAt, relPath };
  }

  async deleteProject(projectId: string, unlinkOnly = false): Promise<void> {
    return this.withProjectWriteLock(projectId, async () => {
      const knownDir = this.getProjectDirIfKnown(projectId);
      this.preservedPoolCache.delete(projectId);
      this.unregisterExternalProject(projectId);
      if (unlinkOnly || !knownDir) return;
      const dir = path.resolve(knownDir);
      await fs.rm(dir, { recursive: true, force: true });
      this.invalidateCacheUnderDir(dir);
    });
  }

  async saveLocalSprite(
    projectId: string,
    filename: string,
    buffer: Buffer,
    spriteId: string
  ): Promise<SpriteAsset> {
    const safeName = sanitizeFilename(filename);
    const relPath = `assets/sprites/${spriteId}_${safeName}`;
    const fullPath = path.join(this.getProjectDir(projectId), relPath);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, buffer);

    const dims = readImageDimensions(buffer) ?? { width: 256, height: 256 };
    const stem = path.basename(filename, path.extname(filename));

    return {
      id: spriteId,
      name: stem,
      path: relPath,
      url: `/api/projects/${encodeURIComponent(projectId)}/file/${relPath}`,
      width: dims.width,
      height: dims.height,
      pixelsPerUnit: 100,
      border: { left: 0, bottom: 0, right: 0, top: 0 },
      pivot: { x: 0.5, y: 0.5 },
      source: 'local',
    };
  }

  async saveLocalFont(
    projectId: string,
    filename: string,
    buffer: Buffer,
    fontId: string
  ): Promise<FontAsset> {
    const safeName = sanitizeFilename(filename);
    const ext = path.extname(filename).toLowerCase();
    const format: FontAsset['format'] =
      ext === '.otf' ? 'otf' : ext === '.woff2' ? 'woff2' : 'ttf';
    const relPath = `assets/fonts/${fontId}_${safeName}`;
    const fullPath = path.join(this.getProjectDir(projectId), relPath);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, buffer);

    const stem = path.basename(filename, ext);
    return {
      id: fontId,
      name: stem,
      familyName: stem.replace(/[^a-zA-Z0-9_-]/g, '_'),
      path: relPath,
      url: `/api/projects/${encodeURIComponent(projectId)}/file/${relPath}`,
      format,
      source: 'local',
    };
  }

  resolveProjectAssetPath(projectId: string, relPath: string): string | null {
    const projectDir = path.resolve(this.getProjectDir(projectId));
    const normalizedRel = normalizeRelativeAssetPath(relPath);
    const resolved = path.resolve(projectDir, normalizedRel);
    if (!isPathWithinRoot(resolved, projectDir)) return null;
    return resolved;
  }
}
