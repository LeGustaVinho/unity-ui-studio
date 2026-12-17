import React from 'react';
import { Copy, ExternalLink, FolderOpen, Layers, X } from 'lucide-react';
import { useI18n } from '../../i18n';
import { useStudioStore } from '../../store/useStudioStore';
import { useFolderPickerStore } from '../../utils/projectOpenFlow';
import { copyTextToClipboard } from '../../utils/clipboard';
import { openContextMenuFromEvent } from '../../store/useContextMenuStore';

export const FolderProjectsPickerModal: React.FC = () => {
  const { t } = useI18n();
  const dirPath = useFolderPickerStore((s) => s.dirPath);
  const projects = useFolderPickerStore((s) => s.projects);
  const close = useFolderPickerStore((s) => s.close);
  const openProjectFromPath = useStudioStore((s) => s.openProjectFromPath);
  const setWorkspaceRoot = useStudioStore((s) => s.setWorkspaceRoot);
  const showToast = useStudioStore((s) => s.showToast);

  if (!dirPath || projects.length === 0) return null;

  return (
    <div
      data-testid="folder-projects-picker-modal"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={close}
    >
      <div
        className="w-full max-w-lg rounded-xl bg-[#1c1d23] border border-zinc-700/90 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800 bg-[#18191e]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-blue-600/20 border border-blue-500/40 flex items-center justify-center shrink-0">
              <FolderOpen className="w-4 h-4 text-blue-400" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-zinc-100">
                {t('openFolder.multiProjectTitle')}
              </h2>
              <p className="text-[11px] text-zinc-400 truncate" title={dirPath}>
                {t('openFolder.multiProjectSubtitle', { path: dirPath })}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={close}
            className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-2 max-h-80 overflow-y-auto">
          {projects.map((proj) => (
            <button
              key={proj.id}
              type="button"
              onClick={() => {
                const target = proj.projectDir;
                close();
                if (target) {
                  void openProjectFromPath(target);
                }
              }}
              onContextMenu={(e) => {
                const canReveal = Boolean(
                  proj.projectDir && window.uistudioDesktop?.revealPath
                );
                openContextMenuFromEvent(e, [
                  {
                    type: 'item',
                    id: 'open-folder-proj',
                    label: t('contextMenu.openProject'),
                    icon: <FolderOpen className="w-3.5 h-3.5" />,
                    disabled: !proj.projectDir,
                    onSelect: () => {
                      const target = proj.projectDir;
                      close();
                      if (target) void openProjectFromPath(target);
                    },
                  },
                  {
                    type: 'item',
                    id: 'reveal-folder-proj',
                    label: t('contextMenu.revealInOs'),
                    icon: <ExternalLink className="w-3.5 h-3.5" />,
                    hidden: !canReveal,
                    onSelect: () => {
                      if (proj.projectDir) {
                        void window.uistudioDesktop?.revealPath?.(
                          proj.projectDir
                        );
                      }
                    },
                  },
                  {
                    type: 'item',
                    id: 'copy-folder-proj',
                    label: t('contextMenu.copyPath'),
                    icon: <Copy className="w-3.5 h-3.5" />,
                    hidden: !proj.projectDir,
                    onSelect: () => {
                      if (!proj.projectDir) return;
                      void copyTextToClipboard(proj.projectDir);
                      showToast(t('contextMenu.toastCopied'));
                    },
                  },
                ]);
              }}
              className="w-full text-left px-3.5 py-2.5 rounded-lg bg-zinc-900/70 hover:bg-zinc-800 border border-zinc-800 hover:border-blue-500/50 transition flex items-center justify-between gap-3 cursor-pointer"
            >
              <div className="min-w-0">
                <div className="text-xs font-semibold text-zinc-100 truncate">
                  {proj.name}
                </div>
                {proj.projectDir && (
                  <div className="text-[10px] text-zinc-500 font-mono truncate mt-0.5">
                    {proj.projectDir}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-zinc-400 shrink-0">
                <Layers className="w-3.5 h-3.5 text-zinc-500" />
                <span>{t('topBar.screenCountShort', { count: proj.screenCount })}</span>
              </div>
            </button>
          ))}
        </div>

        <div className="flex items-center justify-between px-5 py-3 border-t border-zinc-800 bg-[#18191e]">
          <button
            type="button"
            onClick={() => {
              const targetRoot = dirPath;
              close();
              void setWorkspaceRoot(targetRoot);
            }}
            className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-medium text-blue-300 cursor-pointer"
          >
            {t('openFolder.openAsWorkspace')}
          </button>
          <button
            type="button"
            onClick={close}
            className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-300 cursor-pointer"
          >
            {t('common.cancel')}
          </button>
        </div>
      </div>
    </div>
  );
};
