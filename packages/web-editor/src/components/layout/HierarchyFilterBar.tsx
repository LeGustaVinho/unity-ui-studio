import React from 'react';
import {
  Box,
  CheckSquare,
  Cpu,
  Crosshair,
  EyeOff,
  FolderTree,
  GitCompare,
  Image as ImageIcon,
  ImageOff,
  Layers,
  LayoutGrid,
  List,
  Lock,
  MessageSquare,
  MousePointerClick,
  PowerOff,
  Scan,
  ScrollText,
  Search,
  SlidersHorizontal,
  Sparkles,
  SquareDashed,
  TextCursorInput,
  Type,
  X,
} from 'lucide-react';
import { type TranslationKey, useI18n } from '../../i18n';
import {
  countActiveFacetFilters,
  hasActiveHierarchyFilters,
  HierarchyDisplayMode,
  HierarchyFilterCounts,
  HierarchyFilterState,
  HierarchyMatchKind,
  HierarchySearchScope,
  HierarchyStateFilter,
  HierarchyTypeFilter,
  NodePrimaryIconKind,
  splitHighlightSegments,
} from '../../utils/hierarchySearch';

export const HighlightedText: React.FC<{
  text: string;
  query: string;
  className?: string;
}> = React.memo(({ text, query, className }) => {
  const trimmed = query.trim();
  if (!trimmed) {
    return <span className={className}>{text}</span>;
  }
  const segments = splitHighlightSegments(text, trimmed);
  return (
    <span className={className}>
      {segments.map((seg, i) =>
        seg.highlight ? (
          <mark
            key={i}
            className="bg-amber-400/30 text-amber-100 rounded-[2px] px-0.5"
          >
            {seg.text}
          </mark>
        ) : (
          <React.Fragment key={i}>{seg.text}</React.Fragment>
        )
      )}
    </span>
  );
});

export const NodeTypeIcon: React.FC<{
  kind: NodePrimaryIconKind;
  className?: string;
}> = React.memo(({ kind, className = 'w-3.5 h-3.5 shrink-0' }) => {
  switch (kind) {
    case 'prefabRoot':
      return <Box className={`${className} text-purple-400`} />;
    case 'prefabChild':
      return <Box className="w-3 h-3 shrink-0 text-purple-400/65" />;
    case 'button':
      return <MousePointerClick className={`${className} text-amber-400`} />;
    case 'input':
      return <TextCursorInput className={`${className} text-amber-300`} />;
    case 'scroll':
      return <ScrollText className={`${className} text-amber-300`} />;
    case 'interactive':
      return <MousePointerClick className={`${className} text-amber-300`} />;
    case 'text':
      return <Type className={`${className} text-sky-400`} />;
    case 'image':
      return <ImageIcon className={`${className} text-emerald-400`} />;
    case 'layout':
      return <LayoutGrid className={`${className} text-indigo-400`} />;
    case 'mask':
      return <Scan className={`${className} text-violet-400`} />;
    case 'empty':
    default:
      return <Layers className={`${className} text-zinc-500`} />;
  }
});

