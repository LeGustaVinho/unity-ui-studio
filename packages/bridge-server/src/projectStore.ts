import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  createStarterProject,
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
}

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

  constructor(private readonly projectsRoot: string) {}

  async ensureRoot(): Promise<void> {
    await fs.mkdir(this.projectsRoot, { recursive: true });
  }

  getProjectDir(projectId: string): string {
    const safeId = sanitizeFilename(projectId);
    return path.join(this.projectsRoot, safeId);
  }

  getProjectFilePath(projectId: string): string {
    return path.join(this.getProjectDir(projectId), 'project.uistudio.json');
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
    await this.ensureRoot();
    const entries = await fs.readdir(this.projectsRoot, { withFileTypes: true });
    const summaries: ProjectSummary[] = [];

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith('_')) continue;
      const jsonPath = path.join(
        this.projectsRoot,
        entry.name,
        'project.uistudio.json'
      );
      try {
        const raw = await fs.readFile(jsonPath, 'utf8');
        const parsed = JSON.parse(raw) as
          | ShardedProjectManifest
          | UIStudioProject;
        const isSharded =
          (parsed as ShardedProjectManifest).storageFormat === 'sharded-v1';
        const screenCount = isSharded
          ? Object.keys((parsed as ShardedProjectManifest).screenFiles ?? {}).length
          : Object.keys((parsed as UIStudioProject).screens ?? {}).length;
        const prefabCount = isSharded
          ? Object.keys((parsed as ShardedProjectManifest).templateFiles ?? {}).length
          : Object.keys((parsed as UIStudioProject).prefabs ?? {}).length;

        summaries.push({
          id: parsed.id,
          name: parsed.name,
          updatedAt: parsed.updatedAt,
          featureCount: Object.keys(parsed.features ?? {}).length,
          screenCount,
          prefabCount,
          storageFormat: isSharded ? 'sharded-v1' : 'monolithic',
        });
      } catch {
        // skip non-project directories
      }
    }

    if (summaries.length === 0) {
      const starter = createStarterProject('UI Prototype');
      await this.saveProject(starter);
      return [
        {
          id: starter.id,
          name: starter.name,
          updatedAt: starter.updatedAt,
          featureCount: Object.keys(starter.features).length,
          screenCount: Object.keys(starter.screens).length,
          prefabCount: Object.keys(starter.prefabs).length,
          storageFormat: 'sharded-v1',
        },
      ];
    }

    return summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async loadProject(projectId: string): Promise<UIStudioProject | null> {
    const projectDir = this.getProjectDir(projectId);
    let raw: string;
    try {
      raw = await fs.readFile(this.getProjectFilePath(projectId), 'utf8');
    } catch {
      return null;
    }

    let parsed: ShardedProjectManifest | UIStudioProject;
    try {
      parsed = JSON.parse(raw) as ShardedProjectManifest | UIStudioProject;
    } catch {
      return null;
    }

    // Legacy monolithic project.uistudio.json — return directly (will upgrade on next save)
    if ((parsed as ShardedProjectManifest).storageFormat !== 'sharded-v1') {
      return parsed as UIStudioProject;
    }

    const manifest = parsed as ShardedProjectManifest;

    // Load assets.json + all screen files + all template files in parallel
    const assetsPath = path.join(projectDir, manifest.assetsFile || 'assets.json');
    const assetsPromise = fs
      .readFile(assetsPath, 'utf8')
      .then((txt) => JSON.parse(txt) as UIStudioProject['assets'])
      .catch(() => ({ sprites: {}, fonts: {} } as UIStudioProject['assets']));

    const screenEntries = Object.entries(manifest.screenFiles ?? {});
    const screensPromise = Promise.all(
      screenEntries.map(async ([screenId, relPath]) => {
        const full = this.resolveProjectAssetPath(projectId, relPath);
        if (!full) return null;
        try {
          const txt = await fs.readFile(full, 'utf8');
          const doc = JSON.parse(txt) as ScreenDocument;
          return [screenId, doc] as const;
        } catch {
          return null;
        }
      })
    );

    const templateEntries = Object.entries(manifest.templateFiles ?? {});
    const templatesPromise = Promise.all(
      templateEntries.map(async ([prefabId, relPath]) => {
        const full = this.resolveProjectAssetPath(projectId, relPath);
        if (!full) return null;
        try {
          const txt = await fs.readFile(full, 'utf8');
          const prefab = JSON.parse(txt) as PrefabAsset;
          return [prefabId, prefab] as const;
        } catch {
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

  async deleteProject(projectId: string): Promise<void> {
    const dir = path.resolve(this.getProjectDir(projectId));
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
