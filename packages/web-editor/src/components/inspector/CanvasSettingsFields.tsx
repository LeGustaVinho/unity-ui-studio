import React from 'react';
import {
  CanvasRenderMode,
  CanvasScalerConfig,
  PhysicalUnit,
  ScreenMatchMode,
  UiScaleMode,
} from '@unity-ui-studio/schema';
import { useI18n } from '../../i18n';
import { ScrubNumberField } from './ScrubNumberInput';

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
          <ScrubNumberField
            label={t('canvasSettings.sortOrder')}
            layout="stacked"
            integer
            dragSpeed={0.25}
            value={sortingOrder}
            onChange={(v) => onChange({ sortingOrder: Math.round(v) })}
          />
          <ScrubNumberField
            label={t('canvasSettings.targetDisplay')}
            layout="stacked"
            min={0}
            max={7}
            integer
            dragSpeed={0.1}
            value={targetDisplay}
            onChange={(v) =>
              onChange({
                targetDisplay: Math.min(7, Math.max(0, Math.round(v))),
              })
            }
          />
        </div>

        {renderMode === 'ScreenSpaceCamera' && (
          <ScrubNumberField
            label={t('canvasSettings.planeDistance')}
            layout="row"
            min={1}
            value={planeDistance}
            onChange={(v) => onChange({ planeDistance: Math.max(1, v) })}
            inputClassName="w-24 bg-zinc-900 border rounded px-2 py-1 text-right text-zinc-100 font-mono focus:outline-none focus:border-blue-500"
          />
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
          <ScrubNumberField
            label={t('canvasSettings.scaleFactor')}
            layout="row"
            min={0.1}
            step={0.1}
            dragSpeed={0.02}
            value={config.scaleFactor}
            onChange={(v) => onChange({ scaleFactor: Math.max(0.1, v) })}
            inputClassName="w-24 bg-zinc-900 border rounded px-2 py-1 text-right text-zinc-100 font-mono focus:outline-none focus:border-blue-500"
          />
        )}

        {config.uiScaleMode === 'ScaleWithScreenSize' && (
          <>
            <div className="space-y-1">
              <span className="text-zinc-400 text-[11px]">
                {t('canvasSettings.referenceResolution')}
              </span>
              <div className="grid grid-cols-2 gap-2">
                <ScrubNumberField
                  label="X"
                  layout="inline"
                  min={100}
                  integer
                  dragSpeed={2}
                  value={config.referenceResolution.x}
                  onChange={(v) =>
                    onChange({
                      referenceResolution: {
                        ...config.referenceResolution,
                        x: Math.max(100, Math.round(v)),
                      },
                    })
                  }
                />
                <ScrubNumberField
                  label="Y"
                  layout="inline"
                  min={100}
                  integer
                  dragSpeed={2}
                  value={config.referenceResolution.y}
                  onChange={(v) =>
                    onChange({
                      referenceResolution: {
                        ...config.referenceResolution,
                        y: Math.max(100, Math.round(v)),
                      },
                    })
                  }
                />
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
              <ScrubNumberField
                label={t('canvasSettings.fallbackDpi')}
                layout="stacked"
                min={1}
                value={config.fallbackScreenDPI}
                onChange={(v) =>
                  onChange({ fallbackScreenDPI: Math.max(1, v) })
                }
              />
              <ScrubNumberField
                label={t('canvasSettings.defaultSpriteDpi')}
                layout="stacked"
                min={1}
                value={config.defaultSpriteDPI}
                onChange={(v) =>
                  onChange({ defaultSpriteDPI: Math.max(1, v) })
                }
              />
            </div>
          </>
        )}

        <ScrubNumberField
          label={t('canvasSettings.referencePpu')}
          layout="row"
          min={1}
          value={config.referencePixelsPerUnit}
          onChange={(v) =>
            onChange({ referencePixelsPerUnit: Math.max(1, v) })
          }
          inputClassName="w-24 bg-zinc-900 border rounded px-2 py-1 text-right text-zinc-100 font-mono focus:outline-none focus:border-blue-500"
        />
      </div>
    </div>
  );
};
