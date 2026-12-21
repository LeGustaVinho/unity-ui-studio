import {
  FontAsset,
  PrefabAsset,
  SpriteAsset,
  TmpTextStyleDefinition,
  UINode,
} from '@unity-ui-studio/schema';
import { detectNodeSpecialFx } from './specialFx';
import { stripTmpRichText } from './tmpRichText';

export type HierarchySearchScope =
  | 'all'
  | 'name'
  | 'content'
  | 'assets'
  | 'components';

export type HierarchyTypeFilter =
  | 'text'
  | 'image'
  | 'interactive'
  | 'layout'
  | 'mask'
  | 'prefab'
  | 'empty';

export type HierarchyStateFilter =
  | 'inactive'
  | 'editorHidden'
  | 'locked'
  | 'specialFx'
  | 'comments'
  | 'altModified'
  | 'missingSprite'
  | 'raycastTarget';

export type HierarchyDisplayMode = 'tree' | 'flat';

export type HierarchyMatchKind =
  | 'name'
  | 'text'
  | 'input'
  | 'dropdown'
  | 'sprite'
  | 'font'
  | 'prefab'
  | 'component'
  | 'comment';

export type NodePrimaryIconKind =
  | 'prefabRoot'
  | 'prefabChild'
  | 'button'
  | 'input'
  | 'scroll'
  | 'interactive'
  | 'text'
  | 'image'
  | 'layout'
  | 'mask'
  | 'empty';

export interface HierarchyFilterState {
  query: string;
  scope: HierarchySearchScope;
  types: HierarchyTypeFilter[];
  states: HierarchyStateFilter[];
}

export interface HierarchyMatchResult {
  nodeId: string;
  /** Primary reason the node matched the text query (null when only facet filters are active) */
  matchKind: HierarchyMatchKind | null;
  /** Human-readable matched snippet (e.g. `"Forge"`, sprite name, component name) */
  matchSnippet: string | null;
  /** Parent breadcrumb path (excluding root if deeper, e.g. `"Footer › Btn_Forge"`) */
  breadcrumb: string;
}

export interface HierarchyFilterCounts {
  total: number;
  types: Record<HierarchyTypeFilter, number>;
  states: Record<HierarchyStateFilter, number>;
}

export interface HierarchySearchContext {
  sprites: Record<string, SpriteAsset>;
  fonts: Record<string, FontAsset>;
  prefabs: Record<string, PrefabAsset>;
  tmpStyles?: Record<string, TmpTextStyleDefinition>;
  instanceOwnership: Record<
    string,
    { instanceRootId: string; prefabId: string; isInstanceRoot: boolean }
  >;
  editorHiddenMap: Record<string, boolean>;
  openCommentsByNodeId: Map<string, number>;
  /** Open comment bodies grouped by nodeId for content search */
  commentBodiesByNodeId?: Map<string, string[]>;
  altOverriddenNodeIds?: ReadonlySet<string>;
  altExtraNodeIds?: ReadonlySet<string>;
}

export interface HierarchyFilterOutput {
  isActive: boolean;
  totalNodes: number;
  matchedIds: Set<string>;
  matchByNodeId: Map<string, HierarchyMatchResult>;
  /** Matched nodes + all their ancestor IDs (for Filtered Tree View) */
  includedTreeIds: Set<string>;
  /** Matched node IDs in DFS hierarchy order (for Flat List View & Select All) */
  orderedFlatMatches: string[];
}

export interface HighlightSegment {
  text: string;
  highlight: boolean;
}

const INTERACTIVE_TYPES = new Set([
  'Button',
  'Toggle',
  'ToggleGroup',
  'Slider',
  'TMP_InputField',
  'TMP_Dropdown',
  'ScrollRect',
  'Scrollbar',
]);

const LAYOUT_TYPES = new Set([
  'HorizontalLayoutGroup',
  'VerticalLayoutGroup',
  'GridLayoutGroup',
  'LayoutElement',
  'ContentSizeFitter',
  'AspectRatioFitter',
]);

const MASK_TYPES = new Set([
  'Mask',
  'RectMask2D',
  'SoftMask',
  'SoftMaskable',
  'MaskingShape',
]);

