import React, { useId } from 'react';
import {
  ImageComponent,
  MaskComponent,
  MaskingShapeComponent,
  SoftMaskableComponent,
  SoftMaskComponent,
  SpriteAsset,
  UINode,
} from '@unity-ui-studio/schema';
import {
  ComputedRect,
  computeNineSlicePatches,
} from '@unity-ui-studio/layout-engine';

export interface ResolvedMaskingConfig {
  kind: 'Mask' | 'SoftMask';
  showMaskGraphic: boolean;
  maskingMode: 'SoftMasking' | 'AntiAliasing' | 'Normal';
  softnessRange: { min: number; max: number };
  antiAliasingThreshold: number;
}

const maskingConfigCache = new WeakMap<UINode, ResolvedMaskingConfig | null>();
const softMaskableCache = new WeakMap<UINode, SoftMaskableComponent | null>();
const maskingShapeCache = new WeakMap<UINode, MaskingShapeComponent | null>();

/**
 * Resolves effective Mask / SoftMask configuration for a node, including
 * backward-compatible detection of already-synced prefabs where SoftMask
 * was originally exported as a `Mask` with `supportedComponentExtras.Mask.actualTypeName`.
 * Memoized in a WeakMap keyed by immutable UINode to eliminate repeated JSON.parse().
 */
export function resolveNodeMaskingConfig(
  node: UINode
): ResolvedMaskingConfig | null {
  if (maskingConfigCache.has(node)) {
    return maskingConfigCache.get(node) ?? null;
  }
  let result: ResolvedMaskingConfig | null = null;
  const softMask = node.components.find(
    (c): c is SoftMaskComponent => c.type === 'SoftMask' && c.enabled
  );
  if (softMask) {
    result = {
      kind: 'SoftMask',
      showMaskGraphic:
        softMask.maskingMode === 'AntiAliasing' ? false : softMask.showMaskGraphic,
      maskingMode: softMask.maskingMode,
      softnessRange: softMask.softnessRange,
      antiAliasingThreshold: softMask.antiAliasingThreshold,
    };
  } else {
    const mask = node.components.find(
      (c): c is MaskComponent => c.type === 'Mask' && c.enabled
    );
    if (mask) {
      const extraMask = node.unityPreservedData?.supportedComponentExtras?.['Mask'];
      const actualType = extraMask?.actualTypeName ?? '';
      if (actualType.includes('Coffee.UISoftMask.SoftMask')) {
        let mode: 'SoftMasking' | 'AntiAliasing' | 'Normal' = 'SoftMasking';
        let softMin = 0;
        let softMax = 1;
        let aaThresh = 0;
        if (extraMask?.serializedJson) {
          try {
            const parsed = JSON.parse(extraMask.serializedJson);
            const mb = parsed?.MonoBehaviour ?? parsed;
            if (mb?.m_MaskingMode === 1) mode = 'AntiAliasing';
            else if (mb?.m_MaskingMode === 2) mode = 'Normal';
            if (typeof mb?.m_SoftnessRange?.m_Min === 'number')
              softMin = mb.m_SoftnessRange.m_Min;
            if (typeof mb?.m_SoftnessRange?.m_Max === 'number')
              softMax = mb.m_SoftnessRange.m_Max;
            if (typeof mb?.m_AntiAliasingThreshold === 'number')
              aaThresh = mb.m_AntiAliasingThreshold;
          } catch {
            // keep defaults
          }
        }
        result = {
          kind: 'SoftMask',
          showMaskGraphic: mode === 'AntiAliasing' ? false : mask.showMaskGraphic,
          maskingMode: mode,
          softnessRange: { min: softMin, max: softMax },
          antiAliasingThreshold: aaThresh,
        };
      } else {
        result = {
          kind: 'Mask',
          showMaskGraphic: mask.showMaskGraphic,
          maskingMode: 'Normal',
          softnessRange: { min: 0, max: 1 },
          antiAliasingThreshold: 0,
        };
      }
    }
  }
  maskingConfigCache.set(node, result);
  return result;
}

