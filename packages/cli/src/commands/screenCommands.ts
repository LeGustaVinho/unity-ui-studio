import type { Command } from 'commander';
import type {
  AlternativeKind,
  ImageComponent,
  ScreenKind,
  TmpTextComponent,
  UINode,
  UIStudioProject,
  UnityPrefabImportMode,
} from '@unity-ui-studio/schema';
import { ComputedRect, UNITY_ANCHOR_PRESETS } from '@unity-ui-studio/layout-engine';
import { parseVec2, rgbaToHex } from '../core/color.js';
import { readJsonInput } from '../core/client.js';
import { preconditionError } from '../core/errors.js';
import { formatTable } from '../core/output.js';
import { resolveFeatureRef, resolveScreenRef, resolveTemplateRef } from '../core/refs.js';
import { auditProjectOp } from '../ops/auditOps.js';
import { buildScreenFromDslOp, DslScreenSpec } from '../ops/dslBuilder.js';
import {
  addScreenAlternativeOp,
  addScreenOrPopupOp,
  applyAlternativeOverridesOp,
  batchReskinAlternativeOp,
  computeScreenLayout,
  convertScreenAlternativeOp,
  deleteScreenAlternativeOp,
  deleteScreenOp,
  duplicateScreenAlternativeOp,
  duplicateScreenOp,
  importUnityPrefabAsScreenOp,
  inspectScreenAlternativeOp,
  listAlternativeOverridesOp,
  moveScreenToFeatureOp,
  promoteAlternativeToDefaultOp,
  renameScreenOp,
  revertAlternativeOverridesOp,
  setAlternativeOverrideOp,
  setScreenPrefabLinkModeOp,
  unlinkScreenPrefabOp,
  updatePopupOptionsOp,
  updateScreenAlternativeOp,
  updateScreenFlowPositionOp,
} from '../ops/projectOps.js';
import { parseCliFieldValue } from '../ops/componentOps.js';
import { connectBackend, loadActiveProject, withCliAction } from './context.js';

function summarizeNodeLine(
  project: UIStudioProject,
  screenId: string | null,
  node: UINode,
  rect: ComputedRect | undefined,
  canvasHeight: number
): string {
  const parts: string[] = [`${node.name} [${node.id}]`];
  if (!node.active) parts.push('[inactive]');
  if (rect) {
    const x = Math.round(rect.canvasBounds.minX);
    const y = Math.round(canvasHeight - rect.canvasBounds.maxY);
    const w = Math.round(rect.canvasBounds.width);
    const h = Math.round(rect.canvasBounds.height);
    parts.push(`(${x},${y} ${w}×${h})`);
  }

  const preset = UNITY_ANCHOR_PRESETS.find(
    (p) =>
      Math.abs(p.anchorMin.x - node.rectTransform.anchorMin.x) < 1e-4 &&
      Math.abs(p.anchorMin.y - node.rectTransform.anchorMin.y) < 1e-4 &&
      Math.abs(p.anchorMax.x - node.rectTransform.anchorMax.x) < 1e-4 &&
      Math.abs(p.anchorMax.y - node.rectTransform.anchorMax.y) < 1e-4
  );
  if (preset && node.parentId !== null) parts.push(`[${preset.id}]`);

  if (node.prefabInstance) {
    const tplName = project.prefabs[node.prefabInstance.prefabId]?.name ?? node.prefabInstance.prefabId;
    const ovCount = node.prefabInstance.overrides.length;
    parts.push(`<tpl:${tplName}${ovCount ? ` +${ovCount}ov` : ''}>`);
  }

  const compSummaries: string[] = [];
  for (const c of node.components) {
    if (!c.enabled) continue;
    if (c.type === 'Image') {
      const img = c as ImageComponent;
      const sp = img.spriteId ? project.assets.sprites[img.spriteId]?.name ?? img.spriteId : null;
      compSummaries.push(
        `Image${sp ? ` spr:${sp}` : ` ${rgbaToHex(img.color)}`}${img.imageType !== 'Simple' ? ` ${img.imageType.toLowerCase()}` : ''}`
      );
    } else if (c.type === 'TMP_Text') {
      const txt = c as TmpTextComponent;
      const preview = txt.text.replace(/\s+/g, ' ').slice(0, 36);
      compSummaries.push(`TMP_Text "${preview}" ${txt.fontSize}px`);
    } else if (c.type === 'Button') {
      const tr = screenId
        ? Object.values(project.transitions).find(
            (t) => t.sourceScreenId === screenId && t.sourceButtonNodeId === node.id
          )
        : undefined;
      if (tr) {
        const dst = tr.targetScreenId ? project.screens[tr.targetScreenId]?.name ?? tr.targetScreenId : '';
        compSummaries.push(`Button -> ${tr.action}${dst ? `:${dst}` : ''}`);
      } else {
        compSummaries.push('Button');
      }
    } else if (c.type !== 'CanvasRenderer') {
      compSummaries.push(c.type);
    }
  }
  if (compSummaries.length > 0) {
    parts.push(`(${compSummaries.join(', ')})`);
  }
  return parts.join(' ');
}

