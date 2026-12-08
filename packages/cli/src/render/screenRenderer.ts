import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBridgeServer } from '@unity-ui-studio/bridge-server';
import type { UIStudioProject } from '@unity-ui-studio/schema';
import { StudioBackend } from '../core/client.js';
import { preconditionError } from '../core/errors.js';
import {
  resolveAlternativeRef,
  resolveDevicePresetRef,
  resolveScreenRef,
  resolveTemplateRef,
} from '../core/refs.js';
import { CdpPageSession, HeadlessCdpBrowser } from './cdpClient.js';

export interface RenderTargetOptions {
  project: UIStudioProject;
  backend: StudioBackend;
  screenRef?: string;
  alternativeRef?: string;
  templateRef?: string;
  deviceRef?: string;
  outPath: string;
  format?: 'png' | 'jpeg' | 'webp';
  quality?: number;
  scale?: number;
  transparent?: boolean;
  backdrop?: boolean;
  bg?: string;
  comments?: boolean;
  annotate?: boolean;
  layoutOutPath?: string;
  browserPath?: string;
}

export interface RenderedImageResult {
  outPath: string;
  layoutOutPath?: string;
  format: 'png' | 'jpeg' | 'webp';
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
      await new Promise<void>((resolve) => {
        (server as http.Server).close(() => resolve());
      });
    },
  };
}

interface PageRenderState {
  ready: boolean;
  error: string | null;
  width: number;
  height: number;
  logicalWidth: number;
  logicalHeight: number;
  scaleFactor: number;
  nodes: unknown[];
}

async function renderOneWithSession(
  session: CdpPageSession,
  baseUrl: string,
  opts: RenderTargetOptions
): Promise<RenderedImageResult> {
  const device = resolveDevicePresetRef(opts.project, opts.deviceRef);
  const query = new URLSearchParams({
    __render: '1',
    projectId: opts.project.id,
    device: `${device.width}x${device.height}`,
  });

  if (opts.templateRef) {
    const tpl = resolveTemplateRef(opts.project, opts.templateRef);
    query.set('templateId', tpl.id);
  } else if (opts.screenRef) {
    const screen = resolveScreenRef(opts.project, opts.screenRef);
    query.set('screenId', screen.id);
    if (opts.alternativeRef) {
      const alt = resolveAlternativeRef(screen, opts.alternativeRef);
      query.set('alternativeId', alt.id);
    }
  } else {
    throw new Error('render requires either screenRef or templateRef');
  }

  if (opts.backdrop === false) query.set('backdrop', '0');
  else if (opts.backdrop === true) query.set('backdrop', '1');

  if (opts.transparent) query.set('bg', 'transparent');
  else if (opts.bg) query.set('bg', opts.bg);

  if (opts.comments) query.set('comments', '1');
  if (opts.annotate) query.set('annotate', '1');

  const dpr = opts.scale && opts.scale > 0 ? opts.scale : 1;
  await session.setViewport(device.width, device.height, dpr);
  await session.setTransparentBackground(Boolean(opts.transparent));

  const url = `${baseUrl}/render?${query.toString()}`;
  await session.navigate(url, 20000);

  // Poll until window.__uistudioRenderState?.ready === true
  const deadline = Date.now() + 20000;
  let state: PageRenderState | null = null;
  while (Date.now() < deadline) {
    state = await session.evaluate<PageRenderState | null>(
      'window.__uistudioRenderState || null'
    );
    if (state?.ready) break;
    await new Promise((r) => setTimeout(r, 40));
  }

  if (!state?.ready) {
    throw new Error(`Timed out waiting for RenderView to finish rendering ${url}`);
  }
  if (state.error) {
    throw new Error(`RenderView error: ${state.error}`);
  }

  const format = opts.format ?? inferFormatFromExt(opts.outPath);
  const buffer = await session.captureScreenshot({
    format,
    quality: opts.quality ?? (format === 'png' ? undefined : 92),
  });

  const absOut = path.resolve(opts.outPath);
  await fs.mkdir(path.dirname(absOut), { recursive: true });
  await fs.writeFile(absOut, buffer);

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
          width: Math.round(device.width * dpr),
          height: Math.round(device.height * dpr),
          logicalWidth: state.logicalWidth,
          logicalHeight: state.logicalHeight,
          scaleFactor: state.scaleFactor,
          dpr,
          nodes: state.nodes,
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
    format,
    width: Math.round(device.width * dpr),
    height: Math.round(device.height * dpr),
    logicalWidth: state.logicalWidth,
    logicalHeight: state.logicalHeight,
    scaleFactor: state.scaleFactor,
    bytes: buffer.length,
    nodeCount: Array.isArray(state.nodes) ? state.nodes.length : 0,
  };
}

function inferFormatFromExt(filePath: string): 'png' | 'jpeg' | 'webp' {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'jpeg';
  if (ext === '.webp') return 'webp';
  return 'png';
}

export async function renderSingleTarget(
  opts: RenderTargetOptions
): Promise<RenderedImageResult> {
  const host = await acquireRenderHost(opts.backend);
  const browser = await HeadlessCdpBrowser.launch({
    browserPath: opts.browserPath,
  });
  try {
    const session = await browser.createPageSession();
    return await renderOneWithSession(session, host.baseUrl, opts);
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
  deviceRef?: string;
  format?: 'png' | 'jpeg' | 'webp';
  scale?: number;
  transparent?: boolean;
  backdrop?: boolean;
  annotate?: boolean;
  layoutOut?: boolean;
  browserPath?: string;
}): Promise<RenderedImageResult[]> {
  const host = await acquireRenderHost(opts.backend);
  const browser = await HeadlessCdpBrowser.launch({
    browserPath: opts.browserPath,
  });
  const ext = opts.format === 'jpeg' ? 'jpg' : opts.format === 'webp' ? 'webp' : 'png';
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

    return results;
  } finally {
    await browser.close();
    await host.close();
  }
}
