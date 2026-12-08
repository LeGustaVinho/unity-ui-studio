import type {
  DevicePreset,
  FeatureGroup,
  FontAsset,
  PrefabAsset,
  ScreenAlternative,
  ScreenComment,
  ScreenDocument,
  ScreenTransition,
  SpriteAsset,
  SpriteAtlasAsset,
  UINode,
  UIStudioProject,
} from '@unity-ui-studio/schema';
import { ambiguousRefError, refNotFoundError } from './errors.js';

export function resolveFeatureRef(
  project: UIStudioProject,
  ref: string
): FeatureGroup {
  const needle = ref.trim();
  if (project.features[needle]) {
    return project.features[needle];
  }
  const all = Object.values(project.features);
  const exact = all.filter(
    (f) => f.name.toLowerCase() === needle.toLowerCase()
  );
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) {
    throw ambiguousRefError(
      'Feature',
      ref,
      exact.map((f) => `${f.name} [${f.id}]`)
    );
  }
  throw refNotFoundError(
    'Feature',
    ref,
    all.map((f) => `${f.name} [${f.id}]`)
  );
}

export function resolveScreenRef(
  project: UIStudioProject,
  ref: string
): ScreenDocument {
  const needle = ref.trim();
  if (project.screens[needle]) {
    return project.screens[needle];
  }

  const all = Object.values(project.screens);
  const formatCandidate = (s: ScreenDocument) => {
    const featName = project.features[s.featureId]?.name ?? s.featureId;
    return `${featName}/${s.name} [${s.id}]`;
  };

  // Feature/Screen path syntax
  if (needle.includes('/')) {
    const idx = needle.indexOf('/');
    const featPart = needle.slice(0, idx).trim().toLowerCase();
    const screenPart = needle.slice(idx + 1).trim().toLowerCase();
    const matches = all.filter((s) => {
      const feat = project.features[s.featureId];
      const featMatch =
        s.featureId.toLowerCase() === featPart ||
        feat?.name.toLowerCase() === featPart;
      const screenMatch =
        s.id.toLowerCase() === screenPart ||
        s.name.toLowerCase() === screenPart;
      return featMatch && screenMatch;
    });
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) {
      throw ambiguousRefError('Screen', ref, matches.map(formatCandidate));
    }
  }

  const exact = all.filter(
    (s) => s.name.toLowerCase() === needle.toLowerCase()
  );
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) {
    throw ambiguousRefError('Screen', ref, exact.map(formatCandidate));
  }

  throw refNotFoundError('Screen', ref, all.map(formatCandidate));
}

export function resolveAlternativeRef(
  screen: ScreenDocument,
  ref: string
): ScreenAlternative {
  const needle = ref.trim();
  const alts = screen.alternatives ?? {};
  if (alts[needle]) return alts[needle];

  const all = Object.values(alts);
  const exact = all.filter(
    (a) => a.name.toLowerCase() === needle.toLowerCase()
  );
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) {
    throw ambiguousRefError(
      'Alternative',
      ref,
      exact.map((a) => `${a.name} [${a.id}]`)
    );
  }
  throw refNotFoundError(
    'Alternative',
    ref,
    all.map((a) => `${a.name} [${a.id}]`)
  );
}

export function getScreenTargetNodes(
  screen: ScreenDocument,
  alternativeRef?: string | null
): {
  rootNodeId: string;
  nodes: Record<string, UINode>;
  alternative: ScreenAlternative | null;
} {
  if (!alternativeRef || alternativeRef.toLowerCase() === 'default') {
    return {
      rootNodeId: screen.rootNodeId,
      nodes: screen.nodes,
      alternative: null,
    };
  }
  const alt = resolveAlternativeRef(screen, alternativeRef);
  return {
    rootNodeId: alt.rootNodeId,
    nodes: alt.nodes,
    alternative: alt,
  };
}

/**
 * Computes full hierarchy paths for every node in a tree, adding [index] disambiguators
 * when sibling names collide.
 */
export function buildNodePathIndex(
  rootNodeId: string,
  nodes: Record<string, UINode>
): {
  idToPath: Map<string, string>;
  pathToId: Map<string, string>;
} {
  const idToPath = new Map<string, string>();
  const pathToId = new Map<string, string>();
  const visited = new Set<string>();

  const walk = (nodeId: string, currentPath: string) => {
    if (visited.has(nodeId)) return;
    const node = nodes[nodeId];
    if (!node) return;
    visited.add(nodeId);

    const isRoot = nodeId === rootNodeId;
    idToPath.set(nodeId, isRoot ? node.name : currentPath);
    if (!isRoot && !pathToId.has(currentPath.toLowerCase())) {
      pathToId.set(currentPath.toLowerCase(), nodeId);
    }

    const nameCounts = new Map<string, number>();
    for (const cid of node.childrenIds) {
      const child = nodes[cid];
      if (!child) continue;
      const key = child.name.toLowerCase();
      nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
    }

    const seenIndex = new Map<string, number>();
    for (const cid of node.childrenIds) {
      const child = nodes[cid];
      if (!child) continue;
      const key = child.name.toLowerCase();
      const idx = seenIndex.get(key) ?? 0;
      seenIndex.set(key, idx + 1);

      const baseSeg =
        (nameCounts.get(key) ?? 0) > 1 ? `${child.name}[${idx}]` : child.name;
      const indexedPath = currentPath ? `${currentPath}/${baseSeg}` : baseSeg;
      pathToId.set(indexedPath.toLowerCase(), cid);
      walk(cid, indexedPath);
    }
  };

  walk(rootNodeId, '');
  return { idToPath, pathToId };
}

