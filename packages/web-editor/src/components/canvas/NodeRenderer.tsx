import React from 'react';
import {
  ButtonComponent,
  CanvasComponent,
  CanvasGroupComponent,
  FontAsset,
  ImageComponent,
  RawImageComponent,
  RectMask2DComponent,
  RGBA,
  ScrollRectComponent,
  SliderComponent,
  SpriteAsset,
  TmpDropdownComponent,
  TmpInputFieldComponent,
  TmpTextComponent,
  TmpTextStyleDefinition,
  ToggleComponent,
  UINode,
} from '@unity-ui-studio/schema';
import {
  ComputedRect,
  getEffectiveRectTransformForLayout,
} from '@unity-ui-studio/layout-engine';
import { ImageRenderer } from './ImageRenderer';
import { RawImageRenderer } from './RawImageRenderer';
import { TmpTextRenderer } from './TmpTextRenderer';
import {
  MaskLayer,
  resolveNodeMaskingConfig,
  resolveNodeMaskingShape,
  resolveNodeSoftMaskable,
} from './MaskLayer';
import { detectNodeSpecialFx } from '../../utils/specialFx';
import type { NodeRenderScope } from '../../utils/renderScope';

export interface NodeRelationIndex {
  toggleByGraphicId: Map<string, { toggleNodeId: string; comp: ToggleComponent }>;
  togglesByGroupId: Map<string, string[]>;
  sliderByFillId: Map<string, { sliderNodeId: string; comp: SliderComponent }>;
  sliderByHandleId: Map<string, { sliderNodeId: string; comp: SliderComponent }>;
  scrollByContentId: Map<string, { scrollNodeId: string; comp: ScrollRectComponent }>;
  inputByPlaceholderId: Map<string, { inputNodeId: string; comp: TmpInputFieldComponent }>;
  inputByTextId: Map<string, { inputNodeId: string; comp: TmpInputFieldComponent }>;
  dropdownByCaptionId: Map<string, { dropdownNodeId: string; comp: TmpDropdownComponent }>;
}

const relationIndexCache = new WeakMap<
  Record<string, UINode>,
  NodeRelationIndex
>();

/**
 * Builds an O(1) reverse-lookup index for Toggle/Slider/ScrollRect/InputField/Dropdown
 * target references ONCE per node map, eliminating O(N^2) scans during rendering.
 */
export function getNodeRelationIndex(
  nodes: Record<string, UINode>
): NodeRelationIndex {
  const cached = relationIndexCache.get(nodes);
  if (cached) return cached;

  const index: NodeRelationIndex = {
    toggleByGraphicId: new Map(),
    togglesByGroupId: new Map(),
    sliderByFillId: new Map(),
    sliderByHandleId: new Map(),
    scrollByContentId: new Map(),
    inputByPlaceholderId: new Map(),
    inputByTextId: new Map(),
    dropdownByCaptionId: new Map(),
  };

  for (const node of Object.values(nodes)) {
    const comps = node.components;
    if (!comps || comps.length === 0) continue;
    for (let i = 0; i < comps.length; i++) {
      const c = comps[i];
      if (!c.enabled) continue;
      switch (c.type) {
        case 'Toggle':
          if (c.graphicNodeId) {
            index.toggleByGraphicId.set(c.graphicNodeId, {
              toggleNodeId: node.id,
              comp: c,
            });
          }
          if (c.toggleGroupNodeId) {
            const list = index.togglesByGroupId.get(c.toggleGroupNodeId);
            if (list) list.push(node.id);
            else index.togglesByGroupId.set(c.toggleGroupNodeId, [node.id]);
          }
          break;
        case 'Slider':
          if (c.fillRectNodeId) {
            index.sliderByFillId.set(c.fillRectNodeId, {
              sliderNodeId: node.id,
              comp: c,
            });
          }
          if (c.handleRectNodeId) {
            index.sliderByHandleId.set(c.handleRectNodeId, {
              sliderNodeId: node.id,
              comp: c,
            });
          }
          break;
        case 'ScrollRect':
          if (c.contentNodeId) {
            index.scrollByContentId.set(c.contentNodeId, {
              scrollNodeId: node.id,
              comp: c,
            });
          }
          break;
        case 'TMP_InputField':
          if (c.placeholderNodeId) {
            index.inputByPlaceholderId.set(c.placeholderNodeId, {
              inputNodeId: node.id,
              comp: c,
            });
          }
          if (c.textComponentNodeId) {
            index.inputByTextId.set(c.textComponentNodeId, {
              inputNodeId: node.id,
              comp: c,
            });
          }
          break;
        case 'TMP_Dropdown':
          if (c.captionTextNodeId) {
            index.dropdownByCaptionId.set(c.captionTextNodeId, {
              dropdownNodeId: node.id,
              comp: c,
            });
          }
          break;
      }
    }
  }

  relationIndexCache.set(nodes, index);
  return index;
}

