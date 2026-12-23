import { RectTransformData, UINode, Vec2 } from '@unity-ui-studio/schema';
import {
  ComputedRect,
  Matrix2D,
  ResizeHandle,
} from '@unity-ui-studio/layout-engine';
import { isNodeEffectivelyLocked } from './canvasSelection';

export interface GroupCanvasBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
}

export interface NodeTransformSnapshot {
  nodeId: string;
  initRt: RectTransformData;
  initRect: ComputedRect;
  parentMatrix: Matrix2D | null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export function normalizeAngle180(deg: number): number {
  let d = ((deg % 360) + 360) % 360;
  if (d > 180) d -= 360;
  if (Object.is(d, -0)) d = 0;
  return d;
}

/**
 * Resolves the effective top-level movable/transformable node IDs from a selection:
 * - Deduplicates descendants when an ancestor is also selected (prevents 2x transforms).
 * - Skips locked nodes, locked full-screen roots, and nodes missing computed rects.
 */
export function resolveTransformTargets(
  selectedNodeIds: string[],
  nodes: Record<string, UINode>,
  layout: Record<string, ComputedRect>,
  editableRootId: string | null,
  isFullScreenLocked: boolean
): string[] {
  if (selectedNodeIds.length === 0) return [];

  // 1. Collect unique movable candidates FIRST (so a locked parent or locked full-screen root
  //    never blocks its unlocked selected children from transforming!)
  const movableCandidates: string[] = [];
  const movableSet = new Set<string>();
  for (const nodeId of selectedNodeIds) {
    if (movableSet.has(nodeId)) continue;
    const node = nodes[nodeId];
    if (!node) continue;
    if (isFullScreenLocked && editableRootId && nodeId === editableRootId) {
      continue;
    }
    if (isNodeEffectivelyLocked(nodeId, nodes)) continue;
    if (!layout[nodeId]) continue;
    movableSet.add(nodeId);
    movableCandidates.push(nodeId);
  }

  // 2. Deduplicate descendants whose movable ancestor is also selected
  const targets: string[] = [];
  for (const nodeId of movableCandidates) {
    let hasMovableSelectedAncestor = false;
    let cur = nodes[nodeId]?.parentId ?? null;
    let guard = 0;
    while (cur && guard++ < 128) {
      if (movableSet.has(cur)) {
        hasMovableSelectedAncestor = true;
        break;
      }
      cur = nodes[cur]?.parentId ?? null;
    }
    if (!hasMovableSelectedAncestor) {
      targets.push(nodeId);
    }
  }

  return targets;
}

/**
 * Captures immutable initial snapshots for snapshot-based drag/resize/rotate gestures
 * (eliminating cumulative rounding drift across frames).
 */
export function captureTransformSnapshots(
  targetIds: string[],
  nodes: Record<string, UINode>,
  layout: Record<string, ComputedRect>
): NodeTransformSnapshot[] {
  const snapshots: NodeTransformSnapshot[] = [];
  for (const nodeId of targetIds) {
    const node = nodes[nodeId];
    const rect = layout[nodeId];
    if (!node || !rect) continue;
    const parentMatrix =
      node.parentId && layout[node.parentId]
        ? layout[node.parentId].localToCanvas
        : null;
    snapshots.push({
      nodeId,
      initRt: {
        anchorMin: { ...node.rectTransform.anchorMin },
        anchorMax: { ...node.rectTransform.anchorMax },
        anchoredPosition: { ...node.rectTransform.anchoredPosition },
        sizeDelta: { ...node.rectTransform.sizeDelta },
        pivot: { ...node.rectTransform.pivot },
        rotationZ: node.rectTransform.rotationZ,
        scale: { ...node.rectTransform.scale },
      },
      initRect: rect,
      parentMatrix,
    });
  }
  return snapshots;
}

/**
 * Computes the union AABB in Canvas Y-up space for one or more nodes.
 */
export function computeGroupCanvasBounds(
  nodeIds: string[],
  layout: Record<string, ComputedRect>
): GroupCanvasBounds | null {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let count = 0;

  for (const id of nodeIds) {
    const rect = layout[id];
    if (!rect) continue;
    const b = rect.canvasBounds;
    if (b.minX < minX) minX = b.minX;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxY > maxY) maxY = b.maxY;
    count++;
  }

  if (count === 0) return null;
  const width = Math.max(0, maxX - minX);
  const height = Math.max(0, maxY - minY);
  return {
    minX,
    maxX,
    minY,
    maxY,
    width,
    height,
    centerX: (minX + maxX) / 2,
    centerY: (minY + maxY) / 2,
  };
}

/**
 * Converts a Canvas Y-up displacement vector `(dxCanvas, dyCanvasYUp)` into a
 * node's parent-local Y-up space by inverting the parent's 2x2 linear matrix.
 */
