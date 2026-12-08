import { create } from 'zustand';

export type DialogTone = 'default' | 'danger' | 'warning';

export interface PromptDialogOptions {
  title: string;
  message?: string;
  defaultValue?: string;
  placeholder?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  allowEmpty?: boolean;
}

export interface ConfirmDialogOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: DialogTone;
}

export type ActiveDialogRequest =
  | {
      kind: 'prompt';
      options: PromptDialogOptions;
      resolve: (value: string | null) => void;
    }
  | {
      kind: 'confirm';
      options: ConfirmDialogOptions;
      resolve: (confirmed: boolean) => void;
    };

interface DialogStoreState {
  activeDialog: ActiveDialogRequest | null;
  openPrompt: (options: PromptDialogOptions) => Promise<string | null>;
  openConfirm: (options: ConfirmDialogOptions) => Promise<boolean>;
  submitPrompt: (value: string) => void;
  submitConfirm: () => void;
  cancelDialog: () => void;
}

export const useDialogStore = create<DialogStoreState>((set, get) => ({
  activeDialog: null,

  openPrompt: (options) => {
    if (get().activeDialog) {
      return Promise.resolve(null);
    }
    return new Promise<string | null>((resolve) => {
      set({
        activeDialog: {
          kind: 'prompt',
          options,
          resolve,
        },
      });
    });
  },

  openConfirm: (options) => {
    if (get().activeDialog) {
      return Promise.resolve(false);
    }
    return new Promise<boolean>((resolve) => {
      set({
        activeDialog: {
          kind: 'confirm',
          options,
          resolve,
        },
      });
    });
  },

  submitPrompt: (value) => {
    const current = get().activeDialog;
    if (!current || current.kind !== 'prompt') return;
    const trimmed = value.trim();
    if (!current.options.allowEmpty && trimmed.length === 0) {
      return;
    }
    set({ activeDialog: null });
    current.resolve(current.options.allowEmpty ? value : trimmed);
  },

  submitConfirm: () => {
    const current = get().activeDialog;
    if (!current || current.kind !== 'confirm') return;
    set({ activeDialog: null });
    current.resolve(true);
  },

  cancelDialog: () => {
    const current = get().activeDialog;
    if (!current) return;
    set({ activeDialog: null });
    if (current.kind === 'prompt') {
      current.resolve(null);
    } else {
      current.resolve(false);
    }
  },
}));

export function openPromptDialog(
  options: PromptDialogOptions
): Promise<string | null> {
  return useDialogStore.getState().openPrompt(options);
}

export function openConfirmDialog(
  options: ConfirmDialogOptions
): Promise<boolean> {
  return useDialogStore.getState().openConfirm(options);
}
