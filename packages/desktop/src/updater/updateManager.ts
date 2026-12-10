import {
  compareSemver,
  CURRENT_SHELL_ABI_VERSION,
  verifySignedManifest,
  type SignedUpdateManifest,
} from './manifest.js';
import {
  downloadAndStageIncrementalUpdate,
  type LocalReuseSource,
} from './diffDownloader.js';
import { getReleaseDir } from './paths.js';
import {
  clearRollbackNotice,
  loadUpdateState,
  registerPendingRelease,
  saveUpdateStateAtomic,
  validateStagedReleaseDir,
} from './releaseStore.js';
import type {
  UpdateDistributionType,
  UpdateRollbackNotice,
  UpdateStatusSnapshot,
} from './types.js';

export const DEFAULT_GITHUB_OWNER = 'LeGustaVinho';
export const DEFAULT_GITHUB_REPO = 'unity-ui-studio';

export interface HybridUpdateManagerOptions {
  currentVersion: string;
  shellVersion: string;
  bundledVersion: string;
  shellAbiVersion?: number;
  isPackaged: boolean;
  isMacSigned?: boolean;
  updatesRootDir: string;
  localSources: LocalReuseSource[];
  publicKeyPem: string | null;
  rollbackNotice?: UpdateRollbackNotice | null;
  /** Optional override base URL for local/test mock update feeds (only used when provided). */
  customFeedBaseUrl?: string | null;
  githubOwner?: string;
  githubRepo?: string;
  platform?: NodeJS.Platform;
  arch?: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  /** Invoked to cleanly drain bridge server & relaunch app after app-diff staging. */
  onRelaunchApp?: () => Promise<void>;
  /** Invoked to cleanly drain bridge server right before `electron-updater.quitAndInstall()`. */
  onBeforeShellInstall?: () => Promise<void>;
  /** Optional callback to open an external URL in the user's browser. */
  onOpenExternalUrl?: (url: string) => Promise<void>;
}

export function detectDistributionType(
  isPackaged: boolean,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  isMacSigned = false
): UpdateDistributionType {
  if (!isPackaged) return 'dev';
  if (platform === 'win32') {
    if (env.PORTABLE_EXECUTABLE_DIR || env.PORTABLE_EXECUTABLE_FILE) {
      return 'portable';
    }
    return 'nsis';
  }
  if (platform === 'darwin') {
    return isMacSigned ? 'mac-signed' : 'mac-unsigned';
  }
  return 'portable';
}

export function buildPlatformInstallerUrl(
  owner: string,
  repo: string,
  version: string,
  distributionType: UpdateDistributionType,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch
): string {
  const base = `https://github.com/${owner}/${repo}/releases/download/v${version}`;
  if (platform === 'win32') {
    const suffix = distributionType === 'portable' ? 'portable' : 'setup';
    return `${base}/Unity-UI-Studio-${version}-win-x64-${suffix}.exe`;
  }
  if (platform === 'darwin') {
    const macArch = arch === 'arm64' ? 'arm64' : 'x64';
    return `${base}/Unity-UI-Studio-${version}-mac-${macArch}.dmg`;
  }
  return `https://github.com/${owner}/${repo}/releases/tag/v${version}`;
}

export class HybridUpdateManager {
  private readonly opts: HybridUpdateManagerOptions;
  private readonly owner: string;
  private readonly repo: string;
  private readonly platform: NodeJS.Platform;
  private readonly arch: string;
  private readonly shellAbiVersion: number;
  private readonly fetchImpl: typeof fetch;
  private readonly listeners = new Set<(snapshot: UpdateStatusSnapshot) => void>();

  private snapshot: UpdateStatusSnapshot;
  private latestManifest: SignedUpdateManifest | null = null;
  private inFlightCheck: Promise<UpdateStatusSnapshot> | null = null;
  private inFlightDownload: Promise<UpdateStatusSnapshot> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private initialTimer: ReturnType<typeof setTimeout> | null = null;
  private shellAutoUpdater: {
    autoDownload: boolean;
    autoInstallOnAppQuit: boolean;
    checkForUpdates: () => Promise<unknown>;
    quitAndInstall: (isSilent?: boolean, isForceRunAfter?: boolean) => void;
    on: (event: string, listener: (...args: unknown[]) => void) => unknown;
  } | null = null;

