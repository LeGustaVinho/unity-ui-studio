import {
  FontAsset,
  makeAssetFavoriteKey,
  PrefabAsset,
  SpriteAsset,
  SpriteAtlasAsset,
  UINode,
  UIStudioProject,
  UnityPrefabSummary,
} from '@unity-ui-studio/schema';
import { extractFolderSegments } from './assetFolders';

// ---------------------------------------------------------------------------
// Shared Types
// ---------------------------------------------------------------------------

export type AssetBrowserSubTab =
  | 'all'
  | 'favorites'
  | 'prefabs'
  | 'sprites'
  | 'atlases'
  | 'fonts';

export type AssetViewMode = 'grid-compact' | 'grid-large' | 'list';
export type AssetBackdropMode = 'checker' | 'dark' | 'light';

export type AssetSourceFilter = 'all' | 'unity-sync' | 'local';
export type FontFormatFilter = 'all' | 'ttf' | 'otf' | 'woff2';
export type FontStyleHint = 'all' | 'bold' | 'light' | 'italic' | 'mono';

export type AssetUsageFilter =
  | 'all'
  | 'used-project'
  | 'used-screen'
  | 'unused';

export type SpriteVisualRole =
  | 'buttons'
  | 'icons'
  | 'panels'
  | 'backgrounds'
  | 'bars'
  | 'cards';

export type SpriteShapeFilter = 'all' | 'square' | 'wide' | 'tall';
export type SpriteSizeTier = 'all' | 'small' | 'medium' | 'large';

export type TemplateComplexityFilter =
  | 'all'
  | 'widget'
  | 'component'
  | 'complex';

export type AtlasKindFilter = 'all' | 'atlas' | 'psd';

export type AssetSortMode =
  | 'most-used'
  | 'favorites-first'
  | 'recent'
  | 'name-asc'
  | 'name-desc'
  | 'size-desc'
  | 'size-asc';

export type AssetMatchReason =
  | 'name'
  | 'synonym'
  | 'folder'
  | 'atlas'
  | 'category'
  | 'role'
  | null;

export interface TemplateCatalogItem {
  id: string;
  name: string;
  category: string;
  source: 'local' | 'unity-sync';
  unityPrefabGuid?: string;
  unityAssetPath?: string;
  nodeCount: number;
  loadedPrefab: PrefabAsset | null;
  unitySummary: UnityPrefabSummary | null;
}

export interface AtlasCatalogEntry {
  atlas: SpriteAtlasAsset;
  sprites: SpriteAsset[];
}

export interface AssetUsageIndex {
  spriteProjectCount: Map<string, number>;
  spriteScreenCount: Map<string, number>;
  fontProjectCount: Map<string, number>;
  fontScreenCount: Map<string, number>;
  templateProjectCount: Map<string, number>;
  templateScreenCount: Map<string, number>;
  atlasProjectCount: Map<string, number>;
  atlasScreenCount: Map<string, number>;
}

export interface AssetBrowserFilterState {
  query: string;
  usage: AssetUsageFilter;
  onlyFavorites: boolean;
  source: AssetSourceFilter;
  sortMode: AssetSortMode;
  // Sprite visual facets
  onlyNineSlice: boolean;
  roles: SpriteVisualRole[];
  shape: SpriteShapeFilter;
  sizeTier: SpriteSizeTier;
  atlasId: string; // 'all' | 'unpacked' | specific atlasId
  folder: string; // '' = all folders, otherwise top folder segment
  // Template facets
  templateComplexity: TemplateComplexityFilter;
  onlyInteractiveTemplates: boolean;
  // Atlas facets
  atlasKind: AtlasKindFilter;
  // Font facets
  fontFormat: FontFormatFilter;
  fontStyle: FontStyleHint;
}

export interface AssetFolderChip {
  name: string;
  count: number;
}

export interface AssetFacetCounts {
  sprites: {
    total: number;
    favorites: number;
    usedProject: number;
    usedScreen: number;
    unused: number;
    nineSlice: number;
    roles: Record<SpriteVisualRole, number>;
    shapes: Record<Exclude<SpriteShapeFilter, 'all'>, number>;
    sizes: Record<Exclude<SpriteSizeTier, 'all'>, number>;
    topFolders: AssetFolderChip[];
  };
  templates: {
    total: number;
    favorites: number;
    usedProject: number;
    usedScreen: number;
    unused: number;
    interactive: number;
    complexities: Record<Exclude<TemplateComplexityFilter, 'all'>, number>;
    topFolders: AssetFolderChip[];
  };
  atlases: {
    total: number;
    favorites: number;
    usedProject: number;
    usedScreen: number;
    psd: number;
    spriteAtlas: number;
  };
  fonts: {
    total: number;
    favorites: number;
    usedProject: number;
    usedScreen: number;
    unused: number;
    formats: Record<Exclude<FontFormatFilter, 'all'>, number>;
    styles: Record<Exclude<FontStyleHint, 'all'>, number>;
  };
}

export interface UnifiedAssetFilterResult {
  templates: TemplateCatalogItem[];
  sprites: SpriteAsset[];
  atlases: AtlasCatalogEntry[];
  fonts: FontAsset[];
  matchReasonById: Map<string, { reason: AssetMatchReason; snippet?: string }>;
  counts: AssetFacetCounts;
  /** Cross-tab counts for query-only matches (used for smart zero-results rescue) */
  crossTabQueryCounts: {
    templates: number;
    sprites: number;
    atlases: number;
    fonts: number;
  };
}

// ---------------------------------------------------------------------------
// Core Geometry & Metadata Helpers
// ---------------------------------------------------------------------------

export function hasNineSliceBorder(sprite: SpriteAsset): boolean {
  return (
    sprite.border.left > 0 ||
    sprite.border.right > 0 ||
    sprite.border.top > 0 ||
    sprite.border.bottom > 0
  );
}

export function isPsdAtlas(atlas: SpriteAtlasAsset): boolean {
  return (
    atlas.id.startsWith('unity_psd_') ||
    /\.ps[db]$/i.test(atlas.unityAssetPath ?? atlas.path ?? '')
  );
}

