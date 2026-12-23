import type { CanvasBoundsBox } from './figmaAlignment';

export interface CssBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface MeasureGuideLine {
  orientation: 'h' | 'v';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  distancePx: number;
  extension?: { x1: number; y1: number; x2: number; y2: number };
}

export interface EqualSpacingGuide {
  orientation: 'h' | 'v';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  gapPx: number;
}

export interface EqualSpacingSnapResult {
  dx: number | null;
  dy: number | null;
  guides: EqualSpacingGuide[];
}

export function canvasBoundsToCssBox(
  b: CanvasBoundsBox,
  canvasHeight: number
): CssBox {
  return {
    left: b.minX,
    right: b.maxX,
    top: canvasHeight - b.maxY,
    bottom: canvasHeight - b.minY,
  };
}

function isBoxInside(inner: CssBox, outer: CssBox): boolean {
  const eps = 0.5;
  return (
    inner.left >= outer.left - eps &&
    inner.right <= outer.right + eps &&
    inner.top >= outer.top - eps &&
    inner.bottom <= outer.bottom + eps
  );
}

/**
 * Computes Figma-style Alt-Hover Redline distance measurement lines (in CSS top-left canvas coords)
 * between the active selection bounding box and a target element (or parent container).
 */
export function computeMeasureGuides(
  selectionBounds: CanvasBoundsBox,
  targetBounds: CanvasBoundsBox,
  canvasHeight: number
): MeasureGuideLine[] {
  const sel = canvasBoundsToCssBox(selectionBounds, canvasHeight);
  const tgt = canvasBoundsToCssBox(targetBounds, canvasHeight);
  const lines: MeasureGuideLine[] = [];

  // Case 1: Selection inside target (e.g. measuring margins inside parent container)
  if (isBoxInside(sel, tgt) || isBoxInside(tgt, sel)) {
    const inner = isBoxInside(sel, tgt) ? sel : tgt;
    const outer = isBoxInside(sel, tgt) ? tgt : sel;
    const midX = (inner.left + inner.right) / 2;
    const midY = (inner.top + inner.bottom) / 2;

    const leftDist = Math.round(inner.left - outer.left);
    const rightDist = Math.round(outer.right - inner.right);
    const topDist = Math.round(inner.top - outer.top);
    const bottomDist = Math.round(outer.bottom - inner.bottom);

    if (leftDist > 0) {
      lines.push({
        orientation: 'h',
        x1: outer.left,
        y1: midY,
        x2: inner.left,
        y2: midY,
        distancePx: leftDist,
      });
    }
    if (rightDist > 0) {
      lines.push({
        orientation: 'h',
        x1: inner.right,
        y1: midY,
        x2: outer.right,
        y2: midY,
        distancePx: rightDist,
      });
    }
    if (topDist > 0) {
      lines.push({
        orientation: 'v',
        x1: midX,
        y1: outer.top,
        x2: midX,
        y2: inner.top,
        distancePx: topDist,
      });
    }
    if (bottomDist > 0) {
      lines.push({
        orientation: 'v',
        x1: midX,
        y1: inner.bottom,
        x2: midX,
        y2: outer.bottom,
        distancePx: bottomDist,
      });
    }
    return lines;
  }

  // Case 2: Separated or partially overlapping elements
  const selMidX = (sel.left + sel.right) / 2;
  const selMidY = (sel.top + sel.bottom) / 2;

  const yOverlapStart = Math.max(sel.top, tgt.top);
  const yOverlapEnd = Math.min(sel.bottom, tgt.bottom);
  const hasYOverlap = yOverlapEnd > yOverlapStart;
  const hLineY = hasYOverlap ? (yOverlapStart + yOverlapEnd) / 2 : selMidY;

  if (sel.right < tgt.left) {
    const dist = Math.round(tgt.left - sel.right);
    if (dist > 0) {
      lines.push({
        orientation: 'h',
        x1: sel.right,
        y1: hLineY,
        x2: tgt.left,
        y2: hLineY,
        distancePx: dist,
        extension: !hasYOverlap
          ? {
              x1: tgt.left,
              y1: hLineY,
              x2: tgt.left,
              y2: hLineY < tgt.top ? tgt.top : tgt.bottom,
            }
          : undefined,
      });
    }
  } else if (tgt.right < sel.left) {
    const dist = Math.round(sel.left - tgt.right);
    if (dist > 0) {
      lines.push({
        orientation: 'h',
        x1: tgt.right,
        y1: hLineY,
        x2: sel.left,
        y2: hLineY,
        distancePx: dist,
        extension: !hasYOverlap
          ? {
              x1: tgt.right,
              y1: hLineY,
              x2: tgt.right,
              y2: hLineY < tgt.top ? tgt.top : tgt.bottom,
            }
          : undefined,
      });
    }
  }

  const xOverlapStart = Math.max(sel.left, tgt.left);
  const xOverlapEnd = Math.min(sel.right, tgt.right);
  const hasXOverlap = xOverlapEnd > xOverlapStart;
  const vLineX = hasXOverlap ? (xOverlapStart + xOverlapEnd) / 2 : selMidX;

  if (sel.bottom < tgt.top) {
    const dist = Math.round(tgt.top - sel.bottom);
    if (dist > 0) {
      lines.push({
        orientation: 'v',
        x1: vLineX,
        y1: sel.bottom,
        x2: vLineX,
        y2: tgt.top,
        distancePx: dist,
        extension: !hasXOverlap
          ? {
              x1: vLineX,
              y1: tgt.top,
              x2: vLineX < tgt.left ? tgt.left : tgt.right,
              y2: tgt.top,
            }
          : undefined,
      });
    }
  } else if (tgt.bottom < sel.top) {
    const dist = Math.round(sel.top - tgt.bottom);
    if (dist > 0) {
      lines.push({
        orientation: 'v',
        x1: vLineX,
        y1: tgt.bottom,
        x2: vLineX,
        y2: sel.top,
        distancePx: dist,
        extension: !hasXOverlap
          ? {
              x1: vLineX,
              y1: tgt.bottom,
              x2: vLineX < tgt.left ? tgt.left : tgt.right,
              y2: tgt.bottom,
            }
          : undefined,
      });
    }
  }

  return lines;
}

