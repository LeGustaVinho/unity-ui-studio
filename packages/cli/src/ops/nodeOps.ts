import {
  createDefaultComponent,
  createId,
  createNode,
  createWidgetSubtree,
  ImageComponent,
  RectTransformData,
  UINode,
  UIStudioProject,
  Vec2,
} from '@unity-ui-studio/schema';
import {
  applyAnchorPreset,
  applyStretchOffsets,
  computeCanvasMetrics,
  expandNodeTreeWithPrefabs,
  reanchorPreservingVisualRect,
  reparentPreservingVisualRect,
  repivotPreservingVisualRect,
  resolveTreeLayout,
  StretchOffsets,
  UNITY_ANCHOR_PRESETS,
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
  };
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

  for (const n of subtree.nodes) {
    container.nodes[n.id] = n;
  }

  const root = container.nodes[subtree.rootId];
  if (opts.name) root.name = opts.name.trim();
  if (opts.size) root.rectTransform.sizeDelta = { ...opts.size };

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
  node.rectTransform = applyAnchorPreset(
    node.rectTransform,
    preset,
    parentSize.width,
    parentSize.height,
    opts
  );
  assertValidProject(project);
  return node;
}

export function applyNodeStretchOffsetsOp(
  project: UIStudioProject,
  container: EditableContainerRef,
  nodeRef: string,
  partial: Partial<StretchOffsets>
): UINode {
  const node = resolveNodeRef(container.rootNodeId, container.nodes, nodeRef);
  node.rectTransform = applyStretchOffsets(node.rectTransform, partial);
  assertValidProject(project);
  return node;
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
  node.rectTransform = reanchorPreservingVisualRect(
    node.rectTransform,
    anchorMin,
    anchorMax,
    parentSize.width,
    parentSize.height
  );
  assertValidProject(project);
  return node;
}

export function repivotNodeOp(
  project: UIStudioProject,
  container: EditableContainerRef,
  nodeRef: string,
  pivot: Vec2
): UINode {
  const node = resolveNodeRef(container.rootNodeId, container.nodes, nodeRef);
  const parentSize = getParentSizeForNode(project, container, node.id);
  node.rectTransform = repivotPreservingVisualRect(
    node.rectTransform,
    pivot,
    parentSize.width,
    parentSize.height
  );
  assertValidProject(project);
  return node;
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
      node.rectTransform = reparentPreservingVisualRect(
        node.rectTransform,
        oldRect,
        newParentRect
      );
    }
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
    container.nodes[newId] = copy;
    createdIds.push(newId);
  }

  const newRootId = idMap.get(source.id)!;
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
  nodeRefs: string[]
): { deletedIds: string[] } {
  const rootsToDelete = nodeRefs.map((r) =>
    resolveNodeRef(container.rootNodeId, container.nodes, r)
  );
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
