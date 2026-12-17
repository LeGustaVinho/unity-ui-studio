import React, { useEffect, useMemo } from 'react';
import {
  Handle,
  NodeProps,
  Position,
  useUpdateNodeInternals,
} from '@xyflow/react';
import {
  computeCanvasMetrics,
  expandNodeTreeWithPrefabs,
  resolveTreeLayout,
} from '@unity-ui-studio/layout-engine';
import { ScreenDocument, ScreenTransition } from '@unity-ui-studio/schema';
import {
  getScreenVariantView,
  useStudioStore,
} from '../../store/useStudioStore';
import { openPromptDialog } from '../../store/useDialogStore';
import { NodeRenderer } from '../../components/canvas/NodeRenderer';
import { rgbaToCss } from '../../utils/color';
import { measureBrowserText } from '../../utils/textMeasure';
import {
  Activity,
  AlertTriangle,
  CornerDownLeft,
  GitBranch,
  Palette,
  Pencil,
  Plus,
  Smartphone,
  SquareStack,
  XCircle,
} from 'lucide-react';
import { useI18n } from '../../i18n';

export interface ScreenFlowNodeData extends Record<string, unknown> {
  screen: ScreenDocument;
  featureName: string;
  featureColor: string;
  transitions: ScreenTransition[];
  previewAltId: string | null;
  onChangePreviewAlt: (screenId: string, altId: string | null) => void;
}

