import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  createId,
  UNITY_SYNC_PROTOCOL_VERSION,
  type UnityEnvironmentStatus,
  type UnitySyncActionRequired,
  type UnitySyncCatalog,
  type UnitySyncDeltaPayload,
  type UnitySyncEditorResolution,
  type UnitySyncJobSnapshot,
  type UnitySyncStepId,
  type UnitySyncStepState,
  type UnitySyncStepStatus,
} from '@unity-ui-studio/schema';
import {
  computeIncrementalDiskDiff,
  type DiskFileFingerprint,
  normalizeScanFolders,
} from './incrementalDiskDiff.js';
import {
  DefaultUnityCliClient,
  isUnity6OrNewer,
  normalizeUnityProjectPath,
  readUnityProjectVersion,
  type UnityCliClient,
} from './unityCli.js';
import { UnityCatalogManager } from './unityCatalogManager.js';
import {
  compareSemver,
  ensureUnityPackageInstalled,
} from './unityPackageInstaller.js';

interface LiveEditorRegistration {
  projectPath: string;
  normalizedPath: string;
  pid: number;
  editorVersion: string;
  packageVersion: string;
  lastSeenAt: number;
}

interface PendingLiveJob {
  jobId: string;
  requestFile: string;
  bridgeUrl: string;
}

interface ActiveJobRuntime {
  snapshot: UnitySyncJobSnapshot;
  abortController: AbortController;
  startedAtMs: number;
  diskFingerprints?: Map<string, DiskFileFingerprint>;
  scriptSignature?: string;
  requiredVersion?: string;
  requiredChangeset?: string;
  resolvedEditorVersion?: string;
  cliPath?: string;
  tempRequestFile?: string;
  tempLogFile?: string;
  deltaPromiseResolve?: (catalog: UnitySyncCatalog) => void;
  deltaPromiseReject?: (err: Error) => void;
  editorResolutionResolve?: (choice: UnitySyncEditorResolution) => void;
  actionResumeResolve?: () => void;
}

export interface UnitySyncOrchestratorOptions {
  catalogManager: UnityCatalogManager;
  bundledUnityPackageDir: string;
  getBridgeBaseUrl: () => string;
  broadcast: (event: string, payload: unknown) => void;
  cliClient?: UnityCliClient;
  packageCacheDir?: string;
}

function createInitialSteps(): UnitySyncStepState[] {
  return [
    { id: 'cli', label: 'Unity CLI', status: 'pending' },
    { id: 'project', label: 'Validate Unity project', status: 'pending' },
    { id: 'diff', label: 'Detect incremental changes', status: 'pending' },
    { id: 'editor', label: 'Unity Editor version', status: 'pending' },
    { id: 'license', label: 'Unity license', status: 'pending' },
    { id: 'package', label: 'Unity UI Studio package', status: 'pending' },
    { id: 'unity-sync', label: 'Sync changed assets from Unity', status: 'pending' },
    { id: 'apply', label: 'Update Studio catalog', status: 'pending' },
  ];
}

function countNineSlice(catalog: UnitySyncCatalog): number {
  return catalog.sprites.filter(
    (s) =>
      s.border.left > 0 ||
      s.border.right > 0 ||
      s.border.top > 0 ||
      s.border.bottom > 0
  ).length;
}

export class UnitySyncOrchestrator {
  private readonly catalogManager: UnityCatalogManager;
  private readonly bundledUnityPackageDir: string;
  private readonly getBridgeBaseUrl: () => string;
  private readonly broadcast: (event: string, payload: unknown) => void;
  private readonly cli: UnityCliClient;
  private readonly packageCacheDir?: string;

  private jobs = new Map<string, ActiveJobRuntime>();
  private currentActiveJobId: string | null = null;
  private liveEditors = new Map<string, LiveEditorRegistration>();
  private pendingLiveJobs = new Map<string, PendingLiveJob>();

  constructor(options: UnitySyncOrchestratorOptions) {
    this.catalogManager = options.catalogManager;
    this.bundledUnityPackageDir = options.bundledUnityPackageDir;
    this.getBridgeBaseUrl = options.getBridgeBaseUrl;
    this.broadcast = options.broadcast;
    this.cli = options.cliClient ?? new DefaultUnityCliClient();
    this.packageCacheDir = options.packageCacheDir;
  }

  getJobSnapshot(jobId: string): UnitySyncJobSnapshot | null {
    const rt = this.jobs.get(jobId);
    if (!rt) return null;
    return this.materializeSnapshot(rt);
  }

  getActiveJobSnapshot(): UnitySyncJobSnapshot | null {
    if (!this.currentActiveJobId) return null;
    return this.getJobSnapshot(this.currentActiveJobId);
  }

  private materializeSnapshot(rt: ActiveJobRuntime): UnitySyncJobSnapshot {
    return {
      ...rt.snapshot,
      elapsedMs:
        rt.snapshot.status === 'running' || rt.snapshot.status === 'awaiting-action'
          ? Date.now() - rt.startedAtMs
          : rt.snapshot.elapsedMs,
      steps: rt.snapshot.steps.map((s) => ({ ...s })),
      logs: rt.snapshot.logs.slice(-60),
    };
  }

  private emitJobUpdate(rt: ActiveJobRuntime): void {
    this.broadcast('unity:sync-job', this.materializeSnapshot(rt));
  }

