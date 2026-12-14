import { beforeEach, describe, expect, it } from 'vitest';
import { createBlankProject } from '@unity-ui-studio/schema';
import {
  computeCanvasMetrics,
  expandNodeTreeWithPrefabs,
  resolveTreeLayout,
} from '@unity-ui-studio/layout-engine';
import { useStudioStore } from '../src/store/useStudioStore';
import {
  clampPopoverToStage,
  computePinPlacement,
  countOpenComments,
  countOpenCommentsForNode,
  countProjectOpenComments,
  getCommentsForScreenView,
  hitTestNodeForComment,
  resolveCommentCanvasPoint,
} from '../src/utils/comments';

describe('Comments & Handoff Notes (utils + store)', () => {
  beforeEach(() => {
    const project = createBlankProject('Comments Test');
    const featId = project.featureOrder[0];
    const scrId = project.features[featId].screenIds[0];
    const rootId = project.screens[scrId].rootNodeId;
    useStudioStore.setState({
      project,
      past: [],
      future: [],
      mode: 'design',
      leftTab: 'features',
      activeFeatureId: featId,
      activeScreenId: scrId,
      activeAlternativeId: null,
      editingPrefabId: null,
      selectedNodeIds: [rootId],
      activeTool: 'select',
      showComments: true,
      showResolvedComments: false,
      activeCommentId: null,
      hoveredCommentId: null,
      commentAuthor: 'Gustavo',
    });
  });

  it('tracks element-anchored pins across moves and device resolution changes', () => {
    const store = useStudioStore.getState();
    const scrId = store.activeScreenId!;
    const btnId = store.addWidgetNode('Button', undefined, { x: 0, y: 0 })!;

    const computeLayoutForPreset = (width: number, height: number) => {
      const s = useStudioStore.getState();
      const sc = s.project.screens[scrId];
      const metrics = computeCanvasMetrics(s.project.canvasConfig, {
        x: width,
        y: height,
      });
      const exp = expandNodeTreeWithPrefabs(sc.rootNodeId, sc.nodes, s.project.prefabs);
      const lay = resolveTreeLayout(sc.rootNodeId, exp.nodes, {
        x: metrics.canvasWidth,
        y: metrics.canvasHeight,
      });
      return { metrics, exp, lay };
    };

    const { metrics: m1, lay: lay1 } = computeLayoutForPreset(1080, 2160);
    const btnRect1 = lay1[btnId];
    const topRightCssX = btnRect1.canvasBounds.maxX;
    const topRightCssY = m1.canvasHeight - btnRect1.canvasBounds.maxY;

    const placement = computePinPlacement({
      canvasCssX: topRightCssX,
      canvasCssY: topRightCssY,
      nodeId: btnId,
      layout: lay1,
      canvasWidth: m1.canvasWidth,
      canvasHeight: m1.canvasHeight,
    });
    expect(placement.position.x).toBeCloseTo(1, 3);
    expect(placement.position.y).toBeCloseTo(0, 3);

    const cmtId = useStudioStore.getState().addScreenComment({
      screenId: scrId,
      nodeId: btnId,
      nodeNameSnapshot: 'Button',
      position: placement.position,
      fallbackCanvasPosition: placement.fallbackCanvasPosition,
      category: 'spec',
      body: 'Follows button',
    })!;

    // Move the button by (+120, +80 Y-up) and switch to Landscape resolution
    useStudioStore.getState().updateNodeRectTransform(btnId, (rt) => ({
      ...rt,
      anchoredPosition: { x: 120, y: 80 },
    }));

    const { metrics: m2, lay: lay2 } = computeLayoutForPreset(1920, 1080);
    const comment = useStudioStore
      .getState()
      .project.screens[scrId].comments!.find((c) => c.id === cmtId)!;
    const resolved = resolveCommentCanvasPoint(
      comment,
      lay2,
      m2.canvasWidth,
      m2.canvasHeight
    );
    const btnRect2 = lay2[btnId];
    expect(resolved.anchoredToNode).toBe(true);
    expect(resolved.x).toBeCloseTo(btnRect2.canvasBounds.maxX, 1);
    expect(resolved.y).toBeCloseTo(m2.canvasHeight - btnRect2.canvasBounds.maxY, 1);
  });

  it('hit-tests top-most active node and skips inactive nodes and full-screen root', () => {
    const featId = useStudioStore.getState().activeFeatureId!;
    useStudioStore.getState().addScreenOrPopup(featId, 'BlankHitTestScreen', 'screen');
    const scrId = useStudioStore.getState().activeScreenId!;
    const backId = useStudioStore.getState().addWidgetNode('Image', undefined, { x: 0, y: 0 })!;
    const frontId = useStudioStore.getState().addWidgetNode('Image', undefined, { x: 0, y: 0 })!;

    const s1 = useStudioStore.getState();
    const sc1 = s1.project.screens[scrId];
    const metrics = computeCanvasMetrics(s1.project.canvasConfig, {
      x: 1080,
      y: 2160,
    });
    const lay1 = resolveTreeLayout(sc1.rootNodeId, sc1.nodes, {
      x: metrics.canvasWidth,
      y: metrics.canvasHeight,
    });

    // Center hits frontId (rendered later / on top)
    expect(
      hitTestNodeForComment({
        canvasCssX: metrics.canvasWidth / 2,
        canvasCssY: metrics.canvasHeight / 2,
        rootNodeId: sc1.rootNodeId,
        nodes: sc1.nodes,
        layout: lay1,
        canvasHeight: metrics.canvasHeight,
        skipRoot: true,
      })
    ).toBe(frontId);

    // Deactivating frontId falls through to backId
    useStudioStore.getState().updateNodeMeta(frontId, { active: false });
    const sc2 = useStudioStore.getState().project.screens[scrId];
    const lay2 = resolveTreeLayout(sc2.rootNodeId, sc2.nodes, {
      x: metrics.canvasWidth,
      y: metrics.canvasHeight,
    });
    expect(
      hitTestNodeForComment({
        canvasCssX: metrics.canvasWidth / 2,
        canvasCssY: metrics.canvasHeight / 2,
        rootNodeId: sc2.rootNodeId,
        nodes: sc2.nodes,
        layout: lay2,
        canvasHeight: metrics.canvasHeight,
        skipRoot: true,
      })
    ).toBe(backId);

    // Corner with no child returns null (pins to screen canvas)
    expect(
      hitTestNodeForComment({
        canvasCssX: 5,
        canvasCssY: 5,
        rootNodeId: sc2.rootNodeId,
        nodes: sc2.nodes,
        layout: lay2,
        canvasHeight: metrics.canvasHeight,
        skipRoot: true,
      })
    ).toBeNull();
  });

  it('supports full comment thread lifecycle (create, reply, edit, resolve, delete) with Undo/Redo', () => {
    const scrId = useStudioStore.getState().activeScreenId!;

    const id1 = useStudioStore.getState().addScreenComment({
      screenId: scrId,
      nodeId: null,
      position: { x: 0.3, y: 0.4 },
      category: 'fix',
      body: 'Fix header alignment',
    })!;
    expect(id1).toBeTruthy();

    const id2 = useStudioStore.getState().addScreenComment({
      screenId: scrId,
      nodeId: null,
      position: { x: 0.6, y: 0.2 },
      category: 'question',
      body: 'Need localization key?',
    })!;

    let sc = useStudioStore.getState().project.screens[scrId];
    expect(sc.comments).toHaveLength(2);
    expect(sc.comments![0].number).toBe(1);
    expect(sc.comments![0].author).toBe('Gustavo');
    expect(sc.comments![1].number).toBe(2);
    expect(countOpenComments(sc)).toBe(2);
    expect(countProjectOpenComments(useStudioStore.getState().project)).toBe(2);

    // Reply + edit reply + delete reply
    const repId = useStudioStore
      .getState()
      .addCommentReply(scrId, id1, 'On it!', 'Ana')!;
    expect(repId).toBeTruthy();
    useStudioStore.getState().updateCommentReply(scrId, id1, repId, 'Fixed in latest draft');
    sc = useStudioStore.getState().project.screens[scrId];
    expect(sc.comments![0].replies[0].body).toBe('Fixed in latest draft');
    expect(sc.comments![0].replies[0].author).toBe('Ana');
    expect(sc.comments![0].replies[0].updatedAt).toBeTruthy();

    // Resolve toggles count and auto-closes activeCommentId when showResolvedComments is false
    useStudioStore.getState().setActiveCommentId(id1);
    useStudioStore.getState().toggleResolveScreenComment(scrId, id1);
    sc = useStudioStore.getState().project.screens[scrId];
    expect(sc.comments![0].resolved).toBe(true);
    expect(countOpenComments(sc)).toBe(1);
    expect(useStudioStore.getState().activeCommentId).toBeNull();

    // Undo reopens comment
    useStudioStore.getState().undo();
    sc = useStudioStore.getState().project.screens[scrId];
    expect(sc.comments![0].resolved).toBe(false);

    // Delete comment #1 and verify monotonic numbering on next created comment (#3)
    useStudioStore.getState().deleteScreenComment(scrId, id1);
    const id3 = useStudioStore.getState().addScreenComment({
      screenId: scrId,
      nodeId: null,
      position: { x: 0.2, y: 0.2 },
      category: 'note',
      body: 'Third note',
    })!;
    sc = useStudioStore.getState().project.screens[scrId];
    expect(sc.comments!.find((c) => c.id === id3)!.number).toBe(3);

    // Focus comment jumps cleanly across screens
    const featId = useStudioStore.getState().activeFeatureId!;
    useStudioStore.getState().addScreenOrPopup(featId, 'SecondScreen', 'screen');
    const otherScreenId = Object.keys(useStudioStore.getState().project.screens).find(
      (id) => id !== scrId
    )!;
    useStudioStore.getState().selectScreen(otherScreenId);
    expect(useStudioStore.getState().activeScreenId).toBe(otherScreenId);

    useStudioStore.getState().focusComment(scrId, id2);
    expect(useStudioStore.getState().activeScreenId).toBe(scrId);
    expect(useStudioStore.getState().activeCommentId).toBe(id2);
    expect(useStudioStore.getState().showComments).toBe(true);
  });

  it('gracefully detaches comments when their anchored node is deleted and restores on Undo', () => {
    const scrId = useStudioStore.getState().activeScreenId!;
    const nodeId = useStudioStore.getState().addWidgetNode('Button', undefined, {
      x: 50,
      y: -30,
    })!;
    useStudioStore.getState().updateNodeMeta(nodeId, { name: 'PurchaseCTA' });

    const cmtId = useStudioStore.getState().addScreenComment({
      screenId: scrId,
      nodeId,
      nodeNameSnapshot: 'PurchaseCTA',
      position: { x: 1, y: 0 },
      fallbackCanvasPosition: { x: 0.7, y: 0.6 },
      category: 'spec',
      body: 'Play coin sound',
    })!;

    let sc = useStudioStore.getState().project.screens[scrId];
    expect(countOpenCommentsForNode(sc, null, nodeId)).toBe(1);

    // Delete the anchored node -> comment stays on screen as detached with snapshot preserved
    useStudioStore.getState().deleteNodes([nodeId]);
    sc = useStudioStore.getState().project.screens[scrId];
    const detached = sc.comments!.find((c) => c.id === cmtId)!;
    expect(detached).toBeDefined();
    expect(detached.nodeId).toBeNull();
    expect(detached.nodeNameSnapshot).toBe('PurchaseCTA');
    expect(detached.position.x).toBeGreaterThanOrEqual(0);
    expect(detached.position.x).toBeLessThanOrEqual(1);

    // Undo restores both the node and the comment's anchor
    useStudioStore.getState().undo();
    sc = useStudioStore.getState().project.screens[scrId];
    expect(sc.nodes[nodeId]).toBeDefined();
    expect(sc.comments!.find((c) => c.id === cmtId)!.nodeId).toBe(nodeId);
  });

  it('swaps comments on promoteAlternativeToDefault and cleans up on deleteScreenAlternative', () => {
    const scrId = useStudioStore.getState().activeScreenId!;

    const defaultCmtId = useStudioStore.getState().addScreenComment({
      screenId: scrId,
      alternativeId: null,
      nodeId: null,
      position: { x: 0.2, y: 0.2 },
      category: 'note',
      body: 'Default view note',
    })!;

    const altId = useStudioStore
      .getState()
      .addScreenAlternative(scrId, 'Empty State', 'state', 'current')!;

    const altCmtId = useStudioStore.getState().addScreenComment({
      screenId: scrId,
      alternativeId: altId,
      nodeId: null,
      position: { x: 0.5, y: 0.5 },
      category: 'spec',
      body: 'Empty state note',
    })!;

    let sc = useStudioStore.getState().project.screens[scrId];
    expect(getCommentsForScreenView(sc, null).map((c) => c.id)).toEqual([defaultCmtId]);
    expect(getCommentsForScreenView(sc, altId).map((c) => c.id)).toEqual([altCmtId]);

    // Promote alternative -> comments swap views cleanly
    useStudioStore.getState().promoteAlternativeToDefault(scrId, altId);
    sc = useStudioStore.getState().project.screens[scrId];
    expect(getCommentsForScreenView(sc, null).map((c) => c.id)).toEqual([altCmtId]);
    expect(getCommentsForScreenView(sc, altId).map((c) => c.id)).toEqual([defaultCmtId]);

    // Delete alternative -> removes only comments belonging to that alternative
    useStudioStore.getState().deleteScreenAlternative(scrId, altId);
    sc = useStudioStore.getState().project.screens[scrId];
    expect(sc.comments!.map((c) => c.id)).toEqual([altCmtId]);
  });

  it('remaps comments anchored to template instance children when unpacking a template', () => {
    const scrId = useStudioStore.getState().activeScreenId!;
    const btnId = useStudioStore.getState().addWidgetNode('Button', undefined, {
      x: 0,
      y: 0,
    })!;
    // Convert the Button (with its Text child) into a reusable Template instance
    useStudioStore.getState().groupNodeAsPrefab(btnId, 'ActionButtonTpl');

    const s1 = useStudioStore.getState();
    const sc1 = s1.project.screens[scrId];
    const expanded = expandNodeTreeWithPrefabs(
      sc1.rootNodeId,
      sc1.nodes,
      s1.project.prefabs
    );
    const expandedChildId = Object.keys(expanded.nodes).find((id) =>
      id.startsWith(`${btnId}::`)
    )!;
    expect(expandedChildId).toBeTruthy();

    const cmtId = useStudioStore.getState().addScreenComment({
      screenId: scrId,
      nodeId: expandedChildId,
      nodeNameSnapshot: expanded.nodes[expandedChildId].name,
      position: { x: 0.5, y: 0.5 },
      category: 'spec',
      body: 'Use bold TMP preset',
    })!;

    useStudioStore.getState().unpackPrefabInstance(btnId);

    const sc2 = useStudioStore.getState().project.screens[scrId];
    const remapped = sc2.comments!.find((c) => c.id === cmtId)!;
    expect(remapped.nodeId).toBeTruthy();
    expect(remapped.nodeId).not.toBe(expandedChildId);
    expect(sc2.nodes[remapped.nodeId!]).toBeDefined();
  });

  it('clamps floating thread popover inside stage bounds', () => {
    const rightEdge = clampPopoverToStage({
      anchorX: 790,
      anchorY: 590,
      popoverWidth: 328,
      popoverHeight: 410,
      stageWidth: 800,
      stageHeight: 600,
    });
    expect(rightEdge.left).toBeGreaterThanOrEqual(12);
    expect(rightEdge.left + 328).toBeLessThanOrEqual(800 - 12);
    expect(rightEdge.top).toBeGreaterThanOrEqual(12);
    expect(rightEdge.top + 410).toBeLessThanOrEqual(600 - 12);
  });
});
