// Puente seguro entre la interfaz y el sistema (contextIsolation activado).
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('zinarixHost', {
  info: () => ipcRenderer.invoke('app:info'),
  saveFile: (opts) => ipcRenderer.invoke('file:save', opts),
  openFile: (opts) => ipcRenderer.invoke('file:open', opts),
  recent: () => ipcRenderer.invoke('file:recent'),
  readLicense: (name) => ipcRenderer.invoke('file:readLicense', name),
  setFullscreen: (on) => ipcRenderer.invoke('win:fullscreen', on),
  showItem: (p) => ipcRenderer.invoke('win:showItem', p),
  selftestDone: (report) => ipcRenderer.invoke('selftest:done', report)
});
