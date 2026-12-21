import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CdpPageSession,
  createBridgeServer,
  HeadlessCdpBrowser,
  RenderEngineError,
  renderImageWithPage,
  type ImageExportFormat,
} from '@unity-ui-studio/bridge-server';
import { expandNodeTreeWithPrefabs } from '@unity-ui-studio/layout-engine';
import type { UIStudioProject } from '@unity-ui-studio/schema';
import { StudioBackend } from '../core/client.js';
import { CliError, preconditionError } from '../core/errors.js';
import {
  getScreenTargetNodes,
  resolveAlternativeRef,
  resolveDevicePresetRef,
  resolveFeatureRef,
  resolveNodeRef,
  resolveScreenRef,
  resolveTemplateRef,
} from '../core/refs.js';

export interface RenderTargetOptions {
  project: UIStudioProject;
  backend: StudioBackend;
  screenRef?: string;
  alternativeRef?: string;
  templateRef?: string;
  nodeRefs?: string[];
  deviceRef?: string;
  outPath: string;
  format?: ImageExportFormat;
  quality?: number;
  scale?: number;
  transparent?: boolean;
  backdrop?: boolean;
  bg?: string;
  crop?: boolean;
  padding?: number;
  comments?: boolean;
  annotate?: boolean;
  layoutOutPath?: string;
  browserPath?: string;
}

export interface RenderFlowTargetOptions {
  project: UIStudioProject;
  backend: StudioBackend;
  featureRef?: string;
  screenRefs?: string[];
  flowViewMode?: 'view' | 'edit';
  showGrid?: boolean;
  outPath: string;
  format?: ImageExportFormat;
  quality?: number;
  scale?: number;
  transparent?: boolean;
  bg?: string;
  padding?: number;
  layoutOutPath?: string;
  browserPath?: string;
}

export interface RenderedImageResult {
  outPath: string;
  layoutOutPath?: string;
  format: ImageExportFormat;
  width: number;
  height: number;
  logicalWidth: number;
  logicalHeight: number;
  scaleFactor: number;
  bytes: number;
  nodeCount: number;
}

interface RenderHost {
  baseUrl: string;
  close: () => Promise<void>;
}

function resolveCurrentDir(): string {
  try {
    if (import.meta?.url) {
      return path.dirname(fileURLToPath(import.meta.url));
    }
  } catch {
    // Fall back when bundled as CommonJS (e.g. desktop packaged resources/cli/uistudio.cjs)
  }
  if (typeof __dirname === 'string' && __dirname.length > 0) {
    return __dirname;
  }
  return process.cwd();
}

function locateWebDistDir(): string {
  const envDir = process.env.UISTUDIO_WEB_DIST_DIR?.trim();
  if (envDir && fsSync.existsSync(path.join(envDir, 'index.html'))) {
    return path.resolve(envDir);
  }
  const here = resolveCurrentDir();
  const resourcesPath = (
    process as NodeJS.Process & { resourcesPath?: string }
  ).resourcesPath;
  const candidates = [
    ...(resourcesPath ? [path.join(resourcesPath, 'web-editor')] : []),
    // Packaged desktop layout: resources/cli/uistudio.cjs -> resources/web-editor
    path.resolve(here, '..', 'web-editor'),
    // Monorepo layout: packages/cli/dist/render (or src/render) -> packages/web-editor/dist
    path.resolve(here, '..', '..', '..', 'web-editor', 'dist'),
    path.resolve(process.cwd(), 'packages', 'web-editor', 'dist'),
  ];
  for (const dir of candidates) {
    if (fsSync.existsSync(path.join(dir, 'index.html'))) {
      return dir;
    }
  }
  throw preconditionError(
    'Compiled web-editor bundle (packages/web-editor/dist/index.html) not found.',
    'WEB_DIST_NOT_FOUND',
    'Run `npm run build` at the repository root, or set UISTUDIO_WEB_DIST_DIR before using `uistudio render`.'
  );
}

async function acquireRenderHost(backend: StudioBackend): Promise<RenderHost> {
  // Reuse running Bridge if it already serves the compiled web-editor UI
  if (backend.mode === 'bridge' && backend.health?.webDistServed) {
    return {
      baseUrl: backend.bridgeUrl,
      close: async () => undefined,
    };
  }

  const webDistDir = locateWebDistDir();
  const projectsRoot = backend.projectsRoot;
  if (!projectsRoot) {
    throw preconditionError(
      'Workspace root is not configured.',
      'WORKSPACE_NOT_CONFIGURED'
    );
  }

  const { server } = createBridgeServer({
    port: 0,
    projectsRoot,
    webDistDir,
  });

  const port = await new Promise<number>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') resolve(addr.port);
      else reject(new Error('Failed to bind ephemeral render bridge'));
    });
  });

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: async () => {
      const srv = server as http.Server;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 1500);
        srv.close(() => {
          clearTimeout(timer);
          resolve();
        });
        srv.closeAllConnections?.();
      });
    },
  };
}

