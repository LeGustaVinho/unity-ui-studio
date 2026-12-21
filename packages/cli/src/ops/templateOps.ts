import {
  createId,
  createNode,
  PrefabAsset,
  PropertyOverride,
  UINode,
  UIStudioProject,
  Vec2,
} from '@unity-ui-studio/schema';
import {
  addSubtreeInLinkedAlternative,
  applyOverrideToNode,
  expandNodeTreeWithPrefabs,
  pruneOrphanedAlternativeDeltas,
  revertAlternativeOverrides,
  swapTemplateInVisualAlternative,
  upsertAlternativeOverride,
} from '@unity-ui-studio/layout-engine';
import { validationError } from '../core/errors.js';
import { resolveNodeRef, resolveTemplateRef } from '../core/refs.js';
import { assertValidProject, cloneProject } from './projectOps.js';
import {
  type EditableContainerRef,
  refreshContainerNodes,
} from './nodeOps.js';

export function groupNodeAsTemplateOp(
  project: UIStudioProject,
  container: EditableContainerRef,
  nodeRef: string,
  opts?: { name?: string; category?: string }
): { template: PrefabAsset; instanceNode: UINode } {
  const node = resolveNodeRef(container.rootNodeId, container.nodes, nodeRef);
  if (node.id === container.rootNodeId) {
    throw validationError('Cannot group the root node as a reusable template.');
  }

  if (
    container.isLinkedAlternative &&
    container.alternative?.kind === 'visual' &&
    !container.alternative.extraNodes?.[node.id]
  ) {
    throw validationError(
      `Cannot convert inherited base GameObject "${node.name}" into a template inside Visual Option "${container.alternative.name}". Switch to Default first.`
    );
  }

  const prefabNodes: Record<string, UINode> = {};
  const subtreeIds: string[] = [];
  const collect = (id: string) => {
    const n = container.nodes[id];
    if (!n) return;
    subtreeIds.push(id);
    prefabNodes[id] = cloneProject(n);
    for (const cid of n.childrenIds) collect(cid);
  };
  collect(node.id);
  prefabNodes[node.id].parentId = null;

  const prefabId = createId('prefab');
  const template: PrefabAsset = {
    id: prefabId,
    name: opts?.name?.trim() || node.name,
    category: opts?.category ?? 'Templates',
    source: 'local',
    rootNodeId: node.id,
    nodes: prefabNodes,
  };
  project.prefabs[prefabId] = template;

  // Replace node in container (or underlying screen/extraNodes map) with a prefab instance referencing the new template
  const targetMap =
    container.isLinkedAlternative && container.alternative?.kind === 'visual'
      ? container.alternative.extraNodes!
      : container.isLinkedAlternative && container.screen
        ? container.screen.nodes
        : container.nodes;
  for (const id of subtreeIds) {
    if (id !== node.id) delete targetMap[id];
  }
  const instNode = targetMap[node.id];
  instNode.childrenIds = [];
  instNode.components = [];
  instNode.prefabInstance = { prefabId, overrides: [] };

  if (container.isLinkedAlternative && container.screen) {
    if (container.alternative?.kind === 'state') {
      pruneOrphanedAlternativeDeltas(container.screen);
    }
    refreshContainerNodes(container);
  }

  assertValidProject(project);
  return { template, instanceNode: container.nodes[node.id] ?? instNode };
}

export function instantiateTemplateOp(
  project: UIStudioProject,
  container: EditableContainerRef,
  templateRef: string,
  opts?: { parentRef?: string; position?: Vec2; name?: string }
): UINode {
  const template = resolveTemplateRef(project, templateRef);
  const parent = resolveNodeRef(
    container.rootNodeId,
    container.nodes,
    opts?.parentRef ?? 'root'
  );
  const sourceRoot = template.nodes[template.rootNodeId];
  const instNode = createNode(
    opts?.name?.trim() || template.name,
    parent.id,
    {
      ...(sourceRoot ? cloneProject(sourceRoot.rectTransform) : {}),
      ...(opts?.position ? { anchoredPosition: { ...opts.position } } : {}),
    },
    [],
    createId('inst')
  );
  instNode.prefabInstance = { prefabId: template.id, overrides: [] };

  if (container.isLinkedAlternative && container.screen && container.alternative) {
    addSubtreeInLinkedAlternative(
      container.screen,
      container.alternative,
      { [instNode.id]: instNode },
      instNode.id,
      parent.id
    );
    refreshContainerNodes(container);
    assertValidProject(project);
    return container.nodes[instNode.id] ?? instNode;
  }

  container.nodes[instNode.id] = instNode;
  parent.childrenIds.push(instNode.id);
  assertValidProject(project);
  return instNode;
}

