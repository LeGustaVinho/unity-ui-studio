import {
  FeatureGroup,
  FontAsset,
  makeAssetFavoriteKey,
  ScreenAlternative,
  ScreenDocument,
  ScreenKind,
  SpriteAsset,
  SpriteAtlasAsset,
  UIComponentType,
  UINode,
} from '@unity-ui-studio/schema';
import { extractFolderSegments } from './assetFolders';
import {
  AssetSourceFilter,
  AssetUsageFilter,
  AssetUsageIndex,
  buildSpriteToAtlasesMap,
  classifySpriteVisualRoles,
  FontFormatFilter,
  getFontStyleHints,
  getSpriteShape,
  getSpriteSizeTier,
  hasNineSliceBorder,
  isPsdAtlas,
  matchesAssetQuery,
  SpriteShapeFilter,
  SpriteSizeTier,
  SpriteVisualRole,
} from './assetSearch';

export {
  buildSpriteToAtlasesMap,
  hasNineSliceBorder,
  isPsdAtlas,
  type AssetSourceFilter,
  type FontFormatFilter,
};

// ---------------------------------------------------------------------------
// Sprite Helpers, Filtering & Sorting
// ---------------------------------------------------------------------------

export type SpriteSortMode =
  | 'most-used'
  | 'favorites-first'
  | 'recent'
  | 'name-asc'
  | 'name-desc'
  | 'size-desc'
  | 'size-asc';

export interface SpriteFilterOptions {
  query?: string;
  /** 'all' | 'unpacked' | specific atlasId */
  atlasFilter?: string;
  onlyFavorites?: boolean;
  onlyNineSlice?: boolean;
  sourceFilter?: AssetSourceFilter;
  usageFilter?: AssetUsageFilter;
  visualRole?: SpriteVisualRole | 'all';
  shapeFilter?: SpriteShapeFilter;
  sizeTier?: SpriteSizeTier;
  usageIndex?: AssetUsageIndex;
  sortMode?: SpriteSortMode;
  favoriteKeys?: Set<string>;
  recentIds?: string[];
  atlases?: SpriteAtlasAsset[];
}

export function getSpriteFolderPath(sprite: SpriteAsset): string {
  return extractFolderSegments(sprite.unityAssetPath, sprite.path, 'Local').join(
    '/'
  );
}

