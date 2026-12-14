import fs from 'node:fs/promises';
import path from 'node:path';
import type { Command } from 'commander';
import {
  CanvasScalerConfig,
  createBlankProject,
  DevicePreset,
  UIStudioProject,
  validateProject,
} from '@unity-ui-studio/schema';
import { parseVec2 } from '../core/color.js';
import { loadCliContext, saveCliContext } from '../core/client.js';
import { preconditionError, validationError } from '../core/errors.js';
import { formatTable } from '../core/output.js';
import {
  addDevicePresetOp,
  addFeatureOp,
  deleteFeatureOp,
  removeDevicePresetOp,
  reorderFeaturesOp,
  setActiveDeviceOp,
  updateCanvasConfigOp,
  updateFeatureOp,
} from '../ops/projectOps.js';
import { discoverChromiumBrowser } from '../render/browserDiscovery.js';
import { connectBackend, loadActiveProject, withCliAction } from './context.js';

export function registerProjectAndWorkspaceCommands(program: Command): void {
  // status
  program
    .command('status')
    .description('Check bridge server, workspace root, active project, Unity link, and headless browser availability')
    .action(
      withCliAction('status', async ({ globalOpts }) => {
        const backend = await connectBackend(globalOpts);
        const browser = discoverChromiumBrowser();
        const cliCtx = loadCliContext();
        let projectCount = 0;
        try {
          if (backend.projectsRoot) {
            projectCount = (await backend.listProjects()).length;
          }
        } catch {
          // ignore
        }

        const data = {
          mode: backend.mode,
          bridgeUrl: backend.bridgeUrl,
          bridgeOnline: backend.mode === 'bridge',
          webDistServed: backend.health?.webDistServed ?? false,
          workspaceConfigured: Boolean(backend.projectsRoot),
          projectsRoot: backend.projectsRoot,
          projectCount,
          activeProjectContext: cliCtx.activeProjectId ?? null,
          unityEditorConnected: backend.health?.unityEditorConnected ?? false,
          defaultUnityProjectPath: backend.health?.defaultUnityProjectPath ?? null,
          headlessBrowser: browser
            ? { name: browser.name, path: browser.executablePath, source: browser.source }
            : null,
        };

        return {
          data,
          text: () =>
            [
              `Mode:             ${data.mode} (${data.bridgeOnline ? data.bridgeUrl : 'bridge offline -> direct disk'})`,
              `Workspace Root:   ${data.projectsRoot ?? '(not configured)'}`,
              `Projects:         ${data.projectCount}${data.activeProjectContext ? ` (active: ${data.activeProjectContext})` : ''}`,
              `Unity Editor:     ${data.unityEditorConnected ? 'connected' : 'disconnected'}`,
              `Headless Browser: ${data.headlessBrowser ? `${data.headlessBrowser.name} (${data.headlessBrowser.path})` : '(not found)'}`,
            ].join('\n'),
        };
      })
    );

  // workspace
  const workspace = program
    .command('workspace')
    .description('Get or set the Unity UI Studio workspace (Features Root) folder');

  workspace
    .command('get')
    .description('Show configured workspace root folder')
    .action(
      withCliAction('workspace.get', async ({ globalOpts }) => {
        const backend = await connectBackend(globalOpts);
        const ws = await backend.getWorkspace();
        return {
          data: ws,
          text: () =>
            ws.configured
              ? `Workspace root: ${ws.projectsRoot}`
              : 'Workspace root is not configured.',
        };
      })
    );

  workspace
    .command('set <absolutePath>')
    .description('Set the workspace root folder for projects')
    .option('--no-create', 'Fail if folder does not exist')
    .action(
      withCliAction(
        'workspace.set',
        async ({ globalOpts }, absolutePath: string, opts: { create: boolean }) => {
          const backend = await connectBackend(globalOpts);
          const ws = await backend.setWorkspaceRoot(absolutePath, opts.create);
          return {
            data: ws,
            text: () => `Workspace root set to: ${ws.projectsRoot}`,
          };
        }
      )
    );

  // project
  const project = program
    .command('project')
    .description('Manage Unity UI Studio projects');

  project
    .command('list')
    .description('List projects in the workspace')
    .action(
      withCliAction('project.list', async ({ globalOpts }) => {
        const backend = await connectBackend(globalOpts);
        const projects = await backend.listProjects();
        const activeId = loadCliContext().activeProjectId ?? null;
        return {
          data: { activeProjectId: activeId, projects },
          text: () =>
            formatTable(
              ['ACTIVE', 'ID', 'NAME', 'FORMAT', 'FEATURES', 'SCREENS', 'TEMPLATES', 'UPDATED'],
              projects.map((p) => [
                p.id === activeId ? '*' : '',
                p.id,
                p.name,
                p.storageFormat ?? 'monolithic',
                String(p.featureCount),
                String(p.screenCount),
                String(p.prefabCount),
                p.updatedAt,
              ])
            ),
          meta: { mode: backend.mode },
        };
      })
    );

  project
    .command('use <projectRef>')
    .description('Set the default active project for subsequent CLI commands')
    .action(
      withCliAction('project.use', async ({ globalOpts }, projectRef: string) => {
        const backend = await connectBackend(globalOpts);
        const id = await backend.resolveProjectId(projectRef);
        const loaded = await backend.loadProject(id);
        await saveCliContext({ activeProjectId: id });
        return {
          data: { activeProjectId: id, name: loaded.name },
          text: () => `Active project set to "${loaded.name}" [${id}]`,
        };
      })
    );

  project
    .command('create <name>')
    .description('Create a new blank Unity UI Studio project')
    .option('--blank', 'Create an empty project with a single MainScreen (default)')
    .option('--use', 'Also set the new project as active in CLI context')
    .action(
      withCliAction(
        'project.create',
        async ({ globalOpts }, name: string, opts: { blank?: boolean; use?: boolean }) => {
          const backend = await connectBackend(globalOpts);
          const draft = createBlankProject(name);
          if (globalOpts.dryRun) {
            return {
              data: { id: draft.id, name: draft.name, blank: true },
              text: () => `[dry-run] Would create project "${draft.name}" [${draft.id}]`,
            };
          }
          const saved = await backend.createProject(name, draft);
          if (opts.use) await saveCliContext({ activeProjectId: saved.id });
          return {
            data: {
              id: saved.id,
              name: saved.name,
              featureCount: Object.keys(saved.features).length,
              screenCount: Object.keys(saved.screens).length,
            },
            text: () => `Created project "${saved.name}" [${saved.id}]`,
            meta: { mode: backend.mode },
          };
        }
      )
    );

  project
    .command('info')
    .alias('inspect')
    .description('Show compact overview of the active project (features, screens, popups, templates, assets, transitions)')
    .action(
      withCliAction('project.info', async ({ globalOpts }) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const features = (proj.featureOrder.length ? proj.featureOrder : Object.keys(proj.features))
          .map((fid) => proj.features[fid])
          .filter(Boolean)
          .map((f) => ({
            id: f.id,
            name: f.name,
            entryScreenId: f.entryScreenId,
            screens: f.screenIds
              .map((sid) => proj.screens[sid])
              .filter(Boolean)
              .map((s) => ({
                id: s.id,
                name: s.name,
                kind: s.kind,
                nodeCount: Object.keys(s.nodes).length,
                alternatives: Object.values(s.alternatives ?? {}).map((a) => ({
                  id: a.id,
                  name: a.name,
                  kind: a.kind,
                })),
                commentCount: s.comments?.length ?? 0,
                unityPrefabMode: s.unityPrefabLink?.mode ?? null,
              })),
          }));

        const data = {
          id: proj.id,
          name: proj.name,
          schemaVersion: proj.schemaVersion,
          updatedAt: proj.updatedAt,
          canvasConfig: {
            uiScaleMode: proj.canvasConfig.uiScaleMode,
            referenceResolution: proj.canvasConfig.referenceResolution,
            screenMatchMode: proj.canvasConfig.screenMatchMode,
          },
          activeDevicePresetId: proj.activeDevicePresetId,
          counts: {
            features: features.length,
            screens: Object.keys(proj.screens).length,
            templates: Object.keys(proj.prefabs).length,
            sprites: Object.keys(proj.assets.sprites).length,
            fonts: Object.keys(proj.assets.fonts).length,
            atlases: Object.keys(proj.assets.spriteAtlases ?? {}).length,
            transitions: Object.keys(proj.transitions).length,
          },
          features,
          templates: Object.values(proj.prefabs).map((t) => ({
            id: t.id,
            name: t.name,
            category: t.category,
            source: t.source,
            nodeCount: Object.keys(t.nodes).length,
          })),
        };

        return {
          data,
          text: () => {
            const lines = [
              `Project: ${data.name} [${data.id}]`,
              `Canvas:  ${data.canvasConfig.referenceResolution.x}×${data.canvasConfig.referenceResolution.y} (${data.canvasConfig.uiScaleMode} / ${data.canvasConfig.screenMatchMode}) | Active Device: ${data.activeDevicePresetId}`,
              `Counts:  ${data.counts.features} features, ${data.counts.screens} screens/popups, ${data.counts.templates} templates, ${data.counts.sprites} sprites, ${data.counts.fonts} fonts, ${data.counts.transitions} transitions`,
              '',
              'Features & Screens:',
            ];
            for (const f of data.features) {
              lines.push(`  • ${f.name} [${f.id}]`);
              for (const s of f.screens) {
                const entry = f.entryScreenId === s.id ? ' [entry]' : '';
                const alts = s.alternatives.length ? ` (+${s.alternatives.length} alts)` : '';
                const link = s.unityPrefabMode ? ` [unity:${s.unityPrefabMode}]` : '';
                lines.push(
                  `    - ${s.name} [${s.id}] (${s.kind}, ${s.nodeCount} nodes)${entry}${alts}${link}`
                );
              }
            }
            if (data.templates.length > 0) {
              lines.push('', 'Templates:');
              for (const t of data.templates) {
                lines.push(`  • ${t.name} [${t.id}] (${t.source}, ${t.nodeCount} nodes)`);
              }
            }
            return lines.join('\n');
          },
          meta: { mode: backend.mode, projectId: proj.id },
        };
      })
    );

  project
    .command('rename <newName>')
    .description('Rename the active project')
    .action(
      withCliAction('project.rename', async ({ globalOpts }, newName: string) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        proj.name = newName.trim() || proj.name;
        if (!globalOpts.dryRun) await backend.saveProject(proj);
        return {
          data: { id: proj.id, name: proj.name },
          text: () => `Renamed project [${proj.id}] to "${proj.name}"`,
        };
      })
    );

  project
    .command('delete [projectRef]')
    .description('Delete a project from the workspace')
    .option('--yes', 'Confirm deletion')
    .action(
      withCliAction(
        'project.delete',
        async ({ globalOpts }, projectRef: string | undefined, opts: { yes?: boolean }) => {
          if (!opts.yes) {
            throw preconditionError(
              'Pass --yes to confirm permanent project deletion.',
              'CONFIRMATION_REQUIRED'
            );
          }
          const backend = await connectBackend(globalOpts);
          const id = await backend.resolveProjectId(projectRef ?? globalOpts.project);
          if (!globalOpts.dryRun) await backend.deleteProject(id);
          return {
            data: { deletedProjectId: id },
            text: () => `Deleted project [${id}]`,
          };
        }
      )
    );

  const formatBytes = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  project
    .command('migrate [projectRef]')
    .description(
      'Detect and migrate legacy monolithic or sharded-v1 projects to compact Git-friendly sharded-v2 format'
    )
    .option('--all', 'Migrate all legacy projects in the workspace')
    .action(
      withCliAction(
        'project.migrate',
        async (
          { globalOpts },
          projectRef: string | undefined,
          opts: { all?: boolean }
        ) => {
          const backend = await connectBackend(globalOpts);
          const dryRun = Boolean(globalOpts.dryRun);

          const targetIds: string[] = [];
          if (opts.all) {
            const allProjects = await backend.listProjects();
            for (const p of allProjects) {
              targetIds.push(p.id);
            }
          } else {
            const id = await backend.resolveProjectId(
              projectRef ?? globalOpts.project
            );
            targetIds.push(id);
          }

          const migrated: Array<{
            projectId: string;
            alreadyMigrated: boolean;
            migration: Awaited<
              ReturnType<typeof backend.migrateProject>
            >['migration'];
          }> = [];

          for (const id of targetIds) {
            const res = await backend.migrateProject(id, { dryRun });
            migrated.push({
              projectId: id,
              alreadyMigrated: res.alreadyMigrated,
              migration: res.migration,
            });
          }

          const data = {
            dryRun,
            totalChecked: migrated.length,
            migratedCount: migrated.filter((m) => !m.alreadyMigrated).length,
            alreadyMigratedCount: migrated.filter((m) => m.alreadyMigrated)
              .length,
            results: migrated,
          };

          return {
            data,
            text: () => {
              const lines: string[] = [];
              for (const item of migrated) {
                if (item.alreadyMigrated || !item.migration) {
                  lines.push(
                    `• [${item.projectId}] Already on sharded-v2 (no migration needed).`
                  );
                  continue;
                }
                const m = item.migration;
                const prefix = dryRun ? '[dry-run] ' : '';
                lines.push(
                  `${prefix}Migrated "${m.projectName}" [${m.projectId}]: ${m.from} -> ${m.to}`
                );
                lines.push(
                  `  Size:        ${formatBytes(m.bytesBefore)} -> ${formatBytes(m.bytesAfter)} (-${m.savedPercent}%, saved ${formatBytes(m.savedBytes)})`
                );
                if (m.largestFileBefore || m.largestFileAfter) {
                  lines.push(
                    `  Largest:     ${m.largestFileBefore ? `${m.largestFileBefore.relPath} (${formatBytes(m.largestFileBefore.bytes)})` : '—'} -> ${m.largestFileAfter ? `${m.largestFileAfter.relPath} (${formatBytes(m.largestFileAfter.bytes)})` : '—'}`
                  );
                }
                const p = m.prunedUnreferencedUnityAssets;
                if (p.sprites + p.fonts + p.atlases + p.prefabs > 0) {
                  lines.push(
                    `  Pruned unused Unity cache entries: ${p.sprites} sprites, ${p.fonts} fonts, ${p.atlases} atlases, ${p.prefabs} prefabs`
                  );
                }
                if (m.preservedBlobsDeduplicated > 0) {
                  lines.push(
                    `  Deduplicated Unity preserved blobs: ${m.preservedBlobsDeduplicated} duplicate refs eliminated`
                  );
                }
                lines.push(
                  `  Files:       ${m.filesWritten} written, ${m.filesRemoved} obsolete removed`
                );
              }
              return lines.join('\n');
            },
            meta: { mode: backend.mode },
          };
        }
      )
    );

  project
    .command('import <jsonFile>')
    .description('Import a UIStudioProject JSON file into the workspace')
    .action(
      withCliAction('project.import', async ({ globalOpts }, jsonFile: string) => {
        const backend = await connectBackend(globalOpts);
        const raw = (await fs.readFile(path.resolve(jsonFile), 'utf8')).replace(
          /^\uFEFF/,
          ''
        );
        const parsed = JSON.parse(raw) as UIStudioProject;
        const val = validateProject(parsed);
        if (!val.success) {
          throw validationError(
            `Invalid project JSON: ${val.error.issues
              .slice(0, 8)
              .map((i) => `${i.path.join('.')}: ${i.message}`)
              .join('; ')}`,
            val.error.issues
          );
        }
        const saved = globalOpts.dryRun
          ? val.data
          : await backend.createProject(val.data.name, val.data);
        return {
          data: {
            id: saved.id,
            name: saved.name,
            screenCount: Object.keys(saved.screens).length,
            prefabCount: Object.keys(saved.prefabs).length,
          },
          text: () => `Imported project "${saved.name}" [${saved.id}]`,
        };
      })
    );

  project
    .command('export-json')
    .description('Write the full project JSON to a file or stdout')
    .option('--out <file>', 'Destination JSON file')
    .action(
      withCliAction(
        'project.exportJson',
        async ({ globalOpts }, opts: { out?: string }) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          if (opts.out) {
            const abs = path.resolve(opts.out);
            await fs.mkdir(path.dirname(abs), { recursive: true });
            await fs.writeFile(abs, JSON.stringify(proj, null, 2) + '\n', 'utf8');
            return {
              data: { outPath: abs, projectId: proj.id },
              text: () => `Wrote project JSON to ${abs}`,
            };
          }
          return {
            data: proj,
            text: () => JSON.stringify(proj, null, 2),
          };
        }
      )
    );

  // canvas
  const canvas = program
    .command('canvas')
    .description('Inspect or update Canvas & CanvasScaler settings');

  canvas
    .command('get')
    .description('Show project canvasConfig')
    .action(
      withCliAction('canvas.get', async ({ globalOpts }) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        return { data: proj.canvasConfig };
      })
    );

  canvas
    .command('set')
    .description('Update CanvasScaler configuration')
    .option('--scale-mode <mode>', 'ConstantPixelSize | ScaleWithScreenSize | ConstantPhysicalSize')
    .option('--ref-res <WxH>', 'Reference resolution e.g. 1080x2160 or 1920x1080')
    .option('--match-mode <mode>', 'MatchWidthOrHeight | Expand | Shrink')
    .option('--match <0..1>', 'matchWidthOrHeight blend factor')
    .option('--scale-factor <num>', 'ConstantPixelSize scale factor')
    .option('--ref-ppu <num>', 'referencePixelsPerUnit')
    .option('--physical-unit <unit>', 'Centimeters | Millimeters | Inches | Points | Picas')
    .option('--fallback-dpi <num>', 'fallbackScreenDPI')
    .option('--default-sprite-dpi <num>', 'defaultSpriteDPI')
    .option('--render-mode <mode>', 'ScreenSpaceOverlay | ScreenSpaceCamera | WorldSpace')
    .option('--sorting-order <int>', 'Canvas sortingOrder')
    .option('--target-display <0..7>', 'Canvas targetDisplay index')
    .option('--plane-distance <num>', 'Canvas planeDistance (for ScreenSpaceCamera)')
    .option('--pixel-perfect <bool>', 'true | false')
    .action(
      withCliAction('canvas.set', async ({ globalOpts }, opts: Record<string, string | undefined>) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const partial: Partial<CanvasScalerConfig> = {};
        if (opts.scaleMode) partial.uiScaleMode = opts.scaleMode as CanvasScalerConfig['uiScaleMode'];
        if (opts.refRes) partial.referenceResolution = parseVec2(opts.refRes, 'ref-res');
        if (opts.matchMode) partial.screenMatchMode = opts.matchMode as CanvasScalerConfig['screenMatchMode'];
        if (opts.match !== undefined) partial.matchWidthOrHeight = Number(opts.match);
        if (opts.scaleFactor !== undefined) partial.scaleFactor = Number(opts.scaleFactor);
        if (opts.refPpu !== undefined) partial.referencePixelsPerUnit = Number(opts.refPpu);
        if (opts.physicalUnit) partial.physicalUnit = opts.physicalUnit as CanvasScalerConfig['physicalUnit'];
        if (opts.fallbackDpi !== undefined) partial.fallbackScreenDPI = Number(opts.fallbackDpi);
        if (opts.defaultSpriteDpi !== undefined) partial.defaultSpriteDPI = Number(opts.defaultSpriteDpi);
        if (opts.renderMode) partial.renderMode = opts.renderMode as CanvasScalerConfig['renderMode'];
        if (opts.sortingOrder !== undefined) partial.sortingOrder = Number(opts.sortingOrder);
        if (opts.targetDisplay !== undefined) partial.targetDisplay = Number(opts.targetDisplay);
        if (opts.planeDistance !== undefined) partial.planeDistance = Number(opts.planeDistance);
        if (opts.pixelPerfect !== undefined) partial.pixelPerfect = opts.pixelPerfect === 'true';

        const updated = updateCanvasConfigOp(proj, partial);
        if (!globalOpts.dryRun) await backend.saveProject(proj);
        return { data: updated };
      })
    );

  // device
  const device = program
    .command('device')
    .description('Manage simulated device presets');

  device
    .command('list')
    .description('List device presets')
    .action(
      withCliAction('device.list', async ({ globalOpts }) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        return {
          data: {
            activeDevicePresetId: proj.activeDevicePresetId,
            devicePresets: proj.devicePresets,
          },
          text: () =>
            formatTable(
              ['ACTIVE', 'ID', 'NAME', 'SIZE', 'DPI', 'CATEGORY'],
              proj.devicePresets.map((d) => [
                d.id === proj.activeDevicePresetId ? '*' : '',
                d.id,
                d.name,
                `${d.width}×${d.height}`,
                String(d.dpi ?? '-'),
                d.category,
              ])
            ),
        };
      })
    );

  device
    .command('set <presetRef>')
    .description('Set the active device preset')
    .action(
      withCliAction('device.set', async ({ globalOpts }, presetRef: string) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const active = setActiveDeviceOp(proj, presetRef);
        if (!globalOpts.dryRun) await backend.saveProject(proj);
        return {
          data: active,
          text: () => `Active device set to ${active.name} (${active.width}×${active.height})`,
        };
      })
    );

  device
    .command('add <name> <size>')
    .description('Add a custom device preset (size: WxH)')
    .option('--id <id>', 'Custom preset ID')
    .option('--dpi <num>', 'DPI')
    .option('--category <cat>', 'mobile | tablet | desktop | custom', 'custom')
    .action(
      withCliAction(
        'device.add',
        async (
          { globalOpts },
          name: string,
          size: string,
          opts: { id?: string; dpi?: string; category?: DevicePreset['category'] }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const dims = parseVec2(size, 'size');
          const preset = addDevicePresetOp(proj, {
            id: opts.id,
            name,
            width: dims.x,
            height: dims.y,
            dpi: opts.dpi ? Number(opts.dpi) : undefined,
            category: opts.category,
          });
          if (!globalOpts.dryRun) await backend.saveProject(proj);
          return { data: preset, text: () => `Added device preset "${preset.name}" [${preset.id}]` };
        }
      )
    );

  device
    .command('remove <presetRef>')
    .description('Remove a device preset')
    .action(
      withCliAction('device.remove', async ({ globalOpts }, presetRef: string) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const res = removeDevicePresetOp(proj, presetRef);
        if (!globalOpts.dryRun) await backend.saveProject(proj);
        return { data: res, text: () => `Removed device preset [${res.removedId}]` };
      })
    );

  // feature
  const feature = program
    .command('feature')
    .description('Manage Feature groups');

  feature
    .command('list')
    .description('List features in the active project')
    .action(
      withCliAction('feature.list', async ({ globalOpts }) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const ordered = (proj.featureOrder.length ? proj.featureOrder : Object.keys(proj.features))
          .map((id) => proj.features[id])
          .filter(Boolean);
        return {
          data: ordered,
          text: () =>
            formatTable(
              ['ID', 'NAME', 'SCREENS', 'ENTRY', 'COLOR'],
              ordered.map((f) => [
                f.id,
                f.name,
                String(f.screenIds.length),
                f.entryScreenId ? proj.screens[f.entryScreenId]?.name ?? f.entryScreenId : '-',
                f.color,
              ])
            ),
        };
      })
    );

  feature
    .command('create <name>')
    .description('Create a new feature group')
    .option('--color <hex>', 'Accent color', '#3b82f6')
    .option('--description <text>', 'Feature description', '')
    .option('--no-initial-screen', 'Do not auto-create an initial entry screen')
    .action(
      withCliAction(
        'feature.create',
        async (
          { globalOpts },
          name: string,
          opts: { color?: string; description?: string; initialScreen: boolean }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const res = addFeatureOp(proj, name, {
            color: opts.color,
            description: opts.description,
            withInitialScreen: opts.initialScreen,
          });
          if (!globalOpts.dryRun) await backend.saveProject(proj);
          return {
            data: res,
            text: () =>
              `Created feature "${res.feature.name}" [${res.feature.id}]` +
              (res.initialScreen
                ? ` with entry screen "${res.initialScreen.name}" [${res.initialScreen.id}]`
                : ''),
          };
        }
      )
    );

  feature
    .command('update <featureRef>')
    .description('Update feature metadata or entry screen')
    .option('--name <name>', 'New name')
    .option('--color <hex>', 'New color')
    .option('--description <text>', 'New description')
    .option('--entry-screen <screenRef>', 'Entry screen ID or name')
    .action(
      withCliAction(
        'feature.update',
        async (
          { globalOpts },
          featureRef: string,
          opts: { name?: string; color?: string; description?: string; entryScreen?: string }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const updated = updateFeatureOp(proj, featureRef, {
            name: opts.name,
            color: opts.color,
            description: opts.description,
            entryScreenRef: opts.entryScreen,
          });
          if (!globalOpts.dryRun) await backend.saveProject(proj);
          return { data: updated, text: () => `Updated feature "${updated.name}" [${updated.id}]` };
        }
      )
    );

  feature
    .command('reorder <featureRefs...>')
    .description('Reorder features in the sidebar')
    .action(
      withCliAction('feature.reorder', async ({ globalOpts }, featureRefs: string[]) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const order = reorderFeaturesOp(proj, featureRefs);
        if (!globalOpts.dryRun) await backend.saveProject(proj);
        return { data: { featureOrder: order }, text: () => `Feature order: ${order.join(', ')}` };
      })
    );

  feature
    .command('delete <featureRef>')
    .description('Delete a feature and all its screens/popups')
    .option('--yes', 'Confirm deletion')
    .action(
      withCliAction(
        'feature.delete',
        async ({ globalOpts }, featureRef: string, opts: { yes?: boolean }) => {
          if (!opts.yes) {
            throw preconditionError(
              'Pass --yes to confirm deleting a feature and its screens.',
              'CONFIRMATION_REQUIRED'
            );
          }
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const res = deleteFeatureOp(proj, featureRef);
          if (!globalOpts.dryRun) await backend.saveProject(proj);
          return {
            data: res,
            text: () =>
              `Deleted feature [${res.deletedFeatureId}] (${res.deletedScreenIds.length} screens removed)`,
          };
        }
      )
    );
}
