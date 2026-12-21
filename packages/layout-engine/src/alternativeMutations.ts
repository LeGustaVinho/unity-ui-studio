import {
  AlternativeKind,
  AlternativePropertyOverride,
  isLinkedAlternative,
  PrefabAsset,
  RectTransformData,
  RGBA,
  ScreenAlternative,
  ScreenDocument,
  UIComponent,
  UIComponentType,
  UINode,
} from '@unity-ui-studio/schema';
import {
  applyAlternativeOverrideToNode,
  clonePlain,
  deepEqual,
  getBasePropertyValue,
  LAYOUT_GROUP_COMPONENT_TYPES,
  MASKABLE_GRAPHIC_COMPONENT_TYPES,
  readNodePropertyValue,
  resolveScreenAlternativeTree,
} from './alternativeResolver.js';

const RECT_TRANSFORM_KEYS: ReadonlyArray<keyof RectTransformData> = [
  'anchorMin',
  'anchorMax',
  'anchoredPosition',
  'sizeDelta',
  'pivot',
  'rotationZ',
  'scale',
];

function ensureOverridesArray(
  alt: ScreenAlternative
): AlternativePropertyOverride[] {
  if (!alt.overrides) {
    alt.overrides = [];
  }
  return alt.overrides;
}

/**
 * Upserts a property override on a linked alternative ('state' or 'visual').
 * If `value` equals the effective base value on Default, automatically removes the override!
 * Returns whether an override is now present (true) or was cleared to match base (false).
 */
export function upsertAlternativeOverride(
  screen: ScreenDocument,
  alt: ScreenAlternative,
  prefabs: Record<string, PrefabAsset>,
  targetNodeId: string,
  propertyPath: string,
  value: unknown
): boolean {
  const list = ensureOverridesArray(alt);

  // If editing a component that was added specifically in a Visual Option (not on base node),
  // mutate the addedComponent directly instead of piling up an override on top of it.
  if (
    alt.kind === 'visual' &&
    !targetNodeId.includes('::') &&
    propertyPath.startsWith('component:') &&
    alt.addedComponents?.[targetNodeId]
  ) {
    const rest = propertyPath.slice('component:'.length);
    const dotIdx = rest.indexOf('.');
    if (dotIdx !== -1) {
      const compType = rest.slice(0, dotIdx);
      const fieldParts = rest.slice(dotIdx + 1).split('.');
      const addedComp = alt.addedComponents[targetNodeId].find(
        (c) => c.type === compType
      );
      if (addedComp) {
        let cursor = addedComp as unknown as Record<string, unknown>;
        for (let i = 0; i < fieldParts.length - 1; i++) {
          const p = fieldParts[i];
          if (typeof cursor[p] !== 'object' || cursor[p] === null) {
            cursor[p] = {};
          }
          cursor = cursor[p] as Record<string, unknown>;
        }
        cursor[fieldParts[fieldParts.length - 1]] = clonePlain(value);
        return true;
      }
    }
  }

  // Auto-cleanup if new value matches Default
  const baseValue = getBasePropertyValue(
    screen,
    prefabs,
    targetNodeId,
    propertyPath
  );
  const idx = list.findIndex(
    (o) => o.targetNodeId === targetNodeId && o.propertyPath === propertyPath
  );
  if (baseValue !== undefined && deepEqual(baseValue, value)) {
    if (idx >= 0) list.splice(idx, 1);
    return false;
  }

  if (idx >= 0) {
    list[idx].value = clonePlain(value);
  } else {
    list.push({
      targetNodeId,
      propertyPath,
      value: clonePlain(value),
    });
  }
  return true;
}

/**
 * Compares each of the 7 RectTransformData fields individually against base
 * and records/clears overrides only for fields that actually differ.
 */
export function recordRectTransformOverrides(
  screen: ScreenDocument,
  alt: ScreenAlternative,
  prefabs: Record<string, PrefabAsset>,
  targetNodeId: string,
  nextRt: RectTransformData
): number {
  let activeCount = 0;
  for (const key of RECT_TRANSFORM_KEYS) {
    const kept = upsertAlternativeOverride(
      screen,
      alt,
      prefabs,
      targetNodeId,
      `rectTransform.${key}`,
      nextRt[key]
    );
    if (kept) activeCount++;
  }
  return activeCount;
}

/**
 * Adds a subtree of newly created nodes while editing a linked alternative:
 * - 'state' (Smart Unity): inserts into `screen.nodes` with root `active = false` in Default,
 *   and records `{ targetNodeId: rootId, propertyPath: 'active', value: true }` on this State.
 * - 'visual' (Unity Prefab Variant): inserts into `alt.extraNodes` (scoped exclusively to this Visual Option).
 */
export function addSubtreeInLinkedAlternative(
  screen: ScreenDocument,
  alt: ScreenAlternative,
  subtreeNodes: Record<string, UINode>,
  subtreeRootId: string,
  parentId: string,
  index?: number
): { placement: 'shared-inactive-default' | 'visual-extra' } {
  const clonedSubtree = clonePlain(subtreeNodes);
  const rootNode = clonedSubtree[subtreeRootId];
  if (!rootNode) {
    throw new Error(`Subtree root "${subtreeRootId}" missing from subtreeNodes.`);
  }
  rootNode.parentId = parentId;

  if (alt.kind === 'state') {
    const parent = screen.nodes[parentId];
    if (!parent) {
      throw new Error(`Parent node "${parentId}" not found in shared screen hierarchy.`);
    }
    const desiredActive = rootNode.active;
    // Smart Unity: inactive in Default, active in this UI State
    rootNode.active = false;
    for (const [id, n] of Object.entries(clonedSubtree)) {
      screen.nodes[id] = n;
    }
    if (
      index !== undefined &&
      index >= 0 &&
      index <= parent.childrenIds.length
    ) {
      parent.childrenIds.splice(index, 0, subtreeRootId);
    } else {
      parent.childrenIds.push(subtreeRootId);
    }
    if (desiredActive) {
      const list = ensureOverridesArray(alt);
      list.push({
        targetNodeId: subtreeRootId,
        propertyPath: 'active',
        value: true,
      });
    }
    return { placement: 'shared-inactive-default' };
  }

  // Visual Option: extraNodes (Unity Prefab Variant Added GameObjects)
  if (!alt.extraNodes) alt.extraNodes = {};
  for (const [id, n] of Object.entries(clonedSubtree)) {
    alt.extraNodes[id] = n;
  }

  if (alt.extraNodes[parentId] && parentId !== subtreeRootId) {
    // Parent is another extraNode -> insert into its childrenIds directly
    const extraParent = alt.extraNodes[parentId];
    if (!extraParent.childrenIds.includes(subtreeRootId)) {
      if (
        index !== undefined &&
        index >= 0 &&
        index <= extraParent.childrenIds.length
      ) {
        extraParent.childrenIds.splice(index, 0, subtreeRootId);
      } else {
        extraParent.childrenIds.push(subtreeRootId);
      }
    }
  } else if (index !== undefined && index >= 0) {
    if (!alt.extraNodeInsertionOrder) alt.extraNodeInsertionOrder = {};
    alt.extraNodeInsertionOrder[subtreeRootId] = Math.floor(index);
  }

  return { placement: 'visual-extra' };
}

