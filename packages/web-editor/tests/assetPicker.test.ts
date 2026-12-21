import { describe, expect, it } from 'vitest';
import {
  createDefaultComponent,
  createNode,
  FeatureGroup,
  FontAsset,
  makeAssetFavoriteKey,
  ScreenDocument,
  SpriteAsset,
  SpriteAtlasAsset,
  UINode,
} from '@unity-ui-studio/schema';
import {
  buildNodePickerEntries,
  buildScreenPickerGroups,
  filterAndSortFonts,
  filterAndSortSprites,
  filterNodePickerEntries,
  getNodeHierarchyPath,
  getRecentPickedIds,
  hasNineSliceBorder,
  isPsdAtlas,
  recordRecentPickedId,
  StorageLike,
} from '../src/utils/assetPicker';

function makeSprite(overrides: Partial<SpriteAsset> & { id: string; name: string }): SpriteAsset {
  return {
    path: `assets/sprites/${overrides.name}.png`,
    width: 64,
    height: 64,
    pixelsPerUnit: 100,
    border: { left: 0, bottom: 0, right: 0, top: 0 },
    pivot: { x: 0.5, y: 0.5 },
    source: 'local',
    ...overrides,
  };
}

function makeFont(overrides: Partial<FontAsset> & { id: string; name: string }): FontAsset {
  return {
    familyName: overrides.name,
    path: `assets/fonts/${overrides.name}.ttf`,
    format: 'ttf',
    source: 'local',
    ...overrides,
  };
}

describe('assetPicker sprite filtering & sorting', () => {
  const spBtn = makeSprite({
    id: 'sp_btn',
    name: 'BtnPrimary',
    width: 256,
    height: 96,
    border: { left: 16, right: 16, top: 16, bottom: 16 },
    unityAssetPath: 'Assets/UI/Buttons/BtnPrimary.png',
    source: 'unity-sync',
  });
  const spIcon = makeSprite({
    id: 'sp_icon',
    name: 'IconGem',
    width: 64,
    height: 64,
    unityAssetPath: 'Assets/UI/Icons/IconGem.png',
    source: 'unity-sync',
  });
  const spBg = makeSprite({
    id: 'sp_bg',
    name: 'PopupBg',
    width: 512,
    height: 512,
    path: 'assets/sprites/PopupBg.png',
    source: 'local',
  });

  const atlases: SpriteAtlasAsset[] = [
    {
      id: 'atlas_hud',
      name: 'HUDAtlas',
      path: 'Assets/UI/HUDAtlas.spriteatlas',
      spriteIds: ['sp_btn', 'sp_icon'],
      source: 'unity-sync',
    },
    {
      id: 'unity_psd_shop',
      name: 'ShopMockup',
      path: 'Assets/UI/ShopMockup.psb',
      spriteIds: ['sp_bg'],
      source: 'unity-sync',
    },
  ];

  const sprites = [spBtn, spIcon, spBg];

  it('detects 9-Slice borders and PSD atlases accurately', () => {
    expect(hasNineSliceBorder(spBtn)).toBe(true);
    expect(hasNineSliceBorder(spIcon)).toBe(false);
    expect(isPsdAtlas(atlases[0])).toBe(false);
    expect(isPsdAtlas(atlases[1])).toBe(true);
  });

  it('filters by multi-token query across name, Unity path, and atlas name', () => {
    expect(
      filterAndSortSprites(sprites, { query: 'icons gem', atlases }).map((s) => s.id)
    ).toEqual(['sp_icon']);

    expect(
      filterAndSortSprites(sprites, { query: 'hudatlas btn', atlases }).map((s) => s.id)
    ).toEqual(['sp_btn']);
  });

  it('filters by atlasId, unpacked, favorites, 9-Slice, and source', () => {
    expect(
      filterAndSortSprites(sprites, { atlasFilter: 'atlas_hud', atlases }).map((s) => s.id)
    ).toEqual(['sp_btn', 'sp_icon']);

    expect(
      filterAndSortSprites(sprites, {
        atlasFilter: 'unpacked',
        atlases: [atlases[0]],
      }).map((s) => s.id)
    ).toEqual(['sp_bg']);

    const favs = new Set([makeAssetFavoriteKey('sprite', 'sp_icon')]);
    expect(
      filterAndSortSprites(sprites, {
        onlyFavorites: true,
        favoriteKeys: favs,
      }).map((s) => s.id)
    ).toEqual(['sp_icon']);

    expect(
      filterAndSortSprites(sprites, { onlyNineSlice: true }).map((s) => s.id)
    ).toEqual(['sp_btn']);

    expect(
      filterAndSortSprites(sprites, { sourceFilter: 'local' }).map((s) => s.id)
    ).toEqual(['sp_bg']);
  });

  it('sorts by favorites-first, recent, name, and pixel area', () => {
    const favs = new Set([makeAssetFavoriteKey('sprite', 'sp_bg')]);
    expect(
      filterAndSortSprites(sprites, {
        sortMode: 'favorites-first',
        favoriteKeys: favs,
      }).map((s) => s.id)
    ).toEqual(['sp_bg', 'sp_btn', 'sp_icon']);

    expect(
      filterAndSortSprites(sprites, {
        sortMode: 'recent',
        recentIds: ['sp_icon', 'sp_bg'],
      }).map((s) => s.id)
    ).toEqual(['sp_icon', 'sp_bg', 'sp_btn']);

    expect(
      filterAndSortSprites(sprites, { sortMode: 'size-desc' }).map((s) => s.id)
    ).toEqual(['sp_bg', 'sp_btn', 'sp_icon']);

    expect(
      filterAndSortSprites(sprites, { sortMode: 'size-asc' }).map((s) => s.id)
    ).toEqual(['sp_icon', 'sp_btn', 'sp_bg']);

    expect(
      filterAndSortSprites(sprites, { sortMode: 'name-desc' }).map((s) => s.id)
    ).toEqual(['sp_bg', 'sp_icon', 'sp_btn']);
  });
});

