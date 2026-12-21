import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  Connection,
  Controls,
  Edge,
  MarkerType,
  MiniMap,
  Node,
  NodeChange,
  PanOnScrollMode,
  ReactFlow,
  useReactFlow,
} from '@xyflow/react';
import { computeCanvasMetrics } from '@unity-ui-studio/layout-engine';
import {
  FlowViewMode,
  getScreenVariantView,
  useStudioStore,
} from '../../store/useStudioStore';
import { openConfirmDialog, openPromptDialog } from '../../store/useDialogStore';
import { confirmAndDeleteScreens } from '../../utils/screenDeletion';
import {
  type FlowTargetSummary,
  ScreenFlowNode,
  ScreenFlowNodeData,
} from './ScreenFlowNode';
import {
  FlowObstacleBox,
  FlowTransitionEdge,
  FlowTransitionEdgeData,
} from './FlowTransitionEdge';
import {
  computeFlowAutoArrangeLayout,
  computeFlowPreviewDimensions,
  DEFAULT_FLOW_NODE_WIDTH,
  estimateFlowNodeSize,
  type FlowNodeSize,
} from '../../utils/flowAutoArrange';
import {
  getCachedExpandedTree,
  getCachedResolvedLayout,
} from '../../utils/layoutCache';
import {
  Copy,
  Crosshair,
  Eye,
  Filter,
  FolderInput,
  Image as ImageIcon,
  LayoutGrid,
  Link2,
  Maximize2,
  Pencil,
  Play,
  Plus,
  Smartphone,
  SquareStack,
  Star,
  Trash2,
  Unlink,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { openContextMenuFromEvent } from '../../store/useContextMenuStore';
import {
  isMacPlatform,
  type NavigationInputMode,
  shouldUseTrackpadPanForFlow,
} from '../../utils/viewportNavigation';

interface FlowControllerHandle {
  getMeasuredNodeSizes: () => Record<string, FlowNodeSize>;
  fitToViewport: (duration?: number) => void;
  fitNode: (nodeId: string) => void;
  screenToFlowPosition: (clientPos: { x: number; y: number }) => {
    x: number;
    y: number;
  };
  zoomTo100: () => void;
}

const FlowViewportBridge: React.FC<{
  controllerRef: React.MutableRefObject<FlowControllerHandle | null>;
}> = ({ controllerRef }) => {
  const reactFlow = useReactFlow();

  useEffect(() => {
    controllerRef.current = {
      getMeasuredNodeSizes: () => {
        const result: Record<string, FlowNodeSize> = {};
        for (const n of reactFlow.getNodes()) {
          const w = n.measured?.width;
          const h = n.measured?.height;
          if (typeof w === 'number' && typeof h === 'number' && w > 0 && h > 0) {
            result[n.id] = { width: w, height: h };
          }
        }
        return result;
      },
      fitToViewport: (duration = 220) => {
        void reactFlow.fitView({ padding: 0.14, duration });
      },
      fitNode: (nodeId: string) => {
        const target = reactFlow.getNode(nodeId);
        if (target) {
          void reactFlow.fitView({
            nodes: [target],
            padding: 0.35,
            duration: 180,
          });
        }
      },
      screenToFlowPosition: (clientPos: { x: number; y: number }) =>
        reactFlow.screenToFlowPosition(clientPos),
      zoomTo100: () => {
        void reactFlow.zoomTo(1, { duration: 140 });
      },
    };
    return () => {
      controllerRef.current = null;
    };
  }, [reactFlow, controllerRef]);

  useEffect(() => {
    const bridge = {
      zoomIn: () => {
        void reactFlow.zoomIn({ duration: 120 });
      },
      zoomOut: () => {
        void reactFlow.zoomOut({ duration: 120 });
      },
      zoomTo100: () => {
        void reactFlow.zoomTo(1, { duration: 120 });
      },
      fitToViewport: () => {
        void reactFlow.fitView({ padding: 0.16, duration: 160 });
      },
      zoomToSelection: () => {
        const selected = reactFlow.getNodes().filter((n) => n.selected);
        if (selected.length > 0) {
          void reactFlow.fitView({
            nodes: selected,
            padding: 0.25,
            duration: 160,
          });
        } else {
          void reactFlow.fitView({ padding: 0.16, duration: 160 });
        }
      },
    };
    window.__uistudioViewport = bridge;
    return () => {
      if (window.__uistudioViewport === bridge) {
        delete window.__uistudioViewport;
      }
    };
  }, [reactFlow]);

  return null;
};

const nodeTypes = {
  screenFlowNode: ScreenFlowNode,
};

const edgeTypes = {
  flowTransition: FlowTransitionEdge,
};

export const FlowMapView: React.FC = () => {
  const { t, locale } = useI18n();
  const project = useStudioStore((s) => s.project);
  const selectedScreenIds = useStudioStore((s) => s.selectedScreenIds);
  const setSelectedScreenIds = useStudioStore((s) => s.setSelectedScreenIds);
  const navigationInputMode = useStudioStore((s) => s.navigationInputMode);
  const setNavigationInputMode = useStudioStore((s) => s.setNavigationInputMode);
  const flowFilterFeatureId = useStudioStore((s) => s.flowFilterFeatureId);
  const setFlowFilterFeatureId = useStudioStore(
    (s) => s.setFlowFilterFeatureId
  );
  const flowViewMode = useStudioStore((s) => s.flowViewMode);
  const setFlowViewMode = useStudioStore((s) => s.setFlowViewMode);
  const updateScreenFlowPosition = useStudioStore(
    (s) => s.updateScreenFlowPosition
  );
  const updateScreenFlowPositions = useStudioStore(
    (s) => s.updateScreenFlowPositions
  );
  const upsertButtonTransition = useStudioStore(
    (s) => s.upsertButtonTransition
  );
  const deleteTransition = useStudioStore((s) => s.deleteTransition);
  const addScreenOrPopup = useStudioStore((s) => s.addScreenOrPopup);
  const setMode = useStudioStore((s) => s.setMode);
  const showToast = useStudioStore((s) => s.showToast);

  const isMac = useMemo(() => isMacPlatform(), []);
  const useTrackpadPan = shouldUseTrackpadPanForFlow(navigationInputMode, isMac);
  const isEditMode = flowViewMode === 'edit';

  const controllerRef = useRef<FlowControllerHandle | null>(null);
  const [focusedEdgeId, setFocusedEdgeId] = useState<string | null>(null);
  const [measuredSizeByScreen, setMeasuredSizeByScreen] = useState<
    Record<string, FlowNodeSize>
  >({});
  const [previewAltByScreen, setPreviewAltByScreen] = useState<
    Record<string, string | null>
  >({});

  useEffect(() => {
    setFocusedEdgeId(null);
    setMeasuredSizeByScreen({});
  }, [flowViewMode, flowFilterFeatureId]);

  const handleChangePreviewAlt = useCallback(
    (screenId: string, altId: string | null) => {
      setPreviewAltByScreen((prev) => ({ ...prev, [screenId]: altId }));
    },
    []
  );

  const canvasMetrics = useMemo(
    () =>
      computeCanvasMetrics(
        project.canvasConfig,
        project.canvasConfig.referenceResolution
      ),
    [project.canvasConfig]
  );

  const { previewW: previewWidth, previewH: previewHeight } = useMemo(
    () =>
      computeFlowPreviewDimensions(
        canvasMetrics.canvasWidth,
        canvasMetrics.canvasHeight,
        flowViewMode
      ),
    [canvasMetrics.canvasWidth, canvasMetrics.canvasHeight, flowViewMode]
  );

  const visibleScreens = useMemo(() => {
    const all = Object.values(project.screens);
    if (!flowFilterFeatureId) return all;
    return all.filter((s) => s.featureId === flowFilterFeatureId);
  }, [project.screens, flowFilterFeatureId]);

  const visibleScreenIds = useMemo(
    () => new Set(visibleScreens.map((s) => s.id)),
    [visibleScreens]
  );

  const transitionsList = useMemo(
    () => Object.values(project.transitions),
    [project.transitions]
  );

  const selectedScreenIdSet = useMemo(
    () => new Set(selectedScreenIds),
    [selectedScreenIds]
  );

  const visibleSelectedScreenIds = useMemo(
    () => selectedScreenIds.filter((id) => visibleScreenIds.has(id)),
    [selectedScreenIds, visibleScreenIds]
  );

  const [dragPositions, setDragPositions] = useState<
    Record<string, { x: number; y: number }>
  >({});
  const dragSnapshotPushedRef = React.useRef(false);

  // Clear transient local drag positions when project or feature filter changes
  useEffect(() => {
    setDragPositions({});
    dragSnapshotPushedRef.current = false;
  }, [project.id, flowFilterFeatureId]);

  // Fast map of button counts for visible screens using shared WeakMap layoutCache
  // (avoids 600k-entry all-node Map rebuilds; button names for edges are resolved O(1) per transition!)
  const screenButtonMeta = useMemo(() => {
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
    return { countByScreen };
  }, [visibleScreens, previewAltByScreen, project.prefabs]);

  // Pre-group transitions by screenId so each ScreenFlowNode only receives its relevant transitions
  const transitionsByScreenId = useMemo(() => {
    const map = new Map<string, typeof transitionsList>();
    for (const tr of transitionsList) {
      const srcList = map.get(tr.sourceScreenId);
      if (srcList) srcList.push(tr);
      else map.set(tr.sourceScreenId, [tr]);
      if (tr.targetScreenId && tr.targetScreenId !== tr.sourceScreenId) {
        const dstList = map.get(tr.targetScreenId);
        if (dstList) dstList.push(tr);
        else map.set(tr.targetScreenId, [tr]);
      }
    }
    return map;
  }, [transitionsList]);

  // Effective card sizes per visible screen (preferring actual DOM measurements when available)
  const effectiveSizeByScreen = useMemo(() => {
    const map: Record<string, FlowNodeSize> = {};
    for (const sc of visibleScreens) {
      const measured = measuredSizeByScreen[sc.id];
      const estimated = estimateFlowNodeSize(sc, {
        flowViewMode,
        previewWidth,
        previewHeight,
        buttonCount: screenButtonMeta.countByScreen[sc.id] ?? 0,
      });
      map[sc.id] =
        measured && measured.width > 0 && measured.height > 0
          ? measured
          : estimated;
    }
    return map;
  }, [
    visibleScreens,
    measuredSizeByScreen,
    flowViewMode,
    previewWidth,
    previewHeight,
    screenButtonMeta.countByScreen,
  ]);

  const emptyTransitionsRef = useRef<typeof transitionsList>([]);

  // Memoize per-screen node data separately from live dragPositions so dragging 1 card
  // does not allocate fresh data objects and defeat React.memo on all other visible cards!
  const nodeDataByScreenId = useMemo(() => {
    const out: Record<string, ScreenFlowNodeData> = {};
    for (const screen of visibleScreens) {
      const feat = project.features[screen.featureId];
      const rawPreviewAlt = previewAltByScreen[screen.id] ?? null;
      const previewAltId =
        rawPreviewAlt && screen.alternatives?.[rawPreviewAlt]
          ? rawPreviewAlt
          : null;
      const screenTransitions =
        transitionsByScreenId.get(screen.id) ?? emptyTransitionsRef.current;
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
      out[screen.id] = {
        screen,
        featureName: feat?.name ?? t('common.feature'),
        featureColor: feat?.color ?? '#3b82f6',
        transitions: screenTransitions,
        targetSummaryByTransitionId,
        visibleScreenIds,
        previewAltId,
        flowViewMode,
        onChangePreviewAlt: handleChangePreviewAlt,
      };
    }
    return out;
  }, [
    visibleScreens,
    visibleScreenIds,
    project.features,
    project.screens,
    transitionsByScreenId,
    previewAltByScreen,
    flowViewMode,
    handleChangePreviewAlt,
    locale,
    t,
  ]);

  const nodes: Node<ScreenFlowNodeData>[] = useMemo(() => {
    return visibleScreens.map((screen) => ({
      id: screen.id,
      type: 'screenFlowNode',
      selected: selectedScreenIdSet.has(screen.id),
      position: dragPositions[screen.id] ?? screen.flowPosition ?? { x: 80, y: 80 },
      data: nodeDataByScreenId[screen.id],
    }));
  }, [visibleScreens, selectedScreenIdSet, dragPositions, nodeDataByScreenId]);

  const edges: Edge<FlowTransitionEdgeData>[] = useMemo(() => {
    const visibleTransitions = transitionsList.filter(
      (tr) =>
        tr.targetScreenId &&
        visibleScreenIds.has(tr.sourceScreenId) &&
        visibleScreenIds.has(tr.targetScreenId)
    );

    // Group outgoing transitions per source screen to stagger parallel corridor offsets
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

    // Assign monotonic detour slots per direction/target bucket so parallel back-edges & self-loops never overlap
    const detourBucketCounts = new Map<string, number>();

    return visibleTransitions.map((tr) => {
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
      const baseLabel = isPopup
        ? t('flow.edge.openPopup')
        : t('flow.edge.openScreen');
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
  }, [
    transitionsList,
    visibleScreens,
    visibleScreenIds,
    project.screens,
    project.prefabs,
    previewAltByScreen,
    flowViewMode,
    focusedEdgeId,
    effectiveSizeByScreen,
    dragPositions,
    locale,
    t,
  ]);

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      let hasSelectionChange = false;
      const nextSelected = new Set(useStudioStore.getState().selectedScreenIds);
      const dimUpdates: Record<string, FlowNodeSize> = {};
      let hasDimUpdate = false;
      const liveDragUpdates: Record<string, { x: number; y: number }> = {};
      let hasLiveDrag = false;
      const committedPositions: Record<string, { x: number; y: number }> = {};
      let hasCommittedDrag = false;
      const directPositionUpdates: Record<string, { x: number; y: number }> = {};
      let hasDirectPositions = false;
      const clearedDragIds: string[] = [];

      for (const ch of changes) {
        if (ch.type === 'position') {
          if (ch.dragging === true && ch.position) {
            if (!dragSnapshotPushedRef.current) {
              dragSnapshotPushedRef.current = true;
              useStudioStore.getState().pushHistorySnapshot();
            }
            liveDragUpdates[ch.id] = ch.position;
            hasLiveDrag = true;
          } else if (ch.dragging === false) {
            dragSnapshotPushedRef.current = false;
            clearedDragIds.push(ch.id);
            if (ch.position) {
              committedPositions[ch.id] = ch.position;
              hasCommittedDrag = true;
            }
          } else if (ch.position) {
            // Non-drag programmatic / keyboard nudge position change
            directPositionUpdates[ch.id] = ch.position;
            hasDirectPositions = true;
          }
        } else if (ch.type === 'select') {
          hasSelectionChange = true;
          if (ch.selected) nextSelected.add(ch.id);
          else nextSelected.delete(ch.id);
        } else if (
          ch.type === 'dimensions' &&
          ch.dimensions &&
          ch.dimensions.width > 0 &&
          ch.dimensions.height > 0
        ) {
          dimUpdates[ch.id] = {
            width: Math.round(ch.dimensions.width),
            height: Math.round(ch.dimensions.height),
          };
          hasDimUpdate = true;
        }
      }

      if (hasCommittedDrag) {
        // Single batched commit for multi-node drops (snapshot already pushed on drag start)
        updateScreenFlowPositions(committedPositions, { skipHistory: true });
      }
      if (hasDirectPositions) {
        updateScreenFlowPositions(directPositionUpdates, { skipHistory: false });
      }

      if (hasLiveDrag || clearedDragIds.length > 0) {
        setDragPositions((prev) => {
          const next = { ...prev, ...liveDragUpdates };
          for (const cid of clearedDragIds) delete next[cid];
          return next;
        });
      }

      if (hasDimUpdate) {
        setMeasuredSizeByScreen((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const [id, sz] of Object.entries(dimUpdates)) {
            const old = prev[id];
            if (
              !old ||
              Math.abs(old.width - sz.width) > 2 ||
              Math.abs(old.height - sz.height) > 2
            ) {
              next[id] = sz;
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      }

      if (hasSelectionChange) {
        setSelectedScreenIds(Array.from(nextSelected), { focus: true });
      }
    },
    [updateScreenFlowPositions, setSelectedScreenIds]
  );

  const onConnect = useCallback(
    (conn: Connection) => {
      if (!isEditMode) return;
      if (!conn.source || !conn.target || !conn.sourceHandle) return;
      let sourceAlternativeId: string | null = null;
      let buttonNodeId: string | null = null;

      if (conn.sourceHandle.startsWith('btn:')) {
        buttonNodeId = conn.sourceHandle.slice(4);
      } else if (conn.sourceHandle.startsWith('altbtn:')) {
        const rest = conn.sourceHandle.slice(7);
        const sepIdx = rest.indexOf(':');
        if (sepIdx <= 0) return;
        sourceAlternativeId = rest.slice(0, sepIdx);
        buttonNodeId = rest.slice(sepIdx + 1);
      } else {
        return;
      }
      if (!buttonNodeId) return;

      const targetScreen = project.screens[conn.target];
      if (!targetScreen) return;
      const targetAlternativeId =
        conn.targetHandle && conn.targetHandle.startsWith('alt-in:')
          ? conn.targetHandle.slice(7)
          : null;
      const validTargetAlt =
        targetAlternativeId && targetScreen.alternatives?.[targetAlternativeId]
          ? targetScreen.alternatives[targetAlternativeId]
          : null;

      // Ignore no-op self-loop to the exact same screen + variant
      if (
        conn.source === conn.target &&
        (sourceAlternativeId ?? null) === (validTargetAlt?.id ?? null)
      ) {
        return;
      }

      const action =
        targetScreen.kind === 'popup' ? 'openPopup' : 'openScreen';
      upsertButtonTransition(
        conn.source,
        buttonNodeId,
        action,
        conn.target,
        undefined,
        {
          sourceAlternativeId,
          targetAlternativeId: validTargetAlt?.id ?? null,
        }
      );
      showToast(
        validTargetAlt
          ? t('flow.connectedVariantToast', {
              target: targetScreen.name,
              variant: validTargetAlt.name,
              kind:
                validTargetAlt.kind === 'state'
                  ? t('common.state')
                  : validTargetAlt.kind === 'visual'
                    ? t('common.visual')
                    : t('common.standalone'),
            })
          : t('flow.connectedToast', {
              target: targetScreen.name,
              kind:
                action === 'openPopup'
                  ? t('common.popup')
                  : t('common.screen'),
            })
      );
    },
    [isEditMode, project.screens, upsertButtonTransition, showToast, t]
  );

  const handleAutoArrange = useCallback(() => {
    const measuredSizes =
      controllerRef.current?.getMeasuredNodeSizes() ?? undefined;

    // Compute normalized vertical origin (0..1) of each transition's source button
    // and target handle so crossing minimization aligns cards with button positions
    const sourceButtonOrderByTransition: Record<string, number> = {};
    const targetHandleOrderByTransition: Record<string, number> = {};

    const layoutByScreenCache = new Map<
      string,
      {
        buttonIds: string[];
        buttonYFraction: Map<string, number>;
      }
    >();

    for (const sc of visibleScreens) {
      const rawPreviewAlt = previewAltByScreen[sc.id] ?? null;
      const activePreviewAlt =
        rawPreviewAlt && sc.alternatives?.[rawPreviewAlt] ? rawPreviewAlt : null;
      const view = getScreenVariantView(sc, activePreviewAlt);
      if (!view) continue;
      const expanded = getCachedExpandedTree(
        view.rootNodeId,
        view.nodes,
        project.prefabs
      );
      const btns = Object.values(expanded.nodes).filter((n) =>
        n.components.some((c) => c.type === 'Button' && c.enabled)
      );
      const layout =
        flowViewMode === 'view'
          ? getCachedResolvedLayout(
              view.rootNodeId,
              expanded.nodes,
              canvasMetrics.canvasWidth,
              canvasMetrics.canvasHeight,
              canvasMetrics.referencePixelsPerUnit,
              project.assets.sprites,
              project.assets.fonts,
              project.assets.tmpStyles
            )
          : null;

      const yFraction = new Map<string, number>();
      btns.forEach((b, idx) => {
        if (flowViewMode === 'edit' || !layout) {
          yFraction.set(b.id, (idx + 0.5) / Math.max(1, btns.length));
        } else {
          const rect = layout[b.id];
          if (rect && canvasMetrics.canvasHeight > 0) {
            const centerYFromTop =
              canvasMetrics.canvasHeight -
              (rect.canvasBounds.minY + rect.canvasBounds.maxY) / 2;
            yFraction.set(
              b.id,
              Math.max(0, Math.min(1, centerYFromTop / canvasMetrics.canvasHeight))
            );
          } else {
            yFraction.set(b.id, (idx + 0.5) / Math.max(1, btns.length));
          }
        }
      });

      layoutByScreenCache.set(sc.id, {
        buttonIds: btns.map((b) => b.id),
        buttonYFraction: yFraction,
      });
    }

    for (const tr of transitionsList) {
      if (!tr.targetScreenId) continue;
      const srcMeta = layoutByScreenCache.get(tr.sourceScreenId);
      if (srcMeta) {
        const frac = srcMeta.buttonYFraction.get(tr.sourceButtonNodeId);
        if (frac !== undefined) {
          sourceButtonOrderByTransition[tr.id] = frac;
        }
      }
      const dstScreen = project.screens[tr.targetScreenId];
      if (dstScreen) {
        if (tr.targetAlternativeId && dstScreen.alternatives?.[tr.targetAlternativeId]) {
          const altIds =
            dstScreen.alternativeOrder ??
            Object.keys(dstScreen.alternatives ?? {});
          const altIdx = altIds.indexOf(tr.targetAlternativeId);
          // Alternative handles sit near the upper portion of the card (0.15 .. 0.35)
          targetHandleOrderByTransition[tr.id] =
            altIdx >= 0
              ? 0.15 + (altIdx / Math.max(1, altIds.length)) * 0.2
              : 0.25;
        } else {
          targetHandleOrderByTransition[tr.id] = 0.55;
        }
      }
    }

    const nextPositions = computeFlowAutoArrangeLayout({
      screens: visibleScreens,
      transitions: transitionsList,
      features: project.features,
      featureOrder: flowFilterFeatureId
        ? [flowFilterFeatureId]
        : project.featureOrder,
      flowViewMode,
      previewWidth,
      previewHeight,
      measuredSizes,
      buttonCountByScreen: screenButtonMeta.countByScreen,
      sourceButtonOrderByTransition,
      targetHandleOrderByTransition,
    });

    // Single atomic undoable update for all screen/popup positions
    setDragPositions({});
    dragSnapshotPushedRef.current = false;
    updateScreenFlowPositions(nextPositions, { skipHistory: false });
    window.requestAnimationFrame(() => {
      controllerRef.current?.fitToViewport(240);
    });
    showToast(t('flow.arrangedToast'));
  }, [
    visibleScreens,
    transitionsList,
    project.features,
    project.featureOrder,
    project.prefabs,
    project.assets.sprites,
    project.assets.fonts,
    project.assets.tmpStyles,
    project.screens,
    flowFilterFeatureId,
    flowViewMode,
    previewWidth,
    previewHeight,
    previewAltByScreen,
    canvasMetrics,
    screenButtonMeta.countByScreen,
    updateScreenFlowPositions,
    showToast,
    t,
  ]);

  const targetFeatureId =
    flowFilterFeatureId ?? project.featureOrder[0] ?? null;

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-[#121316]">
      {/* Macro Flow Toolbar */}
      <div className="h-11 px-4 border-b border-zinc-800 bg-[#191a20] flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-semibold text-zinc-200 shrink-0">
            {t('flow.title')}
          </span>

          {/* View / Edit Mode Segmented Control */}
          <div
            role="group"
            aria-label={t('flow.title')}
            className="flex items-center bg-zinc-900 border border-zinc-700/80 rounded-md p-0.5 text-[11px] shrink-0"
          >
            {(
              [
                {
                  id: 'view' as FlowViewMode,
                  label: t('flow.mode.view'),
                  title: t('flow.mode.viewTooltip'),
                  Icon: Eye,
                },
                {
                  id: 'edit' as FlowViewMode,
                  label: t('flow.mode.edit'),
                  title: t('flow.mode.editTooltip'),
                  Icon: Link2,
                },
              ] as const
            ).map(({ id: modeId, label, title, Icon }) => {
              const active = flowViewMode === modeId;
              return (
                <button
                  key={modeId}
                  type="button"
                  data-testid={`flow-mode-${modeId}-btn`}
                  title={title}
                  onClick={() => setFlowViewMode(modeId)}
                  className={`flex items-center gap-1 px-2.5 py-0.5 rounded transition cursor-pointer ${
                    active
                      ? modeId === 'edit'
                        ? 'bg-blue-600 text-white font-semibold shadow-sm'
                        : 'bg-emerald-600 text-white font-semibold shadow-sm'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Icon className="w-3 h-3" />
                  {label}
                </button>
              );
            })}
          </div>

          <select
            value={flowFilterFeatureId ?? ''}
            onChange={(e) => setFlowFilterFeatureId(e.target.value || null)}
            className="bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-xs text-zinc-100 shrink-0"
          >
            <option value="">
              {t('flow.allFeatures', { count: project.featureOrder.length })}
            </option>
            {project.featureOrder.map((fid) => {
              const f = project.features[fid];
              return f ? (
                <option key={fid} value={fid}>
                  {t('flow.featureOption', { name: f.name })}
                </option>
              ) : null;
            })}
          </select>

          <span className="text-[11px] text-zinc-400 hidden xl:inline truncate">
            {isEditMode
              ? t('flow.instructionsEdit')
              : t('flow.instructionsView')}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div
            title={t('viewport.inputMode.title')}
            className="hidden sm:flex items-center bg-zinc-900 border border-zinc-800 rounded-md p-0.5 text-[11px]"
          >
            {(
              [
                { id: 'auto', label: t('viewport.inputMode.auto') },
                { id: 'trackpad', label: t('viewport.inputMode.trackpad') },
                { id: 'mouse', label: t('viewport.inputMode.mouse') },
              ] as { id: NavigationInputMode; label: string }[]
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setNavigationInputMode(opt.id)}
                className={`px-2 py-0.5 rounded transition cursor-pointer ${
                  navigationInputMode === opt.id
                    ? 'bg-blue-600 text-white font-medium'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {isEditMode && targetFeatureId && (
            <>
              <button
                type="button"
                onClick={() => {
                  void (async () => {
                    const name = await openPromptDialog({
                      title: t('dialog.newScreenTitle'),
                      message: t('sidebar.newScreenPrompt', {
                        kind: t('common.screen'),
                      }),
                      defaultValue: t('sidebar.newScreenDefault'),
                      confirmLabel: t('common.create'),
                    });
                    if (name) addScreenOrPopup(targetFeatureId, name, 'screen');
                  })();
                }}
                className="flex items-center gap-1 px-2.5 py-1 rounded bg-blue-600/20 hover:bg-blue-600/35 text-blue-300 border border-blue-500/30 cursor-pointer"
              >
                <Smartphone className="w-3.5 h-3.5" />
                <Plus className="w-3 h-3" /> {t('common.screen')}
              </button>
              <button
                type="button"
                onClick={() => {
                  void (async () => {
                    const name = await openPromptDialog({
                      title: t('dialog.newPopupTitle'),
                      message: t('sidebar.newScreenPrompt', {
                        kind: t('common.popup'),
                      }),
                      defaultValue: t('sidebar.newPopupDefault'),
                      confirmLabel: t('common.create'),
                    });
                    if (name) addScreenOrPopup(targetFeatureId, name, 'popup');
                  })();
                }}
                className="flex items-center gap-1 px-2.5 py-1 rounded bg-amber-600/20 hover:bg-amber-600/35 text-amber-300 border border-amber-500/30 cursor-pointer"
              >
                <SquareStack className="w-3.5 h-3.5" />
                <Plus className="w-3 h-3" /> {t('common.popup')}
              </button>
            </>
          )}

          {isEditMode && visibleSelectedScreenIds.length > 0 && (
            <button
              type="button"
              data-testid="flow-delete-selected-btn"
              onClick={() => {
                void confirmAndDeleteScreens(visibleSelectedScreenIds, t);
              }}
              title={t('flow.deleteSelectedTooltip')}
              className="flex items-center gap-1 px-2.5 py-1 rounded bg-red-600/20 hover:bg-red-600/35 text-red-300 border border-red-500/40 font-medium cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {t('sidebar.deleteSelectedButton', {
                count: visibleSelectedScreenIds.length,
              })}
            </button>
          )}

          <button
            type="button"
            data-testid="flow-export-image-btn"
            onClick={() => {
              useStudioStore.getState().openExportImageModal({
                kind: 'flow',
                featureId: flowFilterFeatureId,
                flowViewMode,
                previewAltByScreen,
              });
            }}
            className="flex items-center gap-1 px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
          >
            <ImageIcon className="w-3.5 h-3.5 text-blue-400" />
            {t('flow.exportImage')}
          </button>
          <button
            type="button"
            data-testid="flow-auto-arrange-btn"
            onClick={handleAutoArrange}
            className="flex items-center gap-1 px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            {t('flow.autoArrange')}
          </button>
          <button
            type="button"
            onClick={() => setMode('play')}
            className="flex items-center gap-1 px-3 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            {t('flow.testFlow')}
          </button>
        </div>
      </div>

      {/* React Flow Canvas */}
      <div
        className={`flex-1 ${flowViewMode === 'view' ? 'flow-view-mode' : 'flow-edit-mode'}`}
        style={{ touchAction: 'none' }}
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onConnect={onConnect}
          nodesConnectable={isEditMode}
          elevateNodesOnSelect={isEditMode}
          onPaneClick={() => setFocusedEdgeId(null)}
          onPaneContextMenu={(e) => {
            const st = useStudioStore.getState();
            const flowPos = controllerRef.current?.screenToFlowPosition({
              x: e.clientX,
              y: e.clientY,
            });
            openContextMenuFromEvent(
              e,
              [
                ...(targetFeatureId
                  ? [
                      {
                        type: 'item' as const,
                        id: 'flow-pane-new-screen',
                        label: t('contextMenu.newScreenHere'),
                        icon: <Smartphone className="w-3.5 h-3.5" />,
                        onSelect: () => {
                          void (async () => {
                            const name = await openPromptDialog({
                              title: t('dialog.newScreenTitle'),
                              message: t('sidebar.newScreenPrompt', {
                                kind: t('common.screen'),
                              }),
                              defaultValue: t('sidebar.newScreenDefault'),
                              confirmLabel: t('common.create'),
                            });
                            if (name) {
                              addScreenOrPopup(
                                targetFeatureId,
                                name,
                                'screen',
                                flowPos
                              );
                            }
                          })();
                        },
                      },
                      {
                        type: 'item' as const,
                        id: 'flow-pane-new-popup',
                        label: t('contextMenu.newPopupHere'),
                        icon: <SquareStack className="w-3.5 h-3.5" />,
                        onSelect: () => {
                          void (async () => {
                            const name = await openPromptDialog({
                              title: t('dialog.newPopupTitle'),
                              message: t('sidebar.newScreenPrompt', {
                                kind: t('common.popup'),
                              }),
                              defaultValue: t('sidebar.newPopupDefault'),
                              confirmLabel: t('common.create'),
                            });
                            if (name) {
                              addScreenOrPopup(
                                targetFeatureId,
                                name,
                                'popup',
                                flowPos
                              );
                            }
                          })();
                        },
                      },
                      {
                        type: 'item' as const,
                        id: 'flow-pane-import-prefab',
                        label: t('sidebar.importUnityPrefabTooltip'),
                        icon: <Link2 className="w-3.5 h-3.5" />,
                        onSelect: () =>
                          st.openImportUnityPrefabModal({
                            featureId: targetFeatureId,
                          }),
                      },
                      { type: 'separator' as const },
                    ]
                  : []),
                {
                  type: 'item',
                  id: 'flow-pane-arrange',
                  label: t('flow.autoArrange'),
                  icon: <LayoutGrid className="w-3.5 h-3.5" />,
                  onSelect: () => handleAutoArrange(),
                },
                {
                  type: 'item',
                  id: 'flow-pane-fit',
                  label: t('viewport.zoomToFit'),
                  icon: <Maximize2 className="w-3.5 h-3.5" />,
                  shortcut: 'Shift+1',
                  onSelect: () => controllerRef.current?.fitToViewport(),
                },
                {
                  type: 'item',
                  id: 'flow-pane-100',
                  label: t('shortcuts.zoom100'),
                  icon: <Crosshair className="w-3.5 h-3.5" />,
                  shortcut: 'Mod+0',
                  onSelect: () => controllerRef.current?.zoomTo100(),
                },
                { type: 'separator' },
                {
                  type: 'submenu',
                  id: 'flow-pane-filter',
                  label: t('contextMenu.filterByFeature'),
                  icon: <Filter className="w-3.5 h-3.5" />,
                  items: [
                    {
                      type: 'item',
                      id: 'flow-filter-all',
                      label: t('flow.allFeatures', {
                        count: project.featureOrder.length,
                      }),
                      checked: !flowFilterFeatureId,
                      onSelect: () => setFlowFilterFeatureId(null),
                    },
                    { type: 'separator' },
                    ...project.featureOrder
                      .map((fid) => project.features[fid])
                      .filter((f): f is NonNullable<typeof f> => Boolean(f))
                      .map((f) => ({
                        type: 'item' as const,
                        id: `flow-filter-${f.id}`,
                        label: f.name,
                        checked: flowFilterFeatureId === f.id,
                        onSelect: () => setFlowFilterFeatureId(f.id),
                      })),
                  ],
                },
                { type: 'separator' },
                {
                  type: 'item',
                  id: 'flow-pane-export-image',
                  label: t('contextMenu.exportFlowAsImage'),
                  icon: <ImageIcon className="w-3.5 h-3.5" />,
                  onSelect: () =>
                    st.openExportImageModal({
                      kind: 'flow',
                      featureId: flowFilterFeatureId,
                      flowViewMode,
                      previewAltByScreen,
                    }),
                },
                {
                  type: 'item',
                  id: 'flow-pane-play',
                  label: t('flow.testFlow'),
                  icon: <Play className="w-3.5 h-3.5" />,
                  onSelect: () => setMode('play'),
                },
              ],
              { testId: 'ctx-flow-pane' }
            );
          }}
          onNodeContextMenu={(e, node) => {
            const st = useStudioStore.getState();
            const sc = project.screens[node.id];
            if (!sc) return;
            const isMulti =
              visibleSelectedScreenIds.length > 1 &&
              visibleSelectedScreenIds.includes(sc.id);
            const allFeatures = project.featureOrder
              .map((fid) => project.features[fid])
              .filter((f): f is NonNullable<typeof f> => Boolean(f));

            if (isMulti) {
              const ids = [...visibleSelectedScreenIds];
              openContextMenuFromEvent(
                e,
                [
                  {
                    type: 'label',
                    text: t('contextMenu.selectedScreensCount', {
                      count: ids.length,
                    }),
                  },
                  ...(allFeatures.length > 1
                    ? [
                        {
                          type: 'submenu' as const,
                          id: 'flow-multi-move',
                          label: t('contextMenu.moveCountToFeature', {
                            count: ids.length,
                          }),
                          icon: <FolderInput className="w-3.5 h-3.5" />,
                          items: allFeatures.map((f) => ({
                            type: 'item' as const,
                            id: `flow-multi-mv-${f.id}`,
                            label: f.name,
                            onSelect: () => {
                              for (const id of ids) {
                                st.moveScreenToFeature(id, f.id);
                              }
                            },
                          })),
                        },
                      ]
                    : []),
                  {
                    type: 'item',
                    id: 'flow-multi-export-image',
                    label: t('contextMenu.exportSelectedFlowAsImage'),
                    icon: <ImageIcon className="w-3.5 h-3.5" />,
                    onSelect: () =>
                      st.openExportImageModal({
                        kind: 'flow',
                        screenIds: ids,
                        flowViewMode,
                        previewAltByScreen,
                      }),
                  },
                  {
                    type: 'item',
                    id: 'flow-multi-arrange',
                    label: t('flow.autoArrange'),
                    icon: <LayoutGrid className="w-3.5 h-3.5" />,
                    onSelect: () => handleAutoArrange(),
                  },
                  { type: 'separator' },
                  {
                    type: 'item',
                    id: 'flow-multi-delete',
                    label: t('contextMenu.deleteCount', { count: ids.length }),
                    icon: <Trash2 className="w-3.5 h-3.5" />,
                    danger: true,
                    onSelect: () => void confirmAndDeleteScreens(ids, t),
                  },
                ],
                { testId: 'ctx-flow-nodes-multi' }
              );
              return;
            }

            const feat = project.features[sc.featureId];
            const isEntry = feat?.entryScreenId === sc.id;
            const otherFeatures = allFeatures.filter(
              (f) => f.id !== sc.featureId
            );
            const curPreviewAlt = previewAltByScreen[sc.id] ?? null;

            openContextMenuFromEvent(
              e,
              [
                { type: 'label', text: sc.name },
                {
                  type: 'item',
                  id: 'flow-node-edit',
                  label: t('contextMenu.openInDesign'),
                  icon: <Pencil className="w-3.5 h-3.5" />,
                  onSelect: () => {
                    st.selectScreen(sc.id, curPreviewAlt);
                    st.setMode('design');
                  },
                },
                {
                  type: 'item',
                  id: 'flow-node-play',
                  label: t('contextMenu.testInPlay'),
                  icon: <Play className="w-3.5 h-3.5" />,
                  onSelect: () => st.startPlayFromScreen(sc.id, curPreviewAlt),
                },
                { type: 'separator' },
                ...(sc.kind === 'screen' && feat
                  ? [
                      {
                        type: 'item' as const,
                        id: 'flow-node-entry',
                        label: isEntry
                          ? t('contextMenu.isEntryScreen')
                          : t('contextMenu.setEntryScreen'),
                        icon: <Star className="w-3.5 h-3.5" />,
                        checked: isEntry,
                        disabled: isEntry,
                        onSelect: () => {
                          st.setFeatureEntryScreen(feat.id, sc.id);
                          st.showToast(
                            t('contextMenu.toastEntryScreenSet', {
                              name: sc.name,
                            })
                          );
                        },
                      },
                    ]
                  : []),
                {
                  type: 'item',
                  id: 'flow-node-add-alt',
                  label: t('contextMenu.addAlternative'),
                  icon: <Plus className="w-3.5 h-3.5" />,
                  onSelect: () => {
                    void (async () => {
                      const name = await openPromptDialog({
                        title: t('dialog.addAlternativeTitle'),
                        message: t('flow.node.addAltPrompt', { name: sc.name }),
                        defaultValue: t('sidebar.addAlternativeDefault'),
                        confirmLabel: t('common.add'),
                      });
                      if (!name) return;
                      const isState =
                        /state|estado|empty|vazio|vacío|vacio|load|carreg|carg|error|erro|disabled|desativ|deshab/i.test(
                          name
                        );
                      const newAltId = st.addScreenAlternative(
                        sc.id,
                        name,
                        isState ? 'state' : 'visual',
                        'default'
                      );
                      if (newAltId) handleChangePreviewAlt(sc.id, newAltId);
                    })();
                  },
                },
                {
                  type: 'item',
                  id: 'flow-node-rename',
                  label:
                    sc.kind === 'popup'
                      ? t('contextMenu.renamePopup')
                      : t('contextMenu.renameScreen'),
                  icon: <Pencil className="w-3.5 h-3.5" />,
                  onSelect: () => {
                    void (async () => {
                      const next = await openPromptDialog({
                        title: t('contextMenu.rename'),
                        message: t('contextMenu.rename'),
                        defaultValue: sc.name,
                        confirmLabel: t('common.rename'),
                      });
                      if (next?.trim()) st.renameScreen(sc.id, next.trim());
                    })();
                  },
                },
                {
                  type: 'item',
                  id: 'flow-node-dup',
                  label:
                    sc.kind === 'popup'
                      ? t('contextMenu.duplicatePopup')
                      : t('contextMenu.duplicateScreen'),
                  icon: <Copy className="w-3.5 h-3.5" />,
                  onSelect: () => st.duplicateScreen(sc.id),
                },
                {
                  type: 'item',
                  id: 'flow-node-kind',
                  label:
                    sc.kind === 'popup'
                      ? t('contextMenu.convertToScreen')
                      : t('contextMenu.convertToPopup'),
                  icon:
                    sc.kind === 'popup' ? (
                      <Smartphone className="w-3.5 h-3.5" />
                    ) : (
                      <SquareStack className="w-3.5 h-3.5" />
                    ),
                  onSelect: () =>
                    st.setScreenKind(
                      sc.id,
                      sc.kind === 'popup' ? 'screen' : 'popup'
                    ),
                },
                ...(otherFeatures.length > 0
                  ? [
                      {
                        type: 'submenu' as const,
                        id: 'flow-node-move',
                        label: t('contextMenu.moveToFeature'),
                        icon: <FolderInput className="w-3.5 h-3.5" />,
                        items: otherFeatures.map((f) => ({
                          type: 'item' as const,
                          id: `flow-mv-${f.id}`,
                          label: f.name,
                          onSelect: () => st.moveScreenToFeature(sc.id, f.id),
                        })),
                      },
                    ]
                  : []),
                { type: 'separator' },
                {
                  type: 'item',
                  id: 'flow-node-zoom',
                  label: t('contextMenu.zoomToScreen'),
                  icon: <Crosshair className="w-3.5 h-3.5" />,
                  onSelect: () => controllerRef.current?.fitNode(sc.id),
                },
                {
                  type: 'item',
                  id: 'flow-node-export-image',
                  label: t('contextMenu.exportScreenAsImage'),
                  icon: <ImageIcon className="w-3.5 h-3.5" />,
                  onSelect: () =>
                    st.openExportImageModal({
                      kind: 'screen',
                      screenId: sc.id,
                      alternativeId: curPreviewAlt,
                    }),
                },
                { type: 'separator' },
                {
                  type: 'item',
                  id: 'flow-node-delete',
                  label: t('contextMenu.delete'),
                  icon: <Trash2 className="w-3.5 h-3.5" />,
                  danger: true,
                  onSelect: () => void confirmAndDeleteScreens([sc.id], t),
                },
              ],
              { testId: `ctx-flow-node-${sc.id}` }
            );
          }}
          onSelectionContextMenu={(e, selectedNodes) => {
            if (selectedNodes.length < 2) return;
            const st = useStudioStore.getState();
            const ids = selectedNodes.map((n) => n.id);
            const allFeatures = project.featureOrder
              .map((fid) => project.features[fid])
              .filter((f): f is NonNullable<typeof f> => Boolean(f));
            openContextMenuFromEvent(
              e,
              [
                {
                  type: 'label',
                  text: t('contextMenu.selectedScreensCount', {
                    count: ids.length,
                  }),
                },
                ...(allFeatures.length > 1
                  ? [
                      {
                        type: 'submenu' as const,
                        id: 'flow-sel-move',
                        label: t('contextMenu.moveCountToFeature', {
                          count: ids.length,
                        }),
                        icon: <FolderInput className="w-3.5 h-3.5" />,
                        items: allFeatures.map((f) => ({
                          type: 'item' as const,
                          id: `flow-sel-mv-${f.id}`,
                          label: f.name,
                          onSelect: () => {
                            for (const id of ids) {
                              st.moveScreenToFeature(id, f.id);
                            }
                          },
                        })),
                      },
                    ]
                  : []),
                {
                  type: 'item',
                  id: 'flow-sel-export-image',
                  label: t('contextMenu.exportSelectedFlowAsImage'),
                  icon: <ImageIcon className="w-3.5 h-3.5" />,
                  onSelect: () =>
                    st.openExportImageModal({
                      kind: 'flow',
                      screenIds: ids,
                      flowViewMode,
                      previewAltByScreen,
                    }),
                },
                {
                  type: 'item',
                  id: 'flow-sel-arrange',
                  label: t('flow.autoArrange'),
                  icon: <LayoutGrid className="w-3.5 h-3.5" />,
                  onSelect: () => handleAutoArrange(),
                },
                { type: 'separator' },
                {
                  type: 'item',
                  id: 'flow-sel-delete',
                  label: t('contextMenu.deleteCount', { count: ids.length }),
                  icon: <Trash2 className="w-3.5 h-3.5" />,
                  danger: true,
                  onSelect: () => void confirmAndDeleteScreens(ids, t),
                },
              ],
              { testId: 'ctx-flow-selection' }
            );
          }}
          onEdgeContextMenu={(e, edge) => {
            const st = useStudioStore.getState();
            const tr = project.transitions[edge.id];
            if (!tr) return;
            openContextMenuFromEvent(
              e,
              [
                {
                  type: 'item',
                  id: 'flow-edge-label',
                  label: t('contextMenu.editTransitionLabel'),
                  icon: <Pencil className="w-3.5 h-3.5" />,
                  onSelect: () => {
                    void (async () => {
                      const next = await openPromptDialog({
                        title: t('contextMenu.editTransitionLabel'),
                        message: t('contextMenu.transitionLabelPrompt'),
                        defaultValue: tr.label ?? '',
                        confirmLabel: t('common.save'),
                        allowEmpty: true,
                      });
                      if (next !== null) {
                        st.updateTransitionLabel(tr.id, next);
                      }
                    })();
                  },
                },
                { type: 'separator' },
                {
                  type: 'item',
                  id: 'flow-edge-src',
                  label: t('contextMenu.goToSourceScreen'),
                  icon: <Smartphone className="w-3.5 h-3.5" />,
                  onSelect: () => {
                    st.selectScreen(
                      tr.sourceScreenId,
                      tr.sourceAlternativeId ?? null
                    );
                    st.selectNodes([tr.sourceButtonNodeId]);
                    st.setMode('design');
                  },
                },
                ...(tr.targetScreenId
                  ? [
                      {
                        type: 'item' as const,
                        id: 'flow-edge-dst',
                        label: t('contextMenu.goToTargetScreen'),
                        icon: <Smartphone className="w-3.5 h-3.5" />,
                        onSelect: () => {
                          st.selectScreen(
                            tr.targetScreenId!,
                            tr.targetAlternativeId ?? null
                          );
                          st.setMode('design');
                        },
                      },
                    ]
                  : []),
                { type: 'separator' },
                {
                  type: 'item',
                  id: 'flow-edge-delete',
                  label: t('contextMenu.removeTransition'),
                  icon: <Unlink className="w-3.5 h-3.5" />,
                  danger: true,
                  onSelect: () => deleteTransition(tr.id),
                },
              ],
              { testId: `ctx-flow-edge-${edge.id}` }
            );
          }}
          onEdgeClick={(_, edge) => {
            if (!isEditMode) {
              setFocusedEdgeId((prev) => (prev === edge.id ? null : edge.id));
              return;
            }
            void (async () => {
              const ok = await openConfirmDialog({
                title: t('dialog.removeTransitionTitle'),
                message: t('flow.removeTransitionConfirm', {
                  label: String(edge.label ?? ''),
                }),
                confirmLabel: t('common.remove'),
                tone: 'warning',
              });
              if (ok) {
                deleteTransition(edge.id);
              }
            })();
          }}
          onlyRenderVisibleElements
          fitView
          minZoom={0.2}
          maxZoom={1.5}
          multiSelectionKeyCode={['Meta', 'Control', 'Shift']}
          selectionKeyCode="Shift"
          deleteKeyCode={null}
          panOnScroll={useTrackpadPan}
          panOnScrollMode={PanOnScrollMode.Free}
          panOnScrollSpeed={1}
          zoomOnScroll={!useTrackpadPan}
          zoomOnPinch
          zoomActivationKeyCode={['Meta', 'Control']}
          proOptions={{ hideAttribution: true }}
        >
          <FlowViewportBridge controllerRef={controllerRef} />
          <Background color="#2a2d38" gap={22} size={1.2} />
          <Controls />
          <MiniMap
            nodeColor={(n) =>
              (n.data as ScreenFlowNodeData).screen.kind === 'popup'
                ? '#f59e0b'
                : '#3b82f6'
            }
            maskColor="rgba(16, 17, 22, 0.75)"
            style={{ background: '#1c1d23', border: '1px solid #353846' }}
          />
        </ReactFlow>
      </div>
    </div>
  );
};