const GRAPHIC_OR_INTERACTIVE_TYPES = new Set([
  'Image',
  'RawImage',
  'TMP_Text',
  ...INTERACTIVE_TYPES,
]);

export function createDefaultHierarchyFilter(): HierarchyFilterState {
  return {
    query: '',
    scope: 'all',
    types: [],
    states: [],
  };
}

export function countActiveFacetFilters(filter: HierarchyFilterState): number {
  return (
    filter.types.length +
    filter.states.length +
    (filter.scope !== 'all' ? 1 : 0)
  );
}

export function hasActiveHierarchyFilters(filter: HierarchyFilterState): boolean {
  return (
    filter.query.trim().length > 0 ||
    filter.types.length > 0 ||
    filter.states.length > 0
  );
}

/**
 * Normalizes text for accent-insensitive, case-insensitive search
 * (e.g. "Forja" / "Baú" matches "forja" / "bau").
 */
export function normalizeSearchText(value: string): string {
  if (!value) return '';
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Splits `text` into plain / highlighted segments using accent-insensitive matching.
 */
export function splitHighlightSegments(
  text: string,
  rawQuery: string
): HighlightSegment[] {
  const normQuery = normalizeSearchText(rawQuery.trim());
  if (!normQuery || !text) {
    return [{ text, highlight: false }];
  }

  // Build mapping from each character in normalized string back to original string index
  const chars = Array.from(text);
  const normParts: string[] = [];
  const normToOrigStart: number[] = [];
  const normToOrigEnd: number[] = [];

  let origCursor = 0;
  for (const ch of chars) {
    const origStart = origCursor;
    const origEnd = origCursor + ch.length;
    origCursor = origEnd;
    const normCh = normalizeSearchText(ch);
    for (let i = 0; i < normCh.length; i++) {
      normParts.push(normCh[i]);
      normToOrigStart.push(origStart);
      normToOrigEnd.push(origEnd);
    }
  }

  const normFull = normParts.join('');
  const segments: HighlightSegment[] = [];
  let searchFrom = 0;
  let lastOrigPos = 0;

  while (searchFrom < normFull.length) {
    const idx = normFull.indexOf(normQuery, searchFrom);
    if (idx === -1) break;
    const matchOrigStart = normToOrigStart[idx];
    const matchOrigEnd = normToOrigEnd[idx + normQuery.length - 1];
    if (matchOrigStart > lastOrigPos) {
      segments.push({
        text: text.slice(lastOrigPos, matchOrigStart),
        highlight: false,
      });
    }
    if (matchOrigEnd > matchOrigStart) {
      segments.push({
        text: text.slice(matchOrigStart, matchOrigEnd),
        highlight: true,
      });
    }
    lastOrigPos = matchOrigEnd;
    searchFrom = idx + normQuery.length;
  }

  if (lastOrigPos < text.length) {
    segments.push({
      text: text.slice(lastOrigPos),
      highlight: false,
    });
  }

  return segments.length > 0 ? segments : [{ text, highlight: false }];
}

/**
 * Builds a concise single-line snippet centered around the matched query.
 */
export function buildCompactSnippet(
  rawText: string,
  normQuery: string,
  maxLength = 44
): string {
  const cleaned = rawText.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxLength) return cleaned;
  const normCleaned = normalizeSearchText(cleaned);
  const idx = normQuery ? normCleaned.indexOf(normQuery) : -1;
  if (idx <= 8) {
    return `${cleaned.slice(0, maxLength - 1).trimEnd()}…`;
  }
  const half = Math.floor((maxLength - normQuery.length) / 2);
  const start = Math.max(0, idx - Math.max(6, half));
  const end = Math.min(cleaned.length, start + maxLength - 2);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < cleaned.length ? '…' : '';
  return `${prefix}${cleaned.slice(start, end).trim()}${suffix}`;
}

/**
 * Determines the primary semantic icon kind for a UINode in the Hierarchy.
 */
