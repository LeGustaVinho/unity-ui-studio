import { describe, expect, it } from 'vitest';
import {
  createBlankProject,
  createDefaultComponent,
  createNode,
  ImageComponent,
  PrefabAsset,
  ScreenAlternative,
  TmpTextComponent,
} from '@unity-ui-studio/schema';
import {
  addComponentInLinkedAlternative,
  addSubtreeInLinkedAlternative,
  applyAlternativeOverridesToDefault,
  batchReskinAlternative,
  convertAlternativeKind,
  expandNodeTreeWithPrefabs,
  getCachedResolvedAlternativeTree,
  promoteLinkedAlternativeToDefault,
  pruneOrphanedAlternativeDeltas,
  recordRectTransformOverrides,
  removeComponentInLinkedAlternative,
  resolveScreenAlternativeTree,
  revertAlternativeOverrides,
  swapTemplateInVisualAlternative,
  upsertAlternativeOverride,
} from '../src/index.js';

function makeTestProject() {
  const project = createBlankProject('Alt Engine Test');
  const screenId = Object.keys(project.screens)[0];
  const screen = project.screens[screenId];

  const header = createNode(
    'Header',
    screen.rootNodeId,
    { anchoredPosition: { x: 0, y: 200 }, sizeDelta: { x: 800, y: 120 } },
    [
      {
        ...(createDefaultComponent('Image') as ImageComponent),
        spriteId: 'spr_header_light',
        color: { r: 1, g: 1, b: 1, a: 1 },
      },
      createDefaultComponent('VerticalLayoutGroup'),
    ],
    'node_header'
  );
  const title = createNode(
    'Title',
    header.id,
    {},
    [
      {
        ...(createDefaultComponent('TMP_Text') as TmpTextComponent),
        text: 'Shop',
        fontId: 'fnt_default',
        color: { r: 0.1, g: 0.1, b: 0.1, a: 1 },
      },
    ],
    'node_title'
  );
  header.childrenIds.push(title.id);

  // Reusable template + instance
  const tplRoot = createNode(
    'BtnTplRoot',
    null,
    { sizeDelta: { x: 200, y: 60 } },
    [
      {
        ...(createDefaultComponent('Image') as ImageComponent),
        color: { r: 0.2, g: 0.5, b: 0.9, a: 1 },
      },
    ],
    'tpl_root'
  );
  const tplLabel = createNode(
    'Label',
    tplRoot.id,
    {},
    [
      {
        ...(createDefaultComponent('TMP_Text') as TmpTextComponent),
        text: 'Buy',
      },
    ],
    'tpl_label'
  );
  tplRoot.childrenIds.push(tplLabel.id);
  const tplBlue: PrefabAsset = {
    id: 'prefab_btn_blue',
    name: 'BtnBlue',
    category: 'Buttons',
    source: 'local',
    rootNodeId: tplRoot.id,
    nodes: { [tplRoot.id]: tplRoot, [tplLabel.id]: tplLabel },
  };
  const tplGoldRoot = createNode(
    'BtnGoldRoot',
    null,
    { sizeDelta: { x: 220, y: 64 } },
    [
      {
        ...(createDefaultComponent('Image') as ImageComponent),
        color: { r: 0.95, g: 0.75, b: 0.1, a: 1 },
      },
    ],
    'tpl_gold_root'
  );
  const tplGold: PrefabAsset = {
    id: 'prefab_btn_gold',
    name: 'BtnGold',
    category: 'Buttons',
    source: 'local',
    rootNodeId: tplGoldRoot.id,
    nodes: { [tplGoldRoot.id]: tplGoldRoot },
  };
  project.prefabs[tplBlue.id] = tplBlue;
  project.prefabs[tplGold.id] = tplGold;

  const btnInst = createNode(
    'ActionBtn',
    screen.rootNodeId,
    {},
    [],
    'node_btn_inst'
  );
  btnInst.prefabInstance = { prefabId: tplBlue.id, overrides: [] };

  screen.nodes[header.id] = header;
  screen.nodes[title.id] = title;
  screen.nodes[btnInst.id] = btnInst;
  screen.nodes[screen.rootNodeId].childrenIds.push(header.id, btnInst.id);

  return { project, screen, header, title, btnInst, tplBlue, tplGold };
}

