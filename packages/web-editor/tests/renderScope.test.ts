import { describe, expect, it } from 'vitest';
import type { UINode } from '@unity-ui-studio/schema';
import { buildNodeRenderScope } from '../src/utils/renderScope';

function makeNode(
  id: string,
  parentId: string | null,
  childrenIds: string[] = []
): UINode {
  return {
    id,
    name: id,
    active: true,
    locked: false,
    parentId,
    childrenIds,
    rectTransform: {
      anchorMin: { x: 0.5, y: 0.5 },
      anchorMax: { x: 0.5, y: 0.5 },
      anchoredPosition: { x: 0, y: 0 },
      sizeDelta: { x: 100, y: 100 },
      pivot: { x: 0.5, y: 0.5 },
      rotation: 0,
      scale: { x: 1, y: 1 },
    },
    components: [],
  };
}

describe('buildNodeRenderScope', () => {
  const nodes: Record<string, UINode> = {
    root: makeNode('root', null, ['bg', 'panel', 'footer']),
    bg: makeNode('bg', 'root', []),
    panel: makeNode('panel', 'root', ['header', 'body']),
    header: makeNode('header', 'panel', ['title', 'icon']),
    title: makeNode('title', 'header', []),
    icon: makeNode('icon', 'header', []),
    body: makeNode('body', 'panel', ['btn']),
    btn: makeNode('btn', 'body', ['btnLabel']),
    btnLabel: makeNode('btnLabel', 'btn', []),
    footer: makeNode('footer', 'root', []),
  };

  it('includes target container + all descendants in paintIds, and ancestors only in traverseIds', () => {
    const scope = buildNodeRenderScope(['header'], nodes, 'root');
    expect(scope).not.toBeNull();
    expect(Array.from(scope!.paintIds).sort()).toEqual([
      'header',
      'icon',
      'title',
    ]);
    expect(Array.from(scope!.traverseIds).sort()).toEqual([
      'header',
      'icon',
      'panel',
      'root',
      'title',
    ]);
    // Unrelated siblings are excluded from both sets
    expect(scope!.traverseIds.has('bg')).toBe(false);
    expect(scope!.traverseIds.has('body')).toBe(false);
    expect(scope!.traverseIds.has('footer')).toBe(false);
  });

  it('handles multi-selection of disjoint branches', () => {
    const scope = buildNodeRenderScope(['icon', 'btn'], nodes, 'root');
    expect(scope).not.toBeNull();
    expect(Array.from(scope!.paintIds).sort()).toEqual([
      'btn',
      'btnLabel',
      'icon',
    ]);
    expect(Array.from(scope!.traverseIds).sort()).toEqual([
      'body',
      'btn',
      'btnLabel',
      'header',
      'icon',
      'panel',
      'root',
    ]);
    // Ancestors header & body are traversed for transforms/clipping, NOT painted
    expect(scope!.paintIds.has('header')).toBe(false);
    expect(scope!.paintIds.has('body')).toBe(false);
    expect(scope!.paintIds.has('panel')).toBe(false);
    expect(scope!.paintIds.has('title')).toBe(false);
  });

  it('handles nested selection (parent and child selected together) cleanly', () => {
    const scope = buildNodeRenderScope(['header', 'title'], nodes, 'root');
    expect(scope).not.toBeNull();
    expect(Array.from(scope!.paintIds).sort()).toEqual([
      'header',
      'icon',
      'title',
    ]);
  });

  it('returns null when no valid target node IDs match', () => {
    expect(buildNodeRenderScope(['missing_id'], nodes, 'root')).toBeNull();
    expect(buildNodeRenderScope([], nodes, 'root')).toBeNull();
  });
});
