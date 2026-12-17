import { RGBA } from '@unity-ui-studio/schema';

export function clamp01(v: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
}

export function rgbaToCss(c: RGBA): string {
  const r = Math.round(clamp01(c.r) * 255);
  const g = Math.round(clamp01(c.g) * 255);
  const b = Math.round(clamp01(c.b) * 255);
  const a = clamp01(c.a);
  return `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
}

export function rgbaToHex(c: RGBA): string {
  const hex = (n: number) =>
    Math.round(clamp01(n) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${hex(c.r)}${hex(c.g)}${hex(c.b)}`;
}

export function rgbaToHex8(c: RGBA): string {
  const hex = (n: number) =>
    Math.round(clamp01(n) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${hex(c.r)}${hex(c.g)}${hex(c.b)}${hex(c.a)}`.toUpperCase();
}

export function hexToRgba(hex: string, alpha = 1): RGBA {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16) / 255;
    const g = parseInt(clean[1] + clean[1], 16) / 255;
    const b = parseInt(clean[2] + clean[2], 16) / 255;
    return { r: clamp01(r), g: clamp01(g), b: clamp01(b), a: clamp01(alpha) };
  }
  if (clean.length === 6 || clean.length === 8) {
    const r = parseInt(clean.slice(0, 2), 16) / 255;
    const g = parseInt(clean.slice(2, 4), 16) / 255;
    const b = parseInt(clean.slice(4, 6), 16) / 255;
    const a =
      clean.length === 8 ? parseInt(clean.slice(6, 8), 16) / 255 : alpha;
    return { r: clamp01(r), g: clamp01(g), b: clamp01(b), a: clamp01(a) };
  }
  return { r: 1, g: 1, b: 1, a: clamp01(alpha) };
}

export function isWhiteOpaque(c: RGBA): boolean {
  return (
    Math.abs(c.r - 1) < 0.004 &&
    Math.abs(c.g - 1) < 0.004 &&
    Math.abs(c.b - 1) < 0.004 &&
    Math.abs(c.a - 1) < 0.004
  );
}
