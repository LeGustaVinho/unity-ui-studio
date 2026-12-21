import { beforeEach, describe, expect, it } from 'vitest';
import { createBlankProject } from '@unity-ui-studio/schema';
import { computeHierarchyRangeSelection } from '../src/utils/hierarchySelection';
import { useStudioStore } from '../src/store/useStudioStore';

describe('Windows/Unity-style Shift+Click Hierarchy Range Selection', () => {
  const ordered = [
    'root',
    'aura',
    'photo',
    'lower_fade',
    'frame',
    'gold_corners',
    'slot1',
  ];

  it('selects inclusive range downwards (anchor -> target) and keeps anchor stable', () => {
    const first = computeHierarchyRangeSelection({
      orderedIds: ordered,
      currentSelectedIds: ['aura'],
      anchorId: 'aura',
      targetId: 'gold_corners',
    });
    expect(first.selectedIds).toEqual([
      'aura',
      'photo',
      'lower_fade',
      'frame',
      'gold_corners',
    ]);
    expect(first.anchorId).toBe('aura');

    // Second Shift+Click shrinks range back to lower_fade pivoting from original anchor 'aura'
    const second = computeHierarchyRangeSelection({
      orderedIds: ordered,
      currentSelectedIds: first.selectedIds,
      anchorId: first.anchorId,
      targetId: 'lower_fade',
    });
    expect(second.selectedIds).toEqual(['aura', 'photo', 'lower_fade']);
    expect(second.anchorId).toBe('aura');
  });

  it('selects inclusive range upwards (higher index anchor -> lower index target)', () => {
    const res = computeHierarchyRangeSelection({
      orderedIds: ordered,
      currentSelectedIds: ['gold_corners'],
      anchorId: 'gold_corners',
      targetId: 'photo',
    });
    expect(res.selectedIds).toEqual([
      'photo',
      'lower_fade',
      'frame',
      'gold_corners',
    ]);
    expect(res.anchorId).toBe('gold_corners');
  });

  it('supports Ctrl/Cmd+Shift+Click additive range union', () => {
    const res = computeHierarchyRangeSelection({
      orderedIds: ordered,
      currentSelectedIds: ['root', 'frame'],
      anchorId: 'frame',
      targetId: 'slot1',
      additive: true,
    });
    expect(res.selectedIds).toEqual(['root', 'frame', 'gold_corners', 'slot1']);
    expect(res.anchorId).toBe('frame');
  });

  it('falls back cleanly when anchor is collapsed or filtered out', () => {
    const res = computeHierarchyRangeSelection({
      orderedIds: ['root', 'aura', 'frame'],
      currentSelectedIds: ['aura'],
      anchorId: 'hidden_node',
      targetId: 'frame',
    });
    expect(res.selectedIds).toEqual(['aura', 'frame']);
    expect(res.anchorId).toBe('aura');
  });

  it('tracks nodeSelectionAnchorId properly in useStudioStore.selectNodes', () => {
    const project = createBlankProject('Anchor Test');
    const featId = project.featureOrder[0];
    const scrId = project.features[featId].screenIds[0];
    const rootId = project.screens[scrId].rootNodeId;
    useStudioStore.setState({
      project,
      activeFeatureId: featId,
      activeScreenId: scrId,
      activeAlternativeId: null,
      editingPrefabId: null,
      selectedNodeIds: [rootId],
      nodeSelectionAnchorId: rootId,
    });

    const a = useStudioStore.getState().addWidgetNode('Image', rootId)!;
    const b = useStudioStore.getState().addWidgetNode('Image', rootId)!;
    const c = useStudioStore.getState().addWidgetNode('Image', rootId)!;

    useStudioStore.getState().selectNodes([a]);
    expect(useStudioStore.getState().nodeSelectionAnchorId).toBe(a);

    // Shift+Click range preserves anchor 'a'
    useStudioStore
      .getState()
      .selectNodes([a, b, c], { anchorId: a, preserveAnchor: true });
    expect(useStudioStore.getState().selectedNodeIds).toEqual([a, b, c]);
    expect(useStudioStore.getState().nodeSelectionAnchorId).toBe(a);

    // Deselect clears anchor
    useStudioStore.getState().selectNodes([]);
    expect(useStudioStore.getState().nodeSelectionAnchorId).toBeNull();
  });
});
