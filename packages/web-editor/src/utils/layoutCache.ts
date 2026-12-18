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
  prefabs: Record<string, PrefabAsset>;
  result: ExpandedTreeResult;
}

interface LayoutCacheEntry {
  rootId: string;
  canvasWidth: number;
  canvasHeight: number;
  referencePixelsPerUnit: number;
  sprites: Record<string, SpriteAsset>;
  fonts: Record<string, FontAsset>;
  tmpStyles?: Record<string, TmpTextStyleDefinition>;
  epoch: number;
  result: Record<string, ComputedRect>;
}

const MAX_VARIANTS_PER_TREE = 4;
let expandedCache = new WeakMap<Record<string, UINode>, ExpandedCacheEntry[]>();
let layoutCache = new WeakMap<Record<string, UINode>, LayoutCacheEntry[]>();
let layoutCacheEpoch = 0;

/**
 * Tracks the last solved layout per rootId so consecutive solves (e.g. moving 1 node)
 * can structurally share identical ComputedRect references for untouched nodes,
 * enabling React.memo(NodeRenderer) to skip 99% of unchanged siblings/ancestors.
 */
const lastLayoutByRootId = new Map<string, Record<string, ComputedRect>>();
const MAX_LAST_LAYOUT_ROOTS = 256;

export function clearLayoutCache(): void {
  layoutCacheEpoch++;
  layoutCache = new WeakMap<Record<string, UINode>, LayoutCacheEntry[]>();
  lastLayoutByRootId.clear();
  subtreeSnapshotByRoot.clear();
}

export function sameComputedRect(
  a: ComputedRect | undefined,
  b: ComputedRect | undefined
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (
    a.width !== b.width ||
    a.height !== b.height ||
    a.left !== b.left ||
    a.bottom !== b.bottom ||
    a.parentWidth !== b.parentWidth ||
    a.parentHeight !== b.parentHeight ||
    a.pivotInParent.x !== b.pivotInParent.x ||
    a.pivotInParent.y !== b.pivotInParent.y ||
    a.canvasPivot.x !== b.canvasPivot.x ||
    a.canvasPivot.y !== b.canvasPivot.y ||
    a.cssInParent.left !== b.cssInParent.left ||
    a.cssInParent.top !== b.cssInParent.top ||
    a.effectiveAlpha !== b.effectiveAlpha ||
    a.activeInHierarchy !== b.activeInHierarchy ||
    a.isStretchedX !== b.isStretchedX ||
    a.isStretchedY !== b.isStretchedY ||
    a.anchorLeft !== b.anchorLeft ||
    a.anchorRight !== b.anchorRight ||
    a.anchorBottom !== b.anchorBottom ||
    a.anchorTop !== b.anchorTop ||
    a.canvasBounds.minX !== b.canvasBounds.minX ||
    a.canvasBounds.minY !== b.canvasBounds.minY ||
    a.canvasBounds.maxX !== b.canvasBounds.maxX ||
    a.canvasBounds.maxY !== b.canvasBounds.maxY ||
    a.localToCanvas.a !== b.localToCanvas.a ||
    a.localToCanvas.b !== b.localToCanvas.b ||
    a.localToCanvas.c !== b.localToCanvas.c ||
    a.localToCanvas.d !== b.localToCanvas.d ||
    a.localToCanvas.tx !== b.localToCanvas.tx ||
    a.localToCanvas.ty !== b.localToCanvas.ty
  ) {
    return false;
  }
  const da = a.drivenBy;
  const db = b.drivenBy;
  if (da === db) return true;
  if (!da || !db) return false;
  return (
    da.sourceNodeId === db.sourceNodeId &&
    da.componentType === db.componentType &&
    da.posX === db.posX &&
    da.posY === db.posY &&
    da.width === db.width &&
    da.height === db.height &&
    da.anchors === db.anchors
  );
}

/**
 * Shared WeakMap-keyed cache for expandNodeTreeWithPrefabs with unbounded capacity
 * across all live screens/popups in a project (auto-GC'd when Immer drops old drafts).
 */
export function getCachedExpandedTree(
  rootId: string,
  sourceNodes: Record<string, UINode>,
  prefabs: Record<string, PrefabAsset>
): ExpandedTreeResult {
  let bucket = expandedCache.get(sourceNodes);
  if (bucket) {
    for (let i = 0; i < bucket.length; i++) {
      const e = bucket[i];
      if (e.rootId === rootId && e.prefabs === prefabs) {
        return e.result;
      }
    }
  } else {
    bucket = [];
    expandedCache.set(sourceNodes, bucket);
  }
  const result = expandNodeTreeWithPrefabs(rootId, sourceNodes, prefabs);
  bucket.unshift({ rootId, prefabs, result });
  if (bucket.length > MAX_VARIANTS_PER_TREE) bucket.pop();
  return result;
}

