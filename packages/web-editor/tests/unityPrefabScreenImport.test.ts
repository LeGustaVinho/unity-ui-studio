import { beforeEach, describe, expect, it } from 'vitest';
import {
  createDefaultComponent,
  createRectTransform,
  createBlankProject,
  PrefabAsset,
} from '@unity-ui-studio/schema';
import { useStudioStore } from '../src/store/useStudioStore';

function makeSyncedUnityPrefab(guid: string, name: string): PrefabAsset {
  return {
    id: `unity_prefab_${guid}`,
    name,
    category: 'Screens',
    source: 'unity-sync',
    unityPrefabGuid: guid,
    unityAssetPath: `Assets/UI/Prefabs/${name}.prefab`,
    rootNodeId: 'up_root',
    nodes: {
      up_root: {
        id: 'up_root',
        name,
        active: true,
        parentId: null,
        childrenIds: ['up_header', 'up_btn'],
        rectTransform: createRectTransform({
          anchorMin: { x: 0.5, y: 0.5 },
          anchorMax: { x: 0.5, y: 0.5 },
          anchoredPosition: { x: 12, y: -24 },
          sizeDelta: { x: 900, y: 640 },
        }),
        components: [createDefaultComponent('Image')],
      },
      up_header: {
        id: 'up_header',
        name: 'Title',
        active: true,
        parentId: 'up_root',
        childrenIds: [],
        rectTransform: createRectTransform({ sizeDelta: { x: 400, y: 60 } }),
        components: [createDefaultComponent('TMP_Text')],
      },
      up_btn: {
        id: 'up_btn',
        name: 'ActionButton',
        active: true,
        parentId: 'up_root',
        childrenIds: [],
        rectTransform: createRectTransform({ sizeDelta: { x: 240, y: 80 } }),
        components: [
          createDefaultComponent('Image'),
          createDefaultComponent('Button'),
        ],
      },
    },
  };
}

