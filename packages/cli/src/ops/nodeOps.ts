import {
  createDefaultComponent,
  createId,
  createNode,
  createWidgetSubtree,
  ImageComponent,
  isLinkedAlternative,
  RectTransformData,
  ScreenAlternative,
  ScreenDocument,
  UINode,
  UIStudioProject,
  Vec2,
} from '@unity-ui-studio/schema';
import {
  addSubtreeInLinkedAlternative,
  applyAnchorPreset,
  applyStretchOffsets,
  computeCanvasMetrics,
  deleteExtraNodeSubtree,
  expandNodeTreeWithPrefabs,
  pruneOrphanedAlternativeDeltas,
  reanchorPreservingVisualRect,
  recordRectTransformOverrides,
  reparentPreservingVisualRect,
  repivotPreservingVisualRect,
  resolveScreenAlternativeTree,
  resolveTreeLayout,
  StretchOffsets,
  UNITY_ANCHOR_PRESETS,
  upsertAlternativeOverride,
} from '@unity-ui-studio/layout-engine';
import { validationError } from '../core/errors.js';
import {
  buildNodePathIndex,
  getScreenTargetNodes,
  resolveDevicePresetRef,
  resolveNodeRef,
  resolveScreenRef,
  resolveSpriteRef,
  resolveTemplateRef,
} from '../core/refs.js';
import { assertValidProject, cloneProject } from './projectOps.js';

export type WidgetKind = Parameters<typeof createWidgetSubtree>[0];

export const ALL_WIDGET_KINDS: readonly WidgetKind[] = [
  'Empty',
  'Image',
  'RawImage',
  'TMP_Text',
  'Button',
  'Toggle',
  'ToggleGroup',
  'Slider',
  'TMP_InputField',
  'TMP_Dropdown',
  'ScrollRect',
  'Mask',
  'Canvas',
  'HorizontalLayout',
  'VerticalLayout',
  'GridLayout',
] as const;

export interface EditableContainerRef {
  kind: 'screen' | 'template';
  screenId?: string;
  alternativeId?: string | null;
  templateId?: string;
  rootNodeId: string;
  nodes: Record<string, UINode>;
  screen?: ScreenDocument;
  alternative?: ScreenAlternative | null;
  isLinkedAlternative?: boolean;
}

export function resolveEditableContainer(
  project: UIStudioProject,
  target: {
    screenRef?: string;
    alternativeRef?: string | null;
    templateRef?: string;
  }
): EditableContainerRef {
  if (target.templateRef) {
    const tpl = resolveTemplateRef(project, target.templateRef);
    return {
      kind: 'template',
      templateId: tpl.id,
      rootNodeId: tpl.rootNodeId,
      nodes: tpl.nodes,
      isLinkedAlternative: false,
    };
  }
  if (!target.screenRef) {
    throw validationError('Either screen or template reference is required.');
  }
  const screen = resolveScreenRef(project, target.screenRef);
  const view = getScreenTargetNodes(screen, target.alternativeRef);
  return {
    kind: 'screen',
    screenId: screen.id,
    alternativeId: view.alternative?.id ?? null,
    rootNodeId: view.rootNodeId,
    nodes: view.nodes,
    screen,
    alternative: view.alternative,
    isLinkedAlternative: Boolean(view.alternative && isLinkedAlternative(view.alternative)),
  };
}

/**
 * Refreshes `container.nodes` from the underlying screen + linked alternative after a delta write.
 */
export function refreshContainerNodes(container: EditableContainerRef): void {
  if (container.isLinkedAlternative && container.screen && container.alternative) {
    const resolved = resolveScreenAlternativeTree(
      container.screen,
      container.alternative.id
    );
    container.nodes = resolved.nodes;
    container.rootNodeId = resolved.rootNodeId;
  }
}

function getParentSizeForNode(
  project: UIStudioProject,
  container: EditableContainerRef,
  nodeId: string,
  deviceRef?: string
): { width: number; height: number } {
  const device = resolveDevicePresetRef(project, deviceRef);
  const metrics = computeCanvasMetrics(
    project.canvasConfig,
    { x: device.width, y: device.height },
    device.dpi
  );
  const expanded = expandNodeTreeWithPrefabs(
    container.rootNodeId,
    container.nodes,
    project.prefabs
  );
  const layout = resolveTreeLayout(
    container.rootNodeId,
    expanded.nodes,
    { x: metrics.canvasWidth, y: metrics.canvasHeight },
    {
      sprites: project.assets.sprites,
      fonts: project.assets.fonts,
      referencePixelsPerUnit: metrics.referencePixelsPerUnit,
    }
  );
  const rect = layout[nodeId];
  if (rect) {
    return { width: rect.parentWidth, height: rect.parentHeight };
  }
  return { width: metrics.canvasWidth, height: metrics.canvasHeight };
}

