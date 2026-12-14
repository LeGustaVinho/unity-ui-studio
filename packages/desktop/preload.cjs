const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('uistudioDesktop', {
  isDesktop: true,
  platform: process.platform,
  pickFolder: (defaultPath, title) =>
    ipcRenderer.invoke('uistudio:pick-folder', defaultPath, title),
  pickFile: (options) =>
    ipcRenderer.invoke('uistudio:pick-file', options),
  setLocale: (locale) => ipcRenderer.invoke('uistudio:set-locale', locale),
  writeClipboard: (text) =>
    ipcRenderer.invoke('uistudio:write-clipboard', text),
  revealPath: (targetPath) =>
    ipcRenderer.invoke('uistudio:reveal-path', targetPath),
  syncMenuState: (state) =>
    ipcRenderer.invoke('uistudio:sync-menu-state', state),
  toggleAlwaysOnTop: () =>
    ipcRenderer.invoke('uistudio:toggle-always-on-top'),
  getUpdateState: () => ipcRenderer.invoke('uistudio:updater:get-state'),
  checkForUpdates: () => ipcRenderer.invoke('uistudio:updater:check'),
  downloadUpdate: () => ipcRenderer.invoke('uistudio:updater:download'),
  installAndRestart: () =>
    ipcRenderer.invoke('uistudio:updater:install-and-restart'),
  openReleasePage: (url) =>
    ipcRenderer.invoke('uistudio:updater:open-release-page', url),
  dismissRollbackNotice: () =>
    ipcRenderer.invoke('uistudio:updater:dismiss-rollback'),
  onUpdateStatus: (callback) => {
    if (typeof callback !== 'function') {
      return () => undefined;
    }
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('uistudio:updater:status', listener);
    return () => {
      ipcRenderer.removeListener('uistudio:updater:status', listener);
    };
  },
});
