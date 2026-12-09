import { spawn, type ChildProcess } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  UnityInstalledEditorInfo,
  UnityRegisteredProjectInfo,
  UnityRunningEditorInfo,
} from '@unity-ui-studio/schema';

export interface UnityProjectVersionInfo {
  editorVersion: string;
  majorVersion: number;
  changeset?: string;
}

export interface UnityCliEnvelope<T = unknown> {
  success: boolean;
  command?: string;
  data?: T;
  errors?: Array<{ code?: string; message?: string }>;
  warnings?: string[];
}

export interface UnityCliCommandResult<T = unknown> {
  exitCode: number;
  envelope: UnityCliEnvelope<T> | null;
  stdout: string;
  stderr: string;
}

export interface UnityAuthStatusInfo {
  loggedIn: boolean;
  user?: string | null;
  adoptable?: boolean;
  adoptCommand?: string | null;
}

export interface UnityLicenseStatusInfo {
  active: boolean;
  signedIn: boolean;
  floatingServerHealthy?: boolean;
  errorCode?: string;
}

export interface UnityPipelineStatusInfo {
  ready: boolean;
  state?: string;
  safeModeErrors?: string[];
  errorCode?: string;
}

export interface EditorInstallProgressEvent {
  phase: 'download' | 'install' | 'done';
  percent: number;
  message: string;
}

/**
 * Parses `<project>/ProjectSettings/ProjectVersion.txt` and extracts version + optional changeset.
 */
export function parseProjectVersionText(
  text: string
): UnityProjectVersionInfo | null {
  const versionMatch = text.match(/^\s*m_EditorVersion:\s*([^\s\r\n]+)/m);
  if (!versionMatch) return null;
  const editorVersion = versionMatch[1].trim();
  const majorMatch = editorVersion.match(/^(\d+)\./);
  const majorVersion = majorMatch ? Number(majorMatch[1]) : 0;

  let changeset: string | undefined;
  const revMatch = text.match(
    /^\s*m_EditorVersionWithRevision:\s*[^\r\n(]+\(([a-fA-F0-9]+)\)/m
  );
  if (revMatch) {
    changeset = revMatch[1].trim();
  }
  return { editorVersion, majorVersion, changeset };
}

export async function readUnityProjectVersion(
  projectPath: string
): Promise<UnityProjectVersionInfo | null> {
  try {
    const filePath = path.join(
      projectPath,
      'ProjectSettings',
      'ProjectVersion.txt'
    );
    const content = await fs.readFile(filePath, 'utf8');
    return parseProjectVersionText(content);
  } catch {
    return null;
  }
}

export function isUnity6OrNewer(version: string): boolean {
  const m = version.trim().match(/^(\d+)\./);
  return Boolean(m && Number(m[1]) >= 6000);
}

/**
 * Extracts C# compile error lines (`error CS####`) from a Unity Editor.log.
 */
export function extractCompileErrorsFromLog(logText: string): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const rawLine of logText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/error\s+CS\d{4}/i.test(line) || /Scripts have compiler errors/i.test(line)) {
      if (!seen.has(line)) {
        seen.add(line);
        errors.push(line);
        if (errors.length >= 25) break;
      }
    }
  }
  return errors;
}

/**
 * Parses the last valid JSON envelope printed on stdout by Unity CLI `--format json`.
 */
export function parseUnityCliJsonEnvelope<T = unknown>(
  stdout: string
): UnityCliEnvelope<T> | null {
  const trimmed = stdout.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed) as UnityCliEnvelope<T>;
  } catch {
    // Fallback: locate the last top-level JSON object in case extraneous lines appeared
    const idx = trimmed.lastIndexOf('\n{');
    if (idx >= 0) {
      try {
        return JSON.parse(trimmed.slice(idx + 1)) as UnityCliEnvelope<T>;
      } catch {
        // ignore
      }
    }
    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        return JSON.parse(
          trimmed.slice(firstBrace, lastBrace + 1)
        ) as UnityCliEnvelope<T>;
      } catch {
        // ignore
      }
    }
    return null;
  }
}

