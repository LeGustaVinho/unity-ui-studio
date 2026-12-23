import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  computeCanvasMetrics,
  ComputedRect,
  ResizeHandle,
} from '@unity-ui-studio/layout-engine';
import {
  getEditorVisibilityViewKey,
  getScreenVariantView,
  useStudioStore,
} from '../../store/useStudioStore';
import {
  openConfirmDialog,
  openPromptDialog,
  useDialogStore,
} from '../../store/useDialogStore';
import { NodeRenderer } from './NodeRenderer';
import { rgbaToCss } from '../../utils/color';
import {
  getCachedExpandedTree,
  getCachedResolvedLayout,
  getCachedSubtreeVersions,
} from '../../utils/layoutCache';
import { useFontLoadVersion } from '../../utils/fontLoader';
import {
  isNodeEffectivelyLocked,
  resolvePointerTargetNodeId,
} from '../../utils/canvasSelection';
import {
  captureTransformSnapshots,
  computeGroupCanvasBounds,
  computeMultiMoveTransforms,
  computeMultiResizeTransforms,
  computeMultiRotateTransforms,
  GroupCanvasBounds,
  resolveTransformTargets,
} from '../../utils/multiTransform';
import {
  computePinPlacement,
  countOpenComments,
  getCommentsForScreenView,
  hitTestNodeForComment,
  resolveCommentCanvasPoint,
} from '../../utils/comments';
import {
  CommentCanvasOverlay,
  type DraftCommentPin,
} from './CommentCanvasOverlay';
import { CommentThreadPopover } from './CommentThreadPopover';
import { BatchReskinPopover } from './BatchReskinPopover';
import { ScreenPickerField } from '../inspector/pickers/ScreenPickerField';
import {
  canvasBoundsToCssBox,
  computeEqualSpacingSnap,
  computeMeasureGuides,
  type CssBox,
  type EqualSpacingGuide,
} from '../../utils/canvasMeasure';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Box,
  ChevronDown,
  ClipboardPaste,
  Copy,
  Crosshair,
  Eye,
  GitBranch,
  Hand,
  KeyRound,
  Layers,
  Lock,
  Maximize2,
  MessageSquare,
  MessageSquarePlus,
  MousePointer2,
  Move,
  Palette,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Smartphone,
  SquareStack,
  Star,
  Trash2,
  Unlink,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { AlternativeKind, CommentCategory, ScreenComment } from '@unity-ui-studio/schema';
import { useI18n } from '../../i18n';
import { openContextMenuFromEvent } from '../../store/useContextMenuStore';
import { hitTestNodesAtCanvasPoint } from '../../utils/contextMenuHelpers';
import {
  buildNodeContextMenuEntries,
  buildWidgetAddItems,
} from '../../utils/nodeContextMenuBuilder';
import { buildCommentContextMenuEntries } from '../../utils/commentContextMenuBuilder';
import { copyTextToClipboard } from '../../utils/clipboard';
import {
  classifyWheelGesture,
  computeAnchoredZoom,
  computeFitViewport,
  computeStepZoom,
  computeZoomFactorFromWheel,
  computeZoomToSelection,
  createWheelGestureTracker,
  isMacPlatform,
  type NavigationInputMode,
} from '../../utils/viewportNavigation';

interface SafariGestureEvent extends UIEvent {
  scale: number;
  clientX?: number;
  clientY?: number;
}

interface SnapGuide {
  orientation: 'v' | 'h';
  pos: number; // CSS top-left coordinate inside Canvas
}

const RESIZE_HANDLES: {
  id: ResizeHandle;
  cursor: string;
  getPos: (w: number, h: number) => { x: number; y: number };
}[] = [
  { id: 'nw', cursor: 'nwse-resize', getPos: () => ({ x: 0, y: 0 }) },
  { id: 'n', cursor: 'ns-resize', getPos: (w) => ({ x: w / 2, y: 0 }) },
  { id: 'ne', cursor: 'nesw-resize', getPos: (w) => ({ x: w, y: 0 }) },
  { id: 'e', cursor: 'ew-resize', getPos: (w, h) => ({ x: w, y: h / 2 }) },
  { id: 'se', cursor: 'nwse-resize', getPos: (w, h) => ({ x: w, y: h }) },
  { id: 's', cursor: 'ns-resize', getPos: (w, h) => ({ x: w / 2, y: h }) },
  { id: 'sw', cursor: 'nesw-resize', getPos: (_, h) => ({ x: 0, y: h }) },
  { id: 'w', cursor: 'ew-resize', getPos: (_, h) => ({ x: 0, y: h / 2 }) },
];