function inferFormatFromExt(filePath: string): ImageExportFormat {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'jpeg';
  if (ext === '.webp') return 'webp';
  return 'png';
}

function wrapRenderError(err: unknown): never {
  if (err instanceof RenderEngineError) {
    throw new CliError(err.message, {
      code: err.code,
      exitCode: err.exitCode === 4 ? 4 : 1,
      hint: err.hint,
      details: err.details,
    });
  }
  throw err;
}

async function renderOneWithSession(
  session: CdpPageSession,
  baseUrl: string,
  opts: RenderTargetOptions
): Promise<RenderedImageResult> {
  const device = resolveDevicePresetRef(opts.project, opts.deviceRef);
  const format = opts.format ?? inferFormatFromExt(opts.outPath);
  const hasNodes = Boolean(opts.nodeRefs && opts.nodeRefs.length > 0);

  let templateId: string | undefined;
  let screenId: string | undefined;
  let alternativeId: string | null = null;
  let resolvedNodeIds: string[] | undefined;

  if (opts.templateRef) {
    const tpl = resolveTemplateRef(opts.project, opts.templateRef);
    templateId = tpl.id;
    if (hasNodes) {
      const expanded = expandNodeTreeWithPrefabs(
        tpl.rootNodeId,
        tpl.nodes,
        opts.project.prefabs
      );
      resolvedNodeIds = opts.nodeRefs!.map(
        (ref) => resolveNodeRef(tpl.rootNodeId, expanded.nodes, ref).id
      );
    }
  } else if (opts.screenRef) {
    const screen = resolveScreenRef(opts.project, opts.screenRef);
    screenId = screen.id;
    if (opts.alternativeRef) {
      const alt = resolveAlternativeRef(screen, opts.alternativeRef);
      alternativeId = alt.id;
    }
    if (hasNodes) {
      const view = getScreenTargetNodes(screen, alternativeId);
      const expanded = expandNodeTreeWithPrefabs(
        view.rootNodeId,
        view.nodes,
        opts.project.prefabs
      );
      resolvedNodeIds = opts.nodeRefs!.map(
        (ref) => resolveNodeRef(view.rootNodeId, expanded.nodes, ref).id
      );
    }
  } else {
    throw new Error('render requires either screenRef or templateRef');
  }

  const target = hasNodes
    ? 'nodes'
    : templateId
      ? 'template'
      : 'screen';

  const result = await renderImageWithPage(session, {
    baseUrl,
    target,
    projectId: opts.project.id,
    screenId,
    alternativeId,
    templateId,
    nodeIds: resolvedNodeIds,
    device: `${device.width}x${device.height}`,
    initialWidth: device.width,
    initialHeight: device.height,
    format,
    quality: opts.quality,
    scale: opts.scale && opts.scale > 0 ? opts.scale : 1,
    transparent: opts.transparent,
    backdrop: opts.backdrop,
    bg: opts.bg,
    crop: opts.crop,
    padding: opts.padding,
    comments: opts.comments,
    annotate: opts.annotate,
  });

  const absOut = path.resolve(opts.outPath);
  await fs.mkdir(path.dirname(absOut), { recursive: true });
  await fs.writeFile(absOut, result.buffer);

  let absLayoutOut: string | undefined;
  if (opts.layoutOutPath) {
    absLayoutOut = path.resolve(opts.layoutOutPath);
    await fs.mkdir(path.dirname(absLayoutOut), { recursive: true });
    await fs.writeFile(
      absLayoutOut,
      JSON.stringify(
        {
          projectId: opts.project.id,
          screenRef: opts.screenRef ?? null,
          templateRef: opts.templateRef ?? null,
          alternativeRef: opts.alternativeRef ?? null,
          nodeRefs: opts.nodeRefs ?? null,
          width: result.width,
          height: result.height,
          logicalWidth: result.logicalWidth,
          logicalHeight: result.logicalHeight,
          scaleFactor: result.scaleFactor,
          dpr: result.dpr,
          nodes: result.nodes,
        },
        null,
        2
      ) + '\n',
      'utf8'
    );
  }

  return {
    outPath: absOut,
    ...(absLayoutOut ? { layoutOutPath: absLayoutOut } : {}),
    format: result.format,
    width: result.width,
    height: result.height,
    logicalWidth: result.logicalWidth,
    logicalHeight: result.logicalHeight,
    scaleFactor: result.scaleFactor,
    bytes: result.buffer.length,
    nodeCount: result.nodeCount,
  };
}

