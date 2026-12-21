import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Handle,
  NodeProps,
  Position,
  useStore as useFlowStore,
  useUpdateNodeInternals,
} from '@xyflow/react';
import { computeCanvasMetrics } from '@unity-ui-studio/layout-engine';
import { AlternativeKind, ScreenDocument, ScreenTransition } from '@unity-ui-studio/schema';
import {
  FlowViewMode,
  getScreenVariantView,
  useStudioStore,
} from '../../store/useStudioStore';
import { openConfirmDialog, openPromptDialog } from '../../store/useDialogStore';
import {
  ContextMenuEntry,
  openContextMenuFromEvent,
} from '../../store/useContextMenuStore';
import { rgbaToCss } from '../../utils/color';
import {
  getCachedExpandedTree,
  getCachedResolvedLayout,
} from '../../utils/layoutCache';
import { useCachedScreenThumbnail } from '../../utils/screenThumbnailRenderer';
import {
  computeFlowPreviewDimensions,
  VIEW_FLOW_NODE_MIN_WIDTH,
} from '../../utils/flowAutoArrange';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Copy,
  CornerDownLeft,
  Eye,
  GitBranch,
  Layers,
  Palette,
  Pencil,
  Plus,
  Smartphone,
  Sparkles,
  SquareStack,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useI18n } from '../../i18n';

export interface FlowTargetSummary {
  targetId: string;
  targetName: string;
  targetX: number;
  targetAltName?: string;
  targetAltKind?: AlternativeKind;
}

export interface ScreenFlowNodeData extends Record<string, unknown> {
  screen: ScreenDocument;
  featureName: string;
  featureColor: string;
  transitions: ScreenTransition[];
  targetSummaryByTransitionId: Record<string, FlowTargetSummary>;
  visibleScreenIds: ReadonlySet<string>;
  previewAltId: string | null;
  flowViewMode: FlowViewMode;
  onChangePreviewAlt: (screenId: string, altId: string | null) => void;
  /** When true (image export), never skip thumbnails at low zoom and expose readiness attribute */
  renderExportMode?: boolean;
}

function clamp(v: number, min: number, max: number): number {
  if (min > max) return (min + max) / 2;
  return Math.max(min, Math.min(max, v));
}

const selectIsLowZoom = (s: { transform: [number, number, number] }) =>
  s.transform[2] < 0.35;

