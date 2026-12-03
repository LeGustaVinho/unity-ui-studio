import { RectTransformData, UINode, Vec2 } from '@unity-ui-studio/schema';
import {
  hasAnyLayoutComponent,
  LayoutResolveOptions,
  solveUnityLayoutTree,
} from './unityLayoutSolver.js';

export interface DrivenRectInfo {
  sourceNodeId: string;
  componentType: string;
  posX?: boolean;
  posY?: boolean;
  width?: boolean;
  height?: boolean;
  anchors?: boolean;
}

/**
 * 2D affine matrix in canonical Unity Canvas Y-up space:
 * | a  c  tx |
 * | b  d  ty |
 * | 0  0   1 |
 */
export interface Matrix2D {
  a: number;
  b: number;
  c: number;
  d: number;
  tx: number;
  ty: number;
}

export interface StretchOffsets {
  left: number;
  right: number;
  bottom: number;
  top: number;
}

export interface ComputedRect {
  nodeId: string;
  /** Parent rect dimensions used for this computation */
  parentWidth: number;
  parentHeight: number;
  /** Exact Unity RectTransform.rect dimensions in Canvas units */
  width: number;
  height: number;
  /** Anchor box bounds in parent bottom-left Y-up coordinates */
  anchorLeft: number;
  anchorRight: number;
  anchorBottom: number;
  anchorTop: number;
  /** Pivot point position relative to parent bottom-left (Y-up) */
  pivotInParent: Vec2;
  /** Rect bounds in parent bottom-left Y-up coordinates (before local rotation/scale) */
  left: number;
  right: number;
  bottom: number;
  top: number;
  /** Unity RectTransform.offsetMin / offsetMax */
  offsetMin: Vec2;
  offsetMax: Vec2;
  /** Unity Inspector stretch values (Left, Right, Top, Bottom) */
  stretchOffsets: StretchOffsets;
  /** Whether X or Y axes are stretched (anchorMin !== anchorMax) */
  isStretchedX: boolean;
  isStretchedY: boolean;
  /** Transform from this node's local space (origin at bottom-left, Y-up) to Canvas bottom-left Y-up space */
  localToCanvas: Matrix2D;
  /** Pivot position in Canvas bottom-left Y-up coordinates */
  canvasPivot: Vec2;
  /** 4 corners in Canvas bottom-left Y-up coordinates: [BL, TL, TR, BR] matching RectTransform.GetWorldCorners */
  worldCorners: [Vec2, Vec2, Vec2, Vec2];
  /** Axis-aligned bounding box in Canvas bottom-left Y-up space */
  canvasBounds: {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    width: number;
    height: number;
  };
  /** CSS top-left Y-down rectangle relative to parent (for unrotated CSS positioning) */
  cssInParent: {
    left: number;
    top: number;
    width: number;
    height: number;
  };
  /** Accumulated CanvasGroup alpha */
  effectiveAlpha: number;
  /** Effective active state in hierarchy */
  activeInHierarchy: boolean;
  /** Present when driven by a parent LayoutGroup, ContentSizeFitter, or AspectRatioFitter */
  drivenBy?: DrivenRectInfo;
}

export const IDENTITY_MATRIX: Matrix2D = {
  a: 1,
  b: 0,
  c: 0,
  d: 1,
  tx: 0,
  ty: 0,
};

export function multiplyMatrix(m1: Matrix2D, m2: Matrix2D): Matrix2D {
  return {
    a: m1.a * m2.a + m1.c * m2.b,
    b: m1.b * m2.a + m1.d * m2.b,
    c: m1.a * m2.c + m1.c * m2.d,
    d: m1.b * m2.c + m1.d * m2.d,
    tx: m1.a * m2.tx + m1.c * m2.ty + m1.tx,
    ty: m1.b * m2.tx + m1.d * m2.ty + m1.ty,
  };
}

export function invertMatrix(m: Matrix2D): Matrix2D {
  const det = m.a * m.d - m.b * m.c;
  if (Math.abs(det) < 1e-10) {
    return IDENTITY_MATRIX;
  }
  const invDet = 1 / det;
  return {
    a: m.d * invDet,
    b: -m.b * invDet,
    c: -m.c * invDet,
    d: m.a * invDet,
    tx: (m.c * m.ty - m.d * m.tx) * invDet,
    ty: (m.b * m.tx - m.a * m.ty) * invDet,
  };
}

export function applyMatrix(m: Matrix2D, p: Vec2): Vec2 {
  return {
    x: m.a * p.x + m.c * p.y + m.tx,
    y: m.b * p.x + m.d * p.y + m.ty,
  };
}

export function isAxisStretched(min: number, max: number): boolean {
  return Math.abs(max - min) > 1e-5;
}

/**
 * Exact Unity RectTransform stretch offsets calculation from anchoredPosition + sizeDelta.
 */
