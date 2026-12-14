import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  FontAsset,
  PrefabAsset,
  prefabAssetSchema,
  ScreenDocument,
  screenDocumentSchema,
  SpriteAsset,
  UIStudioProject,
  validateProject,
} from '@unity-ui-studio/schema';
import { readImageDimensions } from './metaParser.js';
import {
  isPathWithinRoot,
  normalizeRelativeAssetPath,
} from './unityPathUtils.js';

export interface ProjectSummary {
  id: string;
  name: string;
  updatedAt: string;
  featureCount: number;
  screenCount: number;
  prefabCount: number;
  storageFormat?: 'sharded-v1' | 'monolithic';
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

export class LocalProjectStore {
  private readonly fileHashCache = new Map<string, string>();
  private readonly projectDirById = new Map<string, string>();
  private readonly externalDirById = new Map<string, string>();

  constructor(
    private readonly projectsRoot: string | null,
    externalProjectDirs?: Record<string, string>
  ) {
    if (externalProjectDirs) {
      this.setExternalProjectDirs(externalProjectDirs);
    }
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
      const parsed = JSON.parse(raw) as ShardedProjectManifest | UIStudioProject;
      if (!parsed || typeof parsed.id !== 'string' || !parsed.id.trim()) {
        return null;
      }
      const isSharded =
        (parsed as ShardedProjectManifest).storageFormat === 'sharded-v1';
      const screenCount = isSharded
        ? Object.keys((parsed as ShardedProjectManifest).screenFiles ?? {}).length
        : Object.keys((parsed as UIStudioProject).screens ?? {}).length;
      const prefabCount = isSharded
        ? Object.keys((parsed as ShardedProjectManifest).templateFiles ?? {}).length
        : Object.keys((parsed as UIStudioProject).prefabs ?? {}).length;

      return {
        id: parsed.id,
        name: parsed.name || path.basename(dirPath),
        updatedAt: parsed.updatedAt || new Date().toISOString(),
        featureCount: Object.keys(parsed.features ?? {}).length,
        screenCount,
        prefabCount,
        storageFormat: isSharded ? 'sharded-v1' : 'monolithic',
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

  private computeTemplateRelPath(prefab: PrefabAsset): string {
    const safeName = sanitizeSegment(prefab.name, 'Template');
    const safeId = sanitizeSegment(prefab.id, 'prefab');
    return toPosix(path.join('templates', `${safeName}__${safeId}.json`));
  }

  private async writeTextIfChanged(fullPath: string, content: string): Promise<boolean> {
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
    const tmpPath = `${resolved}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmpPath, content, 'utf8');
    await fs.rename(tmpPath, resolved);
    this.fileHashCache.set(resolved, nextHash);
    return true;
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
      const isExt = !this.projectsRoot || !isPathWithinRoot(extDir, path.resolve(this.projectsRoot));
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
          !this.projectsRoot || !isPathWithinRoot(parentDir, path.resolve(this.projectsRoot))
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
      !this.projectsRoot || !isPathWithinRoot(resolved, path.resolve(this.projectsRoot));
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

  async loadProject(
    projectId: string,
    onProgress?: (progress: ProjectLoadProgress) => void
  ): Promise<UIStudioProject | null> {
    let projectDir = this.getProjectDirIfKnown(projectId);
    if (!projectDir) {
      await this.listProjects();
      projectDir = this.getProjectDirIfKnown(projectId);
    }
    if (!projectDir) return null;

    const manifestFilePath = path.join(projectDir, 'project.uistudio.json');
    onProgress?.({
      stage: 'manifest',
      completed: 0,
      total: 1,
      percent: 10,
      currentItem: 'project.uistudio.json',
    });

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

    let parsed: ShardedProjectManifest | UIStudioProject;
    try {
      parsed = JSON.parse(raw) as ShardedProjectManifest | UIStudioProject;
    } catch {
      return null;
    }

    this.projectDirById.set(parsed.id || projectId, path.resolve(projectDir));

    // Legacy monolithic project.uistudio.json — return directly (will upgrade on next save)
    if ((parsed as ShardedProjectManifest).storageFormat !== 'sharded-v1') {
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

    const manifest = parsed as ShardedProjectManifest;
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

    // Load assets.json + all screen files + all template files in parallel
    const assetsPath = path.join(projectDir, manifest.assetsFile || 'assets.json');
    const assetsPromise = fs
      .readFile(assetsPath, 'utf8')
      .then((txt) => JSON.parse(txt) as UIStudioProject['assets'])
      .catch(() => ({ sprites: {}, fonts: {} } as UIStudioProject['assets']))
      .finally(() => emitPartProgress('assets', manifest.assetsFile || 'assets.json'));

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
        ...(assets?.favorites ? { favorites: assets.favorites } : {}),
      },
      prefabs,
      features: manifest.features ?? {},
      featureOrder: manifest.featureOrder ?? [],
      screens,
      transitions: manifest.transitions ?? {},
    };
  }

  async saveProjectAtDir(
    project: UIStudioProject,
    targetDir: string
  ): Promise<UIStudioProject> {
    this.registerExternalProject(project.id, targetDir);
    return await this.saveProject(project);
  }

  async saveProject(project: UIStudioProject): Promise<UIStudioProject> {
    const validation = validateProject(project);
    if (!validation.success) {
      throw new Error(
        `Project validation failed: ${validation.error.issues
          .map((i) => `${i.path.join('.')}: ${i.message}`)
          .join('; ')}`
      );
    }

    const dir = this.getProjectDir(project.id);
    await fs.mkdir(dir, { recursive: true });

    const updated: UIStudioProject = {
      ...project,
      updatedAt: new Date().toISOString(),
    };

    const screenFiles: Record<string, string> = {};
    const templateFiles: Record<string, string> = {};
    const desiredAbsolutePaths = new Set<string>();

    // 1. Write each Screen / Popup into its own JSON file under features/<FeatureName>/
    const writeTasks: Promise<unknown>[] = [];
    for (const [screenId, screen] of Object.entries(updated.screens ?? {})) {
      const relPath = this.computeScreenRelPath(screen, updated.features ?? {});
      screenFiles[screenId] = relPath;
      const fullPath = path.resolve(dir, relPath);
      desiredAbsolutePaths.add(fullPath);
      writeTasks.push(
        this.writeTextIfChanged(fullPath, JSON.stringify(screen, null, 2) + '\n')
      );
    }

    // 2. Write each Template / Prefab into its own JSON file under templates/
    for (const [prefabId, prefab] of Object.entries(updated.prefabs ?? {})) {
      const relPath = this.computeTemplateRelPath(prefab);
      templateFiles[prefabId] = relPath;
      const fullPath = path.resolve(dir, relPath);
      desiredAbsolutePaths.add(fullPath);
      writeTasks.push(
        this.writeTextIfChanged(fullPath, JSON.stringify(prefab, null, 2) + '\n')
      );
    }

    // 3. Write assets.json
    const assetsFile = 'assets.json';
    const assetsFullPath = path.resolve(dir, assetsFile);
    writeTasks.push(
      this.writeTextIfChanged(
        assetsFullPath,
        JSON.stringify(updated.assets, null, 2) + '\n'
      )
    );

    await Promise.all(writeTasks);

    // 4. Write lightweight sharded project.uistudio.json manifest
    const manifest: ShardedProjectManifest = {
      storageFormat: 'sharded-v1',
      schemaVersion: updated.schemaVersion,
      id: updated.id,
      name: updated.name,
      createdAt: updated.createdAt,
      updatedAt: updated.updatedAt,
      canvasConfig: updated.canvasConfig,
      devicePresets: updated.devicePresets,
      activeDevicePresetId: updated.activeDevicePresetId,
      ...(updated.unityLink ? { unityLink: updated.unityLink } : {}),
      features: updated.features,
      featureOrder: updated.featureOrder,
      transitions: updated.transitions,
      assetsFile,
      screenFiles: sortRecordKeys(screenFiles),
      templateFiles: sortRecordKeys(templateFiles),
    };

    await this.writeTextIfChanged(
      this.getProjectFilePath(updated.id),
      JSON.stringify(manifest, null, 2) + '\n'
    );

    // 5. Remove stale/renamed/deleted screen & template JSON files
    const [existingFeatureFiles, existingTemplateFiles] = await Promise.all([
      listJsonFilesRecursive(path.join(dir, 'features')),
      listJsonFilesRecursive(path.join(dir, 'templates')),
    ]);
    for (const filePath of [...existingFeatureFiles, ...existingTemplateFiles]) {
      const resolved = path.resolve(filePath);
      if (!desiredAbsolutePaths.has(resolved)) {
        await fs.rm(resolved, { force: true }).catch(() => undefined);
        this.fileHashCache.delete(resolved);
      }
    }
    await pruneEmptyDirs(path.join(dir, 'features'), true);
    await pruneEmptyDirs(path.join(dir, 'templates'), true);

    return updated;
  }

  /**
   * Incremental single-screen save: writes ONLY the changed screen JSON file and
   * updates the lightweight manifest timestamp / path mapping (no 40 MB rewrites).
   */
  async saveScreen(
    projectId: string,
    screen: ScreenDocument,
    updatedAt?: string
  ): Promise<{ screen: ScreenDocument; updatedAt: string; relPath: string } | null> {
    const validation = screenDocumentSchema.safeParse(screen);
    if (!validation.success) {
      throw new Error(
        `Screen validation failed: ${validation.error.issues
          .map((i) => `${i.path.join('.')}: ${i.message}`)
          .join('; ')}`
      );
    }

    const dir = this.getProjectDir(projectId);
    const manifestPath = this.getProjectFilePath(projectId);
    let raw: string;
    try {
      raw = await fs.readFile(manifestPath, 'utf8');
    } catch {
      return null;
    }

    const parsed = JSON.parse(raw) as ShardedProjectManifest | UIStudioProject;
    if ((parsed as ShardedProjectManifest).storageFormat !== 'sharded-v1') {
      // Legacy monolithic project: upgrade seamlessly to sharded format
      const full = parsed as UIStudioProject;
      full.screens[screen.id] = screen;
      const saved = await this.saveProject(full);
      const relPath = this.computeScreenRelPath(screen, saved.features);
      return { screen, updatedAt: saved.updatedAt, relPath };
    }

    const manifest = parsed as ShardedProjectManifest;
    const relPath = this.computeScreenRelPath(screen, manifest.features ?? {});
    const fullPath = path.resolve(dir, relPath);
    const prevRelPath = manifest.screenFiles?.[screen.id];

    await this.writeTextIfChanged(fullPath, JSON.stringify(screen, null, 2) + '\n');

    if (prevRelPath && prevRelPath !== relPath) {
      const prevFull = this.resolveProjectAssetPath(projectId, prevRelPath);
      if (prevFull) {
        await fs.rm(prevFull, { force: true }).catch(() => undefined);
        this.fileHashCache.delete(path.resolve(prevFull));
      }
      await pruneEmptyDirs(path.join(dir, 'features'), true);
    }

    const nextUpdatedAt = updatedAt || new Date().toISOString();
    manifest.updatedAt = nextUpdatedAt;
    manifest.screenFiles = sortRecordKeys({
      ...(manifest.screenFiles ?? {}),
      [screen.id]: relPath,
    });
    await this.writeTextIfChanged(
      manifestPath,
      JSON.stringify(manifest, null, 2) + '\n'
    );

    return { screen, updatedAt: nextUpdatedAt, relPath };
  }

  /**
   * Incremental single-template save: writes ONLY the changed template JSON file
   * and updates the lightweight manifest timestamp / path mapping.
   */
  async saveTemplate(
    projectId: string,
    prefab: PrefabAsset,
    updatedAt?: string
  ): Promise<{ prefab: PrefabAsset; updatedAt: string; relPath: string } | null> {
    const validation = prefabAssetSchema.safeParse(prefab);
    if (!validation.success) {
      throw new Error(
        `Template validation failed: ${validation.error.issues
          .map((i) => `${i.path.join('.')}: ${i.message}`)
          .join('; ')}`
      );
    }

    const dir = this.getProjectDir(projectId);
    const manifestPath = this.getProjectFilePath(projectId);
    let raw: string;
    try {
      raw = await fs.readFile(manifestPath, 'utf8');
    } catch {
      return null;
    }

    const parsed = JSON.parse(raw) as ShardedProjectManifest | UIStudioProject;
    if ((parsed as ShardedProjectManifest).storageFormat !== 'sharded-v1') {
      const full = parsed as UIStudioProject;
      full.prefabs[prefab.id] = prefab;
      const saved = await this.saveProject(full);
      const relPath = this.computeTemplateRelPath(prefab);
      return { prefab, updatedAt: saved.updatedAt, relPath };
    }

    const manifest = parsed as ShardedProjectManifest;
    const relPath = this.computeTemplateRelPath(prefab);
    const fullPath = path.resolve(dir, relPath);
    const prevRelPath = manifest.templateFiles?.[prefab.id];

    await this.writeTextIfChanged(fullPath, JSON.stringify(prefab, null, 2) + '\n');

    if (prevRelPath && prevRelPath !== relPath) {
      const prevFull = this.resolveProjectAssetPath(projectId, prevRelPath);
      if (prevFull) {
        await fs.rm(prevFull, { force: true }).catch(() => undefined);
        this.fileHashCache.delete(path.resolve(prevFull));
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
      JSON.stringify(manifest, null, 2) + '\n'
    );

    return { prefab, updatedAt: nextUpdatedAt, relPath };
  }

  async deleteProject(projectId: string, unlinkOnly = false): Promise<void> {
    const knownDir = this.getProjectDirIfKnown(projectId);
    this.unregisterExternalProject(projectId);
    if (unlinkOnly || !knownDir) return;
    const dir = path.resolve(knownDir);
    await fs.rm(dir, { recursive: true, force: true });
    for (const key of Array.from(this.fileHashCache.keys())) {
      if (key.startsWith(dir)) {
        this.fileHashCache.delete(key);
      }
    }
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
