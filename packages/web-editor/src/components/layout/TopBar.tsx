import React, { useEffect, useRef, useState } from 'react';
import {
  Anchor,
  Box,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronDownSquare,
  Clock,
  Columns3,
  Copy,
  Crop,
  Download,
  ExternalLink,
  FileJson,
  FolderOpen,
  FolderPlus,
  GitBranch,
  Grid,
  Hand,
  Image as ImageIcon,
  ImagePlus,
  Keyboard,
  Layers,
  LayoutGrid,
  LayoutPanelLeft,
  ListChecks,
  MessageSquare,
  MessageSquarePlus,
  Monitor,
  MousePointer2,
  PanelLeft,
  PanelRight,
  Pencil,
  Play,
  Plus,
  Redo2,
  RefreshCw,
  RotateCw,
  Rows3,
  Save,
  ScrollText,
  Settings,
  Sliders,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Square,
  SquareStack,
  Tablet,
  TextCursorInput,
  Trash2,
  Type,
  Undo2,
  Unlink,
  Wrench,
} from 'lucide-react';
import { DevicePreset, formatAspectRatio } from '@unity-ui-studio/schema';
import { CanvasTool, useStudioStore, WorkspaceMode } from '../../store/useStudioStore';
import { openConfirmDialog } from '../../store/useDialogStore';
import { CanvasSettingsFields } from '../inspector/CanvasSettingsFields';
import { UpdateStatusBadge } from './UpdateStatusBadge';
import { countOpenComments } from '../../utils/comments';
import {
  runNewProjectFlow,
  runOpenProjectFileFlow,
  runOpenProjectFolderFlow,
  runRenameProjectFlow,
} from '../../utils/projectOpenFlow';
import { type TranslationKey, useI18n } from '../../i18n';
import { copyTextToClipboard } from '../../utils/clipboard';
import {
  ContextMenuEntry,
  openContextMenuFromEvent,
} from '../../store/useContextMenuStore';

const CREATION_TOOLS: {
  id: CanvasTool;
  labelKey: TranslationKey;
  shortcut?: string;
  advancedOnly?: boolean;
  icon: React.FC<{ className?: string }>;
}[] = [
  { id: 'select', labelKey: 'topBar.tool.select', shortcut: 'V', icon: MousePointer2 },
  { id: 'hand', labelKey: 'topBar.tool.hand', shortcut: 'H', icon: Hand },
  { id: 'comment', labelKey: 'topBar.tool.comment', shortcut: 'C', icon: MessageSquarePlus },
  { id: 'Empty', labelKey: 'topBar.tool.Empty', shortcut: 'F', icon: Square },
  { id: 'Image', labelKey: 'topBar.tool.Image', shortcut: 'R', icon: ImageIcon },
  { id: 'RawImage', labelKey: 'topBar.tool.RawImage', icon: ImagePlus },
  { id: 'TMP_Text', labelKey: 'topBar.tool.TMP_Text', shortcut: 'T', icon: Type },
  { id: 'Button', labelKey: 'topBar.tool.Button', shortcut: 'B', icon: Box },
  { id: 'Toggle', labelKey: 'topBar.tool.Toggle', icon: CheckSquare },
  { id: 'ToggleGroup', labelKey: 'topBar.tool.ToggleGroup', icon: ListChecks },
  { id: 'Slider', labelKey: 'topBar.tool.Slider', icon: SlidersHorizontal },
  { id: 'TMP_InputField', labelKey: 'topBar.tool.TMP_InputField', icon: TextCursorInput },
  { id: 'TMP_Dropdown', labelKey: 'topBar.tool.TMP_Dropdown', icon: ChevronDownSquare },
  { id: 'ScrollRect', labelKey: 'topBar.tool.ScrollRect', icon: ScrollText },
  { id: 'Mask', labelKey: 'topBar.tool.Mask', icon: Crop },
  {
    id: 'Canvas',
    labelKey: 'topBar.tool.Canvas',
    advancedOnly: true,
    icon: SquareStack,
  },
  {
    id: 'HorizontalLayout',
    labelKey: 'topBar.tool.HorizontalLayout',
    advancedOnly: true,
    icon: Columns3,
  },
  {
    id: 'VerticalLayout',
    labelKey: 'topBar.tool.VerticalLayout',
    advancedOnly: true,
    icon: Rows3,
  },
  {
    id: 'GridLayout',
    labelKey: 'topBar.tool.GridLayout',
    advancedOnly: true,
    icon: LayoutGrid,
  },
];

const LOCALIZED_DEVICE_PRESET_KEYS: Record<string, TranslationKey> = {
  'mobile-tall': 'topBar.devicePreset.mobile-tall',
  'ipad-portrait': 'topBar.devicePreset.ipad-portrait',
  'hd-landscape': 'topBar.devicePreset.hd-landscape',
};

function DeviceCategoryIcon({
  category,
  className = 'w-3.5 h-3.5',
}: {
  category: DevicePreset['category'];
  className?: string;
}) {
  if (category === 'mobile') return <Smartphone className={className} />;
  if (category === 'tablet') return <Tablet className={className} />;
  if (category === 'desktop') return <Monitor className={className} />;
  return <Sliders className={className} />;
}

