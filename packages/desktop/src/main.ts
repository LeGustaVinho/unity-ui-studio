import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeImage,
  shell,
} from 'electron';
import {
  isWindowsPortableOrTempExec,
  resolvePortableRelaunchOptions,
} from './portableRuntime.js';
import type {
  DesktopRuntimeHandle,
  DesktopRuntimeModule,
  ShellRuntimeContext,
} from './runtimeContract.js';
import {
  CURRENT_SHELL_ABI_VERSION,
  getDefaultUpdatesRootDir,
  HybridUpdateManager,
  markBootHealthy,
  quarantineFailedBoot,
  resolveBootRelease,
  resolveUpdatePublicKey,
  type BundledPaths,
  type LocalReuseSource,
  type ResolvedBootTarget,
  type UpdateStatusSnapshot,
} from './updater/index.js';

declare const __UISTUDIO_MAC_SIGNED__: boolean | undefined;

const IS_MAC_SIGNED =
  typeof __UISTUDIO_MAC_SIGNED__ !== 'undefined' && __UISTUDIO_MAC_SIGNED__ === true;

// Electron-builder's Windows portable wrapper extracts the app into %TEMP%\<hash>.
// Windows %TEMP% lacks ALL APPLICATION PACKAGES (S-1-15-2-1) RX permissions (and may
// carry third-party AppContainer ACEs), causing Chromium's Windows AppContainer GPU and
// Renderer sandboxes to crash immediately with 0x80000003 ("GPU process isn't usable. Goodbye.").
// Unity UI Studio only renders its bundled local web-editor over 127.0.0.1 with
// contextIsolation=true and nodeIntegration=false, so disabling the OS AppContainer sandbox
// strictly for Windows portable / %TEMP% launches fixes the crash without affecting NSIS or macOS.
const DISABLE_WINDOWS_TEMP_SANDBOX = isWindowsPortableOrTempExec({
  isPackaged: app.isPackaged,
  platform: process.platform,
  execPath: process.execPath,
  env: process.env,
  tmpDir: os.tmpdir(),
});
if (DISABLE_WINDOWS_TEMP_SANDBOX) {
  app.commandLine.appendSwitch('no-sandbox');
  app.commandLine.appendSwitch('disable-gpu-sandbox');
}

const desktopRoot = app.getAppPath();
const studioRoot = path.resolve(desktopRoot, '..', '..');
const shellVersion = app.getVersion();
const iconPngPath = app.isPackaged
  ? path.join(process.resourcesPath, 'assets', 'icon.png')
  : path.join(desktopRoot, 'assets', 'icon.png');
const preloadPath = path.join(desktopRoot, 'preload.cjs');

