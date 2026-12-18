import React, { useState } from 'react';
import type {
  ScreenComment,
  ScreenDocument,
  UINode,
} from '@unity-ui-studio/schema';
import type { ComputedRect } from '@unity-ui-studio/layout-engine';
import { Check, MessageCircle } from 'lucide-react';
import {
  COMMENT_CATEGORY_STYLES,
  hitTestNodeForComment,
  resolveCommentCanvasPoint,
} from '../../utils/comments';
import { useI18n } from '../../i18n';

export interface DraftCommentPin {
  canvasCssX: number;
  canvasCssY: number;
  nodeId: string | null;
  nodeName?: string;
}

interface DraggingPinState {
  commentId: string;
  canvasCssX: number;
  canvasCssY: number;
  hoveredNodeId: string | null;
}

interface CommentCanvasOverlayProps {
  screen: ScreenDocument;
  comments: ScreenComment[];
  nodes: Record<string, UINode>;
  layout: Record<string, ComputedRect>;
  rootNodeId: string | null;
  canvasWidth: number;
  canvasHeight: number;
  zoom: number;
  activeToolIsComment: boolean;
  activeCommentId: string | null;
  hoveredCommentId: string | null;
  hoverTargetNodeId: string | null;
  draftPin: DraftCommentPin | null;
  canvasFrameRef: React.RefObject<HTMLDivElement | null>;
  onSelectComment: (commentId: string) => void;
  onHoverComment: (commentId: string | null) => void;
  onCommentContextMenu?: (e: React.MouseEvent, comment: ScreenComment) => void;
  onMoveComment: (
    commentId: string,
    canvasCssX: number,
    canvasCssY: number,
    targetNodeId: string | null,
    targetNodeName?: string
  ) => void;
}

