import { z } from 'zod';
import {
  ADVANCED_COMPONENT_TYPES,
  ADVANCED_LAYOUT_COMPONENT_TYPES,
  LAYOUT_GROUP_COMPONENT_TYPES,
  SCHEMA_VERSION,
} from './types.js';

export const vec2Schema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
});

export const rgbaSchema = z.object({
  r: z.number().min(0).max(1),
  g: z.number().min(0).max(1),
  b: z.number().min(0).max(1),
  a: z.number().min(0).max(1),
});

export const nineSliceBorderSchema = z.object({
  left: z.number().min(0),
  bottom: z.number().min(0),
  right: z.number().min(0),
  top: z.number().min(0),
});

export const canvasScalerConfigSchema = z.object({
  renderMode: z
    .enum(['ScreenSpaceOverlay', 'ScreenSpaceCamera', 'WorldSpace'])
    .optional(),
  pixelPerfect: z.boolean().optional(),
  sortingOrder: z.number().int().optional(),
  targetDisplay: z.number().int().min(0).max(7).optional(),
  planeDistance: z.number().positive().optional(),
  uiScaleMode: z.enum([
    'ConstantPixelSize',
    'ScaleWithScreenSize',
    'ConstantPhysicalSize',
  ]),
  scaleFactor: z.number().positive(),
  referenceResolution: z.object({
    x: z.number().positive(),
    y: z.number().positive(),
  }),
  screenMatchMode: z.enum(['MatchWidthOrHeight', 'Expand', 'Shrink']),
  matchWidthOrHeight: z.number().min(0).max(1),
  physicalUnit: z.enum([
    'Centimeters',
    'Millimeters',
    'Inches',
    'Points',
    'Picas',
  ]),
  fallbackScreenDPI: z.number().positive(),
  defaultSpriteDPI: z.number().positive(),
  referencePixelsPerUnit: z.number().positive(),
});

export const devicePresetSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  width: z.number().positive(),
  height: z.number().positive(),
  dpi: z.number().positive().optional(),
  category: z.enum(['mobile', 'tablet', 'desktop', 'custom']),
});

export const rectTransformSchema = z.object({
  anchorMin: vec2Schema,
  anchorMax: vec2Schema,
  anchoredPosition: vec2Schema,
  sizeDelta: vec2Schema,
  pivot: vec2Schema,
  rotationZ: z.number().finite(),
  scale: vec2Schema,
});

export const spriteRectSchema = z.object({
  x: z.number().nonnegative(),
  y: z.number().nonnegative(),
  width: z.number().positive(),
  height: z.number().positive(),
  textureWidth: z.number().positive(),
  textureHeight: z.number().positive(),
});

export const spriteAssetSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  path: z.string(),
  url: z.string().optional(),
  unityGuid: z.string().optional(),
  unityAssetPath: z.string().optional(),
  unitySpriteName: z.string().optional(),
  spriteRect: spriteRectSchema.optional(),
  width: z.number().nonnegative(),
  height: z.number().nonnegative(),
  pixelsPerUnit: z.number().positive(),
  border: nineSliceBorderSchema,
  pivot: vec2Schema,
  source: z.enum(['local', 'unity-sync']),
});

export const spriteAtlasAssetSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  path: z.string(),
  unityGuid: z.string().optional(),
  unityAssetPath: z.string().optional(),
  spriteIds: z.array(z.string()),
  isVariant: z.boolean().optional(),
  masterAtlasId: z.string().nullable().optional(),
  source: z.enum(['local', 'unity-sync']),
});

export const fontAssetSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  familyName: z.string().min(1),
  path: z.string(),
  url: z.string().optional(),
  format: z.enum(['ttf', 'otf', 'woff2']),
  unityFontGuid: z.string().optional(),
  unityTmpFontAssetGuid: z.string().optional(),
  unityAssetPath: z.string().optional(),
  source: z.enum(['local', 'unity-sync']),
});

const colorBlockSchema = z.object({
  normalColor: rgbaSchema,
  highlightedColor: rgbaSchema,
  pressedColor: rgbaSchema,
  selectedColor: rgbaSchema,
  disabledColor: rgbaSchema,
  colorMultiplier: z.number().positive(),
  fadeDuration: z.number().nonnegative(),
});