export function getNodePrimaryIconKind(
  node: UINode,
  ownership?: { isInstanceRoot: boolean }
): NodePrimaryIconKind {
  if (ownership?.isInstanceRoot) return 'prefabRoot';
  if (ownership && !ownership.isInstanceRoot) return 'prefabChild';

  let hasImage = false;
  let hasText = false;
  let hasLayout = false;
  let hasMask = false;
  let hasInteractive = false;

  for (const c of node.components) {
    if (c.type === 'Button') return 'button';
    if (c.type === 'TMP_InputField') return 'input';
    if (c.type === 'ScrollRect') return 'scroll';
    if (INTERACTIVE_TYPES.has(c.type)) hasInteractive = true;
    else if (c.type === 'TMP_Text') hasText = true;
    else if (c.type === 'Image' || c.type === 'RawImage') hasImage = true;
    else if (LAYOUT_TYPES.has(c.type)) hasLayout = true;
    else if (MASK_TYPES.has(c.type)) hasMask = true;
  }

  if (hasInteractive) return 'interactive';
  if (hasText) return 'text';
  if (hasImage) return 'image';
  if (hasLayout) return 'layout';
  if (hasMask) return 'mask';
  return 'empty';
}

interface NodeFacetFlags {
  types: Record<HierarchyTypeFilter, boolean>;
  states: Record<HierarchyStateFilter, boolean>;
}

function classifyNodeFacets(
  node: UINode,
  ctx: HierarchySearchContext
): NodeFacetFlags {
  let hasText = false;
  let hasImage = false;
  let hasInteractive = false;
  let hasLayout = false;
  let hasMask = false;
  let hasGraphicOrInteractive = false;
  let hasMissingSprite = false;
  let hasRaycastTarget = false;

  const fx = detectNodeSpecialFx(node);

  for (const c of node.components) {
    if (c.type === 'TMP_Text') {
      hasText = true;
      hasGraphicOrInteractive = true;
      if (c.enabled && c.raycastTarget) hasRaycastTarget = true;
    } else if (c.type === 'Image') {
      hasImage = true;
      hasGraphicOrInteractive = true;
      if (c.enabled && c.raycastTarget) hasRaycastTarget = true;
      if (c.enabled && !c.spriteId && !fx.isShaderOnlyImage) {
        hasMissingSprite = true;
      }
    } else if (c.type === 'RawImage') {
      hasImage = true;
      hasGraphicOrInteractive = true;
      if (c.enabled && c.raycastTarget) hasRaycastTarget = true;
      if (c.enabled && !c.textureId && !fx.isShaderOnlyImage) {
        hasMissingSprite = true;
      }
    } else if (INTERACTIVE_TYPES.has(c.type)) {
      hasInteractive = true;
      hasGraphicOrInteractive = true;
    } else if (LAYOUT_TYPES.has(c.type)) {
      hasLayout = true;
    } else if (MASK_TYPES.has(c.type)) {
      hasMask = true;
    } else if (GRAPHIC_OR_INTERACTIVE_TYPES.has(c.type)) {
      hasGraphicOrInteractive = true;
    }
  }

  const ownership = ctx.instanceOwnership[node.id];
  const isPrefabRoot = Boolean(ownership?.isInstanceRoot || node.prefabInstance);
  const isEmpty = !hasGraphicOrInteractive && !isPrefabRoot;

  const isAltModified = Boolean(
    ctx.altOverriddenNodeIds?.has(node.id) || ctx.altExtraNodeIds?.has(node.id)
  );

  return {
    types: {
      text: hasText,
      image: hasImage,
      interactive: hasInteractive,
      layout: hasLayout,
      mask: hasMask,
      prefab: isPrefabRoot,
      empty: isEmpty,
    },
    states: {
      inactive: !node.active,
      editorHidden: Boolean(ctx.editorHiddenMap[node.id]),
      locked: Boolean(node.locked),
      specialFx: fx.hasSpecialFx,
      comments: (ctx.openCommentsByNodeId.get(node.id) ?? 0) > 0,
      altModified: isAltModified,
      missingSprite: hasMissingSprite,
      raycastTarget: hasRaycastTarget,
    },
  };
}

const LABELED_CONTROL_TYPES = new Set([
  'Button',
  'Toggle',
  'TMP_InputField',
  'TMP_Dropdown',
]);

