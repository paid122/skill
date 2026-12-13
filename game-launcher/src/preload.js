'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('launcher', {
  state: () => ipcRenderer.invoke('state'),
  onState: (cb) => ipcRenderer.on('state', (_e, s) => cb(s)),
  set: (patch) => ipcRenderer.invoke('settings', patch),
  pick: (kind) => ipcRenderer.invoke('pick', kind),
  action: (id) => ipcRenderer.invoke('action', id),
  checks: () => ipcRenderer.invoke('checks'),
  problem: (id) => ipcRenderer.invoke('problem', id),
  devices: (d) => ipcRenderer.send('devices', d),
});