const spriteStateSchema = z.object({
  highlightedSpriteId: z.string().nullable(),
  pressedSpriteId: z.string().nullable(),
  selectedSpriteId: z.string().nullable(),
  disabledSpriteId: z.string().nullable(),
});

const selectableTransitionSchema = z.enum([
  'None',
  'ColorTint',
  'SpriteSwap',
  'Animation',
]);

export const layoutPaddingSchema = z.object({
  left: z.number().finite(),
  right: z.number().finite(),
  top: z.number().finite(),
  bottom: z.number().finite(),
});

export const imageComponentSchema = z.object({
  type: z.literal('Image'),
  enabled: z.boolean(),
  spriteId: z.string().nullable(),
  spriteAtlasId: z.string().nullable().optional(),
  color: rgbaSchema,
  imageType: z.enum(['Simple', 'Sliced', 'Tiled', 'Filled']),
  preserveAspect: z.boolean(),
  fillCenter: z.boolean(),
  pixelsPerUnitMultiplier: z.number().positive(),
  fillMethod: z.enum([
    'Horizontal',
    'Vertical',
    'Radial90',
    'Radial180',
    'Radial360',
  ]),
  fillOrigin: z.number().int().min(0).max(3),
  fillAmount: z.number().min(0).max(1),
  fillClockwise: z.boolean(),
  raycastTarget: z.boolean(),
  maskable: z.boolean(),
});

export const rawImageComponentSchema = z.object({
  type: z.literal('RawImage'),
  enabled: z.boolean(),
  textureId: z.string().nullable(),
  color: rgbaSchema,
  uvRect: z.object({
    x: z.number().finite(),
    y: z.number().finite(),
    width: z.number().finite(),
    height: z.number().finite(),
  }),
  raycastTarget: z.boolean(),
  maskable: z.boolean(),
});

export const tmpTextStyleDefinitionSchema = z.object({
  name: z.string().min(1),
  openingDefinition: z.string(),
  closingDefinition: z.string(),
});

export const tmpTextComponentSchema = z.object({
  type: z.literal('TMP_Text'),
  enabled: z.boolean(),
  text: z.string(),
  fontId: z.string().nullable(),
  fontSize: z.number().positive(),
  fontStyle: z.object({
    bold: z.boolean(),
    italic: z.boolean(),
    underline: z.boolean(),
    strikethrough: z.boolean(),
    upperCase: z.boolean(),
    lowerCase: z.boolean(),
    smallCaps: z.boolean().optional(),
  }),
  color: rgbaSchema,
  horizontalAlignment: z.enum(['Left', 'Center', 'Right', 'Justified', 'Flush', 'Geometry']),
  verticalAlignment: z.enum([
    'Top',
    'Middle',
    'Bottom',
    'Baseline',
    'Midline',
    'Capline',
    'Geometry',
  ]),
  wordWrapping: z.boolean(),
  textWrappingMode: z
    .enum(['NoWrap', 'Normal', 'PreserveWhitespace', 'PreserveWhitespaceNoWrap'])
    .optional(),
  overflowMode: z.enum([
    'Overflow',
    'Ellipsis',
    'Truncate',
    'Masking',
    'ScrollRect',
    'Page',
    'Linked',
  ]),
  characterSpacing: z.number().finite(),
  lineSpacing: z.number().finite(),
  autoSize: z.boolean(),
  fontSizeMin: z.number().nonnegative(),
  fontSizeMax: z.number().nonnegative(),
  outlineWidth: z.number().min(0).max(1),
  outlineColor: rgbaSchema,
  margin: layoutPaddingSchema.optional(),
  styleSheetStyles: z.record(z.string(), tmpTextStyleDefinitionSchema).optional(),
  richText: z.boolean().optional(),
  raycastTarget: z.boolean(),
});

export const buttonComponentSchema = z.object({
  type: z.literal('Button'),
  enabled: z.boolean(),
  interactable: z.boolean(),
  transition: selectableTransitionSchema,
  targetGraphicNodeId: z.string().nullable(),
  colors: colorBlockSchema,
  spriteState: spriteStateSchema,
});

export const toggleComponentSchema = z.object({
  type: z.literal('Toggle'),
  enabled: z.boolean(),
  interactable: z.boolean(),
  isOn: z.boolean(),
  transition: selectableTransitionSchema,
  targetGraphicNodeId: z.string().nullable(),
  graphicNodeId: z.string().nullable(),
  colors: colorBlockSchema,
  spriteState: spriteStateSchema,
  toggleGroupNodeId: z.string().nullable().optional(),
  toggleGroupName: z.string().optional(),
});

