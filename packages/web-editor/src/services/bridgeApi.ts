import {
  DevicePreset,
  FontAsset,
  PrefabAsset,
  ScreenDocument,
  SpriteAsset,
  SpriteAtlasAsset,
  UIStudioProject,
  UnityEnvironmentStatus,
  UnityPrefabSummary,
  UnitySyncCatalog,
  UnitySyncCatalogSummary,
  UnitySyncEditorResolution,
  UnitySyncJobSnapshot,
} from '@unity-ui-studio/schema';
import { getLocale, t } from '../i18n';

export type {
  UnityEnvironmentStatus,
  UnityPrefabSummary,
  UnitySyncCatalogSummary,
  UnitySyncEditorResolution,
  UnitySyncJobSnapshot,
};

export interface RecentProjectEntry {
  id: string;
  name: string;
  dirPath: string;
  lastOpenedAt: string;
}

export interface BridgeHealth {
  ok: boolean;
  workspaceConfigured: boolean;
  projectsRoot: string | null;
  unityEditorConnected: boolean;
  defaultUnityProjectPath: string | null;
  defaultUnityScanFolders?: string[] | null;
  recentProjects?: RecentProjectEntry[];
  savedDevicePresets?: DevicePreset[];
}

export interface WorkspaceConfigResponse {
  ok?: boolean;
  configured: boolean;
  projectsRoot: string | null;
  defaultUnityProjectPath?: string | null;
  defaultUnityScanFolders?: string[] | null;
  projects?: BridgeProjectSummary[];
  recentProjects?: RecentProjectEntry[];
  savedDevicePresets?: DevicePreset[];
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

export interface ReferencedAssetsPayload {
  sprites?: SpriteAsset[];
  fonts?: FontAsset[];
  spriteAtlases?: SpriteAtlasAsset[];
}

export interface BridgeProjectSummary {
  id: string;
  name: string;
  updatedAt: string;
  featureCount: number;
  screenCount: number;
  prefabCount: number;
  storageFormat?: 'sharded-v2' | 'sharded-v1' | 'monolithic';
  needsMigration?: boolean;
  projectDir?: string;
  isExternal?: boolean;
}

export type OpenProjectPathResponse =
  | {
      kind: 'opened';
      project: UIStudioProject;
      projectDir: string;
      projects: BridgeProjectSummary[];
      recentProjects: RecentProjectEntry[];
      migration?: ProjectMigrationReport;
    }
  | {
      kind: 'multi-project';
      dirPath: string;
      projects: BridgeProjectSummary[];
    }
  | {
      kind: 'empty-folder';
      dirPath: string;
    };

export interface LoadProjectResponse {
  project: UIStudioProject;
  projectDir?: string;
  recentProjects?: RecentProjectEntry[];
  migration?: ProjectMigrationReport;
}

export class BridgeApiError extends Error {
  status: number;
  details: string[];

  constructor(message: string, status: number, details: string[] = []) {
    super(message);
    this.name = 'BridgeApiError';
    this.status = status;
    this.details = details;
  }
}

async function parseErrorResponse(res: Response): Promise<BridgeApiError> {
  const raw = await res.text().catch(() => '');
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as {
        error?: string;
        issues?: { path?: (string | number)[]; message?: string }[];
      };
      if (parsed && typeof parsed.error === 'string') {
        const details = Array.isArray(parsed.issues)
          ? parsed.issues.slice(0, 10).map((iss) => {
              const p = Array.isArray(iss.path) ? iss.path.join('.') : '';
              const msg = iss.message ?? t('bridge.invalidValue');
              return p ? `${p}: ${msg}` : msg;
            })
          : [];
        return new BridgeApiError(parsed.error, res.status, details);
      }
    } catch {
      // plain text response
    }
  }
  if (res.status === 413) {
    return new BridgeApiError(t('bridge.payloadTooLarge'), 413);
  }
  if (res.status >= 500) {
    return new BridgeApiError(
      raw || t('bridge.internalError', { status: res.status }),
      res.status
    );
  }
  return new BridgeApiError(raw || res.statusText || `HTTP ${res.status}`, res.status);
}

