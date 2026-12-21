export const SCHEMA_VERSION = '1.0.0' as const;
export const UNITY_SYNC_PROTOCOL_VERSION = '1.2.0' as const;

export const ADVANCED_LAYOUT_COMPONENT_TYPES = [
  'HorizontalLayoutGroup',
  'VerticalLayoutGroup',
  'GridLayoutGroup',
  'LayoutElement',
  'ContentSizeFitter',
  'AspectRatioFitter',
] as const;

export const ADVANCED_COMPONENT_TYPES = [
  ...ADVANCED_LAYOUT_COMPONENT_TYPES,
  'Canvas',
  'GraphicRaycaster',
] as const;

export type AdvancedLayoutComponentType =
  (typeof ADVANCED_LAYOUT_COMPONENT_TYPES)[number];

export type AdvancedComponentType = (typeof ADVANCED_COMPONENT_TYPES)[number];

export const LAYOUT_GROUP_COMPONENT_TYPES = [
  'HorizontalLayoutGroup',
  'VerticalLayoutGroup',
  'GridLayoutGroup',
] as const;

export type TextAnchor =
  | 'UpperLeft'
  | 'UpperCenter'
  | 'UpperRight'
  | 'MiddleLeft'
  | 'MiddleCenter'
  | 'MiddleRight'
  | 'LowerLeft'
  | 'LowerCenter'
  | 'LowerRight';

