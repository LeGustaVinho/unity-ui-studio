import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  type BackupProjectStatus,
  type BackupSnapshotResult,
  type BackupsOverview,
  buildUnityExportBundle,
  ensureWorkspaceGitignore,
  exportDirectToUnityProject,
  getDefaultWorkspaceConfigPath,
  LocalProjectStore,
  ProjectBackupManager,
  type ProjectMigrationReport,
  type ProjectSummary,
  resolveInitialProjectsRoot,
  resolveLocalPlatformPath,
  type RestoreBackupResult,
  saveWorkspaceConfig,
  UnityCatalogManager,
} from '@unity-ui-studio/bridge-server';
import {
  createBlankProject,
  createId,
  type FontAsset,
  type PrefabAsset,
  type ScreenDocument,
  type SpriteAsset,
  type UIStudioProject,
  type UnityEnvironmentStatus,
  type UnitySyncCatalogSummary,
  type UnitySyncEditorResolution,
  type UnitySyncJobSnapshot,
} from '@unity-ui-studio/schema';
import {
  ambiguousRefError,
  CliError,
  preconditionError,
  refNotFoundError,
} from './errors.js';

export const CLI_CLIENT_ID = `cli_${process.pid}_${Date.now().toString(36)}`;

export interface BackendConnectionOptions {
  bridgeUrl?: string;
  projectsRoot?: string;
  offline?: boolean;
  configFilePath?: string;
}

export interface BridgeHealthInfo {
  ok: boolean;
  service: string;
  workspaceConfigured: boolean;
  projectsRoot: string | null;
  unityEditorConnected: boolean;
  defaultUnityProjectPath: string | null;
  webDistServed?: boolean;
}

export interface CliContextData {
  activeProjectId?: string;
  updatedAt?: string;
}

export function getCliContextPath(configFilePath?: string): string {
  const base = configFilePath
    ? path.dirname(configFilePath)
    : path.dirname(getDefaultWorkspaceConfigPath());
  return path.join(base, 'cli-context.json');
}

export function loadCliContext(configFilePath?: string): CliContextData {
  try {
    const file = getCliContextPath(configFilePath);
    if (!fsSync.existsSync(file)) return {};
    return JSON.parse(fsSync.readFileSync(file, 'utf8')) as CliContextData;
  } catch {
    return {};
  }
}

export async function saveCliContext(
  data: CliContextData,
  configFilePath?: string
): Promise<void> {
  const file = getCliContextPath(configFilePath);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(
    file,
    JSON.stringify({ ...data, updatedAt: new Date().toISOString() }, null, 2),
    'utf8'
  );
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit & { timeoutMs?: number } = {}
): Promise<Response> {
  const { timeoutMs = 15000, ...rest } = init;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...rest,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'X-UIStudio-Client-Id': CLI_CLIENT_ID,
        ...(rest.headers ?? {}),
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function parseHttpJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  if (!res.ok) {
    let message = text || `HTTP ${res.status}`;
    let code = `HTTP_${res.status}`;
    let details: unknown;
    try {
      const parsed = JSON.parse(text) as {
        error?: string;
        code?: string;
        issues?: unknown;
      };
      if (parsed.error) message = parsed.error;
      if (parsed.code) code = parsed.code;
      if (parsed.issues) details = parsed.issues;
    } catch {
      // plain text
    }
    throw new CliError(message, {
      code,
      exitCode: res.status === 412 ? 4 : res.status === 400 ? 3 : 1,
      details,
    });
  }
  return (text ? JSON.parse(text) : {}) as T;
}

export class StudioBackend {
  readonly mode: 'bridge' | 'disk';
  readonly bridgeUrl: string;
  readonly projectsRoot: string | null;
  readonly health: BridgeHealthInfo | null;
  readonly configFilePath?: string;
  private store: LocalProjectStore | null;

  private constructor(init: {
    mode: 'bridge' | 'disk';
    bridgeUrl: string;
    projectsRoot: string | null;
    health: BridgeHealthInfo | null;
    configFilePath?: string;
  }) {
    this.mode = init.mode;
    this.bridgeUrl = init.bridgeUrl;
    this.projectsRoot = init.projectsRoot;
    this.health = init.health;
    this.configFilePath = init.configFilePath;
    this.store = init.projectsRoot
      ? new LocalProjectStore(init.projectsRoot)
      : null;
  }