export function filterAndSortSprites(
  sprites: SpriteAsset[],
  options: SpriteFilterOptions = {}
): SpriteAsset[] {
  const {
    query = '',
    atlasFilter = 'all',
    onlyFavorites = false,
    onlyNineSlice = false,
    sourceFilter = 'all',
    usageFilter = 'all',
    visualRole = 'all',
    shapeFilter = 'all',
    sizeTier = 'all',
    usageIndex,
    sortMode = 'favorites-first',
    favoriteKeys,
    recentIds = [],
    atlases = [],
  } = options;

  const spriteToAtlases = buildSpriteToAtlasesMap(atlases);

  let pool: SpriteAsset[] = sprites;

  // Atlas filter
  if (atlasFilter === 'unpacked') {
    pool = pool.filter((sp) => !spriteToAtlases.has(sp.id));
  } else if (atlasFilter && atlasFilter !== 'all') {
    const targetAtlas = atlases.find((a) => a.id === atlasFilter);
    if (targetAtlas) {
      const byId = new Map(sprites.map((s) => [s.id, s]));
      const ordered: SpriteAsset[] = [];
      for (const sid of targetAtlas.spriteIds) {
        const sp = byId.get(sid);
        if (sp) ordered.push(sp);
      }
      pool = ordered;
    } else {
      pool = [];
    }
  }

  const hasQuery = query.trim().length > 0;

  const filtered = pool.filter((sp) => {
    if (onlyFavorites) {
      const key = makeAssetFavoriteKey('sprite', sp.id);
      if (!favoriteKeys?.has(key)) return false;
    }
    if (onlyNineSlice && !hasNineSliceBorder(sp)) {
      return false;
    }
    if (sourceFilter !== 'all' && sp.source !== sourceFilter) {
      return false;
    }
    if (usageFilter !== 'all' && usageIndex) {
      const projCount = usageIndex.spriteProjectCount.get(sp.id) ?? 0;
      const scrCount = usageIndex.spriteScreenCount.get(sp.id) ?? 0;
      if (usageFilter === 'used-project' && projCount === 0) return false;
      if (usageFilter === 'used-screen' && scrCount === 0) return false;
      if (usageFilter === 'unused' && projCount > 0) return false;
    }
    if (shapeFilter !== 'all' && getSpriteShape(sp) !== shapeFilter) {
      return false;
    }
    if (sizeTier !== 'all' && getSpriteSizeTier(sp) !== sizeTier) {
      return false;
    }
    const roles =
      visualRole !== 'all' || hasQuery
        ? classifySpriteVisualRoles(sp)
        : undefined;
    if (visualRole !== 'all' && roles && !roles.includes(visualRole)) {
      return false;
    }
    if (hasQuery) {
      const owningAtlases = spriteToAtlases.get(sp.id) ?? [];
      const res = matchesAssetQuery(query, {
        name: sp.name,
        folderPath: sp.unityAssetPath ?? sp.path,
        atlasNames: owningAtlases.map((a) => a.name),
        extraTerms: [
          sp.unitySpriteName ?? '',
          `${sp.width}x${sp.height}`,
          hasNineSliceBorder(sp) ? '9slice nineslice sliced' : '',
        ],
        roles,
      });
      if (!res.matched) return false;
    }
    return true;
  });

  const recentRank = new Map<string, number>();
  recentIds.forEach((id, idx) => recentRank.set(id, idx));

  const area = (sp: SpriteAsset) => (sp.width || 0) * (sp.height || 0);
  const isFav = (sp: SpriteAsset) =>
    favoriteKeys?.has(makeAssetFavoriteKey('sprite', sp.id)) ?? false;

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    if (sortMode === 'most-used' && usageIndex) {
      const ua = usageIndex.spriteProjectCount.get(a.id) ?? 0;
      const ub = usageIndex.spriteProjectCount.get(b.id) ?? 0;
      if (ub !== ua) return ub - ua;
      const sa = usageIndex.spriteScreenCount.get(a.id) ?? 0;
      const sb = usageIndex.spriteScreenCount.get(b.id) ?? 0;
      if (sb !== sa) return sb - sa;
      return a.name.localeCompare(b.name);
    }
    if (sortMode === 'favorites-first') {
      const fa = isFav(a) ? 0 : 1;
      const fb = isFav(b) ? 0 : 1;
      if (fa !== fb) return fa - fb;
      return a.name.localeCompare(b.name);
    }
    if (sortMode === 'recent') {
      const ra = recentRank.has(a.id) ? recentRank.get(a.id)! : Number.MAX_SAFE_INTEGER;
      const rb = recentRank.has(b.id) ? recentRank.get(b.id)! : Number.MAX_SAFE_INTEGER;
      if (ra !== rb) return ra - rb;
      return a.name.localeCompare(b.name);
    }
    if (sortMode === 'name-desc') {
      return b.name.localeCompare(a.name);
    }
    if (sortMode === 'size-desc') {
      const diff = area(b) - area(a);
      return diff !== 0 ? diff : a.name.localeCompare(b.name);
    }
    if (sortMode === 'size-asc') {
      const diff = area(a) - area(b);
      return diff !== 0 ? diff : a.name.localeCompare(b.name);
    }
    return a.name.localeCompare(b.name);
  });

  return sorted;
}

// ---------------------------------------------------------------------------
// Font Filtering & Sorting
// ---------------------------------------------------------------------------

export interface FontFilterOptions {
  query?: string;
  onlyFavorites?: boolean;
  formatFilter?: FontFormatFilter;
  sourceFilter?: AssetSourceFilter;
  usageFilter?: AssetUsageFilter;
  usageIndex?: AssetUsageIndex;
  sortMode?: 'favorites-first' | 'most-used' | 'name-asc';
  favoriteKeys?: Set<string>;
}

