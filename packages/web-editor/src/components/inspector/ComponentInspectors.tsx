import React from 'react';
import {
  LayoutPadding,
  RGBA,
  TextAnchor,
  TransitionAction,
  UIComponent,
  UINode,
} from '@unity-ui-studio/schema';
import { ComputedRect } from '@unity-ui-studio/layout-engine';
import { useStudioStore } from '../../store/useStudioStore';
import { hexToRgba, rgbaToHex, rgbaToHex8 } from '../../utils/color';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  ClipboardPaste,
  Copy,
  Image as ImageIcon,
  Maximize2,
  Palette,
  Plus,
  Power,
  RotateCcw,
  Scissors,
  Sliders,
  Star,
  Trash2,
  Type,
  Unlink,
  X,
} from 'lucide-react';
import { type TranslationKey, useI18n } from '../../i18n';
import { openContextMenuFromEvent } from '../../store/useContextMenuStore';
import { copyTextToClipboard } from '../../utils/clipboard';
import { SpritePickerField } from './pickers/SpritePickerField';
import { FontPickerField } from './pickers/FontPickerField';
import { NodePickerField } from './pickers/NodePickerField';
import { ScreenPickerField } from './pickers/ScreenPickerField';
import { getOrderedScreenAlternatives } from '../../utils/assetPicker';

const TEXT_ANCHOR_GRID: TextAnchor[] = [
  'UpperLeft',
  'UpperCenter',
  'UpperRight',
  'MiddleLeft',
  'MiddleCenter',
  'MiddleRight',
  'LowerLeft',
  'LowerCenter',
  'LowerRight',
];

const TMP_RICH_TAG_ACTIONS: Array<{
  id: string;
  label?: string;
  labelKey?: TranslationKey;
  titleKey: TranslationKey;
  open: string;
  close?: string;
  sampleKey?: TranslationKey;
  sample?: string;
  className?: string;
}> = [
  { id: 'b', label: 'B', titleKey: 'components.richText.boldTitle', open: '<b>', close: '</b>', sampleKey: 'components.richText.boldSample', className: 'font-bold' },
  { id: 'i', label: 'I', titleKey: 'components.richText.italicTitle', open: '<i>', close: '</i>', sampleKey: 'components.richText.italicSample', className: 'italic' },
  { id: 'u', label: 'U', titleKey: 'components.richText.underlineTitle', open: '<u>', close: '</u>', sampleKey: 'components.richText.underlineSample', className: 'underline' },
  { id: 's', label: 'S', titleKey: 'components.richText.strikeTitle', open: '<s>', close: '</s>', sampleKey: 'components.richText.strikeSample', className: 'line-through' },
  { id: 'color', labelKey: 'components.richText.colorLabel', titleKey: 'components.richText.colorTitle', open: '<color=#FFD700>', close: '</color>', sampleKey: 'components.richText.colorSample', className: 'text-amber-300' },
  { id: 'size', labelKey: 'components.richText.sizeLabel', titleKey: 'components.richText.sizeTitle', open: '<size=130%>', close: '</size>', sampleKey: 'components.richText.sizeSample' },
  { id: 'mark', labelKey: 'components.richText.markLabel', titleKey: 'components.richText.markTitle', open: '<mark=#2563eb66>', close: '</mark>', sampleKey: 'components.richText.markSample', className: 'text-blue-300' },
  { id: 'br', label: '<br>', titleKey: 'components.richText.brTitle', open: '<br>' },
  { id: 'raw', labelKey: 'components.richText.rawLabel', titleKey: 'components.richText.rawTitle', open: '<noparse>', close: '</noparse>', sample: '<b>raw</b>' },
];

const TmpRichTextField: React.FC<{
  value: string;
  richTextEnabled: boolean;
  onChange: (next: string) => void;
}> = ({ value, richTextEnabled, onChange }) => {
  const { t } = useI18n();
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);

  const applyTag = (open: string, close?: string, sample?: string) => {
    const el = textareaRef.current;
    const start = el ? el.selectionStart : value.length;
    const end = el ? el.selectionEnd : value.length;
    const selected = value.slice(start, end);
    const inner = selected || sample || '';
    const inserted = close ? `${open}${inner}${close}` : open;
    const next = value.slice(0, start) + inserted + value.slice(end);
    onChange(next);

    requestAnimationFrame(() => {
      const target = textareaRef.current;
      if (!target) return;
      target.focus();
      if (close) {
        const innerStart = start + open.length;
        target.setSelectionRange(innerStart, innerStart + inner.length);
      } else {
        const caret = start + inserted.length;
        target.setSelectionRange(caret, caret);
      }
    });
  };

  return (
    <div className="space-y-1">
      {richTextEnabled && (
        <div
          className="flex flex-wrap items-center gap-1"
          data-testid="tmp-richtext-toolbar"
        >
          {TMP_RICH_TAG_ACTIONS.map((act) => {
            const btnLabel = act.labelKey ? t(act.labelKey) : act.label;
            const sampleText = act.sampleKey ? t(act.sampleKey) : act.sample;
            return (
              <button
                key={act.id}
                type="button"
                title={t(act.titleKey)}
                onClick={() => applyTag(act.open, act.close, sampleText)}
                className={`px-1.5 py-0.5 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-700/80 text-[10px] text-zinc-300 hover:text-white cursor-pointer transition-colors ${act.className ?? ''}`}
              >
                {btnLabel}
              </button>
            );
          })}
        </div>
      )}
      <textarea
        ref={textareaRef}
        rows={3}
        value={value}
        placeholder={
          richTextEnabled
            ? t('components.richText.placeholderRich')
            : t('components.richText.placeholderPlain')
        }
        onChange={(e) => onChange(e.target.value)}
        className="w-full bg-zinc-900 border border-zinc-700 rounded p-1.5 text-xs text-zinc-100 font-mono leading-snug focus:outline-none focus:border-blue-500"
      />
    </div>
  );
};

const PaddingEditor: React.FC<{
  padding: LayoutPadding;
  onChange: (side: keyof LayoutPadding, val: number) => void;
  onChangeAll?: (next: LayoutPadding) => void;
}> = ({ padding, onChange, onChangeAll }) => {
  const { t } = useI18n();
  const applyAll = (next: LayoutPadding) => {
    if (onChangeAll) {
      onChangeAll(next);
    } else {
      onChange('left', next.left);
      onChange('right', next.right);
      onChange('top', next.top);
      onChange('bottom', next.bottom);
    }
  };
  return (
    <div
      className="space-y-1"
      onContextMenu={(e) => {
        const st = useStudioStore.getState();
        openContextMenuFromEvent(
          e,
          [
            {
              type: 'submenu',
              id: 'pad-presets',
              label: t('contextMenu.paddingPresets'),
              icon: <Sliders className="w-3.5 h-3.5" />,
              items: [0, 8, 12, 16, 24, 32].map((px) => ({
                type: 'item',
                id: `pad-preset-${px}`,
                label: `${px}px`,
                checked:
                  padding.left === px &&
                  padding.right === px &&
                  padding.top === px &&
                  padding.bottom === px,
                onSelect: () =>
                  applyAll({ left: px, right: px, top: px, bottom: px }),
              })),
            },
            {
              type: 'item',
              id: 'pad-equalize',
              label: t('contextMenu.equalizePadding', { val: padding.left }),
              onSelect: () =>
                applyAll({
                  left: padding.left,
                  right: padding.left,
                  top: padding.left,
                  bottom: padding.left,
                }),
            },
            {
              type: 'item',
              id: 'pad-mirror',
              label: t('contextMenu.mirrorPadding'),
              onSelect: () =>
                applyAll({
                  left: padding.left,
                  right: padding.left,
                  top: padding.top,
                  bottom: padding.top,
                }),
            },
            { type: 'separator' },
            {
              type: 'item',
              id: 'pad-copy',
              label: t('contextMenu.copyPadding'),
              icon: <Copy className="w-3.5 h-3.5" />,
              onSelect: () => {
                st.setPaddingClipboard(padding);
                st.showToast(t('contextMenu.toastPaddingCopied'));
              },
            },
            {
              type: 'item',
              id: 'pad-paste',
              label: t('contextMenu.pastePadding'),
              icon: <ClipboardPaste className="w-3.5 h-3.5" />,
              disabled: !st.paddingClipboard,
              onSelect: () => {
                if (st.paddingClipboard) applyAll({ ...st.paddingClipboard });
              },
            },
            { type: 'separator' },
            {
              type: 'item',
              id: 'pad-zero',
              label: t('contextMenu.zeroPadding'),
              icon: <RotateCcw className="w-3.5 h-3.5" />,
              onSelect: () =>
                applyAll({ left: 0, right: 0, top: 0, bottom: 0 }),
            },
          ],
          { testId: 'ctx-padding-editor' }
        );
      }}
    >
      <span className="text-[11px] text-zinc-400">
        {t('components.layout.padding')}
      </span>
      <div className="grid grid-cols-4 gap-1">
        {(['left', 'right', 'top', 'bottom'] as const).map((side) => (
          <label
            key={side}
            className="flex flex-col bg-zinc-900 border border-zinc-700/80 rounded px-1.5 py-0.5"
          >
            <span className="text-[9px] uppercase text-zinc-500">
              {t(`common.${side}` as TranslationKey)[0]}
            </span>
            <input
              type="number"
              value={padding[side]}
              onChange={(e) => onChange(side, Number(e.target.value) || 0)}
              className="w-full bg-transparent text-xs text-zinc-100 font-mono focus:outline-none"
            />
          </label>
        ))}
      </div>
    </div>
  );
};

const AlignmentGridPicker: React.FC<{
  value: TextAnchor;
  onChange: (next: TextAnchor) => void;
}> = ({ value, onChange }) => {
  const { t } = useI18n();
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-[11px] text-zinc-400">
        {t('components.layout.childAlignment')}
      </span>
      <div className="flex items-center gap-2">
        <div className="grid grid-cols-3 gap-0.5 bg-zinc-950 p-1 rounded border border-zinc-700/80">
          {TEXT_ANCHOR_GRID.map((anchor) => (
            <button
              key={anchor}
              type="button"
              title={t(`components.layout.anchor.${anchor}` as TranslationKey)}
              onClick={() => onChange(anchor)}
              className={`w-3.5 h-3.5 rounded-[2px] cursor-pointer transition ${
                value === anchor
                  ? 'bg-indigo-400'
                  : 'bg-zinc-800 hover:bg-zinc-600'
              }`}
            />
          ))}
        </div>
        <span className="text-[10px] text-zinc-300 w-24 truncate">
          {t(`components.layout.anchor.${value}` as TranslationKey)}
        </span>
      </div>
    </div>
  );
};

