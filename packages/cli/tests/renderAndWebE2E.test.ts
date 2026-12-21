import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createBridgeServer,
  readImageDimensions,
} from '@unity-ui-studio/bridge-server';
import { validateProject } from '@unity-ui-studio/schema';
import {
  auditProjectOp,
  buildScreenFromDslOp,
  CliError,
  discoverChromiumBrowser,
  exportScreenToWeb,
  importWebToStudio,
  renderFlowTarget,
  renderSingleTarget,
  StudioBackend,
  upsertTransitionOp,
} from '@unity-ui-studio/cli';

/**
 * Minimal zero-dependency 8-bit RGBA/RGB PNG decoder for pixel & alpha assertions in E2E tests.
 */
function decodePngRgba(buf: Buffer): {
  width: number;
  height: number;
  colorType: number;
  pixelAt: (x: number, y: number) => [number, number, number, number];
} {
  if (buf.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
    throw new Error('Invalid PNG signature');
  }
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks: Buffer[] = [];

  let offset = 8;
  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const data = buf.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;

    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }

  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) {
    throw new Error(`Unsupported PNG bitDepth=${bitDepth} colorType=${colorType}`);
  }
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const pixels = Buffer.alloc(height * stride);

  const paeth = (a: number, b: number, c: number) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    if (pa <= pb && pa <= pc) return a;
    if (pb <= pc) return b;
    return c;
  };

  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    const filter = raw[rowStart];
    const dstStart = y * stride;
    for (let x = 0; x < stride; x++) {
      const cur = raw[rowStart + 1 + x];
      const left = x >= bpp ? pixels[dstStart + x - bpp] : 0;
      const up = y > 0 ? pixels[dstStart - stride + x] : 0;
      const upLeft =
        y > 0 && x >= bpp ? pixels[dstStart - stride + x - bpp] : 0;
      let val = cur;
      if (filter === 1) val = (cur + left) & 0xff;
      else if (filter === 2) val = (cur + up) & 0xff;
      else if (filter === 3) val = (cur + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) val = (cur + paeth(left, up, upLeft)) & 0xff;
      pixels[dstStart + x] = val;
    }
  }

  return {
    width,
    height,
    colorType,
    pixelAt(x: number, y: number): [number, number, number, number] {
      const idx = y * stride + x * bpp;
      return [
        pixels[idx],
        pixels[idx + 1],
        pixels[idx + 2],
        bpp === 4 ? pixels[idx + 3] : 255,
      ];
    },
  };
}

const hasBrowser = Boolean(discoverChromiumBrowser());

