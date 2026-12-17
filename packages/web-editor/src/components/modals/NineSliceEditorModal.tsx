import React, { useState } from 'react';
import { NineSliceBorder } from '@unity-ui-studio/schema';
import { useStudioStore } from '../../store/useStudioStore';
import { ImageRenderer } from '../canvas/ImageRenderer';
import { createDefaultComponent, ImageComponent } from '@unity-ui-studio/schema';
import {
  ClipboardPaste,
  Copy,
  FlipHorizontal2,
  RotateCcw,
  Scissors,
  Sliders,
  X,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { openContextMenuFromEvent } from '../../store/useContextMenuStore';

export const NineSliceEditorModal: React.FC = () => {
  const { t } = useI18n();
  const spriteId = useStudioStore((s) => s.nineSliceSpriteId);
  const sprite = useStudioStore((s) =>
    s.nineSliceSpriteId ? s.project.assets.sprites[s.nineSliceSpriteId] : null
  );
  const setNineSliceSpriteId = useStudioStore((s) => s.setNineSliceSpriteId);
  const updateSpriteMeta = useStudioStore((s) => s.updateSpriteMeta);
  const nineSliceClipboard = useStudioStore((s) => s.nineSliceClipboard);
  const setNineSliceClipboard = useStudioStore((s) => s.setNineSliceClipboard);
  const showToast = useStudioStore((s) => s.showToast);

  const [border, setBorder] = useState<NineSliceBorder>(
    sprite?.border ?? { left: 0, bottom: 0, right: 0, top: 0 }
  );
  const [ppu, setPpu] = useState<number>(sprite?.pixelsPerUnit ?? 100);

  React.useEffect(() => {
    if (sprite) {
      setBorder({ ...sprite.border });
      setPpu(sprite.pixelsPerUnit || 100);
    }
  }, [spriteId]);

  if (!spriteId || !sprite) return null;

  const texW = Math.max(1, sprite.width || 128);
  const texH = Math.max(1, sprite.height || 128);
  const displayMax = 300;
  const scale = Math.min(displayMax / texW, displayMax / texH);
  const dispW = texW * scale;
  const dispH = texH * scale;

  const previewImgComp = {
    ...(createDefaultComponent('Image') as ImageComponent),
    spriteId: sprite.id,
    imageType: 'Sliced' as const,
  };
  const previewSprite = { ...sprite, border, pixelsPerUnit: ppu };

  const startDragLine = (
    edge: keyof NineSliceBorder,
    e: React.PointerEvent
  ) => {
    if (e.button === 2) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const orig = { ...border };

    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / scale;
      const dy = (ev.clientY - startY) / scale;
      setBorder((prev) => {
        const next = { ...prev };
        if (edge === 'left') {
          next.left = Math.round(Math.min(texW - prev.right, Math.max(0, orig.left + dx)));
        } else if (edge === 'right') {
          next.right = Math.round(Math.min(texW - prev.left, Math.max(0, orig.right - dx)));
        } else if (edge === 'top') {
          next.top = Math.round(Math.min(texH - prev.bottom, Math.max(0, orig.top + dy)));
        } else if (edge === 'bottom') {
          next.bottom = Math.round(Math.min(texH - prev.top, Math.max(0, orig.bottom - dy)));
        }
        return next;
      });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleSave = () => {
    updateSpriteMeta(sprite.id, { border, pixelsPerUnit: ppu });
    setNineSliceSpriteId(null);
  };

  const applyUniform = (px: number) => {
    const h = Math.min(px, Math.floor(texW / 2));
    const v = Math.min(px, Math.floor(texH / 2));
    setBorder({ left: h, right: h, top: v, bottom: v });
  };

  const handleBoxContextMenu = (e: React.MouseEvent) => {
    openContextMenuFromEvent(e, [
      {
        type: 'submenu',
        id: 'presets',
        label: t('contextMenu.nineSlicePresets'),
        icon: <Sliders className="w-3.5 h-3.5" />,
        items: [
          {
            type: 'item',
            id: 'thirds',
            label: t('contextMenu.nineSliceThirds'),
            onSelect: () => {
              const h = Math.max(0, Math.round(texW / 3));
              const v = Math.max(0, Math.round(texH / 3));
              setBorder({ left: h, right: h, top: v, bottom: v });
            },
          },
          { type: 'separator', id: 'sep-uni' },
          ...[8, 16, 24, 32].map((px) => ({
            type: 'item' as const,
            id: `uni-${px}`,
            label: t('contextMenu.nineSliceUniform', { px }),
            onSelect: () => applyUniform(px),
          })),
        ],
      },
      {
        type: 'item',
        id: 'mirror',
        label: t('contextMenu.mirrorNineSlice'),
        icon: <FlipHorizontal2 className="w-3.5 h-3.5" />,
        onSelect: () =>
          setBorder((prev) => ({
            left: prev.left,
            right: Math.max(0, Math.min(texW - prev.left, prev.left)),
            top: prev.top,
            bottom: Math.max(0, Math.min(texH - prev.top, prev.top)),
          })),
      },
      { type: 'separator', id: 'sep-ns-1' },
      {
        type: 'item',
        id: 'copy-ns',
        label: t('contextMenu.copyNineSlice'),
        icon: <Copy className="w-3.5 h-3.5" />,
        onSelect: () => {
          setNineSliceClipboard({ ...border });
          showToast(t('contextMenu.toastNineSliceCopied'));
        },
      },
      {
        type: 'item',
        id: 'paste-ns',
        label: t('contextMenu.pasteNineSlice'),
        icon: <ClipboardPaste className="w-3.5 h-3.5" />,
        disabled: !nineSliceClipboard,
        onSelect: () => {
          if (!nineSliceClipboard) return;
          const left = Math.min(texW, Math.max(0, nineSliceClipboard.left));
          const right = Math.min(
            texW - left,
            Math.max(0, nineSliceClipboard.right)
          );
          const top = Math.min(texH, Math.max(0, nineSliceClipboard.top));
          const bottom = Math.min(
            texH - top,
            Math.max(0, nineSliceClipboard.bottom)
          );
          setBorder({ left, right, top, bottom });
        },
      },
      { type: 'separator', id: 'sep-ns-2' },
      {
        type: 'item',
        id: 'reset-ns',
        label: t('contextMenu.resetNineSlice'),
        icon: <RotateCcw className="w-3.5 h-3.5" />,
        danger: true,
        onSelect: () => setBorder({ left: 0, right: 0, top: 0, bottom: 0 }),
      },
    ]);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-[#1e2028] border border-zinc-700 rounded-xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-800">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <Scissors className="w-4 h-4 text-emerald-400" />
            <span>{t('modal.nineSlice.title', { name: sprite.name })}</span>
            <span className="text-xs font-mono text-zinc-400">
              ({texW}×{texH}px)
            </span>
          </div>
          <button
            onClick={() => setNineSliceSpriteId(null)}
            title={t('common.close')}
            className="p-1 rounded hover:bg-zinc-800 text-zinc-400 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 grid grid-cols-2 gap-4">
          {/* Interactive Green Slice Handles */}
          <div className="flex flex-col items-center justify-center gap-2">
            <div className="text-[11px] text-zinc-400">
              {t('modal.nineSlice.dragHint')}
            </div>
            <div
              onContextMenu={handleBoxContextMenu}
              className="relative checkerboard-bg border border-zinc-700 rounded overflow-hidden"
              style={{ width: dispW, height: dispH }}
            >
              {sprite.url && (
                <img
                  src={sprite.url}
                  alt={sprite.name}
                  className="w-full h-full object-fill pointer-events-none select-none"
                />
              )}

              {/* Left Line */}
              <div
                onPointerDown={(e) => startDragLine('left', e)}
                style={{ left: `${border.left * scale}px` }}
                className="absolute top-0 bottom-0 w-1 -ml-0.5 bg-emerald-400 cursor-ew-resize hover:bg-emerald-300"
              />
              {/* Right Line */}
              <div
                onPointerDown={(e) => startDragLine('right', e)}
                style={{ right: `${border.right * scale}px` }}
                className="absolute top-0 bottom-0 w-1 -mr-0.5 bg-emerald-400 cursor-ew-resize hover:bg-emerald-300"
              />
              {/* Top Line */}
              <div
                onPointerDown={(e) => startDragLine('top', e)}
                style={{ top: `${border.top * scale}px` }}
                className="absolute left-0 right-0 h-1 -mt-0.5 bg-emerald-400 cursor-ns-resize hover:bg-emerald-300"
              />
              {/* Bottom Line */}
              <div
                onPointerDown={(e) => startDragLine('bottom', e)}
                style={{ bottom: `${border.bottom * scale}px` }}
                className="absolute left-0 right-0 h-1 -mb-0.5 bg-emerald-400 cursor-ns-resize hover:bg-emerald-300"
              />
            </div>
          </div>

          {/* Numeric Inputs & Live Stretch Preview */}
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2">
              {(['left', 'right', 'top', 'bottom'] as const).map((side) => (
                <label key={side} className="space-y-1">
                  <span className="text-[11px] text-zinc-400">
                    {t('modal.nineSlice.sidePx', {
                      side: t(`common.${side}`),
                    })}
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={side === 'left' || side === 'right' ? texW : texH}
                    value={border[side]}
                    onChange={(e) =>
                      setBorder((prev) => ({
                        ...prev,
                        [side]: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1 font-mono"
                  />
                </label>
              ))}
            </div>

            <label className="block space-y-1">
              <span className="text-[11px] text-zinc-400">
                {t('modal.nineSlice.ppuLabel')}
              </span>
              <input
                type="number"
                min={1}
                value={ppu}
                onChange={(e) => setPpu(Math.max(1, Number(e.target.value) || 100))}
                className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1 font-mono"
              />
            </label>

            <div className="space-y-1.5 pt-1">
              <div className="text-[11px] font-semibold text-zinc-300">
                {t('modal.nineSlice.livePreview')}
              </div>
              <div className="p-3 rounded-lg checkerboard-bg border border-zinc-700 flex items-center justify-center">
                <div style={{ width: 240, height: 74 }}>
                  <ImageRenderer
                    component={previewImgComp}
                    sprite={previewSprite}
                    width={240}
                    height={74}
                    referencePixelsPerUnit={100}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-zinc-800 bg-zinc-900/50">
          <button
            onClick={() => setNineSliceSpriteId(null)}
            className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 cursor-pointer"
          >
            {t('common.cancel')}
          </button>
          <button
            onClick={handleSave}
            className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white cursor-pointer"
          >
            {t('modal.nineSlice.save')}
          </button>
        </div>
      </div>
    </div>
  );
};