  static async connect(
    opts: BackendConnectionOptions = {}
  ): Promise<StudioBackend> {
    const defaultPort = process.env.PORT || '4173';
    const bridgeUrl = (
      opts.bridgeUrl ||
      process.env.UISTUDIO_BRIDGE_URL ||
      `http://127.0.0.1:${defaultPort}`
    ).replace(/\/+$/, '');

    // If caller passed explicit --root or --offline, use direct disk mode
    if (opts.offline || opts.projectsRoot) {
      const root = resolveInitialProjectsRoot(
        opts.projectsRoot,
        opts.configFilePath
      );
      return new StudioBackend({
        mode: 'disk',
        bridgeUrl,
        projectsRoot: root,
        health: null,
        configFilePath: opts.configFilePath,
      });
    }

    // Probe running Bridge Server (ECONNREFUSED returns immediately when offline;
    // allow generous timeout for loaded CI runners when the bridge is listening)
    try {
      const res = await fetchWithTimeout(`${bridgeUrl}/api/health`, {
        method: 'GET',
        timeoutMs: opts.bridgeUrl ? 2500 : 1200,
      });
      if (res.ok) {
        const health = (await res.json()) as BridgeHealthInfo;
        if (health?.ok && health.service === 'unity-ui-studio-bridge') {
          return new StudioBackend({
            mode: 'bridge',
            bridgeUrl,
            projectsRoot: health.projectsRoot,
            health,
            configFilePath: opts.configFilePath,
          });
        }
      }
    } catch {
      // Bridge offline -> fall back transparently to direct disk mode
    }

    const root = resolveInitialProjectsRoot(undefined, opts.configFilePath);
    return new StudioBackend({
      mode: 'disk',
      bridgeUrl,
      projectsRoot: root,
      health: null,
      configFilePath: opts.configFilePath,
    });
  }

  private requireStore(): LocalProjectStore {
    if (!this.store) {
      throw preconditionError(
        'Workspace root folder is not configured.',
        'WORKSPACE_NOT_CONFIGURED',
        'Run `uistudio workspace set <absolute-folder-path>` or pass `--root <path>`.'
      );
    }
    return this.store;
  }

  getLocalStore(): LocalProjectStore {
    return this.requireStore();
  }

  async getWorkspace(): Promise<{
    configured: boolean;
    projectsRoot: string | null;
  }> {
    if (this.mode === 'bridge') {
      const res = await fetchWithTimeout(`${this.bridgeUrl}/api/workspace`);
      return await parseHttpJson(res);
    }
    return {
      configured: Boolean(this.projectsRoot),
      projectsRoot: this.projectsRoot,
    };
  }

  async setWorkspaceRoot(
    projectsRoot: string,
    createIfMissing = true
  ): Promise<{ configured: boolean; projectsRoot: string }> {
    const resolvedRes = resolveLocalPlatformPath(projectsRoot);
    if (!resolvedRes.ok) {
      throw new CliError(
        resolvedRes.reason === 'foreign-os'
          ? `Workspace root "${resolvedRes.original}" belongs to another OS and cannot be used here.`
          : 'Workspace root must be an absolute path.',
        {
          code: 'INVALID_WORKSPACE_PATH',
          exitCode: 3,
        }
      );
    }
    const resolved = resolvedRes.resolved;
    if (this.mode === 'bridge') {
      const res = await fetchWithTimeout(`${this.bridgeUrl}/api/workspace`, {
        method: 'PUT',
        body: JSON.stringify({ projectsRoot: resolved, createIfMissing }),
      });
      const data = await parseHttpJson<{
        configured: boolean;
        projectsRoot: string;
      }>(res);
      this.store = new LocalProjectStore(data.projectsRoot);
      return data;
    }

    if (createIfMissing) {
      await fs.mkdir(resolved, { recursive: true });
    }
    await ensureWorkspaceGitignore(resolved).catch(() => undefined);
    await saveWorkspaceConfig(resolved, this.configFilePath);
    this.store = new LocalProjectStore(resolved);
    return { configured: true, projectsRoot: resolved };
  }

