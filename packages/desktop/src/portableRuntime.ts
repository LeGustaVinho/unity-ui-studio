import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface PortableExecCheckOptions {
  isPackaged: boolean;
  platform?: NodeJS.Platform;
  execPath?: string;
  env?: NodeJS.ProcessEnv;
  tmpDir?: string;
}

function normalizeWinPath(p: string): string {
  return path.win32.resolve(p).replace(/[\\/]+$/, '').toLowerCase();
}

/**
 * Returns true when running a packaged Windows build from the electron-builder
 * portable wrapper (or directly unpacked inside a Windows Temp directory).
 *
 * On Windows 10/11, `%LOCALAPPDATA%\Temp` does not grant `ALL APPLICATION PACKAGES`
 * (`S-1-15-2-1`) read/execute ACLs (and often carries third-party AppContainer ACEs),
 * causing Chromium's Windows AppContainer GPU and Renderer sandboxes to abort
 * immediately with `0x80000003` (`GPU process isn't usable. Goodbye.`).
 */
export function isWindowsPortableOrTempExec(
  options: PortableExecCheckOptions
): boolean {
  const platform = options.platform ?? process.platform;
  if (!options.isPackaged || platform !== 'win32') {
    return false;
  }

  const env = options.env ?? process.env;
  if (
    env.PORTABLE_EXECUTABLE_DIR?.trim() ||
    env.PORTABLE_EXECUTABLE_FILE?.trim()
  ) {
    return true;
  }

  const execPath = options.execPath ?? process.execPath;
  if (!execPath) return false;

  const execDir = normalizeWinPath(path.win32.dirname(execPath));
  const rawTempDirs = [env.TEMP, env.TMP, options.tmpDir ?? os.tmpdir()];
  for (const raw of rawTempDirs) {
    if (!raw || !raw.trim()) continue;
    const normalizedTemp = normalizeWinPath(raw.trim());
    if (
      execDir === normalizedTemp ||
      execDir.startsWith(`${normalizedTemp}\\`)
    ) {
      return true;
    }
  }

  return false;
}

export interface RelaunchOptionsResult {
  execPath: string;
  args: string[];
}

/**
 * Resolves `app.relaunch()` options so Windows portable builds relaunch the outer
 * portable `.exe` instead of the ephemeral `%TEMP%\<hash>\Unity UI Studio.exe` that
 * the NSIS portable stub deletes immediately on exit.
 */
export function resolvePortableRelaunchOptions(options: {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  argv?: string[];
  fileExists?: (filePath: string) => boolean;
}): RelaunchOptionsResult | undefined {
  const platform = options.platform ?? process.platform;
  if (platform !== 'win32') return undefined;

  const env = options.env ?? process.env;
  const portableFile = env.PORTABLE_EXECUTABLE_FILE?.trim();
  if (!portableFile) return undefined;

  const exists = options.fileExists ?? fs.existsSync;
  if (!exists(portableFile)) return undefined;

  const argv = options.argv ?? process.argv;
  return {
    execPath: portableFile,
    args: argv.slice(1),
  };
}
