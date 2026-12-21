import { describe, expect, it } from 'vitest';
import {
  createBlankProject,
  ImageComponent,
  TmpTextComponent,
} from '@unity-ui-studio/schema';
import { resolveScreenAlternativeTree } from '@unity-ui-studio/layout-engine';
import {
  addScreenAlternativeOp,
  applyAlternativeOverridesOp,
  batchReskinAlternativeOp,
  convertScreenAlternativeOp,
  inspectScreenAlternativeOp,
  listAlternativeOverridesOp,
  promoteAlternativeToDefaultOp,
  revertAlternativeOverridesOp,
  setAlternativeOverrideOp,
} from '../src/ops/projectOps.js';
import {
  addWidgetNodeOp,
  deleteNodesOp,
  reorderNodeOp,
  reparentNodeOp,
  resolveEditableContainer,
  updateNodeOp,
} from '../src/ops/nodeOps.js';
import {
  addComponentOp,
  removeComponentOp,
  setComponentOp,
} from '../src/ops/componentOps.js';
import {
  addTreeFromDslOp,
  createTemplateFromDslOp,
  buildScreenFromDslOp,
} from '../src/ops/dslBuilder.js';
import {
  groupNodeAsTemplateOp,
  instantiateTemplateOp,
  swapTemplateInVisualAltOp,
  unpackTemplateInstanceOp,
} from '../src/ops/templateOps.js';
import { executeBatchOps } from '../src/ops/batchExecutor.js';
import { auditProjectOp } from '../src/ops/auditOps.js';
import { simulateFlowOp, upsertTransitionOp } from '../src/ops/flowOps.js';
import {
  getBatchSchemaInfo,
  getEnumsSchemaInfo,
} from '../src/ops/schemaIntrospect.js';

