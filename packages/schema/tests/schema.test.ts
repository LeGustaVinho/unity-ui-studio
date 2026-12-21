import { describe, expect, it } from 'vitest';
import {
  buildOriginalNodeMapFromPrefab,
  collectScreenDirectReferences,
  collectUnityPrefabExportImpact,
  createBlankProject,
  createDefaultComponent,
  createNode,
  createRectTransform,
  createScreenDocument,
  createWidgetSubtree,
  EXTENDED_DEVICE_PRESETS,
  filterProjectByFeatures,
  formatAspectRatio,
  isAdvancedComponent,
  isAdvancedLayoutComponent,
  isLayoutGroupComponent,
  stripCommentsFromProject,
  validateProject,
} from '../src/index.js';

describe('@unity-ui-studio/schema', () => {
  it('validates the default blank project cleanly with no demo content', () => {
    const project = createBlankProject('Test Project');
    const result = validateProject(project);
    expect(result.success).toBe(true);
    expect(Object.keys(project.features)).toHaveLength(1);
    expect(Object.keys(project.screens)).toHaveLength(1);
    const feat = project.features[project.featureOrder[0]];
    expect(feat.name).toBe('Main');
    const mainScreen = project.screens[feat.screenIds[0]];
    expect(mainScreen.name).toBe('MainScreen');
    expect(mainScreen.kind).toBe('screen');
    expect(Object.keys(project.prefabs)).toHaveLength(0);
    expect(JSON.stringify(project)).not.toContain('Monster Market');
  });

  it('provides extended device presets and accurate aspect ratio formatting', () => {
    expect(EXTENDED_DEVICE_PRESETS.length).toBeGreaterThanOrEqual(20);
    expect(formatAspectRatio(1920, 1080)).toBe('16:9');
    expect(formatAspectRatio(1080, 1920)).toBe('9:16');
    expect(formatAspectRatio(1080, 2160)).toBe('9:18');
    expect(formatAspectRatio(2560, 1080)).toBe('21:9');
    expect(formatAspectRatio(1536, 2048)).toBe('3:4');
    expect(formatAspectRatio(1080, 1080)).toBe('1:1');
    expect(formatAspectRatio(1280, 800)).toBe('16:10');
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
    const project = createBlankProject();
    const firstScreenId = Object.keys(project.screens)[0];
    const screen = project.screens[firstScreenId];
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
    const project = createBlankProject('New Components & Lossless Test');
    project.canvasConfig = {
      ...project.canvasConfig,
      renderMode: 'ScreenSpaceCamera',
      pixelPerfect: true,
      sortingOrder: 20,
      targetDisplay: 1,
      planeDistance: 80,
      referenceResolution: { x: 1170, y: 2532 },
    };

    const screen = Object.values(project.screens)[0];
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

  it('validates screens and popups with linked states, visual options, standalone variants, and migrates legacy full-tree alternatives', () => {
    const project = createBlankProject('Alternatives Test');
    const firstScreenId = Object.keys(project.screens)[0];
    const shop = project.screens[firstScreenId];
    shop.alternatives = {
      alt_empty: {
        id: 'alt_empty',
        name: 'Empty State',
        kind: 'state',
        overrides: [
          { targetNodeId: shop.rootNodeId, propertyPath: 'active', value: true },
        ],
      },
      alt_gold: {
        id: 'alt_gold',
        name: 'Gold Theme Option B',
        kind: 'visual',
        overrides: [
          {
            targetNodeId: shop.rootNodeId,
            propertyPath: 'component:Image.spriteId',
            value: 'spr_gold_bg',
          },
        ],
        removedComponents: { [shop.rootNodeId]: ['Image'] },
      },
      alt_v2: {
        id: 'alt_v2',
        name: 'Standalone V2',
        kind: 'standalone',
        rootNodeId: shop.rootNodeId,
        nodes: JSON.parse(JSON.stringify(shop.nodes)),
      },
      // Legacy full-tree state auto-normalizes to standalone
      alt_legacy: {
        id: 'alt_legacy',
        name: 'Legacy State',
        kind: 'state',
        rootNodeId: shop.rootNodeId,
        nodes: JSON.parse(JSON.stringify(shop.nodes)),
      },
    };
    shop.alternativeOrder = ['alt_empty', 'alt_gold', 'alt_v2', 'alt_legacy'];
    const result = validateProject(project);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.screens[firstScreenId].alternatives?.alt_empty.kind).toBe('state');
      expect(result.data.screens[firstScreenId].alternatives?.alt_gold.kind).toBe('visual');
      expect(result.data.screens[firstScreenId].alternatives?.alt_v2.kind).toBe('standalone');
      expect(result.data.screens[firstScreenId].alternatives?.alt_legacy.kind).toBe('standalone');
    }
  });

  it('filters a project by selected features with transitive template/sprite/font tree-shaking', () => {
    const project = createBlankProject('Multi-Feature Export Test');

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
    const project = createBlankProject('Favorites Test');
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

    const project = createBlankProject('Unity Link Test');
    const featId = project.featureOrder[0];
    const mainScreenId = project.features[featId].screenIds[0];
    const mainScreen = project.screens[mainScreenId];
    const popup = createScreenDocument(featId, 'ConfirmPopup', 'popup');
    project.screens[popup.id] = popup;
    project.features[featId].screenIds.push(popup.id);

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
    expect(filtered.screens[mainScreenId].unityPrefabLink?.mode).toBe('direct');
    expect(filtered.screens[mainScreenId].unityPrefabLink?.unityPrefabGuid).toBe(
      '11112222333344445555666677778888'
    );
    expect(filtered.screens[popup.id].unityPrefabLink?.mode).toBe('variant');

    const impact = collectUnityPrefabExportImpact(filtered);
    expect(impact.directScreens).toHaveLength(1);
    expect(impact.variantScreens).toHaveLength(1);
    expect(impact.duplicateDirectGuids).toEqual([]);

    // Adding a second direct screen targeting the same GUID triggers duplicateDirectGuids
    project.screens[popup.id].unityPrefabLink = {
      ...mainScreen.unityPrefabLink,
    };
    const conflictImpact = collectUnityPrefabExportImpact(project);
    expect(conflictImpact.directScreens).toHaveLength(2);
    expect(conflictImpact.duplicateDirectGuids).toEqual([
      '11112222333344445555666677778888',
    ]);
  });

  it('validates ScreenComments & CommentReplies and strips them cleanly for Unity export', () => {
    const project = createBlankProject('Comments Schema Test');
    const mainScreenId = Object.keys(project.screens)[0];
    const screen = project.screens[mainScreenId];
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
    invalidProject.screens[mainScreenId].comments[0].category = 'invalid_cat';
    expect(validateProject(invalidProject).success).toBe(false);

    // stripCommentsFromProject removes comments from all screens without mutating original
    const stripped = stripCommentsFromProject(project);
    expect(stripped.screens[mainScreenId].comments).toBeUndefined();
    expect(project.screens[mainScreenId].comments).toHaveLength(2);
    expect(validateProject(stripped).success).toBe(true);
  });

  it('collectScreenDirectReferences collects sprite, font, atlas, and template refs across linked overrides, addedComponents, and extraNodes', () => {
    const project = createBlankProject('Screen Direct Refs');
    const screenId = Object.keys(project.screens)[0];
    const screen = project.screens[screenId];
    const baseImgNode = createNode('BaseImg', screen.rootNodeId, {}, [
      createDefaultComponent('Image'),
    ]);
    screen.nodes[baseImgNode.id] = baseImgNode;
    screen.nodes[screen.rootNodeId].childrenIds.push(baseImgNode.id);

    const extraNode = createNode('ExtraText', screen.rootNodeId, {}, [
      { ...(createDefaultComponent('TMP_Text') as any), fontId: 'fnt_extra' },
    ]);

    screen.alternatives = {
      alt_state: {
        id: 'alt_state',
        name: 'HoverState',
        kind: 'state',
        overrides: [
          {
            targetNodeId: baseImgNode.id,
            propertyPath: 'component:Image.spriteId',
            value: 'spr_state_override',
          },
          {
            targetNodeId: baseImgNode.id,
            propertyPath: 'component:Image.spriteAtlasId',
            value: 'atlas_state_override',
          },
        ],
      },
      alt_visual: {
        id: 'alt_visual',
        name: 'Festive',
        kind: 'visual',
        overrides: [
          {
            targetNodeId: baseImgNode.id,
            propertyPath: 'prefabInstance.prefabId',
            value: 'tpl_gold_card',
          },
        ],
        addedComponents: {
          [screen.rootNodeId]: [
            { ...(createDefaultComponent('Image') as any), spriteId: 'spr_added_bg' },
          ],
        },
        extraNodes: { [extraNode.id]: extraNode },
      },
    };

    const refs = collectScreenDirectReferences(screen);
    expect(refs.spriteIds.has('spr_state_override')).toBe(true);
    expect(refs.spriteIds.has('spr_added_bg')).toBe(true);
    expect(refs.atlasIds.has('atlas_state_override')).toBe(true);
    expect(refs.fontIds.has('fnt_extra')).toBe(true);
    expect(refs.prefabIds.has('tpl_gold_card')).toBe(true);
  });
});