async function renderFlowWithSession(
  session: CdpPageSession,
  baseUrl: string,
  opts: RenderFlowTargetOptions
): Promise<RenderedImageResult> {
  const format = opts.format ?? inferFormatFromExt(opts.outPath);
  const featureId = opts.featureRef
    ? resolveFeatureRef(opts.project, opts.featureRef).id
    : null;
  const screenIds =
    opts.screenRefs && opts.screenRefs.length > 0
      ? opts.screenRefs.map((ref) => resolveScreenRef(opts.project, ref).id)
      : undefined;

  const result = await renderImageWithPage(session, {
    baseUrl,
    target: 'flow',
    projectId: opts.project.id,
    featureId,
    screenIds,
    flowViewMode: opts.flowViewMode ?? 'view',
    showGrid: opts.showGrid ?? false,
    initialWidth: 1600,
    initialHeight: 1200,
    format,
    quality: opts.quality,
    scale: opts.scale && opts.scale > 0 ? opts.scale : 1,
    transparent: opts.transparent ?? !opts.bg,
    bg: opts.bg,
    padding: opts.padding ?? 48,
  });

  const absOut = path.resolve(opts.outPath);
  await fs.mkdir(path.dirname(absOut), { recursive: true });
  await fs.writeFile(absOut, result.buffer);

  let absLayoutOut: string | undefined;
  if (opts.layoutOutPath) {
    absLayoutOut = path.resolve(opts.layoutOutPath);
    await fs.mkdir(path.dirname(absLayoutOut), { recursive: true });
    await fs.writeFile(
      absLayoutOut,
      JSON.stringify(
        {
          projectId: opts.project.id,
          target: 'flow',
          featureId,
          screenIds: screenIds ?? null,
          flowViewMode: opts.flowViewMode ?? 'view',
          width: result.width,
          height: result.height,
          dpr: result.dpr,
          nodes: result.nodes,
        },
        null,
        2
      ) + '\n',
      'utf8'
    );
  }

  return {
    outPath: absOut,
    ...(absLayoutOut ? { layoutOutPath: absLayoutOut } : {}),
    format: result.format,
    width: result.width,
    height: result.height,
    logicalWidth: result.logicalWidth,
    logicalHeight: result.logicalHeight,
    scaleFactor: result.scaleFactor,
    bytes: result.buffer.length,
    nodeCount: result.nodeCount,
  };
}

export async function renderSingleTarget(
  opts: RenderTargetOptions
): Promise<RenderedImageResult> {
  const host = await acquireRenderHost(opts.backend);
  let browser: HeadlessCdpBrowser;
  try {
    browser = await HeadlessCdpBrowser.launch({
      browserPath: opts.browserPath,
    });
  } catch (err) {
    await host.close();
    wrapRenderError(err);
  }
  try {
    const session = await browser.createPageSession();
    return await renderOneWithSession(session, host.baseUrl, opts);
  } catch (err) {
    wrapRenderError(err);
  } finally {
    await browser.close();
    await host.close();
  }
}

export async function renderFlowTarget(
  opts: RenderFlowTargetOptions
): Promise<RenderedImageResult> {
  const host = await acquireRenderHost(opts.backend);
  let browser: HeadlessCdpBrowser;
  try {
    browser = await HeadlessCdpBrowser.launch({
      browserPath: opts.browserPath,
    });
  } catch (err) {
    await host.close();
    wrapRenderError(err);
  }
  try {
    const session = await browser.createPageSession();
    return await renderFlowWithSession(session, host.baseUrl, opts);
  } catch (err) {
    wrapRenderError(err);
  } finally {
    await browser.close();
    await host.close();
  }
}

function sanitizeFileSegment(name: string): string {
  return (
    name
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^[._-]+|[._-]+$/g, '') || 'item'
  );
}

