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
  Grid,
  Hand,
  Image as ImageIcon,
  ImagePlus,
  Layers,
  LayoutGrid,
  ListChecks,
  MousePointer2,
  Play,
  Plus,
  Redo2,
  RefreshCw,
  Rows3,
  ScrollText,
  SlidersHorizontal,
  Smartphone,
  Square,
  SquareStack,
  TextCursorInput,
  Trash2,
  Type,
  Undo2,
  Wrench,
} from 'lucide-react';
import { CanvasTool, useStudioStore, WorkspaceMode } from '../../store/useStudioStore';
import { CanvasSettingsFields } from '../inspector/CanvasSettingsFields';

const CREATION_TOOLS: {
  id: CanvasTool;
  label: string;
  shortcut?: string;
  advancedOnly?: boolean;
  icon: React.FC<{ className?: string }>;
}[] = [
  { id: 'select', label: 'Select', shortcut: 'V', icon: MousePointer2 },
  { id: 'hand', label: 'Pan', shortcut: 'H', icon: Hand },
  { id: 'Empty', label: 'Empty GO', shortcut: 'F', icon: Square },
  { id: 'Image', label: 'Image', shortcut: 'R', icon: ImageIcon },
  { id: 'RawImage', label: 'Raw Image', icon: ImagePlus },
  { id: 'TMP_Text', label: 'Text (TMP)', shortcut: 'T', icon: Type },
  { id: 'Button', label: 'Button', shortcut: 'B', icon: Box },
  { id: 'Toggle', label: 'Toggle', icon: CheckSquare },
  { id: 'ToggleGroup', label: 'Toggle Group', icon: ListChecks },
  { id: 'Slider', label: 'Slider', icon: SlidersHorizontal },
  { id: 'TMP_InputField', label: 'Input Field', icon: TextCursorInput },
  { id: 'TMP_Dropdown', label: 'Dropdown (TMP)', icon: ChevronDownSquare },
  { id: 'ScrollRect', label: 'Scroll View', icon: ScrollText },
  { id: 'Mask', label: 'Mask', icon: Crop },
  {
    id: 'Canvas',
    label: 'Sub-Canvas (Override Sorting)',
    advancedOnly: true,
    icon: SquareStack,
  },
  {
    id: 'HorizontalLayout',
    label: 'Horizontal Layout Group',
    advancedOnly: true,
    icon: Columns3,
  },
  {
    id: 'VerticalLayout',
    label: 'Vertical Layout Group',
    advancedOnly: true,
    icon: Rows3,
  },
  {
    id: 'GridLayout',
    label: 'Grid Layout Group',
    advancedOnly: true,
    icon: LayoutGrid,
  },
];

