import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const WINDOWS_DRIVE_PATH_RE = /^[a-zA-Z]:[\\/]/;
const WINDOWS_UNC_PATH_RE = /^\\\\[^\\]+\\[^\\]+/;
const CORRUPTED_WINDOWS_ON_POSIX_RE = /^\/+[a-zA-Z]:[\\/]/;
const POSIX_ONLY_ABSOLUTE_RE = /^\/(?!\/)/;

export interface LocalPathResolutionOk {
  ok: true;
  resolved: string;
  sanitized: string;
}

export interface LocalPathResolutionError {
  ok: false;
  reason: 'empty' | 'foreign-os' | 'not-absolute';
  original: string;
  sanitized: string;
  sourceOs?: 'windows' | 'posix';
}

export type LocalPathResolution =
  | LocalPathResolutionOk
  | LocalPathResolutionError;

/**
 * Returns true if the path looks like a Windows absolute path (`C:\...`, `D:/...`, or `\\server\share`)
 * or a Windows path that was previously corrupted by POSIX `path.resolve` (`/D:\...`).
 */
export function isWindowsStylePath(rawPath: string): boolean {
  const cleaned = stripSurroundingQuotes(rawPath);
  return (
    WINDOWS_DRIVE_PATH_RE.test(cleaned) ||
    WINDOWS_UNC_PATH_RE.test(cleaned) ||
    CORRUPTED_WINDOWS_ON_POSIX_RE.test(cleaned)
  );
}

/**
 * Returns true if the path belongs to a different OS family than `platform`
 * (e.g. `D:\...` or `/D:\...` on macOS/Linux, or `/Users/...` on Windows).
 */
export function isForeignOsPath(
  rawPath: string,
  platform: NodeJS.Platform = process.platform
): boolean {
  const cleaned = stripSurroundingQuotes(rawPath);
  if (!cleaned) return false;
  if (platform === 'win32') {
    if (CORRUPTED_WINDOWS_ON_POSIX_RE.test(cleaned)) return false;
    return POSIX_ONLY_ABSOLUTE_RE.test(cleaned);
  }
  return isWindowsStylePath(cleaned);
}

/**
 * Strips whitespace and matching surrounding single/double quotes.
 */
export function stripSurroundingQuotes(rawPath: string): string {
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

/**
 * Cleans user-supplied local paths on macOS/Linux/Windows:
 * - trims whitespace & matching surrounding quotes
 * - converts `file://` URLs (e.g. dragged from Finder) into local paths
 * - expands leading `~` / `~/` to `homeDir` on POSIX
 * - unescapes macOS/Unix shell backslash-escaped spaces & punctuation (e.g. `My\ Project`)
 *   when not a Windows path
 */
export function sanitizeUserInputPath(
  rawPath: string,
  platform: NodeJS.Platform = process.platform,
  homeDir: string = os.homedir(),
  checkDisk = platform === process.platform
): string {
  let cleaned = stripSurroundingQuotes(rawPath);
  if (!cleaned) return '';

  // Handle pasted file:// URLs (common when dragging folders from macOS Finder)
  if (/^file:\/\//i.test(cleaned)) {
    let urlPath = cleaned.replace(/^file:\/\//i, '');
    if (urlPath.startsWith('localhost/')) {
      urlPath = urlPath.slice('localhost'.length);
    }
    try {
      urlPath = decodeURIComponent(urlPath);
    } catch {
      // keep raw if malformed percent-encoding
    }
    if (platform === 'win32' && /^\/[a-zA-Z]:[\\/]/.test(urlPath)) {
      urlPath = urlPath.slice(1);
    }
    cleaned = urlPath.trim();
  }

  if (platform !== 'win32' && !isWindowsStylePath(cleaned)) {
    // Expand leading ~ or ~/ on macOS / Linux
    if (cleaned === '~') {
      cleaned = homeDir;
    } else if (cleaned.startsWith('~/')) {
      cleaned = path.posix.join(homeDir, cleaned.slice(2));
    }

    // Unescape macOS Terminal drag-and-drop escapes like `/Users/dev/My\ Game`
    if (/\\[ ()'"&$,;@#!~\[\]]/.test(cleaned)) {
      const unescaped = cleaned.replace(/\\([ ()'"&$,;@#!~\[\]])/g, '$1');
      if (!checkDisk) {
        cleaned = unescaped;
      } else {
        try {
          if (!fsSync.existsSync(cleaned) && fsSync.existsSync(unescaped)) {
            cleaned = unescaped;
          }
        } catch {
          cleaned = unescaped;
        }
      }
    }
  }

  return cleaned;
}

/**
 * Validates and resolves a local path for the target OS platform without ever
 * corrupting foreign-OS paths (such as prepending `/` to `D:\...` on macOS).
 */
export function resolveLocalPlatformPath(
  rawPath: string,
  platform: NodeJS.Platform = process.platform,
  homeDir: string = os.homedir()
): LocalPathResolution {
  const sanitized = sanitizeUserInputPath(rawPath, platform, homeDir);
  if (!sanitized) {
    return { ok: false, reason: 'empty', original: rawPath, sanitized: '' };
  }

  if (isForeignOsPath(sanitized, platform)) {
    // Strip accidental leading `/` from a previously corrupted `/D:\...` display string
    const displayOriginal = CORRUPTED_WINDOWS_ON_POSIX_RE.test(sanitized)
      ? sanitized.replace(/^\/+/, '')
      : sanitized;
    return {
      ok: false,
      reason: 'foreign-os',
      original: displayOriginal,
      sanitized: displayOriginal,
      sourceOs: platform === 'win32' ? 'posix' : 'windows',
    };
  }

  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  // Recover `/D:\...` on Windows if ever encountered
  const normalizedInput =
    platform === 'win32' && CORRUPTED_WINDOWS_ON_POSIX_RE.test(sanitized)
      ? sanitized.replace(/^\/+/, '')
      : sanitized;

  if (!pathMod.isAbsolute(normalizedInput)) {
    return {
      ok: false,
      reason: 'not-absolute',
      original: rawPath.trim(),
      sanitized: normalizedInput,
    };
  }

  return {
    ok: true,
    resolved: pathMod.resolve(normalizedInput),
    sanitized: normalizedInput,
  };
}

/**
 * Normalizes a relative asset path stored in project JSON (which may contain Windows `\`
 * separators from a teammate) into POSIX `/` separators safe for `path.resolve` on macOS/Linux.
 */
export function normalizeRelativeAssetPath(relPath: string): string {
  return relPath.trim().replace(/\\/g, '/').replace(/^\/+/, '');
}

/**
 * Safe path-containment check respecting OS path boundaries and case rules.
 */
export function isPathWithinRoot(
  candidatePath: string,
  rootPath: string,
  platform: NodeJS.Platform = process.platform
): boolean {
  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  const normRoot = pathMod.resolve(rootPath).replace(/[\\/]+$/, '');
  const normCandidate = pathMod.resolve(candidatePath).replace(/[\\/]+$/, '');
  const sep = platform === 'win32' ? '\\' : '/';
  if (platform === 'win32' || platform === 'darwin') {
    const lr = normRoot.toLowerCase();
    const lc = normCandidate.toLowerCase();
    return lc === lr || lc.startsWith(lr + sep);
  }
  return normCandidate === normRoot || normCandidate.startsWith(normRoot + sep);
}
