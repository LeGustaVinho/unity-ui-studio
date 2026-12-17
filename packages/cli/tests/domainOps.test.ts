import { describe, expect, it } from 'vitest';
import { validateProject } from '@unity-ui-studio/schema';
import {
  addCommentOp,
  addCommentReplyOp,
  addComponentOp,
  addFeatureOp,
  addScreenAlternativeOp,
  addScreenOrPopupOp,
  addWidgetNodeOp,
  applyNodeAnchorPresetOp,
  applyTemplateOverridesToSourceOp,
  createBlankProject,
  deleteNodesOp,
  duplicateNodeOp,
  groupNodeAsTemplateOp,
  instantiateTemplateOp,
  promoteAlternativeToDefaultOp,
  reparentNodeOp,
  resolveEditableContainer,
  setCommentResolvedOp,
  setComponentOp,
  setTemplateOverrideOp,
  simulateFlowOp,
  unpackTemplateInstanceOp,
  upsertTransitionOp,
  validateFlowOp,
} from '@unity-ui-studio/cli';

describe('headless domain operations (full app parity)', () => {
  it('creates features, screens, popups, alternatives, widgets, components, templates, transitions, and comments', () => {
    const proj = createBlankProject('CLI Parity Test');
    const { feature, initialScreen } = addFeatureOp(proj, 'Inventory');
    expect(initialScreen).toBeTruthy();

    const popup = addScreenOrPopupOp(proj, feature.id, 'ItemDetailsPopup', 'popup');
    expect(popup.kind).toBe('popup');

    const container = resolveEditableContainer(proj, { screenRef: popup.id });
    const { rootNode: card } = addWidgetNodeOp(proj, container, {
      widget: 'Image',
      name: 'Card',
      size: { x: 760, y: 520 },
      anchorPreset: 'middle-center',
    });

    const { rootNode: closeBtn } = addWidgetNodeOp(proj, container, {
      widget: 'Button',
      parentRef: card.id,
      name: 'CloseBtn',
      size: { x: 260, y: 80 },
    });

    // Enforce Unity's 1 MaskableGraphic rule
    expect(() => addComponentOp(proj, container, card.id, 'TMP_Text')).toThrow(
      /forbids multiple Graphic/i
    );

    // Edit component with hex color & nested field
    const updatedImg = setComponentOp(proj, container, card.id, 'Image', {
      color: '#1E293B',
    });
    expect(updatedImg.type).toBe('Image');

    // Anchor preset + duplicate + reparent
    applyNodeAnchorPresetOp(proj, container, closeBtn.id, 'bottom-center', {
      alsoSetPivot: true,
      alsoSetPosition: true,
    });
    const dup = duplicateNodeOp(proj, container, closeBtn.id, 'ConfirmBtn');
    expect(dup.duplicatedRoot.name).toBe('ConfirmBtn');
    reparentNodeOp(proj, container, dup.duplicatedRoot.id, container.rootNodeId);
    expect(popup.nodes[dup.duplicatedRoot.id].parentId).toBe(popup.rootNodeId);

    // Group as reusable template, instantiate, override, apply, unpack
    const { template } = groupNodeAsTemplateOp(proj, container, closeBtn.id, {
      name: 'PrimaryButton',
    });
    const inst2 = instantiateTemplateOp(proj, container, template.id, {
      parentRef: card.id,
      name: 'SecondaryBtn',
    });
    setTemplateOverrideOp(proj, container, inst2.id, {
      propertyPath: 'name',
      value: 'AppliedName',
    });
    const applied = applyTemplateOverridesToSourceOp(proj, container, inst2.id);
    expect(applied.appliedCount).toBe(1);
    const unpacked = unpackTemplateInstanceOp(proj, container, inst2.id);
    expect(unpacked.nodeCount).toBeGreaterThanOrEqual(2);

    // Alternatives / states
    const emptyState = addScreenAlternativeOp(proj, initialScreen!.id, {
      name: 'Empty',
      kind: 'state',
      from: 'default',
    });
    expect(initialScreen!.alternatives?.[emptyState.id]).toBeTruthy();
    promoteAlternativeToDefaultOp(proj, initialScreen!.id, emptyState.id);

    // Transitions + headless flow simulation
    const mainC = resolveEditableContainer(proj, { screenRef: initialScreen!.id });
    const { rootNode: openBtn } = addWidgetNodeOp(proj, mainC, {
      widget: 'Button',
      name: 'OpenPopupBtn',
    });
    upsertTransitionOp(proj, {
      sourceScreenRef: initialScreen!.id,
      sourceButtonNodeRef: openBtn.id,
      action: 'openPopup',
      targetScreenRef: popup.id,
    });
    upsertTransitionOp(proj, {
      sourceScreenRef: popup.id,
      sourceButtonNodeRef: dup.duplicatedRoot.id,
      action: 'closePopup',
    });

    const flowCheck = validateFlowOp(proj);
    expect(flowCheck.valid).toBe(true);

    const sim = simulateFlowOp(proj, feature.id, ['OpenPopupBtn', 'ConfirmBtn']);
    expect(sim.history).toHaveLength(3);
    expect(sim.history[1].popupStack).toHaveLength(1);
    expect(sim.popupStack).toHaveLength(0);

    // Comments & replies
    const cmt = addCommentOp(proj, popup.id, {
      body: 'Increase button padding',
      category: 'spec',
      nodeRef: card.id,
      author: 'AI',
    });
    addCommentReplyOp(proj, popup.id, `#${cmt.number}`, { body: 'Done!' });
    setCommentResolvedOp(proj, popup.id, cmt.id, true, 'AI');
    expect(popup.comments?.[0].resolved).toBe(true);
    expect(popup.comments?.[0].replies).toHaveLength(1);

    // Delete cleans up subtree & orphan transitions
    deleteNodesOp(proj, container, [dup.duplicatedRoot.id]);
    expect(
      Object.values(proj.transitions).some(
        (t) => t.sourceButtonNodeId === dup.duplicatedRoot.id
      )
    ).toBe(false);

    expect(validateProject(proj).success).toBe(true);
  });

  it('validates blank project cleanly', () => {
    const blank = createBlankProject('Blank');
    expect(validateProject(blank).success).toBe(true);
  });

  it('connects, validates, and simulates button transitions to/from Alternative UI States and Visual Options', () => {
    const proj = createBlankProject('Variant Flow CLI');
    const feature = proj.features[proj.featureOrder[0]];
    const lobby = proj.screens[feature.screenIds[0]];
    const popup = addScreenOrPopupOp(proj, feature.id, 'PurchasePopup', 'popup');

    // Lobby State ("Empty") and Visual Option ("Dark")
    const lobbyEmpty = addScreenAlternativeOp(proj, lobby.id, {
      name: 'Empty',
      kind: 'state',
      from: 'default',
    });
    const lobbyDark = addScreenAlternativeOp(proj, lobby.id, {
      name: 'Dark',
      kind: 'visual',
      from: 'default',
    });
    // Popup State ("Success")
    const popupSuccess = addScreenAlternativeOp(proj, popup.id, {
      name: 'Success',
      kind: 'state',
      from: 'default',
    });

    // Buttons across Default and Alternatives
    const lobbyDefaultC = resolveEditableContainer(proj, { screenRef: lobby.id });
    const { rootNode: toEmptyBtn } = addWidgetNodeOp(proj, lobbyDefaultC, {
      widget: 'Button',
      name: 'ToEmptyBtn',
    });

    const lobbyEmptyC = resolveEditableContainer(proj, {
      screenRef: lobby.id,
      alternativeRef: lobbyEmpty.id,
    });
    const { rootNode: toPopupBtn } = addWidgetNodeOp(proj, lobbyEmptyC, {
      widget: 'Button',
      name: 'ToPopupBtn',
    });

    const popupDefaultC = resolveEditableContainer(proj, { screenRef: popup.id });
    const { rootNode: confirmBtn } = addWidgetNodeOp(proj, popupDefaultC, {
      widget: 'Button',
      name: 'ConfirmPurchaseBtn',
    });

    const popupSuccessC = resolveEditableContainer(proj, {
      screenRef: popup.id,
      alternativeRef: popupSuccess.id,
    });
    const { rootNode: doneBtn } = addWidgetNodeOp(proj, popupSuccessC, {
      widget: 'Button',
      name: 'DoneToDarkBtn',
    });

    const lobbyDarkC = resolveEditableContainer(proj, {
      screenRef: lobby.id,
      alternativeRef: lobbyDark.id,
    });
    const { rootNode: backBtn } = addWidgetNodeOp(proj, lobbyDarkC, {
      widget: 'Button',
      name: 'BackBtn',
    });

    // Wire transitions targeting/originating from alternatives
    upsertTransitionOp(proj, {
      sourceScreenRef: lobby.id,
      sourceButtonNodeRef: toEmptyBtn.id,
      action: 'openScreen',
      targetScreenRef: lobby.id,
      targetAlternativeRef: lobbyEmpty.id,
    });
    upsertTransitionOp(proj, {
      sourceScreenRef: lobby.id,
      sourceAlternativeRef: lobbyEmpty.id,
      sourceButtonNodeRef: toPopupBtn.id,
      action: 'openPopup',
      targetScreenRef: popup.id,
    });
    upsertTransitionOp(proj, {
      sourceScreenRef: popup.id,
      sourceButtonNodeRef: confirmBtn.id,
      action: 'openPopup',
      targetScreenRef: popup.id,
      targetAlternativeRef: popupSuccess.id,
    });
    upsertTransitionOp(proj, {
      sourceScreenRef: popup.id,
      sourceAlternativeRef: popupSuccess.id,
      sourceButtonNodeRef: doneBtn.id,
      action: 'openScreen',
      targetScreenRef: lobby.id,
      targetAlternativeRef: lobbyDark.id,
    });
    upsertTransitionOp(proj, {
      sourceScreenRef: lobby.id,
      sourceAlternativeRef: lobbyDark.id,
      sourceButtonNodeRef: backBtn.id,
      action: 'goBack',
    });

    const validation = validateFlowOp(proj);
    expect(validation.valid).toBe(true);

    // Simulate: Lobby(Default) -> Lobby(Empty) -> Popup(Default) -> Popup(Success, in-place) -> Lobby(Dark) -> GoBack -> Lobby(Empty)
    const sim = simulateFlowOp(proj, feature.id, [
      'ToEmptyBtn',
      'ToPopupBtn',
      'ConfirmPurchaseBtn',
      'DoneToDarkBtn',
      'BackBtn',
    ]);
    expect(sim.history[1].activeAlternativeId).toBe(lobbyEmpty.id);
    expect(sim.history[2].popupStack).toHaveLength(1);
    // In-place popup transition does NOT stack a duplicate popup
    expect(sim.history[3].popupStack).toHaveLength(1);
    expect(sim.history[3].popupStack[0]).toContain('Success');
    expect(sim.history[4].activeAlternativeId).toBe(lobbyDark.id);
    expect(sim.history[4].popupStack).toHaveLength(0);
    // GoBack restores Lobby(Empty)
    expect(sim.activeScreenId).toBe(lobby.id);
    expect(sim.activeAlternativeId).toBe(lobbyEmpty.id);
    expect(validateProject(proj).success).toBe(true);
  });
});
