import {
  AlternativePropertyOverride,
  isLinkedAlternative,
  PopupOptions,
  PrefabAsset,
  PropertyOverride,
  ScreenAlternative,
  ScreenDocument,
  UIComponent,
  UIComponentType,
  UINode,
} from '@unity-ui-studio/schema';
import { expandNodeTreeWithPrefabs } from './prefabResolver.js';

export const MASKABLE_GRAPHIC_COMPONENT_TYPES = new Set<UIComponentType>([
  'Image',
  'RawImage',
  'TMP_Text',
]);

export const LAYOUT_GROUP_COMPONENT_TYPES = new Set<UIComponentType>([
  'HorizontalLayoutGroup',
  'VerticalLayoutGroup',
  'GridLayoutGroup',
]);

export function clonePlain<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    const out = new Array(value.length);
    for (let i = 0; i < value.length; i++) {
      out[i] = clonePlain(value[i]);
    }
    return out as unknown as T;
  }
  const src = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(src)) {
    out[key] = clonePlain(src[key]);
  }
  return out as T;
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (typeof a !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  const ka = Object.keys(ra).filter((k) => ra[k] !== undefined);
  const kb = Object.keys(rb).filter((k) => rb[k] !== undefined);
  if (ka.length !== kb.length) return false;
  for (let i = 0; i < ka.length; i++) {
    const k = ka[i];
    if (!Object.prototype.hasOwnProperty.call(rb, k)) return false;
    if (!deepEqual(ra[k], rb[k])) return false;
  }
  return true;
}

export function getNestedValue(
  target: Record<string, unknown> | undefined,
  pathParts: string[]
): unknown {
  let cursor: unknown = target;
  for (let i = 0; i < pathParts.length; i++) {
    if (cursor === null || cursor === undefined || typeof cursor !== 'object') {
      return undefined;
    }
    cursor = (cursor as Record<string, unknown>)[pathParts[i]];
  }
  return cursor;
}

export function setNestedValue(
  target: Record<string, unknown>,
  pathParts: string[],
  value: unknown
): void {
  let cursor = target;
  for (let i = 0; i < pathParts.length - 1; i++) {
    const key = pathParts[i];
    const existing = cursor[key];
    if (
      existing === null ||
      existing === undefined ||
      typeof existing !== 'object'
    ) {
      cursor[key] = {};
    } else {
      cursor[key] = Array.isArray(existing)
        ? [...existing]
        : { ...(existing as Record<string, unknown>) };
    }
    cursor = cursor[key] as Record<string, unknown>;
  }
  cursor[pathParts[pathParts.length - 1]] = clonePlain(value);
}

/**
 * Applies a single property override onto a cloned UINode.
 * Supports:
 * - "name", "active"
 * - "rectTransform.<fieldPath>"
 * - "component:<ComponentType>.<fieldPath>"
 * - "prefabInstance.prefabId"
 */
export function applyAlternativeOverrideToNode(
  node: UINode,
  propertyPath: string,
  value: unknown
): boolean {
  if (propertyPath === 'name' && typeof value === 'string') {
    node.name = value;
    return true;
  }
  if (propertyPath === 'active' && typeof value === 'boolean') {
    node.active = value;
    return true;
  }
  if (
    propertyPath === 'prefabInstance.prefabId' &&
    typeof value === 'string' &&
    value.length > 0 &&
    node.prefabInstance
  ) {
    node.prefabInstance = {
      ...node.prefabInstance,
      prefabId: value,
    };
    return true;
  }
  if (propertyPath.startsWith('rectTransform.')) {
    const subParts = propertyPath.slice('rectTransform.'.length).split('.');
    node.rectTransform = { ...node.rectTransform };
    setNestedValue(
      node.rectTransform as unknown as Record<string, unknown>,
      subParts,
      value
    );
    return true;
  }
  if (propertyPath.startsWith('component:')) {
    const rest = propertyPath.slice('component:'.length);
    const dotIdx = rest.indexOf('.');
    if (dotIdx === -1) return false;
    const compType = rest.slice(0, dotIdx);
    const fieldParts = rest.slice(dotIdx + 1).split('.');
    const compIdx = node.components.findIndex((c) => c.type === compType);
    if (compIdx >= 0) {
      const clonedComp = { ...node.components[compIdx] };
      setNestedValue(
        clonedComp as unknown as Record<string, unknown>,
        fieldParts,
        value
      );
      node.components = node.components.slice();
      node.components[compIdx] = clonedComp as UIComponent;
      return true;
    }
  }
  return false;
}

