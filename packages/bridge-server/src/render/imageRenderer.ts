import crypto from 'node:crypto';
import type { UIStudioProject } from '@unity-ui-studio/schema';
import { HeadlessCdpBrowser } from './cdpClient.js';
import { RenderEngineError } from './browserDiscovery.js';

export type ImageExportFormat = 'png' | 'jpeg' | 'webp';
export type ImageRenderTargetKind = 'screen' | 'nodes' | 'template' | 'flow';

export interface RenderCaptureClip {
  x: number;
  y: number;
  width: number;
  height: number;
  scale?: number;
}

export interface RenderCapturePage {
  setViewport(
    width: number,
    height: number,
    deviceScaleFactor?: number
  ): Promise<void>;
  setTransparentBackground(transparent: boolean): Promise<void>;
  navigate(url: string, timeoutMs?: number): Promise<void>;
  evaluate<T>(expression: string): Promise<T>;
  captureScreenshot(opts?: {
    format?: ImageExportFormat;
    quality?: number;
    clip?: RenderCaptureClip;
  }): Promise<Buffer>;
}

export interface RenderCaptureLease {
  page: RenderCapturePage;
  release: () => Promise<void>;
}

export type RenderCaptureSessionFactory = () => Promise<RenderCaptureLease>;

export interface EphemeralRenderSessionPayload {
  project?: UIStudioProject;
  nodeIds?: string[];
  screenIds?: string[];
  previewAltByScreen?: Record<string, string | null>;
  editorHiddenNodeIds?: string[];
}

export interface RenderImageRequest {
  baseUrl: string;
  target: ImageRenderTargetKind;
  projectId: string;
  sessionId?: string;
  screenId?: string;
  alternativeId?: string | null;
  templateId?: string;
  nodeIds?: string[];
  featureId?: string | null;
  screenIds?: string[];
  flowViewMode?: 'view' | 'edit';
  showGrid?: boolean;
  device?: string;
  initialWidth: number;
  initialHeight: number;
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
  timeoutMs?: number;
  browserPath?: string;
}

export interface PageRenderStatePayload {
  ready: boolean;
  error: string | null;
  width: number;
  height: number;
  logicalWidth: number;
  logicalHeight: number;
  scaleFactor: number;
  dynamicViewport?: boolean;
  clip?: {
    x: number;
    y: number;
    width: number;
    height: number;
  } | null;
  nodes: unknown[];
}

export interface RenderImageBufferResult {
  buffer: Buffer;
  format: ImageExportFormat;
  width: number;
  height: number;
  logicalWidth: number;
  logicalHeight: number;
  scaleFactor: number;
  dpr: number;
  nodeCount: number;
  nodes: unknown[];
}

const MAX_CAPTURE_DIMENSION = 16384;

export class RenderSessionStore {
  private readonly sessions = new Map<
    string,
    { payload: EphemeralRenderSessionPayload; expiresAt: number }
  >();
  private readonly ttlMs: number;

  constructor(ttlMs = 60_000) {
    this.ttlMs = ttlMs;
  }

  create(payload: EphemeralRenderSessionPayload): string {
    this.pruneExpired();
    const id = crypto.randomBytes(12).toString('hex');
    this.sessions.set(id, {
      payload,
      expiresAt: Date.now() + this.ttlMs,
    });
    return id;
  }

  get(id: string): EphemeralRenderSessionPayload | null {
    const entry = this.sessions.get(id);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.sessions.delete(id);
      return null;
    }
    return entry.payload;
  }

  delete(id: string): void {
    this.sessions.delete(id);
  }

  pruneExpired(): void {
    const now = Date.now();
    for (const [k, v] of this.sessions.entries()) {
      if (now > v.expiresAt) {
        this.sessions.delete(k);
      }
    }
  }
}

export function buildRenderRouteUrl(req: RenderImageRequest): string {
  const query = new URLSearchParams({
    __render: '1',
    target: req.target,
    projectId: req.projectId,
  });

  if (req.sessionId) query.set('sessionId', req.sessionId);
  if (req.device) query.set('device', req.device);
  if (req.screenId) query.set('screenId', req.screenId);
  if (req.alternativeId) query.set('alternativeId', req.alternativeId);
  if (req.templateId) query.set('templateId', req.templateId);
  if (req.nodeIds && req.nodeIds.length > 0 && !req.sessionId) {
    query.set('nodeIds', req.nodeIds.join(','));
  }
  if (req.featureId) query.set('featureId', req.featureId);
  if (req.screenIds && req.screenIds.length > 0 && !req.sessionId) {
    query.set('screenIds', req.screenIds.join(','));
  }
  if (req.flowViewMode) query.set('flowMode', req.flowViewMode);
  if (req.showGrid === true) query.set('grid', '1');
  else if (req.showGrid === false) query.set('grid', '0');

  if (req.backdrop === false) query.set('backdrop', '0');
  else if (req.backdrop === true) query.set('backdrop', '1');

  const format = req.format ?? 'png';
  const effectiveTransparent = Boolean(req.transparent) && format !== 'jpeg';
  if (effectiveTransparent) {
    query.set('bg', 'transparent');
  } else if (req.bg) {
    query.set('bg', req.bg);
  }

  if (req.crop === true) query.set('crop', '1');
  else if (req.crop === false) query.set('crop', '0');

  if (typeof req.padding === 'number' && Number.isFinite(req.padding)) {
    query.set('padding', String(Math.max(0, Math.round(req.padding))));
  }

  if (req.comments) query.set('comments', '1');
  if (req.annotate) query.set('annotate', '1');

  const cleanBase = req.baseUrl.replace(/\/+$/, '');
  return `${cleanBase}/render?${query.toString()}`;
}

