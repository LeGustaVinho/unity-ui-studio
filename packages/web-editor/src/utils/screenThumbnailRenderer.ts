import { useEffect, useState } from 'react';
import type {
  FontAsset,
  ImageComponent,
  PrefabAsset,
  RawImageComponent,
  RGBA,
  SpriteAsset,
  TmpTextComponent,
  TmpTextStyleDefinition,
  UINode,
} from '@unity-ui-studio/schema';
import {
  type ComputedRect,
  resolveTreeLayout,
} from '@unity-ui-studio/layout-engine';
import { getCachedExpandedTree, getCachedResolvedLayout } from './layoutCache';
import { useFontLoadVersion } from './fontLoader';
import { measureBrowserText } from './textMeasure';

export interface ThumbnailRenderRequest {
  rootNodeId: string;
  sourceNodes: Record<string, UINode>;
  prefabs: Record<string, PrefabAsset>;
  canvasWidth: number;
  canvasHeight: number;
  referencePixelsPerUnit: number;
  sprites: Record<string, SpriteAsset>;
  fonts: Record<string, FontAsset>;
  tmpStyles?: Record<string, TmpTextStyleDefinition>;
  targetWidth: number;
  targetHeight: number;
  /** Optional background color (CSS string) painted under the tree (e.g. popup backdrop) */
  backdropColor?: string;
  /** When true, centers the root prefab in a virtual canvas and fits union bounds with padding */
  fitContentBounds?: boolean;
  /** Max nodes painted before stopping (keeps ultra-huge trees fast) */
  maxPaintedNodes?: number;
}

interface CachedThumb {
  url: string;
  isObjectUrl: boolean;
  key: string;
}

const MAX_THUMB_LRU = 220;
const thumbLru = new Map<string, CachedThumb>();
const activeThumbRefs = new Map<string, number>();
const pendingByKey = new Map<string, Promise<string | null>>();
const sourceImageCache = new Map<string, Promise<HTMLImageElement | null>>();
const MAX_SRC_IMG = 320;

let tintScratchCanvas: HTMLCanvasElement | null = null;
let tintScratchCtx: CanvasRenderingContext2D | null = null;

// WeakMap object-identity IDs so cache keys stay short O(1) strings while invalidating automatically on Immer changes
const objIds = new WeakMap<object, number>();
let nextObjId = 1;
function getObjId(obj: object | undefined): number {
  if (!obj) return 0;
  let id = objIds.get(obj);
  if (!id) {
    id = nextObjId++;
    objIds.set(obj, id);
  }
  return id;
}

function getThumbKey(req: ThumbnailRenderRequest, fontLoadVersion: number): string {
  return [
    req.rootNodeId,
    getObjId(req.sourceNodes),
    getObjId(req.prefabs),
    getObjId(req.sprites),
    getObjId(req.fonts),
    getObjId(req.tmpStyles),
    fontLoadVersion,
    Math.round(req.canvasWidth),
    Math.round(req.canvasHeight),
    Math.round(req.referencePixelsPerUnit),
    Math.round(req.targetWidth),
    Math.round(req.targetHeight),
    req.fitContentBounds ? 1 : 0,
    req.backdropColor ?? '',
  ].join('|');
}

function loadImg(url: string): Promise<HTMLImageElement | null> {
  const cached = sourceImageCache.get(url);
  if (cached) return cached;
  if (typeof Image === 'undefined') return Promise.resolve(null);
  const p = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => {
      sourceImageCache.delete(url);
      resolve(null);
    };
    img.src = url;
  });
  if (sourceImageCache.size >= MAX_SRC_IMG) {
    const oldest = sourceImageCache.keys().next().value;
    if (oldest !== undefined) sourceImageCache.delete(oldest);
  }
  sourceImageCache.set(url, p);
  return p;
}

function rgbaCss(c: RGBA, alphaMul = 1): string {
  const a = Math.max(0, Math.min(1, c.a * alphaMul));
  return `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${a})`;
}

