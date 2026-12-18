import { useSyncExternalStore } from 'react';
import { FontAsset } from '@unity-ui-studio/schema';
import { clearTextMeasureCache } from './textMeasure';
import { clearLayoutCache } from './layoutCache';

const loadedFontPromises = new Map<string, Promise<void>>();
let fontLoadVersion = 0;
const fontLoadListeners = new Set<() => void>();
let pendingNotifyTimer: ReturnType<typeof setTimeout> | null = null;
let batchDepth = 0;
let dirtyDuringBatch = false;

function flushFontLoadNotification(): void {
  if (pendingNotifyTimer) {
    clearTimeout(pendingNotifyTimer);
    pendingNotifyTimer = null;
  }
  dirtyDuringBatch = false;
  fontLoadVersion++;
  clearTextMeasureCache();
  clearLayoutCache();
  for (const listener of fontLoadListeners) {
    listener();
  }
}

function scheduleFontLoadNotification(): void {
  if (batchDepth > 0) {
    dirtyDuringBatch = true;
    return;
  }
  if (pendingNotifyTimer) return;
  pendingNotifyTimer = setTimeout(flushFontLoadNotification, 48);
}

export function getFontLoadVersion(): number {
  return fontLoadVersion;
}

export function subscribeFontLoadVersion(listener: () => void): () => void {
  fontLoadListeners.add(listener);
  return () => {
    fontLoadListeners.delete(listener);
  };
}

/**
 * React hook that re-renders whenever a dynamically loaded Unity/custom web font
 * becomes available, ensuring TMP_Text AutoSize and ContentSizeFitter/LayoutGroup
 * measurements always use exact loaded font metrics instead of fallback metrics.
 */
export function useFontLoadVersion(): number {
  return useSyncExternalStore(
    subscribeFontLoadVersion,
    getFontLoadVersion,
    getFontLoadVersion
  );
}

/**
 * Dynamically registers imported or Unity-synced .ttf/.otf/.woff2 fonts in the
 * browser's FontFaceSet so TMP_Text renders with the real game typeface.
 */
export async function ensureFontLoaded(font: FontAsset): Promise<void> {
  if (!font.url || typeof FontFace === 'undefined' || typeof document === 'undefined') {
    return;
  }
  const key = `${font.familyName}::${font.url}`;
  const existing = loadedFontPromises.get(key);
  if (existing) return existing;

  const task = (async () => {
    try {
      const face = new FontFace(font.familyName, `url("${font.url}")`);
      const loaded = await face.load();
      document.fonts.add(loaded);
      scheduleFontLoadNotification();
    } catch (err) {
      console.warn(`[FontLoader] Failed to load font ${font.name}:`, err);
      loadedFontPromises.delete(key);
    }
  })();

  loadedFontPromises.set(key, task);
  return task;
}

export async function ensureAllFontsLoaded(
  fonts: Record<string, FontAsset>,
  onProgress?: (loaded: number, total: number, fontName: string) => void
): Promise<void> {
  const entries = Object.values(fonts).filter((font) => Boolean(font.url));
  if (entries.length === 0) return;

  let loaded = 0;
  const total = entries.length;
  batchDepth++;
  try {
    const tasks = entries.map((font) =>
      ensureFontLoaded(font).finally(() => {
        loaded += 1;
        onProgress?.(loaded, total, font.name || font.familyName);
      })
    );
    await Promise.allSettled(tasks);
  } finally {
    batchDepth = Math.max(0, batchDepth - 1);
    if (batchDepth === 0 && dirtyDuringBatch) {
      flushFontLoadNotification();
    }
  }
}