export interface PlayRuntimeState {
  toggles: Record<string, boolean>;
  sliders: Record<string, number>;
  inputs: Record<string, string>;
  dropdowns: Record<string, number>;
  openDropdownId: string | null;
  scrollOffsets: Record<string, { x: number; y: number }>;
  hoveredNodeId: string | null;
  pressedNodeId: string | null;
  onButtonClick: (nodeId: string) => void;
  onToggleChange: (nodeId: string, nextValue: boolean) => void;
  onSliderChange: (nodeId: string, nextValue: number) => void;
  onInputChange: (nodeId: string, nextText: string) => void;
  onDropdownChange: (nodeId: string, nextIndex: number) => void;
  onToggleDropdownOpen: (nodeId: string | null) => void;
  onScrollChange: (nodeId: string, deltaX: number, deltaY: number) => void;
  setHoveredNodeId: (id: string | null) => void;
  setPressedNodeId: (id: string | null) => void;
}

export interface PlayInteractionState {
  blocksRaycasts: boolean;
  interactable: boolean;
  pointerEvents: 'auto' | 'none';
}

const raycastDescendantCache = new WeakMap<
  Record<string, UINode>,
  Map<string, boolean>
>();

function hasActiveRaycastableGraphicDescendant(
  node: UINode,
  nodes: Record<string, UINode>,
  parentBlocksRaycasts: boolean
): boolean {
  let cache = raycastDescendantCache.get(nodes);
  if (!cache) {
    cache = new Map<string, boolean>();
    raycastDescendantCache.set(nodes, cache);
  }
  const cacheKey = `${node.id}|${parentBlocksRaycasts ? 1 : 0}`;
  const cached = cache.get(cacheKey);
  if (cached !== undefined) return cached;

  let found = false;
  for (let i = 0; i < node.childrenIds.length; i++) {
    const child = nodes[node.childrenIds[i]];
    if (!child || !child.active) continue;
    let childCanvasGroup: CanvasGroupComponent | undefined;
    let childHasRaycastGraphic = false;
    for (let j = 0; j < child.components.length; j++) {
      const c = child.components[j];
      if (!c.enabled) continue;
      if (c.type === 'CanvasGroup' && !childCanvasGroup) {
        childCanvasGroup = c;
      } else if (
        (c.type === 'Image' || c.type === 'RawImage' || c.type === 'TMP_Text') &&
        c.raycastTarget !== false
      ) {
        childHasRaycastGraphic = true;
      }
    }
    const childBlocks = childCanvasGroup
      ? childCanvasGroup.ignoreParentGroups
        ? childCanvasGroup.blocksRaycasts
        : parentBlocksRaycasts && childCanvasGroup.blocksRaycasts
      : parentBlocksRaycasts;
    if (
      (childBlocks && childHasRaycastGraphic) ||
      hasActiveRaycastableGraphicDescendant(child, nodes, childBlocks)
    ) {
      found = true;
      break;
    }
  }

  cache.set(cacheKey, found);
  return found;
}

/**
 * Resolves Unity uGUI GraphicRaycaster & CanvasGroup hit-testing semantics for Play Mode:
 * - Empty RectTransform containers (no Image/RawImage/TMP_Text) never block raycasts.
 * - Graphics with `raycastTarget: false` never block raycasts.
 * - CanvasGroup `blocksRaycasts` / `interactable` cascade down the hierarchy (respecting `ignoreParentGroups`).
 * - Interactive widgets without any raycastable graphic in their subtree fall back to `auto` so
 *   invisible hit-box buttons created in Studio remain clickable.
 */
export function resolvePlayInteractionState(
  node: UINode,
  nodes: Record<string, UINode>,
  parentBlocksRaycasts = true,
  parentInteractable = true
): PlayInteractionState {
  let canvasGroup: CanvasGroupComponent | undefined;
  let hasRaycastableGraphic = false;
  let hasInteractiveWidget = false;

  for (let i = 0; i < node.components.length; i++) {
    const c = node.components[i];
    if (!c.enabled) continue;
    switch (c.type) {
      case 'CanvasGroup':
        if (!canvasGroup) canvasGroup = c;
        break;
      case 'Image':
      case 'RawImage':
      case 'TMP_Text':
        if (c.raycastTarget !== false) hasRaycastableGraphic = true;
        break;
      case 'Button':
      case 'Toggle':
      case 'Slider':
      case 'TMP_Dropdown':
      case 'TMP_InputField':
      case 'ScrollRect':
        hasInteractiveWidget = true;
        break;
    }
  }

  const blocksRaycasts = canvasGroup
    ? canvasGroup.ignoreParentGroups
      ? canvasGroup.blocksRaycasts
      : parentBlocksRaycasts && canvasGroup.blocksRaycasts
    : parentBlocksRaycasts;

  const interactable = canvasGroup
    ? canvasGroup.ignoreParentGroups
      ? canvasGroup.interactable
      : parentInteractable && canvasGroup.interactable
    : parentInteractable;

  if (!blocksRaycasts) {
    return { blocksRaycasts, interactable, pointerEvents: 'none' };
  }

  if (hasRaycastableGraphic) {
    return { blocksRaycasts, interactable, pointerEvents: 'auto' };
  }

  if (
    hasInteractiveWidget &&
    !hasActiveRaycastableGraphicDescendant(node, nodes, blocksRaycasts)
  ) {
    return { blocksRaycasts, interactable, pointerEvents: 'auto' };
  }

  return { blocksRaycasts, interactable, pointerEvents: 'none' };
}

export interface CanvasClipBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

