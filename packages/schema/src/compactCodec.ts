import type {
  AspectRatioFitterComponent,
  ButtonComponent,
  CanvasComponent,
  CanvasGroupComponent,
  CanvasRendererComponent,
  ColorBlockData,
  ContentSizeFitterComponent,
  FontAsset,
  GraphicRaycasterComponent,
  GridLayoutGroupComponent,
  HorizontalLayoutGroupComponent,
  ImageComponent,
  LayoutElementComponent,
  MaskComponent,
  MaskingShapeComponent,
  NineSliceBorder,
  PrefabAsset,
  RawImageComponent,
  RectMask2DComponent,
  RectTransformData,
  RGBA,
  ScreenAlternative,
  ScreenDocument,
  ScrollbarComponent,
  ScrollRectComponent,
  SliderComponent,
  SoftMaskableComponent,
  SoftMaskComponent,
  SpriteAsset,
  SpriteStateData,
  TmpDropdownComponent,
  TmpInputFieldComponent,
  TmpTextComponent,
  ToggleComponent,
  ToggleGroupComponent,
  UIComponent,
  UIComponentType,
  UINode,
  UnityPreservedNodeData,
  Vec2,
  VerticalLayoutGroupComponent,
} from './types.js';

/**
 * Codec version for `sharded-v2` sparse serialization.
 * Never mutate existing default values for a published codecVersion;
 * bump `STORAGE_V2_CODEC_VERSION` if canonical defaults ever need to change.
 */
export const STORAGE_V2_CODEC_VERSION = 1 as const;

const V2_WHITE: RGBA = Object.freeze({ r: 1, g: 1, b: 1, a: 1 });
const V2_BLACK: RGBA = Object.freeze({ r: 0, g: 0, b: 0, a: 1 });
const V2_ZERO_BORDER: NineSliceBorder = Object.freeze({
  left: 0,
  bottom: 0,
  right: 0,
  top: 0,
});
const V2_CENTER_PIVOT: Vec2 = Object.freeze({ x: 0.5, y: 0.5 });

const V2_DEFAULT_COLOR_BLOCK: ColorBlockData = Object.freeze({
  normalColor: Object.freeze({ r: 1, g: 1, b: 1, a: 1 }),
  highlightedColor: Object.freeze({ r: 0.96, g: 0.96, b: 0.96, a: 1 }),
  pressedColor: Object.freeze({ r: 0.78, g: 0.78, b: 0.78, a: 1 }),
  selectedColor: Object.freeze({ r: 0.96, g: 0.96, b: 0.96, a: 1 }),
  disabledColor: Object.freeze({ r: 0.78, g: 0.78, b: 0.78, a: 0.5 }),
  colorMultiplier: 1,
  fadeDuration: 0.1,
});

const V2_DEFAULT_SPRITE_STATE: SpriteStateData = Object.freeze({
  highlightedSpriteId: null,
  pressedSpriteId: null,
  selectedSpriteId: null,
  disabledSpriteId: null,
});

const V2_DEFAULT_RECT_TRANSFORM: RectTransformData = Object.freeze({
  anchorMin: Object.freeze({ x: 0.5, y: 0.5 }),
  anchorMax: Object.freeze({ x: 0.5, y: 0.5 }),
  anchoredPosition: Object.freeze({ x: 0, y: 0 }),
  sizeDelta: Object.freeze({ x: 0, y: 0 }),
  pivot: Object.freeze({ x: 0.5, y: 0.5 }),
  rotationZ: 0,
  scale: Object.freeze({ x: 1, y: 1 }),
});

/**
 * Frozen default table for all 26 uGUI component types (codecVersion = 1).
 * Only REQUIRED fields are listed here so optional fields are never spuriously injected on hydrate.
 */