export const toggleGroupComponentSchema = z.object({
  type: z.literal('ToggleGroup'),
  enabled: z.boolean(),
  allowSwitchOff: z.boolean(),
});

export const tmpDropdownComponentSchema = z.object({
  type: z.literal('TMP_Dropdown'),
  enabled: z.boolean(),
  interactable: z.boolean(),
  templateNodeId: z.string().nullable(),
  captionTextNodeId: z.string().nullable(),
  captionImageNodeId: z.string().nullable(),
  itemTextNodeId: z.string().nullable(),
  itemImageNodeId: z.string().nullable(),
  value: z.number().int().min(0),
  options: z.array(
    z.object({
      text: z.string(),
      imageId: z.string().nullable(),
    })
  ),
  alphaFadeSpeed: z.number().nonnegative(),
  transition: selectableTransitionSchema,
  targetGraphicNodeId: z.string().nullable(),
  colors: colorBlockSchema,
  spriteState: spriteStateSchema,
});

export const sliderComponentSchema = z.object({
  type: z.literal('Slider'),
  enabled: z.boolean(),
  interactable: z.boolean(),
  direction: z.enum([
    'LeftToRight',
    'RightToLeft',
    'BottomToTop',
    'TopToBottom',
  ]),
  minValue: z.number().finite(),
  maxValue: z.number().finite(),
  value: z.number().finite(),
  wholeNumbers: z.boolean(),
  fillRectNodeId: z.string().nullable(),
  handleRectNodeId: z.string().nullable(),
  transition: selectableTransitionSchema,
  targetGraphicNodeId: z.string().nullable(),
  colors: colorBlockSchema,
  spriteState: spriteStateSchema,
});

export const tmpInputFieldComponentSchema = z.object({
  type: z.literal('TMP_InputField'),
  enabled: z.boolean(),
  interactable: z.boolean(),
  text: z.string(),
  placeholderNodeId: z.string().nullable(),
  textComponentNodeId: z.string().nullable(),
  contentType: z.enum([
    'Standard',
    'Autocorrected',
    'IntegerNumber',
    'DecimalNumber',
    'Alphanumeric',
    'Name',
    'EmailAddress',
    'Password',
    'Pin',
    'Custom',
  ]),
  lineType: z.enum(['SingleLine', 'MultiLineNewline', 'MultiLineSubmit']),
  characterLimit: z.number().int().min(0),
  richText: z.boolean().optional(),
  customCaretColor: z.boolean().optional(),
  caretColor: rgbaSchema,
  selectionColor: rgbaSchema,
});

export const scrollbarComponentSchema = z.object({
  type: z.literal('Scrollbar'),
  enabled: z.boolean(),
  interactable: z.boolean(),
  handleRectNodeId: z.string().nullable(),
  direction: z.enum([
    'LeftToRight',
    'RightToLeft',
    'BottomToTop',
    'TopToBottom',
  ]),
  value: z.number().finite(),
  size: z.number().finite(),
  numberOfSteps: z.number().int().min(0),
  transition: selectableTransitionSchema,
  targetGraphicNodeId: z.string().nullable(),
  colors: colorBlockSchema,
  spriteState: spriteStateSchema,
});

export const scrollRectComponentSchema = z.object({
  type: z.literal('ScrollRect'),
  enabled: z.boolean(),
  contentNodeId: z.string().nullable(),
  viewportNodeId: z.string().nullable(),
  horizontal: z.boolean(),
  vertical: z.boolean(),
  movementType: z.enum(['Unrestricted', 'Elastic', 'Clamped']),
  elasticity: z.number().nonnegative(),
  inertia: z.boolean(),
  decelerationRate: z.number().min(0).max(1),
  scrollSensitivity: z.number().nonnegative(),
  horizontalScrollbarNodeId: z.string().nullable(),
  verticalScrollbarNodeId: z.string().nullable(),
});

export const rectMask2DSchema = z.object({
  type: z.literal('RectMask2D'),
  enabled: z.boolean(),
  padding: layoutPaddingSchema,
  softness: vec2Schema,
});

export const maskComponentSchema = z.object({
  type: z.literal('Mask'),
  enabled: z.boolean(),
  showMaskGraphic: z.boolean(),
});

