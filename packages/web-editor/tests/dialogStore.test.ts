import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  openConfirmDialog,
  openPromptDialog,
  useDialogStore,
} from '../src/store/useDialogStore';

function collectSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(fullPath));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      results.push(fullPath);
    }
  }
  return results;
}

describe('useDialogStore (Electron-safe prompt & confirm dialogs)', () => {
  afterEach(() => {
    useDialogStore.getState().cancelDialog();
  });

  it('resolves trimmed string on prompt submit and ignores empty input by default', async () => {
    const pending = openPromptDialog({
      title: 'New Feature',
      message: 'Feature Name:',
      defaultValue: 'Shop',
    });

    expect(useDialogStore.getState().activeDialog?.kind).toBe('prompt');

    // Empty / whitespace submission should keep dialog open when allowEmpty is false
    useDialogStore.getState().submitPrompt('   ');
    expect(useDialogStore.getState().activeDialog).not.toBeNull();

    useDialogStore.getState().submitPrompt('  Battle Pass  ');
    expect(useDialogStore.getState().activeDialog).toBeNull();
    await expect(pending).resolves.toBe('Battle Pass');
  });

  it('resolves null when prompt is cancelled', async () => {
    const pending = openPromptDialog({
      title: 'New Project',
      defaultValue: 'New Feature UI',
    });

    expect(useDialogStore.getState().activeDialog?.kind).toBe('prompt');
    useDialogStore.getState().cancelDialog();

    expect(useDialogStore.getState().activeDialog).toBeNull();
    await expect(pending).resolves.toBeNull();
  });

  it('resolves true on confirm submit and false on cancel', async () => {
    const confirmed = openConfirmDialog({
      title: 'Delete Feature',
      message: 'Delete feature "Shop"?',
      tone: 'danger',
    });
    expect(useDialogStore.getState().activeDialog?.kind).toBe('confirm');
    useDialogStore.getState().submitConfirm();
    await expect(confirmed).resolves.toBe(true);

    const cancelled = openConfirmDialog({
      title: 'Delete Project',
      message: 'Delete project "Demo"?',
      tone: 'danger',
    });
    useDialogStore.getState().cancelDialog();
    await expect(cancelled).resolves.toBe(false);
  });

  it('prevents duplicate dialogs from replacing an active dialog on rapid double-click', async () => {
    const first = openPromptDialog({ title: 'First' });
    const duplicate = openPromptDialog({ title: 'Second' });
    const duplicateConfirm = openConfirmDialog({
      title: 'Third',
      message: 'Should be ignored',
    });

    await expect(duplicate).resolves.toBeNull();
    await expect(duplicateConfirm).resolves.toBe(false);
    expect(useDialogStore.getState().activeDialog?.options.title).toBe('First');

    useDialogStore.getState().submitPrompt('Created');
    await expect(first).resolves.toBe('Created');
  });

  it('contains zero unsupported browser window.prompt / window.confirm / window.alert calls in web-editor source', () => {
    const srcRoot = path.resolve(__dirname, '../src');
    const files = collectSourceFiles(srcRoot);
    const offenders: string[] = [];

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      if (/\bwindow\.(prompt|confirm|alert)\s*\(/.test(content)) {
        offenders.push(path.relative(srcRoot, file));
      }
    }

    expect(offenders).toEqual([]);
  });
});