/**
 * Deletes an extraNode (and its extra subtree) from a Visual Option.
 * Returns the deleted IDs, or empty array if target is not an extraNode.
 */
export function deleteExtraNodeSubtree(
  alt: ScreenAlternative,
  nodeId: string
): string[] {
  if (alt.kind !== 'visual' || !alt.extraNodes?.[nodeId]) return [];
  const toDelete: string[] = [];
  const collect = (id: string) => {
    const n = alt.extraNodes?.[id];
    if (!n) return;
    toDelete.push(id);
    for (const cid of n.childrenIds) collect(cid);
  };
  collect(nodeId);

  const root = alt.extraNodes[nodeId];
  if (root.parentId && alt.extraNodes[root.parentId]) {
    alt.extraNodes[root.parentId].childrenIds = alt.extraNodes[
      root.parentId
    ].childrenIds.filter((cid) => cid !== nodeId);
  }

  const deletedSet = new Set(toDelete);
  for (const id of toDelete) {
    delete alt.extraNodes[id];
    if (alt.extraNodeInsertionOrder) {
      delete alt.extraNodeInsertionOrder[id];
    }
  }
  if (alt.overrides) {
    alt.overrides = alt.overrides.filter(
      (o) =>
        !deletedSet.has(o.targetNodeId) &&
        !deletedSet.has(o.targetNodeId.split('::')[0])
    );
  }
  if (Object.keys(alt.extraNodes).length === 0) {
    delete alt.extraNodes;
  }
  if (
    alt.extraNodeInsertionOrder &&
    Object.keys(alt.extraNodeInsertionOrder).length === 0
  ) {
    delete alt.extraNodeInsertionOrder;
  }
  return toDelete;
}

/**
 * Adds a component to a node while editing a linked alternative:
 * - On a Visual Option extraNode: appends directly to `extraNode.components`.
 * - On 'state' (Smart Unity): appends to base node in `screen.nodes` with `enabled: false`,
 *   and records `component:<Type>.enabled = true` on this State.
 * - On 'visual' (Unity Prefab Variant): records in `alt.addedComponents` (and auto-removes
 *   mutually-exclusive base Graphic/LayoutGroup via `alt.removedComponents`).
 */