  private appendLog(rt: ActiveJobRuntime, line: string): void {
    const clean = line.trim();
    if (!clean) return;
    rt.snapshot.logs.push(clean);
    if (rt.snapshot.logs.length > 120) {
      rt.snapshot.logs.splice(0, rt.snapshot.logs.length - 120);
    }
  }

  private setStep(
    rt: ActiveJobRuntime,
    stepId: UnitySyncStepId,
    status: UnitySyncStepStatus,
    detail?: string,
    progress?: number
  ): void {
    const step = rt.snapshot.steps.find((s) => s.id === stepId);
    if (step) {
      step.status = status;
      if (detail !== undefined) step.detail = detail;
      if (progress !== undefined) step.progress = progress;
    }
    if (detail) {
      rt.snapshot.stageLabel = detail;
    }
    this.emitJobUpdate(rt);
  }

  async getEnvironmentStatus(): Promise<UnityEnvironmentStatus> {
    const cliPath = await this.cli.resolveCliPath();
    if (!cliPath) {
      return {
        platform: process.platform,
        cliInstalled: false,
        cliVersion: null,
        cliPath: null,
        installedEditors: [],
        runningEditors: [],
        registeredProjects: [],
        authLoggedIn: null,
        authUser: null,
        licenseActive: null,
      };
    }

    const [cliVersion, installedEditors, runningEditors, registeredProjects, auth, license] =
      await Promise.all([
        this.cli.getVersion(cliPath).catch(() => null),
        this.cli.listInstalledEditors(cliPath).catch(() => []),
        this.cli.listRunningEditors(cliPath).catch(() => []),
        this.cli.listRegisteredProjects(cliPath).catch(() => []),
        this.cli.getAuthStatus(cliPath).catch(() => null),
        this.cli.getLicenseStatus(cliPath).catch(() => null),
      ]);

    return {
      platform: process.platform,
      cliInstalled: true,
      cliVersion,
      cliPath,
      installedEditors,
      runningEditors,
      registeredProjects,
      authLoggedIn: auth ? auth.loggedIn : null,
      authUser: auth?.user ?? null,
      licenseActive: license ? license.active : null,
    };
  }

  /**
   * Handles polls from `UIStudioEditorLiveBridge` running inside an interactive Unity Editor.
   */
  handleLiveEditorPoll(payload: {
    projectPath: string;
    pid: number;
    editorVersion: string;
    packageVersion: string;
  }): { ok: true; pendingJob: PendingLiveJob | null } {
    const normalizedPath = normalizeUnityProjectPath(payload.projectPath);
    this.liveEditors.set(normalizedPath, {
      projectPath: payload.projectPath,
      normalizedPath,
      pid: payload.pid,
      editorVersion: payload.editorVersion,
      packageVersion: payload.packageVersion,
      lastSeenAt: Date.now(),
    });
    this.catalogManager.recordEditorHeartbeat();
    this.broadcast('unity:editor-status', { connected: true });

    // Wake any job waiting for this Editor to load the package
    if (this.currentActiveJobId) {
      const rt = this.jobs.get(this.currentActiveJobId);
      if (
        rt &&
        rt.snapshot.status === 'awaiting-action' &&
        rt.snapshot.actionRequired?.kind === 'focus-unity-editor' &&
        normalizeUnityProjectPath(rt.snapshot.projectPath) === normalizedPath &&
        compareSemver(payload.packageVersion, UNITY_SYNC_PROTOCOL_VERSION) >= 0
      ) {
        rt.actionResumeResolve?.();
        rt.actionResumeResolve = undefined;
      }
    }

    const pending = this.pendingLiveJobs.get(normalizedPath) ?? null;
    if (pending) {
      this.pendingLiveJobs.delete(normalizedPath);
    }
    return { ok: true, pendingJob: pending };
  }

  private getFreshLiveEditor(projectPath: string): LiveEditorRegistration | null {
    const key = normalizeUnityProjectPath(projectPath);
    const reg = this.liveEditors.get(key);
    if (!reg) return null;
    if (Date.now() - reg.lastSeenAt > 15_000) {
      this.liveEditors.delete(key);
      return null;
    }
    return reg;
  }

  /**
   * Starts a unified incremental sync job and runs it asynchronously while streaming
   * live progress updates over WebSocket (`unity:sync-job`).
   */
  startSync(params: {
    projectPath: string;
    scanFolders?: string[];
    forceFull?: boolean;
    editorVersionOverride?: string;
  }): UnitySyncJobSnapshot {
    if (this.currentActiveJobId) {
      const existing = this.jobs.get(this.currentActiveJobId);
      if (
        existing &&
        (existing.snapshot.status === 'running' ||
          existing.snapshot.status === 'awaiting-action')
      ) {
        return this.materializeSnapshot(existing);
      }
    }

    const jobId = createId('sync');
    const resolvedProjectPath = path.resolve(params.projectPath.trim());
    const scanFolders = normalizeScanFolders(params.scanFolders ?? ['Assets']);

    const rt: ActiveJobRuntime = {
      snapshot: {
        jobId,
        projectPath: resolvedProjectPath,
        scanFolders,
        forceFull: Boolean(params.forceFull),
        editorVersion: params.editorVersionOverride,
        status: 'running',
        progress: 2,
        stageLabel: 'Starting Unity Sync...',
        steps: createInitialSteps(),
        logs: [],
        startedAt: new Date().toISOString(),
        elapsedMs: 0,
      },
      abortController: new AbortController(),
      startedAtMs: Date.now(),
      resolvedEditorVersion: params.editorVersionOverride,
    };

    this.jobs.set(jobId, rt);
    this.currentActiveJobId = jobId;
    this.emitJobUpdate(rt);

    void this.runJobPipeline(rt).catch((err) => {
      this.failJob(rt, 'Unity Sync failed', err instanceof Error ? err.message : String(err));
    });

    return this.materializeSnapshot(rt);
  }