export function findAnchorPreset(presetId: string) {
  const needle = presetId.trim().toLowerCase();
  const aliasMap: Record<string, string> = {
    center: 'middle-center',
    stretch: 'stretch-full',
    full: 'stretch-full',
    fill: 'stretch-full',
  };
  const targetId = aliasMap[needle] ?? needle;
  const preset = UNITY_ANCHOR_PRESETS.find(
    (p) =>
      p.id.toLowerCase() === targetId ||
      p.label.toLowerCase() === needle
  );
  if (!preset) {
    throw validationError(
      `Unknown anchor preset "${presetId}". Valid presets: ${UNITY_ANCHOR_PRESETS.map((p) => p.id).join(', ')}`
    );
  }
  return preset;
}

export function addWidgetNodeOp(
  project: UIStudioProject,
  container: EditableContainerRef,
  opts: {
    widget: WidgetKind;
    parentRef?: string;
    name?: string;
    position?: Vec2;
    size?: Vec2;
    anchorPreset?: string;
    index?: number;
  }
): { rootNode: UINode; createdIds: string[] } {
  const parent = resolveNodeRef(
    container.rootNodeId,
    container.nodes,
    opts.parentRef ?? 'root'
  );
  const subtree = createWidgetSubtree(
    opts.widget,
    parent.id,
    opts.position ?? { x: 0, y: 0 }
  );

  const subMap: Record<string, UINode> = {};
  for (const n of subtree.nodes) {
    subMap[n.id] = n;
  }
  const root = subMap[subtree.rootId];
  if (opts.name) root.name = opts.name.trim();
  if (opts.size) root.rectTransform.sizeDelta = { ...opts.size };

  if (container.isLinkedAlternative && container.screen && container.alternative) {
    addSubtreeInLinkedAlternative(
      container.screen,
      container.alternative,
      subMap,
      subtree.rootId,
      parent.id,
      opts.index
    );
    refreshContainerNodes(container);
    const liveRoot = container.nodes[subtree.rootId];
    if (opts.anchorPreset && liveRoot) {
      const preset = findAnchorPreset(opts.anchorPreset);
      const parentSize = getParentSizeForNode(project, container, liveRoot.id);
      const nextRt = applyAnchorPreset(
        liveRoot.rectTransform,
        preset,
        parentSize.width,
        parentSize.height,
        { alsoSetPivot: true, alsoSetPosition: opts.position === undefined }
      );
      if (opts.position) nextRt.anchoredPosition = { ...opts.position };
      if (opts.size && !preset.id.includes('stretch')) {
        nextRt.sizeDelta = { ...opts.size };
      }
      if (container.alternative.extraNodes?.[liveRoot.id]) {
        container.alternative.extraNodes[liveRoot.id].rectTransform = nextRt;
      } else if (container.screen.nodes[liveRoot.id]) {
        container.screen.nodes[liveRoot.id].rectTransform = nextRt;
      }
      refreshContainerNodes(container);
    }
    assertValidProject(project);
    return {
      rootNode: container.nodes[subtree.rootId] ?? root,
      createdIds: subtree.nodes.map((n) => n.id),
    };
  }

  for (const n of subtree.nodes) {
    container.nodes[n.id] = n;
  }

  if (
    opts.index !== undefined &&
    opts.index >= 0 &&
    opts.index < parent.childrenIds.length
  ) {
    parent.childrenIds.splice(opts.index, 0, root.id);
  } else {
    parent.childrenIds.push(root.id);
  }

  if (opts.anchorPreset) {
    const preset = findAnchorPreset(opts.anchorPreset);
    const parentSize = getParentSizeForNode(project, container, root.id);
    root.rectTransform = applyAnchorPreset(
      root.rectTransform,
      preset,
      parentSize.width,
      parentSize.height,
      { alsoSetPivot: true, alsoSetPosition: opts.position === undefined }
    );
    if (opts.position) {
      root.rectTransform.anchoredPosition = { ...opts.position };
    }
    if (opts.size && !preset.id.includes('stretch')) {
      root.rectTransform.sizeDelta = { ...opts.size };
    }
  }

  assertValidProject(project);
  return { rootNode: root, createdIds: subtree.nodes.map((n) => n.id) };
}

