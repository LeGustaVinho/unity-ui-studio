import React, { useEffect, useState } from 'react';
import { AlertCircle, FolderCheck, FolderOpen, Loader2, X } from 'lucide-react';
import { useStudioStore } from '../../store/useStudioStore';

export const WorkspaceRootModal: React.FC = () => {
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
      'Select Features Root Folder'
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
      setError('Please declare a root folder path before continuing.');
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
                  Features Root Folder
                </h2>
                {isMandatory && (
                  <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                    Required
                  </span>
                )}
              </div>
              <p className="text-[11px] text-zinc-400">
                Choose where all Features, Screens, Popups, Templates and caches are saved
              </p>
            </div>
          </div>

          {!isMandatory && (
            <button
              type="button"
              onClick={() => setWorkspaceModalOpen(false)}
              className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 cursor-pointer"
              title="Close"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Body */}
        <form onSubmit={handleConfirm} className="p-5 space-y-4">
          <p className="text-xs text-zinc-300 leading-relaxed">
            Unity UI Studio does not save feature data inside its installation directory.
            Declare an absolute folder path on your machine where all your features and
            projects will be stored. If the folder does not exist yet, it will be created
            automatically.
          </p>

          <div className="space-y-1.5">
            <label
              htmlFor="workspace-root-path"
              className="block text-[11px] font-medium text-zinc-300"
            >
              Root Folder Path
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
                placeholder="e.g. D:\Projects\MyGame-UI-Studio"
                className="flex-1 bg-zinc-900 border border-zinc-700 focus:border-blue-500 focus:outline-none rounded-lg px-3 py-2 text-xs text-zinc-100 font-mono placeholder-zinc-500"
              />
              {desktopBridge?.pickFolder && (
                <button
                  type="button"
                  onClick={() => void handleBrowse()}
                  className="px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-medium text-zinc-200 flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-blue-400" />
                  Browse...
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

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-800/80">
            {!isMandatory && (
              <button
                type="button"
                onClick={() => setWorkspaceModalOpen(false)}
                className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-300 cursor-pointer"
              >
                Cancel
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
                  Applying...
                </>
              ) : (
                <>
                  <FolderCheck className="w-3.5 h-3.5" />
                  Use This Folder
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
