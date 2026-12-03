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

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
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
  return components.map((comp) => {
    const cloned = deepClone(comp) as unknown as Record<string, unknown>;
    for (const field of NODE_REF_FIELDS) {
      const current = cloned[field];
      if (typeof current === 'string' && idMap.has(current)) {
        cloned[field] = idMap.get(current);
      }
    }
    return cloned as unknown as UIComponent;
  });
}

function setNestedProperty(
  target: Record<string, unknown>,
  pathParts: string[],
  value: unknown
): void {
  let cursor = target;
  for (let i = 0; i < pathParts.length - 1; i++) {
    const key = pathParts[i];
    if (
      cursor[key] === null ||
      cursor[key] === undefined ||
      typeof cursor[key] !== 'object'
    ) {
      cursor[key] = {};
    }
    cursor = cursor[key] as Record<string, unknown>;
  }
  cursor[pathParts[pathParts.length - 1]] = deepClone(value);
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
    const comp = node.components.find((c) => c.type === compType);
    if (comp) {
      setNestedProperty(
        comp as unknown as Record<string, unknown>,
        fieldParts,
        override.value
      );
    }
  }
}

/**
 * Expands all PrefabInstance nodes in a Screen/Popup/Prefab node dictionary into a
 * complete, flat, renderable UINode map with overrides applied and internal node references remapped.
 * Safe against circular prefab nesting.
 */
export function expandNodeTreeWithPrefabs(
  rootNodeId: string,
  sourceNodes: Record<string, UINode>,
  prefabs: Record<string, PrefabAsset>,
  visitedPrefabIds: Set<string> = new Set()
): ExpandedTreeResult {
  const expandedNodes: Record<string, UINode> = {};
  const instanceOwnership: ExpandedTreeResult['instanceOwnership'] = {};

  function expandNode(nodeId: string, parentId: string | null): void {
    const raw = sourceNodes[nodeId];
    if (!raw) return;

    if (raw.prefabInstance) {
      const { prefabId, overrides } = raw.prefabInstance;
      const prefab = prefabs[prefabId];
      if (!prefab || visitedPrefabIds.has(prefabId)) {
        // Fallback: keep node as-is if prefab missing or cyclic
        const fallback = deepClone(raw);
        fallback.parentId = parentId;
        expandedNodes[fallback.id] = fallback;
        return;
      }

      const nextVisited = new Set(visitedPrefabIds);
      nextVisited.add(prefabId);

      // Recursively expand nested prefabs inside the prefab definition first
      const innerExpanded = expandNodeTreeWithPrefabs(
        prefab.rootNodeId,
        prefab.nodes,
        prefabs,
        nextVisited
      );

      // Build deterministic ID map for every node inside this prefab instance
      const idMap = new Map<string, string>();
      for (const srcId of Object.keys(innerExpanded.nodes)) {
        if (srcId === prefab.rootNodeId) {
          idMap.set(srcId, raw.id);
        } else {
          idMap.set(srcId, `${raw.id}::${srcId}`);
        }
      }

      // Instantiate every node of the prefab
      for (const [srcId, srcNode] of Object.entries(innerExpanded.nodes)) {
        const mappedId = idMap.get(srcId)!;
        const isRoot = srcId === prefab.rootNodeId;
        const clone = deepClone(srcNode);
        clone.id = mappedId;
        clone.sourcePrefabNodeId = srcId;
        clone.parentId = isRoot
          ? parentId
          : srcNode.parentId
            ? (idMap.get(srcNode.parentId) ?? raw.id)
            : raw.id;
        clone.childrenIds = srcNode.childrenIds
          .map((cid) => idMap.get(cid))
          .filter((cid): cid is string => Boolean(cid));
        clone.components = remapComponentNodeRefs(clone.components, idMap);

        if (isRoot) {
          // Instance root preserves its own scene placement, name, active state, prefabInstance metadata,
          // plus any extra children manually attached to the instance.
          clone.name = raw.name;
          clone.active = raw.active;
          clone.locked = raw.locked;
          clone.rectTransform = deepClone(raw.rectTransform);
          clone.prefabInstance = deepClone(raw.prefabInstance);
          if (raw.components.length > 0) {
            // Merge any extra components attached specifically on the instance root
            for (const extraComp of raw.components) {
              const existingIdx = clone.components.findIndex(
                (c) => c.type === extraComp.type
              );
              if (existingIdx >= 0) {
                clone.components[existingIdx] = deepClone(extraComp);
              } else {
                clone.components.push(deepClone(extraComp));
              }
            }
          }
          if (raw.childrenIds.length > 0) {
            clone.childrenIds = [...clone.childrenIds, ...raw.childrenIds];
          }
        }

        // Apply matching overrides
        for (const ov of overrides) {
          if (ov.targetSourceNodeId === srcId) {
            applyOverrideToNode(clone, ov);
          }
        }

        expandedNodes[mappedId] = clone;
        instanceOwnership[mappedId] = {
          instanceRootId: raw.id,
          prefabId,
          sourceNodeId: srcId,
          isInstanceRoot: isRoot,
        };
      }

      // Expand any custom children attached directly under the prefab instance
      for (const extraChildId of raw.childrenIds) {
        expandNode(extraChildId, raw.id);
      }
      return;
    }

    const cloned = deepClone(raw);
    cloned.parentId = parentId;
    expandedNodes[cloned.id] = cloned;
    for (const childId of raw.childrenIds) {
      expandNode(childId, raw.id);
    }
  }

  expandNode(rootNodeId, null);
  return { nodes: expandedNodes, instanceOwnership };
}
