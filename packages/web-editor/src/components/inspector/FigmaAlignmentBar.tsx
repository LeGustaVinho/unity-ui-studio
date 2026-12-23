import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { UINode } from '@unity-ui-studio/schema';
import type { ComputedRect } from '@unity-ui-studio/layout-engine';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignStartVertical,
  Anchor,
  ArrowLeftRight,
  Box,
  ChevronDown,
  KeyRound,
  LayoutGrid,
  Monitor,
  MoreHorizontal,
  Sparkles,
  Unlink,
  Wand2,
} from 'lucide-react';
import { useStudioStore } from '../../store/useStudioStore';
import {
  type AlignmentReferenceMode,
  type CanvasBoundsBox,
  computeAlignmentAvailability,
  type FigmaAlignmentMode,
} from '../../utils/figmaAlignment';
import { isNodeEffectivelyLocked } from '../../utils/canvasSelection';
import { useI18n } from '../../i18n';
import { AlignmentMorePopover } from './AlignmentMorePopover';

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
    const tidyUpNodes = useStudioStore((s) => s.tidyUpNodes);
    const setNodesSpacing = useStudioStore((s) => s.setNodesSpacing);
    const swapNodePositions = useStudioStore((s) => s.swapNodePositions);
    const wrapNodesInLayoutGroup = useStudioStore(
      (s) => s.wrapNodesInLayoutGroup
    );
    const bakeLayoutGroup = useStudioStore((s) => s.bakeLayoutGroup);
    const alignmentReference = useStudioStore((s) => s.alignmentReference);
    const alignmentSyncAnchor = useStudioStore((s) => s.alignmentSyncAnchor);
    const setAlignmentReference = useStudioStore(
      (s) => s.setAlignmentReference
    );
    const setAlignmentSyncAnchor = useStudioStore(
      (s) => s.setAlignmentSyncAnchor
    );

    const [moreOpen, setMoreOpen] = useState(false);
    const [refMenuOpen, setRefMenuOpen] = useState(false);
    const [shiftHeld, setShiftHeld] = useState(false);
    const moreRef = useRef<HTMLDivElement | null>(null);
    const refMenuRef = useRef<HTMLDivElement | null>(null);

    // Live visual feedback when user holds Shift (temporary Unity Sync Anchor modifier)
    useEffect(() => {
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Shift') setShiftHeld(true);
      };
      const onKeyUp = (e: KeyboardEvent) => {
        if (e.key === 'Shift') setShiftHeld(false);
      };
      const onBlur = () => setShiftHeld(false);
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      window.addEventListener('blur', onBlur);
      return () => {
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup', onKeyUp);
        window.removeEventListener('blur', onBlur);
      };
    }, []);

    useEffect(() => {
      if (!moreOpen && !refMenuOpen) return;
      const onDown = (e: PointerEvent) => {
        const target = e.target as Node;
        if (moreOpen && moreRef.current && !moreRef.current.contains(target)) {
          setMoreOpen(false);
        }
        if (
          refMenuOpen &&
          refMenuRef.current &&
          !refMenuRef.current.contains(target)
        ) {
          setRefMenuOpen(false);
        }
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          setMoreOpen(false);
          setRefMenuOpen(false);
        }
      };
      window.addEventListener('pointerdown', onDown, true);
      window.addEventListener('keydown', onKey);
      return () => {
        window.removeEventListener('pointerdown', onDown, true);
        window.removeEventListener('keydown', onKey);
      };
    }, [moreOpen, refMenuOpen]);

    const avail = useMemo(
      () =>
        computeAlignmentAvailability(
          selectedNodeIds,
          nodes,
          layout,
          editableRootId,
          isFullScreenLocked,
          canvasBounds,
          alignmentReference
        ),
      [
        selectedNodeIds,
        nodes,
        layout,
        editableRootId,
        isFullScreenLocked,
        canvasBounds,
        alignmentReference,
      ]
    );

    const activeAltKind = useStudioStore((s) =>
      !s.editingPrefabId && s.activeScreenId && s.activeAlternativeId
        ? s.project.screens[s.activeScreenId]?.alternatives?.[
            s.activeAlternativeId
          ]?.kind ?? null
        : null
    );
    const singleLayoutGroupNodeId = useMemo(() => {
      if (selectedNodeIds.length !== 1) return null;
      if (activeAltKind === 'state') return null;
      const nid = selectedNodeIds[0];
      const n = nodes[nid];
      if (!n || isNodeEffectivelyLocked(nid, nodes)) return null;
      const hasLg = n.components.some(
        (c) =>
          c.type === 'HorizontalLayoutGroup' ||
          c.type === 'VerticalLayoutGroup' ||
          c.type === 'GridLayoutGroup'
      );
      return hasLg ? nid : null;
    }, [selectedNodeIds, nodes, activeAltKind]);

    const isMac =
      typeof navigator !== 'undefined' &&
      /mac/i.test(window.uistudioDesktop?.platform || navigator.platform || '');
    const altKey = isMac ? '⌥' : 'Alt+';
    const tidyShortcut = isMac ? '⌃⌥⇧T' : 'Ctrl+Alt+Shift+T';

    const effectiveSyncAnchor =
      (alignmentSyncAnchor || shiftHeld) && avail.targetIds.length === 1;

    const scopeLabel = useMemo(() => {
      if (avail.effectiveReference === 'keyObject') {
        return avail.referenceNodeName
          ? `${t('alignment.refKeyShort')}: ${avail.referenceNodeName}`
          : t('alignment.refKeyShort');
      }
      if (avail.effectiveReference === 'parent') {
        return avail.referenceNodeName
          ? avail.referenceNodeName
          : t('alignment.scopeParent');
      }
      if (avail.effectiveReference === 'canvas') {
        return t('alignment.refCanvas');
      }
      return t('alignment.scopeSelection');
    }, [avail.effectiveReference, avail.referenceNodeName, t]);

    const refPillIcon =
      alignmentReference === 'keyObject' ? (
        <KeyRound className="w-3 h-3 text-amber-400 shrink-0" />
      ) : alignmentReference === 'parent' ? (
        <Box className="w-3 h-3 text-blue-400 shrink-0" />
      ) : alignmentReference === 'canvas' ? (
        <Monitor className="w-3 h-3 text-indigo-400 shrink-0" />
      ) : (
        <Wand2 className="w-3 h-3 text-zinc-400 shrink-0" />
      );

    const runAlign = (
      mode: FigmaAlignmentMode,
      e: React.MouseEvent<HTMLButtonElement>
    ) => {
      alignNodes(selectedNodeIds, mode, {
        reference: alignmentReference,
        syncAnchor: alignmentSyncAnchor || e.shiftKey,
      });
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
    const canOpenMore =
      avail.targetIds.length > 0 || Boolean(singleLayoutGroupNodeId);

    const refOptions: {
      id: AlignmentReferenceMode;
      label: string;
      desc: string;
      icon: React.ReactNode;
    }[] = [
      {
        id: 'auto',
        label: t('alignment.refAuto'),
        desc: t('alignment.refAutoDesc'),
        icon: <Wand2 className="w-3.5 h-3.5 text-blue-400 shrink-0" />,
      },
      {
        id: 'keyObject',
        label: t('alignment.refKey'),
        desc: t('alignment.refKeyDesc'),
        icon: <KeyRound className="w-3.5 h-3.5 text-amber-400 shrink-0" />,
      },
      {
        id: 'parent',
        label: t('alignment.refParent'),
        desc: t('alignment.refParentDesc'),
        icon: <Box className="w-3.5 h-3.5 text-sky-400 shrink-0" />,
      },
      {
        id: 'canvas',
        label: t('alignment.refCanvas'),
        desc: t('alignment.refCanvasDesc'),
        icon: <Monitor className="w-3.5 h-3.5 text-indigo-400 shrink-0" />,
      },
    ];

    return (
      <div
        data-testid="figma-alignment-bar"
        className="px-2.5 py-2 border-b border-zinc-800 bg-[#1a1b21] space-y-1.5"
      >
        {/* Row 1: Classic 6 Figma Alignment Buttons + Visual Popover Trigger */}
        <div className="flex items-center justify-between gap-0.5">
          <div className="flex items-center gap-0.5">
            {buttons.slice(0, 3).map((btn) => (
              <button
                key={btn.id}
                type="button"
                data-testid={`align-btn-${btn.id}`}
                disabled={btn.disabled}
                onClick={(e) => runAlign(btn.id, e)}
                title={`${btn.label} · ${scopeLabel}${
                  effectiveSyncAnchor ? ` · +${t('alignment.syncAnchorShort')}` : ''
                } (${btn.shortcut})`}
                className={`relative p-1.5 rounded text-zinc-300 hover:bg-zinc-800 hover:text-white disabled:opacity-30 disabled:hover:bg-transparent disabled:cursor-not-allowed cursor-pointer transition-colors ${
                  effectiveSyncAnchor && !btn.disabled
                    ? 'ring-1 ring-amber-400/45 bg-amber-500/10 text-amber-100'
                    : ''
                }`}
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
                onClick={(e) => runAlign(btn.id, e)}
                title={`${btn.label} · ${scopeLabel}${
                  effectiveSyncAnchor ? ` · +${t('alignment.syncAnchorShort')}` : ''
                } (${btn.shortcut})`}
                className={`relative p-1.5 rounded text-zinc-300 hover:bg-zinc-800 hover:text-white disabled:opacity-30 disabled:hover:bg-transparent disabled:cursor-not-allowed cursor-pointer transition-colors ${
                  effectiveSyncAnchor && !btn.disabled
                    ? 'ring-1 ring-amber-400/45 bg-amber-500/10 text-amber-100'
                    : ''
                }`}
              >
                {btn.icon}
              </button>
            ))}
          </div>

          <div className="w-px h-4 bg-zinc-800 shrink-0" />

          {/* Visual Popover Trigger */}
          <div ref={moreRef} className="relative">
            <button
              type="button"
              data-testid="align-more-btn"
              disabled={!canOpenMore}
              onClick={() => {
                setRefMenuOpen(false);
                setMoreOpen((v) => !v);
              }}
              title={t('alignment.moreOptions')}
              className={`inline-flex items-center gap-0.5 px-1.5 py-1.5 rounded text-zinc-300 hover:bg-zinc-800 hover:text-white disabled:opacity-30 disabled:hover:bg-transparent disabled:cursor-not-allowed cursor-pointer transition-colors ${
                moreOpen ? 'bg-zinc-800 text-white' : ''
              }`}
            >
              <MoreHorizontal className="w-3.5 h-3.5" />
              <ChevronDown className="w-2.5 h-2.5 text-zinc-500" />
            </button>

            {moreOpen && (
              <AlignmentMorePopover
                selectedNodeIds={selectedNodeIds}
                avail={avail}
                singleLayoutGroupNodeId={singleLayoutGroupNodeId}
                onClose={() => setMoreOpen(false)}
              />
            )}
          </div>
        </div>

        {/* Row 2: Compact Visual Reference Pill ("Align To") + Unity Sync Anchor Toggle */}
        <div className="flex items-center justify-between gap-1.5">
          <div ref={refMenuRef} className="relative min-w-0 flex-1">
            <button
              type="button"
              data-testid="align-ref-btn"
              onClick={() => {
                setMoreOpen(false);
                setRefMenuOpen((v) => !v);
              }}
              title={t('alignment.alignToTooltip')}
              className={`w-full inline-flex items-center justify-between gap-1 px-2 py-0.5 rounded-md border text-[10px] transition-colors cursor-pointer ${
                alignmentReference === 'keyObject'
                  ? 'bg-amber-500/12 border-amber-500/35 text-amber-100'
                  : alignmentReference !== 'auto'
                    ? 'bg-blue-500/12 border-blue-500/35 text-blue-100'
                    : 'bg-zinc-900/80 border-zinc-800 hover:border-zinc-700 text-zinc-300'
              }`}
            >
              <span className="inline-flex items-center gap-1.5 min-w-0">
                {refPillIcon}
                <span className="truncate">{scopeLabel}</span>
              </span>
              <ChevronDown className="w-2.5 h-2.5 text-zinc-500 shrink-0" />
            </button>

            {refMenuOpen && (
              <div
                data-testid="align-ref-menu"
                className="absolute left-0 top-full mt-1 w-56 rounded-xl bg-[#20222a] border border-zinc-700/90 shadow-2xl p-1 z-50 space-y-0.5"
              >
                {refOptions.map((opt) => {
                  const active = alignmentReference === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`align-ref-opt-${opt.id}`}
                      onClick={() => {
                        setAlignmentReference(opt.id);
                        setRefMenuOpen(false);
                      }}
                      className={`w-full text-left px-2 py-1.5 rounded-lg flex items-start gap-2 transition-colors cursor-pointer ${
                        active
                          ? 'bg-blue-600/25 border border-blue-500/40'
                          : 'hover:bg-zinc-800/80 border border-transparent'
                      }`}
                    >
                      <span className="mt-0.5">{opt.icon}</span>
                      <span className="min-w-0">
                        <span className="block text-[11px] font-medium text-zinc-100 leading-tight">
                          {opt.label}
                        </span>
                        <span className="block text-[9.5px] text-zinc-400 leading-snug mt-0.5">
                          {opt.desc}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <button
            type="button"
            data-testid="align-sync-anchor-toggle"
            onClick={() => setAlignmentSyncAnchor(!alignmentSyncAnchor)}
            title={t('alignment.syncAnchorTooltip')}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-medium shrink-0 cursor-pointer transition-colors ${
              alignmentSyncAnchor || (shiftHeld && avail.targetIds.length === 1)
                ? 'bg-amber-500/20 border-amber-400/50 text-amber-200 shadow-[0_0_8px_rgba(251,191,36,0.18)]'
                : 'bg-zinc-900/80 border-zinc-800 hover:border-zinc-700 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Anchor className="w-3 h-3 shrink-0" />
            <span>{t('alignment.syncAnchorShort')}</span>
          </button>
        </div>

        {/* Row 3a: Multi-Selection Smart Spacing + Quick Arrange/Layout Actions */}
        {showMultiBar && (
          <div className="flex items-center gap-1 pt-1 border-t border-zinc-800/80">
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
            {avail.canSwap && (
              <button
                type="button"
                data-testid="align-quick-swap"
                onClick={() => swapNodePositions(selectedNodeIds)}
                title={t('alignment.swapPositions')}
                className="p-1 rounded bg-zinc-800/90 hover:bg-zinc-700 border border-zinc-700/80 text-emerald-300 shrink-0 cursor-pointer transition-colors"
              >
                <ArrowLeftRight className="w-3 h-3" />
              </button>
            )}
            {avail.canTidyUp && (
              <button
                type="button"
                data-testid="align-quick-tidy-up"
                onClick={() => tidyUpNodes(selectedNodeIds)}
                title={`${t('alignment.tidyUp')} (${tidyShortcut})`}
                className="p-1 rounded bg-zinc-800/90 hover:bg-zinc-700 border border-zinc-700/80 text-blue-300 shrink-0 cursor-pointer transition-colors"
              >
                <LayoutGrid className="w-3 h-3" />
              </button>
            )}
            {avail.canWrapLayoutGroup && (
              <button
                type="button"
                data-testid="align-quick-layout-group"
                onClick={() => wrapNodesInLayoutGroup(selectedNodeIds, 'auto')}
                title={`${t('alignment.wrapLayoutAuto')} (Shift+A)`}
                className="p-1 rounded bg-zinc-800/90 hover:bg-zinc-700 border border-zinc-700/80 text-indigo-300 shrink-0 cursor-pointer transition-colors"
              >
                <Sparkles className="w-3 h-3" />
              </button>
            )}
          </div>
        )}

        {/* Row 3b: Contextual Bake LayoutGroup Pill (when 1 container with LayoutGroup is selected) */}
        {singleLayoutGroupNodeId && !showMultiBar && (
          <div className="pt-1 border-t border-zinc-800/80">
            <button
              type="button"
              data-testid="align-quick-bake-lg"
              onClick={() => bakeLayoutGroup(singleLayoutGroupNodeId)}
              title={t('alignment.bakeLayoutGroupTooltip')}
              className="w-full inline-flex items-center justify-center gap-1.5 py-1 px-2 rounded-md bg-amber-500/12 hover:bg-amber-500/22 border border-amber-500/30 text-[10px] font-medium text-amber-200 cursor-pointer transition-colors"
            >
              <Unlink className="w-3 h-3 text-amber-400 shrink-0" />
              <span>{t('alignment.bakeLayoutGroup')}</span>
            </button>
          </div>
        )}
      </div>
    );
  }
);
