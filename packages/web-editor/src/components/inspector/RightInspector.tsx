import React, { useMemo, useState } from 'react';
import {
  isAdvancedComponent,
  isLayoutGroupComponent,
  UIComponentType,
} from '@unity-ui-studio/schema';
import { computeCanvasMetrics } from '@unity-ui-studio/layout-engine';
import {
  getEditorVisibilityViewKey,
  getScreenVariantView,
  useStudioStore,
} from '../../store/useStudioStore';
import { detectNodeSpecialFx } from '../../utils/specialFx';
import { openConfirmDialog } from '../../store/useDialogStore';
import { RectTransformInspector } from './RectTransformInspector';
import { ComponentInspectorCard } from './ComponentInspectors';
import { CanvasSettingsFields } from './CanvasSettingsFields';
import { InspectorCommentsSection } from './InspectorCommentsSection';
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
  Eye,
  EyeOff,
  GitBranch,
  Package,
  Pencil,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Sparkles,
  Unlink,
  Upload,
} from 'lucide-react';
import { type TranslationKey, useI18n } from '../../i18n';

const ADDABLE_COMPONENTS: {
  type: UIComponentType;
  categoryKey: TranslationKey;
  descKey: TranslationKey;
  advancedOnly?: boolean;
}[] = [
  { type: 'Image', categoryKey: 'inspector.compCategory.visuals', descKey: 'inspector.compDesc.Image' },
  { type: 'RawImage', categoryKey: 'inspector.compCategory.visuals', descKey: 'inspector.compDesc.RawImage' },
  { type: 'TMP_Text', categoryKey: 'inspector.compCategory.visuals', descKey: 'inspector.compDesc.TMP_Text' },
  {
    type: 'CanvasRenderer',
    categoryKey: 'inspector.compCategory.visuals',
    descKey: 'inspector.compDesc.CanvasRenderer',
  },
  { type: 'Button', categoryKey: 'inspector.compCategory.interactive', descKey: 'inspector.compDesc.Button' },
  { type: 'Toggle', categoryKey: 'inspector.compCategory.interactive', descKey: 'inspector.compDesc.Toggle' },
  { type: 'ToggleGroup', categoryKey: 'inspector.compCategory.interactive', descKey: 'inspector.compDesc.ToggleGroup' },
  { type: 'Slider', categoryKey: 'inspector.compCategory.interactive', descKey: 'inspector.compDesc.Slider' },
  { type: 'TMP_InputField', categoryKey: 'inspector.compCategory.interactive', descKey: 'inspector.compDesc.TMP_InputField' },
  { type: 'TMP_Dropdown', categoryKey: 'inspector.compCategory.interactive', descKey: 'inspector.compDesc.TMP_Dropdown' },
  { type: 'ScrollRect', categoryKey: 'inspector.compCategory.interactive', descKey: 'inspector.compDesc.ScrollRect' },
  { type: 'RectMask2D', categoryKey: 'inspector.compCategory.masking', descKey: 'inspector.compDesc.RectMask2D' },
  { type: 'Mask', categoryKey: 'inspector.compCategory.masking', descKey: 'inspector.compDesc.Mask' },
  { type: 'SoftMask', categoryKey: 'inspector.compCategory.masking', descKey: 'inspector.compDesc.SoftMask' },
  { type: 'SoftMaskable', categoryKey: 'inspector.compCategory.masking', descKey: 'inspector.compDesc.SoftMaskable' },
  { type: 'MaskingShape', categoryKey: 'inspector.compCategory.masking', descKey: 'inspector.compDesc.MaskingShape' },
  { type: 'CanvasGroup', categoryKey: 'inspector.compCategory.masking', descKey: 'inspector.compDesc.CanvasGroup' },
  {
    type: 'Canvas',
    categoryKey: 'inspector.compCategory.sorting',
    descKey: 'inspector.compDesc.Canvas',
    advancedOnly: true,
  },
  {
    type: 'GraphicRaycaster',
    categoryKey: 'inspector.compCategory.sorting',
    descKey: 'inspector.compDesc.GraphicRaycaster',
    advancedOnly: true,
  },
  {
    type: 'HorizontalLayoutGroup',
    categoryKey: 'inspector.compCategory.layout',
    descKey: 'inspector.compDesc.HorizontalLayoutGroup',
    advancedOnly: true,
  },
  {
    type: 'VerticalLayoutGroup',
    categoryKey: 'inspector.compCategory.layout',
    descKey: 'inspector.compDesc.VerticalLayoutGroup',
    advancedOnly: true,
  },
  {
    type: 'GridLayoutGroup',
    categoryKey: 'inspector.compCategory.layout',
    descKey: 'inspector.compDesc.GridLayoutGroup',
    advancedOnly: true,
  },
  {
    type: 'LayoutElement',
    categoryKey: 'inspector.compCategory.layout',
    descKey: 'inspector.compDesc.LayoutElement',
    advancedOnly: true,
  },
  {
    type: 'ContentSizeFitter',
    categoryKey: 'inspector.compCategory.layout',
    descKey: 'inspector.compDesc.ContentSizeFitter',
  },
  {
    type: 'AspectRatioFitter',
    categoryKey: 'inspector.compCategory.layout',
    descKey: 'inspector.compDesc.AspectRatioFitter',
    advancedOnly: true,
  },
];