/**
 * Parses a single NDJSON line from `unity install --format ndjson` into a normalized progress event.
 */
export function parseUnityInstallNdjsonLine(
  line: string
): EditorInstallProgressEvent | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    const obj = JSON.parse(trimmed) as Record<string, unknown>;
    const type = typeof obj.type === 'string' ? obj.type : '';
    if (type === 'result') {
      return {
        phase: 'done',
        percent: 100,
        message: obj.success ? 'Unity Editor installed.' : 'Unity Editor install finished with errors.',
      };
    }
    const phaseRaw = typeof obj.phase === 'string' ? obj.phase.toLowerCase() : '';
    const pct =
      typeof obj.pct === 'number'
        ? obj.pct
        : typeof obj.percent === 'number'
          ? obj.percent
          : typeof obj.progress === 'number'
            ? obj.progress <= 1
              ? Math.round(obj.progress * 100)
              : Math.round(obj.progress)
            : null;
    const itemName =
      typeof obj.name === 'string'
        ? obj.name
        : typeof obj.message === 'string'
          ? obj.message
          : '';
    if (phaseRaw === 'download' || phaseRaw === 'install') {
      const clamped = pct !== null ? Math.max(0, Math.min(100, Math.round(pct))) : phaseRaw === 'install' ? 50 : 10;
      return {
        phase: phaseRaw,
        percent: clamped,
        message:
          phaseRaw === 'download'
            ? `Downloading ${itemName || 'Unity Editor'} (${clamped}%)...`
            : `Installing ${itemName || 'Unity Editor'}...`,
      };
    }
    if (typeof obj.message === 'string' && obj.message.trim()) {
      return {
        phase: 'download',
        percent: pct !== null ? Math.max(0, Math.min(100, Math.round(pct))) : 15,
        message: obj.message.trim(),
      };
    }
  } catch {
    // ignore non-JSON line
  }
  return null;
}

export function normalizeUnityProjectPath(p: string): string {
  const resolved = path.resolve(p).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function buildNonInteractiveUnityEnv(
  extra: NodeJS.ProcessEnv = {}
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    UNITY_NO_BANNER: '1',
    UNITY_NO_PAGER: '1',
    UNITY_NO_CONSENT_PROMPT: '1',
    UNITY_NO_UPDATE_CHECK: '1',
    UNITY_NO_AGENT_HINTS: '1',
    UNITY_NON_INTERACTIVE: '1',
    ...extra,
  };
  if (process.platform === 'darwin') {
    const home = os.homedir();
    const extraBins = [
      path.join(home, '.local', 'bin'),
      '/opt/homebrew/bin',
      '/usr/local/bin',
      path.join(home, 'Library', 'Application Support', 'Unity', 'bin'),
    ];
    const currentPath = env.PATH ?? '/usr/bin:/bin:/usr/sbin:/sbin';
    const parts = currentPath.split(':');
    for (const bin of extraBins) {
      if (!parts.includes(bin)) {
        parts.unshift(bin);
      }
    }
    env.PATH = parts.join(':');
  }
  return env;
}

export function getCandidateUnityCliPaths(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir()
): string[] {
  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  const exeName = platform === 'win32' ? 'unity.exe' : 'unity';
  const candidates: string[] = [];

  if (env.UNITY_CLI_PATH?.trim()) {
    candidates.push(env.UNITY_CLI_PATH.trim());
  }
  if (env.UNITY_CLI_HOME?.trim()) {
    candidates.push(pathMod.join(env.UNITY_CLI_HOME.trim(), 'bin', exeName));
  }

  if (platform === 'win32') {
    const localAppData =
      env.LOCALAPPDATA || pathMod.join(homeDir, 'AppData', 'Local');
    candidates.push(
      pathMod.join(localAppData, 'Unity', 'bin', 'unity.exe'),
      pathMod.join(homeDir, '.unity', 'bin', 'unity.exe'),
      pathMod.join(homeDir, '.local', 'bin', 'unity.exe'),
      pathMod.join(
        env.ProgramFiles || 'C:\\Program Files',
        'Unity',
        'bin',
        'unity.exe'
      )
    );
  } else if (platform === 'darwin') {
    candidates.push(
      pathMod.join(homeDir, '.local', 'bin', 'unity'),
      pathMod.join(homeDir, '.unity', 'bin', 'unity'),
      '/opt/homebrew/bin/unity',
      '/usr/local/bin/unity',
      pathMod.join(homeDir, 'Library', 'Application Support', 'Unity', 'bin', 'unity')
    );
  } else {
    candidates.push(
      pathMod.join(homeDir, '.local', 'bin', 'unity'),
      '/usr/local/bin/unity',
      '/usr/bin/unity'
    );
  }

  return Array.from(new Set(candidates));
}

