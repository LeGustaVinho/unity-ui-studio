import crypto from 'node:crypto';
import type { NineSliceBorder, SpriteAsset, UIStudioProject } from '@unity-ui-studio/schema';
import type { StudioBackend } from '../core/client.js';
import type { CdpPageSession } from '../render/cdpClient.js';
import type { ExtractedDomNode } from './domExtractorScript.js';

export interface RasterizedSpriteInfo {
  sprite: SpriteAsset;
  reusedFromHash: boolean;
  autoNineSlice: boolean;
  bytes: number;
}

/**
 * Computes an automatic 9-slice border when a rasterized CSS element is a
 * solid rounded rectangle / bordered box without asymmetric gradient or shadow bleed.
 */
export function computeAutoNineSliceBorder(
  node: ExtractedDomNode
): NineSliceBorder | null {
  if (node.isSvg) return null;
  if (node.cssVisualFlags.includes('gradient')) return null;
  if (node.cssVisualFlags.includes('box-shadow')) return null;

  const [tl, tr, br, bl] = node.style.borderRadius;
  const [bt, brw, bb, blw] = node.style.borderWidths;
  const maxR = Math.max(tl, tr, br, bl);
  const maxB = Math.max(bt, brw, bb, blw);
  if (maxR < 1 && maxB < 1) return null;

  const w = Math.max(1, Math.round(node.canvasRect.width));
  const h = Math.max(1, Math.round(node.canvasRect.height));
  const insetX = Math.min(Math.floor(w / 2) - 1, Math.ceil(maxR + maxB + 2));
  const insetY = Math.min(Math.floor(h / 2) - 1, Math.ceil(maxR + maxB + 2));
  if (insetX <= 1 || insetY <= 1) return null;

  return {
    left: insetX,
    right: insetX,
    top: insetY,
    bottom: insetY,
  };
}

/**
 * Captures a single DOM element's pure box visual (temporarily hiding all siblings
 * and inner text/children) as a transparent PNG via CDP, deduplicates by SHA-256,
 * and uploads it as a local SpriteAsset into the project.
 */
export class CssVisualRasterizer {
  private hashToSprite = new Map<string, SpriteAsset>();
  private styleSigToSprite = new Map<string, SpriteAsset>();
  public totalGeneratedBytes = 0;
  public generatedCount = 0;
  public deduplicatedCount = 0;

  private computeStyleSignature(node: ExtractedDomNode): string | null {
    if (node.isSvg) return null;
    const w = Math.round(node.canvasRect.width);
    const h = Math.round(node.canvasRect.height);
    const s = node.style;
    return JSON.stringify({
      w,
      h,
      bg: s.backgroundColor,
      bgImg: s.backgroundImage,
      rad: s.borderRadius.map((v) => Math.round(v * 10) / 10),
      bw: s.borderWidths.map((v) => Math.round(v * 10) / 10),
      bc: s.borderColor,
      sh: s.boxShadow,
    });
  }

  async rasterizeElementVisual(opts: {
    session: CdpPageSession;
    project: UIStudioProject;
    backend: StudioBackend;
    node: ExtractedDomNode;
    dryRun?: boolean;
  }): Promise<RasterizedSpriteInfo | null> {
    const { session, project, backend, node, dryRun } = opts;
    const width = Math.round(node.canvasRect.width);
    const height = Math.round(node.canvasRect.height);
    if (width < 2 || height < 2) return null;

    const autoBorder = computeAutoNineSliceBorder(node);
    const styleSig = this.computeStyleSignature(node);
    if (styleSig) {
      const cachedByStyle = this.styleSigToSprite.get(styleSig);
      if (cachedByStyle) {
        this.deduplicatedCount++;
        return {
          sprite: cachedByStyle,
          reusedFromHash: true,
          autoNineSlice: Boolean(autoBorder),
          bytes: 0,
        };
      }
    }

    // Isolate target element visually (hide ancestors' chrome, siblings, and non-SVG inner children/text)
    const clip = await session.evaluate<{
      x: number;
      y: number;
      width: number;
      height: number;
    } | null>(`(() => {
      const target = document.querySelector('[data-uistudio-extract-id="${node.extractId}"]');
      if (!target) return null;
      const isSvg = ${JSON.stringify(node.isSvg)};
      window.__uistudioRasterRestore = [];

      const hide = (el) => {
        window.__uistudioRasterRestore.push([el, el.style.visibility, el.style.color]);
        el.style.visibility = 'hidden';
      };

      // Hide everything outside target's ancestor chain
      const keep = new Set();
      let cur = target;
      while (cur) { keep.add(cur); cur = cur.parentElement; }

      document.querySelectorAll('*').forEach((el) => {
        if (keep.has(el)) {
          if (el !== target) {
            window.__uistudioRasterRestore.push([el, el.style.visibility, el.style.color]);
            el.style.visibility = 'hidden';
          }
          return;
        }
        if (target.contains(el)) {
          if (!isSvg) hide(el);
          return;
        }
        hide(el);
      });

      window.__uistudioRasterRestore.push([target, target.style.visibility, target.style.color]);
      target.style.visibility = 'visible';
      if (!isSvg) target.style.color = 'transparent';

      const rect = target.getBoundingClientRect();
      return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
    })()`);

    if (!clip || clip.width < 1 || clip.height < 1) return null;

    let png: Buffer;
    try {
      await session.setTransparentBackground(true);
      png = await session.captureScreenshot({
        format: 'png',
        clip: {
          x: Math.max(0, clip.x),
          y: Math.max(0, clip.y),
          width: clip.width,
          height: clip.height,
          scale: 1,
        },
      });
    } finally {
      await session
        .evaluate(`(() => {
          const list = window.__uistudioRasterRestore || [];
          for (let i = list.length - 1; i >= 0; i--) {
            const [el, vis, col] = list[i];
            el.style.visibility = vis;
            el.style.color = col;
          }
          delete window.__uistudioRasterRestore;
        })()`)
        .catch(() => undefined);
    }

    const hash = crypto.createHash('sha256').update(png).digest('hex').slice(0, 16);
    const existing = this.hashToSprite.get(hash);
    if (existing) {
      if (styleSig) this.styleSigToSprite.set(styleSig, existing);
      this.deduplicatedCount++;
      return {
        sprite: existing,
        reusedFromHash: true,
        autoNineSlice: Boolean(autoBorder),
        bytes: png.length,
      };
    }

    const cleanName = (node.nameHint || node.tagName || 'css_visual')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 32);
    const filename = `web_${cleanName}_${hash.slice(0, 8)}.png`;

    let sprite: SpriteAsset;
    if (dryRun) {
      sprite = {
        id: `spr_dry_${hash.slice(0, 8)}`,
        name: filename.replace(/\.png$/, ''),
        path: `assets/sprites/${filename}`,
        width,
        height,
        pixelsPerUnit: 100,
        border: autoBorder ?? { left: 0, bottom: 0, right: 0, top: 0 },
        pivot: { x: 0.5, y: 0.5 },
        source: 'local',
      };
    } else {
      sprite = await backend.uploadLocalSprite(project.id, filename, png);
      if (autoBorder) {
        sprite.border = autoBorder;
      }
      project.assets.sprites[sprite.id] = sprite;
    }

    this.hashToSprite.set(hash, sprite);
    if (styleSig) this.styleSigToSprite.set(styleSig, sprite);
    this.generatedCount++;
    this.totalGeneratedBytes += png.length;

    return {
      sprite,
      reusedFromHash: false,
      autoNineSlice: Boolean(autoBorder),
      bytes: png.length,
    };
  }
}