describe.skipIf(!hasBrowser)('headless CDP render & Studio <-> Web E2E', () => {
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn().catch(() => undefined);
    }
  });

  it(
    'renders a screen and a popup to pixel-accurate PNG with --annotate and --layout-out',
    async () => {
      const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'uistudio-render-e2e-'));
      cleanups.push(() => fs.rm(tmpRoot, { recursive: true, force: true }));

      const backend = await StudioBackend.connect({
        projectsRoot: tmpRoot,
        offline: true,
      });
      const proj = await backend.createProject('Render Test');
      buildScreenFromDslOp(
        proj,
        {
          name: 'MainScreen',
          feature: 'Main',
          kind: 'screen',
          children: [
            {
              name: 'Header',
              anchor: 'top-stretch',
              size: [0, 160],
              components: [{ type: 'Image', color: '#1E293B' }],
              children: [
                {
                  name: 'Title',
                  anchor: 'stretch-full',
                  components: [{ type: 'TMP_Text', text: 'MAIN LOBBY', fontSize: 48 }],
                },
              ],
            },
            {
              widget: 'Button',
              name: 'StartBtn',
              anchor: 'bottom-center',
              pos: [0, 120],
              size: [420, 110],
            },
          ],
        },
        { replace: true }
      );
      await backend.saveProject(proj);

      const outPng = path.join(tmpRoot, 'out', 'shop.png');
      const outLayout = path.join(tmpRoot, 'out', 'shop.layout.json');

      const res = await renderSingleTarget({
        project: proj,
        backend,
        screenRef: 'MainScreen',
        deviceRef: '540x960',
        outPath: outPng,
        annotate: true,
        layoutOutPath: outLayout,
      });

      expect(res.width).toBe(540);
      expect(res.height).toBe(960);
      expect(res.nodeCount).toBeGreaterThan(3);

      const pngBytes = await fs.readFile(outPng);
      // Verify valid PNG magic header + exact image dimensions
      expect(pngBytes.subarray(0, 4).toString('hex')).toBe('89504e47');
      expect(readImageDimensions(pngBytes)).toEqual({ width: 540, height: 960 });

      const layoutJson = JSON.parse(await fs.readFile(outLayout, 'utf8')) as {
        nodes: { id: string; name: string }[];
      };
      expect(layoutJson.nodes.length).toBeGreaterThan(3);
    },
    30000
  );

  it(
    'exports Studio -> Web and imports Web -> Studio (auto-split, rasterize + dedup, strict block, merge preservation)',
    async () => {
      const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'uistudio-web-e2e-'));
      cleanups.push(() => fs.rm(tmpRoot, { recursive: true, force: true }));

      const backend = await StudioBackend.connect({
        projectsRoot: tmpRoot,
        offline: true,
      });
      const proj = await backend.createProject('Web Bridge Test');
      buildScreenFromDslOp(
        proj,
        {
          name: 'MainScreen',
          feature: 'Main',
          kind: 'screen',
          children: [
            {
              name: 'Header',
              anchor: 'top-stretch',
              size: [0, 160],
              components: [{ type: 'Image', color: '#1E293B' }],
              children: [
                {
                  name: 'Title',
                  anchor: 'stretch-full',
                  components: [{ type: 'TMP_Text', text: 'MAIN LOBBY', fontSize: 48 }],
                },
              ],
            },
            {
              widget: 'Button',
              name: 'PlayBtn',
              anchor: 'bottom-center',
              pos: [0, 120],
              size: [420, 110],
            },
          ],
        },
        { replace: true }
      );

      // 1. Export MainScreen -> HTML/CSS + uistudio.meta.json
      const shop = Object.values(proj.screens).find((s) => s.name === 'MainScreen')!;
      // Attach custom Unity metadata to verify round-trip preservation on --merge
      const firstChildId = shop.nodes[shop.rootNodeId].childrenIds[0];
      shop.nodes[firstChildId].unityPreservedData = {
        tag: 'UIHeader',
        layer: 5,
        customComponents: [
          {
            typeName: 'MyGame.HeaderAnimator',
            shortName: 'HeaderAnimator',
            serializedJson: '{"speed":2}',
          },
        ],
      };
      await backend.saveProject(proj);

      const exportDir = path.join(tmpRoot, 'exported-web');
      const exp = await exportScreenToWeb({
        project: proj,
        backend,
        screenRef: shop.id,
        outDir: exportDir,
        assetMode: 'copy',
      });
      expect(exp.nodeCount).toBeGreaterThan(3);
      const htmlRaw = await fs.readFile(exp.htmlPath, 'utf8');
      expect(htmlRaw).toContain(`data-uistudio-id="${firstChildId}"`);

      // Round-trip merge back into ShopMainScreen
      const merged = await importWebToStudio({
        project: proj,
        backend,
        htmlPath: exp.htmlPath,
        screenRef: shop.id,
        merge: true,
        cssVisuals: 'approximate',
      });
      expect(merged.mergedPreservedNodes).toBeGreaterThanOrEqual(1);
      expect(merged.screen.nodes[firstChildId]?.unityPreservedData?.tag).toBe('UIHeader');

      // 2. Greenfield HTML -> Studio with Flexbox, <button>, and two identical rounded cards
      const customHtmlPath = path.join(tmpRoot, 'custom-popup.html');
      await fs.writeFile(
        customHtmlPath,
        `<!doctype html>
<html>
<head>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; }
    [data-uistudio-root] { position: relative; width: 1080px; height: 2160px; }
    .header {
      position: absolute; left: 0; right: 0; top: 0; height: 140px;
      background: #1e293b; color: #fff; font-size: 40px;
      display: flex; align-items: center; justify-content: center;
    }
    .cards {
      position: absolute; left: 80px; right: 80px; top: 200px;
      display: flex; flex-direction: column; gap: 24px;
    }
    .card {
      height: 180px; padding: 24px;
      background: #334155; border-radius: 24px; border: 2px solid #64748b;
      color: #f8fafc; font-size: 32px;
    }
    .cta {
      position: absolute; left: 340px; bottom: 120px; width: 400px; height: 96px;
      border: none; border-radius: 18px; background: #22c55e;
      color: #ffffff; font-size: 34px; font-weight: 700;
    }
  </style>
</head>
<body>
  <div data-uistudio-root="1" data-screen-kind="popup">
    <div class="header" data-name="Header">Daily Deals</div>
    <div class="cards" data-name="CardsList">
      <div class="card" data-name="CardA">Gold Pack</div>
      <div class="card" data-name="CardB">Gem Pack</div>
    </div>
    <button class="cta" type="button" data-name="CloseBtn" data-transition="closePopup">Close</button>
  </div>
</body>
</html>`,
        'utf8'
      );

      // Strict policy should reject procedural border-radius/border with exit code 4
      let strictErr: unknown;
      try {
        await importWebToStudio({
          project: proj,
          backend,
          htmlPath: customHtmlPath,
          featureRef: 'Main',
          name: 'StrictPopup',
          kind: 'popup',
          cssVisuals: 'strict',
          dryRun: true,
        });
      } catch (err) {
        strictErr = err;
      }
      expect(strictErr).toBeInstanceOf(CliError);
      expect((strictErr as CliError).exitCode).toBe(4);

      // Rasterize policy should succeed, deduplicate identical CardA & CardB visuals,
      // auto-split Button+Text (zero MULTIPLE_GRAPHICS_ON_NODE), and infer top-stretch header!
      const imported = await importWebToStudio({
        project: proj,
        backend,
        htmlPath: customHtmlPath,
        featureRef: 'Main',
        name: 'DailyDealsPopup',
        kind: 'popup',
        cssVisuals: 'rasterize',
        inferAnchors: true,
      });

      expect(imported.screen.kind).toBe('popup');
      expect(imported.compatibilityReport.autoSplitNodes).toBeGreaterThanOrEqual(3);
      expect(imported.rasterizedSprites.generated).toBeGreaterThanOrEqual(2);
      expect(imported.rasterizedSprites.deduplicated).toBeGreaterThanOrEqual(1);

      const headerNode = Object.values(imported.screen.nodes).find(
        (n) => n.name === 'Header'
      );
      expect(headerNode).toBeTruthy();
      expect(headerNode!.rectTransform.anchorMin.x).toBe(0);
      expect(headerNode!.rectTransform.anchorMax.x).toBe(1);

      const audit = auditProjectOp(proj, { screenRefs: [imported.screen.id] });
      expect(
        audit.issues.some((i) => i.code === 'MULTIPLE_GRAPHICS_ON_NODE')
      ).toBe(false);
      expect(validateProject(proj).success).toBe(true);
    },
    45000
  );

  it(
    'exports transparent Popup (full + cropped), UI Node Group (single + multi), Flow, and Bridge POST /api/render/image with real alpha=0 verification',
    async () => {
      const tmpRoot = await fs.mkdtemp(
        path.join(os.tmpdir(), 'uistudio-alpha-e2e-')
      );
      cleanups.push(() => fs.rm(tmpRoot, { recursive: true, force: true }));

      const backend = await StudioBackend.connect({
        projectsRoot: tmpRoot,
        offline: true,
      });
      const proj = await backend.createProject('Alpha Export Test');

      // 1. Main Screen with bright red background, blue HeaderGroup, green BadgeGroup, and button
      const mainBuilt = buildScreenFromDslOp(
        proj,
        {
          name: 'LobbyScreen',
          feature: 'Main',
          kind: 'screen',
          children: [
            {
              name: 'BgPanel',
              anchor: 'stretch-full',
              components: [{ type: 'Image', color: '#DC2626' }],
            },
            {
              name: 'TopEdgeBar',
              anchor: 'top-stretch',
              pos: [0, 0],
              size: [0, 120],
              components: [{ type: 'Image', color: '#7C3AED' }],
            },
            {
              name: 'HeaderGroup',
              anchor: 'top-center',
              pos: [0, -140],
              size: [360, 120],
              components: [{ type: 'Image', color: '#2563EB' }],
              children: [
                {
                  name: 'HeaderTitle',
                  anchor: 'stretch-full',
                  components: [
                    {
                      type: 'TMP_Text',
                      text: 'LOBBY',
                      fontSize: 36,
                      color: '#FFFFFF',
                    },
                  ],
                },
              ],
            },
            {
              name: 'BadgeGroup',
              anchor: 'middle-center',
              pos: [0, -40],
              size: [200, 100],
              components: [{ type: 'Image', color: '#16A34A' }],
            },
            {
              widget: 'Button',
              name: 'OpenRewardBtn',
              anchor: 'bottom-center',
              pos: [0, 120],
              size: [320, 96],
            },
          ],
        },
        { replace: true }
      );

      // 2. Centered Popup without full-screen background
      const popupBuilt = buildScreenFromDslOp(
        proj,
        {
          name: 'RewardPopup',
          feature: 'Main',
          kind: 'popup',
          popupOptions: {
            backdropColor: '#000000B3',
            closeOnBackdropClick: true,
            previewBackdropScreen: 'LobbyScreen',
          },
          children: [
            {
              name: 'PopupCard',
              anchor: 'middle-center',
              pos: [0, 0],
              size: [360, 280],
              components: [{ type: 'Image', color: '#1E293B' }],
              children: [
                {
                  name: 'PopupTitle',
                  anchor: 'stretch-full',
                  components: [
                    {
                      type: 'TMP_Text',
                      text: 'REWARD!',
                      fontSize: 42,
                      color: '#FACC15',
                    },
                  ],
                },
              ],
            },
          ],
        },
        { replace: true }
      );

      // Connect Flow transition from LobbyScreen -> RewardPopup
      proj.screens[mainBuilt.screen.id].flowPosition = { x: 80, y: 120 };
      proj.screens[popupBuilt.screen.id].flowPosition = { x: 520, y: 120 };
      upsertTransitionOp(proj, {
        sourceScreenRef: 'LobbyScreen',
        sourceButtonNodeRef: 'OpenRewardBtn',
        action: 'openPopup',
        targetScreenRef: 'RewardPopup',
      });
      await backend.saveProject(proj);

      // A. Popup transparent (full canvas, --no-backdrop)
      const popupFullOut = path.join(tmpRoot, 'out', 'popup-full.png');
      const popupFullRes = await renderSingleTarget({
        project: proj,
        backend,
        screenRef: 'RewardPopup',
        deviceRef: '540x960',
        outPath: popupFullOut,
        transparent: true,
        backdrop: false,
      });
      expect(popupFullRes.width).toBe(540);
      expect(popupFullRes.height).toBe(960);
      const popupFullPng = decodePngRgba(await fs.readFile(popupFullOut));
      expect(popupFullPng.colorType).toBe(6); // RGBA
      expect(popupFullPng.pixelAt(4, 4)[3]).toBe(0); // Top-left corner must be fully transparent!
      expect(popupFullPng.pixelAt(270, 480)[3]).toBe(255); // Center popup card must be opaque!

      // B. Popup tightly cropped (--crop --padding 12)
      const popupCropOut = path.join(tmpRoot, 'out', 'popup-crop.png');
      const popupCropRes = await renderSingleTarget({
        project: proj,
        backend,
        screenRef: 'RewardPopup',
        deviceRef: '540x960',
        outPath: popupCropOut,
        transparent: true,
        backdrop: false,
        crop: true,
        padding: 12,
      });
      // Default popup root is 860x980 on 1080x2160 Expand -> scaleFactor 960/2160 (0.4444) -> ~382x436 + 24px padding = ~408x460
      expect(popupCropRes.width).toBeGreaterThanOrEqual(400);
      expect(popupCropRes.width).toBeLessThanOrEqual(416);
      expect(popupCropRes.height).toBeGreaterThanOrEqual(452);
      expect(popupCropRes.height).toBeLessThanOrEqual(468);
      const popupCropPng = decodePngRgba(await fs.readFile(popupCropOut));
      expect(popupCropPng.pixelAt(2, 2)[3]).toBe(0); // Padding border is transparent
      expect(
        popupCropPng.pixelAt(
          Math.floor(popupCropPng.width / 2),
          Math.floor(popupCropPng.height / 2)
        )[3]
      ).toBe(255);

      // C. Single UI Node Group (HeaderGroup only — red BgPanel & other siblings must NOT render)
      const nodeSingleOut = path.join(tmpRoot, 'out', 'header-group.png');
      const nodeSingleRes = await renderSingleTarget({
        project: proj,
        backend,
        screenRef: 'LobbyScreen',
        nodeRefs: ['HeaderGroup'],
        deviceRef: '540x960',
        outPath: nodeSingleOut,
        transparent: true,
        crop: true,
        padding: 10,
      });
      expect(nodeSingleRes.width).toBeLessThan(480);
      expect(nodeSingleRes.height).toBeLessThan(260);
      const nodeSinglePng = decodePngRgba(await fs.readFile(nodeSingleOut));
      expect(nodeSinglePng.pixelAt(1, 1)[3]).toBe(0); // Padding around HeaderGroup is transparent (red BgPanel excluded!)
      const headerSample = nodeSinglePng.pixelAt(16, 16);
      expect(headerSample[3]).toBe(255);
      expect(headerSample[2]).toBeGreaterThan(180); // Blue dominant (#2563EB), not red BgPanel!

      // C2. Edge-touching node (TopEdgeBar at y=0, full width) with symmetric padding=16 on all 4 sides
      const edgeBarOut = path.join(tmpRoot, 'out', 'top-edge-bar.png');
      const edgeBarRes = await renderSingleTarget({
        project: proj,
        backend,
        screenRef: 'LobbyScreen',
        nodeRefs: ['TopEdgeBar'],
        deviceRef: '540x960',
        outPath: edgeBarOut,
        transparent: true,
        crop: true,
        padding: 16,
      });
      // Width = 540 + 16*2 = 572, confirming symmetric left/right padding even at x=0..540!
      expect(edgeBarRes.width).toBe(572);
      const edgeBarPng = decodePngRgba(await fs.readFile(edgeBarOut));
      expect(edgeBarPng.pixelAt(Math.floor(edgeBarPng.width / 2), 2)[3]).toBe(0); // Top padding
      expect(edgeBarPng.pixelAt(Math.floor(edgeBarPng.width / 2), edgeBarPng.height - 2)[3]).toBe(0); // Bottom padding
      expect(edgeBarPng.pixelAt(2, Math.floor(edgeBarPng.height / 2))[3]).toBe(0); // Left padding
      expect(edgeBarPng.pixelAt(edgeBarPng.width - 2, Math.floor(edgeBarPng.height / 2))[3]).toBe(0); // Right padding
      expect(edgeBarPng.pixelAt(Math.floor(edgeBarPng.width / 2), Math.floor(edgeBarPng.height / 2))[3]).toBe(255);

      // D. Multi-selection UI Group (HeaderGroup + BadgeGroup)
      const nodeMultiOut = path.join(tmpRoot, 'out', 'multi-group.png');
      const nodeMultiRes = await renderSingleTarget({
        project: proj,
        backend,
        screenRef: 'LobbyScreen',
        nodeRefs: ['HeaderGroup', 'BadgeGroup'],
        deviceRef: '540x960',
        outPath: nodeMultiOut,
        transparent: true,
        crop: true,
        padding: 8,
      });
      // Multi-selection union height must be significantly taller than HeaderGroup alone
      expect(nodeMultiRes.height).toBeGreaterThan(nodeSingleRes.height + 80);
      const nodeMultiPng = decodePngRgba(await fs.readFile(nodeMultiOut));
      expect(nodeMultiPng.pixelAt(1, 1)[3]).toBe(0);

      // E. Flow Map with Transparency
      const flowOut = path.join(tmpRoot, 'out', 'flow.png');
      const flowRes = await renderFlowTarget({
        project: proj,
        backend,
        flowViewMode: 'view',
        transparent: true,
        padding: 40,
        outPath: flowOut,
      });
      expect(flowRes.width).toBeGreaterThan(450);
      expect(flowRes.height).toBeGreaterThan(250);
      const flowPng = decodePngRgba(await fs.readFile(flowOut));
      expect(flowPng.colorType).toBe(6); // RGBA
      expect(flowPng.pixelAt(2, 2)[3]).toBe(0); // Outer margin of Flow is transparent!

      // F. Bridge HTTP POST /api/render/image with in-memory unsaved snapshot & 2x scale
      const webDistDir = path.resolve(
        process.cwd(),
        'packages',
        'web-editor',
        'dist'
      );
      const { server } = createBridgeServer({
        port: 0,
        projectsRoot: tmpRoot,
        webDistDir,
      });
      const port = await new Promise<number>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
          const addr = server.address();
          if (addr && typeof addr === 'object') resolve(addr.port);
          else reject(new Error('Failed to bind test bridge'));
        });
      });
      cleanups.push(
        () =>
          new Promise<void>((resolve) => {
            const srv = server as http.Server;
            srv.close(() => resolve());
            srv.closeAllConnections?.();
          })
      );

      const headerNodeId = Object.values(
        proj.screens[mainBuilt.screen.id].nodes
      ).find((n) => n.name === 'HeaderGroup')!.id;

      const httpRes = await fetch(`http://127.0.0.1:${port}/api/render/image`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          target: 'nodes',
          projectId: proj.id,
          project: proj, // tests ephemeral RenderSessionStore snapshot path!
          screenId: mainBuilt.screen.id,
          nodeIds: [headerNodeId],
          device: '540x960',
          format: 'png',
          scale: 2,
          transparent: true,
          crop: true,
          padding: 10,
        }),
      });
      expect(httpRes.status).toBe(200);
      expect(httpRes.headers.get('content-type')).toBe('image/png');
      const hdrW = Number(httpRes.headers.get('x-uistudio-width'));
      const hdrH = Number(httpRes.headers.get('x-uistudio-height'));
      expect(hdrW).toBeGreaterThanOrEqual(nodeSingleRes.width * 2 - 4);
      expect(hdrH).toBeGreaterThanOrEqual(nodeSingleRes.height * 2 - 4);
      const httpPng = decodePngRgba(Buffer.from(await httpRes.arrayBuffer()));
      expect(httpPng.width).toBe(hdrW);
      expect(httpPng.height).toBe(hdrH);
      expect(httpPng.pixelAt(2, 2)[3]).toBe(0);
    },
    90000
  );
});