export function buildSpriteToAtlasesMap(
  atlases: SpriteAtlasAsset[]
): Map<string, SpriteAtlasAsset[]> {
  const map = new Map<string, SpriteAtlasAsset[]>();
  for (const atlas of atlases) {
    for (const sid of atlas.spriteIds) {
      let list = map.get(sid);
      if (!list) {
        list = [];
        map.set(sid, list);
      }
      list.push(atlas);
    }
  }
  return map;
}

export function createDefaultAssetFilter(): AssetBrowserFilterState {
  return {
    query: '',
    usage: 'all',
    onlyFavorites: false,
    source: 'all',
    sortMode: 'favorites-first',
    onlyNineSlice: false,
    roles: [],
    shape: 'all',
    sizeTier: 'all',
    atlasId: 'all',
    folder: '',
    templateComplexity: 'all',
    onlyInteractiveTemplates: false,
    atlasKind: 'all',
    fontFormat: 'all',
    fontStyle: 'all',
  };
}

export function countActiveAssetFilters(
  filter: AssetBrowserFilterState,
  subTab: AssetBrowserSubTab = 'all'
): number {
  let count = 0;
  if (filter.usage !== 'all') count++;
  if (filter.onlyFavorites) count++;
  if (filter.source !== 'all') count++;
  if (filter.folder) count++;

  if (subTab === 'sprites' || subTab === 'all' || subTab === 'favorites') {
    if (filter.onlyNineSlice) count++;
    count += filter.roles.length;
    if (filter.shape !== 'all') count++;
    if (filter.sizeTier !== 'all') count++;
    if (filter.atlasId !== 'all') count++;
  }
  if (subTab === 'prefabs' || subTab === 'all') {
    if (filter.templateComplexity !== 'all') count++;
    if (filter.onlyInteractiveTemplates) count++;
  }
  if (subTab === 'atlases' || subTab === 'all') {
    if (filter.atlasKind !== 'all') count++;
  }
  if (subTab === 'fonts' || subTab === 'all') {
    if (filter.fontFormat !== 'all') count++;
    if (filter.fontStyle !== 'all') count++;
  }
  return count;
}

// ---------------------------------------------------------------------------
// Text Normalization & Bilingual UI Design Synonyms (EN / PT / ES)
// ---------------------------------------------------------------------------

export function stripDiacritics(input: string): string {
  return input.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/**
 * Split camelCase / PascalCase / snake_case / kebab-case / slash paths into
 * lowercase accent-free tokens for intuitive matching.
 */
export function tokenizeIdentifier(input: string): string[] {
  if (!input) return [];
  const normalized = stripDiacritics(input)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase();
  return normalized.split(/[^a-z0-9]+/).filter(Boolean);
}

const DESIGN_SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ['button', 'btn', 'cta', 'botao', 'botoes', 'boton', 'botones', 'tab', 'toggle', 'switch', 'checkbox'],
  ['icon', 'icons', 'ico', 'ic', 'icone', 'icones', 'icono', 'iconos', 'glyph', 'symbol', 'simbolo'],
  ['panel', 'panels', 'pnl', 'frame', 'frm', 'moldura', 'molduras', 'painel', 'paineis', 'marco', 'box', 'window', 'janela', 'ventana', 'modal', 'popup', 'dialog', 'container', 'slot', 'tooltip'],
  ['background', 'backgrounds', 'bg', 'bkg', 'fundo', 'fundos', 'fondo', 'fondos', 'backdrop', 'wallpaper', 'splash', 'gradient', 'vignette'],
  ['bar', 'bars', 'barra', 'barras', 'progress', 'progresso', 'progreso', 'slider', 'fill', 'gauge', 'meter', 'hp', 'xp', 'banner', 'ribbon', 'faixa', 'header', 'footer'],
  ['card', 'cards', 'carta', 'cartas', 'tile', 'item', 'avatar', 'portrait', 'retrato', 'hero', 'char', 'character', 'thumb', 'thumbnail'],
  ['close', 'fechar', 'cerrar', 'exit', 'sair', 'cancel', 'cancelar', 'cross'],
  ['coin', 'coins', 'moeda', 'moedas', 'moneda', 'monedas', 'gold', 'ouro', 'oro', 'gem', 'gems', 'gema', 'gemas', 'diamond', 'cash', 'money', 'dinheiro', 'currency'],
  ['star', 'stars', 'estrela', 'estrelas', 'estrella', 'estrellas', 'rating'],
  ['lock', 'locked', 'cadeado', 'trancado', 'bloqueado', 'unlock'],
  ['check', 'checkmark', 'confirm', 'confirmar', 'tick', 'done', 'ok'],
  ['arrow', 'arrows', 'seta', 'setas', 'flecha', 'flechas', 'chevron', 'back', 'voltar', 'volver', 'next', 'prev'],
  ['shop', 'store', 'loja', 'tienda', 'market', 'mercado', 'buy', 'comprar'],
  ['settings', 'config', 'configuracao', 'gear', 'engrenagem', 'engranaje', 'options', 'opcoes'],
  ['play', 'jogar', 'jugar', 'start', 'iniciar', 'go'],
  ['heart', 'coracao', 'corazon', 'life', 'vida', 'health', 'saude'],
  ['badge', 'medal', 'medalha', 'medalla', 'tag', 'label', 'etiqueta', 'pill', 'chip'],
  ['bold', 'negrito', 'negrita', 'heavy', 'black', 'extrabold', 'semibold'],
  ['light', 'leve', 'fino', 'thin', 'extralight', 'hairline'],
  ['italic', 'italico', 'cursiva', 'oblique'],
  ['title', 'titulo', 'heading', 'display'],
  ['9slice', 'nineslice', 'sliced', 'slice'],
];

const SYNONYM_LOOKUP = new Map<string, readonly string[]>();
for (const group of DESIGN_SYNONYM_GROUPS) {
  for (const term of group) {
    const existing = SYNONYM_LOOKUP.get(term);
    if (existing) {
      SYNONYM_LOOKUP.set(term, Array.from(new Set([...existing, ...group])));
    } else {
      SYNONYM_LOOKUP.set(term, group);
    }
  }
}

