// Bridge between the web app and the computer (apps/client/src/lib/native.ts): printing and the
// OS key store that protects the local vault key (SPEC §10.1).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mdmarketNative', {
  platform: 'electron',
  printRaw: (target, data) => ipcRenderer.invoke('printer:raw', target, data),
  listSystemPrinters: () => ipcRenderer.invoke('printer:list'),
  protectKey: (key) => ipcRenderer.invoke('vault:protect', key),
  unprotectKey: (wrapped) => ipcRenderer.invoke('vault:unprotect', wrapped),
});
