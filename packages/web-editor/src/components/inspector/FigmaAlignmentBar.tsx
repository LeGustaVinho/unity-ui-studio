import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { UINode } from '@unity-ui-studio/schema';
import type { ComputedRect } from '@unity-ui-studio/layout-engine';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceAround,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  ChevronDown,
  LayoutGrid,
  Maximize2,
  MoreHorizontal,
} from 'lucide-react';
import { useStudioStore } from '../../store/useStudioStore';
import {
  type CanvasBoundsBox,
  computeAlignmentAvailability,
  type FigmaAlignmentMode,
} from '../../utils/figmaAlignment';
import { useI18n } from '../../i18n';

interface FigmaAlignmentBarProps {
  selectedNodeIds: string[];
  nodes: Record<string, UINode>;
  layout: Record<string, ComputedRect>;
  editableRootId: string | null;
  isFullScreenLocked: boolean;
  canvasBounds?: CanvasBoundsBox | null;
}

const SpacingInput: React.FC<{
  label: string;
  title: string;
  value: number | 'mixed';
  testId: string;
  onCommit: (next: number) => void;
}> = ({ label, title, value, testId, onCommit }) => {
  const { t } = useI18n();
  const [draft, setDraft] = useState<string>(
    value === 'mixed' ? '' : String(value)
  );
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (!editing) {
      setDraft(value === 'mixed' ? '' : String(value));
    }
  }, [value, editing]);

  const commit = () => {
    setEditing(false);
    const trimmed = draft.trim();
    if (!trimmed) {
      setDraft(value === 'mixed' ? '' : String(value));
      return;
    }
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed)) {
      onCommit(Math.round(parsed));
    } else {
      setDraft(value === 'mixed' ? '' : String(value));
    }
  };

  return (
    <label
      title={title}
      className="flex items-center gap-1 bg-zinc-900 border border-zinc-700/80 focus-within:border-blue-500 rounded px-1.5 py-0.5 text-[10px] text-zinc-400 flex-1 min-w-0"
    >
      <span className="font-semibold text-zinc-500 select-none shrink-0">
        {label}
      </span>
      <input
        type="text"
        inputMode="decimal"
        data-testid={testId}
        value={editing ? draft : value === 'mixed' ? '' : String(value)}
        placeholder={value === 'mixed' ? t('alignment.mixed') : '0'}
        onFocus={(e) => {
          setEditing(true);
          setDraft(value === 'mixed' ? '' : String(value));
          e.currentTarget.select();
        }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            setEditing(false);
            setDraft(value === 'mixed' ? '' : String(value));
            e.currentTarget.blur();
          }
        }}
        className="w-full min-w-0 bg-transparent text-zinc-100 font-mono text-[10px] focus:outline-none placeholder:text-zinc-500"
      />
    </label>
  );
};

