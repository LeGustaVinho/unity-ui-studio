import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {
  AlternativeKind,
  ButtonComponent,
  CanvasComponent,
  CanvasGroupComponent,
  createDefaultComponent,
  createId,
  createNode,
  createScreenDocument,
  createStretchFullRectTransform,
  createWidgetSubtree,
  GraphicRaycasterComponent,
  GridLayoutGroupComponent,
  HorizontalLayoutGroupComponent,
  ImageComponent,
  LayoutElementComponent,
  MaskComponent,
  RectMask2DComponent,
  RectTransformData,
  ScreenDocument,
  ScreenKind,
  ScrollRectComponent,
  SliderComponent,
  TextAnchor,
  TmpDropdownComponent,
  TmpInputFieldComponent,
  TmpTextComponent,
  ToggleComponent,
  TransitionAction,
  UIComponent,
  UINode,
  UIStudioProject,
  VerticalLayoutGroupComponent,
} from '@unity-ui-studio/schema';
import { extractOverridesFromTrees } from '@unity-ui-studio/layout-engine';
import { parseColor } from '../core/color.js';
import { StudioBackend } from '../core/client.js';
import { preconditionError, validationError } from '../core/errors.js';
import {
  resolveDevicePresetRef,
  resolveFeatureRef,
  resolveScreenRef,
} from '../core/refs.js';
import { upsertTransitionOp } from '../ops/flowOps.js';
import { findAnchorPreset } from '../ops/nodeOps.js';
import { assertValidProject, cloneProject } from '../ops/projectOps.js';
import { HeadlessCdpBrowser } from '../render/cdpClient.js';
import { CssVisualRasterizer } from './cssRasterizer.js';
import {
  buildDomExtractorExpression,
  ExtractedDomNode,
  ExtractedDomSnapshot,
} from './domExtractorScript.js';
import type { WebExportMeta } from './webExporter.js';

export type CssVisualPolicy = 'rasterize' | 'strict' | 'approximate';

export interface WebCompatibilityIssue {
  severity: 'info' | 'warning' | 'error';
  category:
    | 'css-visual'
    | 'layout'
    | 'graphic-split'
    | 'font'
    | 'z-index'
    | 'prefab-safety'
    | 'external-asset';
  nodeName: string;
  message: string;
}

export interface WebImportOptions {
  project: UIStudioProject;
  backend: StudioBackend;
  htmlPath: string;
  screenRef?: string;
  merge?: boolean;
  featureRef?: string;
  name?: string;
  kind?: ScreenKind;
  asAlternative?: string;
  alternativeKind?: AlternativeKind;
  deviceRef?: string;
  cssVisuals?: CssVisualPolicy;
  inferAnchors?: boolean;
  allowExternal?: boolean;
  allowScripts?: boolean;
  dryRun?: boolean;
  browserPath?: string;
}

export interface WebImportResult {
  screen: ScreenDocument;
  alternativeId?: string;
  createdNodeCount: number;
  mergedPreservedNodes: number;
  rasterizedSprites: {
    generated: number;
    deduplicated: number;
    totalBytes: number;
  };
  compatibilityReport: {
    exactNodes: number;
    autoSplitNodes: number;
    rasterizedNodes: number;
    approximatedNodes: number;
    issues: WebCompatibilityIssue[];
  };
  diff?: {
    added: number;
    updated: number;
    removed: number;
  };
}

function mimeForStaticFile(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.htm': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.ttf': 'font/ttf',
    '.otf': 'font/otf',
    '.woff2': 'font/woff2',
  };
  return map[ext] ?? 'application/octet-stream';
}

function stripExecutableHtmlScripts(html: string): string {
  // Preserve <script type="application/json" id="uistudio-meta"> while stripping executable scripts
  return html.replace(
    /<script\b([^>]*)>[\s\S]*?<\/script>/gi,
    (full, attrs: string) => {
      if (/type\s*=\s*["']application\/json["']/i.test(attrs)) {
        return full;
      }
      return '';
    }
  );
}

async function startTempStaticServer(
  rootDir: string,
  opts: { allowScripts?: boolean } = {}
): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const resolvedRoot = path.resolve(rootDir);
  const server = http.createServer((req, res) => {
    const rawUrl = (req.url || '/').split('?')[0];
    const rel = decodeURIComponent(rawUrl).replace(/^\/+/, '');
    const target = path.resolve(resolvedRoot, rel);
    if (!target.startsWith(resolvedRoot)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    fs.readFile(target)
      .then((buf) => {
        const mime = mimeForStaticFile(target);
        const headers: Record<string, string> = { 'Content-Type': mime };
        if (mime.startsWith('text/html') && !opts.allowScripts) {
          headers['Content-Security-Policy'] = "script-src 'none'";
          const clean = stripExecutableHtmlScripts(buf.toString('utf8'));
          res.writeHead(200, headers);
          res.end(clean, 'utf8');
          return;
        }
        res.writeHead(200, headers);
        res.end(buf);
      })
      .catch(() => {
        res.writeHead(404);
        res.end('Not found');
      });
  });

  const port = await new Promise<number>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') resolve(addr.port);
      else reject(new Error('Failed to start temp static server'));
    });
  });

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((r) => server.close(() => r())),
  };
}

function hasVisibleAlpha(cssColor: string): boolean {
  if (!cssColor || cssColor === 'transparent') return false;
  try {
    return parseColor(cssColor).a > 0.004;
  } catch {
    return false;
  }
}

function mapFlexAlignmentToTextAnchor(
  direction: 'row' | 'column',
  justifyContent: string,
  alignItems: string
): TextAnchor {
  const horizCss = direction === 'row' ? justifyContent : alignItems;
  const vertCss = direction === 'row' ? alignItems : justifyContent;

  const hPart =
    horizCss.includes('end') || horizCss === 'right'
      ? 'Right'
      : horizCss === 'center'
        ? 'Center'
        : 'Left';
  const vPart =
    vertCss.includes('end') || vertCss === 'bottom'
      ? 'Lower'
      : vertCss === 'center'
        ? 'Middle'
        : 'Upper';

  return `${vPart}${hPart}` as TextAnchor;
}

/**
 * Converts CSS top-left rect inside a parent (parentW x parentH) into exact Unity
 * RectTransformData (Y-up) for a chosen anchorMin/anchorMax/pivot.
 */
