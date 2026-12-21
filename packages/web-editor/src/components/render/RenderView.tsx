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
import {
  buildNodeRenderScope,
  type NodeRenderScope,
} from '../../utils/renderScope';
import { FlowRenderView } from './FlowRenderView';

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
  dynamicViewport?: boolean;
  clip?: {
    x: number;
    y: number;
    width: number;
    height: number;
  } | null;
  nodes: RenderNodeLayoutEntry[];
}

declare global {
  interface Window {
    __uistudioRenderState?: UIStudioRenderState;
  }
}

interface EphemeralSessionData {
  project?: UIStudioProject;
  nodeIds?: string[];
  screenIds?: string[];
  previewAltByScreen?: Record<string, string | null>;
  editorHiddenNodeIds?: string[];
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
  const cssAssetEls = Array.from(
    rootEl.querySelectorAll('[data-visual-asset-url]')
  );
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

function computeCroppedDomClip(
  rootEl: HTMLElement,
  opts: {
    targetKind: 'screen' | 'popup' | 'nodes' | 'template';
    rootNodeId: string;
    targetNodeIds: string[];
    nodes: Record<string, UINode>;
    padding: number;
    frameOffset: number;
    maxWidth: number;
    maxHeight: number;
  }
): { x: number; y: number; width: number; height: number } | null {
  const frameRect = rootEl.getBoundingClientRect();
  if (frameRect.width <= 0 || frameRect.height <= 0) return null;

  const targetRootSet = new Set(opts.targetNodeIds);
  const paintedEls = Array.from(
    rootEl.querySelectorAll<HTMLElement>('[data-node-id][data-render-painted="1"]')
  );

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const isGraphicNode = (node: UINode | undefined): boolean => {
    if (!node) return false;
    return node.components.some(
      (c) =>
        c.enabled &&
        (c.type === 'Image' || c.type === 'RawImage' || c.type === 'TMP_Text')
    );
  };

  for (const el of paintedEls) {
    const nid = el.getAttribute('data-node-id');
    if (!nid) continue;
    const node = opts.nodes[nid];
    if (!node || !node.active) continue;

    // For screen/popup crop, skip the empty full-screen Canvas root unless it has its own graphic
    if (
      (opts.targetKind === 'screen' || opts.targetKind === 'popup') &&
      nid === opts.rootNodeId &&
      !isGraphicNode(node)
    ) {
      continue;
    }

    // Include graphic nodes AND explicitly targeted container roots (for UI group / template crop)
    const includeThis =
      isGraphicNode(node) ||
      (opts.targetKind === 'nodes' && targetRootSet.has(nid)) ||
      (opts.targetKind === 'template' && nid === opts.rootNodeId);
    if (!includeThis) continue;

    const r = el.getBoundingClientRect();
    if (r.width <= 0.5 || r.height <= 0.5) continue;

    // Respect clipping from ancestor overflow:hidden containers (Mask / RectMask2D / SoftMask)
    let left = r.left;
    let top = r.top;
    let right = r.right;
    let bottom = r.bottom;
    let ancestor = el.parentElement;
    while (ancestor && ancestor !== rootEl) {
      const ov = window.getComputedStyle(ancestor).overflow;
      if (ov === 'hidden' || ov === 'clip') {
        const ar = ancestor.getBoundingClientRect();
        left = Math.max(left, ar.left);
        top = Math.max(top, ar.top);
        right = Math.min(right, ar.right);
        bottom = Math.min(bottom, ar.bottom);
      }
      ancestor = ancestor.parentElement;
    }

    if (right - left <= 0.5 || bottom - top <= 0.5) continue;

    // Coordinates relative to outer viewport (where frameRef is inset by opts.frameOffset)
    const rx1 = opts.frameOffset + (left - frameRect.left);
    const ry1 = opts.frameOffset + (top - frameRect.top);
    const rx2 = opts.frameOffset + (right - frameRect.left);
    const ry2 = opts.frameOffset + (bottom - frameRect.top);

    if (rx1 < minX) minX = rx1;
    if (ry1 < minY) minY = ry1;
    if (rx2 > maxX) maxX = rx2;
    if (ry2 > maxY) maxY = ry2;
  }

  if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) {
    return null;
  }

  const pad = Math.max(0, opts.padding);
  const x = Math.max(0, Math.floor(minX - pad));
  const y = Math.max(0, Math.floor(minY - pad));
  const x2 = Math.min(opts.maxWidth, Math.ceil(maxX + pad));
  const y2 = Math.min(opts.maxHeight, Math.ceil(maxY + pad));
  const width = Math.max(1, x2 - x);
  const height = Math.max(1, y2 - y);
  return { x, y, width, height };
}