function runRawProcess(
  command: string,
  args: string[],
  options: {
    env?: NodeJS.ProcessEnv;
    signal?: AbortSignal;
    timeoutMs?: number;
    onStdoutLine?: (line: string) => void;
    onStderrLine?: (line: string) => void;
  } = {}
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new Error('Operation cancelled'));
      return;
    }

    const child: ChildProcess = spawn(command, args, {
      env: options.env ?? buildNonInteractiveUnityEnv(),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let stdoutBuf = '';
    let stderrBuf = '';
    let settled = false;

    const killChild = () => {
      try {
        if (!child.killed) {
          child.kill('SIGTERM');
          setTimeout(() => {
            try {
              if (!child.killed) child.kill('SIGKILL');
            } catch {
              // ignore
            }
          }, 2500).unref();
        }
      } catch {
        // ignore
      }
    };

    const onAbort = () => {
      killChild();
      if (!settled) {
        settled = true;
        reject(new Error('Operation cancelled'));
      }
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });

    let timer: NodeJS.Timeout | undefined;
    if (options.timeoutMs && options.timeoutMs > 0) {
      timer = setTimeout(() => {
        killChild();
        if (!settled) {
          settled = true;
          reject(new Error(`Command timed out after ${Math.round(options.timeoutMs! / 1000)}s`));
        }
      }, options.timeoutMs);
      timer.unref();
    }

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
    };

    child.stdout?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stdout += text;
      if (options.onStdoutLine) {
        stdoutBuf += text;
        const lines = stdoutBuf.split(/\r?\n/);
        stdoutBuf = lines.pop() ?? '';
        for (const l of lines) options.onStdoutLine(l);
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stderr += text;
      if (options.onStderrLine) {
        stderrBuf += text;
        const lines = stderrBuf.split(/\r?\n/);
        stderrBuf = lines.pop() ?? '';
        for (const l of lines) options.onStderrLine(l);
      }
    });

    child.on('error', (err) => {
      cleanup();
      if (!settled) {
        settled = true;
        reject(err);
      }
    });

    child.on('close', (code) => {
      cleanup();
      if (stdoutBuf && options.onStdoutLine) options.onStdoutLine(stdoutBuf);
      if (stderrBuf && options.onStderrLine) options.onStderrLine(stderrBuf);
      if (!settled) {
        settled = true;
        resolve({ exitCode: code ?? 1, stdout, stderr });
      }
    });
  });
}