export function addComponentInLinkedAlternative(
  screen: ScreenDocument,
  alt: ScreenAlternative,
  nodeId: string,
  component: UIComponent
): { ok: boolean; reason?: string } {
  // Extra node inside Visual Option
  if (alt.kind === 'visual' && alt.extraNodes?.[nodeId]) {
    const ex = alt.extraNodes[nodeId];
    if (ex.components.some((c) => c.type === component.type)) {
      return { ok: false, reason: 'Component already exists on node.' };
    }
    if (
      MASKABLE_GRAPHIC_COMPONENT_TYPES.has(component.type) &&
      ex.components.some((c) => MASKABLE_GRAPHIC_COMPONENT_TYPES.has(c.type))
    ) {
      return {
        ok: false,
        reason: 'Unity allows only one MaskableGraphic (Image, RawImage, TMP_Text) per GameObject.',
      };
    }
    if (
      LAYOUT_GROUP_COMPONENT_TYPES.has(component.type) &&
      ex.components.some((c) => LAYOUT_GROUP_COMPONENT_TYPES.has(c.type))
    ) {
      return {
        ok: false,
        reason: 'Unity allows only one LayoutGroup per GameObject.',
      };
    }
    ex.components.push(clonePlain(component));
    return { ok: true };
  }

  const baseNode = screen.nodes[nodeId];
  if (!baseNode) {
    return { ok: false, reason: `Node "${nodeId}" not found.` };
  }

  if (alt.kind === 'state') {
    if (baseNode.components.some((c) => c.type === component.type)) {
      // Already exists on base node -> simply enable it in this state!
      const list = ensureOverridesArray(alt);
      const path = `component:${component.type}.enabled`;
      const idx = list.findIndex(
        (o) => o.targetNodeId === nodeId && o.propertyPath === path
      );
      if (idx >= 0) list[idx].value = true;
      else list.push({ targetNodeId: nodeId, propertyPath: path, value: true });
      return { ok: true };
    }
    if (
      MASKABLE_GRAPHIC_COMPONENT_TYPES.has(component.type) &&
      baseNode.components.some((c) =>
        MASKABLE_GRAPHIC_COMPONENT_TYPES.has(c.type)
      )
    ) {
      return {
        ok: false,
        reason: 'Unity allows only one MaskableGraphic (Image, RawImage, TMP_Text) per GameObject.',
      };
    }
    if (
      LAYOUT_GROUP_COMPONENT_TYPES.has(component.type) &&
      baseNode.components.some((c) => LAYOUT_GROUP_COMPONENT_TYPES.has(c.type))
    ) {
      return {
        ok: false,
        reason: 'Unity allows only one LayoutGroup per GameObject.',
      };
    }
    const baseComp = clonePlain(component);
    baseComp.enabled = false;
    baseNode.components.push(baseComp);
    const list = ensureOverridesArray(alt);
    list.push({
      targetNodeId: nodeId,
      propertyPath: `component:${component.type}.enabled`,
      value: true,
    });
    return { ok: true };
  }

  // Visual Option on a base node
  const hasOnBase = baseNode.components.some((c) => c.type === component.type);
  const removedList = alt.removedComponents?.[nodeId] ?? [];
  const wasRemoved = removedList.includes(component.type);

  if (hasOnBase && wasRemoved) {
    // Restore previously removed base component and clear any conflicting added component
    // from the same mutual-exclusion group (Unity 1-MaskableGraphic / 1-LayoutGroup invariant).
    alt.removedComponents![nodeId] = removedList.filter(
      (t) => t !== component.type
    );
    if (alt.removedComponents![nodeId].length === 0) {
      delete alt.removedComponents![nodeId];
    }
    if (Object.keys(alt.removedComponents!).length === 0) {
      delete alt.removedComponents;
    }
    const restoreConflictGroup = MASKABLE_GRAPHIC_COMPONENT_TYPES.has(
      component.type
    )
      ? MASKABLE_GRAPHIC_COMPONENT_TYPES
      : LAYOUT_GROUP_COMPONENT_TYPES.has(component.type)
        ? LAYOUT_GROUP_COMPONENT_TYPES
        : null;
    if (restoreConflictGroup && alt.addedComponents?.[nodeId]) {
      alt.addedComponents[nodeId] = alt.addedComponents[nodeId].filter(
        (c) => !restoreConflictGroup.has(c.type)
      );
      if (alt.addedComponents[nodeId].length === 0) {
        delete alt.addedComponents[nodeId];
      }
      if (Object.keys(alt.addedComponents).length === 0) {
        delete alt.addedComponents;
      }
    }
    return { ok: true };
  }

  if (hasOnBase) {
    return { ok: false, reason: 'Component already exists on base node.' };
  }

  if (!alt.addedComponents) alt.addedComponents = {};
  if (!alt.addedComponents[nodeId]) alt.addedComponents[nodeId] = [];

  if (alt.addedComponents[nodeId].some((c) => c.type === component.type)) {
    return { ok: false, reason: 'Component already added in this visual option.' };
  }

  // Auto-handle mutually exclusive Graphic / LayoutGroup swaps on Visual Option!
  const conflictGroup = MASKABLE_GRAPHIC_COMPONENT_TYPES.has(component.type)
    ? MASKABLE_GRAPHIC_COMPONENT_TYPES
    : LAYOUT_GROUP_COMPONENT_TYPES.has(component.type)
      ? LAYOUT_GROUP_COMPONENT_TYPES
      : null;

  if (conflictGroup) {
    // Remove conflicting added component if any
    alt.addedComponents[nodeId] = alt.addedComponents[nodeId].filter(
      (c) => !conflictGroup.has(c.type)
    );
    // Mark conflicting base component(s) as removed in this Visual Option
    for (const baseComp of baseNode.components) {
      if (conflictGroup.has(baseComp.type) && baseComp.type !== component.type) {
        if (!alt.removedComponents) alt.removedComponents = {};
        if (!alt.removedComponents[nodeId]) alt.removedComponents[nodeId] = [];
        if (!alt.removedComponents[nodeId].includes(baseComp.type)) {
          alt.removedComponents[nodeId].push(baseComp.type);
        }
      }
    }
  }

  alt.addedComponents[nodeId].push(clonePlain(component));
  return { ok: true };
}

/**
 * Removes a component on a Visual Option (extraNode -> direct splice; addedComponent -> remove;
 * base component -> add to `alt.removedComponents`).
 * For 'state', returns `{ requiresSharedConfirmation: true }` unless caller uses disable (`enabled: false`).
 */
export function removeComponentInLinkedAlternative(
  screen: ScreenDocument,
  alt: ScreenAlternative,
  nodeId: string,
  compType: UIComponentType
): { ok: boolean; mode?: 'extra' | 'added' | 'removed-from-base' | 'shared-state-disabled'; reason?: string } {
  if (alt.kind === 'visual' && alt.extraNodes?.[nodeId]) {
    const ex = alt.extraNodes[nodeId];
    const before = ex.components.length;
    ex.components = ex.components.filter((c) => c.type !== compType);
    return { ok: ex.components.length !== before, mode: 'extra' };
  }

  const baseNode = screen.nodes[nodeId];
  if (!baseNode) {
    return { ok: false, reason: `Node "${nodeId}" not found.` };
  }

  if (alt.kind === 'state') {
    // In UI State, disabling the component preserves the shared prefab!
    if (!baseNode.components.some((c) => c.type === compType)) {
      return { ok: false, reason: `Component "${compType}" not found on node.` };
    }
    const list = ensureOverridesArray(alt);
    const path = `component:${compType}.enabled`;
    const idx = list.findIndex(
      (o) => o.targetNodeId === nodeId && o.propertyPath === path
    );
    if (idx >= 0) list[idx].value = false;
    else list.push({ targetNodeId: nodeId, propertyPath: path, value: false });
    return { ok: true, mode: 'shared-state-disabled' };
  }

  // Visual Option: first check if it was an added component
  if (alt.addedComponents?.[nodeId]?.some((c) => c.type === compType)) {
    alt.addedComponents[nodeId] = alt.addedComponents[nodeId].filter(
      (c) => c.type !== compType
    );
    if (alt.addedComponents[nodeId].length === 0) {
      delete alt.addedComponents[nodeId];
    }
    if (Object.keys(alt.addedComponents).length === 0) {
      delete alt.addedComponents;
    }
    return { ok: true, mode: 'added' };
  }

  if (!baseNode.components.some((c) => c.type === compType)) {
    return { ok: false, reason: `Component "${compType}" not found on node.` };
  }

  if (!alt.removedComponents) alt.removedComponents = {};
  if (!alt.removedComponents[nodeId]) alt.removedComponents[nodeId] = [];
  if (!alt.removedComponents[nodeId].includes(compType)) {
    alt.removedComponents[nodeId].push(compType);
  }
  // Also drop any property overrides for this removed component
  if (alt.overrides) {
    const prefix = `component:${compType}.`;
    alt.overrides = alt.overrides.filter(
      (o) => !(o.targetNodeId === nodeId && o.propertyPath.startsWith(prefix))
    );
  }
  return { ok: true, mode: 'removed-from-base' };
}

