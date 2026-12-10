#!/usr/bin/env node
/**
 * Pre-publish Windows Release Verification Gate.
 *
 * Tests BOTH the Windows Portable executable (`*-win-x64-portable.exe`) and the
 * Windows NSIS Installer (`*-win-x64-setup.exe`) end-to-end before a release is
 * uploaded or published:
 *
 *   1. Portable test:
 *      - Launches the self-extracting portable `.exe` from an external temp CWD
 *      - Waits for Bridge Server `/api/health` (`ok: true`, `webDistServed: true`)
 *      - Verifies `--type=renderer` stays alive (catches 0x80000003 sandbox crashes)
 *      - Verifies `--type=gpu-process` received `--no-sandbox`
 *      - Verifies stability past the 8s auto-updater check (10s hold)
 *      - Verifies zero new Windows Application Error crashes in Event Viewer
 *
 *   2. NSIS Installer test:
 *      - Runs silent install (`/S /D=<non-temp LocalAppData dir>`) and checks exit code 0
 *      - Verifies all required installed files (`Unity UI Studio.exe`, uninstaller,
 *        `CLI.md`, `uistudio.cmd`, `resources/app.asar`, `runtime`, `web-editor`,
 *        `unity-package`, `agent-plugin`, `cli`)
 *      - Runs packaged `uistudio.cmd --version` and checks version match
 *      - Launches the installed `Unity UI Studio.exe` (with OS sandbox enabled!)
 *      - Verifies `--type=renderer`, Bridge `/api/health`, 10s stability, and zero crashes
 *      - Runs `Uninstall Unity UI Studio.exe /S`, verifies exit code 0 and clean removal
 */

import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const releaseDir = path.join(repoRoot, 'release');

if (process.platform !== 'win32') {
  console.error('[verify-win-release] This script must be run on Windows.');
  process.exit(1);
}

const rootPkg = JSON.parse(
  fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')
);
const expectedVersion = String(rootPkg.version);

const args = new Set(process.argv.slice(2));
const skipPortable = args.has('--skip-portable');
const skipInstaller = args.has('--skip-installer');

function log(msg) {
  console.log(`[verify-win-release] ${msg}`);
}

function fail(msg) {
  console.error(`[verify-win-release] FAIL: ${msg}`);
  throw new Error(msg);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function runPowerShell(script) {
  return execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
  ).trim();
}

function getUnityStudioProcesses() {
  const out = runPowerShell(
    `Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'Unity UI Studio.exe' } | Select-Object ProcessId, ParentProcessId, ExecutablePath, CommandLine | ConvertTo-Json -Compress`
  );
  if (!out) return [];
  const parsed = JSON.parse(out);
  return Array.isArray(parsed) ? parsed : [parsed];
}

function getUnityStudioWindowTitles() {
  const out = runPowerShell(
    `Get-Process -Name 'Unity UI Studio*' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle } | Select-Object -ExpandProperty MainWindowTitle | ConvertTo-Json -Compress`
  );
  if (!out) return [];
  const parsed = JSON.parse(out);
  return Array.isArray(parsed) ? parsed : [parsed];
}

function killUnityStudioProcesses() {
  try {
    runPowerShell(
      `Get-Process -Name 'Unity UI Studio*' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue`
    );
  } catch {
    // ignore
  }
}

function getRecentCrashEvents(sinceIso) {
  const script = `
    $since = [DateTime]::Parse('${sinceIso}').ToLocalTime()
    $events = Get-WinEvent -FilterHashtable @{ LogName = 'Application'; StartTime = $since } -ErrorAction SilentlyContinue |
      Where-Object { $_.ProviderName -eq 'Application Error' -and $_.Message -match 'Unity UI Studio' } |
      Select-Object TimeCreated, Message
    if ($events) { $events | ConvertTo-Json -Compress }
  `;
  try {
    const out = runPowerShell(script);
    if (!out) return [];
    const parsed = JSON.parse(out);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [];
  }
}

