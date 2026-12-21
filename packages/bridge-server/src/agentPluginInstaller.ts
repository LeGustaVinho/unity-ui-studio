import { spawnSync } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { compareSemver } from './unityPackageInstaller.js';

export type AgentTargetId = 'antigravity' | 'claude' | 'codex';
export type AgentInstallMode = 'auto' | 'plugin' | 'skills';
export type AgentInstallScope = 'user' | 'project';

export const ALL_AGENT_TARGETS: readonly AgentTargetId[] = [
  'antigravity',
  'claude',
  'codex',
] as const;

export const AGENT_PLUGIN_NAME = 'unity-ui-studio';

const MANAGED_META_FILENAME = '.uistudio-plugin-meta.json';

interface ManagedInstallMeta {
  plugin: string;
  version: string;
  agent: AgentTargetId;
  installKind: 'plugin' | 'skills';
  installedAt: string;
  skills: string[];
}

export interface AgentInstallStatus {
  id: AgentTargetId;
  displayName: string;
  detected: boolean;
  detectionReasons: string[];
  installKind: 'plugin' | 'skills';
  installed: boolean;
  installedVersion: string | null;
  updateAvailable: boolean;
  installPath: string;
  installedSkills: string[];
  marketplaceCommand?: string;
}

export interface AgentPluginStatusReport {
  pluginName: string;
  pluginVersion: string | null;
  pluginSourceAvailable: boolean;
  pluginSourceDir: string | null;
  availableSkills: string[];
  cliAvailable: boolean;
  cliCommand: string | null;
  cliSource: 'env' | 'desktop-bundled' | 'path' | 'repo-dist' | null;
  scope: AgentInstallScope;
  mode: AgentInstallMode;
  detectedCount: number;
  agents: AgentInstallStatus[];
}

export interface AgentInstallActionResult {
  agent: AgentTargetId;
  displayName: string;
  action: 'installed' | 'updated' | 'uninstalled' | 'skipped' | 'not-installed';
  installKind: 'plugin' | 'skills';
  installPath: string;
  skills: string[];
  version: string | null;
  dryRun: boolean;
  marketplaceCommand?: string;
  note?: string;
}

export interface AgentInstallBatchResult {
  ok: boolean;
  pluginVersion: string | null;
  cliHintWritten: string | null;
  results: AgentInstallActionResult[];
}

export interface AgentPluginEnvOptions {
  homeDir?: string;
  cwd?: string;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  pluginSourceDir?: string;
  cliLauncherPath?: string;
  scope?: AgentInstallScope;
  mode?: AgentInstallMode;
  commandExists?: (cmd: string) => string | null;
}

