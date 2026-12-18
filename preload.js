'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('studyDesktop', {
  platform: process.platform,
  readSync: (name) => ipcRenderer.sendSync('data:readSync', name),
  writeSync: (name, json, updatedAt) => ipcRenderer.sendSync('data:writeSync', name, json, updatedAt),
  write: (name, json, updatedAt) => ipcRenderer.invoke('data:write', name, json, updatedAt),
  ack: (name, updatedAt) => ipcRenderer.invoke('data:ack', name, updatedAt),
  peek: () => ipcRenderer.invoke('data:peek'),
  stats: (names) => ipcRenderer.invoke('lib:stats', names),
  archive: (name) => ipcRenderer.invoke('lib:archive', name),
  saveFile: (buf, name) => ipcRenderer.invoke('file:save', buf, name),
  deleteFile: (id) => ipcRenderer.invoke('file:delete', id),
  info: () => ipcRenderer.invoke('app:info'),
  reveal: () => ipcRenderer.invoke('app:reveal'),
  chooseFolder: () => ipcRenderer.invoke('app:chooseFolder'),
  onExternal: (cb) => ipcRenderer.on('external', (_e, name, json, note) => cb(name, json, note)),
  onNotice: (cb) => ipcRenderer.on('notice', (_e, msg) => cb(msg)),
  setup: (mode) => ipcRenderer.invoke('setup:choose', mode),
  setupInfo: () => ipcRenderer.invoke('setup:info')
});
