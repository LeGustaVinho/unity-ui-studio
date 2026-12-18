import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  computeCanvasMetrics,
  ComputedRect,
  expandNodeTreeWithPrefabs,
  resolveTreeLayout,
} from '@unity-ui-studio/layout-engine';
import type {
  PrefabAsset,
  ScreenAlternative,
  ScreenDocument,
  UINode,
  UIStudioProject,
} from '@unity-ui-studio/schema';
import { bridgeApi } from '../../services/bridgeApi';
import { ensureAllFontsLoaded, useFontLoadVersion } from '../../utils/fontLoader';
import { measureBrowserText } from '../../utils/textMeasure';
import { rgbaToCss } from '../../utils/color';
import { NodeRenderer } from '../canvas/NodeRenderer';
import { CommentCanvasOverlay } from '../canvas/CommentCanvasOverlay';
import { getCommentsForScreenView } from '../../utils/comments';
import {
  hasPendingVisualAssetTasks,
  whenVisualAssetCacheIdle,
} from '../../utils/visualAssetCache';

export interface RenderNodeLayoutEntry {
  index: number;
  id: string;
  name: string;
  parentId: string | null;
  active: boolean;
  components: string[];
  x: number;
  y: number;
  width: number;
  height: number;
  clippedByCanvas: boolean;
}

export interface UIStudioRenderState {
  ready: boolean;
  error: string | null;
  width: number;
  height: number;
  logicalWidth: number;
  logicalHeight: number;
  scaleFactor: number;
  nodes: RenderNodeLayoutEntry[];
}

declare global {
  interface Window {
    __uistudioRenderState?: UIStudioRenderState;
  }
}

function parseDeviceOverride(
  raw: string | null,
  project: UIStudioProject
): { width: number; height: number; dpi?: number } {
  if (raw) {
    const dimMatch = /^(\d+)\s*[xX×]\s*(\d+)$/.exec(raw.trim());
    if (dimMatch) {
      return {
        width: Math.max(1, Number(dimMatch[1])),
        height: Math.max(1, Number(dimMatch[2])),
        dpi: 96,
      };
    }
    const preset = project.devicePresets.find(
      (p) =>
        p.id.toLowerCase() === raw.toLowerCase() ||
        p.name.toLowerCase() === raw.toLowerCase()
    );
    if (preset) {
      return { width: preset.width, height: preset.height, dpi: preset.dpi };
    }
  }
  const active =
    project.devicePresets.find((p) => p.id === project.activeDevicePresetId) ??
    project.devicePresets[0];
  return {
    width: active?.width ?? project.canvasConfig.referenceResolution.x,
    height: active?.height ?? project.canvasConfig.referenceResolution.y,
    dpi: active?.dpi,
  };
}

async function waitForAllVisualAssets(rootEl: HTMLElement | null): Promise<void> {
  if (typeof document !== 'undefined' && document.fonts) {
    try {
      await Promise.race([
        document.fonts.ready,
        new Promise((r) => setTimeout(r, 3000)),
      ]);
    } catch {
      // ignore font wait errors
    }
  }

  // Wait for Canvas2D tint/crop rasterizations AND flush React commits before querying DOM imgs
  for (let pass = 0; pass < 3; pass++) {
    await whenVisualAssetCacheIdle();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    if (!hasPendingVisualAssetTasks()) break;
  }

  if (!rootEl) return;

  const promises: Promise<void>[] = [];

  const imgs = Array.from(rootEl.querySelectorAll('img'));
  for (const img of imgs) {
    if (img.complete) continue;
    promises.push(
      new Promise<void>((resolve) => {
        const done = () => resolve();
        img.addEventListener('load', done, { once: true });
        img.addEventListener('error', done, { once: true });
        setTimeout(done, 4000);
      })
    );
  }

  // Preload hrefs referenced in SVG <image> elements and CSS border-image/background-image/mask-image URLs
  const svgImages = Array.from(rootEl.querySelectorAll('image'));
  const cssAssetEls = Array.from(rootEl.querySelectorAll('[data-visual-asset-url]'));
  const seenUrls = new Set<string>();
  const enqueueUrl = (href: string | null) => {
    if (!href || seenUrls.has(href)) return;
    seenUrls.add(href);
    promises.push(
      new Promise<void>((resolve) => {
        const loader = new Image();
        loader.onload = () => resolve();
        loader.onerror = () => resolve();
        loader.src = href;
        setTimeout(() => resolve(), 4000);
      })
    );
  };
  for (const el of svgImages) {
    enqueueUrl(
      el.getAttribute('href') ||
        el.getAttributeNS('http://www.w3.org/1999/xlink', 'href')
    );
  }
  for (const el of cssAssetEls) {
    enqueueUrl(el.getAttribute('data-visual-asset-url'));
  }

  if (promises.length > 0) {
    await Promise.all(promises);
  }

  await new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  );
}

