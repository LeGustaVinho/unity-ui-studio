import type {
  FeatureGroup,
  ScreenDocument,
  ScreenTransition,
  Vec2,
} from '@unity-ui-studio/schema';
import type { FlowViewMode } from '../store/useStudioStore';

export interface FlowNodeSize {
  width: number;
  height: number;
}

export interface FlowAutoArrangeInput {
  screens: ScreenDocument[];
  transitions: ScreenTransition[];
  features: Record<string, FeatureGroup>;
  featureOrder: string[];
  flowViewMode: FlowViewMode;
  previewWidth?: number;
  previewHeight?: number;
  measuredSizes?: Record<string, FlowNodeSize>;
  buttonCountByScreen?: Record<string, number>;
  /** Normalized vertical origin (0 = top, 1 = bottom) of each transition's source button on its source card */
  sourceButtonOrderByTransition?: Record<string, number>;
  /** Normalized vertical destination (0 = top, 1 = bottom) of each transition's target handle on its target card */
  targetHandleOrderByTransition?: Record<string, number>;
}

export interface FlowRectBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export const DEFAULT_FLOW_NODE_WIDTH = 248;
export const VIEW_FLOW_NODE_MIN_WIDTH = 188;

/**
 * Shared miniature preview dimensions so ScreenFlowNode, FlowMapView, and Auto-Arrange stay in sync.
 * View mode gives significantly more visual space to the screen itself with minimal surrounding chrome.
 */
export function computeFlowPreviewDimensions(
  canvasWidth: number,
  canvasHeight: number,
  flowViewMode: FlowViewMode
): { previewW: number; previewH: number; previewScale: number } {
  const maxW = flowViewMode === 'view' ? 280 : 180;
  const maxH = flowViewMode === 'view' ? 380 : 290;
  const previewScale = Math.min(
    maxW / Math.max(1, canvasWidth),
    maxH / Math.max(1, canvasHeight)
  );
  return {
    previewW: Math.round(canvasWidth * previewScale),
    previewH: Math.round(canvasHeight * previewScale),
    previewScale,
  };
}
const BASE_GAP_X = 152;
const MAX_GAP_X = 216;
const MIN_GAP_Y = 72;
const DUMMY_HEIGHT = 34;
const DUMMY_GAP_Y = 28;
const COMPONENT_GAP_Y = 116;
const START_X = 64;
const START_Y = 64;
const ISOLATED_MAX_COLS = 4;

interface LayeredNode {
  id: string;
  realScreenId: string | null;
  isDummy: boolean;
  width: number;
  height: number;
  layer: number;
  orderRank: number;
}

interface LayeredEdge {
  source: string;
  target: string;
  weight: number;
  sourcePort: number;
  targetPort: number;
}

/**
 * Deterministic conservative estimate of a ScreenFlowNode card size,
 * merged with any actual DOM measurements from React Flow.
 */
export function estimateFlowNodeSize(
  screen: ScreenDocument,
  options: {
    flowViewMode: FlowViewMode;
    previewWidth?: number;
    previewHeight?: number;
    measured?: FlowNodeSize;
    buttonCount?: number;
  }
): FlowNodeSize {
  if (options.flowViewMode === 'view') {
    const previewW = Math.max(120, Math.round(options.previewWidth ?? 210));
    const previewH = Math.max(120, Math.round(options.previewHeight ?? 360));
    const estimatedW = Math.max(VIEW_FLOW_NODE_MIN_WIDTH, previewW);
    // Minimal floating header (~26px) + tight screen frame (~4px)
    const estimatedH = 30 + previewH;
    return {
      width: Math.max(estimatedW, Math.ceil(options.measured?.width ?? 0)),
      height: Math.max(estimatedH, Math.ceil(options.measured?.height ?? 0)),
    };
  }

  const altCount = (
    screen.alternativeOrder ?? Object.keys(screen.alternatives ?? {})
  ).length;
  const previewH = Math.max(120, Math.round(options.previewHeight ?? 290));
  const headerH = 62;
  const altBarH = 36 + altCount * 28;
  const previewContainerH = previewH + 28;
  const btnCount = Math.max(0, options.buttonCount ?? 0);
  const buttonsSectionH = 40 + Math.max(1, btnCount) * 32;

  const estimatedW = DEFAULT_FLOW_NODE_WIDTH;
  const estimatedH = headerH + altBarH + previewContainerH + buttonsSectionH;

  return {
    width: Math.max(estimatedW, Math.ceil(options.measured?.width ?? 0)),
    height: Math.max(estimatedH, Math.ceil(options.measured?.height ?? 0)),
  };
}

/**
 * Returns overlapping pairs of rectangles given a minimum padding margin.
 * Used both as a final invariant check and in automated tests.
 */
