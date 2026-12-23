import React from 'react';
import { requestDeleteNodesSafe } from './deleteNodesGuard';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceAround,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  ArrowDown,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUp,
  ArrowUpToLine,
  Box,
  Clipboard,
  ClipboardPaste,
  Copy,
  Crosshair,
  Eye,
  EyeOff,
  FolderKanban,
  FolderMinus,
  FolderPlus,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  Lock,
  Maximize2,
  MessageSquarePlus,
  Move,
  Package,
  Paintbrush,
  Pencil,
  Plus,
  Power,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
  Square,
  Trash2,
  Type,
  Ungroup,
  Unlink,
  Unlock,
  Upload,
} from 'lucide-react';
import {
  ImageComponent,
  UINode,
  Vec2,
} from '@unity-ui-studio/schema';
import { UNITY_ANCHOR_PRESETS } from '@unity-ui-studio/layout-engine';
import type { ContextMenuEntry } from '../store/useContextMenuStore';
import {
  CanvasTool,
  getEditorVisibilityViewKey,
  useStudioStore,
} from '../store/useStudioStore';
import { openPromptDialog } from '../store/useDialogStore';
import { copyTextToClipboard } from './clipboard';
import { getNodeHierarchyPath } from './assetPicker';
import { isNodeEffectivelyLocked } from './canvasSelection';
import { t, type TranslationKey } from '../i18n';

export type AddableWidgetTool = Exclude<CanvasTool, 'select' | 'hand' | 'comment'>;

export function buildWidgetAddItems(
  onAdd: (widget: AddableWidgetTool) => void,
  advancedMode: boolean
): ContextMenuEntry[] {
  const basic: Array<{ id: AddableWidgetTool; labelKey: TranslationKey }> = [
    { id: 'Empty', labelKey: 'topBar.tool.Empty' },
    { id: 'Image', labelKey: 'topBar.tool.Image' },
    { id: 'TMP_Text', labelKey: 'topBar.tool.TMP_Text' },
    { id: 'Button', labelKey: 'topBar.tool.Button' },
    { id: 'Toggle', labelKey: 'topBar.tool.Toggle' },
    { id: 'Slider', labelKey: 'topBar.tool.Slider' },
    { id: 'TMP_InputField', labelKey: 'topBar.tool.TMP_InputField' },
    { id: 'TMP_Dropdown', labelKey: 'topBar.tool.TMP_Dropdown' },
    { id: 'ScrollRect', labelKey: 'topBar.tool.ScrollRect' },
  ];
  const advanced: Array<{ id: AddableWidgetTool; labelKey: TranslationKey }> = [
    { id: 'VerticalLayout', labelKey: 'topBar.tool.VerticalLayout' },
    { id: 'HorizontalLayout', labelKey: 'topBar.tool.HorizontalLayout' },
    { id: 'GridLayout', labelKey: 'topBar.tool.GridLayout' },
  ];

  const entries: ContextMenuEntry[] = basic.map((item) => ({
    type: 'item',
    id: `add-${item.id}`,
    label: t(item.labelKey),
    icon:
      item.id === 'Image' ? (
        <ImageIcon className="w-3.5 h-3.5" />
      ) : item.id === 'TMP_Text' ? (
        <Type className="w-3.5 h-3.5" />
      ) : (
        <Plus className="w-3.5 h-3.5" />
      ),
    onSelect: () => onAdd(item.id),
  }));

  if (advancedMode) {
    entries.push({ type: 'separator', id: 'sep-adv-widgets' });
    for (const item of advanced) {
      entries.push({
        type: 'item',
        id: `add-${item.id}`,
        label: t(item.labelKey),
        icon: <Layers className="w-3.5 h-3.5" />,
        onSelect: () => onAdd(item.id),
      });
    }
  }

  return entries;
}

export interface BuildNodeContextMenuParams {
  surface: 'canvas' | 'hierarchy';
  targetNodeId: string;
  selectedNodeIds: string[];
  editableRootId: string;
  nodes: Record<string, UINode>;
  instanceOwnership: Record<
    string,
    { prefabId: string; instanceRootId: string; isInstanceRoot: boolean }
  >;
  sourceNodes?: Record<string, UINode> | null;
  /** Canvas-only: overlapping node IDs under the cursor (top to bottom) */
  overlappingNodeIds?: string[];
  /** Canvas-only: Y-up position for "Paste Here" */
  canvasClickYUp?: Vec2;
  /** Canvas-only: callback to place a note pin right at click point on target node */
  onAddNote?: (nodeId: string, nodeName: string) => void;
  /** Hierarchy-only: subtree collapse state & toggle */
  isSubtreeCollapsed?: boolean;
  onToggleSubtreeCollapse?: () => void;
}