export const softMaskComponentSchema = z.object({
  type: z.literal('SoftMask'),
  enabled: z.boolean(),
  showMaskGraphic: z.boolean(),
  maskingMode: z.enum(['SoftMasking', 'AntiAliasing', 'Normal']),
  softnessRange: z.object({
    min: z.number().min(0).max(1),
    max: z.number().min(0).max(1),
  }),
  downSamplingRate: z.enum(['None', 'x1', 'x2', 'x4', 'x8']),
  antiAliasingThreshold: z.number().min(0).max(1),
  alphaHitTest: z.boolean(),
});

export const softMaskableComponentSchema = z.object({
  type: z.literal('SoftMaskable'),
  enabled: z.boolean(),
  ignoreSelf: z.boolean(),
  ignoreChildren: z.boolean(),
  power: z.number().min(0.1).max(10),
});

export const maskingShapeComponentSchema = z.object({
  type: z.literal('MaskingShape'),
  enabled: z.boolean(),
  maskingMethod: z.enum(['Additive', 'Subtract']),
  showMaskGraphic: z.boolean(),
  softnessRange: z.object({
    min: z.number().min(0).max(1),
    max: z.number().min(0).max(1),
  }),
  antiAliasingThreshold: z.number().min(0).max(1),
  alphaHitTest: z.boolean(),
  raycastMethod: z.enum(['Auto', 'Additive', 'Subtract', 'Ignore']),
});

export const canvasGroupComponentSchema = z.object({
  type: z.literal('CanvasGroup'),
  enabled: z.boolean(),
  alpha: z.number().min(0).max(1),
  interactable: z.boolean(),
  blocksRaycasts: z.boolean(),
  ignoreParentGroups: z.boolean(),
});

export const canvasRendererComponentSchema = z.object({
  type: z.literal('CanvasRenderer'),
  enabled: z.boolean(),
  cullTransparentMesh: z.boolean(),
});

export const textAnchorSchema = z.enum([
  'UpperLeft',
  'UpperCenter',
  'UpperRight',
  'MiddleLeft',
  'MiddleCenter',
  'MiddleRight',
  'LowerLeft',
  'LowerCenter',
  'LowerRight',
]);

const horizontalOrVerticalLayoutFields = {
  enabled: z.boolean(),
  padding: layoutPaddingSchema,
  spacing: z.number().finite(),
  childAlignment: textAnchorSchema,
  reverseArrangement: z.boolean(),
  childControlWidth: z.boolean(),
  childControlHeight: z.boolean(),
  childScaleWidth: z.boolean(),
  childScaleHeight: z.boolean(),
  childForceExpandWidth: z.boolean(),
  childForceExpandHeight: z.boolean(),
};

export const horizontalLayoutGroupSchema = z.object({
  type: z.literal('HorizontalLayoutGroup'),
  ...horizontalOrVerticalLayoutFields,
});

export const verticalLayoutGroupSchema = z.object({
  type: z.literal('VerticalLayoutGroup'),
  ...horizontalOrVerticalLayoutFields,
});

export const gridLayoutGroupSchema = z.object({
  type: z.literal('GridLayoutGroup'),
  enabled: z.boolean(),
  padding: layoutPaddingSchema,
  cellSize: vec2Schema,
  spacing: vec2Schema,
  startCorner: z.enum(['UpperLeft', 'UpperRight', 'LowerLeft', 'LowerRight']),
  startAxis: z.enum(['Horizontal', 'Vertical']),
  childAlignment: textAnchorSchema,
  constraint: z.enum(['Flexible', 'FixedColumnCount', 'FixedRowCount']),
  constraintCount: z.number().int().min(1),
});

export const layoutElementSchema = z.object({
  type: z.literal('LayoutElement'),
  enabled: z.boolean(),
  ignoreLayout: z.boolean(),
  minWidth: z.number().finite(),
  minHeight: z.number().finite(),
  preferredWidth: z.number().finite(),
  preferredHeight: z.number().finite(),
  flexibleWidth: z.number().finite(),
  flexibleHeight: z.number().finite(),
  layoutPriority: z.number().int(),
});

export const contentSizeFitterSchema = z.object({
  type: z.literal('ContentSizeFitter'),
  enabled: z.boolean(),
  horizontalFit: z.enum(['Unconstrained', 'MinSize', 'PreferredSize']),
  verticalFit: z.enum(['Unconstrained', 'MinSize', 'PreferredSize']),
});

