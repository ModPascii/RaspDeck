// Bridge between the pages and the main process. Runs sandboxed with context isolation.
const { contextBridge, ipcRenderer } = require('electron');

// Used by the editor served from the deck (http://<deck>/editor/).
contextBridge.exposeInMainWorld('raspdeckDesktop', {
  isDesktop: true,
  computerName: ipcRenderer.sendSync('sys:computerName'),
  platform: process.platform,
  getToken: () => ipcRenderer.invoke('token:get'),
  saveToken: (deckId, token) => ipcRenderer.invoke('token:save', deckId, token),
  pickFile: () => ipcRenderer.invoke('dialog:pickFile'),
  disconnect: () => ipcRenderer.invoke('deck:disconnect'),
  displayStatus: () => ipcRenderer.invoke('display:status'),
  displayInstall: () => ipcRenderer.invoke('display:install'),
  displayUninstall: () => ipcRenderer.invoke('display:uninstall'),
});

// Only the local start page (file://) may discover and switch decks.
if (location.protocol === 'file:') {
  contextBridge.exposeInMainWorld('raspdeckStart', {
    state: () => ipcRenderer.invoke('start:state'),
    discover: () => ipcRenderer.invoke('start:discover'),
    connect: (address) => ipcRenderer.invoke('start:connect', address),
    forget: (id) => ipcRenderer.invoke('start:forget', id),
    setAutostart: (on) => ipcRenderer.invoke('start:autostart', on),
    checkUpdates: () => ipcRenderer.invoke('start:checkUpdates'),
    onUpdate: (fn) => ipcRenderer.on('update:status', (_e, s) => fn(s)),
  });
}
