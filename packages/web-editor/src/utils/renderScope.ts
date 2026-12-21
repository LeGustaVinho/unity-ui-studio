import type { UINode } from '@unity-ui-studio/schema';

export interface NodeRenderScope {
  /** Nodes whose own graphics (Image / RawImage / TMP_Text) should be painted */
  paintIds: ReadonlySet<string>;
  /** Nodes that must be traversed (paintIds + their structural ancestors up to root) */
  traverseIds: ReadonlySet<string>;
}

/**
 * Builds a deterministic render scope for exporting one or more UI nodes (and all
 * of their descendants) while preserving ancestor layout transforms, CanvasGroup
 * alpha, and Mask/RectMask2D/SoftMask clipping without painting ancestor visuals.
 */
export function buildNodeRenderScope(
  targetNodeIds: readonly string[],
  nodes: Record<string, UINode>,
  rootNodeId: string
): NodeRenderScope | null {
  const paintIds = new Set<string>();
  const traverseIds = new Set<string>();

  const collectSubtree = (nodeId: string) => {
    if (paintIds.has(nodeId)) return;
    const node = nodes[nodeId];
    if (!node) return;
    paintIds.add(nodeId);
    traverseIds.add(nodeId);
    for (let i = 0; i < node.childrenIds.length; i++) {
      collectSubtree(node.childrenIds[i]);
    }
  };

  for (const rawId of targetNodeIds) {
    const id = rawId.trim();
    if (!id || !nodes[id]) continue;
    collectSubtree(id);

    // Walk ancestor chain up to root so transforms, CanvasGroup alpha & masks are preserved
    let cur: string | null = nodes[id].parentId;
    let guard = 0;
    while (cur && guard++ < 512) {
      if (traverseIds.has(cur) && !paintIds.has(cur)) {
        // Already walked this ancestor chain
        break;
      }
      traverseIds.add(cur);
      if (cur === rootNodeId) break;
      cur = nodes[cur]?.parentId ?? null;
    }
  }

  if (paintIds.size === 0) return null;
  traverseIds.add(rootNodeId);
  return { paintIds, traverseIds };
}
