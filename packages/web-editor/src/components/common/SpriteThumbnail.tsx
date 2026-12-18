import React, { useState } from 'react';
import { SpriteRect } from '@unity-ui-studio/schema';
import { Image as ImageIcon } from 'lucide-react';
import { useProcessedSpriteUrl } from '../../utils/visualAssetCache';

export interface SpriteThumbnailProps {
  url?: string;
  alt: string;
  spriteRect?: SpriteRect;
  className?: string;
  fallbackLabel?: string;
  showFallbackText?: boolean;
  iconClassName?: string;
}

/**
 * Unified Sprite thumbnail renderer supporting both standard image URLs and
 * Unity multi-sprite sheets cropped by `spriteRect` into a cached 96px GPU bitmap
 * (eliminating synchronous 4K sprite-sheet SVG decoding on every visible tile).
 */
export const SpriteThumbnail: React.FC<SpriteThumbnailProps> = React.memo(({
  url,
  alt,
  spriteRect,
  className = 'w-full h-full',
  fallbackLabel,
  showFallbackText = false,
  iconClassName = 'w-4 h-4',
}) => {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [blobFailedUrl, setBlobFailedUrl] = useState<string | null>(null);
  const failed = Boolean(url && failedUrl === url);

  const hasSubRect = Boolean(
    spriteRect && spriteRect.width > 0 && spriteRect.height > 0
  );
  const croppedThumbUrl = useProcessedSpriteUrl(
    url,
    spriteRect,
    1,
    1,
    1,
    Boolean(url && !failed && hasSubRect),
    96
  );

  if (!url || failed) {
    return (
      <div className="flex flex-col items-center justify-center gap-0.5 text-zinc-500 w-full h-full">
        <ImageIcon className={iconClassName} />
        {failed && showFallbackText && fallbackLabel && (
          <span className="text-[9px] text-amber-400 leading-none">
            {fallbackLabel}
          </span>
        )}
      </div>
    );
  }

  if (hasSubRect && spriteRect) {
    if (croppedThumbUrl && croppedThumbUrl !== blobFailedUrl) {
      return (
        <img
          src={croppedThumbUrl}
          alt={alt}
          loading="lazy"
          decoding="async"
          onError={() => setBlobFailedUrl(croppedThumbUrl)}
          className={`${className} object-contain pointer-events-none select-none`}
        />
      );
    }
    return (
      <svg
        viewBox={`0 0 ${spriteRect.width} ${spriteRect.height}`}
        preserveAspectRatio="xMidYMid meet"
        className={`${className} pointer-events-none select-none`}
        aria-label={alt}
      >
        <svg
          x={0}
          y={0}
          width={spriteRect.width}
          height={spriteRect.height}
          overflow="hidden"
        >
          <image
            href={url}
            x={-spriteRect.x}
            y={-spriteRect.y}
            width={spriteRect.textureWidth}
            height={spriteRect.textureHeight}
            preserveAspectRatio="none"
            onError={() => setFailedUrl(url)}
          />
        </svg>
      </svg>
    );
  }

  return (
    <img
      src={url}
      alt={alt}
      loading="lazy"
      decoding="async"
      onError={() => setFailedUrl(url)}
      className={`${className} object-contain pointer-events-none select-none`}
    />
  );
});
