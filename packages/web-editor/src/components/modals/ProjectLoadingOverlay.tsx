import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FolderOpen,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';
import { useStudioStore } from '../../store/useStudioStore';
import { useI18n } from '../../i18n';

export const ProjectLoadingOverlay: React.FC = () => {
  const { t } = useI18n();
  const loading = useStudioStore((s) => s.projectLoading);
  const dismiss = useStudioStore((s) => s.dismissProjectLoading);
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (!loading?.active || loading.error) {
      setElapsedSec(0);
      return;
    }
    const update = () => {
      setElapsedSec(Math.max(0, (Date.now() - loading.startedAt) / 1000));
    };
    update();
    const id = window.setInterval(update, 120);
    return () => window.clearInterval(id);
  }, [loading?.active, loading?.startedAt, loading?.error]);

  if (!loading?.active) return null;

  const pct = Math.min(100, Math.max(0, Math.round(loading.percent)));
  const isDone = pct >= 100 && !loading.error;

  const steps = [
    { key: 'manifest', label: t('loading.step.manifest'), threshold: 15 },
    { key: 'files', label: t('loading.step.files'), threshold: 58 },
    { key: 'fonts', label: t('loading.step.fonts'), threshold: 88 },
    { key: 'ready', label: t('loading.step.ready'), threshold: 100 },
  ];

  return (
    <div
      data-testid="project-loading-overlay"
      className="fixed inset-0 z-[70] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="w-full max-w-md rounded-xl bg-[#1c1d23] border border-zinc-700/90 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800 bg-[#18191e]">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${
                loading.error
                  ? 'bg-red-500/15 border-red-500/40 text-red-400'
                  : isDone
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                    : 'bg-blue-600/20 border-blue-500/40 text-blue-400'
              }`}
            >
              {loading.error ? (
                <AlertCircle className="w-4.5 h-4.5" />
              ) : isDone ? (
                <CheckCircle2 className="w-4.5 h-4.5" />
              ) : (
                <Loader2 className="w-4.5 h-4.5 animate-spin" />
              )}
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-zinc-100 truncate">
                {loading.error ? t('loading.errorTitle') : loading.title}
              </h2>
              {loading.subtitle && (
                <p
                  className="text-[11px] text-zinc-400 font-mono truncate mt-0.5 flex items-center gap-1"
                  title={loading.subtitle}
                >
                  <FolderOpen className="w-3 h-3 shrink-0 text-zinc-500" />
                  <span className="truncate">{loading.subtitle}</span>
                </p>
              )}
            </div>
          </div>

          {loading.error && (
            <button
              type="button"
              onClick={dismiss}
              className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 cursor-pointer shrink-0"
              title={t('common.close')}
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {loading.error ? (
            <>
              <div className="rounded-lg bg-red-500/10 border border-red-500/30 p-3 text-xs text-red-200 leading-relaxed break-words">
                {loading.error}
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={dismiss}
                  className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-200 cursor-pointer"
                >
                  {t('common.close')}
                </button>
                {loading.retryAction && (
                  <button
                    type="button"
                    onClick={() => loading.retryAction?.()}
                    className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    {t('loading.retry')}
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              {/* Stage & percentage */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-zinc-200 font-medium truncate">
                    {loading.stage}
                  </span>
                  <div className="flex items-center gap-2 shrink-0 font-mono text-[11px]">
                    {elapsedSec >= 0.4 && (
                      <span className="text-zinc-500">
                        {t('loading.elapsed', { seconds: elapsedSec.toFixed(1) })}
                      </span>
                    )}
                    <span
                      data-testid="project-loading-percent"
                      className={
                        isDone
                          ? 'text-emerald-400 font-semibold'
                          : 'text-blue-300 font-semibold'
                      }
                    >
                      {pct}%
                    </span>
                  </div>
                </div>

                {/* Progress Bar */}
                <div className="w-full h-2.5 rounded-full bg-zinc-900 border border-zinc-800 overflow-hidden">
                  <div
                    role="progressbar"
                    aria-valuenow={pct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    style={{ width: `${pct}%` }}
                    className={`h-full rounded-full transition-all duration-200 ease-out ${
                      isDone
                        ? 'bg-gradient-to-r from-emerald-500 to-teal-400'
                        : 'bg-gradient-to-r from-blue-600 via-blue-500 to-indigo-400'
                    }`}
                  />
                </div>

                {loading.detail && (
                  <p className="text-[11px] text-zinc-400 truncate">
                    {loading.detail}
                  </p>
                )}
              </div>

              {/* Milestone steps */}
              <div className="grid grid-cols-4 gap-1.5 pt-1">
                {steps.map((step, idx) => {
                  const prevThreshold = idx === 0 ? 0 : steps[idx - 1].threshold;
                  const completed = pct >= step.threshold;
                  const active = !completed && pct >= prevThreshold;
                  return (
                    <div
                      key={step.key}
                      className={`rounded-md px-2 py-1.5 border text-center text-[10px] font-medium transition ${
                        completed
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                          : active
                            ? 'bg-blue-500/15 border-blue-500/40 text-blue-200'
                            : 'bg-zinc-900/60 border-zinc-800 text-zinc-500'
                      }`}
                    >
                      {step.label}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