/**
 * Shared WeakMap-keyed cache for resolveTreeLayout across all live screens/popups,
 * with structural sharing of unchanged ComputedRect entries across consecutive solves.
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
  let bucket = layoutCache.get(expandedNodes);
  if (bucket) {
    for (let i = 0; i < bucket.length; i++) {
      const e = bucket[i];
      if (
        e.epoch === layoutCacheEpoch &&
        e.rootId === rootId &&
        e.canvasWidth === canvasWidth &&
        e.canvasHeight === canvasHeight &&
        e.referencePixelsPerUnit === referencePixelsPerUnit &&
        e.sprites === sprites &&
        e.fonts === fonts &&
        e.tmpStyles === tmpStyles
      ) {
        // Refresh MRU structural-sharing baseline for this rootId
        if (lastLayoutByRootId.has(rootId)) {
          lastLayoutByRootId.delete(rootId);
        } else if (lastLayoutByRootId.size >= MAX_LAST_LAYOUT_ROOTS) {
          const oldestKey = lastLayoutByRootId.keys().next().value;
          if (oldestKey !== undefined) lastLayoutByRootId.delete(oldestKey);
        }
        lastLayoutByRootId.set(rootId, e.result);
        return e.result;
      }
    }
  } else {
    bucket = [];
    layoutCache.set(expandedNodes, bucket);
  }

  const fresh = resolveTreeLayout(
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

  // Structurally share unchanged ComputedRect instances from previous solve for this rootId
  const prevLayout = lastLayoutByRootId.get(rootId);
  if (prevLayout) {
    const keys = Object.keys(fresh);
    for (let i = 0; i < keys.length; i++) {
      const id = keys[i];
      const prevRect = prevLayout[id];
      if (prevRect && sameComputedRect(prevRect, fresh[id])) {
        fresh[id] = prevRect;
      }
    }
  }
  if (lastLayoutByRootId.size >= MAX_LAST_LAYOUT_ROOTS && !lastLayoutByRootId.has(rootId)) {
    const oldestKey = lastLayoutByRootId.keys().next().value;
    if (oldestKey !== undefined) lastLayoutByRootId.delete(oldestKey);
  }
  lastLayoutByRootId.set(rootId, fresh);

  bucket.unshift({
    rootId,
    canvasWidth,
    canvasHeight,
    referencePixelsPerUnit,
    sprites,
    fonts,
    tmpStyles,
    epoch: layoutCacheEpoch,
    result: fresh,
  });
  if (bucket.length > MAX_VARIANTS_PER_TREE) bucket.pop();
  return fresh;
}

interface SubtreeVersionSnapshot {
  nodes: Record<string, UINode>;
  layout: Record<string, ComputedRect>;
  sprites: Record<string, SpriteAsset>;
  fonts: Record<string, FontAsset>;
  tmpStyles?: Record<string, TmpTextStyleDefinition>;
  versions: Record<string, number>;
  seq: number;
}

const subtreeSnapshotByRoot = new Map<string, SubtreeVersionSnapshot>();
const MAX_SUBTREE_SNAPSHOTS = 64;
let globalSubtreeSeq = 0;

const CROSS_NODE_REF_KEYS = [
  'graphicNodeId',
  'toggleGroupNodeId',
  'fillRectNodeId',
  'handleRectNodeId',
  'textComponentNodeId',
  'placeholderNodeId',
  'captionTextNodeId',
  'captionImageNodeId',
  'contentNodeId',
  'viewportNodeId',
  'targetGraphicNodeId',
] as const;

const TMP_SPRITE_TAG_RE = /<sprite/i;
const TMP_FONT_TAG_RE = /<font/i;

function enqueueCrossNodeRefs(
  node: UINode | undefined,
  liveNodes: Record<string, UINode>,
  queue: string[]
): void {
  if (!node) return;
  for (let c = 0; c < node.components.length; c++) {
    const rec = node.components[c] as unknown as Record<string, unknown>;
    for (let k = 0; k < CROSS_NODE_REF_KEYS.length; k++) {
      const targetId = rec[CROSS_NODE_REF_KEYS[k]];
      if (typeof targetId === 'string' && targetId && liveNodes[targetId]) {
        queue.push(targetId);
      }
    }
  }
}

/**
 * Computes per-node subtree version numbers so React.memo(NodeRenderer) can skip
 * entire untouched subtrees in O(1) while guaranteeing 100% soundness whenever any
 * descendant, its ComputedRect, its referenced Sprite/Font/TMPStyle, or a cross-node
 * widget target (Toggle/Slider/Input/Dropdown/ScrollRect) changes.
 */
