import React, { useMemo, useState } from 'react';
import {
  isAdvancedComponent,
  isLayoutGroupComponent,
  UIComponentType,
} from '@unity-ui-studio/schema';
import { computeCanvasMetrics } from '@unity-ui-studio/layout-engine';
import {
  getScreenVariantView,
  useStudioStore,
} from '../../store/useStudioStore';
import { RectTransformInspector } from './RectTransformInspector';
import { ComponentInspectorCard } from './ComponentInspectors';
import { CanvasSettingsFields } from './CanvasSettingsFields';
import { hexToRgba, rgbaToHex } from '../../utils/color';
import {
  getCachedExpandedTree,
  getCachedResolvedLayout,
} from '../../utils/layoutCache';
import {
  AlertTriangle,
  Box,
  ChevronDown,
  ChevronRight,
  GitBranch,
  Package,
  Pencil,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Unlink,
  Upload,
} from 'lucide-react';

const ADDABLE_COMPONENTS: {
  type: UIComponentType;
  category: string;
  desc: string;
  advancedOnly?: boolean;
}[] = [
  { type: 'Image', category: 'Visuals', desc: 'Sprite, 9-Sliced, Tiled, or Filled' },
  { type: 'RawImage', category: 'Visuals', desc: 'Raw Texture2D with UV Rect crop/tiling' },
  { type: 'TMP_Text', category: 'Visuals', desc: 'TextMeshPro text label' },
  {
    type: 'CanvasRenderer',
    category: 'Visuals',
    desc: 'Renders UI Graphic meshes & Cull Transparent Mesh',
  },
  { type: 'Button', category: 'Interactive', desc: 'Clickable button with Screen Transition' },
  { type: 'Toggle', category: 'Interactive', desc: 'On/Off checkbox or switch' },
  { type: 'ToggleGroup', category: 'Interactive', desc: 'Radio group for mutually exclusive Toggles' },
  { type: 'Slider', category: 'Interactive', desc: 'Draggable numeric slider' },
  { type: 'TMP_InputField', category: 'Interactive', desc: 'Editable text input' },
  { type: 'TMP_Dropdown', category: 'Interactive', desc: 'Selectable dropdown menu (TextMeshPro)' },
  { type: 'ScrollRect', category: 'Interactive', desc: 'Scrollable viewport' },
  { type: 'RectMask2D', category: 'Masking & Groups', desc: 'Fast rectangular clip mask' },
  { type: 'Mask', category: 'Masking & Groups', desc: 'Graphic stencil mask' },
  { type: 'CanvasGroup', category: 'Masking & Groups', desc: 'Group alpha & raycast control' },
  {
    type: 'Canvas',
    category: 'Sorting & Canvas',
    desc: 'Nested sub-Canvas with Override Sorting & Sort Order',
    advancedOnly: true,
  },
  {
    type: 'GraphicRaycaster',
    category: 'Sorting & Canvas',
    desc: 'Raycaster required for pointer clicks on an override Canvas',
    advancedOnly: true,
  },
  {
    type: 'HorizontalLayoutGroup',
    category: 'Unity Layout',
    desc: 'Arrange child elements side by side horizontally',
    advancedOnly: true,
  },
  {
    type: 'VerticalLayoutGroup',
    category: 'Unity Layout',
    desc: 'Stack child elements vertically top-to-bottom',
    advancedOnly: true,
  },
  {
    type: 'GridLayoutGroup',
    category: 'Unity Layout',
    desc: 'Place child elements in uniform grid cells',
    advancedOnly: true,
  },
  {
    type: 'LayoutElement',
    category: 'Unity Layout',
    desc: 'Override min/preferred/flexible size or ignore layout',
    advancedOnly: true,
  },
  {
    type: 'ContentSizeFitter',
    category: 'Unity Layout',
    desc: 'Resize RectTransform to fit its content size (TMP_Text, Image, LayoutGroup)',
  },
  {
    type: 'AspectRatioFitter',
    category: 'Unity Layout',
    desc: 'Enforce fixed aspect ratio or fit/envelope parent',
    advancedOnly: true,
  },
];