  async listProjects(): Promise<ProjectSummary[]> {
    if (this.mode === 'bridge') {
      const res = await fetchWithTimeout(`${this.bridgeUrl}/api/projects`);
      const data = await parseHttpJson<{ projects: ProjectSummary[] }>(res);
      return data.projects;
    }
    return await this.requireStore().listProjects();
  }

  async resolveProjectId(explicitRef?: string): Promise<string> {
    const projects = await this.listProjects();
    const ref =
      explicitRef?.trim() ||
      process.env.UISTUDIO_PROJECT?.trim() ||
      loadCliContext(this.configFilePath).activeProjectId?.trim();

    if (!ref) {
      if (projects.length === 1) {
        return projects[0].id;
      }
      throw preconditionError(
        projects.length === 0
          ? 'No projects found in workspace.'
          : 'Multiple projects exist; specify --project <id|name> or run `uistudio project use <id|name>`.',
        'PROJECT_NOT_SELECTED',
        projects.length > 0
          ? `Available projects: ${projects.map((p) => `${p.name} [${p.id}]`).join(', ')}`
          : 'Run `uistudio project create "<name>"` to create one.'
      );
    }

    const byId = projects.find((p) => p.id === ref);
    if (byId) return byId.id;

    const byName = projects.filter(
      (p) => p.name.toLowerCase() === ref.toLowerCase()
    );
    if (byName.length === 1) return byName[0].id;
    if (byName.length > 1) {
      throw ambiguousRefError(
        'Project',
        ref,
        byName.map((p) => `${p.name} [${p.id}]`)
      );
    }

    throw refNotFoundError(
      'Project',
      ref,
      projects.map((p) => `${p.name} [${p.id}]`)
    );
  }

  private async hydrateUnityCatalogIntoMemory(
    project: UIStudioProject
  ): Promise<void> {
    if (!project.unityLink?.projectPath) return;
    try {
      let summary: UnitySyncCatalogSummary | null = null;
      if (this.mode === 'bridge') {
        const res = await this.getUnityCatalogSummary();
        summary = res.catalog;
      } else if (this.projectsRoot) {
        const mgr = new UnityCatalogManager(
          undefined,
          path.join(this.projectsRoot, '_unity-sync')
        );
        const state = await mgr.loadProjectState(project.unityLink.projectPath, {
          metadataOnly: true,
        });
        if (state.catalog) {
          summary = mgr.getCatalogSummary();
        }
      }
      if (!summary) return;
      const norm = (p: string) =>
        p.trim().replace(/[\\/]+$/, '').toLowerCase();
      if (norm(summary.projectPath) !== norm(project.unityLink.projectPath)) {
        return;
      }
      for (const sp of summary.sprites) {
        if (!project.assets.sprites[sp.id]) {
          project.assets.sprites[sp.id] = sp;
        }
      }
      for (const fn of summary.fonts) {
        if (!project.assets.fonts[fn.id]) {
          project.assets.fonts[fn.id] = fn;
        }
      }
      if (summary.spriteAtlases && summary.spriteAtlases.length > 0) {
        project.assets.spriteAtlases = project.assets.spriteAtlases ?? {};
        for (const at of summary.spriteAtlases) {
          if (!project.assets.spriteAtlases[at.id]) {
            project.assets.spriteAtlases[at.id] = at;
          }
        }
      }
      if (
        summary.tmpStyles &&
        Object.keys(summary.tmpStyles).length > 0 &&
        (!project.assets.tmpStyles ||
          Object.keys(project.assets.tmpStyles).length === 0)
      ) {
        project.assets.tmpStyles = { ...summary.tmpStyles };
      }
    } catch {
      // Optional catalog hydration; ignore if offline or cache absent
    }
  }

  async loadProject(projectId: string): Promise<UIStudioProject> {
    if (this.mode === 'bridge') {
      const res = await fetchWithTimeout(
        `${this.bridgeUrl}/api/projects/${encodeURIComponent(projectId)}?autoMigrate=0`
      );
      const data = await parseHttpJson<{ project: UIStudioProject }>(res);
      await this.hydrateUnityCatalogIntoMemory(data.project);
      return data.project;
    }
    const project = await this.requireStore().loadProject(projectId);
    if (!project) {
      throw refNotFoundError('Project', projectId);
    }
    await this.hydrateUnityCatalogIntoMemory(project);
    return project;
  }

