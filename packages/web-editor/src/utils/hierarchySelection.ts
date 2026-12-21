export interface ComputeHierarchyRangeSelectionParams {
  /** Currently visible ordered node IDs in the Hierarchy (tree, filtered tree, or flat list) */
  orderedIds: string[];
  /** Currently selected node IDs */
  currentSelectedIds: string[];
  /** Persistent selection anchor (the item originally clicked before Shift+Click) */
  anchorId: string | null;
  /** The node ID the user just Shift+Clicked */
  targetId: string;
  /** True when Ctrl/Cmd is also held (Ctrl+Shift+Click adds the range to existing selection) */
  additive?: boolean;
}

export interface HierarchyRangeSelectionResult {
  selectedIds: string[];
  /** Anchor to preserve for subsequent Shift+Click operations */
  anchorId: string;
}

/**
 * Computes Windows Explorer / Unity Hierarchy Shift+Click range selection:
 * - Resolves the anchor in `orderedIds` (falling back to `currentSelectedIds[0]`, then `targetId`).
 * - Selects every visible row between `anchor` and `targetId` inclusive (works upwards and downwards).
 * - Keeps the original `anchorId` stable across repeated Shift+Clicks.
 * - When `additive` (Ctrl/Cmd+Shift+Click), unions the new range into `currentSelectedIds`.
 */
export function computeHierarchyRangeSelection({
  orderedIds,
  currentSelectedIds,
  anchorId,
  targetId,
  additive = false,
}: ComputeHierarchyRangeSelectionParams): HierarchyRangeSelectionResult {
  const targetIdx = orderedIds.indexOf(targetId);
  if (targetIdx === -1) {
    return {
      selectedIds: [targetId],
      anchorId: targetId,
    };
  }

  const effectiveAnchor =
    (anchorId && orderedIds.includes(anchorId) ? anchorId : null) ??
    (currentSelectedIds.length > 0 && orderedIds.includes(currentSelectedIds[0])
      ? currentSelectedIds[0]
      : null) ??
    targetId;

  const anchorIdx = orderedIds.indexOf(effectiveAnchor);
  if (anchorIdx === -1) {
    return {
      selectedIds: [targetId],
      anchorId: targetId,
    };
  }

  const lo = Math.min(anchorIdx, targetIdx);
  const hi = Math.max(anchorIdx, targetIdx);
  const rangeIds = orderedIds.slice(lo, hi + 1);

  if (!additive) {
    return {
      selectedIds: rangeIds,
      anchorId: effectiveAnchor,
    };
  }

  const merged: string[] = [];
  const seen = new Set<string>();
  for (const id of currentSelectedIds) {
    if (!seen.has(id)) {
      seen.add(id);
      merged.push(id);
    }
  }
  for (const id of rangeIds) {
    if (!seen.has(id)) {
      seen.add(id);
      merged.push(id);
    }
  }

  return {
    selectedIds: merged,
    anchorId: effectiveAnchor,
  };
}
