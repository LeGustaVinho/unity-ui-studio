import { FontAsset } from '@unity-ui-studio/schema';
import { clearTextMeasureCache } from './textMeasure';
import { clearLayoutCache } from './layoutCache';

const loadedFontFamilies = new Set<string>();

/**
 * Dynamically registers imported or Unity-synced .ttf/.otf/.woff2 fonts in the
 * browser's FontFaceSet so TMP_Text renders with the real game typeface.
 */
export async function ensureFontLoaded(font: FontAsset): Promise<void> {
  if (!font.url) return;
  const key = `${font.familyName}::${font.url}`;
  if (loadedFontFamilies.has(key)) return;
  loadedFontFamilies.add(key);

  try {
    const face = new FontFace(font.familyName, `url("${font.url}")`);
    const loaded = await face.load();
    document.fonts.add(loaded);
    clearTextMeasureCache();
    clearLayoutCache();
  } catch (err) {
    console.warn(`[FontLoader] Failed to load font ${font.name}:`, err);
    loadedFontFamilies.delete(key);
  }
}

export function ensureAllFontsLoaded(fonts: Record<string, FontAsset>): void {
  for (const font of Object.values(fonts)) {
    void ensureFontLoaded(font);
  }
}