export const ScreenFlowNode: React.FC<NodeProps> = React.memo(({
  id,
  data,
  selected,
}) => {
  const { t } = useI18n();
  const updateNodeInternals = useUpdateNodeInternals();
  const isLowZoomStore = useFlowStore(selectIsLowZoom);
  const {
    screen,
    featureName,
    featureColor,
    transitions,
    visibleScreenIds,
    previewAltId,
    flowViewMode,
    onChangePreviewAlt,
    renderExportMode = false,
  } = data as ScreenFlowNodeData;
  const isLowZoom = renderExportMode ? false : isLowZoomStore;

  // Narrow Zustand selectors (never subscribe to root `s.project`!)
  const canvasConfig = useStudioStore((s) => s.project.canvasConfig);
  const prefabs = useStudioStore((s) => s.project.prefabs);
  const sprites = useStudioStore((s) => s.project.assets.sprites);
  const fonts = useStudioStore((s) => s.project.assets.fonts);
  const tmpStyles = useStudioStore((s) => s.project.assets.tmpStyles);
  const selectScreen = useStudioStore((s) => s.selectScreen);
  const selectNodes = useStudioStore((s) => s.selectNodes);
  const addScreenAlternative = useStudioStore((s) => s.addScreenAlternative);
  const renameScreenAlternative = useStudioStore(
    (s) => s.renameScreenAlternative
  );
  const duplicateScreenAlternative = useStudioStore(
    (s) => s.duplicateScreenAlternative
  );
  const promoteAlternativeToDefault = useStudioStore(
    (s) => s.promoteAlternativeToDefault
  );
  const deleteScreenAlternative = useStudioStore(
    (s) => s.deleteScreenAlternative
  );
  const upsertButtonTransition = useStudioStore((s) => s.upsertButtonTransition);
  const deleteTransition = useStudioStore((s) => s.deleteTransition);
  const setMode = useStudioStore((s) => s.setMode);

  const isEditMode = flowViewMode === 'edit';
  const [viewAltsExpanded, setViewAltsExpanded] = useState(false);

  useEffect(() => {
    if (flowViewMode === 'view') {
      setViewAltsExpanded(false);
    }
  }, [flowViewMode]);

  const isAltsListExpanded = isEditMode || viewAltsExpanded;

  const altOrder =
    screen.alternativeOrder ?? Object.keys(screen.alternatives ?? {});
  const alternatives = altOrder
    .map((altId) => screen.alternatives?.[altId])
    .filter((a): a is NonNullable<typeof a> => Boolean(a));

  const effectiveAltId =
    previewAltId && screen.alternatives?.[previewAltId] ? previewAltId : null;
  const activeAlt = effectiveAltId
    ? screen.alternatives?.[effectiveAltId] ?? null
    : null;
  const view = getScreenVariantView(screen, effectiveAltId)!;

  const metrics = useMemo(
    () =>
      computeCanvasMetrics(
        canvasConfig,
        canvasConfig.referenceResolution
      ),
    [canvasConfig]
  );

  const expanded = useMemo(
    () => getCachedExpandedTree(view.rootNodeId, view.nodes, prefabs),
    [view.rootNodeId, view.nodes, prefabs]
  );

  const layout = useMemo(
    () =>
      getCachedResolvedLayout(
        view.rootNodeId,
        expanded.nodes,
        metrics.canvasWidth,
        metrics.canvasHeight,
        metrics.referencePixelsPerUnit,
        sprites,
        fonts,
        tmpStyles
      ),
    [
      view.rootNodeId,
      expanded.nodes,
      metrics.canvasWidth,
      metrics.canvasHeight,
      metrics.referencePixelsPerUnit,
      sprites,
      fonts,
      tmpStyles,
    ]
  );

  // Collect button nodes from the currently previewed variant (Default or Alternative/State)
  const buttonNodes = useMemo(() => {
    return Object.values(expanded.nodes).filter((n) =>
      n.components.some((c) => c.type === 'Button' && c.enabled)
    );
  }, [expanded.nodes]);

  const { previewW, previewH, previewScale } = useMemo(
    () =>
      computeFlowPreviewDimensions(
        metrics.canvasWidth,
        metrics.canvasHeight,
        flowViewMode
      ),
    [metrics.canvasWidth, metrics.canvasHeight, flowViewMode]
  );

  // Backdrop is painted once by the DOM layer underneath the transparent thumbnail <img>
  // (avoids double-compositing semi-transparent popup backdrops).
  const thumbReq = useMemo(
    () => ({
      rootNodeId: view.rootNodeId,
      sourceNodes: view.nodes,
      prefabs,
      canvasWidth: metrics.canvasWidth,
      canvasHeight: metrics.canvasHeight,
      referencePixelsPerUnit: metrics.referencePixelsPerUnit,
      sprites,
      fonts,
      tmpStyles,
      targetWidth: Math.round(previewW),
      targetHeight: Math.round(previewH),
      maxPaintedNodes: 600,
    }),
    [
      view.rootNodeId,
      view.nodes,
      prefabs,
      metrics.canvasWidth,
      metrics.canvasHeight,
      metrics.referencePixelsPerUnit,
      sprites,
      fonts,
      tmpStyles,
      previewW,
      previewH,
    ]
  );

  // 2-tier LOD: skip rasterizing & mounting preview thumbnails when zoomed far out (<35%)
  const thumbUrl = useCachedScreenThumbnail(thumbReq, !isLowZoom);

  const viewCardWidth = Math.max(VIEW_FLOW_NODE_MIN_WIDTH, previewW);
  const currentCardWidth = isEditMode ? 248 : viewCardWidth;
  const targetSummaryByTransitionId = data.targetSummaryByTransitionId as
    | Record<string, FlowTargetSummary>
    | undefined;

  // Resolve transitions and exact visual preview coordinates for each button
  const buttonEntries = useMemo(() => {
    const srcX = screen.flowPosition?.x ?? 0;
    return buttonNodes.map((btn) => {
      const tr = transitions.find(
        (trItem) =>
          trItem.sourceScreenId === screen.id &&
          (trItem.sourceAlternativeId || null) === effectiveAltId &&
          trItem.sourceButtonNodeId === btn.id
      );
      const targetMeta =
        tr && targetSummaryByTransitionId
          ? targetSummaryByTransitionId[tr.id] ?? null
          : null;
      const targetScreen = targetMeta
        ? { id: targetMeta.targetId, name: targetMeta.targetName }
        : null;
      const targetAlt =
        targetMeta?.targetAltName && targetMeta.targetAltKind
          ? { name: targetMeta.targetAltName, kind: targetMeta.targetAltKind }
          : null;
      const sourceHandleId = effectiveAltId
        ? `altbtn:${effectiveAltId}:${btn.id}`
        : `btn:${btn.id}`;

      const color = targetAlt
        ? targetAlt.kind === 'state'
          ? '#06b6d4'
          : targetAlt.kind === 'visual'
            ? '#a855f7'
            : '#f59e0b'
        : tr?.action === 'openPopup'
          ? '#f59e0b'
          : tr?.action === 'openScreen'
            ? '#3b82f6'
            : '#71717a';

      // Compute exact button rectangle inside miniature preview
      const rect = layout[btn.id];
      let boxLeft = previewW - 14;
      let boxTop = previewH / 2 - 7;
      let boxWidth = 14;
      let boxHeight = 14;
      let hasRect = false;
      const isActiveInPreview = rect ? rect.activeInHierarchy : true;

      if (rect) {
        const b = rect.canvasBounds;
        const rawLeft = b.minX * previewScale;
        const rawTop = (metrics.canvasHeight - b.maxY) * previewScale;
        const rawW = b.width * previewScale;
        const rawH = b.height * previewScale;
        boxLeft = clamp(rawLeft, 0, Math.max(0, previewW - 4));
        boxTop = clamp(rawTop, 0, Math.max(0, previewH - 4));
        boxWidth = clamp(rawW, 6, Math.max(6, previewW - boxLeft));
        boxHeight = clamp(rawH, 6, Math.max(6, previewH - boxTop));
        hasRect = true;
      }

      // In View mode, if target screen sits strictly to the left (and is not a self-loop),
      // emit line cleanly from the left edge of the button; otherwise from its right edge.
      const isTargetVisible = Boolean(
        tr?.targetScreenId &&
          targetMeta &&
          visibleScreenIds.has(tr.targetScreenId)
      );
      const isTargetStrictlyLeft =
        isTargetVisible &&
        targetMeta!.targetId !== screen.id &&
        targetMeta!.targetX + currentCardWidth < srcX - 16;

      const exitPosition = isTargetStrictlyLeft ? Position.Left : Position.Right;
      const handleX = isTargetStrictlyLeft
        ? clamp(boxLeft, 2, previewW - 2)
        : clamp(boxLeft + boxWidth, 2, previewW - 2);
      const handleY = clamp(
        boxTop + boxHeight / 2,
        4,
        Math.max(4, previewH - 4)
      );

      return {
        btn,
        tr,
        targetScreen,
        targetAlt,
        isTargetVisible,
        isActiveInPreview,
        sourceHandleId,
        color,
        hasRect,
        boxLeft,
        boxTop,
        boxWidth,
        boxHeight,
        exitPosition,
        handleX,
        handleY,
      };
    });
  }, [
    buttonNodes,
    transitions,
    targetSummaryByTransitionId,
    visibleScreenIds,
    screen.id,
    screen.flowPosition?.x,
    currentCardWidth,
    effectiveAltId,
    layout,
    previewScale,
    metrics.canvasHeight,
    previewW,
    previewH,
  ]);

  const altIdsKey = alternatives.map((a) => a.id).join(',');
  const buttonHandlesKey = buttonEntries
    .map(
      (e) =>
        `${e.btn.id}:${e.exitPosition}:${Math.round(e.handleX)},${Math.round(e.handleY)}:${e.isTargetVisible}`
    )
    .join('|');

  // Always sync handle positions on mount/remount (onlyRenderVisibleElements) and layout/handle changes
  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      updateNodeInternals(id);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [
    id,
    flowViewMode,
    isAltsListExpanded,
    effectiveAltId,
    altIdsKey,
    buttonHandlesKey,
    previewW,
    previewH,
    updateNodeInternals,
  ]);

  const openInDesign = () => {
    selectScreen(screen.id, effectiveAltId);
    setMode('design');
  };

  const handleAlternativeContextMenu = (
    e: React.MouseEvent,
    alt: NonNullable<ScreenDocument['alternatives']>[string]
  ) => {
    const items: ContextMenuEntry[] = [
      {
        type: 'item',
        id: 'preview-alt',
        label: t('contextMenu.previewVariant'),
        icon: <Eye className="w-3.5 h-3.5" />,
        onSelect: () => onChangePreviewAlt(screen.id, alt.id),
      },
      {
        type: 'item',
        id: 'edit-alt-design',
        label: t('contextMenu.editVariantInDesign'),
        icon: <Pencil className="w-3.5 h-3.5" />,
        onSelect: () => {
          selectScreen(screen.id, alt.id);
          setMode('design');
        },
      },
      { type: 'separator', id: 'sep-alt-1' },
      {
        type: 'item',
        id: 'rename-alt',
        label: t('contextMenu.rename'),
        icon: <Pencil className="w-3.5 h-3.5" />,
        onSelect: () => {
          void (async () => {
            const nextName = await openPromptDialog({
              title: t('dialog.renameAlternativeTitle'),
              message: t('viewport.renamePrompt'),
              defaultValue: alt.name,
              confirmLabel: t('common.rename'),
            });
            if (nextName && nextName.trim()) {
              renameScreenAlternative(screen.id, alt.id, nextName.trim());
            }
          })();
        },
      },
      {
        type: 'item',
        id: 'duplicate-alt',
        label: t('contextMenu.duplicate'),
        icon: <Copy className="w-3.5 h-3.5" />,
        onSelect: () => duplicateScreenAlternative(screen.id, alt.id),
      },
      {
        type: 'item',
        id: 'promote-alt',
        label: t('contextMenu.promoteToDefault'),
        icon: <Sparkles className="w-3.5 h-3.5" />,
        onSelect: () => {
          void (async () => {
            const ok = await openConfirmDialog({
              title: t('contextMenu.promoteToDefault'),
              message: t('viewport.promoteTooltip'),
              confirmLabel: t('common.confirm'),
            });
            if (ok) {
              promoteAlternativeToDefault(screen.id, alt.id);
              onChangePreviewAlt(screen.id, null);
            }
          })();
        },
      },
      { type: 'separator', id: 'sep-alt-2' },
      {
        type: 'item',
        id: 'delete-alt',
        label: t('contextMenu.delete'),
        icon: <Trash2 className="w-3.5 h-3.5" />,
        danger: true,
        onSelect: () => {
          void (async () => {
            const ok = await openConfirmDialog({
              title: t('dialog.deleteAlternativeTitle'),
              message: t('sidebar.deleteAlternativeConfirm', { name: alt.name }),
              confirmLabel: t('common.delete'),
              tone: 'danger',
            });
            if (ok) {
              deleteScreenAlternative(screen.id, alt.id);
              if (effectiveAltId === alt.id) {
                onChangePreviewAlt(screen.id, null);
              }
            }
          })();
        },
      },
    ];
    openContextMenuFromEvent(e, items);
  };

  const handleButtonRowContextMenu = (
    e: React.MouseEvent,
    btn: { id: string; name: string },
    tr: ScreenTransition | undefined
  ) => {
    const items: ContextMenuEntry[] = [
      {
        type: 'item',
        id: 'edit-btn-design',
        label: t('contextMenu.editButtonInDesign'),
        icon: <Pencil className="w-3.5 h-3.5" />,
        onSelect: () => {
          selectScreen(screen.id, effectiveAltId);
          selectNodes([btn.id]);
          setMode('design');
        },
      },
      { type: 'separator', id: 'sep-btn-1' },
      {
        type: 'submenu',
        id: 'quick-action',
        label: t('contextMenu.quickAction'),
        icon: <ArrowRight className="w-3.5 h-3.5" />,
        items: [
          {
            type: 'item',
            id: 'action-close-popup',
            label: t('contextMenu.actionClosePopup'),
            icon: <XCircle className="w-3.5 h-3.5" />,
            checked: tr?.action === 'closePopup',
            onSelect: () =>
              upsertButtonTransition(
                screen.id,
                btn.id,
                'closePopup',
                null,
                undefined,
                { sourceAlternativeId: effectiveAltId }
              ),
          },
          {
            type: 'item',
            id: 'action-go-back',
            label: t('contextMenu.actionGoBack'),
            icon: <CornerDownLeft className="w-3.5 h-3.5" />,
            checked: tr?.action === 'goBack',
            onSelect: () =>
              upsertButtonTransition(
                screen.id,
                btn.id,
                'goBack',
                null,
                undefined,
                { sourceAlternativeId: effectiveAltId }
              ),
          },
        ],
      },
      {
        type: 'item',
        id: 'remove-transition',
        label: t('contextMenu.removeTransition'),
        icon: <Trash2 className="w-3.5 h-3.5" />,
        danger: true,
        disabled: !tr,
        onSelect: () => {
          if (tr) deleteTransition(tr.id);
        },
      },
    ];
    openContextMenuFromEvent(e, items);
  };

  // ============================================================================
  // VIEW MODE — Screen-First Artboard Presentation (minimal surrounding chrome)
  // ============================================================================
  if (!isEditMode) {
    return (
      <div
        onDoubleClick={openInDesign}
        data-flow-screen-id={screen.id}
        data-flow-thumb-ready={thumbUrl ? '1' : '0'}
        style={{ width: viewCardWidth }}
        className="group relative overflow-visible select-none"
      >
        {/* Minimal floating artboard header above the screen */}
        <div
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          className="relative mb-1.5 flex items-center justify-between gap-1.5 px-0.5 min-h-[20px]"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: featureColor }}
              title={featureName}
            />
            <span
              className={`text-[11px] font-semibold truncate ${
                selected ? 'text-blue-300' : 'text-zinc-200'
              }`}
              title={`${featureName} · ${screen.name}`}
            >
              {screen.name}
            </span>
            {screen.kind === 'popup' && (
              <span className="px-1 py-0 rounded text-[8px] font-bold uppercase bg-amber-500/20 text-amber-300 border border-amber-500/35 shrink-0">
                {t('common.popup')}
              </span>
            )}
            {!viewAltsExpanded && activeAlt && (
              <span
                className={`inline-flex items-center gap-0.5 px-1 py-0 rounded text-[8px] font-semibold truncate max-w-[74px] border shrink-0 ${
                  activeAlt.kind === 'state'
                    ? 'bg-cyan-500/20 text-cyan-200 border-cyan-500/40'
                    : activeAlt.kind === 'visual'
                      ? 'bg-purple-500/20 text-purple-200 border-purple-500/40'
                      : 'bg-amber-500/20 text-amber-200 border-amber-500/40'
                }`}
                title={activeAlt.name}
              >
                {activeAlt.name}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {alternatives.length > 0 && (
              <button
                type="button"
                data-testid={`flow-toggle-alts-${screen.id}`}
                onClick={() => setViewAltsExpanded((prev) => !prev)}
                title={
                  viewAltsExpanded
                    ? t('flow.node.collapseAltsTooltip')
                    : t('flow.node.expandAltsTooltip', {
                        count: alternatives.length,
                      })
                }
                className="px-1.5 py-0.5 rounded bg-zinc-900/80 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100 border border-zinc-800/90 text-[9px] font-medium flex items-center gap-0.5 cursor-pointer transition"
              >
                <span>
                  {t('flow.node.altsCount', { count: alternatives.length })}
                </span>
                {viewAltsExpanded ? (
                  <ChevronDown className="w-2.5 h-2.5" />
                ) : (
                  <ChevronRight className="w-2.5 h-2.5" />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={openInDesign}
              title={t('flow.node.editDesignTooltip')}
              className="p-1 rounded bg-zinc-900/80 hover:bg-blue-600 text-zinc-400 hover:text-white opacity-0 group-hover:opacity-100 focus:opacity-100 transition cursor-pointer"
            >
              <Pencil className="w-2.5 h-2.5" />
            </button>
          </div>

          {/* Anchored default-out handle when previewing an alternative */}
          {alternatives.length > 0 && (
            <Handle
              type="source"
              position={Position.Right}
              id="default-out"
              isConnectable={false}
              style={{
                width: 6,
                height: 6,
                right: -6,
                opacity: effectiveAltId ? 0.6 : 0,
                background: '#3b82f6',
                border: '1px solid #121316',
                pointerEvents: 'none',
              }}
            />
          )}

          {/* When collapsed, anchor all alternative handles neatly to this compact top strip */}
          {!viewAltsExpanded &&
            alternatives.map((alt, idx) => {
              const isState = alt.kind === 'state';
              const isVisual = alt.kind === 'visual';
              const altAccentHex = isState ? '#06b6d4' : isVisual ? '#a855f7' : '#f59e0b';
              const hasAltIncoming = transitions.some(
                (trItem) =>
                  trItem.targetScreenId === screen.id &&
                  trItem.targetAlternativeId === alt.id &&
                  visibleScreenIds.has(trItem.sourceScreenId)
              );
              const hasAltOutgoing = transitions.some(
                (trItem) =>
                  trItem.sourceScreenId === screen.id &&
                  (trItem.sourceAlternativeId || null) === alt.id &&
                  Boolean(
                    trItem.targetScreenId &&
                      visibleScreenIds.has(trItem.targetScreenId)
                  )
              );
              return (
                <React.Fragment key={`view-collapsed-alt-${alt.id}`}>
                  <Handle
                    type="target"
                    position={Position.Left}
                    id={`alt-in:${alt.id}`}
                    isConnectable={false}
                    style={{
                      width: 7,
                      height: 7,
                      left: -6,
                      background: altAccentHex,
                      border: '1.5px solid #121316',
                      opacity: hasAltIncoming ? 0.9 : 0,
                      pointerEvents: 'none',
                      zIndex: hasAltIncoming ? 2 + idx : 1,
                    }}
                  />
                  <Handle
                    type="source"
                    position={Position.Right}
                    id={`alt-out:${alt.id}`}
                    isConnectable={false}
                    style={{
                      width: 6,
                      height: 6,
                      right: -6,
                      background: altAccentHex,
                      border: '1px solid #121316',
                      opacity:
                        effectiveAltId !== alt.id && hasAltOutgoing ? 0.85 : 0,
                      pointerEvents: 'none',
                    }}
                  />
                </React.Fragment>
              );
            })}
        </div>

        {/* Expandable Alternatives Drawer (only visible when explicitly expanded by user) */}
        {viewAltsExpanded && alternatives.length > 0 && (
          <div
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            className="mb-1.5 p-1.5 rounded-lg bg-[#181a21]/95 border border-zinc-700/80 shadow-lg space-y-1"
          >
            <button
              type="button"
              onClick={() => onChangePreviewAlt(screen.id, null)}
              className={`w-full text-left px-2 py-0.5 rounded text-[10px] font-semibold cursor-pointer transition ${
                !effectiveAltId
                  ? 'bg-blue-600/25 text-blue-100 border border-blue-500/45'
                  : 'bg-zinc-900/90 text-zinc-400 hover:text-zinc-200 border border-zinc-800'
              }`}
            >
              {t('common.default')}
            </button>
            {alternatives.map((alt) => {
              const isSel = effectiveAltId === alt.id;
              const isState = alt.kind === 'state';
              const isVisual = alt.kind === 'visual';
              const altAccentHex = isState ? '#06b6d4' : isVisual ? '#a855f7' : '#f59e0b';
              const hasAltOutgoing = transitions.some(
                (trItem) =>
                  trItem.sourceScreenId === screen.id &&
                  (trItem.sourceAlternativeId || null) === alt.id &&
                  Boolean(
                    trItem.targetScreenId &&
                      visibleScreenIds.has(trItem.targetScreenId)
                  )
              );
              return (
                <div
                  key={alt.id}
                  onContextMenu={(e) => handleAlternativeContextMenu(e, alt)}
                  className={`relative flex items-center justify-between gap-1 px-2 py-0.5 rounded text-[10px] border transition ${
                    isSel
                      ? isState
                        ? 'bg-cyan-600/25 text-cyan-100 border-cyan-500/50'
                        : isVisual
                          ? 'bg-purple-600/25 text-purple-100 border-purple-500/50'
                          : 'bg-amber-600/25 text-amber-100 border-amber-500/50'
                      : 'bg-zinc-900/90 text-zinc-300 border-zinc-800 hover:border-zinc-600'
                  }`}
                >
                  <Handle
                    type="target"
                    position={Position.Left}
                    id={`alt-in:${alt.id}`}
                    isConnectable={false}
                    style={{
                      width: 7,
                      height: 7,
                      left: -10,
                      background: altAccentHex,
                      border: '1.5px solid #121316',
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => onChangePreviewAlt(screen.id, alt.id)}
                    className="flex-1 min-w-0 flex items-center gap-1 text-left cursor-pointer"
                  >
                    {isState ? (
                      <Activity className="w-2.5 h-2.5 text-cyan-400 shrink-0" />
                    ) : isVisual ? (
                      <Palette className="w-2.5 h-2.5 text-purple-400 shrink-0" />
                    ) : (
                      <Layers className="w-2.5 h-2.5 text-amber-400 shrink-0" />
                    )}
                    <span className="truncate">{alt.name}</span>
                  </button>
                  <span
                    className={`text-[8px] uppercase font-semibold shrink-0 ${
                      isState
                        ? 'text-cyan-300/80'
                        : isVisual
                          ? 'text-purple-300/80'
                          : 'text-amber-300/80'
                    }`}
                  >
                    {isState
                      ? t('common.state')
                      : isVisual
                        ? t('common.visual')
                        : t('common.standalone')}
                  </span>
                  <Handle
                    type="source"
                    position={Position.Right}
                    id={`alt-out:${alt.id}`}
                    isConnectable={false}
                    style={{
                      width: 6,
                      height: 6,
                      right: -9,
                      opacity: !isSel && hasAltOutgoing ? 0.85 : 0,
                      background: altAccentHex,
                      border: '1px solid #121316',
                      pointerEvents: 'none',
                    }}
                  />
                </div>
              );
            })}
          </div>
        )}

        {/* The Screen Preview Itself — Centerpiece with Zero Heavy Chrome */}
        <div className="flex justify-center">
          <div
            className="relative overflow-visible"
            style={{ width: previewW, height: previewH }}
          >
            {/* Incoming Target Handle anchored directly on the screen's left edge */}
            <Handle
              type="target"
              position={Position.Left}
              id="screen-in"
              isConnectable={false}
              style={{
                width: 8,
                height: 8,
                left: -4,
                background: screen.kind === 'popup' ? '#f59e0b' : '#3b82f6',
                border: '1.5px solid #121316',
                opacity: 0.9,
              }}
            />

            <div
              className={`relative checkerboard-bg rounded-lg overflow-hidden shadow-[0_18px_48px_rgba(0,0,0,0.65)] transition ${
                selected
                  ? 'border border-blue-400 ring-2 ring-blue-500/60'
                  : screen.kind === 'popup'
                    ? 'border border-amber-500/45 hover:border-amber-400/80'
                    : 'border border-zinc-700/80 hover:border-blue-400/70'
              }`}
              style={{ width: previewW, height: previewH }}
            >
              {screen.kind === 'popup' && view.popupOptions && (
                <div
                  className="absolute inset-0 pointer-events-none"
                  style={{
                    backgroundColor: rgbaToCss(view.popupOptions.backdropColor),
                  }}
                />
              )}
              {isLowZoom ? (
                <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 bg-[#191b23] text-zinc-400 px-3 text-center">
                  <span className="text-[11px] font-semibold text-zinc-200 truncate max-w-full">
                    {screen.name}
                  </span>
                  <span className="text-[9.5px] font-mono text-zinc-500">
                    {buttonNodes.length} btn
                  </span>
                </div>
              ) : thumbUrl ? (
                <img
                  src={thumbUrl}
                  alt={screen.name}
                  decoding="async"
                  draggable={false}
                  className="block w-full h-full object-contain pointer-events-none select-none"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center bg-[#181a22] text-[10px] text-zinc-500">
                  {screen.name}
                </div>
              )}
            </div>

            {/* Unclipped Button Highlights & Exact Button-Originated Source Handles */}
            <div className="absolute inset-0 pointer-events-none overflow-visible">
              {buttonEntries.map((entry) => {
                const {
                  btn,
                  tr,
                  isTargetVisible,
                  isActiveInPreview,
                  sourceHandleId,
                  color,
                  hasRect,
                  boxLeft,
                  boxTop,
                  boxWidth,
                  boxHeight,
                  exitPosition,
                  handleX,
                  handleY,
                } = entry;

                const hasVisualEdge = isTargetVisible;
                const isCloseOrBack =
                  tr?.action === 'closePopup' || tr?.action === 'goBack';

                if (!hasVisualEdge && !isCloseOrBack) return null;

                return (
                  <React.Fragment key={btn.id}>
                    {!isLowZoom && hasRect && (
                      <div
                        className="absolute rounded-[3px]"
                        style={{
                          left: boxLeft,
                          top: boxTop,
                          width: boxWidth,
                          height: boxHeight,
                          border: `1.5px ${isActiveInPreview ? 'solid' : 'dashed'} ${
                            isCloseOrBack ? 'rgba(245,158,11,0.75)' : color
                          }`,
                          opacity: isActiveInPreview ? 1 : 0.4,
                          backgroundColor: isCloseOrBack
                            ? 'rgba(245,158,11,0.12)'
                            : `${color}1f`,
                          boxShadow:
                            hasVisualEdge && isActiveInPreview
                              ? `0 0 0 1px rgba(18,19,22,0.75)`
                              : undefined,
                        }}
                      >
                        {isCloseOrBack && (
                          <span
                            className="absolute -top-1.5 -right-1.5 w-3.5 h-3.5 rounded-full bg-zinc-950 border border-amber-400/80 text-amber-300 flex items-center justify-center"
                            title={
                              tr?.action === 'closePopup'
                                ? `${btn.name}: ${t('common.close')}`
                                : `${btn.name}: ${t('common.back')}`
                            }
                          >
                            {tr?.action === 'closePopup' ? (
                              <XCircle className="w-2.5 h-2.5" />
                            ) : (
                              <CornerDownLeft className="w-2.5 h-2.5" />
                            )}
                          </span>
                        )}
                      </div>
                    )}

                    {hasVisualEdge && (
                      <Handle
                        type="source"
                        position={exitPosition}
                        id={sourceHandleId}
                        isConnectable={false}
                        style={{
                          position: 'absolute',
                          left: handleX,
                          right: 'auto',
                          top: handleY,
                          bottom: 'auto',
                          transform: 'translate(-50%, -50%)',
                          width: 7,
                          height: 7,
                          minWidth: 7,
                          minHeight: 7,
                          background: color,
                          border: '1.5px solid #14151a',
                          pointerEvents: 'none',
                        }}
                      />
                    )}
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ============================================================================
  // EDIT MODE — Full Wiring Card (Alternatives + Buttons Drag-to-Connect List)
  // ============================================================================
  return (
    <div
      onDoubleClick={openInDesign}
      data-flow-screen-id={screen.id}
      data-flow-thumb-ready={thumbUrl ? '1' : '0'}
      className={`w-[248px] rounded-xl bg-[#1d1f27] border shadow-[0_14px_38px_rgba(0,0,0,0.55)] overflow-visible transition ${
        selected
          ? 'border-blue-400 ring-2 ring-blue-500/60'
          : 'border-zinc-700/90 hover:border-blue-400/70'
      }`}
    >
      {/* Incoming Target Handle (Default Screen/Popup) */}
      <Handle
        type="target"
        position={Position.Left}
        id="screen-in"
        isConnectable={true}
        title={t('flow.node.dropTargetDefaultTooltip')}
        style={{
          width: 12,
          height: 12,
          background: screen.kind === 'popup' ? '#f59e0b' : '#3b82f6',
          border: '2px solid #18181b',
        }}
      />

      {/* Feature accent bar */}
      <div
        className="h-1.5 rounded-t-xl"
        style={{ backgroundColor: featureColor }}
      />

      {/* Card Header */}
      <div className="px-3 py-2 flex items-center justify-between gap-2 border-b border-zinc-800">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-medium text-zinc-400 truncate">
              {featureName}
            </span>
            <span
              className={`px-1.5 py-0.2 rounded text-[9px] font-bold uppercase shrink-0 ${
                screen.kind === 'screen'
                  ? 'bg-blue-600/25 text-blue-300 border border-blue-500/40'
                  : 'bg-amber-500/25 text-amber-300 border border-amber-500/40'
              }`}
            >
              {screen.kind === 'screen' ? '100%' : t('common.popup')}
            </span>
            {screen.unityPrefabLink?.mode === 'direct' && (
              <span
                title={t('flow.node.directTooltip', {
                  asset:
                    screen.unityPrefabLink.unityAssetPath ??
                    screen.unityPrefabLink.sourcePrefabName,
                  guid: screen.unityPrefabLink.unityPrefabGuid,
                })}
                className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded text-[8px] font-bold uppercase bg-red-500/25 text-red-200 border border-red-500/50 shrink-0"
              >
                <AlertTriangle className="w-2.5 h-2.5" />
                {t('common.direct')}
              </span>
            )}
            {screen.unityPrefabLink?.mode === 'variant' && (
              <span
                title={t('flow.node.variantTooltip', {
                  asset:
                    screen.unityPrefabLink.unityAssetPath ??
                    screen.unityPrefabLink.sourcePrefabName,
                  guid: screen.unityPrefabLink.unityPrefabGuid,
                })}
                className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded text-[8px] font-bold uppercase bg-cyan-500/20 text-cyan-200 border border-cyan-500/40 shrink-0"
              >
                <GitBranch className="w-2.5 h-2.5" />
                {t('common.variant')}
              </span>
            )}
          </div>
          <div className="text-xs font-semibold text-zinc-100 truncate flex items-center gap-1.5 mt-0.5">
            {screen.kind === 'screen' ? (
              <Smartphone className="w-3.5 h-3.5 text-blue-400 shrink-0" />
            ) : (
              <SquareStack className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            )}
            <span className="truncate">{screen.name}</span>
          </div>
        </div>
        <button
          onClick={openInDesign}
          title={t('flow.node.editDesignTooltip')}
          className="p-1.5 rounded bg-zinc-800 hover:bg-blue-600 text-zinc-300 hover:text-white cursor-pointer shrink-0"
        >
          <Pencil className="w-3 h-3" />
        </button>
      </div>

      {/* Alternatives / States Switcher + Direct Variant Target Handles */}
      <div
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        className="px-2.5 py-1.5 bg-[#181a21] border-b border-zinc-800 space-y-1"
      >
        <div className="relative flex items-center justify-between gap-1">
          <button
            type="button"
            onClick={() => onChangePreviewAlt(screen.id, null)}
            className={`px-1.5 py-0.5 rounded text-[9px] font-semibold cursor-pointer ${
              !effectiveAltId
                ? 'bg-blue-600/30 text-blue-200 border border-blue-500/40'
                : 'bg-zinc-900 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {t('common.default')}
          </button>
          <button
            type="button"
            onClick={() => {
              void (async () => {
                const name = await openPromptDialog({
                  title: t('dialog.addAlternativeTitle'),
                  message: t('flow.node.addAltPrompt', {
                    name: screen.name,
                  }),
                  defaultValue: t('sidebar.addAlternativeDefault'),
                  confirmLabel: t('common.add'),
                });
                if (!name) return;
                const isState =
                  /state|estado|empty|vazio|vacío|vacio|load|carreg|carg|error|erro|disabled|desativ|deshab/i.test(
                    name
                  );
                const newAltId = addScreenAlternative(
                  screen.id,
                  name,
                  isState ? 'state' : 'visual',
                  'default'
                );
                if (newAltId) onChangePreviewAlt(screen.id, newAltId);
              })();
            }}
            title={t('flow.node.addAltTooltip')}
            className="px-1.5 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-[9px] flex items-center gap-0.5 cursor-pointer"
          >
            <Plus className="w-2.5 h-2.5" /> {t('flow.node.altShort')}
          </button>
          <Handle
            type="source"
            position={Position.Right}
            id="default-out"
            isConnectable={false}
            style={{
              width: 6,
              height: 6,
              right: -11,
              opacity: effectiveAltId ? 0.55 : 0,
              background: '#3b82f6',
              border: '1px solid #18181b',
              pointerEvents: 'none',
            }}
          />
        </div>

        {alternatives.length > 0 && (
          <div className="space-y-1 pt-0.5">
            {alternatives.map((alt) => {
              const isSel = effectiveAltId === alt.id;
              const isState = alt.kind === 'state';
              const isVisual = alt.kind === 'visual';
              const hasAltOutgoing = transitions.some(
                (trItem) =>
                  trItem.sourceScreenId === screen.id &&
                  (trItem.sourceAlternativeId || null) === alt.id
              );
              return (
                <div
                  key={alt.id}
                  onContextMenu={(e) => handleAlternativeContextMenu(e, alt)}
                  className={`relative flex items-center justify-between gap-1 px-2 py-0.5 rounded text-[10px] border transition ${
                    isSel
                      ? isState
                        ? 'bg-cyan-600/25 text-cyan-100 border-cyan-500/50'
                        : isVisual
                          ? 'bg-purple-600/25 text-purple-100 border-purple-500/50'
                          : 'bg-amber-600/25 text-amber-100 border-amber-500/50'
                      : 'bg-zinc-900/90 text-zinc-300 border-zinc-800 hover:border-zinc-600'
                  }`}
                >
                  <Handle
                    type="target"
                    position={Position.Left}
                    id={`alt-in:${alt.id}`}
                    isConnectable={true}
                    title={t('flow.node.dropTargetAltTooltip', {
                      name: alt.name,
                      kind: isState
                        ? t('common.state')
                        : isVisual
                          ? t('common.visual')
                          : t('common.standalone'),
                    })}
                    style={{
                      width: 11,
                      height: 11,
                      left: -13,
                      background: isState ? '#06b6d4' : isVisual ? '#a855f7' : '#f59e0b',
                      border: '2px solid #18181b',
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => onChangePreviewAlt(screen.id, alt.id)}
                    className="flex-1 min-w-0 flex items-center gap-1 text-left cursor-pointer"
                  >
                    {isState ? (
                      <Activity className="w-2.5 h-2.5 text-cyan-400 shrink-0" />
                    ) : isVisual ? (
                      <Palette className="w-2.5 h-2.5 text-purple-400 shrink-0" />
                    ) : (
                      <Layers className="w-2.5 h-2.5 text-amber-400 shrink-0" />
                    )}
                    <span className="truncate">{alt.name}</span>
                  </button>
                  <span
                    className={`text-[8px] uppercase font-semibold shrink-0 ${
                      isState
                        ? 'text-cyan-300/80'
                        : isVisual
                          ? 'text-purple-300/80'
                          : 'text-amber-300/80'
                    }`}
                  >
                    {isState
                      ? t('common.state')
                      : isVisual
                        ? t('common.visual')
                        : t('common.standalone')}
                  </span>
                  <Handle
                    type="source"
                    position={Position.Right}
                    id={`alt-out:${alt.id}`}
                    isConnectable={false}
                    style={{
                      width: 6,
                      height: 6,
                      right: -11,
                      opacity: !isSel && hasAltOutgoing ? 0.85 : 0,
                      background: isState ? '#06b6d4' : isVisual ? '#a855f7' : '#f59e0b',
                      border: '1px solid #18181b',
                      pointerEvents: 'none',
                    }}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Live Miniature Canvas Preview */}
      <div className="p-3 flex justify-center bg-[#14151a]">
        <div
          className="relative checkerboard-bg rounded overflow-hidden border border-zinc-700/80 shadow-inner"
          style={{ width: previewW, height: previewH }}
        >
          {screen.kind === 'popup' && view.popupOptions && (
            <div
              className="absolute inset-0 pointer-events-none"
              style={{
                backgroundColor: rgbaToCss(view.popupOptions.backdropColor),
              }}
            />
          )}
          {isLowZoom ? (
            <div className="w-full h-full flex items-center justify-center bg-[#191b23] px-2 text-center">
              <span className="text-[10px] font-medium text-zinc-400 truncate">
                {screen.name}
              </span>
            </div>
          ) : thumbUrl ? (
            <img
              src={thumbUrl}
              alt={screen.name}
              decoding="async"
              draggable={false}
              className="block w-full h-full object-contain pointer-events-none select-none"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center bg-[#181a22] text-[10px] text-zinc-500">
              {screen.name}
            </div>
          )}
        </div>
      </div>

      {/* Button Output Handles List (Drag to Connect) */}
      <div className="px-2.5 py-2 border-t border-zinc-800 space-y-1 bg-[#191b22] rounded-b-xl">
        <div className="text-[10px] uppercase font-semibold text-zinc-500 px-1">
          {t('flow.node.buttonsHeader')}
        </div>
        {buttonEntries.length === 0 ? (
          <div className="text-[10px] text-zinc-500 px-1 py-0.5">
            {t('flow.node.noButtons', {
              kind:
                screen.kind === 'popup'
                  ? t('common.popup')
                  : t('common.screen'),
            })}
          </div>
        ) : (
          buttonEntries.map(
            ({ btn, tr, targetScreen, targetAlt, sourceHandleId, color }) => {
              const targetTitle = targetScreen
                ? targetAlt
                  ? `${targetScreen.name} · ${targetAlt.name}`
                  : targetScreen.name
                : undefined;

              return (
                <div
                  key={btn.id}
                  onContextMenu={(e) =>
                    handleButtonRowContextMenu(e, btn, tr)
                  }
                  title={
                    targetTitle
                      ? t('flow.node.buttonTargetsTooltip', {
                          button: btn.name,
                          target: targetTitle,
                        })
                      : btn.name
                  }
                  className="relative flex items-center justify-between gap-1 px-2 py-1 rounded bg-zinc-900 border border-zinc-800 text-[11px]"
                >
                  <span className="truncate text-zinc-200 max-w-[112px]">
                    {btn.name}
                  </span>
                  {tr?.action === 'closePopup' ? (
                    <span className="flex items-center gap-0.5 text-[9px] text-amber-300 font-semibold shrink-0">
                      <XCircle className="w-3 h-3" /> {t('common.close')}
                    </span>
                  ) : tr?.action === 'goBack' ? (
                    <span className="flex items-center gap-0.5 text-[9px] text-zinc-300 font-semibold shrink-0">
                      <CornerDownLeft className="w-3 h-3" /> {t('common.back')}
                    </span>
                  ) : targetScreen && targetAlt ? (
                    <span
                      className={`truncate max-w-[96px] px-1 rounded text-[9px] font-semibold shrink-0 ${
                        targetAlt.kind === 'state'
                          ? 'bg-cyan-500/20 text-cyan-200'
                          : targetAlt.kind === 'visual'
                            ? 'bg-purple-500/20 text-purple-200'
                            : 'bg-amber-500/20 text-amber-200'
                      }`}
                      title={targetTitle}
                    >
                      {targetScreen.id === screen.id
                        ? targetAlt.name
                        : `${targetScreen.name} · ${targetAlt.name}`}
                    </span>
                  ) : targetScreen ? (
                    <span
                      className={`inline-flex items-center gap-0.5 truncate max-w-[92px] px-1 rounded text-[9px] font-medium shrink-0 ${
                        tr?.action === 'openPopup'
                          ? 'bg-amber-500/15 text-amber-200'
                          : 'bg-blue-500/15 text-blue-200'
                      }`}
                      title={targetTitle}
                    >
                      <ArrowRight className="w-2.5 h-2.5 shrink-0" />
                      <span className="truncate">{targetScreen.name}</span>
                    </span>
                  ) : null}

                  <Handle
                    type="source"
                    position={Position.Right}
                    id={sourceHandleId}
                    isConnectable={true}
                    style={{
                      width: 10,
                      height: 10,
                      right: -13,
                      background: color,
                      border: '2px solid #18181b',
                    }}
                  />
                </div>
              );
            }
          )
        )}
      </div>
    </div>
  );
});
