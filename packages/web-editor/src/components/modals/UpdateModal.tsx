import React from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  CheckCircle2,
  ExternalLink,
  Loader2,
  RefreshCw,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { useUpdateStore } from '../../store/useUpdateStore';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

export const UpdateModal: React.FC = () => {
  const { t } = useI18n();
  const status = useUpdateStore((s) => s.status);
  const modalOpen = useUpdateStore((s) => s.modalOpen);
  const installing = useUpdateStore((s) => s.installing);
  const setModalOpen = useUpdateStore((s) => s.setModalOpen);
  const checkForUpdates = useUpdateStore((s) => s.checkForUpdates);
  const installAndRestart = useUpdateStore((s) => s.installAndRestart);
  const openReleasePage = useUpdateStore((s) => s.openReleasePage);
  const dismissRollbackNotice = useUpdateStore((s) => s.dismissRollbackNotice);

  if (!modalOpen || !status) return null;

  const handleClose = () => {
    if (installing) return;
    if (status.rollbackNotice) {
      void dismissRollbackNotice();
    }
    setModalOpen(false);
  };

  const isDownloading = status.phase === 'downloading';
  const isReady = status.phase === 'ready-to-install';
  const isShellRequired = status.phase === 'shell-update-required';
  const isChecking = status.phase === 'checking';
  const progress = status.progress;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          handleClose();
        }
      }}
    >
      <div className="w-full max-w-lg rounded-xl bg-zinc-900 border border-zinc-700/80 shadow-2xl overflow-hidden text-zinc-100">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-800 bg-zinc-900/90">
          <div className="flex items-center gap-2">
            {isReady ? (
              <Sparkles className="w-4 h-4 text-emerald-400" />
            ) : isShellRequired ? (
              <ArrowDownToLine className="w-4 h-4 text-amber-400" />
            ) : isDownloading || isChecking ? (
              <Loader2 className="w-4 h-4 text-blue-400 animate-spin" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-zinc-400" />
            )}
            <h2 className="text-sm font-semibold">
              {isReady
                ? t('updater.modal.titleReady')
                : isShellRequired
                  ? t('updater.modal.titleShell')
                  : isDownloading
                    ? t('updater.modal.titleDownloading')
                    : t('updater.modal.titleDefault')}
            </h2>
          </div>
          <button
            type="button"
            disabled={installing}
            onClick={handleClose}
            className="p-1 rounded-md text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 text-xs">
          {/* Version summary */}
          <div className="flex items-center justify-between rounded-lg bg-zinc-950/70 border border-zinc-800 px-3.5 py-2.5">
            <div>
              <div className="text-[11px] text-zinc-400">
                {t('updater.modal.currentVersion')}
              </div>
              <div className="font-mono font-semibold text-zinc-200">
                v{status.currentVersion}
              </div>
            </div>
            {status.availableVersion && (
              <div className="text-right">
                <div className="text-[11px] text-zinc-400">
                  {t('updater.modal.newVersion')}
                </div>
                <div className="font-mono font-semibold text-emerald-300">
                  v{status.availableVersion}
                </div>
              </div>
            )}
          </div>

          {/* Rollback notice */}
          {status.rollbackNotice && (
            <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 p-3 flex items-start gap-2.5 text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-semibold">
                  {t('updater.modal.rollbackTitle', {
                    failedVersion: status.rollbackNotice.failedVersion,
                    restoredVersion: status.rollbackNotice.restoredVersion,
                  })}
                </div>
                <div className="text-[11px] text-amber-200/80">
                  {status.rollbackNotice.reason}
                </div>
              </div>
            </div>
          )}

          {/* Incremental diff progress / savings */}
          {progress && (isDownloading || isReady) && (
            <div className="space-y-2 rounded-lg bg-zinc-950/50 border border-zinc-800 p-3">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-zinc-300 font-medium">
                  {isDownloading
                    ? t('updater.modal.downloadingProgress', {
                        percent: progress.percent,
                      })
                    : t('updater.modal.verifiedReady')}
                </span>
                <span className="font-mono text-zinc-400">
                  {formatBytes(progress.downloadedBytes)} /{' '}
                  {formatBytes(
                    Math.max(progress.totalDiffBytes, progress.downloadedBytes)
                  )}
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                <div
                  className={`h-full transition-all duration-200 ${
                    isReady ? 'bg-emerald-400' : 'bg-blue-500'
                  }`}
                  style={{ width: `${Math.min(100, Math.max(0, progress.percent))}%` }}
                />
              </div>
              {status.installKind === 'app-diff' &&
                progress.fullPayloadBytes > 0 && (
                  <div className="text-[11px] text-zinc-400">
                    {t('updater.modal.diffSavings', {
                      downloaded: formatBytes(progress.downloadedBytes),
                      fullSize: formatBytes(progress.fullPayloadBytes),
                      reusedPercent: progress.reusedPercent.toFixed(1),
                    })}
                  </div>
                )}
            </div>
          )}

          {/* Shell update description */}
          {isShellRequired && status.availableVersion && (
            <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 p-3 text-amber-100 leading-relaxed">
              {t('updater.modal.shellDescription', {
                version: status.availableVersion,
              })}
            </div>
          )}

          {/* Error state */}
          {status.phase === 'error' && status.errorMessage && (
            <div className="rounded-lg bg-red-500/10 border border-red-500/30 p-3 text-red-200">
              {status.errorMessage}
            </div>
          )}

          {/* Release notes */}
          {status.releaseNotes && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wide">
                {t('updater.modal.releaseNotes')}
              </div>
              <pre className="max-h-40 overflow-y-auto whitespace-pre-wrap font-sans text-xs text-zinc-300 rounded-lg bg-zinc-950/70 border border-zinc-800 p-3 leading-relaxed">
                {status.releaseNotes}
              </pre>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 px-5 py-3.5 border-t border-zinc-800 bg-zinc-900/90">
          <div className="flex items-center gap-2">
            {status.releaseUrl && (
              <button
                type="button"
                onClick={() => void openReleasePage(status.releaseUrl ?? undefined)}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-zinc-300 hover:text-white hover:bg-zinc-800 border border-zinc-700/80 transition cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>{t('updater.modal.viewOnGithub')}</span>
              </button>
            )}
            {!isDownloading && !isReady && (
              <button
                type="button"
                disabled={isChecking}
                onClick={() => void checkForUpdates()}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-zinc-300 hover:text-white hover:bg-zinc-800 border border-zinc-700/80 transition cursor-pointer disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${isChecking ? 'animate-spin' : ''}`}
                />
                <span>{t('updater.modal.checkAgain')}</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={installing}
              onClick={handleClose}
              className="px-3 py-1.5 rounded-lg text-xs text-zinc-300 hover:text-white hover:bg-zinc-800 transition cursor-pointer disabled:opacity-50"
            >
              {t('updater.modal.later')}
            </button>

            {isReady && (
              <button
                type="button"
                disabled={installing}
                onClick={() => void installAndRestart()}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow transition cursor-pointer disabled:opacity-60"
              >
                {installing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RotateCcw className="w-3.5 h-3.5" />
                )}
                <span>
                  {installing
                    ? t('updater.modal.restarting')
                    : t('updater.modal.saveAndRestart')}
                </span>
              </button>
            )}

            {isShellRequired && (
              <button
                type="button"
                onClick={() =>
                  void openReleasePage(
                    status.downloadUrl ?? status.releaseUrl ?? undefined
                  )
                }
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 hover:bg-amber-500 text-white shadow transition cursor-pointer"
              >
                <ArrowDownToLine className="w-3.5 h-3.5" />
                <span>{t('updater.modal.downloadInstaller')}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