function matchTextInTmpNode(
  node: UINode,
  normQuery: string,
  ctx: HierarchySearchContext
): string | null {
  for (const c of node.components) {
    if (c.type === 'TMP_Text' && c.text) {
      const plain = stripTmpRichText(c.text, ctx.tmpStyles);
      if (normalizeSearchText(plain).includes(normQuery)) {
        return buildCompactSnippet(plain, normQuery);
      }
      if (
        c.text !== plain &&
        normalizeSearchText(c.text).includes(normQuery)
      ) {
        return buildCompactSnippet(c.text, normQuery);
      }
    }
  }
  return null;
}

/**
 * In Unity uGUI, interactive controls like Button/Toggle cannot hold TMP_Text on the
 * same GameObject (single MaskableGraphic invariant), so their visible label lives on
 * a child GameObject. This searches descendant labels belonging to this control
 * (stopping at nested interactive controls) so searching "Forge" or filtering
 * Interactive + "Forge" matches the Button itself as well as its Label!
 */
function matchDescendantControlLabel(
  controlNode: UINode,
  nodes: Record<string, UINode>,
  normQuery: string,
  ctx: HierarchySearchContext
): string | null {
  const isLabeledControl = controlNode.components.some((c) =>
    LABELED_CONTROL_TYPES.has(c.type)
  );
  if (!isLabeledControl) return null;

  // Check explicit linked text references first (InputField placeholder/text, Dropdown caption)
  for (const c of controlNode.components) {
    if (c.type === 'TMP_InputField') {
      for (const refId of [c.textComponentNodeId, c.placeholderNodeId]) {
        const refNode = refId ? nodes[refId] : undefined;
        if (refNode) {
          const hit = matchTextInTmpNode(refNode, normQuery, ctx);
          if (hit) return hit;
        }
      }
    } else if (c.type === 'TMP_Dropdown' && c.captionTextNodeId) {
      const refNode = nodes[c.captionTextNodeId];
      if (refNode) {
        const hit = matchTextInTmpNode(refNode, normQuery, ctx);
        if (hit) return hit;
      }
    }
  }

  // BFS over descendants belonging to this control (do not cross into nested controls)
  const queue = [...controlNode.childrenIds];
  const visited = new Set<string>([controlNode.id]);
  let guard = 0;
  while (queue.length > 0 && guard++ < 64) {
    const cid = queue.shift()!;
    if (visited.has(cid)) continue;
    visited.add(cid);
    const child = nodes[cid];
    if (!child) continue;
    if (child.components.some((c) => LABELED_CONTROL_TYPES.has(c.type))) {
      continue;
    }
    const hit = matchTextInTmpNode(child, normQuery, ctx);
    if (hit) return hit;
    for (const grandChildId of child.childrenIds) {
      queue.push(grandChildId);
    }
  }
  return null;
}