// Staggered idle queue (at most 2 thumbnails per frame) so mounting 50+ cards never drops a frame
interface QueueItem {
  key: string;
  req: ThumbnailRenderRequest;
  resolve: (url: string | null) => void;
}
const renderQueue: QueueItem[] = [];
let queueScheduled = false;

function scheduleQueueDrain(): void {
  if (queueScheduled || renderQueue.length === 0) return;
  queueScheduled = true;
  const run = () => {
    queueScheduled = false;
    const batch = renderQueue.splice(0, 2);
    for (const item of batch) {
      void rasterizeThumbnail(item.req)
        .then((url) => {
          if (url) storeThumb(item.key, url, url.startsWith('blob:'));
          item.resolve(url);
        })
        .catch(() => item.resolve(null))
        .finally(() => {
          pendingByKey.delete(item.key);
        });
    }
    if (renderQueue.length > 0) {
      scheduleQueueDrain();
    }
  };
  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
    (window as Window & { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback(
      run,
      { timeout: 120 }
    );
  } else {
    setTimeout(run, 16);
  }
}

function evictUnreferencedThumbs(maxToRemove = 40): void {
  if (thumbLru.size < MAX_THUMB_LRU) return;
  let removed = 0;
  for (const [k, entry] of thumbLru.entries()) {
    if ((activeThumbRefs.get(k) ?? 0) > 0) continue;
    thumbLru.delete(k);
    if (entry.isObjectUrl) {
      try {
        URL.revokeObjectURL(entry.url);
      } catch {
        // ignore
      }
    }
    if (++removed >= maxToRemove) break;
  }
}

function storeThumb(key: string, url: string, isObjectUrl: boolean): void {
  evictUnreferencedThumbs(40);
  thumbLru.set(key, { url, isObjectUrl, key });
}

function drawTintedSprite(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  x: number,
  y: number,
  w: number,
  h: number,
  color: RGBA
): void {
  const r255 = Math.max(0, Math.min(255, Math.round(color.r * 255)));
  const g255 = Math.max(0, Math.min(255, Math.round(color.g * 255)));
  const b255 = Math.max(0, Math.min(255, Math.round(color.b * 255)));
  const isTinted = r255 < 252 || g255 < 252 || b255 < 252;
  if (!isTinted) {
    ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
    return;
  }

  const dw = Math.max(1, Math.min(512, Math.ceil(w)));
  const dh = Math.max(1, Math.min(512, Math.ceil(h)));
  if (!tintScratchCanvas) {
    tintScratchCanvas = document.createElement('canvas');
    tintScratchCtx = tintScratchCanvas.getContext('2d', { willReadFrequently: true });
  }
  if (!tintScratchCtx || !tintScratchCanvas) {
    ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
    return;
  }
  if (tintScratchCanvas.width !== dw) tintScratchCanvas.width = dw;
  if (tintScratchCanvas.height !== dh) tintScratchCanvas.height = dh;

  tintScratchCtx.clearRect(0, 0, dw, dh);
  tintScratchCtx.globalCompositeOperation = 'source-over';
  tintScratchCtx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);
  try {
    const imgData = tintScratchCtx.getImageData(0, 0, dw, dh);
    const d = imgData.data;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] === 0) continue;
      d[i] = (d[i] * r255 + 127) / 255 | 0;
      d[i + 1] = (d[i + 1] * g255 + 127) / 255 | 0;
      d[i + 2] = (d[i + 2] * b255 + 127) / 255 | 0;
    }
    tintScratchCtx.putImageData(imgData, 0, 0);
  } catch {
    tintScratchCtx.globalCompositeOperation = 'multiply';
    tintScratchCtx.fillStyle = `rgb(${r255},${g255},${b255})`;
    tintScratchCtx.fillRect(0, 0, dw, dh);
    tintScratchCtx.globalCompositeOperation = 'destination-in';
    tintScratchCtx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);
    tintScratchCtx.globalCompositeOperation = 'source-over';
  }
  ctx.drawImage(tintScratchCanvas, 0, 0, dw, dh, x, y, w, h);
}

