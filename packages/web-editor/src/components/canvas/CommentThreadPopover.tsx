import React, { useEffect, useState } from 'react';
import type {
  CommentCategory,
  ScreenComment,
  ScreenDocument,
  UINode,
} from '@unity-ui-studio/schema';
import {
  Box,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crosshair,
  Pencil,
  RotateCcw,
  Send,
  Smartphone,
  SquareStack,
  Trash2,
  Unlink,
  User,
  X,
} from 'lucide-react';
import {
  clampPopoverToStage,
  COMMENT_CATEGORIES,
  COMMENT_CATEGORY_STYLES,
  formatCommentTimestamp,
} from '../../utils/comments';
import { openConfirmDialog } from '../../store/useDialogStore';
import { openContextMenuFromEvent } from '../../store/useContextMenuStore';
import { useStudioStore } from '../../store/useStudioStore';
import { copyTextToClipboard } from '../../utils/clipboard';
import { buildCommentContextMenuEntries } from '../../utils/commentContextMenuBuilder';
import { useI18n } from '../../i18n';
import type { DraftCommentPin } from './CommentCanvasOverlay';

interface CommentThreadPopoverProps {
  screen: ScreenDocument;
  nodes: Record<string, UINode>;
  /** Screen-space anchor coordinate relative to ViewportStage container */
  anchorStageX: number;
  anchorStageY: number;
  stageWidth: number;
  stageHeight: number;
  authorName: string;
  onChangeAuthorName: (name: string) => void;
  /** Either draftPin (new comment composer) OR comment (existing thread) is supplied */
  draftPin: DraftCommentPin | null;
  comment: ScreenComment | null;
  viewComments: ScreenComment[];
  onClose: () => void;
  onDetachDraftToScreen?: () => void;
  onSubmitDraft: (params: {
    body: string;
    category: CommentCategory;
    author: string;
  }) => void;
  onSelectComment: (commentId: string) => void;
  onSelectNode: (nodeId: string) => void;
  onUpdateComment: (
    commentId: string,
    patch: Partial<
      Pick<
        ScreenComment,
        'body' | 'category' | 'nodeId' | 'nodeNameSnapshot' | 'position' | 'fallbackCanvasPosition'
      >
    >
  ) => void;
  onDetachCommentToScreen: (comment: ScreenComment) => void;
  onToggleResolve: (commentId: string) => void;
  onDeleteComment: (commentId: string) => void;
  onAddReply: (commentId: string, body: string, author: string) => void;
  onUpdateReply: (commentId: string, replyId: string, body: string) => void;
  onDeleteReply: (commentId: string, replyId: string) => void;
}

const POPOVER_W = 328;
const POPOVER_H_DRAFT = 270;
const POPOVER_H_THREAD = 410;

