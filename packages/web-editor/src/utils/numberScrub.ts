export const SCRUB_DRAG_THRESHOLD_PX = 3;

export interface ScrubModifiers {
  shiftKey?: boolean;
  altKey?: boolean;
}

export interface ScrubStepParams {
  accumulated: number;
  deltaPx: number;
  dragSpeed: number;
  modifiers?: ScrubModifiers;
  min?: number;
  max?: number;
  integer?: boolean;
  precision?: number;
}

export interface ScrubStepResult {
  accumulated: number;
  value: number;
}

/**
 * Derive a comfortable units-per-pixel drag speed from a numeric field's step.
 * - Integer/pixel fields (`step >= 1`) default to `step` (1 unit per px).
 * - Fine decimal fields (`step < 1`, e.g. 0.05 or 0.1) default to at most 0.01/px
 *   so ~100px of drag smoothly spans 0.00 -> 1.00.
 */
export function resolveDefaultDragSpeed(step = 1, integer = false): number {
  const safeStep = Number.isFinite(step) && step > 0 ? step : 1;
  if (integer) {
    return Math.max(0.1, safeStep >= 1 ? safeStep : 1);
  }
  if (safeStep >= 1) {
    return safeStep;
  }
  return Math.min(safeStep, 0.01);
}

/**
 * Standard precision multipliers while scrubbing or stepping with arrow keys:
 * - Shift: 10x faster (coarse)
 * - Alt: 0.1x slower (fine precision)
 */
export function getScrubModifierMultiplier(modifiers?: ScrubModifiers): number {
  if (!modifiers) return 1;
  if (modifiers.shiftKey && !modifiers.altKey) return 10;
  if (modifiers.altKey && !modifiers.shiftKey) return 0.1;
  return 1;
}

export function clampNumber(value: number, min?: number, max?: number): number {
  let next = value;
  if (min !== undefined && Number.isFinite(min)) {
    next = Math.max(min, next);
  }
  if (max !== undefined && Number.isFinite(max)) {
    next = Math.min(max, next);
  }
  return next;
}

export function quantizeNumber(
  value: number,
  integer = false,
  precision = 2
): number {
  if (!Number.isFinite(value)) return 0;
  if (integer) {
    const rounded = Math.round(value);
    return Object.is(rounded, -0) ? 0 : rounded;
  }
  const safePrecision = Math.max(0, Math.min(6, Math.round(precision)));
  const factor = Math.pow(10, safePrecision);
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Compute the next continuous accumulator and quantized display/commit value
 * for one horizontal pointer movement increment.
 * Clamping the accumulator at `[min, max]` eliminates boundary dead-zones when
 * reversing drag direction after hitting a limit.
 */
export function computeNextScrubState({
  accumulated,
  deltaPx,
  dragSpeed,
  modifiers,
  min,
  max,
  integer = false,
  precision = 2,
}: ScrubStepParams): ScrubStepResult {
  const multiplier = getScrubModifierMultiplier(modifiers);
  const effectiveSpeed =
    Number.isFinite(dragSpeed) && dragSpeed > 0 ? dragSpeed : 1;
  const rawAccumulated = accumulated + deltaPx * effectiveSpeed * multiplier;
  const clampedAccumulated = clampNumber(rawAccumulated, min, max);
  const quantized = clampNumber(
    quantizeNumber(clampedAccumulated, integer, precision),
    min,
    max
  );
  return {
    accumulated: clampedAccumulated,
    value: Object.is(quantized, -0) ? 0 : quantized,
  };
}

/**
 * Parse a user-typed numeric draft string into a finite number (or null if invalid/empty).
 */
export function parseNumericDraft(raw: string): number | null {
  const trimmed = raw.trim().replace(',', '.');
  if (
    trimmed === '' ||
    trimmed === '-' ||
    trimmed === '+' ||
    trimmed === '.' ||
    trimmed === '-.' ||
    trimmed === '+.'
  ) {
    return null;
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return null;
  return Object.is(parsed, -0) ? 0 : parsed;
}

/**
 * Format a numeric value cleanly for display (strips floating-point noise and trailing zeros).
 */
export function formatNumericDisplay(
  value: number,
  integer = false,
  precision = 2
): string {
  const safe = quantizeNumber(value, integer, precision);
  return String(safe);
}
