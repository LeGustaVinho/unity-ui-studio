import { beforeEach, describe, expect, it } from 'vitest';
import {
  createBlankProject,
  createNode,
  UINode,
} from '@unity-ui-studio/schema';
import { resolveTreeLayout } from '@unity-ui-studio/layout-engine';
import {
  analyzeSelectionSpacing,
  computeAlignmentAvailability,
  computeAlignmentTransforms,
  computeDistributionTransforms,
  computeTidyUpTransforms,
  computeUniformSpacingTransforms,
} from '../src/utils/figmaAlignment';
import { useStudioStore } from '../src/store/useStudioStore';

function buildPanelScene() {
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
  // Panel: 400x300 centered at (500, 500) -> bounds [300..700, 350..650]
  const panel = createNode(
    'Panel',
    'root',
    {
      anchorMin: { x: 0.5, y: 0.5 },
      anchorMax: { x: 0.5, y: 0.5 },
      anchoredPosition: { x: 0, y: 0 },
      sizeDelta: { x: 400, y: 300 },
      pivot: { x: 0.5, y: 0.5 },
    },
    [],
    'panel'
  );
  // Child inside Panel: 100x50 at offset (30, -20)
  const child = createNode(
    'Child',
    'panel',
    {
      anchorMin: { x: 0.5, y: 0.5 },
      anchorMax: { x: 0.5, y: 0.5 },
      anchoredPosition: { x: 30, y: -20 },
      sizeDelta: { x: 100, y: 50 },
      pivot: { x: 0.5, y: 0.5 },
    },
    [],
    'child'
  );
  // Scaled parent (scale 0.5, 0.5): 400x300 local -> 200x150 on canvas [400..600, 425..575]
  const scaledParent = createNode(
    'ScaledParent',
    'root',
    {
      anchorMin: { x: 0.5, y: 0.5 },
      anchorMax: { x: 0.5, y: 0.5 },
      anchoredPosition: { x: 0, y: 0 },
      sizeDelta: { x: 400, y: 300 },
      pivot: { x: 0.5, y: 0.5 },
      scale: { x: 0.5, y: 0.5 },
    },
    [],
    'scaledParent'
  );
  const scaledChild = createNode(
    'ScaledChild',
    'scaledParent',
    {
      anchorMin: { x: 0.5, y: 0.5 },
      anchorMax: { x: 0.5, y: 0.5 },
      anchoredPosition: { x: 40, y: 20 },
      sizeDelta: { x: 100, y: 60 },
      pivot: { x: 0.5, y: 0.5 },
    },
    [],
    'scaledChild'
  );

  root.childrenIds = ['panel', 'scaledParent'];
  panel.childrenIds = ['child'];
  scaledParent.childrenIds = ['scaledChild'];

  const nodes: Record<string, UINode> = {
    root,
    panel,
    child,
    scaledParent,
    scaledChild,
  };
  const layout = resolveTreeLayout('root', nodes, { x: 1000, y: 1000 });
  return { nodes, layout };
}

function applyPositions(
  nodes: Record<string, UINode>,
  updates: Record<string, { x: number; y: number }>
): Record<string, UINode> {
  const next = { ...nodes };
  for (const [id, pos] of Object.entries(updates)) {
    next[id] = {
      ...next[id],
      rectTransform: {
        ...next[id].rectTransform,
        anchoredPosition: pos,
      },
    };
  }
  return next;
}

