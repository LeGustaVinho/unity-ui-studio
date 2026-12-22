import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  BookmarkPlus,
  Check,
  Copy,
  FolderOpen,
  Globe,
  History,
  Info,
  Keyboard,
  Monitor,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Search,
  Settings,
  Sliders,
  Smartphone,
  Sparkles,
  Tablet,
  Trash2,
  X,
} from 'lucide-react';
import {
  DevicePreset,
  EXTENDED_DEVICE_PRESETS,
  formatAspectRatio,
} from '@unity-ui-studio/schema';
import { SettingsTab, useStudioStore } from '../../store/useStudioStore';
import { openConfirmDialog } from '../../store/useDialogStore';
import { useUpdateStore } from '../../store/useUpdateStore';
import {
  LOCALE_METADATA,
  SUPPORTED_LOCALES,
  type SupportedLocale,
  useI18n,
} from '../../i18n';
import type { NavigationInputMode } from '../../utils/viewportNavigation';
import { copyTextToClipboard } from '../../utils/clipboard';
import { openContextMenuFromEvent } from '../../store/useContextMenuStore';
import {
  bridgeApi,
  type BackupProjectStatusResponse,
  type BackupsOverviewResponse,
  type BackupTriggerKind,
} from '../../services/bridgeApi';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatBackupTimestamp(iso: string): string {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

const ASPECT_RATIO_CHIPS: ReadonlyArray<{
  label: string;
  rw: number;
  rh: number;
  defaultCategory: DevicePreset['category'];
}> = [
  { label: '16:9', rw: 16, rh: 9, defaultCategory: 'desktop' },
  { label: '9:16', rw: 9, rh: 16, defaultCategory: 'mobile' },
  { label: '16:10', rw: 16, rh: 10, defaultCategory: 'desktop' },
  { label: '21:9', rw: 21, rh: 9, defaultCategory: 'desktop' },
  { label: '32:9', rw: 32, rh: 9, defaultCategory: 'desktop' },
  { label: '4:3', rw: 4, rh: 3, defaultCategory: 'tablet' },
  { label: '3:4', rw: 3, rh: 4, defaultCategory: 'tablet' },
  { label: '5:4', rw: 5, rh: 4, defaultCategory: 'desktop' },
  { label: '1:1', rw: 1, rh: 1, defaultCategory: 'custom' },
  { label: '18:9', rw: 18, rh: 9, defaultCategory: 'mobile' },
  { label: '19.5:9', rw: 19.5, rh: 9, defaultCategory: 'mobile' },
  { label: '20:9', rw: 20, rh: 9, defaultCategory: 'mobile' },
];

function CategoryIcon({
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

export const SettingsModal: React.FC = () => {
  const { locale, setLocale, t } = useI18n();
  const settingsModal = useStudioStore((s) => s.settingsModal);
  const closeSettingsModal = useStudioStore((s) => s.closeSettingsModal);
  const workspaceRootPath = useStudioStore((s) => s.workspaceRootPath);
  const setWorkspaceModalOpen = useStudioStore((s) => s.setWorkspaceModalOpen);
  const commentAuthor = useStudioStore((s) => s.commentAuthor);
  const setCommentAuthor = useStudioStore((s) => s.setCommentAuthor);
  const navigationInputMode = useStudioStore((s) => s.navigationInputMode);
  const setNavigationInputMode = useStudioStore((s) => s.setNavigationInputMode);
  const advancedMode = useStudioStore((s) => s.advancedMode);
  const setAdvancedMode = useStudioStore((s) => s.setAdvancedMode);
  const showAnchors = useStudioStore((s) => s.showAnchors);
  const setShowAnchors = useStudioStore((s) => s.setShowAnchors);
  const showGrid = useStudioStore((s) => s.showGrid);
  const setShowGrid = useStudioStore((s) => s.setShowGrid);
  const showComments = useStudioStore((s) => s.showComments);
  const setShowComments = useStudioStore((s) => s.setShowComments);
  const showLeftSidebar = useStudioStore((s) => s.showLeftSidebar);
  const setShowLeftSidebar = useStudioStore((s) => s.setShowLeftSidebar);
  const showRightInspector = useStudioStore((s) => s.showRightInspector);
  const setShowRightInspector = useStudioStore((s) => s.setShowRightInspector);
  const resetPanelLayout = useStudioStore((s) => s.resetPanelLayout);
  const setAgentPluginModalOpen = useStudioStore((s) => s.setAgentPluginModalOpen);
  const setShortcutsModalOpen = useStudioStore((s) => s.setShortcutsModalOpen);
  const showToast = useStudioStore((s) => s.showToast);

  // Screen Sizes & Aspect Ratios state
  const project = useStudioStore((s) => s.project);
  const bridgeOnline = useStudioStore((s) => s.bridgeOnline);
  const renameProject = useStudioStore((s) => s.renameProject);
  const restoreProjectFromBackup = useStudioStore(
    (s) => s.restoreProjectFromBackup
  );
  const savedDevicePresets = useStudioStore((s) => s.savedDevicePresets);
  const setActiveDevicePreset = useStudioStore((s) => s.setActiveDevicePreset);
  const addDevicePreset = useStudioStore((s) => s.addDevicePreset);
  const updateDevicePreset = useStudioStore((s) => s.updateDevicePreset);
  const removeDevicePreset = useStudioStore((s) => s.removeDevicePreset);
  const resetDevicePresetsToDefault = useStudioStore(
    (s) => s.resetDevicePresetsToDefault
  );
  const removeSavedDevicePreset = useStudioStore((s) => s.removeSavedDevicePreset);

  // Desktop updater info
  const updateStatus = useUpdateStore((s) => s.status);
  const setUpdateModalOpen = useUpdateStore((s) => s.setModalOpen);
  const checkForUpdates = useUpdateStore((s) => s.checkForUpdates);

  const [activeTab, setActiveTab] = useState<SettingsTab>('general');
  const [projectNameDraft, setProjectNameDraft] = useState(project.name);

  useEffect(() => {
    if (settingsModal.open) {
      setProjectNameDraft(project.name);
    }
  }, [settingsModal.open, project.name]);

  // Screen preset creation / editing form state
  const [createMode, setCreateMode] = useState<'dimensions' | 'aspect'>('dimensions');
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null);
  const [presetName, setPresetName] = useState('');
  const [presetWidth, setPresetWidth] = useState(2560);
  const [presetHeight, setPresetHeight] = useState(1080);
  const [presetDpi, setPresetDpi] = useState(96);
  const [presetCategory, setPresetCategory] =
    useState<DevicePreset['category']>('custom');
  const [ratioW, setRatioW] = useState(21);
  const [ratioH, setRatioH] = useState(9);
  const [baseAxis, setBaseAxis] = useState<'height' | 'width'>('height');
  const [baseSize, setBaseSize] = useState(1080);
  const [saveGlobally, setSaveGlobally] = useState(true);

  const [catalogFilter, setCatalogFilter] = useState<
    'all' | DevicePreset['category']
  >('all');
  const [catalogSearch, setCatalogSearch] = useState('');

  // Backups & Recovery tab state (loaded lazily only when user opens Backups tab)
  const [backupStatus, setBackupStatus] =
    useState<BackupProjectStatusResponse | null>(null);
  const [backupsOverview, setBackupsOverview] =
    useState<BackupsOverviewResponse | null>(null);
  const [backupsLoading, setBackupsLoading] = useState(false);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [restoringSnapshotId, setRestoringSnapshotId] = useState<string | null>(
    null
  );

  const loadBackupsData = async () => {
    if (!bridgeOnline) return;
    setBackupsLoading(true);
    try {
      const [status, overview] = await Promise.all([
        bridgeApi.listProjectBackups(project.id),
        bridgeApi.getBackupsOverview(),
      ]);
      setBackupStatus(status);
      setBackupsOverview(overview);
    } catch {
      // ignore transient error
    } finally {
      setBackupsLoading(false);
    }
  };

  useEffect(() => {
    if (!settingsModal.open || activeTab !== 'backups' || !bridgeOnline) return;
    let cancelled = false;
    setBackupsLoading(true);
    void Promise.all([
      bridgeApi.listProjectBackups(project.id),
      bridgeApi.getBackupsOverview(),
    ])
      .then(([status, overview]) => {
        if (cancelled) return;
        setBackupStatus(status);
        setBackupsOverview(overview);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setBackupsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [settingsModal.open, activeTab, bridgeOnline, project.id]);

  useEffect(() => {
    if (settingsModal.open) {
      setActiveTab(settingsModal.initialTab);
      setEditingPresetId(null);
    }
  }, [settingsModal.open, settingsModal.initialTab]);

  useEffect(() => {
    if (!settingsModal.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeSettingsModal();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [settingsModal.open, closeSettingsModal]);

  const computedFromAspect = useMemo(() => {
    const safeRw = Math.max(0.1, Number(ratioW) || 16);
    const safeRh = Math.max(0.1, Number(ratioH) || 9);
    const safeBase = Math.max(100, Math.round(Number(baseSize) || 1080));
    if (baseAxis === 'height') {
      return {
        width: Math.max(100, Math.round((safeBase * safeRw) / safeRh)),
        height: safeBase,
      };
    }
    return {
      width: safeBase,
      height: Math.max(100, Math.round((safeBase * safeRh) / safeRw)),
    };
  }, [ratioW, ratioH, baseAxis, baseSize]);

  const effectiveFormWidth =
    createMode === 'aspect'
      ? computedFromAspect.width
      : Math.max(100, Math.round(Number(presetWidth) || 1080));
  const effectiveFormHeight =
    createMode === 'aspect'
      ? computedFromAspect.height
      : Math.max(100, Math.round(Number(presetHeight) || 1920));
  const effectiveRatioLabel = formatAspectRatio(
    effectiveFormWidth,
    effectiveFormHeight
  );

  const filteredCatalog = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    return EXTENDED_DEVICE_PRESETS.filter((item) => {
      if (catalogFilter !== 'all' && item.category !== catalogFilter) {
        return false;
      }
      if (!q) return true;
      const ratio = formatAspectRatio(item.width, item.height).toLowerCase();
      return (
        item.name.toLowerCase().includes(q) ||
        `${item.width}x${item.height}`.includes(q) ||
        `${item.width}×${item.height}`.includes(q) ||
        ratio.includes(q) ||
        item.category.includes(q)
      );
    });
  }, [catalogFilter, catalogSearch]);

  if (!settingsModal.open) return null;

  const isPresetInProject = (candidate: DevicePreset) =>
    project.devicePresets.some(
      (p) =>
        p.id === candidate.id ||
        (p.width === candidate.width && p.height === candidate.height)
    );

  const handleSubmitPreset = (e: React.FormEvent) => {
    e.preventDefault();
    const w = effectiveFormWidth;
    const h = effectiveFormHeight;
    const dpi = Math.max(48, Math.round(Number(presetDpi) || 96));
    const fallbackName = `${effectiveRatioLabel} (${w}×${h})`;
    const finalName = presetName.trim() || fallbackName;

    if (editingPresetId) {
      updateDevicePreset(editingPresetId, {
        name: finalName,
        width: w,
        height: h,
        dpi,
        category: presetCategory,
      });
      showToast(t('screens.toastUpdated', { name: finalName }));
      setEditingPresetId(null);
      setPresetName('');
      return;
    }

    const created = addDevicePreset(
      {
        name: finalName,
        width: w,
        height: h,
        dpi,
        category: presetCategory,
      },
      { setActive: true, saveGlobally }
    );
    showToast(t('screens.toastAdded', { name: created.name }));
    setPresetName('');
  };

  const handleStartEditPreset = (preset: DevicePreset) => {
    setEditingPresetId(preset.id);
    setCreateMode('dimensions');
    setPresetName(preset.name);
    setPresetWidth(preset.width);
    setPresetHeight(preset.height);
    setPresetDpi(preset.dpi ?? 96);
    setPresetCategory(preset.category);
  };

  const handleProjectPresetContextMenu = (
    e: React.MouseEvent,
    preset: DevicePreset
  ) => {
    const resStr = `${preset.width}×${preset.height}`;
    openContextMenuFromEvent(e, [
      {
        type: 'item',
        id: 'use-preset',
        label: t('contextMenu.useThisPreset'),
        icon: <Check className="w-3.5 h-3.5" />,
        checked: project.activeDevicePresetId === preset.id,
        onSelect: () => setActiveDevicePreset(preset.id),
      },
      {
        type: 'item',
        id: 'rotate-preset',
        label: t('screens.rotatePreset'),
        icon: <RotateCw className="w-3.5 h-3.5" />,
        onSelect: () =>
          updateDevicePreset(preset.id, {
            width: preset.height,
            height: preset.width,
          }),
      },
      {
        type: 'item',
        id: 'edit-preset',
        label: t('screens.editPreset'),
        icon: <Pencil className="w-3.5 h-3.5" />,
        onSelect: () => handleStartEditPreset(preset),
      },
      {
        type: 'item',
        id: 'duplicate-preset',
        label: t('contextMenu.duplicatePreset'),
        icon: <Copy className="w-3.5 h-3.5" />,
        onSelect: () => {
          const dup = addDevicePreset(
            {
              name: `${preset.name} Copy`,
              width: preset.width,
              height: preset.height,
              dpi: preset.dpi,
              category: preset.category,
            },
            { setActive: false, saveGlobally: false }
          );
          showToast(t('screens.toastAdded', { name: dup.name }));
        },
      },
      {
        type: 'item',
        id: 'save-preset-globally',
        label: t('contextMenu.saveGlobally'),
        icon: <BookmarkPlus className="w-3.5 h-3.5" />,
        onSelect: () => {
          addDevicePreset(
            {
              name: preset.name,
              width: preset.width,
              height: preset.height,
              dpi: preset.dpi,
              category: preset.category,
            },
            { setActive: false, saveGlobally: true }
          );
          showToast(t('screens.toastAdded', { name: preset.name }));
        },
      },
      { type: 'separator', id: 'sep-pr-1' },
      {
        type: 'item',
        id: 'copy-res',
        label: t('contextMenu.copyResolution', { res: resStr }),
        icon: <Copy className="w-3.5 h-3.5" />,
        onSelect: () => {
          void copyTextToClipboard(resStr);
          showToast(t('contextMenu.toastCopied'));
        },
      },
      { type: 'separator', id: 'sep-pr-2' },
      {
        type: 'item',
        id: 'delete-preset',
        label: t('screens.deletePreset'),
        icon: <Trash2 className="w-3.5 h-3.5" />,
        danger: true,
        disabled: project.devicePresets.length <= 1,
        onSelect: () => {
          if (removeDevicePreset(preset.id)) {
            showToast(t('screens.toastRemoved', { name: preset.name }));
          }
        },
      },
    ]);
  };

  const handleSavedPresetContextMenu = (
    e: React.MouseEvent,
    preset: DevicePreset,
    already: boolean
  ) => {
    const resStr = `${preset.width}×${preset.height}`;
    openContextMenuFromEvent(e, [
      {
        type: 'item',
        id: 'add-saved',
        label: t('contextMenu.addAndActivate'),
        icon: <Plus className="w-3.5 h-3.5" />,
        disabled: already,
        onSelect: () => {
          addDevicePreset(preset, { setActive: true });
          showToast(t('screens.toastAdded', { name: preset.name }));
        },
      },
      {
        type: 'item',
        id: 'copy-saved-res',
        label: t('contextMenu.copyResolution', { res: resStr }),
        icon: <Copy className="w-3.5 h-3.5" />,
        onSelect: () => {
          void copyTextToClipboard(resStr);
          showToast(t('contextMenu.toastCopied'));
        },
      },
      { type: 'separator', id: 'sep-saved' },
      {
        type: 'item',
        id: 'delete-saved',
        label: t('contextMenu.delete'),
        icon: <Trash2 className="w-3.5 h-3.5" />,
        danger: true,
        onSelect: () => void removeSavedDevicePreset(preset.id),
      },
    ]);
  };

  const handleCatalogPresetContextMenu = (
    e: React.MouseEvent,
    preset: DevicePreset,
    already: boolean
  ) => {
    const resStr = `${preset.width}×${preset.height}`;
    const rotStr = `${preset.height}×${preset.width}`;
    openContextMenuFromEvent(e, [
      {
        type: 'item',
        id: 'add-cat',
        label: t('contextMenu.addAndActivate'),
        icon: <Plus className="w-3.5 h-3.5" />,
        disabled: already,
        onSelect: () => {
          addDevicePreset(preset, { setActive: true });
          showToast(t('screens.toastAdded', { name: preset.name }));
        },
      },
      {
        type: 'item',
        id: 'add-cat-rotated',
        label: t('contextMenu.addRotated', { res: rotStr }),
        icon: <RotateCw className="w-3.5 h-3.5" />,
        onSelect: () => {
          const created = addDevicePreset(
            {
              name: `${preset.name} (${rotStr})`,
              width: preset.height,
              height: preset.width,
              dpi: preset.dpi,
              category: preset.category,
            },
            { setActive: true }
          );
          showToast(t('screens.toastAdded', { name: created.name }));
        },
      },
      { type: 'separator', id: 'sep-cat' },
      {
        type: 'item',
        id: 'copy-cat-res',
        label: t('contextMenu.copyResolution', { res: resStr }),
        icon: <Copy className="w-3.5 h-3.5" />,
        onSelect: () => {
          void copyTextToClipboard(resStr);
          showToast(t('contextMenu.toastCopied'));
        },
      },
    ]);
  };

  const tabs: Array<{
    id: SettingsTab;
    label: string;
    icon: React.FC<{ className?: string }>;
  }> = [
    { id: 'general', label: t('settings.tab.general'), icon: Globe },
    { id: 'editor', label: t('settings.tab.editor'), icon: Sliders },
    { id: 'screens', label: t('settings.tab.screens'), icon: Smartphone },
    { id: 'backups', label: t('settings.tab.backups'), icon: History },
    { id: 'about', label: t('settings.tab.about'), icon: Info },
  ];

  return (
    <div
      data-testid="settings-modal"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={closeSettingsModal}
    >
      <div
        className="w-full max-w-4xl h-[82vh] max-h-[760px] flex flex-col rounded-xl bg-[#1c1d23] border border-zinc-700/90 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-800 bg-[#18191e] shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-600/20 border border-blue-500/40 flex items-center justify-center">
              <Settings className="w-4 h-4 text-blue-400" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">
                {t('settings.title')}
              </h2>
              <p className="text-[11px] text-zinc-400">{t('settings.subtitle')}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeSettingsModal}
            className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 cursor-pointer"
            title={t('common.close')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body with left navigation */}
        <div className="flex-1 flex min-h-0">
          {/* Left Tab Nav */}
          <nav className="w-52 shrink-0 border-r border-zinc-800 bg-[#18191e]/60 p-2.5 space-y-1">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`settings-tab-${tab.id}`}
                  onClick={() => setActiveTab(tab.id)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition cursor-pointer ${
                    active
                      ? 'bg-blue-600/20 text-blue-200 border border-blue-500/40'
                      : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/70 border border-transparent'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{tab.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right Content Pane */}
          <div className="flex-1 overflow-y-auto p-5 space-y-5">
            {/* GENERAL TAB */}
            {activeTab === 'general' && (
              <div className="space-y-5">
                {/* Current Project Name */}
                <section className="rounded-lg bg-zinc-900/60 border border-zinc-800 p-4 space-y-2.5">
                  <div>
                    <h3 className="text-xs font-semibold text-zinc-100 flex items-center gap-1.5">
                      <Pencil className="w-3.5 h-3.5 text-blue-400" />
                      {t('settings.general.projectNameTitle')}
                    </h3>
                    <p className="text-[11px] text-zinc-400 mt-0.5">
                      {t('settings.general.projectNameDesc')}
                    </p>
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (projectNameDraft.trim()) {
                        void renameProject(projectNameDraft.trim());
                      }
                    }}
                    className="flex items-center gap-2"
                  >
                    <input
                      data-testid="settings-project-name-input"
                      type="text"
                      value={projectNameDraft}
                      onChange={(e) => setProjectNameDraft(e.target.value)}
                      placeholder={t('settings.general.projectNamePlaceholder')}
                      className="flex-1 max-w-sm bg-zinc-950 border border-zinc-700 focus:border-blue-500 focus:outline-none rounded-lg px-3 py-1.5 text-xs text-zinc-100 placeholder-zinc-500"
                    />
                    <button
                      type="submit"
                      data-testid="settings-save-project-name-btn"
                      disabled={
                        !projectNameDraft.trim() ||
                        projectNameDraft.trim() === project.name
                      }
                      className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-medium text-white cursor-pointer shrink-0"
                    >
                      {t('settings.general.saveProjectName')}
                    </button>
                  </form>
                </section>

                {/* Language Switcher (moved from TopBar) */}
                <section className="rounded-lg bg-zinc-900/60 border border-zinc-800 p-4 space-y-3">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <h3 className="text-xs font-semibold text-zinc-100 flex items-center gap-1.5">
                        <Globe className="w-3.5 h-3.5 text-blue-400" />
                        {t('settings.general.languageTitle')}
                      </h3>
                      <p className="text-[11px] text-zinc-400 mt-0.5">
                        {t('settings.general.languageDesc')}
                      </p>
                    </div>
                    <select
                      aria-label={t('app.language')}
                      data-testid="locale-selector"
                      value={locale}
                      onChange={(e) => setLocale(e.target.value as SupportedLocale)}
                      className="bg-zinc-950 border border-zinc-700 rounded-lg px-3 py-1.5 text-xs text-zinc-100 font-medium focus:border-blue-500 focus:outline-none cursor-pointer"
                    >
                      {SUPPORTED_LOCALES.map((code) => (
                        <option key={code} value={code} className="bg-zinc-900">
                          {LOCALE_METADATA[code].shortLabel} —{' '}
                          {LOCALE_METADATA[code].nativeName}
                        </option>
                      ))}
                    </select>
                  </div>
                </section>

                {/* Default Workspace Root */}
                <section className="rounded-lg bg-zinc-900/60 border border-zinc-800 p-4 space-y-3">
                  <div>
                    <h3 className="text-xs font-semibold text-zinc-100 flex items-center gap-1.5">
                      <FolderOpen className="w-3.5 h-3.5 text-blue-400" />
                      {t('settings.general.workspaceTitle')}
                    </h3>
                    <p className="text-[11px] text-zinc-400 mt-0.5">
                      {t('settings.general.workspaceDesc')}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <div
                      className="flex-1 bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-xs font-mono text-zinc-300 truncate"
                      title={workspaceRootPath ?? t('topBar.notConfigured')}
                    >
                      {workspaceRootPath ?? t('topBar.notConfigured')}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        closeSettingsModal();
                        setWorkspaceModalOpen(true);
                      }}
                      className="px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-medium text-zinc-200 cursor-pointer shrink-0"
                    >
                      {t('topBar.changeRootFolder')}
                    </button>
                  </div>
                </section>

                {/* Comment Author */}
                <section className="rounded-lg bg-zinc-900/60 border border-zinc-800 p-4 space-y-2.5">
                  <div>
                    <h3 className="text-xs font-semibold text-zinc-100">
                      {t('settings.general.commentAuthorTitle')}
                    </h3>
                    <p className="text-[11px] text-zinc-400 mt-0.5">
                      {t('settings.general.commentAuthorDesc')}
                    </p>
                  </div>
                  <input
                    type="text"
                    value={commentAuthor}
                    onChange={(e) => setCommentAuthor(e.target.value)}
                    placeholder={t('settings.general.commentAuthorPlaceholder')}
                    className="w-full max-w-sm bg-zinc-950 border border-zinc-700 focus:border-blue-500 focus:outline-none rounded-lg px-3 py-1.5 text-xs text-zinc-100 placeholder-zinc-500"
                  />
                </section>
              </div>
            )}

            {/* EDITOR & VIEWPORT TAB */}
            {activeTab === 'editor' && (
              <div className="space-y-5">
                {/* Navigation Input Mode */}
                <section className="rounded-lg bg-zinc-900/60 border border-zinc-800 p-4 space-y-3">
                  <div>
                    <h3 className="text-xs font-semibold text-zinc-100">
                      {t('settings.editor.navModeTitle')}
                    </h3>
                    <p className="text-[11px] text-zinc-400 mt-0.5">
                      {t('settings.editor.navModeDesc')}
                    </p>
                  </div>
                  <div className="inline-flex rounded-lg bg-zinc-950 border border-zinc-800 p-1 gap-1">
                    {(
                      [
                        { id: 'auto', label: t('settings.editor.navAuto') },
                        { id: 'mouse', label: t('settings.editor.navMouse') },
                        { id: 'trackpad', label: t('settings.editor.navTrackpad') },
                      ] as Array<{ id: NavigationInputMode; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setNavigationInputMode(opt.id)}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium transition cursor-pointer ${
                          navigationInputMode === opt.id
                            ? 'bg-blue-600 text-white'
                            : 'text-zinc-400 hover:text-zinc-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </section>

                {/* Advanced Mode */}
                <section className="rounded-lg bg-zinc-900/60 border border-zinc-800 p-4 flex items-center justify-between gap-4">
                  <div>
                    <h3 className="text-xs font-semibold text-zinc-100">
                      {t('settings.editor.advancedTitle')}
                    </h3>
                    <p className="text-[11px] text-zinc-400 mt-0.5">
                      {t('settings.editor.advancedDesc')}
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={advancedMode}
                    onChange={(e) => setAdvancedMode(e.target.checked)}
                    className="w-4 h-4 accent-indigo-500 cursor-pointer shrink-0"
                  />
                </section>

                {/* Canvas Overlays */}
                <section className="rounded-lg bg-zinc-900/60 border border-zinc-800 p-4 space-y-3">
                  <h3 className="text-xs font-semibold text-zinc-100">
                    {t('settings.editor.overlaysTitle')}
                  </h3>
                  <div className="space-y-2.5 text-xs">
                    <label className="flex items-center justify-between cursor-pointer">
                      <span className="text-zinc-300">
                        {t('settings.editor.showAnchors')}
                      </span>
                      <input
                        type="checkbox"
                        checked={showAnchors}
                        onChange={(e) => setShowAnchors(e.target.checked)}
                        className="accent-blue-500"
                      />
                    </label>
                    <label className="flex items-center justify-between cursor-pointer">
                      <span className="text-zinc-300">
                        {t('settings.editor.showGrid')}
                      </span>
                      <input
                        type="checkbox"
                        checked={showGrid}
                        onChange={(e) => setShowGrid(e.target.checked)}
                        className="accent-blue-500"
                      />
                    </label>
                    <label className="flex items-center justify-between cursor-pointer">
                      <span className="text-zinc-300">
                        {t('settings.editor.showComments')}
                      </span>
                      <input
                        type="checkbox"
                        checked={showComments}
                        onChange={(e) => setShowComments(e.target.checked)}
                        className="accent-blue-500"
                      />
                    </label>
                  </div>
                </section>

                {/* Workspace Panels */}
                <section className="rounded-lg bg-zinc-900/60 border border-zinc-800 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-zinc-100">
                      {t('settings.editor.panelsTitle')}
                    </h3>
                    <button
                      type="button"
                      onClick={resetPanelLayout}
                      className="text-[11px] text-blue-400 hover:text-blue-300 flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      {t('settings.editor.resetPanels')}
                    </button>
                  </div>
                  <div className="space-y-2.5 text-xs">
                    <label className="flex items-center justify-between cursor-pointer">
                      <span className="text-zinc-300">
                        {t('settings.editor.showLeftSidebar')}
                      </span>
                      <input
                        type="checkbox"
                        checked={showLeftSidebar}
                        onChange={(e) => setShowLeftSidebar(e.target.checked)}
                        className="accent-blue-500"
                      />
                    </label>
                    <label className="flex items-center justify-between cursor-pointer">
                      <span className="text-zinc-300">
                        {t('settings.editor.showRightInspector')}
                      </span>
                      <input
                        type="checkbox"
                        checked={showRightInspector}
                        onChange={(e) => setShowRightInspector(e.target.checked)}
                        className="accent-blue-500"
                      />
                    </label>
                  </div>
                </section>
              </div>
            )}

            {/* SCREEN SIZES & ASPECT RATIOS TAB */}
            {activeTab === 'screens' && (
              <div className="space-y-5">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-100">
                    {t('screens.title')}
                  </h3>
                  <p className="text-[11px] text-zinc-400 mt-0.5">
                    {t('screens.subtitle')}
                  </p>
                </div>

                {/* Active Project Presets */}
                <section className="rounded-lg bg-zinc-900/60 border border-zinc-800 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-300">
                      {t('screens.activePresets', {
                        count: project.devicePresets.length,
                      })}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        void (async () => {
                          const ok = await openConfirmDialog({
                            title: t('screens.resetDefaults'),
                            message: t('screens.resetDefaultsConfirm'),
                            confirmLabel: t('common.reset'),
                          });
                          if (ok) {
                            resetDevicePresetsToDefault();
                            showToast(t('screens.toastReset'));
                          }
                        })();
                      }}
                      className="text-[11px] text-zinc-400 hover:text-zinc-200 flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      {t('screens.resetDefaults')}
                    </button>
                  </div>

                  <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
                    {project.devicePresets.map((preset) => {
                      const isActive = project.activeDevicePresetId === preset.id;
                      const ratio = formatAspectRatio(preset.width, preset.height);
                      return (
                        <div
                          key={preset.id}
                          onContextMenu={(e) =>
                            handleProjectPresetContextMenu(e, preset)
                          }
                          className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-xs transition ${
                            isActive
                              ? 'bg-blue-600/15 border-blue-500/40 text-blue-100'
                              : 'bg-zinc-950/60 border-zinc-800 text-zinc-200'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <CategoryIcon
                              category={preset.category}
                              className="w-3.5 h-3.5 text-zinc-400 shrink-0"
                            />
                            <span className="font-medium truncate">
                              {preset.name}
                            </span>
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 shrink-0">
                              {preset.width}×{preset.height}
                            </span>
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 shrink-0">
                              {ratio}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {isActive ? (
                              <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-blue-600/30 text-blue-200">
                                {t('screens.active')}
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setActiveDevicePreset(preset.id)}
                                className="px-2 py-0.5 rounded bg-zinc-800 hover:bg-blue-600 text-[10px] font-medium text-zinc-200 hover:text-white cursor-pointer"
                              >
                                {t('screens.usePreset')}
                              </button>
                            )}
                            <button
                              type="button"
                              title={t('screens.rotatePreset')}
                              onClick={() => {
                                updateDevicePreset(preset.id, {
                                  width: preset.height,
                                  height: preset.width,
                                });
                              }}
                              className="p-1 rounded text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer"
                            >
                              <RotateCw className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              title={t('screens.editPreset')}
                              onClick={() => handleStartEditPreset(preset)}
                              className="p-1 rounded text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={project.devicePresets.length <= 1}
                              title={
                                project.devicePresets.length <= 1
                                  ? t('screens.cannotDeleteLast')
                                  : t('screens.deletePreset')
                              }
                              onClick={() => {
                                if (removeDevicePreset(preset.id)) {
                                  showToast(
                                    t('screens.toastRemoved', { name: preset.name })
                                  );
                                }
                              }}
                              className="p-1 rounded text-zinc-500 hover:text-red-400 hover:bg-red-500/15 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>

                {/* Create / Edit Custom Resolution or Aspect Ratio */}
                <form
                  onSubmit={handleSubmitPreset}
                  className="rounded-lg bg-zinc-900/60 border border-zinc-800 p-4 space-y-3.5"
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <h4 className="text-xs font-semibold text-zinc-100">
                      {editingPresetId
                        ? t('screens.editPreset')
                        : t('screens.addCustomTitle')}
                    </h4>
                    <div className="inline-flex rounded-lg bg-zinc-950 border border-zinc-800 p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setCreateMode('dimensions')}
                        className={`px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                          createMode === 'dimensions'
                            ? 'bg-blue-600 text-white'
                            : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {t('screens.modeDimensions')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setCreateMode('aspect')}
                        className={`px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                          createMode === 'aspect'
                            ? 'bg-blue-600 text-white'
                            : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {t('screens.modeAspectRatio')}
                      </button>
                    </div>
                  </div>

                  {createMode === 'aspect' ? (
                    <div className="space-y-3">
                      <div className="space-y-1.5">
                        <span className="text-[11px] text-zinc-400">
                          {t('screens.ratioPresetLabel')}
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {ASPECT_RATIO_CHIPS.map((chip) => {
                            const selected =
                              Math.abs(ratioW - chip.rw) < 0.01 &&
                              Math.abs(ratioH - chip.rh) < 0.01;
                            return (
                              <button
                                key={chip.label}
                                type="button"
                                onClick={() => {
                                  setRatioW(chip.rw);
                                  setRatioH(chip.rh);
                                  setPresetCategory(chip.defaultCategory);
                                }}
                                className={`px-2 py-1 rounded-md text-[11px] font-mono border cursor-pointer transition ${
                                  selected
                                    ? 'bg-blue-600/25 border-blue-400 text-blue-200'
                                    : 'bg-zinc-950 border-zinc-800 text-zinc-300 hover:border-zinc-600'
                                }`}
                              >
                                {chip.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 items-end">
                        <label className="space-y-1">
                          <span className="text-[11px] text-zinc-400">
                            {t('screens.customRatioW')}
                          </span>
                          <input
                            type="number"
                            step="0.5"
                            min={1}
                            value={ratioW}
                            onChange={(e) => setRatioW(Number(e.target.value) || 1)}
                            className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-zinc-100"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[11px] text-zinc-400">
                            {t('screens.customRatioH')}
                          </span>
                          <input
                            type="number"
                            step="0.5"
                            min={1}
                            value={ratioH}
                            onChange={(e) => setRatioH(Number(e.target.value) || 1)}
                            className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-zinc-100"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[11px] text-zinc-400">
                            {t('screens.baseDimensionLabel')}
                          </span>
                          <select
                            value={baseAxis}
                            onChange={(e) =>
                              setBaseAxis(e.target.value as 'height' | 'width')
                            }
                            className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100"
                          >
                            <option value="height">
                              {t('screens.baseDimensionHeight')}
                            </option>
                            <option value="width">
                              {t('screens.baseDimensionWidth')}
                            </option>
                          </select>
                        </label>
                        <label className="space-y-1">
                          <span className="text-[11px] text-zinc-400">px</span>
                          <input
                            type="number"
                            min={100}
                            value={baseSize}
                            onChange={(e) =>
                              setBaseSize(Number(e.target.value) || 1080)
                            }
                            className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-zinc-100"
                          />
                        </label>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 items-end">
                      <label className="space-y-1">
                        <span className="text-[11px] text-zinc-400">
                          {t('screens.widthLabel')}
                        </span>
                        <input
                          data-testid="custom-preset-width"
                          type="number"
                          min={100}
                          value={presetWidth}
                          onChange={(e) =>
                            setPresetWidth(Number(e.target.value) || 100)
                          }
                          className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-zinc-100"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[11px] text-zinc-400">
                          {t('screens.heightLabel')}
                        </span>
                        <input
                          data-testid="custom-preset-height"
                          type="number"
                          min={100}
                          value={presetHeight}
                          onChange={(e) =>
                            setPresetHeight(Number(e.target.value) || 100)
                          }
                          className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-zinc-100"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[11px] text-zinc-400">
                          {t('screens.dpiLabel')}
                        </span>
                        <input
                          type="number"
                          min={48}
                          value={presetDpi}
                          onChange={(e) => setPresetDpi(Number(e.target.value) || 96)}
                          className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-zinc-100"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setPresetWidth(presetHeight);
                          setPresetHeight(presetWidth);
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs text-zinc-200 flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <ArrowLeftRight className="w-3.5 h-3.5" />
                        {t('screens.swapOrientation')}
                      </button>
                    </div>
                  )}

                  {/* Name & Category */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <label className="sm:col-span-2 space-y-1">
                      <span className="text-[11px] text-zinc-400">
                        {t('screens.nameLabel')}
                      </span>
                      <input
                        data-testid="custom-preset-name"
                        type="text"
                        value={presetName}
                        onChange={(e) => setPresetName(e.target.value)}
                        placeholder={t('screens.namePlaceholder')}
                        className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-500"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-zinc-400">
                        {t('screens.categoryLabel')}
                      </span>
                      <select
                        value={presetCategory}
                        onChange={(e) =>
                          setPresetCategory(
                            e.target.value as DevicePreset['category']
                          )
                        }
                        className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-xs text-zinc-100"
                      >
                        <option value="mobile">{t('screens.category.mobile')}</option>
                        <option value="tablet">{t('screens.category.tablet')}</option>
                        <option value="desktop">{t('screens.category.desktop')}</option>
                        <option value="custom">{t('screens.category.custom')}</option>
                      </select>
                    </label>
                  </div>

                  {/* Preview + Actions */}
                  <div className="flex items-center justify-between gap-3 flex-wrap pt-1">
                    <div className="space-y-1">
                      <div className="text-[11px] font-mono text-indigo-300">
                        {t('screens.computedSize', {
                          width: effectiveFormWidth,
                          height: effectiveFormHeight,
                          ratio: effectiveRatioLabel,
                        })}
                      </div>
                      {!editingPresetId && (
                        <label className="flex items-center gap-1.5 text-[11px] text-zinc-400 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={saveGlobally}
                            onChange={(e) => setSaveGlobally(e.target.checked)}
                            className="accent-blue-500"
                          />
                          {t('screens.saveGlobally')}
                        </label>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {editingPresetId && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPresetId(null);
                            setPresetName('');
                          }}
                          className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-300 cursor-pointer"
                        >
                          {t('common.cancel')}
                        </button>
                      )}
                      <button
                        type="submit"
                        data-testid="submit-custom-preset-btn"
                        className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        {editingPresetId
                          ? t('screens.updatePresetBtn')
                          : t('screens.addPresetBtn')}
                      </button>
                    </div>
                  </div>
                </form>

                {/* My Saved Reusable Presets */}
                {savedDevicePresets.length > 0 && (
                  <section className="rounded-lg bg-zinc-900/60 border border-zinc-800 p-3.5 space-y-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-300">
                      {t('screens.mySavedPresets')}
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {savedDevicePresets.map((preset) => {
                        const already = isPresetInProject(preset);
                        return (
                          <div
                            key={preset.id}
                            onContextMenu={(e) =>
                              handleSavedPresetContextMenu(e, preset, already)
                            }
                            className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-zinc-950/60 border border-zinc-800 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="text-zinc-200 font-medium truncate">
                                {preset.name}
                              </div>
                              <div className="text-[10px] text-zinc-500 font-mono">
                                {preset.width}×{preset.height} •{' '}
                                {formatAspectRatio(preset.width, preset.height)}
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                disabled={already}
                                onClick={() => {
                                  addDevicePreset(preset, { setActive: true });
                                  showToast(
                                    t('screens.toastAdded', { name: preset.name })
                                  );
                                }}
                                className={`px-2 py-0.5 rounded text-[10px] font-medium cursor-pointer ${
                                  already
                                    ? 'bg-emerald-500/15 text-emerald-400 cursor-default'
                                    : 'bg-blue-600/20 hover:bg-blue-600 text-blue-300 hover:text-white'
                                }`}
                              >
                                {already
                                  ? t('screens.added')
                                  : t('screens.addToProject')}
                              </button>
                              <button
                                type="button"
                                onClick={() => void removeSavedDevicePreset(preset.id)}
                                className="p-1 rounded text-zinc-500 hover:text-red-400 cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* Built-in Extended Device & Aspect Ratio Catalog */}
                <section className="rounded-lg bg-zinc-900/60 border border-zinc-800 p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-300">
                      {t('screens.catalogTitle')}
                    </span>
                    <div className="flex items-center gap-1">
                      {(
                        [
                          { id: 'all', label: t('common.all') },
                          { id: 'mobile', label: t('screens.category.mobile') },
                          { id: 'tablet', label: t('screens.category.tablet') },
                          { id: 'desktop', label: t('screens.category.desktop') },
                          { id: 'custom', label: t('screens.category.custom') },
                        ] as const
                      ).map((cat) => (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setCatalogFilter(cat.id)}
                          className={`px-2 py-0.5 rounded text-[10px] font-medium cursor-pointer ${
                            catalogFilter === cat.id
                              ? 'bg-blue-600 text-white'
                              : 'bg-zinc-800 text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {cat.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={catalogSearch}
                      onChange={(e) => setCatalogSearch(e.target.value)}
                      placeholder={t('screens.catalogSearch')}
                      className="w-full bg-zinc-950 border border-zinc-800 focus:border-blue-500 focus:outline-none rounded-lg pl-8 pr-3 py-1.5 text-xs text-zinc-100 placeholder-zinc-500"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-60 overflow-y-auto pr-1">
                    {filteredCatalog.map((preset) => {
                      const already = isPresetInProject(preset);
                      return (
                        <div
                          key={preset.id}
                          onContextMenu={(e) =>
                            handleCatalogPresetContextMenu(e, preset, already)
                          }
                          className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-zinc-950/60 border border-zinc-800 hover:border-zinc-700 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <CategoryIcon
                              category={preset.category}
                              className="w-3.5 h-3.5 text-zinc-400 shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="text-zinc-200 font-medium truncate">
                                {preset.name}
                              </div>
                              <div className="text-[10px] text-zinc-500 font-mono">
                                {preset.width}×{preset.height} •{' '}
                                {formatAspectRatio(preset.width, preset.height)}
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={already}
                            onClick={() => {
                              addDevicePreset(preset, { setActive: true });
                              showToast(
                                t('screens.toastAdded', { name: preset.name })
                              );
                            }}
                            className={`px-2 py-1 rounded text-[10px] font-medium flex items-center gap-1 shrink-0 cursor-pointer ${
                              already
                                ? 'bg-emerald-500/15 text-emerald-400 cursor-default'
                                : 'bg-blue-600/20 hover:bg-blue-600 text-blue-300 hover:text-white'
                            }`}
                          >
                            {already ? (
                              <>
                                <Check className="w-3 h-3" />
                                {t('screens.added')}
                              </>
                            ) : (
                              <>
                                <Plus className="w-3 h-3" />
                                {t('screens.addToProject')}
                              </>
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </section>
              </div>
            )}

            {/* BACKUPS & RECOVERY TAB */}
            {activeTab === 'backups' && (
              <div className="space-y-4">
                {!bridgeOnline ? (
                  <section className="rounded-lg bg-zinc-900/60 border border-zinc-800 p-5 text-xs text-zinc-400">
                    {t('settings.backups.offlineNotice')}
                  </section>
                ) : (
                  <>
                    {/* Policy & Backup Directory */}
                    <section className="rounded-lg bg-zinc-900/60 border border-zinc-800 p-4 space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <h3 className="text-xs font-semibold text-zinc-100 flex items-center gap-1.5">
                            <History className="w-3.5 h-3.5 text-emerald-400" />
                            {t('settings.backups.title')}
                          </h3>
                          <p className="text-[11px] text-zinc-400 mt-1">
                            {t('settings.backups.subtitle', {
                              minutes: Math.max(
                                1,
                                Math.round(
                                  (backupStatus?.intervalMs ?? 300_000) / 60_000
                                )
                              ),
                              max: backupStatus?.maxSnapshotsPerProject ?? 12,
                            })}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void loadBackupsData()}
                            disabled={backupsLoading}
                            className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-[11px] font-medium text-zinc-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                            title={t('settings.backups.refresh')}
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${
                                backupsLoading ? 'animate-spin' : ''
                              }`}
                            />
                            {t('settings.backups.refresh')}
                          </button>
                          <button
                            type="button"
                            data-testid="settings-create-backup-btn"
                            disabled={creatingBackup}
                            onClick={async () => {
                              setCreatingBackup(true);
                              try {
                                const res = await bridgeApi.createProjectBackup(
                                  project.id,
                                  true
                                );
                                setBackupStatus(res.status);
                                const ov = await bridgeApi
                                  .getBackupsOverview()
                                  .catch(() => null);
                                if (ov) setBackupsOverview(ov);
                                showToast(t('settings.backups.createdToast'));
                              } catch (err) {
                                showToast(
                                  t('settings.backups.createFailedToast', {
                                    error:
                                      err instanceof Error
                                        ? err.message
                                        : String(err),
                                  })
                                );
                              } finally {
                                setCreatingBackup(false);
                              }
                            }}
                            className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-[11px] font-medium text-white flex items-center gap-1.5 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            {creatingBackup
                              ? t('settings.backups.creating')
                              : t('settings.backups.createNow')}
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <div className="text-[11px] font-medium text-zinc-400">
                          {t('settings.backups.folderLabel')}
                        </div>
                        <div className="flex items-center gap-2">
                          <div
                            className="flex-1 bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-xs font-mono text-zinc-300 truncate"
                            title={
                              backupStatus?.projectBackupDir ??
                              backupsOverview?.backupsRootDir ??
                              ''
                            }
                          >
                            {backupStatus?.projectBackupDir ??
                              backupsOverview?.backupsRootDir ??
                              '...'}
                          </div>
                          {window.uistudioDesktop?.revealPath ? (
                            <button
                              type="button"
                              onClick={() => {
                                const dir =
                                  backupStatus?.projectBackupDir ??
                                  backupsOverview?.backupsRootDir;
                                if (dir) {
                                  void window.uistudioDesktop?.revealPath?.(dir);
                                }
                              }}
                              className="px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-medium text-zinc-200 flex items-center gap-1.5 cursor-pointer shrink-0"
                            >
                              <FolderOpen className="w-3.5 h-3.5" />
                              {t('settings.backups.openFolder')}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                const dir =
                                  backupStatus?.projectBackupDir ??
                                  backupsOverview?.backupsRootDir;
                                if (dir) {
                                  void copyTextToClipboard(dir);
                                  showToast(t('contextMenu.toastCopied'));
                                }
                              }}
                              className="px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-medium text-zinc-200 flex items-center gap-1.5 cursor-pointer shrink-0"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              {t('settings.backups.copyPath')}
                            </button>
                          )}
                        </div>
                      </div>

                      {backupStatus?.lastError && (
                        <div className="rounded-md bg-amber-950/40 border border-amber-700/40 px-3 py-2 text-[11px] text-amber-200">
                          {t('settings.backups.lastError', {
                            error: backupStatus.lastError,
                          })}
                        </div>
                      )}
                    </section>

                    {/* Current Project Snapshots */}
                    <section className="rounded-lg bg-zinc-900/60 border border-zinc-800 p-4 space-y-3">
                      <h3 className="text-xs font-semibold text-zinc-100">
                        {t('settings.backups.currentProjectTitle', {
                          name: project.name,
                          count: backupStatus?.snapshots.length ?? 0,
                          max: backupStatus?.maxSnapshotsPerProject ?? 12,
                        })}
                      </h3>

                      {!backupStatus || backupStatus.snapshots.length === 0 ? (
                        <p className="text-[11px] text-zinc-400">
                          {t('settings.backups.emptyCurrent', {
                            minutes: Math.max(
                              1,
                              Math.round(
                                (backupStatus?.intervalMs ?? 300_000) / 60_000
                              )
                            ),
                          })}
                        </p>
                      ) : (
                        <div className="divide-y divide-zinc-800/80 border border-zinc-800 rounded-lg overflow-hidden bg-zinc-950/50">
                          {backupStatus.snapshots.map((snap) => {
                            const formattedDate = formatBackupTimestamp(
                              snap.createdAt
                            );
                            const triggerKey =
                              `settings.backups.trigger.${snap.trigger}` as `settings.backups.trigger.${BackupTriggerKind}`;
                            const isRestoring =
                              restoringSnapshotId === snap.snapshotId;
                            return (
                              <div
                                key={snap.snapshotId}
                                className="flex items-center justify-between gap-3 px-3 py-2.5 hover:bg-zinc-900/60"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="text-xs font-medium text-zinc-100">
                                      {formattedDate}
                                    </span>
                                    <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-[10px] font-medium text-zinc-300">
                                      {t(triggerKey)}
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-zinc-400 mt-0.5">
                                    {t('settings.backups.statsSummary', {
                                      screens: snap.stats.screenCount,
                                      templates: snap.stats.prefabCount,
                                      size: formatBytes(snap.sizeBytes),
                                    })}
                                  </div>
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    disabled={isRestoring}
                                    onClick={async () => {
                                      const confirmed = await openConfirmDialog({
                                        title: t(
                                          'settings.backups.confirmRestoreTitle'
                                        ),
                                        message: t(
                                          'settings.backups.confirmRestoreMessage',
                                          {
                                            name: project.name,
                                            date: formattedDate,
                                          }
                                        ),
                                        confirmLabel: t(
                                          'settings.backups.confirmRestoreBtn'
                                        ),
                                        tone: 'warning',
                                      });
                                      if (!confirmed) return;
                                      setRestoringSnapshotId(snap.snapshotId);
                                      try {
                                        const res =
                                          await restoreProjectFromBackup(
                                            project.id,
                                            snap.snapshotId
                                          );
                                        if (res.ok) {
                                          await loadBackupsData();
                                        }
                                      } finally {
                                        setRestoringSnapshotId(null);
                                      }
                                    }}
                                    className="px-2.5 py-1 rounded-md bg-zinc-800 hover:bg-blue-600/80 border border-zinc-700 hover:border-blue-500 text-[11px] font-medium text-zinc-100 flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    {isRestoring
                                      ? t('settings.backups.restoring')
                                      : t('settings.backups.restore')}
                                  </button>
                                  <button
                                    type="button"
                                    title={t('settings.backups.deleteSnapshot')}
                                    onClick={async () => {
                                      const confirmed = await openConfirmDialog({
                                        title: t(
                                          'settings.backups.confirmDeleteTitle'
                                        ),
                                        message: t(
                                          'settings.backups.confirmDeleteMessage',
                                          { date: formattedDate }
                                        ),
                                        tone: 'danger',
                                      });
                                      if (!confirmed) return;
                                      try {
                                        const res =
                                          await bridgeApi.deleteProjectBackup(
                                            project.id,
                                            snap.snapshotId
                                          );
                                        setBackupStatus(res.status);
                                        const ov = await bridgeApi
                                          .getBackupsOverview()
                                          .catch(() => null);
                                        if (ov) setBackupsOverview(ov);
                                      } catch (err) {
                                        showToast(
                                          err instanceof Error
                                            ? err.message
                                            : String(err)
                                        );
                                      }
                                    }}
                                    className="p-1.5 rounded-md hover:bg-red-950/60 text-zinc-500 hover:text-red-300 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </section>

                    {/* Other Backed-Up Projects (including accidentally deleted projects) */}
                    {backupsOverview &&
                      backupsOverview.projects.some(
                        (p) => p.projectId !== project.id
                      ) && (
                        <section className="rounded-lg bg-zinc-900/60 border border-zinc-800 p-4 space-y-3">
                          <div>
                            <h3 className="text-xs font-semibold text-zinc-100">
                              {t('settings.backups.otherProjectsTitle', {
                                count: backupsOverview.projects.filter(
                                  (p) => p.projectId !== project.id
                                ).length,
                              })}
                            </h3>
                            <p className="text-[11px] text-zinc-400 mt-0.5">
                              {t('settings.backups.otherProjectsDesc')}
                            </p>
                          </div>
                          <div className="divide-y divide-zinc-800/80 border border-zinc-800 rounded-lg overflow-hidden bg-zinc-950/50">
                            {backupsOverview.projects
                              .filter((p) => p.projectId !== project.id)
                              .map((entry) => (
                                <div
                                  key={entry.projectId}
                                  className="flex items-center justify-between gap-3 px-3 py-2.5"
                                >
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2">
                                      <span className="text-xs font-medium text-zinc-100 truncate">
                                        {entry.projectName}
                                      </span>
                                      {!entry.existsInWorkspace && (
                                        <span className="px-1.5 py-0.5 rounded bg-amber-950/60 border border-amber-700/40 text-[10px] font-medium text-amber-200 shrink-0">
                                          {t('settings.backups.deletedBadge')}
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[11px] text-zinc-400 mt-0.5 truncate">
                                      {t('settings.backups.snapshotsCount', {
                                        count: entry.snapshotCount,
                                        size: formatBytes(entry.totalSizeBytes),
                                      })}
                                      {entry.latestSnapshotAt
                                        ? ` · ${formatBackupTimestamp(
                                            entry.latestSnapshotAt
                                          )}`
                                        : ''}
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    disabled={
                                      restoringSnapshotId === entry.projectId
                                    }
                                    onClick={async () => {
                                      const confirmed = await openConfirmDialog({
                                        title: t(
                                          'settings.backups.confirmRestoreTitle'
                                        ),
                                        message: t(
                                          'settings.backups.confirmRestoreMessage',
                                          {
                                            name: entry.projectName,
                                            date: entry.latestSnapshotAt
                                              ? formatBackupTimestamp(
                                                  entry.latestSnapshotAt
                                                )
                                              : 'latest',
                                          }
                                        ),
                                        confirmLabel: t(
                                          'settings.backups.restoreLatest'
                                        ),
                                        tone: 'warning',
                                      });
                                      if (!confirmed) return;
                                      setRestoringSnapshotId(entry.projectId);
                                      try {
                                        const res =
                                          await restoreProjectFromBackup(
                                            entry.projectId,
                                            'latest'
                                          );
                                        if (res.ok) {
                                          await loadBackupsData();
                                        }
                                      } finally {
                                        setRestoringSnapshotId(null);
                                      }
                                    }}
                                    className="px-2.5 py-1 rounded-md bg-zinc-800 hover:bg-blue-600/80 border border-zinc-700 hover:border-blue-500 text-[11px] font-medium text-zinc-100 flex items-center gap-1 cursor-pointer shrink-0 disabled:opacity-50"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    {t('settings.backups.restoreLatest')}
                                  </button>
                                </div>
                              ))}
                          </div>
                        </section>
                      )}
                  </>
                )}
              </div>
            )}

            {/* ABOUT & UPDATES TAB */}
            {activeTab === 'about' && (
              <div className="space-y-4">
                <section className="rounded-lg bg-zinc-900/60 border border-zinc-800 p-5 space-y-3">
                  <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-blue-500 to-purple-600 flex items-center justify-center font-bold text-base text-white shadow">
                      UI
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-zinc-100">
                        {t('settings.about.title')}
                        {updateStatus?.currentVersion
                          ? ` v${updateStatus.currentVersion}`
                          : ''}
                      </h3>
                      <p className="text-xs text-zinc-400 mt-0.5">
                        {t('settings.about.subtitle')}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2">
                    {window.uistudioDesktop?.isDesktop && (
                      <button
                        type="button"
                        onClick={() => {
                          closeSettingsModal();
                          setUpdateModalOpen(true);
                          void checkForUpdates();
                        }}
                        className="px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-medium text-zinc-200 flex items-center gap-2 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5 text-blue-400" />
                        {t('settings.about.checkUpdates')}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        closeSettingsModal();
                        window.__uistudioModals?.openWhatsNew();
                      }}
                      className="px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-medium text-zinc-200 flex items-center gap-2 cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                      {t('settings.about.whatsNew')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        closeSettingsModal();
                        setAgentPluginModalOpen(true);
                      }}
                      className="px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-medium text-zinc-200 flex items-center gap-2 cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-purple-300" />
                      {t('settings.about.aiAgents')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        closeSettingsModal();
                        setShortcutsModalOpen(true);
                      }}
                      className="px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-medium text-zinc-200 flex items-center gap-2 cursor-pointer"
                    >
                      <Keyboard className="w-3.5 h-3.5 text-emerald-400" />
                      {t('settings.about.shortcuts')}
                    </button>
                  </div>
                </section>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
