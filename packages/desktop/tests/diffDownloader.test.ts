import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { sha256Buffer } from '../src/updater/chunker.js';
import {
  downloadAndStageIncrementalUpdate,
  type LocalReuseSource,
} from '../src/updater/diffDownloader.js';
import { buildUpdatePack, type PackSourceFile } from '../src/updater/packBuilder.js';

function makeDeterministicPayload(size: number, seed: string): Buffer {
  const out = Buffer.allocUnsafe(size);
  let offset = 0;
  let block = 0;
  while (offset < size) {
    const digest = crypto
      .createHash('sha256')
      .update(`${seed}:${block++}`)
      .digest();
    const len = Math.min(digest.length, size - offset);
    digest.copy(out, offset, 0, len);
    offset += len;
  }
  return out;
}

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

async function startPackServer(
  packBuffer: Buffer,
  options: { supportRange: boolean; corruptOffset?: number }
): Promise<{ url: string; getBytesSent: () => number; getRequestCount: () => number }> {
  let bytesSent = 0;
  let requestCount = 0;

  const server = http.createServer((req, res) => {
    requestCount++;
    const bufToServe =
      options.corruptOffset !== undefined
        ? Buffer.concat([
            packBuffer.subarray(0, options.corruptOffset),
            Buffer.from([packBuffer[options.corruptOffset] ^ 0xff]),
            packBuffer.subarray(options.corruptOffset + 1),
          ])
        : packBuffer;

    const rangeHeader = req.headers.range;
    if (options.supportRange && typeof rangeHeader === 'string') {
      const m = /^bytes=(\d+)-(\d+)$/.exec(rangeHeader);
      if (m) {
        const start = Number(m[1]);
        const end = Math.min(Number(m[2]), bufToServe.length - 1);
        const slice = bufToServe.subarray(start, end + 1);
        bytesSent += slice.length;
        res.writeHead(206, {
          'Content-Type': 'application/octet-stream',
          'Content-Range': `bytes ${start}-${end}/${bufToServe.length}`,
          'Content-Length': slice.length,
        });
        res.end(slice);
        return;
      }
    }

    bytesSent += bufToServe.length;
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': bufToServe.length,
    });
    res.end(bufToServe);
  });

  activeServers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind port');
  return {
    url: `http://127.0.0.1:${addr.port}/pack`,
    getBytesSent: () => bytesSent,
    getRequestCount: () => requestCount,
  };
}

