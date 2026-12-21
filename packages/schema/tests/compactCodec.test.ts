import { describe, expect, it } from 'vitest';
import {
  compactAlternativePayload,
  compactComponent,
  compactFontAsset,
  compactNode,
  compactPrefabPayload,
  compactRectTransform,
  compactScreenPayload,
  compactSpriteAsset,
  createBlankProject,
  createDefaultComponent,
  createNode,
  createRectTransform,
  hydrateAlternativePayload,
  hydrateComponent,
  hydrateFontAsset,
  hydrateNode,
  hydratePrefabPayload,
  hydrateRectTransform,
  hydrateScreenPayload,
  hydrateSpriteAsset,
  STORAGE_V2_COMPONENT_DEFAULTS,
  stringifyGitFriendlyJson,
  type FontAsset,
  type PrefabAsset,
  type ScreenAlternative,
  type SpriteAsset,
  type UIComponentType,
  type UINode,
  type UnityPreservedNodeData,
  validateProject,
} from '../src/index.js';

const ALL_COMPONENT_TYPES = Object.keys(
  STORAGE_V2_COMPONENT_DEFAULTS
) as UIComponentType[];

describe('sharded-v2 compactCodec', () => {
  it('round-trips all 26 UIComponent types losslessly with both default and customized values', () => {
    expect(ALL_COMPONENT_TYPES.length).toBe(26);

    for (const type of ALL_COMPONENT_TYPES) {
      const defComp = createDefaultComponent(type);
      const compact = compactComponent(defComp);
      expect(compact.type).toBe(type);
      const restored = hydrateComponent(compact);
      expect(restored).toEqual(defComp);
    }

    // Customized component with optional fields & non-default nested ColorBlock
    const customButton = createDefaultComponent('Button');
    if (customButton.type === 'Button') {
      customButton.interactable = false;
      customButton.transition = 'SpriteSwap';
      customButton.colors.pressedColor = { r: 0.2, g: 0.4, b: 0.8, a: 1 };
      customButton.spriteState.highlightedSpriteId = 'spr_hover';
    }
    const compactBtn = compactComponent(customButton);
    expect(compactBtn).not.toHaveProperty('enabled');
    expect(compactBtn).toHaveProperty('interactable', false);
    expect(hydrateComponent(compactBtn)).toEqual(customButton);

    // Optional fields on TMP_Text are preserved when present and NOT injected when absent
    const tmpWithOptional = createDefaultComponent('TMP_Text');
    if (tmpWithOptional.type === 'TMP_Text') {
      tmpWithOptional.text = 'Hello';
      tmpWithOptional.margin = { left: 4, top: 2, right: 4, bottom: 2 };
      tmpWithOptional.textWrappingMode = 'NoWrap';
      tmpWithOptional.styleSheetStyles = {
        Gold: { openingDefinition: '<color=#FFD700>', closingDefinition: '</color>' },
      };
    }
    expect(hydrateComponent(compactComponent(tmpWithOptional))).toEqual(
      tmpWithOptional
    );

    const tmpMinimal = {
      ...STORAGE_V2_COMPONENT_DEFAULTS.TMP_Text,
      text: 'Plain',
    };
    const hydratedMin = hydrateComponent(compactComponent(tmpMinimal));
    expect(hydratedMin).toEqual(tmpMinimal);
    expect('richText' in hydratedMin).toBe(false);
    expect('margin' in hydratedMin).toBe(false);
  });

  it('round-trips RectTransform, UINode (with preserved hook), SpriteAsset, and FontAsset losslessly', () => {
    const rt = createRectTransform({
      anchorMin: { x: 0, y: 0 },
      anchorMax: { x: 1, y: 1 },
      sizeDelta: { x: 0, y: 0 },
    });
    const compactRt = compactRectTransform(rt);
    expect(compactRt).not.toHaveProperty('rotationZ');
    expect(compactRt).not.toHaveProperty('scale');
    expect(compactRt).not.toHaveProperty('pivot');
    expect(hydrateRectTransform(compactRt)).toEqual(rt);

    const preserved: UnityPreservedNodeData = {
      unitySourcePath: 'Root/Panel/Btn',
      tag: 'UI',
      layer: 5,
      customComponents: [
        {
          typeName: 'MyGame.GlowFx, Assembly-CSharp',
          shortName: 'GlowFx',
          scriptGuid: 'abcdef0123456789abcdef0123456789',
          serializedJson: '{"intensity":2.5,"color":{"r":1,"g":0.5,"b":0,"a":1}}',
        },
      ],
    };

    const node: UINode = {
      ...createNode('BuyButton', 'root', rt, [
        createDefaultComponent('Image'),
        createDefaultComponent('Button'),
      ]),
      locked: true,
      unityPreservedData: preserved,
    };

    const preservedStore = new Map<string, UnityPreservedNodeData>();
    const compactN = compactNode(node, {
      encodePreservedData: (data) => {
        preservedStore.set('pn_test123', data);
        return 'pn_test123';
      },
    });
    expect(compactN.$preservedRef).toBe('pn_test123');
    expect(compactN.unityPreservedData).toBeUndefined();
    expect(compactN).not.toHaveProperty('active');
    expect(compactN).not.toHaveProperty('childrenIds');

    const restoredNode = hydrateNode(compactN, {
      resolvePreservedData: (ref) => preservedStore.get(ref),
    });
    expect(restoredNode).toEqual(node);

    // SpriteAsset omits transient url, default border/pivot/ppu, and redundant path
    const unitySprite: SpriteAsset = {
      id: 'unity_spr_1',
      name: 'Coin',
      path: 'Assets/UI/Coin.png',
      url: '/api/unity/asset/guid123',
      unityGuid: 'guid123',
      unityAssetPath: 'Assets/UI/Coin.png',
      width: 128,
      height: 128,
      pixelsPerUnit: 100,
      border: { left: 0, bottom: 0, right: 0, top: 0 },
      pivot: { x: 0.5, y: 0.5 },
      source: 'unity-sync',
    };
    const compactSpr = compactSpriteAsset(unitySprite);
    expect(compactSpr.url).toBeUndefined();
    expect(compactSpr.path).toBeUndefined();
    expect(compactSpr.border).toBeUndefined();
    expect(compactSpr.pivot).toBeUndefined();
    expect(compactSpr.pixelsPerUnit).toBeUndefined();
    expect(compactSpr.source).toBeUndefined();
    const { url: _ignoredUrl, ...expectedSprite } = unitySprite;
    expect(hydrateSpriteAsset(compactSpr)).toEqual(expectedSprite);

    // Local FontAsset with custom format
    const localFont: FontAsset = {
      id: 'fnt_1',
      name: 'Rubik',
      familyName: 'Rubik',
      path: 'assets/fonts/fnt_1_Rubik.otf',
      url: '/api/projects/p1/file/assets/fonts/fnt_1_Rubik.otf',
      format: 'otf',
      source: 'local',
    };
    const compactFnt = compactFontAsset(localFont);
    expect(compactFnt.url).toBeUndefined();
    const { url: _ignoredFntUrl, ...expectedFont } = localFont;
    expect(hydrateFontAsset(compactFnt)).toEqual(expectedFont);
  });

  it('significantly shrinks serialized screen & template JSON while staying deterministic and valid', () => {
    const project = createBlankProject('Size Benchmark');
    const screen = Object.values(project.screens)[0];
    for (let i = 0; i < 40; i++) {
      const id = `node_btn_${i}`;
      screen.nodes[id] = createNode(
        `Button_${i}`,
        screen.rootNodeId,
        {
          anchoredPosition: { x: i * 10, y: i === 0 ? 0 : -i * 20 },
          sizeDelta: { x: 240, y: 80 },
        },
        [createDefaultComponent('Image'), createDefaultComponent('Button')],
        id
      );
      screen.nodes[screen.rootNodeId].childrenIds.push(id);
    }

    const legacyJson = JSON.stringify(screen, null, 2) + '\n';
    const compact = compactScreenPayload(screen);
    const v2Json = stringifyGitFriendlyJson({ ...compact.header, nodes: compact.nodes });

    // Expect at least 55% size reduction from sparse defaults + inline leaf formatting
    const ratio = Buffer.byteLength(v2Json, 'utf8') / Buffer.byteLength(legacyJson, 'utf8');
    expect(ratio).toBeLessThan(0.45);

    // Deterministic output across repeated calls
    expect(
      stringifyGitFriendlyJson({ ...compact.header, nodes: compact.nodes })
    ).toBe(v2Json);

    // Round-trip passes full schema validation (compare JSON-normalized equality)
    const restoredScreen = hydrateScreenPayload(compact.header, compact.nodes);
    expect(restoredScreen).toEqual(JSON.parse(JSON.stringify(screen)));

    // Alternative & Prefab round-trip: standalone, linked state, linked visual, and legacy migration
    const standaloneAlt: ScreenAlternative = {
      id: 'alt_standalone',
      name: 'Concept V2',
      kind: 'standalone',
      description: 'Independent layout',
      rootNodeId: screen.rootNodeId,
      nodes: JSON.parse(JSON.stringify(screen.nodes)),
    };
    const cStandalone = compactAlternativePayload(standaloneAlt);
    expect(hydrateAlternativePayload(cStandalone.header, cStandalone.nodes)).toEqual(
      standaloneAlt
    );

    const stateAlt: ScreenAlternative = {
      id: 'alt_loading',
      name: 'Loading',
      kind: 'state',
      description: 'Loading spinner state',
      overrides: [
        { targetNodeId: screen.rootNodeId, propertyPath: 'active', value: true },
        {
          targetNodeId: 'node_btn_0',
          propertyPath: 'component:Image.color',
          value: { r: 0.2, g: 0.4, b: 0.8, a: 1 },
        },
      ],
    };
    const cState = compactAlternativePayload(stateAlt);
    expect(Object.keys(cState.nodes)).toHaveLength(0);
    expect(hydrateAlternativePayload(cState.header, cState.nodes)).toEqual(stateAlt);

    const extraNode = createNode('DecorBadge', screen.rootNodeId, {}, [
      createDefaultComponent('Image'),
    ], 'node_decor_1');
    const visualAlt: ScreenAlternative = {
      id: 'alt_dark',
      name: 'Dark Theme',
      kind: 'visual',
      overrides: [
        {
          targetNodeId: 'node_btn_0',
          propertyPath: 'component:Image.spriteId',
          value: 'spr_dark_btn',
        },
      ],
      addedComponents: {
        node_btn_0: [createDefaultComponent('CanvasGroup')],
      },
      removedComponents: {
        node_btn_0: ['Image'],
      },
      extraNodes: { [extraNode.id]: extraNode },
      extraNodeInsertionOrder: { [extraNode.id]: 0 },
    };
    const cVisual = compactAlternativePayload(visualAlt);
    expect(Object.keys(cVisual.nodes)).toEqual([extraNode.id]);
    expect(hydrateAlternativePayload(cVisual.header, cVisual.nodes)).toEqual(
      JSON.parse(JSON.stringify(visualAlt))
    );

    // Legacy full-tree state/visual auto-migrates to 'standalone' on hydration
    const legacyHydrated = hydrateAlternativePayload(
      { id: 'alt_legacy', name: 'Old State', kind: 'state', rootNodeId: screen.rootNodeId },
      cStandalone.nodes
    );
    expect(legacyHydrated.kind).toBe('standalone');
    expect(legacyHydrated.rootNodeId).toBe(screen.rootNodeId);
    expect(Object.keys(legacyHydrated.nodes ?? {}).sort()).toEqual(
      Object.keys(screen.nodes).sort()
    );

    const prefab: PrefabAsset = {
      id: 'tpl_card',
      name: 'Card',
      category: 'Cards',
      source: 'local',
      rootNodeId: screen.rootNodeId,
      nodes: JSON.parse(JSON.stringify(screen.nodes)),
    };
    const cTpl = compactPrefabPayload(prefab);
    expect(hydratePrefabPayload(cTpl.header, cTpl.nodes)).toEqual(prefab);

    project.screens[screen.id] = {
      ...restoredScreen,
      alternatives: {
        [standaloneAlt.id]: standaloneAlt,
        [stateAlt.id]: stateAlt,
        [visualAlt.id]: visualAlt,
      },
      alternativeOrder: [standaloneAlt.id, stateAlt.id, visualAlt.id],
    };
    project.prefabs[prefab.id] = prefab;
    expect(validateProject(project).success).toBe(true);
  });
});
