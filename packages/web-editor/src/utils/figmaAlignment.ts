import type { RectTransformData, UINode, Vec2 } from '@unity-ui-studio/schema';
import {
  applyStretchOffsets,
  type ComputedRect,
  getStretchOffsets,
  isAxisStretched,
} from '@unity-ui-studio/layout-engine';
import {
  canvasDeltaToParentLocal,
  resolveTransformTargets,
} from './multiTransform';

export type FigmaAlignmentMode =
  | 'left'
  | 'centerH'
  | 'right'
  | 'top'
  | 'centerV'
  | 'bottom';

export type AlignmentReferenceMode =
  | 'auto'
  | 'selection'
  | 'keyObject'
  | 'parent'
  | 'canvas';

export type FigmaDistributionAxis =
  | 'horizontal'
  | 'vertical'
  | 'horizontalCenters'
  | 'verticalCenters'
  | 'spaceBetweenH'
  | 'spaceBetweenV'
  | 'spaceEvenlyH'
  | 'spaceEvenlyV';

export type MatchSizeStrategy = 'first' | 'largest' | 'smallest' | 'parent';

export interface CanvasBoundsBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface SelectionSpacingInfo {
  /** Uniform horizontal gap in px, 'mixed' if non-uniform, or null if not horizontally arranged */
  horizontalGap: number | 'mixed' | null;
  /** Uniform vertical gap in px, 'mixed' if non-uniform, or null if not vertically arranged */
  verticalGap: number | 'mixed' | null;
}

export interface AlignmentAvailability {
  targetIds: string[];
  /** True when alignment will target a parent container or Canvas rather than selection bounds. */
  alignsToParent: boolean;
  /** Effective resolved reference mode taking selection count into account. */
  effectiveReference: Exclude<AlignmentReferenceMode, 'auto'>;
  /** Human-readable name of the reference container (e.g., parent node name or null for Canvas/Selection). */
  referenceNodeName: string | null;
  /** Active Key Object ID when reference === 'keyObject' and 2+ targets are selected. */
  keyObjectId: string | null;
  canAlignX: boolean;
  canAlignY: boolean;
  canDistribute: boolean;
  canSpaceInParent: boolean;
  canTidyUp: boolean;
  canSwap: boolean;
  canMirror: boolean;
  canMatchSize: boolean;
  canStretch: boolean;
  canWrapLayoutGroup: boolean;
  spacing: SelectionSpacingInfo;
}

export interface AlignmentTransformOptions {
  reference?: AlignmentReferenceMode;
  /** When aligning 2+ objects to parent/canvas, move them together preserving relative spacing (default true). */
  moveAsGroup?: boolean;
}

export interface InferredLayoutGroupConfig {
  kind: 'horizontal' | 'vertical' | 'grid';
  orderedIds: string[];
  spacingX: number;
  spacingY: number;
  cellWidth: number;
  cellHeight: number;
  columnCount: number;
}

interface PositionedItem {
  id: string;
  node: UINode;
  rect: ComputedRect;
  b: ComputedRect['canvasBounds'];
}

interface VisualRow<T extends { b: ComputedRect['canvasBounds'] }> {
  items: T[];
  minY: number;
  maxY: number;
}

/**
 * Resolves the unique, unlocked alignable targets from a selection,
 * deduplicating descendants when an ancestor is also selected.
 * Movable roots (e.g., Popups when `isFullScreenLocked === false`) ARE allowed
 * and align against the Canvas frame.
 */
export function resolveAlignableTargets(
  nodeIds: string[],
  nodes: Record<string, UINode>,
  layout: Record<string, ComputedRect>,
  editableRootId: string | null,
  isFullScreenLocked: boolean
): string[] {
  return resolveTransformTargets(
    nodeIds,
    nodes,
    layout,
    editableRootId,
    isFullScreenLocked
  );
}

function getParentMatrix(
  node: UINode,
  layout: Record<string, ComputedRect>
) {
  return node.parentId && layout[node.parentId]
    ? layout[node.parentId].localToCanvas
    : null;
}

function computeNextAnchoredPosition(
  node: UINode,
  rect: ComputedRect,
  dxCanvas: number,
  dyCanvasYUp: number,
  layout: Record<string, ComputedRect>
): Vec2 | null {
  const localDelta = canvasDeltaToParentLocal(
    dxCanvas,
    dyCanvasYUp,
    getParentMatrix(node, layout)
  );
  const effDx = rect.drivenBy?.posX ? 0 : localDelta.x;
  const effDy = rect.drivenBy?.posY ? 0 : localDelta.y;
  if (Math.abs(effDx) < 1e-4 && Math.abs(effDy) < 1e-4) {
    return null;
  }
  const nextX = Math.round(node.rectTransform.anchoredPosition.x + effDx);
  const nextY = Math.round(node.rectTransform.anchoredPosition.y + effDy);
  if (
    nextX === node.rectTransform.anchoredPosition.x &&
    nextY === node.rectTransform.anchoredPosition.y
  ) {
    return null;
  }
  return { x: nextX, y: nextY };
}

function clusterIntoVisualRows<T extends { b: ComputedRect['canvasBounds'] }>(
  items: T[]
): VisualRow<T>[] {
  const sortedByTop = [...items].sort(
    (a, b) => b.b.maxY - a.b.maxY || a.b.minX - b.b.minX
  );
  const rows: VisualRow<T>[] = [];
  for (const it of sortedByTop) {
    let placed = false;
    for (const row of rows) {
      const overlap =
        Math.min(row.maxY, it.b.maxY) - Math.max(row.minY, it.b.minY);
      const minH = Math.max(1, Math.min(row.maxY - row.minY, it.b.height));
      if (overlap >= minH * 0.35) {
        row.items.push(it);
        row.minY = Math.min(row.minY, it.b.minY);
        row.maxY = Math.max(row.maxY, it.b.maxY);
        placed = true;
        break;
      }
    }
    if (!placed) {
      rows.push({ items: [it], minY: it.b.minY, maxY: it.b.maxY });
    }
  }
  for (const row of rows) {
    row.items.sort((a, b) => a.b.minX - b.b.minX);
  }
  return rows;
}

