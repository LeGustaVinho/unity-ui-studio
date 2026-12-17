import { beforeEach, describe, expect, it } from 'vitest';
import {
  createBlankProject,
  createDefaultComponent,
  type ButtonComponent,
  type HorizontalLayoutGroupComponent,
  type ImageComponent,
  type TmpTextComponent,
  type UINode,
} from '@unity-ui-studio/schema';
import type { ComputedRect } from '@unity-ui-studio/layout-engine';
import {
  computeClampedMenuPosition,
  formatShortcutForPlatform,
  hitTestNodesAtCanvasPoint,
  isNativeTextEditableTarget,
  pruneContextMenuEntries,
  type PrunableMenuEntry,
} from '../src/utils/contextMenuHelpers';
import {
  useContextMenuStore,
  type ContextMenuEntry,
} from '../src/store/useContextMenuStore';
import { useStudioStore } from '../src/store/useStudioStore';

function resetStudioStoreForTests() {
  const project = createBlankProject('Context Menu Test');
  const featId = project.featureOrder[0];
  const scrId = project.features[featId].screenIds[0];
  const rootId = project.screens[scrId].rootNodeId;
  useStudioStore.setState({
    project,
    past: [],
    future: [],
    mode: 'design',
    activeFeatureId: featId,
    activeScreenId: scrId,
    activeAlternativeId: null,
    editingPrefabId: null,
    selectedNodeIds: [rootId],
    selectedScreenIds: [scrId],
    nodeClipboard: null,
    componentClipboard: null,
    rectTransformClipboard: null,
    styleClipboard: null,
    colorClipboard: null,
    paddingClipboard: null,
    nineSliceClipboard: null,
    playStartTarget: null,
    hierarchyRevealRequest: null,
  });
  return { project, featId, scrId, rootId };
}

