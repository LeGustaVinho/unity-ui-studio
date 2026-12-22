import { beforeEach, describe, expect, it } from 'vitest';
import { createBlankProject } from '@unity-ui-studio/schema';
import { expandNodeTreeWithPrefabs } from '@unity-ui-studio/layout-engine';
import { useStudioStore } from '../src/store/useStudioStore';
import { registerBeforeHistoryAction } from '../src/utils/historyInputBridge';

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

  it('preserves Prefab Instance child selection (single & multi-select) across Undo and Redo', () => {
    const store = useStudioStore.getState();
    // Create a Button (has a child TMP_Text label) and convert it into a reusable Template/Prefab
    const btnId = store.addWidgetNode('Button', undefined, { x: 0, y: 0 })!;
    expect(btnId).toBeTruthy();
    useStudioStore.getState().groupNodeAsPrefab(btnId, 'ActionButton');

    const afterGroup = useStudioStore.getState();
    const screen = afterGroup.project.screens[afterGroup.activeScreenId!];
    const expanded = expandNodeTreeWithPrefabs(
      screen.rootNodeId,
      screen.nodes,
      afterGroup.project.prefabs
    );
    const expandedChildId = Object.keys(expanded.nodes).find(
      (id) => id.includes('::') && expanded.instanceOwnership[id] && !expanded.instanceOwnership[id].isInstanceRoot
    )!;
    expect(expandedChildId).toBeTruthy();

    // Also add a regular sibling node for multi-selection testing
    const regularNodeId = useStudioStore.getState().addWidgetNode('Image', undefined, { x: 80, y: 40 })!;
    expect(regularNodeId).toBeTruthy();

    // 1. Single-select the Prefab Instance child, edit its text/name, and Undo/Redo
    useStudioStore.getState().selectNodes([expandedChildId]);
    expect(useStudioStore.getState().selectedNodeIds).toEqual([expandedChildId]);

    useStudioStore.getState().updateNodeMeta(expandedChildId, { name: 'EditedLabel' });
    useStudioStore.getState().undo();
    expect(useStudioStore.getState().selectedNodeIds).toEqual([expandedChildId]);
    expect(useStudioStore.getState().nodeSelectionAnchorId).toBe(expandedChildId);

    useStudioStore.getState().redo();
    expect(useStudioStore.getState().selectedNodeIds).toEqual([expandedChildId]);
    expect(useStudioStore.getState().nodeSelectionAnchorId).toBe(expandedChildId);

    // 2. Multi-select Prefab Instance child + regular node, nudge both, and Undo/Redo
    useStudioStore.getState().selectNodes([expandedChildId, regularNodeId], {
      anchorId: regularNodeId,
    });
    useStudioStore.getState().nudgeSelectedNodes(15, -10);
    useStudioStore.getState().undo();
    expect(useStudioStore.getState().selectedNodeIds).toEqual([
      expandedChildId,
      regularNodeId,
    ]);
    expect(useStudioStore.getState().nodeSelectionAnchorId).toBe(regularNodeId);

    useStudioStore.getState().redo();
    expect(useStudioStore.getState().selectedNodeIds).toEqual([
      expandedChildId,
      regularNodeId,
    ]);
    expect(useStudioStore.getState().nodeSelectionAnchorId).toBe(regularNodeId);
  });

  it('clears stale editingPrefabId when undoing past prefab creation and reconciles selection cleanly', () => {
    const btnId = useStudioStore.getState().addWidgetNode('Button', undefined, { x: 0, y: 0 })!;
    useStudioStore.getState().groupNodeAsPrefab(btnId, 'TempCard');
    const prefabId = Object.keys(useStudioStore.getState().project.prefabs)[0];
    expect(prefabId).toBeTruthy();

    useStudioStore.getState().openPrefabForEditing(prefabId);
    expect(useStudioStore.getState().editingPrefabId).toBe(prefabId);

    // Undo the groupNodeAsPrefab action -> prefab no longer exists in prev snapshot
    useStudioStore.getState().undo();
    const afterUndo = useStudioStore.getState();
    expect(afterUndo.editingPrefabId).toBeNull();
    const screen = afterUndo.project.screens[afterUndo.activeScreenId!];
    expect(afterUndo.selectedNodeIds.length).toBeGreaterThan(0);
    expect(screen.nodes[afterUndo.selectedNodeIds[0]]).toBeTruthy();
  });

  it('flushes registered Inspector draft input listeners before Undo/Redo (macOS Electron Cmd+Z bridge)', () => {
    const nodeId = useStudioStore.getState().addWidgetNode('Image', undefined, { x: 10, y: 20 })!;
    expect(useStudioStore.getState().selectedNodeIds).toEqual([nodeId]);

    const events: string[] = [];
    let draftFocused = true;
    let typingBatchOpen = true;
    useStudioStore.getState().beginHistoryBatch();
    useStudioStore.getState().updateNodeRectTransform(nodeId, (rt) => ({
      ...rt,
      anchoredPosition: { x: 250, y: 20 },
    }));

    const unregister = registerBeforeHistoryAction((kind) => {
      events.push(`before:${kind}`);
      draftFocused = false;
      typingBatchOpen = false;
    });

    try {
      // Simulate Electron macOS Edit->Undo invoking undo() without DOM keydown reaching ScrubNumberInput
      useStudioStore.getState().undo();
      expect(events).toEqual(['before:undo']);
      expect(draftFocused).toBe(false);
      expect(typingBatchOpen).toBe(false);

      const sAfterUndo = useStudioStore.getState();
      expect(sAfterUndo.selectedNodeIds).toEqual([nodeId]);
      expect(
        sAfterUndo.project.screens[sAfterUndo.activeScreenId!].nodes[nodeId]
          .rectTransform.anchoredPosition.x
      ).toBe(10);

      useStudioStore.getState().redo();
      expect(events).toEqual(['before:undo', 'before:redo']);
      const sAfterRedo = useStudioStore.getState();
      expect(sAfterRedo.selectedNodeIds).toEqual([nodeId]);
      expect(
        sAfterRedo.project.screens[sAfterRedo.activeScreenId!].nodes[nodeId]
          .rectTransform.anchoredPosition.x
      ).toBe(250);
    } finally {
      unregister();
    }
  });
});
