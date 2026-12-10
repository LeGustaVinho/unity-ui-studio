import fs from 'node:fs';
import path from 'node:path';
import {
  compareSemver,
  CURRENT_SHELL_ABI_VERSION,
  type SignedUpdateManifest,
} from './manifest.js';
import {
  getDefaultUpdatesRootDir,
  getReleaseDir,
  getUpdatesLayoutPaths,
} from './paths.js';
import type { UpdateRollbackNotice } from './types.js';

export const MAX_BOOT_ATTEMPTS = 2;

export interface BootAttemptRecord {
  version: string;
  attempts: number;
  startedAt: string;
}

export interface UpdateStateFile {
  schemaVersion: 1;
  activeVersion: string | null;
  previousGoodVersion: string | null;
  pendingVersion: string | null;
  bootAttempt: BootAttemptRecord | null;
  badVersions: string[];
  lastRollback: UpdateRollbackNotice | null;
  lastCheckedAt: string | null;
}

export interface ResolvedBootTarget {
  source: 'staged' | 'bundled';
  version: string;
  shellVersion: string;
  isPendingCandidate: boolean;
  releaseDir: string | null;
  runtimePath: string;
  webDistDir: string;
  bundledUnityPackageDir: string;
  bundledAgentPluginDir?: string;
  cliScriptPath: string;
  cliDocPath: string;
  manifestPath: string | null;
  rollbackNotice: UpdateRollbackNotice | null;
}

export interface BundledPaths {
  version: string;
  shellVersion: string;
  shellAbiVersion?: number;
  runtimePath: string;
  webDistDir: string;
  bundledUnityPackageDir: string;
  bundledAgentPluginDir?: string;
  cliScriptPath: string;
  cliDocPath: string;
  bundledManifestPath: string | null;
}

function createEmptyState(): UpdateStateFile {
  return {
    schemaVersion: 1,
    activeVersion: null,
    previousGoodVersion: null,
    pendingVersion: null,
    bootAttempt: null,
    badVersions: [],
    lastRollback: null,
    lastCheckedAt: null,
  };
}

export function loadUpdateState(
  updatesRootDir: string = getDefaultUpdatesRootDir()
): UpdateStateFile {
  const { stateFile } = getUpdatesLayoutPaths(updatesRootDir);
  try {
    if (!fs.existsSync(stateFile)) return createEmptyState();
    const parsed = JSON.parse(
      fs.readFileSync(stateFile, 'utf8')
    ) as Partial<UpdateStateFile>;
    if (!parsed || typeof parsed !== 'object' || parsed.schemaVersion !== 1) {
      return createEmptyState();
    }
    return {
      schemaVersion: 1,
      activeVersion:
        typeof parsed.activeVersion === 'string' ? parsed.activeVersion : null,
      previousGoodVersion:
        typeof parsed.previousGoodVersion === 'string'
          ? parsed.previousGoodVersion
          : null,
      pendingVersion:
        typeof parsed.pendingVersion === 'string' ? parsed.pendingVersion : null,
      bootAttempt:
        parsed.bootAttempt &&
        typeof parsed.bootAttempt.version === 'string' &&
        typeof parsed.bootAttempt.attempts === 'number'
          ? {
              version: parsed.bootAttempt.version,
              attempts: parsed.bootAttempt.attempts,
              startedAt:
                typeof parsed.bootAttempt.startedAt === 'string'
                  ? parsed.bootAttempt.startedAt
                  : new Date().toISOString(),
            }
          : null,
      badVersions: Array.isArray(parsed.badVersions)
        ? parsed.badVersions.filter((v): v is string => typeof v === 'string')
        : [],
      lastRollback:
        parsed.lastRollback &&
        typeof parsed.lastRollback.failedVersion === 'string'
          ? parsed.lastRollback
          : null,
      lastCheckedAt:
        typeof parsed.lastCheckedAt === 'string' ? parsed.lastCheckedAt : null,
    };
  } catch {
    return createEmptyState();
  }
}

