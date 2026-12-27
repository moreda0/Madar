// The 3D astronaut: rendered film clips with a transparent background (film/*.webm), and on top of them, drawn live,
// what depends on the task: the breath on the glass and the words his finger writes.
// Film space is 1120x640, sitting on the bottom right corner of the stage. 24 frames a second.
{
const { sin, cos, min, max, PI, random } = Math, TAU = PI * 2, FW = 1120, FH = 640
const clamp = (v) => min(1, max(0, v)), seg = (t, a, b) => clamp((t - a) / (b - a)), smooth = (k) => k * k * (3 - 2 * k)
const KNOCKS = [1.72, 2.02, 2.32], WRITE = [3.95, 5.8], READY = 5.95, LOOP_AT = 6.625, FONT = "'Aref Ruqaa','Readex Pro','Segoe UI',Tahoma,sans-serif"
const PANEL = { x: 318, y: 250, right: 530, width: 430 }
let track // the fingertip on every frame, written by the renderer

/* the breath: soft clouds, fine mist and a few drops, drawn once */
function breath() {
  const c = Object.assign(document.createElement('canvas'), { width: 700, height: 460 }), g = c.getContext('2d'); let s = 7; const r = () => (s = (s * 16807) % 2147483647) / 2147483647
  const puff = (x, y, q, a) => { const d = g.createRadialGradient(x, y, 0, x, y, q); d.addColorStop(0, `rgba(238,232,251,${a})`); d.addColorStop(.6, `rgba(232,224,249,${a * .8})`); d.addColorStop(1, 'rgba(226,216,246,0)'); g.fillStyle = d; g.fillRect(x - q, y - q, q * 2, q * 2) }
  for (let i = 0; i < 64; i++) { const a = r() * TAU, k = r() ** .5; puff(350 + cos(a) * 205 * k, 230 + sin(a) * 98 * k, 85 + r() * 55, .5) }
  for (let i = 0; i < 30; i++) { const a = i / 30 * TAU; puff(350 + cos(a) * 248, 230 + sin(a) * 135, 40 + r() * 38, .3) }
  for (let i = 0; i < 1500; i++) { const a = r() * TAU, k = r() ** .6, x = 350 + cos(a) * 285 * k, y = 230 + sin(a) * 165 * k, q = .5 + r() ** 5 * 2; g.fillStyle = `rgba(255,255,255,${.5 + r() * .4})`; g.beginPath(); g.arc(x, y, q, 0, TAU); g.fill(); if (q > 1.2) { g.fillStyle = 'rgba(120,84,160,.28)'; g.beginPath(); g.arc(x + .6, y + .9, q * .8, 0, TAU); g.fill() } }
  for (let i = 0; i < 8; i++) { const x = 130 + r() * 440, y = 325 + r() * 25, l = 22 + r() * 48, d = g.createLinearGradient(0, y, 0, y + l); d.addColorStop(0, 'rgba(255,255,255,0)'); d.addColorStop(1, 'rgba(255,255,255,.85)'); g.fillStyle = d; g.fillRect(x - 1.2, y, 2.4, l); g.fillStyle = '#fff'; g.beginPath(); g.ellipse(x, y + l, 2.8, 4, 0, 0, TAU); g.fill(); g.fillStyle = 'rgba(120,84,160,.4)'; g.beginPath(); g.ellipse(x + .7, y + l + 1.2, 1.7, 2.4, 0, 0, TAU); g.fill() }
  return c
}

/* the words, as if a finger cleared the mist: one layer, uncovered from right to left */
function words(task) {
  const c = Object.assign(document.createElement('canvas'), { width: FW, height: FH }), g = c.getContext('2d'); g.scale(1, 1); g.direction = 'rtl'; g.textAlign = 'center'; g.textBaseline = 'middle'
  const cx = PANEL.right - PANEL.width / 2; let size = 50, lines
  const wrap = () => { g.font = `700 ${size}px ${FONT}`; lines = ['']; for (const w of String(task.title).split(/\s+/)) { const next = (lines.at(-1) + ' ' + w).trim(); if (g.measureText(next).width > PANEL.width && lines.at(-1)) lines.push(w); else lines[lines.length - 1] = next } }
  wrap(); while (size > 26 && (lines.length > 2 || lines.some((l) => g.measureText(l).width > PANEL.width))) { size -= 3; wrap() }
  if (lines.length > 2) { lines = lines.slice(0, 2); lines[1] += '…' }
  const gap = size * 1.28, y0 = PANEL.y + 4 - (lines.length - 1) * gap / 2
  const put = (g, text, x, y, color) => { g.lineJoin = 'round'; g.strokeStyle = 'rgba(255,255,255,.95)'; g.lineWidth = 7; g.strokeText(text, x, y); g.fillStyle = color; g.fillText(text, x, y) }
  lines.forEach((l, i) => put(g, l, cx, y0 + i * gap, '#4b1c68'))
  return { layer: c, extra(m, k) { m.save(); m.direction = 'rtl'; m.textAlign = 'center'; m.textBaseline = 'middle'
    m.globalAlpha = k.head; m.font = `700 27px ${FONT}`; put(m, task.head || 'مهمة جديدة ليك!', cx, y0 - gap / 2 - 36, '#c22a78')
    const meta = [task.by && 'من ' + task.by, task.due].filter(Boolean).join(' · '); if (meta) { m.globalAlpha = k.meta; m.font = `400 24px ${FONT}`; put(m, meta, cx, y0 + (lines.length - .5) * gap + 34, '#6b3a86') } m.restore() } }
}

const fx = (ac, name, at = 0) => { const T = ac.currentTime + at, out = ac.createGain(); out.gain.value = .5; out.connect(ac.destination)
  const tone = (a, b, d, v, o = 0, type = 'sine') => { const q = ac.createOscillator(), g = ac.createGain(); q.type = type; q.frequency.setValueAtTime(a, T + o); q.frequency.exponentialRampToValueAtTime(b, T + o + d); g.gain.setValueAtTime(.0001, T + o); g.gain.linearRampToValueAtTime(v, T + o + .006); g.gain.exponentialRampToValueAtTime(.0008, T + o + d); q.connect(g).connect(out); q.start(T + o); q.stop(T + o + d) }
  const air = (d, a, b, Q, v, rise) => { const n = ac.createBufferSource(), u = ac.createBuffer(1, ac.sampleRate * d, ac.sampleRate), x = u.getChannelData(0); for (let i = 0; i < x.length; i++) x[i] = random() * 2 - 1; const f = ac.createBiquadFilter(), g = ac.createGain(); f.type = 'bandpass'; f.Q.value = Q; f.frequency.setValueAtTime(a, T); f.frequency.exponentialRampToValueAtTime(b, T + d); g.gain.setValueAtTime(.0001, T); g.gain.linearRampToValueAtTime(v, T + rise); g.gain.exponentialRampToValueAtTime(.0008, T + d); n.buffer = u; n.connect(f).connect(g).connect(out); n.start(T) }
  ;({ whoosh: () => air(1, 1900, 280, 1, .8, .3), knock: () => { tone(1150, 820, .07, .9); tone(2350, 1900, .045, .4); tone(300, 170, .1, .9); air(.03, 2600, 1800, 1, .6, .002) }, breath: () => air(.75, 750, 420, .6, .9, .18),
    write: () => { for (let i = 0; i < 9; i++) tone(1500 + 420 * sin(i * 2.3), 2100 + 300 * cos(i * 1.7), .13, .07, i * .2) }, twinkle: () => [1047, 1319, 1568, 2093, 2637].forEach((f, i) => tone(f, f * .995, .55, .28, i * .06)), rocket: () => air(1.3, 220, 1700, .8, 1, .25) })[name]() }

/** task: {head, title, by, due}. opts: {base, wait (ms), scale, audio, onStop, onEnd}. Returns {leave, remove, hits}. */
window.runFilm = (stage, task, opts = {}) => {
  const base = opts.base ?? '', wait = opts.wait ?? 7000, ac = opts.audio
  const cv = document.createElement('canvas'), c = cv.getContext('2d'); cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none'; stage.append(cv)
  const clip = (n) => Object.assign(document.createElement('video'), { src: `${base}film/${n}.webm`, muted: true, playsInline: true, preload: 'auto', loop: n === 'stay' })
  const v = { in: clip('in'), stay: clip('stay'), out: clip('out') }, fog = breath(), buf = Object.assign(document.createElement('canvas'), { width: FW, height: FH }), b = buf.getContext('2d')
  let part = 'in', w, dead = false, since = 0, leaving = false, said = -1, stopped = false, k = 1, W = 0, H = 0
  const fonts = Promise.all([400, 700].map((n) => new FontFace('Aref Ruqaa', `url(${base}fonts/aref-ruqaa-arabic-${n}-normal.woff2)`, { weight: String(n) }).load().then((f) => document.fonts.add(f)).catch(() => {})))
  const steps = [[0, 'whoosh'], ...KNOCKS.map((t) => [t, 'knock']), [3.2, 'breath'], [WRITE[0], 'write'], [READY - .1, 'twinkle']]
  const remove = () => { if (dead) return; dead = true; cv.remove(); for (const q of Object.values(v)) { q.pause(); q.removeAttribute('src'); q.load() } opts.onEnd?.() }
  const go = (p) => { part = p; since = performance.now(); v[p].currentTime = 0; v[p].play().catch(() => {}); if (p === 'out' && ac) fx(ac, 'rocket', .25) }
  const rings = (t) => { for (const q of KNOCKS) { const a = (t - q) / .55; if (a > 0 && a < 1) for (const d of [0, .16, .32]) { const r = a - d; if (r <= 0) continue; c.beginPath(); c.ellipse(712, 222, r * 150, r * 138, 0, 0, TAU); c.strokeStyle = `rgba(${d ? '255,255,255' : '139,76,168'},${.75 * (1 - a)})`; c.lineWidth = 5 * (1 - a) + 1; c.stroke() } } }
  const draw = (t, out) => { // t: film time; out: seconds since leaving, or -1
    const dpr = min(2, devicePixelRatio || 1); W = stage.clientWidth; H = stage.clientHeight; k = opts.scale ?? min(1.1, W / FW, H / FH)
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr) }
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, cv.width, cv.height)
    const hit = KNOCKS.reduce((s, q) => s + (t >= q && t < q + .12 ? 1 - (t - q) / .12 : 0), 0)
    c.setTransform(k * dpr, 0, 0, k * dpr, (W - FW * k + hit * 2.5 * sin(t * 160)) * dpr, (H - FH * k + hit * 1.5) * dpr)
    const front = part === 'in' ? seg(t, 3.7, 4.2) * .5 + seg(t, 5.8, 6.2) * .5 : 1, him = () => { if (v[part].readyState >= 2) c.drawImage(v[part], 0, 0, FW, FH) } // seen through the mist while he writes, then in front of it
    if (front < 1) rings(t), him()
    const tip = track?.[Math.round(min(t, 6.5) * 24)] ?? [600, 240]
    if (t > 3.2) {
      for (let i = 0; i < 14; i++) { const a = (t - 3.2 - i * .035) / .55; if (a > 0 && a < 1) { const x = 676 + (300 + sin(i * 5) * 190 - 676) * smooth(a), y = 325 + (250 + cos(i * 3) * 90 - 325) * smooth(a), r = 14 + 62 * a, g = c.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, `rgba(236,229,250,${.6 * (1 - a)})`); g.addColorStop(1, 'rgba(236,229,250,0)'); c.fillStyle = g; c.fillRect(x - r, y - r, r * 2, r * 2) } }
      const grow = smooth(seg(t, 3.25, 4)), gone = out < 0 ? 0 : smooth(seg(out, .25, 1.15))
      b.globalCompositeOperation = 'source-over'; b.clearRect(0, 0, FW, FH); b.globalAlpha = 1; b.drawImage(fog, PANEL.x - 350, PANEL.y - 230)
      if (grow < 1) { b.globalCompositeOperation = 'destination-in'; const R = 40 + 800 * grow, g = b.createRadialGradient(660, 290, 0, 660, 290, R); g.addColorStop(0, '#000'); g.addColorStop(.7, '#000'); g.addColorStop(1, '#0000'); b.fillStyle = g; b.fillRect(0, 0, FW, FH) }
      const press = seg(t, WRITE[0] - .1, WRITE[0]) * (1 - seg(t, WRITE[1], WRITE[1] + .15)) // where he touches, the glass is clear
      if (press) { b.globalCompositeOperation = 'destination-out'; const g = b.createRadialGradient(tip[0] + 14, tip[1] + 22, 0, tip[0] + 14, tip[1] + 22, 62); g.addColorStop(0, `rgba(0,0,0,${press})`); g.addColorStop(.55, `rgba(0,0,0,${press * .9})`); g.addColorStop(1, '#0000'); b.fillStyle = g; b.fillRect(tip[0] - 70, tip[1] - 60, 170, 170) }
      c.globalAlpha = 1 - gone; c.drawImage(buf, 0, 0)
      if (front) { c.globalAlpha = front; him() } c.globalAlpha = 1
      if (t > 3.7 && w) {
        const u = seg(t, ...WRITE), edge = u >= 1 ? 0 : tip[0] + 4
        c.save(); c.globalAlpha = 1 - gone; if (t < WRITE[1] + .05) { c.beginPath(); c.rect(t < WRITE[0] ? FW : edge, 0, FW, FH); c.clip() } c.drawImage(w.layer, 0, 0); c.restore()
        w.extra(c, { head: seg(t, 3.7, 4) * (1 - gone), meta: seg(t, WRITE[1] + .05, WRITE[1] + .4) * (1 - gone) })
        if (t > READY - .1 && out < 0) { const a = seg(t, READY - .1, READY + .7); if (a < 1) for (let i = 0; i < 16; i++) { const q = i / 16 * TAU, r = .6 + .4 * sin(i * 7) ** 2, x = PANEL.x + cos(q) * (180 + 170 * a) * r * 1.15, y = PANEL.y + sin(q) * (90 + 110 * a) * r, z = (1 - a) * (7 + 7 * r); c.fillStyle = ['#ffb52e', '#e8559b', '#a868c6'][i % 3]; c.beginPath(); for (let j = 0; j < 8; j++) { const s = j % 2 ? z * .34 : z, h = j * PI / 4 + a * 2; c.lineTo(x + sin(h) * s, y - cos(h) * s) } c.fill() } }
      }
    }
  }
  const loop = () => {
    if (dead) return
    const q = v[part]; let t = part === 'in' ? q.currentTime : 8, out = part === 'out' ? q.currentTime : -1
    if (part === 'in') { for (let i = said + 1; i < steps.length && steps[i][0] <= t; i++) { said = i; if (ac) fx(ac, steps[i][1]) } if (t >= READY && !stopped) { stopped = true; opts.onStop?.() } if (q.ended) { q.pause(); go(leaving ? 'out' : 'stay') } }
    else if (part === 'stay' && (leaving || performance.now() - since > wait)) go('out')
    else if (part === 'out' && q.ended) return remove()
    draw(t, out); requestAnimationFrame(loop)
  }
  ;(async () => { track ??= window.filmTrack ?? await fetch(base + 'film/track.json').then((r) => r.json()).catch(() => null); await fonts; w = words(task); if (dead) return; if (opts.at != null) { const p = opts.at < LOOP_AT ? 'in' : 'stay'; part = p; const q = v[p]; q.currentTime = p === 'in' ? opts.at + .01 : opts.at - LOOP_AT; await new Promise((r) => { q.onseeked = r; setTimeout(r, 1500) }); draw(opts.at, -1); cv.dataset.done = 1; return } go('in'); loop() })()
  return { remove, leave: () => { if (part === 'in') { cv.style.transition = 'opacity .3s'; cv.style.opacity = 0; setTimeout(remove, 320) } leaving = true }, hits: () => { const r = cv.getBoundingClientRect(), x = (n) => r.right - (FW - n) * k, y = (n) => r.bottom - (FH - n) * k, live = part === 'stay' || v.in.currentTime > 1; return live ? [{ left: x(690), right: x(960), top: y(90), bottom: r.bottom }, ...(v.in.currentTime > 4 ? [{ left: x(50), right: x(590), top: y(110), bottom: y(400) }] : [])] : [] } }
}
}
