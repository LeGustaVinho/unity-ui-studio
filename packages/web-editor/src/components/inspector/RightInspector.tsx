import React, { useMemo, useState } from 'react';
import {
  isAdvancedComponent,
  isLayoutGroupComponent,
  UIComponentType,
  UINode,
} from '@unity-ui-studio/schema';
import { computeCanvasMetrics } from '@unity-ui-studio/layout-engine';
import {
  getEditorVisibilityViewKey,
  getScreenVariantView,
  useStudioStore,
} from '../../store/useStudioStore';
import { detectNodeSpecialFx } from '../../utils/specialFx';
import { requestDeleteNodesSafe } from '../../utils/deleteNodesGuard';
import { openConfirmDialog } from '../../store/useDialogStore';
import { RectTransformInspector } from './RectTransformInspector';
import { FigmaAlignmentBar } from './FigmaAlignmentBar';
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
  ClipboardPaste,
  Copy,
  Crosshair,
  Eye,
  EyeOff,
  GitBranch,
  Package,
  Paintbrush,
  Pencil,
  Plus,
  RotateCcw,
  RotateCw,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  Unlink,
  Upload,
} from 'lucide-react';
import { type TranslationKey, useI18n } from '../../i18n';
import { openContextMenuFromEvent } from '../../store/useContextMenuStore';
import { copyTextToClipboard } from '../../utils/clipboard';
import { getNodeHierarchyPath } from '../../utils/assetPicker';
import { rgbaToHex8 } from '../../utils/color';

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

const EMPTY_NODES_MAP: Record<string, UINode> = {};
const COMPONENTS_NEEDING_ALL_NODES = new Set<UIComponentType>([
  'Toggle',
  'Slider',
  'TMP_InputField',
  'TMP_Dropdown',
  'ScrollRect',
  'ContentSizeFitter',
]);