// Packaged macOS apps launched from Finder/Dock do not inherit ~/.zshrc PATH; enrich common bin dirs.
if (process.platform === 'darwin') {
  const extraBins = [
    path.join(os.homedir(), '.unity', 'bin'),
    path.join(os.homedir(), '.local', 'bin'),
    path.join(os.homedir(), 'bin'),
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
const BOOT_HEALTH_TIMEOUT_MS = 15_000;

let mainWindow: BrowserWindow | null = null;
let ownedServer: http.Server | null = null;
let runtimeHandle: DesktopRuntimeHandle | null = null;
let updateManager: HybridUpdateManager | null = null;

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

function getBundledPaths(): BundledPaths {
  const cliDocPath = app.isPackaged
    ? process.platform === 'darwin'
      ? path.resolve(path.dirname(process.execPath), '..', 'CLI.md')
      : path.join(path.dirname(process.execPath), 'CLI.md')
    : path.join(studioRoot, 'CLI.md');

  return {
    version: shellVersion,
    shellVersion,
    shellAbiVersion: CURRENT_SHELL_ABI_VERSION,
    runtimePath: app.isPackaged
      ? path.join(process.resourcesPath, 'runtime', 'app-runtime.cjs')
      : path.join(desktopRoot, 'dist', 'app-runtime.cjs'),
    webDistDir: app.isPackaged
      ? path.join(process.resourcesPath, 'web-editor')
      : path.join(studioRoot, 'packages', 'web-editor', 'dist'),
    bundledUnityPackageDir: app.isPackaged
      ? path.join(process.resourcesPath, 'unity-package')
      : path.join(studioRoot, 'packages', 'unity-package'),
    bundledAgentPluginDir: app.isPackaged
      ? path.join(process.resourcesPath, 'agent-plugin')
      : path.join(studioRoot, 'plugins', 'unity-ui-studio'),
    cliScriptPath: app.isPackaged
      ? path.join(process.resourcesPath, 'cli', 'uistudio-bundled.cjs')
      : path.join(desktopRoot, 'dist', 'uistudio-bundled.cjs'),
    cliDocPath,
    bundledManifestPath: app.isPackaged
      ? path.join(process.resourcesPath, 'bundled-manifest.json')
      : path.join(desktopRoot, 'dist', 'bundled-manifest.json'),
  };
}

function resolveBundledManifestFile(
  bundled: BundledPaths,
  manifestRelPath: string
): string | null {
  if (manifestRelPath === 'runtime/app-runtime.cjs') return bundled.runtimePath;
  if (manifestRelPath === 'cli/uistudio.cjs') return bundled.cliScriptPath;
  if (manifestRelPath === 'CLI.md') return bundled.cliDocPath;
  if (manifestRelPath.startsWith('web-editor/')) {
    return path.join(
      bundled.webDistDir,
      ...manifestRelPath.slice('web-editor/'.length).split('/')
    );
  }
  if (manifestRelPath.startsWith('unity-package/')) {
    return path.join(
      bundled.bundledUnityPackageDir,
      ...manifestRelPath.slice('unity-package/'.length).split('/')
    );
  }
  if (manifestRelPath.startsWith('agent-plugin/') && bundled.bundledAgentPluginDir) {
    return path.join(
      bundled.bundledAgentPluginDir,
      ...manifestRelPath.slice('agent-plugin/'.length).split('/')
    );
  }
  return null;
}

function buildLocalReuseSources(
  bootTarget: ResolvedBootTarget,
  bundled: BundledPaths
): LocalReuseSource[] {
  const sources: LocalReuseSource[] = [];
  if (bootTarget.source === 'staged' && bootTarget.releaseDir && bootTarget.manifestPath) {
    const releaseDir = bootTarget.releaseDir;
    sources.push({
      manifestPath: bootTarget.manifestPath,
      resolveFilePath: (rel) => path.join(releaseDir, ...rel.split('/')),
    });
  }
  if (bundled.bundledManifestPath && fs.existsSync(bundled.bundledManifestPath)) {
    sources.push({
      manifestPath: bundled.bundledManifestPath,
      resolveFilePath: (rel) => resolveBundledManifestFile(bundled, rel),
    });
  }
  return sources;
}

function broadcastUpdateStatus(snapshot: UpdateStatusSnapshot) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const wc = mainWindow.webContents;
  if (wc.isDestroyed() || wc.isCrashed()) return;
  try {
    wc.send('uistudio:updater:status', snapshot);
  } catch {
    // Ignore transient frame disposal during reload/shutdown
  }
}

function relaunchCurrentApp(): void {
  const portableOpts = resolvePortableRelaunchOptions({
    platform: process.platform,
    env: process.env,
    argv: process.argv,
  });
  if (portableOpts) {
    app.relaunch(portableOpts);
  } else {
    app.relaunch();
  }
}

async function drainOwnedServer(): Promise<void> {
  if (runtimeHandle) {
    try {
      await runtimeHandle.shutdown();
    } catch {
      // ignore shutdown error
    }
    runtimeHandle = null;
  }
  if (ownedServer) {
    const srv = ownedServer;
    ownedServer = null;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 1500);
      try {
        srv.closeAllConnections?.();
        srv.close(() => {
          clearTimeout(timer);
          resolve();
        });
      } catch {
        clearTimeout(timer);
        resolve();
      }
    });
  }
}

