import React, { useEffect, useRef, useState } from 'react';
import { useStudioStore } from '../../store/useStudioStore';
import { BridgeApiError, bridgeApi } from '../../services/bridgeApi';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Copy,
  FolderOpen,
  FolderSync,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';

interface SyncSummaryState {
  sprites: number;
  nineSlice: number;
  atlases: number;
  fonts: number;
  prefabs: number;
  source: string;
  elapsedSec: string;
  warnings: string[];
}

interface SyncErrorState {
  title: string;
  message: string;
  hint?: string;
  details?: string[];
}

export const UnitySyncModal: React.FC = () => {
  const open = useStudioStore((s) => s.unitySyncModalOpen);
  const project = useStudioStore((s) => s.project);
  const bridgeOnline = useStudioStore((s) => s.bridgeOnline);
  const unityEditorConnected = useStudioStore((s) => s.unityEditorConnected);
  const defaultUnityProjectPath = useStudioStore(
    (s) => s.defaultUnityProjectPath
  );

  const setOpen = useStudioStore((s) => s.setUnitySyncModalOpen);
  const mergeUnityCatalogSummary = useStudioStore(
    (s) => s.mergeUnityCatalogSummary
  );
  const showToast = useStudioStore((s) => s.showToast);

  const [projectPath, setProjectPath] = useState(
    project.unityLink?.projectPath || defaultUnityProjectPath || ''
  );
  const [foldersText, setFoldersText] = useState(
    (project.unityLink?.scanFolders ?? ['Assets']).join('\n')
  );
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stageLabel, setStageLabel] = useState('');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [error, setError] = useState<SyncErrorState | null>(null);
  const [summary, setSummary] = useState<SyncSummaryState | null>(null);
  const [showWarnings, setShowWarnings] = useState(false);
  const [copiedError, setCopiedError] = useState(false);

  const startRef = useRef(0);

  useEffect(() => {
    if (!projectPath && defaultUnityProjectPath) {
      setProjectPath(defaultUnityProjectPath);
    }
  }, [defaultUnityProjectPath, projectPath]);

  useEffect(() => {
    if (!loading) return;
    startRef.current = performance.now();
    setElapsedMs(0);
    const id = window.setInterval(() => {
      const dt = performance.now() - startRef.current;
      setElapsedMs(dt);
      // Gently advance indeterminate progress up to 88% while awaiting Bridge scan
      setProgress((prev) => (prev < 88 ? Math.min(88, prev + 3) : prev));
    }, 250);
    return () => window.clearInterval(id);
  }, [loading]);

  if (!open) return null;

  const toErrorState = (err: unknown, context: string): SyncErrorState => {
    if (err instanceof BridgeApiError) {
      const hint =
        err.status === 0
          ? 'Verify that Unity UI Studio Bridge Server (:4173) is running.'
          : err.message.includes('Assets/')
            ? 'Point to the root Unity project directory that directly contains the Assets/ folder.'
            : undefined;
      return {
        title: `${context} failed`,
        message: err.message,
        hint,
        details: err.details,
      };
    }
    return {
      title: `${context} failed`,
      message: err instanceof Error ? err.message : String(err),
    };
  };

  const handleScanDisk = async () => {
    setError(null);
    setSummary(null);
    if (!projectPath.trim()) {
      setError({
        title: 'Unity project folder required',
        message: 'Enter the absolute path to your local Unity project folder.',
        hint: 'Example: D:\\path\\to\\YourUnityProject (must contain an Assets/ folder).',
      });
      return;
    }

    setLoading(true);
    setProgress(15);
    setStageLabel('Scanning Unity Assets folder (.meta, 9-slice, fonts & prefabs)...');
    const t0 = performance.now();
    try {
      const scanFolders = foldersText
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      const catalog = await bridgeApi.scanUnityProject(
        projectPath.trim(),
        scanFolders
      );
      setProgress(92);
      setStageLabel('Hydrating sprites, fonts & templates into Studio...');
      mergeUnityCatalogSummary(catalog);
      const nineSliceCount = catalog.sprites.filter(
        (s) =>
          s.border.left > 0 ||
          s.border.right > 0 ||
          s.border.top > 0 ||
          s.border.bottom > 0
      ).length;
      const elapsedSec = ((performance.now() - t0) / 1000).toFixed(2);
      setProgress(100);
      setStageLabel(`Completed in ${elapsedSec}s`);
      const atlasCount = catalog.spriteAtlases?.length ?? 0;
      setSummary({
        sprites: catalog.sprites.length,
        nineSlice: nineSliceCount,
        atlases: atlasCount,
        fonts: catalog.fonts.length,
        prefabs: catalog.prefabs.length,
        source: catalog.source,
        elapsedSec,
        warnings: catalog.warnings ?? [],
      });
      setShowWarnings((catalog.warnings?.length ?? 0) > 0 && catalog.warnings.length <= 5);
      showToast(
        `Synced ${catalog.sprites.length} sprites, ${atlasCount} atlases, ${catalog.fonts.length} fonts, ${catalog.prefabs.length} templates`
      );
    } catch (err) {
      setProgress(0);
      setError(toErrorState(err, 'Disk scan'));
    } finally {
      setLoading(false);
    }
  };

  const handlePullEditorCatalog = async () => {
    setError(null);
    setSummary(null);
    setLoading(true);
    setProgress(25);
    setStageLabel('Fetching live Unity Editor catalog summary from Bridge...');
    const t0 = performance.now();
    try {
      const res = await bridgeApi.getUnityCatalogSummary();
      if (!res.catalog) {
        setProgress(0);
        setError({
          title: 'No Unity Editor catalog available yet',
          message:
            'The Bridge Server has not received a catalog from the Unity Editor plugin yet.',
          hint: 'In Unity, open Tools > Unity UI Studio and click "Sync Resolved Prefabs, Sprites & Fonts to Web Studio", or use "Scan Unity Project" below.',
        });
      } else {
        setProgress(90);
        setStageLabel('Hydrating sprites, fonts & template index...');
        mergeUnityCatalogSummary(res.catalog);
        const elapsedSec = ((performance.now() - t0) / 1000).toFixed(2);
        setProgress(100);
        setStageLabel(`Completed in ${elapsedSec}s`);
        const atlasCount = res.catalog.spriteAtlases?.length ?? 0;
        setSummary({
          sprites: res.catalog.sprites.length,
          nineSlice: res.catalog.sprites.filter(
            (s) =>
              s.border.left > 0 ||
              s.border.right > 0 ||
              s.border.top > 0 ||
              s.border.bottom > 0
          ).length,
          atlases: atlasCount,
          fonts: res.catalog.fonts.length,
          prefabs: res.catalog.prefabs.length,
          source: res.catalog.source,
          elapsedSec,
          warnings: res.catalog.warnings ?? [],
        });
        setShowWarnings(false);
        showToast(
          `Synced ${res.catalog.sprites.length} sprites, ${atlasCount} atlases, ${res.catalog.fonts.length} fonts, ${res.catalog.prefabs.length} templates`
        );
      }
    } catch (err) {
      setProgress(0);
      setError(toErrorState(err, 'Pull Unity catalog'));
    } finally {
      setLoading(false);
    }
  };

  const handleCopyError = () => {
    if (!error) return;
    const text = [
      error.title,
      error.message,
      error.hint ? `Hint: ${error.hint}` : '',
      ...(error.details ?? []),
    ]
      .filter(Boolean)
      .join('\n');
    void navigator.clipboard?.writeText(text);
    setCopiedError(true);
    window.setTimeout(() => setCopiedError(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-xl bg-[#1e2028] border border-zinc-700 rounded-xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-800 shrink-0">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <FolderSync className="w-4 h-4 text-blue-400" />
            <span>Sync with Local Unity Project</span>
          </div>
          <button
            disabled={loading}
            onClick={() => setOpen(false)}
            className="p-1 rounded hover:bg-zinc-800 text-zinc-400 disabled:opacity-40 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 text-xs overflow-y-auto">
          {/* Status Pills */}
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
              Companion Bridge: {bridgeOnline ? 'Connected (:4173)' : 'Offline'}
            </span>
            <span
              className={`px-2 py-1 rounded-full flex items-center gap-1.5 font-medium ${
                unityEditorConnected
                  ? 'bg-purple-500/15 text-purple-300 border border-purple-500/30'
                  : 'bg-zinc-800 text-zinc-400 border border-zinc-700'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  unityEditorConnected ? 'bg-purple-400' : 'bg-zinc-500'
                }`}
              />
              Unity Editor Live Plugin:{' '}
              {unityEditorConnected ? 'Connected' : 'Standby (Disk Scan ready)'}
            </span>
          </div>

          <label className="block space-y-1">
            <span className="text-zinc-300 font-medium">
              Local Unity Project Folder
            </span>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={projectPath}
                onChange={(e) => setProjectPath(e.target.value)}
                placeholder="D:\path\to\YourUnityProject"
                className="flex-1 min-w-0 bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-2 text-xs text-zinc-100 font-mono focus:outline-none focus:border-blue-500"
              />
              {window.uistudioDesktop?.isDesktop && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={async () => {
                    const picked = await window.uistudioDesktop?.pickFolder(
                      projectPath.trim() || undefined
                    );
                    if (picked) setProjectPath(picked);
                  }}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs text-zinc-100 cursor-pointer shrink-0"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                  Browse...
                </button>
              )}
            </div>
          </label>

          <label className="block space-y-1">
            <span className="text-zinc-300 font-medium">
              Asset Folders to Scan (one per line, relative to Unity project)
            </span>
            <textarea
              rows={3}
              value={foldersText}
              onChange={(e) => setFoldersText(e.target.value)}
              className="w-full bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-2 text-xs text-zinc-100 font-mono focus:outline-none focus:border-blue-500"
            />
          </label>

          <div className="p-3 rounded-lg bg-zinc-900/80 border border-zinc-800 text-[11px] text-zinc-400 space-y-1">
            <div>
              <strong className="text-zinc-200">Tier 1 — Disk Scan:</strong>{' '}
              Instantly imports Sprites with exact Unity <code>spriteBorder</code>{' '}
              9-slice values, PPU, GUIDs, <code>.ttf/.otf</code> fonts, and standalone
              UI prefabs even while Unity is closed.
            </div>
            <div>
              <strong className="text-zinc-200">
                Tier 2 — Unity Editor Plugin:
              </strong>{' '}
              In Unity, open <code>Tools &gt; Unity UI Studio</code> and click{' '}
              <em>Sync to Web Studio</em> for 100%-resolved Nested Prefabs &amp;
              Prefab Variants.
            </div>
          </div>

          {/* Live Progress Bar */}
          {(loading || progress > 0) && (
            <div className="p-3 rounded-lg bg-zinc-900/90 border border-zinc-800 space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-zinc-200 font-medium flex items-center gap-1.5 truncate">
                  {loading && (
                    <Loader2 className="w-3.5 h-3.5 text-blue-400 animate-spin shrink-0" />
                  )}
                  <span className="truncate">{stageLabel || 'Syncing...'}</span>
                </span>
                <span className="font-mono text-zinc-400 shrink-0 ml-2">
                  {progress}%{loading ? ` · ${(elapsedMs / 1000).toFixed(1)}s` : ''}
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-zinc-800 overflow-hidden">
                <div
                  className={`h-full transition-all duration-200 ${
                    error
                      ? 'bg-red-500'
                      : progress >= 100
                        ? 'bg-emerald-500'
                        : 'bg-blue-500'
                  }`}
                  style={{ width: `${Math.max(4, Math.min(100, progress))}%` }}
                />
              </div>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-lg bg-red-950/60 border border-red-500/40 text-red-100 space-y-1.5 text-[11px]">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2 min-w-0">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-semibold">{error.title}</div>
                    <div className="opacity-90 break-words">{error.message}</div>
                    {error.hint && (
                      <div className="text-[10px] text-red-200/80 pt-0.5">
                        {error.hint}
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
              {error.details && error.details.length > 0 && (
                <ul className="list-disc pl-5 font-mono text-[10px] opacity-90 max-h-24 overflow-y-auto">
                  {error.details.map((d, idx) => (
                    <li key={idx} className="break-all">
                      {d}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {summary && (
            <div
              className={`p-3 rounded-lg border space-y-2 text-[11px] ${
                summary.warnings.length > 0
                  ? 'bg-amber-950/35 border-amber-500/40 text-amber-100'
                  : 'bg-emerald-950/40 border-emerald-500/40 text-emerald-100'
              }`}
            >
              <div className="flex items-start gap-2">
                {summary.warnings.length > 0 ? (
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                )}
                <div>
                  Synced via <strong>{summary.source}</strong> in{' '}
                  <strong>{summary.elapsedSec}s</strong>:{' '}
                  <strong>{summary.sprites}</strong> sprites ({summary.nineSlice}{' '}
                  9-sliced), <strong>{summary.atlases}</strong> atlases,{' '}
                  <strong>{summary.fonts}</strong> fonts,{' '}
                  <strong>{summary.prefabs}</strong> UI templates.
                </div>
              </div>

              {summary.warnings.length > 0 && (
                <div className="pt-1 border-t border-amber-500/20">
                  <button
                    onClick={() => setShowWarnings((w) => !w)}
                    className="text-[10px] font-semibold underline cursor-pointer"
                  >
                    {showWarnings ? 'Hide' : 'Show'} Warnings (
                    {summary.warnings.length})
                  </button>
                  {showWarnings && (
                    <ul className="list-disc pl-5 mt-1 space-y-0.5 text-[10px] max-h-28 overflow-y-auto">
                      {summary.warnings.slice(0, 30).map((w, idx) => (
                        <li key={idx}>{w}</li>
                      ))}
                      {summary.warnings.length > 30 && (
                        <li>
                          ... and {summary.warnings.length - 30} more warning(s)
                        </li>
                      )}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between px-4 py-3 border-t border-zinc-800 bg-zinc-900/50 shrink-0">
          <button
            disabled={!bridgeOnline || loading}
            onClick={handlePullEditorCatalog}
            className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 text-xs text-zinc-200 cursor-pointer"
          >
            Pull Live Editor Catalog
          </button>
          <div className="flex items-center gap-2">
            <button
              disabled={loading}
              onClick={() => setOpen(false)}
              className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 text-xs text-zinc-200 cursor-pointer"
            >
              Close
            </button>
            <button
              disabled={!bridgeOnline || loading || !projectPath.trim()}
              onClick={handleScanDisk}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
            >
              {loading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              Scan Unity Project
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
