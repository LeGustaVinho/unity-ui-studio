import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { UNITY_SYNC_PROTOCOL_VERSION } from '@unity-ui-studio/schema';
import { isForeignOsPath } from './unityPathUtils.js';

export const UNITY_STUDIO_PACKAGE_NAME = 'com.cozyorchards.unity-ui-studio';

export interface UnityPackageInstallResult {
  status: 'already-installed' | 'installed' | 'updated';
  changed: boolean;
  manifestReference: string;
  installedVersion?: string;
}

/**
 * Returns a space-safe, cross-platform user cache directory where the bundled
 * Unity package is staged so `Packages/manifest.json` always points to a stable path.
 */
export function getStableUnityPackageCacheDir(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir()
): string {
  if (platform === 'win32') {
    const localAppData =
      env.LOCALAPPDATA || path.win32.join(homeDir, 'AppData', 'Local');
    return path.win32.join(localAppData, 'unity-ui-studio', 'unity-package');
  }
  // On macOS/Linux, ~/.unity-ui-studio avoids spaces in "Application Support" for UPM file: URIs
  return path.posix.join(homeDir, '.unity-ui-studio', 'unity-package');
}

/**
 * Formats an absolute local directory path into a Unity Package Manager `file:` reference
 * compatible with both Windows (`file:C:/...`) and macOS/Linux (`file:/Users/...`).
 */
export function toUpmFileReference(absDir: string): string {
  const trimmed = absDir.trim();
  const isPosixAbs = trimmed.startsWith('/');
  const isWinAbs = /^[a-zA-Z]:[\\/]/.test(trimmed);
  const normalized = isPosixAbs
    ? path.posix.normalize(trimmed)
    : isWinAbs
      ? path.win32.normalize(trimmed).replace(/\\/g, '/')
      : path.resolve(trimmed).replace(/\\/g, '/');
  return `file:${normalized.replace(/\/+$/, '')}`;
}

export function compareSemver(a: string, b: string): number {
  const pa = a.split('-')[0].split('.').map((n) => Number(n) || 0);
  const pb = b.split('-')[0].split('.').map((n) => Number(n) || 0);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

async function readPackageJsonVersion(pkgDir: string): Promise<string | null> {
  try {
    const raw = await fs.readFile(path.join(pkgDir, 'package.json'), 'utf8');
    const parsed = JSON.parse(raw) as { version?: string };
    return typeof parsed.version === 'string' ? parsed.version : null;
  } catch {
    return null;
  }
}

function isIgnoredOsMetadataFile(name: string): boolean {
  return name === '.DS_Store' || name.startsWith('._') || name === 'Thumbs.db';
}

async function copyDirRecursive(srcDir: string, dstDir: string): Promise<void> {
  await fs.mkdir(dstDir, { recursive: true });
  const entries = await fs.readdir(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    if (isIgnoredOsMetadataFile(entry.name)) continue;
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      await copyDirRecursive(srcPath, dstPath);
    } else if (entry.isFile()) {
      await fs.copyFile(srcPath, dstPath);
    }
  }
}

async function computeDirFingerprintAsync(dir: string): Promise<string> {
  let maxMtime = 0;
  let fileCount = 0;
  const walk = async (d: string): Promise<void> => {
    const entries = await fs.readdir(d, { withFileTypes: true });
    for (const entry of entries) {
      if (isIgnoredOsMetadataFile(entry.name)) continue;
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        fileCount++;
        const st = await fs.stat(full);
        if (st.mtimeMs > maxMtime) maxMtime = st.mtimeMs;
      }
    }
  };
  await walk(dir);
  return `${fileCount}:${Math.round(maxMtime)}`;
}

/**
 * Stages the bundled `unity-package` into a stable local user directory, refreshing
 * it whenever the bundled package changes.
 */
