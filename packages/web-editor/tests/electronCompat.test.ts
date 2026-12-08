import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(__dirname, '../../..');
const WEB_SRC_ROOT = path.resolve(__dirname, '../src');
const DESKTOP_ROOT = path.resolve(__dirname, '../../desktop');

function collectFiles(dir: string, exts = /\.(ts|tsx|js|cjs|mjs)$/): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(fullPath, exts));
    } else if (exts.test(entry.name)) {
      results.push(fullPath);
    }
  }
  return results;
}

/**
 * Strips single-line and block comments while preserving string literals
 * so static rules don't trigger on explanatory comments.
 */
function stripComments(source: string): string {
  return source.replace(
    /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,
    (match, strLiteral: string | undefined) => (strLiteral ? match : ' ')
  );
}

interface ForbiddenRule {
  id: string;
  pattern: RegExp;
  reason: string;
  allowInFiles?: string[];
}

const FORBIDDEN_RENDERER_RULES: ForbiddenRule[] = [
  {
    id: 'no-window-prompt',
    pattern: /(?<![.\w])(?:window|globalThis|self)?\.?prompt\s*\(/,
    reason:
      'window.prompt() is not supported in Electron BrowserWindow. Use openPromptDialog() from store/useDialogStore instead.',
  },
  {
    id: 'no-window-confirm',
    pattern: /(?<![.\w])(?:window|globalThis|self)?\.?confirm\s*\(/,
    reason:
      'window.confirm() causes focus bugs in Electron on Windows. Use openConfirmDialog() from store/useDialogStore instead.',
  },
  {
    id: 'no-window-alert',
    pattern: /(?<![.\w])(?:window|globalThis|self)?\.?alert\s*\(/,
    reason:
      'window.alert() blocks the renderer and breaks focus in Electron. Use showToast() or StudioDialogModal instead.',
  },
  {
    id: 'no-window-open',
    pattern: /\b(?:window|globalThis|self)\.open\s*\(/,
    reason:
      'window.open() is denied by Electron setWindowOpenHandler. Use dedicated IPC or modal UI instead.',
  },
  {
    id: 'no-window-print',
    pattern: /\b(?:window|globalThis|self)\.print\s*\(/,
    reason: 'window.print() is not wired for Electron desktop.',
  },
  {
    id: 'no-fs-access-api',
    pattern: /\bshow(?:OpenFile|SaveFile|Directory)Picker\s*\(/,
    reason:
      'File System Access API pickers are unsupported in Electron. Use window.uistudioDesktop.pickFolder or <input type="file">.',
  },
  {
    id: 'no-exec-command',
    pattern: /\bdocument\.execCommand\s*\(/,
    reason:
      'document.execCommand() is deprecated and unreliable in Electron. Use copyTextToClipboard() or modern APIs.',
  },
  {
    id: 'no-direct-navigator-clipboard',
    pattern: /\bnavigator\.clipboard\b/,
    reason:
      'Call copyTextToClipboard() from utils/clipboard.ts so Electron uses native IPC clipboard with safe fallback.',
    allowInFiles: ['utils/clipboard.ts'],
  },
  {
    id: 'no-deprecated-browser-apis',
    pattern:
      /\b(?:webkitRequestFileSystem|openDatabase|new\s+Notification)\s*\(/,
    reason: 'Deprecated or unsupported browser API in Electron sandbox.',
  },
  {
    id: 'no-electron-remote',
    pattern: /\b(?:@electron\/remote|electron\.remote)\b/,
    reason:
      'Electron remote module is removed/unsupported. Use contextBridge + ipcMain handlers.',
  },
  {
    id: 'no-node-imports-in-renderer',
    pattern:
      /\bfrom\s+['"](?:electron|node:[^'"]+|fs|path|child_process|os)['"]/,
    reason:
      'Renderer runs with nodeIntegration: false and sandbox: true. Expose desktop capabilities through preload.cjs.',
  },
  {
    id: 'no-sync-revoke-object-url-after-click',
    pattern: /\.click\s*\(\s*\)\s*;[\s\r\n]*URL\.revokeObjectURL\s*\(/,
    reason:
      'Revoking a Blob URL synchronously after a.click() races Electron download handling. Defer revocation with setTimeout.',
  },
];

describe('Electron compatibility & security guardrails', () => {
  it('enforces Electron-safe renderer code across all packages/web-editor/src files', () => {
    const files = collectFiles(WEB_SRC_ROOT);
    expect(files.length).toBeGreaterThan(0);

    const violations: string[] = [];

    for (const file of files) {
      const rel = path.relative(WEB_SRC_ROOT, file).replace(/\\/g, '/');
      const stripped = stripComments(fs.readFileSync(file, 'utf8'));

      for (const rule of FORBIDDEN_RENDERER_RULES) {
        if (rule.allowInFiles?.includes(rel)) continue;
        if (rule.pattern.test(stripped)) {
          violations.push(`[${rule.id}] ${rel}: ${rule.reason}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('keeps Electron BrowserWindow sandboxed with navigation & window-open guards', () => {
    const mainTs = fs.readFileSync(
      path.join(DESKTOP_ROOT, 'src', 'main.ts'),
      'utf8'
    );

    expect(mainTs).toContain('contextIsolation: true');
    expect(mainTs).toContain('nodeIntegration: false');
    expect(mainTs).toContain('sandbox: true');
    expect(mainTs).toContain('setWindowOpenHandler');
    expect(mainTs).toContain("'will-navigate'");
    expect(mainTs).not.toMatch(/\bwebSecurity\s*:\s*false\b/);
    expect(mainTs).not.toMatch(/\ballowRunningInsecureContent\s*:\s*true\b/);
    expect(mainTs).not.toMatch(/\benableRemoteModule\s*:\s*true\b/);

    // Sandboxed Electron preload scripts may only require 'electron'
    const preloadCjs = stripComments(
      fs.readFileSync(path.join(DESKTOP_ROOT, 'preload.cjs'), 'utf8')
    );
    const requiredModules = Array.from(
      preloadCjs.matchAll(/\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g),
      (m) => m[1]
    );
    expect(requiredModules).toEqual(['electron']);
  });

  it('keeps launcher scripts aligned with packages/desktop/dist/main.cjs', () => {
    const desktopPkg = JSON.parse(
      fs.readFileSync(path.join(DESKTOP_ROOT, 'package.json'), 'utf8')
    ) as { main: string };
    expect(desktopPkg.main).toBe('./dist/main.cjs');

    const launchers = [
      'Unity UI Studio.cmd',
      'Unity UI Studio.vbs',
      'Unity UI Studio.command',
    ];
    for (const launcher of launchers) {
      const content = fs.readFileSync(path.join(REPO_ROOT, launcher), 'utf8');
      expect(content, `${launcher} should reference main.cjs`).toContain(
        'main.cjs'
      );
      expect(content, `${launcher} must not reference stale main.js`).not.toMatch(
        /dist[\\/]main\.js\b/
      );
    }
  });
});