/**
 * Reads a property value from a UINode using the canonical override propertyPath.
 */
export function readNodePropertyValue(
  node: UINode | undefined,
  propertyPath: string
): unknown {
  if (!node) return undefined;
  if (propertyPath === 'name') return node.name;
  if (propertyPath === 'active') return node.active;
  if (propertyPath === 'prefabInstance.prefabId') {
    return node.prefabInstance?.prefabId;
  }
  if (propertyPath.startsWith('rectTransform.')) {
    const subParts = propertyPath.slice('rectTransform.'.length).split('.');
    return getNestedValue(
      node.rectTransform as unknown as Record<string, unknown>,
      subParts
    );
  }
  if (propertyPath.startsWith('component:')) {
    const rest = propertyPath.slice('component:'.length);
    const dotIdx = rest.indexOf('.');
    if (dotIdx === -1) return undefined;
    const compType = rest.slice(0, dotIdx);
    const fieldParts = rest.slice(dotIdx + 1).split('.');
    const comp = node.components.find((c) => c.type === compType);
    if (!comp) return undefined;
    return getNestedValue(
      comp as unknown as Record<string, unknown>,
      fieldParts
    );
  }
  return undefined;
}

/**
 * Reads the effective base value of a property on the Default screen view
 * (supporting both direct base nodes and expanded template children "inst::src").
 */
export function getBasePropertyValue(
  screen: ScreenDocument,
  prefabs: Record<string, PrefabAsset>,
  targetNodeId: string,
  propertyPath: string
): unknown {
  const sep = targetNodeId.indexOf('::');
  if (sep !== -1) {
    const instId = targetNodeId.slice(0, sep);
    const srcId = targetNodeId.slice(sep + 2);
    const instNode = screen.nodes[instId];
    if (!instNode?.prefabInstance) return undefined;
    // Check base prefab instance overrides first
    const existingInstOverride = instNode.prefabInstance.overrides.find(
      (o) => o.targetSourceNodeId === srcId && o.propertyPath === propertyPath
    );
    if (existingInstOverride !== undefined) {
      return existingInstOverride.value;
    }
    const expanded = expandNodeTreeWithPrefabs(
      screen.rootNodeId,
      screen.nodes,
      prefabs
    );
    const targetKey =
      srcId === prefabs[instNode.prefabInstance.prefabId]?.rootNodeId
        ? instId
        : targetNodeId;
    return readNodePropertyValue(expanded.nodes[targetKey], propertyPath);
  }

  const baseNode = screen.nodes[targetNodeId];
  if (!baseNode) return undefined;
  const directVal = readNodePropertyValue(baseNode, propertyPath);
  if (directVal !== undefined) return directVal;

  // If this is a prefab instance root and the property lives on the template root
  if (baseNode.prefabInstance && propertyPath.startsWith('component:')) {
    const expanded = expandNodeTreeWithPrefabs(
      screen.rootNodeId,
      screen.nodes,
      prefabs
    );
    return readNodePropertyValue(expanded.nodes[targetNodeId], propertyPath);
  }
  return undefined;
}

export interface ResolvedAlternativeView {
  rootNodeId: string;
  nodes: Record<string, UINode>;
  popupOptions?: PopupOptions;
  alternative: ScreenAlternative | null;
  overriddenNodeIds: ReadonlySet<string>;
  overridesByNode: ReadonlyMap<string, ReadonlyMap<string, unknown>>;
  extraNodeIds: ReadonlySet<string>;
  addedComponentTypesByNode: ReadonlyMap<string, ReadonlySet<UIComponentType>>;
  removedComponentTypesByNode: ReadonlyMap<string, ReadonlySet<UIComponentType>>;
}