export function detectFlowOverlaps(
  rects: FlowRectBox[],
  minGapX = 16,
  minGapY = 16
): Array<[string, string]> {
  const overlaps: Array<[string, string]> = [];
  for (let i = 0; i < rects.length; i++) {
    const a = rects[i];
    for (let j = i + 1; j < rects.length; j++) {
      const b = rects[j];
      const overlapX =
        a.x < b.x + b.width + minGapX && b.x < a.x + a.width + minGapX;
      const overlapY =
        a.y < b.y + b.height + minGapY && b.y < a.y + a.height + minGapY;
      if (overlapX && overlapY) {
        overlaps.push([a.id, b.id]);
      }
    }
  }
  return overlaps;
}

/**
 * Counts weighted edge crossings between two adjacent ordered layers in O(E log E)
 * using a Fenwick Tree (Binary Indexed Tree), taking button/target port vertical
 * positions into account so ports on the same card prefer non-crossing alignment.
 */
export function countAdjacentLayerCrossings(
  leftOrder: string[],
  rightOrder: string[],
  edges: LayeredEdge[]
): number {
  if (edges.length <= 1) return 0;
  const leftIdx = new Map<string, number>();
  const rightIdx = new Map<string, number>();
  for (let i = 0; i < leftOrder.length; i++) leftIdx.set(leftOrder[i], i);
  for (let i = 0; i < rightOrder.length; i++) rightIdx.set(rightOrder[i], i);

  const pairs: Array<{ l: number; r: number; w: number }> = [];
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    const li = leftIdx.get(e.source);
    const ri = rightIdx.get(e.target);
    if (li === undefined || ri === undefined) continue;
    // Port offset strictly in (-0.3, +0.3) so it never swaps node indices
    const l = li + (clamp01(e.sourcePort) - 0.5) * 0.6;
    const r = ri + (clamp01(e.targetPort) - 0.5) * 0.6;
    pairs.push({ l, r, w: e.weight });
  }

  const m = pairs.length;
  if (m <= 1) return 0;
  const EPS = 1e-6;

  // Fast O(E^2) path for small edge sets (zero sort/BIT allocation overhead)
  if (m <= 16) {
    let crossings = 0;
    for (let i = 0; i < m; i++) {
      const a = pairs[i];
      for (let j = i + 1; j < m; j++) {
        const b = pairs[j];
        const dl = a.l - b.l;
        const dr = a.r - b.r;
        if ((dl < -EPS && dr > EPS) || (dl > EPS && dr < -EPS)) {
          crossings += a.w * b.w;
        }
      }
    }
    return crossings;
  }

  // O(E log E) coordinate-compressed Fenwick Tree weighted inversion count
  // Exact sorted unique r values + upperBound(r + EPS) matches `dr > EPS` identically to O(E^2)
  const sortedRs = pairs.map((p) => p.r).sort((a, b) => a - b);
  const uniqueRs: number[] = [];
  for (let i = 0; i < sortedRs.length; i++) {
    if (uniqueRs.length === 0 || sortedRs[i] !== uniqueRs[uniqueRs.length - 1]) {
      uniqueRs.push(sortedRs[i]);
    }
  }
  const exactRankOf = (val: number): number => {
    let lo = 0;
    let hi = uniqueRs.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (uniqueRs[mid] < val) lo = mid + 1;
      else hi = mid;
    }
    return lo + 1; // 1-indexed for BIT
  };
  // Largest 1-based index k such that uniqueRs[k - 1] <= limit (0 if none)
  const upperBoundRank = (limit: number): number => {
    let lo = 0;
    let hi = uniqueRs.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (uniqueRs[mid] <= limit) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  // Strict weak ordering on l (ties within EPS are batched below)
  pairs.sort((a, b) => (a.l !== b.l ? a.l - b.l : a.r - b.r));

  const bitSize = uniqueRs.length + 2;
  const bit = new Float64Array(bitSize);
  let totalWeight = 0;
  let crossings = 0;

  // Flush ties in `l` (within EPS) as a batch so equal `l` edges never count as crossing each other
  let i = 0;
  while (i < m) {
    let j = i;
    while (j < m && pairs[j].l - pairs[i].l <= EPS) {
      // Query sum of weights strictly greater than pairs[j].r + EPS
      const queryIdx = upperBoundRank(pairs[j].r + EPS);
      let prefix = 0;
      for (let idx = queryIdx; idx > 0; idx -= idx & -idx) {
        prefix += bit[idx];
      }
      crossings += pairs[j].w * (totalWeight - prefix);
      j++;
    }
    for (let k = i; k < j; k++) {
      const rRank = exactRankOf(pairs[k].r);
      const w = pairs[k].w;
      totalWeight += w;
      for (let idx = rRank; idx < bitSize; idx += idx & -idx) {
        bit[idx] += w;
      }
    }
    i = j;
  }

  return crossings;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0.5;
  return Math.max(0, Math.min(1, v));
}

function countAllCrossings(
  layers: string[][],
  edgesByLayer: Map<number, LayeredEdge[]>
): number {
  let total = 0;
  for (let l = 0; l < layers.length - 1; l++) {
    const edges = edgesByLayer.get(l);
    if (edges && edges.length > 1) {
      total += countAdjacentLayerCrossings(layers[l], layers[l + 1], edges);
    }
  }
  return total;
}