function resolveContainerBounds(
  targetIds: string[],
  nodes: Record<string, UINode>,
  layout: Record<string, ComputedRect>,
  canvasBounds?: CanvasBoundsBox | null
): { bounds: CanvasBoundsBox | null; parentNodeId: string | null } {
  if (targetIds.length === 0) {
    return { bounds: canvasBounds ?? null, parentNodeId: null };
  }
  const firstParentId = nodes[targetIds[0]]?.parentId ?? null;
  if (firstParentId && layout[firstParentId]) {
    return {
      bounds: layout[firstParentId].canvasBounds,
      parentNodeId: firstParentId,
    };
  }
  return { bounds: canvasBounds ?? null, parentNodeId: null };
}

function computeUnionBox(
  ids: string[],
  layout: Record<string, ComputedRect>
): CanvasBoundsBox | null {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const id of ids) {
    const rect = layout[id];
    if (!rect) continue;
    const b = rect.canvasBounds;
    if (b.minX < minX) minX = b.minX;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, maxX, minY, maxY };
}

function deltaToAlignBox(
  box: CanvasBoundsBox,
  ref: CanvasBoundsBox,
  alignment: FigmaAlignmentMode
): { dx: number; dy: number } {
  const refMidX = (ref.minX + ref.maxX) / 2;
  const refMidY = (ref.minY + ref.maxY) / 2;
  let dx = 0;
  let dy = 0;
  if (alignment === 'left') dx = ref.minX - box.minX;
  else if (alignment === 'centerH') dx = refMidX - (box.minX + box.maxX) / 2;
  else if (alignment === 'right') dx = ref.maxX - box.maxX;
  else if (alignment === 'top') dy = ref.maxY - box.maxY;
  else if (alignment === 'centerV') dy = refMidY - (box.minY + box.maxY) / 2;
  else if (alignment === 'bottom') dy = ref.minY - box.minY;
  return { dx, dy };
}

/**
 * Resolves the effective reference mode given user preference and selection count.
 */
export function resolveEffectiveAlignmentReference(
  reference: AlignmentReferenceMode,
  targetCount: number,
  hasParentNode: boolean
): Exclude<AlignmentReferenceMode, 'auto'> {
  if (reference === 'canvas') return 'canvas';
  if (reference === 'parent') return hasParentNode ? 'parent' : 'canvas';
  if (reference === 'keyObject') {
    if (targetCount >= 2) return 'keyObject';
    return hasParentNode ? 'parent' : 'canvas';
  }
  if (reference === 'selection') return 'selection';
  // 'auto' (Figma standard)
  if (targetCount >= 2) return 'selection';
  return hasParentNode ? 'parent' : 'canvas';
}

/**
 * Figma + Illustrator/Affinity-style contextual alignment:
 * - `'auto'`: 1 object -> parent container (or Canvas for Popup root); 2+ objects -> selection bounds.
 * - `'selection'`: 2+ objects -> combined selection bounding box.
 * - `'keyObject'`: keeps `targetIds[0]` stationary and aligns `targetIds[1..]` to it.
 * - `'parent'` / `'canvas'`: aligns single object or shifts a multi-selection group as a unit
 *   (preserving relative spacing when `moveAsGroup !== false`) to parent or Canvas bounds.
 */
export function computeAlignmentTransforms(
  targetIds: string[],
  alignment: FigmaAlignmentMode,
  nodes: Record<string, UINode>,
  layout: Record<string, ComputedRect>,
  canvasBounds?: CanvasBoundsBox | null,
  options?: AlignmentTransformOptions
): Record<string, Vec2> {
  const updates: Record<string, Vec2> = {};
  if (targetIds.length === 0) return updates;

  const { bounds: parentBox, parentNodeId } = resolveContainerBounds(
    targetIds,
    nodes,
    layout,
    canvasBounds
  );
  const effectiveRef = resolveEffectiveAlignmentReference(
    options?.reference ?? 'auto',
    targetIds.length,
    Boolean(parentNodeId)
  );
  const moveAsGroup = options?.moveAsGroup !== false;

  // Parent or Canvas reference
  if (effectiveRef === 'parent' || effectiveRef === 'canvas') {
    const refBox =
      effectiveRef === 'canvas' ? canvasBounds ?? parentBox : parentBox;
    if (!refBox) return updates;

    if (targetIds.length === 1) {
      const id = targetIds[0];
      const node = nodes[id];
      const rect = layout[id];
      if (!node || !rect) return updates;
      const { dx, dy } = deltaToAlignBox(rect.canvasBounds, refBox, alignment);
      const nextPos = computeNextAnchoredPosition(node, rect, dx, dy, layout);
      if (nextPos) updates[id] = nextPos;
      return updates;
    }

    if (moveAsGroup) {
      const groupBox = computeUnionBox(targetIds, layout);
      if (!groupBox) return updates;
      const { dx, dy } = deltaToAlignBox(groupBox, refBox, alignment);
      for (const id of targetIds) {
        const node = nodes[id];
        const rect = layout[id];
        if (!node || !rect) continue;
        const nextPos = computeNextAnchoredPosition(node, rect, dx, dy, layout);
        if (nextPos) updates[id] = nextPos;
      }
      return updates;
    }

    for (const id of targetIds) {
      const node = nodes[id];
      const rect = layout[id];
      if (!node || !rect) continue;
      const { dx, dy } = deltaToAlignBox(rect.canvasBounds, refBox, alignment);
      const nextPos = computeNextAnchoredPosition(node, rect, dx, dy, layout);
      if (nextPos) updates[id] = nextPos;
    }
    return updates;
  }

  // Key Object reference (first selected stays fixed; others align to it)
  if (effectiveRef === 'keyObject') {
    if (targetIds.length < 2) return updates;
    const keyRect = layout[targetIds[0]];
    if (!keyRect) return updates;
    const keyBox = keyRect.canvasBounds;
    for (let i = 1; i < targetIds.length; i++) {
      const id = targetIds[i];
      const node = nodes[id];
      const rect = layout[id];
      if (!node || !rect) continue;
      const { dx, dy } = deltaToAlignBox(rect.canvasBounds, keyBox, alignment);
      const nextPos = computeNextAnchoredPosition(node, rect, dx, dy, layout);
      if (nextPos) updates[id] = nextPos;
    }
    return updates;
  }

  // Selection bounding box (2+ objects)
  if (targetIds.length < 2) return updates;
  const selBox = computeUnionBox(targetIds, layout);
  if (!selBox) return updates;

  for (const id of targetIds) {
    const node = nodes[id];
    const rect = layout[id];
    if (!node || !rect) continue;
    const { dx, dy } = deltaToAlignBox(rect.canvasBounds, selBox, alignment);
    const nextPos = computeNextAnchoredPosition(node, rect, dx, dy, layout);
    if (nextPos) updates[id] = nextPos;
  }

  return updates;
}