function cssRectToUnityRectTransform(
  css: { x: number; y: number; width: number; height: number },
  parentW: number,
  parentH: number,
  anchorMin: { x: number; y: number },
  anchorMax: { x: number; y: number },
  pivot: { x: number; y: number },
  rotationDeg = 0,
  scale = { x: 1, y: 1 }
): RectTransformData {
  const w = Math.max(0, css.width);
  const h = Math.max(0, css.height);
  const left = css.x;
  const top = css.y;
  const bottomYUp = parentH - (top + h);
  const rightYUp = left + w;
  const topYUp = parentH - top;

  const anchorLeft = anchorMin.x * parentW;
  const anchorRight = anchorMax.x * parentW;
  const anchorBottom = anchorMin.y * parentH;
  const anchorTop = anchorMax.y * parentH;

  const offsetMinX = left - anchorLeft;
  const offsetMaxX = rightYUp - anchorRight;
  const offsetMinY = bottomYUp - anchorBottom;
  const offsetMaxY = topYUp - anchorTop;

  const sizeDeltaX = offsetMaxX - offsetMinX;
  const sizeDeltaY = offsetMaxY - offsetMinY;
  const anchoredPosX = offsetMinX + sizeDeltaX * pivot.x;
  const anchoredPosY = offsetMinY + sizeDeltaY * pivot.y;

  const r = (n: number) => Math.round(n * 100) / 100;
  return {
    anchorMin: { x: anchorMin.x, y: anchorMin.y },
    anchorMax: { x: anchorMax.x, y: anchorMax.y },
    anchoredPosition: { x: r(anchoredPosX), y: r(anchoredPosY) },
    sizeDelta: { x: r(sizeDeltaX), y: r(sizeDeltaY) },
    pivot: { x: pivot.x, y: pivot.y },
    rotationZ: Math.abs(rotationDeg) < 0.05 ? 0 : r(-rotationDeg),
    scale: { x: scale.x, y: scale.y },
  };
}

function inferAnchorsFromTwoViewports(
  base: ExtractedDomNode,
  wide: ExtractedDomNode | undefined,
  baseParentW: number,
  baseParentH: number,
  wideParentW: number,
  wideParentH: number
): { anchorMin: { x: number; y: number }; anchorMax: { x: number; y: number }; pivot: { x: number; y: number } } {
  const fallback = {
    anchorMin: { x: 0, y: 1 },
    anchorMax: { x: 0, y: 1 },
    pivot: { x: 0.5, y: 0.5 },
  };

  if (!wide) return fallback;
  const dPW = wideParentW - baseParentW;
  const dPH = wideParentH - baseParentH;

  let minX = 0;
  let maxX = 0;
  if (Math.abs(dPW) > 20) {
    const dLeft = wide.parentRect.x - base.parentRect.x;
    const dWidth = wide.parentRect.width - base.parentRect.width;
    const leftRatio = dLeft / dPW;
    const widthRatio = dWidth / dPW;
    if (widthRatio > 0.75 && Math.abs(leftRatio) < 0.25) {
      minX = 0;
      maxX = 1;
    } else if (leftRatio > 0.75) {
      minX = 1;
      maxX = 1;
    } else if (leftRatio > 0.3 && leftRatio < 0.7) {
      minX = 0.5;
      maxX = 0.5;
    } else {
      minX = 0;
      maxX = 0;
    }
  }

  // Note: CSS top grows downward; Unity Y grows upward (1 = top, 0 = bottom)
  let minY = 1;
  let maxY = 1;
  if (Math.abs(dPH) > 20) {
    const dTop = wide.parentRect.y - base.parentRect.y;
    const dHeight = wide.parentRect.height - base.parentRect.height;
    const topRatio = dTop / dPH;
    const heightRatio = dHeight / dPH;
    if (heightRatio > 0.75 && Math.abs(topRatio) < 0.25) {
      minY = 0;
      maxY = 1;
    } else if (topRatio > 0.75) {
      minY = 0;
      maxY = 0;
    } else if (topRatio > 0.3 && topRatio < 0.7) {
      minY = 0.5;
      maxY = 0.5;
    } else {
      minY = 1;
      maxY = 1;
    }
  }

  return {
    anchorMin: { x: minX, y: minY },
    anchorMax: { x: maxX, y: maxY },
    pivot: { x: 0.5, y: 0.5 },
  };
}

function indexExtractedByPath(
  root: ExtractedDomNode
): Map<string, ExtractedDomNode> {
  const map = new Map<string, ExtractedDomNode>();
  const walk = (n: ExtractedDomNode, key: string) => {
    map.set(key, n);
    n.children.forEach((c, idx) => walk(c, `${key}/${idx}:${c.tagName}`));
  };
  walk(root, 'root');
  return map;
}

function makeDefaultName(node: ExtractedDomNode, index: number): string {
  if (node.nameHint) return node.nameHint.trim();
  if (node.tagName === 'button') return `Button_${index + 1}`;
  if (node.tagName === 'img') return `Image_${index + 1}`;
  if (node.tagName === 'input') return `Input_${index + 1}`;
  if (node.tagName === 'select') return `Dropdown_${index + 1}`;
  if (node.tmpRichText) return `Text_${index + 1}`;
  return `Node_${index + 1}`;
}

