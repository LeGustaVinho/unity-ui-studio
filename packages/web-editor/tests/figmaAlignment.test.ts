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
});