  async migrateProject(
    projectId: string,
    opts?: { dryRun?: boolean }
  ): Promise<{
    alreadyMigrated: boolean;
    migration: ProjectMigrationReport | null;
  }> {
    const dryRun = Boolean(opts?.dryRun);
    if (this.mode === 'bridge') {
      const res = await fetchWithTimeout(
        `${this.bridgeUrl}/api/projects/${encodeURIComponent(projectId)}/migrate`,
        {
          method: 'POST',
          body: JSON.stringify({ dryRun }),
          timeoutMs: 120_000,
        }
      );
      const data = await parseHttpJson<{
        ok: boolean;
        alreadyMigrated: boolean;
        migration: ProjectMigrationReport | null;
      }>(res);
      return {
        alreadyMigrated: data.alreadyMigrated,
        migration: data.migration,
      };
    }
    if (this.projectsRoot && !dryRun) {
      await ensureWorkspaceGitignore(this.projectsRoot).catch(() => undefined);
    }
    const migration = await this.requireStore().migrateProject(projectId, {
      dryRun,
    });
    return {
      alreadyMigrated: migration === null,
      migration,
    };
  }

  async createProject(
    name: string,
    project?: UIStudioProject
  ): Promise<UIStudioProject> {
    const payload = project ?? createBlankProject(name);
    if (this.mode === 'bridge') {
      const res = await fetchWithTimeout(`${this.bridgeUrl}/api/projects`, {
        method: 'POST',
        body: JSON.stringify({ name, project: payload }),
      });
      const data = await parseHttpJson<{ project: UIStudioProject }>(res);
      return data.project;
    }
    return await this.requireStore().saveProject(payload);
  }

  async saveProject(project: UIStudioProject): Promise<UIStudioProject> {
    if (this.mode === 'bridge') {
      const res = await fetchWithTimeout(
        `${this.bridgeUrl}/api/projects/${encodeURIComponent(project.id)}`,
        {
          method: 'PUT',
          body: JSON.stringify({ project }),
        }
      );
      const data = await parseHttpJson<{ project: UIStudioProject }>(res);
      return data.project;
    }
    return await this.requireStore().saveProject(project);
  }

  async saveScreen(
    projectId: string,
    screen: ScreenDocument
  ): Promise<{ screen: ScreenDocument; updatedAt: string; relPath: string }> {
    if (this.mode === 'bridge') {
      const res = await fetchWithTimeout(
        `${this.bridgeUrl}/api/projects/${encodeURIComponent(projectId)}/screens/${encodeURIComponent(screen.id)}`,
        {
          method: 'PUT',
          body: JSON.stringify({ screen }),
        }
      );
      return await parseHttpJson(res);
    }
    const result = await this.requireStore().saveScreen(projectId, screen);
    if (!result) throw refNotFoundError('Project', projectId);
    return result;
  }

  async saveTemplate(
    projectId: string,
    prefab: PrefabAsset
  ): Promise<{ prefab: PrefabAsset; updatedAt: string; relPath: string }> {
    if (this.mode === 'bridge') {
      const res = await fetchWithTimeout(
        `${this.bridgeUrl}/api/projects/${encodeURIComponent(projectId)}/templates/${encodeURIComponent(prefab.id)}`,
        {
          method: 'PUT',
          body: JSON.stringify({ prefab }),
        }
      );
      return await parseHttpJson(res);
    }
    const result = await this.requireStore().saveTemplate(projectId, prefab);
    if (!result) throw refNotFoundError('Project', projectId);
    return result;
  }

  async deleteProject(projectId: string): Promise<void> {
    if (this.mode === 'bridge') {
      const res = await fetchWithTimeout(
        `${this.bridgeUrl}/api/projects/${encodeURIComponent(projectId)}`,
        { method: 'DELETE' }
      );
      await parseHttpJson(res);
      return;
    }
    await this.requireStore().deleteProject(projectId);
  }