/**
 * Figma + Flexbox/Affinity distribution:
 * - 'horizontal' / 'vertical' / 'horizontalCenters' / 'verticalCenters' (3+ objects)
 * - 'spaceBetweenH' / 'spaceBetweenV' / 'spaceEvenlyH' / 'spaceEvenlyV' (2+ objects inside parent/Canvas)
 */
export function computeDistributionTransforms(
  targetIds: string[],
  axis: FigmaDistributionAxis,
  nodes: Record<string, UINode>,
  layout: Record<string, ComputedRect>,
  canvasBounds?: CanvasBoundsBox | null
): Record<string, Vec2> {
  const updates: Record<string, Vec2> = {};
  const isContainerDist =
    axis === 'spaceBetweenH' ||
    axis === 'spaceBetweenV' ||
    axis === 'spaceEvenlyH' ||
    axis === 'spaceEvenlyV';

  if (!isContainerDist && targetIds.length < 3) return updates;
  if (isContainerDist && targetIds.length < 2) return updates;

  const items: PositionedItem[] = targetIds
    .filter((id) => Boolean(nodes[id] && layout[id]))
    .map((id) => ({
      id,
      node: nodes[id],
      rect: layout[id],
      b: layout[id].canvasBounds,
    }));
  if (!isContainerDist && items.length < 3) return updates;
  if (isContainerDist && items.length < 2) return updates;

  // Container-based distributions (Space Between / Space Evenly in Parent or Canvas)
  if (isContainerDist) {
    const { bounds: pb } = resolveContainerBounds(
      targetIds,
      nodes,
      layout,
      canvasBounds
    );
    if (!pb) return updates;

    if (axis === 'spaceBetweenH' || axis === 'spaceEvenlyH') {
      items.sort((a, b) => a.b.minX - b.b.minX || b.b.maxY - a.b.maxY);
      const containerW = pb.maxX - pb.minX;
      const sumW = items.reduce((acc, it) => acc + it.b.width, 0);
      const isEvenly = axis === 'spaceEvenlyH';
      const gap = isEvenly
        ? (containerW - sumW) / (items.length + 1)
        : (containerW - sumW) / (items.length - 1);
      let cursor = isEvenly ? pb.minX + gap : pb.minX;
      for (const it of items) {
        const dx = cursor - it.b.minX;
        const nextPos = computeNextAnchoredPosition(it.node, it.rect, dx, 0, layout);
        if (nextPos) updates[it.id] = nextPos;
        cursor += it.b.width + gap;
      }
      return updates;
    }

    // spaceBetweenV / spaceEvenlyV (Y-up: top-to-bottom)
    items.sort((a, b) => b.b.maxY - a.b.maxY || a.b.minX - b.b.minX);
    const containerH = pb.maxY - pb.minY;
    const sumH = items.reduce((acc, it) => acc + it.b.height, 0);
    const isEvenly = axis === 'spaceEvenlyV';
    const gap = isEvenly
      ? (containerH - sumH) / (items.length + 1)
      : (containerH - sumH) / (items.length - 1);
    let cursorTop = isEvenly ? pb.maxY - gap : pb.maxY;
    for (const it of items) {
      const dy = cursorTop - it.b.maxY;
      const nextPos = computeNextAnchoredPosition(it.node, it.rect, 0, dy, layout);
      if (nextPos) updates[it.id] = nextPos;
      cursorTop -= it.b.height + gap;
    }
    return updates;
  }

  if (axis === 'horizontal') {
    items.sort((a, b) => a.b.minX - b.b.minX || b.b.maxY - a.b.maxY);
    const first = items[0].b;
    const last = items[items.length - 1].b;
    const totalSpan = last.maxX - first.minX;
    const sumW = items.reduce((acc, it) => acc + it.b.width, 0);
    const gap = (totalSpan - sumW) / (items.length - 1);
    let cursor = first.maxX + gap;
    for (let i = 1; i < items.length - 1; i++) {
      const it = items[i];
      const dx = cursor - it.b.minX;
      const nextPos = computeNextAnchoredPosition(it.node, it.rect, dx, 0, layout);
      if (nextPos) updates[it.id] = nextPos;
      cursor += it.b.width + gap;
    }
    return updates;
  }

  if (axis === 'vertical') {
    items.sort((a, b) => b.b.maxY - a.b.maxY || a.b.minX - b.b.minX);
    const first = items[0].b;
    const last = items[items.length - 1].b;
    const totalSpan = first.maxY - last.minY;
    const sumH = items.reduce((acc, it) => acc + it.b.height, 0);
    const gap = (totalSpan - sumH) / (items.length - 1);
    let cursorTop = first.minY - gap;
    for (let i = 1; i < items.length - 1; i++) {
      const it = items[i];
      const dy = cursorTop - it.b.maxY;
      const nextPos = computeNextAnchoredPosition(it.node, it.rect, 0, dy, layout);
      if (nextPos) updates[it.id] = nextPos;
      cursorTop -= it.b.height + gap;
    }
    return updates;
  }

  if (axis === 'horizontalCenters') {
    items.sort(
      (a, b) => (a.b.minX + a.b.maxX) / 2 - (b.b.minX + b.b.maxX) / 2
    );
    const firstCenter = (items[0].b.minX + items[0].b.maxX) / 2;
    const lastCenter =
      (items[items.length - 1].b.minX + items[items.length - 1].b.maxX) / 2;
    const step = (lastCenter - firstCenter) / (items.length - 1);
    for (let i = 1; i < items.length - 1; i++) {
      const it = items[i];
      const curCenter = (it.b.minX + it.b.maxX) / 2;
      const targetCenter = firstCenter + step * i;
      const nextPos = computeNextAnchoredPosition(
        it.node,
        it.rect,
        targetCenter - curCenter,
        0,
        layout
      );
      if (nextPos) updates[it.id] = nextPos;
    }
    return updates;
  }

  // verticalCenters (Y-up: top to bottom)
  items.sort((a, b) => (b.b.minY + b.b.maxY) / 2 - (a.b.minY + a.b.maxY) / 2);
  const firstCenter = (items[0].b.minY + items[0].b.maxY) / 2;
  const lastCenter =
    (items[items.length - 1].b.minY + items[items.length - 1].b.maxY) / 2;
  const step = (lastCenter - firstCenter) / (items.length - 1);
  for (let i = 1; i < items.length - 1; i++) {
    const it = items[i];
    const curCenter = (it.b.minY + it.b.maxY) / 2;
    const targetCenter = firstCenter + step * i;
    const nextPos = computeNextAnchoredPosition(
      it.node,
      it.rect,
      0,
      targetCenter - curCenter,
      layout
    );
    if (nextPos) updates[it.id] = nextPos;
  }
  return updates;
}

