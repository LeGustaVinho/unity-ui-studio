import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import {
  compareSemver,
  CURRENT_SHELL_ABI_VERSION,
  getDefaultUpdatesRootDir,
  getReleaseDir,
  loadUpdateState,
  validateStagedReleaseDir,
} from './updater/index.js';

export interface CliResolutionResult {
  source: 'staged' | 'bundled';
  scriptPath: string;
  webDistDir: string | null;
  agentPluginDir: string | null;
  version: string | null;
}

export function resolveCliEntrypoint(options: {
  cliDir: string;
  updatesRootDir?: string;
  bundledVersion?: string;
  shellAbiVersion?: number;
}): CliResolutionResult {
  const bundledCliPath = path.join(options.cliDir, 'uistudio-bundled.cjs');
  const bundledManifestPath = path.resolve(
    options.cliDir,
    '..',
    'bundled-manifest.json'
  );
  const bundledWebDistDir = path.resolve(options.cliDir, '..', 'web-editor');
  const bundledAgentPluginDir = path.resolve(options.cliDir, '..', 'agent-plugin');

  let bundledVersion = options.bundledVersion ?? '0.0.0';
  if (!options.bundledVersion && fs.existsSync(bundledManifestPath)) {
    try {
      const parsed = JSON.parse(
        fs.readFileSync(bundledManifestPath, 'utf8')
      ) as { version?: string };
      if (typeof parsed.version === 'string') {
        bundledVersion = parsed.version;
      }
    } catch {
      // ignore
    }
  }

  const updatesRootDir = options.updatesRootDir ?? getDefaultUpdatesRootDir();
  const shellAbi = options.shellAbiVersion ?? CURRENT_SHELL_ABI_VERSION;

  try {
    const state = loadUpdateState(updatesRootDir);
    const candidate = state.activeVersion;
    if (
      candidate &&
      !state.badVersions.includes(candidate) &&
      compareSemver(candidate, bundledVersion) > 0
    ) {
      const releaseDir = getReleaseDir(updatesRootDir, candidate);
      const valid = validateStagedReleaseDir(releaseDir, shellAbi);
      if (valid.ok) {
        const stagedAgentPluginDir = path.join(releaseDir, 'agent-plugin');
        return {
          source: 'staged',
          scriptPath: path.join(releaseDir, 'cli', 'uistudio.cjs'),
          webDistDir: path.join(releaseDir, 'web-editor'),
          agentPluginDir: fs.existsSync(
            path.join(stagedAgentPluginDir, 'plugin.json')
          )
            ? stagedAgentPluginDir
            : fs.existsSync(path.join(bundledAgentPluginDir, 'plugin.json'))
              ? bundledAgentPluginDir
              : null,
          version: candidate,
        };
      }
    }
  } catch {
    // Always fall back safely to bundled CLI
  }

  return {
    source: 'bundled',
    scriptPath: bundledCliPath,
    webDistDir: fs.existsSync(bundledWebDistDir) ? bundledWebDistDir : null,
    agentPluginDir: fs.existsSync(
      path.join(bundledAgentPluginDir, 'plugin.json')
    )
      ? bundledAgentPluginDir
      : null,
    version: bundledVersion,
  };
}

// Execute immediately when launched directly as the packaged CLI entrypoint (`resources/cli/uistudio.cjs`)
const isDirectMain =
  typeof require !== 'undefined' &&
  typeof module !== 'undefined' &&
  require.main === module;

if (isDirectMain) {
  const cliDir = __dirname;
  const resolved = resolveCliEntrypoint({ cliDir });
  if (resolved.source === 'staged' && resolved.webDistDir) {
    const bundledDefault = path.resolve(cliDir, '..', 'web-editor');
    const currentEnv = process.env.UISTUDIO_WEB_DIST_DIR;
    if (!currentEnv || path.resolve(currentEnv) === bundledDefault) {
      process.env.UISTUDIO_WEB_DIST_DIR = resolved.webDistDir;
    }
  }
  if (resolved.source === 'staged' && resolved.agentPluginDir) {
    const bundledDefault = path.resolve(cliDir, '..', 'agent-plugin');
    const currentEnv = process.env.UISTUDIO_PLUGIN_DIR;
    if (!currentEnv || path.resolve(currentEnv) === bundledDefault) {
      process.env.UISTUDIO_PLUGIN_DIR = resolved.agentPluginDir;
    }
  }
  const req = createRequire(__filename);
  req(resolved.scriptPath);
}
