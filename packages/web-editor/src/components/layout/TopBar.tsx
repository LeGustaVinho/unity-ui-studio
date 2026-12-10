import React, { useState } from 'react';
import {
  Anchor,
  Box,
  CheckSquare,
  ChevronDownSquare,
  Columns3,
  Crop,
  Download,
  FolderOpen,
  GitBranch,
  Globe,
  Grid,
  Hand,
  Image as ImageIcon,
  ImagePlus,
  Layers,
  LayoutGrid,
  ListChecks,
  MessageSquare,
  MessageSquarePlus,
  MousePointer2,
  Play,
  Plus,
  Redo2,
  RefreshCw,
  Rows3,
  ScrollText,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Square,
  SquareStack,
  TextCursorInput,
  Trash2,
  Type,
  Undo2,
  Wrench,
} from 'lucide-react';
import { CanvasTool, useStudioStore, WorkspaceMode } from '../../store/useStudioStore';
import { openConfirmDialog, openPromptDialog } from '../../store/useDialogStore';
import { CanvasSettingsFields } from '../inspector/CanvasSettingsFields';
import { UpdateStatusBadge } from './UpdateStatusBadge';
import { countOpenComments } from '../../utils/comments';
import {
  LOCALE_METADATA,
  SUPPORTED_LOCALES,
  type SupportedLocale,
  type TranslationKey,
  useI18n,
} from '../../i18n';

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

