import React, { useState } from 'react';
import { EyeOff, LayoutPanelLeft, RotateCcw } from 'lucide-react';
import { useI18n } from '../../i18n';
import { useStudioStore } from '../../store/useStudioStore';
import {
  ContextMenuEntry,
  openContextMenuFromEvent,
} from '../../store/useContextMenuStore';

interface ResizeHandleBarProps {
  side: 'left' | 'right';
  width: number;
  minWidth: number;
  maxWidth: number;
  onResize: (nextWidth: number) => void;
  onResetWidth?: () => void;
  onHidePanel?: () => void;
}

/**
 * Figma-like vertical panel resize splitter with smooth drag and visual hover accent.
 */
export const ResizeHandleBar: React.FC<ResizeHandleBarProps> = ({
  side,
  width,
  minWidth,
  maxWidth,
  onResize,
  onResetWidth,
  onHidePanel,
}) => {
  const { t } = useI18n();
  const resetPanelLayout = useStudioStore((s) => s.resetPanelLayout);
  const [dragging, setDragging] = useState(false);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button === 2) return;
    e.preventDefault();
    setDragging(true);
    const startX = e.clientX;
    const startWidth = width;
    document.body.style.cursor = 'col-resize';

    const onMove = (ev: PointerEvent) => {
      const delta = ev.clientX - startX;
      const rawNext = side === 'left' ? startWidth + delta : startWidth - delta;
      const clamped = Math.round(Math.min(maxWidth, Math.max(minWidth, rawNext)));
      onResize(clamped);
    };

    const onUp = () => {
      setDragging(false);
      document.body.style.cursor = '';
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    const items: ContextMenuEntry[] = [
      ...(onResetWidth
        ? [
            {
              type: 'item' as const,
              id: 'reset-width',
              label: t('contextMenu.resetPanelWidth'),
              icon: <RotateCcw className="w-3.5 h-3.5" />,
              onSelect: onResetWidth,
            },
          ]
        : []),
      {
        type: 'item',
        id: 'reset-layout',
        label: t('contextMenu.resetAllPanels'),
        icon: <LayoutPanelLeft className="w-3.5 h-3.5" />,
        onSelect: resetPanelLayout,
      },
      ...(onHidePanel
        ? [
            { type: 'separator' as const, id: 'sep-hide' },
            {
              type: 'item' as const,
              id: 'hide-panel',
              label:
                side === 'left'
                  ? t('contextMenu.hideSidebar')
                  : t('contextMenu.hideInspector'),
              icon: <EyeOff className="w-3.5 h-3.5" />,
              onSelect: onHidePanel,
            },
          ]
        : []),
    ];
    openContextMenuFromEvent(e, items);
  };

  return (
    <div
      onPointerDown={onPointerDown}
      onContextMenu={handleContextMenu}
      title={t('resize.tooltip')}
      className={`group relative w-1.5 shrink-0 cursor-col-resize select-none z-20 transition-colors ${
        dragging ? 'bg-blue-500/60' : 'bg-transparent hover:bg-blue-500/40'
      }`}
    >
      <div
        className={`absolute inset-y-0 left-1/2 -translate-x-1/2 w-px transition-colors ${
          dragging ? 'bg-blue-400' : 'bg-zinc-800 group-hover:bg-blue-400'
        }`}
      />
    </div>
  );
};
