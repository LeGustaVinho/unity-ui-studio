import { describe, expect, it } from 'vitest';
import {
  createScreenDocument,
  type ScreenDocument,
  type ScreenTransition,
  type UINode,
} from '@unity-ui-studio/schema';
import {
  clearLayoutCache,
  getCachedExpandedTree,
  getCachedResolvedLayout,
  getCachedSubtreeVersions,
} from '../src/utils/layoutCache';
import { detectNodeSpecialFx } from '../src/utils/specialFx';
import { buildNodePickerEntries } from '../src/utils/assetPicker';
import {
  computeFlowAutoArrangeLayout,
  detectFlowOverlaps,
} from '../src/utils/flowAutoArrange';

function makeNode(
  id: string,
  name: string,
  parentId: string | null,
  overrides?: Partial<UINode>
): UINode {
  return {
    id,
    name,
    parentId,
    childrenIds: [],
    active: true,
    rectTransform: {
      anchorMin: { x: 0.5, y: 0.5 },
      anchorMax: { x: 0.5, y: 0.5 },
      pivot: { x: 0.5, y: 0.5 },
      anchoredPosition: { x: 0, y: 0 },
      sizeDelta: { x: 120, y: 40 },
      rotationZ: 0,
      scale: { x: 1, y: 1 },
    },
    components: [],
    ...overrides,
  };
}

