import { beforeEach, describe, expect, it } from 'vitest';
import { createBlankProject } from '@unity-ui-studio/schema';
import { useStudioStore } from '../src/store/useStudioStore';

describe('Canvas Undo/Redo history (move, resize, rotate)', () => {
  beforeEach(() => {
    const project = createBlankProject('Undo Test');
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

  it('undoes and redoes a multi-frame canvas drag move in a single Ctrl+Z step', () => {
    const store = useStudioStore.getState();
    const nodeId = store.addWidgetNode('Image', undefined, { x: 10, y: 20 });
    expect(nodeId).toBeTruthy();

    const getPos = () => {
      const s = useStudioStore.getState();
      return s.project.screens[s.activeScreenId!].nodes[nodeId!].rectTransform
        .anchoredPosition;
    };
    expect(getPos()).toEqual({ x: 10, y: 20 });

    // Simulate ViewportStage drag: capture snapshot before first move, then multiple skipHistory updates
    const beforeDrag = useStudioStore.getState().project;
    useStudioStore.getState().pushHistorySnapshot(beforeDrag);
    useStudioStore.getState().updateNodeRectTransform(
      nodeId!,
      (rt) => ({ ...rt, anchoredPosition: { x: 60, y: 80 } }),
      { skipHistory: true }
    );
    useStudioStore.getState().updateNodeRectTransform(
      nodeId!,
      (rt) => ({ ...rt, anchoredPosition: { x: 150, y: -40 } }),
      { skipHistory: true }
    );
    expect(getPos()).toEqual({ x: 150, y: -40 });

    // 1st Undo -> restores exact pre-drag position (10, 20)
    useStudioStore.getState().undo();
    expect(getPos()).toEqual({ x: 10, y: 20 });

    // Redo -> restores dragged position (150, -40)
    useStudioStore.getState().redo();
    expect(getPos()).toEqual({ x: 150, y: -40 });

    // 2 Undos -> removes the node completely
    useStudioStore.getState().undo();
    useStudioStore.getState().undo();
    const afterSecondUndo = useStudioStore.getState();
    expect(
      afterSecondUndo.project.screens[afterSecondUndo.activeScreenId!].nodes[
        nodeId!
      ]
    ).toBeUndefined();
  });

  it('undoes and redoes canvas resize and rotate in a single step each', () => {
    const store = useStudioStore.getState();
    const nodeId = store.addWidgetNode('Image', undefined, { x: 0, y: 0 });
    const getRt = () => {
      const s = useStudioStore.getState();
      return s.project.screens[s.activeScreenId!].nodes[nodeId!].rectTransform;
    };
    const origW = getRt().sizeDelta.x;

    // Resize drag
    const beforeResize = useStudioStore.getState().project;
    useStudioStore.getState().pushHistorySnapshot(beforeResize);
    useStudioStore.getState().resizeNodeFromHandle(nodeId!, 'e', 50, 0, true);
    useStudioStore.getState().resizeNodeFromHandle(nodeId!, 'e', 30, 0, true);
    expect(getRt().sizeDelta.x).toBeGreaterThan(origW);

    useStudioStore.getState().undo();
    expect(getRt().sizeDelta.x).toBe(origW);

    // Rotate drag
    const beforeRotate = useStudioStore.getState().project;
    useStudioStore.getState().pushHistorySnapshot(beforeRotate);
    useStudioStore.getState().updateNodeRectTransform(
      nodeId!,
      (rt) => ({ ...rt, rotationZ: 30 }),
      { skipHistory: true }
    );
    useStudioStore.getState().updateNodeRectTransform(
      nodeId!,
      (rt) => ({ ...rt, rotationZ: 45 }),
      { skipHistory: true }
    );
    expect(getRt().rotationZ).toBe(45);

    useStudioStore.getState().undo();
    expect(getRt().rotationZ).toBe(0);
  });

  it('batches multi-frame inspector scrub edits into a single undo step and supports cancel rollback', () => {
    const store = useStudioStore.getState();
    const nodeId = store.addWidgetNode('TMP_Text', undefined, { x: 20, y: 30 });
    expect(nodeId).toBeTruthy();

    const getPosX = () => {
      const s = useStudioStore.getState();
      return s.project.screens[s.activeScreenId!].nodes[nodeId!].rectTransform
        .anchoredPosition.x;
    };
    const getFontSize = () => {
      const s = useStudioStore.getState();
      const comp = s.project.screens[s.activeScreenId!].nodes[
        nodeId!
      ].components.find((c) => c.type === 'TMP_Text');
      return comp && comp.type === 'TMP_Text' ? comp.fontSize : 0;
    };

    const initialFontSize = getFontSize();
    const pastLenBefore = useStudioStore.getState().past.length;

    // 1. Scrubbing Pos X across 3 frames -> 1 single undo entry
    useStudioStore.getState().beginHistoryBatch();
    useStudioStore.getState().updateNodeRectTransform(nodeId!, (rt) => ({
      ...rt,
      anchoredPosition: { ...rt.anchoredPosition, x: 40 },
    }));
    useStudioStore.getState().updateNodeRectTransform(nodeId!, (rt) => ({
      ...rt,
      anchoredPosition: { ...rt.anchoredPosition, x: 75 },
    }));
    useStudioStore.getState().updateNodeRectTransform(nodeId!, (rt) => ({
      ...rt,
      anchoredPosition: { ...rt.anchoredPosition, x: 120 },
    }));
    useStudioStore.getState().endHistoryBatch();

    expect(getPosX()).toBe(120);
    expect(useStudioStore.getState().past.length).toBe(pastLenBefore + 1);

    useStudioStore.getState().undo();
    expect(getPosX()).toBe(20);
    useStudioStore.getState().redo();
    expect(getPosX()).toBe(120);

    // 2. Scrubbing TMP_Text fontSize via updateNodeComponent -> 1 single undo entry
    const pastLenBeforeFont = useStudioStore.getState().past.length;
    useStudioStore.getState().beginHistoryBatch();
    useStudioStore.getState().updateNodeComponent(nodeId!, 'TMP_Text', 'fontSize', 30);
    useStudioStore.getState().updateNodeComponent(nodeId!, 'TMP_Text', 'fontSize', 42);
    useStudioStore.getState().updateNodeComponent(nodeId!, 'TMP_Text', 'fontSize', 56);
    useStudioStore.getState().endHistoryBatch();

    expect(getFontSize()).toBe(56);
    expect(useStudioStore.getState().past.length).toBe(pastLenBeforeFont + 1);
    useStudioStore.getState().undo();
    expect(getFontSize()).toBe(initialFontSize);

    // 3. Cancel batch (Escape mid-drag) restores pre-drag state with zero history entry
    const pastLenBeforeCancel = useStudioStore.getState().past.length;
    useStudioStore.getState().beginHistoryBatch();
    useStudioStore.getState().updateCanvasConfig({ sortingOrder: 9 });
    useStudioStore.getState().updateCanvasConfig({ sortingOrder: 15 });
    expect(useStudioStore.getState().project.canvasConfig.sortingOrder).toBe(15);
    useStudioStore.getState().cancelHistoryBatch();

    expect(useStudioStore.getState().project.canvasConfig.sortingOrder).toBe(0);
    expect(useStudioStore.getState().past.length).toBe(pastLenBeforeCancel);

    // 4. No-op batch pushes nothing
    useStudioStore.getState().beginHistoryBatch();
    useStudioStore.getState().endHistoryBatch();
    expect(useStudioStore.getState().past.length).toBe(pastLenBeforeCancel);

    // 5. Undo invoked while a batch is active reverts directly to pre-batch snapshot and enables Redo
    useStudioStore.getState().beginHistoryBatch();
    useStudioStore.getState().updateCanvasConfig({ sortingOrder: 7 });
    useStudioStore.getState().updateCanvasConfig({ sortingOrder: 12 });
    expect(useStudioStore.getState().project.canvasConfig.sortingOrder).toBe(12);
    useStudioStore.getState().undo();
    expect(useStudioStore.getState().project.canvasConfig.sortingOrder).toBe(0);
    useStudioStore.getState().redo();
    expect(useStudioStore.getState().project.canvasConfig.sortingOrder).toBe(12);
  });
});