async function rasterizeThumbnail(
  req: ThumbnailRenderRequest
): Promise<string | null> {
  if (typeof document === 'undefined') return null;

  let nodes: Record<string, UINode>;
  let layout: Record<string, ComputedRect>;
  let virtualW = req.canvasWidth;
  let virtualH = req.canvasHeight;
  let scale = 1;
  let offsetX = 0;
  let offsetY = 0;

  const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
  const outW = Math.max(16, Math.round(req.targetWidth * dpr));
  const outH = Math.max(16, Math.round(req.targetHeight * dpr));

  const expanded = getCachedExpandedTree(
    req.rootNodeId,
    req.sourceNodes,
    req.prefabs
  );

  if (req.fitContentBounds) {
    const rootNode = expanded.nodes[req.rootNodeId];
    if (!rootNode) return null;
    const refW = Math.max(
      200,
      Math.abs(rootNode.rectTransform.sizeDelta.x) > 10
        ? Math.abs(rootNode.rectTransform.sizeDelta.x)
        : 480
    );
    const refH = Math.max(
      120,
      Math.abs(rootNode.rectTransform.sizeDelta.y) > 10
        ? Math.abs(rootNode.rectTransform.sizeDelta.y)
        : 240
    );
    const previewNodes: Record<string, UINode> = {
      ...expanded.nodes,
      [req.rootNodeId]: {
        ...rootNode,
        rectTransform: {
          ...rootNode.rectTransform,
          anchorMin: { x: 0.5, y: 0.5 },
          anchorMax: { x: 0.5, y: 0.5 },
          anchoredPosition: { x: 0, y: 0 },
          pivot: { x: 0.5, y: 0.5 },
          sizeDelta: {
            x:
              Math.abs(rootNode.rectTransform.anchorMax.x - rootNode.rectTransform.anchorMin.x) > 0.01
                ? refW
                : Math.max(24, Math.abs(rootNode.rectTransform.sizeDelta.x) || 200),
            y:
              Math.abs(rootNode.rectTransform.anchorMax.y - rootNode.rectTransform.anchorMin.y) > 0.01
                ? refH
                : Math.max(24, Math.abs(rootNode.rectTransform.sizeDelta.y) || 120),
          },
        },
      },
    };
    virtualW = Math.max(refW * 2, 1080);
    virtualH = Math.max(refH * 2, 1080);
    nodes = previewNodes;
    // Use resolveTreeLayout directly so virtual 1080x1080 preview doesn't pollute lastLayoutByRootId!
    layout = resolveTreeLayout(
      req.rootNodeId,
      previewNodes,
      { x: virtualW, y: virtualH },
      {
        sprites: req.sprites,
        fonts: req.fonts,
        tmpStyles: req.tmpStyles,
        referencePixelsPerUnit: req.referencePixelsPerUnit,
        measureText: measureBrowserText,
      }
    );

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const measureVisibleBounds = (
      nid: string,
      clip: { minX: number; minY: number; maxX: number; maxY: number } | null
    ) => {
      const n = nodes[nid];
      const rect = layout[nid];
      if (!n || !rect || !n.active || !rect.activeInHierarchy) return;
      let bMinX = rect.canvasBounds.minX;
      let bMaxX = rect.canvasBounds.maxX;
      let bMinY = virtualH - rect.canvasBounds.maxY;
      let bMaxY = virtualH - rect.canvasBounds.minY;
      if (clip) {
        bMinX = Math.max(bMinX, clip.minX);
        bMaxX = Math.min(bMaxX, clip.maxX);
        bMinY = Math.max(bMinY, clip.minY);
        bMaxY = Math.min(bMaxY, clip.maxY);
      }
      if (bMaxX - bMinX > 0.5 || bMaxY - bMinY > 0.5) {
        if (bMinX < minX) minX = bMinX;
        if (bMaxX > maxX) maxX = bMaxX;
        if (bMinY < minY) minY = bMinY;
        if (bMaxY > maxY) maxY = bMaxY;
      }
      const clipsHere = n.components.some(
        (c) =>
          c.enabled &&
          (c.type === 'RectMask2D' || c.type === 'Mask' || c.type === 'SoftMask')
      );
      const nextClip = clipsHere
        ? { minX: bMinX, minY: bMinY, maxX: bMaxX, maxY: bMaxY }
        : clip;
      for (let i = 0; i < n.childrenIds.length; i++) {
        measureVisibleBounds(n.childrenIds[i], nextClip);
      }
    };
    measureVisibleBounds(req.rootNodeId, null);

    if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) return null;
    const contentW = maxX - minX;
    const contentH = maxY - minY;
    const pad = 8 * dpr;
    const availW = Math.max(12, outW - pad * 2);
    const availH = Math.max(12, outH - pad * 2);
    scale = Math.min(availW / contentW, availH / contentH, 1.5 * dpr);
    offsetX = (outW - contentW * scale) * 0.5 - minX * scale;
    offsetY = (outH - contentH * scale) * 0.5 - minY * scale;
  } else {
    nodes = expanded.nodes;
    layout = getCachedResolvedLayout(
      req.rootNodeId,
      nodes,
      virtualW,
      virtualH,
      req.referencePixelsPerUnit,
      req.sprites,
      req.fonts,
      req.tmpStyles
    );
    scale = Math.min(outW / Math.max(1, virtualW), outH / Math.max(1, virtualH));
    offsetX = (outW - virtualW * scale) * 0.5;
    offsetY = (outH - virtualH * scale) * 0.5;
  }

  // Collect URLs to preload and build hierarchical paint tree (supporting mask clipping)
  const urlsToLoad = new Set<string>();
  const maxNodes = req.maxPaintedNodes ?? 900;
  let inspectedCount = 0;

  const collectUrls = (nodeId: string) => {
    if (inspectedCount >= maxNodes) return;
    const node = nodes[nodeId];
    const rect = layout[nodeId];
    if (!node || !rect || !node.active || !rect.activeInHierarchy) return;
    inspectedCount++;
    for (let i = 0; i < node.components.length; i++) {
      const c = node.components[i];
      if (!c.enabled) continue;
      if (c.type === 'Image' && c.spriteId) {
        const sp = req.sprites[c.spriteId];
        if (sp?.url) urlsToLoad.add(sp.url);
      } else if (c.type === 'RawImage' && c.textureId) {
        const tx = req.sprites[c.textureId];
        if (tx?.url) urlsToLoad.add(tx.url);
      }
    }
    for (let i = 0; i < node.childrenIds.length; i++) {
      collectUrls(node.childrenIds[i]);
    }
  };
  collectUrls(req.rootNodeId);

  const loadedImages = new Map<string, HTMLImageElement>();
  if (urlsToLoad.size > 0) {
    const urls = Array.from(urlsToLoad).slice(0, 80);
    const loaded = await Promise.all(urls.map((u) => loadImg(u)));
    for (let i = 0; i < urls.length; i++) {
      const im = loaded[i];
      if (im) loadedImages.set(urls[i], im);
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  if (req.backdropColor) {
    ctx.fillStyle = req.backdropColor;
    ctx.fillRect(0, 0, outW, outH);
  }

  let paintedCount = 0;

  const paintNode = (nodeId: string) => {
    if (paintedCount >= maxNodes) return;
    const node = nodes[nodeId];
    const rect = layout[nodeId];
    if (!node || !rect || !node.active || !rect.activeInHierarchy) return;

    let img: ImageComponent | undefined;
    let rawImg: RawImageComponent | undefined;
    let txt: TmpTextComponent | undefined;
    let clips = false;
    let hideMaskGraphic = false;
    for (let i = 0; i < node.components.length; i++) {
      const c = node.components[i];
      if (!c.enabled) continue;
      if (c.type === 'Image' && !img) img = c;
      else if (c.type === 'RawImage' && !rawImg) rawImg = c;
      else if (c.type === 'TMP_Text' && !txt) txt = c;
      else if (c.type === 'RectMask2D') clips = true;
      else if (c.type === 'Mask' || c.type === 'SoftMask') {
        clips = true;
        if (c.showMaskGraphic === false) hideMaskGraphic = true;
      }
    }

    const b = rect.canvasBounds;
    const x = offsetX + b.minX * scale;
    const y = offsetY + (virtualH - b.maxY) * scale;
    const w = b.width * scale;
    const h = b.height * scale;
    const inViewport = w >= 0.5 && h >= 0.5 && x + w >= 0 && y + h >= 0 && x <= outW && y <= outH;
    const alpha = Math.max(0, Math.min(1, rect.effectiveAlpha));

    if (inViewport && alpha > 0.005 && (img || rawImg || txt)) {
      paintedCount++;
      ctx.save();
      ctx.globalAlpha = alpha;

      if (img && !hideMaskGraphic) {
        const sprite = img.spriteId ? req.sprites[img.spriteId] : undefined;
        const loadedImg = sprite?.url ? loadedImages.get(sprite.url) : undefined;
        if (loadedImg && sprite) {
          const sr = sprite.spriteRect;
          let sx = 0;
          let sy = 0;
          let sw = loadedImg.naturalWidth;
          let sh = loadedImg.naturalHeight;
          if (sr) {
            const scaleX = sr.textureWidth > 0 ? loadedImg.naturalWidth / sr.textureWidth : 1;
            const scaleY = sr.textureHeight > 0 ? loadedImg.naturalHeight / sr.textureHeight : 1;
            sx = sr.x * scaleX;
            sy = sr.y * scaleY;
            sw = Math.max(1, sr.width * scaleX);
            sh = Math.max(1, sr.height * scaleY);
          }
          ctx.globalAlpha = alpha * img.color.a;
          drawTintedSprite(ctx, loadedImg, sx, sy, sw, sh, x, y, w, h, img.color);
        } else {
          ctx.fillStyle = rgbaCss(img.color, 1);
          ctx.fillRect(x, y, w, h);
        }
      }

      if (rawImg && !hideMaskGraphic) {
        const rawTex = rawImg.textureId ? req.sprites[rawImg.textureId] : undefined;
        const loadedTex = rawTex?.url ? loadedImages.get(rawTex.url) : undefined;
        if (loadedTex) {
          ctx.globalAlpha = alpha * rawImg.color.a;
          drawTintedSprite(
            ctx,
            loadedTex,
            0,
            0,
            loadedTex.naturalWidth,
            loadedTex.naturalHeight,
            x,
            y,
            w,
            h,
            rawImg.color
          );
        } else {
          ctx.fillStyle = rgbaCss(rawImg.color, 1);
          ctx.fillRect(x, y, w, h);
        }
      }

      if (txt && txt.text) {
        const fontSizePx =
          (txt.autoSize
            ? Math.min(
                txt.fontSizeMax,
                Math.max(txt.fontSizeMin, (h * 0.6) / Math.max(0.01, scale))
              )
            : txt.fontSize) * scale;
        if (fontSizePx >= 2.8) {
          const plain = txt.text.includes('<')
            ? txt.text.replace(/<[^>]+>/g, '').trim()
            : txt.text.trim();
          if (plain) {
            ctx.beginPath();
            ctx.rect(x, y, w, h);
            ctx.clip();
            const fontObj = txt.fontId ? req.fonts[txt.fontId] : undefined;
            const fam = fontObj?.familyName
              ? `"${fontObj.familyName}", Inter, sans-serif`
              : 'Inter, sans-serif';
            ctx.font = `${txt.fontStyle.italic ? 'italic ' : ''}${txt.fontStyle.bold ? '700 ' : '400 '}${Math.max(3, Math.round(fontSizePx * 10) / 10)}px ${fam}`;
            ctx.fillStyle = rgbaCss(txt.color, 1);
            ctx.textBaseline = 'middle';
            ctx.textAlign =
              txt.horizontalAlignment === 'Left'
                ? 'left'
                : txt.horizontalAlignment === 'Right'
                  ? 'right'
                  : 'center';
            const tx =
              txt.horizontalAlignment === 'Left'
                ? x + 2
                : txt.horizontalAlignment === 'Right'
                  ? x + w - 2
                  : x + w * 0.5;
            const ty =
              txt.verticalAlignment === 'Top'
                ? y + fontSizePx * 0.65
                : txt.verticalAlignment === 'Bottom'
                  ? y + h - fontSizePx * 0.65
                  : y + h * 0.5;
            ctx.fillText(plain.split('\n')[0].slice(0, 60), tx, ty, w);
          }
        }
      }

      ctx.restore();
    }

    if (node.childrenIds.length > 0) {
      if (clips) {
        if (!inViewport) return;
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, y, w, h);
        ctx.clip();
        for (let i = 0; i < node.childrenIds.length; i++) {
          paintNode(node.childrenIds[i]);
        }
        ctx.restore();
      } else {
        for (let i = 0; i < node.childrenIds.length; i++) {
          paintNode(node.childrenIds[i]);
        }
      }
    }
  };
  paintNode(req.rootNodeId);

  return new Promise<string | null>((resolve) => {
    try {
      canvas.toBlob((blob) => {
        if (blob) resolve(URL.createObjectURL(blob));
        else {
          try {
            resolve(canvas.toDataURL('image/png'));
          } catch {
            resolve(null);
          }
        }
      }, 'image/png');
    } catch {
      resolve(null);
    }
  });
}

