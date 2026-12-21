import { beforeEach, describe, expect, it } from 'vitest';
import { createBlankProject, validateProject } from '@unity-ui-studio/schema';
import { useStudioStore } from '../src/store/useStudioStore';
import {
  buildScreenPickerGroups,
  getOrderedScreenAlternatives,
} from '../src/utils/assetPicker';

function resetStoreWithBlankProject(name = 'Variant & MultiSelect Test') {
  const project = createBlankProject(name);
  const featId = project.featureOrder[0];
  const scrId = project.features[featId].screenIds[0];
  const rootId = project.screens[scrId].rootNodeId;
  useStudioStore.setState({
    project,
    past: [],
    future: [],
    mode: 'design',
    leftTab: 'features',
    activeFeatureId: featId,
    activeScreenId: scrId,
    selectedScreenIds: [scrId],
    screenSelectionAnchorId: scrId,
    screenSelectionFocused: false,
    activeAlternativeId: null,
    editingPrefabId: null,
    selectedNodeIds: [rootId],
  });
  return { featId, scrId };
}

describe('Button transitions to/from Alternative UI States & Visual Options', () => {
  beforeEach(() => {
    resetStoreWithBlankProject();
  });

  it('wires button transitions to screen states, popup visual options, and per-alternative source overrides', () => {
    const { featId, scrId: lobbyId } = resetStoreWithBlankProject();
    const store = useStudioStore.getState();

    // Add Shop screen with State ("Empty") and Visual Option ("Dark")
    store.addScreenOrPopup(featId, 'Shop', 'screen');
    const shopId = useStudioStore.getState().activeScreenId!;
    const shopEmptyId = useStudioStore
      .getState()
      .addScreenAlternative(shopId, 'Empty', 'state', 'default')!;
    const shopDarkId = useStudioStore
      .getState()
      .addScreenAlternative(shopId, 'Dark', 'visual', 'default')!;

    // Add ConfirmPopup with State ("Success")
    useStudioStore.getState().addScreenOrPopup(featId, 'ConfirmPopup', 'popup');
    const popupId = useStudioStore.getState().activeScreenId!;
    const popupSuccessId = useStudioStore
      .getState()
      .addScreenAlternative(popupId, 'Success', 'state', 'default')!;

    // Add a button on Lobby Default -> opens Shop in "Empty" state
    useStudioStore.getState().selectScreen(lobbyId, null);
    const lobbyBtnId = useStudioStore.getState().addWidgetNode('Button')!;
    useStudioStore
      .getState()
      .upsertButtonTransition(lobbyId, lobbyBtnId, 'openScreen', shopId, undefined, {
        sourceAlternativeId: null,
        targetAlternativeId: shopEmptyId,
      });

    // Add a button on Shop Default -> opens ConfirmPopup in "Success" state
    useStudioStore.getState().selectScreen(shopId, null);
    const shopBtnId = useStudioStore.getState().addWidgetNode('Button')!;
    useStudioStore
      .getState()
      .upsertButtonTransition(shopId, shopBtnId, 'openPopup', popupId, undefined, {
        sourceAlternativeId: null,
        targetAlternativeId: popupSuccessId,
      });

    // Add a button inside Shop > Empty -> transitions back to Shop > Dark (visual option)
    useStudioStore.getState().selectScreen(shopId, shopEmptyId);
    const retryBtnId = useStudioStore.getState().addWidgetNode('Button')!;
    useStudioStore
      .getState()
      .upsertButtonTransition(shopId, retryBtnId, 'openScreen', shopId, undefined, {
        sourceAlternativeId: shopEmptyId,
        targetAlternativeId: shopDarkId,
      });

    const project = useStudioStore.getState().project;
    expect(validateProject(project).success).toBe(true);

    const transitions = Object.values(project.transitions);
    expect(transitions).toHaveLength(3);

    const lobbyTr = transitions.find((t) => t.sourceButtonNodeId === lobbyBtnId);
    expect(lobbyTr?.targetScreenId).toBe(shopId);
    expect(lobbyTr?.targetAlternativeId).toBe(shopEmptyId);
    expect(lobbyTr?.sourceAlternativeId).toBeUndefined();

    const retryTr = transitions.find((t) => t.sourceButtonNodeId === retryBtnId);
    expect(retryTr?.sourceAlternativeId).toBe(shopEmptyId);
    expect(retryTr?.targetScreenId).toBe(shopId);
    expect(retryTr?.targetAlternativeId).toBe(shopDarkId);
  });

  it('swaps transition source/target alternatives on promoteAlternativeToDefault and cleans up on deleteScreenAlternative', () => {
    const { featId, scrId: lobbyId } = resetStoreWithBlankProject();
    useStudioStore.getState().addScreenOrPopup(featId, 'Shop', 'screen');
    const shopId = useStudioStore.getState().activeScreenId!;
    const emptyAltId = useStudioStore
      .getState()
      .addScreenAlternative(shopId, 'Empty', 'state', 'default')!;

    // Lobby -> Shop (Empty)
    useStudioStore.getState().selectScreen(lobbyId, null);
    const lobbyBtn = useStudioStore.getState().addWidgetNode('Button')!;
    useStudioStore
      .getState()
      .upsertButtonTransition(lobbyId, lobbyBtn, 'openScreen', shopId, undefined, {
        targetAlternativeId: emptyAltId,
      });

    // Shop (Default) -> Shop (Empty)
    useStudioStore.getState().selectScreen(shopId, null);
    const toEmptyBtn = useStudioStore.getState().addWidgetNode('Button')!;
    useStudioStore
      .getState()
      .upsertButtonTransition(shopId, toEmptyBtn, 'openScreen', shopId, undefined, {
        sourceAlternativeId: null,
        targetAlternativeId: emptyAltId,
      });

    // Shop (Empty) -> Shop (Default)
    useStudioStore.getState().selectScreen(shopId, emptyAltId);
    const toDefaultBtn = useStudioStore.getState().addWidgetNode('Button')!;
    useStudioStore
      .getState()
      .upsertButtonTransition(shopId, toDefaultBtn, 'openScreen', shopId, undefined, {
        sourceAlternativeId: emptyAltId,
        targetAlternativeId: null,
      });

    // Promote Empty -> Default: Empty becomes Default (null), previous Default moves to emptyAltId
    useStudioStore.getState().promoteAlternativeToDefault(shopId, emptyAltId);

    const afterPromote = Object.values(useStudioStore.getState().project.transitions);
    const lobbyTr = afterPromote.find((t) => t.sourceButtonNodeId === lobbyBtn)!;
    expect(lobbyTr.targetAlternativeId).toBeUndefined();

    const movedToEmptyTr = afterPromote.find(
      (t) => t.sourceButtonNodeId === toEmptyBtn
    )!;
    expect(movedToEmptyTr.sourceAlternativeId).toBe(emptyAltId);
    expect(movedToEmptyTr.targetAlternativeId).toBeUndefined();

    const movedToDefaultTr = afterPromote.find(
      (t) => t.sourceButtonNodeId === toDefaultBtn
    )!;
    expect(movedToDefaultTr.sourceAlternativeId).toBeUndefined();
    expect(movedToDefaultTr.targetAlternativeId).toBe(emptyAltId);

    // Delete emptyAltId (which now holds Previous Default):
    // - movedToEmptyTr (sourced from emptyAltId) should be deleted
    // - movedToDefaultTr (self-transition from Default -> emptyAltId) would collapse to Default->Default no-op, so deleted
    // - lobbyTr (targeting Default) remains intact
    useStudioStore.getState().deleteScreenAlternative(shopId, emptyAltId);
    const afterDelete = Object.values(useStudioStore.getState().project.transitions);
    expect(afterDelete.map((t) => t.sourceButtonNodeId)).toEqual([lobbyBtn]);
  });

  it('matches alternative names and kinds in buildScreenPickerGroups when matchAlternatives is enabled', () => {
    const { featId } = resetStoreWithBlankProject();
    useStudioStore.getState().addScreenOrPopup(featId, 'Inventory', 'screen');
    const invId = useStudioStore.getState().activeScreenId!;
    useStudioStore
      .getState()
      .addScreenAlternative(invId, 'NoItemsError', 'state', 'default');

    const { project } = useStudioStore.getState();
    const withoutAltSearch = buildScreenPickerGroups({
      screens: project.screens,
      features: project.features,
      featureOrder: project.featureOrder,
      query: 'NoItemsError',
      matchAlternatives: false,
    });
    expect(withoutAltSearch).toHaveLength(0);

    const withAltSearch = buildScreenPickerGroups({
      screens: project.screens,
      features: project.features,
      featureOrder: project.featureOrder,
      query: 'NoItemsError',
      matchAlternatives: true,
    });
    expect(withAltSearch).toHaveLength(1);
    expect(withAltSearch[0].screens.map((s) => s.id)).toEqual([invId]);
    expect(getOrderedScreenAlternatives(project.screens[invId])).toHaveLength(1);
  });
});

