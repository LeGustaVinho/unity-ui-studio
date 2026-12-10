import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveCliEntrypoint } from '../src/cliBootstrap.js';
import { CURRENT_SHELL_ABI_VERSION } from '../src/updater/manifest.js';
import { getReleaseDir } from '../src/updater/paths.js';
import {
  markBootHealthy,
  registerPendingRelease,
  resolveBootRelease,
} from '../src/updater/releaseStore.js';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

describe('CLI bootstrap auto-update delegation', () => {
  it('delegates to active staged CLI & web-editor when newer than bundled version', () => {
    const work = createTempDir('uistudio-cli-boot-');
    const resourcesDir = path.join(work, 'resources');
    const cliDir = path.join(resourcesDir, 'cli');
    const updatesRoot = path.join(work, 'updates');

    fs.mkdirSync(cliDir, { recursive: true });
    fs.mkdirSync(path.join(resourcesDir, 'web-editor'), { recursive: true });
    fs.writeFileSync(path.join(cliDir, 'uistudio-bundled.cjs'), '// bundled');
    fs.writeFileSync(
      path.join(resourcesDir, 'bundled-manifest.json'),
      JSON.stringify({ version: '1.4.0' })
    );

    // Before any update -> uses bundled CLI
    const initial = resolveCliEntrypoint({ cliDir, updatesRootDir: updatesRoot });
    expect(initial.source).toBe('bundled');
    expect(initial.scriptPath).toBe(path.join(cliDir, 'uistudio-bundled.cjs'));

    // Stage and activate v1.4.1
    const relDir = getReleaseDir(updatesRoot, '1.4.1');
    fs.mkdirSync(path.join(relDir, 'runtime'), { recursive: true });
    fs.mkdirSync(path.join(relDir, 'web-editor'), { recursive: true });
    fs.mkdirSync(path.join(relDir, 'unity-package'), { recursive: true });
    fs.mkdirSync(path.join(relDir, 'cli'), { recursive: true });
    fs.mkdirSync(path.join(relDir, 'agent-plugin', 'skills'), { recursive: true });
    fs.writeFileSync(path.join(relDir, 'runtime', 'app-runtime.cjs'), '');
    fs.writeFileSync(path.join(relDir, 'web-editor', 'index.html'), '');
    fs.writeFileSync(path.join(relDir, 'unity-package', 'package.json'), '{}');
    fs.writeFileSync(path.join(relDir, 'cli', 'uistudio.cjs'), '// updated 1.4.1');
    fs.writeFileSync(
      path.join(relDir, 'agent-plugin', 'plugin.json'),
      JSON.stringify({ name: 'unity-ui-studio', version: '1.4.1' })
    );
    fs.writeFileSync(
      path.join(relDir, 'manifest.json'),
      JSON.stringify({
        formatVersion: 1,
        version: '1.4.1',
        shellAbiVersion: CURRENT_SHELL_ABI_VERSION,
      })
    );

    registerPendingRelease('1.4.1', updatesRoot);
    resolveBootRelease(
      {
        version: '1.4.0',
        shellVersion: '1.4.0',
        runtimePath: '',
        webDistDir: '',
        bundledUnityPackageDir: '',
        cliScriptPath: '',
        cliDocPath: '',
        bundledManifestPath: null,
      },
      updatesRoot
    );
    markBootHealthy('1.4.1', '1.4.0', updatesRoot);

    const updated = resolveCliEntrypoint({ cliDir, updatesRootDir: updatesRoot });
    expect(updated.source).toBe('staged');
    expect(updated.version).toBe('1.4.1');
    expect(updated.scriptPath).toBe(path.join(relDir, 'cli', 'uistudio.cjs'));
    expect(updated.webDistDir).toBe(path.join(relDir, 'web-editor'));
    expect(updated.agentPluginDir).toBe(path.join(relDir, 'agent-plugin'));
  });

  it('falls back to bundled CLI when staged release has incompatible shellAbiVersion', () => {
    const work = createTempDir('uistudio-cli-abi-');
    const resourcesDir = path.join(work, 'resources');
    const cliDir = path.join(resourcesDir, 'cli');
    const updatesRoot = path.join(work, 'updates');

    fs.mkdirSync(cliDir, { recursive: true });
    fs.writeFileSync(path.join(cliDir, 'uistudio-bundled.cjs'), '// bundled');
    fs.writeFileSync(
      path.join(resourcesDir, 'bundled-manifest.json'),
      JSON.stringify({ version: '1.4.0' })
    );

    const relDir = getReleaseDir(updatesRoot, '2.0.0');
    fs.mkdirSync(path.join(relDir, 'cli'), { recursive: true });
    fs.writeFileSync(
      path.join(relDir, 'manifest.json'),
      JSON.stringify({
        formatVersion: 1,
        version: '2.0.0',
        shellAbiVersion: CURRENT_SHELL_ABI_VERSION + 1,
      })
    );

    const resolved = resolveCliEntrypoint({ cliDir, updatesRootDir: updatesRoot });
    expect(resolved.source).toBe('bundled');
  });
});