export const BRIDGE_CLIENT_ID = `web_${Date.now().toString(36)}_${Math.random()
  .toString(36)
  .slice(2, 8)}`;

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        'Accept-Language': getLocale(),
        'X-UIStudio-Client-Id': BRIDGE_CLIENT_ID,
        ...(init?.headers ?? {}),
      },
    });
  } catch (err) {
    throw new BridgeApiError(t('bridge.cannotReach'), 0, [
      err instanceof Error ? err.message : String(err),
    ]);
  }
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return (await res.json()) as T;
}

async function fetchJsonWithProgress<T>(
  url: string,
  init?: RequestInit,
  onDownloadProgress?: (receivedBytes: number, totalBytes: number) => void
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        'Accept-Language': getLocale(),
        'X-UIStudio-Client-Id': BRIDGE_CLIENT_ID,
        ...(init?.headers ?? {}),
      },
    });
  } catch (err) {
    throw new BridgeApiError(t('bridge.cannotReach'), 0, [
      err instanceof Error ? err.message : String(err),
    ]);
  }
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  const totalBytes = Number(res.headers.get('Content-Length') ?? 0);
  if (!onDownloadProgress || !res.body) {
    return (await res.json()) as T;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let received = 0;
  let lastReportTs = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      received += value.byteLength;
      text += decoder.decode(value, { stream: true });
      const now = performance.now();
      if (now - lastReportTs >= 60) {
        lastReportTs = now;
        onDownloadProgress(received, totalBytes);
      }
    }
  }
  onDownloadProgress(received, totalBytes);
  text += decoder.decode();
  return JSON.parse(text) as T;
}