export const MatchReasonBadge: React.FC<{
  kind: HierarchyMatchKind | null;
  snippet: string | null;
  query: string;
}> = React.memo(({ kind, snippet, query }) => {
  if (!kind || kind === 'name' || !snippet) return null;

  const badgeMeta: Record<
    Exclude<HierarchyMatchKind, 'name'>,
    { icon: React.ReactNode; style: string; quoted?: boolean }
  > = {
    text: {
      icon: <Type className="w-2.5 h-2.5 shrink-0" />,
      style: 'bg-sky-500/15 border-sky-500/35 text-sky-200',
      quoted: true,
    },
    input: {
      icon: <TextCursorInput className="w-2.5 h-2.5 shrink-0" />,
      style: 'bg-amber-500/15 border-amber-500/35 text-amber-200',
      quoted: true,
    },
    dropdown: {
      icon: <List className="w-2.5 h-2.5 shrink-0" />,
      style: 'bg-amber-500/15 border-amber-500/35 text-amber-200',
      quoted: true,
    },
    sprite: {
      icon: <ImageIcon className="w-2.5 h-2.5 shrink-0" />,
      style: 'bg-emerald-500/15 border-emerald-500/35 text-emerald-200',
    },
    font: {
      icon: <Type className="w-2.5 h-2.5 shrink-0" />,
      style: 'bg-cyan-500/15 border-cyan-500/35 text-cyan-200',
    },
    prefab: {
      icon: <Box className="w-2.5 h-2.5 shrink-0" />,
      style: 'bg-purple-500/15 border-purple-500/35 text-purple-200',
    },
    component: {
      icon: <Cpu className="w-2.5 h-2.5 shrink-0" />,
      style: 'bg-indigo-500/15 border-indigo-500/35 text-indigo-200',
    },
    comment: {
      icon: <MessageSquare className="w-2.5 h-2.5 shrink-0" />,
      style: 'bg-sky-500/15 border-sky-500/35 text-sky-200',
      quoted: true,
    },
  };

  const meta = badgeMeta[kind];
  return (
    <span
      className={`inline-flex items-center gap-1 max-w-full px-1.5 py-0.5 rounded border text-[10px] leading-tight truncate ${meta.style}`}
    >
      {meta.icon}
      <span className="truncate">
        {meta.quoted ? '“' : ''}
        <HighlightedText text={snippet} query={query} />
        {meta.quoted ? '”' : ''}
      </span>
    </span>
  );
});

const SCOPE_OPTIONS: Array<{
  id: HierarchySearchScope;
  labelKey: TranslationKey;
}> = [
  { id: 'all', labelKey: 'hierarchy.scope.all' },
  { id: 'name', labelKey: 'hierarchy.scope.name' },
  { id: 'content', labelKey: 'hierarchy.scope.content' },
  { id: 'assets', labelKey: 'hierarchy.scope.assets' },
  { id: 'components', labelKey: 'hierarchy.scope.components' },
];

const TYPE_OPTIONS: Array<{
  id: HierarchyTypeFilter;
  labelKey: TranslationKey;
  icon: React.ReactNode;
  activeClass: string;
}> = [
  {
    id: 'text',
    labelKey: 'hierarchy.type.text',
    icon: <Type className="w-3 h-3 text-sky-400" />,
    activeClass: 'bg-sky-500/20 border-sky-400/60 text-sky-100',
  },
  {
    id: 'image',
    labelKey: 'hierarchy.type.image',
    icon: <ImageIcon className="w-3 h-3 text-emerald-400" />,
    activeClass: 'bg-emerald-500/20 border-emerald-400/60 text-emerald-100',
  },
  {
    id: 'interactive',
    labelKey: 'hierarchy.type.interactive',
    icon: <MousePointerClick className="w-3 h-3 text-amber-400" />,
    activeClass: 'bg-amber-500/20 border-amber-400/60 text-amber-100',
  },
  {
    id: 'layout',
    labelKey: 'hierarchy.type.layout',
    icon: <LayoutGrid className="w-3 h-3 text-indigo-400" />,
    activeClass: 'bg-indigo-500/20 border-indigo-400/60 text-indigo-100',
  },
  {
    id: 'mask',
    labelKey: 'hierarchy.type.mask',
    icon: <Scan className="w-3 h-3 text-violet-400" />,
    activeClass: 'bg-violet-500/20 border-violet-400/60 text-violet-100',
  },
  {
    id: 'prefab',
    labelKey: 'hierarchy.type.prefab',
    icon: <Box className="w-3 h-3 text-purple-400" />,
    activeClass: 'bg-purple-500/20 border-purple-400/60 text-purple-100',
  },
  {
    id: 'empty',
    labelKey: 'hierarchy.type.empty',
    icon: <SquareDashed className="w-3 h-3 text-zinc-400" />,
    activeClass: 'bg-zinc-600/35 border-zinc-400/60 text-zinc-100',
  },
];