function matchNodeByQuery(
  node: UINode,
  nodes: Record<string, UINode>,
  normQuery: string,
  scope: HierarchySearchScope,
  ctx: HierarchySearchContext
): { kind: HierarchyMatchKind; snippet: string } | null {
  const allowName = scope === 'all' || scope === 'name';
  const allowContent = scope === 'all' || scope === 'content';
  const allowAssets = scope === 'all' || scope === 'assets';
  const allowComponents = scope === 'all' || scope === 'components';

  // 1. GameObject Name
  if (allowName && normalizeSearchText(node.name).includes(normQuery)) {
    return { kind: 'name', snippet: node.name };
  }

  // 2. Visible / Editable Text Content (TMP_Text plain & raw, TMP_InputField, TMP_Dropdown, Button/Toggle child label, Comments)
  if (allowContent) {
    const ownTmpHit = matchTextInTmpNode(node, normQuery, ctx);
    if (ownTmpHit) {
      return { kind: 'text', snippet: ownTmpHit };
    }
    for (const c of node.components) {
      if (c.type === 'TMP_InputField' && c.text) {
        if (normalizeSearchText(c.text).includes(normQuery)) {
          return {
            kind: 'input',
            snippet: buildCompactSnippet(c.text, normQuery),
          };
        }
      } else if (c.type === 'TMP_Dropdown' && c.options?.length) {
        for (const opt of c.options) {
          if (opt.text && normalizeSearchText(opt.text).includes(normQuery)) {
            return {
              kind: 'dropdown',
              snippet: buildCompactSnippet(opt.text, normQuery),
            };
          }
        }
      }
    }

    const controlLabelHit = matchDescendantControlLabel(
      node,
      nodes,
      normQuery,
      ctx
    );
    if (controlLabelHit) {
      return { kind: 'text', snippet: controlLabelHit };
    }

    const comments = ctx.commentBodiesByNodeId?.get(node.id);
    if (comments) {
      for (const body of comments) {
        if (normalizeSearchText(body).includes(normQuery)) {
          return {
            kind: 'comment',
            snippet: buildCompactSnippet(body, normQuery),
          };
        }
      }
    }
  }

  // 3. Referenced Assets (Sprites, Textures, SpriteStates, Fonts, Prefabs/Templates)
  if (allowAssets) {
    for (const c of node.components) {
      if (c.type === 'Image' && c.spriteId) {
        const sp = ctx.sprites[c.spriteId];
        if (sp && normalizeSearchText(sp.name).includes(normQuery)) {
          return { kind: 'sprite', snippet: sp.name };
        }
      } else if (c.type === 'RawImage' && c.textureId) {
        const sp = ctx.sprites[c.textureId];
        if (sp && normalizeSearchText(sp.name).includes(normQuery)) {
          return { kind: 'sprite', snippet: sp.name };
        }
      } else if (c.type === 'TMP_Text' && c.fontId) {
        const font = ctx.fonts[c.fontId];
        if (
          font &&
          (normalizeSearchText(font.name).includes(normQuery) ||
            normalizeSearchText(font.familyName).includes(normQuery))
        ) {
          return { kind: 'font', snippet: font.name };
        }
      } else if ('spriteState' in c && c.spriteState) {
        const stateIds = [
          c.spriteState.highlightedSpriteId,
          c.spriteState.pressedSpriteId,
          c.spriteState.selectedSpriteId,
          c.spriteState.disabledSpriteId,
        ];
        for (const sid of stateIds) {
          if (!sid) continue;
          const sp = ctx.sprites[sid];
          if (sp && normalizeSearchText(sp.name).includes(normQuery)) {
            return { kind: 'sprite', snippet: sp.name };
          }
        }
      }
    }

    const prefabId =
      node.prefabInstance?.prefabId ??
      (ctx.instanceOwnership[node.id]?.isInstanceRoot
        ? ctx.instanceOwnership[node.id].prefabId
        : null);
    if (prefabId) {
      const pf = ctx.prefabs[prefabId];
      if (pf && normalizeSearchText(pf.name).includes(normQuery)) {
        return { kind: 'prefab', snippet: pf.name };
      }
    }
  }

  // 4. Component Types, Unity Custom Scripts & Preserved Tags
  if (allowComponents) {
    for (const c of node.components) {
      if (normalizeSearchText(c.type).includes(normQuery)) {
        return { kind: 'component', snippet: c.type };
      }
    }
    const customComps = node.unityPreservedData?.customComponents;
    if (customComps) {
      for (const cc of customComps) {
        if (
          normalizeSearchText(cc.shortName).includes(normQuery) ||
          normalizeSearchText(cc.typeName).includes(normQuery)
        ) {
          return { kind: 'component', snippet: cc.shortName || cc.typeName };
        }
      }
    }
    const tag = node.unityPreservedData?.tag;
    if (tag && tag !== 'Untagged' && normalizeSearchText(tag).includes(normQuery)) {
      return { kind: 'component', snippet: `Tag: ${tag}` };
    }
  }

  return null;
}

/**
 * Computes live facet counts across the current hierarchy in a single O(N) pass.
 */