describe('assetPicker font filtering & sorting', () => {
  const fonts: FontAsset[] = [
    makeFont({ id: 'f_inter', name: 'Inter-Bold', familyName: 'Inter', format: 'ttf', source: 'unity-sync' }),
    makeFont({ id: 'f_cinzel', name: 'Cinzel', familyName: 'Cinzel', format: 'otf', source: 'local' }),
    makeFont({ id: 'f_mono', name: 'JetBrainsMono', familyName: 'JetBrains Mono', format: 'woff2', source: 'local' }),
  ];

  it('filters by format, source, favorites, and query while promoting favorites first', () => {
    const favs = new Set([makeAssetFavoriteKey('font', 'f_mono')]);
    expect(
      filterAndSortFonts(fonts, { favoriteKeys: favs }).map((f) => f.id)
    ).toEqual(['f_mono', 'f_cinzel', 'f_inter']);

    expect(
      filterAndSortFonts(fonts, { formatFilter: 'otf' }).map((f) => f.id)
    ).toEqual(['f_cinzel']);

    expect(
      filterAndSortFonts(fonts, { sourceFilter: 'unity-sync', query: 'inter' }).map((f) => f.id)
    ).toEqual(['f_inter']);
  });
});

describe('assetPicker hierarchy node entries & paths', () => {
  function buildScrollHierarchy(): Record<string, UINode> {
    const root = createNode('Canvas', null, {}, [], 'root');
    const scroll = createNode('ScrollView', 'root', {}, [createDefaultComponent('ScrollRect')], 'scroll');
    const viewport = createNode('Viewport', 'scroll', {}, [createDefaultComponent('RectMask2D')], 'viewport');
    const content = createNode('Content', 'viewport', {}, [], 'content');
    const label = createNode('Label', 'content', {}, [createDefaultComponent('TMP_Text')], 'label');
    const siblingGroup = createNode('RadioGroup', 'root', {}, [createDefaultComponent('ToggleGroup')], 'group');

    root.childrenIds = ['scroll', 'group'];
    scroll.childrenIds = ['viewport'];
    viewport.childrenIds = ['content'];
    content.childrenIds = ['label'];

    return { root, scroll, viewport, content, label, group: siblingGroup };
  }

  it('builds full hierarchy paths and prioritizes preferred & related nodes', () => {
    const nodes = buildScrollHierarchy();
    expect(getNodeHierarchyPath(nodes, 'label')).toEqual({
      parentPath: 'Canvas / ScrollView / Viewport / Content',
      fullPath: 'Canvas / ScrollView / Viewport / Content / Label',
      depth: 4,
    });

    const entries = buildNodePickerEntries({
      allNodes: nodes,
      currentNodeId: 'scroll',
      preferredComponents: ['RectMask2D'],
    });
    expect(entries[0].node.id).toBe('viewport');
    expect(entries[0].relation).toBe('child');
    expect(entries[0].matchesPreferred).toBe(true);

    // Search by path + component type
    const matches = filterNodePickerEntries(entries, 'viewport content');
    expect(matches.map((m) => m.node.id)).toEqual(['content', 'label']);

    // Required component filter (ToggleGroup)
    const groupOnly = buildNodePickerEntries({
      allNodes: nodes,
      currentNodeId: 'scroll',
      requiredComponent: 'ToggleGroup',
    });
    expect(groupOnly.map((e) => e.node.id)).toEqual(['group']);
  });
});