export const RightInspector: React.FC = React.memo(() => {
  const { t } = useI18n();
  // Narrow Zustand selectors (never subscribe to root `s.project`!)
  const projectId = useStudioStore((s) => s.project.id);
  const canvasConfig = useStudioStore((s) => s.project.canvasConfig);
  const devicePresets = useStudioStore((s) => s.project.devicePresets);
  const activeDevicePresetId = useStudioStore(
    (s) => s.project.activeDevicePresetId
  );
  const prefabs = useStudioStore((s) => s.project.prefabs);
  const sprites = useStudioStore((s) => s.project.assets.sprites);
  const fonts = useStudioStore((s) => s.project.assets.fonts);
  const tmpStyles = useStudioStore((s) => s.project.assets.tmpStyles);
  const advancedMode = useStudioStore((s) => s.advancedMode);
  const rightPanelWidth = useStudioStore((s) => s.rightPanelWidth);
  const activeScreenId = useStudioStore((s) => s.activeScreenId);
  const activeAlternativeId = useStudioStore((s) => s.activeAlternativeId);
  const editingPrefabId = useStudioStore((s) => s.editingPrefabId);
  const activeScreen = useStudioStore((s) =>
    s.activeScreenId ? s.project.screens[s.activeScreenId] ?? null : null
  );
  const selectedNodeIds = useStudioStore((s) => s.selectedNodeIds);
  const selectNodes = useStudioStore((s) => s.selectNodes);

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

  const activeScreenView = getScreenVariantView(
    activeScreen,
    activeAlternativeId
  );
  const editingPrefab = editingPrefabId
    ? prefabs[editingPrefabId]
    : null;
  const editableRootId = editingPrefab
    ? editingPrefab.rootNodeId
    : activeScreenView?.rootNodeId ?? null;
  const editableSourceNodes = editingPrefab
    ? editingPrefab.nodes
    : activeScreenView?.nodes ?? null;
  const activePopupOptions = activeScreenView?.popupOptions;

  const activePreset =
    devicePresets.find((p) => p.id === activeDevicePresetId) ??
    devicePresets[0];

  const { expanded, layout, metrics } = useMemo(() => {
    const computedMetrics = computeCanvasMetrics(
      canvasConfig,
      { x: activePreset.width, y: activePreset.height },
      activePreset.dpi
    );
    if (!editableRootId || !editableSourceNodes) {
      return { expanded: null, layout: {}, metrics: computedMetrics };
    }
    const exp = getCachedExpandedTree(
      editableRootId,
      editableSourceNodes,
      prefabs
    );
    const lay = getCachedResolvedLayout(
      editableRootId,
      exp.nodes,
      computedMetrics.canvasWidth,
      computedMetrics.canvasHeight,
      computedMetrics.referencePixelsPerUnit,
      sprites,
      fonts,
      tmpStyles
    );
    return { expanded: exp, layout: lay, metrics: computedMetrics };
  }, [
    editableRootId,
    editableSourceNodes,
    prefabs,
    canvasConfig,
    sprites,
    fonts,
    tmpStyles,
    activePreset,
  ]);

  const selectedId = selectedNodeIds[0] ?? null;
  const selectedNode = selectedId && expanded ? expanded.nodes[selectedId] : null;
  const ownership =
    selectedId && expanded ? expanded.instanceOwnership[selectedId] : undefined;
  const ownerInstanceNode = ownership
    ? editableSourceNodes?.[ownership.instanceRootId]
    : undefined;
  const ownerPrefab = ownership ? prefabs[ownership.prefabId] : undefined;
  const overridesCount =
    ownerInstanceNode?.prefabInstance?.overrides.length ?? 0;

  const activeAlt = !editingPrefab ? activeScreenView?.alternative ?? null : null;
  const isLinkedAlt =
    activeAlt?.kind === 'state' || activeAlt?.kind === 'visual';
  const isSelectedExtraNode = Boolean(
    isLinkedAlt && selectedId && activeScreenView?.extraNodeIds.has(selectedId)
  );
  const selectedAltOverrideEntries = useMemo(() => {
    if (!isLinkedAlt || !selectedId || !activeScreenView) return [];
    const map = activeScreenView.overridesByNode.get(selectedId);
    if (!map) return [];
    return Array.from(map.entries());
  }, [isLinkedAlt, selectedId, activeScreenView]);
  const selectedRemovedComponents = useMemo(() => {
    if (!isLinkedAlt || activeAlt?.kind !== 'visual' || !selectedId || !activeScreenView) {
      return [];
    }
    const set = activeScreenView.removedComponentTypesByNode.get(selectedId);
    return set ? Array.from(set) : [];
  }, [isLinkedAlt, activeAlt, selectedId, activeScreenView]);

  const isFullScreenLocked =
    !editingPrefab &&
    activeScreen?.kind === 'screen' &&
    !activeScreen?.unityPrefabLink;

  const lockedFullScreen = isFullScreenLocked && selectedId === editableRootId;

  const isPopupRoot =
    !editingPrefab &&
    activeScreen?.kind === 'popup' &&
    selectedId === editableRootId;

  if (!selectedNode || !selectedId || !expanded) {
    const rootNode =
      editableRootId && expanded ? expanded.nodes[editableRootId] : null;
    return (
      <aside
        style={{ width: `${rightPanelWidth}px` }}
        className="bg-[#1c1d23] flex flex-col shrink-0 overflow-y-auto"
      >
        <div className="p-5 flex flex-col items-center text-center gap-2.5 border-b border-zinc-800/80">
          <div className="w-9 h-9 rounded-xl bg-zinc-800/80 border border-zinc-700/70 flex items-center justify-center text-zinc-400">
            <Crosshair className="w-4 h-4" />
          </div>
          <div className="space-y-1">
            <div className="text-xs font-semibold text-zinc-200">
              {t('inspector.emptyTitle')}
            </div>
            <p className="text-[11px] leading-relaxed text-zinc-500">
              {t('inspector.emptySelection')}
            </p>
          </div>
          {rootNode && editableRootId && (
            <button
              type="button"
              onClick={() => selectNodes([editableRootId])}
              className="mt-1 px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700/90 border border-zinc-700/80 text-[11px] font-medium text-zinc-200 flex items-center gap-1.5 transition cursor-pointer"
            >
              <Box className="w-3.5 h-3.5 text-blue-400" />
              {t('inspector.selectRootButton', { name: rootNode.name })}
            </button>
          )}
        </div>

        {advancedMode && expanded && (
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
                {canvasConfig.referenceResolution.x}×
                {canvasConfig.referenceResolution.y}
              </span>
            </button>
            {canvasPanelOpen && (
              <div className="px-3 pb-3">
                <CanvasSettingsFields
                  config={canvasConfig}
                  onChange={updateCanvasConfig}
                />
              </div>
            )}
          </div>
        )}
      </aside>
    );
  }

  const attachedTypes = new Set(selectedNode.components.map((c) => c.type));
  const hasAnyLayoutGroup = selectedNode.components.some((c) =>
    isLayoutGroupComponent(c.type)
  );
  const hasAnyGraphicMask =
    attachedTypes.has('Mask') || attachedTypes.has('SoftMask');
  const filteredAddables = addCompOpen
    ? ADDABLE_COMPONENTS.filter(
        (item) =>
          (!item.advancedOnly || advancedMode) &&
          !attachedTypes.has(item.type) &&
          !(hasAnyLayoutGroup && isLayoutGroupComponent(item.type)) &&
          !(hasAnyGraphicMask && (item.type === 'Mask' || item.type === 'SoftMask')) &&
          (item.type.toLowerCase().includes(compSearch.toLowerCase()) ||
            t(item.descKey).toLowerCase().includes(compSearch.toLowerCase()))
      )
    : [];

  const editorViewKey = getEditorVisibilityViewKey({
    project: { id: projectId },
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
      <div
        onContextMenu={(e) => {
          const st = useStudioStore.getState();
          const isRoot = selectedId === editableRootId;
          const canPasteStyle = Boolean(st.styleClipboard && !ownership);
          const hasStyleSource = selectedNode.components.some(
            (c) => c.type === 'Image' || c.type === 'TMP_Text'
          );
          const menuAddables = ownership
            ? []
            : ADDABLE_COMPONENTS.filter(
                (item) =>
                  (!item.advancedOnly || advancedMode) &&
                  !attachedTypes.has(item.type) &&
                  !(hasAnyLayoutGroup && isLayoutGroupComponent(item.type)) &&
                  !(hasAnyGraphicMask && (item.type === 'Mask' || item.type === 'SoftMask'))
              );
          openContextMenuFromEvent(
            e,
            [
              { type: 'label', text: selectedNode.name },
              ...(st.componentClipboard && !ownership
                ? (() => {
                    const clipType = st.componentClipboard.type;
                    const isGraphicType = (ct: string) =>
                      ct === 'Image' || ct === 'RawImage' || ct === 'TMP_Text';
                    const isLayoutType = (ct: string) =>
                      ct === 'HorizontalLayoutGroup' ||
                      ct === 'VerticalLayoutGroup' ||
                      ct === 'GridLayoutGroup';
                    const hasConflict =
                      (isGraphicType(clipType) &&
                        selectedNode.components.some(
                          (c) => isGraphicType(c.type) && c.type !== clipType
                        )) ||
                      (isLayoutType(clipType) &&
                        selectedNode.components.some(
                          (c) => isLayoutType(c.type) && c.type !== clipType
                        ));
                    return [
                      {
                        type: 'item' as const,
                        id: 'insp-paste-comp-new',
                        label: t('contextMenu.pasteComponentAsNew', {
                          type: clipType,
                        }),
                        icon: <ClipboardPaste className="w-3.5 h-3.5" />,
                        disabled: hasConflict,
                        onSelect: () => {
                          if (st.pasteComponentAsNew(selectedId)) {
                            st.showToast(
                              t('contextMenu.toastComponentPasted', {
                                type: clipType,
                              })
                            );
                          }
                        },
                      },
                    ];
                  })()
                : []),
              ...(menuAddables.length > 0
                ? [
                    {
                      type: 'submenu' as const,
                      id: 'insp-add-comp',
                      label: t('contextMenu.addComponent'),
                      icon: <Plus className="w-3.5 h-3.5" />,
                      items: menuAddables.slice(0, 14).map((item) => ({
                        type: 'item' as const,
                        id: `insp-add-${item.type}`,
                        label: item.type,
                        onSelect: () => addComponentToNode(selectedId, item.type),
                      })),
                    },
                  ]
                : []),
              ...(hasStyleSource
                ? [
                    {
                      type: 'item' as const,
                      id: 'insp-copy-style',
                      label: t('contextMenu.copyStyle'),
                      icon: <Paintbrush className="w-3.5 h-3.5" />,
                      onSelect: () => {
                        if (st.copyNodeStyle(selectedId)) {
                          st.showToast(t('contextMenu.toastStyleCopied'));
                        }
                      },
                    },
                  ]
                : []),
              ...(canPasteStyle
                ? [
                    {
                      type: 'item' as const,
                      id: 'insp-paste-style',
                      label: t('contextMenu.pasteStyle'),
                      icon: <Paintbrush className="w-3.5 h-3.5" />,
                      onSelect: () => {
                        if (st.pasteNodeStyle([selectedId])) {
                          st.showToast(t('contextMenu.toastStylePasted'));
                        }
                      },
                    },
                  ]
                : []),
              { type: 'separator' },
              ...(!isRoot && !ownership
                ? [
                    {
                      type: 'item' as const,
                      id: 'insp-dup',
                      label: t('contextMenu.duplicate'),
                      icon: <Copy className="w-3.5 h-3.5" />,
                      shortcut: 'Mod+D',
                      onSelect: () => st.duplicateSelectedNode(),
                    },
                    {
                      type: 'item' as const,
                      id: 'insp-tpl',
                      label: t('contextMenu.createTemplate'),
                      icon: <Package className="w-3.5 h-3.5" />,
                      onSelect: () => groupNodeAsPrefab(selectedId),
                    },
                  ]
                : []),
              {
                type: 'item',
                id: 'insp-copy-name',
                label: t('contextMenu.copyName'),
                icon: <Copy className="w-3.5 h-3.5" />,
                onSelect: () => {
                  void copyTextToClipboard(selectedNode.name).then((ok) => {
                    if (ok) st.showToast(t('contextMenu.toastCopied'));
                  });
                },
              },
              {
                type: 'item',
                id: 'insp-copy-path',
                label: t('contextMenu.copyHierarchyPath'),
                icon: <Sliders className="w-3.5 h-3.5" />,
                onSelect: () => {
                  const p = getNodeHierarchyPath(expanded.nodes, selectedId);
                  void copyTextToClipboard(p.fullPath).then((ok) => {
                    if (ok) st.showToast(t('contextMenu.toastCopied'));
                  });
                },
              },
              ...(!isRoot && !ownership
                ? [
                    { type: 'separator' as const },
                    {
                      type: 'item' as const,
                      id: 'insp-delete',
                      label: t('contextMenu.delete'),
                      icon: <Trash2 className="w-3.5 h-3.5" />,
                      shortcut: 'Del',
                      danger: true,
                      onSelect: () => requestDeleteNodesSafe([selectedId]),
                    },
                  ]
                : []),
            ],
            { testId: 'ctx-inspector-header' }
          );
        }}
        className="p-3 border-b border-zinc-800 space-y-2"
      >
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
          <div
            onContextMenu={(e) => {
              const st = useStudioStore.getState();
              openContextMenuFromEvent(
                e,
                [
                  { type: 'label', text: ownerPrefab.name },
                  {
                    type: 'item',
                    id: 'tpl-bar-edit',
                    label: t('contextMenu.editTemplateSource'),
                    icon: <Pencil className="w-3.5 h-3.5" />,
                    onSelect: () => openPrefabForEditing(ownerPrefab.id),
                  },
                  ...(!ownership.isInstanceRoot
                    ? [
                        {
                          type: 'item' as const,
                          id: 'tpl-bar-sel-root',
                          label: t('contextMenu.selectInstanceRoot'),
                          icon: <Crosshair className="w-3.5 h-3.5" />,
                          onSelect: () => st.selectNodes([ownership.instanceRootId]),
                        },
                      ]
                    : []),
                  ...(overridesCount > 0
                    ? [
                        { type: 'separator' as const },
                        {
                          type: 'item' as const,
                          id: 'tpl-bar-apply',
                          label: t('contextMenu.applyOverrides'),
                          icon: <Upload className="w-3.5 h-3.5" />,
                          onSelect: () =>
                            applyPrefabOverridesToSource(ownership.instanceRootId),
                        },
                        {
                          type: 'item' as const,
                          id: 'tpl-bar-revert',
                          label: t('contextMenu.revertOverrides'),
                          icon: <RotateCcw className="w-3.5 h-3.5" />,
                          onSelect: () =>
                            revertAllPrefabOverrides(ownership.instanceRootId),
                        },
                      ]
                    : []),
                  { type: 'separator' },
                  {
                    type: 'item',
                    id: 'tpl-bar-copy-name',
                    label: t('contextMenu.copyName'),
                    icon: <Copy className="w-3.5 h-3.5" />,
                    onSelect: () => {
                      void copyTextToClipboard(ownerPrefab.name).then((ok) => {
                        if (ok) st.showToast(t('contextMenu.toastCopied'));
                      });
                    },
                  },
                  {
                    type: 'item',
                    id: 'tpl-bar-unpack',
                    label: t('contextMenu.unpackTemplate'),
                    icon: <Unlink className="w-3.5 h-3.5" />,
                    danger: true,
                    onSelect: () => unpackPrefabInstance(ownership.instanceRootId),
                  },
                ],
                { testId: 'ctx-template-instance-bar' }
              );
            }}
            className="p-2 rounded-lg bg-purple-950/50 border border-purple-500/35 space-y-1.5 text-[11px]"
          >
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
            {isLinkedAlt &&
              activeAlt?.kind === 'visual' &&
              ownership.isInstanceRoot && (
                <label className="block pt-1 border-t border-purple-500/20 space-y-1">
                  <span className="text-[10px] text-purple-200 font-medium">
                    {t('inspector.swapTemplateReskin')}
                  </span>
                  <select
                    value={ownerPrefab.id}
                    onChange={(e) =>
                      useStudioStore
                        .getState()
                        .swapNodePrefabInAlternative(
                          ownership.instanceRootId,
                          e.target.value || null
                        )
                    }
                    className="w-full bg-zinc-900 border border-purple-500/40 rounded px-1.5 py-1 text-[11px] text-zinc-100"
                  >
                    {Object.values(prefabs).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
          </div>
        )}

        {/* Linked Alternative (UI State / Visual Reskin) Overrides Strip */}
        {isLinkedAlt &&
          activeScreen &&
          activeAlt &&
          selectedId &&
          (isSelectedExtraNode ||
            selectedAltOverrideEntries.length > 0 ||
            selectedRemovedComponents.length > 0) && (
            <div
              data-testid="inspector-alt-overrides-card"
              className={`p-2 rounded-lg border space-y-1.5 text-[11px] ${
                activeAlt.kind === 'state'
                  ? 'bg-cyan-950/35 border-cyan-500/35'
                  : 'bg-purple-950/35 border-purple-500/35'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span
                  className={`font-semibold truncate ${
                    activeAlt.kind === 'state' ? 'text-cyan-200' : 'text-purple-200'
                  }`}
                >
                  {isSelectedExtraNode
                    ? t('inspector.altExtraNodeBadge')
                    : `${t('inspector.altOverridesTitle')} (${selectedAltOverrideEntries.length})`}
                </span>
                {!isSelectedExtraNode &&
                  (selectedAltOverrideEntries.length > 0 ||
                    selectedRemovedComponents.length > 0) && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          useStudioStore
                            .getState()
                            .applyAlternativeOverridesToDefault(
                              activeScreen.id,
                              activeAlt.id,
                              selectedId
                            )
                        }
                        className="px-1.5 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[10px] cursor-pointer"
                      >
                        {t('common.apply')}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          useStudioStore
                            .getState()
                            .revertAlternativeNodeOverrides(
                              activeScreen.id,
                              activeAlt.id,
                              selectedId
                            )
                        }
                        className="flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[10px] cursor-pointer"
                      >
                        <RotateCcw className="w-2.5 h-2.5" />{' '}
                        {t('inspector.revertNodeOverrides')}
                      </button>
                    </div>
                  )}
              </div>

              {selectedAltOverrideEntries.length > 0 && (
                <div className="space-y-0.5 max-h-28 overflow-y-auto">
                  {selectedAltOverrideEntries.map(([propPath]) => (
                    <div
                      key={propPath}
                      className="flex items-center justify-between gap-1 px-1.5 py-0.5 rounded bg-black/25 text-[10px] font-mono text-zinc-300"
                    >
                      <span className="truncate">{propPath}</span>
                      <button
                        type="button"
                        title={t('common.revert')}
                        onClick={() =>
                          useStudioStore
                            .getState()
                            .revertAlternativeOverride(
                              activeScreen.id,
                              activeAlt.id,
                              selectedId,
                              propPath
                            )
                        }
                        className="p-0.5 rounded hover:bg-zinc-700 text-zinc-400 hover:text-white cursor-pointer shrink-0"
                      >
                        <RotateCcw className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {selectedRemovedComponents.length > 0 && (
                <div className="pt-1 border-t border-purple-500/20 space-y-1">
                  <div className="text-[10px] text-zinc-400">
                    {t('inspector.removedComponentsLabel')}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {selectedRemovedComponents.map((ct) => (
                      <button
                        key={ct}
                        type="button"
                        onClick={() => addComponentToNode(selectedId, ct)}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[10px] cursor-pointer"
                      >
                        <RotateCcw className="w-2.5 h-2.5" /> {ct}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
      </div>

      {/* Figma-Style Alignment & Distribution Bar (Pinned above Inspector Body) */}
      {selectedNodeIds.length > 1 && (
        <div className="px-3 py-1.5 bg-blue-950/35 border-b border-blue-500/25 flex items-center justify-between text-[11px] text-blue-200">
          <span className="font-semibold">
            {t('contextMenu.selectedCount', { count: selectedNodeIds.length })}
          </span>
          <span className="text-[10px] text-blue-300/75 truncate max-w-[140px]">
            {selectedNode.name}
          </span>
        </div>
      )}
      <FigmaAlignmentBar
        selectedNodeIds={selectedNodeIds}
        nodes={expanded.nodes}
        layout={layout}
        editableRootId={editableRootId}
        isFullScreenLocked={isFullScreenLocked}
        canvasBounds={
          metrics
            ? {
                minX: 0,
                maxX: metrics.canvasWidth,
                minY: 0,
                maxY: metrics.canvasHeight,
              }
            : null
        }
      />

      {/* Scrollable Inspector Body */}
      <div className="flex-1 overflow-y-auto">
        {/* Unity Prefab Link Inspector Card */}
        {!editingPrefab && activeScreen?.unityPrefabLink && (
          <div
            onContextMenu={(e) => {
              const link = activeScreen.unityPrefabLink!;
              const st = useStudioStore.getState();
              openContextMenuFromEvent(
                e,
                [
                  {
                    type: 'item',
                    id: 'insp-ul-mode',
                    label:
                      link.mode === 'direct'
                        ? t('inspector.switchToVariant')
                        : t('inspector.switchToDirect'),
                    icon:
                      link.mode === 'direct' ? (
                        <GitBranch className="w-3.5 h-3.5" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5" />
                      ),
                    danger: link.mode !== 'direct',
                    onSelect: () => {
                      if (link.mode === 'direct') {
                        setScreenUnityPrefabLinkMode(activeScreen.id, 'variant');
                      } else {
                        void (async () => {
                          const ok = await openConfirmDialog({
                            title: t('dialog.switchToDirectTitle'),
                            message: t('inspector.switchToDirectConfirm', {
                              screenName: activeScreen.name,
                              asset: link.unityAssetPath ?? link.sourcePrefabName,
                              guid: link.unityPrefabGuid,
                            }),
                            confirmLabel: t('inspector.switchToDirect'),
                            tone: 'danger',
                          });
                          if (ok) {
                            setScreenUnityPrefabLinkMode(activeScreen.id, 'direct');
                          }
                        })();
                      }
                    },
                  },
                  {
                    type: 'item',
                    id: 'insp-ul-revert',
                    label: t('inspector.revertAllChanges'),
                    icon: <RotateCcw className="w-3.5 h-3.5" />,
                    onSelect: () => {
                      void (async () => {
                        const ok = await openConfirmDialog({
                          title: t('dialog.revertUnityPrefabTitle'),
                          message: t('inspector.revertUnityPrefabConfirm', {
                            screenName: activeScreen.name,
                            asset: link.unityAssetPath ?? link.sourcePrefabName,
                          }),
                          confirmLabel: t('inspector.revertAllChanges'),
                          tone: 'warning',
                        });
                        if (ok) {
                          await revertScreenFromUnityPrefab(
                            activeScreen.id,
                            activeAlternativeId
                          );
                        }
                      })();
                    },
                  },
                  { type: 'separator' },
                  ...(link.unityAssetPath
                    ? [
                        {
                          type: 'item' as const,
                          id: 'insp-ul-path',
                          label: t('contextMenu.copyAssetPath'),
                          icon: <Copy className="w-3.5 h-3.5" />,
                          onSelect: () => {
                            void copyTextToClipboard(link.unityAssetPath!).then((ok) => {
                              if (ok) st.showToast(t('contextMenu.toastCopied'));
                            });
                          },
                        },
                      ]
                    : []),
                  {
                    type: 'item',
                    id: 'insp-ul-guid',
                    label: t('contextMenu.copyGuid'),
                    icon: <Copy className="w-3.5 h-3.5" />,
                    onSelect: () => {
                      void copyTextToClipboard(link.unityPrefabGuid).then((ok) => {
                        if (ok) st.showToast(t('contextMenu.toastCopied'));
                      });
                    },
                  },
                  { type: 'separator' },
                  {
                    type: 'item',
                    id: 'insp-ul-unlink',
                    label: t('inspector.unlink'),
                    icon: <Unlink className="w-3.5 h-3.5" />,
                    danger: true,
                    onSelect: () => {
                      void (async () => {
                        const ok = await openConfirmDialog({
                          title: t('dialog.unlinkPrefabTitle'),
                          message: t('inspector.unlinkConfirm', {
                            screenName: activeScreen.name,
                          }),
                          confirmLabel: t('inspector.unlink'),
                          tone: 'warning',
                        });
                        if (ok) unlinkScreenFromUnityPrefab(activeScreen.id);
                      })();
                    },
                  },
                ],
                { testId: 'ctx-inspector-unity-link' }
              );
            }}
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
              onContextMenu={(e) => {
                const st = useStudioStore.getState();
                const refRes = canvasConfig.referenceResolution;
                openContextMenuFromEvent(
                  e,
                  [
                    {
                      type: 'submenu',
                      id: 'cs-ref-presets',
                      label: t('contextMenu.referenceResPresets'),
                      icon: <Sliders className="w-3.5 h-3.5" />,
                      items: [
                        { label: '1080×1920', x: 1080, y: 1920 },
                        { label: '1080×2160', x: 1080, y: 2160 },
                        { label: '1170×2532', x: 1170, y: 2532 },
                        { label: '1920×1080', x: 1920, y: 1080 },
                      ].map((p) => ({
                        type: 'item',
                        id: `cs-ref-${p.label}`,
                        label: p.label,
                        checked: refRes.x === p.x && refRes.y === p.y,
                        onSelect: () =>
                          updateCanvasConfig({
                            referenceResolution: { x: p.x, y: p.y },
                          }),
                      })),
                    },
                    {
                      type: 'item',
                      id: 'cs-flip-ref',
                      label: t('contextMenu.flipReferenceRes'),
                      icon: <RotateCw className="w-3.5 h-3.5" />,
                      onSelect: () =>
                        updateCanvasConfig({
                          referenceResolution: { x: refRes.y, y: refRes.x },
                        }),
                    },
                    { type: 'separator' },
                    {
                      type: 'item',
                      id: 'cs-reset',
                      label: t('contextMenu.resetCanvasScaler'),
                      icon: <RotateCcw className="w-3.5 h-3.5" />,
                      onSelect: () => st.resetCanvasConfig(),
                    },
                  ],
                  { testId: 'ctx-canvas-scaler' }
                );
              }}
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
                {canvasConfig.referenceResolution.x}×
                {canvasConfig.referenceResolution.y}
              </span>
            </button>
            {canvasPanelOpen && (
              <div className="px-3 pb-3">
                <CanvasSettingsFields
                  config={canvasConfig}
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
            <div
              onContextMenu={(e) => {
                const st = useStudioStore.getState();
                const curColor = activePopupOptions.backdropColor;
                const curHex = rgbaToHex8(curColor);
                openContextMenuFromEvent(
                  e,
                  [
                    {
                      type: 'item',
                      id: 'pop-bg-copy',
                      label: t('contextMenu.copyColorHex', { hex: curHex }),
                      icon: <Copy className="w-3.5 h-3.5" />,
                      onSelect: () => {
                        st.setColorClipboard(curColor);
                        void copyTextToClipboard(curHex).then((ok) => {
                          if (ok)
                            st.showToast(
                              t('contextMenu.toastColorCopied', { hex: curHex })
                            );
                        });
                      },
                    },
                    ...(st.colorClipboard
                      ? [
                          {
                            type: 'item' as const,
                            id: 'pop-bg-paste',
                            label: t('contextMenu.pasteColor', {
                              hex: rgbaToHex8(st.colorClipboard),
                            }),
                            icon: <ClipboardPaste className="w-3.5 h-3.5" />,
                            onSelect: () =>
                              updatePopupOptions(activeScreen.id, {
                                backdropColor: { ...st.colorClipboard! },
                              }),
                          },
                        ]
                      : []),
                    { type: 'separator' },
                    {
                      type: 'item',
                      id: 'pop-bg-default',
                      label: t('common.reset'),
                      icon: <RotateCcw className="w-3.5 h-3.5" />,
                      onSelect: () =>
                        updatePopupOptions(activeScreen.id, {
                          backdropColor: { r: 0.03, g: 0.04, b: 0.08, a: 0.65 },
                        }),
                    },
                  ],
                  { testId: 'ctx-popup-backdrop-color' }
                );
              }}
              className="flex items-center justify-between"
            >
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
            allNodes={
              COMPONENTS_NEEDING_ALL_NODES.has(comp.type)
                ? expanded.nodes
                : EMPTY_NODES_MAP
            }
            computed={
              comp.type === 'ContentSizeFitter' ? layout[selectedId] : undefined
            }
            canRemove={!ownership}
          />
        ))}

        {/* Special FX / Custom Shader Notice (Unity-only; no browser shader preview) */}
        {specialFx.hasSpecialFx && (
          <div
            onContextMenu={(e) => {
              const st = useStudioStore.getState();
              const fxText = [
                ...specialFx.materials.map((m) => `Shader: ${m}`),
                ...specialFx.fxComponents.map((f) => `FX: ${f}`),
              ].join('\n');
              openContextMenuFromEvent(
                e,
                [
                  {
                    type: 'item',
                    id: 'sfx-copy',
                    label: t('contextMenu.copySpecialFx'),
                    icon: <Copy className="w-3.5 h-3.5" />,
                    onSelect: () => {
                      void copyTextToClipboard(fxText).then((ok) => {
                        if (ok) st.showToast(t('contextMenu.toastCopied'));
                      });
                    },
                  },
                ],
                { testId: 'ctx-special-fx' }
              );
            }}
            className="border-b border-zinc-800 p-3 bg-fuchsia-950/20 space-y-1.5 text-[11px]"
          >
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
          <div
            onContextMenu={(e) => {
              const st = useStudioStore.getState();
              const lines: string[] = [];
              if (preservedData.tag) lines.push(`Tag: ${preservedData.tag}`);
              if (preservedData.layer !== undefined)
                lines.push(`Layer: ${preservedData.layer}`);
              for (const c of preservedData.customComponents ?? []) {
                lines.push(`Component: ${c.typeName || c.shortName}`);
              }
              openContextMenuFromEvent(
                e,
                [
                  {
                    type: 'item',
                    id: 'pres-copy',
                    label: t('contextMenu.copyPreservedMetadata'),
                    icon: <Copy className="w-3.5 h-3.5" />,
                    onSelect: () => {
                      void copyTextToClipboard(lines.join('\n')).then((ok) => {
                        if (ok) st.showToast(t('contextMenu.toastCopied'));
                      });
                    },
                  },
                ],
                { testId: 'ctx-preserved-data' }
              );
            }}
            className="border-b border-zinc-800 p-3 bg-emerald-950/15 space-y-1.5 text-[11px]"
          >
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
});
