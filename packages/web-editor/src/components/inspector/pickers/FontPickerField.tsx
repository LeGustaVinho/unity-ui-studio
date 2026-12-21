import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { FontAsset, makeAssetFavoriteKey } from '@unity-ui-studio/schema';
import {
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Folder,
  FolderOpen,
  FolderTree,
  Monitor,
  Search,
  Star,
  Type,
  Upload,
  X,
} from 'lucide-react';
import { useStudioStore } from '../../../store/useStudioStore';
import { openContextMenuFromEvent } from '../../../store/useContextMenuStore';
import { copyTextToClipboard } from '../../../utils/clipboard';
import { useI18n } from '../../../i18n';
import { HighlightedText } from '../../layout/HierarchyFilterBar';
import { FloatingPickerPopover } from './FloatingPickerPopover';
import {
  ensureFontLoaded,
  useFontLoadVersion,
} from '../../../utils/fontLoader';
import {
  AssetFolderNode,
  buildAssetFolderTree,
  extractFolderSegments,
} from '../../../utils/assetFolders';
import {
  AssetSourceFilter,
  filterAndSortFonts,
  FontFormatFilter,
  getRecentPickedIds,
  recordRecentPickedId,
} from '../../../utils/assetPicker';
import {
  AssetUsageFilter,
  buildAssetUsageIndex,
  createEmptyAssetUsageIndex,
} from '../../../utils/assetSearch';

export interface FontPickerFieldProps {
  label?: string;
  fontId: string | null;
  /** Optional current TMP_Text string used to live-preview each typeface */
  previewSample?: string;
  onChange: (fontId: string | null) => void;
  testId?: string;
}

function stripRichTextTags(raw?: string): string {
  if (!raw) return '';
  return raw
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 48);
}