export const STORAGE_V2_COMPONENT_DEFAULTS: Record<UIComponentType, UIComponent> = {
  Image: {
    type: 'Image',
    enabled: true,
    spriteId: null,
    color: { ...V2_WHITE },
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
  } satisfies ImageComponent,
  RawImage: {
    type: 'RawImage',
    enabled: true,
    textureId: null,
    color: { ...V2_WHITE },
    uvRect: { x: 0, y: 0, width: 1, height: 1 },
    raycastTarget: true,
    maskable: true,
  } satisfies RawImageComponent,
  TMP_Text: {
    type: 'TMP_Text',
    enabled: true,
    text: '',
    fontId: null,
    fontSize: 36,
    fontStyle: {
      bold: false,
      italic: false,
      underline: false,
      strikethrough: false,
      upperCase: false,
      lowerCase: false,
    },
    color: { ...V2_WHITE },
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
    outlineColor: { ...V2_BLACK },
    raycastTarget: false,
  } satisfies TmpTextComponent,
  Button: {
    type: 'Button',
    enabled: true,
    interactable: true,
    transition: 'ColorTint',
    targetGraphicNodeId: null,
    colors: cloneJson(V2_DEFAULT_COLOR_BLOCK),
    spriteState: { ...V2_DEFAULT_SPRITE_STATE },
  } satisfies ButtonComponent,
  Toggle: {
    type: 'Toggle',
    enabled: true,
    interactable: true,
    isOn: true,
    transition: 'ColorTint',
    targetGraphicNodeId: null,
    graphicNodeId: null,
    colors: cloneJson(V2_DEFAULT_COLOR_BLOCK),
    spriteState: { ...V2_DEFAULT_SPRITE_STATE },
  } satisfies ToggleComponent,
  ToggleGroup: {
    type: 'ToggleGroup',
    enabled: true,
    allowSwitchOff: false,
  } satisfies ToggleGroupComponent,
  TMP_Dropdown: {
    type: 'TMP_Dropdown',
    enabled: true,
    interactable: true,
    templateNodeId: null,
    captionTextNodeId: null,
    captionImageNodeId: null,
    itemTextNodeId: null,
    itemImageNodeId: null,
    value: 0,
    options: [],
    alphaFadeSpeed: 0.15,
    transition: 'ColorTint',
    targetGraphicNodeId: null,
    colors: cloneJson(V2_DEFAULT_COLOR_BLOCK),
    spriteState: { ...V2_DEFAULT_SPRITE_STATE },
  } satisfies TmpDropdownComponent,
  Slider: {
    type: 'Slider',
    enabled: true,
    interactable: true,
    direction: 'LeftToRight',
    minValue: 0,
    maxValue: 1,
    value: 0,
    wholeNumbers: false,
    fillRectNodeId: null,
    handleRectNodeId: null,
    transition: 'ColorTint',
    targetGraphicNodeId: null,
    colors: cloneJson(V2_DEFAULT_COLOR_BLOCK),
    spriteState: { ...V2_DEFAULT_SPRITE_STATE },
  } satisfies SliderComponent,
  TMP_InputField: {
    type: 'TMP_InputField',
    enabled: true,
    interactable: true,
    text: '',
    placeholderNodeId: null,
    textComponentNodeId: null,
    contentType: 'Standard',
    lineType: 'SingleLine',
    characterLimit: 0,
    caretColor: { ...V2_WHITE },
    selectionColor: { r: 0.35, g: 0.65, b: 1, a: 0.45 },
  } satisfies TmpInputFieldComponent,
  Scrollbar: {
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
    colors: cloneJson(V2_DEFAULT_COLOR_BLOCK),
    spriteState: { ...V2_DEFAULT_SPRITE_STATE },
  } satisfies ScrollbarComponent,
  ScrollRect: {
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
  } satisfies ScrollRectComponent,
  RectMask2D: {
    type: 'RectMask2D',
    enabled: true,
    padding: { left: 0, bottom: 0, right: 0, top: 0 },
    softness: { x: 0, y: 0 },
  } satisfies RectMask2DComponent,
  Mask: {
    type: 'Mask',
    enabled: true,
    showMaskGraphic: true,
  } satisfies MaskComponent,
  SoftMask: {
    type: 'SoftMask',
    enabled: true,
    showMaskGraphic: true,
    maskingMode: 'SoftMasking',
    softnessRange: { min: 0, max: 1 },
    downSamplingRate: 'x1',
    antiAliasingThreshold: 0,
    alphaHitTest: false,
  } satisfies SoftMaskComponent,
  SoftMaskable: {
    type: 'SoftMaskable',
    enabled: true,
    ignoreSelf: false,
    ignoreChildren: false,
    power: 1,
  } satisfies SoftMaskableComponent,
  MaskingShape: {
    type: 'MaskingShape',
    enabled: true,
    maskingMethod: 'Additive',
    showMaskGraphic: false,
    softnessRange: { min: 0, max: 1 },
    antiAliasingThreshold: 0,
    alphaHitTest: false,
    raycastMethod: 'Auto',
  } satisfies MaskingShapeComponent,
  CanvasGroup: {
    type: 'CanvasGroup',
    enabled: true,
    alpha: 1,
    interactable: true,
    blocksRaycasts: true,
    ignoreParentGroups: false,
  } satisfies CanvasGroupComponent,
  CanvasRenderer: {
    type: 'CanvasRenderer',
    enabled: true,
    cullTransparentMesh: true,
  } satisfies CanvasRendererComponent,
  Canvas: {
    type: 'Canvas',
    enabled: true,
    overrideSorting: false,
    sortingOrder: 0,
    sortingLayerName: 'Default',
    overridePixelPerfect: false,
    pixelPerfect: false,
  } satisfies CanvasComponent,
  GraphicRaycaster: {
    type: 'GraphicRaycaster',
    enabled: true,
    ignoreReversedGraphics: true,
    blockingObjects: 'None',
  } satisfies GraphicRaycasterComponent,
  HorizontalLayoutGroup: {
    type: 'HorizontalLayoutGroup',
    enabled: true,
    padding: { left: 0, right: 0, top: 0, bottom: 0 },
    spacing: 0,
    childAlignment: 'UpperLeft',
    reverseArrangement: false,
    childControlWidth: true,
    childControlHeight: true,
    childScaleWidth: false,
    childScaleHeight: false,
    childForceExpandWidth: true,
    childForceExpandHeight: true,
  } satisfies HorizontalLayoutGroupComponent,
  VerticalLayoutGroup: {
    type: 'VerticalLayoutGroup',
    enabled: true,
    padding: { left: 0, right: 0, top: 0, bottom: 0 },
    spacing: 0,
    childAlignment: 'UpperLeft',
    reverseArrangement: false,
    childControlWidth: true,
    childControlHeight: true,
    childScaleWidth: false,
    childScaleHeight: false,
    childForceExpandWidth: true,
    childForceExpandHeight: false,
  } satisfies VerticalLayoutGroupComponent,
  GridLayoutGroup: {
    type: 'GridLayoutGroup',
    enabled: true,
    padding: { left: 0, right: 0, top: 0, bottom: 0 },
    cellSize: { x: 100, y: 100 },
    spacing: { x: 0, y: 0 },
    startCorner: 'UpperLeft',
    startAxis: 'Horizontal',
    childAlignment: 'UpperLeft',
    constraint: 'Flexible',
    constraintCount: 2,
  } satisfies GridLayoutGroupComponent,
  LayoutElement: {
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
  } satisfies LayoutElementComponent,
  ContentSizeFitter: {
    type: 'ContentSizeFitter',
    enabled: true,
    horizontalFit: 'Unconstrained',
    verticalFit: 'Unconstrained',
  } satisfies ContentSizeFitterComponent,
  AspectRatioFitter: {
    type: 'AspectRatioFitter',
    enabled: true,
    aspectMode: 'None',
    aspectRatio: 1,
  } satisfies AspectRatioFitterComponent,
};