interface NodeRendererProps {
  nodeId: string;
  nodes: Record<string, UINode>;
  layout: Record<string, ComputedRect>;
  sprites: Record<string, SpriteAsset>;
  fonts: Record<string, FontAsset>;
  tmpStyles?: Record<string, TmpTextStyleDefinition>;
  referencePixelsPerUnit: number;
  interactive?: boolean;
  playState?: PlayRuntimeState;
  /** Per-node subtree version map from getCachedSubtreeVersions for O(1) React.memo bailout */
  subtreeVersions?: Record<string, number>;
  /** When true (Design Mode), pointer/dblclick/contextMenu events are delegated on the canvas frame */
  delegateEvents?: boolean;
  /** Optional canvas-space clip rectangle from ancestor RectMask2D/Mask/Viewport for culling */
  clipBounds?: CanvasClipBounds;
  /** Inherited CanvasGroup.blocksRaycasts state in Play Mode */
  parentBlocksRaycasts?: boolean;
  /** Inherited CanvasGroup.interactable state in Play Mode */
  parentInteractable?: boolean;
  /** Inherited Design Mode lock state (prevents canvas pointer selection, click-through) */
  parentLocked?: boolean;
  /** Editor-only visually hidden node IDs (never mutates Unity SetActive / node.active) */
  editorHiddenNodeIds?: ReadonlySet<string>;
  /** Optional scoped render filter (used when exporting a UI node group / multi-selection) */
  renderScope?: NodeRenderScope;
  showSpecialFxPlaceholders?: boolean;
  onNodePointerDown?: (e: React.PointerEvent, nodeId: string) => void;
  onNodeDoubleClick?: (e: React.MouseEvent, nodeId: string) => void;
  onNodeContextMenu?: (e: React.MouseEvent, nodeId: string) => void;
}

function multiplyRgba(a: RGBA, b: RGBA): RGBA {
  return {
    r: a.r * b.r,
    g: a.g * b.g,
    b: a.b * b.b,
    a: a.a * b.a,
  };
}