export const CommentCanvasOverlay: React.FC<CommentCanvasOverlayProps> = React.memo(({
  screen,
  comments,
  nodes,
  layout,
  rootNodeId,
  canvasWidth,
  canvasHeight,
  zoom,
  activeToolIsComment,
  activeCommentId,
  hoveredCommentId,
  hoverTargetNodeId,
  draftPin,
  canvasFrameRef,
  onSelectComment,
  onHoverComment,
  onCommentContextMenu,
  onMoveComment,
}) => {
  const { t } = useI18n();
  const [dragging, setDragging] = useState<DraggingPinState | null>(null);

  const invZoom = 1 / Math.max(0.05, zoom);

  // Determine which UI node (if any) should display a subtle anchor highlight box
  const highlightedNodeId = (() => {
    if (dragging?.hoveredNodeId) return dragging.hoveredNodeId;
    if (draftPin?.nodeId) return draftPin.nodeId;
    if (activeToolIsComment && hoverTargetNodeId) return hoverTargetNodeId;
    const focusId = hoveredCommentId ?? activeCommentId;
    if (focusId) {
      const target = comments.find((c) => c.id === focusId);
      if (target?.nodeId && layout[target.nodeId]) return target.nodeId;
    }
    return null;
  })();

  const highlightedRect = highlightedNodeId ? layout[highlightedNodeId] : null;
  const highlightedNode = highlightedNodeId ? nodes[highlightedNodeId] : null;

  const activeDragCleanupRef = React.useRef<(() => void) | null>(null);
  React.useEffect(() => {
    return () => {
      activeDragCleanupRef.current?.();
      activeDragCleanupRef.current = null;
    };
  }, []);

  const handlePinPointerDown = (
    e: React.PointerEvent,
    comment: ScreenComment,
    startCssX: number,
    startCssY: number
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    activeDragCleanupRef.current?.();

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const cachedFrameBox = canvasFrameRef.current?.getBoundingClientRect() ?? null;
    const safeZoom = Math.max(0.05, zoom);
    let moved = false;
    let lastCssX = startCssX;
    let lastCssY = startCssY;
    let lastHitNodeId: string | null = comment.nodeId ?? null;
    let rafId: number | null = null;
    let pendingClientX = startClientX;
    let pendingClientY = startClientY;

    const flushDragMove = () => {
      rafId = null;
      const box = cachedFrameBox ?? canvasFrameRef.current?.getBoundingClientRect();
      if (!box) return;
      const ptX = (pendingClientX - box.left) / safeZoom;
      const ptY = (pendingClientY - box.top) / safeZoom;
      lastCssX = Math.min(canvasWidth, Math.max(0, ptX));
      lastCssY = Math.min(canvasHeight, Math.max(0, ptY));
      lastHitNodeId = hitTestNodeForComment({
        canvasCssX: lastCssX,
        canvasCssY: lastCssY,
        rootNodeId,
        nodes,
        layout,
        canvasHeight,
        skipRoot: true,
      });

      setDragging({
        commentId: comment.id,
        canvasCssX: lastCssX,
        canvasCssY: lastCssY,
        hoveredNodeId: lastHitNodeId,
      });
    };

    const onMove = (ev: PointerEvent) => {
      const dist = Math.hypot(
        ev.clientX - startClientX,
        ev.clientY - startClientY
      );
      if (!moved && dist < 4) return;
      moved = true;
      pendingClientX = ev.clientX;
      pendingClientY = ev.clientY;
      if (rafId === null) {
        rafId = requestAnimationFrame(flushDragMove);
      }
    };

    const cleanup = (commit: boolean) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
        if (commit) flushDragMove();
      }
      if (activeDragCleanupRef.current === abort) {
        activeDragCleanupRef.current = null;
      }
      setDragging(null);

      if (commit) {
        if (moved) {
          const hitName = lastHitNodeId ? nodes[lastHitNodeId]?.name : undefined;
          onMoveComment(
            comment.id,
            lastCssX,
            lastCssY,
            lastHitNodeId,
            hitName
          );
        } else {
          onSelectComment(comment.id);
        }
      }
    };

    const onUp = () => cleanup(true);
    const abort = () => cleanup(false);
    activeDragCleanupRef.current = abort;

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  return (
    <div
      className="absolute inset-0 pointer-events-none z-20"
      style={{ overflow: 'visible' }}
    >
      {/* Highlight bounding box for target / anchored UI element */}
      {highlightedRect && highlightedNode && (() => {
        const b = highlightedRect.canvasBounds;
        const left = b.minX;
        const top = canvasHeight - b.maxY;
        return (
          <div
            className="absolute pointer-events-none"
            style={{
              left: `${left}px`,
              top: `${top}px`,
              width: `${b.width}px`,
              height: `${b.height}px`,
              border: `${1.8 * invZoom}px dashed #38bdf8`,
              backgroundColor: 'rgba(56, 189, 248, 0.08)',
              borderRadius: `${2 * invZoom}px`,
            }}
          >
            {(activeToolIsComment || dragging) && (
              <div
                className="absolute left-0 px-1.5 py-0.5 rounded bg-sky-500 text-zinc-950 font-semibold whitespace-nowrap shadow"
                style={{
                  top: `${-22 * invZoom}px`,
                  fontSize: `${10.5 * invZoom}px`,
                }}
              >
                {t('comments.pinToTarget', { name: highlightedNode.name })}
              </div>
            )}
          </div>
        );
      })()}

      {/* Existing Comment Pins */}
      {comments.map((comment) => {
        const isDraggingThis = dragging?.commentId === comment.id;
        const resolvedPt = isDraggingThis
          ? {
              x: dragging.canvasCssX,
              y: dragging.canvasCssY,
              anchoredToNode: Boolean(dragging.hoveredNodeId),
              nodeMissing: false,
            }
          : resolveCommentCanvasPoint(comment, layout, canvasWidth, canvasHeight);

        const style = COMMENT_CATEGORY_STYLES[comment.category];
        const isActive = activeCommentId === comment.id;
        const isHovered = hoveredCommentId === comment.id;
        const targetNodeName = comment.nodeId
          ? nodes[comment.nodeId]?.name ?? comment.nodeNameSnapshot
          : undefined;

        return (
          <div
            key={comment.id}
            data-testid={`comment-pin-${comment.id}`}
            className="absolute pointer-events-auto"
            style={{
              left: `${resolvedPt.x}px`,
              top: `${resolvedPt.y}px`,
              zIndex: isActive ? 35 : isHovered ? 30 : 22,
              transform: `translate(-4px, calc(-100% + 2px)) scale(${invZoom})`,
              transformOrigin: '4px 100%',
            }}
            onPointerEnter={() => onHoverComment(comment.id)}
            onPointerLeave={() => {
              if (hoveredCommentId === comment.id) onHoverComment(null);
            }}
            onPointerDown={(e) =>
              handlePinPointerDown(e, comment, resolvedPt.x, resolvedPt.y)
            }
            onContextMenu={(e) => onCommentContextMenu?.(e, comment)}
          >
            {/* Teardrop Pin Marker */}
            <button
              type="button"
              title={`#${comment.number}${targetNodeName ? ` · ${targetNodeName}` : ''}`}
              className={`relative flex items-center justify-center w-7 h-7 rounded-full rounded-bl-[3px] border-2 text-[11px] font-bold shadow-[0_6px_18px_rgba(0,0,0,0.55)] transition-transform select-none ${
                isDraggingThis ? 'cursor-grabbing scale-110' : 'cursor-pointer hover:scale-110'
              } ${
                comment.resolved
                  ? 'bg-emerald-600/90 border-emerald-200 text-white opacity-80'
                  : `${style.pinBgClass} ${style.pinBorderClass} text-white`
              } ${
                isActive
                  ? 'ring-3 ring-white/90 scale-115'
                  : isHovered
                    ? 'ring-2 ring-white/60'
                    : ''
              }`}
            >
              {comment.resolved ? (
                <Check className="w-3.5 h-3.5 stroke-[3]" />
              ) : (
                <span>{comment.number}</span>
              )}

              {/* Reply count pip */}
              {comment.replies.length > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[15px] h-[15px] px-1 rounded-full bg-zinc-950 border border-zinc-600 text-[9px] font-bold text-zinc-100 flex items-center justify-center">
                  {comment.replies.length}
                </span>
              )}
            </button>

            {/* Compact Hover Preview Tooltip (hidden while active popover or dragging) */}
            {isHovered && !isActive && !isDraggingThis && (
              <div className="pointer-events-none absolute left-8 bottom-0 w-56 rounded-lg bg-[#1d1f27]/96 border border-zinc-700 shadow-2xl p-2 text-left">
                <div className="flex items-center justify-between gap-1.5 mb-1">
                  <span
                    className={`px-1.5 py-0.5 rounded border text-[9px] font-semibold uppercase ${style.badgeClass}`}
                  >
                    #{comment.number} · {t(style.labelKey)}
                  </span>
                  {comment.replies.length > 0 && (
                    <span className="flex items-center gap-0.5 text-[10px] text-zinc-400">
                      <MessageCircle className="w-2.5 h-2.5" />
                      {comment.replies.length}
                    </span>
                  )}
                </div>
                <div className="text-[10px] text-zinc-400 truncate mb-0.5">
                  {comment.author || t('comments.anonymous')}
                  {' · '}
                  <span className="text-zinc-300">
                    {targetNodeName ?? screen.name}
                  </span>
                </div>
                <p className="text-[11px] text-zinc-100 line-clamp-2 leading-snug">
                  {comment.body}
                </p>
              </div>
            )}
          </div>
        );
      })}

      {/* Temporary Draft Pin while placing a new comment */}
      {draftPin && (
        <div
          data-testid="comment-draft-pin"
          className="absolute pointer-events-none z-40"
          style={{
            left: `${draftPin.canvasCssX}px`,
            top: `${draftPin.canvasCssY}px`,
            transform: `translate(-4px, calc(-100% + 2px)) scale(${invZoom})`,
            transformOrigin: '4px 100%',
          }}
        >
          <div className="w-7 h-7 rounded-full rounded-bl-[3px] bg-blue-500 border-2 border-white text-white text-xs font-bold flex items-center justify-center shadow-[0_6px_20px_rgba(59,130,246,0.65)] animate-pulse">
            +
          </div>
        </div>
      )}
    </div>
  );
});