export const CommentThreadPopover: React.FC<CommentThreadPopoverProps> = ({
  screen,
  nodes,
  anchorStageX,
  anchorStageY,
  stageWidth,
  stageHeight,
  authorName,
  onChangeAuthorName,
  draftPin,
  comment,
  viewComments,
  onClose,
  onDetachDraftToScreen,
  onSubmitDraft,
  onSelectComment,
  onSelectNode,
  onUpdateComment,
  onDetachCommentToScreen,
  onToggleResolve,
  onDeleteComment,
  onAddReply,
  onUpdateReply,
  onDeleteReply,
}) => {
  const { locale, t } = useI18n();

  // Draft composer state
  const [draftCategory, setDraftCategory] = useState<CommentCategory>('note');
  const [draftBody, setDraftBody] = useState('');
  const [localAuthor, setLocalAuthor] = useState(authorName);
  const [editingAuthor, setEditingAuthor] = useState(false);

  // Thread view state
  const [replyBody, setReplyBody] = useState('');
  const [editingMain, setEditingMain] = useState(false);
  const [mainEditDraft, setMainEditDraft] = useState('');
  const [editingReplyId, setEditingReplyId] = useState<string | null>(null);
  const [replyEditDraft, setReplyEditDraft] = useState('');

  useEffect(() => {
    setLocalAuthor(authorName);
  }, [authorName]);

  useEffect(() => {
    setDraftBody('');
    setDraftCategory('note');
  }, [draftPin?.canvasCssX, draftPin?.canvasCssY, draftPin?.nodeId]);

  useEffect(() => {
    setReplyBody('');
    setEditingMain(false);
    setEditingReplyId(null);
  }, [comment?.id]);

  if (!draftPin && !comment) return null;

  const isDraft = Boolean(draftPin);
  const pos = clampPopoverToStage({
    anchorX: anchorStageX,
    anchorY: anchorStageY,
    popoverWidth: POPOVER_W,
    popoverHeight: isDraft ? POPOVER_H_DRAFT : POPOVER_H_THREAD,
    stageWidth: Math.max(POPOVER_W + 24, stageWidth),
    stageHeight: Math.max(300, stageHeight),
  });

  const stopAll = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  const commitAuthorIfChanged = () => {
    const cleaned = localAuthor.trim();
    if (cleaned !== authorName) {
      onChangeAuthorName(cleaned);
    }
    setEditingAuthor(false);
  };

  // --- DRAFT COMPOSER ---
  if (draftPin) {
    const handlePost = () => {
      if (!draftBody.trim()) return;
      commitAuthorIfChanged();
      onSubmitDraft({
        body: draftBody,
        category: draftCategory,
        author: localAuthor.trim(),
      });
      setDraftBody('');
    };

    return (
      <div
        data-testid="comment-draft-popover"
        data-studio-wheel-ignore="true"
        onPointerDown={stopAll}
        onWheel={stopAll}
        onClick={stopAll}
        style={{ left: `${pos.left}px`, top: `${pos.top}px`, width: `${POPOVER_W}px` }}
        className="absolute z-40 rounded-xl bg-[#1e2028] border border-zinc-700 shadow-[0_18px_50px_rgba(0,0,0,0.65)] overflow-hidden text-xs"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-3 py-2 bg-[#181a21] border-b border-zinc-800">
          <span className="font-semibold text-zinc-100">
            {t('comments.newCommentTitle')}
          </span>
          <button
            type="button"
            onClick={onClose}
            title={t('common.close')}
            className="p-0.5 rounded text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="p-3 space-y-2.5">
          {/* Anchored Target Row */}
          <div className="flex items-center justify-between gap-2 px-2 py-1 rounded-md bg-zinc-900/90 border border-zinc-800 text-[11px]">
            <div className="flex items-center gap-1.5 min-w-0 text-zinc-200">
              {draftPin.nodeId ? (
                <Box className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              ) : screen.kind === 'popup' ? (
                <SquareStack className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              ) : (
                <Smartphone className="w-3.5 h-3.5 text-blue-400 shrink-0" />
              )}
              <span className="truncate font-medium">
                {draftPin.nodeId
                  ? draftPin.nodeName ?? nodes[draftPin.nodeId]?.name ?? draftPin.nodeId
                  : screen.name}
              </span>
            </div>
            {draftPin.nodeId && onDetachDraftToScreen && (
              <button
                type="button"
                onClick={onDetachDraftToScreen}
                title={t('comments.pinToScreenTooltip')}
                className="flex items-center gap-1 text-[10px] text-zinc-400 hover:text-zinc-100 shrink-0 cursor-pointer"
              >
                <Unlink className="w-3 h-3" />
                {t('comments.pinToScreen')}
              </button>
            )}
          </div>

          {/* Category Selector */}
          <div className="grid grid-cols-4 gap-1">
            {COMMENT_CATEGORIES.map((cat) => {
              const st = COMMENT_CATEGORY_STYLES[cat];
              const selected = draftCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setDraftCategory(cat)}
                  className={`py-1 px-1 rounded-md border text-[10px] font-semibold transition cursor-pointer truncate ${
                    selected
                      ? st.activeChipClass
                      : 'bg-zinc-900/80 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {t(st.labelKey)}
                </button>
              );
            })}
          </div>

          {/* Author (optional local identity) */}
          <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
            <User className="w-3 h-3 text-zinc-500 shrink-0" />
            <input
              type="text"
              value={localAuthor}
              onChange={(e) => setLocalAuthor(e.target.value)}
              onBlur={commitAuthorIfChanged}
              placeholder={t('comments.authorPlaceholder')}
              className="flex-1 bg-transparent border-b border-zinc-800 focus:border-blue-500 py-0.5 text-[11px] text-zinc-200 placeholder:text-zinc-500 focus:outline-none"
            />
          </div>

          {/* Body */}
          <textarea
            autoFocus
            rows={3}
            value={draftBody}
            onChange={(e) => setDraftBody(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                handlePost();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              }
            }}
            placeholder={t('comments.bodyPlaceholder')}
            className="w-full resize-none rounded-lg bg-zinc-900 border border-zinc-700/90 focus:border-blue-500 px-2.5 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
          />

          <div className="flex items-center justify-between pt-0.5">
            <span className="text-[10px] text-zinc-500">
              {t('comments.submitHint')}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onClose}
                className="px-2.5 py-1 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-[11px] cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                data-testid="comment-draft-submit"
                disabled={!draftBody.trim()}
                onClick={handlePost}
                className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-[11px] font-semibold cursor-pointer"
              >
                <Send className="w-3 h-3" />
                {t('comments.post')}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // --- EXISTING COMMENT THREAD ---
  if (!comment) return null;

  const catStyle = COMMENT_CATEGORY_STYLES[comment.category];
  const anchoredNode = comment.nodeId ? nodes[comment.nodeId] : null;
  const currentIdx = viewComments.findIndex((c) => c.id === comment.id);
  const canNavigate = viewComments.length > 1 && currentIdx >= 0;

  const goPrev = () => {
    if (!canNavigate) return;
    const prev =
      viewComments[(currentIdx - 1 + viewComments.length) % viewComments.length];
    onSelectComment(prev.id);
  };
  const goNext = () => {
    if (!canNavigate) return;
    const next = viewComments[(currentIdx + 1) % viewComments.length];
    onSelectComment(next.id);
  };

  const handleDelete = async () => {
    if (comment.replies.length > 0) {
      const ok = await openConfirmDialog({
        title: t('comments.deleteDialogTitle'),
        message: t('comments.deleteDialogConfirm', {
          count: comment.replies.length,
        }),
        confirmLabel: t('common.delete'),
        tone: 'danger',
      });
      if (!ok) return;
    }
    onDeleteComment(comment.id);
  };

  const handlePostReply = () => {
    if (!replyBody.trim()) return;
    commitAuthorIfChanged();
    onAddReply(comment.id, replyBody, localAuthor.trim());
    setReplyBody('');
  };

  return (
    <div
      data-testid="comment-thread-popover"
      data-studio-wheel-ignore="true"
      onPointerDown={stopAll}
      onWheel={stopAll}
      onClick={stopAll}
      style={{ left: `${pos.left}px`, top: `${pos.top}px`, width: `${POPOVER_W}px` }}
      className="absolute z-40 rounded-xl bg-[#1e2028] border border-zinc-700 shadow-[0_18px_50px_rgba(0,0,0,0.65)] overflow-hidden text-xs flex flex-col max-h-[460px]"
    >
      {/* Thread Header */}
      <div className="flex items-center justify-between gap-1.5 px-3 py-2 bg-[#181a21] border-b border-zinc-800 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className={`px-1.5 py-0.5 rounded text-[10px] font-bold text-white shrink-0 ${
              comment.resolved ? 'bg-emerald-600' : catStyle.pinBgClass
            }`}
          >
            #{comment.number}
          </span>
          <select
            aria-label={t('comments.categoryLabel')}
            value={comment.category}
            onChange={(e) =>
              onUpdateComment(comment.id, {
                category: e.target.value as CommentCategory,
              })
            }
            className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold focus:outline-none cursor-pointer ${catStyle.badgeClass} bg-zinc-900`}
          >
            {COMMENT_CATEGORIES.map((cat) => (
              <option key={cat} value={cat} className="bg-zinc-900 text-zinc-100">
                {t(COMMENT_CATEGORY_STYLES[cat].labelKey)}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {canNavigate && (
            <>
              <button
                type="button"
                onClick={goPrev}
                title={t('comments.prevTooltip')}
                className="p-1 rounded text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={goNext}
                title={t('comments.nextTooltip')}
                className="p-1 rounded text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </>
          )}
          <button
            type="button"
            data-testid="comment-toggle-resolve"
            onClick={() => onToggleResolve(comment.id)}
            title={
              comment.resolved
                ? t('comments.reopenTooltip')
                : t('comments.resolveTooltip')
            }
            className={`p-1 rounded cursor-pointer ${
              comment.resolved
                ? 'text-emerald-400 hover:bg-emerald-500/15'
                : 'text-zinc-400 hover:text-emerald-300 hover:bg-zinc-800'
            }`}
          >
            {comment.resolved ? (
              <RotateCcw className="w-3.5 h-3.5" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5" />
            )}
          </button>
          <button
            type="button"
            data-testid="comment-delete-btn"
            onClick={() => void handleDelete()}
            title={t('common.delete')}
            className="p-1 rounded text-zinc-400 hover:text-red-400 hover:bg-red-500/15 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title={t('common.close')}
            className="p-1 rounded text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Anchored Target Banner */}
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-zinc-900/70 border-b border-zinc-800/80 text-[11px] shrink-0">
        {anchoredNode ? (
          <>
            <button
              type="button"
              onClick={() => onSelectNode(anchoredNode.id)}
              title={t('comments.selectElementTooltip')}
              className="flex items-center gap-1.5 min-w-0 text-sky-300 hover:text-sky-200 cursor-pointer"
            >
              <Crosshair className="w-3 h-3 shrink-0" />
              <span className="truncate font-medium">{anchoredNode.name}</span>
            </button>
            <button
              type="button"
              onClick={() => onDetachCommentToScreen(comment)}
              title={t('comments.detachTooltip')}
              className="flex items-center gap-1 text-[10px] text-zinc-400 hover:text-zinc-200 shrink-0 cursor-pointer"
            >
              <Unlink className="w-3 h-3" />
              {t('comments.detach')}
            </button>
          </>
        ) : comment.nodeNameSnapshot ? (
          <div className="flex items-center gap-1.5 text-amber-300/90 min-w-0">
            <Unlink className="w-3 h-3 shrink-0" />
            <span className="truncate">
              {t('comments.detachedFrom', { name: comment.nodeNameSnapshot })}
            </span>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 text-zinc-400 min-w-0">
            {screen.kind === 'popup' ? (
              <SquareStack className="w-3 h-3 text-amber-400 shrink-0" />
            ) : (
              <Smartphone className="w-3 h-3 text-blue-400 shrink-0" />
            )}
            <span className="truncate">{screen.name}</span>
          </div>
        )}
      </div>

      {/* Scrollable Thread Messages */}
      <div className="flex-1 overflow-y-auto divide-y divide-zinc-800/80">
        {/* Main Message */}
        <div
          className="p-3 space-y-1.5"
          onContextMenu={(e) => {
            if (editingMain) return;
            openContextMenuFromEvent(
              e,
              buildCommentContextMenuEntries({
                screenId: screen.id,
                comment,
                hasAttachedNodeOnCanvas: Boolean(anchoredNode),
                onEdit: () => {
                  setMainEditDraft(comment.body);
                  setEditingMain(true);
                },
                onSelectAttachedNode: anchoredNode
                  ? (nid) => onSelectNode(nid)
                  : undefined,
                onDetachFromElement: comment.nodeId
                  ? () => onDetachCommentToScreen(comment)
                  : undefined,
              }),
              { testId: `ctx-thread-main-${comment.id}` }
            );
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="font-semibold text-zinc-100 truncate">
                {comment.author || t('comments.anonymous')}
              </span>
              <span className="text-[10px] text-zinc-500 shrink-0">
                {formatCommentTimestamp(comment.createdAt, locale)}
              </span>
              {comment.updatedAt && (
                <span className="text-[9px] text-zinc-500 italic shrink-0">
                  ({t('comments.edited')})
                </span>
              )}
            </div>
            {!editingMain && (
              <button
                type="button"
                onClick={() => {
                  setMainEditDraft(comment.body);
                  setEditingMain(true);
                }}
                title={t('comments.editTooltip')}
                className="p-0.5 rounded text-zinc-500 hover:text-zinc-200 cursor-pointer"
              >
                <Pencil className="w-3 h-3" />
              </button>
            )}
          </div>

          {editingMain ? (
            <div className="space-y-1.5">
              <textarea
                autoFocus
                rows={3}
                value={mainEditDraft}
                onChange={(e) => setMainEditDraft(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                    e.preventDefault();
                    if (mainEditDraft.trim()) {
                      onUpdateComment(comment.id, { body: mainEditDraft });
                      setEditingMain(false);
                    }
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setEditingMain(false);
                  }
                }}
                className="w-full resize-none rounded bg-zinc-900 border border-blue-500/70 px-2 py-1.5 text-xs text-zinc-100 focus:outline-none"
              />
              <div className="flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setEditingMain(false)}
                  className="px-2 py-0.5 rounded bg-zinc-800 text-zinc-300 text-[11px] cursor-pointer"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  disabled={!mainEditDraft.trim()}
                  onClick={() => {
                    onUpdateComment(comment.id, { body: mainEditDraft });
                    setEditingMain(false);
                  }}
                  className="px-2 py-0.5 rounded bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-[11px] font-medium cursor-pointer"
                >
                  {t('common.save')}
                </button>
              </div>
            </div>
          ) : (
            <p className="text-xs text-zinc-200 whitespace-pre-wrap break-words leading-relaxed">
              {comment.body}
            </p>
          )}

          {comment.resolved && (
            <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-[10px] text-emerald-300">
              <CheckCircle2 className="w-3 h-3" />
              {t('comments.resolvedBadge')}
            </div>
          )}
        </div>

        {/* Replies */}
        {comment.replies.map((reply) => {
          const isEditingThis = editingReplyId === reply.id;
          return (
            <div
              key={reply.id}
              onContextMenu={(e) => {
                if (isEditingThis) return;
                openContextMenuFromEvent(
                  e,
                  [
                    {
                      type: 'item',
                      id: 'reply-edit',
                      label: t('contextMenu.editReply'),
                      icon: <Pencil className="w-3.5 h-3.5" />,
                      onSelect: () => {
                        setReplyEditDraft(reply.body);
                        setEditingReplyId(reply.id);
                      },
                    },
                    {
                      type: 'item',
                      id: 'reply-copy',
                      label: t('contextMenu.copyReplyText'),
                      icon: <Copy className="w-3.5 h-3.5" />,
                      onSelect: () => {
                        void copyTextToClipboard(reply.body).then((ok) => {
                          if (ok) {
                            useStudioStore
                              .getState()
                              .showToast(t('contextMenu.toastCopied'));
                          }
                        });
                      },
                    },
                    { type: 'separator' },
                    {
                      type: 'item',
                      id: 'reply-delete',
                      label: t('contextMenu.deleteReply'),
                      icon: <Trash2 className="w-3.5 h-3.5" />,
                      danger: true,
                      onSelect: () => onDeleteReply(comment.id, reply.id),
                    },
                  ],
                  { testId: `ctx-thread-reply-${reply.id}` }
                );
              }}
              className="group px-3 py-2 bg-zinc-900/35 space-y-1"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="font-semibold text-zinc-200 text-[11px] truncate">
                    {reply.author || t('comments.anonymous')}
                  </span>
                  <span className="text-[10px] text-zinc-500 shrink-0">
                    {formatCommentTimestamp(reply.createdAt, locale)}
                  </span>
                  {reply.updatedAt && (
                    <span className="text-[9px] text-zinc-500 italic shrink-0">
                      ({t('comments.edited')})
                    </span>
                  )}
                </div>
                {!isEditingThis && (
                  <div className="opacity-0 group-hover:opacity-100 flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setReplyEditDraft(reply.body);
                        setEditingReplyId(reply.id);
                      }}
                      title={t('comments.editTooltip')}
                      className="p-0.5 rounded text-zinc-500 hover:text-zinc-200 cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteReply(comment.id, reply.id)}
                      title={t('common.delete')}
                      className="p-0.5 rounded text-zinc-500 hover:text-red-400 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>

              {isEditingThis ? (
                <div className="space-y-1.5">
                  <textarea
                    autoFocus
                    rows={2}
                    value={replyEditDraft}
                    onChange={(e) => setReplyEditDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                        e.preventDefault();
                        if (replyEditDraft.trim()) {
                          onUpdateReply(comment.id, reply.id, replyEditDraft);
                          setEditingReplyId(null);
                        }
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        setEditingReplyId(null);
                      }
                    }}
                    className="w-full resize-none rounded bg-zinc-900 border border-blue-500/70 px-2 py-1 text-xs text-zinc-100 focus:outline-none"
                  />
                  <div className="flex justify-end gap-1">
                    <button
                      type="button"
                      onClick={() => setEditingReplyId(null)}
                      className="px-2 py-0.5 rounded bg-zinc-800 text-zinc-300 text-[10px] cursor-pointer"
                    >
                      {t('common.cancel')}
                    </button>
                    <button
                      type="button"
                      disabled={!replyEditDraft.trim()}
                      onClick={() => {
                        onUpdateReply(comment.id, reply.id, replyEditDraft);
                        setEditingReplyId(null);
                      }}
                      className="px-2 py-0.5 rounded bg-blue-600 text-white text-[10px] font-medium cursor-pointer"
                    >
                      {t('common.save')}
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-[11px] text-zinc-300 whitespace-pre-wrap break-words leading-relaxed">
                  {reply.body}
                </p>
              )}
            </div>
          );
        })}
      </div>

      {/* Reply Composer Footer */}
      <div className="p-2.5 bg-[#181a21] border-t border-zinc-800 space-y-1.5 shrink-0">
        <div className="flex items-center justify-between text-[10px] text-zinc-500">
          {editingAuthor ? (
            <div className="flex items-center gap-1 flex-1">
              <User className="w-3 h-3 shrink-0" />
              <input
                type="text"
                autoFocus
                value={localAuthor}
                onChange={(e) => setLocalAuthor(e.target.value)}
                onBlur={commitAuthorIfChanged}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === 'Escape') {
                    e.preventDefault();
                    commitAuthorIfChanged();
                  }
                }}
                placeholder={t('comments.authorPlaceholder')}
                className="flex-1 bg-zinc-900 border border-zinc-700 rounded px-1.5 py-0.5 text-[10px] text-zinc-200 focus:outline-none focus:border-blue-500"
              />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setEditingAuthor(true)}
              className="flex items-center gap-1 hover:text-zinc-300 cursor-pointer"
            >
              <User className="w-3 h-3" />
              <span>
                {localAuthor.trim() || t('comments.setAuthorPrompt')}
              </span>
            </button>
          )}
        </div>

        <div className="flex items-end gap-1.5">
          <textarea
            rows={2}
            value={replyBody}
            onChange={(e) => setReplyBody(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                handlePostReply();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              }
            }}
            placeholder={t('comments.replyPlaceholder')}
            className="flex-1 resize-none rounded-lg bg-zinc-900 border border-zinc-700/90 focus:border-blue-500 px-2 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
          />
          <button
            type="button"
            data-testid="comment-reply-submit"
            disabled={!replyBody.trim()}
            onClick={handlePostReply}
            title={t('comments.reply')}
            className="p-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-35 text-white cursor-pointer shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
