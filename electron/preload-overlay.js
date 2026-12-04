const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('gx', {
  capture: () => ipcRenderer.invoke('capture'),
  hide: () => ipcRenderer.invoke('overlay-hide')
});
