import type { Vec2 } from '@unity-ui-studio/schema';

export type NavigationInputMode = 'auto' | 'trackpad' | 'mouse';

export const MIN_VIEWPORT_ZOOM = 0.05;
export const MAX_VIEWPORT_ZOOM = 8;

export const ZOOM_PRESET_STEPS = [
  0.05, 0.1, 0.25, 0.33, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8,
] as const;

export const TRACKPAD_STREAM_HYSTERESIS_MS = 250;

export interface WheelGestureSample {
  deltaX: number;
  deltaY: number;
  deltaMode: number; // 0 = pixel, 1 = line, 2 = page
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  wheelDeltaY?: number;
  timestamp: number;
}

export interface WheelGestureTrackerState {
  lastTrackpadPanAt: number;
  lastPinchAt: number;
}

export interface ClassifyWheelOptions {
  mode: NavigationInputMode;
  isMac: boolean;
}

export type ClassifiedWheelAction =
  | {
      kind: 'pan';
      deltaX: number;
      deltaY: number;
      source: 'trackpad' | 'shift-wheel';
    }
  | {
      kind: 'zoom';
      deltaY: number;
      source: 'pinch' | 'modifier-wheel' | 'mouse-wheel';
    };

export interface StageRectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface CssBounds {
  minX: number;
  minY: number;
  width: number;
  height: number;
}

export function createWheelGestureTracker(): WheelGestureTrackerState {
  return {
    lastTrackpadPanAt: 0,
    lastPinchAt: 0,
  };
}

export function clampViewportZoom(zoom: number): number {
  if (!Number.isFinite(zoom) || zoom <= 0) return 1;
  return Math.min(MAX_VIEWPORT_ZOOM, Math.max(MIN_VIEWPORT_ZOOM, zoom));
}

export function normalizeNavigationInputMode(
  raw: string | null | undefined
): NavigationInputMode {
  if (raw === 'trackpad' || raw === 'mouse' || raw === 'auto') {
    return raw;
  }
  return 'auto';
}

export function isMacPlatform(platformHint?: string): boolean {
  if (typeof platformHint === 'string' && platformHint.length > 0) {
    return /mac|darwin/i.test(platformHint);
  }
  if (typeof window !== 'undefined') {
    const desktopPlatform = window.uistudioDesktop?.platform;
    if (desktopPlatform) {
      return desktopPlatform === 'darwin';
    }
  }
  if (typeof navigator !== 'undefined') {
    const nav = navigator as Navigator & {
      userAgentData?: { platform?: string };
    };
    const plat =
      nav.userAgentData?.platform || navigator.platform || navigator.userAgent || '';
    return /mac|darwin/i.test(plat);
  }
  return false;
}

export function normalizeWheelDelta(delta: number, deltaMode: number): number {
  if (!Number.isFinite(delta)) return 0;
  if (deltaMode === 1) return delta * 20; // DOM_DELTA_LINE
  if (deltaMode === 2) return delta * 400; // DOM_DELTA_PAGE
  return delta; // DOM_DELTA_PIXEL
}

/**
 * Classifies a wheel event into Figma-style 2D pan or cursor-anchored zoom,
 * balancing MacBook trackpads, Windows Precision Touchpads, and notched mice.
 */
