import type { Command } from 'commander';
import type { RectTransformData, UIStudioProject } from '@unity-ui-studio/schema';
import { computeCanvasMetrics, expandNodeTreeWithPrefabs, resolveTreeLayout } from '@unity-ui-studio/layout-engine';
import { parseVec2 } from '../core/color.js';
import { readJsonInput, StudioBackend } from '../core/client.js';
import { formatTable } from '../core/output.js';
import { buildNodePathIndex, resolveNodeRef, resolveTemplateRef } from '../core/refs.js';
import {
  addComponentOp,
  coerceComponentFieldValue,
  parseCliFieldValue,
  removeComponentOp,
  resolveComponentType,
  setComponentOp,
} from '../ops/componentOps.js';
import { addTreeFromDslOp, createTemplateFromDslOp, DslNodeSpec } from '../ops/dslBuilder.js';
import {
  addWidgetNodeOp,
  applyNodeAnchorPresetOp,
  applyNodeStretchOffsetsOp,
  deleteNodesOp,
  dropSpriteNodeOp,
  duplicateNodeOp,
  EditableContainerRef,
  findNodesOp,
  reanchorNodeOp,
  reorderNodeOp,
  reparentNodeOp,
  repivotNodeOp,
  resolveEditableContainer,
  updateNodeOp,
  WidgetKind,
} from '../ops/nodeOps.js';
import {
  applyTemplateOverridesToSourceOp,
  deleteTemplateOp,
  groupNodeAsTemplateOp,
  instantiateTemplateOp,
  listTemplateOverridesOp,
  revertTemplateOverrideOp,
  setTemplateOverrideOp,
  swapTemplateInVisualAltOp,
  unpackTemplateInstanceOp,
  updateTemplateMetaOp,
} from '../ops/templateOps.js';
import { connectBackend, loadActiveProject, withCliAction } from './context.js';
import { renderAsciiTree } from './screenCommands.js';

function collectKeyValues(val: string, prev: Record<string, unknown>): Record<string, unknown> {
  const eq = val.indexOf('=');
  if (eq <= 0) {
    throw new Error(`Expected key=value syntax for --set, got "${val}"`);
  }
  const key = val.slice(0, eq).trim();
  const rawVal = val.slice(eq + 1);
  prev[key] = parseCliFieldValue(rawVal);
  return prev;
}

async function persistContainer(
  backend: StudioBackend,
  proj: UIStudioProject,
  container: EditableContainerRef,
  dryRun?: boolean
): Promise<void> {
  if (dryRun) return;
  if (container.kind === 'screen' && container.screenId) {
    await backend.saveScreen(proj.id, proj.screens[container.screenId]);
  } else if (container.kind === 'template' && container.templateId) {
    await backend.saveTemplate(proj.id, proj.prefabs[container.templateId]);
  } else {
    await backend.saveProject(proj);
  }
}