export const aspectRatioFitterSchema = z.object({
  type: z.literal('AspectRatioFitter'),
  enabled: z.boolean(),
  aspectMode: z.enum([
    'None',
    'WidthControlsHeight',
    'HeightControlsWidth',
    'FitInParent',
    'EnvelopeParent',
  ]),
  aspectRatio: z.number().positive(),
});

export const canvasComponentSchema = z.object({
  type: z.literal('Canvas'),
  enabled: z.boolean(),
  overrideSorting: z.boolean(),
  sortingOrder: z.number().int(),
  sortingLayerName: z.string(),
  overridePixelPerfect: z.boolean(),
  pixelPerfect: z.boolean(),
  additionalShaderChannels: z.number().int().optional(),
});

export const graphicRaycasterComponentSchema = z.object({
  type: z.literal('GraphicRaycaster'),
  enabled: z.boolean(),
  ignoreReversedGraphics: z.boolean(),
  blockingObjects: z.enum(['None', 'TwoD', 'ThreeD', 'All']),
  blockingMask: z.number().int().optional(),
});

export const uiComponentSchema = z.discriminatedUnion('type', [
  imageComponentSchema,
  rawImageComponentSchema,
  tmpTextComponentSchema,
  buttonComponentSchema,
  toggleComponentSchema,
  toggleGroupComponentSchema,
  sliderComponentSchema,
  tmpInputFieldComponentSchema,
  tmpDropdownComponentSchema,
  scrollbarComponentSchema,
  scrollRectComponentSchema,
  rectMask2DSchema,
  maskComponentSchema,
  softMaskComponentSchema,
  softMaskableComponentSchema,
  maskingShapeComponentSchema,
  canvasGroupComponentSchema,
  canvasRendererComponentSchema,
  canvasComponentSchema,
  graphicRaycasterComponentSchema,
  horizontalLayoutGroupSchema,
  verticalLayoutGroupSchema,
  gridLayoutGroupSchema,
  layoutElementSchema,
  contentSizeFitterSchema,
  aspectRatioFitterSchema,
]);

export const unityObjectRefBindingSchema = z.object({
  propertyPath: z.string(),
  kind: z.enum(['node', 'asset', 'builtin']),
  nodeId: z.string().optional(),
  componentType: z.string().optional(),
  componentIndex: z.number().int().optional(),
  assetGuid: z.string().optional(),
  localFileId: z.union([z.string(), z.number()]).optional(),
  assetPath: z.string().optional(),
  subAssetName: z.string().optional(),
});

export const unityPreservedNodeDataSchema = z.object({
  unitySourcePath: z.string().optional(),
  isNonRectTransform: z.boolean().optional(),
  localPosition: z
    .object({
      x: z.number().finite(),
      y: z.number().finite(),
      z: z.number().finite(),
    })
    .optional(),
  tag: z.string().optional(),
  layer: z.number().int().optional(),
  staticEditorFlags: z.number().int().optional(),
  localPositionZ: z.number().finite().optional(),
  localRotationX: z.number().finite().optional(),
  localRotationY: z.number().finite().optional(),
  localScaleZ: z.number().finite().optional(),
  hasCanvasRenderer: z.boolean().optional(),
  cullTransparentMesh: z.boolean().optional(),
  supportedComponentExtras: z
    .record(
      z.string(),
      z.object({
        actualTypeName: z.string().optional(),
        scriptGuid: z.string().optional(),
        serializedJson: z.string().optional(),
        objectRefs: z.array(unityObjectRefBindingSchema).optional(),
      })
    )
    .optional(),
  customComponents: z
    .array(
      z.object({
        typeName: z.string(),
        shortName: z.string(),
        scriptGuid: z.string().optional(),
        serializedJson: z.string(),
        objectRefs: z.array(unityObjectRefBindingSchema).optional(),
        isGraphicEffect: z.boolean().optional(),
      })
    )
    .optional(),
  unityEvents: z
    .array(
      z.object({
        componentType: z.string(),
        eventPropertyPath: z.string(),
        serializedJson: z.string(),
        objectRefs: z.array(unityObjectRefBindingSchema).optional(),
      })
    )
    .optional(),
});

