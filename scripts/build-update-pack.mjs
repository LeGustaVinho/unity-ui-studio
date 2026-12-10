#!/usr/bin/env node
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const desktopDir = path.join(repoRoot, 'packages', 'desktop');
const packBuilderPath = path.join(desktopDir, 'dist', 'pack-builder.cjs');

if (!fs.existsSync(packBuilderPath)) {
  console.error(
    `Missing ${packBuilderPath}. Run "npm run build" before building the update pack.`
  );
  process.exit(1);
}

const args = process.argv.slice(2);
const allowUnsigned = args.includes('--allow-unsigned');
const minShellArgIndex = args.indexOf('--min-shell-version');
const outDirArgIndex = args.indexOf('--out-dir');
const notesArgIndex = args.indexOf('--release-notes');

const desktopPkg = JSON.parse(
  fs.readFileSync(path.join(desktopDir, 'package.json'), 'utf8')
);
const version = desktopPkg.version;
const electronVersion = (desktopPkg.devDependencies?.electron ?? '35.7.5').replace(
  /^[^0-9]*/,
  ''
);

// Default minShellVersion stays at 1.3.1 (clamped <= version) unless explicitly bumped for breaking shell changes
const minShellVersion =
  minShellArgIndex >= 0 && args[minShellArgIndex + 1]
    ? args[minShellArgIndex + 1]
    : process.env.UISTUDIO_MIN_SHELL_VERSION?.trim() || '1.3.1';

const outDir =
  outDirArgIndex >= 0 && args[outDirArgIndex + 1]
    ? path.resolve(args[outDirArgIndex + 1])
    : path.join(repoRoot, 'release');

let releaseNotes =
  notesArgIndex >= 0 && args[notesArgIndex + 1]
    ? args[notesArgIndex + 1]
    : process.env.UISTUDIO_RELEASE_NOTES?.trim() || '';

if (!releaseNotes) {
  try {
    const prevTag = execSync('git describe --tags --abbrev=0 HEAD^', {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (prevTag) {
      const log = execSync(
        `git log ${prevTag}..HEAD --pretty=format:"- %s" --no-merges`,
        {
          cwd: repoRoot,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
        }
      ).trim();
      if (log) {
        releaseNotes = log.split('\n').slice(0, 20).join('\n');
      }
    }
  } catch {
    // Ignore git history errors in shallow clones
  }
}

const rawPrivateKey = process.env.UPDATE_SIGNING_PRIVATE_KEY?.trim();
const privateKeyPem = rawPrivateKey ? rawPrivateKey.replace(/\\n/g, '\n') : undefined;

const req = createRequire(import.meta.url);
const { buildUpdatePack, collectStandardReleaseFiles } = req(packBuilderPath);

const files = collectStandardReleaseFiles(repoRoot);
const result = buildUpdatePack({
  version,
  minShellVersion,
  electronVersion,
  releaseNotes: releaseNotes || undefined,
  files,
  bundledManifestOutPath: path.join(
    desktopDir,
    'dist',
    'bundled-manifest.json'
  ),
  packOutDir: outDir,
  privateKeyPem,
  allowUnsigned,
});

console.log(
  `[update-pack] Built v${version} (${files.length} files, ${result.uniqueChunkCount} unique chunks):`
);
console.log(
  `  Raw payload: ${(result.totalRawBytes / 1024).toFixed(1)} KB -> Pack: ${(result.packBytes / 1024).toFixed(1)} KB`
);
console.log(`  Pack:     ${result.packPath}`);
console.log(
  `  Manifest: ${result.manifestPath} (${result.signedManifest ? 'Ed25519 signed' : 'UNSIGNED dry-run'})`
);
