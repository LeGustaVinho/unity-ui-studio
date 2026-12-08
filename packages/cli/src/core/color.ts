import type { LayoutPadding, RGBA, Vec2 } from '@unity-ui-studio/schema';
import { validationError } from './errors.js';

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

const NAMED_COLORS: Record<string, string> = {
  white: '#ffffff',
  black: '#000000',
  red: '#ff0000',
  green: '#00ff00',
  blue: '#0000ff',
  yellow: '#ffff00',
  cyan: '#00ffff',
  magenta: '#ff00ff',
  gray: '#808080',
  grey: '#808080',
  transparent: '#00000000',
};

/**
 * Parses a color from:
 * - RGBA object ({ r, g, b, a } in 0..1 or 0..255 if any rgb > 1)
 * - Hex strings (#RGB, #RGBA, #RRGGBB, #RRGGBBAA)
 * - CSS rgb(r, g, b) / rgba(r, g, b, a)
 * - Named colors (white, black, transparent, ...)
 */
export function parseColor(input: unknown): RGBA {
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    const o = input as Record<string, unknown>;
    const r = Number(o.r);
    const g = Number(o.g);
    const b = Number(o.b);
    const a = o.a === undefined ? 1 : Number(o.a);
    if ([r, g, b, a].every((v) => Number.isFinite(v))) {
      const scale = r > 1 || g > 1 || b > 1 ? 255 : 1;
      const aScale = a > 1 ? 255 : 1;
      return {
        r: round3(clamp01(r / scale)),
        g: round3(clamp01(g / scale)),
        b: round3(clamp01(b / scale)),
        a: round3(clamp01(a / aScale)),
      };
    }
  }

  if (typeof input === 'string') {
    const trimmed = input.trim();
    const lower = trimmed.toLowerCase();
    const resolved = NAMED_COLORS[lower] ?? trimmed;

    if (resolved.startsWith('#')) {
      const hex = resolved.slice(1);
      if (/^[0-9a-fA-F]{3}$/.test(hex)) {
        return {
          r: round3(parseInt(hex[0] + hex[0], 16) / 255),
          g: round3(parseInt(hex[1] + hex[1], 16) / 255),
          b: round3(parseInt(hex[2] + hex[2], 16) / 255),
          a: 1,
        };
      }
      if (/^[0-9a-fA-F]{4}$/.test(hex)) {
        return {
          r: round3(parseInt(hex[0] + hex[0], 16) / 255),
          g: round3(parseInt(hex[1] + hex[1], 16) / 255),
          b: round3(parseInt(hex[2] + hex[2], 16) / 255),
          a: round3(parseInt(hex[3] + hex[3], 16) / 255),
        };
      }
      if (/^[0-9a-fA-F]{6}$/.test(hex)) {
        return {
          r: round3(parseInt(hex.slice(0, 2), 16) / 255),
          g: round3(parseInt(hex.slice(2, 4), 16) / 255),
          b: round3(parseInt(hex.slice(4, 6), 16) / 255),
          a: 1,
        };
      }
      if (/^[0-9a-fA-F]{8}$/.test(hex)) {
        return {
          r: round3(parseInt(hex.slice(0, 2), 16) / 255),
          g: round3(parseInt(hex.slice(2, 4), 16) / 255),
          b: round3(parseInt(hex.slice(4, 6), 16) / 255),
          a: round3(parseInt(hex.slice(6, 8), 16) / 255),
        };
      }
    }

    const rgbMatch =
      /^rgba?\(\s*([0-9.]+%?)\s*[,\s]\s*([0-9.]+%?)\s*[,\s]\s*([0-9.]+%?)(?:\s*[,/]\s*([0-9.]+%?))?\s*\)$/i.exec(
        resolved
      );
    if (rgbMatch) {
      const parseChannel = (token: string) =>
        token.endsWith('%')
          ? clamp01(parseFloat(token) / 100)
          : clamp01(parseFloat(token) / 255);
      const parseAlpha = (token?: string) => {
        if (!token) return 1;
        return token.endsWith('%')
          ? clamp01(parseFloat(token) / 100)
          : clamp01(parseFloat(token));
      };
      return {
        r: round3(parseChannel(rgbMatch[1])),
        g: round3(parseChannel(rgbMatch[2])),
        b: round3(parseChannel(rgbMatch[3])),
        a: round3(parseAlpha(rgbMatch[4])),
      };
    }
  }

  throw validationError(
    `Invalid color value: ${JSON.stringify(input)}. Expected #RRGGBB, #RRGGBBAA, rgba(...), or {r,g,b,a}.`
  );
}