export type CompactObject = Record<string, unknown>;

export interface CompactNodeHooks {
  /** Convert inline `unityPreservedData` into a `$preservedRef` string or keep inline */
  encodePreservedData?: (data: UnityPreservedNodeData) => string | UnityPreservedNodeData;
}

export interface HydrateNodeHooks {
  /** Resolve a `$preservedRef` string back into full `UnityPreservedNodeData` */
  resolvePreservedData?: (ref: string) => UnityPreservedNodeData | undefined;
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number' && Number.isNaN(a) && Number.isNaN(b)) {
    return true;
  }
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a).filter((k) => a[k] !== undefined);
    const keysB = Object.keys(b).filter((k) => b[k] !== undefined);
    if (keysA.length !== keysB.length) return false;
    for (const k of keysA) {
      if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
      if (!deepEqual(a[k], b[k])) return false;
    }
    return true;
  }
  return false;
}

/**
 * Strips properties from `value` that strictly equal the corresponding default in `defaults`.
 * For nested plain objects present in `defaults`, strips recursively ONLY when both are plain objects
 * (e.g. `colors`, `spriteState`, `fontStyle`).
 */
function stripMatchingDefaults(
  value: Record<string, unknown>,
  defaults: Record<string, unknown>,
  recursiveKeys: ReadonlySet<string> = new Set()
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value)) {
    if (val === undefined) continue;
    if (Object.prototype.hasOwnProperty.call(defaults, key)) {
      const defVal = defaults[key];
      if (deepEqual(val, defVal)) {
        continue;
      }
      if (recursiveKeys.has(key) && isPlainObject(val) && isPlainObject(defVal)) {
        const sub = stripMatchingDefaults(val, defVal);
        if (Object.keys(sub).length > 0) {
          out[key] = sub;
        }
        continue;
      }
    }
    out[key] = val;
  }
  return out;
}

/**
 * Restores omitted default fields from `defaults` into `sparse`.
 */
function hydrateFromDefaults(
  sparse: Record<string, unknown>,
  defaults: Record<string, unknown>,
  recursiveKeys: ReadonlySet<string> = new Set()
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, defVal] of Object.entries(defaults)) {
    if (!Object.prototype.hasOwnProperty.call(sparse, key) || sparse[key] === undefined) {
      out[key] = cloneJson(defVal);
    } else if (
      recursiveKeys.has(key) &&
      isPlainObject(sparse[key]) &&
      isPlainObject(defVal)
    ) {
      out[key] = hydrateFromDefaults(
        sparse[key] as Record<string, unknown>,
        defVal
      );
    } else {
      out[key] = cloneJson(sparse[key]);
    }
  }
  // Preserve any extra/optional keys not present in `defaults`
  for (const [key, val] of Object.entries(sparse)) {
    if (val === undefined) continue;
    if (!Object.prototype.hasOwnProperty.call(out, key)) {
      out[key] = cloneJson(val);
    }
  }
  return out;
}

