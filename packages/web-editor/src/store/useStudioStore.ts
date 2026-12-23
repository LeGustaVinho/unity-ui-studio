import { create } from 'zustand';
import { produce } from 'immer';
import { t } from '../i18n';
import {
  AlternativeKind,
  AssetFavoriteKind,
  buildOriginalNodeMapFromPrefab,
  CanvasScalerConfig,
  collectNodesDirectReferences,
  CommentCategory,
  CommentReply,
  createBlankProject,
  createDefaultComponent,
  createId,
  createNode,
  createScreenDocument,
  createStretchFullRectTransform,
  createWidgetSubtree,
  DEFAULT_CANVAS_CONFIG,
  DEFAULT_DEVICE_PRESETS,
  DevicePreset,
  FeatureGroup,
  FontAsset,
  formatAspectRatio,
  HorizontalLayoutGroupComponent,
  ImageComponent,
  isLayoutGroupComponent,
  isLinkedAlternative,
  LayoutPadding,
  makeAssetFavoriteKey,
  NineSliceBorder,
  PopupOptions,
  PrefabAsset,
  PropertyOverride,
  RectTransformData,
  RGBA,
  ScreenAlternative,
  ScreenComment,
  ScreenDocument,
  ScreenKind,
  ScreenTransition,
  ScreenUnityPrefabLink,
  SpriteAsset,
  TmpTextComponent,
  TransitionAction,
  UIComponent,
  UIComponentType,
  UINode,
  UIStudioProject,
  UnityPrefabImportMode,
  UnitySyncCatalog,
  validateProject,
  Vec2,
  VerticalLayoutGroupComponent,
} from '@unity-ui-studio/schema';
import {
  addComponentInLinkedAlternative,
  addSubtreeInLinkedAlternative,
  AnchorPreset,
  applyAlternativeOverridesToDefault,
  applyAnchorPreset,
  applyOverrideToNode,
  applyStretchOffsets,
  BatchReskinOperation,
  batchReskinAlternative,
  computeCanvasMetrics,
  ConvertAlternativeResult,
  convertAlternativeKind,
  deleteExtraNodeSubtree,
  expandNodeTreeWithPrefabs,
  getCachedResolvedAlternativeTree,
  promoteLinkedAlternativeToDefault,
  pruneOrphanedAlternativeDeltas,
  reanchorPreservingVisualRect,
  recordRectTransformOverrides,
  removeComponentInLinkedAlternative,
  reparentPreservingVisualRect,
  repivotPreservingVisualRect,
  resizeRectFromHandle,
  ResizeHandle,
  resolveScreenAlternativeTree,
  resolveTreeLayout,
  revertAlternativeOverrides,
  StretchOffsets,
  swapTemplateInVisualAlternative,
  upsertAlternativeOverride,
} from '@unity-ui-studio/layout-engine';
import {
  BRIDGE_CLIENT_ID,
  bridgeApi,
  BridgeProjectSummary,
  OpenProjectPathResponse,
  ProjectMigrationReport,
  RecentProjectEntry,
  ReferencedAssetsPayload,
  UnityPrefabSummary,
  UnitySyncCatalogSummary,
  UnitySyncJobSnapshot,
} from '../services/bridgeApi';
import {
  clampViewportZoom,
  NavigationInputMode,
  normalizeNavigationInputMode,
} from '../utils/viewportNavigation';
import {
  detectClientPlatform,
  isForeignOsPath,
} from '../utils/platformPaths';
import { resolveNudgeTargets } from '../utils/nodeNudge';
import { flushBeforeHistoryAction } from '../utils/historyInputBridge';

/**
 * Applies a Unity catalog summary incrementally to a project draft:
 * - Preserves all `source === 'local'` assets untouched.
 * - Upserts synced sprites, fonts, and SpriteAtlases.
 * - Prunes `source === 'unity-sync'` sprites, fonts, atlases, and cached prefabs that were deleted in Unity.
 * - Invalidates cached `source === 'unity-sync'` prefabs whose `contentHash` changed so fresh geometry loads on demand.
 */
export function applyUnityCatalogSummaryToDraft(
  draft: UIStudioProject | null,
  summary: UnitySyncCatalogSummary,
  prevPrefabHashes: Record<string, string>,
  editingPrefabId: string | null = null
): Record<string, string> {
  const nextPrefabHashes: Record<string, string> = {};
  const validPrefabIds = new Set<string>();
  for (const p of summary.prefabs) {
    validPrefabIds.add(p.id);
    if (p.contentHash) {
      nextPrefabHashes[p.id] = p.contentHash;
    }
  }

  if (!draft) return nextPrefabHashes;

  const clientPlatform = detectClientPlatform(
    null,
    typeof window !== 'undefined' ? window.uistudioDesktop?.platform : null
  );
  const summaryPathIsForeign = isForeignOsPath(
    summary.projectPath,
    clientPlatform
  );
  const existingPath = draft.unityLink?.projectPath;
  const resolvedProjectPath =
    summaryPathIsForeign &&
    existingPath &&
    !isForeignOsPath(existingPath, clientPlatform)
      ? existingPath
      : summary.projectPath;

  draft.unityLink = {
    ...draft.unityLink,
    projectPath: resolvedProjectPath,
    scanFolders: draft.unityLink?.scanFolders ?? ['Assets'],
    lastSyncedAt: summary.syncedAt,
    unityEditorConnected: true,
  };

  // 1. Sprites: prune removed unity-sync sprites, upsert current ones
  const validSpriteIds = new Set(summary.sprites.map((s) => s.id));
  for (const [id, sp] of Object.entries(draft.assets.sprites)) {
    if (sp.source === 'unity-sync' && !validSpriteIds.has(id)) {
      delete draft.assets.sprites[id];
    }
  }
  for (const sp of summary.sprites) {
    const prev = draft.assets.sprites[sp.id];
    draft.assets.sprites[sp.id] = {
      ...sp,
      spriteRect: sp.spriteRect ?? prev?.spriteRect,
    };
  }

  // 2. Fonts: prune removed unity-sync fonts, upsert current ones
  const validFontIds = new Set(summary.fonts.map((f) => f.id));
  for (const [id, fn] of Object.entries(draft.assets.fonts)) {
    if (fn.source === 'unity-sync' && !validFontIds.has(id)) {
      delete draft.assets.fonts[id];
    }
  }
  for (const fn of summary.fonts) {
    draft.assets.fonts[fn.id] = fn;
  }

  // 3. SpriteAtlases: prune removed unity-sync atlases, upsert current ones
  const nextAtlases = summary.spriteAtlases ?? [];
  const validAtlasIds = new Set(nextAtlases.map((a) => a.id));
  if (draft.assets.spriteAtlases) {
    for (const [id, atlas] of Object.entries(draft.assets.spriteAtlases)) {
      if (atlas.source === 'unity-sync' && !validAtlasIds.has(id)) {
        delete draft.assets.spriteAtlases[id];
      }
    }
  }
  if (nextAtlases.length > 0) {
    if (!draft.assets.spriteAtlases) {
      draft.assets.spriteAtlases = {};
    }
    for (const atlas of nextAtlases) {
      draft.assets.spriteAtlases[atlas.id] = atlas;
    }
  }

  // 3.5 TMP_StyleSheet definitions
  if (summary.tmpStyles && Object.keys(summary.tmpStyles).length > 0) {
    draft.assets.tmpStyles = {
      ...(draft.assets.tmpStyles ?? {}),
      ...summary.tmpStyles,
    };
  }

  // 4. Cached Unity prefabs: prune deleted ones and invalidate modified ones
  for (const [pid, prefab] of Object.entries(draft.prefabs)) {
    if (prefab.source !== 'unity-sync') continue;
    if (pid === editingPrefabId) continue;
    if (!validPrefabIds.has(pid)) {
      delete draft.prefabs[pid];
      continue;
    }
    const prevHash = prevPrefabHashes[pid];
    const nextHash = nextPrefabHashes[pid];
    if (nextHash && prevHash && nextHash !== prevHash) {
      delete draft.prefabs[pid];
    }
  }

  return nextPrefabHashes;
}
import { idbLoadLatestProject, idbSaveProject } from '../utils/indexedDb';
import { ensureAllFontsLoaded, ensureFontLoaded } from '../utils/fontLoader';
import { measureBrowserText } from '../utils/textMeasure';
import { resolveCommentCanvasPoint } from '../utils/comments';
import {
  getCachedExpandedTree,
  getCachedResolvedLayout,
} from '../utils/layoutCache';
import {
  extractProjectHiddenViews,
  mergeProjectHiddenViews,
  pruneStaleHiddenNodesForProject,
  readStoredEditorHiddenNodes,
  readStoredEditorHiddenTimestamps,
  writeStoredEditorHiddenNodes,
  writeStoredEditorHiddenTimestamp,
} from '../utils/editorVisibilityStorage';
import {
  type AlignmentReferenceMode,
  computeAlignedAnchorTarget,
  computeAlignmentTransforms,
  computeCornersToAnchorsRect,
  computeDistributionTransforms,
  computeMirrorPositionsTransforms,
  computeSnapToGridTransforms,
  computeStretchToParentRect,
  computeSwapPositionsTransforms,
  computeTidyUpTransforms,
  computeUniformSpacingTransforms,
  detectPreferredLayoutGroupConfig,
  type FigmaDistributionAxis,
  type MatchSizeStrategy,
  resolveAlignableTargets,
} from '../utils/figmaAlignment';

export type WorkspaceMode = 'design' | 'flow' | 'play';
export type LeftTab = 'features' | 'hierarchy' | 'assets' | 'comments';
export type SettingsTab = 'general' | 'editor' | 'screens' | 'backups' | 'about';

export interface ProjectLoadingState {
  active: boolean;
  title: string;
  subtitle?: string;
  stage: string;
  detail?: string;
  percent: number;
  startedAt: number;
  error?: string | null;
  retryAction?: (() => void) | null;
}
export type FlowViewMode = 'view' | 'edit';
export type CanvasTool =
  | 'select'
  | 'hand'
  | 'comment'
  | 'Empty'
  | 'Image'
  | 'RawImage'
  | 'TMP_Text'
  | 'Button'
  | 'Toggle'
  | 'ToggleGroup'
  | 'Slider'
  | 'TMP_InputField'
  | 'TMP_Dropdown'
  | 'ScrollRect'
  | 'Mask'
  | 'Canvas'
  | 'HorizontalLayout'
  | 'VerticalLayout'
  | 'GridLayout';

const MAX_HISTORY = 80;

function clone<T>(v: T): T {
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(v);
    } catch {
      // Fallback for proxy/non-cloneable values
    }
  }
  return JSON.parse(JSON.stringify(v)) as T;
}

function readStoredBool(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
  } catch {
    // ignore storage errors
  }
  return fallback;
}

function readStoredString(key: string, fallback: string): string {
  try {
    const raw = window.localStorage.getItem(key);
    if (typeof raw === 'string') return raw;
  } catch {
    // ignore storage errors
  }
  return fallback;
}

function readStoredWidth(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = window.localStorage.getItem(key);
    const num = raw ? Number(raw) : fallback;
    if (Number.isFinite(num)) return Math.min(max, Math.max(min, num));
  } catch {
    // ignore storage errors
  }
  return fallback;
}

export function getEditorVisibilityViewKey(state: {
  project: { id: string };
  editingPrefabId: string | null;
  activeScreenId: string | null;
  activeAlternativeId: string | null;
}): string {
  const target = state.editingPrefabId
    ? `prefab:${state.editingPrefabId}`
    : `screen:${state.activeScreenId ?? 'none'}:${state.activeAlternativeId ?? 'default'}`;
  return `${state.project.id}::${target}`;
}

export function getScreenVariantView(
  screen: ScreenDocument | null | undefined,
  alternativeId: string | null | undefined
) {
  return getCachedResolvedAlternativeTree(screen, alternativeId);
}

interface ActiveEditableContainer {
  kind: 'screen' | 'prefab';
  rootNodeId: string;
  nodes: Record<string, UINode>;
  isFullScreenLocked: boolean;
  screen?: ScreenDocument;
  alternative?: ScreenAlternative | null;
  isLinkedAlternative: boolean;
}

function getActiveEditableContainer(
  project: UIStudioProject,
  activeScreenId: string | null,
  activeAlternativeId: string | null,
  editingPrefabId: string | null,
  isDraft = false
): ActiveEditableContainer | null {
  if (editingPrefabId && project.prefabs[editingPrefabId]) {
    const p = project.prefabs[editingPrefabId];
    return {
      kind: 'prefab',
      rootNodeId: p.rootNodeId,
      nodes: p.nodes,
      isFullScreenLocked: false,
      isLinkedAlternative: false,
    };
  }
  if (activeScreenId && project.screens[activeScreenId]) {
    const s = project.screens[activeScreenId];
    const alt =
      activeAlternativeId && s.alternatives?.[activeAlternativeId]
        ? s.alternatives[activeAlternativeId]
        : null;
    if (alt && isLinkedAlternative(alt)) {
      const resolved = isDraft
        ? resolveScreenAlternativeTree(s, alt.id)
        : getCachedResolvedAlternativeTree(s, alt.id)!;
      return {
        kind: 'screen',
        rootNodeId: resolved.rootNodeId,
        nodes: resolved.nodes,
        isFullScreenLocked: s.kind === 'screen',
        screen: s,
        alternative: alt,
        isLinkedAlternative: true,
      };
    }
    return {
      kind: 'screen',
      rootNodeId: alt?.rootNodeId ?? s.rootNodeId,
      nodes: alt?.nodes ?? s.nodes,
      isFullScreenLocked: s.kind === 'screen',
      screen: s,
      alternative: alt,
      isLinkedAlternative: false,
    };
  }
  return null;
}

/**
 * Helper: parses a possibly-expanded prefab child ID ("instanceId::sourceId")
 * back into its owning prefab instance root node and source node ID.
 */
export function parsePrefabNodeId(
  nodeId: string,
  sourceNodes: Record<string, UINode>
): { instanceRootId: string; sourceNodeId: string } | null {
  const sep = nodeId.indexOf('::');
  if (sep !== -1) {
    const instanceRootId = nodeId.slice(0, sep);
    const sourceNodeId = nodeId.slice(sep + 2);
    if (sourceNodes[instanceRootId]?.prefabInstance) {
      return { instanceRootId, sourceNodeId };
    }
  }
  return null;
}

function upsertOverride(
  overrides: PropertyOverride[],
  targetSourceNodeId: string,
  propertyPath: string,
  value: unknown
): void {
  const idx = overrides.findIndex(
    (o) =>
      o.targetSourceNodeId === targetSourceNodeId &&
      o.propertyPath === propertyPath
  );
  if (idx >= 0) {
    overrides[idx].value = clone(value);
  } else {
    overrides.push({
      targetSourceNodeId,
      propertyPath,
      value: clone(value),
    });
  }
}

export interface NodeClipboardPayload {
  nodes: Record<string, UINode>;
  rootIds: string[];
  sourceParentId: string | null;
}

export interface NodeStyleClipboardPayload {
  image?: Partial<
    Pick<
      ImageComponent,
      | 'color'
      | 'spriteId'
      | 'spriteAtlasId'
      | 'imageType'
      | 'preserveAspect'
      | 'fillMethod'
      | 'fillAmount'
    >
  >;
  text?: Partial<
    Pick<
      TmpTextComponent,
      | 'fontId'
      | 'fontSize'
      | 'color'
      | 'fontStyle'
      | 'horizontalAlignment'
      | 'verticalAlignment'
      | 'outlineWidth'
      | 'outlineColor'
      | 'lineSpacing'
      | 'characterSpacing'
    >
  >;
}

export type NodeReorderDirection = 'front' | 'forward' | 'backward' | 'back';
export type NodeAlignmentMode =
  | 'left'
  | 'centerH'
  | 'right'
  | 'top'
  | 'centerV'
  | 'bottom';
export type NodeDistributionAxis = FigmaDistributionAxis;
export type NodeMatchSizeAxis = 'width' | 'height' | 'both';

export interface PlayStartTarget {
  screenId: string;
  alternativeId: string | null;
}

export interface HierarchyRevealRequest {
  nodeId: string;
  nonce: number;
}

export type ExportImageTarget =
  | {
      kind: 'screen';
      screenId: string;
      alternativeId?: string | null;
    }
  | {
      kind: 'nodes';
      screenId?: string;
      alternativeId?: string | null;
      templateId?: string;
      nodeIds: string[];
      label?: string;
    }
  | {
      kind: 'template';
      templateId: string;
    }
  | {
      kind: 'flow';
      featureId?: string | null;
      screenIds?: string[];
      flowViewMode?: FlowViewMode;
      previewAltByScreen?: Record<string, string | null>;
    };

export interface StudioState {
  project: UIStudioProject;
  past: UIStudioProject[];
  future: UIStudioProject[];

  // Workspace UI State
  mode: WorkspaceMode;
  leftTab: LeftTab;
  advancedMode: boolean;
  showLeftSidebar: boolean;
  showRightInspector: boolean;
  leftPanelWidth: number;
  rightPanelWidth: number;
  playPanelWidth: number;
  activeFeatureId: string | null;
  activeScreenId: string | null;
  selectedScreenIds: string[];
  screenSelectionAnchorId: string | null;
  screenSelectionFocused: boolean;
  activeAlternativeId: string | null;
  editingPrefabId: string | null;
  selectedNodeIds: string[];
  nodeSelectionAnchorId: string | null;
  activeTool: CanvasTool;
  showAnchors: boolean;
  showGrid: boolean;
  showComments: boolean;
  showResolvedComments: boolean;
  activeCommentId: string | null;
  hoveredCommentId: string | null;
  commentAuthor: string;
  zoom: number;
  pan: Vec2;
  navigationInputMode: NavigationInputMode;
  flowFilterFeatureId: string | null;
  flowViewMode: FlowViewMode;
  alignmentReference: AlignmentReferenceMode;
  alignmentSyncAnchor: boolean;
  /** Editor-only visually hidden nodes per view key (never mutates Unity SetActive / node.active or project JSON) */
  editorHiddenNodesByView: Record<string, Record<string, true>>;

  // Modals & Bridge Status
  bridgeOnline: boolean;
  workspaceConfigured: boolean;
  workspaceRootPath: string | null;
  workspaceModalOpen: boolean;
  unityEditorConnected: boolean;
  defaultUnityProjectPath: string | null;
  defaultUnityScanFolders: string[] | null;
  saveStatus: 'saved' | 'saving' | 'offline-saved' | 'error';
  projectList: BridgeProjectSummary[];
  activeProjectDir: string | null;
  recentProjects: RecentProjectEntry[];
  hasLoadedWorkspaceProjects: boolean;
  savedDevicePresets: DevicePreset[];
  projectLoading: ProjectLoadingState | null;
  settingsModal: {
    open: boolean;
    initialTab: SettingsTab;
  };
  shortcutsModalOpen: boolean;
  hierarchySearchFocusTrigger: number;
  unityCatalogPrefabs: UnityPrefabSummary[];
  unityPrefabContentHashes: Record<string, string>;
  activeUnitySyncJob: UnitySyncJobSnapshot | null;
  unitySyncModalOpen: boolean;
  agentPluginModalOpen: boolean;
  exportModalOpen: boolean;
  exportPreselectedFeatureIds: string[] | null;
  exportImageTarget: ExportImageTarget | null;
  importUnityPrefabModal: {
    open: boolean;
    preselectedPrefabId: string | null;
    preselectedFeatureId: string | null;
  };
  nineSliceSpriteId: string | null;
  toastMessage: string | null;

  // In-memory Studio Clipboards & Navigation Signals
  nodeClipboard: NodeClipboardPayload | null;
  componentClipboard: UIComponent | null;
  rectTransformClipboard: RectTransformData | null;
  styleClipboard: NodeStyleClipboardPayload | null;
  colorClipboard: RGBA | null;
  paddingClipboard: LayoutPadding | null;
  nineSliceClipboard: NineSliceBorder | null;
  playStartTarget: PlayStartTarget | null;
  hierarchyRevealRequest: HierarchyRevealRequest | null;

  // Lifecycle & Persistence
  bootstrap: () => Promise<void>;
  setWorkspaceModalOpen: (open: boolean) => void;
  setWorkspaceRoot: (
    projectsRoot: string
  ) => Promise<{ ok: true; projectsRoot: string } | { ok: false; error: string }>;
  createNewProject: (name: string, targetDir?: string) => Promise<void>;
  openProjectById: (id: string) => Promise<void>;
  openProjectFromPath: (
    targetPath: string,
    options?: { createIfEmpty?: boolean; projectName?: string }
  ) => Promise<
    | { ok: true; response: OpenProjectPathResponse }
    | { ok: false; error: string }
  >;
  clearRecentProjects: () => Promise<void>;
  dismissProjectLoading: () => void;
  renameProject: (newName: string, projectId?: string) => Promise<void>;
  deleteProjectById: (id: string, unlinkOnly?: boolean) => Promise<void>;
  restoreProjectFromBackup: (
    projectId: string,
    snapshotId: string,
    targetDir?: string
  ) => Promise<{ ok: true; restoredDir: string } | { ok: false; error: string }>;
  importProjectJson: (jsonText: string) =>
    | { ok: true; projectName: string; screenCount: number; prefabCount: number }
    | { ok: false; error: string; details?: string[] };
  saveNow: () => Promise<void>;

  // History
  pushHistorySnapshot: (snapshot?: UIStudioProject) => void;
  beginHistoryBatch: () => void;
  endHistoryBatch: () => void;
  cancelHistoryBatch: () => void;
  undo: () => void;
  redo: () => void;
  commitProject: (
    updater: (draft: UIStudioProject) => void,
    options?: { skipHistory?: boolean }
  ) => void;

  // UI Navigation
  setMode: (mode: WorkspaceMode) => void;
  setLeftTab: (tab: LeftTab) => void;
  setAdvancedMode: (enabled: boolean) => void;
  setShowLeftSidebar: (show: boolean) => void;
  setShowRightInspector: (show: boolean) => void;
  resetPanelLayout: () => void;
  openSettingsModal: (tab?: SettingsTab) => void;
  closeSettingsModal: () => void;
  setShortcutsModalOpen: (open: boolean) => void;
  triggerHierarchySearchFocus: () => void;
  setLeftPanelWidth: (width: number) => void;
  setRightPanelWidth: (width: number) => void;
  setPlayPanelWidth: (width: number) => void;
  setActiveTool: (tool: CanvasTool) => void;
  setZoom: (zoom: number) => void;
  setPan: (pan: Vec2) => void;
  setViewport: (zoom: number, pan: Vec2) => void;
  setNavigationInputMode: (mode: NavigationInputMode) => void;
  setShowAnchors: (show: boolean) => void;
  setShowGrid: (show: boolean) => void;
  setShowComments: (show: boolean) => void;
  setShowResolvedComments: (show: boolean) => void;
  setActiveCommentId: (commentId: string | null) => void;
  setHoveredCommentId: (commentId: string | null) => void;
  setCommentAuthor: (author: string) => void;
  setFlowFilterFeatureId: (id: string | null) => void;
  setFlowViewMode: (mode: FlowViewMode) => void;
  setActiveDevicePreset: (presetId: string) => void;
  addDevicePreset: (
    preset: Omit<DevicePreset, 'id'> & { id?: string },
    options?: { setActive?: boolean; saveGlobally?: boolean }
  ) => DevicePreset;
  updateDevicePreset: (
    presetId: string,
    patch: Partial<Omit<DevicePreset, 'id'>>
  ) => void;
  removeDevicePreset: (presetId: string) => boolean;
  resetDevicePresetsToDefault: () => void;
  flipActiveDeviceOrientation: () => void;
  saveDevicePresetGlobally: (preset: DevicePreset) => Promise<void>;
  removeSavedDevicePreset: (presetId: string) => Promise<void>;
  updateCanvasConfig: (partial: Partial<CanvasScalerConfig>) => void;
  resetCanvasConfig: () => void;
  setColorClipboard: (color: RGBA | null) => void;
  setPaddingClipboard: (padding: LayoutPadding | null) => void;
  setNineSliceClipboard: (border: NineSliceBorder | null) => void;
  startPlayFromScreen: (screenId: string, alternativeId?: string | null) => void;
  clearPlayStartTarget: () => void;
  revealNodeInHierarchy: (nodeId: string) => void;
  selectNodes: (
    ids: string[],
    options?: { anchorId?: string | null; preserveAnchor?: boolean }
  ) => void;
  toggleEditorNodeHidden: (nodeId: string) => void;
  setEditorNodeHidden: (nodeId: string, hidden: boolean) => void;
  unhideAllEditorNodes: () => void;
  selectScreen: (screenId: string, alternativeId?: string | null) => void;
  setSelectedScreenIds: (
    screenIds: string[],
    options?: { focus?: boolean; anchorId?: string | null }
  ) => void;
  toggleScreenSelection: (screenId: string) => void;
  selectScreenRange: (orderedScreenIds: string[], targetScreenId: string) => void;
  clearMultiScreenSelection: () => void;
  setScreenSelectionFocused: (focused: boolean) => void;
  selectScreenAlternative: (alternativeId: string | null) => void;
  openPrefabForEditing: (prefabId: string) => void;
  exitPrefabEditing: () => void;
  setUnitySyncModalOpen: (open: boolean) => void;
  setAgentPluginModalOpen: (open: boolean) => void;
  setActiveUnitySyncJob: (job: UnitySyncJobSnapshot | null) => void;
  setUnityScanFolders: (projectPath: string, scanFolders: string[]) => void;
  setExportModalOpen: (open: boolean) => void;
  openExportModalForFeatures: (featureIds: string[] | null) => void;
  openExportImageModal: (target: ExportImageTarget) => void;
  openExportImageForCurrentContext: () => void;
  closeExportImageModal: () => void;
  openImportUnityPrefabModal: (opts?: {
    prefabId?: string | null;
    featureId?: string | null;
  }) => void;
  closeImportUnityPrefabModal: () => void;
  setNineSliceSpriteId: (spriteId: string | null) => void;
  showToast: (msg: string) => void;

  // Features & Screens/Popups & Alternatives
  addFeature: (name: string, color?: string) => void;
  renameFeature: (featureId: string, name: string) => void;
  deleteFeature: (featureId: string) => void;
  addScreenOrPopup: (
    featureId: string,
    name: string,
    kind: ScreenKind,
    flowPosition?: Vec2
  ) => void;
  duplicateScreen: (screenId: string) => string | null;
  setScreenKind: (screenId: string, kind: ScreenKind) => void;
  setFeatureEntryScreen: (featureId: string, screenId: string) => void;
  importPrefabAsScreen: (
    prefabId: string,
    options?: {
      featureId?: string | null;
      kind?: ScreenKind;
      mode?: UnityPrefabImportMode;
      name?: string;
    }
  ) => Promise<string | null>;
  setScreenUnityPrefabLinkMode: (
    screenId: string,
    mode: UnityPrefabImportMode
  ) => void;
  unlinkScreenFromUnityPrefab: (screenId: string) => void;
  revertScreenFromUnityPrefab: (
    screenId: string,
    alternativeId?: string | null
  ) => Promise<boolean>;
  renameScreen: (screenId: string, name: string) => void;
  moveScreenToFeature: (screenId: string, targetFeatureId: string) => void;
  deleteScreen: (screenId: string) => void;
  deleteScreens: (screenIds: string[]) => void;
  addScreenAlternative: (
    screenId: string,
    name: string,
    kind: AlternativeKind,
    sourceMode?: 'current' | 'default' | 'blank'
  ) => string | null;
  renameScreenAlternative: (
    screenId: string,
    alternativeId: string,
    name: string
  ) => void;
  updateScreenAlternativeKind: (
    screenId: string,
    alternativeId: string,
    kind: AlternativeKind,
    opts?: { force?: boolean }
  ) => ConvertAlternativeResult | null;
  convertScreenAlternativeKind: (
    screenId: string,
    alternativeId: string,
    kind: AlternativeKind,
    opts?: { force?: boolean }
  ) => ConvertAlternativeResult | null;
  revertAlternativeOverride: (
    screenId: string,
    alternativeId: string,
    targetNodeId: string,
    propertyPath: string
  ) => void;
  revertAlternativeNodeOverrides: (
    screenId: string,
    alternativeId: string,
    targetNodeId: string
  ) => void;
  revertAllAlternativeOverrides: (
    screenId: string,
    alternativeId: string
  ) => void;
  applyAlternativeOverridesToDefault: (
    screenId: string,
    alternativeId: string,
    targetNodeId?: string
  ) => void;
  swapNodePrefabInAlternative: (
    nodeId: string,
    newPrefabId: string | null
  ) => boolean;
  batchReskinActiveAlternative: (
    op: BatchReskinOperation
  ) => { updatedOverrides: number; affectedNodeIds: string[] } | null;
  hideNodesInAlternative: (nodeIds: string[]) => void;
  duplicateScreenAlternative: (screenId: string, alternativeId: string) => void;
  promoteAlternativeToDefault: (screenId: string, alternativeId: string) => void;
  deleteScreenAlternative: (screenId: string, alternativeId: string) => void;
  updatePopupOptions: (screenId: string, partial: Partial<PopupOptions>) => void;
  updateScreenFlowPosition: (screenId: string, pos: Vec2) => void;
  updateScreenFlowPositions: (
    positions: Record<string, Vec2>,
    options?: { skipHistory?: boolean }
  ) => void;

  // Hierarchy & Nodes
  addWidgetNode: (
    widget: Exclude<CanvasTool, 'select' | 'hand' | 'comment'>,
    parentId?: string | null,
    position?: Vec2
  ) => string | null;
  dropSpriteAsNode: (
    spriteId: string,
    position?: Vec2,
    parentId?: string | null,
    spriteAtlasId?: string | null
  ) => string | null;
  applySpriteToSelectedOrCreate: (
    spriteId: string,
    spriteAtlasId?: string | null
  ) => string | null;
  instantiatePrefab: (
    prefabId: string,
    position?: Vec2,
    parentId?: string | null
  ) => string | null;
  updateNodeMeta: (
    nodeId: string,
    partial: Partial<Pick<UINode, 'name' | 'active' | 'locked'>>
  ) => void;
  updateNodeRectTransform: (
    nodeId: string,
    updater: (rt: RectTransformData, parentW: number, parentH: number) => RectTransformData,
    options?: { skipHistory?: boolean }
  ) => void;
  nudgeSelectedNodes: (
    dx: number,
    dy: number,
    options?: { skipHistory?: boolean }
  ) => number;
  applyBatchNodeRectTransforms: (
    updates: Record<string, RectTransformData>,
    options?: { skipHistory?: boolean }
  ) => void;
  applyNodeAnchorPreset: (
    nodeId: string,
    preset: AnchorPreset,
    opts?: { alsoSetPivot?: boolean; alsoSetPosition?: boolean }
  ) => void;
  applyNodeStretchOffsets: (nodeId: string, partial: Partial<StretchOffsets>) => void;
  reanchorNode: (nodeId: string, anchorMin: Vec2, anchorMax: Vec2) => void;
  repivotNode: (nodeId: string, pivot: Vec2) => void;
  resizeNodeFromHandle: (
    nodeId: string,
    handle: ResizeHandle,
    deltaX: number,
    deltaY: number,
    skipHistory?: boolean
  ) => void;
  reparentNode: (
    nodeId: string,
    newParentId: string,
    insertIndex?: number
  ) => void;
  duplicateSelectedNode: () => void;
  deleteNodes: (nodeIds: string[]) => void;
  copySelectedNodes: (nodeIds?: string[]) => boolean;
  cutSelectedNodes: (nodeIds?: string[]) => boolean;
  pasteNodes: (options?: { parentId?: string | null; position?: Vec2 }) => string[];
  copyNodeStyle: (nodeId?: string) => boolean;
  pasteNodeStyle: (nodeIds?: string[]) => boolean;
  reorderNode: (nodeId: string, direction: NodeReorderDirection) => void;
  setAlignmentReference: (mode: AlignmentReferenceMode) => void;
  setAlignmentSyncAnchor: (enabled: boolean) => void;
  alignNodes: (
    nodeIds: string[],
    alignment: NodeAlignmentMode,
    options?: {
      reference?: AlignmentReferenceMode;
      syncAnchor?: boolean;
      moveAsGroup?: boolean;
    }
  ) => void;
  distributeNodes: (nodeIds: string[], axis: NodeDistributionAxis) => void;
  tidyUpNodes: (nodeIds: string[]) => void;
  setNodesSpacing: (
    nodeIds: string[],
    axis: 'horizontal' | 'vertical',
    spacing: number
  ) => void;
  swapNodePositions: (nodeIds: string[]) => void;
  mirrorNodePositions: (
    nodeIds: string[],
    axis: 'horizontal' | 'vertical'
  ) => void;
  snapNodesToGrid: (nodeIds: string[], gridStep?: 1 | 4 | 8) => void;
  stretchNodesToParent: (
    nodeIds: string[],
    axis: 'horizontal' | 'vertical' | 'both'
  ) => void;
  cornersToAnchors: (nodeIds: string[]) => void;
  matchNodesSize: (
    nodeIds: string[],
    axis: NodeMatchSizeAxis,
    strategy?: MatchSizeStrategy
  ) => void;
  wrapNodesInContainer: (nodeIds: string[], name?: string) => string | null;
  wrapNodesInLayoutGroup: (
    nodeIds: string[],
    kind?: 'auto' | 'horizontal' | 'vertical' | 'grid'
  ) => string | null;
  bakeLayoutGroup: (nodeId: string) => boolean;
  unwrapContainerNode: (nodeId: string) => boolean;
  anchorsToCorners: (nodeId: string) => void;
  setImageNativeSize: (nodeId: string) => boolean;
  convertLayoutGroupDirection: (nodeId: string) => boolean;

  // Components
  addComponentToNode: (nodeId: string, type: UIComponentType) => void;
  removeComponentFromNode: (nodeId: string, type: UIComponentType) => void;
  updateNodeComponent: (
    nodeId: string,
    compType: UIComponentType,
    fieldPath: string,
    value: unknown
  ) => void;
  copyComponentValues: (nodeId: string, compType: UIComponentType) => boolean;
  pasteComponentValues: (nodeId: string, compType: UIComponentType) => boolean;
  pasteComponentAsNew: (nodeId: string) => boolean;
  resetNodeComponent: (nodeId: string, compType: UIComponentType) => boolean;
  copyRectTransform: (nodeId: string) => boolean;
  pasteRectTransform: (nodeId: string) => boolean;
  resetNodeRectTransform: (nodeId: string) => boolean;

  // Reusable Prefabs
  groupNodeAsPrefab: (nodeId: string, prefabName?: string) => void;
  unpackPrefabInstance: (instanceNodeId: string) => void;
  revertPrefabOverride: (
    instanceNodeId: string,
    targetSourceNodeId: string,
    propertyPath: string
  ) => void;
  revertAllPrefabOverrides: (instanceNodeId: string) => void;
  applyPrefabOverridesToSource: (instanceNodeId: string) => void;
  deletePrefab: (prefabId: string) => void;

  // Assets & Unity Sync
  uploadLocalSprite: (file: File) => Promise<SpriteAsset | null>;
  uploadLocalFont: (file: File) => Promise<FontAsset | null>;
  updateSpriteMeta: (
    spriteId: string,
    partial: Partial<{ border: NineSliceBorder; pixelsPerUnit: number; name: string }>
  ) => void;
  createLocalSpriteAtlas: (name: string, spriteIds?: string[]) => string | null;
  updateSpriteAtlasSprites: (atlasId: string, spriteIds: string[]) => void;
  deleteSpriteAtlas: (atlasId: string) => void;
  toggleFavoriteAsset: (kind: AssetFavoriteKind, id: string) => void;
  mergeUnitySyncCatalog: (catalog: UnitySyncCatalog) => void;
  mergeUnityCatalogSummary: (summary: UnitySyncCatalogSummary) => void;
  ensureUnityPrefabLoaded: (prefabId: string) => Promise<PrefabAsset | null>;

  // Transitions
  upsertButtonTransition: (
    sourceScreenId: string,
    sourceButtonNodeId: string,
    action: TransitionAction,
    targetScreenId: string | null,
    label?: string,
    options?: {
      sourceAlternativeId?: string | null;
      targetAlternativeId?: string | null;
    }
  ) => void;
  deleteTransition: (transitionId: string) => void;
  updateTransitionLabel: (transitionId: string, label: string) => void;