export function dropSpriteNodeOp(
  project: UIStudioProject,
  container: EditableContainerRef,
  opts: {
    spriteRef: string;
    parentRef?: string;
    position?: Vec2;
    name?: string;
    atlasRef?: string;
  }
): UINode {
  const sprite = resolveSpriteRef(project, opts.spriteRef);
  const parent = resolveNodeRef(
    container.rootNodeId,
    container.nodes,
    opts.parentRef ?? 'root'
  );
  const img = createDefaultComponent('Image') as ImageComponent;
  img.spriteId = sprite.id;
  if (opts.atlasRef) img.spriteAtlasId = opts.atlasRef;
  const hasBorder =
    sprite.border.left > 0 ||
    sprite.border.right > 0 ||
    sprite.border.top > 0 ||
    sprite.border.bottom > 0;
  img.imageType = hasBorder ? 'Sliced' : 'Simple';
  img.preserveAspect = !hasBorder;

  const node = createNode(
    opts.name?.trim() || sprite.name,
    parent.id,
    {
      anchoredPosition: opts.position ?? { x: 0, y: 0 },
      sizeDelta: {
        x: Math.max(32, Math.min(800, sprite.width || 200)),
        y: Math.max(32, Math.min(800, sprite.height || 200)),
      },
    },
    [img]
  );
  if (container.isLinkedAlternative && container.screen && container.alternative) {
    addSubtreeInLinkedAlternative(
      container.screen,
      container.alternative,
      { [node.id]: node },
      node.id,
      parent.id
    );
    refreshContainerNodes(container);
    assertValidProject(project);
    return container.nodes[node.id] ?? node;
  }
  container.nodes[node.id] = node;
  parent.childrenIds.push(node.id);
  assertValidProject(project);
  return node;
}

export function updateNodeOp(
  project: UIStudioProject,
  container: EditableContainerRef,
  nodeRef: string,
  partial: {
    name?: string;
    active?: boolean;
    locked?: boolean;
    rectTransform?: Partial<RectTransformData>;
  }
): UINode {
  const node = resolveNodeRef(container.rootNodeId, container.nodes, nodeRef);
  if (container.isLinkedAlternative && container.screen && container.alternative) {
    const alt = container.alternative;
    if (alt.kind === 'visual' && alt.extraNodes?.[node.id]) {
      const ex = alt.extraNodes[node.id];
      if (partial.name !== undefined) ex.name = partial.name.trim() || ex.name;
      if (partial.active !== undefined) ex.active = partial.active;
      if (partial.locked !== undefined) ex.locked = partial.locked;
      if (partial.rectTransform) {
        ex.rectTransform = { ...ex.rectTransform, ...partial.rectTransform };
      }
    } else {
      if (partial.locked !== undefined && container.screen.nodes[node.id]) {
        container.screen.nodes[node.id].locked = partial.locked;
      }
      if (partial.name !== undefined) {
        upsertAlternativeOverride(
          container.screen,
          alt,
          project.prefabs,
          node.id,
          'name',
          partial.name.trim() || node.name
        );
      }
      if (partial.active !== undefined) {
        upsertAlternativeOverride(
          container.screen,
          alt,
          project.prefabs,
          node.id,
          'active',
          partial.active
        );
      }
      if (partial.rectTransform) {
        const nextRt = { ...node.rectTransform, ...partial.rectTransform };
        recordRectTransformOverrides(
          container.screen,
          alt,
          project.prefabs,
          node.id,
          nextRt
        );
      }
    }
    refreshContainerNodes(container);
    assertValidProject(project);
    return container.nodes[node.id] ?? node;
  }

  if (partial.name !== undefined) node.name = partial.name.trim() || node.name;
  if (partial.active !== undefined) node.active = partial.active;
  if (partial.locked !== undefined) node.locked = partial.locked;
  if (partial.rectTransform) {
    node.rectTransform = {
      ...node.rectTransform,
      ...partial.rectTransform,
    };
  }
  assertValidProject(project);
  return node;
}

