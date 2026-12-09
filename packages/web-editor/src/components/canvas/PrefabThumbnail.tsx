import React, { useMemo } from 'react';
import { PrefabAsset } from '@unity-ui-studio/schema';
import {
  expandNodeTreeWithPrefabs,
  resolveTreeLayout,
} from '@unity-ui-studio/layout-engine';
import { useStudioStore } from '../../store/useStudioStore';
import { NodeRenderer } from './NodeRenderer';
import { measureBrowserText } from '../../utils/textMeasure';
import { Box } from 'lucide-react';

interface PrefabThumbnailProps {
  prefab: PrefabAsset;
  width?: number;
  height?: number;
}

/**
 * Renders a crisp, live visual miniature of any local or Unity-synced Prefab
 * using the exact deterministic layout engine and NodeRenderer.
 */
export const PrefabThumbnail: React.FC<PrefabThumbnailProps> = ({
  prefab,
  width = 112,
  height = 76,
}) => {
  const project = useStudioStore((s) => s.project);

  const computed = useMemo(() => {
    if (!prefab.rootNodeId || !prefab.nodes[prefab.rootNodeId]) return null;
    const expanded = expandNodeTreeWithPrefabs(
      prefab.rootNodeId,
      prefab.nodes,
      project.prefabs
    );

    const rootNode = expanded.nodes[prefab.rootNodeId];
    if (!rootNode) return null;

    // Choose a sensible virtual reference parent size for stretched prefabs
    const refW = Math.max(
      200,
      Math.abs(rootNode.rectTransform.sizeDelta.x) > 10
        ? Math.abs(rootNode.rectTransform.sizeDelta.x)
        : 480
    );
    const refH = Math.max(
      120,
      Math.abs(rootNode.rectTransform.sizeDelta.y) > 10
        ? Math.abs(rootNode.rectTransform.sizeDelta.y)
        : 240
    );

    // Build an isolated copy of root centered in virtual canvas so anchor offsets don't push it off-screen
    const previewNodes = {
      ...expanded.nodes,
      [prefab.rootNodeId]: {
        ...rootNode,
        rectTransform: {
          ...rootNode.rectTransform,
          anchorMin: { x: 0.5, y: 0.5 },
          anchorMax: { x: 0.5, y: 0.5 },
          anchoredPosition: { x: 0, y: 0 },
          pivot: { x: 0.5, y: 0.5 },
          sizeDelta: {
            x:
              Math.abs(rootNode.rectTransform.anchorMax.x - rootNode.rectTransform.anchorMin.x) >
              0.01
                ? refW
                : Math.max(24, Math.abs(rootNode.rectTransform.sizeDelta.x) || 200),
            y:
              Math.abs(rootNode.rectTransform.anchorMax.y - rootNode.rectTransform.anchorMin.y) >
              0.01
                ? refH
                : Math.max(24, Math.abs(rootNode.rectTransform.sizeDelta.y) || 120),
          },
        },
      },
    };

    const virtualW = Math.max(refW * 2, 1080);
    const virtualH = Math.max(refH * 2, 1080);
    const layout = resolveTreeLayout(
      prefab.rootNodeId,
      previewNodes,
      {
        x: virtualW,
        y: virtualH,
      },
      {
        sprites: project.assets.sprites,
        fonts: project.assets.fonts,
        referencePixelsPerUnit: project.canvasConfig.referencePixelsPerUnit,
        measureText: measureBrowserText,
      }
    );

    // Compute union bounding box of all active visible nodes in CSS top-left space
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const [id, rect] of Object.entries(layout)) {
      const n = previewNodes[id];
      if (!n || !n.active || !rect.activeInHierarchy) continue;
      if (rect.canvasBounds.width <= 0.5 && rect.canvasBounds.height <= 0.5) {
        continue;
      }
      const cssLeft = rect.canvasBounds.minX;
      const cssRight = rect.canvasBounds.maxX;
      const cssTop = virtualH - rect.canvasBounds.maxY;
      const cssBottom = virtualH - rect.canvasBounds.minY;
      minX = Math.min(minX, cssLeft);
      maxX = Math.max(maxX, cssRight);
      minY = Math.min(minY, cssTop);
      maxY = Math.max(maxY, cssBottom);
    }

    if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) {
      return null;
    }

    const contentW = maxX - minX;
    const contentH = maxY - minY;
    const pad = 10;
    const availW = Math.max(16, width - pad * 2);
    const availH = Math.max(16, height - pad * 2);
    const scale = Math.min(availW / contentW, availH / contentH, 1.5);

    const offsetX = (width - contentW * scale) / 2 - minX * scale;
    const offsetY = (height - contentH * scale) / 2 - minY * scale;

    return {
      previewNodes,
      layout,
      virtualW,
      virtualH,
      scale,
      offsetX,
      offsetY,
    };
  }, [prefab, project.prefabs, width, height]);

  if (!computed) {
    return (
      <div
        className="checkerboard-bg flex items-center justify-center text-purple-400/70"
        style={{ width: '100%', height }}
      >
        <Box className="w-6 h-6" />
      </div>
    );
  }

  return (
    <div
      className="relative w-full checkerboard-bg overflow-hidden flex items-center justify-center select-none pointer-events-none"
      style={{ height }}
    >
      <div
        className="relative overflow-hidden"
        style={{ width, height }}
      >
        <div
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            width: computed.virtualW,
            height: computed.virtualH,
            transform: `translate(${computed.offsetX}px, ${computed.offsetY}px) scale(${computed.scale})`,
            transformOrigin: 'top left',
          }}
        >
          <NodeRenderer
            nodeId={prefab.rootNodeId}
            nodes={computed.previewNodes}
            layout={computed.layout}
            sprites={project.assets.sprites}
            fonts={project.assets.fonts}
            tmpStyles={project.assets.tmpStyles}
            showSpecialFxPlaceholders={false}
            referencePixelsPerUnit={project.canvasConfig.referencePixelsPerUnit}
          />
        </div>
      </div>
    </div>
  );
};