export function canvasDeltaToParentLocal(
  dxCanvas: number,
  dyCanvasYUp: number,
  parentMatrix: Matrix2D | null
): Vec2 {
  if (!parentMatrix) {
    return { x: dxCanvas, y: dyCanvasYUp };
  }
  const { a, b, c, d } = parentMatrix;
  if (
    Math.abs(a - 1) < 1e-4 &&
    Math.abs(b) < 1e-4 &&
    Math.abs(c) < 1e-4 &&
    Math.abs(d - 1) < 1e-4
  ) {
    return { x: dxCanvas, y: dyCanvasYUp };
  }
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-6) {
    return { x: dxCanvas, y: dyCanvasYUp };
  }
  return {
    x: (d * dxCanvas - c * dyCanvasYUp) / det,
    y: (-b * dxCanvas + a * dyCanvasYUp) / det,
  };
}

/**
 * Computes next RectTransformData for all target nodes moved together by `(dxCanvas, dyCanvasYUp)`.
 */
export function computeMultiMoveTransforms(
  snapshots: NodeTransformSnapshot[],
  dxCanvas: number,
  dyCanvasYUp: number,
  options?: { roundToInt?: boolean }
): Record<string, RectTransformData> {
  const updates: Record<string, RectTransformData> = {};
  const roundFn = options?.roundToInt ? Math.round : round2;

  for (const snap of snapshots) {
    const driven = snap.initRect.drivenBy;
    const localDelta = canvasDeltaToParentLocal(
      dxCanvas,
      dyCanvasYUp,
      snap.parentMatrix
    );
    const effDx = driven?.posX ? 0 : localDelta.x;
    const effDy = driven?.posY ? 0 : localDelta.y;
    if (effDx === 0 && effDy === 0) continue;

    updates[snap.nodeId] = {
      ...snap.initRt,
      anchoredPosition: {
        x: roundFn(snap.initRt.anchoredPosition.x + effDx),
        y: roundFn(snap.initRt.anchoredPosition.y + effDy),
      },
    };
  }

  return updates;
}

/**
 * Computes Unity RectTool-style proportional multi-object resize transforms
 * from an initial combined group bounding box and cumulative pointer delta.
 *
 * - Keeps the opposite edge/corner of the combined group fixed.
 * - Scales each object's pivot offset from that stationary anchor AND its
 *   width/height proportionally (handling both point and stretch anchors,
 *   rotated nodes, non-identity parents, and LayoutGroup-driven axes).
 * - Optional `keepAspect` (Shift on corner handles) enforces uniform scaleX === scaleY.
 */
