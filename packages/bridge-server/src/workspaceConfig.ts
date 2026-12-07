import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isSupportedLocale, type SupportedLocale } from '@unity-ui-studio/schema';

export interface WorkspaceConfigData {
  projectsRoot: string | null;
  locale?: SupportedLocale;
  updatedAt?: string;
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
    if (
      typeof parsed?.projectsRoot === 'string' &&
      parsed.projectsRoot.trim().length > 0 &&
      path.isAbsolute(parsed.projectsRoot.trim())
    ) {
      return {
        projectsRoot: path.resolve(parsed.projectsRoot.trim()),
        locale: savedLocale,
        updatedAt: parsed.updatedAt,
      };
    }
    if (savedLocale) {
      return {
        projectsRoot: null,
        locale: savedLocale,
        updatedAt: parsed.updatedAt,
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
  const resolved = path.resolve(projectsRoot.trim());
  const data: WorkspaceConfigData = {
    projectsRoot: resolved,
    ...(existing.locale ? { locale: existing.locale } : {}),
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
    projectsRoot: existing.projectsRoot,
    locale,
    updatedAt: new Date().toISOString(),
  };
  await fs.mkdir(path.dirname(configFilePath), { recursive: true });
  await fs.writeFile(configFilePath, JSON.stringify(data, null, 2), 'utf8');
  return data;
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
  if (envRoot && path.isAbsolute(envRoot)) {
    return path.resolve(envRoot);
  }

  return loadWorkspaceConfig(configFilePath).projectsRoot;
}