  // Comments & Handoff Notes (Design mode, Studio-only)
  addScreenComment: (input: {
    screenId: string;
    alternativeId?: string | null;
    nodeId?: string | null;
    nodeNameSnapshot?: string;
    position: Vec2;
    fallbackCanvasPosition?: Vec2;
    category: CommentCategory;
    body: string;
    author?: string;
  }) => string | null;
  updateScreenComment: (
    screenId: string,
    commentId: string,
    patch: Partial<
      Pick<
        ScreenComment,
        | 'body'
        | 'category'
        | 'nodeId'
        | 'nodeNameSnapshot'
        | 'position'
        | 'fallbackCanvasPosition'
      >
    >,
    options?: { skipHistory?: boolean }
  ) => void;
  toggleResolveScreenComment: (screenId: string, commentId: string) => void;
  deleteScreenComment: (screenId: string, commentId: string) => void;
  addCommentReply: (
    screenId: string,
    commentId: string,
    body: string,
    author?: string
  ) => string | null;
  updateCommentReply: (
    screenId: string,
    commentId: string,
    replyId: string,
    body: string
  ) => void;
  deleteCommentReply: (
    screenId: string,
    commentId: string,
    replyId: string
  ) => void;
  focusComment: (screenId: string, commentId: string) => void;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let saveInFlightPromise: Promise<void> | null = null;
let saveQueued = false;
let lastSavedProjectRef: UIStudioProject | null = null;
let cachedUnityCatalogSummary: UnitySyncCatalogSummary | null = null;
let activeLoadId: string | null = null;
let loadingDismissTimer: ReturnType<typeof setTimeout> | null = null;
let historyBatchActive = false;
let historyBatchSnapshot: UIStudioProject | null = null;

function collectReferencedAssetsFromProject(
  project: UIStudioProject,
  nodeMaps: Array<Record<string, UINode>>
): ReferencedAssetsPayload | undefined {
  const spriteIds = new Set<string>();
  const fontIds = new Set<string>();
  const atlasIds = new Set<string>();
  for (const nodes of nodeMaps) {
    const refs = collectNodesDirectReferences(nodes ?? {});
    for (const id of refs.spriteIds) spriteIds.add(id);
    for (const id of refs.fontIds) fontIds.add(id);
    for (const id of refs.atlasIds) atlasIds.add(id);
  }
  const sprites = Array.from(spriteIds)
    .map((id) => project.assets.sprites[id])
    .filter((s): s is SpriteAsset => Boolean(s));
  const fonts = Array.from(fontIds)
    .map((id) => project.assets.fonts[id])
    .filter((f): f is FontAsset => Boolean(f));
  const spriteAtlases = Object.values(project.assets.spriteAtlases ?? {})
    .filter(
      (at) =>
        atlasIds.has(at.id) || at.spriteIds.some((sid) => spriteIds.has(sid))
    )
    .map((at) => ({
      ...at,
      spriteIds:
        at.source === 'local'
          ? at.spriteIds
          : at.spriteIds.filter((sid) => spriteIds.has(sid)),
    }));
  if (sprites.length === 0 && fonts.length === 0 && spriteAtlases.length === 0) {
    return undefined;
  }
  return {
    ...(sprites.length > 0 ? { sprites } : {}),
    ...(fonts.length > 0 ? { fonts } : {}),
    ...(spriteAtlases.length > 0 ? { spriteAtlases } : {}),
  };
}

function readStoredDevicePresets(): DevicePreset[] {
  try {
    const raw = window.localStorage.getItem('uistudio_saved_device_presets');
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DevicePreset[]) : [];
  } catch {
    return [];
  }
}

function writeStoredDevicePresets(presets: DevicePreset[]): void {
  try {
    window.localStorage.setItem(
      'uistudio_saved_device_presets',
      JSON.stringify(presets)
    );
  } catch {
    // ignore storage errors
  }
}

function formatBytesShort(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(0)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

/**
 * Leverages Immer's structural sharing to detect if only a single Screen/Popup
 * or a single Template changed since the last Bridge save, allowing fast
 * incremental saves instead of re-uploading the entire project JSON.
 */
function detectIncrementalSaveTarget(
  prev: UIStudioProject | null,
  next: UIStudioProject
):
  | { kind: 'screen'; screen: ScreenDocument }
  | { kind: 'template'; prefab: PrefabAsset }
  | {
      kind: 'meta';
      meta: Pick<
        UIStudioProject,
        | 'name'
        | 'updatedAt'
        | 'canvasConfig'
        | 'devicePresets'
        | 'activeDevicePresetId'
        | 'unityLink'
        | 'features'
        | 'featureOrder'
        | 'transitions'
      >;
    }
  | null {
  if (!prev || prev.id !== next.id) return null;

  // Case 0: Manifest-only metadata changed (transitions, devicePreset, canvasConfig, name, etc.)
  // while screens, prefabs, and assets are 100% untouched -> tiny <5 KB incremental save!
  // Fall back to full save if unityLink was unlinked (undefined stripped by JSON) or a feature was
  // renamed (so sharded-v2 relocates screen files to the renamed feature folder).
  if (
    prev.screens === next.screens &&
    prev.prefabs === next.prefabs &&
    prev.assets === next.assets
  ) {
    const unlinkedUnity = Boolean(prev.unityLink) && !next.unityLink;
    let featureRenamed = false;
    if (prev.features !== next.features) {
      for (const fid of Object.keys(prev.features)) {
        const pf = prev.features[fid];
        const nf = next.features[fid];
        if (pf && nf && pf.name !== nf.name) {
          featureRenamed = true;
          break;
        }
      }
    }
    if (!unlinkedUnity && !featureRenamed) {
      return {
        kind: 'meta',
        meta: {
          name: next.name,
          updatedAt: next.updatedAt,
          canvasConfig: next.canvasConfig,
          devicePresets: next.devicePresets,
          activeDevicePresetId: next.activeDevicePresetId,
          unityLink: next.unityLink,
          features: next.features,
          featureOrder: next.featureOrder,
          transitions: next.transitions,
        },
      };
    }
    return null;
  }

  if (
    prev.name !== next.name ||
    prev.canvasConfig !== next.canvasConfig ||
    prev.devicePresets !== next.devicePresets ||
    prev.activeDevicePresetId !== next.activeDevicePresetId ||
    prev.unityLink !== next.unityLink ||
    prev.assets !== next.assets ||
    prev.features !== next.features ||
    prev.featureOrder !== next.featureOrder ||
    prev.transitions !== next.transitions
  ) {
    return null;
  }

  // Case 1: Only 1 existing Screen/Popup changed (prefabs untouched)
  if (prev.prefabs === next.prefabs && prev.screens !== next.screens) {
    const prevKeys = Object.keys(prev.screens);
    const nextKeys = Object.keys(next.screens);
    if (prevKeys.length === nextKeys.length) {
      let changed: ScreenDocument | null = null;
      for (const sid of nextKeys) {
        if (!Object.prototype.hasOwnProperty.call(prev.screens, sid)) return null;
        if (prev.screens[sid] !== next.screens[sid]) {
          if (changed) return null; // multiple screens changed -> full save
          changed = next.screens[sid];
        }
      }
      if (changed) return { kind: 'screen', screen: changed };
    }
  }

  // Case 2: Only 1 existing Template changed (screens untouched)
  if (prev.screens === next.screens && prev.prefabs !== next.prefabs) {
    const prevKeys = Object.keys(prev.prefabs);
    const nextKeys = Object.keys(next.prefabs);
    if (prevKeys.length === nextKeys.length) {
      let changed: PrefabAsset | null = null;
      for (const pid of nextKeys) {
        if (!Object.prototype.hasOwnProperty.call(prev.prefabs, pid)) return null;
        if (prev.prefabs[pid] !== next.prefabs[pid]) {
          if (changed) return null;
          changed = next.prefabs[pid];
        }
      }
      if (changed) return { kind: 'template', prefab: changed };
    }
  }

  return null;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function readImageDimsFromDataUrl(
  dataUrl: string
): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => resolve({ width: 256, height: 256 });
    img.src = dataUrl;
  });
}

const initialProject = createBlankProject('Untitled Project');
const initialFeatureId = initialProject.featureOrder[0] ?? null;
const initialScreenId = initialFeatureId
  ? initialProject.features[initialFeatureId]?.screenIds[0] ?? null
  : null;

