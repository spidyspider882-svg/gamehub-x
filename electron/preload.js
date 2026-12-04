const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('gx', {
  pickFile: kind => ipcRenderer.invoke('pick-file', kind),
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  capture: () => ipcRenderer.invoke('capture'),
  toggleOverlay: () => ipcRenderer.invoke('overlay-toggle'),
  checkUpdate: () => ipcRenderer.invoke('upd-check'),
  downloadUpdate: () => ipcRenderer.invoke('upd-download'),
  installUpdate: () => ipcRenderer.invoke('upd-install'),
  setAutoUpdate: on => ipcRenderer.invoke('upd-auto', on),
  onUpdate: cb => ipcRenderer.on('upd', (_e, u) => cb(u))
});