const ANNOTATION_COLORS = [
  '#38bdf8',
  '#f472b6',
  '#34d399',
  '#fbbf24',
  '#a78bfa',
  '#fb7185',
];

export const RenderView: React.FC = () => {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const projectId = params.get('projectId') || '';
  const screenId = params.get('screenId') || '';
  const templateId = params.get('templateId') || '';
  const alternativeId = params.get('alternativeId') || null;
  const deviceParam = params.get('device');
  const backdropParam = params.get('backdrop');
  const bgParam = params.get('bg');
  const showComments = params.get('comments') === '1';
  const showAnnotate = params.get('annotate') === '1';

  const [project, setProject] = useState<UIStudioProject | null>(null);
  const [error, setError] = useState<string | null>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const fontLoadVersion = useFontLoadVersion();

  useEffect(() => {
    window.__uistudioRenderState = {
      ready: false,
      error: null,
      width: 0,
      height: 0,
      logicalWidth: 0,
      logicalHeight: 0,
      scaleFactor: 1,
      nodes: [],
    };
    document.documentElement.style.margin = '0';
    document.documentElement.style.padding = '0';
    document.documentElement.style.overflow = 'hidden';
    document.body.style.margin = '0';
    document.body.style.padding = '0';
    document.body.style.overflow = 'hidden';
    if (bgParam === 'transparent') {
      document.documentElement.style.background = 'transparent';
      document.body.style.background = 'transparent';
    }
  }, [bgParam]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!projectId) {
        setError('Missing required query parameter: projectId');
        return;
      }
      try {
        const loaded = await bridgeApi.loadProject(projectId);
        await ensureAllFontsLoaded(loaded.assets.fonts);
        if (!cancelled) {
          setProject(loaded);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const resolved = useMemo(() => {
    if (!project) return null;

    const device = parseDeviceOverride(deviceParam, project);
    const metrics = computeCanvasMetrics(
      project.canvasConfig,
      { x: device.width, y: device.height },
      device.dpi
    );

    if (templateId) {
      const prefab: PrefabAsset | undefined = project.prefabs[templateId];
      if (!prefab) {
        return { ok: false as const, error: `Template not found: ${templateId}` };
      }
      const expanded = expandNodeTreeWithPrefabs(
        prefab.rootNodeId,
        prefab.nodes,
        project.prefabs
      );
      const layout = resolveTreeLayout(
        prefab.rootNodeId,
        expanded.nodes,
        { x: metrics.canvasWidth, y: metrics.canvasHeight },
        {
          sprites: project.assets.sprites,
          fonts: project.assets.fonts,
          tmpStyles: project.assets.tmpStyles,
          referencePixelsPerUnit: metrics.referencePixelsPerUnit,
          measureText: measureBrowserText,
        }
      );
      return {
        ok: true as const,
        kind: 'template' as const,
        metrics,
        device,
        rootNodeId: prefab.rootNodeId,
        expanded,
        layout,
        screen: null as ScreenDocument | null,
        alternative: null as ScreenAlternative | null,
        backdrop: null,
        popupOptions: undefined,
      };
    }

    const screen: ScreenDocument | undefined = project.screens[screenId];
    if (!screen) {
      return { ok: false as const, error: `Screen not found: ${screenId}` };
    }

    const alt =
      alternativeId && screen.alternatives?.[alternativeId]
        ? screen.alternatives[alternativeId]
        : null;
    const rootNodeId = alt ? alt.rootNodeId : screen.rootNodeId;
    const sourceNodes = alt ? alt.nodes : screen.nodes;
    const popupOptions = alt?.popupOptions ?? screen.popupOptions;

    const expanded = expandNodeTreeWithPrefabs(
      rootNodeId,
      sourceNodes,
      project.prefabs
    );
    const layout = resolveTreeLayout(
      rootNodeId,
      expanded.nodes,
      { x: metrics.canvasWidth, y: metrics.canvasHeight },
      {
        sprites: project.assets.sprites,
        fonts: project.assets.fonts,
        tmpStyles: project.assets.tmpStyles,
        referencePixelsPerUnit: metrics.referencePixelsPerUnit,
        measureText: measureBrowserText,
      }
    );

    let backdrop: {
      rootNodeId: string;
      nodes: Record<string, UINode>;
      layout: Record<string, ComputedRect>;
    } | null = null;

    const includeBackdrop =
      screen.kind === 'popup' && backdropParam !== '0';
    if (includeBackdrop && popupOptions?.previewBackdropScreenId) {
      const bgScreen = project.screens[popupOptions.previewBackdropScreenId];
      if (bgScreen) {
        const bgExpanded = expandNodeTreeWithPrefabs(
          bgScreen.rootNodeId,
          bgScreen.nodes,
          project.prefabs
        );
        const bgLayout = resolveTreeLayout(
          bgScreen.rootNodeId,
          bgExpanded.nodes,
          { x: metrics.canvasWidth, y: metrics.canvasHeight },
          {
            sprites: project.assets.sprites,
            fonts: project.assets.fonts,
            tmpStyles: project.assets.tmpStyles,
            referencePixelsPerUnit: metrics.referencePixelsPerUnit,
            measureText: measureBrowserText,
          }
        );
        backdrop = {
          rootNodeId: bgScreen.rootNodeId,
          nodes: bgExpanded.nodes,
          layout: bgLayout,
        };
      }
    }

    return {
      ok: true as const,
      kind: screen.kind,
      metrics,
      device,
      rootNodeId,
      expanded,
      layout,
      screen,
      alternative: alt,
      backdrop,
      popupOptions,
    };
  }, [
    project,
    screenId,
    templateId,
    alternativeId,
    deviceParam,
    backdropParam,
    fontLoadVersion,
  ]);

  const layoutEntries = useMemo<RenderNodeLayoutEntry[]>(() => {
    if (!resolved || !resolved.ok) return [];
    const { rootNodeId, expanded, layout, metrics } = resolved;
    const entries: RenderNodeLayoutEntry[] = [];
    const walk = (nodeId: string) => {
      const node = expanded.nodes[nodeId];
      const rect = layout[nodeId];
      if (!node || !rect) return;
      const x = rect.canvasBounds.minX;
      const y = metrics.canvasHeight - rect.canvasBounds.maxY;
      const width = rect.canvasBounds.width;
      const height = rect.canvasBounds.height;
      const clippedByCanvas =
        x < -0.5 ||
        y < -0.5 ||
        x + width > metrics.canvasWidth + 0.5 ||
        y + height > metrics.canvasHeight + 0.5;
      entries.push({
        index: entries.length + 1,
        id: node.id,
        name: node.name,
        parentId: node.parentId,
        active: node.active && rect.activeInHierarchy,
        components: node.components.filter((c) => c.enabled).map((c) => c.type),
        x: Math.round(x * 100) / 100,
        y: Math.round(y * 100) / 100,
        width: Math.round(width * 100) / 100,
        height: Math.round(height * 100) / 100,
        clippedByCanvas,
      });
      for (const cid of node.childrenIds) {
        walk(cid);
      }
    };
    walk(rootNodeId);
    return entries;
  }, [resolved]);

  useEffect(() => {
    if (error) {
      window.__uistudioRenderState = {
        ready: true,
        error,
        width: 0,
        height: 0,
        logicalWidth: 0,
        logicalHeight: 0,
        scaleFactor: 1,
        nodes: [],
      };
      return;
    }
    if (!resolved) return;
    if (!resolved.ok) {
      window.__uistudioRenderState = {
        ready: true,
        error: resolved.error,
        width: 0,
        height: 0,
        logicalWidth: 0,
        logicalHeight: 0,
        scaleFactor: 1,
        nodes: [],
      };
      return;
    }

    let cancelled = false;
    void waitForAllVisualAssets(frameRef.current).then(() => {
      if (cancelled) return;
      window.__uistudioRenderState = {
        ready: true,
        error: null,
        width: resolved.device.width,
        height: resolved.device.height,
        logicalWidth: resolved.metrics.canvasWidth,
        logicalHeight: resolved.metrics.canvasHeight,
        scaleFactor: resolved.metrics.scaleFactor,
        nodes: layoutEntries,
      };
    });
    return () => {
      cancelled = true;
    };
  }, [error, resolved, layoutEntries]);

  if (error || (resolved && !resolved.ok)) {
    return (
      <div
        style={{
          padding: 16,
          color: '#f87171',
          fontFamily: 'monospace',
          background: '#111827',
        }}
      >
        {error ?? (resolved && !resolved.ok ? resolved.error : '')}
      </div>
    );
  }

  if (!project || !resolved || !resolved.ok) {
    return null;
  }

  const { metrics, device, rootNodeId, expanded, layout, screen, backdrop, popupOptions } =
    resolved;

  const isTransparent =
    bgParam === 'transparent' ||
    (resolved.kind === 'popup' && backdropParam === '0' && !bgParam) ||
    (resolved.kind === 'template' && !bgParam);

  const frameBg = isTransparent
    ? 'transparent'
    : bgParam || '#0f1219';

  const visibleComments =
    showComments && screen
      ? getCommentsForScreenView(screen, alternativeId).filter(
          (c) => !c.resolved
        )
      : [];

  return (
    <div
      style={{
        width: `${device.width}px`,
        height: `${device.height}px`,
        position: 'relative',
        overflow: 'hidden',
        background: frameBg,
      }}
    >
      <div
        ref={frameRef}
        data-uistudio-render-frame="1"
        style={{
          width: `${metrics.canvasWidth}px`,
          height: `${metrics.canvasHeight}px`,
          position: 'relative',
          overflow: 'hidden',
          transformOrigin: '0 0',
          transform:
            Math.abs(metrics.scaleFactor - 1) > 0.0001
              ? `scale(${metrics.scaleFactor})`
              : undefined,
        }}
      >
        {backdrop && (
          <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
            <NodeRenderer
              nodeId={backdrop.rootNodeId}
              nodes={backdrop.nodes}
              layout={backdrop.layout}
              sprites={project.assets.sprites}
              fonts={project.assets.fonts}
              tmpStyles={project.assets.tmpStyles}
              referencePixelsPerUnit={metrics.referencePixelsPerUnit}
            />
          </div>
        )}

        {resolved.kind === 'popup' &&
          backdropParam !== '0' &&
          popupOptions?.backdropColor && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                backgroundColor: rgbaToCss(popupOptions.backdropColor),
                pointerEvents: 'none',
              }}
            />
          )}

        <NodeRenderer
          nodeId={rootNodeId}
          nodes={expanded.nodes}
          layout={layout}
          sprites={project.assets.sprites}
          fonts={project.assets.fonts}
          tmpStyles={project.assets.tmpStyles}
          referencePixelsPerUnit={metrics.referencePixelsPerUnit}
        />

        {showComments && screen && visibleComments.length > 0 && (
          <CommentCanvasOverlay
            screen={screen}
            comments={visibleComments}
            nodes={expanded.nodes}
            layout={layout}
            rootNodeId={rootNodeId}
            canvasWidth={metrics.canvasWidth}
            canvasHeight={metrics.canvasHeight}
            zoom={1}
            activeToolIsComment={false}
            activeCommentId={null}
            hoveredCommentId={null}
            hoverTargetNodeId={null}
            draftPin={null}
            canvasFrameRef={frameRef}
            onSelectComment={() => undefined}
            onHoverComment={() => undefined}
            onMoveComment={() => undefined}
          />
        )}

        {showAnnotate && (
          <div
            data-uistudio-annotations="1"
            style={{
              position: 'absolute',
              inset: 0,
              pointerEvents: 'none',
            }}
          >
            {layoutEntries
              .filter((e) => e.active && e.parentId !== null && e.width > 0 && e.height > 0)
              .map((entry) => {
                const color =
                  ANNOTATION_COLORS[(entry.index - 1) % ANNOTATION_COLORS.length];
                return (
                  <div
                    key={entry.id}
                    style={{
                      position: 'absolute',
                      left: `${entry.x}px`,
                      top: `${entry.y}px`,
                      width: `${entry.width}px`,
                      height: `${entry.height}px`,
                      border: `2px dashed ${color}`,
                      boxSizing: 'border-box',
                    }}
                  >
                    <span
                      style={{
                        position: 'absolute',
                        left: 0,
                        top: 0,
                        background: color,
                        color: '#090d16',
                        fontFamily: 'monospace',
                        fontSize: '14px',
                        fontWeight: 700,
                        lineHeight: 1.2,
                        padding: '1px 5px',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      #{entry.index} {entry.name}
                    </span>
                  </div>
                );
              })}
          </div>
        )}
      </div>
    </div>
  );
};