const NodeRendererInner: React.FC<NodeRendererProps> = ({
  nodeId,
  nodes,
  layout,
  sprites,
  fonts,
  tmpStyles,
  referencePixelsPerUnit,
  interactive = false,
  playState,
  subtreeVersions,
  delegateEvents = false,
  clipBounds,
  parentBlocksRaycasts = true,
  parentInteractable = true,
  parentLocked = false,
  editorHiddenNodeIds,
  renderScope,
  showSpecialFxPlaceholders = true,
  onNodePointerDown,
  onNodeDoubleClick,
  onNodeContextMenu,
}) => {
  const node = nodes[nodeId];
  const rect = layout[nodeId];
  if (!node || !rect || !node.active) return null;
  if (editorHiddenNodeIds?.has(nodeId)) return null;
  if (renderScope && !renderScope.traverseIds.has(nodeId)) return null;
  const paintSelf = !renderScope || renderScope.paintIds.has(nodeId);
  const effectivelyLocked = parentLocked || Boolean(node.locked);

  const rel = getNodeRelationIndex(nodes);

  // Safe clip culling: skip leaf nodes completely outside an ancestor RectMask2D/Mask/Viewport clip.
  // Never culls containers with children, overflowing/negative-margin TMP_Text, or dynamic Slider Fill/Handle nodes.
  if (
    clipBounds &&
    !interactive &&
    node.childrenIds.length === 0 &&
    !rel.sliderByFillId.has(nodeId) &&
    !rel.sliderByHandleId.has(nodeId) &&
    (rect.canvasBounds.maxX < clipBounds.minX ||
      rect.canvasBounds.minX > clipBounds.maxX ||
      rect.canvasBounds.maxY < clipBounds.minY ||
      rect.canvasBounds.minY > clipBounds.maxY)
  ) {
    let canOverflowBounds = false;
    for (let i = 0; i < node.components.length; i++) {
      const c = node.components[i];
      if (c.type === 'TMP_Text' && c.enabled) {
        const m = c.margin;
        if (
          c.overflowMode === 'Overflow' ||
          (m && (m.left < 0 || m.right < 0 || m.top < 0 || m.bottom < 0))
        ) {
          canOverflowBounds = true;
          break;
        }
      }
    }
    if (!canOverflowBounds) {
      return null;
    }
  }

  const rt = getEffectiveRectTransformForLayout(node);

  // Single-pass component extraction (replaces 13 sequential .find() scans per node)
  let imgComp: ImageComponent | undefined;
  let rawImgComp: RawImageComponent | undefined;
  let txtComp: TmpTextComponent | undefined;
  let btnComp: ButtonComponent | undefined;
  let toggleComp: ToggleComponent | undefined;
  let sliderComp: SliderComponent | undefined;
  let inputComp: TmpInputFieldComponent | undefined;
  let dropdownComp: TmpDropdownComponent | undefined;
  let scrollComp: ScrollRectComponent | undefined;
  let rectMask: RectMask2DComponent | undefined;
  let canvasGroup: CanvasGroupComponent | undefined;
  let nestedCanvas: CanvasComponent | undefined;

  const comps = node.components;
  for (let i = 0; i < comps.length; i++) {
    const c = comps[i];
    if (!c.enabled) continue;
    switch (c.type) {
      case 'Image':
        if (!imgComp) imgComp = c;
        break;
      case 'RawImage':
        if (!rawImgComp) rawImgComp = c;
        break;
      case 'TMP_Text':
        if (!txtComp) txtComp = c;
        break;
      case 'Button':
        if (!btnComp) btnComp = c;
        break;
      case 'Toggle':
        if (!toggleComp) toggleComp = c;
        break;
      case 'Slider':
        if (!sliderComp) sliderComp = c;
        break;
      case 'TMP_InputField':
        if (!inputComp) inputComp = c;
        break;
      case 'TMP_Dropdown':
        if (!dropdownComp) dropdownComp = c;
        break;
      case 'ScrollRect':
        if (!scrollComp) scrollComp = c;
        break;
      case 'RectMask2D':
        if (!rectMask) rectMask = c;
        break;
      case 'CanvasGroup':
        if (!canvasGroup) canvasGroup = c;
        break;
      case 'Canvas':
        if (!nestedCanvas) nestedCanvas = c;
        break;
    }
  }

  const maskConfig = resolveNodeMaskingConfig(node);
  const maskingShape = resolveNodeMaskingShape(node);
  const specialFx = detectNodeSpecialFx(node);
  const playInteraction = interactive
    ? resolvePlayInteractionState(
        node,
        nodes,
        parentBlocksRaycasts,
        parentInteractable
      )
    : null;
  const effectiveBlocksRaycasts = playInteraction?.blocksRaycasts ?? true;
  const effectiveGroupInteractable = playInteraction?.interactable ?? true;
  const btnInteractable = Boolean(
    btnComp && btnComp.interactable && effectiveGroupInteractable
  );
  const toggleInteractable = Boolean(
    toggleComp && toggleComp.interactable && effectiveGroupInteractable
  );
  const sliderInteractable = Boolean(
    sliderComp && sliderComp.interactable && effectiveGroupInteractable
  );
  const dropdownInteractable = Boolean(
    dropdownComp && dropdownComp.interactable && effectiveGroupInteractable
  );
  const inputInteractable = Boolean(
    inputComp && inputComp.interactable && effectiveGroupInteractable
  );

  // Check if an ancestor Toggle hides this checkmark graphic
  const toggleRef = rel.toggleByGraphicId.get(nodeId);
  if (toggleRef) {
    const isOn =
      interactive && playState
        ? (playState.toggles[toggleRef.toggleNodeId] ?? toggleRef.comp.isOn)
        : toggleRef.comp.isOn;
    if (!isOn) return null;
  }

  // Check if this node is a Slider Fill or Handle
  let dynamicLeft = rect.cssInParent.left;
  let dynamicTop = rect.cssInParent.top;
  let dynamicWidth = rect.cssInParent.width;
  let dynamicHeight = rect.cssInParent.height;

  const sliderFillRef = rel.sliderByFillId.get(nodeId);
  if (sliderFillRef) {
    const s = sliderFillRef.comp;
    const rawVal =
      interactive && playState
        ? (playState.sliders[sliderFillRef.sliderNodeId] ?? s.value)
        : s.value;
    const span = Math.max(0.0001, s.maxValue - s.minValue);
    const norm = Math.min(1, Math.max(0, (rawVal - s.minValue) / span));
    if (s.direction === 'LeftToRight') {
      dynamicLeft = 0;
      dynamicWidth = rect.parentWidth * norm;
    } else if (s.direction === 'RightToLeft') {
      dynamicWidth = rect.parentWidth * norm;
      dynamicLeft = rect.parentWidth - dynamicWidth;
    } else if (s.direction === 'BottomToTop') {
      dynamicHeight = rect.parentHeight * norm;
      dynamicTop = rect.parentHeight - dynamicHeight;
    } else if (s.direction === 'TopToBottom') {
      dynamicTop = 0;
      dynamicHeight = rect.parentHeight * norm;
    }
  } else {
    const sliderHandleRef = rel.sliderByHandleId.get(nodeId);
    if (sliderHandleRef) {
      const s = sliderHandleRef.comp;
      const rawVal =
        interactive && playState
          ? (playState.sliders[sliderHandleRef.sliderNodeId] ?? s.value)
          : s.value;
      const span = Math.max(0.0001, s.maxValue - s.minValue);
      const norm = Math.min(1, Math.max(0, (rawVal - s.minValue) / span));
      if (s.direction === 'LeftToRight') {
        dynamicLeft = rect.parentWidth * norm - dynamicWidth * rt.pivot.x;
      } else if (s.direction === 'RightToLeft') {
        dynamicLeft = rect.parentWidth * (1 - norm) - dynamicWidth * rt.pivot.x;
      } else if (s.direction === 'BottomToTop') {
        dynamicTop =
          rect.parentHeight * (1 - norm) - dynamicHeight * (1 - rt.pivot.y);
      } else if (s.direction === 'TopToBottom') {
        dynamicTop =
          rect.parentHeight * norm - dynamicHeight * (1 - rt.pivot.y);
      }
    }
  }

  // Check if this node is a ScrollRect content node in interactive mode (GPU translate3d offset)
  let scrollOffsetX = 0;
  let scrollOffsetY = 0;
  if (interactive && playState) {
    const scrollRef = rel.scrollByContentId.get(nodeId);
    if (scrollRef) {
      const off = playState.scrollOffsets[scrollRef.scrollNodeId];
      if (off) {
        scrollOffsetX = off.x;
        scrollOffsetY = off.y;
      }
    }
  }

  // Interactive color tint for Button / Toggle targetGraphic
  let effectiveImageColor: RGBA | undefined;
  let effectiveSpriteId = imgComp ? imgComp.spriteId : null;

  if (interactive && playState && imgComp) {
    const ownerBtn = btnComp ? { id: nodeId, comp: btnComp } : null;
    if (ownerBtn && ownerBtn.comp.transition === 'ColorTint') {
      if (!btnInteractable) {
        effectiveImageColor = multiplyRgba(
          imgComp.color,
          ownerBtn.comp.colors.disabledColor
        );
      } else if (playState.pressedNodeId === nodeId) {
        effectiveImageColor = multiplyRgba(
          imgComp.color,
          ownerBtn.comp.colors.pressedColor
        );
      } else if (playState.hoveredNodeId === nodeId) {
        effectiveImageColor = multiplyRgba(
          imgComp.color,
          ownerBtn.comp.colors.highlightedColor
        );
      }
    } else if (ownerBtn && ownerBtn.comp.transition === 'SpriteSwap') {
      if (
        playState.pressedNodeId === nodeId &&
        ownerBtn.comp.spriteState.pressedSpriteId
      ) {
        effectiveSpriteId = ownerBtn.comp.spriteState.pressedSpriteId;
      } else if (
        playState.hoveredNodeId === nodeId &&
        ownerBtn.comp.spriteState.highlightedSpriteId
      ) {
        effectiveSpriteId = ownerBtn.comp.spriteState.highlightedSpriteId;
      }
    }
  }

  // O(1) checks for TMP_InputField Placeholder/Text & TMP_Dropdown Caption Text
  let overrideText: string | undefined;
  let hideForInputPlaceholder = false;

  const phRef = rel.inputByPlaceholderId.get(nodeId);
  if (phRef) {
    const currentText =
      interactive && playState
        ? (playState.inputs[phRef.inputNodeId] ?? phRef.comp.text)
        : phRef.comp.text;
    if (currentText.length > 0) hideForInputPlaceholder = true;
  }

  const txtRef = rel.inputByTextId.get(nodeId);
  if (txtRef) {
    const currentText =
      interactive && playState
        ? (playState.inputs[txtRef.inputNodeId] ?? txtRef.comp.text)
        : txtRef.comp.text;
    overrideText =
      txtRef.comp.contentType === 'Password'
        ? '•'.repeat(currentText.length)
        : currentText;
  }

  const ddRef = rel.dropdownByCaptionId.get(nodeId);
  if (ddRef) {
    const selIdx =
      interactive && playState
        ? (playState.dropdowns[ddRef.dropdownNodeId] ?? ddRef.comp.value)
        : ddRef.comp.value;
    const opt = ddRef.comp.options[selIdx];
    if (opt) overrideText = opt.text;
  }

  const isClipped = Boolean(rectMask || maskConfig);
  const pivotCssX = `${rt.pivot.x * 100}%`;
  const pivotCssY = `${(1 - rt.pivot.y) * 100}%`;

  const hasRotOrScale =
    Math.abs(rt.rotationZ) > 0.001 ||
    Math.abs(rt.scale.x - 1) > 0.001 ||
    Math.abs(rt.scale.y - 1) > 0.001;
  const hasScrollTranslate =
    Math.abs(scrollOffsetX) > 0.001 || Math.abs(scrollOffsetY) > 0.001;

  let transformCss: string | undefined;
  if (hasScrollTranslate && hasRotOrScale) {
    transformCss = `translate3d(${scrollOffsetX}px, ${scrollOffsetY}px, 0) rotate(${-rt.rotationZ}deg) scale(${rt.scale.x}, ${rt.scale.y})`;
  } else if (hasScrollTranslate) {
    transformCss = `translate3d(${scrollOffsetX}px, ${scrollOffsetY}px, 0)`;
  } else if (hasRotOrScale) {
    transformCss = `rotate(${-rt.rotationZ}deg) scale(${rt.scale.x}, ${rt.scale.y})`;
  }

  // Narrow child clip bounds when this node itself clips via RectMask2D / Mask / SoftMask
  let childClipBounds = clipBounds;
  if (isClipped && !interactive) {
    const nb = rect.canvasBounds;
    if (childClipBounds) {
      childClipBounds = {
        minX: Math.max(childClipBounds.minX, nb.minX),
        minY: Math.max(childClipBounds.minY, nb.minY),
        maxX: Math.min(childClipBounds.maxX, nb.maxX),
        maxY: Math.min(childClipBounds.maxY, nb.maxY),
      };
    } else {
      childClipBounds = {
        minX: nb.minX,
        minY: nb.minY,
        maxX: nb.maxX,
        maxY: nb.maxY,
      };
    }
  }

  const style: React.CSSProperties = {
    position: 'absolute',
    left: `${dynamicLeft}px`,
    top: `${dynamicTop}px`,
    width: `${Math.max(0, dynamicWidth)}px`,
    height: `${Math.max(0, dynamicHeight)}px`,
    transformOrigin: hasRotOrScale ? `${pivotCssX} ${pivotCssY}` : undefined,
    transform: transformCss,
    opacity:
      canvasGroup && canvasGroup.type === 'CanvasGroup'
        ? canvasGroup.alpha
        : undefined,
    zIndex:
      nestedCanvas &&
      nestedCanvas.type === 'Canvas' &&
      nestedCanvas.overrideSorting
        ? nestedCanvas.sortingOrder
        : undefined,
    overflow: isClipped ? 'hidden' : 'visible',
    pointerEvents: interactive
      ? playInteraction?.pointerEvents
      : effectivelyLocked
        ? 'none'
        : undefined,
    cursor:
      interactive &&
      (btnInteractable ||
        toggleInteractable ||
        sliderInteractable ||
        dropdownInteractable)
        ? 'pointer'
        : undefined,
  };

  const handleSliderPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!interactive || !playState || !sliderComp || sliderComp.type !== 'Slider')
      return;
    if (!sliderInteractable) return;
    const bounds = e.currentTarget.getBoundingClientRect();
    let t = 0;
    if (sliderComp.direction === 'LeftToRight') {
      t = (e.clientX - bounds.left) / Math.max(1, bounds.width);
    } else if (sliderComp.direction === 'RightToLeft') {
      t = 1 - (e.clientX - bounds.left) / Math.max(1, bounds.width);
    } else if (sliderComp.direction === 'BottomToTop') {
      t = 1 - (e.clientY - bounds.top) / Math.max(1, bounds.height);
    } else {
      t = (e.clientY - bounds.top) / Math.max(1, bounds.height);
    }
    t = Math.min(1, Math.max(0, t));
    let nextVal =
      sliderComp.minValue + t * (sliderComp.maxValue - sliderComp.minValue);
    if (sliderComp.wholeNumbers) nextVal = Math.round(nextVal);
    playState.onSliderChange(nodeId, nextVal);
  };

  const handleWheel =
    interactive && playState && scrollComp && scrollComp.type === 'ScrollRect'
      ? (e: React.WheelEvent) => {
          // Ignore trackpad pinch-to-zoom / modifier zoom gestures over ScrollRect
          if (e.ctrlKey || e.metaKey) return;
          e.stopPropagation();
          const sens = scrollComp.scrollSensitivity || 1;
          const dx = scrollComp.horizontal ? -e.deltaX * sens : 0;
          const dy = scrollComp.vertical ? -e.deltaY * sens : 0;
          playState.onScrollChange(nodeId, dx, dy);
        }
      : undefined;

  const spriteObj = effectiveSpriteId ? sprites[effectiveSpriteId] : undefined;
  const rawTextureObj =
    rawImgComp && rawImgComp.type === 'RawImage' && rawImgComp.textureId
      ? sprites[rawImgComp.textureId]
      : undefined;
  const fontObj =
    txtComp && txtComp.type === 'TMP_Text' && txtComp.fontId
      ? fonts[txtComp.fontId]
      : undefined;

  // Avoid allocating 7-8 closures per node:
  // - In Design Mode with delegateEvents=true: attach ZERO event handlers (canvasFrameRef delegates via closest('[data-node-id]')).
  // - In Play Mode: attach handlers ONLY when this node actually hosts interactive widgets.
  const hasPlayPointerDown =
    interactive && Boolean(playState && (btnInteractable || sliderInteractable));
  const hasPlayPointerUp =
    interactive &&
    Boolean(
      playState &&
        (btnInteractable ||
          (toggleInteractable && toggleComp) ||
          dropdownInteractable ||
          playState.pressedNodeId === nodeId)
    );
  const hasPlayHover =
    interactive &&
    Boolean(
      playState && (btnInteractable || playState.hoveredNodeId === nodeId)
    );

  const onPointerDownProp = hasPlayPointerDown
    ? (e: React.PointerEvent<HTMLDivElement>) => {
        if (!playState) return;
        if (btnInteractable) {
          e.stopPropagation();
          playState.setPressedNodeId(nodeId);
        } else if (sliderInteractable) {
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          handleSliderPointer(e);
        }
      }
    : !interactive && !delegateEvents && onNodePointerDown
      ? (e: React.PointerEvent<HTMLDivElement>) => onNodePointerDown(e, nodeId)
      : undefined;

  const onPointerMoveProp =
    interactive && playState && sliderInteractable
      ? (e: React.PointerEvent<HTMLDivElement>) => {
          if (e.buttons === 1) handleSliderPointer(e);
        }
      : undefined;

  const onPointerUpProp = hasPlayPointerUp
    ? (e: React.PointerEvent<HTMLDivElement>) => {
        if (!playState) return;
        if (playState.pressedNodeId === nodeId) {
          playState.setPressedNodeId(null);
        }
        if (btnInteractable) {
          e.stopPropagation();
          playState.onButtonClick(nodeId);
        } else if (toggleInteractable && toggleComp) {
          e.stopPropagation();
          const cur = playState.toggles[nodeId] ?? toggleComp.isOn;
          playState.onToggleChange(nodeId, !cur);
        } else if (dropdownInteractable) {
          e.stopPropagation();
          playState.onToggleDropdownOpen(
            playState.openDropdownId === nodeId ? null : nodeId
          );
        }
      }
    : undefined;

  const onPointerEnterProp =
    interactive && playState && btnInteractable
      ? () => playState.setHoveredNodeId(nodeId)
      : undefined;

  const onPointerLeaveProp = hasPlayHover
    ? () => {
        if (playState && playState.hoveredNodeId === nodeId) {
          playState.setHoveredNodeId(null);
          playState.setPressedNodeId(null);
        }
      }
    : undefined;

  const onContextMenuProp =
    !interactive && !delegateEvents && onNodeContextMenu
      ? (e: React.MouseEvent<HTMLDivElement>) => onNodeContextMenu(e, nodeId)
      : undefined;

  const onDoubleClickProp =
    !interactive && !delegateEvents && onNodeDoubleClick
      ? (e: React.MouseEvent<HTMLDivElement>) => onNodeDoubleClick(e, nodeId)
      : undefined;

  const txtNeedsRichAssets = Boolean(
    txtComp &&
      txtComp.richText !== false &&
      (overrideText !== undefined ? overrideText : txtComp.text).includes('<')
  );

  return (
    <div
      data-node-id={nodeId}
      data-render-painted={paintSelf ? '1' : '0'}
      data-node-locked={effectivelyLocked ? '1' : undefined}
      style={style}
      onPointerDown={onPointerDownProp}
      onPointerMove={onPointerMoveProp}
      onPointerUp={onPointerUpProp}
      onPointerEnter={onPointerEnterProp}
      onPointerLeave={onPointerLeaveProp}
      onWheel={handleWheel}
      onContextMenu={onContextMenuProp}
      onDoubleClick={onDoubleClickProp}
    >
      {/* Image Component */}
      {paintSelf &&
        imgComp &&
        imgComp.type === 'Image' &&
        !(maskConfig && !maskConfig.showMaskGraphic) &&
        !(maskingShape && !maskingShape.showMaskGraphic) && (
          <ImageRenderer
            component={imgComp}
            sprite={spriteObj}
            width={dynamicWidth}
            height={dynamicHeight}
            referencePixelsPerUnit={referencePixelsPerUnit}
            overrideColor={effectiveImageColor}
            specialFx={specialFx}
            showSpecialFxPlaceholders={showSpecialFxPlaceholders}
          />
        )}

      {/* RawImage Component */}
      {paintSelf && rawImgComp && rawImgComp.type === 'RawImage' && (
        <RawImageRenderer
          component={rawImgComp}
          texture={rawTextureObj}
          width={dynamicWidth}
          height={dynamicHeight}
        />
      )}

      {/* TMP_Text Component */}
      {paintSelf && txtComp && txtComp.type === 'TMP_Text' && !hideForInputPlaceholder && (
        <TmpTextRenderer
          component={txtComp}
          font={fontObj}
          allFonts={txtNeedsRichAssets ? fonts : undefined}
          sprites={txtNeedsRichAssets ? sprites : undefined}
          tmpStyles={txtNeedsRichAssets ? tmpStyles : undefined}
          width={dynamicWidth}
          height={dynamicHeight}
          overrideText={overrideText}
        />
      )}

      {/* Children (exact Unity sibling render order; 9-slice SVG Mask / SoftMask when enabled) */}
      {(() => {
        const renderChild = (cid: string) => (
          <NodeRenderer
            key={cid}
            nodeId={cid}
            nodes={nodes}
            layout={layout}
            sprites={sprites}
            fonts={fonts}
            tmpStyles={tmpStyles}
            referencePixelsPerUnit={referencePixelsPerUnit}
            interactive={interactive}
            playState={playState}
            subtreeVersions={subtreeVersions}
            delegateEvents={delegateEvents}
            clipBounds={childClipBounds}
            parentBlocksRaycasts={effectiveBlocksRaycasts}
            parentInteractable={effectiveGroupInteractable}
            parentLocked={effectivelyLocked}
            editorHiddenNodeIds={editorHiddenNodeIds}
            renderScope={renderScope}
            showSpecialFxPlaceholders={showSpecialFxPlaceholders}
            onNodePointerDown={onNodePointerDown}
            onNodeDoubleClick={onNodeDoubleClick}
            onNodeContextMenu={onNodeContextMenu}
          />
        );

        if (
          maskConfig &&
          imgComp &&
          imgComp.type === 'Image' &&
          spriteObj?.url
        ) {
          // Collect direct child MaskingShapes for SoftMask
          const childMaskingShapes =
            maskConfig.kind === 'SoftMask'
              ? node.childrenIds
                  .map((cid) => {
                    const cn = nodes[cid];
                    const cr = layout[cid];
                    if (!cn || !cr || !cn.active || editorHiddenNodeIds?.has(cid))
                      return null;
                    const ms = resolveNodeMaskingShape(cn);
                    if (!ms) return null;
                    const cImg = cn.components.find(
                      (c): c is ImageComponent => c.type === 'Image' && c.enabled
                    );
                    if (!cImg) return null;
                    return {
                      node: cn,
                      shape: ms,
                      img: cImg,
                      sprite: cImg.spriteId ? sprites[cImg.spriteId] : undefined,
                      rect: cr,
                    };
                  })
                  .filter((x): x is NonNullable<typeof x> => Boolean(x))
              : undefined;

          // Split children into contiguous masked/unmasked groups to honor SoftMaskable.ignoreSelf
          // while preserving exact sibling z-order
          const runs: Array<{ masked: boolean; ids: string[] }> = [];
          for (const cid of node.childrenIds) {
            let childMasked = true;
            if (maskConfig.kind === 'SoftMask') {
              const smk = resolveNodeSoftMaskable(nodes[cid]);
              if (smk?.ignoreSelf) {
                childMasked = false;
              }
            }
            const last = runs[runs.length - 1];
            if (last && last.masked === childMasked) {
              last.ids.push(cid);
            } else {
              runs.push({ masked: childMasked, ids: [cid] });
            }
          }

          return runs.map((run, idx) =>
            run.masked ? (
              <MaskLayer
                key={`maskrun_${idx}`}
                config={maskConfig}
                imgComp={imgComp}
                sprite={spriteObj}
                width={dynamicWidth}
                height={dynamicHeight}
                referencePixelsPerUnit={referencePixelsPerUnit}
                maskingShapes={childMaskingShapes}
              >
                {run.ids.map(renderChild)}
              </MaskLayer>
            ) : (
              <React.Fragment key={`unmasked_${idx}`}>
                {run.ids.map(renderChild)}
              </React.Fragment>
            )
          );
        }

        return node.childrenIds.map(renderChild);
      })()}

      {/* Live editable overlay for TMP_InputField in Play Mode */}
      {interactive &&
        playState &&
        inputComp &&
        inputComp.type === 'TMP_InputField' &&
        inputInteractable &&
        effectiveBlocksRaycasts && (
          <input
            type={inputComp.contentType === 'Password' ? 'password' : 'text'}
            value={playState.inputs[nodeId] ?? inputComp.text}
            maxLength={
              inputComp.characterLimit > 0 ? inputComp.characterLimit : undefined
            }
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => playState.onInputChange(nodeId, e.target.value)}
            style={{ pointerEvents: 'auto' }}
            className="absolute inset-0 w-full h-full opacity-0 cursor-text"
            aria-label={node.name}
          />
        )}

      {/* Live dropdown option menu for TMP_Dropdown in Play Mode */}
      {interactive &&
        playState &&
        dropdownComp &&
        dropdownComp.type === 'TMP_Dropdown' &&
        playState.openDropdownId === nodeId && (
          <div
            onPointerUp={(e) => e.stopPropagation()}
            className="absolute left-0 right-0 top-full mt-1 rounded-md bg-[#1f2432] border border-zinc-600 shadow-2xl overflow-hidden"
            style={{ zIndex: 30000, pointerEvents: 'auto' }}
          >
            {dropdownComp.options.map((opt, idx) => {
              const active =
                (playState.dropdowns[nodeId] ?? dropdownComp.value) === idx;
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    playState.onDropdownChange(nodeId, idx);
                    playState.onToggleDropdownOpen(null);
                  }}
                  className={`w-full text-left px-3 py-2 text-[22px] flex items-center justify-between cursor-pointer ${
                    active
                      ? 'bg-blue-600/40 text-white font-semibold'
                      : 'text-zinc-200 hover:bg-zinc-700/60'
                  }`}
                >
                  <span>{opt.text}</span>
                  {active && <span>✓</span>}
                </button>
              );
            })}
          </div>
        )}
    </div>
  );
};

