import React from 'react';
import {
  FontAsset,
  SpriteAsset,
  SpriteAtlasAsset,
} from '@unity-ui-studio/schema';
import { Layers, Package, Type } from 'lucide-react';
import { type TranslationKey, useI18n } from '../../i18n';
import { SpriteThumbnail } from '../common/SpriteThumbnail';
import { extractFolderSegments } from '../../utils/assetFolders';
import {
  AssetBackdropMode,
  AssetUsageIndex,
  getSpriteShape,
  hasNineSliceBorder,
  isPsdAtlas,
  TemplateCatalogItem,
} from '../../utils/assetSearch';
import { getAssetBackdropClass } from './AssetFilterBar';

export type HoveredAssetPreview =
  | { kind: 'sprite'; sprite: SpriteAsset }
  | { kind: 'template'; template: TemplateCatalogItem }
  | { kind: 'atlas'; atlas: SpriteAtlasAsset; spriteCount: number }
  | { kind: 'font'; font: FontAsset };

export interface AssetQuickInspectFooterProps {
  hovered: HoveredAssetPreview | null;
  backdropMode: AssetBackdropMode;
  usageIndex: AssetUsageIndex;
  spriteToAtlases: Map<string, SpriteAtlasAsset[]>;
}

export const AssetQuickInspectFooter: React.FC<AssetQuickInspectFooterProps> =
  React.memo(({ hovered, backdropMode, usageIndex, spriteToAtlases }) => {
    const { t } = useI18n();

    if (!hovered) {
      return (
        <div
          data-testid="asset-inspect-footer"
          className="px-2.5 py-2 border-t border-zinc-800 bg-[#15161c] text-[10px] text-zinc-500 shrink-0 truncate"
        >
          {t('assets.inspect.idleHint')}
        </div>
      );
    }

    const renderUsageLabel = (projCount: number, scrCount: number) => {
      if (projCount <= 0) {
        return (
          <span className="text-[9.5px] text-zinc-500">
            {t('assets.inspect.unused')}
          </span>
        );
      }
      return (
        <span className="text-[9.5px] text-indigo-300 font-medium">
          {scrCount > 0
            ? t('assets.inspect.usedSummary', {
                project: projCount,
                screen: scrCount,
              })
            : t('assets.inspect.usedProjectOnly', { project: projCount })}
        </span>
      );
    };

    if (hovered.kind === 'sprite') {
      const sp = hovered.sprite;
      const is9s = hasNineSliceBorder(sp);
      const shape = getSpriteShape(sp);
      const atlas = spriteToAtlases.get(sp.id)?.[0];
      const folder = extractFolderSegments(
        sp.unityAssetPath,
        sp.path,
        t('common.local')
      ).join(' / ');
      const projUse = usageIndex.spriteProjectCount.get(sp.id) ?? 0;
      const scrUse = usageIndex.spriteScreenCount.get(sp.id) ?? 0;

      return (
        <div
          data-testid="asset-inspect-footer"
          className="px-2.5 py-2 border-t border-zinc-800 bg-[#15161c] flex items-center gap-2 shrink-0"
        >
          <div
            className={`w-10 h-10 rounded-md border border-zinc-700/80 p-1 shrink-0 flex items-center justify-center overflow-hidden ${getAssetBackdropClass(backdropMode)}`}
          >
            <SpriteThumbnail
              url={sp.url}
              alt={sp.name}
              spriteRect={sp.spriteRect}
              iconClassName="w-4 h-4"
            />
          </div>
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex items-center gap-1 min-w-0">
              <span className="text-[11px] font-medium text-zinc-100 truncate">
                {sp.name}
              </span>
              {is9s && (
                <span className="px-1 rounded bg-emerald-600/80 text-[8px] font-bold text-white shrink-0">
                  9S
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 text-[9.5px] text-zinc-400 font-mono truncate">
              <span>
                {sp.width}×{sp.height}
              </span>
              <span>·</span>
              <span>
                {t(`assets.filters.shape.${shape}` as TranslationKey)}
              </span>
              {atlas && (
                <>
                  <span>·</span>
                  <span className="text-cyan-300 truncate">{atlas.name}</span>
                </>
              )}
            </div>
            <div className="flex items-center justify-between gap-2 text-[9.5px]">
              <span className="text-zinc-500 truncate">{folder}</span>
              <span className="shrink-0">
                {renderUsageLabel(projUse, scrUse)}
              </span>
            </div>
          </div>
        </div>
      );
    }

    if (hovered.kind === 'template') {
      const tpl = hovered.template;
      const folder = tpl.unityAssetPath
        ? extractFolderSegments(
            tpl.unityAssetPath,
            undefined,
            t('common.unity')
          ).join(' / ')
        : tpl.category || t('common.local');
      const projUse = usageIndex.templateProjectCount.get(tpl.id) ?? 0;
      const scrUse = usageIndex.templateScreenCount.get(tpl.id) ?? 0;

      return (
        <div
          data-testid="asset-inspect-footer"
          className="px-2.5 py-2 border-t border-zinc-800 bg-[#15161c] flex items-center gap-2 shrink-0"
        >
          <div className="w-9 h-9 rounded-md bg-purple-950/50 border border-purple-500/35 flex items-center justify-center shrink-0">
            <Package className="w-4 h-4 text-purple-300" />
          </div>
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="text-[11px] font-medium text-zinc-100 truncate">
              {tpl.name}
            </div>
            <div className="text-[9.5px] text-zinc-400 truncate">
              {t('assets.templates.nodesCount', { count: tpl.nodeCount })} ·{' '}
              {folder}
            </div>
            <div>{renderUsageLabel(projUse, scrUse)}</div>
          </div>
        </div>
      );
    }

    if (hovered.kind === 'atlas') {
      const { atlas, spriteCount } = hovered;
      const psd = isPsdAtlas(atlas);
      const projUse = usageIndex.atlasProjectCount.get(atlas.id) ?? 0;
      const scrUse = usageIndex.atlasScreenCount.get(atlas.id) ?? 0;

      return (
        <div
          data-testid="asset-inspect-footer"
          className="px-2.5 py-2 border-t border-zinc-800 bg-[#15161c] flex items-center gap-2 shrink-0"
        >
          <div className="w-9 h-9 rounded-md bg-cyan-950/50 border border-cyan-500/35 flex items-center justify-center shrink-0">
            <Layers className="w-4 h-4 text-cyan-300" />
          </div>
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex items-center gap-1 min-w-0">
              <span className="text-[11px] font-medium text-zinc-100 truncate">
                {atlas.name}
              </span>
              {psd && (
                <span className="px-1 rounded bg-fuchsia-600/80 text-[8px] font-bold text-white shrink-0">
                  PSD
                </span>
              )}
            </div>
            <div className="text-[9.5px] text-zinc-400 truncate">
              {psd
                ? t('assets.atlases.layersCount', { count: spriteCount })
                : t('assets.atlases.spritesCount', { count: spriteCount })}
            </div>
            <div>{renderUsageLabel(projUse, scrUse)}</div>
          </div>
        </div>
      );
    }

    // Font
    const font = hovered.font;
    const projUse = usageIndex.fontProjectCount.get(font.id) ?? 0;
    const scrUse = usageIndex.fontScreenCount.get(font.id) ?? 0;
    return (
      <div
        data-testid="asset-inspect-footer"
        className="px-2.5 py-2 border-t border-zinc-800 bg-[#15161c] flex items-center gap-2 shrink-0"
      >
        <div
          className="w-9 h-9 rounded-md bg-zinc-950 border border-zinc-700/80 flex items-center justify-center shrink-0 text-sm font-semibold text-purple-200"
          style={{ fontFamily: `"${font.familyName}", sans-serif` }}
        >
          Aa
        </div>
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <Type className="w-3 h-3 text-purple-400 shrink-0" />
            <span className="text-[11px] font-medium text-zinc-100 truncate">
              {font.name}
            </span>
          </div>
          <div className="text-[9.5px] font-mono text-zinc-400 uppercase truncate">
            {font.format} ·{' '}
            {font.source === 'unity-sync'
              ? t('common.unity')
              : t('common.local')}
          </div>
          <div>{renderUsageLabel(projUse, scrUse)}</div>
        </div>
      </div>
    );
  });
