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
  applyOverrideToNode,
  expandNodeTreeWithPrefabs,
} from '@unity-ui-studio/layout-engine';
import { validationError } from '../core/errors.js';
import { resolveNodeRef, resolveTemplateRef } from '../core/refs.js';
import { assertValidProject, cloneProject } from './projectOps.js';
import type { EditableContainerRef } from './nodeOps.js';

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

  // Replace node in container with a prefab instance referencing the new template
  for (const id of subtreeIds) {
    if (id !== node.id) delete container.nodes[id];
  }
  const instNode = container.nodes[node.id];
  instNode.childrenIds = [];
  instNode.components = [];
  instNode.prefabInstance = { prefabId, overrides: [] };

  assertValidProject(project);
  return { template, instanceNode: instNode };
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

  container.nodes[instNode.id] = instNode;
  parent.childrenIds.push(instNode.id);
  assertValidProject(project);
  return instNode;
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
  const expanded = expandNodeTreeWithPrefabs(
    inst.id,
    container.nodes,
    project.prefabs
  );
  const idMap = new Map<string, string>();
  for (const expandedId of Object.keys(expanded.nodes)) {
    idMap.set(expandedId, expandedId === inst.id ? inst.id : createId('node'));
  }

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
    container.nodes[newId] = copy;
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