export const useStudioStore = create<StudioState>((set, get) => {
  const scheduleAutoSave = () => {
    if (saveTimer) clearTimeout(saveTimer);
    if (get().saveStatus !== 'saving') {
      set({ saveStatus: 'saving' });
    }
    saveTimer = setTimeout(() => {
      void get().saveNow();
    }, 600);
  };

  const resolveContainer = (proj: UIStudioProject, isDraft = false) => {
    const { activeScreenId, activeAlternativeId, editingPrefabId } = get();
    return getActiveEditableContainer(
      proj,
      activeScreenId,
      activeAlternativeId,
      editingPrefabId,
      isDraft
    );
  };

  const reconcileHistoryTransitionState = (targetProject: UIStudioProject) => {
    const {
      activeScreenId,
      activeAlternativeId,
      editingPrefabId,
      selectedScreenIds,
      selectedNodeIds,
      nodeSelectionAnchorId,
      activeFeatureId,
    } = get();
    const nextActiveScreenId =
      activeScreenId && targetProject.screens[activeScreenId]
        ? activeScreenId
        : Object.keys(targetProject.screens)[0] ?? null;
    const nextActiveAltId =
      nextActiveScreenId &&
      activeAlternativeId &&
      targetProject.screens[nextActiveScreenId]?.alternatives?.[
        activeAlternativeId
      ]
        ? activeAlternativeId
        : null;
    const nextEditingPrefabId =
      editingPrefabId && targetProject.prefabs[editingPrefabId]
        ? editingPrefabId
        : null;
    const validScreenIds = selectedScreenIds.filter((id) =>
      Boolean(targetProject.screens[id])
    );
    const container = getActiveEditableContainer(
      targetProject,
      nextActiveScreenId,
      nextActiveAltId,
      nextEditingPrefabId,
      false
    );
    const fallbackScreen = nextActiveScreenId
      ? targetProject.screens[nextActiveScreenId]
      : null;
    // Validate against the expanded tree so Prefab/Template Instance children
    // ("instanceRootId::sourceNodeId") stay selected across Undo/Redo!
    const expandedNodes = container
      ? getCachedExpandedTree(
          container.rootNodeId,
          container.nodes,
          targetProject.prefabs
        ).nodes
      : null;
    const validSelection = expandedNodes
      ? selectedNodeIds.filter((id) => Boolean(expandedNodes[id]))
      : [];
    const nextSelectedNodeIds =
      selectedNodeIds.length === 0
        ? []
        : validSelection.length > 0
          ? validSelection
          : container
            ? [container.rootNodeId]
            : fallbackScreen
              ? [fallbackScreen.rootNodeId]
              : [];
    const nextNodeSelectionAnchorId =
      nextSelectedNodeIds.length === 0
        ? null
        : nodeSelectionAnchorId &&
            nextSelectedNodeIds.includes(nodeSelectionAnchorId)
          ? nodeSelectionAnchorId
          : nextSelectedNodeIds[0] ?? null;
    return {
      activeScreenId: nextActiveScreenId,
      activeAlternativeId: nextActiveAltId,
      editingPrefabId: nextEditingPrefabId,
      activeFeatureId: fallbackScreen?.featureId ?? activeFeatureId,
      selectedScreenIds:
        validScreenIds.length > 0
          ? validScreenIds
          : nextActiveScreenId
            ? [nextActiveScreenId]
            : [],
      screenSelectionAnchorId: nextActiveScreenId,
      selectedNodeIds: nextSelectedNodeIds,
      nodeSelectionAnchorId: nextNodeSelectionAnchorId,
    };
  };

  const computeCurrentLayout = (
    project: UIStudioProject,
    activeScreenId: string | null,
    activeAlternativeId: string | null,
    editingPrefabId: string | null
  ) => {
    const preset =
      project.devicePresets.find((d) => d.id === project.activeDevicePresetId) ??
      project.devicePresets[0];
    const metrics = computeCanvasMetrics(
      project.canvasConfig,
      { x: preset.width, y: preset.height },
      preset.dpi
    );
    const editable = getActiveEditableContainer(
      project,
      activeScreenId,
      activeAlternativeId,
      editingPrefabId
    );
    if (!editable) return null;
    const expanded = getCachedExpandedTree(
      editable.rootNodeId,
      editable.nodes,
      project.prefabs
    );
    const layout = getCachedResolvedLayout(
      editable.rootNodeId,
      expanded.nodes,
      metrics.canvasWidth,
      metrics.canvasHeight,
      metrics.referencePixelsPerUnit,
      project.assets.sprites,
      project.assets.fonts,
      project.assets.tmpStyles
    );
    return { metrics, editable, expanded, layout };
  };

  let bootstrapInFlight: Promise<void> | null = null;

  const dismissIfCurrentLoad = (targetLoadId: string) => {
    if (activeLoadId === targetLoadId) {
      get().dismissProjectLoading();
    }
  };

  const beginProjectLoading = (title: string, subtitle?: string) => {
    if (loadingDismissTimer) {
      clearTimeout(loadingDismissTimer);
      loadingDismissTimer = null;
    }
    const loadId = createId('load');
    activeLoadId = loadId;
    set({
      projectLoading: {
        active: true,
        title,
        subtitle,
        stage: t('loading.stage.readingManifest'),
        percent: 8,
        startedAt: Date.now(),
        error: null,
        retryAction: null,
      },
    });
    return loadId;
  };

  const updateProjectLoading = (
    loadId: string,
    patch: Partial<ProjectLoadingState>
  ) => {
    if (activeLoadId !== loadId) return;
    set((s) =>
      s.projectLoading
        ? {
            projectLoading: {
              ...s.projectLoading,
              ...patch,
              percent:
                patch.percent !== undefined
                  ? Math.max(s.projectLoading.percent, Math.min(100, patch.percent))
                  : s.projectLoading.percent,
            },
          }
        : s
    );
  };

  const finishProjectLoading = (loadId: string, detail?: string) => {
    if (activeLoadId !== loadId) return;
    set((s) =>
      s.projectLoading
        ? {
            projectLoading: {
              ...s.projectLoading,
              stage: t('loading.stage.ready'),
              detail: detail ?? s.projectLoading.detail,
              percent: 100,
              error: null,
            },
          }
        : s
    );
    loadingDismissTimer = setTimeout(() => {
      if (activeLoadId === loadId) {
        activeLoadId = null;
        set({ projectLoading: null });
      }
      loadingDismissTimer = null;
    }, 240);
  };

  const failProjectLoading = (
    loadId: string,
    error: string,
    retryAction?: () => void
  ) => {
    if (activeLoadId !== loadId) return;
    set((s) =>
      s.projectLoading
        ? {
            projectLoading: {
              ...s.projectLoading,
              error,
              retryAction: retryAction ?? null,
            },
          }
        : s
    );
  };

  const applyCatalogSummaryToProjectInMemory = (
    targetProject: UIStudioProject,
    summary: UnitySyncCatalogSummary | null
  ): UIStudioProject => {
    if (!summary) return targetProject;
    const clientPlatform = detectClientPlatform(
      null,
      typeof window !== 'undefined' ? window.uistudioDesktop?.platform : null
    );
    const catalogIsForeign = isForeignOsPath(summary.projectPath, clientPlatform);
    const linkPath = targetProject.unityLink?.projectPath;
    const linkIsForeign = isForeignOsPath(linkPath, clientPlatform);
    const norm = (p: string) => p.trim().replace(/[\\/]+$/, '').toLowerCase();
    if (
      catalogIsForeign ||
      (linkPath && !linkIsForeign && norm(linkPath) !== norm(summary.projectPath))
    ) {
      return targetProject;
    }
    const prevHashes = get().unityPrefabContentHashes;
    let nextHashes = prevHashes;
    const hydrated = produce(targetProject, (draft) => {
      nextHashes = applyUnityCatalogSummaryToDraft(
        draft,
        summary,
        prevHashes,
        get().editingPrefabId
      );
    });
    set({
      unityCatalogPrefabs: summary.prefabs,
      unityPrefabContentHashes: nextHashes,
    });
    return hydrated;
  };

  let editorStateSyncTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingEditorStateSync: {
    projectId: string;
    payload: Record<string, Record<string, true>>;
  } | null = null;

  const flushPendingEditorStateSync = (keepalive = false) => {
    if (editorStateSyncTimer) {
      clearTimeout(editorStateSyncTimer);
      editorStateSyncTimer = null;
    }
    const pending = pendingEditorStateSync;
    if (!pending) return;
    pendingEditorStateSync = null;
    if (!get().bridgeOnline) return;
    void bridgeApi
      .saveProjectEditorState(
        pending.projectId,
        { hiddenNodesByView: pending.payload },
        { keepalive }
      )
      .catch(() => undefined);
  };

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', () => flushPendingEditorStateSync(true));
    window.addEventListener('beforeunload', () => flushPendingEditorStateSync(true));
  }

  const scheduleEditorStateSync = (
    projectId: string,
    allHidden: Record<string, Record<string, true>>
  ) => {
    // If switching projects with a pending write for a different project, flush the old project first
    if (pendingEditorStateSync && pendingEditorStateSync.projectId !== projectId) {
      flushPendingEditorStateSync(false);
    }
    if (editorStateSyncTimer) {
      clearTimeout(editorStateSyncTimer);
    }
    pendingEditorStateSync = {
      projectId,
      payload: extractProjectHiddenViews(allHidden, projectId),
    };
    editorStateSyncTimer = setTimeout(() => {
      flushPendingEditorStateSync(false);
    }, 50);
  };

  const hydrateLoadedProjectIntoStore = async (
    loaded: UIStudioProject,
    loadId: string,
    options?: {
      projectDir?: string | null;
      recentProjects?: RecentProjectEntry[];
      projectList?: BridgeProjectSummary[];
      saveStatus?: StudioState['saveStatus'];
      migration?: ProjectMigrationReport;
    }
  ) => {
    // Non-destructively hydrate in-memory Unity catalog sprites/fonts/atlases if cached
    // (without marking the project dirty or writing unreferenced assets back to Git)
    const effectiveProject = applyCatalogSummaryToProjectInMemory(
      loaded,
      cachedUnityCatalogSummary
    );

    const screenCount = Object.keys(effectiveProject.screens ?? {}).length;
    const templateCount = Object.keys(effectiveProject.prefabs ?? {}).length;
    const spriteCount = Object.keys(effectiveProject.assets?.sprites ?? {}).length;
    const fontList = Object.values(effectiveProject.assets?.fonts ?? {}).filter((f) =>
      Boolean(f.url)
    );
    const summaryDetail = t('loading.detail.counts', {
      screens: screenCount,
      templates: templateCount,
      sprites: spriteCount,
    });

    updateProjectLoading(loadId, {
      title: effectiveProject.name,
      subtitle: options?.projectDir ?? undefined,
      stage:
        fontList.length > 0
          ? t('loading.stage.loadingFonts', { loaded: 0, total: fontList.length })
          : t('loading.stage.preparingWorkspace'),
      detail: summaryDetail,
      percent: 76,
    });

    if (fontList.length > 0) {
      await ensureAllFontsLoaded(
        effectiveProject.assets.fonts,
        (done, total, fontName) => {
          const pct = 76 + Math.round((done / Math.max(1, total)) * 16);
          updateProjectLoading(loadId, {
            stage: t('loading.stage.loadingFonts', { loaded: done, total }),
            detail: `${fontName} • ${summaryDetail}`,
            percent: pct,
          });
        }
      );
    }

    updateProjectLoading(loadId, {
      stage: t('loading.stage.preparingWorkspace'),
      detail: summaryDetail,
      percent: 94,
    });

    const featId =
      effectiveProject.featureOrder[0] ??
      Object.keys(effectiveProject.features)[0] ??
      null;
    const scrId = featId
      ? effectiveProject.features[featId]?.screenIds[0] ??
        Object.keys(effectiveProject.screens)[0] ??
        null
      : Object.keys(effectiveProject.screens)[0] ?? null;

    set((s) => ({
      project: effectiveProject,
      past: [],
      future: [],
      activeFeatureId: featId,
      activeScreenId: scrId,
      selectedScreenIds: scrId ? [scrId] : [],
      screenSelectionAnchorId: scrId,
      screenSelectionFocused: false,
      activeAlternativeId: null,
      editingPrefabId: null,
      activeCommentId: null,
      hoveredCommentId: null,
      selectedNodeIds: scrId ? [effectiveProject.screens[scrId].rootNodeId] : [],
      saveStatus: options?.saveStatus ?? 'saved',
      hasLoadedWorkspaceProjects: true,
      ...(options?.projectDir !== undefined
        ? { activeProjectDir: options.projectDir }
        : {}),
      ...(options?.recentProjects ? { recentProjects: options.recentProjects } : {}),
      ...(options?.projectList ? { projectList: options.projectList } : {}),
      workspaceConfigured: true,
      workspaceModalOpen: false,
    }));
    lastSavedProjectRef = effectiveProject;
    finishProjectLoading(loadId, summaryDetail);

    // Flush any pending visibility write for a previously open project before switching
    flushPendingEditorStateSync(false);

    // Prune stale editor-hidden IDs for the opened project and hydrate machine-local sidecar state
    const prunedLocal = pruneStaleHiddenNodesForProject(
      get().editorHiddenNodesByView,
      effectiveProject
    );
    if (prunedLocal !== get().editorHiddenNodesByView) {
      set({ editorHiddenNodesByView: prunedLocal });
      writeStoredEditorHiddenNodes(prunedLocal);
    }
    if (get().bridgeOnline) {
      const openedProjectId = effectiveProject.id;
      void bridgeApi
        .getProjectEditorState(openedProjectId)
        .then((remote) => {
          if (get().project.id !== openedProjectId) return;
          const localTs = readStoredEditorHiddenTimestamps()[openedProjectId] ?? 0;
          const remoteTs = remote?.updatedAt ? Date.parse(remote.updatedAt) : 0;
          const remoteValidTs = Number.isFinite(remoteTs) ? remoteTs : 0;

          if (remote?.exists && (localTs === 0 || remoteValidTs >= localTs)) {
            const merged = pruneStaleHiddenNodesForProject(
              mergeProjectHiddenViews(
                get().editorHiddenNodesByView,
                openedProjectId,
                remote.hiddenNodesByView ?? {}
              ),
              get().project
            );
            set({ editorHiddenNodesByView: merged });
            writeStoredEditorHiddenNodes(merged);
            if (remoteValidTs > 0) {
              writeStoredEditorHiddenTimestamp(openedProjectId, remoteValidTs);
            }
          } else {
            // Either sidecar doesn't exist yet OR localStorage is strictly newer (e.g. closed mid-sync)
            const localForProject = extractProjectHiddenViews(
              get().editorHiddenNodesByView,
              openedProjectId
            );
            if (localTs > 0 || Object.keys(localForProject).length > 0) {
              void bridgeApi
                .saveProjectEditorState(openedProjectId, {
                  hiddenNodesByView: localForProject,
                })
                .catch(() => undefined);
            }
          }
        })
        .catch(() => undefined);
    }

    if (options?.migration) {
      const m = options.migration;
      get().showToast(
        t('toast.projectMigratedV2', {
          name: effectiveProject.name,
          before: formatBytesShort(m.bytesBefore),
          after: formatBytesShort(m.bytesAfter),
          percent: Math.round(m.savedPercent),
        })
      );
    }
  };

  return {
    project: initialProject,
    past: [],
    future: [],

    mode: 'design',
    leftTab: 'features',
    advancedMode: readStoredBool('uistudio_advanced_mode', false),
    showLeftSidebar: readStoredBool('uistudio_show_left_sidebar', true),
    showRightInspector: readStoredBool('uistudio_show_right_inspector', true),
    leftPanelWidth: readStoredWidth('uistudio_left_w', 292, 220, 580),
    rightPanelWidth: readStoredWidth('uistudio_right_w', 312, 250, 520),
    playPanelWidth: readStoredWidth('uistudio_play_w', 312, 240, 480),
    activeFeatureId: initialFeatureId,
    activeScreenId: initialScreenId,
    selectedScreenIds: initialScreenId ? [initialScreenId] : [],
    screenSelectionAnchorId: initialScreenId,
    screenSelectionFocused: false,
    activeAlternativeId: null,
    editingPrefabId: null,
    selectedNodeIds: initialScreenId
      ? [initialProject.screens[initialScreenId].rootNodeId]
      : [],
    nodeSelectionAnchorId: initialScreenId
      ? initialProject.screens[initialScreenId].rootNodeId
      : null,
    activeTool: 'select',
    showAnchors: true,
    showGrid: true,
    showComments: readStoredBool('uistudio_show_comments', true),
    showResolvedComments: false,
    activeCommentId: null,
    hoveredCommentId: null,
    commentAuthor: readStoredString('uistudio_comment_author', ''),
    zoom: 0.36,
    pan: { x: 0, y: 0 },
    navigationInputMode: normalizeNavigationInputMode(
      readStoredString('uistudio_nav_input_mode', 'auto')
    ),
    flowFilterFeatureId: null,
    flowViewMode: 'view',
    alignmentReference: (() => {
      const raw = readStoredString('uistudio_align_reference', 'auto');
      return raw === 'selection' ||
        raw === 'keyObject' ||
        raw === 'parent' ||
        raw === 'canvas'
        ? raw
        : 'auto';
    })(),
    alignmentSyncAnchor: readStoredBool('uistudio_align_sync_anchor', false),
    editorHiddenNodesByView: readStoredEditorHiddenNodes(),

    bridgeOnline: false,
    workspaceConfigured: false,
    workspaceRootPath: null,
    workspaceModalOpen: false,
    unityEditorConnected: false,
    defaultUnityProjectPath: null,
    defaultUnityScanFolders: null,
    saveStatus: 'saved',
    projectList: [],
    activeProjectDir: null,
    recentProjects: [],
    hasLoadedWorkspaceProjects: false,
    savedDevicePresets: readStoredDevicePresets(),
    projectLoading: null,
    settingsModal: {
      open: false,
      initialTab: 'general',
    },
    shortcutsModalOpen: false,
    hierarchySearchFocusTrigger: 0,
    unityCatalogPrefabs: [],
    unityPrefabContentHashes: {},
    activeUnitySyncJob: null,
    unitySyncModalOpen: false,
    agentPluginModalOpen: false,
    exportModalOpen: false,
    exportPreselectedFeatureIds: null,
    exportImageTarget: null,
    importUnityPrefabModal: {
      open: false,
      preselectedPrefabId: null,
      preselectedFeatureId: null,
    },
    nineSliceSpriteId: null,
    toastMessage: null,

    nodeClipboard: null,
    componentClipboard: null,
    rectTransformClipboard: null,
    styleClipboard: null,
    colorClipboard: null,
    paddingClipboard: null,
    nineSliceClipboard: null,
    playStartTarget: null,
    hierarchyRevealRequest: null,

    showToast: (msg) => {
      set({ toastMessage: msg });
      const duration = msg.length > 75 ? 4800 : 3200;
      setTimeout(() => {
        if (get().toastMessage === msg) set({ toastMessage: null });
      }, duration);
    },

    toggleEditorNodeHidden: (nodeId) => {
      const state = get();
      const viewKey = getEditorVisibilityViewKey(state);
      const current = state.editorHiddenNodesByView[viewKey] ?? {};
      const nextMap = { ...current };
      if (nextMap[nodeId]) {
        delete nextMap[nodeId];
      } else {
        nextMap[nodeId] = true;
      }
      const nextAll = { ...state.editorHiddenNodesByView };
      if (Object.keys(nextMap).length > 0) {
        nextAll[viewKey] = nextMap;
      } else {
        delete nextAll[viewKey];
      }
      set({ editorHiddenNodesByView: nextAll });
      writeStoredEditorHiddenNodes(nextAll);
      writeStoredEditorHiddenTimestamp(state.project.id, Date.now());
      if (state.bridgeOnline) {
        scheduleEditorStateSync(state.project.id, nextAll);
      }
    },

    setEditorNodeHidden: (nodeId, hidden) => {
      const state = get();
      const viewKey = getEditorVisibilityViewKey(state);
      const current = state.editorHiddenNodesByView[viewKey] ?? {};
      const nextMap = { ...current };
      if (hidden) {
        nextMap[nodeId] = true;
      } else {
        delete nextMap[nodeId];
      }
      const nextAll = { ...state.editorHiddenNodesByView };
      if (Object.keys(nextMap).length > 0) {
        nextAll[viewKey] = nextMap;
      } else {
        delete nextAll[viewKey];
      }
      set({ editorHiddenNodesByView: nextAll });
      writeStoredEditorHiddenNodes(nextAll);
      writeStoredEditorHiddenTimestamp(state.project.id, Date.now());
      if (state.bridgeOnline) {
        scheduleEditorStateSync(state.project.id, nextAll);
      }
    },

    unhideAllEditorNodes: () => {
      const state = get();
      const viewKey = getEditorVisibilityViewKey(state);
      if (!state.editorHiddenNodesByView[viewKey]) return;
      const nextAll = { ...state.editorHiddenNodesByView };
      delete nextAll[viewKey];
      set({ editorHiddenNodesByView: nextAll });
      writeStoredEditorHiddenNodes(nextAll);
      writeStoredEditorHiddenTimestamp(state.project.id, Date.now());
      if (state.bridgeOnline) {
        scheduleEditorStateSync(state.project.id, nextAll);
      }
    },

    dismissProjectLoading: () => {
      if (loadingDismissTimer) {
        clearTimeout(loadingDismissTimer);
        loadingDismissTimer = null;
      }
      activeLoadId = null;
      set({ projectLoading: null });
    },

    setWorkspaceModalOpen: (open) => {
      const { bridgeOnline, workspaceConfigured } = get();
      if (!open && bridgeOnline && !workspaceConfigured) {
        return; // Mandatory until user declares a root folder or opens a project
      }
      set({ workspaceModalOpen: open });
    },

    setWorkspaceRoot: async (projectsRoot) => {
      const loadId = beginProjectLoading(
        t('loading.title.openingWorkspace'),
        projectsRoot
      );
      try {
        cachedUnityCatalogSummary = null;
        updateProjectLoading(loadId, {
          stage: t('loading.stage.scanningWorkspace'),
          percent: 20,
        });
        const res = await bridgeApi.setWorkspaceRoot(projectsRoot, true);
        const list = res.projects ?? (await bridgeApi.listProjects());
        set({
          workspaceConfigured: true,
          workspaceRootPath: res.projectsRoot,
          workspaceModalOpen: false,
          projectList: list,
          hasLoadedWorkspaceProjects: true,
        });

        if (list.length > 0) {
          const target = list[0];
          updateProjectLoading(loadId, {
            title: target.name,
            subtitle: target.projectDir ?? res.projectsRoot ?? projectsRoot,
            stage: t('loading.stage.readingManifest'),
            percent: 32,
          });
          const loadedRes = await bridgeApi.loadProjectWithProgress(target.id, {
            loadId,
            onDownloadProgress: (received, total) => {
              const pct =
                total > 0 ? 58 + Math.round((received / total) * 16) : 64;
              updateProjectLoading(loadId, {
                stage: t('loading.stage.transferring'),
                detail:
                  total > 0
                    ? `${formatBytesShort(received)} / ${formatBytesShort(total)}`
                    : formatBytesShort(received),
                percent: pct,
              });
            },
          });
          await hydrateLoadedProjectIntoStore(loadedRes.project, loadId, {
            projectDir: loadedRes.projectDir ?? target.projectDir ?? null,
            recentProjects: loadedRes.recentProjects,
            migration: loadedRes.migration,
          });
        } else {
          set({ activeProjectDir: null });
          finishProjectLoading(loadId);
        }

        // Hydrate any cached Unity catalog & workspace defaults inside the newly selected root folder
        try {
          const [wsRes, catRes] = await Promise.all([
            bridgeApi.getWorkspace().catch(() => null),
            bridgeApi.getUnityCatalogSummary(),
          ]);
          if (wsRes) {
            set({
              defaultUnityProjectPath: wsRes.defaultUnityProjectPath ?? null,
              defaultUnityScanFolders: wsRes.defaultUnityScanFolders ?? null,
              ...(wsRes.recentProjects ? { recentProjects: wsRes.recentProjects } : {}),
              ...(wsRes.savedDevicePresets
                ? { savedDevicePresets: wsRes.savedDevicePresets }
                : {}),
            });
          }
          const clientPlatform = detectClientPlatform(
            null,
            window.uistudioDesktop?.platform
          );
          if (
            catRes.catalog &&
            !isForeignOsPath(catRes.catalog.projectPath, clientPlatform)
          ) {
            cachedUnityCatalogSummary = catRes.catalog;
            const hydrated = applyCatalogSummaryToProjectInMemory(
              get().project,
              catRes.catalog
            );
            set({
              project: hydrated,
              unityEditorConnected: catRes.unityEditorConnected,
            });
            lastSavedProjectRef = hydrated;
            ensureAllFontsLoaded(hydrated.assets.fonts);
          }
        } catch {
          // optional
        }

        get().showToast(
          t('toast.featuresRootSet', {
            path: res.projectsRoot ?? projectsRoot,
          })
        );
        return { ok: true, projectsRoot: res.projectsRoot ?? projectsRoot };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        failProjectLoading(loadId, message);
        return {
          ok: false,
          error: message,
        };
      }
    },

    bootstrap: async () => {
      if (bootstrapInFlight) {
        return bootstrapInFlight;
      }
      const runBootstrap = (async () => {
        const loadId = beginProjectLoading(t('loading.title.startingStudio'));
        updateProjectLoading(loadId, {
          stage: t('loading.stage.connectingBridge'),
          percent: 8,
        });
        const health = await bridgeApi.checkHealth();
        if (health?.ok) {
        set({
          bridgeOnline: true,
          workspaceConfigured: Boolean(health.workspaceConfigured),
          workspaceRootPath: health.projectsRoot ?? null,
          workspaceModalOpen: !health.workspaceConfigured,
          unityEditorConnected: health.unityEditorConnected,
          defaultUnityProjectPath: health.defaultUnityProjectPath,
          defaultUnityScanFolders: health.defaultUnityScanFolders ?? null,
          ...(health.recentProjects ? { recentProjects: health.recentProjects } : {}),
          ...(health.savedDevicePresets
            ? { savedDevicePresets: health.savedDevicePresets }
            : {}),
        });

        // Connect WebSocket for live Unity Editor & workspace notifications
        try {
          const wsProtocol =
            window.location.protocol === 'https:' ? 'wss:' : 'ws:';
          const ws = new WebSocket(`${wsProtocol}//${window.location.host}/ws`);
          ws.onmessage = async (ev) => {
            try {
              const msg = JSON.parse(String(ev.data)) as {
                event: string;
                payload?: Record<string, unknown>;
              };
              if (msg.event === 'project:load-progress') {
                const payloadLoadId =
                  typeof msg.payload?.loadId === 'string'
                    ? msg.payload.loadId
                    : null;
                if (payloadLoadId && payloadLoadId === activeLoadId) {
                  const stageRaw = String(msg.payload?.stage ?? 'manifest');
                  const completed = Number(msg.payload?.completed ?? 0);
                  const total = Number(msg.payload?.total ?? 0);
                  const rawPct = Number(msg.payload?.percent ?? 0);
                  const currentItem =
                    typeof msg.payload?.currentItem === 'string'
                      ? msg.payload.currentItem
                      : undefined;
                  const mappedPercent = Math.min(
                    58,
                    Math.max(12, Math.round(12 + (rawPct / 100) * 46))
                  );
                  let stageLabel = t('loading.stage.readingManifest');
                  if (stageRaw === 'assets') {
                    stageLabel = t('loading.stage.readingAssets');
                  } else if (stageRaw === 'screens') {
                    stageLabel = t('loading.stage.readingScreens', {
                      completed,
                      total,
                    });
                  } else if (stageRaw === 'templates') {
                    stageLabel = t('loading.stage.readingTemplates', {
                      completed,
                      total,
                    });
                  }
                  updateProjectLoading(payloadLoadId, {
                    stage: stageLabel,
                    detail: currentItem,
                    percent: mappedPercent,
                  });
                }
              } else if (msg.event === 'unity:editor-status') {
                set({
                  unityEditorConnected: Boolean(msg.payload?.connected),
                });
              } else if (msg.event === 'unity:sync-job') {
                const job = msg.payload as unknown as UnitySyncJobSnapshot;
                if (job && typeof job.jobId === 'string') {
                  set({ activeUnitySyncJob: job });
                }
              } else if (msg.event === 'unity:catalog-updated') {
                const res = await bridgeApi.getUnityCatalogSummary();
                if (res.catalog) {
                  get().mergeUnityCatalogSummary(res.catalog);
                  set({ unityEditorConnected: res.unityEditorConnected });
                  const stats = res.catalog.lastSyncStats;
                  if (
                    stats &&
                    stats.added === 0 &&
                    stats.modified === 0 &&
                    stats.removed === 0
                  ) {
                    get().showToast(t('toast.unityAlreadyUpToDate'));
                  } else if (stats) {
                    get().showToast(
                      t('toast.unitySyncStats', {
                        added: stats.added,
                        modified: stats.modified,
                        removed: stats.removed,
                      })
                    );
                  } else {
                    get().showToast(
                      t('toast.unitySyncedCounts', {
                        sprites: res.catalog.sprites.length,
                        fonts: res.catalog.fonts.length,
                        prefabs: res.catalog.prefabs.length,
                      })
                    );
                  }
                }
              } else if (msg.event === 'workspace:changed') {
                const nextRoot =
                  typeof msg.payload?.projectsRoot === 'string'
                    ? msg.payload.projectsRoot
                    : null;
                set({
                  workspaceConfigured: Boolean(nextRoot),
                  workspaceRootPath: nextRoot,
                  workspaceModalOpen: !nextRoot,
                });
              } else if (
                (msg.event === 'project:saved' ||
                  msg.event === 'project:migrated' ||
                  msg.event === 'project:restored' ||
                  msg.event === 'screen:saved' ||
                  msg.event === 'template:saved' ||
                  msg.event === 'project:created' ||
                  msg.event === 'project:deleted') &&
                msg.payload?.originClientId !== BRIDGE_CLIENT_ID
              ) {
                const targetProjectId =
                  typeof msg.payload?.projectId === 'string'
                    ? msg.payload.projectId
                    : null;
                const current = get();
                // Skip full workspace directory scan on single-screen/template live edits
                if (
                  msg.event !== 'screen:saved' &&
                  msg.event !== 'template:saved'
                ) {
                  const list = await bridgeApi.listProjects().catch(() => null);
                  if (list) {
                    set({ projectList: list });
                  }
                }

                if (
                  targetProjectId &&
                  current.project.id === targetProjectId &&
                  msg.event !== 'project:deleted' &&
                  msg.event !== 'project:migrated'
                ) {
                  if (
                    msg.event === 'screen:saved' &&
                    typeof msg.payload?.screenId === 'string'
                  ) {
                    const screenRes = await bridgeApi
                      .loadScreen(targetProjectId, msg.payload.screenId)
                      .catch(() => null);
                    if (screenRes?.screen) {
                      let applied = false;
                      set((s) => {
                        if (s.project.id !== targetProjectId) return s;
                        applied = true;
                        const nextProj: UIStudioProject = {
                          ...s.project,
                          updatedAt: screenRes.updatedAt || s.project.updatedAt,
                          screens: {
                            ...s.project.screens,
                            [screenRes.screen.id]: screenRes.screen,
                          },
                        };
                        if (lastSavedProjectRef?.id === targetProjectId) {
                          lastSavedProjectRef = {
                            ...lastSavedProjectRef,
                            updatedAt: nextProj.updatedAt,
                            screens: {
                              ...lastSavedProjectRef.screens,
                              [screenRes.screen.id]: screenRes.screen,
                            },
                          };
                        }
                        return { project: nextProj };
                      });
                      if (applied) {
                        get().showToast(`Synced screen "${screenRes.screen.name}"`);
                      }
                    }
                  } else if (
                    msg.event === 'template:saved' &&
                    typeof msg.payload?.templateId === 'string'
                  ) {
                    const tplRes = await bridgeApi
                      .loadTemplate(targetProjectId, msg.payload.templateId)
                      .catch(() => null);
                    if (tplRes?.prefab) {
                      let applied = false;
                      set((s) => {
                        if (s.project.id !== targetProjectId) return s;
                        applied = true;
                        const nextProj: UIStudioProject = {
                          ...s.project,
                          updatedAt: tplRes.updatedAt || s.project.updatedAt,
                          prefabs: {
                            ...s.project.prefabs,
                            [tplRes.prefab.id]: tplRes.prefab,
                          },
                        };
                        if (lastSavedProjectRef?.id === targetProjectId) {
                          lastSavedProjectRef = {
                            ...lastSavedProjectRef,
                            updatedAt: nextProj.updatedAt,
                            prefabs: {
                              ...lastSavedProjectRef.prefabs,
                              [tplRes.prefab.id]: tplRes.prefab,
                            },
                          };
                        }
                        return { project: nextProj };
                      });
                      if (applied) {
                        get().showToast(`Synced template "${tplRes.prefab.name}"`);
                      }
                    }
                  } else {
                    const reloaded = await bridgeApi
                      .loadProject(targetProjectId)
                      .catch(() => null);
                    if (reloaded) {
                      const effectiveReloaded =
                        applyCatalogSummaryToProjectInMemory(
                          reloaded,
                          cachedUnityCatalogSummary
                        );
                      await ensureAllFontsLoaded(effectiveReloaded.assets.fonts);
                      const keepScreen =
                        current.activeScreenId &&
                        effectiveReloaded.screens[current.activeScreenId]
                          ? current.activeScreenId
                          : effectiveReloaded.features[
                              effectiveReloaded.featureOrder[0] ??
                                Object.keys(effectiveReloaded.features)[0] ??
                                ''
                            ]?.screenIds[0] ??
                            Object.keys(effectiveReloaded.screens)[0] ??
                            null;
                      const keepAlt =
                        keepScreen &&
                        current.activeAlternativeId &&
                        effectiveReloaded.screens[keepScreen]?.alternatives?.[
                          current.activeAlternativeId
                        ]
                          ? current.activeAlternativeId
                          : null;
                      const keepFeature =
                        keepScreen && effectiveReloaded.screens[keepScreen]
                          ? effectiveReloaded.screens[keepScreen].featureId
                          : effectiveReloaded.featureOrder[0] ??
                            Object.keys(effectiveReloaded.features)[0] ??
                            null;
                      if (msg.event === 'project:restored') {
                        if (saveTimer) {
                          clearTimeout(saveTimer);
                          saveTimer = null;
                        }
                        saveQueued = false;
                      }
                      set({
                        project: effectiveReloaded,
                        ...(msg.event === 'project:restored'
                          ? {
                              past: [],
                              future: [],
                              selectedNodeIds: keepScreen
                                ? [effectiveReloaded.screens[keepScreen].rootNodeId]
                                : [],
                              activeCommentId: null,
                              hoveredCommentId: null,
                              saveStatus: 'saved' as const,
                            }
                          : {}),
                        activeFeatureId: keepFeature,
                        activeScreenId: keepScreen,
                        selectedScreenIds: keepScreen ? [keepScreen] : [],
                        screenSelectionAnchorId: keepScreen,
                        activeAlternativeId: keepAlt,
                        editingPrefabId:
                          current.editingPrefabId &&
                          effectiveReloaded.prefabs[current.editingPrefabId]
                            ? current.editingPrefabId
                            : null,
                      });
                      lastSavedProjectRef = effectiveReloaded;
                      get().showToast(`Synced project "${effectiveReloaded.name}"`);
                    }
                  }
                }
              }
            } catch {
              // ignore malformed WS frames
            }
          };
        } catch {
          // WS optional
        }

        // Block loading/saving until the user explicitly declares a root folder or opens a project
        if (!health.workspaceConfigured) {
          dismissIfCurrentLoad(loadId);
          return;
        }

        try {
          updateProjectLoading(loadId, {
            title: t('loading.title.openingWorkspace'),
            subtitle: health.projectsRoot ?? undefined,
            stage: t('loading.stage.scanningWorkspace'),
            percent: 16,
          });
          const list = await bridgeApi.listProjects();
          set({ projectList: list, hasLoadedWorkspaceProjects: true });
          if (list.length > 0) {
            const target = list[0];
            updateProjectLoading(loadId, {
              title: target.name,
              subtitle: target.projectDir ?? health.projectsRoot ?? undefined,
              stage: t('loading.stage.readingManifest'),
              percent: 24,
            });
            const loadedRes = await bridgeApi.loadProjectWithProgress(target.id, {
              loadId,
              onDownloadProgress: (received, total) => {
                const pct =
                  total > 0 ? 58 + Math.round((received / total) * 16) : 64;
                updateProjectLoading(loadId, {
                  stage: t('loading.stage.transferring'),
                  detail:
                    total > 0
                      ? `${formatBytesShort(received)} / ${formatBytesShort(total)}`
                      : formatBytesShort(received),
                  percent: pct,
                });
              },
            });
            await hydrateLoadedProjectIntoStore(loadedRes.project, loadId, {
              projectDir: loadedRes.projectDir ?? target.projectDir ?? null,
              recentProjects: loadedRes.recentProjects,
              migration: loadedRes.migration,
            });
          } else {
            finishProjectLoading(loadId);
          }

          // Auto-hydrate any already-synced Unity catalog summary & active sync job from Bridge
          try {
            const [catRes, activeJobRes] = await Promise.all([
              bridgeApi.getUnityCatalogSummary(),
              bridgeApi.getActiveUnitySyncJob().catch(() => ({ job: null })),
            ]);
            if (catRes.catalog) {
              const clientPlatform = detectClientPlatform(
                null,
                window.uistudioDesktop?.platform
              );
              const catalogIsForeign = isForeignOsPath(
                catRes.catalog.projectPath,
                clientPlatform
              );
              const currentLinkPath = get().project.unityLink?.projectPath;
              const currentLinkIsForeign = isForeignOsPath(
                currentLinkPath,
                clientPlatform
              );
              const norm = (p: string) =>
                p.trim().replace(/[\\/]+$/, '').toLowerCase();
              if (
                !catalogIsForeign &&
                (!currentLinkPath ||
                  currentLinkIsForeign ||
                  norm(currentLinkPath) === norm(catRes.catalog.projectPath))
              ) {
                cachedUnityCatalogSummary = catRes.catalog;
                const hydrated = applyCatalogSummaryToProjectInMemory(
                  get().project,
                  catRes.catalog
                );
                set({ project: hydrated });
                lastSavedProjectRef = hydrated;
                ensureAllFontsLoaded(hydrated.assets.fonts);
              }
              set({ unityEditorConnected: catRes.unityEditorConnected });
            }
            if (activeJobRes.job) {
              set({ activeUnitySyncJob: activeJobRes.job });
            }
          } catch {
            // optional
          }

          return;
        } catch {
          dismissIfCurrentLoad(loadId);
          // fall through to IndexedDB
        }
      }

      // Offline fallback: IndexedDB
      dismissIfCurrentLoad(loadId);
      const cached = await idbLoadLatestProject();
      if (cached) {
        const featId = cached.featureOrder[0] ?? Object.keys(cached.features)[0] ?? null;
        const scrId = featId
          ? cached.features[featId]?.screenIds[0] ?? Object.keys(cached.screens)[0] ?? null
          : Object.keys(cached.screens)[0] ?? null;
        const prunedOffline = pruneStaleHiddenNodesForProject(
          get().editorHiddenNodesByView,
          cached
        );
        if (prunedOffline !== get().editorHiddenNodesByView) {
          writeStoredEditorHiddenNodes(prunedOffline);
        }
        set({
          project: cached,
          activeFeatureId: featId,
          activeScreenId: scrId,
          selectedScreenIds: scrId ? [scrId] : [],
          screenSelectionAnchorId: scrId,
          screenSelectionFocused: false,
          selectedNodeIds: scrId ? [cached.screens[scrId].rootNodeId] : [],
          editorHiddenNodesByView: prunedOffline,
          saveStatus: 'offline-saved',
        });
        ensureAllFontsLoaded(cached.assets.fonts);
      }
      })();
      bootstrapInFlight = runBootstrap;
      try {
        await runBootstrap;
      } finally {
        if (bootstrapInFlight === runBootstrap) {
          bootstrapInFlight = null;
        }
      }
    },

    createNewProject: async (name, targetDir) => {
      const cleanName = name.trim() || 'Untitled Project';
      const loadId = beginProjectLoading(cleanName, targetDir);
      try {
        updateProjectLoading(loadId, {
          stage: t('loading.stage.creatingProject'),
          percent: 30,
        });
        const fresh = createBlankProject(cleanName);
        const { defaultUnityProjectPath, defaultUnityScanFolders } = get();
        if (defaultUnityProjectPath) {
          fresh.unityLink = {
            projectPath: defaultUnityProjectPath,
            scanFolders:
              defaultUnityScanFolders && defaultUnityScanFolders.length > 0
                ? [...defaultUnityScanFolders]
                : ['Assets'],
          };
        }

        let createdProject = fresh;
        let projectDir: string | null = targetDir ?? null;
        let recentProjects: RecentProjectEntry[] | undefined;
        let nextList: BridgeProjectSummary[] | undefined;
        let saveStatus: StudioState['saveStatus'] = 'offline-saved';

        await idbSaveProject(fresh);
        if (get().bridgeOnline) {
          try {
            updateProjectLoading(loadId, {
              stage: t('loading.stage.savingProject'),
              percent: 62,
            });
            const res = await bridgeApi.createProject(fresh.name, fresh, targetDir);
            createdProject = res.project;
            projectDir = res.projectDir ?? projectDir;
            recentProjects = res.recentProjects;
            nextList = await bridgeApi.listProjects();
            saveStatus = 'saved';
          } catch {
            saveStatus = 'offline-saved';
          }
        }

        await hydrateLoadedProjectIntoStore(createdProject, loadId, {
          projectDir,
          recentProjects,
          projectList: nextList,
          saveStatus,
        });
        get().showToast(t('toast.createdProject', { name: createdProject.name }));
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        failProjectLoading(loadId, msg, () => void get().createNewProject(name, targetDir));
      }
    },

    openProjectById: async (id) => {
      if (!get().bridgeOnline) return;
      const summary = get().projectList.find((p) => p.id === id);
      const loadId = beginProjectLoading(
        summary?.name ?? id,
        summary?.projectDir
      );
      try {
        const res = await bridgeApi.loadProjectWithProgress(id, {
          loadId,
          onDownloadProgress: (received, total) => {
            const pct =
              total > 0 ? 58 + Math.round((received / total) * 16) : 64;
            updateProjectLoading(loadId, {
              stage: t('loading.stage.transferring'),
              detail:
                total > 0
                  ? `${formatBytesShort(received)} / ${formatBytesShort(total)}`
                  : formatBytesShort(received),
              percent: pct,
            });
          },
        });
        await hydrateLoadedProjectIntoStore(res.project, loadId, {
          projectDir: res.projectDir ?? summary?.projectDir ?? null,
          recentProjects: res.recentProjects,
          migration: res.migration,
        });
        if (!res.migration) {
          get().showToast(t('toast.openedProject', { name: res.project.name }));
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        failProjectLoading(loadId, msg, () => void get().openProjectById(id));
      }
    },

    openProjectFromPath: async (targetPath, options) => {
      const trimmed = targetPath.trim();
      if (!trimmed) {
        return { ok: false, error: t('modal.workspace.emptyError') };
      }
      const loadId = beginProjectLoading(
        options?.projectName ||
          trimmed.split(/[\\/]/).filter(Boolean).pop() ||
          t('loading.title.openingProject'),
        trimmed
      );
      try {
        updateProjectLoading(loadId, {
          stage: t('loading.stage.inspectingFolder'),
          percent: 14,
        });
        const response = await bridgeApi.openProjectAtPath(trimmed, {
          loadId,
          createIfEmpty: options?.createIfEmpty,
          projectName: options?.projectName,
          onDownloadProgress: (received, total) => {
            const pct =
              total > 0 ? 58 + Math.round((received / total) * 16) : 64;
            updateProjectLoading(loadId, {
              stage: t('loading.stage.transferring'),
              detail:
                total > 0
                  ? `${formatBytesShort(received)} / ${formatBytesShort(total)}`
                  : formatBytesShort(received),
              percent: pct,
            });
          },
        });

        if (response.kind === 'opened') {
          await hydrateLoadedProjectIntoStore(response.project, loadId, {
            projectDir: response.projectDir,
            recentProjects: response.recentProjects,
            projectList: response.projects,
            migration: response.migration,
          });
          if (!response.migration) {
            get().showToast(
              t('toast.openedProject', { name: response.project.name })
            );
          }
          return { ok: true, response };
        }

        // multi-project or empty-folder: dismiss loading cleanly so UI can prompt user
        get().dismissProjectLoading();
        return { ok: true, response };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        failProjectLoading(loadId, msg, () =>
          void get().openProjectFromPath(targetPath, options)
        );
        return { ok: false, error: msg };
      }
    },

    clearRecentProjects: async () => {
      if (get().bridgeOnline) {
        await bridgeApi.clearRecentProjects().catch(() => undefined);
      }
      set({ recentProjects: [] });
    },

    renameProject: async (newName, projectId) => {
      const cleaned = newName.trim();
      if (!cleaned) return;
      const state = get();
      const targetId = projectId ?? state.project.id;

      if (targetId === state.project.id) {
        if (state.project.name === cleaned) return;
        state.commitProject((draft) => {
          draft.name = cleaned;
        });
        set((s) => ({
          projectList: s.projectList.map((p) =>
            p.id === targetId ? { ...p, name: cleaned } : p
          ),
          recentProjects: s.recentProjects.map((r) =>
            r.id === targetId ? { ...r, name: cleaned } : r
          ),
        }));
        await get().saveNow();
        if (get().bridgeOnline) {
          const [list, recent] = await Promise.all([
            bridgeApi.listProjects().catch(() => null),
            bridgeApi.getRecentProjects().catch(() => null),
          ]);
          set((s) => ({
            ...(list ? { projectList: list } : {}),
            ...(recent ? { recentProjects: recent } : {}),
            project: s.project,
          }));
        }
        get().showToast(t('toast.renamedProject', { name: cleaned }));
        return;
      }

      // Renaming another non-active project in the list via Bridge
      if (!state.bridgeOnline) return;
      try {
        const loaded = await bridgeApi.loadProject(targetId);
        if (loaded.name === cleaned) return;
        await bridgeApi.saveProject({
          ...loaded,
          name: cleaned,
          updatedAt: new Date().toISOString(),
        });
        const [list, recent] = await Promise.all([
          bridgeApi.listProjects(),
          bridgeApi.getRecentProjects().catch(() => get().recentProjects),
        ]);
        set({ projectList: list, recentProjects: recent });
        get().showToast(t('toast.renamedProject', { name: cleaned }));
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : String(err));
      }
    },

    deleteProjectById: async (id, unlinkOnly = false) => {
      const { bridgeOnline, projectList, project } = get();
      if (!bridgeOnline) return;
      const targetName =
        projectList.find((p) => p.id === id)?.name ??
        (project.id === id ? project.name : id);
      try {
        await bridgeApi.deleteProject(id, unlinkOnly);
        const [list, recent] = await Promise.all([
          bridgeApi.listProjects(),
          bridgeApi.getRecentProjects().catch(() => get().recentProjects),
        ]);
        set({ projectList: list, recentProjects: recent });

        if (project.id === id) {
          if (list.length > 0) {
            await get().openProjectById(list[0].id);
          } else {
            const blank = createBlankProject('Untitled Project');
            const featId = blank.featureOrder[0] ?? null;
            const scrId = featId ? blank.features[featId]?.screenIds[0] ?? null : null;
            set({
              project: blank,
              past: [],
              future: [],
              activeFeatureId: featId,
              activeScreenId: scrId,
              selectedScreenIds: scrId ? [scrId] : [],
              screenSelectionAnchorId: scrId,
              screenSelectionFocused: false,
              activeAlternativeId: null,
              editingPrefabId: null,
              activeProjectDir: null,
              selectedNodeIds: scrId ? [blank.screens[scrId].rootNodeId] : [],
              saveStatus: 'saved',
            });
            lastSavedProjectRef = null;
          }
        }
        get().showToast(t('toast.deletedProject', { name: targetName }));
      } catch (err) {
        get().showToast(
          t('toast.deleteProjectFailed', {
            error: err instanceof Error ? err.message : String(err),
          })
        );
      }
    },

    restoreProjectFromBackup: async (projectId, snapshotId, targetDir) => {
      if (!get().bridgeOnline) {
        return { ok: false, error: 'Bridge Server offline' };
      }
      // Cancel any pending debounced autosave so stale state cannot overwrite the restore
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      saveQueued = false;
      try {
        const res = await bridgeApi.restoreProjectBackup(projectId, snapshotId, {
          targetDir,
          createPreRestoreBackup: true,
        });
        if (res.project) {
          const restored = applyCatalogSummaryToProjectInMemory(
            res.project,
            cachedUnityCatalogSummary
          );
          const featId =
            restored.featureOrder?.[0] ?? Object.keys(restored.features)[0] ?? null;
          const scrId = featId
            ? restored.features[featId]?.screenIds[0] ??
              Object.keys(restored.screens)[0] ??
              null
            : Object.keys(restored.screens)[0] ?? null;
          lastSavedProjectRef = restored;
          set({
            project: restored,
            past: [],
            future: [],
            activeFeatureId: featId,
            activeScreenId: scrId,
            selectedScreenIds: scrId ? [scrId] : [],
            screenSelectionAnchorId: scrId,
            screenSelectionFocused: false,
            activeAlternativeId: null,
            editingPrefabId: null,
            activeCommentId: null,
            hoveredCommentId: null,
            selectedNodeIds: scrId ? [restored.screens[scrId].rootNodeId] : [],
            activeProjectDir: res.projectDir,
            projectList: res.projects,
            recentProjects: res.recentProjects,
            saveStatus: 'saved',
          });
          ensureAllFontsLoaded(restored.assets.fonts);
        } else {
          set({
            projectList: res.projects,
            recentProjects: res.recentProjects,
          });
        }
        get().showToast(
          t('settings.backups.restoredToast', { name: res.restore.projectName })
        );
        return { ok: true, restoredDir: res.restore.restoredDir };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        get().showToast(
          t('settings.backups.restoreFailedToast', { error: message })
        );
        return { ok: false, error: message };
      }
    },

    importProjectJson: (jsonText) => {
      let raw: unknown;
      try {
        raw = JSON.parse(jsonText);
      } catch (err) {
        return {
          ok: false,
          error: t('store.invalidJsonSyntax'),
          details: [err instanceof Error ? err.message : String(err)],
        };
      }

      const validation = validateProject(raw);
      if (!validation.success) {
        return {
          ok: false,
          error: t('store.manifestValidationFailed', {
            count: validation.error.issues.length,
          }),
          details: validation.error.issues
            .slice(0, 10)
            .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`),
        };
      }

      const parsed = validation.data as UIStudioProject;
      const featId =
        parsed.featureOrder?.[0] ?? Object.keys(parsed.features)[0] ?? null;
      const scrId = featId
        ? parsed.features[featId]?.screenIds[0] ??
          Object.keys(parsed.screens)[0] ??
          null
        : Object.keys(parsed.screens)[0] ?? null;
      set((s) => ({
        past: [...s.past.slice(-MAX_HISTORY + 1), s.project],
        future: [],
        project: parsed,
        activeFeatureId: featId,
        activeScreenId: scrId,
        selectedScreenIds: scrId ? [scrId] : [],
        screenSelectionAnchorId: scrId,
        screenSelectionFocused: false,
        activeAlternativeId: null,
        editingPrefabId: null,
        activeCommentId: null,
        hoveredCommentId: null,
        selectedNodeIds: scrId ? [parsed.screens[scrId].rootNodeId] : [],
      }));
      ensureAllFontsLoaded(parsed.assets.fonts);
      scheduleAutoSave();
      get().showToast(t('toast.importedProject', { name: parsed.name }));
      return {
        ok: true,
        projectName: parsed.name,
        screenCount: Object.keys(parsed.screens).length,
        prefabCount: Object.keys(parsed.prefabs).length,
      };
    },

    saveNow: async () => {
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      if (saveInFlightPromise) {
        saveQueued = true;
        return saveInFlightPromise;
      }
      const runSaveLoop = async () => {
        try {
          while (true) {
            saveQueued = false;
            const { project, bridgeOnline, workspaceConfigured } = get();
            if (bridgeOnline && !workspaceConfigured) {
              set({ workspaceModalOpen: true, saveStatus: 'error' });
              return;
            }
            if (!bridgeOnline) {
              await idbSaveProject(project);
              if (!saveQueued && !saveTimer) {
                set({ saveStatus: 'offline-saved' });
                return;
              }
              if (!saveQueued) return;
              continue;
            }
            try {
              const incremental = detectIncrementalSaveTarget(
                lastSavedProjectRef,
                project
              );
              if (incremental?.kind === 'meta') {
                try {
                  await bridgeApi.saveProjectMeta(project.id, incremental.meta);
                } catch {
                  // Graceful fallback if connected to an older bridge without /meta
                  await bridgeApi.saveProjectAck(project);
                }
              } else if (incremental?.kind === 'screen') {
                const referencedAssets = collectReferencedAssetsFromProject(project, [
                  incremental.screen.nodes,
                  ...Object.values(incremental.screen.alternatives ?? {}).map(
                    (a) => resolveScreenAlternativeTree(incremental.screen, a.id).nodes
                  ),
                ]);
                await bridgeApi.saveScreen(
                  project.id,
                  incremental.screen,
                  project.updatedAt,
                  referencedAssets
                );
              } else if (incremental?.kind === 'template') {
                const referencedAssets = collectReferencedAssetsFromProject(project, [
                  incremental.prefab.nodes,
                ]);
                await bridgeApi.saveTemplate(
                  project.id,
                  incremental.prefab,
                  project.updatedAt,
                  referencedAssets
                );
              } else {
                await bridgeApi.saveProjectAck(project);
              }
              lastSavedProjectRef = project;
              // Do NOT run synchronous main-thread IndexedDB structuredClone of the full project
              // when Bridge Server already persisted to disk! (IDB remains active for offline fallback.)
              if (!saveQueued) {
                if (!saveTimer) {
                  set({ saveStatus: 'saved' });
                }
                return;
              }
            } catch {
              await idbSaveProject(project).catch(() => undefined);
              if (!saveQueued) {
                if (!saveTimer) {
                  set({ saveStatus: 'offline-saved' });
                }
                return;
              }
            }
          }
        } finally {
          saveInFlightPromise = null;
        }
      };
      saveInFlightPromise = runSaveLoop();
      return saveInFlightPromise;
    },

    commitProject: (updater, options) => {
      const current = get().project;
      const next = produce(current, (draft) => {
        updater(draft);
        draft.updatedAt = new Date().toISOString();
      });
      if (next === current) return;
      const skipHistory = Boolean(options?.skipHistory) || historyBatchActive;
      set((s) => ({
        project: next,
        past: skipHistory
          ? s.past
          : [...s.past.slice(-MAX_HISTORY + 1), current],
        future: skipHistory ? s.future : [],
      }));
      scheduleAutoSave();
    },

    pushHistorySnapshot: (snapshot) => {
      const snap = snapshot ?? get().project;
      set((s) => ({
        past: [...s.past.slice(-MAX_HISTORY + 1), snap],
        future: [],
      }));
    },

    beginHistoryBatch: () => {
      if (!historyBatchActive) {
        historyBatchActive = true;
        historyBatchSnapshot = get().project;
      }
    },

    endHistoryBatch: () => {
      if (!historyBatchActive) return;
      const snap = historyBatchSnapshot;
      historyBatchActive = false;
      historyBatchSnapshot = null;
      if (snap && snap !== get().project) {
        set((s) => ({
          past: [...s.past.slice(-MAX_HISTORY + 1), snap],
          future: [],
        }));
      }
    },

    cancelHistoryBatch: () => {
      if (!historyBatchActive) return;
      const snap = historyBatchSnapshot;
      historyBatchActive = false;
      historyBatchSnapshot = null;
      if (snap && snap !== get().project) {
        set({ project: snap });
        scheduleAutoSave();
      }
    },

    undo: () => {
      flushBeforeHistoryAction('undo');
      if (historyBatchActive) {
        const snap = historyBatchSnapshot;
        historyBatchActive = false;
        historyBatchSnapshot = null;
        if (snap && snap !== get().project) {
          const current = get().project;
          const reconciled = reconcileHistoryTransitionState(snap);
          set((s) => ({
            project: snap,
            future: [current, ...s.future.slice(0, MAX_HISTORY - 1)],
            ...reconciled,
          }));
          scheduleAutoSave();
          return;
        }
      }
      historyBatchActive = false;
      historyBatchSnapshot = null;
      const { past, project, future } = get();
      if (past.length === 0) return;
      const prev = past[past.length - 1];
      const reconciled = reconcileHistoryTransitionState(prev);
      set({
        project: prev,
        past: past.slice(0, -1),
        future: [project, ...future.slice(0, MAX_HISTORY - 1)],
        ...reconciled,
      });
      scheduleAutoSave();
    },

    redo: () => {
      flushBeforeHistoryAction('redo');
      if (historyBatchActive) {
        get().endHistoryBatch();
      }
      const { past, project, future } = get();
      if (future.length === 0) return;
      const next = future[0];
      const reconciled = reconcileHistoryTransitionState(next);
      set({
        project: next,
        past: [...past.slice(-MAX_HISTORY + 1), project],
        future: future.slice(1),
        ...reconciled,
      });
      scheduleAutoSave();
    },

    setMode: (mode) => set({ mode }),
    setLeftTab: (leftTab) => set({ leftTab }),
    setAdvancedMode: (enabled) => {
      try {
        window.localStorage.setItem('uistudio_advanced_mode', String(enabled));
      } catch {
        // ignore storage errors
      }
      set((s) => ({
        advancedMode: enabled,
        activeTool:
          !enabled &&
          (s.activeTool === 'Canvas' ||
            s.activeTool === 'HorizontalLayout' ||
            s.activeTool === 'VerticalLayout' ||
            s.activeTool === 'GridLayout')
            ? 'select'
            : s.activeTool,
      }));
      get().showToast(
        enabled ? t('toast.advancedModeOn') : t('toast.advancedModeOff')
      );
    },
    setShowLeftSidebar: (show) => {
      try {
        window.localStorage.setItem('uistudio_show_left_sidebar', String(show));
      } catch {}
      set({ showLeftSidebar: show });
    },
    setShowRightInspector: (show) => {
      try {
        window.localStorage.setItem('uistudio_show_right_inspector', String(show));
      } catch {}
      set({ showRightInspector: show });
    },
    resetPanelLayout: () => {
      try {
        window.localStorage.setItem('uistudio_show_left_sidebar', 'true');
        window.localStorage.setItem('uistudio_show_right_inspector', 'true');
        window.localStorage.setItem('uistudio_left_w', '292');
        window.localStorage.setItem('uistudio_right_w', '312');
      } catch {}
      set({
        showLeftSidebar: true,
        showRightInspector: true,
        leftPanelWidth: 292,
        rightPanelWidth: 312,
      });
    },
    openSettingsModal: (tab = 'general') =>
      set({ settingsModal: { open: true, initialTab: tab } }),
    closeSettingsModal: () =>
      set((s) => ({ settingsModal: { ...s.settingsModal, open: false } })),
    setShortcutsModalOpen: (shortcutsModalOpen) => set({ shortcutsModalOpen }),
    triggerHierarchySearchFocus: () =>
      set((s) => ({
        mode: 'design',
        showLeftSidebar: true,
        leftTab: 'hierarchy',
        hierarchySearchFocusTrigger: s.hierarchySearchFocusTrigger + 1,
      })),
    setLeftPanelWidth: (width) => {
      const clamped = Math.round(Math.min(580, Math.max(220, width)));
      try { window.localStorage.setItem('uistudio_left_w', String(clamped)); } catch {}
      set({ leftPanelWidth: clamped });
    },
    setRightPanelWidth: (width) => {
      const clamped = Math.round(Math.min(520, Math.max(250, width)));
      try { window.localStorage.setItem('uistudio_right_w', String(clamped)); } catch {}
      set({ rightPanelWidth: clamped });
    },
    setPlayPanelWidth: (width) => {
      const clamped = Math.round(Math.min(480, Math.max(240, width)));
      try { window.localStorage.setItem('uistudio_play_w', String(clamped)); } catch {}
      set({ playPanelWidth: clamped });
    },
    setActiveTool: (activeTool) =>
      set((s) => {
        if (activeTool === 'comment' && s.editingPrefabId) {
          return s;
        }
        if (activeTool === 'comment' && !s.showComments) {
          try {
            window.localStorage.setItem('uistudio_show_comments', 'true');
          } catch {}
          return { activeTool, showComments: true };
        }
        return { activeTool };
      }),
    setZoom: (zoom) => set({ zoom: clampViewportZoom(zoom) }),
    setPan: (pan) => set({ pan }),
    setViewport: (zoom, pan) => set({ zoom: clampViewportZoom(zoom), pan }),
    setNavigationInputMode: (mode) => {
      const normalized = normalizeNavigationInputMode(mode);
      try {
        window.localStorage.setItem('uistudio_nav_input_mode', normalized);
      } catch {
        // ignore storage errors
      }
      set({ navigationInputMode: normalized });
    },
    setShowAnchors: (showAnchors) => set({ showAnchors }),
    setShowGrid: (showGrid) => set({ showGrid }),
    setShowComments: (showComments) => {
      try {
        window.localStorage.setItem('uistudio_show_comments', String(showComments));
      } catch {}
      set((s) => ({
        showComments,
        activeCommentId: showComments ? s.activeCommentId : null,
      }));
    },
    setShowResolvedComments: (showResolvedComments) =>
      set({ showResolvedComments }),
    setActiveCommentId: (activeCommentId) => set({ activeCommentId }),
    setHoveredCommentId: (hoveredCommentId) => set({ hoveredCommentId }),
    setCommentAuthor: (author) => {
      const cleaned = author.trim().slice(0, 48);
      try {
        window.localStorage.setItem('uistudio_comment_author', cleaned);
      } catch {}
      set({ commentAuthor: cleaned });
    },
    setFlowFilterFeatureId: (flowFilterFeatureId) => set({ flowFilterFeatureId }),
    setFlowViewMode: (flowViewMode) => set({ flowViewMode }),

    setActiveDevicePreset: (presetId) => {
      get().commitProject(
        (draft) => {
          draft.activeDevicePresetId = presetId;
        },
        { skipHistory: true }
      );
    },

    addDevicePreset: (input, options) => {
      const width = Math.max(100, Math.round(input.width));
      const height = Math.max(100, Math.round(input.height));
      const cleanName =
        input.name.trim() ||
        `${formatAspectRatio(width, height)} (${width}×${height})`;
      const baseId =
        input.id?.trim() ||
        cleanName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') ||
        createId('dev');

      const existingIds = new Set(get().project.devicePresets.map((p) => p.id));
      let finalId = baseId;
      if (existingIds.has(finalId) && !input.id) {
        finalId = `${baseId}-${Date.now().toString(36).slice(-4)}`;
      }

      const preset: DevicePreset = {
        id: finalId,
        name: cleanName,
        width,
        height,
        dpi: input.dpi && input.dpi > 0 ? Math.round(input.dpi) : 96,
        category: input.category ?? 'custom',
      };

      get().commitProject(
        (draft) => {
          const idx = draft.devicePresets.findIndex((p) => p.id === preset.id);
          if (idx >= 0) {
            draft.devicePresets[idx] = preset;
          } else {
            draft.devicePresets.push(preset);
          }
          if (options?.setActive !== false) {
            draft.activeDevicePresetId = preset.id;
          }
        },
        { skipHistory: true }
      );

      if (options?.saveGlobally) {
        void get().saveDevicePresetGlobally(preset);
      }

      return preset;
    },

    updateDevicePreset: (presetId, patch) => {
      get().commitProject(
        (draft) => {
          const target = draft.devicePresets.find((p) => p.id === presetId);
          if (!target) return;
          if (patch.name !== undefined && patch.name.trim()) {
            target.name = patch.name.trim();
          }
          if (patch.width !== undefined && Number.isFinite(patch.width) && patch.width >= 100) {
            target.width = Math.round(patch.width);
          }
          if (patch.height !== undefined && Number.isFinite(patch.height) && patch.height >= 100) {
            target.height = Math.round(patch.height);
          }
          if (patch.dpi !== undefined && Number.isFinite(patch.dpi) && patch.dpi > 0) {
            target.dpi = Math.round(patch.dpi);
          }
          if (patch.category !== undefined) {
            target.category = patch.category;
          }
        },
        { skipHistory: true }
      );
    },

    removeDevicePreset: (presetId) => {
      const current = get().project.devicePresets;
      if (current.length <= 1) return false;
      if (!current.some((p) => p.id === presetId)) return false;
      get().commitProject(
        (draft) => {
          draft.devicePresets = draft.devicePresets.filter((p) => p.id !== presetId);
          if (
            draft.activeDevicePresetId === presetId &&
            draft.devicePresets.length > 0
          ) {
            draft.activeDevicePresetId = draft.devicePresets[0].id;
          }
        },
        { skipHistory: true }
      );
      return true;
    },

    resetDevicePresetsToDefault: () => {
      get().commitProject(
        (draft) => {
          draft.devicePresets = DEFAULT_DEVICE_PRESETS.map((p) => ({ ...p }));
          draft.activeDevicePresetId = DEFAULT_DEVICE_PRESETS[0].id;
        },
        { skipHistory: true }
      );
    },

    flipActiveDeviceOrientation: () => {
      const { project } = get();
      const active =
        project.devicePresets.find((p) => p.id === project.activeDevicePresetId) ??
        project.devicePresets[0];
      if (!active || active.width === active.height) return;

      const nextW = active.height;
      const nextH = active.width;
      const existingSwapped = project.devicePresets.find(
        (p) => p.width === nextW && p.height === nextH
      );
      if (existingSwapped) {
        get().setActiveDevicePreset(existingSwapped.id);
        return;
      }

      // Swap dimensions in-place on the active preset if it's already a rotated variant,
      // otherwise create/switch to a clean rotated twin so the original preset stays intact.
      if (active.id.endsWith('-rotated')) {
        const baseId = active.id.slice(0, -'-rotated'.length);
        const basePreset = project.devicePresets.find((p) => p.id === baseId);
        if (basePreset) {
          get().setActiveDevicePreset(basePreset.id);
          return;
        }
      }

      const cleanBaseName = active.name.replace(/\s*\(\d+\s*[×x]\s*\d+\)\s*$/, '').trim();
      get().addDevicePreset(
        {
          id: `${active.id}-rotated`,
          name: `${cleanBaseName} (${nextW}×${nextH})`,
          width: nextW,
          height: nextH,
          dpi: active.dpi,
          category: active.category,
        },
        { setActive: true }
      );
    },

    saveDevicePresetGlobally: async (preset) => {
      const prev = get().savedDevicePresets;
      const next = [
        ...prev.filter((p) => p.id !== preset.id),
        preset,
      ];
      writeStoredDevicePresets(next);
      set({ savedDevicePresets: next });
      if (get().bridgeOnline) {
        try {
          const persisted = await bridgeApi.saveUserDevicePresets(next);
          writeStoredDevicePresets(persisted);
          set({ savedDevicePresets: persisted });
        } catch {
          // localStorage fallback already saved
        }
      }
    },

    removeSavedDevicePreset: async (presetId) => {
      const next = get().savedDevicePresets.filter((p) => p.id !== presetId);
      writeStoredDevicePresets(next);
      set({ savedDevicePresets: next });
      if (get().bridgeOnline) {
        try {
          const persisted = await bridgeApi.saveUserDevicePresets(next);
          writeStoredDevicePresets(persisted);
          set({ savedDevicePresets: persisted });
        } catch {
          // localStorage fallback already saved
        }
      }
    },

    updateCanvasConfig: (partial) => {
      get().commitProject((draft) => {
        Object.assign(draft.canvasConfig, partial);
      });
    },

    resetCanvasConfig: () => {
      get().commitProject((draft) => {
        draft.canvasConfig = {
          ...DEFAULT_CANVAS_CONFIG,
          referenceResolution: { ...DEFAULT_CANVAS_CONFIG.referenceResolution },
        };
      });
    },

    setColorClipboard: (colorClipboard) =>
      set({ colorClipboard: colorClipboard ? { ...colorClipboard } : null }),

    setPaddingClipboard: (paddingClipboard) =>
      set({ paddingClipboard: paddingClipboard ? { ...paddingClipboard } : null }),

    setNineSliceClipboard: (nineSliceClipboard) =>
      set({
        nineSliceClipboard: nineSliceClipboard ? { ...nineSliceClipboard } : null,
      }),

    startPlayFromScreen: (screenId, alternativeId = null) => {
      const sc = get().project.screens[screenId];
      if (!sc) return;
      const validAlt =
        alternativeId && sc.alternatives?.[alternativeId] ? alternativeId : null;
      set({
        activeFeatureId: sc.featureId,
        activeScreenId: sc.id,
        activeAlternativeId: validAlt,
        playStartTarget: { screenId: sc.id, alternativeId: validAlt },
        mode: 'play',
      });
    },

    clearPlayStartTarget: () => set({ playStartTarget: null }),

    revealNodeInHierarchy: (nodeId) => {
      set((s) => ({
        mode: 'design',
        showLeftSidebar: true,
        leftTab: 'hierarchy',
        selectedNodeIds: [nodeId],
        nodeSelectionAnchorId: nodeId,
        screenSelectionFocused: false,
        hierarchyRevealRequest: {
          nodeId,
          nonce: (s.hierarchyRevealRequest?.nonce ?? 0) + 1,
        },
      }));
    },

    selectNodes: (ids, options) =>
      set((s) => ({
        selectedNodeIds: ids,
        nodeSelectionAnchorId:
          ids.length === 0
            ? null
            : options?.anchorId !== undefined
              ? options.anchorId
              : options?.preserveAnchor
                ? s.nodeSelectionAnchorId ?? ids[0] ?? null
                : ids[0] ?? null,
        screenSelectionFocused: false,
      })),

    selectScreen: (screenId, alternativeId = null) => {
      const screen = get().project.screens[screenId];
      if (!screen) return;
      const validAltId =
        alternativeId && screen.alternatives?.[alternativeId]
          ? alternativeId
          : null;
      const view = getScreenVariantView(screen, validAltId);
      set({
        activeScreenId: screenId,
        selectedScreenIds: [screenId],
        screenSelectionAnchorId: screenId,
        activeAlternativeId: validAltId,
        activeFeatureId: screen.featureId,
        editingPrefabId: null,
        activeCommentId: null,
        selectedNodeIds: view ? [view.rootNodeId] : [screen.rootNodeId],
      });
    },

    setSelectedScreenIds: (screenIds, options) => {
      const screens = get().project.screens;
      const uniqueValid: string[] = [];
      for (const id of screenIds) {
        if (screens[id] && !uniqueValid.includes(id)) {
          uniqueValid.push(id);
        }
      }
      set((s) => ({
        selectedScreenIds: uniqueValid,
        ...(options?.focus !== undefined
          ? { screenSelectionFocused: options.focus }
          : {}),
        ...(options?.anchorId !== undefined
          ? { screenSelectionAnchorId: options.anchorId }
          : uniqueValid.length === 1
            ? { screenSelectionAnchorId: uniqueValid[0] }
            : {}),
        ...(uniqueValid.length === 1 && !s.activeScreenId
          ? { activeScreenId: uniqueValid[0] }
          : {}),
      }));
    },

    toggleScreenSelection: (screenId) => {
      const { project, selectedScreenIds, activeScreenId } = get();
      if (!project.screens[screenId]) return;
      const base = selectedScreenIds.filter((id) =>
        Boolean(project.screens[id])
      );
      const exists = base.includes(screenId);
      const next = exists
        ? base.filter((id) => id !== screenId)
        : [...base, screenId];
      const nextActive =
        !exists
          ? screenId
          : activeScreenId === screenId
            ? (next[next.length - 1] ?? activeScreenId)
            : activeScreenId;
      const nextScreen = nextActive ? project.screens[nextActive] : null;
      set({
        selectedScreenIds: next,
        screenSelectionAnchorId: screenId,
        screenSelectionFocused: true,
        ...(nextScreen && nextActive !== activeScreenId
          ? {
              activeScreenId: nextScreen.id,
              activeFeatureId: nextScreen.featureId,
              activeAlternativeId: null,
              editingPrefabId: null,
              selectedNodeIds: [nextScreen.rootNodeId],
            }
          : {}),
      });
    },

    selectScreenRange: (orderedScreenIds, targetScreenId) => {
      const { project, screenSelectionAnchorId, activeScreenId } = get();
      if (!project.screens[targetScreenId]) return;
      const validOrder = orderedScreenIds.filter((id) =>
        Boolean(project.screens[id])
      );
      const anchor =
        (screenSelectionAnchorId && validOrder.includes(screenSelectionAnchorId)
          ? screenSelectionAnchorId
          : null) ??
        (activeScreenId && validOrder.includes(activeScreenId)
          ? activeScreenId
          : null) ??
        targetScreenId;
      const startIdx = validOrder.indexOf(anchor);
      const endIdx = validOrder.indexOf(targetScreenId);
      if (startIdx === -1 || endIdx === -1) {
        get().selectScreen(targetScreenId, null);
        return;
      }
      const [lo, hi] =
        startIdx <= endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
      const rangeIds = validOrder.slice(lo, hi + 1);
      const targetScreen = project.screens[targetScreenId];
      set({
        selectedScreenIds: rangeIds,
        screenSelectionAnchorId: anchor,
        screenSelectionFocused: true,
        activeScreenId: targetScreen.id,
        activeFeatureId: targetScreen.featureId,
        activeAlternativeId: null,
        editingPrefabId: null,
        selectedNodeIds: [targetScreen.rootNodeId],
      });
    },

    clearMultiScreenSelection: () => {
      const { activeScreenId, project } = get();
      const validActive =
        activeScreenId && project.screens[activeScreenId]
          ? activeScreenId
          : null;
      set({
        selectedScreenIds: validActive ? [validActive] : [],
        screenSelectionAnchorId: validActive,
      });
    },

    setScreenSelectionFocused: (focused) =>
      set({ screenSelectionFocused: focused }),

    selectScreenAlternative: (alternativeId) => {
      const { activeScreenId, project } = get();
      if (!activeScreenId) return;
      const screen = project.screens[activeScreenId];
      if (!screen) return;
      const validAltId =
        alternativeId && screen.alternatives?.[alternativeId]
          ? alternativeId
          : null;
      const view = getScreenVariantView(screen, validAltId);
      set({
        activeAlternativeId: validAltId,
        editingPrefabId: null,
        activeCommentId: null,
        selectedNodeIds: view ? [view.rootNodeId] : [screen.rootNodeId],
      });
    },

    openPrefabForEditing: (prefabId) => {
      const prefab = get().project.prefabs[prefabId];
      if (!prefab) {
        const summary = get().unityCatalogPrefabs.find((p) => p.id === prefabId);
        if (summary) {
          get().showToast(
            t('toast.loadingUnityCatalogItem', { name: summary.name })
          );
          void get()
            .ensureUnityPrefabLoaded(prefabId)
            .then((loaded) => {
              if (loaded) get().openPrefabForEditing(prefabId);
            });
        }
        return;
      }
      set((s) => ({
        editingPrefabId: prefabId,
        mode: 'design',
        activeCommentId: null,
        activeTool: s.activeTool === 'comment' ? 'select' : s.activeTool,
        selectedNodeIds: [prefab.rootNodeId],
      }));
    },

    exitPrefabEditing: () => {
      const { activeScreenId, activeAlternativeId, project } = get();
      const screen = activeScreenId ? project.screens[activeScreenId] : null;
      const view = getScreenVariantView(screen, activeAlternativeId);
      set({
        editingPrefabId: null,
        selectedNodeIds: view ? [view.rootNodeId] : [],
      });
    },

    setUnitySyncModalOpen: (unitySyncModalOpen) => set({ unitySyncModalOpen }),
    setAgentPluginModalOpen: (agentPluginModalOpen) => set({ agentPluginModalOpen }),
    setActiveUnitySyncJob: (activeUnitySyncJob) => set({ activeUnitySyncJob }),
    setUnityScanFolders: (projectPath, scanFolders) => {
      const trimmedPath = projectPath.trim();
      const clientPlatform = detectClientPlatform(
        null,
        typeof window !== 'undefined' ? window.uistudioDesktop?.platform : null
      );
      if (trimmedPath && isForeignOsPath(trimmedPath, clientPlatform)) {
        return;
      }
      const normalizedFolders = scanFolders.length > 0 ? scanFolders : ['Assets'];
      if (trimmedPath) {
        set({
          defaultUnityProjectPath: trimmedPath,
          defaultUnityScanFolders: normalizedFolders,
        });
      }
      get().commitProject(
        (draft) => {
          draft.unityLink = {
            ...draft.unityLink,
            projectPath: trimmedPath,
            scanFolders: normalizedFolders,
          };
        },
        { skipHistory: true }
      );
      if (trimmedPath && get().bridgeOnline) {
        void bridgeApi
          .saveWorkspaceUnityLink(trimmedPath, normalizedFolders)
          .catch(() => undefined);
      }
      // Flush immediately so closing the app shortly after configuring the Unity path never loses it
      void get().saveNow();
    },
    setExportModalOpen: (exportModalOpen) =>
      set({
        exportModalOpen,
        exportPreselectedFeatureIds: exportModalOpen
          ? get().exportPreselectedFeatureIds
          : null,
      }),
    openExportModalForFeatures: (featureIds) =>
      set({
        exportModalOpen: true,
        exportPreselectedFeatureIds: featureIds,
      }),
    openExportImageModal: (target) =>
      set({
        exportImageTarget: target,
      }),
    openExportImageForCurrentContext: () => {
      const st = get();
      if (st.mode === 'flow') {
        set({
          exportImageTarget: {
            kind: 'flow',
            featureId: st.flowFilterFeatureId,
            flowViewMode: st.flowViewMode,
          },
        });
        return;
      }
      if (st.editingPrefabId && st.project.prefabs[st.editingPrefabId]) {
        const prefab = st.project.prefabs[st.editingPrefabId];
        const nonRootSel = st.selectedNodeIds.filter(
          (id) => id !== prefab.rootNodeId
        );
        if (nonRootSel.length > 0) {
          set({
            exportImageTarget: {
              kind: 'nodes',
              templateId: st.editingPrefabId,
              nodeIds: nonRootSel,
            },
          });
        } else {
          set({
            exportImageTarget: {
              kind: 'template',
              templateId: st.editingPrefabId,
            },
          });
        }
        return;
      }
      const screenId =
        st.activeScreenId ?? Object.keys(st.project.screens)[0] ?? null;
      if (!screenId) return;
      const screen = st.project.screens[screenId];
      const view = getScreenVariantView(screen, st.activeAlternativeId);
      const nonRootSel = view
        ? st.selectedNodeIds.filter((id) => id !== view.rootNodeId)
        : [];
      if (nonRootSel.length > 0 && st.mode === 'design') {
        set({
          exportImageTarget: {
            kind: 'nodes',
            screenId,
            alternativeId: st.activeAlternativeId,
            nodeIds: nonRootSel,
          },
        });
      } else {
        set({
          exportImageTarget: {
            kind: 'screen',
            screenId,
            alternativeId: st.activeAlternativeId,
          },
        });
      }
    },
    closeExportImageModal: () => set({ exportImageTarget: null }),
    setNineSliceSpriteId: (nineSliceSpriteId) => set({ nineSliceSpriteId }),

    // Features & Screens/Popups
    addFeature: (name, color = '#8b5cf6') => {
      const featId = createId('feat');
      const starterScreen = createScreenDocument(
        featId,
        `${name.replace(/\s+/g, '')}Screen`,
        'screen',
        { x: 100, y: 120 }
      );
      get().commitProject((draft) => {
        const feat: FeatureGroup = {
          id: featId,
          name: name.trim() || 'New Feature',
          description: '',
          color,
          screenIds: [starterScreen.id],
          entryScreenId: starterScreen.id,
        };
        draft.features[featId] = feat;
        draft.featureOrder.push(featId);
        draft.screens[starterScreen.id] = starterScreen;
      });
      set({
        activeFeatureId: featId,
        activeScreenId: starterScreen.id,
        selectedScreenIds: [starterScreen.id],
        screenSelectionAnchorId: starterScreen.id,
        editingPrefabId: null,
        selectedNodeIds: [starterScreen.rootNodeId],
      });
    },

    renameFeature: (featureId, name) => {
      get().commitProject((draft) => {
        if (draft.features[featureId] && name.trim()) {
          draft.features[featureId].name = name.trim();
        }
      });
    },

    deleteFeature: (featureId) => {
      const { project } = get();
      if (project.featureOrder.length <= 1) {
        get().showToast(t('toast.mustKeepOneFeature'));
        return;
      }
      get().commitProject((draft) => {
        const feat = draft.features[featureId];
        if (!feat) return;
        for (const sid of feat.screenIds) {
          delete draft.screens[sid];
        }
        for (const [tid, tr] of Object.entries(draft.transitions)) {
          if (
            tr.featureId === featureId ||
            feat.screenIds.includes(tr.sourceScreenId) ||
            (tr.targetScreenId && feat.screenIds.includes(tr.targetScreenId))
          ) {
            delete draft.transitions[tid];
          }
        }
        delete draft.features[featureId];
        draft.featureOrder = draft.featureOrder.filter((id) => id !== featureId);
      });
      const updated = get().project;
      const nextFeat = updated.featureOrder[0] ?? null;
      const nextScreen = nextFeat
        ? updated.features[nextFeat]?.screenIds[0] ?? null
        : null;
      set({
        activeFeatureId: nextFeat,
        activeScreenId: nextScreen,
        selectedScreenIds: nextScreen ? [nextScreen] : [],
        screenSelectionAnchorId: nextScreen,
        activeAlternativeId: null,
        editingPrefabId: null,
        activeCommentId: null,
        hoveredCommentId: null,
        selectedNodeIds: nextScreen
          ? [updated.screens[nextScreen].rootNodeId]
          : [],
      });
    },

    addScreenOrPopup: (featureId, name, kind, flowPosition) => {
      const feat = get().project.features[featureId];
      if (!feat) return;
      const idx = feat.screenIds.length;
      const doc = createScreenDocument(
        featureId,
        name.trim() || (kind === 'screen' ? `Screen_${idx + 1}` : `Popup_${idx + 1}`),
        kind,
        flowPosition
          ? { x: Math.round(flowPosition.x), y: Math.round(flowPosition.y) }
          : { x: 80 + idx * 420, y: kind === 'popup' ? 180 : 80 }
      );
      if (kind === 'popup' && doc.popupOptions) {
        const firstScreen = feat.screenIds.find(
          (id) => get().project.screens[id]?.kind === 'screen'
        );
        doc.popupOptions.previewBackdropScreenId = firstScreen ?? null;
      }
      get().commitProject((draft) => {
        draft.screens[doc.id] = doc;
        draft.features[featureId].screenIds.push(doc.id);
        if (!draft.features[featureId].entryScreenId && kind === 'screen') {
          draft.features[featureId].entryScreenId = doc.id;
        }
      });
      set({
        activeFeatureId: featureId,
        activeScreenId: doc.id,
        selectedScreenIds: [doc.id],
        screenSelectionAnchorId: doc.id,
        activeAlternativeId: null,
        editingPrefabId: null,
        selectedNodeIds: [doc.rootNodeId],
      });
    },

    duplicateScreen: (screenId) => {
      const orig = get().project.screens[screenId];
      if (!orig) return null;
      const feat = get().project.features[orig.featureId];
      if (!feat) return null;

      const remapNodeTree = (
        srcRootId: string,
        srcNodes: Record<string, UINode>
      ): { rootNodeId: string; nodes: Record<string, UINode>; idMap: Map<string, string> } => {
        const idMap = new Map<string, string>();
        for (const oldId of Object.keys(srcNodes)) {
          idMap.set(oldId, createId('node'));
        }
        const remapped: Record<string, UINode> = {};
        for (const [oldId, rawNode] of Object.entries(srcNodes)) {
          const newId = idMap.get(oldId)!;
          const copy = clone(rawNode);
          copy.id = newId;
          copy.parentId = copy.parentId ? (idMap.get(copy.parentId) ?? null) : null;
          copy.childrenIds = copy.childrenIds
            .map((cid) => idMap.get(cid))
            .filter((cid): cid is string => Boolean(cid));
          for (const comp of copy.components) {
            const rec = comp as unknown as Record<string, unknown>;
            for (const key of [
              'targetGraphicNodeId',
              'graphicNodeId',
              'toggleGroupNodeId',
              'fillRectNodeId',
              'handleRectNodeId',
              'contentNodeId',
              'viewportNodeId',
              'placeholderNodeId',
              'textComponentNodeId',
              'captionTextNodeId',
              'templateNodeId',
              'itemTextNodeId',
            ]) {
              const val = rec[key];
              if (typeof val === 'string' && idMap.has(val)) {
                rec[key] = idMap.get(val);
              }
            }
          }
          remapped[newId] = copy;
        }
        return {
          rootNodeId: idMap.get(srcRootId) ?? Object.keys(remapped)[0],
          nodes: remapped,
          idMap,
        };
      };

      const newScreenId = createId(orig.kind === 'popup' ? 'pop' : 'scr');
      const mainTree = remapNodeTree(orig.rootNodeId, orig.nodes);
      const copyName = `${orig.name} Copy`;
      if (mainTree.nodes[mainTree.rootNodeId]) {
        mainTree.nodes[mainTree.rootNodeId].name = copyName;
      }

      const remapTargetId = (tid: string) => {
        const sep = tid.indexOf('::');
        if (sep !== -1) {
          const instId = tid.slice(0, sep);
          const srcId = tid.slice(sep + 2);
          return `${mainTree.idMap.get(instId) ?? instId}::${srcId}`;
        }
        return mainTree.idMap.get(tid) ?? tid;
      };

      const newAlternatives: Record<string, ScreenAlternative> = {};
      const newAltOrder: string[] = [];
      for (const altId of orig.alternativeOrder ?? Object.keys(orig.alternatives ?? {})) {
        const origAlt = orig.alternatives?.[altId];
        if (!origAlt) continue;
        const newAltId = createId('alt');
        if (isLinkedAlternative(origAlt)) {
          const extraIdMap = new Map<string, string>();
          let remappedExtraNodes: Record<string, UINode> | undefined;
          let remappedExtraOrder: Record<string, number> | undefined;
          if (origAlt.extraNodes && Object.keys(origAlt.extraNodes).length > 0) {
            for (const oldExtraId of Object.keys(origAlt.extraNodes)) {
              extraIdMap.set(oldExtraId, createId('node'));
            }
            remappedExtraNodes = {};
            for (const [oldExtraId, rawExtra] of Object.entries(origAlt.extraNodes)) {
              const newExtraId = extraIdMap.get(oldExtraId)!;
              const copy = clone(rawExtra);
              copy.id = newExtraId;
              copy.parentId = copy.parentId
                ? (extraIdMap.get(copy.parentId) ?? mainTree.idMap.get(copy.parentId) ?? null)
                : null;
              copy.childrenIds = copy.childrenIds
                .map((cid) => extraIdMap.get(cid))
                .filter((cid): cid is string => Boolean(cid));
              remappedExtraNodes[newExtraId] = copy;
            }
            if (origAlt.extraNodeInsertionOrder) {
              remappedExtraOrder = {};
              for (const [oldExtraId, idx] of Object.entries(origAlt.extraNodeInsertionOrder)) {
                const newExtraId = extraIdMap.get(oldExtraId);
                if (newExtraId) remappedExtraOrder[newExtraId] = idx;
              }
            }
          }
          const remappedAdded: Record<string, UIComponent[]> | undefined =
            origAlt.addedComponents
              ? Object.fromEntries(
                  Object.entries(origAlt.addedComponents).map(([nid, comps]) => [
                    mainTree.idMap.get(nid) ?? nid,
                    clone(comps),
                  ])
                )
              : undefined;
          const remappedRemoved: Record<string, UIComponentType[]> | undefined =
            origAlt.removedComponents
              ? Object.fromEntries(
                  Object.entries(origAlt.removedComponents).map(([nid, types]) => [
                    mainTree.idMap.get(nid) ?? nid,
                    [...types],
                  ])
                )
              : undefined;
          newAlternatives[newAltId] = {
            id: newAltId,
            name: origAlt.name,
            kind: origAlt.kind,
            ...(origAlt.description ? { description: origAlt.description } : {}),
            ...(origAlt.popupOptions ? { popupOptions: clone(origAlt.popupOptions) } : {}),
            overrides: (origAlt.overrides ?? []).map((o) => ({
              targetNodeId: remapTargetId(o.targetNodeId),
              propertyPath: o.propertyPath,
              value: clone(o.value),
            })),
            ...(remappedAdded ? { addedComponents: remappedAdded } : {}),
            ...(remappedRemoved ? { removedComponents: remappedRemoved } : {}),
            ...(remappedExtraNodes ? { extraNodes: remappedExtraNodes } : {}),
            ...(remappedExtraOrder ? { extraNodeInsertionOrder: remappedExtraOrder } : {}),
          };
        } else {
          const altTree = remapNodeTree(
            origAlt.rootNodeId ?? orig.rootNodeId,
            origAlt.nodes ?? orig.nodes
          );
          newAlternatives[newAltId] = {
            id: newAltId,
            name: origAlt.name,
            kind: 'standalone',
            ...(origAlt.description ? { description: origAlt.description } : {}),
            rootNodeId: altTree.rootNodeId,
            nodes: altTree.nodes,
            ...(origAlt.popupOptions ? { popupOptions: clone(origAlt.popupOptions) } : {}),
          };
        }
        newAltOrder.push(newAltId);
      }

      const duplicated: ScreenDocument = {
        id: newScreenId,
        featureId: orig.featureId,
        name: copyName,
        kind: orig.kind,
        ...(orig.popupOptions ? { popupOptions: clone(orig.popupOptions) } : {}),
        rootNodeId: mainTree.rootNodeId,
        nodes: mainTree.nodes,
        ...(newAltOrder.length > 0
          ? { alternatives: newAlternatives, alternativeOrder: newAltOrder }
          : {}),
        flowPosition: {
          x: Math.round((orig.flowPosition?.x ?? 80) + 60),
          y: Math.round((orig.flowPosition?.y ?? 80) + 60),
        },
      };

      get().commitProject((draft) => {
        draft.screens[newScreenId] = duplicated;
        const f = draft.features[orig.featureId];
        if (f) {
          const origIdx = f.screenIds.indexOf(screenId);
          if (origIdx >= 0) {
            f.screenIds.splice(origIdx + 1, 0, newScreenId);
          } else {
            f.screenIds.push(newScreenId);
          }
        }
      });

      set({
        activeFeatureId: orig.featureId,
        activeScreenId: newScreenId,
        selectedScreenIds: [newScreenId],
        screenSelectionAnchorId: newScreenId,
        activeAlternativeId: null,
        editingPrefabId: null,
        selectedNodeIds: [duplicated.rootNodeId],
      });

      return newScreenId;
    },

    setScreenKind: (screenId, kind) => {
      const sc = get().project.screens[screenId];
      if (!sc || sc.kind === kind) return;
      get().commitProject((draft) => {
        const s = draft.screens[screenId];
        if (!s) return;
        s.kind = kind;
        if (kind === 'popup') {
          if (!s.popupOptions) {
            const feat = draft.features[s.featureId];
            const firstScreen = feat?.screenIds.find(
              (id) => id !== screenId && draft.screens[id]?.kind === 'screen'
            );
            s.popupOptions = {
              backdropColor: { r: 0.03, g: 0.04, b: 0.08, a: 0.65 },
              closeOnBackdropClick: true,
              previewBackdropScreenId: firstScreen ?? null,
            };
          }
        } else {
          if (!s.unityPrefabLink && s.nodes[s.rootNodeId]) {
            s.nodes[s.rootNodeId].rectTransform = createStretchFullRectTransform();
          }
        }
      });
    },

    setFeatureEntryScreen: (featureId, screenId) => {
      const feat = get().project.features[featureId];
      const sc = get().project.screens[screenId];
      if (!feat || !sc || sc.featureId !== featureId) return;
      get().commitProject((draft) => {
        const f = draft.features[featureId];
        if (f) {
          f.entryScreenId = screenId;
        }
      });
    },

    renameScreen: (screenId, name) => {
      get().commitProject((draft) => {
        const s = draft.screens[screenId];
        if (!s || !name.trim()) return;
        s.name = name.trim();
        if (s.nodes[s.rootNodeId]) {
          s.nodes[s.rootNodeId].name = name.trim();
        }
      });
    },

    moveScreenToFeature: (screenId, targetFeatureId) => {
      get().commitProject((draft) => {
        const screen = draft.screens[screenId];
        const target = draft.features[targetFeatureId];
        if (!screen || !target || screen.featureId === targetFeatureId) return;
        const oldFeat = draft.features[screen.featureId];
        if (oldFeat) {
          oldFeat.screenIds = oldFeat.screenIds.filter((id) => id !== screenId);
          if (oldFeat.entryScreenId === screenId) {
            oldFeat.entryScreenId = oldFeat.screenIds[0] ?? null;
          }
        }
        screen.featureId = targetFeatureId;
        target.screenIds.push(screenId);
      });
    },

    deleteScreen: (screenId) => {
      get().deleteScreens([screenId]);
    },

    deleteScreens: (screenIds) => {
      const { project, activeScreenId, selectedScreenIds, activeFeatureId } =
        get();
      const uniqueIds = Array.from(new Set(screenIds)).filter((id) =>
        Boolean(project.screens[id])
      );
      if (uniqueIds.length === 0) return;

      const toDelete = new Set(uniqueIds);
      get().commitProject((draft) => {
        for (const feat of Object.values(draft.features)) {
          feat.screenIds = feat.screenIds.filter((id) => !toDelete.has(id));
          if (feat.entryScreenId && toDelete.has(feat.entryScreenId)) {
            feat.entryScreenId =
              feat.screenIds.find((id) => draft.screens[id]?.kind === 'screen') ??
              feat.screenIds[0] ??
              null;
          }
        }
        for (const id of uniqueIds) {
          delete draft.screens[id];
        }
        for (const [tid, tr] of Object.entries(draft.transitions)) {
          if (
            toDelete.has(tr.sourceScreenId) ||
            (tr.targetScreenId && toDelete.has(tr.targetScreenId))
          ) {
            delete draft.transitions[tid];
          }
        }
        for (const sc of Object.values(draft.screens)) {
          if (
            sc.popupOptions?.previewBackdropScreenId &&
            toDelete.has(sc.popupOptions.previewBackdropScreenId)
          ) {
            sc.popupOptions.previewBackdropScreenId = null;
          }
          if (sc.alternatives) {
            for (const alt of Object.values(sc.alternatives)) {
              if (
                alt.popupOptions?.previewBackdropScreenId &&
                toDelete.has(alt.popupOptions.previewBackdropScreenId)
              ) {
                alt.popupOptions.previewBackdropScreenId = null;
              }
            }
          }
        }
      });

      const updatedProject = get().project;
      const remainingSelected = selectedScreenIds.filter(
        (id) => !toDelete.has(id) && Boolean(updatedProject.screens[id])
      );
      const activeWasDeleted = Boolean(activeScreenId && toDelete.has(activeScreenId));

      if (activeWasDeleted) {
        const sameFeatScreen =
          activeFeatureId && updatedProject.features[activeFeatureId]
            ? updatedProject.features[activeFeatureId].screenIds.find((id) =>
                Boolean(updatedProject.screens[id])
              ) ?? null
            : null;
        const nextId =
          remainingSelected[0] ??
          sameFeatScreen ??
          Object.keys(updatedProject.screens)[0] ??
          null;
        const nextScreen = nextId ? updatedProject.screens[nextId] : null;
        set({
          activeScreenId: nextId,
          activeFeatureId: nextScreen?.featureId ?? activeFeatureId,
          activeAlternativeId: null,
          activeCommentId: null,
          hoveredCommentId: null,
          selectedScreenIds:
            remainingSelected.length > 0
              ? remainingSelected
              : nextId
                ? [nextId]
                : [],
          screenSelectionAnchorId: nextId,
          selectedNodeIds: nextScreen ? [nextScreen.rootNodeId] : [],
        });
      } else {
        set({
          selectedScreenIds:
            remainingSelected.length > 0
              ? remainingSelected
              : activeScreenId && updatedProject.screens[activeScreenId]
                ? [activeScreenId]
                : [],
          screenSelectionAnchorId:
            remainingSelected[0] ?? activeScreenId ?? null,
        });
      }

      if (uniqueIds.length > 1) {
        get().showToast(
          t('toast.deletedMultipleScreens', { count: uniqueIds.length })
        );
      }
    },

    addScreenAlternative: (
      screenId,
      name,
      kind,
      sourceMode = 'current'
    ) => {
      const { project, activeScreenId, activeAlternativeId } = get();
      const screen = project.screens[screenId];
      if (!screen) return null;

      const altId = createId('alt');
      let alt: ScreenAlternative;

      if (kind === 'state' || kind === 'visual') {
        const currentAlt =
          sourceMode === 'current' &&
          activeScreenId === screenId &&
          activeAlternativeId
            ? screen.alternatives?.[activeAlternativeId] ?? null
            : null;
        const canCopyDeltas =
          currentAlt &&
          (currentAlt.kind === kind ||
            (kind === 'visual' && currentAlt.kind === 'state'));

        alt = {
          id: altId,
          name:
            name.trim() ||
            (kind === 'state' ? 'New State' : 'Visual Option'),
          kind,
          overrides: canCopyDeltas ? clone(currentAlt!.overrides ?? []) : [],
          ...(canCopyDeltas && currentAlt!.popupOptions
            ? { popupOptions: clone(currentAlt!.popupOptions) }
            : {}),
        };
        if (kind === 'visual' && canCopyDeltas && currentAlt!.kind === 'visual') {
          if (currentAlt!.addedComponents) {
            alt.addedComponents = clone(currentAlt!.addedComponents);
          }
          if (currentAlt!.removedComponents) {
            alt.removedComponents = clone(currentAlt!.removedComponents);
          }
          if (currentAlt!.extraNodes) {
            alt.extraNodes = clone(currentAlt!.extraNodes);
          }
          if (currentAlt!.extraNodeInsertionOrder) {
            alt.extraNodeInsertionOrder = clone(currentAlt!.extraNodeInsertionOrder);
          }
        }
      } else {
        // Standalone Variant: independent full node tree
        let rootNodeId: string;
        let nodes: Record<string, UINode>;
        let popupOptions: PopupOptions | undefined;

        if (sourceMode === 'blank') {
          const blank = createScreenDocument(
            screen.featureId,
            `${screen.name} (${name.trim() || 'Variant'})`,
            screen.kind
          );
          rootNodeId = blank.rootNodeId;
          nodes = blank.nodes;
          popupOptions = screen.popupOptions
            ? clone(screen.popupOptions)
            : blank.popupOptions;
        } else {
          const sourceAltId =
            sourceMode === 'current' && activeScreenId === screenId
              ? activeAlternativeId
              : null;
          const sourceView = getScreenVariantView(screen, sourceAltId)!;
          rootNodeId = sourceView.rootNodeId;
          nodes = clone(sourceView.nodes);
          popupOptions = sourceView.popupOptions
            ? clone(sourceView.popupOptions)
            : undefined;
        }

        alt = {
          id: altId,
          name: name.trim() || 'Standalone Variant',
          kind: 'standalone',
          ...(popupOptions ? { popupOptions } : {}),
          rootNodeId,
          nodes,
        };
      }

      get().commitProject((draft) => {
        const s = draft.screens[screenId];
        if (!s) return;
        if (!s.alternatives) s.alternatives = {};
        if (!s.alternativeOrder) s.alternativeOrder = [];
        s.alternatives[altId] = alt;
        s.alternativeOrder.push(altId);
      });

      const selectRootId = alt.rootNodeId ?? screen.rootNodeId;
      set({
        activeScreenId: screenId,
        activeAlternativeId: altId,
        activeFeatureId: screen.featureId,
        editingPrefabId: null,
        selectedNodeIds: [selectRootId],
      });
      get().showToast(
        t('toast.createdAlternative', {
          kind:
            kind === 'state'
              ? t('common.state')
              : kind === 'visual'
                ? t('toast.visualAlternative')
                : t('common.standalone'),
          name: alt.name,
        })
      );
      return altId;
    },

    renameScreenAlternative: (screenId, alternativeId, name) => {
      if (!name.trim()) return;
      get().commitProject((draft) => {
        const alt = draft.screens[screenId]?.alternatives?.[alternativeId];
        if (alt) alt.name = name.trim();
      });
    },

    convertScreenAlternativeKind: (screenId, alternativeId, kind, opts) => {
      let result: ConvertAlternativeResult | null = null;
      let errMsg: string | null = null;
      get().commitProject((draft) => {
        const s = draft.screens[screenId];
        const alt = s?.alternatives?.[alternativeId];
        if (!s || !alt) return;
        try {
          result = convertAlternativeKind(s, alt, draft.prefabs, kind, opts);
        } catch (err) {
          errMsg = err instanceof Error ? err.message : String(err);
        }
      });
      if (errMsg) {
        get().showToast(errMsg);
        return null;
      }
      return result;
    },

    updateScreenAlternativeKind: (screenId, alternativeId, kind, opts) => {
      return get().convertScreenAlternativeKind(
        screenId,
        alternativeId,
        kind,
        opts
      );
    },

    revertAlternativeOverride: (
      screenId,
      alternativeId,
      targetNodeId,
      propertyPath
    ) => {
      get().commitProject((draft) => {
        const alt = draft.screens[screenId]?.alternatives?.[alternativeId];
        if (!alt) return;
        revertAlternativeOverrides(alt, { targetNodeId, propertyPath });
      });
    },

    revertAlternativeNodeOverrides: (screenId, alternativeId, targetNodeId) => {
      let count = 0;
      get().commitProject((draft) => {
        const alt = draft.screens[screenId]?.alternatives?.[alternativeId];
        if (!alt) return;
        count = revertAlternativeOverrides(alt, { targetNodeId }).revertedCount;
      });
      if (count > 0) {
        get().showToast(t('toast.revertedAltOverrides', { count }));
      }
    },

    revertAllAlternativeOverrides: (screenId, alternativeId) => {
      let count = 0;
      get().commitProject((draft) => {
        const alt = draft.screens[screenId]?.alternatives?.[alternativeId];
        if (!alt) return;
        count = revertAlternativeOverrides(alt).revertedCount;
      });
      if (count > 0) {
        get().showToast(t('toast.revertedAltOverrides', { count }));
      }
    },

    applyAlternativeOverridesToDefault: (
      screenId,
      alternativeId,
      targetNodeId
    ) => {
      let count = 0;
      get().commitProject((draft) => {
        const s = draft.screens[screenId];
        const alt = s?.alternatives?.[alternativeId];
        if (!s || !alt) return;
        count = applyAlternativeOverridesToDefault(
          s,
          alt,
          draft.prefabs,
          targetNodeId
        ).appliedCount;
      });
      if (count > 0) {
        get().showToast(t('toast.appliedOverridesToDefault', { count }));
      }
    },

    swapNodePrefabInAlternative: (nodeId, newPrefabId) => {
      let ok = false;
      let errMsg: string | null = null;
      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container?.isLinkedAlternative || !container.screen || !container.alternative) {
          return;
        }
        const res = swapTemplateInVisualAlternative(
          container.screen,
          container.alternative,
          draft.prefabs,
          nodeId,
          newPrefabId
        );
        ok = res.ok;
        if (!res.ok && res.reason) errMsg = res.reason;
      });
      if (errMsg) get().showToast(errMsg);
      return ok;
    },

    batchReskinActiveAlternative: (op) => {
      let res: { updatedOverrides: number; affectedNodeIds: string[] } | null = null;
      let errMsg: string | null = null;
      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (
          !container?.isLinkedAlternative ||
          !container.screen ||
          container.alternative?.kind !== 'visual'
        ) {
          return;
        }
        try {
          res = batchReskinAlternative(
            container.screen,
            container.alternative,
            draft.prefabs,
            op
          );
        } catch (err) {
          errMsg = err instanceof Error ? err.message : String(err);
        }
      });
      if (errMsg) {
        get().showToast(errMsg);
        return null;
      }
      if (res && (res as { updatedOverrides: number }).updatedOverrides > 0) {
        get().showToast(
          t('toast.batchReskinApplied', {
            count: (res as { updatedOverrides: number }).updatedOverrides,
          })
        );
      }
      return res;
    },

    hideNodesInAlternative: (nodeIds) => {
      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (
          !container?.isLinkedAlternative ||
          !container.screen ||
          !container.alternative
        ) {
          return;
        }
        for (const id of nodeIds) {
          if (id === container.rootNodeId) continue;
          if (container.alternative.extraNodes?.[id]) {
            container.alternative.extraNodes[id].active = false;
          } else {
            upsertAlternativeOverride(
              container.screen,
              container.alternative,
              draft.prefabs,
              id,
              'active',
              false
            );
          }
        }
      });
    },

    duplicateScreenAlternative: (screenId, alternativeId) => {
      const screen = get().project.screens[screenId];
      const orig = screen?.alternatives?.[alternativeId];
      if (!screen || !orig) return;
      const newId = createId('alt');
      const copy: ScreenAlternative = {
        ...clone(orig),
        id: newId,
        name: `${orig.name} Copy`,
      };
      get().commitProject((draft) => {
        const s = draft.screens[screenId];
        if (!s) return;
        if (!s.alternatives) s.alternatives = {};
        if (!s.alternativeOrder) s.alternativeOrder = [];
        s.alternatives[newId] = copy;
        s.alternativeOrder.push(newId);
      });
      set({
        activeScreenId: screenId,
        activeAlternativeId: newId,
        editingPrefabId: null,
        selectedNodeIds: [copy.rootNodeId ?? screen.rootNodeId],
      });
      get().showToast(t('toast.duplicatedAlternative', { name: orig.name }));
    },

    promoteAlternativeToDefault: (screenId, alternativeId) => {
      const screen = get().project.screens[screenId];
      const alt = screen?.alternatives?.[alternativeId];
      if (!screen || !alt) return;
      get().commitProject((draft) => {
        const s = draft.screens[screenId];
        const targetAlt = s?.alternatives?.[alternativeId];
        if (!s || !targetAlt) return;

        if (isLinkedAlternative(targetAlt)) {
          promoteLinkedAlternativeToDefault(s, targetAlt, draft.prefabs);
        } else {
          // Standalone: swap default and alternative so previous default is preserved safely
          const prevDefaultRoot = s.rootNodeId;
          const prevDefaultNodes = clone(s.nodes);
          const prevPopupOpts = s.popupOptions ? clone(s.popupOptions) : undefined;

          s.rootNodeId = targetAlt.rootNodeId ?? s.rootNodeId;
          s.nodes = clone(targetAlt.nodes ?? s.nodes);
          if (targetAlt.popupOptions) {
            s.popupOptions = clone(targetAlt.popupOptions);
          }

          targetAlt.name = `Previous Default`;
          targetAlt.kind = 'standalone';
          targetAlt.rootNodeId = prevDefaultRoot;
          targetAlt.nodes = prevDefaultNodes;
          targetAlt.popupOptions = prevPopupOpts;
        }

        // Keep comments attached to the layout they belonged to across the swap
        if (s.comments && s.comments.length > 0) {
          for (const comment of s.comments) {
            const normAlt = comment.alternativeId || null;
            if (normAlt === null) {
              comment.alternativeId = alternativeId;
            } else if (normAlt === alternativeId) {
              comment.alternativeId = null;
            }
          }
        }

        // Keep transitions attached to the layout/state they belonged to across the swap
        for (const tr of Object.values(draft.transitions)) {
          if (tr.sourceScreenId === screenId) {
            const normSrc = tr.sourceAlternativeId || null;
            if (normSrc === null) {
              tr.sourceAlternativeId = alternativeId;
            } else if (normSrc === alternativeId) {
              delete tr.sourceAlternativeId;
            }
          }
          if (tr.targetScreenId === screenId) {
            const normTgt = tr.targetAlternativeId || null;
            if (normTgt === null) {
              tr.targetAlternativeId = alternativeId;
            } else if (normTgt === alternativeId) {
              delete tr.targetAlternativeId;
            }
          }
        }
      });
      set({
        activeScreenId: screenId,
        activeAlternativeId: null,
        activeCommentId: null,
        selectedNodeIds: [get().project.screens[screenId].rootNodeId],
      });
      get().showToast(t('toast.promotedAlternative', { name: alt.name }));
    },

    deleteScreenAlternative: (screenId, alternativeId) => {
      const { activeScreenId, activeAlternativeId, activeCommentId } = get();
      let removedActiveComment = false;
      get().commitProject((draft) => {
        const s = draft.screens[screenId];
        if (!s?.alternatives?.[alternativeId]) return;
        delete s.alternatives[alternativeId];
        if (s.alternativeOrder) {
          s.alternativeOrder = s.alternativeOrder.filter(
            (id) => id !== alternativeId
          );
        }
        if (s.comments && s.comments.length > 0) {
          s.comments = s.comments.filter((c) => {
            const matches = c.alternativeId === alternativeId;
            if (matches && c.id === activeCommentId) {
              removedActiveComment = true;
            }
            return !matches;
          });
        }
        for (const [tid, tr] of Object.entries(draft.transitions)) {
          if (
            tr.sourceScreenId === screenId &&
            (tr.sourceAlternativeId || null) === alternativeId
          ) {
            delete draft.transitions[tid];
          } else if (
            tr.targetScreenId === screenId &&
            (tr.targetAlternativeId || null) === alternativeId
          ) {
            const isSameScreenDefault =
              tr.sourceScreenId === screenId &&
              (tr.sourceAlternativeId || null) === null;
            if (isSameScreenDefault) {
              delete draft.transitions[tid];
            } else {
              delete tr.targetAlternativeId;
            }
          }
        }
      });
      if (activeScreenId === screenId && activeAlternativeId === alternativeId) {
        const screen = get().project.screens[screenId];
        set({
          activeAlternativeId: null,
          activeCommentId: null,
          selectedNodeIds: screen ? [screen.rootNodeId] : [],
        });
      } else if (removedActiveComment) {
        set({ activeCommentId: null });
      }
      get().showToast(t('toast.deletedAlternative'));
    },

    updatePopupOptions: (screenId, partial) => {
      const { activeScreenId, activeAlternativeId } = get();
      get().commitProject((draft) => {
        const s = draft.screens[screenId];
        if (!s || s.kind !== 'popup') return;
        const targetAlt =
          activeScreenId === screenId &&
          activeAlternativeId &&
          s.alternatives?.[activeAlternativeId]
            ? s.alternatives[activeAlternativeId]
            : null;

        if (targetAlt) {
          targetAlt.popupOptions = {
            backdropColor: { r: 0, g: 0, b: 0, a: 0.65 },
            closeOnBackdropClick: true,
            previewBackdropScreenId: null,
            ...(targetAlt.popupOptions ?? s.popupOptions ?? {}),
            ...partial,
          };
        } else {
          s.popupOptions = {
            backdropColor: { r: 0, g: 0, b: 0, a: 0.65 },
            closeOnBackdropClick: true,
            previewBackdropScreenId: null,
            ...(s.popupOptions ?? {}),
            ...partial,
          };
        }
      });
    },

    updateScreenFlowPosition: (screenId, pos) => {
      get().commitProject(
        (draft) => {
          if (draft.screens[screenId]) {
            draft.screens[screenId].flowPosition = {
              x: Math.round(pos.x),
              y: Math.round(pos.y),
            };
          }
        },
        { skipHistory: true }
      );
    },

    updateScreenFlowPositions: (positions, options) => {
      const entries = Object.entries(positions);
      if (entries.length === 0) return;
      get().commitProject(
        (draft) => {
          for (const [screenId, pos] of entries) {
            if (draft.screens[screenId]) {
              draft.screens[screenId].flowPosition = {
                x: Math.round(pos.x),
                y: Math.round(pos.y),
              };
            }
          }
        },
        { skipHistory: options?.skipHistory ?? false }
      );
    },

    // Hierarchy & Nodes
    addWidgetNode: (widget, explicitParentId, position = { x: 0, y: 0 }) => {
      const { project, activeScreenId, editingPrefabId, selectedNodeIds } = get();
      const editable = resolveContainer(project);
      if (!editable) return null;

      let parentId = explicitParentId ?? null;
      if (!parentId) {
        const firstSel = selectedNodeIds[0];
        if (
          firstSel &&
          editable.nodes[firstSel] &&
          !editable.nodes[firstSel].prefabInstance
        ) {
          parentId = firstSel;
        } else {
          parentId = editable.rootNodeId;
        }
      }

      const { rootId, nodes: newNodes } = createWidgetSubtree(
        widget,
        parentId,
        position
      );

      let placedInState = false;
      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container || !container.nodes[parentId!]) return;
        if (container.isLinkedAlternative && container.screen && container.alternative) {
          const map: Record<string, UINode> = {};
          for (const n of newNodes) map[n.id] = n;
          const res = addSubtreeInLinkedAlternative(
            container.screen,
            container.alternative,
            map,
            rootId,
            parentId!
          );
          placedInState = res.placement === 'shared-inactive-default';
          return;
        }
        for (const n of newNodes) {
          container.nodes[n.id] = n;
        }
        container.nodes[parentId!].childrenIds.push(rootId);
      });

      if (placedInState) {
        const altName =
          get().project.screens[activeScreenId ?? '']?.alternatives?.[
            get().activeAlternativeId ?? ''
          ]?.name ?? '';
        const rootName = newNodes.find((n) => n.id === rootId)?.name ?? widget;
        get().showToast(
          t('toast.addedNodeInState', { name: rootName, state: altName })
        );
      }

      set({ selectedNodeIds: [rootId], activeTool: 'select' });
      return rootId;
    },

    dropSpriteAsNode: (
      spriteId,
      position = { x: 0, y: 0 },
      explicitParentId,
      spriteAtlasId = null
    ) => {
      const { project } = get();
      const sprite = project.assets.sprites[spriteId];
      const editable = resolveContainer(project);
      if (!sprite || !editable) return null;

      const parentId =
        explicitParentId && editable.nodes[explicitParentId]
          ? explicitParentId
          : editable.rootNodeId;

      const hasNineSlice =
        sprite.border.left > 0 ||
        sprite.border.right > 0 ||
        sprite.border.top > 0 ||
        sprite.border.bottom > 0;

      const img = createDefaultComponent('Image') as ImageComponent;
      img.spriteId = sprite.id;
      if (spriteAtlasId) {
        img.spriteAtlasId = spriteAtlasId;
      }
      img.imageType = hasNineSlice ? 'Sliced' : 'Simple';
      img.preserveAspect = !hasNineSlice;

      const node = createNode(
        sprite.name,
        parentId,
        {
          anchoredPosition: position,
          sizeDelta: {
            x: Math.max(48, Math.min(720, sprite.width || 256)),
            y: Math.max(48, Math.min(720, sprite.height || 256)),
          },
        },
        [img]
      );

      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container || !container.nodes[parentId]) return;
        if (container.isLinkedAlternative && container.screen && container.alternative) {
          addSubtreeInLinkedAlternative(
            container.screen,
            container.alternative,
            { [node.id]: node },
            node.id,
            parentId
          );
          return;
        }
        container.nodes[node.id] = node;
        container.nodes[parentId].childrenIds.push(node.id);
      });

      set({ selectedNodeIds: [node.id] });
      return node.id;
    },

    applySpriteToSelectedOrCreate: (spriteId, spriteAtlasId = null) => {
      const { project, selectedNodeIds } = get();
      const sprite = project.assets.sprites[spriteId];
      const editable = resolveContainer(project);
      if (!sprite || !editable) return null;

      const primaryId = selectedNodeIds[0];
      if (primaryId) {
        const expanded = expandNodeTreeWithPrefabs(
          editable.rootNodeId,
          editable.nodes,
          project.prefabs
        );
        const selNode = expanded.nodes[primaryId];
        const hasImage = selNode?.components.some((c) => c.type === 'Image');
        if (hasImage) {
          const hasNineSlice =
            sprite.border.left > 0 ||
            sprite.border.right > 0 ||
            sprite.border.top > 0 ||
            sprite.border.bottom > 0;
          get().updateNodeComponent(primaryId, 'Image', 'spriteId', sprite.id);
          get().updateNodeComponent(
            primaryId,
            'Image',
            'spriteAtlasId',
            spriteAtlasId ?? null
          );
          if (hasNineSlice) {
            get().updateNodeComponent(primaryId, 'Image', 'imageType', 'Sliced');
          }
          const atlasName = spriteAtlasId
            ? project.assets.spriteAtlases?.[spriteAtlasId]?.name
            : undefined;
          get().showToast(
            atlasName
              ? t('toast.appliedSpriteFromAtlas', {
                  sprite: sprite.name,
                  atlas: atlasName,
                })
              : t('toast.appliedSpriteToImage', {
                  sprite: sprite.name,
                  node: selNode.name,
                })
          );
          return primaryId;
        }
      }

      const createdId = get().dropSpriteAsNode(
        spriteId,
        { x: 0, y: 0 },
        undefined,
        spriteAtlasId
      );
      if (createdId) {
        const atlasName = spriteAtlasId
          ? project.assets.spriteAtlases?.[spriteAtlasId]?.name
          : undefined;
        get().showToast(
          atlasName
            ? t('toast.addedSpriteFromAtlas', {
                sprite: sprite.name,
                atlas: atlasName,
              })
            : t('toast.addedSpriteToCanvas', { sprite: sprite.name })
        );
      }
      return createdId;
    },

    instantiatePrefab: (prefabId, position = { x: 0, y: 0 }, explicitParentId) => {
      const { project, activeScreenId, editingPrefabId } = get();
      if (editingPrefabId === prefabId) {
        get().showToast(t('toast.cannotInstantiateInsideSelf'));
        return null;
      }
      const prefab = project.prefabs[prefabId];
      const editable = resolveContainer(project);
      if (!editable) return null;
      if (!prefab) {
        const summary = get().unityCatalogPrefabs.find((p) => p.id === prefabId);
        if (summary) {
          get().showToast(
            t('toast.importingUnityCatalogItem', { name: summary.name })
          );
          void get()
            .ensureUnityPrefabLoaded(prefabId)
            .then((loaded) => {
              if (loaded) {
                get().instantiatePrefab(prefabId, position, explicitParentId);
              }
            });
        }
        return null;
      }

      const parentId =
        explicitParentId && editable.nodes[explicitParentId]
          ? explicitParentId
          : editable.rootNodeId;

      const prefabRoot = prefab.nodes[prefab.rootNodeId];
      const sizeDelta = prefabRoot
        ? { ...prefabRoot.rectTransform.sizeDelta }
        : { x: 300, y: 120 };

      const instanceNode = createNode(
        prefab.name,
        parentId,
        {
          anchorMin: { x: 0.5, y: 0.5 },
          anchorMax: { x: 0.5, y: 0.5 },
          pivot: prefabRoot?.rectTransform.pivot ?? { x: 0.5, y: 0.5 },
          anchoredPosition: position,
          sizeDelta,
        },
        []
      );
      instanceNode.prefabInstance = {
        prefabId,
        overrides: [],
      };

      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container || !container.nodes[parentId]) return;
        if (container.isLinkedAlternative && container.screen && container.alternative) {
          addSubtreeInLinkedAlternative(
            container.screen,
            container.alternative,
            { [instanceNode.id]: instanceNode },
            instanceNode.id,
            parentId
          );
          return;
        }
        container.nodes[instanceNode.id] = instanceNode;
        container.nodes[parentId].childrenIds.push(instanceNode.id);
      });

      set({ selectedNodeIds: [instanceNode.id] });
      return instanceNode.id;
    },

    updateNodeMeta: (nodeId, partial) => {
      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;

        if (container.isLinkedAlternative && container.screen && container.alternative) {
          const alt = container.alternative;
          if (alt.kind === 'visual' && alt.extraNodes?.[nodeId]) {
            Object.assign(alt.extraNodes[nodeId], partial);
            return;
          }
          if (partial.locked !== undefined && container.screen.nodes[nodeId]) {
            container.screen.nodes[nodeId].locked = partial.locked;
          }
          if (partial.name !== undefined) {
            upsertAlternativeOverride(
              container.screen,
              alt,
              draft.prefabs,
              nodeId,
              'name',
              partial.name
            );
          }
          if (partial.active !== undefined) {
            upsertAlternativeOverride(
              container.screen,
              alt,
              draft.prefabs,
              nodeId,
              'active',
              partial.active
            );
          }
          return;
        }

        const parsed = parsePrefabNodeId(nodeId, container.nodes);
        if (parsed) {
          const inst = container.nodes[parsed.instanceRootId];
          if (!inst?.prefabInstance) return;
          if (partial.name !== undefined) {
            upsertOverride(
              inst.prefabInstance.overrides,
              parsed.sourceNodeId,
              'name',
              partial.name
            );
          }
          if (partial.active !== undefined) {
            upsertOverride(
              inst.prefabInstance.overrides,
              parsed.sourceNodeId,
              'active',
              partial.active
            );
          }
          return;
        }
        const node = container.nodes[nodeId];
        if (!node) return;
        Object.assign(node, partial);
      });
    },

    updateNodeRectTransform: (nodeId, updater, options) => {
      const { project, activeScreenId, activeAlternativeId, editingPrefabId } = get();
      const ctx = computeCurrentLayout(project, activeScreenId, activeAlternativeId, editingPrefabId);
      if (!ctx) return;
      if (ctx.editable.isFullScreenLocked && nodeId === ctx.editable.rootNodeId) {
        return; // Screen root is strictly 100% Canvas!
      }
      const computed = ctx.layout[nodeId];
      const expandedNode = ctx.expanded.nodes[nodeId];
      if (!computed || !expandedNode) return;

      const nextRt = updater(
        clone(expandedNode.rectTransform),
        computed.parentWidth,
        computed.parentHeight
      );

      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;

        if (container.isLinkedAlternative && container.screen && container.alternative) {
          const alt = container.alternative;
          if (alt.kind === 'visual' && alt.extraNodes?.[nodeId]) {
            alt.extraNodes[nodeId].rectTransform = nextRt;
            return;
          }
          recordRectTransformOverrides(
            container.screen,
            alt,
            draft.prefabs,
            nodeId,
            nextRt
          );
          return;
        }

        const parsed = parsePrefabNodeId(nodeId, container.nodes);
        if (parsed) {
          const inst = container.nodes[parsed.instanceRootId];
          if (!inst?.prefabInstance) return;
          for (const key of [
            'anchorMin',
            'anchorMax',
            'anchoredPosition',
            'sizeDelta',
            'pivot',
            'rotationZ',
            'scale',
          ] as const) {
            upsertOverride(
              inst.prefabInstance.overrides,
              parsed.sourceNodeId,
              `rectTransform.${key}`,
              nextRt[key]
            );
          }
          return;
        }
        const node = container.nodes[nodeId];
        if (node) {
          node.rectTransform = nextRt;
        }
      }, options);
    },

    nudgeSelectedNodes: (dx, dy, options) => {
      const {
        project,
        activeScreenId,
        activeAlternativeId,
        editingPrefabId,
        selectedNodeIds,
      } = get();
      if ((dx === 0 && dy === 0) || selectedNodeIds.length === 0) return 0;

      const ctx = computeCurrentLayout(
        project,
        activeScreenId,
        activeAlternativeId,
        editingPrefabId
      );
      if (!ctx) return 0;

      const targets = resolveNudgeTargets({
        selectedNodeIds,
        nodes: ctx.expanded.nodes,
        layout: ctx.layout,
        editableRootId: ctx.editable.rootNodeId,
        isFullScreenLocked: ctx.editable.isFullScreenLocked,
        dx,
        dy,
      });
      if (targets.length === 0) return 0;

      const nextRtById = new Map<string, RectTransformData>();
      for (const target of targets) {
        const expandedNode = ctx.expanded.nodes[target.nodeId];
        if (!expandedNode) continue;
        const rt = clone(expandedNode.rectTransform);
        rt.anchoredPosition = {
          x: Math.round((rt.anchoredPosition.x + target.dx) * 100) / 100,
          y: Math.round((rt.anchoredPosition.y + target.dy) * 100) / 100,
        };
        nextRtById.set(target.nodeId, rt);
      }
      if (nextRtById.size === 0) return 0;

      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;

        for (const [nodeId, nextRt] of nextRtById.entries()) {
          if (
            container.isLinkedAlternative &&
            container.screen &&
            container.alternative
          ) {
            const alt = container.alternative;
            if (alt.kind === 'visual' && alt.extraNodes?.[nodeId]) {
              alt.extraNodes[nodeId].rectTransform = nextRt;
              continue;
            }
            recordRectTransformOverrides(
              container.screen,
              alt,
              draft.prefabs,
              nodeId,
              nextRt
            );
            continue;
          }

          const parsed = parsePrefabNodeId(nodeId, container.nodes);
          if (parsed) {
            const inst = container.nodes[parsed.instanceRootId];
            if (!inst?.prefabInstance) continue;
            upsertOverride(
              inst.prefabInstance.overrides,
              parsed.sourceNodeId,
              'rectTransform.anchoredPosition',
              nextRt.anchoredPosition
            );
            continue;
          }

          const node = container.nodes[nodeId];
          if (node) {
            node.rectTransform = nextRt;
          }
        }
      }, options);

      return nextRtById.size;
    },

    applyBatchNodeRectTransforms: (updates, options) => {
      const entries = Object.entries(updates);
      if (entries.length === 0) return;

      const { project, activeScreenId, activeAlternativeId, editingPrefabId } =
        get();
      const ctx = computeCurrentLayout(
        project,
        activeScreenId,
        activeAlternativeId,
        editingPrefabId
      );
      if (!ctx) return;

      const filtered: Array<[string, RectTransformData]> = [];
      for (const [nodeId, nextRt] of entries) {
        if (ctx.editable.isFullScreenLocked && nodeId === ctx.editable.rootNodeId) {
          continue;
        }
        const expandedNode = ctx.expanded.nodes[nodeId];
        if (!expandedNode || expandedNode.locked) continue;
        filtered.push([nodeId, clone(nextRt)]);
      }
      if (filtered.length === 0) return;

      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;

        for (const [nodeId, nextRt] of filtered) {
          if (
            container.isLinkedAlternative &&
            container.screen &&
            container.alternative
          ) {
            const alt = container.alternative;
            if (alt.kind === 'visual' && alt.extraNodes?.[nodeId]) {
              alt.extraNodes[nodeId].rectTransform = nextRt;
              continue;
            }
            recordRectTransformOverrides(
              container.screen,
              alt,
              draft.prefabs,
              nodeId,
              nextRt
            );
            continue;
          }

          const parsed = parsePrefabNodeId(nodeId, container.nodes);
          if (parsed) {
            const inst = container.nodes[parsed.instanceRootId];
            if (!inst?.prefabInstance) continue;
            for (const key of [
              'anchorMin',
              'anchorMax',
              'anchoredPosition',
              'sizeDelta',
              'pivot',
              'rotationZ',
              'scale',
            ] as const) {
              upsertOverride(
                inst.prefabInstance.overrides,
                parsed.sourceNodeId,
                `rectTransform.${key}`,
                nextRt[key]
              );
            }
            continue;
          }

          const node = container.nodes[nodeId];
          if (node) {
            node.rectTransform = nextRt;
          }
        }
      }, options);
    },

    applyNodeAnchorPreset: (nodeId, preset, opts) => {
      get().updateNodeRectTransform(nodeId, (rt, pw, ph) =>
        applyAnchorPreset(rt, preset, pw, ph, opts)
      );
    },

    applyNodeStretchOffsets: (nodeId, partial) => {
      get().updateNodeRectTransform(nodeId, (rt) =>
        applyStretchOffsets(rt, partial)
      );
    },

    reanchorNode: (nodeId, anchorMin, anchorMax) => {
      get().updateNodeRectTransform(nodeId, (rt, pw, ph) =>
        reanchorPreservingVisualRect(rt, anchorMin, anchorMax, pw, ph)
      );
    },

    repivotNode: (nodeId, pivot) => {
      get().updateNodeRectTransform(nodeId, (rt, pw, ph) =>
        repivotPreservingVisualRect(rt, pivot, pw, ph)
      );
    },

    resizeNodeFromHandle: (nodeId, handle, deltaX, deltaY, skipHistory) => {
      get().updateNodeRectTransform(
        nodeId,
        (rt, pw, ph) => resizeRectFromHandle(rt, handle, deltaX, deltaY, pw, ph),
        { skipHistory }
      );
    },

    reparentNode: (nodeId, newParentId, insertIndex) => {
      const { project, activeScreenId, activeAlternativeId, editingPrefabId } = get();
      const ctx = computeCurrentLayout(project, activeScreenId, activeAlternativeId, editingPrefabId);
      if (!ctx) return;
      const { editable, layout } = ctx;

      if (nodeId === editable.rootNodeId || nodeId === newParentId) return;
      const node = editable.nodes[nodeId];
      const newParent = editable.nodes[newParentId];
      if (!node || !newParent) return;

      // Prevent cycle (dropping ancestor into descendant)
      let cursor: string | null = newParentId;
      while (cursor) {
        if (cursor === nodeId) return;
        cursor = editable.nodes[cursor]?.parentId ?? null;
      }

      const currentComputed = layout[nodeId];
      const newParentComputed = layout[newParentId];
      const nextRt =
        node.parentId !== newParentId && currentComputed && newParentComputed
          ? reparentPreservingVisualRect(
              node.rectTransform,
              currentComputed,
              newParentComputed
            )
          : clone(node.rectTransform);

      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;
        if (container.isLinkedAlternative && container.screen && container.alternative) {
          const alt = container.alternative;
          if (alt.kind === 'visual' && alt.extraNodes?.[nodeId]) {
            const ex = alt.extraNodes[nodeId];
            if (ex.parentId && alt.extraNodes[ex.parentId]) {
              alt.extraNodes[ex.parentId].childrenIds = alt.extraNodes[
                ex.parentId
              ].childrenIds.filter((id) => id !== nodeId);
            }
            ex.parentId = newParentId;
            ex.rectTransform = nextRt;
            if (alt.extraNodes[newParentId]) {
              const clean = alt.extraNodes[newParentId].childrenIds.filter(
                (id) => id !== nodeId
              );
              if (insertIndex !== undefined && insertIndex >= 0 && insertIndex <= clean.length) {
                clean.splice(insertIndex, 0, nodeId);
              } else {
                clean.push(nodeId);
              }
              alt.extraNodes[newParentId].childrenIds = clean;
              if (alt.extraNodeInsertionOrder) delete alt.extraNodeInsertionOrder[nodeId];
            } else if (container.screen.nodes[newParentId]) {
              if (!alt.extraNodeInsertionOrder) alt.extraNodeInsertionOrder = {};
              if (insertIndex !== undefined && insertIndex >= 0) {
                alt.extraNodeInsertionOrder[nodeId] = insertIndex;
              } else {
                delete alt.extraNodeInsertionOrder[nodeId];
              }
            }
            return;
          }
          // In 'state', reparenting updates shared hierarchy; in 'visual', base hierarchy is preserved (Unity Prefab Variant rule)
          if (alt.kind === 'visual') return;
          const targetNode = container.screen.nodes[nodeId];
          const dstParent = container.screen.nodes[newParentId];
          if (!targetNode || !dstParent) return;
          if (targetNode.parentId && container.screen.nodes[targetNode.parentId]) {
            container.screen.nodes[targetNode.parentId].childrenIds = container.screen.nodes[
              targetNode.parentId
            ].childrenIds.filter((id) => id !== nodeId);
          }
          targetNode.parentId = newParentId;
          targetNode.rectTransform = nextRt;
          const cleanChildren = dstParent.childrenIds.filter((id) => id !== nodeId);
          if (insertIndex !== undefined && insertIndex >= 0 && insertIndex <= cleanChildren.length) {
            cleanChildren.splice(insertIndex, 0, nodeId);
          } else {
            cleanChildren.push(nodeId);
          }
          dstParent.childrenIds = cleanChildren;
          return;
        }
        const targetNode = container.nodes[nodeId];
        const dstParent = container.nodes[newParentId];
        if (!targetNode || !dstParent) return;

        if (targetNode.parentId && container.nodes[targetNode.parentId]) {
          const oldParent = container.nodes[targetNode.parentId];
          oldParent.childrenIds = oldParent.childrenIds.filter(
            (id) => id !== nodeId
          );
        }

        targetNode.parentId = newParentId;
        targetNode.rectTransform = nextRt;
        const cleanChildren = dstParent.childrenIds.filter((id) => id !== nodeId);
        if (
          insertIndex !== undefined &&
          insertIndex >= 0 &&
          insertIndex <= cleanChildren.length
        ) {
          cleanChildren.splice(insertIndex, 0, nodeId);
        } else {
          cleanChildren.push(nodeId);
        }
        dstParent.childrenIds = cleanChildren;
      });
    },

    duplicateSelectedNode: () => {
      const { project, activeScreenId, editingPrefabId, selectedNodeIds } = get();
      const editable = resolveContainer(project);
      if (!editable || selectedNodeIds.length === 0) return;
      const targetId = selectedNodeIds[0];
      const original = editable.nodes[targetId];
      if (!original || !original.parentId) return;

      const idMap = new Map<string, string>();
      const collected: UINode[] = [];

      const collectSubtree = (id: string) => {
        const n = editable.nodes[id];
        if (!n) return;
        const newId = createId('node');
        idMap.set(id, newId);
        collected.push(clone(n));
        for (const cid of n.childrenIds) collectSubtree(cid);
      };
      collectSubtree(targetId);

      const clonedRootId = idMap.get(targetId)!;
      for (const n of collected) {
        const oldId = n.id;
        n.id = idMap.get(oldId)!;
        n.parentId =
          oldId === targetId
            ? original.parentId
            : n.parentId
              ? (idMap.get(n.parentId) ?? null)
              : null;
        n.childrenIds = n.childrenIds
          .map((cid) => idMap.get(cid))
          .filter((cid): cid is string => Boolean(cid));
        if (oldId === targetId) {
          n.name = `${n.name} Copy`;
          n.rectTransform.anchoredPosition.x += 24;
          n.rectTransform.anchoredPosition.y -= 24;
        }
      }

      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container || !container.nodes[original.parentId!]) return;
        if (container.isLinkedAlternative && container.screen && container.alternative) {
          const map: Record<string, UINode> = {};
          for (const n of collected) map[n.id] = n;
          addSubtreeInLinkedAlternative(
            container.screen,
            container.alternative,
            map,
            clonedRootId,
            original.parentId!
          );
          return;
        }
        for (const n of collected) {
          container.nodes[n.id] = n;
        }
        container.nodes[original.parentId!].childrenIds.push(clonedRootId);
      });

      set({ selectedNodeIds: [clonedRootId] });
    },

    deleteNodes: (nodeIds) => {
      const { activeScreenId, activeAlternativeId, editingPrefabId, project } =
        get();
      const preDeleteLayout =
        activeScreenId && !editingPrefabId
          ? computeCurrentLayout(
              project,
              activeScreenId,
              activeAlternativeId,
              null
            )
          : null;

      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;

        const removedIds = new Set<string>();
        const removedNames = new Map<string, string>();
        const targetNodesMap =
          container.isLinkedAlternative && container.screen
            ? container.screen.nodes
            : container.nodes;

        const removeRecursive = (id: string) => {
          const n = targetNodesMap[id];
          if (!n) return;
          removedIds.add(id);
          removedNames.set(id, n.name);
          for (const cid of [...n.childrenIds]) removeRecursive(cid);
          if (n.parentId && targetNodesMap[n.parentId]) {
            targetNodesMap[n.parentId].childrenIds = targetNodesMap[
              n.parentId
            ].childrenIds.filter((c) => c !== id);
          }
          delete targetNodesMap[id];
          if (activeScreenId && !editingPrefabId) {
            const normActiveAlt = activeAlternativeId || null;
            for (const [tid, tr] of Object.entries(draft.transitions)) {
              const matchesAlt = container.isLinkedAlternative
                ? tr.sourceScreenId === activeScreenId && tr.sourceButtonNodeId === id
                : tr.sourceScreenId === activeScreenId &&
                  (tr.sourceAlternativeId || null) === normActiveAlt &&
                  tr.sourceButtonNodeId === id;
              if (matchesAlt) {
                delete draft.transitions[tid];
              }
            }
          }
        };

        for (const id of nodeIds) {
          if (id === container.rootNodeId) continue;
          if (
            container.isLinkedAlternative &&
            container.alternative?.kind === 'visual' &&
            container.alternative.extraNodes?.[id]
          ) {
            const deletedExtra = deleteExtraNodeSubtree(container.alternative, id);
            for (const eid of deletedExtra) {
              removedIds.add(eid);
            }
            continue;
          }
          if (!targetNodesMap[id]) continue;
          removeRecursive(id);
        }

        if (container.kind === 'screen' && container.screen && removedIds.size > 0) {
          pruneOrphanedAlternativeDeltas(container.screen);
        }

        // Gracefully detach comments anchored to deleted nodes so feedback is never lost
        if (activeScreenId && !editingPrefabId && removedIds.size > 0) {
          const screen = draft.screens[activeScreenId];
          const normAlt = activeAlternativeId || null;
          if (screen?.comments && screen.comments.length > 0) {
            for (const comment of screen.comments) {
              if ((comment.alternativeId || null) !== normAlt) continue;
              if (!comment.nodeId) continue;
              const ownerInstanceId = comment.nodeId.includes('::')
                ? comment.nodeId.slice(0, comment.nodeId.indexOf('::'))
                : null;
              const isDeleted =
                removedIds.has(comment.nodeId) ||
                (ownerInstanceId !== null && removedIds.has(ownerInstanceId));
              if (!isDeleted) continue;

              let fallback = comment.fallbackCanvasPosition ?? { x: 0.5, y: 0.5 };
              if (preDeleteLayout) {
                const resolvedPt = resolveCommentCanvasPoint(
                  comment,
                  preDeleteLayout.layout,
                  preDeleteLayout.metrics.canvasWidth,
                  preDeleteLayout.metrics.canvasHeight
                );
                fallback = {
                  x:
                    Math.round(
                      Math.min(
                        1,
                        Math.max(
                          0,
                          resolvedPt.x / Math.max(1, preDeleteLayout.metrics.canvasWidth)
                        )
                      ) * 10000
                    ) / 10000,
                  y:
                    Math.round(
                      Math.min(
                        1,
                        Math.max(
                          0,
                          resolvedPt.y / Math.max(1, preDeleteLayout.metrics.canvasHeight)
                        )
                      ) * 10000
                    ) / 10000,
                };
              }

              const prevName =
                preDeleteLayout?.expanded.nodes[comment.nodeId]?.name ??
                removedNames.get(comment.nodeId) ??
                comment.nodeNameSnapshot;
              comment.nodeId = null;
              comment.nodeNameSnapshot = prevName;
              comment.position = fallback;
              comment.fallbackCanvasPosition = fallback;
            }
          }
        }
      });

      const editable = resolveContainer(get().project);
      set({
        selectedNodeIds: editable ? [editable.rootNodeId] : [],
      });
    },

    copySelectedNodes: (nodeIds) => {
      const state = get();
      const editable = resolveContainer(state.project);
      if (!editable) return false;
      const rawIds = (nodeIds ?? state.selectedNodeIds).filter(
        (id) => id !== editable.rootNodeId && Boolean(editable.nodes[id])
      );
      if (rawIds.length === 0) return false;

      // Exclude nodes whose ancestor is already in the selection
      const selectedSet = new Set(rawIds);
      const topIds = rawIds.filter((id) => {
        let cur = editable.nodes[id]?.parentId ?? null;
        while (cur) {
          if (selectedSet.has(cur)) return false;
          cur = editable.nodes[cur]?.parentId ?? null;
        }
        return true;
      });
      if (topIds.length === 0) return false;

      const collected: Record<string, UINode> = {};
      const walk = (id: string) => {
        const n = editable.nodes[id];
        if (!n) return;
        collected[id] = clone(n);
        for (const cid of n.childrenIds) walk(cid);
      };
      for (const id of topIds) walk(id);

      set({
        nodeClipboard: {
          nodes: collected,
          rootIds: topIds,
          sourceParentId: editable.nodes[topIds[0]]?.parentId ?? null,
        },
      });
      return true;
    },

    cutSelectedNodes: (nodeIds) => {
      const ok = get().copySelectedNodes(nodeIds);
      if (!ok) return false;
      const rootIds = get().nodeClipboard?.rootIds ?? [];
      if (rootIds.length > 0) {
        get().deleteNodes(rootIds);
      }
      return true;
    },

    pasteNodes: (options) => {
      const state = get();
      const clip = state.nodeClipboard;
      if (!clip || clip.rootIds.length === 0) return [];
      const editable = resolveContainer(state.project);
      if (!editable) return [];

      let targetParentId = options?.parentId ?? null;
      if (!targetParentId || !editable.nodes[targetParentId]) {
        const selId = state.selectedNodeIds[0];
        const selNode = selId ? editable.nodes[selId] : null;
        if (selNode && selId !== editable.rootNodeId && selNode.parentId && editable.nodes[selNode.parentId]) {
          targetParentId = selNode.parentId;
        } else {
          targetParentId = editable.rootNodeId;
        }
      }
      if (!editable.nodes[targetParentId]) return [];

      const idMap = new Map<string, string>();
      for (const oldId of Object.keys(clip.nodes)) {
        idMap.set(oldId, createId('node'));
      }

      const remappedNodes: UINode[] = [];
      const newRootIds: string[] = [];
      const sameParent = targetParentId === clip.sourceParentId;
      const firstOrigPos = clip.nodes[clip.rootIds[0]]?.rectTransform.anchoredPosition ?? { x: 0, y: 0 };

      // Convert canvas center-relative Y-up position into targetParent's local anchor space
      const layoutCtx = options?.position
        ? computeCurrentLayout(
            state.project,
            state.activeScreenId,
            state.activeAlternativeId,
            state.editingPrefabId
          )
        : null;
      const rootRect = layoutCtx?.layout[editable.rootNodeId];
      const targetParentRect = layoutCtx?.layout[targetParentId];

      for (const [oldId, rawNode] of Object.entries(clip.nodes)) {
        const newId = idMap.get(oldId)!;
        const copy = clone(rawNode);
        copy.id = newId;
        const isRootOfClip = clip.rootIds.includes(oldId);
        if (isRootOfClip) {
          copy.parentId = targetParentId;
          newRootIds.push(newId);
          if (options?.position) {
            const relX = copy.rectTransform.anchoredPosition.x - firstOrigPos.x;
            const relY = copy.rectTransform.anchoredPosition.y - firstOrigPos.y;
            if (rootRect && targetParentRect) {
              const rootMidX = rootRect.canvasBounds.minX + rootRect.width * 0.5;
              const rootMidY = rootRect.canvasBounds.minY + rootRect.height * 0.5;
              const targetCanvasX = rootMidX + options.position.x + relX;
              const targetCanvasY = rootMidY + options.position.y + relY;
              const rt = copy.rectTransform;
              const anchorRefX =
                targetParentRect.canvasBounds.minX +
                ((rt.anchorMin.x + rt.anchorMax.x) * 0.5) * targetParentRect.width;
              const anchorRefY =
                targetParentRect.canvasBounds.minY +
                ((rt.anchorMin.y + rt.anchorMax.y) * 0.5) * targetParentRect.height;
              copy.rectTransform.anchoredPosition = {
                x: Math.round(targetCanvasX - anchorRefX),
                y: Math.round(targetCanvasY - anchorRefY),
              };
            } else {
              copy.rectTransform.anchoredPosition = {
                x: Math.round(options.position.x + relX),
                y: Math.round(options.position.y + relY),
              };
            }
          } else if (sameParent) {
            copy.rectTransform.anchoredPosition.x += 24;
            copy.rectTransform.anchoredPosition.y -= 24;
          }
        } else {
          copy.parentId = copy.parentId ? (idMap.get(copy.parentId) ?? targetParentId) : targetParentId;
        }
        copy.childrenIds = copy.childrenIds
          .map((cid) => idMap.get(cid))
          .filter((cid): cid is string => Boolean(cid));

        for (const comp of copy.components) {
          const rec = comp as unknown as Record<string, unknown>;
          for (const key of [
            'targetGraphicNodeId',
            'graphicNodeId',
            'toggleGroupNodeId',
            'fillRectNodeId',
            'handleRectNodeId',
            'contentNodeId',
            'viewportNodeId',
            'placeholderNodeId',
            'textComponentNodeId',
            'captionTextNodeId',
            'templateNodeId',
            'itemTextNodeId',
          ]) {
            const val = rec[key];
            if (typeof val === 'string' && idMap.has(val)) {
              rec[key] = idMap.get(val);
            }
          }
        }
        remappedNodes.push(copy);
      }

      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        const parent = container?.nodes[targetParentId!];
        if (!container || !parent) return;
        if (container.isLinkedAlternative && container.screen && container.alternative) {
          const allMap: Record<string, UINode> = {};
          for (const n of remappedNodes) allMap[n.id] = n;
          for (const rid of newRootIds) {
            const sub: Record<string, UINode> = {};
            const collectSub = (id: string) => {
              const cur = allMap[id];
              if (!cur) return;
              sub[id] = cur;
              for (const cid of cur.childrenIds) collectSub(cid);
            };
            collectSub(rid);
            addSubtreeInLinkedAlternative(
              container.screen,
              container.alternative,
              sub,
              rid,
              targetParentId!
            );
          }
          return;
        }
        for (const n of remappedNodes) {
          container.nodes[n.id] = n;
        }
        for (const rid of newRootIds) {
          parent.childrenIds.push(rid);
        }
      });

      set({ selectedNodeIds: newRootIds });
      return newRootIds;
    },

    copyNodeStyle: (nodeId) => {
      const state = get();
      const targetId = nodeId ?? state.selectedNodeIds[0];
      if (!targetId) return false;
      const ctx = computeCurrentLayout(
        state.project,
        state.activeScreenId,
        state.activeAlternativeId,
        state.editingPrefabId
      );
      const node = ctx?.expanded.nodes[targetId];
      if (!node) return false;

      const payload: NodeStyleClipboardPayload = {};
      const img = node.components.find(
        (c): c is ImageComponent => c.type === 'Image'
      );
      if (img) {
        payload.image = {
          color: { ...img.color },
          spriteId: img.spriteId,
          spriteAtlasId: img.spriteAtlasId,
          imageType: img.imageType,
          preserveAspect: img.preserveAspect,
          fillMethod: img.fillMethod,
          fillAmount: img.fillAmount,
        };
      }
      const txt = node.components.find(
        (c): c is TmpTextComponent => c.type === 'TMP_Text'
      );
      if (txt) {
        payload.text = {
          fontId: txt.fontId,
          fontSize: txt.fontSize,
          color: { ...txt.color },
          fontStyle: txt.fontStyle,
          horizontalAlignment: txt.horizontalAlignment,
          verticalAlignment: txt.verticalAlignment,
          outlineWidth: txt.outlineWidth,
          outlineColor: { ...txt.outlineColor },
          lineSpacing: txt.lineSpacing,
          characterSpacing: txt.characterSpacing,
        };
      }
      if (!payload.image && !payload.text) return false;
      set({ styleClipboard: payload });
      return true;
    },

    pasteNodeStyle: (nodeIds) => {
      const state = get();
      const style = state.styleClipboard;
      if (!style) return false;
      const targets = (nodeIds ?? state.selectedNodeIds).filter(Boolean);
      if (targets.length === 0) return false;

      let appliedAny = false;
      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;
        for (const nid of targets) {
          const node = container.nodes[nid];
          if (!node) continue;
          if (container.isLinkedAlternative && container.screen && container.alternative) {
            const alt = container.alternative;
            const target = alt.kind === 'visual' ? alt.extraNodes?.[nid] : undefined;
            if (target) {
              if (style.image) {
                const img = target.components.find((c): c is ImageComponent => c.type === 'Image');
                if (img) {
                  Object.assign(img, clone(style.image));
                  appliedAny = true;
                }
              }
              if (style.text) {
                const txt = target.components.find((c): c is TmpTextComponent => c.type === 'TMP_Text');
                if (txt) {
                  Object.assign(txt, clone(style.text));
                  appliedAny = true;
                }
              }
            } else {
              if (style.image && node.components.some((c) => c.type === 'Image')) {
                for (const [k, v] of Object.entries(style.image)) {
                  upsertAlternativeOverride(container.screen, alt, draft.prefabs, nid, `component:Image.${k}`, v);
                }
                appliedAny = true;
              }
              if (style.text && node.components.some((c) => c.type === 'TMP_Text')) {
                for (const [k, v] of Object.entries(style.text)) {
                  upsertAlternativeOverride(container.screen, alt, draft.prefabs, nid, `component:TMP_Text.${k}`, v);
                }
                appliedAny = true;
              }
            }
            continue;
          }
          if (style.image) {
            const img = node.components.find(
              (c): c is ImageComponent => c.type === 'Image'
            );
            if (img) {
              Object.assign(img, clone(style.image));
              appliedAny = true;
            }
          }
          if (style.text) {
            const txt = node.components.find(
              (c): c is TmpTextComponent => c.type === 'TMP_Text'
            );
            if (txt) {
              Object.assign(txt, clone(style.text));
              appliedAny = true;
            }
          }
        }
      });
      return appliedAny;
    },

    reorderNode: (nodeId, direction) => {
      const editable = resolveContainer(get().project);
      if (!editable || nodeId === editable.rootNodeId) return;
      const node = editable.nodes[nodeId];
      if (!node || !node.parentId) return;
      const parent = editable.nodes[node.parentId];
      if (!parent) return;

      const idx = parent.childrenIds.indexOf(nodeId);
      if (idx < 0) return;
      const last = parent.childrenIds.length - 1;
      let targetIdx = idx;
      if (direction === 'front') targetIdx = last;
      else if (direction === 'forward') targetIdx = Math.min(last, idx + 1);
      else if (direction === 'backward') targetIdx = Math.max(0, idx - 1);
      else if (direction === 'back') targetIdx = 0;

      if (targetIdx === idx) return;
      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;
        if (container.isLinkedAlternative && container.screen && container.alternative) {
          const alt = container.alternative;
          if (alt.kind === 'visual' && alt.extraNodes?.[nodeId]) {
            const ex = alt.extraNodes[nodeId];
            if (ex.parentId && alt.extraNodes[ex.parentId]) {
              const p = alt.extraNodes[ex.parentId];
              const next = p.childrenIds.filter((id) => id !== nodeId);
              next.splice(targetIdx, 0, nodeId);
              p.childrenIds = next;
            } else {
              if (!alt.extraNodeInsertionOrder) alt.extraNodeInsertionOrder = {};
              alt.extraNodeInsertionOrder[nodeId] = targetIdx;
            }
            return;
          }
          if (alt.kind === 'visual') return;
          const p = container.screen.nodes[node.parentId!];
          if (!p) return;
          const next = p.childrenIds.filter((id) => id !== nodeId);
          next.splice(targetIdx, 0, nodeId);
          p.childrenIds = next;
          return;
        }
        const p = container.nodes[node.parentId!];
        if (!p) return;
        const next = p.childrenIds.filter((id) => id !== nodeId);
        next.splice(targetIdx, 0, nodeId);
        p.childrenIds = next;
      });
    },

    setAlignmentReference: (mode) => {
      set({ alignmentReference: mode });
      try {
        window.localStorage.setItem('uistudio_align_reference', mode);
      } catch {}
    },

    setAlignmentSyncAnchor: (enabled) => {
      set({ alignmentSyncAnchor: enabled });
      try {
        window.localStorage.setItem('uistudio_align_sync_anchor', String(enabled));
      } catch {}
    },

    alignNodes: (nodeIds, alignment, options) => {
      const state = get();
      const ctx = computeCurrentLayout(
        state.project,
        state.activeScreenId,
        state.activeAlternativeId,
        state.editingPrefabId
      );
      if (!ctx) return;
      const { editable, expanded, layout, metrics } = ctx;
      const targetIds = resolveAlignableTargets(
        nodeIds,
        expanded.nodes,
        layout,
        editable.rootNodeId,
        editable.isFullScreenLocked
      );
      if (targetIds.length === 0) return;

      const reference = options?.reference ?? state.alignmentReference;
      const syncAnchor = options?.syncAnchor ?? state.alignmentSyncAnchor;
      const canvasBounds = {
        minX: 0,
        maxX: metrics.canvasWidth,
        minY: 0,
        maxY: metrics.canvasHeight,
      };

      const posUpdates = computeAlignmentTransforms(
        targetIds,
        alignment,
        expanded.nodes,
        layout,
        canvasBounds,
        { reference, moveAsGroup: options?.moveAsGroup }
      );

      // Unity Sync Anchor mode: when aligning a single node (with non-driven anchors),
      // also move its responsive anchorMin/anchorMax to match the aligned edge/center in 1 Undo step.
      const rtUpdates: Record<string, RectTransformData> = {};
      if (syncAnchor && targetIds.length === 1) {
        const id = targetIds[0];
        const node = expanded.nodes[id];
        const rect = layout[id];
        if (node && rect && !rect.drivenBy?.anchors) {
          const movedPos = posUpdates[id] ?? node.rectTransform.anchoredPosition;
          const rtAfterMove: RectTransformData = {
            ...clone(node.rectTransform),
            anchoredPosition: { ...movedPos },
          };
          const { anchorMin, anchorMax } = computeAlignedAnchorTarget(
            alignment,
            rtAfterMove
          );
          const anchorsDiffer =
            Math.abs(anchorMin.x - rtAfterMove.anchorMin.x) > 1e-4 ||
            Math.abs(anchorMax.x - rtAfterMove.anchorMax.x) > 1e-4 ||
            Math.abs(anchorMin.y - rtAfterMove.anchorMin.y) > 1e-4 ||
            Math.abs(anchorMax.y - rtAfterMove.anchorMax.y) > 1e-4;
          if (anchorsDiffer) {
            const reanchored = reanchorPreservingVisualRect(
              rtAfterMove,
              anchorMin,
              anchorMax,
              rect.parentWidth,
              rect.parentHeight
            );
            reanchored.anchoredPosition = {
              x: Math.round(reanchored.anchoredPosition.x),
              y: Math.round(reanchored.anchoredPosition.y),
            };
            rtUpdates[id] = reanchored;
            delete posUpdates[id];
          }
        }
      }

      if (
        Object.keys(posUpdates).length === 0 &&
        Object.keys(rtUpdates).length === 0
      ) {
        return;
      }

      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;

        for (const [id, nextRt] of Object.entries(rtUpdates)) {
          if (container.isLinkedAlternative && container.screen && container.alternative) {
            if (container.alternative.extraNodes?.[id]) {
              container.alternative.extraNodes[id].rectTransform = nextRt;
            } else {
              const prevRt = expanded.nodes[id]?.rectTransform;
              if (prevRt) {
                recordRectTransformOverrides(
                  container.screen,
                  container.alternative,
                  draft.prefabs,
                  id,
                  nextRt
                );
              }
            }
          } else {
            const parsed = parsePrefabNodeId(id, container.nodes);
            if (parsed) {
              const inst = container.nodes[parsed.instanceRootId];
              if (inst?.prefabInstance) {
                upsertOverride(inst.prefabInstance.overrides, parsed.sourceNodeId, 'rectTransform.anchorMin', nextRt.anchorMin);
                upsertOverride(inst.prefabInstance.overrides, parsed.sourceNodeId, 'rectTransform.anchorMax', nextRt.anchorMax);
                upsertOverride(inst.prefabInstance.overrides, parsed.sourceNodeId, 'rectTransform.anchoredPosition', nextRt.anchoredPosition);
                upsertOverride(inst.prefabInstance.overrides, parsed.sourceNodeId, 'rectTransform.sizeDelta', nextRt.sizeDelta);
              }
            } else if (container.nodes[id]) {
              container.nodes[id].rectTransform = nextRt;
            }
          }
        }

        for (const [id, nextPos] of Object.entries(posUpdates)) {
          if (container.isLinkedAlternative && container.screen && container.alternative) {
            if (container.alternative.extraNodes?.[id]) {
              container.alternative.extraNodes[id].rectTransform.anchoredPosition = nextPos;
            } else {
              upsertAlternativeOverride(
                container.screen,
                container.alternative,
                draft.prefabs,
                id,
                'rectTransform.anchoredPosition',
                nextPos
              );
            }
          } else {
            const parsed = parsePrefabNodeId(id, container.nodes);
            if (parsed) {
              const inst = container.nodes[parsed.instanceRootId];
              if (inst?.prefabInstance) {
                upsertOverride(
                  inst.prefabInstance.overrides,
                  parsed.sourceNodeId,
                  'rectTransform.anchoredPosition',
                  nextPos
                );
              }
            } else if (container.nodes[id]) {
              container.nodes[id].rectTransform.anchoredPosition = nextPos;
            }
          }
        }
      });
    },

    distributeNodes: (nodeIds, axis) => {
      const state = get();
      const ctx = computeCurrentLayout(
        state.project,
        state.activeScreenId,
        state.activeAlternativeId,
        state.editingPrefabId
      );
      if (!ctx) return;
      const { editable, expanded, layout, metrics } = ctx;
      const targetIds = resolveAlignableTargets(
        nodeIds,
        expanded.nodes,
        layout,
        editable.rootNodeId,
        editable.isFullScreenLocked
      );
      const isContainerDist =
        axis === 'spaceBetweenH' ||
        axis === 'spaceBetweenV' ||
        axis === 'spaceEvenlyH' ||
        axis === 'spaceEvenlyV';
      if (!isContainerDist && targetIds.length < 3) return;
      if (isContainerDist && targetIds.length < 2) return;

      const updates = computeDistributionTransforms(
        targetIds,
        axis,
        expanded.nodes,
        layout,
        {
          minX: 0,
          maxX: metrics.canvasWidth,
          minY: 0,
          maxY: metrics.canvasHeight,
        }
      );
      if (Object.keys(updates).length === 0) return;

      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;
        for (const [id, nextPos] of Object.entries(updates)) {
          if (container.isLinkedAlternative && container.screen && container.alternative) {
            if (container.alternative.extraNodes?.[id]) {
              container.alternative.extraNodes[id].rectTransform.anchoredPosition = nextPos;
            } else {
              upsertAlternativeOverride(
                container.screen,
                container.alternative,
                draft.prefabs,
                id,
                'rectTransform.anchoredPosition',
                nextPos
              );
            }
          } else {
            const parsed = parsePrefabNodeId(id, container.nodes);
            if (parsed) {
              const inst = container.nodes[parsed.instanceRootId];
              if (inst?.prefabInstance) {
                upsertOverride(
                  inst.prefabInstance.overrides,
                  parsed.sourceNodeId,
                  'rectTransform.anchoredPosition',
                  nextPos
                );
              }
            } else if (container.nodes[id]) {
              container.nodes[id].rectTransform.anchoredPosition = nextPos;
            }
          }
        }
      });
    },

    tidyUpNodes: (nodeIds) => {
      const state = get();
      const ctx = computeCurrentLayout(
        state.project,
        state.activeScreenId,
        state.activeAlternativeId,
        state.editingPrefabId
      );
      if (!ctx) return;
      const { editable, expanded, layout } = ctx;
      const targetIds = resolveAlignableTargets(
        nodeIds,
        expanded.nodes,
        layout,
        editable.rootNodeId,
        editable.isFullScreenLocked
      );
      if (targetIds.length < 3) return;

      const updates = computeTidyUpTransforms(targetIds, expanded.nodes, layout);
      if (Object.keys(updates).length === 0) return;

      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;
        for (const [id, nextPos] of Object.entries(updates)) {
          if (container.isLinkedAlternative && container.screen && container.alternative) {
            if (container.alternative.extraNodes?.[id]) {
              container.alternative.extraNodes[id].rectTransform.anchoredPosition = nextPos;
            } else {
              upsertAlternativeOverride(
                container.screen,
                container.alternative,
                draft.prefabs,
                id,
                'rectTransform.anchoredPosition',
                nextPos
              );
            }
          } else {
            const parsed = parsePrefabNodeId(id, container.nodes);
            if (parsed) {
              const inst = container.nodes[parsed.instanceRootId];
              if (inst?.prefabInstance) {
                upsertOverride(
                  inst.prefabInstance.overrides,
                  parsed.sourceNodeId,
                  'rectTransform.anchoredPosition',
                  nextPos
                );
              }
            } else if (container.nodes[id]) {
              container.nodes[id].rectTransform.anchoredPosition = nextPos;
            }
          }
        }
      });
    },

    setNodesSpacing: (nodeIds, axis, spacing) => {
      const state = get();
      const ctx = computeCurrentLayout(
        state.project,
        state.activeScreenId,
        state.activeAlternativeId,
        state.editingPrefabId
      );
      if (!ctx) return;
      const { editable, expanded, layout } = ctx;
      const targetIds = resolveAlignableTargets(
        nodeIds,
        expanded.nodes,
        layout,
        editable.rootNodeId,
        editable.isFullScreenLocked
      );
      if (targetIds.length < 2) return;

      const updates = computeUniformSpacingTransforms(
        targetIds,
        axis,
        spacing,
        expanded.nodes,
        layout
      );
      if (Object.keys(updates).length === 0) return;

      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;
        for (const [id, nextPos] of Object.entries(updates)) {
          if (container.isLinkedAlternative && container.screen && container.alternative) {
            if (container.alternative.extraNodes?.[id]) {
              container.alternative.extraNodes[id].rectTransform.anchoredPosition = nextPos;
            } else {
              upsertAlternativeOverride(
                container.screen,
                container.alternative,
                draft.prefabs,
                id,
                'rectTransform.anchoredPosition',
                nextPos
              );
            }
          } else {
            const parsed = parsePrefabNodeId(id, container.nodes);
            if (parsed) {
              const inst = container.nodes[parsed.instanceRootId];
              if (inst?.prefabInstance) {
                upsertOverride(
                  inst.prefabInstance.overrides,
                  parsed.sourceNodeId,
                  'rectTransform.anchoredPosition',
                  nextPos
                );
              }
            } else if (container.nodes[id]) {
              container.nodes[id].rectTransform.anchoredPosition = nextPos;
            }
          }
        }
      });
    },

    swapNodePositions: (nodeIds) => {
      const state = get();
      const ctx = computeCurrentLayout(
        state.project,
        state.activeScreenId,
        state.activeAlternativeId,
        state.editingPrefabId
      );
      if (!ctx) return;
      const { editable, expanded, layout } = ctx;
      const targetIds = resolveAlignableTargets(
        nodeIds,
        expanded.nodes,
        layout,
        editable.rootNodeId,
        editable.isFullScreenLocked
      );
      if (targetIds.length !== 2) return;
      const updates = computeSwapPositionsTransforms(
        targetIds[0],
        targetIds[1],
        expanded.nodes,
        layout
      );
      if (Object.keys(updates).length === 0) return;
      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;
        for (const [id, nextPos] of Object.entries(updates)) {
          if (container.isLinkedAlternative && container.screen && container.alternative) {
            if (container.alternative.extraNodes?.[id]) {
              container.alternative.extraNodes[id].rectTransform.anchoredPosition = nextPos;
            } else {
              upsertAlternativeOverride(
                container.screen,
                container.alternative,
                draft.prefabs,
                id,
                'rectTransform.anchoredPosition',
                nextPos
              );
            }
          } else {
            const parsed = parsePrefabNodeId(id, container.nodes);
            if (parsed) {
              const inst = container.nodes[parsed.instanceRootId];
              if (inst?.prefabInstance) {
                upsertOverride(
                  inst.prefabInstance.overrides,
                  parsed.sourceNodeId,
                  'rectTransform.anchoredPosition',
                  nextPos
                );
              }
            } else if (container.nodes[id]) {
              container.nodes[id].rectTransform.anchoredPosition = nextPos;
            }
          }
        }
      });
    },

    mirrorNodePositions: (nodeIds, axis) => {
      const state = get();
      const ctx = computeCurrentLayout(
        state.project,
        state.activeScreenId,
        state.activeAlternativeId,
        state.editingPrefabId
      );
      if (!ctx) return;
      const { editable, expanded, layout } = ctx;
      const targetIds = resolveAlignableTargets(
        nodeIds,
        expanded.nodes,
        layout,
        editable.rootNodeId,
        editable.isFullScreenLocked
      );
      if (targetIds.length < 2) return;
      const updates = computeMirrorPositionsTransforms(
        targetIds,
        axis,
        expanded.nodes,
        layout
      );
      if (Object.keys(updates).length === 0) return;
      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;
        for (const [id, nextPos] of Object.entries(updates)) {
          if (container.isLinkedAlternative && container.screen && container.alternative) {
            if (container.alternative.extraNodes?.[id]) {
              container.alternative.extraNodes[id].rectTransform.anchoredPosition = nextPos;
            } else {
              upsertAlternativeOverride(
                container.screen,
                container.alternative,
                draft.prefabs,
                id,
                'rectTransform.anchoredPosition',
                nextPos
              );
            }
          } else {
            const parsed = parsePrefabNodeId(id, container.nodes);
            if (parsed) {
              const inst = container.nodes[parsed.instanceRootId];
              if (inst?.prefabInstance) {
                upsertOverride(
                  inst.prefabInstance.overrides,
                  parsed.sourceNodeId,
                  'rectTransform.anchoredPosition',
                  nextPos
                );
              }
            } else if (container.nodes[id]) {
              container.nodes[id].rectTransform.anchoredPosition = nextPos;
            }
          }
        }
      });
    },

    snapNodesToGrid: (nodeIds, gridStep = 1) => {
      const state = get();
      const ctx = computeCurrentLayout(
        state.project,
        state.activeScreenId,
        state.activeAlternativeId,
        state.editingPrefabId
      );
      if (!ctx) return;
      const { editable, expanded, layout } = ctx;
      const targetIds = resolveAlignableTargets(
        nodeIds,
        expanded.nodes,
        layout,
        editable.rootNodeId,
        editable.isFullScreenLocked
      );
      if (targetIds.length === 0) return;
      const updates = computeSnapToGridTransforms(
        targetIds,
        gridStep,
        expanded.nodes,
        layout
      );
      if (Object.keys(updates).length === 0) return;
      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;
        for (const [id, nextRt] of Object.entries(updates)) {
          if (container.isLinkedAlternative && container.screen && container.alternative) {
            if (container.alternative.extraNodes?.[id]) {
              container.alternative.extraNodes[id].rectTransform = nextRt;
            } else {
              const prevRt = expanded.nodes[id]?.rectTransform;
              if (prevRt) {
                recordRectTransformOverrides(
                  container.screen,
                  container.alternative,
                  draft.prefabs,
                  id,
                  nextRt
                );
              }
            }
          } else {
            const parsed = parsePrefabNodeId(id, container.nodes);
            if (parsed) {
              const inst = container.nodes[parsed.instanceRootId];
              if (inst?.prefabInstance) {
                upsertOverride(inst.prefabInstance.overrides, parsed.sourceNodeId, 'rectTransform.anchoredPosition', nextRt.anchoredPosition);
                upsertOverride(inst.prefabInstance.overrides, parsed.sourceNodeId, 'rectTransform.sizeDelta', nextRt.sizeDelta);
              }
            } else if (container.nodes[id]) {
              container.nodes[id].rectTransform = nextRt;
            }
          }
        }
      });
    },

    stretchNodesToParent: (nodeIds, axis) => {
      const state = get();
      const ctx = computeCurrentLayout(
        state.project,
        state.activeScreenId,
        state.activeAlternativeId,
        state.editingPrefabId
      );
      if (!ctx) return;
      const { editable, expanded, layout } = ctx;
      const targetIds = resolveAlignableTargets(
        nodeIds,
        expanded.nodes,
        layout,
        editable.rootNodeId,
        editable.isFullScreenLocked
      ).filter(
        (id) =>
          id !== editable.rootNodeId &&
          Boolean(expanded.nodes[id]?.parentId) &&
          !layout[id]?.drivenBy?.anchors
      );
      if (targetIds.length === 0) return;

      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;
        for (const id of targetIds) {
          const prevRt = expanded.nodes[id]?.rectTransform;
          if (!prevRt) continue;
          const nextRt = computeStretchToParentRect(prevRt, axis);
          if (container.isLinkedAlternative && container.screen && container.alternative) {
            if (container.alternative.extraNodes?.[id]) {
              container.alternative.extraNodes[id].rectTransform = nextRt;
            } else {
              recordRectTransformOverrides(
                container.screen,
                container.alternative,
                draft.prefabs,
                id,
                nextRt
              );
            }
          } else {
            const parsed = parsePrefabNodeId(id, container.nodes);
            if (parsed) {
              const inst = container.nodes[parsed.instanceRootId];
              if (inst?.prefabInstance) {
                upsertOverride(inst.prefabInstance.overrides, parsed.sourceNodeId, 'rectTransform.anchorMin', nextRt.anchorMin);
                upsertOverride(inst.prefabInstance.overrides, parsed.sourceNodeId, 'rectTransform.anchorMax', nextRt.anchorMax);
                upsertOverride(inst.prefabInstance.overrides, parsed.sourceNodeId, 'rectTransform.anchoredPosition', nextRt.anchoredPosition);
                upsertOverride(inst.prefabInstance.overrides, parsed.sourceNodeId, 'rectTransform.sizeDelta', nextRt.sizeDelta);
              }
            } else if (container.nodes[id]) {
              container.nodes[id].rectTransform = nextRt;
            }
          }
        }
      });
    },

    cornersToAnchors: (nodeIds) => {
      const state = get();
      const ctx = computeCurrentLayout(
        state.project,
        state.activeScreenId,
        state.activeAlternativeId,
        state.editingPrefabId
      );
      if (!ctx) return;
      const { editable, expanded, layout } = ctx;
      const targetIds = resolveAlignableTargets(
        nodeIds,
        expanded.nodes,
        layout,
        editable.rootNodeId,
        editable.isFullScreenLocked
      ).filter((id) => !layout[id]?.drivenBy?.posX || !layout[id]?.drivenBy?.posY);
      if (targetIds.length === 0) return;

      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;
        for (const id of targetIds) {
          const prevRt = expanded.nodes[id]?.rectTransform;
          if (!prevRt) continue;
          const nextRt = computeCornersToAnchorsRect(prevRt);
          if (container.isLinkedAlternative && container.screen && container.alternative) {
            if (container.alternative.extraNodes?.[id]) {
              container.alternative.extraNodes[id].rectTransform = nextRt;
            } else {
              recordRectTransformOverrides(
                container.screen,
                container.alternative,
                draft.prefabs,
                id,
                nextRt
              );
            }
          } else {
            const parsed = parsePrefabNodeId(id, container.nodes);
            if (parsed) {
              const inst = container.nodes[parsed.instanceRootId];
              if (inst?.prefabInstance) {
                upsertOverride(inst.prefabInstance.overrides, parsed.sourceNodeId, 'rectTransform.anchoredPosition', nextRt.anchoredPosition);
                upsertOverride(inst.prefabInstance.overrides, parsed.sourceNodeId, 'rectTransform.sizeDelta', nextRt.sizeDelta);
              }
            } else if (container.nodes[id]) {
              container.nodes[id].rectTransform = nextRt;
            }
          }
        }
      });
    },

    matchNodesSize: (nodeIds, axis, strategy = 'first') => {
      const state = get();
      const ctx = computeCurrentLayout(
        state.project,
        state.activeScreenId,
        state.activeAlternativeId,
        state.editingPrefabId
      );
      if (!ctx) return;
      const { editable, expanded, layout } = ctx;
      const validIds = resolveAlignableTargets(
        nodeIds,
        expanded.nodes,
        layout,
        editable.rootNodeId,
        editable.isFullScreenLocked
      ).filter((id) => id !== editable.rootNodeId);
      if (strategy !== 'parent' && validIds.length < 2) return;
      if (strategy === 'parent' && validIds.length < 1) return;

      let targetW = layout[validIds[0]].width;
      let targetH = layout[validIds[0]].height;
      if (strategy === 'largest') {
        targetW = Math.max(...validIds.map((id) => layout[id].width));
        targetH = Math.max(...validIds.map((id) => layout[id].height));
      } else if (strategy === 'smallest') {
        targetW = Math.min(...validIds.map((id) => layout[id].width));
        targetH = Math.min(...validIds.map((id) => layout[id].height));
      }

      const startIdx = strategy === 'first' ? 1 : 0;
      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;
        for (let i = startIdx; i < validIds.length; i++) {
          const id = validIds[i];
          const n = container.nodes[id];
          const cur = layout[id];
          if (!n || !cur) continue;
          const refW =
            strategy === 'parent'
              ? layout[expanded.nodes[id]?.parentId ?? '']?.width ?? cur.width
              : targetW;
          const refH =
            strategy === 'parent'
              ? layout[expanded.nodes[id]?.parentId ?? '']?.height ?? cur.height
              : targetH;
          const dw = refW - cur.width;
          const dh = refH - cur.height;
          const nextSize = {
            x:
              axis === 'width' || axis === 'both'
                ? Math.round(n.rectTransform.sizeDelta.x + dw)
                : n.rectTransform.sizeDelta.x,
            y:
              axis === 'height' || axis === 'both'
                ? Math.round(n.rectTransform.sizeDelta.y + dh)
                : n.rectTransform.sizeDelta.y,
          };
          if (container.isLinkedAlternative && container.screen && container.alternative) {
            if (container.alternative.extraNodes?.[id]) {
              container.alternative.extraNodes[id].rectTransform.sizeDelta = nextSize;
            } else {
              upsertAlternativeOverride(
                container.screen,
                container.alternative,
                draft.prefabs,
                id,
                'rectTransform.sizeDelta',
                nextSize
              );
            }
          } else {
            n.rectTransform.sizeDelta = nextSize;
          }
        }
      });
    },

    wrapNodesInLayoutGroup: (nodeIds, requestedKind = 'auto') => {
      const state = get();
      const ctx = computeCurrentLayout(
        state.project,
        state.activeScreenId,
        state.activeAlternativeId,
        state.editingPrefabId
      );
      if (!ctx) return null;
      const { editable, expanded, layout } = ctx;
      const topIds = resolveAlignableTargets(
        nodeIds,
        expanded.nodes,
        layout,
        editable.rootNodeId,
        editable.isFullScreenLocked
      ).filter((id) => id !== editable.rootNodeId && Boolean(editable.nodes[id]?.parentId));
      if (topIds.length === 0) return null;

      const inferred = detectPreferredLayoutGroupConfig(topIds, layout);
      const effectiveKind =
        requestedKind === 'auto' ? inferred.kind : requestedKind;
      const orderedIds =
        effectiveKind === 'horizontal'
          ? [...topIds].sort((a, b) => layout[a].canvasBounds.minX - layout[b].canvasBounds.minX)
          : effectiveKind === 'vertical'
            ? [...topIds].sort((a, b) => layout[b].canvasBounds.maxY - layout[a].canvasBounds.maxY)
            : inferred.orderedIds;

      const targetParentId = editable.nodes[orderedIds[0]]!.parentId!;
      const parentRect = layout[targetParentId];
      const parentNode = editable.nodes[targetParentId];
      if (!parentRect || !parentNode) return null;

      if (
        editable.isLinkedAlternative &&
        editable.alternative?.kind === 'visual' &&
        orderedIds.some((id) => !editable.alternative?.extraNodes?.[id])
      ) {
        get().showToast(t('toast.visualBaseHierarchyLocked'));
        return null;
      }

      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const id of orderedIds) {
        const b = layout[id].canvasBounds;
        if (b.minX < minX) minX = b.minX;
        if (b.maxX > maxX) maxX = b.maxX;
        if (b.minY < minY) minY = b.minY;
        if (b.maxY > maxY) maxY = b.maxY;
      }
      const w = Math.max(10, Math.round(maxX - minX));
      const h = Math.max(10, Math.round(maxY - minY));
      const pBounds = parentRect.canvasBounds;
      const parentMidX = pBounds.minX + parentRect.width * 0.5;
      const parentMidY = pBounds.minY + parentRect.height * 0.5;
      const containerMidX = (minX + maxX) / 2;
      const containerMidY = (minY + maxY) / 2;

      const layoutCompType =
        effectiveKind === 'horizontal'
          ? 'HorizontalLayoutGroup'
          : effectiveKind === 'vertical'
            ? 'VerticalLayoutGroup'
            : 'GridLayoutGroup';
      const layoutComp = createDefaultComponent(layoutCompType);
      if (
        layoutComp.type === 'HorizontalLayoutGroup' ||
        layoutComp.type === 'VerticalLayoutGroup'
      ) {
        layoutComp.spacing =
          effectiveKind === 'horizontal' ? inferred.spacingX : inferred.spacingY;
        layoutComp.childAlignment = 'MiddleCenter';
        layoutComp.childControlWidth = false;
        layoutComp.childControlHeight = false;
        layoutComp.childForceExpandWidth = false;
        layoutComp.childForceExpandHeight = false;
      } else if (layoutComp.type === 'GridLayoutGroup') {
        layoutComp.cellSize = { x: inferred.cellWidth, y: inferred.cellHeight };
        layoutComp.spacing = { x: inferred.spacingX, y: inferred.spacingY };
        layoutComp.childAlignment = 'UpperLeft';
        layoutComp.constraint = 'FixedColumnCount';
        layoutComp.constraintCount = Math.max(1, inferred.columnCount);
      }

      const defaultName =
        effectiveKind === 'horizontal'
          ? 'HorizontalLayout'
          : effectiveKind === 'vertical'
            ? 'VerticalLayout'
            : 'GridLayout';
      const containerNode = createNode(
        defaultName,
        targetParentId,
        {
          anchorMin: { x: 0.5, y: 0.5 },
          anchorMax: { x: 0.5, y: 0.5 },
          pivot: { x: 0.5, y: 0.5 },
          anchoredPosition: {
            x: Math.round(containerMidX - parentMidX),
            y: Math.round(containerMidY - parentMidY),
          },
          sizeDelta: { x: w, y: h },
          rotationZ: 0,
          scale: { x: 1, y: 1 },
        },
        [layoutComp]
      );

      const siblingOrder = parentNode.childrenIds;
      const insertAt = Math.max(
        0,
        Math.min(
          ...orderedIds.map((id) => {
            const idx = siblingOrder.indexOf(id);
            return idx >= 0 ? idx : siblingOrder.length;
          })
        )
      );

      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;

        if (container.isLinkedAlternative && container.screen && container.alternative) {
          if (container.alternative.kind === 'visual') {
            const extraNodes = container.alternative.extraNodes ?? {};
            container.alternative.extraNodes = extraNodes;
            for (const id of orderedIds) {
              const n = extraNodes[id];
              if (!n) continue;
              if (n.parentId && extraNodes[n.parentId]) {
                extraNodes[n.parentId].childrenIds = extraNodes[
                  n.parentId
                ].childrenIds.filter((cid) => cid !== id);
              }
              n.parentId = containerNode.id;
              n.rectTransform = {
                ...n.rectTransform,
                anchorMin: { x: 0.5, y: 0.5 },
                anchorMax: { x: 0.5, y: 0.5 },
                sizeDelta: {
                  x: Math.round(layout[id].width),
                  y: Math.round(layout[id].height),
                },
              };
            }
            containerNode.childrenIds = [...orderedIds];
            extraNodes[containerNode.id] = containerNode;
            if (extraNodes[targetParentId]) {
              extraNodes[targetParentId].childrenIds.push(containerNode.id);
            }
            return;
          }
        }

        const p = container.nodes[targetParentId];
        if (!p) return;
        for (const id of orderedIds) {
          const n = container.nodes[id];
          if (!n) continue;
          if (n.parentId && container.nodes[n.parentId]) {
            container.nodes[n.parentId].childrenIds = container.nodes[
              n.parentId
            ].childrenIds.filter((cid) => cid !== id);
          }
          n.parentId = containerNode.id;
          n.rectTransform = {
            ...n.rectTransform,
            anchorMin: { x: 0.5, y: 0.5 },
            anchorMax: { x: 0.5, y: 0.5 },
            sizeDelta: {
              x: Math.round(layout[id].width),
              y: Math.round(layout[id].height),
            },
          };
        }
        containerNode.childrenIds = [...orderedIds];
        container.nodes[containerNode.id] = containerNode;
        const nextParentChildren = p.childrenIds.filter(
          (cid) => !orderedIds.includes(cid)
        );
        nextParentChildren.splice(
          Math.min(insertAt, nextParentChildren.length),
          0,
          containerNode.id
        );
        p.childrenIds = nextParentChildren;
      });

      set({ selectedNodeIds: [containerNode.id] });
      get().showToast(
        t('alignment.toastWrappedLayoutGroup', {
          type: layoutCompType,
          count: orderedIds.length,
        })
      );
      return containerNode.id;
    },

    bakeLayoutGroup: (nodeId) => {
      const state = get();
      const ctx = computeCurrentLayout(
        state.project,
        state.activeScreenId,
        state.activeAlternativeId,
        state.editingPrefabId
      );
      if (!ctx) return false;
      const { editable, expanded, layout } = ctx;
      if (editable.isLinkedAlternative && editable.alternative?.kind === 'state') {
        return false;
      }
      const node = expanded.nodes[nodeId];
      const parentRect = layout[nodeId];
      if (!node || !parentRect || node.locked) return false;
      const lgComp = node.components.find(
        (c) =>
          c.type === 'HorizontalLayoutGroup' ||
          c.type === 'VerticalLayoutGroup' ||
          c.type === 'GridLayoutGroup'
      );
      if (!lgComp) return false;

      const bakedChildren: Record<string, RectTransformData> = {};
      for (const childId of node.childrenIds) {
        const child = expanded.nodes[childId];
        const childRect = layout[childId];
        if (!child || !childRect) continue;
        const baked = reparentPreservingVisualRect(
          {
            ...child.rectTransform,
            anchorMin: { x: 0.5, y: 0.5 },
            anchorMax: { x: 0.5, y: 0.5 },
          },
          childRect,
          parentRect
        );
        baked.anchoredPosition = {
          x: Math.round(baked.anchoredPosition.x),
          y: Math.round(baked.anchoredPosition.y),
        };
        baked.sizeDelta = {
          x: Math.round(childRect.width),
          y: Math.round(childRect.height),
        };
        bakedChildren[childId] = baked;
      }

      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;
        for (const [cid, nextRt] of Object.entries(bakedChildren)) {
          if (container.isLinkedAlternative && container.screen && container.alternative) {
            if (container.alternative.extraNodes?.[cid]) {
              container.alternative.extraNodes[cid].rectTransform = nextRt;
            } else {
              const prevRt = expanded.nodes[cid]?.rectTransform;
              if (prevRt) {
                recordRectTransformOverrides(
                  container.screen,
                  container.alternative,
                  draft.prefabs,
                  cid,
                  nextRt
                );
              }
            }
          } else if (container.nodes[cid]) {
            container.nodes[cid].rectTransform = nextRt;
          }
        }

        if (container.isLinkedAlternative && container.screen && container.alternative) {
          if (container.alternative.kind === 'visual') {
            if (container.alternative.extraNodes?.[nodeId]) {
              container.alternative.extraNodes[nodeId].components =
                container.alternative.extraNodes[nodeId].components.filter(
                  (c) => c.type !== lgComp.type
                );
            } else {
              removeComponentInLinkedAlternative(
                container.screen,
                container.alternative,
                nodeId,
                lgComp.type
              );
            }
          }
        } else if (container.nodes[nodeId]) {
          container.nodes[nodeId].components = container.nodes[
            nodeId
          ].components.filter((c) => c.type !== lgComp.type);
        }
      });

      get().showToast(
        t('alignment.toastBakedLayoutGroup', {
          type: lgComp.type,
          count: Object.keys(bakedChildren).length,
        })
      );
      return true;
    },

    wrapNodesInContainer: (nodeIds, name = 'Container') => {
      const state = get();
      const ctx = computeCurrentLayout(
        state.project,
        state.activeScreenId,
        state.activeAlternativeId,
        state.editingPrefabId
      );
      if (!ctx) return null;
      const { editable, layout } = ctx;

      const rawValid = Array.from(new Set(nodeIds)).filter((id) => {
        const n = editable.nodes[id];
        return Boolean(n && id !== editable.rootNodeId && n.parentId && layout[id]);
      });
      if (rawValid.length === 0) return null;

      // Exclude descendants of other selected nodes
      const selectedSet = new Set(rawValid);
      const topIds = rawValid.filter((id) => {
        let cur = editable.nodes[id]?.parentId ?? null;
        while (cur) {
          if (selectedSet.has(cur)) return false;
          cur = editable.nodes[cur]?.parentId ?? null;
        }
        return true;
      });
      if (topIds.length === 0) return null;

      const targetParentId = editable.nodes[topIds[0]]!.parentId!;
      const parentRect = layout[targetParentId];
      const parentNode = editable.nodes[targetParentId];
      if (!parentRect || !parentNode) return null;

      // Compute union bounds of all wrapped nodes
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const id of topIds) {
        const b = layout[id].canvasBounds;
        if (b.minX < minX) minX = b.minX;
        if (b.maxX > maxX) maxX = b.maxX;
        if (b.minY < minY) minY = b.minY;
        if (b.maxY > maxY) maxY = b.maxY;
      }

      const w = Math.max(10, Math.round(maxX - minX));
      const h = Math.max(10, Math.round(maxY - minY));
      const pBounds = parentRect.canvasBounds;
      const parentMidX = pBounds.minX + parentRect.width * 0.5;
      const parentMidY = pBounds.minY + parentRect.height * 0.5;
      const containerMidX = (minX + maxX) / 2;
      const containerMidY = (minY + maxY) / 2;

      const containerNode = createNode(name.trim() || 'Container', targetParentId, {
        anchorMin: { x: 0.5, y: 0.5 },
        anchorMax: { x: 0.5, y: 0.5 },
        pivot: { x: 0.5, y: 0.5 },
        anchoredPosition: {
          x: Math.round(containerMidX - parentMidX),
          y: Math.round(containerMidY - parentMidY),
        },
        sizeDelta: { x: w, y: h },
        rotationZ: 0,
        scale: { x: 1, y: 1 },
      });

      const syntheticContainerComputed = {
        ...parentRect,
        nodeId: containerNode.id,
        width: w,
        height: h,
        canvasBounds: {
          minX,
          maxX: minX + w,
          minY,
          maxY: minY + h,
          width: w,
          height: h,
        },
        pivotCanvas: { x: minX + w * 0.5, y: minY + h * 0.5 },
      };

      const preservedRts: Record<string, RectTransformData> = {};
      for (const id of topIds) {
        preservedRts[id] = reparentPreservingVisualRect(
          editable.nodes[id].rectTransform,
          layout[id],
          syntheticContainerComputed
        );
      }

      // Preserve sibling order inside container & insert container at highest sibling position
      const siblingOrder = parentNode.childrenIds;
      const orderedTopIds = [...topIds].sort(
        (a, b) => siblingOrder.indexOf(a) - siblingOrder.indexOf(b)
      );
      const insertAt = Math.max(
        0,
        Math.min(
          ...orderedTopIds.map((id) => {
            const idx = siblingOrder.indexOf(id);
            return idx >= 0 ? idx : siblingOrder.length;
          })
        )
      );

      if (
        editable.isLinkedAlternative &&
        editable.alternative?.kind === 'visual' &&
        orderedTopIds.some((id) => !editable.alternative?.extraNodes?.[id])
      ) {
        get().showToast(t('toast.visualBaseHierarchyLocked'));
        return null;
      }

      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;

        if (container.isLinkedAlternative && container.screen && container.alternative) {
          if (container.alternative.kind === 'visual') {
            const extraNodes = container.alternative.extraNodes ?? {};
            container.alternative.extraNodes = extraNodes;
            for (const id of orderedTopIds) {
              const n = extraNodes[id];
              if (!n) continue;
              if (n.parentId && extraNodes[n.parentId]) {
                extraNodes[n.parentId].childrenIds = extraNodes[
                  n.parentId
                ].childrenIds.filter((cid) => cid !== id);
              }
              if (container.alternative.extraNodeInsertionOrder) {
                delete container.alternative.extraNodeInsertionOrder[id];
              }
              n.parentId = containerNode.id;
              n.rectTransform = preservedRts[id];
            }
            containerNode.childrenIds = orderedTopIds;
            extraNodes[containerNode.id] = containerNode;
            if (extraNodes[targetParentId]) {
              const clampedIdx = Math.min(insertAt, extraNodes[targetParentId].childrenIds.length);
              extraNodes[targetParentId].childrenIds.splice(clampedIdx, 0, containerNode.id);
            } else {
              container.alternative.extraNodeInsertionOrder = {
                ...(container.alternative.extraNodeInsertionOrder ?? {}),
                [containerNode.id]: insertAt,
              };
            }
            return;
          }
          // Linked UI State: restructure shared base screen hierarchy
          const baseNodes = container.screen.nodes;
          const baseParent = baseNodes[targetParentId];
          if (!baseParent) return;
          for (const id of orderedTopIds) {
            const n = baseNodes[id];
            if (!n) continue;
            if (n.parentId && baseNodes[n.parentId]) {
              baseNodes[n.parentId].childrenIds = baseNodes[
                n.parentId
              ].childrenIds.filter((cid) => cid !== id);
            }
            n.parentId = containerNode.id;
            n.rectTransform = preservedRts[id];
          }
          containerNode.childrenIds = orderedTopIds;
          baseNodes[containerNode.id] = containerNode;
          const clampedIdx = Math.min(insertAt, baseParent.childrenIds.length);
          baseParent.childrenIds.splice(clampedIdx, 0, containerNode.id);
          return;
        }

        const dstParent = container.nodes[targetParentId];
        if (!dstParent) return;

        for (const id of orderedTopIds) {
          const n = container.nodes[id];
          if (!n) continue;
          if (n.parentId && container.nodes[n.parentId]) {
            container.nodes[n.parentId].childrenIds = container.nodes[
              n.parentId
            ].childrenIds.filter((cid) => cid !== id);
          }
          n.parentId = containerNode.id;
          n.rectTransform = preservedRts[id];
        }

        containerNode.childrenIds = orderedTopIds;
        container.nodes[containerNode.id] = containerNode;
        const clampedIdx = Math.min(insertAt, dstParent.childrenIds.length);
        dstParent.childrenIds.splice(clampedIdx, 0, containerNode.id);
      });

      set({ selectedNodeIds: [containerNode.id] });
      return containerNode.id;
    },

    unwrapContainerNode: (nodeId) => {
      const state = get();
      const ctx = computeCurrentLayout(
        state.project,
        state.activeScreenId,
        state.activeAlternativeId,
        state.editingPrefabId
      );
      if (!ctx) return false;
      const { editable, layout } = ctx;
      const node = editable.nodes[nodeId];
      if (
        !node ||
        nodeId === editable.rootNodeId ||
        !node.parentId ||
        node.prefabInstance ||
        node.childrenIds.length === 0
      ) {
        return false;
      }
      const parentNode = editable.nodes[node.parentId];
      const parentRect = layout[node.parentId];
      if (!parentNode || !parentRect) return false;

      const childIds = node.childrenIds.filter((cid) => Boolean(editable.nodes[cid]));
      if (childIds.length === 0) return false;

      const nextRts: Record<string, RectTransformData> = {};
      for (const cid of childIds) {
        const cRect = layout[cid];
        if (cRect) {
          nextRts[cid] = reparentPreservingVisualRect(
            editable.nodes[cid].rectTransform,
            cRect,
            parentRect
          );
        }
      }

      if (
        editable.isLinkedAlternative &&
        editable.alternative?.kind === 'visual' &&
        (!editable.alternative.extraNodes?.[nodeId] ||
          childIds.some((cid) => !editable.alternative?.extraNodes?.[cid]))
      ) {
        get().showToast(t('toast.visualBaseHierarchyLocked'));
        return false;
      }

      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;

        if (container.isLinkedAlternative && container.screen && container.alternative) {
          if (container.alternative.kind === 'visual') {
            const extraNodes = container.alternative.extraNodes;
            if (!extraNodes || !extraNodes[nodeId]) return;
            const parentExtra = extraNodes[node.parentId!];
            const prevInsertIdx = container.alternative.extraNodeInsertionOrder?.[nodeId];
            for (const cid of childIds) {
              const child = extraNodes[cid];
              if (!child) continue;
              child.parentId = node.parentId!;
              if (nextRts[cid]) child.rectTransform = nextRts[cid];
              if (!parentExtra && prevInsertIdx !== undefined) {
                container.alternative.extraNodeInsertionOrder = {
                  ...(container.alternative.extraNodeInsertionOrder ?? {}),
                  [cid]: prevInsertIdx,
                };
              }
            }
            if (parentExtra) {
              const idx = parentExtra.childrenIds.indexOf(nodeId);
              const nextChildren = parentExtra.childrenIds.filter((id) => id !== nodeId);
              const insertIdx = idx >= 0 ? idx : nextChildren.length;
              nextChildren.splice(insertIdx, 0, ...childIds);
              parentExtra.childrenIds = nextChildren;
            }
            if (container.alternative.extraNodeInsertionOrder) {
              delete container.alternative.extraNodeInsertionOrder[nodeId];
            }
            delete extraNodes[nodeId];
            return;
          }
          // Linked UI State: unwrap in shared base screen hierarchy
          const baseNodes = container.screen.nodes;
          const parent = baseNodes[node.parentId!];
          const target = baseNodes[nodeId];
          if (!parent || !target) return;
          const idx = parent.childrenIds.indexOf(nodeId);
          for (const cid of childIds) {
            const child = baseNodes[cid];
            if (!child) continue;
            child.parentId = parent.id;
            if (nextRts[cid]) child.rectTransform = nextRts[cid];
          }
          const nextParentChildren = parent.childrenIds.filter((id) => id !== nodeId);
          const insertIdx = idx >= 0 ? idx : nextParentChildren.length;
          nextParentChildren.splice(insertIdx, 0, ...childIds);
          parent.childrenIds = nextParentChildren;
          delete baseNodes[nodeId];
          pruneOrphanedAlternativeDeltas(container.screen);
          return;
        }

        const parent = container.nodes[node.parentId!];
        const target = container.nodes[nodeId];
        if (!parent || !target) return;

        const idx = parent.childrenIds.indexOf(nodeId);
        for (const cid of childIds) {
          const child = container.nodes[cid];
          if (!child) continue;
          child.parentId = parent.id;
          if (nextRts[cid]) {
            child.rectTransform = nextRts[cid];
          }
        }
        const nextParentChildren = parent.childrenIds.filter((id) => id !== nodeId);
        const insertIdx = idx >= 0 ? idx : nextParentChildren.length;
        nextParentChildren.splice(insertIdx, 0, ...childIds);
        parent.childrenIds = nextParentChildren;
        delete container.nodes[nodeId];
      });

      set({ selectedNodeIds: childIds });
      return true;
    },

    anchorsToCorners: (nodeId) => {
      const state = get();
      const ctx = computeCurrentLayout(
        state.project,
        state.activeScreenId,
        state.activeAlternativeId,
        state.editingPrefabId
      );
      if (!ctx) return;
      const { editable, expanded, layout } = ctx;
      const node = expanded.nodes[nodeId];
      const rect = layout[nodeId];
      if (!node || !rect || nodeId === editable.rootNodeId || !node.parentId) return;
      const parentRect = layout[node.parentId];
      if (!parentRect) return;

      const pw = Math.max(1, parentRect.width);
      const ph = Math.max(1, parentRect.height);
      const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
      const r4 = (v: number) => Math.round(v * 10000) / 10000;
      const minX = r4(
        clamp01((rect.canvasBounds.minX - parentRect.canvasBounds.minX) / pw)
      );
      const maxX = r4(
        clamp01((rect.canvasBounds.maxX - parentRect.canvasBounds.minX) / pw)
      );
      const minY = r4(
        clamp01((rect.canvasBounds.minY - parentRect.canvasBounds.minY) / ph)
      );
      const maxY = r4(
        clamp01((rect.canvasBounds.maxY - parentRect.canvasBounds.minY) / ph)
      );
      get().reanchorNode(nodeId, { x: minX, y: minY }, { x: maxX, y: maxY });
    },

    setImageNativeSize: (nodeId) => {
      const state = get();
      const ctx = computeCurrentLayout(
        state.project,
        state.activeScreenId,
        state.activeAlternativeId,
        state.editingPrefabId
      );
      if (!ctx) return false;
      const node = ctx.expanded.nodes[nodeId];
      if (!node || nodeId === ctx.editable.rootNodeId) return false;
      const img = node.components.find(
        (c): c is ImageComponent => c.type === 'Image'
      );
      if (!img?.spriteId) return false;
      const sprite = state.project.assets.sprites[img.spriteId];
      if (!sprite || sprite.width <= 0 || sprite.height <= 0) return false;

      const ppuRatio =
        (state.project.canvasConfig.referencePixelsPerUnit || 100) /
        Math.max(1, sprite.pixelsPerUnit || 100);
      const targetW = Math.max(1, Math.round(sprite.width * ppuRatio));
      const targetH = Math.max(1, Math.round(sprite.height * ppuRatio));

      get().updateNodeRectTransform(nodeId, (rt, parentW, parentH) => {
        const anchorW = (rt.anchorMax.x - rt.anchorMin.x) * parentW;
        const anchorH = (rt.anchorMax.y - rt.anchorMin.y) * parentH;
        return {
          ...rt,
          sizeDelta: {
            x: Math.round(targetW - anchorW),
            y: Math.round(targetH - anchorH),
          },
        };
      });
      return true;
    },

    convertLayoutGroupDirection: (nodeId) => {
      const editable = resolveContainer(get().project);
      const node = editable?.nodes[nodeId];
      if (!node) return false;
      const existing = node.components.find(
        (c): c is HorizontalLayoutGroupComponent | VerticalLayoutGroupComponent =>
          c.type === 'HorizontalLayoutGroup' || c.type === 'VerticalLayoutGroup'
      );
      if (!existing) return false;

      const targetType =
        existing.type === 'HorizontalLayoutGroup'
          ? 'VerticalLayoutGroup'
          : 'HorizontalLayoutGroup';

      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;
        const converted = {
          ...clone(existing),
          type: targetType,
        } as HorizontalLayoutGroupComponent | VerticalLayoutGroupComponent;
        if (container.isLinkedAlternative && container.screen && container.alternative) {
          if (container.alternative.kind === 'visual') {
            addComponentInLinkedAlternative(
              container.screen,
              container.alternative,
              nodeId,
              converted
            );
            return;
          }
          // In 'state', convert on shared base node
          const base = container.screen.nodes[nodeId];
          if (!base) return;
          const idx = base.components.findIndex((c) => c.type === existing.type);
          if (idx >= 0) base.components[idx] = converted;
          return;
        }
        const target = container.nodes[nodeId];
        if (!target) return;
        const idx = target.components.findIndex((c) => c.type === existing.type);
        if (idx < 0) return;
        target.components[idx] = converted;
      });
      return true;
    },

    // Components
    addComponentToNode: (nodeId, type) => {
      const editable = resolveContainer(get().project);
      const existingNode = editable?.nodes[nodeId];
      if (!existingNode) return;

      const isVisualLinked =
        editable.isLinkedAlternative && editable.alternative?.kind === 'visual';

      if (
        !isVisualLinked &&
        isLayoutGroupComponent(type) &&
        existingNode.components.some((c) => isLayoutGroupComponent(c.type))
      ) {
        get().showToast(t('toast.onlyOneLayoutGroup'));
        return;
      }

      const isGraphic = (ct: UIComponentType) =>
        ct === 'Image' || ct === 'RawImage' || ct === 'TMP_Text';
      if (
        !isVisualLinked &&
        isGraphic(type) &&
        existingNode.components.some((c) => isGraphic(c.type) && c.type !== type)
      ) {
        get().showToast(t('toast.onlyOneGraphic'));
        return;
      }

      let errMsg: string | null = null;
      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;
        const comp = createDefaultComponent(type);
        if (
          comp.type === 'Button' ||
          comp.type === 'Toggle' ||
          comp.type === 'TMP_Dropdown'
        ) {
          comp.targetGraphicNodeId = nodeId;
        }
        if (container.isLinkedAlternative && container.screen && container.alternative) {
          const res = addComponentInLinkedAlternative(
            container.screen,
            container.alternative,
            nodeId,
            comp
          );
          if (!res.ok && res.reason) errMsg = res.reason;
          return;
        }
        const node = container.nodes[nodeId];
        if (!node) return;
        if (node.components.some((c) => c.type === type)) return;
        node.components.push(comp);
      });
      if (errMsg) get().showToast(errMsg);
    },

    removeComponentFromNode: (nodeId, type) => {
      let stateDisabled = false;
      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;
        if (container.isLinkedAlternative && container.screen && container.alternative) {
          const res = removeComponentInLinkedAlternative(
            container.screen,
            container.alternative,
            nodeId,
            type
          );
          stateDisabled = res.mode === 'shared-state-disabled';
          return;
        }
        const node = container.nodes[nodeId];
        if (!node) return;
        node.components = node.components.filter((c) => c.type !== type);
        if (container.kind === 'screen' && container.screen) {
          pruneOrphanedAlternativeDeltas(container.screen);
        }
      });
      if (stateDisabled) {
        get().showToast(t('toast.componentDisabledInState', { type }));
      }
    },

    copyComponentValues: (nodeId, compType) => {
      const state = get();
      const ctx = computeCurrentLayout(
        state.project,
        state.activeScreenId,
        state.activeAlternativeId,
        state.editingPrefabId
      );
      const node = ctx?.expanded.nodes[nodeId];
      const comp = node?.components.find((c) => c.type === compType);
      if (!comp) return false;
      set({ componentClipboard: clone(comp) });
      return true;
    },

    pasteComponentValues: (nodeId, compType) => {
      const clip = get().componentClipboard;
      if (!clip || clip.type !== compType) return false;
      const editable = resolveContainer(get().project);
      const existingNode = editable?.nodes[nodeId];
      if (!existingNode) return false;
      if (!existingNode.components.some((c) => c.type === compType)) return false;

      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;
        if (container.isLinkedAlternative && container.screen && container.alternative) {
          const alt = container.alternative;
          if (alt.kind === 'visual' && alt.extraNodes?.[nodeId]) {
            const idx = alt.extraNodes[nodeId].components.findIndex((c) => c.type === compType);
            if (idx >= 0) alt.extraNodes[nodeId].components[idx] = clone(clip);
            return;
          }
          for (const [k, v] of Object.entries(clip as unknown as Record<string, unknown>)) {
            if (k === 'type') continue;
            upsertAlternativeOverride(
              container.screen,
              alt,
              draft.prefabs,
              nodeId,
              `component:${compType}.${k}`,
              v
            );
          }
          return;
        }
        const node = container.nodes[nodeId];
        if (!node) return;
        const idx = node.components.findIndex((c) => c.type === compType);
        if (idx < 0) return;
        node.components[idx] = clone(clip);
      });
      return true;
    },

    pasteComponentAsNew: (nodeId) => {
      const clip = get().componentClipboard;
      if (!clip) return false;
      const editable = resolveContainer(get().project);
      const existingNode = editable?.nodes[nodeId];
      if (!existingNode) return false;

      const isVisualLinked =
        editable.isLinkedAlternative && editable.alternative?.kind === 'visual';

      if (
        !isVisualLinked &&
        isLayoutGroupComponent(clip.type) &&
        existingNode.components.some(
          (c) => isLayoutGroupComponent(c.type) && c.type !== clip.type
        )
      ) {
        get().showToast(t('toast.onlyOneLayoutGroup'));
        return false;
      }

      const isGraphic = (ct: UIComponentType) =>
        ct === 'Image' || ct === 'RawImage' || ct === 'TMP_Text';
      if (
        !isVisualLinked &&
        isGraphic(clip.type) &&
        existingNode.components.some(
          (c) => isGraphic(c.type) && c.type !== clip.type
        )
      ) {
        get().showToast(t('toast.onlyOneGraphic'));
        return false;
      }

      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;
        const copied = clone(clip);
        if (container.isLinkedAlternative && container.screen && container.alternative) {
          addComponentInLinkedAlternative(
            container.screen,
            container.alternative,
            nodeId,
            copied
          );
          return;
        }
        const node = container.nodes[nodeId];
        if (!node) return;
        const idx = node.components.findIndex((c) => c.type === clip.type);
        if (idx >= 0) {
          node.components[idx] = copied;
        } else {
          node.components.push(copied);
        }
      });
      return true;
    },

    resetNodeComponent: (nodeId, compType) => {
      const editable = resolveContainer(get().project);
      const existingNode = editable?.nodes[nodeId];
      if (!existingNode) return false;
      if (!existingNode.components.some((c) => c.type === compType)) return false;

      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;
        const fresh = createDefaultComponent(compType);
        if (
          fresh.type === 'Button' ||
          fresh.type === 'Toggle' ||
          fresh.type === 'TMP_Dropdown'
        ) {
          fresh.targetGraphicNodeId = nodeId;
        }
        if (container.isLinkedAlternative && container.screen && container.alternative) {
          const alt = container.alternative;
          if (alt.kind === 'visual' && alt.extraNodes?.[nodeId]) {
            const idx = alt.extraNodes[nodeId].components.findIndex((c) => c.type === compType);
            if (idx >= 0) alt.extraNodes[nodeId].components[idx] = fresh;
            return;
          }
          for (const [k, v] of Object.entries(fresh as unknown as Record<string, unknown>)) {
            if (k === 'type') continue;
            upsertAlternativeOverride(
              container.screen,
              alt,
              draft.prefabs,
              nodeId,
              `component:${compType}.${k}`,
              v
            );
          }
          return;
        }
        const node = container.nodes[nodeId];
        if (!node) return;
        const idx = node.components.findIndex((c) => c.type === compType);
        if (idx < 0) return;
        node.components[idx] = fresh;
      });
      return true;
    },

    copyRectTransform: (nodeId) => {
      const state = get();
      const ctx = computeCurrentLayout(
        state.project,
        state.activeScreenId,
        state.activeAlternativeId,
        state.editingPrefabId
      );
      const node = ctx?.expanded.nodes[nodeId];
      if (!node) return false;
      set({ rectTransformClipboard: clone(node.rectTransform) });
      return true;
    },

    pasteRectTransform: (nodeId) => {
      const clip = get().rectTransformClipboard;
      if (!clip) return false;
      get().updateNodeRectTransform(nodeId, () => clone(clip));
      return true;
    },

    resetNodeRectTransform: (nodeId) => {
      get().updateNodeRectTransform(nodeId, () => ({
        anchorMin: { x: 0.5, y: 0.5 },
        anchorMax: { x: 0.5, y: 0.5 },
        pivot: { x: 0.5, y: 0.5 },
        anchoredPosition: { x: 0, y: 0 },
        sizeDelta: { x: 200, y: 200 },
        rotationZ: 0,
        scale: { x: 1, y: 1 },
      }));
      return true;
    },

    updateNodeComponent: (nodeId, compType, fieldPath, value) => {
      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;

        if (container.isLinkedAlternative && container.screen && container.alternative) {
          const alt = container.alternative;
          // Extra node inside a Visual Option -> mutate directly
          if (alt.kind === 'visual' && alt.extraNodes?.[nodeId]) {
            const comp = alt.extraNodes[nodeId].components.find(
              (c) => c.type === compType
            );
            if (!comp) return;
            const parts = fieldPath.split('.');
            let cursor = comp as unknown as Record<string, unknown>;
            for (let i = 0; i < parts.length - 1; i++) {
              const p = parts[i];
              if (typeof cursor[p] !== 'object' || cursor[p] === null) {
                cursor[p] = {};
              }
              cursor = cursor[p] as Record<string, unknown>;
            }
            cursor[parts[parts.length - 1]] = clone(value);
            return;
          }

          // Expanded template child ("inst::src") or direct base node
          let effectiveTargetId = nodeId;
          const resolvedNode = container.nodes[nodeId];
          if (
            !nodeId.includes('::') &&
            resolvedNode?.prefabInstance &&
            !resolvedNode.components.some((c) => c.type === compType)
          ) {
            const prefab = draft.prefabs[resolvedNode.prefabInstance.prefabId];
            if (prefab) {
              effectiveTargetId = `${nodeId}::${prefab.rootNodeId}`;
            }
          }

          upsertAlternativeOverride(
            container.screen,
            alt,
            draft.prefabs,
            effectiveTargetId,
            `component:${compType}.${fieldPath}`,
            value
          );
          return;
        }

        // Case 1: Editing an expanded child inside a Prefab Instance -> record override!
        const parsed = parsePrefabNodeId(nodeId, container.nodes);
        if (parsed) {
          const inst = container.nodes[parsed.instanceRootId];
          if (!inst?.prefabInstance) return;
          upsertOverride(
            inst.prefabInstance.overrides,
            parsed.sourceNodeId,
            `component:${compType}.${fieldPath}`,
            value
          );
          return;
        }

        const node = container.nodes[nodeId];
        if (!node) return;

        // Case 2: Editing a component inherited on the root of a Prefab Instance -> record override!
        if (
          node.prefabInstance &&
          !node.components.some((c) => c.type === compType)
        ) {
          const prefab = draft.prefabs[node.prefabInstance.prefabId];
          if (prefab) {
            upsertOverride(
              node.prefabInstance.overrides,
              prefab.rootNodeId,
              `component:${compType}.${fieldPath}`,
              value
            );
            return;
          }
        }

        const comp = node.components.find((c) => c.type === compType);
        if (!comp) return;

        const parts = fieldPath.split('.');
        let cursor = comp as unknown as Record<string, unknown>;
        for (let i = 0; i < parts.length - 1; i++) {
          const p = parts[i];
          if (typeof cursor[p] !== 'object' || cursor[p] === null) {
            cursor[p] = {};
          }
          cursor = cursor[p] as Record<string, unknown>;
        }
        cursor[parts[parts.length - 1]] = clone(value);
      });
    },

    // Reusable Prefabs
    groupNodeAsPrefab: (nodeId, prefabName) => {
      const { project, activeScreenId, editingPrefabId } = get();
      const editable = resolveContainer(project);
      if (!editable) return;
      const target = editable.nodes[nodeId];
      if (!target || nodeId === editable.rootNodeId) {
        get().showToast(t('toast.selectChildForTemplate'));
        return;
      }
      if (target.prefabInstance) {
        get().showToast(t('toast.alreadyTemplateInstance'));
        return;
      }

      if (
        editable.isLinkedAlternative &&
        editable.alternative?.kind === 'visual' &&
        !editable.alternative.extraNodes?.[nodeId]
      ) {
        get().showToast(t('toast.visualBaseHierarchyLocked'));
        return;
      }

      const prefabId = createId('prefab');
      const finalName = prefabName?.trim() || target.name;

      // Extract subtree into PrefabAsset
      const prefabNodes: Record<string, UINode> = {};
      const subtreeIds: string[] = [];
      const collect = (id: string) => {
        const n = editable.nodes[id];
        if (!n) return;
        subtreeIds.push(id);
        const copy = clone(n);
        if (id === nodeId) {
          copy.parentId = null;
          copy.rectTransform.anchoredPosition = { x: 0, y: 0 };
        }
        prefabNodes[id] = copy;
        for (const cid of n.childrenIds) collect(cid);
      };
      collect(nodeId);

      const newPrefab: PrefabAsset = {
        id: prefabId,
        name: finalName,
        category: 'Custom Templates',
        source: 'local',
        rootNodeId: nodeId,
        nodes: prefabNodes,
      };

      get().commitProject((draft) => {
        draft.prefabs[prefabId] = newPrefab;
        const container = resolveContainer(draft, true);
        if (!container) return;
        const targetMap =
          container.isLinkedAlternative && container.alternative?.kind === 'visual'
            ? container.alternative.extraNodes
            : container.isLinkedAlternative && container.screen
              ? container.screen.nodes
              : container.nodes;
        if (!targetMap) return;
        const orig = targetMap[nodeId];
        if (!orig) return;

        // Remove internal children from scene node map (now owned by PrefabAsset)
        for (const id of subtreeIds) {
          if (id !== nodeId) delete targetMap[id];
        }
        orig.childrenIds = [];
        orig.components = [];
        orig.prefabInstance = {
          prefabId,
          overrides: [],
        };
        if (container.isLinkedAlternative && container.screen && container.alternative?.kind === 'state') {
          pruneOrphanedAlternativeDeltas(container.screen);
        }
      });

      get().showToast(t('toast.createdTemplate', { name: finalName }));
    },

    unpackPrefabInstance: (instanceNodeId) => {
      const { project, activeScreenId, activeAlternativeId, editingPrefabId } = get();
      const editable = resolveContainer(project);
      if (!editable) return;
      const inst = editable.nodes[instanceNodeId];
      if (!inst?.prefabInstance) return;

      if (
        editable.isLinkedAlternative &&
        editable.alternative?.kind === 'visual' &&
        !editable.alternative.extraNodes?.[instanceNodeId]
      ) {
        get().showToast(t('toast.visualBaseHierarchyLocked'));
        return;
      }

      const expanded = expandNodeTreeWithPrefabs(
        editable.rootNodeId,
        editable.nodes,
        project.prefabs
      );

      // Collect expanded subtree under instanceNodeId and assign fresh clean node IDs
      const oldToNew = new Map<string, string>();
      const unpackedNodes: UINode[] = [];
      const walk = (id: string) => {
        const n = expanded.nodes[id];
        if (!n) return;
        const newId = id === instanceNodeId ? instanceNodeId : createId('node');
        oldToNew.set(id, newId);
        unpackedNodes.push(clone(n));
        for (const cid of n.childrenIds) walk(cid);
      };
      walk(instanceNodeId);

      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;
        const targetMap =
          container.isLinkedAlternative && container.alternative?.kind === 'visual'
            ? container.alternative.extraNodes
            : container.isLinkedAlternative && container.screen
              ? container.screen.nodes
              : container.nodes;
        if (!targetMap) return;
        for (const n of unpackedNodes) {
          const oldId = n.id;
          n.id = oldToNew.get(oldId)!;
          delete n.prefabInstance;
          delete n.sourcePrefabNodeId;
          if (oldId !== instanceNodeId && n.parentId) {
            n.parentId = oldToNew.get(n.parentId) ?? instanceNodeId;
          }
          n.childrenIds = n.childrenIds
            .map((cid) => oldToNew.get(cid) ?? cid);
          targetMap[n.id] = n;
        }

        // Remap any comments anchored to expanded template children ("inst::src") to their new unpacked node IDs
        if (activeScreenId && !editingPrefabId) {
          const screen = draft.screens[activeScreenId];
          const normAlt = activeAlternativeId || null;
          if (screen?.comments && screen.comments.length > 0) {
            for (const comment of screen.comments) {
              if ((comment.alternativeId || null) !== normAlt) continue;
              if (comment.nodeId && oldToNew.has(comment.nodeId)) {
                comment.nodeId = oldToNew.get(comment.nodeId)!;
              }
            }
          }
        }
      });

      get().showToast(t('toast.unpackedTemplate'));
    },

    revertPrefabOverride: (instanceNodeId, targetSourceNodeId, propertyPath) => {
      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;
        if (
          container.isLinkedAlternative &&
          container.alternative &&
          !container.alternative.extraNodes?.[instanceNodeId]
        ) {
          revertAlternativeOverrides(container.alternative, {
            targetNodeId: `${instanceNodeId}::${targetSourceNodeId}`,
            propertyPath,
          });
          return;
        }
        const targetMap =
          container.isLinkedAlternative && container.alternative?.extraNodes?.[instanceNodeId]
            ? container.alternative.extraNodes
            : container.nodes;
        const inst = targetMap[instanceNodeId];
        if (!inst?.prefabInstance) return;
        inst.prefabInstance.overrides = inst.prefabInstance.overrides.filter(
          (o) =>
            !(
              o.targetSourceNodeId === targetSourceNodeId &&
              o.propertyPath === propertyPath
            )
        );
      });
    },

    revertAllPrefabOverrides: (instanceNodeId) => {
      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;
        if (
          container.isLinkedAlternative &&
          container.alternative &&
          !container.alternative.extraNodes?.[instanceNodeId]
        ) {
          const prefix = `${instanceNodeId}::`;
          container.alternative.overrides = (container.alternative.overrides ?? []).filter(
            (o) => o.targetNodeId !== instanceNodeId && !o.targetNodeId.startsWith(prefix)
          );
          return;
        }
        const targetMap =
          container.isLinkedAlternative && container.alternative?.extraNodes?.[instanceNodeId]
            ? container.alternative.extraNodes
            : container.nodes;
        const inst = targetMap[instanceNodeId];
        if (!inst?.prefabInstance) return;
        inst.prefabInstance.overrides = [];
      });
      get().showToast(t('toast.revertedOverrides'));
    },

    applyPrefabOverridesToSource: (instanceNodeId) => {
      get().commitProject((draft) => {
        const container = resolveContainer(draft, true);
        if (!container) return;
        if (
          container.isLinkedAlternative &&
          container.alternative &&
          !container.alternative.extraNodes?.[instanceNodeId]
        ) {
          const resolvedInst = container.nodes[instanceNodeId];
          if (!resolvedInst?.prefabInstance) return;
          const prefab = draft.prefabs[resolvedInst.prefabInstance.prefabId];
          if (!prefab) return;
          const prefix = `${instanceNodeId}::`;
          const altOverrides = container.alternative.overrides ?? [];
          for (const ov of altOverrides) {
            if (!ov.targetNodeId.startsWith(prefix)) continue;
            const srcId = ov.targetNodeId.slice(prefix.length);
            const targetNode = prefab.nodes[srcId];
            if (targetNode) {
              applyOverrideToNode(targetNode, {
                targetSourceNodeId: srcId,
                propertyPath: ov.propertyPath,
                value: ov.value,
              });
            }
          }
          container.alternative.overrides = altOverrides.filter(
            (o) => !o.targetNodeId.startsWith(prefix)
          );
          return;
        }
        const targetMap =
          container.isLinkedAlternative && container.alternative?.extraNodes?.[instanceNodeId]
            ? container.alternative.extraNodes
            : container.nodes;
        const inst = targetMap[instanceNodeId];
        if (!inst?.prefabInstance) return;
        const prefab = draft.prefabs[inst.prefabInstance.prefabId];
        if (!prefab) return;

        for (const ov of inst.prefabInstance.overrides) {
          const targetNode = prefab.nodes[ov.targetSourceNodeId];
          if (targetNode) {
            applyOverrideToNode(targetNode, ov);
          }
        }
        inst.prefabInstance.overrides = [];
      });
      get().showToast(t('toast.appliedOverrides'));
    },

    deletePrefab: (prefabId) => {
      const { editingPrefabId } = get();
      get().commitProject((draft) => {
        delete draft.prefabs[prefabId];
      });
      if (editingPrefabId === prefabId) {
        get().exitPrefabEditing();
      }
    },

    // Assets & Unity Sync
    uploadLocalSprite: async (file) => {
      const base64 = await readFileAsBase64(file);
      let sprite: SpriteAsset;

      if (get().bridgeOnline) {
        sprite = await bridgeApi.uploadSprite(
          get().project.id,
          file.name,
          base64
        );
      } else {
        const dims = await readImageDimsFromDataUrl(base64);
        const id = createId('spr');
        sprite = {
          id,
          name: file.name.replace(/\.[^.]+$/, ''),
          path: `assets/sprites/${id}_${file.name}`,
          url: base64,
          width: dims.width,
          height: dims.height,
          pixelsPerUnit: 100,
          border: { left: 0, bottom: 0, right: 0, top: 0 },
          pivot: { x: 0.5, y: 0.5 },
          source: 'local',
        };
      }

      get().commitProject((draft) => {
        draft.assets.sprites[sprite.id] = sprite;
      });
      get().showToast(
        t('toast.importedImage', {
          name: sprite.name,
          width: sprite.width,
          height: sprite.height,
        })
      );
      return sprite;
    },

    uploadLocalFont: async (file) => {
      const base64 = await readFileAsBase64(file);
      let font: FontAsset;

      if (get().bridgeOnline) {
        font = await bridgeApi.uploadFont(get().project.id, file.name, base64);
      } else {
        const id = createId('fnt');
        const ext = file.name.split('.').pop()?.toLowerCase();
        const stem = file.name.replace(/\.[^.]+$/, '');
        font = {
          id,
          name: stem,
          familyName: stem.replace(/[^a-zA-Z0-9_-]/g, '_'),
          path: `assets/fonts/${id}_${file.name}`,
          url: base64,
          format: ext === 'otf' ? 'otf' : ext === 'woff2' ? 'woff2' : 'ttf',
          source: 'local',
        };
      }

      await ensureFontLoaded(font);
      get().commitProject((draft) => {
        draft.assets.fonts[font.id] = font;
      });
      get().showToast(t('toast.importedFont', { name: font.name }));
      return font;
    },

    updateSpriteMeta: (spriteId, partial) => {
      get().commitProject((draft) => {
        const s = draft.assets.sprites[spriteId];
        if (!s) return;
        if (partial.border) s.border = { ...partial.border };
        if (partial.pixelsPerUnit !== undefined) {
          s.pixelsPerUnit = Math.max(1, partial.pixelsPerUnit);
        }
        if (partial.name !== undefined && partial.name.trim()) {
          s.name = partial.name.trim();
        }
      });
    },

    createLocalSpriteAtlas: (name, spriteIds = []) => {
      const trimmed = name.trim();
      if (!trimmed) return null;
      const id = createId('atlas');
      get().commitProject((draft) => {
        if (!draft.assets.spriteAtlases) {
          draft.assets.spriteAtlases = {};
        }
        const validIds = Array.from(new Set(spriteIds)).filter((sid) =>
          Boolean(draft.assets.sprites[sid])
        );
        draft.assets.spriteAtlases[id] = {
          id,
          name: trimmed,
          path: `assets/atlases/${trimmed}.spriteatlas`,
          spriteIds: validIds,
          source: 'local',
        };
      });
      get().showToast(t('toast.createdAtlas', { name: trimmed }));
      return id;
    },

    updateSpriteAtlasSprites: (atlasId, spriteIds) => {
      get().commitProject((draft) => {
        const atlas = draft.assets.spriteAtlases?.[atlasId];
        if (!atlas) return;
        atlas.spriteIds = Array.from(new Set(spriteIds)).filter((sid) =>
          Boolean(draft.assets.sprites[sid])
        );
      });
    },

    deleteSpriteAtlas: (atlasId) => {
      const name = get().project.assets.spriteAtlases?.[atlasId]?.name;
      get().commitProject((draft) => {
        if (draft.assets.spriteAtlases) {
          delete draft.assets.spriteAtlases[atlasId];
        }
        if (draft.assets.favorites) {
          const key = makeAssetFavoriteKey('atlas', atlasId);
          draft.assets.favorites = draft.assets.favorites.filter((k) => k !== key);
        }
      });
      if (name) {
        get().showToast(t('toast.deletedAtlas', { name }));
      }
    },

    toggleFavoriteAsset: (kind, id) => {
      const key = makeAssetFavoriteKey(kind, id);
      get().commitProject(
        (draft) => {
          const list = draft.assets.favorites ?? [];
          const idx = list.indexOf(key);
          if (idx >= 0) {
            list.splice(idx, 1);
          } else {
            list.push(key);
          }
          draft.assets.favorites = list;
        },
        { skipHistory: true }
      );
    },

    mergeUnitySyncCatalog: (catalog) => {
      get().commitProject(
        (draft) => {
          draft.unityLink = {
            projectPath: catalog.projectPath,
            scanFolders: draft.unityLink?.scanFolders ?? ['Assets'],
            lastSyncedAt: catalog.syncedAt,
            unityEditorConnected:
              catalog.source === 'unity-editor' || catalog.source === 'hybrid',
          };
          for (const sp of catalog.sprites) {
            const prev = draft.assets.sprites[sp.id];
            draft.assets.sprites[sp.id] = {
              ...sp,
              spriteRect: sp.spriteRect ?? prev?.spriteRect,
            };
          }
          for (const fn of catalog.fonts) {
            draft.assets.fonts[fn.id] = fn;
          }
          if (catalog.tmpStyles && Object.keys(catalog.tmpStyles).length > 0) {
            draft.assets.tmpStyles = {
              ...(draft.assets.tmpStyles ?? {}),
              ...catalog.tmpStyles,
            };
          }
          if (catalog.spriteAtlases && catalog.spriteAtlases.length > 0) {
            if (!draft.assets.spriteAtlases) {
              draft.assets.spriteAtlases = {};
            }
            for (const atlas of catalog.spriteAtlases) {
              draft.assets.spriteAtlases[atlas.id] = atlas;
            }
          }
          for (const pf of catalog.prefabs) {
            draft.prefabs[pf.id] = pf;
          }
        },
        { skipHistory: true }
      );
      ensureAllFontsLoaded(get().project.assets.fonts);
    },

    mergeUnityCatalogSummary: (summary) => {
      cachedUnityCatalogSummary = summary;
      const prevHashes = get().unityPrefabContentHashes;
      const editingPrefabId = get().editingPrefabId;
      const nextHashes = applyUnityCatalogSummaryToDraft(
        null,
        summary,
        prevHashes,
        editingPrefabId
      );
      set({
        unityCatalogPrefabs: summary.prefabs,
        unityPrefabContentHashes: nextHashes,
      });
      get().commitProject(
        (draft) => {
          applyUnityCatalogSummaryToDraft(
            draft,
            summary,
            prevHashes,
            editingPrefabId
          );
        },
        { skipHistory: true }
      );
      ensureAllFontsLoaded(get().project.assets.fonts);
    },

    ensureUnityPrefabLoaded: async (prefabId) => {
      const existing = get().project.prefabs[prefabId];
      if (existing) return existing;
      const loaded = await bridgeApi.getUnityCatalogPrefab(prefabId, 'full');
      if (!loaded) {
        get().showToast(t('toast.couldNotLoadUnityTemplate'));
        return null;
      }
      get().commitProject(
        (draft) => {
          draft.prefabs[loaded.id] = loaded;
        },
        { skipHistory: true }
      );
      return loaded;
    },

    openImportUnityPrefabModal: (opts) =>
      set({
        importUnityPrefabModal: {
          open: true,
          preselectedPrefabId: opts?.prefabId ?? null,
          preselectedFeatureId: opts?.featureId ?? null,
        },
      }),

    closeImportUnityPrefabModal: () =>
      set({
        importUnityPrefabModal: {
          open: false,
          preselectedPrefabId: null,
          preselectedFeatureId: null,
        },
      }),

    setScreenUnityPrefabLinkMode: (screenId, mode) => {
      const existing = get().project.screens[screenId];
      if (!existing?.unityPrefabLink) return;
      get().commitProject((draft) => {
        const sc = draft.screens[screenId];
        if (sc?.unityPrefabLink) {
          sc.unityPrefabLink.mode = mode;
        }
      });
      get().showToast(
        mode === 'direct'
          ? t('toast.switchedToDirectMode', { name: existing.name })
          : t('toast.switchedToVariantMode', { name: existing.name })
      );
    },

    unlinkScreenFromUnityPrefab: (screenId) => {
      const existing = get().project.screens[screenId];
      if (!existing?.unityPrefabLink) return;
      get().commitProject((draft) => {
        const sc = draft.screens[screenId];
        if (sc) {
          delete sc.unityPrefabLink;
        }
      });
      get().showToast(
        t('toast.unlinkedFromUnityPrefab', {
          name: existing.name,
          kind:
            existing.kind === 'popup' ? t('common.popup') : t('common.screen'),
        })
      );
    },

    revertScreenFromUnityPrefab: async (screenId, alternativeId = null) => {
      const state = get();
      const existing = state.project.screens[screenId];
      const link = existing?.unityPrefabLink;
      if (!existing || !link) return false;

      // Resolve source prefab from project cache or Unity Sync catalog
      let sourcePrefab: PrefabAsset | null =
        (link.sourcePrefabId ? state.project.prefabs[link.sourcePrefabId] : undefined) ??
        Object.values(state.project.prefabs).find(
          (p) => p.unityPrefabGuid && p.unityPrefabGuid === link.unityPrefabGuid
        ) ??
        null;

      if (!sourcePrefab) {
        const catalogMatch = state.unityCatalogPrefabs.find(
          (c) =>
            (link.sourcePrefabId && c.id === link.sourcePrefabId) ||
            (c.unityPrefabGuid && c.unityPrefabGuid === link.unityPrefabGuid)
        );
        const lookupId = catalogMatch?.id ?? link.sourcePrefabId ?? null;
        if (lookupId) {
          try {
            sourcePrefab = await bridgeApi.getUnityCatalogPrefab(lookupId, 'full');
          } catch {
            sourcePrefab = null;
          }
        }
      }

      if (!sourcePrefab) {
        get().showToast(
          t('toast.revertUnityPrefabMissing', {
            source: link.unityAssetPath ?? link.sourcePrefabName,
          })
        );
        return false;
      }

      const clonedNodes = clone(sourcePrefab.nodes);
      const nextNodeMap = buildOriginalNodeMapFromPrefab(sourcePrefab);
      const targetAlt =
        alternativeId && existing.alternatives?.[alternativeId]
          ? existing.alternatives[alternativeId]
          : null;

      get().commitProject((draft) => {
        const sc = draft.screens[screenId];
        if (!sc) return;
        if (alternativeId && sc.alternatives?.[alternativeId]) {
          const alt = sc.alternatives[alternativeId];
          if (isLinkedAlternative(alt)) {
            revertAlternativeOverrides(alt);
          } else {
            alt.rootNodeId = sourcePrefab.rootNodeId;
            alt.nodes = clonedNodes;
          }
        } else {
          sc.rootNodeId = sourcePrefab.rootNodeId;
          sc.nodes = clonedNodes;
          pruneOrphanedAlternativeDeltas(sc);
          if (sc.unityPrefabLink) {
            sc.unityPrefabLink.sourcePrefabId = sourcePrefab.id;
            sc.unityPrefabLink.originalNodeMap = nextNodeMap;
            sc.unityPrefabLink.importedAt = new Date().toISOString();
          }
        }
      });

      const current = get();
      if (
        !current.editingPrefabId &&
        current.activeScreenId === screenId &&
        (current.activeAlternativeId ?? null) === (targetAlt ? alternativeId : null)
      ) {
        set({ selectedNodeIds: [sourcePrefab.rootNodeId] });
      }

      const targetLabel = targetAlt
        ? `${existing.name} (${targetAlt.name})`
        : existing.name;
      get().showToast(
        t('toast.revertedUnityPrefab', {
          name: targetLabel,
          source: sourcePrefab.name,
        })
      );
      return true;
    },

    importPrefabAsScreen: async (prefabId, options) => {
      const state = get();
      const targetFeatureId =
        options?.featureId ??
        state.activeFeatureId ??
        state.project.featureOrder[0] ??
        null;
      if (!targetFeatureId || !state.project.features[targetFeatureId]) {
        state.showToast(t('toast.createOrSelectFeatureFirst'));
        return null;
      }

      const prefab =
        state.project.prefabs[prefabId] ??
        (await bridgeApi.getUnityCatalogPrefab(prefabId, 'full'));
      if (!prefab) {
        state.showToast(t('toast.couldNotLoadUnityPrefab'));
        return null;
      }

      const kind: ScreenKind =
        options?.kind ??
        (/popup|modal|dialog/i.test(prefab.name) ? 'popup' : 'screen');
      const screenId = createId(kind === 'popup' ? 'pop' : 'scr');
      const clonedNodes = clone(prefab.nodes);

      const linkMode =
        prefab.unityPrefabGuid && options?.mode ? options.mode : undefined;
      const unityPrefabLink: ScreenUnityPrefabLink | undefined =
        linkMode && prefab.unityPrefabGuid
          ? {
              mode: linkMode,
              unityPrefabGuid: prefab.unityPrefabGuid,
              unityAssetPath: prefab.unityAssetPath,
              sourcePrefabName: prefab.name,
              sourcePrefabId: prefab.id,
              importedAt: new Date().toISOString(),
              originalNodeMap: buildOriginalNodeMapFromPrefab(prefab),
            }
          : undefined;

      // Preserve the real root RectTransform for Unity-linked prefabs;
      // only force 100% Canvas Stretch for standalone Studio screens.
      const rootNode = clonedNodes[prefab.rootNodeId];
      if (rootNode && kind === 'screen' && !unityPrefabLink) {
        rootNode.rectTransform = {
          ...rootNode.rectTransform,
          anchorMin: { x: 0, y: 0 },
          anchorMax: { x: 1, y: 1 },
          anchoredPosition: { x: 0, y: 0 },
          sizeDelta: { x: 0, y: 0 },
          pivot: { x: 0.5, y: 0.5 },
        };
      }

      const feat = state.project.features[targetFeatureId];
      const screenCount = feat.screenIds.length;
      const finalName = options?.name?.trim() || prefab.name;
      const newScreen: ScreenDocument = {
        id: screenId,
        featureId: targetFeatureId,
        name: finalName,
        kind,
        ...(kind === 'popup'
          ? {
              popupOptions: {
                backdropColor: { r: 0.03, g: 0.04, b: 0.08, a: 0.65 },
                closeOnBackdropClick: true,
                previewBackdropScreenId: feat.entryScreenId ?? null,
              },
            }
          : {}),
        ...(unityPrefabLink ? { unityPrefabLink } : {}),
        rootNodeId: prefab.rootNodeId,
        nodes: clonedNodes,
        flowPosition: {
          x: (screenCount % 4) * 340,
          y: Math.floor(screenCount / 4) * 280,
        },
      };

      get().commitProject((draft) => {
        draft.screens[screenId] = newScreen;
        draft.features[targetFeatureId].screenIds.push(screenId);
        if (!draft.features[targetFeatureId].entryScreenId && kind === 'screen') {
          draft.features[targetFeatureId].entryScreenId = screenId;
        }
      });

      set({
        activeFeatureId: targetFeatureId,
        activeScreenId: screenId,
        selectedScreenIds: [screenId],
        screenSelectionAnchorId: screenId,
        activeAlternativeId: null,
        editingPrefabId: null,
        selectedNodeIds: [prefab.rootNodeId],
        leftTab: 'features',
      });

      if (unityPrefabLink?.mode === 'direct') {
        get().showToast(
          t('toast.importedDirectPrefab', {
            name: finalName,
            guid: unityPrefabLink.unityPrefabGuid.slice(0, 8),
            feature: feat.name,
          })
        );
      } else if (unityPrefabLink?.mode === 'variant') {
        get().showToast(
          t('toast.importedVariantPrefab', {
            name: finalName,
            guid: unityPrefabLink.unityPrefabGuid.slice(0, 8),
            feature: feat.name,
          })
        );
      } else {
        get().showToast(
          t('toast.importedScreenIntoFeature', {
            name: finalName,
            kind: kind === 'popup' ? t('common.popup') : t('common.screen'),
            feature: feat.name,
          })
        );
      }
      return screenId;
    },

    // Transitions
    upsertButtonTransition: (
      sourceScreenId,
      sourceButtonNodeId,
      action,
      targetScreenId,
      label,
      options
    ) => {
      const screen = get().project.screens[sourceScreenId];
      if (!screen) return;

      const normSourceAlt =
        options?.sourceAlternativeId &&
        screen.alternatives?.[options.sourceAlternativeId]
          ? options.sourceAlternativeId
          : null;

      const resolvedTargetScreenId =
        action === 'closePopup' || action === 'goBack' ? null : targetScreenId;
      const targetScreen = resolvedTargetScreenId
        ? get().project.screens[resolvedTargetScreenId]
        : null;
      const normTargetAlt =
        targetScreen &&
        options?.targetAlternativeId &&
        targetScreen.alternatives?.[options.targetAlternativeId]
          ? options.targetAlternativeId
          : null;

      get().commitProject((draft) => {
        const existing = Object.values(draft.transitions).find(
          (t) =>
            t.sourceScreenId === sourceScreenId &&
            (t.sourceAlternativeId || null) === normSourceAlt &&
            t.sourceButtonNodeId === sourceButtonNodeId
        );
        if (existing) {
          existing.action = action;
          existing.targetScreenId = resolvedTargetScreenId;
          if (normSourceAlt) {
            existing.sourceAlternativeId = normSourceAlt;
          } else {
            delete existing.sourceAlternativeId;
          }
          if (normTargetAlt) {
            existing.targetAlternativeId = normTargetAlt;
          } else {
            delete existing.targetAlternativeId;
          }
          if (label !== undefined) existing.label = label;
        } else {
          const id = createId('tr');
          draft.transitions[id] = {
            id,
            featureId: screen.featureId,
            sourceScreenId,
            ...(normSourceAlt ? { sourceAlternativeId: normSourceAlt } : {}),
            sourceButtonNodeId,
            action,
            targetScreenId: resolvedTargetScreenId,
            ...(normTargetAlt ? { targetAlternativeId: normTargetAlt } : {}),
            ...(label !== undefined ? { label } : {}),
          };
        }
      });
    },

    deleteTransition: (transitionId) => {
      get().commitProject((draft) => {
        delete draft.transitions[transitionId];
      });
    },

    updateTransitionLabel: (transitionId, label) => {
      get().commitProject((draft) => {
        const tr = draft.transitions[transitionId];
        if (!tr) return;
        const trimmed = label.trim();
        if (trimmed) {
          tr.label = trimmed;
        } else {
          delete tr.label;
        }
      });
    },

    // Comments & Handoff Notes (Design mode, Studio-only)
    addScreenComment: (input) => {
      const trimmedBody = input.body.trim();
      if (!trimmedBody) return null;
      const screen = get().project.screens[input.screenId];
      if (!screen) return null;

      const id = createId('cmt');
      const now = new Date().toISOString();
      const authorClean = (
        input.author !== undefined ? input.author : get().commentAuthor
      ).trim();
      const normAlt =
        input.alternativeId && screen.alternatives?.[input.alternativeId]
          ? input.alternativeId
          : null;

      get().commitProject((draft) => {
        const s = draft.screens[input.screenId];
        if (!s) return;
        if (!s.comments) s.comments = [];
        const maxNum = s.comments.reduce(
          (max, c) => (c.number > max ? c.number : max),
          0
        );
        const comment: ScreenComment = {
          id,
          number: maxNum + 1,
          alternativeId: normAlt,
          nodeId: input.nodeId ?? null,
          ...(input.nodeNameSnapshot
            ? { nodeNameSnapshot: input.nodeNameSnapshot }
            : {}),
          position: { x: input.position.x, y: input.position.y },
          ...(input.fallbackCanvasPosition
            ? {
                fallbackCanvasPosition: {
                  x: input.fallbackCanvasPosition.x,
                  y: input.fallbackCanvasPosition.y,
                },
              }
            : {}),
          category: input.category,
          ...(authorClean ? { author: authorClean } : {}),
          body: trimmedBody,
          resolved: false,
          createdAt: now,
          replies: [],
        };
        s.comments.push(comment);
      });

      set({ showComments: true, activeCommentId: id });
      try {
        window.localStorage.setItem('uistudio_show_comments', 'true');
      } catch {}
      return id;
    },

    updateScreenComment: (screenId, commentId, patch, options) => {
      get().commitProject(
        (draft) => {
          const s = draft.screens[screenId];
          const target = s?.comments?.find((c) => c.id === commentId);
          if (!target) return;
          if (patch.body !== undefined) {
            const trimmed = patch.body.trim();
            if (trimmed) {
              target.body = trimmed;
              target.updatedAt = new Date().toISOString();
            }
          }
          if (patch.category !== undefined) {
            target.category = patch.category;
          }
          if (patch.nodeId !== undefined) {
            target.nodeId = patch.nodeId;
          }
          if (patch.nodeNameSnapshot !== undefined) {
            target.nodeNameSnapshot = patch.nodeNameSnapshot;
          }
          if (patch.position !== undefined) {
            target.position = { x: patch.position.x, y: patch.position.y };
          }
          if (patch.fallbackCanvasPosition !== undefined) {
            target.fallbackCanvasPosition = {
              x: patch.fallbackCanvasPosition.x,
              y: patch.fallbackCanvasPosition.y,
            };
          }
        },
        options
      );
    },

    toggleResolveScreenComment: (screenId, commentId) => {
      const authorClean = get().commentAuthor.trim();
      let nowResolved = false;
      get().commitProject((draft) => {
        const s = draft.screens[screenId];
        const target = s?.comments?.find((c) => c.id === commentId);
        if (!target) return;
        target.resolved = !target.resolved;
        nowResolved = target.resolved;
        if (target.resolved) {
          target.resolvedAt = new Date().toISOString();
          if (authorClean) target.resolvedBy = authorClean;
        } else {
          delete target.resolvedAt;
          delete target.resolvedBy;
        }
      });
      if (nowResolved && !get().showResolvedComments && get().activeCommentId === commentId) {
        set({ activeCommentId: null });
      }
    },

    deleteScreenComment: (screenId, commentId) => {
      get().commitProject((draft) => {
        const s = draft.screens[screenId];
        if (!s?.comments) return;
        s.comments = s.comments.filter((c) => c.id !== commentId);
      });
      if (get().activeCommentId === commentId) {
        set({ activeCommentId: null });
      }
      if (get().hoveredCommentId === commentId) {
        set({ hoveredCommentId: null });
      }
    },

    addCommentReply: (screenId, commentId, body, author) => {
      const trimmed = body.trim();
      if (!trimmed) return null;
      const screen = get().project.screens[screenId];
      if (!screen?.comments?.some((c) => c.id === commentId)) return null;

      const replyId = createId('rep');
      const now = new Date().toISOString();
      const authorClean = (
        author !== undefined ? author : get().commentAuthor
      ).trim();

      get().commitProject((draft) => {
        const target = draft.screens[screenId]?.comments?.find(
          (c) => c.id === commentId
        );
        if (!target) return;
        const reply: CommentReply = {
          id: replyId,
          ...(authorClean ? { author: authorClean } : {}),
          body: trimmed,
          createdAt: now,
        };
        target.replies.push(reply);
      });
      return replyId;
    },

    updateCommentReply: (screenId, commentId, replyId, body) => {
      const trimmed = body.trim();
      if (!trimmed) return;
      get().commitProject((draft) => {
        const target = draft.screens[screenId]?.comments?.find(
          (c) => c.id === commentId
        );
        const reply = target?.replies.find((r) => r.id === replyId);
        if (!reply) return;
        reply.body = trimmed;
        reply.updatedAt = new Date().toISOString();
      });
    },

    deleteCommentReply: (screenId, commentId, replyId) => {
      get().commitProject((draft) => {
        const target = draft.screens[screenId]?.comments?.find(
          (c) => c.id === commentId
        );
        if (!target) return;
        target.replies = target.replies.filter((r) => r.id !== replyId);
      });
    },

    focusComment: (screenId, commentId) => {
      const { project } = get();
      const screen = project.screens[screenId];
      if (!screen) return;
      const comment = screen.comments?.find((c) => c.id === commentId);
      if (!comment) return;

      const validAltId =
        comment.alternativeId && screen.alternatives?.[comment.alternativeId]
          ? comment.alternativeId
          : null;
      const view = getScreenVariantView(screen, validAltId);

      // Select anchored node if it exists in this view (including expanded prefab children)
      let nextSelected: string[] = view ? [view.rootNodeId] : [screen.rootNodeId];
      if (comment.nodeId && view) {
        const exp = expandNodeTreeWithPrefabs(
          view.rootNodeId,
          view.nodes,
          project.prefabs
        );
        if (exp.nodes[comment.nodeId]) {
          nextSelected = [comment.nodeId];
        }
      }

      try {
        window.localStorage.setItem('uistudio_show_comments', 'true');
      } catch {}

      set((s) => ({
        mode: 'design',
        activeFeatureId: screen.featureId,
        activeScreenId: screenId,
        selectedScreenIds: [screenId],
        screenSelectionAnchorId: screenId,
        screenSelectionFocused: false,
        activeAlternativeId: validAltId,
        editingPrefabId: null,
        selectedNodeIds: nextSelected,
        showComments: true,
        showResolvedComments: comment.resolved ? true : s.showResolvedComments,
        activeCommentId: commentId,
      }));
    },
  };
});