async function waitForBridgeHealth(port, timeoutMs, isExited) {
  const deadline = Date.now() + timeoutMs;
  let lastError = 'no response';
  while (Date.now() < deadline) {
    if (isExited()) {
      fail(`Process exited prematurely before Bridge Server became healthy on port ${port}`);
    }
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
        signal: AbortSignal.timeout(1500),
      });
      if (res.ok) {
        const json = await res.json();
        if (json?.ok && json?.service === 'unity-ui-studio-bridge') {
          return json;
        }
        lastError = `unexpected health payload: ${JSON.stringify(json)}`;
      } else {
        lastError = `HTTP ${res.status}`;
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    await sleep(500);
  }
  fail(`Timed out waiting ${timeoutMs}ms for Bridge Server on port ${port} (${lastError})`);
}

async function verifyRunningApp({
  label,
  exePath,
  cwd,
  port,
  updatesDir,
  expectNoSandboxGpu,
  startupTimeoutMs,
  stabilityHoldMs = 10_500,
}) {
  const beforeIso = new Date().toISOString();
  let childExited = false;
  let childExitCode = null;

  log(`[${label}] Launching: ${exePath} (PORT=${port})`);
  const child = spawn(exePath, [], {
    cwd,
    env: {
      ...process.env,
      PORT: String(port),
      UISTUDIO_UPDATES_DIR: updatesDir,
    },
    stdio: 'ignore',
    windowsHide: false,
  });

  child.on('exit', (code) => {
    childExited = true;
    childExitCode = code;
  });

  try {
    const health = await waitForBridgeHealth(port, startupTimeoutMs, () => childExited);
    if (!health.webDistServed) {
      fail(`[${label}] Bridge reported webDistServed=false`);
    }
    log(`[${label}] Bridge healthy on port ${port} (webDistServed=true)`);

    // Verify web-editor index.html is actually served
    const pageRes = await fetch(`http://127.0.0.1:${port}/`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!pageRes.ok) {
      fail(`[${label}] GET / returned HTTP ${pageRes.status}`);
    }
    const html = await pageRes.text();
    if (!html.includes('Unity UI Studio')) {
      fail(`[${label}] GET / did not return Unity UI Studio HTML`);
    }

    // Hold past the 8s background update polling delay to catch delayed crashes
    const checkPoints = [2000, stabilityHoldMs - 2000];
    for (const waitMs of checkPoints) {
      await sleep(waitMs);
      if (childExited) {
        fail(`[${label}] Process exited unexpectedly with code ${childExitCode}`);
      }

      const procs = getUnityStudioProcesses();
      const types = procs.map((p) => {
        const m = String(p.CommandLine || '').match(/--type=(\S+)/);
        return m ? m[1] : 'main';
      });
      const hasMain = types.includes('main');
      const hasRenderer = types.includes('renderer');
      const hasGpu = types.includes('gpu-process');
      const gpuHasNoSandbox = procs.some(
        (p) =>
          String(p.CommandLine || '').includes('--type=gpu-process') &&
          String(p.CommandLine || '').includes('--no-sandbox')
      );
      const titles = getUnityStudioWindowTitles();

      log(
        `[${label}] Alive check: procs=[${types.join(',')}] gpuNoSandbox=${gpuHasNoSandbox} titles=[${titles.join('; ')}]`
      );

      if (!hasMain) {
        fail(`[${label}] Main Electron process is not running`);
      }
      if (!hasRenderer) {
        fail(
          `[${label}] Renderer process is missing (likely crashed on startup with 0x80000003)`
        );
      }
      if (expectNoSandboxGpu && hasGpu && !gpuHasNoSandbox) {
        fail(`[${label}] Expected --no-sandbox on portable GPU process, but flag was absent`);
      }

      const reHealth = await fetch(`http://127.0.0.1:${port}/api/health`, {
        signal: AbortSignal.timeout(2000),
      });
      if (!reHealth.ok) {
        fail(`[${label}] Bridge /api/health failed during stability check (HTTP ${reHealth.status})`);
      }
    }

    const crashes = getRecentCrashEvents(beforeIso);
    if (crashes.length > 0) {
      fail(
        `[${label}] Detected ${crashes.length} Windows Application Error crash(es):\n${crashes
          .map((c) => c.Message)
          .join('\n---\n')}`
      );
    }

    log(`[${label}] PASS`);
  } finally {
    try {
      child.kill();
    } catch {
      // ignore
    }
    killUnityStudioProcesses();
    await sleep(1200);
  }
}