/**
 * Swaps a Template instance's prefabId on a Visual Option (reskinning a button/card template).
 */
export function swapTemplateInVisualAlternative(
  screen: ScreenDocument,
  alt: ScreenAlternative,
  prefabs: Record<string, PrefabAsset>,
  nodeId: string,
  newPrefabId: string | null
): { ok: boolean; reason?: string } {
  if (alt.kind !== 'visual') {
    return {
      ok: false,
      reason: 'Template swap override is only available on Visual Option alternatives.',
    };
  }
  const baseNode = screen.nodes[nodeId];
  if (!baseNode?.prefabInstance) {
    return { ok: false, reason: `Node "${nodeId}" is not a template instance.` };
  }
  if (newPrefabId === null || newPrefabId === baseNode.prefabInstance.prefabId) {
    // Revert back to base prefab
    if (alt.overrides) {
      alt.overrides = alt.overrides.filter(
        (o) =>
          !(
            o.targetNodeId === nodeId &&
            o.propertyPath === 'prefabInstance.prefabId'
          )
      );
    }
    return { ok: true };
  }
  if (!prefabs[newPrefabId]) {
    return { ok: false, reason: `Template "${newPrefabId}" not found.` };
  }
  upsertAlternativeOverride(
    screen,
    alt,
    prefabs,
    nodeId,
    'prefabInstance.prefabId',
    newPrefabId
  );
  return { ok: true };
}

/**
 * Reverts property overrides (and optionally visual deltas) on a linked alternative.
 */
export function revertAlternativeOverrides(
  alt: ScreenAlternative,
  filter?: { targetNodeId?: string; propertyPath?: string }
): { revertedCount: number } {
  if (!isLinkedAlternative(alt)) return { revertedCount: 0 };
  let revertedCount = 0;

  if (filter?.targetNodeId && filter?.propertyPath) {
    const before = alt.overrides?.length ?? 0;
    if (alt.overrides) {
      alt.overrides = alt.overrides.filter(
        (o) =>
          !(
            o.targetNodeId === filter.targetNodeId &&
            o.propertyPath === filter.propertyPath
          )
      );
      revertedCount = before - alt.overrides.length;
    }
    return { revertedCount };
  }

  if (filter?.targetNodeId) {
    const target = filter.targetNodeId;
    if (alt.overrides) {
      const before = alt.overrides.length;
      alt.overrides = alt.overrides.filter(
        (o) => o.targetNodeId !== target && !o.targetNodeId.startsWith(`${target}::`)
      );
      revertedCount += before - alt.overrides.length;
    }
    if (alt.addedComponents?.[target]) {
      revertedCount += alt.addedComponents[target].length;
      delete alt.addedComponents[target];
      if (Object.keys(alt.addedComponents).length === 0) {
        delete alt.addedComponents;
      }
    }
    if (alt.removedComponents?.[target]) {
      revertedCount += alt.removedComponents[target].length;
      delete alt.removedComponents[target];
      if (Object.keys(alt.removedComponents).length === 0) {
        delete alt.removedComponents;
      }
    }
    return { revertedCount };
  }

  // Revert ALL overrides/deltas on this alternative
  revertedCount += alt.overrides?.length ?? 0;
  alt.overrides = [];
  if (alt.addedComponents) {
    for (const list of Object.values(alt.addedComponents)) {
      revertedCount += list.length;
    }
    delete alt.addedComponents;
  }
  if (alt.removedComponents) {
    for (const list of Object.values(alt.removedComponents)) {
      revertedCount += list.length;
    }
    delete alt.removedComponents;
  }
  if (alt.extraNodes) {
    revertedCount += Object.keys(alt.extraNodes).length;
    delete alt.extraNodes;
  }
  if (alt.extraNodeInsertionOrder) {
    delete alt.extraNodeInsertionOrder;
  }
  return { revertedCount };
}

/**
 * Applies overrides/deltas from a linked alternative onto Default (`screen.nodes`)
 * and removes those applied deltas from the alternative.
 */
