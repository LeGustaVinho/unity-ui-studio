import fs from 'node:fs/promises';
import path from 'node:path';
import {
  ButtonComponent,
  CanvasGroupComponent,
  GridLayoutGroupComponent,
  HorizontalLayoutGroupComponent,
  ImageComponent,
  LayoutElementComponent,
  MaskComponent,
  RectMask2DComponent,
  RectTransformData,
  ScreenDocument,
  ScrollRectComponent,
  SliderComponent,
  TextAnchor,
  TmpDropdownComponent,
  TmpInputFieldComponent,
  TmpTextComponent,
  ToggleComponent,
  UINode,
  UIStudioProject,
  VerticalLayoutGroupComponent,
} from '@unity-ui-studio/schema';
import {
  computeCanvasMetrics,
  ComputedRect,
  expandNodeTreeWithPrefabs,
  resolveTreeLayout,
  UNITY_ANCHOR_PRESETS,
} from '@unity-ui-studio/layout-engine';
import { rgbaToCss, rgbaToHex } from '../core/color.js';
import { StudioBackend } from '../core/client.js';
import {
  getScreenTargetNodes,
  resolveDevicePresetRef,
  resolveScreenRef,
} from '../core/refs.js';

export type WebAssetMode = 'copy' | 'embed' | 'bridge';

export interface WebExportMeta {
  format: 'uistudio-web-v1';
  exportedAt: string;
  projectId: string;
  projectName: string;
  screenId: string;
  screenName: string;
  featureId: string;
  featureName: string;
  kind: ScreenDocument['kind'];
  alternativeId: string | null;
  canvasWidth: number;
  canvasHeight: number;
  popupOptions?: ScreenDocument['popupOptions'];
  unityPrefabLink?: ScreenDocument['unityPrefabLink'];
  preservedNodes: Record<
    string,
    {
      unityPreservedData?: UINode['unityPreservedData'];
      prefabInstance?: UINode['prefabInstance'];
      sourcePrefabNodeId?: string;
    }
  >;
  transitions: Record<
    string,
    {
      id: string;
      action: string;
      targetScreenId: string | null;
      targetScreenName?: string;
      targetAlternativeId?: string | null;
      targetAlternativeName?: string;
      label?: string;
    }
  >;
  availableSprites: {
    id: string;
    name: string;
    width: number;
    height: number;
    hasNineSlice: boolean;
  }[];
  availableFonts: {
    id: string;
    name: string;
    familyName: string;
  }[];
}