describe('Unity Prefab screen/popup import (Direct & Variant)', () => {
  beforeEach(() => {
    const project = createBlankProject('Unity Import Store Test');
    const featureId = project.featureOrder[0];
    const screenId = project.features[featureId].screenIds[0];
    const unityPrefab = makeSyncedUnityPrefab(
      'aabbccdd11223344556677889900aabb',
      'ShopOfferPopup'
    );
    project.prefabs[unityPrefab.id] = unityPrefab;

    useStudioStore.setState({
      project,
      activeFeatureId: featureId,
      activeScreenId: screenId,
      activeAlternativeId: null,
      editingPrefabId: null,
      selectedNodeIds: [project.screens[screenId].rootNodeId],
      past: [],
      future: [],
      toastMessage: null,
    });
  });

  it('imports a Unity prefab in Direct mode retaining GUID, originalNodeMap, and real root RectTransform', async () => {
    const store = useStudioStore.getState();
    const featId = store.project.featureOrder[0];
    const prefabId = 'unity_prefab_aabbccdd11223344556677889900aabb';

    const createdScreenId = await store.importPrefabAsScreen(prefabId, {
      featureId: featId,
      kind: 'screen',
      mode: 'direct',
      name: 'ShopOfferDirect',
    });

    expect(createdScreenId).toBeTruthy();
    const next = useStudioStore.getState();
    const screen = next.project.screens[createdScreenId!];

    expect(screen.name).toBe('ShopOfferDirect');
    expect(screen.kind).toBe('screen');
    expect(screen.unityPrefabLink).toBeDefined();
    expect(screen.unityPrefabLink!.mode).toBe('direct');
    expect(screen.unityPrefabLink!.unityPrefabGuid).toBe(
      'aabbccdd11223344556677889900aabb'
    );
    expect(screen.unityPrefabLink!.unityAssetPath).toBe(
      'Assets/UI/Prefabs/ShopOfferPopup.prefab'
    );
    expect(screen.unityPrefabLink!.originalNodeMap['up_root']).toEqual({
      hierarchyPath: '',
      siblingIndices: [],
      originalName: 'ShopOfferPopup',
    });
    expect(screen.unityPrefabLink!.originalNodeMap['up_btn']).toEqual({
      hierarchyPath: 'ActionButton',
      siblingIndices: [1],
      originalName: 'ActionButton',
    });

    // Preserves the real prefab root RectTransform instead of forcing 0..1 Canvas Stretch
    const rootNode = screen.nodes[screen.rootNodeId];
    expect(rootNode.rectTransform.sizeDelta).toEqual({ x: 900, y: 640 });
    expect(rootNode.rectTransform.anchoredPosition).toEqual({ x: 12, y: -24 });

    // Toast warns explicitly about direct prefab modification
    expect(next.toastMessage).toContain('modify the original Unity prefab');

    // Duplicating an imported node assigns a new ID outside originalNodeMap (no collision)
    next.selectNodes(['up_btn']);
    useStudioStore.getState().duplicateSelectedNode();
    const afterDup = useStudioStore.getState();
    const dupScreen = afterDup.project.screens[createdScreenId!];
    const dupId = afterDup.selectedNodeIds[0];
    expect(dupId).not.toBe('up_btn');
    expect(dupScreen.unityPrefabLink!.originalNodeMap[dupId]).toBeUndefined();
    expect(dupScreen.unityPrefabLink!.originalNodeMap['up_btn']).toBeDefined();
  });

  it('imports in Variant mode, supports switching Direct <-> Variant, and unlinking cleanly', async () => {
    const store = useStudioStore.getState();
    const featId = store.project.featureOrder[0];
    const prefabId = 'unity_prefab_aabbccdd11223344556677889900aabb';

    const screenId = await store.importPrefabAsScreen(prefabId, {
      featureId: featId,
      kind: 'popup',
      mode: 'variant',
      name: 'ShopOffer_Variant',
    });

    expect(screenId).toBeTruthy();
    let sc = useStudioStore.getState().project.screens[screenId!];
    expect(sc.kind).toBe('popup');
    expect(sc.unityPrefabLink?.mode).toBe('variant');
    expect(sc.unityPrefabLink?.unityPrefabGuid).toBe(
      'aabbccdd11223344556677889900aabb'
    );

    // Switch Variant -> Direct
    useStudioStore.getState().setScreenUnityPrefabLinkMode(screenId!, 'direct');
    sc = useStudioStore.getState().project.screens[screenId!];
    expect(sc.unityPrefabLink?.mode).toBe('direct');
    expect(sc.unityPrefabLink?.unityPrefabGuid).toBe(
      'aabbccdd11223344556677889900aabb'
    );

    // Unlink cleanly
    useStudioStore.getState().unlinkScreenFromUnityPrefab(screenId!);
    sc = useStudioStore.getState().project.screens[screenId!];
    expect(sc.unityPrefabLink).toBeUndefined();
  });

  it('reverts all changes on Direct and Variant linked screens back to the original Unity prefab with full Undo support', async () => {
    const store = useStudioStore.getState();
    const featId = store.project.featureOrder[0];
    const prefabId = 'unity_prefab_aabbccdd11223344556677889900aabb';

    const screenId = await store.importPrefabAsScreen(prefabId, {
      featureId: featId,
      kind: 'screen',
      mode: 'direct',
      name: 'ShopOfferDirect',
    });
    expect(screenId).toBeTruthy();

    // Mutate nodes: rename, duplicate, delete original header, tweak RectTransform
    useStudioStore.getState().updateNodeMeta('up_btn', { name: 'EditedButton' });
    useStudioStore.getState().selectNodes(['up_btn']);
    useStudioStore.getState().duplicateSelectedNode();
    useStudioStore.getState().deleteNodes(['up_header']);

    let sc = useStudioStore.getState().project.screens[screenId!];
    expect(sc.nodes['up_header']).toBeUndefined();
    expect(sc.nodes['up_btn'].name).toBe('EditedButton');
    expect(Object.keys(sc.nodes).length).toBe(3); // root + edited btn + dup btn

    // Revert all changes
    const reverted = await useStudioStore
      .getState()
      .revertScreenFromUnityPrefab(screenId!);
    expect(reverted).toBe(true);

    sc = useStudioStore.getState().project.screens[screenId!];
    expect(Object.keys(sc.nodes).sort()).toEqual(['up_btn', 'up_header', 'up_root']);
    expect(sc.nodes['up_btn'].name).toBe('ActionButton');
    expect(sc.nodes['up_header'].name).toBe('Title');
    // Link metadata & mode remain intact
    expect(sc.unityPrefabLink?.mode).toBe('direct');
    expect(sc.unityPrefabLink?.unityPrefabGuid).toBe(
      'aabbccdd11223344556677889900aabb'
    );
    expect(sc.name).toBe('ShopOfferDirect');

    // Undo restores the edited state
    useStudioStore.getState().undo();
    sc = useStudioStore.getState().project.screens[screenId!];
    expect(sc.nodes['up_header']).toBeUndefined();
    expect(sc.nodes['up_btn'].name).toBe('EditedButton');
  });

  it('reverts only the active alternative when reverting from an alternative view, and handles missing source prefab gracefully', async () => {
    const store = useStudioStore.getState();
    const featId = store.project.featureOrder[0];
    const prefabId = 'unity_prefab_aabbccdd11223344556677889900aabb';

    const screenId = await store.importPrefabAsScreen(prefabId, {
      featureId: featId,
      kind: 'popup',
      mode: 'variant',
      name: 'ShopOfferVariant',
    });
    expect(screenId).toBeTruthy();

    // Edit default view and create a standalone alternative
    useStudioStore.getState().updateNodeMeta('up_header', { name: 'DefaultEditedTitle' });
    const altId = useStudioStore
      .getState()
      .addScreenAlternative(screenId!, 'Alt Standalone', 'standalone', 'current');
    expect(altId).toBeTruthy();

    // Edit inside the alternative
    useStudioStore.getState().updateNodeMeta('up_btn', { name: 'AltEditedBtn' });

    // Revert only the alternative
    const ok = await useStudioStore
      .getState()
      .revertScreenFromUnityPrefab(screenId!, altId);
    expect(ok).toBe(true);

    const sc = useStudioStore.getState().project.screens[screenId!];
    // Alternative is reset back to original Unity prefab
    expect(sc.alternatives?.[altId!]?.nodes?.['up_btn'].name).toBe('ActionButton');
    expect(sc.alternatives?.[altId!]?.nodes?.['up_header'].name).toBe('Title');
    // Default view preserved its own edit
    expect(sc.nodes['up_header'].name).toBe('DefaultEditedTitle');
    expect(sc.unityPrefabLink?.mode).toBe('variant');

    // Missing source prefab returns false without crashing
    useStudioStore.setState((s) => ({
      project: { ...s.project, prefabs: {} },
      unityCatalogPrefabs: [],
    }));
    const missingResult = await useStudioStore
      .getState()
      .revertScreenFromUnityPrefab(screenId!);
    expect(missingResult).toBe(false);
  });
});
