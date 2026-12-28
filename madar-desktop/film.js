// The 3D tuk-tuk: rendered clips with a transparent background (film/*.webm, film/ride.webp), and on top of them, drawn live,
// what depends on the screen and the task: the drive across the desktop, the breaking glass, the smoke, the words and the sound.
// Film space is 1120x640, sitting on the bottom right corner of the stage. 24 frames a second.
{
const { sin, cos, min, max, PI, random } = Math, TAU = PI * 2, FW = 1120, FH = 640
const clamp = (v) => min(1, max(0, v)), seg = (t, a, b) => clamp((t - a) / (b - a)), smooth = (k) => k * k * (3 - 2 * k)
// film time: below IN it drives across the desktop | IN-4.5 skids, knocks, breaks the glass, puts up the sign | 4.5-7.5 repeats | 7.5-9 leaves
const KNOCKS = [1.48, 1.86, 2.72], IN = 4 / 24, STAY = 4.5, OUT = 7.5, LIT = 4.12, SPEED = 926, FONT = "Alexandria,'Readex Pro','Segoe UI',Tahoma,sans-serif"
const SIGN = { x: 324, y: 247, w: 348, h: 172, a: 0 }, RIDE = { w: 800, y: 115, h: 525, cols: 3 }
let track // where the back wheels are on every frame, written by the renderer

/* the words on the sign, as big as they can be */
function words(task) {
  const c = Object.assign(document.createElement('canvas'), { width: SIGN.w * 2, height: SIGN.h * 2 }), g = c.getContext('2d'); g.scale(2, 2); g.direction = 'rtl'; g.textAlign = 'center'; g.textBaseline = 'middle'
  const meta = [task.by && 'من ' + task.by, task.due].filter(Boolean).join(' · ')
  let size = 38, lines; const small = () => max(17, size * .5), tall = () => lines.length * size * 1.36 + small() * 1.75 * (meta ? 2 : 1)
  const wrap = () => { g.font = `700 ${size}px ${FONT}`; lines = ['']; for (const w of String(task.title).split(/\s+/)) { const next = (lines.at(-1) + ' ' + w).trim(); if (g.measureText(next).width > SIGN.w && lines.at(-1)) lines.push(w); else lines[lines.length - 1] = next } }
  const fits = () => tall() <= SIGN.h && lines.every((l) => g.measureText(l).width <= SIGN.w)
  wrap(); while (size > 20 && !fits()) { size -= 1; wrap() }
  if (!fits()) { lines = lines.slice(0, 3); lines[2] += '…' }
  const h = small() * 1.75; let y = (SIGN.h - tall()) / 2 + 4
  const put = (text, px, step, weight, color) => { g.font = `${weight} ${px}px ${FONT}`; g.fillStyle = color; g.shadowColor = color === '#ffffff' ? 'rgba(190,120,255,.75)' : color + '88'; g.shadowBlur = 14; g.fillText(text, SIGN.w / 2, y + step / 2, SIGN.w); y += step }
  put(task.head || 'مهمة جديدة ليك!', small(), h, 700, '#ff7ac0'); for (const l of lines) put(l, size, size * 1.36, 700, '#ffffff'); if (meta) put(meta, small() * .9, h, 500, '#c9bcff')
  return c
}

/* tyre smoke and speed lines, always the same for the same moment */
function smoke(c, t, rear) {
  for (let i = Math.ceil((t - .7) / .028); i * .028 <= t; i++) { const e = i * .028 + .02 * sin(i * 7), a = (t - e) / .7, skid = e > .4 && e < .95 ? 1 : 0, burn = e > 8.2 && e < 8.75 ? 1 : 0, drive = e < .4 ? .5 : 0, v = skid + burn + drive; if (!v || a < 0 || a > 1) continue
    const [x, y] = rear(e), n = sin(i * 12.9) * .5 + .5, q = (20 + 74 * a ** .6) * (.6 + .5 * n) * (v < 1 ? .7 : 1.1), px = x + (skid ? 60 : -50) * a + (n - .5) * 84, py = y + 4 - a * (26 + 34 * n), g = c.createRadialGradient(px, py, 0, px, py, q); g.addColorStop(0, `rgba(206,198,216,${.85 * v ** .5 * (1 - a) ** 1.3})`); g.addColorStop(.55, `rgba(196,188,208,${.55 * v ** .5 * (1 - a) ** 1.3})`); g.addColorStop(1, 'rgba(196,188,208,0)'); c.fillStyle = g; c.fillRect(px - q, py - q, q * 2, q * 2) }
  const fast = t < .42 ? 1 - seg(t, .3, .42) : seg(t, 8.35, 8.5) * (1 - seg(t, 8.8, 9)); if (fast) for (let i = 0; i < 7; i++) { const [x] = rear(t), y = 235 + i * 52 + 8 * sin(i * 9), l = 90 + 150 * (sin(i * 5 + (t * 24 | 0) * 2.4) * .5 + .5), x1 = x - 80 - 40 * (sin(i * 3.1) * .5 + .5), g = c.createLinearGradient(x1 - l, 0, x1, 0); g.addColorStop(0, 'rgba(155,75,255,0)'); g.addColorStop(1, `rgba(${i % 3 ? '155,75,255' : '255,61,144'},${.75 * fast})`); c.fillStyle = g; c.beginPath(); c.roundRect(x1 - l, y, l, 5, 3); c.fill() }
}

/* the glass breaking, drawn once for the size of the screen: hair-thin cracks, splinters that each catch the light
   differently, crushed glass where he hits, and the picture under it bleeding like a broken display */
const HIT = [655, 505]
function shatter(k, W, H) {
  let s = 23; const r = () => (s = (s * 16807) % 2147483647) / 2147483647, mix = (a, b, q) => a + (b - a) * q, far = W / k + 200
  const make = (w, h) => Object.assign(document.createElement('canvas'), { width: Math.ceil(w), height: Math.ceil(h) })
  const glass = make(W, H), g = glass.getContext('2d'); g.setTransform(k, 0, 0, k, W - FW * k, H - FH * k); g.lineCap = 'round'
  // rays: nearly straight, drifting a little, some splitting in two at a narrow angle
  const N = 31, rays = []; let a0 = 0; const gaps = Array.from({ length: N }, () => .35 + r() ** 1.4 * 1.5), sum = gaps.reduce((a, b) => a + b)
  for (const w of gaps) { a0 += w / sum * TAU; const c1 = (r() - .5) * .26, c2 = (r() - .5) * .16, f = r() * 6; rays.push({ end: r() < .42 ? far : 150 + r() ** 2 * 900, a: a0, at: (d) => a0_(d) }); const base = a0; const a0_ = (d) => base + c1 * Math.log1p(d / 160) * .5 + c2 * sin(d / 210 + f) * min(1, d / 200) + .012 * sin(d / 23 + f * 3) }
  const P = (i, d) => { const a = rays[(i + N) % N].at(d); return [HIT[0] + cos(a) * d, HIT[1] + sin(a) * d] }
  // rings: each gap between two rays is cut across at its own distances
  const cells = [], lines = []; const D = [0, 9, 17, 27, 39, 54, 73, 97, 128, 170, 225, 300, 405, 560, 780, 1100, 1600, 2300]
  for (let i = 0; i < N; i++) { let from = 0; for (let n = 1; n < D.length; n++) { const last = n === D.length - 1, chance = D[n] < 100 ? .9 : D[n] < 230 ? .55 : D[n] < 420 ? .2 : .06; if (!last && r() > chance) continue
      const d = D[n] * (1 + (r() - .5) * .2), e = d * (1 + (r() - .5) * .3), poly = [P(i, from || 2), P(i, mix(from, d, .5)), P(i, d), P(i + 1, e), P(i + 1, mix(from, e, .5)), P(i + 1, from || 2)]; cells.push({ poly, d })
      if (!last && d < rays[i].end * 1.1) lines.push({ p: [P(i, d), [mix(P(i, d)[0], P(i + 1, e)[0], .5) + (r() - .5) * d * .035, mix(P(i, d)[1], P(i + 1, e)[1], .5) + (r() - .5) * d * .035], P(i + 1, e)], w: .55 + r() * .6, d }); from = d } }
  // every splinter leans its own way: some flash, some go dark, most stay clear
  for (const { poly, d } of cells) { const t = r(), lean = r() * TAU, near = Math.exp(-d / 330), c = poly.reduce((q, p) => [q[0] + p[0] / 6, q[1] + p[1] / 6], [0, 0]), l = 20 + d * .4, grad = g.createLinearGradient(c[0] - cos(lean) * l, c[1] - sin(lean) * l, c[0] + cos(lean) * l, c[1] + sin(lean) * l)
    const v = t < .2 ? .5 : t < .5 ? .2 : .07, tone = r() < .62 ? '255,255,255' : r() < .5 ? '8,12,20' : '150,176,190'; grad.addColorStop(0, `rgba(${tone},${v * (.25 + near)})`); grad.addColorStop(.35 + r() * .3, `rgba(${tone},${v * .22 * (.2 + near)})`); grad.addColorStop(1, `rgba(${tone},0)`); g.fillStyle = grad; g.beginPath(); poly.forEach((p) => g.lineTo(p[0], p[1])); g.fill() }
  // a crack: a dark hair where the glass parts, a bright one where its edge catches light, uneven all along
  const crack = (pts, w, d0) => { for (let i = 1; i < pts.length; i++) { const [a, b] = [pts[i - 1], pts[i]], nx = -(b[1] - a[1]), ny = b[0] - a[0], q = Math.hypot(nx, ny) || 1, side = (nx * -.6 + ny * -.8) / q > 0 ? 1 : -1, o = .55 * w + .25, fade = 1 / (1 + (d0 + i * 14) / 1500)
      g.strokeStyle = `rgba(10,14,22,${(.34 + r() * .3) * fade})`; g.lineWidth = w * (.8 + r() * .5); g.beginPath(); g.moveTo(a[0] - nx / q * o * side, a[1] - ny / q * o * side); g.lineTo(b[0] - nx / q * o * side, b[1] - ny / q * o * side); g.stroke()
      const lit = r(); g.strokeStyle = `rgba(${lit > .85 ? '255,255,255' : '236,244,248'},${(lit > .8 ? 1 : .42 + lit * .5) * fade})`; g.lineWidth = w * (lit > .88 ? 1.7 : .55 + r() * .5); g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke() } }
  rays.forEach((q, i) => { const pts = []; for (let d = 3; d < q.end; d += 7 + d * .045) pts.push(P(i, d)); crack(pts, .75 + r() ** 2 * .95, 0); if (r() < .6) { const d = 60 + r() * 330, lean = (r() < .5 ? -1 : 1) * (.2 + r() * .3), a = q.at(d) + lean, o = P(i, d), l = 50 + r() ** 1.6 * 420, bend = (r() - .5) * .25, tw = []; for (let e = 0; e < l; e += 10 + e * .05) tw.push([o[0] + cos(a + bend * e / l) * e, o[1] + sin(a + bend * e / l) * e]); crack(tw, .55 + r() * .4, d) } })
  for (const l of lines) crack(l.p, l.w, l.d)
  // crushed to powder where he hit
  for (let i = 0; i < 560; i++) { const a = r() * TAU, d = r() ** 1.9 * 62, x = HIT[0] + cos(a) * d, y = HIT[1] + sin(a) * d, z = .8 + r() ** 2 * 5.5 * (1 - d / 90), t = r(); g.fillStyle = t < .55 ? `rgba(255,255,255,${.35 + r() * .6})` : t < .8 ? `rgba(168,186,198,${.4 + r() * .4})` : `rgba(12,16,24,${.35 + r() * .4})`; g.beginPath(); for (let q = 0; q < 3 + (r() < .4); q++) { const b = q / 3.4 * TAU + r(); g.lineTo(x + cos(b) * z * (.6 + r()), y + sin(b) * z * (.5 + r())) } g.fill() }
  for (let i = 0; i < 260; i++) { const a = r() * TAU, d = 30 + r() ** 2.2 * 420, z = .3 + r() ** 3 * 1.1; g.fillStyle = `rgba(255,255,255,${.4 + r() * .6})`; g.fillRect(HIT[0] + cos(a) * d, HIT[1] + sin(a) * d, z * 1.6, z) }
  // the display under the glass: ink spreading from the blow, dead lines of pixels
  const lcd = make(W, H), m = lcd.getContext('2d'); m.setTransform(k, 0, 0, k, W - FW * k, H - FH * k); const top = FH - H / k
  for (const [x, w, c] of [[596, 1.2, '#19f0ff'], [640, 2.4, '#ff2bd6'], [643.5, .9, '#fff'], [688, 1.1, '#38ff5a'], [741, 1.6, '#ff2bd6'], [779, 3.2, '#0a0a10'], [784, 1, '#24e4ff'], [846, 1.1, '#ffe14a'], [861, 1.8, '#3b5bff'], [1002, 1, '#19f0ff']]) { m.globalAlpha = .82; m.fillStyle = c; m.fillRect(x, top, w, H / k) }
  m.globalAlpha = 1; for (const [x, w, a] of [[772, 34, .2], [622, 14, .16]]) { m.fillStyle = `rgba(6,4,14,${a})`; m.fillRect(x, top, w, H / k) }
  const ink = (R, c, o) => { m.fillStyle = c; m.beginPath(); for (let i = 0; i <= 120; i++) { const a = i / 120 * TAU, q = R * (1 + .07 * sin(a * 2 + o) + .05 * sin(a * 5 + o * 2) + .025 * sin(a * 11 + o)); m.lineTo(HIT[0] - 14 + cos(a) * q * 1.12, HIT[1] + 4 + sin(a) * q) } m.fill() }
  m.filter = `blur(${7 * k}px)`; ink(92, 'rgba(52,16,120,.5)', 1); m.filter = `blur(${1.2 * k}px)`; ink(74, 'rgba(4,3,10,.97)', 1.3)
  for (let i = 0; i < 9; i++) { const a = 2 + r() * 3.2, d = 84 + r() * 46, q = 2 + r() * 9; m.beginPath(); m.ellipse(HIT[0] - 14 + cos(a) * d * 1.1, HIT[1] + sin(a) * d, q * 1.2, q, r(), 0, TAU); m.fill() } m.filter = 'none'
  const bits = Array.from({ length: 120 }, (_, i) => { const a = r() * TAU, big = i < 26, v = 150 + r() ** 1.5 * (big ? 620 : 1100), n = 3 + (r() * 3 | 0), z = big ? 4 + r() ** 2.4 * 24 : .8 + r() * 2.2; return { a, vx: cos(a) * v, vy: sin(a) * v - 190, spin: (r() - .5) * 26, z, f: r() * 6, p: Array.from({ length: n }, (_, q) => { const b = (q + r() * .7) / n * TAU, l = .35 + r() * .8; return [cos(b) * l * 1.5, sin(b) * l * .8] }) } })
  return { k, W, H, glass, lcd, bits, spikes: rays.map((q) => [q.a, .55 + r() * .75]) }
}
const within = (c, g, reach) => { c.beginPath(); g.spikes.forEach(([a, l], i) => { const n = g.spikes[(i + 1) % g.spikes.length], m = (a + (n[0] < a ? n[0] + TAU : n[0])) / 2; c.lineTo(HIT[0] + cos(a) * reach * l, HIT[1] + sin(a) * reach * l); c.lineTo(HIT[0] + cos(m) * reach * .42, HIT[1] + sin(m) * reach * .42) }); c.closePath(); c.clip() }
const lay = (c, g, layer, a) => { c.globalAlpha = a; c.drawImage(layer, FW - g.W / g.k, FH - g.H / g.k, g.W / g.k, g.H / g.k); c.globalAlpha = 1 }
function cracks(c, g, reach, fade) { if (reach <= 0 || fade <= 0) return; c.save(); if (reach < 1600) within(c, g, reach); lay(c, g, g.glass, fade); c.restore() }
function display(c, g, a, fade) { // a: seconds since the big blow
  if (a < 0 || fade <= 0) return; const flick = a < .5 ? [1, .15, .9, .3, 1, .7][a * 24 % 6 | 0] : .93 + .07 * sin(a * 40); c.save(); const R = 1 - Math.exp(-a * 9); c.beginPath(); c.rect(-4000, -3000, 8000, 6000); c.clip(); lay(c, g, g.lcd, fade * flick * R); c.restore() }
function debris(c, g, a) {
  if (a < 0 || a > 1.6) return
  if (a < .07) { c.fillStyle = `rgba(255,255,255,${.55 * (1 - a / .07)})`; c.fillRect(-4000, -3000, 8000, 6000) }
  for (const q of g.bits) { const drag = (1 - Math.exp(-a * 2.4)) / 2.4, x = HIT[0] + cos(q.a) * 14 + q.vx * drag, y = HIT[1] + sin(q.a) * 14 + q.vy * drag + 1050 * a * a, turn = cos(q.spin * a * .7 + q.f), flash = max(0, turn) ** 14; if (y > FH + 60) continue
    c.save(); c.translate(x, y); c.rotate(q.f + q.spin * a * .5); c.scale(1, .12 + .88 * Math.abs(turn)); c.globalAlpha = 1 - seg(a, 1.1, 1.6); c.beginPath(); for (const p of q.p) c.lineTo(p[0] * q.z, p[1] * q.z); c.closePath()
    c.fillStyle = `rgba(${q.z < 3 ? '240,247,250' : '214,228,234'},${q.z < 3 ? .85 : .2 + .75 * flash})`; c.fill(); if (q.z >= 3) { c.lineWidth = 1.3; c.strokeStyle = 'rgba(20,34,42,.4)'; c.stroke(); c.lineWidth = .7; c.strokeStyle = `rgba(255,255,255,${.75 + .25 * flash})`; c.stroke() } c.restore() }
}

let master
const fx = (ac, name, len = 1) => { const T = ac.currentTime, out = ac.createGain()
  if (master?.context !== ac) { master = ac.createDynamicsCompressor(); master.threshold.value = -10; master.ratio.value = 8; master.attack.value = .002; master.release.value = .12; const loud = ac.createGain(), soft = ac.createWaveShaper(); loud.gain.value = 1.9; soft.curve = Float32Array.from({ length: 2049 }, (_, i) => Math.tanh((i / 1024 - 1) * 1.6) * .97); master.connect(loud).connect(soft).connect(ac.destination) } // loud, never distorted
  out.connect(master)
  const tone = (a, b, d, v, o = 0, type = 'sine') => { const q = ac.createOscillator(), g = ac.createGain(); q.type = type; q.frequency.setValueAtTime(a, T + o); q.frequency.exponentialRampToValueAtTime(b, T + o + d); g.gain.setValueAtTime(.0001, T + o); g.gain.linearRampToValueAtTime(v, T + o + .003); g.gain.exponentialRampToValueAtTime(.0008, T + o + d); q.connect(g).connect(out); q.start(T + o); q.stop(T + o + d) }
  const air = (d, a, b, Q, v, rise, o = 0, type = 'bandpass') => { const n = ac.createBufferSource(), u = ac.createBuffer(1, ac.sampleRate * d, ac.sampleRate), x = u.getChannelData(0); for (let i = 0; i < x.length; i++) x[i] = random() * 2 - 1; const f = ac.createBiquadFilter(), g = ac.createGain(); f.type = type; f.Q.value = Q; f.frequency.setValueAtTime(a, T + o); f.frequency.exponentialRampToValueAtTime(b, T + o + d); g.gain.setValueAtTime(.0001, T + o); g.gain.linearRampToValueAtTime(v, T + o + rise); g.gain.exponentialRampToValueAtTime(.0008, T + o + d); n.buffer = u; n.connect(f).connect(g).connect(out); n.start(T + o) }
  const thump = (v) => { tone(210, 62, .2, 1.5 * v); tone(430, 190, .09, 1.1 * v, 0, 'triangle'); tone(1250, 860, .06, .8 * v); tone(2600, 2100, .05, .4 * v); air(.05, 2400, 1200, .7, 1.6 * v, .001) }
  const crackle = (n, over, v) => { for (let i = 0; i < n; i++) { const o = random() ** 1.6 * over; air(.018 + random() * .02, 5200 + random() * 3500, 3000, 1.5, v * (1 - o / over * .7), .001, o) } }
  const horn = (o, d, v = .36) => { for (const f of [466, 587]) { const q = ac.createOscillator(), g = ac.createGain(), b = ac.createBiquadFilter(); q.type = 'square'; q.frequency.setValueAtTime(f * .97, T + o); q.frequency.linearRampToValueAtTime(f, T + o + .03); b.type = 'bandpass'; b.frequency.value = 1300; b.Q.value = .6; g.gain.setValueAtTime(.0001, T + o); g.gain.linearRampToValueAtTime(v, T + o + .012); g.gain.setValueAtTime(v, T + o + d - .03); g.gain.linearRampToValueAtTime(.0001, T + o + d); q.connect(b).connect(g).connect(out); q.start(T + o); q.stop(T + o + d) } }
  // a little two-stroke engine: a rough low note chopped into putt-putt-putt; at = [[seconds, putts a second, loudness], ...]
  const engine = (at) => { const end = at.at(-1)[0], q = ac.createOscillator(), chop = ac.createOscillator(), cut = ac.createGain(), f = ac.createBiquadFilter(), g = ac.createGain(), deep = ac.createGain(); q.type = 'sawtooth'; chop.type = 'square'; f.type = 'lowpass'; f.frequency.value = 1100; f.Q.value = 2; cut.gain.value = .55; deep.gain.value = .45; chop.connect(deep).connect(cut.gain); q.connect(cut).connect(f).connect(g).connect(out)
    at.forEach(([s, r, v], i) => { const w = T + s, go = i ? 'linearRampToValueAtTime' : 'setValueAtTime'; q.frequency[go](r * 4.6, w); chop.frequency[go](r, w); g.gain[go](max(.0001, v), w) }); q.start(T); chop.start(T); q.stop(T + end); chop.stop(T + end) }
  const screech = (d, v, o = 0) => { air(d, 2900, 2100, 9, 2.6 * v, .03, o); for (const f of [1720, 2190]) { const q = ac.createOscillator(), w = ac.createOscillator(), wg = ac.createGain(), g = ac.createGain(); q.type = 'triangle'; q.frequency.setValueAtTime(f * 1.12, T + o); q.frequency.linearRampToValueAtTime(f * .9, T + o + d); w.frequency.value = 37; wg.gain.value = 60; w.connect(wg).connect(q.frequency); g.gain.setValueAtTime(.0001, T + o); g.gain.linearRampToValueAtTime(.2 * v, T + o + .04); g.gain.exponentialRampToValueAtTime(.001, T + o + d); q.connect(g).connect(out); q.start(T + o); q.stop(T + o + d); w.start(T + o); w.stop(T + o + d) } }
  ;({ ride: () => { engine([[0, 24, .1], [max(.1, len - .5), 34, .42], [len, 30, .34], [len + .5, 12, .08]]); horn(.05, .13); horn(.25, .13); horn(.45, .34) },
    skid: () => screech(.6, 1), rev: () => engine([[0, 14, .15], [.18, 34, .4], [.3, 16, .1]]), bigrev: () => engine([[0, 14, .2], [.2, 40, .5], [.42, 46, .6], [.6, 24, .1]]),
    knock1: () => { thump(1); crackle(5, .12, .8) }, knock2: () => { thump(1.15); crackle(12, .2, 1.1) },
    smash: () => { thump(1.8); tone(95, 34, .55, 1.8); air(.5, 5200, 2600, .4, 2.6, .002, 0, 'highpass'); air(.22, 1500, 600, .6, 2, .001); crackle(46, .8, 1.5); for (let i = 0; i < 52; i++) { const f = 2300 + random() ** 1.4 * 6200, o = .02 + random() ** 1.7 * 1.25; tone(f, f * .985, .07 + random() * .32, .34 * (1.15 - o * .7), o) } },
    sign: () => air(.7, 500, 1900, 1, .6, .4), lit: () => { for (const o of [0, .1, .17]) air(.05, 3200, 2400, 3, .9, .002, o); [1047, 1319, 1568, 2093].forEach((f, i) => tone(f, f * .995, .5, .2, .2 + i * .06)) },
    idle: () => engine([[0, 11, .001], [.3, 11, .06], [2.6, 11, .05], [3, 11, .001]]), happy: () => { horn(0, .1, .3); horn(.17, .1, .3) },
    leave: () => { engine([[0, 12, .15], [.5, 16, .25], [.8, 40, .5], [1.5, 52, .001]]); screech(.45, .7, .72); horn(1, .12, .35); horn(1.17, .3, .3) } })[name]() }

/** task: {head, title, by, due}. opts: {base, wait (ms), scale, audio, onEnd}. Returns {leave, remove, hits}. */
window.runFilm = (stage, task, opts = {}) => {
  const base = opts.base ?? '', wait = opts.wait ?? 7000, ac = opts.audio
  const cv = document.createElement('canvas'), c = cv.getContext('2d'); cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none'; stage.append(cv)
  const clip = (n) => Object.assign(document.createElement('video'), { src: `${base}film/${n}.webm`, muted: true, playsInline: true, preload: 'auto', loop: n === 'stay' })
  const v = { in: clip('in'), stay: clip('stay'), out: clip('out') }, ride = Object.assign(new Image(), { src: base + 'film/ride.webp' })
  let part = 'ride', broken, text, dead = false, since = 0, from = 0, leaving = false, said = -1, late = 0, now = -9, k = 1, W = 0, H = 0
  const fonts = Promise.all([['arabic', 'U+0600-06FF,U+0750-077F,U+FB50-FDFF,U+FE70-FEFC,U+200C-200F'], ['latin', 'U+0000-00FF,U+2000-200B,U+2010-206F']].flatMap(([set, unicodeRange]) => ['500', '700'].map((weight) => new FontFace('Alexandria', `url(${base}fonts/alexandria-${set}-${weight}-normal.woff2)`, { weight, unicodeRange }).load().then((f) => document.fonts.add(f)).catch(() => {}))))
  const steps = [[.4, 'skid'], [1.12, 'rev'], [KNOCKS[0], 'knock1'], [KNOCKS[1], 'knock2'], [2.12, 'bigrev'], [KNOCKS[2], 'smash'], [3.3, 'sign'], [LIT, 'lit'], [STAY, 'idle'], [6.3, 'happy']]
  const remove = () => { if (dead) return; dead = true; cv.remove(); for (const q of Object.values(v)) { q.pause(); q.removeAttribute('src'); q.load() } opts.onEnd?.() }
  const go = (p) => { part = p; since = performance.now(); if (v[p].currentTime) v[p].currentTime = 0; v[p].play().catch(() => {}); if (p === 'out' && ac) fx(ac, 'leave') }
  const rear = (t) => { const f = min(1e9, max(4, t * 24)), n = Math.floor(f), a = track?.[n] ?? [0, 600], b = track?.[n + 1] ?? a, u = f - n; return t < IN ? [track?.[4]?.[0] + (t - IN) * SPEED, 600] : [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u] }
  const size = () => { W = stage.clientWidth; H = stage.clientHeight; k = opts.scale ?? min(1.1, W / FW, H / FH) }
  const draw = (t) => {
    now = t; const dpr = min(2, devicePixelRatio || 1); size()
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr) }
    if (t > 1 && (!broken || broken.W !== cv.width || broken.H !== cv.height)) broken = shatter(k * dpr, cv.width, cv.height)
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, cv.width, cv.height)
    const hit = KNOCKS.reduce((s, q, i) => { const d = i === 2 ? .5 : .16, a = t - q; return a >= 0 && a < d ? s + [4, 5.5, 14][i] * (1 - a / d) ** 2 : s }, 0)
    c.setTransform(k * dpr, 0, 0, k * dpr, (W - FW * k + hit * sin(t * 150)) * dpr, (H - FH * k + hit * .8 * cos(t * 117)) * dpr)
    const gone = seg(t, OUT + .75, OUT + 1.45), reach = max(t >= KNOCKS[0] ? 95 * seg(t, KNOCKS[0], KNOCKS[0] + .05) : 0, t >= KNOCKS[1] ? 95 + 175 * seg(t, KNOCKS[1], KNOCKS[1] + .06) : 0, t >= KNOCKS[2] ? 270 + 3400 * seg(t, KNOCKS[2], KNOCKS[2] + .16) : 0)
    if (broken) display(c, broken, t - KNOCKS[2], 1 - gone)
    const on = t < LIT ? 0 : t < LIT + .24 ? [1, 0, .5, 0, 1, .4][(t - LIT) * 25 | 0] : 1 - seg(t, OUT, OUT + .06) // the sign flickers, then stays lit
    if (on) { const g = c.createRadialGradient(0, 0, 90, 0, 0, 330); g.addColorStop(0, `rgba(196,84,255,${on * (.5 + .1 * sin(t * TAU * 2))})`); g.addColorStop(1, 'rgba(120,80,255,0)'); c.save(); c.translate(SIGN.x, SIGN.y); c.scale(1, .68); c.fillStyle = g; c.fillRect(-340, -340, 680, 680); c.restore() }
    if (track) smoke(c, t, rear)
    if (part === 'ride') { if (ride.complete && ride.naturalWidth) { const i = ((Math.floor(t * 24) % 12) + 12) % 12, w = ride.naturalWidth / RIDE.cols, h = ride.naturalHeight / (12 / RIDE.cols); c.drawImage(ride, i % RIDE.cols * w, (i / RIDE.cols | 0) * h, w, h, (t - IN) * SPEED, RIDE.y, RIDE.w, RIDE.h) } }
    else if (v[part].readyState >= 2) c.drawImage(v[part], late * SPEED * (1 - smooth(seg(t, IN, .75))), 0, FW, FH)
    if (broken) { cracks(c, broken, reach, (1 - .35 * seg(t, 3.3, 4.2)) * (1 - gone)); debris(c, broken, t - KNOCKS[2]) }
    if (on && text) { c.save(); c.translate(SIGN.x, SIGN.y); c.rotate(SIGN.a); c.globalAlpha = on; c.drawImage(text, -SIGN.w / 2, -SIGN.h / 2, SIGN.w, SIGN.h); c.restore() }
  }
  const loop = () => {
    if (dead) return; const at = performance.now(); let t
    if (part === 'ride') { t = from + (at - since) / 1000; if (t > IN - .02 && v.in.paused) v.in.play().catch(() => {}); if (v.in.currentTime > 0) { late = min(.15, max(0, t - IN - v.in.currentTime)); part = 'in' } }
    if (part !== 'ride') { const q = v[part]; t = { in: IN, stay: STAY, out: OUT }[part] + q.currentTime
      if (part === 'in' && q.ended) go(leaving ? 'out' : 'stay'); else if (part === 'stay' && (leaving || (at - since > wait && q.currentTime < .3))) go('out'); else if (part === 'out' && q.ended) return remove() }
    if (part !== 'out') for (let i = said + 1; i < steps.length && steps[i][0] <= t; i++) { said = i; if (ac) fx(ac, steps[i][1]) }
    draw(t); requestAnimationFrame(loop)
  }
  const ready = (q) => new Promise((r) => { q.readyState >= 4 ? r() : (q.oncanplaythrough = r); setTimeout(r, 4000) })
  ;(async () => { track ??= window.filmTrack ?? await fetch(base + 'film/track.json').then((r) => r.json()).catch(() => null); await Promise.all([fonts, ride.decode().catch(() => {}), ready(v.in)]); text = words(task); if (dead) return; size(); from = IN + (FW - W / k - 560) / SPEED
    if (opts.at != null) { const a = opts.at; part = a < IN ? 'ride' : a < STAY ? 'in' : a < OUT ? 'stay' : 'out'; if (part !== 'ride') { const q = v[part]; await ready(q); q.currentTime = a - { in: IN, stay: STAY, out: OUT }[part] + .01; await new Promise((r) => { q.onseeked = r; setTimeout(r, 1500) }) } draw(a); cv.dataset.done = 1; return }
    since = performance.now(); if (ac) fx(ac, 'ride', .42 - from); loop() })()
  return { remove, leave: () => { if (part === 'ride' || part === 'in') { cv.style.transition = 'opacity .3s'; cv.style.opacity = 0; setTimeout(remove, 320) } leaving = true }, hits: () => { const r = cv.getBoundingClientRect(), x = (n) => r.right - (FW - n) * k, y = (n) => r.bottom - (FH - n) * k; return now > 1 && now < OUT ? [{ left: x(640), right: x(1060), top: y(170), bottom: r.bottom }, ...(now > LIT ? [{ left: x(115), right: x(535), top: y(135), bottom: y(360) }] : [])] : [] } }
}
}