const EMPTY_SET: ReadonlySet<string> = new Set();
const EMPTY_OVERRIDE_MAP: ReadonlyMap<
  string,
  ReadonlyMap<string, unknown>
> = new Map();
const EMPTY_COMP_MAP: ReadonlyMap<
  string,
  ReadonlySet<UIComponentType>
> = new Map();

function upsertInstanceOverride(
  list: PropertyOverride[],
  targetSourceNodeId: string,
  propertyPath: string,
  value: unknown
): void {
  const idx = list.findIndex(
    (o) =>
      o.targetSourceNodeId === targetSourceNodeId &&
      o.propertyPath === propertyPath
  );
  if (idx >= 0) {
    list[idx] = {
      targetSourceNodeId,
      propertyPath,
      value: clonePlain(value),
    };
  } else {
    list.push({
      targetSourceNodeId,
      propertyPath,
      value: clonePlain(value),
    });
  }
}

/**
 * Pure, deterministic resolver that materializes a ScreenAlternative into a renderable
 * node tree with structural sharing (untouched base nodes preserve referential identity).
 */
export function resolveScreenAlternativeTree(
  screen: ScreenDocument,
  alternativeId?: string | null
): ResolvedAlternativeView {
  if (!alternativeId || !screen.alternatives?.[alternativeId]) {
    return {
      rootNodeId: screen.rootNodeId,
      nodes: screen.nodes,
      popupOptions: screen.popupOptions,
      alternative: null,
      overriddenNodeIds: EMPTY_SET,
      overridesByNode: EMPTY_OVERRIDE_MAP,
      extraNodeIds: EMPTY_SET,
      addedComponentTypesByNode: EMPTY_COMP_MAP,
      removedComponentTypesByNode: EMPTY_COMP_MAP,
    };
  }

  const alt = screen.alternatives[alternativeId];

  // Standalone (or legacy fallback with explicit full nodes and no delta mode)
  if (!isLinkedAlternative(alt)) {
    return {
      rootNodeId: alt.rootNodeId ?? screen.rootNodeId,
      nodes: alt.nodes ?? screen.nodes,
      popupOptions: alt.popupOptions ?? screen.popupOptions,
      alternative: alt,
      overriddenNodeIds: EMPTY_SET,
      overridesByNode: EMPTY_OVERRIDE_MAP,
      extraNodeIds: EMPTY_SET,
      addedComponentTypesByNode: EMPTY_COMP_MAP,
      removedComponentTypesByNode: EMPTY_COMP_MAP,
    };
  }

  const resolvedNodes: Record<string, UINode> = { ...screen.nodes };
  const clonedIds = new Set<string>();
  const ensureClonedBase = (nodeId: string): UINode | null => {
    const existing = resolvedNodes[nodeId];
    if (!existing) return null;
    if (!clonedIds.has(nodeId)) {
      resolvedNodes[nodeId] = {
        ...existing,
        childrenIds: existing.childrenIds.slice(),
        components: existing.components.slice(),
      };
      clonedIds.add(nodeId);
    }
    return resolvedNodes[nodeId];
  };

  const overriddenNodeIds = new Set<string>();
  const overridesByNode = new Map<string, Map<string, unknown>>();
  const extraNodeIds = new Set<string>();
  const addedComponentTypesByNode = new Map<string, Set<UIComponentType>>();
  const removedComponentTypesByNode = new Map<string, Set<UIComponentType>>();

  // Step 1 (Visual Option): Merge extraNodes and splice root extra nodes into base parents
  if (alt.kind === 'visual' && alt.extraNodes) {
    const extraEntries = Object.values(alt.extraNodes);
    for (let i = 0; i < extraEntries.length; i++) {
      const ex = extraEntries[i];
      resolvedNodes[ex.id] = ex;
      extraNodeIds.add(ex.id);
    }

    // Group root extra nodes (whose parent is a base node) by parentId so insertion order is deterministic
    const rootExtrasByParent = new Map<
      string,
      Array<{ id: string; order: number; seq: number }>
    >();
    for (let i = 0; i < extraEntries.length; i++) {
      const ex = extraEntries[i];
      if (!ex.parentId) continue;
      if (alt.extraNodes[ex.parentId]) continue; // child of another extra node; already in parent's childrenIds
      if (!screen.nodes[ex.parentId]) continue; // orphaned parent
      const desiredOrder =
        alt.extraNodeInsertionOrder?.[ex.id] ?? Number.MAX_SAFE_INTEGER;
      const list = rootExtrasByParent.get(ex.parentId);
      if (list) {
        list.push({ id: ex.id, order: desiredOrder, seq: i });
      } else {
        rootExtrasByParent.set(ex.parentId, [
          { id: ex.id, order: desiredOrder, seq: i },
        ]);
      }
    }

    for (const [parentId, items] of rootExtrasByParent.entries()) {
      const parent = ensureClonedBase(parentId);
      if (!parent) continue;
      items.sort((a, b) => a.order - b.order || a.seq - b.seq);
      for (const item of items) {
        if (parent.childrenIds.includes(item.id)) continue;
        if (
          item.order >= 0 &&
          item.order < parent.childrenIds.length
        ) {
          parent.childrenIds.splice(item.order, 0, item.id);
        } else {
          parent.childrenIds.push(item.id);
        }
      }
    }
  }

  // Step 2 (Visual Option): Apply removedComponents and addedComponents on base nodes
  if (alt.kind === 'visual') {
    if (alt.removedComponents) {
      for (const [nodeId, types] of Object.entries(alt.removedComponents)) {
        if (!types || types.length === 0 || !screen.nodes[nodeId]) continue;
        const node = ensureClonedBase(nodeId);
        if (!node) continue;
        const removeSet = new Set<UIComponentType>(types);
        node.components = node.components.filter((c) => !removeSet.has(c.type));
        removedComponentTypesByNode.set(nodeId, removeSet);
        overriddenNodeIds.add(nodeId);
      }
    }

    if (alt.addedComponents) {
      for (const [nodeId, comps] of Object.entries(alt.addedComponents)) {
        if (!comps || comps.length === 0 || !screen.nodes[nodeId]) continue;
        const node = ensureClonedBase(nodeId);
        if (!node) continue;
        const addedSet = new Set<UIComponentType>();
        for (const comp of comps) {
          // Enforce Unity invariants: at most 1 MaskableGraphic and 1 LayoutGroup per GameObject
          if (MASKABLE_GRAPHIC_COMPONENT_TYPES.has(comp.type)) {
            node.components = node.components.filter(
              (c) => !MASKABLE_GRAPHIC_COMPONENT_TYPES.has(c.type)
            );
          } else if (LAYOUT_GROUP_COMPONENT_TYPES.has(comp.type)) {
            node.components = node.components.filter(
              (c) => !LAYOUT_GROUP_COMPONENT_TYPES.has(c.type)
            );
          } else {
            node.components = node.components.filter((c) => c.type !== comp.type);
          }
          node.components.push(clonePlain(comp));
          addedSet.add(comp.type);
        }
        addedComponentTypesByNode.set(nodeId, addedSet);
        overriddenNodeIds.add(nodeId);
      }
    }
  }

  // Step 3 (State & Visual): Apply property overrides (direct nodes & expanded prefab children)
  const overrides: AlternativePropertyOverride[] = alt.overrides ?? [];
  for (let i = 0; i < overrides.length; i++) {
    const ov = overrides[i];
    if (!ov || !ov.targetNodeId || !ov.propertyPath) continue;

    // Visual-only override guard when in 'state'
    if (
      alt.kind === 'state' &&
      ov.propertyPath === 'prefabInstance.prefabId'
    ) {
      continue;
    }

    const sep = ov.targetNodeId.indexOf('::');
    if (sep !== -1) {
      // Expanded template child override -> inject into instance's prefabInstance.overrides
      const instId = ov.targetNodeId.slice(0, sep);
      const srcId = ov.targetNodeId.slice(sep + 2);
      const instNode = ensureClonedBase(instId);
      if (!instNode?.prefabInstance) continue;
      instNode.prefabInstance = {
        prefabId: instNode.prefabInstance.prefabId,
        overrides: instNode.prefabInstance.overrides.slice(),
      };
      upsertInstanceOverride(
        instNode.prefabInstance.overrides,
        srcId,
        ov.propertyPath,
        ov.value
      );
      overriddenNodeIds.add(ov.targetNodeId);
      overriddenNodeIds.add(instId);
      let propMap = overridesByNode.get(ov.targetNodeId);
      if (!propMap) {
        propMap = new Map();
        overridesByNode.set(ov.targetNodeId, propMap);
      }
      propMap.set(ov.propertyPath, ov.value);
      continue;
    }

    const node = ensureClonedBase(ov.targetNodeId);
    if (!node) continue;
    applyAlternativeOverrideToNode(node, ov.propertyPath, ov.value);
    overriddenNodeIds.add(ov.targetNodeId);
    let propMap = overridesByNode.get(ov.targetNodeId);
    if (!propMap) {
      propMap = new Map();
      overridesByNode.set(ov.targetNodeId, propMap);
    }
    propMap.set(ov.propertyPath, ov.value);
  }

  return {
    rootNodeId: screen.rootNodeId,
    nodes: resolvedNodes,
    popupOptions: alt.popupOptions ?? screen.popupOptions,
    alternative: alt,
    overriddenNodeIds,
    overridesByNode,
    extraNodeIds,
    addedComponentTypesByNode,
    removedComponentTypesByNode,
  };
}