export interface LayoutPadding {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface Vec2 {
  x: number;
  y: number;
}

export interface RGBA {
  /** 0..1 */
  r: number;
  /** 0..1 */
  g: number;
  /** 0..1 */
  b: number;
  /** 0..1 */
  a: number;
}

export interface NineSliceBorder {
  /** Unity spriteBorder.x */
  left: number;
  /** Unity spriteBorder.y */
  bottom: number;
  /** Unity spriteBorder.z */
  right: number;
  /** Unity spriteBorder.w */
  top: number;
}

// ---------------------------------------------------------------------------
// Canvas & CanvasScaler (exact UnityEngine.UI.CanvasScaler parity)
// ---------------------------------------------------------------------------

export type UiScaleMode =
  | 'ConstantPixelSize'
  | 'ScaleWithScreenSize'
  | 'ConstantPhysicalSize';

export type ScreenMatchMode = 'MatchWidthOrHeight' | 'Expand' | 'Shrink';

export type PhysicalUnit =
  | 'Centimeters'
  | 'Millimeters'
  | 'Inches'
  | 'Points'
  | 'Picas';

export type CanvasRenderMode =
  | 'ScreenSpaceOverlay'
  | 'ScreenSpaceCamera'
  | 'WorldSpace';

export interface CanvasScalerConfig {
  /** Root Canvas render mode (Advanced Mode editable) */
  renderMode?: CanvasRenderMode;
  /** Root Canvas pixel perfect flag (Advanced Mode editable) */
  pixelPerfect?: boolean;
  /** Root Canvas sorting order (Advanced Mode editable) */
  sortingOrder?: number;
  /** Root Canvas target display index (Advanced Mode editable) */
  targetDisplay?: number;
  /** Plane distance when renderMode === 'ScreenSpaceCamera' */
  planeDistance?: number;
  uiScaleMode: UiScaleMode;
  scaleFactor: number;
  referenceResolution: Vec2;
  screenMatchMode: ScreenMatchMode;
  matchWidthOrHeight: number;
  physicalUnit: PhysicalUnit;
  fallbackScreenDPI: number;
  defaultSpriteDPI: number;
  referencePixelsPerUnit: number;
}

export interface DevicePreset {
  id: string;
  name: string;
  width: number;
  height: number;
  dpi?: number;
  category: 'mobile' | 'tablet' | 'desktop' | 'custom';
}

// ---------------------------------------------------------------------------
// RectTransform (canonical Unity Y-up local canvas units)
// ---------------------------------------------------------------------------

export interface RectTransformData {
  anchorMin: Vec2;
  anchorMax: Vec2;
  anchoredPosition: Vec2;
  sizeDelta: Vec2;
  pivot: Vec2;
  /** Degrees counter-clockwise (Unity Z rotation) */
  rotationZ: number;
  scale: Vec2;
}

// ---------------------------------------------------------------------------
// Assets (Sprites & Fonts — local uploads or Unity local sync)
// ---------------------------------------------------------------------------

export type AssetSource = 'local' | 'unity-sync';

export interface SpriteRect {
  /** Top-left X pixel coordinate inside the source texture */
  x: number;
  /** Top-left Y pixel coordinate inside the source texture */
  y: number;
  width: number;
  height: number;
  textureWidth: number;
  textureHeight: number;
}

export interface SpriteAsset {
  id: string;
  name: string;
  /** Relative path in project bundle (e.g. "assets/sprites/btn.png") or Unity asset path */
  path: string;
  /** URL resolved at runtime by web editor / bridge */
  url?: string;
  unityGuid?: string;
  unityAssetPath?: string;
  /** Sub-sprite name inside a Multi-Sprite texture or Unity built-in sprite name */
  unitySpriteName?: string;
  /** Sub-rectangle inside a Multi-Sprite sheet texture (top-left pixel coordinates) */
  spriteRect?: SpriteRect;
  width: number;
  height: number;
  pixelsPerUnit: number;
  border: NineSliceBorder;
  pivot: Vec2;
  source: AssetSource;
}

export interface SpriteAtlasAsset {
  id: string;
  name: string;
  /** Relative path in project bundle or Unity asset path (e.g. "Assets/.../MyAtlas.spriteatlas") */
  path: string;
  unityGuid?: string;
  unityAssetPath?: string;
  /** Ordered list of SpriteAsset IDs belonging to this SpriteAtlas */
  spriteIds: string[];
  isVariant?: boolean;
  masterAtlasId?: string | null;
  source: AssetSource;
}

export interface FontAsset {
  id: string;
  name: string;
  familyName: string;
  path: string;
  url?: string;
  format: 'ttf' | 'otf' | 'woff2';
  unityFontGuid?: string;
  unityTmpFontAssetGuid?: string;
  unityAssetPath?: string;
  source: AssetSource;
}

export interface TmpTextStyleDefinition {
  name: string;
  openingDefinition: string;
  closingDefinition: string;
}

// ---------------------------------------------------------------------------
// Supported uGUI Components (v1 — explicitly excluding Layout Groups)
// ---------------------------------------------------------------------------

export type ImageType = 'Simple' | 'Sliced' | 'Tiled' | 'Filled';
export type FillMethod =
  | 'Horizontal'
  | 'Vertical'
  | 'Radial90'
  | 'Radial180'
  | 'Radial360';

export interface ImageComponent {
  type: 'Image';
  enabled: boolean;
  spriteId: string | null;
  /** Optional SpriteAtlas ID from which this sprite was selected */
  spriteAtlasId?: string | null;
  color: RGBA;
  imageType: ImageType;
  preserveAspect: boolean;
  fillCenter: boolean;
  pixelsPerUnitMultiplier: number;
  fillMethod: FillMethod;
  fillOrigin: number;
  fillAmount: number;
  fillClockwise: boolean;
  raycastTarget: boolean;
  maskable: boolean;
}

export interface UvRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RawImageComponent {
  type: 'RawImage';
  enabled: boolean;
  /** References a texture/sprite entry in project.assets.sprites by ID */
  textureId: string | null;
  color: RGBA;
  uvRect: UvRect;
  raycastTarget: boolean;
  maskable: boolean;
}

export type TextHorizontalAlignment =
  | 'Left'
  | 'Center'
  | 'Right'
  | 'Justified'
  | 'Flush'
  | 'Geometry';

export type TextVerticalAlignment =
  | 'Top'
  | 'Middle'
  | 'Bottom'
  | 'Baseline'
  | 'Midline'
  | 'Capline'
  | 'Geometry';

export type TextOverflowMode =
  | 'Overflow'
  | 'Ellipsis'
  | 'Truncate'
  | 'Masking'
  | 'ScrollRect'
  | 'Page'
  | 'Linked';

export type TextWrappingMode =
  | 'NoWrap'
  | 'Normal'
  | 'PreserveWhitespace'
  | 'PreserveWhitespaceNoWrap';

export interface TmpFontStyleFlags {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strikethrough: boolean;
  upperCase: boolean;
  lowerCase: boolean;
  smallCaps?: boolean;
}

export interface TmpTextComponent {
  type: 'TMP_Text';
  enabled: boolean;
  text: string;
  fontId: string | null;
  fontSize: number;
  fontStyle: TmpFontStyleFlags;
  color: RGBA;
  horizontalAlignment: TextHorizontalAlignment;
  verticalAlignment: TextVerticalAlignment;
  wordWrapping: boolean;
  /** Exact Unity 6 TMP TextWrappingModes enum when available */
  textWrappingMode?: TextWrappingMode;
  overflowMode: TextOverflowMode;
  characterSpacing: number;
  lineSpacing: number;
  autoSize: boolean;
  fontSizeMin: number;
  fontSizeMax: number;
  outlineWidth: number;
  outlineColor: RGBA;
  /** TMP_Text.margin (left, top, right, bottom) affecting layout preferred size */
  margin?: LayoutPadding;
  /** Optional per-component TMP_StyleSheet override styles (takes precedence over project default tmpStyles) */
  styleSheetStyles?: Record<string, TmpTextStyleDefinition>;
  richText?: boolean;
  raycastTarget: boolean;
}

export type SelectableTransition =
  | 'None'
  | 'ColorTint'
  | 'SpriteSwap'
  | 'Animation';

export interface ColorBlockData {
  normalColor: RGBA;
  highlightedColor: RGBA;
  pressedColor: RGBA;
  selectedColor: RGBA;
  disabledColor: RGBA;
  colorMultiplier: number;
  fadeDuration: number;
}

export interface SpriteStateData {
  highlightedSpriteId: string | null;
  pressedSpriteId: string | null;
  selectedSpriteId: string | null;
  disabledSpriteId: string | null;
}

export interface ButtonComponent {
  type: 'Button';
  enabled: boolean;
  interactable: boolean;
  transition: SelectableTransition;
  targetGraphicNodeId: string | null;
  colors: ColorBlockData;
  spriteState: SpriteStateData;
}

export interface ToggleComponent {
  type: 'Toggle';
  enabled: boolean;
  interactable: boolean;
  isOn: boolean;
  transition: SelectableTransition;
  targetGraphicNodeId: string | null;
  graphicNodeId: string | null;
  colors: ColorBlockData;
  spriteState: SpriteStateData;
  /** Direct node reference to a node with a ToggleGroup component */
  toggleGroupNodeId?: string | null;
  /** Legacy/fallback name-based group resolution */
  toggleGroupName?: string;
}

export interface ToggleGroupComponent {
  type: 'ToggleGroup';
  enabled: boolean;
  allowSwitchOff: boolean;
}

export interface DropdownOptionData {
  text: string;
  imageId: string | null;
}

export interface TmpDropdownComponent {
  type: 'TMP_Dropdown';
  enabled: boolean;
  interactable: boolean;
  templateNodeId: string | null;
  captionTextNodeId: string | null;
  captionImageNodeId: string | null;
  itemTextNodeId: string | null;
  itemImageNodeId: string | null;
  value: number;
  options: DropdownOptionData[];
  alphaFadeSpeed: number;
  transition: SelectableTransition;
  targetGraphicNodeId: string | null;
  colors: ColorBlockData;
  spriteState: SpriteStateData;
}

export type SliderDirection =
  | 'LeftToRight'
  | 'RightToLeft'
  | 'BottomToTop'
  | 'TopToBottom';

export interface SliderComponent {
  type: 'Slider';
  enabled: boolean;
  interactable: boolean;
  direction: SliderDirection;
  minValue: number;
  maxValue: number;
  value: number;
  wholeNumbers: boolean;
  fillRectNodeId: string | null;
  handleRectNodeId: string | null;
  transition: SelectableTransition;
  targetGraphicNodeId: string | null;
  colors: ColorBlockData;
  spriteState: SpriteStateData;
}

export type InputContentType =
  | 'Standard'
  | 'Autocorrected'
  | 'IntegerNumber'
  | 'DecimalNumber'
  | 'Alphanumeric'
  | 'Name'
  | 'EmailAddress'
  | 'Password'
  | 'Pin'
  | 'Custom';

export type InputLineType =
  | 'SingleLine'
  | 'MultiLineNewline'
  | 'MultiLineSubmit';

export interface TmpInputFieldComponent {
  type: 'TMP_InputField';
  enabled: boolean;
  interactable: boolean;
  text: string;
  placeholderNodeId: string | null;
  textComponentNodeId: string | null;
  contentType: InputContentType;
  lineType: InputLineType;
  characterLimit: number;
  richText?: boolean;
  customCaretColor?: boolean;
  caretColor: RGBA;
  selectionColor: RGBA;
}

export type ScrollbarDirection =
  | 'LeftToRight'
  | 'RightToLeft'
  | 'BottomToTop'
  | 'TopToBottom';

export interface ScrollbarComponent {
  type: 'Scrollbar';
  enabled: boolean;
  interactable: boolean;
  handleRectNodeId: string | null;
  direction: ScrollbarDirection;
  value: number;
  size: number;
  numberOfSteps: number;
  transition: SelectableTransition;
  targetGraphicNodeId: string | null;
  colors: ColorBlockData;
  spriteState: SpriteStateData;
}

export type ScrollMovementType = 'Unrestricted' | 'Elastic' | 'Clamped';

export interface ScrollRectComponent {
  type: 'ScrollRect';
  enabled: boolean;
  contentNodeId: string | null;
  viewportNodeId: string | null;
  horizontal: boolean;
  vertical: boolean;
  movementType: ScrollMovementType;
  elasticity: number;
  inertia: boolean;
  decelerationRate: number;
  scrollSensitivity: number;
  horizontalScrollbarNodeId: string | null;
  verticalScrollbarNodeId: string | null;
}

export interface RectMask2DComponent {
  type: 'RectMask2D';
  enabled: boolean;
  padding: LayoutPadding;
  softness: Vec2;
}

export interface MaskComponent {
  type: 'Mask';
  enabled: boolean;
  showMaskGraphic: boolean;
}

export type SoftMaskingMode = 'SoftMasking' | 'AntiAliasing' | 'Normal';
export type SoftMaskDownSamplingRate = 'None' | 'x1' | 'x2' | 'x4' | 'x8';
export type MaskingShapeMethod = 'Additive' | 'Subtract';
export type MaskingShapeRaycastMethod = 'Auto' | 'Additive' | 'Subtract' | 'Ignore';

export interface SoftMaskComponent {
  type: 'SoftMask';
  enabled: boolean;
  showMaskGraphic: boolean;
  maskingMode: SoftMaskingMode;
  softnessRange: { min: number; max: number };
  downSamplingRate: SoftMaskDownSamplingRate;
  antiAliasingThreshold: number;
  alphaHitTest: boolean;
}

export interface SoftMaskableComponent {
  type: 'SoftMaskable';
  enabled: boolean;
  ignoreSelf: boolean;
  ignoreChildren: boolean;
  power: number;
}

export interface MaskingShapeComponent {
  type: 'MaskingShape';
  enabled: boolean;
  maskingMethod: MaskingShapeMethod;
  showMaskGraphic: boolean;
  softnessRange: { min: number; max: number };
  antiAliasingThreshold: number;
  alphaHitTest: boolean;
  raycastMethod: MaskingShapeRaycastMethod;
}

export interface CanvasGroupComponent {
  type: 'CanvasGroup';
  enabled: boolean;
  alpha: number;
  interactable: boolean;
  blocksRaycasts: boolean;
  ignoreParentGroups: boolean;
}

export interface CanvasRendererComponent {
  type: 'CanvasRenderer';
  enabled: boolean;
  cullTransparentMesh: boolean;
}

// ---------------------------------------------------------------------------
// Advanced Mode: Unity uGUI Layout Components (100% Unity 6 parity)
// ---------------------------------------------------------------------------

export interface HorizontalOrVerticalLayoutBase {
  enabled: boolean;
  padding: LayoutPadding;
  spacing: number;
  childAlignment: TextAnchor;
  reverseArrangement: boolean;
  childControlWidth: boolean;
  childControlHeight: boolean;
  childScaleWidth: boolean;
  childScaleHeight: boolean;
  childForceExpandWidth: boolean;
  childForceExpandHeight: boolean;
}

export interface HorizontalLayoutGroupComponent
  extends HorizontalOrVerticalLayoutBase {
  type: 'HorizontalLayoutGroup';
}

export interface VerticalLayoutGroupComponent
  extends HorizontalOrVerticalLayoutBase {
  type: 'VerticalLayoutGroup';
}

export type GridCorner =
  | 'UpperLeft'
  | 'UpperRight'
  | 'LowerLeft'
  | 'LowerRight';
export type GridAxis = 'Horizontal' | 'Vertical';
export type GridConstraint =
  | 'Flexible'
  | 'FixedColumnCount'
  | 'FixedRowCount';

export interface GridLayoutGroupComponent {
  type: 'GridLayoutGroup';
  enabled: boolean;
  padding: LayoutPadding;
  cellSize: Vec2;
  spacing: Vec2;
  startCorner: GridCorner;
  startAxis: GridAxis;
  childAlignment: TextAnchor;
  constraint: GridConstraint;
  constraintCount: number;
}

export interface LayoutElementComponent {
  type: 'LayoutElement';
  enabled: boolean;
  ignoreLayout: boolean;
  /** -1 means unset (matches Unity LayoutElement) */
  minWidth: number;
  minHeight: number;
  preferredWidth: number;
  preferredHeight: number;
  flexibleWidth: number;
  flexibleHeight: number;
  layoutPriority: number;
}

export type ContentFitMode = 'Unconstrained' | 'MinSize' | 'PreferredSize';

export interface ContentSizeFitterComponent {
  type: 'ContentSizeFitter';
  enabled: boolean;
  horizontalFit: ContentFitMode;
  verticalFit: ContentFitMode;
}

export type AspectRatioMode =
  | 'None'
  | 'WidthControlsHeight'
  | 'HeightControlsWidth'
  | 'FitInParent'
  | 'EnvelopeParent';

export interface AspectRatioFitterComponent {
  type: 'AspectRatioFitter';
  enabled: boolean;
  aspectMode: AspectRatioMode;
  aspectRatio: number;
}

export interface CanvasComponent {
  type: 'Canvas';
  enabled: boolean;
  overrideSorting: boolean;
  sortingOrder: number;
  sortingLayerName: string;
  overridePixelPerfect: boolean;
  pixelPerfect: boolean;
  additionalShaderChannels?: number;
}

export type BlockingObjectsMode = 'None' | 'TwoD' | 'ThreeD' | 'All';

export interface GraphicRaycasterComponent {
  type: 'GraphicRaycaster';
  enabled: boolean;
  ignoreReversedGraphics: boolean;
  blockingObjects: BlockingObjectsMode;
  blockingMask?: number;
}

export type UIComponent =
  | ImageComponent
  | RawImageComponent
  | TmpTextComponent
  | ButtonComponent
  | ToggleComponent
  | ToggleGroupComponent
  | SliderComponent
  | TmpInputFieldComponent
  | TmpDropdownComponent
  | ScrollbarComponent
  | ScrollRectComponent
  | RectMask2DComponent
  | MaskComponent
  | SoftMaskComponent
  | SoftMaskableComponent
  | MaskingShapeComponent
  | CanvasGroupComponent
  | CanvasRendererComponent
  | CanvasComponent
  | GraphicRaycasterComponent
  | HorizontalLayoutGroupComponent
  | VerticalLayoutGroupComponent
  | GridLayoutGroupComponent
  | LayoutElementComponent
  | ContentSizeFitterComponent
  | AspectRatioFitterComponent;

export type UIComponentType = UIComponent['type'];

// ---------------------------------------------------------------------------
// Lossless Unity Round-Trip Preservation (Project-Agnostic)
// ---------------------------------------------------------------------------

export interface UnityObjectRefBinding {
  propertyPath: string;
  kind: 'node' | 'asset' | 'builtin';
  nodeId?: string;
  componentType?: string;
  componentIndex?: number;
  assetGuid?: string;
  localFileId?: string | number;
  assetPath?: string;
  subAssetName?: string;
}

export interface UnityPreservedComponentData {
  typeName: string;
  shortName: string;
  scriptGuid?: string;
  serializedJson: string;
  objectRefs?: UnityObjectRefBinding[];
  /** True when the Unity component implements IMaterialModifier, IMeshModifier, or is a ParticleSystem */
  isGraphicEffect?: boolean;
}

export interface UnityPreservedEventData {
  componentType: string;
  eventPropertyPath: string;
  serializedJson: string;
  objectRefs?: UnityObjectRefBinding[];
}

export interface UnitySupportedComponentExtra {
  actualTypeName?: string;
  scriptGuid?: string;
  serializedJson?: string;
  objectRefs?: UnityObjectRefBinding[];
}

export interface UnityPreservedNodeData {
  unitySourcePath?: string;
  isNonRectTransform?: boolean;
  localPosition?: { x: number; y: number; z: number };
  tag?: string;
  layer?: number;
  staticEditorFlags?: number;
  localPositionZ?: number;
  localRotationX?: number;
  localRotationY?: number;
  localScaleZ?: number;
  hasCanvasRenderer?: boolean;
  cullTransparentMesh?: boolean;
  supportedComponentExtras?: Record<string, UnitySupportedComponentExtra>;
  customComponents?: UnityPreservedComponentData[];
  unityEvents?: UnityPreservedEventData[];
}

// ---------------------------------------------------------------------------
// GameObject Tree & Reusable Templates (stored under prefabs for schema compatibility)
// ---------------------------------------------------------------------------

export interface PropertyOverride {
  /** Target node inside template (relative sourceNodeId; root is template.rootNodeId) */
  targetSourceNodeId: string;
  /** Property path, e.g. "name", "active", "rectTransform.anchoredPosition", "component:TMP_Text.text" */
  propertyPath: string;
  value?: unknown;
}

export interface PrefabInstanceLink {
  prefabId: string;
  /** Only set on root of an instantiated template */
  overrides: PropertyOverride[];
}

export interface UINode {
  id: string;
  name: string;
  active: boolean;
  locked?: boolean;
  parentId: string | null;
  childrenIds: string[];
  rectTransform: RectTransformData;
  components: UIComponent[];
  /** When present, this node is an instance of a reusable Template (PrefabAsset) */
  prefabInstance?: PrefabInstanceLink;
  /** Maps an expanded/instantiated child back to its source node inside the template */
  sourcePrefabNodeId?: string;
  /** Project-agnostic preserved Unity metadata/scripts/events for 100% lossless round-trip */
  unityPreservedData?: UnityPreservedNodeData;
}

export interface PrefabAsset {
  id: string;
  name: string;
  category: string;
  source: AssetSource;
  unityPrefabGuid?: string;
  unityAssetPath?: string;
  rootNodeId: string;
  nodes: Record<string, UINode>;
  importWarnings?: string[];
  thumbnailUrl?: string;
}

// ---------------------------------------------------------------------------
// Features, Screens, Popups, and Macro Screen Transitions
// ---------------------------------------------------------------------------

export type ScreenKind = 'screen' | 'popup';
export type AlternativeKind = 'state' | 'visual' | 'standalone';
export type UnityPrefabImportMode = 'direct' | 'variant';

export interface UnityPrefabNodeBinding {
  /** Original GameObject hierarchy path relative to prefab root ("" for root, "Header/Title" for children) */
  hierarchyPath: string;
  /** Child index chain from prefab root ([] for root, [0, 2] for root->child(0)->child(2)) */
  siblingIndices: number[];
  /** Original GameObject name at import time (used for validation and fallback lookup) */
  originalName: string;
}

export interface ScreenUnityPrefabLink {
  /** 'direct' = overwrite original Unity prefab in-place retaining GUID; 'variant' = generate Unity Prefab Variant inheriting from GUID */
  mode: UnityPrefabImportMode;
  /** Original Unity prefab asset GUID retained across export and Unity import */
  unityPrefabGuid: string;
  /** Original Unity prefab AssetPath at import time (for alerts and diagnostics) */
  unityAssetPath?: string;
  /** Original Unity prefab name at import time */
  sourcePrefabName: string;
  /** Source catalog/project prefab ID */
  sourcePrefabId?: string;
  /** ISO timestamp when this prefab was imported into the feature */
  importedAt: string;
  /**
   * Maps imported UI Studio nodeId -> original Unity prefab GameObject locator.
   * Allows deterministic reconciliation of renames, duplicates (new IDs outside map),
   * additions, deletions, and duplicate sibling names.
   */
  originalNodeMap: Record<string, UnityPrefabNodeBinding>;
}

export interface PopupOptions {
  backdropColor: RGBA;
  closeOnBackdropClick: boolean;
  /** Optional screen shown behind the popup during WYSIWYG editing */
  previewBackdropScreenId: string | null;
}

export interface AlternativePropertyOverride {
  /**
   * Target node ID inside the base screen (`screen.nodes`),
   * OR expanded template child ID (`"<instanceNodeId>::<sourceNodeId>"`).
   */
  targetNodeId: string;
  /**
   * Supported paths:
   * - "active", "name"
   * - "rectTransform.<field>" (anchorMin, anchorMax, anchoredPosition, sizeDelta, pivot, rotationZ, scale)
   * - "component:<ComponentType>.<fieldPath>" (including "enabled" and nested paths)
   * - "prefabInstance.prefabId" (Visual Option template swap)
   */
  propertyPath: string;
  value?: unknown;
}

export interface ScreenAlternative {
  id: string;
  name: string;
  /**
   * 'state'      = Shared-hierarchy UI State (same Unity prefab; property & active overrides only)
   * 'visual'     = Shared-hierarchy Visual Option / Reskin (Unity Prefab Variant; overrides + components + template swap + extra decorative nodes)
   * 'standalone' = Independent full screen/popup tree (separate Unity prefab; full freeform editing)
   */
  kind: AlternativeKind;
  description?: string;
  popupOptions?: PopupOptions;

