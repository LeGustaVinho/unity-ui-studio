import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  shell,
} from 'electron';
import {
  createBridgeServer,
  detectLocalUnityProject,
} from '@unity-ui-studio/bridge-server';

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

function buildAppMenu() {
  const isMac = process.platform === 'darwin';
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' as const },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const },
            ],
          },
        ]
      : []),
    {
      label: 'File',
      submenu: [
        {
          label: 'Open in Browser',
          click: () => {
            void shell.openExternal(activeUrl);
          },
        },
        {
          label: 'Open Features Root Folder',
          click: () => {
            const currentRoot = getActiveProjectsRoot();
            if (currentRoot && fs.existsSync(currentRoot)) {
              void shell.openPath(currentRoot);
            } else {
              void dialog.showMessageBox({
                type: 'info',
                title: 'Features Root Folder Not Configured',
                message:
                  'No features root folder has been configured yet. Choose a folder inside Unity UI Studio first.',
              });
            }
          },
        },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        {
          label: 'Undo',
          accelerator: 'CmdOrCtrl+Z',
          click: () => {
            if (!mainWindow || mainWindow.isDestroyed()) return;
            void mainWindow.webContents.executeJavaScript(
              'window.__uistudioHistory?.undo()'
            );
          },
        },
        {
          label: 'Redo',
          accelerator: isMac ? 'Cmd+Shift+Z' : 'Ctrl+Y',
          click: () => {
            if (!mainWindow || mainWindow.isDestroyed()) return;
            void mainWindow.webContents.executeJavaScript(
              'window.__uistudioHistory?.redo()'
            );
          },
        },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Window',
      submenu: [{ role: 'minimize' }, { role: 'close' }],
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
    void shell.openExternal(targetUrl);
    return { action: 'deny' };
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
      title: title || 'Select Folder',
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

app.whenReady().then(async () => {
  app.setName('Unity UI Studio');
  buildAppMenu();

  if (!fs.existsSync(path.join(webDistDir, 'index.html'))) {
    dialog.showErrorBox(
      'Unity UI Studio — Build Required',
      `The Web Editor bundle was not found at:\n${webDistDir}\n\nRun "npm run build" in the Unity UI Studio repository or double-click "Unity UI Studio.cmd" to build automatically.`
    );
    app.quit();
    return;
  }

  try {
    activeUrl = await ensureBackendRunning();
    createMainWindow(activeUrl);
  } catch (err) {
    dialog.showErrorBox(
      'Unity UI Studio — Failed to Start',
      `Could not start the embedded Bridge Server on port ${BRIDGE_PORT}.\n\n${
        err instanceof Error ? err.message : String(err)
      }`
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