function createMainWindow(url: string, onFirstLoad?: () => void): BrowserWindow {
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

  // Lock Electron visual pinch-zoom so trackpad pinch controls the design canvas, not app UI chrome
  void mainWindow.webContents.setVisualZoomLevelLimits(1, 1);

  let rendererCrashReloads = 0;
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error(
      `[desktop] Renderer process exited (${details.reason}, exitCode=${details.exitCode})`
    );
    if (
      details.reason === 'crashed' &&
      rendererCrashReloads < 1 &&
      mainWindow &&
      !mainWindow.isDestroyed()
    ) {
      rendererCrashReloads += 1;
      void mainWindow.loadURL(url);
    }
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
    mainWindow?.focus();
  });

  mainWindow.webContents.once('did-finish-load', () => {
    void mainWindow?.webContents.setVisualZoomLevelLimits(1, 1);
    mainWindow?.webContents.setZoomFactor(1);
    onFirstLoad?.();
    if (updateManager) {
      broadcastUpdateStatus(updateManager.getSnapshot());
    }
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
  return mainWindow;
}

function registerUpdaterIpc(mgr: HybridUpdateManager) {
  ipcMain.removeHandler('uistudio:updater:get-state');
  ipcMain.handle('uistudio:updater:get-state', () => mgr.getSnapshot());

  ipcMain.removeHandler('uistudio:updater:check');
  ipcMain.handle('uistudio:updater:check', () =>
    mgr.checkForUpdates({ autoDownload: true, manual: true })
  );

  ipcMain.removeHandler('uistudio:updater:download');
  ipcMain.handle('uistudio:updater:download', () => mgr.downloadLatestDiff());

  ipcMain.removeHandler('uistudio:updater:install-and-restart');
  ipcMain.handle('uistudio:updater:install-and-restart', async () => {
    await mgr.installAndRestart();
  });

  ipcMain.removeHandler('uistudio:updater:open-release-page');
  ipcMain.handle(
    'uistudio:updater:open-release-page',
    async (_event, url?: string) => {
      await mgr.openReleasePage(typeof url === 'string' ? url : undefined);
    }
  );

  ipcMain.removeHandler('uistudio:updater:dismiss-rollback');
  ipcMain.handle('uistudio:updater:dismiss-rollback', () =>
    mgr.dismissRollbackNotice()
  );
}

function loadRuntimeModule(runtimePath: string): DesktopRuntimeModule {
  const req = createRequire(path.join(desktopRoot, 'package.json'));
  // Clear cached module in case of in-process rollback retry
  try {
    const resolved = req.resolve(runtimePath);
    delete req.cache[resolved];
  } catch {
    // ignore
  }
  const mod = req(runtimePath) as Partial<DesktopRuntimeModule>;
  if (typeof mod?.startDesktopRuntime !== 'function') {
    throw new Error(
      `Invalid desktop runtime module at "${runtimePath}": missing startDesktopRuntime export.`
    );
  }
  return mod as DesktopRuntimeModule;
}

async function bootDesktopShell() {
  const bundled = getBundledPaths();
  const updatesRootDir = getDefaultUpdatesRootDir();
  const customFeedBaseUrl = process.env.UISTUDIO_UPDATE_FEED_URL?.trim() || null;

  // In dev mode (non-packaged) without an explicit mock feed, always boot local workspace code
  const allowStagedUpdates = app.isPackaged || Boolean(customFeedBaseUrl);
  let target: ResolvedBootTarget = allowStagedUpdates
    ? resolveBootRelease(bundled, updatesRootDir)
    : {
        source: 'bundled',
        version: bundled.version,
        shellVersion: bundled.shellVersion,
        isPendingCandidate: false,
        releaseDir: null,
        runtimePath: bundled.runtimePath,
        webDistDir: bundled.webDistDir,
        bundledUnityPackageDir: bundled.bundledUnityPackageDir,
        bundledAgentPluginDir: bundled.bundledAgentPluginDir,
        cliScriptPath: bundled.cliScriptPath,
        cliDocPath: bundled.cliDocPath,
        manifestPath: bundled.bundledManifestPath,
        rollbackNotice: null,
      };

  const launchTarget = async (bootTarget: ResolvedBootTarget): Promise<void> => {
    let bootHealthyMarked = false;
    let bootWatchdog: ReturnType<typeof setTimeout> | null = null;

    const markHealthyOnce = () => {
      if (bootHealthyMarked) return;
      bootHealthyMarked = true;
      if (bootWatchdog) {
        clearTimeout(bootWatchdog);
        bootWatchdog = null;
      }
      if (allowStagedUpdates && bootTarget.source === 'staged') {
        markBootHealthy(bootTarget.version, bundled.version, updatesRootDir);
      }
    };

    const mgr = new HybridUpdateManager({
      currentVersion: bootTarget.version,
      shellVersion: bundled.shellVersion,
      bundledVersion: bundled.version,
      shellAbiVersion: CURRENT_SHELL_ABI_VERSION,
      isPackaged: app.isPackaged,
      isMacSigned: IS_MAC_SIGNED,
      updatesRootDir,
      localSources: buildLocalReuseSources(bootTarget, bundled),
      publicKeyPem: resolveUpdatePublicKey(app.isPackaged),
      rollbackNotice: bootTarget.rollbackNotice,
      customFeedBaseUrl: allowStagedUpdates ? customFeedBaseUrl : null,
      onOpenExternalUrl: async (url) => {
        if (/^https?:\/\//i.test(url)) {
          await shell.openExternal(url);
        }
      },
      onBeforeShellInstall: async () => {
        mgr.stopBackgroundPolling();
        await drainOwnedServer();
      },
      onRelaunchApp: async () => {
        mgr.stopBackgroundPolling();
        await drainOwnedServer();
        app.releaseSingleInstanceLock();
        relaunchCurrentApp();
        app.exit(0);
      },
    });

    updateManager = mgr;
    mgr.subscribe((snap) => broadcastUpdateStatus(snap));
    registerUpdaterIpc(mgr);

    if (bootTarget.source === 'staged' && bootTarget.isPendingCandidate) {
      bootWatchdog = setTimeout(() => {
        if (!bootHealthyMarked) {
          quarantineFailedBoot(
            bootTarget.version,
            `Timed out waiting ${BOOT_HEALTH_TIMEOUT_MS}ms for initial window load`,
            bundled.version,
            updatesRootDir
          );
          void drainOwnedServer().finally(() => {
            app.releaseSingleInstanceLock();
            relaunchCurrentApp();
            app.exit(1);
          });
        }
      }, BOOT_HEALTH_TIMEOUT_MS);
    }

    const cliLauncherPath = app.isPackaged
      ? process.platform === 'darwin'
        ? path.resolve(path.dirname(process.execPath), '..', 'uistudio')
        : path.join(path.dirname(process.execPath), 'uistudio.cmd')
      : path.join(studioRoot, 'packages', 'cli', 'dist', 'cli.js');

    const ctx: ShellRuntimeContext = {
      isPackaged: app.isPackaged,
      effectiveVersion: bootTarget.version,
      shellVersion: bundled.shellVersion,
      bundledVersion: bundled.version,
      webDistDir: bootTarget.webDistDir,
      bundledUnityPackageDir: bootTarget.bundledUnityPackageDir,
      bundledAgentPluginDir:
        bootTarget.bundledAgentPluginDir ?? bundled.bundledAgentPluginDir,
      cliLauncherPath,
      iconPngPath,
      cliDocPath: bootTarget.cliDocPath,
      studioRoot,
      bridgePort: BRIDGE_PORT,
      createMainWindow,
      getMainWindow: () => mainWindow,
      markBootHealthy: markHealthyOnce,
      registerServerHandle: (srv) => {
        ownedServer = srv;
      },
      updater: {
        getSnapshot: () => mgr.getSnapshot(),
        subscribe: (listener) => mgr.subscribe(listener),
        checkForUpdates: (opts) => mgr.checkForUpdates(opts),
        downloadLatestDiff: () => mgr.downloadLatestDiff(),
        installAndRestart: () => mgr.installAndRestart(),
        openReleasePage: (url) => mgr.openReleasePage(url),
      },
    };

    const runtimeMod = loadRuntimeModule(bootTarget.runtimePath);
    runtimeHandle = await runtimeMod.startDesktopRuntime(ctx);
    mgr.startBackgroundPolling();
  };

  try {
    await launchTarget(target);
  } catch (err) {
    // Immediate in-process rollback if a staged release failed to load/start
    if (allowStagedUpdates && target.source === 'staged') {
      const reason = err instanceof Error ? err.message : String(err);
      const notice = quarantineFailedBoot(
        target.version,
        reason,
        bundled.version,
        updatesRootDir
      );
      await drainOwnedServer();
      const fallback = resolveBootRelease(bundled, updatesRootDir);
      target = { ...fallback, rollbackNotice: notice };
      try {
        await launchTarget(target);
        return;
      } catch (fallbackErr) {
        dialog.showErrorBox(
          'Unity UI Studio — Failed to Start',
          fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr)
        );
        app.quit();
        return;
      }
    }

    dialog.showErrorBox(
      'Unity UI Studio — Failed to Start',
      err instanceof Error ? err.message : String(err)
    );
    app.quit();
  }
}

app.whenReady().then(async () => {
  if (!gotLock) return;
  app.setName('Unity UI Studio');
  await bootDesktopShell();

  app.on('activate', () => {
    runtimeHandle?.handleActivate();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  updateManager?.stopBackgroundPolling();
  if (ownedServer) {
    try {
      ownedServer.closeAllConnections?.();
      ownedServer.close();
    } catch {
      // ignore close errors
    }
    ownedServer = null;
  }
});
