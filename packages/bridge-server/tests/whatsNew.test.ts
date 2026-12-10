import fs from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createBridgeServer,
  loadWorkspaceConfig,
  saveLastSeenAppVersion,
  type AppReleaseRuntimeInfo,
} from '@unity-ui-studio/bridge-server';

describe('Post-update What\'s New changelog API (/api/app/whats-new)', () => {
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!().catch(() => undefined);
    }
  });

  async function bootServer(
    configFilePath: string,
    appReleaseInfo: AppReleaseRuntimeInfo
  ): Promise<string> {
    const { server } = createBridgeServer({
      port: 0,
      projectsRoot: null,
      configFilePath,
      appReleaseInfo,
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
        })
    );
    const { port } = server.address() as AddressInfo;
    return `http://127.0.0.1:${port}`;
  }

  it('does not pop up on a fresh install, records baseline version, and pops up once on the next upgrade', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'uistudio-whatsnew-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));
    const configPath = path.join(tmpDir, 'workspace.json');

    // 1. Fresh install v1.4.0 -> no popup, silently saves baseline
    const base1 = await bootServer(configPath, {
      currentVersion: '1.4.0',
      bundledVersion: '1.4.0',
      isStagedUpdate: false,
      releaseNotes: '- Initial features',
    });
    const freshRes = await (await fetch(`${base1}/api/app/whats-new`)).json();
    expect(freshRes.notice).toBeNull();
    expect(loadWorkspaceConfig(configPath).lastSeenAppVersion).toBe('1.4.0');

    // 2. Upgraded to v1.5.0 -> shows changelog once!
    const base2 = await bootServer(configPath, {
      currentVersion: '1.5.0',
      bundledVersion: '1.5.0',
      isStagedUpdate: false,
      releaseNotes: '- Added AI Agent Plugin auto-installer\n- Added post-update changelog',
    });
    const upRes = await (await fetch(`${base2}/api/app/whats-new`)).json();
    expect(upRes.notice).toMatchObject({
      previousVersion: '1.4.0',
      currentVersion: '1.5.0',
      releaseNotes:
        '- Added AI Agent Plugin auto-installer\n- Added post-update changelog',
    });

    // 3. Dismiss -> never shows automatically again for v1.5.0
    const dismissRes = await (
      await fetch(`${base2}/api/app/whats-new/dismiss`, { method: 'POST' })
    ).json();
    expect(dismissRes.ok).toBe(true);
    expect(loadWorkspaceConfig(configPath).lastSeenAppVersion).toBe('1.5.0');

    const afterDismiss = await (await fetch(`${base2}/api/app/whats-new`)).json();
    expect(afterDismiss.notice).toBeNull();

    // 4. Manual Help -> What's New (?force=1) still displays changelog on demand
    const forced = await (
      await fetch(`${base2}/api/app/whats-new?force=1`)
    ).json();
    expect(forced.notice?.currentVersion).toBe('1.5.0');
    expect(forced.notice?.releaseNotes).toContain('AI Agent Plugin');
  });

  it('shows What\'s New immediately after a staged auto-update from an older v1.4.0 shell without prior lastSeenAppVersion', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'uistudio-staged-wn-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));
    const configPath = path.join(tmpDir, 'workspace.json');

    // Simulate v1.4.0 shell booting staged v1.4.1 before lastSeenAppVersion existed
    const base = await bootServer(configPath, {
      currentVersion: '1.4.1',
      bundledVersion: '1.4.0',
      isStagedUpdate: true,
      releaseNotes: '- Incremental update changelog',
    });
    const res = await (await fetch(`${base}/api/app/whats-new`)).json();
    expect(res.notice).toMatchObject({
      previousVersion: '1.4.0',
      currentVersion: '1.4.1',
      releaseNotes: '- Incremental update changelog',
    });

    // After dismiss, subsequent boots return null
    await fetch(`${base}/api/app/whats-new/dismiss`, { method: 'POST' });
    const after = await (await fetch(`${base}/api/app/whats-new`)).json();
    expect(after.notice).toBeNull();

    // And upgrading again to v1.4.2 works seamlessly
    await saveLastSeenAppVersion('1.4.1', configPath);
    const baseNext = await bootServer(configPath, {
      currentVersion: '1.4.2',
      bundledVersion: '1.4.0',
      isStagedUpdate: true,
      releaseNotes: '- Next release notes',
    });
    const resNext = await (await fetch(`${baseNext}/api/app/whats-new`)).json();
    expect(resNext.notice?.previousVersion).toBe('1.4.1');
    expect(resNext.notice?.currentVersion).toBe('1.4.2');
  });
});