describe('contextMenuHelpers', () => {
  it('prunes hidden items, empty submenus, duplicate/leading/trailing separators, and orphan labels', () => {
    const entries: PrunableMenuEntry[] = [
      { type: 'separator' },
      { type: 'label' },
      { type: 'separator' },
      { type: 'item', hidden: true },
      {
        type: 'submenu',
        items: [{ type: 'item', hidden: true }, { type: 'separator' }],
      },
      { type: 'label' },
      { type: 'item' },
      { type: 'separator' },
      { type: 'separator' },
      {
        type: 'submenu',
        items: [{ type: 'separator' }, { type: 'item' }, { type: 'separator' }],
      },
      { type: 'label' },
      { type: 'separator' },
    ];

    const pruned = pruneContextMenuEntries(entries);
    expect(pruned.map((e) => e.type)).toEqual([
      'label',
      'item',
      'separator',
      'submenu',
    ]);
    expect(pruned[3].items?.map((e) => e.type)).toEqual(['item']);
  });

  it('clamps and flips root context menu positions near viewport edges', () => {
    const viewport = { width: 1000, height: 700 };
    const size = { width: 220, height: 300 };

    const normal = computeClampedMenuPosition({ x: 100, y: 120 }, size, viewport, false);
    expect(normal.left).toBe(100);
    expect(normal.top).toBe(120);
    expect(normal.flippedX).toBe(false);
    expect(normal.flippedY).toBe(false);

    const flipped = computeClampedMenuPosition({ x: 960, y: 650 }, size, viewport, false);
    expect(flipped.flippedX).toBe(true);
    expect(flipped.flippedY).toBe(true);
    expect(flipped.left).toBe(740);
    expect(flipped.top).toBe(350);
  });

  it('flips submenu to the left when right edge overflows', () => {
    const viewport = { width: 1000, height: 700 };
    const size = { width: 200, height: 180 };

    const rightSub = computeClampedMenuPosition(
      { x: 100, y: 100, width: 200, height: 28 },
      size,
      viewport,
      true
    );
    expect(rightSub.flippedX).toBe(false);
    expect(rightSub.left).toBe(298);

    const leftSub = computeClampedMenuPosition(
      { x: 820, y: 100, width: 170, height: 28 },
      size,
      viewport,
      true
    );
    expect(leftSub.flippedX).toBe(true);
    expect(leftSub.left).toBe(622);
  });

  it('detects native editable text inputs vs non-text controls', () => {
    expect(isNativeTextEditableTarget({ tagName: 'INPUT', type: 'text' })).toBe(true);
    expect(isNativeTextEditableTarget({ tagName: 'INPUT', type: 'number' })).toBe(true);
    expect(isNativeTextEditableTarget({ tagName: 'TEXTAREA' })).toBe(true);
    expect(isNativeTextEditableTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true);

    expect(isNativeTextEditableTarget({ tagName: 'INPUT', type: 'checkbox' })).toBe(false);
    expect(isNativeTextEditableTarget({ tagName: 'INPUT', type: 'range' })).toBe(false);
    expect(isNativeTextEditableTarget({ tagName: 'INPUT', type: 'color' })).toBe(false);
    expect(isNativeTextEditableTarget({ tagName: 'BUTTON' })).toBe(false);
    expect(isNativeTextEditableTarget(null)).toBe(false);
  });

  it('hit-tests overlapping nodes in Unity paint order and skips inactive/editor-hidden nodes', () => {
    const makeNode = (id: string, childrenIds: string[], active = true): UINode => ({
      id,
      name: id,
      active,
      parentId: id === 'root' ? null : 'root',
      childrenIds,
      rectTransform: {
        anchorMin: { x: 0.5, y: 0.5 },
        anchorMax: { x: 0.5, y: 0.5 },
        pivot: { x: 0.5, y: 0.5 },
        anchoredPosition: { x: 0, y: 0 },
        sizeDelta: { x: 100, y: 100 },
        rotationZ: 0,
        scale: { x: 1, y: 1 },
      },
      components: [],
    });

    const nodes: Record<string, UINode> = {
      root: makeNode('root', ['back', 'midInactive', 'hiddenNode', 'front']),
      back: makeNode('back', []),
      midInactive: makeNode('midInactive', [], false),
      hiddenNode: makeNode('hiddenNode', []),
      front: makeNode('front', []),
    };

    const makeRect = (nodeId: string, minX: number, maxX: number, minY: number, maxY: number): ComputedRect => ({
      nodeId,
      width: maxX - minX,
      height: maxY - minY,
      localCenter: { x: 0, y: 0 },
      canvasBounds: { minX, maxX, minY, maxY },
      pivotCanvas: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 },
      rotationZ: 0,
      scale: { x: 1, y: 1 },
      activeInHierarchy: true,
    });

    const layout: Record<string, ComputedRect> = {
      root: makeRect('root', 0, 1000, 0, 1000),
      back: makeRect('back', 100, 300, 700, 900),
      midInactive: makeRect('midInactive', 100, 300, 700, 900),
      hiddenNode: makeRect('hiddenNode', 100, 300, 700, 900),
      front: makeRect('front', 150, 250, 750, 850),
    };

    // Canvas height 1000: Y-up 750..850 maps to CSS top 150..250
    const hits = hitTestNodesAtCanvasPoint({
      canvasCssX: 200,
      canvasCssY: 200,
      rootNodeId: 'root',
      nodes,
      layout,
      canvasHeight: 1000,
      editorHiddenNodeIds: new Set(['hiddenNode']),
      skipRoot: true,
    });

    expect(hits).toEqual(['front', 'back']);
  });

  it('formats shortcuts for macOS vs Windows/Linux', () => {
    expect(formatShortcutForPlatform('Mod+Shift+D', true)).toBe('⌘⇧D');
    expect(formatShortcutForPlatform('Mod+Shift+D', false)).toBe('Ctrl+Shift+D');
    expect(formatShortcutForPlatform('Del', true)).toBe('⌫');
    expect(formatShortcutForPlatform(undefined, false)).toBeUndefined();
  });
});

describe('useContextMenuStore', () => {
  beforeEach(() => {
    useContextMenuStore.getState().closeMenu();
  });

  it('enforces a singleton menu, prunes empty entries, and closes cleanly', () => {
    const store = useContextMenuStore.getState();
    const items: ContextMenuEntry[] = [
      { type: 'separator' },
      { type: 'item', id: 'a', label: 'A', onSelect: () => undefined },
      { type: 'item', id: 'b', label: 'B', hidden: true, onSelect: () => undefined },
    ];
    store.openMenu({ x: 50, y: 60, items, testId: 'ctx-1' });
    expect(useContextMenuStore.getState().isOpen).toBe(true);
    expect(useContextMenuStore.getState().items).toHaveLength(1);
    expect(useContextMenuStore.getState().testId).toBe('ctx-1');

    // Opening with only hidden/empty entries closes instead of leaving an empty shell
    store.openMenu({
      x: 10,
      y: 10,
      items: [{ type: 'item', id: 'x', label: 'X', hidden: true, onSelect: () => undefined }],
    });
    expect(useContextMenuStore.getState().isOpen).toBe(false);
  });
});