export const TopBar: React.FC = React.memo(() => {
  const { t } = useI18n();
  // Granular Zustand selectors so TopBar never re-renders during node drag/edits!
  const projectId = useStudioStore((s) => s.project.id);
  const projectName = useStudioStore((s) => s.project.name);
  const devicePresets = useStudioStore((s) => s.project.devicePresets);
  const activeDevicePresetId = useStudioStore(
    (s) => s.project.activeDevicePresetId
  );
  const canvasConfig = useStudioStore((s) => s.project.canvasConfig);
  const unityLinkPath = useStudioStore((s) => s.project.unityLink?.projectPath);
  const activeViewOpenComments = useStudioStore((s) => {
    if (s.editingPrefabId || !s.activeScreenId) return 0;
    const sc = s.project.screens[s.activeScreenId];
    return countOpenComments(sc, s.activeAlternativeId);
  });
  const mode = useStudioStore((s) => s.mode);
  const advancedMode = useStudioStore((s) => s.advancedMode);
  const activeTool = useStudioStore((s) => s.activeTool);
  const showAnchors = useStudioStore((s) => s.showAnchors);
  const showGrid = useStudioStore((s) => s.showGrid);
  const showComments = useStudioStore((s) => s.showComments);
  const editingPrefabId = useStudioStore((s) => s.editingPrefabId);
  const pastLen = useStudioStore((s) => s.past.length);
  const futureLen = useStudioStore((s) => s.future.length);
  const saveStatus = useStudioStore((s) => s.saveStatus);
  const bridgeOnline = useStudioStore((s) => s.bridgeOnline);
  const workspaceRootPath = useStudioStore((s) => s.workspaceRootPath);
  const activeProjectDir = useStudioStore((s) => s.activeProjectDir);
  const recentProjects = useStudioStore((s) => s.recentProjects);
  const unityEditorConnected = useStudioStore((s) => s.unityEditorConnected);
  const activeUnitySyncJob = useStudioStore((s) => s.activeUnitySyncJob);
  const projectList = useStudioStore((s) => s.projectList);

  const setMode = useStudioStore((s) => s.setMode);
  const setAdvancedMode = useStudioStore((s) => s.setAdvancedMode);
  const setActiveTool = useStudioStore((s) => s.setActiveTool);
  const setShowAnchors = useStudioStore((s) => s.setShowAnchors);
  const setShowGrid = useStudioStore((s) => s.setShowGrid);
  const setShowComments = useStudioStore((s) => s.setShowComments);
  const undo = useStudioStore((s) => s.undo);
  const redo = useStudioStore((s) => s.redo);
  const setActiveDevicePreset = useStudioStore((s) => s.setActiveDevicePreset);
  const flipActiveDeviceOrientation = useStudioStore(
    (s) => s.flipActiveDeviceOrientation
  );
  const updateCanvasConfig = useStudioStore((s) => s.updateCanvasConfig);
  const setUnitySyncModalOpen = useStudioStore((s) => s.setUnitySyncModalOpen);
  const setAgentPluginModalOpen = useStudioStore((s) => s.setAgentPluginModalOpen);
  const setExportModalOpen = useStudioStore((s) => s.setExportModalOpen);
  const openExportModalForFeatures = useStudioStore(
    (s) => s.openExportModalForFeatures
  );
  const openImportUnityPrefabModal = useStudioStore(
    (s) => s.openImportUnityPrefabModal
  );
  const setWorkspaceModalOpen = useStudioStore((s) => s.setWorkspaceModalOpen);
  const openSettingsModal = useStudioStore((s) => s.openSettingsModal);
  const setShortcutsModalOpen = useStudioStore((s) => s.setShortcutsModalOpen);
  const showLeftSidebar = useStudioStore((s) => s.showLeftSidebar);
  const showRightInspector = useStudioStore((s) => s.showRightInspector);
  const setShowLeftSidebar = useStudioStore((s) => s.setShowLeftSidebar);
  const setShowRightInspector = useStudioStore((s) => s.setShowRightInspector);
  const resetPanelLayout = useStudioStore((s) => s.resetPanelLayout);
  const activeFeatureId = useStudioStore((s) => s.activeFeatureId);
  const defaultUnityProjectPath = useStudioStore(
    (s) => s.defaultUnityProjectPath
  );
  const saveNow = useStudioStore((s) => s.saveNow);
  const showToast = useStudioStore((s) => s.showToast);
  const openProjectById = useStudioStore((s) => s.openProjectById);
  const openProjectFromPath = useStudioStore((s) => s.openProjectFromPath);
  const clearRecentProjects = useStudioStore((s) => s.clearRecentProjects);
  const deleteProjectById = useStudioStore((s) => s.deleteProjectById);

  const [projectsMenuOpen, setProjectsMenuOpen] = useState(false);
  const [deviceMenuOpen, setDeviceMenuOpen] = useState(false);
  const [scalerMenuOpen, setScalerMenuOpen] = useState(false);

  const projectsMenuRef = useRef<HTMLDivElement>(null);
  const deviceMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!projectsMenuOpen && !deviceMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        target instanceof Element &&
        target.closest('[data-studio-context-menu="true"]')
      ) {
        return;
      }
      if (
        projectsMenuOpen &&
        projectsMenuRef.current &&
        !projectsMenuRef.current.contains(target)
      ) {
        setProjectsMenuOpen(false);
      }
      if (
        deviceMenuOpen &&
        deviceMenuRef.current &&
        !deviceMenuRef.current.contains(target)
      ) {
        setDeviceMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [projectsMenuOpen, deviceMenuOpen]);

  const activePreset =
    devicePresets.find((d) => d.id === activeDevicePresetId) ??
    devicePresets[0];
  const activePresetLabel = activePreset
    ? LOCALIZED_DEVICE_PRESET_KEYS[activePreset.id]
      ? t(LOCALIZED_DEVICE_PRESET_KEYS[activePreset.id])
      : activePreset.name
    : '';
  const activeRatioLabel = activePreset
    ? formatAspectRatio(activePreset.width, activePreset.height)
    : '';

  const groupedPresets = React.useMemo<
    Array<{
      category: DevicePreset['category'];
      label: string;
      items: DevicePreset[];
    }>
  >(() => {
    if (!deviceMenuOpen) return [];
    return (['mobile', 'tablet', 'desktop', 'custom'] as const)
      .map((cat) => ({
        category: cat,
        label: t(`screens.category.${cat}` as TranslationKey),
        items: devicePresets.filter((p) => p.category === cat),
      }))
      .filter((g) => g.items.length > 0);
  }, [deviceMenuOpen, devicePresets, t]);

  const handleHeaderBackgroundContextMenu = (e: React.MouseEvent) => {
    openContextMenuFromEvent(e, [
      {
        type: 'item',
        id: 'toggle-left-sidebar',
        label: showLeftSidebar
          ? t('contextMenu.hideSidebar')
          : t('contextMenu.showLeftSidebar'),
        icon: <PanelLeft className="w-3.5 h-3.5" />,
        checked: showLeftSidebar,
        onSelect: () => setShowLeftSidebar(!showLeftSidebar),
      },
      {
        type: 'item',
        id: 'toggle-right-inspector',
        label: showRightInspector
          ? t('contextMenu.hideInspector')
          : t('contextMenu.showRightInspector'),
        icon: <PanelRight className="w-3.5 h-3.5" />,
        checked: showRightInspector,
        onSelect: () => setShowRightInspector(!showRightInspector),
      },
      {
        type: 'item',
        id: 'reset-panel-layout',
        label: t('contextMenu.resetAllPanels'),
        icon: <LayoutPanelLeft className="w-3.5 h-3.5" />,
        onSelect: resetPanelLayout,
      },
      { type: 'separator', id: 'sep-topbar-1' },
      {
        type: 'item',
        id: 'toggle-advanced',
        label: t('topBar.advanced'),
        icon: <Wrench className="w-3.5 h-3.5" />,
        checked: advancedMode,
        onSelect: () => {
          const next = !advancedMode;
          setAdvancedMode(next);
          if (!next) setScalerMenuOpen(false);
        },
      },
      { type: 'separator', id: 'sep-topbar-2' },
      {
        type: 'item',
        id: 'open-settings',
        label: t('settings.title'),
        icon: <Settings className="w-3.5 h-3.5" />,
        onSelect: () => openSettingsModal('general'),
      },
      {
        type: 'item',
        id: 'open-shortcuts',
        label: t('shortcuts.title'),
        icon: <Keyboard className="w-3.5 h-3.5" />,
        onSelect: () => setShortcutsModalOpen(true),
      },
    ]);
  };

  const handleCurrentProjectContextMenu = (e: React.MouseEvent) => {
    const canReveal = Boolean(
      activeProjectDir && window.uistudioDesktop?.revealPath
    );
    openContextMenuFromEvent(e, [
      {
        type: 'item',
        id: 'save-now',
        label: t('contextMenu.saveNow'),
        icon: <Save className="w-3.5 h-3.5" />,
        onSelect: () => {
          void saveNow().then(() => showToast(t('toast.projectSaved')));
        },
      },
      {
        type: 'item',
        id: 'rename-cur-project',
        label: t('topBar.renameProject'),
        icon: <Pencil className="w-3.5 h-3.5" />,
        onSelect: () => void runRenameProjectFlow(),
      },
      { type: 'separator', id: 'sep-proj-1' },
      {
        type: 'item',
        id: 'reveal-cur-project',
        label: t('topBar.revealProjectFolder'),
        icon: <ExternalLink className="w-3.5 h-3.5" />,
        hidden: !canReveal,
        onSelect: () => {
          if (activeProjectDir) {
            void window.uistudioDesktop?.revealPath?.(activeProjectDir);
          }
        },
      },
      {
        type: 'item',
        id: 'copy-cur-project-path',
        label: t('contextMenu.copyProjectPath'),
        icon: <Copy className="w-3.5 h-3.5" />,
        hidden: !activeProjectDir,
        onSelect: () => {
          if (!activeProjectDir) return;
          void copyTextToClipboard(activeProjectDir);
          showToast(t('contextMenu.toastCopied'));
        },
      },
      {
        type: 'item',
        id: 'change-workspace-root',
        label: t('topBar.changeRootFolder'),
        icon: <FolderOpen className="w-3.5 h-3.5" />,
        onSelect: () => setWorkspaceModalOpen(true),
      },
      { type: 'separator', id: 'sep-proj-2' },
      {
        type: 'item',
        id: 'export-project',
        label: t('topBar.export'),
        icon: <Download className="w-3.5 h-3.5" />,
        onSelect: () => setExportModalOpen(true),
      },
      {
        type: 'item',
        id: 'export-image',
        label: t('topBar.exportImage'),
        icon: <ImageIcon className="w-3.5 h-3.5" />,
        onSelect: () =>
          useStudioStore.getState().openExportImageForCurrentContext(),
      },
      {
        type: 'item',
        id: 'new-project',
        label: t('emptyWorkspace.createProject'),
        icon: <Plus className="w-3.5 h-3.5" />,
        onSelect: () => void runNewProjectFlow(),
      },
    ]);
  };

  const handleProjectRowContextMenu = (
    e: React.MouseEvent,
    p: (typeof projectList)[number]
  ) => {
    const canReveal = Boolean(p.projectDir && window.uistudioDesktop?.revealPath);
    openContextMenuFromEvent(e, [
      {
        type: 'item',
        id: 'open-proj',
        label: t('contextMenu.openProject'),
        icon: <FolderOpen className="w-3.5 h-3.5" />,
        onSelect: () => {
          setProjectsMenuOpen(false);
          void openProjectById(p.id);
        },
      },
      {
        type: 'item',
        id: 'rename-proj',
        label: t('contextMenu.rename'),
        icon: <Pencil className="w-3.5 h-3.5" />,
        onSelect: () => {
          setProjectsMenuOpen(false);
          void runRenameProjectFlow(p.id);
        },
      },
      { type: 'separator', id: 'sep-prow-1' },
      {
        type: 'item',
        id: 'reveal-proj',
        label: t('contextMenu.revealInOs'),
        icon: <ExternalLink className="w-3.5 h-3.5" />,
        hidden: !canReveal,
        onSelect: () => {
          if (p.projectDir) {
            void window.uistudioDesktop?.revealPath?.(p.projectDir);
          }
        },
      },
      {
        type: 'item',
        id: 'copy-proj-path',
        label: t('contextMenu.copyPath'),
        icon: <Copy className="w-3.5 h-3.5" />,
        hidden: !p.projectDir,
        onSelect: () => {
          if (!p.projectDir) return;
          void copyTextToClipboard(p.projectDir);
          showToast(t('contextMenu.toastCopied'));
        },
      },
      { type: 'separator', id: 'sep-prow-2' },
      {
        type: 'item',
        id: 'delete-proj',
        label: p.isExternal ? t('common.remove') : t('common.delete'),
        icon: p.isExternal ? (
          <Unlink className="w-3.5 h-3.5" />
        ) : (
          <Trash2 className="w-3.5 h-3.5" />
        ),
        danger: !p.isExternal,
        onSelect: () => {
          void (async () => {
            const ok = await openConfirmDialog({
              title: t('dialog.deleteProjectTitle'),
              message: p.isExternal
                ? t('topBar.unlinkProjectConfirm', { name: p.name })
                : t('topBar.deleteProjectConfirm', {
                    name: p.name,
                    count: p.screenCount,
                  }),
              confirmLabel: p.isExternal
                ? t('common.remove')
                : t('common.delete'),
              tone: p.isExternal ? 'default' : 'danger',
            });
            if (ok) {
              await deleteProjectById(p.id, Boolean(p.isExternal));
            }
          })();
        },
      },
    ]);
  };

  const handleRecentProjectContextMenu = (
    e: React.MouseEvent,
    entry: (typeof recentProjects)[number]
  ) => {
    const canReveal = Boolean(
      entry.dirPath && window.uistudioDesktop?.revealPath
    );
    openContextMenuFromEvent(e, [
      {
        type: 'item',
        id: 'open-recent',
        label: t('contextMenu.openProject'),
        icon: <FolderOpen className="w-3.5 h-3.5" />,
        onSelect: () => {
          setProjectsMenuOpen(false);
          void openProjectFromPath(entry.dirPath);
        },
      },
      {
        type: 'item',
        id: 'reveal-recent',
        label: t('contextMenu.revealInOs'),
        icon: <ExternalLink className="w-3.5 h-3.5" />,
        hidden: !canReveal,
        onSelect: () => {
          void window.uistudioDesktop?.revealPath?.(entry.dirPath);
        },
      },
      {
        type: 'item',
        id: 'copy-recent-path',
        label: t('contextMenu.copyPath'),
        icon: <Copy className="w-3.5 h-3.5" />,
        onSelect: () => {
          void copyTextToClipboard(entry.dirPath);
          showToast(t('contextMenu.toastCopied'));
        },
      },
      { type: 'separator', id: 'sep-recent' },
      {
        type: 'item',
        id: 'clear-recent',
        label: t('topBar.clearRecent'),
        icon: <Trash2 className="w-3.5 h-3.5" />,
        danger: true,
        onSelect: () => void clearRecentProjects(),
      },
    ]);
  };

  const handleDevicePillContextMenu = (e: React.MouseEvent) => {
    const presetItems: ContextMenuEntry[] = devicePresets.map((d) => {
      const presetKey = LOCALIZED_DEVICE_PRESET_KEYS[d.id];
      const label = presetKey ? t(presetKey) : d.name;
      return {
        type: 'item',
        id: `preset-${d.id}`,
        label: `${label} (${d.width}×${d.height})`,
        checked: d.id === activeDevicePresetId,
        onSelect: () => setActiveDevicePreset(d.id),
      };
    });
    openContextMenuFromEvent(e, [
      {
        type: 'item',
        id: 'rotate-orientation',
        label: t('topBar.rotateOrientationTooltip'),
        icon: <RotateCw className="w-3.5 h-3.5" />,
        onSelect: flipActiveDeviceOrientation,
      },
      {
        type: 'submenu',
        id: 'switch-preset',
        label: t('contextMenu.switchDevicePreset'),
        icon: <Smartphone className="w-3.5 h-3.5" />,
        items: presetItems,
      },
      { type: 'separator', id: 'sep-dev' },
      {
        type: 'item',
        id: 'config-screens',
        label: t('topBar.configureScreenSizes'),
        icon: <Sliders className="w-3.5 h-3.5" />,
        onSelect: () => openSettingsModal('screens'),
      },
    ]);
  };

  const handleSyncButtonContextMenu = (e: React.MouseEvent) => {
    const unityPath = (
      unityLinkPath ??
      defaultUnityProjectPath ??
      ''
    ).trim();
    openContextMenuFromEvent(e, [
      {
        type: 'item',
        id: 'open-sync',
        label: t('contextMenu.openUnitySync'),
        icon: <RefreshCw className="w-3.5 h-3.5" />,
        onSelect: () => setUnitySyncModalOpen(true),
      },
      {
        type: 'item',
        id: 'import-prefab',
        label: t('contextMenu.importAsScreen'),
        icon: <FolderPlus className="w-3.5 h-3.5" />,
        onSelect: () => openImportUnityPrefabModal(),
      },
      ...(unityPath
        ? [
            { type: 'separator' as const, id: 'sep-sync' },
            {
              type: 'item' as const,
              id: 'copy-unity-path',
              label: t('contextMenu.copyUnityPath'),
              icon: <Copy className="w-3.5 h-3.5" />,
              onSelect: () => {
                void copyTextToClipboard(unityPath);
                showToast(t('contextMenu.toastCopied'));
              },
            },
          ]
        : []),
    ]);
  };

  const handleExportButtonContextMenu = (e: React.MouseEvent) => {
    openContextMenuFromEvent(e, [
      {
        type: 'item',
        id: 'open-export-modal',
        label: t('topBar.export'),
        icon: <Download className="w-3.5 h-3.5" />,
        onSelect: () => setExportModalOpen(true),
      },
      {
        type: 'item',
        id: 'open-export-image-modal',
        label: t('topBar.exportImage'),
        icon: <ImageIcon className="w-3.5 h-3.5" />,
        onSelect: () =>
          useStudioStore.getState().openExportImageForCurrentContext(),
      },
      {
        type: 'item',
        id: 'export-active-feature',
        label: t('contextMenu.exportActiveFeature'),
        icon: <FolderOpen className="w-3.5 h-3.5" />,
        disabled: !activeFeatureId,
        onSelect: () => {
          if (activeFeatureId) {
            openExportModalForFeatures([activeFeatureId]);
          }
        },
      },
    ]);
  };

  return (
    <header
      onContextMenu={handleHeaderBackgroundContextMenu}
      className="h-12 bg-[#1c1d23] border-b border-zinc-800 px-2 flex items-center justify-between gap-1.5 shrink-0 z-30"
    >
      {/* Left: Brand & Project Picker */}
      <div ref={projectsMenuRef} className="flex items-center gap-1.5 relative shrink-0">
        <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-blue-500 to-purple-600 flex items-center justify-center font-bold text-xs text-white shadow shrink-0">
          UI
        </div>
        <button
          data-testid="projects-menu-btn"
          onClick={() => {
            setProjectsMenuOpen((v) => !v);
            setDeviceMenuOpen(false);
          }}
          onContextMenu={handleCurrentProjectContextMenu}
          className="flex items-center gap-1 px-1.5 py-1 rounded hover:bg-zinc-800 text-xs font-medium text-zinc-100 cursor-pointer"
        >
          <span className="max-w-[130px] truncate">{projectName}</span>
          <FolderOpen className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
        </button>

        <span
          onContextMenu={handleCurrentProjectContextMenu}
          className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
            saveStatus === 'saved'
              ? 'bg-emerald-500/15 text-emerald-400'
              : saveStatus === 'saving'
                ? 'bg-blue-500/15 text-blue-300'
                : 'bg-amber-500/15 text-amber-300'
          }`}
        >
          {saveStatus === 'saved'
            ? t('topBar.saveStatus.saved')
            : saveStatus === 'saving'
              ? t('topBar.saveStatus.saving')
              : t('topBar.saveStatus.localIdb')}
        </span>

        {projectsMenuOpen && (
          <div className="absolute left-0 top-10 w-80 bg-[#22242c] border border-zinc-700 rounded-lg shadow-2xl p-2 z-50 space-y-1.5 max-h-[82vh] overflow-y-auto">
            {/* Quick File Actions */}
            <div className="space-y-1 pb-2 border-b border-zinc-700/80">
              <button
                type="button"
                data-testid="open-project-folder-btn"
                onClick={() => {
                  setProjectsMenuOpen(false);
                  void runOpenProjectFolderFlow();
                }}
                className="w-full text-left px-2 py-1.5 rounded text-xs font-medium text-blue-300 hover:bg-blue-600/20 flex items-center gap-2 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                <span>{t('topBar.openProjectFolder')}</span>
              </button>
              <button
                type="button"
                data-testid="open-project-file-btn"
                onClick={() => {
                  setProjectsMenuOpen(false);
                  void runOpenProjectFileFlow();
                }}
                className="w-full text-left px-2 py-1.5 rounded text-xs text-zinc-200 hover:bg-zinc-700/70 flex items-center gap-2 cursor-pointer"
              >
                <FileJson className="w-3.5 h-3.5 shrink-0 text-zinc-400" />
                <span>{t('topBar.openProjectFile')}</span>
              </button>
              <button
                type="button"
                data-testid="new-project-in-folder-btn"
                onClick={() => {
                  setProjectsMenuOpen(false);
                  void runNewProjectFlow({ chooseFolder: true });
                }}
                className="w-full text-left px-2 py-1.5 rounded text-xs text-zinc-200 hover:bg-zinc-700/70 flex items-center gap-2 cursor-pointer"
              >
                <FolderPlus className="w-3.5 h-3.5 shrink-0 text-zinc-400" />
                <span>{t('topBar.newProjectInFolder')}</span>
              </button>
              <button
                type="button"
                data-testid="rename-current-project-btn"
                onClick={() => {
                  setProjectsMenuOpen(false);
                  void runRenameProjectFlow();
                }}
                className="w-full text-left px-2 py-1.5 rounded text-xs text-zinc-200 hover:bg-zinc-700/70 flex items-center gap-2 cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5 shrink-0 text-zinc-400" />
                <span>{t('topBar.renameProject')}</span>
              </button>
            </div>

            {/* Workspace & External Projects */}
            <div>
              <div className="flex items-center justify-between px-2 py-1">
                <span className="text-[10px] font-semibold text-zinc-400 uppercase tracking-wider">
                  {t('topBar.projects')}
                </span>
                <button
                  type="button"
                  data-testid="new-project-btn"
                  onClick={() => {
                    setProjectsMenuOpen(false);
                    void runNewProjectFlow();
                  }}
                  className="flex items-center gap-1 text-[11px] text-blue-400 hover:text-blue-300 cursor-pointer"
                >
                  <Plus className="w-3 h-3" /> {t('topBar.new')}
                </button>
              </div>
              {projectList.length === 0 ? (
                <div className="px-2 py-1.5 text-xs text-zinc-400">
                  {t('topBar.currentProject', { name: projectName })}
                </div>
              ) : (
                <div className="space-y-0.5 max-h-48 overflow-y-auto">
                  {projectList.map((p) => (
                    <div
                      key={p.id}
                      onContextMenu={(e) => handleProjectRowContextMenu(e, p)}
                      className={`group flex items-center gap-1 rounded hover:bg-zinc-700/70 ${
                        p.id === projectId ? 'bg-blue-600/20 text-blue-300' : 'text-zinc-200'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          void openProjectById(p.id);
                          setProjectsMenuOpen(false);
                        }}
                        className="flex-1 min-w-0 text-left px-2 py-1.5 text-xs cursor-pointer"
                        title={p.projectDir ?? p.name}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="truncate font-medium">{p.name}</span>
                          <div className="flex items-center gap-1 shrink-0">
                            {p.isExternal && (
                              <span className="text-[9px] px-1 py-0.5 rounded bg-zinc-800 text-zinc-400 border border-zinc-700">
                                {t('topBar.externalBadge')}
                              </span>
                            )}
                            <span className="text-[10px] text-zinc-400">
                              {t('topBar.screenCountShort', { count: p.screenCount })}
                            </span>
                          </div>
                        </div>
                        {p.isExternal && p.projectDir && (
                          <div className="text-[9px] text-zinc-500 font-mono truncate mt-0.5">
                            {p.projectDir}
                          </div>
                        )}
                      </button>
                      <button
                        type="button"
                        data-testid={`rename-project-${p.id}`}
                        title={t('topBar.renameProjectTitle', { name: p.name })}
                        onClick={(e) => {
                          e.stopPropagation();
                          setProjectsMenuOpen(false);
                          void runRenameProjectFlow(p.id);
                        }}
                        className="p-1.5 rounded text-zinc-500 hover:text-blue-300 hover:bg-blue-500/15 transition cursor-pointer shrink-0"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        data-testid={`delete-project-${p.id}`}
                        title={
                          p.isExternal
                            ? t('topBar.unlinkProjectTitle', { name: p.name })
                            : t('topBar.deleteProjectTitle', { name: p.name })
                        }
                        onClick={(e) => {
                          e.stopPropagation();
                          void (async () => {
                            const ok = await openConfirmDialog({
                              title: t('dialog.deleteProjectTitle'),
                              message: p.isExternal
                                ? t('topBar.unlinkProjectConfirm', { name: p.name })
                                : t('topBar.deleteProjectConfirm', {
                                    name: p.name,
                                    count: p.screenCount,
                                  }),
                              confirmLabel: p.isExternal
                                ? t('common.remove')
                                : t('common.delete'),
                              tone: p.isExternal ? 'default' : 'danger',
                            });
                            if (ok) {
                              await deleteProjectById(p.id, Boolean(p.isExternal));
                            }
                          })();
                        }}
                        className="p-1.5 mr-1 rounded text-zinc-500 hover:text-red-400 hover:bg-red-500/15 transition cursor-pointer shrink-0"
                      >
                        {p.isExternal ? (
                          <Unlink className="w-3.5 h-3.5" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Recent Projects */}
            {recentProjects.length > 0 && (
              <div className="pt-2 border-t border-zinc-700/80 space-y-1">
                <div className="flex items-center justify-between px-2">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400 flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    {t('topBar.recentProjects')}
                  </span>
                  <button
                    type="button"
                    onClick={() => void clearRecentProjects()}
                    className="text-[10px] text-zinc-500 hover:text-zinc-300 cursor-pointer"
                  >
                    {t('topBar.clearRecent')}
                  </button>
                </div>
                <div className="space-y-0.5 max-h-36 overflow-y-auto">
                  {recentProjects.slice(0, 6).map((entry) => (
                    <button
                      key={`${entry.id}-${entry.dirPath}`}
                      type="button"
                      onContextMenu={(e) =>
                        handleRecentProjectContextMenu(e, entry)
                      }
                      onClick={() => {
                        setProjectsMenuOpen(false);
                        void openProjectFromPath(entry.dirPath);
                      }}
                      title={entry.dirPath}
                      className="w-full text-left px-2 py-1.5 rounded hover:bg-zinc-700/70 text-xs cursor-pointer"
                    >
                      <div className="text-zinc-200 truncate">{entry.name}</div>
                      <div className="text-[9.5px] text-zinc-500 font-mono truncate">
                        {entry.dirPath}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Active Project Folder + Default Workspace Root */}
            <div className="pt-2 border-t border-zinc-700/80 space-y-1.5">
              {activeProjectDir && window.uistudioDesktop?.revealPath && (
                <button
                  type="button"
                  onClick={() => {
                    setProjectsMenuOpen(false);
                    void window.uistudioDesktop?.revealPath?.(activeProjectDir);
                  }}
                  className="w-full text-left px-2 py-1.5 rounded text-xs text-zinc-300 hover:bg-zinc-700/70 flex items-center gap-1.5 cursor-pointer"
                  title={activeProjectDir}
                >
                  <ExternalLink className="w-3.5 h-3.5 shrink-0 text-zinc-400" />
                  <span className="truncate">{t('topBar.revealProjectFolder')}</span>
                </button>
              )}
              <div className="px-2">
                <div className="text-[10px] font-semibold uppercase text-zinc-400">
                  {t('topBar.featuresRootFolder')}
                </div>
                <div
                  className="text-[10px] text-zinc-300 font-mono truncate mt-0.5"
                  title={workspaceRootPath ?? t('topBar.notConfigured')}
                >
                  {workspaceRootPath ?? t('topBar.notConfigured')}
                </div>
              </div>
              <button
                type="button"
                data-testid="change-workspace-root-btn"
                onClick={() => {
                  setProjectsMenuOpen(false);
                  setWorkspaceModalOpen(true);
                }}
                className="w-full text-left px-2 py-1.5 rounded text-xs text-blue-300 hover:bg-zinc-700/70 flex items-center gap-1.5 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                {t('topBar.changeRootFolder')}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Center: Mode Switcher & Creation Tools */}
      <div className="flex items-center gap-1.5 min-w-0 flex-1 justify-center overflow-hidden">
        {/* Mode Switcher */}
        <div className="flex items-center bg-zinc-900/90 border border-zinc-800 rounded-lg p-0.5 shrink-0">
          {(
            [
              { id: 'design', label: t('topBar.mode.design'), icon: Layers },
              { id: 'flow', label: t('topBar.mode.flow'), icon: GitBranch },
              { id: 'play', label: t('topBar.mode.play'), icon: Play },
            ] as { id: WorkspaceMode; label: string; icon: React.FC<{ className?: string }> }[]
          ).map((m) => {
            const Icon = m.icon;
            const active = mode === m.id;
            return (
              <button
                key={m.id}
                onClick={() => setMode(m.id)}
                className={`flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium transition cursor-pointer ${
                  active
                    ? m.id === 'play'
                      ? 'bg-emerald-600 text-white shadow'
                      : 'bg-blue-600 text-white shadow'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {m.label}
              </button>
            );
          })}
        </div>

        {/* Creation Toolbar (Design Mode) */}
        {mode === 'design' && (
          <div className="flex items-center gap-0.5 bg-zinc-900/70 border border-zinc-800 rounded-lg px-1 py-0.5 min-w-0 overflow-x-auto">
            {CREATION_TOOLS.filter((tool) => !tool.advancedOnly || advancedMode).map((tool) => {
              const Icon = tool.icon;
              const isSelected = activeTool === tool.id;
              const toolLabel = t(tool.labelKey);
              const isNonWidgetTool =
                tool.id === 'select' || tool.id === 'hand' || tool.id === 'comment';
              const isCommentDisabled =
                tool.id === 'comment' && Boolean(editingPrefabId);
              return (
                <button
                  key={tool.id}
                  disabled={isCommentDisabled}
                  draggable={!isNonWidgetTool}
                  onDragStart={(e) => {
                    if (!isNonWidgetTool) {
                      e.dataTransfer.setData(
                        'application/x-uistudio-asset',
                        JSON.stringify({ kind: 'widget', id: tool.id })
                      );
                    }
                  }}
                  onClick={() => setActiveTool(tool.id)}
                  title={
                    isCommentDisabled
                      ? t('comments.unavailableInTemplateTooltip')
                      : t('topBar.toolTooltip', {
                          label: toolLabel,
                          shortcut: tool.shortcut ? ` (${tool.shortcut})` : '',
                        })
                  }
                  className={`p-1.5 rounded transition cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed ${
                    isSelected
                      ? tool.id === 'comment'
                        ? 'bg-sky-500 text-zinc-950'
                        : 'bg-blue-600 text-white'
                      : tool.advancedOnly
                        ? 'text-indigo-300 hover:text-white hover:bg-indigo-600/30'
                        : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                </button>
              );
            })}
            <div className="w-px h-4 bg-zinc-700 mx-1" />
            <button
              onClick={undo}
              disabled={pastLen === 0}
              title={t('topBar.undoTooltip')}
              className="p-1.5 rounded text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={redo}
              disabled={futureLen === 0}
              title={t('topBar.redoTooltip')}
              className="p-1.5 rounded text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
            <div className="w-px h-4 bg-zinc-700 mx-1" />
            <button
              onClick={() => setShowAnchors(!showAnchors)}
              title={t('topBar.toggleAnchorsTooltip')}
              className={`p-1.5 rounded cursor-pointer ${
                showAnchors
                  ? 'bg-amber-500/20 text-amber-300'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              <Anchor className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setShowGrid(!showGrid)}
              title={t('topBar.toggleGridTooltip')}
              className={`p-1.5 rounded cursor-pointer ${
                showGrid
                  ? 'bg-zinc-700/70 text-zinc-200'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              <Grid className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              data-testid="toggle-comments-visibility-btn"
              onClick={() => setShowComments(!showComments)}
              title={t('topBar.toggleCommentsTooltip')}
              className={`relative p-1.5 rounded cursor-pointer ${
                showComments
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              {activeViewOpenComments > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[14px] h-[14px] px-0.5 rounded-full bg-sky-500 text-zinc-950 text-[8.5px] font-bold flex items-center justify-center">
                  {activeViewOpenComments > 99 ? '99+' : activeViewOpenComments}
                </span>
              )}
            </button>
          </div>
        )}
      </div>

      {/* Right: Device & Aspect Ratio + Advanced + AI Agents + Sync + Export + Settings */}
      <div className="flex items-center gap-1.5 relative shrink-0">
        {/* Device & Aspect Ratio Popover Selector + Quick Rotate */}
        <div ref={deviceMenuRef} className="relative flex items-center">
          <div
            onContextMenu={handleDevicePillContextMenu}
            className="flex items-center bg-zinc-900 border border-zinc-700/80 rounded-lg px-1.5 py-1 gap-1"
          >
            <button
              type="button"
              data-testid="device-preset-trigger"
              onClick={() => {
                setDeviceMenuOpen((v) => !v);
                setProjectsMenuOpen(false);
              }}
              className="flex items-center gap-1.5 text-xs text-zinc-200 hover:text-white cursor-pointer"
              title={
                activePreset
                  ? `${activePresetLabel} • ${activePreset.width}×${activePreset.height} (${activeRatioLabel})`
                  : undefined
              }
            >
              {activePreset && (
                <DeviceCategoryIcon
                  category={activePreset.category}
                  className="w-3.5 h-3.5 text-zinc-400 shrink-0"
                />
              )}
              <span className="max-w-[132px] truncate">{activePresetLabel}</span>
              {activeRatioLabel && (
                <span className="text-[10px] font-mono px-1 py-0.2 rounded bg-zinc-800 text-indigo-300 shrink-0">
                  {activeRatioLabel}
                </span>
              )}
              <ChevronDown className="w-3 h-3 text-zinc-500 shrink-0" />
            </button>

            <button
              type="button"
              data-testid="rotate-orientation-btn"
              onClick={flipActiveDeviceOrientation}
              title={t('topBar.rotateOrientationTooltip')}
              className="p-0.5 rounded text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer shrink-0"
            >
              <RotateCw className="w-3.5 h-3.5" />
            </button>

            {advancedMode && (
              <button
                onClick={() => setScalerMenuOpen((v) => !v)}
                title={t('topBar.configureCanvasTooltip')}
                className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-600/25 hover:bg-indigo-600/40 border border-indigo-400/40 text-indigo-200 font-medium cursor-pointer whitespace-nowrap"
              >
                {canvasConfig.referenceResolution.x}×
                {canvasConfig.referenceResolution.y}
              </button>
            )}
          </div>

          {deviceMenuOpen && (
            <div className="absolute right-0 top-10 w-80 bg-[#22242c] border border-zinc-700 rounded-lg shadow-2xl p-2 z-50 space-y-2 max-h-[75vh] overflow-y-auto">
              {groupedPresets.map((group) => (
                <div key={group.category} className="space-y-0.5">
                  <div className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                    {group.label}
                  </div>
                  {group.items.map((d) => {
                    const presetKey = LOCALIZED_DEVICE_PRESET_KEYS[d.id];
                    const label = presetKey ? t(presetKey) : d.name;
                    const ratio = formatAspectRatio(d.width, d.height);
                    const isActive = d.id === activeDevicePresetId;
                    return (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => {
                          setActiveDevicePreset(d.id);
                          setDeviceMenuOpen(false);
                        }}
                        className={`w-full text-left px-2 py-1.5 rounded text-xs flex items-center justify-between gap-2 cursor-pointer ${
                          isActive
                            ? 'bg-blue-600/20 text-blue-200'
                            : 'text-zinc-200 hover:bg-zinc-700/70'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          {isActive ? (
                            <Check className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                          ) : (
                            <DeviceCategoryIcon
                              category={d.category}
                              className="w-3.5 h-3.5 text-zinc-500 shrink-0"
                            />
                          )}
                          <span className="truncate">{label}</span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0 font-mono text-[10px]">
                          <span className="text-zinc-400">
                            {d.width}×{d.height}
                          </span>
                          <span className="px-1 rounded bg-zinc-800 text-indigo-300">
                            {ratio}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              ))}

              <div className="pt-2 border-t border-zinc-700/80">
                <button
                  type="button"
                  data-testid="configure-screen-sizes-btn"
                  onClick={() => {
                    setDeviceMenuOpen(false);
                    openSettingsModal('screens');
                  }}
                  className="w-full text-left px-2 py-1.5 rounded text-xs font-medium text-blue-300 hover:bg-blue-600/20 flex items-center gap-1.5 cursor-pointer"
                >
                  <Sliders className="w-3.5 h-3.5 shrink-0" />
                  <span>{t('topBar.configureScreenSizes')}</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Advanced Mode: Full Canvas & CanvasScaler Popover */}
        {advancedMode && scalerMenuOpen && (
          <div className="absolute right-28 top-10 w-76 bg-[#22242c] border border-zinc-700 rounded-lg shadow-2xl p-3 z-50 space-y-2.5 text-xs max-h-[80vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-1 border-b border-zinc-800">
              <span className="font-semibold text-zinc-100">
                {t('topBar.canvasAndScaler')}
              </span>
              <button
                onClick={() => setScalerMenuOpen(false)}
                className="text-zinc-400 hover:text-zinc-200 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <CanvasSettingsFields
              config={canvasConfig}
              onChange={updateCanvasConfig}
            />
          </div>
        )}

        {/* Desktop Auto-Update Status Badge */}
        <UpdateStatusBadge />

        {/* Advanced Mode Toggle */}
        <button
          onClick={() => {
            const next = !advancedMode;
            setAdvancedMode(next);
            if (!next) setScalerMenuOpen(false);
          }}
          title={t('topBar.advancedTooltip')}
          className={`flex items-center gap-1 px-2 py-1.5 rounded-lg border text-xs font-medium transition cursor-pointer whitespace-nowrap ${
            advancedMode
              ? 'bg-indigo-600/25 border-indigo-400/60 text-indigo-200 shadow-sm'
              : 'bg-zinc-800/80 hover:bg-zinc-700 border-zinc-700 text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Wrench
            className={`w-3.5 h-3.5 ${
              advancedMode ? 'text-indigo-300' : 'text-zinc-400'
            }`}
          />
          <span>{t('topBar.advanced')}</span>
        </button>

        {/* AI Agents Plugin Installer Button */}
        <button
          data-testid="ai-agents-btn"
          onClick={() => setAgentPluginModalOpen(true)}
          title={t('topBar.aiAgentsTooltip')}
          className="flex items-center gap-1 px-2 py-1.5 rounded-lg border bg-zinc-800/80 hover:bg-zinc-700 border-zinc-700 text-xs font-medium text-zinc-200 hover:text-white transition cursor-pointer whitespace-nowrap"
        >
          <Sparkles className="w-3.5 h-3.5 text-purple-300" />
          <span>{t('topBar.aiAgents')}</span>
        </button>

        {/* Unified Sync Unity Button */}
        <button
          onClick={() => setUnitySyncModalOpen(true)}
          onContextMenu={handleSyncButtonContextMenu}
          title={
            activeUnitySyncJob?.status === 'running'
              ? t('topBar.syncTooltipRunning', {
                  progress: activeUnitySyncJob.progress,
                  stage: activeUnitySyncJob.stageLabel,
                })
              : activeUnitySyncJob?.status === 'awaiting-action'
                ? t('topBar.syncTooltipAction')
                : t('topBar.syncTooltipIdle')
          }
          className={`flex items-center gap-1 px-2 py-1.5 rounded-lg border text-xs font-medium cursor-pointer whitespace-nowrap transition ${
            activeUnitySyncJob?.status === 'awaiting-action'
              ? 'bg-amber-600/25 hover:bg-amber-600/35 border-amber-400/60 text-amber-200'
              : activeUnitySyncJob?.status === 'running'
                ? 'bg-blue-600/25 hover:bg-blue-600/35 border-blue-400/60 text-blue-200'
                : 'bg-zinc-800 hover:bg-zinc-700 border-zinc-700 text-zinc-100'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full ${
              activeUnitySyncJob?.status === 'awaiting-action'
                ? 'bg-amber-400 animate-pulse'
                : activeUnitySyncJob?.status === 'running'
                  ? 'bg-blue-400 animate-pulse'
                  : unityEditorConnected
                    ? 'bg-emerald-400'
                    : bridgeOnline
                      ? 'bg-blue-400'
                      : 'bg-zinc-500'
            }`}
          />
          <RefreshCw
            className={`w-3.5 h-3.5 ${
              activeUnitySyncJob?.status === 'running'
                ? 'text-blue-300 animate-spin'
                : 'text-zinc-300'
            }`}
          />
          <span>
            {activeUnitySyncJob?.status === 'running'
              ? t('topBar.syncingPct', { progress: activeUnitySyncJob.progress })
              : activeUnitySyncJob?.status === 'awaiting-action'
                ? t('topBar.syncAction')
                : t('topBar.sync')}
          </span>
        </button>

        {/* Export Button */}
        <button
          onClick={() => setExportModalOpen(true)}
          onContextMenu={handleExportButtonContextMenu}
          className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white shadow cursor-pointer whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5" />
          <span>{t('topBar.export')}</span>
        </button>

        {/* Settings Button (houses Language, Editor prefs, Screen Sizes & About) */}
        <button
          type="button"
          data-testid="open-settings-btn"
          onClick={() => openSettingsModal('general')}
          title={t('topBar.settingsTooltip')}
          className="p-1.5 rounded-lg border bg-zinc-800/80 hover:bg-zinc-700 border-zinc-700 text-zinc-300 hover:text-white transition cursor-pointer shrink-0"
        >
          <Settings className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
});
