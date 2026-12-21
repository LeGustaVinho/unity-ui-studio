import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  makeAssetFavoriteKey,
  SpriteAsset,
  SpriteAtlasAsset,
} from '@unity-ui-studio/schema';
import {
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Folder,
  FolderOpen,
  FolderTree,
  Grid2x2,
  Grid3x3,
  Image as ImageIcon,
  ImagePlus,
  Layers,
  List,
  Monitor,
  RectangleHorizontal,
  RectangleVertical,
  Scissors,
  Search,
  Square,
  Star,
  Upload,
  X,
} from 'lucide-react';
import { useStudioStore } from '../../../store/useStudioStore';
import { openContextMenuFromEvent } from '../../../store/useContextMenuStore';
import { copyTextToClipboard } from '../../../utils/clipboard';
import { type TranslationKey, useI18n } from '../../../i18n';
import { SpriteThumbnail } from '../../common/SpriteThumbnail';
import { HighlightedText } from '../../layout/HierarchyFilterBar';
import {
  getAssetBackdropClass,
  ROLE_CHIP_META,
} from '../../layout/AssetFilterBar';
import { FloatingPickerPopover } from './FloatingPickerPopover';
import {
  AssetFolderNode,
  buildAssetFolderTree,
  collectAllFolderIds,
  extractFolderSegments,
} from '../../../utils/assetFolders';
import {
  AssetSourceFilter,
  buildSpriteToAtlasesMap,
  filterAndSortSprites,
  getRecentPickedIds,
  hasNineSliceBorder,
  isPsdAtlas,
  recordRecentPickedId,
  SpriteSortMode,
} from '../../../utils/assetPicker';
import {
  AssetBackdropMode,
  AssetUsageFilter,
  buildAssetUsageIndex,
  classifySpriteVisualRoles,
  createEmptyAssetUsageIndex,
  SpriteShapeFilter,
  SpriteVisualRole,
} from '../../../utils/assetSearch';

type SpriteViewMode = 'grid-compact' | 'grid-large' | 'list';

export interface SpritePickerFieldProps {
  label?: string;
  spriteId: string | null;
  spriteAtlasId?: string | null;
  onChange: (spriteId: string | null, atlasId?: string | null) => void;
  /** Optional explicit atlas-only change callback (used by Image component) */
  onChangeAtlas?: (atlasId: string | null) => void;
  /** Shows the 9-Slice editor button next to the field (Image component) */
  onEditNineSlice?: (spriteId: string) => void;
  /** Show Atlas filter & badge affordances (Image / RawImage) */
  showAtlasControls?: boolean;
  /** 'default' = rich ObjectField, 'compact' = slim row, 'icon' = 26x26 button */
  variant?: 'default' | 'compact' | 'icon';
  placeholder?: string;
  title?: string;
  testId?: string;
}

const BATCH_SIZE = 60;

