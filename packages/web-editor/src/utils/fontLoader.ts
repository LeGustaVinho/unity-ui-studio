import { useSyncExternalStore } from 'react';
import { FontAsset } from '@unity-ui-studio/schema';
import { clearTextMeasureCache } from './textMeasure';
import { clearLayoutCache } from './layoutCache';

const loadedFontPromises = new Map<string, Promise<void>>();
let fontLoadVersion = 0;
const fontLoadListeners = new Set<() => void>();

function notifyFontLoaded(): void {
  fontLoadVersion++;
  clearTextMeasureCache();
  clearLayoutCache();
  for (const listener of fontLoadListeners) {
    listener();
  }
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
      notifyFontLoaded();
    } catch (err) {
      console.warn(`[FontLoader] Failed to load font ${font.name}:`, err);
      loadedFontPromises.delete(key);
    }
  })();

  loadedFontPromises.set(key, task);
  return task;
}

export async function ensureAllFontsLoaded(
  fonts: Record<string, FontAsset>
): Promise<void> {
  const tasks: Promise<void>[] = [];
  for (const font of Object.values(fonts)) {
    if (font.url) {
      tasks.push(ensureFontLoaded(font));
    }
  }
  if (tasks.length > 0) {
    await Promise.allSettled(tasks);
  }
}