  // --- Shared-hierarchy delta fields (used by 'state' and 'visual') ---
  overrides?: AlternativePropertyOverride[];
  /** Visual Option only: components added onto existing base nodes */
  addedComponents?: Record<string, UIComponent[]>;
  /** Visual Option only: component types removed from existing base nodes */
  removedComponents?: Record<string, UIComponentType[]>;
  /** Visual Option only: extra decorative GameObjects added on top of base hierarchy */
  extraNodes?: Record<string, UINode>;
  /** Visual Option only: optional sibling insertion index for root extra nodes under base parents */
  extraNodeInsertionOrder?: Record<string, number>;

  // --- Independent full-tree fields (required on 'standalone', omitted on 'state'/'visual') ---
  rootNodeId?: string;
  nodes?: Record<string, UINode>;
}

/**
 * Returns true if the alternative inherits the base screen hierarchy via deltas ('state' or 'visual').
 */
export function isLinkedAlternative(
  alt: Pick<ScreenAlternative, 'kind'> | null | undefined
): boolean {
  return alt?.kind === 'state' || alt?.kind === 'visual';
}

export type CommentCategory = 'note' | 'spec' | 'fix' | 'question';

export interface CommentReply {
  id: string;
  author?: string;
  body: string;
  createdAt: string;
  updatedAt?: string;
}

export interface ScreenComment {
  id: string;
  /** Monotonic per-screen pin number (#1, #2, ...) */
  number: number;
  /** Optional alternative/state ID on this screen; null/undefined = Default view */
  alternativeId?: string | null;
  /** Optional anchored UINode ID (including expanded prefab child "inst::src"); null/undefined = screen/popup canvas */
  nodeId?: string | null;
  /** Snapshot of anchored node name at creation/update time (shown if detached after node deletion) */
  nodeNameSnapshot?: string;
  /**
   * Normalized pin position (top-left origin, 0..1):
   * - When anchored to a node: relative to the node's visual rect
   * - When unanchored: relative to the logical Unity Canvas frame
   */
  position: Vec2;
  /** Last known normalized canvas position (0..1) used to gracefully detach if anchored node is deleted */
  fallbackCanvasPosition?: Vec2;
  category: CommentCategory;
  author?: string;
  body: string;
  resolved: boolean;
  resolvedAt?: string;
  resolvedBy?: string;
  createdAt: string;
  updatedAt?: string;
  replies: CommentReply[];
}

export interface ScreenDocument {
  id: string;
  featureId: string;
  name: string;
  kind: ScreenKind;
  popupOptions?: PopupOptions;
  /** When present, links this Screen/Popup to an existing Unity Prefab (Direct in-place update or Prefab Variant) */
  unityPrefabLink?: ScreenUnityPrefabLink;
  rootNodeId: string;
  nodes: Record<string, UINode>;
  /** Optional visual alternatives or UI states for this screen/popup */
  alternatives?: Record<string, ScreenAlternative>;
  alternativeOrder?: string[];
  /** Optional Studio-only comments and handoff notes (omitted on Unity export) */
  comments?: ScreenComment[];
  flowPosition: Vec2;
}

export interface FeatureGroup {
  id: string;
  name: string;
  description: string;
  color: string;
  screenIds: string[];
  entryScreenId: string | null;
}

export type TransitionAction =
  | 'openScreen'
  | 'openPopup'
  | 'closePopup'
  | 'goBack';

export interface ScreenTransition {
  id: string;
  featureId: string;
  sourceScreenId: string;
  /** Optional source alternative/state ID on sourceScreenId; null/undefined = Default view */
  sourceAlternativeId?: string | null;
  sourceButtonNodeId: string;
  action: TransitionAction;
  targetScreenId: string | null;
  /** Optional target alternative/state ID on targetScreenId; null/undefined = Default view */
  targetAlternativeId?: string | null;
  label?: string;
}

export interface UnityProjectLink {
  projectPath: string;
  scanFolders: string[];
  lastSyncedAt?: string;
  unityEditorConnected?: boolean;
  preferredEditorVersion?: string;
}

export type AssetFavoriteKind = 'template' | 'sprite' | 'atlas' | 'font';

export function makeAssetFavoriteKey(kind: AssetFavoriteKind, id: string): string {
  return `${kind}:${id}`;
}

export interface UIStudioProject {
  schemaVersion: typeof SCHEMA_VERSION;
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  canvasConfig: CanvasScalerConfig;
  devicePresets: DevicePreset[];
  activeDevicePresetId: string;
  unityLink?: UnityProjectLink;
  assets: {
    sprites: Record<string, SpriteAsset>;
    fonts: Record<string, FontAsset>;
    spriteAtlases?: Record<string, SpriteAtlasAsset>;
    /** Project-level TextMeshPro StyleSheet definitions keyed by style name */
    tmpStyles?: Record<string, TmpTextStyleDefinition>;
    /** Tagged favorite asset keys ("template:<id>", "sprite:<id>", "atlas:<id>", "font:<id>") */
    favorites?: string[];
  };
  prefabs: Record<string, PrefabAsset>;
  features: Record<string, FeatureGroup>;
  featureOrder: string[];
  screens: Record<string, ScreenDocument>;
  transitions: Record<string, ScreenTransition>;
}

// ---------------------------------------------------------------------------
// Unified Incremental Unity Sync Contracts (Unity CLI + Live Editor)
// ---------------------------------------------------------------------------

export type SyncedAssetKind =
  | 'sprite'
  | 'font'
  | 'tmpFont'
  | 'atlas'
  | 'prefab'
  | 'other';

export interface SyncedAssetRecord {
  guid: string;
  assetPath: string;
  kind: SyncedAssetKind;
  /** Unity AssetDatabase.GetAssetDependencyHash(path) */
  unityDependencyHash?: string;
  /** Fast disk stat fingerprints for Stage 1 pre-flight change detection */
  fileMtimeMs?: number;
  fileSize?: number;
  metaMtimeMs?: number;
  metaSize?: number;
  /** Direct/transitive Unity asset GUIDs this asset depends on */
  dependencyGuids: string[];
  /** Catalog output IDs produced by this source GUID */
  producedSpriteIds?: string[];
  producedFontIds?: string[];
  producedAtlasIds?: string[];
  producedPrefabIds?: string[];
}

export interface UnityIncrementalSyncState {
  schemaVersion: 2;
  exporterVersion: string;
  projectPath: string;
  scanFolders: string[];
  lastSyncedAt: string;
  assetsByGuid: Record<string, SyncedAssetRecord>;
  /** Tracked C# script mtime/size fingerprint to catch custom component serialization changes */
  scriptSignature?: string;
}

export interface UnitySyncStats {
  added: number;
  modified: number;
  removed: number;
  unchanged: number;
  rasterized?: number;
}

export interface UnitySyncCatalog {
  projectPath: string;
  syncedAt: string;
  source: 'unity-editor' | 'disk-scan' | 'hybrid';
  sprites: SpriteAsset[];
  fonts: FontAsset[];
  spriteAtlases?: SpriteAtlasAsset[];
  tmpStyles?: Record<string, TmpTextStyleDefinition>;
  prefabs: PrefabAsset[];
  warnings: string[];
  lastSyncStats?: UnitySyncStats;
}

export interface UnityPrefabSummary {
  id: string;
  name: string;
  category: string;
  source: AssetSource;
  unityPrefabGuid?: string;
  unityAssetPath?: string;
  nodeCount: number;
  /** Deterministic content hash so Web Editor can invalidate modified cached templates */
  contentHash?: string;
}

export interface UnitySyncCatalogSummary {
  projectPath: string;
  syncedAt: string;
  source: 'unity-editor' | 'disk-scan' | 'hybrid';
  sprites: SpriteAsset[];
  fonts: FontAsset[];
  spriteAtlases: SpriteAtlasAsset[];
  tmpStyles?: Record<string, TmpTextStyleDefinition>;
  prefabs: UnityPrefabSummary[];
  warnings: string[];
  lastSyncStats?: UnitySyncStats;
}

export interface UnitySyncDeltaPayload {
  jobId?: string;
  projectPath: string;
  syncedAt: string;
  exporterVersion: string;
  scanFolders: string[];
  fullReplace: boolean;
  upsertedSprites: SpriteAsset[];
  upsertedFonts: FontAsset[];
  upsertedSpriteAtlases?: SpriteAtlasAsset[];
  upsertedTmpStyles?: Record<string, TmpTextStyleDefinition>;
  upsertedPrefabs: PrefabAsset[];
  removedGuids: string[];
  assetRecords: SyncedAssetRecord[];
  stats: UnitySyncStats;
  warnings: string[];
}

export interface UnitySyncDeltaBeginPayload {
  jobId?: string;
  projectPath: string;
  syncedAt: string;
  exporterVersion: string;
  scanFolders: string[];
  fullReplace: boolean;
  upsertedTmpStyles?: Record<string, TmpTextStyleDefinition>;
  removedGuids: string[];
  stats: UnitySyncStats;
  warnings: string[];
}

export interface UnitySyncDeltaChunkPayload {
  sessionId: string;
  upsertedSprites?: SpriteAsset[];
  upsertedFonts?: FontAsset[];
  upsertedSpriteAtlases?: SpriteAtlasAsset[];
  upsertedPrefabs?: PrefabAsset[];
  assetRecords?: SyncedAssetRecord[];
  warnings?: string[];
}

export interface UnitySyncDeltaCommitPayload {
  sessionId: string;
  stats?: UnitySyncStats;
  warnings?: string[];
}

export interface UnityInstalledEditorInfo {
  version: string;
  architecture: string;
  location: string;
  isDefault?: boolean;
}

export interface UnityRunningEditorInfo {
  pid: number;
  projectPath: string;
  projectName?: string;
  editorVersion: string | null;
  port?: number | null;
  hasPipeline: boolean;
  reachable: boolean;
}

export interface UnityRegisteredProjectInfo {
  name: string;
  path: string;
  editorVersion?: string | null;
}

export interface UnityEnvironmentStatus {
  platform: 'win32' | 'darwin' | 'linux' | string;
  cliInstalled: boolean;
  cliVersion?: string | null;
  cliPath?: string | null;
  installedEditors: UnityInstalledEditorInfo[];
  runningEditors: UnityRunningEditorInfo[];
  registeredProjects: UnityRegisteredProjectInfo[];
  authLoggedIn?: boolean | null;
  authUser?: string | null;
  licenseActive?: boolean | null;
}

export type UnitySyncStepId =
  | 'cli'
  | 'project'
  | 'diff'
  | 'editor'
  | 'license'
  | 'package'
  | 'unity-sync'
  | 'apply';

export type UnitySyncStepStatus =
  | 'pending'
  | 'running'
  | 'done'
  | 'skipped'
  | 'warning'
  | 'error';

export interface UnitySyncStepState {
  id: UnitySyncStepId;
  label: string;
  status: UnitySyncStepStatus;
  detail?: string;
  progress?: number;
}

export type UnitySyncActionRequiredKind =
  | 'auth-login'
  | 'license-activate'
  | 'missing-editor-version'
  | 'focus-unity-editor'
  | 'compile-errors'
  | 'unsupported-unity-version';

export interface UnitySyncActionRequired {
  kind: UnitySyncActionRequiredKind;
  title: string;
  message: string;
  details?: string[];
  canAutoFix?: boolean;
  requiredEditorVersion?: string;
  installedEditors?: UnityInstalledEditorInfo[];
}

export type UnitySyncMode =
  | 'fast-noop'
  | 'fast-prune'
  | 'headless-cli'
  | 'live-pipeline'
  | 'live-bridge';

export type UnitySyncJobStatus =
  | 'running'
  | 'awaiting-action'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface UnitySyncJobSummary {
  sprites: number;
  nineSlice: number;
  atlases: number;
  fonts: number;
  prefabs: number;
  warnings: string[];
}

export interface UnitySyncJobSnapshot {
  jobId: string;
  projectPath: string;
  scanFolders: string[];
  forceFull: boolean;
  editorVersion?: string;
  status: UnitySyncJobStatus;
  mode?: UnitySyncMode;
  progress: number;
  stageLabel: string;
  steps: UnitySyncStepState[];
  logs: string[];
  startedAt: string;
  finishedAt?: string;
  elapsedMs: number;
  stats?: UnitySyncStats;
  summary?: UnitySyncJobSummary;
  actionRequired?: UnitySyncActionRequired;
  error?: {
    title: string;
    message: string;
    hint?: string;
    details?: string[];
  };
}

export type UnitySyncEditorResolution =
  | { action: 'install' }
  | { action: 'use-installed'; editorVersion: string; editorPath?: string }
  | { action: 'use-manual-path'; editorPath: string };
