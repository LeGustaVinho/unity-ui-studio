export type ClientPlatform = 'win32' | 'darwin' | 'linux';

const WINDOWS_DRIVE_RE = /^[a-zA-Z]:[\\/]/;
const WINDOWS_UNC_RE = /^\\\\[^\\]+\\[^\\]+/;
const CORRUPTED_WINDOWS_ON_POSIX_RE = /^\/+[a-zA-Z]:[\\/]/;
const POSIX_ONLY_ABS_RE = /^\/(?!\/)/;

export function detectClientPlatform(
  serverPlatform?: string | null,
  desktopPlatform?: string | null
): ClientPlatform {
  const explicit = serverPlatform || desktopPlatform;
  if (explicit === 'win32' || explicit === 'darwin' || explicit === 'linux') {
    return explicit;
  }
  if (typeof navigator !== 'undefined') {
    const raw = (
      (navigator as Navigator & { userAgentData?: { platform?: string } })
        .userAgentData?.platform ||
      navigator.platform ||
      navigator.userAgent ||
      ''
    ).toLowerCase();
    if (raw.includes('mac') || raw.includes('darwin')) return 'darwin';
    if (raw.includes('win')) return 'win32';
    if (raw.includes('linux')) return 'linux';
  }
  return 'win32';
}

export function stripPathQuotes(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function isForeignOsPath(
  rawPath: string | null | undefined,
  platform: ClientPlatform
): boolean {
  if (!rawPath) return false;
  const cleaned = stripPathQuotes(rawPath);
  if (!cleaned) return false;

  if (platform === 'win32') {
    if (CORRUPTED_WINDOWS_ON_POSIX_RE.test(cleaned)) return false;
    return POSIX_ONLY_ABS_RE.test(cleaned);
  }
  return (
    WINDOWS_DRIVE_RE.test(cleaned) ||
    WINDOWS_UNC_RE.test(cleaned) ||
    CORRUPTED_WINDOWS_ON_POSIX_RE.test(cleaned)
  );
}

/**
 * Selects the best local Unity project path for the current OS when opening a
 * shared Studio project (e.g. a Git-synced project whose `unityLink.projectPath`
 * came from a Windows teammate while opened on macOS, or vice versa).
 */
export function pickBestLocalUnityPath(
  projectUnityPath: string | null | undefined,
  workspaceDefaultPath: string | null | undefined,
  platform: ClientPlatform
): {
  resolvedPath: string;
  ignoredForeignPath: string | null;
} {
  const cleanProj = projectUnityPath ? stripPathQuotes(projectUnityPath) : '';
  const cleanDefault = workspaceDefaultPath
    ? stripPathQuotes(workspaceDefaultPath)
    : '';
  const safeDefault =
    cleanDefault && !isForeignOsPath(cleanDefault, platform) ? cleanDefault : '';

  if (cleanProj && isForeignOsPath(cleanProj, platform)) {
    const displayForeign = CORRUPTED_WINDOWS_ON_POSIX_RE.test(cleanProj)
      ? cleanProj.replace(/^\/+/, '')
      : cleanProj;
    return {
      resolvedPath: safeDefault,
      ignoredForeignPath: displayForeign,
    };
  }

  return {
    resolvedPath: cleanProj || safeDefault,
    ignoredForeignPath: null,
  };
}