function writeNodeRectTransformInContainer(
  project: UIStudioProject,
  container: EditableContainerRef,
  nodeId: string,
  nextRt: RectTransformData
): UINode {
  if (container.isLinkedAlternative && container.screen && container.alternative) {
    const alt = container.alternative;
    if (alt.kind === 'visual' && alt.extraNodes?.[nodeId]) {
      alt.extraNodes[nodeId].rectTransform = nextRt;
    } else {
      recordRectTransformOverrides(
        container.screen,
        alt,
        project.prefabs,
        nodeId,
        nextRt
      );
    }
    refreshContainerNodes(container);
    assertValidProject(project);
    return container.nodes[nodeId];
  }
  container.nodes[nodeId].rectTransform = nextRt;
  assertValidProject(project);
  return container.nodes[nodeId];
}

export function applyNodeAnchorPresetOp(
  project: UIStudioProject,
  container: EditableContainerRef,
  nodeRef: string,
  presetId: string,
  opts?: { alsoSetPivot?: boolean; alsoSetPosition?: boolean }
): UINode {
  const node = resolveNodeRef(container.rootNodeId, container.nodes, nodeRef);
  const preset = findAnchorPreset(presetId);
  const parentSize = getParentSizeForNode(project, container, node.id);
  const nextRt = applyAnchorPreset(
    node.rectTransform,
    preset,
    parentSize.width,
    parentSize.height,
    opts
  );
  return writeNodeRectTransformInContainer(project, container, node.id, nextRt);
}

export function applyNodeStretchOffsetsOp(
  project: UIStudioProject,
  container: EditableContainerRef,
  nodeRef: string,
  partial: Partial<StretchOffsets>
): UINode {
  const node = resolveNodeRef(container.rootNodeId, container.nodes, nodeRef);
  const nextRt = applyStretchOffsets(node.rectTransform, partial);
  return writeNodeRectTransformInContainer(project, container, node.id, nextRt);
}

export function reanchorNodeOp(
  project: UIStudioProject,
  container: EditableContainerRef,
  nodeRef: string,
  anchorMin: Vec2,
  anchorMax: Vec2
): UINode {
  const node = resolveNodeRef(container.rootNodeId, container.nodes, nodeRef);
  const parentSize = getParentSizeForNode(project, container, node.id);
  const nextRt = reanchorPreservingVisualRect(
    node.rectTransform,
    anchorMin,
    anchorMax,
    parentSize.width,
    parentSize.height
  );
  return writeNodeRectTransformInContainer(project, container, node.id, nextRt);
}

export function repivotNodeOp(
  project: UIStudioProject,
  container: EditableContainerRef,
  nodeRef: string,
  pivot: Vec2
): UINode {
  const node = resolveNodeRef(container.rootNodeId, container.nodes, nodeRef);
  const parentSize = getParentSizeForNode(project, container, node.id);
  const nextRt = repivotPreservingVisualRect(
    node.rectTransform,
    pivot,
    parentSize.width,
    parentSize.height
  );
  return writeNodeRectTransformInContainer(project, container, node.id, nextRt);
}

