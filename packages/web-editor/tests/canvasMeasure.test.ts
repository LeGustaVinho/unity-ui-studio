import { describe, expect, it } from 'vitest';
import {
  computeEqualSpacingSnap,
  computeMeasureGuides,
} from '../src/utils/canvasMeasure';

describe('Canvas Alt-Hover Redlines & Smart Equal-Spacing Snap', () => {
  it('computes 4 margin redlines when selection is inside its parent container', () => {
    // Canvas height = 1000 (Y-up)
    // Parent: [100..500, 200..800] -> CSS: left=100, right=500, top=200, bottom=800
    // Child:  [140..340, 400..700] -> CSS: left=140, right=340, top=300, bottom=600
    const guides = computeMeasureGuides(
      { minX: 140, maxX: 340, minY: 400, maxY: 700 },
      { minX: 100, maxX: 500, minY: 200, maxY: 800 },
      1000
    );
    expect(guides).toHaveLength(4);
    const distances = guides.map((g) => g.distancePx).sort((a, b) => a - b);
    // left=40, top=100, right=160, bottom=200
    expect(distances).toEqual([40, 100, 160, 200]);
  });

  it('computes edge-to-edge distance and dashed extension for diagonally separated objects', () => {
    // Sel CSS: left=100, right=200, top=100, bottom=200 (Y-up: minY=800, maxY=900)
    // Tgt CSS: left=260, right=360, top=280, bottom=380 (Y-up: minY=620, maxY=720)
    const guides = computeMeasureGuides(
      { minX: 100, maxX: 200, minY: 800, maxY: 900 },
      { minX: 260, maxX: 360, minY: 620, maxY: 720 },
      1000
    );
    expect(guides).toHaveLength(2);
    const h = guides.find((g) => g.orientation === 'h')!;
    const v = guides.find((g) => g.orientation === 'v')!;
    expect(h.distancePx).toBe(60);
    expect(h.extension).toBeDefined();
    expect(v.distancePx).toBe(80);
    expect(v.extension).toBeDefined();
  });

  it('snaps moving object to exact equidistance between two siblings', () => {
    // Left sib: [0..100], Right sib: [300..400], Moving width=100 -> exact center left=150 (gap=50 each side)
    // Currently dragged to left=153 (within threshold 8)
    const res = computeEqualSpacingSnap(
      { left: 153, right: 253, top: 100, bottom: 200 },
      [
        { left: 0, right: 100, top: 100, bottom: 200 },
        { left: 300, right: 400, top: 100, bottom: 200 },
      ],
      8
    );
    expect(res.dx).toBeCloseTo(-3, 2);
    expect(res.guides).toHaveLength(2);
    expect(res.guides[0].gapPx).toBe(50);
    expect(res.guides[1].gapPx).toBe(50);
  });

  it('snaps moving object to repeat an existing sibling spacing rhythm (A -[24]- B -[24]- Moving)', () => {
    // A: [0..100], B: [124..224] -> gap = 24 -> Moving ideal left = 248 (currently 245, within threshold 8)
    const res = computeEqualSpacingSnap(
      { left: 245, right: 345, top: 50, bottom: 130 },
      [
        { left: 0, right: 100, top: 50, bottom: 130 },
        { left: 124, right: 224, top: 50, bottom: 130 },
      ],
      8
    );
    expect(res.dx).toBeCloseTo(3, 2);
    expect(res.guides).toHaveLength(2);
    expect(res.guides.every((g) => g.gapPx === 24)).toBe(true);
  });
});