const RECURSIVE_COMPONENT_KEYS = new Set(['colors', 'spriteState', 'fontStyle']);

export function compactRectTransform(rt: RectTransformData): CompactObject {
  return stripMatchingDefaults(
    rt as unknown as Record<string, unknown>,
    V2_DEFAULT_RECT_TRANSFORM as unknown as Record<string, unknown>
  );
}

export function hydrateRectTransform(raw?: CompactObject): RectTransformData {
  return hydrateFromDefaults(
    raw ?? {},
    V2_DEFAULT_RECT_TRANSFORM as unknown as Record<string, unknown>
  ) as unknown as RectTransformData;
}

export function compactComponent(comp: UIComponent): CompactObject {
  const def = STORAGE_V2_COMPONENT_DEFAULTS[comp.type];
  if (!def) return cloneJson(comp) as unknown as CompactObject;
  const stripped = stripMatchingDefaults(
    comp as unknown as Record<string, unknown>,
    def as unknown as Record<string, unknown>,
    RECURSIVE_COMPONENT_KEYS
  );
  return {
    type: comp.type,
    ...stripped,
  };
}

export function hydrateComponent(raw: CompactObject): UIComponent {
  const type = raw.type as UIComponentType;
  const def = STORAGE_V2_COMPONENT_DEFAULTS[type];
  if (!def) return cloneJson(raw) as unknown as UIComponent;
  return hydrateFromDefaults(
    raw,
    def as unknown as Record<string, unknown>,
    RECURSIVE_COMPONENT_KEYS
  ) as unknown as UIComponent;
}

export function compactNode(node: UINode, hooks?: CompactNodeHooks): CompactObject {
  const out: CompactObject = {
    id: node.id,
    name: node.name,
  };
  if (node.active !== true) {
    out.active = node.active;
  }
  if (node.locked !== undefined) {
    out.locked = node.locked;
  }
  if (node.parentId !== null) {
    out.parentId = node.parentId;
  }
  if (node.childrenIds.length > 0) {
    out.childrenIds = [...node.childrenIds];
  }
  const rt = compactRectTransform(node.rectTransform);
  if (Object.keys(rt).length > 0) {
    out.rectTransform = rt;
  }
  if (node.components.length > 0) {
    out.components = node.components.map((c) => compactComponent(c));
  }
  if (node.prefabInstance !== undefined) {
    out.prefabInstance = cloneJson(node.prefabInstance);
  }
  if (node.sourcePrefabNodeId !== undefined) {
    out.sourcePrefabNodeId = node.sourcePrefabNodeId;
  }
  if (node.unityPreservedData !== undefined) {
    const encoded = hooks?.encodePreservedData
      ? hooks.encodePreservedData(node.unityPreservedData)
      : node.unityPreservedData;
    if (typeof encoded === 'string') {
      out.$preservedRef = encoded;
    } else {
      out.unityPreservedData = cloneJson(encoded);
    }
  }
  return out;
}

export function hydrateNode(raw: CompactObject, hooks?: HydrateNodeHooks): UINode {
  const node: UINode = {
    id: String(raw.id),
    name: String(raw.name),
    active: typeof raw.active === 'boolean' ? raw.active : true,
    parentId: typeof raw.parentId === 'string' ? raw.parentId : null,
    childrenIds: Array.isArray(raw.childrenIds)
      ? (raw.childrenIds as string[]).slice()
      : [],
    rectTransform: hydrateRectTransform(raw.rectTransform as CompactObject | undefined),
    components: Array.isArray(raw.components)
      ? (raw.components as CompactObject[]).map((c) => hydrateComponent(c))
      : [],
  };
  if (typeof raw.locked === 'boolean') {
    node.locked = raw.locked;
  }
  if (raw.prefabInstance !== undefined) {
    node.prefabInstance = cloneJson(raw.prefabInstance) as UINode['prefabInstance'];
  }
  if (typeof raw.sourcePrefabNodeId === 'string') {
    node.sourcePrefabNodeId = raw.sourcePrefabNodeId;
  }
  if (typeof raw.$preservedRef === 'string') {
    const resolved = hooks?.resolvePreservedData?.(raw.$preservedRef);
    if (resolved) {
      node.unityPreservedData = cloneJson(resolved);
    }
  } else if (raw.unityPreservedData !== undefined) {
    node.unityPreservedData = cloneJson(
      raw.unityPreservedData
    ) as UnityPreservedNodeData;
  }
  return node;
}

