import { UINode } from '@unity-ui-studio/schema';

export interface HierarchyCollapseSummary {
  /** Total number of nodes in the tree that have at least one child. */
  collapsibleCount: number;
  /** Number of non-root nodes with children. */
  nonRootCollapsibleCount: number;
  /** True when at least one container node exists in the hierarchy. */
  hasCollapsibleNodes: boolean;
  /** True when every container node is currently expanded. */
  allExpanded: boolean;
  /** True when every target container node for Collapse All is already collapsed. */
  allCollapsed: boolean;
}

/**
 * Single source of truth for whether a node row in the Hierarchy is collapsed.
 * Mirrors the large-hierarchy auto-collapse default (`depth >= 2`).
 */
export function isHierarchyNodeCollapsed(
  nodeId: string,
  depth: number,
  collapsedNodes: Record<string, boolean>,
  isLargeHierarchy: boolean
): boolean {
  const explicit = collapsedNodes[nodeId];
  return explicit !== undefined ? explicit : isLargeHierarchy && depth >= 2;
}

/**
 * Walk the hierarchy tree from `rootId` and compute expand/collapse button states.
 */
export function computeHierarchyCollapseSummary(
  rootId: string | null,
  nodes: Record<string, UINode>,
  collapsedNodes: Record<string, boolean>,
  isLargeHierarchy: boolean
): HierarchyCollapseSummary {
  if (!rootId || !nodes[rootId]) {
    return {
      collapsibleCount: 0,
      nonRootCollapsibleCount: 0,
      hasCollapsibleNodes: false,
      allExpanded: true,
      allCollapsed: true,
    };
  }

  let collapsibleCount = 0;
  let nonRootCollapsibleCount = 0;
  let anyCollapsed = false;
  let anyNonRootExpanded = false;
  let rootExpanded = false;

  const visited = new Set<string>();
  const walk = (nodeId: string, depth: number) => {
    if (visited.has(nodeId)) return;
    visited.add(nodeId);
    const node = nodes[nodeId];
    if (!node) return;
    if (node.childrenIds.length > 0) {
      collapsibleCount++;
      const isRoot = nodeId === rootId;
      const collapsed = isHierarchyNodeCollapsed(
        nodeId,
        depth,
        collapsedNodes,
        isLargeHierarchy
      );
      if (collapsed) {
        anyCollapsed = true;
      } else if (isRoot) {
        rootExpanded = true;
      } else {
        anyNonRootExpanded = true;
      }
      if (!isRoot) {
        nonRootCollapsibleCount++;
      }
      for (let i = 0; i < node.childrenIds.length; i++) {
        walk(node.childrenIds[i], depth + 1);
      }
    }
  };

  walk(rootId, 0);

  const hasCollapsibleNodes = collapsibleCount > 0;
  const allExpanded = !hasCollapsibleNodes || !anyCollapsed;
  // When nested containers exist, Collapse All collapses all non-root containers while keeping root open.
  // When only root has children (flat tree), Collapse All collapses the root itself.
  const allCollapsed =
    !hasCollapsibleNodes ||
    (nonRootCollapsibleCount > 0 ? !anyNonRootExpanded : !rootExpanded);

  return {
    collapsibleCount,
    nonRootCollapsibleCount,
    hasCollapsibleNodes,
    allExpanded,
    allCollapsed,
  };
}

/**
 * Build a collapse map where every node in the tree is explicitly expanded.
 */
export function buildExpandAllState(
  nodes: Record<string, UINode>
): Record<string, boolean> {
  const next: Record<string, boolean> = {};
  for (const id of Object.keys(nodes)) {
    next[id] = false;
  }
  return next;
}

/**
 * Build a collapse map where all nested container objects are collapsed
 * while keeping the screen/template root expanded so top-level objects remain visible.
 * If only the root node has children (no nested containers), collapses the root itself.
 */
export function buildCollapseAllState(
  rootId: string | null,
  nodes: Record<string, UINode>
): Record<string, boolean> {
  const next: Record<string, boolean> = {};
  if (!rootId || !nodes[rootId]) return next;

  let hasNonRootContainer = false;
  for (const [id, node] of Object.entries(nodes)) {
    if (id !== rootId && node.childrenIds.length > 0) {
      next[id] = true;
      hasNonRootContainer = true;
    }
  }

  if (hasNonRootContainer) {
    next[rootId] = false;
  } else if (nodes[rootId].childrenIds.length > 0) {
    next[rootId] = true;
  }

  return next;
}

/**
 * Recursively set collapsed/expanded state on `nodeId` and all of its descendant containers
 * (used for Alt+Click on a node's chevron).
 */
export function buildSubtreeCollapseState(
  prev: Record<string, boolean>,
  nodeId: string,
  nodes: Record<string, UINode>,
  collapsed: boolean
): Record<string, boolean> {
  const startNode = nodes[nodeId];
  if (!startNode) return prev;
  const next: Record<string, boolean> = { ...prev };
  const visited = new Set<string>();
  const stack: string[] = [nodeId];
  while (stack.length > 0) {
    const curId = stack.pop()!;
    if (visited.has(curId)) continue;
    visited.add(curId);
    const cur = nodes[curId];
    if (!cur) continue;
    if (cur.childrenIds.length > 0) {
      next[curId] = collapsed;
      for (let i = 0; i < cur.childrenIds.length; i++) {
        stack.push(cur.childrenIds[i]);
      }
    }
  }
  return next;
}
