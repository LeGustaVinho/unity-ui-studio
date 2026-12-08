import type {
  CommentCategory,
  ScreenComment,
  ScreenDocument,
  UINode,
  UIStudioProject,
  Vec2,
} from '@unity-ui-studio/schema';
import type { ComputedRect } from '@unity-ui-studio/layout-engine';
import type { SupportedLocale, TranslationKey } from '../i18n';

export const COMMENT_CATEGORIES: CommentCategory[] = [
  'note',
  'spec',
  'fix',
  'question',
];

export interface CommentCategoryStyle {
  hex: string;
  pinBgClass: string;
  pinBorderClass: string;
  badgeClass: string;
  activeChipClass: string;
  labelKey: TranslationKey;
}

export const COMMENT_CATEGORY_STYLES: Record<
  CommentCategory,
  CommentCategoryStyle
> = {
  note: {
    hex: '#3b82f6',
    pinBgClass: 'bg-blue-500',
    pinBorderClass: 'border-blue-300',
    badgeClass: 'bg-blue-500/20 text-blue-200 border-blue-500/45',
    activeChipClass: 'bg-blue-600/30 text-blue-100 border-blue-400/70',
    labelKey: 'comments.category.note',
  },
  spec: {
    hex: '#a855f7',
    pinBgClass: 'bg-purple-500',
    pinBorderClass: 'border-purple-300',
    badgeClass: 'bg-purple-500/20 text-purple-200 border-purple-500/45',
    activeChipClass: 'bg-purple-600/30 text-purple-100 border-purple-400/70',
    labelKey: 'comments.category.spec',
  },
  fix: {
    hex: '#f59e0b',
    pinBgClass: 'bg-amber-500',
    pinBorderClass: 'border-amber-200',
    badgeClass: 'bg-amber-500/20 text-amber-200 border-amber-500/45',
    activeChipClass: 'bg-amber-600/30 text-amber-100 border-amber-400/70',
    labelKey: 'comments.category.fix',
  },
  question: {
    hex: '#ec4899',
    pinBgClass: 'bg-pink-500',
    pinBorderClass: 'border-pink-200',
    badgeClass: 'bg-pink-500/20 text-pink-200 border-pink-500/45',
    activeChipClass: 'bg-pink-600/30 text-pink-100 border-pink-400/70',
    labelKey: 'comments.category.question',
  },
};

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}

function round4(v: number): number {
  return Math.round(v * 10000) / 10000;
}

export interface ResolvedCommentPoint {
  /** CSS top-left X coordinate inside the simulated Unity canvas frame */
  x: number;
  /** CSS top-left Y coordinate inside the simulated Unity canvas frame */
  y: number;
  /** True if currently anchored to an existing, laid-out UI node */
  anchoredToNode: boolean;
  /** True if comment still references a nodeId that is missing from layout */
  nodeMissing: boolean;
}

/**
 * Resolves a ScreenComment's pin coordinates in CSS top-left canvas space.
 * - If anchored to a laid-out UI element, interpolates inside that element's canvasBounds.
 * - Otherwise falls back to normalized canvas coordinates (`fallbackCanvasPosition` or `position`).
 */
export function resolveCommentCanvasPoint(
  comment: Pick<ScreenComment, 'nodeId' | 'position' | 'fallbackCanvasPosition'>,
  layout: Record<string, ComputedRect>,
  canvasWidth: number,
  canvasHeight: number
): ResolvedCommentPoint {
  const safeW = Math.max(1, canvasWidth);
  const safeH = Math.max(1, canvasHeight);

  if (comment.nodeId) {
    const rect = layout[comment.nodeId];
    if (rect) {
      const b = rect.canvasBounds;
      const top = safeH - b.maxY;
      return {
        x: b.minX + comment.position.x * b.width,
        y: top + comment.position.y * b.height,
        anchoredToNode: true,
        nodeMissing: false,
      };
    }

    const fb = comment.fallbackCanvasPosition ?? { x: 0.5, y: 0.5 };
    return {
      x: clamp(fb.x, -0.05, 1.05) * safeW,
      y: clamp(fb.y, -0.05, 1.05) * safeH,
      anchoredToNode: false,
      nodeMissing: true,
    };
  }

  return {
    x: clamp(comment.position.x, -0.05, 1.05) * safeW,
    y: clamp(comment.position.y, -0.05, 1.05) * safeH,
    anchoredToNode: false,
    nodeMissing: false,
  };
}

/**
 * Converts a canvas CSS top-left click/drop coordinate into normalized storage coordinates
 * (element-relative when `nodeId` is provided and present in layout, otherwise canvas-relative),
 * plus a normalized canvas fallback coordinate.
 */
export function computePinPlacement(params: {
  canvasCssX: number;
  canvasCssY: number;
  nodeId: string | null;
  layout: Record<string, ComputedRect>;
  canvasWidth: number;
  canvasHeight: number;
}): { position: Vec2; fallbackCanvasPosition: Vec2 } {
  const safeW = Math.max(1, params.canvasWidth);
  const safeH = Math.max(1, params.canvasHeight);

  const fallbackCanvasPosition: Vec2 = {
    x: round4(clamp(params.canvasCssX / safeW, 0, 1)),
    y: round4(clamp(params.canvasCssY / safeH, 0, 1)),
  };

  if (params.nodeId && params.layout[params.nodeId]) {
    const b = params.layout[params.nodeId].canvasBounds;
    const top = safeH - b.maxY;
    const normX = b.width > 0.5 ? (params.canvasCssX - b.minX) / b.width : 0.5;
    const normY = b.height > 0.5 ? (params.canvasCssY - top) / b.height : 0.5;
    return {
      position: {
        x: round4(clamp(normX, -0.25, 1.25)),
        y: round4(clamp(normY, -0.25, 1.25)),
      },
      fallbackCanvasPosition,
    };
  }

  return {
    position: fallbackCanvasPosition,
    fallbackCanvasPosition,
  };
}