export function applyAlternativeOverridesToDefault(
  screen: ScreenDocument,
  alt: ScreenAlternative,
  _prefabs: Record<string, PrefabAsset>,
  targetNodeId?: string
): { appliedCount: number } {
  if (!isLinkedAlternative(alt)) return { appliedCount: 0 };
  let appliedCount = 0;

  const matchesTarget = (nid: string) =>
    !targetNodeId || nid === targetNodeId || nid.startsWith(`${targetNodeId}::`);

  // 1. Visual Option extraNodes (when applying all)
  if (alt.kind === 'visual' && !targetNodeId && alt.extraNodes) {
    const resolved = resolveScreenAlternativeTree(screen, alt.id);
    for (const [id, ex] of Object.entries(alt.extraNodes)) {
      screen.nodes[id] = clonePlain(ex);
      appliedCount++;
    }
    // Sync updated childrenIds on base parents
    for (const [id, baseNode] of Object.entries(screen.nodes)) {
      if (resolved.nodes[id] && !alt.extraNodes[id]) {
        baseNode.childrenIds = resolved.nodes[id].childrenIds.slice();
      }
    }
    delete alt.extraNodes;
    delete alt.extraNodeInsertionOrder;
  }

  // 2. Visual Option removed/added components
  if (alt.kind === 'visual' && alt.removedComponents) {
    for (const nodeId of Object.keys(alt.removedComponents)) {
      if (!matchesTarget(nodeId)) continue;
      const baseNode = screen.nodes[nodeId];
      if (!baseNode) continue;
      const removeSet = new Set(alt.removedComponents[nodeId]);
      baseNode.components = baseNode.components.filter(
        (c) => !removeSet.has(c.type)
      );
      appliedCount += removeSet.size;
      delete alt.removedComponents[nodeId];
    }
    if (Object.keys(alt.removedComponents).length === 0) {
      delete alt.removedComponents;
    }
  }

  if (alt.kind === 'visual' && alt.addedComponents) {
    for (const nodeId of Object.keys(alt.addedComponents)) {
      if (!matchesTarget(nodeId)) continue;
      const baseNode = screen.nodes[nodeId];
      if (!baseNode) continue;
      for (const comp of alt.addedComponents[nodeId]) {
        baseNode.components = baseNode.components.filter(
          (c) => c.type !== comp.type
        );
        baseNode.components.push(clonePlain(comp));
        appliedCount++;
      }
      delete alt.addedComponents[nodeId];
    }
    if (Object.keys(alt.addedComponents).length === 0) {
      delete alt.addedComponents;
    }
  }

  // 3. Property overrides
  const remaining: AlternativePropertyOverride[] = [];
  for (const ov of alt.overrides ?? []) {
    if (!matchesTarget(ov.targetNodeId)) {
      remaining.push(ov);
      continue;
    }
    const sep = ov.targetNodeId.indexOf('::');
    if (sep !== -1) {
      const instId = ov.targetNodeId.slice(0, sep);
      const srcId = ov.targetNodeId.slice(sep + 2);
      const instNode = screen.nodes[instId];
      if (instNode?.prefabInstance) {
        const list = instNode.prefabInstance.overrides;
        const idx = list.findIndex(
          (o) =>
            o.targetSourceNodeId === srcId && o.propertyPath === ov.propertyPath
        );
        if (idx >= 0) list[idx].value = clonePlain(ov.value);
        else
          list.push({
            targetSourceNodeId: srcId,
            propertyPath: ov.propertyPath,
            value: clonePlain(ov.value),
          });
        appliedCount++;
      }
      continue;
    }
    const baseNode = screen.nodes[ov.targetNodeId];
    if (baseNode) {
      applyAlternativeOverrideToNode(baseNode, ov.propertyPath, ov.value);
      appliedCount++;
    }
  }
  alt.overrides = remaining;

  if (!targetNodeId && alt.popupOptions) {
    screen.popupOptions = clonePlain(alt.popupOptions);
    delete alt.popupOptions;
  }

  return { appliedCount };
}

/**
 * Promotes a linked alternative ('state' or 'visual') to Default while preserving
 * the previous Default as inverse overrides on this alternative (without breaking
 * other linked alternatives).
 */
export function promoteLinkedAlternativeToDefault(
  screen: ScreenDocument,
  alt: ScreenAlternative,
  prefabs: Record<string, PrefabAsset>
): { invertedOverridesCount: number } {
  if (!isLinkedAlternative(alt)) {
    throw new Error('promoteLinkedAlternativeToDefault only applies to linked alternatives.');
  }

  // Capture old base values for every overridden property before applying
  const inverseOverrides: AlternativePropertyOverride[] = [];
  for (const ov of alt.overrides ?? []) {
    const oldVal = getBasePropertyValue(
      screen,
      prefabs,
      ov.targetNodeId,
      ov.propertyPath
    );
    if (oldVal !== undefined) {
      inverseOverrides.push({
        targetNodeId: ov.targetNodeId,
        propertyPath: ov.propertyPath,
        value: clonePlain(oldVal),
      });
    }
  }

  // Capture inverse component swaps for Visual Option
  const inverseAdded: Record<string, UIComponent[]> = {};
  const inverseRemoved: Record<string, UIComponentType[]> = {};
  if (alt.kind === 'visual') {
    if (alt.removedComponents) {
      for (const [nodeId, types] of Object.entries(alt.removedComponents)) {
        const baseNode = screen.nodes[nodeId];
        if (!baseNode) continue;
        for (const t of types) {
          const oldComp = baseNode.components.find((c) => c.type === t);
          if (oldComp) {
            if (!inverseAdded[nodeId]) inverseAdded[nodeId] = [];
            inverseAdded[nodeId].push(clonePlain(oldComp));
          }
        }
      }
    }
    if (alt.addedComponents) {
      for (const [nodeId, comps] of Object.entries(alt.addedComponents)) {
        for (const c of comps) {
          if (!inverseRemoved[nodeId]) inverseRemoved[nodeId] = [];
          inverseRemoved[nodeId].push(c.type);
        }
      }
    }
  }

  const prevPopup = screen.popupOptions ? clonePlain(screen.popupOptions) : undefined;

  // For extraNodes in Visual Option, move them into Default (active = true) and hide them in the previous-default alt
  const movedExtraRootIds: string[] = [];
  if (alt.kind === 'visual' && alt.extraNodes) {
    for (const ex of Object.values(alt.extraNodes)) {
      if (ex.parentId && !alt.extraNodes[ex.parentId]) {
        movedExtraRootIds.push(ex.id);
      }
    }
  }

  applyAlternativeOverridesToDefault(screen, alt, prefabs);

  for (const extraRootId of movedExtraRootIds) {
    inverseOverrides.push({
      targetNodeId: extraRootId,
      propertyPath: 'active',
      value: false,
    });
  }

  alt.overrides = inverseOverrides;
  if (alt.kind === 'visual') {
    if (Object.keys(inverseAdded).length > 0) alt.addedComponents = inverseAdded;
    else delete alt.addedComponents;
    if (Object.keys(inverseRemoved).length > 0) alt.removedComponents = inverseRemoved;
    else delete alt.removedComponents;
  }
  if (prevPopup) {
    alt.popupOptions = prevPopup;
  }
  alt.name = 'Previous Default';

  return { invertedOverridesCount: inverseOverrides.length };
}

/**
 * Extracts property overrides (and visual deltas when kind === 'visual') by comparing
 * a candidate full node tree against a base screen node tree (matched by node ID).
 */
