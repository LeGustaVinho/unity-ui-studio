import React, { useMemo, useState } from 'react';
import type { CommentCategory, ScreenDocument } from '@unity-ui-studio/schema';
import type { ComputedRect } from '@unity-ui-studio/layout-engine';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  MessageCircle,
  MessageSquare,
  Plus,
  RotateCcw,
  Send,
} from 'lucide-react';
import { useStudioStore } from '../../store/useStudioStore';
import { openContextMenuFromEvent } from '../../store/useContextMenuStore';
import { buildCommentContextMenuEntries } from '../../utils/commentContextMenuBuilder';
import {
  COMMENT_CATEGORIES,
  COMMENT_CATEGORY_STYLES,
  getCommentsForScreenView,
} from '../../utils/comments';
import { useI18n } from '../../i18n';

interface InspectorCommentsSectionProps {
  screen: ScreenDocument;
  alternativeId: string | null;
  selectedNodeId: string;
  selectedNodeName: string;
  isRootNode: boolean;
  selectedRect?: ComputedRect;
  canvasWidth: number;
  canvasHeight: number;
}

export const InspectorCommentsSection: React.FC<
  InspectorCommentsSectionProps
> = React.memo(({
  screen,
  alternativeId,
  selectedNodeId,
  selectedNodeName,
  isRootNode,
  selectedRect,
  canvasWidth,
  canvasHeight,
}) => {
  const { t } = useI18n();
  const commentAuthor = useStudioStore((s) => s.commentAuthor);
  const addScreenComment = useStudioStore((s) => s.addScreenComment);
  const toggleResolveScreenComment = useStudioStore(
    (s) => s.toggleResolveScreenComment
  );
  const focusComment = useStudioStore((s) => s.focusComment);
  const setHoveredCommentId = useStudioStore((s) => s.setHoveredCommentId);

  const [expanded, setExpanded] = useState(true);
  const [composerOpen, setComposerOpen] = useState(false);
  const [category, setCategory] = useState<CommentCategory>('note');
  const [body, setBody] = useState('');

  const matchingComments = useMemo(() => {
    const viewComments = getCommentsForScreenView(screen, alternativeId);
    if (isRootNode) {
      return viewComments.filter(
        (c) => !c.nodeId || c.nodeId === selectedNodeId
      );
    }
    return viewComments.filter((c) => c.nodeId === selectedNodeId);
    // Only re-filter when screen.comments reference or selection changes (not on node drags!)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen.comments, alternativeId, isRootNode, selectedNodeId]);

  const openCount = matchingComments.filter((c) => !c.resolved).length;

  const handleCreate = () => {
    if (!body.trim()) return;
    let fallbackCanvasPosition = { x: 0.9, y: 0.08 };
    if (!isRootNode && selectedRect) {
      const b = selectedRect.canvasBounds;
      const topRightX = Math.min(1, Math.max(0, b.maxX / Math.max(1, canvasWidth)));
      const topRightY = Math.min(
        1,
        Math.max(0, (canvasHeight - b.maxY) / Math.max(1, canvasHeight))
      );
      fallbackCanvasPosition = {
        x: Math.round(topRightX * 10000) / 10000,
        y: Math.round(topRightY * 10000) / 10000,
      };
    }

    const stagger = (matchingComments.length % 5) * 0.05;
    addScreenComment({
      screenId: screen.id,
      alternativeId,
      nodeId: isRootNode ? null : selectedNodeId,
      nodeNameSnapshot: isRootNode ? undefined : selectedNodeName,
      position: isRootNode
        ? { x: 0.9, y: Math.min(0.85, 0.08 + stagger) }
        : { x: 1, y: 0 },
      fallbackCanvasPosition,
      category,
      body,
      author: commentAuthor,
    });
    setBody('');
    setComposerOpen(false);
    setExpanded(true);
  };

  return (
    <div className="border-b border-zinc-800">
      <div className="flex items-center justify-between px-3 py-2 hover:bg-zinc-800/40">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-200 cursor-pointer"
        >
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
          )}
          <MessageSquare className="w-3.5 h-3.5 text-sky-400" />
          <span>
            {isRootNode
              ? t('inspector.comments.screenTitle')
              : t('inspector.comments.elementTitle')}
          </span>
          {openCount > 0 && (
            <span className="px-1.5 py-0.2 rounded-full bg-sky-500/25 text-sky-200 text-[9.5px] font-bold">
              {openCount}
            </span>
          )}
        </button>

        <button
          type="button"
          data-testid="inspector-add-comment-btn"
          onClick={() => {
            setExpanded(true);
            setComposerOpen((v) => !v);
          }}
          title={t('inspector.comments.addHereTooltip')}
          className="flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-sky-500/15 hover:bg-sky-500/30 text-sky-200 text-[10px] font-medium cursor-pointer"
        >
          <Plus className="w-3 h-3" />
          {t('comments.noteShort')}
        </button>
      </div>

      {expanded && (
        <div className="px-3 pb-3 space-y-2">
          {composerOpen && (
            <div className="p-2 rounded-lg bg-zinc-900 border border-zinc-700 space-y-2">
              <div className="grid grid-cols-4 gap-1">
                {COMMENT_CATEGORIES.map((cat) => {
                  const st = COMMENT_CATEGORY_STYLES[cat];
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategory(cat)}
                      className={`py-0.5 px-1 rounded border text-[9.5px] font-semibold truncate cursor-pointer ${
                        category === cat
                          ? st.activeChipClass
                          : 'bg-zinc-950 border-zinc-800 text-zinc-400'
                      }`}
                    >
                      {t(st.labelKey)}
                    </button>
                  );
                })}
              </div>
              <textarea
                autoFocus
                rows={2}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                    e.preventDefault();
                    handleCreate();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setComposerOpen(false);
                  }
                }}
                placeholder={t('comments.bodyPlaceholder')}
                className="w-full resize-none rounded bg-zinc-950 border border-zinc-700 focus:border-blue-500 px-2 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
              />
              <div className="flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setComposerOpen(false)}
                  className="px-2 py-0.5 rounded bg-zinc-800 text-zinc-300 text-[10.5px] cursor-pointer"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  data-testid="inspector-comment-submit"
                  disabled={!body.trim()}
                  onClick={handleCreate}
                  className="flex items-center gap-1 px-2 py-0.5 rounded bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-[10.5px] font-semibold cursor-pointer"
                >
                  <Send className="w-2.5 h-2.5" />
                  {t('comments.post')}
                </button>
              </div>
            </div>
          )}

          {matchingComments.length === 0 ? (
            !composerOpen && (
              <div className="text-[11px] text-zinc-500">
                {isRootNode
                  ? t('inspector.comments.emptyScreen')
                  : t('inspector.comments.emptyElement')}
              </div>
            )
          ) : (
            <div className="space-y-1.5">
              {matchingComments.map((c) => {
                const st = COMMENT_CATEGORY_STYLES[c.category];
                return (
                  <div
                    key={c.id}
                    onClick={() => focusComment(screen.id, c.id)}
                    onContextMenu={(e) => {
                      openContextMenuFromEvent(
                        e,
                        buildCommentContextMenuEntries({
                          screenId: screen.id,
                          comment: c,
                          onFocusOnCanvas: () => focusComment(screen.id, c.id),
                        }),
                        { testId: `ctx-inspector-comment-${c.id}` }
                      );
                    }}
                    onMouseEnter={() => setHoveredCommentId(c.id)}
                    onMouseLeave={() => setHoveredCommentId(null)}
                    className={`group rounded-lg border px-2 py-1.5 space-y-1 cursor-pointer transition ${
                      c.resolved
                        ? 'bg-zinc-900/40 border-zinc-800/70 opacity-65 hover:opacity-100'
                        : 'bg-zinc-900/80 border-zinc-800 hover:border-sky-500/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <div className="flex items-center gap-1 min-w-0">
                        <span
                          className={`px-1 py-0.2 rounded text-[9px] font-bold text-white shrink-0 ${
                            c.resolved ? 'bg-emerald-600' : st.pinBgClass
                          }`}
                        >
                          #{c.number}
                        </span>
                        <span
                          className={`px-1 py-0.2 rounded border text-[8.5px] font-semibold uppercase ${st.badgeClass}`}
                        >
                          {t(st.labelKey)}
                        </span>
                      </div>
                      <div
                        className="flex items-center gap-1 shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {c.replies.length > 0 && (
                          <span className="inline-flex items-center gap-0.5 text-[9.5px] text-zinc-400">
                            <MessageCircle className="w-2.5 h-2.5" />
                            {c.replies.length}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            toggleResolveScreenComment(screen.id, c.id)
                          }
                          title={
                            c.resolved
                              ? t('comments.reopenTooltip')
                              : t('comments.resolveTooltip')
                          }
                          className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-zinc-400 hover:text-emerald-300 cursor-pointer"
                        >
                          {c.resolved ? (
                            <RotateCcw className="w-3 h-3" />
                          ) : (
                            <CheckCircle2 className="w-3 h-3" />
                          )}
                        </button>
                      </div>
                    </div>
                    <p className="text-[11px] text-zinc-200 line-clamp-2 leading-snug">
                      {c.body}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
});
