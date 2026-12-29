// What the Madar site can use when it runs inside the desktop program
const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('madarDesktop', {
  task: (t) => ipcRenderer.send('task', { id: t.id, head: t.head, title: t.title, due: t.due }),
  onHush: (cb) => { ipcRenderer.on('hush', () => cb()) },
})
ipcRenderer.on('open-task', (_e, id) => { location.hash = `#/tasks?t=${encodeURIComponent(id)}` })
