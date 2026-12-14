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
import {
  isForeignOsPath,
  sanitizeUserInputPath,
} from './unityPathUtils.js';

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
 * Normalizes a Unity version string for reliable equality comparison:
 * trims whitespace, strips optional revision suffixes like `(abcdef123)`,
 * lowercases, and expands Unity 6 short aliases (`6.3.20f1` -> `6000.3.20f1`).
 */
export function normalizeUnityVersion(version: string): string {
  const cleaned = version
    .trim()
    .replace(/\s*\([^)]*\)\s*$/, '')
    .trim()
    .toLowerCase();
  if (/^6\.\d+\.\d+/.test(cleaned)) {
    return `6000.${cleaned.slice(2)}`;
  }
  return cleaned;
}

/**
 * Normalizes OS/Unity architecture names (`x64`/`amd64`/`x86_64` -> `x86_64`,
 * `arm64`/`aarch64` -> `arm64`) so Intel and Apple Silicon Macs match Unity CLI/Hub reliably.
 */
export function normalizeUnityArchitecture(
  arch: string = process.arch
): string {
  const lower = arch.trim().toLowerCase();
  if (
    lower === 'x64' ||
    lower === 'x86_64' ||
    lower === 'amd64' ||
    lower === 'intel'
  ) {
    return 'x86_64';
  }
  if (lower === 'arm64' || lower === 'aarch64' || lower === 'apple silicon') {
    return 'arm64';
  }
  return lower || 'x86_64';
}

const UNITY_VERSION_SEGMENT_RE =
  /^(?:6000|6|20\d{2})\.\d+\.\d+[a-z]\d+(?:[._-][a-z0-9]+)?$/i;

/**
 * Attempts to infer a Unity Editor version (e.g. `6000.3.20f1`) from a file or
 * directory path (and on macOS, optionally from `Unity.app/Contents/Info.plist`).
 */