/**
 * Walks the active node tree in reverse Unity draw order (front-most child first)
 * to determine which UI element sits under a canvas CSS top-left point.
 * Optionally skips the root node (so clicking empty canvas space pins to the screen/popup itself).
 */
export function hitTestNodeForComment(params: {
  canvasCssX: number;
  canvasCssY: number;
  rootNodeId: string | null;
  nodes: Record<string, UINode>;
  layout: Record<string, ComputedRect>;
  canvasHeight: number;
  skipRoot?: boolean;
}): string | null {
  const {
    canvasCssX,
    canvasCssY,
    rootNodeId,
    nodes,
    layout,
    canvasHeight,
    skipRoot = true,
  } = params;
  if (!rootNodeId || !nodes[rootNodeId]) return null;

  const visit = (nodeId: string): string | null => {
    const node = nodes[nodeId];
    if (!node || !node.active) return null;

    // Front-most children are rendered last, so test in reverse order
    for (let i = node.childrenIds.length - 1; i >= 0; i--) {
      const hitChild = visit(node.childrenIds[i]);
      if (hitChild) return hitChild;
    }

    if (skipRoot && nodeId === rootNodeId) return null;

    const rect = layout[nodeId];
    if (!rect) return null;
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
      return nodeId;
    }
    return null;
  };

  return visit(rootNodeId);
}

/**
 * Returns comments belonging to a specific Screen/Popup view (Default when `alternativeId` is null/undefined).
 */
export function getCommentsForScreenView(
  screen: ScreenDocument | null | undefined,
  alternativeId: string | null | undefined
): ScreenComment[] {
  if (!screen?.comments || screen.comments.length === 0) return [];
  const normAlt = alternativeId || null;
  return screen.comments.filter((c) => (c.alternativeId || null) === normAlt);
}

/**
 * Counts open (unresolved) comments on a screen — either across all views (`alternativeId === undefined`)
 * or for a specific view (`null` = Default, string = specific Alternative/State).
 */
export function countOpenComments(
  screen: ScreenDocument | null | undefined,
  alternativeId?: string | null
): number {
  if (!screen?.comments || screen.comments.length === 0) return 0;
  if (alternativeId === undefined) {
    return screen.comments.reduce((acc, c) => acc + (c.resolved ? 0 : 1), 0);
  }
  const normAlt = alternativeId || null;
  return screen.comments.reduce(
    (acc, c) =>
      acc + (!c.resolved && (c.alternativeId || null) === normAlt ? 1 : 0),
    0
  );
}

/**
 * Counts open comments attached to a specific UINode within a screen view.
 */
export function countOpenCommentsForNode(
  screen: ScreenDocument | null | undefined,
  alternativeId: string | null | undefined,
  nodeId: string
): number {
  if (!screen?.comments || screen.comments.length === 0) return 0;
  const normAlt = alternativeId || null;
  return screen.comments.reduce(
    (acc, c) =>
      acc +
      (!c.resolved &&
      (c.alternativeId || null) === normAlt &&
      c.nodeId === nodeId
        ? 1
        : 0),
    0
  );
}

/**
 * Counts total open comments across the entire project.
 */
export function countProjectOpenComments(project: UIStudioProject): number {
  let total = 0;
  for (const sc of Object.values(project.screens)) {
    total += countOpenComments(sc);
  }
  return total;
}

/**
 * Clamps a floating popover's top-left stage position so it stays cleanly inside the stage viewport.
 */
export function clampPopoverToStage(params: {
  anchorX: number;
  anchorY: number;
  popoverWidth: number;
  popoverHeight: number;
  stageWidth: number;
  stageHeight: number;
  offsetX?: number;
  margin?: number;
}): { left: number; top: number } {
  const {
    anchorX,
    anchorY,
    popoverWidth,
    popoverHeight,
    stageWidth,
    stageHeight,
    offsetX = 22,
    margin = 12,
  } = params;

  // Prefer placing to the right of the pin; flip left if not enough room
  let left = anchorX + offsetX;
  if (left + popoverWidth + margin > stageWidth) {
    left = anchorX - popoverWidth - offsetX;
  }
  left = clamp(left, margin, Math.max(margin, stageWidth - popoverWidth - margin));

  // Align slightly above the pin vertically and clamp inside stage
  let top = anchorY - 40;
  top = clamp(top, margin, Math.max(margin, stageHeight - popoverHeight - margin));

  return { left: Math.round(left), top: Math.round(top) };
}

/**
 * Formats an ISO timestamp for compact display in comment cards and thread popovers.
 */
export function formatCommentTimestamp(
  iso: string,
  locale: SupportedLocale
): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const localeTag = locale === 'pt' ? 'pt-BR' : locale === 'es' ? 'es-ES' : 'en-US';
  try {
    return new Intl.DateTimeFormat(localeTag, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}