describe('assetPicker screen grouping & recent storage', () => {
  it('groups screens by featureOrder, filters by kind and query, and excludes current screen', () => {
    const features: Record<string, FeatureGroup> = {
      f_core: { id: 'f_core', name: 'Core', description: '', color: '#3b82f6', screenIds: ['sc_home', 'pop_confirm'], entryScreenId: 'sc_home' },
      f_shop: { id: 'f_shop', name: 'Shop', description: '', color: '#f59e0b', screenIds: ['sc_store'], entryScreenId: 'sc_store' },
    };
    const makeScreen = (id: string, featureId: string, name: string, kind: 'screen' | 'popup'): ScreenDocument => ({
      id,
      featureId,
      name,
      kind,
      rootNodeId: 'r',
      nodes: {},
      flowPosition: { x: 0, y: 0 },
    });
    const screens: Record<string, ScreenDocument> = {
      sc_home: makeScreen('sc_home', 'f_core', 'Home', 'screen'),
      pop_confirm: makeScreen('pop_confirm', 'f_core', 'ConfirmDialog', 'popup'),
      sc_store: makeScreen('sc_store', 'f_shop', 'Store', 'screen'),
    };

    const onlyPopups = buildScreenPickerGroups({
      screens,
      features,
      featureOrder: ['f_core', 'f_shop'],
      kindFilter: 'popup',
    });
    expect(onlyPopups).toHaveLength(1);
    expect(onlyPopups[0].screens.map((s) => s.id)).toEqual(['pop_confirm']);

    const byFeatureQuery = buildScreenPickerGroups({
      screens,
      features,
      featureOrder: ['f_core', 'f_shop'],
      kindFilter: 'screen',
      query: 'shop',
    });
    expect(byFeatureQuery).toHaveLength(1);
    expect(byFeatureQuery[0].screens.map((s) => s.id)).toEqual(['sc_store']);
  });

  it('deduplicates and caps recent picked IDs in storage', () => {
    const mem = new Map<string, string>();
    const storage: StorageLike = {
      getItem: (k) => mem.get(k) ?? null,
      setItem: (k, v) => {
        mem.set(k, v);
      },
    };

    recordRecentPickedId('proj1', 'sprite', 'a', 3, storage);
    recordRecentPickedId('proj1', 'sprite', 'b', 3, storage);
    recordRecentPickedId('proj1', 'sprite', 'c', 3, storage);
    recordRecentPickedId('proj1', 'sprite', 'd', 3, storage);
    expect(getRecentPickedIds('proj1', 'sprite', storage)).toEqual(['d', 'c', 'b']);

    // Re-picking 'b' promotes it to the front
    recordRecentPickedId('proj1', 'sprite', 'b', 3, storage);
    expect(getRecentPickedIds('proj1', 'sprite', storage)).toEqual(['b', 'd', 'c']);
  });

  it('supports most-used sort, usage/role/shape filters, and bilingual synonyms in sprite & font pickers', () => {
    const spBtn: SpriteAsset = {
      id: 'sp_btn',
      name: 'btn_play',
      path: 'assets/sprites/btn_play.png',
      width: 240,
      height: 80,
      pixelsPerUnit: 100,
      border: { left: 10, right: 10, top: 10, bottom: 10 },
      pivot: { x: 0.5, y: 0.5 },
      source: 'unity-sync',
    };
    const spIco: SpriteAsset = {
      id: 'sp_ico',
      name: 'ico_gem',
      path: 'assets/sprites/ico_gem.png',
      width: 64,
      height: 64,
      pixelsPerUnit: 100,
      border: { left: 0, right: 0, top: 0, bottom: 0 },
      pivot: { x: 0.5, y: 0.5 },
      source: 'unity-sync',
    };
    const usageIndex = {
      spriteProjectCount: new Map([
        ['sp_btn', 5],
        ['sp_ico', 1],
      ]),
      spriteScreenCount: new Map([['sp_btn', 2]]),
      fontProjectCount: new Map([['f_bold', 4]]),
      fontScreenCount: new Map([['f_bold', 1]]),
      templateProjectCount: new Map(),
      templateScreenCount: new Map(),
      atlasProjectCount: new Map(),
      atlasScreenCount: new Map(),
    };

    const byMostUsed = filterAndSortSprites([spIco, spBtn], {
      sortMode: 'most-used',
      usageIndex,
    });
    expect(byMostUsed.map((s) => s.id)).toEqual(['sp_btn', 'sp_ico']);

    const byScreen = filterAndSortSprites([spIco, spBtn], {
      usageFilter: 'used-screen',
      usageIndex,
    });
    expect(byScreen.map((s) => s.id)).toEqual(['sp_btn']);

    const bySynonym = filterAndSortSprites([spIco, spBtn], {
      query: 'botão',
    });
    expect(bySynonym.map((s) => s.id)).toEqual(['sp_btn']);

    const byRoleShape = filterAndSortSprites([spIco, spBtn], {
      visualRole: 'icons',
      shapeFilter: 'square',
    });
    expect(byRoleShape.map((s) => s.id)).toEqual(['sp_ico']);

    const fonts: FontAsset[] = [
      {
        id: 'f_light',
        name: 'Nunito-Light',
        familyName: 'Nunito',
        path: 'assets/fonts/Nunito-Light.ttf',
        format: 'ttf',
        source: 'local',
      },
      {
        id: 'f_bold',
        name: 'Nunito-Bold',
        familyName: 'Nunito',
        path: 'assets/fonts/Nunito-Bold.ttf',
        format: 'ttf',
        source: 'unity-sync',
      },
    ];
    const boldRes = filterAndSortFonts(fonts, {
      query: 'negrito',
      usageFilter: 'used-project',
      usageIndex,
    });
    expect(boldRes.map((f) => f.id)).toEqual(['f_bold']);
  });
});