/**
 * Swaps the visual centers of two selected objects (e.g., Cancel <-> Confirm buttons).
 */
export function computeSwapPositionsTransforms(
  idA: string,
  idB: string,
  nodes: Record<string, UINode>,
  layout: Record<string, ComputedRect>
): Record<string, Vec2> {
  const updates: Record<string, Vec2> = {};
  const nodeA = nodes[idA];
  const nodeB = nodes[idB];
  const rectA = layout[idA];
  const rectB = layout[idB];
  if (!nodeA || !nodeB || !rectA || !rectB) return updates;

  const midAX = (rectA.canvasBounds.minX + rectA.canvasBounds.maxX) / 2;
  const midAY = (rectA.canvasBounds.minY + rectA.canvasBounds.maxY) / 2;
  const midBX = (rectB.canvasBounds.minX + rectB.canvasBounds.maxX) / 2;
  const midBY = (rectB.canvasBounds.minY + rectB.canvasBounds.maxY) / 2;

  const nextA = computeNextAnchoredPosition(
    nodeA,
    rectA,
    midBX - midAX,
    midBY - midAY,
    layout
  );
  const nextB = computeNextAnchoredPosition(
    nodeB,
    rectB,
    midAX - midBX,
    midAY - midBY,
    layout
  );
  if (nextA) updates[idA] = nextA;
  if (nextB) updates[idB] = nextB;
  return updates;
}

/**
 * Mirrors the visual positions of 2+ selected objects horizontally or vertically
 * around the combined selection center WITHOUT flipping scale/text.
 */
export function computeMirrorPositionsTransforms(
  targetIds: string[],
  axis: 'horizontal' | 'vertical',
  nodes: Record<string, UINode>,
  layout: Record<string, ComputedRect>
): Record<string, Vec2> {
  const updates: Record<string, Vec2> = {};
  if (targetIds.length < 2) return updates;
  const union = computeUnionBox(targetIds, layout);
  if (!union) return updates;

  const midX = (union.minX + union.maxX) / 2;
  const midY = (union.minY + union.maxY) / 2;

  for (const id of targetIds) {
    const node = nodes[id];
    const rect = layout[id];
    if (!node || !rect) continue;
    const b = rect.canvasBounds;
    const curX = (b.minX + b.maxX) / 2;
    const curY = (b.minY + b.maxY) / 2;
    const dx = axis === 'horizontal' ? 2 * midX - curX - curX : 0;
    const dy = axis === 'vertical' ? 2 * midY - curY - curY : 0;
    const nextPos = computeNextAnchoredPosition(node, rect, dx, dy, layout);
    if (nextPos) updates[id] = nextPos;
  }

  return updates;
}

/**
 * Snaps RectTransform position and size (or stretch offsets when stretched)
 * to the nearest multiple of `gridStep` (1px pixel-perfect, 4px, or 8px grid).
 */
export function computeSnapToGridTransforms(
  targetIds: string[],
  gridStep: number,
  nodes: Record<string, UINode>,
  layout: Record<string, ComputedRect>
): Record<string, RectTransformData> {
  const updates: Record<string, RectTransformData> = {};
  const step = Math.max(1, Math.round(gridStep));
  const snap = (v: number) => {
    const res = Math.round(v / step) * step;
    return Object.is(res, -0) ? 0 : res;
  };

  for (const id of targetIds) {
    const node = nodes[id];
    const rect = layout[id];
    if (!node || !rect) continue;
    const driven = rect.drivenBy;
    const rt = node.rectTransform;
    let nextRt: RectTransformData = {
      anchorMin: { ...rt.anchorMin },
      anchorMax: { ...rt.anchorMax },
      anchoredPosition: { ...rt.anchoredPosition },
      sizeDelta: { ...rt.sizeDelta },
      pivot: { ...rt.pivot },
      rotationZ: rt.rotationZ,
      scale: { ...rt.scale },
    };

    const stretchedX = isAxisStretched(rt.anchorMin.x, rt.anchorMax.x);
    const stretchedY = isAxisStretched(rt.anchorMin.y, rt.anchorMax.y);
    const offsets = getStretchOffsets(rt);

    if (stretchedX && !driven?.posX && !driven?.width) {
      nextRt = applyStretchOffsets(nextRt, {
        left: snap(offsets.left),
        right: snap(offsets.right),
      });
    } else {
      if (!driven?.posX) nextRt.anchoredPosition.x = snap(rt.anchoredPosition.x);
      if (!driven?.width) nextRt.sizeDelta.x = Math.max(step, snap(rt.sizeDelta.x));
    }

    if (stretchedY && !driven?.posY && !driven?.height) {
      nextRt = applyStretchOffsets(nextRt, {
        top: snap(offsets.top),
        bottom: snap(offsets.bottom),
      });
    } else {
      if (!driven?.posY) nextRt.anchoredPosition.y = snap(rt.anchoredPosition.y);
      if (!driven?.height) nextRt.sizeDelta.y = Math.max(step, snap(rt.sizeDelta.y));
    }

    const changed =
      nextRt.anchoredPosition.x !== rt.anchoredPosition.x ||
      nextRt.anchoredPosition.y !== rt.anchoredPosition.y ||
      nextRt.sizeDelta.x !== rt.sizeDelta.x ||
      nextRt.sizeDelta.y !== rt.sizeDelta.y;
    if (changed) {
      updates[id] = nextRt;
    }
  }

  return updates;
}

