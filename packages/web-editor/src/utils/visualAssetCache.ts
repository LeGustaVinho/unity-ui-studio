import { useEffect, useState } from 'react';
import type { SpriteRect } from '@unity-ui-studio/schema';

interface CacheEntry {
  url: string;
  isObjectUrl: boolean;
}

const MAX_CACHE_ENTRIES = 600;
const processedUrlCache = new Map<string, CacheEntry>();
const activeRefs = new Map<string, number>();
const pendingTasks = new Map<string, Promise<string | null>>();
const imageLoadCache = new Map<string, Promise<HTMLImageElement | null>>();
const MAX_IMAGE_CACHE = 300;
const idleWaiters = new Set<() => void>();

function notifyIfIdle(): void {
  if (pendingTasks.size === 0 && idleWaiters.size > 0) {
    const waiters = Array.from(idleWaiters);
    idleWaiters.clear();
    for (const resolve of waiters) resolve();
  }
}

export function hasPendingVisualAssetTasks(): boolean {
  return pendingTasks.size > 0;
}

/**
 * Resolves once all in-flight Canvas2D tint/crop rasterizations have completed.
 * Used by headless RenderView (`uistudio render`) to guarantee pixel-complete captures.
 */
export async function whenVisualAssetCacheIdle(): Promise<void> {
  if (pendingTasks.size === 0) return;
  let waiter: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    await new Promise<void>((resolve) => {
      waiter = resolve;
      idleWaiters.add(resolve);
      timer = setTimeout(resolve, 4000);
    });
  } finally {
    if (timer !== null) clearTimeout(timer);
    if (waiter) idleWaiters.delete(waiter);
  }
}

function loadSourceImage(url: string): Promise<HTMLImageElement | null> {
  const existing = imageLoadCache.get(url);
  if (existing) return existing;
  if (typeof Image === 'undefined') return Promise.resolve(null);

  const promise = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => {
      imageLoadCache.delete(url);
      resolve(null);
    };
    img.src = url;
  });

  if (imageLoadCache.size >= MAX_IMAGE_CACHE) {
    const oldest = imageLoadCache.keys().next().value;
    if (oldest !== undefined) imageLoadCache.delete(oldest);
  }
  imageLoadCache.set(url, promise);
  return promise;
}

