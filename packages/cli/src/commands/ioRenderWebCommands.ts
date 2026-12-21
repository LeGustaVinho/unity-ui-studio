import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import type { Command } from 'commander';
import {
  ALL_AGENT_TARGETS,
  getAgentPluginStatus,
  installAgentPlugins,
  resolveAgentPluginSourceDir,
  uninstallAgentPlugins,
  type AgentInstallMode,
  type AgentInstallScope,
  type AgentTargetId,
} from '@unity-ui-studio/bridge-server';
import {
  collectUnityPrefabExportImpact,
  filterProjectByFeatures,
  ScreenKind,
  stripCommentsFromProject,
} from '@unity-ui-studio/schema';
import { UNITY_ANCHOR_PRESETS } from '@unity-ui-studio/layout-engine';
import { readJsonInput } from '../core/client.js';
import { preconditionError } from '../core/errors.js';
import { formatTable } from '../core/output.js';
import { resolveFeatureRef } from '../core/refs.js';
import { auditProjectOp } from '../ops/auditOps.js';
import { BatchStep, executeBatchOps } from '../ops/batchExecutor.js';
import { ALL_COMPONENT_TYPES } from '../ops/componentOps.js';
import { ALL_WIDGET_KINDS } from '../ops/nodeOps.js';
import {
  getAiGuideMarkdown,
  getBatchSchemaInfo,
  getComponentSchemaInfo,
  getDslSchemaInfo,
  getEnumsSchemaInfo,
  getInstallableSkillMarkdown,
  getWebContractInfo,
  introspectCliCommands,
} from '../ops/schemaIntrospect.js';
import { mergeUnityCatalogSummaryOp, setUnityLinkOp } from '../ops/unityOps.js';
import {
  renderAllTargets,
  renderFlowTarget,
  renderSingleTarget,
} from '../render/screenRenderer.js';
import {
  exportScreenToWeb,
  generateWebStarterTemplate,
  WebAssetMode,
} from '../web/webExporter.js';
import { CssVisualPolicy, importWebToStudio } from '../web/webImporter.js';
import { connectBackend, loadActiveProject, withCliAction } from './context.js';

