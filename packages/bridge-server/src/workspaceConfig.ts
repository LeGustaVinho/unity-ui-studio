import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  devicePresetSchema,
  isSupportedLocale,
  type DevicePreset,
  type SupportedLocale,
} from '@unity-ui-studio/schema';
import { resolveLocalPlatformPath } from './unityPathUtils.js';

export interface SavedWorkspaceUnityLink {
  projectPath: string;
  scanFolders?: string[];
  updatedAt?: string;
}

export interface RecentProjectEntry {
  id: string;
  name: string;
  dirPath: string;
  lastOpenedAt: string;
}

export interface WorkspaceConfigData {
  projectsRoot: string | null;
  locale?: SupportedLocale;
  lastSeenAppVersion?: string;
  lastUnityProjectPath?: string | null;
  lastUnityScanFolders?: string[];
  unityLinksByRoot?: Record<string, SavedWorkspaceUnityLink>;
  customUnityEditorPaths?: string[];
  externalProjectDirs?: Record<string, string>;
  recentProjects?: RecentProjectEntry[];
  savedDevicePresets?: DevicePreset[];
  updatedAt?: string;
}

function normalizeRootKey(p: string): string {
  const res = resolveLocalPlatformPath(p);
  const resolved = (res.ok ? res.resolved : path.resolve(p.trim())).replace(
    /[\\/]+$/,
    ''
  );
  return process.platform === 'win32' || process.platform === 'darwin'
    ? resolved.toLowerCase()
    : resolved;
}

function sanitizeScanFolders(folders: unknown): string[] | undefined {
  if (!Array.isArray(folders)) return undefined;
  const cleaned = folders
    .filter((f): f is string => typeof f === 'string')
    .map((f) => f.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''))
    .filter(Boolean);
  return cleaned.length > 0 ? Array.from(new Set(cleaned)) : undefined;
}

function sanitizeCustomUnityEditorPaths(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const res = resolveLocalPlatformPath(item);
    if (!res.ok) continue;
    const resolved = res.resolved;
    const key =
      process.platform === 'win32' || process.platform === 'darwin'
        ? resolved.toLowerCase()
        : resolved;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(resolved);
  }
  return out.length > 0 ? out : undefined;
}

function sanitizeUnityLinksByRoot(
  raw: unknown
): Record<string, SavedWorkspaceUnityLink> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Record<string, SavedWorkspaceUnityLink> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== 'object') continue;
    const obj = v as Partial<SavedWorkspaceUnityLink>;
    if (
      typeof obj.projectPath === 'string' &&
      obj.projectPath.trim().length > 0
    ) {
      const resolvedLink = resolveLocalPlatformPath(obj.projectPath);
      if (!resolvedLink.ok) continue;
      const scanFolders = sanitizeScanFolders(obj.scanFolders);
      const normKey = normalizeRootKey(k);
      out[normKey] = {
        projectPath: resolvedLink.resolved,
        ...(scanFolders ? { scanFolders } : {}),
        ...(typeof obj.updatedAt === 'string' ? { updatedAt: obj.updatedAt } : {}),
      };
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function sanitizeExternalProjectDirs(
  raw: unknown
): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Record<string, string> = {};
  for (const [projectId, dirPath] of Object.entries(raw as Record<string, unknown>)) {
    if (!projectId.trim() || typeof dirPath !== 'string' || !dirPath.trim()) {
      continue;
    }
    const resolved = resolveLocalPlatformPath(dirPath);
    if (!resolved.ok) continue;
    out[projectId.trim()] = resolved.resolved;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function sanitizeRecentProjects(
  raw: unknown
): RecentProjectEntry[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const out: RecentProjectEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<RecentProjectEntry>;
    if (
      typeof obj.id !== 'string' ||
      !obj.id.trim() ||
      typeof obj.name !== 'string' ||
      !obj.name.trim() ||
      typeof obj.dirPath !== 'string' ||
      !obj.dirPath.trim()
    ) {
      continue;
    }
    const resolved = resolveLocalPlatformPath(obj.dirPath);
    if (!resolved.ok) continue;
    const dedupKey = normalizeRootKey(resolved.resolved);
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    out.push({
      id: obj.id.trim(),
      name: obj.name.trim(),
      dirPath: resolved.resolved,
      lastOpenedAt:
        typeof obj.lastOpenedAt === 'string' && obj.lastOpenedAt.trim()
          ? obj.lastOpenedAt.trim()
          : new Date().toISOString(),
    });
    if (out.length >= 12) break;
  }
  return out.length > 0 ? out : undefined;
}

function sanitizeSavedDevicePresets(
  raw: unknown
): DevicePreset[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const out: DevicePreset[] = [];
  for (const item of raw) {
    const parsed = devicePresetSchema.safeParse(item);
    if (!parsed.success) continue;
    if (seen.has(parsed.data.id)) continue;
    seen.add(parsed.data.id);
    out.push(parsed.data);
  }
  return out.length > 0 ? out : undefined;
}

/**
 * Returns the OS user-level config file path for Unity UI Studio (stored outside
 * any repository/tool folder so no default data is ever written inside the repo).
 */
export function getDefaultWorkspaceConfigPath(): string {
  if (process.platform === 'win32') {
    const appData =
      process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'unity-ui-studio', 'workspace.json');
  }
  if (process.platform === 'darwin') {
    return path.join(
      os.homedir(),
      'Library',
      'Application Support',
      'unity-ui-studio',
      'workspace.json'
    );
  }
  const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(xdg, 'unity-ui-studio', 'workspace.json');
}

