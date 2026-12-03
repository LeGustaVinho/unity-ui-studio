import { describe, expect, it } from 'vitest';
import {
  AspectRatioFitterComponent,
  ContentSizeFitterComponent,
  createDefaultComponent,
  createNode,
  GridLayoutGroupComponent,
  HorizontalLayoutGroupComponent,
  LayoutElementComponent,
  RawImageComponent,
  TmpTextComponent,
  UINode,
  VerticalLayoutGroupComponent,
} from '@unity-ui-studio/schema';
import { resolveTreeLayout } from '../src/index.js';

describe('4-Pass Unity LayoutRebuilder Solver', () => {
  it('computes HorizontalLayoutGroup with padding, spacing, flexibleWidth, and ignoreLayout', () => {
    const hlg = createDefaultComponent(
      'HorizontalLayoutGroup'
    ) as HorizontalLayoutGroupComponent;
    hlg.padding = { left: 20, right: 20, top: 10, bottom: 10 };
    hlg.spacing = 10;
    hlg.childControlWidth = true;
    hlg.childControlHeight = true;
    hlg.childForceExpandWidth = false;
    hlg.childForceExpandHeight = true;

    const leFixed = createDefaultComponent('LayoutElement') as LayoutElementComponent;
    leFixed.preferredWidth = 100;

    const leFlex = createDefaultComponent('LayoutElement') as LayoutElementComponent;
    leFlex.preferredWidth = 100;
    leFlex.flexibleWidth = 1;

    const leIgnored = createDefaultComponent('LayoutElement') as LayoutElementComponent;
    leIgnored.ignoreLayout = true;

    const root = createNode('Row', null, { sizeDelta: { x: 500, y: 120 } }, [hlg], 'row');
    root.childrenIds = ['c1', 'c2', 'c3'];

    const c1 = createNode('Fixed', 'row', { sizeDelta: { x: 50, y: 50 } }, [leFixed], 'c1');
    const c2 = createNode('Flex', 'row', { sizeDelta: { x: 50, y: 50 } }, [leFlex], 'c2');
    const c3 = createNode(
      'BadgeOverlay',
      'row',
      { anchoredPosition: { x: 10, y: 20 }, sizeDelta: { x: 40, y: 40 } },
      [leIgnored],
      'c3'
    );

    const nodes: Record<string, UINode> = { row: root, c1, c2, c3 };
    const layout = resolveTreeLayout('row', nodes, { x: 1080, y: 2160 });

    // Inner width = 500 - 40 = 460; spacing = 10; c1 pref=100, c2 pref=100 + surplus 250 = 350
    expect(layout['c1'].left).toBeCloseTo(20, 3);
    expect(layout['c1'].width).toBeCloseTo(100, 3);
    expect(layout['c1'].height).toBeCloseTo(100, 3); // 120 - 20 top/bottom padding
    expect(layout['c1'].drivenBy?.componentType).toBe('HorizontalLayoutGroup');

    expect(layout['c2'].left).toBeCloseTo(130, 3); // 20 + 100 + 10
    expect(layout['c2'].width).toBeCloseTo(350, 3);

    // Ignored child keeps its own free RectTransform size & is NOT driven
    expect(layout['c3'].width).toBeCloseTo(40, 3);
    expect(layout['c3'].drivenBy).toBeUndefined();
  });

  it('supports reverseArrangement in HorizontalLayoutGroup', () => {
    const hlg = createDefaultComponent(
      'HorizontalLayoutGroup'
    ) as HorizontalLayoutGroupComponent;
    hlg.padding = { left: 0, right: 0, top: 0, bottom: 0 };
    hlg.spacing = 10;
    hlg.childControlWidth = true;
    hlg.childForceExpandWidth = false;
    hlg.reverseArrangement = true;

    const le1 = createDefaultComponent('LayoutElement') as LayoutElementComponent;
    le1.preferredWidth = 80;
    const le2 = createDefaultComponent('LayoutElement') as LayoutElementComponent;
    le2.preferredWidth = 120;

    const root = createNode('Row', null, { sizeDelta: { x: 400, y: 100 } }, [hlg], 'row');
    root.childrenIds = ['a', 'b'];
    const a = createNode('A', 'row', {}, [le1], 'a');
    const b = createNode('B', 'row', {}, [le2], 'b');

    const layout = resolveTreeLayout('row', { row: root, a, b }, { x: 1080, y: 2160 });
    // Reverse: 'b' comes first at x=0 (width 120), 'a' comes at x=130 (width 80)
    expect(layout['b'].left).toBeCloseTo(0, 3);
    expect(layout['a'].left).toBeCloseTo(130, 3);
  });

  it('sizes VerticalLayoutGroup dynamically via ContentSizeFitter PreferredSize', () => {
    const vlg = createDefaultComponent(
      'VerticalLayoutGroup'
    ) as VerticalLayoutGroupComponent;
    vlg.padding = { left: 16, right: 16, top: 20, bottom: 20 };
    vlg.spacing = 12;
    vlg.childControlWidth = true;
    vlg.childControlHeight = true;
    vlg.childForceExpandWidth = true;
    vlg.childForceExpandHeight = false;

    const csf = createDefaultComponent(
      'ContentSizeFitter'
    ) as ContentSizeFitterComponent;
    csf.horizontalFit = 'Unconstrained';
    csf.verticalFit = 'PreferredSize';

    const makeItem = (id: string, h: number) => {
      const le = createDefaultComponent('LayoutElement') as LayoutElementComponent;
      le.preferredHeight = h;
      return createNode(id, 'col', {}, [le], id);
    };

    const root = createNode(
      'Col',
      null,
      { pivot: { x: 0.5, y: 1 }, sizeDelta: { x: 400, y: 50 } },
      [vlg, csf],
      'col'
    );
    root.childrenIds = ['i1', 'i2', 'i3'];

    const nodes: Record<string, UINode> = {
      col: root,
      i1: makeItem('i1', 60),
      i2: makeItem('i2', 80),
      i3: makeItem('i3', 100),
    };

    const layout = resolveTreeLayout('col', nodes, { x: 1080, y: 2160 });
    // Expected preferred height: 20 + 60 + 12 + 80 + 12 + 100 + 20 = 304
    expect(layout['col'].height).toBeCloseTo(304, 3);
    expect(layout['col'].drivenBy?.componentType).toBe('ContentSizeFitter');
    expect(layout['i1'].cssInParent.top).toBeCloseTo(20, 3);
    expect(layout['i2'].cssInParent.top).toBeCloseTo(92, 3);
    expect(layout['i3'].cssInParent.top).toBeCloseTo(184, 3);
    expect(layout['i1'].width).toBeCloseTo(368, 3); // 400 - 32
  });

  it('positions GridLayoutGroup cells accurately with FixedColumnCount and ContentSizeFitter', () => {
    const grid = createDefaultComponent(
      'GridLayoutGroup'
    ) as GridLayoutGroupComponent;
    grid.padding = { left: 10, right: 10, top: 10, bottom: 10 };
    grid.cellSize = { x: 100, y: 80 };
    grid.spacing = { x: 20, y: 10 };
    grid.constraint = 'FixedColumnCount';
    grid.constraintCount = 3;

    const csf = createDefaultComponent(
      'ContentSizeFitter'
    ) as ContentSizeFitterComponent;
    csf.horizontalFit = 'PreferredSize';
    csf.verticalFit = 'PreferredSize';

    const root = createNode('Grid', null, { sizeDelta: { x: 100, y: 100 } }, [grid, csf], 'grid');
    const nodes: Record<string, UINode> = { grid: root };
    for (let i = 0; i < 5; i++) {
      const id = `cell_${i}`;
      root.childrenIds.push(id);
      nodes[id] = createNode(id, 'grid', {}, [], id);
    }

    const layout = resolveTreeLayout('grid', nodes, { x: 1080, y: 2160 });
    // 3 cols: 10 + 100*3 + 20*2 + 10 = 360
    // 2 rows (5 items / 3): 10 + 80*2 + 10*1 + 10 = 190
    expect(layout['grid'].width).toBeCloseTo(360, 3);
    expect(layout['grid'].height).toBeCloseTo(190, 3);

    expect(layout['cell_0'].cssInParent.left).toBeCloseTo(10, 3);
    expect(layout['cell_0'].cssInParent.top).toBeCloseTo(10, 3);
    expect(layout['cell_1'].cssInParent.left).toBeCloseTo(130, 3);
    expect(layout['cell_3'].cssInParent.left).toBeCloseTo(10, 3);
    expect(layout['cell_3'].cssInParent.top).toBeCloseTo(100, 3);
    expect(layout['cell_4'].width).toBeCloseTo(100, 3);
    expect(layout['cell_4'].height).toBeCloseTo(80, 3);
  });

  it('enforces AspectRatioFitter WidthControlsHeight and FitInParent accurately', () => {
    const arfW = createDefaultComponent(
      'AspectRatioFitter'
    ) as AspectRatioFitterComponent;
    arfW.aspectMode = 'WidthControlsHeight';
    arfW.aspectRatio = 2; // 2:1

    const arfFit = createDefaultComponent(
      'AspectRatioFitter'
    ) as AspectRatioFitterComponent;
    arfFit.aspectMode = 'FitInParent';
    arfFit.aspectRatio = 1; // Square inside 600x300 parent -> 300x300 centered

    const root = createNode('Root', null, { sizeDelta: { x: 600, y: 100 } }, [arfW], 'root');
    root.childrenIds = ['child'];
    const child = createNode('SquareChild', 'root', { sizeDelta: { x: 10, y: 10 } }, [arfFit], 'child');

    const layout = resolveTreeLayout('root', { root, child }, { x: 1080, y: 2160 });
    // Root width 600, aspect 2 -> height 300
    expect(layout['root'].height).toBeCloseTo(300, 3);
    // Child FitInParent 1:1 inside 600x300 -> 300x300 centered at left=150, bottom=0
    expect(layout['child'].width).toBeCloseTo(300, 3);
    expect(layout['child'].height).toBeCloseTo(300, 3);
    expect(layout['child'].left).toBeCloseTo(150, 3);
    expect(layout['child'].bottom).toBeCloseTo(0, 3);
  });

  it('fits TMP_Text, RawImage, and pivot-anchored ContentSizeFitter accurately', () => {
    const txt = createDefaultComponent('TMP_Text') as TmpTextComponent;
    txt.text = 'Hello Unity ContentSizeFitter';
    txt.fontSize = 40;
    const csfBoth = createDefaultComponent(
      'ContentSizeFitter'
    ) as ContentSizeFitterComponent;
    csfBoth.horizontalFit = 'PreferredSize';
    csfBoth.verticalFit = 'PreferredSize';

    const rawImg = createDefaultComponent('RawImage') as RawImageComponent;
    rawImg.textureId = 'tex_1';
    const csfRaw = createDefaultComponent(
      'ContentSizeFitter'
    ) as ContentSizeFitterComponent;
    csfRaw.horizontalFit = 'PreferredSize';
    csfRaw.verticalFit = 'PreferredSize';

    const root = createNode('Root', null, { sizeDelta: { x: 1080, y: 2160 } }, [], 'root');
    root.childrenIds = ['lbl', 'raw'];
    // Pivot top-left (0, 1) -> growing right/down keeps top-left corner fixed
    const lbl = createNode(
      'Label',
      'root',
      {
        anchorMin: { x: 0, y: 1 },
        anchorMax: { x: 0, y: 1 },
        pivot: { x: 0, y: 1 },
        anchoredPosition: { x: 50, y: -100 },
        sizeDelta: { x: 80, y: 20 },
      },
      [txt, csfBoth],
      'lbl'
    );
    const raw = createNode(
      'Raw',
      'root',
      { sizeDelta: { x: 10, y: 10 } },
      [rawImg, csfRaw],
      'raw'
    );

    const layout = resolveTreeLayout(
      'root',
      { root, lbl, raw },
      { x: 1080, y: 2160 },
      {
        sprites: {
          tex_1: {
            id: 'tex_1',
            name: 'Banner',
            path: 'banner.png',
            width: 320,
            height: 140,
            pixelsPerUnit: 100,
            border: { left: 0, bottom: 0, right: 0, top: 0 },
            pivot: { x: 0.5, y: 0.5 },
            source: 'local',
          },
        },
      }
    );

    expect(layout['lbl'].width).toBeGreaterThan(200);
    expect(layout['lbl'].height).toBeGreaterThan(30);
    // Top-left stayed fixed at (50, 100) because pivot is (0, 1)
    expect(layout['lbl'].cssInParent.left).toBeCloseTo(50, 2);
    expect(layout['lbl'].cssInParent.top).toBeCloseTo(100, 2);
    expect(layout['lbl'].drivenBy?.componentType).toBe('ContentSizeFitter');
    expect(layout['lbl'].drivenBy?.width).toBe(true);
    expect(layout['lbl'].drivenBy?.height).toBe(true);

    expect(layout['raw'].width).toBeCloseTo(320, 2);
    expect(layout['raw'].height).toBeCloseTo(140, 2);
  });

  it('respects nested child ContentSizeFitter inside VerticalLayoutGroup when childControlHeight is false', () => {
    const vlg = createDefaultComponent(
      'VerticalLayoutGroup'
    ) as VerticalLayoutGroupComponent;
    vlg.padding = { left: 10, right: 10, top: 10, bottom: 10 };
    vlg.spacing = 12;
    vlg.childControlWidth = true;
    vlg.childControlHeight = false;

    const outerCsf = createDefaultComponent(
      'ContentSizeFitter'
    ) as ContentSizeFitterComponent;
    outerCsf.horizontalFit = 'Unconstrained';
    outerCsf.verticalFit = 'PreferredSize';

    const childLe = createDefaultComponent('LayoutElement') as LayoutElementComponent;
    childLe.preferredHeight = 90;
    const childCsf = createDefaultComponent(
      'ContentSizeFitter'
    ) as ContentSizeFitterComponent;
    childCsf.horizontalFit = 'Unconstrained';
    childCsf.verticalFit = 'PreferredSize';

    const root = createNode('Root', null, { sizeDelta: { x: 1080, y: 2160 } }, [], 'root');
    root.childrenIds = ['stack'];
    const stack = createNode(
      'Stack',
      'root',
      { sizeDelta: { x: 400, y: 20 } },
      [vlg, outerCsf],
      'stack'
    );
    stack.childrenIds = ['c1', 'c2'];
    // Initial height is 20, but childCsf grows c1 to 90 via childLe.preferredHeight!
    const c1 = createNode('C1', 'stack', { sizeDelta: { x: 200, y: 20 } }, [childLe, childCsf], 'c1');
    const c2 = createNode('C2', 'stack', { sizeDelta: { x: 200, y: 40 } }, [], 'c2');

    const layout = resolveTreeLayout('root', { root, stack, c1, c2 }, { x: 1080, y: 2160 });
    expect(layout['c1'].height).toBeCloseTo(90, 2);
    // Stack height = padTop(10) + c1(90) + spacing(12) + c2(40) + padBottom(10) = 162
    expect(layout['stack'].height).toBeCloseTo(162, 2);
  });
});
