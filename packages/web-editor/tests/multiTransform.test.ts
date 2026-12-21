import { beforeEach, describe, expect, it } from 'vitest';
import {
  createBlankProject,
  createNode,
  UINode,
} from '@unity-ui-studio/schema';
import { resolveTreeLayout } from '@unity-ui-studio/layout-engine';
import {
  captureTransformSnapshots,
  computeGroupCanvasBounds,
  computeMultiMoveTransforms,
  computeMultiResizeTransforms,
  computeMultiRotateTransforms,
  resolveTransformTargets,
} from '../src/utils/multiTransform';
import {
  getScreenVariantView,
  useStudioStore,
} from '../src/store/useStudioStore';

function buildMultiScene() {
  const root = createNode(
    'Root',
    null,
    {
      anchorMin: { x: 0, y: 0 },
      anchorMax: { x: 1, y: 1 },
      anchoredPosition: { x: 0, y: 0 },
      sizeDelta: { x: 0, y: 0 },
      pivot: { x: 0.5, y: 0.5 },
    },
    [],
    'root'
  );
  // Node A: centered at (-100, 0) in 1000x1000 canvas -> canvasPivot (400, 500), size 100x100 -> [350..450, 450..550]
  const a = createNode(
    'BoxA',
    'root',
    {
      anchorMin: { x: 0.5, y: 0.5 },
      anchorMax: { x: 0.5, y: 0.5 },
      anchoredPosition: { x: -100, y: 0 },
      sizeDelta: { x: 100, y: 100 },
      pivot: { x: 0.5, y: 0.5 },
      rotationZ: 0,
    },
    [],
    'a'
  );
  // Node B: centered at (+100, 0) -> canvasPivot (600, 500), size 100x100 -> [550..650, 450..550]
  const b = createNode(
    'BoxB',
    'root',
    {
      anchorMin: { x: 0.5, y: 0.5 },
      anchorMax: { x: 0.5, y: 0.5 },
      anchoredPosition: { x: 100, y: 0 },
      sizeDelta: { x: 100, y: 100 },
      pivot: { x: 0.5, y: 0.5 },
      rotationZ: 0,
    },
    [],
    'b'
  );
  // Child of A (to verify ancestor deduplication)
  const aChild = createNode(
    'BoxAChild',
    'a',
    {
      anchorMin: { x: 0.5, y: 0.5 },
      anchorMax: { x: 0.5, y: 0.5 },
      anchoredPosition: { x: 0, y: 0 },
      sizeDelta: { x: 40, y: 40 },
      pivot: { x: 0.5, y: 0.5 },
    },
    [],
    'a_child'
  );
  // Locked node
  const locked = createNode(
    'LockedBox',
    'root',
    {
      anchorMin: { x: 0.5, y: 0.5 },
      anchorMax: { x: 0.5, y: 0.5 },
      anchoredPosition: { x: 0, y: 200 },
      sizeDelta: { x: 100, y: 100 },
      pivot: { x: 0.5, y: 0.5 },
    },
    [],
    'locked'
  );
  locked.locked = true;

  root.childrenIds = ['a', 'b', 'locked'];
  a.childrenIds = ['a_child'];

  const nodes: Record<string, UINode> = { root, a, b, a_child: aChild, locked };
  const layout = resolveTreeLayout('root', nodes, { x: 1000, y: 1000 });
  return { nodes, layout };
}

