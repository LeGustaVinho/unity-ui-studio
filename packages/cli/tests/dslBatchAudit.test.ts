import { describe, expect, it } from 'vitest';
import { createStarterProject, validateProject } from '@unity-ui-studio/schema';
import {
  auditProjectOp,
  buildScreenFromDslOp,
  executeBatchOps,
  resolveEditableContainer,
  setComponentOp,
} from '@unity-ui-studio/cli';

describe('declarative DSL, transactional batch, and multi-device audit', () => {
  it('builds a complete popup from declarative DSL with hex colors, widgets, @refs, and transitions', () => {
    const proj = createStarterProject('DSL Test');

    const res = buildScreenFromDslOp(proj, {
      name: 'RewardPopup',
      feature: 'Monster Market',
      kind: 'popup',
      popupOptions: {
        backdropColor: '#000000B3',
        closeOnBackdropClick: true,
        previewBackdropScreen: 'ShopMainScreen',
      },
      children: [
        {
          ref: 'card',
          name: 'Card',
          anchor: 'middle-center',
          size: [840, 560],
          components: [
            { type: 'Image', color: '#1E293B' },
            {
              type: 'VerticalLayoutGroup',
              padding: [40, 40, 40, 40],
              spacing: 24,
              childAlignment: 'MiddleCenter',
              childControlWidth: true,
              childForceExpandWidth: true,
            },
          ],
          children: [
            {
              name: 'Title',
              components: [
                {
                  type: 'TMP_Text',
                  text: '<b>Reward Unlocked!</b>',
                  fontSize: 48,
                  color: '#FACC15',
                },
                { type: 'LayoutElement', preferredHeight: 72 },
              ],
            },
            {
              ref: 'claimBtn',
              widget: 'Button',
              name: 'ClaimButton',
              size: [420, 96],
              overrides: {
                color: '#22C55E',
                label: 'Claim 500 Gold',
                labelFontSize: 34,
              },
              transition: { action: 'closePopup' },
            },
          ],
        },
      ],
    });

    expect(res.screen.kind).toBe('popup');
    expect(res.createdNodeIds.length).toBeGreaterThanOrEqual(4);
    expect(res.refs.claimBtn).toBeTruthy();
    expect(res.createdTransitionIds).toHaveLength(1);
    expect(validateProject(proj).success).toBe(true);
  });

  it('executes batch operations atomically and rolls back on failure', () => {
    const proj = createStarterProject('Batch Test');
    const beforeCount = Object.keys(proj.screens).length;

    const okRes = executeBatchOps(proj, [
      { op: 'screen.create', feature: 'Monster Market', name: 'BatchScreen', kind: 'screen' },
      { op: 'node.add', screen: 'BatchScreen', widget: 'Button', name: 'GoBtn', size: [300, 80] },
      { op: 'flow.connect', screen: 'BatchScreen', button: 'GoBtn', action: 'goBack' },
    ]);
    expect(okRes.stepCount).toBe(3);
    expect(Object.keys(okRes.project.screens).length).toBe(beforeCount + 1);

    // Failing step must NOT mutate source project
    expect(() =>
      executeBatchOps(proj, [
        { op: 'screen.create', feature: 'Monster Market', name: 'TempScreen' },
        { op: 'node.delete', screen: 'TempScreen', node: 'NonExistentNode' },
      ])
    ).toThrow(/rolled back/i);
    expect(Object.keys(proj.screens).length).toBe(beforeCount);
  });

  it('audits broken refs, out-of-bounds nodes, and overlapping sibling buttons across multiple devices', () => {
    const proj = createStarterProject('Audit Test');
    buildScreenFromDslOp(proj, {
      name: 'BuggyScreen',
      feature: 'Monster Market',
      kind: 'screen',
      children: [
        {
          name: 'OffscreenBanner',
          anchor: 'top-left',
          pos: [-500, 200],
          size: [400, 100],
          components: [{ type: 'Image', color: '#FF0000' }],
        },
        {
          widget: 'Button',
          name: 'BtnA',
          anchor: 'middle-center',
          pos: [0, 0],
          size: [300, 100],
        },
        {
          widget: 'Button',
          name: 'BtnB',
          anchor: 'middle-center',
          pos: [10, 0],
          size: [300, 100],
        },
      ],
    });

    // Inject a broken sprite reference directly
    const c = resolveEditableContainer(proj, { screenRef: 'BuggyScreen' });
    const img = c.nodes[c.rootNodeId].childrenIds[0];
    setComponentOp(proj, c, img, 'Image', {});
    (c.nodes[img].components[0] as { spriteId: string | null }).spriteId =
      'spr_missing_123';

    const report = auditProjectOp(proj, {
      screenRefs: ['BuggyScreen'],
      deviceRefs: ['mobile-tall', 'iphone-se'],
    });
    expect(report.ok).toBe(false);
    expect(report.issues.some((i) => i.code === 'MISSING_SPRITE_REF')).toBe(true);
    expect(report.issues.some((i) => i.code === 'OUT_OF_CANVAS_BOUNDS')).toBe(true);
    expect(report.issues.some((i) => i.code === 'OVERLAPPING_BUTTONS')).toBe(true);
  });
});