export const RightInspector: React.FC = () => {
  const { t } = useI18n();
  const project = useStudioStore((s) => s.project);
  const advancedMode = useStudioStore((s) => s.advancedMode);
  const rightPanelWidth = useStudioStore((s) => s.rightPanelWidth);
  const activeScreenId = useStudioStore((s) => s.activeScreenId);
  const activeAlternativeId = useStudioStore((s) => s.activeAlternativeId);
  const editingPrefabId = useStudioStore((s) => s.editingPrefabId);
  const selectedNodeIds = useStudioStore((s) => s.selectedNodeIds);

  const updateNodeMeta = useStudioStore((s) => s.updateNodeMeta);
  const editorHiddenNodesByView = useStudioStore(
    (s) => s.editorHiddenNodesByView
  );
  const setEditorNodeHidden = useStudioStore((s) => s.setEditorNodeHidden);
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
  const revertScreenFromUnityPrefab = useStudioStore(
    (s) => s.revertScreenFromUnityPrefab
  );

  const [addCompOpen, setAddCompOpen] = useState(false);
  const [compSearch, setCompSearch] = useState('');
  const [canvasPanelOpen, setCanvasPanelOpen] = useState(true);
  const [revertingUnityPrefab, setRevertingUnityPrefab] = useState(false);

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

  const { expanded, layout, metrics } = useMemo(() => {
    const computedMetrics = computeCanvasMetrics(
      project.canvasConfig,
      { x: activePreset.width, y: activePreset.height },
      activePreset.dpi
    );
    if (!editableRootId || !editableSourceNodes) {
      return { expanded: null, layout: {}, metrics: computedMetrics };
    }
    const exp = getCachedExpandedTree(
      editableRootId,
      editableSourceNodes,
      project.prefabs
    );
    const lay = getCachedResolvedLayout(
      editableRootId,
      exp.nodes,
      computedMetrics.canvasWidth,
      computedMetrics.canvasHeight,
      computedMetrics.referencePixelsPerUnit,
      project.assets.sprites,
      project.assets.fonts,
      project.assets.tmpStyles
    );
    return { expanded: exp, layout: lay, metrics: computedMetrics };
  }, [
    editableRootId,
    editableSourceNodes,
    project.prefabs,
    project.canvasConfig,
    project.assets.sprites,
    project.assets.fonts,
    project.assets.tmpStyles,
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
        {t('inspector.emptySelection')}
      </aside>
    );
  }

  const attachedTypes = new Set(selectedNode.components.map((c) => c.type));
  const hasAnyLayoutGroup = selectedNode.components.some((c) =>
    isLayoutGroupComponent(c.type)
  );
  const hasAnyGraphicMask =
    attachedTypes.has('Mask') || attachedTypes.has('SoftMask');
  const filteredAddables = ADDABLE_COMPONENTS.filter(
    (item) =>
      (!item.advancedOnly || advancedMode) &&
      !attachedTypes.has(item.type) &&
      !(hasAnyLayoutGroup && isLayoutGroupComponent(item.type)) &&
      !(hasAnyGraphicMask && (item.type === 'Mask' || item.type === 'SoftMask')) &&
      (item.type.toLowerCase().includes(compSearch.toLowerCase()) ||
        t(item.descKey).toLowerCase().includes(compSearch.toLowerCase()))
  );

  const editorViewKey = getEditorVisibilityViewKey({
    project,
    editingPrefabId,
    activeScreenId,
    activeAlternativeId,
  });
  const isEditorHidden = Boolean(
    editorHiddenNodesByView[editorViewKey]?.[selectedId]
  );
  const specialFx = detectNodeSpecialFx(selectedNode);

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
            title={t('inspector.activeTooltip')}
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
              title={t('hierarchy.groupNodeAsTemplateTooltip')}
              className="p-1.5 rounded bg-purple-600/20 hover:bg-purple-600/35 text-purple-300 cursor-pointer"
            >
              <Package className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Editor-Only Hidden Status Banner (does not affect Unity SetActive) */}
        {isEditorHidden && (
          <div className="px-2 py-1.5 rounded-lg bg-amber-950/45 border border-amber-500/35 flex items-center justify-between gap-2 text-[11px] text-amber-200">
            <span className="inline-flex items-center gap-1.5 truncate">
              <EyeOff className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="truncate">{t('inspector.editorHiddenNotice')}</span>
            </span>
            <button
              type="button"
              onClick={() => setEditorNodeHidden(selectedId, false)}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/25 hover:bg-amber-500/40 text-amber-100 text-[10px] font-semibold shrink-0 cursor-pointer"
            >
              <Eye className="w-3 h-3" />
              {t('inspector.showInViewport')}
            </button>
          </div>
        )}

        {/* Template Instance Bar */}
        {ownership && ownerPrefab && (
          <div className="p-2 rounded-lg bg-purple-950/50 border border-purple-500/35 space-y-1.5 text-[11px]">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-purple-200 font-medium truncate">
                <Box className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                {t('inspector.templateHeader', { name: ownerPrefab.name })}
              </span>
              {overridesCount > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-purple-600/40 text-purple-100 text-[10px] font-semibold">
                  {overridesCount === 1
                    ? t('inspector.overridesSingular', { count: overridesCount })
                    : t('inspector.overridesPlural', { count: overridesCount })}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1 flex-wrap">
              <button
                onClick={() => openPrefabForEditing(ownerPrefab.id)}
                className="flex items-center gap-1 px-2 py-0.5 rounded bg-purple-600/30 hover:bg-purple-600/50 text-purple-100 cursor-pointer"
              >
                <Pencil className="w-3 h-3" /> {t('inspector.editSource')}
              </button>
              {overridesCount > 0 && (
                <>
                  <button
                    onClick={() =>
                      applyPrefabOverridesToSource(ownership.instanceRootId)
                    }
                    className="flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
                  >
                    <Upload className="w-3 h-3" /> {t('common.apply')}
                  </button>
                  <button
                    onClick={() =>
                      revertAllPrefabOverrides(ownership.instanceRootId)
                    }
                    className="flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" /> {t('common.revert')}
                  </button>
                </>
              )}
              <button
                onClick={() => unpackPrefabInstance(ownership.instanceRootId)}
                className="flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 cursor-pointer"
              >
                <Unlink className="w-3 h-3" /> {t('inspector.unpack')}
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
                  ? t('inspector.unityDirectTitle')
                  : t('inspector.unityVariantTitle')}
              </span>
              <span className="text-[9px] font-mono text-zinc-400">
                {t('inspector.origObjsCount', {
                  count: Object.keys(activeScreen.unityPrefabLink.originalNodeMap)
                    .length,
                })}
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
                ? t('inspector.unityDirectDesc')
                : t('inspector.unityVariantDesc')}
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
                  <GitBranch className="w-3 h-3" /> {t('inspector.switchToVariant')}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    void (async () => {
                      const ok = await openConfirmDialog({
                        title: t('dialog.switchToDirectTitle'),
                        message: t('inspector.switchToDirectConfirm', {
                          screenName: activeScreen.name,
                          asset:
                            activeScreen.unityPrefabLink?.unityAssetPath ??
                            activeScreen.unityPrefabLink?.sourcePrefabName ??
                            '',
                          guid: activeScreen.unityPrefabLink?.unityPrefabGuid ?? '',
                        }),
                        confirmLabel: t('inspector.switchToDirect'),
                        tone: 'danger',
                      });
                      if (ok) {
                        setScreenUnityPrefabLinkMode(activeScreen.id, 'direct');
                      }
                    })();
                  }}
                  className="flex items-center gap-1 px-2 py-1 rounded bg-red-700/40 hover:bg-red-600/50 text-red-100 text-[10px] font-medium cursor-pointer"
                >
                  <AlertTriangle className="w-3 h-3" /> {t('inspector.switchToDirect')}
                </button>
              )}
              <button
                type="button"
                data-testid="revert-unity-prefab-btn"
                disabled={revertingUnityPrefab}
                onClick={() => {
                  void (async () => {
                    const activeAlt =
                      activeAlternativeId &&
                      activeScreen.alternatives?.[activeAlternativeId]
                        ? activeScreen.alternatives[activeAlternativeId]
                        : null;
                    const targetLabel = activeAlt
                      ? `${activeScreen.name} (${activeAlt.name})`
                      : activeScreen.name;
                    const ok = await openConfirmDialog({
                      title: t('dialog.revertUnityPrefabTitle'),
                      message: t('inspector.revertUnityPrefabConfirm', {
                        screenName: targetLabel,
                        asset:
                          activeScreen.unityPrefabLink?.unityAssetPath ??
                          activeScreen.unityPrefabLink?.sourcePrefabName ??
                          '',
                      }),
                      confirmLabel: t('inspector.revertAllChanges'),
                      tone: 'warning',
                    });
                    if (!ok) return;
                    setRevertingUnityPrefab(true);
                    try {
                      await revertScreenFromUnityPrefab(
                        activeScreen.id,
                        activeAlternativeId
                      );
                    } finally {
                      setRevertingUnityPrefab(false);
                    }
                  })();
                }}
                className="flex items-center gap-1 px-2 py-1 rounded bg-amber-600/30 hover:bg-amber-600/45 disabled:opacity-50 text-amber-100 text-[10px] font-medium cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />{' '}
                {revertingUnityPrefab
                  ? t('common.working')
                  : t('inspector.revertAllChanges')}
              </button>
              <button
                type="button"
                onClick={() => {
                  void (async () => {
                    const ok = await openConfirmDialog({
                      title: t('dialog.unlinkPrefabTitle'),
                      message: t('inspector.unlinkConfirm', {
                        screenName: activeScreen.name,
                      }),
                      confirmLabel: t('inspector.unlink'),
                      tone: 'warning',
                    });
                    if (ok) {
                      unlinkScreenFromUnityPrefab(activeScreen.id);
                    }
                  })();
                }}
                className="flex items-center gap-1 px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-[10px] cursor-pointer"
              >
                <Unlink className="w-3 h-3" /> {t('inspector.unlink')}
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
                {t('topBar.canvasAndScaler')}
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
              {t('inspector.popupOverlaySettings')}
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-zinc-400">
                {t('inspector.backdropDim')}
              </span>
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
                {t('inspector.closeOnBackdropTap')}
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

        {/* Special FX / Custom Shader Notice (Unity-only; no browser shader preview) */}
        {specialFx.hasSpecialFx && (
          <div className="border-b border-zinc-800 p-3 bg-fuchsia-950/20 space-y-1.5 text-[11px]">
            <div className="flex items-center gap-1.5 text-fuchsia-300 font-semibold">
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              {t('inspector.specialFxTitle')}
            </div>
            <p className="text-[10px] text-fuchsia-200/75 leading-relaxed">
              {t('inspector.specialFxDesc')}
            </p>
            <div className="flex flex-wrap gap-1 pt-0.5">
              {specialFx.materials.map((mat) => (
                <span
                  key={`mat-${mat}`}
                  className="px-1.5 py-0.5 rounded bg-fuchsia-900/45 border border-fuchsia-500/35 text-[10px] text-fuchsia-100 font-mono"
                >
                  Shader: {mat}
                </span>
              ))}
              {specialFx.fxComponents.map((fx) => (
                <span
                  key={`fx-${fx}`}
                  className="px-1.5 py-0.5 rounded bg-purple-900/45 border border-purple-500/35 text-[10px] text-purple-100 font-mono"
                >
                  FX: {fx}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Preserved Unity Round-Trip Metadata (read-only indicator) */}
        {hasPreservedInfo && preservedData && (
          <div className="border-b border-zinc-800 p-3 bg-emerald-950/15 space-y-1.5 text-[11px]">
            <div className="flex items-center gap-1.5 text-emerald-300 font-semibold">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              {t('inspector.preservedDataTitle')}
            </div>
            {(preservedData.tag || preservedData.layer !== undefined) && (
              <div className="text-[10px] text-zinc-400 font-mono">
                {preservedData.tag
                  ? t('inspector.preservedTag', { tag: preservedData.tag })
                  : ''}
                {preservedData.tag && preservedData.layer !== undefined ? ' · ' : ''}
                {preservedData.layer !== undefined
                  ? t('inspector.preservedLayer', { layer: preservedData.layer })
                  : ''}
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
                {preservedEventCount === 1
                  ? t('inspector.preservedEventsSingular', {
                      count: preservedEventCount,
                    })
                  : t('inspector.preservedEventsPlural', {
                      count: preservedEventCount,
                    })}
              </div>
            )}
          </div>
        )}

        {/* Notes & Comments Section (for selected UI element or Screen/Popup root) */}
        {!editingPrefab && activeScreen && (
          <InspectorCommentsSection
            screen={activeScreen}
            alternativeId={activeAlternativeId}
            selectedNodeId={selectedId}
            selectedNodeName={selectedNode.name}
            isRootNode={selectedId === editableRootId}
            selectedRect={layout[selectedId]}
            canvasWidth={metrics.canvasWidth}
            canvasHeight={metrics.canvasHeight}
          />
        )}

        {/* Unity-style + Add Component Selector */}
        {!ownership && (
          <div className="p-3 relative">
            <button
              onClick={() => setAddCompOpen((v) => !v)}
              className="w-full py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-semibold text-zinc-100 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-blue-400" />
              {t('inspector.addComponent')}
            </button>

            {addCompOpen && (
              <div className="mt-2 rounded-xl bg-[#22242c] border border-zinc-700 shadow-2xl p-2 space-y-1.5">
                <input
                  type="text"
                  autoFocus
                  placeholder={t('inspector.searchComponentPlaceholder')}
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
                          {t(item.categoryKey)}
                        </span>
                      </div>
                      <span className="text-[10px] text-zinc-400">
                        {t(item.descKey)}
                      </span>
                    </button>
                  ))}
                  {filteredAddables.length === 0 && (
                    <div className="text-[11px] text-zinc-500 p-2 text-center">
                      {advancedMode
                        ? t('inspector.noMatchingComponents')
                        : t('inspector.noMatchingComponentsAdvancedHint')}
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
