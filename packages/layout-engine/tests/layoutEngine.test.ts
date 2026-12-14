import { describe, expect, it } from 'vitest';
import {
  ButtonComponent,
  createBlankProject,
  createDefaultComponent,
  createNode,
  createRectTransform,
  createStretchFullRectTransform,
  DEFAULT_CANVAS_CONFIG,
  ImageComponent,
  TmpTextComponent,
} from '@unity-ui-studio/schema';
import {
  applyAnchorPreset,
  applyStretchOffsets,
  computeCanvasMetrics,
  computeNineSlicePatches,
  computeSingleRectTransform,
  expandNodeTreeWithPrefabs,
  getStretchOffsets,
  reanchorPreservingVisualRect,
  reparentPreservingVisualRect,
  repivotPreservingVisualRect,
  resizeRectFromHandle,
  resolveTreeLayout,
  UNITY_ANCHOR_PRESETS,
} from '../src/index.js';

describe('CanvasScaler exact Unity math', () => {
  it('matches Unity ScaleWithScreenSize Expand (1080x2160)', () => {
    // Exact reference resolution -> scaleFactor 1, logical 1080x2160
    const ref = computeCanvasMetrics(DEFAULT_CANVAS_CONFIG, { x: 1080, y: 2160 });
    expect(ref.scaleFactor).toBeCloseTo(1, 6);
    expect(ref.canvasWidth).toBeCloseTo(1080, 4);
    expect(ref.canvasHeight).toBeCloseTo(2160, 4);

    // Taller phone (iPhone 16: 1179x2556) -> min(1179/1080, 2556/2160) = 1.0916667
    const tall = computeCanvasMetrics(DEFAULT_CANVAS_CONFIG, { x: 1179, y: 2556 });
    expect(tall.scaleFactor).toBeCloseTo(1179 / 1080, 6);
    expect(tall.canvasWidth).toBeCloseTo(1080, 4);
    expect(tall.canvasHeight).toBeCloseTo(2556 / (1179 / 1080), 4);

    // Wider tablet (iPad 1536x2048) -> min(1536/1080, 2048/2160) = 2048/2160
    const ipad = computeCanvasMetrics(DEFAULT_CANVAS_CONFIG, { x: 1536, y: 2048 });
    expect(ipad.scaleFactor).toBeCloseTo(2048 / 2160, 6);
    expect(ipad.canvasHeight).toBeCloseTo(2160, 4);
    expect(ipad.canvasWidth).toBeCloseTo(1536 / (2048 / 2160), 4);
  });

  it('matches MatchWidthOrHeight logarithmic interpolation (base 2)', () => {
    const cfg = {
      ...DEFAULT_CANVAS_CONFIG,
      screenMatchMode: 'MatchWidthOrHeight' as const,
      matchWidthOrHeight: 0.5,
      referenceResolution: { x: 1000, y: 2000 },
    };
    const m = computeCanvasMetrics(cfg, { x: 2000, y: 8000 });
    // log2(2) = 1, log2(4) = 2 -> avg = 1.5 -> 2^1.5 = sqrt(8)
    expect(m.scaleFactor).toBeCloseTo(Math.pow(2, 1.5), 6);
  });

  it('matches Shrink and ConstantPixelSize modes', () => {
    const shrink = computeCanvasMetrics(
      { ...DEFAULT_CANVAS_CONFIG, screenMatchMode: 'Shrink' },
      { x: 1536, y: 2048 }
    );
    expect(shrink.scaleFactor).toBeCloseTo(1536 / 1080, 6);

    const constPx = computeCanvasMetrics(
      { ...DEFAULT_CANVAS_CONFIG, uiScaleMode: 'ConstantPixelSize', scaleFactor: 2 },
      { x: 1000, y: 2000 }
    );
    expect(constPx.canvasWidth).toBeCloseTo(500, 6);
    expect(constPx.canvasHeight).toBeCloseTo(1000, 6);
  });
});

