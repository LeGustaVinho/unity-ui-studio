import { describe, expect, it } from 'vitest';
import {
  buildOriginalNodeMapFromPrefab,
  collectUnityPrefabExportImpact,
  createDefaultComponent,
  createRectTransform,
  createStarterProject,
  createWidgetSubtree,
  filterProjectByFeatures,
  isAdvancedComponent,
  isAdvancedLayoutComponent,
  isLayoutGroupComponent,
  stripCommentsFromProject,
  validateProject,
} from '../src/index.js';

describe('@unity-ui-studio/schema', () => {
  it('validates the default starter project cleanly', () => {
    const project = createStarterProject('Test Project');
    const result = validateProject(project);
    expect(result.success).toBe(true);
    expect(Object.keys(project.features)).toHaveLength(1);
    expect(Object.keys(project.screens)).toHaveLength(3);
    expect(project.screens['screen_shop_main'].kind).toBe('screen');
    expect(project.screens['popup_confirm_purchase'].kind).toBe('popup');
  });

  it('classifies all 6 Unity Layout components as Advanced Mode components', () => {
    expect(isAdvancedLayoutComponent('HorizontalLayoutGroup')).toBe(true);
    expect(isAdvancedLayoutComponent('VerticalLayoutGroup')).toBe(true);
    expect(isAdvancedLayoutComponent('GridLayoutGroup')).toBe(true);
    expect(isAdvancedLayoutComponent('LayoutElement')).toBe(true);
    expect(isAdvancedLayoutComponent('ContentSizeFitter')).toBe(true);
    expect(isAdvancedLayoutComponent('AspectRatioFitter')).toBe(true);
    expect(isAdvancedLayoutComponent('Image')).toBe(false);
    expect(isAdvancedLayoutComponent('ScrollRect')).toBe(false);

    expect(isLayoutGroupComponent('HorizontalLayoutGroup')).toBe(true);
    expect(isLayoutGroupComponent('VerticalLayoutGroup')).toBe(true);
    expect(isLayoutGroupComponent('GridLayoutGroup')).toBe(true);
    expect(isLayoutGroupComponent('LayoutElement')).toBe(false);
  });

  it('validates a project containing all 6 Advanced Unity Layout components', () => {
    const project = createStarterProject();
    const screen = project.screens['screen_shop_main'];
    const root = screen.nodes[screen.rootNodeId];
    root.components.push(
      createDefaultComponent('VerticalLayoutGroup'),
      createDefaultComponent('LayoutElement'),
      createDefaultComponent('ContentSizeFitter'),
      createDefaultComponent('AspectRatioFitter')
    );
    const result = validateProject(project);
    expect(result.success).toBe(true);
  });

  it('creates valid Unity widget subtrees for all standard and advanced widgets', () => {
    for (const widget of [
      'Empty',
      'Image',
      'RawImage',
      'TMP_Text',
      'Button',
      'Toggle',
      'ToggleGroup',
      'Slider',
      'TMP_InputField',
      'TMP_Dropdown',
      'ScrollRect',
      'Canvas',
      'HorizontalLayout',
      'VerticalLayout',
      'GridLayout',
    ] as const) {
      const { rootId, nodes } = createWidgetSubtree(widget, 'parent_1');
      expect(rootId).toBeTruthy();
      expect(nodes.length).toBeGreaterThanOrEqual(1);
      expect(nodes[0].id).toBe(rootId);
      expect(nodes[0].parentId).toBe('parent_1');
    }
  });

  it('classifies Canvas and GraphicRaycaster alongside layouts as Advanced Mode components', () => {
    expect(isAdvancedComponent('Canvas')).toBe(true);
    expect(isAdvancedComponent('GraphicRaycaster')).toBe(true);
    expect(isAdvancedComponent('VerticalLayoutGroup')).toBe(true);
    expect(isAdvancedComponent('RawImage')).toBe(false);
    expect(isAdvancedComponent('TMP_Dropdown')).toBe(false);
    expect(isAdvancedComponent('ToggleGroup')).toBe(false);
  });

  it('validates RawImage, TMP_Dropdown, ToggleGroup, Canvas override sorting, CanvasConfig, and unityPreservedData', () => {
    const project = createStarterProject('New Components & Lossless Test');
    project.canvasConfig = {
      ...project.canvasConfig,
      renderMode: 'ScreenSpaceCamera',
      pixelPerfect: true,
      sortingOrder: 20,
      targetDisplay: 1,
      planeDistance: 80,
      referenceResolution: { x: 1170, y: 2532 },
    };

    const screen = project.screens['screen_shop_main'];
    const root = screen.nodes[screen.rootNodeId];
    root.components.push(
      createDefaultComponent('RawImage'),
      createDefaultComponent('ToggleGroup'),
      createDefaultComponent('TMP_Dropdown'),
      createDefaultComponent('Mask'),
      createDefaultComponent('CanvasRenderer'),
      createDefaultComponent('Canvas'),
      createDefaultComponent('GraphicRaycaster')
    );
    root.unityPreservedData = {
      unitySourcePath: '',
      tag: 'MainCamera',
      layer: 4,
      cullTransparentMesh: false,
      customComponents: [
        {
          typeName: 'UnityEngine.UI.Shadow, UnityEngine.UI',
          shortName: 'Shadow',
          serializedJson: '{"m_Enabled":1}',
          objectRefs: [
            {
              propertyPath: 'm_Target',
              kind: 'asset',
              assetGuid: 'abcdef1234567890abcdef1234567890',
              localFileId: '8493028493028493021',
            },
          ],
        },
      ],
      unityEvents: [
        {
          componentType: 'Button',
          eventPropertyPath: 'm_OnClick',
          serializedJson: 'persistentCalls:1',
        },
      ],
    };

    const result = validateProject(project);
    expect(result.success).toBe(true);
  });

  it('validates screens and popups with visual alternatives and UI states', () => {
    const project = createStarterProject('Alternatives Test');
    const shop = project.screens['screen_shop_main'];
    shop.alternatives = {
      alt_empty: {
        id: 'alt_empty',
        name: 'Empty State',
        kind: 'state',
        rootNodeId: shop.rootNodeId,
        nodes: JSON.parse(JSON.stringify(shop.nodes)),
      },
      alt_gold: {
        id: 'alt_gold',
        name: 'Gold Theme Option B',
        kind: 'visual',
        rootNodeId: shop.rootNodeId,
        nodes: JSON.parse(JSON.stringify(shop.nodes)),
      },
    };
    shop.alternativeOrder = ['alt_empty', 'alt_gold'];
    const result = validateProject(project);
    expect(result.success).toBe(true);
  });

  it('filters a project by selected features with transitive template/sprite/font tree-shaking', () => {
    const project = createStarterProject('Multi-Feature Export Test');

    // Add an unused sprite, font, template, and second feature
    project.assets.sprites['spr_used'] = {
      id: 'spr_used',
      name: 'UsedIcon',
      path: 'Assets/UI/UsedIcon.png',
      width: 64,
      height: 64,
      pixelsPerUnit: 100,
      border: { left: 0, bottom: 0, right: 0, top: 0 },
      pivot: { x: 0.5, y: 0.5 },
      source: 'unity-sync',
    };
    project.assets.sprites['spr_unused'] = {
      ...project.assets.sprites['spr_used'],
      id: 'spr_unused',
      name: 'UnusedIcon',
    };
    project.assets.fonts['fnt_used'] = {
      id: 'fnt_used',
      name: 'UsedFont',
      familyName: 'UsedFont',
      path: 'Assets/Fonts/UsedFont.ttf',
      format: 'ttf',
      source: 'unity-sync',
    };
    project.assets.fonts['fnt_unused'] = {
      ...project.assets.fonts['fnt_used'],
      id: 'fnt_unused',
      name: 'UnusedFont',
    };
    project.prefabs['prefab_unused'] = {
      id: 'prefab_unused',
      name: 'UnusedTemplate',
      category: 'Other',
      source: 'local',
      rootNodeId: 'u_root',
      nodes: {
        u_root: {
          id: 'u_root',
          name: 'UnusedRoot',
          active: true,
          parentId: null,
          childrenIds: [],
          rectTransform: {
            anchorMin: { x: 0.5, y: 0.5 },
            anchorMax: { x: 0.5, y: 0.5 },
            anchoredPosition: { x: 0, y: 0 },
            sizeDelta: { x: 100, y: 100 },
            pivot: { x: 0.5, y: 0.5 },
            rotationZ: 0,
            scale: { x: 1, y: 1 },
          },
          components: [],
        },
      },
    };

    // Add a second feature with its own screen referencing spr_used and fnt_used
    project.features['feat_inventory'] = {
      id: 'feat_inventory',
      name: 'Inventory',
      description: 'Player items and equipment',
      color: '#10b981',
      screenIds: ['screen_inv'],
      entryScreenId: 'screen_inv',
    };
    project.featureOrder.push('feat_inventory');
    project.screens['screen_inv'] = {
      id: 'screen_inv',
      featureId: 'feat_inventory',
      name: 'InventoryScreen',
      kind: 'screen',
      rootNodeId: 'inv_root',
      flowPosition: { x: 400, y: 0 },
      nodes: {
        inv_root: {
          id: 'inv_root',
          name: 'InventoryScreen',
          active: true,
          parentId: null,
          childrenIds: [],
          rectTransform: {
            anchorMin: { x: 0, y: 0 },
            anchorMax: { x: 1, y: 1 },
            anchoredPosition: { x: 0, y: 0 },
            sizeDelta: { x: 0, y: 0 },
            pivot: { x: 0.5, y: 0.5 },
            rotationZ: 0,
            scale: { x: 1, y: 1 },
          },
          components: [
            { ...(createDefaultComponent('Image') as any), spriteId: 'spr_used' },
            { ...(createDefaultComponent('TMP_Text') as any), fontId: 'fnt_used' },
          ],
        },
      },
    };

    const filtered = filterProjectByFeatures(project, ['feat_inventory']);
    expect(validateProject(filtered).success).toBe(true);
    expect(filtered.featureOrder).toEqual(['feat_inventory']);
    expect(Object.keys(filtered.screens)).toEqual(['screen_inv']);
    expect(Object.keys(filtered.prefabs)).toEqual([]);
    expect(Object.keys(filtered.assets.sprites)).toEqual(['spr_used']);
    expect(Object.keys(filtered.assets.fonts)).toEqual(['fnt_used']);
    expect(Object.keys(filtered.transitions)).toEqual([]);
  });

  it('validates project assets.favorites tagged keys across all asset kinds', () => {
    const project = createStarterProject('Favorites Test');
    project.assets.favorites = [
      'template:prefab_primary_button',
      'sprite:unity_spr_icon',
      'atlas:unity_psd_abc',
      'font:unity_font_main',
    ];
    const result = validateProject(project);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.assets.favorites).toHaveLength(4);
    }
  });

  it('builds deterministic originalNodeMap with duplicate sibling disambiguation and validates unityPrefabLink', () => {
    const prefab = {
      rootNodeId: 'up_root',
      nodes: {
        up_root: {
          id: 'up_root',
          name: 'ShopPopup',
          active: true,
          parentId: null,
          childrenIds: ['up_c0', 'up_c1'],
          rectTransform: createRectTransform(),
          components: [],
        },
        up_c0: {
          id: 'up_c0',
          name: 'Divider',
          active: true,
          parentId: 'up_root',
          childrenIds: ['up_leaf'],
          rectTransform: createRectTransform(),
          components: [],
        },
        up_c1: {
          id: 'up_c1',
          name: 'Divider',
          active: true,
          parentId: 'up_root',
          childrenIds: [],
          rectTransform: createRectTransform(),
          components: [],
        },
        up_leaf: {
          id: 'up_leaf',
          name: 'Title',
          active: true,
          parentId: 'up_c0',
          childrenIds: [],
          rectTransform: createRectTransform(),
          components: [],
        },
      },
    };

    const nodeMap = buildOriginalNodeMapFromPrefab(prefab);
    expect(nodeMap['up_root']).toEqual({
      hierarchyPath: '',
      siblingIndices: [],
      originalName: 'ShopPopup',
    });
    expect(nodeMap['up_c0']).toEqual({
      hierarchyPath: 'Divider',
      siblingIndices: [0],
      originalName: 'Divider',
    });
    expect(nodeMap['up_c1']).toEqual({
      hierarchyPath: 'Divider',
      siblingIndices: [1],
      originalName: 'Divider',
    });
    expect(nodeMap['up_leaf']).toEqual({
      hierarchyPath: 'Divider/Title',
      siblingIndices: [0, 0],
      originalName: 'Title',
    });

    const project = createStarterProject('Unity Link Test');
    const mainScreen = project.screens['screen_shop_main'];
    const popup = project.screens['popup_confirm_purchase'];

    mainScreen.unityPrefabLink = {
      mode: 'direct',
      unityPrefabGuid: '11112222333344445555666677778888',
      unityAssetPath: 'Assets/UI/Screens/ShopMain.prefab',
      sourcePrefabName: 'ShopMain',
      sourcePrefabId: 'unity_prefab_1111',
      importedAt: new Date().toISOString(),
      originalNodeMap: nodeMap,
    };
    popup.unityPrefabLink = {
      mode: 'variant',
      unityPrefabGuid: 'aaaa222233334444555566667777bbbb',
      unityAssetPath: 'Assets/UI/Popups/ConfirmPopup.prefab',
      sourcePrefabName: 'ConfirmPopup',
      importedAt: new Date().toISOString(),
      originalNodeMap: {},
    };

    const validation = validateProject(project);
    expect(validation.success).toBe(true);

    const filtered = filterProjectByFeatures(project, [project.featureOrder[0]]);
    expect(filtered.screens['screen_shop_main'].unityPrefabLink?.mode).toBe('direct');
    expect(filtered.screens['screen_shop_main'].unityPrefabLink?.unityPrefabGuid).toBe(
      '11112222333344445555666677778888'
    );
    expect(filtered.screens['popup_confirm_purchase'].unityPrefabLink?.mode).toBe(
      'variant'
    );

    const impact = collectUnityPrefabExportImpact(filtered);
    expect(impact.directScreens).toHaveLength(1);
    expect(impact.variantScreens).toHaveLength(1);
    expect(impact.duplicateDirectGuids).toEqual([]);

    // Adding a second direct screen targeting the same GUID triggers duplicateDirectGuids
    project.screens['popup_confirm_purchase'].unityPrefabLink = {
      ...mainScreen.unityPrefabLink,
    };
    const conflictImpact = collectUnityPrefabExportImpact(project);
    expect(conflictImpact.directScreens).toHaveLength(2);
    expect(conflictImpact.duplicateDirectGuids).toEqual([
      '11112222333344445555666677778888',
    ]);
  });

  it('validates ScreenComments & CommentReplies and strips them cleanly for Unity export', () => {
    const project = createStarterProject('Comments Schema Test');
    const screen = project.screens['screen_shop_main'];
    const now = new Date().toISOString();

    screen.comments = [
      {
        id: 'cmt_1',
        number: 1,
        alternativeId: null,
        nodeId: 'btn_buy',
        nodeNameSnapshot: 'BuyButton',
        position: { x: 0.9, y: 0.1 },
        fallbackCanvasPosition: { x: 0.72, y: 0.8 },
        category: 'spec',
        author: 'Gustavo',
        body: 'Animate scale punch on tap',
        resolved: false,
        createdAt: now,
        replies: [
          {
            id: 'rep_1',
            author: 'Dev',
            body: 'Will wire DOTween punch scale 0.15s',
            createdAt: now,
          },
        ],
      },
      {
        id: 'cmt_2',
        number: 2,
        alternativeId: null,
        nodeId: null,
        position: { x: 0.5, y: 0.25 },
        category: 'question',
        body: 'Should this show currency icon?',
        resolved: true,
        resolvedAt: now,
        createdAt: now,
        replies: [],
      },
    ];

    expect(validateProject(project).success).toBe(true);

    // Invalid category must fail validation
    const invalidProject = JSON.parse(JSON.stringify(project));
    invalidProject.screens['screen_shop_main'].comments[0].category = 'invalid_cat';
    expect(validateProject(invalidProject).success).toBe(false);

    // stripCommentsFromProject removes comments from all screens without mutating original
    const stripped = stripCommentsFromProject(project);
    expect(stripped.screens['screen_shop_main'].comments).toBeUndefined();
    expect(project.screens['screen_shop_main'].comments).toHaveLength(2);
    expect(validateProject(stripped).success).toBe(true);
  });
});
