import {
  AspectRatioFitterComponent,
  ButtonComponent,
  CanvasComponent,
  CanvasGroupComponent,
  CanvasRendererComponent,
  ContentSizeFitterComponent,
  createDefaultComponent,
  createRectTransform,
  GraphicRaycasterComponent,
  GridLayoutGroupComponent,
  HorizontalLayoutGroupComponent,
  ImageComponent,
  LayoutElementComponent,
  LayoutPadding,
  MaskComponent,
  NineSliceBorder,
  PrefabAsset,
  RawImageComponent,
  RectMask2DComponent,
  RGBA,
  SpriteRect,
  TextAnchor,
  TmpDropdownComponent,
  TmpTextComponent,
  ToggleGroupComponent,
  UIComponent,
  UINode,
  Vec2,
  VerticalLayoutGroupComponent,
} from '@unity-ui-studio/schema';

export interface ParsedTextureMeta {
  guid: string;
  textureType: number;
  spriteMode: number;
  spritePixelsPerUnit: number;
  border: NineSliceBorder;
  pivot: Vec2;
}

export function parseSimpleMetaGuid(metaText: string): string | null {
  const match = metaText.match(/^guid:\s*([a-f0-9]{32})/im);
  return match ? match[1].toLowerCase() : null;
}

/**
 * Parses a Unity TextureImporter .meta file (supports Unity 2021 through Unity 6).
 */
export function parseTextureMeta(metaText: string): ParsedTextureMeta | null {
  const guid = parseSimpleMetaGuid(metaText);
  if (!guid) return null;

  const textureTypeMatch = metaText.match(/^\s*textureType:\s*(\d+)/m);
  const spriteModeMatch = metaText.match(/^\s*spriteMode:\s*(\d+)/m);
  const ppuMatch = metaText.match(/^\s*spritePixelsToUnits:\s*([\d.]+)/m);
  const borderMatch = metaText.match(
    /^\s*spriteBorder:\s*\{x:\s*([\d.-]+),\s*y:\s*([\d.-]+),\s*z:\s*([\d.-]+),\s*w:\s*([\d.-]+)\}/m
  );
  const pivotMatch = metaText.match(
    /^\s*spritePivot:\s*\{x:\s*([\d.-]+),\s*y:\s*([\d.-]+)\}/m
  );

  return {
    guid,
    textureType: textureTypeMatch ? Number(textureTypeMatch[1]) : 0,
    spriteMode: spriteModeMatch ? Number(spriteModeMatch[1]) : 1,
    spritePixelsPerUnit: ppuMatch ? Number(ppuMatch[1]) || 100 : 100,
    border: borderMatch
      ? {
          left: Number(borderMatch[1]) || 0,
          bottom: Number(borderMatch[2]) || 0,
          right: Number(borderMatch[3]) || 0,
          top: Number(borderMatch[4]) || 0,
        }
      : { left: 0, bottom: 0, right: 0, top: 0 },
    pivot: pivotMatch
      ? { x: Number(pivotMatch[1]) || 0.5, y: Number(pivotMatch[2]) || 0.5 }
      : { x: 0.5, y: 0.5 },
  };
}

/**
 * Reads natural pixel dimensions from PNG, JPEG, or WebP headers without native dependencies.
 */
export function readImageDimensions(
  buf: Buffer
): { width: number; height: number } | null {
  if (buf.length < 24) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A, IHDR width at 16..19, height at 20..23
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return {
      width: buf.readUInt32BE(16),
      height: buf.readUInt32BE(20),
    };
  }

  // WebP: RIFF....WEBP
  if (
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8X' && buf.length >= 30) {
      const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
      return { width: w, height: h };
    }
    if (chunk === 'VP8 ' && buf.length >= 30) {
      const w = buf.readUInt16LE(26) & 0x3fff;
      const h = buf.readUInt16LE(28) & 0x3fff;
      return { width: w, height: h };
    }
    if (chunk === 'VP8L' && buf.length >= 25) {
      const bits = buf.readUInt32LE(21);
      const w = (bits & 0x3fff) + 1;
      const h = ((bits >> 14) & 0x3fff) + 1;
      return { width: w, height: h };
    }
  }

  // JPEG: FF D8
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) {
        offset++;
        continue;
      }
      const marker = buf[offset + 1];
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        const height = buf.readUInt16BE(offset + 5);
        const width = buf.readUInt16BE(offset + 7);
        return { width, height };
      }
      if (marker === 0xd9 || marker === 0xda) break;
      const segLen = buf.readUInt16BE(offset + 2);
      if (segLen < 2) break;
      offset += 2 + segLen;
    }
  }

  return null;
}

// Known Unity built-in uGUI / TextMeshPro script GUIDs
const GUID_UGUI_IMAGE = 'fe87c0e1cc204ed48ad3b37840f39efc';
const GUID_UGUI_RAW_IMAGE = '1344c3c82d62a2a41a3576d8abb8e3ea';
const GUID_UGUI_BUTTON = '4e29b1a8efbd4b44bb3f3716e73f07ff';
const GUID_UGUI_TOGGLE_GROUP = '2fafe2cfe61f6974895a912c3755e8f1';
const GUID_UGUI_GRAPHIC_RAYCASTER = 'dc42784cf147c0c48a680349fa168899';
const GUID_TMP_TEXT = 'f4688fdb7df04437aeb418b961361dc5';
const GUID_TMP_DROPDOWN = '7b743370ac3e4ec2a1668f5455a8ef8a';
const GUID_RECT_MASK_2D = '3312d7739989d2b4e91e6319e9a96d76';
const GUID_MASK = '31a19414c41e5ae4aae2af33fee712f6';
const GUID_HORIZONTAL_LAYOUT_GROUP = '30649d3a9faa99c48a7b1166b86bf2a0';
const GUID_VERTICAL_LAYOUT_GROUP = '59f8146938fff824cb5fd77236b75775';
const GUID_GRID_LAYOUT_GROUP = '8a8695521f0d02e499659fee002a26c2';
const GUID_CONTENT_SIZE_FITTER = '3245ec927659c4140ac4f8d17403cc18';
const GUID_LAYOUT_ELEMENT = '306cc8c2b49d7114eaa3623786fc2126';
const GUID_ASPECT_RATIO_FITTER = '86710e43de46f6f4bac7c8e50813a599';

