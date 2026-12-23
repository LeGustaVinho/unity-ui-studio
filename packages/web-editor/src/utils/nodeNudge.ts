import { UINode } from '@unity-ui-studio/schema';
import { ComputedRect } from '@unity-ui-studio/layout-engine';
import { isNodeEffectivelyLocked } from './canvasSelection';

export interface NudgeTarget {
  nodeId: string;
  dx: number;
  dy: number;
}

export interface ResolveNudgeTargetsParams {
  selectedNodeIds: string[];
  nodes: Record<string, UINode>;
  layout: Record<string, ComputedRect>;
  editableRootId: string | null;
  isFullScreenLocked: boolean;
  dx: number;
  dy: number;
}

/**
 * Resolves the effective movable targets and per-node `(dx, dy)` delta for
 * keyboard arrow-key nudging in Unity uGUI Y-up space:
 * - Deduplicates selected descendants when an ancestor is also selected
 *   (so moving a parent + child together does not double-shift the child).
 * - Skips locked full-screen Canvas roots and explicitly `locked` nodes.
 * - Zeroes out axes driven by a parent LayoutGroup (`drivenBy.posX` / `posY`),
 *   skipping nodes whose effective delta becomes `(0, 0)`.
 */
export function resolveNudgeTargets({
  selectedNodeIds,
  nodes,
  layout,
  editableRootId,
  isFullScreenLocked,
  dx,
  dy,
}: ResolveNudgeTargetsParams): NudgeTarget[] {
  if ((dx === 0 && dy === 0) || selectedNodeIds.length === 0) {
    return [];
  }

  const movableCandidates: Array<{ nodeId: string; dx: number; dy: number }> = [];
  const movableSet = new Set<string>();

  for (const nodeId of selectedNodeIds) {
    if (movableSet.has(nodeId)) continue;
    const node = nodes[nodeId];
    if (!node) continue;
    if (isFullScreenLocked && editableRootId && nodeId === editableRootId) {
      continue;
    }
    if (isNodeEffectivelyLocked(nodeId, nodes)) continue;

    const computed = layout[nodeId];
    if (!computed) continue;

    const effDx = computed.drivenBy?.posX ? 0 : dx;
    const effDy = computed.drivenBy?.posY ? 0 : dy;
    if (effDx === 0 && effDy === 0) continue;

    movableSet.add(nodeId);
    movableCandidates.push({ nodeId, dx: effDx, dy: effDy });
  }

  const targets: NudgeTarget[] = [];
  for (const item of movableCandidates) {
    // If any movable ancestor of this node is also selected, skip this descendant
    // so moving the ancestor moves the whole subtree once.
    let hasMovableSelectedAncestor = false;
    let curParent = nodes[item.nodeId]?.parentId ?? null;
    let guard = 0;
    while (curParent && guard++ < 128) {
      if (movableSet.has(curParent)) {
        hasMovableSelectedAncestor = true;
        break;
      }
      curParent = nodes[curParent]?.parentId ?? null;
    }
    if (!hasMovableSelectedAncestor) {
      targets.push(item);
    }
  }

  return targets;
}

/**
 * Maps a keyboard arrow key name + Shift modifier to a Unity Y-up delta.
 * Returns null for non-arrow keys.
 */
export function getArrowNudgeDelta(
  key: string,
  shiftKey: boolean
): { dx: number; dy: number } | null {
  const step = shiftKey ? 10 : 1;
  switch (key) {
    case 'ArrowUp':
      return { dx: 0, dy: step };
    case 'ArrowDown':
      return { dx: 0, dy: -step };
    case 'ArrowLeft':
      return { dx: -step, dy: 0 };
    case 'ArrowRight':
      return { dx: step, dy: 0 };
    default:
      return null;
  }
}