export function loadWorkspaceConfig(
  configFilePath: string = getDefaultWorkspaceConfigPath()
): WorkspaceConfigData {
  try {
    if (!fsSync.existsSync(configFilePath)) {
      return { projectsRoot: null };
    }
    const raw = fsSync.readFileSync(configFilePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<WorkspaceConfigData>;
    const savedLocale = isSupportedLocale(parsed?.locale)
      ? parsed.locale
      : undefined;
    const savedLastSeenAppVersion =
      typeof parsed?.lastSeenAppVersion === 'string' &&
      parsed.lastSeenAppVersion.trim().length > 0
        ? parsed.lastSeenAppVersion.trim()
        : undefined;
    const lastUnityRes =
      typeof parsed?.lastUnityProjectPath === 'string'
        ? resolveLocalPlatformPath(parsed.lastUnityProjectPath)
        : null;
    const savedLastUnityPath = lastUnityRes?.ok
      ? lastUnityRes.resolved
      : undefined;
    const savedLastScanFolders = sanitizeScanFolders(parsed?.lastUnityScanFolders);
    const savedLinksByRoot = sanitizeUnityLinksByRoot(parsed?.unityLinksByRoot);
    const savedCustomEditorPaths = sanitizeCustomUnityEditorPaths(
      parsed?.customUnityEditorPaths
    );
    const savedExternalProjectDirs = sanitizeExternalProjectDirs(
      parsed?.externalProjectDirs
    );
    const savedRecentProjects = sanitizeRecentProjects(parsed?.recentProjects);
    const savedDevicePresets = sanitizeSavedDevicePresets(
      parsed?.savedDevicePresets
    );
    const extra: Partial<WorkspaceConfigData> = {
      ...(savedLocale ? { locale: savedLocale } : {}),
      ...(savedLastSeenAppVersion
        ? { lastSeenAppVersion: savedLastSeenAppVersion }
        : {}),
      ...(savedLastUnityPath ? { lastUnityProjectPath: savedLastUnityPath } : {}),
      ...(savedLastScanFolders
        ? { lastUnityScanFolders: savedLastScanFolders }
        : {}),
      ...(savedLinksByRoot ? { unityLinksByRoot: savedLinksByRoot } : {}),
      ...(savedCustomEditorPaths
        ? { customUnityEditorPaths: savedCustomEditorPaths }
        : {}),
      ...(savedExternalProjectDirs
        ? { externalProjectDirs: savedExternalProjectDirs }
        : {}),
      ...(savedRecentProjects ? { recentProjects: savedRecentProjects } : {}),
      ...(savedDevicePresets ? { savedDevicePresets } : {}),
      ...(parsed.updatedAt ? { updatedAt: parsed.updatedAt } : {}),
    };
    const projectsRootRes =
      typeof parsed?.projectsRoot === 'string'
        ? resolveLocalPlatformPath(parsed.projectsRoot)
        : null;
    if (projectsRootRes?.ok) {
      return {
        projectsRoot: projectsRootRes.resolved,
        ...extra,
      };
    }
    if (Object.keys(extra).length > 0) {
      return {
        projectsRoot: null,
        ...extra,
      };
    }
  } catch {
    // Ignore malformed/unreadable config and force explicit folder declaration
  }
  return { projectsRoot: null };
}

export async function saveWorkspaceConfig(
  projectsRoot: string,
  configFilePath: string = getDefaultWorkspaceConfigPath()
): Promise<WorkspaceConfigData> {
  const existing = loadWorkspaceConfig(configFilePath);
  const resolvedRes = resolveLocalPlatformPath(projectsRoot);
  const resolved = resolvedRes.ok
    ? resolvedRes.resolved
    : path.resolve(projectsRoot.trim());
  const data: WorkspaceConfigData = {
    ...existing,
    projectsRoot: resolved,
    updatedAt: new Date().toISOString(),
  };
  await fs.mkdir(path.dirname(configFilePath), { recursive: true });
  await fs.writeFile(configFilePath, JSON.stringify(data, null, 2), 'utf8');
  return data;
}

export async function saveWorkspaceLocale(
  locale: SupportedLocale,
  configFilePath: string = getDefaultWorkspaceConfigPath()
): Promise<WorkspaceConfigData> {
  const existing = loadWorkspaceConfig(configFilePath);
  const data: WorkspaceConfigData = {
    ...existing,
    projectsRoot: existing.projectsRoot,
    locale,
    updatedAt: new Date().toISOString(),
  };
  await fs.mkdir(path.dirname(configFilePath), { recursive: true });
  await fs.writeFile(configFilePath, JSON.stringify(data, null, 2), 'utf8');
  return data;
}

export async function saveLastSeenAppVersion(
  version: string,
  configFilePath: string = getDefaultWorkspaceConfigPath()
): Promise<WorkspaceConfigData> {
  const existing = loadWorkspaceConfig(configFilePath);
  const data: WorkspaceConfigData = {
    ...existing,
    projectsRoot: existing.projectsRoot,
    lastSeenAppVersion: version.trim(),
    updatedAt: new Date().toISOString(),
  };
  await fs.mkdir(path.dirname(configFilePath), { recursive: true });
  await fs.writeFile(configFilePath, JSON.stringify(data, null, 2), 'utf8');
  return data;
}

export async function saveWorkspaceUnityLink(
  projectsRoot: string | null,
  unityProjectPath: string,
  scanFolders?: string[],
  configFilePath: string = getDefaultWorkspaceConfigPath()
): Promise<WorkspaceConfigData> {
  const existing = loadWorkspaceConfig(configFilePath);
  const resolvedUnityRes = resolveLocalPlatformPath(unityProjectPath);
  if (!resolvedUnityRes.ok) {
    return existing;
  }
  const resolvedUnity = resolvedUnityRes.resolved;
  const cleanedFolders = sanitizeScanFolders(scanFolders);
  const now = new Date().toISOString();
  const nextLinksByRoot: Record<string, SavedWorkspaceUnityLink> = {
    ...(existing.unityLinksByRoot ?? {}),
  };
  if (projectsRoot && projectsRoot.trim()) {
    const key = normalizeRootKey(projectsRoot);
    const prev = nextLinksByRoot[key];
    nextLinksByRoot[key] = {
      projectPath: resolvedUnity,
      scanFolders: cleanedFolders ?? prev?.scanFolders,
      updatedAt: now,
    };
  }
  const data: WorkspaceConfigData = {
    ...existing,
    projectsRoot: existing.projectsRoot,
    lastUnityProjectPath: resolvedUnity,
    ...(cleanedFolders
      ? { lastUnityScanFolders: cleanedFolders }
      : existing.lastUnityScanFolders
        ? { lastUnityScanFolders: existing.lastUnityScanFolders }
        : {}),
    ...(Object.keys(nextLinksByRoot).length > 0
      ? { unityLinksByRoot: nextLinksByRoot }
      : {}),
    updatedAt: now,
  };
  await fs.mkdir(path.dirname(configFilePath), { recursive: true });
  await fs.writeFile(configFilePath, JSON.stringify(data, null, 2), 'utf8');
  return data;
}

export function getSavedWorkspaceUnityLink(
  projectsRoot: string | null,
  configFilePath: string = getDefaultWorkspaceConfigPath()
): SavedWorkspaceUnityLink | null {
  const cfg = loadWorkspaceConfig(configFilePath);
  if (projectsRoot && projectsRoot.trim() && cfg.unityLinksByRoot) {
    const byRoot = cfg.unityLinksByRoot[normalizeRootKey(projectsRoot)];
    if (byRoot?.projectPath) return byRoot;
  }
  if (cfg.lastUnityProjectPath) {
    return {
      projectPath: cfg.lastUnityProjectPath,
      scanFolders: cfg.lastUnityScanFolders,
      updatedAt: cfg.updatedAt,
    };
  }
  return null;
}

export function getCustomUnityEditorPaths(
  configFilePath: string = getDefaultWorkspaceConfigPath()
): string[] {
  return loadWorkspaceConfig(configFilePath).customUnityEditorPaths ?? [];
}

export async function saveCustomUnityEditorPath(
  editorPath: string,
  configFilePath: string = getDefaultWorkspaceConfigPath()
): Promise<WorkspaceConfigData> {
  const existing = loadWorkspaceConfig(configFilePath);
  const resolvedRes = resolveLocalPlatformPath(editorPath);
  if (!resolvedRes.ok) {
    return existing;
  }
  const resolved = resolvedRes.resolved;
  const nextPaths = sanitizeCustomUnityEditorPaths([
    resolved,
    ...(existing.customUnityEditorPaths ?? []),
  ]);
  const data: WorkspaceConfigData = {
    ...existing,
    projectsRoot: existing.projectsRoot,
    ...(nextPaths ? { customUnityEditorPaths: nextPaths } : {}),
    updatedAt: new Date().toISOString(),
  };
  await fs.mkdir(path.dirname(configFilePath), { recursive: true });
  await fs.writeFile(configFilePath, JSON.stringify(data, null, 2), 'utf8');
  return data;
}

export function getExternalProjectDirs(
  configFilePath: string = getDefaultWorkspaceConfigPath()
): Record<string, string> {
  return loadWorkspaceConfig(configFilePath).externalProjectDirs ?? {};
}

export async function registerExternalProjectDir(
  projectId: string,
  dirPath: string,
  configFilePath: string = getDefaultWorkspaceConfigPath()
): Promise<WorkspaceConfigData> {
  const existing = loadWorkspaceConfig(configFilePath);
  const resolvedRes = resolveLocalPlatformPath(dirPath);
  if (!resolvedRes.ok || !projectId.trim()) {
    return existing;
  }
  const nextDirs: Record<string, string> = {
    ...(existing.externalProjectDirs ?? {}),
    [projectId.trim()]: resolvedRes.resolved,
  };
  const data: WorkspaceConfigData = {
    ...existing,
    projectsRoot: existing.projectsRoot,
    externalProjectDirs: nextDirs,
    updatedAt: new Date().toISOString(),
  };
  await fs.mkdir(path.dirname(configFilePath), { recursive: true });
  await fs.writeFile(configFilePath, JSON.stringify(data, null, 2), 'utf8');
  return data;
}

export async function removeExternalProjectDir(
  projectId: string,
  configFilePath: string = getDefaultWorkspaceConfigPath()
): Promise<WorkspaceConfigData> {
  const existing = loadWorkspaceConfig(configFilePath);
  const prev = existing.externalProjectDirs ?? {};
  if (!Object.prototype.hasOwnProperty.call(prev, projectId)) {
    return existing;
  }
  const nextDirs = { ...prev };
  delete nextDirs[projectId];
  const data: WorkspaceConfigData = {
    ...existing,
    projectsRoot: existing.projectsRoot,
    updatedAt: new Date().toISOString(),
  };
  if (Object.keys(nextDirs).length > 0) {
    data.externalProjectDirs = nextDirs;
  } else {
    delete data.externalProjectDirs;
  }
  await fs.mkdir(path.dirname(configFilePath), { recursive: true });
  await fs.writeFile(configFilePath, JSON.stringify(data, null, 2), 'utf8');
  return data;
}

export function getRecentProjects(
  configFilePath: string = getDefaultWorkspaceConfigPath()
): RecentProjectEntry[] {
  return loadWorkspaceConfig(configFilePath).recentProjects ?? [];
}

export async function recordRecentProject(
  entry: { id: string; name: string; dirPath: string },
  configFilePath: string = getDefaultWorkspaceConfigPath()
): Promise<RecentProjectEntry[]> {
  const existing = loadWorkspaceConfig(configFilePath);
  const resolvedRes = resolveLocalPlatformPath(entry.dirPath);
  if (!resolvedRes.ok || !entry.id.trim()) {
    return existing.recentProjects ?? [];
  }
  const resolvedDir = resolvedRes.resolved;
  const targetKey = normalizeRootKey(resolvedDir);
  const prev = existing.recentProjects ?? [];
  const filtered = prev.filter(
    (item) =>
      normalizeRootKey(item.dirPath) !== targetKey && item.id !== entry.id.trim()
  );
  const nextRecent: RecentProjectEntry[] = [
    {
      id: entry.id.trim(),
      name: entry.name.trim() || entry.id.trim(),
      dirPath: resolvedDir,
      lastOpenedAt: new Date().toISOString(),
    },
    ...filtered,
  ].slice(0, 12);

  const data: WorkspaceConfigData = {
    ...existing,
    projectsRoot: existing.projectsRoot,
    recentProjects: nextRecent,
    updatedAt: new Date().toISOString(),
  };
  await fs.mkdir(path.dirname(configFilePath), { recursive: true });
  await fs.writeFile(configFilePath, JSON.stringify(data, null, 2), 'utf8');
  return nextRecent;
}

export async function removeRecentProject(
  projectIdOrDir: string,
  configFilePath: string = getDefaultWorkspaceConfigPath()
): Promise<RecentProjectEntry[]> {
  const existing = loadWorkspaceConfig(configFilePath);
  const prev = existing.recentProjects ?? [];
  const norm = normalizeRootKey(projectIdOrDir);
  const nextRecent = prev.filter(
    (item) => item.id !== projectIdOrDir && normalizeRootKey(item.dirPath) !== norm
  );
  const data: WorkspaceConfigData = {
    ...existing,
    projectsRoot: existing.projectsRoot,
    updatedAt: new Date().toISOString(),
  };
  if (nextRecent.length > 0) {
    data.recentProjects = nextRecent;
  } else {
    delete data.recentProjects;
  }
  await fs.mkdir(path.dirname(configFilePath), { recursive: true });
  await fs.writeFile(configFilePath, JSON.stringify(data, null, 2), 'utf8');
  return nextRecent;
}

export async function clearRecentProjects(
  configFilePath: string = getDefaultWorkspaceConfigPath()
): Promise<void> {
  const existing = loadWorkspaceConfig(configFilePath);
  const data: WorkspaceConfigData = {
    ...existing,
    projectsRoot: existing.projectsRoot,
    updatedAt: new Date().toISOString(),
  };
  delete data.recentProjects;
  await fs.mkdir(path.dirname(configFilePath), { recursive: true });
  await fs.writeFile(configFilePath, JSON.stringify(data, null, 2), 'utf8');
}

export function getSavedDevicePresets(
  configFilePath: string = getDefaultWorkspaceConfigPath()
): DevicePreset[] {
  return loadWorkspaceConfig(configFilePath).savedDevicePresets ?? [];
}

export async function saveUserDevicePresets(
  presets: DevicePreset[],
  configFilePath: string = getDefaultWorkspaceConfigPath()
): Promise<DevicePreset[]> {
  const existing = loadWorkspaceConfig(configFilePath);
  const sanitized = sanitizeSavedDevicePresets(presets) ?? [];
  const data: WorkspaceConfigData = {
    ...existing,
    projectsRoot: existing.projectsRoot,
    updatedAt: new Date().toISOString(),
  };
  if (sanitized.length > 0) {
    data.savedDevicePresets = sanitized;
  } else {
    delete data.savedDevicePresets;
  }
  await fs.mkdir(path.dirname(configFilePath), { recursive: true });
  await fs.writeFile(configFilePath, JSON.stringify(data, null, 2), 'utf8');
  return sanitized;
}

/**
 * Resolves the initial features/projects root folder on startup:
 * - Explicit `projectsRoot` option (including `null` to force unconfigured state)
 * - `UISTUDIO_PROJECTS_ROOT` environment variable
 * - Saved OS user-level `workspace.json`
 * - Never falls back to any default path inside the tool/repository directory!
 */
export function resolveInitialProjectsRoot(
  explicitRoot?: string | null,
  configFilePath?: string
): string | null {
  if (explicitRoot !== undefined) {
    if (typeof explicitRoot === 'string' && explicitRoot.trim().length > 0) {
      return path.resolve(explicitRoot.trim());
    }
    return null;
  }

  const envRoot = process.env.UISTUDIO_PROJECTS_ROOT?.trim();
  if (envRoot) {
    const envRes = resolveLocalPlatformPath(envRoot);
    if (envRes.ok) {
      return envRes.resolved;
    }
  }

  return loadWorkspaceConfig(configFilePath).projectsRoot;
}