export function reparentNodeOp(
  project: UIStudioProject,
  container: EditableContainerRef,
  nodeRef: string,
  newParentRef: string,
  opts?: { index?: number; keepVisual?: boolean }
): UINode {
  const node = resolveNodeRef(container.rootNodeId, container.nodes, nodeRef);
  const newParent = resolveNodeRef(
    container.rootNodeId,
    container.nodes,
    newParentRef
  );

  if (node.id === container.rootNodeId) {
    throw validationError('Cannot reparent the root node.');
  }
  if (node.id === newParent.id) {
    throw validationError('Cannot reparent a node onto itself.');
  }
  // Cycle check
  let cursor: UINode | undefined = newParent;
  while (cursor) {
    if (cursor.id === node.id) {
      throw validationError('Cannot reparent a node into one of its own descendants.');
    }
    cursor = cursor.parentId ? container.nodes[cursor.parentId] : undefined;
  }

  let nextRectTransform: RectTransformData | null = null;
  if (opts?.keepVisual !== false && node.parentId !== newParent.id) {
    const device = resolveDevicePresetRef(project);
    const metrics = computeCanvasMetrics(
      project.canvasConfig,
      { x: device.width, y: device.height },
      device.dpi
    );
    const expanded = expandNodeTreeWithPrefabs(
      container.rootNodeId,
      container.nodes,
      project.prefabs
    );
    const layout = resolveTreeLayout(
      container.rootNodeId,
      expanded.nodes,
      { x: metrics.canvasWidth, y: metrics.canvasHeight },
      {
        sprites: project.assets.sprites,
        fonts: project.assets.fonts,
        referencePixelsPerUnit: metrics.referencePixelsPerUnit,
      }
    );
    const oldRect = layout[node.id];
    const newParentRect = layout[newParent.id];
    if (oldRect && newParentRect) {
      nextRectTransform = reparentPreservingVisualRect(
        node.rectTransform,
        oldRect,
        newParentRect
      );
    }
  }

  if (container.isLinkedAlternative && container.screen && container.alternative) {
    if (container.alternative.kind === 'visual') {
      const extraNodes = container.alternative.extraNodes;
      if (!extraNodes?.[node.id]) {
        throw validationError(
          `Cannot reparent inherited base GameObject "${node.name}" inside Visual Option "${container.alternative.name}" (Unity Prefab Variant). Switch to Default or reparent an extra decorative node.`
        );
      }
      const targetExtra = extraNodes[node.id];
      if (nextRectTransform) {
        targetExtra.rectTransform = nextRectTransform;
      }
      if (targetExtra.parentId && extraNodes[targetExtra.parentId]) {
        extraNodes[targetExtra.parentId].childrenIds = extraNodes[
          targetExtra.parentId
        ].childrenIds.filter((id) => id !== node.id);
      }
      targetExtra.parentId = newParent.id;
      if (extraNodes[newParent.id]) {
        if (container.alternative.extraNodeInsertionOrder) {
          delete container.alternative.extraNodeInsertionOrder[node.id];
        }
        const dstKids = extraNodes[newParent.id].childrenIds;
        if (opts?.index !== undefined && opts.index >= 0 && opts.index <= dstKids.length) {
          dstKids.splice(opts.index, 0, node.id);
        } else {
          dstKids.push(node.id);
        }
      } else {
        const idx =
          opts?.index !== undefined && opts.index >= 0
            ? Math.trunc(opts.index)
            : newParent.childrenIds.length;
        container.alternative.extraNodeInsertionOrder = {
          ...(container.alternative.extraNodeInsertionOrder ?? {}),
          [node.id]: idx,
        };
      }
      refreshContainerNodes(container);
      assertValidProject(project);
      return container.nodes[node.id] ?? targetExtra;
    }

    // Linked UI State: reparent on shared base hierarchy
    const baseNodes = container.screen.nodes;
    const baseNode = baseNodes[node.id];
    const baseNewParent = baseNodes[newParent.id];
    if (!baseNode || !baseNewParent) {
      throw validationError(`Node "${node.name}" or parent "${newParent.name}" not found in shared hierarchy.`);
    }
    if (nextRectTransform) {
      baseNode.rectTransform = nextRectTransform;
    }
    if (baseNode.parentId && baseNodes[baseNode.parentId]) {
      baseNodes[baseNode.parentId].childrenIds = baseNodes[
        baseNode.parentId
      ].childrenIds.filter((id) => id !== node.id);
    }
    baseNode.parentId = baseNewParent.id;
    if (
      opts?.index !== undefined &&
      opts.index >= 0 &&
      opts.index <= baseNewParent.childrenIds.length
    ) {
      baseNewParent.childrenIds.splice(opts.index, 0, node.id);
    } else {
      baseNewParent.childrenIds.push(node.id);
    }
    refreshContainerNodes(container);
    assertValidProject(project);
    return container.nodes[node.id] ?? baseNode;
  }

  if (nextRectTransform) {
    node.rectTransform = nextRectTransform;
  }
  if (node.parentId && container.nodes[node.parentId]) {
    container.nodes[node.parentId].childrenIds = container.nodes[
      node.parentId
    ].childrenIds.filter((id) => id !== node.id);
  }
  node.parentId = newParent.id;
  if (
    opts?.index !== undefined &&
    opts.index >= 0 &&
    opts.index <= newParent.childrenIds.length
  ) {
    newParent.childrenIds.splice(opts.index, 0, node.id);
  } else {
    newParent.childrenIds.push(node.id);
  }

  assertValidProject(project);
  return node;
}