describe('Figma-style Alignment, Distribution, Spacing & Tidy Up', () => {
  beforeEach(() => {
    const project = createBlankProject('Figma Align Test');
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
  });

  it('aligns a single selected node relative to its parent container across all 6 directions', () => {
    const { nodes, layout } = buildPanelScene();
    const pb = layout.panel.canvasBounds; // [300..700, 350..650]

    for (const mode of [
      'left',
      'centerH',
      'right',
      'top',
      'centerV',
      'bottom',
    ] as const) {
      const updates = computeAlignmentTransforms(['child'], mode, nodes, layout);
      const nextNodes = applyPositions(nodes, updates);
      const nextLayout = resolveTreeLayout('root', nextNodes, { x: 1000, y: 1000 });
      const cb = nextLayout.child.canvasBounds;

      if (mode === 'left') expect(cb.minX).toBeCloseTo(pb.minX, 0);
      if (mode === 'centerH') expect((cb.minX + cb.maxX) / 2).toBeCloseTo((pb.minX + pb.maxX) / 2, 0);
      if (mode === 'right') expect(cb.maxX).toBeCloseTo(pb.maxX, 0);
      if (mode === 'top') expect(cb.maxY).toBeCloseTo(pb.maxY, 0);
      if (mode === 'centerV') expect((cb.minY + cb.maxY) / 2).toBeCloseTo((pb.minY + pb.maxY) / 2, 0);
      if (mode === 'bottom') expect(cb.minY).toBeCloseTo(pb.minY, 0);
    }
  });

  it('accounts for parent scale matrix when aligning a child inside a scaled parent', () => {
    const { nodes, layout } = buildPanelScene();
    const pb = layout.scaledParent.canvasBounds; // [400..600, 425..575]

    const updatesLeft = computeAlignmentTransforms(
      ['scaledChild'],
      'left',
      nodes,
      layout
    );
    const nextLeft = resolveTreeLayout('root', applyPositions(nodes, updatesLeft), {
      x: 1000,
      y: 1000,
    });
    expect(nextLeft.scaledChild.canvasBounds.minX).toBeCloseTo(pb.minX, 0);

    const updatesTop = computeAlignmentTransforms(
      ['scaledChild'],
      'top',
      nodes,
      layout
    );
    const nextTop = resolveTreeLayout('root', applyPositions(nodes, updatesTop), {
      x: 1000,
      y: 1000,
    });
    expect(nextTop.scaledChild.canvasBounds.maxY).toBeCloseTo(pb.maxY, 0);
  });

  it('supports single-node align to parent directly through useStudioStore.alignNodes', () => {
    const s0 = useStudioStore.getState();
    const scrId = s0.activeScreenId!;
    const rootId = s0.project.screens[scrId].rootNodeId;
    const panelId = s0.addWidgetNode('Image', rootId, { x: 0, y: 0 })!;
    s0.updateNodeRectTransform(panelId, (rt) => ({
      ...rt,
      sizeDelta: { x: 400, y: 200 },
    }));
    const btnId = useStudioStore.getState().addWidgetNode('Image', panelId, {
      x: 65,
      y: -35,
    })!;
    useStudioStore.getState().updateNodeRectTransform(btnId, (rt) => ({
      ...rt,
      sizeDelta: { x: 100, y: 40 },
    }));

    // Align single button to left & top of its parent panel
    useStudioStore.getState().alignNodes([btnId], 'left');
    useStudioStore.getState().alignNodes([btnId], 'top');
    const btn = useStudioStore.getState().project.screens[scrId].nodes[btnId];
    // Panel 400x200 centered -> left edge is -200, child width 100 pivot 0.5 -> anchoredPosition.x = -150
    // top edge is +100, child height 40 pivot 0.5 -> anchoredPosition.y = +80
    expect(btn.rectTransform.anchoredPosition).toEqual({ x: -150, y: 80 });
  });

  it('distributes uneven objects with equal gaps and sets exact uniform spacing', () => {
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
    const a = createNode(
      'A',
      'root',
      {
        anchorMin: { x: 0.5, y: 0.5 },
        anchorMax: { x: 0.5, y: 0.5 },
        anchoredPosition: { x: -250, y: 0 },
        sizeDelta: { x: 100, y: 60 },
        pivot: { x: 0.5, y: 0.5 },
      },
      [],
      'a'
    );
    const b = createNode(
      'B',
      'root',
      {
        anchorMin: { x: 0.5, y: 0.5 },
        anchorMax: { x: 0.5, y: 0.5 },
        anchoredPosition: { x: -80, y: 0 },
        sizeDelta: { x: 60, y: 60 },
        pivot: { x: 0.5, y: 0.5 },
      },
      [],
      'b'
    );
    const c = createNode(
      'C',
      'root',
      {
        anchorMin: { x: 0.5, y: 0.5 },
        anchorMax: { x: 0.5, y: 0.5 },
        anchoredPosition: { x: 250, y: 0 },
        sizeDelta: { x: 100, y: 60 },
        pivot: { x: 0.5, y: 0.5 },
      },
      [],
      'c'
    );
    root.childrenIds = ['a', 'b', 'c'];
    const nodes = { root, a, b, c };
    const layout = resolveTreeLayout('root', nodes, { x: 1000, y: 1000 });

    // Before distribution: gaps are uneven -> 'mixed'
    expect(analyzeSelectionSpacing(['a', 'b', 'c'], layout).horizontalGap).toBe(
      'mixed'
    );

    // Distribute horizontally -> gaps become equal
    const distUpdates = computeDistributionTransforms(
      ['a', 'b', 'c'],
      'horizontal',
      nodes,
      layout
    );
    const nextNodes = applyPositions(nodes, distUpdates);
    const nextLayout = resolveTreeLayout('root', nextNodes, { x: 1000, y: 1000 });
    const g1 = nextLayout.b.canvasBounds.minX - nextLayout.a.canvasBounds.maxX;
    const g2 = nextLayout.c.canvasBounds.minX - nextLayout.b.canvasBounds.maxX;
    expect(Math.round(g1)).toBe(Math.round(g2));
    expect(analyzeSelectionSpacing(['a', 'b', 'c'], nextLayout).horizontalGap).toBe(
      Math.round(g1)
    );

    // Set exact uniform spacing = 24px
    const spacingUpdates = computeUniformSpacingTransforms(
      ['a', 'b', 'c'],
      'horizontal',
      24,
      nextNodes,
      nextLayout
    );
    const spacedLayout = resolveTreeLayout(
      'root',
      applyPositions(nextNodes, spacingUpdates),
      { x: 1000, y: 1000 }
    );
    expect(
      Math.round(
        spacedLayout.b.canvasBounds.minX - spacedLayout.a.canvasBounds.maxX
      )
    ).toBe(24);
    expect(
      Math.round(
        spacedLayout.c.canvasBounds.minX - spacedLayout.b.canvasBounds.maxX
      )
    ).toBe(24);
  });

  it('tidies up a messy horizontal row and a 2D grid cleanly (Figma Tidy Up)', () => {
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
    // 4 items forming a messy 2x2 grid
    const mk = (id: string, x: number, y: number) =>
      createNode(
        id,
        'root',
        {
          anchorMin: { x: 0.5, y: 0.5 },
          anchorMax: { x: 0.5, y: 0.5 },
          anchoredPosition: { x, y },
          sizeDelta: { x: 80, y: 80 },
          pivot: { x: 0.5, y: 0.5 },
        },
        [],
        id
      );
    const n1 = mk('n1', -120, 100);
    const n2 = mk('n2', 40, 112); // slightly misaligned vertically
    const n3 = mk('n3', -105, -60); // slightly misaligned horizontally
    const n4 = mk('n4', 80, -48);
    root.childrenIds = ['n1', 'n2', 'n3', 'n4'];
    const nodes = { root, n1, n2, n3, n4 };
    const layout = resolveTreeLayout('root', nodes, { x: 1000, y: 1000 });

    const tidyUpdates = computeTidyUpTransforms(
      ['n1', 'n2', 'n3', 'n4'],
      nodes,
      layout
    );
    const tidyLayout = resolveTreeLayout(
      'root',
      applyPositions(nodes, tidyUpdates),
      { x: 1000, y: 1000 }
    );

    // Top row aligned in Y, bottom row aligned in Y
    expect(tidyLayout.n1.canvasBounds.maxY).toBeCloseTo(
      tidyLayout.n2.canvasBounds.maxY,
      0
    );
    expect(tidyLayout.n3.canvasBounds.maxY).toBeCloseTo(
      tidyLayout.n4.canvasBounds.maxY,
      0
    );
    // Left column aligned in X, right column aligned in X
    expect(tidyLayout.n1.canvasBounds.minX).toBeCloseTo(
      tidyLayout.n3.canvasBounds.minX,
      0
    );
    expect(tidyLayout.n2.canvasBounds.minX).toBeCloseTo(
      tidyLayout.n4.canvasBounds.minX,
      0
    );
  });

  it('reports accurate alignment availability for root, locked, single, and multi selections', () => {
    const { nodes, layout } = buildPanelScene();
    const rootAvail = computeAlignmentAvailability(
      ['root'],
      nodes,
      layout,
      'root',
      true
    );
    expect(rootAvail.canAlignX).toBe(false);
    expect(rootAvail.canAlignY).toBe(false);

    const singleAvail = computeAlignmentAvailability(
      ['child'],
      nodes,
      layout,
      'root',
      true
    );
    expect(singleAvail.alignsToParent).toBe(true);
    expect(singleAvail.canAlignX).toBe(true);
    expect(singleAvail.canAlignY).toBe(true);
    expect(singleAvail.canDistribute).toBe(false);

    // Locked node cannot align
    const lockedNodes = {
      ...nodes,
      child: { ...nodes.child, locked: true },
    };
    const lockedAvail = computeAlignmentAvailability(
      ['child'],
      lockedNodes,
      layout,
      'root',
      true
    );
    expect(lockedAvail.canAlignX).toBe(false);
    expect(lockedAvail.canAlignY).toBe(false);
  });

  it('aligns a movable Popup root relative to the Canvas frame', () => {
    const popupRoot = createNode(
      'ConfirmPopup',
      null,
      {
        anchorMin: { x: 0.5, y: 0.5 },
        anchorMax: { x: 0.5, y: 0.5 },
        anchoredPosition: { x: 140, y: -90 },
        sizeDelta: { x: 400, y: 300 },
        pivot: { x: 0.5, y: 0.5 },
      },
      [],
      'popupRoot'
    );
    const nodes = { popupRoot };
    const layout = resolveTreeLayout('popupRoot', nodes, { x: 1000, y: 1000 });
    const canvasBounds = { minX: 0, maxX: 1000, minY: 0, maxY: 1000 };

    const avail = computeAlignmentAvailability(
      ['popupRoot'],
      nodes,
      layout,
      'popupRoot',
      false,
      canvasBounds
    );
    expect(avail.alignsToParent).toBe(true);
    expect(avail.canAlignX).toBe(true);
    expect(avail.canAlignY).toBe(true);

    const updH = computeAlignmentTransforms(
      ['popupRoot'],
      'centerH',
      nodes,
      layout,
      canvasBounds
    );
    const updV = computeAlignmentTransforms(
      ['popupRoot'],
      'centerV',
      applyPositions(nodes, updH),
      resolveTreeLayout('popupRoot', applyPositions(nodes, updH), { x: 1000, y: 1000 }),
      canvasBounds
    );
    const centered = resolveTreeLayout(
      'popupRoot',
      applyPositions(applyPositions(nodes, updH), updV),
      { x: 1000, y: 1000 }
    );
    expect(centered.popupRoot.canvasBounds.minX).toBeCloseTo(300, 0);
    expect(centered.popupRoot.canvasBounds.maxX).toBeCloseTo(700, 0);
    expect(centered.popupRoot.canvasBounds.minY).toBeCloseTo(350, 0);
    expect(centered.popupRoot.canvasBounds.maxY).toBeCloseTo(650, 0);
  });

  it('preserves 2D grid rows and columns when analyzing and adjusting H/V spacing', () => {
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
    const mk = (id: string, x: number, y: number) =>
      createNode(
        id,
        'root',
        {
          anchorMin: { x: 0.5, y: 0.5 },
          anchorMax: { x: 0.5, y: 0.5 },
          anchoredPosition: { x, y },
          sizeDelta: { x: 80, y: 80 },
          pivot: { x: 0.5, y: 0.5 },
        },
        [],
        id
      );
    // Clean 2x2 grid: H gap = 20px, V gap = 40px
    const n1 = mk('n1', -50, 60);
    const n2 = mk('n2', 50, 60);
    const n3 = mk('n3', -50, -60);
    const n4 = mk('n4', 50, -60);
    root.childrenIds = ['n1', 'n2', 'n3', 'n4'];
    const nodes = { root, n1, n2, n3, n4 };
    const layout = resolveTreeLayout('root', nodes, { x: 1000, y: 1000 });

    const spacing = analyzeSelectionSpacing(['n1', 'n2', 'n3', 'n4'], layout);
    expect(spacing.horizontalGap).toBe(20);
    expect(spacing.verticalGap).toBe(40);

    // Adjust horizontal gap to 36px -> rows remain intact, both rows have 36px gap!
    const updH = computeUniformSpacingTransforms(
      ['n1', 'n2', 'n3', 'n4'],
      'horizontal',
      36,
      nodes,
      layout
    );
    const afterH = resolveTreeLayout('root', applyPositions(nodes, updH), {
      x: 1000,
      y: 1000,
    });
    expect(Math.round(afterH.n2.canvasBounds.minX - afterH.n1.canvasBounds.maxX)).toBe(36);
    expect(Math.round(afterH.n4.canvasBounds.minX - afterH.n3.canvasBounds.maxX)).toBe(36);
    expect(afterH.n1.canvasBounds.maxY).toBeCloseTo(afterH.n2.canvasBounds.maxY, 0);
    expect(afterH.n3.canvasBounds.maxY).toBeCloseTo(afterH.n4.canvasBounds.maxY, 0);

    // Adjust vertical gap to 16px -> columns remain intact, row gap is 16px!
    const updV = computeUniformSpacingTransforms(
      ['n1', 'n2', 'n3', 'n4'],
      'vertical',
      16,
      applyPositions(nodes, updH),
      afterH
    );
    const afterV = resolveTreeLayout(
      'root',
      applyPositions(applyPositions(nodes, updH), updV),
      { x: 1000, y: 1000 }
    );
    expect(Math.round(afterV.n1.canvasBounds.minY - afterV.n3.canvasBounds.maxY)).toBe(16);
    expect(Math.round(afterV.n2.canvasBounds.minY - afterV.n4.canvasBounds.maxY)).toBe(16);
  });

  it('supports Key Object alignment and Group-to-Parent alignment', () => {
    const { rootId, scrId } = (() => {
      const s = useStudioStore.getState();
      const sid = s.activeScreenId!;
      return { scrId: sid, rootId: s.project.screens[sid].rootNodeId };
    })();
    const panelId = useStudioStore.getState().addWidgetNode('Image', rootId, { x: 0, y: 0 })!;
    useStudioStore.getState().updateNodeRectTransform(panelId, (rt) => ({
      ...rt,
      sizeDelta: { x: 600, y: 300 },
    }));
    const a = useStudioStore.getState().addWidgetNode('Image', panelId, { x: -120, y: 40 })!;
    const b = useStudioStore.getState().addWidgetNode('Image', panelId, { x: 60, y: -30 })!;
    useStudioStore.getState().updateNodeRectTransform(a, (rt) => ({ ...rt, sizeDelta: { x: 100, y: 60 } }));
    useStudioStore.getState().updateNodeRectTransform(b, (rt) => ({ ...rt, sizeDelta: { x: 100, y: 60 } }));

    // Key Object mode: A stays at y=40, B aligns top to A (y=40)
    useStudioStore.getState().alignNodes([a, b], 'top', { reference: 'keyObject' });
    const getPos = (id: string) =>
      useStudioStore.getState().project.screens[scrId].nodes[id].rectTransform.anchoredPosition;
    expect(getPos(a)).toEqual({ x: -120, y: 40 });
    expect(getPos(b)).toEqual({ x: 60, y: 40 });

    // Parent mode (moveAsGroup): centers the combined pair horizontally in Panel (preserving 180px center-to-center distance!)
    useStudioStore.getState().alignNodes([a, b], 'centerH', { reference: 'parent' });
    expect(getPos(a).x).toBe(-90);
    expect(getPos(b).x).toBe(90);
  });

  it('supports Space Between / Space Evenly in Parent, Swap, Mirror, and 8px Grid Snap', () => {
    const s0 = useStudioStore.getState();
    const scrId = s0.activeScreenId!;
    const rootId = s0.project.screens[scrId].rootNodeId;
    const panelId = s0.addWidgetNode('Image', rootId, { x: 0, y: 0 })!;
    s0.updateNodeRectTransform(panelId, (rt) => ({ ...rt, sizeDelta: { x: 400, y: 200 } }));

    const a = useStudioStore.getState().addWidgetNode('Image', panelId, { x: -43.4, y: 11.7 })!;
    const b = useStudioStore.getState().addWidgetNode('Image', panelId, { x: 77.2, y: -19.3 })!;
    useStudioStore.getState().updateNodeRectTransform(a, (rt) => ({ ...rt, sizeDelta: { x: 80, y: 40 } }));
    useStudioStore.getState().updateNodeRectTransform(b, (rt) => ({ ...rt, sizeDelta: { x: 80, y: 40 } }));
    const getNode = (id: string) => useStudioStore.getState().project.screens[scrId].nodes[id];

    // Snap to 8px grid (-43.4 -> -40, 11.7 -> 8)
    useStudioStore.getState().snapNodesToGrid([a], 8);
    expect(getNode(a).rectTransform.anchoredPosition).toEqual({ x: -40, y: 8 });
    expect(getNode(a).rectTransform.sizeDelta).toEqual({ x: 80, y: 40 });

    // Space Between in 400px panel with two 80px items -> left at -160, right at +160
    useStudioStore.getState().distributeNodes([a, b], 'spaceBetweenH');
    expect(getNode(a).rectTransform.anchoredPosition.x).toBe(-160);
    expect(getNode(b).rectTransform.anchoredPosition.x).toBe(160);

    // Swap positions -> A and B trade places!
    useStudioStore.getState().swapNodePositions([a, b]);
    expect(getNode(a).rectTransform.anchoredPosition.x).toBe(160);
    expect(getNode(b).rectTransform.anchoredPosition.x).toBe(-160);

    // Mirror horizontally -> swaps them back around group center without touching scale!
    useStudioStore.getState().mirrorNodePositions([a, b], 'horizontal');
    expect(getNode(a).rectTransform.anchoredPosition.x).toBe(-160);
    expect(getNode(b).rectTransform.anchoredPosition.x).toBe(160);
    expect(getNode(a).rectTransform.scale).toEqual({ x: 1, y: 1 });

    // Space Evenly in 400px panel with two 80px items -> gap = (400 - 160)/3 = 80 -> centers at -80 and +80
    useStudioStore.getState().distributeNodes([a, b], 'spaceEvenlyH');
    expect(getNode(a).rectTransform.anchoredPosition.x).toBe(-80);
    expect(getNode(b).rectTransform.anchoredPosition.x).toBe(80);
  });

  it('supports Unity Sync Anchor, Stretch X/Y/Both, Corners to Anchors, Match Largest, Wrap in LayoutGroup, and Bake LayoutGroup', () => {
    const s0 = useStudioStore.getState();
    const scrId = s0.activeScreenId!;
    const rootId = s0.project.screens[scrId].rootNodeId;
    const panelId = s0.addWidgetNode('Image', rootId, { x: 0, y: 0 })!;
    s0.updateNodeRectTransform(panelId, (rt) => ({ ...rt, sizeDelta: { x: 500, y: 300 } }));

    const btn1 = useStudioStore.getState().addWidgetNode('Image', panelId, { x: -120, y: 0 })!;
    const btn2 = useStudioStore.getState().addWidgetNode('Image', panelId, { x: 20, y: 0 })!;
    const btn3 = useStudioStore.getState().addWidgetNode('Image', panelId, { x: 160, y: 0 })!;
    useStudioStore.getState().updateNodeRectTransform(btn1, (rt) => ({ ...rt, sizeDelta: { x: 80, y: 50 } }));
    useStudioStore.getState().updateNodeRectTransform(btn2, (rt) => ({ ...rt, sizeDelta: { x: 120, y: 70 } }));
    useStudioStore.getState().updateNodeRectTransform(btn3, (rt) => ({ ...rt, sizeDelta: { x: 90, y: 50 } }));
    const getNode = (id: string) => useStudioStore.getState().project.screens[scrId].nodes[id];

    // Align Right + Sync Anchor in 1 Undo step
    const pastBefore = useStudioStore.getState().past.length;
    useStudioStore.getState().alignNodes([btn1], 'right', { syncAnchor: true });
    expect(useStudioStore.getState().past.length).toBe(pastBefore + 1);
    expect(getNode(btn1).rectTransform.anchorMin.x).toBe(1);
    expect(getNode(btn1).rectTransform.anchorMax.x).toBe(1);
    expect(getNode(btn1).rectTransform.anchoredPosition.x).toBe(-40);

    // Match Largest width across all 3 -> all become 120px wide
    useStudioStore.getState().matchNodesSize([btn1, btn2, btn3], 'width', 'largest');
    expect(getNode(btn1).rectTransform.sizeDelta.x).toBe(120);
    expect(getNode(btn3).rectTransform.sizeDelta.x).toBe(120);

    // Stretch Horizontal on btn1 -> anchorMin.x=0, anchorMax.x=1, sizeDelta.x=0, Y untouched
    useStudioStore.getState().stretchNodesToParent([btn1], 'horizontal');
    expect(getNode(btn1).rectTransform.anchorMin.x).toBe(0);
    expect(getNode(btn1).rectTransform.anchorMax.x).toBe(1);
    expect(getNode(btn1).rectTransform.sizeDelta.x).toBe(0);
    expect(getNode(btn1).rectTransform.sizeDelta.y).toBe(50);

    // Corners to Anchors on btn2 after moving offset
    useStudioStore.getState().updateNodeRectTransform(btn2, (rt) => ({
      ...rt,
      anchorMin: { x: 0, y: 0 },
      anchorMax: { x: 1, y: 1 },
      anchoredPosition: { x: 15, y: -10 },
      sizeDelta: { x: -40, y: -20 },
    }));
    useStudioStore.getState().cornersToAnchors([btn2]);
    expect(getNode(btn2).rectTransform.anchoredPosition).toEqual({ x: 0, y: 0 });
    expect(getNode(btn2).rectTransform.sizeDelta).toEqual({ x: 0, y: 0 });

    // Wrap in LayoutGroup (Auto) -> infers HorizontalLayoutGroup
    useStudioStore.getState().updateNodeRectTransform(btn1, (rt) => ({
      ...rt,
      anchorMin: { x: 0.5, y: 0.5 },
      anchorMax: { x: 0.5, y: 0.5 },
      anchoredPosition: { x: -140, y: 0 },
      sizeDelta: { x: 80, y: 50 },
    }));
    useStudioStore.getState().updateNodeRectTransform(btn2, (rt) => ({
      ...rt,
      anchorMin: { x: 0.5, y: 0.5 },
      anchorMax: { x: 0.5, y: 0.5 },
      anchoredPosition: { x: 0, y: 0 },
      sizeDelta: { x: 80, y: 50 },
    }));
    useStudioStore.getState().updateNodeRectTransform(btn3, (rt) => ({
      ...rt,
      anchorMin: { x: 0.5, y: 0.5 },
      anchorMax: { x: 0.5, y: 0.5 },
      anchoredPosition: { x: 140, y: 0 },
      sizeDelta: { x: 80, y: 50 },
    }));

    const lgId = useStudioStore.getState().wrapNodesInLayoutGroup([btn3, btn1, btn2], 'auto');
    expect(lgId).toBeTruthy();
    const lgNode = getNode(lgId!);
    expect(lgNode.childrenIds).toEqual([btn1, btn2, btn3]); // sorted visually left-to-right!
    const hlg = lgNode.components.find((c) => c.type === 'HorizontalLayoutGroup');
    expect(hlg).toBeDefined();
    if (hlg && hlg.type === 'HorizontalLayoutGroup') {
      expect(hlg.spacing).toBe(60); // (0 - 40) - (-140 + 40) = 60px gap!
    }

    // Bake LayoutGroup -> removes HorizontalLayoutGroup while preserving child positions
    const baked = useStudioStore.getState().bakeLayoutGroup(lgId!);
    expect(baked).toBe(true);
    expect(
      getNode(lgId!).components.some((c) => c.type === 'HorizontalLayoutGroup')
    ).toBe(false);
    expect(getNode(btn1).rectTransform.anchoredPosition.x).toBeLessThan(
      getNode(btn2).rectTransform.anchoredPosition.x
    );
    expect(getNode(btn2).rectTransform.anchoredPosition.x).toBeLessThan(
      getNode(btn3).rectTransform.anchoredPosition.x
    );
  });
});
