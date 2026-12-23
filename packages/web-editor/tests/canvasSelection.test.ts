import { describe, expect, it } from 'vitest';
import { createNode, UINode } from '@unity-ui-studio/schema';
import { resolveTreeLayout } from '@unity-ui-studio/layout-engine';
import {
  isNodeEffectivelyLocked,
  resolvePointerTargetNodeId,
} from '../src/utils/canvasSelection';
import { hitTestNodesAtCanvasPoint } from '../src/utils/contextMenuHelpers';
import { resolveNudgeTargets } from '../src/utils/nodeNudge';

function buildHierarchy(): Record<string, UINode> {
  const root = createNode('ScreenRoot', null, {}, [], 'root');
  const card = createNode('CardParent', 'root', {}, [], 'card');
  const bg = createNode('CardBG', 'card', {}, [], 'bg');
  const btn = createNode('ActionBtn', 'card', {}, [], 'btn');
  const label = createNode('BtnLabel', 'btn', {}, [], 'label');
  const other = createNode('OtherPanel', 'root', {}, [], 'other');

  root.childrenIds = ['card', 'other'];
  card.childrenIds = ['bg', 'btn'];
  btn.childrenIds = ['label'];

  return { root, card, bg, btn, label, other };
}

describe('resolvePointerTargetNodeId (parent drag preservation)', () => {
  it('keeps selected parent when dragging over any direct or nested child', () => {
    const nodes = buildHierarchy();
    // Parent 'card' is selected -> clicking 'bg' or deeply nested 'label' stays on 'card'
    expect(
      resolvePointerTargetNodeId({
        clickedId: 'bg',
        selectedNodeIds: ['card'],
        nodes,
        instanceOwnership: {},
        editableRootId: 'root',
      })
    ).toBe('card');

    expect(
      resolvePointerTargetNodeId({
        clickedId: 'label',
        selectedNodeIds: ['card'],
        nodes,
        instanceOwnership: {},
        editableRootId: 'root',
      })
    ).toBe('card');
  });

  it('allows deep-selecting a child with Ctrl/Cmd+Click even when parent is selected', () => {
    const nodes = buildHierarchy();
    expect(
      resolvePointerTargetNodeId({
        clickedId: 'label',
        selectedNodeIds: ['card'],
        nodes,
        instanceOwnership: {},
        editableRootId: 'root',
        deepSelect: true,
      })
    ).toBe('label');
  });

  it('selects unrelated sibling normally when clicking outside selected parent', () => {
    const nodes = buildHierarchy();
    expect(
      resolvePointerTargetNodeId({
        clickedId: 'other',
        selectedNodeIds: ['card'],
        nodes,
        instanceOwnership: {},
        editableRootId: 'root',
      })
    ).toBe('other');
  });

  it('does not trap clicks on children when only the editableRootId is selected', () => {
    const nodes = buildHierarchy();
    expect(
      resolvePointerTargetNodeId({
        clickedId: 'bg',
        selectedNodeIds: ['root'],
        nodes,
        instanceOwnership: {},
        editableRootId: 'root',
      })
    ).toBe('bg');
  });

  it('preserves Prefab Instance root selection when clicking inside an unselected prefab', () => {
    const nodes = buildHierarchy();
    expect(
      resolvePointerTargetNodeId({
        clickedId: 'label',
        selectedNodeIds: ['root'],
        nodes,
        instanceOwnership: {
          btn: { instanceRootId: 'btn', isInstanceRoot: true },
          label: { instanceRootId: 'btn', isInstanceRoot: false },
        },
        editableRootId: 'root',
      })
    ).toBe('btn');
  });

  it('prevents selecting locked nodes or descendants of locked ancestors via Canvas', () => {
    const nodes = buildHierarchy();
    nodes.card.locked = true;

    expect(isNodeEffectivelyLocked('card', nodes)).toBe(true);
    expect(isNodeEffectivelyLocked('bg', nodes)).toBe(true);
    expect(isNodeEffectivelyLocked('label', nodes)).toBe(true);
    expect(isNodeEffectivelyLocked('other', nodes)).toBe(false);

    // Clicking a locked node or any of its children returns null on Canvas
    expect(
      resolvePointerTargetNodeId({
        clickedId: 'card',
        selectedNodeIds: [],
        nodes,
        instanceOwnership: {},
        editableRootId: 'root',
      })
    ).toBeNull();

    expect(
      resolvePointerTargetNodeId({
        clickedId: 'label',
        selectedNodeIds: [],
        nodes,
        instanceOwnership: {},
        editableRootId: 'root',
        deepSelect: true,
      })
    ).toBeNull();

    // Unlocked sibling remains selectable normally
    expect(
      resolvePointerTargetNodeId({
        clickedId: 'other',
        selectedNodeIds: [],
        nodes,
        instanceOwnership: {},
        editableRootId: 'root',
      })
    ).toBe('other');
  });

  it('skips locked overlapping layers in hitTestNodesAtCanvasPoint when skipLocked=true', () => {
    const root = createNode(
      'Root',
      null,
      {
        anchorMin: { x: 0, y: 0 },
        anchorMax: { x: 1, y: 1 },
        anchoredPosition: { x: 0, y: 0 },
        sizeDelta: { x: 0, y: 0 },
        pivot: { x: 0.5, y: 0.5 },
      },
      [],
      'root'
    );
    const backUnlocked = createNode(
      'BackUnlocked',
      'root',
      {
        anchorMin: { x: 0.5, y: 0.5 },
        anchorMax: { x: 0.5, y: 0.5 },
        anchoredPosition: { x: 0, y: 0 },
        sizeDelta: { x: 200, y: 200 },
        pivot: { x: 0.5, y: 0.5 },
      },
      [],
      'back'
    );
    const frontLocked = createNode(
      'FrontLocked',
      'root',
      {
        anchorMin: { x: 0.5, y: 0.5 },
        anchorMax: { x: 0.5, y: 0.5 },
        anchoredPosition: { x: 0, y: 0 },
        sizeDelta: { x: 200, y: 200 },
        pivot: { x: 0.5, y: 0.5 },
      },
      [],
      'front'
    );
    frontLocked.locked = true;
    const frontChild = createNode(
      'FrontLockedChild',
      'front',
      {
        anchorMin: { x: 0.5, y: 0.5 },
        anchorMax: { x: 0.5, y: 0.5 },
        anchoredPosition: { x: 0, y: 0 },
        sizeDelta: { x: 100, y: 100 },
        pivot: { x: 0.5, y: 0.5 },
      },
      [],
      'frontChild'
    );
    root.childrenIds = ['back', 'front'];
    frontLocked.childrenIds = ['frontChild'];

    const nodes = { root, back: backUnlocked, front: frontLocked, frontChild };
    const layout = resolveTreeLayout('root', nodes, { x: 1000, y: 1000 });

    const hits = hitTestNodesAtCanvasPoint({
      canvasCssX: 500,
      canvasCssY: 500,
      rootNodeId: 'root',
      nodes,
      layout,
      canvasHeight: 1000,
      skipRoot: true,
      skipLocked: true,
    });
    expect(hits).toEqual(['back']);

    // Arrow-key nudging also respects inherited ancestor lock
    const nudgeTargets = resolveNudgeTargets({
      selectedNodeIds: ['front', 'frontChild', 'back'],
      nodes,
      layout,
      editableRootId: 'root',
      isFullScreenLocked: true,
      dx: 10,
      dy: 0,
    });
    expect(nudgeTargets.map((t) => t.nodeId)).toEqual(['back']);
  });
});