export function compactSpriteAsset(sprite: SpriteAsset): CompactObject {
  const out: CompactObject = {
    id: sprite.id,
    name: sprite.name,
  };
  // Omit path when identical to unityAssetPath (restored identically on hydrate)
  if (!sprite.unityAssetPath || sprite.path !== sprite.unityAssetPath) {
    out.path = sprite.path;
  }
  if (sprite.unityGuid !== undefined) out.unityGuid = sprite.unityGuid;
  if (sprite.unityAssetPath !== undefined) out.unityAssetPath = sprite.unityAssetPath;
  if (sprite.unitySpriteName !== undefined) out.unitySpriteName = sprite.unitySpriteName;
  if (sprite.spriteRect !== undefined) out.spriteRect = cloneJson(sprite.spriteRect);
  out.width = sprite.width;
  out.height = sprite.height;
  if (sprite.pixelsPerUnit !== 100) {
    out.pixelsPerUnit = sprite.pixelsPerUnit;
  }
  if (!deepEqual(sprite.border, V2_ZERO_BORDER)) {
    out.border = cloneJson(sprite.border);
  }
  if (!deepEqual(sprite.pivot, V2_CENTER_PIVOT)) {
    out.pivot = cloneJson(sprite.pivot);
  }
  if (sprite.source !== 'unity-sync') {
    out.source = sprite.source;
  }
  return out;
}

export function hydrateSpriteAsset(raw: CompactObject): SpriteAsset {
  const unityAssetPath =
    typeof raw.unityAssetPath === 'string' ? raw.unityAssetPath : undefined;
  const sprite: SpriteAsset = {
    id: String(raw.id),
    name: String(raw.name),
    path:
      typeof raw.path === 'string'
        ? raw.path
        : unityAssetPath ?? '',
    width: Number(raw.width ?? 0),
    height: Number(raw.height ?? 0),
    pixelsPerUnit:
      typeof raw.pixelsPerUnit === 'number' ? raw.pixelsPerUnit : 100,
    border: isPlainObject(raw.border)
      ? (cloneJson(raw.border) as unknown as NineSliceBorder)
      : { ...V2_ZERO_BORDER },
    pivot: isPlainObject(raw.pivot)
      ? (cloneJson(raw.pivot) as unknown as Vec2)
      : { ...V2_CENTER_PIVOT },
    source: raw.source === 'local' ? 'local' : 'unity-sync',
  };
  if (typeof raw.url === 'string') sprite.url = raw.url;
  if (typeof raw.unityGuid === 'string') sprite.unityGuid = raw.unityGuid;
  if (unityAssetPath !== undefined) sprite.unityAssetPath = unityAssetPath;
  if (typeof raw.unitySpriteName === 'string') {
    sprite.unitySpriteName = raw.unitySpriteName;
  }
  if (isPlainObject(raw.spriteRect)) {
    sprite.spriteRect = cloneJson(raw.spriteRect) as unknown as SpriteAsset['spriteRect'];
  }
  return sprite;
}

export function compactFontAsset(font: FontAsset): CompactObject {
  const out: CompactObject = {
    id: font.id,
    name: font.name,
    familyName: font.familyName,
  };
  if (!font.unityAssetPath || font.path !== font.unityAssetPath) {
    out.path = font.path;
  }
  if (font.format !== 'ttf') {
    out.format = font.format;
  }
  if (font.unityFontGuid !== undefined) out.unityFontGuid = font.unityFontGuid;
  if (font.unityTmpFontAssetGuid !== undefined) {
    out.unityTmpFontAssetGuid = font.unityTmpFontAssetGuid;
  }
  if (font.unityAssetPath !== undefined) out.unityAssetPath = font.unityAssetPath;
  if (font.source !== 'unity-sync') {
    out.source = font.source;
  }
  return out;
}

export function hydrateFontAsset(raw: CompactObject): FontAsset {
  const unityAssetPath =
    typeof raw.unityAssetPath === 'string' ? raw.unityAssetPath : undefined;
  const font: FontAsset = {
    id: String(raw.id),
    name: String(raw.name),
    familyName: String(raw.familyName),
    path:
      typeof raw.path === 'string'
        ? raw.path
        : unityAssetPath ?? '',
    format:
      raw.format === 'otf' || raw.format === 'woff2' ? raw.format : 'ttf',
    source: raw.source === 'local' ? 'local' : 'unity-sync',
  };
  if (typeof raw.url === 'string') font.url = raw.url;
  if (typeof raw.unityFontGuid === 'string') font.unityFontGuid = raw.unityFontGuid;
  if (typeof raw.unityTmpFontAssetGuid === 'string') {
    font.unityTmpFontAssetGuid = raw.unityTmpFontAssetGuid;
  }
  if (unityAssetPath !== undefined) font.unityAssetPath = unityAssetPath;
  return font;
}

