import React from 'react';
import {
  LayoutPadding,
  RGBA,
  SpriteAsset,
  SpriteAtlasAsset,
  TextAnchor,
  TransitionAction,
  UIComponent,
  UINode,
} from '@unity-ui-studio/schema';
import { ComputedRect } from '@unity-ui-studio/layout-engine';
import { useStudioStore } from '../../store/useStudioStore';
import { hexToRgba, rgbaToHex } from '../../utils/color';
import { ArrowRight, Layers, Plus, Scissors, Trash2, X } from 'lucide-react';
import { type TranslationKey, useI18n } from '../../i18n';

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

const ImageSpritePicker: React.FC<{
  spriteId: string | null;
  spriteAtlasId?: string | null;
  allSprites: SpriteAsset[];
  spritesById: Record<string, SpriteAsset>;
  atlases: SpriteAtlasAsset[];
  onSelectSprite: (spriteId: string | null, atlasId: string | null) => void;
  onSelectAtlas: (atlasId: string | null) => void;
  onEditNineSlice: (spriteId: string) => void;
}> = ({
  spriteId,
  spriteAtlasId,
  allSprites,
  spritesById,
  atlases,
  onSelectSprite,
  onSelectAtlas,
  onEditNineSlice,
}) => {
  const { t } = useI18n();
  const [atlasFilter, setAtlasFilter] = React.useState('');
  const [showLimit, setShowLimit] = React.useState(32);

  React.useEffect(() => {
    setAtlasFilter('');
    setShowLimit(32);
  }, [spriteAtlasId]);

  const activeAtlas = React.useMemo(
    () => (spriteAtlasId ? atlases.find((a) => a.id === spriteAtlasId) ?? null : null),
    [atlases, spriteAtlasId]
  );

  // If no explicit atlas is selected, detect if the current sprite is packed in an atlas
  const containingAtlas = React.useMemo(() => {
    if (activeAtlas || !spriteId) return null;
    return atlases.find((a) => a.spriteIds.includes(spriteId)) ?? null;
  }, [activeAtlas, atlases, spriteId]);

  const activeAtlasSprites = React.useMemo(() => {
    if (!activeAtlas) return [];
    const out: SpriteAsset[] = [];
    for (const sid of activeAtlas.spriteIds) {
      const sp = spritesById[sid];
      if (sp) out.push(sp);
    }
    return out;
  }, [activeAtlas, spritesById]);

  const duplicateNameCounts = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const sp of activeAtlasSprites) {
      counts.set(sp.name, (counts.get(sp.name) ?? 0) + 1);
    }
    return counts;
  }, [activeAtlasSprites]);

  const filteredAtlasSprites = React.useMemo(() => {
    const q = atlasFilter.trim().toLowerCase();
    if (!q) return activeAtlasSprites;
    return activeAtlasSprites.filter((sp) =>
      sp.name.toLowerCase().includes(q)
    );
  }, [activeAtlasSprites, atlasFilter]);

  const dropdownSprites = React.useMemo(() => {
    if (!activeAtlas) return allSprites;
    if (spriteId && spritesById[spriteId] && !activeAtlas.spriteIds.includes(spriteId)) {
      return [spritesById[spriteId], ...activeAtlasSprites];
    }
    return activeAtlasSprites;
  }, [activeAtlas, allSprites, activeAtlasSprites, spriteId, spritesById]);

  return (
    <div className="space-y-2">
      {atlases.length > 0 && (
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-400 flex items-center gap-1">
              <Layers className="w-3 h-3 text-cyan-400" />
              Sprite Atlas
            </span>
            {containingAtlas && !activeAtlas && (
              <button
                type="button"
                onClick={() => onSelectAtlas(containingAtlas.id)}
                className="text-[10px] text-cyan-400 hover:text-cyan-300 truncate max-w-[140px] cursor-pointer"
                title={t('components.image.filterByAtlasTooltip', {
                  name: containingAtlas.name,
                })}
              >
                {t('components.image.inAtlas', { name: containingAtlas.name })}
              </button>
            )}
          </div>
          <select
            data-testid="image-sprite-atlas-select"
            value={activeAtlas?.id ?? ''}
            onChange={(e) => onSelectAtlas(e.target.value || null)}
            className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-zinc-100"
          >
            <option value="">{t('components.image.allSpritesOption')}</option>
            {atlases.map((atlas) => {
              const isPsd =
                atlas.id.startsWith('unity_psd_') ||
                /\.ps[db]$/i.test(atlas.unityAssetPath ?? atlas.path ?? '');
              return (
                <option key={atlas.id} value={atlas.id}>
                  {isPsd ? '[PSD] ' : ''}
                  {atlas.name} (
                  {isPsd
                    ? t('assets.atlases.layersCount', {
                        count: atlas.spriteIds.length,
                      })
                    : t('assets.atlases.spritesCount', {
                        count: atlas.spriteIds.length,
                      })}
                  )
                </option>
              );
            })}
          </select>
        </div>
      )}

      {activeAtlas && (
        <div
          className="rounded-lg border border-cyan-500/30 bg-zinc-950/60 p-1.5 space-y-1.5"
          data-testid="atlas-sprite-picker-grid"
        >
          <input
            type="text"
            value={atlasFilter}
            onChange={(e) => setAtlasFilter(e.target.value)}
            placeholder={t('components.image.searchInAtlas', {
              name: activeAtlas.name,
            })}
            className="w-full bg-zinc-900 border border-zinc-700/80 rounded px-2 py-1 text-[11px] text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-cyan-500"
          />
          {filteredAtlasSprites.length > 0 ? (
            <>
              <div className="grid grid-cols-4 gap-1 max-h-40 overflow-y-auto pr-0.5">
                {filteredAtlasSprites.slice(0, showLimit).map((sp) => {
                  const selected = sp.id === spriteId;
                  return (
                    <button
                      key={sp.id}
                      type="button"
                      title={`${sp.name} (${sp.width}×${sp.height})`}
                      onClick={() => onSelectSprite(sp.id, activeAtlas.id)}
                      className={`group flex flex-col items-center rounded p-1 border cursor-pointer transition ${
                        selected
                          ? 'bg-cyan-500/20 border-cyan-400 ring-1 ring-cyan-400/50'
                          : 'bg-zinc-900/90 border-zinc-800 hover:border-zinc-600'
                      }`}
                    >
                      <div className="w-9 h-9 checkerboard-bg rounded flex items-center justify-center overflow-hidden p-0.5">
                        {sp.url ? (
                          sp.spriteRect ? (
                            <svg
                              viewBox={`0 0 ${sp.spriteRect.width} ${sp.spriteRect.height}`}
                              preserveAspectRatio="xMidYMid meet"
                              className="w-full h-full pointer-events-none"
                            >
                              <svg
                                x={0}
                                y={0}
                                width={sp.spriteRect.width}
                                height={sp.spriteRect.height}
                                overflow="hidden"
                              >
                                <image
                                  href={sp.url}
                                  x={-sp.spriteRect.x}
                                  y={-sp.spriteRect.y}
                                  width={sp.spriteRect.textureWidth}
                                  height={sp.spriteRect.textureHeight}
                                  preserveAspectRatio="none"
                                />
                              </svg>
                            </svg>
                          ) : (
                            <img
                              src={sp.url}
                              alt={sp.name}
                              loading="lazy"
                              className="w-full h-full object-contain pointer-events-none"
                            />
                          )
                        ) : (
                          <span className="text-[8px] text-zinc-500">?</span>
                        )}
                      </div>
                      <span className="w-full text-[9px] text-zinc-300 truncate mt-0.5 text-center">
                        {(duplicateNameCounts.get(sp.name) ?? 0) > 1
                          ? `${sp.name} (${sp.width}×${sp.height})`
                          : sp.name}
                      </span>
                    </button>
                  );
                })}
              </div>
              {filteredAtlasSprites.length > showLimit && (
                <button
                  type="button"
                  onClick={() => setShowLimit((n) => n + 32)}
                  className="w-full py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-[10px] text-zinc-300 cursor-pointer"
                >
                  {t('common.showMore', {
                    count: filteredAtlasSprites.length - showLimit,
                  })}
                </button>
              )}
            </>
          ) : (
            <div className="text-[10px] text-zinc-500 py-2 text-center">
              {t('components.image.noAtlasSpritesMatch', { query: atlasFilter })}
            </div>
          )}
        </div>
      )}

      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <span className="text-[11px] text-zinc-400">
            {t('components.image.sourceImage')}
          </span>
          {spriteId && (
            <button
              type="button"
              onClick={() => onEditNineSlice(spriteId)}
              className="flex items-center gap-1 text-[10px] text-emerald-400 hover:text-emerald-300 cursor-pointer"
            >
              <Scissors className="w-3 h-3" /> {t('components.image.editNineSlice')}
            </button>
          )}
        </div>
        <select
          value={spriteId ?? ''}
          onChange={(e) => {
            const sid = e.target.value || null;
            onSelectSprite(sid, activeAtlas?.id ?? null);
          }}
          className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-zinc-100"
        >
          <option value="">{t('components.image.noneSolidColor')}</option>
          {dropdownSprites.map((sp) => (
            <option key={sp.id} value={sp.id}>
              {sp.name} ({sp.width}×{sp.height})
            </option>
          ))}
        </select>
      </div>
    </div>
  );
};