export const propertyOverrideSchema = z.object({
  targetSourceNodeId: z.string().min(1),
  propertyPath: z.string().min(1),
  value: z.unknown(),
});

export const uiNodeSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  active: z.boolean(),
  locked: z.boolean().optional(),
  parentId: z.string().nullable(),
  childrenIds: z.array(z.string()),
  rectTransform: rectTransformSchema,
  components: z.array(uiComponentSchema),
  prefabInstance: z
    .object({
      prefabId: z.string().min(1),
      overrides: z.array(propertyOverrideSchema),
    })
    .optional(),
  sourcePrefabNodeId: z.string().optional(),
  unityPreservedData: unityPreservedNodeDataSchema.optional(),
});

export const prefabAssetSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: z.string(),
  source: z.enum(['local', 'unity-sync']),
  unityPrefabGuid: z.string().optional(),
  unityAssetPath: z.string().optional(),
  rootNodeId: z.string().min(1),
  nodes: z.record(z.string(), uiNodeSchema),
  importWarnings: z.array(z.string()).optional(),
  thumbnailUrl: z.string().optional(),
});

export const popupOptionsSchema = z.object({
  backdropColor: rgbaSchema,
  closeOnBackdropClick: z.boolean(),
  previewBackdropScreenId: z.string().nullable(),
});

export const uiComponentTypeSchema = z.enum([
  'Image',
  'RawImage',
  'TMP_Text',
  'Button',
  'Toggle',
  'ToggleGroup',
  'Slider',
  'TMP_InputField',
  'TMP_Dropdown',
  'Scrollbar',
  'ScrollRect',
  'RectMask2D',
  'Mask',
  'SoftMask',
  'SoftMaskable',
  'MaskingShape',
  'CanvasGroup',
  'CanvasRenderer',
  'Canvas',
  'GraphicRaycaster',
  'HorizontalLayoutGroup',
  'VerticalLayoutGroup',
  'GridLayoutGroup',
  'LayoutElement',
  'ContentSizeFitter',
  'AspectRatioFitter',
]);

export const alternativeKindSchema = z.enum(['state', 'visual', 'standalone']);

export const alternativePropertyOverrideSchema = z.object({
  targetNodeId: z.string().min(1),
  propertyPath: z.string().min(1),
  value: z.unknown(),
});

const screenAlternativeRawSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  kind: alternativeKindSchema,
  description: z.string().optional(),
  popupOptions: popupOptionsSchema.optional(),
  overrides: z.array(alternativePropertyOverrideSchema).optional(),
  addedComponents: z.record(z.string(), z.array(uiComponentSchema)).optional(),
  removedComponents: z
    .record(z.string(), z.array(uiComponentTypeSchema))
    .optional(),
  extraNodes: z.record(z.string(), uiNodeSchema).optional(),
  extraNodeInsertionOrder: z.record(z.string(), z.number().int().min(0)).optional(),
  rootNodeId: z.string().min(1).optional(),
  nodes: z.record(z.string(), uiNodeSchema).optional(),
});

function normalizeLegacyAlternative(val: unknown): unknown {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return val;
  const rec = val as Record<string, unknown>;
  const kind = rec.kind;
  const hasLegacyNodes =
    typeof rec.rootNodeId === 'string' &&
    rec.rootNodeId.length > 0 &&
    rec.nodes !== null &&
    typeof rec.nodes === 'object' &&
    !Array.isArray(rec.nodes) &&
    Object.keys(rec.nodes as Record<string, unknown>).length > 0;
  const hasDeltaFields =
    rec.overrides !== undefined ||
    rec.addedComponents !== undefined ||
    rec.removedComponents !== undefined ||
    rec.extraNodes !== undefined ||
    rec.extraNodeInsertionOrder !== undefined;

  if ((kind === 'state' || kind === 'visual') && hasLegacyNodes && !hasDeltaFields) {
    return {
      ...rec,
      kind: 'standalone',
    };
  }
  return val;
}

export const screenAlternativeSchema = z.preprocess(
  normalizeLegacyAlternative,
  screenAlternativeRawSchema.superRefine((alt, ctx) => {
    if (alt.kind === 'standalone') {
      if (!alt.rootNodeId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['rootNodeId'],
          message: 'Standalone alternative requires a non-empty rootNodeId.',
        });
      }
      if (!alt.nodes) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['nodes'],
          message: 'Standalone alternative requires a nodes dictionary.',
        });
      }
    }
  })
);

