import { RectTransformData, Vec2 } from '@unity-ui-studio/schema';
import {
  applyMatrix,
  ComputedRect,
  computeSingleRectTransform,
  invertMatrix,
} from './rectTransform.js';

export interface AnchorPreset {
  id: string;
  label: string;
  description: string;
  anchorMin: Vec2;
  anchorMax: Vec2;
  defaultPivot: Vec2;
  row: 0 | 1 | 2 | 3; // 0=Top, 1=Middle, 2=Bottom, 3=StretchY
  col: 0 | 1 | 2 | 3; // 0=Left, 1=Center, 2=Right, 3=StretchX
}

/**
 * All 16 iconic Unity RectTransform Anchor Presets with Figma-friendly descriptions.
 */
export const UNITY_ANCHOR_PRESETS: AnchorPreset[] = [
  // Row 0: Top
  {
    id: 'top-left',
    label: 'Top Left',
    description: 'Pin to top-left corner',
    anchorMin: { x: 0, y: 1 },
    anchorMax: { x: 0, y: 1 },
    defaultPivot: { x: 0, y: 1 },
    row: 0,
    col: 0,
  },
  {
    id: 'top-center',
    label: 'Top Center',
    description: 'Pin to top center',
    anchorMin: { x: 0.5, y: 1 },
    anchorMax: { x: 0.5, y: 1 },
    defaultPivot: { x: 0.5, y: 1 },
    row: 0,
    col: 1,
  },
  {
    id: 'top-right',
    label: 'Top Right',
    description: 'Pin to top-right corner',
    anchorMin: { x: 1, y: 1 },
    anchorMax: { x: 1, y: 1 },
    defaultPivot: { x: 1, y: 1 },
    row: 0,
    col: 2,
  },
  {
    id: 'top-stretch',
    label: 'Top Stretch',
    description: 'Pin to top, stretch width',
    anchorMin: { x: 0, y: 1 },
    anchorMax: { x: 1, y: 1 },
    defaultPivot: { x: 0.5, y: 1 },
    row: 0,
    col: 3,
  },
  // Row 1: Middle
  {
    id: 'middle-left',
    label: 'Middle Left',
    description: 'Pin to middle left',
    anchorMin: { x: 0, y: 0.5 },
    anchorMax: { x: 0, y: 0.5 },
    defaultPivot: { x: 0, y: 0.5 },
    row: 1,
    col: 0,
  },
  {
    id: 'middle-center',
    label: 'Center',
    description: 'Pin to center',
    anchorMin: { x: 0.5, y: 0.5 },
    anchorMax: { x: 0.5, y: 0.5 },
    defaultPivot: { x: 0.5, y: 0.5 },
    row: 1,
    col: 1,
  },
  {
    id: 'middle-right',
    label: 'Middle Right',
    description: 'Pin to middle right',
    anchorMin: { x: 1, y: 0.5 },
    anchorMax: { x: 1, y: 0.5 },
    defaultPivot: { x: 1, y: 0.5 },
    row: 1,
    col: 2,
  },
  {
    id: 'middle-stretch',
    label: 'Middle Stretch',
    description: 'Center vertically, stretch width',
    anchorMin: { x: 0, y: 0.5 },
    anchorMax: { x: 1, y: 0.5 },
    defaultPivot: { x: 0.5, y: 0.5 },
    row: 1,
    col: 3,
  },
  // Row 2: Bottom
  {
    id: 'bottom-left',
    label: 'Bottom Left',
    description: 'Pin to bottom-left corner',
    anchorMin: { x: 0, y: 0 },
    anchorMax: { x: 0, y: 0 },
    defaultPivot: { x: 0, y: 0 },
    row: 2,
    col: 0,
  },
  {
    id: 'bottom-center',
    label: 'Bottom Center',
    description: 'Pin to bottom center',
    anchorMin: { x: 0.5, y: 0 },
    anchorMax: { x: 0.5, y: 0 },
    defaultPivot: { x: 0.5, y: 0 },
    row: 2,
    col: 1,
  },
  {
    id: 'bottom-right',
    label: 'Bottom Right',
    description: 'Pin to bottom-right corner',
    anchorMin: { x: 1, y: 0 },
    anchorMax: { x: 1, y: 0 },
    defaultPivot: { x: 1, y: 0 },
    row: 2,
    col: 2,
  },
  {
    id: 'bottom-stretch',
    label: 'Bottom Stretch',
    description: 'Pin to bottom, stretch width',
    anchorMin: { x: 0, y: 0 },
    anchorMax: { x: 1, y: 0 },
    defaultPivot: { x: 0.5, y: 0 },
    row: 2,
    col: 3,
  },
  // Row 3: Stretch Y
  {
    id: 'stretch-left',
    label: 'Left Stretch',
    description: 'Pin to left, stretch height',
    anchorMin: { x: 0, y: 0 },
    anchorMax: { x: 0, y: 1 },
    defaultPivot: { x: 0, y: 0.5 },
    row: 3,
    col: 0,
  },
  {
    id: 'stretch-center',
    label: 'Center Stretch',
    description: 'Center horizontally, stretch height',
    anchorMin: { x: 0.5, y: 0 },
    anchorMax: { x: 0.5, y: 1 },
    defaultPivot: { x: 0.5, y: 0.5 },
    row: 3,
    col: 1,
  },
  {
    id: 'stretch-right',
    label: 'Right Stretch',
    description: 'Pin to right, stretch height',
    anchorMin: { x: 1, y: 0 },
    anchorMax: { x: 1, y: 1 },
    defaultPivot: { x: 1, y: 0.5 },
    row: 3,
    col: 2,
  },
  {
    id: 'stretch-full',
    label: 'Stretch Full',
    description: 'Fill 100% of parent',
    anchorMin: { x: 0, y: 0 },
    anchorMax: { x: 1, y: 1 },
    defaultPivot: { x: 0.5, y: 0.5 },
    row: 3,
    col: 3,
  },
];

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/**
 * Changes anchorMin / anchorMax while keeping the node's visual rectangle in the
 * exact same position & size within its parent (zero visual jump!).
 */
