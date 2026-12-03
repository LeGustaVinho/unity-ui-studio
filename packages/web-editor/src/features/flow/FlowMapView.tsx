import React, { useCallback, useMemo } from 'react';
import {
  Background,
  Connection,
  Controls,
  Edge,
  MarkerType,
  MiniMap,
  Node,
  NodeChange,
  ReactFlow,
} from '@xyflow/react';
import { useStudioStore } from '../../store/useStudioStore';
import { ScreenFlowNode, ScreenFlowNodeData } from './ScreenFlowNode';
import { LayoutGrid, Play, Plus, Smartphone, SquareStack } from 'lucide-react';

const nodeTypes = {
  screenFlowNode: ScreenFlowNode,
};

export const FlowMapView: React.FC = () => {
  const project = useStudioStore((s) => s.project);
  const flowFilterFeatureId = useStudioStore((s) => s.flowFilterFeatureId);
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

  const nodes: Node<ScreenFlowNodeData>[] = useMemo(() => {
    return visibleScreens.map((screen) => {
      const feat = project.features[screen.featureId];
      return {
        id: screen.id,
        type: 'screenFlowNode',
        position: screen.flowPosition ?? { x: 80, y: 80 },
        data: {
          screen,
          featureName: feat?.name ?? 'Feature',
          featureColor: feat?.color ?? '#3b82f6',
          transitions: transitionsList,
        },
      };
    });
  }, [visibleScreens, project.features, transitionsList]);

  const edges: Edge[] = useMemo(() => {
    return transitionsList
      .filter(
        (tr) =>
          tr.targetScreenId &&
          visibleScreenIds.has(tr.sourceScreenId) &&
          visibleScreenIds.has(tr.targetScreenId)
      )
      .map((tr) => {
        const isPopup = tr.action === 'openPopup';
        const color = isPopup ? '#f59e0b' : '#3b82f6';
        return {
          id: tr.id,
          type: 'smoothstep',
          source: tr.sourceScreenId,
          sourceHandle: `btn:${tr.sourceButtonNodeId}`,
          target: tr.targetScreenId!,
          targetHandle: 'screen-in',
          label:
            tr.label || (isPopup ? 'Open Popup' : 'Open Screen'),
          animated: isPopup,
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
  }, [transitionsList, visibleScreenIds]);

  const dragSnapshotPushedRef = React.useRef(false);

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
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
        }
      }
    },
    [updateScreenFlowPosition]
  );

  const onConnect = useCallback(
    (conn: Connection) => {
      if (!conn.source || !conn.target || !conn.sourceHandle) return;
      if (!conn.sourceHandle.startsWith('btn:')) return;
      const buttonNodeId = conn.sourceHandle.slice(4);
      const targetScreen = project.screens[conn.target];
      if (!targetScreen) return;
      const action =
        targetScreen.kind === 'popup' ? 'openPopup' : 'openScreen';
      upsertButtonTransition(conn.source, buttonNodeId, action, conn.target);
      showToast(
        `Connected button → ${targetScreen.name} (${action === 'openPopup' ? 'Popup' : 'Screen'})`
      );
    },
    [project.screens, upsertButtonTransition, showToast]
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
    showToast('Arranged flow map by Feature');
  };

  const targetFeatureId =
    flowFilterFeatureId ?? project.featureOrder[0] ?? null;

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-[#121316]">
      {/* Macro Flow Toolbar */}
      <div className="h-11 px-4 border-b border-zinc-800 bg-[#191a20] flex items-center justify-between text-xs">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-zinc-200">
            Macro Screen Flow
          </span>
          <select
            value={flowFilterFeatureId ?? ''}
            onChange={(e) => setFlowFilterFeatureId(e.target.value || null)}
            className="bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-xs text-zinc-100"
          >
            <option value="">
              All Features ({project.featureOrder.length})
            </option>
            {project.featureOrder.map((fid) => {
              const f = project.features[fid];
              return f ? (
                <option key={fid} value={fid}>
                  Feature: {f.name}
                </option>
              ) : null;
            })}
          </select>
          <span className="text-[11px] text-zinc-400 hidden md:inline">
            Drag from any Button dot to another Screen/Popup · Click an arrow to
            delete · Double-click a card to edit
          </span>
        </div>

        <div className="flex items-center gap-2">
          {targetFeatureId && (
            <>
              <button
                onClick={() => {
                  const name = window.prompt('New Screen Name:', 'NewScreen');
                  if (name) addScreenOrPopup(targetFeatureId, name, 'screen');
                }}
                className="flex items-center gap-1 px-2.5 py-1 rounded bg-blue-600/20 hover:bg-blue-600/35 text-blue-300 border border-blue-500/30 cursor-pointer"
              >
                <Smartphone className="w-3.5 h-3.5" />
                <Plus className="w-3 h-3" /> Screen
              </button>
              <button
                onClick={() => {
                  const name = window.prompt('New Popup Name:', 'NewPopup');
                  if (name) addScreenOrPopup(targetFeatureId, name, 'popup');
                }}
                className="flex items-center gap-1 px-2.5 py-1 rounded bg-amber-600/20 hover:bg-amber-600/35 text-amber-300 border border-amber-500/30 cursor-pointer"
              >
                <SquareStack className="w-3.5 h-3.5" />
                <Plus className="w-3 h-3" /> Popup
              </button>
            </>
          )}
          <button
            onClick={handleAutoArrange}
            className="flex items-center gap-1 px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            Auto Arrange
          </button>
          <button
            onClick={() => setMode('play')}
            className="flex items-center gap-1 px-3 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            Test Flow
          </button>
        </div>
      </div>

      {/* React Flow Canvas */}
      <div className="flex-1">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChange}
          onConnect={onConnect}
          onEdgeClick={(_, edge) => {
            if (window.confirm(`Remove transition "${edge.label}"?`)) {
              deleteTransition(edge.id);
            }
          }}
          fitView
          minZoom={0.2}
          maxZoom={1.5}
          proOptions={{ hideAttribution: true }}
        >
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