const PaddingEditor: React.FC<{
  padding: LayoutPadding;
  onChange: (side: keyof LayoutPadding, val: number) => void;
}> = ({ padding, onChange }) => {
  const { t } = useI18n();
  return (
    <div className="space-y-1">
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
    <div className="flex items-center justify-between gap-2">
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

export const ComponentInspectorCard: React.FC<ComponentCardProps> = ({
  nodeId,
  component,
  allNodes,
  computed,
  canRemove,
}) => {
  const { t } = useI18n();
  const project = useStudioStore((s) => s.project);
  const activeScreenId = useStudioStore((s) => s.activeScreenId);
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

  const sprites = React.useMemo(
    () => Object.values(project.assets.sprites),
    [project.assets.sprites]
  );
  const fonts = React.useMemo(
    () => Object.values(project.assets.fonts),
    [project.assets.fonts]
  );

  // Only build bounded node-picker list for components that reference sibling/child nodes
  const needsNodePicker =
    component.type === 'Toggle' ||
    component.type === 'ScrollRect' ||
    component.type === 'TMP_Dropdown';

  const nodeList = React.useMemo(() => {
    if (!needsNodePicker) return [];
    const all = Object.values(allNodes);
    if (all.length <= 250) return all;

    // Prioritize self, children, parent, siblings, and any currently assigned target IDs
    const prioritized: UINode[] = [];
    const seen = new Set<string>();
    const addById = (id?: string | null) => {
      if (!id || seen.has(id)) return;
      const n = allNodes[id];
      if (!n) return;
      seen.add(id);
      prioritized.push(n);
    };

    addById(nodeId);
    const self = allNodes[nodeId];
    if (self) {
      addById(self.parentId);
      for (const cid of self.childrenIds) addById(cid);
      const parent = self.parentId ? allNodes[self.parentId] : undefined;
      if (parent) {
        for (const sid of parent.childrenIds) addById(sid);
      }
    }
    if (component.type === 'Toggle') {
      addById(component.graphicNodeId);
      addById(component.toggleGroupNodeId);
    } else if (component.type === 'ScrollRect') {
      addById(component.contentNodeId);
      addById(component.viewportNodeId);
    } else if (component.type === 'TMP_Dropdown') {
      addById(component.templateNodeId);
      addById(component.captionTextNodeId);
      addById(component.itemTextNodeId);
    }

    for (let i = 0; i < all.length && prioritized.length < 250; i++) {
      const n = all[i];
      if (!seen.has(n.id)) {
        seen.add(n.id);
        prioritized.push(n);
      }
    }
    return prioritized;
  }, [needsNodePicker, allNodes, nodeId, component]);

  // Find transition bound to this Button on the current screen
  const existingTransition =
    !editingPrefabId && activeScreenId && component.type === 'Button'
      ? Object.values(project.transitions).find(
          (t) =>
            t.sourceScreenId === activeScreenId &&
            t.sourceButtonNodeId === nodeId
        )
      : undefined;

  return (
    <div className="border-b border-zinc-800 p-3 space-y-2.5 text-xs">
      {/* Header */}
      <div className="flex items-center justify-between">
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
          <ImageSpritePicker
            spriteId={component.spriteId}
            spriteAtlasId={component.spriteAtlasId}
            allSprites={sprites}
            spritesById={project.assets.sprites}
            atlases={Object.values(project.assets.spriteAtlases ?? {}).sort(
              (a, b) => a.name.localeCompare(b.name)
            )}
            onSelectAtlas={(atlasId) => upd('spriteAtlasId', atlasId)}
            onSelectSprite={(sid, atlasId) => {
              upd('spriteId', sid);
              if (atlasId !== undefined) {
                upd('spriteAtlasId', atlasId);
              }
              if (sid) {
                const sp = project.assets.sprites[sid];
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

          <div className="space-y-1">
            <span className="text-[11px] text-zinc-400">
              {t('components.tmp.fontAsset')}
            </span>
            <select
              value={component.fontId ?? ''}
              onChange={(e) => upd('fontId', e.target.value || null)}
              className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-zinc-100"
            >
              <option value="">{t('components.tmp.defaultFont')}</option>
              {fonts.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </div>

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
                value={existingTransition?.action ?? ''}
                onChange={(e) => {
                  const act = e.target.value as TransitionAction | '';
                  if (!act) {
                    if (existingTransition) deleteTransition(existingTransition.id);
                    return;
                  }
                  const screens = Object.values(project.screens);
                  const defaultTarget =
                    act === 'openPopup'
                      ? screens.find((s) => s.kind === 'popup')?.id ?? null
                      : act === 'openScreen'
                        ? screens.find(
                            (s) => s.kind === 'screen' && s.id !== activeScreenId
                          )?.id ?? null
                        : null;
                  upsertButtonTransition(
                    activeScreenId,
                    nodeId,
                    act,
                    existingTransition?.targetScreenId ?? defaultTarget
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

              {existingTransition &&
                (existingTransition.action === 'openScreen' ||
                  existingTransition.action === 'openPopup') && (
                  <select
                    value={existingTransition.targetScreenId ?? ''}
                    onChange={(e) =>
                      upsertButtonTransition(
                        activeScreenId,
                        nodeId,
                        existingTransition.action,
                        e.target.value || null,
                        existingTransition.label
                      )
                    }
                    className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-zinc-100"
                  >
                    <option value="">
                      {t('components.button.selectDestination')}
                    </option>
                    {Object.values(project.screens)
                      .filter((s) =>
                        existingTransition.action === 'openPopup'
                          ? s.kind === 'popup'
                          : s.kind === 'screen'
                      )
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} (
                          {s.kind === 'screen'
                            ? t('common.screen')
                            : t('common.popup')}
                          )
                        </option>
                      ))}
                  </select>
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
          <label className="block space-y-1">
            <span className="text-[11px] text-zinc-400">
              {t('components.toggle.checkmarkGraphic')}
            </span>
            <select
              value={component.graphicNodeId ?? ''}
              onChange={(e) => upd('graphicNodeId', e.target.value || null)}
              className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1"
            >
              <option value="">{t('common.none')}</option>
              {nodeList.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-[11px] text-zinc-400">
              {t('components.toggle.toggleGroup')}
            </span>
            <select
              value={component.toggleGroupNodeId ?? ''}
              onChange={(e) => upd('toggleGroupNodeId', e.target.value || null)}
              className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1"
            >
              <option value="">{t('common.none')}</option>
              {nodeList
                .filter((n) => n.components.some((c) => c.type === 'ToggleGroup'))
                .map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name}
                  </option>
                ))}
            </select>
          </label>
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
          <div className="space-y-1">
            <span className="text-[11px] text-zinc-400">
              {t('components.rawImage.texture')}
            </span>
            <select
              value={component.textureId ?? ''}
              onChange={(e) => upd('textureId', e.target.value || null)}
              className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-zinc-100"
            >
              <option value="">{t('components.image.noneSolidColor')}</option>
              {sprites.map((sp) => (
                <option key={sp.id} value={sp.id}>
                  {sp.name} ({sp.width}×{sp.height})
                </option>
              ))}
            </select>
          </div>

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
                <div key={idx} className="flex items-center gap-1">
                  <span className="text-[10px] font-mono text-zinc-500 w-4 text-right shrink-0">
                    {idx}
                  </span>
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
            <label className="block space-y-0.5">
              <span className="text-[10px] text-zinc-400">
                {t('components.dropdown.captionTextNode')}
              </span>
              <select
                value={component.captionTextNodeId ?? ''}
                onChange={(e) => upd('captionTextNodeId', e.target.value || null)}
                className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1"
              >
                <option value="">{t('common.none')}</option>
                {nodeList.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-0.5">
              <span className="text-[10px] text-zinc-400">
                {t('components.dropdown.templateNode')}
              </span>
              <select
                value={component.templateNodeId ?? ''}
                onChange={(e) => upd('templateNodeId', e.target.value || null)}
                className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1"
              >
                <option value="">{t('common.none')}</option>
                {nodeList.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-0.5">
              <span className="text-[10px] text-zinc-400">
                {t('components.dropdown.itemTextNode')}
              </span>
              <select
                value={component.itemTextNodeId ?? ''}
                onChange={(e) => upd('itemTextNodeId', e.target.value || null)}
                className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1"
              >
                <option value="">{t('common.none')}</option>
                {nodeList.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name}
                  </option>
                ))}
              </select>
            </label>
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
          <label className="block space-y-1">
            <span className="text-[11px] text-zinc-400">
              {t('components.scroll.contentNode')}
            </span>
            <select
              value={component.contentNodeId ?? ''}
              onChange={(e) => upd('contentNodeId', e.target.value || null)}
              className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1"
            >
              <option value="">{t('common.none')}</option>
              {nodeList.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-[11px] text-zinc-400">
              {t('components.scroll.viewportNode')}
            </span>
            <select
              value={component.viewportNodeId ?? ''}
              onChange={(e) => upd('viewportNodeId', e.target.value || null)}
              className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1"
            >
              <option value="">{t('common.none')}</option>
              {nodeList.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name}
                </option>
              ))}
            </select>
          </label>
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
};
