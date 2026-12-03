import { describe, expect, it } from 'vitest';
import { createNode, UINode } from '@unity-ui-studio/schema';
import { resolvePointerTargetNodeId } from '../src/utils/canvasSelection';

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
});