function parseIndexedSegment(seg: string): { name: string; index: number | null } {
  const m = /^(.*)\[(\d+)\]$/.exec(seg.trim());
  if (m) {
    return { name: m[1].trim(), index: Number(m[2]) };
  }
  return { name: seg.trim(), index: null };
}

/**
 * Resolves a node inside a UINode map by:
 * - exact node ID (including expanded prefab IDs like "inst_1::src_2")
 * - "root" keyword -> rootNodeId
 * - hierarchy path relative to root ("Header/Title", "List/Item[1]/Label") or including root name ("Canvas/Header/Title")
 * - unique node name anywhere in the tree
 */
export function resolveNodeRef(
  rootNodeId: string,
  nodes: Record<string, UINode>,
  ref: string
): UINode {
  const needle = ref.trim();
  if (!needle || needle === '.' || needle.toLowerCase() === 'root') {
    const root = nodes[rootNodeId];
    if (!root) throw refNotFoundError('Node', ref);
    return root;
  }

  if (nodes[needle]) {
    return nodes[needle];
  }

  const { idToPath } = buildNodePathIndex(rootNodeId, nodes);
  const root = nodes[rootNodeId];

  // Try walking path segments
  const rawSegments = needle.split('/').filter((s) => s.length > 0);
  if (rawSegments.length > 0 && root) {
    const tryFrom = (startNode: UINode, segs: string[]): UINode[] => {
      let frontier: UINode[] = [startNode];
      for (const rawSeg of segs) {
        const { name, index } = parseIndexedSegment(rawSeg);
        const next: UINode[] = [];
        for (const parent of frontier) {
          const matchingChildren = parent.childrenIds
            .map((cid) => nodes[cid])
            .filter(
              (c): c is UINode =>
                Boolean(c) && c.name.toLowerCase() === name.toLowerCase()
            );
          if (index !== null) {
            if (matchingChildren[index]) next.push(matchingChildren[index]);
          } else {
            next.push(...matchingChildren);
          }
        }
        frontier = next;
        if (frontier.length === 0) break;
      }
      return frontier;
    };

    // Case 1: path starts with root name (e.g. "Canvas/Header/Title")
    if (
      rawSegments[0].toLowerCase() === root.name.toLowerCase() &&
      rawSegments.length === 1
    ) {
      return root;
    }
    const candidatesFromRoot =
      rawSegments[0].toLowerCase() === root.name.toLowerCase()
        ? tryFrom(root, rawSegments.slice(1))
        : [];
    const candidatesRelative = tryFrom(root, rawSegments);
    const pathMatches =
      candidatesRelative.length > 0 ? candidatesRelative : candidatesFromRoot;

    if (pathMatches.length === 1) return pathMatches[0];
    if (pathMatches.length > 1) {
      throw ambiguousRefError(
        'Node',
        ref,
        pathMatches.map((n) => `${idToPath.get(n.id) ?? n.name} [${n.id}]`)
      );
    }
  }

  // Fallback: match unique name anywhere in the tree
  if (!needle.includes('/')) {
    const allNodes = Object.values(nodes);
    const exactName = allNodes.filter(
      (n) => n.name.toLowerCase() === needle.toLowerCase()
    );
    if (exactName.length === 1) return exactName[0];
    if (exactName.length > 1) {
      throw ambiguousRefError(
        'Node',
        ref,
        exactName.map((n) => `${idToPath.get(n.id) ?? n.name} [${n.id}]`)
      );
    }
  }

  const available = Object.values(nodes).map(
    (n) => `${idToPath.get(n.id) ?? n.name} [${n.id}]`
  );
  throw refNotFoundError('Node', ref, available);
}

export function resolveTemplateRef(
  project: UIStudioProject,
  ref: string
): PrefabAsset {
  const needle = ref.trim();
  if (project.prefabs[needle]) return project.prefabs[needle];

  const all = Object.values(project.prefabs);
  const byGuidOrPath = all.filter(
    (p) =>
      p.unityPrefabGuid === needle ||
      p.unityAssetPath?.toLowerCase() === needle.toLowerCase()
  );
  if (byGuidOrPath.length === 1) return byGuidOrPath[0];

  const exact = all.filter(
    (p) => p.name.toLowerCase() === needle.toLowerCase()
  );
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) {
    throw ambiguousRefError(
      'Template',
      ref,
      exact.map((p) => `${p.name} [${p.id}]`)
    );
  }
  throw refNotFoundError(
    'Template',
    ref,
    all.map((p) => `${p.name} [${p.id}]`)
  );
}