export interface UnityCliClient {
  resolveCliPath(): Promise<string | null>;
  getVersion(cliPath: string): Promise<string | null>;
  installCli(
    onLog?: (line: string) => void,
    signal?: AbortSignal
  ): Promise<string>;
  listInstalledEditors(cliPath: string): Promise<UnityInstalledEditorInfo[]>;
  listRunningEditors(cliPath: string): Promise<UnityRunningEditorInfo[]>;
  listRegisteredProjects(cliPath: string): Promise<UnityRegisteredProjectInfo[]>;
  getAuthStatus(cliPath: string): Promise<UnityAuthStatusInfo>;
  getLicenseStatus(cliPath: string): Promise<UnityLicenseStatusInfo>;
  getPipelineStatus(
    cliPath: string,
    projectPath: string
  ): Promise<UnityPipelineStatusInfo>;
  installEditor(
    cliPath: string,
    version: string,
    changeset?: string,
    onProgress?: (ev: EditorInstallProgressEvent) => void,
    signal?: AbortSignal
  ): Promise<{ ok: boolean; error?: string }>;
  runRecompile(
    cliPath: string,
    projectPath: string,
    signal?: AbortSignal
  ): Promise<{ ok: boolean; compileErrors?: string[]; error?: string }>;
  runPackageResolve(
    cliPath: string,
    projectPath: string,
    signal?: AbortSignal
  ): Promise<{ ok: boolean; error?: string }>;
  runPipelineSync(
    cliPath: string,
    projectPath: string,
    args: { requestFile: string; bridgeUrl: string; jobId: string },
    signal?: AbortSignal
  ): Promise<{ ok: boolean; queued?: boolean; error?: string }>;
  runHeadlessSync(
    cliPath: string,
    projectPath: string,
    editorVersion: string,
    args: { requestFile: string; bridgeUrl: string; jobId: string },
    logFile: string,
    onLog?: (line: string) => void,
    signal?: AbortSignal
  ): Promise<{ ok: boolean; exitCode: number; compileErrors: string[]; error?: string }>;
  loginAuth(
    cliPath: string,
    onAuthUrl?: (url: string) => void,
    signal?: AbortSignal
  ): Promise<{ ok: boolean; authUrl?: string; message?: string }>;
  activateLicense(
    cliPath: string,
    mode: 'entitlement' | 'personal',
    signal?: AbortSignal
  ): Promise<{ ok: boolean; message?: string }>;
}

export class DefaultUnityCliClient implements UnityCliClient {
  async resolveCliPath(): Promise<string | null> {
    for (const candidate of getCandidateUnityCliPaths()) {
      try {
        if (fsSync.existsSync(candidate) && fsSync.statSync(candidate).isFile()) {
          return candidate;
        }
      } catch {
        // ignore unreadable candidate
      }
    }

    // Fallback to OS PATH lookup (including login shell on macOS for Finder-launched Electron apps)
    try {
      if (process.platform === 'win32') {
        const res = await runRawProcess('where.exe', ['unity'], { timeoutMs: 5000 });
        if (res.exitCode === 0) {
          const first = res.stdout
            .split(/\r?\n/)
            .map((l) => l.trim())
            .find((l) => l.length > 0 && fsSync.existsSync(l));
          if (first) return first;
        }
      } else {
        const shell = process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash';
        const res = await runRawProcess(shell, ['-lc', 'command -v unity'], {
          timeoutMs: 5000,
        });
        if (res.exitCode === 0) {
          const found = res.stdout.trim().split(/\r?\n/).pop()?.trim();
          if (found && fsSync.existsSync(found)) return found;
        }
      }
    } catch {
      // not found on PATH
    }

    return null;
  }

  async getVersion(cliPath: string): Promise<string | null> {
    try {
      const res = await runRawProcess(cliPath, ['--version', '--no-banner'], {
        timeoutMs: 8000,
      });
      if (res.exitCode !== 0) return null;
      const line = res.stdout.trim().split(/\r?\n/).pop()?.trim();
      return line || null;
    } catch {
      return null;
    }
  }