const TEXT_ANCHOR_BY_ENUM: TextAnchor[] = [
  'UpperLeft',
  'UpperCenter',
  'UpperRight',
  'MiddleLeft',
  'MiddleCenter',
  'MiddleRight',
  'LowerLeft',
  'LowerCenter',
  'LowerRight',
];

function parseLayoutPadding(doc: string): LayoutPadding {
  const left = Number(doc.match(/^\s*m_Left:\s*([\d.-]+)/m)?.[1] ?? 0) || 0;
  const right = Number(doc.match(/^\s*m_Right:\s*([\d.-]+)/m)?.[1] ?? 0) || 0;
  const top = Number(doc.match(/^\s*m_Top:\s*([\d.-]+)/m)?.[1] ?? 0) || 0;
  const bottom = Number(doc.match(/^\s*m_Bottom:\s*([\d.-]+)/m)?.[1] ?? 0) || 0;
  return { left, right, top, bottom };
}

function parseBoolField(doc: string, field: string, fallback: boolean): boolean {
  const m = doc.match(new RegExp(`^\\s*${field}:\\s*(\\d+)`, 'm'));
  return m ? m[1] !== '0' : fallback;
}

function parseNumField(doc: string, field: string, fallback: number): number {
  const m = doc.match(new RegExp(`^\\s*${field}:\\s*([\\d.eE+-]+)`, 'm'));
  if (!m) return fallback;
  const v = Number(m[1]);
  return Number.isFinite(v) ? v : fallback;
}

