import {
  PrefabAsset,
  PropertyOverride,
  UIComponent,
  UINode,
} from '@unity-ui-studio/schema';

export interface ExpandedTreeResult {
  nodes: Record<string, UINode>;
  /** Maps any expanded node ID -> { instanceRootId, prefabId, sourceNodeId } */
  instanceOwnership: Record<
    string,
    {
      instanceRootId: string;
      prefabId: string;
      sourceNodeId: string;
      isInstanceRoot: boolean;
    }
  >;
}

function cloneValue<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    const out = new Array(value.length);
    for (let i = 0; i < value.length; i++) {
      out[i] = cloneValue(value[i]);
    }
    return out as unknown as T;
  }
  const src = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(src)) {
    out[key] = cloneValue(src[key]);
  }
  return out as T;
}

const NODE_REF_FIELDS = [
  'targetGraphicNodeId',
  'graphicNodeId',
  'toggleGroupNodeId',
  'fillRectNodeId',
  'handleRectNodeId',
  'placeholderNodeId',
  'textComponentNodeId',
  'templateNodeId',
  'captionTextNodeId',
  'captionImageNodeId',
  'itemTextNodeId',
  'itemImageNodeId',
  'contentNodeId',
  'viewportNodeId',
  'horizontalScrollbarNodeId',
  'verticalScrollbarNodeId',
] as const;

function remapComponentNodeRefs(
  components: UIComponent[],
  idMap: Map<string, string>
): UIComponent[] {
  if (components.length === 0) return components;
  let anyChanged = false;
  const result = new Array<UIComponent>(components.length);
  for (let i = 0; i < components.length; i++) {
    const comp = components[i];
    const rec = comp as unknown as Record<string, unknown>;
    let compChanged = false;
    for (let f = 0; f < NODE_REF_FIELDS.length; f++) {
      const field = NODE_REF_FIELDS[f];
      const current = rec[field];
      if (typeof current === 'string' && idMap.has(current)) {
        compChanged = true;
        break;
      }
    }
    if (!compChanged) {
      result[i] = comp;
    } else {
      anyChanged = true;
      const cloned = { ...rec };
      for (let f = 0; f < NODE_REF_FIELDS.length; f++) {
        const field = NODE_REF_FIELDS[f];
        const current = cloned[field];
        if (typeof current === 'string' && idMap.has(current)) {
          cloned[field] = idMap.get(current);
        }
      }
      result[i] = cloned as unknown as UIComponent;
    }
  }
  return anyChanged ? result : components;
}

function setNestedProperty(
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
      cursor[key] = Array.isArray(existing) ? [...existing] : { ...(existing as Record<string, unknown>) };
    }
    cursor = cursor[key] as Record<string, unknown>;
  }
  cursor[pathParts[pathParts.length - 1]] = cloneValue(value);
}

/**
 * Applies a single PropertyOverride onto a cloned UINode.
 * Supported paths:
 * - "name", "active"
 * - "rectTransform.<field>" (e.g. "rectTransform.anchoredPosition")
 * - "component:<ComponentType>.<fieldPath>" (e.g. "component:TMP_Text.text", "component:Image.color")
 */
export function applyOverrideToNode(
  node: UINode,
  override: PropertyOverride
): void {
  const path = override.propertyPath;
  if (path === 'name' && typeof override.value === 'string') {
    node.name = override.value;
    return;
  }
  if (path === 'active' && typeof override.value === 'boolean') {
    node.active = override.value;
    return;
  }
  if (path.startsWith('rectTransform.')) {
    const subParts = path.slice('rectTransform.'.length).split('.');
    node.rectTransform = { ...node.rectTransform };
    setNestedProperty(
      node.rectTransform as unknown as Record<string, unknown>,
      subParts,
      override.value
    );
    return;
  }
  if (path.startsWith('component:')) {
    const rest = path.slice('component:'.length);
    const dotIdx = rest.indexOf('.');
    if (dotIdx === -1) return;
    const compType = rest.slice(0, dotIdx);
    const fieldParts = rest.slice(dotIdx + 1).split('.');
    const compIdx = node.components.findIndex((c) => c.type === compType);
    if (compIdx >= 0) {
      const clonedComp = { ...node.components[compIdx] };
      setNestedProperty(
        clonedComp as unknown as Record<string, unknown>,
        fieldParts,
        override.value
      );
      node.components = node.components.slice();
      node.components[compIdx] = clonedComp as UIComponent;
    }
  }
}

/**
 * Expands all PrefabInstance nodes in a Screen/Popup/Prefab node dictionary into a
 * complete, flat, renderable UINode map with overrides applied and internal node references remapped.
 * Safe against circular prefab nesting.
 * Uses structural sharing for non-prefab nodes so unchanged nodes retain exact referential identity.
 */
