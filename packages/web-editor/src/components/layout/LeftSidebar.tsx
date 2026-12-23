import React, { useDeferredValue, useMemo, useRef, useState } from 'react';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import {
  Activity,
  AlertTriangle,
  Box,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ClipboardPaste,
  Copy,
  Crosshair,
  Download,
  Eye,
  EyeOff,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderTree,
  GitBranch,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  Link2,
  Lock,
  MessageSquare,
  MessageSquarePlus,
  Package,
  Palette,
  PanelLeftClose,
  Pencil,
  Play,
  Plus,
  Power,
  RotateCcw,
  Scissors,
  Search,
  Smartphone,
  Sparkles,
  SquareStack,
  Star,
  Trash2,
  Type,
  Unlink,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import {
  AssetFavoriteKind,
  FontAsset,
  makeAssetFavoriteKey,
  PrefabAsset,
  SpriteAsset,
  SpriteAtlasAsset,
} from '@unity-ui-studio/schema';
import {
  getEditorVisibilityViewKey,
  getScreenVariantView,
  useStudioStore,
} from '../../store/useStudioStore';
import { detectNodeSpecialFx } from '../../utils/specialFx';
import { openConfirmDialog, openPromptDialog } from '../../store/useDialogStore';
import { confirmAndDeleteScreens } from '../../utils/screenDeletion';
import { requestDeleteNodesSafe } from '../../utils/deleteNodesGuard';
import { bridgeApi, UnityPrefabSummary } from '../../services/bridgeApi';
import { PrefabThumbnail } from '../canvas/PrefabThumbnail';
import { SpriteThumbnail } from '../common/SpriteThumbnail';
import { getCachedExpandedTree } from '../../utils/layoutCache';
import {
  AssetFolderNode,
  buildAssetFolderTree,
  collectAllFolderIds,
  extractFolderSegments,
} from '../../utils/assetFolders';
import { useI18n } from '../../i18n';
import { CommentsPanel } from './CommentsPanel';
import { openContextMenuFromEvent } from '../../store/useContextMenuStore';
import {
  buildNodeContextMenuEntries,
  buildWidgetAddItems,
} from '../../utils/nodeContextMenuBuilder';
import { copyTextToClipboard } from '../../utils/clipboard';
import { isNodeEffectivelyLocked } from '../../utils/canvasSelection';
import {
  countOpenComments,
  countOpenCommentsForNode,
  countProjectOpenComments,
} from '../../utils/comments';
import {
  HierarchyFilterBar,
  HighlightedText,
  MatchReasonBadge,
  NodeTypeIcon,
} from './HierarchyFilterBar';
import {
  computeHierarchyFilterCounts,
  createDefaultHierarchyFilter,
  filterHierarchyNodes,
  getNodePrimaryIconKind,
  HierarchyDisplayMode,
  HierarchyFilterState,
  HierarchySearchContext,
} from '../../utils/hierarchySearch';
import { computeHierarchyRangeSelection } from '../../utils/hierarchySelection';
import {
  buildCollapseAllState,
  buildExpandAllState,
  buildSubtreeCollapseState,
  computeHierarchyCollapseSummary,
  isHierarchyNodeCollapsed,
} from '../../utils/hierarchyCollapse';
import { getRecentPickedIds } from '../../utils/assetPicker';
import {
  AssetBackdropMode,
  AssetBrowserFilterState,
  AssetBrowserSubTab,
  AssetViewMode,
  buildAssetUsageIndex,
  buildSpriteToAtlasesMap,
  countActiveAssetFilters,
  createDefaultAssetFilter,
  createEmptyAssetUsageIndex,
  filterAssetsUnified,
  TemplateCatalogItem,
} from '../../utils/assetSearch';
import {
  AssetFilterBar,
  getAssetBackdropClass,
} from './AssetFilterBar';
import {
  AssetQuickInspectFooter,
  HoveredAssetPreview,
} from './AssetQuickInspectFooter';
import { ensureFontLoaded, useFontLoadVersion } from '../../utils/fontLoader';

const MAX_UNITY_PREVIEW_CACHE = 100;
const unityPreviewCache = new Map<string, PrefabAsset | null>();
const unityPreviewInFlight = new Map<string, Promise<PrefabAsset | null>>();

function setUnityPreviewLru(id: string, value: PrefabAsset | null): void {
  if (unityPreviewCache.size >= MAX_UNITY_PREVIEW_CACHE && !unityPreviewCache.has(id)) {
    const oldest = unityPreviewCache.keys().next().value;
    if (oldest !== undefined) unityPreviewCache.delete(oldest);
  }
  unityPreviewCache.set(id, value);
}

const LazyUnityPrefabThumbnail: React.FC<{
  summary: UnityPrefabSummary;
  width: number;
  height: number;
}> = React.memo(({ summary, width, height }) => {
  const { t } = useI18n();
  const containerRef = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<PrefabAsset | null | undefined>(() =>
    unityPreviewCache.has(summary.id)
      ? unityPreviewCache.get(summary.id)
      : undefined
  );

  React.useEffect(() => {
    if (unityPreviewCache.has(summary.id)) {
      setPreview(unityPreviewCache.get(summary.id));
      return;
    }
    // Skip rendering live DOM thumbnails for giant 600+ node screens to keep scrolling 60fps
    if (summary.nodeCount > 600) {
      setPreview(null);
      return;
    }
    const el = containerRef.current;
    if (!el) return;
    let cancelled = false;

    const load = () => {
      let req = unityPreviewInFlight.get(summary.id);
      if (!req) {
        req = bridgeApi
          .getUnityCatalogPrefab(summary.id, 'preview')
          .then((res) => {
            setUnityPreviewLru(summary.id, res);
            unityPreviewInFlight.delete(summary.id);
            return res;
          });
        unityPreviewInFlight.set(summary.id, req);
      }
      void req.then((res) => {
        if (!cancelled) setPreview(res);
      });
    };

    if (typeof IntersectionObserver === 'undefined') {
      load();
      return () => {
        cancelled = true;
      };
    }

    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          obs.disconnect();
          load();
        }
      },
      { rootMargin: '120px' }
    );
    obs.observe(el);
    return () => {
      cancelled = true;
      obs.disconnect();
    };
  }, [summary.id, summary.nodeCount]);

  if (preview) {
    return <PrefabThumbnail prefab={preview} width={width} height={height} />;
  }

  return (
    <div
      ref={containerRef}
      style={{ width: '100%', height }}
      className="checkerboard-bg flex flex-col items-center justify-center gap-1 text-zinc-500 px-2"
    >
      <Package className="w-5 h-5 text-blue-400/70" />
      <span className="text-[9px] text-zinc-400">
        {preview === undefined
          ? t('common.loading')
          : t('assets.templates.nodesCount', { count: summary.nodeCount })}
      </span>
    </div>
  );
});