export const FigmaAlignmentBar: React.FC<FigmaAlignmentBarProps> = React.memo(
  ({
    selectedNodeIds,
    nodes,
    layout,
    editableRootId,
    isFullScreenLocked,
    canvasBounds,
  }) => {
    const { t } = useI18n();
    const alignNodes = useStudioStore((s) => s.alignNodes);
    const distributeNodes = useStudioStore((s) => s.distributeNodes);
    const tidyUpNodes = useStudioStore((s) => s.tidyUpNodes);
    const setNodesSpacing = useStudioStore((s) => s.setNodesSpacing);
    const matchNodesSize = useStudioStore((s) => s.matchNodesSize);

    const [moreOpen, setMoreOpen] = useState(false);
    const menuRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
      if (!moreOpen) return;
      const onDown = (e: PointerEvent) => {
        if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
          setMoreOpen(false);
        }
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') setMoreOpen(false);
      };
      window.addEventListener('pointerdown', onDown, true);
      window.addEventListener('keydown', onKey);
      return () => {
        window.removeEventListener('pointerdown', onDown, true);
        window.removeEventListener('keydown', onKey);
      };
    }, [moreOpen]);

    const avail = useMemo(
      () =>
        computeAlignmentAvailability(
          selectedNodeIds,
          nodes,
          layout,
          editableRootId,
          isFullScreenLocked,
          canvasBounds
        ),
      [
        selectedNodeIds,
        nodes,
        layout,
        editableRootId,
        isFullScreenLocked,
        canvasBounds,
      ]
    );

    const isMac =
      typeof navigator !== 'undefined' &&
      /mac/i.test(window.uistudioDesktop?.platform || navigator.platform || '');
    const altKey = isMac ? '⌥' : 'Alt+';
    const distPrefix = isMac ? '⌃⌥' : 'Ctrl+Alt+';
    const tidyShortcut = isMac ? '⌃⌥⇧T' : 'Ctrl+Alt+Shift+T';

    const scopeSuffix = avail.alignsToParent
      ? t('alignment.scopeParent')
      : t('alignment.scopeSelection');

    const runAlign = (mode: FigmaAlignmentMode) => {
      alignNodes(selectedNodeIds, mode);
    };

    const buttons: {
      id: FigmaAlignmentMode;
      label: string;
      shortcut: string;
      disabled: boolean;
      icon: React.ReactNode;
    }[] = [
      {
        id: 'left',
        label: t('contextMenu.alignLeft'),
        shortcut: `${altKey}A`,
        disabled: !avail.canAlignX,
        icon: <AlignStartVertical className="w-3.5 h-3.5" />,
      },
      {
        id: 'centerH',
        label: t('contextMenu.alignCenterH'),
        shortcut: `${altKey}H`,
        disabled: !avail.canAlignX,
        icon: <AlignCenterVertical className="w-3.5 h-3.5" />,
      },
      {
        id: 'right',
        label: t('contextMenu.alignRight'),
        shortcut: `${altKey}D`,
        disabled: !avail.canAlignX,
        icon: <AlignEndVertical className="w-3.5 h-3.5" />,
      },
      {
        id: 'top',
        label: t('contextMenu.alignTop'),
        shortcut: `${altKey}W`,
        disabled: !avail.canAlignY,
        icon: <AlignStartHorizontal className="w-3.5 h-3.5" />,
      },
      {
        id: 'centerV',
        label: t('contextMenu.alignCenterV'),
        shortcut: `${altKey}V`,
        disabled: !avail.canAlignY,
        icon: <AlignCenterHorizontal className="w-3.5 h-3.5" />,
      },
      {
        id: 'bottom',
        label: t('contextMenu.alignBottom'),
        shortcut: `${altKey}S`,
        disabled: !avail.canAlignY,
        icon: <AlignEndHorizontal className="w-3.5 h-3.5" />,
      },
    ];

    const showMultiBar = avail.targetIds.length >= 2;
    const hasMoreActions = avail.canDistribute || avail.canMatchSize;

    return (
      <div
        data-testid="figma-alignment-bar"
        className="px-3 py-2 border-b border-zinc-800 bg-[#1a1b21] space-y-2"
      >
        {/* Main 6-button Figma Alignment Row + More/Distribute Dropdown */}
        <div className="flex items-center justify-between gap-0.5">
          <div className="flex items-center gap-0.5">
            {buttons.slice(0, 3).map((btn) => (
              <button
                key={btn.id}
                type="button"
                data-testid={`align-btn-${btn.id}`}
                disabled={btn.disabled}
                onClick={() => runAlign(btn.id)}
                title={`${btn.label} · ${scopeSuffix} (${btn.shortcut})`}
                className="p-1.5 rounded text-zinc-300 hover:bg-zinc-800 hover:text-white disabled:opacity-30 disabled:hover:bg-transparent disabled:cursor-not-allowed cursor-pointer transition-colors"
              >
                {btn.icon}
              </button>
            ))}
          </div>

          <div className="w-px h-4 bg-zinc-800 shrink-0" />

          <div className="flex items-center gap-0.5">
            {buttons.slice(3, 6).map((btn) => (
              <button
                key={btn.id}
                type="button"
                data-testid={`align-btn-${btn.id}`}
                disabled={btn.disabled}
                onClick={() => runAlign(btn.id)}
                title={`${btn.label} · ${scopeSuffix} (${btn.shortcut})`}
                className="p-1.5 rounded text-zinc-300 hover:bg-zinc-800 hover:text-white disabled:opacity-30 disabled:hover:bg-transparent disabled:cursor-not-allowed cursor-pointer transition-colors"
              >
                {btn.icon}
              </button>
            ))}
          </div>

          <div className="w-px h-4 bg-zinc-800 shrink-0" />

          {/* More / Distribute / Tidy Up Dropdown */}
          <div ref={menuRef} className="relative">
            <button
              type="button"
              data-testid="align-more-btn"
              disabled={!hasMoreActions}
              onClick={() => setMoreOpen((v) => !v)}
              title={t('alignment.moreOptions')}
              className={`inline-flex items-center gap-0.5 px-1.5 py-1.5 rounded text-zinc-300 hover:bg-zinc-800 hover:text-white disabled:opacity-30 disabled:hover:bg-transparent disabled:cursor-not-allowed cursor-pointer transition-colors ${
                moreOpen ? 'bg-zinc-800 text-white' : ''
              }`}
            >
              <MoreHorizontal className="w-3.5 h-3.5" />
              <ChevronDown className="w-2.5 h-2.5 text-zinc-500" />
            </button>

            {moreOpen && (
              <div
                data-testid="align-more-menu"
                className="absolute right-0 top-full mt-1 w-60 rounded-lg bg-[#22242c] border border-zinc-700 shadow-2xl py-1 z-50 text-[11px]"
              >
                <button
                  type="button"
                  data-testid="align-menu-tidy-up"
                  disabled={!avail.canTidyUp}
                  onClick={() => {
                    tidyUpNodes(selectedNodeIds);
                    setMoreOpen(false);
                  }}
                  className="w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-zinc-200 hover:bg-blue-600/25 disabled:opacity-35 disabled:hover:bg-transparent cursor-pointer disabled:cursor-not-allowed"
                >
                  <span className="inline-flex items-center gap-2 truncate">
                    <LayoutGrid className="w-3.5 h-3.5 text-zinc-400" />
                    {t('alignment.tidyUp')}
                  </span>
                  <span className="text-[10px] font-mono text-zinc-500 shrink-0">
                    {tidyShortcut}
                  </span>
                </button>

                <div className="my-1 border-t border-zinc-700/70" />

                <button
                  type="button"
                  data-testid="align-menu-dist-h"
                  disabled={!avail.canDistribute}
                  onClick={() => {
                    distributeNodes(selectedNodeIds, 'horizontal');
                    setMoreOpen(false);
                  }}
                  className="w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-zinc-200 hover:bg-blue-600/25 disabled:opacity-35 disabled:hover:bg-transparent cursor-pointer disabled:cursor-not-allowed"
                >
                  <span className="inline-flex items-center gap-2 truncate">
                    <AlignHorizontalSpaceAround className="w-3.5 h-3.5 text-zinc-400" />
                    {t('alignment.distributeHorizontalSpacing')}
                  </span>
                  <span className="text-[10px] font-mono text-zinc-500 shrink-0">
                    {distPrefix}H
                  </span>
                </button>

                <button
                  type="button"
                  data-testid="align-menu-dist-v"
                  disabled={!avail.canDistribute}
                  onClick={() => {
                    distributeNodes(selectedNodeIds, 'vertical');
                    setMoreOpen(false);
                  }}
                  className="w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-zinc-200 hover:bg-blue-600/25 disabled:opacity-35 disabled:hover:bg-transparent cursor-pointer disabled:cursor-not-allowed"
                >
                  <span className="inline-flex items-center gap-2 truncate">
                    <AlignVerticalSpaceAround className="w-3.5 h-3.5 text-zinc-400" />
                    {t('alignment.distributeVerticalSpacing')}
                  </span>
                  <span className="text-[10px] font-mono text-zinc-500 shrink-0">
                    {distPrefix}V
                  </span>
                </button>

                <div className="my-1 border-t border-zinc-700/70" />

                <button
                  type="button"
                  disabled={!avail.canMatchSize}
                  onClick={() => {
                    matchNodesSize(selectedNodeIds, 'width');
                    setMoreOpen(false);
                  }}
                  className="w-full px-2.5 py-1.5 flex items-center gap-2 text-zinc-200 hover:bg-blue-600/25 disabled:opacity-35 disabled:hover:bg-transparent cursor-pointer disabled:cursor-not-allowed"
                >
                  <Maximize2 className="w-3.5 h-3.5 text-zinc-400" />
                  {t('contextMenu.matchWidth')}
                </button>
                <button
                  type="button"
                  disabled={!avail.canMatchSize}
                  onClick={() => {
                    matchNodesSize(selectedNodeIds, 'height');
                    setMoreOpen(false);
                  }}
                  className="w-full px-2.5 py-1.5 flex items-center gap-2 text-zinc-200 hover:bg-blue-600/25 disabled:opacity-35 disabled:hover:bg-transparent cursor-pointer disabled:cursor-not-allowed"
                >
                  <Maximize2 className="w-3.5 h-3.5 text-zinc-400" />
                  {t('contextMenu.matchHeight')}
                </button>
                <button
                  type="button"
                  disabled={!avail.canMatchSize}
                  onClick={() => {
                    matchNodesSize(selectedNodeIds, 'both');
                    setMoreOpen(false);
                  }}
                  className="w-full px-2.5 py-1.5 flex items-center gap-2 text-zinc-200 hover:bg-blue-600/25 disabled:opacity-35 disabled:hover:bg-transparent cursor-pointer disabled:cursor-not-allowed"
                >
                  <Maximize2 className="w-3.5 h-3.5 text-zinc-400" />
                  {t('contextMenu.matchBoth')}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Multi-Selection Smart Spacing & Quick Tidy Up Row */}
        {showMultiBar && (
          <div className="flex items-center gap-1.5 pt-1 border-t border-zinc-800/80">
            {avail.spacing.horizontalGap !== null && (
              <SpacingInput
                label="↔"
                title={t('alignment.horizontalSpacingTooltip')}
                value={avail.spacing.horizontalGap}
                testId="align-spacing-h"
                onCommit={(v) => setNodesSpacing(selectedNodeIds, 'horizontal', v)}
              />
            )}
            {avail.spacing.verticalGap !== null && (
              <SpacingInput
                label="↕"
                title={t('alignment.verticalSpacingTooltip')}
                value={avail.spacing.verticalGap}
                testId="align-spacing-v"
                onCommit={(v) => setNodesSpacing(selectedNodeIds, 'vertical', v)}
              />
            )}
            {avail.canTidyUp && (
              <button
                type="button"
                data-testid="align-quick-tidy-up"
                onClick={() => tidyUpNodes(selectedNodeIds)}
                title={`${t('alignment.tidyUp')} (${tidyShortcut})`}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 border border-zinc-700/80 text-[10px] font-medium text-zinc-200 shrink-0 cursor-pointer transition-colors"
              >
                <LayoutGrid className="w-3 h-3 text-blue-400" />
                {t('alignment.tidyUp')}
              </button>
            )}
          </div>
        )}
      </div>
    );
  }
);
