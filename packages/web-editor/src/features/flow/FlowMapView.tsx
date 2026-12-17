import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
import { useStudioStore } from '../../store/useStudioStore';
import { openConfirmDialog, openPromptDialog } from '../../store/useDialogStore';
import { confirmAndDeleteScreens } from '../../utils/screenDeletion';
import { ScreenFlowNode, ScreenFlowNodeData } from './ScreenFlowNode';
import {
  LayoutGrid,
  Play,
  Plus,
  Smartphone,
  SquareStack,
  Trash2,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import {
  isMacPlatform,
  type NavigationInputMode,
  shouldUseTrackpadPanForFlow,
} from '../../utils/viewportNavigation';

const FlowViewportBridge: React.FC = () => {
  const reactFlow = useReactFlow();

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
          void reactFlow.fitView({ nodes: selected, padding: 0.25, duration: 160 });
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

export const FlowMapView: React.FC = () => {
  const { t, locale } = useI18n();
  const project = useStudioStore((s) => s.project);
  const selectedScreenIds = useStudioStore((s) => s.selectedScreenIds);
  const setSelectedScreenIds = useStudioStore((s) => s.setSelectedScreenIds);
  const navigationInputMode = useStudioStore((s) => s.navigationInputMode);
  const setNavigationInputMode = useStudioStore((s) => s.setNavigationInputMode);
  const flowFilterFeatureId = useStudioStore((s) => s.flowFilterFeatureId);
  const isMac = useMemo(() => isMacPlatform(), []);
  const useTrackpadPan = shouldUseTrackpadPanForFlow(navigationInputMode, isMac);
  const setFlowFilterFeatureId = useStudioStore(
    (s) => s.setFlowFilterFeatureId
  );
  const updateScreenFlowPosition = useStudioStore(
    (s) => s.updateScreenFlowPosition
  );
  const upsertButtonTransition = useStudioStore(
    (s) => s.upsertButtonTransition
  );
  const deleteTransition = useStudioStore((s) => s.deleteTransition);
  const addScreenOrPopup = useStudioStore((s) => s.addScreenOrPopup);
  const setMode = useStudioStore((s) => s.setMode);
  const showToast = useStudioStore((s) => s.showToast);

  const [previewAltByScreen, setPreviewAltByScreen] = useState<
    Record<string, string | null>
  >({});

  const handleChangePreviewAlt = useCallback(
    (screenId: string, altId: string | null) => {
      setPreviewAltByScreen((prev) => ({ ...prev, [screenId]: altId }));
    },
    []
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

  const nodes: Node<ScreenFlowNodeData>[] = useMemo(() => {
    return visibleScreens.map((screen) => {
      const feat = project.features[screen.featureId];
      const rawPreviewAlt = previewAltByScreen[screen.id] ?? null;
      const previewAltId =
        rawPreviewAlt && screen.alternatives?.[rawPreviewAlt]
          ? rawPreviewAlt
          : null;
      return {
        id: screen.id,
        type: 'screenFlowNode',
        selected: selectedScreenIdSet.has(screen.id),
        position: screen.flowPosition ?? { x: 80, y: 80 },
        data: {
          screen,
          featureName: feat?.name ?? t('common.feature'),
          featureColor: feat?.color ?? '#3b82f6',
          transitions: transitionsList,
          previewAltId,
          onChangePreviewAlt: handleChangePreviewAlt,
        },
      };
    });
  }, [
    visibleScreens,
    project.features,
    transitionsList,
    selectedScreenIdSet,
    previewAltByScreen,
    handleChangePreviewAlt,
    locale,
    t,
  ]);

  const edges: Edge[] = useMemo(() => {
    return transitionsList
      .filter(
        (tr) =>
          tr.targetScreenId &&
          visibleScreenIds.has(tr.sourceScreenId) &&
          visibleScreenIds.has(tr.targetScreenId)
      )
      .map((tr) => {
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

        const sourceHandle =
          srcAltId === activePreviewAlt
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
            : '#a855f7'
          : isPopup
            ? '#f59e0b'
            : '#3b82f6';
        const baseLabel =
          tr.label ||
          (isPopup ? t('flow.edge.openPopup') : t('flow.edge.openScreen'));
        const edgeLabel =
          !tr.label && dstAlt ? `${baseLabel} · ${dstAlt.name}` : baseLabel;

        return {
          id: tr.id,
          type: 'smoothstep',
          source: tr.sourceScreenId,
          sourceHandle,
          target: tr.targetScreenId!,
          targetHandle,
          label: edgeLabel,
          animated: isPopup || Boolean(dstAlt),
          style: {
            stroke: color,
            strokeWidth: 2.2,
            strokeDasharray: isPopup ? '6 4' : undefined,
          },
          labelStyle: {
            fill: '#f4f4f5',
            fontSize: 11,
            fontWeight: 600,
          },
          labelBgStyle: {
            fill: '#18181b',
            fillOpacity: 0.9,
          },
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color,
          },
        };
      });
  }, [
    transitionsList,
    visibleScreenIds,
    project.screens,
    previewAltByScreen,
    locale,
    t,
  ]);

  const dragSnapshotPushedRef = React.useRef(false);

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      let hasSelectionChange = false;
      const nextSelected = new Set(useStudioStore.getState().selectedScreenIds);

      for (const ch of changes) {
        if (ch.type === 'position' && ch.position && ch.dragging) {
          if (!dragSnapshotPushedRef.current) {
            dragSnapshotPushedRef.current = true;
            useStudioStore.getState().pushHistorySnapshot();
          }
          updateScreenFlowPosition(ch.id, ch.position);
        } else if (ch.type === 'position' && ch.position && ch.dragging === false) {
          dragSnapshotPushedRef.current = false;
          updateScreenFlowPosition(ch.id, ch.position);
        } else if (ch.type === 'select') {
          hasSelectionChange = true;
          if (ch.selected) nextSelected.add(ch.id);
          else nextSelected.delete(ch.id);
        }
      }

      if (hasSelectionChange) {
        setSelectedScreenIds(Array.from(nextSelected), { focus: true });
      }
    },
    [updateScreenFlowPosition, setSelectedScreenIds]
  );

  const onConnect = useCallback(
    (conn: Connection) => {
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
                  : t('common.visual'),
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
    [project.screens, upsertButtonTransition, showToast, t]
  );

  const handleAutoArrange = () => {
    useStudioStore.getState().pushHistorySnapshot();
    let rowY = 60;
    const featureIds = flowFilterFeatureId
      ? [flowFilterFeatureId]
      : project.featureOrder;
    for (const fid of featureIds) {
      const feat = project.features[fid];
      if (!feat) continue;
      feat.screenIds.forEach((sid, idx) => {
        const sc = project.screens[sid];
        if (!sc) return;
        updateScreenFlowPosition(sid, {
          x: 60 + idx * 340,
          y: rowY + (sc.kind === 'popup' ? 60 : 0),
        });
      });
      rowY += 540;
    }
    showToast(t('flow.arrangedToast'));
  };

  const targetFeatureId =
    flowFilterFeatureId ?? project.featureOrder[0] ?? null;

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-[#121316]">
      {/* Macro Flow Toolbar */}
      <div className="h-11 px-4 border-b border-zinc-800 bg-[#191a20] flex items-center justify-between text-xs">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-zinc-200">
            {t('flow.title')}
          </span>
          <select
            value={flowFilterFeatureId ?? ''}
            onChange={(e) => setFlowFilterFeatureId(e.target.value || null)}
            className="bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-xs text-zinc-100"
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
          <span className="text-[11px] text-zinc-400 hidden md:inline">
            {t('flow.instructions')}
          </span>
        </div>

        <div className="flex items-center gap-2">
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
          {targetFeatureId && (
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
          {visibleSelectedScreenIds.length > 0 && (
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
            onClick={handleAutoArrange}
            className="flex items-center gap-1 px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            {t('flow.autoArrange')}
          </button>
          <button
            onClick={() => setMode('play')}
            className="flex items-center gap-1 px-3 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            {t('flow.testFlow')}
          </button>
        </div>
      </div>

      {/* React Flow Canvas */}
      <div className="flex-1" style={{ touchAction: 'none' }}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChange}
          onConnect={onConnect}
          onEdgeClick={(_, edge) => {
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
          <FlowViewportBridge />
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