interface RawDirEdge {
  source: string;
  target: string;
  weight: number;
  sourcePort: number;
  targetPort: number;
}

/**
 * Sugiyama-style layered directed graph layout tailored for Unity UI Studio Flow maps:
 * 1. Decomposes connected components & groups isolated screens neatly.
 * 2. Breaks cycles cleanly starting from feature entry screens and screens before popups.
 * 3. Assigns columns (layers) and inserts dummy routing nodes for multi-layer edges.
 * 4. Minimizes edge crossings via port-aware Barycenter sweeps + adjacent Transpose search.
 * 5. Assigns coordinates using real/estimated card sizes with strict zero-overlap compaction.
 */
export function computeFlowAutoArrangeLayout(
  input: FlowAutoArrangeInput
): Record<string, Vec2> {
  const {
    screens,
    transitions,
    features,
    featureOrder,
    flowViewMode,
    previewWidth,
    previewHeight,
    measuredSizes,
    buttonCountByScreen,
    sourceButtonOrderByTransition,
    targetHandleOrderByTransition,
  } = input;

  if (screens.length === 0) return {};

  const screenById = new Map<string, ScreenDocument>();
  for (const sc of screens) screenById.set(sc.id, sc);

  // Deterministic ordering rank based on featureOrder & feature.screenIds
  const orderRank = new Map<string, number>();
  const entryScreenIds = new Set<string>();
  let nextRank = 0;
  for (const fid of featureOrder) {
    const feat = features[fid];
    if (!feat) continue;
    if (feat.entryScreenId && screenById.has(feat.entryScreenId)) {
      entryScreenIds.add(feat.entryScreenId);
    }
    for (const sid of feat.screenIds) {
      if (screenById.has(sid) && !orderRank.has(sid)) {
        orderRank.set(sid, nextRank++);
      }
    }
  }
  for (const sc of screens) {
    if (!orderRank.has(sc.id)) {
      orderRank.set(sc.id, nextRank++);
    }
  }

  // Size map for every visible screen
  const sizeById = new Map<string, FlowNodeSize>();
  for (const sc of screens) {
    sizeById.set(
      sc.id,
      estimateFlowNodeSize(sc, {
        flowViewMode,
        previewWidth,
        previewHeight,
        measured: measuredSizes?.[sc.id],
        buttonCount: buttonCountByScreen?.[sc.id],
      })
    );
  }

  // Build raw directed edges between distinct visible screens
  const rawEdges: RawDirEdge[] = [];
  const undirectedAdj = new Map<string, Set<string>>();
  for (const sc of screens) undirectedAdj.set(sc.id, new Set());

  for (const tr of transitions) {
    if (!tr.targetScreenId) continue;
    if (tr.sourceScreenId === tr.targetScreenId) continue;
    if (!screenById.has(tr.sourceScreenId) || !screenById.has(tr.targetScreenId)) {
      continue;
    }
    rawEdges.push({
      source: tr.sourceScreenId,
      target: tr.targetScreenId,
      weight: 1,
      sourcePort: clamp01(sourceButtonOrderByTransition?.[tr.id] ?? 0.5),
      targetPort: clamp01(targetHandleOrderByTransition?.[tr.id] ?? 0.5),
    });
    undirectedAdj.get(tr.sourceScreenId)!.add(tr.targetScreenId);
    undirectedAdj.get(tr.targetScreenId)!.add(tr.sourceScreenId);
  }

  // Decompose into undirected connected components
  const visited = new Set<string>();
  const connectedComponents: string[][] = [];
  const isolatedScreenIds: string[] = [];

  const sortedAllIds = [...screens]
    .sort((a, b) => (orderRank.get(a.id) ?? 0) - (orderRank.get(b.id) ?? 0))
    .map((s) => s.id);

  for (const startId of sortedAllIds) {
    if (visited.has(startId)) continue;
    const comp: string[] = [];
    const queue = [startId];
    visited.add(startId);
    while (queue.length > 0) {
      const curr = queue.shift()!;
      comp.push(curr);
      const neighbors = Array.from(undirectedAdj.get(curr) ?? []).sort(
        (a, b) => (orderRank.get(a) ?? 0) - (orderRank.get(b) ?? 0)
      );
      for (const nb of neighbors) {
        if (!visited.has(nb)) {
          visited.add(nb);
          queue.push(nb);
        }
      }
    }
    if (comp.length === 1) {
      isolatedScreenIds.push(comp[0]);
    } else {
      connectedComponents.push(comp);
    }
  }

  // Sort connected components: components with entry screens first, then largest / earliest rank
  connectedComponents.sort((a, b) => {
    const aHasEntry = a.some((id) => entryScreenIds.has(id)) ? 0 : 1;
    const bHasEntry = b.some((id) => entryScreenIds.has(id)) ? 0 : 1;
    if (aHasEntry !== bHasEntry) return aHasEntry - bHasEntry;
    const aMinRank = Math.min(...a.map((id) => orderRank.get(id) ?? 0));
    const bMinRank = Math.min(...b.map((id) => orderRank.get(id) ?? 0));
    return aMinRank - bMinRank;
  });

  const positions: Record<string, Vec2> = {};
  let cursorY = START_Y;

  for (const compIds of connectedComponents) {
    const compSet = new Set(compIds);
    const compEdges = rawEdges.filter(
      (e) => compSet.has(e.source) && compSet.has(e.target)
    );
    const compResult = layoutConnectedComponent({
      compIds,
      compEdges,
      screenById,
      sizeById,
      orderRank,
      entryScreenIds,
    });

    let maxBottom = 0;
    for (const sid of compIds) {
      const p = compResult[sid];
      const sz = sizeById.get(sid)!;
      positions[sid] = {
        x: Math.round(START_X + p.x),
        y: Math.round(cursorY + p.y),
      };
      maxBottom = Math.max(maxBottom, p.y + sz.height);
    }
    cursorY += Math.round(maxBottom) + COMPONENT_GAP_Y;
  }

  // Place isolated screens in clean rows below connected components
  if (isolatedScreenIds.length > 0) {
    let rowY = cursorY;
    for (let i = 0; i < isolatedScreenIds.length; i += ISOLATED_MAX_COLS) {
      const rowIds = isolatedScreenIds.slice(i, i + ISOLATED_MAX_COLS);
      let rowX = START_X;
      let rowMaxH = 0;
      for (const sid of rowIds) {
        const sz = sizeById.get(sid)!;
        positions[sid] = {
          x: Math.round(rowX),
          y: Math.round(rowY),
        };
        rowX += sz.width + BASE_GAP_X;
        rowMaxH = Math.max(rowMaxH, sz.height);
      }
      rowY += Math.round(rowMaxH) + MIN_GAP_Y;
    }
  }

  // Final hard anti-overlap guarantee pass across all visible nodes
  resolveAnyRemainingOverlaps(screens, positions, sizeById);

  return positions;
}

