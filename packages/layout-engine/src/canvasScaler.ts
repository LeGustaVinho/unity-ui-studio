import { CanvasScalerConfig, PhysicalUnit, Vec2 } from '@unity-ui-studio/schema';

export interface CanvasMetrics {
  /** Simulated device viewport size in physical/device pixels */
  screenWidth: number;
  screenHeight: number;
  /** Exact Unity Canvas.scaleFactor */
  scaleFactor: number;
  /** Resulting logical Canvas RectTransform size in Unity Canvas units */
  canvasWidth: number;
  canvasHeight: number;
  /** Effective Reference Pixels Per Unit */
  referencePixelsPerUnit: number;
}

const LOG_BASE = 2;

function physicalUnitToDpiDivisor(unit: PhysicalUnit): number {
  switch (unit) {
    case 'Centimeters':
      return 2.54;
    case 'Millimeters':
      return 25.4;
    case 'Inches':
      return 1;
    case 'Points':
      return 72;
    case 'Picas':
      return 6;
  }
}

/**
 * Exact TypeScript port of UnityEngine.UI.CanvasScaler scaling logic.
 * Matches Unity 6 uGUI 2.0 CanvasScaler.HandleScaleWithScreenSize /
 * HandleConstantPixelSize / HandleConstantPhysicalSize.
 */
export function computeCanvasMetrics(
  config: CanvasScalerConfig,
  screenSize: Vec2,
  simulatedDpi?: number
): CanvasMetrics {
  const screenWidth = Math.max(1, screenSize.x);
  const screenHeight = Math.max(1, screenSize.y);
  let scaleFactor = 1;

  if (config.uiScaleMode === 'ConstantPixelSize') {
    scaleFactor = Math.max(0.0001, config.scaleFactor);
  } else if (config.uiScaleMode === 'ScaleWithScreenSize') {
    const refW = Math.max(1, config.referenceResolution.x);
    const refH = Math.max(1, config.referenceResolution.y);

    if (config.screenMatchMode === 'MatchWidthOrHeight') {
      const logWidth = Math.log(screenWidth / refW) / Math.log(LOG_BASE);
      const logHeight = Math.log(screenHeight / refH) / Math.log(LOG_BASE);
      const t = Math.min(1, Math.max(0, config.matchWidthOrHeight));
      const logWeightedAverage = logWidth + (logHeight - logWidth) * t;
      scaleFactor = Math.pow(LOG_BASE, logWeightedAverage);
    } else if (config.screenMatchMode === 'Expand') {
      scaleFactor = Math.min(screenWidth / refW, screenHeight / refH);
    } else if (config.screenMatchMode === 'Shrink') {
      scaleFactor = Math.max(screenWidth / refW, screenHeight / refH);
    }
  } else if (config.uiScaleMode === 'ConstantPhysicalSize') {
    const dpi =
      simulatedDpi && simulatedDpi > 0 ? simulatedDpi : config.fallbackScreenDPI;
    const targetDpi = physicalUnitToDpiDivisor(config.physicalUnit);
    scaleFactor = dpi / targetDpi;
  }

  const safeScale = Math.max(0.0001, scaleFactor);
  const canvasWidth = screenWidth / safeScale;
  const canvasHeight = screenHeight / safeScale;

  return {
    screenWidth,
    screenHeight,
    scaleFactor: safeScale,
    canvasWidth,
    canvasHeight,
    referencePixelsPerUnit: config.referencePixelsPerUnit,
  };
}