describe('RectTransform exact Unity math', () => {
  it('computes point-anchored and stretched rects identically to Unity', () => {
    const rt = createRectTransform({
      anchorMin: { x: 0, y: 1 },
      anchorMax: { x: 1, y: 1 },
      pivot: { x: 0.5, y: 1 },
      anchoredPosition: { x: 0, y: -40 },
      sizeDelta: { x: -100, y: 120 },
    });
    const c = computeSingleRectTransform('header', rt, 1080, 2160);
    expect(c.width).toBeCloseTo(980, 4);
    expect(c.height).toBeCloseTo(120, 4);
    expect(c.left).toBeCloseTo(50, 4);
    expect(c.right).toBeCloseTo(1030, 4);
    expect(c.top).toBeCloseTo(2120, 4);
    expect(c.bottom).toBeCloseTo(2000, 4);
    expect(c.stretchOffsets.left).toBeCloseTo(50, 4);
    expect(c.stretchOffsets.right).toBeCloseTo(50, 4);
  });

  it('round-trips Stretch Inspector Left/Right/Top/Bottom offsets with arbitrary pivot', () => {
    const rt = createRectTransform({
      anchorMin: { x: 0, y: 0 },
      anchorMax: { x: 1, y: 1 },
      pivot: { x: 0.25, y: 0.8 },
    });
    const updated = applyStretchOffsets(rt, {
      left: 32,
      right: 64,
      top: 120,
      bottom: 48,
    });
    const offsets = getStretchOffsets(updated);
    expect(offsets.left).toBeCloseTo(32, 4);
    expect(offsets.right).toBeCloseTo(64, 4);
    expect(offsets.top).toBeCloseTo(120, 4);
    expect(offsets.bottom).toBeCloseTo(48, 4);

    const c = computeSingleRectTransform('box', updated, 1080, 2160);
    expect(c.left).toBeCloseTo(32, 4);
    expect(c.right).toBeCloseTo(1080 - 64, 4);
    expect(c.bottom).toBeCloseTo(48, 4);
    expect(c.top).toBeCloseTo(2160 - 120, 4);
  });

  it('preserves visual rect when re-anchoring, re-pivoting, or reparenting', () => {
    const original = createRectTransform({
      anchorMin: { x: 0.5, y: 0.5 },
      anchorMax: { x: 0.5, y: 0.5 },
      pivot: { x: 0.5, y: 0.5 },
      anchoredPosition: { x: 120, y: -240 },
      sizeDelta: { x: 300, y: 140 },
    });
    const before = computeSingleRectTransform('n', original, 1080, 2160);

    const reanchored = reanchorPreservingVisualRect(
      original,
      { x: 0, y: 1 },
      { x: 1, y: 1 },
      1080,
      2160
    );
    const afterAnchor = computeSingleRectTransform('n', reanchored, 1080, 2160);
    expect(afterAnchor.left).toBeCloseTo(before.left, 3);
    expect(afterAnchor.right).toBeCloseTo(before.right, 3);
    expect(afterAnchor.top).toBeCloseTo(before.top, 3);
    expect(afterAnchor.bottom).toBeCloseTo(before.bottom, 3);

    const repivoted = repivotPreservingVisualRect(
      reanchored,
      { x: 0.1, y: 0.9 },
      1080,
      2160
    );
    const afterPivot = computeSingleRectTransform('n', repivoted, 1080, 2160);
    expect(afterPivot.left).toBeCloseTo(before.left, 3);
    expect(afterPivot.top).toBeCloseTo(before.top, 3);
    expect(afterPivot.width).toBeCloseTo(before.width, 3);
    expect(afterPivot.height).toBeCloseTo(before.height, 3);

    // Reparent into a child container offset from canvas
    const newParent = computeSingleRectTransform(
      'container',
      createRectTransform({
        anchorMin: { x: 0, y: 0 },
        anchorMax: { x: 0, y: 0 },
        pivot: { x: 0, y: 0 },
        anchoredPosition: { x: 100, y: 200 },
        sizeDelta: { x: 800, y: 1000 },
      }),
      1080,
      2160
    );
    const reparented = reparentPreservingVisualRect(
      original,
      before,
      newParent
    );
    const afterReparent = computeSingleRectTransform(
      'n',
      reparented,
      newParent.width,
      newParent.height,
      newParent.localToCanvas
    );
    expect(afterReparent.canvasBounds.minX).toBeCloseTo(before.canvasBounds.minX, 2);
    expect(afterReparent.canvasBounds.minY).toBeCloseTo(before.canvasBounds.minY, 2);
  });

  it('resizes from northwest handle while keeping southeast corner fixed', () => {
    const rt = createRectTransform({
      anchoredPosition: { x: 0, y: 0 },
      sizeDelta: { x: 200, y: 100 },
      pivot: { x: 0.5, y: 0.5 },
    });
    const before = computeSingleRectTransform('n', rt, 1080, 2160);
    const resized = resizeRectFromHandle(rt, 'nw', -40, 30, 1080, 2160);
    const after = computeSingleRectTransform('n', resized, 1080, 2160);

    expect(after.right).toBeCloseTo(before.right, 3);
    expect(after.bottom).toBeCloseTo(before.bottom, 3);
    expect(after.left).toBeCloseTo(before.left - 40, 3);
    expect(after.top).toBeCloseTo(before.top + 30, 3);
  });

  it('applies Stretch Full preset with alsoSetPosition cleanly', () => {
    const stretchPreset = UNITY_ANCHOR_PRESETS.find((p) => p.id === 'stretch-full')!;
    const rt = applyAnchorPreset(createRectTransform(), stretchPreset, 1080, 2160, {
      alsoSetPivot: true,
      alsoSetPosition: true,
    });
    const c = computeSingleRectTransform('full', rt, 1080, 2160);
    expect(c.width).toBeCloseTo(1080, 4);
    expect(c.height).toBeCloseTo(2160, 4);
    expect(c.left).toBeCloseTo(0, 4);
    expect(c.bottom).toBeCloseTo(0, 4);
  });
});