export function extractOverridesFromTrees(
  baseNodes: Record<string, UINode>,
  candidateNodes: Record<string, UINode>,
  kind: 'state' | 'visual'
): {
  overrides: AlternativePropertyOverride[];
  addedComponents: Record<string, UIComponent[]>;
  removedComponents: Record<string, UIComponentType[]>;
  extraNodes: Record<string, UINode>;
  extraNodeInsertionOrder: Record<string, number>;
  unmatchedCandidateNodeIds: string[];
  missingBaseNodeIds: string[];
} {
  const overrides: AlternativePropertyOverride[] = [];
  const addedComponents: Record<string, UIComponent[]> = {};
  const removedComponents: Record<string, UIComponentType[]> = {};
  const extraNodes: Record<string, UINode> = {};
  const extraNodeInsertionOrder: Record<string, number> = {};
  const unmatchedCandidateNodeIds: string[] = [];
  const missingBaseNodeIds: string[] = [];

  for (const [baseId, baseNode] of Object.entries(baseNodes)) {
    const cand = candidateNodes[baseId];
    if (!cand) {
      missingBaseNodeIds.push(baseId);
      // In linked mode, a missing node from candidate is represented as active = false
      if (baseNode.active !== false) {
        overrides.push({
          targetNodeId: baseId,
          propertyPath: 'active',
          value: false,
        });
      }
      continue;
    }

    if (cand.name !== baseNode.name) {
      overrides.push({
        targetNodeId: baseId,
        propertyPath: 'name',
        value: cand.name,
      });
    }
    if (cand.active !== baseNode.active) {
      overrides.push({
        targetNodeId: baseId,
        propertyPath: 'active',
        value: cand.active,
      });
    }
    for (const rtKey of RECT_TRANSFORM_KEYS) {
      if (!deepEqual(baseNode.rectTransform[rtKey], cand.rectTransform[rtKey])) {
        overrides.push({
          targetNodeId: baseId,
          propertyPath: `rectTransform.${rtKey}`,
          value: clonePlain(cand.rectTransform[rtKey]),
        });
      }
    }

    // Prefab instance diffs
    if (baseNode.prefabInstance && cand.prefabInstance) {
      if (
        kind === 'visual' &&
        cand.prefabInstance.prefabId !== baseNode.prefabInstance.prefabId
      ) {
        overrides.push({
          targetNodeId: baseId,
          propertyPath: 'prefabInstance.prefabId',
          value: cand.prefabInstance.prefabId,
        });
      }
      // Diff prefabInstance overrides -> record as "<instId>::<srcId>"
      const baseOvMap = new Map<string, unknown>();
      for (const ov of baseNode.prefabInstance.overrides) {
        baseOvMap.set(`${ov.targetSourceNodeId}::${ov.propertyPath}`, ov.value);
      }
      for (const ov of cand.prefabInstance.overrides) {
        const key = `${ov.targetSourceNodeId}::${ov.propertyPath}`;
        if (!baseOvMap.has(key) || !deepEqual(baseOvMap.get(key), ov.value)) {
          overrides.push({
            targetNodeId: `${baseId}::${ov.targetSourceNodeId}`,
            propertyPath: ov.propertyPath,
            value: clonePlain(ov.value),
          });
        }
      }
    }

    // Component diffs
    const baseCompByType = new Map<UIComponentType, UIComponent>();
    for (const c of baseNode.components) baseCompByType.set(c.type, c);
    const candCompByType = new Map<UIComponentType, UIComponent>();
    for (const c of cand.components) candCompByType.set(c.type, c);

    for (const [compType, baseComp] of baseCompByType.entries()) {
      const candComp = candCompByType.get(compType);
      if (!candComp) {
        if (kind === 'visual') {
          if (!removedComponents[baseId]) removedComponents[baseId] = [];
          removedComponents[baseId].push(compType);
        } else if (baseComp.enabled) {
          overrides.push({
            targetNodeId: baseId,
            propertyPath: `component:${compType}.enabled`,
            value: false,
          });
        }
        continue;
      }

      // Diff top-level component fields
      const baseRec = baseComp as unknown as Record<string, unknown>;
      const candRec = candComp as unknown as Record<string, unknown>;
      const allKeys = new Set([
        ...Object.keys(baseRec),
        ...Object.keys(candRec),
      ]);
      for (const field of allKeys) {
        if (field === 'type') continue;
        if (!deepEqual(baseRec[field], candRec[field])) {
          overrides.push({
            targetNodeId: baseId,
            propertyPath: `component:${compType}.${field}`,
            value: clonePlain(candRec[field]),
          });
        }
      }
    }

    if (kind === 'visual') {
      for (const [compType, candComp] of candCompByType.entries()) {
        if (!baseCompByType.has(compType)) {
          if (!addedComponents[baseId]) addedComponents[baseId] = [];
          addedComponents[baseId].push(clonePlain(candComp));
        }
      }
    }
  }

  // Extra nodes present in candidate but not in base
  for (const [candId, candNode] of Object.entries(candidateNodes)) {
    if (baseNodes[candId]) continue;
    if (kind === 'visual') {
      // Only include if its ancestor chain connects to a base node
      let cursor: UINode | undefined = candNode;
      let reachesBase = false;
      const seen = new Set<string>();
      while (cursor && cursor.parentId && !seen.has(cursor.id)) {
        seen.add(cursor.id);
        if (baseNodes[cursor.parentId]) {
          reachesBase = true;
          break;
        }
        cursor = candidateNodes[cursor.parentId];
      }
      if (reachesBase) {
        extraNodes[candId] = clonePlain(candNode);
        if (candNode.parentId && baseNodes[candNode.parentId]) {
          const candParent = candidateNodes[candNode.parentId];
          const idx = candParent?.childrenIds.indexOf(candId) ?? -1;
          if (idx >= 0) extraNodeInsertionOrder[candId] = idx;
        }
      } else {
        unmatchedCandidateNodeIds.push(candId);
      }
    } else {
      unmatchedCandidateNodeIds.push(candId);
    }
  }

  return {
    overrides,
    addedComponents,
    removedComponents,
    extraNodes,
    extraNodeInsertionOrder,
    unmatchedCandidateNodeIds,
    missingBaseNodeIds,
  };
}