export const ViewportStage: React.FC = () => {
  const { t } = useI18n();
  // Narrow Zustand selectors (never subscribe to root `s.project` or unrelated screens!)
  const projectId = useStudioStore((s) => s.project.id);
  const canvasConfig = useStudioStore((s) => s.project.canvasConfig);
  const devicePresets = useStudioStore((s) => s.project.devicePresets);
  const activeDevicePresetId = useStudioStore(
    (s) => s.project.activeDevicePresetId
  );
  const prefabs = useStudioStore((s) => s.project.prefabs);
  const sprites = useStudioStore((s) => s.project.assets.sprites);
  const fonts = useStudioStore((s) => s.project.assets.fonts);
  const tmpStyles = useStudioStore((s) => s.project.assets.tmpStyles);
  const advancedMode = useStudioStore((s) => s.advancedMode);
  const activeScreenId = useStudioStore((s) => s.activeScreenId);
  const activeAlternativeId = useStudioStore((s) => s.activeAlternativeId);
  const editingPrefabId = useStudioStore((s) => s.editingPrefabId);
  const activeScreen = useStudioStore((s) =>
    s.activeScreenId ? s.project.screens[s.activeScreenId] ?? null : null
  );
  const activeBackdropScreenId = useStudioStore((s) => {
    if (s.editingPrefabId || !s.activeScreenId) return null;
    const sc = s.project.screens[s.activeScreenId];
    if (!sc || sc.kind !== 'popup') return null;
    const alt = s.activeAlternativeId ? sc.alternatives?.[s.activeAlternativeId] : null;
    return (alt?.popupOptions ?? sc.popupOptions)?.previewBackdropScreenId ?? null;
  });
  const backdropScreen = useStudioStore((s) =>
    activeBackdropScreenId ? s.project.screens[activeBackdropScreenId] ?? null : null
  );
  const selectedNodeIds = useStudioStore((s) => s.selectedNodeIds);
  const activeTool = useStudioStore((s) => s.activeTool);
  const zoom = useStudioStore((s) => s.zoom);
  const pan = useStudioStore((s) => s.pan);
  const navigationInputMode = useStudioStore((s) => s.navigationInputMode);
  const showAnchors = useStudioStore((s) => s.showAnchors);
  const showGrid = useStudioStore((s) => s.showGrid);
  const showComments = useStudioStore((s) => s.showComments);
  const showResolvedComments = useStudioStore((s) => s.showResolvedComments);
  const activeCommentId = useStudioStore((s) => s.activeCommentId);
  const hoveredCommentId = useStudioStore((s) => s.hoveredCommentId);
  const commentAuthor = useStudioStore((s) => s.commentAuthor);
  const editorHiddenNodesByView = useStudioStore(
    (s) => s.editorHiddenNodesByView
  );
  const alignmentReference = useStudioStore((s) => s.alignmentReference);

  const setPan = useStudioStore((s) => s.setPan);
  const setViewport = useStudioStore((s) => s.setViewport);
  const setNavigationInputMode = useStudioStore((s) => s.setNavigationInputMode);
  const selectNodes = useStudioStore((s) => s.selectNodes);
  const setActiveCommentId = useStudioStore((s) => s.setActiveCommentId);
  const setHoveredCommentId = useStudioStore((s) => s.setHoveredCommentId);
  const setCommentAuthor = useStudioStore((s) => s.setCommentAuthor);
  const addScreenComment = useStudioStore((s) => s.addScreenComment);
  const updateScreenComment = useStudioStore((s) => s.updateScreenComment);
  const toggleResolveScreenComment = useStudioStore(
    (s) => s.toggleResolveScreenComment
  );
  const deleteScreenComment = useStudioStore((s) => s.deleteScreenComment);
  const addCommentReply = useStudioStore((s) => s.addCommentReply);
  const updateCommentReply = useStudioStore((s) => s.updateCommentReply);
  const deleteCommentReply = useStudioStore((s) => s.deleteCommentReply);
  const selectScreenAlternative = useStudioStore(
    (s) => s.selectScreenAlternative
  );
  const addScreenAlternative = useStudioStore((s) => s.addScreenAlternative);
  const renameScreenAlternative = useStudioStore(
    (s) => s.renameScreenAlternative
  );
  const updateScreenAlternativeKind = useStudioStore(
    (s) => s.updateScreenAlternativeKind
  );
  const duplicateScreenAlternative = useStudioStore(
    (s) => s.duplicateScreenAlternative
  );
  const promoteAlternativeToDefault = useStudioStore(
    (s) => s.promoteAlternativeToDefault
  );
  const deleteScreenAlternative = useStudioStore(
    (s) => s.deleteScreenAlternative
  );
  const addWidgetNode = useStudioStore((s) => s.addWidgetNode);
  const dropSpriteAsNode = useStudioStore((s) => s.dropSpriteAsNode);
  const instantiatePrefab = useStudioStore((s) => s.instantiatePrefab);
  const applyBatchNodeRectTransforms = useStudioStore(
    (s) => s.applyBatchNodeRectTransforms
  );
  const exitPrefabEditing = useStudioStore((s) => s.exitPrefabEditing);
  const updatePopupOptions = useStudioStore((s) => s.updatePopupOptions);

  const stageRef = useRef<HTMLDivElement>(null);
  const stageTransformRef = useRef<HTMLDivElement>(null);
  const canvasFrameRef = useRef<HTMLDivElement>(null);
  const activeTreeRef = useRef<HTMLDivElement>(null);
  const selectionBoxRef = useRef<HTMLDivElement>(null);
  const zoomHudRef = useRef<HTMLDivElement>(null);
  const activeGestureCleanupRef = useRef<(() => void) | null>(null);
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);
  const stageRectRef = useRef<{ left: number; top: number; width: number; height: number }>({
    left: 0,
    top: 0,
    width: 1200,
    height: 800,
  });
  const frameLayoutMetaRef = useRef<{
    wrapperW: number;
    wrapperH: number;
    frameOffsetLeft: number;
    frameOffsetTop: number;
  }>({ wrapperW: 0, wrapperH: 0, frameOffsetLeft: 0, frameOffsetTop: 0 });
  const willChangeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commentHoverRafRef = useRef<number | null>(null);
  const measureHoverRafRef = useRef<number | null>(null);
  const isDraggingNodeRef = useRef(false);
  const fontLoadVersion = useFontLoadVersion();
  const isMac = useMemo(() => isMacPlatform(), []);

  const [isPanning, setIsPanning] = useState(false);
  const [spacePressed, setSpacePressed] = useState(false);
  const [altPressed, setAltPressed] = useState(false);
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const [snapGuides, setSnapGuides] = useState<SnapGuide[]>([]);
  const [equalSpacingGuides, setEqualSpacingGuides] = useState<
    EqualSpacingGuide[]
  >([]);
  const [measureHoverTargetId, setMeasureHoverTargetId] = useState<
    string | null
  >(null);
  const [dragOverCanvas, setDragOverCanvas] = useState(false);
  const [newAltOpen, setNewAltOpen] = useState(false);
  const [newAltName, setNewAltName] = useState('');
  const [newAltKind, setNewAltKind] = useState<AlternativeKind>('state');
  const [newAltSource, setNewAltSource] = useState<'current' | 'default' | 'blank'>('default');
  const [reskinOpen, setReskinOpen] = useState(false);
  const [draftPin, setDraftPin] = useState<DraftCommentPin | null>(null);
  const [commentHoverNodeId, setCommentHoverNodeId] = useState<string | null>(null);
  const [stageBoundsTick, setStageBoundsTick] = useState(0);

  const pulseGestureWillChange = useCallback(() => {
    const el = stageTransformRef.current;
    if (!el) return;
    if (el.style.willChange !== 'transform') {
      el.style.willChange = 'transform';
    }
    if (willChangeTimerRef.current) clearTimeout(willChangeTimerRef.current);
    willChangeTimerRef.current = setTimeout(() => {
      if (stageTransformRef.current) {
        stageTransformRef.current.style.willChange = 'auto';
      }
      willChangeTimerRef.current = null;
    }, 180);
  }, []);

  // Clear draft pin when context changes
  React.useEffect(() => {
    setDraftPin(null);
    setCommentHoverNodeId(null);
    setMeasureHoverTargetId(null);
  }, [activeScreenId, activeAlternativeId, editingPrefabId]);

  // Track Alt key for Figma-style Redline distance measurement on hover
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Alt') {
        setAltPressed(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Alt') {
        if (measureHoverRafRef.current !== null) {
          cancelAnimationFrame(measureHoverRafRef.current);
          measureHoverRafRef.current = null;
        }
        setAltPressed(false);
        setMeasureHoverTargetId(null);
      }
    };
    const onBlur = () => {
      if (measureHoverRafRef.current !== null) {
        cancelAnimationFrame(measureHoverRafRef.current);
        measureHoverRafRef.current = null;
      }
      setAltPressed(false);
      setMeasureHoverTargetId(null);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      if (measureHoverRafRef.current !== null) {
        cancelAnimationFrame(measureHoverRafRef.current);
        measureHoverRafRef.current = null;
      }
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  React.useEffect(() => {
    if (activeTool !== 'comment') {
      if (commentHoverRafRef.current !== null) {
        cancelAnimationFrame(commentHoverRafRef.current);
        commentHoverRafRef.current = null;
      }
      setDraftPin(null);
      setCommentHoverNodeId(null);
    }
  }, [activeTool]);

  React.useEffect(() => {
    if (activeCommentId) {
      setDraftPin(null);
    }
  }, [activeCommentId]);

  // First Escape closes an open draft composer without exiting comment tool (second Escape exits in App.tsx)
  React.useEffect(() => {
    if (!draftPin) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        setDraftPin(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [draftPin]);

  const syncStageBounds = useCallback(() => {
    const el = stageRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    stageRectRef.current = {
      left: r.left,
      top: r.top,
      width: r.width,
      height: r.height,
    };
    const wrapper = stageTransformRef.current;
    const frame = canvasFrameRef.current;
    if (wrapper && frame) {
      let offLeft = 0;
      let offTop = 0;
      let cur: HTMLElement | null = frame;
      while (cur && cur !== wrapper) {
        offLeft += cur.offsetLeft;
        offTop += cur.offsetTop;
        cur = cur.offsetParent as HTMLElement | null;
      }
      frameLayoutMetaRef.current = {
        wrapperW: wrapper.offsetWidth,
        wrapperH: wrapper.offsetHeight,
        frameOffsetLeft: offLeft,
        frameOffsetTop: offTop,
      };
    }
    setStageBoundsTick((n) => n + 1);
  }, []);

  // Cache stage bounds & unscaled frame offsets in ResizeObserver (eliminates per-frame getBoundingClientRect reflows!)
  React.useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    syncStageBounds();
    if (typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver(syncStageBounds);
    obs.observe(el);
    if (stageTransformRef.current) obs.observe(stageTransformRef.current);
    if (canvasFrameRef.current) obs.observe(canvasFrameRef.current);
    window.addEventListener('resize', syncStageBounds);
    return () => {
      obs.disconnect();
      window.removeEventListener('resize', syncStageBounds);
      activeGestureCleanupRef.current?.();
      activeGestureCleanupRef.current = null;
      if (willChangeTimerRef.current) clearTimeout(willChangeTimerRef.current);
      if (commentHoverRafRef.current !== null) cancelAnimationFrame(commentHoverRafRef.current);
    };
  }, [syncStageBounds]);

  // Close zoom popover when clicking outside or pressing Escape (before App.tsx exits active tool)
  React.useEffect(() => {
    if (!zoomMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (zoomHudRef.current && !zoomHudRef.current.contains(e.target as Node)) {
        setZoomMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        setZoomMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [zoomMenuOpen]);

  // Track Spacebar for Figma-style hand panning (prevent focused button click & reset on window blur)
  React.useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      if (useDialogStore.getState().activeDialog) return;
      const st = useStudioStore.getState();
      if (
        st.workspaceModalOpen ||
        st.unitySyncModalOpen ||
        st.exportModalOpen ||
        st.importUnityPrefabModal.open ||
        st.nineSliceSpriteId !== null
      ) {
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target?.isContentEditable
      ) {
        return;
      }
      e.preventDefault();
      if (!e.repeat) {
        setSpacePressed(true);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false);
    };
    const onBlur = () => setSpacePressed(false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  // Native non-passive wheel & Safari gesture listeners for smooth MacBook trackpad pan + cursor-anchored pinch-to-zoom
  React.useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const tracker = createWheelGestureTracker();
    let pendingPanX = 0;
    let pendingPanY = 0;
    let pendingZoomFactor = 1;
    let pendingAnchor: { x: number; y: number } | null = null;
    let rafId: number | null = null;

    const flushPending = () => {
      rafId = null;
      const dx = pendingPanX;
      const dy = pendingPanY;
      const zFactor = pendingZoomFactor;
      const anchor = pendingAnchor;
      pendingPanX = 0;
      pendingPanY = 0;
      pendingZoomFactor = 1;
      pendingAnchor = null;

      const store = useStudioStore.getState();
      const panned = {
        x: store.pan.x - dx,
        y: store.pan.y - dy,
      };

      pulseGestureWillChange();
      if (zFactor !== 1) {
        const rect =
          stageRectRef.current.width > 0
            ? stageRectRef.current
            : el.getBoundingClientRect();
        const anchorX = anchor?.x ?? rect.left + rect.width / 2;
        const anchorY = anchor?.y ?? rect.top + rect.height / 2;
        const next = computeAnchoredZoom({
          currentZoom: store.zoom,
          currentPan: panned,
          nextZoom: store.zoom * zFactor,
          anchorClientX: anchorX,
          anchorClientY: anchorY,
          stageRect: rect,
        });
        store.setViewport(next.zoom, next.pan);
      } else if (dx !== 0 || dy !== 0) {
        store.setPan(panned);
      }
    };

    const scheduleFlush = () => {
      if (rafId === null) {
        rafId = window.requestAnimationFrame(flushPending);
      }
    };

    const isInsideIgnoredOverlay = (target: EventTarget | null) =>
      target instanceof Element &&
      Boolean(target.closest('[data-studio-wheel-ignore="true"]'));

    const onWheel = (e: WheelEvent) => {
      if (isInsideIgnoredOverlay(e.target)) {
        // Never allow browser/Electron pinch-zoom even when cursor is over a floating popover
        if (e.ctrlKey) e.preventDefault();
        return;
      }

      e.preventDefault();
      lastPointerRef.current = { x: e.clientX, y: e.clientY };

      const mode = useStudioStore.getState().navigationInputMode;
      const wheelDeltaY = (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY;
      const action = classifyWheelGesture(
        {
          deltaX: e.deltaX,
          deltaY: e.deltaY,
          deltaMode: e.deltaMode,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
          shiftKey: e.shiftKey,
          wheelDeltaY,
          timestamp: e.timeStamp || performance.now(),
        },
        { mode, isMac },
        tracker
      );

      if (action.kind === 'pan') {
        pendingPanX += action.deltaX;
        pendingPanY += action.deltaY;
      } else {
        pendingZoomFactor *= computeZoomFactorFromWheel(action);
        pendingAnchor = { x: e.clientX, y: e.clientY };
      }
      scheduleFlush();
    };

    // Safari / WebKit trackpad pinch-to-zoom support (rAF-coalesced + cached stageRect)
    let safariGestureBaseZoom: number | null = null;
    let safariGestureBasePan: { x: number; y: number } | null = null;
    let safariGestureRafId: number | null = null;
    let safariPendingScale = 1;
    let safariPendingClientX = 0;
    let safariPendingClientY = 0;

    const onGestureStart = (rawEvent: Event) => {
      const e = rawEvent as SafariGestureEvent;
      e.preventDefault();
      if (isInsideIgnoredOverlay(e.target)) {
        safariGestureBaseZoom = null;
        safariGestureBasePan = null;
        return;
      }
      const store = useStudioStore.getState();
      safariGestureBaseZoom = store.zoom;
      safariGestureBasePan = { ...store.pan };
    };

    const flushSafariGesture = () => {
      safariGestureRafId = null;
      if (safariGestureBaseZoom === null || safariGestureBasePan === null) return;
      pulseGestureWillChange();
      const rect =
        stageRectRef.current.width > 0
          ? stageRectRef.current
          : el.getBoundingClientRect();
      const anchorX =
        safariPendingClientX !== 0
          ? safariPendingClientX
          : lastPointerRef.current?.x ?? rect.left + rect.width / 2;
      const anchorY =
        safariPendingClientY !== 0
          ? safariPendingClientY
          : lastPointerRef.current?.y ?? rect.top + rect.height / 2;

      const next = computeAnchoredZoom({
        currentZoom: safariGestureBaseZoom,
        currentPan: safariGestureBasePan,
        nextZoom: safariGestureBaseZoom * safariPendingScale,
        anchorClientX: anchorX,
        anchorClientY: anchorY,
        stageRect: rect,
      });
      useStudioStore.getState().setViewport(next.zoom, next.pan);
    };

    const onGestureChange = (rawEvent: Event) => {
      const e = rawEvent as SafariGestureEvent;
      e.preventDefault();
      if (safariGestureBaseZoom === null || safariGestureBasePan === null) return;
      if (!Number.isFinite(e.scale) || e.scale <= 0) return;
      safariPendingScale = e.scale;
      safariPendingClientX = typeof e.clientX === 'number' ? e.clientX : 0;
      safariPendingClientY = typeof e.clientY === 'number' ? e.clientY : 0;
      if (safariGestureRafId === null) {
        safariGestureRafId = window.requestAnimationFrame(flushSafariGesture);
      }
    };

    const onGestureEnd = (rawEvent: Event) => {
      rawEvent.preventDefault();
      if (safariGestureRafId !== null) {
        window.cancelAnimationFrame(safariGestureRafId);
        safariGestureRafId = null;
        flushSafariGesture();
      }
      safariGestureBaseZoom = null;
      safariGestureBasePan = null;
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', onGestureStart, { passive: false });
    el.addEventListener('gesturechange', onGestureChange, { passive: false });
    el.addEventListener('gestureend', onGestureEnd, { passive: false });

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      if (safariGestureRafId !== null) {
        window.cancelAnimationFrame(safariGestureRafId);
      }
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onGestureStart);
      el.removeEventListener('gesturechange', onGestureChange);
      el.removeEventListener('gestureend', onGestureEnd);
    };
  }, [isMac, pulseGestureWillChange]);

  const activePreset =
    devicePresets.find((p) => p.id === activeDevicePresetId) ??
    devicePresets[0];

  const metrics = useMemo(
    () =>
      computeCanvasMetrics(
        canvasConfig,
        { x: activePreset.width, y: activePreset.height },
        activePreset.dpi
      ),
    [canvasConfig, activePreset]
  );

  const activeScreenView = getScreenVariantView(
    activeScreen,
    activeAlternativeId
  );
  const editingPrefab = editingPrefabId
    ? prefabs[editingPrefabId]
    : null;

  const editableRootId = editingPrefab
    ? editingPrefab.rootNodeId
    : activeScreenView?.rootNodeId ?? null;
  const editableSourceNodes = editingPrefab
    ? editingPrefab.nodes
    : activeScreenView?.nodes ?? null;
  const activePopupOptions = activeScreenView?.popupOptions;

  const expanded = useMemo(() => {
    if (!editableRootId || !editableSourceNodes) return null;
    return getCachedExpandedTree(
      editableRootId,
      editableSourceNodes,
      prefabs
    );
  }, [editableRootId, editableSourceNodes, prefabs]);

  const editorHiddenNodeIds = useMemo(() => {
    const key = getEditorVisibilityViewKey({
      project: { id: projectId },
      editingPrefabId,
      activeScreenId,
      activeAlternativeId,
    });
    const map = editorHiddenNodesByView[key];
    return map ? new Set(Object.keys(map)) : undefined;
  }, [
    projectId,
    editingPrefabId,
    activeScreenId,
    activeAlternativeId,
    editorHiddenNodesByView,
  ]);

  const layout = useMemo(() => {
    if (!editableRootId || !expanded) return {};
    return getCachedResolvedLayout(
      editableRootId,
      expanded.nodes,
      metrics.canvasWidth,
      metrics.canvasHeight,
      metrics.referencePixelsPerUnit,
      sprites,
      fonts,
      tmpStyles
    );
  }, [
    editableRootId,
    expanded,
    metrics.canvasWidth,
    metrics.canvasHeight,
    metrics.referencePixelsPerUnit,
    sprites,
    fonts,
    tmpStyles,
    fontLoadVersion,
  ]);

  const subtreeVersions = useMemo(() => {
    if (!editableRootId || !expanded) return undefined;
    return getCachedSubtreeVersions(
      editableRootId,
      expanded.nodes,
      layout,
      sprites,
      fonts,
      tmpStyles
    );
  }, [editableRootId, expanded, layout, sprites, fonts, tmpStyles]);

  // Optional backdrop screen behind a Popup when editing Popups (decoupled from activeScreen/project.screens edits!)
  const popupBackdrop = useMemo(() => {
    if (!backdropScreen) return null;
    const bgExpanded = getCachedExpandedTree(
      backdropScreen.rootNodeId,
      backdropScreen.nodes,
      prefabs
    );
    const bgLayout = getCachedResolvedLayout(
      backdropScreen.rootNodeId,
      bgExpanded.nodes,
      metrics.canvasWidth,
      metrics.canvasHeight,
      metrics.referencePixelsPerUnit,
      sprites,
      fonts,
      tmpStyles
    );
    const bgSubtreeVersions = getCachedSubtreeVersions(
      backdropScreen.rootNodeId,
      bgExpanded.nodes,
      bgLayout,
      sprites,
      fonts,
      tmpStyles
    );
    return {
      screen: backdropScreen,
      expanded: bgExpanded,
      layout: bgLayout,
      subtreeVersions: bgSubtreeVersions,
    };
  }, [
    backdropScreen,
    prefabs,
    metrics.canvasWidth,
    metrics.canvasHeight,
    metrics.referencePixelsPerUnit,
    sprites,
    fonts,
    tmpStyles,
    fontLoadVersion,
  ]);

  const clientToCanvasCss = (clientX: number, clientY: number) => {
    const frame = canvasFrameRef.current;
    if (!frame) return { x: 0, y: 0 };
    const box = frame.getBoundingClientRect();
    return {
      x: (clientX - box.left) / zoom,
      y: (clientY - box.top) / zoom,
    };
  };

  // Immediately evaluate Redline hover target when Alt is pressed (no 1px mouse wiggle required, like Figma)
  React.useEffect(() => {
    if (
      !altPressed ||
      isDraggingNodeRef.current ||
      activeTool !== 'select' ||
      spacePressed ||
      selectedNodeIds.length === 0 ||
      !expanded ||
      !canvasFrameRef.current
    ) {
      return;
    }
    const latest = lastPointerRef.current;
    if (!latest) return;
    const cssPt = clientToCanvasCss(latest.x, latest.y);
    if (
      cssPt.x < 0 ||
      cssPt.y < 0 ||
      cssPt.x > metrics.canvasWidth ||
      cssPt.y > metrics.canvasHeight
    ) {
      setMeasureHoverTargetId(null);
      return;
    }
    const selSet = new Set(selectedNodeIds);
    const hits = hitTestNodesAtCanvasPoint({
      canvasCssX: cssPt.x,
      canvasCssY: cssPt.y,
      rootNodeId: editableRootId,
      nodes: expanded.nodes,
      layout,
      canvasHeight: metrics.canvasHeight,
      editorHiddenNodeIds,
      skipRoot: false,
      skipLocked: false,
    });
    setMeasureHoverTargetId(hits.find((id) => !selSet.has(id)) ?? null);
  }, [
    altPressed,
    activeTool,
    spacePressed,
    selectedNodeIds,
    expanded,
    editableRootId,
    layout,
    metrics.canvasWidth,
    metrics.canvasHeight,
    editorHiddenNodeIds,
    zoom,
  ]);

  const clientToCanvasYUp = (clientX: number, clientY: number) => {
    const { x: cssX, y: cssY } = clientToCanvasCss(clientX, clientY);
    // Center-relative Unity anchoredPosition when parent is centered
    return {
      x: Math.round(cssX - metrics.canvasWidth / 2),
      y: Math.round(metrics.canvasHeight / 2 - cssY),
    };
  };

  const placeDraftCommentAtClientPoint = (clientX: number, clientY: number) => {
    if (editingPrefab || !activeScreen || !expanded || !canvasFrameRef.current) {
      return;
    }
    const cssPt = clientToCanvasCss(clientX, clientY);
    const edgeTolerance = 16 / Math.max(0.05, zoom);
    const insideFrame =
      cssPt.x >= -edgeTolerance &&
      cssPt.y >= -edgeTolerance &&
      cssPt.x <= metrics.canvasWidth + edgeTolerance &&
      cssPt.y <= metrics.canvasHeight + edgeTolerance;
    if (!insideFrame) {
      setDraftPin(null);
      if (activeCommentId) setActiveCommentId(null);
      return;
    }
    const clampedX = Math.min(metrics.canvasWidth, Math.max(0, cssPt.x));
    const clampedY = Math.min(metrics.canvasHeight, Math.max(0, cssPt.y));
    const hitNodeId = hitTestNodeForComment({
      canvasCssX: clampedX,
      canvasCssY: clampedY,
      rootNodeId: editableRootId,
      nodes: expanded.nodes,
      layout,
      canvasHeight: metrics.canvasHeight,
      skipRoot: true,
    });
    setActiveCommentId(null);
    setDraftPin({
      canvasCssX: clampedX,
      canvasCssY: clampedY,
      nodeId: hitNodeId,
      nodeName: hitNodeId ? expanded.nodes[hitNodeId]?.name : undefined,
    });
  };

  const startPan = (e: React.PointerEvent) => {
    e.preventDefault();
    activeGestureCleanupRef.current?.();
    setIsPanning(true);
    pulseGestureWillChange();
    const startX = e.clientX;
    const startY = e.clientY;
    const initPan = { ...useStudioStore.getState().pan };
    let pendingX = initPan.x;
    let pendingY = initPan.y;
    let rafId: number | null = null;

    const flush = () => {
      rafId = null;
      pulseGestureWillChange();
      setPan({ x: pendingX, y: pendingY });
    };
    const onMove = (ev: PointerEvent) => {
      pendingX = initPan.x + (ev.clientX - startX);
      pendingY = initPan.y + (ev.clientY - startY);
      if (rafId === null) {
        rafId = window.requestAnimationFrame(flush);
      }
    };
    const cleanup = (shouldFlush: boolean) => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
        if (shouldFlush) flush();
      }
      setIsPanning(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (activeGestureCleanupRef.current === abortCleanup) {
        activeGestureCleanupRef.current = null;
      }
    };
    const onUp = () => cleanup(true);
    const abortCleanup = () => cleanup(false);
    activeGestureCleanupRef.current = abortCleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleStagePointerDown = (e: React.PointerEvent) => {
    if (e.button === 2) return;
    useStudioStore.getState().setScreenSelectionFocused(false);
    if (e.button === 1 || activeTool === 'hand' || spacePressed) {
      startPan(e);
      return;
    }

    if (activeTool === 'comment') {
      if (!editingPrefab && activeScreen && canvasFrameRef.current) {
        placeDraftCommentAtClientPoint(e.clientX, e.clientY);
      }
      return;
    }

    // Creation tool click directly on canvas
    if (activeTool !== 'select' && canvasFrameRef.current) {
      const pos = clientToCanvasYUp(e.clientX, e.clientY);
      addWidgetNode(activeTool, editableRootId, pos);
      return;
    }

    // Close open comment popover when clicking background
    if (activeCommentId) setActiveCommentId(null);
    if (draftPin) setDraftPin(null);

    // Clicked empty background outside canvas (or outside any UI node) -> deselect
    const targetEl = e.target as Element | null;
    const insideIgnoredOverlay = Boolean(
      targetEl?.closest('[data-studio-wheel-ignore="true"]')
    );
    const insideUnlockedNode = Boolean(
      targetEl?.closest('[data-node-id]:not([data-node-locked="1"])')
    );
    if (!insideIgnoredOverlay && !insideUnlockedNode) {
      selectNodes([]);
    }
  };

  const handleStagePointerMove = (e: React.PointerEvent) => {
    lastPointerRef.current = { x: e.clientX, y: e.clientY };

    // Figma-style Alt-Hover Redlines (when holding Alt with an active selection and not dragging)
    if (
      (e.altKey || altPressed) &&
      !isDraggingNodeRef.current &&
      activeTool === 'select' &&
      !spacePressed &&
      selectedNodeIds.length > 0 &&
      expanded &&
      canvasFrameRef.current
    ) {
      if (!altPressed && e.altKey) setAltPressed(true);
      if (measureHoverRafRef.current === null) {
        measureHoverRafRef.current = window.requestAnimationFrame(() => {
          measureHoverRafRef.current = null;
          const latest = lastPointerRef.current;
          if (!latest || isDraggingNodeRef.current) return;
          const cssPt = clientToCanvasCss(latest.x, latest.y);
          if (
            cssPt.x < 0 ||
            cssPt.y < 0 ||
            cssPt.x > metrics.canvasWidth ||
            cssPt.y > metrics.canvasHeight
          ) {
            setMeasureHoverTargetId((prev) => (prev === null ? prev : null));
            return;
          }
          const selSet = new Set(selectedNodeIds);
          const hits = hitTestNodesAtCanvasPoint({
            canvasCssX: cssPt.x,
            canvasCssY: cssPt.y,
            rootNodeId: editableRootId,
            nodes: expanded.nodes,
            layout,
            canvasHeight: metrics.canvasHeight,
            editorHiddenNodeIds,
            skipRoot: false,
            skipLocked: false,
          });
          const hitOther = hits.find((id) => !selSet.has(id)) ?? null;
          setMeasureHoverTargetId((prev) => (prev === hitOther ? prev : hitOther));
        });
      }
    } else if (measureHoverTargetId !== null) {
      setMeasureHoverTargetId(null);
    }

    if (
      activeTool !== 'comment' ||
      editingPrefab ||
      !activeScreen ||
      !expanded ||
      draftPin ||
      !canvasFrameRef.current
    ) {
      if (commentHoverNodeId !== null) setCommentHoverNodeId(null);
      return;
    }
    if (commentHoverRafRef.current !== null) return;
    commentHoverRafRef.current = window.requestAnimationFrame(() => {
      commentHoverRafRef.current = null;
      const latest = lastPointerRef.current;
      if (!latest) return;
      const cssPt = clientToCanvasCss(latest.x, latest.y);
      if (
        cssPt.x < 0 ||
        cssPt.y < 0 ||
        cssPt.x > metrics.canvasWidth ||
        cssPt.y > metrics.canvasHeight
      ) {
        setCommentHoverNodeId((prev) => (prev === null ? prev : null));
        return;
      }
      const hitId = hitTestNodeForComment({
        canvasCssX: cssPt.x,
        canvasCssY: cssPt.y,
        rootNodeId: editableRootId,
        nodes: expanded.nodes,
        layout,
        canvasHeight: metrics.canvasHeight,
        skipRoot: true,
      });
      setCommentHoverNodeId((prev) => (prev === hitId ? prev : hitId));
    });
  };

  const startMoveSelection = (
    e: React.PointerEvent,
    candidateIds: string[],
    options?: { narrowOnClickId?: string }
  ) => {
    if (e.button === 2 || !expanded) return;
    e.stopPropagation();
    if (e.button === 1 || activeTool === 'hand' || spacePressed) {
      startPan(e);
      return;
    }

    const isFullScreenLockedLocal =
      !editingPrefab &&
      activeScreen?.kind === 'screen' &&
      !activeScreen?.unityPrefabLink;
    const targetIds = resolveTransformTargets(
      candidateIds,
      expanded.nodes,
      layout,
      editableRootId,
      isFullScreenLockedLocal
    );
    if (targetIds.length === 0) {
      if (options?.narrowOnClickId) selectNodes([options.narrowOnClickId]);
      return;
    }

    const snapshots = captureTransformSnapshots(targetIds, expanded.nodes, layout);
    const movableSnapshots = snapshots.filter(
      (s) => !(s.initRect.drivenBy?.posX && s.initRect.drivenBy?.posY)
    );
    if (movableSnapshots.length === 0) {
      if (options?.narrowOnClickId) selectNodes([options.narrowOnClickId]);
      return;
    }

    const startGroupBounds = computeGroupCanvasBounds(
      movableSnapshots.map((s) => s.nodeId),
      layout
    );
    if (!startGroupBounds) return;

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const movingIdSet = new Set(movableSnapshots.map((s) => s.nodeId));

    // Collect parent container, sibling & canvas snap targets in CSS top-left coordinates (Figma-style)
    const snapXs: number[] = [0, metrics.canvasWidth / 2, metrics.canvasWidth];
    const snapYs: number[] = [0, metrics.canvasHeight / 2, metrics.canvasHeight];
    const siblingCssBoxes: CssBox[] = [];
    const seenParents = new Set<string>();
    for (const snap of movableSnapshots) {
      const parentId = expanded.nodes[snap.nodeId]?.parentId;
      if (!parentId || seenParents.has(parentId)) continue;
      seenParents.add(parentId);
      const parentNode = expanded.nodes[parentId];
      if (!parentNode) continue;
      // Snap to parent container's edges & center (like Figma Frame snapping)
      const pr = layout[parentId];
      if (pr) {
        const pLeft = pr.canvasBounds.minX;
        const pRight = pr.canvasBounds.maxX;
        const pTop = metrics.canvasHeight - pr.canvasBounds.maxY;
        const pBot = metrics.canvasHeight - pr.canvasBounds.minY;
        snapXs.push(pLeft, (pLeft + pRight) / 2, pRight);
        snapYs.push(pTop, (pTop + pBot) / 2, pBot);
      }
      for (const sibId of parentNode.childrenIds) {
        if (movingIdSet.has(sibId)) continue;
        const sibNode = expanded.nodes[sibId];
        if (!sibNode || !sibNode.active || editorHiddenNodeIds?.has(sibId)) {
          continue;
        }
        const sr = layout[sibId];
        if (!sr) continue;
        const cLeft = sr.canvasBounds.minX;
        const cRight = sr.canvasBounds.maxX;
        const cTop = metrics.canvasHeight - sr.canvasBounds.maxY;
        const cBot = metrics.canvasHeight - sr.canvasBounds.minY;
        snapXs.push(cLeft, (cLeft + cRight) / 2, cRight);
        snapYs.push(cTop, (cTop + cBot) / 2, cBot);
        siblingCssBoxes.push({
          left: cLeft,
          right: cRight,
          top: cTop,
          bottom: cBot,
        });
      }
    }

    let moved = false;
    const beforeDragProject = useStudioStore.getState().project;
    const SNAP_THRESHOLD = 8 / zoom;

    // Fast transient DOM preview for a single simple un-transformed node
    const singleSnap = movableSnapshots.length === 1 ? movableSnapshots[0] : null;
    const singleNode = singleSnap ? expanded.nodes[singleSnap.nodeId] : null;
    const parentMat = singleSnap?.parentMatrix ?? null;
    const hasNonIdentityParent =
      Boolean(parentMat) &&
      (Math.abs(parentMat!.a - 1) > 1e-3 ||
        Math.abs(parentMat!.b) > 1e-3 ||
        Math.abs(parentMat!.c) > 1e-3 ||
        Math.abs(parentMat!.d - 1) > 1e-3);
    const hasMaskingShape = Boolean(
      singleNode?.unityPreservedData?.customComponents?.some((cc) =>
        /maskingshape/i.test(cc.shortName || cc.typeName)
      )
    );
    const useTransientDomPreview =
      Boolean(singleSnap) &&
      !singleSnap!.initRect.drivenBy &&
      !hasNonIdentityParent &&
      !hasMaskingShape;
    const draggedEl =
      useTransientDomPreview && singleSnap
        ? ((activeTreeRef.current ?? canvasFrameRef.current)?.querySelector(
            `[data-node-id="${CSS.escape(singleSnap.nodeId)}"]`
          ) as HTMLElement | null)
        : null;
    const origNodeTransform = draggedEl ? draggedEl.style.transform : '';
    const origSelBoxTransform = selectionBoxRef.current
      ? selectionBoxRef.current.style.transform
      : '';

    let latestClientX = startClientX;
    let latestClientY = startClientY;
    let latestAltKey = e.altKey;
    let lastCommittedDx = 0;
    let lastCommittedDyUp = 0;
    let finalDx = 0;
    let finalDyDown = 0;
    let lastGuideSig = '';
    let lastEqGuideSig = '';
    let dragRafId: number | null = null;
    isDraggingNodeRef.current = true;
    setMeasureHoverTargetId(null);

    const flushDrag = () => {
      dragRafId = null;
      const dxCanvas = (latestClientX - startClientX) / zoom;
      const dyCanvasYDown = (latestClientY - startClientY) / zoom;
      if (!moved && Math.hypot(dxCanvas, dyCanvasYDown) < 2) return;
      if (!moved) {
        moved = true;
        if (draggedEl) draggedEl.style.willChange = 'transform';
        if (!useTransientDomPreview) {
          useStudioStore.getState().pushHistorySnapshot(beforeDragProject);
        }
      }

      let adjX = dxCanvas;
      let adjYDown = dyCanvasYDown;
      const guides: SnapGuide[] = [];
      let eqGuides: EqualSpacingGuide[] = [];

      if (!latestAltKey) {
        const curLeft = startGroupBounds.minX + dxCanvas;
        const curW = startGroupBounds.width;
        const curMidX = curLeft + curW / 2;
        const curRight = curLeft + curW;

        let bestDx: number | null = null;
        let bestGuideX: number | null = null;
        for (let i = 0; i < snapXs.length; i++) {
          const sx = snapXs[i];
          const d0 = sx - curLeft;
          if (Math.abs(d0) <= SNAP_THRESHOLD && (bestDx === null || Math.abs(d0) < Math.abs(bestDx))) {
            bestDx = d0; bestGuideX = sx;
          }
          const d1 = sx - curMidX;
          if (Math.abs(d1) <= SNAP_THRESHOLD && (bestDx === null || Math.abs(d1) < Math.abs(bestDx))) {
            bestDx = d1; bestGuideX = sx;
          }
          const d2 = sx - curRight;
          if (Math.abs(d2) <= SNAP_THRESHOLD && (bestDx === null || Math.abs(d2) < Math.abs(bestDx))) {
            bestDx = d2; bestGuideX = sx;
          }
        }

        const curTop =
          metrics.canvasHeight - startGroupBounds.maxY + dyCanvasYDown;
        const curH = startGroupBounds.height;
        const curMidY = curTop + curH / 2;
        const curBot = curTop + curH;

        let bestDy: number | null = null;
        let bestGuideY: number | null = null;
        for (let i = 0; i < snapYs.length; i++) {
          const sy = snapYs[i];
          const d0 = sy - curTop;
          if (Math.abs(d0) <= SNAP_THRESHOLD && (bestDy === null || Math.abs(d0) < Math.abs(bestDy))) {
            bestDy = d0; bestGuideY = sy;
          }
          const d1 = sy - curMidY;
          if (Math.abs(d1) <= SNAP_THRESHOLD && (bestDy === null || Math.abs(d1) < Math.abs(bestDy))) {
            bestDy = d1; bestGuideY = sy;
          }
          const d2 = sy - curBot;
          if (Math.abs(d2) <= SNAP_THRESHOLD && (bestDy === null || Math.abs(d2) < Math.abs(bestDy))) {
            bestDy = d2; bestGuideY = sy;
          }
        }

        // Figma-style Smart Equal-Spacing Snap between siblings
        if (siblingCssBoxes.length >= 2) {
          const eq = computeEqualSpacingSnap(
            {
              left: curLeft,
              right: curRight,
              top: curTop,
              bottom: curBot,
            },
            siblingCssBoxes,
            SNAP_THRESHOLD
          );
          const keptEq: EqualSpacingGuide[] = [];
          if (
            eq.dx !== null &&
            (bestDx === null || Math.abs(eq.dx) < Math.abs(bestDx))
          ) {
            bestDx = eq.dx;
            bestGuideX = null;
            keptEq.push(...eq.guides.filter((g) => g.orientation === 'h'));
          }
          if (
            eq.dy !== null &&
            (bestDy === null || Math.abs(eq.dy) < Math.abs(bestDy))
          ) {
            bestDy = eq.dy;
            bestGuideY = null;
            keptEq.push(...eq.guides.filter((g) => g.orientation === 'v'));
          }
          eqGuides = keptEq;
        }

        if (bestDx !== null) {
          adjX += bestDx;
          if (bestGuideX !== null) guides.push({ orientation: 'v', pos: bestGuideX });
        }
        if (bestDy !== null) {
          adjYDown += bestDy;
          if (bestGuideY !== null) guides.push({ orientation: 'h', pos: bestGuideY });
        }
      }

      const guideSig =
        guides.length === 0
          ? ''
          : guides.map((g) => `${g.orientation}:${Math.round(g.pos)}`).join('|');
      if (guideSig !== lastGuideSig) {
        lastGuideSig = guideSig;
        setSnapGuides(guides);
      }

      const eqGuideSig =
        eqGuides.length === 0
          ? ''
          : eqGuides
              .map(
                (g) =>
                  `${g.orientation}:${Math.round(g.x1)}:${Math.round(g.y1)}:${Math.round(g.x2)}:${Math.round(g.y2)}:${g.gapPx}`
              )
              .join('|');
      if (eqGuideSig !== lastEqGuideSig) {
        lastEqGuideSig = eqGuideSig;
        setEqualSpacingGuides(eqGuides);
      }

      const roundedDx = Math.round(adjX);
      const roundedDyUp = Math.round(-adjYDown);
      finalDx = roundedDx;
      finalDyDown = -roundedDyUp;

      if (useTransientDomPreview && draggedEl) {
        const translate = `translate3d(${finalDx}px, ${finalDyDown}px, 0)`;
        draggedEl.style.transform = origNodeTransform
          ? `${translate} ${origNodeTransform}`
          : translate;
        if (selectionBoxRef.current) {
          selectionBoxRef.current.style.transform = origSelBoxTransform
            ? `${translate} ${origSelBoxTransform}`
            : translate;
        }
        return;
      }

      if (roundedDx === lastCommittedDx && roundedDyUp === lastCommittedDyUp) return;
      lastCommittedDx = roundedDx;
      lastCommittedDyUp = roundedDyUp;
      const updates = computeMultiMoveTransforms(
        movableSnapshots,
        roundedDx,
        roundedDyUp,
        { roundToInt: true }
      );
      applyBatchNodeRectTransforms(updates, { skipHistory: true });
    };

    const onMove = (ev: PointerEvent) => {
      latestClientX = ev.clientX;
      latestClientY = ev.clientY;
      latestAltKey = ev.altKey;
      if (dragRafId === null) {
        dragRafId = window.requestAnimationFrame(flushDrag);
      }
    };

    const cleanupDrag = (commit: boolean) => {
      if (dragRafId !== null) {
        window.cancelAnimationFrame(dragRafId);
        dragRafId = null;
        if (commit) flushDrag();
      }
      if (draggedEl) {
        draggedEl.style.transform = origNodeTransform;
        draggedEl.style.willChange = 'auto';
      }
      if (selectionBoxRef.current) {
        selectionBoxRef.current.style.transform = origSelBoxTransform;
      }
      if (
        commit &&
        moved &&
        useTransientDomPreview &&
        (finalDx !== 0 || finalDyDown !== 0)
      ) {
        useStudioStore.getState().pushHistorySnapshot(beforeDragProject);
        const updates = computeMultiMoveTransforms(
          movableSnapshots,
          finalDx,
          -finalDyDown,
          { roundToInt: true }
        );
        applyBatchNodeRectTransforms(updates, { skipHistory: true });
      } else if (commit && !moved && options?.narrowOnClickId) {
        selectNodes([options.narrowOnClickId]);
      }
      isDraggingNodeRef.current = false;
      if (lastGuideSig !== '') setSnapGuides([]);
      if (lastEqGuideSig !== '') setEqualSpacingGuides([]);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (activeGestureCleanupRef.current === abortDrag) {
        activeGestureCleanupRef.current = null;
      }
    };

    const onUp = () => cleanupDrag(true);
    const abortDrag = () => cleanupDrag(false);
    activeGestureCleanupRef.current?.();
    activeGestureCleanupRef.current = abortDrag;

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleNodePointerDown = (e: React.PointerEvent, clickedId: string) => {
    if (e.button === 2) return;
    e.stopPropagation();
    if (e.button === 1 || activeTool === 'hand' || spacePressed) {
      startPan(e);
      return;
    }
    if (activeTool === 'comment') {
      if (!editingPrefab && activeScreen && canvasFrameRef.current) {
        placeDraftCommentAtClientPoint(e.clientX, e.clientY);
      }
      return;
    }
    if (activeTool !== 'select') {
      const pos = clientToCanvasYUp(e.clientX, e.clientY);
      addWidgetNode(activeTool, editableRootId, pos);
      return;
    }
    if (activeCommentId) setActiveCommentId(null);
    if (draftPin) setDraftPin(null);

    if (!expanded) return;

    // Locked nodes (and their subtrees) are never clickable/selectable via Canvas (only via Hierarchy).
    // If a synthetic/fallback event hits a locked node, pass through to any unlocked layer underneath.
    let effectiveClickedId: string | null = clickedId;
    if (isNodeEffectivelyLocked(clickedId, expanded.nodes)) {
      const cssPt = clientToCanvasCss(e.clientX, e.clientY);
      const underlying = hitTestNodesAtCanvasPoint({
        canvasCssX: cssPt.x,
        canvasCssY: cssPt.y,
        rootNodeId: editableRootId,
        nodes: expanded.nodes,
        layout,
        canvasHeight: metrics.canvasHeight,
        editorHiddenNodeIds,
        skipRoot: false,
        skipLocked: true,
      });
      effectiveClickedId = underlying[0] ?? null;
    }
    if (!effectiveClickedId) {
      if (!e.shiftKey) selectNodes([]);
      return;
    }

    // Preserve selected parent when dragging over its children (double-click or Ctrl/Cmd+Click drills into children),
    // and select Prefab Instance roots first when clicking inside an unselected Prefab Instance.
    const targetId = resolvePointerTargetNodeId({
      clickedId: effectiveClickedId,
      selectedNodeIds,
      nodes: expanded.nodes,
      instanceOwnership: expanded.instanceOwnership,
      editableRootId,
      deepSelect: e.ctrlKey || e.metaKey,
    });
    if (!targetId) {
      if (!e.shiftKey) selectNodes([]);
      return;
    }

    if (e.shiftKey) {
      const next = selectedNodeIds.includes(targetId)
        ? selectedNodeIds.filter((id) => id !== targetId)
        : [...selectedNodeIds, targetId];
      selectNodes(next, {
        anchorId: next.includes(targetId) ? targetId : next[0] ?? null,
      });
      return;
    }

    // Clicking an already-selected node in a multi-selection keeps the group selected for dragging
    // (and narrows to just that node on pointerup if the user didn't drag).
    if (selectedNodeIds.length > 1 && selectedNodeIds.includes(targetId)) {
      startMoveSelection(e, selectedNodeIds, { narrowOnClickId: targetId });
      return;
    }

    selectNodes([targetId]);
    startMoveSelection(e, [targetId]);
  };

  const handleNodeDoubleClickImpl = (e: React.MouseEvent, clickedId: string) => {
    e.stopPropagation();
    if (!expanded) return;
    if (isNodeEffectivelyLocked(clickedId, expanded.nodes)) {
      const cssPt = clientToCanvasCss(e.clientX, e.clientY);
      const underlying = hitTestNodesAtCanvasPoint({
        canvasCssX: cssPt.x,
        canvasCssY: cssPt.y,
        rootNodeId: editableRootId,
        nodes: expanded.nodes,
        layout,
        canvasHeight: metrics.canvasHeight,
        editorHiddenNodeIds,
        skipRoot: false,
        skipLocked: true,
      });
      if (underlying[0]) {
        selectNodes([underlying[0]]);
      }
      return;
    }
    selectNodes([clickedId]);
  };

  const handleNodeContextMenuImpl = (e: React.MouseEvent, clickedId: string) => {
    if (!expanded || !editableRootId) return;
    const state = useStudioStore.getState();

    const cssPt = clientToCanvasCss(e.clientX, e.clientY);
    const yUpPt = clientToCanvasYUp(e.clientX, e.clientY);
    const overlappingNodeIds = hitTestNodesAtCanvasPoint({
      canvasCssX: cssPt.x,
      canvasCssY: cssPt.y,
      rootNodeId: editableRootId,
      nodes: expanded.nodes,
      layout,
      canvasHeight: metrics.canvasHeight,
      editorHiddenNodeIds,
      skipRoot: false,
      skipLocked: true,
    });

    // Locked nodes cannot be targeted/selected via Canvas right-click -> fall through to unlocked layer or stage menu.
    let effectiveClickedId: string | null = clickedId;
    if (isNodeEffectivelyLocked(clickedId, expanded.nodes)) {
      effectiveClickedId = overlappingNodeIds[0] ?? null;
    }
    if (!effectiveClickedId) {
      handleStageContextMenu(e);
      return;
    }

    // Preserve multi-selection if right-clicking an already-selected unlocked node
    const targetId =
      state.selectedNodeIds.includes(effectiveClickedId) &&
      !isNodeEffectivelyLocked(effectiveClickedId, expanded.nodes)
        ? effectiveClickedId
        : resolvePointerTargetNodeId({
            clickedId: effectiveClickedId,
            selectedNodeIds: state.selectedNodeIds,
            nodes: expanded.nodes,
            instanceOwnership: expanded.instanceOwnership,
            editableRootId,
            deepSelect: e.ctrlKey || e.metaKey,
          });

    if (!targetId) {
      handleStageContextMenu(e);
      return;
    }

    if (!state.selectedNodeIds.includes(targetId)) {
      selectNodes([targetId]);
    }

    const nextSelected = useStudioStore.getState().selectedNodeIds;
    const entries = buildNodeContextMenuEntries({
      surface: 'canvas',
      targetNodeId: targetId,
      selectedNodeIds: nextSelected,
      editableRootId,
      nodes: expanded.nodes,
      instanceOwnership: expanded.instanceOwnership,
      sourceNodes: editableSourceNodes,
      overlappingNodeIds,
      canvasClickYUp: yUpPt,
      onAddNote:
        !editingPrefab && activeScreen
          ? (nid, nname) => {
              setActiveCommentId(null);
              useStudioStore.getState().setShowComments(true);
              setDraftPin({
                canvasCssX: Math.min(metrics.canvasWidth, Math.max(0, cssPt.x)),
                canvasCssY: Math.min(metrics.canvasHeight, Math.max(0, cssPt.y)),
                nodeId: nid === editableRootId ? null : nid,
                nodeName: nid === editableRootId ? undefined : nname,
              });
            }
          : undefined,
    });

    openContextMenuFromEvent(e, entries, { testId: `ctx-canvas-node-${targetId}` });
  };

  const handleStageContextMenu = (e: React.MouseEvent) => {
    const state = useStudioStore.getState();
    const cssPt = clientToCanvasCss(e.clientX, e.clientY);
    const yUpPt = clientToCanvasYUp(e.clientX, e.clientY);
    const insideFrame =
      Boolean(canvasFrameRef.current) &&
      cssPt.x >= 0 &&
      cssPt.y >= 0 &&
      cssPt.x <= metrics.canvasWidth &&
      cssPt.y <= metrics.canvasHeight;
    const editorHiddenCount = editorHiddenNodeIds?.size ?? 0;

    openContextMenuFromEvent(
      e,
      [
        ...(state.nodeClipboard && editableRootId
          ? [
              {
                type: 'item' as const,
                id: 'stage-paste-here',
                label: t('contextMenu.pasteHere'),
                icon: <ClipboardPaste className="w-3.5 h-3.5" />,
                shortcut: 'Mod+V',
                onSelect: () => {
                  state.pasteNodes({
                    parentId: editableRootId,
                    position: insideFrame ? yUpPt : { x: 0, y: 0 },
                  });
                },
              },
            ]
          : []),
        ...(editableRootId
          ? [
              {
                type: 'submenu' as const,
                id: 'stage-add-element',
                label: t('contextMenu.addElementHere'),
                icon: <Plus className="w-3.5 h-3.5" />,
                items: buildWidgetAddItems((widget) => {
                  addWidgetNode(
                    widget,
                    editableRootId,
                    insideFrame ? yUpPt : { x: 0, y: 0 }
                  );
                }, state.advancedMode),
              },
            ]
          : []),
        ...(!editingPrefab && activeScreen && insideFrame
          ? [
              {
                type: 'item' as const,
                id: 'stage-add-comment',
                label: t('contextMenu.addCommentPinHere'),
                icon: <MessageSquarePlus className="w-3.5 h-3.5" />,
                onSelect: () => {
                  state.setShowComments(true);
                  placeDraftCommentAtClientPoint(e.clientX, e.clientY);
                },
              },
            ]
          : []),
        { type: 'separator' },
        {
          type: 'item',
          id: 'stage-zoom-fit',
          label: t('viewport.zoomToFit'),
          icon: <Maximize2 className="w-3.5 h-3.5" />,
          shortcut: 'Shift+1',
          onSelect: () => fitToViewport(),
        },
        {
          type: 'item',
          id: 'stage-zoom-100',
          label: t('shortcuts.zoom100'),
          icon: <Crosshair className="w-3.5 h-3.5" />,
          shortcut: 'Mod+0',
          onSelect: () => zoomToTargetAtCenter(1),
        },
        {
          type: 'item',
          id: 'stage-zoom-in',
          label: t('viewport.zoomIn'),
          icon: <ZoomIn className="w-3.5 h-3.5" />,
          shortcut: 'Mod++',
          onSelect: () => zoomIn(),
        },
        {
          type: 'item',
          id: 'stage-zoom-out',
          label: t('viewport.zoomOut'),
          icon: <ZoomOut className="w-3.5 h-3.5" />,
          shortcut: 'Mod+-',
          onSelect: () => zoomOut(),
        },
        { type: 'separator' },
        {
          type: 'submenu',
          id: 'stage-overlays',
          label: t('contextMenu.viewOverlays'),
          icon: <Eye className="w-3.5 h-3.5" />,
          items: [
            {
              type: 'item',
              id: 'ov-anchors',
              label: t('topBar.toggleAnchorsTooltip'),
              checked: state.showAnchors,
              onSelect: () => state.setShowAnchors(!state.showAnchors),
            },
            {
              type: 'item',
              id: 'ov-grid',
              label: t('topBar.toggleGridTooltip'),
              checked: state.showGrid,
              onSelect: () => state.setShowGrid(!state.showGrid),
            },
            {
              type: 'item',
              id: 'ov-comments',
              label: t('topBar.toggleCommentsTooltip'),
              checked: state.showComments,
              onSelect: () => state.setShowComments(!state.showComments),
            },
            {
              type: 'item',
              id: 'ov-resolved',
              label: t('contextMenu.showResolvedPins'),
              checked: state.showResolvedComments,
              onSelect: () =>
                state.setShowResolvedComments(!state.showResolvedComments),
            },
            { type: 'separator' },
            {
              type: 'item',
              id: 'ov-advanced',
              label: t('topBar.advanced'),
              checked: state.advancedMode,
              onSelect: () => state.setAdvancedMode(!state.advancedMode),
            },
          ],
        },
        ...(editorHiddenCount > 0
          ? [
              {
                type: 'item' as const,
                id: 'stage-unhide-all',
                label: t('contextMenu.unhideAllCount', {
                  count: editorHiddenCount,
                }),
                icon: <Eye className="w-3.5 h-3.5" />,
                onSelect: () => state.unhideAllEditorNodes(),
              },
            ]
          : []),
        {
          type: 'item',
          id: 'stage-rotate',
          label: t('topBar.rotateOrientationTooltip'),
          icon: <RotateCw className="w-3.5 h-3.5" />,
          onSelect: () => state.flipActiveDeviceOrientation(),
        },
        ...(editingPrefab
          ? [
              { type: 'separator' as const },
              {
                type: 'item' as const,
                id: 'stage-exit-template',
                label: t('contextMenu.exitTemplateIsolation'),
                icon: <ArrowLeft className="w-3.5 h-3.5" />,
                onSelect: () => exitPrefabEditing(),
              },
            ]
          : []),
      ],
      { testId: 'ctx-canvas-stage' }
    );
  };

  // Stable refs so React.memo(NodeRenderer) never re-renders the entire node tree on zoom/pan/selection!
  const nodePointerDownRef = useRef(handleNodePointerDown);
  nodePointerDownRef.current = handleNodePointerDown;
  const nodeDoubleClickRef = useRef(handleNodeDoubleClickImpl);
  nodeDoubleClickRef.current = handleNodeDoubleClickImpl;
  const nodeContextMenuRef = useRef(handleNodeContextMenuImpl);
  nodeContextMenuRef.current = handleNodeContextMenuImpl;

  const stableNodePointerDown = useCallback(
    (e: React.PointerEvent, clickedId: string) =>
      nodePointerDownRef.current(e, clickedId),
    []
  );
  const stableNodeDoubleClick = useCallback(
    (e: React.MouseEvent, clickedId: string) =>
      nodeDoubleClickRef.current(e, clickedId),
    []
  );
  const stableNodeContextMenu = useCallback(
    (e: React.MouseEvent, clickedId: string) =>
      nodeContextMenuRef.current(e, clickedId),
    []
  );

  const startResize = (
    e: React.PointerEvent,
    targetIds: string[],
    initialBounds: GroupCanvasBounds,
    handle: ResizeHandle
  ) => {
    if (e.button === 2 || !expanded || targetIds.length === 0) return;
    e.stopPropagation();
    if (e.button === 1 || activeTool === 'hand' || spacePressed) {
      startPan(e);
      return;
    }
    e.preventDefault();

    const snapshots = captureTransformSnapshots(targetIds, expanded.nodes, layout);
    if (snapshots.length === 0) return;

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    let pendingX = startClientX;
    let pendingY = startClientY;
    let pendingShift = e.shiftKey;
    let rafId: number | null = null;
    let resized = false;
    let lastSig = '';
    const beforeResizeProject = useStudioStore.getState().project;

    const flush = () => {
      rafId = null;
      const totalDx = (pendingX - startClientX) / zoom;
      const totalDyYUp = -(pendingY - startClientY) / zoom;
      if (!resized && Math.hypot(totalDx, totalDyYUp) < 0.5) return;
      const sig = `${Math.round(totalDx * 10)}|${Math.round(totalDyYUp * 10)}|${pendingShift ? 1 : 0}`;
      if (sig === lastSig) return;
      lastSig = sig;
      if (!resized) {
        resized = true;
        useStudioStore.getState().pushHistorySnapshot(beforeResizeProject);
      }
      const updates = computeMultiResizeTransforms(
        snapshots,
        initialBounds,
        handle,
        totalDx,
        totalDyYUp,
        { keepAspect: pendingShift }
      );
      applyBatchNodeRectTransforms(updates, { skipHistory: true });
    };

    const onMove = (ev: PointerEvent) => {
      pendingX = ev.clientX;
      pendingY = ev.clientY;
      pendingShift = ev.shiftKey;
      if (rafId === null) {
        rafId = window.requestAnimationFrame(flush);
      }
    };

    const cleanupResize = (shouldFlush: boolean) => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
        if (shouldFlush) flush();
      }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (activeGestureCleanupRef.current === abortResize) {
        activeGestureCleanupRef.current = null;
      }
    };
    const onUp = () => cleanupResize(true);
    const abortResize = () => cleanupResize(false);
    activeGestureCleanupRef.current?.();
    activeGestureCleanupRef.current = abortResize;

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const startRotate = (
    e: React.PointerEvent,
    targetIds: string[],
    pivotCanvas: { x: number; y: number }
  ) => {
    if (e.button === 2 || !expanded || targetIds.length === 0) return;
    e.stopPropagation();
    if (e.button === 1 || activeTool === 'hand' || spacePressed) {
      startPan(e);
      return;
    }
    e.preventDefault();
    const frame = canvasFrameRef.current;
    if (!frame) return;

    const snapshots = captureTransformSnapshots(targetIds, expanded.nodes, layout);
    if (snapshots.length === 0) return;

    const box = frame.getBoundingClientRect();
    const pivotClientX = box.left + pivotCanvas.x * zoom;
    const pivotClientY =
      box.top + (metrics.canvasHeight - pivotCanvas.y) * zoom;
    const startAngleDeg =
      (Math.atan2(pivotClientY - e.clientY, e.clientX - pivotClientX) * 180) /
      Math.PI;

    let rotated = false;
    let lastDeltaDeg: number | null = null;
    let pendingClientX = e.clientX;
    let pendingClientY = e.clientY;
    let pendingShift = e.shiftKey;
    let rafId: number | null = null;
    const beforeRotateProject = useStudioStore.getState().project;

    const flush = () => {
      rafId = null;
      const curAngleDeg =
        (Math.atan2(
          pivotClientY - pendingClientY,
          pendingClientX - pivotClientX
        ) *
          180) /
        Math.PI;
      let deltaDeg = curAngleDeg - startAngleDeg;
      while (deltaDeg > 180) deltaDeg -= 360;
      while (deltaDeg < -180) deltaDeg += 360;

      if (pendingShift) {
        if (snapshots.length === 1) {
          const initRot = snapshots[0].initRt.rotationZ;
          deltaDeg = Math.round((initRot + deltaDeg) / 15) * 15 - initRot;
        } else {
          deltaDeg = Math.round(deltaDeg / 15) * 15;
        }
      } else {
        deltaDeg = Math.round(deltaDeg);
      }

      if (!rotated && Math.abs(deltaDeg) < 0.5) return;
      if (deltaDeg === lastDeltaDeg) return;
      lastDeltaDeg = deltaDeg;
      if (!rotated) {
        rotated = true;
        useStudioStore.getState().pushHistorySnapshot(beforeRotateProject);
      }
      const updates = computeMultiRotateTransforms(
        snapshots,
        pivotCanvas,
        deltaDeg
      );
      applyBatchNodeRectTransforms(updates, { skipHistory: true });
    };

    const onMove = (ev: PointerEvent) => {
      pendingClientX = ev.clientX;
      pendingClientY = ev.clientY;
      pendingShift = ev.shiftKey;
      if (rafId === null) {
        rafId = window.requestAnimationFrame(flush);
      }
    };

    const cleanupRotate = (shouldFlush: boolean) => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
        if (shouldFlush) flush();
      }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (activeGestureCleanupRef.current === abortRotate) {
        activeGestureCleanupRef.current = null;
      }
    };
    const onUp = () => cleanupRotate(true);
    const abortRotate = () => cleanupRotate(false);
    activeGestureCleanupRef.current?.();
    activeGestureCleanupRef.current = abortRotate;

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleDropOnCanvas = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOverCanvas(false);
    const pos = clientToCanvasYUp(e.clientX, e.clientY);

    const payloadRaw = e.dataTransfer.getData('application/x-uistudio-asset');
    if (payloadRaw) {
      try {
        const payload = JSON.parse(payloadRaw) as {
          kind: 'sprite' | 'prefab' | 'widget';
          id: string;
          atlasId?: string;
        };
        if (payload.kind === 'sprite') {
          dropSpriteAsNode(payload.id, pos, editableRootId, payload.atlasId ?? null);
        } else if (payload.kind === 'prefab') {
          instantiatePrefab(payload.id, pos, editableRootId);
        } else if (payload.kind === 'widget') {
          addWidgetNode(
            payload.id as Exclude<typeof activeTool, 'select' | 'hand' | 'comment'>,
            editableRootId,
            pos
          );
        }
      } catch {
        // ignore invalid drag data
      }
    }
  };

  const zoomToTargetAtCenter = useCallback(
    (nextZoom: number) => {
      const el = stageRef.current;
      const store = useStudioStore.getState();
      if (!el) {
        store.setZoom(nextZoom);
        return;
      }
      const rect = el.getBoundingClientRect();
      const next = computeAnchoredZoom({
        currentZoom: store.zoom,
        currentPan: store.pan,
        nextZoom,
        anchorClientX: rect.left + rect.width / 2,
        anchorClientY: rect.top + rect.height / 2,
        stageRect: rect,
      });
      store.setViewport(next.zoom, next.pan);
    },
    []
  );

  const zoomIn = useCallback(() => {
    const cur = useStudioStore.getState().zoom;
    zoomToTargetAtCenter(computeStepZoom(cur, 'in'));
  }, [zoomToTargetAtCenter]);

  const zoomOut = useCallback(() => {
    const cur = useStudioStore.getState().zoom;
    zoomToTargetAtCenter(computeStepZoom(cur, 'out'));
  }, [zoomToTargetAtCenter]);

  const zoomTo100 = useCallback(() => {
    zoomToTargetAtCenter(1);
  }, [zoomToTargetAtCenter]);

  const fitToViewport = useCallback(() => {
    const el = stageRef.current;
    if (!el) return;
    const next = computeFitViewport({
      stageWidth: el.clientWidth,
      stageHeight: el.clientHeight,
      canvasWidth: metrics.canvasWidth,
      canvasHeight: metrics.canvasHeight,
    });
    setViewport(next.zoom, next.pan);
  }, [metrics.canvasWidth, metrics.canvasHeight, setViewport]);

  const zoomToSelection = useCallback(() => {
    const el = stageRef.current;
    if (!el) return;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let count = 0;

    for (const nid of selectedNodeIds) {
      const r = layout[nid];
      if (!r) continue;
      const b = r.canvasBounds;
      const cssLeft = b.minX;
      const cssRight = b.maxX;
      const cssTop = metrics.canvasHeight - b.maxY;
      const cssBottom = metrics.canvasHeight - b.minY;
      if (cssLeft < minX) minX = cssLeft;
      if (cssRight > maxX) maxX = cssRight;
      if (cssTop < minY) minY = cssTop;
      if (cssBottom > maxY) maxY = cssBottom;
      count++;
    }

    if (count === 0) {
      fitToViewport();
      return;
    }

    const next = computeZoomToSelection({
      stageWidth: el.clientWidth,
      stageHeight: el.clientHeight,
      canvasWidth: metrics.canvasWidth,
      canvasHeight: metrics.canvasHeight,
      selectionBoundsCss: {
        minX,
        minY,
        width: Math.max(1, maxX - minX),
        height: Math.max(1, maxY - minY),
      },
    });
    setViewport(next.zoom, next.pan);
  }, [
    selectedNodeIds,
    layout,
    metrics.canvasWidth,
    metrics.canvasHeight,
    fitToViewport,
    setViewport,
  ]);

  // Expose Figma-style viewport bridge for App.tsx shortcuts & Electron View menu
  const viewportBridgeRef = useRef({
    zoomIn,
    zoomOut,
    zoomTo100,
    fitToViewport,
    zoomToSelection,
  });
  viewportBridgeRef.current = {
    zoomIn,
    zoomOut,
    zoomTo100,
    fitToViewport,
    zoomToSelection,
  };

  React.useEffect(() => {
    const bridge = {
      zoomIn: () => viewportBridgeRef.current.zoomIn(),
      zoomOut: () => viewportBridgeRef.current.zoomOut(),
      zoomTo100: () => viewportBridgeRef.current.zoomTo100(),
      fitToViewport: () => viewportBridgeRef.current.fitToViewport(),
      zoomToSelection: () => viewportBridgeRef.current.zoomToSelection(),
    };
    window.__uistudioViewport = bridge;
    return () => {
      if (window.__uistudioViewport === bridge) {
        delete window.__uistudioViewport;
      }
    };
  }, []);

  const primarySelectedId = selectedNodeIds[0] ?? null;
  const primarySelectedRect = primarySelectedId
    ? layout[primarySelectedId]
    : null;
  const primarySelectedNode =
    primarySelectedId && expanded ? expanded.nodes[primarySelectedId] : null;
  const isFullScreenLocked =
    !editingPrefab &&
    activeScreen?.kind === 'screen' &&
    !activeScreen?.unityPrefabLink;
  const isLockedScreenRoot =
    isFullScreenLocked && primarySelectedId === editableRootId;

  const validSelectedIds = useMemo(
    () =>
      expanded
        ? selectedNodeIds.filter((id) => Boolean(expanded.nodes[id] && layout[id]))
        : [],
    [expanded, selectedNodeIds, layout]
  );
  const isMultiSelection = validSelectedIds.length > 1;
  const movableTransformTargetIds = useMemo(
    () =>
      expanded
        ? resolveTransformTargets(
            validSelectedIds,
            expanded.nodes,
            layout,
            editableRootId,
            isFullScreenLocked
          )
        : [],
    [expanded, validSelectedIds, layout, editableRootId, isFullScreenLocked]
  );
  const selectionGroupBounds = useMemo(
    () => computeGroupCanvasBounds(validSelectedIds, layout),
    [validSelectedIds, layout]
  );
  const transformGroupBounds = useMemo(
    () =>
      movableTransformTargetIds.length > 0
        ? computeGroupCanvasBounds(movableTransformTargetIds, layout)
        : selectionGroupBounds,
    [movableTransformTargetIds, layout, selectionGroupBounds]
  );

  const screenAltOrder =
    activeScreen?.alternativeOrder ??
    Object.keys(activeScreen?.alternatives ?? {});
  const screenAlternatives = screenAltOrder
    .map((id) => activeScreen?.alternatives?.[id])
    .filter((a): a is NonNullable<typeof a> => Boolean(a));
  const activeAlt = activeScreenView?.alternative ?? null;

  const allViewComments = useMemo(
    () =>
      editingPrefab
        ? []
        : getCommentsForScreenView(activeScreen, activeAlternativeId),
    [editingPrefab, activeScreen, activeAlternativeId]
  );

  const visibleViewComments = useMemo(
    () =>
      allViewComments.filter(
        (c) =>
          !c.resolved || showResolvedComments || c.id === activeCommentId
      ),
    [allViewComments, showResolvedComments, activeCommentId]
  );

  const activeComment = useMemo(
    () =>
      activeCommentId
        ? allViewComments.find((c) => c.id === activeCommentId) ?? null
        : null,
    [activeCommentId, allViewComments]
  );

  const defaultOpenCommentsCount = countOpenComments(activeScreen, null);

  // Re-sync frameLayoutMetaRef whenever canvas size, zoom header pill height, or active screen changes
  React.useLayoutEffect(() => {
    syncStageBounds();
  }, [
    syncStageBounds,
    metrics.canvasWidth,
    metrics.canvasHeight,
    zoom,
    editingPrefabId,
    activeScreenId,
  ]);

  const handleMoveCommentPin = useCallback(
    (
      commentId: string,
      canvasCssX: number,
      canvasCssY: number,
      targetNodeId: string | null,
      targetNodeName?: string
    ) => {
      if (!activeScreen) return;
      const placement = computePinPlacement({
        canvasCssX,
        canvasCssY,
        nodeId: targetNodeId,
        layout,
        canvasWidth: metrics.canvasWidth,
        canvasHeight: metrics.canvasHeight,
      });
      updateScreenComment(activeScreen.id, commentId, {
        nodeId: targetNodeId,
        nodeNameSnapshot: targetNodeId ? targetNodeName : undefined,
        position: placement.position,
        fallbackCanvasPosition: placement.fallbackCanvasPosition,
      });
    },
    [
      activeScreen,
      layout,
      metrics.canvasWidth,
      metrics.canvasHeight,
      updateScreenComment,
    ]
  );

  const handleDetachCommentToScreen = useCallback(
    (comment: ScreenComment) => {
      if (!activeScreen) return;
      const pt = resolveCommentCanvasPoint(
        comment,
        layout,
        metrics.canvasWidth,
        metrics.canvasHeight
      );
      const placement = computePinPlacement({
        canvasCssX: pt.x,
        canvasCssY: pt.y,
        nodeId: null,
        layout,
        canvasWidth: metrics.canvasWidth,
        canvasHeight: metrics.canvasHeight,
      });
      updateScreenComment(activeScreen.id, comment.id, {
        nodeId: null,
        nodeNameSnapshot: undefined,
        position: placement.position,
        fallbackCanvasPosition: placement.fallbackCanvasPosition,
      });
    },
    [
      activeScreen,
      layout,
      metrics.canvasWidth,
      metrics.canvasHeight,
      updateScreenComment,
    ]
  );

  const handleSubmitDraftComment = (params: {
    body: string;
    category: CommentCategory;
    author: string;
  }) => {
    if (!activeScreen || !draftPin) return;
    const placement = computePinPlacement({
      canvasCssX: draftPin.canvasCssX,
      canvasCssY: draftPin.canvasCssY,
      nodeId: draftPin.nodeId,
      layout,
      canvasWidth: metrics.canvasWidth,
      canvasHeight: metrics.canvasHeight,
    });
    addScreenComment({
      screenId: activeScreen.id,
      alternativeId: activeAlternativeId,
      nodeId: draftPin.nodeId,
      nodeNameSnapshot: draftPin.nodeName,
      position: placement.position,
      fallbackCanvasPosition: placement.fallbackCanvasPosition,
      category: params.category,
      body: params.body,
      author: params.author,
    });
    setDraftPin(null);
  };

  // Pure mathematical popover anchor in stage space (zero getBoundingClientRect() reflow & zero double-render!)
  const popoverAnchorStagePos = useMemo(() => {
    void stageBoundsTick;
    if (editingPrefab || !activeScreen || !showComments || (!draftPin && !activeComment)) {
      return null;
    }
    const stageRect = stageRectRef.current;
    const meta = frameLayoutMetaRef.current;
    const wrapperW = meta.wrapperW > 0 ? meta.wrapperW : metrics.canvasWidth;
    const wrapperH = meta.wrapperH > 0 ? meta.wrapperH : metrics.canvasHeight + 32;
    const frameLeftInStage =
      stageRect.width * 0.5 + pan.x + (meta.frameOffsetLeft - wrapperW * 0.5) * zoom;
    const frameTopInStage =
      stageRect.height * 0.5 + pan.y + (meta.frameOffsetTop - wrapperH * 0.5) * zoom;

    const cssPt = draftPin
      ? { x: draftPin.canvasCssX, y: draftPin.canvasCssY }
      : resolveCommentCanvasPoint(
          activeComment!,
          layout,
          metrics.canvasWidth,
          metrics.canvasHeight
        );
    return {
      x: Math.round((frameLeftInStage + cssPt.x * zoom) * 10) / 10,
      y: Math.round((frameTopInStage + cssPt.y * zoom) * 10) / 10,
      stageWidth: Math.round(stageRect.width),
      stageHeight: Math.round(stageRect.height),
    };
  }, [
    stageBoundsTick,
    editingPrefab,
    activeScreen,
    showComments,
    draftPin,
    activeComment,
    layout,
    metrics.canvasWidth,
    metrics.canvasHeight,
    zoom,
    pan.x,
    pan.y,
  ]);

  const handleSelectCommentPin = useCallback(
    (cid: string) => {
      setDraftPin(null);
      const curActive = useStudioStore.getState().activeCommentId;
      setActiveCommentId(cid === curActive ? null : cid);
    },
    [setActiveCommentId]
  );

  const handleCommentPinContextMenu = useCallback(
    (e: React.MouseEvent, comment: (typeof visibleViewComments)[number]) => {
      if (!activeScreen || !expanded) return;
      openContextMenuFromEvent(
        e,
        buildCommentContextMenuEntries({
          screenId: activeScreen.id,
          comment,
          hasAttachedNodeOnCanvas: Boolean(
            comment.nodeId && expanded.nodes[comment.nodeId]
          ),
          onOpenThread: () => {
            setDraftPin(null);
            setActiveCommentId(comment.id);
          },
          onSelectAttachedNode: (nid) => selectNodes([nid]),
          onDetachFromElement: comment.nodeId
            ? () => handleDetachCommentToScreen(comment)
            : undefined,
        }),
        { testId: `ctx-comment-pin-${comment.id}` }
      );
    },
    [
      activeScreen,
      expanded,
      setActiveCommentId,
      selectNodes,
      handleDetachCommentToScreen,
    ]
  );

  // Single event delegation on canvasFrameRef (eliminates ~24,000 per-node closures/render!)
  const handleDelegatedFramePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const targetEl = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-node-id]');
      const nid = targetEl?.dataset.nodeId;
      if (nid) stableNodePointerDown(e, nid);
    },
    [stableNodePointerDown]
  );

  const handleDelegatedFrameDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const targetEl = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-node-id]');
      const nid = targetEl?.dataset.nodeId;
      if (nid) stableNodeDoubleClick(e, nid);
    },
    [stableNodeDoubleClick]
  );

  const handleDelegatedFrameContextMenu = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const targetEl = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-node-id]');
      const nid = targetEl?.dataset.nodeId;
      if (nid) stableNodeContextMenu(e, nid);
    },
    [stableNodeContextMenu]
  );

  return (
    <div className="relative flex-1 min-w-0 flex flex-col overflow-hidden bg-[#121316]">
      {/* Alternatives & States Strip (for every Screen and Popup) */}
      {!editingPrefab && activeScreen && (
        <div className="relative flex items-center justify-between gap-2 px-3 py-1.5 bg-[#191a20] border-b border-zinc-800 text-xs shrink-0">
          <div className="flex items-center gap-1.5 overflow-x-auto min-w-0">
            <span className="text-[10px] font-semibold uppercase tracking-wide text-zinc-500 shrink-0 mr-1">
              {t('viewport.variants')}
            </span>

            {/* Default Pill */}
            <button
              onClick={() => selectScreenAlternative(null)}
              onContextMenu={(e) => {
                openContextMenuFromEvent(
                  e,
                  [
                    {
                      type: 'item',
                      id: 'var-default-new-alt',
                      label: t('contextMenu.newAltFromDefault'),
                      icon: <Plus className="w-3.5 h-3.5" />,
                      onSelect: () => {
                        setNewAltName('');
                        setNewAltSource('current');
                        setNewAltOpen(true);
                      },
                    },
                    {
                      type: 'item',
                      id: 'var-default-flow',
                      label: t('contextMenu.openInFlow'),
                      icon: <GitBranch className="w-3.5 h-3.5" />,
                      onSelect: () => useStudioStore.getState().setMode('flow'),
                    },
                  ],
                  { testId: 'ctx-variant-default' }
                );
              }}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium transition cursor-pointer shrink-0 ${
                !activeAlt
                  ? 'bg-blue-600/30 text-blue-100 border border-blue-500/50'
                  : 'bg-zinc-900 text-zinc-400 hover:text-zinc-200 border border-zinc-800'
              }`}
            >
              <span>{t('common.default')}</span>
              {defaultOpenCommentsCount > 0 && (
                <span className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded bg-blue-500/25 text-blue-200 text-[9px] font-semibold">
                  <MessageSquare className="w-2.5 h-2.5" />
                  {defaultOpenCommentsCount}
                </span>
              )}
            </button>

            {/* Alternative / State Pills */}
            {screenAlternatives.map((alt) => {
              const isSelected = activeAlt?.id === alt.id;
              const isState = alt.kind === 'state';
              const isVisual = alt.kind === 'visual';
              const isStandalone = alt.kind === 'standalone';
              const altCommentsCount = countOpenComments(activeScreen, alt.id);
              const deltaCount =
                !isStandalone
                  ? (alt.overrides?.length ?? 0) +
                    Object.values(alt.addedComponents ?? {}).reduce((s, a) => s + a.length, 0) +
                    Object.values(alt.removedComponents ?? {}).reduce((s, a) => s + a.length, 0) +
                    Object.keys(alt.extraNodes ?? {}).length
                  : 0;
              return (
                <button
                  key={alt.id}
                  onClick={() => {
                    setReskinOpen(false);
                    selectScreenAlternative(alt.id);
                  }}
                  onContextMenu={(e) => {
                    openContextMenuFromEvent(
                      e,
                      [
                        { type: 'label', text: alt.name },
                        ...(!isSelected
                          ? [
                              {
                                type: 'item' as const,
                                id: 'var-select',
                                label: t('contextMenu.selectVariant'),
                                icon: <Eye className="w-3.5 h-3.5" />,
                                onSelect: () => selectScreenAlternative(alt.id),
                              },
                            ]
                          : []),
                        {
                          type: 'item',
                          id: 'var-rename',
                          label: t('contextMenu.rename'),
                          icon: <Pencil className="w-3.5 h-3.5" />,
                          onSelect: () => {
                            void (async () => {
                              const next = await openPromptDialog({
                                title: t('dialog.renameAlternativeTitle'),
                                message: t('viewport.renamePrompt'),
                                defaultValue: alt.name,
                                confirmLabel: t('common.rename'),
                              });
                              if (next)
                                renameScreenAlternative(activeScreen.id, alt.id, next);
                            })();
                          },
                        },
                        {
                          type: 'item',
                          id: 'var-duplicate',
                          label: t('contextMenu.duplicate'),
                          icon: <Copy className="w-3.5 h-3.5" />,
                          onSelect: () =>
                            duplicateScreenAlternative(activeScreen.id, alt.id),
                        },
                        {
                          type: 'submenu',
                          id: 'var-convert-kind',
                          label: t('contextMenu.convertKind'),
                          icon: <GitBranch className="w-3.5 h-3.5" />,
                          items: [
                            ...(!isState
                              ? [
                                  {
                                    type: 'item' as const,
                                    id: 'var-to-state',
                                    label: t('contextMenu.switchKindToState'),
                                    icon: <Activity className="w-3.5 h-3.5 text-cyan-400" />,
                                    onSelect: () =>
                                      updateScreenAlternativeKind(
                                        activeScreen.id,
                                        alt.id,
                                        'state',
                                        { force: true }
                                      ),
                                  },
                                ]
                              : []),
                            ...(!isVisual
                              ? [
                                  {
                                    type: 'item' as const,
                                    id: 'var-to-visual',
                                    label: t('contextMenu.switchKindToVisual'),
                                    icon: <Palette className="w-3.5 h-3.5 text-purple-400" />,
                                    onSelect: () =>
                                      updateScreenAlternativeKind(
                                        activeScreen.id,
                                        alt.id,
                                        'visual'
                                      ),
                                  },
                                ]
                              : []),
                            ...(!isStandalone
                              ? [
                                  {
                                    type: 'item' as const,
                                    id: 'var-to-standalone',
                                    label: t('contextMenu.switchKindToStandalone'),
                                    icon: <Layers className="w-3.5 h-3.5 text-amber-400" />,
                                    onSelect: () =>
                                      updateScreenAlternativeKind(
                                        activeScreen.id,
                                        alt.id,
                                        'standalone'
                                      ),
                                  },
                                ]
                              : []),
                          ],
                        },
                        {
                          type: 'item',
                          id: 'var-promote',
                          label: t('contextMenu.promoteToDefault'),
                          icon: <Star className="w-3.5 h-3.5" />,
                          onSelect: () =>
                            promoteAlternativeToDefault(activeScreen.id, alt.id),
                        },
                        { type: 'separator' },
                        {
                          type: 'item',
                          id: 'var-delete',
                          label: t('contextMenu.delete'),
                          icon: <Trash2 className="w-3.5 h-3.5" />,
                          danger: true,
                          onSelect: () => {
                            void (async () => {
                              const ok = await openConfirmDialog({
                                title: t('dialog.deleteAlternativeTitle'),
                                message: t('viewport.deleteAltConfirm', {
                                  name: alt.name,
                                }),
                                confirmLabel: t('common.delete'),
                                tone: 'danger',
                              });
                              if (ok) {
                                deleteScreenAlternative(activeScreen.id, alt.id);
                              }
                            })();
                          },
                        },
                      ],
                      { testId: `ctx-variant-${alt.id}` }
                    );
                  }}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium transition cursor-pointer shrink-0 ${
                    isSelected
                      ? isState
                        ? 'bg-cyan-600/30 text-cyan-100 border border-cyan-500/60'
                        : isVisual
                          ? 'bg-purple-600/30 text-purple-100 border border-purple-500/60'
                          : 'bg-amber-600/30 text-amber-100 border border-amber-500/60'
                      : 'bg-zinc-900 text-zinc-400 hover:text-zinc-200 border border-zinc-800'
                  }`}
                >
                  {isState ? (
                    <Activity className="w-3 h-3 text-cyan-400" />
                  ) : isVisual ? (
                    <Palette className="w-3 h-3 text-purple-400" />
                  ) : (
                    <Layers className="w-3 h-3 text-amber-400" />
                  )}
                  <span>{alt.name}</span>
                  {!isStandalone && deltaCount > 0 && (
                    <span
                      className={`px-1 py-0.2 rounded text-[9px] font-semibold ${
                        isState
                          ? 'bg-cyan-500/20 text-cyan-200'
                          : 'bg-purple-500/20 text-purple-200'
                      }`}
                    >
                      {deltaCount}Δ
                    </span>
                  )}
                  {altCommentsCount > 0 && (
                    <span className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded bg-zinc-800/90 text-zinc-200 text-[9px] font-semibold">
                      <MessageSquare className="w-2.5 h-2.5" />
                      {altCommentsCount}
                    </span>
                  )}
                </button>
              );
            })}

            {/* + New Alternative Button */}
            <button
              onClick={() => {
                setNewAltName('');
                setNewAltOpen((v) => !v);
              }}
              className="flex items-center gap-1 px-2 py-1 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] font-medium cursor-pointer shrink-0"
            >
              <Plus className="w-3 h-3 text-purple-400" />
              {t('viewport.alternativeStateBtn')}
            </button>
          </div>

          {/* Active Alternative quick actions */}
          {activeAlt && (
            <div className="flex items-center gap-1 shrink-0">
              {activeAlt.kind === 'visual' && (
                <button
                  onClick={() => setReskinOpen((v) => !v)}
                  className="flex items-center gap-1 px-2 py-0.5 rounded bg-purple-600/25 hover:bg-purple-600/40 text-purple-200 border border-purple-500/40 text-[10px] font-medium cursor-pointer"
                >
                  <Palette className="w-3 h-3" /> {t('viewport.batchReskin')}
                </button>
              )}
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-medium ${
                  activeAlt.kind === 'state'
                    ? 'bg-cyan-500/15 text-cyan-300'
                    : activeAlt.kind === 'visual'
                      ? 'bg-purple-500/15 text-purple-300'
                      : 'bg-amber-500/15 text-amber-300'
                }`}
              >
                {activeAlt.kind === 'state'
                  ? t('common.state')
                  : activeAlt.kind === 'visual'
                    ? t('common.visual')
                    : t('common.standalone')}
              </span>
              <button
                onClick={() => {
                  void (async () => {
                    const next = await openPromptDialog({
                      title: t('dialog.renameAlternativeTitle'),
                      message: t('viewport.renamePrompt'),
                      defaultValue: activeAlt.name,
                      confirmLabel: t('common.rename'),
                    });
                    if (next)
                      renameScreenAlternative(activeScreen.id, activeAlt.id, next);
                  })();
                }}
                title={t('viewport.renameTooltip')}
                className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100 cursor-pointer"
              >
                <Pencil className="w-3 h-3" />
              </button>
              <button
                onClick={() =>
                  duplicateScreenAlternative(activeScreen.id, activeAlt.id)
                }
                title={t('viewport.duplicateTooltip')}
                className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100 cursor-pointer"
              >
                <Copy className="w-3 h-3" />
              </button>
              <button
                onClick={() =>
                  promoteAlternativeToDefault(activeScreen.id, activeAlt.id)
                }
                title={t('viewport.promoteTooltip')}
                className="flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 text-[10px] font-medium cursor-pointer"
              >
                <Star className="w-3 h-3" /> {t('viewport.setDefault')}
              </button>
              <button
                onClick={() => {
                  void (async () => {
                    const ok = await openConfirmDialog({
                      title: t('dialog.deleteAlternativeTitle'),
                      message: t('viewport.deleteAltConfirm', {
                        name: activeAlt.name,
                      }),
                      confirmLabel: t('common.delete'),
                      tone: 'danger',
                    });
                    if (ok) {
                      deleteScreenAlternative(activeScreen.id, activeAlt.id);
                    }
                  })();
                }}
                title={t('sidebar.deleteAlternativeTooltip')}
                className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-red-400 cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          )}

          {/* Batch Reskin Popover (Visual Option) */}
          {reskinOpen &&
            activeAlt?.kind === 'visual' &&
            activeScreenView && (
              <BatchReskinPopover
                nodes={activeScreenView.nodes}
                fonts={fonts}
                sprites={sprites}
                onClose={() => setReskinOpen(false)}
              />
            )}

          {/* Create Alternative Popover (3 Modes) */}
          {newAltOpen && (
            <div className="absolute left-3 top-10 w-[360px] bg-[#22242c] border border-zinc-700 rounded-xl shadow-2xl p-3 z-50 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-zinc-100">
                  {t('viewport.newAltTitle')}
                </span>
                <button
                  onClick={() => setNewAltOpen(false)}
                  className="text-zinc-400 hover:text-white cursor-pointer"
                >
                  ✕
                </button>
              </div>
              <input
                type="text"
                autoFocus
                value={newAltName}
                onChange={(e) => setNewAltName(e.target.value)}
                placeholder={t('viewport.newAltPlaceholder')}
                className="w-full bg-zinc-900 border border-zinc-700 rounded px-2.5 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-blue-500"
              />
              <div className="space-y-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setNewAltKind('state');
                    setNewAltSource('default');
                  }}
                  className={`w-full text-left p-2 rounded-lg border cursor-pointer transition ${
                    newAltKind === 'state'
                      ? 'bg-cyan-600/20 border-cyan-500 text-cyan-100'
                      : 'bg-zinc-900/90 border-zinc-700/80 text-zinc-300 hover:border-zinc-600'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold">
                    <Activity className="w-3.5 h-3.5 text-cyan-400" />
                    {t('viewport.uiState')}
                  </div>
                  <div className="text-[10px] text-zinc-400 mt-0.5 leading-snug">
                    {t('viewport.uiStateDesc')}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setNewAltKind('visual');
                    setNewAltSource('default');
                  }}
                  className={`w-full text-left p-2 rounded-lg border cursor-pointer transition ${
                    newAltKind === 'visual'
                      ? 'bg-purple-600/20 border-purple-500 text-purple-100'
                      : 'bg-zinc-900/90 border-zinc-700/80 text-zinc-300 hover:border-zinc-600'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold">
                    <Palette className="w-3.5 h-3.5 text-purple-400" />
                    {t('viewport.visualOption')}
                  </div>
                  <div className="text-[10px] text-zinc-400 mt-0.5 leading-snug">
                    {t('viewport.visualOptionDesc')}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setNewAltKind('standalone');
                    setNewAltSource('current');
                  }}
                  className={`w-full text-left p-2 rounded-lg border cursor-pointer transition ${
                    newAltKind === 'standalone'
                      ? 'bg-amber-600/20 border-amber-500 text-amber-100'
                      : 'bg-zinc-900/90 border-zinc-700/80 text-zinc-300 hover:border-zinc-600'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold">
                    <Layers className="w-3.5 h-3.5 text-amber-400" />
                    {t('viewport.standaloneVariant')}
                  </div>
                  <div className="text-[10px] text-zinc-400 mt-0.5 leading-snug">
                    {t('viewport.standaloneVariantDesc')}
                  </div>
                </button>
              </div>

              {newAltKind === 'standalone' ? (
                <div className="flex items-center gap-3 text-[11px] text-zinc-300 pt-0.5">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      checked={newAltSource !== 'blank'}
                      onChange={() => setNewAltSource('current')}
                      className="accent-amber-500"
                    />
                    {t('viewport.cloneCurrentView')}
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      checked={newAltSource === 'blank'}
                      onChange={() => setNewAltSource('blank')}
                      className="accent-amber-500"
                    />
                    {t('viewport.startBlank')}
                  </label>
                </div>
              ) : (
                activeAlt &&
                (activeAlt.kind === newAltKind ||
                  (newAltKind === 'visual' && activeAlt.kind === 'state')) && (
                  <label className="flex items-center gap-1.5 text-[11px] text-zinc-300 cursor-pointer pt-0.5">
                    <input
                      type="checkbox"
                      checked={newAltSource === 'current'}
                      onChange={(e) =>
                        setNewAltSource(e.target.checked ? 'current' : 'default')
                      }
                      className="accent-blue-500"
                    />
                    {t('viewport.inheritCurrentOverrides')}
                  </label>
                )
              )}

              <div className="flex justify-end gap-1.5 pt-1">
                <button
                  onClick={() => setNewAltOpen(false)}
                  className="px-2.5 py-1 rounded bg-zinc-800 text-zinc-300 cursor-pointer"
                >
                  {t('common.cancel')}
                </button>
                <button
                  onClick={() => {
                    const finalName =
                      newAltName.trim() ||
                      (newAltKind === 'state'
                        ? t('viewport.defaultStateName', {
                            index: screenAlternatives.length + 1,
                          })
                        : newAltKind === 'visual'
                          ? t('viewport.defaultVisualName', {
                              letter: String.fromCharCode(
                                66 + screenAlternatives.length
                              ),
                            })
                          : t('viewport.defaultStandaloneName', {
                              index: screenAlternatives.length + 1,
                            }));
                    addScreenAlternative(
                      activeScreen.id,
                      finalName,
                      newAltKind,
                      newAltSource
                    );
                    setNewAltOpen(false);
                  }}
                  className="px-3 py-1 rounded bg-blue-600 hover:bg-blue-500 text-white font-semibold cursor-pointer"
                >
                  {t('common.create')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Context Banner: Linked UI State / Visual Reskin Delta Bar */}
      {!editingPrefab &&
        activeScreen &&
        activeAlt &&
        (activeAlt.kind === 'state' || activeAlt.kind === 'visual') && (() => {
          const ovCount =
            (activeAlt.overrides?.length ?? 0) +
            Object.values(activeAlt.addedComponents ?? {}).reduce((s, a) => s + a.length, 0) +
            Object.values(activeAlt.removedComponents ?? {}).reduce((s, a) => s + a.length, 0);
          const extraCount = Object.keys(activeAlt.extraNodes ?? {}).length;
          const isState = activeAlt.kind === 'state';
          return (
            <div
              data-testid={`linked-alt-banner-${activeAlt.kind}`}
              className={`h-8 border-b px-3 flex items-center justify-between gap-2 text-[11px] shrink-0 ${
                isState
                  ? 'bg-cyan-950/35 border-cyan-500/30 text-cyan-200'
                  : 'bg-purple-950/35 border-purple-500/30 text-purple-200'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0 truncate">
                {isState ? (
                  <Activity className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                ) : (
                  <Palette className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                )}
                <span className="font-medium truncate">
                  {isState
                    ? t('viewport.linkedStateBanner', { name: activeAlt.name })
                    : t('viewport.linkedVisualBanner', { name: activeAlt.name })}
                </span>
                <span className="px-1.5 py-0.2 rounded bg-black/30 text-[10px] font-semibold">
                  {t('viewport.overridesCount', { count: ovCount })}
                </span>
                {!isState && extraCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded bg-purple-500/25 text-[10px] font-semibold">
                    {t('viewport.extraNodesCount', { count: extraCount })}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {(ovCount > 0 || extraCount > 0) && (
                  <>
                    <button
                      onClick={() => {
                        void (async () => {
                          const ok = await openConfirmDialog({
                            title: t('viewport.revertAll'),
                            message: t('viewport.revertAllConfirm', {
                              name: activeAlt.name,
                            }),
                            confirmLabel: t('viewport.revertAll'),
                            tone: 'danger',
                          });
                          if (ok) {
                            useStudioStore
                              .getState()
                              .revertAllAlternativeOverrides(
                                activeScreen.id,
                                activeAlt.id
                              );
                          }
                        })();
                      }}
                      className="flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-900/80 hover:bg-zinc-800 text-zinc-200 text-[10px] cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" /> {t('viewport.revertAll')}
                    </button>
                    <button
                      onClick={() => {
                        void (async () => {
                          const ok = await openConfirmDialog({
                            title: t('viewport.applyToDefault'),
                            message: t('viewport.applyToDefaultConfirm', {
                              name: activeAlt.name,
                            }),
                            confirmLabel: t('common.apply'),
                          });
                          if (ok) {
                            useStudioStore
                              .getState()
                              .applyAlternativeOverridesToDefault(
                                activeScreen.id,
                                activeAlt.id
                              );
                          }
                        })();
                      }}
                      className="px-2 py-0.5 rounded bg-zinc-900/80 hover:bg-zinc-800 text-zinc-200 text-[10px] cursor-pointer"
                    >
                      {t('viewport.applyToDefault')}
                    </button>
                  </>
                )}
                <button
                  onClick={() => {
                    void (async () => {
                      const ok = await openConfirmDialog({
                        title: t('viewport.detachToStandalone'),
                        message: t('viewport.detachConfirm', {
                          name: activeAlt.name,
                        }),
                        confirmLabel: t('viewport.detachToStandalone'),
                      });
                      if (ok) {
                        updateScreenAlternativeKind(
                          activeScreen.id,
                          activeAlt.id,
                          'standalone'
                        );
                      }
                    })();
                  }}
                  className="flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-900/80 hover:bg-zinc-800 text-amber-300 text-[10px] cursor-pointer"
                >
                  <Unlink className="w-3 h-3" /> {t('viewport.detachToStandalone')}
                </button>
              </div>
            </div>
          );
        })()}

      {/* Context Banner: Unity Linked Prefab Alert */}
      {!editingPrefab && activeScreen?.unityPrefabLink && (
        <div
          data-testid={`unity-link-banner-${activeScreen.unityPrefabLink.mode}`}
          onContextMenu={(e) => {
            const link = activeScreen.unityPrefabLink!;
            const st = useStudioStore.getState();
            openContextMenuFromEvent(
              e,
              [
                {
                  type: 'item',
                  id: 'ul-switch-mode',
                  label:
                    link.mode === 'direct'
                      ? t('inspector.switchToVariant')
                      : t('inspector.switchToDirect'),
                  icon:
                    link.mode === 'direct' ? (
                      <GitBranch className="w-3.5 h-3.5" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5" />
                    ),
                  danger: link.mode !== 'direct',
                  onSelect: () => {
                    if (link.mode === 'direct') {
                      st.setScreenUnityPrefabLinkMode(activeScreen.id, 'variant');
                    } else {
                      void (async () => {
                        const ok = await openConfirmDialog({
                          title: t('dialog.switchToDirectTitle'),
                          message: t('inspector.switchToDirectConfirm', {
                            screenName: activeScreen.name,
                            asset: link.unityAssetPath ?? link.sourcePrefabName,
                            guid: link.unityPrefabGuid,
                          }),
                          confirmLabel: t('inspector.switchToDirect'),
                          tone: 'danger',
                        });
                        if (ok) {
                          useStudioStore
                            .getState()
                            .setScreenUnityPrefabLinkMode(activeScreen.id, 'direct');
                        }
                      })();
                    }
                  },
                },
                {
                  type: 'item',
                  id: 'ul-revert',
                  label: t('inspector.revertAllChanges'),
                  icon: <RotateCcw className="w-3.5 h-3.5" />,
                  onSelect: () => {
                    void (async () => {
                      const ok = await openConfirmDialog({
                        title: t('dialog.revertUnityPrefabTitle'),
                        message: t('inspector.revertUnityPrefabConfirm', {
                          screenName: activeScreen.name,
                          asset: link.unityAssetPath ?? link.sourcePrefabName,
                        }),
                        confirmLabel: t('inspector.revertAllChanges'),
                        tone: 'warning',
                      });
                      if (ok) {
                        await useStudioStore
                          .getState()
                          .revertScreenFromUnityPrefab(
                            activeScreen.id,
                            activeAlternativeId
                          );
                      }
                    })();
                  },
                },
                { type: 'separator' },
                ...(link.unityAssetPath
                  ? [
                      {
                        type: 'item' as const,
                        id: 'ul-copy-path',
                        label: t('contextMenu.copyAssetPath'),
                        icon: <Copy className="w-3.5 h-3.5" />,
                        onSelect: () => {
                          void copyTextToClipboard(link.unityAssetPath!).then((ok) => {
                            if (ok) st.showToast(t('contextMenu.toastCopied'));
                          });
                        },
                      },
                    ]
                  : []),
                {
                  type: 'item',
                  id: 'ul-copy-guid',
                  label: t('contextMenu.copyGuid'),
                  icon: <Copy className="w-3.5 h-3.5" />,
                  onSelect: () => {
                    void copyTextToClipboard(link.unityPrefabGuid).then((ok) => {
                      if (ok) st.showToast(t('contextMenu.toastCopied'));
                    });
                  },
                },
                { type: 'separator' },
                {
                  type: 'item',
                  id: 'ul-unlink',
                  label: t('inspector.unlink'),
                  icon: <Unlink className="w-3.5 h-3.5" />,
                  danger: true,
                  onSelect: () => {
                    void (async () => {
                      const ok = await openConfirmDialog({
                        title: t('dialog.unlinkPrefabTitle'),
                        message: t('inspector.unlinkConfirm', {
                          screenName: activeScreen.name,
                        }),
                        confirmLabel: t('inspector.unlink'),
                        tone: 'warning',
                      });
                      if (ok) {
                        useStudioStore
                          .getState()
                          .unlinkScreenFromUnityPrefab(activeScreen.id);
                      }
                    })();
                  },
                },
              ],
              { testId: 'ctx-unity-link-banner' }
            );
          }}
          className={`flex items-center justify-between gap-3 px-4 py-1.5 border-b text-xs shrink-0 ${
            activeScreen.unityPrefabLink.mode === 'direct'
              ? 'bg-red-950/60 border-red-500/45 text-red-100'
              : 'bg-cyan-950/45 border-cyan-500/35 text-cyan-100'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {activeScreen.unityPrefabLink.mode === 'direct' ? (
              <AlertTriangle className="w-3.5 h-3.5 text-red-400 shrink-0" />
            ) : (
              <GitBranch className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            )}
            <span className="truncate">
              {activeScreen.unityPrefabLink.mode === 'direct' ? (
                <>
                  <strong>{t('viewport.banner.directPrefix')}</strong>{' '}
                  <code className="px-1 py-0.5 rounded bg-black/30 text-[10px]">
                    {activeScreen.unityPrefabLink.unityAssetPath ??
                      activeScreen.unityPrefabLink.sourcePrefabName}
                  </code>{' '}
                  {t('viewport.banner.directMiddle')}{' '}
                  <strong>{t('viewport.banner.directStrong')}</strong>{' '}
                  {activeAlt
                    ? t('viewport.banner.directAltNote')
                    : t('viewport.banner.directGuidNote')}
                </>
              ) : (
                <>
                  <strong>{t('viewport.banner.variantPrefix')}</strong>{' '}
                  {t('viewport.banner.variantInheriting')}{' '}
                  <code className="px-1 py-0.5 rounded bg-black/30 text-[10px]">
                    {activeScreen.unityPrefabLink.unityAssetPath ??
                      activeScreen.unityPrefabLink.sourcePrefabName}
                  </code>{' '}
                  {t('viewport.banner.variantSuffix')}
                </>
              )}
            </span>
          </div>
          <span
            className="text-[10px] font-mono opacity-80 shrink-0"
            title={`GUID: ${activeScreen.unityPrefabLink.unityPrefabGuid}`}
          >
            GUID: {activeScreen.unityPrefabLink.unityPrefabGuid.slice(0, 10)}…
          </span>
        </div>
      )}

      {/* Context Banner: Template Isolation OR Popup Preview Bar */}
      {editingPrefab && (
        <div
          onContextMenu={(e) => {
            openContextMenuFromEvent(
              e,
              [
                {
                  type: 'item',
                  id: 'tpl-banner-exit',
                  label: t('contextMenu.exitTemplateIsolation'),
                  icon: <ArrowLeft className="w-3.5 h-3.5" />,
                  onSelect: () => exitPrefabEditing(),
                },
                {
                  type: 'item',
                  id: 'tpl-banner-fit',
                  label: t('viewport.zoomToFit'),
                  icon: <Maximize2 className="w-3.5 h-3.5" />,
                  onSelect: () => fitToViewport(),
                },
              ],
              { testId: 'ctx-template-banner' }
            );
          }}
          className="flex items-center justify-between px-4 py-2 bg-purple-950/70 border-b border-purple-500/40 text-xs"
        >
          <div className="flex items-center gap-2 text-purple-200 font-medium">
            <Box className="w-4 h-4 text-purple-400" />
            <span>
              {t('viewport.templateIsolationPrefix')}{' '}
              <strong>{editingPrefab.name}</strong>
            </span>
            <span className="text-purple-300/70">
              {t('viewport.templateIsolationNote')}
            </span>
          </div>
          <button
            onClick={exitPrefabEditing}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-purple-600 hover:bg-purple-500 text-white font-medium cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {t('viewport.backToScreen')}
          </button>
        </div>
      )}

      {!editingPrefab && activeScreen?.kind === 'popup' && (
        <div
          onContextMenu={(e) => {
            const backdropId = activePopupOptions?.previewBackdropScreenId ?? null;
            openContextMenuFromEvent(
              e,
              [
                ...(backdropId
                  ? [
                      {
                        type: 'item' as const,
                        id: 'pop-banner-goto-backdrop',
                        label: t('contextMenu.goToBackdropScreen'),
                        icon: <Smartphone className="w-3.5 h-3.5" />,
                        onSelect: () =>
                          useStudioStore.getState().selectScreen(backdropId, null),
                      },
                      {
                        type: 'item' as const,
                        id: 'pop-banner-clear-backdrop',
                        label: t('contextMenu.clearPopupBackdrop'),
                        icon: <Unlink className="w-3.5 h-3.5" />,
                        onSelect: () =>
                          updatePopupOptions(activeScreen.id, {
                            previewBackdropScreenId: null,
                          }),
                      },
                    ]
                  : []),
                {
                  type: 'item',
                  id: 'pop-banner-fit',
                  label: t('viewport.zoomToFit'),
                  icon: <Maximize2 className="w-3.5 h-3.5" />,
                  onSelect: () => fitToViewport(),
                },
              ],
              { testId: 'ctx-popup-banner' }
            );
          }}
          className="flex items-center justify-between px-4 py-1.5 bg-amber-950/50 border-b border-amber-500/30 text-xs text-amber-200"
        >
          <div className="flex items-center gap-2">
            <Layers className="w-3.5 h-3.5 text-amber-400" />
            <span>
              {t('viewport.editingPopupPrefix')}{' '}
              <strong>{t('common.popup')}</strong>{' '}
              {t('viewport.editingPopupSuffix')}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Eye className="w-3.5 h-3.5 text-amber-300" />
            <span className="text-amber-200/80">
              {t('viewport.previewOverScreen')}
            </span>
            <ScreenPickerField
              testId="popup-backdrop-screen-picker"
              compact
              preferredSide="bottom"
              kindFilter="screen"
              value={activePopupOptions?.previewBackdropScreenId ?? null}
              placeholder={t('viewport.checkerboardNone')}
              noneLabel={t('viewport.checkerboardNone')}
              onChange={(sid) =>
                updatePopupOptions(activeScreen.id, {
                  previewBackdropScreenId: sid,
                })
              }
            />
          </div>
        </div>
      )}

      {/* Infinite Pan/Zoom Stage */}
      <div
        ref={stageRef}
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onContextMenu={handleStageContextMenu}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOverCanvas(true);
        }}
        onDragLeave={() => setDragOverCanvas(false)}
        onDrop={handleDropOnCanvas}
        className={`relative flex-1 overflow-hidden ${showGrid ? 'studio-canvas-bg' : 'bg-[#121316]'}`}
        style={{
          touchAction: 'none',
          cursor: isPanning
            ? 'grabbing'
            : activeTool === 'hand' || spacePressed
              ? 'grab'
              : activeTool === 'comment'
                ? 'crosshair'
                : activeTool !== 'select'
                  ? 'crosshair'
                  : 'default',
        }}
      >
        <div
          ref={stageTransformRef}
          className="absolute left-1/2 top-1/2"
          style={{
            transform: `translate3d(-50%, -50%, 0) translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
            transformOrigin: 'center center',
          }}
        >
          {/* Canvas Header Metadata Pill */}
          <div
            onContextMenu={(e) => {
              const st = useStudioStore.getState();
              const dimsText = `${Math.round(metrics.canvasWidth)}×${Math.round(metrics.canvasHeight)}`;
              openContextMenuFromEvent(
                e,
                [
                  ...(!editingPrefab && activeScreen
                    ? [
                        { type: 'label' as const, text: activeScreen.name },
                        {
                          type: 'item' as const,
                          id: 'artboard-rename',
                          label:
                            activeScreen.kind === 'popup'
                              ? t('contextMenu.renamePopup')
                              : t('contextMenu.renameScreen'),
                          icon: <Pencil className="w-3.5 h-3.5" />,
                          onSelect: () => {
                            void (async () => {
                              const next = await openPromptDialog({
                                title: t('contextMenu.rename'),
                                message: t('contextMenu.rename'),
                                defaultValue: activeScreen.name,
                                confirmLabel: t('common.rename'),
                              });
                              if (next?.trim()) {
                                useStudioStore
                                  .getState()
                                  .renameScreen(activeScreen.id, next.trim());
                              }
                            })();
                          },
                        },
                        {
                          type: 'item' as const,
                          id: 'artboard-duplicate',
                          label:
                            activeScreen.kind === 'popup'
                              ? t('contextMenu.duplicatePopup')
                              : t('contextMenu.duplicateScreen'),
                          icon: <Copy className="w-3.5 h-3.5" />,
                          onSelect: () => st.duplicateScreen(activeScreen.id),
                        },
                        {
                          type: 'item' as const,
                          id: 'artboard-add-alt',
                          label: t('contextMenu.addAlternative'),
                          icon: <Plus className="w-3.5 h-3.5" />,
                          onSelect: () => {
                            setNewAltName('');
                            setNewAltOpen(true);
                          },
                        },
                        {
                          type: 'item' as const,
                          id: 'artboard-toggle-kind',
                          label:
                            activeScreen.kind === 'popup'
                              ? t('contextMenu.convertToScreen')
                              : t('contextMenu.convertToPopup'),
                          icon:
                            activeScreen.kind === 'popup' ? (
                              <Smartphone className="w-3.5 h-3.5" />
                            ) : (
                              <SquareStack className="w-3.5 h-3.5" />
                            ),
                          onSelect: () =>
                            st.setScreenKind(
                              activeScreen.id,
                              activeScreen.kind === 'popup' ? 'screen' : 'popup'
                            ),
                        },
                        { type: 'separator' as const },
                      ]
                    : []),
                  {
                    type: 'submenu',
                    id: 'artboard-device',
                    label: t('contextMenu.switchDevicePreset'),
                    icon: <Smartphone className="w-3.5 h-3.5" />,
                    items: devicePresets.map((d) => ({
                      type: 'item',
                      id: `artboard-dev-${d.id}`,
                      label: d.name,
                      badge: `${d.width}×${d.height}`,
                      checked: d.id === activeDevicePresetId,
                      onSelect: () => st.setActiveDevicePreset(d.id),
                    })),
                  },
                  {
                    type: 'item',
                    id: 'artboard-rotate',
                    label: t('topBar.rotateOrientationTooltip'),
                    icon: <RotateCw className="w-3.5 h-3.5" />,
                    onSelect: () => st.flipActiveDeviceOrientation(),
                  },
                  {
                    type: 'item',
                    id: 'artboard-copy-dims',
                    label: t('contextMenu.copyDimensions'),
                    icon: <Copy className="w-3.5 h-3.5" />,
                    badge: dimsText,
                    onSelect: () => {
                      void copyTextToClipboard(dimsText).then((ok) => {
                        if (ok) st.showToast(t('contextMenu.toastCopied'));
                      });
                    },
                  },
                  ...(!editingPrefab && activeScreen
                    ? [
                        { type: 'separator' as const },
                        {
                          type: 'item' as const,
                          id: 'artboard-flow',
                          label: t('contextMenu.openInFlow'),
                          icon: <GitBranch className="w-3.5 h-3.5" />,
                          onSelect: () => st.setMode('flow'),
                        },
                        {
                          type: 'item' as const,
                          id: 'artboard-play',
                          label: t('contextMenu.testInPlay'),
                          icon: <Play className="w-3.5 h-3.5" />,
                          onSelect: () =>
                            st.startPlayFromScreen(
                              activeScreen.id,
                              activeAlternativeId
                            ),
                        },
                      ]
                    : []),
                ],
                { testId: 'ctx-artboard-header' }
              );
            }}
            className="flex items-center justify-between mb-3 px-1 text-zinc-400 whitespace-nowrap"
            style={{ fontSize: `${Math.max(12, 13 / zoom)}px` }}
          >
            <div className="flex items-center gap-2 font-medium text-zinc-200">
              <span>
                {editingPrefab
                  ? t('inspector.templateHeader', { name: editingPrefab.name })
                  : activeScreen
                    ? activeAlt
                      ? `${activeScreen.name} · ${activeAlt.name}`
                      : activeScreen.name
                    : t('viewport.noScreen')}
              </span>
              {!editingPrefab && activeAlt && (
                <span
                  className={`px-2 py-0.5 rounded text-[0.78em] uppercase tracking-wide font-semibold ${
                    activeAlt.kind === 'state'
                      ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                      : activeAlt.kind === 'visual'
                        ? 'bg-purple-500/20 text-purple-300 border border-purple-500/40'
                        : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                  }`}
                >
                  {activeAlt.kind === 'state'
                    ? t('common.state')
                    : activeAlt.kind === 'visual'
                      ? t('viewport.visualAltBadge')
                      : t('viewport.standaloneBadge')}
                </span>
              )}
              {!editingPrefab && activeScreen && (
                <span
                  className={`px-2 py-0.5 rounded text-[0.8em] uppercase tracking-wide font-semibold ${
                    activeScreen.kind === 'screen'
                      ? 'bg-blue-500/20 text-blue-300 border border-blue-500/40'
                      : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                  }`}
                >
                  {activeScreen.kind === 'screen'
                    ? t('viewport.screenFullBadge')
                    : t('viewport.popupOverlayBadge')}
                </span>
              )}
            </div>
            <div className="text-zinc-400 font-mono text-[0.85em]">
              {t('viewport.canvasMeta', {
                width: Math.round(metrics.canvasWidth),
                height: Math.round(metrics.canvasHeight),
                scale: metrics.scaleFactor.toFixed(3),
                presetW: activePreset.width,
                presetH: activePreset.height,
              })}
            </div>
          </div>

          {/* Simulated Unity Canvas Frame + Unclipped Comment Pins Overlay */}
          <div
            className="relative"
            style={{
              width: `${metrics.canvasWidth}px`,
              height: `${metrics.canvasHeight}px`,
            }}
          >
            <div
              ref={canvasFrameRef}
              onPointerDown={handleDelegatedFramePointerDown}
              onDoubleClick={handleDelegatedFrameDoubleClick}
              onContextMenu={handleDelegatedFrameContextMenu}
              className={`relative checkerboard-bg shadow-[0_12px_32px_rgba(0,0,0,0.55)] ${
                dragOverCanvas
                  ? 'ring-4 ring-blue-500/80'
                  : activeTool === 'comment' && !editingPrefab
                    ? 'ring-2 ring-sky-400/75'
                    : 'ring-1 ring-zinc-600/70'
              }`}
              style={{
                width: `${metrics.canvasWidth}px`,
                height: `${metrics.canvasHeight}px`,
                overflow: 'hidden',
                contain: 'layout style',
              }}
            >
            {/* 1. Optional Backdrop Screen behind Popup */}
            {popupBackdrop && (
              <div className="absolute inset-0 pointer-events-none opacity-95">
                <NodeRenderer
                  nodeId={popupBackdrop.screen.rootNodeId}
                  nodes={popupBackdrop.expanded.nodes}
                  layout={popupBackdrop.layout}
                  subtreeVersions={popupBackdrop.subtreeVersions}
                  delegateEvents
                  sprites={sprites}
                  fonts={fonts}
                  tmpStyles={tmpStyles}
                  referencePixelsPerUnit={metrics.referencePixelsPerUnit}
                />
              </div>
            )}

            {/* 2. Popup Dim Backdrop */}
            {!editingPrefab &&
              activeScreen?.kind === 'popup' &&
              activePopupOptions && (
                <div
                  className="absolute inset-0 pointer-events-none"
                  style={{
                    backgroundColor: rgbaToCss(
                      activePopupOptions.backdropColor
                    ),
                  }}
                />
              )}

            {/* 3. Active Screen / Popup / Prefab Tree */}
            {editableRootId && expanded && (
              <div ref={activeTreeRef} className="contents">
                <NodeRenderer
                  nodeId={editableRootId}
                  nodes={expanded.nodes}
                  layout={layout}
                  subtreeVersions={subtreeVersions}
                  delegateEvents
                  sprites={sprites}
                  fonts={fonts}
                  tmpStyles={tmpStyles}
                  editorHiddenNodeIds={editorHiddenNodeIds}
                  referencePixelsPerUnit={metrics.referencePixelsPerUnit}
                />
              </div>
            )}

            {/* 4. Smart Alignment Snap Guides */}
            {snapGuides.map((g, i) =>
              g.orientation === 'v' ? (
                <div
                  key={`gv_${i}`}
                  className="absolute top-0 bottom-0 pointer-events-none bg-pink-500"
                  style={{
                    left: `${g.pos}px`,
                    width: `${Math.max(1, 1.5 / zoom)}px`,
                  }}
                />
              ) : (
                <div
                  key={`gh_${i}`}
                  className="absolute left-0 right-0 pointer-events-none bg-pink-500"
                  style={{
                    top: `${g.pos}px`,
                    height: `${Math.max(1, 1.5 / zoom)}px`,
                  }}
                />
              )
            )}

            {/* 4b. Smart Equal-Spacing Guides (Figma pink gap connectors + px pill) */}
            {equalSpacingGuides.length > 0 && (() => {
              const invZoom = 1 / zoom;
              const tick = 5 * invZoom;
              return (
                <div className="absolute inset-0 pointer-events-none">
                  <svg
                    className="absolute inset-0 w-full h-full overflow-visible"
                    viewBox={`0 0 ${metrics.canvasWidth} ${metrics.canvasHeight}`}
                  >
                    {equalSpacingGuides.map((g, idx) => (
                      <g key={`eq_${idx}`}>
                        <line
                          x1={g.x1}
                          y1={g.y1}
                          x2={g.x2}
                          y2={g.y2}
                          stroke="#ec4899"
                          strokeWidth={1.5 * invZoom}
                        />
                        {g.orientation === 'h' ? (
                          <>
                            <line
                              x1={g.x1}
                              y1={g.y1 - tick}
                              x2={g.x1}
                              y2={g.y1 + tick}
                              stroke="#ec4899"
                              strokeWidth={1.4 * invZoom}
                            />
                            <line
                              x1={g.x2}
                              y1={g.y2 - tick}
                              x2={g.x2}
                              y2={g.y2 + tick}
                              stroke="#ec4899"
                              strokeWidth={1.4 * invZoom}
                            />
                          </>
                        ) : (
                          <>
                            <line
                              x1={g.x1 - tick}
                              y1={g.y1}
                              x2={g.x1 + tick}
                              y2={g.y1}
                              stroke="#ec4899"
                              strokeWidth={1.4 * invZoom}
                            />
                            <line
                              x1={g.x2 - tick}
                              y1={g.y2}
                              x2={g.x2 + tick}
                              y2={g.y2}
                              stroke="#ec4899"
                              strokeWidth={1.4 * invZoom}
                            />
                          </>
                        )}
                      </g>
                    ))}
                  </svg>
                  {equalSpacingGuides.map((g, idx) => (
                    <div
                      key={`eq_lbl_${idx}`}
                      className="absolute -translate-x-1/2 -translate-y-1/2 px-1 py-0.5 rounded bg-pink-500 text-white font-mono font-semibold leading-none shadow"
                      style={{
                        left: `${(g.x1 + g.x2) / 2}px`,
                        top: `${(g.y1 + g.y2) / 2}px`,
                        fontSize: `${10 * invZoom}px`,
                      }}
                    >
                      {g.gapPx}
                    </div>
                  ))}
                </div>
              );
            })()}

            </div>

            {/* 5. Unclipped Unity Anchor Pins + Pivot + Selection Box (Single & Multi) + Visual Move, Resize & Rotate Handles */}
            {validSelectedIds.length > 0 &&
              selectionGroupBounds &&
              transformGroupBounds &&
              expanded && (() => {
                const isSingle =
                  !isMultiSelection &&
                  Boolean(primarySelectedId && primarySelectedRect && primarySelectedNode);
                const activeBounds =
                  movableTransformTargetIds.length > 0
                    ? transformGroupBounds
                    : selectionGroupBounds;
                const isPrefabInst =
                  isSingle && Boolean(expanded.instanceOwnership[primarySelectedId!]);
                const isSelectionLocked =
                  movableTransformTargetIds.length === 0 &&
                  validSelectedIds.some((id) =>
                    isNodeEffectivelyLocked(id, expanded.nodes)
                  );
                const strokeColor = isSelectionLocked
                  ? '#f59e0b'
                  : isPrefabInst
                    ? '#a855f7'
                    : '#3b82f6';
                const invZoom = 1 / zoom;
                const boxLeft = activeBounds.minX;
                const boxTop = metrics.canvasHeight - activeBounds.maxY;
                const boxW = activeBounds.width;
                const boxH = activeBounds.height;

                const handlesInteractive = activeTool === 'select' && !spacePressed;
                const canMoveAny = movableTransformTargetIds.some((id) => {
                  const d = layout[id]?.drivenBy;
                  return !(d?.posX && d?.posY);
                });
                const canResizeX = movableTransformTargetIds.some(
                  (id) => !layout[id]?.drivenBy?.width
                );
                const canResizeY = movableTransformTargetIds.some(
                  (id) => !layout[id]?.drivenBy?.height
                );
                const canRotateAny = movableTransformTargetIds.length > 0;

                const rotatePivotCanvas =
                  movableTransformTargetIds.length === 1 &&
                  layout[movableTransformTargetIds[0]]
                    ? layout[movableTransformTargetIds[0]].canvasPivot
                    : {
                        x: activeBounds.centerX,
                        y: activeBounds.centerY,
                      };

                // Adaptive Move Handle placement: centered on normal/large boxes, floating top-left on tiny boxes (<58px screen)
                const boxScreenW = boxW * zoom;
                const boxScreenH = boxH * zoom;
                const isCompactBox = boxScreenW < 58 || boxScreenH < 58;
                const borderHit = 10 * invZoom;
                const cornerInset = 9 * invZoom;
                const moveHandleSize = 24 * invZoom;

                // Anchor petals & pivot ring (single-node selection only)
                const parentRect =
                  isSingle && primarySelectedNode!.parentId
                    ? layout[primarySelectedNode!.parentId]
                    : null;
                const pMinX = parentRect ? parentRect.canvasBounds.minX : 0;
                const pMaxY = parentRect
                  ? parentRect.canvasBounds.maxY
                  : metrics.canvasHeight;
                const ancLeft = isSingle
                  ? pMinX + primarySelectedRect!.anchorLeft
                  : 0;
                const ancRight = isSingle
                  ? pMinX + primarySelectedRect!.anchorRight
                  : 0;
                const ancTop = isSingle
                  ? metrics.canvasHeight -
                    (pMaxY -
                      (primarySelectedRect!.parentHeight -
                        primarySelectedRect!.anchorTop))
                  : 0;
                const ancBottom = isSingle
                  ? metrics.canvasHeight -
                    (pMaxY -
                      (primarySelectedRect!.parentHeight -
                        primarySelectedRect!.anchorBottom))
                  : 0;
                const pivotCssX = isSingle
                  ? primarySelectedRect!.canvasPivot.x
                  : selectionGroupBounds.centerX;
                const pivotCssY = isSingle
                  ? metrics.canvasHeight - primarySelectedRect!.canvasPivot.y
                  : metrics.canvasHeight - selectionGroupBounds.centerY;

                return (
                  <div className="absolute inset-0 pointer-events-none">
                    {/* Subtle individual outlines when multiple objects are selected (+ Key Object gold highlight) */}
                    {isMultiSelection &&
                      validSelectedIds.map((nid) => {
                        const r = layout[nid];
                        if (!r) return null;
                        const nb = r.canvasBounds;
                        const itemIsPrefab = Boolean(
                          expanded.instanceOwnership[nid]
                        );
                        const isKeyObject =
                          alignmentReference === 'keyObject' &&
                          movableTransformTargetIds.length >= 2 &&
                          nid === movableTransformTargetIds[0];
                        return (
                          <div
                            key={`multi-outline-${nid}`}
                            className="absolute pointer-events-none"
                            style={{
                              left: `${nb.minX}px`,
                              top: `${metrics.canvasHeight - nb.maxY}px`,
                              width: `${nb.width}px`,
                              height: `${nb.height}px`,
                              border: isKeyObject
                                ? `${2.2 * invZoom}px solid #f59e0b`
                                : `${1.1 * invZoom}px dashed ${
                                    itemIsPrefab
                                      ? 'rgba(168, 85, 247, 0.7)'
                                      : 'rgba(96, 165, 250, 0.7)'
                                  }`,
                            }}
                          >
                            {isKeyObject && (
                              <div
                                className="absolute -top-0.5 left-0 -translate-y-full inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-amber-500 text-zinc-950 font-semibold leading-none shadow"
                                style={{ fontSize: `${9.5 * invZoom}px` }}
                              >
                                <KeyRound
                                  style={{
                                    width: `${9 * invZoom}px`,
                                    height: `${9 * invZoom}px`,
                                  }}
                                />
                                {t('alignment.refKeyShort')}
                              </div>
                            )}
                          </div>
                        );
                      })}

                    {/* Unity Anchor Box & 4 Petals (single selection) */}
                    {isSingle && showAnchors && !isLockedScreenRoot && (
                      <svg
                        className="absolute inset-0 w-full h-full overflow-visible"
                        viewBox={`0 0 ${metrics.canvasWidth} ${metrics.canvasHeight}`}
                      >
                        <rect
                          x={Math.min(ancLeft, ancRight)}
                          y={Math.min(ancTop, ancBottom)}
                          width={Math.abs(ancRight - ancLeft)}
                          height={Math.abs(ancBottom - ancTop)}
                          fill="none"
                          stroke="#f59e0b"
                          strokeDasharray={`${5 * invZoom} ${4 * invZoom}`}
                          strokeWidth={1.25 * invZoom}
                        />
                        {/* 4 Anchor corner markers */}
                        {[
                          { x: ancLeft, y: ancTop, dx: -1, dy: -1 },
                          { x: ancRight, y: ancTop, dx: 1, dy: -1 },
                          { x: ancLeft, y: ancBottom, dx: -1, dy: 1 },
                          { x: ancRight, y: ancBottom, dx: 1, dy: 1 },
                        ].map((pt, idx) => {
                          const s = 8 * invZoom;
                          return (
                            <polygon
                              key={idx}
                              points={`${pt.x},${pt.y} ${pt.x + pt.dx * s},${pt.y + pt.dy * s * 0.45} ${pt.x + pt.dx * s * 0.45},${pt.y + pt.dy * s}`}
                              fill="#fbbf24"
                              stroke="#18181b"
                              strokeWidth={0.8 * invZoom}
                            />
                          );
                        })}

                        {/* Pivot Ring */}
                        <circle
                          cx={pivotCssX}
                          cy={pivotCssY}
                          r={6 * invZoom}
                          fill="none"
                          stroke="#38bdf8"
                          strokeWidth={1.8 * invZoom}
                        />
                        <circle
                          cx={pivotCssX}
                          cy={pivotCssY}
                          r={1.8 * invZoom}
                          fill="#38bdf8"
                        />
                      </svg>
                    )}

                    {/* Selection Bounding Box */}
                    <div
                      ref={selectionBoxRef}
                      className="absolute"
                      style={{
                        left: `${boxLeft}px`,
                        top: `${boxTop}px`,
                        width: `${boxW}px`,
                        height: `${boxH}px`,
                        border: `${1.8 * invZoom}px ${
                          isSelectionLocked ? 'dashed' : 'solid'
                        } ${strokeColor}`,
                      }}
                    >
                      {/* 4 Draggable Selection Border Hit Strips (moves occluded nodes like Aura without clicking layers above!) */}
                      {handlesInteractive && canMoveAny && (
                        <>
                          <div
                            data-testid="selection-move-border-top"
                            onPointerDown={(e) =>
                              startMoveSelection(e, movableTransformTargetIds)
                            }
                            title={t('viewport.moveHandleTooltip')}
                            className="pointer-events-auto absolute cursor-move"
                            style={{
                              top: `${-borderHit / 2}px`,
                              left: `${cornerInset}px`,
                              right: `${cornerInset}px`,
                              height: `${borderHit}px`,
                            }}
                          />
                          <div
                            data-testid="selection-move-border-bottom"
                            onPointerDown={(e) =>
                              startMoveSelection(e, movableTransformTargetIds)
                            }
                            title={t('viewport.moveHandleTooltip')}
                            className="pointer-events-auto absolute cursor-move"
                            style={{
                              bottom: `${-borderHit / 2}px`,
                              left: `${cornerInset}px`,
                              right: `${cornerInset}px`,
                              height: `${borderHit}px`,
                            }}
                          />
                          <div
                            data-testid="selection-move-border-left"
                            onPointerDown={(e) =>
                              startMoveSelection(e, movableTransformTargetIds)
                            }
                            title={t('viewport.moveHandleTooltip')}
                            className="pointer-events-auto absolute cursor-move"
                            style={{
                              left: `${-borderHit / 2}px`,
                              top: `${cornerInset}px`,
                              bottom: `${cornerInset}px`,
                              width: `${borderHit}px`,
                            }}
                          />
                          <div
                            data-testid="selection-move-border-right"
                            onPointerDown={(e) =>
                              startMoveSelection(e, movableTransformTargetIds)
                            }
                            title={t('viewport.moveHandleTooltip')}
                            className="pointer-events-auto absolute cursor-move"
                            style={{
                              right: `${-borderHit / 2}px`,
                              top: `${cornerInset}px`,
                              bottom: `${cornerInset}px`,
                              width: `${borderHit}px`,
                            }}
                          />
                        </>
                      )}

                      {/* Dedicated Visual Move Handle (always above all layers so occluded objects & groups drag reliably) */}
                      {handlesInteractive && canMoveAny && (
                        <div
                          data-testid="selection-move-handle"
                          onPointerDown={(e) =>
                            startMoveSelection(e, movableTransformTargetIds)
                          }
                          title={t('viewport.moveHandleTooltip')}
                          className="pointer-events-auto absolute flex items-center justify-center rounded-full bg-[#181a20]/85 hover:bg-blue-600/95 text-sky-300 hover:text-white shadow-lg transition-colors cursor-grab active:cursor-grabbing"
                          style={
                            isCompactBox
                              ? {
                                  left: `${-26 * invZoom}px`,
                                  top: `${-26 * invZoom}px`,
                                  width: `${moveHandleSize}px`,
                                  height: `${moveHandleSize}px`,
                                  border: `${1.5 * invZoom}px solid ${strokeColor}`,
                                }
                              : {
                                  left: '50%',
                                  top: '50%',
                                  transform: 'translate(-50%, -50%)',
                                  width: `${moveHandleSize}px`,
                                  height: `${moveHandleSize}px`,
                                  border: `${1.5 * invZoom}px solid ${strokeColor}`,
                                }
                          }
                        >
                          <Move
                            style={{
                              width: `${13 * invZoom}px`,
                              height: `${13 * invZoom}px`,
                            }}
                          />
                        </div>
                      )}

                      {/* Advanced Mode: LayoutGroup Padding Overlay (single selection) */}
                      {isSingle &&
                        advancedMode &&
                        (() => {
                          const lg = primarySelectedNode!.components.find(
                            (c) =>
                              c.enabled &&
                              (c.type === 'HorizontalLayoutGroup' ||
                                c.type === 'VerticalLayoutGroup' ||
                                c.type === 'GridLayoutGroup')
                          );
                          if (!lg || !('padding' in lg)) return null;
                          const pad = lg.padding;
                          return (
                            <div
                              className="absolute pointer-events-none"
                              style={{
                                left: `${pad.left}px`,
                                right: `${pad.right}px`,
                                top: `${pad.top}px`,
                                bottom: `${pad.bottom}px`,
                                border: `${1.2 * invZoom}px dashed rgba(129, 140, 248, 0.85)`,
                                backgroundColor: 'rgba(99, 102, 241, 0.06)',
                              }}
                            />
                          );
                        })()}

                      {/* Dimension badge */}
                      <div
                        className="absolute left-1/2 -translate-x-1/2 px-1.5 py-0.5 rounded font-mono text-white whitespace-nowrap shadow inline-flex items-center gap-1"
                        style={{
                          bottom: `${-24 * invZoom}px`,
                          fontSize: `${11 * invZoom}px`,
                          backgroundColor: strokeColor,
                        }}
                      >
                        {isSelectionLocked && (
                          <Lock
                            style={{
                              width: `${10 * invZoom}px`,
                              height: `${10 * invZoom}px`,
                            }}
                          />
                        )}
                        {Math.round(boxW)} × {Math.round(boxH)}
                        {isMultiSelection
                          ? ` · ${t('viewport.multiSelectBadge', {
                              count: validSelectedIds.length,
                            })}`
                          : ''}
                      </div>

                      {/* Rotation Handle (works for both single node and multi-selection group!) */}
                      {canRotateAny && (
                        <>
                          <div
                            className="absolute left-1/2 -translate-x-1/2"
                            style={{
                              top: `${-26 * invZoom}px`,
                              width: `${1.5 * invZoom}px`,
                              height: `${24 * invZoom}px`,
                              backgroundColor: strokeColor,
                            }}
                          />
                          <div
                            data-testid="selection-rotate-handle"
                            onPointerDown={(e) =>
                              startRotate(
                                e,
                                movableTransformTargetIds,
                                rotatePivotCanvas
                              )
                            }
                            title={t('viewport.rotateTooltip')}
                            className={`${
                              handlesInteractive
                                ? 'pointer-events-auto cursor-grab active:cursor-grabbing'
                                : 'pointer-events-none'
                            } absolute left-1/2 -translate-x-1/2 rounded-full bg-white shadow`}
                            style={{
                              top: `${-32 * invZoom}px`,
                              width: `${11 * invZoom}px`,
                              height: `${11 * invZoom}px`,
                              border: `${1.8 * invZoom}px solid ${strokeColor}`,
                            }}
                          />
                        </>
                      )}

                      {/* 8 Resize Handles (works for single node and multi-selection group, skipping fully-driven axes) */}
                      {(canResizeX || canResizeY) &&
                        RESIZE_HANDLES.filter((h) => {
                          const touchesX = h.id.includes('w') || h.id.includes('e');
                          const touchesY = h.id.includes('n') || h.id.includes('s');
                          if (touchesX && !canResizeX) return false;
                          if (touchesY && !canResizeY) return false;
                          return true;
                        }).map((h) => {
                          const pos = h.getPos(boxW, boxH);
                          const size = 9 * invZoom;
                          return (
                            <div
                              key={h.id}
                              data-testid={`selection-resize-handle-${h.id}`}
                              onPointerDown={(e) =>
                                startResize(
                                  e,
                                  movableTransformTargetIds,
                                  activeBounds,
                                  h.id
                                )
                              }
                              className={`${
                                handlesInteractive
                                  ? 'pointer-events-auto'
                                  : 'pointer-events-none'
                              } absolute bg-white shadow`}
                              style={{
                                left: `${pos.x - size / 2}px`,
                                top: `${pos.y - size / 2}px`,
                                width: `${size}px`,
                                height: `${size}px`,
                                border: `${1.6 * invZoom}px solid ${strokeColor}`,
                                borderRadius: `${1.5 * invZoom}px`,
                                cursor: h.cursor,
                              }}
                            />
                          );
                        })}
                    </div>
                  </div>
                );
              })()}

            {/* 5b. Figma-style Alt-Hover Redline Distance Measurements */}
            {altPressed &&
              !isDraggingNodeRef.current &&
              activeTool === 'select' &&
              !spacePressed &&
              validSelectedIds.length > 0 &&
              selectionGroupBounds &&
              expanded && (() => {
                const invZoom = 1 / zoom;
                let targetBounds =
                  measureHoverTargetId && layout[measureHoverTargetId]
                    ? layout[measureHoverTargetId].canvasBounds
                    : null;
                if (!targetBounds && primarySelectedNode?.parentId && layout[primarySelectedNode.parentId]) {
                  targetBounds = layout[primarySelectedNode.parentId].canvasBounds;
                }
                if (!targetBounds) {
                  targetBounds = {
                    minX: 0,
                    maxX: metrics.canvasWidth,
                    minY: 0,
                    maxY: metrics.canvasHeight,
                    width: metrics.canvasWidth,
                    height: metrics.canvasHeight,
                  };
                }
                const guides = computeMeasureGuides(
                  selectionGroupBounds,
                  targetBounds,
                  metrics.canvasHeight
                );
                if (guides.length === 0) return null;
                const tgtCss = canvasBoundsToCssBox(targetBounds, metrics.canvasHeight);

                return (
                  <div
                    data-testid="alt-measure-overlay"
                    className="absolute inset-0 pointer-events-none"
                  >
                    {/* Target highlight outline */}
                    <div
                      className="absolute"
                      style={{
                        left: `${tgtCss.left}px`,
                        top: `${tgtCss.top}px`,
                        width: `${tgtCss.right - tgtCss.left}px`,
                        height: `${tgtCss.bottom - tgtCss.top}px`,
                        border: `${1.3 * invZoom}px solid rgba(244, 63, 94, 0.85)`,
                      }}
                    />
                    <svg
                      className="absolute inset-0 w-full h-full overflow-visible"
                      viewBox={`0 0 ${metrics.canvasWidth} ${metrics.canvasHeight}`}
                    >
                      {guides.map((g, idx) => (
                        <g key={`m_${idx}`}>
                          {g.extension && (
                            <line
                              x1={g.extension.x1}
                              y1={g.extension.y1}
                              x2={g.extension.x2}
                              y2={g.extension.y2}
                              stroke="#f43f5e"
                              strokeOpacity="0.6"
                              strokeDasharray={`${3 * invZoom} ${3 * invZoom}`}
                              strokeWidth={1.1 * invZoom}
                            />
                          )}
                          <line
                            x1={g.x1}
                            y1={g.y1}
                            x2={g.x2}
                            y2={g.y2}
                            stroke="#f43f5e"
                            strokeWidth={1.5 * invZoom}
                          />
                        </g>
                      ))}
                    </svg>
                    {guides.map((g, idx) => (
                      <div
                        key={`mlbl_${idx}`}
                        className="absolute -translate-x-1/2 -translate-y-1/2 px-1 py-0.5 rounded bg-rose-500 text-white font-mono font-semibold leading-none shadow"
                        style={{
                          left: `${(g.x1 + g.x2) / 2}px`,
                          top: `${(g.y1 + g.y2) / 2}px`,
                          fontSize: `${10 * invZoom}px`,
                        }}
                      >
                        {g.distancePx}
                      </div>
                    ))}
                  </div>
                );
              })()}

            {/* 6. Unclipped Comment Pins & Element Highlight Overlay (Design mode screens/popups) */}
            {!editingPrefab && activeScreen && expanded && showComments && (
              <CommentCanvasOverlay
                screen={activeScreen}
                comments={visibleViewComments}
                nodes={expanded.nodes}
                layout={layout}
                rootNodeId={editableRootId}
                canvasWidth={metrics.canvasWidth}
                canvasHeight={metrics.canvasHeight}
                zoom={zoom}
                activeToolIsComment={activeTool === 'comment'}
                activeCommentId={activeCommentId}
                hoveredCommentId={hoveredCommentId}
                hoverTargetNodeId={commentHoverNodeId}
                draftPin={draftPin}
                canvasFrameRef={canvasFrameRef}
                onSelectComment={handleSelectCommentPin}
                onHoverComment={setHoveredCommentId}
                onCommentContextMenu={handleCommentPinContextMenu}
                onMoveComment={handleMoveCommentPin}
              />
            )}
          </div>
        </div>

        {/* Screen-space Comment Mode hint banner */}
        {activeTool === 'comment' && !editingPrefab && activeScreen && (
          <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-3 py-1.5 rounded-full bg-sky-950/95 border border-sky-400/50 text-[11px] font-medium text-sky-100 shadow-xl">
            <MessageSquare className="w-3.5 h-3.5 text-sky-300" />
            <span>{t('comments.canvasModeHint')}</span>
          </div>
        )}

        {/* Screen-space Floating Comment Composer / Thread Popover */}
        {!editingPrefab &&
          activeScreen &&
          expanded &&
          showComments &&
          popoverAnchorStagePos &&
          (draftPin || activeComment) && (
            <CommentThreadPopover
              screen={activeScreen}
              nodes={expanded.nodes}
              anchorStageX={popoverAnchorStagePos.x}
              anchorStageY={popoverAnchorStagePos.y}
              stageWidth={popoverAnchorStagePos.stageWidth}
              stageHeight={popoverAnchorStagePos.stageHeight}
              authorName={commentAuthor}
              onChangeAuthorName={setCommentAuthor}
              draftPin={draftPin}
              comment={activeComment}
              viewComments={visibleViewComments}
              onClose={() => {
                setDraftPin(null);
                setActiveCommentId(null);
              }}
              onDetachDraftToScreen={() =>
                setDraftPin((prev) =>
                  prev
                    ? { ...prev, nodeId: null, nodeName: undefined }
                    : null
                )
              }
              onSubmitDraft={handleSubmitDraftComment}
              onSelectComment={(cid) => setActiveCommentId(cid)}
              onSelectNode={(nid) => selectNodes([nid])}
              onUpdateComment={(cid, patch) =>
                updateScreenComment(activeScreen.id, cid, patch)
              }
              onDetachCommentToScreen={handleDetachCommentToScreen}
              onToggleResolve={(cid) =>
                toggleResolveScreenComment(activeScreen.id, cid)
              }
              onDeleteComment={(cid) =>
                deleteScreenComment(activeScreen.id, cid)
              }
              onAddReply={(cid, body, author) =>
                addCommentReply(activeScreen.id, cid, body, author)
              }
              onUpdateReply={(cid, rid, body) =>
                updateCommentReply(activeScreen.id, cid, rid, body)
              }
              onDeleteReply={(cid, rid) =>
                deleteCommentReply(activeScreen.id, cid, rid)
              }
            />
          )}

        {/* Bottom-right Zoom & Navigation Mode HUD */}
        <div
          ref={zoomHudRef}
          data-studio-wheel-ignore="true"
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute bottom-3 right-3 z-30 flex flex-col items-end gap-1.5"
        >
          {zoomMenuOpen && (
            <div
              data-testid="viewport-zoom-menu"
              data-studio-wheel-ignore="true"
              className="w-60 rounded-xl bg-[#1e2028]/98 border border-zinc-700/90 shadow-2xl p-2 text-xs text-zinc-200 space-y-1.5"
            >
              <div className="space-y-0.5">
                <button
                  type="button"
                  onClick={() => zoomIn()}
                  className="w-full flex items-center justify-between px-2 py-1.5 rounded-md hover:bg-zinc-800 text-left cursor-pointer"
                >
                  <span>{t('viewport.zoomIn')}</span>
                  <span className="text-[10px] font-mono text-zinc-400">
                    {isMac ? '⌘+' : 'Ctrl++'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => zoomOut()}
                  className="w-full flex items-center justify-between px-2 py-1.5 rounded-md hover:bg-zinc-800 text-left cursor-pointer"
                >
                  <span>{t('viewport.zoomOut')}</span>
                  <span className="text-[10px] font-mono text-zinc-400">
                    {isMac ? '⌘−' : 'Ctrl+−'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    fitToViewport();
                    setZoomMenuOpen(false);
                  }}
                  className="w-full flex items-center justify-between px-2 py-1.5 rounded-md hover:bg-zinc-800 text-left cursor-pointer"
                >
                  <span className="flex items-center gap-1.5">
                    <Maximize2 className="w-3 h-3 text-zinc-400" />
                    {t('viewport.zoomToFit')}
                  </span>
                  <span className="text-[10px] font-mono text-zinc-400">⇧1</span>
                </button>
                <button
                  type="button"
                  disabled={selectedNodeIds.length === 0}
                  onClick={() => {
                    zoomToSelection();
                    setZoomMenuOpen(false);
                  }}
                  className="w-full flex items-center justify-between px-2 py-1.5 rounded-md hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed text-left cursor-pointer"
                >
                  <span className="flex items-center gap-1.5">
                    <Crosshair className="w-3 h-3 text-zinc-400" />
                    {t('viewport.zoomToSelection')}
                  </span>
                  <span className="text-[10px] font-mono text-zinc-400">⇧2</span>
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1 pt-1 border-t border-zinc-800">
                {[0.5, 1, 2].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      zoomToTargetAtCenter(preset);
                      setZoomMenuOpen(false);
                    }}
                    className={`py-1 rounded-md text-[11px] font-mono transition cursor-pointer ${
                      Math.abs(zoom - preset) < 0.01
                        ? 'bg-blue-600/30 text-blue-200 border border-blue-500/50'
                        : 'bg-zinc-900/90 hover:bg-zinc-800 text-zinc-300 border border-zinc-800'
                    }`}
                  >
                    {Math.round(preset * 100)}%
                  </button>
                ))}
              </div>

              <div className="pt-1.5 border-t border-zinc-800 space-y-1.5">
                <div className="flex items-center gap-1.5 px-1 text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
                  <SlidersHorizontal className="w-3 h-3" />
                  <span>{t('viewport.inputMode.title')}</span>
                </div>
                <div className="grid grid-cols-3 gap-1 bg-zinc-900/90 p-0.5 rounded-lg border border-zinc-800">
                  {(
                    [
                      { id: 'auto', label: t('viewport.inputMode.auto') },
                      { id: 'trackpad', label: t('viewport.inputMode.trackpad') },
                      { id: 'mouse', label: t('viewport.inputMode.mouse') },
                    ] as { id: NavigationInputMode; label: string }[]
                  ).map((opt) => {
                    const active = navigationInputMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        data-testid={`nav-mode-${opt.id}`}
                        onClick={() => setNavigationInputMode(opt.id)}
                        className={`py-1 px-1.5 rounded-md text-[11px] font-medium transition cursor-pointer ${
                          active
                            ? 'bg-blue-600 text-white shadow-sm'
                            : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/80'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                <p className="px-1 text-[10px] leading-snug text-zinc-400">
                  {navigationInputMode === 'trackpad'
                    ? t('viewport.inputMode.hintTrackpad')
                    : navigationInputMode === 'mouse'
                      ? t('viewport.inputMode.hintMouse')
                      : isMac
                        ? t('viewport.inputMode.hintAutoMac')
                        : t('viewport.inputMode.hintAutoDesktop')}
                </p>
              </div>
            </div>
          )}

          <div
            onContextMenu={(e) => {
              openContextMenuFromEvent(
                e,
                [
                  {
                    type: 'item',
                    id: 'zhud-fit',
                    label: t('viewport.zoomToFit'),
                    icon: <Maximize2 className="w-3.5 h-3.5" />,
                    shortcut: 'Shift+1',
                    onSelect: () => fitToViewport(),
                  },
                  {
                    type: 'item',
                    id: 'zhud-sel',
                    label: t('viewport.zoomToSelection'),
                    icon: <Crosshair className="w-3.5 h-3.5" />,
                    shortcut: 'Shift+2',
                    disabled: selectedNodeIds.length === 0,
                    onSelect: () => zoomToSelection(),
                  },
                  { type: 'separator' },
                  ...[0.5, 1, 2].map((preset) => ({
                    type: 'item' as const,
                    id: `zhud-${Math.round(preset * 100)}`,
                    label: t('contextMenu.zoomPreset', {
                      pct: Math.round(preset * 100),
                    }),
                    checked: Math.abs(zoom - preset) < 0.01,
                    onSelect: () => zoomToTargetAtCenter(preset),
                  })),
                  { type: 'separator' },
                  {
                    type: 'submenu',
                    id: 'zhud-nav-mode',
                    label: t('contextMenu.navigationMode'),
                    icon: <SlidersHorizontal className="w-3.5 h-3.5" />,
                    items: (
                      [
                        { id: 'auto', label: t('viewport.inputMode.auto') },
                        { id: 'trackpad', label: t('viewport.inputMode.trackpad') },
                        { id: 'mouse', label: t('viewport.inputMode.mouse') },
                      ] as { id: NavigationInputMode; label: string }[]
                    ).map((opt) => ({
                      type: 'item',
                      id: `zhud-nav-${opt.id}`,
                      label: opt.label,
                      checked: navigationInputMode === opt.id,
                      onSelect: () => setNavigationInputMode(opt.id),
                    })),
                  },
                ],
                { testId: 'ctx-zoom-hud' }
              );
            }}
            className="flex items-center gap-1 bg-zinc-900/96 border border-zinc-700/80 rounded-lg px-2 py-1 text-xs text-zinc-300 shadow-lg"
          >
            <button
              type="button"
              onClick={zoomOut}
              title={t('viewport.zoomOut')}
              className="px-1.5 py-0.5 hover:bg-zinc-700/70 rounded cursor-pointer"
            >
              −
            </button>
            <button
              type="button"
              data-testid="viewport-zoom-menu-btn"
              onClick={() => setZoomMenuOpen((v) => !v)}
              title={t('viewport.zoomMenuTooltip')}
              className="flex items-center justify-center gap-0.5 min-w-[54px] px-1.5 py-0.5 hover:bg-zinc-700/70 rounded font-mono cursor-pointer"
            >
              <span>{Math.round(zoom * 100)}%</span>
              <ChevronDown className="w-3 h-3 text-zinc-400" />
            </button>
            <button
              type="button"
              onClick={zoomIn}
              title={t('viewport.zoomIn')}
              className="px-1.5 py-0.5 hover:bg-zinc-700/70 rounded cursor-pointer"
            >
              +
            </button>
            <div className="w-px h-3.5 bg-zinc-700 mx-0.5" />
            <button
              type="button"
              onClick={fitToViewport}
              title={t('viewport.fitTooltip')}
              className="p-1 hover:bg-zinc-700/70 rounded cursor-pointer flex items-center gap-1"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span>{t('viewport.fit')}</span>
            </button>
            <button
              type="button"
              onClick={() => setZoomMenuOpen((v) => !v)}
              title={t('viewport.inputMode.title')}
              className={`p-1 rounded cursor-pointer transition ${
                navigationInputMode === 'trackpad'
                  ? 'text-blue-300 bg-blue-500/15 hover:bg-blue-500/25'
                  : navigationInputMode === 'mouse'
                    ? 'text-amber-300 bg-amber-500/15 hover:bg-amber-500/25'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-700/70'
              }`}
            >
              {navigationInputMode === 'mouse' ? (
                <MousePointer2 className="w-3.5 h-3.5" />
              ) : (
                <Hand className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