export function compactAlternativePayload(
  alt: ScreenAlternative,
  hooks?: CompactNodeHooks
): {
  header: CompactObject;
  nodes: Record<string, CompactObject>;
} {
  const isStandalone =
    alt.kind === 'standalone' ||
    (alt.nodes !== undefined &&
      Object.keys(alt.nodes).length > 0 &&
      alt.overrides === undefined &&
      alt.addedComponents === undefined &&
      alt.removedComponents === undefined &&
      alt.extraNodes === undefined);

  if (isStandalone) {
    const header: CompactObject = {
      id: alt.id,
      name: alt.name,
      kind: 'standalone',
      ...(alt.description !== undefined ? { description: alt.description } : {}),
      ...(alt.popupOptions !== undefined
        ? { popupOptions: cloneJson(alt.popupOptions) }
        : {}),
      rootNodeId: alt.rootNodeId ?? '',
    };
    const nodes: Record<string, CompactObject> = {};
    const altNodes = alt.nodes ?? {};
    for (const nodeId of Object.keys(altNodes).sort((a, b) => a.localeCompare(b))) {
      nodes[nodeId] = compactNode(altNodes[nodeId], hooks);
    }
    return { header, nodes };
  }

  const header: CompactObject = {
    id: alt.id,
    name: alt.name,
    kind: alt.kind,
    ...(alt.description !== undefined ? { description: alt.description } : {}),
    ...(alt.popupOptions !== undefined
      ? { popupOptions: cloneJson(alt.popupOptions) }
      : {}),
    overrides: cloneJson(alt.overrides ?? []),
  };

  if (alt.kind === 'visual') {
    if (alt.addedComponents && Object.keys(alt.addedComponents).length > 0) {
      const compactAdded: Record<string, CompactObject[]> = {};
      for (const nodeId of Object.keys(alt.addedComponents).sort((a, b) =>
        a.localeCompare(b)
      )) {
        const list = alt.addedComponents[nodeId];
        if (list && list.length > 0) {
          compactAdded[nodeId] = list.map((c) => compactComponent(c));
        }
      }
      if (Object.keys(compactAdded).length > 0) {
        header.addedComponents = compactAdded;
      }
    }
    if (alt.removedComponents && Object.keys(alt.removedComponents).length > 0) {
      const compactRemoved: Record<string, UIComponentType[]> = {};
      for (const nodeId of Object.keys(alt.removedComponents).sort((a, b) =>
        a.localeCompare(b)
      )) {
        const list = alt.removedComponents[nodeId];
        if (list && list.length > 0) {
          compactRemoved[nodeId] = [...list];
        }
      }
      if (Object.keys(compactRemoved).length > 0) {
        header.removedComponents = compactRemoved;
      }
    }
    if (
      alt.extraNodeInsertionOrder &&
      Object.keys(alt.extraNodeInsertionOrder).length > 0
    ) {
      header.extraNodeInsertionOrder = cloneJson(alt.extraNodeInsertionOrder);
    }
  }

  const nodes: Record<string, CompactObject> = {};
  if (alt.kind === 'visual' && alt.extraNodes) {
    for (const nodeId of Object.keys(alt.extraNodes).sort((a, b) =>
      a.localeCompare(b)
    )) {
      nodes[nodeId] = compactNode(alt.extraNodes[nodeId], hooks);
    }
  }

  return { header, nodes };
}

