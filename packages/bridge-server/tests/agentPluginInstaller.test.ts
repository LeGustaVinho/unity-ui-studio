import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createBridgeServer,
  getAgentPluginStatus,
  installAgentPlugins,
  resolveAgentPluginSourceDir,
  syncInstalledAgentPluginsIfPresent,
  uninstallAgentPlugins,
} from '@unity-ui-studio/bridge-server';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(here, '..', '..', '..');
const PLUGIN_SRC = path.join(REPO_ROOT, 'plugins', 'unity-ui-studio');

function collectRelativeMarkdownLinks(mdContent: string): string[] {
  const links: string[] = [];
  const regex = /\[[^\]]*\]\(([^)]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(mdContent)) !== null) {
    const raw = m[1].trim().split('#')[0];
    if (!raw || /^(https?:|mailto:|file:|customization:)/i.test(raw)) continue;
    links.push(raw);
  }
  return links;
}

describe('agentPluginInstaller (auto-detection, install/uninstall & bridge API)', () => {
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!().catch(() => undefined);
    }
  });

  it('auto-detects Antigravity, Claude Code, and Codex cleanly from isolated homeDir and PATH', async () => {
    const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'uistudio-agent-home-'));
    cleanups.push(() => fs.rm(tmpHome, { recursive: true, force: true }));

    // Initially none detected
    const emptyStatus = getAgentPluginStatus({
      homeDir: tmpHome,
      pluginSourceDir: PLUGIN_SRC,
      commandExists: () => null,
      env: {},
    });
    expect(emptyStatus.pluginSourceAvailable).toBe(true);
    expect(emptyStatus.detectedCount).toBe(0);
    expect(emptyStatus.availableSkills).toEqual(
      expect.arrayContaining([
        'unity-ui-studio',
        'uistudio-design-screen',
        'uistudio-web-bridge',
        'uistudio-audit-qa',
        'uistudio-unity-handoff',
      ])
    );

    // Simulate Antigravity + Codex installed on disk, Claude via CLI binary
    await fs.mkdir(path.join(tmpHome, '.gemini', 'config'), { recursive: true });
    await fs.mkdir(path.join(tmpHome, '.codex'), { recursive: true });

    const detected = getAgentPluginStatus({
      homeDir: tmpHome,
      pluginSourceDir: PLUGIN_SRC,
      commandExists: (cmd) => (cmd === 'claude' ? '/usr/local/bin/claude' : null),
      env: {},
    });
    expect(detected.detectedCount).toBe(3);
    expect(detected.agents.every((a) => a.detected)).toBe(true);
    expect(
      detected.agents.find((a) => a.id === 'antigravity')?.installKind
    ).toBe('plugin');
    expect(detected.agents.find((a) => a.id === 'claude')?.installKind).toBe(
      'skills'
    );
    expect(detected.agents.find((a) => a.id === 'codex')?.installKind).toBe(
      'skills'
    );
  });

  it('installs cleanly for auto-detected agents, rewrites standalone skill links with zero broken links, writes cli-runtime.json, and uninstalls cleanly', async () => {
    const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'uistudio-agent-inst-'));
    cleanups.push(() => fs.rm(tmpHome, { recursive: true, force: true }));

    await fs.mkdir(path.join(tmpHome, '.gemini', 'config'), { recursive: true });
    await fs.mkdir(path.join(tmpHome, '.claude'), { recursive: true });
    await fs.mkdir(path.join(tmpHome, '.codex'), { recursive: true });

    const fakeCli = path.join(tmpHome, 'uistudio-fake.cmd');
    await fs.writeFile(fakeCli, '@echo off\n', 'utf8');

    const res = await installAgentPlugins({
      homeDir: tmpHome,
      pluginSourceDir: PLUGIN_SRC,
      cliLauncherPath: fakeCli,
      targets: 'auto',
      commandExists: () => null,
      env: {},
    });

    expect(res.ok).toBe(true);
    expect(res.results).toHaveLength(3);
    expect(res.cliHintWritten).toBe(
      path.join(tmpHome, '.unity-ui-studio', 'cli-runtime.json')
    );
    const hint = JSON.parse(await fs.readFile(res.cliHintWritten!, 'utf8'));
    expect(hint.cliPath).toBe(path.resolve(fakeCli));

    // Antigravity: clean native plugin without foreign manifests
    const agyDir = path.join(
      tmpHome,
      '.gemini',
      'config',
      'plugins',
      'unity-ui-studio'
    );
    expect(fsSync.existsSync(path.join(agyDir, 'plugin.json'))).toBe(true);
    expect(fsSync.existsSync(path.join(agyDir, 'rules', 'AGENTS.md'))).toBe(true);
    expect(fsSync.existsSync(path.join(agyDir, '.claude-plugin'))).toBe(false);
    expect(fsSync.existsSync(path.join(agyDir, '.codex-plugin'))).toBe(false);

    // Claude Code & Codex standalone skills: verify ZERO broken relative markdown links!
    for (const root of [
      path.join(tmpHome, '.claude', 'skills'),
      path.join(tmpHome, '.codex', 'skills'),
    ]) {
      const skillDirs = await fs.readdir(root);
      expect(skillDirs).toHaveLength(5);
      for (const skill of skillDirs) {
        const skillMdPath = path.join(root, skill, 'SKILL.md');
        const content = await fs.readFile(skillMdPath, 'utf8');
        const links = collectRelativeMarkdownLinks(content);
        for (const rel of links) {
          const resolved = path.resolve(path.dirname(skillMdPath), rel);
          expect(
            fsSync.existsSync(resolved),
            `Broken link "${rel}" in ${skillMdPath}`
          ).toBe(true);
        }
      }
    }

    // Status now reports all 3 installed and up to date
    const afterStatus = getAgentPluginStatus({
      homeDir: tmpHome,
      pluginSourceDir: PLUGIN_SRC,
      cliLauncherPath: fakeCli,
      commandExists: () => null,
      env: {},
    });
    expect(afterStatus.agents.every((a) => a.installed && !a.updateAvailable)).toBe(
      true
    );

    // Uninstall all 3 cleanly
    const uninst = await uninstallAgentPlugins({
      homeDir: tmpHome,
      pluginSourceDir: PLUGIN_SRC,
      targets: 'all',
      commandExists: () => null,
      env: {},
    });
    expect(uninst.results.every((r) => r.action === 'uninstalled')).toBe(true);
    const finalStatus = getAgentPluginStatus({
      homeDir: tmpHome,
      pluginSourceDir: PLUGIN_SRC,
      commandExists: () => null,
      env: {},
    });
    expect(finalStatus.agents.every((a) => !a.installed)).toBe(true);
  });

  it('non-destructively merges and prunes Codex local marketplace.json in plugin mode', async () => {
    const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'uistudio-codex-mkt-'));
    cleanups.push(() => fs.rm(tmpHome, { recursive: true, force: true }));

    const pluginsDir = path.join(tmpHome, '.agents', 'plugins');
    await fs.mkdir(pluginsDir, { recursive: true });
    const marketplacePath = path.join(pluginsDir, 'marketplace.json');
    await fs.writeFile(
      marketplacePath,
      JSON.stringify(
        {
          name: 'my-existing-marketplace',
          plugins: [{ name: 'keep-me', source: { source: 'local', path: './keep-me' } }],
        },
        null,
        2
      ),
      'utf8'
    );

    await installAgentPlugins({
      homeDir: tmpHome,
      pluginSourceDir: PLUGIN_SRC,
      targets: ['codex'],
      mode: 'plugin',
      commandExists: () => null,
      env: {},
    });

    const mktAfterInstall = JSON.parse(await fs.readFile(marketplacePath, 'utf8'));
    expect(mktAfterInstall.plugins.map((p: { name: string }) => p.name)).toEqual([
      'keep-me',
      'unity-ui-studio',
    ]);
    expect(
      fsSync.existsSync(
        path.join(pluginsDir, 'unity-ui-studio', '.codex-plugin', 'plugin.json')
      )
    ).toBe(true);

    await uninstallAgentPlugins({
      homeDir: tmpHome,
      pluginSourceDir: PLUGIN_SRC,
      targets: ['codex'],
      mode: 'plugin',
      commandExists: () => null,
      env: {},
    });

    const mktAfterUninstall = JSON.parse(await fs.readFile(marketplacePath, 'utf8'));
    expect(mktAfterUninstall.plugins.map((p: { name: string }) => p.name)).toEqual([
      'keep-me',
    ]);
  });

  it('serves /api/agent-plugins/status, /install, and /uninstall over Bridge HTTP API', async () => {
    const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'uistudio-bridge-plug-'));
    cleanups.push(() => fs.rm(tmpHome, { recursive: true, force: true }));
    await fs.mkdir(path.join(tmpHome, '.claude'), { recursive: true });

    const { server } = createBridgeServer({
      port: 0,
      projectsRoot: null,
      configFilePath: path.join(tmpHome, 'workspace.json'),
      bundledAgentPluginDir: PLUGIN_SRC,
      agentHomeDir: tmpHome,
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
        })
    );
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    const statusRes = await fetch(`${base}/api/agent-plugins/status`);
    expect(statusRes.ok).toBe(true);
    const statusJson = await statusRes.json();
    expect(statusJson.pluginSourceAvailable).toBe(true);
    expect(
      statusJson.agents.find((a: { id: string }) => a.id === 'claude')?.detected
    ).toBe(true);

    const installRes = await fetch(`${base}/api/agent-plugins/install`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targets: ['claude'] }),
    });
    expect(installRes.ok).toBe(true);
    const installJson = await installRes.json();
    expect(installJson.ok).toBe(true);
    expect(installJson.results[0].action).toBe('installed');
    expect(
      installJson.status.agents.find((a: { id: string }) => a.id === 'claude')
        ?.installed
    ).toBe(true);

    const uninstRes = await fetch(`${base}/api/agent-plugins/uninstall`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targets: ['claude'] }),
    });
    expect(uninstRes.ok).toBe(true);
    const uninstJson = await uninstRes.json();
    expect(uninstJson.results[0].action).toBe('uninstalled');
    expect(
      uninstJson.status.agents.find((a: { id: string }) => a.id === 'claude')
        ?.installed
    ).toBe(false);
  });

  it('resolves staged agent-plugin via UISTUDIO_WEB_DIST_DIR fallback for older Desktop shells (v1.3.1–v1.4.0)', async () => {
    const tmpRelease = await fs.mkdtemp(path.join(os.tmpdir(), 'uistudio-staged-rel-'));
    cleanups.push(() => fs.rm(tmpRelease, { recursive: true, force: true }));

    const stagedWebDist = path.join(tmpRelease, 'web-editor');
    const stagedPlugin = path.join(tmpRelease, 'agent-plugin');
    await fs.mkdir(stagedWebDist, { recursive: true });
    await fs.mkdir(path.join(stagedPlugin, 'skills'), { recursive: true });
    await fs.writeFile(
      path.join(stagedPlugin, 'plugin.json'),
      JSON.stringify({ name: 'unity-ui-studio', version: '1.4.1' }),
      'utf8'
    );

    const resolved = resolveAgentPluginSourceDir({
      cwd: tmpRelease,
      env: { UISTUDIO_WEB_DIST_DIR: stagedWebDist },
    });
    expect(resolved).toBe(stagedPlugin);
  });

  it('auto-syncs only already-installed outdated agents on startup without touching uninstalled agents', async () => {
    const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'uistudio-autosync-'));
    cleanups.push(() => fs.rm(tmpHome, { recursive: true, force: true }));

    // Simulate all 3 agents detected, but user ONLY installed Antigravity + Codex previously
    await fs.mkdir(path.join(tmpHome, '.gemini', 'config'), { recursive: true });
    await fs.mkdir(path.join(tmpHome, '.claude'), { recursive: true });
    await fs.mkdir(path.join(tmpHome, '.codex'), { recursive: true });

    await installAgentPlugins({
      homeDir: tmpHome,
      pluginSourceDir: PLUGIN_SRC,
      targets: ['antigravity', 'codex'],
      commandExists: () => null,
      env: {},
    });

    // Downgrade stored versions in metadata to simulate an older v1.3.9 install
    const agyMetaPath = path.join(
      tmpHome,
      '.gemini',
      'config',
      'plugins',
      'unity-ui-studio',
      '.uistudio-plugin-meta.json'
    );
    const agyMeta = JSON.parse(await fs.readFile(agyMetaPath, 'utf8'));
    agyMeta.version = '1.3.9';
    await fs.writeFile(agyMetaPath, JSON.stringify(agyMeta, null, 2), 'utf8');

    const codexMetaPath = path.join(
      tmpHome,
      '.codex',
      'skills',
      'unity-ui-studio',
      '.uistudio-plugin-meta.json'
    );
    const codexMeta = JSON.parse(await fs.readFile(codexMetaPath, 'utf8'));
    codexMeta.version = '1.3.9';
    await fs.writeFile(codexMetaPath, JSON.stringify(codexMeta, null, 2), 'utf8');

    // Run startup auto-sync
    const syncRes = await syncInstalledAgentPluginsIfPresent({
      homeDir: tmpHome,
      pluginSourceDir: PLUGIN_SRC,
      commandExists: () => null,
      env: {},
    });

    expect(syncRes.updated.map((r) => r.agent).sort()).toEqual([
      'antigravity',
      'codex',
    ]);

    // Claude Code was NOT previously installed and MUST remain uninstalled
    const after = getAgentPluginStatus({
      homeDir: tmpHome,
      pluginSourceDir: PLUGIN_SRC,
      commandExists: () => null,
      env: {},
    });
    expect(after.agents.find((a) => a.id === 'antigravity')?.updateAvailable).toBe(false);
    expect(after.agents.find((a) => a.id === 'codex')?.updateAvailable).toBe(false);
    expect(after.agents.find((a) => a.id === 'claude')?.installed).toBe(false);

    // Running startup auto-sync a second time is a no-op
    const secondSync = await syncInstalledAgentPluginsIfPresent({
      homeDir: tmpHome,
      pluginSourceDir: PLUGIN_SRC,
      commandExists: () => null,
      env: {},
    });
    expect(secondSync.updated).toHaveLength(0);
  });
});
