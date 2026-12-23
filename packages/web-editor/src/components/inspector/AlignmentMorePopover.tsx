import React, { useState } from 'react';
import {
  ArrowLeftRight,
  Columns3,
  FlipHorizontal2,
  FlipVertical2,
  Grid2x2,
  LayoutGrid,
  Rows3,
  Sparkles,
  Unlink,
} from 'lucide-react';
import { useStudioStore } from '../../store/useStudioStore';
import type {
  AlignmentAvailability,
  MatchSizeStrategy,
} from '../../utils/figmaAlignment';
import { useI18n } from '../../i18n';
import {
  IconAnchorsToCorners,
  IconCornersToAnchors,
  IconDistCentersH,
  IconDistCentersV,
  IconDistGapH,
  IconDistGapV,
  IconSpaceBetweenH,
  IconSpaceBetweenV,
  IconSpaceEvenlyH,
  IconSpaceEvenlyV,
  IconStretchBoth,
  IconStretchX,
  IconStretchY,
} from './AlignmentIcons';

interface AlignmentMorePopoverProps {
  selectedNodeIds: string[];
  avail: AlignmentAvailability;
  singleLayoutGroupNodeId: string | null;
  onClose: () => void;
}

const VisualTileButton: React.FC<{
  icon: React.ReactNode;
  label: string;
  title: string;
  disabled?: boolean;
  testId?: string;
  onClick: () => void;
}> = ({ icon, label, title, disabled, testId, onClick }) => (
  <button
    type="button"
    data-testid={testId}
    disabled={disabled}
    onClick={onClick}
    title={title}
    className="flex flex-col items-center justify-center gap-1 py-1.5 px-1 rounded-md bg-zinc-900/70 hover:bg-blue-600/25 border border-zinc-800 hover:border-blue-500/45 text-zinc-200 disabled:opacity-30 disabled:hover:bg-zinc-900/70 disabled:hover:border-zinc-800 disabled:cursor-not-allowed cursor-pointer transition-colors"
  >
    {icon}
    <span className="text-[9.5px] leading-none text-zinc-300 truncate max-w-full">
      {label}
    </span>
  </button>
);