export function renderAsciiTree(
  project: UIStudioProject,
  screenId: string | null,
  rootNodeId: string,
  nodes: Record<string, UINode>,
  layout: Record<string, ComputedRect>,
  canvasHeight: number,
  maxDepth = Infinity
): string {
  const lines: string[] = [];
  const walk = (id: string, prefix: string, isLast: boolean, isRoot: boolean, depth: number) => {
    const node = nodes[id];
    if (!node) return;
    const connector = isRoot ? '' : isLast ? '└─ ' : '├─ ';
    lines.push(
      prefix + connector + summarizeNodeLine(project, screenId, node, layout[id], canvasHeight)
    );
    if (depth >= maxDepth) {
      if (node.childrenIds.length > 0) {
        lines.push(`${prefix}${isRoot ? '' : isLast ? '   ' : '│  '}└─ ... (${node.childrenIds.length} children)`);
      }
      return;
    }
    const nextPrefix = isRoot ? '' : prefix + (isLast ? '   ' : '│  ');
    node.childrenIds.forEach((cid, idx) => {
      walk(cid, nextPrefix, idx === node.childrenIds.length - 1, false, depth + 1);
    });
  };
  walk(rootNodeId, '', true, true, 0);
  return lines.join('\n');
}

export function registerScreenAndAlternativeCommands(program: Command): void {
  const screen = program
    .command('screen')
    .description('Inspect, create, build, and manage Screens and Popups');

  screen
    .command('list')
    .description('List screens and popups')
    .option('--feature <featureRef>', 'Filter by feature')
    .option('--kind <screen|popup>', 'Filter by kind')
    .action(
      withCliAction(
        'screen.list',
        async ({ globalOpts }, opts: { feature?: string; kind?: string }) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const filterFeatId = opts.feature
            ? resolveFeatureRef(proj, opts.feature).id
            : null;
          const items = Object.values(proj.screens)
            .filter((s) => (!filterFeatId || s.featureId === filterFeatId))
            .filter((s) => (!opts.kind || s.kind === opts.kind))
            .map((s) => ({
              id: s.id,
              name: s.name,
              kind: s.kind,
              featureId: s.featureId,
              featureName: proj.features[s.featureId]?.name ?? s.featureId,
              nodeCount: Object.keys(s.nodes).length,
              alternatives: Object.keys(s.alternatives ?? {}).length,
              comments: s.comments?.length ?? 0,
              unityPrefabMode: s.unityPrefabLink?.mode ?? null,
            }));

          return {
            data: items,
            text: () =>
              formatTable(
                ['ID', 'FEATURE', 'NAME', 'KIND', 'NODES', 'ALTS', 'UNITY LINK'],
                items.map((i) => [
                  i.id,
                  i.featureName,
                  i.name,
                  i.kind,
                  String(i.nodeCount),
                  String(i.alternatives),
                  i.unityPrefabMode ?? '-',
                ])
              ),
          };
        }
      )
    );

  screen
    .command('create <name>')
    .description('Create a new blank Screen or Popup')
    .option('--feature <featureRef>', 'Target feature (defaults to first feature)')
    .option('--kind <screen|popup>', 'screen or popup', 'screen')
    .action(
      withCliAction(
        'screen.create',
        async ({ globalOpts }, name: string, opts: { feature?: string; kind: ScreenKind }) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const featureRef =
            opts.feature ?? proj.featureOrder[0] ?? Object.keys(proj.features)[0];
          const created = addScreenOrPopupOp(proj, featureRef, name, opts.kind);
          if (!globalOpts.dryRun) await backend.saveProject(proj);
          return {
            data: {
              screenId: created.id,
              name: created.name,
              kind: created.kind,
              featureId: created.featureId,
              rootNodeId: created.rootNodeId,
            },
            text: () =>
              `Created ${created.kind} "${created.name}" [${created.id}] (root: ${created.rootNodeId})`,
          };
        }
      )
    );

  screen
    .command('get <screenRef>')
    .description('Get raw ScreenDocument JSON')
    .action(
      withCliAction('screen.get', async ({ globalOpts }, screenRef: string) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const scr = resolveScreenRef(proj, screenRef);
        return { data: scr };
      })
    );

  screen
    .command('tree <screenRef>')
    .description('Print a compact, AI-friendly hierarchy tree with computed layout rects')
    .option('--alt <altRef>', 'Alternative/state ID or name')
    .option('--device <presetOrWxH>', 'Device preset or WxH')
    .option('--depth <n>', 'Max tree depth')
    .action(
      withCliAction(
        'screen.tree',
        async (
          { globalOpts },
          screenRef: string,
          opts: { alt?: string; device?: string; depth?: string }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const scr = resolveScreenRef(proj, screenRef);
          const computed = computeScreenLayout(proj, scr, {
            alternativeRef: opts.alt,
            deviceRef: opts.device,
          });
          const maxDepth = opts.depth ? Number(opts.depth) : Infinity;

          const buildJsonTree = (id: string, depth: number): Record<string, unknown> => {
            const node = computed.expandedNodes[id];
            const rect = computed.layout[id];
            return {
              id: node.id,
              name: node.name,
              active: node.active,
              rect: rect
                ? {
                    x: Math.round(rect.canvasBounds.minX * 100) / 100,
                    y: Math.round((computed.metrics.canvasHeight - rect.canvasBounds.maxY) * 100) / 100,
                    width: Math.round(rect.canvasBounds.width * 100) / 100,
                    height: Math.round(rect.canvasBounds.height * 100) / 100,
                  }
                : null,
              components: node.components.filter((c) => c.enabled).map((c) => c.type),
              children:
                depth < maxDepth
                  ? node.childrenIds
                      .filter((cid) => Boolean(computed.expandedNodes[cid]))
                      .map((cid) => buildJsonTree(cid, depth + 1))
                  : [],
            };
          };

          const featName = proj.features[scr.featureId]?.name ?? scr.featureId;
          const header = `Screen: ${scr.name} [${scr.id}] (${scr.kind}) | Feature: ${featName} | Device: ${computed.device.width}×${computed.device.height} (Canvas: ${Math.round(computed.metrics.canvasWidth)}×${Math.round(computed.metrics.canvasHeight)})`;
          const ascii = renderAsciiTree(
            proj,
            scr.id,
            computed.rootNodeId,
            computed.expandedNodes,
            computed.layout,
            computed.metrics.canvasHeight,
            maxDepth
          );

          return {
            data: {
              screenId: scr.id,
              name: scr.name,
              kind: scr.kind,
              device: computed.device,
              canvas: {
                width: computed.metrics.canvasWidth,
                height: computed.metrics.canvasHeight,
                scaleFactor: computed.metrics.scaleFactor,
              },
              tree: buildJsonTree(computed.rootNodeId, 0),
            },
            text: () => `${header}\n${ascii}`,
          };
        }
      )
    );

  screen
    .command('layout <screenRef>')
    .description('Compute exact uGUI bounding boxes for all nodes via @unity-ui-studio/layout-engine')
    .option('--alt <altRef>', 'Alternative/state ID or name')
    .option('--device <presetOrWxH>', 'Device preset or WxH')
    .action(
      withCliAction(
        'screen.layout',
        async ({ globalOpts }, screenRef: string, opts: { alt?: string; device?: string }) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const scr = resolveScreenRef(proj, screenRef);
          const computed = computeScreenLayout(proj, scr, {
            alternativeRef: opts.alt,
            deviceRef: opts.device,
          });
          const rows = Object.values(computed.expandedNodes).map((n) => {
            const r = computed.layout[n.id];
            return {
              id: n.id,
              name: n.name,
              active: r?.activeInHierarchy ?? n.active,
              x: r ? Math.round(r.canvasBounds.minX * 100) / 100 : 0,
              y: r ? Math.round((computed.metrics.canvasHeight - r.canvasBounds.maxY) * 100) / 100 : 0,
              width: r ? Math.round(r.canvasBounds.width * 100) / 100 : 0,
              height: r ? Math.round(r.canvasBounds.height * 100) / 100 : 0,
              drivenBy: r?.drivenBy?.componentType ?? null,
            };
          });
          return {
            data: {
              screenId: scr.id,
              device: computed.device,
              canvas: {
                width: computed.metrics.canvasWidth,
                height: computed.metrics.canvasHeight,
                scaleFactor: computed.metrics.scaleFactor,
              },
              nodes: rows,
            },
            text: () =>
              formatTable(
                ['ID', 'NAME', 'X', 'Y', 'W', 'H', 'DRIVEN BY'],
                rows.map((r) => [
                  r.id,
                  r.name,
                  String(r.x),
                  String(r.y),
                  String(r.width),
                  String(r.height),
                  r.drivenBy ?? '-',
                ])
              ),
          };
        }
      )
    );

  screen
    .command('build')
    .description('Build an entire Screen or Popup atomically from a declarative JSON DSL spec')
    .option('-f, --file <path>', 'JSON spec file path (or "-" for stdin)')
    .option('--spec <json>', 'Inline JSON spec string')
    .option('--stdin', 'Read JSON spec from stdin')
    .option('--feature <featureRef>', 'Override target feature')
    .option('--replace', 'Replace existing screen with the same name in that feature')
    .action(
      withCliAction(
        'screen.build',
        async (
          { globalOpts },
          opts: {
            file?: string;
            spec?: string;
            stdin?: boolean;
            feature?: string;
            replace?: boolean;
          }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const spec = (await readJsonInput({
            file: opts.file,
            json: opts.spec,
            stdin: opts.stdin,
          })) as DslScreenSpec;

          const res = buildScreenFromDslOp(proj, spec, {
            replace: opts.replace,
            featureOverride: opts.feature,
          });
          const audit = globalOpts.dryRun
            ? auditProjectOp(proj, { screenRefs: [res.screen.id] })
            : undefined;
          if (!globalOpts.dryRun) await backend.saveProject(proj);

          return {
            data: {
              screenId: res.screen.id,
              name: res.screen.name,
              kind: res.screen.kind,
              replaced: res.replaced,
              createdNodeCount: res.createdNodeIds.length,
              refs: res.refs,
              createdTransitionIds: res.createdTransitionIds,
              ...(audit ? { audit } : {}),
            },
            warnings: audit
              ? audit.issues
                  .filter((i) => i.severity !== 'info')
                  .map((i) => `[${i.code}] ${i.message}`)
              : undefined,
            text: () =>
              `${globalOpts.dryRun ? '[dry-run] Validated' : res.replaced ? 'Replaced' : 'Built'} ${res.screen.kind} "${res.screen.name}" [${res.screen.id}] (${res.createdNodeIds.length} nodes, ${res.createdTransitionIds.length} transitions)`,
          };
        }
      )
    );

  screen
    .command('rename <screenRef> <newName>')
    .description('Rename a screen or popup')
    .action(
      withCliAction('screen.rename', async ({ globalOpts }, screenRef: string, newName: string) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const updated = renameScreenOp(proj, screenRef, newName);
        if (!globalOpts.dryRun) await backend.saveScreen(proj.id, updated);
        return { data: { id: updated.id, name: updated.name }, text: () => `Renamed screen to "${updated.name}"` };
      })
    );

  screen
    .command('move <screenRef>')
    .description('Move a screen/popup to another feature')
    .requiredOption('--feature <featureRef>', 'Target feature')
    .action(
      withCliAction('screen.move', async ({ globalOpts }, screenRef: string, opts: { feature: string }) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const updated = moveScreenToFeatureOp(proj, screenRef, opts.feature);
        if (!globalOpts.dryRun) await backend.saveProject(proj);
        return { data: { screenId: updated.id, featureId: updated.featureId }, text: () => `Moved "${updated.name}" to feature [${updated.featureId}]` };
      })
    );

  screen
    .command('duplicate <screenRef> [newName]')
    .description('Duplicate a screen or popup')
    .action(
      withCliAction('screen.duplicate', async ({ globalOpts }, screenRef: string, newName?: string) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const copy = duplicateScreenOp(proj, screenRef, newName);
        if (!globalOpts.dryRun) await backend.saveProject(proj);
        return { data: { screenId: copy.id, name: copy.name }, text: () => `Duplicated screen as "${copy.name}" [${copy.id}]` };
      })
    );

  screen
    .command('delete <screenRef>')
    .description('Delete a screen or popup')
    .option('--yes', 'Confirm deletion')
    .action(
      withCliAction('screen.delete', async ({ globalOpts }, screenRef: string, opts: { yes?: boolean }) => {
        if (!opts.yes) {
          throw preconditionError('Pass --yes to confirm deleting the screen.', 'CONFIRMATION_REQUIRED');
        }
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const res = deleteScreenOp(proj, screenRef);
        if (!globalOpts.dryRun) await backend.saveProject(proj);
        return { data: res, text: () => `Deleted screen [${res.deletedScreenId}]` };
      })
    );

  screen
    .command('popup-options <screenRef>')
    .description('Update popup dimming color, closeOnBackdropClick, or previewBackdropScreen')
    .option('--backdrop-color <color>', 'Backdrop RGBA/hex color e.g. #000000B3')
    .option('--close-on-click <bool>', 'true | false')
    .option('--preview-backdrop <screenRef|none>', 'Backdrop screen ref or "none"')
    .option('--alt <altRef>', 'Optional alternative/state')
    .action(
      withCliAction(
        'screen.popupOptions',
        async (
          { globalOpts },
          screenRef: string,
          opts: {
            backdropColor?: string;
            closeOnClick?: string;
            previewBackdrop?: string;
            alt?: string;
          }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const scr = resolveScreenRef(proj, screenRef);
          const updated = updatePopupOptionsOp(proj, scr.id, {
            backdropColor: opts.backdropColor,
            closeOnBackdropClick:
              opts.closeOnClick !== undefined ? opts.closeOnClick === 'true' : undefined,
            previewBackdropScreenRef: opts.previewBackdrop,
            alternativeRef: opts.alt,
          });
          if (!globalOpts.dryRun) await backend.saveScreen(proj.id, scr);
          return { data: updated };
        }
      )
    );

  screen
    .command('flow-pos <screenRef> <x> <y>')
    .description('Set screen card position in Flow map')
    .action(
      withCliAction('screen.flowPos', async ({ globalOpts }, screenRef: string, x: string, y: string) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const scr = resolveScreenRef(proj, screenRef);
        const pos = updateScreenFlowPositionOp(proj, scr.id, parseVec2(`${x},${y}`, 'flow-pos'));
        if (!globalOpts.dryRun) await backend.saveScreen(proj.id, scr);
        return { data: pos };
      })
    );

  screen
    .command('import-unity-prefab <prefabRef>')
    .description('Import a synced Unity prefab as a Direct or Variant Screen/Popup')
    .requiredOption('--feature <featureRef>', 'Target feature')
    .option('--kind <screen|popup>', 'screen or popup', 'screen')
    .option('--mode <variant|direct>', 'variant (safe) or direct (in-place overwrite)', 'variant')
    .option('--name <name>', 'Override screen name')
    .option('--confirm-direct', 'Required acknowledgment when --mode direct')
    .action(
      withCliAction(
        'screen.importUnityPrefab',
        async (
          { globalOpts },
          prefabRef: string,
          opts: {
            feature: string;
            kind: ScreenKind;
            mode: UnityPrefabImportMode;
            name?: string;
            confirmDirect?: boolean;
          }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          let prefab = null;
          try {
            prefab = resolveTemplateRef(proj, prefabRef);
          } catch {
            if (backend.mode === 'bridge') {
              prefab = await backend.getUnityCatalogPrefab(prefabRef, 'full');
            }
          }
          if (!prefab) {
            throw preconditionError(
              `Synced Unity prefab not found: "${prefabRef}"`,
              'PREFAB_NOT_FOUND'
            );
          }
          const created = importUnityPrefabAsScreenOp(proj, prefab, {
            featureRef: opts.feature,
            kind: opts.kind,
            mode: opts.mode,
            name: opts.name,
            confirmDirect: opts.confirmDirect,
          });
          if (!globalOpts.dryRun) await backend.saveProject(proj);
          return {
            data: {
              screenId: created.id,
              name: created.name,
              mode: created.unityPrefabLink?.mode,
              unityPrefabGuid: created.unityPrefabLink?.unityPrefabGuid,
            },
            text: () =>
              `Imported Unity prefab "${prefab.name}" as ${created.kind} "${created.name}" [${created.id}] (mode: ${opts.mode})`,
          };
        }
      )
    );

  screen
    .command('prefab-link <screenRef>')
    .description('Switch linked Unity prefab mode (variant | direct)')
    .requiredOption('--mode <variant|direct>', 'Target link mode')
    .option('--confirm-direct', 'Required when switching to direct mode')
    .action(
      withCliAction(
        'screen.prefabLink',
        async (
          { globalOpts },
          screenRef: string,
          opts: { mode: UnityPrefabImportMode; confirmDirect?: boolean }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const scr = setScreenPrefabLinkModeOp(proj, screenRef, opts.mode, Boolean(opts.confirmDirect));
          if (!globalOpts.dryRun) await backend.saveScreen(proj.id, scr);
          return { data: scr.unityPrefabLink };
        }
      )
    );

  screen
    .command('prefab-unlink <screenRef>')
    .description('Unlink a screen from its Unity prefab (converts to standalone)')
    .action(
      withCliAction('screen.prefabUnlink', async ({ globalOpts }, screenRef: string) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const scr = unlinkScreenPrefabOp(proj, screenRef);
        if (!globalOpts.dryRun) await backend.saveScreen(proj.id, scr);
        return { data: { screenId: scr.id, unlinked: true }, text: () => `Unlinked "${scr.name}" from Unity prefab.` };
      })
    );

  // alt (Screen Alternatives / States)
  const alt = program
    .command('alt')
    .description(
      'Manage Screen/Popup Alternatives: UI States (shared prefab), Visual Options (Prefab Variant reskin), and Standalone Variants'
    );

  const collectPairs = (val: string, prev: Array<{ from: string; to: string }>) => {
    const eqIdx = val.indexOf('=');
    if (eqIdx === -1) return prev;
    return [
      ...prev,
      { from: val.slice(0, eqIdx).trim(), to: val.slice(eqIdx + 1).trim() },
    ];
  };

  alt
    .command('list <screenRef>')
    .description('List alternatives/states of a screen')
    .action(
      withCliAction('alt.list', async ({ globalOpts }, screenRef: string) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const scr = resolveScreenRef(proj, screenRef);
        const order = scr.alternativeOrder ?? Object.keys(scr.alternatives ?? {});
        const items = order
          .map((id) => scr.alternatives?.[id])
          .filter(Boolean)
          .map((a) => {
            const isLinked = a!.kind === 'state' || a!.kind === 'visual';
            const addedCount = Object.values(a!.addedComponents ?? {}).reduce(
              (s, list) => s + list.length,
              0
            );
            const removedCount = Object.values(a!.removedComponents ?? {}).reduce(
              (s, list) => s + list.length,
              0
            );
            const extraNodeCount = Object.keys(a!.extraNodes ?? {}).length;
            return {
              id: a!.id,
              name: a!.name,
              kind: a!.kind,
              mode: isLinked ? 'linked' : 'standalone',
              overrideCount: a!.overrides?.length ?? 0,
              addedComponentCount: addedCount,
              removedComponentCount: removedCount,
              extraNodeCount,
              nodeCount: isLinked
                ? Object.keys(scr.nodes).length + extraNodeCount
                : Object.keys(a!.nodes ?? {}).length,
            };
          });
        return {
          data: items,
          text: () =>
            formatTable(
              ['ID', 'NAME', 'KIND', 'MODE', 'OVERRIDES', 'NODES'],
              items.map((i) => [
                i.id,
                i.name,
                i.kind,
                i.mode,
                i.mode === 'linked'
                  ? `${i.overrideCount} (+${i.extraNodeCount} extra)`
                  : '-',
                String(i.nodeCount),
              ])
            ),
        };
      })
    );

  alt
    .command('inspect <screenRef> <altRef>')
    .description('Inspect an alternative/state (mode, overrides, added/removed components, extra nodes)')
    .action(
      withCliAction(
        'alt.inspect',
        async ({ globalOpts }, screenRef: string, altRef: string) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const info = inspectScreenAlternativeOp(proj, screenRef, altRef);
          return {
            data: info,
            text: () =>
              [
                `${info.name} [${info.id}] (${info.kind} / ${info.mode}) — ${info.nodeCount} resolved nodes`,
                ...(info.mode === 'linked'
                  ? [
                      `  Overrides: ${info.overrideCount}`,
                      ...info.overrides.map(
                        (o) =>
                          `    - ${o.nodeName} [${o.targetNodeId}].${o.propertyPath}: ${JSON.stringify(o.baseValue)} -> ${JSON.stringify(o.value)}`
                      ),
                      ...(info.extraNodeIds.length > 0
                        ? [`  Extra Nodes: ${info.extraNodeIds.join(', ')}`]
                        : []),
                    ]
                  : []),
              ].join('\n'),
          };
        }
      )
    );

  alt
    .command('create <screenRef> <name>')
    .description('Create a new screen alternative (state | visual | standalone)')
    .option('--kind <state|visual|standalone>', 'state, visual, or standalone', 'state')
    .option('--from <default|blank|altRef>', 'Source layout/overrides to copy from', 'default')
    .option('--description <text>', 'Optional description')
    .action(
      withCliAction(
        'alt.create',
        async (
          { globalOpts },
          screenRef: string,
          name: string,
          opts: { kind: AlternativeKind; from: string; description?: string }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const scr = resolveScreenRef(proj, screenRef);
          const created = addScreenAlternativeOp(proj, scr.id, {
            name,
            kind: opts.kind,
            from: opts.from,
            description: opts.description,
          });
          if (!globalOpts.dryRun) await backend.saveScreen(proj.id, scr);
          return {
            data: { id: created.id, name: created.name, kind: created.kind },
            text: () =>
              `Created ${created.kind} alternative "${created.name}" [${created.id}] on "${scr.name}"`,
          };
        }
      )
    );

  alt
    .command('rename <screenRef> <altRef> <newName>')
    .description('Rename an alternative/state')
    .action(
      withCliAction('alt.rename', async ({ globalOpts }, screenRef: string, altRef: string, newName: string) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const scr = resolveScreenRef(proj, screenRef);
        const updated = updateScreenAlternativeOp(proj, scr.id, altRef, { name: newName });
        if (!globalOpts.dryRun) await backend.saveScreen(proj.id, scr);
        return { data: { id: updated.id, name: updated.name } };
      })
    );

  alt
    .command('convert <screenRef> <altRef>')
    .description('Convert an alternative between state, visual, and standalone')
    .requiredOption('--to <state|visual|standalone>', 'Target alternative kind')
    .option('--force', 'Discard visual-only deltas when converting visual -> state')
    .action(
      withCliAction(
        'alt.convert',
        async (
          { globalOpts },
          screenRef: string,
          altRef: string,
          opts: { to: AlternativeKind; force?: boolean }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const scr = resolveScreenRef(proj, screenRef);
          const res = convertScreenAlternativeOp(proj, scr.id, altRef, opts.to, {
            force: opts.force,
          });
          if (!globalOpts.dryRun) await backend.saveScreen(proj.id, scr);
          return {
            data: {
              id: res.alternative.id,
              name: res.alternative.name,
              ...res.conversion,
            },
            text: () =>
              `Converted "${res.alternative.name}" from ${res.conversion.fromKind} -> ${res.conversion.toKind}`,
          };
        }
      )
    );

  alt
    .command('set-kind <screenRef> <altRef> <kind>')
    .description('Convert/set alternative kind (state | visual | standalone)')
    .option('--force', 'Discard visual-only deltas when converting visual -> state')
    .action(
      withCliAction(
        'alt.setKind',
        async (
          { globalOpts },
          screenRef: string,
          altRef: string,
          kind: AlternativeKind,
          opts: { force?: boolean }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const scr = resolveScreenRef(proj, screenRef);
          const updated = updateScreenAlternativeOp(proj, scr.id, altRef, {
            kind,
            force: opts.force,
          });
          if (!globalOpts.dryRun) await backend.saveScreen(proj.id, scr);
          return { data: { id: updated.id, kind: updated.kind } };
        }
      )
    );

  alt
    .command('overrides <screenRef> <altRef>')
    .description('List all property overrides, added/removed components, and extra nodes on a linked alternative')
    .option('--node <nodeRef>', 'Filter by node ID, name, or hierarchy path')
    .action(
      withCliAction(
        'alt.overrides',
        async (
          { globalOpts },
          screenRef: string,
          altRef: string,
          opts: { node?: string }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const res = listAlternativeOverridesOp(proj, screenRef, altRef, opts.node);
          return {
            data: res,
            text: () =>
              res.overrides.length === 0 && res.extraNodeIds.length === 0
                ? `No overrides on "${res.alternativeName}" (${res.kind}).`
                : formatTable(
                    ['NODE', 'PROPERTY', 'BASE', 'OVERRIDE'],
                    res.overrides.map((o) => [
                      `${o.nodeName} [${o.targetNodeId}]`,
                      o.propertyPath,
                      JSON.stringify(o.baseValue),
                      JSON.stringify(o.value),
                    ])
                  ),
          };
        }
      )
    );

  alt
    .command('override-set <screenRef> <altRef> <nodeRef> <propertyPath> <value>')
    .description('Directly set a property override on a linked UI State or Visual Option')
    .action(
      withCliAction(
        'alt.overrideSet',
        async (
          { globalOpts },
          screenRef: string,
          altRef: string,
          nodeRef: string,
          propertyPath: string,
          rawValue: string
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const scr = resolveScreenRef(proj, screenRef);
          const res = setAlternativeOverrideOp(proj, scr.id, altRef, {
            nodeRef,
            propertyPath,
            value: parseCliFieldValue(rawValue),
          });
          if (!globalOpts.dryRun) await backend.saveScreen(proj.id, scr);
          return {
            data: res,
            text: () =>
              `${res.status}: ${res.targetNodeId}.${res.propertyPath} = ${JSON.stringify(res.value)}`,
          };
        }
      )
    );

  alt
    .command('revert <screenRef> <altRef>')
    .description('Revert one property override, one node, or all overrides on a linked alternative')
    .option('--node <nodeRef>', 'Target node ID, name, or path')
    .option('--prop <propertyPath>', 'Specific property path to revert (requires --node)')
    .option('--all', 'Revert all overrides and visual deltas')
    .action(
      withCliAction(
        'alt.revert',
        async (
          { globalOpts },
          screenRef: string,
          altRef: string,
          opts: { node?: string; prop?: string; all?: boolean }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const scr = resolveScreenRef(proj, screenRef);
          const res = revertAlternativeOverridesOp(proj, scr.id, altRef, {
            nodeRef: opts.all ? undefined : opts.node,
            propertyPath: opts.all ? undefined : opts.prop,
          });
          if (!globalOpts.dryRun) await backend.saveScreen(proj.id, scr);
          return {
            data: res,
            text: () => `Reverted ${res.revertedCount} override(s) on "${altRef}"`,
          };
        }
      )
    );

  alt
    .command('apply <screenRef> <altRef>')
    .description('Apply overrides from a linked UI State or Visual Option into the Default screen')
    .option('--node <nodeRef>', 'Apply only overrides on a specific node')
    .option('--all', 'Apply all overrides and visual deltas into Default')
    .action(
      withCliAction(
        'alt.apply',
        async (
          { globalOpts },
          screenRef: string,
          altRef: string,
          opts: { node?: string; all?: boolean }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const scr = resolveScreenRef(proj, screenRef);
          const res = applyAlternativeOverridesOp(proj, scr.id, altRef, {
            nodeRef: opts.all ? undefined : opts.node,
          });
          if (!globalOpts.dryRun) await backend.saveScreen(proj.id, scr);
          return {
            data: res,
            text: () => `Applied ${res.appliedCount} override(s) from "${altRef}" to Default`,
          };
        }
      )
    );

  alt
    .command('reskin <screenRef> <altRef>')
    .description('Batch-replace fonts, sprites, or colors across a Visual Option via overrides')
    .option('--replace-font <from=to>', 'Replace font across TMP_Text nodes (repeatable; use "default" for null)', collectPairs, [])
    .option('--replace-sprite <from=to>', 'Replace sprite across Image nodes (repeatable; use "none" for null)', collectPairs, [])
    .option('--replace-color <from=to>', 'Replace hex/rgba color across Image & TMP_Text nodes (repeatable)', collectPairs, [])
    .action(
      withCliAction(
        'alt.reskin',
        async (
          { globalOpts },
          screenRef: string,
          altRef: string,
          opts: {
            replaceFont: Array<{ from: string; to: string }>;
            replaceSprite: Array<{ from: string; to: string }>;
            replaceColor: Array<{ from: string; to: string }>;
          }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const scr = resolveScreenRef(proj, screenRef);
          const res = batchReskinAlternativeOp(proj, scr.id, altRef, {
            replaceFonts: opts.replaceFont,
            replaceSprites: opts.replaceSprite,
            replaceColors: opts.replaceColor,
          });
          if (!globalOpts.dryRun) await backend.saveScreen(proj.id, scr);
          return {
            data: res,
            text: () =>
              `Batch reskin on "${res.alternativeName}" updated ${res.updatedOverrides} override(s) across ${res.affectedNodeIds.length} node(s)`,
          };
        }
      )
    );

  alt
    .command('duplicate <screenRef> <altRef> [newName]')
    .description('Duplicate an alternative/state')
    .action(
      withCliAction('alt.duplicate', async ({ globalOpts }, screenRef: string, altRef: string, newName?: string) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const scr = resolveScreenRef(proj, screenRef);
        const copy = duplicateScreenAlternativeOp(proj, scr.id, altRef, newName);
        if (!globalOpts.dryRun) await backend.saveScreen(proj.id, scr);
        return { data: { id: copy.id, name: copy.name, kind: copy.kind } };
      })
    );

  alt
    .command('promote <screenRef> <altRef>')
    .description('Promote an alternative to be the default layout (preserving previous default)')
    .action(
      withCliAction('alt.promote', async ({ globalOpts }, screenRef: string, altRef: string) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const scr = promoteAlternativeToDefaultOp(proj, screenRef, altRef);
        if (!globalOpts.dryRun) await backend.saveScreen(proj.id, scr);
        return { data: { screenId: scr.id, promoted: altRef }, text: () => `Promoted alternative "${altRef}" to default on "${scr.name}"` };
      })
    );

  alt
    .command('delete <screenRef> <altRef>')
    .description('Delete an alternative/state')
    .action(
      withCliAction('alt.delete', async ({ globalOpts }, screenRef: string, altRef: string) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const scr = resolveScreenRef(proj, screenRef);
        const res = deleteScreenAlternativeOp(proj, scr.id, altRef);
        if (!globalOpts.dryRun) await backend.saveScreen(proj.id, scr);
        return { data: res };
      })
    );
}