export async function renderAllTargets(opts: {
  project: UIStudioProject;
  backend: StudioBackend;
  outDir: string;
  featureRefs?: string[];
  includeAlternatives?: boolean;
  includeTemplates?: boolean;
  includeFlow?: boolean;
  deviceRef?: string;
  format?: ImageExportFormat;
  scale?: number;
  transparent?: boolean;
  backdrop?: boolean;
  annotate?: boolean;
  layoutOut?: boolean;
  browserPath?: string;
}): Promise<RenderedImageResult[]> {
  const host = await acquireRenderHost(opts.backend);
  let browser: HeadlessCdpBrowser;
  try {
    browser = await HeadlessCdpBrowser.launch({
      browserPath: opts.browserPath,
    });
  } catch (err) {
    await host.close();
    wrapRenderError(err);
  }
  const ext =
    opts.format === 'jpeg' ? 'jpg' : opts.format === 'webp' ? 'webp' : 'png';
  const results: RenderedImageResult[] = [];

  try {
    const session = await browser.createPageSession();

    const allowedFeatureIds = opts.featureRefs?.length
      ? new Set(
          opts.featureRefs.map((ref) => {
            const needle = ref.toLowerCase();
            const found = Object.values(opts.project.features).find(
              (f) => f.id === ref || f.name.toLowerCase() === needle
            );
            return found?.id ?? ref;
          })
        )
      : null;

    for (const screen of Object.values(opts.project.screens)) {
      if (allowedFeatureIds && !allowedFeatureIds.has(screen.featureId)) continue;
      const featName = sanitizeFileSegment(
        opts.project.features[screen.featureId]?.name ?? 'Feature'
      );
      const scrName = sanitizeFileSegment(screen.name);
      const outPath = path.join(opts.outDir, featName, `${scrName}.${ext}`);
      const layoutOutPath = opts.layoutOut
        ? path.join(opts.outDir, featName, `${scrName}.layout.json`)
        : undefined;

      results.push(
        await renderOneWithSession(session, host.baseUrl, {
          project: opts.project,
          backend: opts.backend,
          screenRef: screen.id,
          deviceRef: opts.deviceRef,
          outPath,
          format: opts.format,
          scale: opts.scale,
          transparent: opts.transparent,
          backdrop: opts.backdrop,
          annotate: opts.annotate,
          layoutOutPath,
        })
      );

      if (opts.includeAlternatives && screen.alternatives) {
        for (const alt of Object.values(screen.alternatives)) {
          const altName = sanitizeFileSegment(alt.name);
          const altOut = path.join(
            opts.outDir,
            featName,
            `${scrName}__${altName}.${ext}`
          );
          results.push(
            await renderOneWithSession(session, host.baseUrl, {
              project: opts.project,
              backend: opts.backend,
              screenRef: screen.id,
              alternativeRef: alt.id,
              deviceRef: opts.deviceRef,
              outPath: altOut,
              format: opts.format,
              scale: opts.scale,
              transparent: opts.transparent,
              backdrop: opts.backdrop,
              annotate: opts.annotate,
              layoutOutPath: opts.layoutOut
                ? path.join(
                    opts.outDir,
                    featName,
                    `${scrName}__${altName}.layout.json`
                  )
                : undefined,
            })
          );
        }
      }
    }

    if (opts.includeTemplates) {
      for (const tpl of Object.values(opts.project.prefabs)) {
        const tplName = sanitizeFileSegment(tpl.name);
        const outPath = path.join(opts.outDir, '_templates', `${tplName}.${ext}`);
        results.push(
          await renderOneWithSession(session, host.baseUrl, {
            project: opts.project,
            backend: opts.backend,
            templateRef: tpl.id,
            deviceRef: opts.deviceRef,
            outPath,
            format: opts.format,
            scale: opts.scale,
            transparent: opts.transparent ?? true,
            annotate: opts.annotate,
            layoutOutPath: opts.layoutOut
              ? path.join(opts.outDir, '_templates', `${tplName}.layout.json`)
              : undefined,
          })
        );
      }
    }

    if (opts.includeFlow && Object.keys(opts.project.screens).length > 0) {
      if (allowedFeatureIds && allowedFeatureIds.size > 0) {
        for (const fid of allowedFeatureIds) {
          const feat = opts.project.features[fid];
          const hasScreens = Object.values(opts.project.screens).some(
            (s) => s.featureId === fid
          );
          if (!feat || !hasScreens) continue;
          const featName = sanitizeFileSegment(feat.name);
          const flowOut = path.join(opts.outDir, '_flow', `Flow_${featName}.${ext}`);
          results.push(
            await renderFlowWithSession(session, host.baseUrl, {
              project: opts.project,
              backend: opts.backend,
              featureRef: fid,
              outPath: flowOut,
              format: opts.format,
              scale: opts.scale,
              transparent: opts.transparent ?? true,
              layoutOutPath: opts.layoutOut
                ? path.join(opts.outDir, '_flow', `Flow_${featName}.layout.json`)
                : undefined,
            })
          );
        }
      } else {
        const flowOut = path.join(opts.outDir, '_flow', `Flow.${ext}`);
        results.push(
          await renderFlowWithSession(session, host.baseUrl, {
            project: opts.project,
            backend: opts.backend,
            outPath: flowOut,
            format: opts.format,
            scale: opts.scale,
            transparent: opts.transparent ?? true,
            layoutOutPath: opts.layoutOut
              ? path.join(opts.outDir, '_flow', `Flow.layout.json`)
              : undefined,
          })
        );
      }
    }

    return results;
  } catch (err) {
    wrapRenderError(err);
  } finally {
    await browser.close();
    await host.close();
  }
}