export function swapTemplateInVisualAltOp(
  project: UIStudioProject,
  container: EditableContainerRef,
  instanceNodeRef: string,
  newTemplateRef: string | null
): { instanceNodeId: string; prefabId: string } {
  if (
    !container.isLinkedAlternative ||
    !container.screen ||
    container.alternative?.kind !== 'visual'
  ) {
    throw validationError(
      'Template swap (`template swap`) requires a Visual Option (`--alt <visualAltRef>`).'
    );
  }
  const inst = resolveNodeRef(
    container.rootNodeId,
    container.nodes,
    instanceNodeRef
  );
  const newTplId =
    newTemplateRef && newTemplateRef.toLowerCase() !== 'default'
      ? resolveTemplateRef(project, newTemplateRef).id
      : null;
  const res = swapTemplateInVisualAlternative(
    container.screen,
    container.alternative,
    project.prefabs,
    inst.id,
    newTplId
  );
  if (!res.ok) {
    throw validationError(res.reason ?? 'Could not swap template.');
  }
  refreshContainerNodes(container);
  assertValidProject(project);
  return {
    instanceNodeId: inst.id,
    prefabId: container.nodes[inst.id]?.prefabInstance?.prefabId ?? newTplId ?? '',
  };
}

export function setTemplateOverrideOp(
  project: UIStudioProject,
  container: EditableContainerRef,
  instanceNodeRef: string,
  opts: {
    targetSourceNodeId?: string;
    propertyPath: string;
    value: unknown;
  }
): PropertyOverride[] {
  const inst = resolveNodeRef(
    container.rootNodeId,
    container.nodes,
    instanceNodeRef
  );
  if (!inst.prefabInstance) {
    throw validationError(`Node "${inst.name}" is not a template instance.`);
  }
  const tpl = project.prefabs[inst.prefabInstance.prefabId];
  if (!tpl) {
    throw validationError(`Template "${inst.prefabInstance.prefabId}" not found.`);
  }

  const targetSourceNodeId = opts.targetSourceNodeId
    ? resolveNodeRef(tpl.rootNodeId, tpl.nodes, opts.targetSourceNodeId).id
    : tpl.rootNodeId;

  if (
    container.isLinkedAlternative &&
    container.screen &&
    container.alternative &&
    !container.alternative.extraNodes?.[inst.id]
  ) {
    upsertAlternativeOverride(
      container.screen,
      container.alternative,
      project.prefabs,
      `${inst.id}::${targetSourceNodeId}`,
      opts.propertyPath,
      opts.value
    );
    refreshContainerNodes(container);
    assertValidProject(project);
    return container.nodes[inst.id]?.prefabInstance?.overrides ?? [];
  }

  const list = inst.prefabInstance.overrides;
  const idx = list.findIndex(
    (o) =>
      o.targetSourceNodeId === targetSourceNodeId &&
      o.propertyPath === opts.propertyPath
  );
  if (idx >= 0) {
    list[idx].value = cloneProject(opts.value);
  } else {
    list.push({
      targetSourceNodeId,
      propertyPath: opts.propertyPath,
      value: cloneProject(opts.value),
    });
  }
  assertValidProject(project);
  return list;
}

export function revertTemplateOverrideOp(
  project: UIStudioProject,
  container: EditableContainerRef,
  instanceNodeRef: string,
  opts?: { targetSourceNodeId?: string; propertyPath?: string }
): PropertyOverride[] {
  const inst = resolveNodeRef(
    container.rootNodeId,
    container.nodes,
    instanceNodeRef
  );
  if (!inst.prefabInstance) {
    throw validationError(`Node "${inst.name}" is not a template instance.`);
  }
  if (
    container.isLinkedAlternative &&
    container.screen &&
    container.alternative &&
    !container.alternative.extraNodes?.[inst.id]
  ) {
    const targetNodeId = opts?.targetSourceNodeId
      ? `${inst.id}::${opts.targetSourceNodeId}`
      : inst.id;
    revertAlternativeOverrides(container.alternative, {
      targetNodeId,
      propertyPath: opts?.propertyPath,
    });
    refreshContainerNodes(container);
    return container.nodes[inst.id]?.prefabInstance?.overrides ?? [];
  }

  if (!opts?.propertyPath) {
    inst.prefabInstance.overrides = [];
  } else {
    inst.prefabInstance.overrides = inst.prefabInstance.overrides.filter(
      (o) =>
        !(
          o.propertyPath === opts.propertyPath &&
          (!opts.targetSourceNodeId ||
            o.targetSourceNodeId === opts.targetSourceNodeId)
        )
    );
  }
  return inst.prefabInstance.overrides;
}