function defaultCommandLookup(
  cmd: string,
  platform: NodeJS.Platform
): string | null {
  try {
    const checker = platform === 'win32' ? 'where.exe' : 'which';
    const res = spawnSync(checker, [cmd], {
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    if (res.status !== 0 || !res.stdout) return null;
    const matches = res.stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => Boolean(l) && fsSync.existsSync(l));
    if (matches.length === 0) return null;
    if (platform === 'win32') {
      const winPreferred =
        matches.find((m) => /\.(exe|com)$/i.test(m)) ??
        matches.find((m) => /\.(cmd|bat)$/i.test(m));
      if (winPreferred) return winPreferred;
    }
    return matches[0];
  } catch {
    return null;
  }
}

function getSafeModuleDir(): string | null {
  try {
    if (typeof __dirname === 'string' && __dirname.length > 0) {
      return __dirname;
    }
  } catch {
    // ignore
  }
  return null;
}

export function resolveAgentPluginSourceDir(
  opts?: Pick<AgentPluginEnvOptions, 'pluginSourceDir' | 'env' | 'cwd'>
): string | null {
  const env = opts?.env ?? process.env;
  const candidates: string[] = [];

  if (opts?.pluginSourceDir) {
    candidates.push(path.resolve(opts.pluginSourceDir));
  }
  if (env.UISTUDIO_PLUGIN_DIR) {
    candidates.push(path.resolve(env.UISTUDIO_PLUGIN_DIR));
  }
  // Compatibility fallback for older Desktop shells (v1.3.1–v1.4.0) whose cliBootstrap
  // updates UISTUDIO_WEB_DIST_DIR to `<releaseDir>/web-editor` without setting UISTUDIO_PLUGIN_DIR.
  if (env.UISTUDIO_WEB_DIST_DIR) {
    candidates.push(path.resolve(env.UISTUDIO_WEB_DIST_DIR, '..', 'agent-plugin'));
  }

  // Packaged Electron resources fallback
  const resourcesPath = (process as unknown as { resourcesPath?: string })
    .resourcesPath;
  if (typeof resourcesPath === 'string' && resourcesPath) {
    candidates.push(path.join(resourcesPath, 'agent-plugin'));
  }

  // Walk upwards from module dir and cwd to find plugins/unity-ui-studio
  const starts = [
    getSafeModuleDir(),
    opts?.cwd ?? process.cwd(),
    path.dirname(process.argv[1] ?? process.cwd()),
  ].filter((d): d is string => Boolean(d));

  for (const start of starts) {
    let cur = path.resolve(start);
    for (let i = 0; i < 8; i++) {
      candidates.push(path.join(cur, 'plugins', AGENT_PLUGIN_NAME));
      candidates.push(path.join(cur, 'agent-plugin'));
      const parent = path.dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }

  for (const dir of candidates) {
    if (
      fsSync.existsSync(path.join(dir, 'plugin.json')) &&
      fsSync.existsSync(path.join(dir, 'skills'))
    ) {
      return dir;
    }
  }
  return null;
}

export function resolveCliBinaryInfo(
  opts?: Pick<
    AgentPluginEnvOptions,
    'cliLauncherPath' | 'env' | 'cwd' | 'platform' | 'homeDir' | 'commandExists'
  >
): {
  available: boolean;
  command: string | null;
  source: 'env' | 'desktop-bundled' | 'path' | 'repo-dist' | null;
} {
  const env = opts?.env ?? process.env;
  const platform = opts?.platform ?? process.platform;
  const home = opts?.homeDir ?? os.homedir();
  const lookup =
    opts?.commandExists ?? ((cmd: string) => defaultCommandLookup(cmd, platform));

  if (env.UISTUDIO_CLI_BIN && fsSync.existsSync(env.UISTUDIO_CLI_BIN)) {
    return {
      available: true,
      command: path.resolve(env.UISTUDIO_CLI_BIN),
      source: 'env',
    };
  }

  if (opts?.cliLauncherPath && fsSync.existsSync(opts.cliLauncherPath)) {
    return {
      available: true,
      command: path.resolve(opts.cliLauncherPath),
      source: 'desktop-bundled',
    };
  }

  const onPath = lookup('uistudio');
  if (onPath) {
    return { available: true, command: onPath, source: 'path' };
  }

  // Standard Desktop install locations
  const desktopCandidates: string[] = [];
  if (platform === 'win32') {
    const localAppData =
      env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    const programFiles = env.ProgramFiles || 'C:\\Program Files';
    desktopCandidates.push(
      path.join(localAppData, 'Programs', 'Unity UI Studio', 'uistudio.cmd'),
      path.join(programFiles, 'Unity UI Studio', 'uistudio.cmd'),
      path.join(localAppData, 'Unity UI Studio', 'uistudio.cmd')
    );
  } else if (platform === 'darwin') {
    desktopCandidates.push(
      '/Applications/Unity UI Studio.app/Contents/uistudio',
      path.join(home, 'Applications', 'Unity UI Studio.app', 'Contents', 'uistudio')
    );
  }
  for (const c of desktopCandidates) {
    if (fsSync.existsSync(c)) {
      return { available: true, command: c, source: 'desktop-bundled' };
    }
  }

  // Monorepo dist fallback
  const starts = [getSafeModuleDir(), opts?.cwd ?? process.cwd()].filter(
    (d): d is string => Boolean(d)
  );
  for (const start of starts) {
    let cur = path.resolve(start);
    for (let i = 0; i < 8; i++) {
      const distCli = path.join(cur, 'packages', 'cli', 'dist', 'cli.js');
      if (fsSync.existsSync(distCli)) {
        return { available: true, command: distCli, source: 'repo-dist' };
      }
      const parent = path.dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }

  return { available: false, command: null, source: null };
}

function readPluginManifestVersion(pluginDir: string): string | null {
  try {
    const raw = fsSync.readFileSync(path.join(pluginDir, 'plugin.json'), 'utf8');
    const parsed = JSON.parse(raw) as { version?: string };
    return typeof parsed.version === 'string' ? parsed.version : null;
  } catch {
    return null;
  }
}

function listAvailableSkillNames(pluginDir: string): string[] {
  const skillsRoot = path.join(pluginDir, 'skills');
  if (!fsSync.existsSync(skillsRoot)) return [];
  return fsSync
    .readdirSync(skillsRoot, { withFileTypes: true })
    .filter(
      (d) =>
        d.isDirectory() &&
        fsSync.existsSync(path.join(skillsRoot, d.name, 'SKILL.md'))
    )
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b));
}

function getEffectiveInstallKind(
  agent: AgentTargetId,
  mode: AgentInstallMode
): 'plugin' | 'skills' {
  if (mode === 'skills') return 'skills';
  if (mode === 'plugin') {
    // Claude Code local filesystem install uses standalone skills unless marketplace is used
    return agent === 'claude' ? 'skills' : 'plugin';
  }
  // mode === 'auto':
  // Antigravity -> native plugin (~/.gemini/config/plugins/unity-ui-studio/)
  // Claude Code -> standalone skills (~/.claude/skills/*) for immediate availability
  // Codex       -> standalone skills (~/.codex/skills/*) for immediate $unity-ui-studio availability
  return agent === 'antigravity' ? 'plugin' : 'skills';
}

function getTargetInstallPath(
  agent: AgentTargetId,
  installKind: 'plugin' | 'skills',
  scope: AgentInstallScope,
  homeDir: string,
  cwd: string
): string {
  if (scope === 'project') {
    if (agent === 'antigravity') {
      return installKind === 'plugin'
        ? path.join(cwd, '.agents', 'plugins', AGENT_PLUGIN_NAME)
        : path.join(cwd, '.agents', 'skills');
    }
    if (agent === 'claude') {
      return path.join(cwd, '.claude', 'skills');
    }
    // codex project scope
    return installKind === 'plugin'
      ? path.join(cwd, '.agents', 'plugins', AGENT_PLUGIN_NAME)
      : path.join(cwd, '.agents', 'skills');
  }

  // user scope
  if (agent === 'antigravity') {
    return installKind === 'plugin'
      ? path.join(homeDir, '.gemini', 'config', 'plugins', AGENT_PLUGIN_NAME)
      : path.join(homeDir, '.gemini', 'config', 'skills');
  }
  if (agent === 'claude') {
    return path.join(homeDir, '.claude', 'skills');
  }
  // codex user scope
  return installKind === 'plugin'
    ? path.join(homeDir, '.agents', 'plugins', AGENT_PLUGIN_NAME)
    : path.join(homeDir, '.codex', 'skills');
}

function getAgentDisplayName(agent: AgentTargetId): string {
  switch (agent) {
    case 'antigravity':
      return 'Google Antigravity';
    case 'claude':
      return 'Claude Code';
    case 'codex':
      return 'OpenAI Codex';
  }
}

function getAgentMarketplaceCommand(agent: AgentTargetId): string | undefined {
  switch (agent) {
    case 'claude':
      return '/plugin marketplace add LeGustaVinho/unity-ui-studio && /plugin install unity-ui-studio@unity-ui-studio';
    case 'codex':
      return 'codex plugin marketplace add LeGustaVinho/unity-ui-studio && codex plugin add unity-ui-studio@unity-ui-studio';
    case 'antigravity':
      return undefined;
  }
}

function detectSingleAgent(
  agent: AgentTargetId,
  homeDir: string,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  lookup: (cmd: string) => string | null
): { detected: boolean; reasons: string[] } {
  const reasons: string[] = [];

  if (agent === 'antigravity') {
    const geminiConfig = path.join(homeDir, '.gemini', 'config');
    const geminiAgy = path.join(homeDir, '.gemini', 'antigravity');
    if (fsSync.existsSync(geminiConfig)) reasons.push('~/.gemini/config');
    if (fsSync.existsSync(geminiAgy)) reasons.push('~/.gemini/antigravity');
    const agyBin = lookup('agy') ?? lookup('antigravity');
    if (agyBin) reasons.push(`CLI: ${path.basename(agyBin)}`);
    if (platform === 'win32') {
      const localApp = env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local');
      if (fsSync.existsSync(path.join(localApp, 'Programs', 'Antigravity'))) {
        reasons.push('Antigravity App');
      }
    } else if (platform === 'darwin') {
      if (fsSync.existsSync('/Applications/Antigravity.app')) {
        reasons.push('/Applications/Antigravity.app');
      }
    }
  } else if (agent === 'claude') {
    const claudeDir = path.join(homeDir, '.claude');
    const claudeJson = path.join(homeDir, '.claude.json');
    if (fsSync.existsSync(claudeDir)) reasons.push('~/.claude');
    if (fsSync.existsSync(claudeJson)) reasons.push('~/.claude.json');
    const bin = lookup('claude');
    if (bin) {
      reasons.push(`CLI: ${path.basename(bin)}`);
    } else {
      const localBin = path.join(
        homeDir,
        '.local',
        'bin',
        platform === 'win32' ? 'claude.exe' : 'claude'
      );
      if (fsSync.existsSync(localBin)) reasons.push('~/.local/bin/claude');
    }
  } else if (agent === 'codex') {
    const codexDir = path.join(homeDir, '.codex');
    if (fsSync.existsSync(codexDir)) reasons.push('~/.codex');
    const bin = lookup('codex');
    if (bin) {
      reasons.push(`CLI: ${path.basename(bin)}`);
    } else {
      const localBin = path.join(
        homeDir,
        '.local',
        'bin',
        platform === 'win32' ? 'codex.exe' : 'codex'
      );
      if (fsSync.existsSync(localBin)) reasons.push('~/.local/bin/codex');
    }
  }

  return { detected: reasons.length > 0, reasons };
}

function readInstalledState(
  agent: AgentTargetId,
  installKind: 'plugin' | 'skills',
  installPath: string,
  availableSkills: string[]
): {
  installed: boolean;
  installedVersion: string | null;
  installedSkills: string[];
} {
  if (installKind === 'plugin') {
    const pluginJsonPath = path.join(installPath, 'plugin.json');
    const codexPluginJsonPath = path.join(
      installPath,
      '.codex-plugin',
      'plugin.json'
    );
    const metaPath = path.join(installPath, MANAGED_META_FILENAME);
    if (
      !fsSync.existsSync(pluginJsonPath) &&
      !fsSync.existsSync(codexPluginJsonPath)
    ) {
      return { installed: false, installedVersion: null, installedSkills: [] };
    }
    let version: string | null = null;
    for (const candidate of [metaPath, pluginJsonPath, codexPluginJsonPath]) {
      if (fsSync.existsSync(candidate)) {
        try {
          const parsed = JSON.parse(fsSync.readFileSync(candidate, 'utf8')) as {
            version?: string;
          };
          if (typeof parsed.version === 'string') {
            version = parsed.version;
            break;
          }
        } catch {
          // ignore
        }
      }
    }
    const skills = listAvailableSkillNames(installPath);
    return {
      installed: true,
      installedVersion: version,
      installedSkills: skills,
    };
  }

  // skills mode: check core skill dir + sibling skills
  const coreSkillDir = path.join(installPath, AGENT_PLUGIN_NAME);
  const metaPath = path.join(coreSkillDir, MANAGED_META_FILENAME);
  const installedSkills = availableSkills.filter((skill) =>
    fsSync.existsSync(path.join(installPath, skill, 'SKILL.md'))
  );

  if (installedSkills.length === 0) {
    return { installed: false, installedVersion: null, installedSkills: [] };
  }

  let version: string | null = null;
  if (fsSync.existsSync(metaPath)) {
    try {
      const parsed = JSON.parse(
        fsSync.readFileSync(metaPath, 'utf8')
      ) as Partial<ManagedInstallMeta>;
      if (typeof parsed.version === 'string') version = parsed.version;
    } catch {
      // ignore
    }
  }

  return {
    installed: true,
    installedVersion: version,
    installedSkills,
  };
}

export function getAgentPluginStatus(
  opts?: AgentPluginEnvOptions
): AgentPluginStatusReport {
  const homeDir = opts?.homeDir ?? os.homedir();
  const cwd = opts?.cwd ?? process.cwd();
  const platform = opts?.platform ?? process.platform;
  const env = opts?.env ?? process.env;
  const scope: AgentInstallScope = opts?.scope ?? 'user';
  const mode: AgentInstallMode = opts?.mode ?? 'auto';
  const lookup =
    opts?.commandExists ?? ((cmd: string) => defaultCommandLookup(cmd, platform));

  const pluginSourceDir = resolveAgentPluginSourceDir(opts);
  const pluginVersion = pluginSourceDir
    ? readPluginManifestVersion(pluginSourceDir)
    : null;
  const availableSkills = pluginSourceDir
    ? listAvailableSkillNames(pluginSourceDir)
    : [];
  const cliInfo = resolveCliBinaryInfo(opts);

  const agents: AgentInstallStatus[] = ALL_AGENT_TARGETS.map((id) => {
    const det = detectSingleAgent(id, homeDir, platform, env, lookup);
    const installKind = getEffectiveInstallKind(id, mode);
    const installPath = getTargetInstallPath(
      id,
      installKind,
      scope,
      homeDir,
      cwd
    );
    const state = readInstalledState(id, installKind, installPath, availableSkills);
    const updateAvailable = Boolean(
      state.installed &&
        pluginVersion &&
        (!state.installedVersion ||
          compareSemver(pluginVersion, state.installedVersion) > 0 ||
          state.installedSkills.length < availableSkills.length)
    );

    return {
      id,
      displayName: getAgentDisplayName(id),
      detected: det.detected,
      detectionReasons: det.reasons,
      installKind,
      installed: state.installed,
      installedVersion: state.installedVersion,
      updateAvailable,
      installPath,
      installedSkills: state.installedSkills,
      marketplaceCommand: getAgentMarketplaceCommand(id),
    };
  });

  return {
    pluginName: AGENT_PLUGIN_NAME,
    pluginVersion,
    pluginSourceAvailable: Boolean(pluginSourceDir),
    pluginSourceDir,
    availableSkills,
    cliAvailable: cliInfo.available,
    cliCommand: cliInfo.command,
    cliSource: cliInfo.source,
    scope,
    mode,
    detectedCount: agents.filter((a) => a.detected).length,
    agents,
  };
}

async function copyDirFiltered(
  srcDir: string,
  dstDir: string,
  excludeTopLevel?: Set<string>
): Promise<void> {
  await fs.mkdir(dstDir, { recursive: true });
  const entries = await fs.readdir(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    if (excludeTopLevel?.has(entry.name)) continue;
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      await copyDirFiltered(srcPath, dstPath);
    } else if (entry.isFile()) {
      await fs.copyFile(srcPath, dstPath);
    }
  }
}

