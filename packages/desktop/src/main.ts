import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  shell,
} from 'electron';
import {
  createBridgeServer,
  detectLocalUnityProject,
  loadWorkspaceConfig,
  saveWorkspaceLocale,
} from '@unity-ui-studio/bridge-server';
import {
  LOCALE_METADATA,
  normalizeLocale,
  SUPPORTED_LOCALES,
  type SupportedLocale,
} from '@unity-ui-studio/schema';
import { tDesktop } from './i18n.js';

const desktopRoot = app.getAppPath();
const studioRoot = path.resolve(desktopRoot, '..', '..');
const webDistDir = app.isPackaged
  ? path.join(process.resourcesPath, 'web-editor')
  : path.join(studioRoot, 'packages', 'web-editor', 'dist');
const bundledUnityPackageDir = app.isPackaged
  ? path.join(process.resourcesPath, 'unity-package')
  : path.join(studioRoot, 'packages', 'unity-package');
const iconPngPath = app.isPackaged
  ? path.join(process.resourcesPath, 'assets', 'icon.png')
  : path.join(desktopRoot, 'assets', 'icon.png');
const cliDocPath = app.isPackaged
  ? process.platform === 'darwin'
    ? path.resolve(path.dirname(process.execPath), '..', 'CLI.md')
    : path.join(path.dirname(process.execPath), 'CLI.md')
  : path.join(studioRoot, 'CLI.md');
const preloadPath = path.join(desktopRoot, 'preload.cjs');

// Packaged macOS apps launched from Finder/Dock do not inherit ~/.zshrc PATH; enrich common bin dirs.
if (process.platform === 'darwin') {
  const extraBins = [
    path.join(os.homedir(), '.local', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    path.join(os.homedir(), 'Library', 'Application Support', 'Unity', 'bin'),
  ];
  const parts = (process.env.PATH ?? '/usr/bin:/bin:/usr/sbin:/sbin').split(':');
  for (const bin of extraBins) {
    if (!parts.includes(bin)) parts.unshift(bin);
  }
  process.env.PATH = parts.join(':');
}

const BRIDGE_PORT = Number(process.env.PORT ?? 4173);

let mainWindow: BrowserWindow | null = null;
let ownedServer: http.Server | null = null;
let getActiveProjectsRoot: () => string | null = () => null;
let activeUrl = `http://localhost:${BRIDGE_PORT}`;
let currentLocale: SupportedLocale = 'en';

// Prevent duplicate desktop windows when a user double-clicks the launcher again
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (!mainWindow.isVisible()) mainWindow.show();
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

async function isBridgeAlreadyHealthy(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`);
    if (!res.ok) return false;
    const data = (await res.json()) as { ok?: boolean; service?: string };
    return Boolean(data?.ok && data?.service === 'unity-ui-studio-bridge');
  } catch {
    return false;
  }
}

async function isViteDevHealthy(): Promise<boolean> {
  try {
    const res = await fetch('http://127.0.0.1:5173');
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureBackendRunning(): Promise<string> {
  // If Unity UI Studio Bridge is already running (e.g. npm run dev), reuse it cleanly
  if (await isBridgeAlreadyHealthy(BRIDGE_PORT)) {
    if (await isViteDevHealthy()) {
      return 'http://localhost:5173';
    }
    return `http://localhost:${BRIDGE_PORT}`;
  }

  const defaultUnityProjectPath = detectLocalUnityProject(
    app.isPackaged ? process.cwd() : studioRoot
  );
  const { server, getProjectsRoot } = createBridgeServer({
    port: BRIDGE_PORT,
    defaultUnityProjectPath,
    webDistDir,
    bundledUnityPackageDir,
  });
  getActiveProjectsRoot = getProjectsRoot;

  await new Promise<void>((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException) => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(BRIDGE_PORT, '127.0.0.1');
  });

  ownedServer = server;
  return `http://localhost:${BRIDGE_PORT}`;
}

