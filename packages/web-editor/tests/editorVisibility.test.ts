import { beforeEach, describe, expect, it } from 'vitest';
import { createStarterProject } from '@unity-ui-studio/schema';
import {
  getEditorVisibilityViewKey,
  useStudioStore,
} from '../src/store/useStudioStore';

describe('Editor-only Hierarchy visibility (independent of Unity SetActive)', () => {
  beforeEach(() => {
    const project = createStarterProject('Visibility Test');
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
      editorHiddenNodesByView: {},
    });
  });

  it('hides and unhides a GameObject visually without mutating node.active, undo history, or project JSON', () => {
    const nodeId = useStudioStore.getState().addWidgetNode('Image');
    expect(nodeId).toBeTruthy();

    const beforeProjectJson = JSON.stringify(useStudioStore.getState().project);
    const pastLenBefore = useStudioStore.getState().past.length;
    const viewKey = getEditorVisibilityViewKey(useStudioStore.getState());
    expect(viewKey).toBeTruthy();

    // Verify initial Unity SetActive state is true
    const scrId = useStudioStore.getState().activeScreenId!;
    expect(useStudioStore.getState().project.screens[scrId].nodes[nodeId!].active).toBe(
      true
    );

    // Toggle editor-only hide ON
    useStudioStore.getState().toggleEditorNodeHidden(nodeId!);

    const stateAfterHide = useStudioStore.getState();
    expect(stateAfterHide.editorHiddenNodesByView[viewKey!]).toEqual({
      [nodeId!]: true,
    });
    // Unity SetActive (`node.active`) MUST remain untouched
    expect(stateAfterHide.project.screens[scrId].nodes[nodeId!].active).toBe(true);
    // Undo history MUST NOT grow
    expect(stateAfterHide.past.length).toBe(pastLenBefore);
    // Serialized project JSON MUST be bit-for-bit identical (no leak into project/export)
    expect(JSON.stringify(stateAfterHide.project)).toBe(beforeProjectJson);

    // Explicitly unhide all
    useStudioStore.getState().unhideAllEditorNodes();
    expect(stateAfterHide.editorHiddenNodesByView[viewKey!]).toBeDefined();
    expect(
      Object.keys(useStudioStore.getState().editorHiddenNodesByView[viewKey!] ?? {})
    ).toHaveLength(0);

    // setEditorNodeHidden true/false idempotency
    useStudioStore.getState().setEditorNodeHidden(nodeId!, true);
    useStudioStore.getState().setEditorNodeHidden(nodeId!, true);
    expect(useStudioStore.getState().editorHiddenNodesByView[viewKey!]).toEqual({
      [nodeId!]: true,
    });
    useStudioStore.getState().setEditorNodeHidden(nodeId!, false);
    expect(
      Object.keys(useStudioStore.getState().editorHiddenNodesByView[viewKey!] ?? {})
    ).toHaveLength(0);
  });
});