function layoutConnectedComponent(params: {
  compIds: string[];
  compEdges: RawDirEdge[];
  screenById: Map<string, ScreenDocument>;
  sizeById: Map<string, FlowNodeSize>;
  orderRank: Map<string, number>;
  entryScreenIds: Set<string>;
}): Record<string, Vec2> {
  const {
    compIds,
    compEdges,
    screenById,
    sizeById,
    orderRank,
    entryScreenIds,
  } = params;

  // Compute in/out degrees on original directed edges
  const inDeg = new Map<string, number>();
  const outDeg = new Map<string, number>();
  const outEdgesByNode = new Map<string, RawDirEdge[]>();
  for (const id of compIds) {
    inDeg.set(id, 0);
    outDeg.set(id, 0);
    outEdgesByNode.set(id, []);
  }
  for (const e of compEdges) {
    outDeg.set(e.source, (outDeg.get(e.source) ?? 0) + 1);
    inDeg.set(e.target, (inDeg.get(e.target) ?? 0) + 1);
    outEdgesByNode.get(e.source)!.push(e);
  }
  // Sort outgoing edges by source button vertical order for natural DFS discovery
  for (const list of outEdgesByNode.values()) {
    list.sort(
      (a, b) =>
        a.sourcePort - b.sourcePort ||
        (orderRank.get(a.target) ?? 0) - (orderRank.get(b.target) ?? 0)
    );
  }

  // 1. Cycle breaking via root-prioritized DFS
  const rootPriority = [...compIds].sort((a, b) => {
    const aEntry = entryScreenIds.has(a) ? 0 : 1;
    const bEntry = entryScreenIds.has(b) ? 0 : 1;
    if (aEntry !== bEntry) return aEntry - bEntry;

    const aZeroIn = (inDeg.get(a) ?? 0) === 0 ? 0 : 1;
    const bZeroIn = (inDeg.get(b) ?? 0) === 0 ? 0 : 1;
    if (aZeroIn !== bZeroIn) return aZeroIn - bZeroIn;

    const aKind = screenById.get(a)?.kind === 'screen' ? 0 : 1;
    const bKind = screenById.get(b)?.kind === 'screen' ? 0 : 1;
    if (aKind !== bKind) return aKind - bKind;

    const aNet = (outDeg.get(a) ?? 0) - (inDeg.get(a) ?? 0);
    const bNet = (outDeg.get(b) ?? 0) - (inDeg.get(b) ?? 0);
    if (aNet !== bNet) return bNet - aNet;

    return (orderRank.get(a) ?? 0) - (orderRank.get(b) ?? 0);
  });

  const color = new Map<string, 0 | 1 | 2>(); // 0 = unvisited, 1 = on-stack, 2 = done
  for (const id of compIds) color.set(id, 0);

  const dagEdges: RawDirEdge[] = [];
  const reversedEdgeSet = new Set<RawDirEdge>();

  const dfs = (u: string) => {
    color.set(u, 1);
    for (const e of outEdgesByNode.get(u) ?? []) {
      const c = color.get(e.target) ?? 0;
      if (c === 1) {
        // Back-edge: reverse for DAG layering
        reversedEdgeSet.add(e);
      } else if (c === 0) {
        dfs(e.target);
      }
    }
    color.set(u, 2);
  };

  for (const root of rootPriority) {
    if (color.get(root) === 0) {
      dfs(root);
    }
  }

  for (const e of compEdges) {
    if (reversedEdgeSet.has(e)) {
      dagEdges.push({
        source: e.target,
        target: e.source,
        weight: e.weight,
        sourcePort: e.targetPort,
        targetPort: e.sourcePort,
      });
    } else {
      dagEdges.push(e);
    }
  }

  // 2. Layer (column) assignment via topological longest path
  const dagInDeg = new Map<string, number>();
  const dagOut = new Map<string, string[]>();
  for (const id of compIds) {
    dagInDeg.set(id, 0);
    dagOut.set(id, []);
  }
  for (const e of dagEdges) {
    dagOut.get(e.source)!.push(e.target);
    dagInDeg.set(e.target, (dagInDeg.get(e.target) ?? 0) + 1);
  }

  const topoQueue = compIds
    .filter((id) => (dagInDeg.get(id) ?? 0) === 0)
    .sort((a, b) => (orderRank.get(a) ?? 0) - (orderRank.get(b) ?? 0));

  const layerByNode = new Map<string, number>();
  for (const id of compIds) layerByNode.set(id, 0);

  const topoOrder: string[] = [];
  const remIn = new Map(dagInDeg);
  let qIdx = 0;
  while (qIdx < topoQueue.length) {
    const u = topoQueue[qIdx++];
    topoOrder.push(u);
    const uLayer = layerByNode.get(u) ?? 0;
    for (const v of dagOut.get(u) ?? []) {
      layerByNode.set(v, Math.max(layerByNode.get(v) ?? 0, uLayer + 1));
      const nextIn = (remIn.get(v) ?? 1) - 1;
      remIn.set(v, nextIn);
      if (nextIn === 0) {
        topoQueue.push(v);
      }
    }
  }

  // Pull non-entry source nodes closer to their children to shorten edge spans
  for (const id of compIds) {
    if (entryScreenIds.has(id)) continue;
    if ((dagInDeg.get(id) ?? 0) === 0) {
      const children = dagOut.get(id) ?? [];
      if (children.length > 0) {
        const minChildLayer = Math.min(
          ...children.map((c) => layerByNode.get(c) ?? 1)
        );
        if (minChildLayer > 1) {
          layerByNode.set(id, minChildLayer - 1);
        }
      }
    }
  }

  // Normalize layers to start at 0
  let minLayer = Infinity;
  let maxLayer = 0;
  for (const l of layerByNode.values()) {
    minLayer = Math.min(minLayer, l);
    maxLayer = Math.max(maxLayer, l);
  }
  if (!Number.isFinite(minLayer)) minLayer = 0;
  if (minLayer > 0) {
    for (const id of compIds) {
      layerByNode.set(id, (layerByNode.get(id) ?? 0) - minLayer);
    }
    maxLayer -= minLayer;
  }

  // 3. Insert dummy nodes for multi-layer edges so long edges route through clear lanes
  const layeredNodes = new Map<string, LayeredNode>();
  for (const id of compIds) {
    const sz = sizeById.get(id)!;
    layeredNodes.set(id, {
      id,
      realScreenId: id,
      isDummy: false,
      width: sz.width,
      height: sz.height,
      layer: layerByNode.get(id) ?? 0,
      orderRank: orderRank.get(id) ?? 0,
    });
  }

  const edgesByLayer = new Map<number, LayeredEdge[]>();
  const addLayeredEdge = (layer: number, edge: LayeredEdge) => {
    let list = edgesByLayer.get(layer);
    if (!list) {
      list = [];
      edgesByLayer.set(layer, list);
    }
    list.push(edge);
  };

  let dummySeq = 0;
  for (const e of dagEdges) {
    const lSrc = layerByNode.get(e.source) ?? 0;
    const lDst = layerByNode.get(e.target) ?? 0;
    if (lDst <= lSrc) continue; // safety guard
    if (lDst === lSrc + 1) {
      addLayeredEdge(lSrc, {
        source: e.source,
        target: e.target,
        weight: e.weight,
        sourcePort: e.sourcePort,
        targetPort: e.targetPort,
      });
    } else {
      let prevId = e.source;
      for (let l = lSrc + 1; l < lDst; l++) {
        const dId = `__dummy_${dummySeq++}`;
        layeredNodes.set(dId, {
          id: dId,
          realScreenId: null,
          isDummy: true,
          width: 24,
          height: DUMMY_HEIGHT,
          layer: l,
          orderRank: 100000 + dummySeq,
        });
        addLayeredEdge(l - 1, {
          source: prevId,
          target: dId,
          weight: e.weight,
          sourcePort: prevId === e.source ? e.sourcePort : 0.5,
          targetPort: 0.5,
        });
        prevId = dId;
      }
      addLayeredEdge(lDst - 1, {
        source: prevId,
        target: e.target,
        weight: e.weight,
        sourcePort: 0.5,
        targetPort: e.targetPort,
      });
    }
  }

  const numLayers = maxLayer + 1;
  const initialLayers: string[][] = Array.from({ length: numLayers }, () => []);
  for (const node of layeredNodes.values()) {
    initialLayers[node.layer].push(node.id);
  }
  for (let l = 0; l < numLayers; l++) {
    initialLayers[l].sort(
      (a, b) =>
        (layeredNodes.get(a)?.orderRank ?? 0) -
        (layeredNodes.get(b)?.orderRank ?? 0)
    );
  }

  // 4. Crossing minimization (Port-aware Barycenter + Adjacent Transpose)
  const layers = minimizeCrossings(initialLayers, edgesByLayer, layeredNodes);

  // 5. Coordinate assignment (X columns + Y neighbor-aligned overlap-free compaction)
  const colX: number[] = new Array(numLayers).fill(0);
  const colWidth: number[] = new Array(numLayers).fill(DEFAULT_FLOW_NODE_WIDTH);
  for (let l = 0; l < numLayers; l++) {
    let maxW = 0;
    for (const id of layers[l]) {
      const n = layeredNodes.get(id)!;
      if (!n.isDummy) maxW = Math.max(maxW, n.width);
    }
    colWidth[l] = maxW > 0 ? maxW : 80;
    if (l > 0) {
      const edgeCountBetween = (edgesByLayer.get(l - 1) ?? []).length;
      const adaptiveGapX = Math.min(
        MAX_GAP_X,
        BASE_GAP_X + Math.min(8, Math.max(0, edgeCountBetween - 2)) * 8
      );
      colX[l] = colX[l - 1] + colWidth[l - 1] + adaptiveGapX;
    }
  }

  // Compute initial stacked Y per layer
  const yByNode = new Map<string, number>();
  const layerTotalHeight: number[] = new Array(numLayers).fill(0);
  for (let l = 0; l < numLayers; l++) {
    let y = 0;
    const ids = layers[l];
    for (let i = 0; i < ids.length; i++) {
      const n = layeredNodes.get(ids[i])!;
      if (i > 0) {
        const prev = layeredNodes.get(ids[i - 1])!;
        const gap = prev.isDummy || n.isDummy ? DUMMY_GAP_Y : MIN_GAP_Y;
        y += gap;
      }
      yByNode.set(n.id, y);
      y += n.height;
    }
    layerTotalHeight[l] = y;
  }

  const maxColHeight = Math.max(...layerTotalHeight, 0);
  for (let l = 0; l < numLayers; l++) {
    const offset = (maxColHeight - layerTotalHeight[l]) / 2;
    for (const id of layers[l]) {
      yByNode.set(id, (yByNode.get(id) ?? 0) + offset);
    }
  }

  // Iterative neighbor-center alignment with strict 1D overlap compaction
  for (let pass = 0; pass < 6; pass++) {
    // Forward pass (align each layer to previous layer)
    for (let l = 1; l < numLayers; l++) {
      alignLayerVertically(
        layers[l],
        edgesByLayer.get(l - 1) ?? [],
        'fromLeft',
        layeredNodes,
        yByNode
      );
    }
    // Backward pass (align each layer to next layer)
    for (let l = numLayers - 2; l >= 0; l--) {
      alignLayerVertically(
        layers[l],
        edgesByLayer.get(l) ?? [],
        'fromRight',
        layeredNodes,
        yByNode
      );
    }
  }

  // Normalize component top Y to 0 based on real screens
  let minRealY = Infinity;
  for (const id of compIds) {
    minRealY = Math.min(minRealY, yByNode.get(id) ?? 0);
  }
  if (!Number.isFinite(minRealY)) minRealY = 0;

  const result: Record<string, Vec2> = {};
  for (const id of compIds) {
    const n = layeredNodes.get(id)!;
    // Center card horizontally in its column (relevant if mixed widths exist)
    const xOffset = (colWidth[n.layer] - n.width) / 2;
    result[id] = {
      x: colX[n.layer] + xOffset,
      y: (yByNode.get(id) ?? 0) - minRealY,
    };
  }

  return result;
}

