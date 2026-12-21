import { beforeEach, describe, expect, it } from 'vitest';
import { createBlankProject } from '@unity-ui-studio/schema';
import {
  getScreenVariantView,
  useStudioStore,
} from '../src/store/useStudioStore';
import { getArrowNudgeDelta } from '../src/utils/nodeNudge';

describe('Keyboard Arrow Nudge & Deselection', () => {
  beforeEach(() => {
    const project = createBlankProject('Nudge Test');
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

  it('maps arrow keys to Unity Y-up deltas (1px normal, 10px with Shift)', () => {
    expect(getArrowNudgeDelta('ArrowUp', false)).toEqual({ dx: 0, dy: 1 });
    expect(getArrowNudgeDelta('ArrowDown', false)).toEqual({ dx: 0, dy: -1 });
    expect(getArrowNudgeDelta('ArrowLeft', false)).toEqual({ dx: -1, dy: 0 });
    expect(getArrowNudgeDelta('ArrowRight', false)).toEqual({ dx: 1, dy: 0 });

    expect(getArrowNudgeDelta('ArrowUp', true)).toEqual({ dx: 0, dy: 10 });
    expect(getArrowNudgeDelta('ArrowDown', true)).toEqual({ dx: 0, dy: -10 });
    expect(getArrowNudgeDelta('ArrowLeft', true)).toEqual({ dx: -10, dy: 0 });
    expect(getArrowNudgeDelta('ArrowRight', true)).toEqual({ dx: 10, dy: 0 });

    expect(getArrowNudgeDelta('Enter', false)).toBeNull();
  });

  it('nudges selected node in Y-up coordinates and coalesces consecutive nudges into a single undo step', () => {
    const store = useStudioStore.getState();
    const nodeId = store.addWidgetNode('Image', undefined, { x: 100, y: 50 });
    expect(nodeId).toBeTruthy();

    const getPos = () => {
      const s = useStudioStore.getState();
      return s.project.screens[s.activeScreenId!].nodes[nodeId!].rectTransform
        .anchoredPosition;
    };

    // First nudge pushes history; subsequent rapid nudges skipHistory (coalesced)
    expect(useStudioStore.getState().nudgeSelectedNodes(1, 0)).toBe(1);
    expect(
      useStudioStore.getState().nudgeSelectedNodes(10, 0, { skipHistory: true })
    ).toBe(1);
    expect(
      useStudioStore.getState().nudgeSelectedNodes(0, 5, { skipHistory: true })
    ).toBe(1);
    expect(getPos()).toEqual({ x: 111, y: 55 });

    // Single Undo restores original (100, 50)
    useStudioStore.getState().undo();
    expect(getPos()).toEqual({ x: 100, y: 50 });

    // Redo restores (111, 55)
    useStudioStore.getState().redo();
    expect(getPos()).toEqual({ x: 111, y: 55 });
  });

  it('deduplicates selected descendants so parent + child do not double-move', () => {
    const store = useStudioStore.getState();
    const rootId = store.project.screens[store.activeScreenId!].rootNodeId;
    const parentId = store.addWidgetNode('Empty', rootId, { x: 10, y: 20 })!;
    const childId = store.addWidgetNode('Image', parentId, { x: 5, y: 5 })!;
    const siblingId = store.addWidgetNode('Image', rootId, { x: 40, y: 60 })!;

    useStudioStore.getState().selectNodes([parentId, childId, siblingId]);
    const moved = useStudioStore.getState().nudgeSelectedNodes(10, -10);
    expect(moved).toBe(2); // parentId + siblingId (childId skipped because parentId is selected)

    const nodes =
      useStudioStore.getState().project.screens[
        useStudioStore.getState().activeScreenId!
      ].nodes;
    expect(nodes[parentId].rectTransform.anchoredPosition).toEqual({
      x: 20,
      y: 10,
    });
    expect(nodes[childId].rectTransform.anchoredPosition).toEqual({
      x: 5,
      y: 5,
    });
    expect(nodes[siblingId].rectTransform.anchoredPosition).toEqual({
      x: 50,
      y: 50,
    });
  });

  it('skips locked full-screen root, locked nodes, and layout-driven axes', () => {
    const store = useStudioStore.getState();
    const scrId = store.activeScreenId!;
    const rootId = store.project.screens[scrId].rootNodeId;

    // 1. Locked full-screen root cannot be nudged
    store.selectNodes([rootId]);
    expect(useStudioStore.getState().nudgeSelectedNodes(10, 10)).toBe(0);

    // 2. Explicitly locked node cannot be nudged
    const lockedId = store.addWidgetNode('Image', rootId, { x: 25, y: 30 })!;
    store.updateNodeMeta(lockedId, { locked: true });
    store.selectNodes([lockedId]);
    expect(useStudioStore.getState().nudgeSelectedNodes(10, 0)).toBe(0);

    // 3. Node inside VerticalLayoutGroup has posX & posY driven by layout -> skipped
    const vlgId = store.addWidgetNode('Empty', rootId, { x: 0, y: 0 })!;
    useStudioStore.getState().addComponentToNode(vlgId, 'VerticalLayoutGroup');
    const itemId = store.addWidgetNode('Image', vlgId, { x: 0, y: 0 })!;
    store.selectNodes([itemId]);
    expect(useStudioStore.getState().nudgeSelectedNodes(5, 5)).toBe(0);
  });

  it('records overrides cleanly when nudging inside a Linked Alternative', () => {
    const store = useStudioStore.getState();
    const scrId = store.activeScreenId!;
    const btnId = store.addWidgetNode('Button', undefined, { x: 0, y: 0 })!;

    const altId = useStudioStore
      .getState()
      .addScreenAlternative(scrId, 'Pressed', 'state', 'current');
    expect(altId).toBeTruthy();

    useStudioStore.getState().selectNodes([btnId]);
    expect(useStudioStore.getState().nudgeSelectedNodes(10, -5)).toBe(1);

    const screen = useStudioStore.getState().project.screens[scrId];
    // Default screen node remains untouched at (0, 0)
    expect(screen.nodes[btnId].rectTransform.anchoredPosition).toEqual({
      x: 0,
      y: 0,
    });
    // Linked alternative recorded the anchoredPosition override and resolves to (10, -5)
    const alt = screen.alternatives?.[altId!];
    expect(alt?.overrides?.some((o) => o.targetNodeId === btnId)).toBe(true);
    const altView = getScreenVariantView(screen, altId!)!;
    expect(altView.nodes[btnId].rectTransform.anchoredPosition).toEqual({
      x: 10,
      y: -5,
    });
  });

  it('supports empty selection via selectNodes([]) and preserves it across undo/redo', () => {
    const store = useStudioStore.getState();
    const nodeId = store.addWidgetNode('Image', undefined, { x: 10, y: 10 })!;
    expect(useStudioStore.getState().selectedNodeIds).toEqual([nodeId]);

    useStudioStore.getState().nudgeSelectedNodes(10, 0);
    // Deselect (Esc / click outside canvas)
    useStudioStore.getState().selectNodes([]);
    expect(useStudioStore.getState().selectedNodeIds).toEqual([]);

    // Adding a widget while deselected falls back to root safely
    const addedId = useStudioStore.getState().addWidgetNode('TMP_Text');
    expect(addedId).toBeTruthy();
    expect(useStudioStore.getState().selectedNodeIds).toEqual([addedId]);

    // Deselect again and Undo -> selection stays empty (does not snap to root)
    useStudioStore.getState().selectNodes([]);
    useStudioStore.getState().undo();
    expect(useStudioStore.getState().selectedNodeIds).toEqual([]);

    useStudioStore.getState().redo();
    expect(useStudioStore.getState().selectedNodeIds).toEqual([]);
  });
});