/**
 * Computes responsive Unity anchors matching a single-node alignment direction
 * while preserving the orthogonal axis anchors untouched.
 */
export function computeAlignedAnchorTarget(
  alignment: FigmaAlignmentMode,
  currentRt: RectTransformData
): { anchorMin: Vec2; anchorMax: Vec2 } {
  const anchorMin = { ...currentRt.anchorMin };
  const anchorMax = { ...currentRt.anchorMax };
  if (alignment === 'left') {
    anchorMin.x = 0;
    anchorMax.x = 0;
  } else if (alignment === 'centerH') {
    anchorMin.x = 0.5;
    anchorMax.x = 0.5;
  } else if (alignment === 'right') {
    anchorMin.x = 1;
    anchorMax.x = 1;
  } else if (alignment === 'top') {
    anchorMin.y = 1;
    anchorMax.y = 1;
  } else if (alignment === 'centerV') {
    anchorMin.y = 0.5;
    anchorMax.y = 0.5;
  } else if (alignment === 'bottom') {
    anchorMin.y = 0;
    anchorMax.y = 0;
  }
  return { anchorMin, anchorMax };
}

/**
 * Stretches a RectTransform to fill its parent along X, Y, or both axes (Unity uGUI Stretch),
 * leaving the orthogonal axis untouched.
 */
export function computeStretchToParentRect(
  rt: RectTransformData,
  axis: 'horizontal' | 'vertical' | 'both'
): RectTransformData {
  const next: RectTransformData = {
    anchorMin: { ...rt.anchorMin },
    anchorMax: { ...rt.anchorMax },
    anchoredPosition: { ...rt.anchoredPosition },
    sizeDelta: { ...rt.sizeDelta },
    pivot: { ...rt.pivot },
    rotationZ: rt.rotationZ,
    scale: { ...rt.scale },
  };
  if (axis === 'horizontal' || axis === 'both') {
    next.anchorMin.x = 0;
    next.anchorMax.x = 1;
    next.anchoredPosition.x = 0;
    next.sizeDelta.x = 0;
  }
  if (axis === 'vertical' || axis === 'both') {
    next.anchorMin.y = 0;
    next.anchorMax.y = 1;
    next.anchoredPosition.y = 0;
    next.sizeDelta.y = 0;
  }
  return next;
}

/**
 * Inverse of "Anchors to Corners": snaps the RectTransform's corners tightly
 * onto its current anchor rectangle (zeroes offsets on stretched axes, zeroes anchoredPos on point axes).
 */
export function computeCornersToAnchorsRect(
  rt: RectTransformData
): RectTransformData {
  const stretchedX = isAxisStretched(rt.anchorMin.x, rt.anchorMax.x);
  const stretchedY = isAxisStretched(rt.anchorMin.y, rt.anchorMax.y);
  return {
    anchorMin: { ...rt.anchorMin },
    anchorMax: { ...rt.anchorMax },
    anchoredPosition: { x: 0, y: 0 },
    sizeDelta: {
      x: stretchedX ? 0 : rt.sizeDelta.x,
      y: stretchedY ? 0 : rt.sizeDelta.y,
    },
    pivot: { ...rt.pivot },
    rotationZ: rt.rotationZ,
    scale: { ...rt.scale },
  };
}

/**
 * Infers the best Unity LayoutGroup type (Horizontal / Vertical / Grid), visual child order,
 * and average spacing from a selection (equivalent to Figma's Shift+A Auto Layout).
 */