describe('9-Slice exact Unity border math & clamping', () => {
  it('computes 9 patches accurately using spriteBorder (30,27,29,25)', () => {
    const res = computeNineSlicePatches({
      rectWidth: 400,
      rectHeight: 120,
      textureWidth: 128,
      textureHeight: 128,
      border: { left: 30, bottom: 27, right: 29, top: 25 },
      spritePixelsPerUnit: 100,
      pixelsPerUnitMultiplier: 1,
      referencePixelsPerUnit: 100,
      fillCenter: true,
    });
    expect(res.adjustedBorder).toEqual({ left: 30, bottom: 27, right: 29, top: 25 });
    expect(res.patches).toHaveLength(9);
    const center = res.patches.find((p) => p.id === 'mc')!;
    expect(center.destX).toBeCloseTo(30, 4);
    expect(center.destY).toBeCloseTo(25, 4);
    expect(center.destW).toBeCloseTo(400 - 59, 4);
    expect(center.destH).toBeCloseTo(120 - 52, 4);
  });

  it('proportionally clamps borders when rect is narrower than left + right border', () => {
    const res = computeNineSlicePatches({
      rectWidth: 40,
      rectHeight: 100,
      textureWidth: 128,
      textureHeight: 128,
      border: { left: 30, bottom: 20, right: 50, top: 20 },
      spritePixelsPerUnit: 100,
      pixelsPerUnitMultiplier: 1,
      referencePixelsPerUnit: 100,
      fillCenter: false,
    });
    // 30 + 50 = 80 > 40 -> scale 0.5 -> left=15, right=25
    expect(res.adjustedBorder.left).toBeCloseTo(15, 4);
    expect(res.adjustedBorder.right).toBeCloseTo(25, 4);
    expect(res.patches.some((p) => p.id === 'mc')).toBe(false);
  });
});