function minimizeCrossings(
  initialLayers: string[][],
  edgesByLayer: Map<number, LayeredEdge[]>,
  layeredNodes: Map<string, LayeredNode>
): string[][] {
  const numLayers = initialLayers.length;
  if (numLayers <= 1) return initialLayers;

  const cloneLayers = (ls: string[][]) => ls.map((l) => [...l]);
  let current = cloneLayers(initialLayers);
  let best = cloneLayers(current);
  let bestCrossings = countAllCrossings(best, edgesByLayer);

  if (bestCrossings === 0) return best;

  const runBarycenterLayer = (
    targetLayerIdx: number,
    fixedLayerIdx: number,
    edges: LayeredEdge[],
    direction: 'forward' | 'backward'
  ) => {
    const fixedOrder = current[fixedLayerIdx];
    const fixedPos = new Map<string, number>();
    fixedOrder.forEach((id, idx) => fixedPos.set(id, idx));

    const targetOrder = current[targetLayerIdx];
    const currPos = new Map<string, number>();
    targetOrder.forEach((id, idx) => currPos.set(id, idx));

    const sumMap = new Map<string, number>();
    const weightMap = new Map<string, number>();

    for (const e of edges) {
      const fixedNode = direction === 'forward' ? e.source : e.target;
      const targetNode = direction === 'forward' ? e.target : e.source;
      const fIdx = fixedPos.get(fixedNode);
      if (fIdx === undefined) continue;
      const fixedPort = direction === 'forward' ? e.sourcePort : e.targetPort;
      const targetPort = direction === 'forward' ? e.targetPort : e.sourcePort;
      // Anchor value pulls target toward fixed neighbor's port position
      const anchor =
        fIdx +
        (clamp01(fixedPort) - 0.5) * 0.65 -
        (clamp01(targetPort) - 0.5) * 0.15;
      sumMap.set(targetNode, (sumMap.get(targetNode) ?? 0) + anchor * e.weight);
      weightMap.set(targetNode, (weightMap.get(targetNode) ?? 0) + e.weight);
    }

    const keyed = targetOrder.map((id) => {
      const w = weightMap.get(id) ?? 0;
      const key = w > 0 ? sumMap.get(id)! / w : (currPos.get(id) ?? 0);
      return {
        id,
        key,
        prevIdx: currPos.get(id) ?? 0,
        rank: layeredNodes.get(id)?.orderRank ?? 0,
      };
    });

    keyed.sort((a, b) => {
      if (Math.abs(a.key - b.key) > 1e-6) return a.key - b.key;
      if (a.prevIdx !== b.prevIdx) return a.prevIdx - b.prevIdx;
      return a.rank - b.rank;
    });

    current[targetLayerIdx] = keyed.map((k) => k.id);
  };

  const totalLayeredCount = current.reduce((acc, l) => acc + l.length, 0);
  const maxTransposeGuard = totalLayeredCount > 80 ? 4 : totalLayeredCount > 40 ? 10 : 24;
  const runTranspose = () => {
    let improved = true;
    let guard = 0;
    while (improved && guard < maxTransposeGuard) {
      improved = false;
      guard++;
      for (let l = 0; l < numLayers; l++) {
        const layer = current[l];
        if (layer.length <= 1) continue;
        const leftEdges = l > 0 ? edgesByLayer.get(l - 1) ?? [] : [];
        const rightEdges = l < numLayers - 1 ? edgesByLayer.get(l) ?? [] : [];

        for (let i = 0; i < layer.length - 1; i++) {
          const before =
            (leftEdges.length > 1
              ? countAdjacentLayerCrossings(current[l - 1], layer, leftEdges)
              : 0) +
            (rightEdges.length > 1
              ? countAdjacentLayerCrossings(layer, current[l + 1], rightEdges)
              : 0);

          // Try swapping adjacent items
          const tmp = layer[i];
          layer[i] = layer[i + 1];
          layer[i + 1] = tmp;

          const after =
            (leftEdges.length > 1
              ? countAdjacentLayerCrossings(current[l - 1], layer, leftEdges)
              : 0) +
            (rightEdges.length > 1
              ? countAdjacentLayerCrossings(layer, current[l + 1], rightEdges)
              : 0);

          if (after < before) {
            improved = true;
          } else {
            // Revert swap
            layer[i + 1] = layer[i];
            layer[i] = tmp;
          }
        }
      }
    }
  };

  const MAX_SWEEPS = totalLayeredCount > 80 ? 8 : 16;
  for (let sweep = 0; sweep < MAX_SWEEPS; sweep++) {
    if (sweep % 2 === 0) {
      for (let l = 1; l < numLayers; l++) {
        runBarycenterLayer(l, l - 1, edgesByLayer.get(l - 1) ?? [], 'forward');
      }
    } else {
      for (let l = numLayers - 2; l >= 0; l--) {
        runBarycenterLayer(l, l + 1, edgesByLayer.get(l) ?? [], 'backward');
      }
    }
    runTranspose();

    const c = countAllCrossings(current, edgesByLayer);
    if (c < bestCrossings) {
      bestCrossings = c;
      best = cloneLayers(current);
      if (bestCrossings === 0) break;
    }
  }

  return best;
}

