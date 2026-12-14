import React, { useEffect, useState } from 'react';
import { AlertCircle, FolderCheck, FolderOpen, Loader2, X } from 'lucide-react';
import { useStudioStore } from '../../store/useStudioStore';
import { useI18n } from '../../i18n';
import { runOpenProjectFolderFlow } from '../../utils/projectOpenFlow';

export const WorkspaceRootModal: React.FC = () => {
  const { t } = useI18n();
  const open = useStudioStore((s) => s.workspaceModalOpen);
  const bridgeOnline = useStudioStore((s) => s.bridgeOnline);
  const workspaceConfigured = useStudioStore((s) => s.workspaceConfigured);
  const workspaceRootPath = useStudioStore((s) => s.workspaceRootPath);
  const setWorkspaceModalOpen = useStudioStore((s) => s.setWorkspaceModalOpen);
  const setWorkspaceRoot = useStudioStore((s) => s.setWorkspaceRoot);

  const [pathInput, setPathInput] = useState(workspaceRootPath ?? '');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isMandatory = bridgeOnline && !workspaceConfigured;

  useEffect(() => {
    if (open) {
      setPathInput(workspaceRootPath ?? '');
      setError(null);
    }
  }, [open, workspaceRootPath]);

  if (!open && !isMandatory) return null;

  const desktopBridge = (
    window as unknown as {
      uistudioDesktop?: {
        isDesktop?: boolean;
        pickFolder?: (
          defaultPath?: string,
          title?: string
        ) => Promise<string | null>;
      };
    }
  ).uistudioDesktop;

  const handleBrowse = async () => {
    if (!desktopBridge?.pickFolder) return;
    const picked = await desktopBridge.pickFolder(
      pathInput.trim() || undefined,
      t('modal.workspace.pickTitle')
    );
    if (picked) {
      setPathInput(picked);
      setError(null);
    }
  };

  const handleConfirm = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = pathInput.trim();
    if (!trimmed) {
      setError(t('modal.workspace.emptyError'));
      return;
    }
    setSubmitting(true);
    setError(null);
    const result = await setWorkspaceRoot(trimmed);
    setSubmitting(false);
    if (!result.ok) {
      setError(result.error);
    }
  };

  return (
    <div
      data-testid="workspace-root-modal"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={() => {
        if (!isMandatory) setWorkspaceModalOpen(false);
      }}
    >
      <div
        className="w-full max-w-lg rounded-xl bg-[#1c1d23] border border-zinc-700/90 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800 bg-[#18191e]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-600/20 border border-blue-500/40 flex items-center justify-center">
              <FolderOpen className="w-4 h-4 text-blue-400" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-zinc-100">
                  {t('modal.workspace.title')}
                </h2>
                {isMandatory && (
                  <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                    {t('common.required')}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-zinc-400">
                {t('modal.workspace.subtitle')}
              </p>
            </div>
          </div>

          {!isMandatory && (
            <button
              type="button"
              onClick={() => setWorkspaceModalOpen(false)}
              className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 cursor-pointer"
              title={t('common.close')}
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Body */}
        <form onSubmit={handleConfirm} className="p-5 space-y-4">
          <p className="text-xs text-zinc-300 leading-relaxed">
            {t('modal.workspace.body')}
          </p>

          <div className="space-y-1.5">
            <label
              htmlFor="workspace-root-path"
              className="block text-[11px] font-medium text-zinc-300"
            >
              {t('modal.workspace.pathLabel')}
            </label>
            <div className="flex items-center gap-2">
              <input
                id="workspace-root-path"
                data-testid="workspace-root-input"
                type="text"
                autoFocus
                value={pathInput}
                onChange={(e) => {
                  setPathInput(e.target.value);
                  if (error) setError(null);
                }}
                placeholder={t('modal.workspace.pathPlaceholder')}
                className="flex-1 bg-zinc-900 border border-zinc-700 focus:border-blue-500 focus:outline-none rounded-lg px-3 py-2 text-xs text-zinc-100 font-mono placeholder-zinc-500"
              />
              {desktopBridge?.pickFolder && (
                <button
                  type="button"
                  onClick={() => void handleBrowse()}
                  className="px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-medium text-zinc-200 flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-blue-400" />
                  {t('common.browse')}
                </button>
              )}
            </div>
          </div>

          {error && (
            <div
              data-testid="workspace-root-error"
              className="flex items-start gap-2 rounded-lg bg-red-500/10 border border-red-500/30 px-3 py-2 text-xs text-red-300"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
              <span>{error}</span>
            </div>
          )}

          <div className="pt-2 border-t border-zinc-800/80 space-y-2">
            <div className="text-[11px] text-zinc-400">
              {t('modal.workspace.orOpenProject')}
            </div>
            <button
              type="button"
              data-testid="workspace-open-any-folder-btn"
              onClick={() => {
                void runOpenProjectFolderFlow();
              }}
              className="w-full px-3 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 hover:border-blue-500/50 text-xs font-medium text-blue-300 flex items-center justify-center gap-2 cursor-pointer transition"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              {t('modal.workspace.openExistingProjectBtn')}
            </button>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-800/80">
            {!isMandatory && (
              <button
                type="button"
                onClick={() => setWorkspaceModalOpen(false)}
                className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-300 cursor-pointer"
              >
                {t('common.cancel')}
              </button>
            )}
            <button
              type="submit"
              data-testid="workspace-root-confirm"
              disabled={submitting || !pathInput.trim()}
              className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  {t('modal.workspace.applying')}
                </>
              ) : (
                <>
                  <FolderCheck className="w-3.5 h-3.5" />
                  {t('modal.workspace.confirm')}
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
