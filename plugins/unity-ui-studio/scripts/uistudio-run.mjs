#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isWin = process.platform === 'win32';

function normalizeWinExecutable(candidate) {
  if (!isWin || !candidate) return candidate;
  if (/\.(exe|com|cmd|bat|js|cjs|mjs)$/i.test(candidate)) return candidate;
  for (const ext of ['.exe', '.cmd', '.bat']) {
    if (fs.existsSync(candidate + ext)) return candidate + ext;
  }
  return candidate;
}

function readRuntimeHint() {
  try {
    const hintPath = path.join(os.homedir(), '.unity-ui-studio', 'cli-runtime.json');
    if (!fs.existsSync(hintPath)) return null;
    const raw = JSON.parse(fs.readFileSync(hintPath, 'utf8'));
    if (typeof raw?.cliPath === 'string' && raw.cliPath.trim()) {
      const normalized = normalizeWinExecutable(raw.cliPath.trim());
      if (fs.existsSync(normalized)) return normalized;
    }
  } catch {
    // ignore malformed runtime hint
  }
  return null;
}

function findOnPath(binName) {
  const cmd = isWin ? 'where.exe' : 'which';
  const res = spawnSync(cmd, [binName], {
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (res.status !== 0 || !res.stdout) return null;
  const matches = res.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => Boolean(line) && fs.existsSync(line));
  if (matches.length === 0) return null;
  if (isWin) {
    const winPreferred =
      matches.find((m) => /\.(exe|com)$/i.test(m)) ??
      matches.find((m) => /\.(cmd|bat)$/i.test(m));
    if (winPreferred) return winPreferred;
  }
  return matches[0];
}

function findDesktopInstall() {
  const home = os.homedir();
  const candidates = [];
  if (isWin) {
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    candidates.push(
      path.join(localAppData, 'Programs', 'Unity UI Studio', 'uistudio.cmd'),
      path.join(programFiles, 'Unity UI Studio', 'uistudio.cmd'),
      path.join(localAppData, 'Unity UI Studio', 'uistudio.cmd')
    );
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Unity UI Studio.app/Contents/uistudio',
      path.join(home, 'Applications', 'Unity UI Studio.app', 'Contents', 'uistudio')
    );
  } else {
    candidates.push(
      path.join(home, '.local', 'bin', 'uistudio'),
      '/usr/local/bin/uistudio'
    );
  }
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

function findMonorepoCli() {
  const startDirs = [process.cwd(), __dirname];
  for (const start of startDirs) {
    let cur = path.resolve(start);
    for (let i = 0; i < 8; i++) {
      const candidate = path.join(cur, 'packages', 'cli', 'dist', 'cli.js');
      if (fs.existsSync(candidate)) return candidate;
      const parent = path.dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }
  return null;
}

export function resolveUiStudioCommand() {
  const envBin = process.env.UISTUDIO_CLI_BIN?.trim();
  if (envBin && fs.existsSync(envBin)) {
    return { kind: envBin.endsWith('.js') || envBin.endsWith('.cjs') ? 'node' : 'exec', target: envBin, source: 'env' };
  }

  const hinted = readRuntimeHint();
  if (hinted) {
    return { kind: hinted.endsWith('.js') || hinted.endsWith('.cjs') ? 'node' : 'exec', target: hinted, source: 'runtime-hint' };
  }

  const onPath = findOnPath('uistudio');
  if (onPath) {
    return { kind: 'exec', target: onPath, source: 'path' };
  }

  const desktop = findDesktopInstall();
  if (desktop) {
    return { kind: 'exec', target: desktop, source: 'desktop' };
  }

  const monorepo = findMonorepoCli();
  if (monorepo) {
    return { kind: 'node', target: monorepo, source: 'monorepo' };
  }

  return null;
}

function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--which') {
    const resolved = resolveUiStudioCommand();
    process.stdout.write(JSON.stringify({ ok: Boolean(resolved), resolved }, null, 2) + '\n');
    process.exit(resolved ? 0 : 4);
  }

  const resolved = resolveUiStudioCommand();
  if (!resolved) {
    process.stderr.write(
      JSON.stringify(
        {
          ok: false,
          command: 'uistudio-run',
          error: {
            code: 'CLI_NOT_FOUND',
            message:
              'Could not locate the `uistudio` CLI binary in UISTUDIO_CLI_BIN, ~/.unity-ui-studio/cli-runtime.json, PATH, Desktop install folders, or a local monorepo build.',
            hint: 'Install Unity UI Studio Desktop (and click AI Agents -> Install), run `npm run build && npm link -w @unity-ui-studio/cli` in the repo, or set UISTUDIO_CLI_BIN.',
          },
        },
        null,
        2
      ) + '\n'
    );
    process.exit(4);
  }

  let result;
  if (resolved.kind === 'node') {
    result = spawnSync(process.execPath, [resolved.target, ...args], {
      stdio: 'inherit',
      windowsHide: true,
    });
  } else if (isWin && /\.(cmd|bat)$/i.test(resolved.target)) {
    const quoteCmd = (arg) => `"${String(arg).replace(/"/g, '""')}"`;
    const cmdLine = `"${[quoteCmd(resolved.target), ...args.map(quoteCmd)].join(' ')}"`;
    result = spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', cmdLine], {
      stdio: 'inherit',
      windowsHide: true,
      windowsVerbatimArguments: true,
    });
  } else {
    result = spawnSync(resolved.target, args, {
      stdio: 'inherit',
      windowsHide: true,
    });
  }

  if (result.error) {
    process.stderr.write(`${result.error.message}\n`);
    process.exit(1);
  }
  process.exit(result.status ?? 0);
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  main();
}