export function inferUnityVersionFromPath(
  inputPath: string,
  platform: NodeJS.Platform = process.platform
): string | null {
  const segments = inputPath
    .split(/[\\/]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .reverse();

  for (const seg of segments) {
    if (UNITY_VERSION_SEGMENT_RE.test(seg)) {
      return /^6\./.test(seg) ? `6000.${seg.slice(2)}` : seg;
    }
    const embedded = seg.match(
      /((?:6000|20\d{2})\.\d+\.\d+[a-z]\d+)/i
    );
    if (embedded) {
      return embedded[1];
    }
  }

  if (platform === 'darwin') {
    const appIdx = inputPath.toLowerCase().lastIndexOf('.app');
    if (appIdx >= 0) {
      const plistPath = path.join(
        inputPath.slice(0, appIdx + 4),
        'Contents',
        'Info.plist'
      );
      try {
        if (fsSync.existsSync(plistPath)) {
          const plist = fsSync.readFileSync(plistPath, 'utf8');
          const m = plist.match(
            /<key>(?:UnityBuildNumber|CFBundleShortVersionString|CFBundleVersion)<\/key>\s*<string>([^<]+)<\/string>/i
          );
          if (m?.[1]) {
            const embedded = m[1].match(/((?:6000|20\d{2})\.\d+\.\d+[a-z]\d+)/i);
            if (embedded) return embedded[1];
          }
        }
      } catch {
        // ignore unreadable Info.plist
      }
    }
  }

  return null;
}

export interface ResolvedUnityEditorExecutable {
  executablePath: string;
  inferredVersion: string | null;
}

/**
 * Resolves a user-supplied or discovered path (which may point directly to
 * `Unity.exe` / `Unity`, an `Editor` folder, a macOS `Unity.app` bundle, or
 * a Hub version folder like `E:\Unity\6000.3.20f1`) to the actual Unity
 * Editor executable on disk.
 */
export function resolveUnityEditorExecutable(
  inputPath: string,
  platform: NodeJS.Platform = process.platform,
  homeDir: string = os.homedir()
): ResolvedUnityEditorExecutable | null {
  const cleaned = sanitizeUserInputPath(inputPath, platform, homeDir);
  if (!cleaned) return null;
  if (isForeignOsPath(cleaned, platform) && !fsSync.existsSync(cleaned)) {
    return null;
  }

  const resolved = path.resolve(cleaned);
  let stat: fsSync.Stats;
  try {
    stat = fsSync.statSync(resolved);
  } catch {
    return null;
  }

  const checkFile = (candidate: string): ResolvedUnityEditorExecutable | null => {
    try {
      if (fsSync.existsSync(candidate) && fsSync.statSync(candidate).isFile()) {
        return {
          executablePath: path.resolve(candidate),
          inferredVersion: inferUnityVersionFromPath(candidate, platform),
        };
      }
    } catch {
      // ignore
    }
    return null;
  };

  if (stat.isFile()) {
    const base = path.basename(resolved).toLowerCase();
    if (platform === 'win32') {
      if (base.endsWith('.exe')) {
        return {
          executablePath: resolved,
          inferredVersion: inferUnityVersionFromPath(resolved, platform),
        };
      }
      return null;
    }
    if (base === 'unity' || base.startsWith('unity')) {
      return {
        executablePath: resolved,
        inferredVersion: inferUnityVersionFromPath(resolved, platform),
      };
    }
    return null;
  }

  if (stat.isDirectory()) {
    const candidates =
      platform === 'win32'
        ? [
            path.join(resolved, 'Unity.exe'),
            path.join(resolved, 'Editor', 'Unity.exe'),
          ]
        : platform === 'darwin'
          ? [
              path.join(resolved, 'Contents', 'MacOS', 'Unity'),
              path.join(resolved, 'Unity.app', 'Contents', 'MacOS', 'Unity'),
              path.join(resolved, 'Editor', 'Unity.app', 'Contents', 'MacOS', 'Unity'),
            ]
          : [
              path.join(resolved, 'Unity'),
              path.join(resolved, 'Editor', 'Unity'),
            ];

    for (const candidate of candidates) {
      const hit = checkFile(candidate);
      if (hit) return hit;
    }
  }

  return null;
}

function getUnityHubConfigDir(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  homeDir: string
): string {
  if (platform === 'win32') {
    const appData = env.APPDATA || path.join(homeDir, 'AppData', 'Roaming');
    return path.join(appData, 'UnityHub');
  }
  if (platform === 'darwin') {
    return path.join(homeDir, 'Library', 'Application Support', 'UnityHub');
  }
  const xdg = env.XDG_CONFIG_HOME || path.join(homeDir, '.config');
  return path.join(xdg, 'UnityHub');
}

function parseUnityHubEditorsJson(
  raw: unknown
): Array<{ version?: string; location: string; architecture?: string }> {
  const results: Array<{ version?: string; location: string; architecture?: string }> = [];
  if (!raw) return results;

  const pushEntry = (loc: unknown, ver?: unknown, arch?: unknown) => {
    const version = typeof ver === 'string' && ver.trim() ? ver.trim() : undefined;
    const architecture =
      typeof arch === 'string' && arch.trim() ? arch.trim() : undefined;
    if (typeof loc === 'string' && loc.trim()) {
      results.push({ version, location: loc.trim(), architecture });
    } else if (Array.isArray(loc)) {
      for (const item of loc) {
        if (typeof item === 'string' && item.trim()) {
          results.push({ version, location: item.trim(), architecture });
        }
      }
    }
  };

  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (entry && typeof entry === 'object') {
        const obj = entry as Record<string, unknown>;
        pushEntry(obj.location ?? obj.path, obj.version, obj.architecture);
      }
    }
    return results;
  }

  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.data)) {
      return parseUnityHubEditorsJson(obj.data);
    }
    for (const [key, val] of Object.entries(obj)) {
      if (val && typeof val === 'object') {
        const entry = val as Record<string, unknown>;
        pushEntry(entry.location ?? entry.path, entry.version ?? key, entry.architecture);
      } else if (typeof val === 'string') {
        pushEntry(val, key);
      }
    }
  }

  return results;
}

