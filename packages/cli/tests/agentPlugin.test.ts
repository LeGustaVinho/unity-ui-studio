import { execFile } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  ALL_COMPONENT_TYPES,
  createCliProgram,
  introspectCliCommands,
} from '@unity-ui-studio/cli';

const execFileAsync = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(here, '..', '..', '..');
const PLUGIN_ROOT = path.join(REPO_ROOT, 'plugins', 'unity-ui-studio');
const CLI_BIN = path.resolve(here, '..', 'dist', 'cli.js');

const ANTIGRAVITY_ALLOWED_TOP_LEVEL_KEYS = new Set([
  'name',
  'displayName',
  'version',
  'description',
  'logo',
  'suggestedPrompts',
  'author',
  'homepage',
  'repository',
  'disabled',
]);

function extractRelativeLinks(md: string): string[] {
  const out: string[] = [];
  const regex = /\[[^\]]*\]\(([^)]+)\)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(md)) !== null) {
    const target = match[1].trim().split('#')[0];
    if (!target || /^(https?:|mailto:|file:|customization:)/i.test(target)) {
      continue;
    }
    out.push(target);
  }
  return out;
}

describe('Multi-Agent Plugin Bundle (Antigravity, Claude Code & Codex)', () => {
  it('validates all plugin & marketplace manifests strictly and keeps versions synced', async () => {
    const rootPkg = JSON.parse(
      await fs.readFile(path.join(REPO_ROOT, 'package.json'), 'utf8')
    ) as { version: string };

    // 1. Antigravity root plugin.json (strict allowed keys)
    const agyManifest = JSON.parse(
      await fs.readFile(path.join(PLUGIN_ROOT, 'plugin.json'), 'utf8')
    ) as Record<string, unknown>;
    for (const key of Object.keys(agyManifest)) {
      expect(
        ANTIGRAVITY_ALLOWED_TOP_LEVEL_KEYS.has(key),
        `Unexpected top-level key "${key}" in plugin.json`
      ).toBe(true);
    }
    expect(agyManifest.name).toBe('unity-ui-studio');
    expect(agyManifest.version).toBe(rootPkg.version);
    expect(Array.isArray(agyManifest.suggestedPrompts)).toBe(true);
    expect((agyManifest.suggestedPrompts as string[]).length).toBeLessThanOrEqual(3);
    expect(
      fsSync.existsSync(path.join(PLUGIN_ROOT, String(agyManifest.logo)))
    ).toBe(true);

    // 2. Claude Code plugin.json & root marketplace.json
    const claudeManifest = JSON.parse(
      await fs.readFile(
        path.join(PLUGIN_ROOT, '.claude-plugin', 'plugin.json'),
        'utf8'
      )
    ) as { name: string; version: string };
    expect(claudeManifest.name).toBe('unity-ui-studio');
    expect(claudeManifest.version).toBe(rootPkg.version);

    const claudeMarketplace = JSON.parse(
      await fs.readFile(
        path.join(REPO_ROOT, '.claude-plugin', 'marketplace.json'),
        'utf8'
      )
    ) as { plugins: { name: string; version: string; source: string }[] };
    expect(claudeMarketplace.plugins[0].name).toBe('unity-ui-studio');
    expect(claudeMarketplace.plugins[0].version).toBe(rootPkg.version);
    expect(
      fsSync.existsSync(path.resolve(REPO_ROOT, claudeMarketplace.plugins[0].source))
    ).toBe(true);

    // 3. Codex .codex-plugin/plugin.json & root .agents/plugins/marketplace.json
    const codexManifest = JSON.parse(
      await fs.readFile(
        path.join(PLUGIN_ROOT, '.codex-plugin', 'plugin.json'),
        'utf8'
      )
    ) as {
      name: string;
      version: string;
      skills: string;
      interface: { logo: string };
    };
    expect(codexManifest.name).toBe('unity-ui-studio');
    expect(codexManifest.version).toBe(rootPkg.version);
    expect(
      fsSync.existsSync(path.resolve(PLUGIN_ROOT, codexManifest.skills))
    ).toBe(true);
    expect(
      fsSync.existsSync(path.resolve(PLUGIN_ROOT, codexManifest.interface.logo))
    ).toBe(true);

    const codexMarketplace = JSON.parse(
      await fs.readFile(
        path.join(REPO_ROOT, '.agents', 'plugins', 'marketplace.json'),
        'utf8'
      )
    ) as { plugins: { name: string; source: { path: string } }[] };
    expect(codexMarketplace.plugins[0].name).toBe('unity-ui-studio');
    expect(
      fsSync.existsSync(
        path.resolve(REPO_ROOT, codexMarketplace.plugins[0].source.path)
      )
    ).toBe(true);
  });

  it('validates all SKILL.md frontmatters, rules/AGENTS.md (no frontmatter), and zero broken relative links', async () => {
    const rulesMd = await fs.readFile(
      path.join(PLUGIN_ROOT, 'rules', 'AGENTS.md'),
      'utf8'
    );
    expect(rulesMd.trimStart().startsWith('---')).toBe(false);

    const skillsDir = path.join(PLUGIN_ROOT, 'skills');
    const entries = await fs.readdir(skillsDir, { withFileTypes: true });
    const skillDirs = entries.filter((e) => e.isDirectory()).map((e) => e.name);
    expect(skillDirs.length).toBeGreaterThanOrEqual(5);

    const mdFiles: string[] = [];
    for (const skill of skillDirs) {
      const skillMdPath = path.join(skillsDir, skill, 'SKILL.md');
      const raw = await fs.readFile(skillMdPath, 'utf8');
      const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
      expect(fmMatch, `Missing YAML frontmatter in ${skillMdPath}`).not.toBeNull();
      const fm = fmMatch![1];
      expect(fm).toMatch(new RegExp(`^name:\\s*${skill}\\s*$`, 'm'));
      expect(fm).toMatch(/^description:\s*\S+/m);
      mdFiles.push(skillMdPath);

      const refsDir = path.join(skillsDir, skill, 'references');
      if (fsSync.existsSync(refsDir)) {
        for (const refFile of await fs.readdir(refsDir)) {
          if (refFile.endsWith('.md')) {
            mdFiles.push(path.join(refsDir, refFile));
          }
        }
      }
    }

    for (const filePath of mdFiles) {
      const raw = await fs.readFile(filePath, 'utf8');
      for (const rel of extractRelativeLinks(raw)) {
        const target = path.resolve(path.dirname(filePath), rel);
        expect(
          fsSync.existsSync(target),
          `Broken markdown link "${rel}" in ${filePath}`
        ).toBe(true);
      }
    }
  });

  it('documents 100% of all 26 component types and every top-level CLI command group', async () => {
    const layoutRulesMd = await fs.readFile(
      path.join(
        PLUGIN_ROOT,
        'skills',
        'unity-ui-studio',
        'references',
        'ugui-layout-rules.md'
      ),
      'utf8'
    );
    for (const compType of ALL_COMPONENT_TYPES) {
      expect(
        layoutRulesMd.includes(`\`${compType}\``),
        `Missing component ${compType} in ugui-layout-rules.md`
      ).toBe(true);
    }

    const cliRefMd = await fs.readFile(
      path.join(
        PLUGIN_ROOT,
        'skills',
        'unity-ui-studio',
        'references',
        'cli-reference.md'
      ),
      'utf8'
    );
    const catalog = introspectCliCommands(createCliProgram());
    const topGroups = new Set(catalog.commands.map((c) => c.command.split(' ')[0]));
    for (const group of topGroups) {
      expect(
        cliRefMd.includes(`uistudio ${group}`),
        `Missing CLI command group "${group}" in cli-reference.md`
      ).toBe(true);
    }
  });

  it('runs uistudio plugin status / dry-run install and uistudio-run.mjs wrapper end-to-end', async () => {
    const statusRes = await execFileAsync(
      process.execPath,
      [CLI_BIN, '--json', 'plugin', 'status'],
      { windowsHide: true }
    );
    const statusJson = JSON.parse(statusRes.stdout);
    expect(statusJson.ok).toBe(true);
    expect(statusJson.data.pluginSourceAvailable).toBe(true);
    expect(statusJson.data.agents).toHaveLength(3);

    const dryInstall = await execFileAsync(
      process.execPath,
      [CLI_BIN, '--json', '--dry-run', 'plugin', 'install', '--target', 'all'],
      { windowsHide: true }
    );
    const dryJson = JSON.parse(dryInstall.stdout);
    expect(dryJson.ok).toBe(true);
    expect(dryJson.data.results).toHaveLength(3);
    expect(dryJson.data.results.every((r: { dryRun: boolean }) => r.dryRun)).toBe(
      true
    );

    const wrapperPath = path.join(PLUGIN_ROOT, 'scripts', 'uistudio-run.mjs');
    const wrapperRes = await execFileAsync(
      process.execPath,
      [wrapperPath, '--json', 'schema', 'widgets'],
      { windowsHide: true }
    );
    const wrapperJson = JSON.parse(wrapperRes.stdout);
    expect(wrapperJson.ok).toBe(true);
    expect(wrapperJson.data.widgets).toContain('Button');
  }, 30_000);
});
