import {
  FontAsset,
  PrefabAsset,
  SpriteAsset,
  TmpTextStyleDefinition,
  UINode,
} from '@unity-ui-studio/schema';
import {
  ComputedRect,
  ExpandedTreeResult,
  expandNodeTreeWithPrefabs,
  resolveTreeLayout,
} from '@unity-ui-studio/layout-engine';
import { measureBrowserText } from './textMeasure';

interface ExpandedCacheEntry {
  rootId: string;
  sourceNodes: Record<string, UINode>;
  prefabs: Record<string, PrefabAsset>;
  result: ExpandedTreeResult;
}

interface LayoutCacheEntry {
  rootId: string;
  expandedNodes: Record<string, UINode>;
  canvasWidth: number;
  canvasHeight: number;
  referencePixelsPerUnit: number;
  sprites: Record<string, SpriteAsset>;
  fonts: Record<string, FontAsset>;
  tmpStyles?: Record<string, TmpTextStyleDefinition>;
  result: Record<string, ComputedRect>;
}

const MAX_ENTRIES = 6;
const expandedCache: ExpandedCacheEntry[] = [];
const layoutCache: LayoutCacheEntry[] = [];

export function clearLayoutCache(): void {
  layoutCache.length = 0;
}

/**
 * Shared reference-keyed cache for expandNodeTreeWithPrefabs so ViewportStage,
 * RightInspector, and LeftSidebar never duplicate O(N) prefab expansion on the same screen.
 */
export function getCachedExpandedTree(
  rootId: string,
  sourceNodes: Record<string, UINode>,
  prefabs: Record<string, PrefabAsset>
): ExpandedTreeResult {
  for (let i = 0; i < expandedCache.length; i++) {
    const e = expandedCache[i];
    if (
      e.rootId === rootId &&
      e.sourceNodes === sourceNodes &&
      e.prefabs === prefabs
    ) {
      return e.result;
    }
  }
  const result = expandNodeTreeWithPrefabs(rootId, sourceNodes, prefabs);
  expandedCache.unshift({ rootId, sourceNodes, prefabs, result });
  if (expandedCache.length > MAX_ENTRIES) expandedCache.pop();
  return result;
}

/**
 * Shared reference-keyed cache for resolveTreeLayout so ViewportStage, RightInspector,
 * and Popup backdrops never run redundant 4-pass Unity layout solves on the same tree.
 */
export function getCachedResolvedLayout(
  rootId: string,
  expandedNodes: Record<string, UINode>,
  canvasWidth: number,
  canvasHeight: number,
  referencePixelsPerUnit: number,
  sprites: Record<string, SpriteAsset>,
  fonts: Record<string, FontAsset>,
  tmpStyles?: Record<string, TmpTextStyleDefinition>
): Record<string, ComputedRect> {
  for (let i = 0; i < layoutCache.length; i++) {
    const e = layoutCache[i];
    if (
      e.rootId === rootId &&
      e.expandedNodes === expandedNodes &&
      e.canvasWidth === canvasWidth &&
      e.canvasHeight === canvasHeight &&
      e.referencePixelsPerUnit === referencePixelsPerUnit &&
      e.sprites === sprites &&
      e.fonts === fonts &&
      e.tmpStyles === tmpStyles
    ) {
      return e.result;
    }
  }
  const result = resolveTreeLayout(
    rootId,
    expandedNodes,
    { x: canvasWidth, y: canvasHeight },
    {
      sprites,
      fonts,
      tmpStyles,
      referencePixelsPerUnit,
      measureText: measureBrowserText,
    }
  );
  layoutCache.unshift({
    rootId,
    expandedNodes,
    canvasWidth,
    canvasHeight,
    referencePixelsPerUnit,
    sprites,
    fonts,
    tmpStyles,
    result,
  });
  if (layoutCache.length > MAX_ENTRIES) layoutCache.pop();
  return result;
}
