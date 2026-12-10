import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CURRENT_SHELL_ABI_VERSION } from '../src/updater/manifest.js';
import { buildUpdatePack } from '../src/updater/packBuilder.js';
import { getReleaseDir } from '../src/updater/paths.js';
import {
  loadUpdateState,
  markBootHealthy,
  MAX_BOOT_ATTEMPTS,
  quarantineFailedBoot,
  registerPendingRelease,
  resolveBootRelease,
  type BundledPaths,
} from '../src/updater/releaseStore.js';
import { HybridUpdateManager } from '../src/updater/updateManager.js';

const tempDirs: string[] = [];
const activeServers: http.Server[] = [];

afterEach(async () => {
  while (activeServers.length > 0) {
    const srv = activeServers.pop()!;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createFakeStagedRelease(
  updatesRoot: string,
  version: string,
  shellAbiVersion: number = CURRENT_SHELL_ABI_VERSION
) {
  const dir = getReleaseDir(updatesRoot, version);
  fs.mkdirSync(path.join(dir, 'runtime'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'web-editor'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'unity-package'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'cli'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'runtime', 'app-runtime.cjs'), 'module.exports = {};');
  fs.writeFileSync(path.join(dir, 'web-editor', 'index.html'), '<html></html>');
  fs.writeFileSync(
    path.join(dir, 'unity-package', 'package.json'),
    JSON.stringify({ version })
  );
  fs.writeFileSync(path.join(dir, 'cli', 'uistudio.cjs'), '// cli');
  fs.writeFileSync(path.join(dir, 'CLI.md'), '# CLI');
  fs.writeFileSync(
    path.join(dir, 'manifest.json'),
    JSON.stringify({ formatVersion: 1, version, shellAbiVersion })
  );
  return dir;
}

function makeBundledPaths(baseDir: string, version: string): BundledPaths {
  return {
    version,
    shellVersion: version,
    shellAbiVersion: CURRENT_SHELL_ABI_VERSION,
    runtimePath: path.join(baseDir, 'bundled-runtime.cjs'),
    webDistDir: path.join(baseDir, 'bundled-web'),
    bundledUnityPackageDir: path.join(baseDir, 'bundled-unity'),
    cliScriptPath: path.join(baseDir, 'bundled-cli.cjs'),
    cliDocPath: path.join(baseDir, 'CLI.md'),
    bundledManifestPath: null,
  };
}

describe('Release store, crash-loop rollback & HybridUpdateManager', () => {
  it('promotes a pending release on healthy boot and prunes older releases keeping at most 2', () => {
    const work = createTempDir('uistudio-store-');
    const updatesRoot = path.join(work, 'updates');
    const bundled = makeBundledPaths(work, '1.4.0');

    // Stage 1.4.1 and promote
    createFakeStagedRelease(updatesRoot, '1.4.1');
    registerPendingRelease('1.4.1', updatesRoot);
    const boot1 = resolveBootRelease(bundled, updatesRoot);
    expect(boot1.source).toBe('staged');
    expect(boot1.version).toBe('1.4.1');
    expect(boot1.isPendingCandidate).toBe(true);
    markBootHealthy('1.4.1', bundled.version, updatesRoot);

    // Stage 1.4.2 and promote
    createFakeStagedRelease(updatesRoot, '1.4.2');
    registerPendingRelease('1.4.2', updatesRoot);
    resolveBootRelease(bundled, updatesRoot);
    markBootHealthy('1.4.2', bundled.version, updatesRoot);

    // Stage 1.4.3 and promote -> 1.4.1 should be garbage collected!
    createFakeStagedRelease(updatesRoot, '1.4.3');
    registerPendingRelease('1.4.3', updatesRoot);
    resolveBootRelease(bundled, updatesRoot);
    markBootHealthy('1.4.3', bundled.version, updatesRoot);

    const state = loadUpdateState(updatesRoot);
    expect(state.activeVersion).toBe('1.4.3');
    expect(state.previousGoodVersion).toBe('1.4.2');
    expect(state.pendingVersion).toBeNull();
    expect(fs.existsSync(getReleaseDir(updatesRoot, '1.4.3'))).toBe(true);
    expect(fs.existsSync(getReleaseDir(updatesRoot, '1.4.2'))).toBe(true);
    expect(fs.existsSync(getReleaseDir(updatesRoot, '1.4.1'))).toBe(false);
  });

  it('automatically rolls back and quarantines a pending version after repeated boot crashes', () => {
    const work = createTempDir('uistudio-rollback-');
    const updatesRoot = path.join(work, 'updates');
    const bundled = makeBundledPaths(work, '1.4.0');

    createFakeStagedRelease(updatesRoot, '1.4.1');
    registerPendingRelease('1.4.1', updatesRoot);
    resolveBootRelease(bundled, updatesRoot);
    markBootHealthy('1.4.1', bundled.version, updatesRoot);

    // Bad pending release 1.4.2 never calls markBootHealthy
    createFakeStagedRelease(updatesRoot, '1.4.2');
    registerPendingRelease('1.4.2', updatesRoot);

    for (let i = 0; i < MAX_BOOT_ATTEMPTS; i++) {
      const attempt = resolveBootRelease(bundled, updatesRoot);
      expect(attempt.version).toBe('1.4.2');
    }

    // Next boot automatically quarantines 1.4.2 and falls back to 1.4.1!
    const recovered = resolveBootRelease(bundled, updatesRoot);
    expect(recovered.source).toBe('staged');
    expect(recovered.version).toBe('1.4.1');
    expect(recovered.rollbackNotice?.failedVersion).toBe('1.4.2');
    expect(recovered.rollbackNotice?.restoredVersion).toBe('1.4.1');

    const state = loadUpdateState(updatesRoot);
    expect(state.badVersions).toContain('1.4.2');
    expect(state.pendingVersion).toBeNull();
  });

  it('quarantines immediately on synchronous startup failure via quarantineFailedBoot', () => {
    const work = createTempDir('uistudio-quarantine-');
    const updatesRoot = path.join(work, 'updates');
    const bundled = makeBundledPaths(work, '1.4.0');

    createFakeStagedRelease(updatesRoot, '1.4.1');
    registerPendingRelease('1.4.1', updatesRoot);

    const notice = quarantineFailedBoot(
      '1.4.1',
      'SyntaxError in runtime',
      bundled.version,
      updatesRoot
    );
    expect(notice.failedVersion).toBe('1.4.1');
    expect(notice.restoredVersion).toBe('1.4.0');

    const next = resolveBootRelease(bundled, updatesRoot);
    expect(next.source).toBe('bundled');
    expect(next.version).toBe('1.4.0');
  });

  it('supersedes older staged releases when a newer full installer is installed', () => {
    const work = createTempDir('uistudio-supersede-');
    const updatesRoot = path.join(work, 'updates');

    createFakeStagedRelease(updatesRoot, '1.4.2');
    registerPendingRelease('1.4.2', updatesRoot);
    resolveBootRelease(makeBundledPaths(work, '1.4.0'), updatesRoot);
    markBootHealthy('1.4.2', '1.4.0', updatesRoot);

    // User later installs full 2.0.0 installer
    const boot = resolveBootRelease(makeBundledPaths(work, '2.0.0'), updatesRoot);
    expect(boot.source).toBe('bundled');
    expect(boot.version).toBe('2.0.0');
    expect(fs.existsSync(getReleaseDir(updatesRoot, '1.4.2'))).toBe(false);
  });

  it('HybridUpdateManager downloads compatible app-diff and detects shell-update-required on ABI bump', async () => {
    const work = createTempDir('uistudio-mgr-');
    const updatesRoot = path.join(work, 'updates');
    const payloadSrc = path.join(work, 'payload');
    const feedDir = path.join(work, 'feed');
    fs.mkdirSync(path.join(payloadSrc, 'runtime'), { recursive: true });
    fs.mkdirSync(path.join(payloadSrc, 'web-editor'), { recursive: true });
    fs.mkdirSync(path.join(payloadSrc, 'unity-package'), { recursive: true });
    fs.mkdirSync(path.join(payloadSrc, 'cli'), { recursive: true });
    fs.writeFileSync(path.join(payloadSrc, 'runtime', 'app-runtime.cjs'), 'module.exports = {};');
    fs.writeFileSync(path.join(payloadSrc, 'web-editor', 'index.html'), '<h1>v1.4.1</h1>');
    fs.writeFileSync(path.join(payloadSrc, 'unity-package', 'package.json'), '{"version":"1.4.1"}');
    fs.writeFileSync(path.join(payloadSrc, 'cli', 'uistudio.cjs'), '// cli 1.4.1');

    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const files = [
      { manifestPath: 'runtime/app-runtime.cjs', sourcePath: path.join(payloadSrc, 'runtime', 'app-runtime.cjs') },
      { manifestPath: 'web-editor/index.html', sourcePath: path.join(payloadSrc, 'web-editor', 'index.html') },
      { manifestPath: 'unity-package/package.json', sourcePath: path.join(payloadSrc, 'unity-package', 'package.json') },
      { manifestPath: 'cli/uistudio.cjs', sourcePath: path.join(payloadSrc, 'cli', 'uistudio.cjs') },
    ];

    buildUpdatePack({
      version: '1.4.1',
      minShellVersion: '1.4.0',
      shellAbiVersion: CURRENT_SHELL_ABI_VERSION,
      electronVersion: '35.7.5',
      releaseNotes: '- Added incremental auto-updater',
      files,
      packOutDir: feedDir,
      privateKeyPem: privateKey,
    });

    const server = http.createServer((req, res) => {
      const name = path.basename((req.url ?? '/').split('?')[0]);
      const abs = path.join(feedDir, name);
      if (!fs.existsSync(abs)) {
        res.writeHead(404);
        res.end();
        return;
      }
      const data = fs.readFileSync(abs);
      const range = req.headers.range;
      if (typeof range === 'string') {
        const m = /^bytes=(\d+)-(\d+)$/.exec(range);
        if (m) {
          const s = Number(m[1]);
          const e = Math.min(Number(m[2]), data.length - 1);
          const slice = data.subarray(s, e + 1);
          res.writeHead(206, {
            'Content-Range': `bytes ${s}-${e}/${data.length}`,
            'Content-Length': slice.length,
          });
          res.end(slice);
          return;
        }
      }
      res.writeHead(200, { 'Content-Length': data.length });
      res.end(data);
    });
    activeServers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('port bind failed');
    const feedUrl = `http://127.0.0.1:${addr.port}`;

    // 1. Compatible app-diff auto-download
    const mgr = new HybridUpdateManager({
      currentVersion: '1.4.0',
      shellVersion: '1.4.0',
      bundledVersion: '1.4.0',
      isPackaged: true,
      platform: 'darwin',
      arch: 'arm64',
      isMacSigned: false,
      updatesRootDir: updatesRoot,
      localSources: [],
      publicKeyPem: publicKey,
      customFeedBaseUrl: feedUrl,
    });

    const snap = await mgr.checkForUpdates({ autoDownload: true, manual: true });
    expect(snap.phase).toBe('ready-to-install');
    expect(snap.availableVersion).toBe('1.4.1');
    expect(snap.installKind).toBe('app-diff');
    expect(loadUpdateState(updatesRoot).pendingVersion).toBe('1.4.1');

    // 2. Shell ABI bump -> shell-update-required with exact macOS arm64 DMG download URL
    buildUpdatePack({
      version: '2.0.0',
      minShellVersion: '2.0.0',
      shellAbiVersion: CURRENT_SHELL_ABI_VERSION + 1,
      electronVersion: '37.0.0',
      files,
      packOutDir: feedDir,
      privateKeyPem: privateKey,
    });

    const mgrMac = new HybridUpdateManager({
      currentVersion: '1.4.1',
      shellVersion: '1.4.0',
      bundledVersion: '1.4.0',
      isPackaged: true,
      platform: 'darwin',
      arch: 'arm64',
      isMacSigned: false,
      updatesRootDir: updatesRoot,
      localSources: [],
      publicKeyPem: publicKey,
      customFeedBaseUrl: feedUrl,
    });

    const shellSnap = await mgrMac.checkForUpdates({ autoDownload: true, manual: true });
    expect(shellSnap.phase).toBe('shell-update-required');
    expect(shellSnap.availableVersion).toBe('2.0.0');
    expect(shellSnap.installKind).toBe('manual-download');
    expect(shellSnap.downloadUrl).toContain('Unity-UI-Studio-2.0.0-mac-arm64.dmg');

    // 3. openReleasePage only opens URLs belonging to the configured repository
    const opened: string[] = [];
    const mgrSecurity = new HybridUpdateManager({
      currentVersion: '1.4.0',
      shellVersion: '1.4.0',
      bundledVersion: '1.4.0',
      isPackaged: true,
      updatesRootDir: updatesRoot,
      localSources: [],
      publicKeyPem: publicKey,
      onOpenExternalUrl: async (u) => {
        opened.push(u);
      },
    });
    await mgrSecurity.openReleasePage('https://github.com/evil/repo/releases/latest');
    await mgrSecurity.openReleasePage('file:///C:/Windows/System32/calc.exe');
    await mgrSecurity.openReleasePage('https://github.com/LeGustaVinho/unity-ui-studio/releases/tag/v2.0.0');
    expect(opened).toEqual([
      'https://github.com/LeGustaVinho/unity-ui-studio/releases/tag/v2.0.0',
    ]);
  });

  it('dismisses persisted rollback notice and re-validates corrupted pending folders', () => {
    const work = createTempDir('uistudio-dismiss-');
    const updatesRoot = path.join(work, 'updates');

    // Simulate rollback notice persisted in state.json
    const notice = quarantineFailedBoot('1.4.1', 'Boot crash', '1.4.0', updatesRoot);
    // Register a pending version whose folder does NOT exist on disk
    registerPendingRelease('1.4.2', updatesRoot);

    const mgr = new HybridUpdateManager({
      currentVersion: '1.4.0',
      shellVersion: '1.4.0',
      bundledVersion: '1.4.0',
      isPackaged: true,
      updatesRootDir: updatesRoot,
      localSources: [],
      publicKeyPem: null,
      rollbackNotice: notice,
    });

    // Must NOT report ready-to-install when pending folder is missing on disk
    expect(mgr.getSnapshot().phase).toBe('idle');
    expect(mgr.getSnapshot().rollbackNotice?.failedVersion).toBe('1.4.1');

    // Dismissing clears both snapshot and persisted state.json
    const cleared = mgr.dismissRollbackNotice();
    expect(cleared.rollbackNotice).toBeNull();
    expect(loadUpdateState(updatesRoot).lastRollback).toBeNull();
  });
});