/**
 * Resolves SoftMaskable settings on a node, with backward-compatible fallback
 * for prefabs where SoftMaskable was preserved inside `customComponents`.
 * Memoized in a WeakMap keyed by immutable UINode to eliminate repeated JSON.parse().
 */
export function resolveNodeSoftMaskable(
  node?: UINode | null
): SoftMaskableComponent | null {
  if (!node) return null;
  if (softMaskableCache.has(node)) {
    return softMaskableCache.get(node) ?? null;
  }
  let result: SoftMaskableComponent | null = null;
  const direct = node.components.find(
    (c): c is SoftMaskableComponent => c.type === 'SoftMaskable' && c.enabled
  );
  if (direct) {
    result = direct;
  } else {
    const preserved = node.unityPreservedData?.customComponents?.find(
      (cc) =>
        cc.shortName === 'SoftMaskable' ||
        cc.typeName.includes('Coffee.UISoftMask.SoftMaskable')
    );
    if (preserved?.serializedJson) {
      try {
        const parsed = JSON.parse(preserved.serializedJson);
        const mb = parsed?.MonoBehaviour ?? parsed;
        if (mb?.m_Enabled !== false) {
          result = {
            type: 'SoftMaskable',
            enabled: true,
            ignoreSelf: Boolean(mb?.m_IgnoreSelf),
            ignoreChildren: Boolean(mb?.m_IgnoreChildren),
            power: typeof mb?.m_Power === 'number' ? mb.m_Power : 1,
          };
        }
      } catch {
        // keep null
      }
    }
  }
  softMaskableCache.set(node, result);
  return result;
}

export function resolveNodeMaskingShape(
  node?: UINode | null
): MaskingShapeComponent | null {
  if (!node) return null;
  if (maskingShapeCache.has(node)) {
    return maskingShapeCache.get(node) ?? null;
  }
  const result =
    node.components.find(
      (c): c is MaskingShapeComponent => c.type === 'MaskingShape' && c.enabled
    ) ?? null;
  maskingShapeCache.set(node, result);
  return result;
}

interface MaskGraphicProps {
  imgComp: ImageComponent;
  sprite: SpriteAsset;
  width: number;
  height: number;
  referencePixelsPerUnit: number;
  patternId: string;
}

/**
 * Renders the exact pixel geometry of a Unity Image (Simple, Sliced 9-slice,
 * Tiled, Filled, or multi-sprite `spriteRect`) inside an SVG `<mask>`.
 */