export function detectPreferredLayoutGroupConfig(
  targetIds: string[],
  layout: Record<string, ComputedRect>
): InferredLayoutGroupConfig {
  const entries = targetIds
    .filter((id) => Boolean(layout[id]))
    .map((id) => ({ id, b: layout[id].canvasBounds }));

  if (entries.length <= 1) {
    const b = entries[0]?.b;
    return {
      kind: 'horizontal',
      orderedIds: entries.map((e) => e.id),
      spacingX: 12,
      spacingY: 12,
      cellWidth: Math.max(16, Math.round(b?.width ?? 100)),
      cellHeight: Math.max(16, Math.round(b?.height ?? 100)),
      columnCount: 1,
    };
  }

  const rows = clusterIntoVisualRows(entries);
  const maxCols = Math.max(...rows.map((r) => r.items.length));
  const cellWidth = Math.max(
    16,
    Math.round(Math.max(...entries.map((e) => e.b.width)))
  );
  const cellHeight = Math.max(
    16,
    Math.round(Math.max(...entries.map((e) => e.b.height)))
  );

  // Single horizontal row
  if (rows.length === 1) {
    const row = rows[0].items;
    const hGaps: number[] = [];
    for (let i = 0; i < row.length - 1; i++) {
      hGaps.push(row[i + 1].b.minX - row[i].b.maxX);
    }
    const avgGap =
      hGaps.length > 0
        ? Math.max(0, Math.round(hGaps.reduce((a, b) => a + b, 0) / hGaps.length))
        : 12;
    return {
      kind: 'horizontal',
      orderedIds: row.map((r) => r.id),
      spacingX: avgGap,
      spacingY: avgGap,
      cellWidth,
      cellHeight,
      columnCount: row.length,
    };
  }

  // Single vertical column
  if (rows.every((r) => r.items.length === 1)) {
    const col = rows.map((r) => r.items[0]);
    const vGaps: number[] = [];
    for (let i = 0; i < col.length - 1; i++) {
      vGaps.push(col[i].b.minY - col[i + 1].b.maxY);
    }
    const avgGap =
      vGaps.length > 0
        ? Math.max(0, Math.round(vGaps.reduce((a, b) => a + b, 0) / vGaps.length))
        : 12;
    return {
      kind: 'vertical',
      orderedIds: col.map((c) => c.id),
      spacingX: avgGap,
      spacingY: avgGap,
      cellWidth,
      cellHeight,
      columnCount: 1,
    };
  }

  // 2D Grid
  const hGaps: number[] = [];
  for (const row of rows) {
    for (let c = 0; c < row.items.length - 1; c++) {
      hGaps.push(row.items[c + 1].b.minX - row.items[c].b.maxX);
    }
  }
  const vGaps: number[] = [];
  for (let r = 0; r < rows.length - 1; r++) {
    vGaps.push(rows[r].minY - rows[r + 1].maxY);
  }
  const spacingX =
    hGaps.length > 0
      ? Math.max(0, Math.round(hGaps.reduce((a, b) => a + b, 0) / hGaps.length))
      : 12;
  const spacingY =
    vGaps.length > 0
      ? Math.max(0, Math.round(vGaps.reduce((a, b) => a + b, 0) / vGaps.length))
      : 12;

  return {
    kind: 'grid',
    orderedIds: rows.flatMap((r) => r.items.map((it) => it.id)),
    spacingX,
    spacingY,
    cellWidth,
    cellHeight,
    columnCount: maxCols,
  };
}

function summarizeGaps(gaps: number[]): number | 'mixed' | null {
  if (gaps.length === 0) return null;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (const g of gaps) {
    if (g < min) min = g;
    if (g > max) max = g;
    sum += g;
  }
  if (max - min <= 1.5) {
    return Math.round(sum / gaps.length);
  }
  return 'mixed';
}

/**
 * Inspects 2+ selected objects to detect Figma Smart Selection spacing along X and/or Y,
 * supporting single rows, single columns, and 2D grids without conflating columns with rows.
 */
export function analyzeSelectionSpacing(
  targetIds: string[],
  layout: Record<string, ComputedRect>
): SelectionSpacingInfo {
  const entries = targetIds
    .filter((id) => Boolean(layout[id]))
    .map((id) => ({ id, b: layout[id].canvasBounds }));
  if (entries.length < 2) {
    return { horizontalGap: null, verticalGap: null };
  }

  const rows = clusterIntoVisualRows(entries);
  const is2DGrid = rows.length >= 2 && rows.some((r) => r.items.length >= 2);

  if (is2DGrid) {
    const hGaps: number[] = [];
    for (const row of rows) {
      for (let c = 0; c < row.items.length - 1; c++) {
        hGaps.push(row.items[c + 1].b.minX - row.items[c].b.maxX);
      }
    }
    const vGaps: number[] = [];
    for (let r = 0; r < rows.length - 1; r++) {
      vGaps.push(rows[r].minY - rows[r + 1].maxY);
    }
    return {
      horizontalGap: summarizeGaps(hGaps),
      verticalGap: summarizeGaps(vGaps),
    };
  }

  if (rows.length === 1) {
    const row = rows[0].items;
    const hGaps: number[] = [];
    for (let i = 0; i < row.length - 1; i++) {
      hGaps.push(row[i + 1].b.minX - row[i].b.maxX);
    }
    return {
      horizontalGap: summarizeGaps(hGaps),
      verticalGap: null,
    };
  }

  // Single vertical column (every row has 1 item)
  const col = rows.map((r) => r.items[0]);
  const vGaps: number[] = [];
  let hasXOverlap = true;
  for (let i = 0; i < col.length - 1; i++) {
    const xOverlap =
      Math.min(col[i].b.maxX, col[i + 1].b.maxX) -
      Math.max(col[i].b.minX, col[i + 1].b.minX);
    if (xOverlap <= 0) hasXOverlap = false;
    vGaps.push(col[i].b.minY - col[i + 1].b.maxY);
  }
  if (hasXOverlap) {
    return {
      horizontalGap: null,
      verticalGap: summarizeGaps(vGaps),
    };
  }

  // Diagonal / scattered: expose both axes based on sorted gaps
  const byX = [...entries].sort((a, b) => a.b.minX - b.b.minX);
  const hGaps = byX.slice(0, -1).map((it, i) => byX[i + 1].b.minX - it.b.maxX);
  return {
    horizontalGap: summarizeGaps(hGaps),
    verticalGap: summarizeGaps(vGaps),
  };
}

/**
 * Sets an exact uniform spacing (px) between 2+ selected objects along X or Y:
 * - For rows/columns: anchors the left-most (horizontal) or top-most (vertical) object.
 * - For 2D grids: adjusts column spacing within every row (horizontal) or row spacing
 *   between consecutive rows (vertical) while preserving the grid structure (Figma behavior).
 */
