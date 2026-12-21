import { describe, expect, it } from 'vitest';
import {
  createDefaultComponent,
  createNode,
  FontAsset,
  PrefabAsset,
  SpriteAsset,
  TmpDropdownComponent,
  TmpInputFieldComponent,
  TmpTextComponent,
  UINode,
} from '@unity-ui-studio/schema';
import {
  computeHierarchyFilterCounts,
  createDefaultHierarchyFilter,
  filterHierarchyNodes,
  getNodePrimaryIconKind,
  HierarchySearchContext,
  splitHighlightSegments,
} from '../src/utils/hierarchySearch';

function makeSprite(id: string, name: string): SpriteAsset {
  return {
    id,
    name,
    path: `sprites/${name}.png`,
    width: 64,
    height: 64,
    border: { left: 0, right: 0, top: 0, bottom: 0 },
    source: 'local',
  };
}

function makeFont(id: string, name: string, familyName: string): FontAsset {
  return {
    id,
    name,
    familyName,
    path: `fonts/${name}.ttf`,
    format: 'ttf',
    source: 'local',
  };
}

function buildSampleScene(): {
  rootId: string;
  nodes: Record<string, UINode>;
  ctx: HierarchySearchContext;
} {
  const root = createNode('ScreenRoot', null, {}, [], 'root');
  const footer = createNode(
    'FooterBar',
    'root',
    {},
    [createDefaultComponent('HorizontalLayoutGroup')],
    'footer'
  );
  const btnForge = createNode(
    'Btn_PrimaryAction',
    'footer',
    {},
    [
      {
        ...createDefaultComponent('Image'),
        spriteId: 'sp_btn_gold',
        raycastTarget: true,
      },
      createDefaultComponent('Button'),
    ],
    'btn_forge'
  );
  const labelForge = createNode(
    'Label',
    'btn_forge',
    {},
    [
      {
        ...(createDefaultComponent('TMP_Text') as TmpTextComponent),
        text: '<b><color=#FFD700>Forge</color></b>',
        fontId: 'font_cinzel',
        raycastTarget: false,
      },
    ],
    'label_forge'
  );
  const badgeText = createNode(
    'RewardLabel',
    'footer',
    {},
    [
      {
        ...(createDefaultComponent('TMP_Text') as TmpTextComponent),
        text: 'Abrir Baú Épico',
        fontId: 'font_cinzel',
        raycastTarget: false,
      },
    ],
    'reward_label'
  );
  const searchInput = createNode(
    'PlayerNameInput',
    'root',
    {},
    [
      {
        ...(createDefaultComponent('TMP_InputField') as TmpInputFieldComponent),
        text: 'HeroName',
      },
    ],
    'input_name'
  );
  const dropdown = createNode(
    'SortDropdown',
    'root',
    {},
    [
      {
        ...(createDefaultComponent('TMP_Dropdown') as TmpDropdownComponent),
        options: [
          { text: 'Rarity', imageId: null },
          { text: 'Power Level', imageId: null },
        ],
      },
    ],
    'sort_dropdown'
  );
  const brokenIcon = createNode(
    'MissingArtIcon',
    'root',
    {},
    [
      {
        ...createDefaultComponent('Image'),
        spriteId: null,
        raycastTarget: false,
      },
    ],
    'missing_icon'
  );
  const inactiveNode = createNode('DebugOverlay', 'root', {}, [], 'debug_overlay');
  inactiveNode.active = false;
  inactiveNode.locked = true;
  inactiveNode.unityPreservedData = {
    tag: 'HUDTag',
    customComponents: [
      {
        typeName: 'MyGame.UI.BlacksmithController',
        shortName: 'BlacksmithController',
        serializedJson: '{}',
      },
    ],
  };

  const cardInst = createNode('ShopCardInstance', 'root', {}, [], 'card_inst');
  cardInst.prefabInstance = { prefabId: 'pf_item_card', overrides: [] };

  root.childrenIds = [
    'footer',
    'input_name',
    'sort_dropdown',
    'missing_icon',
    'debug_overlay',
    'card_inst',
  ];
  footer.childrenIds = ['btn_forge', 'reward_label'];
  btnForge.childrenIds = ['label_forge'];

  const nodes: Record<string, UINode> = {
    root,
    footer,
    btn_forge: btnForge,
    label_forge: labelForge,
    reward_label: badgeText,
    input_name: searchInput,
    sort_dropdown: dropdown,
    missing_icon: brokenIcon,
    debug_overlay: inactiveNode,
    card_inst: cardInst,
  };

  const pfCard: PrefabAsset = {
    id: 'pf_item_card',
    name: 'ItemCardTemplate',
    category: 'Cards',
    source: 'local',
    rootNodeId: 'pf_root',
    nodes: {},
  };

  const ctx: HierarchySearchContext = {
    sprites: {
      sp_btn_gold: makeSprite('sp_btn_gold', 'btn_gold_9slice'),
    },
    fonts: {
      font_cinzel: makeFont('font_cinzel', 'Cinzel-Bold', 'Cinzel'),
    },
    prefabs: {
      pf_item_card: pfCard,
    },
    instanceOwnership: {
      card_inst: {
        instanceRootId: 'card_inst',
        prefabId: 'pf_item_card',
        isInstanceRoot: true,
      },
    },
    editorHiddenMap: {
      missing_icon: true,
    },
    openCommentsByNodeId: new Map([['btn_forge', 1]]),
    commentBodiesByNodeId: new Map([
      ['btn_forge', ['Make the glow stronger on hover']],
    ]),
    altOverriddenNodeIds: new Set(['label_forge']),
  };

  return { rootId: 'root', nodes, ctx };
}