export function hydrateAlternativePayload(
  header: CompactObject,
  rawNodes: Record<string, CompactObject>,
  hooks?: HydrateNodeHooks
): ScreenAlternative {
  const rawKind = header.kind;
  const hasDeltaFields =
    Array.isArray(header.overrides) ||
    isPlainObject(header.addedComponents) ||
    isPlainObject(header.removedComponents) ||
    isPlainObject(header.extraNodeInsertionOrder);
  const rawNodeKeys = Object.keys(rawNodes);
  const isLegacyFullTree =
    (rawKind === 'state' || rawKind === 'visual') &&
    !hasDeltaFields &&
    typeof header.rootNodeId === 'string' &&
    header.rootNodeId.length > 0 &&
    rawNodeKeys.length > 0;

  if (rawKind === 'standalone' || isLegacyFullTree) {
    const nodes: Record<string, UINode> = {};
    for (const [nodeId, rawNode] of Object.entries(rawNodes)) {
      nodes[nodeId] = hydrateNode(rawNode, hooks);
    }
    const alt: ScreenAlternative = {
      id: String(header.id),
      name: String(header.name),
      kind: 'standalone',
      rootNodeId: String(header.rootNodeId ?? ''),
      nodes,
    };
    if (typeof header.description === 'string') {
      alt.description = header.description;
    }
    if (isPlainObject(header.popupOptions)) {
      alt.popupOptions = cloneJson(
        header.popupOptions
      ) as unknown as ScreenAlternative['popupOptions'];
    }
    return alt;
  }

  const kind = rawKind === 'visual' ? 'visual' : 'state';
  const alt: ScreenAlternative = {
    id: String(header.id),
    name: String(header.name),
    kind,
    overrides: Array.isArray(header.overrides)
      ? (cloneJson(header.overrides) as ScreenAlternative['overrides'])
      : [],
  };

  if (typeof header.description === 'string') {
    alt.description = header.description;
  }
  if (isPlainObject(header.popupOptions)) {
    alt.popupOptions = cloneJson(
      header.popupOptions
    ) as unknown as ScreenAlternative['popupOptions'];
  }

  if (kind === 'visual') {
    if (isPlainObject(header.addedComponents)) {
      const added: Record<string, UIComponent[]> = {};
      for (const [nodeId, rawList] of Object.entries(header.addedComponents)) {
        if (Array.isArray(rawList) && rawList.length > 0) {
          added[nodeId] = rawList.map((c) => hydrateComponent(c as CompactObject));
        }
      }
      if (Object.keys(added).length > 0) {
        alt.addedComponents = added;
      }
    }
    if (isPlainObject(header.removedComponents)) {
      const removed: Record<string, UIComponentType[]> = {};
      for (const [nodeId, rawList] of Object.entries(header.removedComponents)) {
        if (Array.isArray(rawList) && rawList.length > 0) {
          removed[nodeId] = rawList.map((t) => String(t) as UIComponentType);
        }
      }
      if (Object.keys(removed).length > 0) {
        alt.removedComponents = removed;
      }
    }
    if (rawNodeKeys.length > 0) {
      const extraNodes: Record<string, UINode> = {};
      for (const [nodeId, rawNode] of Object.entries(rawNodes)) {
        extraNodes[nodeId] = hydrateNode(rawNode, hooks);
      }
      alt.extraNodes = extraNodes;
    }
    if (isPlainObject(header.extraNodeInsertionOrder)) {
      const order: Record<string, number> = {};
      for (const [nodeId, idx] of Object.entries(header.extraNodeInsertionOrder)) {
        if (typeof idx === 'number' && Number.isFinite(idx)) {
          order[nodeId] = Math.max(0, Math.floor(idx));
        }
      }
      if (Object.keys(order).length > 0) {
        alt.extraNodeInsertionOrder = order;
      }
    }
  }

  return alt;
}

export function compactScreenPayload(
  screen: ScreenDocument,
  hooks?: CompactNodeHooks
): {
  header: CompactObject;
  nodes: Record<string, CompactObject>;
} {
  const header: CompactObject = {
    id: screen.id,
    featureId: screen.featureId,
    name: screen.name,
    kind: screen.kind,
    ...(screen.popupOptions !== undefined
      ? { popupOptions: cloneJson(screen.popupOptions) }
      : {}),
    ...(screen.unityPrefabLink !== undefined
      ? { unityPrefabLink: cloneJson(screen.unityPrefabLink) }
      : {}),
    rootNodeId: screen.rootNodeId,
    ...(screen.alternativeOrder && screen.alternativeOrder.length > 0
      ? { alternativeOrder: [...screen.alternativeOrder] }
      : {}),
    ...(screen.comments && screen.comments.length > 0
      ? { comments: cloneJson(screen.comments) }
      : {}),
    flowPosition: cloneJson(screen.flowPosition),
  };
  const nodes: Record<string, CompactObject> = {};
  for (const nodeId of Object.keys(screen.nodes).sort((a, b) => a.localeCompare(b))) {
    nodes[nodeId] = compactNode(screen.nodes[nodeId], hooks);
  }
  return { header, nodes };
}

export function hydrateScreenPayload(
  header: CompactObject,
  rawNodes: Record<string, CompactObject>,
  alternatives?: Record<string, ScreenAlternative>,
  hooks?: HydrateNodeHooks
): ScreenDocument {
  const nodes: Record<string, UINode> = {};
  for (const [nodeId, rawNode] of Object.entries(rawNodes)) {
    nodes[nodeId] = hydrateNode(rawNode, hooks);
  }
  const screen: ScreenDocument = {
    id: String(header.id),
    featureId: String(header.featureId),
    name: String(header.name),
    kind: header.kind === 'popup' ? 'popup' : 'screen',
    rootNodeId: String(header.rootNodeId),
    nodes,
    flowPosition: isPlainObject(header.flowPosition)
      ? (cloneJson(header.flowPosition) as unknown as Vec2)
      : { x: 0, y: 0 },
  };
  if (isPlainObject(header.popupOptions)) {
    screen.popupOptions = cloneJson(
      header.popupOptions
    ) as unknown as ScreenDocument['popupOptions'];
  }
  if (isPlainObject(header.unityPrefabLink)) {
    screen.unityPrefabLink = cloneJson(
      header.unityPrefabLink
    ) as unknown as ScreenDocument['unityPrefabLink'];
  }
  if (alternatives && Object.keys(alternatives).length > 0) {
    screen.alternatives = alternatives;
  }
  if (Array.isArray(header.alternativeOrder) && header.alternativeOrder.length > 0) {
    screen.alternativeOrder = (header.alternativeOrder as string[]).slice();
  }
  if (Array.isArray(header.comments) && header.comments.length > 0) {
    screen.comments = cloneJson(header.comments) as ScreenDocument['comments'];
  }
  return screen;
}