export function filterAndSortFonts(
  fonts: FontAsset[],
  options: FontFilterOptions = {}
): FontAsset[] {
  const {
    query = '',
    onlyFavorites = false,
    formatFilter = 'all',
    sourceFilter = 'all',
    usageFilter = 'all',
    usageIndex,
    sortMode = 'favorites-first',
    favoriteKeys,
  } = options;

  const hasQuery = query.trim().length > 0;

  const filtered = fonts.filter((f) => {
    if (onlyFavorites) {
      if (!favoriteKeys?.has(makeAssetFavoriteKey('font', f.id))) return false;
    }
    if (formatFilter !== 'all' && f.format !== formatFilter) {
      return false;
    }
    if (sourceFilter !== 'all' && f.source !== sourceFilter) {
      return false;
    }
    if (usageFilter !== 'all' && usageIndex) {
      const projCount = usageIndex.fontProjectCount.get(f.id) ?? 0;
      const scrCount = usageIndex.fontScreenCount.get(f.id) ?? 0;
      if (usageFilter === 'used-project' && projCount === 0) return false;
      if (usageFilter === 'used-screen' && scrCount === 0) return false;
      if (usageFilter === 'unused' && projCount > 0) return false;
    }
    if (hasQuery) {
      const res = matchesAssetQuery(query, {
        name: f.name,
        folderPath: f.unityAssetPath ?? f.path,
        extraTerms: [f.familyName, f.format, ...getFontStyleHints(f)],
      });
      if (!res.matched) return false;
    }
    return true;
  });

  const isFav = (f: FontAsset) =>
    favoriteKeys?.has(makeAssetFavoriteKey('font', f.id)) ?? false;

  return [...filtered].sort((a, b) => {
    if (sortMode === 'most-used' && usageIndex) {
      const ua = usageIndex.fontProjectCount.get(a.id) ?? 0;
      const ub = usageIndex.fontProjectCount.get(b.id) ?? 0;
      if (ub !== ua) return ub - ua;
      return a.name.localeCompare(b.name);
    }
    if (sortMode === 'favorites-first') {
      const fa = isFav(a) ? 0 : 1;
      const fb = isFav(b) ? 0 : 1;
      if (fa !== fb) return fa - fb;
    }
    return a.name.localeCompare(b.name);
  });
}

// ---------------------------------------------------------------------------
// Hierarchy Node Picker Utilities
// ---------------------------------------------------------------------------

export type NodeRelation = 'child' | 'self' | 'sibling' | 'ancestor' | 'other';

export interface NodePickerEntry {
  node: UINode;
  /** Full ancestor path excluding self (e.g. "Canvas / Panel / Viewport") */
  parentPath: string;
  /** Full path including self (e.g. "Canvas / Panel / Viewport / Content") */
  fullPath: string;
  depth: number;
  relation: NodeRelation;
  componentTypes: UIComponentType[];
  matchesPreferred: boolean;
}

export interface NodePickerBuildOptions {
  allNodes: Record<string, UINode>;
  currentNodeId: string;
  requiredComponent?: UIComponentType;
  preferredComponents?: UIComponentType[];
}

export function getNodeHierarchyPath(
  allNodes: Record<string, UINode>,
  nodeId: string
): { parentPath: string; fullPath: string; depth: number } {
  const chain: string[] = [];
  const visited = new Set<string>();
  let cur: UINode | undefined = allNodes[nodeId];
  let guard = 0;

  while (cur && !visited.has(cur.id) && guard++ < 64) {
    visited.add(cur.id);
    chain.push(cur.name);
    cur = cur.parentId ? allNodes[cur.parentId] : undefined;
  }

  chain.reverse();
  const fullPath = chain.join(' / ');
  const parentPath = chain.length > 1 ? chain.slice(0, -1).join(' / ') : '';
  return {
    parentPath,
    fullPath,
    depth: Math.max(0, chain.length - 1),
  };
}

