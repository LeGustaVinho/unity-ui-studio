import { Edge, MarkerType, Node } from '@xyflow/react';
import { computeCanvasMetrics } from '@unity-ui-studio/layout-engine';
import type { ScreenDocument, UIStudioProject } from '@unity-ui-studio/schema';
import {
  FlowViewMode,
  getScreenVariantView,
} from '../../store/useStudioStore';
import {
  computeFlowPreviewDimensions,
  DEFAULT_FLOW_NODE_WIDTH,
  estimateFlowNodeSize,
  type FlowNodeSize,
} from '../../utils/flowAutoArrange';
import { getCachedExpandedTree } from '../../utils/layoutCache';
import type {
  FlowTargetSummary,
  ScreenFlowNodeData,
} from './ScreenFlowNode';
import type {
  FlowObstacleBox,
  FlowTransitionEdgeData,
} from './FlowTransitionEdge';

export interface BuildFlowGraphInput {
  project: UIStudioProject;
  visibleScreens: ScreenDocument[];
  flowViewMode: FlowViewMode;
  previewAltByScreen: Record<string, string | null>;
  measuredSizeByScreen?: Record<string, FlowNodeSize>;
  dragPositions?: Record<string, { x: number; y: number }>;
  selectedScreenIdSet?: ReadonlySet<string>;
  focusedEdgeId?: string | null;
  onChangePreviewAlt: (screenId: string, altId: string | null) => void;
  labels: {
    featureFallback: string;
    openPopup: string;
    openScreen: string;
  };
  renderExportMode?: boolean;
}

export interface BuiltFlowGraph {
  nodes: Node<ScreenFlowNodeData>[];
  edges: Edge<FlowTransitionEdgeData>[];
  effectiveSizeByScreen: Record<string, FlowNodeSize>;
  previewWidth: number;
  previewHeight: number;
}