export const unityPrefabImportModeSchema = z.enum(['direct', 'variant']);

export const unityPrefabNodeBindingSchema = z.object({
  hierarchyPath: z.string(),
  siblingIndices: z.array(z.number().int().min(0)),
  originalName: z.string(),
});

export const screenUnityPrefabLinkSchema = z.object({
  mode: unityPrefabImportModeSchema,
  unityPrefabGuid: z.string().min(1),
  unityAssetPath: z.string().optional(),
  sourcePrefabName: z.string().min(1),
  sourcePrefabId: z.string().optional(),
  importedAt: z.string(),
  originalNodeMap: z.record(z.string(), unityPrefabNodeBindingSchema),
});

export const commentCategorySchema = z.enum(['note', 'spec', 'fix', 'question']);

export const commentReplySchema = z.object({
  id: z.string().min(1),
  author: z.string().optional(),
  body: z.string().min(1),
  createdAt: z.string(),
  updatedAt: z.string().optional(),
});

export const screenCommentSchema = z.object({
  id: z.string().min(1),
  number: z.number().int().min(1),
  alternativeId: z.string().nullable().optional(),
  nodeId: z.string().nullable().optional(),
  nodeNameSnapshot: z.string().optional(),
  position: vec2Schema,
  fallbackCanvasPosition: vec2Schema.optional(),
  category: commentCategorySchema,
  author: z.string().optional(),
  body: z.string().min(1),
  resolved: z.boolean(),
  resolvedAt: z.string().optional(),
  resolvedBy: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string().optional(),
  replies: z.array(commentReplySchema),
});

export const screenDocumentSchema = z.object({
  id: z.string().min(1),
  featureId: z.string().min(1),
  name: z.string().min(1),
  kind: z.enum(['screen', 'popup']),
  popupOptions: popupOptionsSchema.optional(),
  unityPrefabLink: screenUnityPrefabLinkSchema.optional(),
  rootNodeId: z.string().min(1),
  nodes: z.record(z.string(), uiNodeSchema),
  alternatives: z.record(z.string(), screenAlternativeSchema).optional(),
  alternativeOrder: z.array(z.string()).optional(),
  comments: z.array(screenCommentSchema).optional(),
  flowPosition: vec2Schema,
});

export const featureGroupSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  color: z.string(),
  screenIds: z.array(z.string()),
  entryScreenId: z.string().nullable(),
});

export const screenTransitionSchema = z.object({
  id: z.string().min(1),
  featureId: z.string().min(1),
  sourceScreenId: z.string().min(1),
  sourceAlternativeId: z.string().nullable().optional(),
  sourceButtonNodeId: z.string().min(1),
  action: z.enum(['openScreen', 'openPopup', 'closePopup', 'goBack']),
  targetScreenId: z.string().nullable(),
  targetAlternativeId: z.string().nullable().optional(),
  label: z.string().optional(),
});

export const uiStudioProjectSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  id: z.string().min(1),
  name: z.string().min(1),
  createdAt: z.string(),
  updatedAt: z.string(),
  canvasConfig: canvasScalerConfigSchema,
  devicePresets: z.array(devicePresetSchema).min(1),
  activeDevicePresetId: z.string().min(1),
  unityLink: z
    .object({
      projectPath: z.string(),
      scanFolders: z.array(z.string()),
      lastSyncedAt: z.string().optional(),
      unityEditorConnected: z.boolean().optional(),
      preferredEditorVersion: z.string().optional(),
    })
    .optional(),
  assets: z.object({
    sprites: z.record(z.string(), spriteAssetSchema),
    fonts: z.record(z.string(), fontAssetSchema),
    spriteAtlases: z.record(z.string(), spriteAtlasAssetSchema).optional(),
    tmpStyles: z.record(z.string(), tmpTextStyleDefinitionSchema).optional(),
    favorites: z.array(z.string()).optional(),
  }),
  prefabs: z.record(z.string(), prefabAssetSchema),
  features: z.record(z.string(), featureGroupSchema),
  featureOrder: z.array(z.string()),
  screens: z.record(z.string(), screenDocumentSchema),
  transitions: z.record(z.string(), screenTransitionSchema),
});

export const syncedAssetKindSchema = z.enum([
  'sprite',
  'font',
  'tmpFont',
  'atlas',
  'prefab',
  'other',
]);

