import React from 'react';
import { SpriteAtlasAsset } from '@unity-ui-studio/schema';
import {
  CheckSquare,
  Folder,
  FolderTree,
  Grid2x2,
  Grid3x3,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  List,
  Maximize2,
  Monitor,
  MousePointerClick,
  RectangleHorizontal,
  RectangleVertical,
  Scissors,
  Search,
  SlidersHorizontal,
  Sparkles,
  Square,
  Star,
  Type,
  X,
} from 'lucide-react';
import { type TranslationKey, useI18n } from '../../i18n';
import {
  AssetBackdropMode,
  AssetBrowserFilterState,
  AssetBrowserSubTab,
  AssetFacetCounts,
  AssetSortMode,
  AssetSourceFilter,
  AssetUsageFilter,
  AssetViewMode,
  AtlasKindFilter,
  countActiveAssetFilters,
  FontFormatFilter,
  FontStyleHint,
  isPsdAtlas,
  SpriteShapeFilter,
  SpriteSizeTier,
  SpriteVisualRole,
  TemplateComplexityFilter,
} from '../../utils/assetSearch';

export function getAssetBackdropClass(mode: AssetBackdropMode): string {
  if (mode === 'dark') return 'bg-[#0b0c10]';
  if (mode === 'light') return 'bg-zinc-200';
  return 'checkerboard-bg';
}

export const ROLE_CHIP_META: Array<{
  id: SpriteVisualRole;
  labelKey: TranslationKey;
  icon: React.ReactNode;
  activeClass: string;
}> = [
  {
    id: 'buttons',
    labelKey: 'assets.filters.role.buttons',
    icon: <MousePointerClick className="w-2.5 h-2.5 text-amber-400" />,
    activeClass: 'bg-amber-500/20 border-amber-400/65 text-amber-100',
  },
  {
    id: 'icons',
    labelKey: 'assets.filters.role.icons',
    icon: <Sparkles className="w-2.5 h-2.5 text-sky-400" />,
    activeClass: 'bg-sky-500/20 border-sky-400/65 text-sky-100',
  },
  {
    id: 'panels',
    labelKey: 'assets.filters.role.panels',
    icon: <LayoutGrid className="w-2.5 h-2.5 text-indigo-400" />,
    activeClass: 'bg-indigo-500/20 border-indigo-400/65 text-indigo-100',
  },
  {
    id: 'backgrounds',
    labelKey: 'assets.filters.role.backgrounds',
    icon: <ImageIcon className="w-2.5 h-2.5 text-emerald-400" />,
    activeClass: 'bg-emerald-500/20 border-emerald-400/65 text-emerald-100',
  },
  {
    id: 'bars',
    labelKey: 'assets.filters.role.bars',
    icon: <RectangleHorizontal className="w-2.5 h-2.5 text-cyan-400" />,
    activeClass: 'bg-cyan-500/20 border-cyan-400/65 text-cyan-100',
  },
  {
    id: 'cards',
    labelKey: 'assets.filters.role.cards',
    icon: <RectangleVertical className="w-2.5 h-2.5 text-purple-400" />,
    activeClass: 'bg-purple-500/20 border-purple-400/65 text-purple-100',
  },
];

export interface AssetFilterBarProps {
  subTab: AssetBrowserSubTab;
  filter: AssetBrowserFilterState;
  onChangeFilter: (next: AssetBrowserFilterState) => void;
  onClearAll: () => void;
  filtersOpen: boolean;
  onToggleFiltersOpen: () => void;
  viewMode: AssetViewMode;
  onChangeViewMode: (next: AssetViewMode) => void;
  backdropMode: AssetBackdropMode;
  onChangeBackdropMode: (next: AssetBackdropMode) => void;
  groupByFolder: boolean;
  onToggleGroupByFolder: () => void;
  counts: AssetFacetCounts;
  matchedCount: number;
  totalInTab: number;
  atlases: SpriteAtlasAsset[];
  fontSampleText: string;
  onChangeFontSampleText: (next: string) => void;
}

const VIEW_CYCLE: AssetViewMode[] = ['grid-compact', 'grid-large', 'list'];
const BACKDROP_CYCLE: AssetBackdropMode[] = ['checker', 'dark', 'light'];

