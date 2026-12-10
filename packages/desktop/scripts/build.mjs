import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(desktopDir, '..', '..');
const pkg = JSON.parse(
  fs.readFileSync(path.join(desktopDir, 'package.json'), 'utf8')
);

const macSigned =
  process.env.MAC_SIGNED === 'true' || Boolean(process.env.CSC_LINK);
const electronVersion = (pkg.devDependencies?.electron ?? '35.7.5').replace(
  /^[^0-9]*/,
  ''
);

async function run() {
  // 1. Immutable Electron Shell (dist/main.cjs)
  await build({
    entryPoints: [path.join(desktopDir, 'src', 'main.ts')],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    external: ['electron'],
    define: {
      __UISTUDIO_MAC_SIGNED__: JSON.stringify(macSigned),
    },
    outfile: path.join(desktopDir, 'dist', 'main.cjs'),
  });

  // 2. Updatable Desktop Runtime (dist/app-runtime.cjs)
  await build({
    entryPoints: [path.join(desktopDir, 'src', 'runtime.ts')],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    external: ['electron'],
    outfile: path.join(desktopDir, 'dist', 'app-runtime.cjs'),
  });

  // 3. Packaged CLI Bootstrapper (dist/cli-bootstrap.cjs -> resources/cli/uistudio.cjs)
  await build({
    entryPoints: [path.join(desktopDir, 'src', 'cliBootstrap.ts')],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    outfile: path.join(desktopDir, 'dist', 'cli-bootstrap.cjs'),
  });

  // 4. Bundled CLI Implementation (dist/uistudio-bundled.cjs + legacy dist/uistudio.cjs alias)
  const cliEntry = path.join(repoRoot, 'packages', 'cli', 'src', 'cli.ts');
  const cliBundledOut = path.join(desktopDir, 'dist', 'uistudio-bundled.cjs');
  await build({
    entryPoints: [cliEntry],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    define: {
      __UISTUDIO_CLI_VERSION__: JSON.stringify(pkg.version),
    },
    outfile: cliBundledOut,
  });

  fs.copyFileSync(cliBundledOut, path.join(desktopDir, 'dist', 'uistudio.cjs'));

  // 5. Pack Builder helper (used by CI & local build to emit bundled-manifest.json)
  const packBuilderOut = path.join(desktopDir, 'dist', 'pack-builder.cjs');
  await build({
    entryPoints: [path.join(desktopDir, 'src', 'updater', 'packBuilder.ts')],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    outfile: packBuilderOut,
  });

  // 6. Always emit baseline dist/bundled-manifest.json when web-editor dist exists
  const webIndex = path.join(
    repoRoot,
    'packages',
    'web-editor',
    'dist',
    'index.html'
  );
  if (fs.existsSync(webIndex)) {
    const req = createRequire(import.meta.url);
    const { buildUpdatePack, collectStandardReleaseFiles } = req(packBuilderOut);
    buildUpdatePack({
      version: pkg.version,
      minShellVersion: pkg.version,
      electronVersion,
      files: collectStandardReleaseFiles(repoRoot),
      bundledManifestOutPath: path.join(
        desktopDir,
        'dist',
        'bundled-manifest.json'
      ),
    });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