export function buildNodeContextMenuEntries({
  surface,
  targetNodeId,
  selectedNodeIds,
  editableRootId,
  nodes,
  instanceOwnership,
  sourceNodes,
  overlappingNodeIds,
  canvasClickYUp,
  onAddNote,
  isSubtreeCollapsed,
  onToggleSubtreeCollapse,
}: BuildNodeContextMenuParams): ContextMenuEntry[] {
  const state = useStudioStore.getState();
  const node = nodes[targetNodeId];
  if (!node) return [];

  const isMulti =
    selectedNodeIds.length > 1 && selectedNodeIds.includes(targetNodeId);

  const editorViewKey = getEditorVisibilityViewKey(state);
  const editorHiddenMap = state.editorHiddenNodesByView[editorViewKey] ?? {};

  // --- MULTI-SELECTION MENU ---
  if (isMulti) {
    const validNonRoot = selectedNodeIds.filter(
      (id) => id !== editableRootId && Boolean(nodes[id])
    );
    const allActive = validNonRoot.every((id) => nodes[id]?.active);
    const allLocked = validNonRoot.every((id) => nodes[id]?.locked);
    const canEditNodes = validNonRoot.every((id) => {
      const own = instanceOwnership[id];
      return !own || own.isInstanceRoot;
    });

    const entries: ContextMenuEntry[] = [
      {
        type: 'label',
        text: t('contextMenu.selectedCount', { count: selectedNodeIds.length }),
      },
      {
        type: 'submenu',
        id: 'multi-align',
        label: t('contextMenu.align'),
        icon: <AlignStartHorizontal className="w-3.5 h-3.5" />,
        disabled: validNonRoot.length < 2,
        items: [
          {
            type: 'item',
            id: 'align-left',
            label: t('contextMenu.alignLeft'),
            icon: <AlignStartVertical className="w-3.5 h-3.5" />,
            shortcut: 'Alt+A',
            onSelect: () => state.alignNodes(validNonRoot, 'left'),
          },
          {
            type: 'item',
            id: 'align-center-h',
            label: t('contextMenu.alignCenterH'),
            icon: <AlignCenterVertical className="w-3.5 h-3.5" />,
            shortcut: 'Alt+H',
            onSelect: () => state.alignNodes(validNonRoot, 'centerH'),
          },
          {
            type: 'item',
            id: 'align-right',
            label: t('contextMenu.alignRight'),
            icon: <AlignEndVertical className="w-3.5 h-3.5" />,
            shortcut: 'Alt+D',
            onSelect: () => state.alignNodes(validNonRoot, 'right'),
          },
          { type: 'separator' },
          {
            type: 'item',
            id: 'align-top',
            label: t('contextMenu.alignTop'),
            icon: <AlignStartHorizontal className="w-3.5 h-3.5" />,
            shortcut: 'Alt+W',
            onSelect: () => state.alignNodes(validNonRoot, 'top'),
          },
          {
            type: 'item',
            id: 'align-center-v',
            label: t('contextMenu.alignCenterV'),
            icon: <AlignCenterHorizontal className="w-3.5 h-3.5" />,
            shortcut: 'Alt+V',
            onSelect: () => state.alignNodes(validNonRoot, 'centerV'),
          },
          {
            type: 'item',
            id: 'align-bottom',
            label: t('contextMenu.alignBottom'),
            icon: <AlignEndHorizontal className="w-3.5 h-3.5" />,
            shortcut: 'Alt+S',
            onSelect: () => state.alignNodes(validNonRoot, 'bottom'),
          },
        ],
      },
      {
        type: 'submenu',
        id: 'multi-distribute',
        label: t('contextMenu.distribute'),
        icon: <AlignHorizontalSpaceAround className="w-3.5 h-3.5" />,
        disabled: validNonRoot.length < 2,
        items: [
          {
            type: 'item',
            id: 'dist-h',
            label: t('contextMenu.distributeH'),
            icon: <AlignHorizontalSpaceAround className="w-3.5 h-3.5" />,
            shortcut: 'Ctrl+Alt+H',
            disabled: validNonRoot.length < 3,
            onSelect: () => state.distributeNodes(validNonRoot, 'horizontal'),
          },
          {
            type: 'item',
            id: 'dist-v',
            label: t('contextMenu.distributeV'),
            icon: <AlignVerticalSpaceAround className="w-3.5 h-3.5" />,
            shortcut: 'Ctrl+Alt+V',
            disabled: validNonRoot.length < 3,
            onSelect: () => state.distributeNodes(validNonRoot, 'vertical'),
          },
          { type: 'separator' },
          {
            type: 'item',
            id: 'dist-between-h',
            label: t('alignment.spaceBetweenH'),
            disabled: validNonRoot.length < 2,
            onSelect: () => state.distributeNodes(validNonRoot, 'spaceBetweenH'),
          },
          {
            type: 'item',
            id: 'dist-between-v',
            label: t('alignment.spaceBetweenV'),
            disabled: validNonRoot.length < 2,
            onSelect: () => state.distributeNodes(validNonRoot, 'spaceBetweenV'),
          },
          {
            type: 'item',
            id: 'dist-evenly-h',
            label: t('alignment.spaceEvenlyH'),
            disabled: validNonRoot.length < 2,
            onSelect: () => state.distributeNodes(validNonRoot, 'spaceEvenlyH'),
          },
          {
            type: 'item',
            id: 'dist-evenly-v',
            label: t('alignment.spaceEvenlyV'),
            disabled: validNonRoot.length < 2,
            onSelect: () => state.distributeNodes(validNonRoot, 'spaceEvenlyV'),
          },
          { type: 'separator' },
          {
            type: 'item',
            id: 'dist-tidy-up',
            label: t('alignment.tidyUp'),
            icon: <LayoutGrid className="w-3.5 h-3.5" />,
            shortcut: 'Ctrl+Alt+Shift+T',
            disabled: validNonRoot.length < 3,
            onSelect: () => state.tidyUpNodes(validNonRoot),
          },
          ...(validNonRoot.length === 2
            ? [
                {
                  type: 'item' as const,
                  id: 'dist-swap',
                  label: t('alignment.swapPositions'),
                  icon: <ArrowLeftRight className="w-3.5 h-3.5" />,
                  onSelect: () => state.swapNodePositions(validNonRoot),
                },
              ]
            : []),
        ],
      },
      {
        type: 'submenu',
        id: 'multi-match-size',
        label: t('contextMenu.matchSize'),
        icon: <Maximize2 className="w-3.5 h-3.5" />,
        disabled: validNonRoot.length < 2,
        items: [
          {
            type: 'item',
            id: 'match-w',
            label: t('contextMenu.matchWidth'),
            onSelect: () => state.matchNodesSize(validNonRoot, 'width'),
          },
          {
            type: 'item',
            id: 'match-h',
            label: t('contextMenu.matchHeight'),
            onSelect: () => state.matchNodesSize(validNonRoot, 'height'),
          },
          {
            type: 'item',
            id: 'match-both',
            label: t('contextMenu.matchBoth'),
            onSelect: () => state.matchNodesSize(validNonRoot, 'both'),
          },
        ],
      },
      {
        type: 'item',
        id: 'wrap-multi-lg',
        label: t('alignment.wrapLayoutAuto'),
        icon: <LayoutGrid className="w-3.5 h-3.5" />,
        shortcut: 'Shift+A',
        disabled: !canEditNodes || validNonRoot.length === 0,
        onSelect: () => state.wrapNodesInLayoutGroup(validNonRoot, 'auto'),
      },
      {
        type: 'item',
        id: 'wrap-multi',
        label: t('contextMenu.wrapInContainer'),
        icon: <FolderPlus className="w-3.5 h-3.5" />,
        disabled: !canEditNodes || validNonRoot.length === 0,
        onSelect: () => {
          void (async () => {
            const name = await openPromptDialog({
              title: t('contextMenu.wrapInContainer'),
              message: t('contextMenu.wrapInContainer'),
              defaultValue: 'Container',
              confirmLabel: t('common.create'),
            });
            if (name) {
              useStudioStore.getState().wrapNodesInContainer(validNonRoot, name);
            }
          })();
        },
      },
      { type: 'separator' },
      {
        type: 'item',
        id: 'multi-cut',
        label: t('contextMenu.cut'),
        icon: <Scissors className="w-3.5 h-3.5" />,
        shortcut: 'Mod+X',
        disabled: !canEditNodes || validNonRoot.length === 0,
        onSelect: () => {
          state.cutSelectedNodes(validNonRoot);
        },
      },
      {
        type: 'item',
        id: 'multi-copy',
        label: t('contextMenu.copy'),
        icon: <Copy className="w-3.5 h-3.5" />,
        shortcut: 'Mod+C',
        disabled: !canEditNodes || validNonRoot.length === 0,
        onSelect: () => {
          if (state.copySelectedNodes(validNonRoot)) {
            state.showToast(
              t('contextMenu.toastNodesCopied', { count: validNonRoot.length })
            );
          }
        },
      },
      ...(state.styleClipboard
        ? [
            {
              type: 'item' as const,
              id: 'multi-paste-style',
              label: t('contextMenu.pasteStyleAll'),
              icon: <Paintbrush className="w-3.5 h-3.5" />,
              onSelect: () => {
                if (state.pasteNodeStyle(validNonRoot)) {
                  state.showToast(t('contextMenu.toastStylePasted'));
                }
              },
            },
          ]
        : []),
      { type: 'separator' },
      {
        type: 'item',
        id: 'multi-toggle-active',
        label: allActive
          ? t('contextMenu.deactivateAll')
          : t('contextMenu.activateAll'),
        icon: <Power className="w-3.5 h-3.5" />,
        onSelect: () => {
          for (const id of validNonRoot) {
            state.updateNodeMeta(id, { active: !allActive });
          }
        },
      },
      {
        type: 'item',
        id: 'multi-toggle-lock',
        label: allLocked ? t('contextMenu.unlockAll') : t('contextMenu.lockAll'),
        icon: allLocked ? (
          <Unlock className="w-3.5 h-3.5" />
        ) : (
          <Lock className="w-3.5 h-3.5" />
        ),
        disabled: !canEditNodes,
        onSelect: () => {
          for (const id of validNonRoot) {
            state.updateNodeMeta(id, { locked: !allLocked });
          }
        },
      },
      {
        type: 'item',
        id: 'multi-hide-editor',
        label: t('contextMenu.hideAllInEditor'),
        icon: <EyeOff className="w-3.5 h-3.5" />,
        onSelect: () => {
          for (const id of validNonRoot) {
            state.setEditorNodeHidden(id, true);
          }
        },
      },
      { type: 'separator' },
      {
        type: 'item',
        id: 'multi-export-image',
        label: t('contextMenu.exportSelectionAsImage'),
        icon: <ImageIcon className="w-3.5 h-3.5" />,
        disabled: validNonRoot.length === 0,
        onSelect: () => {
          const st = useStudioStore.getState();
          st.openExportImageModal({
            kind: 'nodes',
            ...(st.editingPrefabId
              ? { templateId: st.editingPrefabId }
              : {
                  screenId: st.activeScreenId ?? undefined,
                  alternativeId: st.activeAlternativeId,
                }),
            nodeIds: validNonRoot,
          });
        },
      },
      {
        type: 'item',
        id: 'multi-zoom',
        label: t('viewport.zoomToSelection'),
        icon: <Crosshair className="w-3.5 h-3.5" />,
        shortcut: 'Shift+2',
        onSelect: () => window.__uistudioViewport?.zoomToSelection(),
      },
      {
        type: 'item',
        id: 'multi-delete',
        label: t('contextMenu.deleteCount', { count: validNonRoot.length }),
        icon: <Trash2 className="w-3.5 h-3.5" />,
        shortcut: 'Del',
        danger: true,
        disabled: !canEditNodes || validNonRoot.length === 0,
        onSelect: () => requestDeleteNodesSafe(validNonRoot),
      },
    ];

    return entries;
  }

  // --- SINGLE NODE MENU ---
  const isRoot = targetNodeId === editableRootId;
  const ownership = instanceOwnership[targetNodeId];
  const isPrefabRoot = Boolean(ownership?.isInstanceRoot);
  const isPrefabInnerChild = Boolean(ownership && !ownership.isInstanceRoot);
  const ownerInstanceNode = ownership
    ? sourceNodes?.[ownership.instanceRootId]
    : undefined;
  const overridesCount =
    ownerInstanceNode?.prefabInstance?.overrides.length ?? 0;

  const isEditorHidden = Boolean(editorHiddenMap[targetNodeId]);
  const parentNode = node.parentId ? nodes[node.parentId] : null;
  const siblingIdx = parentNode ? parentNode.childrenIds.indexOf(targetNodeId) : -1;
  const siblingCount = parentNode ? parentNode.childrenIds.length : 0;
  const canReorder = !isRoot && !isPrefabInnerChild && siblingCount > 1;
  const canMoveForward = canReorder && siblingIdx < siblingCount - 1;
  const canMoveBackward = canReorder && siblingIdx > 0;

  const imgComp = node.components.find(
    (c): c is ImageComponent => c.type === 'Image'
  );
  const hasNativeSprite = Boolean(
    imgComp?.spriteId && state.project.assets.sprites[imgComp.spriteId]
  );
  const hasStyleSource = node.components.some(
    (c) => c.type === 'Image' || c.type === 'TMP_Text'
  );
  const isLocked = Boolean(node.locked);
  const canUnwrap =
    !isRoot &&
    !isLocked &&
    !isPrefabRoot &&
    !isPrefabInnerChild &&
    node.childrenIds.length > 0;

  const entries: ContextMenuEntry[] = [
    { type: 'label', text: node.name },
  ];

  // Figma-style Select Layer submenu on Canvas
  if (surface === 'canvas' && overlappingNodeIds && overlappingNodeIds.length > 1) {
    entries.push({
      type: 'submenu',
      id: 'select-layer',
      label: t('contextMenu.selectLayer'),
      icon: <Layers className="w-3.5 h-3.5" />,
      badge: String(overlappingNodeIds.length),
      items: overlappingNodeIds.slice(0, 16).map((nid) => {
        const hitNode = nodes[nid];
        const hitIsPrefab = Boolean(instanceOwnership[nid]);
        return {
          type: 'item',
          id: `pick-layer-${nid}`,
          label: hitNode?.name ?? nid,
          icon: hitIsPrefab ? (
            <Box className="w-3.5 h-3.5 text-purple-400" />
          ) : (
            <Square className="w-3 h-3" />
          ),
          checked: nid === targetNodeId,
          onSelect: () => state.selectNodes([nid]),
        };
      }),
    });
    entries.push({ type: 'separator' });
  }

  // Edit / Clipboard group
  entries.push(
    {
      type: 'item',
      id: 'node-cut',
      label: t('contextMenu.cut'),
      icon: <Scissors className="w-3.5 h-3.5" />,
      shortcut: 'Mod+X',
      disabled: isRoot || isLocked || isPrefabInnerChild,
      onSelect: () => state.cutSelectedNodes([targetNodeId]),
    },
    {
      type: 'item',
      id: 'node-copy',
      label: t('contextMenu.copy'),
      icon: <Copy className="w-3.5 h-3.5" />,
      shortcut: 'Mod+C',
      disabled: isRoot || isPrefabInnerChild,
      onSelect: () => {
        if (state.copySelectedNodes([targetNodeId])) {
          state.showToast(t('contextMenu.toastNodesCopied', { count: 1 }));
        }
      },
    },
    {
      type: 'item',
      id: 'node-paste',
      label:
        surface === 'hierarchy'
          ? t('contextMenu.pasteAsChild')
          : t('contextMenu.paste'),
      icon: <ClipboardPaste className="w-3.5 h-3.5" />,
      shortcut: 'Mod+V',
      disabled: !state.nodeClipboard || isPrefabInnerChild,
      onSelect: () => {
        state.pasteNodes({
          parentId: surface === 'hierarchy' ? targetNodeId : node.parentId ?? editableRootId,
        });
      },
    }
  );

  if (surface === 'canvas' && canvasClickYUp && state.nodeClipboard && !isPrefabInnerChild) {
    entries.push({
      type: 'item',
      id: 'node-paste-here',
      label: t('contextMenu.pasteHere'),
      icon: <ClipboardPaste className="w-3.5 h-3.5" />,
      onSelect: () => {
        state.pasteNodes({
          parentId: isRoot ? editableRootId : node.parentId ?? editableRootId,
          position: canvasClickYUp,
        });
      },
    });
  }

  entries.push(
    {
      type: 'item',
      id: 'node-duplicate',
      label: t('contextMenu.duplicate'),
      icon: <Copy className="w-3.5 h-3.5" />,
      shortcut: 'Mod+D',
      disabled: isRoot || isPrefabInnerChild,
      onSelect: () => {
        state.selectNodes([targetNodeId]);
        state.duplicateSelectedNode();
      },
    },
    {
      type: 'item',
      id: 'node-rename',
      label: t('contextMenu.rename'),
      icon: <Pencil className="w-3.5 h-3.5" />,
      disabled: isPrefabInnerChild,
      onSelect: () => {
        void (async () => {
          const next = await openPromptDialog({
            title: t('contextMenu.rename'),
            message: t('contextMenu.rename'),
            defaultValue: node.name,
            confirmLabel: t('common.rename'),
          });
          if (next?.trim()) {
            const stNow = useStudioStore.getState();
            if (isRoot && !stNow.editingPrefabId && stNow.activeScreenId) {
              stNow.renameScreen(stNow.activeScreenId, next.trim());
            } else {
              stNow.updateNodeMeta(targetNodeId, { name: next.trim() });
            }
          }
        })();
      },
    }
  );

  // Copy / Paste Style
  if (hasStyleSource || state.styleClipboard) {
    entries.push({ type: 'separator' });
    if (hasStyleSource) {
      entries.push({
        type: 'item',
        id: 'node-copy-style',
        label: t('contextMenu.copyStyle'),
        icon: <Paintbrush className="w-3.5 h-3.5" />,
        onSelect: () => {
          if (state.copyNodeStyle(targetNodeId)) {
            state.showToast(t('contextMenu.toastStyleCopied'));
          }
        },
      });
    }
    if (state.styleClipboard && !isPrefabInnerChild) {
      entries.push({
        type: 'item',
        id: 'node-paste-style',
        label: t('contextMenu.pasteStyle'),
        icon: <Paintbrush className="w-3.5 h-3.5" />,
        onSelect: () => {
          if (state.pasteNodeStyle([targetNodeId])) {
            state.showToast(t('contextMenu.toastStylePasted'));
          }
        },
      });
    }
  }

  // Add Child
  if (!isPrefabInnerChild) {
    entries.push({ type: 'separator' });
    entries.push({
      type: 'submenu',
      id: 'node-add-child',
      label: t('contextMenu.addChild'),
      icon: <Plus className="w-3.5 h-3.5" />,
      items: buildWidgetAddItems((widget) => {
        state.addWidgetNode(widget, targetNodeId);
      }, state.advancedMode),
    });
  }

  // Order / Layering
  if (!isRoot && !isPrefabInnerChild) {
    entries.push({
      type: 'submenu',
      id: 'node-order',
      label: t('contextMenu.orderLayer'),
      icon: <Layers className="w-3.5 h-3.5" />,
      disabled: !canReorder,
      items: [
        {
          type: 'item',
          id: 'order-front',
          label: t('contextMenu.bringToFront'),
          icon: <ArrowUpToLine className="w-3.5 h-3.5" />,
          disabled: !canMoveForward,
          onSelect: () => state.reorderNode(targetNodeId, 'front'),
        },
        {
          type: 'item',
          id: 'order-forward',
          label: t('contextMenu.bringForward'),
          icon: <ArrowUp className="w-3.5 h-3.5" />,
          disabled: !canMoveForward,
          onSelect: () => state.reorderNode(targetNodeId, 'forward'),
        },
        {
          type: 'item',
          id: 'order-backward',
          label: t('contextMenu.sendBackward'),
          icon: <ArrowDown className="w-3.5 h-3.5" />,
          disabled: !canMoveBackward,
          onSelect: () => state.reorderNode(targetNodeId, 'backward'),
        },
        {
          type: 'item',
          id: 'order-back',
          label: t('contextMenu.sendToBack'),
          icon: <ArrowDownToLine className="w-3.5 h-3.5" />,
          disabled: !canMoveBackward,
          onSelect: () => state.reorderNode(targetNodeId, 'back'),
        },
      ],
    });
  }

  // RectTransform & Single-Node Align availability
  const activeScreen = state.activeScreenId
    ? state.project.screens[state.activeScreenId]
    : null;
  const isLockedFullScreen =
    !state.editingPrefabId &&
    activeScreen?.kind === 'screen' &&
    !activeScreen?.unityPrefabLink &&
    isRoot;

  // Figma-style Single-Node Align to Parent (or Canvas for movable Popup root)
  if (!isLockedFullScreen && !isNodeEffectivelyLocked(targetNodeId, nodes)) {
    entries.push({
      type: 'submenu',
      id: 'single-align',
      label: t('contextMenu.align'),
      icon: <AlignStartHorizontal className="w-3.5 h-3.5" />,
      items: [
        {
          type: 'item',
          id: 'single-align-left',
          label: t('contextMenu.alignLeft'),
          icon: <AlignStartVertical className="w-3.5 h-3.5" />,
          shortcut: 'Alt+A',
          onSelect: () => state.alignNodes([targetNodeId], 'left'),
        },
        {
          type: 'item',
          id: 'single-align-center-h',
          label: t('contextMenu.alignCenterH'),
          icon: <AlignCenterVertical className="w-3.5 h-3.5" />,
          shortcut: 'Alt+H',
          onSelect: () => state.alignNodes([targetNodeId], 'centerH'),
        },
        {
          type: 'item',
          id: 'single-align-right',
          label: t('contextMenu.alignRight'),
          icon: <AlignEndVertical className="w-3.5 h-3.5" />,
          shortcut: 'Alt+D',
          onSelect: () => state.alignNodes([targetNodeId], 'right'),
        },
        { type: 'separator' },
        {
          type: 'item',
          id: 'single-align-top',
          label: t('contextMenu.alignTop'),
          icon: <AlignStartHorizontal className="w-3.5 h-3.5" />,
          shortcut: 'Alt+W',
          onSelect: () => state.alignNodes([targetNodeId], 'top'),
        },
        {
          type: 'item',
          id: 'single-align-center-v',
          label: t('contextMenu.alignCenterV'),
          icon: <AlignCenterHorizontal className="w-3.5 h-3.5" />,
          shortcut: 'Alt+V',
          onSelect: () => state.alignNodes([targetNodeId], 'centerV'),
        },
        {
          type: 'item',
          id: 'single-align-bottom',
          label: t('contextMenu.alignBottom'),
          icon: <AlignEndHorizontal className="w-3.5 h-3.5" />,
          shortcut: 'Alt+S',
          onSelect: () => state.alignNodes([targetNodeId], 'bottom'),
        },
      ],
    });
  }

  // RectTransform quick submenu
  if (!isLockedFullScreen) {
    const stretchPreset = UNITY_ANCHOR_PRESETS.find((p) => p.id === 'stretch-stretch');
    const centerPreset = UNITY_ANCHOR_PRESETS.find((p) => p.id === 'middle-center');
    entries.push({
      type: 'submenu',
      id: 'node-recttransform',
      label: t('contextMenu.rectTransform'),
      icon: <Move className="w-3.5 h-3.5" />,
      items: [
        ...(stretchPreset
          ? [
              {
                type: 'item' as const,
                id: 'rt-stretch',
                label: t('contextMenu.stretchToFill'),
                disabled: isLocked,
                onSelect: () =>
                  state.applyNodeAnchorPreset(targetNodeId, stretchPreset, {
                    alsoSetPivot: true,
                    alsoSetPosition: true,
                  }),
              },
            ]
          : []),
        ...(centerPreset
          ? [
              {
                type: 'item' as const,
                id: 'rt-center',
                label: t('contextMenu.centerInParent'),
                disabled: isLocked,
                onSelect: () =>
                  state.applyNodeAnchorPreset(targetNodeId, centerPreset, {
                    alsoSetPivot: true,
                    alsoSetPosition: true,
                  }),
              },
            ]
          : []),
        ...(!isRoot
          ? [
              {
                type: 'item' as const,
                id: 'rt-anchors-corners',
                label: t('contextMenu.anchorsToCorners'),
                disabled: isLocked,
                onSelect: () => state.anchorsToCorners(targetNodeId),
              },
            ]
          : []),
        ...(hasNativeSprite && !isRoot
          ? [
              {
                type: 'item' as const,
                id: 'rt-native-size',
                label: t('contextMenu.setNativeSize'),
                icon: <ImageIcon className="w-3.5 h-3.5" />,
                disabled: isLocked,
                onSelect: () => {
                  if (state.setImageNativeSize(targetNodeId)) {
                    state.showToast(t('contextMenu.toastNativeSizeApplied'));
                  }
                },
              },
            ]
          : []),
        { type: 'separator' },
        {
          type: 'item',
          id: 'rt-reset-pos-rot',
          label: t('contextMenu.resetPosRot'),
          icon: <RotateCcw className="w-3.5 h-3.5" />,
          disabled: isLocked,
          onSelect: () =>
            state.updateNodeRectTransform(targetNodeId, (rt) => ({
              ...rt,
              anchoredPosition: { x: 0, y: 0 },
              rotationZ: 0,
            })),
        },
        {
          type: 'item',
          id: 'rt-copy',
          label: t('contextMenu.copyRectTransform'),
          icon: <Copy className="w-3.5 h-3.5" />,
          onSelect: () => {
            if (state.copyRectTransform(targetNodeId)) {
              state.showToast(t('contextMenu.toastRectCopied'));
            }
          },
        },
        {
          type: 'item',
          id: 'rt-paste',
          label: t('contextMenu.pasteRectTransform'),
          icon: <ClipboardPaste className="w-3.5 h-3.5" />,
          disabled: isLocked || !state.rectTransformClipboard,
          onSelect: () => {
            if (state.pasteRectTransform(targetNodeId)) {
              state.showToast(t('contextMenu.toastRectPasted'));
            }
          },
        },
      ],
    });
  }

  // Container Wrap / Unwrap & Template / Prefab actions
  entries.push({ type: 'separator' });

  if (!isRoot && !isPrefabInnerChild) {
    entries.push({
      type: 'item',
      id: 'node-wrap',
      label: t('contextMenu.wrapInContainer'),
      icon: <FolderPlus className="w-3.5 h-3.5" />,
      disabled: isLocked,
      onSelect: () => {
        void (async () => {
          const name = await openPromptDialog({
            title: t('contextMenu.wrapInContainer'),
            message: t('contextMenu.wrapInContainer'),
            defaultValue: `${node.name}_Container`,
            confirmLabel: t('common.create'),
          });
          if (name) {
            useStudioStore.getState().wrapNodesInContainer([targetNodeId], name);
          }
        })();
      },
    });
  }

  if (canUnwrap) {
    entries.push({
      type: 'item',
      id: 'node-unwrap',
      label: t('contextMenu.unwrapContainer'),
      icon: <Ungroup className="w-3.5 h-3.5" />,
      onSelect: () => state.unwrapContainerNode(targetNodeId),
    });
  }

  if (ownership) {
    entries.push(
      {
        type: 'item',
        id: 'prefab-edit-source',
        label: t('contextMenu.editTemplateSource'),
        icon: <Pencil className="w-3.5 h-3.5" />,
        onSelect: () => state.openPrefabForEditing(ownership.prefabId),
      },
      ...(overridesCount > 0
        ? [
            {
              type: 'item' as const,
              id: 'prefab-apply',
              label: t('contextMenu.applyOverrides'),
              icon: <Upload className="w-3.5 h-3.5" />,
              onSelect: () =>
                state.applyPrefabOverridesToSource(ownership.instanceRootId),
            },
            {
              type: 'item' as const,
              id: 'prefab-revert',
              label: t('contextMenu.revertOverrides'),
              icon: <RotateCcw className="w-3.5 h-3.5" />,
              onSelect: () =>
                state.revertAllPrefabOverrides(ownership.instanceRootId),
            },
          ]
        : []),
      {
        type: 'item',
        id: 'prefab-unpack',
        label: t('contextMenu.unpackTemplate'),
        icon: <Unlink className="w-3.5 h-3.5" />,
        onSelect: () => state.unpackPrefabInstance(ownership.instanceRootId),
      }
    );
  } else if (!isRoot) {
    entries.push({
      type: 'item',
      id: 'node-create-template',
      label: t('contextMenu.createTemplate'),
      icon: <Package className="w-3.5 h-3.5" />,
      onSelect: () => {
        void (async () => {
          const name = await openPromptDialog({
            title: t('hierarchy.groupNodeAsTemplateTooltip'),
            message: t('hierarchy.groupNodeAsTemplateTooltip'),
            defaultValue: node.name || 'NewTemplate',
            confirmLabel: t('common.create'),
          });
          if (name) {
            useStudioStore.getState().groupNodeAsPrefab(targetNodeId, name);
          }
        })();
      },
    });
  }

  // Visibility, Active, Lock
  entries.push(
    { type: 'separator' },
    {
      type: 'item',
      id: 'node-toggle-active',
      label: node.active
        ? t('contextMenu.deactivateUnity')
        : t('contextMenu.setActiveUnity'),
      icon: <Power className="w-3.5 h-3.5" />,
      onSelect: () => state.updateNodeMeta(targetNodeId, { active: !node.active }),
    },
    ...(!isPrefabInnerChild
      ? [
          {
            type: 'item' as const,
            id: 'node-toggle-lock',
            label: node.locked ? t('contextMenu.unlock') : t('contextMenu.lock'),
            icon: node.locked ? (
              <Unlock className="w-3.5 h-3.5" />
            ) : (
              <Lock className="w-3.5 h-3.5" />
            ),
            onSelect: () =>
              state.updateNodeMeta(targetNodeId, { locked: !node.locked }),
          },
        ]
      : []),
    {
      type: 'item',
      id: 'node-toggle-editor-hide',
      label: isEditorHidden
        ? t('contextMenu.showInEditor')
        : t('contextMenu.hideInEditor'),
      icon: isEditorHidden ? (
        <Eye className="w-3.5 h-3.5" />
      ) : (
        <EyeOff className="w-3.5 h-3.5" />
      ),
      onSelect: () => state.toggleEditorNodeHidden(targetNodeId),
    }
  );

  // Navigation / Hierarchy / Comments
  entries.push({ type: 'separator' });

  if (surface === 'canvas') {
    entries.push({
      type: 'item',
      id: 'node-reveal-hierarchy',
      label: t('contextMenu.revealInHierarchy'),
      icon: <FolderKanban className="w-3.5 h-3.5" />,
      onSelect: () => state.revealNodeInHierarchy(targetNodeId),
    });
  } else {
    if (node.childrenIds.length > 0 && onToggleSubtreeCollapse) {
      entries.push({
        type: 'item',
        id: 'node-toggle-subtree',
        label: isSubtreeCollapsed
          ? t('contextMenu.expandSubtree')
          : t('contextMenu.collapseSubtree'),
        icon: isSubtreeCollapsed ? (
          <FolderPlus className="w-3.5 h-3.5" />
        ) : (
          <FolderMinus className="w-3.5 h-3.5" />
        ),
        onSelect: onToggleSubtreeCollapse,
      });
    }
    entries.push({
      type: 'item',
      id: 'node-focus-canvas',
      label: t('contextMenu.focusInCanvas'),
      icon: <Crosshair className="w-3.5 h-3.5" />,
      shortcut: 'Shift+2',
      onSelect: () => {
        state.selectNodes([targetNodeId]);
        requestAnimationFrame(() =>
          window.__uistudioViewport?.zoomToSelection()
        );
      },
    });
  }

  if (surface === 'canvas') {
    entries.push({
      type: 'item',
      id: 'node-zoom-selection',
      label: t('viewport.zoomToSelection'),
      icon: <Crosshair className="w-3.5 h-3.5" />,
      shortcut: 'Shift+2',
      onSelect: () => window.__uistudioViewport?.zoomToSelection(),
    });
  }

  if (!state.editingPrefabId && state.activeScreenId && onAddNote) {
    entries.push({
      type: 'item',
      id: 'node-add-note',
      label: t('contextMenu.addNoteToNode', { name: node.name }),
      icon: <MessageSquarePlus className="w-3.5 h-3.5" />,
      onSelect: () => onAddNote(targetNodeId, node.name),
    });
  }

  entries.push(
    {
      type: 'item',
      id: 'node-export-image',
      label: t('contextMenu.exportAsImage'),
      icon: <ImageIcon className="w-3.5 h-3.5" />,
      onSelect: () => {
        const st = useStudioStore.getState();
        if (isRoot) {
          if (st.editingPrefabId) {
            st.openExportImageModal({
              kind: 'template',
              templateId: st.editingPrefabId,
            });
          } else if (st.activeScreenId) {
            st.openExportImageModal({
              kind: 'screen',
              screenId: st.activeScreenId,
              alternativeId: st.activeAlternativeId,
            });
          }
          return;
        }
        st.openExportImageModal({
          kind: 'nodes',
          ...(st.editingPrefabId
            ? { templateId: st.editingPrefabId }
            : {
                screenId: st.activeScreenId ?? undefined,
                alternativeId: st.activeAlternativeId,
              }),
          nodeIds: [targetNodeId],
          label: node.name,
        });
      },
    },
    {
      type: 'item',
      id: 'node-copy-name',
      label: t('contextMenu.copyName'),
      icon: <Clipboard className="w-3.5 h-3.5" />,
      onSelect: () => {
        void copyTextToClipboard(node.name).then((ok) => {
          if (ok) state.showToast(t('contextMenu.toastCopied'));
        });
      },
    },
    {
      type: 'item',
      id: 'node-copy-path',
      label: t('contextMenu.copyHierarchyPath'),
      icon: <SlidersHorizontal className="w-3.5 h-3.5" />,
      onSelect: () => {
        const path = getNodeHierarchyPath(nodes, targetNodeId);
        void copyTextToClipboard(path.fullPath).then((ok) => {
          if (ok) state.showToast(t('contextMenu.toastCopied'));
        });
      },
    }
  );

  if (!isRoot && !isPrefabInnerChild) {
    entries.push(
      { type: 'separator' },
      {
        type: 'item',
        id: 'node-delete',
        label: t('contextMenu.delete'),
        icon: <Trash2 className="w-3.5 h-3.5" />,
        shortcut: 'Del',
        danger: true,
        disabled: isLocked,
        onSelect: () => requestDeleteNodesSafe([targetNodeId]),
      }
    );
  }

  return entries;
}