export function getCachedSubtreeVersions(
  rootId: string,
  nodes: Record<string, UINode>,
  layout: Record<string, ComputedRect>,
  sprites: Record<string, SpriteAsset>,
  fonts: Record<string, FontAsset>,
  tmpStyles?: Record<string, TmpTextStyleDefinition>
): Record<string, number> {
  const prev = subtreeSnapshotByRoot.get(rootId);
  if (
    prev &&
    prev.nodes === nodes &&
    prev.layout === layout &&
    prev.sprites === sprites &&
    prev.fonts === fonts &&
    prev.tmpStyles === tmpStyles
  ) {
    return prev.versions;
  }

  const nextSeq = ++globalSubtreeSeq;
  const versions: Record<string, number> = prev ? { ...prev.versions } : {};

  if (!prev) {
    const keys = Object.keys(nodes);
    for (let i = 0; i < keys.length; i++) {
      versions[keys[i]] = nextSeq;
    }
  } else {
    const spritesChanged = prev.sprites !== sprites;
    const fontsChanged = prev.fonts !== fonts;
    const tmpStylesChanged = prev.tmpStyles !== tmpStyles;
    const dirtyQueue: string[] = [];

    const markDirtyWithAncestors = (startId: string) => {
      let cur: string | null = startId;
      while (cur) {
        if (versions[cur] === nextSeq) break;
        versions[cur] = nextSeq;
        cur = nodes[cur]?.parentId ?? prev.nodes[cur]?.parentId ?? null;
      }
    };

    const keys = Object.keys(nodes);
    for (let i = 0; i < keys.length; i++) {
      const id = keys[i];
      const node = nodes[id];
      const prevNode = prev.nodes[id];
      const rect = layout[id];
      const prevRect = prev.layout[id];

      let dirty = node !== prevNode || rect !== prevRect;

      if (!dirty && (spritesChanged || fontsChanged || tmpStylesChanged)) {
        for (let c = 0; c < node.components.length; c++) {
          const comp = node.components[c];
          if (!comp.enabled) continue;
          if (spritesChanged && comp.type === 'Image' && comp.spriteId) {
            if (prev.sprites[comp.spriteId] !== sprites[comp.spriteId]) {
              dirty = true;
              break;
            }
          } else if (spritesChanged && comp.type === 'RawImage' && comp.textureId) {
            if (prev.sprites[comp.textureId] !== sprites[comp.textureId]) {
              dirty = true;
              break;
            }
          } else if (comp.type === 'TMP_Text') {
            if (
              (fontsChanged && comp.fontId && prev.fonts[comp.fontId] !== fonts[comp.fontId]) ||
              (tmpStylesChanged && comp.richText !== false && comp.text.includes('<')) ||
              (spritesChanged && comp.richText !== false && TMP_SPRITE_TAG_RE.test(comp.text)) ||
              (fontsChanged && comp.richText !== false && TMP_FONT_TAG_RE.test(comp.text))
            ) {
              dirty = true;
              break;
            }
          } else if (spritesChanged && comp.type === 'Button' && comp.spriteState) {
            const ss = comp.spriteState;
            if (
              (ss.highlightedSpriteId && prev.sprites[ss.highlightedSpriteId] !== sprites[ss.highlightedSpriteId]) ||
              (ss.pressedSpriteId && prev.sprites[ss.pressedSpriteId] !== sprites[ss.pressedSpriteId]) ||
              (ss.selectedSpriteId && prev.sprites[ss.selectedSpriteId] !== sprites[ss.selectedSpriteId]) ||
              (ss.disabledSpriteId && prev.sprites[ss.disabledSpriteId] !== sprites[ss.disabledSpriteId])
            ) {
              dirty = true;
              break;
            }
          } else if (spritesChanged && comp.type === 'TMP_Dropdown' && comp.options) {
            for (let oi = 0; oi < comp.options.length; oi++) {
              const sid = comp.options[oi]?.imageId;
              if (sid && prev.sprites[sid] !== sprites[sid]) {
                dirty = true;
                break;
              }
            }
            if (dirty) break;
          }
        }
      }

      if (dirty) {
        dirtyQueue.push(id);
        // Propagate BOTH new and previous cross-node widget links (handles retargeting/unlinking)
        enqueueCrossNodeRefs(node, nodes, dirtyQueue);
        if (prevNode && prevNode !== node) {
          enqueueCrossNodeRefs(prevNode, nodes, dirtyQueue);
        }
      }
    }

    // Also mark parents AND former cross-node widget targets of removed nodes dirty
    for (const oldId of Object.keys(prev.nodes)) {
      if (!nodes[oldId]) {
        delete versions[oldId];
        const removedNode = prev.nodes[oldId];
        if (removedNode?.parentId) dirtyQueue.push(removedNode.parentId);
        enqueueCrossNodeRefs(removedNode, nodes, dirtyQueue);
      }
    }

    for (let i = 0; i < dirtyQueue.length; i++) {
      markDirtyWithAncestors(dirtyQueue[i]);
    }
  }

  if (
    subtreeSnapshotByRoot.size >= MAX_SUBTREE_SNAPSHOTS &&
    !subtreeSnapshotByRoot.has(rootId)
  ) {
    const oldest = subtreeSnapshotByRoot.keys().next().value;
    if (oldest !== undefined) subtreeSnapshotByRoot.delete(oldest);
  }
  subtreeSnapshotByRoot.set(rootId, {
    nodes,
    layout,
    sprites,
    fonts,
    tmpStyles,
    versions,
    seq: nextSeq,
  });

  return versions;
}
