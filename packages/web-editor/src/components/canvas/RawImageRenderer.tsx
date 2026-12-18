import React, { useId } from 'react';
import { RawImageComponent, RGBA, SpriteAsset } from '@unity-ui-studio/schema';
import { isWhiteOpaque, rgbaToCss } from '../../utils/color';
import { useProcessedSpriteUrl } from '../../utils/visualAssetCache';

interface RawImageRendererProps {
  component: RawImageComponent;
  texture?: SpriteAsset;
  width: number;
  height: number;
  overrideColor?: RGBA;
}

export const RawImageRenderer: React.FC<RawImageRendererProps> = React.memo(({
  component,
  texture,
  width,
  height,
  overrideColor,
}) => {
  const uid = useId().replace(/:/g, '_');
  const tint = overrideColor ?? component.color;
  const safeW = Math.max(0.01, width);
  const safeH = Math.max(0.01, height);

  const uv = component.uvRect ?? { x: 0, y: 0, width: 1, height: 1 };
  const uvW = Math.abs(uv.width) < 0.0001 ? 1 : Math.abs(uv.width);
  const uvH = Math.abs(uv.height) < 0.0001 ? 1 : Math.abs(uv.height);
  const isDefaultUv =
    Math.abs(uv.x) < 0.0001 &&
    Math.abs(uv.y) < 0.0001 &&
    Math.abs(uvW - 1) < 0.0001 &&
    Math.abs(uvH - 1) < 0.0001;
  const isRgbWhite =
    tint.r >= 0.995 && tint.g >= 0.995 && tint.b >= 0.995;
  const processedUrl = useProcessedSpriteUrl(
    texture?.url,
    undefined,
    tint.r,
    tint.g,
    tint.b,
    Boolean(texture?.url && isDefaultUv && !isRgbWhite)
  );

  if (!texture || !texture.url) {
    return (
      <div
        className="pointer-events-none"
        style={{
          width: '100%',
          height: '100%',
          backgroundColor: rgbaToCss(tint),
        }}
      />
    );
  }

  // GPU-accelerated native <img> fast path for default [0,0,1,1] UV RawImage
  const fastImgUrl = isDefaultUv ? (isRgbWhite ? texture.url : processedUrl) : null;
  if (fastImgUrl) {
    return (
      <img
        src={fastImgUrl}
        alt=""
        decoding="async"
        draggable={false}
        className="block w-full h-full pointer-events-none select-none"
        style={{
          objectFit: 'fill',
          opacity: tint.a < 0.999 ? tint.a : undefined,
        }}
      />
    );
  }

  const useTintFilter = !isWhiteOpaque(tint);
  const filterId = `raw_tint_${uid}`;
  const patternId = `raw_pat_${uid}`;
  const texW = texture.width || 256;
  const texH = texture.height || 256;

  // Determine whether we need repeating pattern (tiling/wrapping UVs) vs simple crop
  const needsRepeat =
    uv.x < 0 ||
    uv.y < 0 ||
    uv.x + uvW > 1.0001 ||
    uv.y + uvH > 1.0001;

  const renderContent = () => {
    if (needsRepeat) {
      const tileW = safeW / uvW;
      const tileH = safeH / uvH;
      const offsetX = -uv.x * tileW;
      const offsetY = -(1 - (uv.y + uvH)) * tileH;
      return (
        <>
          <defs>
            <pattern
              id={patternId}
              patternUnits="userSpaceOnUse"
              x={offsetX}
              y={offsetY}
              width={Math.max(1, tileW)}
              height={Math.max(1, tileH)}
            >
              <image
                href={texture.url}
                x={0}
                y={0}
                width={Math.max(1, tileW)}
                height={Math.max(1, tileH)}
                preserveAspectRatio="none"
              />
            </pattern>
          </defs>
          <rect
            x={0}
            y={0}
            width={safeW}
            height={safeH}
            fill={`url(#${patternId})`}
          />
        </>
      );
    }

    // Unity UV (0,0) = bottom-left -> SVG (0,0) = top-left
    const srcX = uv.x * texW;
    const srcY = (1 - (uv.y + uvH)) * texH;
    const srcW = uvW * texW;
    const srcH = uvH * texH;

    return (
      <svg
        x={0}
        y={0}
        width={safeW}
        height={safeH}
        viewBox={`${srcX} ${srcY} ${srcW} ${srcH}`}
        preserveAspectRatio="none"
      >
        <image
          href={texture.url}
          x={0}
          y={0}
          width={texW}
          height={texH}
          preserveAspectRatio="none"
        />
      </svg>
    );
  };

  return (
    <svg
      width={safeW}
      height={safeH}
      viewBox={`0 0 ${safeW} ${safeH}`}
      className="block w-full h-full pointer-events-none overflow-hidden"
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
      </defs>
      <g filter={useTintFilter ? `url(#${filterId})` : undefined}>
        {renderContent()}
      </g>
    </svg>
  );
});
