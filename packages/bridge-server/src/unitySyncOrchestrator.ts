import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  createId,
  DEFAULT_LOCALE,
  normalizeLocale,
  UNITY_SYNC_PROTOCOL_VERSION,
  type SupportedLocale,
  type UnityEnvironmentStatus,
  type UnitySyncActionRequired,
  type UnitySyncCatalog,
  type UnitySyncDeltaBeginPayload,
  type UnitySyncDeltaChunkPayload,
  type UnitySyncDeltaCommitPayload,
  type UnitySyncDeltaPayload,
  type UnitySyncEditorResolution,
  type UnitySyncJobSnapshot,
  type UnitySyncStepId,
  type UnitySyncStepState,
  type UnitySyncStepStatus,
} from '@unity-ui-studio/schema';
import { tBridge } from './i18n.js';
import {
  computeIncrementalDiskDiff,
  type DiskFileFingerprint,
  normalizeScanFolders,
} from './incrementalDiskDiff.js';
import {
  DefaultUnityCliClient,
  discoverUnityEditorsOnDisk,
  discoverUnityHubProjectsOnDisk,
  isUnity6OrNewer,
  normalizeUnityArchitecture,
  normalizeUnityProjectPath,
  normalizeUnityVersion,
  readUnityProjectVersion,
  resolveUnityEditorExecutable,
  type UnityCliClient,
} from './unityCli.js';
import { UnityCatalogManager } from './unityCatalogManager.js';
import {
  compareSemver,
  ensureUnityPackageInstalled,
} from './unityPackageInstaller.js';
import {
  resolveLocalPlatformPath,
  type LocalPathResolutionError,
} from './unityPathUtils.js';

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

interface DeltaChunkSession {
  sessionId: string;
  createdAt: number;
  lastChunkAt: number;
  chunkCount: number;
  delta: UnitySyncDeltaPayload;
}

interface ActiveJobRuntime {
  snapshot: UnitySyncJobSnapshot;
  locale: SupportedLocale;
  abortController: AbortController;
  startedAtMs: number;
  lastUnityProgressAt: number;
  receivedUnityActivity: boolean;
  scriptsChanged?: boolean;
  diskFingerprints?: Map<string, DiskFileFingerprint>;
  scriptSignature?: string;
  requiredVersion?: string;
  requiredChangeset?: string;
  resolvedEditorVersion?: string;
  resolvedEditorPath?: string;
  pathResolutionError?: LocalPathResolutionError;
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
  getCustomEditorPaths?: () => string[];
  onSaveCustomEditorPath?: (editorPath: string) => Promise<void> | void;
}