export function buildFlowGraph(input: BuildFlowGraphInput): BuiltFlowGraph {
  const {
    project,
    visibleScreens,
    flowViewMode,
    previewAltByScreen,
    measuredSizeByScreen = {},
    dragPositions = {},
    selectedScreenIdSet,
    focusedEdgeId = null,
    onChangePreviewAlt,
    labels,
    renderExportMode = false,
  } = input;

  const canvasMetrics = computeCanvasMetrics(
    project.canvasConfig,
    project.canvasConfig.referenceResolution
  );
  const { previewW: previewWidth, previewH: previewHeight } =
    computeFlowPreviewDimensions(
      canvasMetrics.canvasWidth,
      canvasMetrics.canvasHeight,
      flowViewMode
    );

  const visibleScreenIds = new Set(visibleScreens.map((s) => s.id));
  const transitionsList = Object.values(project.transitions);

  const countByScreen: Record<string, number> = {};
  for (const sc of visibleScreens) {
    const rawPreviewAlt = previewAltByScreen[sc.id] ?? null;
    const activePreviewAlt =
      rawPreviewAlt && sc.alternatives?.[rawPreviewAlt] ? rawPreviewAlt : null;
    const view = getScreenVariantView(sc, activePreviewAlt);
    if (view) {
      const expanded = getCachedExpandedTree(
        view.rootNodeId,
        view.nodes,
        project.prefabs
      );
      let btnCount = 0;
      for (const n of Object.values(expanded.nodes)) {
        if (n.components.some((c) => c.type === 'Button' && c.enabled)) {
          btnCount++;
        }
      }
      countByScreen[sc.id] = btnCount;
    }
  }

  const transitionsByScreenId = new Map<string, typeof transitionsList>();
  for (const tr of transitionsList) {
    const srcList = transitionsByScreenId.get(tr.sourceScreenId);
    if (srcList) srcList.push(tr);
    else transitionsByScreenId.set(tr.sourceScreenId, [tr]);
    if (tr.targetScreenId && tr.targetScreenId !== tr.sourceScreenId) {
      const dstList = transitionsByScreenId.get(tr.targetScreenId);
      if (dstList) dstList.push(tr);
      else transitionsByScreenId.set(tr.targetScreenId, [tr]);
    }
  }

  const effectiveSizeByScreen: Record<string, FlowNodeSize> = {};
  for (const sc of visibleScreens) {
    const measured = measuredSizeByScreen[sc.id];
    const estimated = estimateFlowNodeSize(sc, {
      flowViewMode,
      previewWidth,
      previewHeight,
      buttonCount: countByScreen[sc.id] ?? 0,
    });
    effectiveSizeByScreen[sc.id] =
      measured && measured.width > 0 && measured.height > 0
        ? measured
        : estimated;
  }

  const emptyTransitions: typeof transitionsList = [];
  const nodes: Node<ScreenFlowNodeData>[] = visibleScreens.map((screen) => {
    const feat = project.features[screen.featureId];
    const rawPreviewAlt = previewAltByScreen[screen.id] ?? null;
    const previewAltId =
      rawPreviewAlt && screen.alternatives?.[rawPreviewAlt]
        ? rawPreviewAlt
        : null;
    const screenTransitions =
      transitionsByScreenId.get(screen.id) ?? emptyTransitions;
    const targetSummaryByTransitionId: Record<string, FlowTargetSummary> = {};
    for (const tr of screenTransitions) {
      if (!tr.targetScreenId) continue;
      const targetScreen = project.screens[tr.targetScreenId];
      if (!targetScreen) continue;
      const targetAlt = tr.targetAlternativeId
        ? targetScreen.alternatives?.[tr.targetAlternativeId]
        : undefined;
      targetSummaryByTransitionId[tr.id] = {
        targetId: targetScreen.id,
        targetName: targetScreen.name,
        targetX: targetScreen.flowPosition?.x ?? 0,
        ...(targetAlt
          ? { targetAltName: targetAlt.name, targetAltKind: targetAlt.kind }
          : {}),
      };
    }

    return {
      id: screen.id,
      type: 'screenFlowNode',
      selected: selectedScreenIdSet ? selectedScreenIdSet.has(screen.id) : false,
      position:
        dragPositions[screen.id] ?? screen.flowPosition ?? { x: 80, y: 80 },
      data: {
        screen,
        featureName: feat?.name ?? labels.featureFallback,
        featureColor: feat?.color ?? '#3b82f6',
        transitions: screenTransitions,
        targetSummaryByTransitionId,
        visibleScreenIds,
        previewAltId,
        flowViewMode,
        onChangePreviewAlt,
        ...(renderExportMode ? { renderExportMode: true } : {}),
      },
    };
  });

  const visibleTransitions = transitionsList.filter(
    (tr) =>
      tr.targetScreenId &&
      visibleScreenIds.has(tr.sourceScreenId) &&
      visibleScreenIds.has(tr.targetScreenId)
  );

  const outgoingBySource = new Map<string, string[]>();
  for (const tr of visibleTransitions) {
    const list = outgoingBySource.get(tr.sourceScreenId) ?? [];
    list.push(tr.id);
    outgoingBySource.set(tr.sourceScreenId, list);
  }

  const activeFocusedId =
    focusedEdgeId && visibleTransitions.some((tr) => tr.id === focusedEdgeId)
      ? focusedEdgeId
      : null;

  const obstacleBoxes: FlowObstacleBox[] = visibleScreens.map((sc) => {
    const p = dragPositions[sc.id] ?? sc.flowPosition ?? { x: 80, y: 80 };
    const sz = effectiveSizeByScreen[sc.id] ?? {
      width: DEFAULT_FLOW_NODE_WIDTH,
      height: 460,
    };
    return {
      id: sc.id,
      left: p.x,
      right: p.x + sz.width,
      top: p.y,
      bottom: p.y + sz.height,
    };
  });

  const detourBucketCounts = new Map<string, number>();

  const edges: Edge<FlowTransitionEdgeData>[] = visibleTransitions.map((tr) => {
    const srcScreen = project.screens[tr.sourceScreenId];
    const dstScreen = project.screens[tr.targetScreenId!];
    const srcAltId =
      tr.sourceAlternativeId &&
      srcScreen?.alternatives?.[tr.sourceAlternativeId]
        ? tr.sourceAlternativeId
        : null;
    const dstAlt =
      tr.targetAlternativeId &&
      dstScreen?.alternatives?.[tr.targetAlternativeId]
        ? dstScreen.alternatives[tr.targetAlternativeId]
        : null;
    const rawPreviewAlt = previewAltByScreen[tr.sourceScreenId] ?? null;
    const activePreviewAlt =
      rawPreviewAlt && srcScreen?.alternatives?.[rawPreviewAlt]
        ? rawPreviewAlt
        : null;

    const originatesOnButton = srcAltId === activePreviewAlt;
    const sourceHandle = originatesOnButton
      ? srcAltId
        ? `altbtn:${srcAltId}:${tr.sourceButtonNodeId}`
        : `btn:${tr.sourceButtonNodeId}`
      : srcAltId
        ? `alt-out:${srcAltId}`
        : 'default-out';

    const targetHandle = dstAlt ? `alt-in:${dstAlt.id}` : 'screen-in';
    const isPopup = tr.action === 'openPopup';
    const color = dstAlt
      ? dstAlt.kind === 'state'
        ? '#06b6d4'
        : dstAlt.kind === 'visual'
          ? '#a855f7'
          : '#f59e0b'
      : isPopup
        ? '#f59e0b'
        : '#3b82f6';
    const baseLabel = isPopup ? labels.openPopup : labels.openScreen;
    const customLabel = tr.label?.trim() ? tr.label.trim() : null;
    const defaultLabel = dstAlt ? `${baseLabel} · ${dstAlt.name}` : baseLabel;
    const edgeLabel = customLabel ?? defaultLabel;

    const srcPos =
      dragPositions[tr.sourceScreenId] ??
      srcScreen?.flowPosition ?? { x: 80, y: 80 };
    const dstPos =
      dragPositions[tr.targetScreenId!] ??
      dstScreen?.flowPosition ?? { x: 80, y: 80 };
    const srcSize = effectiveSizeByScreen[tr.sourceScreenId] ?? {
      width: DEFAULT_FLOW_NODE_WIDTH,
      height: 460,
    };
    const dstSize = effectiveSizeByScreen[tr.targetScreenId!] ?? {
      width: DEFAULT_FLOW_NODE_WIDTH,
      height: 460,
    };

    const siblings = outgoingBySource.get(tr.sourceScreenId) ?? [tr.id];
    const sibIndex = Math.max(0, siblings.indexOf(tr.id));
    const centeredIdx = sibIndex - (siblings.length - 1) / 2;
    const channelOffset = Math.max(-36, Math.min(36, centeredIdx * 16));

    const isSelfLoop = tr.sourceScreenId === tr.targetScreenId;
    const isBackEdge = !isSelfLoop && dstPos.x + dstSize.width < srcPos.x + 12;
    const detourBucketKey = isSelfLoop
      ? `self:${tr.sourceScreenId}`
      : isBackEdge
        ? `back:${tr.targetScreenId}`
        : `fwd:${tr.sourceScreenId}:${tr.targetScreenId}`;
    const detourSlot = detourBucketCounts.get(detourBucketKey) ?? 0;
    detourBucketCounts.set(detourBucketKey, detourSlot + 1);

    const srcView = getScreenVariantView(srcScreen, srcAltId);
    let buttonName: string | null = null;
    if (srcView && tr.sourceButtonNodeId) {
      const directNode = srcView.nodes[tr.sourceButtonNodeId];
      if (directNode) {
        buttonName = directNode.name;
      } else {
        const exp = getCachedExpandedTree(
          srcView.rootNodeId,
          srcView.nodes,
          project.prefabs
        );
        buttonName = exp.nodes[tr.sourceButtonNodeId]?.name ?? null;
      }
    }
    const targetSummary = dstScreen
      ? dstAlt
        ? `${dstScreen.name} · ${dstAlt.name}`
        : dstScreen.name
      : '';

    const isFocused = activeFocusedId === tr.id;
    const isDimmed = Boolean(activeFocusedId) && !isFocused;

    return {
      id: tr.id,
      type: 'flowTransition',
      source: tr.sourceScreenId,
      sourceHandle,
      target: tr.targetScreenId!,
      targetHandle,
      label: edgeLabel,
      animated: isFocused,
      zIndex:
        flowViewMode === 'view'
          ? isFocused
            ? 2400
            : 2000
          : isFocused
            ? 20
            : 0,
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color,
        width: 16,
        height: 16,
      },
      data: {
        flowViewMode,
        color,
        isPopup,
        isSelfLoop,
        isDimmed,
        isFocused,
        channelOffset,
        detourSlot,
        sourceNodeId: tr.sourceScreenId,
        targetNodeId: tr.targetScreenId!,
        sourceNodeLeft: srcPos.x,
        sourceNodeRight: srcPos.x + srcSize.width,
        sourceNodeTop: srcPos.y,
        sourceNodeBottom: srcPos.y + srcSize.height,
        targetNodeTop: dstPos.y,
        targetNodeBottom: dstPos.y + dstSize.height,
        obstacleBoxes,
        customLabel,
        defaultLabel,
        variantBadge: dstAlt ? dstAlt.name : null,
        variantKind: dstAlt ? dstAlt.kind : null,
        buttonName,
        targetSummary,
        originatesOnButton,
      },
    };
  });

  return {
    nodes,
    edges,
    effectiveSizeByScreen,
    previewWidth,
    previewHeight,
  };
}