export function getStretchOffsets(rt: RectTransformData): StretchOffsets {
  const offsetMinX = rt.anchoredPosition.x - rt.sizeDelta.x * rt.pivot.x;
  const offsetMaxX = rt.anchoredPosition.x + rt.sizeDelta.x * (1 - rt.pivot.x);
  const offsetMinY = rt.anchoredPosition.y - rt.sizeDelta.y * rt.pivot.y;
  const offsetMaxY = rt.anchoredPosition.y + rt.sizeDelta.y * (1 - rt.pivot.y);
  return {
    left: offsetMinX,
    right: -offsetMaxX,
    bottom: offsetMinY,
    top: -offsetMaxY,
  };
}

/**
 * Exact inverse: converts Unity Inspector Left/Right/Top/Bottom into anchoredPosition + sizeDelta.
 */
export function applyStretchOffsets(
  rt: RectTransformData,
  partial: Partial<StretchOffsets>
): RectTransformData {
  const current = getStretchOffsets(rt);
  const left = partial.left ?? current.left;
  const right = partial.right ?? current.right;
  const bottom = partial.bottom ?? current.bottom;
  const top = partial.top ?? current.top;

  const offsetMinX = left;
  const offsetMaxX = -right;
  const offsetMinY = bottom;
  const offsetMaxY = -top;

  const sizeDeltaX = offsetMaxX - offsetMinX;
  const sizeDeltaY = offsetMaxY - offsetMinY;
  const anchoredPosX = offsetMinX + sizeDeltaX * rt.pivot.x;
  const anchoredPosY = offsetMinY + sizeDeltaY * rt.pivot.y;

  return {
    ...rt,
    anchoredPosition: { x: anchoredPosX, y: anchoredPosY },
    sizeDelta: { x: sizeDeltaX, y: sizeDeltaY },
  };
}

export function computeSingleRectTransform(
  nodeId: string,
  rt: RectTransformData,
  parentWidth: number,
  parentHeight: number,
  parentLocalToCanvas: Matrix2D = IDENTITY_MATRIX,
  effectiveAlpha = 1,
  activeInHierarchy = true
): ComputedRect {
  const anchorLeft = rt.anchorMin.x * parentWidth;
  const anchorRight = rt.anchorMax.x * parentWidth;
  const anchorBottom = rt.anchorMin.y * parentHeight;
  const anchorTop = rt.anchorMax.y * parentHeight;

  const width = anchorRight - anchorLeft + rt.sizeDelta.x;
  const height = anchorTop - anchorBottom + rt.sizeDelta.y;

  const anchorRefX = anchorLeft + (anchorRight - anchorLeft) * rt.pivot.x;
  const anchorRefY = anchorBottom + (anchorTop - anchorBottom) * rt.pivot.y;

  const pivotInParentX = anchorRefX + rt.anchoredPosition.x;
  const pivotInParentY = anchorRefY + rt.anchoredPosition.y;

  const left = pivotInParentX - width * rt.pivot.x;
  const bottom = pivotInParentY - height * rt.pivot.y;
  const right = left + width;
  const top = bottom + height;

  const offsetMin: Vec2 = {
    x: rt.anchoredPosition.x - rt.sizeDelta.x * rt.pivot.x,
    y: rt.anchoredPosition.y - rt.sizeDelta.y * rt.pivot.y,
  };
  const offsetMax: Vec2 = {
    x: rt.anchoredPosition.x + rt.sizeDelta.x * (1 - rt.pivot.x),
    y: rt.anchoredPosition.y + rt.sizeDelta.y * (1 - rt.pivot.y),
  };

  // Build local-to-parent matrix:
  // A point (lx, ly) in child's local space (origin at child bottom-left) transforms as:
  // 1) translate by (-width*pivot.x, -height*pivot.y) so pivot is at (0,0)
  // 2) scale by (scale.x, scale.y)
  // 3) rotate by rotationZ (counter-clockwise in Y-up space, matching Unity!)
  // 4) translate to (pivotInParentX, pivotInParentY)
  const rad = (rt.rotationZ * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const sx = rt.scale.x;
  const sy = rt.scale.y;

  const pxLocal = width * rt.pivot.x;
  const pyLocal = height * rt.pivot.y;

  // R * S
  const a = cos * sx;
  const b = sin * sx;
  const c = -sin * sy;
  const d = cos * sy;

  // T(pivotInParent) * R * S * T(-pivotLocal)
  const tx = pivotInParentX - (a * pxLocal + c * pyLocal);
  const ty = pivotInParentY - (b * pxLocal + d * pyLocal);

  const localToParent: Matrix2D = { a, b, c, d, tx, ty };
  const localToCanvas = multiplyMatrix(parentLocalToCanvas, localToParent);

  const bl = applyMatrix(localToCanvas, { x: 0, y: 0 });
  const tl = applyMatrix(localToCanvas, { x: 0, y: height });
  const tr = applyMatrix(localToCanvas, { x: width, y: height });
  const br = applyMatrix(localToCanvas, { x: width, y: 0 });

  const canvasPivot = applyMatrix(localToCanvas, { x: pxLocal, y: pyLocal });

  const xs = [bl.x, tl.x, tr.x, br.x];
  const ys = [bl.y, tl.y, tr.y, br.y];
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);

  return {
    nodeId,
    parentWidth,
    parentHeight,
    width,
    height,
    anchorLeft,
    anchorRight,
    anchorBottom,
    anchorTop,
    pivotInParent: { x: pivotInParentX, y: pivotInParentY },
    left,
    right,
    bottom,
    top,
    offsetMin,
    offsetMax,
    stretchOffsets: {
      left: offsetMin.x,
      right: -offsetMax.x,
      bottom: offsetMin.y,
      top: -offsetMax.y,
    },
    isStretchedX: isAxisStretched(rt.anchorMin.x, rt.anchorMax.x),
    isStretchedY: isAxisStretched(rt.anchorMin.y, rt.anchorMax.y),
    localToCanvas,
    canvasPivot,
    worldCorners: [bl, tl, tr, br],
    canvasBounds: {
      minX,
      minY,
      maxX,
      maxY,
      width: maxX - minX,
      height: maxY - minY,
    },
    cssInParent: {
      left,
      top: parentHeight - top,
      width,
      height,
    },
    effectiveAlpha,
    activeInHierarchy,
  };
}