/**
 * Discovers installed Unity Editors directly from disk using:
 * 1. User-configured manual Unity Editor paths
 * 2. Unity Hub config files (`secondaryInstallPath.json`, `editors.json`, `editors-v2.json`)
 * 3. Standard OS Unity install directories
 *
 * This acts as a resilient fallback/supplement when `unity editors --installed`
 * misses standalone installations, custom drives, or unregistered Hub folders.
 */
export async function discoverUnityEditorsOnDisk(
  options: {
    platform?: NodeJS.Platform;
    env?: NodeJS.ProcessEnv;
    homeDir?: string;
    customPaths?: string[];
    extraRoots?: string[];
  } = {}
): Promise<UnityInstalledEditorInfo[]> {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const homeDir = options.homeDir ?? os.homedir();

  const discovered: UnityInstalledEditorInfo[] = [];
  const seenLocations = new Set<string>();

  const addCandidate = (
    rawPath: string,
    explicitVersion?: string,
    explicitArch?: string
  ) => {
    const resolved = resolveUnityEditorExecutable(rawPath, platform, homeDir);
    if (!resolved) return;
    const normLoc =
      platform === 'win32' || platform === 'darwin'
        ? resolved.executablePath.toLowerCase()
        : resolved.executablePath;
    if (seenLocations.has(normLoc)) return;
    seenLocations.add(normLoc);
    const version = explicitVersion?.trim() || resolved.inferredVersion;
    if (!version) return;
    discovered.push({
      version,
      architecture: normalizeUnityArchitecture(explicitArch || process.arch),
      location: resolved.executablePath,
      isDefault: false,
    });
  };

  // 1. User-supplied manual editor paths
  for (const p of options.customPaths ?? []) {
    if (typeof p === 'string' && p.trim()) {
      addCandidate(p);
    }
  }

  // 2. Unity Hub config files (secondaryInstallPath.json, editors.json, editors-v2.json)
  const hubDir = getUnityHubConfigDir(platform, env, homeDir);
  const scanRoots = new Set<string>(options.extraRoots ?? []);

  try {
    const secPathFile = path.join(hubDir, 'secondaryInstallPath.json');
    if (fsSync.existsSync(secPathFile)) {
      const rawText = await fs.readFile(secPathFile, 'utf8');
      const parsed = JSON.parse(rawText) as unknown;
      if (typeof parsed === 'string' && parsed.trim()) {
        scanRoots.add(parsed.trim());
      } else if (
        parsed &&
        typeof parsed === 'object' &&
        typeof (parsed as { path?: unknown }).path === 'string'
      ) {
        scanRoots.add((parsed as { path: string }).path.trim());
      }
    }
  } catch {
    // ignore malformed Hub config
  }

  for (const fileName of ['editors.json', 'editors-v2.json']) {
    try {
      const editorsFile = path.join(hubDir, fileName);
      if (fsSync.existsSync(editorsFile)) {
        const rawText = await fs.readFile(editorsFile, 'utf8');
        const entries = parseUnityHubEditorsJson(JSON.parse(rawText));
        for (const entry of entries) {
          addCandidate(entry.location, entry.version, entry.architecture);
        }
      }
    } catch {
      // ignore malformed Hub editors json
    }
  }

  // 3. Standard OS Unity Hub & standalone install roots
  if (platform === 'win32') {
    const pf = env.ProgramFiles || 'C:\\Program Files';
    const pf86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const localAppData = env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local');
    scanRoots.add(path.join(pf, 'Unity', 'Hub', 'Editor'));
    scanRoots.add(path.join(pf86, 'Unity', 'Hub', 'Editor'));
    scanRoots.add(path.join(localAppData, 'Unity', 'Hub', 'Editor'));
    addCandidate(path.join(pf, 'Unity'));
  } else if (platform === 'darwin') {
    scanRoots.add('/Applications/Unity/Hub/Editor');
    scanRoots.add(path.join(homeDir, 'Applications', 'Unity', 'Hub', 'Editor'));
    addCandidate('/Applications/Unity');
    addCandidate('/Applications/Unity.app');
  } else {
    scanRoots.add(path.join(homeDir, 'Unity', 'Hub', 'Editor'));
    scanRoots.add('/opt/unity/editor');
    scanRoots.add('/opt/Unity/Hub/Editor');
  }

  for (const root of scanRoots) {
    if (!root) continue;
    try {
      const entries = await fs.readdir(root, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
        const childDir = path.join(root, entry.name);
        addCandidate(
          childDir,
          UNITY_VERSION_SEGMENT_RE.test(entry.name) ? entry.name : undefined
        );
      }
    } catch {
      // root does not exist or is unreadable
    }
  }

  return discovered;
}