export function registerNodeComponentTemplateCommands(program: Command): void {
  // node
  const node = program
    .command('node')
    .description('Inspect, create, transform, anchor, reparent, duplicate, and delete UINodes');

  node
    .command('list <screenRef>')
    .description('List all nodes in a screen, alternative, or template')
    .option('--alt <altRef>', 'Alternative/state ID or name')
    .option('--template', 'Treat first argument as a template instead of a screen')
    .action(
      withCliAction(
        'node.list',
        async ({ globalOpts }, targetRef: string, opts: { alt?: string; template?: boolean }) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const c = resolveEditableContainer(proj, {
            screenRef: opts.template ? undefined : targetRef,
            alternativeRef: opts.alt,
            templateRef: opts.template ? targetRef : undefined,
          });
          const { idToPath } = buildNodePathIndex(c.rootNodeId, c.nodes);
          const linkedAlt = c.isLinkedAlternative ? c.alternative : undefined;
          const rows = Object.values(c.nodes).map((n) => {
            const overriddenPaths = linkedAlt
              ? (linkedAlt.overrides ?? [])
                  .filter((o) => o.targetNodeId === n.id)
                  .map((o) => o.propertyPath)
              : undefined;
            const isExtraNode = linkedAlt
              ? Boolean(linkedAlt.extraNodes?.[n.id])
              : undefined;
            return {
              id: n.id,
              path: idToPath.get(n.id) ?? n.name,
              active: n.active,
              components: n.components.map((cp) => cp.type),
              prefabId: n.prefabInstance?.prefabId ?? null,
              ...(linkedAlt
                ? {
                    overridden: (overriddenPaths?.length ?? 0) > 0,
                    overriddenPaths,
                    isExtraNode,
                  }
                : {}),
            };
          });
          return {
            data: rows,
            text: () =>
              formatTable(
                linkedAlt ? ['ID', 'PATH', 'ACTIVE', 'COMPONENTS', 'ALT'] : ['ID', 'PATH', 'ACTIVE', 'COMPONENTS'],
                rows.map((r) => {
                  const base = [
                    r.id,
                    r.path,
                    String(r.active),
                    r.prefabId ? `<template:${r.prefabId}>` : r.components.join(', ') || '-',
                  ];
                  if (linkedAlt) {
                    const tag = r.isExtraNode
                      ? 'extra'
                      : r.overridden
                        ? `${r.overriddenPaths?.length ?? 0} ov`
                        : 'inherited';
                    base.push(tag);
                  }
                  return base;
                })
              ),
          };
        }
      )
    );

  node
    .command('find <screenRef>')
    .description('Search nodes in a screen/template by name, text content, component type, or sprite (searches expanded templates too)')
    .option('--name <query>', 'Substring match on node name or hierarchy path')
    .option('--text <query>', 'Substring match on TMP_Text content')
    .option('--component <type>', 'Filter by enabled component type (e.g. Button, TMP_Text, Image)')
    .option('--sprite <spriteRef>', 'Filter by assigned sprite ID or name')
    .option('--active <bool>', 'Filter by active state (true | false)')
    .option('--alt <altRef>', 'Alternative/state')
    .option('--template', 'Search inside a template')
    .action(
      withCliAction(
        'node.find',
        async (
          { globalOpts },
          targetRef: string,
          opts: {
            name?: string;
            text?: string;
            component?: string;
            sprite?: string;
            active?: string;
            alt?: string;
            template?: boolean;
          }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const c = resolveEditableContainer(proj, {
            screenRef: opts.template ? undefined : targetRef,
            alternativeRef: opts.alt,
            templateRef: opts.template ? targetRef : undefined,
          });
          const matches = findNodesOp(proj, c, {
            name: opts.name,
            text: opts.text,
            component: opts.component,
            sprite: opts.sprite,
            active: opts.active !== undefined ? opts.active === 'true' : undefined,
          });
          return {
            data: { count: matches.length, matches },
            text: () =>
              formatTable(
                ['ID', 'PATH', 'COMPONENTS', 'TEXT'],
                matches.map((m) => [
                  m.id,
                  m.path,
                  m.components.join(', ') || '-',
                  m.textPreview ?? '-',
                ])
              ),
          };
        }
      )
    );

  node
    .command('get <screenRef> <nodeRef>')
    .description('Inspect full UINode JSON (RectTransform + components; supports expanded template children inst::src)')
    .option('--alt <altRef>', 'Alternative/state')
    .option('--template', 'Target a template instead of a screen')
    .action(
      withCliAction(
        'node.get',
        async (
          { globalOpts },
          targetRef: string,
          nodeRef: string,
          opts: { alt?: string; template?: boolean }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const c = resolveEditableContainer(proj, {
            screenRef: opts.template ? undefined : targetRef,
            alternativeRef: opts.alt,
            templateRef: opts.template ? targetRef : undefined,
          });
          const linkedAlt = c.isLinkedAlternative ? c.alternative : undefined;
          const attachAltMeta = (nodeId: string) => {
            if (!linkedAlt) return {};
            const overriddenPaths = (linkedAlt.overrides ?? [])
              .filter((o) => o.targetNodeId === nodeId)
              .map((o) => o.propertyPath);
            return {
              overridden: overriddenPaths.length > 0,
              overriddenPaths,
              isExtraNode: Boolean(linkedAlt.extraNodes?.[nodeId]),
              ...(linkedAlt.addedComponents?.[nodeId]?.length
                ? { addedComponents: linkedAlt.addedComponents[nodeId].map((cp) => cp.type) }
                : {}),
              ...(linkedAlt.removedComponents?.[nodeId]?.length
                ? { removedComponents: linkedAlt.removedComponents[nodeId] }
                : {}),
            };
          };
          try {
            const found = resolveNodeRef(c.rootNodeId, c.nodes, nodeRef);
            return { data: { ...found, ...attachAltMeta(found.id) } };
          } catch {
            const expanded = expandNodeTreeWithPrefabs(c.rootNodeId, c.nodes, proj.prefabs);
            const found = resolveNodeRef(c.rootNodeId, expanded.nodes, nodeRef);
            return {
              data: {
                ...found,
                ...attachAltMeta(found.id),
                instanceOwnership: expanded.instanceOwnership[found.id] ?? null,
              },
            };
          }
        }
      )
    );

  node
    .command('add <screenRef>')
    .description('Add a Unity widget subtree (Empty, Image, TMP_Text, Button, Toggle, Slider, TMP_InputField, TMP_Dropdown, ScrollRect, HorizontalLayout, VerticalLayout, GridLayout, ...)')
    .option('--widget <kind>', 'Widget kind', 'Empty')
    .option('--parent <nodeRef>', 'Parent node ID or path', 'root')
    .option('--name <name>', 'Override root node name')
    .option('--pos <x,y>', 'anchoredPosition (Unity Y-up)')
    .option('--size <w,h>', 'sizeDelta')
    .option('--anchor <preset>', 'Anchor preset e.g. top-stretch, middle-center, stretch-full')
    .option('--index <n>', 'Child insertion index')
    .option('--alt <altRef>', 'Alternative/state')
    .option('--template', 'Target a template instead of a screen')
    .action(
      withCliAction(
        'node.add',
        async (
          { globalOpts },
          targetRef: string,
          opts: {
            widget: WidgetKind;
            parent: string;
            name?: string;
            pos?: string;
            size?: string;
            anchor?: string;
            index?: string;
            alt?: string;
            template?: boolean;
          }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const c = resolveEditableContainer(proj, {
            screenRef: opts.template ? undefined : targetRef,
            alternativeRef: opts.alt,
            templateRef: opts.template ? targetRef : undefined,
          });
          const res = addWidgetNodeOp(proj, c, {
            widget: opts.widget,
            parentRef: opts.parent,
            name: opts.name,
            position: opts.pos ? parseVec2(opts.pos, 'pos') : undefined,
            size: opts.size ? parseVec2(opts.size, 'size') : undefined,
            anchorPreset: opts.anchor,
            index: opts.index !== undefined ? Number(opts.index) : undefined,
          });
          await persistContainer(backend, proj, c, globalOpts.dryRun);
          return {
            data: { rootNodeId: res.rootNode.id, name: res.rootNode.name, createdIds: res.createdIds },
            text: () =>
              `Added ${opts.widget} "${res.rootNode.name}" [${res.rootNode.id}] (${res.createdIds.length} node(s))`,
          };
        }
      )
    );

  node
    .command('add-tree <screenRef>')
    .description('Add a declarative JSON DSL subtree under a parent node')
    .option('--parent <nodeRef>', 'Parent node ID or path', 'root')
    .option('-f, --file <path>', 'JSON file path (or "-" for stdin)')
    .option('--spec <json>', 'Inline JSON string')
    .option('--stdin', 'Read JSON from stdin')
    .option('--alt <altRef>', 'Alternative/state')
    .option('--template', 'Target a template instead of a screen')
    .action(
      withCliAction(
        'node.addTree',
        async (
          { globalOpts },
          targetRef: string,
          opts: {
            parent: string;
            file?: string;
            spec?: string;
            stdin?: boolean;
            alt?: string;
            template?: boolean;
          }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const c = resolveEditableContainer(proj, {
            screenRef: opts.template ? undefined : targetRef,
            alternativeRef: opts.alt,
            templateRef: opts.template ? targetRef : undefined,
          });
          const spec = (await readJsonInput({
            file: opts.file,
            json: opts.spec,
            stdin: opts.stdin,
          })) as DslNodeSpec | DslNodeSpec[];
          const res = addTreeFromDslOp(proj, c, opts.parent, spec);
          if (!globalOpts.dryRun) await backend.saveProject(proj);
          return {
            data: res,
            text: () => `Added ${res.createdNodeIds.length} node(s) under "${opts.parent}"`,
          };
        }
      )
    );

  node
    .command('drop-sprite <screenRef> <spriteRef>')
    .description('Create an Image node directly from a SpriteAsset (auto-Sliced if 9-slice borders exist)')
    .option('--parent <nodeRef>', 'Parent node', 'root')
    .option('--pos <x,y>', 'anchoredPosition')
    .option('--name <name>', 'Node name')
    .option('--atlas <atlasId>', 'Optional SpriteAtlas ID')
    .option('--alt <altRef>', 'Alternative/state')
    .action(
      withCliAction(
        'node.dropSprite',
        async (
          { globalOpts },
          screenRef: string,
          spriteRef: string,
          opts: { parent: string; pos?: string; name?: string; atlas?: string; alt?: string }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const c = resolveEditableContainer(proj, { screenRef, alternativeRef: opts.alt });
          const created = dropSpriteNodeOp(proj, c, {
            spriteRef,
            parentRef: opts.parent,
            position: opts.pos ? parseVec2(opts.pos, 'pos') : undefined,
            name: opts.name,
            atlasRef: opts.atlas,
          });
          await persistContainer(backend, proj, c, globalOpts.dryRun);
          return {
            data: { nodeId: created.id, name: created.name },
            text: () => `Created sprite node "${created.name}" [${created.id}]`,
          };
        }
      )
    );

  node
    .command('set <screenRef> <nodeRef>')
    .description('Update node metadata and RectTransform fields')
    .option('--name <name>', 'Rename node')
    .option('--active <bool>', 'true | false')
    .option('--locked <bool>', 'true | false')
    .option('--pos <x,y>', 'anchoredPosition')
    .option('--size <w,h>', 'sizeDelta')
    .option('--anchor-min <x,y>', 'anchorMin (0..1)')
    .option('--anchor-max <x,y>', 'anchorMax (0..1)')
    .option('--pivot <x,y>', 'pivot (0..1)')
    .option('--rot <deg>', 'rotationZ (degrees CCW)')
    .option('--scale <x,y>', 'scale')
    .option('--alt <altRef>', 'Alternative/state')
    .option('--template', 'Target a template')
    .action(
      withCliAction(
        'node.set',
        async (
          { globalOpts },
          targetRef: string,
          nodeRef: string,
          opts: Record<string, string | boolean | undefined>
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const c = resolveEditableContainer(proj, {
            screenRef: opts.template ? undefined : targetRef,
            alternativeRef: opts.alt as string | undefined,
            templateRef: opts.template ? targetRef : undefined,
          });
          const rt: Partial<RectTransformData> = {};
          if (opts.pos) rt.anchoredPosition = parseVec2(opts.pos, 'pos');
          if (opts.size) rt.sizeDelta = parseVec2(opts.size, 'size');
          if (opts.anchorMin) rt.anchorMin = parseVec2(opts.anchorMin, 'anchor-min');
          if (opts.anchorMax) rt.anchorMax = parseVec2(opts.anchorMax, 'anchor-max');
          if (opts.pivot) rt.pivot = parseVec2(opts.pivot, 'pivot');
          if (opts.rot !== undefined) rt.rotationZ = Number(opts.rot);
          if (opts.scale) rt.scale = parseVec2(opts.scale, 'scale');

          const updated = updateNodeOp(proj, c, nodeRef, {
            name: opts.name as string | undefined,
            active: opts.active !== undefined ? opts.active === 'true' : undefined,
            locked: opts.locked !== undefined ? opts.locked === 'true' : undefined,
            rectTransform: Object.keys(rt).length > 0 ? rt : undefined,
          });
          await persistContainer(backend, proj, c, globalOpts.dryRun);
          return { data: updated, text: () => `Updated node "${updated.name}" [${updated.id}]` };
        }
      )
    );

  node
    .command('anchor <screenRef> <nodeRef> <preset>')
    .description('Apply one of the 16 Unity RectTransform Anchor Presets')
    .option('--pivot', 'Also set pivot to preset default (Shift+Click in Unity)')
    .option('--snap', 'Also snap position/stretch to preset bounds (Alt+Click in Unity)')
    .option('--alt <altRef>', 'Alternative/state')
    .option('--template', 'Target a template')
    .action(
      withCliAction(
        'node.anchor',
        async (
          { globalOpts },
          targetRef: string,
          nodeRef: string,
          preset: string,
          opts: { pivot?: boolean; snap?: boolean; alt?: string; template?: boolean }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const c = resolveEditableContainer(proj, {
            screenRef: opts.template ? undefined : targetRef,
            alternativeRef: opts.alt,
            templateRef: opts.template ? targetRef : undefined,
          });
          const updated = applyNodeAnchorPresetOp(proj, c, nodeRef, preset, {
            alsoSetPivot: Boolean(opts.pivot),
            alsoSetPosition: Boolean(opts.snap),
          });
          await persistContainer(backend, proj, c, globalOpts.dryRun);
          return { data: updated.rectTransform, text: () => `Applied anchor preset "${preset}" to "${updated.name}"` };
        }
      )
    );

  node
    .command('stretch <screenRef> <nodeRef>')
    .description('Set Unity Inspector Left/Right/Top/Bottom stretch offsets')
    .option('--left <n>', 'Left margin')
    .option('--right <n>', 'Right margin')
    .option('--top <n>', 'Top margin')
    .option('--bottom <n>', 'Bottom margin')
    .option('--alt <altRef>', 'Alternative/state')
    .option('--template', 'Target a template')
    .action(
      withCliAction(
        'node.stretch',
        async (
          { globalOpts },
          targetRef: string,
          nodeRef: string,
          opts: {
            left?: string;
            right?: string;
            top?: string;
            bottom?: string;
            alt?: string;
            template?: boolean;
          }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const c = resolveEditableContainer(proj, {
            screenRef: opts.template ? undefined : targetRef,
            alternativeRef: opts.alt,
            templateRef: opts.template ? targetRef : undefined,
          });
          const updated = applyNodeStretchOffsetsOp(proj, c, nodeRef, {
            ...(opts.left !== undefined ? { left: Number(opts.left) } : {}),
            ...(opts.right !== undefined ? { right: Number(opts.right) } : {}),
            ...(opts.top !== undefined ? { top: Number(opts.top) } : {}),
            ...(opts.bottom !== undefined ? { bottom: Number(opts.bottom) } : {}),
          });
          await persistContainer(backend, proj, c, globalOpts.dryRun);
          return { data: updated.rectTransform };
        }
      )
    );

  node
    .command('reanchor <screenRef> <nodeRef> <anchorMin> <anchorMax>')
    .description('Change anchorMin/anchorMax while preserving exact visual rectangle')
    .option('--alt <altRef>', 'Alternative/state')
    .option('--template', 'Target a template')
    .action(
      withCliAction(
        'node.reanchor',
        async (
          { globalOpts },
          targetRef: string,
          nodeRef: string,
          anchorMin: string,
          anchorMax: string,
          opts: { alt?: string; template?: boolean }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const c = resolveEditableContainer(proj, {
            screenRef: opts.template ? undefined : targetRef,
            alternativeRef: opts.alt,
            templateRef: opts.template ? targetRef : undefined,
          });
          const updated = reanchorNodeOp(
            proj,
            c,
            nodeRef,
            parseVec2(anchorMin, 'anchorMin'),
            parseVec2(anchorMax, 'anchorMax')
          );
          await persistContainer(backend, proj, c, globalOpts.dryRun);
          return { data: updated.rectTransform };
        }
      )
    );

  node
    .command('repivot <screenRef> <nodeRef> <pivot>')
    .description('Change pivot while preserving exact visual rectangle')
    .option('--alt <altRef>', 'Alternative/state')
    .option('--template', 'Target a template')
    .action(
      withCliAction(
        'node.repivot',
        async (
          { globalOpts },
          targetRef: string,
          nodeRef: string,
          pivot: string,
          opts: { alt?: string; template?: boolean }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const c = resolveEditableContainer(proj, {
            screenRef: opts.template ? undefined : targetRef,
            alternativeRef: opts.alt,
            templateRef: opts.template ? targetRef : undefined,
          });
          const updated = repivotNodeOp(proj, c, nodeRef, parseVec2(pivot, 'pivot'));
          await persistContainer(backend, proj, c, globalOpts.dryRun);
          return { data: updated.rectTransform };
        }
      )
    );

  node
    .command('reorder <screenRef> <nodeRef> <position>')
    .description('Change sibling render order (z-order): front | back | up | down | <0-based-index>')
    .option('--alt <altRef>', 'Alternative/state')
    .option('--template', 'Target a template')
    .action(
      withCliAction(
        'node.reorder',
        async (
          { globalOpts },
          targetRef: string,
          nodeRef: string,
          position: string,
          opts: { alt?: string; template?: boolean }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const c = resolveEditableContainer(proj, {
            screenRef: opts.template ? undefined : targetRef,
            alternativeRef: opts.alt,
            templateRef: opts.template ? targetRef : undefined,
          });
          const lower = position.trim().toLowerCase();
          const target =
            lower === 'front' || lower === 'back' || lower === 'up' || lower === 'down'
              ? lower
              : Number(position);
          const res = reorderNodeOp(proj, c, nodeRef, target);
          await persistContainer(backend, proj, c, globalOpts.dryRun);
          return {
            data: res,
            text: () =>
              `Reordered "${nodeRef}" from index ${res.oldIndex} to ${res.newIndex} (of ${res.siblingCount})`,
          };
        }
      )
    );

  node
    .command('reparent <screenRef> <nodeRef> <newParentRef>')
    .description('Move a node under another parent (preserving visual position by default)')
    .option('--index <n>', 'Child insertion index')
    .option('--no-keep-visual', 'Do not adjust RectTransform to preserve visual position')
    .option('--alt <altRef>', 'Alternative/state')
    .option('--template', 'Target a template')
    .action(
      withCliAction(
        'node.reparent',
        async (
          { globalOpts },
          targetRef: string,
          nodeRef: string,
          newParentRef: string,
          opts: { index?: string; keepVisual: boolean; alt?: string; template?: boolean }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const c = resolveEditableContainer(proj, {
            screenRef: opts.template ? undefined : targetRef,
            alternativeRef: opts.alt,
            templateRef: opts.template ? targetRef : undefined,
          });
          const updated = reparentNodeOp(proj, c, nodeRef, newParentRef, {
            index: opts.index !== undefined ? Number(opts.index) : undefined,
            keepVisual: opts.keepVisual,
          });
          await persistContainer(backend, proj, c, globalOpts.dryRun);
          return { data: { nodeId: updated.id, parentId: updated.parentId } };
        }
      )
    );

  node
    .command('duplicate <screenRef> <nodeRef> [newName]')
    .description('Duplicate a node and its entire subtree')
    .option('--alt <altRef>', 'Alternative/state')
    .option('--template', 'Target a template')
    .action(
      withCliAction(
        'node.duplicate',
        async (
          { globalOpts },
          targetRef: string,
          nodeRef: string,
          newName: string | undefined,
          opts: { alt?: string; template?: boolean }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const c = resolveEditableContainer(proj, {
            screenRef: opts.template ? undefined : targetRef,
            alternativeRef: opts.alt,
            templateRef: opts.template ? targetRef : undefined,
          });
          const res = duplicateNodeOp(proj, c, nodeRef, newName);
          await persistContainer(backend, proj, c, globalOpts.dryRun);
          return {
            data: {
              duplicatedRootId: res.duplicatedRoot.id,
              name: res.duplicatedRoot.name,
              createdIds: res.createdIds,
            },
          };
        }
      )
    );

  node
    .command('delete <screenRef> <nodeRefs...>')
    .description('Delete one or more nodes (and their subtrees)')
    .option('--alt <altRef>', 'Alternative/state')
    .option('--template', 'Target a template')
    .option('--force-shared', 'Allow deleting a shared base node while targeting a linked UI State (affects Default & all states)')
    .action(
      withCliAction(
        'node.delete',
        async (
          { globalOpts },
          targetRef: string,
          nodeRefs: string[],
          opts: { alt?: string; template?: boolean; forceShared?: boolean }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const c = resolveEditableContainer(proj, {
            screenRef: opts.template ? undefined : targetRef,
            alternativeRef: opts.alt,
            templateRef: opts.template ? targetRef : undefined,
          });
          const res = deleteNodesOp(proj, c, nodeRefs, {
            forceShared: opts.forceShared,
          });
          if (!globalOpts.dryRun) await backend.saveProject(proj);
          return { data: res, text: () => `Deleted ${res.deletedIds.length} node(s)` };
        }
      )
    );

  // comp (component)
  const comp = program
    .command('comp')
    .alias('component')
    .description('Inspect, add, edit, toggle, or remove any of the 23 Unity uGUI/TMP components');

  comp
    .command('list <screenRef> <nodeRef>')
    .description('List all components on a node')
    .option('--alt <altRef>', 'Alternative/state')
    .option('--template', 'Target a template')
    .action(
      withCliAction(
        'comp.list',
        async (
          { globalOpts },
          targetRef: string,
          nodeRef: string,
          opts: { alt?: string; template?: boolean }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const c = resolveEditableContainer(proj, {
            screenRef: opts.template ? undefined : targetRef,
            alternativeRef: opts.alt,
            templateRef: opts.template ? targetRef : undefined,
          });
          const found = resolveNodeRef(c.rootNodeId, c.nodes, nodeRef);
          return { data: found.components };
        }
      )
    );

  comp
    .command('add <screenRef> <nodeRef> <type>')
    .description('Attach a component to a node (supports --set k=v and --values <json>)')
    .option('--set <k=v>', 'Set field value (repeatable)', collectKeyValues, {})
    .option('--values <json>', 'JSON object of initial field overrides')
    .option('--alt <altRef>', 'Alternative/state')
    .option('--template', 'Target a template')
    .action(
      withCliAction(
        'comp.add',
        async (
          { globalOpts },
          targetRef: string,
          nodeRef: string,
          type: string,
          opts: {
            set: Record<string, unknown>;
            values?: string;
            alt?: string;
            template?: boolean;
          }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const c = resolveEditableContainer(proj, {
            screenRef: opts.template ? undefined : targetRef,
            alternativeRef: opts.alt,
            templateRef: opts.template ? targetRef : undefined,
          });
          const patch = {
            ...(opts.values ? (JSON.parse(opts.values) as Record<string, unknown>) : {}),
            ...opts.set,
          };
          const added = addComponentOp(proj, c, nodeRef, type, patch);
          await persistContainer(backend, proj, c, globalOpts.dryRun);
          return { data: added, text: () => `Added ${added.type} component to "${nodeRef}"` };
        }
      )
    );

  comp
    .command('set <screenRef> <nodeRef> <type>')
    .description('Update properties on an existing component (supports nested paths, hex colors, and expanded template children inst::src as overrides)')
    .option('--set <k=v>', 'Set field value (repeatable)', collectKeyValues, {})
    .option('--values <json>', 'JSON object of field updates')
    .option('--alt <altRef>', 'Alternative/state')
    .option('--template', 'Target a template')
    .action(
      withCliAction(
        'comp.set',
        async (
          { globalOpts },
          targetRef: string,
          nodeRef: string,
          type: string,
          opts: {
            set: Record<string, unknown>;
            values?: string;
            alt?: string;
            template?: boolean;
          }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const c = resolveEditableContainer(proj, {
            screenRef: opts.template ? undefined : targetRef,
            alternativeRef: opts.alt,
            templateRef: opts.template ? targetRef : undefined,
          });
          const patch = {
            ...(opts.values ? (JSON.parse(opts.values) as Record<string, unknown>) : {}),
            ...opts.set,
          };

          // Support transparent override editing on expanded prefab children ("instId::srcId")
          const sep = nodeRef.indexOf('::');
          if (sep !== -1 && c.nodes[nodeRef.slice(0, sep)]?.prefabInstance) {
            const instId = nodeRef.slice(0, sep);
            const srcId = nodeRef.slice(sep + 2);
            const canonicalType = resolveComponentType(type);
            let lastOverrides;
            for (const [k, v] of Object.entries(patch)) {
              const { normalizedPath, normalizedValue } = coerceComponentFieldValue(
                proj,
                c,
                k,
                v
              );
              lastOverrides = setTemplateOverrideOp(proj, c, instId, {
                targetSourceNodeId: srcId,
                propertyPath: `component:${canonicalType}.${normalizedPath}`,
                value: normalizedValue,
              });
            }
            await persistContainer(backend, proj, c, globalOpts.dryRun);
            return {
              data: { overrideApplied: true, instanceNodeId: instId, targetSourceNodeId: srcId, overrides: lastOverrides },
              text: () => `Applied component override on template instance child "${nodeRef}"`,
            };
          }

          const updated = setComponentOp(proj, c, nodeRef, type, patch);
          await persistContainer(backend, proj, c, globalOpts.dryRun);
          return { data: updated, text: () => `Updated ${updated.type} on "${nodeRef}"` };
        }
      )
    );

  comp
    .command('toggle <screenRef> <nodeRef> <type> <state>')
    .description('Enable or disable a component (on | off)')
    .option('--alt <altRef>', 'Alternative/state')
    .option('--template', 'Target a template')
    .action(
      withCliAction(
        'comp.toggle',
        async (
          { globalOpts },
          targetRef: string,
          nodeRef: string,
          type: string,
          state: string,
          opts: { alt?: string; template?: boolean }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const c = resolveEditableContainer(proj, {
            screenRef: opts.template ? undefined : targetRef,
            alternativeRef: opts.alt,
            templateRef: opts.template ? targetRef : undefined,
          });
          const enabled = state.toLowerCase() === 'on' || state.toLowerCase() === 'true';
          const updated = setComponentOp(proj, c, nodeRef, type, { enabled });
          await persistContainer(backend, proj, c, globalOpts.dryRun);
          return { data: updated };
        }
      )
    );

  comp
    .command('remove <screenRef> <nodeRef> <type>')
    .description('Remove a component from a node (or disable in a linked UI State unless --force-shared)')
    .option('--alt <altRef>', 'Alternative/state')
    .option('--template', 'Target a template')
    .option('--force-shared', 'Remove component from shared Default node when targeting a UI State')
    .action(
      withCliAction(
        'comp.remove',
        async (
          { globalOpts },
          targetRef: string,
          nodeRef: string,
          type: string,
          opts: { alt?: string; template?: boolean; forceShared?: boolean }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const c = resolveEditableContainer(proj, {
            screenRef: opts.template ? undefined : targetRef,
            alternativeRef: opts.alt,
            templateRef: opts.template ? targetRef : undefined,
          });
          const res = removeComponentOp(proj, c, nodeRef, type, {
            forceShared: opts.forceShared,
          });
          await persistContainer(backend, proj, c, globalOpts.dryRun);
          return {
            data: res,
            text: () =>
              res.mode === 'shared-state-disabled'
                ? `Disabled ${res.removedType} on "${nodeRef}" in UI State`
                : `Removed ${res.removedType} from "${nodeRef}"`,
          };
        }
      )
    );

  // template (prefab)
  const template = program
    .command('template')
    .alias('prefab')
    .description('Manage reusable Templates / Prefabs and instance overrides');

  template
    .command('list')
    .description('List reusable templates in the active project')
    .action(
      withCliAction('template.list', async ({ globalOpts }) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const items = Object.values(proj.prefabs).map((t) => ({
          id: t.id,
          name: t.name,
          category: t.category,
          source: t.source,
          nodeCount: Object.keys(t.nodes).length,
          unityPrefabGuid: t.unityPrefabGuid ?? null,
        }));
        return {
          data: items,
          text: () =>
            formatTable(
              ['ID', 'NAME', 'CATEGORY', 'SOURCE', 'NODES', 'UNITY GUID'],
              items.map((i) => [
                i.id,
                i.name,
                i.category,
                i.source,
                String(i.nodeCount),
                i.unityPrefabGuid ?? '-',
              ])
            ),
        };
      })
    );

  template
    .command('get <templateRef>')
    .description('Get raw PrefabAsset JSON')
    .action(
      withCliAction('template.get', async ({ globalOpts }, templateRef: string) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        return { data: resolveTemplateRef(proj, templateRef) };
      })
    );

  template
    .command('tree <templateRef>')
    .description('Print compact hierarchy tree of a reusable template')
    .action(
      withCliAction('template.tree', async ({ globalOpts }, templateRef: string) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const tpl = resolveTemplateRef(proj, templateRef);
        const metrics = computeCanvasMetrics(
          proj.canvasConfig,
          proj.canvasConfig.referenceResolution
        );
        const expanded = expandNodeTreeWithPrefabs(tpl.rootNodeId, tpl.nodes, proj.prefabs);
        const layout = resolveTreeLayout(
          tpl.rootNodeId,
          expanded.nodes,
          { x: metrics.canvasWidth, y: metrics.canvasHeight }
        );
        const ascii = renderAsciiTree(
          proj,
          null,
          tpl.rootNodeId,
          expanded.nodes,
          layout,
          metrics.canvasHeight
        );
        return {
          data: { templateId: tpl.id, name: tpl.name, nodeCount: Object.keys(expanded.nodes).length },
          text: () => `Template: ${tpl.name} [${tpl.id}]\n${ascii}`,
        };
      })
    );

  template
    .command('create <name>')
    .description('Create a reusable template from a JSON DSL spec')
    .option('--category <cat>', 'Category', 'Templates')
    .option('-f, --file <path>', 'DSL JSON file (root node spec)')
    .option('--spec <json>', 'Inline JSON spec')
    .action(
      withCliAction(
        'template.create',
        async (
          { globalOpts },
          name: string,
          opts: { category?: string; file?: string; spec?: string }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const root = (await readJsonInput({
            file: opts.file,
            json: opts.spec,
          })) as DslNodeSpec;
          const tpl = createTemplateFromDslOp(proj, {
            name,
            category: opts.category,
            root,
          });
          if (!globalOpts.dryRun) await backend.saveProject(proj);
          return { data: { id: tpl.id, name: tpl.name }, text: () => `Created template "${tpl.name}" [${tpl.id}]` };
        }
      )
    );

  template
    .command('group <screenRef> <nodeRef>')
    .description('Group an existing node hierarchy into a reusable template')
    .option('--name <name>', 'Template name')
    .option('--category <cat>', 'Category', 'Templates')
    .action(
      withCliAction(
        'template.group',
        async (
          { globalOpts },
          screenRef: string,
          nodeRef: string,
          opts: { name?: string; category?: string }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const c = resolveEditableContainer(proj, { screenRef });
          const res = groupNodeAsTemplateOp(proj, c, nodeRef, opts);
          if (!globalOpts.dryRun) await backend.saveProject(proj);
          return {
            data: { templateId: res.template.id, instanceNodeId: res.instanceNode.id },
            text: () => `Grouped into template "${res.template.name}" [${res.template.id}]`,
          };
        }
      )
    );

  template
    .command('update <templateRef>')
    .description('Rename a reusable template or change its category')
    .option('--name <name>', 'New template name')
    .option('--category <cat>', 'New category')
    .action(
      withCliAction(
        'template.update',
        async (
          { globalOpts },
          templateRef: string,
          opts: { name?: string; category?: string }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const updated = updateTemplateMetaOp(proj, templateRef, opts);
          if (!globalOpts.dryRun) await backend.saveTemplate(proj.id, updated);
          return {
            data: { id: updated.id, name: updated.name, category: updated.category },
            text: () => `Updated template "${updated.name}" [${updated.id}]`,
          };
        }
      )
    );

  template
    .command('instantiate <templateRef>')
    .description('Instantiate a reusable template (or synced Unity catalog prefab) into a screen')
    .requiredOption('--screen <screenRef>', 'Target screen')
    .option('--parent <nodeRef>', 'Parent node', 'root')
    .option('--pos <x,y>', 'anchoredPosition')
    .option('--name <name>', 'Instance node name')
    .option('--alt <altRef>', 'Alternative/state')
    .action(
      withCliAction(
        'template.instantiate',
        async (
          { globalOpts },
          templateRef: string,
          opts: {
            screen: string;
            parent: string;
            pos?: string;
            name?: string;
            alt?: string;
          }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);

          // Auto-load synced Unity prefab from Bridge catalog if not yet cached in project.prefabs
          let needsFullProjectSave = false;
          try {
            resolveTemplateRef(proj, templateRef);
          } catch {
            if (backend.mode === 'bridge') {
              const fetched = await backend.getUnityCatalogPrefab(templateRef, 'full');
              if (fetched) {
                proj.prefabs[fetched.id] = fetched;
                needsFullProjectSave = true;
              }
            }
          }

          const c = resolveEditableContainer(proj, {
            screenRef: opts.screen,
            alternativeRef: opts.alt,
          });
          const inst = instantiateTemplateOp(proj, c, templateRef, {
            parentRef: opts.parent,
            position: opts.pos ? parseVec2(opts.pos, 'pos') : undefined,
            name: opts.name,
          });
          if (!globalOpts.dryRun) {
            if (needsFullProjectSave) await backend.saveProject(proj);
            else await persistContainer(backend, proj, c, false);
          }
          return {
            data: { instanceNodeId: inst.id, prefabId: inst.prefabInstance?.prefabId },
            text: () => `Instantiated "${inst.name}" [${inst.id}]`,
          };
        }
      )
    );

  template
    .command('swap <screenRef> <instanceNodeRef> [newTemplateRef]')
    .description('Swap the referenced Template on a Visual Option (reskinning a template instance)')
    .requiredOption('--alt <visualAltRef>', 'Target Visual Option alternative')
    .option('--revert', 'Revert swapped template back to the Default template')
    .action(
      withCliAction(
        'template.swap',
        async (
          { globalOpts },
          screenRef: string,
          instanceNodeRef: string,
          newTemplateRef: string | undefined,
          opts: { alt: string; revert?: boolean }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const c = resolveEditableContainer(proj, {
            screenRef,
            alternativeRef: opts.alt,
          });
          const res = swapTemplateInVisualAltOp(
            proj,
            c,
            instanceNodeRef,
            opts.revert ? null : (newTemplateRef ?? null)
          );
          await persistContainer(backend, proj, c, globalOpts.dryRun);
          return {
            data: res,
            text: () =>
              `Swapped template on [${res.instanceNodeId}] -> [${res.prefabId}]`,
          };
        }
      )
    );

  const tplOverride = template
    .command('override')
    .description('Manage property overrides on a template instance');

  tplOverride
    .command('list <screenRef> <instanceNodeRef>')
    .description('List all active property overrides on a template instance')
    .option('--alt <altRef>', 'Alternative/state')
    .action(
      withCliAction(
        'template.override.list',
        async (
          { globalOpts },
          screenRef: string,
          instanceNodeRef: string,
          opts: { alt?: string }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const c = resolveEditableContainer(proj, { screenRef, alternativeRef: opts.alt });
          const res = listTemplateOverridesOp(proj, c, instanceNodeRef);
          return {
            data: res,
            text: () =>
              res.overrides.length === 0
                ? `No overrides on instance [${res.instanceNodeId}] (${res.templateName})`
                : formatTable(
                    ['SOURCE NODE', 'PROPERTY PATH', 'VALUE'],
                    res.overrides.map((o) => [
                      `${o.targetSourceNodeName ?? o.targetSourceNodeId} [${o.targetSourceNodeId}]`,
                      o.propertyPath,
                      JSON.stringify(o.value),
                    ])
                  ),
          };
        }
      )
    );

  tplOverride
    .command('set <screenRef> <instanceNodeRef> <propertyPath> <value>')
    .description('Set a property override (e.g. component:TMP_Text.text "Buy Now")')
    .option('--source-node <ref>', 'Child source node ID or path inside template')
    .option('--alt <altRef>', 'Alternative/state')
    .action(
      withCliAction(
        'template.override.set',
        async (
          { globalOpts },
          screenRef: string,
          instanceNodeRef: string,
          propertyPath: string,
          value: string,
          opts: { sourceNode?: string; alt?: string }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const c = resolveEditableContainer(proj, {
            screenRef,
            alternativeRef: opts.alt,
          });
          const overrides = setTemplateOverrideOp(proj, c, instanceNodeRef, {
            targetSourceNodeId: opts.sourceNode,
            propertyPath,
            value: parseCliFieldValue(value),
          });
          await persistContainer(backend, proj, c, globalOpts.dryRun);
          return { data: overrides };
        }
      )
    );

  tplOverride
    .command('revert <screenRef> <instanceNodeRef> [propertyPath]')
    .description('Revert one override or all overrides on a template instance')
    .option('--alt <altRef>', 'Alternative/state')
    .action(
      withCliAction(
        'template.override.revert',
        async (
          { globalOpts },
          screenRef: string,
          instanceNodeRef: string,
          propertyPath: string | undefined,
          opts: { alt?: string }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const c = resolveEditableContainer(proj, {
            screenRef,
            alternativeRef: opts.alt,
          });
          const remaining = revertTemplateOverrideOp(proj, c, instanceNodeRef, {
            propertyPath,
          });
          await persistContainer(backend, proj, c, globalOpts.dryRun);
          return { data: remaining };
        }
      )
    );

  tplOverride
    .command('apply <screenRef> <instanceNodeRef>')
    .description('Apply all instance overrides back to the shared template source')
    .action(
      withCliAction(
        'template.override.apply',
        async ({ globalOpts }, screenRef: string, instanceNodeRef: string) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const c = resolveEditableContainer(proj, { screenRef });
          const res = applyTemplateOverridesToSourceOp(proj, c, instanceNodeRef);
          if (!globalOpts.dryRun) await backend.saveProject(proj);
          return { data: res };
        }
      )
    );

  template
    .command('unpack <screenRef> <instanceNodeRef>')
    .description('Unpack a template instance into an independent GameObject hierarchy')
    .action(
      withCliAction(
        'template.unpack',
        async ({ globalOpts }, screenRef: string, instanceNodeRef: string) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const c = resolveEditableContainer(proj, { screenRef });
          const res = unpackTemplateInstanceOp(proj, c, instanceNodeRef);
          await persistContainer(backend, proj, c, globalOpts.dryRun);
          return { data: res };
        }
      )
    );

  template
    .command('delete <templateRef>')
    .description('Delete a reusable template')
    .action(
      withCliAction('template.delete', async ({ globalOpts }, templateRef: string) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const res = deleteTemplateOp(proj, templateRef);
        if (!globalOpts.dryRun) await backend.saveProject(proj);
        return { data: res };
      })
    );
}
