import React from 'react';
import {
  CheckCircle2,
  Copy,
  Crosshair,
  MessageSquare,
  Pencil,
  RotateCcw,
  Tag,
  Trash2,
  Unlink,
} from 'lucide-react';
import type { ScreenComment } from '@unity-ui-studio/schema';
import type { ContextMenuEntry } from '../store/useContextMenuStore';
import { useStudioStore } from '../store/useStudioStore';
import { openConfirmDialog } from '../store/useDialogStore';
import { copyTextToClipboard } from './clipboard';
import { COMMENT_CATEGORIES, COMMENT_CATEGORY_STYLES } from './comments';
import { t } from '../i18n';

export interface BuildCommentContextMenuParams {
  screenId: string;
  comment: ScreenComment;
  hasAttachedNodeOnCanvas?: boolean;
  onOpenThread?: () => void;
  onFocusOnCanvas?: () => void;
  onEdit?: () => void;
  onSelectAttachedNode?: (nodeId: string) => void;
  onDetachFromElement?: () => void;
}

export function buildCommentContextMenuEntries({
  screenId,
  comment,
  hasAttachedNodeOnCanvas = false,
  onOpenThread,
  onFocusOnCanvas,
  onEdit,
  onSelectAttachedNode,
  onDetachFromElement,
}: BuildCommentContextMenuParams): ContextMenuEntry[] {
  const state = useStudioStore.getState();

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
    useStudioStore.getState().deleteScreenComment(screenId, comment.id);
  };

  const entries: ContextMenuEntry[] = [
    { type: 'label', text: `#${comment.number}` },
  ];

  if (onOpenThread) {
    entries.push({
      type: 'item',
      id: 'comment-open-thread',
      label: t('contextMenu.openThread'),
      icon: <MessageSquare className="w-3.5 h-3.5" />,
      onSelect: onOpenThread,
    });
  }

  if (onFocusOnCanvas) {
    entries.push({
      type: 'item',
      id: 'comment-focus',
      label: t('contextMenu.focusOnCanvas'),
      icon: <Crosshair className="w-3.5 h-3.5" />,
      onSelect: onFocusOnCanvas,
    });
  }

  if (onEdit) {
    entries.push({
      type: 'item',
      id: 'comment-edit',
      label: t('contextMenu.editMessage'),
      icon: <Pencil className="w-3.5 h-3.5" />,
      onSelect: onEdit,
    });
  }

  entries.push(
    {
      type: 'item',
      id: 'comment-toggle-resolve',
      label: comment.resolved
        ? t('comments.reopenTooltip')
        : t('comments.resolveTooltip'),
      icon: comment.resolved ? (
        <RotateCcw className="w-3.5 h-3.5" />
      ) : (
        <CheckCircle2 className="w-3.5 h-3.5" />
      ),
      onSelect: () => state.toggleResolveScreenComment(screenId, comment.id),
    },
    {
      type: 'submenu',
      id: 'comment-category',
      label: t('contextMenu.changeCategory'),
      icon: <Tag className="w-3.5 h-3.5" />,
      items: COMMENT_CATEGORIES.map((cat) => ({
        type: 'item',
        id: `comment-cat-${cat}`,
        label: t(COMMENT_CATEGORY_STYLES[cat].labelKey),
        checked: comment.category === cat,
        onSelect: () =>
          state.updateScreenComment(screenId, comment.id, { category: cat }),
      })),
    }
  );

  if (comment.nodeId && hasAttachedNodeOnCanvas && onSelectAttachedNode) {
    entries.push(
      { type: 'separator' },
      {
        type: 'item',
        id: 'comment-select-node',
        label: t('contextMenu.selectAttachedElement'),
        icon: <Crosshair className="w-3.5 h-3.5" />,
        onSelect: () => onSelectAttachedNode(comment.nodeId!),
      }
    );
  }

  if (comment.nodeId && onDetachFromElement) {
    entries.push({
      type: 'item',
      id: 'comment-detach',
      label: t('contextMenu.detachFromElement'),
      icon: <Unlink className="w-3.5 h-3.5" />,
      onSelect: onDetachFromElement,
    });
  }

  entries.push(
    { type: 'separator' },
    {
      type: 'item',
      id: 'comment-copy',
      label: t('contextMenu.copyCommentText'),
      icon: <Copy className="w-3.5 h-3.5" />,
      onSelect: () => {
        void copyTextToClipboard(comment.body).then((ok) => {
          if (ok) state.showToast(t('contextMenu.toastCopied'));
        });
      },
    },
    { type: 'separator' },
    {
      type: 'item',
      id: 'comment-delete',
      label: t('contextMenu.delete'),
      icon: <Trash2 className="w-3.5 h-3.5" />,
      danger: true,
      onSelect: () => void handleDelete(),
    }
  );

  return entries;
}