export const bridgeApi = {
  async checkHealth(): Promise<BridgeHealth | null> {
    try {
      return await fetchJson<BridgeHealth>('/api/health');
    } catch {
      return null;
    }
  },

  async getWorkspace(): Promise<WorkspaceConfigResponse> {
    return await fetchJson<WorkspaceConfigResponse>('/api/workspace');
  },

  async setWorkspaceRoot(
    projectsRoot: string,
    createIfMissing = true
  ): Promise<WorkspaceConfigResponse> {
    return await fetchJson<WorkspaceConfigResponse>('/api/workspace', {
      method: 'PUT',
      body: JSON.stringify({ projectsRoot, createIfMissing }),
    });
  },

  async saveWorkspaceUnityLink(
    projectPath: string,
    scanFolders?: string[]
  ): Promise<{ ok: boolean; projectPath: string | null; scanFolders: string[] | null }> {
    return await fetchJson('/api/workspace/unity-link', {
      method: 'PUT',
      body: JSON.stringify({ projectPath, scanFolders }),
    });
  },

  async listProjects(): Promise<BridgeProjectSummary[]> {
    const res = await fetchJson<{ projects: BridgeProjectSummary[] }>(
      '/api/projects'
    );
    return res.projects;
  },

  async loadProject(id: string): Promise<UIStudioProject> {
    const res = await fetchJson<LoadProjectResponse>(
      `/api/projects/${encodeURIComponent(id)}`
    );
    return res.project;
  },

  async loadProjectWithProgress(
    id: string,
    opts?: {
      loadId?: string;
      onDownloadProgress?: (receivedBytes: number, totalBytes: number) => void;
    }
  ): Promise<LoadProjectResponse> {
    const qs = opts?.loadId ? `?loadId=${encodeURIComponent(opts.loadId)}` : '';
    return await fetchJsonWithProgress<LoadProjectResponse>(
      `/api/projects/${encodeURIComponent(id)}${qs}`,
      undefined,
      opts?.onDownloadProgress
    );
  },

  async openProjectAtPath(
    targetPath: string,
    opts?: {
      loadId?: string;
      createIfEmpty?: boolean;
      projectName?: string;
      onDownloadProgress?: (receivedBytes: number, totalBytes: number) => void;
    }
  ): Promise<OpenProjectPathResponse> {
    return await fetchJsonWithProgress<OpenProjectPathResponse>(
      '/api/projects/open-path',
      {
        method: 'POST',
        body: JSON.stringify({
          path: targetPath,
          loadId: opts?.loadId,
          createIfEmpty: Boolean(opts?.createIfEmpty),
          projectName: opts?.projectName,
        }),
      },
      opts?.onDownloadProgress
    );
  },

  async getRecentProjects(): Promise<RecentProjectEntry[]> {
    const res = await fetchJson<{ recentProjects: RecentProjectEntry[] }>(
      '/api/workspace/recent'
    );
    return res.recentProjects ?? [];
  },

  async clearRecentProjects(): Promise<void> {
    await fetchJson<{ ok: boolean }>('/api/workspace/recent', {
      method: 'DELETE',
    });
  },

  async getSavedDevicePresets(): Promise<DevicePreset[]> {
    const res = await fetchJson<{ savedDevicePresets: DevicePreset[] }>(
      '/api/workspace/device-presets'
    );
    return res.savedDevicePresets ?? [];
  },

  async saveUserDevicePresets(presets: DevicePreset[]): Promise<DevicePreset[]> {
    const res = await fetchJson<{ ok: boolean; savedDevicePresets: DevicePreset[] }>(
      '/api/workspace/device-presets',
      {
        method: 'PUT',
        body: JSON.stringify({ presets }),
      }
    );
    return res.savedDevicePresets ?? [];
  },

  async loadScreen(
    projectId: string,
    screenId: string
  ): Promise<{ screen: ScreenDocument; updatedAt: string }> {
    return await fetchJson<{ screen: ScreenDocument; updatedAt: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/screens/${encodeURIComponent(screenId)}`
    );
  },

  async loadTemplate(
    projectId: string,
    templateId: string
  ): Promise<{ prefab: PrefabAsset; updatedAt: string }> {
    return await fetchJson<{ prefab: PrefabAsset; updatedAt: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/templates/${encodeURIComponent(templateId)}`
    );
  },

  async createProject(
    name: string,
    project?: UIStudioProject,
    targetDir?: string
  ): Promise<{
    project: UIStudioProject;
    projectDir?: string;
    recentProjects?: RecentProjectEntry[];
  }> {
    return await fetchJson<{
      project: UIStudioProject;
      projectDir?: string;
      recentProjects?: RecentProjectEntry[];
    }>('/api/projects', {
      method: 'POST',
      body: JSON.stringify({
        name,
        project,
        ...(targetDir ? { targetDir } : {}),
      }),
    });
  },

  async saveProject(project: UIStudioProject): Promise<UIStudioProject> {
    const res = await fetchJson<{ project: UIStudioProject }>(
      `/api/projects/${encodeURIComponent(project.id)}`,
      {
        method: 'PUT',
        body: JSON.stringify({ project }),
      }
    );
    return res.project;
  },

  /** Fast full-project save that requests a tiny `{ ok, id, updatedAt }` ack instead of echoing multi-MB JSON back */
  async saveProjectAck(
    project: UIStudioProject
  ): Promise<{ ok: boolean; id: string; updatedAt: string }> {
    return await fetchJson<{ ok: boolean; id: string; updatedAt: string }>(
      `/api/projects/${encodeURIComponent(project.id)}?ack=1`,
      {
        method: 'PUT',
        body: JSON.stringify({ project }),
      }
    );
  },

  /** Lightweight manifest-only incremental save (features, transitions, canvasConfig, devicePresets, unityLink) */
  async saveProjectMeta(
    projectId: string,
    meta: Partial<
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
      >
    >
  ): Promise<{ ok: boolean; updatedAt: string }> {
    return await fetchJson<{ ok: boolean; updatedAt: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/meta`,
      {
        method: 'PUT',
        body: JSON.stringify({ meta }),
      }
    );
  },

  /** Reads machine-local editor UI state (e.g., viewport-hidden GameObjects) stored in `<projectDir>/_editor-state.json`. */
  async getProjectEditorState(projectId: string): Promise<{
    version: number;
    exists?: boolean;
    updatedAt?: string | null;
    hiddenNodesByView: Record<string, Record<string, true>>;
  }> {
    return await fetchJson<{
      version: number;
      exists?: boolean;
      updatedAt?: string | null;
      hiddenNodesByView: Record<string, Record<string, true>>;
    }>(`/api/projects/${encodeURIComponent(projectId)}/editor-state`);
  },

  /** Saves machine-local editor UI state (gitignored sidecar, never mutates project JSON or Unity SetActive). */
  async saveProjectEditorState(
    projectId: string,
    state: { hiddenNodesByView: Record<string, Record<string, true>> },
    options?: { keepalive?: boolean }
  ): Promise<{ ok: boolean }> {
    return await fetchJson<{ ok: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/editor-state`,
      {
        method: 'PUT',
        body: JSON.stringify(state),
        ...(options?.keepalive ? { keepalive: true } : {}),
      }
    );
  },

  async migrateProject(
    projectId: string,
    dryRun = false
  ): Promise<{
    ok: boolean;
    alreadyMigrated: boolean;
    migration: ProjectMigrationReport | null;
  }> {
    return await fetchJson<{
      ok: boolean;
      alreadyMigrated: boolean;
      migration: ProjectMigrationReport | null;
    }>(`/api/projects/${encodeURIComponent(projectId)}/migrate`, {
      method: 'POST',
      body: JSON.stringify({ dryRun }),
    });
  },

  async saveScreen(
    projectId: string,
    screen: ScreenDocument,
    updatedAt?: string,
    referencedAssets?: ReferencedAssetsPayload
  ): Promise<{ ok: boolean; updatedAt: string; relPath: string }> {
    return await fetchJson<{ ok: boolean; updatedAt: string; relPath: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/screens/${encodeURIComponent(screen.id)}`,
      {
        method: 'PUT',
        body: JSON.stringify({
          screen,
          updatedAt,
          ...(referencedAssets ? { referencedAssets } : {}),
        }),
      }
    );
  },

  async saveTemplate(
    projectId: string,
    prefab: PrefabAsset,
    updatedAt?: string,
    referencedAssets?: ReferencedAssetsPayload
  ): Promise<{ ok: boolean; updatedAt: string; relPath: string }> {
    return await fetchJson<{ ok: boolean; updatedAt: string; relPath: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/templates/${encodeURIComponent(prefab.id)}`,
      {
        method: 'PUT',
        body: JSON.stringify({
          prefab,
          updatedAt,
          ...(referencedAssets ? { referencedAssets } : {}),
        }),
      }
    );
  },

  async deleteProject(id: string, unlinkOnly = false): Promise<void> {
    const qs = unlinkOnly ? '?unlinkOnly=1' : '';
    await fetchJson<{ ok: boolean }>(
      `/api/projects/${encodeURIComponent(id)}${qs}`,
      {
        method: 'DELETE',
      }
    );
  },

  async uploadSprite(
    projectId: string,
    filename: string,
    base64: string
  ): Promise<SpriteAsset> {
    const res = await fetchJson<{ sprite: SpriteAsset }>(
      `/api/projects/${encodeURIComponent(projectId)}/assets/sprite`,
      {
        method: 'POST',
        body: JSON.stringify({ filename, base64 }),
      }
    );
    return res.sprite;
  },

  async uploadFont(
    projectId: string,
    filename: string,
    base64: string
  ): Promise<FontAsset> {
    const res = await fetchJson<{ font: FontAsset }>(
      `/api/projects/${encodeURIComponent(projectId)}/assets/font`,
      {
        method: 'POST',
        body: JSON.stringify({ filename, base64 }),
      }
    );
    return res.font;
  },

  async getUnityEnvironment(): Promise<UnityEnvironmentStatus> {
    return await fetchJson<UnityEnvironmentStatus>('/api/unity/environment');
  },

  async getActiveUnitySyncJob(): Promise<{ job: UnitySyncJobSnapshot | null }> {
    return await fetchJson<{ job: UnitySyncJobSnapshot | null }>(
      '/api/unity/sync/active'
    );
  },

  async startUnitySync(
    projectPath: string,
    scanFolders: string[],
    options?: { forceFull?: boolean; editorVersionOverride?: string }
  ): Promise<UnitySyncJobSnapshot> {
    const res = await fetchJson<{ job: UnitySyncJobSnapshot }>(
      '/api/unity/sync',
      {
        method: 'POST',
        body: JSON.stringify({
          projectPath,
          scanFolders,
          forceFull: Boolean(options?.forceFull),
          editorVersionOverride: options?.editorVersionOverride,
          locale: getLocale(),
        }),
      }
    );
    return res.job;
  },

  async getUnitySyncJob(jobId: string): Promise<UnitySyncJobSnapshot> {
    const res = await fetchJson<{ job: UnitySyncJobSnapshot }>(
      `/api/unity/sync/jobs/${encodeURIComponent(jobId)}`
    );
    return res.job;
  },

  async cancelUnitySyncJob(jobId: string): Promise<boolean> {
    const res = await fetchJson<{ ok: boolean }>(
      `/api/unity/sync/jobs/${encodeURIComponent(jobId)}/cancel`,
      { method: 'POST' }
    );
    return res.ok;
  },

  async resolveUnitySyncEditor(
    jobId: string,
    choice: UnitySyncEditorResolution
  ): Promise<UnitySyncJobSnapshot> {
    const res = await fetchJson<{ job: UnitySyncJobSnapshot }>(
      `/api/unity/sync/jobs/${encodeURIComponent(jobId)}/resolve-editor`,
      {
        method: 'POST',
        body: JSON.stringify(choice),
      }
    );
    return res.job;
  },

  async resumeUnitySyncJob(jobId: string): Promise<UnitySyncJobSnapshot> {
    const res = await fetchJson<{ job: UnitySyncJobSnapshot }>(
      `/api/unity/sync/jobs/${encodeURIComponent(jobId)}/resume`,
      { method: 'POST' }
    );
    return res.job;
  },

  async startUnityAuthLogin(): Promise<{
    ok: boolean;
    authUrl?: string;
    message?: string;
  }> {
    return await fetchJson('/api/unity/auth/login', { method: 'POST' });
  },

  async activateUnityLicense(
    mode: 'entitlement' | 'personal' = 'entitlement'
  ): Promise<{ ok: boolean; message?: string }> {
    return await fetchJson('/api/unity/license/activate', {
      method: 'POST',
      body: JSON.stringify({ mode }),
    });
  },

  async getUnityCatalogSummary(): Promise<{
    catalog: UnitySyncCatalogSummary | null;
    unityEditorConnected: boolean;
  }> {
    return await fetchJson('/api/unity/catalog/summary');
  },

  async getUnityCatalogPrefab(
    id: string,
    mode: 'full' | 'preview' = 'full'
  ): Promise<PrefabAsset | null> {
    try {
      const res = await fetchJson<{ prefab: PrefabAsset }>(
        `/api/unity/catalog/prefab/${encodeURIComponent(id)}?mode=${mode}`
      );
      return res.prefab ?? null;
    } catch {
      return null;
    }
  },

  async getUnityCatalog(): Promise<{
    catalog: UnitySyncCatalog | null;
    unityEditorConnected: boolean;
  }> {
    return await fetchJson('/api/unity/catalog');
  },

  async downloadZipBundle(
    project: UIStudioProject,
    onProgress?: (percent: number, stage: string) => void
  ): Promise<Blob> {
    onProgress?.(20, t('bridge.sendingToBridge'));
    let res: Response;
    try {
      res = await fetch(
        `/api/projects/${encodeURIComponent(project.id)}/export/zip`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept-Language': getLocale(),
          },
          body: JSON.stringify({ project }),
        }
      );
    } catch (err) {
      throw new BridgeApiError(t('bridge.cannotReachZip'), 0, [
        err instanceof Error ? err.message : String(err),
      ]);
    }
    if (!res.ok) {
      throw await parseErrorResponse(res);
    }

    const totalBytes = Number(res.headers.get('Content-Length') ?? 0);
    if (!res.body || !totalBytes) {
      onProgress?.(80, t('bridge.downloadingZip'));
      const blob = await res.blob();
      onProgress?.(100, t('bridge.bundleReady'));
      return blob;
    }

    const reader = res.body.getReader();
    const chunks: BlobPart[] = [];
    let received = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.byteLength;
        const pct = Math.min(98, 40 + Math.round((received / totalBytes) * 58));
        onProgress?.(
          pct,
          t('bridge.downloadingBundleProgress', {
            received: (received / 1024).toFixed(0),
            total: (totalBytes / 1024).toFixed(0),
          })
        );
      }
    }
    onProgress?.(100, t('bridge.bundleReady'));
    return new Blob(chunks, { type: 'application/zip' });
  },

  async exportDirectToUnity(
    project: UIStudioProject,
    unityProjectPath: string,
    targetSubfolder?: string
  ): Promise<{ exportDir: string; manifestPath: string; warnings: string[] }> {
    return await fetchJson(
      `/api/projects/${encodeURIComponent(project.id)}/export/unity`,
      {
        method: 'POST',
        body: JSON.stringify({ project, unityProjectPath, targetSubfolder }),
      }
    );
  },

  async getAgentPluginStatus(params?: {
    mode?: 'auto' | 'plugin' | 'skills';
    scope?: 'user' | 'project';
  }): Promise<AgentPluginStatusReport> {
    const qs = new URLSearchParams();
    if (params?.mode) qs.set('mode', params.mode);
    if (params?.scope) qs.set('scope', params.scope);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return await fetchJson<AgentPluginStatusReport>(
      `/api/agent-plugins/status${suffix}`
    );
  },

  async installAgentPlugins(params?: {
    targets?: AgentTargetId[] | 'auto' | 'all';
    mode?: 'auto' | 'plugin' | 'skills';
    scope?: 'user' | 'project';
  }): Promise<AgentInstallBatchResponse> {
    return await fetchJson<AgentInstallBatchResponse>(
      '/api/agent-plugins/install',
      {
        method: 'POST',
        body: JSON.stringify(params ?? { targets: 'auto' }),
      }
    );
  },

  async uninstallAgentPlugins(params: {
    targets: AgentTargetId[] | 'all';
    mode?: 'auto' | 'plugin' | 'skills';
    scope?: 'user' | 'project';
  }): Promise<AgentInstallBatchResponse> {
    return await fetchJson<AgentInstallBatchResponse>(
      '/api/agent-plugins/uninstall',
      {
        method: 'POST',
        body: JSON.stringify(params),
      }
    );
  },

  async getWhatsNew(force = false): Promise<{ notice: WhatsNewNotice | null }> {
    const suffix = force ? '?force=1' : '';
    return await fetchJson<{ notice: WhatsNewNotice | null }>(
      `/api/app/whats-new${suffix}`
    );
  },

  async dismissWhatsNew(): Promise<{ ok: boolean }> {
    return await fetchJson<{ ok: boolean }>('/api/app/whats-new/dismiss', {
      method: 'POST',
    });
  },

  async renderImage(
    params: ImageRenderApiRequest,
    signal?: AbortSignal
  ): Promise<ImageRenderApiResponse> {
    let res: Response;
    try {
      res = await fetch('/api/render/image', {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          'Accept-Language': getLocale(),
          'X-UIStudio-Client-Id': BRIDGE_CLIENT_ID,
        },
        body: JSON.stringify(params),
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      throw new BridgeApiError(t('bridge.cannotReach'), 0, [
        err instanceof Error ? err.message : String(err),
      ]);
    }
    if (!res.ok) {
      throw await parseErrorResponse(res);
    }
    const blob = await res.blob();
    const width = Number(res.headers.get('X-UIStudio-Width') ?? 0);
    const height = Number(res.headers.get('X-UIStudio-Height') ?? 0);
    const scale = Number(res.headers.get('X-UIStudio-Scale') ?? 1);
    const nodeCount = Number(res.headers.get('X-UIStudio-Node-Count') ?? 0);
    return { blob, width, height, scale, nodeCount };
  },

  async getBackupsOverview(): Promise<BackupsOverviewResponse> {
    return await fetchJson<BackupsOverviewResponse>('/api/backups');
  },

  async listProjectBackups(projectId: string): Promise<BackupProjectStatusResponse> {
    return await fetchJson<BackupProjectStatusResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/backups`
    );
  },

  async createProjectBackup(
    projectId: string,
    force = true
  ): Promise<{ ok: boolean; status: BackupProjectStatusResponse }> {
    return await fetchJson<{ ok: boolean; status: BackupProjectStatusResponse }>(
      `/api/projects/${encodeURIComponent(projectId)}/backups`,
      {
        method: 'POST',
        body: JSON.stringify({ force }),
      }
    );
  },

  async restoreProjectBackup(
    projectId: string,
    snapshotId: string,
    options?: { targetDir?: string; createPreRestoreBackup?: boolean }
  ): Promise<RestoreProjectBackupResponse> {
    return await fetchJson<RestoreProjectBackupResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/backups/${encodeURIComponent(
        snapshotId
      )}/restore`,
      {
        method: 'POST',
        body: JSON.stringify({
          ...(options?.targetDir ? { targetDir: options.targetDir } : {}),
          createPreRestoreBackup: options?.createPreRestoreBackup !== false,
        }),
      }
    );
  },

  async deleteProjectBackup(
    projectId: string,
    snapshotId: string
  ): Promise<{ ok: boolean; status: BackupProjectStatusResponse }> {
    return await fetchJson<{ ok: boolean; status: BackupProjectStatusResponse }>(
      `/api/projects/${encodeURIComponent(projectId)}/backups/${encodeURIComponent(
        snapshotId
      )}`,
      {
        method: 'DELETE',
      }
    );
  },
};