export function registerIoRenderWebAndAiCommands(program: Command): void {
  // unity
  const unity = program
    .command('unity')
    .description('Inspect Unity environment, trigger incremental Unity sync, and browse synced catalog');

  unity
    .command('env')
    .description('Inspect local Unity CLI, installed Unity Editors, running Editors, and registered projects')
    .action(
      withCliAction('unity.env', async ({ globalOpts }) => {
        const backend = await connectBackend(globalOpts);
        const env = await backend.getUnityEnvironment();
        return { data: env };
      })
    );

  unity
    .command('sync')
    .description('Trigger unified incremental Unity asset/prefab sync via Bridge Server')
    .option('--unity-project <path>', 'Absolute path to local Unity project')
    .option('--folders <csv>', 'Comma-separated asset folders to scan', 'Assets')
    .option('--force-full', 'Force full resync instead of incremental diff')
    .option('--editor-version <ver>', 'Override Unity Editor version')
    .option('--wait', 'Poll until sync job finishes (or requires user action)')
    .option('--merge', 'After --wait completes, merge the synced Unity catalog into the active project')
    .action(
      withCliAction(
        'unity.sync',
        async (
          { globalOpts },
          opts: {
            unityProject?: string;
            folders: string;
            forceFull?: boolean;
            editorVersion?: string;
            wait?: boolean;
            merge?: boolean;
          }
        ) => {
          const backend = await connectBackend(globalOpts);
          const scanFolders = opts.folders
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
          let job = await backend.startUnitySync({
            projectPath: opts.unityProject,
            scanFolders,
            forceFull: Boolean(opts.forceFull),
            editorVersionOverride: opts.editorVersion,
          });
          if (opts.wait || opts.merge) {
            while (job.status === 'running') {
              await new Promise((r) => setTimeout(r, 800));
              job = await backend.getUnitySyncJob(job.jobId);
            }
          }
          let merged = null;
          if (opts.merge && job.status === 'completed') {
            const summaryRes = await backend.getUnityCatalogSummary();
            if (summaryRes.catalog) {
              const proj = await loadActiveProject(backend, globalOpts);
              merged = mergeUnityCatalogSummaryOp(proj, summaryRes.catalog);
              if (!globalOpts.dryRun) await backend.saveProject(proj);
            }
          }
          return {
            data: { job, ...(merged ? { merged } : {}) },
            text: () =>
              `Unity sync job [${job.jobId}]: status=${job.status} (${job.progress}%) — ${job.stageLabel}` +
              (merged
                ? `\nMerged into project: ${merged.spritesUpserted} sprites, ${merged.fontsUpserted} fonts, ${merged.atlasesUpserted} atlases`
                : ''),
          };
        }
      )
    );

  const syncJob = unity
    .command('job')
    .description('Inspect, cancel, resolve missing Unity Editor version, or resume a Unity sync job');

  syncJob
    .command('status [jobId]')
    .description('Get active Unity sync job or a specific job by ID')
    .action(
      withCliAction('unity.job.status', async ({ globalOpts }, jobId?: string) => {
        const backend = await connectBackend(globalOpts);
        const job = jobId
          ? await backend.getUnitySyncJob(jobId)
          : await backend.getActiveUnitySyncJob();
        return {
          data: { job },
          text: () =>
            job
              ? `Job [${job.jobId}]: ${job.status} (${job.progress}%) — ${job.stageLabel}`
              : 'No active Unity sync job.',
        };
      })
    );

  syncJob
    .command('cancel <jobId>')
    .description('Cancel a running or paused Unity sync job')
    .action(
      withCliAction('unity.job.cancel', async ({ globalOpts }, jobId: string) => {
        const backend = await connectBackend(globalOpts);
        const ok = await backend.cancelUnitySyncJob(jobId);
        return { data: { jobId, cancelled: ok } };
      })
    );

  syncJob
    .command('resolve-editor <jobId>')
    .description('Resolve a paused missing-editor-version sync job')
    .option('--use-installed <version>', 'Use an already-installed Unity Editor version')
    .option('--editor-path <path>', 'Use a manually specified Unity Editor executable or install folder')
    .option('--install', 'Download and install the required Unity Editor version')
    .action(
      withCliAction(
        'unity.job.resolveEditor',
        async (
          { globalOpts },
          jobId: string,
          opts: { useInstalled?: string; editorPath?: string; install?: boolean }
        ) => {
          const backend = await connectBackend(globalOpts);
          if (!opts.install && !opts.useInstalled && !opts.editorPath) {
            throw preconditionError(
              'Specify --use-installed <version>, --editor-path <path>, or --install.',
              'INVALID_EDITOR_CHOICE'
            );
          }
          const choice = opts.install
            ? ({ action: 'install' } as const)
            : opts.editorPath
              ? ({ action: 'use-manual-path', editorPath: opts.editorPath } as const)
              : ({ action: 'use-installed', editorVersion: opts.useInstalled! } as const);
          const job = await backend.resolveUnitySyncEditor(jobId, choice);
          return { data: job };
        }
      )
    );

  syncJob
    .command('resume <jobId>')
    .description('Resume a paused Unity sync job (after login, license activation, or compile fix)')
    .action(
      withCliAction('unity.job.resume', async ({ globalOpts }, jobId: string) => {
        const backend = await connectBackend(globalOpts);
        const job = await backend.resumeUnitySyncJob(jobId);
        return { data: job };
      })
    );

  const unityLink = unity
    .command('link')
    .description('Get or configure the active project Unity link (projectPath and scanFolders)');

  unityLink
    .command('get')
    .action(
      withCliAction('unity.link.get', async ({ globalOpts }) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        return { data: proj.unityLink ?? null };
      })
    );

  unityLink
    .command('set')
    .option('--unity-project <path>', 'Absolute path to local Unity project')
    .option('--folders <csv>', 'Comma-separated scan folders (e.g. Assets,Assets/UI)')
    .option('--editor-version <ver>', 'Preferred Unity Editor version')
    .action(
      withCliAction(
        'unity.link.set',
        async (
          { globalOpts },
          opts: { unityProject?: string; folders?: string; editorVersion?: string }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const link = setUnityLinkOp(proj, {
            projectPath: opts.unityProject,
            scanFolders: opts.folders
              ? opts.folders.split(',').map((s) => s.trim()).filter(Boolean)
              : undefined,
            preferredEditorVersion: opts.editorVersion,
          });
          if (!globalOpts.dryRun) await backend.saveProject(proj);
          return { data: link };
        }
      )
    );

  unity
    .command('auth-login')
    .description('Trigger Unity CLI authentication flow via Bridge Server')
    .action(
      withCliAction('unity.authLogin', async ({ globalOpts }) => {
        const backend = await connectBackend(globalOpts);
        const res = await backend.triggerUnityAuthLogin();
        return { data: res };
      })
    );

  unity
    .command('license-activate')
    .description('Trigger Unity license activation via Bridge Server')
    .option('--mode <entitlement|personal>', 'License activation mode', 'entitlement')
    .action(
      withCliAction(
        'unity.licenseActivate',
        async ({ globalOpts }, opts: { mode: 'entitlement' | 'personal' }) => {
          const backend = await connectBackend(globalOpts);
          const res = await backend.activateUnityLicense(opts.mode);
          return { data: res };
        }
      )
    );

  const catalog = unity.command('catalog').description('Browse and merge synced Unity catalog');

  catalog
    .command('merge')
    .description('Merge the Bridge Server synced Unity catalog into the active project (preserves local assets)')
    .action(
      withCliAction('unity.catalog.merge', async ({ globalOpts }) => {
        const backend = await connectBackend(globalOpts);
        const res = await backend.getUnityCatalogSummary();
        if (!res.catalog) {
          throw preconditionError(
            'No synced Unity catalog is loaded on the Bridge Server. Run `uistudio unity sync --wait` first.',
            'NO_UNITY_CATALOG'
          );
        }
        const proj = await loadActiveProject(backend, globalOpts);
        const merged = mergeUnityCatalogSummaryOp(proj, res.catalog);
        if (!globalOpts.dryRun) await backend.saveProject(proj);
        return {
          data: merged,
          text: () =>
            `Merged Unity catalog (${merged.projectPath}): ${merged.spritesUpserted} sprites, ${merged.fontsUpserted} fonts, ${merged.atlasesUpserted} atlases (pruned ${merged.spritesPruned}s/${merged.fontsPruned}f/${merged.prefabsPruned}p)`,
        };
      })
    );

  catalog
    .command('list')
    .option('--kind <all|sprites|fonts|atlases|prefabs>', 'Filter asset kind', 'all')
    .action(
      withCliAction('unity.catalog.list', async ({ globalOpts }, opts: { kind: string }) => {
        const backend = await connectBackend(globalOpts);
        const res = await backend.getUnityCatalogSummary();
        if (!res.catalog) {
          return { data: null, text: () => 'No synced Unity catalog available yet.' };
        }
        const c = res.catalog;
        if (opts.kind === 'sprites') return { data: c.sprites };
        if (opts.kind === 'fonts') return { data: c.fonts };
        if (opts.kind === 'atlases') return { data: c.spriteAtlases };
        if (opts.kind === 'prefabs') return { data: c.prefabs };
        return {
          data: {
            projectPath: c.projectPath,
            syncedAt: c.syncedAt,
            counts: {
              sprites: c.sprites.length,
              fonts: c.fonts.length,
              atlases: c.spriteAtlases.length,
              prefabs: c.prefabs.length,
            },
            prefabs: c.prefabs,
          },
          text: () =>
            `Unity Catalog (${c.projectPath}): ${c.sprites.length} sprites, ${c.fonts.length} fonts, ${c.spriteAtlases.length} atlases, ${c.prefabs.length} prefabs`,
        };
      })
    );

  catalog
    .command('prefab <id>')
    .option('--mode <full|preview>', 'Prefab detail level', 'full')
    .action(
      withCliAction(
        'unity.catalog.prefab',
        async ({ globalOpts }, id: string, opts: { mode: 'full' | 'preview' }) => {
          const backend = await connectBackend(globalOpts);
          const prefab = await backend.getUnityCatalogPrefab(id, opts.mode);
          return { data: prefab };
        }
      )
    );

  // export
  const exp = program
    .command('export')
    .description('Export Unity manifests (.uistudio.json), portable bundles (.uistudio.zip), or directly into a Unity project');

  const resolveScopedProject = (
    proj: Awaited<ReturnType<typeof loadActiveProject>>,
    featuresCsv?: string
  ) => {
    if (!featuresCsv) return proj;
    const refs = featuresCsv.split(',').map((s) => s.trim()).filter(Boolean);
    const ids = refs.map((r) => resolveFeatureRef(proj, r).id);
    return filterProjectByFeatures(proj, ids);
  };

  exp
    .command('impact')
    .description('Pre-flight check for Direct Prefab overwrites and Prefab Variants in export scope')
    .option('--features <csv>', 'Optional comma-separated feature names/IDs')
    .action(
      withCliAction('export.impact', async ({ globalOpts }, opts: { features?: string }) => {
        const backend = await connectBackend(globalOpts);
        const proj = resolveScopedProject(
          await loadActiveProject(backend, globalOpts),
          opts.features
        );
        const impact = collectUnityPrefabExportImpact(proj);
        return {
          data: impact,
          text: () => {
            const alt = impact.alternativeSummary;
            const totalAlts = alt.stateCount + alt.visualVariantCount + alt.standaloneCount;
            const altPart =
              totalAlts > 0
                ? ` | Alternatives: ${alt.stateCount} UI State(s) (shared prefab), ${alt.visualVariantCount} Visual Variant(s), ${alt.standaloneCount} Standalone`
                : '';
            return `Export Impact: ${impact.directScreens.length} Direct overwrite(s), ${impact.variantScreens.length} Variant(s), ${impact.duplicateDirectGuids.length} duplicate Direct GUID conflict(s)${altPart}`;
          },
        };
      })
    );

  exp
    .command('json')
    .description('Export clean Unity manifest (.uistudio.json) with comments stripped')
    .requiredOption('--out <file>', 'Destination manifest path')
    .option('--features <csv>', 'Optional comma-separated feature names/IDs')
    .option('--confirm-direct-overwrite', 'Required if export contains Direct Prefab overwrites')
    .action(
      withCliAction(
        'export.json',
        async (
          { globalOpts },
          opts: { out: string; features?: string; confirmDirectOverwrite?: boolean }
        ) => {
          const backend = await connectBackend(globalOpts);
          const scoped = resolveScopedProject(
            await loadActiveProject(backend, globalOpts),
            opts.features
          );
          const impact = collectUnityPrefabExportImpact(scoped);
          if (impact.directScreens.length > 0 && !opts.confirmDirectOverwrite) {
            throw preconditionError(
              `Export includes ${impact.directScreens.length} Direct Prefab overwrite(s). Pass --confirm-direct-overwrite to proceed.`,
              'DIRECT_OVERWRITE_CONFIRMATION_REQUIRED',
              undefined,
              impact
            );
          }
          const clean = stripCommentsFromProject(scoped);
          const absOut = path.resolve(opts.out);
          if (!globalOpts.dryRun) {
            await fs.mkdir(path.dirname(absOut), { recursive: true });
            await fs.writeFile(absOut, JSON.stringify(clean, null, 2) + '\n', 'utf8');
          }
          return {
            data: { outPath: absOut, screenCount: Object.keys(clean.screens).length },
            text: () => `Exported manifest JSON to ${absOut}`,
          };
        }
      )
    );

  exp
    .command('zip')
    .description('Export portable .uistudio.zip bundle (manifest + local sprites & fonts)')
    .requiredOption('--out <file>', 'Destination .uistudio.zip path')
    .option('--features <csv>', 'Optional comma-separated feature names/IDs')
    .option('--confirm-direct-overwrite', 'Required if export contains Direct Prefab overwrites')
    .action(
      withCliAction(
        'export.zip',
        async (
          { globalOpts },
          opts: { out: string; features?: string; confirmDirectOverwrite?: boolean }
        ) => {
          const backend = await connectBackend(globalOpts);
          const scoped = resolveScopedProject(
            await loadActiveProject(backend, globalOpts),
            opts.features
          );
          const impact = collectUnityPrefabExportImpact(scoped);
          if (impact.directScreens.length > 0 && !opts.confirmDirectOverwrite) {
            throw preconditionError(
              `Export includes ${impact.directScreens.length} Direct Prefab overwrite(s). Pass --confirm-direct-overwrite to proceed.`,
              'DIRECT_OVERWRITE_CONFIRMATION_REQUIRED',
              undefined,
              impact
            );
          }
          const { zipBuffer, warnings, bundledFiles } =
            await backend.exportZipBuffer(scoped);
          const absOut = path.resolve(opts.out);
          if (!globalOpts.dryRun) {
            await fs.mkdir(path.dirname(absOut), { recursive: true });
            await fs.writeFile(absOut, zipBuffer);
          }
          return {
            data: { outPath: absOut, bytes: zipBuffer.length, bundledFiles },
            warnings,
            text: () =>
              `Exported portable bundle to ${absOut} (${(zipBuffer.length / 1024).toFixed(1)} KB, ${bundledFiles.length} local asset(s))`,
          };
        }
      )
    );

  exp
    .command('unity')
    .description('Send manifest and local assets directly into a local Unity project')
    .requiredOption('--unity-project <path>', 'Absolute path to Unity project containing Assets/')
    .option('--subfolder <path>', 'Target subfolder under Unity project', 'Assets/UIStudioExports')
    .option('--features <csv>', 'Optional comma-separated feature names/IDs')
    .option('--confirm-direct-overwrite', 'Required if export contains Direct Prefab overwrites')
    .action(
      withCliAction(
        'export.unity',
        async (
          { globalOpts },
          opts: {
            unityProject: string;
            subfolder?: string;
            features?: string;
            confirmDirectOverwrite?: boolean;
          }
        ) => {
          const backend = await connectBackend(globalOpts);
          const scoped = resolveScopedProject(
            await loadActiveProject(backend, globalOpts),
            opts.features
          );
          const impact = collectUnityPrefabExportImpact(scoped);
          if (impact.directScreens.length > 0 && !opts.confirmDirectOverwrite) {
            throw preconditionError(
              `Export includes ${impact.directScreens.length} Direct Prefab overwrite(s). Pass --confirm-direct-overwrite to proceed.`,
              'DIRECT_OVERWRITE_CONFIRMATION_REQUIRED',
              undefined,
              impact
            );
          }
          if (globalOpts.dryRun) {
            return { data: { dryRun: true, unityProject: opts.unityProject, impact } };
          }
          const res = await backend.exportDirectToUnity(
            scoped,
            opts.unityProject,
            opts.subfolder
          );
          return {
            data: res,
            warnings: res.warnings,
            text: () => `Exported directly to Unity: ${res.manifestPath}`,
          };
        }
      )
    );

  // render (image export)
  const render = program
    .command('render')
    .description('Export pixel-perfect PNG/JPEG/WebP images of screens, popups, alternatives, and templates');

  render
    .command('screen <screenRef>')
    .description('Render a single screen or popup to an image file')
    .requiredOption('--out <file>', 'Output image path (.png, .jpg, .webp)')
    .option('--alt <altRef>', 'Alternative/state ID or name')
    .option('--device <presetOrWxH>', 'Device preset or WxH e.g. iphone-se, 1920x1080')
    .option('--format <png|jpeg|webp>', 'Override image format')
    .option('--quality <1..100>', 'JPEG/WebP quality')
    .option('--scale <num>', 'Device pixel ratio (e.g. 1 or 2)', '1')
    .option('--transparent', 'Transparent background (PNG/WebP)')
    .option('--bg <cssColor>', 'Custom background color')
    .option('--no-backdrop', 'Hide popup backdrop screen & dimming overlay')
    .option('--crop', 'Tightly crop image to visible content bounds')
    .option('--padding <px>', 'Padding in pixels when using --crop', '0')
    .option('--comments', 'Include open comment pins overlay')
    .option('--annotate', 'Overlay numbered node bounding boxes & labels for AI inspection')
    .option('--layout-out <file.json>', 'Write computed node bounding boxes JSON alongside image')
    .option('--browser-path <exe>', 'Explicit Chrome/Edge/Chromium executable path')
    .action(
      withCliAction(
        'render.screen',
        async (
          { globalOpts },
          screenRef: string,
          opts: {
            out: string;
            alt?: string;
            device?: string;
            format?: 'png' | 'jpeg' | 'webp';
            quality?: string;
            scale: string;
            transparent?: boolean;
            bg?: string;
            backdrop: boolean;
            crop?: boolean;
            padding?: string;
            comments?: boolean;
            annotate?: boolean;
            layoutOut?: string;
            browserPath?: string;
          }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const res = await renderSingleTarget({
            project: proj,
            backend,
            screenRef,
            alternativeRef: opts.alt,
            deviceRef: opts.device,
            outPath: opts.out,
            format: opts.format,
            quality: opts.quality ? Number(opts.quality) : undefined,
            scale: Number(opts.scale) || 1,
            transparent: opts.transparent,
            bg: opts.bg,
            backdrop: opts.backdrop,
            crop: opts.crop,
            padding: opts.padding !== undefined ? Number(opts.padding) : undefined,
            comments: opts.comments,
            annotate: opts.annotate,
            layoutOutPath: opts.layoutOut,
            browserPath: opts.browserPath,
          });
          return {
            data: res,
            text: () =>
              `Rendered "${screenRef}" -> ${res.outPath} (${res.width}×${res.height}, ${(res.bytes / 1024).toFixed(1)} KB)` +
              (res.layoutOutPath ? `\nLayout map -> ${res.layoutOutPath}` : ''),
          };
        }
      )
    );

  render
    .command('node <screenOrTemplateRef> <nodeRefs...>')
    .description('Render a UI element hierarchy or group of elements with transparency and tight cropping')
    .requiredOption('--out <file>', 'Output image path (.png, .jpg, .webp)')
    .option('--alt <altRef>', 'Alternative/state ID or name')
    .option('--template', 'Treat the first argument as a reusable Template instead of a Screen')
    .option('--device <presetOrWxH>', 'Device preset or WxH for layout resolution')
    .option('--format <png|jpeg|webp>', 'Override image format')
    .option('--quality <1..100>', 'JPEG/WebP quality')
    .option('--scale <num>', 'Device pixel ratio (e.g. 1 or 2)', '1')
    .option('--bg <cssColor>', 'Custom background color (defaults to transparent)')
    .option('--no-crop', 'Keep full canvas frame position instead of cropping to element bounds')
    .option('--padding <px>', 'Padding in pixels around cropped bounds', '0')
    .option('--annotate', 'Overlay numbered node bounding boxes')
    .option('--layout-out <file.json>', 'Write layout JSON')
    .option('--browser-path <exe>', 'Explicit browser path')
    .action(
      withCliAction(
        'render.node',
        async (
          { globalOpts },
          targetRef: string,
          nodeRefs: string[],
          opts: {
            out: string;
            alt?: string;
            template?: boolean;
            device?: string;
            format?: 'png' | 'jpeg' | 'webp';
            quality?: string;
            scale: string;
            bg?: string;
            crop: boolean;
            padding?: string;
            annotate?: boolean;
            layoutOut?: string;
            browserPath?: string;
          }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const res = await renderSingleTarget({
            project: proj,
            backend,
            ...(opts.template
              ? { templateRef: targetRef }
              : { screenRef: targetRef, alternativeRef: opts.alt }),
            nodeRefs,
            deviceRef: opts.device,
            outPath: opts.out,
            format: opts.format,
            quality: opts.quality ? Number(opts.quality) : undefined,
            scale: Number(opts.scale) || 1,
            transparent: !opts.bg,
            bg: opts.bg,
            backdrop: false,
            crop: opts.crop,
            padding: opts.padding !== undefined ? Number(opts.padding) : 0,
            annotate: opts.annotate,
            layoutOutPath: opts.layoutOut,
            browserPath: opts.browserPath,
          });
          return {
            data: res,
            text: () =>
              `Rendered node group [${nodeRefs.join(', ')}] from "${targetRef}" -> ${res.outPath} (${res.width}×${res.height}, ${(res.bytes / 1024).toFixed(1)} KB)`,
          };
        }
      )
    );

  render
    .command('template <templateRef>')
    .description('Render a reusable template in isolation to an image file')
    .requiredOption('--out <file>', 'Output image path')
    .option('--device <presetOrWxH>', 'Canvas size WxH or preset')
    .option('--format <png|jpeg|webp>', 'Image format')
    .option('--quality <1..100>', 'JPEG/WebP quality')
    .option('--scale <num>', 'DPR scale', '1')
    .option('--bg <cssColor>', 'Background color (defaults to transparent)')
    .option('--crop', 'Tightly crop image to template content bounds')
    .option('--padding <px>', 'Padding in pixels when using --crop', '0')
    .option('--annotate', 'Overlay numbered bounding boxes')
    .option('--layout-out <file.json>', 'Write layout JSON')
    .option('--browser-path <exe>', 'Explicit browser path')
    .action(
      withCliAction(
        'render.template',
        async (
          { globalOpts },
          templateRef: string,
          opts: {
            out: string;
            device?: string;
            format?: 'png' | 'jpeg' | 'webp';
            quality?: string;
            scale: string;
            bg?: string;
            crop?: boolean;
            padding?: string;
            annotate?: boolean;
            layoutOut?: string;
            browserPath?: string;
          }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const res = await renderSingleTarget({
            project: proj,
            backend,
            templateRef,
            deviceRef: opts.device,
            outPath: opts.out,
            format: opts.format,
            quality: opts.quality ? Number(opts.quality) : undefined,
            scale: Number(opts.scale) || 1,
            transparent: !opts.bg,
            bg: opts.bg,
            crop: opts.crop,
            padding: opts.padding !== undefined ? Number(opts.padding) : undefined,
            annotate: opts.annotate,
            layoutOutPath: opts.layoutOut,
            browserPath: opts.browserPath,
          });
          return {
            data: res,
            text: () => `Rendered template "${templateRef}" -> ${res.outPath} (${res.width}×${res.height})`,
          };
        }
      )
    );

  render
    .command('flow')
    .description('Render the Flow map (full project, feature, or subset of screens) to an image file')
    .requiredOption('--out <file>', 'Output image path (.png, .jpg, .webp)')
    .option('--feature <featureRef>', 'Limit Flow to a specific Feature')
    .option('--screens <csv>', 'Comma-separated screen names/IDs to include')
    .option('--mode <view|edit>', 'Flow presentation mode (view = artboards, edit = wiring cards)', 'view')
    .option('--format <png|jpeg|webp>', 'Override image format')
    .option('--quality <1..100>', 'JPEG/WebP quality')
    .option('--scale <num>', 'DPR scale (e.g. 1 or 2)', '1')
    .option('--transparent', 'Transparent background (default when --bg is omitted)')
    .option('--bg <cssColor>', 'Solid background color (disables transparency)')
    .option('--grid', 'Show dot grid when using a solid background')
    .option('--padding <px>', 'Margin around the Flow graph in pixels', '48')
    .option('--layout-out <file.json>', 'Write Flow card coordinates JSON alongside image')
    .option('--browser-path <exe>', 'Explicit browser path')
    .action(
      withCliAction(
        'render.flow',
        async (
          { globalOpts },
          opts: {
            out: string;
            feature?: string;
            screens?: string;
            mode: 'view' | 'edit';
            format?: 'png' | 'jpeg' | 'webp';
            quality?: string;
            scale: string;
            transparent?: boolean;
            bg?: string;
            grid?: boolean;
            padding: string;
            layoutOut?: string;
            browserPath?: string;
          }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const screenRefs = opts.screens
            ? opts.screens
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)
            : undefined;
          const res = await renderFlowTarget({
            project: proj,
            backend,
            featureRef: opts.feature,
            screenRefs,
            flowViewMode: opts.mode === 'edit' ? 'edit' : 'view',
            showGrid: Boolean(opts.grid),
            outPath: opts.out,
            format: opts.format,
            quality: opts.quality ? Number(opts.quality) : undefined,
            scale: Number(opts.scale) || 1,
            transparent: opts.bg ? false : opts.transparent ?? true,
            bg: opts.bg,
            padding: Number.isFinite(Number(opts.padding))
              ? Math.max(0, Number(opts.padding))
              : 48,
            layoutOutPath: opts.layoutOut,
            browserPath: opts.browserPath,
          });
          return {
            data: res,
            text: () =>
              `Rendered Flow -> ${res.outPath} (${res.width}×${res.height}, ${(res.bytes / 1024).toFixed(1)} KB)` +
              (res.layoutOutPath ? `\nLayout map -> ${res.layoutOutPath}` : ''),
          };
        }
      )
    );

  render
    .command('all')
    .description('Batch-render all screens, popups, and optionally alternatives, templates & flows in one browser session')
    .requiredOption('--out-dir <dir>', 'Output directory')
    .option('--features <csv>', 'Optional comma-separated features filter')
    .option('--include-alternatives', 'Also render every alternative/state')
    .option('--include-templates', 'Also render every reusable template')
    .option('--include-flow', 'Also render the Flow map(s)')
    .option('--device <presetOrWxH>', 'Device preset or WxH')
    .option('--format <png|jpeg|webp>', 'Image format', 'png')
    .option('--scale <num>', 'DPR scale', '1')
    .option('--transparent', 'Transparent background')
    .option('--no-backdrop', 'Disable popup backdrop preview')
    .option('--annotate', 'Include AI annotation boxes')
    .option('--layout-out', 'Also emit .layout.json next to each image')
    .option('--browser-path <exe>', 'Explicit browser path')
    .action(
      withCliAction(
        'render.all',
        async (
          { globalOpts },
          opts: {
            outDir: string;
            features?: string;
            includeAlternatives?: boolean;
            includeTemplates?: boolean;
            includeFlow?: boolean;
            device?: string;
            format?: 'png' | 'jpeg' | 'webp';
            scale: string;
            transparent?: boolean;
            backdrop: boolean;
            annotate?: boolean;
            layoutOut?: boolean;
            browserPath?: string;
          }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const results = await renderAllTargets({
            project: proj,
            backend,
            outDir: opts.outDir,
            featureRefs: opts.features
              ? opts.features.split(',').map((s) => s.trim()).filter(Boolean)
              : undefined,
            includeAlternatives: opts.includeAlternatives,
            includeTemplates: opts.includeTemplates,
            includeFlow: opts.includeFlow,
            deviceRef: opts.device,
            format: opts.format,
            scale: Number(opts.scale) || 1,
            transparent: opts.transparent,
            backdrop: opts.backdrop,
            annotate: opts.annotate,
            layoutOut: opts.layoutOut,
            browserPath: opts.browserPath,
          });
          return {
            data: { count: results.length, files: results },
            text: () =>
              `Rendered ${results.length} image(s) into ${path.resolve(opts.outDir)}:\n` +
              results.map((r) => `  - ${r.outPath} (${r.width}×${r.height})`).join('\n'),
          };
        }
      )
    );

  // web (Studio <-> Web HTML/CSS bridge)
  const web = program
    .command('web')
    .description('Export/Import Screens & Popups as editable HTML/CSS (Studio <-> Web bridge)');

  web
    .command('export <screenRef>')
    .description('Export a screen or popup to clean, AI-editable HTML/CSS + round-trip uistudio.meta.json')
    .option('--out-dir <dir>', 'Output folder (index.html + styles.css + uistudio.meta.json + assets/)')
    .option('--single-file <file.html>', 'Export as a single self-contained HTML file')
    .option('--alt <altRef>', 'Alternative/state')
    .option('--device <presetOrWxH>', 'Device preset or WxH')
    .option('--assets <copy|embed|bridge>', 'Asset bundling strategy')
    .option('--no-backdrop', 'Omit popup backdrop preview div')
    .action(
      withCliAction(
        'web.export',
        async (
          { globalOpts },
          screenRef: string,
          opts: {
            outDir?: string;
            singleFile?: string;
            alt?: string;
            device?: string;
            assets?: WebAssetMode;
            backdrop: boolean;
          }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const res = await exportScreenToWeb({
            project: proj,
            backend,
            screenRef,
            alternativeRef: opts.alt,
            deviceRef: opts.device,
            outDir: opts.outDir,
            singleFile: opts.singleFile,
            assetMode: opts.assets,
            includeBackdrop: opts.backdrop,
          });
          return {
            data: res,
            text: () =>
              `Exported "${screenRef}" to Web (${res.nodeCount} nodes, ${res.canvasWidth}×${res.canvasHeight}):\n  HTML: ${res.htmlPath}` +
              (res.cssPath ? `\n  CSS:  ${res.cssPath}` : '') +
              (res.metaPath ? `\n  Meta: ${res.metaPath}` : ''),
          };
        }
      )
    );

  web
    .command('import <htmlFile>')
    .description('Import an HTML/CSS page into a Unity UI Studio Screen/Popup via computed DOM extraction')
    .option('--screen <screenRef>', 'Target existing screen/popup (use with --merge or --as-alternative)')
    .option('--merge', 'Reconcile by data-uistudio-id preserving Unity scripts, GUIDs, transitions & comments')
    .option('--feature <featureRef>', 'Target feature for a new screen/popup')
    .option('--name <name>', 'Name for a new screen/popup')
    .option('--kind <screen|popup>', 'screen or popup')
    .option('--as-alternative <altName>', 'Import as a new Alternative/State on --screen')
    .option('--alt-kind <state|visual|standalone>', 'Kind for --as-alternative (state, visual, or standalone)')
    .option('--device <presetOrWxH>', 'Viewport size for layout computation')
    .option('--css-visuals <rasterize|strict|approximate>', 'Policy for CSS border-radius/gradients/shadows/svg', 'rasterize')
    .option('--no-infer-anchors', 'Disable dual-viewport responsive anchor inference')
    .option('--allow-external', 'Allow external network requests (CDNs) during headless load')
    .option('--allow-scripts', 'Allow executing <script> tags in HTML (disabled by default for safety)')
    .option('--browser-path <exe>', 'Explicit browser executable path')
    .action(
      withCliAction(
        'web.import',
        async (
          { globalOpts },
          htmlFile: string,
          opts: {
            screen?: string;
            merge?: boolean;
            feature?: string;
            name?: string;
            kind?: ScreenKind;
            asAlternative?: string;
            altKind?: 'state' | 'visual' | 'standalone';
            device?: string;
            cssVisuals: CssVisualPolicy;
            inferAnchors: boolean;
            allowExternal?: boolean;
            allowScripts?: boolean;
            browserPath?: string;
          }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const res = await importWebToStudio({
            project: proj,
            backend,
            htmlPath: htmlFile,
            screenRef: opts.screen,
            merge: opts.merge,
            featureRef: opts.feature,
            name: opts.name,
            kind: opts.kind,
            asAlternative: opts.asAlternative,
            alternativeKind: opts.altKind,
            deviceRef: opts.device,
            cssVisuals: opts.cssVisuals,
            inferAnchors: opts.inferAnchors,
            allowExternal: opts.allowExternal,
            allowScripts: opts.allowScripts,
            dryRun: globalOpts.dryRun,
            browserPath: opts.browserPath,
          });
          if (!globalOpts.dryRun) {
            await backend.saveProject(proj);
          }
          return {
            data: {
              screenId: res.screen.id,
              name: res.screen.name,
              kind: res.screen.kind,
              ...(res.alternativeId ? { alternativeId: res.alternativeId } : {}),
              createdNodeCount: res.createdNodeCount,
              mergedPreservedNodes: res.mergedPreservedNodes,
              rasterizedSprites: res.rasterizedSprites,
              diff: res.diff,
              compatibilityReport: res.compatibilityReport,
            },
            warnings: res.compatibilityReport.issues
              .filter((i) => i.severity !== 'info')
              .map((i) => `[${i.category}] ${i.nodeName}: ${i.message}`),
            text: () =>
              [
                `Imported Web HTML -> ${res.screen.kind} "${res.screen.name}" [${res.screen.id}] (${res.createdNodeCount} nodes)`,
                `Compatibility: ${res.compatibilityReport.exactNodes} exact, ${res.compatibilityReport.autoSplitNodes} auto-split Graphic+Text, ${res.compatibilityReport.rasterizedNodes} rasterized, ${res.compatibilityReport.approximatedNodes} approximated`,
                ...(res.rasterizedSprites.generated > 0
                  ? [
                      `Rasterized Sprites: ${res.rasterizedSprites.generated} generated (${res.rasterizedSprites.deduplicated} deduplicated, ${(res.rasterizedSprites.totalBytes / 1024).toFixed(1)} KB)`,
                    ]
                  : []),
                ...(res.diff
                  ? [
                      `Merge Diff: +${res.diff.added} added, ~${res.diff.updated} updated, -${res.diff.removed} removed (${res.mergedPreservedNodes} Unity metadata nodes preserved)`,
                    ]
                  : []),
              ].join('\n'),
          };
        }
      )
    );

  web
    .command('check <htmlFile>')
    .description('Analyze HTML/CSS compatibility with Unity uGUI without modifying the project')
    .option('--css-visuals <rasterize|strict|approximate>', 'Policy to evaluate', 'approximate')
    .option('--device <presetOrWxH>', 'Viewport size')
    .option('--browser-path <exe>', 'Explicit browser path')
    .action(
      withCliAction(
        'web.check',
        async (
          { globalOpts },
          htmlFile: string,
          opts: { cssVisuals: CssVisualPolicy; device?: string; browserPath?: string }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const res = await importWebToStudio({
            project: proj,
            backend,
            htmlPath: htmlFile,
            cssVisuals: opts.cssVisuals,
            deviceRef: opts.device,
            dryRun: true,
            browserPath: opts.browserPath,
          });
          return {
            data: {
              nodeCount: res.createdNodeCount,
              compatibilityReport: res.compatibilityReport,
            },
            text: () =>
              [
                `Web Compatibility Check (${res.createdNodeCount} nodes): ${res.compatibilityReport.exactNodes} exact, ${res.compatibilityReport.autoSplitNodes} auto-split, ${res.compatibilityReport.rasterizedNodes} rasterized, ${res.compatibilityReport.approximatedNodes} approximated`,
                ...res.compatibilityReport.issues.map(
                  (i) => `  [${i.severity}] (${i.category}) ${i.nodeName}: ${i.message}`
                ),
              ].join('\n'),
          };
        }
      )
    );

  web
    .command('template')
    .description('Generate a uGUI-safe HTML/CSS starter template tailored to the active project')
    .option('--kind <screen|popup>', 'screen or popup', 'screen')
    .option('--name <name>', 'Screen or popup name')
    .option('--out <file.html>', 'Write to file (omit for stdout)')
    .action(
      withCliAction(
        'web.template',
        async (
          { globalOpts },
          opts: { kind: 'screen' | 'popup'; name?: string; out?: string }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const html = generateWebStarterTemplate(proj, {
            kind: opts.kind,
            name: opts.name,
          });
          if (opts.out) {
            const abs = path.resolve(opts.out);
            await fs.mkdir(path.dirname(abs), { recursive: true });
            await fs.writeFile(abs, html, 'utf8');
            return { data: { outPath: abs }, text: () => `Wrote starter template to ${abs}` };
          }
          return { data: { html }, text: () => html };
        }
      )
    );

  // batch
  program
    .command('batch')
    .description('Execute multiple operations atomically (rolls back completely on any error)')
    .option('-f, --file <path>', 'JSON file containing BatchStep[] or { operations: BatchStep[] }')
    .option('--spec <json>', 'Inline JSON array')
    .option('--stdin', 'Read JSON from stdin')
    .action(
      withCliAction(
        'batch',
        async ({ globalOpts }, opts: { file?: string; spec?: string; stdin?: boolean }) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const raw = await readJsonInput({
            file: opts.file,
            json: opts.spec,
            stdin: opts.stdin,
          });
          const steps: BatchStep[] = Array.isArray(raw)
            ? (raw as BatchStep[])
            : ((raw as { operations?: BatchStep[] })?.operations ?? []);
          const exec = executeBatchOps(proj, steps);
          if (!globalOpts.dryRun) {
            await backend.saveProject(exec.project);
          }
          return {
            data: { stepCount: exec.stepCount, results: exec.results },
            text: () =>
              `${globalOpts.dryRun ? '[dry-run] Validated' : 'Executed'} ${exec.stepCount} batch operation(s) atomically.`,
          };
        }
      )
    );

  // audit
  program
    .command('audit [screenRef]')
    .description('Run headless multi-device uGUI layout, reference, overlap, and Unity safety audit')
    .option('--all', 'Audit every screen/popup in the project')
    .option('--devices <csv>', 'Comma-separated device presets or WxH (e.g. mobile-tall,iphone-se,hd-landscape)')
    .option('--alt <altRef>', 'Audit a specific alternative/state on the target screen')
    .option('--include-alternatives', 'Also audit every alternative/state of audited screens')
    .action(
      withCliAction(
        'audit',
        async (
          { globalOpts },
          screenRef: string | undefined,
          opts: {
            all?: boolean;
            devices?: string;
            alt?: string;
            includeAlternatives?: boolean;
          }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const report = auditProjectOp(proj, {
            screenRefs: screenRef && !opts.all ? [screenRef] : undefined,
            deviceRefs: opts.devices
              ? opts.devices.split(',').map((s) => s.trim()).filter(Boolean)
              : undefined,
            alternativeRef: opts.alt,
            includeAlternatives: opts.includeAlternatives,
          });
          return {
            data: report,
            text: () => {
              const header = `Audit ${report.ok ? 'PASSED' : 'FAILED'}: ${report.errorCount} error(s), ${report.warningCount} warning(s), ${report.infoCount} info across ${report.screensAudited} screen(s) × [${report.devicesAudited.join(', ')}]`;
              if (report.issues.length === 0) return header;
              return [
                header,
                ...report.issues.map(
                  (i) =>
                    `  [${i.severity}] ${i.code}${i.screenName ? ` (${i.screenName}${i.deviceId ? `@${i.deviceId}` : ''})` : ''}: ${i.message}`
                ),
              ].join('\n');
            },
          };
        }
      )
    );

  // schema
  const schema = program
    .command('schema')
    .description('Self-introspection for AI agents: full command catalog, Zod component schemas, enums, widgets, anchors, batch, DSL, and web contract');

  schema
    .command('commands [group]')
    .description('Dump the full machine-readable CLI command tree (every subcommand, arguments, options, and defaults)')
    .action(
      withCliAction('schema.commands', (_ctx, group?: string) => {
        const info = introspectCliCommands(program, group);
        return {
          data: {
            count: info.commands.length,
            globalOptions: info.globalOptions,
            commands: info.commands,
          },
          text: () =>
            formatTable(
              ['COMMAND', 'ARGS', 'DESCRIPTION'],
              info.commands.map((c) => [
                c.command,
                c.arguments
                  .map((a) => (a.required ? `<${a.name}>` : `[${a.name}]`))
                  .join(' ') || '-',
                c.description,
              ])
            ),
        };
      })
    );

  schema
    .command('enums')
    .description('List all canonical Unity UI Studio enums (CanvasScaler, TransitionAction, CommentCategory, widgets, anchors, CSS policies)')
    .action(withCliAction('schema.enums', () => ({ data: getEnumsSchemaInfo() })));

  schema
    .command('batch')
    .description('List all supported transactional `uistudio batch` operations and their fields')
    .action(
      withCliAction('schema.batch', () => {
        const info = getBatchSchemaInfo();
        return {
          data: info,
          text: () =>
            formatTable(
              ['OP', 'FIELDS'],
              info.operations.map((o) => [o.op, o.fields.join(', ')])
            ),
        };
      })
    );

  schema
    .command('components')
    .description(`List all ${ALL_COMPONENT_TYPES.length} supported Unity uGUI/TMP/SoftMask components and their fields`)
    .action(
      withCliAction('schema.components', () => {
        const list = getComponentSchemaInfo() as { type: string; fields: string[] }[];
        return {
          data: list,
          text: () =>
            formatTable(
              ['COMPONENT', 'FIELDS'],
              list.map((c) => [c.type, c.fields.join(', ')])
            ),
        };
      })
    );

  schema
    .command('component <type>')
    .description('Show default JSON and field types for a specific component (e.g. TMP_Text, Image, Button)')
    .action(
      withCliAction('schema.component', (_ctx, type: string) => ({
        data: getComponentSchemaInfo(type),
      }))
    );

  schema
    .command('widgets')
    .description('List all built-in Unity widget presets supported by `node add --widget` and DSL')
    .action(
      withCliAction('schema.widgets', () => ({
        data: { widgets: ALL_WIDGET_KINDS },
        text: () => ALL_WIDGET_KINDS.join('\n'),
      }))
    );

  schema
    .command('anchors')
    .description('List all 16 Unity RectTransform Anchor Presets')
    .action(
      withCliAction('schema.anchors', () => ({
        data: UNITY_ANCHOR_PRESETS,
        text: () =>
          formatTable(
            ['ID', 'LABEL', 'MIN', 'MAX', 'DEFAULT PIVOT', 'DESCRIPTION'],
            UNITY_ANCHOR_PRESETS.map((p) => [
              p.id,
              p.label,
              `${p.anchorMin.x},${p.anchorMin.y}`,
              `${p.anchorMax.x},${p.anchorMax.y}`,
              `${p.defaultPivot.x},${p.defaultPivot.y}`,
              p.description,
            ])
          ),
      }))
    );

  schema
    .command('dsl')
    .description('Show declarative JSON DSL schema for `screen build` and `node add-tree`')
    .action(withCliAction('schema.dsl', () => ({ data: getDslSchemaInfo() })));

  schema
    .command('web-contract')
    .description('Show uGUI-safe HTML/CSS attributes and CSS visual policies for `web export` / `web import`')
    .action(
      withCliAction('schema.webContract', () => ({ data: getWebContractInfo() }))
    );

  // guide & skill
  program
    .command('guide')
    .description('Print a dense, token-efficient cheat sheet designed for AI agents')
    .action(
      withCliAction('guide', () => {
        const md = getAiGuideMarkdown();
        return { data: { markdown: md }, text: () => md };
      })
    );

  const parseTargetArg = (
    raw: string | undefined
  ): AgentTargetId[] | 'auto' | 'all' => {
    const val = (raw ?? 'auto').trim().toLowerCase();
    if (val === 'auto' || val === 'all') return val;
    const parts = val
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean) as AgentTargetId[];
    const invalid = parts.filter((p) => !ALL_AGENT_TARGETS.includes(p));
    if (invalid.length > 0 || parts.length === 0) {
      throw preconditionError(
        `Invalid target "${raw}". Expected auto, all, or comma-separated subset of: ${ALL_AGENT_TARGETS.join(', ')}`,
        'INVALID_AGENT_TARGET'
      );
    }
    return parts;
  };

  const skill = program
    .command('skill')
    .description('Print or install Unity UI Studio AI Agent skills (Codex, Claude Code, Antigravity)');

  skill
    .command('print')
    .description('Print SKILL.md to stdout')
    .action(
      withCliAction('skill.print', () => {
        const sourceDir = resolveAgentPluginSourceDir();
        const canonicalSkillPath = sourceDir
          ? path.join(sourceDir, 'skills', 'unity-ui-studio', 'SKILL.md')
          : null;
        const md =
          canonicalSkillPath && fsSync.existsSync(canonicalSkillPath)
            ? fsSync.readFileSync(canonicalSkillPath, 'utf8')
            : getInstallableSkillMarkdown();
        return { data: { skillMarkdown: md }, text: () => md };
      })
    );

  skill
    .command('install')
    .description('Install standalone Unity UI Studio skills (shorthand for `uistudio plugin install --mode skills`)')
    .option('--target <auto|all|antigravity|claude|codex>', 'Agent target(s) to install into', 'auto')
    .option('--scope <user|project>', 'Install scope (user home or current project)', 'user')
    .action(
      withCliAction(
        'skill.install',
        async (
          { globalOpts },
          opts: { target?: string; scope?: string }
        ) => {
          const targets = parseTargetArg(opts.target);
          const scope: AgentInstallScope =
            opts.scope === 'project' ? 'project' : 'user';
          const res = await installAgentPlugins({
            targets,
            mode: 'skills',
            scope,
            dryRun: Boolean(globalOpts.dryRun),
          });
          return {
            data: res,
            text: () =>
              res.results.length === 0
                ? 'No AI agents auto-detected. Pass `--target all` or `--target antigravity|claude|codex` to pre-install.'
                : res.results
                    .map(
                      (r) =>
                        `${r.dryRun ? '[dry-run] ' : ''}${r.displayName}: ${r.action} (${r.skills.length} skills) -> ${r.installPath}`
                    )
                    .join('\n'),
          };
        }
      )
    );

  // plugin (auto-detect & install for Antigravity, Claude Code, and Codex)
  const plugin = program
    .command('plugin')
    .description('Auto-detect Codex, Claude Code, and Antigravity and install/update/remove the Unity UI Studio agent plugin');

  plugin
    .command('status')
    .description('Auto-detect installed AI agents, plugin/skill installation status, and CLI runtime availability')
    .option('--mode <auto|plugin|skills>', 'Installation layout mode', 'auto')
    .option('--scope <user|project>', 'Scope to inspect', 'user')
    .action(
      withCliAction(
        'plugin.status',
        (_ctx, opts: { mode?: string; scope?: string }) => {
          const mode: AgentInstallMode =
            opts.mode === 'plugin' || opts.mode === 'skills' ? opts.mode : 'auto';
          const scope: AgentInstallScope =
            opts.scope === 'project' ? 'project' : 'user';
          const report = getAgentPluginStatus({ mode, scope });
          return {
            data: report,
            text: () => {
              const header = [
                `Plugin:  ${report.pluginName}${report.pluginVersion ? ` v${report.pluginVersion}` : ''} (${report.availableSkills.length} skills)`,
                `CLI:     ${report.cliAvailable ? `${report.cliCommand} (${report.cliSource})` : '(not found)'}`,
                `Scope:   ${report.scope} | Mode: ${report.mode} | Detected: ${report.detectedCount}/${report.agents.length}`,
                '',
              ];
              const table = formatTable(
                ['AGENT', 'DETECTED', 'STATUS', 'KIND', 'INSTALL PATH'],
                report.agents.map((a) => [
                  a.displayName,
                  a.detected ? `yes (${a.detectionReasons.join(', ')})` : 'no',
                  a.installed
                    ? a.updateAvailable
                      ? `update available (${a.installedVersion ?? '?'} -> ${report.pluginVersion})`
                      : `installed (${a.installedVersion ?? 'unknown'})`
                    : 'not installed',
                  a.installKind,
                  a.installPath,
                ])
              );
              return header.join('\n') + table;
            },
          };
        }
      )
    );

  plugin
    .command('install')
    .description('Install or update the Unity UI Studio plugin/skills for detected or selected AI agents')
    .option('--target <auto|all|antigravity|claude|codex>', 'Agent target(s) ("auto" installs for all detected agents)', 'auto')
    .option('--mode <auto|plugin|skills>', 'Installation mode', 'auto')
    .option('--scope <user|project>', 'Install into user home or current project', 'user')
    .action(
      withCliAction(
        'plugin.install',
        async (
          { globalOpts },
          opts: { target?: string; mode?: string; scope?: string }
        ) => {
          const targets = parseTargetArg(opts.target);
          const mode: AgentInstallMode =
            opts.mode === 'plugin' || opts.mode === 'skills' ? opts.mode : 'auto';
          const scope: AgentInstallScope =
            opts.scope === 'project' ? 'project' : 'user';
          const res = await installAgentPlugins({
            targets,
            mode,
            scope,
            dryRun: Boolean(globalOpts.dryRun),
          });
          return {
            data: res,
            text: () =>
              res.results.length === 0
                ? 'No AI agents auto-detected. Pass `--target all` or `--target antigravity|claude|codex` to pre-install.'
                : res.results
                    .map(
                      (r) =>
                        `${r.dryRun ? '[dry-run] ' : ''}${r.displayName}: ${r.action} (${r.installKind}, ${r.skills.length} skills) -> ${r.installPath}` +
                        (r.note ? `\n  ${r.note}` : '')
                    )
                    .join('\n'),
          };
        }
      )
    );

  plugin
    .command('uninstall')
    .description('Remove the Unity UI Studio plugin/skills from selected AI agents')
    .option('--target <all|antigravity|claude|codex>', 'Agent target(s) to remove from', 'all')
    .option('--mode <auto|plugin|skills>', 'Installation mode to target', 'auto')
    .option('--scope <user|project>', 'Install scope to target', 'user')
    .action(
      withCliAction(
        'plugin.uninstall',
        async (
          { globalOpts },
          opts: { target?: string; mode?: string; scope?: string }
        ) => {
          const rawTargets = parseTargetArg(opts.target ?? 'all');
          const targets = rawTargets === 'auto' ? 'all' : rawTargets;
          const mode: AgentInstallMode =
            opts.mode === 'plugin' || opts.mode === 'skills' ? opts.mode : 'auto';
          const scope: AgentInstallScope =
            opts.scope === 'project' ? 'project' : 'user';
          const res = await uninstallAgentPlugins({
            targets,
            mode,
            scope,
            dryRun: Boolean(globalOpts.dryRun),
          });
          return {
            data: res,
            text: () =>
              res.results
                .map(
                  (r) =>
                    `${r.dryRun ? '[dry-run] ' : ''}${r.displayName}: ${r.action} (${r.installPath})`
                )
                .join('\n'),
          };
        }
      )
    );
}