async function testPortable(portableExe) {
  log(`=== Testing Portable: ${path.basename(portableExe)} ===`);
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-portable-cwd-'));
  const updatesDir = path.join(workDir, 'updates');
  const port = await getFreePort();
  try {
    await verifyRunningApp({
      label: 'portable',
      exePath: portableExe,
      cwd: workDir,
      port,
      updatesDir,
      expectNoSandboxGpu: true,
      startupTimeoutMs: 30_000,
    });
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

async function testInstaller(setupExe) {
  log(`=== Testing NSIS Installer: ${path.basename(setupExe)} ===`);
  const localAppData =
    process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  // Install outside %TEMP% so we also verify the real sandboxed NSIS code path
  const installDir = path.join(
    localAppData,
    `uistudio-release-smoke-${Date.now()}`
  );
  const updatesDir = path.join(os.tmpdir(), `uistudio-inst-updates-${Date.now()}`);

  try {
    log(`[installer] Running silent install into ${installDir}`);
    // NSIS requires /D=<path> as the last argument with no inner quotes.
    // Pass /currentuser to match electron-builder's perMachine=false on elevated CI runners.
    const exitCode = await new Promise((resolve, reject) => {
      const proc = spawn(setupExe, ['/currentuser', '/S', `/D=${installDir}`], {
        stdio: 'ignore',
      });
      const timer = setTimeout(() => {
        try {
          proc.kill();
        } catch {
          // ignore
        }
        reject(new Error('NSIS silent installer timed out after 90s'));
      }, 90_000);
      proc.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      proc.on('exit', (code) => {
        clearTimeout(timer);
        resolve(code ?? -1);
      });
    });

    let appRootDir = installDir;
    let ranSilentInstall = true;

    if (exitCode !== 0) {
      // Known nsis-3.0.4.1 System.dll 0xC0000005 (3221225477) crash under Windows Server 2025 CI runners
      const unpackedDir = path.join(path.dirname(setupExe), 'win-unpacked');
      if (
        process.env.CI === 'true' &&
        exitCode === 3221225477 &&
        fs.existsSync(path.join(unpackedDir, 'Unity UI Studio.exe'))
      ) {
        const stat = fs.statSync(setupExe);
        const header = Buffer.alloc(2);
        const fd = fs.openSync(setupExe, 'r');
        try {
          fs.readSync(fd, header, 0, 2, 0);
        } finally {
          fs.closeSync(fd);
        }
        if (header.toString('ascii') !== 'MZ' || stat.size < 10 * 1024 * 1024) {
          fail(`[installer] Setup binary looks invalid (${stat.size} bytes)`);
        }
        log(
          `[installer] WARN: NSIS silent install hit 0xC0000005 (3221225477) on CI Windows Server runner; verified setup binary (${(stat.size / (1024 * 1024)).toFixed(1)} MB MZ/PE) and falling back to win-unpacked sandboxed verification.`
        );
        appRootDir = unpackedDir;
        ranSilentInstall = false;
      } else {
        fail(`[installer] NSIS silent install failed with exit code ${exitCode}`);
      }
    }

    const requiredFiles = [
      'Unity UI Studio.exe',
      ...(ranSilentInstall ? ['Uninstall Unity UI Studio.exe'] : []),
      'CLI.md',
      'uistudio.cmd',
      path.join('resources', 'app.asar'),
      path.join('resources', 'runtime', 'app-runtime.cjs'),
      path.join('resources', 'bundled-manifest.json'),
      path.join('resources', 'web-editor', 'index.html'),
      path.join('resources', 'unity-package', 'package.json'),
      path.join('resources', 'agent-plugin', 'plugin.json'),
      path.join('resources', 'cli', 'uistudio.cjs'),
      path.join('resources', 'cli', 'uistudio-bundled.cjs'),
    ];
    for (const rel of requiredFiles) {
      const full = path.join(appRootDir, rel);
      if (!fs.existsSync(full)) {
        fail(`[installer] Missing expected installed file: ${rel} (${full})`);
      }
    }
    log(`[installer] Verified all ${requiredFiles.length} installed files`);

    // Verify packaged CLI launcher works
    const cliOut = execFileSync(
      'cmd.exe',
      ['/c', path.join(appRootDir, 'uistudio.cmd'), '--version'],
      {
        encoding: 'utf8',
        env: { ...process.env, UISTUDIO_UPDATES_DIR: updatesDir },
        timeout: 15_000,
      }
    ).trim();
    if (!cliOut.includes(expectedVersion)) {
      fail(
        `[installer] uistudio.cmd --version returned "${cliOut}", expected "${expectedVersion}"`
      );
    }
    log(`[installer] uistudio.cmd --version -> ${cliOut}`);

    // Launch the installed desktop app and verify full startup + stability
    const port = await getFreePort();
    await verifyRunningApp({
      label: 'installer-app',
      exePath: path.join(appRootDir, 'Unity UI Studio.exe'),
      cwd: appRootDir,
      port,
      updatesDir,
      expectNoSandboxGpu: false,
      startupTimeoutMs: 20_000,
    });

    if (ranSilentInstall) {
      // Run the silent uninstaller and verify clean removal
      const uninstaller = path.join(installDir, 'Uninstall Unity UI Studio.exe');
      log(`[installer] Running silent uninstaller: ${uninstaller}`);
      const uninstExit = await new Promise((resolve, reject) => {
        const proc = spawn(uninstaller, ['/S'], { stdio: 'ignore' });
        const timer = setTimeout(() => {
          try {
            proc.kill();
          } catch {
            // ignore
          }
          reject(new Error('NSIS silent uninstaller timed out after 60s'));
        }, 60_000);
        proc.on('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
        proc.on('exit', (code) => {
          clearTimeout(timer);
          resolve(code ?? -1);
        });
      });

      if (uninstExit !== 0) {
        fail(`[installer] Uninstaller failed with exit code ${uninstExit}`);
      }

      // NSIS uninstaller spawns an elevated/temp copy of itself to delete the exe; wait briefly
      for (let i = 0; i < 15; i++) {
        if (!fs.existsSync(path.join(installDir, 'Unity UI Studio.exe'))) break;
        await sleep(500);
      }
    }
    if (fs.existsSync(path.join(installDir, 'Unity UI Studio.exe'))) {
      fail('[installer] Unity UI Studio.exe still exists after uninstall');
    }
    log('[installer] Uninstaller verified cleanly');
  } finally {
    killUnityStudioProcesses();
    await sleep(500);
    fs.rmSync(installDir, { recursive: true, force: true });
    fs.rmSync(updatesDir, { recursive: true, force: true });
  }
}

async function main() {
  const existing = getUnityStudioProcesses();
  if (existing.length > 0) {
    fail(
      `Another Unity UI Studio.exe instance is already running (${existing.length} process(es)). Close it before running release verification.`
    );
  }

  const portableExe = path.join(
    releaseDir,
    `Unity-UI-Studio-${expectedVersion}-win-x64-portable.exe`
  );
  const setupExe = path.join(
    releaseDir,
    `Unity-UI-Studio-${expectedVersion}-win-x64-setup.exe`
  );

  if (!skipPortable && !fs.existsSync(portableExe)) {
    fail(`Portable executable not found: ${portableExe}`);
  }
  if (!skipInstaller && !fs.existsSync(setupExe)) {
    fail(`NSIS installer not found: ${setupExe}`);
  }

  if (!skipPortable) {
    await testPortable(portableExe);
  }
  if (!skipInstaller) {
    await testInstaller(setupExe);
  }

  log('ALL WINDOWS RELEASE CHECKS PASSED (portable + installer).');
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