export interface ImageRenderApiRequest {
  target: 'screen' | 'nodes' | 'template' | 'flow';
  projectId: string;
  project?: UIStudioProject;
  screenId?: string;
  alternativeId?: string | null;
  templateId?: string;
  nodeIds?: string[];
  featureId?: string | null;
  screenIds?: string[];
  flowViewMode?: 'view' | 'edit';
  previewAltByScreen?: Record<string, string | null>;
  editorHiddenNodeIds?: string[];
  showGrid?: boolean;
  device?: string;
  format?: 'png' | 'webp' | 'jpeg';
  quality?: number;
  scale?: number;
  transparent?: boolean;
  backdrop?: boolean;
  bg?: string;
  crop?: boolean;
  padding?: number;
  comments?: boolean;
  annotate?: boolean;
}

export interface ImageRenderApiResponse {
  blob: Blob;
  width: number;
  height: number;
  scale: number;
  nodeCount: number;
}

export interface WhatsNewNotice {
  previousVersion: string | null;
  currentVersion: string;
  releaseNotes: string | null;
  releaseUrl: string | null;
}

export type AgentTargetId = 'antigravity' | 'claude' | 'codex';

export interface AgentInstallStatus {
  id: AgentTargetId;
  displayName: string;
  detected: boolean;
  detectionReasons: string[];
  installKind: 'plugin' | 'skills';
  installed: boolean;
  installedVersion: string | null;
  updateAvailable: boolean;
  installPath: string;
  installedSkills: string[];
  marketplaceCommand?: string;
}