export const RenderView: React.FC = () => {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const targetParam = (params.get('target') || '').toLowerCase();
  const projectId = params.get('projectId') || '';
  const sessionId = params.get('sessionId') || '';
  const screenId = params.get('screenId') || '';
  const templateId = params.get('templateId') || '';
  const alternativeId = params.get('alternativeId') || null;
  const featureId = params.get('featureId') || null;
  const flowModeParam = params.get('flowMode') === 'edit' ? 'edit' : 'view';
  const gridParam = params.get('grid');
  const deviceParam = params.get('device');
  const backdropParam = params.get('backdrop');
  const bgParam = params.get('bg');
  const cropParam = params.get('crop');
  const rawPaddingParam = params.get('padding');
  const paddingParam =
    rawPaddingParam !== null && rawPaddingParam.trim() !== ''
      ? Number(rawPaddingParam)
      : NaN;
  const showComments = params.get('comments') === '1';
  const showAnnotate = params.get('annotate') === '1';
  const queryNodeIds = useMemo(() => {
    const raw = params.get('nodeIds');
    if (!raw) return [];
    return raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }, [params]);
  const queryScreenIds = useMemo(() => {
    const raw = params.get('screenIds');
    if (!raw) return null;
    const list = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return list.length > 0 ? list : null;
  }, [params]);

  const effectiveTarget: 'screen' | 'nodes' | 'template' | 'flow' =
    targetParam === 'flow'
      ? 'flow'
      : targetParam === 'nodes'
        ? 'nodes'
        : targetParam === 'template' || (templateId && queryNodeIds.length === 0)
          ? 'template'
          : 'screen';

  const [project, setProject] = useState<UIStudioProject | null>(null);
  const [sessionData, setSessionData] = useState<EphemeralSessionData | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const fontLoadVersion = useFontLoadVersion();

  const resolvedNodeIds = useMemo(() => {
    if (sessionData?.nodeIds && sessionData.nodeIds.length > 0) {
      return sessionData.nodeIds;
    }
    return queryNodeIds;
  }, [sessionData?.nodeIds, queryNodeIds]);

  const resolvedScreenIds = useMemo(() => {
    if (sessionData?.screenIds && sessionData.screenIds.length > 0) {
      return sessionData.screenIds;
    }
    return queryScreenIds;
  }, [sessionData?.screenIds, queryScreenIds]);

  const editorHiddenSet = useMemo(() => {
    const list = sessionData?.editorHiddenNodeIds;
    if (!list || list.length === 0) return undefined;
    return new Set(list);
  }, [sessionData?.editorHiddenNodeIds]);

  const isTransparentEarly =
    bgParam === 'transparent' ||
    (effectiveTarget === 'template' && !bgParam) ||
    (effectiveTarget === 'nodes' && !bgParam) ||
    (effectiveTarget === 'flow' && !bgParam);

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

    const rootDom = document.getElementById('root');
    if (isTransparentEarly) {
      document.documentElement.classList.add('uistudio-render-transparent');
      document.documentElement.style.background = 'transparent';
      document.body.style.background = 'transparent';
      if (rootDom) rootDom.style.background = 'transparent';
    } else {
      document.documentElement.classList.remove('uistudio-render-transparent');
    }
  }, [isTransparentEarly]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        let ephemeral: EphemeralSessionData | null = null;
        if (sessionId) {
          const res = await fetch(
            `/api/render-sessions/${encodeURIComponent(sessionId)}`
          );
          if (!res.ok) {
            throw new Error(`Render session not found (${res.status})`);
          }
          ephemeral = (await res.json()) as EphemeralSessionData;
          if (!cancelled) setSessionData(ephemeral);
        }

        let loaded: UIStudioProject | null = ephemeral?.project ?? null;
        if (!loaded) {
          if (!projectId) {
            throw new Error('Missing required query parameter: projectId');
          }
          loaded = await bridgeApi.loadProject(projectId);
        }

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
  }, [projectId, sessionId]);

  const resolved = useMemo(() => {
    if (!project || effectiveTarget === 'flow') return null;

    const device = parseDeviceOverride(deviceParam, project);
    const metrics = computeCanvasMetrics(
      project.canvasConfig,
      { x: device.width, y: device.height },
      device.dpi
    );

    if (templateId) {
      const prefab: PrefabAsset | undefined = project.prefabs[templateId];
      if (!prefab) {
        return {
          ok: false as const,
          error: `Template not found: ${templateId}`,
        };
      }
      const expanded = expandNodeTreeWithPrefabs(
        prefab.rootNodeId,
        prefab.nodes,
        project.prefabs
      );
      // Center non-stretch standalone templates so corner-anchored prefabs never clip off-canvas
      const rawRoot = expanded.nodes[prefab.rootNodeId];
      if (rawRoot) {
        const isStretchX =
          Math.abs(rawRoot.rectTransform.anchorMax.x - rawRoot.rectTransform.anchorMin.x) > 0.01;
        const isStretchY =
          Math.abs(rawRoot.rectTransform.anchorMax.y - rawRoot.rectTransform.anchorMin.y) > 0.01;
        if (!isStretchX || !isStretchY) {
          expanded.nodes = {
            ...expanded.nodes,
            [prefab.rootNodeId]: {
              ...rawRoot,
              rectTransform: {
                ...rawRoot.rectTransform,
                anchorMin: {
                  x: isStretchX ? rawRoot.rectTransform.anchorMin.x : 0.5,
                  y: isStretchY ? rawRoot.rectTransform.anchorMin.y : 0.5,
                },
                anchorMax: {
                  x: isStretchX ? rawRoot.rectTransform.anchorMax.x : 0.5,
                  y: isStretchY ? rawRoot.rectTransform.anchorMax.y : 0.5,
                },
                anchoredPosition: {
                  x: isStretchX ? rawRoot.rectTransform.anchoredPosition.x : 0,
                  y: isStretchY ? rawRoot.rectTransform.anchoredPosition.y : 0,
                },
              },
            },
          };
        }
      }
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

      let renderScope: NodeRenderScope | undefined;
      if (effectiveTarget === 'nodes' && resolvedNodeIds.length > 0) {
        renderScope =
          buildNodeRenderScope(
            resolvedNodeIds,
            expanded.nodes,
            prefab.rootNodeId
          ) ?? undefined;
        if (!renderScope) {
          return {
            ok: false as const,
            error: `None of the requested nodes were found in template: ${resolvedNodeIds.join(', ')}`,
          };
        }
      }

      return {
        ok: true as const,
        kind: (effectiveTarget === 'nodes' ? 'nodes' : 'template') as
          | 'nodes'
          | 'template',
        metrics,
        device,
        rootNodeId: prefab.rootNodeId,
        expanded,
        layout,
        renderScope,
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

    let renderScope: NodeRenderScope | undefined;
    if (effectiveTarget === 'nodes') {
      if (resolvedNodeIds.length === 0) {
        return {
          ok: false as const,
          error: 'No nodeIds provided for target=nodes.',
        };
      }
      renderScope =
        buildNodeRenderScope(resolvedNodeIds, expanded.nodes, rootNodeId) ??
        undefined;
      if (!renderScope) {
        return {
          ok: false as const,
          error: `None of the requested nodes were found in screen: ${resolvedNodeIds.join(', ')}`,
        };
      }
    }

    let backdrop: {
      rootNodeId: string;
      nodes: Record<string, UINode>;
      layout: Record<string, ComputedRect>;
    } | null = null;

    const includeBackdrop =
      effectiveTarget !== 'nodes' &&
      screen.kind === 'popup' &&
      backdropParam !== '0';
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
      kind: (effectiveTarget === 'nodes' ? 'nodes' : screen.kind) as
        | 'screen'
        | 'popup'
        | 'nodes',
      metrics,
      device,
      rootNodeId,
      expanded,
      layout,
      renderScope,
      screen,
      alternative: alt,
      backdrop,
      popupOptions,
    };
  }, [
    project,
    effectiveTarget,
    screenId,
    templateId,
    alternativeId,
    deviceParam,
    backdropParam,
    resolvedNodeIds,
    fontLoadVersion,
  ]);

  const isTransparent =
    bgParam === 'transparent' ||
    (resolved?.ok &&
      resolved.kind === 'popup' &&
      backdropParam === '0' &&
      !bgParam) ||
    (resolved?.ok &&
      (resolved.kind === 'template' || resolved.kind === 'nodes') &&
      !bgParam) ||
    (effectiveTarget === 'flow' && !bgParam);

  useEffect(() => {
    const rootDom = document.getElementById('root');
    if (isTransparent) {
      document.documentElement.classList.add('uistudio-render-transparent');
      document.documentElement.style.background = 'transparent';
      document.body.style.background = 'transparent';
      if (rootDom) rootDom.style.background = 'transparent';
    } else {
      document.documentElement.classList.remove('uistudio-render-transparent');
    }
  }, [isTransparent]);

  const layoutEntries = useMemo<RenderNodeLayoutEntry[]>(() => {
    if (!resolved || !resolved.ok) return [];
    const { rootNodeId, expanded, layout, metrics, renderScope } = resolved;
    const entries: RenderNodeLayoutEntry[] = [];
    const walk = (nodeId: string) => {
      if (renderScope && !renderScope.traverseIds.has(nodeId)) return;
      const node = expanded.nodes[nodeId];
      const rect = layout[nodeId];
      if (!node || !rect) return;
      const includeEntry = !renderScope || renderScope.paintIds.has(nodeId);
      if (includeEntry) {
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
          components: node.components
            .filter((c) => c.enabled)
            .map((c) => c.type),
          x: Math.round(x * 100) / 100,
          y: Math.round(y * 100) / 100,
          width: Math.round(width * 100) / 100,
          height: Math.round(height * 100) / 100,
          clippedByCanvas,
        });
      }
      for (const cid of node.childrenIds) {
        walk(cid);
      }
    };
    walk(rootNodeId);
    return entries;
  }, [resolved]);

  const shouldCrop =
    cropParam === '1' ||
    (cropParam !== '0' && effectiveTarget === 'nodes');
  const effectivePadding =
    Number.isFinite(paddingParam) && paddingParam >= 0 ? paddingParam : 0;
  // When cropping with padding, inset the render frame by effectivePadding so elements
  // flush against any screen edge (x=0, y=0, right, bottom) still receive symmetric padding.
  const frameInset = shouldCrop && effectivePadding > 0 ? effectivePadding : 0;

  useEffect(() => {
    if (effectiveTarget === 'flow') return;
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

      const outerW = resolved.device.width + frameInset * 2;
      const outerH = resolved.device.height + frameInset * 2;
      let clip: { x: number; y: number; width: number; height: number } | null =
        null;
      if (shouldCrop && frameRef.current) {
        clip = computeCroppedDomClip(frameRef.current, {
          targetKind: resolved.kind,
          rootNodeId: resolved.rootNodeId,
          targetNodeIds: resolvedNodeIds,
          nodes: resolved.expanded.nodes,
          padding: effectivePadding,
          frameOffset: frameInset,
          maxWidth: outerW,
          maxHeight: outerH,
        });
      }

      window.__uistudioRenderState = {
        ready: true,
        error: null,
        width: outerW,
        height: outerH,
        logicalWidth: resolved.metrics.canvasWidth,
        logicalHeight: resolved.metrics.canvasHeight,
        scaleFactor: resolved.metrics.scaleFactor,
        dynamicViewport: frameInset > 0,
        clip,
        nodes: layoutEntries,
      };
    });
    return () => {
      cancelled = true;
    };
  }, [
    effectiveTarget,
    error,
    resolved,
    layoutEntries,
    shouldCrop,
    effectivePadding,
    frameInset,
    resolvedNodeIds,
  ]);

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

  if (!project) {
    return null;
  }

  if (effectiveTarget === 'flow') {
    const flowPadding =
      Number.isFinite(paddingParam) && paddingParam >= 0 ? paddingParam : 48;
    return (
      <FlowRenderView
        project={project}
        featureId={featureId}
        screenIds={resolvedScreenIds}
        flowViewMode={flowModeParam}
        previewAltByScreen={sessionData?.previewAltByScreen ?? {}}
        isTransparent={Boolean(isTransparent)}
        bgColor={bgParam && bgParam !== 'transparent' ? bgParam : '#121316'}
        showGrid={gridParam === '1'}
        padding={flowPadding}
      />
    );
  }

  if (!resolved || !resolved.ok) {
    return null;
  }

  const {
    metrics,
    device,
    rootNodeId,
    expanded,
    layout,
    renderScope,
    screen,
    backdrop,
    popupOptions,
  } = resolved;

  const frameBg = isTransparent ? 'transparent' : bgParam || '#0f1219';

  const visibleComments =
    showComments && screen
      ? getCommentsForScreenView(screen, alternativeId).filter(
          (c) => !c.resolved
        )
      : [];

  return (
    <div
      style={{
        width: `${device.width + frameInset * 2}px`,
        height: `${device.height + frameInset * 2}px`,
        position: 'relative',
        overflow: 'hidden',
        background: frameBg,
      }}
    >
      <div
        ref={frameRef}
        data-uistudio-render-frame="1"
        style={{
          position: 'absolute',
          left: `${frameInset}px`,
          top: `${frameInset}px`,
          width: `${metrics.canvasWidth}px`,
          height: `${metrics.canvasHeight}px`,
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
          editorHiddenNodeIds={editorHiddenSet}
          renderScope={renderScope}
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
              .filter(
                (e) =>
                  e.active && e.parentId !== null && e.width > 0 && e.height > 0
              )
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