async function writeCliRuntimeHint(
  homeDir: string,
  cliCommand: string,
  cliSource: string | null,
  pluginVersion: string | null
): Promise<string> {
  const hintDir = path.join(homeDir, '.unity-ui-studio');
  const hintPath = path.join(hintDir, 'cli-runtime.json');
  await fs.mkdir(hintDir, { recursive: true });
  await fs.writeFile(
    hintPath,
    JSON.stringify(
      {
        cliPath: cliCommand,
        source: cliSource,
        version: pluginVersion,
        updatedAt: new Date().toISOString(),
      },
      null,
      2
    ) + '\n',
    'utf8'
  );
  return hintPath;
}

async function upsertCodexMarketplaceEntry(
  pluginsRootDir: string
): Promise<void> {
  const marketplacePath = path.join(pluginsRootDir, 'marketplace.json');
  let doc: {
    name?: string;
    interface?: { displayName?: string };
    plugins?: Array<Record<string, unknown>>;
  } = {
    name: 'local-plugins',
    interface: { displayName: 'Local Plugins' },
    plugins: [],
  };

  if (fsSync.existsSync(marketplacePath)) {
    try {
      const parsed = JSON.parse(await fs.readFile(marketplacePath, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        doc = parsed;
      }
    } catch {
      // keep fallback structure if corrupt
    }
  }

  const list = Array.isArray(doc.plugins) ? doc.plugins : [];
  const entry = {
    name: AGENT_PLUGIN_NAME,
    source: {
      source: 'local',
      path: `./${AGENT_PLUGIN_NAME}`,
    },
    policy: {
      installation: 'AVAILABLE',
      authentication: 'ON_FIRST_USE',
    },
    category: 'Engineering',
  };
  const existingIdx = list.findIndex((p) => p?.name === AGENT_PLUGIN_NAME);
  if (existingIdx >= 0) {
    list[existingIdx] = entry;
  } else {
    list.push(entry);
  }
  doc.plugins = list;

  await fs.mkdir(pluginsRootDir, { recursive: true });
  await fs.writeFile(
    marketplacePath,
    JSON.stringify(doc, null, 2) + '\n',
    'utf8'
  );
}

async function removeCodexMarketplaceEntry(
  pluginsRootDir: string
): Promise<void> {
  const marketplacePath = path.join(pluginsRootDir, 'marketplace.json');
  if (!fsSync.existsSync(marketplacePath)) return;
  try {
    const parsed = JSON.parse(await fs.readFile(marketplacePath, 'utf8')) as {
      plugins?: Array<Record<string, unknown>>;
    };
    if (!Array.isArray(parsed.plugins)) return;
    const filtered = parsed.plugins.filter((p) => p?.name !== AGENT_PLUGIN_NAME);
    if (filtered.length === parsed.plugins.length) return;
    parsed.plugins = filtered;
    await fs.writeFile(
      marketplacePath,
      JSON.stringify(parsed, null, 2) + '\n',
      'utf8'
    );
  } catch {
    // ignore
  }
}

async function installStandaloneSkills(
  pluginSourceDir: string,
  skillsDestRoot: string,
  agent: AgentTargetId,
  pluginVersion: string,
  availableSkills: string[]
): Promise<void> {
  await fs.mkdir(skillsDestRoot, { recursive: true });
  const srcSkillsRoot = path.join(pluginSourceDir, 'skills');
  const srcScriptsDir = path.join(pluginSourceDir, 'scripts');

  for (const skillName of availableSkills) {
    const srcSkillDir = path.join(srcSkillsRoot, skillName);
    const dstSkillDir = path.join(skillsDestRoot, skillName);
    await fs.rm(dstSkillDir, { recursive: true, force: true });
    await copyDirFiltered(srcSkillDir, dstSkillDir);

    // Vendor helper scripts into core skill folder and rewrite relative script paths
    // so every standalone skill has 100% valid relative links!
    const dstSkillMdPath = path.join(dstSkillDir, 'SKILL.md');
    if (fsSync.existsSync(dstSkillMdPath)) {
      const raw = await fs.readFile(dstSkillMdPath, 'utf8');
      const scriptReplacement =
        skillName === AGENT_PLUGIN_NAME
          ? './scripts/'
          : `../${AGENT_PLUGIN_NAME}/scripts/`;
      const rewritten = raw.replace(/\.\.\/\.\.\/scripts\//g, scriptReplacement);
      if (rewritten !== raw) {
        await fs.writeFile(dstSkillMdPath, rewritten, 'utf8');
      }
    }
  }

  // Copy scripts into core skill directory
  if (fsSync.existsSync(srcScriptsDir)) {
    const coreScriptsDst = path.join(skillsDestRoot, AGENT_PLUGIN_NAME, 'scripts');
    await copyDirFiltered(srcScriptsDir, coreScriptsDst);
  }

  // Write managed metadata inside core skill directory
  const meta: ManagedInstallMeta = {
    plugin: AGENT_PLUGIN_NAME,
    version: pluginVersion,
    agent,
    installKind: 'skills',
    installedAt: new Date().toISOString(),
    skills: availableSkills,
  };
  await fs.writeFile(
    path.join(skillsDestRoot, AGENT_PLUGIN_NAME, MANAGED_META_FILENAME),
    JSON.stringify(meta, null, 2) + '\n',
    'utf8'
  );
}

async function installPluginBundle(
  pluginSourceDir: string,
  pluginDestDir: string,
  agent: AgentTargetId,
  pluginVersion: string,
  availableSkills: string[]
): Promise<void> {
  await fs.rm(pluginDestDir, { recursive: true, force: true });

  // Strip foreign platform manifests for clean native bundles
  const exclude = new Set<string>();
  if (agent === 'antigravity') {
    exclude.add('.claude-plugin');
    exclude.add('.codex-plugin');
  } else if (agent === 'codex') {
    exclude.add('.claude-plugin');
    exclude.add('rules');
    exclude.add('plugin.json'); // let Codex load rich .codex-plugin/plugin.json
  }

  await copyDirFiltered(pluginSourceDir, pluginDestDir, exclude);

  const meta: ManagedInstallMeta = {
    plugin: AGENT_PLUGIN_NAME,
    version: pluginVersion,
    agent,
    installKind: 'plugin',
    installedAt: new Date().toISOString(),
    skills: availableSkills,
  };
  await fs.writeFile(
    path.join(pluginDestDir, MANAGED_META_FILENAME),
    JSON.stringify(meta, null, 2) + '\n',
    'utf8'
  );

  if (agent === 'codex') {
    await upsertCodexMarketplaceEntry(path.dirname(pluginDestDir));
  }
}

export async function installAgentPlugins(
  opts?: AgentPluginEnvOptions & {
    targets?: AgentTargetId[] | 'auto' | 'all';
    dryRun?: boolean;
  }
): Promise<AgentInstallBatchResult> {
  const homeDir = opts?.homeDir ?? os.homedir();
  const status = getAgentPluginStatus(opts);
  if (!status.pluginSourceAvailable || !status.pluginSourceDir) {
    throw new Error(
      'Unity UI Studio agent plugin source files could not be located. Ensure plugins/unity-ui-studio exists or UISTUDIO_PLUGIN_DIR is set.'
    );
  }

  const pluginSourceDir = status.pluginSourceDir;
  const pluginVersion = status.pluginVersion ?? '0.0.0';
  const dryRun = Boolean(opts?.dryRun);

  let selectedTargets: AgentTargetId[];
  if (!opts?.targets || opts.targets === 'auto') {
    selectedTargets = status.agents.filter((a) => a.detected).map((a) => a.id);
  } else if (opts.targets === 'all') {
    selectedTargets = [...ALL_AGENT_TARGETS];
  } else {
    selectedTargets = opts.targets.filter((t): t is AgentTargetId =>
      ALL_AGENT_TARGETS.includes(t)
    );
  }

  let cliHintWritten: string | null = null;
  if (!dryRun && status.cliAvailable && status.cliCommand) {
    cliHintWritten = await writeCliRuntimeHint(
      homeDir,
      status.cliCommand,
      status.cliSource,
      pluginVersion
    );
  }

  const results: AgentInstallActionResult[] = [];
  for (const agentId of selectedTargets) {
    const info = status.agents.find((a) => a.id === agentId)!;
    const action: 'installed' | 'updated' = info.installed
      ? 'updated'
      : 'installed';

    if (!dryRun) {
      if (info.installKind === 'plugin') {
        await installPluginBundle(
          pluginSourceDir,
          info.installPath,
          agentId,
          pluginVersion,
          status.availableSkills
        );
      } else {
        await installStandaloneSkills(
          pluginSourceDir,
          info.installPath,
          agentId,
          pluginVersion,
          status.availableSkills
        );
      }
    }

    results.push({
      agent: agentId,
      displayName: info.displayName,
      action,
      installKind: info.installKind,
      installPath: info.installPath,
      skills: status.availableSkills,
      version: pluginVersion,
      dryRun,
      marketplaceCommand: info.marketplaceCommand,
      note:
        agentId === 'antigravity'
          ? 'Antigravity loads plugins automatically on the next turn.'
          : agentId === 'codex'
            ? 'Invoke skills in Codex via $unity-ui-studio (or restart Codex session).'
            : 'Skills are ready on your next Claude Code session.',
    });
  }

  return {
    ok: true,
    pluginVersion,
    cliHintWritten,
    results,
  };
}

export async function uninstallAgentPlugins(
  opts?: AgentPluginEnvOptions & {
    targets?: AgentTargetId[] | 'all';
    dryRun?: boolean;
  }
): Promise<AgentInstallBatchResult> {
  const status = getAgentPluginStatus(opts);
  const dryRun = Boolean(opts?.dryRun);

  const selectedTargets: AgentTargetId[] =
    !opts?.targets || opts.targets === 'all'
      ? [...ALL_AGENT_TARGETS]
      : opts.targets.filter((t): t is AgentTargetId =>
          ALL_AGENT_TARGETS.includes(t)
        );

  const results: AgentInstallActionResult[] = [];
  for (const agentId of selectedTargets) {
    const info = status.agents.find((a) => a.id === agentId)!;
    if (!info.installed) {
      results.push({
        agent: agentId,
        displayName: info.displayName,
        action: 'not-installed',
        installKind: info.installKind,
        installPath: info.installPath,
        skills: [],
        version: null,
        dryRun,
      });
      continue;
    }

    const skillsToRemove =
      info.installedSkills.length > 0
        ? info.installedSkills
        : status.availableSkills;

    if (!dryRun) {
      if (info.installKind === 'plugin') {
        await fs.rm(info.installPath, { recursive: true, force: true });
        if (agentId === 'codex') {
          await removeCodexMarketplaceEntry(path.dirname(info.installPath));
        }
      } else {
        for (const skill of skillsToRemove) {
          await fs.rm(path.join(info.installPath, skill), {
            recursive: true,
            force: true,
          });
        }
      }
    }

    results.push({
      agent: agentId,
      displayName: info.displayName,
      action: 'uninstalled',
      installKind: info.installKind,
      installPath: info.installPath,
      skills: skillsToRemove,
      version: info.installedVersion,
      dryRun,
    });
  }

  return {
    ok: true,
    pluginVersion: status.pluginVersion,
    cliHintWritten: null,
    results,
  };
}

/**
 * Proactively updates any agent plugin/skills the user has ALREADY installed when a newer
 * bundled/staged version of Unity UI Studio starts up. Never installs into agents where the
 * user has not previously installed the plugin.
 */
export async function syncInstalledAgentPluginsIfPresent(
  opts?: AgentPluginEnvOptions
): Promise<{
  updated: AgentInstallActionResult[];
  checkedModes: AgentInstallMode[];
}> {
  const updated: AgentInstallActionResult[] = [];
  const checkedModes: AgentInstallMode[] = ['auto', 'plugin'];
  const alreadyUpdatedKey = new Set<string>();

  const homeDir = opts?.homeDir ?? os.homedir();
  const cwd = opts?.cwd ?? process.cwd();
  const pluginSourceDir = resolveAgentPluginSourceDir(opts);
  const pluginVersion = pluginSourceDir
    ? readPluginManifestVersion(pluginSourceDir)
    : null;
  if (!pluginSourceDir || !pluginVersion) {
    return { updated, checkedModes };
  }
  const availableSkills = listAvailableSkillNames(pluginSourceDir);

  for (const mode of checkedModes) {
    const outdatedTargets: AgentTargetId[] = [];
    for (const id of ALL_AGENT_TARGETS) {
      const installKind = getEffectiveInstallKind(id, mode);
      const installPath = getTargetInstallPath(
        id,
        installKind,
        'user',
        homeDir,
        cwd
      );
      const state = readInstalledState(id, installKind, installPath, availableSkills);
      const updateAvailable = Boolean(
        state.installed &&
          (!state.installedVersion ||
            compareSemver(pluginVersion, state.installedVersion) > 0 ||
            state.installedSkills.length < availableSkills.length)
      );
      if (!updateAvailable) continue;
      const dedupKey = `${id}:${installKind}:${path.resolve(installPath)}`;
      if (alreadyUpdatedKey.has(dedupKey)) continue;
      alreadyUpdatedKey.add(dedupKey);
      outdatedTargets.push(id);
    }

    if (outdatedTargets.length > 0) {
      const res = await installAgentPlugins({
        ...opts,
        mode,
        scope: 'user',
        targets: outdatedTargets,
      });
      updated.push(...res.results);
    }
  }

  return { updated, checkedModes };
}
