const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desk', {
  server: () => ipcRenderer.invoke('desk:server'),
  deviceKey: legacyKey => ipcRenderer.invoke('desk:device-key', legacyKey),
  theme: scheme => ipcRenderer.invoke('desk:theme', scheme),
  displays: () => ipcRenderer.invoke('desk:displays'),
  prepare: options => ipcRenderer.invoke('desk:prepare', options),
  activate: id => ipcRenderer.invoke('desk:activate', id),
  revoke: (id, permissions) => ipcRenderer.invoke('desk:revoke', id, permissions),
  stop: () => ipcRenderer.send('desk:stop'),
  input: (id, event) => ipcRenderer.send('desk:input', id, event),
  copy: value => ipcRenderer.invoke('desk:copy', value),
  openFileSink: name => ipcRenderer.invoke('desk:file-open', name),
  writeFileSink: (id, bytes) => ipcRenderer.invoke('desk:file-write', id, bytes),
  closeFileSink: (id, complete) => ipcRenderer.invoke('desk:file-close', id, complete),
  onStop: callback => ipcRenderer.on('desk:stopped', () => callback()),
  onSharing: callback => ipcRenderer.on('desk:sharing', (_event, label) => callback(label))
});
