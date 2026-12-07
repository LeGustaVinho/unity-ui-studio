import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SUPPORTED_LOCALES, type SupportedLocale } from '@unity-ui-studio/schema';
import { BRIDGE_TRANSLATIONS, tBridge } from '../src/i18n.js';
import {
  loadWorkspaceConfig,
  saveWorkspaceConfig,
  saveWorkspaceLocale,
} from '../src/workspaceConfig.js';
import { createBridgeServer } from '../src/server.js';

function extractPlaceholders(template: string): string[] {
  const matches = template.match(/\{([a-zA-Z0-9_]+)\}/g) ?? [];
  return Array.from(new Set(matches)).sort();
}

describe('bridge-server localization (en, pt, es)', () => {
  it('maintains 100% key and placeholder parity across en, pt, es', () => {
    const enKeys = Object.keys(BRIDGE_TRANSLATIONS.en).sort();
    expect(enKeys.length).toBeGreaterThan(0);

    for (const locale of SUPPORTED_LOCALES as readonly SupportedLocale[]) {
      const dict = BRIDGE_TRANSLATIONS[locale];
      expect(Object.keys(dict).sort()).toEqual(enKeys);
      for (const key of enKeys) {
        const value = dict[key as keyof typeof dict];
        expect(value.trim().length).toBeGreaterThan(0);
        expect(extractPlaceholders(value)).toEqual(
          extractPlaceholders(
            BRIDGE_TRANSLATIONS.en[key as keyof typeof BRIDGE_TRANSLATIONS.en]
          )
        );
      }
    }
  });

  it('persists and preserves locale in workspace.json alongside projectsRoot', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-i18n-cfg-'));
    const configPath = path.join(tmpDir, 'workspace.json');
    const projectsRoot = path.join(tmpDir, 'features');
    fs.mkdirSync(projectsRoot, { recursive: true });

    try {
      await saveWorkspaceConfig(projectsRoot, configPath);
      await saveWorkspaceLocale('pt', configPath);

      const loaded = loadWorkspaceConfig(configPath);
      expect(loaded?.projectsRoot).toBe(path.resolve(projectsRoot));
      expect(loaded?.locale).toBe('pt');

      // Updating projectsRoot preserves saved locale
      await saveWorkspaceConfig(projectsRoot, configPath);
      const reloaded = loadWorkspaceConfig(configPath);
      expect(reloaded?.locale).toBe('pt');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('returns localized HTTP API error messages based on Accept-Language header', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-i18n-srv-'));
    const projectsDir = path.join(tmpDir, 'projects');
    fs.mkdirSync(projectsDir, { recursive: true });

    const { server } = createBridgeServer({
      port: 0,
      projectsRoot: projectsDir,
      configFilePath: path.join(tmpDir, 'workspace.json'),
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });

    const address = server.address();
    const port =
      typeof address === 'object' && address ? address.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const enRes = await fetch(`${baseUrl}/api/projects/does-not-exist`, {
        headers: { 'Accept-Language': 'en-US' },
      });
      const enBody = (await enRes.json()) as { error: string };
      expect(enRes.status).toBe(404);
      expect(enBody.error).toBe(tBridge('en', 'error.projectNotFound'));

      const ptRes = await fetch(`${baseUrl}/api/projects/does-not-exist`, {
        headers: { 'Accept-Language': 'pt-BR,pt;q=0.9' },
      });
      const ptBody = (await ptRes.json()) as { error: string };
      expect(ptRes.status).toBe(404);
      expect(ptBody.error).toBe(tBridge('pt', 'error.projectNotFound'));

      const esRes = await fetch(`${baseUrl}/api/projects/does-not-exist`, {
        headers: { 'Accept-Language': 'es-ES,es;q=0.9' },
      });
      const esBody = (await esRes.json()) as { error: string };
      expect(esRes.status).toBe(404);
      expect(esBody.error).toBe(tBridge('es', 'error.projectNotFound'));
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
