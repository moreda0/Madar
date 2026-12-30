// Drives the INSTALLED program over its debugging port
setTimeout(() => { console.log('FAIL timeout'); process.exit(1) }, 75000)
const fs = require('fs'), { execFileSync } = require('child_process')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const list = async () => (await fetch('http://127.0.0.1:9333/json')).json()
async function talk(t) { const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j }); let n = 0; const wait = new Map(), logs = []
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) wait.get(d.id)?.(d); else if (/exception|entryAdded|consoleAPI|loadingFailed/i.test(d.method)) logs.push(JSON.stringify(d.params).slice(0, 500)) }
  const send = (method, params = {}) => new Promise((r) => { wait.set(++n, r); ws.send(JSON.stringify({ id: n, method, params })) }); for (const d of ['Runtime', 'Log', 'Network']) await send(d + '.enable')
  return { logs, ev: async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); return r.result?.exceptionDetails ? 'ERR ' + JSON.stringify(r.result.exceptionDetails).slice(0, 300) : r.result?.result?.value } } }
const shot = (n) => execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $s=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $b=New-Object Drawing.Bitmap $s.Width,$s.Height; [Drawing.Graphics]::FromImage($b).CopyFromScreen(0,0,0,0,$s.Size); $b.Save('${n}.png')`])
;(async () => {
  let t; for (let i = 0; i < 40 && !t; i++) { try { t = (await list()).find((x) => x.type === 'page') } catch {} await sleep(1000) }
  console.log('PAGES', (await list()).map((x) => x.type + ' ' + x.url)); const site = await talk(t); await sleep(6000)
  console.log('SITE', await site.ev(`JSON.stringify({url:location.href,hook:typeof window.madarDesktop?.task,hidden:document.hidden,text:document.body.innerText.slice(0,80),script:[...document.scripts].map(s=>s.src).join()})`))
  shot('1-start')
  await site.ev(`madarDesktop.task({id:'t1',head:'منار كلّفك بمهمة جديدة',title:'مراجعة عرض السعر للعميل',due:'الميعاد الأحد 4:00 م'})`)
  let o; for (let i = 0; i < 20 && !o; i++) { o = (await list()).find((x) => x.url.includes('overlay.html')); await sleep(150) }
  console.log('OVERLAY', o?.url); if (!o) { shot('2-none'); console.log('FAIL no overlay'); process.exit(1) }
  const ov = await talk(o)
  for (let i = 0; i < 7; i++) { await sleep(1500); console.log(i, await ov.ev(`JSON.stringify({c:document.querySelectorAll('canvas').length,size:[innerWidth,innerHeight],pix:(()=>{const c=document.querySelector('canvas');if(!c||!c.width)return 0;const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let n=0;for(let i=3;i<d.length;i+=400)if(d[i])n++;return n})(),fonts:[...document.fonts].map(f=>f.family+f.weight+f.status).join()})`)); if (i === 1 || i === 4) shot('2-run' + i) }
  console.log('LOGS', site.logs.slice(0, 10), ov.logs); process.exit(0)
})().catch((e) => { console.log('FAIL', e); process.exit(1) })