export function duplicateNodeOp(
  project: UIStudioProject,
  container: EditableContainerRef,
  nodeRef: string,
  newName?: string
): { duplicatedRoot: UINode; createdIds: string[] } {
  const source = resolveNodeRef(container.rootNodeId, container.nodes, nodeRef);
  if (source.id === container.rootNodeId || !source.parentId) {
    throw validationError('Cannot duplicate the root node.');
  }

  const idMap = new Map<string, string>();
  const collectIds = (id: string) => {
    const n = container.nodes[id];
    if (!n) return;
    idMap.set(id, createId('node'));
    for (const cid of n.childrenIds) collectIds(cid);
  };
  collectIds(source.id);

  const createdIds: string[] = [];
  const dupMap: Record<string, UINode> = {};
  for (const [oldId, newId] of idMap.entries()) {
    const copy = cloneProject(container.nodes[oldId]);
    copy.id = newId;
    if (oldId === source.id) {
      copy.name = newName?.trim() || `${source.name} Copy`;
      copy.rectTransform.anchoredPosition = {
        x: copy.rectTransform.anchoredPosition.x + 24,
        y: copy.rectTransform.anchoredPosition.y - 24,
      };
    } else if (copy.parentId && idMap.has(copy.parentId)) {
      copy.parentId = idMap.get(copy.parentId)!;
    }
    copy.childrenIds = copy.childrenIds.map((cid) => idMap.get(cid) ?? cid);
    // Remap internal node reference fields on components
    const rawJson = JSON.stringify(copy.components);
    let remapped = rawJson;
    for (const [o, n] of idMap.entries()) {
      remapped = remapped.split(`"${o}"`).join(`"${n}"`);
    }
    copy.components = JSON.parse(remapped);
    dupMap[newId] = copy;
    createdIds.push(newId);
  }

  const newRootId = idMap.get(source.id)!;
  if (container.isLinkedAlternative && container.screen && container.alternative) {
    addSubtreeInLinkedAlternative(
      container.screen,
      container.alternative,
      dupMap,
      newRootId,
      source.parentId
    );
    refreshContainerNodes(container);
    assertValidProject(project);
    return { duplicatedRoot: container.nodes[newRootId], createdIds };
  }

  for (const [newId, copy] of Object.entries(dupMap)) {
    container.nodes[newId] = copy;
  }

  const parent = container.nodes[source.parentId];
  if (parent) {
    const idx = parent.childrenIds.indexOf(source.id);
    if (idx >= 0) parent.childrenIds.splice(idx + 1, 0, newRootId);
    else parent.childrenIds.push(newRootId);
  }

  assertValidProject(project);
  return { duplicatedRoot: container.nodes[newRootId], createdIds };
}