  constructor(options: HybridUpdateManagerOptions) {
    this.opts = options;
    this.owner = options.githubOwner ?? DEFAULT_GITHUB_OWNER;
    this.repo = options.githubRepo ?? DEFAULT_GITHUB_REPO;
    this.platform = options.platform ?? process.platform;
    this.arch = options.arch ?? process.arch;
    this.shellAbiVersion = options.shellAbiVersion ?? CURRENT_SHELL_ABI_VERSION;
    this.fetchImpl = options.fetchImpl ?? fetch;

    const distributionType = detectDistributionType(
      options.isPackaged,
      this.platform,
      options.env ?? process.env,
      options.isMacSigned ?? false
    );

    const savedState = loadUpdateState(options.updatesRootDir);
    const hasPending = Boolean(
      savedState.pendingVersion &&
        compareSemver(savedState.pendingVersion, options.currentVersion) > 0 &&
        validateStagedReleaseDir(
          getReleaseDir(options.updatesRootDir, savedState.pendingVersion),
          this.shellAbiVersion
        ).ok
    );

    this.snapshot = {
      phase: hasPending ? 'ready-to-install' : 'idle',
      currentVersion: options.currentVersion,
      shellVersion: options.shellVersion,
      bundledVersion: options.bundledVersion,
      distributionType,
      isPackaged: options.isPackaged,
      availableVersion: hasPending ? savedState.pendingVersion : null,
      installKind: hasPending ? 'app-diff' : null,
      releaseNotes: null,
      releaseUrl: hasPending
        ? `https://github.com/${this.owner}/${this.repo}/releases/tag/v${savedState.pendingVersion}`
        : null,
      downloadUrl: null,
      progress: null,
      lastCheckedAt: savedState.lastCheckedAt,
      errorMessage: null,
      rollbackNotice: options.rollbackNotice ?? null,
    };
  }

  getSnapshot(): UpdateStatusSnapshot {
    return { ...this.snapshot };
  }

