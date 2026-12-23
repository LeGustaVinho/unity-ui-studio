import type { UINode, Vec2 } from '@unity-ui-studio/schema';
import type { ComputedRect } from '@unity-ui-studio/layout-engine';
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

export type FigmaDistributionAxis =
  | 'horizontal'
  | 'vertical'
  | 'horizontalCenters'
  | 'verticalCenters';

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
  /** True when exactly 1 movable node is selected (Figma aligns relative to its parent container or Canvas). */
  alignsToParent: boolean;
  canAlignX: boolean;
  canAlignY: boolean;
  canDistribute: boolean;
  canTidyUp: boolean;
  canMatchSize: boolean;
  spacing: SelectionSpacingInfo;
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

/**
 * Figma-style contextual alignment:
 * - Single object selected: aligns the object to its parent container's edges/center
 *   (or to `canvasBounds` when aligning a movable root such as a Popup).
 * - Multiple objects selected (2+): aligns all objects to the combined selection bounding box.
 * Properly accounts for Y-up canvas space, stretched anchors, arbitrary pivots,
 * parent rotation/scale matrices, and LayoutGroup-driven axes.
 */
export function computeAlignmentTransforms(
  targetIds: string[],
  alignment: FigmaAlignmentMode,
  nodes: Record<string, UINode>,
  layout: Record<string, ComputedRect>,
  canvasBounds?: CanvasBoundsBox | null
): Record<string, Vec2> {
  const updates: Record<string, Vec2> = {};
  if (targetIds.length === 0) return updates;

  // Single selection -> align to parent container (or Canvas for movable root like Popup)
  if (targetIds.length === 1) {
    const id = targetIds[0];
    const node = nodes[id];
    const rect = layout[id];
    if (!node || !rect) return updates;

    const pb: CanvasBoundsBox | null =
      node.parentId && layout[node.parentId]
        ? layout[node.parentId].canvasBounds
        : canvasBounds ?? null;
    if (!pb) return updates;

    const b = rect.canvasBounds;
    const pMidX = (pb.minX + pb.maxX) / 2;
    const pMidY = (pb.minY + pb.maxY) / 2;

    let dx = 0;
    let dy = 0;
    if (alignment === 'left') dx = pb.minX - b.minX;
    else if (alignment === 'centerH') dx = pMidX - (b.minX + b.maxX) / 2;
    else if (alignment === 'right') dx = pb.maxX - b.maxX;
    else if (alignment === 'top') dy = pb.maxY - b.maxY;
    else if (alignment === 'centerV') dy = pMidY - (b.minY + b.maxY) / 2;
    else if (alignment === 'bottom') dy = pb.minY - b.minY;

    const nextPos = computeNextAnchoredPosition(node, rect, dx, dy, layout);
    if (nextPos) updates[id] = nextPos;
    return updates;
  }

  // Multi-selection -> align to combined selection bounding box
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const id of targetIds) {
    const rect = layout[id];
    if (!rect) continue;
    const b = rect.canvasBounds;
    if (b.minX < minX) minX = b.minX;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  if (!Number.isFinite(minX)) return updates;

  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  for (const id of targetIds) {
    const node = nodes[id];
    const rect = layout[id];
    if (!node || !rect) continue;
    const b = rect.canvasBounds;
    let dx = 0;
    let dy = 0;
    if (alignment === 'left') dx = minX - b.minX;
    else if (alignment === 'centerH') dx = midX - (b.minX + b.maxX) / 2;
    else if (alignment === 'right') dx = maxX - b.maxX;
    else if (alignment === 'top') dy = maxY - b.maxY;
    else if (alignment === 'centerV') dy = midY - (b.minY + b.maxY) / 2;
    else if (alignment === 'bottom') dy = minY - b.minY;

    const nextPos = computeNextAnchoredPosition(node, rect, dx, dy, layout);
    if (nextPos) updates[id] = nextPos;
  }

  return updates;
}

/**
 * Figma-style distribution for 3+ selected objects:
 * - 'horizontal' / 'vertical': equalizes empty spacing (gap) between outer bounds.
 * - 'horizontalCenters' / 'verticalCenters': equalizes distance between object centers.
 */
export function computeDistributionTransforms(
  targetIds: string[],
  axis: FigmaDistributionAxis,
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
    // Y-up: sort top-most (highest maxY) to bottom-most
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
 * Summarizes which Figma alignment/distribution actions are currently available
 * for the given selection (drives Inspector toolbar disabled states & tooltips).
 */
export function computeAlignmentAvailability(
  selectedNodeIds: string[],
  nodes: Record<string, UINode>,
  layout: Record<string, ComputedRect>,
  editableRootId: string | null,
  isFullScreenLocked: boolean,
  canvasBounds?: CanvasBoundsBox | null
): AlignmentAvailability {
  const targetIds = resolveAlignableTargets(
    selectedNodeIds,
    nodes,
    layout,
    editableRootId,
    isFullScreenLocked
  );
  const alignsToParent = targetIds.length === 1;

  let canAlignX = false;
  let canAlignY = false;

  if (alignsToParent) {
    const id = targetIds[0];
    const node = nodes[id];
    const rect = layout[id];
    const hasContainer = Boolean(
      (node?.parentId && layout[node.parentId]) || canvasBounds
    );
    if (hasContainer && rect) {
      canAlignX = !rect.drivenBy?.posX;
      canAlignY = !rect.drivenBy?.posY;
    }
  } else if (targetIds.length >= 2) {
    canAlignX = targetIds.some((id) => !layout[id]?.drivenBy?.posX);
    canAlignY = targetIds.some((id) => !layout[id]?.drivenBy?.posY);
  }

  const spacing = analyzeSelectionSpacing(targetIds, layout);

  return {
    targetIds,
    alignsToParent,
    canAlignX,
    canAlignY,
    canDistribute: targetIds.length >= 3 && (canAlignX || canAlignY),
    canTidyUp: targetIds.length >= 3 && (canAlignX || canAlignY),
    canMatchSize: targetIds.length >= 2,
    spacing,
  };
}