const STATE_OPTIONS: Array<{
  id: HierarchyStateFilter;
  labelKey: TranslationKey;
  icon: React.ReactNode;
  activeClass: string;
  onlyInLinkedAlt?: boolean;
}> = [
  {
    id: 'inactive',
    labelKey: 'hierarchy.state.inactive',
    icon: <PowerOff className="w-3 h-3 text-zinc-400" />,
    activeClass: 'bg-zinc-600/35 border-zinc-400/60 text-zinc-100',
  },
  {
    id: 'editorHidden',
    labelKey: 'hierarchy.state.editorHidden',
    icon: <EyeOff className="w-3 h-3 text-amber-400" />,
    activeClass: 'bg-amber-500/20 border-amber-400/60 text-amber-100',
  },
  {
    id: 'locked',
    labelKey: 'hierarchy.state.locked',
    icon: <Lock className="w-3 h-3 text-amber-300" />,
    activeClass: 'bg-amber-500/20 border-amber-400/60 text-amber-100',
  },
  {
    id: 'specialFx',
    labelKey: 'hierarchy.state.specialFx',
    icon: <Sparkles className="w-3 h-3 text-fuchsia-400" />,
    activeClass: 'bg-fuchsia-500/20 border-fuchsia-400/60 text-fuchsia-100',
  },
  {
    id: 'comments',
    labelKey: 'hierarchy.state.comments',
    icon: <MessageSquare className="w-3 h-3 text-sky-400" />,
    activeClass: 'bg-sky-500/20 border-sky-400/60 text-sky-100',
  },
  {
    id: 'missingSprite',
    labelKey: 'hierarchy.state.missingSprite',
    icon: <ImageOff className="w-3 h-3 text-rose-400" />,
    activeClass: 'bg-rose-500/20 border-rose-400/60 text-rose-100',
  },
  {
    id: 'raycastTarget',
    labelKey: 'hierarchy.state.raycastTarget',
    icon: <Crosshair className="w-3 h-3 text-teal-400" />,
    activeClass: 'bg-teal-500/20 border-teal-400/60 text-teal-100',
  },
  {
    id: 'altModified',
    labelKey: 'hierarchy.state.altModified',
    icon: <GitCompare className="w-3 h-3 text-cyan-400" />,
    activeClass: 'bg-cyan-500/20 border-cyan-400/60 text-cyan-100',
    onlyInLinkedAlt: true,
  },
];

export interface HierarchyFilterBarProps {
  inputRef: React.RefObject<HTMLInputElement | null>;
  filter: HierarchyFilterState;
  onChangeFilter: (next: HierarchyFilterState) => void;
  onClearAll: () => void;
  displayMode: HierarchyDisplayMode;
  onChangeDisplayMode: (mode: HierarchyDisplayMode) => void;
  filtersOpen: boolean;
  onToggleFiltersOpen: () => void;
  counts: HierarchyFilterCounts;
  matchedCount: number;
  isLinkedAlternative: boolean;
  onSelectFirstMatch: () => void;
  onSelectAllMatches: () => void;
}

