import { beforeEach, describe, expect, it } from 'vitest';
import {
  createBlankProject,
  createScreenDocument,
  type ScreenDocument,
  type ScreenTransition,
} from '@unity-ui-studio/schema';
import {
  computeFlowAutoArrangeLayout,
  detectFlowOverlaps,
  estimateFlowNodeSize,
  type FlowRectBox,
} from '../src/utils/flowAutoArrange';
import { useStudioStore } from '../src/store/useStudioStore';

function makeScreen(
  id: string,
  featureId: string,
  name: string,
  kind: 'screen' | 'popup' = 'screen',
  altCount = 0
): ScreenDocument {
  const sc = createScreenDocument(featureId, name, kind, { x: 0, y: 0 });
  sc.id = id;
  if (altCount > 0) {
    sc.alternatives = {};
    sc.alternativeOrder = [];
    for (let i = 0; i < altCount; i++) {
      const altId = `${id}_alt_${i}`;
      sc.alternatives[altId] = {
        id: altId,
        name: `Alt ${i + 1}`,
        kind: i % 2 === 0 ? 'state' : 'visual',
        rootNodeId: sc.rootNodeId,
        nodes: sc.nodes,
      };
      sc.alternativeOrder.push(altId);
    }
  }
  return sc;
}

function makeTransition(
  id: string,
  sourceScreenId: string,
  targetScreenId: string,
  opts?: {
    action?: 'openScreen' | 'openPopup';
    targetAlternativeId?: string;
    sourceAlternativeId?: string;
  }
): ScreenTransition {
  return {
    id,
    sourceScreenId,
    sourceButtonNodeId: `btn_${id}`,
    action: opts?.action ?? 'openScreen',
    targetScreenId,
    targetAlternativeId: opts?.targetAlternativeId,
    sourceAlternativeId: opts?.sourceAlternativeId,
  };
}

describe('Flow Auto-Arrange (Sugiyama crossing minimization & zero-overlap)', () => {
  it('eliminates crossings in a scrambled bipartite graph (A->D, B->C)', () => {
    const featId = 'feat_1';
    const a = makeScreen('A', featId, 'Screen A');
    const b = makeScreen('B', featId, 'Screen B');
    const c = makeScreen('C', featId, 'Screen C');
    const d = makeScreen('D', featId, 'Screen D');

    // Scrambled initial screen order: A, B in layer 0; C, D in layer 1;
    // Edges A -> D and B -> C would cross if C stays above D.
    const screens = [a, b, c, d];
    const transitions = [
      makeTransition('t1', 'A', 'D'),
      makeTransition('t2', 'B', 'C'),
    ];
    const features = {
      [featId]: {
        id: featId,
        name: 'Core',
        color: '#3b82f6',
        screenIds: ['A', 'B', 'C', 'D'],
        entryScreenId: 'A',
      },
    };

    const pos = computeFlowAutoArrangeLayout({
      screens,
      transitions,
      features,
      featureOrder: [featId],
      flowViewMode: 'view',
    });

    // A & B in column 0, C & D in column 1 (to the right)
    expect(pos.D.x).toBeGreaterThan(pos.A.x);
    expect(pos.C.x).toBeGreaterThan(pos.B.x);

    // Zero crossing condition: (A.y - B.y) and (D.y - C.y) must have the SAME sign!
    const leftSign = Math.sign(pos.A.y - pos.B.y);
    const rightSign = Math.sign(pos.D.y - pos.C.y);
    expect(leftSign).not.toBe(0);
    expect(leftSign).toBe(rightSign);

    const rects: FlowRectBox[] = screens.map((sc) => {
      const sz = estimateFlowNodeSize(sc, { flowViewMode: 'view' });
      return { id: sc.id, x: pos[sc.id].x, y: pos[sc.id].y, ...sz };
    });
    expect(detectFlowOverlaps(rects)).toEqual([]);
  });

  it('aligns target screens vertically with the source button vertical order', () => {
    const featId = 'feat_1';
    const home = makeScreen('home', featId, 'Home');
    const shop = makeScreen('shop', featId, 'Shop');
    const settings = makeScreen('settings', featId, 'Settings');
    const profile = makeScreen('profile', featId, 'Profile');

    // Registration order puts profile first, settings second, shop third,
    // while button vertical positions are: top -> shop, middle -> settings, bottom -> profile.
    const screens = [home, profile, settings, shop];
    const transitions = [
      makeTransition('t_shop', 'home', 'shop'),
      makeTransition('t_settings', 'home', 'settings'),
      makeTransition('t_profile', 'home', 'profile'),
    ];
    const features = {
      [featId]: {
        id: featId,
        name: 'Main',
        color: '#3b82f6',
        screenIds: ['home', 'profile', 'settings', 'shop'],
        entryScreenId: 'home',
      },
    };

    const pos = computeFlowAutoArrangeLayout({
      screens,
      transitions,
      features,
      featureOrder: [featId],
      flowViewMode: 'view',
      sourceButtonOrderByTransition: {
        t_shop: 0.15,
        t_settings: 0.5,
        t_profile: 0.85,
      },
    });

    expect(pos.shop.y).toBeLessThan(pos.settings.y);
    expect(pos.settings.y).toBeLessThan(pos.profile.y);
  });

  it('guarantees zero overlaps across tall heterogeneous screens, popups, cycles, and alternatives in both edit and view modes', () => {
    const featId = 'feat_1';
    const lobby = makeScreen('lobby', featId, 'Lobby', 'screen', 3);
    const shop = makeScreen('shop', featId, 'Shop', 'screen', 2);
    const buyPopup = makeScreen('buyPopup', featId, 'Buy Popup', 'popup', 2);
    const inv = makeScreen('inv', featId, 'Inventory', 'screen', 1);
    const itemPopup = makeScreen('itemPopup', featId, 'Item Popup', 'popup', 0);
    const settings = makeScreen('settings', featId, 'Settings', 'screen', 0);
    const isolatedA = makeScreen('isoA', featId, 'Draft A', 'screen', 1);
    const isolatedB = makeScreen('isoB', featId, 'Draft B', 'popup', 0);

    const screens = [
      lobby,
      shop,
      buyPopup,
      inv,
      itemPopup,
      settings,
      isolatedA,
      isolatedB,
    ];
    const transitions = [
      makeTransition('t1', 'lobby', 'shop', { targetAlternativeId: 'shop_alt_0' }),
      makeTransition('t2', 'lobby', 'inv'),
      makeTransition('t3', 'lobby', 'settings'),
      makeTransition('t4', 'shop', 'buyPopup', {
        action: 'openPopup',
        targetAlternativeId: 'buyPopup_alt_1',
      }),
      // Cycle back to lobby
      makeTransition('t5', 'shop', 'lobby'),
      makeTransition('t6', 'inv', 'itemPopup', { action: 'openPopup' }),
      // Long edge skipping a layer
      makeTransition('t7', 'lobby', 'buyPopup', { action: 'openPopup' }),
      // Self-transition to alternative (must be ignored by layering without error)
      makeTransition('t8', 'lobby', 'lobby', { targetAlternativeId: 'lobby_alt_0' }),
    ];

    const features = {
      [featId]: {
        id: featId,
        name: 'Game',
        color: '#3b82f6',
        screenIds: screens.map((s) => s.id),
        entryScreenId: 'lobby',
      },
    };

    const buttonCountByScreen: Record<string, number> = {
      lobby: 10,
      shop: 7,
      buyPopup: 4,
      inv: 6,
      itemPopup: 2,
      settings: 8,
      isoA: 5,
      isoB: 3,
    };

    for (const flowViewMode of ['view', 'edit'] as const) {
      const pos = computeFlowAutoArrangeLayout({
        screens,
        transitions,
        features,
        featureOrder: [featId],
        flowViewMode,
        buttonCountByScreen,
      });

      // Entry screen should stay in the leftmost column of the main flow
      expect(pos.lobby.x).toBeLessThan(pos.shop.x);
      expect(pos.lobby.x).toBeLessThan(pos.inv.x);
      expect(pos.shop.x).toBeLessThan(pos.buyPopup.x);

      const rects: FlowRectBox[] = screens.map((sc) => {
        const sz = estimateFlowNodeSize(sc, {
          flowViewMode,
          buttonCount: buttonCountByScreen[sc.id],
        });
        expect(Number.isFinite(pos[sc.id].x)).toBe(true);
        expect(Number.isFinite(pos[sc.id].y)).toBe(true);
        return {
          id: sc.id,
          x: pos[sc.id].x,
          y: pos[sc.id].y,
          width: sz.width,
          height: sz.height,
        };
      });

      // Zero overlaps even with a generous 40px safety gap
      expect(detectFlowOverlaps(rects, 40, 40)).toEqual([]);
    }
  });
});