export function classifyWheelGesture(
  sample: WheelGestureSample,
  options: ClassifyWheelOptions,
  tracker?: WheelGestureTrackerState
): ClassifiedWheelAction {
  const rawDx = normalizeWheelDelta(sample.deltaX, sample.deltaMode);
  const rawDy = normalizeWheelDelta(sample.deltaY, sample.deltaMode);

  // 1. Pinch-to-zoom (Chromium/Electron/Firefox synthetic ctrlKey) or Cmd/Ctrl + scroll
  if (sample.ctrlKey || sample.metaKey) {
    const isPinch =
      sample.ctrlKey &&
      !sample.metaKey &&
      sample.deltaMode === 0 &&
      Math.abs(sample.deltaY) < 95;
    if (tracker) {
      tracker.lastPinchAt = sample.timestamp;
    }
    return {
      kind: 'zoom',
      deltaY: isPinch ? sample.deltaY : rawDy,
      source: isPinch ? 'pinch' : 'modifier-wheel',
    };
  }

  // 2. Explicit Trackpad (Figma) mode
  if (options.mode === 'trackpad') {
    let dx = rawDx;
    let dy = rawDy;
    if (!options.isMac && sample.shiftKey && dx === 0 && dy !== 0) {
      dx = dy;
      dy = 0;
    }
    if (tracker) {
      tracker.lastTrackpadPanAt = sample.timestamp;
    }
    return {
      kind: 'pan',
      deltaX: dx,
      deltaY: dy,
      source: sample.shiftKey ? 'shift-wheel' : 'trackpad',
    };
  }

  // 3. Explicit Mouse Wheel mode
  if (options.mode === 'mouse') {
    if (sample.shiftKey) {
      if (rawDx === 0 && rawDy !== 0) {
        return { kind: 'pan', deltaX: rawDy, deltaY: 0, source: 'shift-wheel' };
      }
      return { kind: 'pan', deltaX: rawDx, deltaY: rawDy, source: 'shift-wheel' };
    }
    return { kind: 'zoom', deltaY: rawDy, source: 'mouse-wheel' };
  }

  // 4. Auto mode
  if (sample.shiftKey) {
    if (rawDx === 0 && rawDy !== 0) {
      return { kind: 'pan', deltaX: rawDy, deltaY: 0, source: 'shift-wheel' };
    }
    return { kind: 'pan', deltaX: rawDx, deltaY: rawDy, source: 'shift-wheel' };
  }

  // On macOS, pixel-mode wheel events default to 2D pan (Figma MacBook ergonomics)
  // so fast two-finger flicks never accidentally zoom.
  if (options.isMac) {
    if (sample.deltaMode === 0) {
      if (tracker) {
        tracker.lastTrackpadPanAt = sample.timestamp;
      }
      return { kind: 'pan', deltaX: rawDx, deltaY: rawDy, source: 'trackpad' };
    }
    return { kind: 'zoom', deltaY: rawDy, source: 'mouse-wheel' };
  }

  // On Windows / Linux, distinguish Precision Touchpads from discrete notched mouse wheels.
  if (sample.deltaMode !== 0) {
    return { kind: 'zoom', deltaY: rawDy, source: 'mouse-wheel' };
  }

  const hasHorizontal = Math.abs(sample.deltaX) > 0;
  const hasFractional =
    !Number.isInteger(sample.deltaX) || !Number.isInteger(sample.deltaY);
  const hasSmallSmoothDelta =
    Math.abs(sample.deltaY) > 0 && Math.abs(sample.deltaY) < 48;
  const hasNon120WheelDelta =
    typeof sample.wheelDeltaY === 'number' &&
    sample.wheelDeltaY !== 0 &&
    Math.abs(sample.wheelDeltaY) % 120 !== 0;
  const withinTrackpadStream =
    Boolean(tracker) &&
    tracker!.lastTrackpadPanAt > 0 &&
    sample.timestamp - tracker!.lastTrackpadPanAt >= 0 &&
    sample.timestamp - tracker!.lastTrackpadPanAt <= TRACKPAD_STREAM_HYSTERESIS_MS &&
    Math.abs(sample.deltaY) < 100;

  if (
    hasHorizontal ||
    hasFractional ||
    hasSmallSmoothDelta ||
    hasNon120WheelDelta ||
    withinTrackpadStream
  ) {
    if (tracker) {
      tracker.lastTrackpadPanAt = sample.timestamp;
    }
    return { kind: 'pan', deltaX: rawDx, deltaY: rawDy, source: 'trackpad' };
  }

  return { kind: 'zoom', deltaY: rawDy, source: 'mouse-wheel' };
}

/**
 * Converts a classified zoom wheel delta into a smooth multiplicative scale factor.
 */
export function computeZoomFactorFromWheel(
  action: Extract<ClassifiedWheelAction, { kind: 'zoom' }>
): number {
  if (action.deltaY === 0) return 1;
  if (action.source === 'pinch') {
    const clamped = Math.max(-80, Math.min(80, action.deltaY));
    return Math.exp(-clamped * 0.01);
  }
  const clamped = Math.max(-240, Math.min(240, action.deltaY));
  return Math.exp(-clamped * 0.0015);
}

/**
 * Computes the next { zoom, pan } so the canvas point directly under
 * (anchorClientX, anchorClientY) remains stationary on screen.
 *
 * Matches ViewportStage's transform:
 *   left: 50%; top: 50%;
 *   transform: translate(-50%, -50%) translate(pan.x, pan.y) scale(zoom);
 *   transformOrigin: center center;
 */
export function computeAnchoredZoom(params: {
  currentZoom: number;
  currentPan: Vec2;
  nextZoom: number;
  anchorClientX: number;
  anchorClientY: number;
  stageRect: StageRectLike;
}): { zoom: number; pan: Vec2 } {
  const safeCurrentZoom = clampViewportZoom(params.currentZoom);
  const clampedNextZoom = clampViewportZoom(params.nextZoom);
  if (clampedNextZoom === safeCurrentZoom) {
    return {
      zoom: safeCurrentZoom,
      pan: { x: params.currentPan.x, y: params.currentPan.y },
    };
  }

  const stageCenterX = params.stageRect.left + params.stageRect.width / 2;
  const stageCenterY = params.stageRect.top + params.stageRect.height / 2;
  const cx = params.anchorClientX - stageCenterX;
  const cy = params.anchorClientY - stageCenterY;
  const ratio = clampedNextZoom / safeCurrentZoom;

  return {
    zoom: clampedNextZoom,
    pan: {
      x: params.currentPan.x * ratio + cx * (1 - ratio),
      y: params.currentPan.y * ratio + cy * (1 - ratio),
    },
  };
}

