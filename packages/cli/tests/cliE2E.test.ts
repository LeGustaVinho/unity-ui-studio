import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { createBridgeServer, readImageDimensions } from '@unity-ui-studio/bridge-server';
import { discoverChromiumBrowser, StudioBackend } from '@unity-ui-studio/cli';

const execFileAsync = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const CLI_BIN = path.resolve(here, '..', 'dist', 'cli.js');
const hasBrowser = Boolean(discoverChromiumBrowser());

interface CliRunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  json: {
    ok: boolean;
    command?: string;
    data?: Record<string, unknown>;
    warnings?: string[];
    error?: { code: string; message: string; details?: unknown; candidates?: string[] };
  } | null;
}

async function runCli(args: string[], timeoutMs = 45000): Promise<CliRunResult> {
  try {
    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      [CLI_BIN, ...args],
      {
        timeout: timeoutMs,
        maxBuffer: 10 * 1024 * 1024,
        windowsHide: true,
      }
    );
    let json = null;
    try {
      json = JSON.parse(stdout);
    } catch {
      // non-json text output
    }
    return { exitCode: 0, stdout, stderr, json };
  } catch (err) {
    const e = err as {
      code?: number;
      stdout?: string;
      stderr?: string;
    };
    const stdout = e.stdout ?? '';
    const stderr = e.stderr ?? '';
    let json = null;
    try {
      json = JSON.parse(stdout);
    } catch {
      // non-json output
    }
    return {
      exitCode: typeof e.code === 'number' ? e.code : 1,
      stdout,
      stderr,
      json,
    };
  }
}