describe('Alternative Resolver & Mutations (State, Visual Reskin, Standalone)', () => {
  it('resolves shared-hierarchy UI State overrides including expanded prefab children and auto-cleans equal values', () => {
    const { project, screen, header, title, btnInst } = makeTestProject();
    const loadingState: ScreenAlternative = {
      id: 'alt_loading',
      name: 'Loading',
      kind: 'state',
      overrides: [],
    };
    screen.alternatives = { [loadingState.id]: loadingState };
    screen.alternativeOrder = [loadingState.id];

    // Hide header, change title text, override expanded template child label
    upsertAlternativeOverride(screen, loadingState, project.prefabs, header.id, 'active', false);
    upsertAlternativeOverride(screen, loadingState, project.prefabs, title.id, 'component:TMP_Text.text', 'Loading...');
    upsertAlternativeOverride(
      screen,
      loadingState,
      project.prefabs,
      `${btnInst.id}::tpl_label`,
      'component:TMP_Text.text',
      'Please wait'
    );

    expect(loadingState.overrides).toHaveLength(3);

    // Default remains untouched
    expect(screen.nodes[header.id].active).toBe(true);
    expect((screen.nodes[title.id].components[0] as TmpTextComponent).text).toBe('Shop');

    // Resolved state applies overrides & propagates to expanded prefab tree
    const resolved = resolveScreenAlternativeTree(screen, loadingState.id);
    expect(resolved.nodes[header.id].active).toBe(false);
    expect((resolved.nodes[title.id].components[0] as TmpTextComponent).text).toBe('Loading...');
    expect(resolved.overriddenNodeIds.has(header.id)).toBe(true);

    const expanded = expandNodeTreeWithPrefabs(resolved.rootNodeId, resolved.nodes, project.prefabs);
    const expandedLabel = expanded.nodes[`${btnInst.id}::tpl_label`];
    expect((expandedLabel.components[0] as TmpTextComponent).text).toBe('Please wait');

    // Reverting a field back to the base value auto-removes the override!
    const kept = upsertAlternativeOverride(
      screen,
      loadingState,
      project.prefabs,
      title.id,
      'component:TMP_Text.text',
      'Shop'
    );
    expect(kept).toBe(false);
    expect(loadingState.overrides).toHaveLength(2);

    // WeakMap cache returns identical reference when unchanged
    const c1 = getCachedResolvedAlternativeTree(screen, loadingState.id);
    const c2 = getCachedResolvedAlternativeTree(screen, loadingState.id);
    expect(c1?.nodes).toBe(c2?.nodes);
  });

  it('implements Smart Unity node & component creation inside UI State', () => {
    const { project, screen, header } = makeTestProject();
    const loadingState: ScreenAlternative = {
      id: 'alt_loading',
      name: 'Loading',
      kind: 'state',
      overrides: [],
    };
    screen.alternatives = { [loadingState.id]: loadingState };

    const spinner = createNode(
      'LoadingSpinner',
      screen.rootNodeId,
      {},
      [createDefaultComponent('Image')],
      'node_spinner'
    );
    const res = addSubtreeInLinkedAlternative(
      screen,
      loadingState,
      { [spinner.id]: spinner },
      spinner.id,
      screen.rootNodeId
    );
    expect(res.placement).toBe('shared-inactive-default');
    // Exists in shared Default with active = false
    expect(screen.nodes[spinner.id]).toBeDefined();
    expect(screen.nodes[spinner.id].active).toBe(false);
    // Active in Loading state!
    const resolved = resolveScreenAlternativeTree(screen, loadingState.id);
    expect(resolved.nodes[spinner.id].active).toBe(true);

    // Adding a component in UI State adds it disabled on Default and enabled in State
    const compRes = addComponentInLinkedAlternative(
      screen,
      loadingState,
      header.id,
      createDefaultComponent('CanvasGroup')
    );
    expect(compRes.ok).toBe(true);
    expect(
      screen.nodes[header.id].components.find((c) => c.type === 'CanvasGroup')?.enabled
    ).toBe(false);
    const resolved2 = resolveScreenAlternativeTree(screen, loadingState.id);
    expect(
      resolved2.nodes[header.id].components.find((c) => c.type === 'CanvasGroup')?.enabled
    ).toBe(true);

    // RectTransform delta only stores changed fields
    const movedRt = {
      ...header.rectTransform,
      anchoredPosition: { x: 0, y: 150 },
    };
    const rtCount = recordRectTransformOverrides(
      screen,
      loadingState,
      project.prefabs,
      header.id,
      movedRt
    );
    expect(rtCount).toBe(1);
    expect(
      loadingState.overrides?.some(
        (o) =>
          o.targetNodeId === header.id &&
          o.propertyPath === 'rectTransform.anchoredPosition'
      )
    ).toBe(true);
  });

  it('supports full Unity Prefab Variant reskin in Visual Option (Layout swap, extraNodes, template swap, batch reskin)', () => {
    const { project, screen, header, title, btnInst, tplGold } = makeTestProject();
    const darkVisual: ScreenAlternative = {
      id: 'alt_dark',
      name: 'Dark Reskin',
      kind: 'visual',
      overrides: [],
    };
    screen.alternatives = { [darkVisual.id]: darkVisual };

    // Swap VerticalLayoutGroup -> HorizontalLayoutGroup on Header
    const swapLayout = addComponentInLinkedAlternative(
      screen,
      darkVisual,
      header.id,
      createDefaultComponent('HorizontalLayoutGroup')
    );
    expect(swapLayout.ok).toBe(true);
    expect(darkVisual.removedComponents?.[header.id]).toContain('VerticalLayoutGroup');
    expect(darkVisual.addedComponents?.[header.id]?.[0].type).toBe('HorizontalLayoutGroup');

    // Add extra decorative node
    const glow = createNode(
      'GoldGlow',
      header.id,
      {},
      [createDefaultComponent('Image')],
      'node_glow'
    );
    const addRes = addSubtreeInLinkedAlternative(
      screen,
      darkVisual,
      { [glow.id]: glow },
      glow.id,
      header.id,
      0
    );
    expect(addRes.placement).toBe('visual-extra');
    expect(screen.nodes[glow.id]).toBeUndefined(); // Default untouched!

    // Swap button template to Gold
    const swapTpl = swapTemplateInVisualAlternative(
      screen,
      darkVisual,
      project.prefabs,
      btnInst.id,
      tplGold.id
    );
    expect(swapTpl.ok).toBe(true);

    // Batch reskin: replace font, sprite, and color
    const batchRes = batchReskinAlternative(screen, darkVisual, project.prefabs, {
      replaceFonts: [{ from: 'fnt_default', to: 'fnt_gold' }],
      replaceSprites: [{ from: 'spr_header_light', to: 'spr_header_dark' }],
      replaceColors: [
        {
          from: { r: 1, g: 1, b: 1, a: 1 },
          to: { r: 0.1, g: 0.1, b: 0.15, a: 1 },
        },
      ],
    });
    expect(batchRes.updatedOverrides).toBeGreaterThanOrEqual(3);

    const resolved = resolveScreenAlternativeTree(screen, darkVisual.id);
    expect(resolved.nodes[header.id].childrenIds[0]).toBe(glow.id);
    expect(
      resolved.nodes[header.id].components.some((c) => c.type === 'HorizontalLayoutGroup')
    ).toBe(true);
    expect(
      resolved.nodes[header.id].components.some((c) => c.type === 'VerticalLayoutGroup')
    ).toBe(false);
    expect(resolved.nodes[btnInst.id].prefabInstance?.prefabId).toBe(tplGold.id);
    expect((resolved.nodes[title.id].components[0] as TmpTextComponent).fontId).toBe('fnt_gold');
    expect((resolved.nodes[header.id].components[0] as ImageComponent).spriteId).toBe('spr_header_dark');

    // Removing an added component cleanly deletes it from addedComponents
    const rem = removeComponentInLinkedAlternative(
      screen,
      darkVisual,
      header.id,
      'HorizontalLayoutGroup'
    );
    expect(rem.ok).toBe(true);
    expect(rem.mode).toBe('added');

    // Restoring a previously-removed base LayoutGroup/MaskableGraphic must clear any conflicting addedComponent
    addComponentInLinkedAlternative(
      screen,
      darkVisual,
      header.id,
      createDefaultComponent('HorizontalLayoutGroup')
    );
    expect(darkVisual.addedComponents?.[header.id]?.some((c) => c.type === 'HorizontalLayoutGroup')).toBe(true);
    expect(darkVisual.removedComponents?.[header.id]).toContain('VerticalLayoutGroup');

    const restoredLayout = addComponentInLinkedAlternative(
      screen,
      darkVisual,
      header.id,
      createDefaultComponent('VerticalLayoutGroup')
    );
    expect(restoredLayout.ok).toBe(true);
    expect(darkVisual.removedComponents?.[header.id]).toBeUndefined();
    expect(darkVisual.addedComponents?.[header.id]?.some((c) => c.type === 'HorizontalLayoutGroup')).toBeFalsy();
    const afterRestoreView = resolveScreenAlternativeTree(screen, darkVisual.id);
    const layoutGroups = afterRestoreView.nodes[header.id].components.filter(
      (c) =>
        c.type === 'HorizontalLayoutGroup' ||
        c.type === 'VerticalLayoutGroup' ||
        c.type === 'GridLayoutGroup'
    );
    expect(layoutGroups.map((c) => c.type)).toEqual(['VerticalLayoutGroup']);

    // Pruning orphaned deltas after deleting header from Default cascades to extraNodes & overrides
    delete screen.nodes[header.id];
    const pruned = pruneOrphanedAlternativeDeltas(screen);
    expect(pruned.prunedExtraNodes).toBe(1);
    expect(pruned.prunedOverrides).toBeGreaterThan(0);
    expect(darkVisual.extraNodes).toBeUndefined();
  });

  it('supports convert between modes, revert, apply to default, and promote to default', () => {
    const { project, screen, title } = makeTestProject();
    const stateAlt: ScreenAlternative = {
      id: 'alt_err',
      name: 'Error',
      kind: 'state',
      overrides: [],
    };
    screen.alternatives = { [stateAlt.id]: stateAlt };
    upsertAlternativeOverride(screen, stateAlt, project.prefabs, title.id, 'component:TMP_Text.text', 'Error!');

    // Promote to default inverts the override
    promoteLinkedAlternativeToDefault(screen, stateAlt, project.prefabs);
    expect((screen.nodes[title.id].components[0] as TmpTextComponent).text).toBe('Error!');
    expect(
      (resolveScreenAlternativeTree(screen, stateAlt.id).nodes[title.id].components[0] as TmpTextComponent).text
    ).toBe('Shop');

    // Convert state -> standalone materializes full tree
    const toStandalone = convertAlternativeKind(screen, stateAlt, project.prefabs, 'standalone');
    expect(toStandalone.toKind).toBe('standalone');
    expect(stateAlt.nodes?.[title.id]).toBeDefined();

    // Convert standalone -> state extracts diff overrides
    const backToState = convertAlternativeKind(screen, stateAlt, project.prefabs, 'state');
    expect(backToState.toKind).toBe('state');
    expect(backToState.extractedOverrides).toBe(1);
    expect(stateAlt.nodes).toBeUndefined();

    // Apply to default & revert
    applyAlternativeOverridesToDefault(screen, stateAlt, project.prefabs, title.id);
    expect((screen.nodes[title.id].components[0] as TmpTextComponent).text).toBe('Shop');
    expect(stateAlt.overrides).toHaveLength(0);

    upsertAlternativeOverride(screen, stateAlt, project.prefabs, title.id, 'active', false);
    const rev = revertAlternativeOverrides(stateAlt);
    expect(rev.revertedCount).toBe(1);
    expect(stateAlt.overrides).toHaveLength(0);
  });
});