function parseVec2(line: string | undefined, fallback: Vec2): Vec2 {
  if (!line) return fallback;
  const m = line.match(/\{x:\s*([\d.eE+-]+),\s*y:\s*([\d.eE+-]+)/);
  if (!m) return fallback;
  return { x: Number(m[1]) || 0, y: Number(m[2]) || 0 };
}

function parseColor(line: string | undefined): RGBA {
  if (!line) return { r: 1, g: 1, b: 1, a: 1 };
  const m = line.match(
    /\{r:\s*([\d.eE+-]+),\s*g:\s*([\d.eE+-]+),\s*b:\s*([\d.eE+-]+),\s*a:\s*([\d.eE+-]+)\}/
  );
  if (!m) return { r: 1, g: 1, b: 1, a: 1 };
  return {
    r: Math.min(1, Math.max(0, Number(m[1]))),
    g: Math.min(1, Math.max(0, Number(m[2]))),
    b: Math.min(1, Math.max(0, Number(m[3]))),
    a: Math.min(1, Math.max(0, Number(m[4]))),
  };
}

/**
 * Fallback YAML parser for standalone Unity UI .prefab files when the Unity Editor
 * live sync plugin isn't running. Recognizes GameObject, RectTransform, Image,
 * TMP_Text, Button, CanvasGroup, RectMask2D, and Mask. Prefab Variants (PrefabInstance
 * blocks) are flagged with a warning recommending Unity Editor Live Sync.
 */
export function parseSimpleUnityPrefabYaml(
  yamlText: string,
  prefabName: string,
  prefabGuid: string,
  unityAssetPath: string,
  spriteGuidToId: Map<string, string>
): PrefabAsset | null {
  const warnings: string[] = [];
  if (yamlText.includes('--- !u!1001 ')) {
    warnings.push(
      'Contains Nested Prefab / Prefab Variant references. Run Unity Editor Live Sync (Tools > Unity UI Studio) for 100% resolved geometry.'
    );
  }

  const docs = yamlText.split(/^--- !u!/m).slice(1);
  interface GoRaw {
    fileId: string;
    name: string;
    active: boolean;
  }
  interface RtRaw {
    fileId: string;
    goFileId: string;
    fatherRtId: string | null;
    childrenRtIds: string[];
    rt: ReturnType<typeof createRectTransform>;
  }

  const gameObjects = new Map<string, GoRaw>();
  const rectTransforms = new Map<string, RtRaw>();
  const goComponents = new Map<string, UIComponent[]>();

  const pushComp = (goId: string, comp: UIComponent) => {
    const list = goComponents.get(goId) ?? [];
    list.push(comp);
    goComponents.set(goId, list);
  };

  for (const doc of docs) {
    const headerMatch = doc.match(/^(\d+)\s+&(\d+)/);
    if (!headerMatch) continue;
    const classId = Number(headerMatch[1]);
    const fileId = headerMatch[2];

    if (classId === 1) {
      // GameObject
      const nameMatch = doc.match(/^\s*m_Name:\s*(.*)$/m);
      const activeMatch = doc.match(/^\s*m_IsActive:\s*(\d+)/m);
      gameObjects.set(fileId, {
        fileId,
        name: (nameMatch?.[1] ?? 'GameObject').trim() || 'GameObject',
        active: activeMatch ? activeMatch[1] !== '0' : true,
      });
    } else if (classId === 224) {
      // RectTransform
      const goMatch = doc.match(/^\s*m_GameObject:\s*\{fileID:\s*(\d+)/m);
      if (!goMatch) continue;
      const fatherMatch = doc.match(/^\s*m_Father:\s*\{fileID:\s*(\d+)/m);
      const childrenBlockMatch = doc.match(
        /^\s*m_Children:\s*\n((?:\s*-\s*\{fileID:\s*\d+\}\s*\n?)*)/m
      );
      const childrenRtIds: string[] = [];
      if (childrenBlockMatch) {
        for (const m of childrenBlockMatch[1].matchAll(/fileID:\s*(\d+)/g)) {
          childrenRtIds.push(m[1]);
        }
      }
      const anchorMin = parseVec2(
        doc.match(/^\s*m_AnchorMin:.*$/m)?.[0],
        { x: 0.5, y: 0.5 }
      );
      const anchorMax = parseVec2(
        doc.match(/^\s*m_AnchorMax:.*$/m)?.[0],
        { x: 0.5, y: 0.5 }
      );
      const anchoredPosition = parseVec2(
        doc.match(/^\s*m_AnchoredPosition:.*$/m)?.[0],
        { x: 0, y: 0 }
      );
      const sizeDelta = parseVec2(
        doc.match(/^\s*m_SizeDelta:.*$/m)?.[0],
        { x: 100, y: 100 }
      );
      const pivot = parseVec2(
        doc.match(/^\s*m_Pivot:.*$/m)?.[0],
        { x: 0.5, y: 0.5 }
      );
      const scale = parseVec2(
        doc.match(/^\s*m_LocalScale:.*$/m)?.[0],
        { x: 1, y: 1 }
      );
      const eulerMatch = doc.match(
        /^\s*m_LocalEulerAnglesHint:\s*\{x:\s*[\d.eE+-]+,\s*y:\s*[\d.eE+-]+,\s*z:\s*([\d.eE+-]+)\}/m
      );

      rectTransforms.set(fileId, {
        fileId,
        goFileId: goMatch[1],
        fatherRtId: fatherMatch && fatherMatch[1] !== '0' ? fatherMatch[1] : null,
        childrenRtIds,
        rt: createRectTransform({
          anchorMin,
          anchorMax,
          anchoredPosition,
          sizeDelta,
          pivot,
          rotationZ: eulerMatch ? Number(eulerMatch[1]) || 0 : 0,
          scale,
        }),
      });
    } else if (classId === 222) {
      // CanvasRenderer
      const goMatch = doc.match(/^\s*m_GameObject:\s*\{fileID:\s*(\d+)/m);
      if (!goMatch) continue;
      const cr = createDefaultComponent('CanvasRenderer') as CanvasRendererComponent;
      cr.cullTransparentMesh = parseBoolField(doc, 'm_CullTransparentMesh', true);
      pushComp(goMatch[1], cr);
    } else if (classId === 223) {
      // Nested Canvas (override sorting)
      const goMatch = doc.match(/^\s*m_GameObject:\s*\{fileID:\s*(\d+)/m);
      if (!goMatch) continue;
      const cv = createDefaultComponent('Canvas') as CanvasComponent;
      cv.enabled = parseBoolField(doc, 'm_Enabled', true);
      cv.overrideSorting = parseBoolField(doc, 'm_OverrideSorting', false);
      cv.sortingOrder = Math.round(parseNumField(doc, 'm_SortingOrder', 0));
      cv.overridePixelPerfect = parseBoolField(doc, 'm_OverridePixelPerfect', false);
      cv.pixelPerfect = parseBoolField(doc, 'm_PixelPerfect', false);
      pushComp(goMatch[1], cv);
    } else if (classId === 225) {
      // CanvasGroup
      const goMatch = doc.match(/^\s*m_GameObject:\s*\{fileID:\s*(\d+)/m);
      if (!goMatch) continue;
      const cg = createDefaultComponent('CanvasGroup') as CanvasGroupComponent;
      const alphaM = doc.match(/^\s*m_Alpha:\s*([\d.]+)/m);
      const intM = doc.match(/^\s*m_Interactable:\s*(\d+)/m);
      const blkM = doc.match(/^\s*m_BlocksRaycasts:\s*(\d+)/m);
      if (alphaM) cg.alpha = Number(alphaM[1]);
      if (intM) cg.interactable = intM[1] !== '0';
      if (blkM) cg.blocksRaycasts = blkM[1] !== '0';
      pushComp(goMatch[1], cg);
    } else if (classId === 114) {
      // MonoBehaviour
      const goMatch = doc.match(/^\s*m_GameObject:\s*\{fileID:\s*(\d+)/m);
      const scriptGuidMatch = doc.match(
        /^\s*m_Script:.*guid:\s*([a-f0-9]{32})/m
      );
      if (!goMatch || !scriptGuidMatch) continue;
      const goId = goMatch[1];
      const scriptGuid = scriptGuidMatch[1];

      if (
        scriptGuid === GUID_HORIZONTAL_LAYOUT_GROUP ||
        scriptGuid === GUID_VERTICAL_LAYOUT_GROUP
      ) {
        const isVert = scriptGuid === GUID_VERTICAL_LAYOUT_GROUP;
        const comp = createDefaultComponent(
          isVert ? 'VerticalLayoutGroup' : 'HorizontalLayoutGroup'
        ) as HorizontalLayoutGroupComponent | VerticalLayoutGroupComponent;
        comp.enabled = parseBoolField(doc, 'm_Enabled', true);
        comp.padding = parseLayoutPadding(doc);
        comp.spacing = parseNumField(doc, 'm_Spacing', 0);
        const alignIdx = Math.round(parseNumField(doc, 'm_ChildAlignment', 0));
        comp.childAlignment = TEXT_ANCHOR_BY_ENUM[alignIdx] ?? 'UpperLeft';
        comp.reverseArrangement = parseBoolField(doc, 'm_ReverseArrangement', false);
        comp.childControlWidth = parseBoolField(doc, 'm_ChildControlWidth', true);
        comp.childControlHeight = parseBoolField(doc, 'm_ChildControlHeight', true);
        comp.childScaleWidth = parseBoolField(doc, 'm_ChildScaleWidth', false);
        comp.childScaleHeight = parseBoolField(doc, 'm_ChildScaleHeight', false);
        comp.childForceExpandWidth = parseBoolField(doc, 'm_ChildForceExpandWidth', true);
        comp.childForceExpandHeight = parseBoolField(doc, 'm_ChildForceExpandHeight', true);
        pushComp(goId, comp);
      } else if (scriptGuid === GUID_GRID_LAYOUT_GROUP) {
        const comp = createDefaultComponent(
          'GridLayoutGroup'
        ) as GridLayoutGroupComponent;
        comp.enabled = parseBoolField(doc, 'm_Enabled', true);
        comp.padding = parseLayoutPadding(doc);
        comp.cellSize = parseVec2(doc.match(/^\s*m_CellSize:.*$/m)?.[0], {
          x: 100,
          y: 100,
        });
        comp.spacing = parseVec2(doc.match(/^\s*m_Spacing:.*$/m)?.[0], {
          x: 0,
          y: 0,
        });
        const cornerIdx = Math.round(parseNumField(doc, 'm_StartCorner', 0));
        comp.startCorner =
          (['UpperLeft', 'UpperRight', 'LowerLeft', 'LowerRight'] as const)[
            cornerIdx
          ] ?? 'UpperLeft';
        const axisIdx = Math.round(parseNumField(doc, 'm_StartAxis', 0));
        comp.startAxis = axisIdx === 1 ? 'Vertical' : 'Horizontal';
        const alignIdx = Math.round(parseNumField(doc, 'm_ChildAlignment', 0));
        comp.childAlignment = TEXT_ANCHOR_BY_ENUM[alignIdx] ?? 'UpperLeft';
        const constraintIdx = Math.round(parseNumField(doc, 'm_Constraint', 0));
        comp.constraint =
          (['Flexible', 'FixedColumnCount', 'FixedRowCount'] as const)[
            constraintIdx
          ] ?? 'Flexible';
        comp.constraintCount = Math.max(
          1,
          Math.round(parseNumField(doc, 'm_ConstraintCount', 2))
        );
        pushComp(goId, comp);
      } else if (scriptGuid === GUID_LAYOUT_ELEMENT) {
        const comp = createDefaultComponent(
          'LayoutElement'
        ) as LayoutElementComponent;
        comp.enabled = parseBoolField(doc, 'm_Enabled', true);
        comp.ignoreLayout = parseBoolField(doc, 'm_IgnoreLayout', false);
        comp.minWidth = parseNumField(doc, 'm_MinWidth', -1);
        comp.minHeight = parseNumField(doc, 'm_MinHeight', -1);
        comp.preferredWidth = parseNumField(doc, 'm_PreferredWidth', -1);
        comp.preferredHeight = parseNumField(doc, 'm_PreferredHeight', -1);
        comp.flexibleWidth = parseNumField(doc, 'm_FlexibleWidth', -1);
        comp.flexibleHeight = parseNumField(doc, 'm_FlexibleHeight', -1);
        comp.layoutPriority = Math.round(
          parseNumField(doc, 'm_LayoutPriority', 1)
        );
        pushComp(goId, comp);
      } else if (scriptGuid === GUID_CONTENT_SIZE_FITTER) {
        const comp = createDefaultComponent(
          'ContentSizeFitter'
        ) as ContentSizeFitterComponent;
        comp.enabled = parseBoolField(doc, 'm_Enabled', true);
        const hIdx = Math.round(parseNumField(doc, 'm_HorizontalFit', 0));
        const vIdx = Math.round(parseNumField(doc, 'm_VerticalFit', 0));
        const fitModes = ['Unconstrained', 'MinSize', 'PreferredSize'] as const;
        comp.horizontalFit = fitModes[hIdx] ?? 'Unconstrained';
        comp.verticalFit = fitModes[vIdx] ?? 'Unconstrained';
        pushComp(goId, comp);
      } else if (scriptGuid === GUID_ASPECT_RATIO_FITTER) {
        const comp = createDefaultComponent(
          'AspectRatioFitter'
        ) as AspectRatioFitterComponent;
        comp.enabled = parseBoolField(doc, 'm_Enabled', true);
        const modeIdx = Math.round(parseNumField(doc, 'm_AspectMode', 0));
        comp.aspectMode =
          (
            [
              'None',
              'WidthControlsHeight',
              'HeightControlsWidth',
              'FitInParent',
              'EnvelopeParent',
            ] as const
          )[modeIdx] ?? 'None';
        comp.aspectRatio = Math.max(
          0.01,
          parseNumField(doc, 'm_AspectRatio', 1)
        );
        pushComp(goId, comp);
      } else if (scriptGuid === GUID_UGUI_IMAGE) {
        const img = createDefaultComponent('Image') as ImageComponent;
        img.color = parseColor(doc.match(/^\s*m_Color:.*$/m)?.[0]);
        const spriteGuidM = doc.match(/^\s*m_Sprite:.*guid:\s*([a-f0-9]{32})/m);
        if (spriteGuidM) {
          img.spriteId = spriteGuidToId.get(spriteGuidM[1]) ?? null;
        }
        const typeM = doc.match(/^\s*m_Type:\s*(\d+)/m);
        const typeIdx = typeM ? Number(typeM[1]) : 0;
        img.imageType = (['Simple', 'Sliced', 'Tiled', 'Filled'] as const)[
          typeIdx
        ] ?? 'Simple';
        const presM = doc.match(/^\s*m_PreserveAspect:\s*(\d+)/m);
        if (presM) img.preserveAspect = presM[1] !== '0';
        const fillCenterM = doc.match(/^\s*m_FillCenter:\s*(\d+)/m);
        if (fillCenterM) img.fillCenter = fillCenterM[1] !== '0';
        const ppuM = doc.match(/^\s*m_PixelsPerUnitMultiplier:\s*([\d.]+)/m);
        if (ppuM) img.pixelsPerUnitMultiplier = Number(ppuM[1]) || 1;
        const fillAmtM = doc.match(/^\s*m_FillAmount:\s*([\d.]+)/m);
        if (fillAmtM) img.fillAmount = Number(fillAmtM[1]);
        pushComp(goId, img);
      } else if (scriptGuid === GUID_UGUI_RAW_IMAGE) {
        const raw = createDefaultComponent('RawImage') as RawImageComponent;
        raw.enabled = parseBoolField(doc, 'm_Enabled', true);
        raw.color = parseColor(doc.match(/^\s*m_Color:.*$/m)?.[0]);
        const texGuidM = doc.match(/^\s*m_Texture:.*guid:\s*([a-f0-9]{32})/m);
        if (texGuidM) {
          raw.textureId = spriteGuidToId.get(texGuidM[1]) ?? null;
        }
        raw.raycastTarget = parseBoolField(doc, 'm_RaycastTarget', true);
        raw.maskable = parseBoolField(doc, 'm_Maskable', true);
        pushComp(goId, raw);
      } else if (scriptGuid === GUID_UGUI_TOGGLE_GROUP) {
        const tg = createDefaultComponent('ToggleGroup') as ToggleGroupComponent;
        tg.enabled = parseBoolField(doc, 'm_Enabled', true);
        tg.allowSwitchOff = parseBoolField(doc, 'm_AllowSwitchOff', false);
        pushComp(goId, tg);
      } else if (scriptGuid === GUID_UGUI_GRAPHIC_RAYCASTER) {
        const gr = createDefaultComponent('GraphicRaycaster') as GraphicRaycasterComponent;
        gr.enabled = parseBoolField(doc, 'm_Enabled', true);
        gr.ignoreReversedGraphics = parseBoolField(doc, 'm_IgnoreReversedGraphics', true);
        const blkIdx = Math.round(parseNumField(doc, 'm_BlockingObjects', 0));
        gr.blockingObjects = (['None', 'TwoD', 'ThreeD', 'All'] as const)[blkIdx] ?? 'None';
        pushComp(goId, gr);
      } else if (scriptGuid === GUID_TMP_DROPDOWN) {
        const dd = createDefaultComponent('TMP_Dropdown') as TmpDropdownComponent;
        dd.enabled = parseBoolField(doc, 'm_Enabled', true);
        dd.interactable = parseBoolField(doc, 'm_Interactable', true);
        dd.value = Math.max(0, Math.round(parseNumField(doc, 'm_Value', 0)));
        dd.alphaFadeSpeed = parseNumField(doc, 'm_AlphaFadeSpeed', 0.15);
        pushComp(goId, dd);
      } else if (scriptGuid === GUID_UGUI_BUTTON) {
        const btn = createDefaultComponent('Button') as ButtonComponent;
        const intM = doc.match(/^\s*m_Interactable:\s*(\d+)/m);
        if (intM) btn.interactable = intM[1] !== '0';
        const trM = doc.match(/^\s*m_Transition:\s*(\d+)/m);
        if (trM) {
          const idx = Number(trM[1]);
          btn.transition =
            idx === 0 ? 'None' : idx === 2 ? 'SpriteSwap' : 'ColorTint';
        }
        pushComp(goId, btn);
      } else if (scriptGuid === GUID_TMP_TEXT) {
        const txt = createDefaultComponent('TMP_Text') as TmpTextComponent;
        const textM = doc.match(/^\s*m_text:\s*(.*)$/m);
        if (textM) {
          txt.text = textM[1].trim().replace(/^['"]|['"]$/g, '');
        }
        const sizeM = doc.match(/^\s*m_fontSize:\s*([\d.]+)/m);
        if (sizeM) txt.fontSize = Number(sizeM[1]) || 36;
        txt.color = parseColor(doc.match(/^\s*m_fontColor:.*$/m)?.[0]);
        txt.richText = parseBoolField(doc, 'm_isRichText', true);
        pushComp(goId, txt);
      } else if (scriptGuid === GUID_RECT_MASK_2D) {
        const rm = createDefaultComponent('RectMask2D') as RectMask2DComponent;
        pushComp(goId, rm);
      } else if (scriptGuid === GUID_MASK) {
        const msk = createDefaultComponent('Mask') as MaskComponent;
        msk.enabled = parseBoolField(doc, 'm_Enabled', true);
        const smg = doc.match(/^\s*m_ShowMaskGraphic:\s*(\d+)/m);
        if (smg) msk.showMaskGraphic = smg[1] !== '0';
        pushComp(goId, msk);
      }
    }
  }

  if (rectTransforms.size === 0) return null;

  // Find root RectTransform (father is null or not in rectTransforms)
  let rootRt: RtRaw | undefined;
  for (const rt of rectTransforms.values()) {
    if (!rt.fatherRtId || !rectTransforms.has(rt.fatherRtId)) {
      rootRt = rt;
      break;
    }
  }
  if (!rootRt) return null;

  const nodes: Record<string, UINode> = {};
  const rtIdToNodeId = new Map<string, string>();
  for (const rt of rectTransforms.values()) {
    rtIdToNodeId.set(rt.fileId, `up_${prefabGuid.slice(0, 8)}_${rt.fileId}`);
  }

  for (const rt of rectTransforms.values()) {
    const go = gameObjects.get(rt.goFileId);
    const nodeId = rtIdToNodeId.get(rt.fileId)!;
    const parentId = rt.fatherRtId
      ? (rtIdToNodeId.get(rt.fatherRtId) ?? null)
      : null;
    const childrenIds = rt.childrenRtIds
      .map((cid) => rtIdToNodeId.get(cid))
      .filter((cid): cid is string => Boolean(cid));

    nodes[nodeId] = {
      id: nodeId,
      name: go?.name ?? 'UIObject',
      active: go?.active ?? true,
      parentId,
      childrenIds,
      rectTransform: rt.rt,
      components: goComponents.get(rt.goFileId) ?? [],
    };
  }

  const rootNodeId = rtIdToNodeId.get(rootRt.fileId)!;

  // Infer category from Unity folder path
  const parts = unityAssetPath.replace(/\\/g, '/').split('/');
  const category = parts.length >= 3 ? parts[parts.length - 3] : 'Unity Prefabs';

  return {
    id: `unity_prefab_${prefabGuid}`,
    name: prefabName,
    category,
    source: 'unity-sync',
    unityPrefabGuid: prefabGuid,
    unityAssetPath: unityAssetPath.replace(/\\/g, '/'),
    rootNodeId,
    nodes,
    importWarnings: warnings.length > 0 ? Array.from(new Set(warnings)) : undefined,
  };
}

export interface ParsedUnitySpriteAtlasYaml {
  name?: string;
  isVariant: boolean;
  masterAtlasGuid?: string;
  packedSpriteGuids: string[];
  packableGuids: Array<{ fileId: string; guid: string }>;
}

/**
 * Parses a Unity `.spriteatlas` (v1) or `.spriteatlasv2` YAML asset to extract
 * its name, master atlas (for variant atlases), packed sprite GUIDs, and packable
 * asset/folder GUIDs (`fileID: 102900000` for folders, `21300000`/`2800000` for sprites/textures).
 */
export function parseUnitySpriteAtlasYaml(
  yamlText: string
): ParsedUnitySpriteAtlasYaml {
  const nameMatch = yamlText.match(/^\s*m_Name:\s*(.+?)\s*$/m);
  const name = nameMatch ? nameMatch[1].replace(/^['"]|['"]$/g, '').trim() : undefined;

  const masterMatch = yamlText.match(
    /^\s*m_MasterAtlas:\s*\{[^}]*guid:\s*([a-f0-9]{32})/m
  );
  const masterAtlasGuid = masterMatch?.[1];

  const extractListBlock = (keyRegex: RegExp): Array<{ fileId: string; guid: string }> => {
    const out: Array<{ fileId: string; guid: string }> = [];
    const lines = yamlText.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(keyRegex);
      if (!m) continue;
      const baseIndent = m[1].length;
      for (let j = i + 1; j < lines.length; j++) {
        const line = lines[j];
        if (!line.trim()) continue;
        const indentMatch = line.match(/^(\s*)/);
        const indent = indentMatch ? indentMatch[1].length : 0;
        const trimmed = line.trim();
        if (indent < baseIndent || (indent === baseIndent && !trimmed.startsWith('-'))) {
          break;
        }
        const refMatch = trimmed.match(
          /fileID:\s*(-?\d+),\s*guid:\s*([a-f0-9]{32})/
        );
        if (refMatch) {
          out.push({ fileId: refMatch[1], guid: refMatch[2] });
        }
      }
    }
    return out;
  };

  const packedRefs = extractListBlock(/^(\s*)m_PackedSprites:\s*$/);
  const packablesV1 = extractListBlock(/^(\s*)packables:\s*$/);
  const packablesV2 = extractListBlock(/^(\s*)m_Packables:\s*$/);

  const packedSpriteGuids = Array.from(new Set(packedRefs.map((r) => r.guid)));
  const packableGuids = [...packablesV1, ...packablesV2];

  return {
    name: name || undefined,
    isVariant: Boolean(masterAtlasGuid),
    masterAtlasGuid,
    packedSpriteGuids,
    packableGuids,
  };
}

export interface ParsedSubSpriteMeta {
  name: string;
  internalId: string;
  rect: SpriteRect;
  border: NineSliceBorder;
  pivot: Vec2;
}

/**
 * Parses `spriteSheet.sprites` from a Unity TextureImporter `.meta` file (`spriteMode: 2`).
 * Converts Unity's bottom-left pixel rect coordinates to top-left CSS/SVG pixel coordinates.
 */
export function parseMultiSpriteSheetMeta(
  metaText: string,
  textureWidth: number,
  textureHeight: number
): ParsedSubSpriteMeta[] {
  if (!metaText || textureWidth <= 0 || textureHeight <= 0) return [];
  const sheetIdx = metaText.indexOf('spriteSheet:');
  if (sheetIdx === -1) return [];
  const tail = metaText.slice(sheetIdx);
  const spritesMatch = tail.match(/\n(\s*)sprites:\s*\n/);
  if (!spritesMatch || spritesMatch.index === undefined) return [];

  const listIndent = spritesMatch[1].length;
  const listBody = tail.slice(spritesMatch.index + spritesMatch[0].length);
  const lines = listBody.split(/\r?\n/);

  // Split into individual `- serializedVersion:` / `- name:` item blocks
  const itemBlocks: string[][] = [];
  let current: string[] | null = null;

  for (const line of lines) {
    if (!line.trim()) continue;
    const indent = line.match(/^(\s*)/)?.[1].length ?? 0;
    const trimmed = line.trim();
    if (indent < listIndent || (indent === listIndent && !trimmed.startsWith('-'))) {
      break;
    }
    if (indent === listIndent && trimmed.startsWith('-')) {
      if (current) itemBlocks.push(current);
      current = [line];
    } else if (current) {
      current.push(line);
    }
  }
  if (current) itemBlocks.push(current);

  const results: ParsedSubSpriteMeta[] = [];
  for (const blockLines of itemBlocks) {
    const block = blockLines.join('\n');
    const nameM = block.match(/^\s*(?:-\s*)?name:\s*(.+?)\s*$/m);
    if (!nameM) continue;
    const name = nameM[1].replace(/^['"]|['"]$/g, '').trim();
    if (!name) continue;

    const rectSection = block.match(
      /^\s*rect:\s*\n((?:\s+[^\n]+\n?)*)/m
    )?.[1];
    if (!rectSection) continue;

    const rx = Number(rectSection.match(/^\s*x:\s*([\d.eE+-]+)/m)?.[1]);
    const ry = Number(rectSection.match(/^\s*y:\s*([\d.eE+-]+)/m)?.[1]);
    const rw = Number(rectSection.match(/^\s*width:\s*([\d.eE+-]+)/m)?.[1]);
    const rh = Number(rectSection.match(/^\s*height:\s*([\d.eE+-]+)/m)?.[1]);
    if (
      !Number.isFinite(rx) ||
      !Number.isFinite(ry) ||
      !Number.isFinite(rw) ||
      !Number.isFinite(rh) ||
      rw <= 0 ||
      rh <= 0
    ) {
      continue;
    }

    const internalId =
      block.match(/^\s*internalID:\s*(-?\d+)/m)?.[1] ?? '0';
    const borderM = block.match(
      /^\s*border:\s*\{x:\s*([\d.eE+-]+),\s*y:\s*([\d.eE+-]+),\s*z:\s*([\d.eE+-]+),\s*w:\s*([\d.eE+-]+)\}/m
    );
    const pivotM = block.match(
      /^\s*pivot:\s*\{x:\s*([\d.eE+-]+),\s*y:\s*([\d.eE+-]+)\}/m
    );

    const topY = Math.max(0, textureHeight - (ry + rh));
    results.push({
      name,
      internalId,
      rect: {
        x: rx,
        y: topY,
        width: rw,
        height: rh,
        textureWidth,
        textureHeight,
      },
      border: borderM
        ? {
            left: Number(borderM[1]) || 0,
            bottom: Number(borderM[2]) || 0,
            right: Number(borderM[3]) || 0,
            top: Number(borderM[4]) || 0,
          }
        : { left: 0, bottom: 0, right: 0, top: 0 },
      pivot: pivotM
        ? { x: Number(pivotM[1]) || 0.5, y: Number(pivotM[2]) || 0.5 }
        : { x: 0.5, y: 0.5 },
    });
  }

  return results;
}

export interface ParsedPsdLayerMeta {
  name: string;
  spriteId: string;
  layerId?: number;
  /** Unity bottom-left coordinates inside the 2D PSD Importer Mosaic Texture2D */
  unityRect: { x: number; y: number; width: number; height: number };
  border: NineSliceBorder;
  pivot: Vec2;
  isImported: boolean;
  isVisible: boolean;
}

export interface ParsedUnityPsdMeta {
  guid: string;
  isLayeredPsdImporter: boolean;
  spritePixelsPerUnit: number;
  layers: ParsedPsdLayerMeta[];
  /** Minimum bounding dimensions required to hold all mosaic rects (in pixels) */
  minMosaicWidth: number;
  minMosaicHeight: number;
}

/**
 * Parses a Unity `.psd.meta` / `.psb.meta` file (both `ScriptedImporter` from
 * `com.unity.2d.psdimporter` with `layeredSpriteImportData` + `m_PSDLayerData`,
 * and flat `TextureImporter` `.psd` files).
 */
export function parseUnityPsdImporterMeta(
  metaText: string
): ParsedUnityPsdMeta | null {
  const guid = parseSimpleMetaGuid(metaText);
  if (!guid) return null;

  const ppuMatch = metaText.match(/^\s*spritePixelsToUnits:\s*([\d.]+)/m);
  const spritePixelsPerUnit = ppuMatch ? Number(ppuMatch[1]) || 100 : 100;

  const isLayered = metaText.includes('layeredSpriteImportData:');
  if (!isLayered) {
    return {
      guid,
      isLayeredPsdImporter: false,
      spritePixelsPerUnit,
      layers: [],
      minMosaicWidth: 0,
      minMosaicHeight: 0,
    };
  }

  const splitYamlArraySection = (sectionKey: string): string[] => {
    const match = metaText.match(
      new RegExp(`\\n(\\s*)${sectionKey}:\\s*\\n`)
    );
    if (!match || match.index === undefined) return [];
    const listIndent = match[1].length;
    const body = metaText.slice(match.index + match[0].length);
    const lines = body.split(/\r?\n/);
    const blocks: string[][] = [];
    let cur: string[] | null = null;
    for (const line of lines) {
      if (!line.trim()) continue;
      const indent = line.match(/^(\s*)/)?.[1].length ?? 0;
      const trimmed = line.trim();
      if (indent < listIndent || (indent === listIndent && !trimmed.startsWith('-'))) {
        break;
      }
      if (indent === listIndent && trimmed.startsWith('-')) {
        if (cur) blocks.push(cur);
        cur = [line];
      } else if (cur) {
        cur.push(line);
      }
    }
    if (cur) blocks.push(cur);
    return blocks.map((b) => b.join('\n'));
  };

  // Parse PSD layer metadata (layerID, isImported, isVisible, mosaicPosition) keyed by spriteID
  const psdLayerMetaBySpriteId = new Map<
    string,
    { layerId?: number; isImported: boolean; isVisible: boolean; spriteName?: string }
  >();
  // In Unity 2D PSD Importer, the layer array key is typically `m_PSDLayerData` or `psdLayerData`
  const layerMetaBlocks = [
    ...splitYamlArraySection('m_PSDLayerData'),
    ...splitYamlArraySection('psdLayerData'),
  ];
  for (const block of layerMetaBlocks) {
    const sid = block.match(/^\s*(?:-\s*)?spriteID:\s*([a-f0-9]+)/m)?.[1];
    if (!sid) continue;
    const layerIdM = block.match(/^\s*(?:-\s*)?layerID:\s*(-?\d+)/m);
    const isImportedM = block.match(/^\s*(?:-\s*)?isImported:\s*(\d+)/m);
    const isVisibleM = block.match(/^\s*(?:-\s*)?isVisible:\s*(\d+)/m);
    const spriteNameM = block.match(/^\s*(?:-\s*)?spriteName:\s*(.+?)\s*$/m);
    psdLayerMetaBySpriteId.set(sid, {
      layerId: layerIdM ? Number(layerIdM[1]) : undefined,
      isImported: isImportedM ? isImportedM[1] !== '0' : true,
      isVisible: isVisibleM ? isVisibleM[1] !== '0' : true,
      spriteName: spriteNameM
        ? spriteNameM[1].replace(/^['"]|['"]$/g, '').trim()
        : undefined,
    });
  }

  // Fallback: also scan raw `layerID:` blocks if key name varies across Unity PSD Importer versions
  if (psdLayerMetaBySpriteId.size === 0) {
    const layerRegex =
      /spriteID:\s*([a-f0-9]{16,})[\s\S]{0,200}?layerID:\s*(-?\d+)[\s\S]{0,200}?isImported:\s*(\d+)[\s\S]{0,80}?isVisible:\s*(\d+)/g;
    let m: RegExpExecArray | null;
    while ((m = layerRegex.exec(metaText)) !== null) {
      psdLayerMetaBySpriteId.set(m[1], {
        layerId: Number(m[2]),
        isImported: m[3] !== '0',
        isVisible: m[4] !== '0',
      });
    }
  }

  const spriteBlocks = splitYamlArraySection('layeredSpriteImportData');
  const layers: ParsedPsdLayerMeta[] = [];
  let minMosaicWidth = 0;
  let minMosaicHeight = 0;

  for (const block of spriteBlocks) {
    const nameM = block.match(/^\s*(?:-\s*)?name:\s*(.+?)\s*$/m);
    if (!nameM) continue;
    const name = nameM[1].replace(/^['"]|['"]$/g, '').trim();
    if (!name) continue;

    const rectSection = block.match(
      /^\s*rect:\s*\n((?:\s+[^\n]+\n?)*)/m
    )?.[1];
    if (!rectSection) continue;
    const rx = Number(rectSection.match(/^\s*x:\s*([\d.eE+-]+)/m)?.[1]);
    const ry = Number(rectSection.match(/^\s*y:\s*([\d.eE+-]+)/m)?.[1]);
    const rw = Number(rectSection.match(/^\s*width:\s*([\d.eE+-]+)/m)?.[1]);
    const rh = Number(rectSection.match(/^\s*height:\s*([\d.eE+-]+)/m)?.[1]);
    if (
      !Number.isFinite(rx) ||
      !Number.isFinite(ry) ||
      !Number.isFinite(rw) ||
      !Number.isFinite(rh) ||
      rw <= 0 ||
      rh <= 0
    ) {
      continue;
    }

    const spriteId =
      block.match(/^\s*spriteID:\s*([a-f0-9]+)/m)?.[1] ?? `${name}_${rx}_${ry}`;
    const borderM = block.match(
      /^\s*border:\s*\{x:\s*([\d.eE+-]+),\s*y:\s*([\d.eE+-]+),\s*z:\s*([\d.eE+-]+),\s*w:\s*([\d.eE+-]+)\}/m
    );
    const pivotM = block.match(
      /^\s*pivot:\s*\{x:\s*([\d.eE+-]+),\s*y:\s*([\d.eE+-]+)\}/m
    );
    const extra = psdLayerMetaBySpriteId.get(spriteId);

    minMosaicWidth = Math.max(minMosaicWidth, Math.ceil(rx + rw));
    minMosaicHeight = Math.max(minMosaicHeight, Math.ceil(ry + rh));

    layers.push({
      name: extra?.spriteName || name,
      spriteId,
      layerId: extra?.layerId,
      unityRect: { x: rx, y: ry, width: rw, height: rh },
      border: borderM
        ? {
            left: Number(borderM[1]) || 0,
            bottom: Number(borderM[2]) || 0,
            right: Number(borderM[3]) || 0,
            top: Number(borderM[4]) || 0,
          }
        : { left: 0, bottom: 0, right: 0, top: 0 },
      pivot: pivotM
        ? { x: Number(pivotM[1]) || 0.5, y: Number(pivotM[2]) || 0.5 }
        : { x: 0.5, y: 0.5 },
      isImported: extra?.isImported ?? true,
      isVisible: extra?.isVisible ?? true,
    });
  }

  return {
    guid,
    isLayeredPsdImporter: true,
    spritePixelsPerUnit,
    layers,
    minMosaicWidth,
    minMosaicHeight,
  };
}