export function reanchorPreservingVisualRect(
  rt: RectTransformData,
  newAnchorMin: Vec2,
  newAnchorMax: Vec2,
  parentWidth: number,
  parentHeight: number
): RectTransformData {
  const before = computeSingleRectTransform('tmp', rt, parentWidth, parentHeight);

  const newAnchorLeft = newAnchorMin.x * parentWidth;
  const newAnchorRight = newAnchorMax.x * parentWidth;
  const newAnchorBottom = newAnchorMin.y * parentHeight;
  const newAnchorTop = newAnchorMax.y * parentHeight;

  const newSizeDeltaX = before.width - (newAnchorRight - newAnchorLeft);
  const newSizeDeltaY = before.height - (newAnchorTop - newAnchorBottom);

  const newAnchorRefX =
    newAnchorLeft + (newAnchorRight - newAnchorLeft) * rt.pivot.x;
  const newAnchorRefY =
    newAnchorBottom + (newAnchorTop - newAnchorBottom) * rt.pivot.y;

  const newAnchoredPosX = before.pivotInParent.x - newAnchorRefX;
  const newAnchoredPosY = before.pivotInParent.y - newAnchorRefY;

  return {
    ...rt,
    anchorMin: { x: round4(newAnchorMin.x), y: round4(newAnchorMin.y) },
    anchorMax: { x: round4(newAnchorMax.x), y: round4(newAnchorMax.y) },
    anchoredPosition: { x: round4(newAnchoredPosX), y: round4(newAnchoredPosY) },
    sizeDelta: { x: round4(newSizeDeltaX), y: round4(newSizeDeltaY) },
  };
}

/**
 * Changes pivot while keeping the node's visual rectangle in the exact same position!
 */
export function repivotPreservingVisualRect(
  rt: RectTransformData,
  newPivot: Vec2,
  parentWidth: number,
  parentHeight: number
): RectTransformData {
  const before = computeSingleRectTransform('tmp', rt, parentWidth, parentHeight);

  const newPivotInParentX = before.left + before.width * newPivot.x;
  const newPivotInParentY = before.bottom + before.height * newPivot.y;

  const newAnchorRefX =
    before.anchorLeft + (before.anchorRight - before.anchorLeft) * newPivot.x;
  const newAnchorRefY =
    before.anchorBottom + (before.anchorTop - before.anchorBottom) * newPivot.y;

  return {
    ...rt,
    pivot: { x: round4(newPivot.x), y: round4(newPivot.y) },
    anchoredPosition: {
      x: round4(newPivotInParentX - newAnchorRefX),
      y: round4(newPivotInParentY - newAnchorRefY),
    },
  };
}

/**
 * Applies a Unity Anchor Preset with optional Shift (also set pivot) and Alt (also snap position/stretch).
 */
