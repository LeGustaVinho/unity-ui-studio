import { describe, expect, it } from 'vitest';
import {
  clampViewportZoom,
  classifyWheelGesture,
  computeAnchoredZoom,
  computeFitViewport,
  computePlayFitScale,
  computeStepZoom,
  computeZoomFactorFromWheel,
  computeZoomToSelection,
  createWheelGestureTracker,
  isMacPlatform,
  MAX_VIEWPORT_ZOOM,
  MIN_VIEWPORT_ZOOM,
  normalizeNavigationInputMode,
  normalizeWheelDelta,
  shouldUseTrackpadPanForFlow,
  type WheelGestureSample,
} from '../src/utils/viewportNavigation';
import { useStudioStore } from '../src/store/useStudioStore';

function makeWheel(overrides: Partial<WheelGestureSample> = {}): WheelGestureSample {
  return {
    deltaX: 0,
    deltaY: 0,
    deltaMode: 0,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    timestamp: 1000,
    ...overrides,
  };
}

describe('viewportNavigation — Figma-style MacBook trackpad & mouse navigation', () => {
  it('clamps zoom safely and normalizes navigation input modes', () => {
    expect(clampViewportZoom(0.001)).toBe(MIN_VIEWPORT_ZOOM);
    expect(clampViewportZoom(99)).toBe(MAX_VIEWPORT_ZOOM);
    expect(clampViewportZoom(Number.NaN)).toBe(1);
    expect(clampViewportZoom(1.5)).toBe(1.5);

    expect(normalizeNavigationInputMode('trackpad')).toBe('trackpad');
    expect(normalizeNavigationInputMode('mouse')).toBe('mouse');
    expect(normalizeNavigationInputMode('auto')).toBe('auto');
    expect(normalizeNavigationInputMode('invalid')).toBe('auto');
    expect(normalizeNavigationInputMode(undefined)).toBe('auto');

    expect(isMacPlatform('darwin')).toBe(true);
    expect(isMacPlatform('MacIntel')).toBe(true);
    expect(isMacPlatform('win32')).toBe(false);
    expect(isMacPlatform('Linux x86_64')).toBe(false);

    expect(normalizeWheelDelta(3, 1)).toBe(60);
    expect(normalizeWheelDelta(1, 2)).toBe(400);
    expect(normalizeWheelDelta(12.5, 0)).toBe(12.5);
  });

  describe('classifyWheelGesture — MacBook Trackpad (macOS)', () => {
    it('classifies 2-finger vertical, horizontal, diagonal, and fast vertical flicks as pan in auto mode', () => {
      const tracker = createWheelGestureTracker();

      const vertical = classifyWheelGesture(
        makeWheel({ deltaY: 14 }),
        { mode: 'auto', isMac: true },
        tracker
      );
      expect(vertical).toEqual({
        kind: 'pan',
        deltaX: 0,
        deltaY: 14,
        source: 'trackpad',
      });

      const diagonal = classifyWheelGesture(
        makeWheel({ deltaX: -8.5, deltaY: 12.25, timestamp: 1016 }),
        { mode: 'auto', isMac: true },
        tracker
      );
      expect(diagonal).toEqual({
        kind: 'pan',
        deltaX: -8.5,
        deltaY: 12.25,
        source: 'trackpad',
      });

      // Fast MacBook vertical flick can exceed 80px in one frame — must NEVER accidentally zoom
      const fastFlick = classifyWheelGesture(
        makeWheel({ deltaY: 92, timestamp: 1032 }),
        { mode: 'auto', isMac: true },
        tracker
      );
      expect(fastFlick).toEqual({
        kind: 'pan',
        deltaX: 0,
        deltaY: 92,
        source: 'trackpad',
      });
    });

    it('classifies trackpad pinch (synthetic ctrlKey) and Cmd+scroll as zoom', () => {
      const tracker = createWheelGestureTracker();

      const pinch = classifyWheelGesture(
        makeWheel({ ctrlKey: true, deltaY: -6.5, timestamp: 2000 }),
        { mode: 'auto', isMac: true },
        tracker
      );
      expect(pinch).toEqual({
        kind: 'zoom',
        deltaY: -6.5,
        source: 'pinch',
      });

      const cmdScroll = classifyWheelGesture(
        makeWheel({ metaKey: true, deltaY: 24, timestamp: 2050 }),
        { mode: 'auto', isMac: true },
        tracker
      );
      expect(cmdScroll).toEqual({
        kind: 'zoom',
        deltaY: 24,
        source: 'modifier-wheel',
      });
    });

    it('allows explicit Mouse mode override on macOS', () => {
      const res = classifyWheelGesture(
        makeWheel({ deltaY: -40 }),
        { mode: 'mouse', isMac: true }
      );
      expect(res).toEqual({
        kind: 'zoom',
        deltaY: -40,
        source: 'mouse-wheel',
      });

      const shiftPan = classifyWheelGesture(
        makeWheel({ deltaY: 30, shiftKey: true }),
        { mode: 'mouse', isMac: true }
      );
      expect(shiftPan).toEqual({
        kind: 'pan',
        deltaX: 30,
        deltaY: 0,
        source: 'shift-wheel',
      });
    });
  });

  describe('classifyWheelGesture — Windows / Linux (Precision Touchpad vs Mouse)', () => {
    it('classifies discrete notched mouse wheels as zoom in auto mode', () => {
      const tracker = createWheelGestureTracker();

      const winChromeWheel = classifyWheelGesture(
        makeWheel({ deltaY: -100, wheelDeltaY: 120, timestamp: 1000 }),
        { mode: 'auto', isMac: false },
        tracker
      );
      expect(winChromeWheel).toEqual({
        kind: 'zoom',
        deltaY: -100,
        source: 'mouse-wheel',
      });

      const firefoxLineWheel = classifyWheelGesture(
        makeWheel({ deltaY: 3, deltaMode: 1, timestamp: 1500 }),
        { mode: 'auto', isMac: false },
        tracker
      );
      expect(firefoxLineWheel).toEqual({
        kind: 'zoom',
        deltaY: 60,
        source: 'mouse-wheel',
      });
    });

    it('classifies Windows Precision Touchpad 2-finger pan & momentum stream as pan, then recovers cleanly for mouse wheel', () => {
      const tracker = createWheelGestureTracker();

      // Smooth small touchpad delta
      const touchStart = classifyWheelGesture(
        makeWheel({ deltaY: 12, wheelDeltaY: -14, timestamp: 1000 }),
        { mode: 'auto', isMac: false },
        tracker
      );
      expect(touchStart.kind).toBe('pan');

      // Slightly larger momentum tick within hysteresis window stays pan
      const momentum = classifyWheelGesture(
        makeWheel({ deltaY: 56, wheelDeltaY: -120, timestamp: 1040 }),
        { mode: 'auto', isMac: false },
        tracker
      );
      expect(momentum.kind).toBe('pan');

      // Discrete 100px notched mouse wheel breaks out to zoom immediately
      const mouseNotch = classifyWheelGesture(
        makeWheel({ deltaY: -100, wheelDeltaY: 120, timestamp: 1080 }),
        { mode: 'auto', isMac: false },
        tracker
      );
      expect(mouseNotch).toEqual({
        kind: 'zoom',
        deltaY: -100,
        source: 'mouse-wheel',
      });
    });

    it('treats all non-modifier wheel events as pan when explicit Trackpad mode is selected on Windows', () => {
      const res = classifyWheelGesture(
        makeWheel({ deltaY: 100, wheelDeltaY: -120 }),
        { mode: 'trackpad', isMac: false }
      );
      expect(res).toEqual({
        kind: 'pan',
        deltaX: 0,
        deltaY: 100,
        source: 'trackpad',
      });

      // Shift + vertical scroll maps to horizontal pan on Windows in Trackpad mode
      const horiz = classifyWheelGesture(
        makeWheel({ deltaY: 100, shiftKey: true }),
        { mode: 'trackpad', isMac: false }
      );
      expect(horiz).toEqual({
        kind: 'pan',
        deltaX: 100,
        deltaY: 0,
        source: 'shift-wheel',
      });
    });
  });

  describe('computeAnchoredZoom & zoom scaling math', () => {
    it('keeps the exact canvas point under the cursor stationary when zooming in or out', () => {
      const stageRect = { left: 260, top: 84, width: 1000, height: 800 };
      const stageCenterX = stageRect.left + stageRect.width / 2;
      const stageCenterY = stageRect.top + stageRect.height / 2;

      const currentZoom = 0.65;
      const currentPan = { x: 140, y: -85 };
      const anchorClientX = 910; // off-center right
      const anchorClientY = 310; // off-center top

      // Canvas coordinate under cursor BEFORE zoom:
      // screenOffsetFromStageCenter = pan + zoom * canvasOffset
      const relX = anchorClientX - stageCenterX;
      const relY = anchorClientY - stageCenterY;
      const canvasBeforeX = (relX - currentPan.x) / currentZoom;
      const canvasBeforeY = (relY - currentPan.y) / currentZoom;

      const zoomedIn = computeAnchoredZoom({
        currentZoom,
        currentPan,
        nextZoom: 1.85,
        anchorClientX,
        anchorClientY,
        stageRect,
      });

      // Verify same canvas point projects back to the exact same screen pixel
      const screenAfterX = zoomedIn.pan.x + zoomedIn.zoom * canvasBeforeX;
      const screenAfterY = zoomedIn.pan.y + zoomedIn.zoom * canvasBeforeY;
      expect(screenAfterX).toBeCloseTo(relX, 6);
      expect(screenAfterY).toBeCloseTo(relY, 6);

      // Zoom back out toward another cursor point and verify invariant again
      const anchor2X = 420;
      const anchor2Y = 670;
      const rel2X = anchor2X - stageCenterX;
      const rel2Y = anchor2Y - stageCenterY;
      const canvas2X = (rel2X - zoomedIn.pan.x) / zoomedIn.zoom;
      const canvas2Y = (rel2Y - zoomedIn.pan.y) / zoomedIn.zoom;

      const zoomedOut = computeAnchoredZoom({
        currentZoom: zoomedIn.zoom,
        currentPan: zoomedIn.pan,
        nextZoom: 0.4,
        anchorClientX: anchor2X,
        anchorClientY: anchor2Y,
        stageRect,
      });

      expect(zoomedOut.pan.x + zoomedOut.zoom * canvas2X).toBeCloseTo(rel2X, 6);
      expect(zoomedOut.pan.y + zoomedOut.zoom * canvas2Y).toBeCloseTo(rel2Y, 6);
    });

    it('produces zero pan drift when already clamped at MIN or MAX zoom', () => {
      const stageRect = { left: 0, top: 0, width: 1000, height: 800 };
      const pan = { x: 42, y: -19 };

      const atMax = computeAnchoredZoom({
        currentZoom: MAX_VIEWPORT_ZOOM,
        currentPan: pan,
        nextZoom: MAX_VIEWPORT_ZOOM * 1.5,
        anchorClientX: 900,
        anchorClientY: 100,
        stageRect,
      });
      expect(atMax.zoom).toBe(MAX_VIEWPORT_ZOOM);
      expect(atMax.pan).toEqual(pan);

      const atMin = computeAnchoredZoom({
        currentZoom: MIN_VIEWPORT_ZOOM,
        currentPan: pan,
        nextZoom: MIN_VIEWPORT_ZOOM * 0.5,
        anchorClientX: 100,
        anchorClientY: 700,
        stageRect,
      });
      expect(atMin.zoom).toBe(MIN_VIEWPORT_ZOOM);
      expect(atMin.pan).toEqual(pan);
    });

    it('computes smooth, bounded multiplicative zoom factors for pinch and wheel', () => {
      const pinchIn = computeZoomFactorFromWheel({
        kind: 'zoom',
        deltaY: -10,
        source: 'pinch',
      });
      const pinchOut = computeZoomFactorFromWheel({
        kind: 'zoom',
        deltaY: 10,
        source: 'pinch',
      });
      expect(pinchIn).toBeGreaterThan(1.05);
      expect(pinchIn).toBeLessThan(1.15);
      expect(pinchIn * pinchOut).toBeCloseTo(1, 6);

      // Extreme spike is clamped cleanly
      const spike = computeZoomFactorFromWheel({
        kind: 'zoom',
        deltaY: -5000,
        source: 'pinch',
      });
      expect(spike).toBeCloseTo(Math.exp(0.8), 6);

      const mouseNotch = computeZoomFactorFromWheel({
        kind: 'zoom',
        deltaY: -100,
        source: 'mouse-wheel',
      });
      expect(mouseNotch).toBeGreaterThan(1.1);
      expect(mouseNotch).toBeLessThan(1.25);
    });
  });

  describe('step zoom, fit viewport, zoom to selection, and Flow Map mode', () => {
    it('steps cleanly across Figma-like zoom presets', () => {
      expect(computeStepZoom(0.36, 'in')).toBe(0.5);
      expect(computeStepZoom(0.5, 'in')).toBe(0.75);
      expect(computeStepZoom(1, 'in')).toBe(1.25);
      expect(computeStepZoom(1, 'out')).toBe(0.75);
      expect(computeStepZoom(0.36, 'out')).toBe(0.33);
      expect(computeStepZoom(MAX_VIEWPORT_ZOOM, 'in')).toBe(MAX_VIEWPORT_ZOOM);
      expect(computeStepZoom(MIN_VIEWPORT_ZOOM, 'out')).toBe(MIN_VIEWPORT_ZOOM);
    });

    it('fits canvas and centers arbitrary selection bounds accurately', () => {
      const fit = computeFitViewport({
        stageWidth: 1000,
        stageHeight: 800,
        canvasWidth: 1080,
        canvasHeight: 2160,
      });
      expect(fit.pan).toEqual({ x: 0, y: 0 });
      expect(fit.zoom).toBeCloseTo((800 - 110) / 2160, 4);

      const sel = computeZoomToSelection({
        stageWidth: 1000,
        stageHeight: 800,
        canvasWidth: 1000,
        canvasHeight: 1000,
        selectionBoundsCss: { minX: 700, minY: 200, width: 100, height: 100 },
        padding: 140,
        maxZoom: 2,
      });
      expect(sel.zoom).toBe(2);
      // Selection center is (750, 250) -> offset (+250, -250) from canvas center (500, 500)
      expect(sel.pan).toEqual({ x: -500, y: 500 });
    });

    it('resolves FlowMap panOnScroll mode from preference and platform', () => {
      expect(shouldUseTrackpadPanForFlow('auto', true)).toBe(true);
      expect(shouldUseTrackpadPanForFlow('auto', false)).toBe(false);
      expect(shouldUseTrackpadPanForFlow('trackpad', false)).toBe(true);
      expect(shouldUseTrackpadPanForFlow('mouse', true)).toBe(false);
    });

    it('updates zoom and pan atomically via useStudioStore.setViewport and persists navigationInputMode', () => {
      const store = useStudioStore.getState();
      store.setViewport(1.75, { x: -120, y: 45 });
      expect(useStudioStore.getState().zoom).toBe(1.75);
      expect(useStudioStore.getState().pan).toEqual({ x: -120, y: 45 });

      store.setNavigationInputMode('trackpad');
      expect(useStudioStore.getState().navigationInputMode).toBe('trackpad');

      store.setNavigationInputMode('auto');
      expect(useStudioStore.getState().navigationInputMode).toBe('auto');
    });

    it('scales Play Mode device canvas to fill 100% of available stage while preserving aspect ratio', () => {
      // Portrait 9:18 device in wide desktop stage -> fills 100% height
      const portraitScale = computePlayFitScale({
        stageWidth: 1600,
        stageHeight: 960,
        canvasWidth: 1080,
        canvasHeight: 2160,
      });
      expect(portraitScale).toBeCloseTo(960 / 2160, 6);
      expect(2160 * portraitScale).toBeCloseTo(960, 5);
      expect(1080 * portraitScale).toBeCloseTo(480, 5);

      // Landscape 16:9 device in 1600x960 stage -> fills 100% width
      const landscapeScale = computePlayFitScale({
        stageWidth: 1600,
        stageHeight: 960,
        canvasWidth: 1920,
        canvasHeight: 1080,
      });
      expect(landscapeScale).toBeCloseTo(1600 / 1920, 6);
      expect(1920 * landscapeScale).toBeCloseTo(1600, 5);
      expect(1080 * landscapeScale).toBeCloseTo(900, 5);

      // Small device scales up above 1.0x to fill large stage
      const smallDeviceScale = computePlayFitScale({
        stageWidth: 1600,
        stageHeight: 960,
        canvasWidth: 390,
        canvasHeight: 844,
      });
      expect(smallDeviceScale).toBeGreaterThan(1);
      expect(844 * smallDeviceScale).toBeCloseTo(960, 5);

      // Narrow stage constrains width without clipping
      const narrowScale = computePlayFitScale({
        stageWidth: 400,
        stageHeight: 960,
        canvasWidth: 1080,
        canvasHeight: 1920,
      });
      expect(1080 * narrowScale).toBeCloseTo(400, 5);

      // Zero/unmeasured stage falls back safely to a positive finite scale
      const fallbackScale = computePlayFitScale({
        stageWidth: 0,
        stageHeight: 0,
        canvasWidth: 1080,
        canvasHeight: 2160,
      });
      expect(fallbackScale).toBeCloseTo(640 / 2160, 6);

      // Non-finite inputs never produce NaN/Infinity
      const nonFiniteScale = computePlayFitScale({
        stageWidth: 1200,
        stageHeight: 800,
        canvasWidth: Number.NaN,
        canvasHeight: Number.NaN,
        padding: Number.NaN,
      });
      expect(Number.isFinite(nonFiniteScale)).toBe(true);
      expect(nonFiniteScale).toBeGreaterThan(0);

      // Optional padding shrinks both sides symmetrically
      const paddedScale = computePlayFitScale({
        stageWidth: 1020,
        stageHeight: 820,
        canvasWidth: 1000,
        canvasHeight: 800,
        padding: 10,
      });
      expect(paddedScale).toBeCloseTo(1, 6);
    });
  });
});