export const TopBar: React.FC = () => {
  const { locale, setLocale, t } = useI18n();
  const project = useStudioStore((s) => s.project);
  const mode = useStudioStore((s) => s.mode);
  const advancedMode = useStudioStore((s) => s.advancedMode);
  const activeTool = useStudioStore((s) => s.activeTool);
  const showAnchors = useStudioStore((s) => s.showAnchors);
  const showGrid = useStudioStore((s) => s.showGrid);
  const showComments = useStudioStore((s) => s.showComments);
  const activeScreenId = useStudioStore((s) => s.activeScreenId);
  const activeAlternativeId = useStudioStore((s) => s.activeAlternativeId);
  const editingPrefabId = useStudioStore((s) => s.editingPrefabId);
  const pastLen = useStudioStore((s) => s.past.length);
  const futureLen = useStudioStore((s) => s.future.length);
  const saveStatus = useStudioStore((s) => s.saveStatus);
  const bridgeOnline = useStudioStore((s) => s.bridgeOnline);
  const workspaceRootPath = useStudioStore((s) => s.workspaceRootPath);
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
  const updateCanvasConfig = useStudioStore((s) => s.updateCanvasConfig);
  const setUnitySyncModalOpen = useStudioStore((s) => s.setUnitySyncModalOpen);
  const setAgentPluginModalOpen = useStudioStore((s) => s.setAgentPluginModalOpen);
  const setExportModalOpen = useStudioStore((s) => s.setExportModalOpen);
  const setWorkspaceModalOpen = useStudioStore((s) => s.setWorkspaceModalOpen);
  const createNewProject = useStudioStore((s) => s.createNewProject);
  const openProjectById = useStudioStore((s) => s.openProjectById);
  const deleteProjectById = useStudioStore((s) => s.deleteProjectById);

  const [projectsMenuOpen, setProjectsMenuOpen] = useState(false);
  const [scalerMenuOpen, setScalerMenuOpen] = useState(false);

  const activeScreen = activeScreenId ? project.screens[activeScreenId] : null;
  const activeViewOpenComments = editingPrefabId
    ? 0
    : countOpenComments(activeScreen, activeAlternativeId);

  const handleNewProject = async () => {
    setProjectsMenuOpen(false);
    const name = await openPromptDialog({
      title: t('dialog.newProjectTitle'),
      message: t('topBar.newProjectPrompt'),
      defaultValue: t('topBar.newProjectDefault'),
      confirmLabel: t('common.create'),
    });
    if (name) await createNewProject(name);
  };

  return (
    <header className="h-12 bg-[#1c1d23] border-b border-zinc-800 px-2 flex items-center justify-between gap-1.5 shrink-0 z-30">
      {/* Left: Brand & Project Picker */}
      <div className="flex items-center gap-1.5 relative shrink-0">
        <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-blue-500 to-purple-600 flex items-center justify-center font-bold text-xs text-white shadow shrink-0">
          UI
        </div>
        <button
          onClick={() => setProjectsMenuOpen((v) => !v)}
          className="flex items-center gap-1 px-1.5 py-1 rounded hover:bg-zinc-800 text-xs font-medium text-zinc-100 cursor-pointer"
        >
          <span className="max-w-[120px] truncate">{project.name}</span>
          <FolderOpen className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
        </button>

        <span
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
          <div className="absolute left-0 top-10 w-72 bg-[#22242c] border border-zinc-700 rounded-lg shadow-2xl p-2 z-50">
            <div className="flex items-center justify-between px-2 py-1 mb-1">
              <span className="text-[11px] font-semibold text-zinc-400 uppercase">
                {t('topBar.projects')}
              </span>
              <button
                type="button"
                data-testid="new-project-btn"
                onClick={() => void handleNewProject()}
                className="flex items-center gap-1 text-[11px] text-blue-400 hover:text-blue-300 cursor-pointer"
              >
                <Plus className="w-3 h-3" /> {t('topBar.new')}
              </button>
            </div>
            {projectList.length === 0 ? (
              <div className="px-2 py-2 text-xs text-zinc-400">
                {t('topBar.currentProject', { name: project.name })}
              </div>
            ) : (
              projectList.map((p) => (
                <div
                  key={p.id}
                  className={`group flex items-center gap-1 rounded hover:bg-zinc-700/70 ${
                    p.id === project.id ? 'bg-blue-600/20 text-blue-300' : 'text-zinc-200'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      void openProjectById(p.id);
                      setProjectsMenuOpen(false);
                    }}
                    className="flex-1 min-w-0 text-left px-2 py-1.5 text-xs flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="truncate">{p.name}</span>
                    <span className="text-[10px] text-zinc-400 shrink-0">
                      {t('topBar.screenCountShort', { count: p.screenCount })}
                    </span>
                  </button>
                  <button
                    type="button"
                    data-testid={`delete-project-${p.id}`}
                    title={t('topBar.deleteProjectTitle', { name: p.name })}
                    onClick={(e) => {
                      e.stopPropagation();
                      void (async () => {
                        const ok = await openConfirmDialog({
                          title: t('dialog.deleteProjectTitle'),
                          message: t('topBar.deleteProjectConfirm', {
                            name: p.name,
                            count: p.screenCount,
                          }),
                          confirmLabel: t('common.delete'),
                          tone: 'danger',
                        });
                        if (ok) {
                          await deleteProjectById(p.id);
                        }
                      })();
                    }}
                    className="p-1.5 mr-1 rounded text-zinc-500 hover:text-red-400 hover:bg-red-500/15 transition cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
            <div className="mt-2 pt-2 border-t border-zinc-700/80 space-y-1.5">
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

      {/* Right: Device & CanvasScaler + Language + Unity Sync + Export */}
      <div className="flex items-center gap-1.5 relative shrink-0">
        {/* Device Resolution Selector */}
        <div className="flex items-center bg-zinc-900 border border-zinc-700/80 rounded-lg px-1.5 py-1 gap-1">
          <Smartphone className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
          <select
            value={project.activeDevicePresetId}
            onChange={(e) => setActiveDevicePreset(e.target.value)}
            className="bg-transparent text-xs text-zinc-200 max-w-[140px] focus:outline-none cursor-pointer"
          >
            {project.devicePresets.map((d) => {
              const presetKey = LOCALIZED_DEVICE_PRESET_KEYS[d.id];
              return (
                <option key={d.id} value={d.id} className="bg-zinc-900">
                  {presetKey ? t(presetKey) : d.name}
                </option>
              );
            })}
          </select>
          {advancedMode && (
            <button
              onClick={() => setScalerMenuOpen((v) => !v)}
              title={t('topBar.configureCanvasTooltip')}
              className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-600/25 hover:bg-indigo-600/40 border border-indigo-400/40 text-indigo-200 font-medium cursor-pointer whitespace-nowrap"
            >
              {project.canvasConfig.referenceResolution.x}×
              {project.canvasConfig.referenceResolution.y}
            </button>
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
              config={project.canvasConfig}
              onChange={updateCanvasConfig}
            />
          </div>
        )}

        {/* Desktop Auto-Update Status Badge */}
        <UpdateStatusBadge />

        {/* Language Switcher (EN / PT / ES) */}
        <div
          title={t('app.languageTooltip')}
          className="flex items-center bg-zinc-900 border border-zinc-700/80 rounded-lg px-1.5 py-1 gap-1"
        >
          <Globe className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
          <select
            aria-label={t('app.language')}
            data-testid="locale-selector"
            value={locale}
            onChange={(e) => setLocale(e.target.value as SupportedLocale)}
            className="bg-transparent text-xs text-zinc-200 font-medium focus:outline-none cursor-pointer"
          >
            {SUPPORTED_LOCALES.map((code) => (
              <option key={code} value={code} className="bg-zinc-900">
                {LOCALE_METADATA[code].shortLabel} — {LOCALE_METADATA[code].nativeName}
              </option>
            ))}
          </select>
        </div>

        {/* Advanced Mode Toggle (Unlocks Unity Layouts, Canvas & CanvasScaler, Sub-Canvas Override Sorting) */}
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
          className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white shadow cursor-pointer whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5" />
          <span>{t('topBar.export')}</span>
        </button>
      </div>
    </header>
  );
};