export const AssetFilterBar: React.FC<AssetFilterBarProps> = React.memo(
  ({
    subTab,
    filter,
    onChangeFilter,
    onClearAll,
    filtersOpen,
    onToggleFiltersOpen,
    viewMode,
    onChangeViewMode,
    backdropMode,
    onChangeBackdropMode,
    groupByFolder,
    onToggleGroupByFolder,
    counts,
    matchedCount,
    totalInTab,
    atlases,
    fontSampleText,
    onChangeFontSampleText,
  }) => {
    const { t } = useI18n();
    const activeFacetCount = countActiveAssetFilters(filter, subTab);
    const hasQuery = filter.query.trim().length > 0;
    const isFiltering = hasQuery || activeFacetCount > 0;

    const showSpriteFacets =
      subTab === 'sprites' || subTab === 'all' || subTab === 'favorites';
    const showTemplateFacets = subTab === 'prefabs' || subTab === 'all';
    const showAtlasFacets = subTab === 'atlases' || subTab === 'all';
    const showFontFacets = subTab === 'fonts' || subTab === 'all';
    const showBackdropControl = subTab !== 'fonts';
    const showFolderToggle = subTab !== 'all' && subTab !== 'favorites';

    const usageCounts = React.useMemo(() => {
      if (subTab === 'sprites') {
        return {
          usedProject: counts.sprites.usedProject,
          usedScreen: counts.sprites.usedScreen,
          unused: counts.sprites.unused,
        };
      }
      if (subTab === 'prefabs') {
        return {
          usedProject: counts.templates.usedProject,
          usedScreen: counts.templates.usedScreen,
          unused: counts.templates.unused,
        };
      }
      if (subTab === 'atlases') {
        return {
          usedProject: counts.atlases.usedProject,
          usedScreen: counts.atlases.usedScreen,
          unused: Math.max(0, counts.atlases.total - counts.atlases.usedProject),
        };
      }
      if (subTab === 'fonts') {
        return {
          usedProject: counts.fonts.usedProject,
          usedScreen: counts.fonts.usedScreen,
          unused: counts.fonts.unused,
        };
      }
      return {
        usedProject:
          counts.sprites.usedProject +
          counts.templates.usedProject +
          counts.fonts.usedProject,
        usedScreen:
          counts.sprites.usedScreen +
          counts.templates.usedScreen +
          counts.fonts.usedScreen,
        unused:
          counts.sprites.unused +
          counts.templates.unused +
          counts.fonts.unused,
      };
    }, [subTab, counts]);

    const topFolders =
      subTab === 'prefabs'
        ? counts.templates.topFolders
        : counts.sprites.topFolders;

    const toggleRole = (role: SpriteVisualRole) => {
      const exists = filter.roles.includes(role);
      onChangeFilter({
        ...filter,
        roles: exists
          ? filter.roles.filter((r) => r !== role)
          : [...filter.roles, role],
      });
    };

    const toggleUsage = (u: AssetUsageFilter) => {
      onChangeFilter({
        ...filter,
        usage: filter.usage === u ? 'all' : u,
      });
    };

    const cycleViewMode = () => {
      const idx = VIEW_CYCLE.indexOf(viewMode);
      onChangeViewMode(VIEW_CYCLE[(idx + 1) % VIEW_CYCLE.length]);
    };

    const cycleBackdrop = () => {
      const idx = BACKDROP_CYCLE.indexOf(backdropMode);
      onChangeBackdropMode(BACKDROP_CYCLE[(idx + 1) % BACKDROP_CYCLE.length]);
    };

    const viewTooltip =
      viewMode === 'grid-compact'
        ? t('picker.view.gridCompact')
        : viewMode === 'grid-large'
          ? t('picker.view.gridLarge')
          : t('picker.view.list');

    const backdropTooltip =
      backdropMode === 'dark'
        ? t('assets.backdrop.dark')
        : backdropMode === 'light'
          ? t('assets.backdrop.light')
          : t('assets.backdrop.checker');

    const roleLabelMap = React.useMemo(
      () => new Map(ROLE_CHIP_META.map((m) => [m.id, m])),
      []
    );

    return (
      <div className="space-y-1.5">
        {/* Row 1: Smart Search + Filter Drawer + View Density + Backdrop + Folders */}
        <div className="flex items-center gap-1">
          <div className="relative flex-1 min-w-0 flex items-center">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2 pointer-events-none" />
            <input
              type="text"
              data-testid="asset-search-input"
              placeholder={t(`assets.search.${subTab}` as TranslationKey)}
              value={filter.query}
              onChange={(e) =>
                onChangeFilter({ ...filter, query: e.target.value })
              }
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  if (filter.query) {
                    onChangeFilter({ ...filter, query: '' });
                  } else {
                    e.currentTarget.blur();
                  }
                }
              }}
              className="w-full bg-zinc-900 border border-zinc-700/80 rounded-md pl-7 pr-6 py-1 text-[11px] text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-blue-500 transition"
            />
            {filter.query && (
              <button
                type="button"
                onClick={() => onChangeFilter({ ...filter, query: '' })}
                title={t('hierarchy.clearSearch')}
                className="absolute right-1.5 p-0.5 rounded text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* Visual Filters Drawer Toggle */}
          <button
            type="button"
            data-testid="asset-filters-toggle"
            onClick={onToggleFiltersOpen}
            title={t('assets.filters.toggleTooltip')}
            className={`h-[26px] px-1.5 rounded-md border flex items-center gap-1 text-[10.5px] transition cursor-pointer shrink-0 ${
              filtersOpen || activeFacetCount > 0
                ? 'bg-blue-600/20 border-blue-500/60 text-blue-200'
                : 'bg-zinc-900 border-zinc-700/80 text-zinc-400 hover:text-zinc-200 hover:border-zinc-600'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            {activeFacetCount > 0 && (
              <span className="min-w-[14px] h-[14px] px-1 rounded-full bg-blue-500 text-white text-[9px] font-bold flex items-center justify-center leading-none">
                {activeFacetCount}
              </span>
            )}
          </button>

          {/* View Density Toggle (Compact / Large / List) */}
          {subTab !== 'atlases' && subTab !== 'fonts' && (
            <button
              type="button"
              data-testid="asset-view-mode-toggle"
              onClick={cycleViewMode}
              title={viewTooltip}
              className="h-[26px] px-1.5 rounded-md border bg-zinc-900 border-zinc-700/80 text-zinc-300 hover:text-white hover:border-zinc-600 flex items-center justify-center transition cursor-pointer shrink-0"
            >
              {viewMode === 'grid-compact' ? (
                <Grid3x3 className="w-3.5 h-3.5" />
              ) : viewMode === 'grid-large' ? (
                <Grid2x2 className="w-3.5 h-3.5 text-blue-300" />
              ) : (
                <List className="w-3.5 h-3.5 text-amber-300" />
              )}
            </button>
          )}

          {/* Preview Backdrop Contrast Toggle (Checker / Dark / Light) */}
          {showBackdropControl && (
            <button
              type="button"
              data-testid="asset-backdrop-toggle"
              onClick={cycleBackdrop}
              title={backdropTooltip}
              className="h-[26px] px-1.5 rounded-md border bg-zinc-900 border-zinc-700/80 hover:border-zinc-500 flex items-center justify-center transition cursor-pointer shrink-0"
            >
              <span
                className={`w-3.5 h-3.5 rounded-[3px] border border-zinc-500/80 block ${getAssetBackdropClass(backdropMode)}`}
              />
            </button>
          )}

          {/* Folder Tree Toggle */}
          {showFolderToggle && (
            <button
              type="button"
              data-testid="asset-folder-view-toggle"
              onClick={onToggleGroupByFolder}
              title={
                groupByFolder
                  ? t('assets.folderViewOnTooltip')
                  : t('assets.folderViewOffTooltip')
              }
              className={`h-[26px] px-1.5 rounded-md border flex items-center justify-center transition cursor-pointer shrink-0 ${
                groupByFolder
                  ? 'bg-blue-600/25 border-blue-500/60 text-blue-200'
                  : 'bg-zinc-900 border-zinc-700/80 text-zinc-400 hover:text-zinc-200 hover:border-zinc-600'
              }`}
            >
              <FolderTree className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Fonts Live Preview Sample Input (always handy on Fonts tab) */}
        {subTab === 'fonts' && (
          <div className="relative flex items-center">
            <Type className="w-3 h-3 text-purple-400/80 absolute left-2 pointer-events-none" />
            <input
              type="text"
              data-testid="asset-font-sample-input"
              value={fontSampleText}
              onChange={(e) => onChangeFontSampleText(e.target.value)}
              placeholder={t('assets.filters.fontSamplePlaceholder')}
              className="w-full bg-zinc-900/80 border border-zinc-800 rounded-md pl-6 pr-6 py-1 text-[10.5px] text-zinc-200 placeholder-zinc-500 focus:outline-none focus:border-purple-500/70"
            />
            {fontSampleText && (
              <button
                type="button"
                onClick={() => onChangeFontSampleText('')}
                className="absolute right-1.5 p-0.5 text-zinc-500 hover:text-zinc-200 cursor-pointer"
              >
                <X className="w-2.5 h-2.5" />
              </button>
            )}
          </div>
        )}

        {/* Row 2: 1-Click Visual Quick-Discovery Pills (Context-Aware) */}
        <div className="flex items-center gap-1 overflow-x-auto pb-0.5 no-scrollbar">
          {/* Design System shortcuts: This Screen & Used in Project */}
          {(usageCounts.usedScreen > 0 || filter.usage === 'used-screen') && (
            <button
              type="button"
              data-testid="asset-quick-used-screen"
              onClick={() => toggleUsage('used-screen')}
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border text-[10px] font-medium shrink-0 cursor-pointer transition ${
                filter.usage === 'used-screen'
                  ? 'bg-cyan-500/20 border-cyan-400/70 text-cyan-100'
                  : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600'
              }`}
            >
              <Monitor className="w-2.5 h-2.5 text-cyan-400" />
              <span>{t('assets.filters.usage.usedScreen')}</span>
              <span className="text-[9px] font-mono opacity-75">
                {usageCounts.usedScreen}
              </span>
            </button>
          )}

          {(usageCounts.usedProject > 0 || filter.usage === 'used-project') && (
            <button
              type="button"
              data-testid="asset-quick-used-project"
              onClick={() => toggleUsage('used-project')}
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border text-[10px] font-medium shrink-0 cursor-pointer transition ${
                filter.usage === 'used-project'
                  ? 'bg-indigo-500/25 border-indigo-400/70 text-indigo-100'
                  : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600'
              }`}
            >
              <CheckSquare className="w-2.5 h-2.5 text-indigo-400" />
              <span>{t('assets.filters.usage.usedProject')}</span>
              <span className="text-[9px] font-mono opacity-75">
                {usageCounts.usedProject}
              </span>
            </button>
          )}

          {/* Sprites / All quick pills: 9-Slice + populated Visual Roles */}
          {(subTab === 'sprites' || subTab === 'all') &&
            (counts.sprites.nineSlice > 0 || filter.onlyNineSlice) && (
              <button
                type="button"
                data-testid="asset-quick-nineslice"
                onClick={() =>
                  onChangeFilter({
                    ...filter,
                    onlyNineSlice: !filter.onlyNineSlice,
                  })
                }
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border text-[10px] font-medium shrink-0 cursor-pointer transition ${
                  filter.onlyNineSlice
                    ? 'bg-emerald-500/20 border-emerald-400/70 text-emerald-100'
                    : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600'
                }`}
              >
                <Scissors className="w-2.5 h-2.5 text-emerald-400" />
                <span>9-Slice</span>
                <span className="text-[9px] font-mono opacity-75">
                  {counts.sprites.nineSlice}
                </span>
              </button>
            )}

          {(subTab === 'sprites' || subTab === 'all') &&
            ROLE_CHIP_META.filter(
              (m) =>
                counts.sprites.roles[m.id] > 0 || filter.roles.includes(m.id)
            ).map((meta) => {
              const active = filter.roles.includes(meta.id);
              return (
                <button
                  key={meta.id}
                  type="button"
                  data-testid={`asset-quick-role-${meta.id}`}
                  onClick={() => toggleRole(meta.id)}
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border text-[10px] font-medium shrink-0 cursor-pointer transition ${
                    active
                      ? meta.activeClass
                      : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600'
                  }`}
                >
                  {meta.icon}
                  <span>{t(meta.labelKey)}</span>
                  <span className="text-[9px] font-mono opacity-75">
                    {counts.sprites.roles[meta.id]}
                  </span>
                </button>
              );
            })}

          {/* Templates quick pills */}
          {subTab === 'prefabs' && (
            <>
              {(counts.templates.interactive > 0 ||
                filter.onlyInteractiveTemplates) && (
                <button
                  type="button"
                  onClick={() =>
                    onChangeFilter({
                      ...filter,
                      onlyInteractiveTemplates:
                        !filter.onlyInteractiveTemplates,
                    })
                  }
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border text-[10px] font-medium shrink-0 cursor-pointer transition ${
                    filter.onlyInteractiveTemplates
                      ? 'bg-amber-500/20 border-amber-400/70 text-amber-100'
                      : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600'
                  }`}
                >
                  <MousePointerClick className="w-2.5 h-2.5 text-amber-400" />
                  <span>{t('assets.filters.interactiveOnly')}</span>
                  <span className="text-[9px] font-mono opacity-75">
                    {counts.templates.interactive}
                  </span>
                </button>
              )}
              {(['widget', 'component', 'complex'] as const)
                .filter(
                  (c) =>
                    counts.templates.complexities[c] > 0 ||
                    filter.templateComplexity === c
                )
                .map((c) => {
                  const active = filter.templateComplexity === c;
                  return (
                    <button
                      key={c}
                      type="button"
                      onClick={() =>
                        onChangeFilter({
                          ...filter,
                          templateComplexity: active ? 'all' : c,
                        })
                      }
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border text-[10px] font-medium shrink-0 cursor-pointer transition ${
                        active
                          ? 'bg-purple-500/20 border-purple-400/70 text-purple-100'
                          : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600'
                      }`}
                    >
                      <span>
                        {t(
                          `assets.filters.complexity.${c}` as TranslationKey
                        )}
                      </span>
                      <span className="text-[9px] font-mono opacity-75">
                        {counts.templates.complexities[c]}
                      </span>
                    </button>
                  );
                })}
            </>
          )}

          {/* Atlases quick pills */}
          {subTab === 'atlases' && (
            <>
              {(counts.atlases.psd > 0 || filter.atlasKind === 'psd') && (
                <button
                  type="button"
                  onClick={() =>
                    onChangeFilter({
                      ...filter,
                      atlasKind: filter.atlasKind === 'psd' ? 'all' : 'psd',
                    })
                  }
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border text-[10px] font-medium shrink-0 cursor-pointer transition ${
                    filter.atlasKind === 'psd'
                      ? 'bg-fuchsia-500/20 border-fuchsia-400/70 text-fuchsia-100'
                      : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600'
                  }`}
                >
                  <span>{t('assets.filters.atlasKind.psd')}</span>
                  <span className="text-[9px] font-mono opacity-75">
                    {counts.atlases.psd}
                  </span>
                </button>
              )}
              {(counts.atlases.spriteAtlas > 0 ||
                filter.atlasKind === 'atlas') && (
                <button
                  type="button"
                  onClick={() =>
                    onChangeFilter({
                      ...filter,
                      atlasKind:
                        filter.atlasKind === 'atlas' ? 'all' : 'atlas',
                    })
                  }
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border text-[10px] font-medium shrink-0 cursor-pointer transition ${
                    filter.atlasKind === 'atlas'
                      ? 'bg-cyan-500/20 border-cyan-400/70 text-cyan-100'
                      : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600'
                  }`}
                >
                  <span>{t('assets.filters.atlasKind.atlas')}</span>
                  <span className="text-[9px] font-mono opacity-75">
                    {counts.atlases.spriteAtlas}
                  </span>
                </button>
              )}
            </>
          )}

          {/* Fonts quick pills */}
          {subTab === 'fonts' &&
            (['ttf', 'otf', 'woff2'] as const)
              .filter(
                (fmt) =>
                  counts.fonts.formats[fmt] > 0 || filter.fontFormat === fmt
              )
              .map((fmt) => {
                const active = filter.fontFormat === fmt;
                return (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() =>
                      onChangeFilter({
                        ...filter,
                        fontFormat: active ? 'all' : fmt,
                      })
                    }
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border text-[10px] uppercase font-medium shrink-0 cursor-pointer transition ${
                      active
                        ? 'bg-purple-500/25 border-purple-400/70 text-purple-100'
                        : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600'
                    }`}
                  >
                    <span>{fmt}</span>
                    <span className="text-[9px] font-mono opacity-75">
                      {counts.fonts.formats[fmt]}
                    </span>
                  </button>
                );
              })}
        </div>

        {/* Collapsible Visual Filter Drawer */}
        {filtersOpen && (
          <div
            data-testid="asset-filters-drawer"
            className="p-2 rounded-lg border border-zinc-800 bg-[#15161b] space-y-2.5 text-[10.5px]"
          >
            {/* Sort By */}
            <div className="flex items-center justify-between gap-2">
              <span className="text-[9px] font-semibold uppercase tracking-wider text-zinc-500 shrink-0">
                {t('assets.filters.sortTitle')}
              </span>
              <select
                data-testid="asset-sort-select"
                value={filter.sortMode}
                onChange={(e) =>
                  onChangeFilter({
                    ...filter,
                    sortMode: e.target.value as AssetSortMode,
                  })
                }
                className="flex-1 min-w-0 bg-zinc-900 border border-zinc-700/80 rounded px-1.5 py-0.5 text-[10.5px] text-zinc-200 focus:outline-none focus:border-blue-500"
              >
                <option value="most-used">{t('picker.sort.mostUsed')}</option>
                <option value="favorites-first">
                  {t('picker.sort.favorites')}
                </option>
                <option value="recent">{t('picker.sort.recent')}</option>
                <option value="name-asc">{t('picker.sort.nameAsc')}</option>
                <option value="name-desc">{t('picker.sort.nameDesc')}</option>
                <option value="size-desc">{t('picker.sort.sizeDesc')}</option>
                <option value="size-asc">{t('picker.sort.sizeAsc')}</option>
              </select>
            </div>

            {/* Design System & Usage */}
            <div className="space-y-1">
              <div className="text-[9px] font-semibold uppercase tracking-wider text-zinc-500">
                {t('assets.filters.usageTitle')}
              </div>
              <div className="grid grid-cols-4 gap-1 bg-zinc-900/90 p-0.5 rounded-md border border-zinc-800">
                {(
                  [
                    ['all', 'assets.filters.usage.all'],
                    ['used-project', 'assets.filters.usage.usedProject'],
                    ['used-screen', 'assets.filters.usage.usedScreen'],
                    ['unused', 'assets.filters.usage.unused'],
                  ] as const
                ).map(([uid, key]) => {
                  const active = filter.usage === uid;
                  return (
                    <button
                      key={uid}
                      type="button"
                      onClick={() =>
                        onChangeFilter({ ...filter, usage: uid })
                      }
                      className={`py-0.5 px-1 rounded text-[9.5px] font-medium truncate cursor-pointer transition ${
                        active
                          ? 'bg-blue-600 text-white'
                          : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/80'
                      }`}
                      title={t(key)}
                    >
                      {t(key)}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Sprites: Shape & Size */}
            {showSpriteFacets && (
              <div className="space-y-1">
                <div className="text-[9px] font-semibold uppercase tracking-wider text-zinc-500">
                  {t('assets.filters.shapeSizeTitle')}
                </div>
                <div className="flex flex-wrap gap-1">
                  {(
                    [
                      [
                        'square',
                        'assets.filters.shape.square',
                        <Square className="w-2.5 h-2.5" key="sq" />,
                      ],
                      [
                        'wide',
                        'assets.filters.shape.wide',
                        <RectangleHorizontal
                          className="w-2.5 h-2.5"
                          key="wd"
                        />,
                      ],
                      [
                        'tall',
                        'assets.filters.shape.tall',
                        <RectangleVertical
                          className="w-2.5 h-2.5"
                          key="tl"
                        />,
                      ],
                    ] as const
                  ).map(([shapeId, key, icon]) => {
                    const active = filter.shape === shapeId;
                    const cnt = counts.sprites.shapes[shapeId];
                    return (
                      <button
                        key={shapeId}
                        type="button"
                        onClick={() =>
                          onChangeFilter({
                            ...filter,
                            shape: active
                              ? 'all'
                              : (shapeId as SpriteShapeFilter),
                          })
                        }
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] cursor-pointer transition ${
                          active
                            ? 'bg-blue-500/20 border-blue-400/70 text-blue-100'
                            : cnt === 0
                              ? 'bg-zinc-900/40 border-zinc-800/70 text-zinc-500 opacity-55'
                              : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600'
                        }`}
                      >
                        {icon}
                        <span>{t(key)}</span>
                        <span className="text-[9px] font-mono opacity-75">
                          {cnt}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {(
                    [
                      ['small', 'assets.filters.size.small'],
                      ['medium', 'assets.filters.size.medium'],
                      ['large', 'assets.filters.size.large'],
                    ] as const
                  ).map(([tier, key]) => {
                    const active = filter.sizeTier === tier;
                    const cnt = counts.sprites.sizes[tier];
                    return (
                      <button
                        key={tier}
                        type="button"
                        onClick={() =>
                          onChangeFilter({
                            ...filter,
                            sizeTier: active
                              ? 'all'
                              : (tier as SpriteSizeTier),
                          })
                        }
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] cursor-pointer transition ${
                          active
                            ? 'bg-emerald-500/20 border-emerald-400/70 text-emerald-100'
                            : cnt === 0
                              ? 'bg-zinc-900/40 border-zinc-800/70 text-zinc-500 opacity-55'
                              : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600'
                        }`}
                      >
                        <Maximize2 className="w-2.5 h-2.5 opacity-75" />
                        <span>{t(key)}</span>
                        <span className="text-[9px] font-mono opacity-75">
                          {cnt}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Templates: Scope & Interactivity */}
            {showTemplateFacets && (
              <div className="space-y-1">
                <div className="text-[9px] font-semibold uppercase tracking-wider text-zinc-500">
                  {t('assets.filters.templateTitle')}
                </div>
                <div className="flex flex-wrap gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      onChangeFilter({
                        ...filter,
                        onlyInteractiveTemplates:
                          !filter.onlyInteractiveTemplates,
                      })
                    }
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] cursor-pointer transition ${
                      filter.onlyInteractiveTemplates
                        ? 'bg-amber-500/20 border-amber-400/70 text-amber-100'
                        : counts.templates.interactive === 0
                          ? 'bg-zinc-900/40 border-zinc-800/70 text-zinc-500 opacity-55'
                          : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600'
                    }`}
                  >
                    <MousePointerClick className="w-2.5 h-2.5 text-amber-400" />
                    <span>{t('assets.filters.interactiveOnly')}</span>
                    <span className="text-[9px] font-mono opacity-75">
                      {counts.templates.interactive}
                    </span>
                  </button>
                  {(['widget', 'component', 'complex'] as const).map((c) => {
                    const active = filter.templateComplexity === c;
                    const cnt = counts.templates.complexities[c];
                    return (
                      <button
                        key={c}
                        type="button"
                        onClick={() =>
                          onChangeFilter({
                            ...filter,
                            templateComplexity: active
                              ? 'all'
                              : (c as TemplateComplexityFilter),
                          })
                        }
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] cursor-pointer transition ${
                          active
                            ? 'bg-purple-500/20 border-purple-400/70 text-purple-100'
                            : cnt === 0
                              ? 'bg-zinc-900/40 border-zinc-800/70 text-zinc-500 opacity-55'
                              : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600'
                        }`}
                      >
                        <span>
                          {t(
                            `assets.filters.complexity.${c}` as TranslationKey
                          )}
                        </span>
                        <span className="text-[9px] font-mono opacity-75">
                          {cnt}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Atlases: PSD vs SpriteAtlas */}
            {showAtlasFacets && counts.atlases.total > 0 && (
              <div className="space-y-1">
                <div className="text-[9px] font-semibold uppercase tracking-wider text-zinc-500">
                  {t('assets.filters.atlasKindTitle')}
                </div>
                <div className="flex flex-wrap gap-1">
                  {(
                    [
                      ['psd', counts.atlases.psd],
                      ['atlas', counts.atlases.spriteAtlas],
                    ] as const
                  ).map(([kind, cnt]) => {
                    const active = filter.atlasKind === kind;
                    return (
                      <button
                        key={kind}
                        type="button"
                        onClick={() =>
                          onChangeFilter({
                            ...filter,
                            atlasKind: active
                              ? 'all'
                              : (kind as AtlasKindFilter),
                          })
                        }
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] cursor-pointer transition ${
                          active
                            ? 'bg-cyan-500/20 border-cyan-400/70 text-cyan-100'
                            : cnt === 0
                              ? 'bg-zinc-900/40 border-zinc-800/70 text-zinc-500 opacity-55'
                              : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600'
                        }`}
                      >
                        <span>
                          {t(
                            `assets.filters.atlasKind.${kind}` as TranslationKey
                          )}
                        </span>
                        <span className="text-[9px] font-mono opacity-75">
                          {cnt}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Fonts: Style hints */}
            {showFontFacets && (
              <div className="space-y-1">
                <div className="text-[9px] font-semibold uppercase tracking-wider text-zinc-500">
                  {t('assets.filters.fontTitle')}
                </div>
                <div className="flex flex-wrap gap-1">
                  {(['bold', 'light', 'italic', 'mono'] as const).map(
                    (style) => {
                      const active = filter.fontStyle === style;
                      const cnt = counts.fonts.styles[style];
                      return (
                        <button
                          key={style}
                          type="button"
                          onClick={() =>
                            onChangeFilter({
                              ...filter,
                              fontStyle: active
                                ? 'all'
                                : (style as FontStyleHint),
                            })
                          }
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] cursor-pointer transition ${
                            active
                              ? 'bg-purple-500/25 border-purple-400/70 text-purple-100'
                              : cnt === 0
                                ? 'bg-zinc-900/40 border-zinc-800/70 text-zinc-500 opacity-55'
                                : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600'
                          }`}
                        >
                          <span>
                            {t(
                              `assets.filters.fontStyle.${style}` as TranslationKey
                            )}
                          </span>
                          <span className="text-[9px] font-mono opacity-75">
                            {cnt}
                          </span>
                        </button>
                      );
                    }
                  )}
                </div>
              </div>
            )}

            {/* Source, Favorites & Atlas Collection */}
            <div className="space-y-1.5">
              <div className="text-[9px] font-semibold uppercase tracking-wider text-zinc-500">
                {t('assets.filters.collectionsTitle')}
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {subTab !== 'favorites' && (
                  <button
                    type="button"
                    onClick={() =>
                      onChangeFilter({
                        ...filter,
                        onlyFavorites: !filter.onlyFavorites,
                      })
                    }
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] cursor-pointer transition ${
                      filter.onlyFavorites
                        ? 'bg-amber-500/20 border-amber-400/70 text-amber-100'
                        : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600'
                    }`}
                  >
                    <Star
                      className={`w-2.5 h-2.5 ${filter.onlyFavorites ? 'fill-amber-400 text-amber-400' : 'text-amber-400/75'}`}
                    />
                    <span>{t('picker.filter.favorites')}</span>
                  </button>
                )}

                {(
                  [
                    ['all', t('picker.filter.sourceAll')],
                    ['unity-sync', t('common.unity')],
                    ['local', t('common.local')],
                  ] as const
                ).map(([src, lbl]) => (
                  <button
                    key={src}
                    type="button"
                    onClick={() =>
                      onChangeFilter({
                        ...filter,
                        source: src as AssetSourceFilter,
                      })
                    }
                    className={`px-1.5 py-0.5 rounded-md border text-[10px] cursor-pointer transition ${
                      filter.source === src
                        ? 'bg-blue-500/20 border-blue-400/70 text-blue-100'
                        : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              {/* Atlas / PSD filter dropdown (Sprites / All) */}
              {showSpriteFacets && atlases.length > 0 && (
                <div className="flex items-center gap-1.5 pt-0.5">
                  <Layers className="w-3 h-3 text-cyan-400 shrink-0" />
                  <select
                    value={filter.atlasId}
                    onChange={(e) =>
                      onChangeFilter({ ...filter, atlasId: e.target.value })
                    }
                    className="flex-1 min-w-0 bg-zinc-900 border border-zinc-700/80 rounded px-1.5 py-0.5 text-[10px] text-zinc-200 focus:outline-none focus:border-cyan-500"
                  >
                    <option value="all">
                      {t('components.image.allSpritesOption')}
                    </option>
                    <option value="unpacked">
                      {t('picker.sprite.unpackedOnly')}
                    </option>
                    {atlases.map((a) => (
                      <option key={a.id} value={a.id}>
                        {isPsdAtlas(a) ? '[PSD] ' : ''}
                        {a.name} ({a.spriteIds.length})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Top Folders as Clickable Visual Collections */}
              {(showSpriteFacets || showTemplateFacets) &&
                topFolders.length > 1 && (
                  <div className="space-y-1 pt-0.5">
                    <div className="text-[9px] font-semibold uppercase tracking-wider text-zinc-500">
                      {t('assets.filters.topFoldersTitle')}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {topFolders.map((folder) => {
                        const active = filter.folder === folder.name;
                        return (
                          <button
                            key={folder.name}
                            type="button"
                            onClick={() =>
                              onChangeFilter({
                                ...filter,
                                folder: active ? '' : folder.name,
                              })
                            }
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] max-w-full cursor-pointer transition ${
                              active
                                ? 'bg-amber-500/20 border-amber-400/70 text-amber-100'
                                : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600'
                            }`}
                          >
                            <Folder className="w-2.5 h-2.5 text-amber-400/80 shrink-0" />
                            <span className="truncate max-w-[96px]">
                              {folder.name}
                            </span>
                            <span className="text-[9px] font-mono opacity-75 shrink-0">
                              {folder.count}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
            </div>
          </div>
        )}

        {/* Active Filter Summary Strip */}
        {isFiltering && (
          <div className="px-1.5 py-1 rounded-md border border-zinc-800/90 bg-blue-950/15 flex flex-wrap items-center gap-1 text-[10px]">
            <span className="font-mono text-zinc-300 font-semibold mr-0.5">
              {t('assets.filters.matchedCount', {
                matched: matchedCount,
                total: totalInTab,
              })}
            </span>

            {filter.usage !== 'all' && (
              <button
                type="button"
                onClick={() => onChangeFilter({ ...filter, usage: 'all' })}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-cyan-500/20 border border-cyan-500/40 text-cyan-200 cursor-pointer"
              >
                <span>
                  {t(
                    `assets.filters.usage.${
                      filter.usage === 'used-project'
                        ? 'usedProject'
                        : filter.usage === 'used-screen'
                          ? 'usedScreen'
                          : 'unused'
                    }` as TranslationKey
                  )}
                </span>
                <X className="w-2.5 h-2.5" />
              </button>
            )}

            {filter.onlyNineSlice && (
              <button
                type="button"
                onClick={() =>
                  onChangeFilter({ ...filter, onlyNineSlice: false })
                }
                className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-200 cursor-pointer"
              >
                <span>9-Slice</span>
                <X className="w-2.5 h-2.5" />
              </button>
            )}

            {filter.roles.map((r) => {
              const meta = roleLabelMap.get(r);
              if (!meta) return null;
              return (
                <button
                  key={`chip-role-${r}`}
                  type="button"
                  onClick={() => toggleRole(r)}
                  className={`inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded border cursor-pointer ${meta.activeClass}`}
                >
                  <span>{t(meta.labelKey)}</span>
                  <X className="w-2.5 h-2.5" />
                </button>
              );
            })}

            {filter.shape !== 'all' && (
              <button
                type="button"
                onClick={() => onChangeFilter({ ...filter, shape: 'all' })}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-blue-500/20 border border-blue-500/40 text-blue-200 cursor-pointer"
              >
                <span>
                  {t(`assets.filters.shape.${filter.shape}` as TranslationKey)}
                </span>
                <X className="w-2.5 h-2.5" />
              </button>
            )}

            {filter.sizeTier !== 'all' && (
              <button
                type="button"
                onClick={() => onChangeFilter({ ...filter, sizeTier: 'all' })}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-200 cursor-pointer"
              >
                <span>
                  {t(
                    `assets.filters.size.${filter.sizeTier}` as TranslationKey
                  )}
                </span>
                <X className="w-2.5 h-2.5" />
              </button>
            )}

            {filter.folder && (
              <button
                type="button"
                onClick={() => onChangeFilter({ ...filter, folder: '' })}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-amber-500/20 border border-amber-500/40 text-amber-200 cursor-pointer"
              >
                <span>{filter.folder}</span>
                <X className="w-2.5 h-2.5" />
              </button>
            )}

            {filter.source !== 'all' && (
              <button
                type="button"
                onClick={() => onChangeFilter({ ...filter, source: 'all' })}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-blue-500/20 border border-blue-500/40 text-blue-200 cursor-pointer"
              >
                <span>
                  {filter.source === 'unity-sync'
                    ? t('common.unity')
                    : t('common.local')}
                </span>
                <X className="w-2.5 h-2.5" />
              </button>
            )}

            {filter.atlasId !== 'all' && (
              <button
                type="button"
                onClick={() => onChangeFilter({ ...filter, atlasId: 'all' })}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-cyan-500/20 border border-cyan-500/40 text-cyan-200 cursor-pointer"
              >
                <span className="truncate max-w-[90px]">
                  {filter.atlasId === 'unpacked'
                    ? t('picker.sprite.unpackedOnly')
                    : atlases.find((a) => a.id === filter.atlasId)?.name ??
                      'Atlas'}
                </span>
                <X className="w-2.5 h-2.5" />
              </button>
            )}

            {filter.onlyFavorites && (
              <button
                type="button"
                onClick={() =>
                  onChangeFilter({ ...filter, onlyFavorites: false })
                }
                className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-amber-500/20 border border-amber-500/40 text-amber-200 cursor-pointer"
              >
                <span>{t('picker.filter.favorites')}</span>
                <X className="w-2.5 h-2.5" />
              </button>
            )}

            {filter.templateComplexity !== 'all' && (
              <button
                type="button"
                onClick={() =>
                  onChangeFilter({ ...filter, templateComplexity: 'all' })
                }
                className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-purple-500/20 border border-purple-500/40 text-purple-200 cursor-pointer"
              >
                <span>
                  {t(
                    `assets.filters.complexity.${filter.templateComplexity}` as TranslationKey
                  )}
                </span>
                <X className="w-2.5 h-2.5" />
              </button>
            )}

            {filter.onlyInteractiveTemplates && (
              <button
                type="button"
                onClick={() =>
                  onChangeFilter({ ...filter, onlyInteractiveTemplates: false })
                }
                className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-amber-500/20 border border-amber-500/40 text-amber-200 cursor-pointer"
              >
                <span>{t('assets.filters.interactiveOnly')}</span>
                <X className="w-2.5 h-2.5" />
              </button>
            )}

            {filter.atlasKind !== 'all' && (
              <button
                type="button"
                onClick={() =>
                  onChangeFilter({
                    ...filter,
                    atlasKind: 'all' as AtlasKindFilter,
                  })
                }
                className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-fuchsia-500/20 border border-fuchsia-500/40 text-fuchsia-200 cursor-pointer"
              >
                <span>
                  {t(
                    `assets.filters.atlasKind.${filter.atlasKind}` as TranslationKey
                  )}
                </span>
                <X className="w-2.5 h-2.5" />
              </button>
            )}

            {filter.fontFormat !== 'all' && (
              <button
                type="button"
                onClick={() =>
                  onChangeFilter({
                    ...filter,
                    fontFormat: 'all' as FontFormatFilter,
                  })
                }
                className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-purple-500/20 border border-purple-500/40 text-purple-200 uppercase cursor-pointer"
              >
                <span>{filter.fontFormat}</span>
                <X className="w-2.5 h-2.5" />
              </button>
            )}

            {filter.fontStyle !== 'all' && (
              <button
                type="button"
                onClick={() => onChangeFilter({ ...filter, fontStyle: 'all' })}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-purple-500/20 border border-purple-500/40 text-purple-200 cursor-pointer"
              >
                <span>
                  {t(
                    `assets.filters.fontStyle.${filter.fontStyle}` as TranslationKey
                  )}
                </span>
                <X className="w-2.5 h-2.5" />
              </button>
            )}

            <button
              type="button"
              data-testid="asset-clear-filters-btn"
              onClick={onClearAll}
              className="ml-auto px-1.5 py-0.5 rounded text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition cursor-pointer shrink-0"
            >
              {t('assets.filters.clearAll')}
            </button>
          </div>
        )}
      </div>
    );
  }
);