export function rgbaToHex(c: RGBA, includeAlphaWhenOpaque = false): string {
  const toByte = (v: number) =>
    Math.round(clamp01(v) * 255)
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  const base = `#${toByte(c.r)}${toByte(c.g)}${toByte(c.b)}`;
  if (includeAlphaWhenOpaque || c.a < 0.999) {
    return `${base}${toByte(c.a)}`;
  }
  return base;
}

export function rgbaToCss(c: RGBA): string {
  const r = Math.round(clamp01(c.r) * 255);
  const g = Math.round(clamp01(c.g) * 255);
  const b = Math.round(clamp01(c.b) * 255);
  return `rgba(${r}, ${g}, ${b}, ${round3(clamp01(c.a))})`;
}

/**
 * Parses a Vec2 from "x,y", "WxH", [x, y], or { x, y }.
 */
export function parseVec2(input: unknown, label = 'vec2'): Vec2 {
  if (Array.isArray(input) && input.length === 2) {
    const x = Number(input[0]);
    const y = Number(input[1]);
    if (Number.isFinite(x) && Number.isFinite(y)) return { x, y };
  }
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    const o = input as Record<string, unknown>;
    const x = Number(o.x);
    const y = Number(o.y);
    if (Number.isFinite(x) && Number.isFinite(y)) return { x, y };
  }
  if (typeof input === 'string') {
    const m = /^\s*(-?[0-9.]+)\s*[,xX×]\s*(-?[0-9.]+)\s*$/.exec(input);
    if (m) {
      const x = Number(m[1]);
      const y = Number(m[2]);
      if (Number.isFinite(x) && Number.isFinite(y)) return { x, y };
    }
  }
  throw validationError(
    `Invalid ${label} value: ${JSON.stringify(input)}. Expected "x,y", [x,y], or {x,y}.`
  );
}

/**
 * Parses LayoutPadding from:
 * - number (all 4 sides)
 * - [horizontal, vertical]
 * - [left, right, top, bottom]
 * - "l,r,t,b" or "h,v" or "all"
 * - { left, right, top, bottom }
 */
export function parsePadding(input: unknown): LayoutPadding {
  if (typeof input === 'number' && Number.isFinite(input)) {
    return { left: input, right: input, top: input, bottom: input };
  }
  if (Array.isArray(input)) {
    const nums = input.map(Number);
    if (nums.every(Number.isFinite)) {
      if (nums.length === 1) {
        return { left: nums[0], right: nums[0], top: nums[0], bottom: nums[0] };
      }
      if (nums.length === 2) {
        return { left: nums[0], right: nums[0], top: nums[1], bottom: nums[1] };
      }
      if (nums.length === 4) {
        return { left: nums[0], right: nums[1], top: nums[2], bottom: nums[3] };
      }
    }
  }
  if (typeof input === 'string') {
    const parts = input.split(',').map((s) => Number(s.trim()));
    if (parts.every(Number.isFinite)) {
      if (parts.length === 1) {
        return { left: parts[0], right: parts[0], top: parts[0], bottom: parts[0] };
      }
      if (parts.length === 2) {
        return { left: parts[0], right: parts[0], top: parts[1], bottom: parts[1] };
      }
      if (parts.length === 4) {
        return { left: parts[0], right: parts[1], top: parts[2], bottom: parts[3] };
      }
    }
  }
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    const o = input as Record<string, unknown>;
    const left = Number(o.left ?? 0);
    const right = Number(o.right ?? 0);
    const top = Number(o.top ?? 0);
    const bottom = Number(o.bottom ?? 0);
    if ([left, right, top, bottom].every(Number.isFinite)) {
      return { left, right, top, bottom };
    }
  }
  throw validationError(
    `Invalid padding value: ${JSON.stringify(input)}. Expected number, [h,v], [l,r,t,b], or {left,right,top,bottom}.`
  );
}
