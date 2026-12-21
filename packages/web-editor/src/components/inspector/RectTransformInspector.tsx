import React, { useState } from 'react';
import { RectTransformData } from '@unity-ui-studio/schema';
import {
  ComputedRect,
  DrivenRectInfo,
  findMatchingAnchorPreset,
  UNITY_ANCHOR_PRESETS,
} from '@unity-ui-studio/layout-engine';
import { useStudioStore } from '../../store/useStudioStore';
import {
  Anchor,
  ClipboardPaste,
  Copy,
  FlipHorizontal2,
  FlipVertical2,
  Lock,
  Maximize2,
  RotateCcw,
} from 'lucide-react';
import { type TranslationKey, useI18n } from '../../i18n';
import { openContextMenuFromEvent } from '../../store/useContextMenuStore';
import { copyTextToClipboard } from '../../utils/clipboard';
import { ScrubNumberField } from './ScrubNumberInput';

interface RectTransformInspectorProps {
  nodeId: string;
  rt: RectTransformData;
  computed: ComputedRect | undefined;
  lockedFullScreen: boolean;
  drivenBy?: DrivenRectInfo;
  advancedMode: boolean;
}

const NumField: React.FC<{
  label: string;
  value: number;
  step?: number;
  min?: number;
  max?: number;
  dragSpeed?: number;
  precision?: number;
  disabled?: boolean;
  onChange: (v: number) => void;
}> = React.memo(
  ({
    label,
    value,
    step = 1,
    min,
    max,
    dragSpeed,
    precision = 2,
    disabled,
    onChange,
  }) => (
    <ScrubNumberField
      label={label}
      layout="inline"
      value={value}
      step={step}
      min={min}
      max={max}
      dragSpeed={dragSpeed}
      precision={precision}
      disabled={disabled}
      onChange={onChange}
    />
  )
);