export function computeMultiResizeTransforms(
  snapshots: NodeTransformSnapshot[],
  initialGroupBounds: GroupCanvasBounds,
  handle: ResizeHandle,
  totalDxCanvas: number,
  totalDyCanvasYUp: number,
  options?: { keepAspect?: boolean; minNodeSize?: number }
): Record<string, RectTransformData> {
  const updates: Record<string, RectTransformData> = {};
  if (snapshots.length === 0) return updates;

  const minSize = options?.minNodeSize ?? 4;
  const touchesW = handle.includes('w');
  const touchesE = handle.includes('e');
  const touchesS = handle.includes('s');
  const touchesN = handle.includes('n');
  const touchesX = touchesW || touchesE;
  const touchesY = touchesS || touchesN;

  let newMinX = initialGroupBounds.minX;
  let newMaxX = initialGroupBounds.maxX;
  let newMinY = initialGroupBounds.minY;
  let newMaxY = initialGroupBounds.maxY;

  if (touchesW) {
    newMinX = Math.min(
      initialGroupBounds.maxX - minSize,
      initialGroupBounds.minX + totalDxCanvas
    );
  }
  if (touchesE) {
    newMaxX = Math.max(
      initialGroupBounds.minX + minSize,
      initialGroupBounds.maxX + totalDxCanvas
    );
  }
  if (touchesS) {
    newMinY = Math.min(
      initialGroupBounds.maxY - minSize,
      initialGroupBounds.minY + totalDyCanvasYUp
    );
  }
  if (touchesN) {
    newMaxY = Math.max(
      initialGroupBounds.minY + minSize,
      initialGroupBounds.maxY + totalDyCanvasYUp
    );
  }

  const newGroupW = Math.max(minSize, newMaxX - newMinX);
  const newGroupH = Math.max(minSize, newMaxY - newMinY);

  let scaleX =
    touchesX && initialGroupBounds.width > 1e-4
      ? newGroupW / initialGroupBounds.width
      : 1;
  let scaleY =
    touchesY && initialGroupBounds.height > 1e-4
      ? newGroupH / initialGroupBounds.height
      : 1;

  if (options?.keepAspect && touchesX && touchesY) {
    const uniform =
      Math.abs(scaleX - 1) >= Math.abs(scaleY - 1) ? scaleX : scaleY;
    const minScaleX =
      initialGroupBounds.width > 1e-4 ? minSize / initialGroupBounds.width : 1;
    const minScaleY =
      initialGroupBounds.height > 1e-4 ? minSize / initialGroupBounds.height : 1;
    const clampedUniform = Math.max(uniform, minScaleX, minScaleY);
    scaleX = clampedUniform;
    scaleY = clampedUniform;
  }

  const anchorX = touchesW ? initialGroupBounds.maxX : initialGroupBounds.minX;
  const anchorY = touchesS ? initialGroupBounds.maxY : initialGroupBounds.minY;

  for (const snap of snapshots) {
    const { initRt, initRect, parentMatrix } = snap;
    const driven = initRect.drivenBy;

    // 1. Scale pivot position relative to the stationary edge/corner
    const newCanvasPivotX = touchesX
      ? anchorX + (initRect.canvasPivot.x - anchorX) * scaleX
      : initRect.canvasPivot.x;
    const newCanvasPivotY = touchesY
      ? anchorY + (initRect.canvasPivot.y - anchorY) * scaleY
      : initRect.canvasPivot.y;

    const dPivotCanvasX = newCanvasPivotX - initRect.canvasPivot.x;
    const dPivotCanvasY = newCanvasPivotY - initRect.canvasPivot.y;
    const dPivotLocal = canvasDeltaToParentLocal(
      dPivotCanvasX,
      dPivotCanvasY,
      parentMatrix
    );

    const effPosDx = driven?.posX ? 0 : dPivotLocal.x;
    const effPosDy = driven?.posY ? 0 : dPivotLocal.y;

    // 2. Scale node local width/height (projecting along rotationZ if rotated)
    let localScaleX = scaleX;
    let localScaleY = scaleY;
    if (Math.abs(initRt.rotationZ) > 1e-3) {
      const rad = (initRt.rotationZ * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      localScaleX = Math.hypot(scaleX * cos, scaleY * sin);
      localScaleY = Math.hypot(scaleX * sin, scaleY * cos);
    }

    const nextW =
      touchesX || Math.abs(initRt.rotationZ) > 1e-3
        ? Math.max(minSize, initRect.width * localScaleX)
        : initRect.width;
    const nextH =
      touchesY || Math.abs(initRt.rotationZ) > 1e-3
        ? Math.max(minSize, initRect.height * localScaleY)
        : initRect.height;

    const dSizeX = driven?.width ? 0 : nextW - initRect.width;
    const dSizeY = driven?.height ? 0 : nextH - initRect.height;

    updates[snap.nodeId] = {
      ...initRt,
      anchoredPosition: {
        x: round4(initRt.anchoredPosition.x + effPosDx),
        y: round4(initRt.anchoredPosition.y + effPosDy),
      },
      sizeDelta: {
        x: round4(initRt.sizeDelta.x + dSizeX),
        y: round4(initRt.sizeDelta.y + dSizeY),
      },
    };
  }

  return updates;
}

/**
 * Computes Unity Center-mode multi-object rotation transforms:
 * - Each object updates `rotationZ` by `deltaDeg`.
 * - When rotating a group (or when `groupCenter` differs from the node's pivot),
 *   each object's canvas pivot orbits around `groupCenter` counter-clockwise in
 *   Canvas Y-up space, preserving relative spatial layout!
 */
export function computeMultiRotateTransforms(
  snapshots: NodeTransformSnapshot[],
  groupCenter: Vec2,
  deltaDeg: number
): Record<string, RectTransformData> {
  const updates: Record<string, RectTransformData> = {};
  if (snapshots.length === 0) return updates;

  const rad = (deltaDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const orbitAroundGroup = snapshots.length > 1;

  for (const snap of snapshots) {
    const { initRt, initRect, parentMatrix } = snap;
    const driven = initRect.drivenBy;

    let effPosDx = 0;
    let effPosDy = 0;

    if (orbitAroundGroup) {
      const rx = initRect.canvasPivot.x - groupCenter.x;
      const ry = initRect.canvasPivot.y - groupCenter.y;
      const newCanvasPivotX = groupCenter.x + (rx * cos - ry * sin);
      const newCanvasPivotY = groupCenter.y + (rx * sin + ry * cos);
      const dLocal = canvasDeltaToParentLocal(
        newCanvasPivotX - initRect.canvasPivot.x,
        newCanvasPivotY - initRect.canvasPivot.y,
        parentMatrix
      );
      effPosDx = driven?.posX ? 0 : dLocal.x;
      effPosDy = driven?.posY ? 0 : dLocal.y;
    }

    updates[snap.nodeId] = {
      ...initRt,
      anchoredPosition: {
        x: round4(initRt.anchoredPosition.x + effPosDx),
        y: round4(initRt.anchoredPosition.y + effPosDy),
      },
      rotationZ: normalizeAngle180(round2(initRt.rotationZ + deltaDeg)),
    };
  }

  return updates;
}
