import { describe, expect, it } from 'vitest';
import { createNode, UINode } from '@unity-ui-studio/schema';
import {
  buildCollapseAllState,
  buildExpandAllState,
  buildSubtreeCollapseState,
  computeHierarchyCollapseSummary,
  isHierarchyNodeCollapsed,
} from '../src/utils/hierarchyCollapse';

function makeNode(
  id: string,
  parentId: string | null,
  childrenIds: string[] = []
): UINode {
  const node = createNode(id, parentId, {}, [], id);
  node.childrenIds = childrenIds;
  return node;
}

describe('Hierarchy expand/collapse helpers', () => {
  const nestedNodes: Record<string, UINode> = {
    root: makeNode('root', null, ['header', 'body', 'leaf']),
    header: makeNode('header', 'root', ['title', 'badge']),
    title: makeNode('title', 'header'),
    badge: makeNode('badge', 'header', ['badgeText']),
    badgeText: makeNode('badgeText', 'badge'),
    body: makeNode('body', 'root', ['card']),
    card: makeNode('card', 'body', ['cardLabel']),
    cardLabel: makeNode('cardLabel', 'card'),
    leaf: makeNode('leaf', 'root'),
  };

  it('expands all nodes and collapses all nested containers while keeping root open', () => {
    const collapsed = buildCollapseAllState('root', nestedNodes);
    expect(collapsed.root).toBe(false);
    expect(collapsed.header).toBe(true);
    expect(collapsed.badge).toBe(true);
    expect(collapsed.body).toBe(true);
    expect(collapsed.card).toBe(true);
    expect(collapsed.leaf).toBeUndefined();

    const summaryCollapsed = computeHierarchyCollapseSummary(
      'root',
      nestedNodes,
      collapsed,
      false
    );
    expect(summaryCollapsed.hasCollapsibleNodes).toBe(true);
    expect(summaryCollapsed.allCollapsed).toBe(true);
    expect(summaryCollapsed.allExpanded).toBe(false);

    const expanded = buildExpandAllState(nestedNodes);
    const summaryExpanded = computeHierarchyCollapseSummary(
      'root',
      nestedNodes,
      expanded,
      false
    );
    expect(summaryExpanded.allExpanded).toBe(true);
    expect(summaryExpanded.allCollapsed).toBe(false);
  });

  it('handles flat root-only trees by collapsing/expanding the root itself', () => {
    const flatNodes: Record<string, UINode> = {
      root: makeNode('root', null, ['a', 'b']),
      a: makeNode('a', 'root'),
      b: makeNode('b', 'root'),
    };

    const collapsed = buildCollapseAllState('root', flatNodes);
    expect(collapsed.root).toBe(true);

    const summaryCollapsed = computeHierarchyCollapseSummary(
      'root',
      flatNodes,
      collapsed,
      false
    );
    expect(summaryCollapsed.hasCollapsibleNodes).toBe(true);
    expect(summaryCollapsed.allCollapsed).toBe(true);
    expect(summaryCollapsed.allExpanded).toBe(false);

    const expanded = buildExpandAllState(flatNodes);
    const summaryExpanded = computeHierarchyCollapseSummary(
      'root',
      flatNodes,
      expanded,
      false
    );
    expect(summaryExpanded.allExpanded).toBe(true);
    expect(summaryExpanded.allCollapsed).toBe(false);
  });

  it('handles empty leaf-only root trees with no collapsible nodes', () => {
    const leafRoot: Record<string, UINode> = {
      root: makeNode('root', null, []),
    };
    const summary = computeHierarchyCollapseSummary('root', leafRoot, {}, false);
    expect(summary.hasCollapsibleNodes).toBe(false);
    expect(summary.allExpanded).toBe(true);
    expect(summary.allCollapsed).toBe(true);
  });

  it('supports Alt+Click recursive subtree collapse and expand without affecting siblings', () => {
    const collapsedHeader = buildSubtreeCollapseState(
      {},
      'header',
      nestedNodes,
      true
    );
    expect(collapsedHeader.header).toBe(true);
    expect(collapsedHeader.badge).toBe(true);
    expect(collapsedHeader.body).toBeUndefined();
    expect(collapsedHeader.card).toBeUndefined();

    const expandedHeader = buildSubtreeCollapseState(
      collapsedHeader,
      'header',
      nestedNodes,
      false
    );
    expect(expandedHeader.header).toBe(false);
    expect(expandedHeader.badge).toBe(false);
  });

  it('respects large-hierarchy depth >= 2 auto-collapse default', () => {
    expect(isHierarchyNodeCollapsed('root', 0, {}, true)).toBe(false);
    expect(isHierarchyNodeCollapsed('header', 1, {}, true)).toBe(false);
    expect(isHierarchyNodeCollapsed('badge', 2, {}, true)).toBe(true);
    expect(isHierarchyNodeCollapsed('badge', 2, { badge: false }, true)).toBe(
      false
    );

    const largeSummary = computeHierarchyCollapseSummary(
      'root',
      nestedNodes,
      {},
      true
    );
    // badge & card (depth 2) are collapsed by default, while header & body (depth 1) are open
    expect(largeSummary.allExpanded).toBe(false);
    expect(largeSummary.allCollapsed).toBe(false);
  });
});