export async function stageBundledUnityPackage(
  bundledPackageDir: string,
  cacheDir: string = getStableUnityPackageCacheDir()
): Promise<{ stagedDir: string; version: string; updated: boolean }> {
  const srcVersion = await readPackageJsonVersion(bundledPackageDir);
  if (!srcVersion) {
    throw new Error(
      `Bundled Unity package not found or invalid at "${bundledPackageDir}".`
    );
  }

  // Mirror files cleanly whenever version, file count, or any file mtime changes
  const srcMarker = `${srcVersion}:${await computeDirFingerprintAsync(bundledPackageDir)}`;
  const markerFile = path.join(cacheDir, '.uistudio-stage-marker');
  let existingMarker = '';
  try {
    existingMarker = await fs.readFile(markerFile, 'utf8');
  } catch {
    // not staged yet
  }

  let updated = false;
  if (existingMarker.trim() !== srcMarker) {
    await fs.rm(cacheDir, { recursive: true, force: true });
    await copyDirRecursive(bundledPackageDir, cacheDir);
    await fs.writeFile(markerFile, srcMarker, 'utf8');
    updated = true;
  }

  return { stagedDir: cacheDir, version: srcVersion, updated };
}

/**
 * Reads `<project>/Packages/packages-lock.json` (or embedded folder / local `file:` target)
 * to determine what version of `com.cozyorchards.unity-ui-studio` the project currently resolves.
 */
async function detectInstalledPackageVersion(
  unityProjectPath: string,
  manifestRef: string,
  platform: NodeJS.Platform = process.platform
): Promise<string | null> {
  // 1. Check embedded package under Packages/<name>
  const embeddedDir = path.join(
    unityProjectPath,
    'Packages',
    UNITY_STUDIO_PACKAGE_NAME
  );
  const embeddedVer = await readPackageJsonVersion(embeddedDir);
  if (embeddedVer) return embeddedVer;

  // 2. If file: reference, it MUST resolve to an existing local package on THIS OS/machine.
  // Never fall through to packages-lock.json when a local file: path is missing or from another OS
  // (e.g. a Windows `file:C:/...` reference committed to Git and opened on macOS).
  if (manifestRef.startsWith('file:')) {
    let rawTarget = manifestRef.slice('file:'.length).trim();
    if (rawTarget.startsWith('//')) {
      rawTarget = rawTarget.slice(2);
      if (platform === 'win32' && /^\/[a-zA-Z]:[\\/]/.test(rawTarget)) {
        rawTarget = rawTarget.slice(1);
      }
    }
    if (!rawTarget || isForeignOsPath(rawTarget, platform)) {
      return null;
    }
    const normalizedTarget =
      platform === 'win32' ? rawTarget : rawTarget.replace(/\\/g, '/');
    const resolvedTarget = path.isAbsolute(normalizedTarget)
      ? normalizedTarget
      : path.resolve(unityProjectPath, 'Packages', normalizedTarget);
    const ver = await readPackageJsonVersion(resolvedTarget);
    if (ver) return ver;
    if (resolvedTarget.includes('%')) {
      try {
        const decoded = decodeURIComponent(resolvedTarget);
        if (decoded !== resolvedTarget) {
          return await readPackageJsonVersion(decoded);
        }
      } catch {
        // ignore malformed percent encoding
      }
    }
    return null;
  }

  // 3. Check Packages/packages-lock.json (for Git URLs / registry packages)
  try {
    const lockPath = path.join(
      unityProjectPath,
      'Packages',
      'packages-lock.json'
    );
    const raw = await fs.readFile(lockPath, 'utf8');
    const lock = JSON.parse(raw) as {
      dependencies?: Record<string, { version?: string }>;
    };
    const ver = lock.dependencies?.[UNITY_STUDIO_PACKAGE_NAME]?.version;
    if (typeof ver === 'string' && ver.length > 0) return ver;
  } catch {
    // lock file optional
  }

  return null;
}

/**
 * Ensures `com.cozyorchards.unity-ui-studio` (>= 1.1.0) is installed in `<unityProjectPath>/Packages/manifest.json`.
 * - If already installed at a compatible version (e.g. Git URL, embedded, or local), leaves `manifest.json` untouched.
 * - Otherwise stages the bundled Unity package and writes `"file:<stagedDir>"` atomically while preserving formatting.
 */