export interface AgentPluginStatusReport {
  pluginName: string;
  pluginVersion: string | null;
  pluginSourceAvailable: boolean;
  pluginSourceDir: string | null;
  availableSkills: string[];
  cliAvailable: boolean;
  cliCommand: string | null;
  cliSource: 'env' | 'desktop-bundled' | 'path' | 'repo-dist' | null;
  scope: 'user' | 'project';
  mode: 'auto' | 'plugin' | 'skills';
  detectedCount: number;
  agents: AgentInstallStatus[];
}

export interface AgentInstallActionResult {
  agent: AgentTargetId;
  displayName: string;
  action: 'installed' | 'updated' | 'uninstalled' | 'skipped' | 'not-installed';
  installKind: 'plugin' | 'skills';
  installPath: string;
  skills: string[];
  version: string | null;
  dryRun: boolean;
  marketplaceCommand?: string;
  note?: string;
}

export interface AgentInstallBatchResponse {
  ok: boolean;
  pluginVersion: string | null;
  cliHintWritten: string | null;
  results: AgentInstallActionResult[];
  status: AgentPluginStatusReport;
}

export type BackupTriggerKind =
  | 'interval'
  | 'open-baseline'
  | 'manual'
  | 'pre-delete'
  | 'pre-restore'
  | 'shutdown';