function alignLayerVertically(
  layerIds: string[],
  edges: LayeredEdge[],
  direction: 'fromLeft' | 'fromRight',
  layeredNodes: Map<string, LayeredNode>,
  yByNode: Map<string, number>
): void {
  if (layerIds.length === 0) return;

  // Pre-index edges by node ID so alignment is O(|layer| + |edges|) instead of O(|layer| * |edges|)
  const edgesByNode = new Map<string, LayeredEdge[]>();
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    const key = direction === 'fromLeft' ? e.target : e.source;
    const list = edgesByNode.get(key);
    if (list) list.push(e);
    else edgesByNode.set(key, [e]);
  }

  const desiredTop: number[] = layerIds.map((id) => {
    const node = layeredNodes.get(id)!;
    let sumY = 0;
    let sumW = 0;

    const nodeEdges = edgesByNode.get(id);
    if (nodeEdges) {
      for (let i = 0; i < nodeEdges.length; i++) {
        const e = nodeEdges[i];
        const otherId = direction === 'fromLeft' ? e.source : e.target;
        const otherNode = layeredNodes.get(otherId);
        if (!otherNode) continue;
        const otherY = yByNode.get(otherId) ?? 0;
        const otherPort = direction === 'fromLeft' ? e.sourcePort : e.targetPort;
        const selfPort = direction === 'fromLeft' ? e.targetPort : e.sourcePort;
        const otherAnchorY = otherY + clamp01(otherPort) * otherNode.height;
        const desiredSelfTop = otherAnchorY - clamp01(selfPort) * node.height;
        sumY += desiredSelfTop * e.weight;
        sumW += e.weight;
      }
    }

    if (sumW > 0) {
      return sumY / sumW;
    }
    return yByNode.get(id) ?? 0;
  });

  // 1D monotone block compaction (pool-adjacent-violators style) preserving
  // strict minimum vertical gaps between consecutive nodes in the layer.
  interface Block {
    startIdx: number;
    endIdx: number;
    top: number;
    totalHeight: number;
    desiredShiftSum: number;
    count: number;
  }

  const gapBetween = (idxPrev: number, idxCurr: number): number => {
    const prev = layeredNodes.get(layerIds[idxPrev])!;
    const curr = layeredNodes.get(layerIds[idxCurr])!;
    return prev.isDummy || curr.isDummy ? DUMMY_GAP_Y : MIN_GAP_Y;
  };

  const blocks: Block[] = [];
  for (let i = 0; i < layerIds.length; i++) {
    const h = layeredNodes.get(layerIds[i])!.height;
    blocks.push({
      startIdx: i,
      endIdx: i,
      top: desiredTop[i],
      totalHeight: h,
      desiredShiftSum: 0,
      count: 1,
    });

    // Merge with previous block whenever minimum spacing is violated
    while (blocks.length >= 2) {
      const curr = blocks[blocks.length - 1];
      const prev = blocks[blocks.length - 2];
      const reqGap = gapBetween(prev.endIdx, curr.startIdx);
      const minCurrTop = prev.top + prev.totalHeight + reqGap;
      if (curr.top >= minCurrTop - 1e-4) break;

      // Compute weighted optimal top for the merged rigid block
      const mergedOffsets: number[] = [];
      let relY = 0;
      for (let k = prev.startIdx; k <= curr.endIdx; k++) {
        if (k > prev.startIdx) {
          relY += gapBetween(k - 1, k);
        }
        mergedOffsets.push(relY);
        relY += layeredNodes.get(layerIds[k])!.height;
      }

      let optTopSum = 0;
      const totalCount = curr.endIdx - prev.startIdx + 1;
      for (let k = prev.startIdx; k <= curr.endIdx; k++) {
        optTopSum += desiredTop[k] - mergedOffsets[k - prev.startIdx];
      }

      blocks.pop();
      prev.endIdx = curr.endIdx;
      prev.totalHeight = relY;
      prev.top = optTopSum / totalCount;
      prev.count = totalCount;
    }
  }

  // Write compacted coordinates back
  for (const b of blocks) {
    let y = b.top;
    for (let k = b.startIdx; k <= b.endIdx; k++) {
      if (k > b.startIdx) {
        y += gapBetween(k - 1, k);
      }
      yByNode.set(layerIds[k], y);
      y += layeredNodes.get(layerIds[k])!.height;
    }
  }
}