describe('Prefab expansion, overrides, and tree layout resolution', () => {
  it('expands prefab instances with overrides and resolves complete screen layout', () => {
    const project = createBlankProject('Prefab Expansion Test');
    const screen = Object.values(project.screens)[0];

    const prefBg = createDefaultComponent('Image') as ImageComponent;
    const prefBtn = createDefaultComponent('Button') as ButtonComponent;
    prefBtn.targetGraphicNodeId = 'pbtn_root';
    const prefRoot = createNode(
      'PrimaryActionButton',
      null,
      { sizeDelta: { x: 460, y: 120 } },
      [prefBg, prefBtn],
      'pbtn_root'
    );
    prefRoot.childrenIds = ['pbtn_label'];
    const prefTxt = createDefaultComponent('TMP_Text') as TmpTextComponent;
    prefTxt.text = 'Action';
    const prefLbl = createNode(
      'Label',
      'pbtn_root',
      createStretchFullRectTransform(),
      [prefTxt],
      'pbtn_label'
    );
    project.prefabs['prefab_btn'] = {
      id: 'prefab_btn',
      name: 'PrimaryActionButton',
      category: 'Buttons',
      source: 'local',
      rootNodeId: 'pbtn_root',
      nodes: { pbtn_root: prefRoot, pbtn_label: prefLbl },
    };

    const instNode = createNode(
      'Btn_Details',
      screen.rootNodeId,
      { sizeDelta: { x: 460, y: 120 } },
      [],
      'btn_details'
    );
    instNode.prefabInstance = {
      prefabId: 'prefab_btn',
      overrides: [
        {
          targetSourceNodeId: 'pbtn_label',
          propertyPath: 'component:TMP_Text.text',
          value: 'Inspect Details',
        },
      ],
    };
    screen.nodes['btn_details'] = instNode;
    screen.nodes[screen.rootNodeId].childrenIds.push('btn_details');

    const expanded = expandNodeTreeWithPrefabs(
      screen.rootNodeId,
      screen.nodes,
      project.prefabs
    );

    const detailsBtn = expanded.nodes['btn_details'];
    expect(detailsBtn).toBeDefined();
    expect(detailsBtn.components.some((c) => c.type === 'Button')).toBe(true);

    const detailsLabel = expanded.nodes['btn_details::pbtn_label'];
    expect(detailsLabel).toBeDefined();
    const tmpText = detailsLabel.components.find((c) => c.type === 'TMP_Text');
    expect(tmpText && tmpText.type === 'TMP_Text' && tmpText.text).toBe(
      'Inspect Details'
    );

    const rects = resolveTreeLayout(screen.rootNodeId, expanded.nodes, {
      x: 1080,
      y: 2160,
    });
    expect(rects[screen.rootNodeId].width).toBeCloseTo(1080, 4);
    expect(rects[screen.rootNodeId].height).toBeCloseTo(2160, 4);
    expect(rects['btn_details::pbtn_label'].width).toBeCloseTo(460, 4);
    expect(rects['btn_details::pbtn_label'].height).toBeCloseTo(120, 4);
  });
});

describe('Unity HorizontalLayoutGroup parity (clamp min>max & childScale)', () => {
  it('preserves child minHeight when childScaleHeight=true and minHeight exceeds parent innerSize', () => {
    const nodes: Record<string, any> = {
      root: {
        id: 'root',
        name: 'Container',
        active: true,
        parentId: null,
        childrenIds: ['slot'],
        rectTransform: {
          anchorMin: { x: 0, y: 0 },
          anchorMax: { x: 0, y: 0 },
          anchoredPosition: { x: 0, y: 0 },
          sizeDelta: { x: 240, y: 114.2 },
          pivot: { x: 0, y: 0 },
          rotationZ: 0,
          scale: { x: 1, y: 1 },
        },
        components: [
          {
            type: 'HorizontalLayoutGroup',
            enabled: true,
            padding: { left: 0, right: 0, top: 0, bottom: 0 },
            spacing: 0,
            childAlignment: 'MiddleCenter',
            reverseArrangement: false,
            childControlWidth: true,
            childControlHeight: true,
            childScaleWidth: true,
            childScaleHeight: true,
            childForceExpandWidth: false,
            childForceExpandHeight: true,
          },
        ],
      },
      slot: {
        id: 'slot',
        name: 'ScaledSquareSlot',
        active: true,
        parentId: 'root',
        childrenIds: [],
        rectTransform: {
          anchorMin: { x: 0, y: 0 },
          anchorMax: { x: 0, y: 0 },
          anchoredPosition: { x: 0, y: 0 },
          sizeDelta: { x: 0, y: 0 },
          pivot: { x: 0.5, y: 0.5 },
          rotationZ: 0,
          scale: { x: 0.5, y: 0.5 },
        },
        components: [
          {
            type: 'LayoutElement',
            enabled: true,
            ignoreLayout: false,
            minWidth: 200,
            minHeight: 200,
            preferredWidth: 200,
            preferredHeight: 200,
            flexibleWidth: -1,
            flexibleHeight: -1,
            layoutPriority: 1,
          },
        ],
      },
    };

    const rects = resolveTreeLayout('root', nodes, { x: 1080, y: 2160 });
    expect(rects['slot'].width).toBeCloseTo(200, 3);
    expect(rects['slot'].height).toBeCloseTo(200, 3);
    // Visual canvas bounds with 0.5 scale remain a 100x100 square
    expect(rects['slot'].canvasBounds.width).toBeCloseTo(100, 3);
    expect(rects['slot'].canvasBounds.height).toBeCloseTo(100, 3);
  });
});