export const syncedAssetRecordSchema = z.object({
  guid: z.string().min(1),
  assetPath: z.string(),
  kind: syncedAssetKindSchema,
  unityDependencyHash: z.string().optional(),
  fileMtimeMs: z.number().optional(),
  fileSize: z.number().optional(),
  metaMtimeMs: z.number().optional(),
  metaSize: z.number().optional(),
  dependencyGuids: z.array(z.string()),
  producedSpriteIds: z.array(z.string()).optional(),
  producedFontIds: z.array(z.string()).optional(),
  producedAtlasIds: z.array(z.string()).optional(),
  producedPrefabIds: z.array(z.string()).optional(),
});

export const unitySyncStatsSchema = z.object({
  added: z.number().int().min(0),
  modified: z.number().int().min(0),
  removed: z.number().int().min(0),
  unchanged: z.number().int().min(0),
  rasterized: z.number().int().min(0).optional(),
});

export const unitySyncCatalogSchema = z.object({
  projectPath: z.string(),
  syncedAt: z.string(),
  source: z.enum(['disk-scan', 'unity-editor', 'hybrid']),
  sprites: z.array(spriteAssetSchema),
  fonts: z.array(fontAssetSchema),
  spriteAtlases: z.array(spriteAtlasAssetSchema).optional(),
  tmpStyles: z.record(z.string(), tmpTextStyleDefinitionSchema).optional(),
  prefabs: z.array(prefabAssetSchema),
  warnings: z.array(z.string()),
  lastSyncStats: unitySyncStatsSchema.optional(),
});

export const unitySyncDeltaSchema = z.object({
  jobId: z.string().optional(),
  projectPath: z.string(),
  syncedAt: z.string(),
  exporterVersion: z.string().min(1),
  scanFolders: z.array(z.string()),
  fullReplace: z.boolean(),
  upsertedSprites: z.array(spriteAssetSchema),
  upsertedFonts: z.array(fontAssetSchema),
  upsertedSpriteAtlases: z.array(spriteAtlasAssetSchema).optional(),
  upsertedTmpStyles: z.record(z.string(), tmpTextStyleDefinitionSchema).optional(),
  upsertedPrefabs: z.array(prefabAssetSchema),
  removedGuids: z.array(z.string()),
  assetRecords: z.array(syncedAssetRecordSchema),
  stats: unitySyncStatsSchema,
  warnings: z.array(z.string()),
});

export const unitySyncDeltaBeginSchema = z.object({
  jobId: z.string().optional(),
  projectPath: z.string(),
  syncedAt: z.string(),
  exporterVersion: z.string().min(1),
  scanFolders: z.array(z.string()),
  fullReplace: z.boolean(),
  upsertedTmpStyles: z.record(z.string(), tmpTextStyleDefinitionSchema).optional(),
  removedGuids: z.array(z.string()).default([]),
  stats: unitySyncStatsSchema,
  warnings: z.array(z.string()).default([]),
});

export const unitySyncDeltaChunkSchema = z.object({
  sessionId: z.string().min(1),
  upsertedSprites: z.array(spriteAssetSchema).optional(),
  upsertedFonts: z.array(fontAssetSchema).optional(),
  upsertedSpriteAtlases: z.array(spriteAtlasAssetSchema).optional(),
  upsertedPrefabs: z.array(prefabAssetSchema).optional(),
  assetRecords: z.array(syncedAssetRecordSchema).optional(),
  warnings: z.array(z.string()).optional(),
});

export const unitySyncDeltaCommitSchema = z.object({
  sessionId: z.string().min(1),
  stats: unitySyncStatsSchema.optional(),
  warnings: z.array(z.string()).optional(),
});

export function isAdvancedLayoutComponent(componentType: string): boolean {
  return (ADVANCED_LAYOUT_COMPONENT_TYPES as readonly string[]).includes(
    componentType
  );
}

export function isAdvancedComponent(componentType: string): boolean {
  return (ADVANCED_COMPONENT_TYPES as readonly string[]).includes(
    componentType
  );
}

export function isLayoutGroupComponent(componentType: string): boolean {
  return (LAYOUT_GROUP_COMPONENT_TYPES as readonly string[]).includes(
    componentType
  );
}

export function validateProject(data: unknown) {
  return uiStudioProjectSchema.safeParse(data);
}