function renderSvgMaskGraphic({
  imgComp,
  sprite,
  width,
  height,
  referencePixelsPerUnit,
  patternId,
}: MaskGraphicProps): React.ReactNode {
  const safeW = Math.max(0.01, width);
  const safeH = Math.max(0.01, height);
  const sr = sprite.spriteRect;
  const srcOffsetX = sr ? sr.x : 0;
  const srcOffsetY = sr ? sr.y : 0;
  const srcWidth = sr ? sr.width : sprite.width || 128;
  const srcHeight = sr ? sr.height : sprite.height || 128;
  const texWidth = sr ? sr.textureWidth : srcWidth;
  const texHeight = sr ? sr.textureHeight : srcHeight;

  const hasBorder =
    sprite.border.left > 0 ||
    sprite.border.right > 0 ||
    sprite.border.top > 0 ||
    sprite.border.bottom > 0;

  if (imgComp.imageType === 'Sliced' && hasBorder) {
    const { patches } = computeNineSlicePatches({
      rectWidth: safeW,
      rectHeight: safeH,
      textureWidth: srcWidth,
      textureHeight: srcHeight,
      border: sprite.border,
      spritePixelsPerUnit: sprite.pixelsPerUnit || 100,
      pixelsPerUnitMultiplier: imgComp.pixelsPerUnitMultiplier || 1,
      referencePixelsPerUnit,
      fillCenter: imgComp.fillCenter,
    });

    return patches.map((p) => (
      <svg
        key={p.id}
        x={p.destX}
        y={p.destY}
        width={p.destW}
        height={p.destH}
        viewBox={`${srcOffsetX + p.srcX} ${srcOffsetY + p.srcY} ${p.srcW} ${p.srcH}`}
        preserveAspectRatio="none"
      >
        <image
          href={sprite.url}
          x={0}
          y={0}
          width={texWidth}
          height={texHeight}
          preserveAspectRatio="none"
        />
      </svg>
    ));
  }

  if (imgComp.imageType === 'Tiled') {
    const scale =
      referencePixelsPerUnit /
      Math.max(
        0.001,
        (sprite.pixelsPerUnit || 100) * (imgComp.pixelsPerUnitMultiplier || 1)
      );
    const tileW = Math.max(4, srcWidth * scale);
    const tileH = Math.max(4, srcHeight * scale);
    return (
      <>
        <pattern
          id={patternId}
          patternUnits="userSpaceOnUse"
          width={tileW}
          height={tileH}
        >
          {sr ? (
            <svg
              x={0}
              y={0}
              width={tileW}
              height={tileH}
              viewBox={`${srcOffsetX} ${srcOffsetY} ${srcWidth} ${srcHeight}`}
              preserveAspectRatio="none"
            >
              <image
                href={sprite.url}
                x={0}
                y={0}
                width={texWidth}
                height={texHeight}
                preserveAspectRatio="none"
              />
            </svg>
          ) : (
            <image
              href={sprite.url}
              x={0}
              y={0}
              width={tileW}
              height={tileH}
              preserveAspectRatio="none"
            />
          )}
        </pattern>
        <rect x={0} y={0} width={safeW} height={safeH} fill={`url(#${patternId})`} />
      </>
    );
  }

  if (sr) {
    return (
      <svg
        x={0}
        y={0}
        width={safeW}
        height={safeH}
        viewBox={`0 0 ${srcWidth} ${srcHeight}`}
        preserveAspectRatio={imgComp.preserveAspect ? 'xMidYMid meet' : 'none'}
      >
        <svg x={0} y={0} width={srcWidth} height={srcHeight} overflow="hidden">
          <image
            href={sprite.url}
            x={-srcOffsetX}
            y={-srcOffsetY}
            width={texWidth}
            height={texHeight}
            preserveAspectRatio="none"
          />
        </svg>
      </svg>
    );
  }

  return (
    <image
      href={sprite.url}
      x={0}
      y={0}
      width={safeW}
      height={safeH}
      preserveAspectRatio={imgComp.preserveAspect ? 'xMidYMid meet' : 'none'}
    />
  );
}

interface MaskLayerProps {
  config: ResolvedMaskingConfig;
  imgComp: ImageComponent;
  sprite: SpriteAsset;
  width: number;
  height: number;
  referencePixelsPerUnit: number;
  /** Optional direct child MaskingShape nodes under a SoftMask */
  maskingShapes?: Array<{
    node: UINode;
    shape: MaskingShapeComponent;
    img: ImageComponent;
    sprite?: SpriteAsset;
    rect: ComputedRect;
  }>;
  children: React.ReactNode;
}

/**
 * Renders an exact Unity uGUI `Mask` or `Coffee.UISoftMask.SoftMask` layer using
 * an inline SVG `<mask>` with full 9-slice (`Sliced`), `Tiled`, `spriteRect`,
 * binary stencil thresholding (`Mask` / `Normal`), soft alpha `softnessRange`
 * (`SoftMask`), and child `MaskingShape` (Additive/Subtract) support.
 */