export const LeftSidebar: React.FC = () => {
  const { locale, t } = useI18n();
  useFontLoadVersion();
  const project = useStudioStore((s) => s.project);
  const unityCatalogPrefabs = useStudioStore((s) => s.unityCatalogPrefabs);
  const leftTab = useStudioStore((s) => s.leftTab);
  const leftPanelWidth = useStudioStore((s) => s.leftPanelWidth);
  const activeScreenId = useStudioStore((s) => s.activeScreenId);
  const selectedScreenIds = useStudioStore((s) => s.selectedScreenIds);
  const activeAlternativeId = useStudioStore((s) => s.activeAlternativeId);
  const editingPrefabId = useStudioStore((s) => s.editingPrefabId);
  const selectedNodeIds = useStudioStore((s) => s.selectedNodeIds);

  const setLeftTab = useStudioStore((s) => s.setLeftTab);
  const selectScreen = useStudioStore((s) => s.selectScreen);
  const toggleScreenSelection = useStudioStore((s) => s.toggleScreenSelection);
  const selectScreenRange = useStudioStore((s) => s.selectScreenRange);
  const clearMultiScreenSelection = useStudioStore(
    (s) => s.clearMultiScreenSelection
  );
  const setScreenSelectionFocused = useStudioStore(
    (s) => s.setScreenSelectionFocused
  );
  const addFeature = useStudioStore((s) => s.addFeature);
  const deleteFeature = useStudioStore((s) => s.deleteFeature);
  const addScreenOrPopup = useStudioStore((s) => s.addScreenOrPopup);
  const deleteScreen = useStudioStore((s) => s.deleteScreen);
  const addScreenAlternative = useStudioStore((s) => s.addScreenAlternative);
  const promoteAlternativeToDefault = useStudioStore(
    (s) => s.promoteAlternativeToDefault
  );
  const deleteScreenAlternative = useStudioStore(
    (s) => s.deleteScreenAlternative
  );
  const selectNodes = useStudioStore((s) => s.selectNodes);
  const revealNodeInHierarchy = useStudioStore((s) => s.revealNodeInHierarchy);
  const updateNodeMeta = useStudioStore((s) => s.updateNodeMeta);
  const editorHiddenNodesByView = useStudioStore(
    (s) => s.editorHiddenNodesByView
  );
  const toggleEditorNodeHidden = useStudioStore(
    (s) => s.toggleEditorNodeHidden
  );
  const unhideAllEditorNodes = useStudioStore((s) => s.unhideAllEditorNodes);
  const reparentNode = useStudioStore((s) => s.reparentNode);
  const duplicateSelectedNode = useStudioStore((s) => s.duplicateSelectedNode);
  const deleteNodes = useStudioStore((s) => s.deleteNodes);
  const groupNodeAsPrefab = useStudioStore((s) => s.groupNodeAsPrefab);
  const openPrefabForEditing = useStudioStore((s) => s.openPrefabForEditing);
  const instantiatePrefab = useStudioStore((s) => s.instantiatePrefab);
  const importPrefabAsScreen = useStudioStore((s) => s.importPrefabAsScreen);
  const openImportUnityPrefabModal = useStudioStore(
    (s) => s.openImportUnityPrefabModal
  );
  const deletePrefab = useStudioStore((s) => s.deletePrefab);
  const uploadLocalSprite = useStudioStore((s) => s.uploadLocalSprite);
  const uploadLocalFont = useStudioStore((s) => s.uploadLocalFont);
  const dropSpriteAsNode = useStudioStore((s) => s.dropSpriteAsNode);
  const applySpriteToSelectedOrCreate = useStudioStore(
    (s) => s.applySpriteToSelectedOrCreate
  );
  const createLocalSpriteAtlas = useStudioStore(
    (s) => s.createLocalSpriteAtlas
  );
  const deleteSpriteAtlas = useStudioStore((s) => s.deleteSpriteAtlas);
  const toggleFavoriteAsset = useStudioStore((s) => s.toggleFavoriteAsset);
  const setNineSliceSpriteId = useStudioStore((s) => s.setNineSliceSpriteId);
  const openExportModalForFeatures = useStudioStore(
    (s) => s.openExportModalForFeatures
  );
  const addWidgetNode = useStudioStore((s) => s.addWidgetNode);
  const addScreenComment = useStudioStore((s) => s.addScreenComment);
  const setActiveCommentId = useStudioStore((s) => s.setActiveCommentId);
  const setShowComments = useStudioStore((s) => s.setShowComments);

  const [collapsedNodes, setCollapsedNodes] = useState<Record<string, boolean>>({});
  const [hierarchyFilter, setHierarchyFilter] = useState<HierarchyFilterState>(
    createDefaultHierarchyFilter
  );
  const [hierarchyFiltersOpen, setHierarchyFiltersOpen] = useState(false);
  const [hierarchyDisplayMode, setHierarchyDisplayMode] =
    useState<HierarchyDisplayMode>('tree');
  const hierarchySearchInputRef = useRef<HTMLInputElement>(null);
  const hierarchySearchFocusTrigger = useStudioStore(
    (s) => s.hierarchySearchFocusTrigger
  );

  React.useEffect(() => {
    if (hierarchySearchFocusTrigger > 0 && leftTab === 'hierarchy') {
      const id = window.setTimeout(() => {
        hierarchySearchInputRef.current?.focus();
        hierarchySearchInputRef.current?.select();
      }, 30);
      return () => window.clearTimeout(id);
    }
  }, [hierarchySearchFocusTrigger, leftTab]);
  const [collapsedFeatures, setCollapsedFeatures] = useState<Record<string, boolean>>({});
  const featuresListRef = useRef<HTMLDivElement>(null);

  const visibleOrderedScreenIds = useMemo(() => {
    const ids: string[] = [];
    for (const featId of project.featureOrder) {
      const feat = project.features[featId];
      if (!feat || collapsedFeatures[feat.id]) continue;
      for (const sid of feat.screenIds) {
        if (project.screens[sid]) ids.push(sid);
      }
    }
    return ids;
  }, [project.featureOrder, project.features, project.screens, collapsedFeatures]);

  const selectedScreenIdSet = useMemo(
    () => new Set(selectedScreenIds),
    [selectedScreenIds]
  );
  const isMultiSelectingScreens = selectedScreenIds.length > 1;
  const [collapsedScreenAlts, setCollapsedScreenAlts] = useState<
    Record<string, boolean>
  >(() => {
    try {
      const raw = window.localStorage.getItem('uistudio_collapsed_screen_alts');
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  });

  const updateCollapsedScreenAlts = (
    updater: (prev: Record<string, boolean>) => Record<string, boolean>
  ) => {
    setCollapsedScreenAlts((prev) => {
      const next = updater(prev);
      try {
        window.localStorage.setItem(
          'uistudio_collapsed_screen_alts',
          JSON.stringify(next)
        );
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const isScreenAltsCollapsed = (screenId: string) =>
    collapsedScreenAlts[screenId] ?? true;

  const toggleScreenAltsCollapsed = (screenId: string) => {
    updateCollapsedScreenAlts((prev) => ({
      ...prev,
      [screenId]: !(prev[screenId] ?? true),
    }));
  };

  const screensWithAlternatives = useMemo(
    () =>
      Object.values(project.screens)
        .filter((sc) => Object.keys(sc.alternatives ?? {}).length > 0)
        .map((sc) => sc.id),
    [project.screens]
  );

  const allScreenAltsCollapsed =
    screensWithAlternatives.length > 0 &&
    screensWithAlternatives.every((sid) => collapsedScreenAlts[sid] ?? true);

  const toggleAllScreenAltsCollapsed = () => {
    const nextCollapsed = !allScreenAltsCollapsed;
    updateCollapsedScreenAlts((prev) => {
      const next = { ...prev };
      for (const sid of screensWithAlternatives) {
        next[sid] = nextCollapsed;
      }
      return next;
    });
  };
  const [assetSubTab, setAssetSubTab] = useState<AssetBrowserSubTab>('prefabs');
  const [expandedAtlasIds, setExpandedAtlasIds] = useState<
    Record<string, boolean>
  >({});
  const [assetFilter, setAssetFilter] = useState<AssetBrowserFilterState>(
    createDefaultAssetFilter
  );
  const deferredAssetFilter = useDeferredValue(assetFilter);
  const [assetFiltersOpen, setAssetFiltersOpen] = useState(false);
  const [assetFontSample, setAssetFontSample] = useState('');
  const [hoveredAssetPreview, setHoveredAssetPreview] =
    useState<HoveredAssetPreview | null>(null);
  const [assetViewMode, setAssetViewMode] = useState<AssetViewMode>(() => {
    try {
      const saved = window.localStorage.getItem('uistudio_assets_view_mode');
      if (
        saved === 'grid-compact' ||
        saved === 'grid-large' ||
        saved === 'list'
      ) {
        return saved;
      }
    } catch {
      // ignore storage errors
    }
    return 'grid-compact';
  });
  const [assetBackdrop, setAssetBackdrop] = useState<AssetBackdropMode>(() => {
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
  const [groupAssetsByFolder, setGroupAssetsByFolder] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('uistudio_assets_folders') === '1';
    } catch {
      return false;
    }
  });
  const [expandedAssetFolders, setExpandedAssetFolders] = useState<
    Record<string, boolean>
  >({});
  const [visibleTemplateLimit, setVisibleTemplateLimit] = useState(48);
  const [visibleSpriteLimit, setVisibleSpriteLimit] = useState(60);
  const [draggedNodeId, setDraggedNodeId] = useState<string | null>(null);

  const updateAssetViewMode = (next: AssetViewMode) => {
    setAssetViewMode(next);
    try {
      window.localStorage.setItem('uistudio_assets_view_mode', next);
    } catch {
      // ignore storage errors
    }
  };

  const updateAssetBackdrop = (next: AssetBackdropMode) => {
    setAssetBackdrop(next);
    try {
      window.localStorage.setItem('uistudio_assets_backdrop', next);
    } catch {
      // ignore storage errors
    }
  };

  const toggleGroupAssetsByFolder = () => {
    setGroupAssetsByFolder((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('uistudio_assets_folders', next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  React.useEffect(() => {
    setVisibleTemplateLimit(48);
    setVisibleSpriteLimit(60);
  }, [assetFilter, assetSubTab]);

  const spriteInputRef = useRef<HTMLInputElement>(null);
  const fontInputRef = useRef<HTMLInputElement>(null);

  const activeScreen = activeScreenId ? project.screens[activeScreenId] : null;
  const activeScreenView = getScreenVariantView(
    activeScreen,
    activeAlternativeId
  );
  const editingPrefab = editingPrefabId
    ? project.prefabs[editingPrefabId]
    : null;

  const editableRootId = editingPrefab
    ? editingPrefab.rootNodeId
    : activeScreenView?.rootNodeId ?? null;
  const editableSourceNodes = editingPrefab
    ? editingPrefab.nodes
    : activeScreenView?.nodes ?? null;

  // Only expand hierarchy tree when the Hierarchy tab is active (uses shared cache!)
  const expanded = useMemo(() => {
    if (leftTab !== 'hierarchy' || !editableRootId || !editableSourceNodes) {
      return null;
    }
    return getCachedExpandedTree(
      editableRootId,
      editableSourceNodes,
      project.prefabs
    );
  }, [leftTab, editableRootId, editableSourceNodes, project.prefabs]);

  const hierarchyNodeCount = useMemo(
    () => (expanded ? Object.keys(expanded.nodes).length : 0),
    [expanded]
  );
  const isLargeHierarchy = hierarchyNodeCount > 120;

  const hierarchyCollapseSummary = useMemo(
    () =>
      expanded && editableRootId
        ? computeHierarchyCollapseSummary(
            editableRootId,
            expanded.nodes,
            collapsedNodes,
            isLargeHierarchy
          )
        : {
            collapsibleCount: 0,
            nonRootCollapsibleCount: 0,
            hasCollapsibleNodes: false,
            allExpanded: true,
            allCollapsed: true,
          },
    [expanded, editableRootId, collapsedNodes, isLargeHierarchy]
  );

  const handleExpandAllHierarchy = () => {
    if (!expanded) return;
    setCollapsedNodes(buildExpandAllState(expanded.nodes));
  };

  const handleCollapseAllHierarchy = () => {
    if (!expanded || !editableRootId) return;
    setCollapsedNodes(buildCollapseAllState(editableRootId, expanded.nodes));
  };

  // Reset per-node collapse overrides & search/filters when switching screens/templates
  React.useEffect(() => {
    setCollapsedNodes({});
    setHierarchyFilter(createDefaultHierarchyFilter());
  }, [editableRootId]);

  const hierarchyRevealRequest = useStudioStore(
    (s) => s.hierarchyRevealRequest
  );

  const hierarchyScrollRef = useRef<HTMLDivElement | null>(null);
  const deferredHierarchyFilter = useDeferredValue(hierarchyFilter);

  const selectedNodeIdSet = useMemo(
    () => new Set(selectedNodeIds),
    [selectedNodeIds]
  );

  // Precompute open comment counts & bodies per nodeId in O(C) once
  const { openCommentsByNodeId, commentBodiesByNodeId } = useMemo(() => {
    const countMap = new Map<string, number>();
    const bodyMap = new Map<string, string[]>();
    if (editingPrefabId || !activeScreen?.comments?.length) {
      return { openCommentsByNodeId: countMap, commentBodiesByNodeId: bodyMap };
    }
    const normAlt = activeAlternativeId || null;
    for (const c of activeScreen.comments) {
      if (c.resolved || !c.nodeId) continue;
      if ((c.alternativeId || null) !== normAlt) continue;
      countMap.set(c.nodeId, (countMap.get(c.nodeId) ?? 0) + 1);
      const list = bodyMap.get(c.nodeId);
      if (list) list.push(c.body);
      else bodyMap.set(c.nodeId, [c.body]);
    }
    return { openCommentsByNodeId: countMap, commentBodiesByNodeId: bodyMap };
  }, [editingPrefabId, activeScreen?.comments, activeAlternativeId]);

  const editorHiddenMap = useMemo(() => {
    const viewKey = getEditorVisibilityViewKey({
      project: { id: project.id },
      editingPrefabId,
      activeScreenId,
      activeAlternativeId,
    });
    return editorHiddenNodesByView[viewKey] ?? {};
  }, [
    project.id,
    editingPrefabId,
    activeScreenId,
    activeAlternativeId,
    editorHiddenNodesByView,
  ]);
  const editorHiddenCount = useMemo(
    () => Object.keys(editorHiddenMap).length,
    [editorHiddenMap]
  );

  const isLinkedAlternative = Boolean(
    !editingPrefabId &&
      (activeScreenView?.alternative?.kind === 'state' ||
        activeScreenView?.alternative?.kind === 'visual')
  );

  const hierarchySearchContext = useMemo<HierarchySearchContext | null>(() => {
    if (leftTab !== 'hierarchy' || !expanded) return null;
    return {
      sprites: project.assets.sprites,
      fonts: project.assets.fonts,
      prefabs: project.prefabs,
      tmpStyles: project.assets.tmpStyles,
      instanceOwnership: expanded.instanceOwnership,
      editorHiddenMap,
      openCommentsByNodeId,
      commentBodiesByNodeId,
      altOverriddenNodeIds: !editingPrefabId
        ? activeScreenView?.overriddenNodeIds
        : undefined,
      altExtraNodeIds: !editingPrefabId
        ? activeScreenView?.extraNodeIds
        : undefined,
    };
  }, [
    leftTab,
    expanded,
    project.assets.sprites,
    project.assets.fonts,
    project.prefabs,
    project.assets.tmpStyles,
    editorHiddenMap,
    openCommentsByNodeId,
    commentBodiesByNodeId,
    editingPrefabId,
    activeScreenView?.overriddenNodeIds,
    activeScreenView?.extraNodeIds,
  ]);

  const hierarchyFilterCounts = useMemo(() => {
    if (!expanded || !editableRootId || !hierarchySearchContext) {
      return {
        total: hierarchyNodeCount,
        types: {
          text: 0,
          image: 0,
          interactive: 0,
          layout: 0,
          mask: 0,
          prefab: 0,
          empty: 0,
        },
        states: {
          inactive: 0,
          editorHidden: 0,
          locked: 0,
          specialFx: 0,
          comments: 0,
          altModified: 0,
          missingSprite: 0,
          raycastTarget: 0,
        },
      };
    }
    return computeHierarchyFilterCounts(
      editableRootId,
      expanded.nodes,
      hierarchySearchContext
    );
  }, [expanded, editableRootId, hierarchySearchContext, hierarchyNodeCount]);

  const hierarchyFilterResult = useMemo(() => {
    if (!expanded || !editableRootId || !hierarchySearchContext) {
      return filterHierarchyNodes(
        null,
        {},
        deferredHierarchyFilter,
        {
          sprites: {},
          fonts: {},
          prefabs: {},
          instanceOwnership: {},
          editorHiddenMap: {},
          openCommentsByNodeId: new Map(),
        }
      );
    }
    return filterHierarchyNodes(
      editableRootId,
      expanded.nodes,
      deferredHierarchyFilter,
      hierarchySearchContext
    );
  }, [expanded, editableRootId, deferredHierarchyFilter, hierarchySearchContext]);

  // Flatten visible Hierarchy tree (normal, filtered tree, or flat list) into a linear list for O(1) virtualized rendering
  const flatHierarchyRows = useMemo(() => {
    if (leftTab !== 'hierarchy' || !expanded || !editableRootId) {
      return [] as Array<{
        nodeId: string;
        depth: number;
        parentEditorHidden: boolean;
        isContextAncestor?: boolean;
        isFlatMatch?: boolean;
      }>;
    }

    if (hierarchyFilterResult.isActive && hierarchyDisplayMode === 'flat') {
      return hierarchyFilterResult.orderedFlatMatches.map((nodeId) => ({
        nodeId,
        depth: 0,
        parentEditorHidden: false,
        isContextAncestor: false,
        isFlatMatch: true,
      }));
    }

    const rows: Array<{
      nodeId: string;
      depth: number;
      parentEditorHidden: boolean;
      isContextAncestor?: boolean;
      isFlatMatch?: boolean;
    }> = [];
    const filteringTree = hierarchyFilterResult.isActive;

    const walk = (nodeId: string, depth: number, parentEditorHidden: boolean) => {
      const node = expanded.nodes[nodeId];
      if (!node) return;
      if (filteringTree && !hierarchyFilterResult.includedTreeIds.has(nodeId)) {
        return;
      }
      rows.push({
        nodeId,
        depth,
        parentEditorHidden,
        isContextAncestor:
          filteringTree && !hierarchyFilterResult.matchedIds.has(nodeId),
        isFlatMatch: false,
      });
      if (node.childrenIds.length === 0) return;
      if (!filteringTree) {
        const isCollapsed = isHierarchyNodeCollapsed(
          nodeId,
          depth,
          collapsedNodes,
          isLargeHierarchy
        );
        if (isCollapsed) return;
      }
      const nextHidden = parentEditorHidden || Boolean(editorHiddenMap[nodeId]);
      for (let i = 0; i < node.childrenIds.length; i++) {
        walk(node.childrenIds[i], depth + 1, nextHidden);
      }
    };
    walk(editableRootId, 0, false);
    return rows;
  }, [
    leftTab,
    expanded,
    editableRootId,
    hierarchyFilterResult,
    hierarchyDisplayMode,
    collapsedNodes,
    isLargeHierarchy,
    editorHiddenMap,
  ]);

  const flatHierarchyRowsRef = useRef(flatHierarchyRows);
  flatHierarchyRowsRef.current = flatHierarchyRows;

  const draggedRowIndex = useMemo(
    () =>
      draggedNodeId
        ? flatHierarchyRows.findIndex((r) => r.nodeId === draggedNodeId)
        : -1,
    [draggedNodeId, flatHierarchyRows]
  );

  const hierarchyVirtualizer = useVirtualizer({
    count: flatHierarchyRows.length,
    getScrollElement: () => hierarchyScrollRef.current,
    estimateSize: () => 25,
    overscan: 14,
    rangeExtractor: (range) => {
      const indices = defaultRangeExtractor(range);
      // Keep the dragged source row mounted while scrolling during HTML5 DnD
      if (draggedRowIndex >= 0 && !indices.includes(draggedRowIndex)) {
        indices.push(draggedRowIndex);
        indices.sort((a, b) => a - b);
      }
      return indices;
    },
  });

  const lastHandledRevealNonceRef = useRef<number>(0);
  const pendingRevealScrollNodeIdRef = useRef<string | null>(null);

  // React to "Reveal in Hierarchy" requests ONCE per nonce: clear search, expand ancestor chain, then scroll
  React.useEffect(() => {
    if (!hierarchyRevealRequest || leftTab !== 'hierarchy' || !expanded) return;
    if (hierarchyRevealRequest.nonce === lastHandledRevealNonceRef.current) return;
    const targetId = hierarchyRevealRequest.nodeId;
    if (!expanded.nodes[targetId]) return;
    lastHandledRevealNonceRef.current = hierarchyRevealRequest.nonce;
    pendingRevealScrollNodeIdRef.current = targetId;
    setHierarchyFilter(createDefaultHierarchyFilter());
    const ancestors: string[] = [];
    let cur = expanded.nodes[targetId]?.parentId;
    let guard = 0;
    while (cur && expanded.nodes[cur] && guard++ < 64) {
      ancestors.push(cur);
      cur = expanded.nodes[cur].parentId;
    }
    if (ancestors.length > 0) {
      setCollapsedNodes((prev) => {
        const next = { ...prev };
        for (const a of ancestors) next[a] = false;
        return next;
      });
    }
  }, [hierarchyRevealRequest, leftTab, expanded]);

  // Re-measure dynamic row heights when toggling search badges or tree/flat mode
  React.useLayoutEffect(() => {
    if (leftTab === 'hierarchy') {
      hierarchyVirtualizer.measure();
    }
  }, [leftTab, hierarchyFilterResult, hierarchyDisplayMode, hierarchyVirtualizer]);

  // Execute virtualized scroll once collapsedNodes/search commit and flatHierarchyRows contains the target
  React.useLayoutEffect(() => {
    const targetId = pendingRevealScrollNodeIdRef.current;
    if (!targetId || leftTab !== 'hierarchy') return;
    const idx = flatHierarchyRows.findIndex((r) => r.nodeId === targetId);
    if (idx >= 0) {
      pendingRevealScrollNodeIdRef.current = null;
      hierarchyVirtualizer.scrollToIndex(idx, { align: 'center' });
    }
  }, [flatHierarchyRows, leftTab, hierarchyVirtualizer]);

  // Auto-expand ancestor chain of selected node in large hierarchies so Canvas clicks reveal it
  React.useEffect(() => {
    if (leftTab !== 'hierarchy' || !expanded || !isLargeHierarchy) return;
    const sel = selectedNodeIds[0];
    if (!sel || !expanded.nodes[sel]) return;
    const ancestors: string[] = [];
    let cur = expanded.nodes[sel]?.parentId;
    let guard = 0;
    while (cur && expanded.nodes[cur] && guard++ < 64) {
      ancestors.push(cur);
      cur = expanded.nodes[cur].parentId;
    }
    if (ancestors.length === 0) return;
    setCollapsedNodes((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const a of ancestors) {
        if (next[a] !== false) {
          next[a] = false;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [leftTab, expanded, isLargeHierarchy, selectedNodeIds]);

  const handleCreateFeature = async () => {
    const name = await openPromptDialog({
      title: t('dialog.newFeatureTitle'),
      message: t('sidebar.featureNamePrompt'),
      confirmLabel: t('common.create'),
    });
    if (name) addFeature(name);
  };

  const handleCreateScreen = async (featureId: string, kind: 'screen' | 'popup') => {
    const label = kind === 'screen' ? t('common.screen') : t('common.popup');
    const defaultName =
      kind === 'screen'
        ? t('sidebar.newScreenDefault')
        : t('sidebar.newPopupDefault');
    const name = await openPromptDialog({
      title:
        kind === 'screen'
          ? t('dialog.newScreenTitle')
          : t('dialog.newPopupTitle'),
      message: t('sidebar.newScreenPrompt', { kind: label }),
      defaultValue: defaultName,
      confirmLabel: t('common.create'),
    });
    if (name) addScreenOrPopup(featureId, name, kind);
  };

  const handleQuickAddAlternative = async (screenId: string) => {
    const name = await openPromptDialog({
      title: t('dialog.addAlternativeTitle'),
      message: t('sidebar.addAlternativePrompt'),
      defaultValue: t('sidebar.addAlternativeDefault'),
      confirmLabel: t('common.add'),
    });
    if (!name) return;
    const isState =
      /state|estado|empty|vazio|vac[ií]o|load|carreg|carg|error|erro|disabled|locked|active|hover/i.test(
        name
      );
    addScreenAlternative(screenId, name, isState ? 'state' : 'visual', 'current');
    updateCollapsedScreenAlts((prev) => ({ ...prev, [screenId]: false }));
  };

  const totalProjectOpenComments = useMemo(
    () => countProjectOpenComments(project),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project.screens]
  );

  const handleQuickAddNodeNote = async (nodeId: string, nodeName: string) => {
    if (!activeScreen || editingPrefabId) return;
    const body = await openPromptDialog({
      title: t('comments.quickElementNoteTitle', { name: nodeName }),
      message: t('comments.quickElementNotePrompt'),
      confirmLabel: t('comments.post'),
    });
    if (!body) return;
    const isRoot = nodeId === editableRootId;
    addScreenComment({
      screenId: activeScreen.id,
      alternativeId: activeAlternativeId,
      nodeId: isRoot ? null : nodeId,
      nodeNameSnapshot: isRoot ? undefined : nodeName,
      position: isRoot ? { x: 0.9, y: 0.08 } : { x: 1, y: 0 },
      fallbackCanvasPosition: { x: 0.5, y: 0.5 },
      category: 'note',
      body,
    });
  };

  const activeAltKind = activeScreenView?.alternative?.kind ?? null;
  const handleDeleteNodesSafe = (ids: string[]) => {
    requestDeleteNodesSafe(ids);
  };

  const renderHierarchyRow = (
    nodeId: string,
    depth: number,
    parentEditorHidden = false,
    options?: { isContextAncestor?: boolean; isFlatMatch?: boolean }
  ) => {
    if (!expanded) return null;
    const node = expanded.nodes[nodeId];
    if (!node) return null;
    const ownership = expanded.instanceOwnership[nodeId];
    const isPrefabRoot = Boolean(ownership?.isInstanceRoot);
    const isPrefabInnerChild = Boolean(ownership && !ownership.isInstanceRoot);
    const isSelected = selectedNodeIdSet.has(nodeId);
    const hasChildren = node.childrenIds.length > 0;
    const isContextAncestor = Boolean(options?.isContextAncestor);
    const isFlatMatch = Boolean(options?.isFlatMatch);
    const matchInfo = hierarchyFilterResult.isActive
      ? hierarchyFilterResult.matchByNodeId.get(nodeId) ?? null
      : null;
    const activeSearchQuery = deferredHierarchyFilter.query;
    const isCollapsed = hierarchyFilterResult.isActive
      ? false
      : isHierarchyNodeCollapsed(nodeId, depth, collapsedNodes, isLargeHierarchy);
    const isRoot = nodeId === editableRootId;
    const isEditorHiddenSelf = Boolean(editorHiddenMap[nodeId]);
    const isEditorHiddenEffective = isEditorHiddenSelf || parentEditorHidden;
    const isInheritedLocked =
      !node.locked && isNodeEffectivelyLocked(nodeId, expanded.nodes);
    const fxInfo = detectNodeSpecialFx(node);
    const nodeOpenComments = openCommentsByNodeId.get(nodeId) ?? 0;
    const isAltOverridden = Boolean(
      !editingPrefabId && activeScreenView?.overriddenNodeIds.has(nodeId)
    );
    const isAltExtra = Boolean(
      !editingPrefabId && activeScreenView?.extraNodeIds.has(nodeId)
    );
    const iconKind = getNodePrimaryIconKind(node, ownership);
    const hasMatchSubline =
      Boolean(
        matchInfo &&
          matchInfo.matchKind &&
          matchInfo.matchKind !== 'name' &&
          matchInfo.matchSnippet
      ) || Boolean(isFlatMatch && matchInfo?.breadcrumb);

    return (
        <div
          data-hierarchy-node-id={nodeId}
          draggable={!isRoot && !isPrefabInnerChild && !isFlatMatch}
          onDragStart={(e) => {
            setDraggedNodeId(nodeId);
            e.dataTransfer.setData('application/x-uistudio-node', nodeId);
            e.dataTransfer.setData('text/plain', nodeId);
          }}
          onDragEnd={() => {
            setDraggedNodeId(null);
          }}
          onDragOver={(e) => {
            if (!isPrefabInnerChild && !isFlatMatch) e.preventDefault();
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (isPrefabInnerChild || isFlatMatch) return;

            const assetRaw = e.dataTransfer.getData(
              'application/x-uistudio-asset'
            );
            if (assetRaw) {
              const parsed = JSON.parse(assetRaw) as {
                kind: 'sprite' | 'prefab' | 'widget';
                id: string;
              };
              if (parsed.kind === 'sprite')
                dropSpriteAsNode(parsed.id, { x: 0, y: 0 }, nodeId);
              if (parsed.kind === 'prefab')
                instantiatePrefab(parsed.id, { x: 0, y: 0 }, nodeId);
              setDraggedNodeId(null);
              return;
            }

            const droppedNodeId =
              e.dataTransfer.getData('application/x-uistudio-node') ||
              draggedNodeId;
            if (droppedNodeId && droppedNodeId !== nodeId) {
              reparentNode(droppedNodeId, nodeId);
            }
            setDraggedNodeId(null);
          }}
          onMouseDown={(e) => {
            if (e.shiftKey) {
              // Prevent browser native text selection flash on Shift+Click range selection
              e.preventDefault();
            }
          }}
          onClick={(e) => {
            e.stopPropagation();
            if (e.shiftKey) {
              const orderedIds = flatHierarchyRowsRef.current.map(
                (r) => r.nodeId
              );
              const { selectedIds, anchorId } = computeHierarchyRangeSelection({
                orderedIds,
                currentSelectedIds: selectedNodeIds,
                anchorId: useStudioStore.getState().nodeSelectionAnchorId,
                targetId: nodeId,
                additive: e.ctrlKey || e.metaKey,
              });
              selectNodes(selectedIds, { anchorId, preserveAnchor: true });
            } else if (e.ctrlKey || e.metaKey) {
              const next = selectedNodeIds.includes(nodeId)
                ? selectedNodeIds.filter((id) => id !== nodeId)
                : [...selectedNodeIds, nodeId];
              selectNodes(next, {
                anchorId: next.includes(nodeId) ? nodeId : next[0] ?? null,
              });
            } else {
              selectNodes([nodeId]);
            }
          }}
          onContextMenu={(e) => {
            if (!expanded || !editableRootId) return;
            const curSel = useStudioStore.getState().selectedNodeIds;
            if (!curSel.includes(nodeId)) {
              selectNodes([nodeId]);
            }
            const effectiveSel = useStudioStore.getState().selectedNodeIds;
            const entries = buildNodeContextMenuEntries({
              surface: 'hierarchy',
              targetNodeId: nodeId,
              selectedNodeIds: effectiveSel,
              editableRootId,
              nodes: expanded.nodes,
              instanceOwnership: expanded.instanceOwnership,
              sourceNodes: editableSourceNodes,
              onAddNote:
                !editingPrefabId && activeScreen
                  ? (nid, nname) => void handleQuickAddNodeNote(nid, nname)
                  : undefined,
              isSubtreeCollapsed: isCollapsed,
              onToggleSubtreeCollapse:
                hasChildren && !hierarchyFilterResult.isActive
                  ? () =>
                      setCollapsedNodes((prev) => ({
                        ...prev,
                        [nodeId]: !isCollapsed,
                      }))
                  : undefined,
            });
            if (isAltOverridden && activeScreen && activeAlternativeId) {
              entries.push(
                { type: 'separator' },
                {
                  type: 'item',
                  id: `hier-revert-alt-${nodeId}`,
                  label: t('contextMenu.revertNodeOverrides'),
                  icon: <RotateCcw className="w-3.5 h-3.5" />,
                  onSelect: () =>
                    useStudioStore
                      .getState()
                      .revertAlternativeNodeOverrides(
                        activeScreen.id,
                        activeAlternativeId,
                        nodeId
                      ),
                },
                {
                  type: 'item',
                  id: `hier-apply-alt-${nodeId}`,
                  label: t('contextMenu.applyNodeOverridesToDefault'),
                  icon: <Upload className="w-3.5 h-3.5" />,
                  onSelect: () =>
                    useStudioStore
                      .getState()
                      .applyAlternativeOverridesToDefault(
                        activeScreen.id,
                        activeAlternativeId,
                        nodeId
                      ),
                }
              );
            }
            openContextMenuFromEvent(e, entries, {
              testId: `ctx-hierarchy-node-${nodeId}`,
            });
          }}
          className={`group select-none flex items-start gap-1 pr-2 py-1 text-xs cursor-pointer rounded mx-1 ${
            isAltOverridden
              ? activeAltKind === 'state'
                ? 'border-l-2 border-cyan-400'
                : 'border-l-2 border-purple-400'
              : isAltExtra
                ? 'border-l-2 border-purple-500/80'
                : ''
          } ${
            isSelected
              ? isPrefabRoot || isPrefabInnerChild
                ? 'bg-purple-600/30 text-purple-100'
                : 'bg-blue-600/30 text-blue-100'
              : isContextAncestor
                ? 'hover:bg-zinc-800/60 text-zinc-400 opacity-55 hover:opacity-90'
                : 'hover:bg-zinc-800/80 text-zinc-300'
          }`}
          style={{
            paddingLeft: isFlatMatch ? '8px' : `${8 + depth * 14}px`,
          }}
        >
          {!isFlatMatch &&
            (hasChildren ? (
              <button
                type="button"
                title={
                  !hierarchyFilterResult.isActive
                    ? t('hierarchy.toggleNodeCollapseTooltip')
                    : undefined
                }
                onClick={(e) => {
                  e.stopPropagation();
                  if (hierarchyFilterResult.isActive) return;
                  if (e.altKey) {
                    setCollapsedNodes((prev) =>
                      buildSubtreeCollapseState(
                        prev,
                        nodeId,
                        expanded.nodes,
                        !isCollapsed
                      )
                    );
                  } else {
                    setCollapsedNodes((prev) => ({
                      ...prev,
                      [nodeId]: !isCollapsed,
                    }));
                  }
                }}
                className="w-4 h-4 mt-0.5 flex items-center justify-center text-zinc-500 hover:text-zinc-200 cursor-pointer shrink-0"
              >
                {isCollapsed ? (
                  <ChevronRight className="w-3 h-3" />
                ) : (
                  <ChevronDown className="w-3 h-3" />
                )}
              </button>
            ) : (
              <span className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            ))}

          <div className="mt-0.5 shrink-0">
            <NodeTypeIcon kind={iconKind} />
          </div>

          <div className="flex-1 min-w-0 flex flex-col gap-0.5">
            <div className="flex items-center gap-1 min-w-0">
              <span
                className={`flex-1 truncate ${
                  !node.active
                    ? 'opacity-40 line-through'
                    : isEditorHiddenEffective
                      ? 'opacity-45 italic'
                      : ''
                } ${isPrefabRoot ? 'text-purple-300 font-medium' : ''}`}
              >
                {matchInfo && activeSearchQuery.trim() ? (
                  <HighlightedText
                    text={node.name}
                    query={activeSearchQuery}
                  />
                ) : (
                  node.name
                )}
              </span>

              {isAltExtra && (
                <span className="px-1 py-0.2 rounded bg-purple-500/20 border border-purple-500/40 text-purple-200 text-[9px] font-semibold shrink-0">
                  +Extra
                </span>
              )}

              {fxInfo.hasSpecialFx && (
                <span
                  title={t('hierarchy.specialFxTooltip', {
                    details: [...fxInfo.materials, ...fxInfo.fxComponents].join(', '),
                  })}
                  className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded bg-fuchsia-500/20 border border-fuchsia-500/35 text-fuchsia-300 text-[9px] font-semibold shrink-0"
                >
                  <Sparkles className="w-2.5 h-2.5" />
                  FX
                </span>
              )}

              {nodeOpenComments > 0 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    selectNodes([nodeId]);
                    setShowComments(true);
                    const first = (activeScreen?.comments ?? []).find(
                      (c) =>
                        !c.resolved &&
                        (c.alternativeId || null) === (activeAlternativeId || null) &&
                        c.nodeId === nodeId
                    );
                    if (first) setActiveCommentId(first.id);
                  }}
                  title={t('comments.openCountTooltip', { count: nodeOpenComments })}
                  className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded bg-sky-500/20 text-sky-300 text-[9px] font-semibold shrink-0 cursor-pointer hover:bg-sky-500/35"
                >
                  <MessageSquare className="w-2.5 h-2.5" />
                  {nodeOpenComments}
                </button>
              )}
            </div>

            {hasMatchSubline && (
              <div className="flex flex-wrap items-center gap-1 min-w-0">
                {matchInfo &&
                  matchInfo.matchKind &&
                  matchInfo.matchKind !== 'name' &&
                  matchInfo.matchSnippet && (
                    <MatchReasonBadge
                      kind={matchInfo.matchKind}
                      snippet={matchInfo.matchSnippet}
                      query={activeSearchQuery}
                    />
                  )}
                {isFlatMatch && matchInfo?.breadcrumb && (
                  <span
                    className="text-[9px] text-zinc-500 truncate"
                    title={matchInfo.breadcrumb}
                  >
                    {matchInfo.breadcrumb}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-0.5 shrink-0 mt-0.5">
            <div className="opacity-0 group-hover:opacity-100 flex items-center gap-0.5">
              {isFlatMatch && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    revealNodeInHierarchy(nodeId);
                  }}
                  title={t('hierarchy.revealInTree')}
                  className="p-0.5 text-zinc-400 hover:text-blue-300 cursor-pointer"
                >
                  <Crosshair className="w-3 h-3" />
                </button>
              )}
              {!editingPrefabId && activeScreen && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleQuickAddNodeNote(nodeId, node.name);
                  }}
                  title={t('hierarchy.addNoteTooltip')}
                  className="p-0.5 hover:text-sky-300 cursor-pointer"
                >
                  <MessageSquarePlus className="w-3 h-3" />
                </button>
              )}
              {!isRoot && !isPrefabInnerChild && !isPrefabRoot && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    groupNodeAsPrefab(nodeId);
                  }}
                  title={t('hierarchy.groupNodeAsTemplateTooltip')}
                  className="p-0.5 hover:text-purple-300 cursor-pointer"
                >
                  <Package className="w-3 h-3" />
                </button>
              )}
              <button
                type="button"
                data-testid={`hierarchy-set-active-${nodeId}`}
                onClick={(e) => {
                  e.stopPropagation();
                  updateNodeMeta(nodeId, { active: !node.active });
                }}
                title={t('hierarchy.toggleActiveTooltip')}
                className={`p-0.5 cursor-pointer ${
                  node.active
                    ? 'text-emerald-400/80 hover:text-emerald-300'
                    : 'text-zinc-500 hover:text-zinc-200'
                }`}
              >
                <Power className="w-3 h-3" />
              </button>
            </div>
            {!isPrefabInnerChild ? (
              <button
                type="button"
                data-testid={`hierarchy-toggle-lock-${nodeId}`}
                onClick={(e) => {
                  e.stopPropagation();
                  updateNodeMeta(nodeId, { locked: !node.locked });
                }}
                title={t('hierarchy.toggleLockTooltip')}
                className={`p-0.5 cursor-pointer transition-opacity ${
                  node.locked
                    ? 'opacity-100 text-amber-400 hover:text-amber-300'
                    : isInheritedLocked
                      ? 'opacity-70 text-amber-400/60 hover:opacity-100 hover:text-amber-300'
                      : 'opacity-0 group-hover:opacity-100 text-zinc-500 hover:text-white'
                }`}
              >
                {node.locked || isInheritedLocked ? (
                  <Lock className="w-3 h-3" />
                ) : (
                  <Unlock className="w-3 h-3" />
                )}
              </button>
            ) : isInheritedLocked ? (
              <span
                title={t('hierarchy.state.locked')}
                className="p-0.5 text-amber-400/55"
              >
                <Lock className="w-3 h-3" />
              </span>
            ) : null}
            {/* Editor-Only Viewport Visibility (NEVER changes Unity SetActive / node.active) */}
            <button
              type="button"
              data-testid={`hierarchy-editor-hide-${nodeId}`}
              onClick={(e) => {
                e.stopPropagation();
                toggleEditorNodeHidden(nodeId);
              }}
              title={
                isEditorHiddenSelf
                  ? t('hierarchy.showInEditorTooltip')
                  : t('hierarchy.hideInEditorTooltip')
              }
              className={`p-0.5 cursor-pointer transition-opacity ${
                isEditorHiddenSelf
                  ? 'opacity-100 text-amber-400 hover:text-amber-300'
                  : 'opacity-0 group-hover:opacity-100 text-zinc-400 hover:text-white'
              }`}
            >
              {isEditorHiddenSelf ? (
                <EyeOff className="w-3 h-3" />
              ) : (
                <Eye className="w-3 h-3" />
              )}
            </button>
          </div>
        </div>
    );
  };

  const assetsTabActive = leftTab === 'assets';
  const allTemplates = useMemo(() => {
    if (!assetsTabActive) return [];
    const projectList = Object.values(project.prefabs).map((p) => ({
      id: p.id,
      name: p.name,
      category: p.category,
      source: p.source,
      unityPrefabGuid: p.unityPrefabGuid,
      unityAssetPath: p.unityAssetPath,
      nodeCount: Object.keys(p.nodes).length,
      loadedPrefab: p as PrefabAsset | null,
      unitySummary: null as UnityPrefabSummary | null,
    }));
    const seen = new Set(projectList.map((p) => p.id));
    for (const up of unityCatalogPrefabs) {
      if (seen.has(up.id)) continue;
      seen.add(up.id);
      projectList.push({
        id: up.id,
        name: up.name,
        category: up.category,
        source: up.source,
        unityPrefabGuid: up.unityPrefabGuid,
        unityAssetPath: up.unityAssetPath,
        nodeCount: up.nodeCount,
        loadedPrefab: null,
        unitySummary: up,
      });
    }
    return projectList;
  }, [assetsTabActive, project.prefabs, unityCatalogPrefabs]);

  const allAtlases = useMemo(
    () =>
      assetsTabActive
        ? Object.values(project.assets.spriteAtlases ?? {}).sort((a, b) =>
            a.name.localeCompare(b.name)
          )
        : [],
    [assetsTabActive, project.assets.spriteAtlases]
  );

  const allAtlasesResolved = useMemo(
    () =>
      allAtlases.map((atlas) => ({
        atlas,
        sprites: atlas.spriteIds
          .map((sid) => project.assets.sprites[sid])
          .filter((sp): sp is SpriteAsset => Boolean(sp)),
      })),
    [allAtlases, project.assets.sprites]
  );

  const spriteToAtlasesMap = useMemo(
    () => (assetsTabActive ? buildSpriteToAtlasesMap(allAtlases) : new Map()),
    [assetsTabActive, allAtlases]
  );

  const favoriteKeySet = useMemo(
    () => new Set(project.assets.favorites ?? []),
    [project.assets.favorites]
  );

  const isFavoriteAsset = (kind: AssetFavoriteKind, id: string) =>
    favoriteKeySet.has(makeAssetFavoriteKey(kind, id));

  const assetUsageIndex = useMemo(
    () =>
      assetsTabActive
        ? buildAssetUsageIndex(project, activeScreenId, activeAlternativeId)
        : createEmptyAssetUsageIndex(),
    [assetsTabActive, project, activeScreenId, activeAlternativeId]
  );

  const allSpritesList = useMemo(
    () => (assetsTabActive ? Object.values(project.assets.sprites) : []),
    [assetsTabActive, project.assets.sprites]
  );
  const allFontsList = useMemo(
    () => (assetsTabActive ? Object.values(project.assets.fonts) : []),
    [assetsTabActive, project.assets.fonts]
  );

  const assetFilterResult = useMemo(() => {
    if (!assetsTabActive) {
      return filterAssetsUnified({
        templates: [],
        sprites: [],
        atlases: [],
        fonts: [],
        filter: deferredAssetFilter,
        usageIndex: createEmptyAssetUsageIndex(),
        favoriteKeys: favoriteKeySet,
      });
    }
    return filterAssetsUnified({
      templates: allTemplates,
      sprites: allSpritesList,
      atlases: allAtlasesResolved,
      fonts: allFontsList,
      filter: deferredAssetFilter,
      usageIndex: assetUsageIndex,
      favoriteKeys: favoriteKeySet,
      recentSpriteIds: getRecentPickedIds(project.id, 'sprite'),
      recentFontIds: getRecentPickedIds(project.id, 'font'),
      localFallbackLabel: t('common.local'),
    });
  }, [
    assetsTabActive,
    allTemplates,
    allSpritesList,
    allAtlasesResolved,
    allFontsList,
    deferredAssetFilter,
    assetUsageIndex,
    favoriteKeySet,
    project.id,
    locale,
  ]);

  const q = deferredAssetFilter.query.trim().toLowerCase();
  const activeAssetQuery = deferredAssetFilter.query;
  const filteredPrefabs = assetFilterResult.templates;
  const filteredSprites = assetFilterResult.sprites;
  const filteredAtlases = assetFilterResult.atlases;
  const filteredFonts = assetFilterResult.fonts;

  // Lazily load visible font faces when browsing Fonts/All/Favorites so live samples render real typefaces
  React.useEffect(() => {
    if (
      !assetsTabActive ||
      (assetSubTab !== 'fonts' &&
        assetSubTab !== 'all' &&
        assetSubTab !== 'favorites')
    ) {
      return;
    }
    const toLoad =
      assetSubTab === 'all' ? filteredFonts.slice(0, 8) : filteredFonts.slice(0, 24);
    for (const f of toLoad) {
      void ensureFontLoaded(f);
    }
  }, [assetsTabActive, assetSubTab, filteredFonts]);

  const atlasFolderTree = useMemo(() => {
    if (!groupAssetsByFolder) return [];
    const fallback = t('assets.folder.localAtlases');
    return buildAssetFolderTree(filteredAtlases, (entry) =>
      extractFolderSegments(
        entry.atlas.unityAssetPath,
        entry.atlas.path,
        fallback
      )
    );
  }, [filteredAtlases, groupAssetsByFolder, locale]);

  const templateFolderTree = useMemo(() => {
    if (!groupAssetsByFolder) return [];
    const unityFallback = t('assets.folder.unityPrefabs');
    const localFallback = t('assets.folder.localTemplates');
    return buildAssetFolderTree(filteredPrefabs, (item) =>
      item.unityAssetPath
        ? extractFolderSegments(item.unityAssetPath, undefined, unityFallback)
        : item.category && item.category !== 'Local'
          ? [localFallback, item.category]
          : [localFallback]
    );
  }, [filteredPrefabs, groupAssetsByFolder, locale]);

  const spriteFolderTree = useMemo(() => {
    if (!groupAssetsByFolder) return [];
    const fallback = t('assets.folder.localImages');
    return buildAssetFolderTree(filteredSprites, (sp) =>
      extractFolderSegments(sp.unityAssetPath, sp.path, fallback)
    );
  }, [filteredSprites, groupAssetsByFolder, locale]);

  const fontFolderTree = useMemo(() => {
    if (!groupAssetsByFolder) return [];
    const fallback = t('assets.folder.localFonts');
    return buildAssetFolderTree(filteredFonts, (f) =>
      extractFolderSegments(f.unityAssetPath, f.path, fallback)
    );
  }, [filteredFonts, groupAssetsByFolder, locale]);

  const totalAssetsCount =
    allTemplates.length +
    allSpritesList.length +
    allAtlases.length +
    allFontsList.length;

  const totalFavoriteCount = useMemo(() => {
    let count = 0;
    for (const tpl of allTemplates) {
      if (favoriteKeySet.has(makeAssetFavoriteKey('template', tpl.id))) count++;
    }
    for (const sid of Object.keys(project.assets.sprites)) {
      if (favoriteKeySet.has(makeAssetFavoriteKey('sprite', sid))) count++;
    }
    for (const a of allAtlases) {
      if (favoriteKeySet.has(makeAssetFavoriteKey('atlas', a.id))) count++;
    }
    for (const fid of Object.keys(project.assets.fonts)) {
      if (favoriteKeySet.has(makeAssetFavoriteKey('font', fid))) count++;
    }
    return count;
  }, [allTemplates, project.assets.sprites, allAtlases, project.assets.fonts, favoriteKeySet]);

  const favoriteTemplates = useMemo(
    () =>
      filteredPrefabs.filter((tpl) =>
        favoriteKeySet.has(makeAssetFavoriteKey('template', tpl.id))
      ),
    [filteredPrefabs, favoriteKeySet]
  );

  const favoriteSprites = useMemo(
    () =>
      filteredSprites.filter((sp) =>
        favoriteKeySet.has(makeAssetFavoriteKey('sprite', sp.id))
      ),
    [filteredSprites, favoriteKeySet]
  );

  const favoriteAtlases = useMemo(
    () =>
      filteredAtlases.filter(({ atlas }) =>
        favoriteKeySet.has(makeAssetFavoriteKey('atlas', atlas.id))
      ),
    [filteredAtlases, favoriteKeySet]
  );

  const favoriteFonts = useMemo(
    () =>
      filteredFonts.filter((f) =>
        favoriteKeySet.has(makeAssetFavoriteKey('font', f.id))
      ),
    [filteredFonts, favoriteKeySet]
  );

  const activeFolderTreeIds = useMemo(() => {
    if (
      !groupAssetsByFolder ||
      assetSubTab === 'favorites' ||
      assetSubTab === 'all'
    ) {
      return [];
    }
    if (assetSubTab === 'prefabs') return collectAllFolderIds(templateFolderTree);
    if (assetSubTab === 'sprites') return collectAllFolderIds(spriteFolderTree);
    if (assetSubTab === 'atlases') return collectAllFolderIds(atlasFolderTree);
    return collectAllFolderIds(fontFolderTree);
  }, [
    groupAssetsByFolder,
    assetSubTab,
    templateFolderTree,
    spriteFolderTree,
    atlasFolderTree,
    fontFolderTree,
  ]);

  const isAssetFolderOpen = (folderKey: string) =>
    q.length > 0 ? true : Boolean(expandedAssetFolders[folderKey]);

  const toggleAssetFolder = (folderKey: string) => {
    setExpandedAssetFolders((prev) => ({
      ...prev,
      [folderKey]: !prev[folderKey],
    }));
  };

  const expandAllActiveFolders = () => {
    const next: Record<string, boolean> = { ...expandedAssetFolders };
    for (const id of activeFolderTreeIds) {
      next[`${assetSubTab}:${id}`] = true;
    }
    setExpandedAssetFolders(next);
  };

  const collapseAllActiveFolders = () => {
    const next: Record<string, boolean> = { ...expandedAssetFolders };
    for (const id of activeFolderTreeIds) {
      next[`${assetSubTab}:${id}`] = false;
    }
    setExpandedAssetFolders(next);
  };

  const renderTemplateCard = (item: TemplateCatalogItem) => {
    const isFav = isFavoriteAsset('template', item.id);
    const projUse = assetUsageIndex.templateProjectCount.get(item.id) ?? 0;
    const isListMode = assetViewMode === 'list';
    const thumbHeight = assetViewMode === 'grid-large' ? 104 : 78;
    const thumbWidth = assetViewMode === 'grid-large' ? 160 : 116;

    const handleTemplateContextMenu = (e: React.MouseEvent) => {
      const st = useStudioStore.getState();
      openContextMenuFromEvent(
        e,
        [
          { type: 'label', text: item.name },
          {
            type: 'item',
            id: 'tpl-insert',
            label: t('contextMenu.insertIntoCanvas'),
            icon: <Plus className="w-3.5 h-3.5" />,
            onSelect: () => instantiatePrefab(item.id),
          },
          {
            type: 'item',
            id: 'tpl-edit',
            label: t('contextMenu.editTemplateSource'),
            icon: <Pencil className="w-3.5 h-3.5" />,
            onSelect: () => openPrefabForEditing(item.id),
          },
          {
            type: 'item',
            id: 'tpl-import-screen',
            label: t('contextMenu.importAsScreen'),
            icon: <Smartphone className="w-3.5 h-3.5" />,
            onSelect: () => {
              if (item.unityPrefabGuid) {
                openImportUnityPrefabModal({ prefabId: item.id });
              } else {
                void importPrefabAsScreen(item.id);
              }
            },
          },
          ...(item.loadedPrefab
            ? [
                {
                  type: 'item' as const,
                  id: 'tpl-export-image',
                  label: t('contextMenu.exportAsImage'),
                  icon: <ImageIcon className="w-3.5 h-3.5" />,
                  onSelect: () =>
                    st.openExportImageModal({
                      kind: 'template',
                      templateId: item.id,
                    }),
                },
              ]
            : []),
          { type: 'separator' },
          {
            type: 'item',
            id: 'tpl-fav',
            label: isFav
              ? t('assets.favorite.remove')
              : t('assets.favorite.add'),
            icon: <Star className="w-3.5 h-3.5" />,
            onSelect: () => toggleFavoriteAsset('template', item.id),
          },
          ...(item.unityAssetPath
            ? [
                {
                  type: 'item' as const,
                  id: 'tpl-copy-path',
                  label: t('contextMenu.copyAssetPath'),
                  icon: <Copy className="w-3.5 h-3.5" />,
                  onSelect: () => {
                    void copyTextToClipboard(item.unityAssetPath!).then((ok) => {
                      if (ok) st.showToast(t('contextMenu.toastCopied'));
                    });
                  },
                },
              ]
            : []),
          ...(item.unityPrefabGuid
            ? [
                {
                  type: 'item' as const,
                  id: 'tpl-copy-guid',
                  label: t('contextMenu.copyGuid'),
                  icon: <Copy className="w-3.5 h-3.5" />,
                  onSelect: () => {
                    void copyTextToClipboard(item.unityPrefabGuid!).then((ok) => {
                      if (ok) st.showToast(t('contextMenu.toastCopied'));
                    });
                  },
                },
              ]
            : []),
          ...(item.loadedPrefab
            ? [
                { type: 'separator' as const },
                {
                  type: 'item' as const,
                  id: 'tpl-delete',
                  label: t('contextMenu.delete'),
                  icon: <Trash2 className="w-3.5 h-3.5" />,
                  danger: true,
                  onSelect: () => {
                    void (async () => {
                      const ok = await openConfirmDialog({
                        title: t('dialog.deleteTemplateTitle'),
                        message: t('assets.templates.deleteConfirm', {
                          name: item.name,
                        }),
                        confirmLabel: t('common.delete'),
                        tone: 'danger',
                      });
                      if (ok) deletePrefab(item.id);
                    })();
                  },
                },
              ]
            : []),
        ],
        { testId: `ctx-asset-template-${item.id}` }
      );
    };

    if (isListMode) {
      return (
        <div
          key={item.id}
          draggable
          onMouseEnter={() =>
            setHoveredAssetPreview({ kind: 'template', template: item })
          }
          onDragStart={(e) =>
            e.dataTransfer.setData(
              'application/x-uistudio-asset',
              JSON.stringify({ kind: 'prefab', id: item.id })
            )
          }
          onDoubleClick={() => instantiatePrefab(item.id)}
          onContextMenu={handleTemplateContextMenu}
          className="group flex items-center gap-2 p-1.5 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-purple-500/70 cursor-grab transition"
        >
          <div className="w-11 h-9 rounded overflow-hidden border border-zinc-700/70 shrink-0 bg-zinc-950 flex items-center justify-center">
            {item.loadedPrefab ? (
              <PrefabThumbnail prefab={item.loadedPrefab} width={44} height={36} />
            ) : (
              <Package className="w-4 h-4 text-purple-400/80" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1 min-w-0">
              <span className="text-[11px] font-medium text-zinc-100 truncate">
                <HighlightedText text={item.name} query={activeAssetQuery} />
              </span>
              {projUse > 0 && (
                <span
                  title={t('assets.usage.badge', { count: projUse })}
                  className="px-1 rounded bg-indigo-600/35 border border-indigo-400/40 text-[9px] font-mono text-indigo-200 shrink-0"
                >
                  ×{projUse}
                </span>
              )}
            </div>
            <div className="text-[9.5px] text-zinc-500 truncate">
              {t('assets.templates.objsCount', { count: item.nodeCount })} ·{' '}
              {item.category}
            </div>
          </div>
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                instantiatePrefab(item.id);
              }}
              title={t('assets.templates.insertCanvasTooltip')}
              className="p-1 rounded bg-zinc-800 hover:bg-blue-600 text-zinc-200 cursor-pointer"
            >
              <Plus className="w-3 h-3" />
            </button>
            <button
              type="button"
              data-testid={`fav-template-${item.id}`}
              onClick={(e) => {
                e.stopPropagation();
                toggleFavoriteAsset('template', item.id);
              }}
              title={isFav ? t('assets.favorite.remove') : t('assets.favorite.add')}
              className={`p-1 rounded hover:bg-zinc-800 cursor-pointer transition ${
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

    return (
      <div
        key={item.id}
        draggable
        onMouseEnter={() =>
          setHoveredAssetPreview({ kind: 'template', template: item })
        }
        onDragStart={(e) =>
          e.dataTransfer.setData(
            'application/x-uistudio-asset',
            JSON.stringify({ kind: 'prefab', id: item.id })
          )
        }
        onDoubleClick={() => openPrefabForEditing(item.id)}
        onContextMenu={handleTemplateContextMenu}
        className="group relative rounded-lg bg-zinc-900 border border-zinc-800 hover:border-purple-500/70 overflow-hidden cursor-grab flex flex-col"
      >
        {item.loadedPrefab ? (
          <PrefabThumbnail
            prefab={item.loadedPrefab}
            width={thumbWidth}
            height={thumbHeight}
          />
        ) : (
          <LazyUnityPrefabThumbnail
            summary={item.unitySummary!}
            width={thumbWidth}
            height={thumbHeight}
          />
        )}

        <div className="absolute top-1 left-1 flex items-center gap-1">
          <span
            className={`px-1 py-0.5 rounded text-[8px] font-bold uppercase ${
              item.source === 'unity-sync'
                ? 'bg-blue-600/85 text-white'
                : 'bg-purple-600/85 text-white'
            }`}
          >
            {item.source === 'unity-sync' ? t('common.unity') : t('common.template')}
          </span>
          {projUse > 0 && (
            <span
              title={t('assets.usage.badge', { count: projUse })}
              className="px-1 py-0.5 rounded bg-indigo-600/85 text-[8px] font-mono font-bold text-white"
            >
              ×{projUse}
            </span>
          )}
        </div>

        <button
          type="button"
          data-testid={`fav-template-${item.id}`}
          onClick={(e) => {
            e.stopPropagation();
            toggleFavoriteAsset('template', item.id);
          }}
          title={isFav ? t('assets.favorite.remove') : t('assets.favorite.add')}
          className={`absolute top-1 right-1 p-1 rounded bg-zinc-900/90 hover:bg-zinc-800 transition cursor-pointer z-10 ${
            isFav
              ? 'opacity-100 text-amber-400'
              : 'opacity-0 group-hover:opacity-100 text-zinc-400 hover:text-amber-300'
          }`}
        >
          <Star className={`w-3 h-3 ${isFav ? 'fill-amber-400' : ''}`} />
        </button>

        <div className="absolute bottom-[38px] right-1 flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
          <button
            onClick={(e) => {
              e.stopPropagation();
              if (item.unityPrefabGuid) {
                openImportUnityPrefabModal({ prefabId: item.id });
              } else {
                void importPrefabAsScreen(item.id);
              }
            }}
            title={
              item.unityPrefabGuid
                ? t('sidebar.importUnityPrefabTooltip')
                : t('sidebar.importAsScreenTooltip')
            }
            className="p-1 rounded bg-zinc-900/90 hover:bg-emerald-600 text-zinc-200 cursor-pointer"
          >
            <Smartphone className="w-3 h-3" />
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              instantiatePrefab(item.id);
            }}
            title={t('assets.templates.insertCanvasTooltip')}
            className="p-1 rounded bg-zinc-900/90 hover:bg-blue-600 text-zinc-200 cursor-pointer"
          >
            <Plus className="w-3 h-3" />
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              openPrefabForEditing(item.id);
            }}
            title={t('assets.templates.editSourceTooltip')}
            className="p-1 rounded bg-zinc-900/90 hover:bg-purple-600 text-zinc-200 cursor-pointer"
          >
            <Pencil className="w-3 h-3" />
          </button>
          {item.loadedPrefab && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                void (async () => {
                  const ok = await openConfirmDialog({
                    title: t('dialog.deleteTemplateTitle'),
                    message: t('assets.templates.deleteConfirm', {
                      name: item.name,
                    }),
                    confirmLabel: t('common.delete'),
                    tone: 'danger',
                  });
                  if (ok) {
                    deletePrefab(item.id);
                  }
                })();
              }}
              title={t('assets.templates.deleteTooltip')}
              className="p-1 rounded bg-zinc-900/90 hover:bg-red-600 text-zinc-200 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          )}
        </div>

        <div className="px-2 py-1.5 bg-zinc-900/95 border-t border-zinc-800/80">
          <div
            className="text-[11px] font-medium text-zinc-100 truncate"
            title={item.name}
          >
            <HighlightedText text={item.name} query={activeAssetQuery} />
          </div>
          <div className="text-[9px] text-zinc-500 truncate">
            {t('assets.templates.objsCount', { count: item.nodeCount })} · {item.category}
          </div>
        </div>
      </div>
    );
  };

  const renderSpriteCard = (sp: SpriteAsset, atlasId?: string) => {
    const is9Slice =
      sp.border.left > 0 ||
      sp.border.right > 0 ||
      sp.border.top > 0 ||
      sp.border.bottom > 0;
    const isFav = isFavoriteAsset('sprite', sp.id);
    const projUse = assetUsageIndex.spriteProjectCount.get(sp.id) ?? 0;
    const backdropCls = getAssetBackdropClass(assetBackdrop);
    const matchMeta = assetFilterResult.matchReasonById.get(`sprite:${sp.id}`);
    const matchHintText =
      matchMeta && matchMeta.reason && matchMeta.reason !== 'name' && matchMeta.snippet
        ? matchMeta.reason === 'atlas'
          ? t('assets.matchReason.atlas', { value: matchMeta.snippet })
          : matchMeta.reason === 'folder'
            ? t('assets.matchReason.folder', { value: matchMeta.snippet })
            : matchMeta.reason === 'synonym'
              ? t('assets.matchReason.synonym', { value: matchMeta.snippet })
              : null
        : null;

    const handleSpriteContextMenu = (e: React.MouseEvent) => {
      const st = useStudioStore.getState();
      openContextMenuFromEvent(
        e,
        [
          { type: 'label', text: sp.name },
          {
            type: 'item',
            id: 'spr-apply',
            label: t('contextMenu.applyToSelected'),
            icon: <ImageIcon className="w-3.5 h-3.5" />,
            onSelect: () => applySpriteToSelectedOrCreate(sp.id, atlasId ?? null),
          },
          {
            type: 'item',
            id: 'spr-insert',
            label: t('contextMenu.insertAsImage'),
            icon: <Plus className="w-3.5 h-3.5" />,
            onSelect: () =>
              dropSpriteAsNode(sp.id, { x: 0, y: 0 }, undefined, atlasId ?? null),
          },
          {
            type: 'item',
            id: 'spr-9slice',
            label: t('contextMenu.editNineSlice'),
            icon: <Scissors className="w-3.5 h-3.5" />,
            onSelect: () => setNineSliceSpriteId(sp.id),
          },
          { type: 'separator' },
          {
            type: 'item',
            id: 'spr-fav',
            label: isFav
              ? t('assets.favorite.remove')
              : t('assets.favorite.add'),
            icon: <Star className="w-3.5 h-3.5" />,
            onSelect: () => toggleFavoriteAsset('sprite', sp.id),
          },
          ...(sp.source === 'local'
            ? [
                {
                  type: 'item' as const,
                  id: 'spr-rename',
                  label: t('contextMenu.renameSprite'),
                  icon: <Pencil className="w-3.5 h-3.5" />,
                  onSelect: () => {
                    void (async () => {
                      const next = await openPromptDialog({
                        title: t('contextMenu.renameSprite'),
                        message: t('contextMenu.renameSprite'),
                        defaultValue: sp.name,
                        confirmLabel: t('common.rename'),
                      });
                      if (next?.trim()) {
                        useStudioStore
                          .getState()
                          .updateSpriteMeta(sp.id, { name: next.trim() });
                      }
                    })();
                  },
                },
              ]
            : []),
          {
            type: 'item',
            id: 'spr-copy-name',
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
        { testId: `ctx-asset-sprite-${sp.id}` }
      );
    };

    if (assetViewMode === 'list' && !atlasId) {
      const owningAtlas = spriteToAtlasesMap.get(sp.id)?.[0];
      return (
        <div
          key={sp.id}
          draggable
          onMouseEnter={() =>
            setHoveredAssetPreview({ kind: 'sprite', sprite: sp })
          }
          onDragStart={(e) =>
            e.dataTransfer.setData(
              'application/x-uistudio-asset',
              JSON.stringify({ kind: 'sprite', id: sp.id })
            )
          }
          onDoubleClick={() => dropSpriteAsNode(sp.id, { x: 0, y: 0 }, undefined, null)}
          onContextMenu={handleSpriteContextMenu}
          className="group flex items-center gap-2 p-1.5 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-blue-500/60 cursor-grab transition"
        >
          <div
            className={`w-10 h-10 rounded border border-zinc-700/70 p-1 shrink-0 flex items-center justify-center overflow-hidden ${backdropCls}`}
          >
            <SpriteThumbnail
              url={sp.url}
              alt={sp.name}
              spriteRect={sp.spriteRect}
              iconClassName="w-4 h-4"
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1 min-w-0">
              <span className="text-[11px] font-medium text-zinc-100 truncate">
                <HighlightedText text={sp.name} query={activeAssetQuery} />
              </span>
              {is9Slice && (
                <span className="px-1 rounded bg-emerald-600/85 text-[8px] font-bold text-white shrink-0">
                  9S
                </span>
              )}
              {projUse > 0 && (
                <span
                  title={t('assets.usage.badge', { count: projUse })}
                  className="px-1 rounded bg-indigo-600/35 border border-indigo-400/40 text-[8.5px] font-mono text-indigo-200 shrink-0"
                >
                  ×{projUse}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 text-[9.5px] text-zinc-500 truncate">
              <span className="font-mono shrink-0">
                {sp.width}×{sp.height}
              </span>
              {owningAtlas && (
                <span className="text-cyan-400/90 truncate">
                  {owningAtlas.name}
                </span>
              )}
              {!owningAtlas && (
                <span className="truncate font-mono">
                  {sp.unityAssetPath ?? sp.path}
                </span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setNineSliceSpriteId(sp.id);
              }}
              title={t('assets.sprites.editNineSliceTooltip')}
              className="p-1 rounded opacity-0 group-hover:opacity-100 bg-zinc-800 hover:bg-blue-600 text-zinc-200 cursor-pointer"
            >
              <Scissors className="w-3 h-3" />
            </button>
            <button
              type="button"
              data-testid={`fav-sprite-${sp.id}`}
              onClick={(e) => {
                e.stopPropagation();
                toggleFavoriteAsset('sprite', sp.id);
              }}
              title={isFav ? t('assets.favorite.remove') : t('assets.favorite.add')}
              className={`p-1 rounded hover:bg-zinc-800 cursor-pointer transition ${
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

    const thumbHeightCls =
      assetViewMode === 'grid-large' && !atlasId ? 'h-28' : 'h-16';

    return (
      <div
        key={atlasId ? `${atlasId}_${sp.id}` : sp.id}
        draggable
        onMouseEnter={() =>
          setHoveredAssetPreview({ kind: 'sprite', sprite: sp })
        }
        onDragStart={(e) =>
          e.dataTransfer.setData(
            'application/x-uistudio-asset',
            JSON.stringify({
              kind: 'sprite',
              id: sp.id,
              ...(atlasId ? { atlasId } : {}),
            })
          )
        }
        onDoubleClick={() => dropSpriteAsNode(sp.id, { x: 0, y: 0 }, undefined, atlasId ?? null)}
        onContextMenu={handleSpriteContextMenu}
        className="group relative rounded-lg bg-zinc-900 border border-zinc-800 hover:border-blue-500/60 overflow-hidden cursor-grab flex flex-col"
      >
        <div
          className={`${thumbHeightCls} w-full ${backdropCls} flex items-center justify-center p-1.5 overflow-hidden`}
        >
          <SpriteThumbnail
            url={sp.url}
            alt={sp.name}
            spriteRect={sp.spriteRect}
            fallbackLabel={t('assets.sprites.resync')}
            showFallbackText
            iconClassName="w-5 h-5"
          />
        </div>
        <div className="absolute top-1 left-1 flex items-center gap-0.5">
          {is9Slice && (
            <span className="px-1 py-0.2 rounded bg-emerald-600/90 text-[8px] font-bold text-white leading-tight">
              9S
            </span>
          )}
          {projUse > 0 && (
            <span
              title={t('assets.usage.badge', { count: projUse })}
              className="px-1 py-0.2 rounded bg-indigo-600/90 text-[8px] font-mono font-bold text-white leading-tight"
            >
              ×{projUse}
            </span>
          )}
        </div>
        <div className="absolute top-1 right-1 flex items-center gap-0.5">
          <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
            {atlasId && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  applySpriteToSelectedOrCreate(sp.id, atlasId);
                }}
                title={t('assets.sprites.useTooltip')}
                className="px-1.5 py-0.5 rounded bg-blue-600 hover:bg-blue-500 text-[9px] font-semibold text-white cursor-pointer"
              >
                {t('common.use')}
              </button>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setNineSliceSpriteId(sp.id);
              }}
              title={t('assets.sprites.editNineSliceTooltip')}
              className="p-1 rounded bg-zinc-900/90 hover:bg-blue-600 text-zinc-200 cursor-pointer"
            >
              <Scissors className="w-3 h-3" />
            </button>
          </div>
          <button
            type="button"
            data-testid={`fav-sprite-${sp.id}`}
            onClick={(e) => {
              e.stopPropagation();
              toggleFavoriteAsset('sprite', sp.id);
            }}
            title={isFav ? t('assets.favorite.remove') : t('assets.favorite.add')}
            className={`p-1 rounded bg-zinc-900/90 hover:bg-zinc-800 transition cursor-pointer ${
              isFav
                ? 'opacity-100 text-amber-400'
                : 'opacity-0 group-hover:opacity-100 text-zinc-400 hover:text-amber-300'
            }`}
          >
            <Star className={`w-3 h-3 ${isFav ? 'fill-amber-400' : ''}`} />
          </button>
        </div>
        <div className="px-1.5 py-1 bg-zinc-900/95 border-t border-zinc-800/80">
          <div className="text-[10.5px] text-zinc-200 truncate" title={sp.name}>
            <HighlightedText text={sp.name} query={activeAssetQuery} />
          </div>
          <div className="text-[9px] text-zinc-500 truncate">
            {matchHintText ? (
              <span className="text-sky-300/90">{matchHintText}</span>
            ) : (
              <>
                {sp.width}×{sp.height} ·{' '}
                {sp.source === 'unity-sync' ? t('common.unity') : t('common.local')}
              </>
            )}
          </div>
        </div>
      </div>
    );
  };

  const renderAtlasCard = (entry: {
    atlas: SpriteAtlasAsset;
    sprites: SpriteAsset[];
  }) => {
    const { atlas, sprites } = entry;
    const isExpanded = q.length > 0 ? true : Boolean(expandedAtlasIds[atlas.id]);
    const previewSprites = sprites.slice(0, 4);
    const isPsdAtlas =
      atlas.id.startsWith('unity_psd_') ||
      /\.ps[db]$/i.test(atlas.unityAssetPath ?? atlas.path ?? '');
    const isFav = isFavoriteAsset('atlas', atlas.id);

    return (
      <div
        key={atlas.id}
        data-testid={`sprite-atlas-card-${atlas.name}`}
        onMouseEnter={() =>
          setHoveredAssetPreview({
            kind: 'atlas',
            atlas,
            spriteCount: sprites.length,
          })
        }
        className="rounded-lg bg-zinc-900/90 border border-zinc-800 overflow-hidden"
      >
        <div
          onClick={() =>
            setExpandedAtlasIds((prev) => ({
              ...prev,
              [atlas.id]: !prev[atlas.id],
            }))
          }
          onContextMenu={(e) => {
            const st = useStudioStore.getState();
            openContextMenuFromEvent(
              e,
              [
                { type: 'label', text: atlas.name },
                {
                  type: 'item',
                  id: 'atlas-toggle',
                  label: isExpanded
                    ? t('contextMenu.collapseAtlas')
                    : t('contextMenu.expandAtlas'),
                  icon: isExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  ),
                  onSelect: () =>
                    setExpandedAtlasIds((prev) => ({
                      ...prev,
                      [atlas.id]: !prev[atlas.id],
                    })),
                },
                {
                  type: 'item',
                  id: 'atlas-fav',
                  label: isFav
                    ? t('assets.favorite.remove')
                    : t('assets.favorite.add'),
                  icon: <Star className="w-3.5 h-3.5" />,
                  onSelect: () => toggleFavoriteAsset('atlas', atlas.id),
                },
                {
                  type: 'item',
                  id: 'atlas-copy-path',
                  label: atlas.unityAssetPath
                    ? t('contextMenu.copyAssetPath')
                    : t('contextMenu.copyName'),
                  icon: <Copy className="w-3.5 h-3.5" />,
                  onSelect: () => {
                    void copyTextToClipboard(
                      atlas.unityAssetPath ?? atlas.name
                    ).then((ok) => {
                      if (ok) st.showToast(t('contextMenu.toastCopied'));
                    });
                  },
                },
                ...(atlas.source === 'local'
                  ? [
                      { type: 'separator' as const },
                      {
                        type: 'item' as const,
                        id: 'atlas-delete',
                        label: t('contextMenu.delete'),
                        icon: <Trash2 className="w-3.5 h-3.5" />,
                        danger: true,
                        onSelect: () => {
                          void (async () => {
                            const ok = await openConfirmDialog({
                              title: t('dialog.deleteAtlasTitle'),
                              message: t('assets.atlases.deleteConfirm', {
                                name: atlas.name,
                              }),
                              confirmLabel: t('common.delete'),
                              tone: 'danger',
                            });
                            if (ok) deleteSpriteAtlas(atlas.id);
                          })();
                        },
                      },
                    ]
                  : []),
              ],
              { testId: `ctx-asset-atlas-${atlas.id}` }
            );
          }}
          className="w-full flex items-center justify-between gap-2 px-2 py-2 hover:bg-zinc-800/70 cursor-pointer transition-colors"
          title={atlas.unityAssetPath ?? atlas.path}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            {isExpanded ? (
              <ChevronDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
            )}
            <Layers
              className={`w-3.5 h-3.5 shrink-0 ${
                isPsdAtlas ? 'text-sky-400' : 'text-cyan-400'
              }`}
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1 min-w-0">
                <span className="text-xs font-medium text-zinc-100 truncate">
                  <HighlightedText text={atlas.name} query={activeAssetQuery} />
                </span>
                {(assetUsageIndex.atlasProjectCount.get(atlas.id) ?? 0) > 0 && (
                  <span
                    title={t('assets.usage.badge', {
                      count: assetUsageIndex.atlasProjectCount.get(atlas.id) ?? 0,
                    })}
                    className="px-1 rounded bg-indigo-600/35 border border-indigo-400/40 text-[8.5px] font-mono text-indigo-200 shrink-0"
                  >
                    ×{assetUsageIndex.atlasProjectCount.get(atlas.id)}
                  </span>
                )}
              </div>
              <div className="text-[9px] text-zinc-500 flex items-center gap-1.5">
                <span>
                  {isPsdAtlas
                    ? t('assets.atlases.layersCount', { count: sprites.length })
                    : t('assets.atlases.spritesCount', { count: sprites.length })}
                </span>
                <span>·</span>
                <span
                  className={`uppercase ${
                    isPsdAtlas ? 'text-sky-300 font-semibold' : ''
                  }`}
                >
                  {isPsdAtlas
                    ? 'PSD'
                    : atlas.isVariant
                      ? t('common.variant')
                      : atlas.source === 'unity-sync'
                        ? t('common.unity')
                        : t('common.local')}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {!isExpanded && previewSprites.length > 0 && (
              <div className="flex items-center -space-x-1">
                {previewSprites.map((sp) => (
                    <div
                      key={sp.id}
                      className="w-5 h-5 rounded border border-zinc-700 bg-zinc-950 overflow-hidden flex items-center justify-center"
                    >
                      {sp.url && (
                        <SpriteThumbnail
                          url={sp.url}
                          alt={sp.name}
                          spriteRect={sp.spriteRect}
                          iconClassName="w-3 h-3"
                        />
                      )}
                    </div>
                ))}
              </div>
            )}
            <button
              type="button"
              data-testid={`fav-atlas-${atlas.id}`}
              onClick={(e) => {
                e.stopPropagation();
                toggleFavoriteAsset('atlas', atlas.id);
              }}
              title={isFav ? t('assets.favorite.remove') : t('assets.favorite.add')}
              className={`p-1 rounded hover:bg-zinc-700 cursor-pointer transition ${
                isFav
                  ? 'text-amber-400'
                  : 'text-zinc-500 hover:text-amber-300'
              }`}
            >
              <Star className={`w-3 h-3 ${isFav ? 'fill-amber-400' : ''}`} />
            </button>
            {atlas.source === 'local' && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void (async () => {
                    const ok = await openConfirmDialog({
                      title: t('dialog.deleteAtlasTitle'),
                      message: t('assets.atlases.deleteConfirm', {
                        name: atlas.name,
                      }),
                      confirmLabel: t('common.delete'),
                      tone: 'danger',
                    });
                    if (ok) {
                      deleteSpriteAtlas(atlas.id);
                    }
                  })();
                }}
                title={t('assets.atlases.deleteTooltip')}
                className="p-1 rounded hover:bg-zinc-700 text-zinc-500 hover:text-red-400 cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        {isExpanded && (
          <div className="p-2 border-t border-zinc-800/80 bg-zinc-950/40">
            {sprites.length > 0 ? (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(94px,1fr))] gap-1.5">
                {sprites.map((sp) => renderSpriteCard(sp, atlas.id))}
              </div>
            ) : (
              <div className="text-[10px] text-zinc-500 py-2 text-center">
                {t('assets.atlases.emptySprites')}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderFontCard = (f: FontAsset) => {
    const isFav = isFavoriteAsset('font', f.id);
    const projUse = assetUsageIndex.fontProjectCount.get(f.id) ?? 0;
    const previewSample = assetFontSample.trim() || t('assets.fonts.sampleText');
    return (
      <div
        key={f.id}
        draggable
        onMouseEnter={() => {
          void ensureFontLoaded(f);
          setHoveredAssetPreview({ kind: 'font', font: f });
        }}
        onDragStart={(e) =>
          e.dataTransfer.setData(
            'application/x-uistudio-asset',
            JSON.stringify({ kind: 'font', id: f.id })
          )
        }
        onContextMenu={(e) => {
          const st = useStudioStore.getState();
          const selId = st.selectedNodeIds[0];
          const selHasText = Boolean(
            selId &&
              expanded?.nodes[selId]?.components.some(
                (c) => c.type === 'TMP_Text'
              )
          );
          openContextMenuFromEvent(
            e,
            [
              { type: 'label', text: f.name },
              {
                type: 'item',
                id: 'font-apply-sel',
                label: t('contextMenu.applyFontToSelected'),
                icon: <Type className="w-3.5 h-3.5" />,
                disabled: !selHasText,
                onSelect: () => {
                  if (selId && selHasText) {
                    st.updateNodeComponent(selId, 'TMP_Text', 'fontId', f.id);
                  }
                },
              },
              {
                type: 'item',
                id: 'font-insert-text',
                label: t('contextMenu.insertTextWithFont'),
                icon: <Plus className="w-3.5 h-3.5" />,
                onSelect: () => {
                  const newId = st.addWidgetNode('TMP_Text');
                  if (newId) {
                    useStudioStore
                      .getState()
                      .updateNodeComponent(newId, 'TMP_Text', 'fontId', f.id);
                  }
                },
              },
              { type: 'separator' },
              {
                type: 'item',
                id: 'font-fav',
                label: isFav
                  ? t('assets.favorite.remove')
                  : t('assets.favorite.add'),
                icon: <Star className="w-3.5 h-3.5" />,
                onSelect: () => toggleFavoriteAsset('font', f.id),
              },
              {
                type: 'item',
                id: 'font-copy-path',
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
            { testId: `ctx-asset-font-${f.id}` }
          );
        }}
        className="p-2.5 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-purple-500/60 space-y-1 cursor-grab"
      >
        <div className="flex items-center justify-between gap-1.5">
          <span className="text-xs font-medium text-zinc-100 flex items-center gap-1.5 truncate">
            <Type className="w-3.5 h-3.5 text-purple-400 shrink-0" />
            <span className="truncate">
              <HighlightedText text={f.name} query={activeAssetQuery} />
            </span>
          </span>
          <div className="flex items-center gap-1 shrink-0">
            {projUse > 0 && (
              <span
                title={t('assets.usage.badge', { count: projUse })}
                className="text-[9px] font-mono px-1 py-0.5 rounded bg-indigo-600/35 border border-indigo-400/40 text-indigo-200"
              >
                ×{projUse}
              </span>
            )}
            <span className="text-[9px] uppercase px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400">
              {f.format}
            </span>
            <button
              type="button"
              data-testid={`fav-font-${f.id}`}
              onClick={(e) => {
                e.stopPropagation();
                toggleFavoriteAsset('font', f.id);
              }}
              title={isFav ? t('assets.favorite.remove') : t('assets.favorite.add')}
              className={`p-1 rounded hover:bg-zinc-800 cursor-pointer transition ${
                isFav
                  ? 'text-amber-400'
                  : 'text-zinc-500 hover:text-amber-300'
              }`}
            >
              <Star className={`w-3 h-3 ${isFav ? 'fill-amber-400' : ''}`} />
            </button>
          </div>
        </div>
        <div
          className="text-sm text-zinc-300 truncate"
          style={{ fontFamily: `"${f.familyName}", sans-serif` }}
        >
          {previewSample}
        </div>
      </div>
    );
  };

  const renderAssetFolderNodes = <T,>(
    nodes: AssetFolderNode<T>[],
    subTabKey: string,
    depth: number,
    renderItems: (items: T[]) => React.ReactNode
  ): React.ReactNode =>
    nodes.map((folder) => {
      const folderKey = `${subTabKey}:${folder.id}`;
      const isOpen = isAssetFolderOpen(folderKey);
      return (
        <div key={folderKey} className="space-y-1">
          <button
            type="button"
            onClick={() => toggleAssetFolder(folderKey)}
            onContextMenu={(e) => {
              const st = useStudioStore.getState();
              openContextMenuFromEvent(
                e,
                [
                  { type: 'label', text: folder.name },
                  {
                    type: 'item',
                    id: 'afolder-toggle',
                    label: isOpen
                      ? t('contextMenu.collapseFolder')
                      : t('contextMenu.expandFolder'),
                    icon: isOpen ? (
                      <Folder className="w-3.5 h-3.5" />
                    ) : (
                      <FolderOpen className="w-3.5 h-3.5" />
                    ),
                    onSelect: () => toggleAssetFolder(folderKey),
                  },
                  {
                    type: 'item',
                    id: 'afolder-expand-all',
                    label: t('contextMenu.expandAllFolders'),
                    icon: <ChevronsUpDown className="w-3.5 h-3.5" />,
                    onSelect: () => expandAllActiveFolders(),
                  },
                  {
                    type: 'item',
                    id: 'afolder-collapse-all',
                    label: t('contextMenu.collapseAllFolders'),
                    icon: <ChevronsDownUp className="w-3.5 h-3.5" />,
                    onSelect: () => collapseAllActiveFolders(),
                  },
                  { type: 'separator' },
                  {
                    type: 'item',
                    id: 'afolder-copy-path',
                    label: t('contextMenu.copyFolderPath'),
                    icon: <Copy className="w-3.5 h-3.5" />,
                    onSelect: () => {
                      void copyTextToClipboard(folder.fullPath).then((ok) => {
                        if (ok) st.showToast(t('contextMenu.toastCopied'));
                      });
                    },
                  },
                ],
                { testId: `ctx-asset-folder-${folder.id}` }
              );
            }}
            style={{ paddingLeft: `${depth * 12 + 6}px` }}
            title={folder.fullPath}
            className="w-full flex items-center justify-between gap-1.5 pr-2 py-1.5 rounded-md bg-zinc-900/70 hover:bg-zinc-800/90 border border-zinc-800/80 text-left cursor-pointer transition"
          >
            <div className="flex items-center gap-1.5 min-w-0">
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
            </div>
            <span className="text-[9px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 font-mono shrink-0">
              {folder.totalCount}
            </span>
          </button>

          {isOpen && (
            <div
              className="space-y-1.5"
              style={{ paddingLeft: `${depth > 0 ? 8 : 4}px` }}
            >
              {folder.subfolders.length > 0 &&
                renderAssetFolderNodes(
                  folder.subfolders,
                  subTabKey,
                  depth + 1,
                  renderItems
                )}
              {folder.items.length > 0 && renderItems(folder.items)}
            </div>
          )}
        </div>
      );
    });

  return (
    <aside
      style={{ width: `${leftPanelWidth}px` }}
      className="bg-[#1c1d23] flex flex-col shrink-0 overflow-hidden"
    >
      {/* Tabs */}
      <div className="grid grid-cols-4 border-b border-zinc-800 bg-[#18191e] text-[10.5px] font-medium shrink-0">
        {(
          [
            { id: 'features', label: t('sidebar.tab.features') },
            { id: 'hierarchy', label: t('sidebar.tab.hierarchy') },
            { id: 'assets', label: t('sidebar.tab.assets') },
            { id: 'comments', label: t('sidebar.tab.comments') },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            data-testid={`left-tab-${tab.id}`}
            onClick={() => setLeftTab(tab.id)}
            onContextMenu={(e) => {
              const st = useStudioStore.getState();
              openContextMenuFromEvent(
                e,
                [
                  {
                    type: 'item',
                    id: `ltab-open-${tab.id}`,
                    label: t('contextMenu.switchToTab', { tab: tab.label }),
                    checked: leftTab === tab.id,
                    onSelect: () => setLeftTab(tab.id),
                  },
                  ...(tab.id === 'hierarchy'
                    ? [
                        { type: 'separator' as const },
                        {
                          type: 'item' as const,
                          id: 'ltab-find-hierarchy',
                          label: t('shortcuts.findHierarchy'),
                          icon: <Search className="w-3.5 h-3.5" />,
                          shortcut: 'Mod+F',
                          onSelect: () => st.triggerHierarchySearchFocus(),
                        },
                        ...(editorHiddenCount > 0
                          ? [
                              {
                                type: 'item' as const,
                                id: 'ltab-unhide-all',
                                label: t('contextMenu.unhideAllCount', {
                                  count: editorHiddenCount,
                                }),
                                icon: <Eye className="w-3.5 h-3.5" />,
                                onSelect: () => st.unhideAllEditorNodes(),
                              },
                            ]
                          : []),
                      ]
                    : []),
                  ...(tab.id === 'assets'
                    ? [
                        { type: 'separator' as const },
                        {
                          type: 'item' as const,
                          id: 'ltab-toggle-folders',
                          label: t('contextMenu.toggleFolderView'),
                          checked: groupAssetsByFolder,
                          onSelect: () => toggleGroupAssetsByFolder(),
                        },
                      ]
                    : []),
                  ...(tab.id === 'comments'
                    ? [
                        { type: 'separator' as const },
                        {
                          type: 'item' as const,
                          id: 'ltab-toggle-comments',
                          label: t('topBar.toggleCommentsTooltip'),
                          checked: st.showComments,
                          onSelect: () => st.setShowComments(!st.showComments),
                        },
                        {
                          type: 'item' as const,
                          id: 'ltab-toggle-resolved',
                          label: t('contextMenu.showResolvedPins'),
                          checked: st.showResolvedComments,
                          onSelect: () =>
                            st.setShowResolvedComments(!st.showResolvedComments),
                        },
                      ]
                    : []),
                  { type: 'separator' },
                  {
                    type: 'item',
                    id: 'ltab-reset-width',
                    label: t('contextMenu.resetPanelWidth'),
                    icon: <RotateCcw className="w-3.5 h-3.5" />,
                    onSelect: () => st.setLeftPanelWidth(292),
                  },
                  {
                    type: 'item',
                    id: 'ltab-hide-sidebar',
                    label: t('contextMenu.hideSidebar'),
                    icon: <PanelLeftClose className="w-3.5 h-3.5" />,
                    shortcut: 'Mod+B',
                    onSelect: () => st.setShowLeftSidebar(false),
                  },
                ],
                { testId: `ctx-left-tab-${tab.id}` }
              );
            }}
            className={`py-2.5 px-1 text-center border-b-2 transition cursor-pointer flex items-center justify-center gap-1 min-w-0 ${
              leftTab === tab.id
                ? 'border-blue-500 text-zinc-100 bg-[#1c1d23]'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <span className="truncate">{tab.label}</span>
            {tab.id === 'comments' && totalProjectOpenComments > 0 && (
              <span className="px-1 py-0.2 rounded-full bg-sky-500/25 text-sky-200 text-[9px] font-bold shrink-0">
                {totalProjectOpenComments > 99 ? '99+' : totalProjectOpenComments}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* TAB 1: FEATURES -> SCREENS & POPUPS (+ ALTERNATIVES / STATES) */}
      {leftTab === 'features' && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="flex items-center justify-between px-3 py-2 border-b border-zinc-800/80 shrink-0 gap-1.5">
            <span className="text-[11px] font-semibold uppercase text-zinc-400 truncate">
              {t('sidebar.featuresAndScreens')}
            </span>
            <div className="flex items-center gap-1 shrink-0">
              {screensWithAlternatives.length > 0 && (
                <button
                  type="button"
                  data-testid="toggle-all-screen-alts-btn"
                  onClick={toggleAllScreenAltsCollapsed}
                  title={
                    allScreenAltsCollapsed
                      ? t('sidebar.expandAllAlternativesTooltip')
                      : t('sidebar.collapseAllAlternativesTooltip')
                  }
                  className="p-1 rounded bg-zinc-800/80 hover:bg-zinc-700 text-zinc-400 hover:text-zinc-100 cursor-pointer transition"
                >
                  {allScreenAltsCollapsed ? (
                    <ChevronsUpDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronsDownUp className="w-3.5 h-3.5" />
                  )}
                </button>
              )}
              <button
                type="button"
                data-testid="add-feature-btn"
                onClick={() => void handleCreateFeature()}
                title={t('sidebar.addFeatureTooltip')}
                className="flex items-center gap-1 px-2 py-0.5 rounded bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 text-[11px] font-medium cursor-pointer"
              >
                <FolderPlus className="w-3 h-3" />
                {t('common.feature')}
              </button>
            </div>
          </div>

          {isMultiSelectingScreens && (
            <div
              data-testid="screens-multiselect-bar"
              className="flex items-center justify-between gap-2 px-3 py-1.5 bg-blue-950/50 border-b border-blue-500/35 shrink-0"
            >
              <span className="text-[11px] font-semibold text-blue-200 truncate">
                {t('sidebar.selectedCount', { count: selectedScreenIds.length })}
              </span>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  data-testid="screens-multiselect-clear-btn"
                  onClick={() => clearMultiScreenSelection()}
                  title={t('sidebar.clearSelectionTooltip')}
                  className="p-1 rounded hover:bg-zinc-800 text-zinc-300 hover:text-white cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  data-testid="screens-multiselect-delete-btn"
                  onClick={() => {
                    void confirmAndDeleteScreens(selectedScreenIds, t);
                  }}
                  className="flex items-center gap-1 px-2 py-0.5 rounded bg-red-600/80 hover:bg-red-500 text-white text-[10.5px] font-semibold cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  {t('sidebar.deleteSelectedButton', {
                    count: selectedScreenIds.length,
                  })}
                </button>
              </div>
            </div>
          )}

          <div
            ref={featuresListRef}
            data-testid="features-screens-list"
            tabIndex={-1}
            onFocus={() => setScreenSelectionFocused(true)}
            onContextMenu={(e) => {
              openContextMenuFromEvent(
                e,
                [
                  {
                    type: 'item',
                    id: 'featlist-new-feature',
                    label: t('contextMenu.newFeature'),
                    icon: <FolderPlus className="w-3.5 h-3.5" />,
                    onSelect: () => void handleCreateFeature(),
                  },
                  ...(screensWithAlternatives.length > 0
                    ? [
                        { type: 'separator' as const },
                        {
                          type: 'item' as const,
                          id: 'featlist-toggle-all-alts',
                          label: allScreenAltsCollapsed
                            ? t('sidebar.expandAllAlternativesTooltip')
                            : t('sidebar.collapseAllAlternativesTooltip'),
                          icon: allScreenAltsCollapsed ? (
                            <ChevronsUpDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronsDownUp className="w-3.5 h-3.5" />
                          ),
                          onSelect: () => toggleAllScreenAltsCollapsed(),
                        },
                      ]
                    : []),
                ],
                { testId: 'ctx-features-empty' }
              );
            }}
            className="flex-1 min-h-0 overflow-y-auto p-2 space-y-3 focus:outline-none"
          >
            {project.featureOrder.map((featId) => {
              const feat = project.features[featId];
              if (!feat) return null;
              const isFeatCollapsed = Boolean(collapsedFeatures[feat.id]);
              return (
                <div
                  key={feat.id}
                  className="rounded-lg bg-zinc-900/60 border border-zinc-800/90 overflow-hidden"
                >
                  <div
                    onClick={() =>
                      setCollapsedFeatures((prev) => ({
                        ...prev,
                        [feat.id]: !prev[feat.id],
                      }))
                    }
                    onContextMenu={(e) => {
                      const st = useStudioStore.getState();
                      openContextMenuFromEvent(
                        e,
                        [
                          { type: 'label', text: feat.name },
                          {
                            type: 'item',
                            id: 'feat-new-screen',
                            label: t('contextMenu.newScreen'),
                            icon: <Smartphone className="w-3.5 h-3.5" />,
                            onSelect: () => void handleCreateScreen(feat.id, 'screen'),
                          },
                          {
                            type: 'item',
                            id: 'feat-new-popup',
                            label: t('contextMenu.newPopup'),
                            icon: <SquareStack className="w-3.5 h-3.5" />,
                            onSelect: () => void handleCreateScreen(feat.id, 'popup'),
                          },
                          {
                            type: 'item',
                            id: 'feat-import-prefab',
                            label: t('sidebar.importUnityPrefabTooltip'),
                            icon: <Link2 className="w-3.5 h-3.5" />,
                            onSelect: () =>
                              openImportUnityPrefabModal({ featureId: feat.id }),
                          },
                          { type: 'separator' },
                          {
                            type: 'item',
                            id: 'feat-rename',
                            label: t('contextMenu.renameFeature'),
                            icon: <Pencil className="w-3.5 h-3.5" />,
                            onSelect: () => {
                              void (async () => {
                                const next = await openPromptDialog({
                                  title: t('contextMenu.renameFeature'),
                                  message: t('sidebar.featureNamePrompt'),
                                  defaultValue: feat.name,
                                  confirmLabel: t('common.rename'),
                                });
                                if (next?.trim()) {
                                  useStudioStore
                                    .getState()
                                    .renameFeature(feat.id, next.trim());
                                }
                              })();
                            },
                          },
                          {
                            type: 'item',
                            id: 'feat-export',
                            label: t('contextMenu.exportFeature'),
                            icon: <Download className="w-3.5 h-3.5" />,
                            onSelect: () => openExportModalForFeatures([feat.id]),
                          },
                          {
                            type: 'item',
                            id: 'feat-export-flow-image',
                            label: t('contextMenu.exportFeatureFlowAsImage'),
                            icon: <ImageIcon className="w-3.5 h-3.5" />,
                            onSelect: () =>
                              useStudioStore.getState().openExportImageModal({
                                kind: 'flow',
                                featureId: feat.id,
                                flowViewMode: useStudioStore.getState().flowViewMode,
                              }),
                          },
                          {
                            type: 'item',
                            id: 'feat-filter-flow',
                            label: t('contextMenu.filterInFlow'),
                            icon: <GitBranch className="w-3.5 h-3.5" />,
                            onSelect: () => {
                              st.setFlowFilterFeatureId(feat.id);
                              st.setMode('flow');
                            },
                          },
                          {
                            type: 'item',
                            id: 'feat-toggle-collapse',
                            label: isFeatCollapsed
                              ? t('contextMenu.expandFeature')
                              : t('contextMenu.collapseFeature'),
                            icon: isFeatCollapsed ? (
                              <ChevronRight className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            ),
                            onSelect: () =>
                              setCollapsedFeatures((prev) => ({
                                ...prev,
                                [feat.id]: !prev[feat.id],
                              })),
                          },
                          ...(project.featureOrder.length > 1
                            ? [
                                { type: 'separator' as const },
                                {
                                  type: 'item' as const,
                                  id: 'feat-delete',
                                  label: t('contextMenu.delete'),
                                  icon: <Trash2 className="w-3.5 h-3.5" />,
                                  danger: true,
                                  onSelect: () => {
                                    void (async () => {
                                      const ok = await openConfirmDialog({
                                        title: t('dialog.deleteFeatureTitle'),
                                        message: t('sidebar.deleteFeatureConfirm', {
                                          name: feat.name,
                                        }),
                                        confirmLabel: t('common.delete'),
                                        tone: 'danger',
                                      });
                                      if (ok) deleteFeature(feat.id);
                                    })();
                                  },
                                },
                              ]
                            : []),
                        ],
                        { testId: `ctx-feature-${feat.id}` }
                      );
                    }}
                    className={`flex items-center justify-between px-2 py-2 bg-zinc-900/90 cursor-pointer select-none hover:bg-zinc-800/70 transition ${
                      isFeatCollapsed ? '' : 'border-b border-zinc-800/70'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="w-4 h-4 flex items-center justify-center text-zinc-400 shrink-0">
                        {isFeatCollapsed ? (
                          <ChevronRight className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </span>
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: feat.color }}
                      />
                      <span className="text-xs font-semibold text-zinc-100 truncate">
                        {feat.name}
                      </span>
                      <span className="text-[10px] px-1.5 py-0.2 rounded bg-zinc-800 text-zinc-400 shrink-0">
                        {feat.screenIds.length}
                      </span>
                    </div>
                    <div
                      className="flex items-center gap-1 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => void handleCreateScreen(feat.id, 'screen')}
                        title={t('sidebar.addFullscreenScreenTooltip')}
                        className="p-1 rounded hover:bg-zinc-700 text-blue-300 cursor-pointer"
                      >
                        <Smartphone className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCreateScreen(feat.id, 'popup')}
                        title={t('sidebar.addOverlayPopupTooltip')}
                        className="p-1 rounded hover:bg-zinc-700 text-amber-300 cursor-pointer"
                      >
                        <SquareStack className="w-3.5 h-3.5" />
                      </button>
                      <button
                        data-testid={`import-unity-prefab-feature-${feat.id}`}
                        onClick={() =>
                          openImportUnityPrefabModal({ featureId: feat.id })
                        }
                        title={t('sidebar.importUnityPrefabTooltip')}
                        className="p-1 rounded hover:bg-zinc-700 text-cyan-300 cursor-pointer"
                      >
                        <Link2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => openExportModalForFeatures([feat.id])}
                        title={t('sidebar.exportOnlyFeatureTooltip', {
                          name: feat.name,
                        })}
                        className="p-1 rounded hover:bg-zinc-700 text-emerald-300 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                      {project.featureOrder.length > 1 && (
                        <button
                          onClick={() => {
                            void (async () => {
                              const ok = await openConfirmDialog({
                                title: t('dialog.deleteFeatureTitle'),
                                message: t('sidebar.deleteFeatureConfirm', {
                                  name: feat.name,
                                }),
                                confirmLabel: t('common.delete'),
                                tone: 'danger',
                              });
                              if (ok) {
                                deleteFeature(feat.id);
                              }
                            })();
                          }}
                          title={t('sidebar.deleteFeatureTooltip')}
                          className="p-1 rounded hover:bg-zinc-700 text-zinc-500 hover:text-red-400 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  {!isFeatCollapsed && (
                  <div className="p-1.5 space-y-1">
                    {feat.screenIds.map((sid) => {
                      const sc = project.screens[sid];
                      if (!sc) return null;
                      const isActiveDefault =
                        !editingPrefabId &&
                        activeScreenId === sc.id &&
                        !activeAlternativeId;
                      const isMultiSelected = selectedScreenIdSet.has(sc.id);
                      const altOrder =
                        sc.alternativeOrder ??
                        Object.keys(sc.alternatives ?? {});
                      const altList = altOrder
                        .map((aid) => sc.alternatives?.[aid])
                        .filter((a): a is NonNullable<typeof a> => Boolean(a));
                      const isAltsCollapsed = isScreenAltsCollapsed(sc.id);
                      const hasActiveAltInside =
                        !editingPrefabId &&
                        activeScreenId === sc.id &&
                        Boolean(activeAlternativeId) &&
                        altList.some((a) => a.id === activeAlternativeId);
                      const screenOpenComments = countOpenComments(sc);

                      return (
                        <div key={sc.id} className="space-y-0.5">
                          <div
                            data-testid={`sidebar-screen-item-${sc.id}`}
                            data-selected={isMultiSelected ? 'true' : 'false'}
                            onClick={(e) => {
                              featuresListRef.current?.focus({ preventScroll: true });
                              if (e.shiftKey) {
                                e.preventDefault();
                                selectScreenRange(visibleOrderedScreenIds, sc.id);
                              } else if (e.ctrlKey || e.metaKey) {
                                e.preventDefault();
                                toggleScreenSelection(sc.id);
                              } else {
                                selectScreen(sc.id, null);
                                setScreenSelectionFocused(true);
                              }
                            }}
                            onContextMenu={(e) => {
                              const st = useStudioStore.getState();
                              const isMultiTarget =
                                st.selectedScreenIds.length > 1 &&
                                st.selectedScreenIds.includes(sc.id);
                              const otherFeatures = project.featureOrder
                                .map((fid) => project.features[fid])
                                .filter((f): f is NonNullable<typeof f> =>
                                  Boolean(f && f.id !== sc.featureId)
                                );

                              if (isMultiTarget) {
                                const multiIds = [...st.selectedScreenIds];
                                const allFeatures = project.featureOrder
                                  .map((fid) => project.features[fid])
                                  .filter((f): f is NonNullable<typeof f> => Boolean(f));
                                openContextMenuFromEvent(
                                  e,
                                  [
                                    {
                                      type: 'label',
                                      text: t('contextMenu.selectedScreensCount', {
                                        count: multiIds.length,
                                      }),
                                    },
                                    ...(allFeatures.length > 1
                                      ? [
                                          {
                                            type: 'submenu' as const,
                                            id: 'multi-scr-move',
                                            label: t('contextMenu.moveCountToFeature', {
                                              count: multiIds.length,
                                            }),
                                            icon: <FolderInput className="w-3.5 h-3.5" />,
                                            items: allFeatures.map((targetFeat) => ({
                                              type: 'item' as const,
                                              id: `multi-move-${targetFeat.id}`,
                                              label: targetFeat.name,
                                              onSelect: () => {
                                                for (const id of multiIds) {
                                                  st.moveScreenToFeature(id, targetFeat.id);
                                                }
                                              },
                                            })),
                                          },
                                        ]
                                      : []),
                                    {
                                      type: 'item',
                                      id: 'multi-scr-clear',
                                      label: t('contextMenu.clearSelection'),
                                      icon: <X className="w-3.5 h-3.5" />,
                                      onSelect: () => clearMultiScreenSelection(),
                                    },
                                    { type: 'separator' },
                                    {
                                      type: 'item',
                                      id: 'multi-scr-delete',
                                      label: t('contextMenu.deleteCount', {
                                        count: multiIds.length,
                                      }),
                                      icon: <Trash2 className="w-3.5 h-3.5" />,
                                      danger: true,
                                      onSelect: () =>
                                        void confirmAndDeleteScreens(multiIds, t),
                                    },
                                  ],
                                  { testId: 'ctx-screens-multi' }
                                );
                                return;
                              }

                              const isEntry = feat.entryScreenId === sc.id;
                              const link = sc.unityPrefabLink;
                              openContextMenuFromEvent(
                                e,
                                [
                                  { type: 'label', text: sc.name },
                                  ...(!isActiveDefault
                                    ? [
                                        {
                                          type: 'item' as const,
                                          id: 'scr-open-design',
                                          label: t('contextMenu.openInDesign'),
                                          icon: <Pencil className="w-3.5 h-3.5" />,
                                          onSelect: () => selectScreen(sc.id, null),
                                        },
                                      ]
                                    : []),
                                  {
                                    type: 'item',
                                    id: 'scr-open-flow',
                                    label: t('contextMenu.openInFlow'),
                                    icon: <GitBranch className="w-3.5 h-3.5" />,
                                    onSelect: () => {
                                      st.setSelectedScreenIds([sc.id], { focus: true });
                                      st.setMode('flow');
                                    },
                                  },
                                  {
                                    type: 'item',
                                    id: 'scr-test-play',
                                    label: t('contextMenu.testInPlay'),
                                    icon: <Play className="w-3.5 h-3.5" />,
                                    onSelect: () => st.startPlayFromScreen(sc.id, null),
                                  },
                                  { type: 'separator' },
                                  ...(sc.kind === 'screen'
                                    ? [
                                        {
                                          type: 'item' as const,
                                          id: 'scr-set-entry',
                                          label: isEntry
                                            ? t('contextMenu.isEntryScreen')
                                            : t('contextMenu.setEntryScreen'),
                                          icon: <Star className="w-3.5 h-3.5" />,
                                          checked: isEntry,
                                          disabled: isEntry,
                                          onSelect: () => {
                                            st.setFeatureEntryScreen(feat.id, sc.id);
                                            st.showToast(
                                              t('contextMenu.toastEntryScreenSet', {
                                                name: sc.name,
                                              })
                                            );
                                          },
                                        },
                                      ]
                                    : []),
                                  {
                                    type: 'item',
                                    id: 'scr-add-alt',
                                    label: t('contextMenu.addAlternative'),
                                    icon: <Plus className="w-3.5 h-3.5" />,
                                    onSelect: () => void handleQuickAddAlternative(sc.id),
                                  },
                                  {
                                    type: 'item',
                                    id: 'scr-rename',
                                    label:
                                      sc.kind === 'popup'
                                        ? t('contextMenu.renamePopup')
                                        : t('contextMenu.renameScreen'),
                                    icon: <Pencil className="w-3.5 h-3.5" />,
                                    onSelect: () => {
                                      void (async () => {
                                        const next = await openPromptDialog({
                                          title: t('contextMenu.rename'),
                                          message: t('contextMenu.rename'),
                                          defaultValue: sc.name,
                                          confirmLabel: t('common.rename'),
                                        });
                                        if (next?.trim()) {
                                          useStudioStore
                                            .getState()
                                            .renameScreen(sc.id, next.trim());
                                        }
                                      })();
                                    },
                                  },
                                  {
                                    type: 'item',
                                    id: 'scr-duplicate',
                                    label:
                                      sc.kind === 'popup'
                                        ? t('contextMenu.duplicatePopup')
                                        : t('contextMenu.duplicateScreen'),
                                    icon: <Copy className="w-3.5 h-3.5" />,
                                    onSelect: () => st.duplicateScreen(sc.id),
                                  },
                                  {
                                    type: 'item',
                                    id: 'scr-toggle-kind',
                                    label:
                                      sc.kind === 'popup'
                                        ? t('contextMenu.convertToScreen')
                                        : t('contextMenu.convertToPopup'),
                                    icon:
                                      sc.kind === 'popup' ? (
                                        <Smartphone className="w-3.5 h-3.5" />
                                      ) : (
                                        <SquareStack className="w-3.5 h-3.5" />
                                      ),
                                    onSelect: () =>
                                      st.setScreenKind(
                                        sc.id,
                                        sc.kind === 'popup' ? 'screen' : 'popup'
                                      ),
                                  },
                                  ...(otherFeatures.length > 0
                                    ? [
                                        {
                                          type: 'submenu' as const,
                                          id: 'scr-move-feature',
                                          label: t('contextMenu.moveToFeature'),
                                          icon: <FolderInput className="w-3.5 h-3.5" />,
                                          items: otherFeatures.map((targetFeat) => ({
                                            type: 'item' as const,
                                            id: `move-scr-${targetFeat.id}`,
                                            label: targetFeat.name,
                                            onSelect: () =>
                                              st.moveScreenToFeature(sc.id, targetFeat.id),
                                          })),
                                        },
                                      ]
                                    : []),
                                  ...(link
                                    ? [
                                        {
                                          type: 'submenu' as const,
                                          id: 'scr-unity-link',
                                          label: t('contextMenu.unityPrefabLink'),
                                          icon: <Link2 className="w-3.5 h-3.5" />,
                                          items: [
                                            {
                                              type: 'item' as const,
                                              id: 'scr-link-mode',
                                              label:
                                                link.mode === 'direct'
                                                  ? t('inspector.switchToVariant')
                                                  : t('inspector.switchToDirect'),
                                              danger: link.mode !== 'direct',
                                              onSelect: () => {
                                                if (link.mode === 'direct') {
                                                  st.setScreenUnityPrefabLinkMode(
                                                    sc.id,
                                                    'variant'
                                                  );
                                                } else {
                                                  void (async () => {
                                                    const ok = await openConfirmDialog({
                                                      title: t('dialog.switchToDirectTitle'),
                                                      message: t(
                                                        'inspector.switchToDirectConfirm',
                                                        {
                                                          screenName: sc.name,
                                                          asset:
                                                            link.unityAssetPath ??
                                                            link.sourcePrefabName,
                                                          guid: link.unityPrefabGuid,
                                                        }
                                                      ),
                                                      confirmLabel: t(
                                                        'inspector.switchToDirect'
                                                      ),
                                                      tone: 'danger',
                                                    });
                                                    if (ok) {
                                                      useStudioStore
                                                        .getState()
                                                        .setScreenUnityPrefabLinkMode(
                                                          sc.id,
                                                          'direct'
                                                        );
                                                    }
                                                  })();
                                                }
                                              },
                                            },
                                            {
                                              type: 'item' as const,
                                              id: 'scr-link-revert',
                                              label: t('inspector.revertAllChanges'),
                                              icon: <RotateCcw className="w-3.5 h-3.5" />,
                                              onSelect: () => {
                                                void (async () => {
                                                  const ok = await openConfirmDialog({
                                                    title: t('dialog.revertUnityPrefabTitle'),
                                                    message: t(
                                                      'inspector.revertUnityPrefabConfirm',
                                                      {
                                                        screenName: sc.name,
                                                        asset:
                                                          link.unityAssetPath ??
                                                          link.sourcePrefabName,
                                                      }
                                                    ),
                                                    confirmLabel: t(
                                                      'inspector.revertAllChanges'
                                                    ),
                                                    tone: 'warning',
                                                  });
                                                  if (ok) {
                                                    await useStudioStore
                                                      .getState()
                                                      .revertScreenFromUnityPrefab(
                                                        sc.id,
                                                        null
                                                      );
                                                  }
                                                })();
                                              },
                                            },
                                            ...(link.unityAssetPath
                                              ? [
                                                  {
                                                    type: 'item' as const,
                                                    id: 'scr-link-copy-path',
                                                    label: t('contextMenu.copyAssetPath'),
                                                    icon: <Copy className="w-3.5 h-3.5" />,
                                                    onSelect: () => {
                                                      void copyTextToClipboard(
                                                        link.unityAssetPath!
                                                      ).then((ok) => {
                                                        if (ok)
                                                          st.showToast(
                                                            t('contextMenu.toastCopied')
                                                          );
                                                      });
                                                    },
                                                  },
                                                ]
                                              : []),
                                            {
                                              type: 'item' as const,
                                              id: 'scr-link-copy-guid',
                                              label: t('contextMenu.copyGuid'),
                                              icon: <Copy className="w-3.5 h-3.5" />,
                                              onSelect: () => {
                                                void copyTextToClipboard(
                                                  link.unityPrefabGuid
                                                ).then((ok) => {
                                                  if (ok)
                                                    st.showToast(
                                                      t('contextMenu.toastCopied')
                                                    );
                                                });
                                              },
                                            },
                                            { type: 'separator' as const },
                                            {
                                              type: 'item' as const,
                                              id: 'scr-link-unlink',
                                              label: t('inspector.unlink'),
                                              icon: <Unlink className="w-3.5 h-3.5" />,
                                              danger: true,
                                              onSelect: () => {
                                                void (async () => {
                                                  const ok = await openConfirmDialog({
                                                    title: t('dialog.unlinkPrefabTitle'),
                                                    message: t('inspector.unlinkConfirm', {
                                                      screenName: sc.name,
                                                    }),
                                                    confirmLabel: t('inspector.unlink'),
                                                    tone: 'warning',
                                                  });
                                                  if (ok) {
                                                    useStudioStore
                                                      .getState()
                                                      .unlinkScreenFromUnityPrefab(sc.id);
                                                  }
                                                })();
                                              },
                                            },
                                          ],
                                        },
                                      ]
                                    : []),
                                  ...(altList.length > 0
                                    ? [
                                        {
                                          type: 'item' as const,
                                          id: 'scr-toggle-alts',
                                          label: isAltsCollapsed
                                            ? t('contextMenu.expandAlternatives')
                                            : t('contextMenu.collapseAlternatives'),
                                          onSelect: () => toggleScreenAltsCollapsed(sc.id),
                                        },
                                      ]
                                    : []),
                                  { type: 'separator' },
                                  {
                                    type: 'item',
                                    id: 'scr-export-image',
                                    label: t('contextMenu.exportAsImage'),
                                    icon: <ImageIcon className="w-3.5 h-3.5" />,
                                    onSelect: () =>
                                      st.openExportImageModal({
                                        kind: 'screen',
                                        screenId: sc.id,
                                        alternativeId: null,
                                      }),
                                  },
                                  { type: 'separator' },
                                  {
                                    type: 'item',
                                    id: 'scr-delete',
                                    label: t('contextMenu.delete'),
                                    icon: <Trash2 className="w-3.5 h-3.5" />,
                                    danger: true,
                                    onSelect: () =>
                                      void confirmAndDeleteScreens([sc.id], t),
                                  },
                                ],
                                { testId: `ctx-sidebar-screen-${sc.id}` }
                              );
                            }}
                            className={`group flex items-center justify-between gap-1 px-1.5 py-1.5 rounded text-xs cursor-pointer select-none border ${
                              isMultiSelectingScreens && isMultiSelected
                                ? 'bg-blue-600/25 text-white border-blue-400/70'
                                : isActiveDefault
                                  ? 'bg-blue-600/25 text-white border-blue-500/40'
                                  : activeScreenId === sc.id && !editingPrefabId
                                    ? 'bg-zinc-800/90 text-zinc-100 border-transparent'
                                    : 'hover:bg-zinc-800 text-zinc-300 border-transparent'
                            }`}
                          >
                            <div className="flex items-center gap-1 min-w-0">
                              <input
                                type="checkbox"
                                data-testid={`sidebar-screen-checkbox-${sc.id}`}
                                checked={isMultiSelected}
                                onClick={(e) => {
                                  e.stopPropagation();
                                }}
                                onChange={() => {
                                  toggleScreenSelection(sc.id);
                                  featuresListRef.current?.focus({ preventScroll: true });
                                }}
                                title={t('sidebar.selectScreenCheckboxTooltip')}
                                className={`w-3 h-3 accent-blue-500 cursor-pointer shrink-0 transition ${
                                  isMultiSelectingScreens
                                    ? 'opacity-100'
                                    : 'opacity-0 group-hover:opacity-100 focus:opacity-100'
                                }`}
                              />
                              {altList.length > 0 && (
                                <button
                                  type="button"
                                  data-testid={`toggle-screen-alts-${sc.id}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleScreenAltsCollapsed(sc.id);
                                  }}
                                  title={
                                    isAltsCollapsed
                                      ? t('sidebar.expandAlternativesTooltip', {
                                          count: altList.length,
                                        })
                                      : t('sidebar.collapseAlternativesTooltip', {
                                          count: altList.length,
                                        })
                                  }
                                  className={`inline-flex items-center gap-0.5 px-1 py-0.5 rounded text-[9px] font-semibold cursor-pointer shrink-0 transition ${
                                    hasActiveAltInside && isAltsCollapsed
                                      ? 'bg-purple-500/30 border border-purple-400/60 text-purple-200'
                                      : isAltsCollapsed
                                        ? 'bg-zinc-800/90 hover:bg-zinc-700 text-zinc-300'
                                        : 'bg-zinc-800/60 hover:bg-zinc-700 text-zinc-400 hover:text-zinc-100'
                                  }`}
                                >
                                  {isAltsCollapsed ? (
                                    <ChevronRight className="w-2.5 h-2.5" />
                                  ) : (
                                    <ChevronDown className="w-2.5 h-2.5" />
                                  )}
                                  <span>{altList.length}</span>
                                </button>
                              )}
                              {sc.kind === 'screen' ? (
                                <Smartphone className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                              ) : (
                                <SquareStack className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                              )}
                              <span className="truncate" title={sc.name}>
                                {sc.name}
                              </span>
                              {sc.unityPrefabLink?.mode === 'direct' && (
                                <span
                                  title={t('sidebar.directPrefabTooltip', {
                                    asset:
                                      sc.unityPrefabLink.unityAssetPath ??
                                      sc.unityPrefabLink.sourcePrefabName,
                                    guid: sc.unityPrefabLink.unityPrefabGuid,
                                  })}
                                  className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded bg-red-500/20 border border-red-500/40 text-[8px] font-bold uppercase text-red-300 shrink-0"
                                >
                                  <AlertTriangle className="w-2.5 h-2.5" />
                                  {t('common.direct')}
                                </span>
                              )}
                              {sc.unityPrefabLink?.mode === 'variant' && (
                                <span
                                  title={t('sidebar.variantPrefabTooltip', {
                                    asset:
                                      sc.unityPrefabLink.unityAssetPath ??
                                      sc.unityPrefabLink.sourcePrefabName,
                                    guid: sc.unityPrefabLink.unityPrefabGuid,
                                  })}
                                  className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded bg-cyan-500/20 border border-cyan-500/40 text-[8px] font-bold uppercase text-cyan-300 shrink-0"
                                >
                                  <GitBranch className="w-2.5 h-2.5" />
                                  {t('common.variant')}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              {screenOpenComments > 0 && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    selectScreen(sc.id, null);
                                    setLeftTab('comments');
                                    setShowComments(true);
                                  }}
                                  title={t('comments.openCountTooltip', {
                                    count: screenOpenComments,
                                  })}
                                  className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded bg-sky-500/20 hover:bg-sky-500/35 text-sky-300 text-[9px] font-semibold cursor-pointer"
                                >
                                  <MessageSquare className="w-2.5 h-2.5" />
                                  {screenOpenComments}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleQuickAddAlternative(sc.id);
                                }}
                                title={t('sidebar.addAlternativeTooltip')}
                                className="opacity-0 group-hover:opacity-100 px-1 py-0.5 rounded bg-zinc-700/80 hover:bg-purple-600 text-[9px] font-medium text-zinc-100 cursor-pointer"
                              >
                                {t('sidebar.altShortButton')}
                              </button>
                              <span
                                className={`text-[9px] px-1 rounded uppercase font-semibold ${
                                  sc.kind === 'screen'
                                    ? 'bg-blue-500/15 text-blue-300'
                                    : 'bg-amber-500/15 text-amber-300'
                                }`}
                              >
                                {sc.kind === 'screen'
                                  ? t('common.screen')
                                  : t('common.popup')}
                              </span>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void (async () => {
                                    const ok = await openConfirmDialog({
                                      title:
                                        sc.kind === 'screen'
                                          ? t('dialog.deleteScreenTitle')
                                          : t('dialog.deletePopupTitle'),
                                      message: t('sidebar.deleteScreenConfirm', {
                                        name: sc.name,
                                      }),
                                      confirmLabel: t('common.delete'),
                                      tone: 'danger',
                                    });
                                    if (ok) {
                                      deleteScreen(sc.id);
                                    }
                                  })();
                                }}
                                className="opacity-0 group-hover:opacity-100 p-0.5 text-zinc-500 hover:text-red-400 cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>

                          {/* Nested Alternatives / States list */}
                          {altList.length > 0 && !isAltsCollapsed && (
                            <div
                              data-testid={`screen-alts-list-${sc.id}`}
                              className="ml-4 pl-2 border-l border-zinc-800 space-y-0.5 py-0.5"
                            >
                              {altList.map((alt) => {
                                const isAltActive =
                                  !editingPrefabId &&
                                  activeScreenId === sc.id &&
                                  activeAlternativeId === alt.id;
                                const isState = alt.kind === 'state';
                                const altOpenComments = countOpenComments(sc, alt.id);
                                return (
                                  <div
                                    key={alt.id}
                                    onClick={() => selectScreen(sc.id, alt.id)}
                                    onContextMenu={(e) => {
                                      const st = useStudioStore.getState();
                                      openContextMenuFromEvent(
                                        e,
                                        [
                                          { type: 'label', text: alt.name },
                                          {
                                            type: 'item',
                                            id: 'sb-alt-open',
                                            label: t('contextMenu.selectVariant'),
                                            icon: <Eye className="w-3.5 h-3.5" />,
                                            onSelect: () => selectScreen(sc.id, alt.id),
                                          },
                                          {
                                            type: 'item',
                                            id: 'sb-alt-rename',
                                            label: t('contextMenu.rename'),
                                            icon: <Pencil className="w-3.5 h-3.5" />,
                                            onSelect: () => {
                                              void (async () => {
                                                const next = await openPromptDialog({
                                                  title: t('dialog.renameAlternativeTitle'),
                                                  message: t('viewport.renamePrompt'),
                                                  defaultValue: alt.name,
                                                  confirmLabel: t('common.rename'),
                                                });
                                                if (next?.trim()) {
                                                  st.renameScreenAlternative(
                                                    sc.id,
                                                    alt.id,
                                                    next.trim()
                                                  );
                                                }
                                              })();
                                            },
                                          },
                                          {
                                            type: 'item',
                                            id: 'sb-alt-dup',
                                            label: t('contextMenu.duplicate'),
                                            icon: <Copy className="w-3.5 h-3.5" />,
                                            onSelect: () =>
                                              st.duplicateScreenAlternative(sc.id, alt.id),
                                          },
                                          {
                                            type: 'submenu',
                                            id: 'sb-alt-kind',
                                            label: t('contextMenu.convertKind'),
                                            icon: <GitBranch className="w-3.5 h-3.5" />,
                                            items: [
                                              ...(alt.kind !== 'state'
                                                ? [
                                                    {
                                                      type: 'item' as const,
                                                      id: 'sb-alt-to-state',
                                                      label: t('contextMenu.switchKindToState'),
                                                      icon: <Activity className="w-3.5 h-3.5 text-cyan-400" />,
                                                      onSelect: () =>
                                                        st.updateScreenAlternativeKind(
                                                          sc.id,
                                                          alt.id,
                                                          'state',
                                                          { force: true }
                                                        ),
                                                    },
                                                  ]
                                                : []),
                                              ...(alt.kind !== 'visual'
                                                ? [
                                                    {
                                                      type: 'item' as const,
                                                      id: 'sb-alt-to-visual',
                                                      label: t('contextMenu.switchKindToVisual'),
                                                      icon: <Palette className="w-3.5 h-3.5 text-purple-400" />,
                                                      onSelect: () =>
                                                        st.updateScreenAlternativeKind(
                                                          sc.id,
                                                          alt.id,
                                                          'visual'
                                                        ),
                                                    },
                                                  ]
                                                : []),
                                              ...(alt.kind !== 'standalone'
                                                ? [
                                                    {
                                                      type: 'item' as const,
                                                      id: 'sb-alt-to-standalone',
                                                      label: t('contextMenu.switchKindToStandalone'),
                                                      icon: <Layers className="w-3.5 h-3.5 text-amber-400" />,
                                                      onSelect: () =>
                                                        st.updateScreenAlternativeKind(
                                                          sc.id,
                                                          alt.id,
                                                          'standalone'
                                                        ),
                                                    },
                                                  ]
                                                : []),
                                            ],
                                          },
                                          {
                                            type: 'item',
                                            id: 'sb-alt-promote',
                                            label: t('contextMenu.promoteToDefault'),
                                            icon: <Star className="w-3.5 h-3.5" />,
                                            onSelect: () =>
                                              promoteAlternativeToDefault(sc.id, alt.id),
                                          },
                                          {
                                            type: 'item',
                                            id: 'sb-alt-export-image',
                                            label: t('contextMenu.exportAsImage'),
                                            icon: <ImageIcon className="w-3.5 h-3.5" />,
                                            onSelect: () =>
                                              st.openExportImageModal({
                                                kind: 'screen',
                                                screenId: sc.id,
                                                alternativeId: alt.id,
                                              }),
                                          },
                                          { type: 'separator' },
                                          {
                                            type: 'item',
                                            id: 'sb-alt-delete',
                                            label: t('contextMenu.delete'),
                                            icon: <Trash2 className="w-3.5 h-3.5" />,
                                            danger: true,
                                            onSelect: () => {
                                              void (async () => {
                                                const ok = await openConfirmDialog({
                                                  title: t('dialog.deleteAlternativeTitle'),
                                                  message: t(
                                                    'sidebar.deleteAlternativeConfirm',
                                                    { name: alt.name }
                                                  ),
                                                  confirmLabel: t('common.delete'),
                                                  tone: 'danger',
                                                });
                                                if (ok) {
                                                  deleteScreenAlternative(sc.id, alt.id);
                                                }
                                              })();
                                            },
                                          },
                                        ],
                                        { testId: `ctx-sidebar-alt-${alt.id}` }
                                      );
                                    }}
                                    className={`group flex items-center justify-between px-2 py-1 rounded text-[11px] cursor-pointer ${
                                      isAltActive
                                        ? isState
                                          ? 'bg-cyan-600/25 text-cyan-100 border border-cyan-500/40'
                                          : alt.kind === 'visual'
                                            ? 'bg-purple-600/25 text-purple-100 border border-purple-500/40'
                                            : 'bg-amber-600/25 text-amber-100 border border-amber-500/40'
                                        : 'hover:bg-zinc-800/80 text-zinc-400 hover:text-zinc-200'
                                    }`}
                                  >
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      {isState ? (
                                        <Activity className="w-3 h-3 text-cyan-400 shrink-0" />
                                      ) : alt.kind === 'visual' ? (
                                        <Palette className="w-3 h-3 text-purple-400 shrink-0" />
                                      ) : (
                                        <Layers className="w-3 h-3 text-amber-400 shrink-0" />
                                      )}
                                      <span className="truncate">{alt.name}</span>
                                    </div>
                                    <div className="flex items-center gap-0.5 shrink-0">
                                      {altOpenComments > 0 && (
                                        <span
                                          title={t('comments.openCountTooltip', {
                                            count: altOpenComments,
                                          })}
                                          className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded bg-sky-500/20 text-sky-300 text-[9px] font-semibold mr-0.5"
                                        >
                                          <MessageSquare className="w-2.5 h-2.5" />
                                          {altOpenComments}
                                        </span>
                                      )}
                                      <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 shrink-0">
                                      <button
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          promoteAlternativeToDefault(
                                            sc.id,
                                            alt.id
                                          );
                                        }}
                                        title={t('sidebar.promoteToDefaultTooltip')}
                                        className="p-0.5 hover:text-amber-300 cursor-pointer"
                                      >
                                        <Star className="w-3 h-3" />
                                      </button>
                                      <button
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          void (async () => {
                                            const ok = await openConfirmDialog({
                                              title: t('dialog.deleteAlternativeTitle'),
                                              message: t(
                                                'sidebar.deleteAlternativeConfirm',
                                                {
                                                  name: alt.name,
                                                }
                                              ),
                                              confirmLabel: t('common.delete'),
                                              tone: 'danger',
                                            });
                                            if (ok) {
                                              deleteScreenAlternative(
                                                sc.id,
                                                alt.id
                                              );
                                            }
                                          })();
                                        }}
                                        title={t('sidebar.deleteAlternativeTooltip')}
                                        className="p-0.5 hover:text-red-400 cursor-pointer"
                                      >
                                        <Trash2 className="w-3 h-3" />
                                      </button>
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                    {feat.screenIds.length === 0 && (
                      <div className="text-[11px] text-zinc-500 px-2 py-1">
                        {t('sidebar.noScreensYet')}
                      </div>
                    )}
                  </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2: UNITY GAMEOBJECT HIERARCHY */}
      {leftTab === 'hierarchy' && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="flex items-center justify-between px-3 py-2 border-b border-zinc-800/80 shrink-0 gap-1.5">
            <span className="text-[11px] font-semibold uppercase text-zinc-400 truncate">
              {t('hierarchy.title')}
            </span>
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                data-testid="hierarchy-expand-all-btn"
                onClick={handleExpandAllHierarchy}
                disabled={
                  !expanded ||
                  hierarchyFilterResult.isActive ||
                  !hierarchyCollapseSummary.hasCollapsibleNodes ||
                  hierarchyCollapseSummary.allExpanded
                }
                title={t('hierarchy.expandAllTooltip')}
                className="p-1 rounded hover:bg-zinc-700 text-zinc-300 cursor-pointer disabled:opacity-35 disabled:hover:bg-transparent disabled:cursor-not-allowed"
              >
                <ChevronsUpDown className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                data-testid="hierarchy-collapse-all-btn"
                onClick={handleCollapseAllHierarchy}
                disabled={
                  !expanded ||
                  hierarchyFilterResult.isActive ||
                  !hierarchyCollapseSummary.hasCollapsibleNodes ||
                  hierarchyCollapseSummary.allCollapsed
                }
                title={t('hierarchy.collapseAllTooltip')}
                className="p-1 rounded hover:bg-zinc-700 text-zinc-300 cursor-pointer disabled:opacity-35 disabled:hover:bg-transparent disabled:cursor-not-allowed"
              >
                <ChevronsDownUp className="w-3.5 h-3.5" />
              </button>
              <span className="w-px h-3.5 bg-zinc-800 mx-0.5" aria-hidden="true" />
              <button
                type="button"
                onClick={() => addWidgetNode('Empty')}
                title={t('hierarchy.addChildTooltip')}
                className="p-1 rounded hover:bg-zinc-700 text-zinc-300 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={duplicateSelectedNode}
                title={t('hierarchy.duplicateTooltip')}
                className="p-1 rounded hover:bg-zinc-700 text-zinc-300 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (selectedNodeIds[0]) groupNodeAsPrefab(selectedNodeIds[0]);
                }}
                title={t('hierarchy.groupAsTemplateTooltip')}
                className="p-1 rounded hover:bg-zinc-700 text-purple-300 cursor-pointer"
              >
                <Package className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => handleDeleteNodesSafe(selectedNodeIds)}
                title={t('hierarchy.deleteSelectedTooltip')}
                className="p-1 rounded hover:bg-zinc-700 text-zinc-400 hover:text-red-400 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <HierarchyFilterBar
            inputRef={hierarchySearchInputRef}
            filter={hierarchyFilter}
            onChangeFilter={setHierarchyFilter}
            onClearAll={() => setHierarchyFilter(createDefaultHierarchyFilter())}
            displayMode={hierarchyDisplayMode}
            onChangeDisplayMode={setHierarchyDisplayMode}
            filtersOpen={hierarchyFiltersOpen}
            onToggleFiltersOpen={() => setHierarchyFiltersOpen((v) => !v)}
            counts={hierarchyFilterCounts}
            matchedCount={hierarchyFilterResult.orderedFlatMatches.length}
            isLinkedAlternative={isLinkedAlternative}
            onSelectFirstMatch={() => {
              const first = hierarchyFilterResult.orderedFlatMatches[0];
              if (first) selectNodes([first]);
            }}
            onSelectAllMatches={() => {
              if (hierarchyFilterResult.orderedFlatMatches.length > 0) {
                selectNodes(hierarchyFilterResult.orderedFlatMatches);
              }
            }}
          />

          {editorHiddenCount > 0 && (
            <div className="px-2.5 py-1.5 border-b border-amber-500/25 bg-amber-950/35 shrink-0 flex items-center justify-between gap-2 text-[11px] text-amber-200">
              <span className="inline-flex items-center gap-1.5 truncate">
                <EyeOff className="w-3 h-3 text-amber-400 shrink-0" />
                <span className="truncate">
                  {t('hierarchy.editorHiddenBanner', {
                    count: editorHiddenCount,
                  })}
                </span>
              </span>
              <button
                type="button"
                onClick={unhideAllEditorNodes}
                className="px-1.5 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/35 text-amber-100 text-[10px] font-semibold shrink-0 cursor-pointer"
              >
                {t('hierarchy.showAllHidden')}
              </button>
            </div>
          )}

          <div
            onContextMenu={(e) => {
              if (!editableRootId || !expanded) return;
              const st = useStudioStore.getState();
              openContextMenuFromEvent(
                e,
                [
                  {
                    type: 'submenu',
                    id: 'hier-empty-add',
                    label: t('contextMenu.addElementToRoot'),
                    icon: <Plus className="w-3.5 h-3.5" />,
                    items: buildWidgetAddItems((widget) => {
                      addWidgetNode(widget, editableRootId);
                    }, st.advancedMode),
                  },
                  ...(st.nodeClipboard
                    ? [
                        {
                          type: 'item' as const,
                          id: 'hier-empty-paste',
                          label: t('contextMenu.pasteToRoot'),
                          icon: <ClipboardPaste className="w-3.5 h-3.5" />,
                          shortcut: 'Mod+V',
                          onSelect: () => st.pasteNodes({ parentId: editableRootId }),
                        },
                      ]
                    : []),
                  { type: 'separator' },
                  {
                    type: 'item',
                    id: 'hier-expand-all',
                    label: t('contextMenu.expandAll'),
                    icon: <ChevronsUpDown className="w-3.5 h-3.5" />,
                    onSelect: handleExpandAllHierarchy,
                  },
                  {
                    type: 'item',
                    id: 'hier-collapse-all',
                    label: t('contextMenu.collapseAll'),
                    icon: <ChevronsDownUp className="w-3.5 h-3.5" />,
                    onSelect: handleCollapseAllHierarchy,
                  },
                  ...(editorHiddenCount > 0
                    ? [
                        { type: 'separator' as const },
                        {
                          type: 'item' as const,
                          id: 'hier-unhide-all',
                          label: t('contextMenu.unhideAllCount', {
                            count: editorHiddenCount,
                          }),
                          icon: <Eye className="w-3.5 h-3.5" />,
                          onSelect: () => unhideAllEditorNodes(),
                        },
                      ]
                    : []),
                ],
                { testId: 'ctx-hierarchy-empty' }
              );
            }}
            onClick={(e) => {
              if (e.target === hierarchyScrollRef.current) {
                selectNodes([]);
              }
            }}
            ref={hierarchyScrollRef}
            className="flex-1 min-h-0 overflow-y-auto py-1.5"
          >
            {editableRootId && flatHierarchyRows.length > 0 ? (
              <div
                className="relative w-full"
                style={{ height: `${hierarchyVirtualizer.getTotalSize()}px` }}
              >
                {hierarchyVirtualizer.getVirtualItems().map((vi) => {
                  const row = flatHierarchyRows[vi.index];
                  if (!row) return null;
                  return (
                    <div
                      key={row.nodeId}
                      data-index={vi.index}
                      ref={hierarchyVirtualizer.measureElement}
                      className="absolute left-0 right-0"
                      style={{ transform: `translateY(${vi.start}px)` }}
                    >
                      {renderHierarchyRow(
                        row.nodeId,
                        row.depth,
                        row.parentEditorHidden,
                        {
                          isContextAncestor: row.isContextAncestor,
                          isFlatMatch: row.isFlatMatch,
                        }
                      )}
                    </div>
                  );
                })}
              </div>
            ) : editableRootId && hierarchyFilterResult.isActive ? (
              <div className="p-4 flex flex-col items-center text-center gap-2 text-xs text-zinc-500">
                <Search className="w-5 h-5 text-zinc-600" />
                <div>
                  {hierarchyFilter.query.trim()
                    ? t('hierarchy.noMatches', {
                        query: hierarchyFilter.query.trim(),
                      })
                    : t('hierarchy.noFilterMatches')}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setHierarchyFilter(createDefaultHierarchyFilter())
                  }
                  className="px-2.5 py-1 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] font-medium transition cursor-pointer"
                >
                  {t('hierarchy.clearFilters')}
                </button>
              </div>
            ) : (
              <div className="p-3 text-xs text-zinc-500">
                {t('hierarchy.selectScreenHint')}
              </div>
            )}
          </div>

          <div className="px-3 py-2 border-t border-zinc-800 text-[10px] text-zinc-500 shrink-0">
            {t('hierarchy.dragHint')}
          </div>
        </div>
      )}

      {/* TAB 3: ASSETS & TEMPLATES DRAWER */}
      {leftTab === 'assets' && (() => {
        const spriteGridClass =
          assetViewMode === 'list'
            ? 'space-y-1.5'
            : assetViewMode === 'grid-large'
              ? 'grid grid-cols-[repeat(auto-fill,minmax(122px,1fr))] gap-2'
              : 'grid grid-cols-[repeat(auto-fill,minmax(84px,1fr))] gap-1.5';
        const templateGridClass =
          assetViewMode === 'list'
            ? 'space-y-1.5'
            : assetViewMode === 'grid-large'
              ? 'grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-2'
              : 'grid grid-cols-[repeat(auto-fill,minmax(108px,1fr))] gap-2';

        const hasSpriteOnlyFilter =
          assetFilter.onlyNineSlice ||
          assetFilter.roles.length > 0 ||
          assetFilter.shape !== 'all' ||
          assetFilter.sizeTier !== 'all' ||
          assetFilter.atlasId !== 'all';
        const hasTemplateOnlyFilter =
          assetFilter.templateComplexity !== 'all' ||
          assetFilter.onlyInteractiveTemplates;
        const hasAtlasOnlyFilter = assetFilter.atlasKind !== 'all';
        const hasFontOnlyFilter =
          assetFilter.fontFormat !== 'all' || assetFilter.fontStyle !== 'all';
        const hasAnyTypeSpecificFilter =
          hasSpriteOnlyFilter ||
          hasTemplateOnlyFilter ||
          hasAtlasOnlyFilter ||
          hasFontOnlyFilter;

        const allVisibleSprites =
          !hasAnyTypeSpecificFilter || hasSpriteOnlyFilter
            ? filteredSprites
            : [];
        const allVisiblePrefabs =
          !hasAnyTypeSpecificFilter || hasTemplateOnlyFilter
            ? filteredPrefabs
            : [];
        const allVisibleAtlases =
          !hasAnyTypeSpecificFilter || hasAtlasOnlyFilter
            ? filteredAtlases
            : [];
        const allVisibleFonts =
          !hasAnyTypeSpecificFilter || hasFontOnlyFilter ? filteredFonts : [];

        const activeTabMatchedCount =
          assetSubTab === 'all'
            ? allVisiblePrefabs.length +
              allVisibleSprites.length +
              allVisibleAtlases.length +
              allVisibleFonts.length
            : assetSubTab === 'favorites'
              ? favoriteTemplates.length +
                favoriteSprites.length +
                favoriteAtlases.length +
                favoriteFonts.length
              : assetSubTab === 'prefabs'
                ? filteredPrefabs.length
                : assetSubTab === 'sprites'
                  ? filteredSprites.length
                  : assetSubTab === 'atlases'
                    ? filteredAtlases.length
                    : filteredFonts.length;

        const activeTabTotalCount =
          assetSubTab === 'all'
            ? totalAssetsCount
            : assetSubTab === 'favorites'
              ? totalFavoriteCount
              : assetSubTab === 'prefabs'
                ? allTemplates.length
                : assetSubTab === 'sprites'
                  ? allSpritesList.length
                  : assetSubTab === 'atlases'
                    ? allAtlases.length
                    : allFontsList.length;

        const hasAnyActiveFilter =
          assetFilter.query.trim().length > 0 ||
          countActiveAssetFilters(assetFilter, assetSubTab) > 0;

        const renderCrossTabRescue = (emptyMessage: React.ReactNode) => {
          const otherMatches: Array<{
            tab: AssetBrowserSubTab;
            label: string;
            needsFilterReset: boolean;
          }> = [];
          if (assetFilter.query.trim()) {
            const ct = assetFilterResult.crossTabQueryCounts;
            if (assetSubTab !== 'prefabs' && ct.templates > 0) {
              otherMatches.push({
                tab: 'prefabs',
                label: t('assets.tab.prefabs', {
                  count:
                    filteredPrefabs.length > 0
                      ? filteredPrefabs.length
                      : ct.templates,
                }),
                needsFilterReset: filteredPrefabs.length === 0,
              });
            }
            if (assetSubTab !== 'sprites' && ct.sprites > 0) {
              otherMatches.push({
                tab: 'sprites',
                label: t('assets.tab.sprites', {
                  count:
                    filteredSprites.length > 0
                      ? filteredSprites.length
                      : ct.sprites,
                }),
                needsFilterReset: filteredSprites.length === 0,
              });
            }
            if (assetSubTab !== 'atlases' && ct.atlases > 0) {
              otherMatches.push({
                tab: 'atlases',
                label: t('assets.tab.atlases', {
                  count:
                    filteredAtlases.length > 0
                      ? filteredAtlases.length
                      : ct.atlases,
                }),
                needsFilterReset: filteredAtlases.length === 0,
              });
            }
            if (assetSubTab !== 'fonts' && ct.fonts > 0) {
              otherMatches.push({
                tab: 'fonts',
                label: t('assets.tab.fonts', {
                  count:
                    filteredFonts.length > 0
                      ? filteredFonts.length
                      : ct.fonts,
                }),
                needsFilterReset: filteredFonts.length === 0,
              });
            }
          }

          return (
            <div className="col-span-full py-6 px-3 flex flex-col items-center text-center gap-2 text-xs text-zinc-500">
              <Search className="w-5 h-5 text-zinc-600" />
              <div>{emptyMessage}</div>
              {otherMatches.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <div className="text-[10px] text-zinc-400">
                    {t('assets.crossTab.foundElsewhere')}
                  </div>
                  <div className="flex flex-wrap justify-center gap-1">
                    {otherMatches.map((m) => (
                      <button
                        key={m.tab}
                        type="button"
                        onClick={() => {
                          if (m.needsFilterReset) {
                            setAssetFilter({
                              ...createDefaultAssetFilter(),
                              query: assetFilter.query,
                            });
                          }
                          setAssetSubTab(m.tab);
                        }}
                        className="px-2 py-1 rounded-md bg-blue-600/20 hover:bg-blue-600/35 border border-blue-500/45 text-blue-200 text-[10.5px] font-medium cursor-pointer transition"
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {hasAnyActiveFilter && (
                <button
                  type="button"
                  onClick={() => setAssetFilter(createDefaultAssetFilter())}
                  className="mt-1 px-2.5 py-1 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] font-medium transition cursor-pointer"
                >
                  {t('assets.filters.clearAll')}
                </button>
              )}
            </div>
          );
        };

        return (
        <div
          onMouseLeave={() => setHoveredAssetPreview(null)}
          className="flex-1 min-h-0 flex flex-col overflow-hidden"
        >
          <div className="p-2 border-b border-zinc-800 space-y-2 shrink-0">
            <div className="flex flex-wrap gap-1 bg-zinc-900 p-1 rounded-lg text-[10px]">
              {(
                [
                  {
                    id: 'all',
                    label: t('assets.tab.all', { count: totalAssetsCount }),
                    isFavorites: false,
                  },
                  {
                    id: 'favorites',
                    label: t('assets.tab.favorites', { count: totalFavoriteCount }),
                    isFavorites: true,
                  },
                  {
                    id: 'prefabs',
                    label: t('assets.tab.prefabs', { count: allTemplates.length }),
                    isFavorites: false,
                  },
                  {
                    id: 'sprites',
                    label: t('assets.tab.sprites', {
                      count: allSpritesList.length,
                    }),
                    isFavorites: false,
                  },
                  {
                    id: 'atlases',
                    label: t('assets.tab.atlases', { count: allAtlases.length }),
                    isFavorites: false,
                  },
                  {
                    id: 'fonts',
                    label: t('assets.tab.fonts', {
                      count: allFontsList.length,
                    }),
                    isFavorites: false,
                  },
                ] as const
              ).map((sub) => (
                <button
                  key={sub.id}
                  type="button"
                  data-testid={`asset-subtab-${sub.id}`}
                  onClick={() => setAssetSubTab(sub.id)}
                  className={`flex-1 min-w-[66px] py-1 px-1.5 rounded font-medium cursor-pointer truncate flex items-center justify-center gap-1 transition ${
                    assetSubTab === sub.id
                      ? 'bg-zinc-700 text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {sub.isFavorites && (
                    <Star
                      className={`w-3 h-3 shrink-0 ${
                        totalFavoriteCount > 0 || assetSubTab === 'favorites'
                          ? 'text-amber-400 fill-amber-400'
                          : 'text-zinc-400'
                      }`}
                    />
                  )}
                  <span className="truncate">{sub.label}</span>
                </button>
              ))}
            </div>

            <AssetFilterBar
              subTab={assetSubTab}
              filter={assetFilter}
              onChangeFilter={setAssetFilter}
              onClearAll={() => setAssetFilter(createDefaultAssetFilter())}
              filtersOpen={assetFiltersOpen}
              onToggleFiltersOpen={() => setAssetFiltersOpen((v) => !v)}
              viewMode={assetViewMode}
              onChangeViewMode={updateAssetViewMode}
              backdropMode={assetBackdrop}
              onChangeBackdropMode={updateAssetBackdrop}
              groupByFolder={groupAssetsByFolder}
              onToggleGroupByFolder={toggleGroupAssetsByFolder}
              counts={assetFilterResult.counts}
              matchedCount={activeTabMatchedCount}
              totalInTab={activeTabTotalCount}
              atlases={allAtlases}
              fontSampleText={assetFontSample}
              onChangeFontSampleText={setAssetFontSample}
            />

            {groupAssetsByFolder && activeFolderTreeIds.length > 0 && (
              <div className="flex items-center justify-between text-[10px] text-zinc-400 px-0.5">
                <span>
                  {t('assets.foldersCount', { count: activeFolderTreeIds.length })}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={expandAllActiveFolders}
                    className="hover:text-zinc-200 underline cursor-pointer"
                  >
                    {t('assets.expandAll')}
                  </button>
                  <button
                    type="button"
                    onClick={collapseAllActiveFolders}
                    className="hover:text-zinc-200 underline cursor-pointer"
                  >
                    {t('assets.collapseAll')}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* ALL ASSETS — UNIFIED CROSS-TYPE VISUAL DISCOVERY */}
          {assetSubTab === 'all' && (
            <div
              data-testid="asset-all-panel"
              className="flex-1 min-h-0 overflow-y-auto p-2 space-y-4"
            >
              {allVisiblePrefabs.length === 0 &&
              allVisibleSprites.length === 0 &&
              allVisibleAtlases.length === 0 &&
              allVisibleFonts.length === 0 ? (
                <div className="flex flex-col items-center justify-center text-center py-8 px-4 space-y-2">
                  <Search className="w-7 h-7 text-zinc-600" />
                  <div className="text-xs font-medium text-zinc-300">
                    {t('assets.all.emptyTitle')}
                  </div>
                  <p className="text-[11px] text-zinc-500 leading-relaxed">
                    {t('assets.all.emptyDesc')}
                  </p>
                  {hasAnyActiveFilter && (
                    <button
                      type="button"
                      onClick={() => setAssetFilter(createDefaultAssetFilter())}
                      className="px-2.5 py-1 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] font-medium cursor-pointer"
                    >
                      {t('assets.filters.clearAll')}
                    </button>
                  )}
                </div>
              ) : (
                <>
                  {allVisibleSprites.length > 0 && (
                    <section className="space-y-1.5">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-zinc-400 px-0.5 flex items-center justify-between">
                        <span>{t('assets.favorites.sectionImages')}</span>
                        <button
                          type="button"
                          onClick={() => setAssetSubTab('sprites')}
                          className="text-blue-400 hover:text-blue-300 normal-case font-medium cursor-pointer"
                        >
                          {t('assets.all.seeAllInTab', {
                            count: allVisibleSprites.length,
                          })}
                        </button>
                      </div>
                      <div className={spriteGridClass}>
                        {allVisibleSprites
                          .slice(0, 12)
                          .map((sp) => renderSpriteCard(sp))}
                      </div>
                    </section>
                  )}

                  {allVisiblePrefabs.length > 0 && (
                    <section className="space-y-1.5">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-zinc-400 px-0.5 flex items-center justify-between">
                        <span>{t('assets.favorites.sectionTemplates')}</span>
                        <button
                          type="button"
                          onClick={() => setAssetSubTab('prefabs')}
                          className="text-purple-400 hover:text-purple-300 normal-case font-medium cursor-pointer"
                        >
                          {t('assets.all.seeAllInTab', {
                            count: allVisiblePrefabs.length,
                          })}
                        </button>
                      </div>
                      <div className={templateGridClass}>
                        {allVisiblePrefabs.slice(0, 8).map(renderTemplateCard)}
                      </div>
                    </section>
                  )}

                  {allVisibleAtlases.length > 0 && (
                    <section className="space-y-1.5">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-zinc-400 px-0.5 flex items-center justify-between">
                        <span>{t('assets.favorites.sectionAtlases')}</span>
                        <button
                          type="button"
                          onClick={() => setAssetSubTab('atlases')}
                          className="text-cyan-400 hover:text-cyan-300 normal-case font-medium cursor-pointer"
                        >
                          {t('assets.all.seeAllInTab', {
                            count: allVisibleAtlases.length,
                          })}
                        </button>
                      </div>
                      <div className="space-y-2">
                        {allVisibleAtlases.slice(0, 4).map(renderAtlasCard)}
                      </div>
                    </section>
                  )}

                  {allVisibleFonts.length > 0 && (
                    <section className="space-y-1.5">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-zinc-400 px-0.5 flex items-center justify-between">
                        <span>{t('assets.favorites.sectionFonts')}</span>
                        <button
                          type="button"
                          onClick={() => setAssetSubTab('fonts')}
                          className="text-purple-400 hover:text-purple-300 normal-case font-medium cursor-pointer"
                        >
                          {t('assets.all.seeAllInTab', {
                            count: allVisibleFonts.length,
                          })}
                        </button>
                      </div>
                      <div className="space-y-1.5">
                        {allVisibleFonts.slice(0, 6).map(renderFontCard)}
                      </div>
                    </section>
                  )}
                </>
              )}
            </div>
          )}

          {/* FAVORITES — ALL FAVORITED ASSETS */}
          {assetSubTab === 'favorites' && (
            <div
              data-testid="asset-favorites-panel"
              className="flex-1 min-h-0 overflow-y-auto p-2 space-y-4"
            >
              {favoriteTemplates.length === 0 &&
              favoriteSprites.length === 0 &&
              favoriteAtlases.length === 0 &&
              favoriteFonts.length === 0 ? (
                <div className="flex flex-col items-center justify-center text-center py-8 px-4 space-y-2">
                  <Star className="w-7 h-7 text-amber-400/50" />
                  <div className="text-xs font-medium text-zinc-300">
                    {totalFavoriteCount === 0
                      ? t('assets.favorites.emptyTitle')
                      : t('assets.favorites.emptySearchTitle')}
                  </div>
                  <p className="text-[11px] text-zinc-500 leading-relaxed">
                    {totalFavoriteCount === 0
                      ? t('assets.favorites.emptyDesc')
                      : t('assets.favorites.emptySearchDesc', {
                          query: assetFilter.query,
                        })}
                  </p>
                </div>
              ) : (
                <>
                  {favoriteTemplates.length > 0 && (
                    <section className="space-y-1.5">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-zinc-400 px-0.5 flex items-center justify-between">
                        <span>{t('assets.favorites.sectionTemplates')}</span>
                        <span className="text-zinc-500 font-mono">
                          {favoriteTemplates.length}
                        </span>
                      </div>
                      <div className={templateGridClass}>
                        {favoriteTemplates.map(renderTemplateCard)}
                      </div>
                    </section>
                  )}

                  {favoriteSprites.length > 0 && (
                    <section className="space-y-1.5">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-zinc-400 px-0.5 flex items-center justify-between">
                        <span>{t('assets.favorites.sectionImages')}</span>
                        <span className="text-zinc-500 font-mono">
                          {favoriteSprites.length}
                        </span>
                      </div>
                      <div className={spriteGridClass}>
                        {favoriteSprites.map((sp) => renderSpriteCard(sp))}
                      </div>
                    </section>
                  )}

                  {favoriteAtlases.length > 0 && (
                    <section className="space-y-1.5">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-zinc-400 px-0.5 flex items-center justify-between">
                        <span>{t('assets.favorites.sectionAtlases')}</span>
                        <span className="text-zinc-500 font-mono">
                          {favoriteAtlases.length}
                        </span>
                      </div>
                      <div className="space-y-2">
                        {favoriteAtlases.map(renderAtlasCard)}
                      </div>
                    </section>
                  )}

                  {favoriteFonts.length > 0 && (
                    <section className="space-y-1.5">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-zinc-400 px-0.5 flex items-center justify-between">
                        <span>{t('assets.favorites.sectionFonts')}</span>
                        <span className="text-zinc-500 font-mono">
                          {favoriteFonts.length}
                        </span>
                      </div>
                      <div className="space-y-1.5">
                        {favoriteFonts.map(renderFontCard)}
                      </div>
                    </section>
                  )}
                </>
              )}
            </div>
          )}

          {/* TEMPLATES VISUAL GALLERY */}
          {assetSubTab === 'prefabs' && (
            <div className="flex-1 min-h-0 overflow-y-auto p-2">
              <div className="text-[10px] text-zinc-400 px-0.5 mb-2">
                {t('assets.templates.dragHint')}
              </div>
              {groupAssetsByFolder ? (
                <div className="space-y-1.5">
                  {renderAssetFolderNodes(
                    templateFolderTree,
                    'prefabs',
                    0,
                    (items) => (
                      <div className={`${templateGridClass} pt-1 pb-1`}>
                        {items.map(renderTemplateCard)}
                      </div>
                    )
                  )}
                  {filteredPrefabs.length === 0 &&
                    renderCrossTabRescue(t('assets.templates.noSearchMatches'))}
                </div>
              ) : (
                <div className={templateGridClass}>
                  {filteredPrefabs
                    .slice(0, visibleTemplateLimit)
                    .map(renderTemplateCard)}
                  {filteredPrefabs.length > visibleTemplateLimit && (
                    <button
                      onClick={() => setVisibleTemplateLimit((n) => n + 48)}
                      className="col-span-full py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 font-medium cursor-pointer"
                    >
                      {t('common.showMore', {
                        count: filteredPrefabs.length - visibleTemplateLimit,
                      })}
                    </button>
                  )}
                  {filteredPrefabs.length === 0 &&
                    renderCrossTabRescue(
                      hasAnyActiveFilter
                        ? t('assets.templates.noSearchMatches')
                        : t('assets.templates.empty')
                    )}
                </div>
              )}
            </div>
          )}

          {/* SPRITES VISUAL GALLERY */}
          {assetSubTab === 'sprites' && (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <div className="p-2 border-b border-zinc-800/70 shrink-0">
                <input
                  ref={spriteInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple
                  className="hidden"
                  onChange={async (e) => {
                    const files = Array.from(e.target.files ?? []);
                    for (const f of files) await uploadLocalSprite(f);
                    e.target.value = '';
                  }}
                />
                <button
                  onClick={() => spriteInputRef.current?.click()}
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-dashed border-zinc-600 text-xs text-zinc-200 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5 text-blue-400" />
                  {t('assets.sprites.uploadBtn')}
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto p-2">
                {groupAssetsByFolder ? (
                  <div className="space-y-1.5">
                    {renderAssetFolderNodes(
                      spriteFolderTree,
                      'sprites',
                      0,
                      (items) => (
                        <div className={`${spriteGridClass} pt-1 pb-1`}>
                          {items.map((sp) => renderSpriteCard(sp))}
                        </div>
                      )
                    )}
                    {filteredSprites.length === 0 &&
                      renderCrossTabRescue(t('assets.sprites.noSearchMatches'))}
                  </div>
                ) : (
                  <div className={spriteGridClass}>
                    {filteredSprites
                      .slice(0, visibleSpriteLimit)
                      .map((sp) => renderSpriteCard(sp))}
                    {filteredSprites.length > visibleSpriteLimit && (
                      <button
                        onClick={() => setVisibleSpriteLimit((n) => n + 60)}
                        className="col-span-full py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 font-medium cursor-pointer"
                      >
                        {t('common.showMore', {
                          count: filteredSprites.length - visibleSpriteLimit,
                        })}
                      </button>
                    )}
                    {filteredSprites.length === 0 &&
                      renderCrossTabRescue(
                        hasAnyActiveFilter ? (
                          t('assets.sprites.noSearchMatches')
                        ) : (
                          <>
                            {t('assets.sprites.emptyPrefix')}{' '}
                            <strong>Unity Sync</strong>{' '}
                            {t('assets.sprites.emptySuffix')}
                          </>
                        )
                      )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* SPRITE ATLASES BROWSER */}
          {assetSubTab === 'atlases' && (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <div className="p-2 border-b border-zinc-800/70 shrink-0 space-y-1.5">
                <button
                  type="button"
                  onClick={() => {
                    void (async () => {
                      const name = await openPromptDialog({
                        title: t('dialog.newAtlasTitle'),
                        message: t('assets.atlases.newPrompt'),
                        defaultValue: `UIAtlas_${allAtlases.length + 1}`,
                        confirmLabel: t('common.create'),
                      });
                      if (!name?.trim()) return;
                      const id = createLocalSpriteAtlas(
                        name.trim(),
                        Object.keys(project.assets.sprites).slice(0, 12)
                      );
                      if (id) {
                        setExpandedAtlasIds((prev) => ({ ...prev, [id]: true }));
                      }
                    })();
                  }}
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-dashed border-zinc-600 text-xs text-zinc-200 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-cyan-400" />
                  {t('assets.atlases.newBtn')}
                </button>
                <div className="text-[10px] text-zinc-400 px-0.5">
                  {t('assets.atlases.hintPrefix')}{' '}
                  <strong>{t('common.use')}</strong>{' '}
                  {t('assets.atlases.hintSuffix')}
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-2">
                {groupAssetsByFolder ? (
                  <>
                    {renderAssetFolderNodes(
                      atlasFolderTree,
                      'atlases',
                      0,
                      (items) => (
                        <div className="space-y-1.5 pt-1 pb-1">
                          {items.map(renderAtlasCard)}
                        </div>
                      )
                    )}
                    {filteredAtlases.length === 0 &&
                      renderCrossTabRescue(t('assets.atlases.noSearchMatches'))}
                  </>
                ) : (
                  <>
                    {filteredAtlases.map(renderAtlasCard)}
                    {filteredAtlases.length === 0 &&
                      renderCrossTabRescue(
                        hasAnyActiveFilter ? (
                          t('assets.atlases.noSearchMatches')
                        ) : (
                          <>
                            {t('assets.atlases.emptyPrefix')}{' '}
                            <strong>Unity Sync</strong>{' '}
                            {t('assets.atlases.emptySuffix')}
                          </>
                        )
                      )}
                  </>
                )}
              </div>
            </div>
          )}

          {/* FONTS LIST */}
          {assetSubTab === 'fonts' && (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <div className="p-2 border-b border-zinc-800/70 shrink-0">
                <input
                  ref={fontInputRef}
                  type="file"
                  accept=".ttf,.otf,.woff2"
                  multiple
                  className="hidden"
                  onChange={async (e) => {
                    const files = Array.from(e.target.files ?? []);
                    for (const f of files) await uploadLocalFont(f);
                    e.target.value = '';
                  }}
                />
                <button
                  onClick={() => fontInputRef.current?.click()}
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-dashed border-zinc-600 text-xs text-zinc-200 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5 text-purple-400" />
                  {t('assets.fonts.importBtn')}
                </button>
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1.5">
                {groupAssetsByFolder ? (
                  <>
                    {renderAssetFolderNodes(
                      fontFolderTree,
                      'fonts',
                      0,
                      (items) => (
                        <div className="space-y-1.5 pt-1 pb-1">
                          {items.map(renderFontCard)}
                        </div>
                      )
                    )}
                    {filteredFonts.length === 0 &&
                      renderCrossTabRescue(t('assets.fonts.noSearchMatches'))}
                  </>
                ) : (
                  <>
                    {filteredFonts.map(renderFontCard)}
                    {filteredFonts.length === 0 &&
                      renderCrossTabRescue(
                        hasAnyActiveFilter
                          ? t('assets.fonts.noSearchMatches')
                          : t('assets.fonts.empty')
                      )}
                  </>
                )}
              </div>
            </div>
          )}

          <AssetQuickInspectFooter
            hovered={hoveredAssetPreview}
            backdropMode={assetBackdrop}
            usageIndex={assetUsageIndex}
            spriteToAtlases={spriteToAtlasesMap}
          />
        </div>
        );
      })()}

      {/* TAB 4: COMMENTS & HANDOFF NOTES */}
      {leftTab === 'comments' && <CommentsPanel />}
    </aside>
  );
};
