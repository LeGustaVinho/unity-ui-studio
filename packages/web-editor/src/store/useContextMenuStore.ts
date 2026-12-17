import type React from 'react';
import { create } from 'zustand';
import {
  isNativeTextEditableTarget,
  pruneContextMenuEntries,
} from '../utils/contextMenuHelpers';

export interface ContextMenuItemEntry {
  type: 'item';
  id: string;
  label: string;
  icon?: React.ReactNode;
  shortcut?: string;
  badge?: string;
  checked?: boolean;
  disabled?: boolean;
  hidden?: boolean;
  danger?: boolean;
  onSelect: () => void;
}

export interface ContextMenuSubmenuEntry {
  type: 'submenu';
  id: string;
  label: string;
  icon?: React.ReactNode;
  badge?: string;
  disabled?: boolean;
  hidden?: boolean;
  items: ContextMenuEntry[];
}

export interface ContextMenuSeparatorEntry {
  type: 'separator';
  id?: string;
  hidden?: boolean;
}

export interface ContextMenuLabelEntry {
  type: 'label';
  id?: string;
  text: string;
  hidden?: boolean;
}

export type ContextMenuEntry =
  | ContextMenuItemEntry
  | ContextMenuSubmenuEntry
  | ContextMenuSeparatorEntry
  | ContextMenuLabelEntry;

export interface ContextMenuState {
  isOpen: boolean;
  x: number;
  y: number;
  items: ContextMenuEntry[];
  testId?: string;
  openMenu: (opts: {
    x: number;
    y: number;
    items: ContextMenuEntry[];
    testId?: string;
  }) => void;
  closeMenu: () => void;
}

export const useContextMenuStore = create<ContextMenuState>((set) => ({
  isOpen: false,
  x: 0,
  y: 0,
  items: [],
  testId: undefined,
  openMenu: ({ x, y, items, testId }) => {
    const pruned = pruneContextMenuEntries(items);
    if (pruned.length === 0) {
      set({ isOpen: false, items: [], testId: undefined });
      return;
    }
    set({
      isOpen: true,
      x,
      y,
      items: pruned,
      testId,
    });
  },
  closeMenu: () =>
    set((state) =>
      state.isOpen
        ? { isOpen: false, items: [], testId: undefined }
        : state
    ),
}));

/**
 * Convenience helper to open a context menu from any React onContextMenu handler.
 * Preserves the native OS/Electron text-editing menu when right-clicking editable
 * text inputs/textareas unless `allowOnTextInputs` is explicitly set.
 */
export function openContextMenuFromEvent(
  e: React.MouseEvent | MouseEvent,
  items: ContextMenuEntry[],
  options?: { testId?: string; allowOnTextInputs?: boolean }
): boolean {
  if (!options?.allowOnTextInputs && isNativeTextEditableTarget(e.target)) {
    return false;
  }
  const pruned = pruneContextMenuEntries(items);
  if (pruned.length === 0) return false;
  e.preventDefault();
  e.stopPropagation();
  useContextMenuStore.getState().openMenu({
    x: e.clientX,
    y: e.clientY,
    items: pruned,
    testId: options?.testId,
  });
  return true;
}

export function closeContextMenu(): void {
  useContextMenuStore.getState().closeMenu();
}
