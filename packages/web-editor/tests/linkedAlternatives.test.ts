import { describe, expect, it } from 'vitest';
import {
  createBlankProject,
  ImageComponent,
  TmpTextComponent,
} from '@unity-ui-studio/schema';
import {
  getScreenVariantView,
  useStudioStore,
} from '../src/store/useStudioStore';

function setupBlankStore() {
  const project = createBlankProject('Linked Alternatives Store Test');
  const featId = project.featureOrder[0];
  const screenId = project.features[featId].screenIds[0];
  useStudioStore.setState({
    project,
    activeFeatureId: featId,
    activeScreenId: screenId,
    activeAlternativeId: null,
    editingPrefabId: null,
    selectedNodeIds: [project.screens[screenId].rootNodeId],
    historyPast: [],
    historyFuture: [],
  });
  return { featId, screenId };
}

describe('Linked Alternatives in useStudioStore (UI State, Visual Reskin, Standalone)', () => {
  it('supports shared-hierarchy UI State overrides, Smart Unity node creation, and Default propagation', () => {
    const { screenId } = setupBlankStore();
    const st = useStudioStore.getState();

    // Create a panel + text on Default
    const panelId = st.addWidgetNode('Panel')!;
    const titleId = st.addWidgetNode('TMP_Text', panelId)!;
    useStudioStore.getState().updateNodeComponent(titleId, 'TMP_Text', 'text', 'Shop');

    // Create a UI State ("Loading") — shares hierarchy, stores zero duplicated nodes
    const loadingId = useStudioStore
      .getState()
      .addScreenAlternative(screenId, 'Loading', 'state')!;
    const altBefore = useStudioStore.getState().project.screens[screenId].alternatives![loadingId];
    expect(altBefore.kind).toBe('state');
    expect(altBefore.nodes).toBeUndefined();
    expect(altBefore.overrides).toEqual([]);

    // Hide panel and change title text inside Loading state
    useStudioStore.getState().updateNodeMeta(panelId, { active: false });
    useStudioStore
      .getState()
      .updateNodeComponent(titleId, 'TMP_Text', 'text', 'Loading...');

    // Smart Unity: add a new node while in Loading state -> lands in Default inactive, active in Loading!
    const spinnerId = useStudioStore.getState().addWidgetNode('Image')!;
    const scAfterAdd = useStudioStore.getState().project.screens[screenId];
    expect(scAfterAdd.nodes[spinnerId]).toBeDefined();
    expect(scAfterAdd.nodes[spinnerId].active).toBe(false);
    expect(scAfterAdd.nodes[panelId].active).toBe(true);

    const loadingView = getScreenVariantView(scAfterAdd, loadingId)!;
    expect(loadingView.nodes[panelId].active).toBe(false);
    expect(loadingView.nodes[spinnerId].active).toBe(true);
    expect((loadingView.nodes[titleId].components[0] as TmpTextComponent).text).toBe(
      'Loading...'
    );

    // Edit Default background color -> automatically propagates to Loading state!
    useStudioStore.getState().selectScreenAlternative(null);
    useStudioStore
      .getState()
      .updateNodeComponent(panelId, 'Image', 'color', { r: 0.1, g: 0.2, b: 0.3, a: 1 });
    const loadingViewAfterDefaultEdit = getScreenVariantView(
      useStudioStore.getState().project.screens[screenId],
      loadingId
    )!;
    const panelImg = loadingViewAfterDefaultEdit.nodes[panelId].components.find(
      (c) => c.type === 'Image'
    ) as ImageComponent;
    expect(panelImg.color).toEqual({ r: 0.1, g: 0.2, b: 0.3, a: 1 });

    // Revert single override and revert all
    useStudioStore
      .getState()
      .revertAlternativeOverride(screenId, loadingId, panelId, 'active');
    expect(
      getScreenVariantView(
        useStudioStore.getState().project.screens[screenId],
        loadingId
      )!.nodes[panelId].active
    ).toBe(true);
  });

  it('supports Visual Option reskin: extraNodes, LayoutGroup swap, Batch Reskin, Convert, and Promote', () => {
    const { screenId } = setupBlankStore();
    const panelId = useStudioStore.getState().addWidgetNode('Panel')!;
    useStudioStore.getState().addComponentToNode(panelId, 'VerticalLayoutGroup');
    const labelId = useStudioStore.getState().addWidgetNode('TMP_Text', panelId)!;
    useStudioStore
      .getState()
      .updateNodeComponent(labelId, 'TMP_Text', 'color', { r: 1, g: 1, b: 1, a: 1 });

    // Create Visual Option ("Dark Reskin")
    const darkId = useStudioStore
      .getState()
      .addScreenAlternative(screenId, 'Dark Reskin', 'visual')!;

    // Swap VerticalLayoutGroup -> HorizontalLayoutGroup on panel (only in Visual Option!)
    useStudioStore.getState().addComponentToNode(panelId, 'HorizontalLayoutGroup');
    // Add decorative extra node (only in Visual Option!)
    const badgeId = useStudioStore.getState().addWidgetNode('Image', panelId)!;
    // Batch reskin white -> gold
    const reskinRes = useStudioStore.getState().batchReskinActiveAlternative({
      replaceColors: [
        {
          from: { r: 1, g: 1, b: 1, a: 1 },
          to: { r: 0.95, g: 0.8, b: 0.2, a: 1 },
        },
      ],
    });
    expect(reskinRes?.updatedOverrides).toBeGreaterThanOrEqual(1);

    const sc = useStudioStore.getState().project.screens[screenId];
    // Default is completely untouched!
    expect(sc.nodes[badgeId]).toBeUndefined();
    expect(
      sc.nodes[panelId].components.some((c) => c.type === 'VerticalLayoutGroup')
    ).toBe(true);
    expect(
      sc.nodes[panelId].components.some((c) => c.type === 'HorizontalLayoutGroup')
    ).toBe(false);

    // Resolved Visual Option reflects all reskin deltas
    const darkView = getScreenVariantView(sc, darkId)!;
    expect(darkView.extraNodeIds.has(badgeId)).toBe(true);
    expect(
      darkView.nodes[panelId].components.some((c) => c.type === 'HorizontalLayoutGroup')
    ).toBe(true);
    expect(
      darkView.nodes[panelId].components.some((c) => c.type === 'VerticalLayoutGroup')
    ).toBe(false);
    expect((darkView.nodes[labelId].components[0] as TmpTextComponent).color).toEqual({
      r: 0.95,
      g: 0.8,
      b: 0.2,
      a: 1,
    });

    // Detach Visual Option to Standalone Variant
    const conv = useStudioStore
      .getState()
      .convertScreenAlternativeKind(screenId, darkId, 'standalone');
    expect(conv?.toKind).toBe('standalone');
    const detachedAlt = useStudioStore.getState().project.screens[screenId].alternatives![darkId];
    expect(detachedAlt.kind).toBe('standalone');
    expect(detachedAlt.nodes?.[badgeId]).toBeDefined();
    expect(detachedAlt.overrides).toBeUndefined();
  });

  it('guards wrap/unwrap on Visual Option base nodes, allows them on extraNodes, and supports template override revert in linked alternatives', () => {
    const { screenId } = setupBlankStore();
    const rootId = useStudioStore.getState().project.screens[screenId].rootNodeId;

    const basePanelId = useStudioStore
      .getState()
      .addWidgetNode('Image', rootId)!;
    const baseTextId = useStudioStore
      .getState()
      .addWidgetNode('TMP_Text', basePanelId)!;

    // Group basePanel as a reusable template so we can test template overrides in linked alts
    useStudioStore.getState().groupNodeAsPrefab(basePanelId, 'CardTpl');
    const tplId = useStudioStore.getState().project.screens[screenId].nodes[basePanelId]
      .prefabInstance!.prefabId;
    const tplRootId = useStudioStore.getState().project.prefabs[tplId].rootNodeId;

    // Create Visual Option (auto-selected) and add two decorative extra nodes
    const visualId = useStudioStore
      .getState()
      .addScreenAlternative(screenId, 'Festive', 'visual')!;
    useStudioStore.getState().selectScreenAlternative(visualId);

    const extraA = useStudioStore.getState().addWidgetNode('Image', rootId)!;
    const extraB = useStudioStore.getState().addWidgetNode('Image', rootId)!;

    // Wrapping a base node in Visual Option is blocked (Unity Prefab Variant safety)
    expect(useStudioStore.getState().wrapNodesInContainer([basePanelId], 'Blocked')).toBeNull();

    // Wrapping pure extraNodes in Visual Option succeeds and persists into alt.extraNodes
    const wrapperId = useStudioStore.getState().wrapNodesInContainer([extraA, extraB], 'DecorGroup');
    expect(wrapperId).toBeTruthy();
    const altAfterWrap =
      useStudioStore.getState().project.screens[screenId].alternatives![visualId];
    expect(altAfterWrap.extraNodes?.[wrapperId!]).toBeDefined();
    expect(altAfterWrap.extraNodes?.[extraA]?.parentId).toBe(wrapperId);

    // Unwrapping pure extraNode wrapper succeeds
    expect(useStudioStore.getState().unwrapContainerNode(wrapperId!)).toBe(true);
    expect(
      useStudioStore.getState().project.screens[screenId].alternatives![visualId].extraNodes?.[
        wrapperId!
      ]
    ).toBeUndefined();

    // Override a template child in Visual Option, then revert via revertPrefabOverride / revertAllPrefabOverrides
    const expandedChildId = `${basePanelId}::${baseTextId}`;
    useStudioStore
      .getState()
      .updateNodeComponent(expandedChildId, 'TMP_Text', 'text', 'Holiday Sale');
    expect(
      useStudioStore.getState().project.screens[screenId].alternatives![visualId].overrides?.some(
        (o) => o.targetNodeId === expandedChildId && o.propertyPath === 'component:TMP_Text.text'
      )
    ).toBe(true);

    useStudioStore
      .getState()
      .revertPrefabOverride(basePanelId, baseTextId, 'component:TMP_Text.text');
    expect(
      useStudioStore.getState().project.screens[screenId].alternatives![visualId].overrides?.some(
        (o) => o.targetNodeId === expandedChildId && o.propertyPath === 'component:TMP_Text.text'
      )
    ).toBe(false);

    useStudioStore
      .getState()
      .updateNodeComponent(`${basePanelId}::${tplRootId}`, 'Image', 'color', {
        r: 1,
        g: 0,
        b: 0,
        a: 1,
      });
    useStudioStore.getState().revertAllPrefabOverrides(basePanelId);
    expect(
      useStudioStore.getState().project.screens[screenId].alternatives![visualId].overrides?.filter(
        (o) => o.targetNodeId.startsWith(`${basePanelId}::`)
      )
    ).toHaveLength(0);
  });
});