export const FontPickerField: React.FC<FontPickerFieldProps> = React.memo(({
  label,
  fontId,
  previewSample,
  onChange,
  testId,
}) => {
  const { t } = useI18n();
  // Subscribe to dynamic font face load completion so previews re-render cleanly
  useFontLoadVersion();

  const projectId = useStudioStore((s) => s.project.id);
  const activeScreenId = useStudioStore((s) => s.activeScreenId);
  const activeAlternativeId = useStudioStore((s) => s.activeAlternativeId);
  const fontsById = useStudioStore((s) => s.project.assets.fonts);
  const favorites = useStudioStore((s) => s.project.assets.favorites);
  const toggleFavoriteAsset = useStudioStore((s) => s.toggleFavoriteAsset);
  const uploadLocalFont = useStudioStore((s) => s.uploadLocalFont);

  const anchorRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const [listScrollEl, setListScrollEl] = useState<HTMLDivElement | null>(null);

  const [open, setOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const [query, setQuery] = useState('');
  const [customSample, setCustomSample] = useState('');
  const deferredSample = useDeferredValue(customSample);
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [formatFilter, setFormatFilter] = useState<FontFormatFilter>('all');
  const [sourceFilter, setSourceFilter] = useState<AssetSourceFilter>('all');
  const [usageFilter, setUsageFilter] = useState<AssetUsageFilter>('all');
  const [sortMode, setSortMode] = useState<'favorites-first' | 'most-used'>(
    'favorites-first'
  );
  const [groupByFolder, setGroupByFolder] = useState(false);
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [focusedIdx, setFocusedIdx] = useState(-1);
  const [recentIds, setRecentIds] = useState<string[]>([]);

  const usageIndex = useMemo(() => {
    if (!open) return createEmptyAssetUsageIndex();
    return buildAssetUsageIndex(
      useStudioStore.getState().project,
      activeScreenId,
      activeAlternativeId
    );
  }, [open, activeScreenId, activeAlternativeId, fontsById]);

  const allFonts = useMemo(
    () => (open ? Object.values(fontsById) : []),
    [open, fontsById]
  );
  const favoriteKeys = useMemo(
    () => (open ? new Set(favorites ?? []) : new Set<string>()),
    [open, favorites]
  );
  const selectedFont = fontId ? fontsById[fontId] ?? null : null;

  // Ensure selected font is loaded for the trigger preview
  useEffect(() => {
    if (selectedFont) {
      void ensureFontLoaded(selectedFont);
    }
  }, [selectedFont]);

  // Sync recent list & focus input when opening (font previews load lazily as rows enter the virtual viewport)
  useEffect(() => {
    if (!open) return;
    setRecentIds(getRecentPickedIds(projectId, 'font'));
    setFocusedIdx(-1);
    requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
  }, [open, projectId]);

  const effectiveSample =
    deferredSample.trim() ||
    stripRichTextTags(previewSample) ||
    t('assets.fonts.sampleText');

  const favoriteFontCount = useMemo(
    () =>
      open
        ? allFonts.filter((f) =>
            favoriteKeys.has(makeAssetFavoriteKey('font', f.id))
          ).length
        : 0,
    [open, allFonts, favoriteKeys]
  );

  const fontUsageCounts = useMemo(() => {
    let usedProject = 0;
    let usedScreen = 0;
    if (open) {
      for (const f of allFonts) {
        if ((usageIndex.fontProjectCount.get(f.id) ?? 0) > 0) usedProject++;
        if ((usageIndex.fontScreenCount.get(f.id) ?? 0) > 0) usedScreen++;
      }
    }
    return { usedProject, usedScreen };
  }, [open, allFonts, usageIndex]);

  const filteredFonts = useMemo(
    () =>
      open
        ? filterAndSortFonts(allFonts, {
            query,
            onlyFavorites,
            formatFilter,
            sourceFilter,
            usageFilter,
            usageIndex,
            sortMode,
            favoriteKeys,
          })
        : [],
    [
      open,
      allFonts,
      query,
      onlyFavorites,
      formatFilter,
      sourceFilter,
      usageFilter,
      usageIndex,
      sortMode,
      favoriteKeys,
    ]
  );

  const recentFonts = useMemo(() => {
    if (!open) return [];
    const out: FontAsset[] = [];
    for (const id of recentIds) {
      const f = fontsById[id];
      if (f) out.push(f);
    }
    return out;
  }, [open, recentIds, fontsById]);

  const folderTree = useMemo(() => {
    if (!open || !groupByFolder) return [];
    return buildAssetFolderTree(filteredFonts, (f) =>
      extractFolderSegments(f.unityAssetPath, f.path, t('common.local'))
    );
  }, [open, groupByFolder, filteredFonts, t]);

  const fontRowVirtualizer = useVirtualizer({
    count: open && !groupByFolder ? filteredFonts.length : 0,
    getScrollElement: () => listScrollEl,
    estimateSize: () => 68,
    overscan: 6,
  });

  const visibleVirtualFonts = fontRowVirtualizer.getVirtualItems();
  const virtualRangeKey =
    visibleVirtualFonts.length > 0
      ? `${visibleVirtualFonts[0].index}-${visibleVirtualFonts[visibleVirtualFonts.length - 1].index}`
      : 'empty';

  useEffect(() => {
    if (!open) return;
    for (const f of recentFonts) {
      void ensureFontLoaded(f);
    }
  }, [open, recentFonts]);

  useEffect(() => {
    if (!open || groupByFolder || virtualRangeKey === 'empty') return;
    const [startStr, endStr] = virtualRangeKey.split('-');
    const start = Number(startStr);
    const end = Number(endStr);
    for (let i = start; i <= end; i++) {
      const f = filteredFonts[i];
      if (f) void ensureFontLoaded(f);
    }
  }, [open, groupByFolder, virtualRangeKey, filteredFonts]);

  useEffect(() => {
    if (!open || !groupByFolder) return;
    let loaded = 0;
    const visit = (nodes: typeof folderTree, depth: number) => {
      for (const folder of nodes) {
        if (loaded >= 32) return;
        const isExpanded =
          query.trim().length > 0 ? true : expandedFolders[folder.id] ?? depth === 0;
        if (isExpanded) {
          for (const f of folder.items) {
            if (loaded++ >= 32) return;
            void ensureFontLoaded(f);
          }
          visit(folder.subfolders, depth + 1);
        }
      }
    };
    visit(folderTree, 0);
  }, [open, groupByFolder, folderTree, expandedFolders, query]);

  const commitPick = (fid: string | null, closeAfter = false) => {
    if (fid) {
      const next = recordRecentPickedId(projectId, 'font', fid);
      setRecentIds(next);
    }
    onChange(fid);
    if (closeAfter) setOpen(false);
  };

  const handleUploadFonts = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    let lastUploaded: FontAsset | null = null;
    for (const f of Array.from(files)) {
      const uploaded = await uploadLocalFont(f);
      if (uploaded) lastUploaded = uploaded;
    }
    if (lastUploaded) {
      void ensureFontLoaded(lastUploaded);
      commitPick(lastUploaded.id, false);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (e.dataTransfer.types.includes('application/x-uistudio-asset')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      if (!dragOver) setDragOver(true);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    setDragOver(false);
    const raw = e.dataTransfer.getData('application/x-uistudio-asset');
    if (!raw) return;
    try {
      const payload = JSON.parse(raw) as { kind?: string; id?: string };
      if (payload.kind === 'font' && payload.id && fontsById[payload.id]) {
        e.preventDefault();
        e.stopPropagation();
        commitPick(payload.id, false);
      }
    } catch {
      // ignore invalid payload
    }
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent) => {
    if (filteredFonts.length === 0) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next =
        e.key === 'ArrowDown'
          ? Math.min(filteredFonts.length - 1, focusedIdx + 1)
          : Math.max(0, focusedIdx - 1);
      setFocusedIdx(next);
      if (!groupByFolder) {
        fontRowVirtualizer.scrollToIndex(next, { align: 'auto' });
      }
      const target = filteredFonts[next];
      if (target) {
        void ensureFontLoaded(target);
        commitPick(target.id, false);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (focusedIdx >= 0 && filteredFonts[focusedIdx]) {
        commitPick(filteredFonts[focusedIdx].id, true);
      } else if (filteredFonts.length === 1) {
        commitPick(filteredFonts[0].id, true);
      } else {
        setOpen(false);
      }
    }
  };

  const activeFilterCount =
    (onlyFavorites ? 1 : 0) +
    (formatFilter !== 'all' ? 1 : 0) +
    (usageFilter !== 'all' ? 1 : 0) +
    (sourceFilter !== 'all' ? 1 : 0);

  const resetFilters = () => {
    setQuery('');
    setOnlyFavorites(false);
    setFormatFilter('all');
    setUsageFilter('all');
    setSourceFilter('all');
  };

  const renderFontRow = (f: FontAsset, index?: number) => {
    const isSelected = f.id === fontId;
    const isFocused = index !== undefined && index === focusedIdx;
    const isFav = favoriteKeys.has(makeAssetFavoriteKey('font', f.id));

    return (
      <div
        key={f.id}
        role="option"
        aria-selected={isSelected}
        onMouseEnter={() => void ensureFontLoaded(f)}
        onClick={() => commitPick(f.id, false)}
        onDoubleClick={() => commitPick(f.id, true)}
        onContextMenu={(e) => {
          const st = useStudioStore.getState();
          openContextMenuFromEvent(
            e,
            [
              { type: 'label', text: f.name },
              {
                type: 'item',
                id: 'fp-row-select',
                label: t('contextMenu.selectFont'),
                icon: <Type className="w-3.5 h-3.5" />,
                onSelect: () => commitPick(f.id, true),
              },
              {
                type: 'item',
                id: 'fp-row-fav',
                label: isFav
                  ? t('assets.favorite.remove')
                  : t('assets.favorite.add'),
                icon: <Star className="w-3.5 h-3.5" />,
                onSelect: () => toggleFavoriteAsset('font', f.id),
              },
              {
                type: 'item',
                id: 'fp-row-copy',
                label: f.unityAssetPath
                  ? t('contextMenu.copyAssetPath')
                  : t('contextMenu.copyName'),
                icon: <Copy className="w-3.5 h-3.5" />,
                onSelect: () => {
                  void copyTextToClipboard(f.unityAssetPath ?? f.name).then((ok) => {
                    if (ok) st.showToast(t('contextMenu.toastCopied'));
                  });
                },
              },
            ],
            { testId: `ctx-font-picker-row-${f.id}` }
          );
        }}
        className={`group p-2.5 rounded-lg border cursor-pointer transition space-y-1.5 ${
          isSelected
            ? 'bg-purple-500/20 border-purple-400 ring-1 ring-purple-400/40'
            : isFocused
              ? 'bg-zinc-800 border-zinc-500'
              : 'bg-zinc-900/80 border-zinc-800 hover:border-zinc-600 hover:bg-zinc-800/60'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <Type className="w-3.5 h-3.5 text-purple-400 shrink-0" />
            <span className="text-xs font-medium text-zinc-100 truncate">
              <HighlightedText text={f.name} query={query} />
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {(usageIndex.fontProjectCount.get(f.id) ?? 0) > 0 && (
              <span
                title={t('assets.usage.badge', {
                  count: usageIndex.fontProjectCount.get(f.id) ?? 0,
                })}
                className="text-[9px] px-1 py-0.5 rounded bg-indigo-600/35 border border-indigo-400/40 text-indigo-200 font-mono"
              >
                ×{usageIndex.fontProjectCount.get(f.id)}
              </span>
            )}
            <span className="text-[9px] uppercase px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 font-mono">
              {f.format}
            </span>
            <span className="text-[9px] px-1.5 py-0.5 rounded bg-zinc-800/80 text-zinc-400">
              {f.source === 'unity-sync' ? t('common.unity') : t('common.local')}
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleFavoriteAsset('font', f.id);
              }}
              title={isFav ? t('assets.favorite.remove') : t('assets.favorite.add')}
              className={`p-0.5 rounded hover:bg-zinc-700 cursor-pointer transition ${
                isFav
                  ? 'text-amber-400'
                  : 'opacity-0 group-hover:opacity-100 text-zinc-400 hover:text-amber-300'
              }`}
            >
              <Star className={`w-3 h-3 ${isFav ? 'fill-amber-400' : ''}`} />
            </button>
          </div>
        </div>

        <div
          className="text-base text-zinc-200 truncate leading-snug py-0.5"
          style={{ fontFamily: `"${f.familyName}", sans-serif` }}
        >
          {effectiveSample}
        </div>

        {(f.unityAssetPath || f.path) && (
          <div className="text-[9.5px] font-mono text-zinc-500 truncate">
            {f.unityAssetPath ?? f.path}
          </div>
        )}
      </div>
    );
  };

  const renderFolderNodes = (
    nodes: AssetFolderNode<FontAsset>[],
    depth: number
  ): React.ReactNode =>
    nodes.map((folder) => {
      const isOpen =
        query.trim().length > 0 ? true : expandedFolders[folder.id] ?? depth === 0;
      return (
        <div key={folder.id} className="space-y-1">
          <button
            type="button"
            onClick={() =>
              setExpandedFolders((prev) => ({
                ...prev,
                [folder.id]: !(prev[folder.id] ?? depth === 0),
              }))
            }
            style={{ paddingLeft: `${depth * 12 + 6}px` }}
            className="w-full flex items-center justify-between gap-1.5 pr-2 py-1 rounded bg-zinc-900/75 hover:bg-zinc-800 border border-zinc-800/80 text-left cursor-pointer"
          >
            <span className="flex items-center gap-1.5 min-w-0">
              {isOpen ? (
                <ChevronDown className="w-3 h-3 text-zinc-400 shrink-0" />
              ) : (
                <ChevronRight className="w-3 h-3 text-zinc-400 shrink-0" />
              )}
              {isOpen ? (
                <FolderOpen className="w-3.5 h-3.5 text-amber-400/90 shrink-0" />
              ) : (
                <Folder className="w-3.5 h-3.5 text-amber-400/80 shrink-0" />
              )}
              <span className="text-[11px] font-medium text-zinc-200 truncate">
                {folder.name}
              </span>
            </span>
            <span className="text-[9px] px-1.5 py-0.2 rounded bg-zinc-800 text-zinc-400 font-mono">
              {folder.totalCount}
            </span>
          </button>
          {isOpen && (
            <div className="space-y-1.5 pl-2">
              {folder.subfolders.length > 0 &&
                renderFolderNodes(folder.subfolders, depth + 1)}
              {folder.items.map((f) => renderFontRow(f))}
            </div>
          )}
        </div>
      );
    });

  return (
    <div ref={anchorRef} className="space-y-1">
      {label && <span className="text-[11px] text-zinc-400">{label}</span>}

      {/* Trigger */}
      <div
        data-testid={testId}
        onClick={() => setOpen((v) => !v)}
        onContextMenu={(e) => {
          const st = useStudioStore.getState();
          const isFav = selectedFont
            ? (st.project.assets.favorites ?? []).includes(
                makeAssetFavoriteKey('font', selectedFont.id)
              )
            : false;
          openContextMenuFromEvent(
            e,
            [
              ...(selectedFont ? [{ type: 'label' as const, text: selectedFont.name }] : []),
              {
                type: 'item',
                id: 'fp-field-open',
                label: t('contextMenu.openFontPicker'),
                icon: <Search className="w-3.5 h-3.5" />,
                onSelect: () => setOpen(true),
              },
              ...(selectedFont
                ? [
                    {
                      type: 'item' as const,
                      id: 'fp-field-fav',
                      label: isFav
                        ? t('assets.favorite.remove')
                        : t('assets.favorite.add'),
                      icon: <Star className="w-3.5 h-3.5" />,
                      onSelect: () => toggleFavoriteAsset('font', selectedFont.id),
                    },
                    {
                      type: 'item' as const,
                      id: 'fp-field-copy',
                      label: selectedFont.unityAssetPath
                        ? t('contextMenu.copyAssetPath')
                        : t('contextMenu.copyName'),
                      icon: <Copy className="w-3.5 h-3.5" />,
                      onSelect: () => {
                        void copyTextToClipboard(
                          selectedFont.unityAssetPath ?? selectedFont.name
                        ).then((ok) => {
                          if (ok) st.showToast(t('contextMenu.toastCopied'));
                        });
                      },
                    },
                    { type: 'separator' as const },
                    {
                      type: 'item' as const,
                      id: 'fp-field-clear',
                      label: t('contextMenu.clearFont'),
                      icon: <X className="w-3.5 h-3.5" />,
                      danger: true,
                      onSelect: () => commitPick(null, false),
                    },
                  ]
                : []),
            ],
            { testId: 'ctx-font-picker-field' }
          );
        }}
        onDragOver={handleDragOver}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpen((v) => !v);
          }
        }}
        className={`group flex items-center gap-2 p-1.5 rounded-lg border cursor-pointer transition ${
          dragOver
            ? 'bg-purple-500/20 border-purple-400 ring-2 ring-purple-500/40'
            : open
              ? 'bg-zinc-800/90 border-purple-500'
              : 'bg-zinc-900/95 border-zinc-700/80 hover:border-zinc-500'
        }`}
      >
        <div
          className="w-9 h-9 rounded-md bg-zinc-950 border border-zinc-700/80 flex items-center justify-center shrink-0 text-sm font-semibold text-purple-200 select-none"
          style={
            selectedFont
              ? { fontFamily: `"${selectedFont.familyName}", sans-serif` }
              : undefined
          }
        >
          Aa
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span
              className="text-xs font-medium text-zinc-100 truncate"
              style={
                selectedFont
                  ? { fontFamily: `"${selectedFont.familyName}", sans-serif` }
                  : undefined
              }
            >
              {selectedFont ? selectedFont.name : t('components.tmp.defaultFont')}
            </span>
          </div>
          <div className="text-[10px] text-zinc-500 truncate">
            {selectedFont ? (
              <span className="uppercase font-mono">
                {selectedFont.format} ·{' '}
                {selectedFont.source === 'unity-sync'
                  ? t('common.unity')
                  : t('common.local')}
              </span>
            ) : (
              <span>{t('picker.font.defaultHint')}</span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          {selectedFont && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                commitPick(null, false);
              }}
              title={t('common.clear')}
              className="p-1 rounded hover:bg-zinc-700 text-zinc-500 hover:text-red-400 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <span className="p-1 rounded text-zinc-400 group-hover:text-zinc-100">
            <Search className="w-3.5 h-3.5" />
          </span>
        </div>
      </div>

      {/* Hidden upload input */}
      <input
        ref={uploadInputRef}
        type="file"
        accept=".ttf,.otf,.woff2"
        multiple
        className="hidden"
        onChange={(e) => {
          void handleUploadFonts(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Floating Font Picker Popover (conditionally mounted so closed pickers build zero dead JSX) */}
      {open && (
      <FloatingPickerPopover
        open={open}
        anchorRef={anchorRef}
        onClose={() => setOpen(false)}
        width={496}
        maxHeight={580}
        preferredSide="left"
        testId="font-picker-popover"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-3 py-2.5 border-b border-zinc-800 bg-[#181a21] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Type className="w-4 h-4 text-purple-400 shrink-0" />
            <span className="text-xs font-semibold text-zinc-100 truncate">
              {t('picker.font.title')}
            </span>
            <span className="text-[10px] font-mono text-zinc-400 bg-zinc-800/90 px-1.5 py-0.5 rounded">
              {filteredFonts.length}/{allFonts.length}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            title={t('common.close')}
            className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search, Sample Preview Input & Filter Bar */}
        <div className="p-2.5 border-b border-zinc-800/90 space-y-2 bg-[#1a1c24] shrink-0">
          <div className="flex items-center gap-1.5">
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                data-testid="font-picker-search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder={t('picker.font.searchPlaceholder')}
                className="w-full bg-zinc-900 border border-zinc-700/80 rounded-lg pl-8 pr-7 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-purple-500"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <select
              aria-label={t('picker.sortLabel')}
              value={sortMode}
              onChange={(e) =>
                setSortMode(e.target.value as 'favorites-first' | 'most-used')
              }
              className="bg-zinc-900 border border-zinc-700/80 rounded-lg px-2 py-1.5 text-[11px] text-zinc-200 focus:outline-none focus:border-purple-500"
            >
              <option value="favorites-first">{t('picker.sort.favorites')}</option>
              <option value="most-used">{t('picker.sort.mostUsed')}</option>
            </select>
          </div>

          {/* Live sample preview input */}
          <input
            type="text"
            value={customSample}
            onChange={(e) => setCustomSample(e.target.value)}
            placeholder={t('picker.font.samplePlaceholder', {
              sample: stripRichTextTags(previewSample) || t('assets.fonts.sampleText'),
            })}
            className="w-full bg-zinc-900/70 border border-zinc-800 rounded px-2.5 py-1 text-[11px] text-zinc-200 placeholder-zinc-500 focus:outline-none focus:border-purple-500/70"
          />

          {/* Filter Chips */}
          <div className="flex items-center flex-wrap gap-1">
            {(fontUsageCounts.usedScreen > 0 ||
              usageFilter === 'used-screen') && (
              <button
                type="button"
                onClick={() =>
                  setUsageFilter((u) =>
                    u === 'used-screen' ? 'all' : 'used-screen'
                  )
                }
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] border cursor-pointer transition ${
                  usageFilter === 'used-screen'
                    ? 'bg-cyan-500/20 border-cyan-400/70 text-cyan-200'
                    : 'bg-zinc-900 border-zinc-700/80 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Monitor className="w-2.5 h-2.5 text-cyan-400" />
                {t('assets.filters.usage.usedScreen')} ({fontUsageCounts.usedScreen})
              </button>
            )}
            {(fontUsageCounts.usedProject > 0 ||
              usageFilter === 'used-project') && (
              <button
                type="button"
                onClick={() =>
                  setUsageFilter((u) =>
                    u === 'used-project' ? 'all' : 'used-project'
                  )
                }
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] border cursor-pointer transition ${
                  usageFilter === 'used-project'
                    ? 'bg-indigo-500/25 border-indigo-400/70 text-indigo-200'
                    : 'bg-zinc-900 border-zinc-700/80 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <CheckSquare className="w-2.5 h-2.5 text-indigo-400" />
                {t('assets.filters.usage.usedProject')} ({fontUsageCounts.usedProject})
              </button>
            )}
            <button
              type="button"
              onClick={() => setOnlyFavorites((v) => !v)}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] border cursor-pointer transition ${
                onlyFavorites
                  ? 'bg-amber-500/20 border-amber-400/70 text-amber-200'
                  : 'bg-zinc-900 border-zinc-700/80 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Star
                className={`w-2.5 h-2.5 ${onlyFavorites ? 'fill-amber-400 text-amber-400' : ''}`}
              />
              {t('picker.filter.favorites')} ({favoriteFontCount})
            </button>

            {(['all', 'ttf', 'otf', 'woff2'] as const).map((fmt) => (
              <button
                key={fmt}
                type="button"
                onClick={() => setFormatFilter(fmt)}
                className={`px-2 py-0.5 rounded-full text-[10px] uppercase border cursor-pointer transition ${
                  formatFilter === fmt
                    ? 'bg-purple-500/25 border-purple-400/70 text-purple-200'
                    : 'bg-zinc-900 border-zinc-700/80 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {fmt === 'all' ? t('picker.filter.sourceAll') : fmt}
              </button>
            ))}

            {(
              [
                ['unity-sync', t('common.unity')],
                ['local', t('common.local')],
              ] as const
            ).map(([src, lbl]) => (
              <button
                key={src}
                type="button"
                onClick={() =>
                  setSourceFilter((prev) => (prev === src ? 'all' : src))
                }
                className={`px-2 py-0.5 rounded-full text-[10.5px] border cursor-pointer transition ${
                  sourceFilter === src
                    ? 'bg-blue-500/20 border-blue-400/70 text-blue-200'
                    : 'bg-zinc-900 border-zinc-700/80 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {lbl}
              </button>
            ))}

            <button
              type="button"
              onClick={() => setGroupByFolder((v) => !v)}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] border cursor-pointer transition ml-auto ${
                groupByFolder
                  ? 'bg-indigo-500/25 border-indigo-400/70 text-indigo-200'
                  : 'bg-zinc-900 border-zinc-700/80 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <FolderTree className="w-2.5 h-2.5" />
              {t('assets.folders')}
            </button>
          </div>
        </div>

        {/* Font Cards List */}
        <div
          ref={setListScrollEl}
          className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2"
        >
          {/* Recent Fonts */}
          {!query.trim() && activeFilterCount === 0 && recentFonts.length > 0 && (
            <div className="space-y-1">
              <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
                <Clock className="w-3 h-3 text-zinc-500" />
                {t('picker.recent')}
              </div>
              <div className="flex flex-wrap gap-1">
                {recentFonts.map((f) => (
                  <button
                    key={`recent-font-${f.id}`}
                    type="button"
                    onClick={() => commitPick(f.id, false)}
                    onDoubleClick={() => commitPick(f.id, true)}
                    style={{ fontFamily: `"${f.familyName}", sans-serif` }}
                    className={`px-2 py-1 rounded-md border text-[11px] cursor-pointer transition ${
                      f.id === fontId
                        ? 'bg-purple-500/25 border-purple-400 text-purple-100'
                        : 'bg-zinc-900 border-zinc-700/80 text-zinc-200 hover:border-zinc-500'
                    }`}
                  >
                    {f.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Default Font Option */}
          <button
            type="button"
            onClick={() => commitPick(null, false)}
            onDoubleClick={() => commitPick(null, true)}
            className={`w-full p-2.5 rounded-lg border text-left cursor-pointer transition space-y-1 ${
              fontId === null
                ? 'bg-purple-500/15 border-purple-400/80 text-purple-100'
                : 'bg-zinc-900/60 border-dashed border-zinc-700 text-zinc-300 hover:border-zinc-500'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-medium">
              <span>{t('components.tmp.defaultFont')}</span>
              {fontId === null && (
                <span className="text-[9px] uppercase font-semibold text-purple-300">
                  {t('picker.selected')}
                </span>
              )}
            </div>
            <div className="text-sm text-zinc-400 truncate">{effectiveSample}</div>
          </button>

          {filteredFonts.length === 0 ? (
            <div className="py-8 text-center space-y-2">
              <Type className="w-7 h-7 text-zinc-600 mx-auto" />
              <div className="text-xs text-zinc-400">
                {allFonts.length === 0
                  ? t('assets.fonts.empty')
                  : t('picker.noResults')}
              </div>
              {activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-[11px] text-zinc-200 cursor-pointer"
                >
                  {t('picker.resetFilters')}
                </button>
              )}
            </div>
          ) : groupByFolder ? (
            <div className="space-y-1.5">{renderFolderNodes(folderTree, 0)}</div>
          ) : (
            <div
              className="relative w-full"
              style={{ height: `${fontRowVirtualizer.getTotalSize()}px` }}
            >
              {visibleVirtualFonts.map((vi) => {
                const f = filteredFonts[vi.index];
                if (!f) return null;
                return (
                  <div
                    key={f.id}
                    data-index={vi.index}
                    ref={fontRowVirtualizer.measureElement}
                    className="absolute left-0 right-0 pb-1.5"
                    style={{ transform: `translateY(${vi.start}px)` }}
                  >
                    {renderFontRow(f, vi.index)}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-3 py-2 border-t border-zinc-800 bg-[#171920] flex items-center justify-between gap-2 shrink-0">
          <span className="text-[10px] text-zinc-500 truncate">
            {t('picker.livePreviewHint')}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => uploadInputRef.current?.click()}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-[11px] text-zinc-200 cursor-pointer"
            >
              <Upload className="w-3 h-3 text-purple-400" />
              {t('picker.importFont')}
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="px-2.5 py-1 rounded-md bg-purple-600 hover:bg-purple-500 text-[11px] font-medium text-white cursor-pointer"
            >
              {t('common.done')}
            </button>
          </div>
        </div>
      </FloatingPickerPopover>
      )}
    </div>
  );
});
