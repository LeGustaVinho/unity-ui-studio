import type { UIStudioProject } from '@unity-ui-studio/schema';
import { resolveScreenAlternativeTree } from '@unity-ui-studio/layout-engine';

export const EDITOR_HIDDEN_STORAGE_KEY = 'uistudio_editor_hidden_nodes_v1';
export const EDITOR_HIDDEN_META_STORAGE_KEY = 'uistudio_editor_hidden_meta_v1';

export type EditorHiddenNodesByView = Record<string, Record<string, true>>;

export function readStoredEditorHiddenTimestamps(): Record<string, number> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(EDITOR_HIDDEN_META_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (k && typeof v === 'number' && Number.isFinite(v)) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function writeStoredEditorHiddenTimestamp(
  projectId: string,
  timestampMs: number
): void {
  if (typeof window === 'undefined' || !projectId) return;
  try {
    const next = readStoredEditorHiddenTimestamps();
    next[projectId] = timestampMs;
    window.localStorage.setItem(
      EDITOR_HIDDEN_META_STORAGE_KEY,
      JSON.stringify(next)
    );
  } catch {
    // Ignore storage errors
  }
}

/**
 * Sanitizes an untrusted JSON payload into a clean `Record<viewKey, Record<nodeId, true>>`,
 * stripping empty view maps and non-boolean/false entries.
 */
export function sanitizeEditorHiddenNodesMap(
  raw: unknown
): EditorHiddenNodesByView {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: EditorHiddenNodesByView = {};
  for (const [viewKey, nodeMap] of Object.entries(
    raw as Record<string, unknown>
  )) {
    if (!viewKey || !nodeMap || typeof nodeMap !== 'object' || Array.isArray(nodeMap)) {
      continue;
    }
    const cleanNodes: Record<string, true> = {};
    let count = 0;
    for (const [nodeId, flag] of Object.entries(
      nodeMap as Record<string, unknown>
    )) {
      if (nodeId && flag === true) {
        cleanNodes[nodeId] = true;
        count++;
      }
    }
    if (count > 0) {
      result[viewKey] = cleanNodes;
    }
  }
  return result;
}

export function readStoredEditorHiddenNodes(): EditorHiddenNodesByView {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(EDITOR_HIDDEN_STORAGE_KEY);
    if (!raw) return {};
    return sanitizeEditorHiddenNodesMap(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function writeStoredEditorHiddenNodes(
  map: EditorHiddenNodesByView
): void {
  if (typeof window === 'undefined') return;
  try {
    const sanitized = sanitizeEditorHiddenNodesMap(map);
    if (Object.keys(sanitized).length === 0) {
      window.localStorage.removeItem(EDITOR_HIDDEN_STORAGE_KEY);
    } else {
      window.localStorage.setItem(
        EDITOR_HIDDEN_STORAGE_KEY,
        JSON.stringify(sanitized)
      );
    }
  } catch {
    // Ignore storage quota / private mode errors
  }
}

/**
 * Extracts only the view entries belonging to a specific project ID.
 */
export function extractProjectHiddenViews(
  all: EditorHiddenNodesByView,
  projectId: string
): EditorHiddenNodesByView {
  const prefix = `${projectId}::`;
  const out: EditorHiddenNodesByView = {};
  for (const [viewKey, nodeMap] of Object.entries(all)) {
    if (!viewKey.startsWith(prefix)) continue;
    const clean: Record<string, true> = {};
    let count = 0;
    for (const [nodeId, flag] of Object.entries(nodeMap)) {
      if (flag === true) {
        clean[nodeId] = true;
        count++;
      }
    }
    if (count > 0) {
      out[viewKey] = clean;
    }
  }
  return out;
}

/**
 * Replaces all views for `projectId` in `all` with `incoming` (keeping other projects intact).
 */
export function mergeProjectHiddenViews(
  all: EditorHiddenNodesByView,
  projectId: string,
  incoming: EditorHiddenNodesByView
): EditorHiddenNodesByView {
  const prefix = `${projectId}::`;
  const next: EditorHiddenNodesByView = {};
  for (const [viewKey, nodeMap] of Object.entries(all)) {
    if (!viewKey.startsWith(prefix)) {
      next[viewKey] = nodeMap;
    }
  }
  const cleanIncoming = sanitizeEditorHiddenNodesMap(incoming);
  for (const [viewKey, nodeMap] of Object.entries(cleanIncoming)) {
    if (viewKey.startsWith(prefix)) {
      next[viewKey] = nodeMap;
    }
  }
  return next;
}

/**
 * Prunes hidden node IDs that no longer exist in `project` (e.g., screens/prefabs/nodes deleted externally),
 * while preserving prefab-instance expanded node IDs (e.g., `instId::innerId`) whose instance root still exists.
 */
export function pruneStaleHiddenNodesForProject(
  all: EditorHiddenNodesByView,
  project: UIStudioProject
): EditorHiddenNodesByView {
  const prefix = `${project.id}::`;
  let changed = false;
  const next: EditorHiddenNodesByView = {};

  for (const [viewKey, nodeMap] of Object.entries(all)) {
    if (!viewKey.startsWith(prefix)) {
      next[viewKey] = nodeMap;
      continue;
    }

    const target = viewKey.slice(prefix.length);
    let validNodes: Record<string, unknown> | null = null;

    if (target.startsWith('prefab:')) {
      const prefabId = target.slice('prefab:'.length);
      const prefab = project.prefabs[prefabId];
      if (prefab) {
        validNodes = prefab.nodes;
      }
    } else if (target.startsWith('screen:')) {
      const rest = target.slice('screen:'.length);
      const sepIdx = rest.indexOf(':');
      const screenId = sepIdx === -1 ? rest : rest.slice(0, sepIdx);
      const altPart = sepIdx === -1 ? 'default' : rest.slice(sepIdx + 1);
      const screen = project.screens[screenId];
      if (screen) {
        if (altPart === 'default') {
          validNodes = screen.nodes;
        } else if (screen.alternatives?.[altPart]) {
          validNodes = resolveScreenAlternativeTree(screen, altPart).nodes;
        }
      }
    }

    if (!validNodes) {
      changed = true;
      continue;
    }

    const pruned: Record<string, true> = {};
    let keptCount = 0;
    for (const [nodeId, flag] of Object.entries(nodeMap)) {
      if (flag !== true) {
        changed = true;
        continue;
      }
      // Keep direct nodes and expanded prefab instance inner nodes (`instRoot::sourceNode`)
      const rootSegment = nodeId.includes('::') ? nodeId.split('::')[0] : nodeId;
      if (nodeId in validNodes || rootSegment in validNodes) {
        pruned[nodeId] = true;
        keptCount++;
      } else {
        changed = true;
      }
    }

    if (keptCount > 0) {
      next[viewKey] = pruned;
    } else if (Object.keys(nodeMap).length > 0) {
      changed = true;
    }
  }

  return changed ? next : all;
}