export const ScreenFlowNode: React.FC<NodeProps> = ({
  id,
  data,
  selected,
}) => {
  const { t } = useI18n();
  const updateNodeInternals = useUpdateNodeInternals();
  const {
    screen,
    featureName,
    featureColor,
    transitions,
    previewAltId,
    onChangePreviewAlt,
  } = data as ScreenFlowNodeData;

  const project = useStudioStore((s) => s.project);
  const selectScreen = useStudioStore((s) => s.selectScreen);
  const addScreenAlternative = useStudioStore((s) => s.addScreenAlternative);
  const setMode = useStudioStore((s) => s.setMode);

  const altOrder =
    screen.alternativeOrder ?? Object.keys(screen.alternatives ?? {});
  const alternatives = altOrder
    .map((altId) => screen.alternatives?.[altId])
    .filter((a): a is NonNullable<typeof a> => Boolean(a));

  const effectiveAltId =
    previewAltId && screen.alternatives?.[previewAltId] ? previewAltId : null;
  const view = getScreenVariantView(screen, effectiveAltId)!;

  const metrics = useMemo(
    () =>
      computeCanvasMetrics(
        project.canvasConfig,
        project.canvasConfig.referenceResolution
      ),
    [project.canvasConfig]
  );

  const expanded = useMemo(
    () =>
      expandNodeTreeWithPrefabs(view.rootNodeId, view.nodes, project.prefabs),
    [view.rootNodeId, view.nodes, project.prefabs]
  );

  const layout = useMemo(
    () =>
      resolveTreeLayout(
        view.rootNodeId,
        expanded.nodes,
        {
          x: metrics.canvasWidth,
          y: metrics.canvasHeight,
        },
        {
          sprites: project.assets.sprites,
          fonts: project.assets.fonts,
          referencePixelsPerUnit: metrics.referencePixelsPerUnit,
          measureText: measureBrowserText,
        }
      ),
    [
      view.rootNodeId,
      expanded.nodes,
      metrics.canvasWidth,
      metrics.canvasHeight,
      metrics.referencePixelsPerUnit,
      project.assets.sprites,
      project.assets.fonts,
    ]
  );

  // Collect button nodes from the currently previewed variant (Default or Alternative/State)
  const buttonNodes = useMemo(() => {
    return Object.values(expanded.nodes).filter((n) =>
      n.components.some((c) => c.type === 'Button' && c.enabled)
    );
  }, [expanded.nodes]);

  const altIdsKey = alternatives.map((a) => a.id).join(',');
  const buttonIdsKey = buttonNodes.map((b) => b.id).join(',');

  useEffect(() => {
    updateNodeInternals(id);
  }, [id, effectiveAltId, altIdsKey, buttonIdsKey, updateNodeInternals]);

  const previewMaxW = 180;
  const previewMaxH = 290;
  const previewScale = Math.min(
    previewMaxW / Math.max(1, metrics.canvasWidth),
    previewMaxH / Math.max(1, metrics.canvasHeight)
  );
  const previewW = Math.round(metrics.canvasWidth * previewScale);
  const previewH = Math.round(metrics.canvasHeight * previewScale);

  const openInDesign = () => {
    selectScreen(screen.id, effectiveAltId);
    setMode('design');
  };

  return (
    <div
      onDoubleClick={openInDesign}
      className={`w-[248px] rounded-xl bg-[#1d1f27] border shadow-[0_14px_38px_rgba(0,0,0,0.55)] overflow-visible transition ${
        selected
          ? 'border-blue-400 ring-2 ring-blue-500/60'
          : 'border-zinc-700/90 hover:border-blue-400/70'
      }`}
    >
      {/* Incoming Target Handle */}
      <Handle
        type="target"
        position={Position.Left}
        id="screen-in"
        style={{
          width: 12,
          height: 12,
          background: screen.kind === 'popup' ? '#f59e0b' : '#3b82f6',
          border: '2px solid #18181b',
        }}
      />

      {/* Feature accent bar */}
      <div
        className="h-1.5 rounded-t-xl"
        style={{ backgroundColor: featureColor }}
      />

      {/* Card Header */}
      <div className="px-3 py-2 flex items-center justify-between gap-2 border-b border-zinc-800">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-medium text-zinc-400 truncate">
              {featureName}
            </span>
            <span
              className={`px-1.5 py-0.2 rounded text-[9px] font-bold uppercase shrink-0 ${
                screen.kind === 'screen'
                  ? 'bg-blue-600/25 text-blue-300 border border-blue-500/40'
                  : 'bg-amber-500/25 text-amber-300 border border-amber-500/40'
              }`}
            >
              {screen.kind === 'screen' ? '100%' : t('common.popup')}
            </span>
            {screen.unityPrefabLink?.mode === 'direct' && (
              <span
                title={t('flow.node.directTooltip', {
                  asset:
                    screen.unityPrefabLink.unityAssetPath ??
                    screen.unityPrefabLink.sourcePrefabName,
                  guid: screen.unityPrefabLink.unityPrefabGuid,
                })}
                className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded text-[8px] font-bold uppercase bg-red-500/25 text-red-200 border border-red-500/50 shrink-0"
              >
                <AlertTriangle className="w-2.5 h-2.5" />
                {t('common.direct')}
              </span>
            )}
            {screen.unityPrefabLink?.mode === 'variant' && (
              <span
                title={t('flow.node.variantTooltip', {
                  asset:
                    screen.unityPrefabLink.unityAssetPath ??
                    screen.unityPrefabLink.sourcePrefabName,
                  guid: screen.unityPrefabLink.unityPrefabGuid,
                })}
                className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded text-[8px] font-bold uppercase bg-cyan-500/20 text-cyan-200 border border-cyan-500/40 shrink-0"
              >
                <GitBranch className="w-2.5 h-2.5" />
                {t('common.variant')}
              </span>
            )}
          </div>
          <div className="text-xs font-semibold text-zinc-100 truncate flex items-center gap-1.5 mt-0.5">
            {screen.kind === 'screen' ? (
              <Smartphone className="w-3.5 h-3.5 text-blue-400 shrink-0" />
            ) : (
              <SquareStack className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            )}
            <span className="truncate">{screen.name}</span>
          </div>
        </div>
        <button
          onClick={openInDesign}
          title={t('flow.node.editDesignTooltip')}
          className="p-1.5 rounded bg-zinc-800 hover:bg-blue-600 text-zinc-300 hover:text-white cursor-pointer shrink-0"
        >
          <Pencil className="w-3 h-3" />
        </button>
      </div>

      {/* Alternatives / States Switcher + Direct Variant Target Handles */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="px-2.5 py-1.5 bg-[#181a21] border-b border-zinc-800 space-y-1"
      >
        <div className="relative flex items-center justify-between gap-1">
          <button
            type="button"
            onClick={() => onChangePreviewAlt(screen.id, null)}
            className={`px-1.5 py-0.5 rounded text-[9px] font-semibold cursor-pointer ${
              !effectiveAltId
                ? 'bg-blue-600/30 text-blue-200 border border-blue-500/40'
                : 'bg-zinc-900 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {t('common.default')}
          </button>
          <button
            type="button"
            onClick={() => {
              void (async () => {
                const name = await openPromptDialog({
                  title: t('dialog.addAlternativeTitle'),
                  message: t('flow.node.addAltPrompt', { name: screen.name }),
                  defaultValue: t('sidebar.addAlternativeDefault'),
                  confirmLabel: t('common.add'),
                });
                if (!name) return;
                const isState =
                  /state|estado|empty|vazio|vacío|vacio|load|carreg|carg|error|erro|disabled|desativ|deshab/i.test(
                    name
                  );
                const newAltId = addScreenAlternative(
                  screen.id,
                  name,
                  isState ? 'state' : 'visual',
                  'default'
                );
                if (newAltId) onChangePreviewAlt(screen.id, newAltId);
              })();
            }}
            title={t('flow.node.addAltTooltip')}
            className="px-1.5 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-[9px] flex items-center gap-0.5 cursor-pointer"
          >
            <Plus className="w-2.5 h-2.5" /> {t('flow.node.altShort')}
          </button>
          <Handle
            type="source"
            position={Position.Right}
            id="default-out"
            isConnectable={false}
            style={{
              width: 6,
              height: 6,
              right: -11,
              opacity: effectiveAltId ? 0.5 : 0,
              background: '#3b82f6',
              border: '1px solid #18181b',
              pointerEvents: 'none',
            }}
          />
        </div>

        {alternatives.length > 0 && (
          <div className="space-y-1 pt-0.5">
            {alternatives.map((alt) => {
              const isSel = effectiveAltId === alt.id;
              const isState = alt.kind === 'state';
              const hasAltOutgoing = transitions.some(
                (trItem) =>
                  trItem.sourceScreenId === screen.id &&
                  (trItem.sourceAlternativeId || null) === alt.id
              );
              return (
                <div
                  key={alt.id}
                  className={`relative flex items-center justify-between gap-1 px-2 py-0.5 rounded text-[10px] border transition ${
                    isSel
                      ? isState
                        ? 'bg-cyan-600/25 text-cyan-100 border-cyan-500/50'
                        : 'bg-purple-600/25 text-purple-100 border-purple-500/50'
                      : 'bg-zinc-900/90 text-zinc-300 border-zinc-800 hover:border-zinc-600'
                  }`}
                >
                  <Handle
                    type="target"
                    position={Position.Left}
                    id={`alt-in:${alt.id}`}
                    style={{
                      width: 10,
                      height: 10,
                      left: -13,
                      background: isState ? '#06b6d4' : '#a855f7',
                      border: '2px solid #18181b',
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => onChangePreviewAlt(screen.id, alt.id)}
                    className="flex-1 min-w-0 flex items-center gap-1 text-left cursor-pointer"
                  >
                    {isState ? (
                      <Activity className="w-2.5 h-2.5 text-cyan-400 shrink-0" />
                    ) : (
                      <Palette className="w-2.5 h-2.5 text-purple-400 shrink-0" />
                    )}
                    <span className="truncate">{alt.name}</span>
                  </button>
                  <span
                    className={`text-[8px] uppercase font-semibold shrink-0 ${
                      isState ? 'text-cyan-300/80' : 'text-purple-300/80'
                    }`}
                  >
                    {isState ? t('common.state') : t('common.visual')}
                  </span>
                  <Handle
                    type="source"
                    position={Position.Right}
                    id={`alt-out:${alt.id}`}
                    isConnectable={false}
                    style={{
                      width: 6,
                      height: 6,
                      right: -11,
                      opacity: !isSel && hasAltOutgoing ? 0.85 : 0,
                      background: isState ? '#06b6d4' : '#a855f7',
                      border: '1px solid #18181b',
                      pointerEvents: 'none',
                    }}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Live Miniature Canvas Preview */}
      <div className="p-3 flex justify-center bg-[#14151a]">
        <div
          className="relative checkerboard-bg rounded overflow-hidden border border-zinc-700/80 shadow-inner"
          style={{ width: previewW, height: previewH }}
        >
          {screen.kind === 'popup' && view.popupOptions && (
            <div
              className="absolute inset-0 pointer-events-none"
              style={{
                backgroundColor: rgbaToCss(view.popupOptions.backdropColor),
              }}
            />
          )}
          <div
            className="pointer-events-none"
            style={{
              width: metrics.canvasWidth,
              height: metrics.canvasHeight,
              transform: `scale(${previewScale})`,
              transformOrigin: 'top left',
            }}
          >
            <NodeRenderer
              nodeId={view.rootNodeId}
              nodes={expanded.nodes}
              layout={layout}
              sprites={project.assets.sprites}
              fonts={project.assets.fonts}
              tmpStyles={project.assets.tmpStyles}
              showSpecialFxPlaceholders={false}
              referencePixelsPerUnit={metrics.referencePixelsPerUnit}
            />
          </div>
        </div>
      </div>

      {/* Button Output Handles (Drag from any button to wire transitions!) */}
      <div className="px-2.5 py-2 border-t border-zinc-800 space-y-1 bg-[#191b22] rounded-b-xl">
        <div className="text-[10px] uppercase font-semibold text-zinc-500 px-1">
          {t('flow.node.buttonsHeader')}
        </div>
        {buttonNodes.length === 0 ? (
          <div className="text-[10px] text-zinc-500 px-1 py-0.5">
            {t('flow.node.noButtons', {
              kind:
                screen.kind === 'popup'
                  ? t('common.popup')
                  : t('common.screen'),
            })}
          </div>
        ) : (
          buttonNodes.map((btn) => {
            const tr = transitions.find(
              (trItem) =>
                trItem.sourceScreenId === screen.id &&
                (trItem.sourceAlternativeId || null) === effectiveAltId &&
                trItem.sourceButtonNodeId === btn.id
            );
            const targetScreen = tr?.targetScreenId
              ? project.screens[tr.targetScreenId]
              : null;
            const targetAlt =
              targetScreen && tr?.targetAlternativeId
                ? targetScreen.alternatives?.[tr.targetAlternativeId] ?? null
                : null;
            const sourceHandleId = effectiveAltId
              ? `altbtn:${effectiveAltId}:${btn.id}`
              : `btn:${btn.id}`;
            return (
              <div
                key={btn.id}
                className="relative flex items-center justify-between gap-1 px-2 py-1 rounded bg-zinc-900 border border-zinc-800 text-[11px]"
              >
                <span className="truncate text-zinc-200 max-w-[130px]">
                  {btn.name}
                </span>
                {tr?.action === 'closePopup' ? (
                  <span className="flex items-center gap-0.5 text-[9px] text-amber-300 font-semibold shrink-0">
                    <XCircle className="w-3 h-3" /> {t('common.close')}
                  </span>
                ) : tr?.action === 'goBack' ? (
                  <span className="flex items-center gap-0.5 text-[9px] text-zinc-300 font-semibold shrink-0">
                    <CornerDownLeft className="w-3 h-3" /> {t('common.back')}
                  </span>
                ) : targetAlt ? (
                  <span
                    className={`truncate max-w-[78px] px-1 rounded text-[9px] font-semibold shrink-0 ${
                      targetAlt.kind === 'state'
                        ? 'bg-cyan-500/20 text-cyan-200'
                        : 'bg-purple-500/20 text-purple-200'
                    }`}
                    title={targetAlt.name}
                  >
                    {targetAlt.name}
                  </span>
                ) : null}

                <Handle
                  type="source"
                  position={Position.Right}
                  id={sourceHandleId}
                  style={{
                    width: 10,
                    height: 10,
                    right: -13,
                    background: targetAlt
                      ? targetAlt.kind === 'state'
                        ? '#06b6d4'
                        : '#a855f7'
                      : tr?.action === 'openPopup'
                        ? '#f59e0b'
                        : tr?.action === 'openScreen'
                          ? '#3b82f6'
                          : '#71717a',
                    border: '2px solid #18181b',
                  }}
                />
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