describe('Multi-selection and atomic batch deletion of screens & popups', () => {
  beforeEach(() => {
    resetStoreWithBlankProject('MultiDelete Test');
  });

  it('supports Ctrl/Cmd toggle, Shift range selection, and Escape clear', () => {
    const { featId, scrId: s1 } = resetStoreWithBlankProject();
    const store = useStudioStore.getState();
    store.addScreenOrPopup(featId, 'Screen 2', 'screen');
    const s2 = useStudioStore.getState().activeScreenId!;
    useStudioStore.getState().addScreenOrPopup(featId, 'Popup 3', 'popup');
    const p3 = useStudioStore.getState().activeScreenId!;
    useStudioStore.getState().addScreenOrPopup(featId, 'Screen 4', 'screen');
    const s4 = useStudioStore.getState().activeScreenId!;

    const ordered = [s1, s2, p3, s4];

    // Single select s1
    useStudioStore.getState().selectScreen(s1, null);
    expect(useStudioStore.getState().selectedScreenIds).toEqual([s1]);

    // Shift+Click s3 -> selects [s1, s2, p3]
    useStudioStore.getState().selectScreenRange(ordered, p3);
    expect(useStudioStore.getState().selectedScreenIds).toEqual([s1, s2, p3]);
    expect(useStudioStore.getState().screenSelectionFocused).toBe(true);

    // Ctrl+Click s2 -> removes s2 -> [s1, p3]
    useStudioStore.getState().toggleScreenSelection(s2);
    expect(useStudioStore.getState().selectedScreenIds).toEqual([s1, p3]);

    // Ctrl+Click s4 -> adds s4 -> [s1, p3, s4]
    useStudioStore.getState().toggleScreenSelection(s4);
    expect(useStudioStore.getState().selectedScreenIds).toEqual([s1, p3, s4]);

    // Clear multi-selection -> collapses to [activeScreenId]
    useStudioStore.getState().clearMultiScreenSelection();
    expect(useStudioStore.getState().selectedScreenIds).toEqual([s4]);

    // Unchecking the active screen and then checking s2 does NOT resurrect s4
    useStudioStore.getState().toggleScreenSelection(s4);
    expect(useStudioStore.getState().selectedScreenIds).toEqual([]);
    useStudioStore.getState().toggleScreenSelection(s2);
    expect(useStudioStore.getState().selectedScreenIds).toEqual([s2]);
  });

  it('deleting a cloned button node inside an alternative does not delete the Default transition for that nodeId', () => {
    const { featId, scrId: lobbyId } = resetStoreWithBlankProject();
    useStudioStore.getState().addScreenOrPopup(featId, 'Shop', 'screen');
    const shopId = useStudioStore.getState().activeScreenId!;

    // Add a button on Lobby Default and wire a transition
    useStudioStore.getState().selectScreen(lobbyId, null);
    const sharedBtnId = useStudioStore.getState().addWidgetNode('Button')!;
    useStudioStore
      .getState()
      .upsertButtonTransition(lobbyId, sharedBtnId, 'openScreen', shopId);

    // Clone Lobby Default into a standalone alternative (which inherits the same sharedBtnId)
    const altId = useStudioStore
      .getState()
      .addScreenAlternative(lobbyId, 'Empty', 'standalone', 'default')!;
    // Give the alternative its own transition on sharedBtnId
    useStudioStore
      .getState()
      .upsertButtonTransition(lobbyId, sharedBtnId, 'openScreen', lobbyId, undefined, {
        sourceAlternativeId: altId,
        targetAlternativeId: null,
      });
    expect(Object.values(useStudioStore.getState().project.transitions)).toHaveLength(2);

    // Delete sharedBtnId ONLY inside the Empty alternative
    useStudioStore.getState().selectScreen(lobbyId, altId);
    useStudioStore.getState().deleteNodes([sharedBtnId]);

    // Only the alternative's transition should be deleted; Default's transition must remain intact
    const remaining = Object.values(useStudioStore.getState().project.transitions);
    expect(remaining).toHaveLength(1);
    expect(remaining[0].sourceAlternativeId).toBeUndefined();
    expect(remaining[0].targetScreenId).toBe(shopId);
  });

  it('deletes multiple screens and popups atomically in one undo step and cleans dangling refs', () => {
    const { featId, scrId: s1 } = resetStoreWithBlankProject();
    useStudioStore.getState().addScreenOrPopup(featId, 'Screen 2', 'screen');
    const s2 = useStudioStore.getState().activeScreenId!;
    useStudioStore.getState().addScreenOrPopup(featId, 'Popup A', 'popup');
    const popA = useStudioStore.getState().activeScreenId!;
    useStudioStore.getState().addScreenOrPopup(featId, 'Popup B', 'popup');
    const popB = useStudioStore.getState().activeScreenId!;

    // Point Popup B's previewBackdropScreenId at s2 (which will be deleted)
    useStudioStore
      .getState()
      .updatePopupOptions(popB, { previewBackdropScreenId: s2 });

    // Wire transition from s1 -> popA
    useStudioStore.getState().selectScreen(s1, null);
    const btnId = useStudioStore.getState().addWidgetNode('Button')!;
    useStudioStore
      .getState()
      .upsertButtonTransition(s1, btnId, 'openPopup', popA);

    const historyLenBefore = useStudioStore.getState().past.length;

    // Delete s1, s2, and popA in one batch
    useStudioStore.getState().deleteScreens([s1, s2, popA]);

    const afterDelete = useStudioStore.getState();
    expect(afterDelete.past.length).toBe(historyLenBefore + 1);
    expect(Object.keys(afterDelete.project.screens)).toEqual([popB]);
    expect(afterDelete.project.features[featId].screenIds).toEqual([popB]);
    expect(afterDelete.project.features[featId].entryScreenId).toBe(popB);
    expect(Object.keys(afterDelete.project.transitions)).toHaveLength(0);
    expect(
      afterDelete.project.screens[popB].popupOptions?.previewBackdropScreenId
    ).toBeNull();
    expect(afterDelete.activeScreenId).toBe(popB);
    expect(afterDelete.selectedScreenIds).toEqual([popB]);

    // Single Undo restores all 3 deleted screens/popups, transitions, and backdrop refs
    useStudioStore.getState().undo();
    const afterUndo = useStudioStore.getState();
    expect(Object.keys(afterUndo.project.screens).sort()).toEqual(
      [s1, s2, popA, popB].sort()
    );
    expect(Object.keys(afterUndo.project.transitions)).toHaveLength(1);
    expect(
      afterUndo.project.screens[popB].popupOptions?.previewBackdropScreenId
    ).toBe(s2);
  });
});