export async function renderImageWithPage(
  page: RenderCapturePage,
  req: RenderImageRequest
): Promise<RenderImageBufferResult> {
  const format: ImageExportFormat = req.format ?? 'png';
  const effectiveTransparent = Boolean(req.transparent) && format !== 'jpeg';
  const requestedDpr =
    typeof req.scale === 'number' && Number.isFinite(req.scale) && req.scale > 0
      ? Math.min(4, Math.max(0.25, req.scale))
      : 1;
  const timeoutMs = req.timeoutMs ?? 30_000;

  const initW = Math.max(1, Math.round(req.initialWidth));
  const initH = Math.max(1, Math.round(req.initialHeight));

  await page.setViewport(initW, initH, requestedDpr);
  await page.setTransparentBackground(effectiveTransparent);

  const url = buildRenderRouteUrl(req);
  await page.navigate(url, timeoutMs);

  const deadline = Date.now() + timeoutMs;
  let state: PageRenderStatePayload | null = null;
  while (Date.now() < deadline) {
    state = await page.evaluate<PageRenderStatePayload | null>(
      'window.__uistudioRenderState || null'
    );
    if (state?.ready) break;
    await new Promise((r) => setTimeout(r, 40));
  }

  if (!state?.ready) {
    throw new RenderEngineError(
      `Timed out waiting for RenderView to finish rendering ${url}`,
      { code: 'RENDER_TIMEOUT', exitCode: 1 }
    );
  }
  if (state.error) {
    throw new RenderEngineError(`RenderView error: ${state.error}`, {
      code: 'RENDER_VIEW_ERROR',
      exitCode: 1,
    });
  }

  // Handle dynamic viewports (Flow graphs, expanded cropped nodes/templates)
  let finalCssW = Math.max(1, Math.round(state.width || initW));
  let finalCssH = Math.max(1, Math.round(state.height || initH));
  let effectiveDpr = requestedDpr;

  const clipW = state.clip ? Math.max(1, state.clip.width) : finalCssW;
  const clipH = state.clip ? Math.max(1, state.clip.height) : finalCssH;
  const maxCaptureCss = Math.max(clipW, clipH, finalCssW, finalCssH);
  if (maxCaptureCss * effectiveDpr > MAX_CAPTURE_DIMENSION) {
    effectiveDpr = Math.max(0.25, MAX_CAPTURE_DIMENSION / maxCaptureCss);
  }

  const needsViewportResize =
    Boolean(state.dynamicViewport) ||
    finalCssW !== initW ||
    finalCssH !== initH ||
    Math.abs(effectiveDpr - requestedDpr) > 0.001;

  if (needsViewportResize) {
    await page.setViewport(finalCssW, finalCssH, effectiveDpr);
    await page.setTransparentBackground(effectiveTransparent);
    // Allow React/Chromium layout + paint to settle after viewport resize
    await page.evaluate(
      'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 40))))'
    );
    const refreshed = await page.evaluate<PageRenderStatePayload | null>(
      'window.__uistudioRenderState || null'
    );
    if (refreshed?.ready && !refreshed.error) {
      state = refreshed;
      finalCssW = Math.max(1, Math.round(state.width || finalCssW));
      finalCssH = Math.max(1, Math.round(state.height || finalCssH));
    }
  }

  const clip: RenderCaptureClip | undefined =
    state.clip && state.clip.width >= 1 && state.clip.height >= 1
      ? {
          x: Math.max(0, state.clip.x),
          y: Math.max(0, state.clip.y),
          width: Math.max(1, state.clip.width),
          height: Math.max(1, state.clip.height),
          scale: 1,
        }
      : undefined;

  const buffer = await page.captureScreenshot({
    format,
    quality: req.quality ?? (format === 'png' ? undefined : 92),
    clip,
  });

  const outCssW = clip ? clip.width : finalCssW;
  const outCssH = clip ? clip.height : finalCssH;

  return {
    buffer,
    format,
    width: Math.max(1, Math.round(outCssW * effectiveDpr)),
    height: Math.max(1, Math.round(outCssH * effectiveDpr)),
    logicalWidth: state.logicalWidth || outCssW,
    logicalHeight: state.logicalHeight || outCssH,
    scaleFactor: state.scaleFactor || 1,
    dpr: effectiveDpr,
    nodeCount: Array.isArray(state.nodes) ? state.nodes.length : 0,
    nodes: Array.isArray(state.nodes) ? state.nodes : [],
  };
}

export function createChromiumCaptureFactory(
  browserPath?: string
): RenderCaptureSessionFactory {
  return async () => {
    const browser = await HeadlessCdpBrowser.launch({ browserPath });
    try {
      const page = await browser.createPageSession();
      return {
        page,
        release: async () => {
          await page.close().catch(() => undefined);
          await browser.close().catch(() => undefined);
        },
      };
    } catch (err) {
      await browser.close().catch(() => undefined);
      throw err;
    }
  };
}

export class AsyncRenderMutex {
  private tail: Promise<void> = Promise.resolve();

  async run<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.tail;
    let release!: () => void;
    this.tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }
}

export async function renderImageBuffer(
  req: RenderImageRequest,
  captureFactory?: RenderCaptureSessionFactory
): Promise<RenderImageBufferResult> {
  const factory = captureFactory ?? createChromiumCaptureFactory(req.browserPath);
  const lease = await factory();
  try {
    return await renderImageWithPage(lease.page, req);
  } finally {
    await lease.release();
  }
}