export function expandDesignSynonyms(token: string): readonly string[] {
  const clean = stripDiacritics(token).toLowerCase().trim();
  if (!clean) return [];
  return SYNONYM_LOOKUP.get(clean) ?? [clean];
}

export interface AssetQueryMatchInput {
  name: string;
  folderPath?: string;
  atlasNames?: string[];
  category?: string;
  extraTerms?: string[];
  roles?: SpriteVisualRole[];
}

export interface AssetQueryMatchResult {
  matched: boolean;
  reason: AssetMatchReason;
  snippet?: string;
}

/**
 * Multi-token, accent-insensitive, design-synonym aware search matcher.
 * Every token in `query` must match directly OR via a UI design synonym across
 * name, folder path, atlas name, category, roles, or extra terms.
 */
export function matchesAssetQuery(
  query: string,
  input: AssetQueryMatchInput
): AssetQueryMatchResult {
  const trimmed = stripDiacritics(query).trim().toLowerCase();
  if (!trimmed) {
    return { matched: true, reason: null };
  }

  const queryTokens = trimmed.split(/\s+/).filter(Boolean);
  if (queryTokens.length === 0) {
    return { matched: true, reason: null };
  }

  const nameLower = stripDiacritics(input.name).toLowerCase();
  const nameTokens = tokenizeIdentifier(input.name);
  const folderLower = stripDiacritics(input.folderPath ?? '').toLowerCase();
  const folderTokens = tokenizeIdentifier(input.folderPath ?? '');
  const atlasList = input.atlasNames ?? [];
  const atlasLower = atlasList.map((a) => stripDiacritics(a).toLowerCase());
  const atlasTokens = atlasList.flatMap((a) => tokenizeIdentifier(a));
  const categoryLower = stripDiacritics(input.category ?? '').toLowerCase();
  const extraLower = (input.extraTerms ?? [])
    .map((e) => stripDiacritics(e).toLowerCase())
    .join(' ');
  const roleTokens = (input.roles ?? []).flatMap((r) => expandDesignSynonyms(r));

  let primaryReason: AssetMatchReason = null;
  let snippet: string | undefined;

  const setReasonIfEmpty = (reason: AssetMatchReason, snip?: string) => {
    if (!primaryReason) {
      primaryReason = reason;
      snippet = snip;
    }
  };

  for (const token of queryTokens) {
    // 1. Direct substring in name
    if (nameLower.includes(token)) {
      setReasonIfEmpty('name');
      continue;
    }

    // 2. Direct substring in folder / atlas / category / extra
    const matchingAtlasIdx = atlasLower.findIndex((a) => a.includes(token));
    if (matchingAtlasIdx >= 0) {
      setReasonIfEmpty('atlas', atlasList[matchingAtlasIdx]);
      continue;
    }
    if (folderLower.includes(token)) {
      setReasonIfEmpty('folder', input.folderPath);
      continue;
    }
    if (categoryLower.includes(token)) {
      setReasonIfEmpty('category', input.category);
      continue;
    }
    if (extraLower.includes(token)) {
      setReasonIfEmpty('name');
      continue;
    }

    // 3. Synonym expansion (exact token match on identifier tokens or role tags,
    //    preventing noisy partial matches like 'ic' inside 'vertical')
    const synonyms = expandDesignSynonyms(token);
    let matchedViaSynonym = false;

    if (synonyms.length > 1) {
      const synonymSet = new Set(synonyms);
      const tokenMatchesSynonym = (candidate: string) => {
        if (synonymSet.has(candidate)) return true;
        // Allow prefix matching for longer synonym stems (len >= 3)
        for (const syn of synonyms) {
          if (syn.length >= 3 && candidate.startsWith(syn)) return true;
        }
        return false;
      };

      if (nameTokens.some(tokenMatchesSynonym)) {
        matchedViaSynonym = true;
        setReasonIfEmpty('synonym', token);
      } else if (folderTokens.some(tokenMatchesSynonym)) {
        matchedViaSynonym = true;
        setReasonIfEmpty('folder', input.folderPath);
      } else if (atlasTokens.some(tokenMatchesSynonym)) {
        matchedViaSynonym = true;
        setReasonIfEmpty('atlas', atlasList[0]);
      } else if (roleTokens.some((r) => synonymSet.has(r))) {
        matchedViaSynonym = true;
        setReasonIfEmpty('role', input.roles?.[0]);
      }
    }

    if (!matchedViaSynonym) {
      return { matched: false, reason: null };
    }
  }

  return { matched: true, reason: primaryReason, snippet };
}

// ---------------------------------------------------------------------------
// Visual Auto-Classification (Zero-Config for Designers)
// ---------------------------------------------------------------------------

export function getSpriteShape(
  sprite: Pick<SpriteAsset, 'width' | 'height'>
): Exclude<SpriteShapeFilter, 'all'> {
  const w = sprite.width || 0;
  const h = sprite.height || 0;
  if (w <= 0 || h <= 0) return 'square';
  const ratio = w / h;
  if (ratio > 1.33) return 'wide';
  if (ratio < 0.75) return 'tall';
  return 'square';
}

export function getSpriteSizeTier(
  sprite: Pick<SpriteAsset, 'width' | 'height'>
): Exclude<SpriteSizeTier, 'all'> {
  const maxDim = Math.max(sprite.width || 0, sprite.height || 0);
  if (maxDim <= 128) return 'small';
  if (maxDim <= 512) return 'medium';
  return 'large';
}