const OptionalLayoutNumberRow: React.FC<{
  label: string;
  value: number;
  defaultActiveValue?: number;
  step?: number;
  onChange: (next: number) => void;
}> = ({ label, value, defaultActiveValue = 100, step = 1, onChange }) => {
  const { t } = useI18n();
  const isSet = value >= 0;
  return (
    <div className="flex items-center justify-between gap-2">
      <label className="flex items-center gap-1.5 text-[11px] text-zinc-300 cursor-pointer">
        <input
          type="checkbox"
          checked={isSet}
          onChange={(e) =>
            onChange(e.target.checked ? defaultActiveValue : -1)
          }
          className="accent-indigo-500"
        />
        <span>{label}</span>
      </label>
      {isSet ? (
        <input
          type="number"
          min={0}
          step={step}
          value={value}
          onChange={(e) => onChange(Math.max(0, Number(e.target.value) || 0))}
          className="w-20 bg-zinc-900 border border-zinc-700 rounded px-2 py-0.5 text-right font-mono text-xs text-zinc-100"
        />
      ) : (
        <span className="text-[10px] text-zinc-500 italic">
          {t('common.auto')}
        </span>
      )}
    </div>
  );
};

interface ComponentCardProps {
  nodeId: string;
  component: UIComponent;
  allNodes: Record<string, UINode>;
  computed?: ComputedRect;
  canRemove: boolean;
}

const ColorRow: React.FC<{
  label: string;
  color: RGBA;
  onChange: (c: RGBA) => void;
}> = ({ label, color, onChange }) => {
  const { t } = useI18n();
  return (
    <div
      onContextMenu={(e) => {
        const st = useStudioStore.getState();
        const hex8 = rgbaToHex8(color);
        openContextMenuFromEvent(
          e,
          [
            {
              type: 'item',
              id: 'color-copy-hex',
              label: t('contextMenu.copyColorHex', { hex: hex8 }),
              icon: <Copy className="w-3.5 h-3.5" />,
              onSelect: () => {
                st.setColorClipboard(color);
                void copyTextToClipboard(hex8).then((ok) => {
                  if (ok) {
                    st.showToast(
                      t('contextMenu.toastColorCopied', { hex: hex8 })
                    );
                  }
                });
              },
            },
            ...(st.colorClipboard
              ? [
                  {
                    type: 'item' as const,
                    id: 'color-paste',
                    label: t('contextMenu.pasteColor', {
                      hex: rgbaToHex8(st.colorClipboard),
                    }),
                    icon: <ClipboardPaste className="w-3.5 h-3.5" />,
                    onSelect: () => onChange({ ...st.colorClipboard! }),
                  },
                ]
              : []),
            { type: 'separator' },
            {
              type: 'submenu',
              id: 'color-presets',
              label: t('contextMenu.colorPresets'),
              icon: <Palette className="w-3.5 h-3.5" />,
              items: [
                {
                  type: 'item',
                  id: 'color-white',
                  label: t('contextMenu.colorWhite'),
                  onSelect: () => onChange({ r: 1, g: 1, b: 1, a: 1 }),
                },
                {
                  type: 'item',
                  id: 'color-black',
                  label: t('contextMenu.colorBlack'),
                  onSelect: () => onChange({ r: 0, g: 0, b: 0, a: 1 }),
                },
                {
                  type: 'item',
                  id: 'color-transparent',
                  label: t('contextMenu.colorTransparent'),
                  onSelect: () => onChange({ ...color, a: 0 }),
                },
                { type: 'separator' },
                {
                  type: 'item',
                  id: 'color-alpha-100',
                  label: t('contextMenu.opacity100'),
                  onSelect: () => onChange({ ...color, a: 1 }),
                },
                {
                  type: 'item',
                  id: 'color-alpha-50',
                  label: t('contextMenu.opacity50'),
                  onSelect: () => onChange({ ...color, a: 0.5 }),
                },
              ],
            },
          ],
          { testId: 'ctx-color-row' }
        );
      }}
      className="flex items-center justify-between gap-2"
    >
      <span className="text-[11px] text-zinc-400">{label}</span>
      <div className="flex items-center gap-1.5">
        <input
          type="color"
          value={rgbaToHex(color)}
          onChange={(e) => onChange(hexToRgba(e.target.value, color.a))}
          className="w-6 h-6 rounded border border-zinc-700 bg-transparent cursor-pointer"
        />
        <input
          type="range"
          min={0}
          max={1}
          step={0.02}
          value={color.a}
          onChange={(e) => onChange({ ...color, a: Number(e.target.value) })}
          title={t('components.alphaTooltip', {
            pct: Math.round(color.a * 100),
          })}
          className="w-16 accent-blue-500"
        />
        <span className="text-[10px] font-mono text-zinc-400 w-7 text-right">
          {Math.round(color.a * 100)}%
        </span>
      </div>
    </div>
  );
};