describe('Incremental diff downloader (HTTP Range + FastCDC chunk reuse)', () => {
  it('downloads only changed chunks even when Vite renames JS bundle filename', async () => {
    const work = createTempDir('uistudio-diff-');
    const v1Dir = path.join(work, 'v1');
    const v2Dir = path.join(work, 'v2');
    const packOutDir = path.join(work, 'pack-v2');
    const updatesRoot = path.join(work, 'updates');

    fs.mkdirSync(path.join(v1Dir, 'runtime'), { recursive: true });
    fs.mkdirSync(path.join(v1Dir, 'cli'), { recursive: true });
    fs.mkdirSync(path.join(v1Dir, 'web-editor', 'assets'), { recursive: true });
    fs.mkdirSync(path.join(v1Dir, 'unity-package'), { recursive: true });

    fs.mkdirSync(path.join(v2Dir, 'runtime'), { recursive: true });
    fs.mkdirSync(path.join(v2Dir, 'cli'), { recursive: true });
    fs.mkdirSync(path.join(v2Dir, 'web-editor', 'assets'), { recursive: true });
    fs.mkdirSync(path.join(v2Dir, 'unity-package'), { recursive: true });

    // Shared large unchanged files
    const runtimeBuf = makeDeterministicPayload(600 * 1024, 'runtime-v1');
    const cliBuf = makeDeterministicPayload(500 * 1024, 'cli-v1');
    fs.writeFileSync(path.join(v1Dir, 'runtime', 'app-runtime.cjs'), runtimeBuf);
    fs.writeFileSync(path.join(v2Dir, 'runtime', 'app-runtime.cjs'), runtimeBuf);
    fs.writeFileSync(path.join(v1Dir, 'cli', 'uistudio.cjs'), cliBuf);
    fs.writeFileSync(path.join(v2Dir, 'cli', 'uistudio.cjs'), cliBuf);

    // 10 Unity package files (9 unchanged, 1 edited)
    for (let i = 0; i < 10; i++) {
      const content = `// Unity C# script ${i}\npublic class Script${i} {}`;
      fs.writeFileSync(path.join(v1Dir, 'unity-package', `Script${i}.cs`), content);
      fs.writeFileSync(
        path.join(v2Dir, 'unity-package', `Script${i}.cs`),
        i === 4 ? `${content}\n// bugfix` : content
      );
    }
    fs.writeFileSync(
      path.join(v1Dir, 'unity-package', 'package.json'),
      JSON.stringify({ version: '1.4.0' })
    );
    fs.writeFileSync(
      path.join(v2Dir, 'unity-package', 'package.json'),
      JSON.stringify({ version: '1.4.1' })
    );

    // Large Vite bundle (900 KB) with small edit in the middle AND renamed filename!
    const webJsV1 = makeDeterministicPayload(900 * 1024, 'vite-bundle');
    const mid = Math.floor(webJsV1.length / 2);
    const webJsV2 = Buffer.concat([
      webJsV1.subarray(0, mid),
      Buffer.from('/* small UI bugfix */'),
      webJsV1.subarray(mid),
    ]);

    fs.writeFileSync(
      path.join(v1Dir, 'web-editor', 'index.html'),
      '<script src="/assets/index-OLDHASH.js"></script>'
    );
    fs.writeFileSync(
      path.join(v1Dir, 'web-editor', 'assets', 'index-OLDHASH.js'),
      webJsV1
    );

    fs.writeFileSync(
      path.join(v2Dir, 'web-editor', 'index.html'),
      '<script src="/assets/index-NEWHASH.js"></script>'
    );
    fs.writeFileSync(
      path.join(v2Dir, 'web-editor', 'assets', 'index-NEWHASH.js'),
      webJsV2
    );

    const { privateKey } = crypto.generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const collectAll = (baseDir: string): PackSourceFile[] => {
      const out: PackSourceFile[] = [];
      const walk = (d: string, prefix: string) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const abs = path.join(d, e.name);
          const rel = prefix ? `${prefix}/${e.name}` : e.name;
          if (e.isDirectory()) walk(abs, rel);
          else out.push({ manifestPath: rel, sourcePath: abs });
        }
      };
      walk(baseDir, '');
      return out;
    };

    // Build baseline bundled-manifest.json for v1
    const v1ManifestPath = path.join(work, 'v1-bundled-manifest.json');
    buildUpdatePack({
      version: '1.4.0',
      electronVersion: '35.7.5',
      files: collectAll(v1Dir),
      bundledManifestOutPath: v1ManifestPath,
    });

    // Build signed pack for v2
    const v2Pack = buildUpdatePack({
      version: '1.4.1',
      minShellVersion: '1.4.0',
      electronVersion: '35.7.5',
      files: collectAll(v2Dir),
      packOutDir,
      privateKeyPem: privateKey,
    });

    const packBuf = fs.readFileSync(v2Pack.packPath!);
    const srv = await startPackServer(packBuf, { supportRange: true });

    const localSources: LocalReuseSource[] = [
      {
        manifestPath: v1ManifestPath,
        resolveFilePath: (rel) => path.join(v1Dir, ...rel.split('/')),
      },
    ];

    const result = await downloadAndStageIncrementalUpdate({
      manifest: v2Pack.signedManifest!,
      packUrl: srv.url,
      updatesRootDir: updatesRoot,
      localSources,
    });

    // Huge bandwidth savings: transferred bytes << full pack bytes!
    expect(srv.getBytesSent()).toBeLessThan(packBuf.length * 0.25);
    expect(result.reusedPercent).toBeGreaterThan(80);
    expect(result.filesUpdated).toBe(4); // index.html, index-NEWHASH.js, Script4.cs, package.json

    // Verify EVERY reconstructed file matches v2 byte-for-byte
    for (const f of collectAll(v2Dir)) {
      const stagedPath = path.join(result.releaseDir, ...f.manifestPath.split('/'));
      expect(fs.existsSync(stagedPath)).toBe(true);
      expect(sha256Buffer(fs.readFileSync(stagedPath))).toBe(
        sha256Buffer(fs.readFileSync(f.sourcePath))
      );
    }
  });

  it('gracefully handles HTTP 200 OK full-pack fallback when a proxy ignores Range headers', async () => {
    const work = createTempDir('uistudio-diff-200-');
    const srcDir = path.join(work, 'src');
    const packOutDir = path.join(work, 'pack');
    const updatesRoot = path.join(work, 'updates');
    fs.mkdirSync(srcDir, { recursive: true });
    fs.writeFileSync(path.join(srcDir, 'hello.txt'), 'hello-fallback-200');

    const { privateKey } = crypto.generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const pack = buildUpdatePack({
      version: '1.4.2',
      electronVersion: '35.7.5',
      files: [{ manifestPath: 'hello.txt', sourcePath: path.join(srcDir, 'hello.txt') }],
      packOutDir,
      privateKeyPem: privateKey,
    });

    const srv = await startPackServer(fs.readFileSync(pack.packPath!), {
      supportRange: false,
    });

    const res = await downloadAndStageIncrementalUpdate({
      manifest: pack.signedManifest!,
      packUrl: srv.url,
      updatesRootDir: updatesRoot,
      localSources: [],
    });

    expect(srv.getRequestCount()).toBe(1);
    expect(fs.readFileSync(path.join(res.releaseDir, 'hello.txt'), 'utf8')).toBe(
      'hello-fallback-200'
    );
  });

  it('rejects corrupted chunks and cleans up temporary staging directories', async () => {
    const work = createTempDir('uistudio-diff-corrupt-');
    const srcDir = path.join(work, 'src');
    const packOutDir = path.join(work, 'pack');
    const updatesRoot = path.join(work, 'updates');
    fs.mkdirSync(srcDir, { recursive: true });
    fs.writeFileSync(path.join(srcDir, 'a.txt'), 'integrity-check-payload');

    const { privateKey } = crypto.generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const pack = buildUpdatePack({
      version: '1.4.3',
      electronVersion: '35.7.5',
      files: [{ manifestPath: 'a.txt', sourcePath: path.join(srcDir, 'a.txt') }],
      packOutDir,
      privateKeyPem: privateKey,
    });

    const srv = await startPackServer(fs.readFileSync(pack.packPath!), {
      supportRange: true,
      corruptOffset: 0,
    });

    await expect(
      downloadAndStageIncrementalUpdate({
        manifest: pack.signedManifest!,
        packUrl: srv.url,
        updatesRootDir: updatesRoot,
        localSources: [],
      })
    ).rejects.toThrow();

    // Ensure no leftover staging folders and no promoted release folder
    const stagingDir = path.join(updatesRoot, 'staging');
    expect(fs.existsSync(stagingDir) ? fs.readdirSync(stagingDir) : []).toEqual([]);
    expect(fs.existsSync(path.join(updatesRoot, 'releases', '1.4.3'))).toBe(false);
  });
});