export function buildNodePickerEntries(
  options: NodePickerBuildOptions
): NodePickerEntry[] {
  const { allNodes, currentNodeId, requiredComponent, preferredComponents = [] } =
    options;

  const selfNode = allNodes[currentNodeId];
  const descendantIds = new Set<string>();
  const ancestorIds = new Set<string>();
  const siblingIds = new Set<string>();

  // Collect all descendants of currentNodeId using O(N) index-pointer BFS (no O(N^2) Array.shift!)
  if (selfNode) {
    const queue = [...selfNode.childrenIds];
    let head = 0;
    let guard = 0;
    while (head < queue.length && guard++ < 50000) {
      const cid = queue[head++];
      if (descendantIds.has(cid)) continue;
      descendantIds.add(cid);
      const child = allNodes[cid];
      if (child?.childrenIds?.length) {
        for (let i = 0; i < child.childrenIds.length; i++) {
          queue.push(child.childrenIds[i]);
        }
      }
    }

    // Collect ancestors
    let ancId = selfNode.parentId;
    let ancGuard = 0;
    while (ancId && !ancestorIds.has(ancId) && ancGuard++ < 64) {
      ancestorIds.add(ancId);
      ancId = allNodes[ancId]?.parentId ?? null;
    }

    // Collect siblings
    const parent = selfNode.parentId ? allNodes[selfNode.parentId] : undefined;
    if (parent) {
      for (const sid of parent.childrenIds) {
        if (sid !== currentNodeId) siblingIds.add(sid);
      }
    }
  }

  // O(N) memoized hierarchy path builder (avoids N separate root walks)
  const pathCache = new Map<string, { parentPath: string; fullPath: string; depth: number }>();
  const visiting = new Set<string>();
  const resolvePathFast = (
    nodeId: string
  ): { parentPath: string; fullPath: string; depth: number } => {
    const hit = pathCache.get(nodeId);
    if (hit) return hit;
    const node = allNodes[nodeId];
    if (!node || visiting.has(nodeId)) {
      return { parentPath: '', fullPath: '', depth: 0 };
    }
    visiting.add(nodeId);
    let res: { parentPath: string; fullPath: string; depth: number };
    if (node.parentId && allNodes[node.parentId] && !visiting.has(node.parentId)) {
      const p = resolvePathFast(node.parentId);
      res = {
        parentPath: p.fullPath,
        fullPath: p.fullPath ? `${p.fullPath} / ${node.name}` : node.name,
        depth: p.depth + 1,
      };
    } else {
      res = { parentPath: '', fullPath: node.name, depth: 0 };
    }
    visiting.delete(nodeId);
    pathCache.set(nodeId, res);
    return res;
  };

  const preferredSet = new Set(preferredComponents);
  const entries: NodePickerEntry[] = [];

  for (const node of Object.values(allNodes)) {
    const componentTypes = node.components.map((c) => c.type);
    if (requiredComponent && !componentTypes.includes(requiredComponent)) {
      continue;
    }

    let relation: NodeRelation = 'other';
    if (node.id === currentNodeId) relation = 'self';
    else if (descendantIds.has(node.id)) relation = 'child';
    else if (siblingIds.has(node.id)) relation = 'sibling';
    else if (ancestorIds.has(node.id)) relation = 'ancestor';

    const { parentPath, fullPath, depth } = resolvePathFast(node.id);
    const matchesPreferred =
      preferredSet.size > 0 && componentTypes.some((t) => preferredSet.has(t));

    entries.push({
      node,
      parentPath,
      fullPath,
      depth,
      relation,
      componentTypes,
      matchesPreferred,
    });
  }

  const relationOrder: Record<NodeRelation, number> = {
    child: 0,
    sibling: 1,
    self: 2,
    ancestor: 3,
    other: 4,
  };

  entries.sort((a, b) => {
    if (a.matchesPreferred !== b.matchesPreferred) {
      return a.matchesPreferred ? -1 : 1;
    }
    const relDiff = relationOrder[a.relation] - relationOrder[b.relation];
    if (relDiff !== 0) return relDiff;
    if (a.depth !== b.depth) return a.depth - b.depth;
    return a.node.name.localeCompare(b.node.name);
  });

  return entries;
}

export function filterNodePickerEntries(
  entries: NodePickerEntry[],
  query: string,
  onlyPreferred = false
): NodePickerEntry[] {
  const normalized = query.trim().toLowerCase();
  const tokens = normalized ? normalized.split(/\s+/).filter(Boolean) : [];

  return entries.filter((entry) => {
    if (onlyPreferred && !entry.matchesPreferred) return false;
    if (tokens.length === 0) return true;
    const haystack = [
      entry.node.name,
      entry.fullPath,
      ...entry.componentTypes,
    ]
      .join(' ')
      .toLowerCase();
    return tokens.every((tok) => haystack.includes(tok));
  });
}

// ---------------------------------------------------------------------------
// Screen / Popup Picker Utilities
// ---------------------------------------------------------------------------

export interface ScreenPickerGroup {
  featureId: string;
  featureName: string;
  featureColor: string;
  screens: ScreenDocument[];
}

export interface ScreenPickerBuildOptions {
  screens: Record<string, ScreenDocument>;
  features: Record<string, FeatureGroup>;
  featureOrder: string[];
  kindFilter?: ScreenKind | 'all';
  excludeScreenId?: string | null;
  query?: string;
  /** When true, search query tokens also match against a screen's alternatives/states */
  matchAlternatives?: boolean;
}

export function getOrderedScreenAlternatives(
  screen: ScreenDocument | null | undefined
): ScreenAlternative[] {
  if (!screen?.alternatives) return [];
  const order = screen.alternativeOrder ?? Object.keys(screen.alternatives);
  const seen = new Set<string>();
  const result: ScreenAlternative[] = [];
  for (const id of order) {
    const alt = screen.alternatives[id];
    if (alt && !seen.has(id)) {
      seen.add(id);
      result.push(alt);
    }
  }
  for (const [id, alt] of Object.entries(screen.alternatives)) {
    if (alt && !seen.has(id)) {
      seen.add(id);
      result.push(alt);
    }
  }
  return result;
}