export const ComponentInspectorCard: React.FC<ComponentCardProps> = React.memo(({
  nodeId,
  component,
  allNodes,
  computed,
  canRemove,
}) => {
  const { t } = useI18n();
  const activeScreenId = useStudioStore((s) => s.activeScreenId);
  const activeAlternativeId = useStudioStore((s) => s.activeAlternativeId);
  const editingPrefabId = useStudioStore((s) => s.editingPrefabId);
  const updateNodeComponent = useStudioStore((s) => s.updateNodeComponent);
  const removeComponentFromNode = useStudioStore(
    (s) => s.removeComponentFromNode
  );
  const setNineSliceSpriteId = useStudioStore((s) => s.setNineSliceSpriteId);
  const upsertButtonTransition = useStudioStore(
    (s) => s.upsertButtonTransition
  );
  const deleteTransition = useStudioStore((s) => s.deleteTransition);

  const upd = (fieldPath: string, value: unknown) =>
    updateNodeComponent(nodeId, component.type, fieldPath, value);

  // Narrow transition selectors: O(1) no-op for non-Button components; never subscribes to root `s.project`!
  const normalizedActiveAltId = activeAlternativeId || null;
  const isButton = component.type === 'Button';
  const existingTransition = useStudioStore((s) => {
    if (!isButton || s.editingPrefabId || !s.activeScreenId) return undefined;
    const altNorm = s.activeAlternativeId || null;
    for (const tr of Object.values(s.project.transitions)) {
      if (
        tr.sourceScreenId === s.activeScreenId &&
        (tr.sourceAlternativeId || null) === altNorm &&
        tr.sourceButtonNodeId === nodeId
      ) {
        return tr;
      }
    }
    return undefined;
  });

  const inheritedDefaultTransition = useStudioStore((s) => {
    if (
      !isButton ||
      s.editingPrefabId ||
      !s.activeScreenId ||
      !s.activeAlternativeId ||
      existingTransition
    ) {
      return undefined;
    }
    for (const tr of Object.values(s.project.transitions)) {
      if (
        tr.sourceScreenId === s.activeScreenId &&
        (tr.sourceAlternativeId || null) === null &&
        tr.sourceButtonNodeId === nodeId
      ) {
        return tr;
      }
    }
    return undefined;
  });

  const targetScreenDoc = useStudioStore((s) =>
    existingTransition?.targetScreenId
      ? s.project.screens[existingTransition.targetScreenId] ?? null
      : null
  );
  const inheritedTargetScreenName = useStudioStore((s) =>
    inheritedDefaultTransition?.targetScreenId
      ? s.project.screens[inheritedDefaultTransition.targetScreenId]?.name ??
        inheritedDefaultTransition.targetScreenId
      : null
  );
  const targetScreenAlternatives = getOrderedScreenAlternatives(targetScreenDoc);

  return (
    <div className="border-b border-zinc-800 p-3 space-y-2.5 text-xs">
      {/* Header */}
      <div
        onContextMenu={(e) => {
          const st = useStudioStore.getState();
          const canPasteSame = st.componentClipboard?.type === component.type;
          const isImg = component.type === 'Image';
          const isTxt = component.type === 'TMP_Text';
          const isHOrVLayout =
            component.type === 'HorizontalLayoutGroup' ||
            component.type === 'VerticalLayoutGroup';

          openContextMenuFromEvent(
            e,
            [
              { type: 'label', text: component.type },
              {
                type: 'item',
                id: 'comp-reset',
                label: t('contextMenu.resetComponent'),
                icon: <RotateCcw className="w-3.5 h-3.5" />,
                disabled: !canRemove,
                onSelect: () => st.resetNodeComponent(nodeId, component.type),
              },
              ...(component.type !== 'CanvasRenderer'
                ? [
                    {
                      type: 'item' as const,
                      id: 'comp-toggle-enabled',
                      label: component.enabled
                        ? t('contextMenu.disableComponent')
                        : t('contextMenu.enableComponent'),
                      icon: <Power className="w-3.5 h-3.5" />,
                      onSelect: () => upd('enabled', !component.enabled),
                    },
                  ]
                : []),
              { type: 'separator' },
              {
                type: 'item',
                id: 'comp-copy',
                label: t('contextMenu.copyComponentValues'),
                icon: <Copy className="w-3.5 h-3.5" />,
                onSelect: () => {
                  if (st.copyComponentValues(nodeId, component.type)) {
                    st.showToast(
                      t('contextMenu.toastComponentCopied', {
                        type: component.type,
                      })
                    );
                  }
                },
              },
              {
                type: 'item',
                id: 'comp-paste',
                label: t('contextMenu.pasteComponentValues'),
                icon: <ClipboardPaste className="w-3.5 h-3.5" />,
                disabled: !canPasteSame || !canRemove,
                onSelect: () => {
                  if (st.pasteComponentValues(nodeId, component.type)) {
                    st.showToast(
                      t('contextMenu.toastComponentPasted', {
                        type: component.type,
                      })
                    );
                  }
                },
              },
              ...(isImg
                ? [
                    { type: 'separator' as const },
                    ...(component.spriteId
                      ? [
                          {
                            type: 'item' as const,
                            id: 'comp-img-native',
                            label: t('contextMenu.setNativeSize'),
                            icon: <Maximize2 className="w-3.5 h-3.5" />,
                            onSelect: () => {
                              if (st.setImageNativeSize(nodeId)) {
                                st.showToast(
                                  t('contextMenu.toastNativeSizeApplied')
                                );
                              }
                            },
                          },
                          {
                            type: 'item' as const,
                            id: 'comp-img-9slice',
                            label: t('contextMenu.editNineSlice'),
                            icon: <Scissors className="w-3.5 h-3.5" />,
                            onSelect: () =>
                              setNineSliceSpriteId(component.spriteId!),
                          },
                        ]
                      : []),
                    {
                      type: 'submenu' as const,
                      id: 'comp-img-type',
                      label: t('contextMenu.imageType'),
                      icon: <ImageIcon className="w-3.5 h-3.5" />,
                      items: (['Simple', 'Sliced', 'Tiled', 'Filled'] as const).map(
                        (it) => ({
                          type: 'item' as const,
                          id: `comp-img-type-${it}`,
                          label: it,
                          checked: component.imageType === it,
                          onSelect: () => upd('imageType', it),
                        })
                      ),
                    },
                    {
                      type: 'item' as const,
                      id: 'comp-img-preserve',
                      label: t('contextMenu.preserveAspect'),
                      checked: component.preserveAspect,
                      onSelect: () =>
                        upd('preserveAspect', !component.preserveAspect),
                    },
                  ]
                : []),
              ...(isTxt
                ? [
                    { type: 'separator' as const },
                    {
                      type: 'item' as const,
                      id: 'comp-txt-copy',
                      label: t('contextMenu.copyText'),
                      icon: <Copy className="w-3.5 h-3.5" />,
                      onSelect: () => {
                        void copyTextToClipboard(component.text).then((ok) => {
                          if (ok) st.showToast(t('contextMenu.toastCopied'));
                        });
                      },
                    },
                    {
                      type: 'item' as const,
                      id: 'comp-txt-strip-rt',
                      label: t('contextMenu.stripRichText'),
                      icon: <Type className="w-3.5 h-3.5" />,
                      onSelect: () =>
                        upd('text', component.text.replace(/<[^>]+>/g, '')),
                    },
                    {
                      type: 'submenu' as const,
                      id: 'comp-txt-case',
                      label: t('contextMenu.transformCase'),
                      icon: <Type className="w-3.5 h-3.5" />,
                      items: [
                        {
                          type: 'item' as const,
                          id: 'comp-txt-upper',
                          label: t('contextMenu.caseUpper'),
                          onSelect: () =>
                            upd('text', component.text.toUpperCase()),
                        },
                        {
                          type: 'item' as const,
                          id: 'comp-txt-lower',
                          label: t('contextMenu.caseLower'),
                          onSelect: () =>
                            upd('text', component.text.toLowerCase()),
                        },
                        {
                          type: 'item' as const,
                          id: 'comp-txt-title',
                          label: t('contextMenu.caseTitle'),
                          onSelect: () =>
                            upd(
                              'text',
                              component.text
                                .toLowerCase()
                                .replace(
                                  /(^|[\s\-_/])(\p{L})/gu,
                                  (_, sep: string, ch: string) =>
                                    sep + ch.toUpperCase()
                                )
                            ),
                        },
                      ],
                    },
                  ]
                : []),
              ...(component.type === 'Button' && existingTransition
                ? [
                    { type: 'separator' as const },
                    {
                      type: 'item' as const,
                      id: 'comp-btn-remove-tr',
                      label: t('contextMenu.removeTransition'),
                      icon: <Unlink className="w-3.5 h-3.5" />,
                      danger: true,
                      onSelect: () => deleteTransition(existingTransition.id),
                    },
                  ]
                : []),
              ...(isHOrVLayout && canRemove
                ? [
                    { type: 'separator' as const },
                    {
                      type: 'item' as const,
                      id: 'comp-layout-convert',
                      label:
                        component.type === 'HorizontalLayoutGroup'
                          ? t('contextMenu.convertToVerticalLayout')
                          : t('contextMenu.convertToHorizontalLayout'),
                      icon: <ArrowUpDown className="w-3.5 h-3.5" />,
                      onSelect: () => st.convertLayoutGroupDirection(nodeId),
                    },
                  ]
                : []),
              ...(canRemove
                ? [
                    { type: 'separator' as const },
                    {
                      type: 'item' as const,
                      id: 'comp-remove',
                      label: t('contextMenu.removeComponent'),
                      icon: <Trash2 className="w-3.5 h-3.5" />,
                      danger: true,
                      onSelect: () =>
                        removeComponentFromNode(nodeId, component.type),
                    },
                  ]
                : []),
            ],
            { testId: `ctx-component-${component.type}` }
          );
        }}
        className="flex items-center justify-between"
      >
        <label
          className={`flex items-center gap-2 ${
            component.type === 'CanvasRenderer' ? '' : 'cursor-pointer'
          }`}
        >
          {component.type !== 'CanvasRenderer' && (
            <input
              type="checkbox"
              checked={component.enabled}
              onChange={(e) => upd('enabled', e.target.checked)}
              className="accent-blue-500"
            />
          )}
          <span className="font-semibold text-zinc-200">{component.type}</span>
        </label>
        {canRemove && (
          <button
            onClick={() => removeComponentFromNode(nodeId, component.type)}
            title={t('components.removeTooltip')}
            className="p-1 rounded hover:bg-zinc-800 text-zinc-500 hover:text-red-400 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* IMAGE COMPONENT */}
      {component.type === 'Image' && (
        <div className="space-y-2">
          <SpritePickerField
            testId="image-source-sprite-picker"
            label={t('components.image.sourceImage')}
            spriteId={component.spriteId}
            spriteAtlasId={component.spriteAtlasId}
            onChangeAtlas={(atlasId) => upd('spriteAtlasId', atlasId)}
            onChange={(sid, atlasId) => {
              upd('spriteId', sid);
              if (atlasId !== undefined) {
                upd('spriteAtlasId', atlasId);
              }
              if (sid) {
                const sp = useStudioStore.getState().project.assets.sprites[sid];
                if (
                  sp &&
                  (sp.border.left > 0 ||
                    sp.border.right > 0 ||
                    sp.border.top > 0 ||
                    sp.border.bottom > 0)
                ) {
                  upd('imageType', 'Sliced');
                }
              }
            }}
            onEditNineSlice={(sid) => setNineSliceSpriteId(sid)}
          />

          <ColorRow
            label={t('common.color')}
            color={component.color}
            onChange={(c) => upd('color', c)}
          />

          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-zinc-400">
              {t('components.image.imageType')}
            </span>
            <select
              value={component.imageType}
              onChange={(e) => upd('imageType', e.target.value)}
              className="bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-zinc-100"
            >
              <option value="Simple">{t('components.image.type.Simple')}</option>
              <option value="Sliced">{t('components.image.type.Sliced')}</option>
              <option value="Tiled">{t('components.image.type.Tiled')}</option>
              <option value="Filled">{t('components.image.type.Filled')}</option>
            </select>
          </div>

          {component.imageType === 'Simple' && (
            <label className="flex items-center justify-between">
              <span className="text-[11px] text-zinc-400">
                {t('components.image.preserveAspect')}
              </span>
              <input
                type="checkbox"
                checked={component.preserveAspect}
                onChange={(e) => upd('preserveAspect', e.target.checked)}
                className="accent-blue-500"
              />
            </label>
          )}

          {(component.imageType === 'Sliced' ||
            component.imageType === 'Tiled') && (
            <>
              <label className="flex items-center justify-between">
                <span className="text-[11px] text-zinc-400">
                  {t('components.image.fillCenter')}
                </span>
                <input
                  type="checkbox"
                  checked={component.fillCenter}
                  onChange={(e) => upd('fillCenter', e.target.checked)}
                  className="accent-blue-500"
                />
              </label>
              <label className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-zinc-400">
                  {t('components.image.ppuMultiplier')}
                </span>
                <input
                  type="number"
                  step={0.1}
                  min={0.05}
                  value={component.pixelsPerUnitMultiplier}
                  onChange={(e) =>
                    upd(
                      'pixelsPerUnitMultiplier',
                      Math.max(0.05, Number(e.target.value) || 1)
                    )
                  }
                  className="w-20 bg-zinc-900 border border-zinc-700 rounded px-2 py-0.5 text-right font-mono"
                />
              </label>
            </>
          )}

          {component.imageType === 'Filled' && (
            <>
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-zinc-400">
                  {t('components.image.fillMethod')}
                </span>
                <select
                  value={component.fillMethod}
                  onChange={(e) => upd('fillMethod', e.target.value)}
                  className="bg-zinc-900 border border-zinc-700 rounded px-2 py-1"
                >
                  <option value="Horizontal">
                    {t('components.image.fillMethod.Horizontal')}
                  </option>
                  <option value="Vertical">
                    {t('components.image.fillMethod.Vertical')}
                  </option>
                  <option value="Radial360">
                    {t('components.image.fillMethod.Radial360')}
                  </option>
                  <option value="Radial180">
                    {t('components.image.fillMethod.Radial180')}
                  </option>
                  <option value="Radial90">
                    {t('components.image.fillMethod.Radial90')}
                  </option>
                </select>
              </div>
              <label className="block space-y-1">
                <div className="flex justify-between text-[11px] text-zinc-400">
                  <span>{t('components.image.fillAmount')}</span>
                  <span>{component.fillAmount.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={component.fillAmount}
                  onChange={(e) => upd('fillAmount', Number(e.target.value))}
                  className="w-full accent-blue-500"
                />
              </label>
            </>
          )}

          <label className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-400">
              {t('components.image.raycastTarget')}
            </span>
            <input
              type="checkbox"
              checked={component.raycastTarget}
              onChange={(e) => upd('raycastTarget', e.target.checked)}
              className="accent-blue-500"
            />
          </label>
        </div>
      )}

      {/* TMP_TEXT COMPONENT */}
      {component.type === 'TMP_Text' && (
        <div className="space-y-2">
          <TmpRichTextField
            value={component.text}
            richTextEnabled={component.richText !== false}
            onChange={(val) => upd('text', val)}
          />

          <FontPickerField
            testId="tmp-font-picker"
            label={t('components.tmp.fontAsset')}
            fontId={component.fontId}
            previewSample={component.text}
            onChange={(fid) => upd('fontId', fid)}
          />

          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-[11px] text-zinc-400">
                {t('components.tmp.fontSize')}
              </span>
              <input
                type="number"
                min={6}
                value={component.fontSize}
                onChange={(e) =>
                  upd('fontSize', Math.max(6, Number(e.target.value) || 24))
                }
                className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-zinc-400">
                {t('components.tmp.overflow')}
              </span>
              <select
                value={component.overflowMode}
                onChange={(e) => upd('overflowMode', e.target.value)}
                className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1"
              >
                <option value="Overflow">
                  {t('components.tmp.overflow.Overflow')}
                </option>
                <option value="Ellipsis">
                  {t('components.tmp.overflow.Ellipsis')}
                </option>
                <option value="Truncate">
                  {t('components.tmp.overflow.Truncate')}
                </option>
                <option value="Masking">
                  {t('components.tmp.overflow.Masking')}
                </option>
              </select>
            </label>
          </div>

          {/* Style flags */}
          <div className="flex items-center gap-1">
            {(
              [
                ['bold', 'B'],
                ['italic', 'I'],
                ['underline', 'U'],
                ['strikethrough', 'S'],
                ['upperCase', 'AB'],
              ] as const
            ).map(([flag, lbl]) => {
              const active = component.fontStyle[flag];
              return (
                <button
                  key={flag}
                  onClick={() => upd(`fontStyle.${flag}`, !active)}
                  className={`flex-1 py-1 rounded text-[11px] font-bold border cursor-pointer ${
                    active
                      ? 'bg-blue-600/30 border-blue-500 text-blue-200'
                      : 'bg-zinc-900 border-zinc-700 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {lbl}
                </button>
              );
            })}
          </div>

          <ColorRow
            label={t('components.tmp.vertexColor')}
            color={component.color}
            onChange={(c) => upd('color', c)}
          />

          <div className="grid grid-cols-2 gap-2">
            <select
              value={component.horizontalAlignment}
              onChange={(e) => upd('horizontalAlignment', e.target.value)}
              className="bg-zinc-900 border border-zinc-700 rounded px-2 py-1"
            >
              <option value="Left">{t('components.tmp.alignLeft')}</option>
              <option value="Center">{t('components.tmp.alignCenter')}</option>
              <option value="Right">{t('components.tmp.alignRight')}</option>
              <option value="Justified">
                {t('components.tmp.alignJustified')}
              </option>
            </select>
            <select
              value={component.verticalAlignment}
              onChange={(e) => upd('verticalAlignment', e.target.value)}
              className="bg-zinc-900 border border-zinc-700 rounded px-2 py-1"
            >
              <option value="Top">{t('common.top')}</option>
              <option value="Middle">{t('common.middle')}</option>
              <option value="Bottom">{t('common.bottom')}</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-1.5 text-[11px] text-zinc-400 cursor-pointer">
              <input
                type="checkbox"
                checked={component.richText !== false}
                onChange={(e) => upd('richText', e.target.checked)}
                className="accent-blue-500"
              />
              {t('components.tmp.richText')}
            </label>
            <label className="flex items-center gap-1.5 text-[11px] text-zinc-400 cursor-pointer">
              <input
                type="checkbox"
                checked={component.wordWrapping}
                onChange={(e) => upd('wordWrapping', e.target.checked)}
                className="accent-blue-500"
              />
              {t('components.tmp.wordWrap')}
            </label>
            <label className="flex items-center gap-1.5 text-[11px] text-zinc-400 cursor-pointer">
              <input
                type="checkbox"
                checked={component.autoSize}
                onChange={(e) => upd('autoSize', e.target.checked)}
                className="accent-blue-500"
              />
              {t('components.tmp.autoSize')}
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-0.5">
              <span className="text-[10px] text-zinc-400">
                {t('components.tmp.outlineWidth')}
              </span>
              <input
                type="range"
                min={0}
                max={0.5}
                step={0.02}
                value={component.outlineWidth}
                onChange={(e) => upd('outlineWidth', Number(e.target.value))}
                className="w-full accent-blue-500"
              />
            </label>
            <ColorRow
              label={t('components.tmp.outline')}
              color={component.outlineColor}
              onChange={(c) => upd('outlineColor', c)}
            />
          </div>
        </div>
      )}

      {/* BUTTON COMPONENT + SCREEN TRANSITION BINDING */}
      {component.type === 'Button' && (
        <div className="space-y-2.5">
          <label className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-400">
              {t('components.button.interactable')}
            </span>
            <input
              type="checkbox"
              checked={component.interactable}
              onChange={(e) => upd('interactable', e.target.checked)}
              className="accent-blue-500"
            />
          </label>
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-400">
              {t('components.button.transition')}
            </span>
            <select
              value={component.transition}
              onChange={(e) => upd('transition', e.target.value)}
              className="bg-zinc-900 border border-zinc-700 rounded px-2 py-1"
            >
              <option value="None">{t('components.button.transition.None')}</option>
              <option value="ColorTint">
                {t('components.button.transition.ColorTint')}
              </option>
              <option value="SpriteSwap">
                {t('components.button.transition.SpriteSwap')}
              </option>
              <option value="Animation">
                {t('components.button.transition.Animation')}
              </option>
            </select>
          </div>

          {component.transition === 'ColorTint' && (
            <div className="space-y-1.5 pl-2 border-l border-zinc-700">
              <ColorRow
                label={t('components.button.highlighted')}
                color={component.colors.highlightedColor}
                onChange={(c) => upd('colors.highlightedColor', c)}
              />
              <ColorRow
                label={t('components.button.pressed')}
                color={component.colors.pressedColor}
                onChange={(c) => upd('colors.pressedColor', c)}
              />
              <ColorRow
                label={t('components.button.disabled')}
                color={component.colors.disabledColor}
                onChange={(c) => upd('colors.disabledColor', c)}
              />
            </div>
          )}

          {component.transition === 'SpriteSwap' && (
            <div
              className="space-y-1.5 pl-2 border-l border-zinc-700"
              data-testid="button-sprite-swap-fields"
            >
              <SpritePickerField
                variant="compact"
                showAtlasControls={true}
                label={t('components.button.highlighted')}
                title={`${t('components.button.transition.SpriteSwap')} · ${t('components.button.highlighted')}`}
                spriteId={component.spriteState?.highlightedSpriteId ?? null}
                onChange={(sid) => upd('spriteState.highlightedSpriteId', sid)}
              />
              <SpritePickerField
                variant="compact"
                showAtlasControls={true}
                label={t('components.button.pressed')}
                title={`${t('components.button.transition.SpriteSwap')} · ${t('components.button.pressed')}`}
                spriteId={component.spriteState?.pressedSpriteId ?? null}
                onChange={(sid) => upd('spriteState.pressedSpriteId', sid)}
              />
              <SpritePickerField
                variant="compact"
                showAtlasControls={true}
                label={t('components.button.selected')}
                title={`${t('components.button.transition.SpriteSwap')} · ${t('components.button.selected')}`}
                spriteId={component.spriteState?.selectedSpriteId ?? null}
                onChange={(sid) => upd('spriteState.selectedSpriteId', sid)}
              />
              <SpritePickerField
                variant="compact"
                showAtlasControls={true}
                label={t('components.button.disabled')}
                title={`${t('components.button.transition.SpriteSwap')} · ${t('components.button.disabled')}`}
                spriteId={component.spriteState?.disabledSpriteId ?? null}
                onChange={(sid) => upd('spriteState.disabledSpriteId', sid)}
              />
            </div>
          )}

          {/* Screen/Popup Navigation Transition */}
          {!editingPrefabId && activeScreenId && (
            <div className="p-2 rounded-lg bg-blue-950/35 border border-blue-500/30 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-blue-300 flex items-center gap-1">
                  <ArrowRight className="w-3 h-3" />
                  {t('components.button.onClickTransition')}
                </span>
                {existingTransition && (
                  <button
                    onClick={() => deleteTransition(existingTransition.id)}
                    className="text-[10px] text-red-400 hover:text-red-300 cursor-pointer"
                  >
                    {t('common.clear')}
                  </button>
                )}
              </div>

              <select
                data-testid="button-transition-action-select"
                value={existingTransition?.action ?? ''}
                onChange={(e) => {
                  const act = e.target.value as TransitionAction | '';
                  if (!act) {
                    if (existingTransition) deleteTransition(existingTransition.id);
                    return;
                  }
                  const screensMap = useStudioStore.getState().project.screens;
                  const screens = Object.values(screensMap);
                  const expectedKind =
                    act === 'openPopup'
                      ? 'popup'
                      : act === 'openScreen'
                        ? 'screen'
                        : null;
                  const existingTarget = existingTransition?.targetScreenId
                    ? screensMap[existingTransition.targetScreenId]
                    : null;
                  const keepExistingTarget =
                    Boolean(existingTarget) &&
                    expectedKind !== null &&
                    existingTarget!.kind === expectedKind;
                  const defaultTarget =
                    act === 'openPopup'
                      ? screens.find((s) => s.kind === 'popup')?.id ?? null
                      : act === 'openScreen'
                        ? screens.find(
                            (s) => s.kind === 'screen' && s.id !== activeScreenId
                          )?.id ??
                          screens.find((s) => s.kind === 'screen')?.id ??
                          null
                        : null;
                  const nextTargetId = keepExistingTarget
                    ? existingTransition!.targetScreenId
                    : defaultTarget;
                  const nextTargetAltId = keepExistingTarget
                    ? existingTransition?.targetAlternativeId ?? null
                    : null;
                  upsertButtonTransition(
                    activeScreenId,
                    nodeId,
                    act,
                    nextTargetId,
                    existingTransition?.label,
                    {
                      sourceAlternativeId: normalizedActiveAltId,
                      targetAlternativeId: nextTargetAltId,
                    }
                  );
                }}
                className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-zinc-100"
              >
                <option value="">{t('components.button.noTransition')}</option>
                <option value="openScreen">
                  {t('components.button.openScreen')}
                </option>
                <option value="openPopup">
                  {t('components.button.openPopup')}
                </option>
                <option value="closePopup">
                  {t('components.button.closePopup')}
                </option>
                <option value="goBack">{t('components.button.goBack')}</option>
              </select>

              {inheritedDefaultTransition && (
                <div className="text-[10px] text-zinc-400 bg-zinc-900/70 border border-zinc-800 rounded px-2 py-1">
                  {t('components.button.inheritsDefaultTransition', {
                    action: inheritedDefaultTransition.action,
                    target: inheritedDefaultTransition.targetScreenId
                      ? inheritedTargetScreenName ??
                        inheritedDefaultTransition.targetScreenId
                      : t('common.none'),
                  })}
                </div>
              )}

              {existingTransition &&
                (existingTransition.action === 'openScreen' ||
                  existingTransition.action === 'openPopup') && (
                  <div className="space-y-1.5">
                    <ScreenPickerField
                      testId="button-transition-target-picker"
                      allowAlternatives
                      value={existingTransition.targetScreenId ?? null}
                      alternativeValue={
                        existingTransition.targetAlternativeId ?? null
                      }
                      kindFilter={
                        existingTransition.action === 'openPopup'
                          ? 'popup'
                          : 'screen'
                      }
                      placeholder={t('components.button.selectDestination')}
                      onChange={(targetId) =>
                        upsertButtonTransition(
                          activeScreenId,
                          nodeId,
                          existingTransition.action,
                          targetId,
                          existingTransition.label,
                          {
                            sourceAlternativeId: normalizedActiveAltId,
                            targetAlternativeId: null,
                          }
                        )
                      }
                      onSelectTarget={(targetId, targetAltId) =>
                        upsertButtonTransition(
                          activeScreenId,
                          nodeId,
                          existingTransition.action,
                          targetId,
                          existingTransition.label,
                          {
                            sourceAlternativeId: normalizedActiveAltId,
                            targetAlternativeId: targetAltId,
                          }
                        )
                      }
                    />

                    {targetScreenDoc && targetScreenAlternatives.length > 0 && (
                      <label className="block space-y-1">
                        <span className="text-[10px] text-zinc-400">
                          {t('components.button.targetVariantLabel')}
                        </span>
                        <select
                          data-testid="button-transition-target-alt-select"
                          value={existingTransition.targetAlternativeId ?? ''}
                          onChange={(e) =>
                            upsertButtonTransition(
                              activeScreenId,
                              nodeId,
                              existingTransition.action,
                              existingTransition.targetScreenId,
                              existingTransition.label,
                              {
                                sourceAlternativeId: normalizedActiveAltId,
                                targetAlternativeId: e.target.value || null,
                              }
                            )
                          }
                          className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-[11px] text-zinc-100"
                        >
                          <option value="">{t('common.default')}</option>
                          {targetScreenAlternatives.map((alt) => (
                            <option key={alt.id} value={alt.id}>
                              [
                              {alt.kind === 'state'
                                ? t('common.state')
                                : alt.kind === 'visual'
                                  ? t('common.visual')
                                  : t('common.standalone')}
                              ] {alt.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </div>
                )}
            </div>
          )}
        </div>
      )}

      {/* TOGGLE */}
      {component.type === 'Toggle' && (
        <div className="space-y-2">
          <label className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-400">
              {t('components.toggle.isOn')}
            </span>
            <input
              type="checkbox"
              checked={component.isOn}
              onChange={(e) => upd('isOn', e.target.checked)}
              className="accent-blue-500"
            />
          </label>
          <label className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-400">
              {t('components.button.interactable')}
            </span>
            <input
              type="checkbox"
              checked={component.interactable}
              onChange={(e) => upd('interactable', e.target.checked)}
              className="accent-blue-500"
            />
          </label>
          <NodePickerField
            testId="toggle-graphic-node-picker"
            label={t('components.toggle.checkmarkGraphic')}
            value={component.graphicNodeId}
            currentNodeId={nodeId}
            allNodes={allNodes}
            preferredComponents={['Image', 'RawImage']}
            onChange={(nid) => upd('graphicNodeId', nid)}
          />
          <NodePickerField
            testId="toggle-group-node-picker"
            label={t('components.toggle.toggleGroup')}
            value={component.toggleGroupNodeId ?? null}
            currentNodeId={nodeId}
            allNodes={allNodes}
            requiredComponent="ToggleGroup"
            onChange={(nid) => upd('toggleGroupNodeId', nid)}
          />
        </div>
      )}

      {/* TOGGLE GROUP */}
      {component.type === 'ToggleGroup' && (
        <div className="space-y-2">
          <label className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-400">
              {t('components.toggleGroup.allowSwitchOff')}
            </span>
            <input
              type="checkbox"
              checked={component.allowSwitchOff}
              onChange={(e) => upd('allowSwitchOff', e.target.checked)}
              className="accent-blue-500"
            />
          </label>
          <div className="text-[10px] text-zinc-500">
            {t('components.toggleGroup.hint')}
          </div>
        </div>
      )}

      {/* RAW IMAGE */}
      {component.type === 'RawImage' && (
        <div className="space-y-2">
          <SpritePickerField
            testId="rawimage-texture-picker"
            label={t('components.rawImage.texture')}
            title={t('picker.texture.title')}
            spriteId={component.textureId}
            onChange={(tid) => upd('textureId', tid)}
          />

          <ColorRow
            label={t('common.color')}
            color={component.color}
            onChange={(c) => upd('color', c)}
          />

          <div className="space-y-1">
            <span className="text-[11px] text-zinc-400">
              {t('components.rawImage.uvRect')}
            </span>
            <div className="grid grid-cols-4 gap-1">
              {(
                [
                  ['x', 'X'],
                  ['y', 'Y'],
                  ['width', 'W'],
                  ['height', 'H'],
                ] as const
              ).map(([field, lbl]) => (
                <label
                  key={field}
                  className="flex flex-col bg-zinc-900 border border-zinc-700/80 rounded px-1.5 py-0.5"
                >
                  <span className="text-[9px] uppercase text-zinc-500">{lbl}</span>
                  <input
                    type="number"
                    step={0.05}
                    value={component.uvRect[field]}
                    onChange={(e) =>
                      upd(`uvRect.${field}`, Number(e.target.value) || 0)
                    }
                    className="w-full bg-transparent text-xs text-zinc-100 font-mono focus:outline-none"
                  />
                </label>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between">
            <label className="flex items-center gap-1.5 text-[11px] text-zinc-400">
              <input
                type="checkbox"
                checked={component.raycastTarget}
                onChange={(e) => upd('raycastTarget', e.target.checked)}
                className="accent-blue-500"
              />
              {t('components.image.raycastTarget')}
            </label>
            <label className="flex items-center gap-1.5 text-[11px] text-zinc-400">
              <input
                type="checkbox"
                checked={component.maskable}
                onChange={(e) => upd('maskable', e.target.checked)}
                className="accent-blue-500"
              />
              {t('components.rawImage.maskable')}
            </label>
          </div>
        </div>
      )}

      {/* TMP_DROPDOWN */}
      {component.type === 'TMP_Dropdown' && (
        <div className="space-y-2.5">
          <label className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-400">
              {t('components.button.interactable')}
            </span>
            <input
              type="checkbox"
              checked={component.interactable}
              onChange={(e) => upd('interactable', e.target.checked)}
              className="accent-blue-500"
            />
          </label>

          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-zinc-400">
              {t('components.dropdown.selectedIndex')}
            </span>
            <select
              value={component.value}
              onChange={(e) => upd('value', Number(e.target.value) || 0)}
              className="flex-1 bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-zinc-100"
            >
              {component.options.length === 0 ? (
                <option value={0}>{t('components.dropdown.noOptions')}</option>
              ) : (
                component.options.map((opt, idx) => (
                  <option key={idx} value={idx}>
                    [{idx}] {opt.text || t('components.dropdown.emptyOption')}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-zinc-400">
                {t('components.dropdown.optionsCount', {
                  count: component.options.length,
                })}
              </span>
              <button
                type="button"
                onClick={() =>
                  upd('options', [
                    ...component.options,
                    {
                      text: t('components.dropdown.newOptionName', {
                        letter: String.fromCharCode(65 + component.options.length),
                      }),
                      imageId: null,
                    },
                  ])
                }
                className="flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-[10px] text-blue-300 cursor-pointer"
              >
                <Plus className="w-3 h-3" /> {t('common.add')}
              </button>
            </div>
            <div className="space-y-1 max-h-36 overflow-y-auto">
              {component.options.map((opt, idx) => (
                <div
                  key={idx}
                  onContextMenu={(e) => {
                    openContextMenuFromEvent(
                      e,
                      [
                        {
                          type: 'item',
                          id: `dd-opt-default-${idx}`,
                          label: t('contextMenu.setDefaultOption'),
                          icon: <Star className="w-3.5 h-3.5" />,
                          checked: component.value === idx,
                          onSelect: () => upd('value', idx),
                        },
                        {
                          type: 'item',
                          id: `dd-opt-dup-${idx}`,
                          label: t('contextMenu.duplicateOption'),
                          icon: <Copy className="w-3.5 h-3.5" />,
                          onSelect: () => {
                            const next = [...component.options];
                            next.splice(idx + 1, 0, { ...opt });
                            upd('options', next);
                            if (idx < component.value) {
                              upd('value', component.value + 1);
                            }
                          },
                        },
                        { type: 'separator' },
                        {
                          type: 'item',
                          id: `dd-opt-up-${idx}`,
                          label: t('contextMenu.moveOptionUp'),
                          icon: <ArrowUp className="w-3.5 h-3.5" />,
                          disabled: idx === 0,
                          onSelect: () => {
                            const next = [...component.options];
                            [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                            upd('options', next);
                            if (component.value === idx) upd('value', idx - 1);
                            else if (component.value === idx - 1) upd('value', idx);
                          },
                        },
                        {
                          type: 'item',
                          id: `dd-opt-down-${idx}`,
                          label: t('contextMenu.moveOptionDown'),
                          icon: <ArrowDown className="w-3.5 h-3.5" />,
                          disabled: idx >= component.options.length - 1,
                          onSelect: () => {
                            const next = [...component.options];
                            [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
                            upd('options', next);
                            if (component.value === idx) upd('value', idx + 1);
                            else if (component.value === idx + 1) upd('value', idx);
                          },
                        },
                        {
                          type: 'item',
                          id: `dd-opt-ins-above-${idx}`,
                          label: t('contextMenu.insertOptionAbove'),
                          icon: <Plus className="w-3.5 h-3.5" />,
                          onSelect: () => {
                            const next = [...component.options];
                            next.splice(idx, 0, {
                              text: `Option ${component.options.length + 1}`,
                              imageId: null,
                            });
                            upd('options', next);
                            if (idx <= component.value) {
                              upd('value', component.value + 1);
                            }
                          },
                        },
                        {
                          type: 'item',
                          id: `dd-opt-ins-below-${idx}`,
                          label: t('contextMenu.insertOptionBelow'),
                          icon: <Plus className="w-3.5 h-3.5" />,
                          onSelect: () => {
                            const next = [...component.options];
                            next.splice(idx + 1, 0, {
                              text: `Option ${component.options.length + 1}`,
                              imageId: null,
                            });
                            upd('options', next);
                            if (idx < component.value) {
                              upd('value', component.value + 1);
                            }
                          },
                        },
                        ...(opt.imageId
                          ? [
                              { type: 'separator' as const },
                              {
                                type: 'item' as const,
                                id: `dd-opt-clear-icon-${idx}`,
                                label: t('contextMenu.clearOptionIcon'),
                                icon: <X className="w-3.5 h-3.5" />,
                                onSelect: () => {
                                  const next = component.options.map((o, i) =>
                                    i === idx ? { ...o, imageId: null } : o
                                  );
                                  upd('options', next);
                                },
                              },
                            ]
                          : []),
                        { type: 'separator' },
                        {
                          type: 'item',
                          id: `dd-opt-remove-${idx}`,
                          label: t('contextMenu.removeOption'),
                          icon: <Trash2 className="w-3.5 h-3.5" />,
                          danger: true,
                          onSelect: () => {
                            const next = component.options.filter(
                              (_, i) => i !== idx
                            );
                            upd('options', next);
                            if (next.length === 0) {
                              upd('value', 0);
                            } else if (idx < component.value) {
                              upd('value', component.value - 1);
                            } else if (component.value >= next.length) {
                              upd('value', next.length - 1);
                            }
                          },
                        },
                      ],
                      { testId: `ctx-dropdown-option-${idx}` }
                    );
                  }}
                  className="flex items-center gap-1"
                >
                  <span className="text-[10px] font-mono text-zinc-500 w-4 text-right shrink-0">
                    {idx}
                  </span>
                  <SpritePickerField
                    variant="icon"
                    title={t('components.dropdown.optionIconTooltip', {
                      label: opt.text || `#${idx}`,
                    })}
                    spriteId={opt.imageId ?? null}
                    onChange={(sid) => {
                      const next = component.options.map((o, i) =>
                        i === idx ? { ...o, imageId: sid } : o
                      );
                      upd('options', next);
                    }}
                  />
                  <input
                    type="text"
                    value={opt.text}
                    onChange={(e) => {
                      const next = component.options.map((o, i) =>
                        i === idx ? { ...o, text: e.target.value } : o
                      );
                      upd('options', next);
                    }}
                    className="flex-1 bg-zinc-900 border border-zinc-700 rounded px-1.5 py-0.5 text-xs text-zinc-100 focus:outline-none focus:border-blue-500"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const next = component.options.filter((_, i) => i !== idx);
                      upd('options', next);
                      if (component.value >= next.length && next.length > 0) {
                        upd('value', next.length - 1);
                      }
                    }}
                    title={t('components.dropdown.removeOptionTooltip')}
                    className="p-0.5 rounded hover:bg-zinc-800 text-zinc-500 hover:text-red-400 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <label className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-zinc-400">
              {t('components.dropdown.alphaFadeSpeed')}
            </span>
            <input
              type="number"
              min={0}
              step={0.05}
              value={component.alphaFadeSpeed}
              onChange={(e) =>
                upd('alphaFadeSpeed', Math.max(0, Number(e.target.value) || 0))
              }
              className="w-20 bg-zinc-900 border border-zinc-700 rounded px-2 py-0.5 text-right font-mono"
            />
          </label>

          <div className="space-y-1.5 pt-1 border-t border-zinc-800/80">
            <NodePickerField
              label={t('components.dropdown.captionTextNode')}
              value={component.captionTextNodeId}
              currentNodeId={nodeId}
              allNodes={allNodes}
              preferredComponents={['TMP_Text']}
              onChange={(nid) => upd('captionTextNodeId', nid)}
            />
            <NodePickerField
              label={t('components.dropdown.templateNode')}
              value={component.templateNodeId}
              currentNodeId={nodeId}
              allNodes={allNodes}
              preferredComponents={['ScrollRect']}
              onChange={(nid) => upd('templateNodeId', nid)}
            />
            <NodePickerField
              label={t('components.dropdown.itemTextNode')}
              value={component.itemTextNodeId}
              currentNodeId={nodeId}
              allNodes={allNodes}
              preferredComponents={['TMP_Text']}
              onChange={(nid) => upd('itemTextNodeId', nid)}
            />
          </div>
        </div>
      )}

      {/* NESTED CANVAS (OVERRIDE SORTING - ADVANCED MODE) */}
      {component.type === 'Canvas' && (
        <div className="space-y-2">
          <label className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-300 font-medium">
              {t('components.canvas.overrideSorting')}
            </span>
            <input
              type="checkbox"
              checked={component.overrideSorting}
              onChange={(e) => upd('overrideSorting', e.target.checked)}
              className="accent-indigo-500"
            />
          </label>
          {component.overrideSorting && (
            <>
              <label className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-zinc-400">
                  {t('canvasSettings.sortOrder')}
                </span>
                <input
                  type="number"
                  value={component.sortingOrder}
                  onChange={(e) =>
                    upd('sortingOrder', Math.round(Number(e.target.value) || 0))
                  }
                  className="w-24 bg-zinc-900 border border-zinc-700 rounded px-2 py-0.5 text-right font-mono"
                />
              </label>
              <label className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-zinc-400">
                  {t('components.canvas.sortingLayer')}
                </span>
                <input
                  type="text"
                  value={component.sortingLayerName}
                  onChange={(e) =>
                    upd('sortingLayerName', e.target.value || 'Default')
                  }
                  className="w-28 bg-zinc-900 border border-zinc-700 rounded px-2 py-0.5 text-xs text-zinc-100"
                />
              </label>
            </>
          )}
          <label className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-400">
              {t('components.canvas.overridePixelPerfect')}
            </span>
            <input
              type="checkbox"
              checked={component.overridePixelPerfect}
              onChange={(e) => upd('overridePixelPerfect', e.target.checked)}
              className="accent-indigo-500"
            />
          </label>
          {component.overridePixelPerfect && (
            <label className="flex items-center justify-between pl-2">
              <span className="text-[11px] text-zinc-400">
                {t('canvasSettings.pixelPerfect')}
              </span>
              <input
                type="checkbox"
                checked={component.pixelPerfect}
                onChange={(e) => upd('pixelPerfect', e.target.checked)}
                className="accent-indigo-500"
              />
            </label>
          )}
        </div>
      )}

      {/* GRAPHIC RAYCASTER (ADVANCED MODE) */}
      {component.type === 'GraphicRaycaster' && (
        <div className="space-y-2">
          <label className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-400">
              {t('components.raycaster.ignoreReversed')}
            </span>
            <input
              type="checkbox"
              checked={component.ignoreReversedGraphics}
              onChange={(e) => upd('ignoreReversedGraphics', e.target.checked)}
              className="accent-indigo-500"
            />
          </label>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-zinc-400">
              {t('components.raycaster.blockingObjects')}
            </span>
            <select
              value={component.blockingObjects}
              onChange={(e) => upd('blockingObjects', e.target.value)}
              className="bg-zinc-900 border border-zinc-700 rounded px-2 py-1"
            >
              <option value="None">{t('components.raycaster.blocking.None')}</option>
              <option value="TwoD">{t('components.raycaster.blocking.TwoD')}</option>
              <option value="ThreeD">
                {t('components.raycaster.blocking.ThreeD')}
              </option>
              <option value="All">{t('components.raycaster.blocking.All')}</option>
            </select>
          </div>
        </div>
      )}

      {/* SLIDER */}
      {component.type === 'Slider' && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-400">
              {t('components.slider.direction')}
            </span>
            <select
              value={component.direction}
              onChange={(e) => upd('direction', e.target.value)}
              className="bg-zinc-900 border border-zinc-700 rounded px-2 py-1"
            >
              <option value="LeftToRight">
                {t('components.slider.dir.LeftToRight')}
              </option>
              <option value="RightToLeft">
                {t('components.slider.dir.RightToLeft')}
              </option>
              <option value="BottomToTop">
                {t('components.slider.dir.BottomToTop')}
              </option>
              <option value="TopToBottom">
                {t('components.slider.dir.TopToBottom')}
              </option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-0.5">
              <span className="text-[10px] text-zinc-400">{t('common.min')}</span>
              <input
                type="number"
                value={component.minValue}
                onChange={(e) => upd('minValue', Number(e.target.value))}
                className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1 font-mono"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[10px] text-zinc-400">{t('common.max')}</span>
              <input
                type="number"
                value={component.maxValue}
                onChange={(e) => upd('maxValue', Number(e.target.value))}
                className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1 font-mono"
              />
            </label>
          </div>
          <label className="block space-y-1">
            <div className="flex justify-between text-[11px] text-zinc-400">
              <span>{t('common.value')}</span>
              <span className="font-mono">{component.value.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={component.minValue}
              max={component.maxValue}
              step={component.wholeNumbers ? 1 : 0.01}
              value={component.value}
              onChange={(e) => upd('value', Number(e.target.value))}
              className="w-full accent-blue-500"
            />
          </label>
          <label className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-400">
              {t('components.slider.wholeNumbers')}
            </span>
            <input
              type="checkbox"
              checked={component.wholeNumbers}
              onChange={(e) => upd('wholeNumbers', e.target.checked)}
              className="accent-blue-500"
            />
          </label>
        </div>
      )}

      {/* TMP_INPUTFIELD */}
      {component.type === 'TMP_InputField' && (
        <div className="space-y-2">
          <label className="block space-y-1">
            <span className="text-[11px] text-zinc-400">
              {t('components.input.initialText')}
            </span>
            <input
              type="text"
              value={component.text}
              onChange={(e) => upd('text', e.target.value)}
              className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1"
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <select
              value={component.contentType}
              onChange={(e) => upd('contentType', e.target.value)}
              className="bg-zinc-900 border border-zinc-700 rounded px-2 py-1"
            >
              <option value="Standard">
                {t('components.input.contentType.Standard')}
              </option>
              <option value="IntegerNumber">
                {t('components.input.contentType.IntegerNumber')}
              </option>
              <option value="DecimalNumber">
                {t('components.input.contentType.DecimalNumber')}
              </option>
              <option value="Password">
                {t('components.input.contentType.Password')}
              </option>
              <option value="EmailAddress">
                {t('components.input.contentType.EmailAddress')}
              </option>
            </select>
            <input
              type="number"
              min={0}
              value={component.characterLimit}
              onChange={(e) =>
                upd('characterLimit', Math.max(0, Number(e.target.value) || 0))
              }
              title={t('components.input.charLimitTooltip')}
              className="bg-zinc-900 border border-zinc-700 rounded px-2 py-1 font-mono"
            />
          </div>
        </div>
      )}

      {/* SCROLLRECT */}
      {component.type === 'ScrollRect' && (
        <div className="space-y-2">
          <div className="flex items-center gap-4">
            <label className="flex items-center gap-1.5 text-[11px] text-zinc-300">
              <input
                type="checkbox"
                checked={component.horizontal}
                onChange={(e) => upd('horizontal', e.target.checked)}
                className="accent-blue-500"
              />
              {t('common.horizontal')}
            </label>
            <label className="flex items-center gap-1.5 text-[11px] text-zinc-300">
              <input
                type="checkbox"
                checked={component.vertical}
                onChange={(e) => upd('vertical', e.target.checked)}
                className="accent-blue-500"
              />
              {t('common.vertical')}
            </label>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-400">
              {t('components.scroll.movementType')}
            </span>
            <select
              value={component.movementType}
              onChange={(e) => upd('movementType', e.target.value)}
              className="bg-zinc-900 border border-zinc-700 rounded px-2 py-1"
            >
              <option value="Elastic">
                {t('components.scroll.movement.Elastic')}
              </option>
              <option value="Clamped">
                {t('components.scroll.movement.Clamped')}
              </option>
              <option value="Unrestricted">
                {t('components.scroll.movement.Unrestricted')}
              </option>
            </select>
          </div>
          <NodePickerField
            testId="scrollrect-content-node-picker"
            label={t('components.scroll.contentNode')}
            value={component.contentNodeId}
            currentNodeId={nodeId}
            allNodes={allNodes}
            onChange={(nid) => upd('contentNodeId', nid)}
          />
          <NodePickerField
            testId="scrollrect-viewport-node-picker"
            label={t('components.scroll.viewportNode')}
            value={component.viewportNodeId}
            currentNodeId={nodeId}
            allNodes={allNodes}
            preferredComponents={['RectMask2D', 'Mask']}
            onChange={(nid) => upd('viewportNodeId', nid)}
          />
        </div>
      )}

      {/* RECTMASK2D */}
      {component.type === 'RectMask2D' && (
        <div className="text-[11px] text-zinc-400">
          {t('components.rectMask2D.desc')}
        </div>
      )}

      {/* MASK */}
      {component.type === 'Mask' && (
        <div className="space-y-1.5">
          <label className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-400">
              {t('components.mask.showMaskGraphic')}
            </span>
            <input
              type="checkbox"
              checked={component.showMaskGraphic}
              onChange={(e) => upd('showMaskGraphic', e.target.checked)}
              className="accent-blue-500"
            />
          </label>
          <p className="text-[10px] text-zinc-500">
            {t('components.mask.desc')}
          </p>
        </div>
      )}

      {/* SOFTMASK (Coffee.UISoftMask) */}
      {component.type === 'SoftMask' && (
        <div className="space-y-2">
          <label className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-400">
              {t('components.softMask.maskingMode')}
            </span>
            <select
              value={component.maskingMode}
              onChange={(e) => upd('maskingMode', e.target.value)}
              className="bg-zinc-900 border border-zinc-700 rounded px-1.5 py-0.5 text-[11px] text-zinc-100"
            >
              <option value="SoftMasking">SoftMasking</option>
              <option value="AntiAliasing">AntiAliasing</option>
              <option value="Normal">Normal</option>
            </select>
          </label>
          {component.maskingMode !== 'AntiAliasing' && (
            <label className="flex items-center justify-between">
              <span className="text-[11px] text-zinc-400">
                {t('components.mask.showMaskGraphic')}
              </span>
              <input
                type="checkbox"
                checked={component.showMaskGraphic}
                onChange={(e) => upd('showMaskGraphic', e.target.checked)}
                className="accent-blue-500"
              />
            </label>
          )}
          {component.maskingMode === 'SoftMasking' && (
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] text-zinc-400">
                <span>{t('components.softMask.softnessRange')}</span>
                <span className="font-mono">
                  {component.softnessRange.min.toFixed(2)} – {component.softnessRange.max.toFixed(2)}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={component.softnessRange.min}
                  onChange={(e) =>
                    upd('softnessRange', {
                      min: Math.min(Number(e.target.value), component.softnessRange.max),
                      max: component.softnessRange.max,
                    })
                  }
                  className="accent-blue-500"
                />
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={component.softnessRange.max}
                  onChange={(e) =>
                    upd('softnessRange', {
                      min: component.softnessRange.min,
                      max: Math.max(Number(e.target.value), component.softnessRange.min),
                    })
                  }
                  className="accent-blue-500"
                />
              </div>
            </div>
          )}
          {component.maskingMode === 'AntiAliasing' && (
            <label className="block space-y-1">
              <div className="flex justify-between text-[11px] text-zinc-400">
                <span>{t('components.softMask.aaThreshold')}</span>
                <span className="font-mono">
                  {component.antiAliasingThreshold.toFixed(2)}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={component.antiAliasingThreshold}
                onChange={(e) => upd('antiAliasingThreshold', Number(e.target.value))}
                className="w-full accent-blue-500"
              />
            </label>
          )}
          <label className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-400">
              {t('components.softMask.downSampling')}
            </span>
            <select
              value={component.downSamplingRate}
              onChange={(e) => upd('downSamplingRate', e.target.value)}
              className="bg-zinc-900 border border-zinc-700 rounded px-1.5 py-0.5 text-[11px] text-zinc-100"
            >
              <option value="None">None</option>
              <option value="x1">x1</option>
              <option value="x2">x2</option>
              <option value="x4">x4</option>
              <option value="x8">x8</option>
            </select>
          </label>
          <label className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-400">
              {t('components.softMask.alphaHitTest')}
            </span>
            <input
              type="checkbox"
              checked={component.alphaHitTest}
              onChange={(e) => upd('alphaHitTest', e.target.checked)}
              className="accent-blue-500"
            />
          </label>
        </div>
      )}

      {/* SOFTMASKABLE */}
      {component.type === 'SoftMaskable' && (
        <div className="space-y-1.5">
          <label className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-400">
              {t('components.softMaskable.ignoreSelf')}
            </span>
            <input
              type="checkbox"
              checked={component.ignoreSelf}
              onChange={(e) => upd('ignoreSelf', e.target.checked)}
              className="accent-blue-500"
            />
          </label>
          <label className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-400">
              {t('components.softMaskable.ignoreChildren')}
            </span>
            <input
              type="checkbox"
              checked={component.ignoreChildren}
              onChange={(e) => upd('ignoreChildren', e.target.checked)}
              className="accent-blue-500"
            />
          </label>
          <label className="block space-y-1">
            <div className="flex justify-between text-[11px] text-zinc-400">
              <span>{t('components.softMaskable.power')}</span>
              <span className="font-mono">{component.power.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={0.5}
              max={5}
              step={0.05}
              value={component.power}
              onChange={(e) => upd('power', Number(e.target.value))}
              className="w-full accent-blue-500"
            />
          </label>
        </div>
      )}

      {/* MASKINGSHAPE */}
      {component.type === 'MaskingShape' && (
        <div className="space-y-2">
          <label className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-400">
              {t('components.maskingShape.method')}
            </span>
            <select
              value={component.maskingMethod}
              onChange={(e) => upd('maskingMethod', e.target.value)}
              className="bg-zinc-900 border border-zinc-700 rounded px-1.5 py-0.5 text-[11px] text-zinc-100"
            >
              <option value="Additive">Additive</option>
              <option value="Subtract">Subtract</option>
            </select>
          </label>
          <label className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-400">
              {t('components.mask.showMaskGraphic')}
            </span>
            <input
              type="checkbox"
              checked={component.showMaskGraphic}
              onChange={(e) => upd('showMaskGraphic', e.target.checked)}
              className="accent-blue-500"
            />
          </label>
          <label className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-400">
              {t('components.maskingShape.raycastMethod')}
            </span>
            <select
              value={component.raycastMethod}
              onChange={(e) => upd('raycastMethod', e.target.value)}
              className="bg-zinc-900 border border-zinc-700 rounded px-1.5 py-0.5 text-[11px] text-zinc-100"
            >
              <option value="Auto">Auto</option>
              <option value="Additive">Additive</option>
              <option value="Subtract">Subtract</option>
              <option value="Ignore">Ignore</option>
            </select>
          </label>
        </div>
      )}

      {/* CANVASRENDERER */}
      {component.type === 'CanvasRenderer' && (
        <label className="flex items-center justify-between">
          <span className="text-[11px] text-zinc-400">
            {t('components.canvasRenderer.cullTransparentMesh')}
          </span>
          <input
            type="checkbox"
            checked={component.cullTransparentMesh}
            onChange={(e) => upd('cullTransparentMesh', e.target.checked)}
            className="accent-blue-500"
          />
        </label>
      )}

      {/* CANVASGROUP */}
      {component.type === 'CanvasGroup' && (
        <div className="space-y-2">
          <label className="block space-y-1">
            <div className="flex justify-between text-[11px] text-zinc-400">
              <span>{t('components.canvasGroup.alpha')}</span>
              <span className="font-mono">{component.alpha.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={component.alpha}
              onChange={(e) => upd('alpha', Number(e.target.value))}
              className="w-full accent-blue-500"
            />
          </label>
          <label className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-400">
              {t('components.button.interactable')}
            </span>
            <input
              type="checkbox"
              checked={component.interactable}
              onChange={(e) => upd('interactable', e.target.checked)}
              className="accent-blue-500"
            />
          </label>
          <label className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-400">
              {t('components.canvasGroup.blocksRaycasts')}
            </span>
            <input
              type="checkbox"
              checked={component.blocksRaycasts}
              onChange={(e) => upd('blocksRaycasts', e.target.checked)}
              className="accent-blue-500"
            />
          </label>
        </div>
      )}

      {/* HORIZONTAL / VERTICAL LAYOUT GROUP */}
      {(component.type === 'HorizontalLayoutGroup' ||
        component.type === 'VerticalLayoutGroup') && (
        <div className="space-y-2.5">
          <PaddingEditor
            padding={component.padding}
            onChange={(side, val) => upd(`padding.${side}`, val)}
            onChangeAll={(next) => upd('padding', next)}
          />

          <label className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-zinc-400">
              {t('components.layout.spacing')}
            </span>
            <input
              type="number"
              value={component.spacing}
              onChange={(e) => upd('spacing', Number(e.target.value) || 0)}
              className="w-20 bg-zinc-900 border border-zinc-700 rounded px-2 py-0.5 text-right font-mono"
            />
          </label>

          <AlignmentGridPicker
            value={component.childAlignment}
            onChange={(v) => upd('childAlignment', v)}
          />

          <label className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-400">
              {t('components.layout.reverseArrangement')}
            </span>
            <input
              type="checkbox"
              checked={component.reverseArrangement}
              onChange={(e) => upd('reverseArrangement', e.target.checked)}
              className="accent-indigo-500"
            />
          </label>

          <div className="space-y-1.5 pt-1 border-t border-zinc-800/80">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-zinc-400">
                {t('components.layout.controlChildSize')}
              </span>
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={component.childControlWidth}
                    onChange={(e) => upd('childControlWidth', e.target.checked)}
                    className="accent-indigo-500"
                  />
                  W
                </label>
                <label className="flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={component.childControlHeight}
                    onChange={(e) => upd('childControlHeight', e.target.checked)}
                    className="accent-indigo-500"
                  />
                  H
                </label>
              </div>
            </div>

            <div className="flex items-center justify-between text-[11px]">
              <span className="text-zinc-400">
                {t('components.layout.useChildScale')}
              </span>
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={component.childScaleWidth}
                    onChange={(e) => upd('childScaleWidth', e.target.checked)}
                    className="accent-indigo-500"
                  />
                  W
                </label>
                <label className="flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={component.childScaleHeight}
                    onChange={(e) => upd('childScaleHeight', e.target.checked)}
                    className="accent-indigo-500"
                  />
                  H
                </label>
              </div>
            </div>

            <div className="flex items-center justify-between text-[11px]">
              <span className="text-zinc-400">
                {t('components.layout.childForceExpand')}
              </span>
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={component.childForceExpandWidth}
                    onChange={(e) =>
                      upd('childForceExpandWidth', e.target.checked)
                    }
                    className="accent-indigo-500"
                  />
                  W
                </label>
                <label className="flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={component.childForceExpandHeight}
                    onChange={(e) =>
                      upd('childForceExpandHeight', e.target.checked)
                    }
                    className="accent-indigo-500"
                  />
                  H
                </label>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* GRID LAYOUT GROUP */}
      {component.type === 'GridLayoutGroup' && (
        <div className="space-y-2.5">
          <PaddingEditor
            padding={component.padding}
            onChange={(side, val) => upd(`padding.${side}`, val)}
            onChangeAll={(next) => upd('padding', next)}
          />

          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-0.5">
              <span className="text-[10px] text-zinc-400">
                {t('components.grid.cellWidth')}
              </span>
              <input
                type="number"
                min={1}
                value={component.cellSize.x}
                onChange={(e) =>
                  upd('cellSize.x', Math.max(1, Number(e.target.value) || 100))
                }
                className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1 font-mono"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[10px] text-zinc-400">
                {t('components.grid.cellHeight')}
              </span>
              <input
                type="number"
                min={1}
                value={component.cellSize.y}
                onChange={(e) =>
                  upd('cellSize.y', Math.max(1, Number(e.target.value) || 100))
                }
                className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1 font-mono"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[10px] text-zinc-400">
                {t('components.grid.spacingX')}
              </span>
              <input
                type="number"
                value={component.spacing.x}
                onChange={(e) => upd('spacing.x', Number(e.target.value) || 0)}
                className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1 font-mono"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[10px] text-zinc-400">
                {t('components.grid.spacingY')}
              </span>
              <input
                type="number"
                value={component.spacing.y}
                onChange={(e) => upd('spacing.y', Number(e.target.value) || 0)}
                className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1 font-mono"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-0.5">
              <span className="text-[10px] text-zinc-400">
                {t('components.grid.startCorner')}
              </span>
              <select
                value={component.startCorner}
                onChange={(e) => upd('startCorner', e.target.value)}
                className="w-full bg-zinc-900 border border-zinc-700 rounded px-1.5 py-1"
              >
                <option value="UpperLeft">
                  {t('components.layout.anchor.UpperLeft')}
                </option>
                <option value="UpperRight">
                  {t('components.layout.anchor.UpperRight')}
                </option>
                <option value="LowerLeft">
                  {t('components.layout.anchor.LowerLeft')}
                </option>
                <option value="LowerRight">
                  {t('components.layout.anchor.LowerRight')}
                </option>
              </select>
            </label>
            <label className="space-y-0.5">
              <span className="text-[10px] text-zinc-400">
                {t('components.grid.startAxis')}
              </span>
              <select
                value={component.startAxis}
                onChange={(e) => upd('startAxis', e.target.value)}
                className="w-full bg-zinc-900 border border-zinc-700 rounded px-1.5 py-1"
              >
                <option value="Horizontal">{t('common.horizontal')}</option>
                <option value="Vertical">{t('common.vertical')}</option>
              </select>
            </label>
          </div>

          <AlignmentGridPicker
            value={component.childAlignment}
            onChange={(v) => upd('childAlignment', v)}
          />

          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-zinc-400">
              {t('components.grid.constraint')}
            </span>
            <select
              value={component.constraint}
              onChange={(e) => upd('constraint', e.target.value)}
              className="bg-zinc-900 border border-zinc-700 rounded px-2 py-1"
            >
              <option value="Flexible">
                {t('components.grid.constraint.Flexible')}
              </option>
              <option value="FixedColumnCount">
                {t('components.grid.constraint.FixedColumnCount')}
              </option>
              <option value="FixedRowCount">
                {t('components.grid.constraint.FixedRowCount')}
              </option>
            </select>
          </div>

          {component.constraint !== 'Flexible' && (
            <label className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-zinc-400">
                {t('components.grid.constraintCount')}
              </span>
              <input
                type="number"
                min={1}
                value={component.constraintCount}
                onChange={(e) =>
                  upd(
                    'constraintCount',
                    Math.max(1, Math.round(Number(e.target.value) || 1))
                  )
                }
                className="w-20 bg-zinc-900 border border-zinc-700 rounded px-2 py-0.5 text-right font-mono"
              />
            </label>
          )}
        </div>
      )}

      {/* LAYOUT ELEMENT */}
      {component.type === 'LayoutElement' && (
        <div className="space-y-2">
          <label className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-300 font-medium">
              {t('components.layoutElement.ignoreLayout')}
            </span>
            <input
              type="checkbox"
              checked={component.ignoreLayout}
              onChange={(e) => upd('ignoreLayout', e.target.checked)}
              className="accent-indigo-500"
            />
          </label>

          {!component.ignoreLayout && (
            <div className="space-y-1.5 pt-1 border-t border-zinc-800/80">
              <OptionalLayoutNumberRow
                label={t('components.layoutElement.minWidth')}
                value={component.minWidth}
                defaultActiveValue={80}
                onChange={(v) => upd('minWidth', v)}
              />
              <OptionalLayoutNumberRow
                label={t('components.layoutElement.minHeight')}
                value={component.minHeight}
                defaultActiveValue={80}
                onChange={(v) => upd('minHeight', v)}
              />
              <OptionalLayoutNumberRow
                label={t('components.layoutElement.preferredWidth')}
                value={component.preferredWidth}
                defaultActiveValue={160}
                onChange={(v) => upd('preferredWidth', v)}
              />
              <OptionalLayoutNumberRow
                label={t('components.layoutElement.preferredHeight')}
                value={component.preferredHeight}
                defaultActiveValue={120}
                onChange={(v) => upd('preferredHeight', v)}
              />
              <OptionalLayoutNumberRow
                label={t('components.layoutElement.flexibleWidth')}
                value={component.flexibleWidth}
                defaultActiveValue={1}
                step={0.1}
                onChange={(v) => upd('flexibleWidth', v)}
              />
              <OptionalLayoutNumberRow
                label={t('components.layoutElement.flexibleHeight')}
                value={component.flexibleHeight}
                defaultActiveValue={1}
                step={0.1}
                onChange={(v) => upd('flexibleHeight', v)}
              />
              <label className="flex items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-zinc-400">
                  {t('components.layoutElement.priority')}
                </span>
                <input
                  type="number"
                  value={component.layoutPriority}
                  onChange={(e) =>
                    upd('layoutPriority', Math.round(Number(e.target.value) || 1))
                  }
                  className="w-20 bg-zinc-900 border border-zinc-700 rounded px-2 py-0.5 text-right font-mono"
                />
              </label>
            </div>
          )}
        </div>
      )}

      {/* CONTENT SIZE FITTER */}
      {component.type === 'ContentSizeFitter' &&
        (() => {
          const selfNode = allNodes[nodeId];
          const parentNode = selfNode?.parentId
            ? allNodes[selfNode.parentId]
            : undefined;
          const hasLayoutSource = Boolean(
            selfNode?.components.some(
              (c) =>
                c.enabled &&
                (c.type === 'TMP_Text' ||
                  c.type === 'Image' ||
                  c.type === 'RawImage' ||
                  c.type === 'HorizontalLayoutGroup' ||
                  c.type === 'VerticalLayoutGroup' ||
                  c.type === 'GridLayoutGroup' ||
                  c.type === 'LayoutElement')
            )
          );
          const parentLayoutComp = parentNode?.components.find(
            (c) =>
              c.enabled &&
              (c.type === 'HorizontalLayoutGroup' ||
                c.type === 'VerticalLayoutGroup' ||
                c.type === 'GridLayoutGroup')
          );
          const parentControlsConflict = Boolean(
            parentLayoutComp &&
              (parentLayoutComp.type === 'GridLayoutGroup' ||
                ((parentLayoutComp.type === 'HorizontalLayoutGroup' ||
                  parentLayoutComp.type === 'VerticalLayoutGroup') &&
                  ((component.horizontalFit !== 'Unconstrained' &&
                    parentLayoutComp.childControlWidth) ||
                    (component.verticalFit !== 'Unconstrained' &&
                      parentLayoutComp.childControlHeight))))
          );

          return (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-zinc-400">
                  {t('components.csf.horizontalFit')}
                </span>
                <select
                  data-testid="csf-horizontal-fit"
                  value={component.horizontalFit}
                  onChange={(e) => upd('horizontalFit', e.target.value)}
                  className="bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-zinc-100"
                >
                  <option value="Unconstrained">
                    {t('components.csf.mode.Unconstrained')}
                  </option>
                  <option value="MinSize">{t('components.csf.mode.MinSize')}</option>
                  <option value="PreferredSize">
                    {t('components.csf.mode.PreferredSize')}
                  </option>
                </select>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-zinc-400">
                  {t('components.csf.verticalFit')}
                </span>
                <select
                  data-testid="csf-vertical-fit"
                  value={component.verticalFit}
                  onChange={(e) => upd('verticalFit', e.target.value)}
                  className="bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-zinc-100"
                >
                  <option value="Unconstrained">
                    {t('components.csf.mode.Unconstrained')}
                  </option>
                  <option value="MinSize">{t('components.csf.mode.MinSize')}</option>
                  <option value="PreferredSize">
                    {t('components.csf.mode.PreferredSize')}
                  </option>
                </select>
              </div>

              {computed && (
                <div className="flex items-center justify-between px-2 py-1 rounded bg-zinc-900/80 border border-zinc-800 text-[10px] text-zinc-400 font-mono">
                  <span>{t('components.csf.computedSize')}</span>
                  <span className="text-zinc-200">
                    {Math.round(computed.width)} × {Math.round(computed.height)}
                  </span>
                </div>
              )}

              {parentControlsConflict && (
                <div className="px-2 py-1.5 rounded bg-amber-950/40 border border-amber-500/35 text-[10px] text-amber-200 leading-snug">
                  {t('components.csf.parentConflictPrefix')}{' '}
                  <strong>{parentLayoutComp?.type}</strong>{' '}
                  {t('components.csf.parentConflictSuffix')}
                </div>
              )}

              {!hasLayoutSource &&
                (component.horizontalFit !== 'Unconstrained' ||
                  component.verticalFit !== 'Unconstrained') && (
                  <div className="px-2 py-1.5 rounded bg-zinc-900/90 border border-zinc-700/70 text-[10px] text-zinc-400 leading-snug">
                    {t('components.csf.missingSourcePrefix')}
                    <code>TMP_Text</code>, <code>Image</code>,{' '}
                    <code>RawImage</code>, <code>LayoutGroup</code>{' '}
                    {t('components.csf.missingSourceOr')}{' '}
                    <code>LayoutElement</code>).
                  </div>
                )}
            </div>
          );
        })()}

      {/* ASPECT RATIO FITTER */}
      {component.type === 'AspectRatioFitter' && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-zinc-400">
              {t('components.arf.aspectMode')}
            </span>
            <select
              value={component.aspectMode}
              onChange={(e) => upd('aspectMode', e.target.value)}
              className="bg-zinc-900 border border-zinc-700 rounded px-2 py-1"
            >
              <option value="None">{t('components.arf.mode.None')}</option>
              <option value="WidthControlsHeight">
                {t('components.arf.mode.WidthControlsHeight')}
              </option>
              <option value="HeightControlsWidth">
                {t('components.arf.mode.HeightControlsWidth')}
              </option>
              <option value="FitInParent">
                {t('components.arf.mode.FitInParent')}
              </option>
              <option value="EnvelopeParent">
                {t('components.arf.mode.EnvelopeParent')}
              </option>
            </select>
          </div>
          <label className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-zinc-400">
              {t('components.arf.aspectRatio')}
            </span>
            <input
              type="number"
              min={0.05}
              step={0.05}
              value={Number(component.aspectRatio.toFixed(3))}
              onChange={(e) =>
                upd('aspectRatio', Math.max(0.05, Number(e.target.value) || 1))
              }
              className="w-24 bg-zinc-900 border border-zinc-700 rounded px-2 py-0.5 text-right font-mono"
            />
          </label>
          <div className="flex items-center gap-1">
            {(
              [
                ['1:1', 1],
                ['4:3', 4 / 3],
                ['16:9', 16 / 9],
                ['9:16', 9 / 16],
              ] as const
            ).map(([lbl, ratio]) => (
              <button
                key={lbl}
                type="button"
                onClick={() => upd('aspectRatio', ratio)}
                className="flex-1 py-0.5 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[10px] text-zinc-300 cursor-pointer"
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
});