  async uploadLocalSprite(
    projectId: string,
    filename: string,
    buffer: Buffer
  ): Promise<SpriteAsset> {
    if (this.mode === 'bridge') {
      const res = await fetchWithTimeout(
        `${this.bridgeUrl}/api/projects/${encodeURIComponent(projectId)}/assets/sprite`,
        {
          method: 'POST',
          body: JSON.stringify({
            filename,
            base64: buffer.toString('base64'),
          }),
        }
      );
      const data = await parseHttpJson<{ sprite: SpriteAsset }>(res);
      return data.sprite;
    }
    const spriteId = createId('spr');
    return await this.requireStore().saveLocalSprite(
      projectId,
      filename,
      buffer,
      spriteId
    );
  }

  async uploadLocalFont(
    projectId: string,
    filename: string,
    buffer: Buffer
  ): Promise<FontAsset> {
    if (this.mode === 'bridge') {
      const res = await fetchWithTimeout(
        `${this.bridgeUrl}/api/projects/${encodeURIComponent(projectId)}/assets/font`,
        {
          method: 'POST',
          body: JSON.stringify({
            filename,
            base64: buffer.toString('base64'),
          }),
        }
      );
      const data = await parseHttpJson<{ font: FontAsset }>(res);
      return data.font;
    }
    const fontId = createId('fnt');
    return await this.requireStore().saveLocalFont(
      projectId,
      filename,
      buffer,
      fontId
    );
  }

  async exportZipBuffer(
    project: UIStudioProject
  ): Promise<{ zipBuffer: Buffer; warnings: string[]; bundledFiles: string[] }> {
    const store = this.requireStore();
    const res = await buildUnityExportBundle(project, store);
    return {
      zipBuffer: res.zipBuffer,
      warnings: res.warnings,
      bundledFiles: res.bundledFiles,
    };
  }

  async exportDirectToUnity(
    project: UIStudioProject,
    unityProjectPath: string,
    targetSubfolder?: string
  ): Promise<{ exportDir: string; manifestPath: string; warnings: string[] }> {
    if (this.mode === 'bridge') {
      const res = await fetchWithTimeout(
        `${this.bridgeUrl}/api/projects/${encodeURIComponent(project.id)}/export/unity`,
        {
          method: 'POST',
          body: JSON.stringify({ project, unityProjectPath, targetSubfolder }),
        }
      );
      return await parseHttpJson(res);
    }
    return await exportDirectToUnityProject(
      project,
      unityProjectPath,
      this.requireStore(),
      targetSubfolder
    );
  }

  async getUnityEnvironment(): Promise<UnityEnvironmentStatus> {
    if (this.mode !== 'bridge') {
      throw preconditionError(
        'Unity environment inspection requires a running Bridge Server (or omit --offline).',
        'BRIDGE_REQUIRED',
        'Start the desktop app or `npm run dev:bridge`.'
      );
    }
    const res = await fetchWithTimeout(`${this.bridgeUrl}/api/unity/environment`);
    return await parseHttpJson(res);
  }

  async startUnitySync(opts: {
    projectPath?: string;
    scanFolders?: string[];
    forceFull?: boolean;
    editorVersionOverride?: string;
  }): Promise<UnitySyncJobSnapshot> {
    if (this.mode !== 'bridge') {
      throw preconditionError(
        'Unity sync requires a running Bridge Server.',
        'BRIDGE_REQUIRED',
        'Start the desktop app or `npm run dev:bridge`.'
      );
    }
    const res = await fetchWithTimeout(`${this.bridgeUrl}/api/unity/sync`, {
      method: 'POST',
      body: JSON.stringify(opts),
    });
    const data = await parseHttpJson<{ job: UnitySyncJobSnapshot }>(res);
    return data.job;
  }

  async getActiveUnitySyncJob(): Promise<UnitySyncJobSnapshot | null> {
    if (this.mode !== 'bridge') {
      throw preconditionError(
        'Unity sync inspection requires a running Bridge Server.',
        'BRIDGE_REQUIRED'
      );
    }
    const res = await fetchWithTimeout(`${this.bridgeUrl}/api/unity/sync/active`);
    const data = await parseHttpJson<{ job: UnitySyncJobSnapshot | null }>(res);
    return data.job ?? null;
  }

