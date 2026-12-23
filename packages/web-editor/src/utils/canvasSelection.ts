import { UINode } from '@unity-ui-studio/schema';

export interface ResolvePointerTargetParams {
  clickedId: string;
  selectedNodeIds: string[];
  nodes: Record<string, UINode>;
  instanceOwnership: Record<
    string,
    { instanceRootId: string; isInstanceRoot: boolean }
  >;
  editableRootId: string | null;
  deepSelect?: boolean;
}

/**
 * Returns true if the node itself or any of its ancestors has `locked === true`.
 * Locked subtrees cannot be clicked or selected directly from the Canvas (only via Hierarchy).
 */
export function isNodeEffectivelyLocked(
  nodeId: string,
  nodes: Record<string, UINode>
): boolean {
  let cur: string | null = nodeId;
  let guard = 0;
  while (cur && guard++ < 128) {
    const node: UINode | undefined = nodes[cur];
    if (!node) break;
    if (node.locked) return true;
    cur = node.parentId ?? null;
  }
  return false;
}

/**
 * Resolves which UINode should be targeted on canvas pointer-down:
 * - Locked nodes (and descendants of locked ancestors) are never selectable via Canvas -> returns `null`.
 * - Ctrl/Cmd+Click (`deepSelect`) always targets the exact clicked node.
 * - If the clicked node itself is already selected, keep it.
 * - If an ancestor of the clicked node (other than the root canvas/popup frame)
 *   is already selected, keep that selected ancestor so dragging moves the
 *   selected parent container instead of stealing selection to a child.
 * - Otherwise, if clicking inside an unselected Prefab Instance, select the
 *   Prefab Instance root first (double-click or Ctrl+Click drills into children).
 */
export function resolvePointerTargetNodeId({
  clickedId,
  selectedNodeIds,
  nodes,
  instanceOwnership,
  editableRootId,
  deepSelect = false,
}: ResolvePointerTargetParams): string | null {
  if (isNodeEffectivelyLocked(clickedId, nodes)) {
    return null;
  }

  if (deepSelect) {
    return clickedId;
  }

  if (selectedNodeIds.includes(clickedId)) {
    return clickedId;
  }

  if (selectedNodeIds.length > 0) {
    const selectedSet = new Set(selectedNodeIds);
    let cur = nodes[clickedId]?.parentId ?? null;
    while (cur) {
      if (
        cur !== editableRootId &&
        selectedSet.has(cur) &&
        !isNodeEffectivelyLocked(cur, nodes)
      ) {
        return cur;
      }
      cur = nodes[cur]?.parentId ?? null;
    }
  }

  const ownership = instanceOwnership[clickedId];
  if (
    ownership &&
    !ownership.isInstanceRoot &&
    !selectedNodeIds.includes(ownership.instanceRootId)
  ) {
    if (isNodeEffectivelyLocked(ownership.instanceRootId, nodes)) {
      return null;
    }
    return ownership.instanceRootId;
  }

  return clickedId;
}
