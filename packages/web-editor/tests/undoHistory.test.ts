import { beforeEach, describe, expect, it } from 'vitest';
import { createStarterProject } from '@unity-ui-studio/schema';
import { useStudioStore } from '../src/store/useStudioStore';

describe('Canvas Undo/Redo history (move, resize, rotate)', () => {
  beforeEach(() => {
    const project = createStarterProject('Undo Test');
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
});