const ROLE_TOKEN_RULES: Record<SpriteVisualRole, ReadonlySet<string>> = {
  buttons: new Set([
    'btn',
    'button',
    'buttons',
    'cta',
    'botao',
    'botoes',
    'boton',
    'tab',
    'tabs',
    'toggle',
    'switch',
    'checkbox',
    'radio',
  ]),
  icons: new Set([
    'ico',
    'ic',
    'icon',
    'icons',
    'icone',
    'icones',
    'icono',
    'glyph',
    'symbol',
    'coin',
    'gold',
    'gem',
    'star',
    'heart',
    'lock',
    'check',
    'close',
    'arrow',
    'gear',
    'settings',
    'currency',
    'badge',
    'trophy',
    'shield',
    'sword',
    'crown',
  ]),
  panels: new Set([
    'pnl',
    'panel',
    'panels',
    'frm',
    'frame',
    'frames',
    'moldura',
    'painel',
    'box',
    'window',
    'modal',
    'popup',
    'dialog',
    'container',
    'slot',
    'slots',
    'tooltip',
    'board',
    'backing',
  ]),
  backgrounds: new Set([
    'bg',
    'bkg',
    'background',
    'backgrounds',
    'backdrop',
    'wallpaper',
    'splash',
    'gradient',
    'vignette',
    'fundo',
    'fondo',
    'sky',
    'pattern',
  ]),
  bars: new Set([
    'bar',
    'bars',
    'barra',
    'progress',
    'slider',
    'fill',
    'gauge',
    'meter',
    'hp',
    'xp',
    'banner',
    'ribbon',
    'header',
    'footer',
    'divider',
    'line',
  ]),
  cards: new Set([
    'card',
    'cards',
    'carta',
    'tile',
    'item',
    'avatar',
    'portrait',
    'hero',
    'char',
    'character',
    'thumb',
    'thumbnail',
    'offer',
    'bundle',
    'chest',
  ]),
};

export function classifySpriteVisualRoles(
  sprite: SpriteAsset,
  folderSegments?: string[]
): SpriteVisualRole[] {
  const roles = new Set<SpriteVisualRole>();
  const tokens = [
    ...tokenizeIdentifier(sprite.name),
    ...tokenizeIdentifier(sprite.unitySpriteName ?? ''),
    ...(folderSegments ?? extractFolderSegments(sprite.unityAssetPath, sprite.path, '')).flatMap(
      (seg) => tokenizeIdentifier(seg)
    ),
  ];

  for (const tok of tokens) {
    for (const role of Object.keys(ROLE_TOKEN_RULES) as SpriteVisualRole[]) {
      if (ROLE_TOKEN_RULES[role].has(tok)) {
        roles.add(role);
      }
    }
  }

  const is9Slice = hasNineSliceBorder(sprite);
  const shape = getSpriteShape(sprite);
  const maxDim = Math.max(sprite.width || 0, sprite.height || 0);
  const minDim = Math.min(sprite.width || 0, sprite.height || 0);

  // Geometric fallbacks so even poorly-named assets (`sprite_01.png`) are discoverable visually!
  if (is9Slice && !roles.has('buttons') && !roles.has('bars')) {
    roles.add('panels');
  }
  if (!is9Slice && shape === 'square' && maxDim > 0 && maxDim <= 128 && roles.size === 0) {
    roles.add('icons');
  }
  if (maxDim >= 700 && minDim >= 400 && !is9Slice) {
    roles.add('backgrounds');
  }
  if (shape === 'wide' && maxDim >= 120 && minDim <= 96 && roles.size === 0) {
    roles.add('bars');
  }

  return Array.from(roles);
}

export function getTemplateComplexity(
  nodeCount: number
): Exclude<TemplateComplexityFilter, 'all'> {
  if (nodeCount <= 10) return 'widget';
  if (nodeCount <= 40) return 'component';
  return 'complex';
}

const INTERACTIVE_COMPONENT_TYPES = new Set([
  'Button',
  'Toggle',
  'ToggleGroup',
  'Slider',
  'TMP_InputField',
  'TMP_Dropdown',
  'ScrollRect',
]);

export function isInteractiveTemplate(item: TemplateCatalogItem): boolean {
  if (item.loadedPrefab) {
    for (const node of Object.values(item.loadedPrefab.nodes)) {
      for (const comp of node.components) {
        if (INTERACTIVE_COMPONENT_TYPES.has(comp.type)) {
          return true;
        }
      }
    }
    return false;
  }
  // Heuristic fallback for unloaded Unity catalog summaries
  const tokens = tokenizeIdentifier(`${item.name} ${item.category}`);
  return tokens.some(
    (tok) =>
      tok === 'btn' ||
      tok === 'button' ||
      tok === 'toggle' ||
      tok === 'slider' ||
      tok === 'input' ||
      tok === 'dropdown' ||
      tok === 'tab' ||
      tok === 'scroll'
  );
}

export function getFontStyleHints(
  font: Pick<FontAsset, 'name' | 'familyName'>
): Exclude<FontStyleHint, 'all'>[] {
  const tokens = new Set([
    ...tokenizeIdentifier(font.name),
    ...tokenizeIdentifier(font.familyName),
  ]);
  const hints: Exclude<FontStyleHint, 'all'>[] = [];
  if (
    tokens.has('bold') ||
    tokens.has('semibold') ||
    tokens.has('extrabold') ||
    tokens.has('heavy') ||
    tokens.has('black')
  ) {
    hints.push('bold');
  }
  if (
    tokens.has('light') ||
    tokens.has('thin') ||
    tokens.has('extralight') ||
    tokens.has('hairline')
  ) {
    hints.push('light');
  }
  if (tokens.has('italic') || tokens.has('oblique')) {
    hints.push('italic');
  }
  if (tokens.has('mono') || tokens.has('monospace') || tokens.has('code')) {
    hints.push('mono');
  }
  return hints;
}

// ---------------------------------------------------------------------------
// Asset Usage Index (Design System Discovery)
// ---------------------------------------------------------------------------

function bumpMap(map: Map<string, number>, key: string | null | undefined): void {
  if (!key) return;
  map.set(key, (map.get(key) ?? 0) + 1);
}