export interface ConvertAlternativeResult {
  fromKind: AlternativeKind;
  toKind: AlternativeKind;
  extractedOverrides?: number;
  droppedVisualDeltas?: number;
  unmatchedNodeIds?: string[];
  materializedNodeCount?: number;
}

/**
 * Converts a ScreenAlternative between 'state', 'visual', and 'standalone'.
 */
export function convertAlternativeKind(
  screen: ScreenDocument,
  alt: ScreenAlternative,
  _prefabs: Record<string, PrefabAsset>,
  targetKind: AlternativeKind,
  opts?: { force?: boolean }
): ConvertAlternativeResult {
  const fromKind = alt.kind;
  if (fromKind === targetKind) {
    return { fromKind, toKind: targetKind };
  }

  // Linked -> Standalone: materialize full tree and detach
  if (targetKind === 'standalone') {
    const resolved = resolveScreenAlternativeTree(screen, alt.id);
    alt.kind = 'standalone';
    alt.rootNodeId = resolved.rootNodeId;
    alt.nodes = clonePlain(resolved.nodes);
    delete alt.overrides;
    delete alt.addedComponents;
    delete alt.removedComponents;
    delete alt.extraNodes;
    delete alt.extraNodeInsertionOrder;
    return {
      fromKind,
      toKind: 'standalone',
      materializedNodeCount: Object.keys(alt.nodes).length,
    };
  }

  // State -> Visual: lossless promotion
  if (fromKind === 'state' && targetKind === 'visual') {
    alt.kind = 'visual';
    if (!alt.overrides) alt.overrides = [];
    return { fromKind, toKind: 'visual' };
  }

  // Visual -> State: check for visual-only deltas
  if (fromKind === 'visual' && targetKind === 'state') {
    const addedCount = Object.values(alt.addedComponents ?? {}).reduce(
      (sum, arr) => sum + arr.length,
      0
    );
    const removedCount = Object.values(alt.removedComponents ?? {}).reduce(
      (sum, arr) => sum + arr.length,
      0
    );
    const extraCount = Object.keys(alt.extraNodes ?? {}).length;
    const swapCount = (alt.overrides ?? []).filter(
      (o) => o.propertyPath === 'prefabInstance.prefabId'
    ).length;
    const totalVisualOnly = addedCount + removedCount + extraCount + swapCount;

    if (totalVisualOnly > 0 && !opts?.force) {
      throw new Error(
        `Visual Option "${alt.name}" has ${totalVisualOnly} visual-only delta(s) (added/removed components, template swaps, or extra nodes) that cannot be represented in a shared-prefab UI State. Pass force=true to discard them or convert to "standalone".`
      );
    }

    alt.kind = 'state';
    alt.overrides = (alt.overrides ?? []).filter(
      (o) => o.propertyPath !== 'prefabInstance.prefabId'
    );
    delete alt.addedComponents;
    delete alt.removedComponents;
    delete alt.extraNodes;
    delete alt.extraNodeInsertionOrder;
    return {
      fromKind,
      toKind: 'state',
      droppedVisualDeltas: totalVisualOnly,
    };
  }

  // Standalone -> State | Visual: diff against Default
  const extracted = extractOverridesFromTrees(
    screen.nodes,
    alt.nodes ?? {},
    targetKind
  );
  alt.kind = targetKind;
  alt.overrides = extracted.overrides;
  delete alt.rootNodeId;
  delete alt.nodes;

  if (targetKind === 'visual') {
    if (Object.keys(extracted.addedComponents).length > 0) {
      alt.addedComponents = extracted.addedComponents;
    }
    if (Object.keys(extracted.removedComponents).length > 0) {
      alt.removedComponents = extracted.removedComponents;
    }
    if (Object.keys(extracted.extraNodes).length > 0) {
      alt.extraNodes = extracted.extraNodes;
    }
    if (Object.keys(extracted.extraNodeInsertionOrder).length > 0) {
      alt.extraNodeInsertionOrder = extracted.extraNodeInsertionOrder;
    }
  } else {
    delete alt.addedComponents;
    delete alt.removedComponents;
    delete alt.extraNodes;
    delete alt.extraNodeInsertionOrder;
  }

  return {
    fromKind,
    toKind: targetKind,
    extractedOverrides: extracted.overrides.length,
    unmatchedNodeIds: extracted.unmatchedCandidateNodeIds,
  };
}

export interface BatchReskinOperation {
  replaceFonts?: Array<{ from: string | null; to: string | null }>;
  replaceSprites?: Array<{ from: string | null; to: string | null }>;
  replaceColors?: Array<{ from: RGBA; to: RGBA; tolerance?: number }>;
}

function rgbaMatches(a: RGBA | undefined, b: RGBA, tolerance = 0.015): boolean {
  if (!a) return false;
  return (
    Math.abs(a.r - b.r) <= tolerance &&
    Math.abs(a.g - b.g) <= tolerance &&
    Math.abs(a.b - b.b) <= tolerance &&
    Math.abs(a.a - b.a) <= tolerance
  );
}

/**
 * Performs bulk reskin replacements (fonts, sprites, colors) across a Visual Option
 * by recording clean per-node overrides (or updating Visual Option extraNodes directly).
 */
