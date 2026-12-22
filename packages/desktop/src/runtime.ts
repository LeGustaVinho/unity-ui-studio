import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  shell,
} from 'electron';
import {
  createBridgeServer,
  detectLocalUnityProject,
  getRecentProjects,
  getStableUnityPackageCacheDir,
  loadWorkspaceConfig,
  resolveLocalPlatformPath,
  saveWorkspaceLocale,
  stageBundledUnityPackage,
  syncInstalledAgentPluginsIfPresent,
  type RecentProjectEntry,
} from '@unity-ui-studio/bridge-server';
import {
  formatAspectRatio,
  normalizeLocale,
  type SupportedLocale,
} from '@unity-ui-studio/schema';
import { tDesktop } from './i18n.js';
import { ElectronRenderPool } from './desktopImageRenderer.js';
import type {
  DesktopRuntimeHandle,
  ShellRuntimeContext,
} from './runtimeContract.js';
import type { UpdateStatusSnapshot } from './updater/types.js';

async function isBridgeAlreadyHealthy(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(400),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { ok?: boolean; service?: string };
    return Boolean(data?.ok && data?.service === 'unity-ui-studio-bridge');
  } catch {
    return false;
  }
}

async function isViteDevHealthy(): Promise<boolean> {
  try {
    const res = await fetch('http://127.0.0.1:5173', {
      signal: AbortSignal.timeout(400),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * If the user has previously linked a Unity project (so the stable UPM cache directory
 * already exists on disk), proactively sync the updated bundled Unity package on startup.
 */
async function syncStagedUnityPackageIfPresent(
  bundledUnityPackageDir: string
): Promise<void> {
  try {
    const cacheDir = getStableUnityPackageCacheDir();
    if (!fs.existsSync(cacheDir)) return;
    if (!fs.existsSync(path.join(bundledUnityPackageDir, 'package.json'))) return;
    await stageBundledUnityPackage(bundledUnityPackageDir, cacheDir);
  } catch {
    // Non-fatal: Unity Sync will also refresh on demand
  }
}

export interface DesktopMenuSyncState {
  mode?: 'design' | 'flow' | 'play';
  showAnchors?: boolean;
  showGrid?: boolean;
  showComments?: boolean;
  advancedMode?: boolean;
  showLeftSidebar?: boolean;
  showRightInspector?: boolean;
  leftTab?: 'features' | 'hierarchy' | 'assets' | 'comments';
  activeDevicePresetId?: string;
  devicePresets?: Array<{ id: string; name: string; width: number; height: number }>;
  activeProjectDir?: string | null;
  recentProjects?: RecentProjectEntry[];
}

export async function startDesktopRuntime(
  ctx: ShellRuntimeContext
): Promise<DesktopRuntimeHandle> {
  let ownedServer: http.Server | null = null;
  let ownedBackupManager: { dispose: (timeoutMs?: number) => Promise<void> } | null =
    null;
  let getActiveProjectsRoot: () => string | null = () => null;
  let activeUrl = `http://127.0.0.1:${ctx.bridgePort}`;
  let currentLocale: SupportedLocale = 'en';
  let latestUpdateState: UpdateStatusSnapshot = ctx.updater.getSnapshot();
  let alwaysOnTop = false;
  const electronRenderPool = new ElectronRenderPool(60_000);

  const savedConfig = loadWorkspaceConfig();
  currentLocale = savedConfig.locale ?? normalizeLocale(app.getLocale());

  let menuState: DesktopMenuSyncState = {
    mode: 'design',
    showAnchors: true,
    showGrid: true,
    showComments: true,
    advancedMode: false,
    showLeftSidebar: true,
    showRightInspector: true,
    leftTab: 'features',
    activeDevicePresetId: undefined,
    devicePresets: [],
    activeProjectDir: null,
    recentProjects: savedConfig.recentProjects ?? [],
  };
  let lastMenuSignature = '';

  const dispatchRendererCommand = (command: string, payload?: unknown) => {
    const win = ctx.getMainWindow();
    if (!win || win.isDestroyed()) return;
    if (!win.isVisible()) win.show();
    win.focus();
    const args =
      payload === undefined
        ? JSON.stringify(command)
        : `${JSON.stringify(command)}, ${JSON.stringify(payload)}`;
    void win.webContents.executeJavaScript(
      `window.__uistudioCommands?.run(${args})`
    );
  };

  const showAboutDialog = () => {
    const win = ctx.getMainWindow() ?? BrowserWindow.getFocusedWindow() ?? undefined;
    const opts: Electron.MessageBoxOptions = {
      type: 'info',
      title: tDesktop(currentLocale, 'dialog.aboutTitle'),
      message: 'Unity UI Studio',
      detail: tDesktop(currentLocale, 'dialog.aboutDetail', {
        version: ctx.effectiveVersion,
        shellVersion: ctx.shellVersion,
        platform: process.platform,
      }),
    };
    void (win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts));
  };

  const handleManualUpdateCheck = async () => {
    const snap = await ctx.updater.checkForUpdates({
      autoDownload: true,
      manual: true,
    });
    const win = ctx.getMainWindow() ?? BrowserWindow.getFocusedWindow() ?? undefined;
    const showBox = (opts: Electron.MessageBoxOptions) =>
      win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts);

    if (snap.phase === 'up-to-date') {
      await showBox({
        type: 'info',
        title: tDesktop(currentLocale, 'dialog.upToDateTitle'),
        message: tDesktop(currentLocale, 'dialog.upToDateMessage', {
          version: snap.currentVersion,
        }),
      });
    } else if (snap.phase === 'ready-to-install' && snap.availableVersion) {
      const res = await showBox({
        type: 'info',
        title: tDesktop(currentLocale, 'dialog.updateReadyTitle'),
        message: tDesktop(currentLocale, 'dialog.updateReadyMessage', {
          version: snap.availableVersion,
        }),
        buttons: [
          tDesktop(currentLocale, 'dialog.restartNow'),
          tDesktop(currentLocale, 'dialog.later'),
        ],
        defaultId: 0,
        cancelId: 1,
      });
      if (res.response === 0) {
        await ctx.updater.installAndRestart();
      }
    } else if (snap.phase === 'shell-update-required' && snap.availableVersion) {
      const res = await showBox({
        type: 'info',
        title: tDesktop(currentLocale, 'dialog.shellUpdateTitle'),
        message: tDesktop(currentLocale, 'dialog.shellUpdateMessage', {
          version: snap.availableVersion,
        }),
        buttons: [
          tDesktop(currentLocale, 'dialog.downloadInstaller'),
          tDesktop(currentLocale, 'dialog.later'),
        ],
        defaultId: 0,
        cancelId: 1,
      });
      if (res.response === 0) {
        await ctx.updater.openReleasePage();
      }
    } else if (snap.phase === 'error') {
      await showBox({
        type: 'warning',
        title: tDesktop(currentLocale, 'dialog.updateErrorTitle'),
        message: tDesktop(currentLocale, 'dialog.updateErrorMessage', {
          error: snap.errorMessage ?? 'Unknown error',
        }),
      });
    }
  };

  function buildAppMenu(locale: SupportedLocale = currentLocale) {
    const t = (key: Parameters<typeof tDesktop>[1]) => tDesktop(locale, key);
    const isMac = process.platform === 'darwin';

    const updateMenuItem: Electron.MenuItemConstructorOptions =
      latestUpdateState.phase === 'ready-to-install' &&
      latestUpdateState.availableVersion
        ? {
            label: tDesktop(locale, 'menu.installUpdate', {
              version: latestUpdateState.availableVersion,
            }),
            click: () => {
              void ctx.updater.installAndRestart();
            },
          }
        : {
            label: t('menu.checkForUpdates'),
            click: () => {
              void handleManualUpdateCheck();
            },
          };

    const recentList =
      menuState.recentProjects && menuState.recentProjects.length > 0
        ? menuState.recentProjects
        : getRecentProjects();

    const recentSubmenu: Electron.MenuItemConstructorOptions[] =
      recentList.length > 0
        ? [
            ...recentList.slice(0, 10).map((entry) => ({
              label: `${entry.name} — ${entry.dirPath}`,
              click: () => {
                dispatchRendererCommand('file.openRecent', {
                  id: entry.id,
                  dirPath: entry.dirPath,
                });
              },
            })),
            { type: 'separator' as const },
            {
              label: t('menu.clearRecent'),
              click: () => {
                dispatchRendererCommand('file.clearRecent');
              },
            },
          ]
        : [
            {
              label: t('menu.noRecentProjects'),
              enabled: false,
            },
          ];

    const presetSubmenu: Electron.MenuItemConstructorOptions[] = [
      ...(menuState.devicePresets ?? []).map((preset) => ({
        label: `${preset.name} [${formatAspectRatio(preset.width, preset.height)}]`,
        type: 'radio' as const,
        checked: menuState.activeDevicePresetId === preset.id,
        click: () => {
          dispatchRendererCommand('view.selectDevicePreset', { id: preset.id });
        },
      })),
      ...((menuState.devicePresets?.length ?? 0) > 0
        ? [{ type: 'separator' as const }]
        : []),
      {
        label: t('menu.rotateOrientation'),
        click: () => dispatchRendererCommand('view.rotateOrientation'),
      },
      {
        label: t('menu.manageScreenSizes'),
        click: () => dispatchRendererCommand('app.openSettings', { tab: 'screens' }),
      },
    ];

    const template: Electron.MenuItemConstructorOptions[] = [
      ...(isMac
        ? [
            {
              label: app.name,
              submenu: [
                {
                  label: t('menu.about'),
                  click: () => showAboutDialog(),
                },
                updateMenuItem,
                { type: 'separator' as const },
                {
                  label: t('menu.settings'),
                  accelerator: 'Cmd+,',
                  click: () =>
                    dispatchRendererCommand('app.openSettings', { tab: 'general' }),
                },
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
            label: t('menu.newProject'),
            accelerator: 'CmdOrCtrl+N',
            click: () => dispatchRendererCommand('file.newProject'),
          },
          {
            label: t('menu.openProjectFolder'),
            accelerator: 'CmdOrCtrl+O',
            click: () => dispatchRendererCommand('file.openProjectFolder'),
          },
          {
            label: t('menu.openProjectFile'),
            click: () => dispatchRendererCommand('file.openProjectFile'),
          },
          {
            label: t('menu.openRecent'),
            submenu: recentSubmenu,
          },
          { type: 'separator' },
          {
            label: t('menu.save'),
            accelerator: 'CmdOrCtrl+S',
            click: () => dispatchRendererCommand('file.save'),
          },
          {
            label: t('menu.renameProject'),
            click: () => dispatchRendererCommand('file.renameProject'),
          },
          { type: 'separator' },
          {
            label: t('menu.syncUnity'),
            accelerator: 'CmdOrCtrl+Shift+U',
            click: () => dispatchRendererCommand('file.openUnitySync'),
          },
          {
            label: t('menu.importUnityPrefab'),
            click: () => dispatchRendererCommand('file.importUnityPrefab'),
          },
          {
            label: t('menu.exportProject'),
            accelerator: 'CmdOrCtrl+E',
            click: () => dispatchRendererCommand('file.openExport'),
          },
          {
            label: t('menu.exportImage'),
            accelerator: 'CmdOrCtrl+Shift+E',
            click: () => dispatchRendererCommand('file.openExportImage'),
          },
          { type: 'separator' },
          {
            label: t('menu.changeWorkspaceRoot'),
            click: () => dispatchRendererCommand('file.openWorkspaceRoot'),
          },
          {
            label: t('menu.revealProjectFolder'),
            click: () => {
              const targetDir = menuState.activeProjectDir;
              if (targetDir && fs.existsSync(targetDir)) {
                void shell.openPath(targetDir);
              } else {
                const win = ctx.getMainWindow() ?? undefined;
                const opts: Electron.MessageBoxOptions = {
                  type: 'info',
                  title: tDesktop(currentLocale, 'dialog.projectFolderNotFoundTitle'),
                  message: tDesktop(
                    currentLocale,
                    'dialog.projectFolderNotFoundMessage'
                  ),
                };
                void (win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts));
              }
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
          ...(isMac
            ? []
            : [
                { type: 'separator' as const },
                {
                  label: t('menu.settings'),
                  accelerator: 'Ctrl+,',
                  click: () =>
                    dispatchRendererCommand('app.openSettings', { tab: 'general' }),
                },
              ]),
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
              const win = ctx.getMainWindow();
              if (!win || win.isDestroyed()) return;
              void win.webContents
                .executeJavaScript('window.__uistudioHistory?.undo() === true')
                .then((handled) => {
                  if (!handled && !win.isDestroyed()) {
                    win.webContents.undo();
                  }
                })
                .catch(() => undefined);
            },
          },
          {
            label: t('menu.redo'),
            accelerator: isMac ? 'Cmd+Shift+Z' : 'Ctrl+Y',
            click: () => {
              const win = ctx.getMainWindow();
              if (!win || win.isDestroyed()) return;
              void win.webContents
                .executeJavaScript('window.__uistudioHistory?.redo() === true')
                .then((handled) => {
                  if (!handled && !win.isDestroyed()) {
                    win.webContents.redo();
                  }
                })
                .catch(() => undefined);
            },
          },
          { type: 'separator' },
          { role: 'cut', label: t('menu.cut') },
          { role: 'copy', label: t('menu.copy') },
          { role: 'paste', label: t('menu.paste') },
          { role: 'selectAll', label: t('menu.selectAll') },
          { type: 'separator' },
          {
            label: t('menu.duplicate'),
            accelerator: 'CmdOrCtrl+D',
            click: () => dispatchRendererCommand('edit.duplicate'),
          },
          {
            label: t('menu.deleteSelected'),
            click: () => dispatchRendererCommand('edit.deleteSelected'),
          },
          {
            label: t('menu.groupAsTemplate'),
            click: () => dispatchRendererCommand('edit.groupAsTemplate'),
          },
          { type: 'separator' },
          {
            label: t('menu.newFeature'),
            click: () => dispatchRendererCommand('edit.newFeature'),
          },
          {
            label: t('menu.newScreen'),
            click: () => dispatchRendererCommand('edit.newScreen'),
          },
          {
            label: t('menu.newPopup'),
            click: () => dispatchRendererCommand('edit.newPopup'),
          },
          { type: 'separator' },
          {
            label: t('menu.findInHierarchy'),
            accelerator: 'CmdOrCtrl+F',
            click: () => dispatchRendererCommand('edit.findInHierarchy'),
          },
        ],
      },
      {
        label: t('menu.view'),
        submenu: [
          {
            label: t('menu.modeDesign'),
            type: 'radio',
            checked: (menuState.mode ?? 'design') === 'design',
            accelerator: 'CmdOrCtrl+1',
            click: () => dispatchRendererCommand('view.setMode', { mode: 'design' }),
          },
          {
            label: t('menu.modeFlow'),
            type: 'radio',
            checked: menuState.mode === 'flow',
            accelerator: 'CmdOrCtrl+2',
            click: () => dispatchRendererCommand('view.setMode', { mode: 'flow' }),
          },
          {
            label: t('menu.modePlay'),
            type: 'radio',
            checked: menuState.mode === 'play',
            accelerator: 'CmdOrCtrl+3',
            click: () => dispatchRendererCommand('view.setMode', { mode: 'play' }),
          },
          { type: 'separator' },
          {
            label: t('menu.zoomIn'),
            accelerator: 'CmdOrCtrl+=',
            click: () => {
              const win = ctx.getMainWindow();
              if (!win || win.isDestroyed()) return;
              void win.webContents.executeJavaScript(
                'window.__uistudioViewport?.zoomIn()'
              );
            },
          },
          {
            label: t('menu.zoomOut'),
            accelerator: 'CmdOrCtrl+-',
            click: () => {
              const win = ctx.getMainWindow();
              if (!win || win.isDestroyed()) return;
              void win.webContents.executeJavaScript(
                'window.__uistudioViewport?.zoomOut()'
              );
            },
          },
          {
            label: t('menu.resetZoom'),
            accelerator: 'CmdOrCtrl+0',
            click: () => {
              const win = ctx.getMainWindow();
              if (!win || win.isDestroyed()) return;
              void win.webContents.executeJavaScript(
                'window.__uistudioViewport?.zoomTo100()'
              );
            },
          },
          {
            label: t('menu.zoomToFit'),
            click: () => {
              const win = ctx.getMainWindow();
              if (!win || win.isDestroyed()) return;
              void win.webContents.executeJavaScript(
                'window.__uistudioViewport?.fitToViewport()'
              );
            },
          },
          {
            label: t('menu.zoomToSelection'),
            click: () => {
              const win = ctx.getMainWindow();
              if (!win || win.isDestroyed()) return;
              void win.webContents.executeJavaScript(
                'window.__uistudioViewport?.zoomToSelection()'
              );
            },
          },
          { type: 'separator' },
          {
            label: t('menu.showAnchors'),
            type: 'checkbox',
            checked: menuState.showAnchors !== false,
            click: () => dispatchRendererCommand('view.toggleAnchors'),
          },
          {
            label: t('menu.showGrid'),
            type: 'checkbox',
            checked: menuState.showGrid !== false,
            click: () => dispatchRendererCommand('view.toggleGrid'),
          },
          {
            label: t('menu.showComments'),
            type: 'checkbox',
            checked: menuState.showComments !== false,
            click: () => dispatchRendererCommand('view.toggleComments'),
          },
          {
            label: t('menu.advancedMode'),
            type: 'checkbox',
            checked: Boolean(menuState.advancedMode),
            click: () => dispatchRendererCommand('view.toggleAdvancedMode'),
          },
          { type: 'separator' },
          {
            label: t('menu.screenSize'),
            submenu: presetSubmenu,
          },
          { type: 'separator' },
          { role: 'reload', label: t('menu.reload') },
          { role: 'forceReload', label: t('menu.forceReload') },
          { role: 'toggleDevTools', label: t('menu.toggleDevTools') },
          { type: 'separator' },
          { role: 'togglefullscreen', label: t('menu.toggleFullscreen') },
        ],
      },
      {
        label: t('menu.window'),
        submenu: [
          {
            label: t('menu.showLeftSidebar'),
            type: 'checkbox',
            checked: menuState.showLeftSidebar !== false,
            accelerator: 'CmdOrCtrl+B',
            click: () => dispatchRendererCommand('window.toggleLeftSidebar'),
          },
          {
            label: t('menu.showRightInspector'),
            type: 'checkbox',
            checked: menuState.showRightInspector !== false,
            accelerator: 'CmdOrCtrl+\\',
            click: () => dispatchRendererCommand('window.toggleRightInspector'),
          },
          { type: 'separator' },
          {
            label: t('menu.sidebarPanel'),
            submenu: [
              {
                label: t('menu.tabFeatures'),
                type: 'radio',
                checked: (menuState.leftTab ?? 'features') === 'features',
                click: () =>
                  dispatchRendererCommand('window.setLeftTab', { tab: 'features' }),
              },
              {
                label: t('menu.tabHierarchy'),
                type: 'radio',
                checked: menuState.leftTab === 'hierarchy',
                click: () =>
                  dispatchRendererCommand('window.setLeftTab', { tab: 'hierarchy' }),
              },
              {
                label: t('menu.tabAssets'),
                type: 'radio',
                checked: menuState.leftTab === 'assets',
                click: () =>
                  dispatchRendererCommand('window.setLeftTab', { tab: 'assets' }),
              },
              {
                label: t('menu.tabComments'),
                type: 'radio',
                checked: menuState.leftTab === 'comments',
                click: () =>
                  dispatchRendererCommand('window.setLeftTab', { tab: 'comments' }),
              },
            ],
          },
          {
            label: t('menu.resetPanelLayout'),
            click: () => dispatchRendererCommand('window.resetPanelLayout'),
          },
          { type: 'separator' },
          { role: 'minimize', label: t('menu.minimize') },
          {
            label: t('menu.maximize'),
            click: () => {
              const win = ctx.getMainWindow();
              if (!win || win.isDestroyed()) return;
              if (win.isMaximized()) win.unmaximize();
              else win.maximize();
            },
          },
          {
            label: t('menu.alwaysOnTop'),
            type: 'checkbox',
            checked: alwaysOnTop,
            click: () => {
              const win = ctx.getMainWindow();
              if (!win || win.isDestroyed()) return;
              alwaysOnTop = !alwaysOnTop;
              win.setAlwaysOnTop(alwaysOnTop);
              buildAppMenu(currentLocale);
            },
          },
          { type: 'separator' },
          { role: 'close', label: t('menu.close') },
        ],
      },
      {
        label: t('menu.help'),
        submenu: [
          {
            label: t('menu.keyboardShortcuts'),
            accelerator: 'CmdOrCtrl+/',
            click: () => dispatchRendererCommand('help.openShortcuts'),
          },
          {
            label: t('menu.openCliDocs'),
            click: () => {
              if (fs.existsSync(ctx.cliDocPath)) {
                void shell.openPath(ctx.cliDocPath);
              } else {
                void dialog.showMessageBox({
                  type: 'info',
                  title: tDesktop(currentLocale, 'dialog.cliDocNotFoundTitle'),
                  message: tDesktop(
                    currentLocale,
                    'dialog.cliDocNotFoundMessage',
                    { cliDocPath: ctx.cliDocPath }
                  ),
                });
              }
            },
          },
          {
            label: t('menu.installAgentPlugins'),
            click: () => {
              const win = ctx.getMainWindow();
              if (!win || win.isDestroyed()) return;
              if (!win.isVisible()) win.show();
              win.focus();
              void win.webContents.executeJavaScript(
                'window.__uistudioModals?.openAgentPlugins()'
              );
            },
          },
          {
            label: t('menu.openInBrowser'),
            click: () => {
              void shell.openExternal(activeUrl);
            },
          },
          { type: 'separator' },
          {
            label: tDesktop(locale, 'menu.whatsNew', {
              version: ctx.effectiveVersion,
            }),
            click: () => {
              const win = ctx.getMainWindow();
              if (!win || win.isDestroyed()) return;
              if (!win.isVisible()) win.show();
              win.focus();
              void win.webContents.executeJavaScript(
                'window.__uistudioModals?.openWhatsNew()'
              );
            },
          },
          updateMenuItem,
          { type: 'separator' },
          {
            label: t('menu.about'),
            click: () => showAboutDialog(),
          },
          {
            label: tDesktop(locale, 'menu.versionLabel', {
              version: ctx.effectiveVersion,
            }),
            enabled: false,
          },
        ],
      },
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  }

  function applyDesktopLocale(
    nextLocale: SupportedLocale,
    notifyRenderer = false
  ) {
    currentLocale = normalizeLocale(nextLocale);
    buildAppMenu(currentLocale);
    void saveWorkspaceLocale(currentLocale).catch(() => undefined);
    const win = ctx.getMainWindow();
    if (notifyRenderer && win && !win.isDestroyed()) {
      void win.webContents.executeJavaScript(
        `window.__uistudioI18n?.setLocale(${JSON.stringify(currentLocale)})`
      );
    }
  }

  const unsubscribeUpdater = ctx.updater.subscribe((snap) => {
    const prevPhase = latestUpdateState.phase;
    const prevAvail = latestUpdateState.availableVersion;
    latestUpdateState = snap;
    if (prevPhase !== snap.phase || prevAvail !== snap.availableVersion) {
      buildAppMenu(currentLocale);
    }
  });

  // Cleanly re-register runtime IPC handlers (safe if runtime reloads after rollback)
  ipcMain.removeHandler('uistudio:pick-folder');
  ipcMain.handle(
    'uistudio:pick-folder',
    async (
      _event,
      defaultPath?: string,
      title?: string
    ): Promise<string | null> => {
      const win =
        ctx.getMainWindow() ?? BrowserWindow.getFocusedWindow() ?? undefined;
      const opts: Electron.OpenDialogOptions = {
        title: title || tDesktop(currentLocale, 'dialog.selectFolder'),
        properties: ['openDirectory', 'createDirectory'],
      };
      if (defaultPath) {
        const resolvedDefault = resolveLocalPlatformPath(defaultPath);
        if (resolvedDefault.ok && fs.existsSync(resolvedDefault.resolved)) {
          opts.defaultPath = resolvedDefault.resolved;
        }
      }
      const result = win
        ? await dialog.showOpenDialog(win, opts)
        : await dialog.showOpenDialog(opts);
      if (result.canceled || result.filePaths.length === 0) return null;
      return result.filePaths[0];
    }
  );

  ipcMain.removeHandler('uistudio:pick-file');
  ipcMain.handle(
    'uistudio:pick-file',
    async (
      _event,
      options?: {
        defaultPath?: string;
        title?: string;
        filters?: Array<{ name: string; extensions: string[] }>;
        allowDirectories?: boolean;
      }
    ): Promise<string | null> => {
      const win =
        ctx.getMainWindow() ?? BrowserWindow.getFocusedWindow() ?? undefined;
      const properties: Electron.OpenDialogOptions['properties'] = ['openFile'];
      if (options?.allowDirectories) {
        properties.push('openDirectory');
      }
      const opts: Electron.OpenDialogOptions = {
        title: options?.title || tDesktop(currentLocale, 'dialog.selectFolder'),
        properties,
        ...(options?.filters && options.filters.length > 0
          ? { filters: options.filters }
          : {}),
      };
      if (options?.defaultPath) {
        const resolvedDefault = resolveLocalPlatformPath(options.defaultPath);
        if (resolvedDefault.ok && fs.existsSync(resolvedDefault.resolved)) {
          opts.defaultPath = resolvedDefault.resolved;
        } else if (
          process.platform === 'darwin' &&
          options.defaultPath.startsWith('/Applications/') &&
          fs.existsSync('/Applications')
        ) {
          opts.defaultPath = '/Applications';
        }
      }
      const result = win
        ? await dialog.showOpenDialog(win, opts)
        : await dialog.showOpenDialog(opts);
      if (result.canceled || result.filePaths.length === 0) return null;
      return result.filePaths[0];
    }
  );

  ipcMain.removeHandler('uistudio:set-locale');
  ipcMain.handle('uistudio:set-locale', async (_event, nextLocale: string) => {
    applyDesktopLocale(normalizeLocale(nextLocale), false);
  });

  ipcMain.removeHandler('uistudio:write-clipboard');
  ipcMain.handle('uistudio:write-clipboard', async (_event, text: string) => {
    if (typeof text === 'string') {
      clipboard.writeText(text);
      return true;
    }
    return false;
  });

  ipcMain.removeHandler('uistudio:reveal-path');
  ipcMain.handle('uistudio:reveal-path', async (_event, targetPath: string) => {
    if (typeof targetPath !== 'string' || !targetPath.trim()) return false;
    const resolved = resolveLocalPlatformPath(targetPath);
    if (!resolved.ok || !fs.existsSync(resolved.resolved)) return false;
    try {
      const stat = fs.statSync(resolved.resolved);
      if (stat.isDirectory()) {
        const errMsg = await shell.openPath(resolved.resolved);
        return !errMsg;
      }
      shell.showItemInFolder(resolved.resolved);
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.removeHandler('uistudio:sync-menu-state');
  ipcMain.handle(
    'uistudio:sync-menu-state',
    async (_event, nextState?: DesktopMenuSyncState) => {
      if (!nextState || typeof nextState !== 'object') return;
      menuState = {
        ...menuState,
        ...nextState,
      };
      const sig = JSON.stringify(menuState);
      if (sig !== lastMenuSignature) {
        lastMenuSignature = sig;
        buildAppMenu(currentLocale);
      }
    }
  );

  ipcMain.removeHandler('uistudio:toggle-always-on-top');
  ipcMain.handle('uistudio:toggle-always-on-top', async () => {
    const win = ctx.getMainWindow();
    if (!win || win.isDestroyed()) return alwaysOnTop;
    alwaysOnTop = !alwaysOnTop;
    win.setAlwaysOnTop(alwaysOnTop);
    buildAppMenu(currentLocale);
    return alwaysOnTop;
  });

  buildAppMenu(currentLocale);

  if (!fs.existsSync(path.join(ctx.webDistDir, 'index.html'))) {
    throw new Error(
      tDesktop(currentLocale, 'dialog.buildRequiredMessage', {
        webDistDir: ctx.webDistDir,
      })
    );
  }

  // Derive agent plugin & CLI paths (with fallback for older immutable Desktop shells v1.3.1–v1.4.0)
  const resolvedAgentPluginDir =
    ctx.bundledAgentPluginDir ??
    [
      path.resolve(ctx.webDistDir, '..', 'agent-plugin'),
      path.resolve(ctx.bundledUnityPackageDir, '..', 'agent-plugin'),
      path.join(ctx.studioRoot, 'plugins', 'unity-ui-studio'),
    ].find((candidate) =>
      fs.existsSync(path.join(candidate, 'plugin.json'))
    );
  const resolvedCliLauncherPath =
    ctx.cliLauncherPath ??
    (ctx.isPackaged
      ? process.platform === 'darwin'
        ? path.resolve(path.dirname(process.execPath), '..', 'uistudio')
        : path.join(path.dirname(process.execPath), 'uistudio.cmd')
      : path.join(ctx.studioRoot, 'packages', 'cli', 'dist', 'cli.js'));

  let deferredMaintenanceTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleDeferredMaintenance = () => {
    if (deferredMaintenanceTimer) return;
    deferredMaintenanceTimer = setTimeout(() => {
      deferredMaintenanceTimer = null;
      // Proactively refresh the UPM cache if the user already has one
      void syncStagedUnityPackageIfPresent(ctx.bundledUnityPackageDir);
      // Proactively refresh any AI agent plugin/skills the user has ALREADY installed
      if (resolvedAgentPluginDir) {
        void syncInstalledAgentPluginsIfPresent({
          pluginSourceDir: resolvedAgentPluginDir,
          cliLauncherPath: resolvedCliLauncherPath,
        }).catch(() => {
          // Non-fatal: user can also trigger manually from the AI Agents modal
        });
      }
    }, 1500);
  };

  async function ensureBackendRunning(): Promise<string> {
    if (await isBridgeAlreadyHealthy(ctx.bridgePort)) {
      if (await isViteDevHealthy()) {
        return 'http://127.0.0.1:5173';
      }
      return `http://127.0.0.1:${ctx.bridgePort}`;
    }

    const defaultUnityProjectPath = detectLocalUnityProject(
      ctx.isPackaged ? process.cwd() : ctx.studioRoot
    );

    const stagedManifestPath = path.resolve(ctx.webDistDir, '..', 'manifest.json');
    let releaseNotes: string | null = null;
    try {
      if (fs.existsSync(stagedManifestPath)) {
        const parsed = JSON.parse(
          fs.readFileSync(stagedManifestPath, 'utf8')
        ) as { releaseNotes?: string };
        if (
          typeof parsed.releaseNotes === 'string' &&
          parsed.releaseNotes.trim().length > 0
        ) {
          releaseNotes = parsed.releaseNotes.trim();
        }
      }
    } catch {
      // ignore unreadable manifest
    }

    const { server, getProjectsRoot, backupManager } = createBridgeServer({
      port: ctx.bridgePort,
      defaultUnityProjectPath,
      webDistDir: ctx.webDistDir,
      bundledUnityPackageDir: ctx.bundledUnityPackageDir,
      bundledAgentPluginDir: resolvedAgentPluginDir,
      cliLauncherPath: resolvedCliLauncherPath,
      customCapturePageFactory: electronRenderPool.createFactory(),
      appReleaseInfo: {
        currentVersion: ctx.effectiveVersion,
        bundledVersion: ctx.bundledVersion,
        isStagedUpdate: ctx.effectiveVersion !== ctx.bundledVersion,
        releaseNotes,
        releaseUrl: `https://github.com/LeGustaVinho/unity-ui-studio/releases/tag/v${ctx.effectiveVersion}`,
      },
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
      server.listen(ctx.bridgePort, '127.0.0.1');
    });

    ownedServer = server;
    ownedBackupManager = backupManager;
    ctx.registerServerHandle(server);
    return `http://127.0.0.1:${ctx.bridgePort}`;
  }

  const attachNativeTextContextMenu = (win: BrowserWindow) => {
    win.webContents.on('context-menu', (_event, params) => {
      const hasSelection = Boolean(params.selectionText?.trim());
      if (!params.isEditable && !hasSelection) return;

      const template: Electron.MenuItemConstructorOptions[] = [];

      if (params.isEditable) {
        if (params.dictionarySuggestions && params.dictionarySuggestions.length > 0) {
          for (const suggestion of params.dictionarySuggestions.slice(0, 5)) {
            template.push({
              label: suggestion,
              click: () => win.webContents.replaceMisspelling(suggestion),
            });
          }
          template.push({ type: 'separator' });
        }
        template.push(
          {
            label: tDesktop(currentLocale, 'menu.undo'),
            role: 'undo',
            enabled: params.editFlags.canUndo,
          },
          {
            label: tDesktop(currentLocale, 'menu.redo'),
            role: 'redo',
            enabled: params.editFlags.canRedo,
          },
          { type: 'separator' },
          {
            label: tDesktop(currentLocale, 'menu.cut'),
            role: 'cut',
            enabled: params.editFlags.canCut,
          },
          {
            label: tDesktop(currentLocale, 'menu.copy'),
            role: 'copy',
            enabled: params.editFlags.canCopy,
          },
          {
            label: tDesktop(currentLocale, 'menu.paste'),
            role: 'paste',
            enabled: params.editFlags.canPaste,
          },
          {
            label: tDesktop(currentLocale, 'menu.pasteAsPlainText'),
            role: 'pasteAndMatchStyle',
            enabled: params.editFlags.canPaste,
          },
          { type: 'separator' },
          {
            label: tDesktop(currentLocale, 'menu.selectAll'),
            role: 'selectAll',
            enabled: params.editFlags.canSelectAll,
          }
        );
      } else if (hasSelection) {
        template.push({
          label: tDesktop(currentLocale, 'menu.copy'),
          role: 'copy',
          enabled: params.editFlags.canCopy,
        });
      }

      if (template.length > 0) {
        Menu.buildFromTemplate(template).popup({ window: win });
      }
    });
  };

  activeUrl = await ensureBackendRunning();
  const initialWindow = ctx.createMainWindow(activeUrl, () => {
    ctx.markBootHealthy();
    scheduleDeferredMaintenance();
  });
  attachNativeTextContextMenu(initialWindow);

  return {
    handleActivate: () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        const reopened = ctx.createMainWindow(activeUrl);
        attachNativeTextContextMenu(reopened);
      }
    },
    shutdown: async () => {
      if (deferredMaintenanceTimer) {
        clearTimeout(deferredMaintenanceTimer);
        deferredMaintenanceTimer = null;
      }
      unsubscribeUpdater();
      electronRenderPool.dispose();
      if (ownedBackupManager) {
        const bm = ownedBackupManager;
        ownedBackupManager = null;
        await bm.dispose(1500).catch(() => undefined);
      }
      if (ownedServer) {
        const srv = ownedServer;
        ownedServer = null;
        ctx.registerServerHandle(null);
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
    },
  };
}