function collectNodeAssetUsage(
  node: UINode,
  spriteCounts: Map<string, number>,
  fontCounts: Map<string, number>,
  templateCounts: Map<string, number>,
  atlasCounts: Map<string, number>
): void {
  if (node.prefabInstance?.prefabId) {
    bumpMap(templateCounts, node.prefabInstance.prefabId);
    for (const ov of node.prefabInstance.overrides ?? []) {
      if (typeof ov.value !== 'string' || !ov.value) continue;
      if (
        ov.propertyPath.endsWith('.spriteId') ||
        ov.propertyPath.endsWith('SpriteId') ||
        ov.propertyPath.endsWith('.textureId')
      ) {
        bumpMap(spriteCounts, ov.value);
      } else if (ov.propertyPath.endsWith('.fontId')) {
        bumpMap(fontCounts, ov.value);
      } else if (ov.propertyPath.endsWith('.spriteAtlasId')) {
        bumpMap(atlasCounts, ov.value);
      }
    }
  }
  for (const comp of node.components) {
    if (comp.type === 'Image') {
      bumpMap(spriteCounts, comp.spriteId);
      bumpMap(atlasCounts, comp.spriteAtlasId);
    } else if (comp.type === 'RawImage') {
      bumpMap(spriteCounts, comp.textureId);
    } else if (comp.type === 'Button') {
      bumpMap(spriteCounts, comp.spriteState?.highlightedSpriteId);
      bumpMap(spriteCounts, comp.spriteState?.pressedSpriteId);
      bumpMap(spriteCounts, comp.spriteState?.selectedSpriteId);
      bumpMap(spriteCounts, comp.spriteState?.disabledSpriteId);
    } else if (comp.type === 'TMP_Text') {
      bumpMap(fontCounts, comp.fontId);
    } else if (comp.type === 'TMP_Dropdown') {
      for (const opt of comp.options ?? []) {
        bumpMap(spriteCounts, opt.imageId);
      }
    }
  }
}

export function createEmptyAssetUsageIndex(): AssetUsageIndex {
  return {
    spriteProjectCount: new Map(),
    spriteScreenCount: new Map(),
    fontProjectCount: new Map(),
    fontScreenCount: new Map(),
    templateProjectCount: new Map(),
    templateScreenCount: new Map(),
    atlasProjectCount: new Map(),
    atlasScreenCount: new Map(),
  };
}

/**
 * Single-pass O(N) scan of the project's screens, alternatives, and prefabs
 * to count where every sprite, font, template, and atlas is actively used.
 */
export function buildAssetUsageIndex(
  project: UIStudioProject,
  activeScreenId: string | null,
  activeAlternativeId?: string | null
): AssetUsageIndex {
  const index = createEmptyAssetUsageIndex();

  const scanNodes = (nodes: Record<string, UINode> | undefined, isCurrentScreen: boolean) => {
    if (!nodes) return;
    for (const node of Object.values(nodes)) {
      collectNodeAssetUsage(
        node,
        index.spriteProjectCount,
        index.fontProjectCount,
        index.templateProjectCount,
        index.atlasProjectCount
      );
      if (isCurrentScreen) {
        collectNodeAssetUsage(
          node,
          index.spriteScreenCount,
          index.fontScreenCount,
          index.templateScreenCount,
          index.atlasScreenCount
        );
      }
    }
  };

  for (const screen of Object.values(project.screens)) {
    const isActiveScreen = screen.id === activeScreenId;
    const isBaseActive = isActiveScreen && !activeAlternativeId;
    scanNodes(screen.nodes, isBaseActive);

    if (screen.alternatives) {
      for (const alt of Object.values(screen.alternatives)) {
        const isActiveAlt = isActiveScreen && alt.id === activeAlternativeId;
        if (alt.kind === 'standalone' && alt.nodes) {
          scanNodes(alt.nodes, isActiveAlt);
        } else {
          if (alt.extraNodes) {
            scanNodes(alt.extraNodes, isActiveAlt);
          }
          if (alt.overrides) {
            for (const ov of alt.overrides) {
              if (typeof ov.value !== 'string' || !ov.value) continue;
              if (
                ov.propertyPath.endsWith('.spriteId') ||
                ov.propertyPath.endsWith('SpriteId')
              ) {
                bumpMap(index.spriteProjectCount, ov.value);
                if (isActiveAlt) bumpMap(index.spriteScreenCount, ov.value);
              } else if (ov.propertyPath.endsWith('.fontId')) {
                bumpMap(index.fontProjectCount, ov.value);
                if (isActiveAlt) bumpMap(index.fontScreenCount, ov.value);
              } else if (ov.propertyPath.endsWith('.spriteAtlasId')) {
                bumpMap(index.atlasProjectCount, ov.value);
                if (isActiveAlt) bumpMap(index.atlasScreenCount, ov.value);
              }
            }
          }
          // For linked alternatives, base screen nodes are also rendered on this screen
          if (isActiveAlt) {
            for (const node of Object.values(screen.nodes)) {
              collectNodeAssetUsage(
                node,
                index.spriteScreenCount,
                index.fontScreenCount,
                index.templateScreenCount,
                index.atlasScreenCount
              );
            }
          }
        }
      }
    }
  }

  for (const prefab of Object.values(project.prefabs)) {
    scanNodes(prefab.nodes, false);
  }

  // Propagate sprite usage up to owning atlases so "Used in Project" works on Atlases too
  for (const atlas of Object.values(project.assets.spriteAtlases ?? {})) {
    let projTotal = index.atlasProjectCount.get(atlas.id) ?? 0;
    let scrTotal = index.atlasScreenCount.get(atlas.id) ?? 0;
    for (const sid of atlas.spriteIds) {
      projTotal += index.spriteProjectCount.get(sid) ?? 0;
      scrTotal += index.spriteScreenCount.get(sid) ?? 0;
    }
    if (projTotal > 0) index.atlasProjectCount.set(atlas.id, projTotal);
    if (scrTotal > 0) index.atlasScreenCount.set(atlas.id, scrTotal);
  }

  return index;
}

// ---------------------------------------------------------------------------
// Top Folder Collections Extractor
// ---------------------------------------------------------------------------

export function extractTopAssetFolders(
  paths: Array<string[]>,
  maxItems = 8
): AssetFolderChip[] {
  const counts = new Map<string, number>();
  for (const segments of paths) {
    if (segments.length === 0) continue;
    // Prefer the most specific meaningful folder (last segment, or first if depth 1)
    const label = segments[segments.length - 1];
    if (!label) continue;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.name.localeCompare(b.name)))
    .slice(0, maxItems);
}

// ---------------------------------------------------------------------------
// Unified Filtering, Facet Counting & Sorting
// ---------------------------------------------------------------------------

