import {
  AspectRatioFitterComponent,
  ButtonComponent,
  CanvasComponent,
  CanvasGroupComponent,
  CanvasRendererComponent,
  CanvasScalerConfig,
  ColorBlockData,
  ContentSizeFitterComponent,
  DevicePreset,
  FeatureGroup,
  GraphicRaycasterComponent,
  GridLayoutGroupComponent,
  HorizontalLayoutGroupComponent,
  ImageComponent,
  LayoutElementComponent,
  MaskComponent,
  MaskingShapeComponent,
  RawImageComponent,
  RectMask2DComponent,
  RectTransformData,
  RGBA,
  SCHEMA_VERSION,
  ScreenDocument,
  ScreenKind,
  ScrollbarComponent,
  ScrollRectComponent,
  SliderComponent,
  SoftMaskableComponent,
  SoftMaskComponent,
  SpriteStateData,
  TmpDropdownComponent,
  TmpInputFieldComponent,
  TmpTextComponent,
  ToggleComponent,
  ToggleGroupComponent,
  UIComponent,
  UIComponentType,
  UINode,
  UIStudioProject,
  VerticalLayoutGroupComponent,
} from './types.js';

let idCounter = 0;

export function createId(prefix = 'id'): string {
  idCounter = (idCounter + 1) % 100000;
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${idCounter.toString(36)}_${rand}`;
}

export const DEFAULT_CANVAS_CONFIG: CanvasScalerConfig = {
  renderMode: 'ScreenSpaceOverlay',
  pixelPerfect: false,
  sortingOrder: 0,
  targetDisplay: 0,
  planeDistance: 100,
  uiScaleMode: 'ScaleWithScreenSize',
  scaleFactor: 1,
  referenceResolution: { x: 1080, y: 2160 },
  screenMatchMode: 'Expand',
  matchWidthOrHeight: 0,
  physicalUnit: 'Points',
  fallbackScreenDPI: 96,
  defaultSpriteDPI: 96,
  referencePixelsPerUnit: 100,
};

export const DEFAULT_DEVICE_PRESETS: DevicePreset[] = [
  {
    id: 'mobile-tall',
    name: 'Mobile Tall (1080×2160)',
    width: 1080,
    height: 2160,
    dpi: 420,
    category: 'mobile',
  },
  {
    id: 'iphone-16',
    name: 'iPhone 16 (1179×2556)',
    width: 1179,
    height: 2556,
    dpi: 460,
    category: 'mobile',
  },
  {
    id: 'iphone-se',
    name: 'iPhone SE (750×1334)',
    width: 750,
    height: 1334,
    dpi: 326,
    category: 'mobile',
  },
  {
    id: 'galaxy-s24',
    name: 'Galaxy S24 (1080×2340)',
    width: 1080,
    height: 2340,
    dpi: 416,
    category: 'mobile',
  },
  {
    id: 'ipad-portrait',
    name: 'iPad Portrait (1536×2048)',
    width: 1536,
    height: 2048,
    dpi: 264,
    category: 'tablet',
  },
  {
    id: 'hd-landscape',
    name: '16:9 Landscape (1920×1080)',
    width: 1920,
    height: 1080,
    dpi: 96,
    category: 'desktop',
  },
];

/**
 * Curated catalog of real-world device sizes and aspect ratios available in
 * the Screen Sizes & Aspect Ratios configurator.
 */
export const EXTENDED_DEVICE_PRESETS: DevicePreset[] = [
  ...DEFAULT_DEVICE_PRESETS,
  // Mobile (Portrait & Landscape)
  {
    id: 'mobile-9-16',
    name: 'Mobile 9:16 Standard (1080×1920)',
    width: 1080,
    height: 1920,
    dpi: 401,
    category: 'mobile',
  },
  {
    id: 'iphone-16-pro-max',
    name: 'iPhone 16 Pro Max (1320×2868)',
    width: 1320,
    height: 2868,
    dpi: 460,
    category: 'mobile',
  },
  {
    id: 'android-20-9',
    name: 'Android 20:9 Tall (1080×2400)',
    width: 1080,
    height: 2400,
    dpi: 405,
    category: 'mobile',
  },
  {
    id: 'mobile-landscape-16-9',
    name: 'Mobile Landscape 16:9 (1920×1080)',
    width: 1920,
    height: 1080,
    dpi: 401,
    category: 'mobile',
  },
  {
    id: 'mobile-landscape-19-5-9',
    name: 'Mobile Landscape 19.5:9 (2556×1179)',
    width: 2556,
    height: 1179,
    dpi: 460,
    category: 'mobile',
  },
  {
    id: 'mobile-landscape-20-9',
    name: 'Mobile Landscape 20:9 (2400×1080)',
    width: 2400,
    height: 1080,
    dpi: 405,
    category: 'mobile',
  },
  // Tablet & Foldables
  {
    id: 'ipad-landscape',
    name: 'iPad Landscape 4:3 (2048×1536)',
    width: 2048,
    height: 1536,
    dpi: 264,
    category: 'tablet',
  },
  {
    id: 'ipad-pro-13-portrait',
    name: 'iPad Pro 12.9" Portrait (2048×2732)',
    width: 2048,
    height: 2732,
    dpi: 264,
    category: 'tablet',
  },
  {
    id: 'ipad-pro-13-landscape',
    name: 'iPad Pro 12.9" Landscape (2732×2048)',
    width: 2732,
    height: 2048,
    dpi: 264,
    category: 'tablet',
  },
  {
    id: 'galaxy-z-fold-inner',
    name: 'Foldable Inner ~5:6 (1812×2176)',
    width: 1812,
    height: 2176,
    dpi: 373,
    category: 'tablet',
  },
  {
    id: 'android-tablet-16-10',
    name: 'Android Tablet 16:10 (2560×1600)',
    width: 2560,
    height: 1600,
    dpi: 266,
    category: 'tablet',
  },
  // Desktop & Handheld Consoles
  {
    id: 'hd-720p',
    name: 'HD 720p 16:9 (1280×720)',
    width: 1280,
    height: 720,
    dpi: 96,
    category: 'desktop',
  },
  {
    id: 'steam-deck',
    name: 'Steam Deck 16:10 (1280×800)',
    width: 1280,
    height: 800,
    dpi: 215,
    category: 'desktop',
  },
  {
    id: 'desktop-16-10',
    name: 'Desktop 16:10 WUXGA (1920×1200)',
    width: 1920,
    height: 1200,
    dpi: 110,
    category: 'desktop',
  },
  {
    id: 'qhd-1440p',
    name: 'QHD 1440p 16:9 (2560×1440)',
    width: 2560,
    height: 1440,
    dpi: 109,
    category: 'desktop',
  },
  {
    id: 'ultrawide-21-9',
    name: 'Ultrawide 21:9 (2560×1080)',
    width: 2560,
    height: 1080,
    dpi: 96,
    category: 'desktop',
  },
  {
    id: 'uwqhd-21-9',
    name: 'UWQHD 21:9 (3440×1440)',
    width: 3440,
    height: 1440,
    dpi: 110,
    category: 'desktop',
  },
  {
    id: 'super-ultrawide-32-9',
    name: 'Super Ultrawide 32:9 (3840×1080)',
    width: 3840,
    height: 1080,
    dpi: 96,
    category: 'desktop',
  },
  {
    id: 'uhd-4k',
    name: '4K UHD 16:9 (3840×2160)',
    width: 3840,
    height: 2160,
    dpi: 163,
    category: 'desktop',
  },
  // Aspect Ratios (Pure / Custom)
  {
    id: 'aspect-1-1',
    name: 'Square 1:1 (1080×1080)',
    width: 1080,
    height: 1080,
    dpi: 96,
    category: 'custom',
  },
  {
    id: 'aspect-4-3',
    name: 'Classic 4:3 (1600×1200)',
    width: 1600,
    height: 1200,
    dpi: 96,
    category: 'custom',
  },
  {
    id: 'aspect-3-4',
    name: 'Portrait 3:4 (1200×1600)',
    width: 1200,
    height: 1600,
    dpi: 96,
    category: 'custom',
  },
  {
    id: 'aspect-5-4',
    name: 'Monitor 5:4 (1280×1024)',
    width: 1280,
    height: 1024,
    dpi: 96,
    category: 'custom',
  },
  {
    id: 'aspect-21-9-cinema',
    name: 'Cinema 21:9 (2520×1080)',
    width: 2520,
    height: 1080,
    dpi: 96,
    category: 'custom',
  },
];

const KNOWN_ASPECT_RATIOS: ReadonlyArray<{ label: string; value: number }> = [
  { label: '1:1', value: 1 },
  { label: '4:3', value: 4 / 3 },
  { label: '3:4', value: 3 / 4 },
  { label: '5:4', value: 5 / 4 },
  { label: '4:5', value: 4 / 5 },
  { label: '3:2', value: 3 / 2 },
  { label: '2:3', value: 2 / 3 },
  { label: '16:10', value: 16 / 10 },
  { label: '10:16', value: 10 / 16 },
  { label: '16:9', value: 16 / 9 },
  { label: '9:16', value: 9 / 16 },
  { label: '18:9', value: 2 },
  { label: '9:18', value: 0.5 },
  { label: '19.5:9', value: 19.5 / 9 },
  { label: '9:19.5', value: 9 / 19.5 },
  { label: '20:9', value: 20 / 9 },
  { label: '9:20', value: 9 / 20 },
  { label: '21:9', value: 21 / 9 },
  { label: '21:9', value: 64 / 27 },
  { label: '21:9', value: 43 / 18 },
  { label: '9:21', value: 9 / 21 },
  { label: '9:21', value: 27 / 64 },
  { label: '9:21', value: 18 / 43 },
  { label: '32:9', value: 32 / 9 },
  { label: '9:32', value: 9 / 32 },
];

function gcdInt(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

/**
 * Formats a human-readable aspect ratio label (e.g. "16:9", "19.5:9", "21:9", "4:3")
 * for any positive width and height.
 */
export function formatAspectRatio(width: number, height: number): string {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return '—';
  }
  const ratio = width / height;
  for (const known of KNOWN_ASPECT_RATIOS) {
    if (Math.abs(ratio - known.value) / known.value <= 0.015) {
      return known.label;
    }
  }
  const wInt = Math.round(width);
  const hInt = Math.round(height);
  const g = gcdInt(wInt, hInt);
  const rw = wInt / g;
  const rh = hInt / g;
  if (rw <= 32 && rh <= 32) {
    return `${rw}:${rh}`;
  }
  if (ratio >= 1) {
    return `${ratio.toFixed(2)}:1`;
  }
  return `1:${(1 / ratio).toFixed(2)}`;
}

export const WHITE: RGBA = { r: 1, g: 1, b: 1, a: 1 };
export const BLACK: RGBA = { r: 0, g: 0, b: 0, a: 1 };

export function createDefaultColorBlock(): ColorBlockData {
  return {
    normalColor: { r: 1, g: 1, b: 1, a: 1 },
    highlightedColor: { r: 0.96, g: 0.96, b: 0.96, a: 1 },
    pressedColor: { r: 0.78, g: 0.78, b: 0.78, a: 1 },
    selectedColor: { r: 0.96, g: 0.96, b: 0.96, a: 1 },
    disabledColor: { r: 0.78, g: 0.78, b: 0.78, a: 0.5 },
    colorMultiplier: 1,
    fadeDuration: 0.1,
  };
}

export function createDefaultSpriteState(): SpriteStateData {
  return {
    highlightedSpriteId: null,
    pressedSpriteId: null,
    selectedSpriteId: null,
    disabledSpriteId: null,
  };
}

export function createRectTransform(
  partial: Partial<RectTransformData> = {}
): RectTransformData {
  return {
    anchorMin: partial.anchorMin ?? { x: 0.5, y: 0.5 },
    anchorMax: partial.anchorMax ?? { x: 0.5, y: 0.5 },
    anchoredPosition: partial.anchoredPosition ?? { x: 0, y: 0 },
    sizeDelta: partial.sizeDelta ?? { x: 200, y: 200 },
    pivot: partial.pivot ?? { x: 0.5, y: 0.5 },
    rotationZ: partial.rotationZ ?? 0,
    scale: partial.scale ?? { x: 1, y: 1 },
  };
}

export function createStretchFullRectTransform(): RectTransformData {
  return {
    anchorMin: { x: 0, y: 0 },
    anchorMax: { x: 1, y: 1 },
    anchoredPosition: { x: 0, y: 0 },
    sizeDelta: { x: 0, y: 0 },
    pivot: { x: 0.5, y: 0.5 },
    rotationZ: 0,
    scale: { x: 1, y: 1 },
  };
}

export function createDefaultComponent(type: UIComponentType): UIComponent {
  switch (type) {
    case 'Image':
      return {
        type: 'Image',
        enabled: true,
        spriteId: null,
        color: { r: 1, g: 1, b: 1, a: 1 },
        imageType: 'Simple',
        preserveAspect: false,
        fillCenter: true,
        pixelsPerUnitMultiplier: 1,
        fillMethod: 'Horizontal',
        fillOrigin: 0,
        fillAmount: 1,
        fillClockwise: true,
        raycastTarget: true,
        maskable: true,
      } satisfies ImageComponent;

    case 'RawImage':
      return {
        type: 'RawImage',
        enabled: true,
        textureId: null,
        color: { r: 1, g: 1, b: 1, a: 1 },
        uvRect: { x: 0, y: 0, width: 1, height: 1 },
        raycastTarget: true,
        maskable: true,
      } satisfies RawImageComponent;

    case 'TMP_Text':
      return {
        type: 'TMP_Text',
        enabled: true,
        text: 'New Text',
        fontId: null,
        fontSize: 36,
        fontStyle: {
          bold: false,
          italic: false,
          underline: false,
          strikethrough: false,
          upperCase: false,
          lowerCase: false,
          smallCaps: false,
        },
        color: { r: 1, g: 1, b: 1, a: 1 },
        horizontalAlignment: 'Center',
        verticalAlignment: 'Middle',
        wordWrapping: true,
        overflowMode: 'Overflow',
        characterSpacing: 0,
        lineSpacing: 0,
        autoSize: false,
        fontSizeMin: 18,
        fontSizeMax: 72,
        outlineWidth: 0,
        outlineColor: { r: 0, g: 0, b: 0, a: 1 },
        richText: true,
        raycastTarget: false,
      } satisfies TmpTextComponent;

    case 'Button':
      return {
        type: 'Button',
        enabled: true,
        interactable: true,
        transition: 'ColorTint',
        targetGraphicNodeId: null,
        colors: createDefaultColorBlock(),
        spriteState: createDefaultSpriteState(),
      } satisfies ButtonComponent;

    case 'Toggle':
      return {
        type: 'Toggle',
        enabled: true,
        interactable: true,
        isOn: true,
        transition: 'ColorTint',
        targetGraphicNodeId: null,
        graphicNodeId: null,
        colors: createDefaultColorBlock(),
        spriteState: createDefaultSpriteState(),
        toggleGroupNodeId: null,
      } satisfies ToggleComponent;

    case 'ToggleGroup':
      return {
        type: 'ToggleGroup',
        enabled: true,
        allowSwitchOff: false,
      } satisfies ToggleGroupComponent;

    case 'TMP_Dropdown':
      return {
        type: 'TMP_Dropdown',
        enabled: true,
        interactable: true,
        templateNodeId: null,
        captionTextNodeId: null,
        captionImageNodeId: null,
        itemTextNodeId: null,
        itemImageNodeId: null,
        value: 0,
        options: [
          { text: 'Option A', imageId: null },
          { text: 'Option B', imageId: null },
          { text: 'Option C', imageId: null },
        ],
        alphaFadeSpeed: 0.15,
        transition: 'ColorTint',
        targetGraphicNodeId: null,
        colors: createDefaultColorBlock(),
        spriteState: createDefaultSpriteState(),
      } satisfies TmpDropdownComponent;

    case 'Slider':
      return {
        type: 'Slider',
        enabled: true,
        interactable: true,
        direction: 'LeftToRight',
        minValue: 0,
        maxValue: 1,
        value: 0.6,
        wholeNumbers: false,
        fillRectNodeId: null,
        handleRectNodeId: null,
        transition: 'ColorTint',
        targetGraphicNodeId: null,
        colors: createDefaultColorBlock(),
        spriteState: createDefaultSpriteState(),
      } satisfies SliderComponent;

    case 'TMP_InputField':
      return {
        type: 'TMP_InputField',
        enabled: true,
        interactable: true,
        text: '',
        placeholderNodeId: null,
        textComponentNodeId: null,
        contentType: 'Standard',
        lineType: 'SingleLine',
        characterLimit: 0,
        caretColor: { r: 1, g: 1, b: 1, a: 1 },
        selectionColor: { r: 0.35, g: 0.65, b: 1, a: 0.45 },
      } satisfies TmpInputFieldComponent;

    case 'Scrollbar':
      return {
        type: 'Scrollbar',
        enabled: true,
        interactable: true,
        handleRectNodeId: null,
        direction: 'BottomToTop',
        value: 0,
        size: 0.2,
        numberOfSteps: 0,
        transition: 'ColorTint',
        targetGraphicNodeId: null,
        colors: createDefaultColorBlock(),
        spriteState: createDefaultSpriteState(),
      } satisfies ScrollbarComponent;

    case 'ScrollRect':
      return {
        type: 'ScrollRect',
        enabled: true,
        contentNodeId: null,
        viewportNodeId: null,
        horizontal: false,
        vertical: true,
        movementType: 'Elastic',
        elasticity: 0.1,
        inertia: true,
        decelerationRate: 0.135,
        scrollSensitivity: 1,
        horizontalScrollbarNodeId: null,
        verticalScrollbarNodeId: null,
      } satisfies ScrollRectComponent;

    case 'RectMask2D':
      return {
        type: 'RectMask2D',
        enabled: true,
        padding: { left: 0, bottom: 0, right: 0, top: 0 },
        softness: { x: 0, y: 0 },
      } satisfies RectMask2DComponent;

    case 'Mask':
      return {
        type: 'Mask',
        enabled: true,
        showMaskGraphic: true,
      } satisfies MaskComponent;

    case 'SoftMask':
      return {
        type: 'SoftMask',
        enabled: true,
        showMaskGraphic: true,
        maskingMode: 'SoftMasking',
        softnessRange: { min: 0, max: 1 },
        downSamplingRate: 'x1',
        antiAliasingThreshold: 0,
        alphaHitTest: false,
      } satisfies SoftMaskComponent;

    case 'SoftMaskable':
      return {
        type: 'SoftMaskable',
        enabled: true,
        ignoreSelf: false,
        ignoreChildren: false,
        power: 1,
      } satisfies SoftMaskableComponent;

    case 'MaskingShape':
      return {
        type: 'MaskingShape',
        enabled: true,
        maskingMethod: 'Additive',
        showMaskGraphic: false,
        softnessRange: { min: 0, max: 1 },
        antiAliasingThreshold: 0,
        alphaHitTest: false,
        raycastMethod: 'Auto',
      } satisfies MaskingShapeComponent;

    case 'CanvasGroup':
      return {
        type: 'CanvasGroup',
        enabled: true,
        alpha: 1,
        interactable: true,
        blocksRaycasts: true,
        ignoreParentGroups: false,
      } satisfies CanvasGroupComponent;

    case 'CanvasRenderer':
      return {
        type: 'CanvasRenderer',
        enabled: true,
        cullTransparentMesh: true,
      } satisfies CanvasRendererComponent;

    case 'Canvas':
      return {
        type: 'Canvas',
        enabled: true,
        overrideSorting: true,
        sortingOrder: 10,
        sortingLayerName: 'Default',
        overridePixelPerfect: false,
        pixelPerfect: false,
      } satisfies CanvasComponent;

    case 'GraphicRaycaster':
      return {
        type: 'GraphicRaycaster',
        enabled: true,
        ignoreReversedGraphics: true,
        blockingObjects: 'None',
      } satisfies GraphicRaycasterComponent;

    case 'HorizontalLayoutGroup':
      return {
        type: 'HorizontalLayoutGroup',
        enabled: true,
        padding: { left: 16, right: 16, top: 16, bottom: 16 },
        spacing: 16,
        childAlignment: 'MiddleLeft',
        reverseArrangement: false,
        childControlWidth: true,
        childControlHeight: true,
        childScaleWidth: false,
        childScaleHeight: false,
        childForceExpandWidth: true,
        childForceExpandHeight: true,
      } satisfies HorizontalLayoutGroupComponent;

    case 'VerticalLayoutGroup':
      return {
        type: 'VerticalLayoutGroup',
        enabled: true,
        padding: { left: 16, right: 16, top: 16, bottom: 16 },
        spacing: 16,
        childAlignment: 'UpperCenter',
        reverseArrangement: false,
        childControlWidth: true,
        childControlHeight: true,
        childScaleWidth: false,
        childScaleHeight: false,
        childForceExpandWidth: true,
        childForceExpandHeight: false,
      } satisfies VerticalLayoutGroupComponent;

    case 'GridLayoutGroup':
      return {
        type: 'GridLayoutGroup',
        enabled: true,
        padding: { left: 16, right: 16, top: 16, bottom: 16 },
        cellSize: { x: 180, y: 180 },
        spacing: { x: 16, y: 16 },
        startCorner: 'UpperLeft',
        startAxis: 'Horizontal',
        childAlignment: 'UpperLeft',
        constraint: 'Flexible',
        constraintCount: 2,
      } satisfies GridLayoutGroupComponent;

    case 'LayoutElement':
      return {
        type: 'LayoutElement',
        enabled: true,
        ignoreLayout: false,
        minWidth: -1,
        minHeight: -1,
        preferredWidth: -1,
        preferredHeight: -1,
        flexibleWidth: -1,
        flexibleHeight: -1,
        layoutPriority: 1,
      } satisfies LayoutElementComponent;

    case 'ContentSizeFitter':
      return {
        type: 'ContentSizeFitter',
        enabled: true,
        horizontalFit: 'Unconstrained',
        verticalFit: 'PreferredSize',
      } satisfies ContentSizeFitterComponent;

    case 'AspectRatioFitter':
      return {
        type: 'AspectRatioFitter',
        enabled: true,
        aspectMode: 'WidthControlsHeight',
        aspectRatio: 1,
      } satisfies AspectRatioFitterComponent;
  }
}

export function createNode(
  name: string,
  parentId: string | null,
  rectTransform?: Partial<RectTransformData>,
  components: UIComponent[] = [],
  id = createId('node')
): UINode {
  return {
    id,
    name,
    active: true,
    parentId,
    childrenIds: [],
    rectTransform: createRectTransform(rectTransform),
    components,
  };
}

/**
 * Creates a complete Unity-style widget subtree (Button, Toggle, Slider,
 * TMP_InputField, ScrollRect, Image, TMP_Text, or empty Panel).
 */
export function createWidgetSubtree(
  widget:
    | 'Empty'
    | 'Image'
    | 'RawImage'
    | 'TMP_Text'
    | 'Button'
    | 'Toggle'
    | 'ToggleGroup'
    | 'Slider'
    | 'TMP_InputField'
    | 'TMP_Dropdown'
    | 'ScrollRect'
    | 'Mask'
    | 'Canvas'
    | 'HorizontalLayout'
    | 'VerticalLayout'
    | 'GridLayout',
  parentId: string,
  position: { x: number; y: number } = { x: 0, y: 0 }
): { rootId: string; nodes: UINode[] } {
  if (widget === 'Mask') {
    const maskId = createId('mask');
    const contentId = createId('mask_cnt');
    const maskImg = createDefaultComponent('Image') as ImageComponent;
    maskImg.color = { r: 0.16, g: 0.22, b: 0.34, a: 1 };
    const maskComp = createDefaultComponent('Mask') as MaskComponent;
    const cr = createDefaultComponent('CanvasRenderer') as CanvasRendererComponent;
    const maskNode = createNode(
      'Mask',
      parentId,
      { anchoredPosition: position, sizeDelta: { x: 260, y: 260 } },
      [cr, maskImg, maskComp],
      maskId
    );
    maskNode.childrenIds = [contentId];

    const childImg = createDefaultComponent('Image') as ImageComponent;
    childImg.color = { r: 0.36, g: 0.62, b: 0.98, a: 1 };
    const childCr = createDefaultComponent('CanvasRenderer') as CanvasRendererComponent;
    const childNode = createNode(
      'MaskedContent',
      maskId,
      { anchoredPosition: { x: 32, y: -24 }, sizeDelta: { x: 260, y: 260 } },
      [childCr, childImg],
      contentId
    );
    return { rootId: maskId, nodes: [maskNode, childNode] };
  }

  if (widget === 'RawImage') {
    const raw = createDefaultComponent('RawImage') as RawImageComponent;
    raw.color = { r: 0.25, g: 0.32, b: 0.44, a: 1 };
    const n = createNode(
      'RawImage',
      parentId,
      { anchoredPosition: position, sizeDelta: { x: 260, y: 260 } },
      [raw]
    );
    return { rootId: n.id, nodes: [n] };
  }

  if (widget === 'ToggleGroup') {
    const groupId = createId('tgrp');
    const tg = createDefaultComponent('ToggleGroup') as ToggleGroupComponent;
    const groupNode = createNode(
      'ToggleGroup',
      parentId,
      { anchoredPosition: position, sizeDelta: { x: 360, y: 160 } },
      [tg],
      groupId
    );
    const t1 = createWidgetSubtree('Toggle', groupId, { x: 0, y: 36 });
    const t2 = createWidgetSubtree('Toggle', groupId, { x: 0, y: -36 });
    const tc1 = t1.nodes[0].components.find((c) => c.type === 'Toggle') as ToggleComponent | undefined;
    const tc2 = t2.nodes[0].components.find((c) => c.type === 'Toggle') as ToggleComponent | undefined;
    if (tc1) {
      tc1.toggleGroupNodeId = groupId;
      tc1.isOn = true;
    }
    if (tc2) {
      tc2.toggleGroupNodeId = groupId;
      tc2.isOn = false;
    }
    groupNode.childrenIds = [t1.rootId, t2.rootId];
    return { rootId: groupId, nodes: [groupNode, ...t1.nodes, ...t2.nodes] };
  }

  if (widget === 'TMP_Dropdown') {
    const rootId = createId('dd');
    const labelId = createId('dd_lbl');
    const arrowId = createId('dd_arr');
    const tplId = createId('dd_tpl');
    const vpId = createId('dd_vp');
    const contentId = createId('dd_cnt');
    const itemId = createId('dd_itm');
    const itemBgId = createId('dd_ibg');
    const itemChkId = createId('dd_ichk');
    const itemLblId = createId('dd_ilbl');

    const bg = createDefaultComponent('Image') as ImageComponent;
    bg.color = { r: 0.16, g: 0.2, b: 0.29, a: 1 };
    const dd = createDefaultComponent('TMP_Dropdown') as TmpDropdownComponent;
    dd.targetGraphicNodeId = rootId;
    dd.templateNodeId = tplId;
    dd.captionTextNodeId = labelId;
    dd.itemTextNodeId = itemLblId;

    const root = createNode(
      'Dropdown (TMP)',
      parentId,
      { anchoredPosition: position, sizeDelta: { x: 420, y: 88 } },
      [bg, dd],
      rootId
    );
    root.childrenIds = [labelId, arrowId, tplId];

    const capTxt = createDefaultComponent('TMP_Text') as TmpTextComponent;
    capTxt.text = 'Option A';
    capTxt.fontSize = 32;
    capTxt.horizontalAlignment = 'Left';
    const label = createNode(
      'Label',
      rootId,
      {
        anchorMin: { x: 0, y: 0 },
        anchorMax: { x: 1, y: 1 },
        anchoredPosition: { x: -12, y: 0 },
        sizeDelta: { x: -72, y: -16 },
        pivot: { x: 0.5, y: 0.5 },
      },
      [capTxt],
      labelId
    );

    const arrTxt = createDefaultComponent('TMP_Text') as TmpTextComponent;
    arrTxt.text = '▼';
    arrTxt.fontSize = 24;
    const arrow = createNode(
      'Arrow',
      rootId,
      {
        anchorMin: { x: 1, y: 0.5 },
        anchorMax: { x: 1, y: 0.5 },
        anchoredPosition: { x: -32, y: 0 },
        sizeDelta: { x: 36, y: 36 },
        pivot: { x: 0.5, y: 0.5 },
      },
      [arrTxt],
      arrowId
    );

    const tplBg = createDefaultComponent('Image') as ImageComponent;
    tplBg.color = { r: 0.12, g: 0.15, b: 0.22, a: 1 };
    const tplScroll = createDefaultComponent('ScrollRect') as ScrollRectComponent;
    tplScroll.contentNodeId = contentId;
    tplScroll.viewportNodeId = vpId;
    tplScroll.movementType = 'Clamped';
    const tpl = createNode(
      'Template',
      rootId,
      {
        anchorMin: { x: 0, y: 0 },
        anchorMax: { x: 1, y: 0 },
        pivot: { x: 0.5, y: 1 },
        anchoredPosition: { x: 0, y: -4 },
        sizeDelta: { x: 0, y: 240 },
      },
      [tplBg, tplScroll],
      tplId
    );
    tpl.active = false;
    tpl.childrenIds = [vpId];

    const vpMask = createDefaultComponent('RectMask2D') as RectMask2DComponent;
    const vp = createNode(
      'Viewport',
      tplId,
      createStretchFullRectTransform(),
      [vpMask],
      vpId
    );
    vp.childrenIds = [contentId];

    const content = createNode(
      'Content',
      vpId,
      {
        anchorMin: { x: 0, y: 1 },
        anchorMax: { x: 1, y: 1 },
        pivot: { x: 0.5, y: 1 },
        anchoredPosition: { x: 0, y: 0 },
        sizeDelta: { x: 0, y: 72 },
      },
      [],
      contentId
    );
    content.childrenIds = [itemId];

    const itemTgl = createDefaultComponent('Toggle') as ToggleComponent;
    itemTgl.targetGraphicNodeId = itemBgId;
    itemTgl.graphicNodeId = itemChkId;
    const item = createNode(
      'Item',
      contentId,
      {
        anchorMin: { x: 0, y: 0.5 },
        anchorMax: { x: 1, y: 0.5 },
        pivot: { x: 0.5, y: 0.5 },
        anchoredPosition: { x: 0, y: 0 },
        sizeDelta: { x: 0, y: 72 },
      },
      [itemTgl],
      itemId
    );
    item.childrenIds = [itemBgId, itemChkId, itemLblId];

    const itemBgImg = createDefaultComponent('Image') as ImageComponent;
    itemBgImg.color = { r: 0.18, g: 0.22, b: 0.31, a: 1 };
    const itemBg = createNode(
      'Item Background',
      itemId,
      createStretchFullRectTransform(),
      [itemBgImg],
      itemBgId
    );

    const itemChkImg = createDefaultComponent('Image') as ImageComponent;
    itemChkImg.color = { r: 0.25, g: 0.78, b: 0.55, a: 1 };
    const itemChk = createNode(
      'Item Checkmark',
      itemId,
      {
        anchorMin: { x: 0, y: 0.5 },
        anchorMax: { x: 0, y: 0.5 },
        pivot: { x: 0, y: 0.5 },
        anchoredPosition: { x: 16, y: 0 },
        sizeDelta: { x: 28, y: 28 },
      },
      [itemChkImg],
      itemChkId
    );

    const itemTxt = createDefaultComponent('TMP_Text') as TmpTextComponent;
    itemTxt.text = 'Option A';
    itemTxt.fontSize = 30;
    itemTxt.horizontalAlignment = 'Left';
    const itemLbl = createNode(
      'Item Label',
      itemId,
      {
        anchorMin: { x: 0, y: 0 },
        anchorMax: { x: 1, y: 1 },
        anchoredPosition: { x: 18, y: 0 },
        sizeDelta: { x: -64, y: -8 },
        pivot: { x: 0.5, y: 0.5 },
      },
      [itemTxt],
      itemLblId
    );

    return {
      rootId,
      nodes: [root, label, arrow, tpl, vp, content, item, itemBg, itemChk, itemLbl],
    };
  }

  if (widget === 'Canvas') {
    const canvasComp = createDefaultComponent('Canvas') as CanvasComponent;
    const raycaster = createDefaultComponent('GraphicRaycaster') as GraphicRaycasterComponent;
    const n = createNode(
      'SubCanvas (Overlay)',
      parentId,
      { anchoredPosition: position, sizeDelta: { x: 400, y: 240 } },
      [canvasComp, raycaster]
    );
    return { rootId: n.id, nodes: [n] };
  }
  if (
    widget === 'HorizontalLayout' ||
    widget === 'VerticalLayout' ||
    widget === 'GridLayout'
  ) {
    const rootId = createId('lay');
    const bg = createDefaultComponent('Image') as ImageComponent;
    bg.color = { r: 0.14, g: 0.17, b: 0.24, a: 0.9 };
    const layoutComp = createDefaultComponent(
      widget === 'HorizontalLayout'
        ? 'HorizontalLayoutGroup'
        : widget === 'VerticalLayout'
          ? 'VerticalLayoutGroup'
          : 'GridLayoutGroup'
    );
    const rootSize =
      widget === 'HorizontalLayout'
        ? { x: 720, y: 180 }
        : widget === 'VerticalLayout'
          ? { x: 520, y: 540 }
          : { x: 640, y: 440 };

    const rootName =
      widget === 'HorizontalLayout'
        ? 'Horizontal Layout'
        : widget === 'VerticalLayout'
          ? 'Vertical Layout'
          : 'Grid Layout';

    const root = createNode(
      rootName,
      parentId,
      { anchoredPosition: position, sizeDelta: rootSize },
      [bg, layoutComp],
      rootId
    );

    const sampleCount = widget === 'GridLayout' ? 6 : 3;
    const itemNodes: UINode[] = [];
    for (let i = 0; i < sampleCount; i++) {
      const itemId = createId('item');
      const itemImg = createDefaultComponent('Image') as ImageComponent;
      itemImg.color = {
        r: 0.22 + i * 0.04,
        g: 0.36 + (i % 3) * 0.08,
        b: 0.62,
        a: 1,
      };
      const le = createDefaultComponent('LayoutElement') as LayoutElementComponent;
      if (widget === 'HorizontalLayout') {
        le.preferredWidth = 180;
        le.preferredHeight = 120;
      } else if (widget === 'VerticalLayout') {
        le.preferredHeight = 120;
      }
      const item = createNode(
        `Item_${i + 1}`,
        rootId,
        { sizeDelta: { x: 160, y: 120 } },
        widget === 'GridLayout' ? [itemImg] : [itemImg, le],
        itemId
      );
      root.childrenIds.push(itemId);
      itemNodes.push(item);
    }
    return { rootId, nodes: [root, ...itemNodes] };
  }

  if (widget === 'Empty') {
    const n = createNode('Container', parentId, {
      anchoredPosition: position,
      sizeDelta: { x: 320, y: 200 },
    });
    return { rootId: n.id, nodes: [n] };
  }

  if (widget === 'Image') {
    const img = createDefaultComponent('Image') as ImageComponent;
    img.color = { r: 0.22, g: 0.27, b: 0.36, a: 1 };
    const n = createNode(
      'Image',
      parentId,
      { anchoredPosition: position, sizeDelta: { x: 260, y: 260 } },
      [img]
    );
    return { rootId: n.id, nodes: [n] };
  }

  if (widget === 'TMP_Text') {
    const txt = createDefaultComponent('TMP_Text') as TmpTextComponent;
    txt.text = 'Label';
    txt.fontSize = 42;
    const n = createNode(
      'Text (TMP)',
      parentId,
      { anchoredPosition: position, sizeDelta: { x: 360, y: 80 } },
      [txt]
    );
    return { rootId: n.id, nodes: [n] };
  }

  if (widget === 'Button') {
    const rootId = createId('btn');
    const labelId = createId('lbl');
    const bg = createDefaultComponent('Image') as ImageComponent;
    bg.color = { r: 0.23, g: 0.51, b: 0.96, a: 1 };
    const btn = createDefaultComponent('Button') as ButtonComponent;
    btn.targetGraphicNodeId = rootId;

    const root = createNode(
      'Button',
      parentId,
      { anchoredPosition: position, sizeDelta: { x: 360, y: 108 } },
      [bg, btn],
      rootId
    );
    root.childrenIds = [labelId];

    const txt = createDefaultComponent('TMP_Text') as TmpTextComponent;
    txt.text = 'Button';
    txt.fontSize = 38;
    txt.fontStyle.bold = true;
    const label = createNode(
      'Text (TMP)',
      rootId,
      createStretchFullRectTransform(),
      [txt],
      labelId
    );
    return { rootId, nodes: [root, label] };
  }

  if (widget === 'Toggle') {
    const rootId = createId('tgl');
    const bgId = createId('bg');
    const checkId = createId('chk');
    const labelId = createId('lbl');

    const toggle = createDefaultComponent('Toggle') as ToggleComponent;
    toggle.targetGraphicNodeId = bgId;
    toggle.graphicNodeId = checkId;

    const root = createNode(
      'Toggle',
      parentId,
      { anchoredPosition: position, sizeDelta: { x: 340, y: 64 } },
      [toggle],
      rootId
    );
    root.childrenIds = [bgId, labelId];

    const bgImg = createDefaultComponent('Image') as ImageComponent;
    bgImg.color = { r: 0.17, g: 0.21, b: 0.28, a: 1 };
    const bg = createNode(
      'Background',
      rootId,
      {
        anchorMin: { x: 0, y: 0.5 },
        anchorMax: { x: 0, y: 0.5 },
        pivot: { x: 0, y: 0.5 },
        anchoredPosition: { x: 0, y: 0 },
        sizeDelta: { x: 56, y: 56 },
      },
      [bgImg],
      bgId
    );
    bg.childrenIds = [checkId];

    const chkImg = createDefaultComponent('Image') as ImageComponent;
    chkImg.color = { r: 0.2, g: 0.83, b: 0.6, a: 1 };
    const chk = createNode(
      'Checkmark',
      bgId,
      {
        anchorMin: { x: 0, y: 0 },
        anchorMax: { x: 1, y: 1 },
        anchoredPosition: { x: 0, y: 0 },
        sizeDelta: { x: -16, y: -16 },
        pivot: { x: 0.5, y: 0.5 },
      },
      [chkImg],
      checkId
    );

    const lblTxt = createDefaultComponent('TMP_Text') as TmpTextComponent;
    lblTxt.text = 'Enable Option';
    lblTxt.fontSize = 32;
    lblTxt.horizontalAlignment = 'Left';
    const lbl = createNode(
      'Label',
      rootId,
      {
        anchorMin: { x: 0, y: 0 },
        anchorMax: { x: 1, y: 1 },
        anchoredPosition: { x: 38, y: 0 },
        sizeDelta: { x: -76, y: 0 },
        pivot: { x: 0.5, y: 0.5 },
      },
      [lblTxt],
      labelId
    );

    return { rootId, nodes: [root, bg, chk, lbl] };
  }

  if (widget === 'Slider') {
    const rootId = createId('sld');
    const bgId = createId('bg');
    const fillAreaId = createId('fillArea');
    const fillId = createId('fill');
    const handleAreaId = createId('handleArea');
    const handleId = createId('handle');

    const slider = createDefaultComponent('Slider') as SliderComponent;
    slider.fillRectNodeId = fillId;
    slider.handleRectNodeId = handleId;
    slider.targetGraphicNodeId = handleId;
    slider.value = 0.65;

    const root = createNode(
      'Slider',
      parentId,
      { anchoredPosition: position, sizeDelta: { x: 460, y: 56 } },
      [slider],
      rootId
    );
    root.childrenIds = [bgId, fillAreaId, handleAreaId];

    const bgImg = createDefaultComponent('Image') as ImageComponent;
    bgImg.color = { r: 0.16, g: 0.19, b: 0.25, a: 1 };
    const bg = createNode(
      'Background',
      rootId,
      {
        anchorMin: { x: 0, y: 0.25 },
        anchorMax: { x: 1, y: 0.75 },
        anchoredPosition: { x: 0, y: 0 },
        sizeDelta: { x: 0, y: 0 },
      },
      [bgImg],
      bgId
    );

    const fillArea = createNode(
      'Fill Area',
      rootId,
      {
        anchorMin: { x: 0, y: 0.25 },
        anchorMax: { x: 1, y: 0.75 },
        anchoredPosition: { x: 0, y: 0 },
        sizeDelta: { x: -20, y: 0 },
      },
      [],
      fillAreaId
    );
    fillArea.childrenIds = [fillId];

    const fillImg = createDefaultComponent('Image') as ImageComponent;
    fillImg.color = { r: 0.23, g: 0.51, b: 0.96, a: 1 };
    const fill = createNode(
      'Fill',
      fillAreaId,
      {
        anchorMin: { x: 0, y: 0 },
        anchorMax: { x: 0.65, y: 1 },
        anchoredPosition: { x: 0, y: 0 },
        sizeDelta: { x: 10, y: 0 },
      },
      [fillImg],
      fillId
    );

    const handleArea = createNode(
      'Handle Slide Area',
      rootId,
      {
        anchorMin: { x: 0, y: 0 },
        anchorMax: { x: 1, y: 1 },
        anchoredPosition: { x: 0, y: 0 },
        sizeDelta: { x: -28, y: 0 },
      },
      [],
      handleAreaId
    );
    handleArea.childrenIds = [handleId];

    const handleImg = createDefaultComponent('Image') as ImageComponent;
    handleImg.color = { r: 0.96, g: 0.97, b: 1, a: 1 };
    const handle = createNode(
      'Handle',
      handleAreaId,
      {
        anchorMin: { x: 0.65, y: 0 },
        anchorMax: { x: 0.65, y: 1 },
        anchoredPosition: { x: 0, y: 0 },
        sizeDelta: { x: 44, y: 0 },
      },
      [handleImg],
      handleId
    );

    return { rootId, nodes: [root, bg, fillArea, fill, handleArea, handle] };
  }

  if (widget === 'TMP_InputField') {
    const rootId = createId('inp');
    const areaId = createId('area');
    const phId = createId('ph');
    const txtId = createId('txt');

    const bg = createDefaultComponent('Image') as ImageComponent;
    bg.color = { r: 0.13, g: 0.16, b: 0.22, a: 1 };
    const input = createDefaultComponent(
      'TMP_InputField'
    ) as TmpInputFieldComponent;
    input.placeholderNodeId = phId;
    input.textComponentNodeId = txtId;

    const root = createNode(
      'InputField (TMP)',
      parentId,
      { anchoredPosition: position, sizeDelta: { x: 520, y: 92 } },
      [bg, input],
      rootId
    );
    root.childrenIds = [areaId];

    const mask = createDefaultComponent('RectMask2D') as RectMask2DComponent;
    const area = createNode(
      'Text Area',
      rootId,
      {
        anchorMin: { x: 0, y: 0 },
        anchorMax: { x: 1, y: 1 },
        anchoredPosition: { x: 0, y: 0 },
        sizeDelta: { x: -36, y: -20 },
      },
      [mask],
      areaId
    );
    area.childrenIds = [phId, txtId];

    const phTxt = createDefaultComponent('TMP_Text') as TmpTextComponent;
    phTxt.text = 'Enter text...';
    phTxt.fontSize = 32;
    phTxt.fontStyle.italic = true;
    phTxt.color = { r: 0.6, g: 0.65, b: 0.74, a: 0.8 };
    phTxt.horizontalAlignment = 'Left';
    const ph = createNode(
      'Placeholder',
      areaId,
      createStretchFullRectTransform(),
      [phTxt],
      phId
    );

    const valTxt = createDefaultComponent('TMP_Text') as TmpTextComponent;
    valTxt.text = '';
    valTxt.fontSize = 32;
    valTxt.color = { r: 0.96, g: 0.98, b: 1, a: 1 };
    valTxt.horizontalAlignment = 'Left';
    const val = createNode(
      'Text',
      areaId,
      createStretchFullRectTransform(),
      [valTxt],
      txtId
    );

    return { rootId, nodes: [root, area, ph, val] };
  }

  // ScrollRect (Viewport with RectMask2D + Content — zero LayoutGroups!)
  const rootId = createId('scr');
  const vpId = createId('vp');
  const contentId = createId('cnt');
  const item1Id = createId('itm1');
  const item2Id = createId('itm2');

  const bg = createDefaultComponent('Image') as ImageComponent;
  bg.color = { r: 0.11, g: 0.13, b: 0.18, a: 0.9 };
  const scroll = createDefaultComponent('ScrollRect') as ScrollRectComponent;
  scroll.viewportNodeId = vpId;
  scroll.contentNodeId = contentId;

  const root = createNode(
    'Scroll View',
    parentId,
    { anchoredPosition: position, sizeDelta: { x: 640, y: 680 } },
    [bg, scroll],
    rootId
  );
  root.childrenIds = [vpId];

  const mask = createDefaultComponent('RectMask2D') as RectMask2DComponent;
  const vp = createNode(
    'Viewport',
    rootId,
    createStretchFullRectTransform(),
    [mask],
    vpId
  );
  vp.childrenIds = [contentId];

  const content = createNode(
    'Content',
    vpId,
    {
      anchorMin: { x: 0, y: 1 },
      anchorMax: { x: 1, y: 1 },
      pivot: { x: 0.5, y: 1 },
      anchoredPosition: { x: 0, y: 0 },
      sizeDelta: { x: 0, y: 1100 },
    },
    [],
    contentId
  );
  content.childrenIds = [item1Id, item2Id];

  const card1Img = createDefaultComponent('Image') as ImageComponent;
  card1Img.color = { r: 0.18, g: 0.22, b: 0.3, a: 1 };
  const item1 = createNode(
    'Item_01',
    contentId,
    {
      anchorMin: { x: 0, y: 1 },
      anchorMax: { x: 1, y: 1 },
      pivot: { x: 0.5, y: 1 },
      anchoredPosition: { x: 0, y: -24 },
      sizeDelta: { x: -48, y: 220 },
    },
    [card1Img],
    item1Id
  );

  const card2Img = createDefaultComponent('Image') as ImageComponent;
  card2Img.color = { r: 0.18, g: 0.22, b: 0.3, a: 1 };
  const item2 = createNode(
    'Item_02',
    contentId,
    {
      anchorMin: { x: 0, y: 1 },
      anchorMax: { x: 1, y: 1 },
      pivot: { x: 0.5, y: 1 },
      anchoredPosition: { x: 0, y: -268 },
      sizeDelta: { x: -48, y: 220 },
    },
    [card2Img],
    item2Id
  );

  return { rootId, nodes: [root, vp, content, item1, item2] };
}

export function createScreenDocument(
  featureId: string,
  name: string,
  kind: ScreenKind,
  flowPosition = { x: 80, y: 80 }
): ScreenDocument {
  const screenId = createId(kind === 'screen' ? 'scr' : 'pop');
  const rootId = createId('root');

  const rootRect =
    kind === 'screen'
      ? createStretchFullRectTransform()
      : createRectTransform({
          anchorMin: { x: 0.5, y: 0.5 },
          anchorMax: { x: 0.5, y: 0.5 },
          anchoredPosition: { x: 0, y: 0 },
          sizeDelta: { x: 860, y: 980 },
          pivot: { x: 0.5, y: 0.5 },
        });

  const bgImg = createDefaultComponent('Image') as ImageComponent;
  bgImg.color =
    kind === 'screen'
      ? { r: 0.08, g: 0.1, b: 0.15, a: 1 }
      : { r: 0.13, g: 0.16, b: 0.23, a: 0.98 };

  const rootNode = createNode(name, null, rootRect, [bgImg], rootId);

  return {
    id: screenId,
    featureId,
    name,
    kind,
    popupOptions:
      kind === 'popup'
        ? {
            backdropColor: { r: 0, g: 0, b: 0, a: 0.65 },
            closeOnBackdropClick: true,
            previewBackdropScreenId: null,
          }
        : undefined,
    rootNodeId: rootId,
    nodes: { [rootId]: rootNode },
    flowPosition,
  };
}

/**
 * Generates a clean blank project with a single Feature ("Main") and one
 * empty fullscreen Screen ("MainScreen") — no demo or sample content.
 */
export function createBlankProject(name = 'Untitled Project'): UIStudioProject {
  const now = new Date().toISOString();
  const projectId = createId('proj');
  const featureId = createId('feat');
  const mainScreen = createScreenDocument(featureId, 'MainScreen', 'screen', {
    x: 80,
    y: 80,
  });

  const feature: FeatureGroup = {
    id: featureId,
    name: 'Main',
    description: '',
    color: '#3b82f6',
    screenIds: [mainScreen.id],
    entryScreenId: mainScreen.id,
  };

  return {
    schemaVersion: SCHEMA_VERSION,
    id: projectId,
    name: name.trim() || 'Untitled Project',
    createdAt: now,
    updatedAt: now,
    canvasConfig: {
      ...DEFAULT_CANVAS_CONFIG,
      referenceResolution: { ...DEFAULT_CANVAS_CONFIG.referenceResolution },
    },
    devicePresets: DEFAULT_DEVICE_PRESETS.map((preset) => ({ ...preset })),
    activeDevicePresetId: DEFAULT_DEVICE_PRESETS[0].id,
    assets: {
      sprites: {},
      fonts: {},
    },
    prefabs: {},
    features: {
      [featureId]: feature,
    },
    featureOrder: [featureId],
    screens: {
      [mainScreen.id]: mainScreen,
    },
    transitions: {},
  };
}
