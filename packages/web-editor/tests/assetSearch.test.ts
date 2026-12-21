import { describe, expect, it } from 'vitest';
import {
  createBlankProject,
  createDefaultComponent,
  createNode,
  FontAsset,
  SpriteAsset,
  SpriteAtlasAsset,
} from '@unity-ui-studio/schema';
import {
  buildAssetUsageIndex,
  classifySpriteVisualRoles,
  createDefaultAssetFilter,
  expandDesignSynonyms,
  filterAssetsUnified,
  getFontStyleHints,
  getSpriteShape,
  getSpriteSizeTier,
  getTemplateComplexity,
  matchesAssetQuery,
  TemplateCatalogItem,
} from '../src/utils/assetSearch';

function makeSprite(overrides: Partial<SpriteAsset> & { id: string; name: string }): SpriteAsset {
  return {
    path: `assets/sprites/${overrides.name}.png`,
    width: 64,
    height: 64,
    pixelsPerUnit: 100,
    border: { left: 0, right: 0, top: 0, bottom: 0 },
    pivot: { x: 0.5, y: 0.5 },
    source: 'unity-sync',
    ...overrides,
  };
}

function makeFont(overrides: Partial<FontAsset> & { id: string; name: string }): FontAsset {
  return {
    familyName: overrides.name,
    path: `assets/fonts/${overrides.name}.ttf`,
    format: 'ttf',
    source: 'unity-sync',
    ...overrides,
  };
}