/**
 * Steps zoom cleanly along Figma-familiar zoom presets.
 */
export function computeStepZoom(
  currentZoom: number,
  direction: 'in' | 'out'
): number {
  const z = clampViewportZoom(currentZoom);
  const eps = 0.005;
  if (direction === 'in') {
    for (const step of ZOOM_PRESET_STEPS) {
      if (step > z + eps) return step;
    }
    return MAX_VIEWPORT_ZOOM;
  }
  for (let i = ZOOM_PRESET_STEPS.length - 1; i >= 0; i--) {
    const step = ZOOM_PRESET_STEPS[i];
    if (step < z - eps) return step;
  }
  return MIN_VIEWPORT_ZOOM;
}

export function computeFitViewport(params: {
  stageWidth: number;
  stageHeight: number;
  canvasWidth: number;
  canvasHeight: number;
  padding?: number;
  maxZoom?: number;
}): { zoom: number; pan: Vec2 } {
  const pad = params.padding ?? 110;
  const availW = Math.max(80, params.stageWidth - pad);
  const availH = Math.max(80, params.stageHeight - pad);
  const scaleX = availW / Math.max(1, params.canvasWidth);
  const scaleY = availH / Math.max(1, params.canvasHeight);
  const cap = params.maxZoom ?? 1;
  return {
    zoom: clampViewportZoom(Math.min(scaleX, scaleY, cap)),
    pan: { x: 0, y: 0 },
  };
}

export function computeZoomToSelection(params: {
  stageWidth: number;
  stageHeight: number;
  canvasWidth: number;
  canvasHeight: number;
  selectionBoundsCss: CssBounds;
  padding?: number;
  maxZoom?: number;
}): { zoom: number; pan: Vec2 } {
  const pad = params.padding ?? 140;
  const availW = Math.max(80, params.stageWidth - pad);
  const availH = Math.max(80, params.stageHeight - pad);
  const targetW = Math.max(24, params.selectionBoundsCss.width);
  const targetH = Math.max(24, params.selectionBoundsCss.height);
  const cap = params.maxZoom ?? 4;
  const zoom = clampViewportZoom(Math.min(availW / targetW, availH / targetH, cap));

  const selCenterX =
    params.selectionBoundsCss.minX + params.selectionBoundsCss.width / 2;
  const selCenterY =
    params.selectionBoundsCss.minY + params.selectionBoundsCss.height / 2;
  const offsetX = selCenterX - params.canvasWidth / 2;
  const offsetY = selCenterY - params.canvasHeight / 2;

  return {
    zoom,
    pan: {
      x: -offsetX * zoom,
      y: -offsetY * zoom,
    },
  };
}

export interface PlayCanvasFitParams {
  stageWidth: number;
  stageHeight: number;
  canvasWidth: number;
  canvasHeight: number;
  padding?: number;
}

/**
 * Computes the uniform contain scale for Play Mode so the device canvas fills
 * 100% of the available app stage along its constraining axis while preserving
 * the active device preset aspect ratio.
 */
export function computePlayFitScale(params: PlayCanvasFitParams): number {
  const pad =
    Number.isFinite(params.padding) && (params.padding ?? 0) > 0
      ? (params.padding as number)
      : 0;
  const safeCanvasW =
    Number.isFinite(params.canvasWidth) && params.canvasWidth > 0
      ? params.canvasWidth
      : 1;
  const safeCanvasH =
    Number.isFinite(params.canvasHeight) && params.canvasHeight > 0
      ? params.canvasHeight
      : 1;
  const availW = params.stageWidth - pad * 2;
  const availH = params.stageHeight - pad * 2;
  if (
    !Number.isFinite(availW) ||
    !Number.isFinite(availH) ||
    availW <= 0 ||
    availH <= 0
  ) {
    return Math.min(460 / safeCanvasW, 640 / safeCanvasH);
  }
  return Math.min(availW / safeCanvasW, availH / safeCanvasH);
}

export function shouldUseTrackpadPanForFlow(
  mode: NavigationInputMode,
  isMac: boolean
): boolean {
  if (mode === 'trackpad') return true;
  if (mode === 'mouse') return false;
  return isMac;
}