export const TopBar: React.FC = () => {
  const project = useStudioStore((s) => s.project);
  const mode = useStudioStore((s) => s.mode);
  const advancedMode = useStudioStore((s) => s.advancedMode);
  const activeTool = useStudioStore((s) => s.activeTool);
  const showAnchors = useStudioStore((s) => s.showAnchors);
  const showGrid = useStudioStore((s) => s.showGrid);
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
  const undo = useStudioStore((s) => s.undo);
  const redo = useStudioStore((s) => s.redo);
  const setActiveDevicePreset = useStudioStore((s) => s.setActiveDevicePreset);
  const updateCanvasConfig = useStudioStore((s) => s.updateCanvasConfig);
  const setUnitySyncModalOpen = useStudioStore((s) => s.setUnitySyncModalOpen);
  const setExportModalOpen = useStudioStore((s) => s.setExportModalOpen);
  const setWorkspaceModalOpen = useStudioStore((s) => s.setWorkspaceModalOpen);
  const createNewProject = useStudioStore((s) => s.createNewProject);
  const openProjectById = useStudioStore((s) => s.openProjectById);
  const deleteProjectById = useStudioStore((s) => s.deleteProjectById);

  const [projectsMenuOpen, setProjectsMenuOpen] = useState(false);
  const [scalerMenuOpen, setScalerMenuOpen] = useState(false);

  const handleNewProject = () => {
    const name = window.prompt('New Project Name:', 'New Feature UI');
    if (name) void createNewProject(name);
    setProjectsMenuOpen(false);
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
            ? 'Saved'
            : saveStatus === 'saving'
              ? 'Saving...'
              : 'Local IDB'}
        </span>

        {projectsMenuOpen && (
          <div className="absolute left-0 top-10 w-72 bg-[#22242c] border border-zinc-700 rounded-lg shadow-2xl p-2 z-50">
            <div className="flex items-center justify-between px-2 py-1 mb-1">
              <span className="text-[11px] font-semibold text-zinc-400 uppercase">
                Projects
              </span>
              <button
                onClick={handleNewProject}
                className="flex items-center gap-1 text-[11px] text-blue-400 hover:text-blue-300 cursor-pointer"
              >
                <Plus className="w-3 h-3" /> New
              </button>
            </div>
            {projectList.length === 0 ? (
              <div className="px-2 py-2 text-xs text-zinc-400">
                Current: {project.name}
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
                      {p.screenCount} scr
                    </span>
                  </button>
                  <button
                    type="button"
                    data-testid={`delete-project-${p.id}`}
                    title={`Delete "${p.name}"`}
                    onClick={(e) => {
                      e.stopPropagation();
                      const ok = window.confirm(
                        `Delete project "${p.name}" (${p.screenCount} screen(s))?\nThis permanently removes its folder from disk.`
                      );
                      if (ok) {
                        void deleteProjectById(p.id);
                      }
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
                  Features Root Folder
                </div>
                <div
                  className="text-[10px] text-zinc-300 font-mono truncate mt-0.5"
                  title={workspaceRootPath ?? 'Not configured'}
                >
                  {workspaceRootPath ?? 'Not configured'}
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
                Change Root Folder...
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
              { id: 'design', label: 'Design', icon: Layers },
              { id: 'flow', label: 'Flow', icon: GitBranch },
              { id: 'play', label: 'Play', icon: Play },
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
            {CREATION_TOOLS.filter((t) => !t.advancedOnly || advancedMode).map((t) => {
              const Icon = t.icon;
              const isSelected = activeTool === t.id;
              return (
                <button
                  key={t.id}
                  draggable={t.id !== 'select' && t.id !== 'hand'}
                  onDragStart={(e) => {
                    if (t.id !== 'select' && t.id !== 'hand') {
                      e.dataTransfer.setData(
                        'application/x-uistudio-asset',
                        JSON.stringify({ kind: 'widget', id: t.id })
                      );
                    }
                  }}
                  onClick={() => setActiveTool(t.id)}
                  title={`${t.label}${t.shortcut ? ` (${t.shortcut})` : ''} — Click canvas or drag`}
                  className={`p-1.5 rounded transition cursor-pointer ${
                    isSelected
                      ? 'bg-blue-600 text-white'
                      : t.advancedOnly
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
              title="Undo (Ctrl+Z)"
              className="p-1.5 rounded text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={redo}
              disabled={futureLen === 0}
              title="Redo (Ctrl+Shift+Z)"
              className="p-1.5 rounded text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
            <div className="w-px h-4 bg-zinc-700 mx-1" />
            <button
              onClick={() => setShowAnchors(!showAnchors)}
              title="Toggle Unity Anchor Pins"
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
              title="Toggle Stage Grid"
              className={`p-1.5 rounded cursor-pointer ${
                showGrid
                  ? 'bg-zinc-700/70 text-zinc-200'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              <Grid className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Right: Device & CanvasScaler + Unity Sync + Export */}
      <div className="flex items-center gap-1.5 relative shrink-0">
        {/* Device Resolution Selector */}
        <div className="flex items-center bg-zinc-900 border border-zinc-700/80 rounded-lg px-1.5 py-1 gap-1">
          <Smartphone className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
          <select
            value={project.activeDevicePresetId}
            onChange={(e) => setActiveDevicePreset(e.target.value)}
            className="bg-transparent text-xs text-zinc-200 max-w-[140px] focus:outline-none cursor-pointer"
          >
            {project.devicePresets.map((d) => (
              <option key={d.id} value={d.id} className="bg-zinc-900">
                {d.name}
              </option>
            ))}
          </select>
          {advancedMode && (
            <button
              onClick={() => setScalerMenuOpen((v) => !v)}
              title="Configure Canvas, CanvasScaler & Reference Resolution (Advanced Mode)"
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
                Canvas &amp; CanvasScaler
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

        {/* Advanced Mode Toggle (Unlocks Unity Layouts, Canvas & CanvasScaler, Sub-Canvas Override Sorting) */}
        <button
          onClick={() => {
            const next = !advancedMode;
            setAdvancedMode(next);
            if (!next) setScalerMenuOpen(false);
          }}
          title="Advanced Mode: unlock Canvas & CanvasScaler properties, Sub-Canvas Override Sorting, and Unity Layout components"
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
          <span>Advanced</span>
        </button>

        {/* Unified Sync Unity Button */}
        <button
          onClick={() => setUnitySyncModalOpen(true)}
          title={
            activeUnitySyncJob?.status === 'running'
              ? `Syncing with Unity (${activeUnitySyncJob.progress}%): ${activeUnitySyncJob.stageLabel}`
              : activeUnitySyncJob?.status === 'awaiting-action'
                ? 'Unity Sync needs your confirmation'
                : 'Sync with Unity Project'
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
              ? `Syncing ${activeUnitySyncJob.progress}%`
              : activeUnitySyncJob?.status === 'awaiting-action'
                ? 'Sync Action'
                : 'Sync'}
          </span>
        </button>

        {/* Export Button */}
        <button
          onClick={() => setExportModalOpen(true)}
          className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white shadow cursor-pointer whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export</span>
        </button>
      </div>
    </header>
  );
};
