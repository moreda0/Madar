// Runs the real program on Windows against a small stand-in for the site, with another program in front.
// Checks: the task shows above it, the keyboard stays there, clicks beside it pass through, a click on it opens the task.
const { app, BrowserWindow } = require('electron')
const { execFile, spawn } = require('child_process')
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os')

const out = path.join(__dirname, 'out'); fs.mkdirSync(out, { recursive: true })
const page = `<meta charset=utf-8><script>window.ev=[];madarDesktop.onHush(()=>ev.push('hush'))</script>`
const server = http.createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.end(page) }).listen(8123)
process.env.MADAR_URL = 'http://localhost:8123/'
process.argv.push('--hidden')
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'madar-')))
require('../main.js')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
// not the Sync version: the program must keep running while these work
const ps = (code) => new Promise((ok, no) => execFile('powershell', ['-NoProfile', '-Command', `
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr h, out int p); [DllImport("user32.dll")] public static extern void mouse_event(int f,int x,int y,int d,int e);'
${code}`], (e, text) => (e ? no(e) : ok(text.trim()))))
const front = () => ps('$p=0; [void][W.U]::GetWindowThreadProcessId([W.U]::GetForegroundWindow(),[ref]$p); (Get-Process -Id $p).ProcessName')
const shot = (name) => ps(`$s=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $b=New-Object Drawing.Bitmap $s.Width,$s.Height; [Drawing.Graphics]::FromImage($b).CopyFromScreen(0,0,0,0,$s.Size); $b.Save('${path.join(out, name)}')`)
const { screen } = require('electron')
const click = (x, y) => { const p = screen.dipToScreenPoint({ x: Math.round(x), y: Math.round(y) }); return ps(`[Windows.Forms.Cursor]::Position=New-Object Drawing.Point ${p.x},${p.y}; Start-Sleep -Milliseconds 400; [W.U]::mouse_event(2,0,0,0,0); [W.U]::mouse_event(4,0,0,0,0)`) }

let failed = 0
const check = (name, ok, more = '') => { if (!ok) failed++; console.log(ok ? 'PASS' : 'FAIL', name, more) }

app.whenReady().then(async () => {
  let pad
  try {
    const all = () => BrowserWindow.getAllWindows(), layer = () => all().find((w) => w.webContents.getURL().includes('overlay.html'))
    await sleep(3000)
    const site = all()[0]
    check('starts hidden', !site.isVisible())
    pad = spawn('notepad.exe'); await sleep(3000)
    const before = await front()
    console.log('in front:', before)
    await site.webContents.executeJavaScript(`madarDesktop.task({ id: 't1', head: 'منار كلّفك بمهمة جديدة', title: 'مراجعة عرض السعر للعميل', due: 'الميعاد الأحد 4:00 م' })`)
    await sleep(1300); await shot('driving.png'); await sleep(2500); await shot('smash.png'); await sleep(3700)
    const o = layer()
    check('task is on screen', !!o && o.isVisible() && o.isAlwaysOnTop())
    await shot('running.png')
    check('keyboard stays in the other program', (await front()) === before)
    const b = o.getBounds()
    await click(b.x + 60, b.y + 40); await sleep(500)
    check('a click beside it passes through', !!layer() && !site.isVisible())
    const k = Math.min(1.1, b.width / 1120, b.height / 640)
    await click(b.x + b.width - 300 * k, b.y + b.height - 260 * k); await sleep(1500)
    check('a click on it opens the task', site.isVisible() && site.webContents.getURL().includes('#/tasks?t=t1'), site.webContents.getURL())
    check('and stops the sound', (await site.webContents.executeJavaScript('ev.join()')) === 'hush')
    await sleep(2500)
    check('then it drives off', !layer())
  } catch (e) { failed++; console.log('FAIL', e) }
  pad?.kill(); server.close()
  app.exit(failed ? 1 : 0)
})
