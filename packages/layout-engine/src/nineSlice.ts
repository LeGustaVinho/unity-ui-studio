import { NineSliceBorder } from '@unity-ui-studio/schema';

export interface NineSliceInput {
  rectWidth: number;
  rectHeight: number;
  textureWidth: number;
  textureHeight: number;
  border: NineSliceBorder;
  spritePixelsPerUnit: number;
  pixelsPerUnitMultiplier: number;
  referencePixelsPerUnit: number;
  fillCenter: boolean;
}

export interface NineSlicePatch {
  id:
    | 'tl'
    | 'tc'
    | 'tr'
    | 'ml'
    | 'mc'
    | 'mr'
    | 'bl'
    | 'bc'
    | 'br';
  /** Destination rect in CSS top-left Y-down units within the target element */
  destX: number;
  destY: number;
  destW: number;
  destH: number;
  /** Source crop rect in texture top-left Y-down pixels */
  srcX: number;
  srcY: number;
  srcW: number;
  srcH: number;
}

export interface NineSliceResult {
  /** Adjusted Unity Canvas-unit border sizes after proportional clamping */
  adjustedBorder: NineSliceBorder;
  patches: NineSlicePatch[];
}

/**
 * Exact TypeScript port of UnityEngine.UI.Image.GetAdjustedBorders + GenerateSlicedSprite.
 * Handles referencePixelsPerUnit, spritePixelsPerUnit, pixelsPerUnitMultiplier,
 * proportional shrinking when rect is smaller than borders, and fillCenter.
 */
export function computeNineSlicePatches(input: NineSliceInput): NineSliceResult {
  const rectW = Math.max(0, input.rectWidth);
  const rectH = Math.max(0, input.rectHeight);
  const texW = Math.max(1, input.textureWidth);
  const texH = Math.max(1, input.textureHeight);

  const multipliedPPU = Math.max(
    0.0001,
    input.spritePixelsPerUnit * Math.max(0.0001, input.pixelsPerUnitMultiplier)
  );
  const borderScale = input.referencePixelsPerUnit / multipliedPPU;

  let bL = Math.max(0, input.border.left) * borderScale;
  let bR = Math.max(0, input.border.right) * borderScale;
  let bT = Math.max(0, input.border.top) * borderScale;
  let bB = Math.max(0, input.border.bottom) * borderScale;

  // Unity's Image.GetAdjustedBorders proportional clamping:
  const combinedX = bL + bR;
  if (combinedX > rectW && combinedX > 0) {
    const scaleX = rectW / combinedX;
    bL *= scaleX;
    bR *= scaleX;
  }

  const combinedY = bT + bB;
  if (combinedY > rectH && combinedY > 0) {
    const scaleY = rectH / combinedY;
    bT *= scaleY;
    bB *= scaleY;
  }

  const adjustedBorder: NineSliceBorder = {
    left: bL,
    right: bR,
    top: bT,
    bottom: bB,
  };

  // Source cuts in texture top-left pixel coordinates
  const sL = Math.min(texW, Math.max(0, input.border.left));
  const sR = Math.min(texW - sL, Math.max(0, input.border.right));
  const sT = Math.min(texH, Math.max(0, input.border.top));
  const sB = Math.min(texH - sT, Math.max(0, input.border.bottom));

  const srcXs = [0, sL, texW - sR, texW];
  const srcYs = [0, sT, texH - sB, texH];
  const destXs = [0, bL, rectW - bR, rectW];
  const destYs = [0, bT, rectH - bB, rectH];

  const ids: NineSlicePatch['id'][][] = [
    ['tl', 'tc', 'tr'],
    ['ml', 'mc', 'mr'],
    ['bl', 'bc', 'br'],
  ];

  const patches: NineSlicePatch[] = [];
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      if (row === 1 && col === 1 && !input.fillCenter) {
        continue;
      }
      const destW = destXs[col + 1] - destXs[col];
      const destH = destYs[row + 1] - destYs[row];
      const srcW = srcXs[col + 1] - srcXs[col];
      const srcH = srcYs[row + 1] - srcYs[row];
      if (destW <= 0.001 || destH <= 0.001 || srcW <= 0.001 || srcH <= 0.001) {
        continue;
      }
      patches.push({
        id: ids[row][col],
        destX: destXs[col],
        destY: destYs[row],
        destW,
        destH,
        srcX: srcXs[col],
        srcY: srcYs[row],
        srcW,
        srcH,
      });
    }
  }

  return { adjustedBorder, patches };
}