  subscribe(listener: (snapshot: UpdateStatusSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private updateSnapshot(patch: Partial<UpdateStatusSnapshot>): UpdateStatusSnapshot {
    this.snapshot = { ...this.snapshot, ...patch };
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      try {
        listener(snap);
      } catch {
        // Ignore subscriber errors
      }
    }
    return snap;
  }

  startBackgroundPolling(
    initialDelayMs = 8_000,
    intervalMs = 4 * 60 * 60 * 1000
  ): void {
    if (!this.opts.isPackaged && !this.opts.customFeedBaseUrl) {
      return;
    }
    this.stopBackgroundPolling();
    this.initialTimer = setTimeout(() => {
      void this.checkForUpdates({ autoDownload: true });
    }, initialDelayMs);
    this.pollTimer = setInterval(() => {
      void this.checkForUpdates({ autoDownload: true });
    }, intervalMs);
  }

  stopBackgroundPolling(): void {
    if (this.initialTimer) {
      clearTimeout(this.initialTimer);
      this.initialTimer = null;
    }
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private getManifestUrl(): string {
    if (this.opts.customFeedBaseUrl) {
      return `${this.opts.customFeedBaseUrl.replace(/\/+$/, '')}/app-update-manifest.json`;
    }
    return `https://github.com/${this.owner}/${this.repo}/releases/latest/download/app-update-manifest.json`;
  }

  private getPackUrl(manifest: SignedUpdateManifest): string {
    if (this.opts.customFeedBaseUrl) {
      return `${this.opts.customFeedBaseUrl.replace(/\/+$/, '')}/${manifest.packFile}`;
    }
    return `https://github.com/${this.owner}/${this.repo}/releases/download/v${manifest.version}/${manifest.packFile}`;
  }

  private getReleaseUrl(version: string): string {
    return `https://github.com/${this.owner}/${this.repo}/releases/tag/v${version}`;
  }

  async checkForUpdates(options: {
    autoDownload?: boolean;
    manual?: boolean;
  } = {}): Promise<UpdateStatusSnapshot> {
    if (this.inFlightCheck) return this.inFlightCheck;

    const task = this.performCheck(options).finally(() => {
      this.inFlightCheck = null;
    });
    this.inFlightCheck = task;
    return task;
  }

  private async performCheck(options: {
    autoDownload?: boolean;
    manual?: boolean;
  }): Promise<UpdateStatusSnapshot> {
    if (!this.opts.isPackaged && !this.opts.customFeedBaseUrl) {
      return this.updateSnapshot({
        phase: 'up-to-date',
        lastCheckedAt: new Date().toISOString(),
        errorMessage: null,
      });
    }

    if (!this.opts.publicKeyPem) {
      return this.updateSnapshot({
        phase: options.manual ? 'error' : 'idle',
        lastCheckedAt: new Date().toISOString(),
        errorMessage:
          'Update signing public key is not configured in this build.',
      });
    }

    if (this.snapshot.phase === 'downloading') {
      return this.getSnapshot();
    }

    this.updateSnapshot({ phase: 'checking', errorMessage: null });

    const checkedAt = new Date().toISOString();
    try {
      const manifestUrl = this.getManifestUrl();
      const res = await this.fetchImpl(manifestUrl, {
        headers: {
          Accept: 'application/json',
          'User-Agent': `Unity-UI-Studio/${this.opts.currentVersion}`,
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(30_000),
      });

      if (res.status === 404) {
        // Latest release does not yet include an incremental manifest
        this.persistLastCheckedAt(checkedAt);
        return this.updateSnapshot({
          phase: 'up-to-date',
          lastCheckedAt: checkedAt,
          errorMessage: null,
        });
      }

      if (!res.ok) {
        throw new Error(`HTTP ${res.status} fetching update manifest`);
      }

      const rawJson: unknown = await res.json();
      const verified = verifySignedManifest(rawJson, this.opts.publicKeyPem);
      if (!verified.ok) {
        throw new Error(`Manifest verification rejected: ${verified.error}`);
      }

      const manifest = verified.manifest;
      this.latestManifest = manifest;
      this.persistLastCheckedAt(checkedAt);

      if (compareSemver(manifest.version, this.opts.currentVersion) <= 0) {
        return this.updateSnapshot({
          phase: 'up-to-date',
          availableVersion: null,
          installKind: null,
          lastCheckedAt: checkedAt,
          errorMessage: null,
        });
      }

      const savedState = loadUpdateState(this.opts.updatesRootDir);
      if (
        savedState.badVersions.includes(manifest.version) &&
        !options.manual
      ) {
        return this.updateSnapshot({
          phase: 'up-to-date',
          lastCheckedAt: checkedAt,
          errorMessage: null,
        });
      }

      const releaseUrl = this.getReleaseUrl(manifest.version);
      const downloadUrl = buildPlatformInstallerUrl(
        this.owner,
        this.repo,
        manifest.version,
        this.snapshot.distributionType,
        this.platform,
        this.arch
      );

      // Check shell ABI compatibility
      const shellCompatible =
        manifest.shellAbiVersion === this.shellAbiVersion &&
        compareSemver(this.opts.shellVersion, manifest.minShellVersion) >= 0;

      if (!shellCompatible) {
        const canUseElectronUpdater =
          this.opts.isPackaged &&
          !this.opts.customFeedBaseUrl &&
          (this.snapshot.distributionType === 'nsis' ||
            this.snapshot.distributionType === 'mac-signed');

        if (canUseElectronUpdater && options.autoDownload !== false) {
          return await this.triggerShellElectronUpdater(manifest, releaseUrl, downloadUrl, checkedAt);
        }

        return this.updateSnapshot({
          phase: 'shell-update-required',
          availableVersion: manifest.version,
          installKind: canUseElectronUpdater ? 'shell-installer' : 'manual-download',
          releaseNotes: manifest.releaseNotes ?? null,
          releaseUrl,
          downloadUrl,
          progress: null,
          lastCheckedAt: checkedAt,
          errorMessage: null,
        });
      }

      // Already staged and intact on disk as pending? Ready immediately!
      if (
        savedState.pendingVersion === manifest.version &&
        validateStagedReleaseDir(
          getReleaseDir(this.opts.updatesRootDir, manifest.version),
          this.shellAbiVersion
        ).ok
      ) {
        return this.updateSnapshot({
          phase: 'ready-to-install',
          availableVersion: manifest.version,
          installKind: 'app-diff',
          releaseNotes: manifest.releaseNotes ?? null,
          releaseUrl,
          downloadUrl,
          lastCheckedAt: checkedAt,
          errorMessage: null,
        });
      }

      this.updateSnapshot({
        availableVersion: manifest.version,
        installKind: 'app-diff',
        releaseNotes: manifest.releaseNotes ?? null,
        releaseUrl,
        downloadUrl,
        lastCheckedAt: checkedAt,
        errorMessage: null,
      });

      if (options.autoDownload !== false) {
        return await this.downloadLatestDiff();
      }

      return this.getSnapshot();
    } catch (err) {
      return this.updateSnapshot({
        phase: options.manual ? 'error' : 'idle',
        lastCheckedAt: checkedAt,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async downloadLatestDiff(): Promise<UpdateStatusSnapshot> {
    if (this.inFlightDownload) return this.inFlightDownload;
    if (!this.latestManifest) {
      return this.checkForUpdates({ autoDownload: true, manual: true });
    }

    const manifest = this.latestManifest;
    const task = (async (): Promise<UpdateStatusSnapshot> => {
      this.updateSnapshot({
        phase: 'downloading',
        availableVersion: manifest.version,
        installKind: 'app-diff',
        errorMessage: null,
        progress: {
          percent: 0,
          downloadedBytes: 0,
          totalDiffBytes: 0,
          fullPayloadBytes: manifest.files.reduce((a, f) => a + f.rawSize, 0),
          reusedPercent: 0,
          filesTotal: manifest.files.length,
          filesUpdated: 0,
        },
      });

      try {
        const result = await downloadAndStageIncrementalUpdate({
          manifest,
          packUrl: this.getPackUrl(manifest),
          updatesRootDir: this.opts.updatesRootDir,
          localSources: this.opts.localSources,
          fetchImpl: this.fetchImpl,
          onProgress: (progress) => {
            this.updateSnapshot({ phase: 'downloading', progress });
          },
        });

        registerPendingRelease(manifest.version, this.opts.updatesRootDir);

        return this.updateSnapshot({
          phase: 'ready-to-install',
          availableVersion: manifest.version,
          installKind: 'app-diff',
          releaseNotes: manifest.releaseNotes ?? null,
          releaseUrl: this.getReleaseUrl(manifest.version),
          progress: {
            percent: 100,
            downloadedBytes: result.downloadedBytes,
            totalDiffBytes: result.totalDiffBytes,
            fullPayloadBytes: result.fullPayloadBytes,
            reusedPercent: result.reusedPercent,
            filesTotal: result.filesTotal,
            filesUpdated: result.filesUpdated,
          },
          errorMessage: null,
        });
      } catch (err) {
        return this.updateSnapshot({
          phase: 'error',
          errorMessage: err instanceof Error ? err.message : String(err),
        });
      }
    })().finally(() => {
      this.inFlightDownload = null;
    });

    this.inFlightDownload = task;
    return task;
  }

  private async triggerShellElectronUpdater(
    manifest: SignedUpdateManifest,
    releaseUrl: string,
    downloadUrl: string,
    checkedAt: string
  ): Promise<UpdateStatusSnapshot> {
    try {
      if (!this.shellAutoUpdater) {
        // Lazy dynamic import so Node-only tests don't require Electron runtime
        const mod = (await import('electron-updater')) as unknown as {
          autoUpdater: HybridUpdateManager['shellAutoUpdater'];
          default?: { autoUpdater: HybridUpdateManager['shellAutoUpdater'] };
        };
        const updater = mod.autoUpdater ?? mod.default?.autoUpdater;
        if (!updater) {
          throw new Error('electron-updater autoUpdater export not available');
        }
        updater.autoDownload = true;
        updater.autoInstallOnAppQuit = false;
        updater.on('download-progress', (p: unknown) => {
          const prog = p as {
            percent?: number;
            transferred?: number;
            total?: number;
          };
          this.updateSnapshot({
            phase: 'downloading',
            installKind: 'shell-installer',
            progress: {
              percent: Math.round(prog.percent ?? 0),
              downloadedBytes: prog.transferred ?? 0,
              totalDiffBytes: prog.total ?? 0,
              fullPayloadBytes: prog.total ?? 0,
              reusedPercent: 0,
              filesTotal: 1,
              filesUpdated: 1,
            },
          });
        });
        updater.on('update-downloaded', () => {
          this.updateSnapshot({
            phase: 'ready-to-install',
            availableVersion: manifest.version,
            installKind: 'shell-installer',
            releaseNotes: manifest.releaseNotes ?? null,
            releaseUrl,
            downloadUrl,
            errorMessage: null,
          });
        });
        updater.on('update-not-available', () => {
          // If latest.yml has not propagated yet, degrade cleanly to manual installer download
          this.updateSnapshot({
            phase: 'shell-update-required',
            availableVersion: manifest.version,
            installKind: 'manual-download',
            releaseNotes: manifest.releaseNotes ?? null,
            releaseUrl,
            downloadUrl,
            progress: null,
            errorMessage: null,
          });
        });
        updater.on('error', () => {
          // Gracefully degrade to manual installer download link
          this.updateSnapshot({
            phase: 'shell-update-required',
            availableVersion: manifest.version,
            installKind: 'manual-download',
            releaseNotes: manifest.releaseNotes ?? null,
            releaseUrl,
            downloadUrl,
            progress: null,
            errorMessage: null,
          });
        });
        this.shellAutoUpdater = updater;
      }

      this.updateSnapshot({
        phase: 'downloading',
        availableVersion: manifest.version,
        installKind: 'shell-installer',
        releaseNotes: manifest.releaseNotes ?? null,
        releaseUrl,
        downloadUrl,
        lastCheckedAt: checkedAt,
        errorMessage: null,
      });

      await this.shellAutoUpdater.checkForUpdates();
      return this.getSnapshot();
    } catch {
      return this.updateSnapshot({
        phase: 'shell-update-required',
        availableVersion: manifest.version,
        installKind: 'manual-download',
        releaseNotes: manifest.releaseNotes ?? null,
        releaseUrl,
        downloadUrl,
        lastCheckedAt: checkedAt,
        errorMessage: null,
      });
    }
  }

  async installAndRestart(): Promise<void> {
    if (this.snapshot.phase === 'shell-update-required') {
      const target = this.snapshot.downloadUrl ?? this.snapshot.releaseUrl;
      if (target && this.opts.onOpenExternalUrl) {
        await this.opts.onOpenExternalUrl(target);
      }
      return;
    }

    if (this.snapshot.phase !== 'ready-to-install') {
      return;
    }

    if (
      this.snapshot.installKind === 'shell-installer' &&
      this.shellAutoUpdater
    ) {
      await this.opts.onBeforeShellInstall?.();
      this.shellAutoUpdater.quitAndInstall(false, true);
      return;
    }

    await this.opts.onRelaunchApp?.();
  }

  async openReleasePage(explicitUrl?: string): Promise<void> {
    const candidate =
      explicitUrl ??
      this.snapshot.downloadUrl ??
      this.snapshot.releaseUrl ??
      `https://github.com/${this.owner}/${this.repo}/releases/latest`;
    const repoPrefix = `https://github.com/${this.owner}/${this.repo}/`.toLowerCase();
    if (!candidate.toLowerCase().startsWith(repoPrefix)) {
      return;
    }
    await this.opts.onOpenExternalUrl?.(candidate);
  }

  dismissRollbackNotice(): UpdateStatusSnapshot {
    clearRollbackNotice(this.opts.updatesRootDir);
    return this.updateSnapshot({ rollbackNotice: null });
  }

  private persistLastCheckedAt(checkedAt: string): void {
    try {
      const state = loadUpdateState(this.opts.updatesRootDir);
      state.lastCheckedAt = checkedAt;
      saveUpdateStateAtomic(state, this.opts.updatesRootDir);
    } catch {
      // Best effort
    }
  }
}
