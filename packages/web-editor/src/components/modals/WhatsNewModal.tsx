import React, { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Sparkles, X } from 'lucide-react';
import { bridgeApi, type WhatsNewNotice } from '../../services/bridgeApi';
import { useI18n } from '../../i18n';
import { useUpdateStore } from '../../store/useUpdateStore';

export interface WhatsNewModalProps {
  manualTriggerCount: number;
}

export const WhatsNewModal: React.FC<WhatsNewModalProps> = ({
  manualTriggerCount,
}) => {
  const { t } = useI18n();
  const openReleasePage = useUpdateStore((s) => s.openReleasePage);

  const [notice, setNotice] = useState<WhatsNewNotice | null>(null);
  const [openedManually, setOpenedManually] = useState(false);

  // Automatic one-time check on app startup (after upgrade)
  useEffect(() => {
    let cancelled = false;
    void bridgeApi
      .getWhatsNew(false)
      .then((res) => {
        if (!cancelled && res.notice) {
          setOpenedManually(false);
          setNotice(res.notice);
        }
      })
      .catch(() => {
        // Non-fatal if bridge is offline
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Manual trigger from Desktop Help -> What's New menu
  useEffect(() => {
    if (manualTriggerCount <= 0) return;
    let cancelled = false;
    void bridgeApi
      .getWhatsNew(true)
      .then((res) => {
        if (!cancelled && res.notice) {
          setOpenedManually(true);
          setNotice(res.notice);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [manualTriggerCount]);

  const handleClose = useCallback(() => {
    setNotice(null);
    void bridgeApi.dismissWhatsNew().catch(() => undefined);
  }, []);

  if (!notice) return null;

  const isUpgraded = Boolean(notice.previousVersion) && !openedManually;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          handleClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        data-testid="whats-new-modal"
        className="w-full max-w-lg rounded-xl bg-zinc-900 border border-zinc-700/80 shadow-2xl overflow-hidden text-zinc-100"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-zinc-800 bg-zinc-900/95">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center shrink-0">
              <Sparkles className="w-4.5 h-4.5 text-emerald-300" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">
                {isUpgraded
                  ? t('whatsNew.modal.title', { version: notice.currentVersion })
                  : t('whatsNew.modal.titleManual', {
                      version: notice.currentVersion,
                    })}
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                {notice.previousVersion
                  ? t('whatsNew.modal.subtitleUpgraded', {
                      previous: notice.previousVersion,
                      current: notice.currentVersion,
                    })
                  : t('whatsNew.modal.subtitleCurrent', {
                      current: notice.currentVersion,
                    })}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="p-1 rounded-md text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-3 text-xs">
          <div className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wide">
            {t('whatsNew.modal.changelogTitle')}
          </div>
          {notice.releaseNotes ? (
            <pre className="max-h-64 overflow-y-auto whitespace-pre-wrap font-sans text-xs text-zinc-200 rounded-lg bg-zinc-950/75 border border-zinc-800 p-3.5 leading-relaxed">
              {notice.releaseNotes}
            </pre>
          ) : (
            <div className="rounded-lg bg-zinc-950/60 border border-zinc-800 p-3.5 text-zinc-400 leading-relaxed">
              {t('whatsNew.modal.noNotes')}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 px-5 py-3.5 border-t border-zinc-800 bg-zinc-900/95">
          {notice.releaseUrl ? (
            window.uistudioDesktop?.isDesktop ? (
              <button
                type="button"
                onClick={() => void openReleasePage(notice.releaseUrl ?? undefined)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-zinc-300 hover:text-white hover:bg-zinc-800 border border-zinc-700/80 transition cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>{t('whatsNew.modal.viewOnGithub')}</span>
              </button>
            ) : (
              <a
                href={notice.releaseUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-zinc-300 hover:text-white hover:bg-zinc-800 border border-zinc-700/80 transition"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>{t('whatsNew.modal.viewOnGithub')}</span>
              </a>
            )
          ) : (
            <span />
          )}

          <button
            type="button"
            data-testid="whats-new-got-it-btn"
            onClick={handleClose}
            className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow transition cursor-pointer"
          >
            {t('whatsNew.modal.gotIt')}
          </button>
        </div>
      </div>
    </div>
  );
};
