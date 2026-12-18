import React, { useId } from 'react';
import { ImageComponent, RGBA, SpriteAsset } from '@unity-ui-studio/schema';
import { computeNineSlicePatches } from '@unity-ui-studio/layout-engine';
import { isWhiteOpaque, rgbaToCss } from '../../utils/color';
import type { NodeSpecialFxInfo } from '../../utils/specialFx';
import { useProcessedSpriteUrl } from '../../utils/visualAssetCache';

interface ImageRendererProps {
  component: ImageComponent;
  sprite?: SpriteAsset;
  width: number;
  height: number;
  referencePixelsPerUnit: number;
  overrideColor?: RGBA;
  specialFx?: NodeSpecialFxInfo;
  showSpecialFxPlaceholders?: boolean;
}

function buildRadialClipPath(
  width: number,
  height: number,
  fillAmount: number,
  clockwise: boolean
): string {
  const amt = Math.min(1, Math.max(0, fillAmount));
  if (amt <= 0) return 'M 0 0 Z';
  if (amt >= 1) return `M 0 0 H ${width} V ${height} H 0 Z`;
  const cx = width / 2;
  const cy = height / 2;
  const r = Math.hypot(width, height);
  const startAngle = -Math.PI / 2;
  const sweep = amt * Math.PI * 2 * (clockwise ? 1 : -1);
  const endAngle = startAngle + sweep;
  const steps = Math.max(4, Math.ceil(amt * 36));
  const pts: string[] = [`M ${cx} ${cy}`];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = startAngle + (endAngle - startAngle) * t;
    pts.push(`L ${cx + Math.cos(a) * r} ${cy + Math.sin(a) * r}`);
  }
  pts.push('Z');
  return pts.join(' ');
}