export function applyAnchorPreset(
  rt: RectTransformData,
  preset: AnchorPreset,
  parentWidth: number,
  parentHeight: number,
  options: { alsoSetPivot?: boolean; alsoSetPosition?: boolean } = {}
): RectTransformData {
  let next = rt;
  if (options.alsoSetPivot) {
    next = repivotPreservingVisualRect(
      next,
      preset.defaultPivot,
      parentWidth,
      parentHeight
    );
  }
  if (options.alsoSetPosition) {
    const stretchedX = Math.abs(preset.anchorMax.x - preset.anchorMin.x) > 1e-5;
    const stretchedY = Math.abs(preset.anchorMax.y - preset.anchorMin.y) > 1e-5;
    const before = computeSingleRectTransform('tmp', next, parentWidth, parentHeight);
    return {
      ...next,
      anchorMin: { ...preset.anchorMin },
      anchorMax: { ...preset.anchorMax },
      anchoredPosition: { x: 0, y: 0 },
      sizeDelta: {
        x: stretchedX ? 0 : round4(before.width),
        y: stretchedY ? 0 : round4(before.height),
      },
    };
  }

  return reanchorPreservingVisualRect(
    next,
    preset.anchorMin,
    preset.anchorMax,
    parentWidth,
    parentHeight
  );
}

/**
 * Reparents a node into a new parent while preserving its visual position in Canvas space.
 */
export function reparentPreservingVisualRect(
  rt: RectTransformData,
  currentComputed: ComputedRect,
  newParentComputed: ComputedRect
): RectTransformData {
  const invNewParent = invertMatrix(newParentComputed.localToCanvas);
  const pivotInNewParent = applyMatrix(invNewParent, currentComputed.canvasPivot);

  const anchorLeft = rt.anchorMin.x * newParentComputed.width;
  const anchorRight = rt.anchorMax.x * newParentComputed.width;
  const anchorBottom = rt.anchorMin.y * newParentComputed.height;
  const anchorTop = rt.anchorMax.y * newParentComputed.height;

  const anchorRefX = anchorLeft + (anchorRight - anchorLeft) * rt.pivot.x;
  const anchorRefY = anchorBottom + (anchorTop - anchorBottom) * rt.pivot.y;

  const newSizeDeltaX = currentComputed.width - (anchorRight - anchorLeft);
  const newSizeDeltaY = currentComputed.height - (anchorTop - anchorBottom);

  return {
    ...rt,
    anchoredPosition: {
      x: round4(pivotInNewParent.x - anchorRefX),
      y: round4(pivotInNewParent.y - anchorRefY),
    },
    sizeDelta: {
      x: round4(newSizeDeltaX),
      y: round4(newSizeDeltaY),
    },
  };
}

export type ResizeHandle =
  | 'nw'
  | 'n'
  | 'ne'
  | 'e'
  | 'se'
  | 's'
  | 'sw'
  | 'w';

/**
 * Resizes a RectTransform from any of the 8 handles in parent-local Canvas Y-up delta,
 * updating BOTH sizeDelta and anchoredPosition so the opposite edge stays anchored visually!
 */
export function resizeRectFromHandle(
  rt: RectTransformData,
  handle: ResizeHandle,
  deltaParentX: number,
  deltaParentY: number,
  parentWidth: number,
  parentHeight: number,
  minSize = 4
): RectTransformData {
  const before = computeSingleRectTransform('tmp', rt, parentWidth, parentHeight);
  let left = before.left;
  let right = before.right;
  let bottom = before.bottom;
  let top = before.top;

  if (handle.includes('w')) {
    left = Math.min(right - minSize, left + deltaParentX);
  }
  if (handle.includes('e')) {
    right = Math.max(left + minSize, right + deltaParentX);
  }
  if (handle.includes('s')) {
    bottom = Math.min(top - minSize, bottom + deltaParentY);
  }
  if (handle.includes('n')) {
    top = Math.max(bottom + minSize, top + deltaParentY);
  }

  const newWidth = right - left;
  const newHeight = top - bottom;

  const newPivotX = left + newWidth * rt.pivot.x;
  const newPivotY = bottom + newHeight * rt.pivot.y;

  const anchorRefX =
    before.anchorLeft + (before.anchorRight - before.anchorLeft) * rt.pivot.x;
  const anchorRefY =
    before.anchorBottom + (before.anchorTop - before.anchorBottom) * rt.pivot.y;

  return {
    ...rt,
    anchoredPosition: {
      x: round4(newPivotX - anchorRefX),
      y: round4(newPivotY - anchorRefY),
    },
    sizeDelta: {
      x: round4(newWidth - (before.anchorRight - before.anchorLeft)),
      y: round4(newHeight - (before.anchorTop - before.anchorBottom)),
    },
  };
}

export function findMatchingAnchorPreset(rt: RectTransformData): AnchorPreset | null {
  const eps = 1e-4;
  return (
    UNITY_ANCHOR_PRESETS.find(
      (p) =>
        Math.abs(p.anchorMin.x - rt.anchorMin.x) < eps &&
        Math.abs(p.anchorMin.y - rt.anchorMin.y) < eps &&
        Math.abs(p.anchorMax.x - rt.anchorMax.x) < eps &&
        Math.abs(p.anchorMax.y - rt.anchorMax.y) < eps
    ) ?? null
  );
}
