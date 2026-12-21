import React, { useMemo, useState } from 'react';
import {
  EdgeLabelRenderer,
  EdgeProps,
  getSmoothStepPath,
  Position,
} from '@xyflow/react';
import type { AlternativeKind } from '@unity-ui-studio/schema';
import type { FlowViewMode } from '../../store/useStudioStore';

export interface FlowObstacleBox {
  id: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface FlowTransitionEdgeData extends Record<string, unknown> {
  flowViewMode: FlowViewMode;
  color: string;
  isPopup: boolean;
  isSelfLoop: boolean;
  isDimmed: boolean;
  isFocused: boolean;
  channelOffset: number;
  /** Distinct non-negative slot index (0, 1, 2...) so multiple detour/self-loop edges never collide on the same lane */
  detourSlot: number;
  sourceNodeId: string;
  targetNodeId: string;
  sourceNodeLeft: number;
  sourceNodeRight: number;
  sourceNodeTop: number;
  sourceNodeBottom: number;
  targetNodeTop: number;
  targetNodeBottom: number;
  obstacleBoxes?: FlowObstacleBox[];
  customLabel: string | null;
  defaultLabel: string;
  variantBadge: string | null;
  variantKind: AlternativeKind | null;
  buttonName: string | null;
  targetSummary: string;
  /** Whether the line originates directly on a button inside the miniature canvas preview */
  originatesOnButton: boolean;
}

interface Point {
  x: number;
  y: number;
}

/**
 * Builds an SVG path string with smooth quadratic rounded corners from orthogonal/polyline waypoints.
 */
function buildRoundedPath(rawPoints: Point[], radius = 12): string {
  // Collapse near-duplicate consecutive points
  const pts: Point[] = [];
  for (const p of rawPoints) {
    const last = pts[pts.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 0.5) {
      pts.push(p);
    }
  }
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
  if (pts.length === 2) {
    return `M ${pts[0].x} ${pts[0].y} L ${pts[1].x} ${pts[1].y}`;
  }

  // Drop collinear intermediate points
  const clean: Point[] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = clean[clean.length - 1];
    const b = pts[i];
    const c = pts[i + 1];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) > 0.5) {
      clean.push(b);
    }
  }
  clean.push(pts[pts.length - 1]);

  if (clean.length === 2) {
    return `M ${clean[0].x} ${clean[0].y} L ${clean[1].x} ${clean[1].y}`;
  }

  let d = `M ${clean[0].x} ${clean[0].y}`;
  for (let i = 1; i < clean.length - 1; i++) {
    const prev = clean[i - 1];
    const curr = clean[i];
    const next = clean[i + 1];

    const v1x = curr.x - prev.x;
    const v1y = curr.y - prev.y;
    const len1 = Math.hypot(v1x, v1y);

    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const len2 = Math.hypot(v2x, v2y);

    const r = Math.min(radius, len1 / 2, len2 / 2);
    if (r < 0.5 || len1 < 0.5 || len2 < 0.5) {
      d += ` L ${curr.x} ${curr.y}`;
      continue;
    }

    const p1x = curr.x - (v1x / len1) * r;
    const p1y = curr.y - (v1y / len1) * r;
    const p2x = curr.x + (v2x / len2) * r;
    const p2y = curr.y + (v2y / len2) * r;

    d += ` L ${p1x} ${p1y} Q ${curr.x} ${curr.y} ${p2x} ${p2y}`;
  }
  const end = clean[clean.length - 1];
  d += ` L ${end.x} ${end.y}`;
  return d;
}

function clamp(v: number, lo: number, hi: number): number {
  if (lo > hi) return (lo + hi) / 2;
  return Math.max(lo, Math.min(hi, v));
}