export function deleteNodesOp(
  project: UIStudioProject,
  container: EditableContainerRef,
  nodeRefs: string[],
  opts?: { forceShared?: boolean }
): { deletedIds: string[] } {
  const rootsToDelete = nodeRefs.map((r) =>
    resolveNodeRef(container.rootNodeId, container.nodes, r)
  );

  if (container.isLinkedAlternative && container.screen && container.alternative) {
    const alt = container.alternative;
    const deletedIds: string[] = [];
    const baseTargets: UINode[] = [];

    for (const r of rootsToDelete) {
      if (r.id === container.rootNodeId) {
        throw validationError('Cannot delete the root node.');
      }
      if (alt.kind === 'visual' && alt.extraNodes?.[r.id]) {
        deletedIds.push(...deleteExtraNodeSubtree(alt, r.id));
      } else {
        baseTargets.push(r);
      }
    }

    if (baseTargets.length > 0) {
      if (alt.kind === 'visual' || !opts?.forceShared) {
        const names = baseTargets.map((n) => n.name).join(', ');
        throw validationError(
          `Node(s) "${names}" belong to the shared Default hierarchy. To hide them only in "${alt.name}" (${alt.kind}), run \`uistudio node set <screen> <node> --alt "${alt.name}" --active false\`.` +
            (alt.kind === 'state'
              ? ' Pass --force-shared to delete from Default and all linked states.'
              : '')
        );
      }
      // Confirmed shared delete from Default + prune all linked alternatives
      const toDelete = new Set<string>();
      const collectBase = (id: string) => {
        if (toDelete.has(id)) return;
        toDelete.add(id);
        const n = container.screen!.nodes[id];
        if (!n) return;
        for (const cid of n.childrenIds) collectBase(cid);
      };
      for (const b of baseTargets) collectBase(b.id);
      for (const id of toDelete) {
        const n = container.screen.nodes[id];
        if (n?.parentId && container.screen.nodes[n.parentId]) {
          container.screen.nodes[n.parentId].childrenIds = container.screen.nodes[
            n.parentId
          ].childrenIds.filter((cid) => cid !== id);
        }
        delete container.screen.nodes[id];
        deletedIds.push(id);
      }
      pruneOrphanedAlternativeDeltas(container.screen);
      for (const [tid, tr] of Object.entries(project.transitions)) {
        if (tr.sourceScreenId === container.screen.id && toDelete.has(tr.sourceButtonNodeId)) {
          delete project.transitions[tid];
        }
      }
    }

    refreshContainerNodes(container);
    assertValidProject(project);
    return { deletedIds };
  }

  const toDelete = new Set<string>();
  const collectSubtree = (id: string) => {
    if (id === container.rootNodeId) {
      throw validationError('Cannot delete the root node.');
    }
    if (toDelete.has(id)) return;
    toDelete.add(id);
    const n = container.nodes[id];
    if (!n) return;
    for (const cid of n.childrenIds) collectSubtree(cid);
  };

  for (const r of rootsToDelete) collectSubtree(r.id);

  for (const id of toDelete) {
    const n = container.nodes[id];
    if (n?.parentId && container.nodes[n.parentId]) {
      container.nodes[n.parentId].childrenIds = container.nodes[
        n.parentId
      ].childrenIds.filter((cid) => cid !== id);
    }
    delete container.nodes[id];
  }

  if (container.kind === 'screen' && container.screen && !container.alternativeId) {
    pruneOrphanedAlternativeDeltas(container.screen);
  }

  // Clean up orphaned transitions pointing from deleted button nodes in this screen/variant
  if (container.kind === 'screen' && container.screenId) {
    const normContainerAlt = container.alternativeId || null;
    for (const [tid, tr] of Object.entries(project.transitions)) {
      if (
        tr.sourceScreenId === container.screenId &&
        (tr.sourceAlternativeId || null) === normContainerAlt &&
        toDelete.has(tr.sourceButtonNodeId)
      ) {
        delete project.transitions[tid];
      }
    }
  }

  assertValidProject(project);
  return { deletedIds: Array.from(toDelete) };
}

export function reorderNodeOp(
  project: UIStudioProject,
  container: EditableContainerRef,
  nodeRef: string,
  target: number | 'front' | 'back' | 'up' | 'down'
): { nodeId: string; oldIndex: number; newIndex: number; siblingCount: number } {
  const node = resolveNodeRef(container.rootNodeId, container.nodes, nodeRef);
  if (node.id === container.rootNodeId || !node.parentId) {
    throw validationError('Cannot reorder the root node.');
  }
  const parent = container.nodes[node.parentId];
  if (!parent) {
    throw validationError(`Parent node "${node.parentId}" not found.`);
  }
  const oldIndex = parent.childrenIds.indexOf(node.id);
  if (oldIndex === -1) {
    throw validationError(`Node "${node.name}" is not listed in its parent's childrenIds.`);
  }

  const maxIdx = parent.childrenIds.length - 1;
  let newIndex: number;
  if (target === 'front') newIndex = maxIdx; // Last sibling renders on top in Unity uGUI
  else if (target === 'back') newIndex = 0; // First sibling renders behind
  else if (target === 'up') newIndex = Math.min(maxIdx, oldIndex + 1);
  else if (target === 'down') newIndex = Math.max(0, oldIndex - 1);
  else newIndex = Math.max(0, Math.min(maxIdx, Math.trunc(target)));

  if (container.isLinkedAlternative && container.screen && container.alternative) {
    if (container.alternative.kind === 'visual') {
      const extraNodes = container.alternative.extraNodes;
      if (!extraNodes?.[node.id]) {
        throw validationError(
          `Cannot reorder inherited base GameObject "${node.name}" inside Visual Option "${container.alternative.name}" (Unity Prefab Variant). Switch to Default or reorder an extra decorative node.`
        );
      }
      if (extraNodes[parent.id]) {
        const extraParent = extraNodes[parent.id];
        const exOldIdx = extraParent.childrenIds.indexOf(node.id);
        if (exOldIdx >= 0) {
          const exMax = extraParent.childrenIds.length - 1;
          const exNew = Math.max(0, Math.min(exMax, newIndex));
          extraParent.childrenIds.splice(exOldIdx, 1);
          extraParent.childrenIds.splice(exNew, 0, node.id);
        }
      } else {
        container.alternative.extraNodeInsertionOrder = {
          ...(container.alternative.extraNodeInsertionOrder ?? {}),
          [node.id]: newIndex,
        };
      }
      refreshContainerNodes(container);
      assertValidProject(project);
      return {
        nodeId: node.id,
        oldIndex,
        newIndex,
        siblingCount: container.nodes[parent.id]?.childrenIds.length ?? parent.childrenIds.length,
      };
    }

    // Linked UI State: reorder in shared base hierarchy
    const baseParent = container.screen.nodes[parent.id];
    if (!baseParent) {
      throw validationError(`Parent node "${parent.id}" not found in shared hierarchy.`);
    }
    const baseOldIdx = baseParent.childrenIds.indexOf(node.id);
    if (baseOldIdx >= 0) {
      const clampedNew = Math.max(0, Math.min(baseParent.childrenIds.length - 1, newIndex));
      baseParent.childrenIds.splice(baseOldIdx, 1);
      baseParent.childrenIds.splice(clampedNew, 0, node.id);
    }
    refreshContainerNodes(container);
    assertValidProject(project);
    return {
      nodeId: node.id,
      oldIndex,
      newIndex,
      siblingCount: baseParent.childrenIds.length,
    };
  }

  parent.childrenIds.splice(oldIndex, 1);
  parent.childrenIds.splice(newIndex, 0, node.id);

  assertValidProject(project);
  return {
    nodeId: node.id,
    oldIndex,
    newIndex,
    siblingCount: parent.childrenIds.length,
  };
}

