import React, { useEffect, useState } from 'react';
import { useStudioStore } from '../../store/useStudioStore';
import {
  BridgeApiError,
  bridgeApi,
  type UnityEnvironmentStatus,
  type UnitySyncJobSnapshot,
} from '../../services/bridgeApi';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Copy,
  Download,
  FolderOpen,
  FolderSync,
  KeyRound,
  Loader2,
  Play,
  RefreshCw,
  Square,
  Terminal,
  X,
} from 'lucide-react';

function formatModeLabel(mode?: UnitySyncJobSnapshot['mode']): string {
  switch (mode) {
    case 'fast-noop':
      return 'Instant Cache Check';
    case 'fast-prune':
      return 'Fast Incremental Prune';
    case 'headless-cli':
      return 'Headless Unity CLI';
    case 'live-pipeline':
      return 'Live Unity Editor (Pipeline)';
    case 'live-bridge':
      return 'Live Unity Editor';
    default:
      return 'Unity Sync';
  }
}

export const UnitySyncModal: React.FC = () => {
  const open = useStudioStore((s) => s.unitySyncModalOpen);
  const project = useStudioStore((s) => s.project);
  const bridgeOnline = useStudioStore((s) => s.bridgeOnline);
  const defaultUnityProjectPath = useStudioStore(
    (s) => s.defaultUnityProjectPath
  );
  const activeJob = useStudioStore((s) => s.activeUnitySyncJob);

  const setOpen = useStudioStore((s) => s.setUnitySyncModalOpen);
  const setActiveJob = useStudioStore((s) => s.setActiveUnitySyncJob);
  const setUnityScanFolders = useStudioStore((s) => s.setUnityScanFolders);
  const showToast = useStudioStore((s) => s.showToast);

  const [projectPath, setProjectPath] = useState(
    project.unityLink?.projectPath || defaultUnityProjectPath || ''
  );
  const [foldersText, setFoldersText] = useState(
    (project.unityLink?.scanFolders ?? ['Assets']).join('\n')
  );
  const [forceFull, setForceFull] = useState(false);
  const [envStatus, setEnvStatus] = useState<UnityEnvironmentStatus | null>(
    null
  );
  const [loadingEnv, setLoadingEnv] = useState(false);
  const [starting, setStarting] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [selectedInstalledEditor, setSelectedInstalledEditor] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [showLogs, setShowLogs] = useState(false);
  const [showWarnings, setShowWarnings] = useState(false);
  const [copiedError, setCopiedError] = useState(false);
  const [tickNow, setTickNow] = useState(Date.now());

  const isRunning =
    activeJob?.status === 'running' || activeJob?.status === 'awaiting-action';

  useEffect(() => {
    if (!projectPath && (project.unityLink?.projectPath || defaultUnityProjectPath)) {
      setProjectPath(project.unityLink?.projectPath || defaultUnityProjectPath || '');
    }
  }, [defaultUnityProjectPath, project.unityLink?.projectPath, projectPath]);

  // Load Unity environment info (CLI, installed/running editors, registered projects) when modal opens
  useEffect(() => {
    if (!open || !bridgeOnline) return;
    let cancelled = false;
    setLoadingEnv(true);
    void bridgeApi
      .getUnityEnvironment()
      .then((status) => {
        if (!cancelled) setEnvStatus(status);
      })
      .catch(() => {
        // non-fatal
      })
      .finally(() => {
        if (!cancelled) setLoadingEnv(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, bridgeOnline]);

  // Keep elapsed timer ticking smoothly & poll fallback if WS missed an update
  useEffect(() => {
    if (!open || !isRunning || !activeJob) return;
    const tickId = window.setInterval(() => setTickNow(Date.now()), 500);
    const pollId = window.setInterval(() => {
      void bridgeApi
        .getUnitySyncJob(activeJob.jobId)
        .then((fresh) => setActiveJob(fresh))
        .catch(() => undefined);
    }, 2000);
    return () => {
      window.clearInterval(tickId);
      window.clearInterval(pollId);
    };
  }, [open, isRunning, activeJob?.jobId, setActiveJob]);

  // Default selected installed editor when missing-editor-version prompt appears
  useEffect(() => {
    const installed = activeJob?.actionRequired?.installedEditors;
    if (installed && installed.length > 0) {
      setSelectedInstalledEditor((prev) =>
        installed.some((e) => e.version === prev) ? prev : installed[0].version
      );
    }
  }, [activeJob?.actionRequired?.installedEditors]);

  if (!open) return null;

  const detectedProjects = (() => {
    const seen = new Set<string>();
    const list: Array<{ name: string; path: string; badge?: string }> = [];
    for (const r of envStatus?.runningEditors ?? []) {
      const key = r.projectPath.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({
        name: r.projectName || r.projectPath.split(/[\\/]/).pop() || r.projectPath,
        path: r.projectPath,
        badge: 'Open',
      });
    }
    for (const p of envStatus?.registeredProjects ?? []) {
      const key = p.path.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({
        name: p.name,
        path: p.path,
        badge: p.editorVersion ?? undefined,
      });
    }
    return list.slice(0, 6);
  })();

  const handleStartSync = async () => {
    setLocalError(null);
    const trimmedPath = projectPath.trim();
    if (!trimmedPath) {
      setLocalError(
        'Enter the absolute path to your local Unity project folder (must contain an Assets/ folder).'
      );
      return;
    }

    const scanFolders = foldersText
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const normalizedFolders = scanFolders.length > 0 ? scanFolders : ['Assets'];
    setUnityScanFolders(trimmedPath, normalizedFolders);

    setStarting(true);
    setShowWarnings(false);
    try {
      const job = await bridgeApi.startUnitySync(trimmedPath, normalizedFolders, {
        forceFull,
      });
      setActiveJob(job);
    } catch (err) {
      setLocalError(
        err instanceof BridgeApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : String(err)
      );
    } finally {
      setStarting(false);
    }
  };

  const handleCancelSync = async () => {
    if (!activeJob) return;
    setActionBusy(true);
    try {
      await bridgeApi.cancelUnitySyncJob(activeJob.jobId);
      const fresh = await bridgeApi.getUnitySyncJob(activeJob.jobId);
      setActiveJob(fresh);
      showToast('Unity Sync cancelled.');
    } catch {
      // ignore
    } finally {
      setActionBusy(false);
    }
  };

  const handleResolveEditor = async (
    action: 'install' | 'use-installed'
  ) => {
    if (!activeJob) return;
    setLocalError(null);
    setActionBusy(true);
    try {
      const updated = await bridgeApi.resolveUnitySyncEditor(
        activeJob.jobId,
        action === 'install'
          ? { action: 'install' }
          : { action: 'use-installed', editorVersion: selectedInstalledEditor }
      );
      setActiveJob(updated);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setActionBusy(false);
    }
  };

  const handleAuthAndResume = async () => {
    if (!activeJob) return;
    setLocalError(null);
    setActionBusy(true);
    try {
      const res = await bridgeApi.startUnityAuthLogin();
      if (!res.ok) {
        setLocalError(res.message || 'Unity sign-in did not complete.');
      } else {
        showToast('Signed in to Unity. Resuming sync...');
        const updated = await bridgeApi.resumeUnitySyncJob(activeJob.jobId);
        setActiveJob(updated);
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setActionBusy(false);
    }
  };

  const handleActivateLicenseAndResume = async (
    mode: 'entitlement' | 'personal'
  ) => {
    if (!activeJob) return;
    setLocalError(null);
    setActionBusy(true);
    try {
      const res = await bridgeApi.activateUnityLicense(mode);
      if (!res.ok) {
        setLocalError(res.message || 'Unity license activation failed.');
      } else {
        showToast('Unity license activated. Resuming sync...');
        const updated = await bridgeApi.resumeUnitySyncJob(activeJob.jobId);
        setActiveJob(updated);
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setActionBusy(false);
    }
  };

  const handleResumeManually = async () => {
    if (!activeJob) return;
    setActionBusy(true);
    try {
      const updated = await bridgeApi.resumeUnitySyncJob(activeJob.jobId);
      setActiveJob(updated);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setActionBusy(false);
    }
  };

  const handleCopyError = () => {
    const err = activeJob?.error;
    if (!err) return;
    const text = [
      err.title,
      err.message,
      err.hint ? `Hint: ${err.hint}` : '',
      ...(err.details ?? []),
    ]
      .filter(Boolean)
      .join('\n');
    void navigator.clipboard?.writeText(text);
    setCopiedError(true);
    window.setTimeout(() => setCopiedError(false), 1800);
  };

  const displayElapsedSec = activeJob
    ? (
        (isRunning
          ? Math.max(
              activeJob.elapsedMs,
              tickNow - new Date(activeJob.startedAt).getTime()
            )
          : activeJob.elapsedMs) / 1000
      ).toFixed(1)
    : '0.0';

  const matchingRunningEditor = envStatus?.runningEditors.find(
    (r) =>
      projectPath.trim() &&
      r.projectPath.toLowerCase().replace(/[\\/]+$/, '') ===
        projectPath.trim().toLowerCase().replace(/[\\/]+$/, '')
  );

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-[#1e2028] border border-zinc-700 rounded-xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-800 shrink-0">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <FolderSync className="w-4 h-4 text-blue-400" />
            <span>Sync with Unity Project</span>
          </div>
          <button
            onClick={() => setOpen(false)}
            title={
              isRunning
                ? 'Close dialog (sync continues in background)'
                : 'Close'
            }
            className="p-1 rounded hover:bg-zinc-800 text-zinc-400 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-4 text-xs overflow-y-auto">
          {/* Environment Status Pills */}
          <div className="flex items-center gap-2 flex-wrap">
            <span
              className={`px-2 py-1 rounded-full flex items-center gap-1.5 font-medium ${
                bridgeOnline
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  : 'bg-red-500/15 text-red-300 border border-red-500/30'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  bridgeOnline ? 'bg-emerald-400' : 'bg-red-400'
                }`}
              />
              Bridge: {bridgeOnline ? 'Connected' : 'Offline'}
            </span>

            <span
              className={`px-2 py-1 rounded-full flex items-center gap-1.5 font-medium ${
                envStatus?.cliInstalled
                  ? 'bg-blue-500/15 text-blue-300 border border-blue-500/30'
                  : 'bg-zinc-800 text-zinc-300 border border-zinc-700'
              }`}
            >
              {loadingEnv ? (
                <Loader2 className="w-3 h-3 animate-spin text-zinc-400" />
              ) : (
                <span
                  className={`w-2 h-2 rounded-full ${
                    envStatus?.cliInstalled ? 'bg-blue-400' : 'bg-amber-400'
                  }`}
                />
              )}
              Unity CLI:{' '}
              {loadingEnv
                ? 'Checking...'
                : envStatus?.cliInstalled
                  ? `v${envStatus.cliVersion || 'ready'}`
                  : 'Will auto-install on Sync'}
            </span>

            {matchingRunningEditor && (
              <span className="px-2 py-1 rounded-full flex items-center gap-1.5 font-medium bg-purple-500/15 text-purple-300 border border-purple-500/30">
                <span className="w-2 h-2 rounded-full bg-purple-400" />
                Open Unity Editor ({matchingRunningEditor.editorVersion || 'active'})
              </span>
            )}
          </div>

          {/* Project Folder Input */}
          <div className="space-y-1.5">
            <label className="block space-y-1">
              <span className="text-zinc-300 font-medium">
                Local Unity Project Folder
              </span>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  disabled={isRunning}
                  value={projectPath}
                  onChange={(e) => setProjectPath(e.target.value)}
                  placeholder="D:\path\to\YourUnityProject (or /Users/.../YourUnityProject)"
                  className="flex-1 min-w-0 bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-2 text-xs text-zinc-100 font-mono focus:outline-none focus:border-blue-500 disabled:opacity-50"
                />
                {window.uistudioDesktop?.isDesktop && (
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={async () => {
                      const picked = await window.uistudioDesktop?.pickFolder(
                        projectPath.trim() || undefined
                      );
                      if (picked) setProjectPath(picked);
                    }}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs text-zinc-100 cursor-pointer shrink-0 disabled:opacity-40"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                    Browse...
                  </button>
                )}
              </div>
            </label>

            {detectedProjects.length > 0 && !isRunning && (
              <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                <span className="text-[10px] text-zinc-500">Detected:</span>
                {detectedProjects.map((proj) => (
                  <button
                    key={proj.path}
                    type="button"
                    onClick={() => setProjectPath(proj.path)}
                    title={proj.path}
                    className={`px-2 py-0.5 rounded-md border text-[10px] cursor-pointer transition ${
                      projectPath.trim().toLowerCase() === proj.path.toLowerCase()
                        ? 'bg-blue-600/25 border-blue-500/60 text-blue-200'
                        : 'bg-zinc-900 border-zinc-700/80 text-zinc-300 hover:border-zinc-500'
                    }`}
                  >
                    {proj.name}
                    {proj.badge ? (
                      <span className="ml-1 text-zinc-400">({proj.badge})</span>
                    ) : null}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Scan Folders */}
          <label className="block space-y-1">
            <span className="text-zinc-300 font-medium">
              Asset Folders to Sync (one per line, relative to Unity project)
            </span>
            <textarea
              rows={2}
              disabled={isRunning}
              value={foldersText}
              onChange={(e) => setFoldersText(e.target.value)}
              className="w-full bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-2 text-xs text-zinc-100 font-mono focus:outline-none focus:border-blue-500 disabled:opacity-50"
            />
          </label>

          {/* Concise Explanation */}
          {!activeJob && (
            <div className="p-3 rounded-lg bg-zinc-900/75 border border-zinc-800 text-[11px] text-zinc-400 leading-relaxed">
              Automatically syncs sprites (with exact 9-slice &amp; PPU), fonts,
              SpriteAtlases, nested prefabs, prefab variants, and round-trip
              components using <strong className="text-zinc-200">Unity CLI</strong>{' '}
              — no need to open Unity manually. Only added, modified, or removed
              assets are synced.
            </div>
          )}

          {/* Local validation error */}
          {localError && (
            <div className="p-3 rounded-lg bg-red-950/60 border border-red-500/40 text-red-100 flex items-start gap-2 text-[11px]">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <div className="break-words">{localError}</div>
            </div>
          )}

          {/* Active / Completed Job Progress & Steps */}
          {activeJob && (
            <div className="p-3 rounded-lg bg-zinc-900/90 border border-zinc-800 space-y-3">
              {/* Top progress bar */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-zinc-100 font-medium flex items-center gap-1.5 min-w-0">
                    {activeJob.status === 'running' && (
                      <Loader2 className="w-3.5 h-3.5 text-blue-400 animate-spin shrink-0" />
                    )}
                    {activeJob.status === 'awaiting-action' && (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    )}
                    {activeJob.status === 'completed' && (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    )}
                    {activeJob.status === 'failed' && (
                      <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                    )}
                    <span className="truncate">{activeJob.stageLabel}</span>
                  </span>
                  <span className="font-mono text-zinc-400 shrink-0 ml-2">
                    {activeJob.progress}% · {displayElapsedSec}s
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-zinc-800 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${
                      activeJob.status === 'failed'
                        ? 'bg-red-500'
                        : activeJob.status === 'awaiting-action'
                          ? 'bg-amber-500'
                          : activeJob.status === 'completed'
                            ? 'bg-emerald-500'
                            : 'bg-blue-500'
                    }`}
                    style={{
                      width: `${Math.max(4, Math.min(100, activeJob.progress))}%`,
                    }}
                  />
                </div>
              </div>

              {/* Step-by-step live pipeline checklist */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                {activeJob.steps.map((step) => (
                  <div
                    key={step.id}
                    className={`px-2 py-1.5 rounded-md border flex items-start gap-2 text-[11px] ${
                      step.status === 'running'
                        ? 'bg-blue-950/30 border-blue-500/40 text-blue-100'
                        : step.status === 'warning'
                          ? 'bg-amber-950/30 border-amber-500/40 text-amber-100'
                          : step.status === 'error'
                            ? 'bg-red-950/35 border-red-500/40 text-red-100'
                            : step.status === 'done'
                              ? 'bg-zinc-900/60 border-zinc-800 text-zinc-200'
                              : 'bg-zinc-950/40 border-zinc-800/60 text-zinc-500'
                    }`}
                  >
                    <span className="mt-0.5 shrink-0">
                      {step.status === 'running' ? (
                        <Loader2 className="w-3.5 h-3.5 text-blue-400 animate-spin" />
                      ) : step.status === 'done' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                      ) : step.status === 'warning' ? (
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                      ) : step.status === 'error' ? (
                        <AlertCircle className="w-3.5 h-3.5 text-red-400" />
                      ) : (
                        <Circle className="w-3 h-3 text-zinc-600" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="font-medium truncate">{step.label}</div>
                      {step.detail && (
                        <div className="text-[10px] opacity-80 truncate">
                          {step.detail}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Action Required Cards (Missing Unity Version / Auth / License / Open Editor Focus) */}
              {activeJob.status === 'awaiting-action' &&
                activeJob.actionRequired && (
                  <div className="p-3 rounded-lg bg-amber-950/40 border border-amber-500/50 text-amber-100 space-y-2.5 text-[11px]">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <div className="font-semibold text-amber-200">
                          {activeJob.actionRequired.title}
                        </div>
                        <div className="opacity-90 leading-relaxed">
                          {activeJob.actionRequired.message}
                        </div>
                      </div>
                    </div>

                    {/* Missing Unity Editor Version Confirmation + Choose Installed Version */}
                    {activeJob.actionRequired.kind ===
                      'missing-editor-version' && (
                      <div className="space-y-2.5 pt-1 border-t border-amber-500/20">
                        {activeJob.actionRequired.installedEditors &&
                          activeJob.actionRequired.installedEditors.length >
                            0 && (
                            <div className="space-y-1.5">
                              <div className="text-[10px] uppercase tracking-wider text-amber-200/80 font-semibold">
                                Option 1 — Use an already-installed Unity 6+ version
                              </div>
                              <div className="flex items-center gap-2 flex-wrap">
                                <select
                                  disabled={actionBusy}
                                  value={selectedInstalledEditor}
                                  onChange={(e) =>
                                    setSelectedInstalledEditor(e.target.value)
                                  }
                                  className="flex-1 min-w-[180px] bg-zinc-900 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-xs text-zinc-100 font-mono"
                                >
                                  {activeJob.actionRequired.installedEditors.map(
                                    (ed) => (
                                      <option key={ed.version} value={ed.version}>
                                        Unity {ed.version} ({ed.architecture})
                                      </option>
                                    )
                                  )}
                                </select>
                                <button
                                  type="button"
                                  disabled={actionBusy || !selectedInstalledEditor}
                                  onClick={() =>
                                    void handleResolveEditor('use-installed')
                                  }
                                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
                                >
                                  <Play className="w-3.5 h-3.5" />
                                  Use Installed Version
                                </button>
                              </div>
                              <div className="text-[10px] text-amber-200/75">
                                Note: Using a different Unity version may cause
                                Unity to reimport project assets on first run.
                              </div>
                            </div>
                          )}

                        <div className="space-y-1.5 pt-1 border-t border-amber-500/15">
                          <div className="text-[10px] uppercase tracking-wider text-amber-200/80 font-semibold">
                            {activeJob.actionRequired.installedEditors?.length
                              ? 'Option 2 — Install exact project version'
                              : 'Install exact project version'}
                          </div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <button
                              type="button"
                              disabled={actionBusy}
                              onClick={() => void handleResolveEditor('install')}
                              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" />
                              Confirm &amp; Install Unity{' '}
                              {activeJob.actionRequired.requiredEditorVersion}
                            </button>
                            <span className="text-[10px] text-amber-200/75">
                              Downloads ~3–6 GB. You can cancel at any time.
                            </span>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Unity Auth Login */}
                    {activeJob.actionRequired.kind === 'auth-login' && (
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => void handleAuthAndResume()}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
                        >
                          {actionBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <KeyRound className="w-3.5 h-3.5" />
                          )}
                          Sign in to Unity &amp; Resume
                        </button>
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => void handleResumeManually()}
                          className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 cursor-pointer"
                        >
                          I already signed in
                        </button>
                      </div>
                    )}

                    {/* Unity License Activation */}
                    {activeJob.actionRequired.kind === 'license-activate' && (
                      <div className="flex items-center gap-2 flex-wrap pt-1">
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() =>
                            void handleActivateLicenseAndResume('entitlement')
                          }
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
                        >
                          Activate Account License
                        </button>
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() =>
                            void handleActivateLicenseAndResume('personal')
                          }
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
                        >
                          Activate Free Personal License
                        </button>
                      </div>
                    )}

                    {/* Open Unity Editor Focus Prompt */}
                    {activeJob.actionRequired.kind === 'focus-unity-editor' && (
                      <div className="flex items-center gap-2 pt-1">
                        <Loader2 className="w-3.5 h-3.5 text-amber-300 animate-spin" />
                        <span className="text-[10px] text-amber-200/90">
                          Waiting automatically for Unity Editor to connect...
                        </span>
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => void handleResumeManually()}
                          className="ml-auto px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-[11px] text-zinc-200 cursor-pointer"
                        >
                          Retry Now
                        </button>
                      </div>
                    )}
                  </div>
                )}

              {/* Technical Logs Drawer */}
              {activeJob.logs.length > 0 && (
                <div className="pt-1 border-t border-zinc-800">
                  <button
                    type="button"
                    onClick={() => setShowLogs((v) => !v)}
                    className="flex items-center gap-1 text-[10px] text-zinc-400 hover:text-zinc-200 cursor-pointer"
                  >
                    {showLogs ? (
                      <ChevronDown className="w-3 h-3" />
                    ) : (
                      <ChevronRight className="w-3 h-3" />
                    )}
                    <Terminal className="w-3 h-3" />
                    <span>
                      {showLogs ? 'Hide' : 'Show'} technical log (
                      {activeJob.logs.length})
                    </span>
                  </button>
                  {showLogs && (
                    <pre className="mt-1.5 p-2 rounded bg-black/50 border border-zinc-800 font-mono text-[10px] text-zinc-300 max-h-32 overflow-y-auto whitespace-pre-wrap break-all">
                      {activeJob.logs.join('\n')}
                    </pre>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Job Failure Card */}
          {activeJob?.status === 'failed' && activeJob.error && (
            <div className="p-3 rounded-lg bg-red-950/60 border border-red-500/40 text-red-100 space-y-1.5 text-[11px]">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2 min-w-0">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-semibold">{activeJob.error.title}</div>
                    <div className="opacity-90 break-words">
                      {activeJob.error.message}
                    </div>
                    {activeJob.error.hint && (
                      <div className="text-[10px] text-red-200/80 pt-0.5">
                        {activeJob.error.hint}
                      </div>
                    )}
                  </div>
                </div>
                <button
                  onClick={handleCopyError}
                  className="flex items-center gap-1 px-2 py-1 rounded bg-red-900/60 hover:bg-red-800/70 text-[10px] text-red-100 shrink-0 cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  {copiedError ? 'Copied' : 'Copy'}
                </button>
              </div>
              {activeJob.error.details && activeJob.error.details.length > 0 && (
                <ul className="list-disc pl-5 font-mono text-[10px] opacity-90 max-h-32 overflow-y-auto">
                  {activeJob.error.details.map((d, idx) => (
                    <li key={idx} className="break-all">
                      {d}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Completed Summary Banner */}
          {activeJob?.status === 'completed' && activeJob.summary && (
            <div
              className={`p-3 rounded-lg border space-y-2 text-[11px] ${
                activeJob.summary.warnings.length > 0
                  ? 'bg-amber-950/35 border-amber-500/40 text-amber-100'
                  : 'bg-emerald-950/40 border-emerald-500/40 text-emerald-100'
              }`}
            >
              <div className="flex items-start gap-2">
                {activeJob.summary.warnings.length > 0 ? (
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                )}
                <div className="space-y-1">
                  <div>
                    Completed via{' '}
                    <strong>{formatModeLabel(activeJob.mode)}</strong> in{' '}
                    <strong>{displayElapsedSec}s</strong>
                    {activeJob.stats && (
                      <span className="ml-1.5 font-mono text-[10px] opacity-90">
                        (+{activeJob.stats.added} added · ~
                        {activeJob.stats.modified} modified · -
                        {activeJob.stats.removed} removed ·{' '}
                        {activeJob.stats.unchanged} unchanged)
                      </span>
                    )}
                  </div>
                  <div className="opacity-90">
                    Catalog total: <strong>{activeJob.summary.sprites}</strong>{' '}
                    sprites ({activeJob.summary.nineSlice} 9-sliced),{' '}
                    <strong>{activeJob.summary.atlases}</strong> atlases,{' '}
                    <strong>{activeJob.summary.fonts}</strong> fonts,{' '}
                    <strong>{activeJob.summary.prefabs}</strong> UI templates.
                  </div>
                </div>
              </div>

              {activeJob.summary.warnings.length > 0 && (
                <div className="pt-1 border-t border-amber-500/20">
                  <button
                    onClick={() => setShowWarnings((w) => !w)}
                    className="text-[10px] font-semibold underline cursor-pointer"
                  >
                    {showWarnings ? 'Hide' : 'Show'} Warnings (
                    {activeJob.summary.warnings.length})
                  </button>
                  {showWarnings && (
                    <ul className="list-disc pl-5 mt-1 space-y-0.5 text-[10px] max-h-28 overflow-y-auto">
                      {activeJob.summary.warnings.slice(0, 30).map((w, idx) => (
                        <li key={idx}>{w}</li>
                      ))}
                      {activeJob.summary.warnings.length > 30 && (
                        <li>
                          ... and {activeJob.summary.warnings.length - 30} more
                          warning(s)
                        </li>
                      )}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-4 py-3 border-t border-zinc-800 bg-zinc-900/50 shrink-0 gap-2">
          <label className="flex items-center gap-1.5 text-[11px] text-zinc-400 cursor-pointer select-none">
            <input
              type="checkbox"
              disabled={isRunning}
              checked={forceFull}
              onChange={(e) => setForceFull(e.target.checked)}
              className="rounded border-zinc-600 bg-zinc-800 accent-blue-500"
            />
            <span>Force full resync</span>
          </label>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setOpen(false)}
              className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 cursor-pointer"
            >
              {isRunning ? 'Run in Background' : 'Close'}
            </button>

            {isRunning ? (
              <button
                disabled={actionBusy}
                onClick={() => void handleCancelSync()}
                className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-red-600/90 hover:bg-red-500 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
              >
                <Square className="w-3 h-3 fill-current" />
                Cancel Sync
              </button>
            ) : (
              <button
                disabled={!bridgeOnline || starting || !projectPath.trim()}
                onClick={() => void handleStartSync()}
                className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
              >
                {starting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                Sync with Unity
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
