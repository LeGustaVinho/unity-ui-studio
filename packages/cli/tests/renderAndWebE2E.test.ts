import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readImageDimensions } from '@unity-ui-studio/bridge-server';
import { validateProject } from '@unity-ui-studio/schema';
import {
  auditProjectOp,
  buildScreenFromDslOp,
  CliError,
  discoverChromiumBrowser,
  exportScreenToWeb,
  importWebToStudio,
  renderSingleTarget,
  StudioBackend,
} from '@unity-ui-studio/cli';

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
});