/**
 * Discovers registered Unity projects directly from Unity Hub's `projects-v1.json`
 * (`~/Library/Application Support/UnityHub/projects-v1.json` on macOS,
 *  `%APPDATA%/UnityHub/projects-v1.json` on Windows), sorted by most recently modified.
 * Allows macOS/Windows users to pick their local Unity project in 1 click even BEFORE
 * Unity CLI is installed.
 */
export async function discoverUnityHubProjectsOnDisk(
  options: {
    platform?: NodeJS.Platform;
    env?: NodeJS.ProcessEnv;
    homeDir?: string;
    requireExistingAssets?: boolean;
  } = {}
): Promise<UnityRegisteredProjectInfo[]> {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const homeDir = options.homeDir ?? os.homedir();
  const requireExisting = options.requireExistingAssets ?? true;

  const hubDir = getUnityHubConfigDir(platform, env, homeDir);
  const projectsFile = path.join(hubDir, 'projects-v1.json');

  try {
    if (!fsSync.existsSync(projectsFile)) return [];
    const rawText = await fs.readFile(projectsFile, 'utf8');
    const parsed = JSON.parse(rawText) as {
      data?: Record<
        string,
        {
          title?: string;
          name?: string;
          path?: string;
          version?: string;
          editorVersion?: string;
          lastModified?: number | null;
        }
      >;
    };
    const dataObj = parsed?.data;
    if (!dataObj || typeof dataObj !== 'object') return [];

    const rows: Array<UnityRegisteredProjectInfo & { lastModified: number }> = [];
    const seen = new Set<string>();

    for (const [keyPath, entry] of Object.entries(dataObj)) {
      if (!entry || typeof entry !== 'object') continue;
      const projPath =
        typeof entry.path === 'string' && entry.path.trim()
          ? entry.path.trim()
          : keyPath.trim();
      if (!projPath || isForeignOsPath(projPath, platform)) continue;

      if (requireExisting) {
        try {
          if (!fsSync.existsSync(path.join(projPath, 'Assets'))) continue;
        } catch {
          continue;
        }
      }

      const normKey = normalizeUnityProjectPath(projPath, platform, homeDir);
      if (seen.has(normKey)) continue;
      seen.add(normKey);

      const title =
        typeof entry.title === 'string' && entry.title.trim()
          ? entry.title.trim()
          : typeof entry.name === 'string' && entry.name.trim()
            ? entry.name.trim()
            : path.basename(projPath);
      const editorVersion =
        typeof entry.editorVersion === 'string' && entry.editorVersion.trim()
          ? entry.editorVersion.trim()
          : typeof entry.version === 'string' && entry.version.trim()
            ? entry.version.trim()
            : null;

      rows.push({
        name: title,
        path: projPath,
        editorVersion,
        lastModified:
          typeof entry.lastModified === 'number' && Number.isFinite(entry.lastModified)
            ? entry.lastModified
            : 0,
      });
    }

    rows.sort((a, b) => b.lastModified - a.lastModified);
    return rows.map(({ lastModified: _lm, ...info }) => info);
  } catch {
    return [];
  }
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
 * Extracts high-signal failure lines from a Unity batchmode Editor.log when
 * headless sync fails without C# compile errors (e.g. project lock, license error,
 * missing UPM package, or UIStudioCliSync error).
 */