export interface UnifiedAssetFilterParams {
  templates: TemplateCatalogItem[];
  sprites: SpriteAsset[];
  atlases: AtlasCatalogEntry[];
  fonts: FontAsset[];
  filter: AssetBrowserFilterState;
  usageIndex: AssetUsageIndex;
  favoriteKeys: Set<string>;
  recentSpriteIds?: string[];
  recentFontIds?: string[];
  localFallbackLabel?: string;
}

function matchesUsageFilter(
  usageFilter: AssetUsageFilter,
  projectCount: number,
  screenCount: number
): boolean {
  if (usageFilter === 'all') return true;
  if (usageFilter === 'used-project') return projectCount > 0;
  if (usageFilter === 'used-screen') return screenCount > 0;
  return projectCount === 0;
}

export function filterAssetsUnified({
  templates,
  sprites,
  atlases,
  fonts,
  filter,
  usageIndex,
  favoriteKeys,
  recentSpriteIds = [],
  recentFontIds = [],
  localFallbackLabel = 'Local',
}: UnifiedAssetFilterParams): UnifiedAssetFilterResult {
  const rawAtlases = atlases.map((e) => e.atlas);
  const spriteToAtlases = buildSpriteToAtlasesMap(rawAtlases);
  const matchReasonById = new Map<
    string,
    { reason: AssetMatchReason; snippet?: string }
  >();

  // --- Counts initialization ---
  const counts: AssetFacetCounts = {
    sprites: {
      total: sprites.length,
      favorites: 0,
      usedProject: 0,
      usedScreen: 0,
      unused: 0,
      nineSlice: 0,
      roles: {
        buttons: 0,
        icons: 0,
        panels: 0,
        backgrounds: 0,
        bars: 0,
        cards: 0,
      },
      shapes: { square: 0, wide: 0, tall: 0 },
      sizes: { small: 0, medium: 0, large: 0 },
      topFolders: [],
    },
    templates: {
      total: templates.length,
      favorites: 0,
      usedProject: 0,
      usedScreen: 0,
      unused: 0,
      interactive: 0,
      complexities: { widget: 0, component: 0, complex: 0 },
      topFolders: [],
    },
    atlases: {
      total: atlases.length,
      favorites: 0,
      usedProject: 0,
      usedScreen: 0,
      psd: 0,
      spriteAtlas: 0,
    },
    fonts: {
      total: fonts.length,
      favorites: 0,
      usedProject: 0,
      usedScreen: 0,
      unused: 0,
      formats: { ttf: 0, otf: 0, woff2: 0 },
      styles: { bold: 0, light: 0, italic: 0, mono: 0 },
    },
  };

  let crossTabSprites = 0;
  let crossTabTemplates = 0;
  let crossTabAtlases = 0;
  let crossTabFonts = 0;

  // --- 1. Sprites ---
  const spriteFolderPaths: string[][] = [];
  const filteredSprites: SpriteAsset[] = [];

  for (const sp of sprites) {
    const isFav = favoriteKeys.has(makeAssetFavoriteKey('sprite', sp.id));
    const projUse = usageIndex.spriteProjectCount.get(sp.id) ?? 0;
    const scrUse = usageIndex.spriteScreenCount.get(sp.id) ?? 0;
    const is9s = hasNineSliceBorder(sp);
    const segments = extractFolderSegments(
      sp.unityAssetPath,
      sp.path,
      localFallbackLabel
    );
    spriteFolderPaths.push(segments);
    const folderLabel = segments[segments.length - 1] ?? '';
    const folderPath = segments.join('/');
    const roles = classifySpriteVisualRoles(sp, segments);
    const shape = getSpriteShape(sp);
    const sizeTier = getSpriteSizeTier(sp);
    const owningAtlases = spriteToAtlases.get(sp.id) ?? [];

    if (isFav) counts.sprites.favorites++;
    if (projUse > 0) counts.sprites.usedProject++;
    else counts.sprites.unused++;
    if (scrUse > 0) counts.sprites.usedScreen++;
    if (is9s) counts.sprites.nineSlice++;
    for (const r of roles) counts.sprites.roles[r]++;
    counts.sprites.shapes[shape]++;
    counts.sprites.sizes[sizeTier]++;

    const qRes = matchesAssetQuery(filter.query, {
      name: sp.name,
      folderPath,
      atlasNames: owningAtlases.map((a) => a.name),
      extraTerms: [
        sp.unitySpriteName ?? '',
        `${sp.width}x${sp.height}`,
        is9s ? '9slice nineslice sliced' : '',
        shape,
      ],
      roles,
    });
    if (qRes.matched) crossTabSprites++;
    if (!qRes.matched) continue;

    if (filter.onlyFavorites && !isFav) continue;
    if (!matchesUsageFilter(filter.usage, projUse, scrUse)) continue;
    if (filter.source !== 'all' && sp.source !== filter.source) continue;
    if (filter.onlyNineSlice && !is9s) continue;
    if (
      filter.roles.length > 0 &&
      !filter.roles.some((r) => roles.includes(r))
    ) {
      continue;
    }
    if (filter.shape !== 'all' && shape !== filter.shape) continue;
    if (filter.sizeTier !== 'all' && sizeTier !== filter.sizeTier) continue;
    if (filter.folder && folderLabel !== filter.folder) continue;

    if (filter.atlasId === 'unpacked') {
      if (owningAtlases.length > 0) continue;
    } else if (filter.atlasId && filter.atlasId !== 'all') {
      if (!owningAtlases.some((a) => a.id === filter.atlasId)) continue;
    }

    if (qRes.reason) {
      matchReasonById.set(`sprite:${sp.id}`, {
        reason: qRes.reason,
        snippet: qRes.snippet,
      });
    }
    filteredSprites.push(sp);
  }
  counts.sprites.topFolders = extractTopAssetFolders(spriteFolderPaths);

  const recentSpriteRank = new Map<string, number>();
  recentSpriteIds.forEach((id, i) => recentSpriteRank.set(id, i));

  filteredSprites.sort((a, b) => {
    if (filter.sortMode === 'most-used') {
      const ua = usageIndex.spriteProjectCount.get(a.id) ?? 0;
      const ub = usageIndex.spriteProjectCount.get(b.id) ?? 0;
      if (ub !== ua) return ub - ua;
      const sa = usageIndex.spriteScreenCount.get(a.id) ?? 0;
      const sb = usageIndex.spriteScreenCount.get(b.id) ?? 0;
      if (sb !== sa) return sb - sa;
      return a.name.localeCompare(b.name);
    }
    if (filter.sortMode === 'favorites-first') {
      const fa = favoriteKeys.has(makeAssetFavoriteKey('sprite', a.id)) ? 0 : 1;
      const fb = favoriteKeys.has(makeAssetFavoriteKey('sprite', b.id)) ? 0 : 1;
      if (fa !== fb) return fa - fb;
      return a.name.localeCompare(b.name);
    }
    if (filter.sortMode === 'recent') {
      const ra = recentSpriteRank.get(a.id) ?? Number.MAX_SAFE_INTEGER;
      const rb = recentSpriteRank.get(b.id) ?? Number.MAX_SAFE_INTEGER;
      if (ra !== rb) return ra - rb;
      return a.name.localeCompare(b.name);
    }
    if (filter.sortMode === 'name-desc') return b.name.localeCompare(a.name);
    if (filter.sortMode === 'size-desc') {
      const diff = (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0);
      return diff !== 0 ? diff : a.name.localeCompare(b.name);
    }
    if (filter.sortMode === 'size-asc') {
      const diff = (a.width || 0) * (a.height || 0) - (b.width || 0) * (b.height || 0);
      return diff !== 0 ? diff : a.name.localeCompare(b.name);
    }
    return a.name.localeCompare(b.name);
  });

  // --- 2. Templates / Prefabs ---
  const templateFolderPaths: string[][] = [];
  const filteredTemplates: TemplateCatalogItem[] = [];

  for (const tpl of templates) {
    const isFav = favoriteKeys.has(makeAssetFavoriteKey('template', tpl.id));
    const projUse = usageIndex.templateProjectCount.get(tpl.id) ?? 0;
    const scrUse = usageIndex.templateScreenCount.get(tpl.id) ?? 0;
    const complexity = getTemplateComplexity(tpl.nodeCount);
    const interactive = isInteractiveTemplate(tpl);
    const segments = tpl.unityAssetPath
      ? extractFolderSegments(tpl.unityAssetPath, undefined, localFallbackLabel)
      : tpl.category
        ? [tpl.category]
        : [localFallbackLabel];
    templateFolderPaths.push(segments);
    const folderLabel = segments[segments.length - 1] ?? '';
    const folderPath = segments.join('/');

    if (isFav) counts.templates.favorites++;
    if (projUse > 0) counts.templates.usedProject++;
    else counts.templates.unused++;
    if (scrUse > 0) counts.templates.usedScreen++;
    if (interactive) counts.templates.interactive++;
    counts.templates.complexities[complexity]++;

    const qRes = matchesAssetQuery(filter.query, {
      name: tpl.name,
      folderPath,
      category: tpl.category,
      extraTerms: [
        complexity,
        interactive ? 'interactive button' : '',
        tpl.source === 'unity-sync' ? 'unity prefab' : 'local template',
      ],
    });
    if (qRes.matched) crossTabTemplates++;
    if (!qRes.matched) continue;

    if (filter.onlyFavorites && !isFav) continue;
    if (!matchesUsageFilter(filter.usage, projUse, scrUse)) continue;
    if (filter.source !== 'all' && tpl.source !== filter.source) continue;
    if (
      filter.templateComplexity !== 'all' &&
      complexity !== filter.templateComplexity
    ) {
      continue;
    }
    if (filter.onlyInteractiveTemplates && !interactive) continue;
    if (filter.folder && folderLabel !== filter.folder) continue;

    if (qRes.reason) {
      matchReasonById.set(`template:${tpl.id}`, {
        reason: qRes.reason,
        snippet: qRes.snippet,
      });
    }
    filteredTemplates.push(tpl);
  }
  counts.templates.topFolders = extractTopAssetFolders(templateFolderPaths);

  filteredTemplates.sort((a, b) => {
    if (filter.sortMode === 'most-used') {
      const ua = usageIndex.templateProjectCount.get(a.id) ?? 0;
      const ub = usageIndex.templateProjectCount.get(b.id) ?? 0;
      if (ub !== ua) return ub - ua;
      return a.name.localeCompare(b.name);
    }
    if (filter.sortMode === 'favorites-first') {
      const fa = favoriteKeys.has(makeAssetFavoriteKey('template', a.id)) ? 0 : 1;
      const fb = favoriteKeys.has(makeAssetFavoriteKey('template', b.id)) ? 0 : 1;
      if (fa !== fb) return fa - fb;
      return a.name.localeCompare(b.name);
    }
    if (filter.sortMode === 'name-desc') return b.name.localeCompare(a.name);
    if (filter.sortMode === 'size-desc') {
      return b.nodeCount !== a.nodeCount
        ? b.nodeCount - a.nodeCount
        : a.name.localeCompare(b.name);
    }
    if (filter.sortMode === 'size-asc') {
      return a.nodeCount !== b.nodeCount
        ? a.nodeCount - b.nodeCount
        : a.name.localeCompare(b.name);
    }
    return a.name.localeCompare(b.name);
  });

  // --- 3. Atlases & PSDs ---
  const filteredAtlases: AtlasCatalogEntry[] = [];

  for (const entry of atlases) {
    const { atlas, sprites: resolvedSprites } = entry;
    const isFav = favoriteKeys.has(makeAssetFavoriteKey('atlas', atlas.id));
    const projUse = usageIndex.atlasProjectCount.get(atlas.id) ?? 0;
    const scrUse = usageIndex.atlasScreenCount.get(atlas.id) ?? 0;
    const psd = isPsdAtlas(atlas);
    const folderPath = extractFolderSegments(
      atlas.unityAssetPath,
      atlas.path,
      localFallbackLabel
    ).join('/');

    if (isFav) counts.atlases.favorites++;
    if (projUse > 0) counts.atlases.usedProject++;
    if (scrUse > 0) counts.atlases.usedScreen++;
    if (psd) counts.atlases.psd++;
    else counts.atlases.spriteAtlas++;

    const atlasQRes = matchesAssetQuery(filter.query, {
      name: atlas.name,
      folderPath,
      extraTerms: [psd ? 'psd photoshop layer' : 'spriteatlas atlas sheet'],
    });
    const matchingInnerSprites = filter.query.trim()
      ? resolvedSprites.filter((sp) =>
          matchesAssetQuery(filter.query, { name: sp.name }).matched
        )
      : resolvedSprites;

    const queryMatched = atlasQRes.matched || matchingInnerSprites.length > 0;
    if (queryMatched) crossTabAtlases++;
    if (!queryMatched) continue;

    if (filter.onlyFavorites && !isFav) continue;
    if (!matchesUsageFilter(filter.usage, projUse, scrUse)) continue;
    if (filter.source !== 'all' && atlas.source !== filter.source) continue;
    if (filter.atlasKind === 'psd' && !psd) continue;
    if (filter.atlasKind === 'atlas' && psd) continue;

    filteredAtlases.push({
      atlas,
      sprites: atlasQRes.matched ? resolvedSprites : matchingInnerSprites,
    });
  }

  filteredAtlases.sort((a, b) => {
    if (filter.sortMode === 'most-used') {
      const ua = usageIndex.atlasProjectCount.get(a.atlas.id) ?? 0;
      const ub = usageIndex.atlasProjectCount.get(b.atlas.id) ?? 0;
      if (ub !== ua) return ub - ua;
    }
    if (filter.sortMode === 'favorites-first') {
      const fa = favoriteKeys.has(makeAssetFavoriteKey('atlas', a.atlas.id)) ? 0 : 1;
      const fb = favoriteKeys.has(makeAssetFavoriteKey('atlas', b.atlas.id)) ? 0 : 1;
      if (fa !== fb) return fa - fb;
    }
    if (filter.sortMode === 'name-desc') {
      return b.atlas.name.localeCompare(a.atlas.name);
    }
    if (filter.sortMode === 'size-desc') {
      return b.sprites.length !== a.sprites.length
        ? b.sprites.length - a.sprites.length
        : a.atlas.name.localeCompare(b.atlas.name);
    }
    if (filter.sortMode === 'size-asc') {
      return a.sprites.length !== b.sprites.length
        ? a.sprites.length - b.sprites.length
        : a.atlas.name.localeCompare(b.atlas.name);
    }
    return a.atlas.name.localeCompare(b.atlas.name);
  });

  // --- 4. Fonts ---
  const filteredFonts: FontAsset[] = [];
  const recentFontRank = new Map<string, number>();
  recentFontIds.forEach((id, i) => recentFontRank.set(id, i));

  for (const f of fonts) {
    const isFav = favoriteKeys.has(makeAssetFavoriteKey('font', f.id));
    const projUse = usageIndex.fontProjectCount.get(f.id) ?? 0;
    const scrUse = usageIndex.fontScreenCount.get(f.id) ?? 0;
    const styleHints = getFontStyleHints(f);
    const folderPath = extractFolderSegments(
      f.unityAssetPath,
      f.path,
      localFallbackLabel
    ).join('/');

    if (isFav) counts.fonts.favorites++;
    if (projUse > 0) counts.fonts.usedProject++;
    else counts.fonts.unused++;
    if (scrUse > 0) counts.fonts.usedScreen++;
    if (f.format in counts.fonts.formats) {
      counts.fonts.formats[f.format]++;
    }
    for (const h of styleHints) counts.fonts.styles[h]++;

    const qRes = matchesAssetQuery(filter.query, {
      name: f.name,
      folderPath,
      extraTerms: [f.familyName, f.format, ...styleHints],
    });
    if (qRes.matched) crossTabFonts++;
    if (!qRes.matched) continue;

    if (filter.onlyFavorites && !isFav) continue;
    if (!matchesUsageFilter(filter.usage, projUse, scrUse)) continue;
    if (filter.source !== 'all' && f.source !== filter.source) continue;
    if (filter.fontFormat !== 'all' && f.format !== filter.fontFormat) continue;
    if (
      filter.fontStyle !== 'all' &&
      !styleHints.includes(filter.fontStyle)
    ) {
      continue;
    }

    if (qRes.reason) {
      matchReasonById.set(`font:${f.id}`, {
        reason: qRes.reason,
        snippet: qRes.snippet,
      });
    }
    filteredFonts.push(f);
  }

  filteredFonts.sort((a, b) => {
    if (filter.sortMode === 'most-used') {
      const ua = usageIndex.fontProjectCount.get(a.id) ?? 0;
      const ub = usageIndex.fontProjectCount.get(b.id) ?? 0;
      if (ub !== ua) return ub - ua;
      return a.name.localeCompare(b.name);
    }
    if (filter.sortMode === 'favorites-first') {
      const fa = favoriteKeys.has(makeAssetFavoriteKey('font', a.id)) ? 0 : 1;
      const fb = favoriteKeys.has(makeAssetFavoriteKey('font', b.id)) ? 0 : 1;
      if (fa !== fb) return fa - fb;
      return a.name.localeCompare(b.name);
    }
    if (filter.sortMode === 'recent') {
      const ra = recentFontRank.get(a.id) ?? Number.MAX_SAFE_INTEGER;
      const rb = recentFontRank.get(b.id) ?? Number.MAX_SAFE_INTEGER;
      if (ra !== rb) return ra - rb;
      return a.name.localeCompare(b.name);
    }
    if (filter.sortMode === 'name-desc') return b.name.localeCompare(a.name);
    return a.name.localeCompare(b.name);
  });

  return {
    templates: filteredTemplates,
    sprites: filteredSprites,
    atlases: filteredAtlases,
    fonts: filteredFonts,
    matchReasonById,
    counts,
    crossTabQueryCounts: {
      templates: crossTabTemplates,
      sprites: crossTabSprites,
      atlases: crossTabAtlases,
      fonts: crossTabFonts,
    },
  };
}
