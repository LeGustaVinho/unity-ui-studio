import { create } from 'zustand';
import type { DesktopUpdateSnapshot } from '../types/desktop';
import { useStudioStore } from './useStudioStore';

interface UpdateStoreState {
  status: DesktopUpdateSnapshot | null;
  modalOpen: boolean;
  installing: boolean;
  setStatus: (status: DesktopUpdateSnapshot | null) => void;
  setModalOpen: (open: boolean) => void;
  initDesktopListener: () => () => void;
  checkForUpdates: () => Promise<void>;
  installAndRestart: () => Promise<void>;
  openReleasePage: (url?: string) => Promise<void>;
  dismissRollbackNotice: () => Promise<void>;
}

export const useUpdateStore = create<UpdateStoreState>((set, get) => ({
  status: null,
  modalOpen: false,
  installing: false,

  setStatus: (status) => set({ status }),
  setModalOpen: (modalOpen) => set({ modalOpen }),

  initDesktopListener: () => {
    const bridge =
      typeof window !== 'undefined' ? window.uistudioDesktop : undefined;
    if (!bridge?.isDesktop) {
      return () => undefined;
    }

    let cancelled = false;
    if (bridge.getUpdateState) {
      void bridge
        .getUpdateState()
        .then((snap) => {
          if (!cancelled && snap) {
            set({ status: snap });
          }
        })
        .catch(() => undefined);
    }

    const unsubscribe = bridge.onUpdateStatus
      ? bridge.onUpdateStatus((snap) => {
          if (!cancelled) {
            set({ status: snap });
          }
        })
      : () => undefined;

    return () => {
      cancelled = true;
      unsubscribe();
    };
  },

  checkForUpdates: async () => {
    const bridge =
      typeof window !== 'undefined' ? window.uistudioDesktop : undefined;
    if (!bridge?.checkForUpdates) return;
    try {
      const snap = await bridge.checkForUpdates();
      if (snap) set({ status: snap });
    } catch {
      // Errors are surfaced through snapshot state
    }
  },

  installAndRestart: async () => {
    const bridge =
      typeof window !== 'undefined' ? window.uistudioDesktop : undefined;
    if (!bridge?.installAndRestart || get().installing) return;
    set({ installing: true });
    try {
      // Always flush pending project autosaves before restarting the desktop process
      await useStudioStore.getState().saveNow();
      await bridge.installAndRestart();
    } catch {
      set({ installing: false });
    }
  },

  openReleasePage: async (url?: string) => {
    const bridge =
      typeof window !== 'undefined' ? window.uistudioDesktop : undefined;
    if (!bridge?.openReleasePage) return;
    await bridge.openReleasePage(url);
  },

  dismissRollbackNotice: async () => {
    const bridge =
      typeof window !== 'undefined' ? window.uistudioDesktop : undefined;
    if (!bridge?.dismissRollbackNotice) return;
    try {
      const snap = await bridge.dismissRollbackNotice();
      if (snap) set({ status: snap });
    } catch {
      // ignore
    }
  },
}));