  async installCli(
    onLog?: (line: string) => void,
    signal?: AbortSignal
  ): Promise<string> {
    if (process.platform === 'win32') {
      onLog?.('Running Unity CLI installer for Windows (https://unity.com/install.ps1)...');
      const res = await runRawProcess(
        'powershell.exe',
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-Command',
          'irm https://unity.com/install.ps1 | iex',
        ],
        {
          timeoutMs: 180_000,
          signal,
          onStdoutLine: (l) => l.trim() && onLog?.(l.trim()),
          onStderrLine: (l) => l.trim() && onLog?.(l.trim()),
        }
      );
      if (res.exitCode !== 0) {
        throw new Error(
          `Unity CLI installer failed on Windows (exit ${res.exitCode}): ${res.stderr.trim() || res.stdout.trim()}`
        );
      }
    } else {
      onLog?.('Running Unity CLI installer for macOS/Linux (https://unity.com/install.sh)...');
      const res = await runRawProcess(
        '/bin/bash',
        ['-lc', 'curl -fsSL https://unity.com/install.sh | bash'],
        {
          timeoutMs: 180_000,
          signal,
          onStdoutLine: (l) => l.trim() && onLog?.(l.trim()),
          onStderrLine: (l) => l.trim() && onLog?.(l.trim()),
        }
      );
      if (res.exitCode !== 0) {
        throw new Error(
          `Unity CLI installer failed (exit ${res.exitCode}): ${res.stderr.trim() || res.stdout.trim()}`
        );
      }
    }