export interface BackupSnapshotSummary {
  snapshotId: string;
  filename: string;
  projectId: string;
  projectName: string;
  sourceDir: string;
  storageFormat: 'sharded-v2' | 'sharded-v1' | 'monolithic';
  createdAt: string;
  projectUpdatedAt: string;
  trigger: BackupTriggerKind;
  contentHash: string;
  archiveSha256: string;
  sizeBytes: number;
  stats: {
    featureCount: number;
    screenCount: number;
    prefabCount: number;
    jsonFileCount: number;
    localAssetCount: number;
    uncompressedJsonBytes: number;
  };
  localAssetHashes: string[];
}

export interface BackupProjectStatusResponse {
  projectId: string;
  backupsRootDir: string;
  projectBackupDir: string;
  intervalMs: number;
  maxSnapshotsPerProject: number;
  enabled: boolean;
  lastError: string | null;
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

export interface BackupsOverviewResponse {
  backupsRootDir: string;
  intervalMs: number;
  maxSnapshotsPerProject: number;
  enabled: boolean;
  projects: BackedUpProjectSummary[];
}

export interface RestoreProjectBackupResponse {
  ok: true;
  restore: {
    ok: true;
    projectId: string;
    projectName: string;
    snapshotId: string;
    restoredDir: string;
    restoredJsonFiles: number;
    restoredLocalAssets: number;
    preRestoreSnapshotId?: string;
  };
  project: UIStudioProject | null;
  projectDir: string;
  projects: BridgeProjectSummary[];
  recentProjects: RecentProjectEntry[];
  backupStatus: BackupProjectStatusResponse;
}
