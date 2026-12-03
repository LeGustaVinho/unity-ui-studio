export interface AssetFolderNode<T> {
  id: string;
  name: string;
  fullPath: string;
  subfolders: AssetFolderNode<T>[];
  items: T[];
  totalCount: number;
}

/**
 * Extracts normalized directory segments from an asset's Unity path or local path.
 * Strips leading "Assets/" so Unity hierarchies display cleanly without a redundant root.
 */
export function extractFolderSegments(
  unityAssetPath?: string,
  fallbackPath?: string,
  localFallbackLabel = 'Local'
): string[] {
  const raw = (unityAssetPath || fallbackPath || '').replace(/\\/g, '/').trim();
  if (!raw) return [localFallbackLabel];

  const parts = raw.split('/').filter(Boolean);
  if (parts.length <= 1) return [localFallbackLabel];

  // Drop filename
  const dirs = parts.slice(0, -1);

  // Local Studio uploads live under assets/sprites or assets/fonts
  if (
    dirs.length >= 2 &&
    dirs[0].toLowerCase() === 'assets' &&
    (dirs[1].toLowerCase() === 'sprites' || dirs[1].toLowerCase() === 'fonts') &&
    !unityAssetPath
  ) {
    return [localFallbackLabel];
  }

  // Strip leading "Assets" from Unity project paths
  if (dirs.length > 0 && dirs[0].toLowerCase() === 'assets') {
    dirs.shift();
  }

  return dirs.length > 0 ? dirs : [localFallbackLabel];
}

interface MutableNode<T> {
  name: string;
  fullPath: string;
  children: Map<string, MutableNode<T>>;
  items: T[];
}

function finalizeNode<T>(node: MutableNode<T>): AssetFolderNode<T> {
  const subfolders = Array.from(node.children.values())
    .map(finalizeNode)
    .sort((a, b) => a.name.localeCompare(b.name));

  // Compact single-child empty chains (VS Code / Unity style) to avoid deep empty nesting
  if (node.items.length === 0 && subfolders.length === 1) {
    const only = subfolders[0];
    return {
      ...only,
      id: only.fullPath,
      name: `${node.name}/${only.name}`,
    };
  }

  const totalCount =
    node.items.length + subfolders.reduce((acc, s) => acc + s.totalCount, 0);

  return {
    id: node.fullPath,
    name: node.name,
    fullPath: node.fullPath,
    subfolders,
    items: node.items,
    totalCount,
  };
}

/**
 * Groups an array of assets into a sorted, compacted folder tree.
 */
export function buildAssetFolderTree<T>(
  items: T[],
  getSegments: (item: T) => string[]
): AssetFolderNode<T>[] {
  const roots = new Map<string, MutableNode<T>>();

  for (const item of items) {
    const segments = getSegments(item);
    const safeSegments = segments.length > 0 ? segments : ['Root'];
    let currentMap = roots;
    let currentPath = '';
    let targetNode: MutableNode<T> | null = null;

    for (const seg of safeSegments) {
      currentPath = currentPath ? `${currentPath}/${seg}` : seg;
      let existing = currentMap.get(seg);
      if (!existing) {
        existing = {
          name: seg,
          fullPath: currentPath,
          children: new Map(),
          items: [],
        };
        currentMap.set(seg, existing);
      }
      targetNode = existing;
      currentMap = existing.children;
    }

    if (targetNode) {
      targetNode.items.push(item);
    }
  }

  return Array.from(roots.values())
    .map(finalizeNode)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function collectAllFolderIds<T>(nodes: AssetFolderNode<T>[]): string[] {
  const ids: string[] = [];
  const walk = (list: AssetFolderNode<T>[]) => {
    for (const n of list) {
      ids.push(n.id);
      walk(n.subfolders);
    }
  };
  walk(nodes);
  return ids;
}