    const installed = await this.resolveCliPath();
    if (!installed) {
      throw new Error(
        'Unity CLI installer completed, but the `unity` binary could not be located. Try restarting Unity UI Studio.'
      );
    }
    return installed;
  }

  private async runJson<T>(
    cliPath: string,
    args: string[],
    options: { timeoutMs?: number; signal?: AbortSignal } = {}
  ): Promise<UnityCliCommandResult<T>> {
    const fullArgs = [...args, '--format', 'json', '--no-banner'];
    const raw = await runRawProcess(cliPath, fullArgs, {
      timeoutMs: options.timeoutMs ?? 30_000,
      signal: options.signal,
    });
    return {
      exitCode: raw.exitCode,
      envelope: parseUnityCliJsonEnvelope<T>(raw.stdout),
      stdout: raw.stdout,
      stderr: raw.stderr,
    };
  }

  async listInstalledEditors(
    cliPath: string
  ): Promise<UnityInstalledEditorInfo[]> {
    const res = await this.runJson<{
      items?: Array<{
        version?: string;
        architecture?: string;
        location?: string;
        default?: boolean;
      }>;
    }>(cliPath, ['editors', '--installed']);
    const items = res.envelope?.data?.items ?? [];
    return items
      .filter((e) => typeof e.version === 'string' && e.version.length > 0)
      .map((e) => ({
        version: e.version!,
        architecture: e.architecture ?? process.arch,
        location: e.location ?? '',
        isDefault: Boolean(e.default),
      }));
  }

  async listRunningEditors(cliPath: string): Promise<UnityRunningEditorInfo[]> {
    const res = await this.runJson<{
      items?: Array<Record<string, unknown>>;
      instances?: Array<Record<string, unknown>>;
    }>(cliPath, ['editors', 'running']);
    const rows = res.envelope?.data?.items ?? res.envelope?.data?.instances ?? [];
    return rows
      .filter((r) => typeof r.projectPath === 'string' && r.projectPath.length > 0)
      .map((r) => ({
        pid: Number(r.pid ?? 0),
        projectPath: String(r.projectPath),
        projectName:
          typeof r.projectName === 'string' ? r.projectName : undefined,
        editorVersion:
          typeof r.editorVersion === 'string'
            ? r.editorVersion
            : typeof r.unityVersion === 'string'
              ? r.unityVersion
              : null,
        port: typeof r.port === 'number' ? r.port : null,
        hasPipeline: Boolean(r.hasPipeline),
        reachable: Boolean(r.reachable),
      }));
  }

  async listRegisteredProjects(
    cliPath: string
  ): Promise<UnityRegisteredProjectInfo[]> {
    const res = await this.runJson<{
      items?: Array<Record<string, unknown>>;
    }>(cliPath, ['projects', '--all']);
    const rows = res.envelope?.data?.items ?? [];
    return rows
      .filter((r) => typeof r.path === 'string' && r.path.length > 0)
      .map((r) => ({
        name:
          typeof r.name === 'string' && r.name.trim()
            ? r.name
            : path.basename(String(r.path)),
        path: String(r.path),
        editorVersion:
          typeof r.editorVersion === 'string'
            ? r.editorVersion
            : typeof r.version === 'string'
              ? r.version
              : null,
      }));
  }

  async getAuthStatus(cliPath: string): Promise<UnityAuthStatusInfo> {
    const res = await this.runJson<{
      loggedIn?: boolean;
      user?: { name?: string; email?: string } | string;
      adoptable?: boolean;
      adoptCommand?: string;
    }>(cliPath, ['auth', 'status']);
    const d = res.envelope?.data;
    const loggedIn = Boolean(res.envelope?.success && d?.loggedIn);
    let user: string | null = null;
    if (typeof d?.user === 'string') {
      user = d.user;
    } else if (d?.user && typeof d.user === 'object') {
      user = d.user.email || d.user.name || null;
    }
    return {
      loggedIn,
      user,
      adoptable: Boolean(d?.adoptable),
      adoptCommand: d?.adoptCommand ?? null,
    };
  }

  async getLicenseStatus(cliPath: string): Promise<UnityLicenseStatusInfo> {
    const res = await this.runJson<{
      active?: boolean;
      signedIn?: boolean;
      floatingServerHealthy?: boolean;
    }>(cliPath, ['license', 'status'], { timeoutMs: 60_000 });
    const d = res.envelope?.data;
    const errorCode = res.envelope?.errors?.[0]?.code;
    return {
      active: Boolean(d?.active || d?.floatingServerHealthy),
      signedIn: Boolean(d?.signedIn),
      floatingServerHealthy: Boolean(d?.floatingServerHealthy),
      errorCode,
    };
  }

  async getPipelineStatus(
    cliPath: string,
    projectPath: string
  ): Promise<UnityPipelineStatusInfo> {
    const res = await this.runJson<{
      items?: Array<{
        state?: string;
        safeMode?: { compileErrors?: Array<{ file?: string; line?: number; code?: string; message?: string }> };
      }>;
    }>(cliPath, ['status', '--project-path', projectPath], { timeoutMs: 15_000 });
    const item = res.envelope?.data?.items?.[0];
    const errorCode = res.envelope?.errors?.[0]?.code;
    const safeModeErrors = item?.safeMode?.compileErrors?.map(
      (e) =>
        `${e.file ?? ''}${e.line ? `(${e.line})` : ''}: ${e.code ?? 'error'} ${e.message ?? ''}`.trim()
    );
    return {
      ready: Boolean(res.envelope?.success && item?.state === 'ready'),
      state: item?.state,
      safeModeErrors,
      errorCode,
    };
  }

  async installEditor(
    cliPath: string,
    version: string,
    changeset?: string,
    onProgress?: (ev: EditorInstallProgressEvent) => void,
    signal?: AbortSignal
  ): Promise<{ ok: boolean; error?: string }> {
    const args = ['install', version, '--yes', '--accept-eula', '--format', 'ndjson', '--no-banner'];
    if (changeset) {
      args.splice(2, 0, '--changeset', changeset);
    }
    let lastError = '';
    const res = await runRawProcess(cliPath, args, {
      timeoutMs: 60 * 60 * 1000, // up to 60 min for multi-GB Editor download
      signal,
      onStdoutLine: (line) => {
        const ev = parseUnityInstallNdjsonLine(line);
        if (ev) onProgress?.(ev);
        try {
          const obj = JSON.parse(line) as UnityCliEnvelope;
          if (obj.success === false && obj.errors?.[0]?.message) {
            lastError = obj.errors[0].message;
          }
        } catch {
          // ignore
        }
      },
      onStderrLine: (line) => {
        if (line.trim()) {
          onProgress?.({ phase: 'download', percent: 15, message: line.trim() });
        }
      },
    });

    if (res.exitCode === 0) {
      return { ok: true };
    }
    return {
      ok: false,
      error:
        lastError ||
        res.stderr.trim() ||
        `Unity Editor ${version} installation failed (exit ${res.exitCode}).`,
    };
  }

  async runRecompile(
    cliPath: string,
    projectPath: string,
    signal?: AbortSignal
  ): Promise<{ ok: boolean; compileErrors?: string[]; error?: string }> {
    const res = await this.runJson<{
      errors?: Array<{ file?: string; line?: number; code?: string; message?: string }>;
    }>(cliPath, ['recompile', '--project-path', projectPath, '--timeout', '180'], {
      timeoutMs: 200_000,
      signal,
    });
    if (res.exitCode === 0 && res.envelope?.success) {
      return { ok: true };
    }
    const compileErrors = (res.envelope?.data?.errors ?? []).map((e) =>
      `${e.file ?? ''}${e.line ? `(${e.line})` : ''}: ${e.code ?? 'error'} ${e.message ?? ''}`.trim()
    );
    return {
      ok: false,
      compileErrors,
      error:
        res.envelope?.errors?.[0]?.message ||
        res.stderr.trim() ||
        `Unity recompile failed (exit ${res.exitCode}).`,
    };
  }

  async runPackageResolve(
    cliPath: string,
    projectPath: string,
    signal?: AbortSignal
  ): Promise<{ ok: boolean; error?: string }> {
    // Trigger UPM package resolution inside the open Editor (may trigger a domain reload)
    await this.runJson<unknown>(
      cliPath,
      ['command', 'package_resolve', '--project-path', projectPath, '--timeout', '120'],
      { timeoutMs: 130_000, signal }
    ).catch(() => undefined);

    // Give Unity a short moment to kick off UPM resolve / domain reload, then wait until Pipeline is ready again
    await new Promise((r) => setTimeout(r, 1500));
    const readyRes = await this.runJson<unknown>(
      cliPath,
      ['status', '--until-ready', '--project-path', projectPath, '--timeout', '180'],
      { timeoutMs: 190_000, signal }
    );
    if (readyRes.exitCode === 0 && readyRes.envelope?.success !== false) {
      return { ok: true };
    }
    return {
      ok: false,
      error:
        readyRes.envelope?.errors?.[0]?.message ||
        readyRes.stderr.trim() ||
        'Timed out waiting for Unity Editor after resolving packages.',
    };
  }

  async runPipelineSync(
    cliPath: string,
    projectPath: string,
    args: { requestFile: string; bridgeUrl: string; jobId: string },
    signal?: AbortSignal
  ): Promise<{ ok: boolean; queued?: boolean; error?: string }> {
    const res = await this.runJson<unknown>(
      cliPath,
      [
        'command',
        'uistudio_sync',
        '--project-path',
        projectPath,
        '--timeout',
        '120',
        '--request_file',
        args.requestFile,
        '--bridge_url',
        args.bridgeUrl,
        '--job_id',
        args.jobId,
      ],
      { timeoutMs: 130_000, signal }
    );
    if (res.exitCode === 0 && res.envelope?.success !== false) {
      // Check if the Pipeline command returned a JSON payload with { ok, queued, message }
      const rawData = res.envelope?.data as
        | { result?: string | { ok?: boolean; queued?: boolean; message?: string }; ok?: boolean; queued?: boolean; message?: string }
        | undefined;
      let parsedPayload: { ok?: boolean; queued?: boolean; message?: string } | null = null;
      const candidate = rawData?.result ?? rawData;
      if (typeof candidate === 'string') {
        try {
          parsedPayload = JSON.parse(candidate) as { ok?: boolean; queued?: boolean; message?: string };
        } catch {
          // non-JSON result string
        }
      } else if (candidate && typeof candidate === 'object') {
        parsedPayload = candidate;
      }
      if (parsedPayload && parsedPayload.ok === false) {
        return {
          ok: false,
          error: parsedPayload.message || "Pipeline command 'uistudio_sync' reported failure.",
        };
      }
      return { ok: true, queued: Boolean(parsedPayload?.queued) };
    }
    return {
      ok: false,
      error:
        res.envelope?.errors?.[0]?.message ||
        res.stderr.trim() ||
        `Pipeline command 'uistudio_sync' failed (exit ${res.exitCode}).`,
    };
  }

  async runHeadlessSync(
    cliPath: string,
    projectPath: string,
    editorVersion: string,
    args: { requestFile: string; bridgeUrl: string; jobId: string },
    logFile: string,
    onLog?: (line: string) => void,
    signal?: AbortSignal
  ): Promise<{ ok: boolean; exitCode: number; compileErrors: string[]; error?: string }> {
    // IMPORTANT: `unity run` manages -batchmode, -quit, and -projectPath automatically.
    // We deliberately omit -nographics so Graphics.Blit / RenderTexture rasterization for PSD/TGA/TIF works!
    const cliArgs = [
      'run',
      projectPath,
      '--editor-version',
      editorVersion,
      '--log-file',
      logFile,
      '--no-tail',
      '--timeout',
      '600',
      '--no-banner',
      '--',
      '-executeMethod',
      'UnityUIStudio.Editor.Sync.UIStudioCliSync.RunIncrementalSync',
      '-uiStudioRequestFile',
      args.requestFile,
      '-uiStudioBridgeUrl',
      args.bridgeUrl,
      '-uiStudioSyncJobId',
      args.jobId,
    ];

    const res = await runRawProcess(cliPath, cliArgs, {
      timeoutMs: 620_000,
      signal,
      onStdoutLine: (l) => l.trim() && onLog?.(l.trim()),
      onStderrLine: (l) => l.trim() && onLog?.(l.trim()),
    });

    if (res.exitCode === 0) {
      return { ok: true, exitCode: 0, compileErrors: [] };
    }

    let compileErrors: string[] = [];
    try {
      const logContent = await fs.readFile(logFile, 'utf8');
      compileErrors = extractCompileErrorsFromLog(logContent);
    } catch {
      // log file not created
    }

    const combinedErr =
      compileErrors.length > 0
        ? `Unity project has C# compile errors (${compileErrors.length} error(s)).`
        : res.stderr.trim() ||
          res.stdout.trim() ||
          `Unity headless sync exited with code ${res.exitCode}.`;

    return {
      ok: false,
      exitCode: res.exitCode,
      compileErrors,
      error: combinedErr,
    };
  }

  async loginAuth(
    cliPath: string,
    onAuthUrl?: (url: string) => void,
    signal?: AbortSignal
  ): Promise<{ ok: boolean; authUrl?: string; message?: string }> {
    let capturedUrl: string | undefined;
    const env = buildNonInteractiveUnityEnv();
    // Allow interactive OAuth browser login flow
    delete env.UNITY_NON_INTERACTIVE;

    const res = await runRawProcess(
      cliPath,
      ['auth', 'login', '--format', 'json', '--no-banner'],
      {
        env,
        timeoutMs: 180_000,
        signal,
        onStderrLine: (line) => {
          const m = line.match(/auth_url=(\S+)/i);
          if (m) {
            capturedUrl = m[1];
            onAuthUrl?.(capturedUrl);
          }
        },
      }
    );
    const envJson = parseUnityCliJsonEnvelope<{ loggedIn?: boolean }>(res.stdout);
    if (res.exitCode === 0 && envJson?.success) {
      return { ok: true, authUrl: capturedUrl, message: 'Signed in to Unity.' };
    }
    return {
      ok: false,
      authUrl: capturedUrl,
      message:
        envJson?.errors?.[0]?.message ||
        res.stderr.trim() ||
        'Unity sign-in did not complete.',
    };
  }

  async activateLicense(
    cliPath: string,
    mode: 'entitlement' | 'personal',
    signal?: AbortSignal
  ): Promise<{ ok: boolean; message?: string }> {
    const args =
      mode === 'personal'
        ? ['license', 'activate', '--personal', '--accept-eula']
        : ['license', 'activate'];
    const res = await this.runJson<unknown>(cliPath, args, {
      timeoutMs: 60_000,
      signal,
    });
    if (res.exitCode === 0 && res.envelope?.success) {
      return { ok: true, message: 'Unity license activated.' };
    }
    return {
      ok: false,
      message:
        res.envelope?.errors?.[0]?.message ||
        res.stderr.trim() ||
        'Could not activate Unity license.',
    };
  }
}