  async getUnitySyncJob(jobId: string): Promise<UnitySyncJobSnapshot> {
    if (this.mode !== 'bridge') {
      throw preconditionError(
        'Unity sync inspection requires a running Bridge Server.',
        'BRIDGE_REQUIRED'
      );
    }
    const res = await fetchWithTimeout(
      `${this.bridgeUrl}/api/unity/sync/jobs/${encodeURIComponent(jobId)}`
    );
    const data = await parseHttpJson<{ job: UnitySyncJobSnapshot }>(res);
    return data.job;
  }

  async cancelUnitySyncJob(jobId: string): Promise<boolean> {
    if (this.mode !== 'bridge') {
      throw preconditionError(
        'Unity sync control requires a running Bridge Server.',
        'BRIDGE_REQUIRED'
      );
    }
    const res = await fetchWithTimeout(
      `${this.bridgeUrl}/api/unity/sync/jobs/${encodeURIComponent(jobId)}/cancel`,
      { method: 'POST' }
    );
    const data = await parseHttpJson<{ ok: boolean }>(res);
    return Boolean(data.ok);
  }

  async resolveUnitySyncEditor(
    jobId: string,
    choice: UnitySyncEditorResolution
  ): Promise<UnitySyncJobSnapshot> {
    if (this.mode !== 'bridge') {
      throw preconditionError(
        'Unity sync control requires a running Bridge Server.',
        'BRIDGE_REQUIRED'
      );
    }
    const res = await fetchWithTimeout(
      `${this.bridgeUrl}/api/unity/sync/jobs/${encodeURIComponent(jobId)}/resolve-editor`,
      {
        method: 'POST',
        body: JSON.stringify(choice),
      }
    );
    const data = await parseHttpJson<{ job: UnitySyncJobSnapshot }>(res);
    return data.job;
  }

  async resumeUnitySyncJob(jobId: string): Promise<UnitySyncJobSnapshot> {
    if (this.mode !== 'bridge') {
      throw preconditionError(
        'Unity sync control requires a running Bridge Server.',
        'BRIDGE_REQUIRED'
      );
    }
    const res = await fetchWithTimeout(
      `${this.bridgeUrl}/api/unity/sync/jobs/${encodeURIComponent(jobId)}/resume`,
      { method: 'POST' }
    );
    const data = await parseHttpJson<{ job: UnitySyncJobSnapshot }>(res);
    return data.job;
  }

  async triggerUnityAuthLogin(): Promise<{
    ok: boolean;
    authUrl?: string;
    message?: string;
  }> {
    if (this.mode !== 'bridge') {
      throw preconditionError(
        'Unity auth login requires a running Bridge Server.',
        'BRIDGE_REQUIRED'
      );
    }
    const res = await fetchWithTimeout(`${this.bridgeUrl}/api/unity/auth/login`, {
      method: 'POST',
      timeoutMs: 190_000,
    });
    return await parseHttpJson(res);
  }

  async activateUnityLicense(
    mode: 'entitlement' | 'personal' = 'entitlement'
  ): Promise<{ ok: boolean; message?: string }> {
    if (this.mode !== 'bridge') {
      throw preconditionError(
        'Unity license activation requires a running Bridge Server.',
        'BRIDGE_REQUIRED'
      );
    }
    const res = await fetchWithTimeout(
      `${this.bridgeUrl}/api/unity/license/activate`,
      {
        method: 'POST',
        body: JSON.stringify({ mode }),
        timeoutMs: 70_000,
      }
    );
    return await parseHttpJson(res);
  }

  async getUnityCatalogSummary(): Promise<{
    catalog: UnitySyncCatalogSummary | null;
    unityEditorConnected: boolean;
  }> {
    if (this.mode !== 'bridge') {
      throw preconditionError(
        'Unity catalog requires a running Bridge Server.',
        'BRIDGE_REQUIRED'
      );
    }
    const res = await fetchWithTimeout(
      `${this.bridgeUrl}/api/unity/catalog/summary`
    );
    return await parseHttpJson(res);
  }

  async getUnityCatalogPrefab(
    id: string,
    mode: 'full' | 'preview' = 'full'
  ): Promise<PrefabAsset | null> {
    if (this.mode !== 'bridge') {
      throw preconditionError(
        'Unity catalog prefab lookup requires a running Bridge Server.',
        'BRIDGE_REQUIRED'
      );
    }
    const res = await fetchWithTimeout(
      `${this.bridgeUrl}/api/unity/catalog/prefab/${encodeURIComponent(id)}?mode=${mode}`
    );
    if (res.status === 404) return null;
    const data = await parseHttpJson<{ prefab: PrefabAsset }>(res);
    return data.prefab ?? null;
  }