export function batchReskinAlternative(
  screen: ScreenDocument,
  alt: ScreenAlternative,
  prefabs: Record<string, PrefabAsset>,
  op: BatchReskinOperation
): { updatedOverrides: number; affectedNodeIds: string[] } {
  if (alt.kind !== 'visual') {
    throw new Error('Batch reskin is only supported on Visual Option alternatives.');
  }
  const resolved = resolveScreenAlternativeTree(screen, alt.id);
  const affected = new Set<string>();
  let updatedOverrides = 0;

  for (const [nodeId, node] of Object.entries(resolved.nodes)) {
    const isExtra = Boolean(alt.extraNodes?.[nodeId]);
    const targetNode = isExtra ? alt.extraNodes![nodeId] : node;

    for (const comp of targetNode.components) {
      // 1. Replace Fonts on TMP_Text
      if (comp.type === 'TMP_Text' && op.replaceFonts?.length) {
        for (const rule of op.replaceFonts) {
          if ((comp.fontId ?? null) === (rule.from ?? null)) {
            if (isExtra) {
              comp.fontId = rule.to;
            } else {
              upsertAlternativeOverride(
                screen,
                alt,
                prefabs,
                nodeId,
                'component:TMP_Text.fontId',
                rule.to
              );
            }
            affected.add(nodeId);
            updatedOverrides++;
            break;
          }
        }
      }

      // 2. Replace Sprites on Image
      if (comp.type === 'Image' && op.replaceSprites?.length) {
        for (const rule of op.replaceSprites) {
          if ((comp.spriteId ?? null) === (rule.from ?? null)) {
            if (isExtra) {
              comp.spriteId = rule.to;
            } else {
              upsertAlternativeOverride(
                screen,
                alt,
                prefabs,
                nodeId,
                'component:Image.spriteId',
                rule.to
              );
            }
            affected.add(nodeId);
            updatedOverrides++;
            break;
          }
        }
      }

      // 3. Replace Colors on Image / TMP_Text / RawImage
      if (
        (comp.type === 'Image' ||
          comp.type === 'TMP_Text' ||
          comp.type === 'RawImage') &&
        op.replaceColors?.length
      ) {
        for (const rule of op.replaceColors) {
          if (rgbaMatches(comp.color, rule.from, rule.tolerance)) {
            if (isExtra) {
              comp.color = clonePlain(rule.to);
            } else {
              upsertAlternativeOverride(
                screen,
                alt,
                prefabs,
                nodeId,
                `component:${comp.type}.color`,
                clonePlain(rule.to)
              );
            }
            affected.add(nodeId);
            updatedOverrides++;
            break;
          }
        }
      }
    }
  }

  return {
    updatedOverrides,
    affectedNodeIds: Array.from(affected),
  };
}

/**
 * Removes any orphaned overrides, added/removed components, or extraNodes across
 * all linked alternatives on a screen after base nodes or components are deleted from Default.
 */
export function pruneOrphanedAlternativeDeltas(
  screen: ScreenDocument
): { prunedOverrides: number; prunedExtraNodes: number } {
  let prunedOverrides = 0;
  let prunedExtraNodes = 0;
  if (!screen.alternatives) return { prunedOverrides, prunedExtraNodes };

  for (const alt of Object.values(screen.alternatives)) {
    if (!isLinkedAlternative(alt)) continue;

    // 1. Prune extraNodes whose root parent no longer exists in screen.nodes
    if (alt.kind === 'visual' && alt.extraNodes) {
      const orphanedRoots: string[] = [];
      for (const ex of Object.values(alt.extraNodes)) {
        if (!ex.parentId) {
          orphanedRoots.push(ex.id);
        } else if (!alt.extraNodes[ex.parentId] && !screen.nodes[ex.parentId]) {
          orphanedRoots.push(ex.id);
        }
      }
      for (const rootId of orphanedRoots) {
        const removed = deleteExtraNodeSubtree(alt, rootId);
        prunedExtraNodes += removed.length;
      }
    }

    // 2. Prune addedComponents / removedComponents for deleted base nodes or deleted base components
    if (alt.addedComponents) {
      for (const nodeId of Object.keys(alt.addedComponents)) {
        if (!screen.nodes[nodeId]) {
          delete alt.addedComponents[nodeId];
        }
      }
      if (Object.keys(alt.addedComponents).length === 0) {
        delete alt.addedComponents;
      }
    }
    if (alt.removedComponents) {
      for (const nodeId of Object.keys(alt.removedComponents)) {
        const baseNode = screen.nodes[nodeId];
        if (!baseNode) {
          delete alt.removedComponents[nodeId];
        } else {
          alt.removedComponents[nodeId] = alt.removedComponents[nodeId].filter(
            (t) => baseNode.components.some((c) => c.type === t)
          );
          if (alt.removedComponents[nodeId].length === 0) {
            delete alt.removedComponents[nodeId];
          }
        }
      }
      if (Object.keys(alt.removedComponents).length === 0) {
        delete alt.removedComponents;
      }
    }

    // 3. Prune overrides referencing deleted base nodes or removed base components
    if (alt.overrides) {
      const before = alt.overrides.length;
      alt.overrides = alt.overrides.filter((ov) => {
        const sep = ov.targetNodeId.indexOf('::');
        const ownerId = sep !== -1 ? ov.targetNodeId.slice(0, sep) : ov.targetNodeId;
        const baseNode = screen.nodes[ownerId];
        if (!baseNode) return false;
        if (sep !== -1) {
          return Boolean(baseNode.prefabInstance);
        }
        if (ov.propertyPath === 'prefabInstance.prefabId') {
          return Boolean(baseNode.prefabInstance);
        }
        if (ov.propertyPath.startsWith('component:')) {
          const rest = ov.propertyPath.slice('component:'.length);
          const dotIdx = rest.indexOf('.');
          if (dotIdx === -1) return false;
          const compType = rest.slice(0, dotIdx) as UIComponentType;
          const hasOnBase = baseNode.components.some((c) => c.type === compType);
          const hasInAdded = Boolean(
            alt.addedComponents?.[ownerId]?.some((c) => c.type === compType)
          );
          const isRemoved = Boolean(
            alt.removedComponents?.[ownerId]?.includes(compType)
          );
          // Allow keeping if present on base (and not removed), or in addedComponents, or on prefab instance
          return (
            (hasOnBase && !isRemoved) ||
            hasInAdded ||
            Boolean(baseNode.prefabInstance)
          );
        }
        return true;
      });
      prunedOverrides += before - alt.overrides.length;
    }
  }

  return { prunedOverrides, prunedExtraNodes };
}

/**
 * Helper to read the currently resolved value of a property on a screen/alternative view.
 */
export function readResolvedAlternativeProperty(
  screen: ScreenDocument,
  alternativeId: string | null | undefined,
  nodeId: string,
  propertyPath: string
): unknown {
  const view = resolveScreenAlternativeTree(screen, alternativeId);
  return readNodePropertyValue(view.nodes[nodeId], propertyPath);
}
