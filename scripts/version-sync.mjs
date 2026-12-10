#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const PACKAGE_JSON_PATHS = [
  'package.json',
  'packages/schema/package.json',
  'packages/layout-engine/package.json',
  'packages/bridge-server/package.json',
  'packages/cli/package.json',
  'packages/web-editor/package.json',
  'packages/desktop/package.json',
  'packages/unity-package/package.json',
  'plugins/unity-ui-studio/plugin.json',
  'plugins/unity-ui-studio/.claude-plugin/plugin.json',
  'plugins/unity-ui-studio/.codex-plugin/plugin.json',
];

const CLAUDE_MARKETPLACE_PATH = '.claude-plugin/marketplace.json';

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const tagArgIdx = args.indexOf('--tag');
const expectedTag =
  tagArgIdx >= 0 && args[tagArgIdx + 1]
    ? args[tagArgIdx + 1]
    : process.env.GITHUB_REF_NAME?.startsWith('v')
      ? process.env.GITHUB_REF_NAME
      : null;

if (checkOnly) {
  const versions = new Map();
  for (const rel of PACKAGE_JSON_PATHS) {
    const abs = path.join(repoRoot, rel);
    const parsed = JSON.parse(fs.readFileSync(abs, 'utf8'));
    versions.set(rel, parsed.version);
  }
  const claudeMktAbs = path.join(repoRoot, CLAUDE_MARKETPLACE_PATH);
  if (fs.existsSync(claudeMktAbs)) {
    const mkt = JSON.parse(fs.readFileSync(claudeMktAbs, 'utf8'));
    if (Array.isArray(mkt.plugins) && mkt.plugins[0]?.version) {
      versions.set(`${CLAUDE_MARKETPLACE_PATH}#plugins[0]`, mkt.plugins[0].version);
    }
  }
  const unique = new Set(versions.values());
  if (unique.size !== 1) {
    console.error('Version mismatch across workspace package.json files:');
    for (const [rel, ver] of versions.entries()) {
      console.error(`  ${rel}: ${ver}`);
    }
    console.error('\nRun "npm run version:sync -- <x.y.z>" to align all packages.');
    process.exit(1);
  }

  const [currentVersion] = unique;
  if (!SEMVER_RE.test(currentVersion)) {
    console.error(`Invalid semver version: "${currentVersion}"`);
    process.exit(1);
  }

  if (expectedTag) {
    const tagVersion = expectedTag.replace(/^refs\/tags\//, '').replace(/^v/, '');
    if (tagVersion !== currentVersion) {
      console.error(
        `Git tag (${expectedTag} -> ${tagVersion}) does not match package.json version (${currentVersion})!`
      );
      console.error(
        `Run "npm run version:sync -- ${tagVersion}" before tagging to prevent infinite auto-update loops.`
      );
      process.exit(1);
    }
  }

  console.log(
    `[version-check] All ${versions.size} manifest files aligned at v${currentVersion}${expectedTag ? ` (matches tag ${expectedTag})` : ''}.`
  );
  process.exit(0);
}

const nextVersion = args.find((a) => !a.startsWith('-'))?.replace(/^v/, '');
if (!nextVersion || !SEMVER_RE.test(nextVersion)) {
  console.error('Usage: npm run version:sync -- <x.y.z>');
  process.exit(1);
}

for (const rel of PACKAGE_JSON_PATHS) {
  const abs = path.join(repoRoot, rel);
  const raw = fs.readFileSync(abs, 'utf8');
  const parsed = JSON.parse(raw);
  parsed.version = nextVersion;
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  fs.writeFileSync(
    abs,
    JSON.stringify(parsed, null, 2).replace(/\n/g, eol) + eol,
    'utf8'
  );
  console.log(`Updated ${rel} -> ${nextVersion}`);
}

const claudeMktAbs = path.join(repoRoot, CLAUDE_MARKETPLACE_PATH);
if (fs.existsSync(claudeMktAbs)) {
  const raw = fs.readFileSync(claudeMktAbs, 'utf8');
  const parsed = JSON.parse(raw);
  if (Array.isArray(parsed.plugins)) {
    for (const p of parsed.plugins) {
      if (p && typeof p === 'object') p.version = nextVersion;
    }
  }
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  fs.writeFileSync(
    claudeMktAbs,
    JSON.stringify(parsed, null, 2).replace(/\n/g, eol) + eol,
    'utf8'
  );
  console.log(`Updated ${CLAUDE_MARKETPLACE_PATH} -> ${nextVersion}`);
}