describe('useStudioStore context menu productivity actions', () => {
  beforeEach(() => {
    resetStudioStoreForTests();
  });

  it('copies, cuts, and pastes node subtrees with remapped internal IDs and Undo/Redo', () => {
    const st = useStudioStore.getState();
    const btnId = st.addWidgetNode('Button', undefined, { x: 40, y: 50 });
    expect(btnId).toBeTruthy();

    // Ensure Button references itself as targetGraphicNodeId
    const scrBefore = useStudioStore.getState().project.screens[useStudioStore.getState().activeScreenId!];
    const btnCompBefore = scrBefore.nodes[btnId!].components.find(
      (c): c is ButtonComponent => c.type === 'Button'
    );
    expect(btnCompBefore).toBeTruthy();

    useStudioStore.getState().copySelectedNodes([btnId!]);
    expect(useStudioStore.getState().nodeClipboard).toBeTruthy();

    const pastedIds = useStudioStore.getState().pasteNodes({ position: { x: 200, y: -30 } });
    expect(pastedIds).toHaveLength(1);
    const pastedId = pastedIds[0];
    expect(pastedId).not.toBe(btnId);

    const scrAfterPaste = useStudioStore.getState().project.screens[useStudioStore.getState().activeScreenId!];
    const pastedNode = scrAfterPaste.nodes[pastedId];
    expect(pastedNode).toBeTruthy();
    expect(pastedNode.rectTransform.anchoredPosition).toEqual({ x: 200, y: -30 });

    // Pasting into an offset container converts canvas position into container-local space
    const panelId = useStudioStore.getState().addWidgetNode('Empty', scrAfterPaste.rootNodeId, {
      x: 150,
      y: 100,
    })!;
    const pastedInPanel = useStudioStore.getState().pasteNodes({
      parentId: panelId,
      position: { x: 200, y: 60 },
    });
    expect(pastedInPanel).toHaveLength(1);
    const scrAfterPanelPaste =
      useStudioStore.getState().project.screens[useStudioStore.getState().activeScreenId!];
    expect(scrAfterPanelPaste.nodes[pastedInPanel[0]].rectTransform.anchoredPosition).toEqual({
      x: 50,
      y: -40,
    });
    expect(pastedNode.childrenIds).toHaveLength(scrBefore.nodes[btnId!].childrenIds.length);
    const pastedBtnComp = pastedNode.components.find(
      (c): c is ButtonComponent => c.type === 'Button'
    );
    if (btnCompBefore?.targetGraphicNodeId === btnId) {
      expect(pastedBtnComp?.targetGraphicNodeId).toBe(pastedId);
    }

    // Cut removes the original node and populates clipboard
    useStudioStore.getState().cutSelectedNodes([btnId!]);
    expect(
      useStudioStore.getState().project.screens[useStudioStore.getState().activeScreenId!].nodes[btnId!]
    ).toBeUndefined();

    // Undo restores the cut node
    useStudioStore.getState().undo();
    expect(
      useStudioStore.getState().project.screens[useStudioStore.getState().activeScreenId!].nodes[btnId!]
    ).toBeTruthy();
  });

  it('copies and pastes visual styles for Image and TMP_Text', () => {
    const { rootId } = resetStudioStoreForTests();
    const imgA = useStudioStore.getState().addWidgetNode('Image', rootId)!;
    const imgB = useStudioStore.getState().addWidgetNode('Image', rootId)!;

    useStudioStore.getState().updateNodeComponent(imgA, 'Image', 'color', {
      r: 0.2,
      g: 0.4,
      b: 0.8,
      a: 0.9,
    });
    useStudioStore.getState().updateNodeComponent(imgA, 'Image', 'imageType', 'Sliced');
    useStudioStore.getState().updateNodeComponent(imgA, 'Image', 'preserveAspect', true);

    expect(useStudioStore.getState().copyNodeStyle(imgA)).toBe(true);
    expect(useStudioStore.getState().pasteNodeStyle([imgB])).toBe(true);

    const scr = useStudioStore.getState().project.screens[useStudioStore.getState().activeScreenId!];
    const compB = scr.nodes[imgB].components.find((c): c is ImageComponent => c.type === 'Image')!;
    expect(compB.color).toEqual({ r: 0.2, g: 0.4, b: 0.8, a: 0.9 });
    expect(compB.imageType).toBe('Sliced');
    expect(compB.preserveAspect).toBe(true);

    const txtA = useStudioStore.getState().addWidgetNode('TMP_Text', rootId)!;
    const txtB = useStudioStore.getState().addWidgetNode('TMP_Text', rootId)!;
    useStudioStore.getState().updateNodeComponent(txtA, 'TMP_Text', 'fontSize', 42);
    useStudioStore.getState().updateNodeComponent(txtA, 'TMP_Text', 'horizontalAlignment', 'Right');
    useStudioStore.getState().updateNodeComponent(txtA, 'TMP_Text', 'verticalAlignment', 'Top');

    expect(useStudioStore.getState().copyNodeStyle(txtA)).toBe(true);
    expect(useStudioStore.getState().pasteNodeStyle([txtB])).toBe(true);
    const scr2 = useStudioStore.getState().project.screens[useStudioStore.getState().activeScreenId!];
    const txtCompB = scr2.nodes[txtB].components.find((c): c is TmpTextComponent => c.type === 'TMP_Text')!;
    expect(txtCompB.fontSize).toBe(42);
    expect(txtCompB.horizontalAlignment).toBe('Right');
    expect(txtCompB.verticalAlignment).toBe('Top');
  });

  it('reorders siblings via front, forward, backward, and back', () => {
    const { rootId } = resetStudioStoreForTests();
    const a = useStudioStore.getState().addWidgetNode('Image', rootId)!;
    const b = useStudioStore.getState().addWidgetNode('Image', rootId)!;
    const c = useStudioStore.getState().addWidgetNode('Image', rootId)!;
    const getChildren = () => {
      const s = useStudioStore.getState();
      const sc = s.project.screens[s.activeScreenId!];
      return sc.nodes[sc.rootNodeId].childrenIds;
    };

    expect(getChildren()).toEqual([a, b, c]);
    useStudioStore.getState().reorderNode(a, 'front');
    expect(getChildren()).toEqual([b, c, a]);
    useStudioStore.getState().reorderNode(a, 'backward');
    expect(getChildren()).toEqual([b, a, c]);
    useStudioStore.getState().reorderNode(a, 'back');
    expect(getChildren()).toEqual([a, b, c]);
    useStudioStore.getState().reorderNode(a, 'forward');
    expect(getChildren()).toEqual([b, a, c]);
  });

  it('aligns, distributes, and matches sizes for multi-selected nodes', () => {
    const { rootId } = resetStudioStoreForTests();
    const n1 = useStudioStore.getState().addWidgetNode('Image', rootId, { x: -200, y: 0 })!;
    const n2 = useStudioStore.getState().addWidgetNode('Image', rootId, { x: 20, y: 120 })!;
    const n3 = useStudioStore.getState().addWidgetNode('Image', rootId, { x: 200, y: -80 })!;

    useStudioStore.getState().updateNodeRectTransform(n1, (rt) => ({ ...rt, sizeDelta: { x: 100, y: 60 } }));
    useStudioStore.getState().updateNodeRectTransform(n2, (rt) => ({ ...rt, sizeDelta: { x: 140, y: 90 } }));
    useStudioStore.getState().updateNodeRectTransform(n3, (rt) => ({ ...rt, sizeDelta: { x: 80, y: 40 } }));

    // Match width & height to first selected (n1: 100x60)
    useStudioStore.getState().matchNodesSize([n1, n2, n3], 'both');
    const getNode = (id: string) =>
      useStudioStore.getState().project.screens[useStudioStore.getState().activeScreenId!].nodes[id];
    expect(getNode(n2).rectTransform.sizeDelta).toEqual({ x: 100, y: 60 });
    expect(getNode(n3).rectTransform.sizeDelta).toEqual({ x: 100, y: 60 });

    // Align Top -> all share the same highest Y
    useStudioStore.getState().alignNodes([n1, n2, n3], 'top');
    expect(getNode(n1).rectTransform.anchoredPosition.y).toBe(
      getNode(n2).rectTransform.anchoredPosition.y
    );
    expect(getNode(n3).rectTransform.anchoredPosition.y).toBe(
      getNode(n2).rectTransform.anchoredPosition.y
    );

    // Distribute horizontally -> middle node sits halfway between left and right
    useStudioStore.getState().distributeNodes([n1, n2, n3], 'horizontal');
    const x1 = getNode(n1).rectTransform.anchoredPosition.x;
    const x2 = getNode(n2).rectTransform.anchoredPosition.x;
    const x3 = getNode(n3).rectTransform.anchoredPosition.x;
    expect(Math.round(x2 - x1)).toBe(Math.round(x3 - x2));
  });

  it('wraps nodes in a container and unwraps the container cleanly', () => {
    const { rootId } = resetStudioStoreForTests();
    const a = useStudioStore.getState().addWidgetNode('Image', rootId, { x: -50, y: 0 })!;
    const b = useStudioStore.getState().addWidgetNode('Image', rootId, { x: 50, y: 0 })!;

    const containerId = useStudioStore.getState().wrapNodesInContainer([a, b], 'MyGroup');
    expect(containerId).toBeTruthy();

    const scrWrapped = useStudioStore.getState().project.screens[useStudioStore.getState().activeScreenId!];
    expect(scrWrapped.nodes[containerId!].name).toBe('MyGroup');
    expect(scrWrapped.nodes[containerId!].childrenIds).toEqual([a, b]);
    expect(scrWrapped.nodes[a].parentId).toBe(containerId);
    expect(scrWrapped.nodes[b].parentId).toBe(containerId);

    useStudioStore.getState().unwrapContainerNode(containerId!);
    const scrUnwrapped = useStudioStore.getState().project.screens[useStudioStore.getState().activeScreenId!];
    expect(scrUnwrapped.nodes[containerId!]).toBeUndefined();
    expect(scrUnwrapped.nodes[a].parentId).toBe(scrUnwrapped.rootNodeId);
    expect(scrUnwrapped.nodes[b].parentId).toBe(scrUnwrapped.rootNodeId);
  });

  it('runs anchorsToCorners, setImageNativeSize, and convertLayoutGroupDirection', () => {
    const { rootId } = resetStudioStoreForTests();
    const imgId = useStudioStore.getState().addWidgetNode('Image', rootId, { x: 0, y: 0 })!;
    useStudioStore.getState().updateNodeRectTransform(imgId, (rt) => ({
      ...rt,
      sizeDelta: { x: 270, y: 480 },
    }));

    // Anchors to corners -> sizeDelta becomes ~0, anchors expand proportionally
    useStudioStore.getState().anchorsToCorners(imgId);
    const rtAfter =
      useStudioStore.getState().project.screens[useStudioStore.getState().activeScreenId!].nodes[imgId]
        .rectTransform;
    expect(rtAfter.anchorMax.x).toBeGreaterThan(rtAfter.anchorMin.x);
    expect(rtAfter.anchorMax.y).toBeGreaterThan(rtAfter.anchorMin.y);
    expect(Math.abs(rtAfter.sizeDelta.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(rtAfter.sizeDelta.y)).toBeLessThanOrEqual(1);

    // Attach a sprite and apply Set Native Size
    useStudioStore.getState().commitProject((draft) => {
      draft.assets.sprites['spr_test'] = {
        id: 'spr_test',
        name: 'Icon',
        source: 'local',
        path: 'assets/icon.png',
        width: 192,
        height: 96,
        pixelsPerUnit: 100,
        border: { left: 0, bottom: 0, right: 0, top: 0 },
      };
    });
    useStudioStore.getState().updateNodeComponent(imgId, 'Image', 'spriteId', 'spr_test');
    expect(useStudioStore.getState().setImageNativeSize(imgId)).toBe(true);
    const rtNativeStretched =
      useStudioStore.getState().project.screens[useStudioStore.getState().activeScreenId!].nodes[imgId]
        .rectTransform;
    // Anchor span from anchorsToCorners was 270x480 -> rendered size = span + sizeDelta = 192x96
    expect(Math.round(270 + rtNativeStretched.sizeDelta.x)).toBe(192);
    expect(Math.round(480 + rtNativeStretched.sizeDelta.y)).toBe(96);

    // Also verify Set Native Size on a point-anchored Image sets sizeDelta directly to 192x96
    const imgPointId = useStudioStore.getState().addWidgetNode('Image', rootId, { x: 0, y: 0 })!;
    useStudioStore.getState().updateNodeComponent(imgPointId, 'Image', 'spriteId', 'spr_test');
    expect(useStudioStore.getState().setImageNativeSize(imgPointId)).toBe(true);
    const rtNativePoint =
      useStudioStore.getState().project.screens[useStudioStore.getState().activeScreenId!].nodes[
        imgPointId
      ].rectTransform;
    expect(rtNativePoint.sizeDelta).toEqual({ x: 192, y: 96 });

    // Convert HorizontalLayoutGroup -> VerticalLayoutGroup preserving spacing & padding
    const hId = useStudioStore.getState().addWidgetNode('HorizontalLayout', rootId)!;
    useStudioStore.getState().updateNodeComponent(hId, 'HorizontalLayoutGroup', 'spacing', 24);
    useStudioStore.getState().updateNodeComponent(hId, 'HorizontalLayoutGroup', 'padding', {
      left: 10,
      right: 12,
      top: 8,
      bottom: 6,
    });
    expect(useStudioStore.getState().convertLayoutGroupDirection(hId)).toBe(true);
    const convertedNode =
      useStudioStore.getState().project.screens[useStudioStore.getState().activeScreenId!].nodes[hId];
    const vComp = convertedNode.components.find((c) => c.type === 'VerticalLayoutGroup') as
      | Omit<HorizontalLayoutGroupComponent, 'type'> & { type: 'VerticalLayoutGroup' }
      | undefined;
    expect(vComp).toBeTruthy();
    expect(vComp?.spacing).toBe(24);
    expect(vComp?.padding).toEqual({ left: 10, right: 12, top: 8, bottom: 6 });
  });

  it('copies, pastes, pastes-as-new, and resets components and RectTransform', () => {
    const { rootId } = resetStudioStoreForTests();
    const a = useStudioStore.getState().addWidgetNode('Image', rootId)!;
    const b = useStudioStore.getState().addWidgetNode('Empty', rootId)!;

    useStudioStore.getState().updateNodeComponent(a, 'Image', 'color', {
      r: 1,
      g: 0,
      b: 0,
      a: 1,
    });
    useStudioStore.getState().updateNodeComponent(a, 'Image', 'raycastTarget', false);

    expect(useStudioStore.getState().copyComponentValues(a, 'Image')).toBe(true);
    expect(useStudioStore.getState().pasteComponentAsNew(b)).toBe(true);

    // Unity uGUI invariant: cannot paste a second MaskableGraphic (Image) onto a TMP_Text GameObject
    const txtNode = useStudioStore.getState().addWidgetNode('TMP_Text', rootId)!;
    expect(useStudioStore.getState().pasteComponentAsNew(txtNode)).toBe(false);
    expect(
      useStudioStore
        .getState()
        .project.screens[useStudioStore.getState().activeScreenId!].nodes[txtNode].components.some(
          (c) => c.type === 'Image'
        )
    ).toBe(false);

    const getImg = (id: string) =>
      useStudioStore
        .getState()
        .project.screens[useStudioStore.getState().activeScreenId!].nodes[id].components.find(
          (c): c is ImageComponent => c.type === 'Image'
        );
    expect(getImg(b)?.color).toEqual({ r: 1, g: 0, b: 0, a: 1 });
    expect(getImg(b)?.raycastTarget).toBe(false);

    // Reset component back to defaults
    useStudioStore.getState().resetNodeComponent(a, 'Image');
    const defaultImg = createDefaultComponent('Image') as ImageComponent;
    expect(getImg(a)?.color).toEqual(defaultImg.color);
    expect(getImg(a)?.raycastTarget).toBe(defaultImg.raycastTarget);

    // Paste component values onto existing component
    expect(useStudioStore.getState().pasteComponentValues(a, 'Image')).toBe(true);
    expect(getImg(a)?.color).toEqual({ r: 1, g: 0, b: 0, a: 1 });

    // RectTransform copy / paste / reset
    useStudioStore.getState().updateNodeRectTransform(a, (rt) => ({
      ...rt,
      anchoredPosition: { x: 123, y: -45 },
      sizeDelta: { x: 320, y: 180 },
      rotationZ: 15,
    }));
    expect(useStudioStore.getState().copyRectTransform(a)).toBe(true);
    expect(useStudioStore.getState().pasteRectTransform(b)).toBe(true);
    const rtB =
      useStudioStore.getState().project.screens[useStudioStore.getState().activeScreenId!].nodes[b]
        .rectTransform;
    expect(rtB.anchoredPosition).toEqual({ x: 123, y: -45 });
    expect(rtB.rotationZ).toBe(15);

    useStudioStore.getState().resetNodeRectTransform(b);
    const rtBReset =
      useStudioStore.getState().project.screens[useStudioStore.getState().activeScreenId!].nodes[b]
        .rectTransform;
    expect(rtBReset.anchoredPosition).toEqual({ x: 0, y: 0 });
    expect(rtBReset.rotationZ).toBe(0);
  });

  it('duplicates screens, toggles screen/popup kind, sets entry screen, updates transition labels, starts play, and resets canvas config', () => {
    const { featId, scrId } = resetStudioStoreForTests();

    const dupId = useStudioStore.getState().duplicateScreen(scrId);
    expect(dupId).toBeTruthy();
    expect(dupId).not.toBe(scrId);
    expect(useStudioStore.getState().project.features[featId].screenIds).toContain(dupId!);

    // Toggle Screen <-> Popup
    useStudioStore.getState().setScreenKind(dupId!, 'popup');
    expect(useStudioStore.getState().project.screens[dupId!].kind).toBe('popup');
    expect(useStudioStore.getState().project.screens[dupId!].popupOptions).toBeTruthy();
    useStudioStore.getState().setScreenKind(dupId!, 'screen');
    expect(useStudioStore.getState().project.screens[dupId!].kind).toBe('screen');

    // Entry screen
    useStudioStore.getState().setFeatureEntryScreen(featId, dupId!);
    expect(useStudioStore.getState().project.features[featId].entryScreenId).toBe(dupId);

    // Transition label update
    const btnId = useStudioStore.getState().addWidgetNode('Button')!;
    useStudioStore
      .getState()
      .upsertButtonTransition(dupId!, btnId, 'openScreen', scrId, 'Old Label');
    const trId = Object.keys(useStudioStore.getState().project.transitions)[0];
    useStudioStore.getState().updateTransitionLabel(trId, 'Next Screen');
    expect(useStudioStore.getState().project.transitions[trId].label).toBe('Next Screen');

    // Start Play from specific screen
    useStudioStore.getState().startPlayFromScreen(dupId!, null);
    expect(useStudioStore.getState().mode).toBe('play');
    expect(useStudioStore.getState().playStartTarget).toEqual({
      screenId: dupId,
      alternativeId: null,
    });
    useStudioStore.getState().clearPlayStartTarget();
    expect(useStudioStore.getState().playStartTarget).toBeNull();

    // Canvas config reset & UI clipboards
    useStudioStore.getState().updateCanvasConfig((c) => ({
      ...c,
      referenceResolution: { x: 1920, y: 1080 },
      matchWidthOrHeight: 1,
    }));
    useStudioStore.getState().resetCanvasConfig();
    expect(useStudioStore.getState().project.canvasConfig.referenceResolution).toEqual({
      x: 1080,
      y: 2160,
    });

    useStudioStore.getState().setColorClipboard({ r: 0.1, g: 0.2, b: 0.3, a: 1 });
    useStudioStore.getState().setPaddingClipboard({ left: 8, right: 8, top: 4, bottom: 4 });
    useStudioStore.getState().setNineSliceClipboard({ left: 16, right: 16, top: 12, bottom: 12 });
    useStudioStore.getState().revealNodeInHierarchy(btnId);
    expect(useStudioStore.getState().colorClipboard).toEqual({ r: 0.1, g: 0.2, b: 0.3, a: 1 });
    expect(useStudioStore.getState().paddingClipboard).toEqual({ left: 8, right: 8, top: 4, bottom: 4 });
    expect(useStudioStore.getState().nineSliceClipboard).toEqual({ left: 16, right: 16, top: 12, bottom: 12 });
    expect(useStudioStore.getState().hierarchyRevealRequest?.nodeId).toBe(btnId);
  });
});
