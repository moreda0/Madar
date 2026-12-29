const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('layer', {
  onRun: (cb) => { ipcRenderer.on('run', (_e, d) => cb(d)) },
  onMouse: (cb) => { ipcRenderer.on('mouse', (_e, p) => cb(p)) },
  hit: (on) => ipcRenderer.send('overlay-hit', on),
  click: () => ipcRenderer.send('overlay-click'),
  done: () => ipcRenderer.send('overlay-done'),
})