export function buildScreenPickerGroups(
  options: ScreenPickerBuildOptions
): ScreenPickerGroup[] {
  const {
    screens,
    features,
    featureOrder,
    kindFilter = 'all',
    excludeScreenId = null,
    query = '',
    matchAlternatives = false,
  } = options;

  const normalized = query.trim().toLowerCase();
  const tokens = normalized ? normalized.split(/\s+/).filter(Boolean) : [];

  const screenMatchesTokens = (sc: ScreenDocument, featureName?: string): boolean => {
    if (tokens.length === 0) return true;
    const baseHay = `${sc.name} ${featureName ?? ''} ${sc.kind}`.toLowerCase();
    if (tokens.every((t) => baseHay.includes(t))) return true;
    if (!matchAlternatives) return false;
    const alts = getOrderedScreenAlternatives(sc);
    return alts.some((alt) => {
      const altHay = `${baseHay} ${alt.name} ${alt.kind}`.toLowerCase();
      return tokens.every((t) => altHay.includes(t));
    });
  };

  const featureOrderSet = new Set(featureOrder);
  const orderedFeatureIds = [
    ...featureOrder.filter((fid) => Boolean(features[fid])),
    ...Object.keys(features).filter((fid) => !featureOrderSet.has(fid)),
  ];

  const groups: ScreenPickerGroup[] = [];
  const placedScreenIds = new Set<string>();

  for (const fid of orderedFeatureIds) {
    const feat = features[fid];
    if (!feat) continue;
    const matched: ScreenDocument[] = [];

    for (const sid of feat.screenIds) {
      const sc = screens[sid];
      if (!sc) continue;
      placedScreenIds.add(sid);
      if (excludeScreenId && sc.id === excludeScreenId) continue;
      if (kindFilter !== 'all' && sc.kind !== kindFilter) continue;
      if (!screenMatchesTokens(sc, feat.name)) continue;
      matched.push(sc);
    }

    if (matched.length > 0) {
      groups.push({
        featureId: feat.id,
        featureName: feat.name,
        featureColor: feat.color,
        screens: matched,
      });
    }
  }

  // Catch any orphaned screens not listed in feature.screenIds
  const orphans: ScreenDocument[] = [];
  for (const sc of Object.values(screens)) {
    if (placedScreenIds.has(sc.id)) continue;
    if (excludeScreenId && sc.id === excludeScreenId) continue;
    if (kindFilter !== 'all' && sc.kind !== kindFilter) continue;
    if (!screenMatchesTokens(sc)) continue;
    orphans.push(sc);
  }
  if (orphans.length > 0) {
    groups.push({
      featureId: '__other__',
      featureName: 'Other',
      featureColor: '#71717a',
      screens: orphans,
    });
  }

  return groups;
}

// ---------------------------------------------------------------------------
// Recent Picked Assets Persistence (per project & kind)
// ---------------------------------------------------------------------------

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // ignore storage restrictions
  }
  return null;
}

export function recentAssetsStorageKey(
  projectId: string,
  kind: 'sprite' | 'font'
): string {
  return `uistudio_recent_assets:${projectId}:${kind}`;
}

export function getRecentPickedIds(
  projectId: string,
  kind: 'sprite' | 'font',
  storage: StorageLike | null = getDefaultStorage()
): string[] {
  if (!storage || !projectId) return [];
  try {
    const raw = storage.getItem(recentAssetsStorageKey(projectId, kind));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === 'string' && v.length > 0);
  } catch {
    return [];
  }
}

export function recordRecentPickedId(
  projectId: string,
  kind: 'sprite' | 'font',
  assetId: string,
  maxItems = 8,
  storage: StorageLike | null = getDefaultStorage()
): string[] {
  if (!assetId) return getRecentPickedIds(projectId, kind, storage);
  const current = getRecentPickedIds(projectId, kind, storage);
  const next = [assetId, ...current.filter((id) => id !== assetId)].slice(
    0,
    Math.max(1, maxItems)
  );
  if (storage && projectId) {
    try {
      storage.setItem(
        recentAssetsStorageKey(projectId, kind),
        JSON.stringify(next)
      );
    } catch {
      // ignore quota/security errors
    }
  }
  return next;
}