export const MaskLayer: React.FC<MaskLayerProps> = React.memo(({
  config,
  imgComp,
  sprite,
  width,
  height,
  referencePixelsPerUnit,
  maskingShapes,
  children,
}) => {
  const uid = useId().replace(/:/g, '_');
  const maskId = `uistudio_mask_${uid}`;
  const filterId = `uistudio_mask_flt_${uid}`;
  const patternId = `uistudio_mask_pat_${uid}`;
  const subtractMaskId = `uistudio_mask_sub_${uid}`;
  const subtractInvertFilterId = `uistudio_mask_inv_${uid}`;
  const safeW = Math.max(0.01, width);
  const safeH = Math.max(0.01, height);

  const hasChildShapes = Boolean(maskingShapes && maskingShapes.length > 0);
  const hasBorder =
    sprite.border.left > 0 ||
    sprite.border.right > 0 ||
    sprite.border.top > 0 ||
    sprite.border.bottom > 0;

  // GPU fast path for simple uncropped SoftMask (default softnessRange [0,1], no sub-shapes):
  // CSS mask-image stays on the GPU compositor during 60 FPS pan/zoom without inline SVG filters!
  if (
    config.kind === 'SoftMask' &&
    config.maskingMode === 'SoftMasking' &&
    config.softnessRange.min <= 0.001 &&
    config.softnessRange.max >= 0.999 &&
    !hasChildShapes &&
    !sprite.spriteRect &&
    sprite.url &&
    (imgComp.imageType === 'Simple' || (imgComp.imageType === 'Sliced' && !hasBorder))
  ) {
    const maskUrl = `url("${sprite.url}")`;
    const maskSize = imgComp.preserveAspect ? 'contain' : '100% 100%';
    return (
      <div
        data-visual-asset-url={sprite.url}
        style={{
          position: 'absolute',
          inset: 0,
          WebkitMaskImage: maskUrl,
          maskImage: maskUrl,
          WebkitMaskSize: maskSize,
          maskSize,
          WebkitMaskPosition: 'center',
          maskPosition: 'center',
          WebkitMaskRepeat: 'no-repeat',
          maskRepeat: 'no-repeat',
        }}
      >
        {children}
      </div>
    );
  }

  const additiveShapes =
    config.kind === 'SoftMask' && maskingShapes
      ? maskingShapes.filter((ms) => ms.shape.maskingMethod !== 'Subtract')
      : [];
  const subtractShapes =
    config.kind === 'SoftMask' && maskingShapes
      ? maskingShapes.filter((ms) => ms.shape.maskingMethod === 'Subtract')
      : [];
  const hasSubtractShapes = subtractShapes.length > 0;

  const isBinaryStencil =
    config.kind === 'Mask' || config.maskingMode === 'Normal';

  let transferNode: React.ReactNode = null;
  if (isBinaryStencil) {
    // UnityEngine.UI.Mask stencil clips pixels with alpha <= ~0.004 (1/255) and keeps >0 fully opaque.
    // Using a steep linear transfer maps any alpha >= 0.01 to 1.0 and 0 to 0.0.
    transferNode = (
      <filter id={filterId} x="0%" y="0%" width="100%" height="100%" colorInterpolationFilters="sRGB">
        <feComponentTransfer>
          <feFuncA type="linear" slope={255} intercept={-0.5} />
        </feComponentTransfer>
      </filter>
    );
  } else if (config.maskingMode === 'AntiAliasing') {
    const t = Math.min(0.99, Math.max(0.01, config.antiAliasingThreshold || 0.5));
    const band = 0.08;
    const min = Math.max(0, t - band);
    const max = Math.min(1, t + band);
    const slope = 1 / Math.max(0.001, max - min);
    const intercept = -min * slope;
    transferNode = (
      <filter id={filterId} x="0%" y="0%" width="100%" height="100%" colorInterpolationFilters="sRGB">
        <feComponentTransfer>
          <feFuncA type="linear" slope={slope} intercept={intercept} />
        </feComponentTransfer>
      </filter>
    );
  } else {
    // SoftMasking with softnessRange { min, max }
    const min = Math.min(1, Math.max(0, config.softnessRange.min));
    const max = Math.min(1, Math.max(0, config.softnessRange.max));
    if (min > 0.001 || max < 0.999) {
      const span = Math.max(0.001, max - min);
      const slope = 1 / span;
      const intercept = -min * slope;
      transferNode = (
        <filter id={filterId} x="0%" y="0%" width="100%" height="100%" colorInterpolationFilters="sRGB">
          <feComponentTransfer>
            <feFuncA type="linear" slope={slope} intercept={intercept} />
          </feComponentTransfer>
        </filter>
      );
    }
  }

  return (
    <>
      <svg
        width={0}
        height={0}
        aria-hidden="true"
        className="pointer-events-none"
        style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden' }}
      >
        <defs>
          {transferNode}
          {hasSubtractShapes && (
            <>
              <filter
                id={subtractInvertFilterId}
                filterUnits="userSpaceOnUse"
                x={0}
                y={0}
                width={safeW}
                height={safeH}
                colorInterpolationFilters="sRGB"
              >
                <feComponentTransfer>
                  <feFuncA type="linear" slope={-1} intercept={1} />
                </feComponentTransfer>
              </filter>
              <mask
                id={subtractMaskId}
                maskUnits="userSpaceOnUse"
                maskContentUnits="userSpaceOnUse"
                x={0}
                y={0}
                width={safeW}
                height={safeH}
                style={{ maskType: 'alpha' }}
              >
                <g filter={`url(#${subtractInvertFilterId})`}>
                  <rect
                    x={0}
                    y={0}
                    width={safeW}
                    height={safeH}
                    fill="rgba(0,0,0,0)"
                  />
                  {subtractShapes.map((ms, idx) => {
                    const x = ms.rect.cssInParent.left;
                    const y = ms.rect.cssInParent.top;
                    const w = Math.max(0.01, ms.rect.cssInParent.width);
                    const h = Math.max(0.01, ms.rect.cssInParent.height);
                    if (!ms.sprite?.url) {
                      return (
                        <rect
                          key={ms.node.id}
                          x={x}
                          y={y}
                          width={w}
                          height={h}
                          fill="#ffffff"
                        />
                      );
                    }
                    return (
                      <g key={ms.node.id} transform={`translate(${x}, ${y})`}>
                        {renderSvgMaskGraphic({
                          imgComp: ms.img,
                          sprite: ms.sprite,
                          width: w,
                          height: h,
                          referencePixelsPerUnit,
                          patternId: `${patternId}_sub_${idx}`,
                        })}
                      </g>
                    );
                  })}
                </g>
              </mask>
            </>
          )}
          <mask
            id={maskId}
            maskUnits="userSpaceOnUse"
            maskContentUnits="userSpaceOnUse"
            x={0}
            y={0}
            width={safeW}
            height={safeH}
            style={{ maskType: 'alpha' }}
          >
            <g mask={hasSubtractShapes ? `url(#${subtractMaskId})` : undefined}>
              <g filter={transferNode ? `url(#${filterId})` : undefined}>
                {renderSvgMaskGraphic({
                  imgComp,
                  sprite,
                  width: safeW,
                  height: safeH,
                  referencePixelsPerUnit,
                  patternId,
                })}
              </g>
              {additiveShapes.map((ms, idx) => {
                const x = ms.rect.cssInParent.left;
                const y = ms.rect.cssInParent.top;
                const w = Math.max(0.01, ms.rect.cssInParent.width);
                const h = Math.max(0.01, ms.rect.cssInParent.height);
                if (!ms.sprite?.url) {
                  return (
                    <rect
                      key={ms.node.id}
                      x={x}
                      y={y}
                      width={w}
                      height={h}
                      fill="#ffffff"
                    />
                  );
                }
                return (
                  <g key={ms.node.id} transform={`translate(${x}, ${y})`}>
                    {renderSvgMaskGraphic({
                      imgComp: ms.img,
                      sprite: ms.sprite,
                      width: w,
                      height: h,
                      referencePixelsPerUnit,
                      patternId: `${patternId}_add_${idx}`,
                    })}
                  </g>
                );
              })}
            </g>
          </mask>
        </defs>
      </svg>
      <div
        style={{
          position: 'absolute',
          inset: 0,
          WebkitMask: `url(#${maskId})`,
          mask: `url(#${maskId})`,
        }}
      >
        {children}
      </div>
    </>
  );
});