export function computeHierarchyFilterCounts(
  rootNodeId: string | null,
  nodes: Record<string, UINode>,
  ctx: HierarchySearchContext
): HierarchyFilterCounts {
  const counts: HierarchyFilterCounts = {
    total: 0,
    types: {
      text: 0,
      image: 0,
      interactive: 0,
      layout: 0,
      mask: 0,
      prefab: 0,
      empty: 0,
    },
    states: {
      inactive: 0,
      editorHidden: 0,
      locked: 0,
      specialFx: 0,
      comments: 0,
      altModified: 0,
      missingSprite: 0,
      raycastTarget: 0,
    },
  };

  if (!rootNodeId || !nodes[rootNodeId]) return counts;

  const visited = new Set<string>();
  const stack = [rootNodeId];

  while (stack.length > 0) {
    const id = stack.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const node = nodes[id];
    if (!node) continue;

    counts.total++;
    const facets = classifyNodeFacets(node, ctx);
    for (const k of Object.keys(facets.types) as HierarchyTypeFilter[]) {
      if (facets.types[k]) counts.types[k]++;
    }
    for (const k of Object.keys(facets.states) as HierarchyStateFilter[]) {
      if (facets.states[k]) counts.states[k]++;
    }

    for (let i = node.childrenIds.length - 1; i >= 0; i--) {
      stack.push(node.childrenIds[i]);
    }
  }

  return counts;
}

/**
 * Evaluates Hierarchy search + visual filters in a single O(N) DFS pass.
 * Preserves DFS order for flat results and collects ancestor chains for Filtered Tree View.
 */
export function filterHierarchyNodes(
  rootNodeId: string | null,
  nodes: Record<string, UINode>,
  filter: HierarchyFilterState,
  ctx: HierarchySearchContext
): HierarchyFilterOutput {
  const isActive = hasActiveHierarchyFilters(filter);
  const matchedIds = new Set<string>();
  const matchByNodeId = new Map<string, HierarchyMatchResult>();
  const includedTreeIds = new Set<string>();
  const orderedFlatMatches: string[] = [];

  if (!rootNodeId || !nodes[rootNodeId] || !isActive) {
    return {
      isActive: false,
      totalNodes: Object.keys(nodes).length,
      matchedIds,
      matchByNodeId,
      includedTreeIds,
      orderedFlatMatches,
    };
  }

  const normQuery = normalizeSearchText(filter.query.trim());
  let totalNodes = 0;

  const ancestorIds: string[] = [];
  const ancestorNames: string[] = [];
  const visited = new Set<string>();

  const walk = (nodeId: string): boolean => {
    if (visited.has(nodeId)) return false;
    const node = nodes[nodeId];
    if (!node) return false;
    visited.add(nodeId);
    totalNodes++;

    // Evaluate facets (OR within types, AND across states)
    const facets = classifyNodeFacets(node, ctx);
    const passesType =
      filter.types.length === 0 ||
      filter.types.some((t) => facets.types[t]);
    const passesState =
      filter.states.length === 0 ||
      filter.states.every((s) => facets.states[s]);

    let queryMatch: { kind: HierarchyMatchKind; snippet: string } | null = null;
    let passesQuery = true;
    if (normQuery) {
      queryMatch = matchNodeByQuery(node, nodes, normQuery, filter.scope, ctx);
      passesQuery = queryMatch !== null;
    }

    const isMatch = passesType && passesState && passesQuery;
    if (isMatch) {
      matchedIds.add(nodeId);
      orderedFlatMatches.push(nodeId);
      // Omit the top-level root from breadcrumb if there are deeper segments for cleaner display
      const crumbs =
        ancestorNames.length > 1 ? ancestorNames.slice(1) : ancestorNames;
      const compactCrumbs =
        crumbs.length > 3
          ? ['…', ...crumbs.slice(-2)]
          : crumbs;
      matchByNodeId.set(nodeId, {
        nodeId,
        matchKind: queryMatch?.kind ?? null,
        matchSnippet: queryMatch?.snippet ?? null,
        breadcrumb: compactCrumbs.join(' › '),
      });
    }

    ancestorIds.push(nodeId);
    ancestorNames.push(node.name);

    let hasMatchingDescendant = false;
    for (let i = 0; i < node.childrenIds.length; i++) {
      if (walk(node.childrenIds[i])) {
        hasMatchingDescendant = true;
      }
    }

    ancestorIds.pop();
    ancestorNames.pop();

    const includeInTree = isMatch || hasMatchingDescendant;
    if (includeInTree) {
      includedTreeIds.add(nodeId);
    }
    return includeInTree;
  };

  walk(rootNodeId);

  return {
    isActive: true,
    totalNodes,
    matchedIds,
    matchByNodeId,
    includedTreeIds,
    orderedFlatMatches,
  };
}