function createInitialSteps(locale: SupportedLocale): UnitySyncStepState[] {
  return [
    { id: 'cli', label: tBridge(locale, 'sync.step.cli'), status: 'pending' },
    { id: 'project', label: tBridge(locale, 'sync.step.project'), status: 'pending' },
    { id: 'diff', label: tBridge(locale, 'sync.step.diff'), status: 'pending' },
    { id: 'editor', label: tBridge(locale, 'sync.step.editor'), status: 'pending' },
    { id: 'license', label: tBridge(locale, 'sync.step.license'), status: 'pending' },
    { id: 'package', label: tBridge(locale, 'sync.step.package'), status: 'pending' },
    { id: 'unity-sync', label: tBridge(locale, 'sync.step.unitySync'), status: 'pending' },
    { id: 'apply', label: tBridge(locale, 'sync.step.apply'), status: 'pending' },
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
  private readonly getCustomEditorPaths?: () => string[];
  private readonly onSaveCustomEditorPath?: (
    editorPath: string
  ) => Promise<void> | void;

  private jobs = new Map<string, ActiveJobRuntime>();
  private currentActiveJobId: string | null = null;
  private liveEditors = new Map<string, LiveEditorRegistration>();
  private pendingLiveJobs = new Map<string, PendingLiveJob>();
  private deltaSessions = new Map<string, DeltaChunkSession>();

  constructor(options: UnitySyncOrchestratorOptions) {
    this.catalogManager = options.catalogManager;
    this.bundledUnityPackageDir = options.bundledUnityPackageDir;
    this.getBridgeBaseUrl = options.getBridgeBaseUrl;
    this.broadcast = options.broadcast;
    this.cli =
      options.cliClient ??
      new DefaultUnityCliClient({
        getCustomEditorPaths: options.getCustomEditorPaths,
      });
    this.packageCacheDir = options.packageCacheDir;
    this.getCustomEditorPaths = options.getCustomEditorPaths;
    this.onSaveCustomEditorPath = options.onSaveCustomEditorPath;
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

  private getFreshLiveEditorsList(): LiveEditorRegistration[] {
    const now = Date.now();
    const fresh: LiveEditorRegistration[] = [];
    for (const [key, reg] of this.liveEditors.entries()) {
      if (now - reg.lastSeenAt > 15_000) {
        this.liveEditors.delete(key);
      } else {
        fresh.push(reg);
      }
    }
    return fresh;
  }

  async getEnvironmentStatus(): Promise<UnityEnvironmentStatus> {
    const cliPath = await this.cli.resolveCliPath();
    const liveRegs = this.getFreshLiveEditorsList();

    const mergeLiveRunning = (
      cliRunning: UnityEnvironmentStatus['runningEditors']
    ): UnityEnvironmentStatus['runningEditors'] => {
      const merged = [...cliRunning];
      const seen = new Set(
        merged.map((r) => normalizeUnityProjectPath(r.projectPath))
      );
      for (const live of liveRegs) {
        if (seen.has(live.normalizedPath)) continue;
        seen.add(live.normalizedPath);
        merged.push({
          pid: live.pid,
          projectPath: live.projectPath,
          projectName: path.basename(live.projectPath),
          editorVersion: live.editorVersion || null,
          port: null,
          hasPipeline: false,
          reachable: true,
        });
      }
      return merged;
    };

    if (!cliPath) {
      // Even before Unity CLI is installed (fresh Mac/Windows setup), discover local
      // Unity Hub editors & projects from disk + any open Live Bridge editors!
      const [diskEditors, diskProjects] = await Promise.all([
        discoverUnityEditorsOnDisk({
          customPaths: this.getCustomEditorPaths?.() ?? [],
        }).catch(() => []),
        discoverUnityHubProjectsOnDisk().catch(() => []),
      ]);
      return {
        platform: process.platform,
        cliInstalled: false,
        cliVersion: null,
        cliPath: null,
        installedEditors: diskEditors,
        runningEditors: mergeLiveRunning([]),
        registeredProjects: diskProjects,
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
      runningEditors: mergeLiveRunning(runningEditors),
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
        rt.snapshot.status = 'running';
        rt.snapshot.actionRequired = undefined;
        rt.lastUnityProgressAt = Date.now();
        this.emitJobUpdate(rt);
        const resolve = rt.actionResumeResolve;
        rt.actionResumeResolve = undefined;
        resolve?.();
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
    editorPathOverride?: string;
    locale?: SupportedLocale;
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
    const pathRes = resolveLocalPlatformPath(params.projectPath);
    const resolvedProjectPath = pathRes.ok
      ? pathRes.resolved
      : pathRes.sanitized || params.projectPath.trim();
    const scanFolders = normalizeScanFolders(params.scanFolders ?? ['Assets']);
    const locale: SupportedLocale = params.locale
      ? normalizeLocale(params.locale)
      : DEFAULT_LOCALE;

    const resolvedManualOverride = params.editorPathOverride
      ? resolveUnityEditorExecutable(params.editorPathOverride)?.executablePath
      : undefined;

    const rt: ActiveJobRuntime = {
      snapshot: {
        jobId,
        projectPath: resolvedProjectPath,
        scanFolders,
        forceFull: Boolean(params.forceFull),
        editorVersion: params.editorVersionOverride,
        status: 'running',
        progress: 2,
        stageLabel: tBridge(locale, 'sync.starting'),
        steps: createInitialSteps(locale),
        logs: [],
        startedAt: new Date().toISOString(),
        elapsedMs: 0,
      },
      locale,
      abortController: new AbortController(),
      startedAtMs: Date.now(),
      lastUnityProgressAt: Date.now(),
      receivedUnityActivity: false,
      resolvedEditorVersion: params.editorVersionOverride,
      resolvedEditorPath: resolvedManualOverride,
      pathResolutionError: pathRes.ok ? undefined : pathRes,
    };

    this.jobs.set(jobId, rt);
    this.currentActiveJobId = jobId;
    this.emitJobUpdate(rt);

    void this.runJobPipeline(rt).catch((err) => {
      this.failJob(
        rt,
        tBridge(rt.locale, 'sync.failedTitle'),
        err instanceof Error ? err.message : String(err)
      );
    });

    return this.materializeSnapshot(rt);
  }

  /**
   * Resolves the `missing-editor-version` pause after user confirmation:
   * either install the exact required Unity version OR use an already-installed Unity 6+ version.
   */
  resolveEditorChoice(
    jobId: string,
    choice: UnitySyncEditorResolution,
    locale: SupportedLocale = DEFAULT_LOCALE
  ): UnitySyncJobSnapshot {
    const rt = this.jobs.get(jobId);
    if (!rt) {
      throw new Error(tBridge(locale, 'error.syncJobIdNotFound', { jobId }));
    }
    if (
      rt.snapshot.status !== 'awaiting-action' ||
      rt.snapshot.actionRequired?.kind !== 'missing-editor-version' ||
      !rt.editorResolutionResolve
    ) {
      throw new Error(tBridge(rt.locale, 'error.syncJobNotAwaitingEditor'));
    }

    let normalizedChoice: UnitySyncEditorResolution = choice;
    if (choice.action === 'use-manual-path') {
      const resolved = resolveUnityEditorExecutable(choice.editorPath);
      if (!resolved) {
        throw new Error(
          tBridge(rt.locale, 'error.invalidUnityEditorPath', {
            editorPath: choice.editorPath,
          })
        );
      }
      normalizedChoice = {
        action: 'use-manual-path',
        editorPath: resolved.executablePath,
      };
      void Promise.resolve(
        this.onSaveCustomEditorPath?.(resolved.executablePath)
      ).catch(() => undefined);
    }

    rt.snapshot.status = 'running';
    rt.snapshot.actionRequired = undefined;
    this.emitJobUpdate(rt);

    const resolve = rt.editorResolutionResolve;
    rt.editorResolutionResolve = undefined;
    resolve(normalizedChoice);
    return this.materializeSnapshot(rt);
  }

  /**
   * Resumes a job paused for auth-login or license-activate.
   */
  resumePausedJob(
    jobId: string,
    locale: SupportedLocale = DEFAULT_LOCALE
  ): UnitySyncJobSnapshot {
    const rt = this.jobs.get(jobId);
    if (!rt) {
      throw new Error(tBridge(locale, 'error.syncJobIdNotFound', { jobId }));
    }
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
    const cancelMsg = tBridge(rt.locale, 'sync.cancelled');
    rt.snapshot.stageLabel = cancelMsg;
    rt.snapshot.finishedAt = new Date().toISOString();
    rt.snapshot.elapsedMs = Date.now() - rt.startedAtMs;
    if (this.currentActiveJobId === jobId) {
      this.currentActiveJobId = null;
    }
    for (const [k, pending] of this.pendingLiveJobs.entries()) {
      if (pending.jobId === jobId) {
        this.pendingLiveJobs.delete(k);
      }
    }
    this.cleanupDeltaSessionsForJob(jobId);
    rt.deltaPromiseReject?.(new Error(cancelMsg));
    rt.deltaPromiseResolve = undefined;
    rt.deltaPromiseReject = undefined;
    this.emitJobUpdate(rt);
    void this.cleanupTempFiles(rt);
    return true;
  }

  reportUnityProgress(
    jobId: string,
    payload: { progress?: number; stageLabel?: string; error?: string }
  ): { cancelled: boolean } {
    const rt = this.jobs.get(jobId);
    if (!rt) return { cancelled: false };
    if (rt.snapshot.status === 'cancelled') {
      return { cancelled: true };
    }
    const isFocusWait =
      rt.snapshot.status === 'awaiting-action' &&
      rt.snapshot.actionRequired?.kind === 'focus-unity-editor';
    if (rt.snapshot.status !== 'running' && !isFocusWait) {
      return { cancelled: false };
    }

    rt.lastUnityProgressAt = Date.now();
    rt.receivedUnityActivity = true;

    if (isFocusWait) {
      rt.snapshot.status = 'running';
      rt.snapshot.actionRequired = undefined;
      const resume = rt.actionResumeResolve;
      rt.actionResumeResolve = undefined;
      resume?.();
    }

    if (payload.error) {
      this.appendLog(rt, `Unity error: ${payload.error}`);
      this.setStep(
        rt,
        'unity-sync',
        'error',
        payload.stageLabel || tBridge(rt.locale, 'sync.failedTitle')
      );
      this.cleanupDeltaSessionsForJob(jobId);
      const reject = rt.deltaPromiseReject;
      rt.deltaPromiseResolve = undefined;
      rt.deltaPromiseReject = undefined;
      reject?.(new Error(payload.error));
      return { cancelled: false };
    }

    const localPct =
      typeof payload.progress === 'number'
        ? Math.max(0, Math.min(1, payload.progress))
        : 0;
    const globalPct = Math.round(52 + localPct * 40);
    rt.snapshot.progress = Math.max(rt.snapshot.progress, globalPct);
    const label =
      payload.stageLabel || tBridge(rt.locale, 'sync.syncingInUnity');
    this.setStep(rt, 'unity-sync', 'running', label, Math.round(localPct * 100));
    return { cancelled: false };
  }

  private pruneExpiredDeltaSessions(): void {
    const now = Date.now();
    for (const [id, session] of this.deltaSessions.entries()) {
      if (now - session.lastChunkAt > 30 * 60_000) {
        this.deltaSessions.delete(id);
      }
    }
  }

  private cleanupDeltaSessionsForJob(jobId: string): void {
    for (const [id, session] of this.deltaSessions.entries()) {
      if (session.delta.jobId === jobId) {
        this.deltaSessions.delete(id);
      }
    }
  }

  beginDeltaSession(begin: UnitySyncDeltaBeginPayload): { sessionId: string } {
    this.pruneExpiredDeltaSessions();
    const sessionId = createId('dsess');
    const now = Date.now();
    if (begin.jobId) {
      const rt = this.jobs.get(begin.jobId);
      if (rt) {
        rt.lastUnityProgressAt = now;
        rt.receivedUnityActivity = true;
      }
    }
    this.deltaSessions.set(sessionId, {
      sessionId,
      createdAt: now,
      lastChunkAt: now,
      chunkCount: 0,
      delta: {
        jobId: begin.jobId,
        projectPath: begin.projectPath,
        syncedAt: begin.syncedAt,
        exporterVersion: begin.exporterVersion,
        scanFolders: begin.scanFolders,
        fullReplace: begin.fullReplace,
        upsertedSprites: [],
        upsertedFonts: [],
        upsertedSpriteAtlases: [],
        ...(begin.upsertedTmpStyles
          ? { upsertedTmpStyles: begin.upsertedTmpStyles }
          : {}),
        upsertedPrefabs: [],
        removedGuids: begin.removedGuids ?? [],
        assetRecords: [],
        stats: begin.stats,
        warnings: begin.warnings ?? [],
      },
    });
    return { sessionId };
  }

  appendDeltaChunk(chunk: UnitySyncDeltaChunkPayload): {
    ok: true;
    chunkCount: number;
  } {
    const session = this.deltaSessions.get(chunk.sessionId);
    if (!session) {
      throw new Error(`Delta upload session '${chunk.sessionId}' not found or expired.`);
    }
    session.lastChunkAt = Date.now();
    session.chunkCount++;
    if (session.delta.jobId) {
      const rt = this.jobs.get(session.delta.jobId);
      if (rt) {
        rt.lastUnityProgressAt = session.lastChunkAt;
        rt.receivedUnityActivity = true;
      }
    }
    if (chunk.upsertedSprites?.length) {
      session.delta.upsertedSprites.push(...chunk.upsertedSprites);
    }
    if (chunk.upsertedFonts?.length) {
      session.delta.upsertedFonts.push(...chunk.upsertedFonts);
    }
    if (chunk.upsertedSpriteAtlases?.length) {
      if (!session.delta.upsertedSpriteAtlases) {
        session.delta.upsertedSpriteAtlases = [];
      }
      session.delta.upsertedSpriteAtlases.push(...chunk.upsertedSpriteAtlases);
    }
    if (chunk.upsertedPrefabs?.length) {
      session.delta.upsertedPrefabs.push(...chunk.upsertedPrefabs);
    }
    if (chunk.assetRecords?.length) {
      session.delta.assetRecords.push(...chunk.assetRecords);
    }
    if (chunk.warnings?.length) {
      session.delta.warnings.push(...chunk.warnings);
    }
    return { ok: true, chunkCount: session.chunkCount };
  }

  async commitDeltaSession(
    commit: UnitySyncDeltaCommitPayload
  ): Promise<{ catalog: UnitySyncCatalog; stats: UnitySyncDeltaPayload['stats'] }> {
    const session = this.deltaSessions.get(commit.sessionId);
    if (!session) {
      throw new Error(`Delta upload session '${commit.sessionId}' not found or expired.`);
    }
    this.deltaSessions.delete(commit.sessionId);
    if (commit.stats) {
      session.delta.stats = commit.stats;
    }
    if (commit.warnings?.length) {
      session.delta.warnings.push(...commit.warnings);
    }
    const catalog = await this.receiveDelta(session.delta);
    return { catalog, stats: session.delta.stats };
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
      throw new Error(tBridge(rt.locale, 'sync.cancelled'));
    }
  }

  private async runJobPipeline(rt: ActiveJobRuntime): Promise<void> {
    const signal = rt.abortController.signal;
    const t = (key: Parameters<typeof tBridge>[1], params?: Parameters<typeof tBridge>[2]) =>
      tBridge(rt.locale, key, params);

    try {
      // -------------------------------------------------------------------
      // Step 0: Fail fast if projectPath belongs to another OS or is invalid
      // (avoids auto-installing Unity CLI or prepending "/" to "D:\..." on macOS!)
      // -------------------------------------------------------------------
      if (rt.pathResolutionError) {
        this.setStep(rt, 'project', 'error', t('sync.project.invalidTitle'));
        if (rt.pathResolutionError.reason === 'foreign-os') {
          const sourceOs =
            rt.pathResolutionError.sourceOs === 'windows'
              ? 'Windows'
              : 'macOS/Linux';
          const currentOs =
            process.platform === 'win32'
              ? 'Windows'
              : process.platform === 'darwin'
                ? 'macOS'
                : 'Linux';
          this.failJob(
            rt,
            t('sync.project.foreignOsTitle'),
            t('sync.project.foreignOsMessage', {
              projectPath: rt.pathResolutionError.original,
              sourceOs,
              currentOs,
            }),
            t('sync.project.foreignOsHint')
          );
          return;
        }
        this.failJob(
          rt,
          t('sync.project.invalidTitle'),
          t('sync.project.invalidMessage', { projectPath: rt.snapshot.projectPath }),
          t('sync.project.invalidHint')
        );
        return;
      }

      // -------------------------------------------------------------------
      // Step 1: Pre-validate Unity project folder BEFORE auto-installing Unity CLI
      // so an invalid/non-Unity6 folder fails immediately without downloading CLI
      // -------------------------------------------------------------------
      this.setStep(rt, 'project', 'running', t('sync.project.validating'));
      try {
        await fs.access(path.join(rt.snapshot.projectPath, 'Assets'));
      } catch {
        this.setStep(rt, 'project', 'error', t('sync.project.invalidTitle'));
        this.failJob(
          rt,
          t('sync.project.invalidTitle'),
          t('sync.project.invalidMessage', { projectPath: rt.snapshot.projectPath }),
          t('sync.project.invalidHint')
        );
        return;
      }

      const versionInfo = await readUnityProjectVersion(rt.snapshot.projectPath);
      if (!versionInfo) {
        this.setStep(rt, 'project', 'error', t('sync.project.missingVersionTitle'));
        this.failJob(
          rt,
          t('sync.project.missingVersionTitle'),
          t('sync.project.missingVersionMessage', {
            projectPath: rt.snapshot.projectPath,
          }),
          t('sync.project.missingVersionHint')
        );
        return;
      }

      if (!isUnity6OrNewer(versionInfo.editorVersion)) {
        this.setStep(
          rt,
          'project',
          'error',
          t('sync.project.unsupportedDetail', { version: versionInfo.editorVersion })
        );
        this.failJob(
          rt,
          t('sync.project.unity6RequiredTitle'),
          t('sync.project.unity6RequiredMessage', {
            version: versionInfo.editorVersion,
          }),
          t('sync.project.unity6RequiredHint')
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
        t('sync.project.validated', { version: versionInfo.editorVersion })
      );
      rt.snapshot.progress = 10;

      // -------------------------------------------------------------------
      // Step 2: Resolve or auto-install Unity CLI (Windows & macOS)
      // -------------------------------------------------------------------
      this.setStep(rt, 'cli', 'running', t('sync.cli.checking'));
      let cliPath = await this.cli.resolveCliPath();
      this.checkAborted(rt);

      if (!cliPath) {
        this.setStep(
          rt,
          'cli',
          'running',
          t('sync.cli.installing', {
            platform: process.platform === 'win32' ? 'Windows' : 'macOS',
          })
        );
        rt.snapshot.progress = 15;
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
        cliVer
          ? t('sync.cli.readyWithVersion', { version: cliVer })
          : t('sync.cli.ready')
      );
      rt.snapshot.progress = 22;

      // -------------------------------------------------------------------
      // Step 3: Fast Stage 1 Pre-flight Incremental Disk Diff (~100ms)
      // -------------------------------------------------------------------
      this.setStep(rt, 'diff', 'running', t('sync.diff.scanning'));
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
      rt.scriptsChanged = Boolean(
        syncState?.scriptSignature &&
          syncState.scriptSignature !== diskDiff.scriptSignature
      );
      this.appendLog(rt, `Pre-flight diff: ${diskDiff.classification} (${diskDiff.reason})`);

      // Fast-Path A: Zero changes -> complete immediately without launching Unity!
      if (diskDiff.classification === 'noop' && cachedCatalog) {
        this.setStep(rt, 'diff', 'done', t('sync.diff.noChanges'));
        this.setStep(rt, 'editor', 'skipped', t('sync.skippedUpToDate'));
        this.setStep(rt, 'license', 'skipped', t('sync.skipped'));
        this.setStep(rt, 'package', 'skipped', t('sync.skipped'));
        this.setStep(rt, 'unity-sync', 'skipped', t('sync.skippedNoLaunch'));
        this.setStep(rt, 'apply', 'done', t('sync.apply.alreadyUpToDate'));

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
        this.completeJob(rt, cachedCatalog, t('sync.complete.alreadyUpToDate'));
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
        this.setStep(rt, 'editor', 'skipped', t('sync.skippedRemovalsOnly'));
        this.setStep(rt, 'license', 'skipped', t('sync.skipped'));
        this.setStep(rt, 'package', 'skipped', t('sync.skipped'));
        this.setStep(rt, 'unity-sync', 'skipped', t('sync.skippedFastPrune'));
        this.setStep(rt, 'apply', 'running', t('sync.apply.removingDeleted'));

        const { catalog: prunedCatalog, stats } =
          await this.catalogManager.applyRemovalsOnly(
            rt.snapshot.projectPath,
            diskDiff.removedGuids,
            rt.snapshot.scanFolders,
            diskDiff.scriptSignature
          );
        this.setStep(
          rt,
          'apply',
          'done',
          t('sync.apply.removedCount', { count: stats.removed })
        );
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
          t('sync.complete.removedWithoutUnity', { count: stats.removed })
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
      this.setStep(rt, 'editor', 'running', t('sync.editor.checking'));
      const [installedEditors, runningEditors] = await Promise.all([
        this.cli.listInstalledEditors(cliPath),
        this.cli.listRunningEditors(cliPath),
      ]);
      this.checkAborted(rt);

      const runningCliEditor = runningEditors.find(
        (r) =>
          normalizeUnityProjectPath(r.projectPath) ===
          normalizeUnityProjectPath(rt.snapshot.projectPath)
      );
      const liveBridgeEditor = !runningCliEditor
        ? this.getFreshLiveEditor(rt.snapshot.projectPath)
        : null;
      const runningForProject =
        runningCliEditor ??
        (liveBridgeEditor
          ? {
              pid: liveBridgeEditor.pid,
              projectPath: liveBridgeEditor.projectPath,
              editorVersion: liveBridgeEditor.editorVersion,
              port: null,
              hasPipeline: false,
              reachable: true,
            }
          : undefined);

      if (runningForProject) {
        rt.resolvedEditorVersion =
          runningForProject.editorVersion ?? rt.requiredVersion;
        rt.snapshot.editorVersion = rt.resolvedEditorVersion;
        this.setStep(
          rt,
          'editor',
          'done',
          t('sync.editor.reusingOpen', {
            version:
              rt.resolvedEditorVersion ?? t('sync.editor.runningFallback'),
          })
        );
        this.setStep(rt, 'license', 'skipped', t('sync.license.activeInOpenEditor'));
        rt.snapshot.progress = 42;
      } else {
        const targetVer = rt.resolvedEditorVersion ?? rt.requiredVersion!;
        const normalizedTargetVer = normalizeUnityVersion(targetVer);
        const exactMatches = installedEditors.filter(
          (e) => normalizeUnityVersion(e.version) === normalizedTargetVer
        );
        // Prefer native architecture on Apple Silicon and Intel Macs (arm64 vs x86_64)
        const hostArch = normalizeUnityArchitecture(process.arch);
        const exactInstalled =
          exactMatches.find(
            (e) => normalizeUnityArchitecture(e.architecture) === hostArch
          ) ?? exactMatches[0];

        if (rt.resolvedEditorPath) {
          rt.resolvedEditorVersion = rt.resolvedEditorVersion ?? targetVer;
          rt.snapshot.editorVersion = rt.resolvedEditorVersion;
          this.setStep(
            rt,
            'editor',
            'done',
            t('sync.editor.usingManualPath', { path: rt.resolvedEditorPath })
          );
        } else if (exactInstalled) {
          rt.resolvedEditorVersion = exactInstalled.version;
          rt.snapshot.editorVersion = exactInstalled.version;
          if (exactInstalled.location) {
            const resolvedExe = resolveUnityEditorExecutable(exactInstalled.location);
            if (resolvedExe) {
              rt.resolvedEditorPath = resolvedExe.executablePath;
            }
          }
          this.setStep(
            rt,
            'editor',
            'done',
            t('sync.editor.installed', { version: exactInstalled.version })
          );
        } else {
          // Confirm with the user before downloading ~3-6 GB, and offer already-installed Unity 6+ versions or manual path!
          const compatibleInstalled = installedEditors.filter((e) =>
            isUnity6OrNewer(normalizeUnityVersion(e.version))
          );
          this.appendLog(
            rt,
            `Required Unity ${targetVer} not found automatically (detected ${installedEditors.length} editor(s): ${installedEditors.map((e) => e.version).join(', ') || 'none'}).`
          );
          this.setStep(
            rt,
            'editor',
            'warning',
            t('sync.editor.missingDetail', { version: targetVer })
          );
          const choice = await this.waitForEditorChoice(rt, {
            kind: 'missing-editor-version',
            title: t('sync.editor.missingTitle', { version: targetVer }),
            message:
              compatibleInstalled.length > 0
                ? t('sync.editor.missingMessageWithAlternatives', {
                    version: targetVer,
                  })
                : t('sync.editor.missingMessageNoAlternatives', {
                    version: targetVer,
                  }),
            requiredEditorVersion: targetVer,
            installedEditors: compatibleInstalled,
          });
          this.checkAborted(rt);

          if (choice.action === 'use-installed') {
            rt.resolvedEditorVersion = choice.editorVersion;
            rt.snapshot.editorVersion = choice.editorVersion;
            const matched = installedEditors.find(
              (e) =>
                normalizeUnityVersion(e.version) ===
                normalizeUnityVersion(choice.editorVersion)
            );
            const chosenLoc = choice.editorPath ?? matched?.location;
            if (chosenLoc) {
              const resolvedExe = resolveUnityEditorExecutable(chosenLoc);
              if (resolvedExe) {
                rt.resolvedEditorPath = resolvedExe.executablePath;
              }
            }
            this.appendLog(
              rt,
              `User chose installed Unity ${choice.editorVersion} instead of ${targetVer}.`
            );
            this.setStep(
              rt,
              'editor',
              'done',
              t('sync.editor.usingInstalled', { version: choice.editorVersion })
            );
          } else if (choice.action === 'use-manual-path') {
            const resolvedManual = resolveUnityEditorExecutable(choice.editorPath);
            const finalExe = resolvedManual?.executablePath ?? choice.editorPath;
            rt.resolvedEditorPath = finalExe;
            rt.resolvedEditorVersion =
              resolvedManual?.inferredVersion ?? targetVer;
            rt.snapshot.editorVersion = rt.resolvedEditorVersion;
            this.appendLog(
              rt,
              `User provided manual Unity Editor path: ${finalExe}`
            );
            if (this.cli.registerEditorPath) {
              void this.cli.registerEditorPath(cliPath, finalExe).catch(() => false);
            }
            this.setStep(
              rt,
              'editor',
              'done',
              t('sync.editor.usingManualPath', { path: finalExe })
            );
          } else {
            this.setStep(
              rt,
              'editor',
              'running',
              t('sync.editor.downloading', { version: targetVer }),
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
              this.setStep(
                rt,
                'editor',
                'error',
                t('sync.editor.installFailedDetail')
              );
              this.failJob(
                rt,
                t('sync.editor.installFailedTitle', { version: targetVer }),
                installRes.error || t('sync.editor.installFailedMessage'),
                process.platform === 'win32'
                  ? t('sync.editor.installFailedHintWin')
                  : t('sync.editor.installFailedHintOther')
              );
              return;
            }
            rt.resolvedEditorVersion = targetVer;
            rt.snapshot.editorVersion = targetVer;
            // Refresh installed editors so direct batchmode fallback has the executable path if needed
            const postInstallEditors = await this.cli
              .listInstalledEditors(cliPath)
              .catch(() => []);
            const hostArchPost = normalizeUnityArchitecture(process.arch);
            const freshlyInstalled =
              postInstallEditors.find(
                (e) =>
                  normalizeUnityVersion(e.version) === normalizedTargetVer &&
                  normalizeUnityArchitecture(e.architecture) === hostArchPost
              ) ??
              postInstallEditors.find(
                (e) => normalizeUnityVersion(e.version) === normalizedTargetVer
              );
            if (freshlyInstalled?.location) {
              const resolvedFresh = resolveUnityEditorExecutable(
                freshlyInstalled.location
              );
              if (resolvedFresh) {
                rt.resolvedEditorPath = resolvedFresh.executablePath;
              }
            }
            this.setStep(
              rt,
              'editor',
              'done',
              t('sync.editor.installed', { version: targetVer })
            );
          }
        }
        rt.snapshot.progress = 38;

        // -----------------------------------------------------------------
        // Step 5: Verify active Unity license before headless launch
        // -----------------------------------------------------------------
        this.setStep(rt, 'license', 'running', t('sync.license.checking'));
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
              ? t('sync.license.signInRequiredDetail')
              : t('sync.license.activationRequiredDetail')
          );
          await this.waitForUserAction(rt, {
            kind: needsLogin ? 'auth-login' : 'license-activate',
            title: needsLogin
              ? t('sync.license.signInRequiredTitle')
              : t('sync.license.activationRequiredTitle'),
            message: needsLogin
              ? t('sync.license.signInRequiredMessage')
              : t('sync.license.activationRequiredMessage'),
            canAutoFix: true,
          });
          this.checkAborted(rt);
          this.setStep(rt, 'license', 'running', t('sync.license.rechecking'));
          lic = await this.cli.getLicenseStatus(cliPath);
          this.checkAborted(rt);
        }

        this.setStep(rt, 'license', 'done', t('sync.license.active'));
        rt.snapshot.progress = 44;
      }

      // -------------------------------------------------------------------
      // Step 6: Ensure com.cozyorchards.unity-ui-studio package is installed
      // -------------------------------------------------------------------
      this.setStep(rt, 'package', 'running', t('sync.package.ensuring'));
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
          ? t('sync.package.ready', {
              version: pkgRes.installedVersion ?? UNITY_SYNC_PROTOCOL_VERSION,
            })
          : t('sync.package.autoStatus', {
              status: pkgRes.status,
              version: pkgRes.installedVersion ?? UNITY_SYNC_PROTOCOL_VERSION,
            })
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
          t('sync.headless.running', { version: chosenVer }),
          5
        );
        const runRes = await this.cli.runHeadlessSync(
          cliPath,
          rt.snapshot.projectPath,
          chosenVer,
          {
            requestFile,
            bridgeUrl,
            jobId: rt.snapshot.jobId,
            ...(rt.resolvedEditorPath
              ? { editorPath: rt.resolvedEditorPath }
              : {}),
          },
          logFile,
          (line) => this.appendLog(rt, line),
          signal
        );
        this.checkAborted(rt);

        if (!runRes.ok) {
          this.setStep(rt, 'unity-sync', 'error', t('sync.headless.failedTitle'));
          if (runRes.compileErrors.length > 0) {
            this.failJob(
              rt,
              t('sync.headless.compileErrorsTitle'),
              t('sync.headless.compileErrorsMessage'),
              t('sync.headless.compileErrorsHint'),
              runRes.compileErrors
            );
          } else {
            this.failJob(
              rt,
              t('sync.headless.failedTitle'),
              runRes.error ||
                t('sync.headless.exitCode', { code: runRes.exitCode }),
              t('sync.headless.inspectLogHint', { logFile })
            );
          }
          return;
        }
      }

      // -------------------------------------------------------------------
      // Step 8: Confirm delta applied & finish
      // -------------------------------------------------------------------
      this.setStep(rt, 'apply', 'running', t('sync.apply.finalizing'));
      rt.snapshot.progress = 95;

      const updatedCatalog = await Promise.race([
        deltaPromise,
        new Promise<never>((_, reject) => {
          const tmr = setTimeout(
            () => reject(new Error(t('sync.deltaTimeout'))),
            15_000
          );
          tmr.unref();
        }),
      ]);

      this.setStep(rt, 'unity-sync', 'done', t('sync.unitySync.done'));
      this.setStep(rt, 'apply', 'done', t('sync.apply.done'));
      rt.snapshot.stats = updatedCatalog.lastSyncStats;
      const st = updatedCatalog.lastSyncStats;
      const msg = st
        ? t('sync.complete.stats', {
            added: st.added,
            modified: st.modified,
            removed: st.removed,
            unchanged: st.unchanged,
          })
        : t('sync.complete.generic');
      this.completeJob(rt, updatedCatalog, msg);
    } catch (err) {
      if (rt.abortController.signal.aborted || rt.snapshot.status === 'cancelled') {
        return;
      }
      this.failJob(
        rt,
        t('sync.failedTitle'),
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
    const t = (key: Parameters<typeof tBridge>[1], params?: Parameters<typeof tBridge>[2]) =>
      tBridge(rt.locale, key, params);

    // Path 1: Open Unity Editor with com.unity.pipeline ready -> queue non-blocking frame-sliced sync!
    if (hasPipeline) {
      const pipeStatus = await this.cli.getPipelineStatus(
        cliPath,
        rt.snapshot.projectPath
      );
      if (pipeStatus.safeModeErrors && pipeStatus.safeModeErrors.length > 0) {
        this.setStep(
          rt,
          'unity-sync',
          'error',
          t('sync.openEditor.safeModeDetail')
        );
        throw new Error(
          t('sync.openEditor.safeModeMessage', {
            errors: pipeStatus.safeModeErrors.join('\n'),
          })
        );
      }

      if (pipeStatus.ready) {
        rt.snapshot.mode = 'live-pipeline';
        if (packageJustChanged) {
          this.setStep(
            rt,
            'unity-sync',
            'running',
            t('sync.openEditor.resolvingPackage')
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
              t('sync.openEditor.compileErrors', {
                errors: rec.compileErrors.join('\n'),
              })
            );
          }
        } else if (rt.scriptsChanged) {
          // Never assume Unity auto-compiles edited C# scripts when Auto Refresh is disabled
          this.setStep(
            rt,
            'unity-sync',
            'running',
            t('sync.openEditor.refreshingCommands')
          );
          const rec = await this.cli.runRecompile(
            cliPath,
            rt.snapshot.projectPath,
            signal
          );
          if (!rec.ok && rec.compileErrors?.length) {
            throw new Error(
              t('sync.openEditor.compileErrors', {
                errors: rec.compileErrors.join('\n'),
              })
            );
          }
        }

        this.setStep(
          rt,
          'unity-sync',
          'running',
          t('sync.openEditor.runningPipeline')
        );
        rt.lastUnityProgressAt = Date.now();
        const cmdRes = await this.cli.runPipelineSync(
          cliPath,
          rt.snapshot.projectPath,
          { requestFile, bridgeUrl, jobId: rt.snapshot.jobId },
          signal
        );
        if (cmdRes.ok) {
          await this.waitForDeltaWithActivityWatchdog(rt, deltaPromise);
          return;
        }
        // If Unity already started reporting progress for this job (e.g. older synchronous package
        // timed out on the CLI RPC while still actively exporting), do NOT start a duplicate job!
        if (rt.receivedUnityActivity) {
          this.appendLog(
            rt,
            `Pipeline RPC returned (${cmdRes.error ?? 'timeout'}), but Unity is actively syncing this job — waiting for completion...`
          );
          await this.waitForDeltaWithActivityWatchdog(rt, deltaPromise);
          return;
        }
        // If package was already in manifest or just staged, try one explicit resolve+recompile before falling back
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
            t('sync.openEditor.refreshingCommands')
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
              t('sync.openEditor.compileErrors', {
                errors: rec.compileErrors.join('\n'),
              })
            );
          }
          rt.lastUnityProgressAt = Date.now();
          const retryRes = await this.cli.runPipelineSync(
            cliPath,
            rt.snapshot.projectPath,
            { requestFile, bridgeUrl, jobId: rt.snapshot.jobId },
            signal
          );
          if (retryRes.ok) {
            await this.waitForDeltaWithActivityWatchdog(rt, deltaPromise);
            return;
          }
          if (rt.receivedUnityActivity) {
            await this.waitForDeltaWithActivityWatchdog(rt, deltaPromise);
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
        t('sync.openEditor.waitingPackage')
      );
      await this.waitForUserAction(rt, {
        kind: 'focus-unity-editor',
        title: t('sync.openEditor.focusTitle'),
        message: t('sync.openEditor.focusMessage'),
      });
      this.checkAborted(rt);
      if (rt.receivedUnityActivity) {
        await this.waitForDeltaWithActivityWatchdog(rt, deltaPromise);
        return;
      }
      live = this.getFreshLiveEditor(rt.snapshot.projectPath);
    }

    if (!live) {
      // User may have closed Unity -> fall back cleanly to headless CLI!
      rt.snapshot.mode = 'headless-cli';
      const chosenVer = rt.resolvedEditorVersion ?? rt.requiredVersion!;
      if (!rt.resolvedEditorPath) {
        const installed = await this.cli
          .listInstalledEditors(cliPath)
          .catch(() => []);
        const normChosen = normalizeUnityVersion(chosenVer);
        const hostArch = normalizeUnityArchitecture(process.arch);
        const matched =
          installed.find(
            (e) =>
              normalizeUnityVersion(e.version) === normChosen &&
              normalizeUnityArchitecture(e.architecture) === hostArch
          ) ??
          installed.find((e) => normalizeUnityVersion(e.version) === normChosen);
        if (matched?.location) {
          const resolvedExe = resolveUnityEditorExecutable(matched.location);
          if (resolvedExe) {
            rt.resolvedEditorPath = resolvedExe.executablePath;
          }
        }
      }
      this.setStep(
        rt,
        'unity-sync',
        'running',
        t('sync.headless.running', { version: chosenVer })
      );
      const runRes = await this.cli.runHeadlessSync(
        cliPath,
        rt.snapshot.projectPath,
        chosenVer,
        {
          requestFile,
          bridgeUrl,
          jobId: rt.snapshot.jobId,
          ...(rt.resolvedEditorPath
            ? { editorPath: rt.resolvedEditorPath }
            : {}),
        },
        rt.tempLogFile!,
        (line) => this.appendLog(rt, line),
        signal
      );
      if (!runRes.ok) {
        if (runRes.compileErrors.length > 0) {
          throw new Error(
            t('sync.openEditor.compileErrors', {
              errors: runRes.compileErrors.join('\n'),
            })
          );
        }
        throw new Error(
          runRes.error || t('sync.headless.exitShort', { code: runRes.exitCode })
        );
      }
      return;
    }

    rt.snapshot.mode = 'live-bridge';
    rt.lastUnityProgressAt = Date.now();
    this.setStep(
      rt,
      'unity-sync',
      'running',
      t('sync.openEditor.runningBridge')
    );
    this.pendingLiveJobs.set(live.normalizedPath, {
      jobId: rt.snapshot.jobId,
      requestFile,
      bridgeUrl,
    });

    // Wait until Unity posts the delta back to Bridge (or inactivity timeout / error / cancel)
    await this.waitForDeltaWithActivityWatchdog(rt, deltaPromise);
  }

  /**
   * Waits for `deltaPromise` while resetting the inactivity deadline whenever Unity
   * streams progress or uploads chunks, so huge initial syncs never time out while
   * actively working, yet genuine stalls or Unity errors fail promptly.
   */
  private async waitForDeltaWithActivityWatchdog(
    rt: ActiveJobRuntime,
    deltaPromise: Promise<UnitySyncCatalog>,
    inactivityTimeoutMs = 180_000
  ): Promise<UnitySyncCatalog> {
    const signal = rt.abortController.signal;
    const t = (key: Parameters<typeof tBridge>[1]) => tBridge(rt.locale, key);
    rt.lastUnityProgressAt = Date.now();

    let watchdogInterval: NodeJS.Timeout | undefined;
    let onAbort: (() => void) | undefined;

    try {
      return await Promise.race([
        deltaPromise,
        new Promise<never>((_, reject) => {
          onAbort = () => reject(new Error(t('sync.cancelled')));
          if (signal.aborted) {
            onAbort();
            return;
          }
          signal.addEventListener('abort', onAbort, { once: true });
          watchdogInterval = setInterval(() => {
            if (Date.now() - rt.lastUnityProgressAt > inactivityTimeoutMs) {
              reject(new Error(t('sync.openEditor.timeout')));
            }
          }, 2000);
          watchdogInterval.unref();
        }),
      ]);
    } finally {
      if (watchdogInterval) clearInterval(watchdogInterval);
      if (onAbort) signal.removeEventListener('abort', onAbort);
    }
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
        reject(new Error(tBridge(rt.locale, 'sync.cancelled')));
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
        reject(new Error(tBridge(rt.locale, 'sync.cancelled')));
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