describe('Real CLI binary E2E: Round-Trip & Studio <-> Web flows', () => {
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn().catch(() => undefined);
    }
  });

  it(
    'executes a complete CLI round-trip (DSL -> edits -> templates -> flow -> comments -> audit -> export JSON/ZIP -> re-import -> render)',
    async () => {
      const ws1 = await fs.mkdtemp(path.join(os.tmpdir(), 'uistudio-rt-ws1-'));
      const ws2 = await fs.mkdtemp(path.join(os.tmpdir(), 'uistudio-rt-ws2-'));
      cleanups.push(() => fs.rm(ws1, { recursive: true, force: true }));
      cleanups.push(() => fs.rm(ws2, { recursive: true, force: true }));

      // 1. Create project & feature via CLI
      const createRes = await runCli([
        '--root', ws1, '--json',
        'project', 'create', 'RoundTripApp', '--blank',
      ]);
      expect(createRes.exitCode).toBe(0);
      expect(createRes.json?.ok).toBe(true);
      const projId = createRes.json?.data?.id as string;
      expect(projId).toBeTruthy();

      const featRes = await runCli([
        '--root', ws1, '-p', projId, '--json',
        'feature', 'create', 'Quests', '--color', '#10b981',
      ]);
      expect(featRes.exitCode).toBe(0);

      // 2. Build a full Popup from declarative JSON DSL
      const popupSpecPath = path.join(ws1, 'quest-popup.json');
      await fs.writeFile(
        popupSpecPath,
        JSON.stringify(
          {
            name: 'QuestRewardPopup',
            feature: 'Quests',
            kind: 'popup',
            popupOptions: {
              backdropColor: '#000000B3',
              closeOnBackdropClick: true,
              previewBackdropScreen: 'QuestsScreen',
            },
            children: [
              {
                name: 'Card',
                anchor: 'middle-center',
                size: [840, 520],
                components: [
                  { type: 'Image', color: '#1E293B' },
                  {
                    type: 'VerticalLayoutGroup',
                    padding: [40, 40, 40, 40],
                    spacing: 24,
                    childAlignment: 'MiddleCenter',
                    childControlWidth: true,
                    childForceExpandWidth: true,
                  },
                ],
                children: [
                  {
                    name: 'Title',
                    components: [
                      {
                        type: 'TMP_Text',
                        text: '<b>Quest Complete!</b>',
                        fontSize: 52,
                        color: '#FACC15',
                      },
                      { type: 'LayoutElement', preferredHeight: 72 },
                    ],
                  },
                  {
                    widget: 'Button',
                    name: 'ClaimBtn',
                    size: [420, 96],
                    components: [{ type: 'LayoutElement', preferredHeight: 96 }],
                    overrides: {
                      color: '#22C55E',
                      label: 'Claim Reward',
                      labelFontSize: 34,
                    },
                    transition: { action: 'closePopup' },
                  },
                ],
              },
            ],
          },
          null,
          2
        ),
        'utf8'
      );

      const buildRes = await runCli([
        '--root', ws1, '-p', projId, '--json',
        'screen', 'build', '--file', popupSpecPath,
      ]);
      expect(buildRes.exitCode).toBe(0);
      expect(buildRes.json?.data?.kind).toBe('popup');

      // 3. Add button on QuestsScreen, group as template, instantiate + override, connect flow
      const addBtn = await runCli([
        '--root', ws1, '-p', projId, '--json',
        'node', 'add', 'QuestsScreen',
        '--widget', 'Button', '--name', 'OpenQuestBtn',
        '--anchor', 'middle-center', '--size', '460,110',
      ]);
      expect(addBtn.exitCode).toBe(0);

      const setLabel = await runCli([
        '--root', ws1, '-p', projId, '--json',
        'comp', 'set', 'QuestsScreen', 'OpenQuestBtn/Text (TMP)', 'TMP_Text',
        '--set', 'text=Open Quest Reward', '--set', 'fontSize=36',
      ]);
      expect(setLabel.exitCode).toBe(0);

      const grp = await runCli([
        '--root', ws1, '-p', projId, '--json',
        'template', 'group', 'QuestsScreen', 'OpenQuestBtn', '--name', 'QuestCTA',
      ]);
      expect(grp.exitCode).toBe(0);

      const connect = await runCli([
        '--root', ws1, '-p', projId, '--json',
        'flow', 'connect', 'QuestsScreen', 'OpenQuestBtn',
        '--action', 'openPopup', '--target', 'QuestRewardPopup',
      ]);
      expect(connect.exitCode).toBe(0);

      // 4. Simulate flow headlessly via CLI
      const sim = await runCli([
        '--root', ws1, '-p', projId, '--json',
        'flow', 'simulate', 'Quests',
        '--click', 'OpenQuestBtn', '--click', 'Card/ClaimBtn',
      ]);
      expect(sim.exitCode).toBe(0);
      const history = sim.json?.data?.history as { popupStack: string[] }[];
      expect(history).toHaveLength(3);
      expect(history[1].popupStack).toHaveLength(1);
      expect(history[2].popupStack).toHaveLength(0);

      // 5. Add comment & reply (verifying comments are stripped on Unity export)
      const cmt = await runCli([
        '--root', ws1, '-p', projId, '--json',
        'comment', 'add', 'QuestRewardPopup',
        '--body', 'Verify gold icon spacing', '--category', 'spec', '--node', 'Card',
      ]);
      expect(cmt.exitCode).toBe(0);

      // 6. Multi-device audit via CLI
      const audit = await runCli([
        '--root', ws1, '-p', projId, '--json',
        'audit', '--all', '--devices', 'mobile-tall,iphone-se',
      ]);
      expect(audit.exitCode).toBe(0);
      expect(audit.json?.data?.ok).toBe(true);
      expect(audit.json?.data?.errorCount).toBe(0);

      // 7. Export Unity manifest JSON & portable ZIP
      const outJson = path.join(ws1, 'exports', 'RoundTripApp.uistudio.json');
      const outZip = path.join(ws1, 'exports', 'RoundTripApp.uistudio.zip');

      const expJson = await runCli([
        '--root', ws1, '-p', projId, '--json',
        'export', 'json', '--out', outJson,
      ]);
      expect(expJson.exitCode).toBe(0);

      const expZip = await runCli([
        '--root', ws1, '-p', projId, '--json',
        'export', 'zip', '--out', outZip,
      ]);
      expect(expZip.exitCode).toBe(0);
      const zipBuf = await fs.readFile(outZip);
      expect(zipBuf.subarray(0, 4).toString('hex')).toBe('504b0304'); // ZIP header

      // Comments must be stripped in Unity export manifest
      const exportedManifest = JSON.parse(await fs.readFile(outJson, 'utf8')) as {
        screens: Record<string, { name: string; comments?: unknown[] }>;
        transitions: Record<string, unknown>;
        prefabs: Record<string, unknown>;
      };
      for (const sc of Object.values(exportedManifest.screens)) {
        expect(sc.comments).toBeUndefined();
      }
      expect(Object.keys(exportedManifest.transitions).length).toBe(2);
      expect(Object.keys(exportedManifest.prefabs).length).toBe(1);

      // 8. Re-import manifest into a completely fresh workspace (ws2) and verify parity
      const reimport = await runCli([
        '--root', ws2, '--json',
        'project', 'import', outJson,
      ]);
      expect(reimport.exitCode).toBe(0);
      expect(reimport.json?.data?.name).toBe('RoundTripApp');

      const ws2Info = await runCli([
        '--root', ws2, '-p', 'RoundTripApp', '--json',
        'project', 'info',
      ]);
      expect(ws2Info.exitCode).toBe(0);
      const counts = ws2Info.json?.data?.counts as Record<string, number>;
      expect(counts.features).toBe(2); // Main + Quests
      expect(counts.screens).toBe(3); // MainScreen + QuestsScreen + QuestRewardPopup
      expect(counts.templates).toBe(1);
      expect(counts.transitions).toBe(2);

      // 9. Render screen PNG from re-imported project in ws2
      if (hasBrowser) {
        const outPng = path.join(ws2, 'renders', 'quest-popup.png');
        const outLayout = path.join(ws2, 'renders', 'quest-popup.layout.json');
        const render = await runCli([
          '--root', ws2, '-p', 'RoundTripApp', '--json',
          'render', 'screen', 'QuestRewardPopup',
          '--device', '540x1080',
          '--annotate',
          '--out', outPng,
          '--layout-out', outLayout,
        ]);
        expect(render.exitCode).toBe(0);
        const pngBuf = await fs.readFile(outPng);
        expect(pngBuf.subarray(0, 4).toString('hex')).toBe('89504e47');
        expect(readImageDimensions(pngBuf)).toEqual({ width: 540, height: 1080 });
      }
    },
    60000
  );

  it(
    'runs CLI processes against a live Bridge Server with WebSocket broadcasts and atomic batch rollback',
    async () => {
      const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'uistudio-live-e2e-'));
      cleanups.push(() => fs.rm(tmpRoot, { recursive: true, force: true }));

      const { server } = createBridgeServer({
        port: 0,
        projectsRoot: tmpRoot,
        configFilePath: path.join(tmpRoot, 'workspace.json'),
      });
      const port = await new Promise<number>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
          const addr = server.address();
          if (addr && typeof addr === 'object') resolve(addr.port);
          else reject(new Error('bind failed'));
        });
      });
      cleanups.push(() => new Promise<void>((r) => server.close(() => r())));

      const bridgeUrl = `http://127.0.0.1:${port}`;
      const wsEvents: { event: string; payload?: Record<string, unknown> }[] = [];
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      await new Promise<void>((resolve, reject) => {
        ws.addEventListener('open', () => resolve(), { once: true });
        ws.addEventListener('error', (e) => reject(e), { once: true });
      });
      ws.addEventListener('message', (ev) => {
        wsEvents.push(JSON.parse(String(ev.data)));
      });
      cleanups.push(async () => ws.close());

      // Probe status via CLI and create a clean project first
      const st = await runCli(['--bridge-url', bridgeUrl, '--json', 'status']);
      expect(st.exitCode).toBe(0);
      expect(st.json?.data?.mode).toBe('bridge');
      expect(st.json?.data?.bridgeOnline).toBe(true);

      const crLive = await runCli([
        '--bridge-url', bridgeUrl, '--json',
        'project', 'create', 'LiveBridgeApp',
      ]);
      expect(crLive.exitCode).toBe(0);

      // Atomic batch via CLI
      const batchFile = path.join(tmpRoot, 'ops.json');
      await fs.writeFile(
        batchFile,
        JSON.stringify([
          { op: 'screen.create', feature: 'Main', name: 'LiveBatchScreen', kind: 'screen' },
          { op: 'node.add', screen: 'LiveBatchScreen', widget: 'TMP_Text', name: 'Headline', size: [600, 80] },
          { op: 'comp.set', screen: 'LiveBatchScreen', node: 'Headline', type: 'TMP_Text', values: { text: 'Live Sync Works!', color: '#38BDF8' } },
        ]),
        'utf8'
      );

      const batchOk = await runCli([
        '--bridge-url', bridgeUrl, '--json',
        'batch', '--file', batchFile,
      ]);
      expect(batchOk.exitCode).toBe(0);
      expect(batchOk.json?.data?.stepCount).toBe(3);

      // Failing batch must return exit code 3 and roll back
      const badBatchFile = path.join(tmpRoot, 'bad-ops.json');
      await fs.writeFile(
        badBatchFile,
        JSON.stringify([
          { op: 'screen.create', feature: 'Main', name: 'ShouldRollbackScreen' },
          { op: 'node.delete', screen: 'ShouldRollbackScreen', node: 'DoesNotExist' },
        ]),
        'utf8'
      );
      const batchFail = await runCli([
        '--bridge-url', bridgeUrl, '--json',
        'batch', '--file', badBatchFile,
      ]);
      expect(batchFail.exitCode).toBe(3);
      expect(batchFail.json?.ok).toBe(false);

      // Verify ShouldRollbackScreen does NOT exist
      const listRes = await runCli(['--bridge-url', bridgeUrl, '--json', 'screen', 'list']);
      const screenNames = (listRes.json?.data as unknown as { name: string }[]).map((s) => s.name);
      expect(screenNames).toContain('LiveBatchScreen');
      expect(screenNames).not.toContain('ShouldRollbackScreen');

      await new Promise((r) => setTimeout(r, 120));
      expect(
        wsEvents.some(
          (e) =>
            e.event === 'project:saved' &&
            typeof e.payload?.originClientId === 'string' &&
            String(e.payload.originClientId).startsWith('cli_')
        )
      ).toBe(true);
    },
    30000
  );

  it.skipIf(!hasBrowser)(
    'executes full CLI Studio -> Web -> Edit HTML/CSS -> Web -> Studio round-trip preserving Unity metadata + rendering PNGs',
    async () => {
      const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'uistudio-web-rt-'));
      cleanups.push(() => fs.rm(tmpRoot, { recursive: true, force: true }));

      // 1. Create project & build MainScreen with Header + Title + ActionBtn
      const cr = await runCli(['--root', tmpRoot, '--json', 'project', 'create', 'WebRT']);
      expect(cr.exitCode).toBe(0);
      const projId = cr.json?.data?.id as string;

      const buildSpecPath = path.join(tmpRoot, 'main-screen.spec.json');
      await fs.writeFile(
        buildSpecPath,
        JSON.stringify({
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
                  components: [{ type: 'TMP_Text', text: 'MAIN LOBBY', fontSize: 52 }],
                },
              ],
            },
            {
              widget: 'Button',
              name: 'ActionBtn',
              anchor: 'bottom-center',
              pos: [0, 120],
              size: [460, 120],
            },
          ],
        }),
        'utf8'
      );
      const built = await runCli([
        '--root', tmpRoot, '-p', projId, '--json',
        'screen', 'build', '--file', buildSpecPath, '--replace',
      ]);
      expect(built.exitCode).toBe(0);

      // Inject custom Unity MonoBehaviour preserved data onto MainScreen's Header
      const backend = await StudioBackend.connect({ projectsRoot: tmpRoot, offline: true });
      const proj = await backend.loadProject(projId);
      const shop = Object.values(proj.screens).find((s) => s.name === 'MainScreen')!;
      const headerNode = Object.values(shop.nodes).find((n) => n.name === 'Header')!;
      headerNode.unityPreservedData = {
        tag: 'MainHeader',
        layer: 5,
        customComponents: [
          {
            typeName: 'Game.UI.ShopHeaderController',
            shortName: 'ShopHeaderController',
            serializedJson: '{"animateOnShow":true}',
          },
        ],
      };
      await backend.saveProject(proj);

      // 2. Studio -> Web export (directory mode + single-file mode)
      const webDir = path.join(tmpRoot, 'web-export');
      const expDir = await runCli([
        '--root', tmpRoot, '-p', projId, '--json',
        'web', 'export', 'MainScreen', '--out-dir', webDir,
      ]);
      expect(expDir.exitCode).toBe(0);

      const singleFile = path.join(tmpRoot, 'shop-single.html');
      const expSingle = await runCli([
        '--root', tmpRoot, '-p', projId, '--json',
        'web', 'export', 'MainScreen', '--single-file', singleFile,
      ]);
      expect(expSingle.exitCode).toBe(0);
      const singleHtml = await fs.readFile(singleFile, 'utf8');
      expect(singleHtml).toContain('id="uistudio-meta"');

      // 3. Simulate AI editing the exported HTML & CSS:
      //    - Change title text
      //    - Inject a rounded gradient PromoBadge
      //    - Inject a BackBtn with data-transition="goBack"
      const htmlPath = path.join(webDir, 'index.html');
      const cssPath = path.join(webDir, 'styles.css');
      let html = await fs.readFile(htmlPath, 'utf8');
      html = html.replace('MAIN LOBBY', 'MAIN LOBBY PRO');
      const lastRootClose = html.lastIndexOf('</div>\n    </div>\n  </div>');
      expect(lastRootClose).toBeGreaterThan(0);
      html =
        html.slice(0, lastRootClose) +
        `\n        <div class="promo-badge" data-name="PromoBadge" data-anchor="top-right">NEW 2X</div>` +
        `\n        <button class="back-btn" type="button" data-name="BackBtn" data-anchor="top-left" data-transition="goBack">Back</button>\n      ` +
        html.slice(lastRootClose);
      await fs.writeFile(htmlPath, html, 'utf8');

      const extraCss = `
.promo-badge {
  position: absolute; right: 32px; top: 32px; width: 200px; height: 64px;
  border-radius: 32px;
  background: linear-gradient(135deg, #f59e0b, #ef4444);
  color: #ffffff; font-size: 28px; font-weight: 700;
  display: flex; align-items: center; justify-content: center;
}
.back-btn {
  position: absolute; left: 32px; top: 32px; width: 140px; height: 64px;
  border: 2px solid #475569; border-radius: 16px;
  background: #0f172a; color: #f8fafc; font-size: 26px; font-weight: 600;
}
`;
      await fs.appendFile(cssPath, extraCss, 'utf8');

      // 4. Run `uistudio web check` before importing
      const check = await runCli([
        '--root', tmpRoot, '-p', projId, '--json',
        'web', 'check', htmlPath, '--css-visuals', 'approximate',
      ]);
      expect(check.exitCode).toBe(0);
      const checkReport = check.json?.data?.compatibilityReport as {
        approximatedNodes: number;
        autoSplitNodes: number;
      };
      expect(checkReport.approximatedNodes).toBeGreaterThanOrEqual(2);
      expect(checkReport.autoSplitNodes).toBeGreaterThanOrEqual(2);

      // 5. Re-import with `--merge --css-visuals rasterize`
      const imp = await runCli([
        '--root', tmpRoot, '-p', projId, '--json',
        'web', 'import', htmlPath,
        '--screen', 'MainScreen',
        '--merge',
        '--css-visuals', 'rasterize',
      ]);
      expect(imp.exitCode).toBe(0);
      expect(imp.json?.data?.mergedPreservedNodes).toBeGreaterThanOrEqual(1);
      const rasterStats = imp.json?.data?.rasterizedSprites as { generated: number };
      expect(rasterStats.generated).toBeGreaterThanOrEqual(2);

      // 6. Verify updated screen in Studio via CLI + Disk
      const tree = await runCli([
        '--root', tmpRoot, '-p', projId,
        'screen', 'tree', 'MainScreen',
      ]);
      expect(tree.exitCode).toBe(0);
      expect(tree.stdout).toContain('MAIN LOBBY PRO');
      expect(tree.stdout).toContain('PromoBadge');
      expect(tree.stdout).toContain('BackBtn');
      expect(tree.stdout).toContain('Button -> goBack');

      // Verify custom Unity MonoBehaviour preserved on Header!
      const reloaded = await backend.loadProject(projId);
      const reloadedHeader = reloaded.screens[shop.id].nodes[headerNode.id];
      expect(reloadedHeader?.unityPreservedData?.tag).toBe('MainHeader');
      expect(
        reloadedHeader?.unityPreservedData?.customComponents?.[0]?.shortName
      ).toBe('ShopHeaderController');

      // Verify zero audit errors after round-trip
      const audit = await runCli([
        '--root', tmpRoot, '-p', projId, '--json',
        'audit', 'MainScreen',
      ]);
      expect(audit.exitCode).toBe(0);
      expect(audit.json?.data?.errorCount).toBe(0);

      // 7. Render the round-tripped screen back to PNG via CLI!
      const renderedPng = path.join(tmpRoot, 'shop-after-web-rt.png');
      const renderRes = await runCli([
        '--root', tmpRoot, '-p', projId, '--json',
        'render', 'screen', 'MainScreen',
        '--device', '540x1080',
        '--out', renderedPng,
      ]);
      expect(renderRes.exitCode).toBe(0);
      const pngBytes = await fs.readFile(renderedPng);
      expect(pngBytes.subarray(0, 4).toString('hex')).toBe('89504e47');
      expect(readImageDimensions(pngBytes)).toEqual({ width: 540, height: 1080 });
    },
    60000
  );

  it.skipIf(!hasBrowser)(
    'executes greenfield Web -> Studio flow (web template -> Grid + Inputs + Dedup Cards + Script Sandbox -> strict block -> rasterize import -> render -> export zip)',
    async () => {
      const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'uistudio-web-gf-'));
      cleanups.push(() => fs.rm(tmpRoot, { recursive: true, force: true }));

      const cr = await runCli(['--root', tmpRoot, '--json', 'project', 'create', 'GreenfieldWeb']);
      expect(cr.exitCode).toBe(0);
      const projId = cr.json?.data?.id as string;

      // 1. Generate starter template via CLI
      const tplPath = path.join(tmpRoot, 'season-pass.html');
      const tplRes = await runCli([
        '--root', tmpRoot, '-p', projId, '--json',
        'web', 'template', '--kind', 'popup', '--name', 'SeasonPassPopup', '--out', tplPath,
      ]);
      expect(tplRes.exitCode).toBe(0);
      expect((await fs.readFile(tplPath, 'utf8'))).toContain('data-uistudio-root');

      // 2. Write rich AI-authored HTML/CSS popup with:
      //    - Responsive top-stretch header (tests dual-viewport anchor inference!)
      //    - 2-column uniform CSS Grid with 4 identical rounded cards (tests GridLayoutGroup + SHA-256 sprite dedup!)
      //    - <input type="text">, <input type="checkbox">, <select>, <button>
      //    - Malicious <script> that MUST be blocked by default sandbox!
      await fs.writeFile(
        tplPath,
        `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: sans-serif; }
    [data-uistudio-root] { position: relative; width: 1080px; height: 2160px; background: #0f172a; }
    .top-bar {
      position: absolute; left: 0; right: 0; top: 0; height: 140px;
      background: #1e293b; color: #f8fafc; font-size: 44px; font-weight: 700;
      display: flex; align-items: center; justify-content: center;
    }
    .tier-grid {
      position: absolute; left: 100px; top: 200px; width: 880px;
      display: grid; grid-template-columns: 420px 420px; grid-auto-rows: 220px; gap: 40px;
    }
    .tier-card {
      background: #1e3a5f; border-radius: 24px; border: 2px solid #38bdf8;
      color: #ffffff; font-size: 32px; font-weight: 700; padding: 24px;
      display: flex; align-items: center; justify-content: center;
    }
    .controls {
      position: absolute; left: 100px; top: 740px; width: 880px;
      display: flex; flex-direction: column; gap: 28px;
    }
    .code-input { width: 880px; height: 84px; font-size: 30px; }
    .opt-row { display: flex; flex-direction: row; gap: 24px; align-items: center; height: 72px; }
    .chk { width: 48px; height: 48px; }
    .plan-select { width: 420px; height: 72px; font-size: 28px; }
    .buy-btn {
      position: absolute; left: 240px; bottom: 140px; width: 600px; height: 108px;
      border: none; border-radius: 24px; background: #22c55e;
      color: #ffffff; font-size: 38px; font-weight: 700;
    }
  </style>
</head>
<body>
  <script>document.body.innerHTML = '<div data-uistudio-root="1"><div>HACKED</div></div>';</script>
  <div data-uistudio-root="1" data-screen-kind="popup">
    <div class="top-bar" data-name="TopBar">SEASON PASS</div>
    <div class="tier-grid" data-name="TierGrid">
      <div class="tier-card" data-name="Tier1">Tier 1: Skin</div>
      <div class="tier-card" data-name="Tier2">Tier 2: 500 Gems</div>
      <div class="tier-card" data-name="Tier3">Tier 3: Mount</div>
      <div class="tier-card" data-name="Tier4">Tier 4: Emote</div>
    </div>
    <div class="controls" data-name="FormControls">
      <input class="code-input" type="text" data-name="CreatorCodeInput" placeholder="Creator code" value="HERO10" />
      <div class="opt-row" data-name="OptionsRow">
        <input class="chk" type="checkbox" data-name="AutoRenewToggle" checked />
        <select class="plan-select" data-name="PlanDropdown">
          <option>Standard Pass</option>
          <option>Deluxe Bundle</option>
        </select>
      </div>
    </div>
    <button class="buy-btn" type="button" data-name="UnlockBtn" data-transition="closePopup">Unlock Pass</button>
  </div>
</body>
</html>`,
        'utf8'
      );

      // 3. Verify --css-visuals strict blocks with exit code 4
      const strictRes = await runCli([
        '--root', tmpRoot, '-p', projId, '--json',
        'web', 'import', tplPath,
        '--feature', 'Main', '--name', 'BlockedPass', '--kind', 'popup',
        '--css-visuals', 'strict', '--dry-run',
      ]);
      expect(strictRes.exitCode).toBe(4);
      expect(strictRes.json?.error?.code).toBe('WEB_IMPORT_STRICT_BLOCKED');

      // 4. Import with --css-visuals rasterize + --infer-anchors
      const impRes = await runCli([
        '--root', tmpRoot, '-p', projId, '--json',
        'web', 'import', tplPath,
        '--feature', 'Main', '--name', 'SeasonPassPopup', '--kind', 'popup',
        '--css-visuals', 'rasterize',
      ]);
      expect(impRes.exitCode).toBe(0);

      // 4 identical rounded tier cards -> at least 3 deduplicated via SHA-256!
      const raster = impRes.json?.data?.rasterizedSprites as {
        generated: number;
        deduplicated: number;
      };
      expect(raster.generated).toBeGreaterThanOrEqual(2);
      expect(raster.deduplicated).toBeGreaterThanOrEqual(3);

      // 5. Inspect generated Unity hierarchy via CLI
      const tree = await runCli([
        '--root', tmpRoot, '-p', projId,
        'screen', 'tree', 'SeasonPassPopup',
      ]);
      expect(tree.exitCode).toBe(0);
      expect(tree.stdout).not.toContain('HACKED'); // Script sandbox blocked <script>!
      expect(tree.stdout).toContain('TopBar');
      expect(tree.stdout).toContain('GridLayoutGroup');
      expect(tree.stdout).toContain('TMP_InputField');
      expect(tree.stdout).toContain('Toggle');
      expect(tree.stdout).toContain('TMP_Dropdown');
      expect(tree.stdout).toContain('Button -> closePopup');

      // Verify TopBar inferred horizontal stretch (anchorMin.x=0, anchorMax.x=1)
      const topBarRes = await runCli([
        '--root', tmpRoot, '-p', projId, '--json',
        'node', 'get', 'SeasonPassPopup', 'TopBar',
      ]);
      expect(topBarRes.exitCode).toBe(0);
      const topRt = topBarRes.json?.data?.rectTransform as {
        anchorMin: { x: number; y: number };
        anchorMax: { x: number; y: number };
      };
      expect(topRt.anchorMin.x).toBe(0);
      expect(topRt.anchorMax.x).toBe(1);

      // 6. Audit, render PNG, and export portable Unity ZIP bundle
      const audit = await runCli([
        '--root', tmpRoot, '-p', projId, '--json',
        'audit', 'SeasonPassPopup', '--devices', 'mobile-tall,iphone-se',
      ]);
      expect(audit.exitCode).toBe(0);
      expect(audit.json?.data?.errorCount).toBe(0);

      const outPng = path.join(tmpRoot, 'season-pass-render.png');
      const renderRes = await runCli([
        '--root', tmpRoot, '-p', projId, '--json',
        'render', 'screen', 'SeasonPassPopup',
        '--device', '540x1080',
        '--out', outPng,
      ]);
      expect(renderRes.exitCode).toBe(0);
      const pngBuf = await fs.readFile(outPng);
      expect(pngBuf.subarray(0, 4).toString('hex')).toBe('89504e47');

      const outZip = path.join(tmpRoot, 'season-pass.uistudio.zip');
      const zipRes = await runCli([
        '--root', tmpRoot, '-p', projId, '--json',
        'export', 'zip', '--out', outZip,
      ]);
      expect(zipRes.exitCode).toBe(0);
      const bundled = zipRes.json?.data?.bundledFiles as string[];
      // Rasterized CSS sprites must be included in the portable Unity ZIP!
      expect(bundled.length).toBeGreaterThanOrEqual(2);
    },
    60000
  );
});