export const ImageRenderer: React.FC<ImageRendererProps> = React.memo(({
  component,
  sprite,
  width,
  height,
  referencePixelsPerUnit,
  overrideColor,
  specialFx,
  showSpecialFxPlaceholders = true,
}) => {
  const uid = useId().replace(/:/g, '_');
  const tint = overrideColor ?? component.color;
  const safeW = Math.max(0.01, width);
  const safeH = Math.max(0.01, height);

  const spriteUrl = sprite?.url;
  const hasSpriteUrl = Boolean(spriteUrl);
  const isSvgUrl = Boolean(
    spriteUrl &&
      (spriteUrl.startsWith('data:image/svg') || /\.svg(?:[?#]|$)/i.test(spriteUrl))
  );
  const sr = sprite?.spriteRect;
  const isRgbWhite =
    tint.r >= 0.995 && tint.g >= 0.995 && tint.b >= 0.995;
  const needsCanvasProcess =
    hasSpriteUrl && !isSvgUrl && (Boolean(sr) || !isRgbWhite);
  const processedUrl = useProcessedSpriteUrl(
    sprite?.url,
    sr,
    tint.r,
    tint.g,
    tint.b,
    needsCanvasProcess
  );

  // Spriteless Image driven by a custom Unity Shader/Material (no browser shader preview):
  // signal its special FX bounds cleanly instead of obscuring underlying UI with an opaque quad.
  if ((!sprite || !sprite.url) && specialFx?.isShaderOnlyImage) {
    if (!showSpecialFxPlaceholders) return null;
    const fillCss = rgbaToCss({ ...tint, a: Math.min(0.04, tint.a * 0.04) });
    const borderCss = rgbaToCss({ ...tint, a: Math.min(0.5, Math.max(0.25, tint.a * 0.45)) });
    return (
      <div
        className="pointer-events-none flex items-start justify-start p-1.5 overflow-hidden"
        style={{
          width: '100%',
          height: '100%',
          backgroundColor: fillCss,
          border: `1px dashed ${borderCss}`,
          boxSizing: 'border-box',
        }}
      >
        <span
          className="px-1.5 py-0.5 rounded font-mono font-semibold tracking-wide truncate"
          style={{
            maxWidth: 'calc(100% - 8px)',
            fontSize: `${Math.max(10, Math.min(13, Math.round(Math.min(safeW, safeH) * 0.06)))}px`,
            lineHeight: 1.2,
            backgroundColor: 'rgba(15, 17, 24, 0.72)',
            color: '#f5d0fe',
            border: '1px solid rgba(217, 70, 239, 0.5)',
          }}
        >
          FX · {specialFx.summaryLabel}
        </span>
      </div>
    );
  }

  // No sprite assigned -> Unity renders a solid colored quad
  if (!sprite || !sprite.url) {
    let fillStyle: React.CSSProperties = {
      width: '100%',
      height: '100%',
      backgroundColor: rgbaToCss(tint),
    };
    if (component.imageType === 'Filled') {
      const pct = Math.min(1, Math.max(0, component.fillAmount)) * 100;
      if (component.fillMethod === 'Horizontal') {
        fillStyle = {
          ...fillStyle,
          clipPath:
            component.fillOrigin === 1
              ? `inset(0 0 0 ${100 - pct}%)`
              : `inset(0 ${100 - pct}% 0 0)`,
        };
      } else if (component.fillMethod === 'Vertical') {
        fillStyle = {
          ...fillStyle,
          clipPath:
            component.fillOrigin === 1
              ? `inset(0 0 ${100 - pct}% 0)`
              : `inset(${100 - pct}% 0 0 0)`,
        };
      }
    }
    return <div className="pointer-events-none" style={fillStyle} />;
  }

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
  const resolvedUrl = needsCanvasProcess ? processedUrl : sprite.url;
  const opacityStyle = tint.a < 0.999 ? tint.a : undefined;

  // GPU-accelerated fast paths (1 DOM node, zero SVG <filter> / 21-node 9-slice trees)
  if (resolvedUrl && !(isSvgUrl && (Boolean(sr) || !isRgbWhite))) {
    // 1. Simple or borderless Sliced -> native <img>
    if (
      component.imageType === 'Simple' ||
      (component.imageType === 'Sliced' && !hasBorder)
    ) {
      return (
        <img
          src={resolvedUrl}
          alt=""
          decoding="async"
          draggable={false}
          className="block w-full h-full pointer-events-none select-none"
          style={{
            objectFit: component.preserveAspect ? 'contain' : 'fill',
            opacity: opacityStyle,
          }}
        />
      );
    }

    // 2. Sliced 9-slice -> single <div> with CSS border-image (replaces up to 21 SVG DOM nodes!)
    if (component.imageType === 'Sliced' && hasBorder && !isSvgUrl) {
      const ppuScale =
        referencePixelsPerUnit /
        Math.max(
          0.001,
          (sprite.pixelsPerUnit || 100) * (component.pixelsPerUnitMultiplier || 1)
        );
      let bl = Math.max(0, sprite.border.left * ppuScale);
      let br = Math.max(0, sprite.border.right * ppuScale);
      let bt = Math.max(0, sprite.border.top * ppuScale);
      let bb = Math.max(0, sprite.border.bottom * ppuScale);
      const sumX = bl + br;
      if (sumX > safeW && sumX > 0) {
        const s = safeW / sumX;
        bl *= s;
        br *= s;
      }
      const sumY = bt + bb;
      if (sumY > safeH && sumY > 0) {
        const s = safeH / sumY;
        bt *= s;
        bb *= s;
      }
      // Match Unity computeNineSlicePatches clamping and emit percentage slices
      // so intrinsic preview texture dimensions always map proportionally.
      const safeSrcW = Math.max(1, srcWidth);
      const safeSrcH = Math.max(1, srcHeight);
      const sliceLeft = Math.min(safeSrcW, Math.max(0, sprite.border.left));
      const sliceRight = Math.min(safeSrcW - sliceLeft, Math.max(0, sprite.border.right));
      const sliceBottom = Math.min(safeSrcH, Math.max(0, sprite.border.bottom));
      const sliceTop = Math.min(safeSrcH - sliceBottom, Math.max(0, sprite.border.top));
      const pctTop = `${(sliceTop / safeSrcH) * 100}%`;
      const pctRight = `${(sliceRight / safeSrcW) * 100}%`;
      const pctBottom = `${(sliceBottom / safeSrcH) * 100}%`;
      const pctLeft = `${(sliceLeft / safeSrcW) * 100}%`;

      return (
        <div
          className="pointer-events-none select-none w-full h-full"
          data-visual-asset-url={resolvedUrl}
          style={{
            boxSizing: 'border-box',
            borderStyle: 'solid',
            borderColor: 'transparent',
            borderWidth: `${bt}px ${br}px ${bb}px ${bl}px`,
            borderImageSource: `url("${resolvedUrl}")`,
            borderImageSlice: `${pctTop} ${pctRight} ${pctBottom} ${pctLeft}${component.fillCenter !== false ? ' fill' : ''}`,
            borderImageWidth: `${bt}px ${br}px ${bb}px ${bl}px`,
            borderImageRepeat: 'stretch',
            opacity: opacityStyle,
          }}
        />
      );
    }

    // 3. Filled (Horizontal / Vertical) -> native <img> + CSS clip-path
    if (
      component.imageType === 'Filled' &&
      (component.fillMethod === 'Horizontal' || component.fillMethod === 'Vertical')
    ) {
      const pct = Math.min(1, Math.max(0, component.fillAmount)) * 100;
      const clipPath =
        component.fillMethod === 'Horizontal'
          ? component.fillOrigin === 1
            ? `inset(0 0 0 ${100 - pct}%)`
            : `inset(0 ${100 - pct}% 0 0)`
          : component.fillOrigin === 1
            ? `inset(0 0 ${100 - pct}% 0)`
            : `inset(${100 - pct}% 0 0 0)`;
      return (
        <img
          src={resolvedUrl}
          alt=""
          decoding="async"
          draggable={false}
          className="block w-full h-full pointer-events-none select-none"
          style={{
            objectFit: component.preserveAspect ? 'contain' : 'fill',
            opacity: opacityStyle,
            clipPath,
          }}
        />
      );
    }

    // 4. Tiled -> single <div> with CSS background-repeat
    if (component.imageType === 'Tiled') {
      const scale =
        referencePixelsPerUnit /
        Math.max(
          0.001,
          (sprite.pixelsPerUnit || 100) * (component.pixelsPerUnitMultiplier || 1)
        );
      const tileW = Math.max(4, srcWidth * scale);
      const tileH = Math.max(4, srcHeight * scale);
      return (
        <div
          className="pointer-events-none select-none w-full h-full"
          data-visual-asset-url={resolvedUrl}
          style={{
            backgroundImage: `url("${resolvedUrl}")`,
            backgroundRepeat: 'repeat',
            backgroundSize: `${tileW}px ${tileH}px`,
            opacity: opacityStyle,
          }}
        />
      );
    }
  }

  const useTintFilter = !isWhiteOpaque(tint);
  const filterId = `tint_${uid}`;
  const clipId = `clip_${uid}`;
  const patternId = `pat_${uid}`;

  const renderClipDef = () => {
    if (component.imageType !== 'Filled') return null;
    const amt = Math.min(1, Math.max(0, component.fillAmount));
    if (component.fillMethod === 'Horizontal') {
      const w = safeW * amt;
      const x = component.fillOrigin === 1 ? safeW - w : 0;
      return (
        <clipPath id={clipId}>
          <rect x={x} y={0} width={w} height={safeH} />
        </clipPath>
      );
    }
    if (component.fillMethod === 'Vertical') {
      const h = safeH * amt;
      const y = component.fillOrigin === 1 ? 0 : safeH - h;
      return (
        <clipPath id={clipId}>
          <rect x={0} y={y} width={safeW} height={h} />
        </clipPath>
      );
    }
    const d = buildRadialClipPath(safeW, safeH, amt, component.fillClockwise);
    return (
      <clipPath id={clipId}>
        <path d={d} />
      </clipPath>
    );
  };

  const renderContent = () => {
    if (component.imageType === 'Sliced') {
      const { patches } = computeNineSlicePatches({
        rectWidth: safeW,
        rectHeight: safeH,
        textureWidth: srcWidth,
        textureHeight: srcHeight,
        border: sprite.border,
        spritePixelsPerUnit: sprite.pixelsPerUnit || 100,
        pixelsPerUnitMultiplier: component.pixelsPerUnitMultiplier || 1,
        referencePixelsPerUnit,
        fillCenter: component.fillCenter,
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

    if (component.imageType === 'Tiled') {
      const scale =
        referencePixelsPerUnit /
        Math.max(
          0.001,
          (sprite.pixelsPerUnit || 100) * (component.pixelsPerUnitMultiplier || 1)
        );
      const tileW = Math.max(4, srcWidth * scale);
      const tileH = Math.max(4, srcHeight * scale);
      return (
        <>
          <defs>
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
          </defs>
          <rect x={0} y={0} width={safeW} height={safeH} fill={`url(#${patternId})`} />
        </>
      );
    }

    // Simple or Filled
    if (sr) {
      return (
        <svg
          x={0}
          y={0}
          width={safeW}
          height={safeH}
          viewBox={`0 0 ${srcWidth} ${srcHeight}`}
          preserveAspectRatio={component.preserveAspect ? 'xMidYMid meet' : 'none'}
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
        preserveAspectRatio={component.preserveAspect ? 'xMidYMid meet' : 'none'}
      />
    );
  };

  return (
    <svg
      width={safeW}
      height={safeH}
      viewBox={`0 0 ${safeW} ${safeH}`}
      className="block w-full h-full pointer-events-none overflow-visible"
    >
      <defs>
        {useTintFilter && (
          <filter id={filterId} colorInterpolationFilters="sRGB">
            <feColorMatrix
              type="matrix"
              values={`${tint.r} 0 0 0 0  0 ${tint.g} 0 0 0  0 0 ${tint.b} 0 0  0 0 0 ${tint.a} 0`}
            />
          </filter>
        )}
        {renderClipDef()}
      </defs>
      <g
        filter={useTintFilter ? `url(#${filterId})` : undefined}
        clipPath={component.imageType === 'Filled' ? `url(#${clipId})` : undefined}
      >
        {renderContent()}
      </g>
    </svg>
  );
});