export async function importWebToStudio(
  opts: WebImportOptions
): Promise<WebImportResult> {
  const htmlAbsPath = path.resolve(opts.htmlPath);
  if (!fsSync.existsSync(htmlAbsPath)) {
    throw validationError(`HTML file not found: ${htmlAbsPath}`);
  }

  const htmlDir = path.dirname(htmlAbsPath);
  const htmlFileName = path.basename(htmlAbsPath);
  const cssVisualPolicy: CssVisualPolicy = opts.cssVisuals ?? 'rasterize';
  const inferAnchors = opts.inferAnchors !== false;

  // Load sidecar uistudio.meta.json if present alongside the HTML file
  let sidecarMeta: WebExportMeta | null = null;
  const sidecarPath = path.join(htmlDir, 'uistudio.meta.json');
  if (fsSync.existsSync(sidecarPath)) {
    try {
      sidecarMeta = JSON.parse(
        await fs.readFile(sidecarPath, 'utf8')
      ) as WebExportMeta;
    } catch {
      // ignore malformed sidecar
    }
  }

  const device = resolveDevicePresetRef(opts.project, opts.deviceRef);
  const baseW =
    opts.deviceRef
      ? device.width
      : sidecarMeta?.canvasWidth ?? opts.project.canvasConfig.referenceResolution.x;
  const baseH =
    opts.deviceRef
      ? device.height
      : sidecarMeta?.canvasHeight ?? opts.project.canvasConfig.referenceResolution.y;

  const staticHost = await startTempStaticServer(htmlDir, {
    allowScripts: opts.allowScripts,
  });
  const browser = await HeadlessCdpBrowser.launch({
    browserPath: opts.browserPath,
  });

  const issues: WebCompatibilityIssue[] = [];
  let exactNodes = 0;
  let autoSplitNodes = 0;
  let rasterizedNodes = 0;
  let approximatedNodes = 0;

  const rasterizer = new CssVisualRasterizer();

  try {
    const session = await browser.createPageSession();
    let disableSandbox: (() => Promise<void>) | null = null;
    if (!opts.allowExternal) {
      disableSandbox = await session.enableLocalhostSandbox();
    }

    await session.setViewport(baseW, baseH, 1);
    const pageUrl = `${staticHost.baseUrl}/${encodeURIComponent(htmlFileName)}`;
    await session.navigate(pageUrl, 20000);

    // Wait for fonts & images
    await session.evaluate(`(async () => {
      if (document.fonts) await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 2500))]);
      const imgs = Array.from(document.querySelectorAll('img'));
      await Promise.all(imgs.map(img => img.complete ? Promise.resolve() : new Promise(r => {
        img.addEventListener('load', r, { once: true });
        img.addEventListener('error', r, { once: true });
        setTimeout(r, 3000);
      })));
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    })()`);

    const primarySnap = await session.evaluate<ExtractedDomSnapshot>(
      buildDomExtractorExpression()
    );

    if (!sidecarMeta && primarySnap.embeddedMetaJson) {
      try {
        sidecarMeta = JSON.parse(primarySnap.embeddedMetaJson) as WebExportMeta;
      } catch {
        // ignore
      }
    }

    // Optional second viewport pass for smart anchor inference (+200px W/H)
    let wideIndex = new Map<string, ExtractedDomNode>();
    let wideRootW = baseW;
    let wideRootH = baseH;
    if (inferAnchors) {
      await session.setViewport(baseW + 200, baseH + 200, 1);
      // Temporarily allow root to expand if it matches viewport or has responsive CSS
      await session.evaluate(`(() => {
        const root = document.querySelector('[data-uistudio-root]');
        if (root && root.style.width === '') {
          // If fixed pixel width via stylesheet equals baseW, temporarily widen to probe child anchors
          const cs = getComputedStyle(root);
          if (Math.abs(parseFloat(cs.width) - ${baseW}) < 2 && Math.abs(parseFloat(cs.height) - ${baseH}) < 2) {
            root.setAttribute('data-uistudio-orig-style', root.getAttribute('style') || '');
            root.style.width = '${baseW + 200}px';
            root.style.height = '${baseH + 200}px';
          }
        }
      })()`);
      await session.evaluate(
        'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))'
      );
      const wideSnap = await session.evaluate<ExtractedDomSnapshot>(
        buildDomExtractorExpression()
      );
      wideIndex = indexExtractedByPath(wideSnap.root);
      wideRootW = wideSnap.rootWidth;
      wideRootH = wideSnap.rootHeight;

      // Restore base viewport before any CSS visual rasterization!
      await session.evaluate(`(() => {
        const root = document.querySelector('[data-uistudio-root]');
        if (root && root.hasAttribute('data-uistudio-orig-style')) {
          root.setAttribute('style', root.getAttribute('data-uistudio-orig-style') || '');
          root.removeAttribute('data-uistudio-orig-style');
        }
      })()`);
      await session.setViewport(baseW, baseH, 1);
      await session.evaluate(
        'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))'
      );
      // Re-tag data-uistudio-extract-id deterministically on primary viewport
      await session.evaluate(buildDomExtractorExpression());
    }

    // Resolve destination screen (merge into existing OR create new)
    const existingScreen = opts.screenRef
      ? resolveScreenRef(opts.project, opts.screenRef)
      : opts.merge && sidecarMeta?.screenId && opts.project.screens[sidecarMeta.screenId]
        ? opts.project.screens[sidecarMeta.screenId]
        : null;

    const screenKind: ScreenKind =
      opts.kind ??
      existingScreen?.kind ??
      (primarySnap.screenKindHint === 'popup' ? 'popup' : sidecarMeta?.kind) ??
      'screen';

    let targetScreen: ScreenDocument;
    if (existingScreen && (opts.merge || opts.asAlternative)) {
      targetScreen = existingScreen;
    } else {
      const featureRef =
        opts.featureRef ??
        sidecarMeta?.featureId ??
        opts.project.featureOrder[0] ??
        Object.keys(opts.project.features)[0];
      if (!featureRef) {
        throw validationError('Project has no features. Create a feature first.');
      }
      const feat = resolveFeatureRef(opts.project, featureRef);
      const scrName =
        opts.name?.trim() ||
        sidecarMeta?.screenName ||
        path.basename(htmlAbsPath, path.extname(htmlAbsPath));
      targetScreen = createScreenDocument(
        feat.id,
        scrName,
        screenKind
      );
      if (screenKind === 'popup' && targetScreen.popupOptions) {
        targetScreen.popupOptions.previewBackdropScreenId = feat.entryScreenId;
      }
      if (existingScreen && !opts.merge) {
        targetScreen.id = existingScreen.id;
        targetScreen.flowPosition = existingScreen.flowPosition;
      } else {
        targetScreen.flowPosition = {
          x: 120 + (feat.screenIds.length % 4) * 340,
          y: 120 + Math.floor(feat.screenIds.length / 4) * 280,
        };
      }
      opts.project.screens[targetScreen.id] = targetScreen;
      if (!feat.screenIds.includes(targetScreen.id)) {
        feat.screenIds.push(targetScreen.id);
      }
      if (!feat.entryScreenId && screenKind === 'screen') {
        feat.entryScreenId = targetScreen.id;
      }
    }

    const prevNodes = existingScreen ? cloneProject(existingScreen.nodes) : {};
    const newNodes: Record<string, UINode> = {};
    const resolvedAltKind: AlternativeKind =
      opts.alternativeKind ?? (opts.merge ? 'visual' : 'standalone');
    const isLinkedAltImport = Boolean(
      opts.asAlternative &&
        existingScreen &&
        (resolvedAltKind === 'state' || resolvedAltKind === 'visual')
    );
    const shouldReconcileBaseIds = Boolean(
      existingScreen && (opts.merge || isLinkedAltImport)
    );
    const rootNodeId =
      shouldReconcileBaseIds && (!opts.asAlternative || isLinkedAltImport)
        ? existingScreen!.rootNodeId
        : createId('root');

    const rootNode = createNode(
      primarySnap.root.nameHint || (screenKind === 'popup' ? 'PopupRoot' : 'Canvas'),
      null,
      createStretchFullRectTransform(),
      [],
      rootNodeId
    );
    if (existingScreen?.nodes[rootNodeId]?.unityPreservedData) {
      rootNode.unityPreservedData = cloneProject(
        existingScreen.nodes[rootNodeId].unityPreservedData
      );
    }
    // Preserve root solid background if screen has one
    if (
      screenKind === 'screen' &&
      hasVisibleAlpha(primarySnap.root.style.backgroundColor)
    ) {
      const bgImg = createDefaultComponent('Image') as ImageComponent;
      bgImg.color = parseColor(primarySnap.root.style.backgroundColor);
      rootNode.components.push(bgImg);
    }
    newNodes[rootNodeId] = rootNode;

    let mergedPreservedNodes = 0;
    const pendingTransitions: { nodeId: string; raw: string }[] = [];

    const matchProjectFont = (cssFontFamily: string, hint: string | null): string | null => {
      const fonts = Object.values(opts.project.assets.fonts);
      if (hint) {
        const byHint = fonts.find(
          (f) => f.id === hint || f.name.toLowerCase() === hint.toLowerCase()
        );
        if (byHint) return byHint.id;
      }
      const families = cssFontFamily
        .split(',')
        .map((s) => s.replace(/['"]/g, '').trim().toLowerCase());
      for (const fam of families) {
        const hit = fonts.find(
          (f) =>
            f.familyName.toLowerCase() === fam || f.name.toLowerCase() === fam
        );
        if (hit) return hit.id;
      }
      return null;
    };

    const resolveOrUploadLocalImage = async (
      src: string,
      spriteHint: string | null
    ): Promise<string | null> => {
      if (spriteHint && opts.project.assets.sprites[spriteHint]) {
        return spriteHint;
      }
      if (spriteHint) {
        const byName = Object.values(opts.project.assets.sprites).find(
          (s) => s.name.toLowerCase() === spriteHint.toLowerCase()
        );
        if (byName) return byName.id;
      }

      const trimmed = src.trim();
      if (!trimmed) return null;

      if (trimmed.startsWith('data:image/')) {
        const m = /^data:image\/([a-zA-Z0-9+]+);base64,(.+)$/.exec(trimmed);
        if (m && !opts.dryRun) {
          const buf = Buffer.from(m[2], 'base64');
          const sp = await opts.backend.uploadLocalSprite(
            opts.project.id,
            `web_inline_${Date.now()}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`,
            buf
          );
          opts.project.assets.sprites[sp.id] = sp;
          return sp.id;
        }
        return null;
      }

      if (/^https?:\/\//i.test(trimmed)) {
        issues.push({
          severity: 'warning',
          category: 'external-asset',
          nodeName: trimmed,
          message: `External image URL "${trimmed}" cannot be bundled automatically for Unity.`,
        });
        return null;
      }

      const cleanRel = trimmed.replace(/^url\(["']?|["']?\)$/g, '');
      const localPath = path.resolve(htmlDir, cleanRel);
      if (fsSync.existsSync(localPath)) {
        if (opts.dryRun) return null;
        const buf = await fs.readFile(localPath);
        const sp = await opts.backend.uploadLocalSprite(
          opts.project.id,
          path.basename(localPath),
          buf
        );
        opts.project.assets.sprites[sp.id] = sp;
        return sp.id;
      }
      return null;
    };

    const buildTextComponent = (dom: ExtractedDomNode): TmpTextComponent => {
      const txt = createDefaultComponent('TMP_Text') as TmpTextComponent;
      txt.text = dom.tmpRichText ?? dom.plainText ?? '';
      txt.fontSize = Math.max(8, Math.round(dom.style.fontSize));
      txt.color = parseColor(dom.style.color);
      txt.fontId = matchProjectFont(dom.style.fontFamily, dom.fontHint);
      txt.fontStyle.bold = dom.style.fontWeight >= 600;
      txt.fontStyle.italic = dom.style.fontStyle === 'italic' || dom.style.fontStyle === 'oblique';
      txt.fontStyle.underline = dom.style.textDecoration.includes('underline');
      txt.fontStyle.strikethrough = dom.style.textDecoration.includes('line-through');
      txt.fontStyle.upperCase = dom.style.textTransform === 'uppercase';
      txt.fontStyle.lowerCase = dom.style.textTransform === 'lowercase';
      const isFlexBox =
        dom.style.display === 'flex' || dom.style.display === 'inline-flex';
      const isFlexCol = dom.style.flexDirection.startsWith('column');
      const flexHoriz = isFlexBox
        ? isFlexCol
          ? dom.style.alignItems
          : dom.style.justifyContent
        : '';
      const flexVert = isFlexBox
        ? isFlexCol
          ? dom.style.justifyContent
          : dom.style.alignItems
        : '';

      if (dom.style.textAlign === 'center') {
        txt.horizontalAlignment = 'Center';
      } else if (dom.style.textAlign === 'right' || dom.style.textAlign === 'end') {
        txt.horizontalAlignment = 'Right';
      } else if (dom.style.textAlign === 'justify') {
        txt.horizontalAlignment = 'Justified';
      } else if (isFlexBox && flexHoriz === 'center') {
        txt.horizontalAlignment = 'Center';
      } else if (isFlexBox && (flexHoriz === 'flex-end' || flexHoriz === 'end')) {
        txt.horizontalAlignment = 'Right';
      } else if (dom.style.textAlign === 'left' || dom.style.textAlign === 'start') {
        txt.horizontalAlignment = 'Left';
      } else {
        txt.horizontalAlignment = 'Center';
      }

      txt.verticalAlignment =
        flexVert === 'flex-start' || flexVert === 'start'
          ? 'Top'
          : flexVert === 'flex-end' || flexVert === 'end'
            ? 'Bottom'
            : 'Middle';
      txt.wordWrapping = dom.style.whiteSpace !== 'nowrap';
      txt.overflowMode =
        dom.style.textOverflow === 'ellipsis' ? 'Ellipsis' : 'Overflow';
      txt.characterSpacing = dom.style.letterSpacing;
      return txt;
    };

    const convertDomNode = async (
      dom: ExtractedDomNode,
      parentNodeId: string,
      parentW: number,
      parentH: number,
      parentPathKey: string,
      siblingIndex: number,
      wideParentW: number,
      wideParentH: number
    ): Promise<void> => {
      const nodeName = makeDefaultName(dom, siblingIndex);
      const wideMatch = wideIndex.get(parentPathKey);

      // Determine node ID (reconcile existing ID on --merge or linked alternative import)
      const reusableId =
        shouldReconcileBaseIds &&
        dom.uistudioId &&
        prevNodes[dom.uistudioId] &&
        !newNodes[dom.uistudioId]
          ? dom.uistudioId
          : createId('node');

      // Compute anchor / RectTransform
      let anchorMin = { x: 0, y: 1 };
      let anchorMax = { x: 0, y: 1 };
      let pivot = { x: 0.5, y: 0.5 };

      if (dom.anchorHint) {
        try {
          const preset = findAnchorPreset(dom.anchorHint);
          anchorMin = { ...preset.anchorMin };
          anchorMax = { ...preset.anchorMax };
          pivot = { ...preset.defaultPivot };
        } catch {
          issues.push({
            severity: 'warning',
            category: 'layout',
            nodeName,
            message: `Unknown data-anchor="${dom.anchorHint}"; falling back to inferred anchors.`,
          });
        }
      } else if (inferAnchors && wideMatch) {
        const inferred = inferAnchorsFromTwoViewports(
          dom,
          wideMatch,
          parentW,
          parentH,
          wideParentW,
          wideParentH
        );
        anchorMin = inferred.anchorMin;
        anchorMax = inferred.anchorMax;
        pivot = inferred.pivot;
      }

      const rt = cssRectToUnityRectTransform(
        dom.parentRect,
        parentW,
        parentH,
        anchorMin,
        anchorMax,
        pivot,
        dom.style.rotationDeg,
        { x: dom.style.scaleX, y: dom.style.scaleY }
      );

      // Semantic HTML widgets (TMP_InputField, Toggle, Slider, TMP_Dropdown)
      if (dom.tagName === 'input') {
        const itype = (dom.inputType || 'text').toLowerCase();
        const widgetKind =
          itype === 'checkbox'
            ? 'Toggle'
            : itype === 'range'
              ? 'Slider'
              : 'TMP_InputField';
        const sub = createWidgetSubtree(widgetKind, parentNodeId, { x: 0, y: 0 });
        for (const sn of sub.nodes) newNodes[sn.id] = sn;
        const wRoot = newNodes[sub.rootId];
        wRoot.name = nodeName;
        wRoot.active = dom.active;
        wRoot.rectTransform = rt;

        if (widgetKind === 'TMP_InputField') {
          const inp = wRoot.components.find(
            (c): c is TmpInputFieldComponent => c.type === 'TMP_InputField'
          );
          if (inp) {
            inp.text = dom.inputValue ?? '';
            if (itype === 'password') inp.contentType = 'Password';
            else if (itype === 'email') inp.contentType = 'EmailAddress';
            else if (itype === 'number') inp.contentType = 'DecimalNumber';
            if (dom.inputPlaceholder && inp.placeholderNodeId) {
              const ph = newNodes[inp.placeholderNodeId]?.components.find(
                (c): c is TmpTextComponent => c.type === 'TMP_Text'
              );
              if (ph) ph.text = dom.inputPlaceholder;
            }
          }
        } else if (widgetKind === 'Toggle') {
          const tg = wRoot.components.find(
            (c): c is ToggleComponent => c.type === 'Toggle'
          );
          if (tg) tg.isOn = dom.inputChecked;
        } else if (widgetKind === 'Slider') {
          const sl = wRoot.components.find(
            (c): c is SliderComponent => c.type === 'Slider'
          );
          if (sl) {
            if (dom.inputMin !== null) sl.minValue = dom.inputMin;
            if (dom.inputMax !== null) sl.maxValue = dom.inputMax;
            if (dom.inputValue !== null && Number.isFinite(Number(dom.inputValue))) {
              sl.value = Number(dom.inputValue);
            }
          }
        }

        newNodes[parentNodeId].childrenIds.push(wRoot.id);
        exactNodes++;
        return;
      }

      if (dom.tagName === 'select') {
        const sub = createWidgetSubtree('TMP_Dropdown', parentNodeId, { x: 0, y: 0 });
        for (const sn of sub.nodes) newNodes[sn.id] = sn;
        const wRoot = newNodes[sub.rootId];
        wRoot.name = nodeName;
        wRoot.active = dom.active;
        wRoot.rectTransform = rt;
        const dd = wRoot.components.find(
          (c): c is TmpDropdownComponent => c.type === 'TMP_Dropdown'
        );
        if (dd && dom.selectOptions && dom.selectOptions.length > 0) {
          dd.options = dom.selectOptions.map((text) => ({ text, imageId: null }));
        }
        newNodes[parentNodeId].childrenIds.push(wRoot.id);
        exactNodes++;
        return;
      }

      // Build standard UINode
      const components: UIComponent[] = [];
      const hasBgColor = hasVisibleAlpha(dom.style.backgroundColor);
      const bgUrlMatch = /url\(["']?([^"')]+)["']?\)/i.exec(dom.style.backgroundImage);
      const hasBgImage = Boolean(bgUrlMatch) || Boolean(dom.imgSrc) || Boolean(dom.spriteHint);
      const hasProceduralCss = dom.cssVisualFlags.length > 0;
      const isInteractiveBtn =
        dom.tagName === 'button' ||
        dom.widgetHint === 'Button' ||
        Boolean(dom.transitionHint);

      let boxHasGraphic = false;

      if (hasProceduralCss && !dom.spriteHint && !dom.imgSrc) {
        if (cssVisualPolicy === 'strict') {
          issues.push({
            severity: 'error',
            category: 'css-visual',
            nodeName,
            message: `Element uses non-uGUI CSS visuals (${dom.cssVisualFlags.join(', ')}). Under --css-visuals strict, assign a project sprite via data-sprite or switch to --css-visuals rasterize.`,
          });
        } else if (cssVisualPolicy === 'rasterize') {
          const raster = await rasterizer.rasterizeElementVisual({
            session,
            project: opts.project,
            backend: opts.backend,
            node: dom,
            dryRun: opts.dryRun,
          });
          if (raster) {
            const img = createDefaultComponent('Image') as ImageComponent;
            img.spriteId = raster.sprite.id;
            img.imageType = raster.autoNineSlice ? 'Sliced' : 'Simple';
            img.color = { r: 1, g: 1, b: 1, a: 1 };
            components.push(img);
            boxHasGraphic = true;
            rasterizedNodes++;
            issues.push({
              severity: 'info',
              category: 'css-visual',
              nodeName,
              message: `Rasterized CSS visuals (${dom.cssVisualFlags.join(', ')}) into sprite "${raster.sprite.name}"${raster.autoNineSlice ? ' (auto 9-slice)' : ''}${raster.reusedFromHash ? ' [deduplicated]' : ''}.`,
            });
          }
        } else {
          // approximate
          const img = createDefaultComponent('Image') as ImageComponent;
          img.color = hasBgColor
            ? parseColor(dom.style.backgroundColor)
            : { r: 0.2, g: 0.25, b: 0.35, a: 1 };
          components.push(img);
          boxHasGraphic = true;
          approximatedNodes++;
          issues.push({
            severity: 'warning',
            category: 'css-visual',
            nodeName,
            message: `Approximated CSS visuals (${dom.cssVisualFlags.join(', ')}) to a solid Image color.`,
          });
        }
      } else if (hasBgImage) {
        const src = dom.imgSrc || bgUrlMatch?.[1] || '';
        const spriteId = await resolveOrUploadLocalImage(src, dom.spriteHint);
        const img = createDefaultComponent('Image') as ImageComponent;
        img.spriteId = spriteId;
        if (
          dom.imageTypeHint === 'Simple' ||
          dom.imageTypeHint === 'Sliced' ||
          dom.imageTypeHint === 'Tiled' ||
          dom.imageTypeHint === 'Filled'
        ) {
          img.imageType = dom.imageTypeHint;
        }
        if (dom.tintHint) {
          img.color = parseColor(dom.tintHint);
        } else if (!spriteId && hasBgColor) {
          img.color = parseColor(dom.style.backgroundColor);
        }
        components.push(img);
        boxHasGraphic = true;
      } else if (hasBgColor) {
        const img = createDefaultComponent('Image') as ImageComponent;
        img.color = parseColor(dom.style.backgroundColor);
        components.push(img);
        boxHasGraphic = true;
      }

      // Button component
      if (isInteractiveBtn) {
        if (!boxHasGraphic) {
          const img = createDefaultComponent('Image') as ImageComponent;
          img.color = { r: 1, g: 1, b: 1, a: 0 };
          components.push(img);
          boxHasGraphic = true;
        }
        const btn = createDefaultComponent('Button') as ButtonComponent;
        btn.targetGraphicNodeId = reusableId;
        components.push(btn);
        if (dom.transitionHint) {
          pendingTransitions.push({ nodeId: reusableId, raw: dom.transitionHint });
        }
      }

      // Layout Groups (Flexbox / Grid)
      const isFlex = dom.style.display === 'flex' || dom.style.display === 'inline-flex';
      const isGrid = dom.style.display === 'grid' || dom.style.display === 'inline-grid';

      if (isFlex && dom.children.length > 0) {
        if (dom.style.flexWrap !== 'nowrap') {
          issues.push({
            severity: 'warning',
            category: 'layout',
            nodeName,
            message: `CSS flex-wrap: "${dom.style.flexWrap}" has no direct Unity LayoutGroup equivalent; baked child RectTransforms instead.`,
          });
        } else {
          const isRow = dom.style.flexDirection.startsWith('row');
          const lg = createDefaultComponent(
            isRow ? 'HorizontalLayoutGroup' : 'VerticalLayoutGroup'
          ) as HorizontalLayoutGroupComponent | VerticalLayoutGroupComponent;
          lg.padding = { ...dom.style.padding };
          lg.spacing = isRow ? dom.style.gap.col : dom.style.gap.row;
          lg.reverseArrangement = dom.style.flexDirection.endsWith('-reverse');
          lg.childAlignment = mapFlexAlignmentToTextAnchor(
            isRow ? 'row' : 'column',
            dom.style.justifyContent,
            dom.style.alignItems
          );
          lg.childControlWidth = false;
          lg.childControlHeight = false;
          lg.childForceExpandWidth = dom.style.alignItems === 'stretch' && !isRow;
          lg.childForceExpandHeight = dom.style.alignItems === 'stretch' && isRow;
          if (
            dom.style.justifyContent === 'space-between' ||
            dom.style.justifyContent === 'space-around' ||
            dom.style.justifyContent === 'space-evenly'
          ) {
            issues.push({
              severity: 'warning',
              category: 'layout',
              nodeName,
              message: `CSS justify-content: "${dom.style.justifyContent}" has no direct Unity LayoutGroup property; approximated with childAlignment + spacing.`,
            });
          }
          components.push(lg);
        }
      } else if (isGrid && dom.children.length > 0) {
        if (
          dom.style.gridColumnsCount > 0 &&
          dom.style.gridUniformColWidth !== null
        ) {
          const glg = createDefaultComponent('GridLayoutGroup') as GridLayoutGroupComponent;
          glg.padding = { ...dom.style.padding };
          glg.cellSize = {
            x: dom.style.gridUniformColWidth,
            y:
              dom.style.gridUniformRowHeight ??
              Math.max(40, dom.children[0]?.parentRect.height ?? 100),
          };
          glg.spacing = { x: dom.style.gap.col, y: dom.style.gap.row };
          glg.constraint = 'FixedColumnCount';
          glg.constraintCount = dom.style.gridColumnsCount;
          components.push(glg);
        } else {
          issues.push({
            severity: 'warning',
            category: 'layout',
            nodeName,
            message: `Heterogeneous CSS Grid "${dom.style.gridTemplateColumns}" cannot map 1:1 to Unity GridLayoutGroup; baked child RectTransforms instead.`,
          });
        }
      }

      // LayoutElement for flex items
      if (dom.style.flexGrow > 0 || dom.style.minWidth > 0 || dom.style.minHeight > 0) {
        const le = createDefaultComponent('LayoutElement') as LayoutElementComponent;
        if (dom.style.minWidth > 0) le.minWidth = dom.style.minWidth;
        if (dom.style.minHeight > 0) le.minHeight = dom.style.minHeight;
        if (dom.style.flexGrow > 0) {
          le.flexibleWidth = dom.style.flexGrow;
          le.flexibleHeight = dom.style.flexGrow;
        }
        components.push(le);
      }

      // Opacity -> CanvasGroup
      if (Number.isFinite(dom.style.opacity) && dom.style.opacity < 0.995) {
        const cg = createDefaultComponent('CanvasGroup') as CanvasGroupComponent;
        cg.alpha = Math.max(0, Math.min(1, dom.style.opacity));
        components.push(cg);
      }

      // Clipping / Overflow
      const clips =
        dom.style.overflowX === 'hidden' ||
        dom.style.overflowY === 'hidden' ||
        dom.style.overflowX === 'clip' ||
        dom.style.overflowY === 'clip';
      const scrolls =
        dom.style.overflowX === 'auto' ||
        dom.style.overflowX === 'scroll' ||
        dom.style.overflowY === 'auto' ||
        dom.style.overflowY === 'scroll';

      if (scrolls) {
        const sr = createDefaultComponent('ScrollRect') as ScrollRectComponent;
        sr.horizontal =
          dom.style.overflowX === 'auto' || dom.style.overflowX === 'scroll';
        sr.vertical =
          dom.style.overflowY === 'auto' || dom.style.overflowY === 'scroll';
        sr.viewportNodeId = reusableId;
        components.push(sr);
        components.push(createDefaultComponent('RectMask2D') as RectMask2DComponent);
      } else if (clips) {
        if (dom.cssVisualFlags.includes('border-radius') && boxHasGraphic) {
          const mk = createDefaultComponent('Mask') as MaskComponent;
          mk.showMaskGraphic = true;
          components.push(mk);
        } else {
          components.push(createDefaultComponent('RectMask2D') as RectMask2DComponent);
        }
      }

      // Explicit nested Canvas sorting order
      if (dom.sortingOrderHint !== null && Number.isFinite(dom.sortingOrderHint)) {
        const cv = createDefaultComponent('Canvas') as CanvasComponent;
        cv.overrideSorting = true;
        cv.sortingOrder = dom.sortingOrderHint;
        components.push(cv);
        components.push(
          createDefaultComponent('GraphicRaycaster') as GraphicRaycasterComponent
        );
      }

      // Enforce Unity 1-Graphic rule: if element has BOTH box graphic AND direct inline text, auto-split!
      let autoSplitTextNode: UINode | null = null;
      if (dom.tmpRichText) {
        const txtComp = buildTextComponent(dom);
        if (boxHasGraphic) {
          autoSplitNodes++;
          const pad = dom.style.padding;
          const textId = createId('txt');
          autoSplitTextNode = createNode(
            'Text (TMP)',
            reusableId,
            {
              anchorMin: { x: 0, y: 0 },
              anchorMax: { x: 1, y: 1 },
              pivot: { x: 0.5, y: 0.5 },
              anchoredPosition: {
                x: Math.round(((pad.left - pad.right) / 2) * 100) / 100,
                y: Math.round(((pad.bottom - pad.top) / 2) * 100) / 100,
              },
              sizeDelta: {
                x: Math.round(-(pad.left + pad.right) * 100) / 100,
                y: Math.round(-(pad.top + pad.bottom) * 100) / 100,
              },
            },
            [txtComp],
            textId
          );
          issues.push({
            severity: 'info',
            category: 'graphic-split',
            nodeName,
            message: `Auto-split "${nodeName}" into parent Image and child "Text (TMP)" to satisfy Unity's 1 MaskableGraphic per GameObject rule.`,
          });
        } else {
          components.push(txtComp);
        }
      }

      const uiNode = createNode(nodeName, parentNodeId, rt, components, reusableId);
      uiNode.active = dom.active;

      // Reconcile preserved Unity round-trip metadata when merging
      if (opts.merge && prevNodes[reusableId]) {
        const prev = prevNodes[reusableId];
        if (prev.unityPreservedData) {
          uiNode.unityPreservedData = cloneProject(prev.unityPreservedData);
          mergedPreservedNodes++;
        }
      } else if (
        opts.merge &&
        dom.uistudioId &&
        sidecarMeta?.preservedNodes?.[dom.uistudioId]?.unityPreservedData
      ) {
        uiNode.unityPreservedData = cloneProject(
          sidecarMeta.preservedNodes[dom.uistudioId].unityPreservedData
        );
        mergedPreservedNodes++;
      }

      newNodes[uiNode.id] = uiNode;
      newNodes[parentNodeId].childrenIds.push(uiNode.id);

      if (autoSplitTextNode) {
        newNodes[autoSplitTextNode.id] = autoSplitTextNode;
        uiNode.childrenIds.push(autoSplitTextNode.id);
      }

      if (!hasProceduralCss) exactNodes++;

      // Sort children by explicit z-index if any sibling diverges from DOM order
      const indexedChildren = dom.children.map((c, idx) => ({
        child: c,
        domIndex: idx,
        pathKey: `${parentPathKey}/${idx}:${c.tagName}`,
      }));
      const hasCustomZ = indexedChildren.some((x) => x.child.style.zIndex !== null);
      if (hasCustomZ) {
        indexedChildren.sort((a, b) => {
          const za = a.child.style.zIndex ?? 0;
          const zb = b.child.style.zIndex ?? 0;
          if (za !== zb) return za - zb;
          return a.domIndex - b.domIndex;
        });
        issues.push({
          severity: 'info',
          category: 'z-index',
          nodeName,
          message: `Reordered children of "${nodeName}" to match CSS z-index stacking order.`,
        });
      }

      for (const item of indexedChildren) {
        await convertDomNode(
          item.child,
          uiNode.id,
          Math.max(1, dom.parentRect.width),
          Math.max(1, dom.parentRect.height),
          item.pathKey,
          item.domIndex,
          Math.max(1, wideMatch?.parentRect.width ?? dom.parentRect.width),
          Math.max(1, wideMatch?.parentRect.height ?? dom.parentRect.height)
        );
      }
    };

    for (let i = 0; i < primarySnap.root.children.length; i++) {
      const child = primarySnap.root.children[i];
      await convertDomNode(
        child,
        rootNodeId,
        Math.max(1, primarySnap.rootWidth),
        Math.max(1, primarySnap.rootHeight),
        `root/${i}:${child.tagName}`,
        i,
        Math.max(1, wideRootW),
        Math.max(1, wideRootH)
      );
    }

    if (
      cssVisualPolicy === 'strict' &&
      issues.some((i) => i.severity === 'error' && i.category === 'css-visual')
    ) {
      throw preconditionError(
        `Web import blocked by --css-visuals strict (${issues.filter((i) => i.severity === 'error').length} incompatible CSS visual element(s)).`,
        'WEB_IMPORT_STRICT_BLOCKED',
        'Assign project sprites via data-sprite or re-run with --css-visuals rasterize.',
        issues.filter((i) => i.severity === 'error')
      );
    }

    // Calculate merge diff
    let diff: WebImportResult['diff'];
    if (existingScreen && opts.merge) {
      const prevIds = new Set(Object.keys(prevNodes));
      const nextIds = new Set(Object.keys(newNodes));
      let added = 0;
      let updated = 0;
      let removed = 0;
      for (const id of nextIds) {
        if (prevIds.has(id)) updated++;
        else added++;
      }
      for (const id of prevIds) {
        if (!nextIds.has(id)) removed++;
      }
      diff = { added, updated, removed };

      if (existingScreen.unityPrefabLink?.mode === 'direct' && removed > 0) {
        issues.push({
          severity: 'warning',
          category: 'prefab-safety',
          nodeName: existingScreen.name,
          message: `Direct-linked Unity prefab screen "${existingScreen.name}" had ${removed} node(s) removed during web merge. Review before exporting to Unity.`,
        });
      }
    }

    let alternativeId: string | undefined;
    if (opts.asAlternative) {
      if (!targetScreen.alternatives) targetScreen.alternatives = {};
      if (!targetScreen.alternativeOrder) targetScreen.alternativeOrder = [];
      alternativeId = createId('alt');
      const altKind: AlternativeKind =
        opts.alternativeKind ?? (opts.merge ? 'visual' : 'standalone');
      if (altKind === 'state' || altKind === 'visual') {
        const extracted = extractOverridesFromTrees(
          targetScreen.nodes,
          newNodes,
          altKind
        );
        targetScreen.alternatives[alternativeId] = {
          id: alternativeId,
          name: opts.asAlternative.trim(),
          kind: altKind,
          overrides: extracted.overrides,
          ...(altKind === 'visual' &&
          Object.keys(extracted.addedComponents).length > 0
            ? { addedComponents: extracted.addedComponents }
            : {}),
          ...(altKind === 'visual' &&
          Object.keys(extracted.removedComponents).length > 0
            ? { removedComponents: extracted.removedComponents }
            : {}),
          ...(altKind === 'visual' &&
          Object.keys(extracted.extraNodes).length > 0
            ? { extraNodes: extracted.extraNodes }
            : {}),
          ...(altKind === 'visual' &&
          Object.keys(extracted.extraNodeInsertionOrder).length > 0
            ? { extraNodeInsertionOrder: extracted.extraNodeInsertionOrder }
            : {}),
        };
      } else {
        targetScreen.alternatives[alternativeId] = {
          id: alternativeId,
          name: opts.asAlternative.trim(),
          kind: 'standalone',
          rootNodeId,
          nodes: newNodes,
        };
      }
      targetScreen.alternativeOrder.push(alternativeId);
    } else {
      targetScreen.rootNodeId = rootNodeId;
      targetScreen.nodes = newNodes;
    }

    // Wire transitions from data-transition hints (supports "action:Screen@Alt")
    for (const pt of pendingTransitions) {
      const colonIdx = pt.raw.indexOf(':');
      const actionRaw = colonIdx >= 0 ? pt.raw.slice(0, colonIdx) : pt.raw;
      const targetRaw = colonIdx >= 0 ? pt.raw.slice(colonIdx + 1).trim() : '';
      const action = actionRaw.trim() as TransitionAction;
      if (
        action === 'openScreen' ||
        action === 'openPopup' ||
        action === 'closePopup' ||
        action === 'goBack'
      ) {
        let targetScreenRef: string | null = null;
        let targetAlternativeRef: string | null = null;
        if (targetRaw) {
          const atIdx = targetRaw.indexOf('@');
          if (atIdx >= 0) {
            targetScreenRef = targetRaw.slice(0, atIdx).trim() || null;
            targetAlternativeRef = targetRaw.slice(atIdx + 1).trim() || null;
          } else {
            targetScreenRef = targetRaw;
          }
        }
        try {
          upsertTransitionOp(opts.project, {
            sourceScreenRef: targetScreen.id,
            sourceAlternativeRef: alternativeId ?? null,
            sourceButtonNodeRef: pt.nodeId,
            action,
            targetScreenRef,
            targetAlternativeRef,
          });
        } catch (err) {
          issues.push({
            severity: 'warning',
            category: 'layout',
            nodeName: newNodes[pt.nodeId]?.name ?? pt.nodeId,
            message: `Skipped data-transition="${pt.raw}": ${err instanceof Error ? err.message : String(err)}`,
          });
        }
      }
    }

    assertValidProject(opts.project);

    if (disableSandbox) await disableSandbox();

    return {
      screen: targetScreen,
      ...(alternativeId ? { alternativeId } : {}),
      createdNodeCount: Object.keys(newNodes).length,
      mergedPreservedNodes,
      rasterizedSprites: {
        generated: rasterizer.generatedCount,
        deduplicated: rasterizer.deduplicatedCount,
        totalBytes: rasterizer.totalGeneratedBytes,
      },
      compatibilityReport: {
        exactNodes,
        autoSplitNodes,
        rasterizedNodes,
        approximatedNodes,
        issues,
      },
      ...(diff ? { diff } : {}),
    };
  } finally {
    await browser.close();
    await staticHost.close();
  }
}
