import { TextMeasureInput } from '@unity-ui-studio/layout-engine';
import { Vec2 } from '@unity-ui-studio/schema';
import { stripTmpRichText } from './tmpRichText';

let measureCtx: CanvasRenderingContext2D | null = null;
const measureCache = new Map<string, Vec2>();
const MAX_CACHE_SIZE = 8000;

export function clearTextMeasureCache(): void {
  measureCache.clear();
}

function getMeasureCtx(): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  if (!measureCtx) {
    const canvas = document.createElement('canvas');
    measureCtx = canvas.getContext('2d');
  }
  return measureCtx;
}

/**
 * Browser-side Canvas2D text measurement for TMP_Text preferredWidth/preferredHeight
 * inside ContentSizeFitter and LayoutGroups (uses the real loaded web font family).
 * Results are cached per font/style/text tuple for fast repeated layout passes.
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

  const cacheKey = `${input.fontFamily ?? ''}|${input.fontSize}|${input.bold ? 1 : 0}${input.italic ? 1 : 0}${input.upperCase ? 1 : 0}${input.lowerCase ? 1 : 0}${input.wordWrapping ? 1 : 0}${richTextEnabled ? 1 : 0}|${input.characterSpacing}|${input.lineSpacing}|${input.maxWidth === null ? 'n' : Math.round(input.maxWidth)}|${raw}`;
  const cached = measureCache.get(cacheKey);
  if (cached) return cached;

  const storeResult = (res: Vec2): Vec2 => {
    if (measureCache.size >= MAX_CACHE_SIZE) {
      measureCache.clear();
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
  ctx.font = `${input.italic ? 'italic ' : ''}${input.bold ? '700 ' : '400 '}${input.fontSize}px ${family}`;

  const measureLineWidth = (line: string): number => {
    const base = ctx.measureText(line).width;
    const extraSpacing =
      Math.max(0, line.length - 1) * input.fontSize * (input.characterSpacing * 0.01);
    return Math.max(0, base + extraSpacing);
  };

  const paragraphs = raw.split('\n');
  if (!input.wordWrapping || input.maxWidth === null || input.maxWidth <= 1) {
    let maxW = 0;
    for (const p of paragraphs) {
      maxW = Math.max(maxW, measureLineWidth(p));
    }
    return storeResult({
      x: maxW > 0 ? Math.ceil(maxW) + 1 : 0,
      y: Math.ceil(paragraphs.length * lineHeight),
    });
  }

  let totalLines = 0;
  let widest = 0;
  for (const p of paragraphs) {
    if (!p) {
      totalLines++;
      continue;
    }
    const words = p.split(/\s+/);
    let currentLine = '';
    let lines = 1;
    for (const word of words) {
      const candidate = currentLine ? `${currentLine} ${word}` : word;
      if (measureLineWidth(candidate) > input.maxWidth && currentLine) {
        widest = Math.max(widest, measureLineWidth(currentLine));
        lines++;
        currentLine = word;
      } else {
        currentLine = candidate;
      }
    }
    if (currentLine) {
      widest = Math.max(widest, measureLineWidth(currentLine));
    }
    totalLines += lines;
  }

  return storeResult({
    x: widest > 0 ? Math.ceil(widest) + 1 : 0,
    y: Math.ceil(Math.max(1, totalLines) * lineHeight),
  });
}