  /**
   * Resolves the `missing-editor-version` pause after user confirmation:
   * either install the exact required Unity version OR use an already-installed Unity 6+ version.
   */
  resolveEditorChoice(
    jobId: string,
    choice: UnitySyncEditorResolution
  ): UnitySyncJobSnapshot {
    const rt = this.jobs.get(jobId);
    if (!rt) {
      throw new Error(`Sync job '${jobId}' not found.`);
    }
    if (
      rt.snapshot.status !== 'awaiting-action' ||
      rt.snapshot.actionRequired?.kind !== 'missing-editor-version' ||
      !rt.editorResolutionResolve
    ) {
      throw new Error('This sync job is not waiting for a Unity Editor version choice.');
    }

    rt.snapshot.status = 'running';
    rt.snapshot.actionRequired = undefined;
    this.emitJobUpdate(rt);

    const resolve = rt.editorResolutionResolve;
    rt.editorResolutionResolve = undefined;
    resolve(choice);
    return this.materializeSnapshot(rt);
  }

  /**
   * Resumes a job paused for auth-login or license-activate.
   */
  resumePausedJob(jobId: string): UnitySyncJobSnapshot {
    const rt = this.jobs.get(jobId);
    if (!rt) throw new Error(`Sync job '${jobId}' not found.`);
    if (rt.snapshot.status === 'awaiting-action' && rt.actionResumeResolve) {
      rt.snapshot.status = 'running';
      rt.snapshot.actionRequired = undefined;
      this.emitJobUpdate(rt);
      const resolve = rt.actionResumeResolve;
      rt.actionResumeResolve = undefined;
      resolve();
    }
    return this.materializeSnapshot(rt);
  }

  async triggerAuthLogin(): Promise<{ ok: boolean; authUrl?: string; message?: string }> {
    let cliPath = await this.cli.resolveCliPath();
    if (!cliPath) {
      cliPath = await this.cli.installCli();
    }
    return await this.cli.loginAuth(cliPath);
  }

  async triggerLicenseActivate(
    mode: 'entitlement' | 'personal' = 'entitlement'
  ): Promise<{ ok: boolean; message?: string }> {
    let cliPath = await this.cli.resolveCliPath();
    if (!cliPath) {
      cliPath = await this.cli.installCli();
    }
    return await this.cli.activateLicense(cliPath, mode);
  }

  cancelJob(jobId: string): boolean {
    const rt = this.jobs.get(jobId);
    if (!rt) return false;
    if (
      rt.snapshot.status !== 'running' &&
      rt.snapshot.status !== 'awaiting-action'
    ) {
      return false;
    }

    rt.abortController.abort();
    rt.snapshot.status = 'cancelled';
    rt.snapshot.actionRequired = undefined;
    rt.snapshot.stageLabel = 'Sync cancelled by user.';
    rt.snapshot.finishedAt = new Date().toISOString();
    rt.snapshot.elapsedMs = Date.now() - rt.startedAtMs;
    if (this.currentActiveJobId === jobId) {
      this.currentActiveJobId = null;
    }
    rt.deltaPromiseReject?.(new Error('Sync cancelled by user.'));
    this.emitJobUpdate(rt);
    void this.cleanupTempFiles(rt);
    return true;
  }

  reportUnityProgress(
    jobId: string,
    payload: { progress?: number; stageLabel?: string; error?: string }
  ): void {
    const rt = this.jobs.get(jobId);
    if (!rt || rt.snapshot.status !== 'running') return;
    if (payload.error) {
      this.appendLog(rt, `Unity error: ${payload.error}`);
      return;
    }
    const localPct =
      typeof payload.progress === 'number'
        ? Math.max(0, Math.min(1, payload.progress))
        : 0;
    const globalPct = Math.round(52 + localPct * 40);
    rt.snapshot.progress = Math.max(rt.snapshot.progress, globalPct);
    const label = payload.stageLabel || 'Syncing assets in Unity...';
    this.setStep(rt, 'unity-sync', 'running', label, Math.round(localPct * 100));
  }

  /**
   * Called by `POST /api/unity/sync/delta` when Unity pushes the incremental delta.
   */
  async receiveDelta(delta: UnitySyncDeltaPayload): Promise<UnitySyncCatalog> {
    const rt = delta.jobId ? this.jobs.get(delta.jobId) : undefined;
    const catalog = await this.catalogManager.applyDelta(
      delta,
      rt?.diskFingerprints,
      rt?.scriptSignature
    );

    this.broadcast('unity:catalog-updated', {
      source: catalog.source,
      spriteCount: catalog.sprites.length,
      fontCount: catalog.fonts.length,
      spriteAtlasCount: catalog.spriteAtlases?.length ?? 0,
      prefabCount: catalog.prefabs.length,
      stats: delta.stats,
    });

    if (rt?.deltaPromiseResolve) {
      const resolve = rt.deltaPromiseResolve;
      rt.deltaPromiseResolve = undefined;
      rt.deltaPromiseReject = undefined;
      resolve(catalog);
    }

    return catalog;
  }

  private checkAborted(rt: ActiveJobRuntime): void {
    if (rt.abortController.signal.aborted) {
      throw new Error('Sync cancelled by user.');
    }
  }