export function expandNodeTreeWithPrefabs(
  rootNodeId: string,
  sourceNodes: Record<string, UINode>,
  prefabs: Record<string, PrefabAsset>,
  visitedPrefabIds: Set<string> = new Set()
): ExpandedTreeResult {
  const expandedNodes: Record<string, UINode> = {};
  const instanceOwnership: ExpandedTreeResult['instanceOwnership'] = {};
  // Cache expanded inner prefab definitions within this call so N instances of the same prefab expand once
  const innerPrefabCache =
    visitedPrefabIds.size === 0 ? new Map<string, ExpandedTreeResult>() : null;

  function expandNode(nodeId: string, parentId: string | null): void {
    const raw = sourceNodes[nodeId];
    if (!raw) return;

    if (raw.prefabInstance) {
      const { prefabId, overrides } = raw.prefabInstance;
      const prefab = prefabs[prefabId];
      if (!prefab || visitedPrefabIds.has(prefabId)) {
        // Fallback: keep node as-is if prefab missing or cyclic
        expandedNodes[raw.id] =
          raw.parentId === parentId ? raw : { ...raw, parentId };
        return;
      }

      let innerExpanded = innerPrefabCache?.get(prefabId);
      if (!innerExpanded) {
        const nextVisited = new Set(visitedPrefabIds);
        nextVisited.add(prefabId);
        // Recursively expand nested prefabs inside the prefab definition first
        innerExpanded = expandNodeTreeWithPrefabs(
          prefab.rootNodeId,
          prefab.nodes,
          prefabs,
          nextVisited
        );
        innerPrefabCache?.set(prefabId, innerExpanded);
      }

      // Build deterministic ID map for every node inside this prefab instance
      const innerNodeEntries = Object.entries(innerExpanded.nodes);
      const idMap = new Map<string, string>();
      for (let i = 0; i < innerNodeEntries.length; i++) {
        const srcId = innerNodeEntries[i][0];
        if (srcId === prefab.rootNodeId) {
          idMap.set(srcId, raw.id);
        } else {
          idMap.set(srcId, `${raw.id}::${srcId}`);
        }
      }

      // Index overrides by targetSourceNodeId for O(1) lookup instead of O(nodes * overrides)
      let overridesByTarget: Map<string, PropertyOverride[]> | null = null;
      if (overrides.length > 0) {
        overridesByTarget = new Map();
        for (let i = 0; i < overrides.length; i++) {
          const ov = overrides[i];
          const list = overridesByTarget.get(ov.targetSourceNodeId);
          if (list) {
            list.push(ov);
          } else {
            overridesByTarget.set(ov.targetSourceNodeId, [ov]);
          }
        }
      }

      // Instantiate every node of the prefab with structural sharing
      for (let i = 0; i < innerNodeEntries.length; i++) {
        const [srcId, srcNode] = innerNodeEntries[i];
        const mappedId = idMap.get(srcId)!;
        const isRoot = srcId === prefab.rootNodeId;
        const mappedChildren: string[] = [];
        for (let c = 0; c < srcNode.childrenIds.length; c++) {
          const mappedCid = idMap.get(srcNode.childrenIds[c]);
          if (mappedCid) mappedChildren.push(mappedCid);
        }
        let components = remapComponentNodeRefs(srcNode.components, idMap);

        const instNode: UINode = {
          ...srcNode,
          id: mappedId,
          sourcePrefabNodeId: srcId,
          parentId: isRoot
            ? parentId
            : srcNode.parentId
              ? (idMap.get(srcNode.parentId) ?? raw.id)
              : raw.id,
          childrenIds: mappedChildren,
          components,
        };

        if (isRoot) {
          // Instance root preserves its own scene placement, name, active state, prefabInstance metadata,
          // plus any extra children manually attached to the instance.
          instNode.name = raw.name;
          instNode.active = raw.active;
          instNode.locked = raw.locked;
          instNode.rectTransform = raw.rectTransform;
          instNode.prefabInstance = raw.prefabInstance;
          if (raw.components.length > 0) {
            components = components.slice();
            for (let e = 0; e < raw.components.length; e++) {
              const extraComp = raw.components[e];
              const existingIdx = components.findIndex(
                (c) => c.type === extraComp.type
              );
              if (existingIdx >= 0) {
                components[existingIdx] = extraComp;
              } else {
                components.push(extraComp);
              }
            }
            instNode.components = components;
          }
          if (raw.childrenIds.length > 0) {
            instNode.childrenIds = [...mappedChildren, ...raw.childrenIds];
          }
        }

        // Apply matching overrides (mutates only cloned sub-objects via applyOverrideToNode)
        const matchingOverrides = overridesByTarget?.get(srcId);
        if (matchingOverrides) {
          for (let o = 0; o < matchingOverrides.length; o++) {
            applyOverrideToNode(instNode, matchingOverrides[o]);
          }
        }

        expandedNodes[mappedId] = instNode;
        instanceOwnership[mappedId] = {
          instanceRootId: raw.id,
          prefabId,
          sourceNodeId: srcId,
          isInstanceRoot: isRoot,
        };
      }

      // Expand any custom children attached directly under the prefab instance
      for (let i = 0; i < raw.childrenIds.length; i++) {
        expandNode(raw.childrenIds[i], raw.id);
      }
      return;
    }

    // Structural sharing for regular non-prefab nodes: zero cloning when parentId already matches!
    expandedNodes[raw.id] =
      raw.parentId === parentId ? raw : { ...raw, parentId };
    for (let i = 0; i < raw.childrenIds.length; i++) {
      expandNode(raw.childrenIds[i], raw.id);
    }
  }

  expandNode(rootNodeId, null);
  return { nodes: expandedNodes, instanceOwnership };
}