export function saveUpdateStateAtomic(
  state: UpdateStateFile,
  updatesRootDir: string = getDefaultUpdatesRootDir()
): void {
  const { rootDir, stateFile } = getUpdatesLayoutPaths(updatesRootDir);
  fs.mkdirSync(rootDir, { recursive: true });
  const tmpFile = `${stateFile}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), 'utf8');

  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      fs.renameSync(tmpFile, stateFile);
      return;
    } catch (err) {
      lastErr = err;
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') {
        break;
      }
      // Brief synchronous spin backoff for Windows transient file-handle locks
      const until = Date.now() + 50 * (attempt + 1);
      while (Date.now() < until) {
        // wait
      }
    }
  }
  try {
    fs.rmSync(tmpFile, { force: true });
  } catch {
    // ignore cleanup failure
  }
  throw lastErr;
}

export function validateStagedReleaseDir(
  releaseDir: string,
  expectedShellAbiVersion: number = CURRENT_SHELL_ABI_VERSION
): { ok: true; manifest: SignedUpdateManifest } | { ok: false; reason: string } {
  const manifestPath = path.join(releaseDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    return { ok: false, reason: 'Missing staged manifest.json' };
  }
  let manifest: SignedUpdateManifest;
  try {
    manifest = JSON.parse(
      fs.readFileSync(manifestPath, 'utf8')
    ) as SignedUpdateManifest;
  } catch {
    return { ok: false, reason: 'Corrupt staged manifest.json' };
  }
  if (manifest.shellAbiVersion !== expectedShellAbiVersion) {
    return {
      ok: false,
      reason: `Staged shellAbiVersion (${manifest.shellAbiVersion}) !== current (${expectedShellAbiVersion})`,
    };
  }
  const requiredFiles = [
    'runtime/app-runtime.cjs',
    'web-editor/index.html',
    'unity-package/package.json',
    'cli/uistudio.cjs',
  ];
  for (const rel of requiredFiles) {
    if (!fs.existsSync(path.join(releaseDir, rel))) {
      return { ok: false, reason: `Missing required staged file: ${rel}` };
    }
  }
  return { ok: true, manifest };
}

function buildStagedTarget(
  version: string,
  releaseDir: string,
  shellVersion: string,
  isPendingCandidate: boolean,
  rollbackNotice: UpdateRollbackNotice | null
): ResolvedBootTarget {
  return {
    source: 'staged',
    version,
    shellVersion,
    isPendingCandidate,
    releaseDir,
    runtimePath: path.join(releaseDir, 'runtime', 'app-runtime.cjs'),
    webDistDir: path.join(releaseDir, 'web-editor'),
    bundledUnityPackageDir: path.join(releaseDir, 'unity-package'),
    bundledAgentPluginDir: fs.existsSync(
      path.join(releaseDir, 'agent-plugin', 'plugin.json')
    )
      ? path.join(releaseDir, 'agent-plugin')
      : undefined,
    cliScriptPath: path.join(releaseDir, 'cli', 'uistudio.cjs'),
    cliDocPath: path.join(releaseDir, 'CLI.md'),
    manifestPath: path.join(releaseDir, 'manifest.json'),
    rollbackNotice,
  };
}

function buildBundledTarget(
  bundled: BundledPaths,
  rollbackNotice: UpdateRollbackNotice | null
): ResolvedBootTarget {
  return {
    source: 'bundled',
    version: bundled.version,
    shellVersion: bundled.shellVersion,
    isPendingCandidate: false,
    releaseDir: null,
    runtimePath: bundled.runtimePath,
    webDistDir: bundled.webDistDir,
    bundledUnityPackageDir: bundled.bundledUnityPackageDir,
    bundledAgentPluginDir: bundled.bundledAgentPluginDir,
    cliScriptPath: bundled.cliScriptPath,
    cliDocPath: bundled.cliDocPath,
    manifestPath:
      bundled.bundledManifestPath && fs.existsSync(bundled.bundledManifestPath)
        ? bundled.bundledManifestPath
        : null,
    rollbackNotice,
  };
}

export function resolveBootRelease(
  bundled: BundledPaths,
  updatesRootDir: string = getDefaultUpdatesRootDir()
): ResolvedBootTarget {
  const shellAbi = bundled.shellAbiVersion ?? CURRENT_SHELL_ABI_VERSION;
  const state = loadUpdateState(updatesRootDir);
  let stateDirty = false;
  let rollbackNotice: UpdateRollbackNotice | null = state.lastRollback;

  // 1. If a newer full installer was installed, discard older staged pointers
  if (
    state.activeVersion &&
    compareSemver(state.activeVersion, bundled.version) <= 0
  ) {
    state.activeVersion = null;
    state.previousGoodVersion = null;
    stateDirty = true;
  }
  if (
    state.pendingVersion &&
    compareSemver(state.pendingVersion, bundled.version) <= 0
  ) {
    state.pendingVersion = null;
    state.bootAttempt = null;
    stateDirty = true;
  }

  // 2. Evaluate pendingVersion first (with crash-loop watchdog)
  if (state.pendingVersion) {
    const pendingVer = state.pendingVersion;
    const pendingDir = getReleaseDir(updatesRootDir, pendingVer);
    const alreadyBad = state.badVersions.includes(pendingVer);
    const dirCheck = alreadyBad
      ? { ok: false as const, reason: 'Quarantined bad version' }
      : validateStagedReleaseDir(pendingDir, shellAbi);

    const prevAttempts =
      state.bootAttempt?.version === pendingVer ? state.bootAttempt.attempts : 0;

    if (!dirCheck.ok || prevAttempts >= MAX_BOOT_ATTEMPTS) {
      // Quarantine and roll back cleanly
      if (!state.badVersions.includes(pendingVer)) {
        state.badVersions.push(pendingVer);
      }
      state.pendingVersion = null;
      state.bootAttempt = null;
      const restoredVersion =
        state.activeVersion &&
        compareSemver(state.activeVersion, bundled.version) > 0
          ? state.activeVersion
          : bundled.version;
      rollbackNotice = {
        failedVersion: pendingVer,
        restoredVersion,
        at: new Date().toISOString(),
        reason: dirCheck.ok
          ? `Exceeded ${MAX_BOOT_ATTEMPTS} failed boot attempts`
          : dirCheck.reason,
      };
      state.lastRollback = rollbackNotice;
      stateDirty = true;
    } else {
      state.bootAttempt = {
        version: pendingVer,
        attempts: prevAttempts + 1,
        startedAt: new Date().toISOString(),
      };
      saveUpdateStateAtomic(state, updatesRootDir);
      return buildStagedTarget(
        pendingVer,
        pendingDir,
        bundled.shellVersion,
        true,
        rollbackNotice
      );
    }
  }

  // 3. Evaluate activeVersion
  if (state.activeVersion && !state.badVersions.includes(state.activeVersion)) {
    const activeDir = getReleaseDir(updatesRootDir, state.activeVersion);
    const check = validateStagedReleaseDir(activeDir, shellAbi);
    if (check.ok) {
      if (stateDirty) {
        saveUpdateStateAtomic(state, updatesRootDir);
      }
      return buildStagedTarget(
        state.activeVersion,
        activeDir,
        bundled.shellVersion,
        false,
        rollbackNotice
      );
    }
    // Active release damaged on disk -> try previousGoodVersion or bundled
    state.activeVersion = null;
    stateDirty = true;
  }

  // 4. Evaluate previousGoodVersion fallback
  if (
    state.previousGoodVersion &&
    compareSemver(state.previousGoodVersion, bundled.version) > 0 &&
    !state.badVersions.includes(state.previousGoodVersion)
  ) {
    const prevDir = getReleaseDir(updatesRootDir, state.previousGoodVersion);
    const check = validateStagedReleaseDir(prevDir, shellAbi);
    if (check.ok) {
      state.activeVersion = state.previousGoodVersion;
      state.previousGoodVersion = null;
      saveUpdateStateAtomic(state, updatesRootDir);
      return buildStagedTarget(
        state.activeVersion,
        prevDir,
        bundled.shellVersion,
        false,
        rollbackNotice
      );
    }
    state.previousGoodVersion = null;
    stateDirty = true;
  }

  if (stateDirty) {
    saveUpdateStateAtomic(state, updatesRootDir);
    pruneObsoleteReleases(updatesRootDir, bundled.version);
  }

  return buildBundledTarget(bundled, rollbackNotice);
}

/**
 * Promotes a successfully booted pending release to `activeVersion`, clears the boot watchdog,
 * and garbage-collects old releases (keeping at most `activeVersion` + `previousGoodVersion`).
 */
export function markBootHealthy(
  bootedVersion: string,
  bundledVersion: string,
  updatesRootDir: string = getDefaultUpdatesRootDir()
): UpdateStateFile {
  const state = loadUpdateState(updatesRootDir);
  let changed = false;

  if (state.pendingVersion === bootedVersion) {
    if (
      state.activeVersion &&
      state.activeVersion !== bootedVersion &&
      compareSemver(state.activeVersion, bundledVersion) > 0
    ) {
      state.previousGoodVersion = state.activeVersion;
    }
    state.activeVersion = bootedVersion;
    state.pendingVersion = null;
    state.bootAttempt = null;
    state.lastRollback = null;
    changed = true;
  } else if (state.bootAttempt?.version === bootedVersion) {
    state.bootAttempt = null;
    changed = true;
  }

  if (changed) {
    saveUpdateStateAtomic(state, updatesRootDir);
  }

  pruneObsoleteReleases(updatesRootDir, bundledVersion);
  return state;
}

/**
 * Immediately quarantines a version that threw during runtime load/startup and returns
 * the updated state so the shell can fall back within the same launch.
 */
export function quarantineFailedBoot(
  failedVersion: string,
  reason: string,
  bundledVersion: string,
  updatesRootDir: string = getDefaultUpdatesRootDir()
): UpdateRollbackNotice {
  const state = loadUpdateState(updatesRootDir);
  if (!state.badVersions.includes(failedVersion)) {
    state.badVersions.push(failedVersion);
  }
  if (state.pendingVersion === failedVersion) {
    state.pendingVersion = null;
  }
  if (state.activeVersion === failedVersion) {
    state.activeVersion =
      state.previousGoodVersion &&
      state.previousGoodVersion !== failedVersion &&
      compareSemver(state.previousGoodVersion, bundledVersion) > 0
        ? state.previousGoodVersion
        : null;
    state.previousGoodVersion = null;
  }
  state.bootAttempt = null;

  const restoredVersion =
    state.activeVersion && compareSemver(state.activeVersion, bundledVersion) > 0
      ? state.activeVersion
      : bundledVersion;

  const notice: UpdateRollbackNotice = {
    failedVersion,
    restoredVersion,
    at: new Date().toISOString(),
    reason,
  };
  state.lastRollback = notice;
  saveUpdateStateAtomic(state, updatesRootDir);
  return notice;
}

export function registerPendingRelease(
  version: string,
  updatesRootDir: string = getDefaultUpdatesRootDir()
): UpdateStateFile {
  const state = loadUpdateState(updatesRootDir);
  state.pendingVersion = version;
  state.bootAttempt = null;
  // Remove from badVersions only if explicitly re-staged
  state.badVersions = state.badVersions.filter((v) => v !== version);
  saveUpdateStateAtomic(state, updatesRootDir);
  return state;
}

export function clearRollbackNotice(
  updatesRootDir: string = getDefaultUpdatesRootDir()
): UpdateStateFile {
  const state = loadUpdateState(updatesRootDir);
  if (state.lastRollback !== null) {
    state.lastRollback = null;
    saveUpdateStateAtomic(state, updatesRootDir);
  }
  return state;
}

/**
 * Removes old staged release folders (retaining at most `activeVersion`, `previousGoodVersion`,
 * and `pendingVersion`) as well as any abandoned temporary staging directories.
 */
export function pruneObsoleteReleases(
  updatesRootDir: string = getDefaultUpdatesRootDir(),
  bundledVersion?: string
): void {
  const { releasesDir, stagingDir } = getUpdatesLayoutPaths(updatesRootDir);
  const state = loadUpdateState(updatesRootDir);
  const keep = new Set<string>();
  for (const v of [
    state.activeVersion,
    state.previousGoodVersion,
    state.pendingVersion,
  ]) {
    if (!v) continue;
    if (bundledVersion && compareSemver(v, bundledVersion) <= 0) continue;
    keep.add(v);
  }

  if (fs.existsSync(releasesDir)) {
    for (const entry of fs.readdirSync(releasesDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (!keep.has(entry.name)) {
        try {
          fs.rmSync(path.join(releasesDir, entry.name), {
            recursive: true,
            force: true,
          });
        } catch {
          // Best-effort cleanup; ignore locked files
        }
      }
    }
  }

  if (fs.existsSync(stagingDir)) {
    for (const entry of fs.readdirSync(stagingDir, { withFileTypes: true })) {
      try {
        fs.rmSync(path.join(stagingDir, entry.name), {
          recursive: true,
          force: true,
        });
      } catch {
        // Ignore active or locked staging dirs
      }
    }
  }
}