export const RectTransformInspector: React.FC<RectTransformInspectorProps> = React.memo(({
  nodeId,
  rt,
  computed,
  lockedFullScreen,
  drivenBy,
  advancedMode,
}) => {
  const { t } = useI18n();
  const [presetOpen, setPresetOpen] = useState(false);
  const [anchorsExpanded, setAnchorsExpanded] = useState(false);

  const setAdvancedMode = useStudioStore((s) => s.setAdvancedMode);
  const updateNodeRectTransform = useStudioStore(
    (s) => s.updateNodeRectTransform
  );
  const applyNodeAnchorPreset = useStudioStore((s) => s.applyNodeAnchorPreset);
  const applyNodeStretchOffsets = useStudioStore(
    (s) => s.applyNodeStretchOffsets
  );
  const reanchorNode = useStudioStore((s) => s.reanchorNode);
  const repivotNode = useStudioStore((s) => s.repivotNode);

  const matchingPreset = React.useMemo(
    () => findMatchingAnchorPreset(rt),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rt.anchorMin.x, rt.anchorMin.y, rt.anchorMax.x, rt.anchorMax.y]
  );
  const stretchedX = computed?.isStretchedX ?? Math.abs(rt.anchorMax.x - rt.anchorMin.x) > 1e-4;
  const stretchedY = computed?.isStretchedY ?? Math.abs(rt.anchorMax.y - rt.anchorMin.y) > 1e-4;
  const offsets = computed?.stretchOffsets ?? {
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
  };

  const lockPosX = lockedFullScreen || Boolean(drivenBy?.posX);
  const lockPosY = lockedFullScreen || Boolean(drivenBy?.posY);
  const lockW = lockedFullScreen || Boolean(drivenBy?.width);
  const lockH = lockedFullScreen || Boolean(drivenBy?.height);
  const lockAnchors = lockedFullScreen || Boolean(drivenBy?.anchors);

  return (
    <div className="border-b border-zinc-800 p-3 space-y-2.5">
      <div
        onContextMenu={(e) => {
          const st = useStudioStore.getState();
          const stretchPreset = UNITY_ANCHOR_PRESETS.find(
            (p) => p.id === 'stretch-stretch'
          );
          const centerPreset = UNITY_ANCHOR_PRESETS.find(
            (p) => p.id === 'middle-center'
          );
          openContextMenuFromEvent(
            e,
            [
              { type: 'label', text: 'RectTransform' },
              {
                type: 'item',
                id: 'rt-hdr-reset',
                label: t('contextMenu.resetRectTransform'),
                icon: <RotateCcw className="w-3.5 h-3.5" />,
                disabled: lockedFullScreen,
                onSelect: () => st.resetNodeRectTransform(nodeId),
              },
              ...(stretchPreset
                ? [
                    {
                      type: 'item' as const,
                      id: 'rt-hdr-stretch',
                      label: t('contextMenu.stretchToFill'),
                      icon: <Maximize2 className="w-3.5 h-3.5" />,
                      disabled: lockAnchors,
                      onSelect: () =>
                        applyNodeAnchorPreset(nodeId, stretchPreset, {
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
                      id: 'rt-hdr-center',
                      label: t('contextMenu.centerInParent'),
                      icon: <Anchor className="w-3.5 h-3.5" />,
                      disabled: lockAnchors,
                      onSelect: () =>
                        applyNodeAnchorPreset(nodeId, centerPreset, {
                          alsoSetPivot: true,
                          alsoSetPosition: true,
                        }),
                    },
                  ]
                : []),
              {
                type: 'item',
                id: 'rt-hdr-corners',
                label: t('contextMenu.anchorsToCorners'),
                icon: <Anchor className="w-3.5 h-3.5" />,
                disabled: lockAnchors,
                onSelect: () => st.anchorsToCorners(nodeId),
              },
              { type: 'separator' },
              {
                type: 'item',
                id: 'rt-hdr-copy',
                label: t('contextMenu.copyRectTransform'),
                icon: <Copy className="w-3.5 h-3.5" />,
                onSelect: () => {
                  if (st.copyRectTransform(nodeId)) {
                    st.showToast(t('contextMenu.toastRectCopied'));
                  }
                },
              },
              {
                type: 'item',
                id: 'rt-hdr-paste',
                label: t('contextMenu.pasteRectTransform'),
                icon: <ClipboardPaste className="w-3.5 h-3.5" />,
                disabled: lockedFullScreen || !st.rectTransformClipboard,
                onSelect: () => {
                  if (st.pasteRectTransform(nodeId)) {
                    st.showToast(t('contextMenu.toastRectPasted'));
                  }
                },
              },
              {
                type: 'item',
                id: 'rt-hdr-copy-json',
                label: t('contextMenu.copyGeometryJson'),
                icon: <Copy className="w-3.5 h-3.5" />,
                onSelect: () => {
                  void copyTextToClipboard(JSON.stringify(rt, null, 2)).then(
                    (ok) => {
                      if (ok) st.showToast(t('contextMenu.toastCopied'));
                    }
                  );
                },
              },
            ],
            { testId: 'ctx-recttransform-header' }
          );
        }}
        className="flex items-center justify-between gap-2"
      >
        <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-300">
          RectTransform
        </span>
        {lockedFullScreen && (
          <span className="flex items-center gap-1 text-[10px] text-blue-300 bg-blue-500/15 px-1.5 py-0.5 rounded">
            <Lock className="w-2.5 h-2.5" /> {t('rectTransform.screenLocked')}
          </span>
        )}
      </div>

      {drivenBy && !lockedFullScreen && (
        <div className="px-2 py-1.5 rounded-lg bg-indigo-950/50 border border-indigo-500/35 text-[10px] text-indigo-200 flex items-center justify-between gap-2">
          <span>
            {drivenBy.componentType === 'ContentSizeFitter' ||
            drivenBy.componentType === 'AspectRatioFitter'
              ? t('rectTransform.sizeDrivenBy', {
                  axes:
                    drivenBy.width && drivenBy.height
                      ? t('rectTransform.widthAndHeight')
                      : drivenBy.width
                        ? t('rectTransform.width')
                        : drivenBy.height
                          ? t('rectTransform.height')
                          : t('rectTransform.size'),
                  component: drivenBy.componentType,
                })
              : advancedMode
                ? t('rectTransform.someValuesDrivenBy', {
                    component: drivenBy.componentType,
                  })
                : t('rectTransform.controlledByParentLayout')}
          </span>
          {!advancedMode &&
            drivenBy.componentType !== 'ContentSizeFitter' && (
              <button
                onClick={() => setAdvancedMode(true)}
                className="text-indigo-300 hover:text-white underline shrink-0 cursor-pointer"
              >
                {t('rectTransform.enableAdvanced')}
              </button>
            )}
        </div>
      )}

      {/* Anchor Preset Button + Dynamic Unity Fields */}
      <div className="flex items-start gap-2.5">
        {/* Iconic Unity Anchor Preset Selector */}
        <div className="relative">
          <button
            disabled={lockAnchors}
            onClick={() => setPresetOpen((v) => !v)}
            onContextMenu={(e) => {
              const st = useStudioStore.getState();
              const quickIds = [
                'stretch-stretch',
                'middle-center',
                'top-stretch',
                'bottom-stretch',
                'left-stretch',
                'right-stretch',
                'top-left',
                'top-right',
                'bottom-left',
                'bottom-right',
              ];
              const quickPresets = quickIds
                .map((pid) => UNITY_ANCHOR_PRESETS.find((p) => p.id === pid))
                .filter((p): p is NonNullable<typeof p> => Boolean(p));
              openContextMenuFromEvent(
                e,
                [
                  {
                    type: 'submenu',
                    id: 'anchor-quick-presets',
                    label: t('contextMenu.quickAnchors'),
                    icon: <Anchor className="w-3.5 h-3.5" />,
                    disabled: lockAnchors,
                    items: quickPresets.map((p) => ({
                      type: 'item',
                      id: `anchor-preset-${p.id}`,
                      label: t(`anchorPresets.${p.id}.label` as TranslationKey),
                      checked: matchingPreset?.id === p.id,
                      onSelect: () =>
                        applyNodeAnchorPreset(nodeId, p, {
                          alsoSetPivot: true,
                          alsoSetPosition: true,
                        }),
                    })),
                  },
                  {
                    type: 'item',
                    id: 'anchor-to-corners',
                    label: t('contextMenu.anchorsToCorners'),
                    icon: <Maximize2 className="w-3.5 h-3.5" />,
                    disabled: lockAnchors,
                    onSelect: () => st.anchorsToCorners(nodeId),
                  },
                  { type: 'separator' },
                  {
                    type: 'item',
                    id: 'anchor-reset-pivot',
                    label: t('contextMenu.resetPivot'),
                    icon: <RotateCcw className="w-3.5 h-3.5" />,
                    disabled: lockedFullScreen,
                    onSelect: () => repivotNode(nodeId, { x: 0.5, y: 0.5 }),
                  },
                  {
                    type: 'item',
                    id: 'anchor-reset-rot',
                    label: t('contextMenu.resetRotation'),
                    icon: <RotateCcw className="w-3.5 h-3.5" />,
                    disabled: lockedFullScreen,
                    onSelect: () =>
                      updateNodeRectTransform(nodeId, (cur) => ({
                        ...cur,
                        rotationZ: 0,
                      })),
                  },
                  {
                    type: 'item',
                    id: 'anchor-reset-scale',
                    label: t('contextMenu.resetScale'),
                    icon: <RotateCcw className="w-3.5 h-3.5" />,
                    disabled: lockedFullScreen,
                    onSelect: () =>
                      updateNodeRectTransform(nodeId, (cur) => ({
                        ...cur,
                        scale: { x: 1, y: 1 },
                      })),
                  },
                  { type: 'separator' },
                  {
                    type: 'item',
                    id: 'anchor-flip-x',
                    label: t('contextMenu.flipX'),
                    icon: <FlipHorizontal2 className="w-3.5 h-3.5" />,
                    disabled: lockedFullScreen,
                    onSelect: () =>
                      updateNodeRectTransform(nodeId, (cur) => ({
                        ...cur,
                        scale: { ...cur.scale, x: -cur.scale.x || -1 },
                      })),
                  },
                  {
                    type: 'item',
                    id: 'anchor-flip-y',
                    label: t('contextMenu.flipY'),
                    icon: <FlipVertical2 className="w-3.5 h-3.5" />,
                    disabled: lockedFullScreen,
                    onSelect: () =>
                      updateNodeRectTransform(nodeId, (cur) => ({
                        ...cur,
                        scale: { ...cur.scale, y: -cur.scale.y || -1 },
                      })),
                  },
                ],
                { testId: 'ctx-anchor-preset-btn' }
              );
            }}
            title={t('rectTransform.anchorPresetsTooltip')}
            className="w-14 h-14 rounded-lg bg-zinc-900 border border-zinc-700 hover:border-blue-500 flex flex-col items-center justify-center gap-0.5 cursor-pointer disabled:opacity-40"
          >
            <svg viewBox="0 0 36 36" className="w-9 h-9">
              <rect
                x="4"
                y="4"
                width="28"
                height="28"
                rx="2"
                fill="none"
                stroke="#52525b"
                strokeWidth="1.5"
              />
              <rect
                x={4 + rt.anchorMin.x * 28 - (stretchedX ? 0 : 2.5)}
                y={4 + (1 - rt.anchorMax.y) * 28 - (stretchedY ? 0 : 2.5)}
                width={
                  stretchedX
                    ? Math.max(4, (rt.anchorMax.x - rt.anchorMin.x) * 28)
                    : 5
                }
                height={
                  stretchedY
                    ? Math.max(4, (rt.anchorMax.y - rt.anchorMin.y) * 28)
                    : 5
                }
                fill="#fbbf24"
                fillOpacity={stretchedX || stretchedY ? 0.3 : 1}
                stroke="#fbbf24"
                strokeWidth="1.6"
              />
            </svg>
            <span className="text-[9px] text-zinc-400 leading-none truncate max-w-[52px]">
              {matchingPreset
                ? t(`anchorPresets.${matchingPreset.id}.label` as TranslationKey).split(' ')[0]
                : t('common.custom')}
            </span>
          </button>

          {/* 4x4 Anchor Preset Matrix Popover */}
          {presetOpen && (
            <div className="absolute left-0 top-16 w-60 bg-[#22242c] border border-zinc-700 rounded-xl shadow-2xl p-2.5 z-50 space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-zinc-100">
                  {t('rectTransform.anchorPresets')}
                </span>
                <button
                  onClick={() => setPresetOpen(false)}
                  className="text-zinc-400 hover:text-white cursor-pointer"
                >
                  ✕
                </button>
              </div>
              <div className="text-[10px] text-zinc-400 leading-snug">
                {t('rectTransform.anchorPresetsHintPrefix')}{' '}
                <strong>Shift</strong> {t('rectTransform.anchorPresetsHintMid')}{' '}
                <strong>Alt</strong> {t('rectTransform.anchorPresetsHintSuffix')}
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {UNITY_ANCHOR_PRESETS.map((preset) => {
                  const isCurrent = matchingPreset?.id === preset.id;
                  const sx = preset.anchorMax.x - preset.anchorMin.x > 0.01;
                  const sy = preset.anchorMax.y - preset.anchorMin.y > 0.01;
                  const presetLabel = t(
                    `anchorPresets.${preset.id}.label` as TranslationKey
                  );
                  const presetDesc = t(
                    `anchorPresets.${preset.id}.desc` as TranslationKey
                  );
                  return (
                    <button
                      key={preset.id}
                      title={`${presetLabel} — ${presetDesc}`}
                      onClick={(e) => {
                        applyNodeAnchorPreset(nodeId, preset, {
                          alsoSetPivot: e.shiftKey,
                          alsoSetPosition: e.altKey,
                        });
                        setPresetOpen(false);
                      }}
                      className={`p-1.5 rounded-lg border flex flex-col items-center cursor-pointer transition ${
                        isCurrent
                          ? 'bg-blue-600/25 border-blue-500'
                          : 'bg-zinc-900 border-zinc-800 hover:border-zinc-500'
                      }`}
                    >
                      <svg viewBox="0 0 28 28" className="w-7 h-7">
                        <rect
                          x="3"
                          y="3"
                          width="22"
                          height="22"
                          rx="2"
                          fill="none"
                          stroke="#52525b"
                          strokeWidth="1.2"
                        />
                        <rect
                          x={3 + preset.anchorMin.x * 22 - (sx ? 0 : 2)}
                          y={3 + (1 - preset.anchorMax.y) * 22 - (sy ? 0 : 2)}
                          width={sx ? 22 : 4}
                          height={sy ? 22 : 4}
                          fill={sx || sy ? '#3b82f6' : '#fbbf24'}
                          fillOpacity={sx || sy ? 0.35 : 1}
                          stroke={sx || sy ? '#60a5fa' : '#fbbf24'}
                          strokeWidth="1.5"
                        />
                      </svg>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Dynamic Pos/Size OR Stretch Left/Right/Top/Bottom */}
        <div className="flex-1 grid grid-cols-2 gap-1.5">
          {stretchedX ? (
            <>
              <NumField
                label="L"
                value={offsets.left}
                disabled={lockPosX || lockW}
                onChange={(v) => applyNodeStretchOffsets(nodeId, { left: v })}
              />
              <NumField
                label="R"
                value={offsets.right}
                disabled={lockPosX || lockW}
                onChange={(v) => applyNodeStretchOffsets(nodeId, { right: v })}
              />
            </>
          ) : (
            <>
              <NumField
                label="Pos X"
                value={lockPosX && computed ? computed.left : rt.anchoredPosition.x}
                disabled={lockPosX}
                onChange={(v) =>
                  updateNodeRectTransform(nodeId, (cur) => ({
                    ...cur,
                    anchoredPosition: { ...cur.anchoredPosition, x: v },
                  }))
                }
              />
              <NumField
                label="W"
                min={1}
                value={lockW && computed ? computed.width : rt.sizeDelta.x}
                disabled={lockW}
                onChange={(v) =>
                  updateNodeRectTransform(nodeId, (cur) => ({
                    ...cur,
                    sizeDelta: { ...cur.sizeDelta, x: Math.max(1, v) },
                  }))
                }
              />
            </>
          )}

          {stretchedY ? (
            <>
              <NumField
                label="T"
                value={offsets.top}
                disabled={lockPosY || lockH}
                onChange={(v) => applyNodeStretchOffsets(nodeId, { top: v })}
              />
              <NumField
                label="B"
                value={offsets.bottom}
                disabled={lockPosY || lockH}
                onChange={(v) => applyNodeStretchOffsets(nodeId, { bottom: v })}
              />
            </>
          ) : (
            <>
              <NumField
                label="Pos Y"
                value={lockPosY && computed ? computed.bottom : rt.anchoredPosition.y}
                disabled={lockPosY}
                onChange={(v) =>
                  updateNodeRectTransform(nodeId, (cur) => ({
                    ...cur,
                    anchoredPosition: { ...cur.anchoredPosition, y: v },
                  }))
                }
              />
              <NumField
                label="H"
                min={1}
                value={lockH && computed ? computed.height : rt.sizeDelta.y}
                disabled={lockH}
                onChange={(v) =>
                  updateNodeRectTransform(nodeId, (cur) => ({
                    ...cur,
                    sizeDelta: { ...cur.sizeDelta, y: Math.max(1, v) },
                  }))
                }
              />
            </>
          )}
        </div>
      </div>

      {/* Collapsible Raw Anchors */}
      <div>
        <button
          onClick={() => setAnchorsExpanded((v) => !v)}
          className="text-[11px] text-zinc-400 hover:text-zinc-200 cursor-pointer flex items-center gap-1"
        >
          <span>{anchorsExpanded ? '▾' : '▸'}</span>
          <span>{t('rectTransform.anchorsMinMax')}</span>
        </button>
        {anchorsExpanded && (
          <div className="mt-1.5 space-y-1.5">
            <div className="grid grid-cols-2 gap-1.5">
              <NumField
                label="Min X"
                step={0.05}
                min={0}
                max={rt.anchorMax.x}
                dragSpeed={0.005}
                precision={3}
                value={rt.anchorMin.x}
                disabled={lockedFullScreen}
                onChange={(v) =>
                  reanchorNode(
                    nodeId,
                    { x: Math.min(rt.anchorMax.x, Math.max(0, v)), y: rt.anchorMin.y },
                    rt.anchorMax
                  )
                }
              />
              <NumField
                label="Min Y"
                step={0.05}
                min={0}
                max={rt.anchorMax.y}
                dragSpeed={0.005}
                precision={3}
                value={rt.anchorMin.y}
                disabled={lockedFullScreen}
                onChange={(v) =>
                  reanchorNode(
                    nodeId,
                    { x: rt.anchorMin.x, y: Math.min(rt.anchorMax.y, Math.max(0, v)) },
                    rt.anchorMax
                  )
                }
              />
              <NumField
                label="Max X"
                step={0.05}
                min={rt.anchorMin.x}
                max={1}
                dragSpeed={0.005}
                precision={3}
                value={rt.anchorMax.x}
                disabled={lockedFullScreen}
                onChange={(v) =>
                  reanchorNode(nodeId, rt.anchorMin, {
                    x: Math.max(rt.anchorMin.x, Math.min(1, v)),
                    y: rt.anchorMax.y,
                  })
                }
              />
              <NumField
                label="Max Y"
                step={0.05}
                min={rt.anchorMin.y}
                max={1}
                dragSpeed={0.005}
                precision={3}
                value={rt.anchorMax.y}
                disabled={lockedFullScreen}
                onChange={(v) =>
                  reanchorNode(nodeId, rt.anchorMin, {
                    x: rt.anchorMax.x,
                    y: Math.max(rt.anchorMin.y, Math.min(1, v)),
                  })
                }
              />
            </div>
          </div>
        )}
      </div>

      {/* Pivot, Rotation, Scale */}
      <div className="grid grid-cols-2 gap-1.5">
        <NumField
          label="Piv X"
          step={0.1}
          min={0}
          max={1}
          dragSpeed={0.005}
          precision={3}
          value={rt.pivot.x}
          disabled={lockedFullScreen}
          onChange={(v) =>
            repivotNode(nodeId, { x: Math.min(1, Math.max(0, v)), y: rt.pivot.y })
          }
        />
        <NumField
          label="Piv Y"
          step={0.1}
          min={0}
          max={1}
          dragSpeed={0.005}
          precision={3}
          value={rt.pivot.y}
          disabled={lockedFullScreen}
          onChange={(v) =>
            repivotNode(nodeId, { x: rt.pivot.x, y: Math.min(1, Math.max(0, v)) })
          }
        />
        <NumField
          label="Rot Z"
          value={rt.rotationZ}
          disabled={lockedFullScreen}
          onChange={(v) =>
            updateNodeRectTransform(nodeId, (cur) => ({ ...cur, rotationZ: v }))
          }
        />
        <div className="grid grid-cols-2 gap-1">
          <NumField
            label="SX"
            step={0.1}
            dragSpeed={0.01}
            precision={3}
            value={rt.scale.x}
            disabled={lockedFullScreen}
            onChange={(v) =>
              updateNodeRectTransform(nodeId, (cur) => ({
                ...cur,
                scale: { ...cur.scale, x: v },
              }))
            }
          />
          <NumField
            label="SY"
            step={0.1}
            dragSpeed={0.01}
            precision={3}
            value={rt.scale.y}
            disabled={lockedFullScreen}
            onChange={(v) =>
              updateNodeRectTransform(nodeId, (cur) => ({
                ...cur,
                scale: { ...cur.scale, y: v },
              }))
            }
          />
        </div>
      </div>
    </div>
  );
});