export const SpritePickerField: React.FC<SpritePickerFieldProps> = React.memo(({
  label,
  spriteId,
  spriteAtlasId = null,
  onChange,
  onChangeAtlas,
  onEditNineSlice,
  showAtlasControls = true,
  variant = 'default',
  placeholder,
  title,
  testId,
}) => {
  const { t } = useI18n();
  const projectId = useStudioStore((s) => s.project.id);
  const activeScreenId = useStudioStore((s) => s.activeScreenId);
  const activeAlternativeId = useStudioStore((s) => s.activeAlternativeId);
  const spritesById = useStudioStore((s) => s.project.assets.sprites);
  const spriteAtlasesMap = useStudioStore(
    (s) => s.project.assets.spriteAtlases
  );
  const favorites = useStudioStore((s) => s.project.assets.favorites);
  const toggleFavoriteAsset = useStudioStore((s) => s.toggleFavoriteAsset);
  const uploadLocalSprite = useStudioStore((s) => s.uploadLocalSprite);

  const anchorRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const [open, setOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  // Picker state
  const [query, setQuery] = useState('');
  const [atlasFilter, setAtlasFilter] = useState<string>(spriteAtlasId ?? 'all');
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [onlyNineSlice, setOnlyNineSlice] = useState(false);
  const [sourceFilter, setSourceFilter] = useState<AssetSourceFilter>('all');
  const [usageFilter, setUsageFilter] = useState<AssetUsageFilter>('all');
  const [visualRole, setVisualRole] = useState<SpriteVisualRole | 'all'>('all');
  const [shapeFilter, setShapeFilter] = useState<SpriteShapeFilter>('all');
  const [sortMode, setSortMode] = useState<SpriteSortMode>('favorites-first');
  const [viewMode, setViewMode] = useState<SpriteViewMode>('grid-compact');
  const [backdropMode, setBackdropMode] = useState<AssetBackdropMode>(() => {
    try {
      const saved = window.localStorage.getItem('uistudio_assets_backdrop');
      if (saved === 'checker' || saved === 'dark' || saved === 'light') {
        return saved;
      }
    } catch {
      // ignore storage errors
    }
    return 'checker';
  });
  const [groupByFolder, setGroupByFolder] = useState(false);
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [visibleLimit, setVisibleLimit] = useState(BATCH_SIZE);
  const [hoveredSpriteId, setHoveredSpriteId] = useState<string | null>(null);
  const [focusedIdx, setFocusedIdx] = useState(-1);
  const [recentIds, setRecentIds] = useState<string[]>([]);

  const usageIndex = useMemo(() => {
    if (!open) return createEmptyAssetUsageIndex();
    return buildAssetUsageIndex(
      useStudioStore.getState().project,
      activeScreenId,
      activeAlternativeId
    );
  }, [open, activeScreenId, activeAlternativeId, spritesById]);

  const allSprites = useMemo(
    () => (open ? Object.values(spritesById) : []),
    [open, spritesById]
  );
  const atlases = useMemo(
    () =>
      open || showAtlasControls
        ? Object.values(spriteAtlasesMap ?? {}).sort((a, b) =>
            a.name.localeCompare(b.name)
          )
        : [],
    [open, showAtlasControls, spriteAtlasesMap]
  );

  const favoriteKeys = useMemo(
    () => (open ? new Set(favorites ?? []) : new Set<string>()),
    [open, favorites]
  );
  const spriteToAtlases = useMemo(
    () => (open || showAtlasControls ? buildSpriteToAtlasesMap(atlases) : new Map()),
    [open, showAtlasControls, atlases]
  );

  const selectedSprite = spriteId ? spritesById[spriteId] ?? null : null;
  const activeAtlas = spriteAtlasId
    ? atlases.find((a) => a.id === spriteAtlasId) ?? null
    : null;
  const containingAtlas = useMemo(() => {
    if (activeAtlas) return activeAtlas;
    if (!spriteId) return null;
    return spriteToAtlases.get(spriteId)?.[0] ?? null;
  }, [activeAtlas, spriteId, spriteToAtlases]);

  // Reset pagination & sync recent list when opening
  useEffect(() => {
    if (!open) return;
    setRecentIds(getRecentPickedIds(projectId, 'sprite'));
    setVisibleLimit(BATCH_SIZE);
    setHoveredSpriteId(null);
    setFocusedIdx(-1);
    requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
  }, [open, projectId]);

  useEffect(() => {
    if (!open) return;
    setVisibleLimit(BATCH_SIZE);
    setFocusedIdx(-1);
  }, [
    open,
    query,
    atlasFilter,
    onlyFavorites,
    onlyNineSlice,
    sourceFilter,
    usageFilter,
    visualRole,
    shapeFilter,
    sortMode,
  ]);

  const pickerFacetCounts = useMemo(() => {
    const roles: Record<SpriteVisualRole, number> = {
      buttons: 0,
      icons: 0,
      panels: 0,
      backgrounds: 0,
      bars: 0,
      cards: 0,
    };
    let favCount = 0;
    let nineCount = 0;
    let usedProject = 0;
    let usedScreen = 0;
    if (open) {
      for (const sp of allSprites) {
        if (favoriteKeys.has(makeAssetFavoriteKey('sprite', sp.id))) favCount++;
        if (hasNineSliceBorder(sp)) nineCount++;
        if ((usageIndex.spriteProjectCount.get(sp.id) ?? 0) > 0) usedProject++;
        if ((usageIndex.spriteScreenCount.get(sp.id) ?? 0) > 0) usedScreen++;
        for (const r of classifySpriteVisualRoles(sp)) roles[r]++;
      }
    }
    return { favCount, nineCount, usedProject, usedScreen, roles };
  }, [open, allSprites, favoriteKeys, usageIndex]);

  const favoriteSpriteCount = pickerFacetCounts.favCount;
  const nineSliceCount = pickerFacetCounts.nineCount;

  const filteredSprites = useMemo(
    () =>
      open
        ? filterAndSortSprites(allSprites, {
            query,
            atlasFilter,
            onlyFavorites,
            onlyNineSlice,
            sourceFilter,
            usageFilter,
            visualRole,
            shapeFilter,
            usageIndex,
            sortMode,
            favoriteKeys,
            recentIds,
            atlases,
          })
        : [],
    [
      open,
      allSprites,
      query,
      atlasFilter,
      onlyFavorites,
      onlyNineSlice,
      sourceFilter,
      usageFilter,
      visualRole,
      shapeFilter,
      usageIndex,
      sortMode,
      favoriteKeys,
      recentIds,
      atlases,
    ]
  );

  const duplicateNameCounts = useMemo(() => {
    const counts = new Map<string, number>();
    if (!open) return counts;
    for (const sp of filteredSprites) {
      counts.set(sp.name, (counts.get(sp.name) ?? 0) + 1);
    }
    return counts;
  }, [open, filteredSprites]);

  const recentSprites = useMemo(() => {
    if (!open) return [];
    const out: SpriteAsset[] = [];
    for (const id of recentIds) {
      const sp = spritesById[id];
      if (sp) out.push(sp);
    }
    return out;
  }, [open, recentIds, spritesById]);

  const folderTree = useMemo(() => {
    if (!open || !groupByFolder) return [];
    return buildAssetFolderTree(filteredSprites, (sp) =>
      extractFolderSegments(sp.unityAssetPath, sp.path, t('common.local'))
    );
  }, [open, groupByFolder, filteredSprites, t]);

  const allFolderIds = useMemo(
    () => (open && groupByFolder ? collectAllFolderIds(folderTree) : []),
    [open, groupByFolder, folderTree]
  );

  const commitPick = (sid: string | null, closeAfter = false) => {
    const resolvedAtlasId =
      atlasFilter && atlasFilter !== 'all' && atlasFilter !== 'unpacked'
        ? atlasFilter
        : sid
          ? spriteToAtlases.get(sid)?.[0]?.id ?? null
          : null;

    if (sid) {
      const nextRecent = recordRecentPickedId(projectId, 'sprite', sid);
      setRecentIds(nextRecent);
    }
    onChange(sid, showAtlasControls ? resolvedAtlasId : undefined);
    if (closeAfter) {
      setOpen(false);
    }
  };

  const openWithAtlas = (targetAtlasId?: string | null) => {
    setAtlasFilter(targetAtlasId ?? spriteAtlasId ?? 'all');
    setOpen(true);
  };

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    let lastUploaded: SpriteAsset | null = null;
    for (const f of Array.from(files)) {
      const uploaded = await uploadLocalSprite(f);
      if (uploaded) lastUploaded = uploaded;
    }
    if (lastUploaded) {
      setAtlasFilter('all');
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

  const handleDragLeave = () => {
    if (dragOver) setDragOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    setDragOver(false);
    const raw = e.dataTransfer.getData('application/x-uistudio-asset');
    if (!raw) return;
    try {
      const payload = JSON.parse(raw) as {
        kind?: string;
        id?: string;
        atlasId?: string;
      };
      if (payload.kind === 'sprite' && payload.id && spritesById[payload.id]) {
        e.preventDefault();
        e.stopPropagation();
        const nextRecent = recordRecentPickedId(projectId, 'sprite', payload.id);
        setRecentIds(nextRecent);
        onChange(
          payload.id,
          showAtlasControls
            ? payload.atlasId ?? spriteToAtlases.get(payload.id)?.[0]?.id ?? null
            : undefined
        );
      }
    } catch {
      // ignore invalid drag payload
    }
  };

  // Keyboard navigation inside grid/list
  const visibleSprites = useMemo(
    () => filteredSprites.slice(0, visibleLimit),
    [filteredSprites, visibleLimit]
  );

  const columnsPerRow =
    viewMode === 'list' ? 1 : viewMode === 'grid-large' ? 3 : 5;

  const handleSearchKeyDown = (e: React.KeyboardEvent) => {
    if (visibleSprites.length === 0) return;
    if (
      e.key === 'ArrowRight' ||
      e.key === 'ArrowLeft' ||
      e.key === 'ArrowDown' ||
      e.key === 'ArrowUp'
    ) {
      e.preventDefault();
      let next = focusedIdx;
      if (next < 0) {
        next = 0;
      } else if (e.key === 'ArrowRight') {
        next = Math.min(visibleSprites.length - 1, next + 1);
      } else if (e.key === 'ArrowLeft') {
        next = Math.max(0, next - 1);
      } else if (e.key === 'ArrowDown') {
        next = Math.min(visibleSprites.length - 1, next + columnsPerRow);
      } else if (e.key === 'ArrowUp') {
        next = Math.max(0, next - columnsPerRow);
      }
      setFocusedIdx(next);
      const target = visibleSprites[next];
      if (target) {
        setHoveredSpriteId(target.id);
        commitPick(target.id, false);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (focusedIdx >= 0 && visibleSprites[focusedIdx]) {
        commitPick(visibleSprites[focusedIdx].id, true);
      } else if (visibleSprites.length === 1) {
        commitPick(visibleSprites[0].id, true);
      } else {
        setOpen(false);
      }
    }
  };

  const inspectedSprite =
    (hoveredSpriteId ? spritesById[hoveredSpriteId] : null) ?? selectedSprite;
  const inspectedAtlas = inspectedSprite
    ? spriteToAtlases.get(inspectedSprite.id)?.[0] ?? null
    : null;

  const activeFilterCount =
    (onlyFavorites ? 1 : 0) +
    (onlyNineSlice ? 1 : 0) +
    (sourceFilter !== 'all' ? 1 : 0) +
    (usageFilter !== 'all' ? 1 : 0) +
    (visualRole !== 'all' ? 1 : 0) +
    (shapeFilter !== 'all' ? 1 : 0) +
    (atlasFilter !== 'all' ? 1 : 0);

  const resetFilters = () => {
    setQuery('');
    setAtlasFilter('all');
    setOnlyFavorites(false);
    setOnlyNineSlice(false);
    setSourceFilter('all');
    setUsageFilter('all');
    setVisualRole('all');
    setShapeFilter('all');
  };

  const openSpriteTriggerMenu = (e: React.MouseEvent) => {
    const st = useStudioStore.getState();
    const isFav = selectedSprite
      ? (st.project.assets.favorites ?? []).includes(
          makeAssetFavoriteKey('sprite', selectedSprite.id)
        )
      : false;
    openContextMenuFromEvent(
      e,
      [
        ...(selectedSprite ? [{ type: 'label' as const, text: selectedSprite.name }] : []),
        {
          type: 'item',
          id: 'sp-field-open',
          label: t('contextMenu.openSpritePicker'),
          icon: <Search className="w-3.5 h-3.5" />,
          onSelect: () => openWithAtlas(spriteAtlasId ?? 'all'),
        },
        ...(selectedSprite
          ? [
              {
                type: 'item' as const,
                id: 'sp-field-9slice',
                label: t('contextMenu.editNineSlice'),
                icon: <Scissors className="w-3.5 h-3.5" />,
                onSelect: () => {
                  if (onEditNineSlice) onEditNineSlice(selectedSprite.id);
                  else st.setNineSliceSpriteId(selectedSprite.id);
                },
              },
              {
                type: 'item' as const,
                id: 'sp-field-fav',
                label: isFav
                  ? t('assets.favorite.remove')
                  : t('assets.favorite.add'),
                icon: <Star className="w-3.5 h-3.5" />,
                onSelect: () => toggleFavoriteAsset('sprite', selectedSprite.id),
              },
              {
                type: 'item' as const,
                id: 'sp-field-copy',
                label: selectedSprite.unityAssetPath
                  ? t('contextMenu.copyAssetPath')
                  : t('contextMenu.copyName'),
                icon: <Copy className="w-3.5 h-3.5" />,
                onSelect: () => {
                  void copyTextToClipboard(
                    selectedSprite.unityAssetPath ?? selectedSprite.name
                  ).then((ok) => {
                    if (ok) st.showToast(t('contextMenu.toastCopied'));
                  });
                },
              },
              { type: 'separator' as const },
              {
                type: 'item' as const,
                id: 'sp-field-clear',
                label: t('contextMenu.clearSprite'),
                icon: <X className="w-3.5 h-3.5" />,
                danger: true,
                onSelect: () => commitPick(null, false),
              },
            ]
          : []),
      ],
      { testId: 'ctx-sprite-picker-field' }
    );
  };

  const openSpriteTileMenu = (e: React.MouseEvent, sp: SpriteAsset, isFav: boolean) => {
    const st = useStudioStore.getState();
    openContextMenuFromEvent(
      e,
      [
        { type: 'label', text: sp.name },
        {
          type: 'item',
          id: 'sp-tile-select',
          label: t('contextMenu.selectSprite'),
          icon: <ImageIcon className="w-3.5 h-3.5" />,
          onSelect: () => commitPick(sp.id, true),
        },
        {
          type: 'item',
          id: 'sp-tile-9slice',
          label: t('contextMenu.editNineSlice'),
          icon: <Scissors className="w-3.5 h-3.5" />,
          onSelect: () => {
            setOpen(false);
            if (onEditNineSlice) onEditNineSlice(sp.id);
            else st.setNineSliceSpriteId(sp.id);
          },
        },
        {
          type: 'item',
          id: 'sp-tile-fav',
          label: isFav
            ? t('assets.favorite.remove')
            : t('assets.favorite.add'),
          icon: <Star className="w-3.5 h-3.5" />,
          onSelect: () => toggleFavoriteAsset('sprite', sp.id),
        },
        {
          type: 'item',
          id: 'sp-tile-copy',
          label: sp.unityAssetPath
            ? t('contextMenu.copyAssetPath')
            : t('contextMenu.copyName'),
          icon: <Copy className="w-3.5 h-3.5" />,
          onSelect: () => {
            void copyTextToClipboard(sp.unityAssetPath ?? sp.name).then((ok) => {
              if (ok) st.showToast(t('contextMenu.toastCopied'));
            });
          },
        },
      ],
      { testId: `ctx-sprite-picker-tile-${sp.id}` }
    );
  };

  const renderSpriteTile = (sp: SpriteAsset, indexInFlat?: number) => {
    const isSelected = sp.id === spriteId;
    const isFocused = indexInFlat !== undefined && indexInFlat === focusedIdx;
    const is9Slice = hasNineSliceBorder(sp);
    const isFav = favoriteKeys.has(makeAssetFavoriteKey('sprite', sp.id));
    const displayName =
      (duplicateNameCounts.get(sp.name) ?? 0) > 1
        ? `${sp.name} (${sp.width}×${sp.height})`
        : sp.name;

    if (viewMode === 'list') {
      const owningAtlas = spriteToAtlases.get(sp.id)?.[0];
      return (
        <div
          key={sp.id}
          role="option"
          aria-selected={isSelected}
          onClick={() => commitPick(sp.id, false)}
          onDoubleClick={() => commitPick(sp.id, true)}
          onContextMenu={(e) => openSpriteTileMenu(e, sp, isFav)}
          onMouseEnter={() => setHoveredSpriteId(sp.id)}
          className={`group flex items-center gap-2.5 px-2 py-1.5 rounded-lg border cursor-pointer transition ${
            isSelected
              ? 'bg-blue-500/20 border-blue-400/80 ring-1 ring-blue-400/40'
              : isFocused
                ? 'bg-zinc-800/90 border-zinc-500'
                : 'bg-zinc-900/70 border-zinc-800/80 hover:border-zinc-600 hover:bg-zinc-800/60'
          }`}
        >
          <div
            className={`w-9 h-9 rounded border border-zinc-700/70 p-0.5 shrink-0 flex items-center justify-center overflow-hidden ${getAssetBackdropClass(backdropMode)}`}
          >
            <SpriteThumbnail
              url={sp.url}
              alt={sp.name}
              spriteRect={sp.spriteRect}
              iconClassName="w-4 h-4"
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-medium text-zinc-100 truncate">
                <HighlightedText text={sp.name} query={query} />
              </span>
              {is9Slice && (
                <span className="px-1 py-0.2 rounded bg-emerald-600/80 text-[8px] font-bold text-white shrink-0">
                  9-Slice
                </span>
              )}
              {(usageIndex.spriteProjectCount.get(sp.id) ?? 0) > 0 && (
                <span className="px-1 py-0.2 rounded bg-indigo-600/35 border border-indigo-400/40 text-[8px] font-mono text-indigo-200 shrink-0">
                  ×{usageIndex.spriteProjectCount.get(sp.id)}
                </span>
              )}
              {owningAtlas && (
                <span className="px-1 py-0.2 rounded bg-cyan-600/25 border border-cyan-500/35 text-[8px] text-cyan-200 truncate max-w-[110px]">
                  {owningAtlas.name}
                </span>
              )}
            </div>
            <div className="text-[9.5px] text-zinc-400 truncate font-mono">
              {sp.unityAssetPath ?? sp.path}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="text-[10px] font-mono text-zinc-400">
              {sp.width}×{sp.height}
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleFavoriteAsset('sprite', sp.id);
              }}
              title={
                isFav ? t('assets.favorite.remove') : t('assets.favorite.add')
              }
              className={`p-1 rounded hover:bg-zinc-700/80 cursor-pointer transition ${
                isFav
                  ? 'text-amber-400'
                  : 'opacity-0 group-hover:opacity-100 text-zinc-400 hover:text-amber-300'
              }`}
            >
              <Star className={`w-3 h-3 ${isFav ? 'fill-amber-400' : ''}`} />
            </button>
          </div>
        </div>
      );
    }

    const thumbHeightClass = viewMode === 'grid-large' ? 'h-24' : 'h-14';
    return (
      <div
        key={sp.id}
        role="option"
        aria-selected={isSelected}
        title={`${sp.name} (${sp.width}×${sp.height})\n${sp.unityAssetPath ?? sp.path}`}
        onClick={() => commitPick(sp.id, false)}
        onDoubleClick={() => commitPick(sp.id, true)}
        onContextMenu={(e) => openSpriteTileMenu(e, sp, isFav)}
        onMouseEnter={() => setHoveredSpriteId(sp.id)}
        className={`group relative flex flex-col rounded-lg border overflow-hidden cursor-pointer transition ${
          isSelected
            ? 'bg-blue-500/20 border-blue-400 ring-1 ring-blue-400/50'
            : isFocused
              ? 'bg-zinc-800 border-zinc-400'
              : 'bg-zinc-900/90 border-zinc-800 hover:border-zinc-500'
        }`}
      >
        <div
          className={`${thumbHeightClass} w-full ${getAssetBackdropClass(backdropMode)} flex items-center justify-center p-1.5 overflow-hidden`}
        >
          <SpriteThumbnail
            url={sp.url}
            alt={sp.name}
            spriteRect={sp.spriteRect}
            iconClassName="w-4 h-4"
          />
        </div>
        <div className="absolute top-1 left-1 flex items-center gap-0.5">
          {is9Slice && (
            <span className="px-1 py-0.2 rounded bg-emerald-600/90 text-[8px] font-bold text-white leading-tight">
              9S
            </span>
          )}
          {(usageIndex.spriteProjectCount.get(sp.id) ?? 0) > 0 && (
            <span className="px-1 py-0.2 rounded bg-indigo-600/90 text-[8px] font-mono font-bold text-white leading-tight">
              ×{usageIndex.spriteProjectCount.get(sp.id)}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            toggleFavoriteAsset('sprite', sp.id);
          }}
          title={isFav ? t('assets.favorite.remove') : t('assets.favorite.add')}
          className={`absolute top-1 right-1 p-0.5 rounded bg-zinc-950/80 hover:bg-zinc-800 cursor-pointer transition ${
            isFav
              ? 'opacity-100 text-amber-400'
              : 'opacity-0 group-hover:opacity-100 text-zinc-400 hover:text-amber-300'
          }`}
        >
          <Star className={`w-2.5 h-2.5 ${isFav ? 'fill-amber-400' : ''}`} />
        </button>
        <div className="px-1.5 py-1 bg-zinc-900/95 border-t border-zinc-800/80">
          <div className="text-[10px] text-zinc-200 truncate text-center leading-tight">
            <HighlightedText text={displayName} query={query} />
          </div>
          {viewMode === 'grid-large' && (
            <div className="text-[9px] text-zinc-500 text-center font-mono mt-0.5">
              {sp.width}×{sp.height}
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderFolderNodes = (
    nodes: AssetFolderNode<SpriteAsset>[],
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
              {folder.items.length > 0 && (
                <div
                  className={
                    viewMode === 'list'
                      ? 'space-y-1'
                      : viewMode === 'grid-large'
                        ? 'grid grid-cols-3 gap-1.5'
                        : 'grid grid-cols-5 gap-1.5'
                  }
                >
                  {folder.items.map((sp) => renderSpriteTile(sp))}
                </div>
              )}
            </div>
          )}
        </div>
      );
    });

  const noneLabel = placeholder ?? t('components.image.noneSolidColor');
  const isSelected9Slice = selectedSprite
    ? hasNineSliceBorder(selectedSprite)
    : false;

  return (
    <div ref={anchorRef} className={variant === 'icon' ? 'shrink-0' : 'space-y-1'}>
      {/* Label & inline action row (default variant) */}
      {variant === 'default' && label && (
        <div className="flex items-center justify-between gap-1">
          <span className="text-[11px] text-zinc-400">{label}</span>
          <div className="flex items-center gap-2">
            {showAtlasControls && containingAtlas && (
              <button
                type="button"
                onClick={() => openWithAtlas(containingAtlas.id)}
                title={t('components.image.filterByAtlasTooltip', {
                  name: containingAtlas.name,
                })}
                className="inline-flex items-center gap-1 text-[10px] text-cyan-400 hover:text-cyan-300 truncate max-w-[130px] cursor-pointer"
              >
                <Layers className="w-2.5 h-2.5 shrink-0" />
                <span className="truncate">{containingAtlas.name}</span>
              </button>
            )}
            {spriteId && onEditNineSlice && (
              <button
                type="button"
                onClick={() => onEditNineSlice(spriteId)}
                className="flex items-center gap-1 text-[10px] text-emerald-400 hover:text-emerald-300 cursor-pointer shrink-0"
              >
                <Scissors className="w-3 h-3" /> {t('components.image.editNineSlice')}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Trigger: Icon-only mode (TMP_Dropdown options) */}
      {variant === 'icon' && (
        <button
          type="button"
          data-testid={testId}
          title={
            selectedSprite
              ? `${selectedSprite.name} (${selectedSprite.width}×${selectedSprite.height})`
              : title ?? t('picker.sprite.pickIconTooltip')
          }
          onClick={() => openWithAtlas('all')}
          onContextMenu={openSpriteTriggerMenu}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={`w-6 h-6 rounded border flex items-center justify-center overflow-hidden cursor-pointer transition shrink-0 ${
            dragOver
              ? 'border-blue-400 ring-2 ring-blue-500/40 bg-blue-500/20'
              : selectedSprite
                ? 'checkerboard-bg border-zinc-600 hover:border-blue-400 p-0.5'
                : 'bg-zinc-900 border-zinc-700/80 text-zinc-500 hover:text-zinc-200 hover:border-zinc-500'
          }`}
        >
          {selectedSprite ? (
            <SpriteThumbnail
              url={selectedSprite.url}
              alt={selectedSprite.name}
              spriteRect={selectedSprite.spriteRect}
              iconClassName="w-3.5 h-3.5"
            />
          ) : (
            <ImagePlus className="w-3.5 h-3.5" />
          )}
        </button>
      )}

      {/* Trigger: Compact single-row mode (Button SpriteSwap) */}
      {variant === 'compact' && (
        <div className="flex items-center justify-between gap-2">
          {label && (
            <span className="text-[11px] text-zinc-400 truncate w-20 shrink-0">
              {label}
            </span>
          )}
          <div
            data-testid={testId}
            onClick={() => openWithAtlas(spriteAtlasId ?? 'all')}
            onContextMenu={openSpriteTriggerMenu}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                openWithAtlas(spriteAtlasId ?? 'all');
              }
            }}
            className={`flex-1 min-w-0 flex items-center gap-1.5 px-1.5 py-1 rounded border cursor-pointer transition ${
              dragOver
                ? 'bg-blue-500/20 border-blue-400 ring-2 ring-blue-500/40'
                : open
                  ? 'bg-zinc-800/90 border-blue-500/80'
                  : 'bg-zinc-900 border-zinc-700/80 hover:border-zinc-500'
            }`}
          >
            <div className="w-5 h-5 rounded checkerboard-bg border border-zinc-700/70 p-0.5 shrink-0 flex items-center justify-center overflow-hidden">
              {selectedSprite ? (
                <SpriteThumbnail
                  url={selectedSprite.url}
                  alt={selectedSprite.name}
                  spriteRect={selectedSprite.spriteRect}
                  iconClassName="w-3 h-3"
                />
              ) : (
                <ImageIcon className="w-3 h-3 text-zinc-600" />
              )}
            </div>
            <span
              className={`flex-1 min-w-0 text-[11px] truncate ${
                selectedSprite ? 'text-zinc-100' : 'text-zinc-500 italic'
              }`}
            >
              {selectedSprite ? selectedSprite.name : t('common.none')}
            </span>
            {selectedSprite && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  commitPick(null, false);
                }}
                title={t('common.clear')}
                className="p-0.5 rounded hover:bg-zinc-700 text-zinc-500 hover:text-red-400 cursor-pointer shrink-0"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Trigger: Rich default ObjectField (Image / RawImage) */}
      {variant === 'default' && (
        <div
          data-testid={testId}
          onClick={() => openWithAtlas(spriteAtlasId ?? 'all')}
          onContextMenu={openSpriteTriggerMenu}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              openWithAtlas(spriteAtlasId ?? 'all');
            }
          }}
          className={`group flex items-center gap-2 p-1.5 rounded-lg border cursor-pointer transition ${
            dragOver
              ? 'bg-blue-500/20 border-blue-400 ring-2 ring-blue-500/40'
              : open
                ? 'bg-zinc-800/90 border-blue-500'
                : 'bg-zinc-900/95 border-zinc-700/80 hover:border-zinc-500'
          }`}
        >
          <div className="w-10 h-10 rounded-md checkerboard-bg border border-zinc-700/80 p-0.5 shrink-0 flex items-center justify-center overflow-hidden">
            {selectedSprite ? (
              <SpriteThumbnail
                url={selectedSprite.url}
                alt={selectedSprite.name}
                spriteRect={selectedSprite.spriteRect}
                iconClassName="w-4 h-4"
              />
            ) : (
              <ImageIcon className="w-4 h-4 text-zinc-600" />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span
                className={`text-xs font-medium truncate ${
                  selectedSprite ? 'text-zinc-100' : 'text-zinc-400 italic'
                }`}
              >
                {selectedSprite ? selectedSprite.name : noneLabel}
              </span>
              {isSelected9Slice && (
                <span className="px-1 py-0.2 rounded bg-emerald-600/80 text-[8px] font-bold text-white shrink-0">
                  9S
                </span>
              )}
            </div>
            <div className="text-[10px] text-zinc-500 truncate">
              {selectedSprite ? (
                <span className="font-mono">
                  {selectedSprite.width}×{selectedSprite.height}px
                  {selectedSprite.source === 'unity-sync'
                    ? ` · ${t('common.unity')}`
                    : ` · ${t('common.local')}`}
                </span>
              ) : (
                <span>{t('picker.sprite.dropOrClickHint')}</span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            {selectedSprite && (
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
      )}

      {/* Hidden file input for inline Upload */}
      <input
        ref={uploadInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        multiple
        className="hidden"
        onChange={(e) => {
          void handleUploadFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Rich Floating Sprite Picker Popover (conditionally mounted so closed pickers allocate zero dead JSX) */}
      {open && (
      <FloatingPickerPopover
        open={open}
        anchorRef={anchorRef}
        onClose={() => setOpen(false)}
        width={540}
        maxHeight={640}
        preferredSide="left"
        testId="sprite-picker-popover"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-3 py-2.5 border-b border-zinc-800 bg-[#181a21] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <ImageIcon className="w-4 h-4 text-blue-400 shrink-0" />
            <span className="text-xs font-semibold text-zinc-100 truncate">
              {title ?? label ?? t('picker.sprite.title')}
            </span>
            <span className="text-[10px] font-mono text-zinc-400 bg-zinc-800/90 px-1.5 py-0.5 rounded shrink-0">
              {filteredSprites.length}/{allSprites.length}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <div
              className="flex items-center bg-zinc-900 border border-zinc-800 rounded p-0.5 gap-0.5"
              title={t('assets.backdrop.label')}
            >
              {(
                [
                  ['checker', t('assets.backdrop.checker')],
                  ['dark', t('assets.backdrop.dark')],
                  ['light', t('assets.backdrop.light')],
                ] as const
              ).map(([mode, tooltip]) => (
                <button
                  key={mode}
                  type="button"
                  title={tooltip}
                  onClick={() => {
                    setBackdropMode(mode);
                    try {
                      window.localStorage.setItem('uistudio_assets_backdrop', mode);
                    } catch {
                      // ignore storage errors
                    }
                  }}
                  className={`p-0.5 rounded cursor-pointer transition ${
                    backdropMode === mode
                      ? 'ring-1 ring-blue-400 bg-zinc-700'
                      : 'opacity-65 hover:opacity-100'
                  }`}
                >
                  <span
                    className={`w-3 h-3 rounded-[2px] border border-zinc-500/80 block ${getAssetBackdropClass(mode)}`}
                  />
                </button>
              ))}
            </div>
            <div className="flex items-center bg-zinc-900 border border-zinc-800 rounded p-0.5">
              {(
                [
                  ['grid-compact', Grid3x3, t('picker.view.gridCompact')],
                  ['grid-large', Grid2x2, t('picker.view.gridLarge')],
                  ['list', List, t('picker.view.list')],
                ] as const
              ).map(([mode, Icon, tooltip]) => (
                <button
                  key={mode}
                  type="button"
                  title={tooltip}
                  onClick={() => setViewMode(mode)}
                  className={`p-1 rounded cursor-pointer transition ${
                    viewMode === mode
                      ? 'bg-zinc-700 text-white'
                      : 'text-zinc-500 hover:text-zinc-200'
                  }`}
                >
                  <Icon className="w-3 h-3" />
                </button>
              ))}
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
        </div>

        {/* Search & Filter Controls */}
        <div className="p-2.5 border-b border-zinc-800/90 space-y-2 bg-[#1a1c24] shrink-0">
          {/* Search + Sort */}
          <div className="flex items-center gap-1.5">
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                data-testid="sprite-picker-search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder={t('picker.sprite.searchPlaceholder')}
                className="w-full bg-zinc-900 border border-zinc-700/80 rounded-lg pl-8 pr-7 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-blue-500"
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
              onChange={(e) => setSortMode(e.target.value as SpriteSortMode)}
              className="bg-zinc-900 border border-zinc-700/80 rounded-lg px-2 py-1.5 text-[11px] text-zinc-200 focus:outline-none focus:border-blue-500"
            >
              <option value="most-used">{t('picker.sort.mostUsed')}</option>
              <option value="favorites-first">{t('picker.sort.favorites')}</option>
              <option value="recent">{t('picker.sort.recent')}</option>
              <option value="name-asc">{t('picker.sort.nameAsc')}</option>
              <option value="name-desc">{t('picker.sort.nameDesc')}</option>
              <option value="size-desc">{t('picker.sort.sizeDesc')}</option>
              <option value="size-asc">{t('picker.sort.sizeAsc')}</option>
            </select>
          </div>

          {/* Atlas filter (when atlases exist) */}
          {showAtlasControls && atlases.length > 0 && (
            <div className="flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <select
                data-testid="image-sprite-atlas-select"
                value={atlasFilter}
                onChange={(e) => {
                  const next = e.target.value;
                  setAtlasFilter(next);
                  if (onChangeAtlas) {
                    onChangeAtlas(
                      next === 'all' || next === 'unpacked' ? null : next
                    );
                  }
                }}
                className="flex-1 min-w-0 bg-zinc-900 border border-zinc-700/80 rounded px-2 py-1 text-[11px] text-zinc-100 focus:outline-none focus:border-cyan-500"
              >
                <option value="all">{t('components.image.allSpritesOption')}</option>
                <option value="unpacked">{t('picker.sprite.unpackedOnly')}</option>
                {atlases.map((atlas) => {
                  const psd = isPsdAtlas(atlas);
                  return (
                    <option key={atlas.id} value={atlas.id}>
                      {psd ? '[PSD] ' : ''}
                      {atlas.name} (
                      {psd
                        ? t('assets.atlases.layersCount', {
                            count: atlas.spriteIds.length,
                          })
                        : t('assets.atlases.spritesCount', {
                            count: atlas.spriteIds.length,
                          })}
                      )
                    </option>
                  );
                })}
              </select>
            </div>
          )}

          {/* Filter Chips Row */}
          <div className="flex items-center flex-wrap gap-1">
            {(pickerFacetCounts.usedScreen > 0 ||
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
                {t('assets.filters.usage.usedScreen')} ({pickerFacetCounts.usedScreen})
              </button>
            )}

            {(pickerFacetCounts.usedProject > 0 ||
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
                {t('assets.filters.usage.usedProject')} ({pickerFacetCounts.usedProject})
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
              {t('picker.filter.favorites')} ({favoriteSpriteCount})
            </button>

            <button
              type="button"
              onClick={() => setOnlyNineSlice((v) => !v)}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] border cursor-pointer transition ${
                onlyNineSlice
                  ? 'bg-emerald-500/20 border-emerald-400/70 text-emerald-200'
                  : 'bg-zinc-900 border-zinc-700/80 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Scissors className="w-2.5 h-2.5" />
              9-Slice ({nineSliceCount})
            </button>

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
                onClick={() => setSourceFilter(src)}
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

            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={resetFilters}
                className="px-1.5 py-0.5 text-[10px] text-zinc-400 hover:text-zinc-100 underline cursor-pointer"
              >
                {t('picker.resetFilters')}
              </button>
            )}
          </div>

          {/* Visual Role & Proportion Discovery Row */}
          {(() => {
            const visibleRoles = ROLE_CHIP_META.filter(
              (m) => pickerFacetCounts.roles[m.id] > 0 || visualRole === m.id
            );
            return (
              <div className="flex items-center flex-wrap gap-1">
                {visibleRoles.map((meta) => {
                  const active = visualRole === meta.id;
                  return (
                    <button
                      key={`sp-role-${meta.id}`}
                      type="button"
                      onClick={() =>
                        setVisualRole((cur) =>
                          cur === meta.id ? 'all' : meta.id
                        )
                      }
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] border cursor-pointer transition ${
                        active
                          ? meta.activeClass
                          : 'bg-zinc-900/90 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {meta.icon}
                      <span>{t(meta.labelKey)}</span>
                      <span className="text-[9px] font-mono opacity-75">
                        {pickerFacetCounts.roles[meta.id]}
                      </span>
                    </button>
                  );
                })}
                {visibleRoles.length > 0 && (
                  <span
                    className="w-px h-3.5 bg-zinc-800 mx-0.5"
                    aria-hidden="true"
                  />
                )}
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
                      <RectangleHorizontal className="w-2.5 h-2.5" key="wd" />,
                    ],
                    [
                      'tall',
                      'assets.filters.shape.tall',
                      <RectangleVertical className="w-2.5 h-2.5" key="tl" />,
                    ],
                  ] as const
                ).map(([sh, key, icon]) => {
                  const active = shapeFilter === sh;
                  return (
                    <button
                      key={`sp-shape-${sh}`}
                      type="button"
                      onClick={() =>
                        setShapeFilter((cur) => (cur === sh ? 'all' : sh))
                      }
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] border cursor-pointer transition ${
                        active
                          ? 'bg-blue-500/20 border-blue-400/70 text-blue-100'
                          : 'bg-zinc-900/90 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {icon}
                      <span>{t(key as TranslationKey)}</span>
                    </button>
                  );
                })}
              </div>
            );
          })()}

          {groupByFolder && allFolderIds.length > 0 && (
            <div className="flex items-center justify-between text-[10px] text-zinc-400 px-0.5">
              <span>
                {t('assets.foldersCount', { count: allFolderIds.length })}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setExpandedFolders(
                      Object.fromEntries(allFolderIds.map((id) => [id, true]))
                    )
                  }
                  className="hover:text-zinc-200 underline cursor-pointer"
                >
                  {t('assets.expandAll')}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setExpandedFolders(
                      Object.fromEntries(allFolderIds.map((id) => [id, false]))
                    )
                  }
                  className="hover:text-zinc-200 underline cursor-pointer"
                >
                  {t('assets.collapseAll')}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Scrollable Content */}
        <div
          className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2.5"
          data-testid="sprite-picker-grid"
        >
          {/* Recent Sprites quick strip */}
          {!query.trim() &&
            activeFilterCount === 0 &&
            recentSprites.length > 0 && (
              <div className="space-y-1">
                <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
                  <Clock className="w-3 h-3 text-zinc-500" />
                  {t('picker.recent')}
                </div>
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  {recentSprites.map((sp) => {
                    const selected = sp.id === spriteId;
                    return (
                      <button
                        key={`recent-${sp.id}`}
                        type="button"
                        title={`${sp.name} (${sp.width}×${sp.height})`}
                        onClick={() => commitPick(sp.id, false)}
                        onDoubleClick={() => commitPick(sp.id, true)}
                        onMouseEnter={() => setHoveredSpriteId(sp.id)}
                        className={`w-11 h-11 rounded-lg ${getAssetBackdropClass(backdropMode)} border p-1 shrink-0 flex items-center justify-center cursor-pointer transition ${
                          selected
                            ? 'border-blue-400 ring-1 ring-blue-400/60'
                            : 'border-zinc-700/80 hover:border-zinc-400'
                        }`}
                      >
                        <SpriteThumbnail
                          url={sp.url}
                          alt={sp.name}
                          spriteRect={sp.spriteRect}
                          iconClassName="w-3.5 h-3.5"
                        />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

          {/* None (Solid Color) Quick Option */}
          <button
            type="button"
            onClick={() => commitPick(null, false)}
            onDoubleClick={() => commitPick(null, true)}
            className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg border text-left text-[11px] cursor-pointer transition ${
              spriteId === null
                ? 'bg-blue-500/15 border-blue-400/80 text-blue-100'
                : 'bg-zinc-900/60 border-dashed border-zinc-700 text-zinc-400 hover:text-zinc-200 hover:border-zinc-500'
            }`}
          >
            <span>{noneLabel}</span>
            {spriteId === null && (
              <span className="text-[9px] uppercase font-semibold text-blue-300">
                {t('picker.selected')}
              </span>
            )}
          </button>

          {/* Filtered Sprites Grid / Folder Tree / List */}
          {filteredSprites.length === 0 ? (
            <div className="py-10 px-4 text-center space-y-2">
              <ImageIcon className="w-7 h-7 text-zinc-600 mx-auto" />
              <div className="text-xs text-zinc-400">
                {allSprites.length === 0
                  ? t('picker.sprite.emptyProject')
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
            <>
              <div
                className={
                  viewMode === 'list'
                    ? 'space-y-1'
                    : viewMode === 'grid-large'
                      ? 'grid grid-cols-3 gap-2'
                      : 'grid grid-cols-5 gap-1.5'
                }
              >
                {visibleSprites.map((sp, idx) => renderSpriteTile(sp, idx))}
              </div>
              {filteredSprites.length > visibleLimit && (
                <button
                  type="button"
                  onClick={() => setVisibleLimit((n) => n + BATCH_SIZE)}
                  className="w-full py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-[11px] text-zinc-200 font-medium cursor-pointer"
                >
                  {t('common.showMore', {
                    count: filteredSprites.length - visibleLimit,
                  })}
                </button>
              )}
            </>
          )}
        </div>

        {/* Metadata & Quick Action Footer */}
        <div className="px-3 py-2 border-t border-zinc-800 bg-[#171920] flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0 flex-1">
            {inspectedSprite ? (
              <>
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-medium text-zinc-100 truncate">
                    {inspectedSprite.name}
                  </span>
                  <span className="text-[10px] font-mono text-zinc-400 shrink-0">
                    {inspectedSprite.width}×{inspectedSprite.height}
                  </span>
                  {inspectedAtlas && (
                    <span className="text-[9px] px-1 rounded bg-cyan-500/20 text-cyan-300 truncate max-w-[110px]">
                      {inspectedAtlas.name}
                    </span>
                  )}
                  {(usageIndex.spriteProjectCount.get(inspectedSprite.id) ?? 0) >
                    0 && (
                    <span className="text-[9px] px-1 rounded bg-indigo-500/25 text-indigo-200 font-mono shrink-0">
                      ×{usageIndex.spriteProjectCount.get(inspectedSprite.id)}
                    </span>
                  )}
                </div>
                <div className="text-[9.5px] font-mono text-zinc-500 truncate">
                  {inspectedSprite.unityAssetPath ?? inspectedSprite.path}
                </div>
              </>
            ) : (
              <span className="text-[10px] text-zinc-500">
                {t('picker.livePreviewHint')}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => uploadInputRef.current?.click()}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-[11px] text-zinc-200 cursor-pointer"
            >
              <Upload className="w-3 h-3 text-blue-400" />
              {t('picker.upload')}
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-500 text-[11px] font-medium text-white cursor-pointer"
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