describe('Unity-style Multi-Object Transform (Move, Resize, Rotate)', () => {
  it('deduplicates descendants and skips locked nodes & locked root', () => {
    const { nodes, layout } = buildMultiScene();
    const targets = resolveTransformTargets(
      ['root', 'a', 'a_child', 'b', 'locked'],
      nodes,
      layout,
      'root',
      true
    );
    expect(targets).toEqual(['a', 'b']);
  });

  it('computes combined group AABB and moves all selected objects together', () => {
    const { nodes, layout } = buildMultiScene();
    const bounds = computeGroupCanvasBounds(['a', 'b'], layout)!;
    // A: [350..450, 450..550], B: [550..650, 450..550] -> Union: [350..650, 450..550] (300x100, center 500,500)
    expect(bounds.minX).toBeCloseTo(350);
    expect(bounds.maxX).toBeCloseTo(650);
    expect(bounds.width).toBeCloseTo(300);
    expect(bounds.height).toBeCloseTo(100);
    expect(bounds.centerX).toBeCloseTo(500);
    expect(bounds.centerY).toBeCloseTo(500);

    const snaps = captureTransformSnapshots(['a', 'b'], nodes, layout);
    const moved = computeMultiMoveTransforms(snaps, 25, -40, { roundToInt: true });
    expect(moved.a.anchoredPosition).toEqual({ x: -75, y: -40 });
    expect(moved.b.anchoredPosition).toEqual({ x: 125, y: -40 });
  });

  it('resizes multiple selected objects proportionally from the opposite stationary edge (Unity RectTool)', () => {
    const { nodes, layout } = buildMultiScene();
    const bounds = computeGroupCanvasBounds(['a', 'b'], layout)!;
    const snaps = captureTransformSnapshots(['a', 'b'], nodes, layout);

    // Drag East handle by +300px -> group width doubles from 300 to 600 (scaleX = 2), left edge stays fixed at x=350!
    const resized = computeMultiResizeTransforms(snaps, bounds, 'e', 300, 0);

    // BoxA: original width 100 -> 200; original pivotX=400 (50px from anchorX=350) -> 350 + 50*2 = 450 (anchoredPos.x = -50)
    expect(resized.a.sizeDelta.x).toBeCloseTo(200);
    expect(resized.a.sizeDelta.y).toBeCloseTo(100);
    expect(resized.a.anchoredPosition.x).toBeCloseTo(-50);
    expect(resized.a.anchoredPosition.y).toBeCloseTo(0);

    // BoxB: original width 100 -> 200; original pivotX=600 (250px from anchorX=350) -> 350 + 250*2 = 850 (anchoredPos.x = +350)
    expect(resized.b.sizeDelta.x).toBeCloseTo(200);
    expect(resized.b.sizeDelta.y).toBeCloseTo(100);
    expect(resized.b.anchoredPosition.x).toBeCloseTo(350);
    expect(resized.b.anchoredPosition.y).toBeCloseTo(0);

    // Verify with layout engine that the new combined bounds are EXACTLY [350..950, 450..550]!
    const nextNodes = {
      ...nodes,
      a: { ...nodes.a, rectTransform: resized.a },
      b: { ...nodes.b, rectTransform: resized.b },
    };
    const nextLayout = resolveTreeLayout('root', nextNodes, {
      x: 1000,
      y: 1000,
    });
    const nextBounds = computeGroupCanvasBounds(['a', 'b'], nextLayout)!;
    expect(nextBounds.minX).toBeCloseTo(350);
    expect(nextBounds.maxX).toBeCloseTo(950);
    expect(nextBounds.width).toBeCloseTo(600);
  });

  it('supports Shift uniform aspect-ratio scaling on corner handles', () => {
    const { nodes, layout } = buildMultiScene();
    const bounds = computeGroupCanvasBounds(['a', 'b'], layout)!;
    const snaps = captureTransformSnapshots(['a', 'b'], nodes, layout);

    // Drag NE corner by (+300, +10) with keepAspect -> uniform scale = 2.0 on both X and Y!
    const resized = computeMultiResizeTransforms(snaps, bounds, 'ne', 300, 10, {
      keepAspect: true,
    });
    expect(resized.a.sizeDelta.x).toBeCloseTo(200);
    expect(resized.a.sizeDelta.y).toBeCloseTo(200);
    expect(resized.b.sizeDelta.x).toBeCloseTo(200);
    expect(resized.b.sizeDelta.y).toBeCloseTo(200);
  });

  it('rotates multiple selected objects around the combined group center (Unity Center mode)', () => {
    const { nodes, layout } = buildMultiScene();
    const bounds = computeGroupCanvasBounds(['a', 'b'], layout)!;
    const snaps = captureTransformSnapshots(['a', 'b'], nodes, layout);

    // Rotate +90° CCW in Unity Y-up around group center (500, 500):
    // BoxA at (-100, 0) orbits to (0, -100) with rotationZ = 90
    // BoxB at (+100, 0) orbits to (0, +100) with rotationZ = 90
    const rotated = computeMultiRotateTransforms(
      snaps,
      { x: bounds.centerX, y: bounds.centerY },
      90
    );

    expect(rotated.a.rotationZ).toBeCloseTo(90);
    expect(rotated.a.anchoredPosition.x).toBeCloseTo(0);
    expect(rotated.a.anchoredPosition.y).toBeCloseTo(-100);

    expect(rotated.b.rotationZ).toBeCloseTo(90);
    expect(rotated.b.anchoredPosition.x).toBeCloseTo(0);
    expect(rotated.b.anchoredPosition.y).toBeCloseTo(100);
  });

  it('commits batch multi-object transforms atomically in useStudioStore with single Undo/Redo and Linked Alternative support', () => {
    const project = createBlankProject('Batch Transform Store Test');
    const featId = project.featureOrder[0];
    const scrId = project.features[featId].screenIds[0];
    const rootId = project.screens[scrId].rootNodeId;
    useStudioStore.setState({
      project,
      past: [],
      future: [],
      activeFeatureId: featId,
      activeScreenId: scrId,
      activeAlternativeId: null,
      editingPrefabId: null,
      selectedNodeIds: [rootId],
    });

    const n1 = useStudioStore
      .getState()
      .addWidgetNode('Image', rootId, { x: -50, y: 0 })!;
    const n2 = useStudioStore
      .getState()
      .addWidgetNode('Image', rootId, { x: 50, y: 0 })!;

    const st = useStudioStore.getState();
    const sc = st.project.screens[scrId];
    const rt1 = {
      ...sc.nodes[n1].rectTransform,
      anchoredPosition: { x: -80, y: 20 },
      rotationZ: 45,
    };
    const rt2 = {
      ...sc.nodes[n2].rectTransform,
      anchoredPosition: { x: 80, y: -20 },
      rotationZ: 45,
    };

    st.applyBatchNodeRectTransforms({ [n1]: rt1, [n2]: rt2 });
    let after = useStudioStore.getState().project.screens[scrId];
    expect(after.nodes[n1].rectTransform.rotationZ).toBe(45);
    expect(after.nodes[n2].rectTransform.rotationZ).toBe(45);
    expect(after.nodes[n1].rectTransform.anchoredPosition).toEqual({
      x: -80,
      y: 20,
    });

    // Single Undo reverts BOTH nodes atomically!
    useStudioStore.getState().undo();
    after = useStudioStore.getState().project.screens[scrId];
    expect(after.nodes[n1].rectTransform.rotationZ).toBe(0);
    expect(after.nodes[n2].rectTransform.rotationZ).toBe(0);
    expect(after.nodes[n1].rectTransform.anchoredPosition).toEqual({
      x: -50,
      y: 0,
    });

    // Linked Alternative batch transform records overrides without mutating Default!
    const altId = useStudioStore
      .getState()
      .addScreenAlternative(scrId, 'RotatedState', 'state', 'current')!;
    useStudioStore.getState().applyBatchNodeRectTransforms({ [n1]: rt1, [n2]: rt2 });
    const scWithAlt = useStudioStore.getState().project.screens[scrId];
    expect(scWithAlt.nodes[n1].rectTransform.rotationZ).toBe(0);
    const altView = getScreenVariantView(scWithAlt, altId)!;
    expect(altView.nodes[n1].rectTransform.rotationZ).toBe(45);
    expect(altView.nodes[n2].rectTransform.rotationZ).toBe(45);
  });
});
