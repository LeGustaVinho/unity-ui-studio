import { beforeEach, describe, expect, it } from 'vitest';
import {
  compactScreenPayload,
  createBlankProject,
  hydrateScreenPayload,
} from '@unity-ui-studio/schema';
import {
  getEditorVisibilityViewKey,
  useStudioStore,
} from '../src/store/useStudioStore';
import {
  EDITOR_HIDDEN_STORAGE_KEY,
  extractProjectHiddenViews,
  mergeProjectHiddenViews,
  pruneStaleHiddenNodesForProject,
  readStoredEditorHiddenNodes,
  writeStoredEditorHiddenNodes,
} from '../src/utils/editorVisibilityStorage';

describe('Editor-only Hierarchy visibility (independent of Unity SetActive)', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    const storageMock = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => store.clear(),
    };
    Object.defineProperty(globalThis, 'window', {
      value: { localStorage: storageMock },
      configurable: true,
      writable: true,
    });

    const project = createBlankProject('Visibility Test');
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
      bridgeOnline: false,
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

    // Persisted immediately to localStorage so reopening restores hidden nodes
    expect(readStoredEditorHiddenNodes()[viewKey!]).toEqual({
      [nodeId!]: true,
    });

    // Explicitly unhide all
    useStudioStore.getState().unhideAllEditorNodes();
    expect(stateAfterHide.editorHiddenNodesByView[viewKey!]).toBeDefined();
    expect(
      Object.keys(useStudioStore.getState().editorHiddenNodesByView[viewKey!] ?? {})
    ).toHaveLength(0);
    expect(readStoredEditorHiddenNodes()[viewKey!]).toBeUndefined();

    // setEditorNodeHidden true/false idempotency
    useStudioStore.getState().setEditorNodeHidden(nodeId!, true);
    useStudioStore.getState().setEditorNodeHidden(nodeId!, true);
    expect(useStudioStore.getState().editorHiddenNodesByView[viewKey!]).toEqual({
      [nodeId!]: true,
    });
    expect(window.localStorage.getItem(EDITOR_HIDDEN_STORAGE_KEY)).toContain(nodeId!);
    useStudioStore.getState().setEditorNodeHidden(nodeId!, false);
    expect(
      Object.keys(useStudioStore.getState().editorHiddenNodesByView[viewKey!] ?? {})
    ).toHaveLength(0);
    expect(window.localStorage.getItem(EDITOR_HIDDEN_STORAGE_KEY)).toBeNull();
  });

  it('prunes stale node IDs and merges project views cleanly on project reopen', () => {
    const project = useStudioStore.getState().project;
    const nodeId = useStudioStore.getState().addWidgetNode('Image')!;
    const viewKey = getEditorVisibilityViewKey(useStudioStore.getState());

    const stored = {
      [viewKey]: { [nodeId]: true as const, deleted_node: true as const },
      [`${project.id}::screen:deleted_screen:default`]: { ghost: true as const },
      'other_project::screen:s1:default': { keep_me: true as const },
    };
    writeStoredEditorHiddenNodes(stored);

    const pruned = pruneStaleHiddenNodesForProject(
      readStoredEditorHiddenNodes(),
      useStudioStore.getState().project
    );
    expect(pruned[viewKey]).toEqual({ [nodeId]: true });
    expect(pruned[`${project.id}::screen:deleted_screen:default`]).toBeUndefined();
    expect(pruned['other_project::screen:s1:default']).toEqual({ keep_me: true });

    const extracted = extractProjectHiddenViews(pruned, project.id);
    expect(Object.keys(extracted)).toEqual([viewKey]);

    const merged = mergeProjectHiddenViews(pruned, project.id, {});
    expect(merged[viewKey]).toBeUndefined();
    expect(merged['other_project::screen:s1:default']).toEqual({ keep_me: true });
  });

  it('round-trips Unity SetActive (node.active = false) cleanly via compactCodec', () => {
    const nodeId = useStudioStore.getState().addWidgetNode('Image')!;
    useStudioStore.getState().updateNodeMeta(nodeId, { active: false });
    const scrId = useStudioStore.getState().activeScreenId!;

    const { header, nodes } = compactScreenPayload(
      useStudioStore.getState().project.screens[scrId]
    );
    const hydrated = hydrateScreenPayload(header, nodes);
    expect(hydrated.nodes[nodeId].active).toBe(false);
  });
});