export function resolveSpriteRef(
  project: UIStudioProject,
  ref: string
): SpriteAsset {
  const needle = ref.trim();
  if (project.assets.sprites[needle]) return project.assets.sprites[needle];

  const all = Object.values(project.assets.sprites);
  const byGuidOrPath = all.filter(
    (s) =>
      s.unityGuid === needle ||
      s.unityAssetPath?.toLowerCase() === needle.toLowerCase() ||
      s.path.toLowerCase() === needle.toLowerCase()
  );
  if (byGuidOrPath.length === 1) return byGuidOrPath[0];

  const exact = all.filter(
    (s) => s.name.toLowerCase() === needle.toLowerCase()
  );
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) {
    throw ambiguousRefError(
      'Sprite',
      ref,
      exact.map((s) => `${s.name} [${s.id}]`)
    );
  }
  throw refNotFoundError(
    'Sprite',
    ref,
    all.map((s) => `${s.name} [${s.id}]`)
  );
}

export function resolveFontRef(
  project: UIStudioProject,
  ref: string
): FontAsset {
  const needle = ref.trim();
  if (project.assets.fonts[needle]) return project.assets.fonts[needle];

  const all = Object.values(project.assets.fonts);
  const exact = all.filter(
    (f) =>
      f.name.toLowerCase() === needle.toLowerCase() ||
      f.familyName.toLowerCase() === needle.toLowerCase() ||
      f.unityFontGuid === needle ||
      f.unityTmpFontAssetGuid === needle
  );
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) {
    throw ambiguousRefError(
      'Font',
      ref,
      exact.map((f) => `${f.name} [${f.id}]`)
    );
  }
  throw refNotFoundError(
    'Font',
    ref,
    all.map((f) => `${f.name} [${f.id}]`)
  );
}

export function resolveAtlasRef(
  project: UIStudioProject,
  ref: string
): SpriteAtlasAsset {
  const needle = ref.trim();
  const map = project.assets.spriteAtlases ?? {};
  if (map[needle]) return map[needle];
  const all = Object.values(map);
  const exact = all.filter(
    (a) =>
      a.name.toLowerCase() === needle.toLowerCase() || a.unityGuid === needle
  );
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) {
    throw ambiguousRefError(
      'SpriteAtlas',
      ref,
      exact.map((a) => `${a.name} [${a.id}]`)
    );
  }
  throw refNotFoundError(
    'SpriteAtlas',
    ref,
    all.map((a) => `${a.name} [${a.id}]`)
  );
}

export function resolveDevicePresetRef(
  project: UIStudioProject,
  ref?: string
): DevicePreset {
  if (!ref) {
    return (
      project.devicePresets.find((p) => p.id === project.activeDevicePresetId) ??
      project.devicePresets[0]
    );
  }
  const needle = ref.trim();
  const dimMatch = /^(\d+)\s*[xX×]\s*(\d+)$/.exec(needle);
  if (dimMatch) {
    const w = Number(dimMatch[1]);
    const h = Number(dimMatch[2]);
    return {
      id: `custom-${w}x${h}`,
      name: `Custom (${w}×${h})`,
      width: w,
      height: h,
      dpi: 96,
      category: 'custom',
    };
  }
  const exact = project.devicePresets.find(
    (p) =>
      p.id.toLowerCase() === needle.toLowerCase() ||
      p.name.toLowerCase() === needle.toLowerCase()
  );
  if (exact) return exact;
  throw refNotFoundError(
    'DevicePreset',
    ref,
    project.devicePresets.map((p) => `${p.id} (${p.width}x${p.height})`)
  );
}

export function resolveTransitionRef(
  project: UIStudioProject,
  ref: string
): ScreenTransition {
  const needle = ref.trim();
  if (project.transitions[needle]) return project.transitions[needle];
  throw refNotFoundError(
    'Transition',
    ref,
    Object.values(project.transitions).map(
      (t) => `${t.id} (${t.sourceScreenId}:${t.sourceButtonNodeId} -> ${t.action})`
    )
  );
}

export function resolveCommentRef(
  screen: ScreenDocument,
  ref: string
): ScreenComment {
  const needle = ref.trim();
  const list = screen.comments ?? [];
  const byId = list.find((c) => c.id === needle);
  if (byId) return byId;
  const numMatch = /^#?(\d+)$/.exec(needle);
  if (numMatch) {
    const num = Number(numMatch[1]);
    const byNum = list.find((c) => c.number === num);
    if (byNum) return byNum;
  }
  throw refNotFoundError(
    'Comment',
    ref,
    list.map((c) => `#${c.number} [${c.id}] ${c.body.slice(0, 40)}`)
  );
}