function areClipBoundsEqual(
  a: CanvasClipBounds | undefined,
  b: CanvasClipBounds | undefined
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.minX === b.minX &&
    a.minY === b.minY &&
    a.maxX === b.maxX &&
    a.maxY === b.maxY
  );
}

function areNodeRendererPropsEqual(
  prev: NodeRendererProps,
  next: NodeRendererProps
): boolean {
  if (
    prev.nodeId !== next.nodeId ||
    prev.referencePixelsPerUnit !== next.referencePixelsPerUnit ||
    prev.interactive !== next.interactive ||
    prev.playState !== next.playState ||
    prev.delegateEvents !== next.delegateEvents ||
    prev.parentBlocksRaycasts !== next.parentBlocksRaycasts ||
    prev.parentInteractable !== next.parentInteractable ||
    prev.parentLocked !== next.parentLocked ||
    prev.editorHiddenNodeIds !== next.editorHiddenNodeIds ||
    prev.renderScope !== next.renderScope ||
    prev.showSpecialFxPlaceholders !== next.showSpecialFxPlaceholders ||
    !areClipBoundsEqual(prev.clipBounds, next.clipBounds)
  ) {
    return false;
  }

  // When event delegation is active, ignore callback identity changes (handlers aren't bound per node)
  if (
    !next.delegateEvents &&
    (prev.onNodePointerDown !== next.onNodePointerDown ||
      prev.onNodeDoubleClick !== next.onNodeDoubleClick ||
      prev.onNodeContextMenu !== next.onNodeContextMenu)
  ) {
    return false;
  }

  // O(1) subtree version check: skips entire untouched subtrees even when root `nodes`/`layout` refs changed!
  if (prev.subtreeVersions && next.subtreeVersions) {
    const pv = prev.subtreeVersions[prev.nodeId];
    const nv = next.subtreeVersions[next.nodeId];
    if (pv !== undefined && pv === nv) {
      return true;
    }
  }

  return (
    prev.nodes === next.nodes &&
    prev.layout === next.layout &&
    prev.sprites === next.sprites &&
    prev.fonts === next.fonts &&
    prev.tmpStyles === next.tmpStyles
  );
}

export const NodeRenderer = React.memo(
  NodeRendererInner,
  areNodeRendererPropsEqual
);