export function computeUniformSpacingTransforms(
  targetIds: string[],
  axis: 'horizontal' | 'vertical',
  spacingPx: number,
  nodes: Record<string, UINode>,
  layout: Record<string, ComputedRect>
): Record<string, Vec2> {
  const updates: Record<string, Vec2> = {};
  if (targetIds.length < 2 || !Number.isFinite(spacingPx)) return updates;

  const items: PositionedItem[] = targetIds
    .filter((id) => Boolean(nodes[id] && layout[id]))
    .map((id) => ({
      id,
      node: nodes[id],
      rect: layout[id],
      b: layout[id].canvasBounds,
    }));
  if (items.length < 2) return updates;

  const rows = clusterIntoVisualRows(items);
  const is2DGrid = rows.length >= 2 && rows.some((r) => r.items.length >= 2);

  if (is2DGrid) {
    if (axis === 'horizontal') {
      const maxCols = Math.max(...rows.map((r) => r.items.length));
      const colWidths = new Array<number>(maxCols).fill(0);
      for (const row of rows) {
        row.items.forEach((it, c) => {
          if (it.b.width > colWidths[c]) colWidths[c] = it.b.width;
        });
      }
      const gridLeft = Math.min(...rows.map((r) => r.items[0].b.minX));
      const colLefts: number[] = [];
      let cx = gridLeft;
      for (let c = 0; c < maxCols; c++) {
        colLefts.push(cx);
        cx += colWidths[c] + spacingPx;
      }
      for (const row of rows) {
        row.items.forEach((it, c) => {
          const targetMidX = colLefts[c] + colWidths[c] / 2;
          const dx = targetMidX - (it.b.minX + it.b.maxX) / 2;
          const nextPos = computeNextAnchoredPosition(it.node, it.rect, dx, 0, layout);
          if (nextPos) updates[it.id] = nextPos;
        });
      }
      return updates;
    }

    // vertical row spacing in 2D grid (top-most row stays fixed)
    let cursorTop = rows[0].minY - spacingPx;
    for (let r = 1; r < rows.length; r++) {
      const row = rows[r];
      const rowH = row.maxY - row.minY;
      const dy = cursorTop - row.maxY;
      for (const it of row.items) {
        const nextPos = computeNextAnchoredPosition(it.node, it.rect, 0, dy, layout);
        if (nextPos) updates[it.id] = nextPos;
      }
      cursorTop -= rowH + spacingPx;
    }
    return updates;
  }

  if (axis === 'horizontal') {
    items.sort((a, b) => a.b.minX - b.b.minX || b.b.maxY - a.b.maxY);
    let cursorX = items[0].b.maxX + spacingPx;
    for (let i = 1; i < items.length; i++) {
      const it = items[i];
      const dx = cursorX - it.b.minX;
      const nextPos = computeNextAnchoredPosition(it.node, it.rect, dx, 0, layout);
      if (nextPos) updates[it.id] = nextPos;
      cursorX += it.b.width + spacingPx;
    }
    return updates;
  }

  // vertical (Y-up: top-most stays fixed)
  items.sort((a, b) => b.b.maxY - a.b.maxY || a.b.minX - b.b.minX);
  let cursorTop = items[0].b.minY - spacingPx;
  for (let i = 1; i < items.length; i++) {
    const it = items[i];
    const dy = cursorTop - it.b.maxY;
    const nextPos = computeNextAnchoredPosition(it.node, it.rect, 0, dy, layout);
    if (nextPos) updates[it.id] = nextPos;
    cursorTop -= it.b.height + spacingPx;
  }
  return updates;
}

/**
 * Figma-style "Tidy Up" for 3+ selected objects:
 * Automatically detects whether the objects form a single horizontal row,
 * single vertical column, or 2D grid, aligns each row/column cleanly, and
 * equalizes spacing between items.
 */
export function computeTidyUpTransforms(
  targetIds: string[],
  nodes: Record<string, UINode>,
  layout: Record<string, ComputedRect>
): Record<string, Vec2> {
  const updates: Record<string, Vec2> = {};
  if (targetIds.length < 3) return updates;

  const items: PositionedItem[] = targetIds
    .filter((id) => Boolean(nodes[id] && layout[id]))
    .map((id) => ({
      id,
      node: nodes[id],
      rect: layout[id],
      b: layout[id].canvasBounds,
    }));
  if (items.length < 3) return updates;

  const rows = clusterIntoVisualRows(items);

  // Case 1: Single horizontal row
  if (rows.length === 1) {
    const row = rows[0].items;
    const avgMidY =
      row.reduce((acc, it) => acc + (it.b.minY + it.b.maxY) / 2, 0) / row.length;
    const first = row[0].b;
    const last = row[row.length - 1].b;
    const totalSpan = last.maxX - first.minX;
    const sumW = row.reduce((acc, it) => acc + it.b.width, 0);
    const rawGap = (totalSpan - sumW) / (row.length - 1);
    const gap = Math.max(0, Math.round(rawGap));

    let cursorX = first.minX;
    for (const it of row) {
      const dx = cursorX - it.b.minX;
      const dy = avgMidY - (it.b.minY + it.b.maxY) / 2;
      const nextPos = computeNextAnchoredPosition(it.node, it.rect, dx, dy, layout);
      if (nextPos) updates[it.id] = nextPos;
      cursorX += it.b.width + gap;
    }
    return updates;
  }

  // Case 2: Single vertical column (every row has 1 item)
  if (rows.every((r) => r.items.length === 1)) {
    const col = rows.map((r) => r.items[0]);
    const avgMidX =
      col.reduce((acc, it) => acc + (it.b.minX + it.b.maxX) / 2, 0) / col.length;
    const first = col[0].b;
    const last = col[col.length - 1].b;
    const totalSpan = first.maxY - last.minY;
    const sumH = col.reduce((acc, it) => acc + it.b.height, 0);
    const rawGap = (totalSpan - sumH) / (col.length - 1);
    const gap = Math.max(0, Math.round(rawGap));

    let cursorTop = first.maxY;
    for (const it of col) {
      const dx = avgMidX - (it.b.minX + it.b.maxX) / 2;
      const dy = cursorTop - it.b.maxY;
      const nextPos = computeNextAnchoredPosition(it.node, it.rect, dx, dy, layout);
      if (nextPos) updates[it.id] = nextPos;
      cursorTop -= it.b.height + gap;
    }
    return updates;
  }

  // Case 3: 2D Grid
  const sortedRows = rows.map((r) => r.items);
  const maxCols = Math.max(...sortedRows.map((r) => r.length));

  const colWidths = new Array<number>(maxCols).fill(0);
  const rowHeights = sortedRows.map((row) =>
    Math.max(...row.map((it) => it.b.height))
  );
  for (const row of sortedRows) {
    row.forEach((it, c) => {
      if (it.b.width > colWidths[c]) colWidths[c] = it.b.width;
    });
  }

  const hGaps: number[] = [];
  for (const row of sortedRows) {
    for (let c = 0; c < row.length - 1; c++) {
      hGaps.push(row[c + 1].b.minX - row[c].b.maxX);
    }
  }
  const vGaps: number[] = [];
  for (let r = 0; r < sortedRows.length - 1; r++) {
    const rowMinY = Math.min(...sortedRows[r].map((it) => it.b.minY));
    const nextRowMaxY = Math.max(...sortedRows[r + 1].map((it) => it.b.maxY));
    vGaps.push(rowMinY - nextRowMaxY);
  }
  const avgHGap =
    hGaps.length > 0
      ? Math.max(0, Math.round(hGaps.reduce((a, b) => a + b, 0) / hGaps.length))
      : 16;
  const avgVGap =
    vGaps.length > 0
      ? Math.max(0, Math.round(vGaps.reduce((a, b) => a + b, 0) / vGaps.length))
      : 16;

  const gridLeft = Math.min(...items.map((it) => it.b.minX));
  const gridTop = Math.max(...items.map((it) => it.b.maxY));

  const colLefts: number[] = [];
  let cx = gridLeft;
  for (let c = 0; c < maxCols; c++) {
    colLefts.push(cx);
    cx += colWidths[c] + avgHGap;
  }

  let rowTop = gridTop;
  sortedRows.forEach((row, r) => {
    const rowH = rowHeights[r];
    const rowMidY = rowTop - rowH / 2;
    row.forEach((it, c) => {
      const colMidX = colLefts[c] + colWidths[c] / 2;
      const dx = colMidX - (it.b.minX + it.b.maxX) / 2;
      const dy = rowMidY - (it.b.minY + it.b.maxY) / 2;
      const nextPos = computeNextAnchoredPosition(it.node, it.rect, dx, dy, layout);
      if (nextPos) updates[it.id] = nextPos;
    });
    rowTop -= rowH + avgVGap;
  });

  return updates;
}

