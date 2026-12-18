import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PrefabAsset } from '@unity-ui-studio/schema';
import { useStudioStore } from '../../store/useStudioStore';
import { useCachedScreenThumbnail } from '../../utils/screenThumbnailRenderer';
import { Box } from 'lucide-react';

interface PrefabThumbnailProps {
  prefab: PrefabAsset;
  width?: number;
  height?: number;
}

/**
 * Renders a crisp visual miniature of any local or Unity-synced Prefab
 * as an IntersectionObserver-gated, idle-queued cached Canvas2D bitmap (1 <img>
 * instead of hundreds of live DOM <NodeRenderer> elements) with narrow store selectors.
 */
export const PrefabThumbnail: React.FC<PrefabThumbnailProps> = React.memo(({
  prefab,
  width = 112,
  height = 76,
}) => {
  const prefabs = useStudioStore((s) => s.project.prefabs);
  const sprites = useStudioStore((s) => s.project.assets.sprites);
  const fonts = useStudioStore((s) => s.project.assets.fonts);
  const tmpStyles = useStudioStore((s) => s.project.assets.tmpStyles);
  const referencePixelsPerUnit = useStudioStore(
    (s) => s.project.canvasConfig.referencePixelsPerUnit
  );

  const hostRef = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(
    () => typeof IntersectionObserver === 'undefined'
  );

  useEffect(() => {
    if (inView) return;
    const el = hostRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setInView(true);
          obs.disconnect();
        }
      },
      { rootMargin: '140px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [inView]);

  const hasValidRoot = Boolean(
    prefab.rootNodeId && prefab.nodes[prefab.rootNodeId]
  );

  const req = useMemo(() => {
    if (!hasValidRoot) return null;
    return {
      rootNodeId: prefab.rootNodeId,
      sourceNodes: prefab.nodes,
      prefabs,
      canvasWidth: 1080,
      canvasHeight: 1080,
      referencePixelsPerUnit,
      sprites,
      fonts,
      tmpStyles,
      targetWidth: width,
      targetHeight: height,
      fitContentBounds: true,
      maxPaintedNodes: 280,
    };
  }, [
    hasValidRoot,
    prefab.rootNodeId,
    prefab.nodes,
    prefabs,
    referencePixelsPerUnit,
    sprites,
    fonts,
    tmpStyles,
    width,
    height,
  ]);

  const thumbUrl = useCachedScreenThumbnail(req, inView);

  if (!hasValidRoot || !thumbUrl) {
    return (
      <div
        ref={hostRef}
        className="checkerboard-bg flex items-center justify-center text-purple-400/70"
        style={{ width: '100%', height }}
      >
        <Box className="w-6 h-6" />
      </div>
    );
  }

  return (
    <div
      ref={hostRef}
      className="relative w-full checkerboard-bg overflow-hidden flex items-center justify-center select-none pointer-events-none"
      style={{ height }}
    >
      <img
        src={thumbUrl}
        alt={prefab.name}
        decoding="async"
        draggable={false}
        style={{ width, height }}
        className="object-contain pointer-events-none select-none"
      />
    </div>
  );
});
