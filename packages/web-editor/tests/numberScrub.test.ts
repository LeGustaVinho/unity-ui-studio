import { describe, expect, it } from 'vitest';
import {
  clampNumber,
  computeNextScrubState,
  formatNumericDisplay,
  getScrubModifierMultiplier,
  parseNumericDraft,
  quantizeNumber,
  resolveDefaultDragSpeed,
  SCRUB_DRAG_THRESHOLD_PX,
} from '../src/utils/numberScrub';

describe('Inspector horizontal numeric scrubbing utilities', () => {
  it('uses a 3px drag threshold and sensible default drag speeds', () => {
    expect(SCRUB_DRAG_THRESHOLD_PX).toBe(3);
    expect(resolveDefaultDragSpeed(1, false)).toBe(1);
    expect(resolveDefaultDragSpeed(5, false)).toBe(5);
    expect(resolveDefaultDragSpeed(0.1, false)).toBe(0.01);
    expect(resolveDefaultDragSpeed(0.05, false)).toBe(0.01);
    expect(resolveDefaultDragSpeed(0.005, false)).toBe(0.005);
    expect(resolveDefaultDragSpeed(1, true)).toBe(1);
  });

  it('computes precision multipliers for Shift (10x) and Alt (0.1x)', () => {
    expect(getScrubModifierMultiplier()).toBe(1);
    expect(getScrubModifierMultiplier({ shiftKey: true })).toBe(10);
    expect(getScrubModifierMultiplier({ altKey: true })).toBe(0.1);
    expect(getScrubModifierMultiplier({ shiftKey: true, altKey: true })).toBe(1);
  });

  it('increases on rightward drag and decreases on leftward drag', () => {
    const right = computeNextScrubState({
      accumulated: 100,
      deltaPx: 25,
      dragSpeed: 1,
    });
    expect(right.value).toBe(125);
    expect(right.accumulated).toBe(125);

    const left = computeNextScrubState({
      accumulated: right.accumulated,
      deltaPx: -40,
      dragSpeed: 1,
    });
    expect(left.value).toBe(85);
  });

  it('supports Shift coarse and Alt fine increments seamlessly mid-drag without jumps', () => {
    const step1 = computeNextScrubState({
      accumulated: 10,
      deltaPx: 5,
      dragSpeed: 1,
      modifiers: { shiftKey: true },
    });
    expect(step1.value).toBe(60);

    const step2 = computeNextScrubState({
      accumulated: step1.accumulated,
      deltaPx: 5,
      dragSpeed: 1,
      modifiers: { altKey: true },
      precision: 2,
    });
    expect(step2.value).toBe(60.5);
  });

  it('clamps accumulator at min/max bounds so reversing direction has zero dead-zone', () => {
    const hitMax = computeNextScrubState({
      accumulated: 0.95,
      deltaPx: 200,
      dragSpeed: 0.01,
      min: 0,
      max: 1,
      precision: 3,
    });
    expect(hitMax.value).toBe(1);
    expect(hitMax.accumulated).toBe(1);

    // Immediately dragging 10px left drops right below 1.0 instead of eating dead-zone travel
    const reversed = computeNextScrubState({
      accumulated: hitMax.accumulated,
      deltaPx: -10,
      dragSpeed: 0.01,
      min: 0,
      max: 1,
      precision: 3,
    });
    expect(reversed.value).toBe(0.9);
  });

  it('accumulates sub-integer drag deltas smoothly for integer fields', () => {
    let acc = 0;
    let lastVal = 0;
    for (let i = 0; i < 4; i++) {
      const res = computeNextScrubState({
        accumulated: acc,
        deltaPx: 2,
        dragSpeed: 0.25,
        integer: true,
      });
      acc = res.accumulated;
      lastVal = res.value;
    }
    // 4 * 2px * 0.25 = 2
    expect(lastVal).toBe(2);
  });

  it('eliminates IEEE-754 floating point artifacts and negative zero', () => {
    expect(quantizeNumber(0.1 + 0.2, false, 2)).toBe(0.3);
    expect(Object.is(quantizeNumber(-0, false, 2), -0)).toBe(false);
    expect(clampNumber(5, 0, 3)).toBe(3);
    expect(formatNumericDisplay(120.0, false, 2)).toBe('120');
    expect(formatNumericDisplay(0.2500001, false, 2)).toBe('0.25');
  });

  it('parses valid user draft inputs and rejects partial/non-numeric strings', () => {
    expect(parseNumericDraft('42')).toBe(42);
    expect(parseNumericDraft(' -12.5 ')).toBe(-12.5);
    expect(parseNumericDraft('0,75')).toBe(0.75);
    expect(parseNumericDraft('-0')).toBe(0);
    expect(parseNumericDraft('')).toBeNull();
    expect(parseNumericDraft('-')).toBeNull();
    expect(parseNumericDraft('.')).toBeNull();
    expect(parseNumericDraft('abc')).toBeNull();
  });
});