  private async runJobPipeline(rt: ActiveJobRuntime): Promise<void> {
    const signal = rt.abortController.signal;

    try {
      // -------------------------------------------------------------------
      // Step 1: Resolve or auto-install Unity CLI (Windows & macOS)
      // -------------------------------------------------------------------
      this.setStep(rt, 'cli', 'running', 'Checking Unity CLI...');
      rt.snapshot.progress = 5;
      let cliPath = await this.cli.resolveCliPath();
      this.checkAborted(rt);

      if (!cliPath) {
        this.setStep(
          rt,
          'cli',
          'running',
          `Installing Unity CLI automatically (${process.platform === 'win32' ? 'Windows' : 'macOS'})...`
        );
        rt.snapshot.progress = 10;
        cliPath = await this.cli.installCli((line) => {
          this.appendLog(rt, line);
          this.emitJobUpdate(rt);
        }, signal);
        this.checkAborted(rt);
      }
      rt.cliPath = cliPath;
      const cliVer = await this.cli.getVersion(cliPath);
      this.setStep(
        rt,
        'cli',
        'done',
        cliVer ? `Unity CLI ${cliVer} ready` : 'Unity CLI ready'
      );
      rt.snapshot.progress = 15;

      // -------------------------------------------------------------------
      // Step 2: Validate Unity project & ProjectVersion.txt (Unity 6+)
      // -------------------------------------------------------------------
      this.setStep(rt, 'project', 'running', 'Validating Unity project...');
      try {
        await fs.access(path.join(rt.snapshot.projectPath, 'Assets'));
      } catch {
        this.failJob(
          rt,
          'Invalid Unity project folder',
          `The folder "${rt.snapshot.projectPath}" does not contain an Assets/ directory.`,
          'Select the root Unity project directory that directly contains Assets/ and ProjectSettings/.'
        );
        return;
      }

      const versionInfo = await readUnityProjectVersion(rt.snapshot.projectPath);
      if (!versionInfo) {
        this.failJob(
          rt,
          'Missing ProjectVersion.txt',
          `Could not read ProjectSettings/ProjectVersion.txt inside "${rt.snapshot.projectPath}".`,
          'Make sure this is a valid Unity project directory.'
        );
        return;
      }

      if (!isUnity6OrNewer(versionInfo.editorVersion)) {
        this.setStep(
          rt,
          'project',
          'error',
          `Unsupported Unity version (${versionInfo.editorVersion})`
        );
        this.failJob(
          rt,
          'Unity 6+ required',
          `This project targets Unity ${versionInfo.editorVersion}, but Unity UI Studio requires Unity 6 (6000.0 or newer).`,
          'Upgrade the project to Unity 6 to use automatic Unity Sync and deterministic uGUI 2.0 export.'
        );
        return;
      }

      rt.requiredVersion = versionInfo.editorVersion;
      rt.requiredChangeset = versionInfo.changeset;
      rt.snapshot.editorVersion =
        rt.resolvedEditorVersion ?? versionInfo.editorVersion;
      this.setStep(
        rt,
        'project',
        'done',
        `Unity ${versionInfo.editorVersion} project validated`
      );
      rt.snapshot.progress = 22;

      // -------------------------------------------------------------------
      // Step 3: Fast Stage 1 Pre-flight Incremental Disk Diff (~100ms)
      // -------------------------------------------------------------------
      this.setStep(
        rt,
        'diff',
        'running',
        'Scanning for added, modified, or removed assets...'
      );
      const { catalog: cachedCatalog, syncState } =
        await this.catalogManager.loadProjectState(rt.snapshot.projectPath);
      const diskDiff = await computeIncrementalDiskDiff(
        rt.snapshot.projectPath,
        rt.snapshot.scanFolders,
        syncState,
        rt.snapshot.forceFull
      );
      this.checkAborted(rt);

      rt.diskFingerprints = diskDiff.currentFilesByGuid;
      rt.scriptSignature = diskDiff.scriptSignature;
      this.appendLog(rt, `Pre-flight diff: ${diskDiff.classification} (${diskDiff.reason})`);

      // Fast-Path A: Zero changes -> complete immediately without launching Unity!
      if (diskDiff.classification === 'noop' && cachedCatalog) {
        this.setStep(rt, 'diff', 'done', 'No changes detected');
        this.setStep(rt, 'editor', 'skipped', 'Skipped (already up to date)');
        this.setStep(rt, 'license', 'skipped', 'Skipped');
        this.setStep(rt, 'package', 'skipped', 'Skipped');
        this.setStep(rt, 'unity-sync', 'skipped', 'Skipped (no Unity launch needed)');
        this.setStep(rt, 'apply', 'done', 'Catalog already up to date');

        const unchangedCount = Object.values(syncState?.assetsByGuid ?? {}).filter(
          (r) => r.kind !== 'other'
        ).length;
        rt.snapshot.mode = 'fast-noop';
        rt.snapshot.stats = {
          added: 0,
          modified: 0,
          removed: 0,
          unchanged: unchangedCount,
          rasterized: 0,
        };
        this.completeJob(rt, cachedCatalog, 'Already up to date (0 changes detected)');
        this.broadcast('unity:catalog-updated', {
          source: cachedCatalog.source,
          spriteCount: cachedCatalog.sprites.length,
          fontCount: cachedCatalog.fonts.length,
          spriteAtlasCount: cachedCatalog.spriteAtlases?.length ?? 0,
          prefabCount: cachedCatalog.prefabs.length,
          stats: rt.snapshot.stats,
        });
        return;
      }

      // Fast-Path B: Removals only -> prune catalog cleanly without launching Unity!
      if (diskDiff.classification === 'removals-only' && cachedCatalog) {
        this.setStep(rt, 'diff', 'done', diskDiff.reason);
        this.setStep(rt, 'editor', 'skipped', 'Skipped (removals only)');
        this.setStep(rt, 'license', 'skipped', 'Skipped');
        this.setStep(rt, 'package', 'skipped', 'Skipped');
        this.setStep(rt, 'unity-sync', 'skipped', 'Skipped (fast prune)');
        this.setStep(rt, 'apply', 'running', 'Removing deleted assets from catalog...');

        const { catalog: prunedCatalog, stats } =
          await this.catalogManager.applyRemovalsOnly(
            rt.snapshot.projectPath,
            diskDiff.removedGuids,
            rt.snapshot.scanFolders,
            diskDiff.scriptSignature
          );
        this.setStep(rt, 'apply', 'done', `Removed ${stats.removed} deleted asset(s)`);
        rt.snapshot.mode = 'fast-prune';
        rt.snapshot.stats = stats;
        this.broadcast('unity:catalog-updated', {
          source: prunedCatalog.source,
          spriteCount: prunedCatalog.sprites.length,
          fontCount: prunedCatalog.fonts.length,
          spriteAtlasCount: prunedCatalog.spriteAtlases?.length ?? 0,
          prefabCount: prunedCatalog.prefabs.length,
          stats,
        });
        this.completeJob(
          rt,
          prunedCatalog,
          `Removed ${stats.removed} deleted asset(s) without opening Unity`
        );
        return;
      }

      this.setStep(rt, 'diff', 'done', diskDiff.reason);
      rt.snapshot.progress = 28;

      // -------------------------------------------------------------------
      // Step 4: Check Running Editor OR Required Unity Editor Version
      // (Pause & confirm with user before installing a missing Unity version,
      //  offering any already-installed Unity 6+ editor!)
      // -------------------------------------------------------------------
      this.setStep(rt, 'editor', 'running', 'Checking installed Unity Editors...');
      const [installedEditors, runningEditors] = await Promise.all([
        this.cli.listInstalledEditors(cliPath),
        this.cli.listRunningEditors(cliPath),
      ]);
      this.checkAborted(rt);

      const runningForProject = runningEditors.find(
        (r) =>
          normalizeUnityProjectPath(r.projectPath) ===
          normalizeUnityProjectPath(rt.snapshot.projectPath)
      );

      if (runningForProject) {
        rt.resolvedEditorVersion =
          runningForProject.editorVersion ?? rt.requiredVersion;
        rt.snapshot.editorVersion = rt.resolvedEditorVersion;
        this.setStep(
          rt,
          'editor',
          'done',
          `Reusing open Unity Editor (${rt.resolvedEditorVersion ?? 'running'})`
        );
        this.setStep(rt, 'license', 'skipped', 'Active in open Unity Editor');
        rt.snapshot.progress = 42;
      } else {
        const targetVer = rt.resolvedEditorVersion ?? rt.requiredVersion!;
        const exactInstalled = installedEditors.find(
          (e) => e.version === targetVer
        );

        if (exactInstalled) {
          rt.resolvedEditorVersion = exactInstalled.version;
          rt.snapshot.editorVersion = exactInstalled.version;
          this.setStep(
            rt,
            'editor',
            'done',
            `Unity ${exactInstalled.version} installed`
          );
        } else {
          // Confirm with the user before downloading ~3-6 GB, and offer already-installed Unity 6+ versions!
          const compatibleInstalled = installedEditors.filter((e) =>
            isUnity6OrNewer(e.version)
          );
          this.setStep(
            rt,
            'editor',
            'warning',
            `Unity ${targetVer} is not installed — awaiting your choice`
          );
          const choice = await this.waitForEditorChoice(rt, {
            kind: 'missing-editor-version',
            title: `Unity ${targetVer} is not installed`,
            message:
              compatibleInstalled.length > 0
                ? `This project uses Unity ${targetVer}, which is not installed on this machine. You can install Unity ${targetVer} now (~3–6 GB) or run Sync using one of your already-installed Unity 6+ versions.`
                : `This project uses Unity ${targetVer}, which is not installed on this machine. Confirm below to download and install Unity ${targetVer} automatically (~3–6 GB).`,
            requiredEditorVersion: targetVer,
            installedEditors: compatibleInstalled,
          });
          this.checkAborted(rt);

          if (choice.action === 'use-installed') {
            rt.resolvedEditorVersion = choice.editorVersion;
            rt.snapshot.editorVersion = choice.editorVersion;
            this.appendLog(
              rt,
              `User chose installed Unity ${choice.editorVersion} instead of ${targetVer}.`
            );
            this.setStep(
              rt,
              'editor',
              'done',
              `Using installed Unity ${choice.editorVersion}`
            );
          } else {
            this.setStep(
              rt,
              'editor',
              'running',
              `Downloading & installing Unity ${targetVer}...`,
              0
            );
            const installRes = await this.cli.installEditor(
              cliPath,
              targetVer,
              rt.requiredChangeset,
              (ev) => {
                this.appendLog(rt, ev.message);
                rt.snapshot.progress = Math.round(28 + (ev.percent / 100) * 14);
                this.setStep(rt, 'editor', 'running', ev.message, ev.percent);
              },
              signal
            );
            this.checkAborted(rt);
            if (!installRes.ok) {
              this.setStep(rt, 'editor', 'error', 'Unity Editor installation failed');
              this.failJob(
                rt,
                `Failed to install Unity ${targetVer}`,
                installRes.error || 'Unity Editor installation failed.',
                process.platform === 'win32'
                  ? 'If Windows prompted for administrator permission (UAC), approve it and try again.'
                  : 'Check your internet connection and disk space, then try again.'
              );
              return;
            }
            rt.resolvedEditorVersion = targetVer;
            rt.snapshot.editorVersion = targetVer;
            this.setStep(rt, 'editor', 'done', `Unity ${targetVer} installed`);
          }
        }
        rt.snapshot.progress = 38;

        // -----------------------------------------------------------------
        // Step 5: Verify active Unity license before headless launch
        // -----------------------------------------------------------------
        this.setStep(rt, 'license', 'running', 'Checking Unity license...');
        let lic = await this.cli.getLicenseStatus(cliPath);
        this.checkAborted(rt);

        while (!lic.active) {
          const auth = await this.cli.getAuthStatus(cliPath);
          const needsLogin = !auth.loggedIn;
          this.setStep(
            rt,
            'license',
            'warning',
            needsLogin
              ? 'Unity sign-in required'
              : 'Unity license activation required'
          );
          await this.waitForUserAction(rt, {
            kind: needsLogin ? 'auth-login' : 'license-activate',
            title: needsLogin
              ? 'Sign in to Unity required'
              : 'Active Unity license required',
            message: needsLogin
              ? 'Headless Unity Sync needs a signed-in Unity account with an active license. Click below to sign in via your browser, then Sync will resume automatically.'
              : 'You are signed in to Unity, but no active license was found on this machine. Activate your Unity license (or free Unity Personal license) to continue.',
            canAutoFix: true,
          });
          this.checkAborted(rt);
          this.setStep(rt, 'license', 'running', 'Re-checking Unity license...');
          lic = await this.cli.getLicenseStatus(cliPath);
          this.checkAborted(rt);
        }

        this.setStep(rt, 'license', 'done', 'Unity license active');
        rt.snapshot.progress = 44;
      }

      // -------------------------------------------------------------------
      // Step 6: Ensure com.cozyorchards.unity-ui-studio package is installed
      // -------------------------------------------------------------------
      this.setStep(
        rt,
        'package',
        'running',
        'Ensuring Unity UI Studio package is installed in project...'
      );
      const pkgRes = await ensureUnityPackageInstalled(
        rt.snapshot.projectPath,
        this.bundledUnityPackageDir,
        this.packageCacheDir
      );
      this.checkAborted(rt);
      this.appendLog(
        rt,
        `Package ${pkgRes.status} (${pkgRes.installedVersion ?? 'current'}): ${pkgRes.manifestReference}`
      );
      this.setStep(
        rt,
        'package',
        'done',
        pkgRes.status === 'already-installed'
          ? `Package ready (v${pkgRes.installedVersion ?? UNITY_SYNC_PROTOCOL_VERSION})`
          : `Package ${pkgRes.status} automatically (v${pkgRes.installedVersion ?? UNITY_SYNC_PROTOCOL_VERSION})`
      );
      rt.snapshot.progress = 50;

      // -------------------------------------------------------------------
      // Step 7: Execute Unity Incremental Export (Headless CLI OR Open Editor)
      // -------------------------------------------------------------------
      const bridgeUrl = this.getBridgeBaseUrl();
      const requestPayload = await this.catalogManager.buildIncrementalSyncRequest({
        projectPath: rt.snapshot.projectPath,
        scanFolders: rt.snapshot.scanFolders,
        forceFull: rt.snapshot.forceFull,
        jobId: rt.snapshot.jobId,
        bridgeUrl,
      });

      const tmpDir = path.join(os.tmpdir(), 'unity-ui-studio-sync');
      await fs.mkdir(tmpDir, { recursive: true });
      const requestFile = path.join(tmpDir, `${rt.snapshot.jobId}.request.json`);
      const logFile = path.join(tmpDir, `${rt.snapshot.jobId}.unity.log`);
      await fs.writeFile(requestFile, JSON.stringify(requestPayload), 'utf8');
      rt.tempRequestFile = requestFile;
      rt.tempLogFile = logFile;

      const deltaPromise = new Promise<UnitySyncCatalog>((resolve, reject) => {
        rt.deltaPromiseResolve = resolve;
        rt.deltaPromiseReject = reject;
      });

      if (runningForProject) {
        await this.executeAgainstOpenEditor(
          rt,
          cliPath,
          runningForProject.hasPipeline,
          pkgRes.changed,
          requestFile,
          bridgeUrl,
          deltaPromise
        );
      } else {
        rt.snapshot.mode = 'headless-cli';
        const chosenVer = rt.resolvedEditorVersion ?? rt.requiredVersion!;
        this.setStep(
          rt,
          'unity-sync',
          'running',
          `Running Unity ${chosenVer} headless in background...`,
          5
        );
        const runRes = await this.cli.runHeadlessSync(
          cliPath,
          rt.snapshot.projectPath,
          chosenVer,
          { requestFile, bridgeUrl, jobId: rt.snapshot.jobId },
          logFile,
          (line) => this.appendLog(rt, line),
          signal
        );
        this.checkAborted(rt);

        if (!runRes.ok) {
          this.setStep(rt, 'unity-sync', 'error', 'Headless Unity Sync failed');
          if (runRes.compileErrors.length > 0) {
            this.failJob(
              rt,
              'Unity project has C# compile errors',
              'Unity could not run the sync exporter because the project has C# compilation errors.',
              'Fix the compile errors listed below in your Unity project and run Sync again.',
              runRes.compileErrors
            );
          } else {
            this.failJob(
              rt,
              'Headless Unity Sync failed',
              runRes.error || `Unity exited with code ${runRes.exitCode}.`,
              `Inspect the sync log at: ${logFile}`
            );
          }
          return;
        }
      }

      // -------------------------------------------------------------------
      // Step 8: Confirm delta applied & finish
      // -------------------------------------------------------------------
      this.setStep(rt, 'apply', 'running', 'Finalizing Studio catalog...');
      rt.snapshot.progress = 95;

      const updatedCatalog = await Promise.race([
        deltaPromise,
        new Promise<never>((_, reject) => {
          const t = setTimeout(
            () =>
              reject(
                new Error(
                  'Unity completed without delivering a sync delta to Bridge Server.'
                )
              ),
            15_000
          );
          t.unref();
        }),
      ]);

      this.setStep(rt, 'unity-sync', 'done', 'Unity assets synced');
      this.setStep(rt, 'apply', 'done', 'Studio catalog updated');
      rt.snapshot.stats = updatedCatalog.lastSyncStats;
      const st = updatedCatalog.lastSyncStats;
      const msg = st
        ? `Synced +${st.added} added, ~${st.modified} modified, -${st.removed} removed (${st.unchanged} unchanged)`
        : 'Sync completed';
      this.completeJob(rt, updatedCatalog, msg);
    } catch (err) {
      if (rt.abortController.signal.aborted || rt.snapshot.status === 'cancelled') {
        return;
      }
      this.failJob(
        rt,
        'Unity Sync failed',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      await this.cleanupTempFiles(rt);
    }
  }

  private async executeAgainstOpenEditor(
    rt: ActiveJobRuntime,
    cliPath: string,
    hasPipeline: boolean,
    packageJustChanged: boolean,
    requestFile: string,
    bridgeUrl: string,
    deltaPromise: Promise<UnitySyncCatalog>
  ): Promise<void> {
    const signal = rt.abortController.signal;

    // Path 1: Open Unity Editor with com.unity.pipeline ready -> instant CLI command!
    if (hasPipeline) {
      const pipeStatus = await this.cli.getPipelineStatus(
        cliPath,
        rt.snapshot.projectPath
      );
      if (pipeStatus.safeModeErrors && pipeStatus.safeModeErrors.length > 0) {
        this.setStep(rt, 'unity-sync', 'error', 'Open Unity Editor is in Safe Mode');
        throw new Error(
          `Open Unity Editor is in Safe Mode due to C# compile errors:\n${pipeStatus.safeModeErrors.join('\n')}`
        );
      }

      if (pipeStatus.ready) {
        rt.snapshot.mode = 'live-pipeline';
        if (packageJustChanged) {
          this.setStep(
            rt,
            'unity-sync',
            'running',
            'Resolving & compiling Unity UI Studio package in open Unity Editor...'
          );
          await this.cli.runPackageResolve(
            cliPath,
            rt.snapshot.projectPath,
            signal
          );
          const rec = await this.cli.runRecompile(
            cliPath,
            rt.snapshot.projectPath,
            signal
          );
          if (!rec.ok && rec.compileErrors?.length) {
            throw new Error(
              `Unity compile errors:\n${rec.compileErrors.join('\n')}`
            );
          }
        }

        this.setStep(
          rt,
          'unity-sync',
          'running',
          'Running incremental sync in open Unity Editor (Pipeline)...'
        );
        const cmdRes = await this.cli.runPipelineSync(
          cliPath,
          rt.snapshot.projectPath,
          { requestFile, bridgeUrl, jobId: rt.snapshot.jobId },
          signal
        );
        if (cmdRes.ok) {
          return;
        }
        // If package was already in manifest or just staged, try one resolve+recompile before falling back
        const errLower = (cmdRes.error ?? '').toLowerCase();
        if (
          !packageJustChanged &&
          (errLower.includes('command not found') ||
            errLower.includes('no command named') ||
            errLower.includes('unknown'))
        ) {
          this.setStep(
            rt,
            'unity-sync',
            'running',
            'Refreshing Unity UI Studio commands in open Unity Editor...'
          );
          await this.cli.runPackageResolve(
            cliPath,
            rt.snapshot.projectPath,
            signal
          );
          await this.cli.runRecompile(
            cliPath,
            rt.snapshot.projectPath,
            signal
          );
          const retryRes = await this.cli.runPipelineSync(
            cliPath,
            rt.snapshot.projectPath,
            { requestFile, bridgeUrl, jobId: rt.snapshot.jobId },
            signal
          );
          if (retryRes.ok) {
            return;
          }
        }
        this.appendLog(
          rt,
          `Pipeline command fallback: ${cmdRes.error ?? 'unavailable'}, trying live bridge...`
        );
      }
    }

    // Path 2: Open Unity Editor connected via UIStudioEditorLiveBridge
    let live = this.getFreshLiveEditor(rt.snapshot.projectPath);
    if (!live || compareSemver(live.packageVersion, UNITY_SYNC_PROTOCOL_VERSION) < 0) {
      this.setStep(
        rt,
        'unity-sync',
        'warning',
        'Waiting for open Unity Editor to load the Unity UI Studio package...'
      );
      await this.waitForUserAction(rt, {
        kind: 'focus-unity-editor',
        title: 'Focus the open Unity Editor once',
        message:
          'Your Unity project is already open and Unity UI Studio just installed/updated its sync package. Click the Unity Editor window once so Unity imports the package (or close Unity to run headless sync automatically). Sync will continue automatically as soon as Unity connects.',
      });
      this.checkAborted(rt);
      live = this.getFreshLiveEditor(rt.snapshot.projectPath);
    }

    if (!live) {
      // User may have closed Unity -> fall back cleanly to headless CLI!
      rt.snapshot.mode = 'headless-cli';
      const chosenVer = rt.resolvedEditorVersion ?? rt.requiredVersion!;
      this.setStep(
        rt,
        'unity-sync',
        'running',
        `Running Unity ${chosenVer} headless in background...`
      );
      const runRes = await this.cli.runHeadlessSync(
        cliPath,
        rt.snapshot.projectPath,
        chosenVer,
        { requestFile, bridgeUrl, jobId: rt.snapshot.jobId },
        rt.tempLogFile!,
        (line) => this.appendLog(rt, line),
        signal
      );
      if (!runRes.ok) {
        throw new Error(runRes.error || `Headless sync failed (exit ${runRes.exitCode}).`);
      }
      return;
    }

    rt.snapshot.mode = 'live-bridge';
    this.setStep(
      rt,
      'unity-sync',
      'running',
      'Running incremental sync inside open Unity Editor...'
    );
    this.pendingLiveJobs.set(live.normalizedPath, {
      jobId: rt.snapshot.jobId,
      requestFile,
      bridgeUrl,
    });

    // Wait until Unity posts the delta back to Bridge (or timeout / cancel)
    await Promise.race([
      deltaPromise,
      new Promise<never>((_, reject) => {
        const onAbort = () => reject(new Error('Sync cancelled by user.'));
        signal.addEventListener('abort', onAbort, { once: true });
        const t = setTimeout(() => {
          signal.removeEventListener('abort', onAbort);
          reject(
            new Error(
              'Timed out waiting for the open Unity Editor to finish syncing.'
            )
          );
        }, 300_000);
        t.unref();
      }),
    ]);
  }

  private waitForEditorChoice(
    rt: ActiveJobRuntime,
    action: UnitySyncActionRequired
  ): Promise<UnitySyncEditorResolution> {
    rt.snapshot.status = 'awaiting-action';
    rt.snapshot.actionRequired = action;
    this.emitJobUpdate(rt);

    return new Promise<UnitySyncEditorResolution>((resolve, reject) => {
      const onAbort = () => {
        rt.editorResolutionResolve = undefined;
        reject(new Error('Sync cancelled by user.'));
      };
      rt.abortController.signal.addEventListener('abort', onAbort, { once: true });
      rt.editorResolutionResolve = (choice) => {
        rt.abortController.signal.removeEventListener('abort', onAbort);
        resolve(choice);
      };
    });
  }

  private waitForUserAction(
    rt: ActiveJobRuntime,
    action: UnitySyncActionRequired
  ): Promise<void> {
    rt.snapshot.status = 'awaiting-action';
    rt.snapshot.actionRequired = action;
    this.emitJobUpdate(rt);

    return new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        rt.actionResumeResolve = undefined;
        reject(new Error('Sync cancelled by user.'));
      };
      rt.abortController.signal.addEventListener('abort', onAbort, { once: true });
      rt.actionResumeResolve = () => {
        rt.abortController.signal.removeEventListener('abort', onAbort);
        resolve();
      };
    });
  }

  private completeJob(
    rt: ActiveJobRuntime,
    catalog: UnitySyncCatalog,
    stageLabel: string
  ): void {
    rt.snapshot.status = 'completed';
    rt.snapshot.actionRequired = undefined;
    rt.snapshot.progress = 100;
    rt.snapshot.stageLabel = stageLabel;
    rt.snapshot.finishedAt = new Date().toISOString();
    rt.snapshot.elapsedMs = Date.now() - rt.startedAtMs;
    rt.snapshot.summary = {
      sprites: catalog.sprites.length,
      nineSlice: countNineSlice(catalog),
      atlases: catalog.spriteAtlases?.length ?? 0,
      fonts: catalog.fonts.length,
      prefabs: catalog.prefabs.length,
      warnings: catalog.warnings ?? [],
    };
    if (this.currentActiveJobId === rt.snapshot.jobId) {
      this.currentActiveJobId = null;
    }
    this.emitJobUpdate(rt);
  }

  private failJob(
    rt: ActiveJobRuntime,
    title: string,
    message: string,
    hint?: string,
    details?: string[]
  ): void {
    if (rt.snapshot.status === 'cancelled' || rt.snapshot.status === 'completed') {
      return;
    }
    rt.snapshot.status = 'failed';
    rt.snapshot.actionRequired = undefined;
    rt.snapshot.stageLabel = title;
    rt.snapshot.finishedAt = new Date().toISOString();
    rt.snapshot.elapsedMs = Date.now() - rt.startedAtMs;
    rt.snapshot.error = { title, message, hint, details };
    if (this.currentActiveJobId === rt.snapshot.jobId) {
      this.currentActiveJobId = null;
    }
    this.emitJobUpdate(rt);
  }

  private async cleanupTempFiles(rt: ActiveJobRuntime): Promise<void> {
    if (rt.tempRequestFile) {
      await fs.rm(rt.tempRequestFile, { force: true }).catch(() => undefined);
    }
  }
}
