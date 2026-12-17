import React from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ExternalLink,
  Info,
  Loader2,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { useUpdateStore } from '../../store/useUpdateStore';
import { openContextMenuFromEvent } from '../../store/useContextMenuStore';

export const UpdateStatusBadge: React.FC = () => {
  const { t } = useI18n();
  const status = useUpdateStore((s) => s.status);
  const setModalOpen = useUpdateStore((s) => s.setModalOpen);
  const checkForUpdates = useUpdateStore((s) => s.checkForUpdates);
  const openReleasePage = useUpdateStore((s) => s.openReleasePage);

  if (!status) return null;

  const handleContextMenu = (e: React.MouseEvent) => {
    openContextMenuFromEvent(e, [
      {
        type: 'item',
        id: 'view-details',
        label: t('contextMenu.viewUpdateDetails'),
        icon: <Info className="w-3.5 h-3.5" />,
        onSelect: () => setModalOpen(true),
      },
      {
        type: 'item',
        id: 'check-updates',
        label: t('contextMenu.checkUpdatesNow'),
        icon: <RefreshCw className="w-3.5 h-3.5" />,
        onSelect: () => void checkForUpdates(),
      },
      { type: 'separator', id: 'sep-upd' },
      {
        type: 'item',
        id: 'open-releases',
        label: t('contextMenu.openReleasePage'),
        icon: <ExternalLink className="w-3.5 h-3.5" />,
        onSelect: () => void openReleasePage(),
      },
    ]);
  };

  if (status.phase === 'downloading') {
    const pct = status.progress?.percent ?? 0;
    return (
      <button
        type="button"
        onClick={() => setModalOpen(true)}
        onContextMenu={handleContextMenu}
        title={t('updater.badge.downloadingTooltip', {
          version: status.availableVersion ?? '',
          percent: pct,
        })}
        className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg border bg-blue-600/20 hover:bg-blue-600/30 border-blue-400/50 text-blue-200 text-xs font-medium transition cursor-pointer whitespace-nowrap"
      >
        <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-300" />
        <span>{t('updater.badge.downloading', { percent: pct })}</span>
      </button>
    );
  }

  if (status.phase === 'ready-to-install' && status.availableVersion) {
    return (
      <button
        type="button"
        onClick={() => setModalOpen(true)}
        onContextMenu={handleContextMenu}
        title={t('updater.badge.readyTooltip', {
          version: status.availableVersion,
        })}
        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border bg-emerald-600/25 hover:bg-emerald-600/35 border-emerald-400/60 text-emerald-200 text-xs font-semibold shadow-sm transition cursor-pointer whitespace-nowrap"
      >
        <Sparkles className="w-3.5 h-3.5 text-emerald-300" />
        <span>
          {t('updater.badge.ready', { version: status.availableVersion })}
        </span>
      </button>
    );
  }

  if (status.phase === 'shell-update-required' && status.availableVersion) {
    return (
      <button
        type="button"
        onClick={() => setModalOpen(true)}
        onContextMenu={handleContextMenu}
        title={t('updater.badge.shellTooltip', {
          version: status.availableVersion,
        })}
        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border bg-amber-600/25 hover:bg-amber-600/35 border-amber-400/60 text-amber-200 text-xs font-semibold transition cursor-pointer whitespace-nowrap"
      >
        <ArrowDownToLine className="w-3.5 h-3.5 text-amber-300" />
        <span>
          {t('updater.badge.shell', { version: status.availableVersion })}
        </span>
      </button>
    );
  }

  if (status.rollbackNotice) {
    return (
      <button
        type="button"
        onClick={() => setModalOpen(true)}
        onContextMenu={handleContextMenu}
        title={t('updater.badge.rollbackTooltip', {
          failedVersion: status.rollbackNotice.failedVersion,
          restoredVersion: status.rollbackNotice.restoredVersion,
        })}
        className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg border bg-amber-600/20 hover:bg-amber-600/30 border-amber-400/50 text-amber-200 text-xs font-medium transition cursor-pointer whitespace-nowrap"
      >
        <AlertTriangle className="w-3.5 h-3.5 text-amber-300" />
        <span>{t('updater.badge.rollback')}</span>
      </button>
    );
  }

  return null;
};