describe('Visual Asset Search, Usage Index & Designer Discovery Engine', () => {
  it('supports EN / PT / ES UI design synonyms and accent-insensitive camelCase matching', () => {
    expect(expandDesignSynonyms('botão')).toContain('btn');
    expect(expandDesignSynonyms('ícone')).toContain('ico');
    expect(expandDesignSynonyms('fundo')).toContain('bg');
    expect(expandDesignSynonyms('moldura')).toContain('pnl');

    // Portuguese designer searches "botão" and finds Unity engineering name "BtnPrimaryGreen"
    const btnRes = matchesAssetQuery('botão', { name: 'BtnPrimaryGreen' });
    expect(btnRes.matched).toBe(true);
    expect(btnRes.reason).toBe('synonym');

    // Designer searches "ícone moeda" -> finds "ico_gold_coin_01"
    const coinRes = matchesAssetQuery('ícone moeda', {
      name: 'ico_gold_coin_01',
    });
    expect(coinRes.matched).toBe(true);

    // Designer searches "fundo loja" -> finds "BG_Shop_Dark"
    const bgRes = matchesAssetQuery('fundo loja', { name: 'BG_Shop_Dark' });
    expect(bgRes.matched).toBe(true);

    // Designer searches "moldura" -> finds "pnl_popup_frame_9s"
    const panelRes = matchesAssetQuery('moldura', {
      name: 'pnl_popup_frame_9s',
    });
    expect(panelRes.matched).toBe(true);

    // Spanish designer searches "cerrar" -> finds "btn_close_red"
    const closeRes = matchesAssetQuery('cerrar', { name: 'btn_close_red' });
    expect(closeRes.matched).toBe(true);
  });

  it('auto-classifies sprite visual roles, proportions, and size tiers without manual tags', () => {
    const icon = makeSprite({ id: 's1', name: 'sprite_01', width: 64, height: 64 });
    expect(getSpriteShape(icon)).toBe('square');
    expect(getSpriteSizeTier(icon)).toBe('small');
    expect(classifySpriteVisualRoles(icon)).toContain('icons');

    const nineSlicePanel = makeSprite({
      id: 's2',
      name: 'generic_box',
      width: 200,
      height: 120,
      border: { left: 16, right: 16, top: 16, bottom: 16 },
    });
    expect(getSpriteShape(nineSlicePanel)).toBe('wide');
    expect(getSpriteSizeTier(nineSlicePanel)).toBe('medium');
    expect(classifySpriteVisualRoles(nineSlicePanel)).toContain('panels');

    const bg = makeSprite({ id: 's3', name: 'art_09', width: 1080, height: 1920 });
    expect(getSpriteShape(bg)).toBe('tall');
    expect(getSpriteSizeTier(bg)).toBe('large');
    expect(classifySpriteVisualRoles(bg)).toContain('backgrounds');

    const btn = makeSprite({
      id: 's4',
      name: 'cta_play',
      unityAssetPath: 'Assets/UI/Buttons/cta_play.png',
      width: 240,
      height: 80,
    });
    expect(classifySpriteVisualRoles(btn)).toContain('buttons');

    expect(getTemplateComplexity(4)).toBe('widget');
    expect(getTemplateComplexity(22)).toBe('component');
    expect(getTemplateComplexity(85)).toBe('complex');
    expect(getFontStyleHints(makeFont({ id: 'f1', name: 'Inter-BoldItalic' }))).toEqual([
      'bold',
      'italic',
    ]);
  });

  it('builds Design System usage index across screens and filters by Used in Project / This Screen / Most Used', () => {
    const project = createBlankProject('Discovery Test');
    const featId = project.featureOrder[0];
    const scr1Id = project.features[featId].screenIds[0];
    const scr1 = project.screens[scr1Id];

    const spBtn = makeSprite({
      id: 'sp_btn',
      name: 'btn_primary',
      width: 220,
      height: 80,
      border: { left: 12, right: 12, top: 12, bottom: 12 },
      unityAssetPath: 'Assets/UI/Buttons/btn_primary.png',
    });
    const spIcon = makeSprite({
      id: 'sp_ico',
      name: 'ico_coin',
      width: 64,
      height: 64,
      unityAssetPath: 'Assets/UI/Icons/ico_coin.png',
    });
    const spUnused = makeSprite({
      id: 'sp_unused',
      name: 'legacy_bg',
      width: 1080,
      height: 1920,
      unityAssetPath: 'Assets/UI/Legacy/legacy_bg.png',
    });
    const fTitle = makeFont({ id: 'f_title', name: 'Fredoka-Bold', format: 'ttf' });
    const fUnused = makeFont({ id: 'f_unused', name: 'MonoCode-Light', format: 'otf' });

    project.assets.sprites = {
      [spBtn.id]: spBtn,
      [spIcon.id]: spIcon,
      [spUnused.id]: spUnused,
    };
    project.assets.fonts = {
      [fTitle.id]: fTitle,
      [fUnused.id]: fUnused,
    };

    const imgComp1 = { ...createDefaultComponent('Image'), spriteId: 'sp_btn' };
    const imgComp2 = { ...createDefaultComponent('Image'), spriteId: 'sp_btn' };
    const icoComp = { ...createDefaultComponent('Image'), spriteId: 'sp_ico' };
    const txtComp = { ...createDefaultComponent('TMP_Text'), fontId: 'f_title' };

    const n1 = createNode('Btn1', scr1.rootNodeId, {}, [imgComp1], 'n1');
    const n2 = createNode('Btn2', scr1.rootNodeId, {}, [imgComp2], 'n2');
    const n3 = createNode('CoinIcon', scr1.rootNodeId, {}, [icoComp], 'n3');
    const n4 = createNode('Title', scr1.rootNodeId, {}, [txtComp], 'n4');
    scr1.nodes[n1.id] = n1;
    scr1.nodes[n2.id] = n2;
    scr1.nodes[n3.id] = n3;
    scr1.nodes[n4.id] = n4;
    scr1.nodes[scr1.rootNodeId].childrenIds.push(n1.id, n2.id, n3.id, n4.id);

    const usage = buildAssetUsageIndex(project, scr1Id);
    expect(usage.spriteProjectCount.get('sp_btn')).toBe(2);
    expect(usage.spriteScreenCount.get('sp_btn')).toBe(2);
    expect(usage.spriteProjectCount.get('sp_ico')).toBe(1);
    expect(usage.spriteProjectCount.get('sp_unused')).toBeUndefined();
    expect(usage.fontProjectCount.get('f_title')).toBe(1);

    const baseTemplates: TemplateCatalogItem[] = [
      {
        id: 'tpl_shop_btn',
        name: 'ShopBuyButton',
        category: 'Buttons',
        source: 'local',
        nodeCount: 4,
        loadedPrefab: null,
        unitySummary: null,
      },
    ];
    const atlases: Array<{ atlas: SpriteAtlasAsset; sprites: SpriteAsset[] }> = [];

    // Filter: Used in Project + Sort: Most Used
    const usedRes = filterAssetsUnified({
      templates: baseTemplates,
      sprites: [spUnused, spIcon, spBtn],
      atlases,
      fonts: [fUnused, fTitle],
      filter: {
        ...createDefaultAssetFilter(),
        usage: 'used-project',
        sortMode: 'most-used',
      },
      usageIndex: usage,
      favoriteKeys: new Set(),
    });
    expect(usedRes.sprites.map((s) => s.id)).toEqual(['sp_btn', 'sp_ico']);
    expect(usedRes.fonts.map((f) => f.id)).toEqual(['f_title']);
    expect(usedRes.counts.sprites.usedProject).toBe(2);
    expect(usedRes.counts.sprites.unused).toBe(1);

    // Filter: Unused only
    const unusedRes = filterAssetsUnified({
      templates: baseTemplates,
      sprites: [spUnused, spIcon, spBtn],
      atlases,
      fonts: [fUnused, fTitle],
      filter: { ...createDefaultAssetFilter(), usage: 'unused' },
      usageIndex: usage,
      favoriteKeys: new Set(),
    });
    expect(unusedRes.sprites.map((s) => s.id)).toEqual(['sp_unused']);

    // Cross-tab query counts: searching "shop" finds the template even if user is on Sprites tab
    const shopRes = filterAssetsUnified({
      templates: baseTemplates,
      sprites: [spUnused, spIcon, spBtn],
      atlases,
      fonts: [fUnused, fTitle],
      filter: { ...createDefaultAssetFilter(), query: 'loja' },
      usageIndex: usage,
      favoriteKeys: new Set(),
    });
    expect(shopRes.crossTabQueryCounts.templates).toBe(1);
    expect(shopRes.crossTabQueryCounts.sprites).toBe(0);

    // Prefab instance overrides also contribute to asset usage counts
    const instNode = createNode('Inst', scr1.rootNodeId, {}, [], 'n_inst');
    instNode.prefabInstance = {
      prefabId: 'tpl_shop_btn',
      overrides: [
        {
          targetRelativeId: 'child_bg',
          propertyPath: 'components.Image.spriteId',
          value: 'sp_unused',
        },
        {
          targetRelativeId: 'child_label',
          propertyPath: 'components.TMP_Text.fontId',
          value: 'f_unused',
        },
      ],
    };
    scr1.nodes[instNode.id] = instNode;
    scr1.nodes[scr1.rootNodeId].childrenIds.push(instNode.id);

    const usageWithOverrides = buildAssetUsageIndex(project, scr1Id);
    expect(usageWithOverrides.templateProjectCount.get('tpl_shop_btn')).toBe(1);
    expect(usageWithOverrides.spriteScreenCount.get('sp_unused')).toBe(1);
    expect(usageWithOverrides.fontScreenCount.get('f_unused')).toBe(1);
  });

  it('filters and classifies 3,000 sprites well within interactive frame budget (< 120ms)', () => {
    const sprites: SpriteAsset[] = [];
    for (let i = 0; i < 3000; i++) {
      const kind = i % 3;
      sprites.push(
        makeSprite({
          id: `sp_${i}`,
          name:
            kind === 0
              ? `btn_action_${i}`
              : kind === 1
                ? `ico_reward_${i}`
                : `pnl_window_${i}`,
          width: kind === 0 ? 240 : kind === 1 ? 64 : 512,
          height: kind === 0 ? 80 : kind === 1 ? 64 : 512,
          border:
            kind === 2
              ? { left: 16, right: 16, top: 16, bottom: 16 }
              : { left: 0, right: 0, top: 0, bottom: 0 },
          unityAssetPath: `Assets/UI/Group_${i % 10}/item_${i}.png`,
        })
      );
    }

    const t0 = performance.now();
    const res = filterAssetsUnified({
      templates: [],
      sprites,
      atlases: [],
      fonts: [],
      filter: {
        ...createDefaultAssetFilter(),
        query: 'botão',
        shape: 'wide',
      },
      usageIndex: buildAssetUsageIndex(createBlankProject('Perf'), null),
      favoriteKeys: new Set(),
    });
    const elapsedMs = performance.now() - t0;

    expect(res.sprites.length).toBe(1000);
    expect(res.counts.sprites.topFolders.length).toBe(8);
    expect(elapsedMs).toBeLessThan(120);
  });
});
