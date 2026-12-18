'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('studyDesktop', {
  platform: process.platform,
  readSync: () => ipcRenderer.sendSync('data:readSync'),
  writeSync: (json, updatedAt) => ipcRenderer.sendSync('data:writeSync', json, updatedAt),
  read: () => ipcRenderer.invoke('data:read'),
  write: (json, updatedAt) => ipcRenderer.invoke('data:write', json, updatedAt),
  ack: (updatedAt) => ipcRenderer.invoke('data:ack', updatedAt),
  peek: () => ipcRenderer.invoke('data:peek'),
  saveFile: (buf, name) => ipcRenderer.invoke('file:save', buf, name),
  deleteFile: (id) => ipcRenderer.invoke('file:delete', id),
  info: () => ipcRenderer.invoke('app:info'),
  reveal: () => ipcRenderer.invoke('app:reveal'),
  chooseFolder: () => ipcRenderer.invoke('app:chooseFolder'),
  onExternal: (cb) => ipcRenderer.on('external', (_e, json, note) => cb(json, note)),
  onNotice: (cb) => ipcRenderer.on('notice', (_e, msg) => cb(msg)),
  setup: (mode) => ipcRenderer.invoke('setup:choose', mode),
  setupInfo: () => ipcRenderer.invoke('setup:info')
});