export function extractFailureSummaryFromLog(logText: string): string | null {
  const patterns = [
    /\[Unity UI Studio\]\s+CLI incremental sync failed:/i,
    /Multiple Unity instances cannot open the same project/i,
    /Another Unity instance is running with this project/i,
    /Aborting batchmode due to failure:/i,
    /executeMethod\s+.*(?:not found|could not|failed|invalid)/i,
    /No valid Unity Editor license|No valid license|Failed to activate license|License entitlement/i,
    /An error occurred while resolving packages/i,
  ];
  const matches: string[] = [];
  const seen = new Set<string>();
  for (const rawLine of logText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (patterns.some((re) => re.test(line))) {
      if (!seen.has(line)) {
        seen.add(line);
        matches.push(line);
        if (matches.length >= 3) break;
      }
    }
  }
  return matches.length > 0 ? matches.join('\n') : null;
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

export function normalizeUnityProjectPath(
  p: string,
  platform: NodeJS.Platform = process.platform,
  homeDir: string = os.homedir()
): string {
  const cleaned = sanitizeUserInputPath(p, platform, homeDir);
  if (!cleaned) return '';

  // Never let POSIX path.resolve() prepend "/" onto a foreign Windows path like "D:\..."
  if (isForeignOsPath(cleaned, platform)) {
    return cleaned.replace(/[\\/]+$/, '').toLowerCase();
  }

  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  let resolved = pathMod.resolve(cleaned);

  // On macOS/Linux, resolve symlinks (e.g. /var -> /private/var) and APFS canonical case
  if (platform === process.platform) {
    try {
      resolved = fsSync.realpathSync.native(resolved);
    } catch {
      // Path may not exist on disk (e.g. mocked/remote path); keep path.resolve result
    }
  }

  resolved = resolved.replace(/[\\/]+$/, '');
  return platform === 'win32' || platform === 'darwin'
    ? resolved.toLowerCase()
    : resolved;
}

export function buildNonInteractiveUnityEnv(
  extra: NodeJS.ProcessEnv = {}
): NodeJS.ProcessEnv {
  const home = os.homedir();
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...(process.platform !== 'win32' && !process.env.HOME ? { HOME: home } : {}),
    UNITY_NO_BANNER: '1',
    UNITY_NO_PAGER: '1',
    UNITY_NO_CONSENT_PROMPT: '1',
    UNITY_NO_UPDATE_CHECK: '1',
    UNITY_NO_AGENT_HINTS: '1',
    UNITY_NON_INTERACTIVE: '1',
    NO_COLOR: '1',
    ...extra,
  };
  if (process.platform === 'darwin') {
    const extraBins = [
      path.join(home, '.unity', 'bin'),
      path.join(home, '.local', 'bin'),
      path.join(home, 'bin'),
      '/opt/homebrew/bin',
      '/usr/local/bin',
      path.join(home, 'Library', 'Application Support', 'Unity', 'bin'),
    ];
    const requiredSystemBins = ['/usr/bin', '/bin', '/usr/sbin', '/sbin'];
    const currentPath = env.PATH ?? requiredSystemBins.join(':');
    const parts = currentPath.split(':').filter(Boolean);
    for (const sysBin of requiredSystemBins) {
      if (!parts.includes(sysBin)) {
        parts.push(sysBin);
      }
    }
    for (const bin of extraBins.slice().reverse()) {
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
      pathMod.join(homeDir, '.unity', 'bin', 'unity'),
      pathMod.join(homeDir, '.local', 'bin', 'unity'),
      pathMod.join(homeDir, 'bin', 'unity'),
      '/opt/homebrew/bin/unity',
      '/usr/local/bin/unity',
      pathMod.join(homeDir, 'Library', 'Application Support', 'Unity', 'bin', 'unity')
    );
  } else {
    candidates.push(
      pathMod.join(homeDir, '.local', 'bin', 'unity'),
      pathMod.join(homeDir, '.unity', 'bin', 'unity'),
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
    args: {
      requestFile: string;
      bridgeUrl: string;
      jobId: string;
      editorPath?: string;
    },
    logFile: string,
    onLog?: (line: string) => void,
    signal?: AbortSignal
  ): Promise<{ ok: boolean; exitCode: number; compileErrors: string[]; error?: string }>;
  registerEditorPath?(cliPath: string, editorPath: string): Promise<boolean>;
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

export interface DefaultUnityCliClientOptions {
  getCustomEditorPaths?: () => string[];
}

export class DefaultUnityCliClient implements UnityCliClient {
  private readonly getCustomEditorPaths?: () => string[];

  constructor(options: DefaultUnityCliClientOptions = {}) {
    this.getCustomEditorPaths = options.getCustomEditorPaths;
  }

  async resolveCliPath(): Promise<string | null> {
    const isRunnableFile = (candidate: string): boolean => {
      try {
        if (!fsSync.existsSync(candidate) || !fsSync.statSync(candidate).isFile()) {
          return false;
        }
        if (process.platform !== 'win32') {
          fsSync.accessSync(candidate, fsSync.constants.X_OK);
        }
        return true;
      } catch {
        return false;
      }
    };

    for (const candidate of getCandidateUnityCliPaths()) {
      if (isRunnableFile(candidate)) {
        return candidate;
      }
    }

    // Fallback to OS PATH lookup (including login shells on macOS for Finder-launched Electron apps)
    try {
      if (process.platform === 'win32') {
        const res = await runRawProcess('where.exe', ['unity'], { timeoutMs: 5000 });
        if (res.exitCode === 0) {
          const first = res.stdout
            .split(/\r?\n/)
            .map((l) => l.trim())
            .find((l) => l.length > 0 && isRunnableFile(l));
          if (first) return first;
        }
      } else {
        const shells =
          process.platform === 'darwin'
            ? ['/bin/zsh', '/bin/bash']
            : ['/bin/bash', '/bin/sh'];
        for (const shell of shells) {
          if (!fsSync.existsSync(shell)) continue;
          const res = await runRawProcess(shell, ['-lc', 'command -v unity'], {
            timeoutMs: 5000,
          }).catch(() => null);
          if (res && res.exitCode === 0) {
            const found = res.stdout.trim().split(/\r?\n/).pop()?.trim();
            if (found && isRunnableFile(found)) return found;
          }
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
      // Use non-login `-c` with our enriched env (PATH + HOME) so broken user dotfiles
      // (~/.bash_profile) or path_helper never hang or abort the automated installer.
      const res = await runRawProcess(
        '/bin/bash',
        ['-c', 'curl -fsSL https://unity.com/install.sh | bash'],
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
    const cliEditors: UnityInstalledEditorInfo[] = [];
    try {
      const res = await this.runJson<{
        items?: Array<{
          version?: string;
          alias?: string;
          architecture?: string;
          location?: string;
          path?: string;
          default?: boolean;
        }>;
        editors?: Array<{
          version?: string;
          alias?: string;
          architecture?: string;
          location?: string;
          path?: string;
          default?: boolean;
        }>;
      }>(cliPath, ['editors', '--installed']);
      const data = res.envelope?.data;
      const rawItems = Array.isArray(data)
        ? data
        : data?.items ?? data?.editors ?? [];
      for (const e of rawItems) {
        if (!e || typeof e !== 'object') continue;
        const ver =
          typeof e.version === 'string' && e.version.trim()
            ? e.version.trim()
            : typeof e.alias === 'string' && e.alias.trim()
              ? e.alias.trim()
              : '';
        if (!ver) continue;
        const locRaw =
          typeof e.location === 'string' && e.location.trim()
            ? e.location.trim()
            : typeof e.path === 'string' && e.path.trim()
              ? e.path.trim()
              : '';
        cliEditors.push({
          version: ver,
          architecture: normalizeUnityArchitecture(e.architecture ?? process.arch),
          location: locRaw,
          isDefault: Boolean(e.default),
        });
      }
    } catch {
      // Fall back to disk discovery if Unity CLI fails or times out
    }

    const diskEditors = await discoverUnityEditorsOnDisk({
      customPaths: this.getCustomEditorPaths?.() ?? [],
    }).catch(() => []);

    // Merge & deduplicate (CLI entries first, supplemented by disk/Hub/manual discovery)
    const merged: UnityInstalledEditorInfo[] = [];
    const seenLocs = new Set<string>();
    const seenVerLocs = new Set<string>();

    const normalizeLocKey = (loc: string): string => {
      if (!loc) return '';
      let resolved =
        resolveUnityEditorExecutable(loc)?.executablePath ?? path.resolve(loc);
      try {
        resolved = fsSync.realpathSync.native(resolved);
      } catch {
        // Path may not exist locally
      }
      return process.platform === 'win32' || process.platform === 'darwin'
        ? resolved.toLowerCase()
        : resolved;
    };

    for (const ed of [...cliEditors, ...diskEditors]) {
      const locKey = normalizeLocKey(ed.location);
      const verKey = normalizeUnityVersion(ed.version);
      if (locKey && seenLocs.has(locKey)) continue;
      if (!locKey && seenVerLocs.has(verKey)) continue;
      if (locKey) seenLocs.add(locKey);
      seenVerLocs.add(verKey);
      merged.push(ed);
    }

    return merged;
  }

  async registerEditorPath(
    cliPath: string,
    editorPath: string
  ): Promise<boolean> {
    const candidates: string[] = [];
    if (process.platform === 'darwin') {
      const macBundleMatch = editorPath.match(/^(.*\.app)[\\/]Contents[\\/]MacOS[\\/][^\\/]+$/i);
      if (macBundleMatch?.[1]) {
        candidates.push(macBundleMatch[1]);
      }
    }
    candidates.push(editorPath);

    for (const target of candidates) {
      try {
        const res = await this.runJson<unknown>(
          cliPath,
          ['editors', 'add', target],
          { timeoutMs: 15_000 }
        );
        if (res.exitCode === 0 && res.envelope?.success !== false) {
          return true;
        }
      } catch {
        // try next candidate
      }
    }
    return false;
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
    const merged: UnityRegisteredProjectInfo[] = [];
    const seen = new Set<string>();

    const pushIfValid = (item: UnityRegisteredProjectInfo) => {
      if (!item.path || isForeignOsPath(item.path)) return;
      try {
        if (!fsSync.existsSync(path.join(item.path, 'Assets'))) return;
      } catch {
        return;
      }
      const key = normalizeUnityProjectPath(item.path);
      if (seen.has(key)) return;
      seen.add(key);
      merged.push(item);
    };

    try {
      const res = await this.runJson<{
        items?: Array<Record<string, unknown>>;
      }>(cliPath, ['projects', '--all']);
      const rows = res.envelope?.data?.items ?? [];
      for (const r of rows) {
        if (typeof r.path !== 'string' || !r.path.trim()) continue;
        const projPath = r.path.trim();
        const rawTitle =
          typeof r.title === 'string' && r.title.trim()
            ? r.title.trim()
            : typeof r.name === 'string' && r.name.trim()
              ? r.name.trim()
              : path.basename(projPath);
        const editorVersion =
          typeof r.editorVersion === 'string' && r.editorVersion.trim()
            ? r.editorVersion.trim()
            : typeof r.version === 'string' && r.version.trim()
              ? r.version.trim()
              : null;
        pushIfValid({
          name: rawTitle,
          path: projPath,
          editorVersion,
        });
      }
    } catch {
      // fall back to Unity Hub disk discovery below
    }

    const hubProjects = await discoverUnityHubProjectsOnDisk().catch(() => []);
    for (const p of hubProjects) {
      pushIfValid(p);
    }

    return merged;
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
    args: {
      requestFile: string;
      bridgeUrl: string;
      jobId: string;
      editorPath?: string;
    },
    logFile: string,
    onLog?: (line: string) => void,
    signal?: AbortSignal
  ): Promise<{ ok: boolean; exitCode: number; compileErrors: string[]; error?: string }> {
    const resolvedManualExe = args.editorPath
      ? resolveUnityEditorExecutable(args.editorPath)?.executablePath ?? args.editorPath
      : undefined;

    // IMPORTANT: `unity run` manages -batchmode, -quit, and -projectPath automatically.
    // We deliberately omit -nographics so Graphics.Blit / RenderTexture rasterization for PSD/TGA/TIF works!
    const editorSelectorArgs = resolvedManualExe
      ? ['--editor-path', resolvedManualExe]
      : ['--editor-version', editorVersion];

    const cliArgs = [
      'run',
      projectPath,
      ...editorSelectorArgs,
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

    let res = await runRawProcess(cliPath, cliArgs, {
      timeoutMs: 620_000,
      signal,
      onStdoutLine: (l) => l.trim() && onLog?.(l.trim()),
      onStderrLine: (l) => l.trim() && onLog?.(l.trim()),
    });

    if (res.exitCode === 0) {
      return { ok: true, exitCode: 0, compileErrors: [] };
    }

    // If an explicit editor executable was supplied and `unity run --editor-path` failed
    // before Unity even wrote to the log file (e.g. older Unity CLI without --editor-path,
    // 0-byte log file, or Hub registry error), invoke the Unity Editor binary directly in batchmode.
    const logHasContent = (() => {
      try {
        return fsSync.existsSync(logFile) && fsSync.statSync(logFile).size > 0;
      } catch {
        return false;
      }
    })();

    if (
      resolvedManualExe &&
      fsSync.existsSync(resolvedManualExe) &&
      !logHasContent
    ) {
      onLog?.(
        `Unity CLI could not launch "${resolvedManualExe}" directly; retrying with direct Unity batchmode invocation...`
      );
      const directArgs = [
        '-batchmode',
        '-quit',
        '-projectPath',
        projectPath,
        '-logFile',
        logFile,
        '-executeMethod',
        'UnityUIStudio.Editor.Sync.UIStudioCliSync.RunIncrementalSync',
        '-uiStudioRequestFile',
        args.requestFile,
        '-uiStudioBridgeUrl',
        args.bridgeUrl,
        '-uiStudioSyncJobId',
        args.jobId,
      ];
      res = await runRawProcess(resolvedManualExe, directArgs, {
        timeoutMs: 620_000,
        signal,
        onStdoutLine: (l) => l.trim() && onLog?.(l.trim()),
        onStderrLine: (l) => l.trim() && onLog?.(l.trim()),
      });
      if (res.exitCode === 0) {
        return { ok: true, exitCode: 0, compileErrors: [] };
      }
    }

    let compileErrors: string[] = [];
    let logFailureSummary: string | null = null;
    try {
      const logContent = await fs.readFile(logFile, 'utf8');
      compileErrors = extractCompileErrorsFromLog(logContent);
      if (compileErrors.length === 0) {
        logFailureSummary = extractFailureSummaryFromLog(logContent);
      }
    } catch {
      // log file not created
    }

    const combinedErr =
      compileErrors.length > 0
        ? `Unity project has C# compile errors (${compileErrors.length} error(s)).`
        : logFailureSummary ||
          res.stderr.trim() ||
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