/**
 * Detects Figma-style Smart Equal-Spacing snaps during drag:
 * - Equidistant between two siblings (A —[G]— Moving —[G]— B)
 * - Continuing an existing sibling gap rhythm (A —[G]— B —[G]— Moving or Moving —[G]— A —[G]— B)
 */
export function computeEqualSpacingSnap(
  moving: CssBox,
  siblings: CssBox[],
  thresholdPx: number
): EqualSpacingSnapResult {
  const movingW = moving.right - moving.left;
  const movingH = moving.bottom - moving.top;
  const guides: EqualSpacingGuide[] = [];
  let bestDx: number | null = null;
  let bestXGuides: EqualSpacingGuide[] = [];
  let bestDy: number | null = null;
  let bestYGuides: EqualSpacingGuide[] = [];

  // --- HORIZONTAL EQUAL SPACING (siblings overlapping vertically) ---
  const hSibs = siblings
    .filter((s) => Math.min(s.bottom, moving.bottom) - Math.max(s.top, moving.top) > 2)
    .sort((a, b) => a.left - b.left);

  if (hSibs.length >= 2) {
    // 1. Equidistant between immediate left and right siblings
    let nearestLeft: CssBox | null = null;
    let nearestRight: CssBox | null = null;
    for (const s of hSibs) {
      if (s.right <= moving.left + thresholdPx) {
        if (!nearestLeft || s.right > nearestLeft.right) nearestLeft = s;
      }
      if (s.left >= moving.right - thresholdPx) {
        if (!nearestRight || s.left < nearestRight.left) nearestRight = s;
      }
    }
    if (nearestLeft && nearestRight) {
      const gap = (nearestRight.left - nearestLeft.right - movingW) / 2;
      if (gap >= 0) {
        const targetLeft = nearestLeft.right + gap;
        const dx = targetLeft - moving.left;
        if (Math.abs(dx) <= thresholdPx) {
          const y1 =
            (Math.max(moving.top, nearestLeft.top) +
              Math.min(moving.bottom, nearestLeft.bottom)) /
            2;
          const y2 =
            (Math.max(moving.top, nearestRight.top) +
              Math.min(moving.bottom, nearestRight.bottom)) /
            2;
          bestDx = dx;
          bestXGuides = [
            {
              orientation: 'h',
              x1: nearestLeft.right,
              y1,
              x2: targetLeft,
              y2: y1,
              gapPx: Math.round(gap),
            },
            {
              orientation: 'h',
              x1: targetLeft + movingW,
              y1: y2,
              x2: nearestRight.left,
              y2,
              gapPx: Math.round(gap),
            },
          ];
        }
      }
    }

    // 2. Repeating an existing gap G between adjacent siblings (A —[G]— B —[G]— Moving)
    for (let i = 0; i < hSibs.length - 1; i++) {
      const a = hSibs[i];
      const b = hSibs[i + 1];
      const gap = b.left - a.right;
      if (gap < 0) continue;

      // Candidate to the right of B
      const rightTargetLeft = b.right + gap;
      const dxRight = rightTargetLeft - moving.left;
      if (
        Math.abs(dxRight) <= thresholdPx &&
        (bestDx === null || Math.abs(dxRight) < Math.abs(bestDx))
      ) {
        const yAB =
          (Math.max(a.top, b.top) + Math.min(a.bottom, b.bottom)) / 2;
        const yBM =
          (Math.max(b.top, moving.top) + Math.min(b.bottom, moving.bottom)) / 2;
        bestDx = dxRight;
        bestXGuides = [
          {
            orientation: 'h',
            x1: a.right,
            y1: yAB,
            x2: b.left,
            y2: yAB,
            gapPx: Math.round(gap),
          },
          {
            orientation: 'h',
            x1: b.right,
            y1: yBM,
            x2: rightTargetLeft,
            y2: yBM,
            gapPx: Math.round(gap),
          },
        ];
      }

      // Candidate to the left of A
      const leftTargetLeft = a.left - gap - movingW;
      const dxLeft = leftTargetLeft - moving.left;
      if (
        Math.abs(dxLeft) <= thresholdPx &&
        (bestDx === null || Math.abs(dxLeft) < Math.abs(bestDx))
      ) {
        const yAB =
          (Math.max(a.top, b.top) + Math.min(a.bottom, b.bottom)) / 2;
        const yMA =
          (Math.max(a.top, moving.top) + Math.min(a.bottom, moving.bottom)) / 2;
        bestDx = dxLeft;
        bestXGuides = [
          {
            orientation: 'h',
            x1: leftTargetLeft + movingW,
            y1: yMA,
            x2: a.left,
            y2: yMA,
            gapPx: Math.round(gap),
          },
          {
            orientation: 'h',
            x1: a.right,
            y1: yAB,
            x2: b.left,
            y2: yAB,
            gapPx: Math.round(gap),
          },
        ];
      }
    }
  }

  // --- VERTICAL EQUAL SPACING (siblings overlapping horizontally) ---
  const vSibs = siblings
    .filter((s) => Math.min(s.right, moving.right) - Math.max(s.left, moving.left) > 2)
    .sort((a, b) => a.top - b.top);

  if (vSibs.length >= 2) {
    let nearestAbove: CssBox | null = null;
    let nearestBelow: CssBox | null = null;
    for (const s of vSibs) {
      if (s.bottom <= moving.top + thresholdPx) {
        if (!nearestAbove || s.bottom > nearestAbove.bottom) nearestAbove = s;
      }
      if (s.top >= moving.bottom - thresholdPx) {
        if (!nearestBelow || s.top < nearestBelow.top) nearestBelow = s;
      }
    }
    if (nearestAbove && nearestBelow) {
      const gap = (nearestBelow.top - nearestAbove.bottom - movingH) / 2;
      if (gap >= 0) {
        const targetTop = nearestAbove.bottom + gap;
        const dy = targetTop - moving.top;
        if (Math.abs(dy) <= thresholdPx) {
          const x1 =
            (Math.max(moving.left, nearestAbove.left) +
              Math.min(moving.right, nearestAbove.right)) /
            2;
          const x2 =
            (Math.max(moving.left, nearestBelow.left) +
              Math.min(moving.right, nearestBelow.right)) /
            2;
          bestDy = dy;
          bestYGuides = [
            {
              orientation: 'v',
              x1,
              y1: nearestAbove.bottom,
              x2: x1,
              y2: targetTop,
              gapPx: Math.round(gap),
            },
            {
              orientation: 'v',
              x1: x2,
              y1: targetTop + movingH,
              x2,
              y2: nearestBelow.top,
              gapPx: Math.round(gap),
            },
          ];
        }
      }
    }

    for (let i = 0; i < vSibs.length - 1; i++) {
      const a = vSibs[i];
      const b = vSibs[i + 1];
      const gap = b.top - a.bottom;
      if (gap < 0) continue;

      const belowTargetTop = b.bottom + gap;
      const dyBelow = belowTargetTop - moving.top;
      if (
        Math.abs(dyBelow) <= thresholdPx &&
        (bestDy === null || Math.abs(dyBelow) < Math.abs(bestDy))
      ) {
        const xAB =
          (Math.max(a.left, b.left) + Math.min(a.right, b.right)) / 2;
        const xBM =
          (Math.max(b.left, moving.left) + Math.min(b.right, moving.right)) / 2;
        bestDy = dyBelow;
        bestYGuides = [
          {
            orientation: 'v',
            x1: xAB,
            y1: a.bottom,
            x2: xAB,
            y2: b.top,
            gapPx: Math.round(gap),
          },
          {
            orientation: 'v',
            x1: xBM,
            y1: b.bottom,
            x2: xBM,
            y2: belowTargetTop,
            gapPx: Math.round(gap),
          },
        ];
      }

      const aboveTargetTop = a.top - gap - movingH;
      const dyAbove = aboveTargetTop - moving.top;
      if (
        Math.abs(dyAbove) <= thresholdPx &&
        (bestDy === null || Math.abs(dyAbove) < Math.abs(bestDy))
      ) {
        const xAB =
          (Math.max(a.left, b.left) + Math.min(a.right, b.right)) / 2;
        const xMA =
          (Math.max(a.left, moving.left) + Math.min(a.right, moving.right)) / 2;
        bestDy = dyAbove;
        bestYGuides = [
          {
            orientation: 'v',
            x1: xMA,
            y1: aboveTargetTop + movingH,
            x2: xMA,
            y2: a.top,
            gapPx: Math.round(gap),
          },
          {
            orientation: 'v',
            x1: xAB,
            y1: a.bottom,
            x2: xAB,
            y2: b.top,
            gapPx: Math.round(gap),
          },
        ];
      }
    }
  }

  guides.push(...bestXGuides, ...bestYGuides);
  return { dx: bestDx, dy: bestDy, guides };
}