export async function ensureUnityPackageInstalled(
  unityProjectPath: string,
  bundledPackageDir: string,
  cacheDir: string = getStableUnityPackageCacheDir()
): Promise<UnityPackageInstallResult> {
  const manifestPath = path.join(unityProjectPath, 'Packages', 'manifest.json');
  let rawManifest: string;
  try {
    rawManifest = await fs.readFile(manifestPath, 'utf8');
  } catch {
    throw new Error(
      `Unity project is missing Packages/manifest.json at "${manifestPath}".`
    );
  }

  let parsed: { dependencies?: Record<string, string>; [k: string]: unknown };
  try {
    parsed = JSON.parse(rawManifest) as {
      dependencies?: Record<string, string>;
      [k: string]: unknown;
    };
  } catch (err) {
    throw new Error(
      `Failed to parse Unity Packages/manifest.json: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (!parsed.dependencies || typeof parsed.dependencies !== 'object') {
    parsed.dependencies = {};
  }

  // Check embedded folder first (UPM loads embedded packages automatically without manifest entry)
  const embeddedVer = await readPackageJsonVersion(
    path.join(unityProjectPath, 'Packages', UNITY_STUDIO_PACKAGE_NAME)
  );
  if (
    embeddedVer &&
    compareSemver(embeddedVer, UNITY_SYNC_PROTOCOL_VERSION) >= 0
  ) {
    return {
      status: 'already-installed',
      changed: false,
      manifestReference: `embedded:${embeddedVer}`,
      installedVersion: embeddedVer,
    };
  }

  const existingRef = parsed.dependencies[UNITY_STUDIO_PACKAGE_NAME];
  if (typeof existingRef === 'string' && existingRef.trim().length > 0) {
    const existingVer = await detectInstalledPackageVersion(
      unityProjectPath,
      existingRef
    );
    if (
      existingVer &&
      compareSemver(existingVer, UNITY_SYNC_PROTOCOL_VERSION) >= 0
    ) {
      // If it already points to our managed cache dir, ensure staged files are up to date too
      let stagedUpdated = false;
      let resolvedInstalledVer = existingVer;
      const managedRef = toUpmFileReference(cacheDir);
      const isManagedRef =
        process.platform === 'win32' || process.platform === 'darwin'
          ? existingRef.toLowerCase() === managedRef.toLowerCase()
          : existingRef === managedRef;
      if (isManagedRef) {
        const staged = await stageBundledUnityPackage(bundledPackageDir, cacheDir);
        stagedUpdated = staged.updated;
        resolvedInstalledVer = staged.version;
      }
      return {
        status: stagedUpdated ? 'updated' : 'already-installed',
        changed: stagedUpdated,
        manifestReference: existingRef,
        installedVersion: resolvedInstalledVer,
      };
    }
  }

  // Stage bundled package to stable local cache & write to Packages/manifest.json
  const { stagedDir, version } = await stageBundledUnityPackage(
    bundledPackageDir,
    cacheDir
  );
  const nextRef = toUpmFileReference(stagedDir);
  const hadPrevious = typeof existingRef === 'string';

  parsed.dependencies[UNITY_STUDIO_PACKAGE_NAME] = nextRef;

  // Detect indentation (2 spaces vs 4 spaces vs tab) to minimize git diff noise
  const indentMatch = rawManifest.match(/\n([ \t]+)"/);
  const indent = indentMatch ? indentMatch[1] : '  ';
  const eol = rawManifest.includes('\r\n') ? '\r\n' : '\n';
  const serialized = JSON.stringify(parsed, null, indent).replace(/\n/g, eol) + eol;

  const tmpPath = `${manifestPath}.uistudio.tmp`;
  await fs.writeFile(tmpPath, serialized, 'utf8');
  await fs.rename(tmpPath, manifestPath);

  return {
    status: hadPrevious ? 'updated' : 'installed',
    changed: true,
    manifestReference: nextRef,
    installedVersion: version,
  };
}
