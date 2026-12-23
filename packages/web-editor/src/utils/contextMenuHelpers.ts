import type { UINode } from '@unity-ui-studio/schema';
import type { ComputedRect } from '@unity-ui-studio/layout-engine';

export interface PrunableMenuEntry {
  type: 'item' | 'submenu' | 'separator' | 'label';
  hidden?: boolean;
  items?: PrunableMenuEntry[];
}

/**
 * Recursively removes hidden items, empty submenus, leading/trailing separators,
 * consecutive duplicate separators, and orphan section labels followed
 * immediately by a separator or end-of-menu.
 */
export function pruneContextMenuEntries<T extends PrunableMenuEntry>(
  entries: readonly T[]
): T[] {
  const cleaned: T[] = [];

  for (const raw of entries) {
    if (raw.hidden) continue;
    if (raw.type === 'submenu') {
      const prunedChildren = pruneContextMenuEntries(raw.items ?? []);
      if (prunedChildren.length === 0) continue;
      cleaned.push({ ...raw, items: prunedChildren });
      continue;
    }

    if (raw.type === 'separator') {
      if (cleaned.length === 0) continue;
      const prev = cleaned[cleaned.length - 1];
      if (prev.type === 'separator' || prev.type === 'label') continue;
      cleaned.push(raw);
      continue;
    }

    if (raw.type === 'label') {
      if (cleaned.length > 0 && cleaned[cleaned.length - 1].type === 'label') {
        cleaned[cleaned.length - 1] = raw;
        continue;
      }
      cleaned.push(raw);
      continue;
    }

    cleaned.push(raw);
  }

  while (
    cleaned.length > 0 &&
    (cleaned[cleaned.length - 1].type === 'separator' ||
      cleaned[cleaned.length - 1].type === 'label')
  ) {
    cleaned.pop();
  }

  return cleaned;
}

export interface MenuViewport {
  width: number;
  height: number;
}

export interface MenuSize {
  width: number;
  height: number;
}

export interface MenuAnchorRect {
  x: number;
  y: number;
  width?: number;
  height?: number;
}

export interface ComputedMenuPosition {
  left: number;
  top: number;
  maxHeight: number;
  flippedX: boolean;
  flippedY: boolean;
}

const VIEWPORT_MARGIN = 8;

/**
 * Computes a viewport-clamped fixed position for either a root context menu
 * (anchored at pointer x,y) or a nested submenu (anchored to a parent item rect).
 * Automatically flips left/up when overflowing the viewport.
 */
export function computeClampedMenuPosition(
  anchor: MenuAnchorRect,
  menuSize: MenuSize,
  viewport: MenuViewport,
  isSubmenu = false
): ComputedMenuPosition {
  const vw = Math.max(100, viewport.width);
  const vh = Math.max(100, viewport.height);
  const maxHeight = Math.max(120, vh - VIEWPORT_MARGIN * 2);
  const effectiveHeight = Math.min(menuSize.height, maxHeight);
  const effectiveWidth = Math.min(menuSize.width, vw - VIEWPORT_MARGIN * 2);

  let left: number;
  let top: number;
  let flippedX = false;
  let flippedY = false;

  if (isSubmenu) {
    const anchorW = anchor.width ?? 0;
    const rightX = anchor.x + anchorW - 2;
    const leftX = anchor.x - effectiveWidth + 2;
    if (rightX + effectiveWidth <= vw - VIEWPORT_MARGIN) {
      left = rightX;
    } else if (leftX >= VIEWPORT_MARGIN) {
      left = leftX;
      flippedX = true;
    } else {
      left = Math.max(VIEWPORT_MARGIN, vw - effectiveWidth - VIEWPORT_MARGIN);
      flippedX = true;
    }

    if (anchor.y + effectiveHeight <= vh - VIEWPORT_MARGIN) {
      top = anchor.y;
    } else {
      top = Math.max(VIEWPORT_MARGIN, vh - effectiveHeight - VIEWPORT_MARGIN);
      flippedY = true;
    }
  } else {
    if (anchor.x + effectiveWidth <= vw - VIEWPORT_MARGIN) {
      left = anchor.x;
    } else if (anchor.x - effectiveWidth >= VIEWPORT_MARGIN) {
      left = anchor.x - effectiveWidth;
      flippedX = true;
    } else {
      left = Math.max(VIEWPORT_MARGIN, vw - effectiveWidth - VIEWPORT_MARGIN);
      flippedX = true;
    }

    if (anchor.y + effectiveHeight <= vh - VIEWPORT_MARGIN) {
      top = anchor.y;
    } else if (anchor.y - effectiveHeight >= VIEWPORT_MARGIN) {
      top = anchor.y - effectiveHeight;
      flippedY = true;
    } else {
      top = Math.max(VIEWPORT_MARGIN, vh - effectiveHeight - VIEWPORT_MARGIN);
      flippedY = true;
    }
  }

  return {
    left: Math.round(
      Math.max(VIEWPORT_MARGIN, Math.min(left, vw - effectiveWidth - VIEWPORT_MARGIN))
    ),
    top: Math.round(
      Math.max(VIEWPORT_MARGIN, Math.min(top, vh - effectiveHeight - VIEWPORT_MARGIN))
    ),
    maxHeight: Math.round(maxHeight),
    flippedX,
    flippedY,
  };
}