export const RightInspector: React.FC = () => {
  const project = useStudioStore((s) => s.project);
  const advancedMode = useStudioStore((s) => s.advancedMode);
  const rightPanelWidth = useStudioStore((s) => s.rightPanelWidth);
  const activeScreenId = useStudioStore((s) => s.activeScreenId);
  const activeAlternativeId = useStudioStore((s) => s.activeAlternativeId);
  const editingPrefabId = useStudioStore((s) => s.editingPrefabId);
  const selectedNodeIds = useStudioStore((s) => s.selectedNodeIds);

  const updateNodeMeta = useStudioStore((s) => s.updateNodeMeta);
  const addComponentToNode = useStudioStore((s) => s.addComponentToNode);
  const groupNodeAsPrefab = useStudioStore((s) => s.groupNodeAsPrefab);
  const openPrefabForEditing = useStudioStore((s) => s.openPrefabForEditing);
  const unpackPrefabInstance = useStudioStore((s) => s.unpackPrefabInstance);
  const revertAllPrefabOverrides = useStudioStore(
    (s) => s.revertAllPrefabOverrides
  );
  const applyPrefabOverridesToSource = useStudioStore(
    (s) => s.applyPrefabOverridesToSource
  );
  const updatePopupOptions = useStudioStore((s) => s.updatePopupOptions);
  const updateCanvasConfig = useStudioStore((s) => s.updateCanvasConfig);
  const setScreenUnityPrefabLinkMode = useStudioStore(
    (s) => s.setScreenUnityPrefabLinkMode
  );
  const unlinkScreenFromUnityPrefab = useStudioStore(
    (s) => s.unlinkScreenFromUnityPrefab
  );

  const [addCompOpen, setAddCompOpen] = useState(false);
  const [compSearch, setCompSearch] = useState('');
  const [canvasPanelOpen, setCanvasPanelOpen] = useState(true);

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
  const activePopupOptions = activeScreenView?.popupOptions;

  const activePreset =
    project.devicePresets.find((p) => p.id === project.activeDevicePresetId) ??
    project.devicePresets[0];

  const { expanded, layout } = useMemo(() => {
    if (!editableRootId || !editableSourceNodes) {
      return { expanded: null, layout: {} };
    }
    const metrics = computeCanvasMetrics(
      project.canvasConfig,
      { x: activePreset.width, y: activePreset.height },
      activePreset.dpi
    );
    const exp = getCachedExpandedTree(
      editableRootId,
      editableSourceNodes,
      project.prefabs
    );
    const lay = getCachedResolvedLayout(
      editableRootId,
      exp.nodes,
      metrics.canvasWidth,
      metrics.canvasHeight,
      metrics.referencePixelsPerUnit,
      project.assets.sprites,
      project.assets.fonts
    );
    return { expanded: exp, layout: lay };
  }, [
    editableRootId,
    editableSourceNodes,
    project.prefabs,
    project.canvasConfig,
    project.assets.sprites,
    project.assets.fonts,
    activePreset,
  ]);

  const selectedId = selectedNodeIds[0] ?? editableRootId;
  const selectedNode = selectedId && expanded ? expanded.nodes[selectedId] : null;
  const ownership =
    selectedId && expanded ? expanded.instanceOwnership[selectedId] : undefined;
  const ownerInstanceNode = ownership
    ? editableSourceNodes?.[ownership.instanceRootId]
    : undefined;
  const ownerPrefab = ownership ? project.prefabs[ownership.prefabId] : undefined;
  const overridesCount =
    ownerInstanceNode?.prefabInstance?.overrides.length ?? 0;

  const lockedFullScreen =
    !editingPrefab &&
    activeScreen?.kind === 'screen' &&
    !activeScreen?.unityPrefabLink &&
    selectedId === editableRootId;

  const isPopupRoot =
    !editingPrefab &&
    activeScreen?.kind === 'popup' &&
    selectedId === editableRootId;

  if (!selectedNode || !selectedId || !expanded) {
    return (
      <aside
        style={{ width: `${rightPanelWidth}px` }}
        className="bg-[#1c1d23] p-4 text-xs text-zinc-500 shrink-0"
      >
        Select a GameObject to inspect its RectTransform and Unity Components.
      </aside>
    );
  }

  const attachedTypes = new Set(selectedNode.components.map((c) => c.type));
  const hasAnyLayoutGroup = selectedNode.components.some((c) =>
    isLayoutGroupComponent(c.type)
  );
  const filteredAddables = ADDABLE_COMPONENTS.filter(
    (item) =>
      (!item.advancedOnly || advancedMode) &&
      !attachedTypes.has(item.type) &&
      !(hasAnyLayoutGroup && isLayoutGroupComponent(item.type)) &&
      (item.type.toLowerCase().includes(compSearch.toLowerCase()) ||
        item.desc.toLowerCase().includes(compSearch.toLowerCase()))
  );

  const visibleComponents = selectedNode.components.filter(
    (comp) =>
      advancedMode ||
      comp.type === 'ContentSizeFitter' ||
      !isAdvancedComponent(comp.type)
  );
  const preservedData = selectedNode.unityPreservedData;
  const preservedCustomCount = preservedData?.customComponents?.length ?? 0;
  const preservedEventCount = preservedData?.unityEvents?.length ?? 0;
  const hasPreservedInfo =
    preservedCustomCount > 0 ||
    preservedEventCount > 0 ||
    (preservedData?.tag && preservedData.tag !== 'Untagged') ||
    (preservedData?.layer !== undefined && preservedData.layer !== 5);

  return (
    <aside
      style={{ width: `${rightPanelWidth}px` }}
      className="bg-[#1c1d23] flex flex-col shrink-0 overflow-hidden"
    >
      {/* GameObject Header */}
      <div className="p-3 border-b border-zinc-800 space-y-2">
        <div className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={selectedNode.active}
            onChange={(e) =>
              updateNodeMeta(selectedId, { active: e.target.checked })
            }
            title="GameObject Active (m_IsActive)"
            className="accent-blue-500"
          />
          <input
            type="text"
            value={selectedNode.name}
            onChange={(e) =>
              updateNodeMeta(selectedId, { name: e.target.value })
            }
            className="flex-1 bg-zinc-900 border border-zinc-700/80 rounded px-2 py-1 text-xs font-semibold text-zinc-100 focus:outline-none focus:border-blue-500"
          />
          {!ownership && selectedId !== editableRootId && (
            <button
              onClick={() => groupNodeAsPrefab(selectedId)}
              title="Group as Reusable Template"
              className="p-1.5 rounded bg-purple-600/20 hover:bg-purple-600/35 text-purple-300 cursor-pointer"
            >
              <Package className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Template Instance Bar */}
        {ownership && ownerPrefab && (
          <div className="p-2 rounded-lg bg-purple-950/50 border border-purple-500/35 space-y-1.5 text-[11px]">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-purple-200 font-medium truncate">
                <Box className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                Template: {ownerPrefab.name}
              </span>
              {overridesCount > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-purple-600/40 text-purple-100 text-[10px] font-semibold">
                  {overridesCount} override{overridesCount > 1 ? 's' : ''}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1 flex-wrap">
              <button
                onClick={() => openPrefabForEditing(ownerPrefab.id)}
                className="flex items-center gap-1 px-2 py-0.5 rounded bg-purple-600/30 hover:bg-purple-600/50 text-purple-100 cursor-pointer"
              >
                <Pencil className="w-3 h-3" /> Edit Source
              </button>
              {overridesCount > 0 && (
                <>
                  <button
                    onClick={() =>
                      applyPrefabOverridesToSource(ownership.instanceRootId)
                    }
                    className="flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
                  >
                    <Upload className="w-3 h-3" /> Apply
                  </button>
                  <button
                    onClick={() =>
                      revertAllPrefabOverrides(ownership.instanceRootId)
                    }
                    className="flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" /> Revert
                  </button>
                </>
              )}
              <button
                onClick={() => unpackPrefabInstance(ownership.instanceRootId)}
                className="flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 cursor-pointer"
              >
                <Unlink className="w-3 h-3" /> Unpack
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Scrollable Inspector Body */}
      <div className="flex-1 overflow-y-auto">
        {/* Unity Prefab Link Inspector Card */}
        {!editingPrefab && activeScreen?.unityPrefabLink && (
          <div
            className={`border-b border-zinc-800 p-3 space-y-2 text-[11px] ${
              activeScreen.unityPrefabLink.mode === 'direct'
                ? 'bg-red-950/35'
                : 'bg-cyan-950/25'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className={`flex items-center gap-1.5 font-semibold uppercase text-[10px] ${
                  activeScreen.unityPrefabLink.mode === 'direct'
                    ? 'text-red-300'
                    : 'text-cyan-300'
                }`}
              >
                {activeScreen.unityPrefabLink.mode === 'direct' ? (
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <GitBranch className="w-3.5 h-3.5 shrink-0" />
                )}
                {activeScreen.unityPrefabLink.mode === 'direct'
                  ? 'Unity Prefab Direto'
                  : 'Unity Prefab Variant'}
              </span>
              <span className="text-[9px] font-mono text-zinc-400">
                {Object.keys(activeScreen.unityPrefabLink.originalNodeMap).length}{' '}
                orig objs
              </span>
            </div>
            <div className="font-mono text-[10px] text-zinc-300 space-y-0.5 break-all bg-black/25 p-1.5 rounded border border-zinc-800">
              <div>
                {activeScreen.unityPrefabLink.unityAssetPath ??
                  activeScreen.unityPrefabLink.sourcePrefabName}
              </div>
              <div className="text-zinc-500">
                GUID: {activeScreen.unityPrefabLink.unityPrefabGuid}
              </div>
            </div>
            <p className="text-[10px] text-zinc-300/90 leading-snug">
              {activeScreen.unityPrefabLink.mode === 'direct'
                ? 'Exportar esta feature alterará diretamente o prefab original na Unity, mantendo a GUID.'
                : 'Exportar esta feature gerará um Prefab Variant na pasta da Feature herdando da GUID original (sem alterar o original).'}
            </p>
            <div className="flex items-center gap-1.5 flex-wrap">
              {activeScreen.unityPrefabLink.mode === 'direct' ? (
                <button
                  type="button"
                  onClick={() =>
                    setScreenUnityPrefabLinkMode(activeScreen.id, 'variant')
                  }
                  className="flex items-center gap-1 px-2 py-1 rounded bg-cyan-700/40 hover:bg-cyan-600/50 text-cyan-100 text-[10px] font-medium cursor-pointer"
                >
                  <GitBranch className="w-3 h-3" /> Mudar para Variant
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    if (
                      window.confirm(
                        `ATENÇÃO: Mudar "${activeScreen.name}" para Prefab Direto fará com que exportar esta feature MODIFIQUE diretamente o prefab original "${activeScreen.unityPrefabLink?.unityAssetPath ?? activeScreen.unityPrefabLink?.sourcePrefabName}" (GUID: ${activeScreen.unityPrefabLink?.unityPrefabGuid}) na Unity.\n\nDeseja continuar?`
                      )
                    ) {
                      setScreenUnityPrefabLinkMode(activeScreen.id, 'direct');
                    }
                  }}
                  className="flex items-center gap-1 px-2 py-1 rounded bg-red-700/40 hover:bg-red-600/50 text-red-100 text-[10px] font-medium cursor-pointer"
                >
                  <AlertTriangle className="w-3 h-3" /> Mudar para Direto
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  if (
                    window.confirm(
                      `Desvincular "${activeScreen.name}" do prefab da Unity? Ela se tornará uma tela independente e não afetará mais o prefab original.`
                    )
                  ) {
                    unlinkScreenFromUnityPrefab(activeScreen.id);
                  }
                }}
                className="flex items-center gap-1 px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-[10px] cursor-pointer"
              >
                <Unlink className="w-3 h-3" /> Desvincular
              </button>
            </div>
          </div>
        )}

        {/* Root Canvas & CanvasScaler Settings (Advanced Mode only) */}
        {advancedMode && (
          <div className="border-b border-zinc-800 bg-indigo-950/15">
            <button
              type="button"
              onClick={() => setCanvasPanelOpen((v) => !v)}
              className="w-full px-3 py-2 flex items-center justify-between text-[11px] font-semibold text-indigo-300 hover:bg-indigo-950/30 cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                {canvasPanelOpen ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
                <Sliders className="w-3 h-3" />
                Canvas &amp; CanvasScaler
              </span>
              <span className="text-[10px] font-mono text-indigo-300/80">
                {project.canvasConfig.referenceResolution.x}×
                {project.canvasConfig.referenceResolution.y}
              </span>
            </button>
            {canvasPanelOpen && (
              <div className="px-3 pb-3">
                <CanvasSettingsFields
                  config={project.canvasConfig}
                  onChange={updateCanvasConfig}
                />
              </div>
            )}
          </div>
        )}

        {/* Popup Overlay Settings when Popup root is selected */}
        {isPopupRoot && activeScreen && activePopupOptions && (
          <div className="border-b border-zinc-800 p-3 bg-amber-950/20 space-y-2 text-xs">
            <div className="text-[11px] font-semibold uppercase text-amber-300">
              Popup Overlay Settings
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-zinc-400">Backdrop Dim</span>
              <div className="flex items-center gap-1.5">
                <input
                  type="color"
                  value={rgbaToHex(activePopupOptions.backdropColor)}
                  onChange={(e) =>
                    updatePopupOptions(activeScreen.id, {
                      backdropColor: hexToRgba(
                        e.target.value,
                        activePopupOptions.backdropColor.a
                      ),
                    })
                  }
                  className="w-6 h-6 rounded border border-zinc-700 cursor-pointer"
                />
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={activePopupOptions.backdropColor.a}
                  onChange={(e) =>
                    updatePopupOptions(activeScreen.id, {
                      backdropColor: {
                        ...activePopupOptions.backdropColor,
                        a: Number(e.target.value),
                      },
                    })
                  }
                  className="w-16 accent-amber-400"
                />
              </div>
            </div>
            <label className="flex items-center justify-between">
              <span className="text-[11px] text-zinc-400">
                Close on Backdrop Tap
              </span>
              <input
                type="checkbox"
                checked={activePopupOptions.closeOnBackdropClick}
                onChange={(e) =>
                  updatePopupOptions(activeScreen.id, {
                    closeOnBackdropClick: e.target.checked,
                  })
                }
                className="accent-amber-400"
              />
            </label>
          </div>
        )}

        {/* RectTransform */}
        <RectTransformInspector
          nodeId={selectedId}
          rt={selectedNode.rectTransform}
          computed={layout[selectedId]}
          lockedFullScreen={lockedFullScreen}
          drivenBy={layout[selectedId]?.drivenBy}
          advancedMode={advancedMode}
        />

        {/* Attached Unity Components (Advanced components hidden unless Advanced Mode is ON) */}
        {visibleComponents.map((comp) => (
          <ComponentInspectorCard
            key={comp.type}
            nodeId={selectedId}
            component={comp}
            allNodes={expanded.nodes}
            computed={layout[selectedId]}
            canRemove={!ownership}
          />
        ))}

        {/* Preserved Unity Round-Trip Metadata (read-only indicator) */}
        {hasPreservedInfo && preservedData && (
          <div className="border-b border-zinc-800 p-3 bg-emerald-950/15 space-y-1.5 text-[11px]">
            <div className="flex items-center gap-1.5 text-emerald-300 font-semibold">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              Preserved Unity Data (Lossless Round-Trip)
            </div>
            {(preservedData.tag || preservedData.layer !== undefined) && (
              <div className="text-[10px] text-zinc-400 font-mono">
                {preservedData.tag ? `Tag: ${preservedData.tag}` : ''}
                {preservedData.tag && preservedData.layer !== undefined ? ' · ' : ''}
                {preservedData.layer !== undefined ? `Layer: ${preservedData.layer}` : ''}
              </div>
            )}
            {preservedCustomCount > 0 && (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {preservedData.customComponents!.map((c, idx) => (
                  <span
                    key={`${c.shortName}-${idx}`}
                    className="px-1.5 py-0.5 rounded bg-emerald-900/40 border border-emerald-500/30 text-[10px] text-emerald-200 font-mono"
                    title={c.typeName}
                  >
                    {c.shortName}
                  </span>
                ))}
              </div>
            )}
            {preservedEventCount > 0 && (
              <div className="text-[10px] text-emerald-300/80">
                {preservedEventCount} persistent UnityEvent binding
                {preservedEventCount > 1 ? 's' : ''} preserved
              </div>
            )}
          </div>
        )}

        {/* Unity-style + Add Component Selector */}
        {!ownership && (
          <div className="p-3 relative">
            <button
              onClick={() => setAddCompOpen((v) => !v)}
              className="w-full py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-semibold text-zinc-100 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-blue-400" />
              Add Component
            </button>

            {addCompOpen && (
              <div className="mt-2 rounded-xl bg-[#22242c] border border-zinc-700 shadow-2xl p-2 space-y-1.5">
                <input
                  type="text"
                  autoFocus
                  placeholder="Search Unity UI component..."
                  value={compSearch}
                  onChange={(e) => setCompSearch(e.target.value)}
                  className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-xs text-zinc-100 focus:outline-none focus:border-blue-500"
                />
                <div className="max-h-56 overflow-y-auto space-y-0.5">
                  {filteredAddables.map((item) => (
                    <button
                      key={item.type}
                      onClick={() => {
                        addComponentToNode(selectedId, item.type);
                        setAddCompOpen(false);
                        setCompSearch('');
                      }}
                      className="w-full text-left px-2 py-1.5 rounded hover:bg-blue-600/25 flex flex-col cursor-pointer"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-zinc-100">
                          {item.type}
                        </span>
                        <span className="text-[9px] text-zinc-500">
                          {item.category}
                        </span>
                      </div>
                      <span className="text-[10px] text-zinc-400">
                        {item.desc}
                      </span>
                    </button>
                  ))}
                  {filteredAddables.length === 0 && (
                    <div className="text-[11px] text-zinc-500 p-2 text-center">
                      {advancedMode
                        ? 'No matching components.'
                        : 'No matching components. Enable Advanced Mode in the top bar for Canvas & Unity Layouts.'}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