export const AlignmentMorePopover: React.FC<AlignmentMorePopoverProps> = ({
  selectedNodeIds,
  avail,
  singleLayoutGroupNodeId,
  onClose,
}) => {
  const { t } = useI18n();
  const [matchStrategy, setMatchStrategy] = useState<MatchSizeStrategy>('first');

  const distributeNodes = useStudioStore((s) => s.distributeNodes);
  const tidyUpNodes = useStudioStore((s) => s.tidyUpNodes);
  const swapNodePositions = useStudioStore((s) => s.swapNodePositions);
  const mirrorNodePositions = useStudioStore((s) => s.mirrorNodePositions);
  const snapNodesToGrid = useStudioStore((s) => s.snapNodesToGrid);
  const matchNodesSize = useStudioStore((s) => s.matchNodesSize);
  const stretchNodesToParent = useStudioStore((s) => s.stretchNodesToParent);
  const cornersToAnchors = useStudioStore((s) => s.cornersToAnchors);
  const anchorsToCorners = useStudioStore((s) => s.anchorsToCorners);
  const wrapNodesInLayoutGroup = useStudioStore((s) => s.wrapNodesInLayoutGroup);
  const bakeLayoutGroup = useStudioStore((s) => s.bakeLayoutGroup);

  const isMac =
    typeof navigator !== 'undefined' &&
    /mac/i.test(window.uistudioDesktop?.platform || navigator.platform || '');
  const distPrefix = isMac ? '⌃⌥' : 'Ctrl+Alt+';
  const tidyShortcut = isMac ? '⌃⌥⇧T' : 'Ctrl+Alt+Shift+T';

  const runAndClose = (fn: () => void) => {
    fn();
    onClose();
  };

  const canRunMatch =
    matchStrategy === 'parent'
      ? avail.canStretch
      : avail.canMatchSize;

  return (
    <div
      data-testid="align-more-menu"
      className="absolute right-0 top-full mt-1.5 w-[238px] max-h-[calc(100vh-148px)] overflow-y-auto rounded-xl bg-[#20222a] border border-zinc-700/90 shadow-[0_18px_48px_rgba(0,0,0,0.65)] p-2 z-50 space-y-2.5 text-[11px]"
    >
      {/* SECTION 1: DISTRIBUTE (Visual Icon Grid) */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[9.5px] font-semibold uppercase tracking-wider text-zinc-500 px-0.5">
          <span>{t('alignment.sectionDistribute')}</span>
        </div>
        <div className="grid grid-cols-4 gap-1">
          <VisualTileButton
            testId="align-menu-dist-h"
            icon={<IconDistGapH />}
            label={t('alignment.shortGapH')}
            title={`${t('alignment.distributeHorizontalSpacing')} (${distPrefix}H)`}
            disabled={!avail.canDistribute}
            onClick={() => runAndClose(() => distributeNodes(selectedNodeIds, 'horizontal'))}
          />
          <VisualTileButton
            testId="align-menu-dist-v"
            icon={<IconDistGapV />}
            label={t('alignment.shortGapV')}
            title={`${t('alignment.distributeVerticalSpacing')} (${distPrefix}V)`}
            disabled={!avail.canDistribute}
            onClick={() => runAndClose(() => distributeNodes(selectedNodeIds, 'vertical'))}
          />
          <VisualTileButton
            testId="align-menu-centers-h"
            icon={<IconDistCentersH />}
            label={t('alignment.shortCentersH')}
            title={t('alignment.distributeCentersH')}
            disabled={!avail.canDistribute}
            onClick={() =>
              runAndClose(() => distributeNodes(selectedNodeIds, 'horizontalCenters'))
            }
          />
          <VisualTileButton
            testId="align-menu-centers-v"
            icon={<IconDistCentersV />}
            label={t('alignment.shortCentersV')}
            title={t('alignment.distributeCentersV')}
            disabled={!avail.canDistribute}
            onClick={() =>
              runAndClose(() => distributeNodes(selectedNodeIds, 'verticalCenters'))
            }
          />
          <VisualTileButton
            testId="align-menu-between-h"
            icon={<IconSpaceBetweenH />}
            label={t('alignment.shortBetweenH')}
            title={t('alignment.spaceBetweenH')}
            disabled={!avail.canSpaceInParent}
            onClick={() =>
              runAndClose(() => distributeNodes(selectedNodeIds, 'spaceBetweenH'))
            }
          />
          <VisualTileButton
            testId="align-menu-between-v"
            icon={<IconSpaceBetweenV />}
            label={t('alignment.shortBetweenV')}
            title={t('alignment.spaceBetweenV')}
            disabled={!avail.canSpaceInParent}
            onClick={() =>
              runAndClose(() => distributeNodes(selectedNodeIds, 'spaceBetweenV'))
            }
          />
          <VisualTileButton
            testId="align-menu-evenly-h"
            icon={<IconSpaceEvenlyH />}
            label={t('alignment.shortEvenlyH')}
            title={t('alignment.spaceEvenlyH')}
            disabled={!avail.canSpaceInParent}
            onClick={() =>
              runAndClose(() => distributeNodes(selectedNodeIds, 'spaceEvenlyH'))
            }
          />
          <VisualTileButton
            testId="align-menu-evenly-v"
            icon={<IconSpaceEvenlyV />}
            label={t('alignment.shortEvenlyV')}
            title={t('alignment.spaceEvenlyV')}
            disabled={!avail.canSpaceInParent}
            onClick={() =>
              runAndClose(() => distributeNodes(selectedNodeIds, 'spaceEvenlyV'))
            }
          />
        </div>
      </div>

      <div className="border-t border-zinc-800" />

      {/* SECTION 2: ARRANGE & PIXEL GRID */}
      <div className="space-y-1.5">
        <div className="text-[9.5px] font-semibold uppercase tracking-wider text-zinc-500 px-0.5">
          {t('alignment.sectionArrangeGrid')}
        </div>
        <div className="grid grid-cols-4 gap-1">
          <VisualTileButton
            testId="align-menu-tidy-up"
            icon={<LayoutGrid className="w-3.5 h-3.5 text-blue-400" />}
            label={t('alignment.shortTidy')}
            title={`${t('alignment.tidyUp')} (${tidyShortcut})`}
            disabled={!avail.canTidyUp}
            onClick={() => runAndClose(() => tidyUpNodes(selectedNodeIds))}
          />
          <VisualTileButton
            testId="align-menu-swap"
            icon={<ArrowLeftRight className="w-3.5 h-3.5 text-emerald-400" />}
            label={t('alignment.shortSwap')}
            title={t('alignment.swapPositions')}
            disabled={!avail.canSwap}
            onClick={() => runAndClose(() => swapNodePositions(selectedNodeIds))}
          />
          <VisualTileButton
            testId="align-menu-mirror-h"
            icon={<FlipHorizontal2 className="w-3.5 h-3.5 text-zinc-300" />}
            label={t('alignment.shortMirrorH')}
            title={t('alignment.mirrorPositionsH')}
            disabled={!avail.canMirror}
            onClick={() =>
              runAndClose(() => mirrorNodePositions(selectedNodeIds, 'horizontal'))
            }
          />
          <VisualTileButton
            testId="align-menu-mirror-v"
            icon={<FlipVertical2 className="w-3.5 h-3.5 text-zinc-300" />}
            label={t('alignment.shortMirrorV')}
            title={t('alignment.mirrorPositionsV')}
            disabled={!avail.canMirror}
            onClick={() =>
              runAndClose(() => mirrorNodePositions(selectedNodeIds, 'vertical'))
            }
          />
        </div>

        {/* Pixel / 8pt Grid Snap Segmented Bar */}
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <span className="text-[10px] text-zinc-400 truncate">
            {t('alignment.snapPixelGrid')}
          </span>
          <div className="inline-flex rounded-md bg-zinc-900 border border-zinc-800 p-0.5 shrink-0">
            {([1, 4, 8] as const).map((step) => (
              <button
                key={step}
                type="button"
                data-testid={`align-snap-grid-${step}`}
                disabled={avail.targetIds.length === 0}
                onClick={() =>
                  runAndClose(() => snapNodesToGrid(selectedNodeIds, step))
                }
                title={t('alignment.snapGridTooltip', { step })}
                className="px-1.5 py-0.5 rounded text-[10px] font-mono text-zinc-300 hover:bg-blue-600/30 hover:text-white disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed transition-colors"
              >
                {step}px
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="border-t border-zinc-800" />

      {/* SECTION 3: MATCH SIZE (Compact Strategy Segmented Control + 3 Action Buttons) */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-1.5">
          <span className="text-[9.5px] font-semibold uppercase tracking-wider text-zinc-500 px-0.5">
            {t('contextMenu.matchSize')}
          </span>
          <div className="inline-flex rounded-md bg-zinc-900 border border-zinc-800 p-0.5">
            {(
              [
                { id: 'first', label: t('alignment.matchRefFirst') },
                { id: 'largest', label: t('alignment.matchRefLargest') },
                { id: 'smallest', label: t('alignment.matchRefSmallest') },
                { id: 'parent', label: t('alignment.matchRefParent') },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMatchStrategy(opt.id)}
                className={`px-1.5 py-0.5 rounded text-[9.5px] cursor-pointer transition-colors ${
                  matchStrategy === opt.id
                    ? 'bg-blue-600/35 text-blue-100 font-semibold'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-3 gap-1">
          {(
            [
              { axis: 'width', label: t('alignment.shortWidth') },
              { axis: 'height', label: t('alignment.shortHeight') },
              { axis: 'both', label: t('alignment.shortBoth') },
            ] as const
          ).map((item) => (
            <button
              key={item.axis}
              type="button"
              disabled={!canRunMatch}
              onClick={() =>
                runAndClose(() =>
                  matchNodesSize(selectedNodeIds, item.axis, matchStrategy)
                )
              }
              className="py-1 px-1.5 rounded-md bg-zinc-900/70 hover:bg-blue-600/25 border border-zinc-800 hover:border-blue-500/45 text-[10px] text-zinc-200 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed transition-colors"
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="border-t border-zinc-800" />

      {/* SECTION 4: UNITY RECTTRANSFORM & LAYOUTGROUP */}
      <div className="space-y-1.5">
        <div className="text-[9.5px] font-semibold uppercase tracking-wider text-zinc-500 px-0.5">
          {t('alignment.sectionUnityLayout')}
        </div>
        <div className="grid grid-cols-3 gap-1">
          <VisualTileButton
            testId="align-stretch-x"
            icon={<IconStretchX />}
            label={t('alignment.shortStretchX')}
            title={t('alignment.stretchHorizontal')}
            disabled={!avail.canStretch}
            onClick={() =>
              runAndClose(() => stretchNodesToParent(selectedNodeIds, 'horizontal'))
            }
          />
          <VisualTileButton
            testId="align-stretch-y"
            icon={<IconStretchY />}
            label={t('alignment.shortStretchY')}
            title={t('alignment.stretchVertical')}
            disabled={!avail.canStretch}
            onClick={() =>
              runAndClose(() => stretchNodesToParent(selectedNodeIds, 'vertical'))
            }
          />
          <VisualTileButton
            testId="align-stretch-both"
            icon={<IconStretchBoth />}
            label={t('alignment.shortStretchBoth')}
            title={t('alignment.stretchBoth')}
            disabled={!avail.canStretch}
            onClick={() =>
              runAndClose(() => stretchNodesToParent(selectedNodeIds, 'both'))
            }
          />
        </div>

        {/* Complementary Unity Anchor Pair */}
        <div className="grid grid-cols-2 gap-1">
          <button
            type="button"
            data-testid="align-corners-to-anchors"
            disabled={avail.targetIds.length === 0}
            onClick={() => runAndClose(() => cornersToAnchors(selectedNodeIds))}
            title={t('alignment.cornersToAnchorsTooltip')}
            className="flex items-center justify-center gap-1.5 py-1 px-1.5 rounded-md bg-zinc-900/70 hover:bg-blue-600/25 border border-zinc-800 hover:border-blue-500/45 text-[10px] text-zinc-200 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed transition-colors"
          >
            <IconCornersToAnchors className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{t('alignment.cornersToAnchors')}</span>
          </button>
          <button
            type="button"
            data-testid="align-anchors-to-corners"
            disabled={!avail.canStretch}
            onClick={() =>
              runAndClose(() => {
                for (const id of avail.targetIds) {
                  anchorsToCorners(id);
                }
              })
            }
            title={t('contextMenu.anchorsToCorners')}
            className="flex items-center justify-center gap-1.5 py-1 px-1.5 rounded-md bg-zinc-900/70 hover:bg-blue-600/25 border border-zinc-800 hover:border-blue-500/45 text-[10px] text-zinc-200 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed transition-colors"
          >
            <IconAnchorsToCorners className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{t('alignment.shortAnchorsToCorners')}</span>
          </button>
        </div>

        {/* Unity Auto LayoutGroup (Figma Shift+A equivalent) */}
        <div className="flex items-center justify-between gap-1.5 pt-0.5">
          <span className="text-[10px] text-zinc-400 shrink-0">
            LayoutGroup
          </span>
          <div className="grid grid-cols-4 gap-1 flex-1">
            {(
              [
                {
                  kind: 'auto',
                  icon: <Sparkles className="w-3 h-3 text-blue-400" />,
                  title: `${t('alignment.wrapLayoutAuto')} (Shift+A)`,
                },
                {
                  kind: 'horizontal',
                  icon: <Columns3 className="w-3 h-3 text-zinc-300" />,
                  title: t('alignment.wrapLayoutHorizontal'),
                },
                {
                  kind: 'vertical',
                  icon: <Rows3 className="w-3 h-3 text-zinc-300" />,
                  title: t('alignment.wrapLayoutVertical'),
                },
                {
                  kind: 'grid',
                  icon: <Grid2x2 className="w-3 h-3 text-zinc-300" />,
                  title: t('alignment.wrapLayoutGrid'),
                },
              ] as const
            ).map((btn) => (
              <button
                key={btn.kind}
                type="button"
                data-testid={`align-wrap-lg-${btn.kind}`}
                disabled={!avail.canWrapLayoutGroup}
                onClick={() =>
                  runAndClose(() =>
                    wrapNodesInLayoutGroup(selectedNodeIds, btn.kind)
                  )
                }
                title={btn.title}
                className="flex items-center justify-center py-1 rounded-md bg-zinc-900/80 hover:bg-blue-600/25 border border-zinc-800 hover:border-blue-500/45 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed transition-colors"
              >
                {btn.icon}
              </button>
            ))}
          </div>
        </div>

        {/* Contextual Bake LayoutGroup button */}
        {singleLayoutGroupNodeId && (
          <button
            type="button"
            data-testid="align-bake-layout-group"
            onClick={() =>
              runAndClose(() => bakeLayoutGroup(singleLayoutGroupNodeId))
            }
            title={t('alignment.bakeLayoutGroupTooltip')}
            className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-[10px] font-medium text-amber-200 cursor-pointer transition-colors"
          >
            <Unlink className="w-3 h-3 text-amber-400 shrink-0" />
            <span>{t('alignment.bakeLayoutGroup')}</span>
          </button>
        )}
      </div>
    </div>
  );
};