/**
 * Summarizes which Figma + Unity alignment/distribution actions are currently available
 * for the given selection (drives Inspector toolbar disabled states, target badges, and tooltips).
 */
export function computeAlignmentAvailability(
  selectedNodeIds: string[],
  nodes: Record<string, UINode>,
  layout: Record<string, ComputedRect>,
  editableRootId: string | null,
  isFullScreenLocked: boolean,
  canvasBounds?: CanvasBoundsBox | null,
  reference: AlignmentReferenceMode = 'auto'
): AlignmentAvailability {
  const targetIds = resolveAlignableTargets(
    selectedNodeIds,
    nodes,
    layout,
    editableRootId,
    isFullScreenLocked
  );
  const { bounds: parentBox, parentNodeId } = resolveContainerBounds(
    targetIds,
    nodes,
    layout,
    canvasBounds
  );
  const effectiveReference = resolveEffectiveAlignmentReference(
    reference,
    targetIds.length,
    Boolean(parentNodeId)
  );
  const alignsToParent =
    effectiveReference === 'parent' || effectiveReference === 'canvas';

  const keyObjectId =
    effectiveReference === 'keyObject' && targetIds.length >= 2
      ? targetIds[0]
      : null;

  let referenceNodeName: string | null = null;
  if (effectiveReference === 'parent' && parentNodeId) {
    referenceNodeName = nodes[parentNodeId]?.name ?? null;
  } else if (effectiveReference === 'keyObject' && keyObjectId) {
    referenceNodeName = nodes[keyObjectId]?.name ?? null;
  }

  let canAlignX = false;
  let canAlignY = false;

  if (targetIds.length === 1) {
    const id = targetIds[0];
    const rect = layout[id];
    const hasRef =
      effectiveReference === 'parent'
        ? Boolean(parentBox)
        : effectiveReference === 'canvas'
          ? Boolean(canvasBounds ?? parentBox)
          : false;
    if (hasRef && rect) {
      canAlignX = !rect.drivenBy?.posX;
      canAlignY = !rect.drivenBy?.posY;
    }
  } else if (targetIds.length >= 2) {
    const movableIds =
      effectiveReference === 'keyObject' ? targetIds.slice(1) : targetIds;
    canAlignX = movableIds.some((id) => !layout[id]?.drivenBy?.posX);
    canAlignY = movableIds.some((id) => !layout[id]?.drivenBy?.posY);
  }

  const spacing = analyzeSelectionSpacing(targetIds, layout);
  const canStretch = targetIds.some(
    (id) =>
      id !== editableRootId &&
      !layout[id]?.drivenBy?.anchors &&
      Boolean(nodes[id]?.parentId)
  );
  const canWrapLayoutGroup = targetIds.some(
    (id) => id !== editableRootId && Boolean(nodes[id]?.parentId)
  );

  return {
    targetIds,
    alignsToParent,
    effectiveReference,
    referenceNodeName,
    keyObjectId,
    canAlignX,
    canAlignY,
    canDistribute: targetIds.length >= 3 && (canAlignX || canAlignY),
    canSpaceInParent:
      targetIds.length >= 2 && Boolean(parentBox) && (canAlignX || canAlignY),
    canTidyUp: targetIds.length >= 3 && (canAlignX || canAlignY),
    canSwap: targetIds.length === 2 && (canAlignX || canAlignY),
    canMirror: targetIds.length >= 2 && (canAlignX || canAlignY),
    canMatchSize: targetIds.length >= 2,
    canStretch,
    canWrapLayoutGroup,
    spacing,
  };
}