export interface WebExportResult {
  htmlPath: string;
  cssPath?: string;
  metaPath?: string;
  copiedAssets: string[];
  nodeCount: number;
  canvasWidth: number;
  canvasHeight: number;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttr(text: string): string {
  return escapeHtml(text).replace(/"/g, '&quot;');
}

/**
 * Converts common Unity TMP Rich Text tags into safe HTML inline tags for browser editing.
 */
function tmpRichTextToHtml(raw: string): string {
  let out = escapeHtml(raw);
  out = out
    .replace(/&lt;b&gt;/gi, '<b>')
    .replace(/&lt;\/b&gt;/gi, '</b>')
    .replace(/&lt;i&gt;/gi, '<i>')
    .replace(/&lt;\/i&gt;/gi, '</i>')
    .replace(/&lt;u&gt;/gi, '<u>')
    .replace(/&lt;\/u&gt;/gi, '</u>')
    .replace(/&lt;s&gt;/gi, '<s>')
    .replace(/&lt;\/s&gt;/gi, '</s>')
    .replace(/&lt;br\s*\/?&gt;/gi, '<br>')
    .replace(
      /&lt;color=(&quot;|&#39;)?(#[0-9a-fA-F]{3,8}|[a-zA-Z]+)(&quot;|&#39;)?&gt;/gi,
      (_m, _q1, color) => `<span style="color:${color}">`
    )
    .replace(/&lt;\/color&gt;/gi, '</span>')
    .replace(
      /&lt;size=([0-9.]+)(px|%)?&gt;/gi,
      (_m, sz, unit) => `<span style="font-size:${sz}${unit || 'px'}">`
    )
    .replace(/&lt;\/size&gt;/gi, '</span>')
    .replace(/\n/g, '<br>');
  return out;
}

function detectAnchorPresetId(rt: RectTransformData): string | null {
  for (const p of UNITY_ANCHOR_PRESETS) {
    if (
      Math.abs(rt.anchorMin.x - p.anchorMin.x) < 1e-4 &&
      Math.abs(rt.anchorMin.y - p.anchorMin.y) < 1e-4 &&
      Math.abs(rt.anchorMax.x - p.anchorMax.x) < 1e-4 &&
      Math.abs(rt.anchorMax.y - p.anchorMax.y) < 1e-4
    ) {
      return p.id;
    }
  }
  return null;
}

function textAnchorToFlex(
  anchor: TextAnchor,
  direction: 'row' | 'column'
): { justifyContent: string; alignItems: string } {
  const horiz = anchor.includes('Left')
    ? 'flex-start'
    : anchor.includes('Right')
      ? 'flex-end'
      : 'center';
  const vert = anchor.startsWith('Upper')
    ? 'flex-start'
    : anchor.startsWith('Lower')
      ? 'flex-end'
      : 'center';
  return direction === 'row'
    ? { justifyContent: horiz, alignItems: vert }
    : { justifyContent: vert, alignItems: horiz };
}

function mimeFromExt(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.svg') return 'image/svg+xml';
  if (ext === '.ttf') return 'font/ttf';
  if (ext === '.otf') return 'font/otf';
  if (ext === '.woff2') return 'font/woff2';
  return 'application/octet-stream';
}

export async function exportScreenToWeb(opts: {
  project: UIStudioProject;
  backend: StudioBackend;
  screenRef: string;
  alternativeRef?: string;
  deviceRef?: string;
  outDir?: string;
  singleFile?: string;
  assetMode?: WebAssetMode;
  includeBackdrop?: boolean;
}): Promise<WebExportResult> {
  const screen = resolveScreenRef(opts.project, opts.screenRef);
  const target = getScreenTargetNodes(screen, opts.alternativeRef);
  const device = resolveDevicePresetRef(opts.project, opts.deviceRef);
  const metrics = computeCanvasMetrics(
    opts.project.canvasConfig,
    { x: device.width, y: device.height },
    device.dpi
  );
  const expanded = expandNodeTreeWithPrefabs(
    target.rootNodeId,
    target.nodes,
    opts.project.prefabs
  );
  const layout = resolveTreeLayout(
    target.rootNodeId,
    expanded.nodes,
    { x: metrics.canvasWidth, y: metrics.canvasHeight },
    {
      sprites: opts.project.assets.sprites,
      fonts: opts.project.assets.fonts,
      referencePixelsPerUnit: metrics.referencePixelsPerUnit,
    }
  );

  const isSingleFile = Boolean(opts.singleFile);
  const assetMode: WebAssetMode =
    opts.assetMode ?? (isSingleFile ? 'embed' : 'copy');
  const baseOutDir = isSingleFile
    ? path.dirname(path.resolve(opts.singleFile!))
    : path.resolve(opts.outDir || `./uistudio-web-${screen.name}`);

  await fs.mkdir(baseOutDir, { recursive: true });

  const copiedAssets: string[] = [];
  const resolvedSpriteUrls = new Map<string, string>();
  const resolvedFontUrls = new Map<string, string>();

  const store = opts.backend.projectsRoot ? opts.backend.getLocalStore() : null;

  const resolveAssetFile = async (
    kind: 'sprites' | 'fonts',
    assetId: string,
    relPath: string,
    url?: string
  ): Promise<string | null> => {
    if (assetMode === 'bridge') {
      if (url && url.startsWith('/')) return `${opts.backend.bridgeUrl}${url}`;
      if (url) return url;
      return `${opts.backend.bridgeUrl}/api/projects/${encodeURIComponent(opts.project.id)}/file/${relPath}`;
    }

    const diskPath = store?.resolveProjectAssetPath(opts.project.id, relPath);
    if (!diskPath) {
      if (url && url.startsWith('/')) return `${opts.backend.bridgeUrl}${url}`;
      return url ?? null;
    }

    try {
      const buf = await fs.readFile(diskPath);
      if (assetMode === 'embed') {
        return `data:${mimeFromExt(diskPath)};base64,${buf.toString('base64')}`;
      }
      const outRel = `assets/${kind}/${path.basename(diskPath)}`;
      const dest = path.join(baseOutDir, outRel);
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.writeFile(dest, buf);
      copiedAssets.push(outRel);
      return `./${outRel}`;
    } catch {
      return null;
    }
  };

  // Pre-resolve referenced sprites & fonts
  for (const node of Object.values(expanded.nodes)) {
    for (const c of node.components) {
      if (c.type === 'Image' && c.spriteId && !resolvedSpriteUrls.has(c.spriteId)) {
        const sp = opts.project.assets.sprites[c.spriteId];
        if (sp) {
          const u = await resolveAssetFile('sprites', sp.id, sp.path, sp.url);
          if (u) resolvedSpriteUrls.set(sp.id, u);
        }
      }
      if (c.type === 'RawImage' && c.textureId && !resolvedSpriteUrls.has(c.textureId)) {
        const sp = opts.project.assets.sprites[c.textureId];
        if (sp) {
          const u = await resolveAssetFile('sprites', sp.id, sp.path, sp.url);
          if (u) resolvedSpriteUrls.set(sp.id, u);
        }
      }
      if (c.type === 'TMP_Text' && c.fontId && !resolvedFontUrls.has(c.fontId)) {
        const fn = opts.project.assets.fonts[c.fontId];
        if (fn) {
          const u = await resolveAssetFile('fonts', fn.id, fn.path, fn.url);
          if (u) resolvedFontUrls.set(fn.id, u);
        }
      }
    }
  }

  // Transition lookup by sourceButtonNodeId (scoped to exported variant)
  const transitionsByNodeId = new Map<
    string,
    {
      id: string;
      action: string;
      targetScreenId: string | null;
      targetScreenName?: string;
      targetAlternativeId?: string | null;
      targetAlternativeName?: string;
      label?: string;
    }
  >();
  const exportedAltId = target.alternative?.id ?? null;
  for (const tr of Object.values(opts.project.transitions)) {
    if (
      tr.sourceScreenId === screen.id &&
      (tr.sourceAlternativeId || null) === exportedAltId
    ) {
      const targetScreen = tr.targetScreenId
        ? opts.project.screens[tr.targetScreenId]
        : undefined;
      const targetAlt =
        targetScreen && tr.targetAlternativeId
          ? targetScreen.alternatives?.[tr.targetAlternativeId]
          : undefined;
      transitionsByNodeId.set(tr.sourceButtonNodeId, {
        id: tr.id,
        action: tr.action,
        targetScreenId: tr.targetScreenId,
        targetScreenName: targetScreen?.name,
        targetAlternativeId: tr.targetAlternativeId ?? null,
        targetAlternativeName: targetAlt?.name,
        label: tr.label,
      });
    }
  }

  // Build CSS rules & HTML tree
  const cssLines: string[] = [
    `/* Exported by Unity UI Studio CLI (uistudio-web-v1) */`,
    `/* Screen: ${screen.name} (${screen.kind}) | Logical Canvas: ${metrics.canvasWidth}x${metrics.canvasHeight} */`,
    `* { box-sizing: border-box; }`,
    `html, body { margin: 0; padding: 0; background: #0b0e14; font-family: Inter, system-ui, -apple-system, sans-serif; }`,
    `.uistudio-stage { min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px; }`,
    `[data-uistudio-root] { position: relative; width: ${metrics.canvasWidth}px; height: ${metrics.canvasHeight}px; overflow: hidden; background: ${screen.kind === 'popup' ? 'transparent' : '#0f1219'}; }`,
  ];

  // @font-face declarations
  for (const [fontId, url] of resolvedFontUrls.entries()) {
    const fn = opts.project.assets.fonts[fontId];
    if (!fn) continue;
    cssLines.push(
      `@font-face { font-family: "${fn.familyName}"; src: url("${url}"); }`
    );
  }

  if (screen.kind === 'popup' && screen.popupOptions?.backdropColor) {
    cssLines.push(
      `.uistudio-backdrop { position: absolute; inset: 0; background: ${rgbaToCss(screen.popupOptions.backdropColor)}; pointer-events: none; }`
    );
  }

  const preservedNodes: WebExportMeta['preservedNodes'] = {};
  for (const [nid, rawNode] of Object.entries(target.nodes)) {
    if (rawNode.unityPreservedData || rawNode.prefabInstance || rawNode.sourcePrefabNodeId) {
      preservedNodes[nid] = {
        ...(rawNode.unityPreservedData
          ? { unityPreservedData: rawNode.unityPreservedData }
          : {}),
        ...(rawNode.prefabInstance ? { prefabInstance: rawNode.prefabInstance } : {}),
        ...(rawNode.sourcePrefabNodeId
          ? { sourcePrefabNodeId: rawNode.sourcePrefabNodeId }
          : {}),
      };
    }
  }

  let classCounter = 0;

  const renderNodeHtml = (
    nodeId: string,
    parentIsLayoutGroup: boolean,
    indent: string
  ): string => {
    const node = expanded.nodes[nodeId];
    const rect: ComputedRect | undefined = layout[nodeId];
    if (!node || !rect) return '';

    const isRoot = nodeId === target.rootNodeId;
    const cls = `ui-n${++classCounter}`;

    const img = node.components.find(
      (c): c is ImageComponent => c.type === 'Image' && c.enabled
    );
    const txt = node.components.find(
      (c): c is TmpTextComponent => c.type === 'TMP_Text' && c.enabled
    );
    const btn = node.components.find(
      (c): c is ButtonComponent => c.type === 'Button' && c.enabled
    );
    const toggle = node.components.find(
      (c): c is ToggleComponent => c.type === 'Toggle' && c.enabled
    );
    const slider = node.components.find(
      (c): c is SliderComponent => c.type === 'Slider' && c.enabled
    );
    const input = node.components.find(
      (c): c is TmpInputFieldComponent => c.type === 'TMP_InputField' && c.enabled
    );
    const dropdown = node.components.find(
      (c): c is TmpDropdownComponent => c.type === 'TMP_Dropdown' && c.enabled
    );
    const scroll = node.components.find(
      (c): c is ScrollRectComponent => c.type === 'ScrollRect' && c.enabled
    );
    const hlg = node.components.find(
      (c): c is HorizontalLayoutGroupComponent =>
        c.type === 'HorizontalLayoutGroup' && c.enabled
    );
    const vlg = node.components.find(
      (c): c is VerticalLayoutGroupComponent =>
        c.type === 'VerticalLayoutGroup' && c.enabled
    );
    const glg = node.components.find(
      (c): c is GridLayoutGroupComponent =>
        c.type === 'GridLayoutGroup' && c.enabled
    );
    const le = node.components.find(
      (c): c is LayoutElementComponent => c.type === 'LayoutElement' && c.enabled
    );
    const cg = node.components.find(
      (c): c is CanvasGroupComponent => c.type === 'CanvasGroup' && c.enabled
    );
    const rectMask = node.components.find(
      (c): c is RectMask2DComponent => c.type === 'RectMask2D' && c.enabled
    );
    const mask = node.components.find(
      (c): c is MaskComponent => c.type === 'Mask' && c.enabled
    );

    const hasLayoutGroup = Boolean(hlg || vlg || glg);
    const styles: string[] = [];

    if (!node.active) {
      styles.push('display: none');
    }

    if (!isRoot) {
      if (parentIsLayoutGroup && !(le && le.ignoreLayout)) {
        styles.push('position: relative');
        if (le) {
          if (le.minWidth >= 0) styles.push(`min-width: ${le.minWidth}px`);
          if (le.minHeight >= 0) styles.push(`min-height: ${le.minHeight}px`);
          if (le.preferredWidth >= 0) styles.push(`width: ${le.preferredWidth}px`);
          else styles.push(`width: ${Math.round(rect.cssInParent.width * 100) / 100}px`);
          if (le.preferredHeight >= 0) styles.push(`height: ${le.preferredHeight}px`);
          else styles.push(`height: ${Math.round(rect.cssInParent.height * 100) / 100}px`);
          if (le.flexibleWidth > 0) styles.push(`flex-grow: ${le.flexibleWidth}`);
          else if (le.flexibleHeight > 0) styles.push(`flex-grow: ${le.flexibleHeight}`);
        } else {
          styles.push(`width: ${Math.round(rect.cssInParent.width * 100) / 100}px`);
          styles.push(`height: ${Math.round(rect.cssInParent.height * 100) / 100}px`);
        }
        styles.push('flex-shrink: 0');
      } else {
        styles.push('position: absolute');
        styles.push(`left: ${Math.round(rect.cssInParent.left * 100) / 100}px`);
        styles.push(`top: ${Math.round(rect.cssInParent.top * 100) / 100}px`);
        styles.push(`width: ${Math.round(rect.cssInParent.width * 100) / 100}px`);
        styles.push(`height: ${Math.round(rect.cssInParent.height * 100) / 100}px`);
      }
    }

    // Layout groups -> real CSS Flexbox / Grid
    if (hlg || vlg) {
      const lg = (hlg ?? vlg)!;
      const dir = hlg ? 'row' : 'column';
      const flexDir = lg.reverseArrangement ? `${dir}-reverse` : dir;
      const align = textAnchorToFlex(lg.childAlignment, dir);
      styles.push('display: flex');
      styles.push(`flex-direction: ${flexDir}`);
      styles.push(`gap: ${lg.spacing}px`);
      styles.push(
        `padding: ${lg.padding.top}px ${lg.padding.right}px ${lg.padding.bottom}px ${lg.padding.left}px`
      );
      styles.push(`justify-content: ${align.justifyContent}`);
      styles.push(`align-items: ${align.alignItems}`);
    } else if (glg) {
      styles.push('display: grid');
      if (glg.constraint === 'FixedColumnCount') {
        styles.push(
          `grid-template-columns: repeat(${glg.constraintCount}, ${glg.cellSize.x}px)`
        );
      } else {
        styles.push(
          `grid-template-columns: repeat(auto-fill, ${glg.cellSize.x}px)`
        );
      }
      styles.push(`grid-auto-rows: ${glg.cellSize.y}px`);
      styles.push(`column-gap: ${glg.spacing.x}px`);
      styles.push(`row-gap: ${glg.spacing.y}px`);
      styles.push(
        `padding: ${glg.padding.top}px ${glg.padding.right}px ${glg.padding.bottom}px ${glg.padding.left}px`
      );
    }

    // Image background or sprite
    if (img) {
      const spriteUrl = img.spriteId ? resolvedSpriteUrls.get(img.spriteId) : null;
      if (spriteUrl) {
        styles.push(`background-image: url("${spriteUrl}")`);
        styles.push(`background-size: ${img.preserveAspect ? 'contain' : '100% 100%'}`);
        styles.push('background-repeat: no-repeat');
        styles.push('background-position: center');
      } else {
        styles.push(`background-color: ${rgbaToCss(img.color)}`);
      }
    }

    // TMP_Text styling
    if (txt) {
      const fontAsset = txt.fontId ? opts.project.assets.fonts[txt.fontId] : null;
      if (!hasLayoutGroup) {
        styles.push('display: flex');
        styles.push(
          `align-items: ${
            txt.verticalAlignment === 'Top'
              ? 'flex-start'
              : txt.verticalAlignment === 'Bottom'
                ? 'flex-end'
                : 'center'
          }`
        );
        styles.push(
          `justify-content: ${
            txt.horizontalAlignment === 'Left'
              ? 'flex-start'
              : txt.horizontalAlignment === 'Right'
                ? 'flex-end'
                : 'center'
          }`
        );
      }
      styles.push(
        `text-align: ${
          txt.horizontalAlignment === 'Left'
            ? 'left'
            : txt.horizontalAlignment === 'Right'
              ? 'right'
              : txt.horizontalAlignment === 'Justified'
                ? 'justify'
                : 'center'
        }`
      );
      styles.push(`color: ${rgbaToCss(txt.color)}`);
      styles.push(`font-size: ${txt.fontSize}px`);
      if (fontAsset) styles.push(`font-family: "${fontAsset.familyName}", sans-serif`);
      if (txt.fontStyle.bold) styles.push('font-weight: 700');
      if (txt.fontStyle.italic) styles.push('font-style: italic');
      const decs: string[] = [];
      if (txt.fontStyle.underline) decs.push('underline');
      if (txt.fontStyle.strikethrough) decs.push('line-through');
      if (decs.length > 0) styles.push(`text-decoration: ${decs.join(' ')}`);
      if (txt.fontStyle.upperCase) styles.push('text-transform: uppercase');
      else if (txt.fontStyle.lowerCase) styles.push('text-transform: lowercase');
      if (!txt.wordWrapping) styles.push('white-space: nowrap');
      if (txt.overflowMode === 'Ellipsis') {
        styles.push('overflow: hidden');
        styles.push('text-overflow: ellipsis');
      }
      if (txt.characterSpacing !== 0) {
        styles.push(`letter-spacing: ${txt.characterSpacing}px`);
      }
    }

    if (cg && cg.alpha < 0.999) {
      styles.push(`opacity: ${cg.alpha}`);
    }
    if (rectMask || mask) {
      styles.push('overflow: hidden');
    } else if (scroll) {
      styles.push(
        `overflow-x: ${scroll.horizontal ? 'auto' : 'hidden'}; overflow-y: ${scroll.vertical ? 'auto' : 'hidden'}`
      );
    }

    const rt = node.rectTransform;
    if (
      Math.abs(rt.rotationZ) > 0.001 ||
      Math.abs(rt.scale.x - 1) > 0.001 ||
      Math.abs(rt.scale.y - 1) > 0.001
    ) {
      styles.push(
        `transform-origin: ${rt.pivot.x * 100}% ${(1 - rt.pivot.y) * 100}%`
      );
      styles.push(
        `transform: rotate(${-rt.rotationZ}deg) scale(${rt.scale.x}, ${rt.scale.y})`
      );
    }

    if (btn) {
      styles.push('border: none');
      styles.push('cursor: pointer');
    }

    if (styles.length > 0) {
      cssLines.push(`.${cls} { ${styles.join('; ')}; }`);
    }

    // Choose semantic HTML tag
    const tag = btn ? 'button' : 'div';
    const attrs: string[] = [
      `class="${cls}"`,
      `data-uistudio-id="${escapeAttr(node.id)}"`,
      `data-name="${escapeAttr(node.name)}"`,
    ];
    if (isRoot) {
      attrs.push('data-uistudio-root="1"');
      attrs.push(`data-canvas-width="${metrics.canvasWidth}"`);
      attrs.push(`data-canvas-height="${metrics.canvasHeight}"`);
      attrs.push(`data-screen-kind="${screen.kind}"`);
    }
    const anchorPreset = detectAnchorPresetId(rt);
    if (anchorPreset && !isRoot) {
      attrs.push(`data-anchor="${anchorPreset}"`);
    }
    if (img?.spriteId) {
      attrs.push(`data-sprite="${escapeAttr(img.spriteId)}"`);
      attrs.push(`data-image-type="${img.imageType}"`);
      if (img.color && rgbaToHex(img.color) !== '#FFFFFF') {
        attrs.push(`data-tint="${rgbaToHex(img.color, true)}"`);
      }
    }
    if (txt?.fontId) {
      attrs.push(`data-font="${escapeAttr(txt.fontId)}"`);
    }
    if (btn) {
      attrs.push('type="button"');
      attrs.push('data-uistudio-widget="Button"');
      const tr = transitionsByNodeId.get(node.id);
      if (tr) {
        const targetScreenStr = tr.targetScreenName ?? tr.targetScreenId ?? '';
        const targetAltStr =
          tr.targetAlternativeName ?? tr.targetAlternativeId ?? '';
        const targetStr = targetScreenStr
          ? targetAltStr
            ? `${targetScreenStr}@${targetAltStr}`
            : targetScreenStr
          : '';
        attrs.push(
          `data-transition="${escapeAttr(targetStr ? `${tr.action}:${targetStr}` : tr.action)}"`
        );
      }
    } else if (toggle) {
      attrs.push('data-uistudio-widget="Toggle"');
    } else if (slider) {
      attrs.push('data-uistudio-widget="Slider"');
    } else if (input) {
      attrs.push('data-uistudio-widget="TMP_InputField"');
    } else if (dropdown) {
      attrs.push('data-uistudio-widget="TMP_Dropdown"');
    } else if (scroll) {
      attrs.push('data-uistudio-widget="ScrollRect"');
    }

    const innerParts: string[] = [];
    if (txt) {
      innerParts.push(tmpRichTextToHtml(txt.text));
    }
    for (const cid of node.childrenIds) {
      const childHtml = renderNodeHtml(cid, hasLayoutGroup, indent + '  ');
      if (childHtml) innerParts.push(childHtml);
    }

    if (innerParts.length === 0) {
      return `${indent}<${tag} ${attrs.join(' ')}></${tag}>`;
    }
    if (txt && node.childrenIds.length === 0) {
      return `${indent}<${tag} ${attrs.join(' ')}>${innerParts[0]}</${tag}>`;
    }
    return `${indent}<${tag} ${attrs.join(' ')}>\n${innerParts.join('\n')}\n${indent}</${tag}>`;
  };

  const rootHtml = renderNodeHtml(target.rootNodeId, false, '      ');

  const meta: WebExportMeta = {
    format: 'uistudio-web-v1',
    exportedAt: new Date().toISOString(),
    projectId: opts.project.id,
    projectName: opts.project.name,
    screenId: screen.id,
    screenName: screen.name,
    featureId: screen.featureId,
    featureName: opts.project.features[screen.featureId]?.name ?? screen.featureId,
    kind: screen.kind,
    alternativeId: target.alternative?.id ?? null,
    canvasWidth: metrics.canvasWidth,
    canvasHeight: metrics.canvasHeight,
    ...(screen.popupOptions ? { popupOptions: screen.popupOptions } : {}),
    ...(screen.unityPrefabLink ? { unityPrefabLink: screen.unityPrefabLink } : {}),
    preservedNodes,
    transitions: Object.fromEntries(transitionsByNodeId.entries()),
    availableSprites: Object.values(opts.project.assets.sprites).map((s) => ({
      id: s.id,
      name: s.name,
      width: s.width,
      height: s.height,
      hasNineSlice:
        s.border.left > 0 ||
        s.border.right > 0 ||
        s.border.top > 0 ||
        s.border.bottom > 0,
    })),
    availableFonts: Object.values(opts.project.assets.fonts).map((f) => ({
      id: f.id,
      name: f.name,
      familyName: f.familyName,
    })),
  };

  const backdropDiv =
    screen.kind === 'popup' &&
    opts.includeBackdrop !== false &&
    screen.popupOptions?.backdropColor
      ? `      <div class="uistudio-backdrop" data-uistudio-ignore="1"></div>\n`
      : '';

  const cssContent = cssLines.join('\n') + '\n';
  const metaJson = JSON.stringify(meta, null, 2);

  if (isSingleFile) {
    const htmlPath = path.resolve(opts.singleFile!);
    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(screen.name)} — Unity UI Studio Web Export</title>
  <style>
${cssContent}  </style>
  <script type="application/json" id="uistudio-meta">
${metaJson}
  </script>
</head>
<body>
  <div class="uistudio-stage">
    <div style="position:relative;width:${metrics.canvasWidth}px;height:${metrics.canvasHeight}px;">
${backdropDiv}${rootHtml}
    </div>
  </div>
</body>
</html>
`;
    await fs.writeFile(htmlPath, html, 'utf8');
    return {
      htmlPath,
      copiedAssets,
      nodeCount: Object.keys(expanded.nodes).length,
      canvasWidth: metrics.canvasWidth,
      canvasHeight: metrics.canvasHeight,
    };
  }

  const htmlPath = path.join(baseOutDir, 'index.html');
  const cssPath = path.join(baseOutDir, 'styles.css');
  const metaPath = path.join(baseOutDir, 'uistudio.meta.json');

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(screen.name)} — Unity UI Studio Web Export</title>
  <link rel="stylesheet" href="./styles.css" />
</head>
<body>
  <div class="uistudio-stage">
    <div style="position:relative;width:${metrics.canvasWidth}px;height:${metrics.canvasHeight}px;">
${backdropDiv}${rootHtml}
    </div>
  </div>
</body>
</html>
`;

  await Promise.all([
    fs.writeFile(htmlPath, html, 'utf8'),
    fs.writeFile(cssPath, cssContent, 'utf8'),
    fs.writeFile(metaPath, metaJson + '\n', 'utf8'),
  ]);

  return {
    htmlPath,
    cssPath,
    metaPath,
    copiedAssets,
    nodeCount: Object.keys(expanded.nodes).length,
    canvasWidth: metrics.canvasWidth,
    canvasHeight: metrics.canvasHeight,
  };
}

export function generateWebStarterTemplate(
  project: UIStudioProject,
  opts?: { kind?: 'screen' | 'popup'; name?: string }
): string {
  const kind = opts?.kind ?? 'screen';
  const name = opts?.name ?? (kind === 'popup' ? 'NewPopup' : 'NewScreen');
  const w = project.canvasConfig.referenceResolution.x;
  const h = project.canvasConfig.referenceResolution.y;
  const spritesList = Object.values(project.assets.sprites)
    .slice(0, 20)
    .map((s) => `${s.name} [${s.id}] (${s.width}x${s.height})`)
    .join('\n   *   ');
  const fontsList = Object.values(project.assets.fonts)
    .slice(0, 10)
    .map((f) => `${f.familyName} [${f.id}]`)
    .join(', ');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(name)} — Unity UI Studio Starter</title>
  <!--
   * uGUI-Safe HTML/CSS Authoring Guide (uistudio web import):
   * - Canvas size: ${w}x${h} (matches project.canvasConfig.referenceResolution)
   * - Use data-name="GameObjectName" for clean Unity hierarchy names.
   * - Use data-anchor="top-stretch|middle-center|bottom-stretch|stretch-full|..." (or let --infer-anchors infer automatically).
   * - Linear display:flex (row/column, no wrap) converts directly to HorizontalLayoutGroup / VerticalLayoutGroup.
   * - Uniform display:grid converts directly to GridLayoutGroup.
   * - <button> auto-splits into Button(Image) + child Text (TMP) matching Unity's 1-Graphic rule.
   * - CSS border-radius / linear-gradient / box-shadow / <svg> are auto-rasterized into deduplicated 9-slice sprites under --css-visuals rasterize (default).
   * - Available project sprites:
   *   ${spritesList || '(none yet)'}
   * - Available project fonts: ${fontsList || '(system default)'}
   -->
  <style>
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #0b0e14; font-family: Inter, system-ui, sans-serif; }
    [data-uistudio-root] {
      position: relative;
      width: ${w}px;
      height: ${h}px;
      overflow: hidden;
      background: ${kind === 'popup' ? 'transparent' : '#0f172a'};
    }
    .panel {
      position: absolute;
      left: 50%;
      top: 50%;
      transform: translate(-50%, -50%);
      width: ${Math.min(860, Math.round(w * 0.82))}px;
      padding: 48px;
      display: flex;
      flex-direction: column;
      gap: 24px;
      align-items: stretch;
      background: #1e293b;
      border-radius: 28px;
      border: 2px solid #334155;
    }
    .title {
      color: #f8fafc;
      font-size: 48px;
      font-weight: 700;
      text-align: center;
    }
    .subtitle {
      color: #cbd5e1;
      font-size: 30px;
      text-align: center;
    }
    .cta {
      height: 96px;
      border: none;
      border-radius: 20px;
      background: #2563eb;
      color: #ffffff;
      font-size: 34px;
      font-weight: 700;
      cursor: pointer;
    }
  </style>
</head>
<body>
  <div data-uistudio-root="1" data-name="Canvas" data-screen-kind="${kind}">
    <div class="panel" data-name="Panel" data-anchor="middle-center">
      <div class="title" data-name="Title">${escapeHtml(name)}</div>
      <div class="subtitle" data-name="Subtitle">Edit this HTML/CSS and run <b>uistudio web import</b>.</div>
      <button class="cta" type="button" data-name="ConfirmButton" data-transition="${kind === 'popup' ? 'closePopup' : ''}">Continue</button>
    </div>
  </div>
</body>
</html>
`;
}