describe('Hierarchy Content Search & Visual Filters', () => {
  it('finds both the Button control and its TMP_Text child label ("Forge") even with Rich Text tags and supports Interactive + "Forge" combined filter', () => {
    const { rootId, nodes, ctx } = buildSampleScene();
    const res = filterHierarchyNodes(
      rootId,
      nodes,
      { ...createDefaultHierarchyFilter(), query: 'forge' },
      ctx
    );

    expect(res.isActive).toBe(true);
    expect(res.orderedFlatMatches).toEqual(['btn_forge', 'label_forge']);

    const btnMatch = res.matchByNodeId.get('btn_forge')!;
    expect(btnMatch.matchKind).toBe('text');
    expect(btnMatch.matchSnippet).toBe('Forge');
    expect(btnMatch.breadcrumb).toBe('FooterBar');

    const labelMatch = res.matchByNodeId.get('label_forge')!;
    expect(labelMatch.matchKind).toBe('text');
    expect(labelMatch.matchSnippet).toBe('Forge');
    expect(labelMatch.breadcrumb).toBe('FooterBar › Btn_PrimaryAction');

    // Combining Interactive filter + "Forge" finds the Button directly!
    const interactiveForge = filterHierarchyNodes(
      rootId,
      nodes,
      {
        ...createDefaultHierarchyFilter(),
        query: 'forge',
        types: ['interactive'],
      },
      ctx
    );
    expect(interactiveForge.orderedFlatMatches).toEqual(['btn_forge']);

    // Filtered Tree includes ancestor chain
    expect(res.includedTreeIds.has('root')).toBe(true);
    expect(res.includedTreeIds.has('footer')).toBe(true);
    expect(res.includedTreeIds.has('btn_forge')).toBe(true);
    expect(res.includedTreeIds.has('label_forge')).toBe(true);
    expect(res.includedTreeIds.has('debug_overlay')).toBe(false);
  });

  it('supports accent-insensitive text search and highlighting ("bau" matches "Baú")', () => {
    const { rootId, nodes, ctx } = buildSampleScene();
    const res = filterHierarchyNodes(
      rootId,
      nodes,
      { ...createDefaultHierarchyFilter(), query: 'bau epico' },
      ctx
    );
    expect(res.orderedFlatMatches).toEqual(['reward_label']);
    expect(res.matchByNodeId.get('reward_label')?.matchKind).toBe('text');

    const segments = splitHighlightSegments('Abrir Baú Épico', 'bau');
    expect(segments).toEqual([
      { text: 'Abrir ', highlight: false },
      { text: 'Baú', highlight: true },
      { text: ' Épico', highlight: false },
    ]);
  });

  it('searches across InputField text, Dropdown options, Sprites, Fonts, Prefabs, Unity Custom Scripts, and Comments', () => {
    const { rootId, nodes, ctx } = buildSampleScene();

    // InputField text
    let res = filterHierarchyNodes(
      rootId,
      nodes,
      { ...createDefaultHierarchyFilter(), query: 'HeroName' },
      ctx
    );
    expect(res.orderedFlatMatches).toEqual(['input_name']);
    expect(res.matchByNodeId.get('input_name')?.matchKind).toBe('input');

    // Dropdown option
    res = filterHierarchyNodes(
      rootId,
      nodes,
      { ...createDefaultHierarchyFilter(), query: 'Power Level' },
      ctx
    );
    expect(res.orderedFlatMatches).toEqual(['sort_dropdown']);
    expect(res.matchByNodeId.get('sort_dropdown')?.matchKind).toBe('dropdown');

    // Sprite name
    res = filterHierarchyNodes(
      rootId,
      nodes,
      { ...createDefaultHierarchyFilter(), query: 'btn_gold_9slice' },
      ctx
    );
    expect(res.orderedFlatMatches).toEqual(['btn_forge']);
    expect(res.matchByNodeId.get('btn_forge')?.matchKind).toBe('sprite');

    // Font name
    res = filterHierarchyNodes(
      rootId,
      nodes,
      { ...createDefaultHierarchyFilter(), query: 'Cinzel', scope: 'assets' },
      ctx
    );
    expect(res.orderedFlatMatches).toEqual(['label_forge', 'reward_label']);
    expect(res.matchByNodeId.get('label_forge')?.matchKind).toBe('font');

    // Prefab name
    res = filterHierarchyNodes(
      rootId,
      nodes,
      { ...createDefaultHierarchyFilter(), query: 'ItemCardTemplate' },
      ctx
    );
    expect(res.orderedFlatMatches).toEqual(['card_inst']);
    expect(res.matchByNodeId.get('card_inst')?.matchKind).toBe('prefab');

    // Unity preserved custom component
    res = filterHierarchyNodes(
      rootId,
      nodes,
      {
        ...createDefaultHierarchyFilter(),
        query: 'BlacksmithController',
        scope: 'components',
      },
      ctx
    );
    expect(res.orderedFlatMatches).toEqual(['debug_overlay']);
    expect(res.matchByNodeId.get('debug_overlay')?.matchKind).toBe('component');

    // Comment body
    res = filterHierarchyNodes(
      rootId,
      nodes,
      { ...createDefaultHierarchyFilter(), query: 'glow stronger' },
      ctx
    );
    expect(res.orderedFlatMatches).toEqual(['btn_forge']);
    expect(res.matchByNodeId.get('btn_forge')?.matchKind).toBe('comment');
  });

  it('respects Search Scope restriction (name-only ignores text content)', () => {
    const { rootId, nodes, ctx } = buildSampleScene();
    const nameOnly = filterHierarchyNodes(
      rootId,
      nodes,
      { ...createDefaultHierarchyFilter(), query: 'forge', scope: 'name' },
      ctx
    );
    expect(nameOnly.orderedFlatMatches).toEqual([]);

    const contentOnly = filterHierarchyNodes(
      rootId,
      nodes,
      { ...createDefaultHierarchyFilter(), query: 'forge', scope: 'content' },
      ctx
    );
    expect(contentOnly.orderedFlatMatches).toEqual(['btn_forge', 'label_forge']);
  });

  it('computes accurate live facet counts and filters by Element Type & State/QA facets', () => {
    const { rootId, nodes, ctx } = buildSampleScene();
    const counts = computeHierarchyFilterCounts(rootId, nodes, ctx);

    expect(counts.total).toBe(10);
    expect(counts.types.text).toBe(2);
    expect(counts.types.image).toBe(2);
    expect(counts.types.interactive).toBe(3); // btn_forge, input_name, sort_dropdown
    expect(counts.types.layout).toBe(1); // footer
    expect(counts.types.prefab).toBe(1); // card_inst
    expect(counts.states.inactive).toBe(1); // debug_overlay
    expect(counts.states.locked).toBe(1); // debug_overlay
    expect(counts.states.editorHidden).toBe(1); // missing_icon
    expect(counts.states.missingSprite).toBe(1); // missing_icon
    expect(counts.states.raycastTarget).toBe(1); // btn_forge
    expect(counts.states.comments).toBe(1); // btn_forge
    expect(counts.states.altModified).toBe(1); // label_forge

    // QA filter: Missing Sprite + Editor Hidden
    const qaRes = filterHierarchyNodes(
      rootId,
      nodes,
      {
        ...createDefaultHierarchyFilter(),
        states: ['missingSprite', 'editorHidden'],
      },
      ctx
    );
    expect(qaRes.orderedFlatMatches).toEqual(['missing_icon']);

    // Multi-type OR filter: Text OR Prefab
    const typeRes = filterHierarchyNodes(
      rootId,
      nodes,
      {
        ...createDefaultHierarchyFilter(),
        types: ['text', 'prefab'],
      },
      ctx
    );
    expect(typeRes.orderedFlatMatches).toEqual([
      'label_forge',
      'reward_label',
      'card_inst',
    ]);
  });

  it('assigns semantic primary icon kinds for Hierarchy rows', () => {
    const { nodes, ctx } = buildSampleScene();
    expect(getNodePrimaryIconKind(nodes.btn_forge)).toBe('button');
    expect(getNodePrimaryIconKind(nodes.label_forge)).toBe('text');
    expect(getNodePrimaryIconKind(nodes.missing_icon)).toBe('image');
    expect(getNodePrimaryIconKind(nodes.footer)).toBe('layout');
    expect(getNodePrimaryIconKind(nodes.input_name)).toBe('input');
    expect(
      getNodePrimaryIconKind(nodes.card_inst, ctx.instanceOwnership.card_inst)
    ).toBe('prefabRoot');
    expect(getNodePrimaryIconKind(nodes.root)).toBe('empty');
  });
});