const NON_TEXT_INPUT_TYPES = new Set([
  'checkbox',
  'radio',
  'button',
  'submit',
  'reset',
  'range',
  'color',
  'file',
]);

export interface MinimalEventTarget {
  tagName?: string;
  type?: string;
  isContentEditable?: boolean;
  closest?: (selector: string) => unknown;
}

/**
 * Returns true if the right-click target is an editable text field where the
 * browser / Electron native text-editing context menu (Cut/Copy/Paste) should
 * be preserved instead of opening a custom Studio context menu.
 */
export function isNativeTextEditableTarget(
  target: EventTarget | MinimalEventTarget | null | undefined
): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as MinimalEventTarget;
  const tag = (el.tagName ?? '').toUpperCase();
  if (tag === 'TEXTAREA') return true;
  if (tag === 'INPUT') {
    const inputType = (el.type ?? 'text').toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(inputType);
  }
  if (el.isContentEditable) return true;
  if (typeof el.closest === 'function') {
    if (el.closest('[contenteditable="true"]')) return true;
  }
  return false;
}

export interface CanvasHitTestParams {
  canvasCssX: number;
  canvasCssY: number;
  rootNodeId: string | null;
  nodes: Record<string, UINode>;
  layout: Record<string, ComputedRect>;
  canvasHeight: number;
  editorHiddenNodeIds?: ReadonlySet<string>;
  skipRoot?: boolean;
  /** When true, skips locked nodes and their subtrees so canvas picking passes through them. */
  skipLocked?: boolean;
}

/**
 * Returns all visible, active UINode IDs whose rendered bounding box contains
 * the given CSS top-left canvas point, ordered top-most (front) to bottom-most (back)
 * in exact Unity uGUI paint order. Used to populate the Figma-style "Select Layer" submenu.
 */
export function hitTestNodesAtCanvasPoint({
  canvasCssX,
  canvasCssY,
  rootNodeId,
  nodes,
  layout,
  canvasHeight,
  editorHiddenNodeIds,
  skipRoot = false,
  skipLocked = false,
}: CanvasHitTestParams): string[] {
  if (!rootNodeId) return [];
  const hits: string[] = [];

  const visit = (nodeId: string, isRoot: boolean) => {
    const node = nodes[nodeId];
    if (!node || !node.active) return;
    if (editorHiddenNodeIds?.has(nodeId)) return;
    if (skipLocked && node.locked) return;

    // Visit children in reverse paint order first (last sibling is painted on top)
    for (let i = node.childrenIds.length - 1; i >= 0; i--) {
      visit(node.childrenIds[i], false);
    }

    if (isRoot && skipRoot) return;
    const rect = layout[nodeId];
    if (!rect) return;
    const b = rect.canvasBounds;
    const left = b.minX;
    const right = b.maxX;
    const top = canvasHeight - b.maxY;
    const bottom = canvasHeight - b.minY;

    if (
      canvasCssX >= left &&
      canvasCssX <= right &&
      canvasCssY >= top &&
      canvasCssY <= bottom
    ) {
      hits.push(nodeId);
    }
  };

  visit(rootNodeId, true);
  return hits;
}

/**
 * Formats platform-neutral shortcut descriptors like "Mod+D", "Shift+1", "Del"
 * for display on macOS (⌘/⇧/⌫) vs Windows/Linux (Ctrl/Shift/Del).
 */
export function formatShortcutForPlatform(
  shortcut: string | undefined,
  isMac: boolean
): string | undefined {
  if (!shortcut) return undefined;
  if (isMac) {
    return shortcut
      .replace(/\bMod\+/g, '⌘')
      .replace(/\bShift\+/g, '⇧')
      .replace(/\bAlt\+/g, '⌥')
      .replace(/\bDel\b/g, '⌫');
  }
  return shortcut.replace(/\bMod\+/g, 'Ctrl+');
}