function applyDesktopLocale(
  nextLocale: SupportedLocale,
  notifyRenderer = false
) {
  currentLocale = normalizeLocale(nextLocale);
  buildAppMenu(currentLocale);
  void saveWorkspaceLocale(currentLocale).catch(() => undefined);
  if (notifyRenderer && mainWindow && !mainWindow.isDestroyed()) {
    void mainWindow.webContents.executeJavaScript(
      `window.__uistudioI18n?.setLocale(${JSON.stringify(currentLocale)})`
    );
  }
}

function buildAppMenu(locale: SupportedLocale = currentLocale) {
  const t = (key: Parameters<typeof tDesktop>[1]) => tDesktop(locale, key);
  const isMac = process.platform === 'darwin';
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' as const, label: t('menu.about') },
              { type: 'separator' as const },
              { role: 'hide' as const, label: t('menu.hide') },
              { role: 'hideOthers' as const, label: t('menu.hideOthers') },
              { role: 'unhide' as const, label: t('menu.unhide') },
              { type: 'separator' as const },
              { role: 'quit' as const, label: t('menu.quit') },
            ],
          },
        ]
      : []),
    {
      label: t('menu.file'),
      submenu: [
        {
          label: t('menu.openInBrowser'),
          click: () => {
            void shell.openExternal(activeUrl);
          },
        },
        {
          label: t('menu.openFeaturesRoot'),
          click: () => {
            const currentRoot = getActiveProjectsRoot();
            if (currentRoot && fs.existsSync(currentRoot)) {
              void shell.openPath(currentRoot);
            } else {
              void dialog.showMessageBox({
                type: 'info',
                title: tDesktop(currentLocale, 'dialog.rootNotConfiguredTitle'),
                message: tDesktop(
                  currentLocale,
                  'dialog.rootNotConfiguredMessage'
                ),
              });
            }
          },
        },
        {
          label: t('menu.openCliDocs'),
          click: () => {
            if (fs.existsSync(cliDocPath)) {
              void shell.openPath(cliDocPath);
            } else {
              void dialog.showMessageBox({
                type: 'info',
                title: tDesktop(currentLocale, 'dialog.cliDocNotFoundTitle'),
                message: tDesktop(
                  currentLocale,
                  'dialog.cliDocNotFoundMessage',
                  { cliDocPath }
                ),
              });
            }
          },
        },
        { type: 'separator' },
        isMac
          ? { role: 'close', label: t('menu.close') }
          : { role: 'quit', label: t('menu.quit') },
      ],
    },
    {
      label: t('menu.edit'),
      submenu: [
        {
          label: t('menu.undo'),
          accelerator: 'CmdOrCtrl+Z',
          click: () => {
            if (!mainWindow || mainWindow.isDestroyed()) return;
            void mainWindow.webContents.executeJavaScript(
              'window.__uistudioHistory?.undo()'
            );
          },
        },
        {
          label: t('menu.redo'),
          accelerator: isMac ? 'Cmd+Shift+Z' : 'Ctrl+Y',
          click: () => {
            if (!mainWindow || mainWindow.isDestroyed()) return;
            void mainWindow.webContents.executeJavaScript(
              'window.__uistudioHistory?.redo()'
            );
          },
        },
        { type: 'separator' },
        { role: 'cut', label: t('menu.cut') },
        { role: 'copy', label: t('menu.copy') },
        { role: 'paste', label: t('menu.paste') },
        { role: 'selectAll', label: t('menu.selectAll') },
      ],
    },
    {
      label: t('menu.view'),
      submenu: [
        { role: 'reload', label: t('menu.reload') },
        { role: 'forceReload', label: t('menu.forceReload') },
        { role: 'toggleDevTools', label: t('menu.toggleDevTools') },
        { type: 'separator' },
        { role: 'resetZoom', label: t('menu.resetZoom') },
        { role: 'zoomIn', label: t('menu.zoomIn') },
        { role: 'zoomOut', label: t('menu.zoomOut') },
        { type: 'separator' },
        { role: 'togglefullscreen', label: t('menu.toggleFullscreen') },
        { type: 'separator' },
        {
          label: t('menu.language'),
          submenu: SUPPORTED_LOCALES.map((code) => ({
            label: LOCALE_METADATA[code].nativeName,
            type: 'radio' as const,
            checked: locale === code,
            click: () => applyDesktopLocale(code, true),
          })),
        },
      ],
    },
    {
      label: t('menu.window'),
      submenu: [
        { role: 'minimize', label: t('menu.minimize') },
        { role: 'close', label: t('menu.close') },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createMainWindow(url: string) {
  const icon = fs.existsSync(iconPngPath)
    ? nativeImage.createFromPath(iconPngPath)
    : undefined;

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1080,
    minHeight: 680,
    title: 'Unity UI Studio',
    backgroundColor: '#16171b',
    icon,
    show: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
    mainWindow?.focus();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    if (/^https?:\/\//i.test(targetUrl)) {
      void shell.openExternal(targetUrl);
    }
    return { action: 'deny' };
  });

  const allowedOrigin = new URL(url).origin;
  mainWindow.webContents.on('will-navigate', (event, navigationUrl) => {
    try {
      const parsed = new URL(navigationUrl);
      if (parsed.origin === allowedOrigin) return;
      event.preventDefault();
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        void shell.openExternal(navigationUrl);
      }
    } catch {
      event.preventDefault();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  void mainWindow.loadURL(url);
}

ipcMain.handle(
  'uistudio:pick-folder',
  async (
    _event,
    defaultPath?: string,
    title?: string
  ): Promise<string | null> => {
    const win = mainWindow ?? BrowserWindow.getFocusedWindow() ?? undefined;
    const opts: Electron.OpenDialogOptions = {
      title: title || tDesktop(currentLocale, 'dialog.selectFolder'),
      properties: ['openDirectory', 'createDirectory'],
    };
    if (defaultPath && fs.existsSync(defaultPath)) {
      opts.defaultPath = defaultPath;
    }
    const result = win
      ? await dialog.showOpenDialog(win, opts)
      : await dialog.showOpenDialog(opts);
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  }
);

ipcMain.handle('uistudio:set-locale', async (_event, nextLocale: string) => {
  applyDesktopLocale(normalizeLocale(nextLocale), false);
});

ipcMain.handle('uistudio:write-clipboard', async (_event, text: string) => {
  if (typeof text === 'string') {
    clipboard.writeText(text);
    return true;
  }
  return false;
});

app.whenReady().then(async () => {
  app.setName('Unity UI Studio');
  const savedConfig = loadWorkspaceConfig();
  currentLocale = savedConfig.locale ?? normalizeLocale(app.getLocale());
  buildAppMenu(currentLocale);

  if (!fs.existsSync(path.join(webDistDir, 'index.html'))) {
    dialog.showErrorBox(
      tDesktop(currentLocale, 'dialog.buildRequiredTitle'),
      tDesktop(currentLocale, 'dialog.buildRequiredMessage', { webDistDir })
    );
    app.quit();
    return;
  }

  try {
    activeUrl = await ensureBackendRunning();
    createMainWindow(activeUrl);
  } catch (err) {
    dialog.showErrorBox(
      tDesktop(currentLocale, 'dialog.failedStartTitle'),
      tDesktop(currentLocale, 'dialog.failedStartMessage', {
        port: BRIDGE_PORT,
        error: err instanceof Error ? err.message : String(err),
      })
    );
    app.quit();
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow(activeUrl);
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  if (ownedServer) {
    try {
      ownedServer.close();
    } catch {
      // ignore close errors
    }
    ownedServer = null;
  }
});