/**
 * Safety net: guarantees zero bounding-box overlaps across all real screens/popups.
 */
function resolveAnyRemainingOverlaps(
  screens: ScreenDocument[],
  positions: Record<string, Vec2>,
  sizeById: Map<string, FlowNodeSize>
): void {
  const MIN_PAD_X = 48;
  const MIN_PAD_Y = 48;
  const ids = screens.map((s) => s.id);

  for (let iter = 0; iter < 32; iter++) {
    let hadOverlap = false;
    // Sort top-to-bottom then left-to-right for deterministic resolution
    ids.sort((a, b) => {
      const pa = positions[a];
      const pb = positions[b];
      if (Math.abs(pa.y - pb.y) > 1) return pa.y - pb.y;
      return pa.x - pb.x;
    });

    for (let i = 0; i < ids.length; i++) {
      const idA = ids[i];
      const pa = positions[idA];
      const sa = sizeById.get(idA)!;
      for (let j = i + 1; j < ids.length; j++) {
        const idB = ids[j];
        const pb = positions[idB];
        const sb = sizeById.get(idB)!;

        const overlapX =
          pa.x < pb.x + sb.width + MIN_PAD_X &&
          pb.x < pa.x + sa.width + MIN_PAD_X;
        const overlapY =
          pa.y < pb.y + sb.height + MIN_PAD_Y &&
          pb.y < pa.y + sa.height + MIN_PAD_Y;

        if (overlapX && overlapY) {
          hadOverlap = true;
          // Push the lower box cleanly below A
          pb.y = Math.round(pa.y + sa.height + MIN_GAP_Y);
        }
      }
    }
    if (!hadOverlap) break;
  }
}
