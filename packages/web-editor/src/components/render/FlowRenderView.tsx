import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  NodeChange,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from '@xyflow/react';
import type { UIStudioProject } from '@unity-ui-studio/schema';
import { FlowViewMode, useStudioStore } from '../../store/useStudioStore';
import { buildFlowGraph } from '../../features/flow/buildFlowGraph';
import { ScreenFlowNode } from '../../features/flow/ScreenFlowNode';
import { FlowTransitionEdge } from '../../features/flow/FlowTransitionEdge';
import type { FlowNodeSize } from '../../utils/flowAutoArrange';
import { useI18n } from '../../i18n';
import type { RenderNodeLayoutEntry } from './RenderView';

const nodeTypes = {
  screenFlowNode: ScreenFlowNode,
};

const edgeTypes = {
  flowTransition: FlowTransitionEdge,
};

export interface FlowRenderViewProps {
  project: UIStudioProject;
  featureId: string | null;
  screenIds: string[] | null;
  flowViewMode: FlowViewMode;
  previewAltByScreen: Record<string, string | null>;
  isTransparent: boolean;
  bgColor: string;
  showGrid: boolean;
  padding: number;
}

const noopChangePreviewAlt = () => undefined;

const FlowRenderCanvas: React.FC<FlowRenderViewProps> = ({
  project,
  featureId,
  screenIds,
  flowViewMode,
  previewAltByScreen,
  isTransparent,
  bgColor,
  showGrid,
  padding,
}) => {
  const { t } = useI18n();
  const reactFlow = useReactFlow();
  const containerRef = useRef<HTMLDivElement>(null);
  const [storeReady, setStoreReady] = useState(false);
  const [measuredSizeByScreen, setMeasuredSizeByScreen] = useState<
    Record<string, FlowNodeSize>
  >({});
  const [canvasBox, setCanvasBox] = useState<{ width: number; height: number }>({
    width: 1600,
    height: 1200,
  });
  const [measureFallbackElapsed, setMeasureFallbackElapsed] = useState(false);
  const framedRef = useRef(false);

  // Hydrate isolated Zustand store so ScreenFlowNode selectors read this exact project
  useEffect(() => {
    useStudioStore.setState({
      project,
      flowViewMode,
    });
    setStoreReady(true);
  }, [project, flowViewMode]);

  useEffect(() => {
    if (!storeReady) return;
    const timer = window.setTimeout(() => setMeasureFallbackElapsed(true), 600);
    return () => window.clearTimeout(timer);
  }, [storeReady]);

  const visibleScreens = useMemo(() => {
    const all = Object.values(project.screens);
    if (screenIds && screenIds.length > 0) {
      const idSet = new Set(screenIds);
      return all.filter((s) => idSet.has(s.id));
    }
    if (featureId) {
      return all.filter((s) => s.featureId === featureId);
    }
    return all;
  }, [project.screens, featureId, screenIds]);

  const built = useMemo(
    () =>
      buildFlowGraph({
        project,
        visibleScreens,
        flowViewMode,
        previewAltByScreen,
        measuredSizeByScreen,
        onChangePreviewAlt: noopChangePreviewAlt,
        labels: {
          featureFallback: t('common.feature'),
          openPopup: t('flow.edge.openPopup'),
          openScreen: t('flow.edge.openScreen'),
        },
        renderExportMode: true,
      }),
    [
      project,
      visibleScreens,
      flowViewMode,
      previewAltByScreen,
      measuredSizeByScreen,
      t,
    ]
  );

  const builtRef = useRef(built);
  builtRef.current = built;

  const onNodesChange = useCallback((changes: NodeChange[]) => {
    const dimUpdates: Record<string, FlowNodeSize> = {};
    let hasDim = false;
    for (const ch of changes) {
      if (
        ch.type === 'dimensions' &&
        ch.dimensions &&
        ch.dimensions.width > 0 &&
        ch.dimensions.height > 0
      ) {
        dimUpdates[ch.id] = {
          width: Math.round(ch.dimensions.width),
          height: Math.round(ch.dimensions.height),
        };
        hasDim = true;
      }
    }
    if (hasDim) {
      setMeasuredSizeByScreen((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const [id, sz] of Object.entries(dimUpdates)) {
          const old = prev[id];
          if (
            !old ||
            Math.abs(old.width - sz.width) > 1 ||
            Math.abs(old.height - sz.height) > 1
          ) {
            next[id] = sz;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }
  }, []);

  const allMeasured =
    visibleScreens.length > 0 &&
    visibleScreens.every((s) => Boolean(measuredSizeByScreen[s.id]));
  const readyToFrame = storeReady && (allMeasured || measureFallbackElapsed);

  useEffect(() => {
    if (!storeReady) return;
    if (visibleScreens.length === 0) {
      window.__uistudioRenderState = {
        ready: true,
        error: 'No screens available to render in Flow.',
        width: 0,
        height: 0,
        logicalWidth: 0,
        logicalHeight: 0,
        scaleFactor: 1,
        nodes: [],
      };
      return;
    }

    if (!readyToFrame || framedRef.current) return;
    framedRef.current = true;

    let cancelled = false;

    async function stabilizeAndFrame() {
      // Wait until all ScreenFlowNode thumbnails finish rasterizing (up to 4s)
      const thumbDeadline = Date.now() + 4000;
      while (!cancelled && Date.now() < thumbDeadline) {
        const root = containerRef.current;
        const pending = root
          ? root.querySelectorAll('[data-flow-thumb-ready="0"]').length
          : 0;
        if (pending === 0) break;
        await new Promise((r) => setTimeout(r, 40));
      }

      if (cancelled) return;

      // Ensure all <img> tags inside flow cards finished decoding
      const rootEl = containerRef.current;
      if (rootEl) {
        const imgs = Array.from(rootEl.querySelectorAll('img'));
        await Promise.all(
          imgs.map((img) =>
            img.complete
              ? Promise.resolve()
              : new Promise<void>((resolve) => {
                  const done = () => resolve();
                  img.addEventListener('load', done, { once: true });
                  img.addEventListener('error', done, { once: true });
                  setTimeout(done, 2500);
                })
          )
        );
      }

      // Let orthogonal edges settle against final measured card sizes
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      );
      if (cancelled) return;

      const latestBuilt = builtRef.current;
      const vp = reactFlow.getViewport();
      const containerRect = rootEl?.getBoundingClientRect();

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;

      const includeRect = (x1: number, y1: number, x2: number, y2: number) => {
        if (
          !Number.isFinite(x1) ||
          !Number.isFinite(y1) ||
          !Number.isFinite(x2) ||
          !Number.isFinite(y2)
        ) {
          return;
        }
        if (x1 < minX) minX = x1;
        if (y1 < minY) minY = y1;
        if (x2 > maxX) maxX = x2;
        if (y2 > maxY) maxY = y2;
      };

      // 1. Include all flow screen cards
      for (const node of latestBuilt.nodes) {
        const sz = latestBuilt.effectiveSizeByScreen[node.id] ?? {
          width: 248,
          height: 400,
        };
        includeRect(
          node.position.x,
          node.position.y,
          node.position.x + sz.width,
          node.position.y + sz.height
        );
      }

      // 2. Include all rendered SVG edge paths (captures detour lanes & overhead self-loops)
      if (rootEl) {
        const edgePaths = Array.from(
          rootEl.querySelectorAll<SVGPathElement>('path.react-flow__edge-path')
        );
        for (const p of edgePaths) {
          try {
            const box = p.getBBox();
            if (box.width > 0 || box.height > 0) {
              includeRect(
                box.x - 16,
                box.y - 16,
                box.x + box.width + 16,
                box.y + box.height + 16
              );
            }
          } catch {
            // ignore unmeasurable SVG path
          }
        }

        // 3. Include floating edge label badges
        if (containerRect && vp.zoom > 0) {
          const labels = Array.from(
            rootEl.querySelectorAll<HTMLElement>(
              '.react-flow__edgelabel-renderer > *'
            )
          );
          for (const el of labels) {
            const r = el.getBoundingClientRect();
            if (r.width <= 0 || r.height <= 0) continue;
            const fx1 = (r.left - containerRect.left - vp.x) / vp.zoom;
            const fy1 = (r.top - containerRect.top - vp.y) / vp.zoom;
            const fx2 = (r.right - containerRect.left - vp.x) / vp.zoom;
            const fy2 = (r.bottom - containerRect.top - vp.y) / vp.zoom;
            includeRect(fx1 - 8, fy1 - 8, fx2 + 8, fy2 + 8);
          }
        }
      }

      if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
        minX = 0;
        minY = 0;
        maxX = 800;
        maxY = 600;
      }

      const pad = Math.max(0, padding);
      const totalW = Math.max(200, Math.ceil(maxX - minX + pad * 2));
      const totalH = Math.max(200, Math.ceil(maxY - minY + pad * 2));

      setCanvasBox({ width: totalW, height: totalH });
      await reactFlow.setViewport(
        {
          x: -minX + pad,
          y: -minY + pad,
          zoom: 1,
        },
        { duration: 0 }
      );

      await new Promise<void>((resolve) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => setTimeout(resolve, 40))
        )
      );
      if (cancelled) return;

      const entries: RenderNodeLayoutEntry[] = latestBuilt.nodes.map((n, idx) => {
        const sz = latestBuilt.effectiveSizeByScreen[n.id] ?? {
          width: 248,
          height: 400,
        };
        return {
          index: idx + 1,
          id: n.id,
          name: n.data.screen.name,
          parentId: null,
          active: true,
          components: [n.data.screen.kind],
          x: Math.round((n.position.x - minX + pad) * 100) / 100,
          y: Math.round((n.position.y - minY + pad) * 100) / 100,
          width: Math.round(sz.width * 100) / 100,
          height: Math.round(sz.height * 100) / 100,
          clippedByCanvas: false,
        };
      });

      window.__uistudioRenderState = {
        ready: true,
        error: null,
        width: totalW,
        height: totalH,
        logicalWidth: totalW,
        logicalHeight: totalH,
        scaleFactor: 1,
        dynamicViewport: true,
        clip: null,
        nodes: entries,
      };
    }

    void stabilizeAndFrame();
    return () => {
      cancelled = true;
    };
  }, [storeReady, readyToFrame, visibleScreens.length, padding, reactFlow]);

  if (!storeReady) return null;

  return (
    <div
      ref={containerRef}
      data-uistudio-flow-render="1"
      className={flowViewMode === 'view' ? 'flow-view-mode' : 'flow-edit-mode'}
      style={{
        width: `${canvasBox.width}px`,
        height: `${canvasBox.height}px`,
        position: 'relative',
        overflow: 'hidden',
        background: isTransparent ? 'transparent' : bgColor,
      }}
    >
      <ReactFlow
        nodes={built.nodes}
        edges={built.edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        onlyRenderVisibleElements={false}
        minZoom={0.1}
        maxZoom={2}
        proOptions={{ hideAttribution: true }}
        style={{
          width: '100%',
          height: '100%',
          background: isTransparent ? 'transparent' : bgColor,
        }}
      >
        {!isTransparent && showGrid && (
          <Background color="#2a2d38" gap={22} size={1.2} />
        )}
      </ReactFlow>
    </div>
  );
};

export const FlowRenderView: React.FC<FlowRenderViewProps> = (props) => (
  <ReactFlowProvider>
    <FlowRenderCanvas {...props} />
  </ReactFlowProvider>
);