export const HierarchyFilterBar: React.FC<HierarchyFilterBarProps> = React.memo(
  ({
    inputRef,
    filter,
    onChangeFilter,
    onClearAll,
    displayMode,
    onChangeDisplayMode,
    filtersOpen,
    onToggleFiltersOpen,
    counts,
    matchedCount,
    isLinkedAlternative,
    onSelectFirstMatch,
    onSelectAllMatches,
  }) => {
    const { t } = useI18n();
    const isFilterActive = hasActiveHierarchyFilters(filter);
    const activeFacetCount = countActiveFacetFilters(filter);

    const toggleType = (id: HierarchyTypeFilter) => {
      const exists = filter.types.includes(id);
      onChangeFilter({
        ...filter,
        types: exists
          ? filter.types.filter((tId) => tId !== id)
          : [...filter.types, id],
      });
    };

    const toggleState = (id: HierarchyStateFilter) => {
      const exists = filter.states.includes(id);
      onChangeFilter({
        ...filter,
        states: exists
          ? filter.states.filter((sId) => sId !== id)
          : [...filter.states, id],
      });
    };

    const visibleStateOptions = STATE_OPTIONS.filter(
      (opt) => !opt.onlyInLinkedAlt || isLinkedAlternative
    );

    const typeLabelMap = React.useMemo(
      () => new Map(TYPE_OPTIONS.map((o) => [o.id, o])),
      []
    );
    const stateLabelMap = React.useMemo(
      () => new Map(STATE_OPTIONS.map((o) => [o.id, o])),
      []
    );
    const scopeLabelMap = React.useMemo(
      () => new Map(SCOPE_OPTIONS.map((o) => [o.id, o])),
      []
    );

    return (
      <div className="border-b border-zinc-800/80 shrink-0 bg-[#18191f]">
        {/* Primary Search Row */}
        <div className="px-2 py-1.5 flex items-center gap-1">
          <div className="relative flex-1 min-w-0 flex items-center">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2 pointer-events-none" />
            <input
              ref={inputRef}
              type="text"
              data-testid="hierarchy-search-input"
              placeholder={
                counts.total > 0
                  ? t('hierarchy.searchPlaceholderWithCount', {
                      count: counts.total,
                    })
                  : t('hierarchy.searchPlaceholder')
              }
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
                    inputRef.current?.blur();
                  }
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  if (e.shiftKey) {
                    onSelectAllMatches();
                  } else {
                    onSelectFirstMatch();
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

          {/* Toggle Visual Filter Drawer */}
          <button
            type="button"
            data-testid="hierarchy-filter-toggle"
            onClick={onToggleFiltersOpen}
            title={t('hierarchy.filtersTooltip')}
            className={`relative h-[26px] px-1.5 rounded-md border flex items-center gap-1 text-[11px] transition cursor-pointer shrink-0 ${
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

          {/* Toggle Filtered Tree vs Flat List (shown when filter/search is active) */}
          {isFilterActive && (
            <button
              type="button"
              data-testid="hierarchy-display-mode-toggle"
              onClick={() =>
                onChangeDisplayMode(displayMode === 'tree' ? 'flat' : 'tree')
              }
              title={
                displayMode === 'tree'
                  ? t('hierarchy.switchToFlatTooltip')
                  : t('hierarchy.switchToTreeTooltip')
              }
              className="h-[26px] px-1.5 rounded-md border bg-zinc-900 border-zinc-700/80 text-zinc-300 hover:text-white hover:border-zinc-600 flex items-center justify-center transition cursor-pointer shrink-0"
            >
              {displayMode === 'tree' ? (
                <FolderTree className="w-3.5 h-3.5 text-blue-300" />
              ) : (
                <List className="w-3.5 h-3.5 text-amber-300" />
              )}
            </button>
          )}
        </div>

        {/* Collapsible Visual Filter Panel */}
        {filtersOpen && (
          <div
            data-testid="hierarchy-filter-panel"
            className="px-2 pb-2 pt-1 space-y-2 border-t border-zinc-800/70 bg-[#15161b]"
          >
            {/* Group 1: Search Scope */}
            <div className="space-y-1">
              <div className="text-[9px] font-semibold uppercase tracking-wider text-zinc-500 px-0.5">
                {t('hierarchy.filters.searchIn')}
              </div>
              <div className="grid grid-cols-5 gap-1 bg-zinc-900/90 p-0.5 rounded-md border border-zinc-800">
                {SCOPE_OPTIONS.map((opt) => {
                  const active = filter.scope === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        onChangeFilter({ ...filter, scope: opt.id })
                      }
                      className={`py-0.5 px-1 rounded text-[10px] font-medium truncate transition cursor-pointer ${
                        active
                          ? 'bg-blue-600 text-white shadow-sm'
                          : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/80'
                      }`}
                      title={t(opt.labelKey)}
                    >
                      {t(opt.labelKey)}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Group 2: Element Type */}
            <div className="space-y-1">
              <div className="text-[9px] font-semibold uppercase tracking-wider text-zinc-500 px-0.5">
                {t('hierarchy.filters.elementType')}
              </div>
              <div className="flex flex-wrap gap-1">
                {TYPE_OPTIONS.map((opt) => {
                  const active = filter.types.includes(opt.id);
                  const cnt = counts.types[opt.id];
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => toggleType(opt.id)}
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-medium transition cursor-pointer ${
                        active
                          ? opt.activeClass
                          : cnt === 0
                            ? 'bg-zinc-900/40 border-zinc-800/70 text-zinc-500 opacity-55 hover:opacity-90'
                            : 'bg-zinc-900/90 border-zinc-800 text-zinc-300 hover:border-zinc-600 hover:text-white'
                      }`}
                    >
                      {opt.icon}
                      <span>{t(opt.labelKey)}</span>
                      <span
                        className={`text-[9px] font-mono px-1 rounded ${
                          active
                            ? 'bg-black/25 text-current'
                            : 'bg-zinc-800/90 text-zinc-400'
                        }`}
                      >
                        {cnt}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Group 3: State & QA */}
            <div className="space-y-1">
              <div className="text-[9px] font-semibold uppercase tracking-wider text-zinc-500 px-0.5">
                {t('hierarchy.filters.stateAndQa')}
              </div>
              <div className="flex flex-wrap gap-1">
                {visibleStateOptions.map((opt) => {
                  const active = filter.states.includes(opt.id);
                  const cnt = counts.states[opt.id];
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => toggleState(opt.id)}
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-medium transition cursor-pointer ${
                        active
                          ? opt.activeClass
                          : cnt === 0
                            ? 'bg-zinc-900/40 border-zinc-800/70 text-zinc-500 opacity-55 hover:opacity-90'
                            : 'bg-zinc-900/90 border-zinc-800 text-zinc-300 hover:border-zinc-600 hover:text-white'
                      }`}
                    >
                      {opt.icon}
                      <span>{t(opt.labelKey)}</span>
                      <span
                        className={`text-[9px] font-mono px-1 rounded ${
                          active
                            ? 'bg-black/25 text-current'
                            : 'bg-zinc-800/90 text-zinc-400'
                        }`}
                      >
                        {cnt}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Active Filter Summary Strip */}
        {(isFilterActive || filter.scope !== 'all') && (
          <div className="px-2 py-1 border-t border-zinc-800/70 bg-blue-950/15 flex flex-wrap items-center justify-between gap-1 text-[10px]">
            <div className="flex flex-wrap items-center gap-1 min-w-0">
              {isFilterActive && (
                <span className="font-mono text-zinc-300 font-semibold">
                  {t('hierarchy.matchCount', {
                    matched: matchedCount,
                    total: counts.total,
                  })}
                </span>
              )}

              {filter.scope !== 'all' && (
                <button
                  type="button"
                  onClick={() => onChangeFilter({ ...filter, scope: 'all' })}
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-blue-500/20 border border-blue-500/40 text-blue-200 hover:bg-blue-500/30 cursor-pointer"
                >
                  <span>{t(scopeLabelMap.get(filter.scope)!.labelKey)}</span>
                  <X className="w-2.5 h-2.5" />
                </button>
              )}

              {filter.types.map((tid) => {
                const meta = typeLabelMap.get(tid);
                if (!meta) return null;
                return (
                  <button
                    key={`chip-t-${tid}`}
                    type="button"
                    onClick={() => toggleType(tid)}
                    className={`inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded border cursor-pointer ${meta.activeClass}`}
                  >
                    <span>{t(meta.labelKey)}</span>
                    <X className="w-2.5 h-2.5" />
                  </button>
                );
              })}

              {filter.states.map((sid) => {
                const meta = stateLabelMap.get(sid);
                if (!meta) return null;
                return (
                  <button
                    key={`chip-s-${sid}`}
                    type="button"
                    onClick={() => toggleState(sid)}
                    className={`inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded border cursor-pointer ${meta.activeClass}`}
                  >
                    <span>{t(meta.labelKey)}</span>
                    <X className="w-2.5 h-2.5" />
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1 shrink-0 ml-auto">
              {isFilterActive && matchedCount > 0 && (
                <button
                  type="button"
                  onClick={onSelectAllMatches}
                  title={t('hierarchy.selectAllMatchesTooltip')}
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition cursor-pointer"
                >
                  <CheckSquare className="w-2.5 h-2.5 text-blue-400" />
                  <span>{t('hierarchy.selectAllShort')}</span>
                </button>
              )}
              <button
                type="button"
                onClick={onClearAll}
                className="px-1.5 py-0.5 rounded text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition cursor-pointer"
              >
                {t('hierarchy.clearFilters')}
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }
);