describe('Flow View/Edit Mode & atomic batch flow position store actions', () => {
  beforeEach(() => {
    const project = createBlankProject('Flow Mode Test');
    const featId = project.featureOrder[0];
    const scrId = project.features[featId].screenIds[0];
    useStudioStore.setState({
      project,
      past: [],
      future: [],
      mode: 'flow',
      flowViewMode: 'view',
      activeFeatureId: featId,
      activeScreenId: scrId,
      selectedScreenIds: [scrId],
    });
  });

  it('toggles flowViewMode between view and edit cleanly', () => {
    expect(useStudioStore.getState().flowViewMode).toBe('view');
    useStudioStore.getState().setFlowViewMode('edit');
    expect(useStudioStore.getState().flowViewMode).toBe('edit');
    useStudioStore.getState().setFlowViewMode('view');
    expect(useStudioStore.getState().flowViewMode).toBe('view');
  });

  it('applies batch updateScreenFlowPositions in a single undoable step', () => {
    const store = useStudioStore.getState();
    const featId = store.project.featureOrder[0];
    const s1 = store.project.features[featId].screenIds[0];
    store.addScreenOrPopup(featId, 'Shop', 'screen');
    const s2 = useStudioStore.getState().activeScreenId!;

    const beforeS1 = { ...useStudioStore.getState().project.screens[s1].flowPosition };
    const beforeS2 = { ...useStudioStore.getState().project.screens[s2].flowPosition };
    const pastBefore = useStudioStore.getState().past.length;

    useStudioStore.getState().updateScreenFlowPositions({
      [s1]: { x: 100.4, y: 200.6 },
      [s2]: { x: 520.2, y: 200.1 },
    });

    const after = useStudioStore.getState();
    expect(after.past.length).toBe(pastBefore + 1);
    expect(after.project.screens[s1].flowPosition).toEqual({ x: 100, y: 201 });
    expect(after.project.screens[s2].flowPosition).toEqual({ x: 520, y: 200 });

    // Single undo restores both screens
    useStudioStore.getState().undo();
    const afterUndo = useStudioStore.getState();
    expect(afterUndo.project.screens[s1].flowPosition).toEqual(beforeS1);
    expect(afterUndo.project.screens[s2].flowPosition).toEqual(beforeS2);
  });
});
