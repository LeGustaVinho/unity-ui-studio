const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('uistudioDesktop', {
  isDesktop: true,
  platform: process.platform,
  pickFolder: (defaultPath, title) =>
    ipcRenderer.invoke('uistudio:pick-folder', defaultPath, title),
  setLocale: (locale) => ipcRenderer.invoke('uistudio:set-locale', locale),
  writeClipboard: (text) =>
    ipcRenderer.invoke('uistudio:write-clipboard', text),
});