export const FlowTransitionEdge: React.FC<EdgeProps> = React.memo(({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerEnd,
  style,
  data,
  selected,
}) => {
  const [hovered, setHovered] = useState(false);
  const edgeData = (data ?? {}) as Partial<FlowTransitionEdgeData>;

  const flowViewMode: FlowViewMode = edgeData.flowViewMode ?? 'view';
  const color = edgeData.color ?? '#3b82f6';
  const isPopup = Boolean(edgeData.isPopup);
  const isSelfLoop = Boolean(edgeData.isSelfLoop);
  const isFocused = Boolean(edgeData.isFocused) || Boolean(selected);
  const isDimmed = Boolean(edgeData.isDimmed) && !hovered && !isFocused;
  const channelOffset = edgeData.channelOffset ?? 0;
  const detourSlot = Math.max(0, edgeData.detourSlot ?? 0);
  const detourStep = detourSlot * 14;

  const sourceNodeId = edgeData.sourceNodeId ?? '';
  const targetNodeId = edgeData.targetNodeId ?? '';
  const sourceNodeLeft = edgeData.sourceNodeLeft ?? sourceX - 248;
  const sourceNodeRight = edgeData.sourceNodeRight ?? sourceX;
  const sourceNodeTop = edgeData.sourceNodeTop ?? Math.min(sourceY, targetY) - 100;
  const sourceNodeBottom =
    edgeData.sourceNodeBottom ?? Math.max(sourceY, targetY) + 100;
  const targetNodeTop = edgeData.targetNodeTop ?? targetY - 100;
  const targetNodeBottom = edgeData.targetNodeBottom ?? targetY + 100;
  const obstacleBoxes = edgeData.obstacleBoxes ?? [];

  const originatesOnButton = Boolean(edgeData.originatesOnButton);

  // Memoize orthogonal obstacle-avoiding SVG path strictly on geometric inputs (decoupled from hover/focus/dim!)
  const { edgePath, labelX, labelY } = useMemo(() => {
    const findBlockingCards = (x1: number, x2: number, y: number, pad = 10) => {
    const loX = Math.min(x1, x2);
    const hiX = Math.max(x1, x2);
    return obstacleBoxes.filter(
      (b) =>
        b.id !== sourceNodeId &&
        b.id !== targetNodeId &&
        b.right + pad > loX &&
        b.left - pad < hiX &&
        y >= b.top - pad &&
        y <= b.bottom + pad
    );
  };

  // Helper: compute a clear horizontal routing lane above or below all cards between x1..x2
  const computeClearLaneY = (
    x1: number,
    x2: number,
    preferredY: number,
    includeEndpoints = false
  ) => {
    const loX = Math.min(x1, x2);
    const hiX = Math.max(x1, x2);
    const spanBoxes = obstacleBoxes.filter(
      (b) =>
        (includeEndpoints || (b.id !== sourceNodeId && b.id !== targetNodeId)) &&
        b.right + 12 > loX &&
        b.left - 12 < hiX
    );
    const minTop =
      spanBoxes.length > 0
        ? Math.min(
            ...spanBoxes.map((b) => b.top),
            includeEndpoints ? Math.min(sourceNodeTop, targetNodeTop) : Infinity
          )
        : Math.min(sourceNodeTop, targetNodeTop);
    const maxBottom =
      spanBoxes.length > 0
        ? Math.max(
            ...spanBoxes.map((b) => b.bottom),
            includeEndpoints
              ? Math.max(sourceNodeBottom, targetNodeBottom)
              : -Infinity
          )
        : Math.max(sourceNodeBottom, targetNodeBottom);

    const laneGap = 28 + detourStep;
    const aboveY = minTop - laneGap;
    const belowY = maxBottom + laneGap;
    return Math.abs(preferredY - aboveY) <= Math.abs(preferredY - belowY)
      ? aboveY
      : belowY;
  };

  let edgePath = '';
  let labelX = (sourceX + targetX) / 2;
  let labelY = (sourceY + targetY) / 2;

  if (isSelfLoop) {
    // Clean overhead loop for self-screen alternative/state transitions
    const outX = Math.max(sourceX, sourceNodeRight) + 26 + detourStep;
    const inX = Math.min(targetX, sourceNodeLeft) - 26 - detourStep;
    const topY = sourceNodeTop - 26 - detourStep;
    edgePath = buildRoundedPath(
      [
        { x: sourceX, y: sourceY },
        { x: outX, y: sourceY },
        { x: outX, y: topY },
        { x: inX, y: topY },
        { x: inX, y: targetY },
        { x: targetX, y: targetY },
      ],
      14
    );
    labelX = (outX + inX) / 2;
    labelY = topY;
  } else if (sourcePosition === Position.Left) {
    // Source exits to the LEFT (used in View mode when target card sits to the left of source)
    const exitX = Math.min(sourceX, sourceNodeLeft) - 24 - detourStep * 0.6;
    const entryX = targetX - 24 - detourStep * 0.6;
    if (
      Math.abs(sourceY - targetY) < 1 &&
      entryX >= exitX &&
      findBlockingCards(sourceX, targetX, sourceY).length === 0
    ) {
      edgePath = buildRoundedPath(
        [
          { x: sourceX, y: sourceY },
          { x: targetX, y: targetY },
        ],
        12
      );
      labelX = (sourceX + targetX) / 2;
      labelY = sourceY;
    } else {
      // Route neatly above or below ALL intermediate & endpoint cards so we enter target's left handle cleanly
      const laneY = computeClearLaneY(
        exitX,
        entryX,
        (sourceY + targetY) / 2,
        true
      );

      edgePath = buildRoundedPath(
        [
          { x: sourceX, y: sourceY },
          { x: exitX, y: sourceY },
          { x: exitX, y: laneY },
          { x: entryX, y: laneY },
          { x: entryX, y: targetY },
          { x: targetX, y: targetY },
        ],
        14
      );
      labelX = (exitX + entryX) / 2;
      labelY = laneY;
    }
  } else {
    // Standard Right -> Left edge
    const clearRightEdge =
      flowViewMode === 'view' && originatesOnButton
        ? Math.max(sourceX + 18, sourceNodeRight + 22)
        : sourceX + 20;

    if (targetX >= clearRightEdge + 18) {
      // Forward Left -> Right flow: bend strictly inside the open corridor outside the source card
      const minCorrX = clearRightEdge;
      const maxCorrX = targetX - 18;
      const baseMid = (minCorrX + maxCorrX) / 2;
      const corridorX = clamp(baseMid + channelOffset, minCorrX, maxCorrX);

      // Check whether either horizontal leg crosses an intermediate card (long multi-column edge)
      const blocksTopLeg = findBlockingCards(clearRightEdge, corridorX, sourceY);
      const blocksBottomLeg = findBlockingCards(corridorX, targetX - 10, targetY);
      const blocksVertical = obstacleBoxes.filter(
        (b) =>
          b.id !== sourceNodeId &&
          b.id !== targetNodeId &&
          corridorX >= b.left - 10 &&
          corridorX <= b.right + 10 &&
          Math.max(sourceY, targetY) >= b.top - 10 &&
          Math.min(sourceY, targetY) <= b.bottom + 10
      );

      if (
        blocksTopLeg.length > 0 ||
        blocksBottomLeg.length > 0 ||
        blocksVertical.length > 0
      ) {
        const exitX = clearRightEdge + Math.max(0, channelOffset * 0.5);
        const entryX = targetX - 24 - Math.max(0, -channelOffset * 0.5);
        const laneY = computeClearLaneY(
          exitX,
          entryX,
          (sourceY + targetY) / 2
        );
        edgePath = buildRoundedPath(
          [
            { x: sourceX, y: sourceY },
            { x: exitX, y: sourceY },
            { x: exitX, y: laneY },
            { x: entryX, y: laneY },
            { x: entryX, y: targetY },
            { x: targetX, y: targetY },
          ],
          14
        );
        labelX = (exitX + entryX) / 2;
        labelY = laneY;
      } else {
        edgePath = buildRoundedPath(
          [
            { x: sourceX, y: sourceY },
            { x: corridorX, y: sourceY },
            { x: corridorX, y: targetY },
            { x: targetX, y: targetY },
          ],
          12
        );
        labelX = corridorX;
        labelY = (sourceY + targetY) / 2;
      }
    } else if (flowViewMode === 'view' && originatesOnButton) {
      // Backward or vertically stacked edge in View mode: exit card horizontally first, then route via clear lane
      const exitX = clearRightEdge + 8 + detourStep * 0.6;
      const entryX = targetX - 24 - detourStep * 0.6;
      const laneY = computeClearLaneY(
        exitX,
        entryX,
        (sourceY + targetY) / 2,
        true
      );

      edgePath = buildRoundedPath(
        [
          { x: sourceX, y: sourceY },
          { x: exitX, y: sourceY },
          { x: exitX, y: laneY },
          { x: entryX, y: laneY },
          { x: entryX, y: targetY },
          { x: targetX, y: targetY },
        ],
        14
      );
      labelX = (exitX + entryX) / 2;
      labelY = laneY;
    } else {
      // Edit mode fallback for backward/stacked edges
      const [smoothPath, lx, ly] = getSmoothStepPath({
        sourceX,
        sourceY,
        sourcePosition,
        targetX,
        targetY,
        targetPosition,
        borderRadius: 12,
        offset: 24 + Math.abs(channelOffset) * 0.6,
      });
      edgePath = smoothPath;
      labelX = lx;
      labelY = ly;
    }
  }
    return { edgePath, labelX, labelY };
  }, [
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    isSelfLoop,
    channelOffset,
    detourStep,
    sourceNodeId,
    targetNodeId,
    sourceNodeLeft,
    sourceNodeRight,
    sourceNodeTop,
    sourceNodeBottom,
    targetNodeTop,
    targetNodeBottom,
    obstacleBoxes,
    flowViewMode,
    originatesOnButton,
  ]);

  const baseStrokeWidth = isFocused || hovered ? 3 : 2.2;
  const opacity = isDimmed ? 0.16 : 1;

  // Decide label text & visibility based on mode
  const customLabel = edgeData.customLabel ?? null;
  const variantBadge = edgeData.variantBadge ?? null;
  const defaultLabel = edgeData.defaultLabel ?? '';
  const buttonName = edgeData.buttonName ?? null;
  const targetSummary = edgeData.targetSummary ?? '';

  const showLabel =
    flowViewMode === 'edit'
      ? Boolean(customLabel || defaultLabel)
      : hovered || isFocused || Boolean(customLabel) || Boolean(variantBadge);

  let labelText = '';
  if (flowViewMode === 'edit') {
    labelText = customLabel || defaultLabel;
  } else if (hovered || isFocused) {
    if (customLabel) {
      labelText = buttonName ? `${buttonName} · ${customLabel}` : customLabel;
    } else if (buttonName && targetSummary) {
      labelText = `${buttonName} → ${targetSummary}`;
    } else {
      labelText = defaultLabel || targetSummary;
    }
  } else if (customLabel) {
    labelText = customLabel;
  } else if (variantBadge) {
    labelText = variantBadge;
  }

  return (
    <g
      style={{ opacity, transition: 'opacity 140ms ease' }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {/* Subtle dark halo casing so lines crossing over previews or other lines stay legible */}
      <path
        d={edgePath}
        fill="none"
        stroke="rgba(16, 17, 22, 0.85)"
        strokeWidth={baseStrokeWidth + 3.4}
        strokeLinecap="round"
        strokeLinejoin="round"
        pointerEvents="none"
      />

      {/* Primary visible edge stroke */}
      <path
        id={id}
        d={edgePath}
        fill="none"
        stroke={color}
        strokeWidth={baseStrokeWidth}
        strokeDasharray={isPopup ? '6 4' : undefined}
        strokeLinecap="round"
        strokeLinejoin="round"
        markerEnd={markerEnd}
        className={
          (edgeData.isPopup || edgeData.variantBadge) && (hovered || isFocused)
            ? 'react-flow__edge-path animated'
            : 'react-flow__edge-path'
        }
        style={{
          ...style,
          stroke: color,
          strokeWidth: baseStrokeWidth,
          strokeDasharray: isPopup ? '6 4' : undefined,
        }}
      />

      {/* Crisp visual origin pin when starting directly from a button inside the preview */}
      {flowViewMode === 'view' && originatesOnButton && (
        <circle
          cx={sourceX}
          cy={sourceY}
          r={hovered || isFocused ? 4.5 : 3.5}
          fill={color}
          stroke="#14151a"
          strokeWidth={1.6}
          pointerEvents="none"
        />
      )}

      {/* Wide invisible hit area for easy hover & click selection */}
      <path
        d={edgePath}
        fill="none"
        stroke="transparent"
        strokeWidth={16}
        className="react-flow__edge-interaction"
        style={{ cursor: 'pointer' }}
      />

      {showLabel && labelText && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: 'none',
              opacity,
              zIndex: hovered || isFocused ? 2600 : 2100,
            }}
            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold whitespace-nowrap border shadow-md transition-opacity ${
              hovered || isFocused
                ? 'bg-[#121319] text-zinc-50 border-zinc-500/80'
                : edgeData.variantKind === 'state' && !customLabel && flowViewMode === 'view'
                  ? 'bg-cyan-950/90 text-cyan-200 border-cyan-500/50'
                  : edgeData.variantKind === 'visual' && !customLabel && flowViewMode === 'view'
                    ? 'bg-purple-950/90 text-purple-200 border-purple-500/50'
                    : edgeData.variantKind === 'standalone' && !customLabel && flowViewMode === 'view'
                      ? 'bg-amber-950/90 text-amber-200 border-amber-500/50'
                      : 'bg-[#18181b]/92 text-zinc-100 border-zinc-700/80'
            }`}
          >
            <span
              className="inline-block w-1.5 h-1.5 rounded-full mr-1 align-middle"
              style={{ backgroundColor: color }}
            />
            <span className="align-middle">{labelText}</span>
          </div>
        </EdgeLabelRenderer>
      )}
    </g>
  );
});