describe('CLI Full Parity: UI State, Visual Option Reskin, and Standalone Variant', () => {
  it('supports CLI ops across UI State (Smart Unity), Visual Option (Prefab Variant), Standalone, Batch, DSL, Audit, and Flow', () => {
    const project = createBlankProject('CLI Linked Alts');
    const featId = project.featureOrder[0];

    // Add 2 fonts and 2 templates for reskin + swap testing
    project.assets.fonts['fnt_base'] = {
      id: 'fnt_base',
      name: 'BaseFont',
      familyName: 'BaseFont',
      path: 'Assets/Fonts/Base.ttf',
      format: 'ttf',
      source: 'local',
    };
    project.assets.fonts['fnt_gold'] = {
      id: 'fnt_gold',
      name: 'GoldFont',
      familyName: 'GoldFont',
      path: 'Assets/Fonts/Gold.ttf',
      format: 'ttf',
      source: 'local',
    };

    const tplBlue = createTemplateFromDslOp(project, {
      name: 'BtnBlue',
      root: {
        name: 'BtnBlue',
        size: [200, 60],
        components: [{ type: 'Image', color: '#2563EB' }, { type: 'Button' }],
      },
    });
    const tplGold = createTemplateFromDslOp(project, {
      name: 'BtnGold',
      root: {
        name: 'BtnGold',
        size: [220, 64],
        components: [{ type: 'Image', color: '#EAB308' }, { type: 'Button' }],
      },
    });

    // 1. Build screen declaratively via DSL including all 3 alternative kinds!
    const built = buildScreenFromDslOp(project, {
      name: 'ShopScreen',
      feature: featId,
      children: [
        {
          ref: 'panel',
          name: 'MainPanel',
          size: [800, 600],
          components: [
            { type: 'Image', color: '#FFFFFF' },
            { type: 'VerticalLayoutGroup', spacing: 12 },
          ],
          children: [
            {
              ref: 'title',
              name: 'Title',
              components: [
                { type: 'TMP_Text', text: 'Shop', font: 'BaseFont', color: '#111111' },
              ],
            },
            {
              ref: 'buyBtn',
              name: 'BuyButton',
              widget: 'Button',
            },
          ],
        },
      ],
      alternatives: [
        {
          name: 'Loading',
          kind: 'state',
          overrides: [
            { node: '@title', propertyPath: 'component:TMP_Text.text', value: 'Loading...' },
            { node: '@buyBtn', propertyPath: 'active', value: false },
          ],
        },
        {
          name: 'DarkTheme',
          kind: 'visual',
          addedComponents: {
            '@panel': [{ type: 'HorizontalLayoutGroup', spacing: 20 }],
          },
          extraNodes: [
            {
              parent: '@panel',
              index: 0,
              node: {
                name: 'DecorRibbon',
                size: [120, 32],
                components: [{ type: 'Image', color: '#F59E0B' }],
              },
            },
          ],
          overrides: [
            { node: '@panel', propertyPath: 'component:Image.color', value: '#111827' },
          ],
        },
        {
          name: 'ConceptV2',
          kind: 'standalone',
          children: [
            { name: 'AltRootTitle', components: [{ type: 'TMP_Text', text: 'V2 Concept' }] },
          ],
        },
      ],
    });

    const screen = built.screen;
    expect(Object.keys(screen.alternatives ?? {})).toHaveLength(3);

    // 2. Smart Unity node add in UI State via CLI nodeOps
    const loadingContainer = resolveEditableContainer(project, {
      screenRef: screen.id,
      alternativeRef: 'Loading',
    });
    const spinner = addWidgetNodeOp(project, loadingContainer, {
      widget: 'Image',
      name: 'LoadingSpinner',
      parentRef: 'root',
    });
    expect(screen.nodes[spinner.rootNode.id].active).toBe(false);
    expect(
      resolveScreenAlternativeTree(screen, loadingContainer.alternativeId!).nodes[
        spinner.rootNode.id
      ].active
    ).toBe(true);

    // Safe delete guard on base node in UI State
    expect(() =>
      deleteNodesOp(project, loadingContainer, ['MainPanel'])
    ).toThrow(/shared Default hierarchy/i);

    // 3. Visual Option: template instantiate on Default -> swap template in Visual Option + Batch Reskin
    const defaultContainer = resolveEditableContainer(project, {
      screenRef: screen.id,
    });
    const inst = instantiateTemplateOp(project, defaultContainer, tplBlue.id, {
      name: 'PrimaryCTA',
    });
    const darkContainer = resolveEditableContainer(project, {
      screenRef: screen.id,
      alternativeRef: 'DarkTheme',
    });
    const swapRes = swapTemplateInVisualAltOp(
      project,
      darkContainer,
      inst.id,
      tplGold.id
    );
    expect(swapRes.prefabId).toBe(tplGold.id);

    const reskinRes = batchReskinAlternativeOp(project, screen.id, 'DarkTheme', {
      replaceFonts: [{ from: 'BaseFont', to: 'GoldFont' }],
    });
    expect(reskinRes.updatedOverrides).toBe(1);

    const darkInspect = inspectScreenAlternativeOp(project, screen.id, 'DarkTheme');
    expect(darkInspect.kind).toBe('visual');
    expect(darkInspect.mode).toBe('linked');
    expect(darkInspect.extraNodeIds).toHaveLength(1);

    const darkResolved = resolveScreenAlternativeTree(screen, darkInspect.id);
    expect(
      (darkResolved.nodes[built.refs.title].components[0] as TmpTextComponent).fontId
    ).toBe('fnt_gold');
    expect(
      darkResolved.nodes[built.refs.panel].components.some(
        (c) => c.type === 'HorizontalLayoutGroup'
      )
    ).toBe(true);

    // 4. Component edits via comp set / comp add / comp remove on linked UI State
    setComponentOp(project, loadingContainer, 'Title', 'TMP_Text', {
      text: 'Fetching...',
    });
    addComponentOp(project, loadingContainer, 'MainPanel', 'CanvasGroup');
    const remComp = removeComponentOp(project, loadingContainer, 'MainPanel', 'Image');
    expect(remComp.mode).toBe('shared-state-disabled');

    // 5. List, set, revert, apply, convert, promote
    const ovList = listAlternativeOverridesOp(project, screen.id, 'Loading');
    expect(ovList.overrides.length).toBeGreaterThanOrEqual(3);

    setAlternativeOverrideOp(project, screen.id, 'Loading', {
      nodeRef: 'MainPanel',
      propertyPath: 'component:Image.color',
      value: '#334455',
    });
    const revOne = revertAlternativeOverridesOp(project, screen.id, 'Loading', {
      nodeRef: 'MainPanel',
      propertyPath: 'component:Image.color',
    });
    expect(revOne.revertedCount).toBe(1);

    // Transactional batch with new alt.* and template.swap ops
    const batchOut = executeBatchOps(project, [
      { op: 'alt.create', screen: screen.id, name: 'Empty', kind: 'state' },
      {
        op: 'alt.override.set',
        screen: screen.id,
        alternative: 'Empty',
        node: 'Title',
        propertyPath: 'component:TMP_Text.text',
        value: 'No items yet',
      },
      { op: 'alt.convert', screen: screen.id, alternative: 'Empty', to: 'visual' },
      {
        op: 'template.swap',
        screen: screen.id,
        alternative: 'Empty',
        node: inst.id,
        prefab: tplGold.id,
      },
      {
        op: 'alt.reskin',
        screen: screen.id,
        alternative: 'Empty',
        replaceColors: [{ from: '#FFFFFF', to: '#0F172A' }],
      },
    ]);
    expect(batchOut.results).toHaveLength(5);
    const nextProject = batchOut.project;
    const nextScreen = nextProject.screens[screen.id];

    const emptyResolved = resolveScreenAlternativeTree(
      nextScreen,
      nextScreen.alternativeOrder![nextScreen.alternativeOrder!.length - 1]
    );
    expect(
      (
        emptyResolved.nodes[built.refs.panel].components.find(
          (c) => c.type === 'Image'
        ) as ImageComponent
      ).color.r
    ).toBeLessThan(0.1);

    // Apply & Promote
    const applyRes = applyAlternativeOverridesOp(nextProject, nextScreen.id, 'Empty', {
      nodeRef: 'Title',
    });
    expect(applyRes.appliedCount).toBe(1);
    expect((nextScreen.nodes[built.refs.title].components[0] as TmpTextComponent).text).toBe(
      'No items yet'
    );

    const convRes = convertScreenAlternativeOp(
      nextProject,
      nextScreen.id,
      'Empty',
      'state',
      { force: true }
    );
    expect(convRes.conversion.toKind).toBe('state');

    promoteAlternativeToDefaultOp(nextProject, nextScreen.id, 'Loading');
    expect((nextScreen.nodes[built.refs.title].components[0] as TmpTextComponent).text).toBe(
      'Fetching...'
    );

    // 6. Audit with --include-alternatives & Flow simulate transition inheritance
    const audit = auditProjectOp(nextProject, {
      screenRefs: [nextScreen.id],
      includeAlternatives: true,
    });
    expect(audit.ok).toBe(true);

    const popup = buildScreenFromDslOp(nextProject, {
      name: 'ConfirmPopup',
      feature: featId,
      kind: 'popup',
      children: [{ name: 'CloseBtn', widget: 'Button' }],
    }).screen;
    nextProject.features[featId].entryScreenId = nextScreen.id;
    const switchBtn = addWidgetNodeOp(
      nextProject,
      resolveEditableContainer(nextProject, { screenRef: nextScreen.id }),
      { widget: 'Button', name: 'SwitchDarkBtn' }
    );
    upsertTransitionOp(nextProject, {
      sourceScreenRef: nextScreen.id,
      sourceButtonNodeRef: switchBtn.rootNode.id,
      action: 'openScreen',
      targetScreenRef: nextScreen.id,
      targetAlternativeRef: 'DarkTheme',
    });
    upsertTransitionOp(nextProject, {
      sourceScreenRef: nextScreen.id,
      sourceButtonNodeRef: built.refs.buyBtn,
      action: 'openPopup',
      targetScreenRef: popup.id,
    });
    // Switch to DarkTheme visual option, then click BuyButton -> inherits Default transition!
    const sim = simulateFlowOp(nextProject, featId, ['SwitchDarkBtn', 'BuyButton']);
    expect(sim.activeAlternativeId).toBe(darkInspect.id);
    expect(sim.popupStack).toHaveLength(1);

    // 7. Schema introspection includes all 3 kinds & new batch ops
    const enums = getEnumsSchemaInfo();
    expect(enums.alternativeKind).toEqual(['state', 'visual', 'standalone']);
    const batchSchema = getBatchSchemaInfo();
    const ops = batchSchema.operations.map((o) => o.op);
    expect(ops).toContain('alt.convert');
    expect(ops).toContain('alt.override.set');
    expect(ops).toContain('alt.reskin');
    expect(ops).toContain('template.swap');

    // node set on linked alternative works cleanly
    const nextDarkContainer = resolveEditableContainer(nextProject, {
      screenRef: nextScreen.id,
      alternativeRef: 'DarkTheme',
    });
    const updated = updateNodeOp(nextProject, nextDarkContainer, 'Title', { active: false });
    expect(updated.active).toBe(false);
    expect(nextScreen.nodes[built.refs.title].active).toBe(true);

    // Verify creating a standalone alt from default works too
    const stand = addScreenAlternativeOp(nextProject, nextScreen.id, {
      name: 'Forked',
      kind: 'standalone',
      from: 'default',
    });
    expect(stand.kind).toBe('standalone');
    expect(Object.keys(stand.nodes ?? {}).length).toBe(Object.keys(nextScreen.nodes).length);

    // 8. Reparent, reorder, and template group/unpack guards on linked Visual Option & UI State
    const visualAlt = addScreenAlternativeOp(nextProject, nextScreen.id, {
      name: 'CompactSkin',
      kind: 'visual',
    });
    const visualC = resolveEditableContainer(nextProject, {
      screenRef: nextScreen.id,
      alternativeRef: visualAlt.id,
    });
    const extraDecor = addWidgetNodeOp(nextProject, visualC, {
      widget: 'Image',
      parentRef: 'root',
      name: 'ExtraGlow',
    });
    // Base node cannot be reparented, reordered, or grouped as template inside Visual Option
    expect(() =>
      reparentNodeOp(nextProject, visualC, 'Title', 'root')
    ).toThrow(/Visual Option/i);
    expect(() =>
      reorderNodeOp(nextProject, visualC, 'MainPanel', 'front')
    ).toThrow(/Visual Option/i);
    expect(() =>
      groupNodeAsTemplateOp(nextProject, visualC, 'MainPanel')
    ).toThrow(/Visual Option/i);
    expect(() =>
      unpackTemplateInstanceOp(nextProject, visualC, inst.id)
    ).toThrow(/Visual Option/i);

    // Extra node CAN be reparented and reordered inside Visual Option, persisting to extraNodes/extraNodeInsertionOrder
    reparentNodeOp(nextProject, visualC, extraDecor.rootNode.id, 'MainPanel', {
      index: 0,
      keepVisual: false,
    });
    expect(visualAlt.extraNodes?.[extraDecor.rootNode.id]?.parentId).toBe(built.refs.panel);
    reorderNodeOp(nextProject, visualC, extraDecor.rootNode.id, 'front');
    expect(visualAlt.extraNodeInsertionOrder?.[extraDecor.rootNode.id]).toBeGreaterThanOrEqual(1);

    // UI State reparent/reorder mutates shared base hierarchy cleanly
    const stateAlt = addScreenAlternativeOp(nextProject, nextScreen.id, {
      name: 'ErrorState',
      kind: 'state',
    });
    const stateC = resolveEditableContainer(nextProject, {
      screenRef: nextScreen.id,
      alternativeRef: stateAlt.id,
    });
    const banner = addWidgetNodeOp(nextProject, stateC, {
      widget: 'Image',
      parentRef: 'root',
      name: 'ErrorBanner',
    });
    reparentNodeOp(nextProject, stateC, banner.rootNode.id, 'MainPanel', {
      keepVisual: false,
    });
    expect(nextScreen.nodes[banner.rootNode.id].parentId).toBe(built.refs.panel);
    const reordered = reorderNodeOp(nextProject, stateC, banner.rootNode.id, 'back');
    expect(reordered.newIndex).toBe(0);
    expect(nextScreen.nodes[built.refs.panel].childrenIds[0]).toBe(banner.rootNode.id);

    // 9. addTreeFromDslOp on linked Visual Option resolves deferred @ref links into extraNodes
    const dslAdded = addTreeFromDslOp(nextProject, visualC, 'root', {
      name: 'DecorScroll',
      components: [{ type: 'ScrollRect', contentNodeId: '@decorContent' }],
      children: [{ ref: 'decorContent', name: 'DecorContent', widget: 'Empty' }],
    });
    const scrollExtra = visualAlt.extraNodes?.[dslAdded.rootIds[0]];
    const scrollComp = scrollExtra?.components.find((c) => c.type === 'ScrollRect') as
      | { contentNodeId?: string | null }
      | undefined;
    expect(scrollComp?.contentNodeId).toBe(dslAdded.refs.decorContent);

    // 10. Audit on a blank standalone alternative with its own distinct rootNodeId catches geometry issues with alt metadata
    const blankStand = addScreenAlternativeOp(nextProject, nextScreen.id, {
      name: 'BlankStandalone',
      kind: 'standalone',
      from: 'blank',
    });
    const blankC = resolveEditableContainer(nextProject, {
      screenRef: nextScreen.id,
      alternativeRef: blankStand.id,
    });
    addWidgetNodeOp(nextProject, blankC, {
      widget: 'Image',
      parentRef: 'root',
      name: 'OffscreenGraphic',
      position: { x: 5000, y: 0 },
      size: { x: 200, y: 200 },
    });
    const standAudit = auditProjectOp(nextProject, {
      screenRefs: [nextScreen.id],
      alternativeRef: blankStand.id,
    });
    const overflow = standAudit.issues.find(
      (i) => i.code === 'OUT_OF_CANVAS_BOUNDS' && i.nodePath?.includes('OffscreenGraphic')
    );
    expect(overflow).toBeDefined();
    expect(overflow?.alternativeId).toBe(blankStand.id);
    expect(overflow?.alternativeName).toBe('BlankStandalone');
  });
});