/**
 * Unity zeroes out anchorMin/anchorMax/sizeDelta/scale on root Canvas prefabs
 * because CanvasScaler drives them dynamically at runtime. For Web Editor layout
 * and rendering, treat such Unity-driven Canvas nodes as full-stretch scale(1,1)
 * without mutating the underlying serialized rectTransform (preserving lossless round-trip).
 */
export function getEffectiveRectTransformForLayout(
  node: UINode
): RectTransformData {
  const rt = node.rectTransform;
  const hasCanvas = node.components.some((c) => c.type === 'Canvas');
  if (hasCanvas) {
    const isZeroScale =
      Math.abs(rt.scale.x) < 1e-5 && Math.abs(rt.scale.y) < 1e-5;
    const isZeroRect =
      Math.abs(rt.anchorMin.x) < 1e-5 &&
      Math.abs(rt.anchorMin.y) < 1e-5 &&
      Math.abs(rt.anchorMax.x) < 1e-5 &&
      Math.abs(rt.anchorMax.y) < 1e-5 &&
      Math.abs(rt.sizeDelta.x) < 1e-5 &&
      Math.abs(rt.sizeDelta.y) < 1e-5;
    if (isZeroScale || isZeroRect) {
      return {
        anchorMin: { x: 0, y: 0 },
        anchorMax: { x: 1, y: 1 },
        anchoredPosition: { x: 0, y: 0 },
        sizeDelta: { x: 0, y: 0 },
        pivot: { x: 0.5, y: 0.5 },
        rotationZ: rt.rotationZ,
        scale: { x: 1, y: 1 },
      };
    }
  }
  return rt;
}

/**
 * Resolves the complete layout tree for a Screen, Popup, or Prefab root against a Canvas size.
 * Automatically executes the exact 4-pass Unity LayoutRebuilder solver whenever any
 * LayoutGroup, LayoutElement, ContentSizeFitter, or AspectRatioFitter is active in the tree.
 */
export function resolveTreeLayout(
  rootNodeId: string,
  nodes: Record<string, UINode>,
  canvasSize: Vec2,
  options?: LayoutResolveOptions
): Record<string, ComputedRect> {
  if (hasAnyLayoutComponent(nodes)) {
    return solveUnityLayoutTree(rootNodeId, nodes, canvasSize, options);
  }

  const result: Record<string, ComputedRect> = {};

  function walk(
    nodeId: string,
    parentW: number,
    parentH: number,
    parentMatrix: Matrix2D,
    parentAlpha: number,
    parentActive: boolean
  ) {
    const node = nodes[nodeId];
    if (!node) return;

    const activeInHierarchy = parentActive && node.active;
    let alpha = parentAlpha;
    for (const comp of node.components) {
      if (comp.type === 'CanvasGroup' && comp.enabled) {
        alpha = comp.ignoreParentGroups ? comp.alpha : alpha * comp.alpha;
      }
    }

    const computed = computeSingleRectTransform(
      nodeId,
      getEffectiveRectTransformForLayout(node),
      parentW,
      parentH,
      parentMatrix,
      alpha,
      activeInHierarchy
    );
    result[nodeId] = computed;

    for (const childId of node.childrenIds) {
      walk(
        childId,
        computed.width,
        computed.height,
        computed.localToCanvas,
        alpha,
        activeInHierarchy
      );
    }
  }

  walk(rootNodeId, canvasSize.x, canvasSize.y, IDENTITY_MATRIX, 1, true);
  return result;
}

/**
 * Converts a point from Canvas bottom-left Y-up space to CSS top-left Y-down space.
 */
export function canvasYUpToCssYDown(point: Vec2, canvasHeight: number): Vec2 {
  return { x: point.x, y: canvasHeight - point.y };
}

/**
 * Converts a point from CSS top-left Y-down space to Canvas bottom-left Y-up space.
 */
export function cssYDownToCanvasYUp(point: Vec2, canvasHeight: number): Vec2 {
  return { x: point.x, y: canvasHeight - point.y };
}
