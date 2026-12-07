import React from 'react';
import {
  CanvasRenderMode,
  CanvasScalerConfig,
  PhysicalUnit,
  ScreenMatchMode,
  UiScaleMode,
} from '@unity-ui-studio/schema';
import { useI18n } from '../../i18n';

interface CanvasSettingsFieldsProps {
  config: CanvasScalerConfig;
  onChange: (partial: Partial<CanvasScalerConfig>) => void;
}

const REF_PRESETS: { label: string; x: number; y: number }[] = [
  { label: '1080×1920', x: 1080, y: 1920 },
  { label: '1080×2160', x: 1080, y: 2160 },
  { label: '1170×2532', x: 1170, y: 2532 },
  { label: '1920×1080', x: 1920, y: 1080 },
];

export const CanvasSettingsFields: React.FC<CanvasSettingsFieldsProps> = ({
  config,
  onChange,
}) => {
  const { t } = useI18n();
  const renderMode: CanvasRenderMode =
    config.renderMode ?? 'ScreenSpaceOverlay';
  const pixelPerfect = config.pixelPerfect ?? false;
  const sortingOrder = config.sortingOrder ?? 0;
  const targetDisplay = config.targetDisplay ?? 0;
  const planeDistance = config.planeDistance ?? 100;

  return (
    <div className="space-y-3 text-xs">
      {/* Canvas properties */}
      <div className="space-y-2 pb-2.5 border-b border-zinc-800">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-indigo-300">
          Canvas
        </div>

        <label className="block space-y-1">
          <span className="text-zinc-400 text-[11px]">
            {t('canvasSettings.renderMode')}
          </span>
          <select
            value={renderMode}
            onChange={(e) =>
              onChange({ renderMode: e.target.value as CanvasRenderMode })
            }
            className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-zinc-100"
          >
            <option value="ScreenSpaceOverlay">
              {t('canvasSettings.renderMode.ScreenSpaceOverlay')}
            </option>
            <option value="ScreenSpaceCamera">
              {t('canvasSettings.renderMode.ScreenSpaceCamera')}
            </option>
            <option value="WorldSpace">
              {t('canvasSettings.renderMode.WorldSpace')}
            </option>
          </select>
        </label>

        <label className="flex items-center justify-between">
          <span className="text-zinc-400 text-[11px]">
            {t('canvasSettings.pixelPerfect')}
          </span>
          <input
            type="checkbox"
            checked={pixelPerfect}
            onChange={(e) => onChange({ pixelPerfect: e.target.checked })}
            className="accent-indigo-500"
          />
        </label>

        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className="text-zinc-400 text-[11px]">
              {t('canvasSettings.sortOrder')}
            </span>
            <input
              type="number"
              value={sortingOrder}
              onChange={(e) =>
                onChange({ sortingOrder: Math.round(Number(e.target.value) || 0) })
              }
              className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-zinc-100 font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="text-zinc-400 text-[11px]">
              {t('canvasSettings.targetDisplay')}
            </span>
            <input
              type="number"
              min={0}
              max={7}
              value={targetDisplay}
              onChange={(e) =>
                onChange({
                  targetDisplay: Math.min(
                    7,
                    Math.max(0, Math.round(Number(e.target.value) || 0))
                  ),
                })
              }
              className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-zinc-100 font-mono"
            />
          </label>
        </div>

        {renderMode === 'ScreenSpaceCamera' && (
          <label className="flex items-center justify-between gap-2">
            <span className="text-zinc-400 text-[11px]">
              {t('canvasSettings.planeDistance')}
            </span>
            <input
              type="number"
              min={1}
              value={planeDistance}
              onChange={(e) =>
                onChange({ planeDistance: Math.max(1, Number(e.target.value) || 100) })
              }
              className="w-24 bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-right text-zinc-100 font-mono"
            />
          </label>
        )}
      </div>

      {/* CanvasScaler properties */}
      <div className="space-y-2">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-indigo-300">
          Canvas Scaler
        </div>

        <label className="block space-y-1">
          <span className="text-zinc-400 text-[11px]">
            {t('canvasSettings.uiScaleMode')}
          </span>
          <select
            value={config.uiScaleMode}
            onChange={(e) =>
              onChange({ uiScaleMode: e.target.value as UiScaleMode })
            }
            className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-zinc-100"
          >
            <option value="ScaleWithScreenSize">
              {t('canvasSettings.uiScaleMode.ScaleWithScreenSize')}
            </option>
            <option value="ConstantPixelSize">
              {t('canvasSettings.uiScaleMode.ConstantPixelSize')}
            </option>
            <option value="ConstantPhysicalSize">
              {t('canvasSettings.uiScaleMode.ConstantPhysicalSize')}
            </option>
          </select>
        </label>

        {config.uiScaleMode === 'ConstantPixelSize' && (
          <label className="flex items-center justify-between gap-2">
            <span className="text-zinc-400 text-[11px]">
              {t('canvasSettings.scaleFactor')}
            </span>
            <input
              type="number"
              min={0.1}
              step={0.1}
              value={config.scaleFactor}
              onChange={(e) =>
                onChange({ scaleFactor: Math.max(0.1, Number(e.target.value) || 1) })
              }
              className="w-24 bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-right text-zinc-100 font-mono"
            />
          </label>
        )}

        {config.uiScaleMode === 'ScaleWithScreenSize' && (
          <>
            <div className="space-y-1">
              <span className="text-zinc-400 text-[11px]">
                {t('canvasSettings.referenceResolution')}
              </span>
              <div className="grid grid-cols-2 gap-2">
                <label className="flex items-center gap-1 bg-zinc-900 border border-zinc-700 rounded px-2 py-1">
                  <span className="text-[10px] text-zinc-500">X</span>
                  <input
                    type="number"
                    min={100}
                    value={config.referenceResolution.x}
                    onChange={(e) =>
                      onChange({
                        referenceResolution: {
                          ...config.referenceResolution,
                          x: Math.max(100, Number(e.target.value) || 1080),
                        },
                      })
                    }
                    className="w-full bg-transparent text-zinc-100 font-mono focus:outline-none"
                  />
                </label>
                <label className="flex items-center gap-1 bg-zinc-900 border border-zinc-700 rounded px-2 py-1">
                  <span className="text-[10px] text-zinc-500">Y</span>
                  <input
                    type="number"
                    min={100}
                    value={config.referenceResolution.y}
                    onChange={(e) =>
                      onChange({
                        referenceResolution: {
                          ...config.referenceResolution,
                          y: Math.max(100, Number(e.target.value) || 1920),
                        },
                      })
                    }
                    className="w-full bg-transparent text-zinc-100 font-mono focus:outline-none"
                  />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-1 pt-0.5">
                {REF_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() =>
                      onChange({ referenceResolution: { x: p.x, y: p.y } })
                    }
                    className="px-1.5 py-0.5 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-700/80 text-[10px] text-zinc-300 font-mono cursor-pointer"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="block space-y-1">
              <span className="text-zinc-400 text-[11px]">
                {t('canvasSettings.screenMatchMode')}
              </span>
              <select
                value={config.screenMatchMode}
                onChange={(e) =>
                  onChange({
                    screenMatchMode: e.target.value as ScreenMatchMode,
                  })
                }
                className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-zinc-100"
              >
                <option value="MatchWidthOrHeight">
                  {t('canvasSettings.screenMatchMode.MatchWidthOrHeight')}
                </option>
                <option value="Expand">
                  {t('canvasSettings.screenMatchMode.Expand')}
                </option>
                <option value="Shrink">
                  {t('canvasSettings.screenMatchMode.Shrink')}
                </option>
              </select>
            </label>

            {config.screenMatchMode === 'MatchWidthOrHeight' && (
              <label className="block space-y-1">
                <div className="flex justify-between text-[11px] text-zinc-400">
                  <span>{t('canvasSettings.matchWidthHeight')}</span>
                  <span className="font-mono">
                    {config.matchWidthOrHeight.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={config.matchWidthOrHeight}
                  onChange={(e) =>
                    onChange({ matchWidthOrHeight: Number(e.target.value) })
                  }
                  className="w-full accent-indigo-500"
                />
              </label>
            )}
          </>
        )}

        {config.uiScaleMode === 'ConstantPhysicalSize' && (
          <>
            <label className="block space-y-1">
              <span className="text-zinc-400 text-[11px]">
                {t('canvasSettings.physicalUnit')}
              </span>
              <select
                value={config.physicalUnit}
                onChange={(e) =>
                  onChange({ physicalUnit: e.target.value as PhysicalUnit })
                }
                className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-zinc-100"
              >
                <option value="Centimeters">
                  {t('canvasSettings.physicalUnit.Centimeters')}
                </option>
                <option value="Millimeters">
                  {t('canvasSettings.physicalUnit.Millimeters')}
                </option>
                <option value="Inches">
                  {t('canvasSettings.physicalUnit.Inches')}
                </option>
                <option value="Points">
                  {t('canvasSettings.physicalUnit.Points')}
                </option>
                <option value="Picas">
                  {t('canvasSettings.physicalUnit.Picas')}
                </option>
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-zinc-400 text-[11px]">
                  {t('canvasSettings.fallbackDpi')}
                </span>
                <input
                  type="number"
                  min={1}
                  value={config.fallbackScreenDPI}
                  onChange={(e) =>
                    onChange({
                      fallbackScreenDPI: Math.max(1, Number(e.target.value) || 96),
                    })
                  }
                  className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1 font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-zinc-400 text-[11px]">
                  {t('canvasSettings.defaultSpriteDpi')}
                </span>
                <input
                  type="number"
                  min={1}
                  value={config.defaultSpriteDPI}
                  onChange={(e) =>
                    onChange({
                      defaultSpriteDPI: Math.max(1, Number(e.target.value) || 96),
                    })
                  }
                  className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1 font-mono"
                />
              </label>
            </div>
          </>
        )}

        <label className="flex items-center justify-between gap-2">
          <span className="text-zinc-400 text-[11px]">
            {t('canvasSettings.referencePpu')}
          </span>
          <input
            type="number"
            min={1}
            value={config.referencePixelsPerUnit}
            onChange={(e) =>
              onChange({
                referencePixelsPerUnit: Math.max(
                  1,
                  Number(e.target.value) || 100
                ),
              })
            }
            className="w-24 bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-right text-zinc-100 font-mono"
          />
        </label>
      </div>
    </div>
  );
};