function evictUnreferencedLruEntries(maxToRemove = 100): void {
  if (processedUrlCache.size < MAX_CACHE_ENTRIES) return;
  let removed = 0;
  for (const [k, entry] of processedUrlCache.entries()) {
    // NEVER revoke or evict a blob URL while mounted components still reference it
    if ((activeRefs.get(k) ?? 0) > 0) continue;
    processedUrlCache.delete(k);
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

function storeInLru(key: string, url: string, isObjectUrl: boolean): void {
  evictUnreferencedLruEntries(100);
  processedUrlCache.set(key, { url, isObjectUrl });
}

function buildKey(
  url: string,
  sr: SpriteRect | undefined,
  r255: number,
  g255: number,
  b255: number,
  maxDim: number
): string {
  const srKey = sr
    ? `${sr.x},${sr.y},${sr.width},${sr.height},${sr.textureWidth},${sr.textureHeight}`
    : 'full';
  return `${url}|${srKey}|${r255},${g255},${b255}|${maxDim}`;
}

async function renderProcessedCanvas(
  url: string,
  sr: SpriteRect | undefined,
  r255: number,
  g255: number,
  b255: number,
  maxDim: number
): Promise<string | null> {
  if (typeof document === 'undefined') return null;
  const img = await loadSourceImage(url);
  if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) return null;

  // Scale sprite sub-rect into natural image pixel space if preview resolution differs from metadata
  let sx = 0;
  let sy = 0;
  let sw = img.naturalWidth;
  let sh = img.naturalHeight;
  if (sr) {
    const scaleX = sr.textureWidth > 0 ? img.naturalWidth / sr.textureWidth : 1;
    const scaleY = sr.textureHeight > 0 ? img.naturalHeight / sr.textureHeight : 1;
    sx = sr.x * scaleX;
    sy = sr.y * scaleY;
    sw = Math.max(1, sr.width * scaleX);
    sh = Math.max(1, sr.height * scaleY);
  }

  let dw = Math.max(1, Math.round(sw));
  let dh = Math.max(1, Math.round(sh));
  if (maxDim > 0 && (dw > maxDim || dh > maxDim)) {
    const scale = maxDim / Math.max(dw, dh);
    dw = Math.max(1, Math.round(dw * scale));
    dh = Math.max(1, Math.round(dh * scale));
  }

  const canvas = document.createElement('canvas');
  canvas.width = dw;
  canvas.height = dh;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.clearRect(0, 0, dw, dh);
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);

  const isTinted = r255 < 254 || g255 < 254 || b255 < 254;
  if (isTinted) {
    // Exact Unity uGUI straight-alpha sRGB channel multiply (avoids premultiplied Canvas2D halo artifacts)
    try {
      const imgData = ctx.getImageData(0, 0, dw, dh);
      const data = imgData.data;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] === 0) continue;
        data[i] = (data[i] * r255 + 127) / 255 | 0;
        data[i + 1] = (data[i + 1] * g255 + 127) / 255 | 0;
        data[i + 2] = (data[i + 2] * b255 + 127) / 255 | 0;
      }
      ctx.putImageData(imgData, 0, 0);
    } catch {
      // Fallback for tainted canvases where getImageData is blocked
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = `rgb(${r255},${g255},${b255})`;
      ctx.fillRect(0, 0, dw, dh);
      ctx.globalCompositeOperation = 'destination-in';
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  return new Promise<string | null>((resolve) => {
    try {
      canvas.toBlob((blob) => {
        if (blob) {
          resolve(URL.createObjectURL(blob));
        } else {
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
 * Synchronous lookup + async generation of a GPU-friendly cropped and/or RGB-tinted
 * sprite blob URL. Eliminates per-node SVG <filter><feColorMatrix> and multi-sprite
 * nested <svg> DOM overhead during 60 FPS pan/zoom.
 */
export function requestProcessedSpriteUrl(
  url: string,
  sr: SpriteRect | undefined,
  r: number,
  g: number,
  b: number,
  maxDim = 0
): { key: string | null; cachedUrl: string | null; promise: Promise<string | null> | null } {
  const r255 = Math.max(0, Math.min(255, Math.round(r * 255)));
  const g255 = Math.max(0, Math.min(255, Math.round(g * 255)));
  const b255 = Math.max(0, Math.min(255, Math.round(b * 255)));

  if (!sr && r255 >= 254 && g255 >= 254 && b255 >= 254 && maxDim === 0) {
    return { key: null, cachedUrl: url, promise: null };
  }

  const key = buildKey(url, sr, r255, g255, b255, maxDim);
  const hit = processedUrlCache.get(key);
  if (hit) {
    // Promote LRU
    processedUrlCache.delete(key);
    processedUrlCache.set(key, hit);
    return { key, cachedUrl: hit.url, promise: null };
  }

  let task = pendingTasks.get(key);
  if (!task) {
    task = renderProcessedCanvas(url, sr, r255, g255, b255, maxDim)
      .then((resUrl) => {
        if (resUrl) {
          storeInLru(key, resUrl, resUrl.startsWith('blob:'));
        }
        return resUrl;
      })
      .finally(() => {
        pendingTasks.delete(key);
        notifyIfIdle();
      });
    pendingTasks.set(key, task);
  }

  return { key, cachedUrl: null, promise: task };
}

/**
 * React hook that returns a GPU-composited blob URL for a cropped/tinted sprite,
 * ref-counting active consumers so LRU eviction never revokes an in-use ObjectURL.
 */
export function useProcessedSpriteUrl(
  url: string | undefined,
  sr: SpriteRect | undefined,
  r: number,
  g: number,
  b: number,
  enabled: boolean,
  maxDim = 0
): string | null {
  const [, setTick] = useState(0);

  const req =
    enabled && url
      ? requestProcessedSpriteUrl(url, sr, r, g, b, maxDim)
      : { key: null, cachedUrl: null, promise: null };

  useEffect(() => {
    const key = req.key;
    if (!key) return;
    activeRefs.set(key, (activeRefs.get(key) ?? 0) + 1);
    return () => {
      const next = (activeRefs.get(key) ?? 1) - 1;
      if (next <= 0) {
        activeRefs.delete(key);
        if (processedUrlCache.size > MAX_CACHE_ENTRIES) {
          evictUnreferencedLruEntries(50);
        }
      } else {
        activeRefs.set(key, next);
      }
    };
  }, [req.key]);

  useEffect(() => {
    if (!req.promise) return;
    let cancelled = false;
    void req.promise.then((res) => {
      if (!cancelled && res) {
        setTick((n) => n + 1);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [req.promise]);

  return req.cachedUrl;
}
