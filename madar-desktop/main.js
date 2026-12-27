// Madar on the desktop: the live site in its own window (it lives in the tray), plus a clear layer
// above every program where a new task runs in. The site itself signs in, syncs and plays the sound.
const { app, BrowserWindow, Menu, Tray, ipcMain, nativeImage, powerMonitor, screen, session, shell } = require('electron')
const fs = require('fs'), path = require('path')

const SITE = (!app.isPackaged && process.env.MADAR_URL) || 'https://moreda0.github.io/Madar/'
const ICON = path.join(__dirname, 'icon.png')
const SHOW_MS = 12000, STRIP = 704, QUIET_MS = 60 * 60e3

if (!app.requestSingleInstanceLock()) app.quit()
app.setAppUserModelId('app.madar.desktop')
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required') // it has to ring while hidden

let win, tray, overlay, quitting = false, quietUntil = 0, quietTimer
const waiting = []
const ours = (url) => { try { const u = new URL(url), s = new URL(SITE); return u.protocol === s.protocol && u.host === s.host && u.pathname.startsWith(s.pathname) } catch { return false } }
const text = (v, max) => String(v ?? '').slice(0, max)

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json')
const settings = () => { try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) } catch { return {} } }
const save = (p) => fs.writeFileSync(settingsFile(), JSON.stringify({ ...settings(), ...p }))
function startWithWindows(on) {
  save({ autostart: on })
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: on, args: ['--hidden'] })
}

function openMadar(taskId) {
  if (taskId) win.webContents.send('open-task', taskId)
  if (win.isMinimized()) win.restore()
  win.show(); win.focus()
}

function makeWindow() {
  win = new BrowserWindow({
    width: 1200, height: 800, minWidth: 380, show: !process.argv.includes('--hidden'), title: 'مدار', icon: ICON, backgroundColor: '#F8F2FB', autoHideMenuBar: true,
    // hidden in the tray it must keep syncing, or new tasks would arrive late
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
  })
  const load = () => win.loadURL(SITE).catch(() => {})
  win.webContents.on('did-fail-load', (_e, code, _d, _u, main) => { if (main && code !== -3) setTimeout(load, 15000) }) // no network yet at startup
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:/.test(url)) shell.openExternal(url); return { action: 'deny' } })
  win.webContents.on('will-navigate', (e, url) => { if (!ours(url)) { e.preventDefault(); if (/^https:/.test(url)) shell.openExternal(url) } })
  win.on('close', (e) => { if (!quitting) { e.preventDefault(); win.hide() } })
  load()
}

const quiet = () => Date.now() < quietUntil
function setQuiet(on) {
  clearTimeout(quietTimer)
  quietUntil = on ? Date.now() + QUIET_MS : 0
  win.webContents.setAudioMuted(on)
  if (on) { overlay?.destroy(); quietTimer = setTimeout(() => setQuiet(false), QUIET_MS) }
  else next()
  menu()
}

function menu() {
  tray.setToolTip(quiet() ? 'مدار (ساكت دلوقتي)' : 'مدار')
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'افتح مدار', click: () => openMadar() },
    { label: 'سكوت لمدة ساعة (اجتماع)', type: 'checkbox', checked: quiet(), click: (i) => setQuiet(i.checked) },
    { label: 'جرّب المهمة اللي بتجري', click: () => add({ head: 'دي تجربة', title: 'كده هتوصلك المهمة الجديدة' }) },
    { type: 'separator' },
    { label: 'يفتح مع ويندوز', type: 'checkbox', checked: settings().autostart !== false, click: (i) => startWithWindows(i.checked) },
    { label: 'اقفل البرنامج', click: () => { quitting = true; app.quit() } },
  ]))
}

/* ---------- the running task ---------- */

function add(t) {
  waiting.push({ id: text(t.id, 80), head: text(t.head, 90), title: text(t.title, 140), due: text(t.due, 60) })
  next()
}

function next() {
  if (overlay || quiet() || !waiting.length) return
  const t = waiting.length > 2 ? { head: 'مهام جديدة ليك!', title: `عندك ${waiting.length} مهام جديدة` } : waiting[0]
  waiting.splice(0, waiting.length > 2 ? waiting.length : 1)
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea, h = Math.min(STRIP, area.height)
  const o = overlay = new BrowserWindow({
    x: area.x, y: area.y + area.height - h, width: area.width, height: h, show: false,
    transparent: true, frame: false, hasShadow: false, resizable: false, movable: false, skipTaskbar: true,
    focusable: false, // never takes the keyboard from what the person is typing in
    webPreferences: { preload: path.join(__dirname, 'overlay-preload.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false },
  })
  o.task = t
  o.setAlwaysOnTop(true, 'screen-saver')
  o.setIgnoreMouseEvents(true) // clicks go to the program underneath, except on the character (overlay-hit)
  const mouse = setInterval(() => { const p = screen.getCursorScreenPoint(), b = o.getBounds(); o.webContents.send('mouse', { x: p.x - b.x, y: p.y - b.y }) }, 50)
  o.webContents.once('did-finish-load', () => { o.showInactive(); o.webContents.send('run', { task: t, wait: SHOW_MS }) })
  const giveUp = setTimeout(() => o.destroy(), SHOW_MS + 15000)
  o.on('closed', () => { clearTimeout(giveUp); clearInterval(mouse); if (overlay === o) overlay = null; next() })
  o.loadFile(path.join(__dirname, 'overlay.html'))
}

const fromOverlay = (e) => overlay && e.sender === overlay.webContents
ipcMain.on('overlay-hit', (e, on) => { if (fromOverlay(e)) overlay.setIgnoreMouseEvents(!on) })
ipcMain.on('overlay-done', (e) => { if (fromOverlay(e)) overlay.destroy() })
ipcMain.on('overlay-click', (e) => { if (fromOverlay(e)) { overlay.setIgnoreMouseEvents(true); win.webContents.send('hush'); openMadar(overlay.task.id) } })
ipcMain.on('task', (e, t) => { if (e.sender === win.webContents && ours(e.senderFrame?.url) && t && typeof t === 'object') add(t) })

/* ---------- start ---------- */

app.on('second-instance', () => win && openMadar())
app.on('before-quit', () => { quitting = true })
app.on('window-all-closed', () => {})
app.whenReady().then(() => {
  const ALLOWED = ['media', 'notifications', 'geolocation', 'clipboard-sanitized-write', 'fullscreen']
  session.defaultSession.setPermissionRequestHandler((wc, what, ok, d) => ok(ALLOWED.includes(what) && ours(d.requestingUrl || wc.getURL())))
  if (settings().autostart === undefined) startWithWindows(true)
  makeWindow()
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }))
  tray.on('click', () => openMadar())
  menu()
  powerMonitor.on('resume', () => { if (quietUntil && !quiet()) setQuiet(false) })
})