export function compactPrefabPayload(
  prefab: PrefabAsset,
  hooks?: CompactNodeHooks
): {
  header: CompactObject;
  nodes: Record<string, CompactObject>;
} {
  const header: CompactObject = {
    id: prefab.id,
    name: prefab.name,
    category: prefab.category,
    source: prefab.source,
    ...(prefab.unityPrefabGuid !== undefined
      ? { unityPrefabGuid: prefab.unityPrefabGuid }
      : {}),
    ...(prefab.unityAssetPath !== undefined
      ? { unityAssetPath: prefab.unityAssetPath }
      : {}),
    rootNodeId: prefab.rootNodeId,
    ...(prefab.importWarnings && prefab.importWarnings.length > 0
      ? { importWarnings: [...prefab.importWarnings] }
      : {}),
    ...(prefab.thumbnailUrl !== undefined
      ? { thumbnailUrl: prefab.thumbnailUrl }
      : {}),
  };
  const nodes: Record<string, CompactObject> = {};
  for (const nodeId of Object.keys(prefab.nodes).sort((a, b) => a.localeCompare(b))) {
    nodes[nodeId] = compactNode(prefab.nodes[nodeId], hooks);
  }
  return { header, nodes };
}

export function hydratePrefabPayload(
  header: CompactObject,
  rawNodes: Record<string, CompactObject>,
  hooks?: HydrateNodeHooks
): PrefabAsset {
  const nodes: Record<string, UINode> = {};
  for (const [nodeId, rawNode] of Object.entries(rawNodes)) {
    nodes[nodeId] = hydrateNode(rawNode, hooks);
  }
  const prefab: PrefabAsset = {
    id: String(header.id),
    name: String(header.name),
    category: String(header.category ?? 'General'),
    source: header.source === 'unity-sync' ? 'unity-sync' : 'local',
    rootNodeId: String(header.rootNodeId),
    nodes,
  };
  if (typeof header.unityPrefabGuid === 'string') {
    prefab.unityPrefabGuid = header.unityPrefabGuid;
  }
  if (typeof header.unityAssetPath === 'string') {
    prefab.unityAssetPath = header.unityAssetPath;
  }
  if (Array.isArray(header.importWarnings) && header.importWarnings.length > 0) {
    prefab.importWarnings = (header.importWarnings as string[]).slice();
  }
  if (typeof header.thumbnailUrl === 'string') {
    prefab.thumbnailUrl = header.thumbnailUrl;
  }
  return prefab;
}

// ---------------------------------------------------------------------------
// Git-friendly deterministic JSON formatter (inlines small primitive leaf objects/arrays)
// ---------------------------------------------------------------------------

function isPrimitive(v: unknown): boolean {
  return (
    v === null ||
    typeof v === 'string' ||
    typeof v === 'number' ||
    typeof v === 'boolean'
  );
}

function shouldInlineContainer(value: unknown): boolean {
  if (Array.isArray(value)) {
    if (value.length === 0) return true;
    if (value.length > 6) return false;
    if (!value.every(isPrimitive)) return false;
    return JSON.stringify(value).length <= 100;
  }
  if (isPlainObject(value)) {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    if (entries.length === 0) return true;
    if (entries.length > 6) return false;
    if (!entries.every(([, v]) => isPrimitive(v))) return false;
    return JSON.stringify(value).length <= 110;
  }
  return false;
}

function formatJsonValue(value: unknown, depth: number): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (shouldInlineContainer(value)) {
    return JSON.stringify(value);
  }
  const indent = '  '.repeat(depth);
  const childIndent = '  '.repeat(depth + 1);
  if (Array.isArray(value)) {
    const items = value.map((item) => `${childIndent}${formatJsonValue(item, depth + 1)}`);
    return `[\n${items.join(',\n')}\n${indent}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).filter(
    ([, v]) => v !== undefined
  );
  if (entries.length === 0) return '{}';
  const lines = entries.map(
    ([k, v]) => `${childIndent}${JSON.stringify(k)}: ${formatJsonValue(v, depth + 1)}`
  );
  return `{\n${lines.join(',\n')}\n${indent}}`;
}

/**
 * Formats JSON with 2-space indentation for structural hierarchy while inlining
 * small primitive leaf objects (Vec2, RGBA, NineSliceBorder, LayoutPadding, etc.)
 * and short primitive arrays onto a single line for smaller size and cleaner Git diffs.
 */
export function stringifyGitFriendlyJson(value: unknown): string {
  return `${formatJsonValue(value, 0)}\n`;
}
