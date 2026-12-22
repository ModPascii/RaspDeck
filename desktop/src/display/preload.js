// Bridge between the hidden capture page and the main process.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('raspdeckDisplay', {
  send: (msg) => ipcRenderer.send('display:page', msg),
  onSignal: (fn) => ipcRenderer.on('display:signal', (_e, data) => fn(data)),
});
