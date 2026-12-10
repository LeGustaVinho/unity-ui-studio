import React, { useEffect, useState } from 'react';
import { SpriteRect } from '@unity-ui-studio/schema';
import { Image as ImageIcon } from 'lucide-react';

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
 * Unity multi-sprite sheets cropped by `spriteRect`.
 */
export const SpriteThumbnail: React.FC<SpriteThumbnailProps> = ({
  url,
  alt,
  spriteRect,
  className = 'w-full h-full',
  fallbackLabel,
  showFallbackText = false,
  iconClassName = 'w-4 h-4',
}) => {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [url]);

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

  if (spriteRect && spriteRect.width > 0 && spriteRect.height > 0) {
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
      onError={() => setFailed(true)}
      className={`${className} object-contain pointer-events-none select-none`}
    />
  );
};