describe('Web Editor Performance Regression Suite', () => {
  it('WeakMap layoutCache holds 100 screens with 0 evictions and preserves structural sharing across edits', () => {
    clearLayoutCache();
    const prefabs = {};
    const sprites = {};
    const fonts = {};
    const screens: ScreenDocument[] = [];
    for (let i = 0; i < 100; i++) {
      const sc = createScreenDocument('feat_1', `Screen ${i}`, 'screen');
      sc.id = `scr_${i}`;
      const childA = makeNode(`a_${i}`, 'PanelA', sc.rootNodeId);
      const childB = makeNode(`b_${i}`, 'PanelB', sc.rootNodeId);
      sc.nodes[childA.id] = childA;
      sc.nodes[childB.id] = childB;
      sc.nodes[sc.rootNodeId].childrenIds.push(childA.id, childB.id);
      screens.push(sc);
    }

    // Populate cache for all 100 screens
    const firstExpanded = screens.map((sc) =>
      getCachedExpandedTree(sc.rootNodeId, sc.nodes, prefabs)
    );
    const firstLayouts = screens.map((sc, idx) =>
      getCachedResolvedLayout(
        sc.rootNodeId,
        firstExpanded[idx].nodes,
        1920,
        1080,
        100,
        sprites,
        fonts
      )
    );

    // Re-query all 100 screens: previously a 6-entry FIFO evicted 94 screens; WeakMap must hit 100%
    for (let i = 0; i < 100; i++) {
      const exp2 = getCachedExpandedTree(screens[i].rootNodeId, screens[i].nodes, prefabs);
      expect(exp2).toBe(firstExpanded[i]);
      const lay2 = getCachedResolvedLayout(
        screens[i].rootNodeId,
        exp2.nodes,
        1920,
        1080,
        100,
        sprites,
        fonts
      );
      expect(lay2).toBe(firstLayouts[i]);
    }

    // Mutate ONLY childA in screen 0 -> childB's ComputedRect must be structurally shared (===)
    const sc0 = screens[0];
    const nextNodes: Record<string, UINode> = {
      ...sc0.nodes,
      a_0: {
        ...sc0.nodes['a_0'],
        rectTransform: {
          ...sc0.nodes['a_0'].rectTransform,
          anchoredPosition: { x: 42, y: -15 },
        },
      },
    };
    const expAfter = getCachedExpandedTree(sc0.rootNodeId, nextNodes, prefabs);
    const layAfter = getCachedResolvedLayout(
      sc0.rootNodeId,
      expAfter.nodes,
      1920,
      1080,
      100,
      sprites,
      fonts
    );
    expect(layAfter['a_0']).not.toBe(firstLayouts[0]['a_0']);
    expect(layAfter['b_0']).toBe(firstLayouts[0]['b_0']);

    // Subtree versions: only a_0 and root should bump; untouched sibling b_0 stays identical
    const v1 = getCachedSubtreeVersions(
      sc0.rootNodeId,
      firstExpanded[0].nodes,
      firstLayouts[0],
      sprites,
      fonts
    );
    const v2 = getCachedSubtreeVersions(
      sc0.rootNodeId,
      expAfter.nodes,
      layAfter,
      sprites,
      fonts
    );
    expect(v2['a_0']).not.toBe(v1['a_0']);
    expect(v2[sc0.rootNodeId]).not.toBe(v1[sc0.rootNodeId]);
    expect(v2['b_0']).toBe(v1['b_0']);

    // Regression: changing pivot only (keeping bounds identical) must NOT reuse stale ComputedRect
    const repivotNodes: Record<string, UINode> = {
      ...nextNodes,
      b_0: {
        ...nextNodes['b_0'],
        rectTransform: {
          ...nextNodes['b_0'].rectTransform,
          pivot: { x: 0, y: 0 },
          anchoredPosition: { x: -60, y: -20 },
        },
      },
    };
    const expRepivot = getCachedExpandedTree(sc0.rootNodeId, repivotNodes, prefabs);
    const layRepivot = getCachedResolvedLayout(
      sc0.rootNodeId,
      expRepivot.nodes,
      1920,
      1080,
      100,
      sprites,
      fonts
    );
    expect(layRepivot['b_0'].left).toBeCloseTo(layAfter['b_0'].left, 4);
    expect(layRepivot['b_0'].canvasPivot.x).not.toBeCloseTo(layAfter['b_0'].canvasPivot.x, 4);
    expect(layRepivot['b_0']).not.toBe(layAfter['b_0']);

    // Regression: unlinking Toggle.graphicNodeId must mark the FORMER target node dirty
    const toggleNode = makeNode('tog_0', 'Toggle', sc0.rootNodeId, {
      components: [
        {
          type: 'Toggle',
          enabled: true,
          interactable: true,
          isOn: true,
          graphicNodeId: 'b_0',
          toggleGroupNodeId: null,
          transition: 'None',
          targetGraphicNodeId: null,
          normalColor: { r: 1, g: 1, b: 1, a: 1 },
          highlightedColor: { r: 1, g: 1, b: 1, a: 1 },
          pressedColor: { r: 1, g: 1, b: 1, a: 1 },
          disabledColor: { r: 1, g: 1, b: 1, a: 0.5 },
        },
      ],
    });
    const withToggle: Record<string, UINode> = {
      ...repivotNodes,
      [sc0.rootNodeId]: {
        ...repivotNodes[sc0.rootNodeId],
        childrenIds: [...repivotNodes[sc0.rootNodeId].childrenIds, 'tog_0'],
      },
      tog_0: toggleNode,
    };
    const expTog1 = getCachedExpandedTree(sc0.rootNodeId, withToggle, prefabs);
    const layTog1 = getCachedResolvedLayout(
      sc0.rootNodeId,
      expTog1.nodes,
      1920,
      1080,
      100,
      sprites,
      fonts
    );
    const vt1 = getCachedSubtreeVersions(sc0.rootNodeId, expTog1.nodes, layTog1, sprites, fonts);

    const unlinkedToggle: Record<string, UINode> = {
      ...withToggle,
      tog_0: {
        ...toggleNode,
        components: [
          {
            ...toggleNode.components[0],
            graphicNodeId: null,
          } as UINode['components'][number],
        ],
      },
    };
    const expTog2 = getCachedExpandedTree(sc0.rootNodeId, unlinkedToggle, prefabs);
    const layTog2 = getCachedResolvedLayout(
      sc0.rootNodeId,
      expTog2.nodes,
      1920,
      1080,
      100,
      sprites,
      fonts
    );
    const vt2 = getCachedSubtreeVersions(sc0.rootNodeId, expTog2.nodes, layTog2, sprites, fonts);
    expect(vt2['b_0']).not.toBe(vt1['b_0']);
  });

  it('WeakMap-caches detectNodeSpecialFx and returns identical references on repeated calls', () => {
    const plainNode = makeNode('n1', 'Plain', null);
    const fx1 = detectNodeSpecialFx(plainNode);
    const fx2 = detectNodeSpecialFx(plainNode);
    expect(fx1).toBe(fx2);
    expect(fx1.hasSpecialFx).toBe(false);
  });

  it('builds 3,000-node picker entries in O(N) well under 100ms', () => {
    const nodes: Record<string, UINode> = {};
    const rootId = 'root';
    nodes[rootId] = makeNode(rootId, 'Canvas', null);
    let count = 1;
    for (let g = 0; g < 60 && count < 3000; g++) {
      const gId = `g_${g}`;
      nodes[gId] = makeNode(gId, `Group_${g}`, rootId);
      nodes[rootId].childrenIds.push(gId);
      count++;
      for (let i = 0; i < 49 && count < 3000; i++) {
        const cId = `c_${g}_${i}`;
        nodes[cId] = makeNode(cId, `Child_${i}`, gId);
        nodes[gId].childrenIds.push(cId);
        count++;
      }
    }

    const t0 = performance.now();
    const entries = buildNodePickerEntries({
      allNodes: nodes,
      currentNodeId: rootId,
    });
    const elapsedMs = performance.now() - t0;

    expect(entries.length).toBe(count);
    expect(entries.some((e) => e.fullPath.includes('Canvas / Group_'))).toBe(true);
    expect(elapsedMs).toBeLessThan(100);
  });

  it('auto-arranges 120 screens and 250 transitions with Fenwick crossing minimization and 0 overlaps', () => {
    const featId = 'feat_large';
    const screens: ScreenDocument[] = [];
    const transitions: ScreenTransition[] = [];

    for (let i = 0; i < 120; i++) {
      const sc = createScreenDocument(
        featId,
        `Screen ${i}`,
        i % 5 === 0 ? 'popup' : 'screen'
      );
      sc.id = `s_${i}`;
      screens.push(sc);
    }

    for (let i = 0; i < 250; i++) {
      const src = i % 115;
      const dst = Math.min(119, src + 1 + (i % 5));
      transitions.push({
        id: `t_${i}`,
        sourceScreenId: `s_${src}`,
        sourceButtonNodeId: `btn_${i}`,
        action: dst % 5 === 0 ? 'openPopup' : 'openScreen',
        targetScreenId: `s_${dst}`,
      });
    }

    const features = {
      [featId]: {
        id: featId,
        name: 'Massive Feature',
        color: '#3b82f6',
        screenIds: screens.map((s) => s.id),
        entryScreenId: 's_0',
      },
    };

    const t0 = performance.now();
    const positions = computeFlowAutoArrangeLayout({
      screens,
      transitions,
      features,
      featureOrder: [featId],
      canvasWidth: 1920,
      canvasHeight: 1080,
    });
    const elapsedMs = performance.now() - t0;

    expect(Object.keys(positions).length).toBe(120);
    const boxes = screens.map((sc) => ({
      id: sc.id,
      x: positions[sc.id].x,
      y: positions[sc.id].y,
      width: 240,
      height: 160,
    }));
    expect(detectFlowOverlaps(boxes)).toEqual([]);
    expect(elapsedMs).toBeLessThan(400);
  });
});