export function applyTemplateOverridesToSourceOp(
  project: UIStudioProject,
  container: EditableContainerRef,
  instanceNodeRef: string
): { templateId: string; appliedCount: number } {
  const inst = resolveNodeRef(
    container.rootNodeId,
    container.nodes,
    instanceNodeRef
  );
  if (!inst.prefabInstance) {
    throw validationError(`Node "${inst.name}" is not a template instance.`);
  }
  const tpl = project.prefabs[inst.prefabInstance.prefabId];
  if (!tpl) {
    throw validationError(`Template "${inst.prefabInstance.prefabId}" not found.`);
  }
  if (
    container.isLinkedAlternative &&
    container.screen &&
    container.alternative &&
    !container.alternative.extraNodes?.[inst.id]
  ) {
    const prefix = `${inst.id}::`;
    let appliedCount = 0;
    const altOverrides = container.alternative.overrides ?? [];
    for (const ov of altOverrides) {
      if (!ov.targetNodeId.startsWith(prefix)) continue;
      const srcId = ov.targetNodeId.slice(prefix.length);
      const targetNode = tpl.nodes[srcId];
      if (targetNode) {
        applyOverrideToNode(targetNode, {
          targetSourceNodeId: srcId,
          propertyPath: ov.propertyPath,
          value: ov.value,
        });
        appliedCount++;
      }
    }
    container.alternative.overrides = altOverrides.filter(
      (o) => !o.targetNodeId.startsWith(prefix)
    );
    refreshContainerNodes(container);
    assertValidProject(project);
    return { templateId: tpl.id, appliedCount };
  }

  let appliedCount = 0;
  for (const ov of inst.prefabInstance.overrides) {
    const targetNode = tpl.nodes[ov.targetSourceNodeId];
    if (targetNode) {
      applyOverrideToNode(targetNode, ov);
      appliedCount++;
    }
  }
  inst.prefabInstance.overrides = [];
  assertValidProject(project);
  return { templateId: tpl.id, appliedCount };
}

export function unpackTemplateInstanceOp(
  project: UIStudioProject,
  container: EditableContainerRef,
  instanceNodeRef: string
): { unpackedRootId: string; nodeCount: number } {
  const inst = resolveNodeRef(
    container.rootNodeId,
    container.nodes,
    instanceNodeRef
  );
  if (!inst.prefabInstance) {
    throw validationError(`Node "${inst.name}" is not a template instance.`);
  }
  if (
    container.isLinkedAlternative &&
    container.alternative?.kind === 'visual' &&
    !container.alternative.extraNodes?.[inst.id]
  ) {
    throw validationError(
      `Cannot unpack inherited base template instance "${inst.name}" inside Visual Option "${container.alternative.name}". Switch to Default or use \`template swap\`.`
    );
  }
  const expanded = expandNodeTreeWithPrefabs(
    inst.id,
    container.nodes,
    project.prefabs
  );
  const idMap = new Map<string, string>();
  for (const expandedId of Object.keys(expanded.nodes)) {
    idMap.set(expandedId, expandedId === inst.id ? inst.id : createId('node'));
  }

  const targetMap =
    container.isLinkedAlternative && container.alternative?.kind === 'visual'
      ? container.alternative.extraNodes!
      : container.isLinkedAlternative && container.screen
        ? container.screen.nodes
        : container.nodes;

  for (const [expandedId, expNode] of Object.entries(expanded.nodes)) {
    const newId = idMap.get(expandedId)!;
    const copy = cloneProject(expNode);
    copy.id = newId;
    delete copy.prefabInstance;
    delete copy.sourcePrefabNodeId;
    copy.parentId =
      expandedId === inst.id
        ? inst.parentId
        : copy.parentId
          ? (idMap.get(copy.parentId) ?? copy.parentId)
          : null;
    copy.childrenIds = copy.childrenIds.map((cid) => idMap.get(cid) ?? cid);
    let compJson = JSON.stringify(copy.components);
    for (const [oldId, mapped] of idMap.entries()) {
      compJson = compJson.split(`"${oldId}"`).join(`"${mapped}"`);
    }
    copy.components = JSON.parse(compJson);
    targetMap[newId] = copy;
  }

  if (container.isLinkedAlternative) {
    refreshContainerNodes(container);
  }
  assertValidProject(project);
  return { unpackedRootId: inst.id, nodeCount: idMap.size };
}

export function listTemplateOverridesOp(
  project: UIStudioProject,
  container: EditableContainerRef,
  instanceNodeRef: string
): {
  instanceNodeId: string;
  prefabId: string;
  templateName: string;
  overrides: (PropertyOverride & { targetSourceNodeName?: string })[];
} {
  const inst = resolveNodeRef(
    container.rootNodeId,
    container.nodes,
    instanceNodeRef
  );
  if (!inst.prefabInstance) {
    throw validationError(`Node "${inst.name}" is not a template instance.`);
  }
  const tpl = project.prefabs[inst.prefabInstance.prefabId];
  return {
    instanceNodeId: inst.id,
    prefabId: inst.prefabInstance.prefabId,
    templateName: tpl?.name ?? inst.prefabInstance.prefabId,
    overrides: inst.prefabInstance.overrides.map((ov) => ({
      ...ov,
      targetSourceNodeName: tpl?.nodes[ov.targetSourceNodeId]?.name,
    })),
  };
}

export function updateTemplateMetaOp(
  project: UIStudioProject,
  templateRef: string,
  partial: { name?: string; category?: string }
): PrefabAsset {
  const tpl = resolveTemplateRef(project, templateRef);
  if (partial.name !== undefined) tpl.name = partial.name.trim() || tpl.name;
  if (partial.category !== undefined) tpl.category = partial.category.trim() || tpl.category;
  assertValidProject(project);
  return tpl;
}

export function deleteTemplateOp(
  project: UIStudioProject,
  templateRef: string
): { deletedTemplateId: string } {
  const tpl = resolveTemplateRef(project, templateRef);
  delete project.prefabs[tpl.id];
  return { deletedTemplateId: tpl.id };
}
