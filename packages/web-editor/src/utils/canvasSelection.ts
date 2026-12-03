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
 * Resolves which UINode should be targeted on canvas pointer-down:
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
}: ResolvePointerTargetParams): string {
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
      if (cur !== editableRootId && selectedSet.has(cur)) {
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
    return ownership.instanceRootId;
  }

  return clickedId;
}
