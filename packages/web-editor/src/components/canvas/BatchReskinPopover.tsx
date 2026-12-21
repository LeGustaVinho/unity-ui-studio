import React, { useMemo, useState } from 'react';
import type {
  FontAsset,
  ImageComponent,
  RGBA,
  SpriteAsset,
  TmpTextComponent,
  UINode,
} from '@unity-ui-studio/schema';
import { Palette, X } from 'lucide-react';
import { useI18n } from '../../i18n';
import { rgbaToCss, rgbaToHex, hexToRgba } from '../../utils/color';
import { useStudioStore } from '../../store/useStudioStore';

interface BatchReskinPopoverProps {
  nodes: Record<string, UINode>;
  fonts: Record<string, FontAsset>;
  sprites: Record<string, SpriteAsset>;
  onClose: () => void;
}

export const BatchReskinPopover: React.FC<BatchReskinPopoverProps> = ({
  nodes,
  fonts,
  sprites,
  onClose,
}) => {
  const { t } = useI18n();
  const batchReskinActiveAlternative = useStudioStore(
    (s) => s.batchReskinActiveAlternative
  );
  const [tab, setTab] = useState<'fonts' | 'sprites' | 'colors'>('fonts');
  const [fontTargetBySource, setFontTargetBySource] = useState<
    Record<string, string>
  >({});
  const [spriteTargetBySource, setSpriteTargetBySource] = useState<
    Record<string, string>
  >({});
  const [colorTargetByHex, setColorTargetByHex] = useState<
    Record<string, string>
  >({});

  const { usedFonts, usedSprites, usedColors } = useMemo(() => {
    const fontCounts = new Map<string, number>();
    const spriteCounts = new Map<string, number>();
    const colorMap = new Map<string, { rgba: RGBA; count: number }>();

    for (const node of Object.values(nodes)) {
      for (const comp of node.components) {
        if (comp.type === 'TMP_Text') {
          const tc = comp as TmpTextComponent;
          const fk = tc.fontId ?? '__default__';
          fontCounts.set(fk, (fontCounts.get(fk) ?? 0) + 1);
          const hex = rgbaToHex(tc.color);
          const cur = colorMap.get(hex);
          if (cur) cur.count++;
          else colorMap.set(hex, { rgba: { ...tc.color }, count: 1 });
        } else if (comp.type === 'Image') {
          const ic = comp as ImageComponent;
          if (ic.spriteId) {
            spriteCounts.set(
              ic.spriteId,
              (spriteCounts.get(ic.spriteId) ?? 0) + 1
            );
          }
          const hex = rgbaToHex(ic.color);
          const cur = colorMap.get(hex);
          if (cur) cur.count++;
          else colorMap.set(hex, { rgba: { ...ic.color }, count: 1 });
        }
      }
    }

    return {
      usedFonts: Array.from(fontCounts.entries()),
      usedSprites: Array.from(spriteCounts.entries()),
      usedColors: Array.from(colorMap.entries()),
    };
  }, [nodes]);

  const allFontList = useMemo(() => Object.values(fonts), [fonts]);
  const allSpriteList = useMemo(() => Object.values(sprites), [sprites]);

  return (
    <div
      data-testid="batch-reskin-popover"
      className="absolute right-3 top-10 w-96 max-h-[420px] flex flex-col bg-[#22242c] border border-purple-500/50 rounded-xl shadow-2xl z-50 text-xs overflow-hidden"
    >
      <div className="flex items-center justify-between px-3 py-2 border-b border-zinc-800 bg-purple-950/30">
        <span className="flex items-center gap-1.5 font-semibold text-purple-100">
          <Palette className="w-3.5 h-3.5 text-purple-400" />
          {t('viewport.reskinTitle')}
        </span>
        <button
          onClick={onClose}
          className="p-0.5 rounded hover:bg-zinc-800 text-zinc-400 hover:text-white cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="grid grid-cols-3 border-b border-zinc-800 bg-zinc-900/60 text-[11px]">
        <button
          onClick={() => setTab('fonts')}
          className={`py-1.5 font-medium cursor-pointer ${
            tab === 'fonts'
              ? 'text-purple-200 border-b-2 border-purple-400 bg-purple-500/10'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          {t('viewport.reskinFonts')} ({usedFonts.length})
        </button>
        <button
          onClick={() => setTab('sprites')}
          className={`py-1.5 font-medium cursor-pointer ${
            tab === 'sprites'
              ? 'text-purple-200 border-b-2 border-purple-400 bg-purple-500/10'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          {t('viewport.reskinSprites')} ({usedSprites.length})
        </button>
        <button
          onClick={() => setTab('colors')}
          className={`py-1.5 font-medium cursor-pointer ${
            tab === 'colors'
              ? 'text-purple-200 border-b-2 border-purple-400 bg-purple-500/10'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          {t('viewport.reskinColors')} ({usedColors.length})
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
        {tab === 'fonts' &&
          (usedFonts.length === 0 ? (
            <p className="text-zinc-500 text-center py-4">
              {t('viewport.reskinEmpty')}
            </p>
          ) : (
            usedFonts.map(([fontKey, count]) => {
              const fromId = fontKey === '__default__' ? null : fontKey;
              const fromName = fromId
                ? (fonts[fromId]?.name ?? fromId)
                : t('common.default');
              const selectedTo = fontTargetBySource[fontKey] ?? '';
              return (
                <div
                  key={fontKey}
                  className="flex items-center gap-1.5 bg-zinc-900/80 border border-zinc-800 rounded-lg p-1.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-zinc-200 font-medium">
                      {fromName}
                    </div>
                    <div className="text-[10px] text-zinc-500">{count}×</div>
                  </div>
                  <select
                    value={selectedTo}
                    onChange={(e) =>
                      setFontTargetBySource((prev) => ({
                        ...prev,
                        [fontKey]: e.target.value,
                      }))
                    }
                    className="w-32 bg-zinc-950 border border-zinc-700 rounded px-1.5 py-1 text-[11px] text-zinc-100"
                  >
                    <option value="">{t('common.default')}</option>
                    {allFontList.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                  <button
                    onClick={() =>
                      batchReskinActiveAlternative({
                        replaceFonts: [
                          { from: fromId, to: selectedTo || null },
                        ],
                      })
                    }
                    className="px-2 py-1 rounded bg-purple-600/30 hover:bg-purple-600/50 text-purple-100 text-[10px] font-semibold cursor-pointer shrink-0"
                  >
                    {t('viewport.reskinReplaceAction')}
                  </button>
                </div>
              );
            })
          ))}

        {tab === 'sprites' &&
          (usedSprites.length === 0 ? (
            <p className="text-zinc-500 text-center py-4">
              {t('viewport.reskinEmpty')}
            </p>
          ) : (
            usedSprites.map(([sprId, count]) => {
              const fromName = sprites[sprId]?.name ?? sprId;
              const selectedTo = spriteTargetBySource[sprId] ?? '';
              return (
                <div
                  key={sprId}
                  className="flex items-center gap-1.5 bg-zinc-900/80 border border-zinc-800 rounded-lg p-1.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-zinc-200 font-medium">
                      {fromName}
                    </div>
                    <div className="text-[10px] text-zinc-500">{count}×</div>
                  </div>
                  <select
                    value={selectedTo}
                    onChange={(e) =>
                      setSpriteTargetBySource((prev) => ({
                        ...prev,
                        [sprId]: e.target.value,
                      }))
                    }
                    className="w-32 bg-zinc-950 border border-zinc-700 rounded px-1.5 py-1 text-[11px] text-zinc-100"
                  >
                    <option value="">({t('common.none')})</option>
                    {allSpriteList.map((sp) => (
                      <option key={sp.id} value={sp.id}>
                        {sp.name}
                      </option>
                    ))}
                  </select>
                  <button
                    onClick={() =>
                      batchReskinActiveAlternative({
                        replaceSprites: [
                          { from: sprId, to: selectedTo || null },
                        ],
                      })
                    }
                    className="px-2 py-1 rounded bg-purple-600/30 hover:bg-purple-600/50 text-purple-100 text-[10px] font-semibold cursor-pointer shrink-0"
                  >
                    {t('viewport.reskinReplaceAction')}
                  </button>
                </div>
              );
            })
          ))}

        {tab === 'colors' &&
          (usedColors.length === 0 ? (
            <p className="text-zinc-500 text-center py-4">
              {t('viewport.reskinEmpty')}
            </p>
          ) : (
            usedColors.map(([hex, info]) => {
              const nextHex = colorTargetByHex[hex] ?? hex;
              return (
                <div
                  key={hex}
                  className="flex items-center gap-2 bg-zinc-900/80 border border-zinc-800 rounded-lg p-1.5"
                >
                  <span
                    className="w-5 h-5 rounded border border-zinc-600 shrink-0"
                    style={{ backgroundColor: rgbaToCss(info.rgba) }}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-mono text-[11px] text-zinc-200">
                      {hex}
                    </div>
                    <div className="text-[10px] text-zinc-500">
                      {info.count}×
                    </div>
                  </div>
                  <input
                    type="color"
                    value={nextHex.slice(0, 7)}
                    onChange={(e) =>
                      setColorTargetByHex((prev) => ({
                        ...prev,
                        [hex]: e.target.value,
                      }))
                    }
                    className="w-7 h-6 bg-transparent border border-zinc-700 rounded cursor-pointer"
                  />
                  <button
                    onClick={() => {
                      const nextRgba = hexToRgba(nextHex, info.rgba.a);
                      batchReskinActiveAlternative({
                        replaceColors: [{ from: info.rgba, to: nextRgba }],
                      });
                    }}
                    className="px-2 py-1 rounded bg-purple-600/30 hover:bg-purple-600/50 text-purple-100 text-[10px] font-semibold cursor-pointer shrink-0"
                  >
                    {t('viewport.reskinReplaceAction')}
                  </button>
                </div>
              );
            })
          ))}
      </div>
    </div>
  );
};