/**
 * React hook returning a cached, idle-rendered Canvas2D thumbnail URL for a Screen,
 * Popup, or Prefab, with active consumer ref-counting so blob URLs are never revoked while mounted.
 */
export function useCachedScreenThumbnail(
  req: ThumbnailRenderRequest | null,
  enabled: boolean
): string | null {
  const fontLoadVersion = useFontLoadVersion();
  const key = req && enabled ? getThumbKey(req, fontLoadVersion) : null;
  const cached = key ? thumbLru.get(key) : undefined;
  const [resolved, setResolved] = useState<{ key: string; url: string } | null>(
    null
  );

  useEffect(() => {
    if (!key) return;
    activeThumbRefs.set(key, (activeThumbRefs.get(key) ?? 0) + 1);
    return () => {
      const next = (activeThumbRefs.get(key) ?? 1) - 1;
      if (next <= 0) {
        activeThumbRefs.delete(key);
        if (thumbLru.size > MAX_THUMB_LRU) {
          evictUnreferencedThumbs(30);
        }
      } else {
        activeThumbRefs.set(key, next);
      }
    };
  }, [key]);

  useEffect(() => {
    if (!key || !req || !enabled) return;
    const hit = thumbLru.get(key);
    if (hit) {
      thumbLru.delete(key);
      thumbLru.set(key, hit);
      setResolved((prev) =>
        prev?.key === key && prev.url === hit.url ? prev : { key, url: hit.url }
      );
      return;
    }

    let cancelled = false;
    let task = pendingByKey.get(key);
    if (!task) {
      task = new Promise<string | null>((resolve) => {
        renderQueue.push({ key, req, resolve });
        scheduleQueueDrain();
      });
      pendingByKey.set(key, task);
    }

    void task.then((url) => {
      if (!cancelled && url) {
        setResolved({ key, url });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [key, enabled]);

  if (cached) return cached.url;
  if (resolved && resolved.key === key) return resolved.url;
  return null;
}
