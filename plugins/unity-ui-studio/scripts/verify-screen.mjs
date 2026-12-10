#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveUiStudioCommand } from './uistudio-run.mjs';

const isWin = process.platform === 'win32';

function parseArgs(argv) {
  const opts = {
    screen: null,
    outDir: '.uistudio-qa',
    devices: 'mobile-tall,iphone-se,hd-landscape',
    renderDevice: null,
    alt: null,
    project: null,
    root: null,
    offline: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('-') && !opts.screen) {
      opts.screen = a;
    } else if (a === '--out-dir' && argv[i + 1]) {
      opts.outDir = argv[++i];
    } else if (a === '--devices' && argv[i + 1]) {
      opts.devices = argv[++i];
    } else if (a === '--device' && argv[i + 1]) {
      opts.renderDevice = argv[++i];
    } else if (a === '--alt' && argv[i + 1]) {
      opts.alt = argv[++i];
    } else if ((a === '-p' || a === '--project') && argv[i + 1]) {
      opts.project = argv[++i];
    } else if (a === '--root' && argv[i + 1]) {
      opts.root = argv[++i];
    } else if (a === '--offline') {
      opts.offline = true;
    }
  }
  return opts;
}

function execCliJson(resolved, args) {
  let res;
  if (resolved.kind === 'node') {
    res = spawnSync(process.execPath, [resolved.target, ...args], {
      encoding: 'utf8',
      windowsHide: true,
    });
  } else if (isWin && /\.(cmd|bat)$/i.test(resolved.target)) {
    res = spawnSync('cmd.exe', ['/d', '/s', '/c', resolved.target, ...args], {
      encoding: 'utf8',
      windowsHide: true,
    });
  } else {
    res = spawnSync(resolved.target, args, {
      encoding: 'utf8',
      windowsHide: true,
    });
  }
  try {
    return { status: res.status ?? 1, json: JSON.parse(res.stdout || '{}'), stderr: res.stderr };
  } catch {
    return { status: res.status ?? 1, json: null, stdout: res.stdout, stderr: res.stderr };
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.screen) {
    process.stderr.write(
      'Usage: node verify-screen.mjs <screenRef> [--out-dir <dir>] [--devices mobile-tall,iphone-se,hd-landscape] [--device <preset>] [--alt <altRef>] [-p <project>] [--root <absPath>] [--offline]\n'
    );
    process.exit(2);
  }

  const resolved = resolveUiStudioCommand();
  if (!resolved) {
    process.stderr.write(JSON.stringify({ ok: false, error: { code: 'CLI_NOT_FOUND' } }) + '\n');
    process.exit(4);
  }

  const shared = ['--json'];
  if (opts.project) shared.push('-p', opts.project);
  if (opts.root) shared.push('--root', opts.root);
  if (opts.offline) shared.push('--offline');

  const safeSlug = opts.screen.replace(/[^a-zA-Z0-9_-]+/g, '_');
  const absOutDir = path.resolve(opts.outDir);
  const annotatedPng = path.join(absOutDir, `${safeSlug}.annotated.png`);
  const layoutJson = path.join(absOutDir, `${safeSlug}.layout.json`);

  const auditArgs = [...shared, 'audit', opts.screen, '--devices', opts.devices];
  const auditRes = execCliJson(resolved, auditArgs);

  const renderArgs = [
    ...shared,
    'render',
    'screen',
    opts.screen,
    '--annotate',
    '--layout-out',
    layoutJson,
    '--out',
    annotatedPng,
  ];
  if (opts.renderDevice) renderArgs.push('--device', opts.renderDevice);
  if (opts.alt) renderArgs.push('--alt', opts.alt);

  const renderRes = execCliJson(resolved, renderArgs);

  const ok = Boolean(auditRes.json?.ok && renderRes.json?.ok && auditRes.json?.data?.ok);
  const summary = {
    ok,
    screen: opts.screen,
    audit: auditRes.json?.data ?? auditRes.json ?? { error: auditRes.stderr },
    render: renderRes.json?.data ?? renderRes.json ?? { error: renderRes.stderr },
    artifacts: {
      annotatedImage: annotatedPng,
      layoutJson,
    },
  };

  process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
  process.exit(ok ? 0 : 1);
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  main();
}