  private createOfflineBackupManager(): ProjectBackupManager {
    return new ProjectBackupManager({
      getStore: () => this.store,
      getProjectsRoot: () => this.projectsRoot,
      enabled: true,
    });
  }

  async getBackupsOverview(): Promise<BackupsOverview> {
    if (this.mode === 'bridge') {
      const res = await fetchWithTimeout(`${this.bridgeUrl}/api/backups`);
      return await parseHttpJson<BackupsOverview>(res);
    }
    return await this.createOfflineBackupManager().listBackedUpProjects();
  }

  async listProjectBackups(projectId: string): Promise<BackupProjectStatus> {
    if (this.mode === 'bridge') {
      const res = await fetchWithTimeout(
        `${this.bridgeUrl}/api/projects/${encodeURIComponent(projectId)}/backups`
      );
      return await parseHttpJson<BackupProjectStatus>(res);
    }
    return await this.createOfflineBackupManager().listSnapshots(projectId);
  }

  async createProjectBackup(
    projectId: string,
    force = true
  ): Promise<{ result: BackupSnapshotResult; status: BackupProjectStatus }> {
    if (this.mode === 'bridge') {
      const res = await fetchWithTimeout(
        `${this.bridgeUrl}/api/projects/${encodeURIComponent(projectId)}/backups`,
        {
          method: 'POST',
          body: JSON.stringify({ force }),
        }
      );
      const data = await parseHttpJson<{
        result: BackupSnapshotResult;
        status: BackupProjectStatus;
      }>(res);
      return { result: data.result, status: data.status };
    }
    this.requireStore();
    const mgr = this.createOfflineBackupManager();
    const result = await mgr.createSnapshot(projectId, {
      trigger: 'manual',
      force,
    });
    const status = await mgr.listSnapshots(projectId);
    return { result, status };
  }

  async restoreProjectBackup(
    projectId: string,
    snapshotId: string,
    options?: { targetDir?: string; createPreRestoreBackup?: boolean }
  ): Promise<{ restore: RestoreBackupResult; backupStatus: BackupProjectStatus }> {
    if (this.mode === 'bridge') {
      const res = await fetchWithTimeout(
        `${this.bridgeUrl}/api/projects/${encodeURIComponent(
          projectId
        )}/backups/${encodeURIComponent(snapshotId)}/restore`,
        {
          method: 'POST',
          body: JSON.stringify({
            ...(options?.targetDir ? { targetDir: options.targetDir } : {}),
            createPreRestoreBackup: options?.createPreRestoreBackup !== false,
          }),
        }
      );
      const data = await parseHttpJson<{
        restore: RestoreBackupResult;
        backupStatus: BackupProjectStatus;
      }>(res);
      return { restore: data.restore, backupStatus: data.backupStatus };
    }
    const mgr = this.createOfflineBackupManager();
    const restore = await mgr.restoreSnapshot(projectId, snapshotId, options);
    const backupStatus = await mgr.listSnapshots(restore.projectId);
    return { restore, backupStatus };
  }
}

export async function readJsonInput(opts: {
  file?: string;
  json?: string;
  stdin?: boolean;
}): Promise<unknown> {
  let raw: string;
  if (opts.json !== undefined) {
    raw = opts.json;
  } else if (opts.file && opts.file !== '-') {
    raw = await fs.readFile(path.resolve(opts.file), 'utf8');
  } else if (opts.stdin || opts.file === '-' || !process.stdin.isTTY) {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    raw = Buffer.concat(chunks).toString('utf8');
  } else {
    throw new CliError('No JSON input provided. Pass --file <path>, --json <str>, or pipe stdin.', {
      code: 'MISSING_INPUT',
      exitCode: 3,
    });
  }

  try {
    return JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch (err) {
    throw new CliError(
      `Invalid JSON input: ${err instanceof Error ? err.message : String(err)}`,
      { code: 'INVALID_JSON', exitCode: 3 }
    );
  }
}
