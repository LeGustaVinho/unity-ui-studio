import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, HelpCircle, Pencil, X } from 'lucide-react';
import { useDialogStore } from '../../store/useDialogStore';
import { useI18n } from '../../i18n';

export const StudioDialogModal: React.FC = () => {
  const { t } = useI18n();
  const activeDialog = useDialogStore((s) => s.activeDialog);
  const submitPrompt = useDialogStore((s) => s.submitPrompt);
  const submitConfirm = useDialogStore((s) => s.submitConfirm);
  const cancelDialog = useDialogStore((s) => s.cancelDialog);

  const [inputValue, setInputValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!activeDialog) return;

    if (activeDialog.kind === 'prompt') {
      setInputValue(activeDialog.options.defaultValue ?? '');
      // Focus and select text on next frame so the user can type immediately
      const raf = requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
      return () => cancelAnimationFrame(raf);
    }

    const raf = requestAnimationFrame(() => {
      if (activeDialog.options.tone === 'danger') {
        cancelButtonRef.current?.focus();
      } else {
        confirmButtonRef.current?.focus();
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [activeDialog]);

  useEffect(() => {
    if (!activeDialog) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cancelDialog();
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [activeDialog, cancelDialog]);

  if (!activeDialog) return null;

  if (activeDialog.kind === 'prompt') {
    const {
      title,
      message,
      placeholder,
      confirmLabel,
      cancelLabel,
      allowEmpty = false,
    } = activeDialog.options;
    const canSubmit = allowEmpty || inputValue.trim().length > 0;

    return (
      <div
        data-testid="studio-prompt-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="studio-dialog-title"
        className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        onClick={cancelDialog}
      >
        <div
          className="w-full max-w-md rounded-xl bg-[#1c1d23] border border-zinc-700/90 shadow-2xl overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between px-4 py-3.5 border-b border-zinc-800 bg-[#18191e]">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-blue-600/20 border border-blue-500/40 flex items-center justify-center shrink-0">
                <Pencil className="w-3.5 h-3.5 text-blue-400" />
              </div>
              <h2
                id="studio-dialog-title"
                className="text-sm font-semibold text-zinc-100 truncate"
              >
                {title}
              </h2>
            </div>
            <button
              type="button"
              onClick={cancelDialog}
              className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 cursor-pointer"
              title={t('common.close')}
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (canSubmit) submitPrompt(inputValue);
            }}
            className="p-4 space-y-4"
          >
            <div className="space-y-1.5">
              {message && (
                <label
                  htmlFor="studio-prompt-input"
                  className="block text-xs text-zinc-300 leading-relaxed whitespace-pre-line"
                >
                  {message}
                </label>
              )}
              <input
                ref={inputRef}
                id="studio-prompt-input"
                data-testid="studio-prompt-input"
                type="text"
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                placeholder={placeholder}
                className="w-full bg-zinc-900 border border-zinc-700 focus:border-blue-500 focus:outline-none rounded-lg px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-800/80">
              <button
                type="button"
                data-testid="studio-dialog-cancel"
                onClick={cancelDialog}
                className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-300 cursor-pointer"
              >
                {cancelLabel ?? t('common.cancel')}
              </button>
              <button
                type="submit"
                data-testid="studio-dialog-confirm"
                disabled={!canSubmit}
                className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed text-xs font-semibold text-white cursor-pointer"
              >
                {confirmLabel ?? t('common.confirm')}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  const {
    title,
    message,
    confirmLabel,
    cancelLabel,
    tone = 'default',
  } = activeDialog.options;

  const isDanger = tone === 'danger';
  const isWarning = tone === 'warning';

  return (
    <div
      data-testid="studio-confirm-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="studio-dialog-title"
      className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={cancelDialog}
    >
      <div
        className="w-full max-w-md rounded-xl bg-[#1c1d23] border border-zinc-700/90 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-zinc-800 bg-[#18191e]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 ${
                isDanger
                  ? 'bg-red-600/20 border-red-500/40'
                  : isWarning
                    ? 'bg-amber-500/20 border-amber-500/40'
                    : 'bg-blue-600/20 border-blue-500/40'
              }`}
            >
              {isDanger || isWarning ? (
                <AlertTriangle
                  className={`w-3.5 h-3.5 ${
                    isDanger ? 'text-red-400' : 'text-amber-400'
                  }`}
                />
              ) : (
                <HelpCircle className="w-3.5 h-3.5 text-blue-400" />
              )}
            </div>
            <h2
              id="studio-dialog-title"
              className="text-sm font-semibold text-zinc-100 truncate"
            >
              {title}
            </h2>
          </div>
          <button
            type="button"
            onClick={cancelDialog}
            className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 cursor-pointer"
            title={t('common.close')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <p className="text-xs text-zinc-300 leading-relaxed whitespace-pre-line">
            {message}
          </p>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-800/80">
            <button
              ref={cancelButtonRef}
              type="button"
              data-testid="studio-dialog-cancel"
              onClick={cancelDialog}
              className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-300 cursor-pointer focus:outline-none focus:ring-2 focus:ring-zinc-500"
            >
              {cancelLabel ?? t('common.cancel')}
            </button>
            <button
              ref={confirmButtonRef}
              type="button"
              data-testid="studio-dialog-confirm"
              onClick={submitConfirm}
              className={`px-4 py-1.5 rounded-lg text-xs font-semibold text-white cursor-pointer focus:outline-none focus:ring-2 ${
                isDanger
                  ? 'bg-red-600 hover:bg-red-500 focus:ring-red-400'
                  : isWarning
                    ? 'bg-amber-600 hover:bg-amber-500 focus:ring-amber-400'
                    : 'bg-blue-600 hover:bg-blue-500 focus:ring-blue-400'
              }`}
            >
              {confirmLabel ?? t('common.confirm')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
