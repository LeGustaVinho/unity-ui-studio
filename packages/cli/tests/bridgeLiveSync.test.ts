import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createBridgeServer } from '@unity-ui-studio/bridge-server';
import {
  addScreenOrPopupOp,
  CLI_CLIENT_ID,
  StudioBackend,
} from '@unity-ui-studio/cli';

describe('bridge live WebSocket sync & dual disk/bridge CLI backend', () => {
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn().catch(() => undefined);
    }
  });

  it('broadcasts screen:saved and project:saved over WebSocket with X-UIStudio-Client-Id', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'uistudio-cli-ws-'));
    cleanups.push(() => fs.rm(tmpRoot, { recursive: true, force: true }));

    const { server } = createBridgeServer({
      port: 0,
      projectsRoot: tmpRoot,
      configFilePath: path.join(tmpRoot, 'workspace.json'),
    });

    const port = await new Promise<number>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') resolve(addr.port);
        else reject(new Error('Failed to bind test bridge'));
      });
    });
    cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
        })
    );

    const events: { event: string; payload?: Record<string, unknown> }[] = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve(), { once: true });
      ws.addEventListener('error', (e) => reject(e), { once: true });
    });
    ws.addEventListener('message', (ev) => {
      events.push(JSON.parse(String(ev.data)));
    });
    cleanups.push(async () => {
      ws.close();
    });

    const backend = await StudioBackend.connect({
      bridgeUrl: `http://127.0.0.1:${port}`,
    });
    expect(backend.mode).toBe('bridge');

    const created = await backend.createProject('Live Sync Project');
    const projects = await backend.listProjects();
    expect(projects.length).toBeGreaterThanOrEqual(1);
    const proj = await backend.loadProject(created.id);

    const popup = addScreenOrPopupOp(proj, Object.keys(proj.features)[0], 'LivePopup', 'popup');
    await backend.saveProject(proj);
    await backend.saveScreen(proj.id, popup);

    await new Promise((r) => setTimeout(r, 150));

    expect(
      events.some(
        (e) =>
          e.event === 'project:saved' &&
          e.payload?.projectId === proj.id &&
          e.payload?.originClientId === CLI_CLIENT_ID
      )
    ).toBe(true);

    expect(
      events.some(
        (e) =>
          e.event === 'screen:saved' &&
          e.payload?.screenId === popup.id &&
          e.payload?.originClientId === CLI_CLIENT_ID
      )
    ).toBe(true);

    // Verify granular GET screen endpoint works
    const screenRes = await fetch(
      `http://127.0.0.1:${port}/api/projects/${encodeURIComponent(proj.id)}/screens/${encodeURIComponent(popup.id)}`
    );
    expect(screenRes.ok).toBe(true);
    const body = (await screenRes.json()) as { screen: { id: string; name: string } };
    expect(body.screen.name).toBe('LivePopup');
  });

  it('works completely offline in direct disk mode when --offline / --root is used', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'uistudio-cli-disk-'));
    cleanups.push(() => fs.rm(tmpRoot, { recursive: true, force: true }));

    const backend = await StudioBackend.connect({
      projectsRoot: tmpRoot,
      offline: true,
    });
    expect(backend.mode).toBe('disk');

    const created = await backend.createProject('Offline Project');
    const reloaded = await backend.loadProject(created.id);
    expect(reloaded.name).toBe('Offline Project');
  });
});