export interface NodeSearchMatch {
  id: string;
  path: string;
  name: string;
  active: boolean;
  components: string[];
  textPreview?: string;
  spriteId?: string | null;
  fromPrefabInstance?: string;
}

export function findNodesOp(
  project: UIStudioProject,
  container: EditableContainerRef,
  filter: {
    name?: string;
    text?: string;
    component?: string;
    sprite?: string;
    active?: boolean;
  }
): NodeSearchMatch[] {
  const expanded = expandNodeTreeWithPrefabs(
    container.rootNodeId,
    container.nodes,
    project.prefabs
  );
  const { idToPath } = buildNodePathIndex(container.rootNodeId, expanded.nodes);

  const nameNeedle = filter.name?.trim().toLowerCase();
  const textNeedle = filter.text?.trim().toLowerCase();
  const compNeedle = filter.component?.trim().toLowerCase();
  const spriteIdFilter = filter.sprite
    ? (() => {
        try {
          return resolveSpriteRef(project, filter.sprite).id;
        } catch {
          return filter.sprite.trim();
        }
      })()
    : null;

  const matches: NodeSearchMatch[] = [];
  for (const node of Object.values(expanded.nodes)) {
    if (filter.active !== undefined && node.active !== filter.active) continue;
    const nodePath = idToPath.get(node.id) ?? node.name;

    if (
      nameNeedle &&
      !node.name.toLowerCase().includes(nameNeedle) &&
      !nodePath.toLowerCase().includes(nameNeedle)
    ) {
      continue;
    }

    const enabledComps = node.components.filter((c) => c.enabled);
    if (
      compNeedle &&
      !enabledComps.some((c) => c.type.toLowerCase() === compNeedle)
    ) {
      continue;
    }

    const txtComp = enabledComps.find((c) => c.type === 'TMP_Text');
    const textVal = txtComp && txtComp.type === 'TMP_Text' ? txtComp.text : undefined;
    if (textNeedle && (!textVal || !textVal.toLowerCase().includes(textNeedle))) {
      continue;
    }

    const imgComp = enabledComps.find((c) => c.type === 'Image');
    const rawComp = enabledComps.find((c) => c.type === 'RawImage');
    const spriteId =
      imgComp && imgComp.type === 'Image'
        ? imgComp.spriteId
        : rawComp && rawComp.type === 'RawImage'
          ? rawComp.textureId
          : undefined;
    if (spriteIdFilter && spriteId !== spriteIdFilter) {
      continue;
    }

    const owner = expanded.instanceOwnership[node.id];
    matches.push({
      id: node.id,
      path: nodePath,
      name: node.name,
      active: node.active,
      components: enabledComps.map((c) => c.type),
      ...(textVal !== undefined ? { textPreview: textVal.slice(0, 80) } : {}),
      ...(spriteId !== undefined ? { spriteId } : {}),
      ...(owner ? { fromPrefabInstance: owner.instanceRootId } : {}),
    });
  }

  return matches;
}
