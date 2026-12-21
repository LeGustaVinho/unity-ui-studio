import React, { useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type {
  AlternativeKind,
  CommentCategory,
  ScreenComment,
  ScreenDocument,
} from '@unity-ui-studio/schema';
import {
  Activity,
  Box,
  CheckCircle2,
  Eye,
  EyeOff,
  Layers,
  MessageCircle,
  MessageSquarePlus,
  Palette,
  RotateCcw,
  Search,
  Send,
  Smartphone,
  SquareStack,
  Trash2,
  Unlink,
  User,
} from 'lucide-react';
import {
  getScreenVariantView,
  useStudioStore,
} from '../../store/useStudioStore';
import { openConfirmDialog } from '../../store/useDialogStore';
import { openContextMenuFromEvent } from '../../store/useContextMenuStore';
import { buildCommentContextMenuEntries } from '../../utils/commentContextMenuBuilder';
import { getCachedExpandedTree } from '../../utils/layoutCache';
import {
  COMMENT_CATEGORIES,
  COMMENT_CATEGORY_STYLES,
  formatCommentTimestamp,
} from '../../utils/comments';
import { useI18n } from '../../i18n';

interface CommentListItem {
  screen: ScreenDocument;
  featureName: string;
  comment: ScreenComment;
  alternativeName: string | null;
  alternativeKind: AlternativeKind | null;
  targetNodeName: string | null;
}

export const CommentsPanel: React.FC = React.memo(() => {
  const { locale, t } = useI18n();
  const screens = useStudioStore((s) => s.project.screens);
  const features = useStudioStore((s) => s.project.features);
  const prefabs = useStudioStore((s) => s.project.prefabs);
  const activeScreenId = useStudioStore((s) => s.activeScreenId);
  const activeAlternativeId = useStudioStore((s) => s.activeAlternativeId);
  const editingPrefabId = useStudioStore((s) => s.editingPrefabId);
  const selectedNodeIds = useStudioStore((s) => s.selectedNodeIds);
  const showComments = useStudioStore((s) => s.showComments);
  const showResolvedComments = useStudioStore((s) => s.showResolvedComments);
  const activeCommentId = useStudioStore((s) => s.activeCommentId);
  const commentAuthor = useStudioStore((s) => s.commentAuthor);

  const setShowComments = useStudioStore((s) => s.setShowComments);
  const setShowResolvedComments = useStudioStore((s) => s.setShowResolvedComments);
  const setHoveredCommentId = useStudioStore((s) => s.setHoveredCommentId);
  const setCommentAuthor = useStudioStore((s) => s.setCommentAuthor);
  const setActiveTool = useStudioStore((s) => s.setActiveTool);
  const addScreenComment = useStudioStore((s) => s.addScreenComment);
  const toggleResolveScreenComment = useStudioStore(
    (s) => s.toggleResolveScreenComment
  );
  const deleteScreenComment = useStudioStore((s) => s.deleteScreenComment);
  const focusComment = useStudioStore((s) => s.focusComment);

  const listScrollRef = useRef<HTMLDivElement | null>(null);
  const [scope, setScope] = useState<'screen' | 'project'>('screen');
  const [statusFilter, setStatusFilter] = useState<'open' | 'resolved' | 'all'>('open');
  const [categoryFilter, setCategoryFilter] = useState<CommentCategory | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickCategory, setQuickCategory] = useState<CommentCategory>('note');
  const [quickBody, setQuickBody] = useState('');
  const [quickAttachSelected, setQuickAttachSelected] = useState(true);
  const [authorDraft, setAuthorDraft] = useState(commentAuthor);

  React.useEffect(() => {
    setAuthorDraft(commentAuthor);
  }, [commentAuthor]);

  const activeScreen = activeScreenId ? screens[activeScreenId] : null;
  const activeView = getScreenVariantView(activeScreen, activeAlternativeId);
  const activeViewRootId = activeView?.rootNodeId ?? null;
  const activeViewNodes = activeView?.nodes ?? null;
  const activeExpanded = useMemo(() => {
    if (editingPrefabId || !activeViewRootId || !activeViewNodes) return null;
    return getCachedExpandedTree(activeViewRootId, activeViewNodes, prefabs);
  }, [editingPrefabId, activeViewRootId, activeViewNodes, prefabs]);
  const selectedNodeId = selectedNodeIds[0] ?? null;
  const canAttachSelectedNode = Boolean(
    !editingPrefabId &&
      activeView &&
      activeExpanded &&
      selectedNodeId &&
      selectedNodeId !== activeView.rootNodeId &&
      activeExpanded.nodes[selectedNodeId]
  );
  const selectedNodeName = canAttachSelectedNode
    ? activeExpanded!.nodes[selectedNodeId!]?.name
    : undefined;

  const allItems = useMemo<CommentListItem[]>(() => {
    const out: CommentListItem[] = [];
    const screensToInspect =
      scope === 'screen'
        ? activeScreen
          ? [activeScreen]
          : []
        : Object.values(screens);

    for (const sc of screensToInspect) {
      if (!sc.comments || sc.comments.length === 0) continue;
      const featName = features[sc.featureId]?.name ?? t('common.feature');
      const isCurrentActiveScreen = sc.id === activeScreenId;
      for (const comment of sc.comments) {
        const alt =
          comment.alternativeId && sc.alternatives?.[comment.alternativeId]
            ? sc.alternatives[comment.alternativeId]
            : null;
        const viewNodes = getScreenVariantView(sc, alt?.id ?? null)?.nodes ?? sc.nodes;
        let resolvedNodeName: string | null = null;
        if (comment.nodeId) {
          if (viewNodes[comment.nodeId]) {
            resolvedNodeName = viewNodes[comment.nodeId].name;
          } else if (
            isCurrentActiveScreen &&
            activeExpanded &&
            (comment.alternativeId || null) === (activeAlternativeId || null) &&
            activeExpanded.nodes[comment.nodeId]
          ) {
            resolvedNodeName = activeExpanded.nodes[comment.nodeId].name;
          } else {
            resolvedNodeName = comment.nodeNameSnapshot ?? null;
          }
        }
        out.push({
          screen: sc,
          featureName: featName,
          comment,
          alternativeName: alt?.name ?? null,
          alternativeKind: alt?.kind ?? null,
          targetNodeName: resolvedNodeName,
        });
      }
    }

    // Sort open first, then newest first
    return out.sort((a, b) => {
      if (a.comment.resolved !== b.comment.resolved) {
        return a.comment.resolved ? 1 : -1;
      }
      return b.comment.createdAt.localeCompare(a.comment.createdAt);
    });
  }, [
    scope,
    activeScreen,
    activeScreenId,
    activeAlternativeId,
    activeExpanded,
    screens,
    features,
    t,
  ]);

  const openCount = useMemo(
    () => allItems.filter((i) => !i.comment.resolved).length,
    [allItems]
  );
  const resolvedCount = allItems.length - openCount;

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allItems.filter((item) => {
      const { comment, screen, targetNodeName, alternativeName } = item;
      if (statusFilter === 'open' && comment.resolved) return false;
      if (statusFilter === 'resolved' && !comment.resolved) return false;
      if (categoryFilter !== 'all' && comment.category !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      const hay = [
        comment.body,
        comment.author ?? '',
        screen.name,
        targetNodeName ?? '',
        comment.nodeNameSnapshot ?? '',
        alternativeName ?? '',
        ...comment.replies.map((r) => `${r.author ?? ''} ${r.body}`),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [allItems, statusFilter, categoryFilter, searchQuery]);

  const commentVirtualizer = useVirtualizer({
    count: filteredItems.length,
    getScrollElement: () => listScrollRef.current,
    estimateSize: () => 104,
    overscan: 6,
  });

  const handleQuickCreate = () => {
    if (!activeScreen || !quickBody.trim()) return;
    const attachNode = quickAttachSelected && canAttachSelectedNode;
    const existingCount = (activeScreen.comments ?? []).filter(
      (c) => (c.alternativeId || null) === (activeAlternativeId || null)
    ).length;
    // Slight stagger for screen-level notes so multiple quick notes don't overlap completely
    const staggerOffset = (existingCount % 5) * 0.055;
    addScreenComment({
      screenId: activeScreen.id,
      alternativeId: activeAlternativeId,
      nodeId: attachNode ? selectedNodeId : null,
      nodeNameSnapshot: attachNode ? selectedNodeName : undefined,
      position: attachNode
        ? { x: 1, y: 0 }
        : { x: 0.9, y: Math.min(0.85, 0.08 + staggerOffset) },
      fallbackCanvasPosition: {
        x: 0.9,
        y: Math.min(0.85, 0.08 + staggerOffset),
      },
      category: quickCategory,
      body: quickBody,
      author: authorDraft.trim(),
    });
    if (authorDraft.trim() !== commentAuthor) {
      setCommentAuthor(authorDraft.trim());
    }
    setQuickBody('');
    setQuickOpen(false);
  };

  const handleDelete = async (screenId: string, comment: ScreenComment) => {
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
    deleteScreenComment(screenId, comment.id);
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Header + Local Author Bar */}
      <div className="px-3 py-2 border-b border-zinc-800/80 space-y-2 shrink-0">
        <div className="flex items-center justify-between gap-1.5">
          <span className="text-[11px] font-semibold uppercase text-zinc-400">
            {t('comments.panelTitle')}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setShowComments(!showComments)}
              title={t('topBar.toggleCommentsTooltip')}
              className={`p-1 rounded cursor-pointer ${
                showComments
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800'
              }`}
            >
              {showComments ? (
                <Eye className="w-3.5 h-3.5" />
              ) : (
                <EyeOff className="w-3.5 h-3.5" />
              )}
            </button>
            <button
              type="button"
              disabled={!activeScreen || Boolean(editingPrefabId)}
              onClick={() => setActiveTool('comment')}
              title={t('comments.pinOnCanvasTooltip')}
              className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-500/20 hover:bg-sky-500/30 disabled:opacity-35 text-sky-200 text-[10px] font-medium cursor-pointer"
            >
              <MessageSquarePlus className="w-3 h-3" />
              {t('comments.pinAction')}
            </button>
            <button
              type="button"
              disabled={!activeScreen || Boolean(editingPrefabId)}
              onClick={() => setQuickOpen((v) => !v)}
              title={t('comments.quickNoteTooltip')}
              className="px-1.5 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 disabled:opacity-35 text-zinc-200 text-[10px] font-medium cursor-pointer"
            >
              + {t('comments.noteShort')}
            </button>
          </div>
        </div>

        {/* Local Author Identity */}
        <div className="flex items-center gap-1.5 px-2 py-1 rounded bg-zinc-900/90 border border-zinc-800 text-[11px]">
          <User className="w-3 h-3 text-zinc-500 shrink-0" />
          <input
            type="text"
            value={authorDraft}
            onChange={(e) => setAuthorDraft(e.target.value)}
            onBlur={() => setCommentAuthor(authorDraft)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                setCommentAuthor(authorDraft);
                (e.target as HTMLInputElement).blur();
              }
            }}
            placeholder={t('comments.authorPlaceholder')}
            className="flex-1 bg-transparent text-[11px] text-zinc-200 placeholder:text-zinc-500 focus:outline-none min-w-0"
          />
        </div>

        {/* Quick Inline Note Composer */}
        {quickOpen && activeScreen && !editingPrefabId && (
          <div className="p-2 rounded-lg bg-zinc-900 border border-zinc-700 space-y-2 text-xs">
            <div className="grid grid-cols-4 gap-1">
              {COMMENT_CATEGORIES.map((cat) => {
                const st = COMMENT_CATEGORY_STYLES[cat];
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setQuickCategory(cat)}
                    className={`py-0.5 px-1 rounded border text-[9.5px] font-semibold truncate cursor-pointer ${
                      quickCategory === cat
                        ? st.activeChipClass
                        : 'bg-zinc-950 border-zinc-800 text-zinc-400'
                    }`}
                  >
                    {t(st.labelKey)}
                  </button>
                );
              })}
            </div>
            {canAttachSelectedNode && (
              <label className="flex items-center gap-1.5 text-[10.5px] text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={quickAttachSelected}
                  onChange={(e) => setQuickAttachSelected(e.target.checked)}
                  className="accent-sky-400"
                />
                <span className="truncate">
                  {t('comments.attachToSelected', { name: selectedNodeName ?? '' })}
                </span>
              </label>
            )}
            <textarea
              autoFocus
              rows={2}
              value={quickBody}
              onChange={(e) => setQuickBody(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  handleQuickCreate();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setQuickOpen(false);
                }
              }}
              placeholder={t('comments.bodyPlaceholder')}
              className="w-full resize-none rounded bg-zinc-950 border border-zinc-700 focus:border-blue-500 px-2 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
            />
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setQuickOpen(false)}
                className="px-2 py-0.5 rounded bg-zinc-800 text-zinc-300 text-[10.5px] cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={!quickBody.trim()}
                onClick={handleQuickCreate}
                className="flex items-center gap-1 px-2 py-0.5 rounded bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-[10.5px] font-semibold cursor-pointer"
              >
                <Send className="w-2.5 h-2.5" />
                {t('comments.post')}
              </button>
            </div>
          </div>
        )}

        {/* Scope Switcher */}
        <div className="grid grid-cols-2 gap-1 bg-zinc-900/90 p-0.5 rounded-md border border-zinc-800 text-[10.5px]">
          <button
            type="button"
            onClick={() => setScope('screen')}
            className={`py-1 rounded font-medium cursor-pointer transition ${
              scope === 'screen'
                ? 'bg-zinc-700 text-white'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {t('comments.scopeCurrentScreen')}
          </button>
          <button
            type="button"
            onClick={() => setScope('project')}
            className={`py-1 rounded font-medium cursor-pointer transition ${
              scope === 'project'
                ? 'bg-zinc-700 text-white'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {t('comments.scopeAllScreens')}
          </button>
        </div>

        {/* Status Filter + Show Resolved Pins Toggle */}
        <div className="flex items-center justify-between gap-1 text-[10px]">
          <div className="flex items-center gap-1">
            {(
              [
                { id: 'open', label: `${t('comments.filterOpen')} (${openCount})` },
                { id: 'resolved', label: `${t('comments.filterResolved')} (${resolvedCount})` },
                { id: 'all', label: t('comments.filterAll') },
              ] as const
            ).map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => setStatusFilter(st.id)}
                className={`px-1.5 py-0.5 rounded cursor-pointer ${
                  statusFilter === st.id
                    ? 'bg-blue-600/30 text-blue-200 border border-blue-500/40'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>
          <label
            title={t('comments.showResolvedPinsTooltip')}
            className="flex items-center gap-1 text-zinc-400 hover:text-zinc-200 cursor-pointer shrink-0"
          >
            <input
              type="checkbox"
              checked={showResolvedComments}
              onChange={(e) => setShowResolvedComments(e.target.checked)}
              className="accent-emerald-500"
            />
            <span>{t('comments.pinsShort')}</span>
          </label>
        </div>

        {/* Category Filter Chips */}
        <div className="flex items-center gap-1 flex-wrap">
          <button
            type="button"
            onClick={() => setCategoryFilter('all')}
            className={`px-1.5 py-0.5 rounded border text-[9.5px] font-medium cursor-pointer ${
              categoryFilter === 'all'
                ? 'bg-zinc-700 border-zinc-500 text-white'
                : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {t('comments.filterAll')}
          </button>
          {COMMENT_CATEGORIES.map((cat) => {
            const st = COMMENT_CATEGORY_STYLES[cat];
            return (
              <button
                key={cat}
                type="button"
                onClick={() =>
                  setCategoryFilter(categoryFilter === cat ? 'all' : cat)
                }
                className={`px-1.5 py-0.5 rounded border text-[9.5px] font-medium cursor-pointer ${
                  categoryFilter === cat
                    ? st.activeChipClass
                    : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {t(st.labelKey)}
              </button>
            );
          })}
        </div>

        {/* Search Input */}
        <div className="relative">
          <Search className="w-3 h-3 text-zinc-500 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('comments.searchPlaceholder')}
            className="w-full bg-zinc-900 border border-zinc-800 focus:border-blue-500 rounded pl-6 pr-2 py-1 text-[11px] text-zinc-200 placeholder:text-zinc-500 focus:outline-none"
          />
        </div>
      </div>

      {/* Comments List (virtualized for projects with hundreds of comments) */}
      <div ref={listScrollRef} className="flex-1 min-h-0 overflow-y-auto p-2">
        {filteredItems.length === 0 ? (
          <div className="px-3 py-8 text-center space-y-2 text-zinc-500 text-xs">
            <MessageSquarePlus className="w-6 h-6 mx-auto text-zinc-600" />
            <p>{t('comments.emptyList')}</p>
            <p className="text-[10.5px] text-zinc-500/80">
              {t('comments.emptyHint')}
            </p>
          </div>
        ) : (
          <div
            className="relative w-full"
            style={{ height: `${commentVirtualizer.getTotalSize()}px` }}
          >
            {commentVirtualizer.getVirtualItems().map((vi) => {
              const item = filteredItems[vi.index];
              if (!item) return null;
              const { screen, comment, targetNodeName, alternativeName, alternativeKind } =
                item;
              const style = COMMENT_CATEGORY_STYLES[comment.category];
              const isSelected = activeCommentId === comment.id;
              return (
                <div
                  key={comment.id}
                  data-index={vi.index}
                  ref={commentVirtualizer.measureElement}
                  className="absolute left-0 right-0 pb-2"
                  style={{ transform: `translateY(${vi.start}px)` }}
                >
                <div
                  data-testid={`comment-list-item-${comment.id}`}
                onClick={() => focusComment(screen.id, comment.id)}
                onContextMenu={(e) => {
                  openContextMenuFromEvent(
                    e,
                    buildCommentContextMenuEntries({
                      screenId: screen.id,
                      comment,
                      hasAttachedNodeOnCanvas: Boolean(targetNodeName && comment.nodeId),
                      onFocusOnCanvas: () => focusComment(screen.id, comment.id),
                      onSelectAttachedNode:
                        targetNodeName && comment.nodeId
                          ? (nid) => {
                              const st = useStudioStore.getState();
                              st.selectScreen(screen.id, comment.alternativeId ?? null);
                              st.selectNodes([nid]);
                            }
                          : undefined,
                    }),
                    { testId: `ctx-comment-list-${comment.id}` }
                  );
                }}
                onMouseEnter={() => setHoveredCommentId(comment.id)}
                onMouseLeave={() => setHoveredCommentId(null)}
                className={`group rounded-lg border p-2.5 space-y-1.5 cursor-pointer transition ${
                  isSelected
                    ? 'bg-sky-950/35 border-sky-500/60'
                    : 'bg-zinc-900/75 border-zinc-800/90 hover:border-zinc-700 hover:bg-zinc-900'
                }`}
              >
                {/* Top Meta Row */}
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className={`px-1.5 py-0.2 rounded text-[9.5px] font-bold text-white shrink-0 ${
                        comment.resolved ? 'bg-emerald-600' : style.pinBgClass
                      }`}
                    >
                      #{comment.number}
                    </span>
                    <span
                      className={`px-1.5 py-0.2 rounded border text-[9px] font-semibold uppercase shrink-0 ${style.badgeClass}`}
                    >
                      {t(style.labelKey)}
                    </span>
                    {comment.resolved && (
                      <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
                    )}
                  </div>

                  {/* Quick Hover Actions */}
                  <div
                    className="opacity-0 group-hover:opacity-100 flex items-center gap-0.5 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        toggleResolveScreenComment(screen.id, comment.id)
                      }
                      title={
                        comment.resolved
                          ? t('comments.reopenTooltip')
                          : t('comments.resolveTooltip')
                      }
                      className="p-0.5 rounded text-zinc-400 hover:text-emerald-300 cursor-pointer"
                    >
                      {comment.resolved ? (
                        <RotateCcw className="w-3 h-3" />
                      ) : (
                        <CheckCircle2 className="w-3 h-3" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(screen.id, comment)}
                      title={t('common.delete')}
                      className="p-0.5 rounded text-zinc-400 hover:text-red-400 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                {/* Screen / Alternative / Element Chips */}
                <div className="flex items-center gap-1 flex-wrap text-[10px]">
                  {scope === 'project' && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-zinc-800 text-zinc-300 max-w-full truncate">
                      {screen.kind === 'popup' ? (
                        <SquareStack className="w-2.5 h-2.5 text-amber-400 shrink-0" />
                      ) : (
                        <Smartphone className="w-2.5 h-2.5 text-blue-400 shrink-0" />
                      )}
                      <span className="truncate">{screen.name}</span>
                    </span>
                  )}
                  {alternativeName && (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-zinc-800 text-zinc-300">
                      {alternativeKind === 'state' ? (
                        <Activity className="w-2.5 h-2.5 text-cyan-400 shrink-0" />
                      ) : alternativeKind === 'visual' ? (
                        <Palette className="w-2.5 h-2.5 text-purple-400 shrink-0" />
                      ) : (
                        <Layers className="w-2.5 h-2.5 text-amber-400 shrink-0" />
                      )}
                      <span className="truncate max-w-[90px]">
                        {alternativeName}
                      </span>
                    </span>
                  )}
                  {targetNodeName ? (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30">
                      <Box className="w-2.5 h-2.5 shrink-0" />
                      <span className="truncate max-w-[120px]">
                        {targetNodeName}
                      </span>
                    </span>
                  ) : comment.nodeNameSnapshot ? (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                      <Unlink className="w-2.5 h-2.5 shrink-0" />
                      <span className="truncate max-w-[120px]">
                        {comment.nodeNameSnapshot}
                      </span>
                    </span>
                  ) : null}
                </div>

                {/* Body Preview */}
                <p className="text-[11.5px] text-zinc-200 line-clamp-3 whitespace-pre-wrap break-words leading-snug">
                  {comment.body}
                </p>

                {/* Author + Timestamp + Reply Count */}
                <div className="flex items-center justify-between text-[10px] text-zinc-500 pt-0.5">
                  <span className="truncate">
                    {comment.author || t('comments.anonymous')} ·{' '}
                    {formatCommentTimestamp(comment.createdAt, locale)}
                  </span>
                  {comment.replies.length > 0 && (
                    <span className="inline-flex items-center gap-0.5 text-zinc-400 shrink-0">
                      <MessageCircle className="w-2.5 h-2.5" />
                      {comment.replies.length}
                    </span>
                  )}
                </div>
              </div>
              </div>
            );
          })}
          </div>
        )}
      </div>
    </div>
  );
});