interface AlternativeCacheEntry {
  kind: ScreenAlternative['kind'];
  overridesRef: ScreenAlternative['overrides'];
  overridesLen: number;
  addedRef: ScreenAlternative['addedComponents'];
  removedRef: ScreenAlternative['removedComponents'];
  extraNodesRef: ScreenAlternative['extraNodes'];
  extraOrderRef: ScreenAlternative['extraNodeInsertionOrder'];
  popupRef: ScreenAlternative['popupOptions'];
  nodesRef: ScreenAlternative['nodes'];
  rootNodeId: ScreenAlternative['rootNodeId'];
  result: ResolvedAlternativeView;
}

const resolvedAltCache = new WeakMap<
  Record<string, UINode>,
  WeakMap<ScreenAlternative, AlternativeCacheEntry>
>();

/**
 * WeakMap-memoized wrapper around `resolveScreenAlternativeTree` for React/Immer consumers.
 * Returns the exact same `nodes` object reference when neither `screen.nodes` nor `alt`
 * sub-structures changed, keeping `expandedCache` and `layoutCache` at 100% cache hit rate.
 */
export function getCachedResolvedAlternativeTree(
  screen: ScreenDocument | null | undefined,
  alternativeId?: string | null
): ResolvedAlternativeView | null {
  if (!screen) return null;
  if (!alternativeId || !screen.alternatives?.[alternativeId]) {
    return resolveScreenAlternativeTree(screen, null);
  }

  const alt = screen.alternatives[alternativeId];
  let byAlt = resolvedAltCache.get(screen.nodes);
  if (!byAlt) {
    byAlt = new WeakMap();
    resolvedAltCache.set(screen.nodes, byAlt);
  }

  const cached = byAlt.get(alt);
  const overridesLen = alt.overrides?.length ?? 0;
  if (
    cached &&
    cached.kind === alt.kind &&
    cached.overridesRef === alt.overrides &&
    cached.overridesLen === overridesLen &&
    cached.addedRef === alt.addedComponents &&
    cached.removedRef === alt.removedComponents &&
    cached.extraNodesRef === alt.extraNodes &&
    cached.extraOrderRef === alt.extraNodeInsertionOrder &&
    cached.popupRef === alt.popupOptions &&
    cached.nodesRef === alt.nodes &&
    cached.rootNodeId === alt.rootNodeId
  ) {
    return cached.result;
  }

  const result = resolveScreenAlternativeTree(screen, alternativeId);
  byAlt.set(alt, {
    kind: alt.kind,
    overridesRef: alt.overrides,
    overridesLen,
    addedRef: alt.addedComponents,
    removedRef: alt.removedComponents,
    extraNodesRef: alt.extraNodes,
    extraOrderRef: alt.extraNodeInsertionOrder,
    popupRef: alt.popupOptions,
    nodesRef: alt.nodes,
    rootNodeId: alt.rootNodeId,
    result,
  });
  return result;
}
