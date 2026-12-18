import { TextMeasureInput } from '@unity-ui-studio/layout-engine';
import { Vec2 } from '@unity-ui-studio/schema';
import { stripTmpRichText } from './tmpRichText';

let measureCtx: CanvasRenderingContext2D | null = null;
let lastCtxFont = '';
const measureCache = new Map<string, Vec2>();
const MAX_CACHE_SIZE = 16000;
const EVICT_BATCH = 4000;

export function clearTextMeasureCache(): void {
  measureCache.clear();
}

function getMeasureCtx(): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  if (!measureCtx) {
    const canvas = document.createElement('canvas');
    measureCtx = canvas.getContext('2d');
    lastCtxFont = '';
  }
  return measureCtx;
}

/**
 * Browser-side Canvas2D text measurement for TMP_Text preferredWidth/preferredHeight
 * inside ContentSizeFitter and LayoutGroups (uses the real loaded web font family).
 * Uses O(W) word-width accumulation and true LRU eviction for sustained 60 FPS.
 */
export function measureBrowserText(input: TextMeasureInput): Vec2 {
  const lineHeight = Math.max(
    input.fontSize * 0.85,
    input.fontSize * (1.15 + input.lineSpacing * 0.015)
  );
  const rawInput = input.text ?? '';
  if (!rawInput) return { x: 0, y: lineHeight };
  const richTextEnabled = input.richText !== false;
  const stripped =
    richTextEnabled && rawInput.includes('<')
      ? stripTmpRichText(rawInput, input.tmpStyles)
      : rawInput;
  const raw = input.upperCase
    ? stripped.toUpperCase()
    : input.lowerCase
      ? stripped.toLowerCase()
      : stripped;
  if (!raw) return { x: 0, y: lineHeight };

  const roundedFontSize = Math.round(input.fontSize * 2) / 2;
  const cacheKey = `${input.fontFamily ?? ''}|${roundedFontSize}|${input.bold ? 1 : 0}${input.italic ? 1 : 0}${input.upperCase ? 1 : 0}${input.lowerCase ? 1 : 0}${input.wordWrapping ? 1 : 0}${richTextEnabled ? 1 : 0}|${input.characterSpacing}|${input.lineSpacing}|${input.maxWidth === null ? 'n' : Math.round(input.maxWidth)}|${raw}`;
  const cached = measureCache.get(cacheKey);
  if (cached) {
    // Promote hit to MRU
    measureCache.delete(cacheKey);
    measureCache.set(cacheKey, cached);
    return cached;
  }

  const storeResult = (res: Vec2): Vec2 => {
    if (measureCache.size >= MAX_CACHE_SIZE) {
      let removed = 0;
      for (const k of measureCache.keys()) {
        measureCache.delete(k);
        if (++removed >= EVICT_BATCH) break;
      }
    }
    measureCache.set(cacheKey, res);
    return res;
  };

  const ctx = getMeasureCtx();
  if (!ctx) {
    const charW = input.fontSize * (input.bold ? 0.6 : 0.55);
    return storeResult({ x: raw.length * charW, y: lineHeight });
  }

  const family = input.fontFamily
    ? `"${input.fontFamily}", Inter, sans-serif`
    : 'Inter, -apple-system, BlinkMacSystemFont, sans-serif';
  const nextFont = `${input.italic ? 'italic ' : ''}${input.bold ? '700 ' : '400 '}${input.fontSize}px ${family}`;
  if (lastCtxFont !== nextFont) {
    ctx.font = nextFont;
    lastCtxFont = nextFont;
  }

  const charSpacingPx = input.fontSize * (input.characterSpacing * 0.01);
  const measureSegmentWidth = (text: string): number => {
    if (!text) return 0;
    const base = ctx.measureText(text).width;
    const extraSpacing = Math.max(0, text.length - 1) * charSpacingPx;
    return Math.max(0, base + extraSpacing);
  };

  const paragraphs = raw.split('\n');
  if (!input.wordWrapping || input.maxWidth === null || input.maxWidth <= 1) {
    let maxW = 0;
    for (let i = 0; i < paragraphs.length; i++) {
      maxW = Math.max(maxW, measureSegmentWidth(paragraphs[i]));
    }
    return storeResult({
      x: maxW > 0 ? Math.ceil(maxW) + 1 : 0,
      y: Math.ceil(paragraphs.length * lineHeight),
    });
  }

  // O(W) word-width accumulation (each word measured once instead of O(W^2) prefix re-measurement)
  const spaceAdvance = Math.max(0, ctx.measureText(' ').width + charSpacingPx * 2);
  const wordWidthCache = new Map<string, number>();
  let totalLines = 0;
  let widest = 0;
  for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
    const p = paragraphs[pIdx];
    if (!p) {
      totalLines++;
      continue;
    }
    const words = p.split(/\s+/);
    let currentWidth = 0;
    let hasWordsOnLine = false;
    let lines = 1;
    for (let wIdx = 0; wIdx < words.length; wIdx++) {
      const word = words[wIdx];
      if (!word) continue;
      let wWidth = wordWidthCache.get(word);
      if (wWidth === undefined) {
        wWidth = Math.max(0, measureSegmentWidth(word));
        wordWidthCache.set(word, wWidth);
      }
      if (!hasWordsOnLine) {
        currentWidth = wWidth;
        hasWordsOnLine = true;
      } else {
        const candidateWidth = currentWidth + spaceAdvance + wWidth;
        if (candidateWidth > input.maxWidth) {
          if (currentWidth > widest) widest = currentWidth;
          lines++;
          currentWidth = wWidth;
        } else {
          currentWidth = candidateWidth;
        }
      }
    }
    if (hasWordsOnLine && currentWidth > widest) {
      widest = currentWidth;
    }
    totalLines += lines;
  }

  return storeResult({
    x: widest > 0 ? Math.ceil(widest) + 1 : 0,
    y: Math.ceil(Math.max(1, totalLines) * lineHeight),
  });
}
