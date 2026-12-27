// The running task: draws a character that runs across `stage`, stops, shows the task, then runs off.
// The look Manar previewed; overlay.html loads it.
{
const NS = 'http://www.w3.org/2000/svg', D = Math.PI / 180
const eyes = (x1, x2, y, r = 13) => `<g class="eyes"><circle cx="${x1}" cy="${y}" r="${r}" fill="#fff"/><circle cx="${x2}" cy="${y}" r="${r}" fill="#fff"/>
<circle cx="${x1 - 4}" cy="${y + 1}" r="${r * .5}" fill="#1d1024"/><circle cx="${x2 - 4}" cy="${y + 1}" r="${r * .5}" fill="#1d1024"/>
<circle cx="${x1 - 6}" cy="${y - 2}" r="2" fill="#fff"/><circle cx="${x2 - 6}" cy="${y - 2}" r="2" fill="#fff"/></g>`
const mouth = (x, y, s = 1) => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M-17 0Q0 -5 17 0Q14 21 0 21Q-14 21 -17 0Z" fill="#4a1030"/><path d="M-9 15Q0 8 9 15Q5 21 0 21Q-5 21 -9 15Z" fill="#ff7d8f"/></g>`
const BODY = {
  card: `<rect x="47" y="30" width="112" height="132" rx="17" fill="#5f2a7c"/><rect x="41" y="27" width="112" height="132" rx="17" fill="#9a55ba"/>
<rect x="51" y="43" width="92" height="106" rx="8" fill="#fff"/><path d="M143 51V141Q143 149 135 149H120Q138 120 143 51Z" fill="#eadcf1"/>
<rect x="72" y="17" width="50" height="22" rx="8" fill="#ffc62e"/><rect x="72" y="30" width="50" height="9" rx="4.500" fill="#e09a00"/><circle cx="97" cy="24" r="4" fill="#8a5a00"/>
${eyes(77, 109, 72, 14)}<circle cx="77" cy="72" r="14" fill="none" stroke="#1d1024" stroke-width="3"/><circle cx="109" cy="72" r="14" fill="none" stroke="#1d1024" stroke-width="3"/>${mouth(92, 92)}
<rect x="60" y="125" width="14" height="14" rx="4" fill="none" stroke="#9a55ba" stroke-width="3.500"/><path d="M82 132H128" stroke="#cbb0d8" stroke-width="6" stroke-linecap="round"/>`,
  clock: `<path d="M60 34L46 20M134 34L148 20" stroke="#7d1226" stroke-width="7" stroke-linecap="round"/><ellipse cx="60" cy="31" rx="21" ry="14" transform="rotate(-38 60 31)" fill="#ffc62e"/><ellipse cx="134" cy="31" rx="21" ry="14" transform="rotate(38 134 31)" fill="#e9a800"/>
<circle cx="101" cy="98" r="63" fill="#a01d35"/><circle cx="96" cy="95" r="63" fill="#e8394f"/><circle cx="96" cy="95" r="49" fill="#fff"/><path d="M130 60A49 49 0 0 1 96 144A60 60 0 0 0 130 60Z" fill="#f3dfe3"/>
<path d="M96 50V57M96 133V140M51 95H58M134 95H141" stroke="#a01d35" stroke-width="5" stroke-linecap="round"/>
${eyes(80, 110, 86, 13)}<circle cx="80" cy="86" r="13" fill="none" stroke="#1d1024" stroke-width="3"/><circle cx="110" cy="86" r="13" fill="none" stroke="#1d1024" stroke-width="3"/>${mouth(94, 106)}`,
  letter: `<rect x="32" y="52" width="138" height="100" rx="13" fill="#0b5a78"/><rect x="26" y="48" width="138" height="100" rx="13" fill="#2fb4dc"/><path d="M30 142L82 96H108L160 142Q157 148 151 148H39Q33 148 30 142Z" fill="#1c97bd"/>
<path d="M29 53Q33 48 39 48H151Q157 48 161 53L103 99Q95 105 87 99Z" fill="#8be0f7"/>
${eyes(78, 110, 78, 14)}<circle cx="78" cy="78" r="14" fill="none" stroke="#123" stroke-width="3"/><circle cx="110" cy="78" r="14" fill="none" stroke="#123" stroke-width="3"/>${mouth(93, 108)}
<circle cx="158" cy="48" r="19" fill="#e8394f"/><path d="M153 43L159 38V58" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`,
}
const LIMB = { card: '#5f2a7c', clock: '#7d1226', letter: '#0b5a78' }
const SHOE = { card: '#ffc62e', clock: '#ffc62e', letter: '#e8394f' }

const css = `.mr-c{position:absolute;left:0;bottom:0;width:200px;height:240px;transform-origin:50% 100%;will-change:transform;pointer-events:none}
.mr-c svg{overflow:visible;display:block}
.mr-b{position:absolute;direction:rtl;background:#fff;color:#1d1024;border-radius:22px;padding:14px 20px 16px;width:max-content;max-width:min(330px,86%);box-shadow:0 10px 30px #0004;font-family:'Readex Pro','Segoe UI',Tahoma,sans-serif;text-align:right;opacity:0;transform:scale(.3);transform-origin:50% 115%;transition:transform .35s cubic-bezier(.2,1.7,.4,1),opacity .15s;pointer-events:none}
.mr-b.on{opacity:1;transform:none}.mr-b::after{content:'';position:absolute;bottom:-13px;left:calc(50% - 14px);border:14px solid transparent;border-top-color:#fff;border-bottom:0}
.mr-b b{display:block;color:#8b4ca8;font-size:15px;font-weight:700}.mr-b strong{display:block;font-size:20px;line-height:1.35;font-weight:700;overflow-wrap:anywhere}.mr-b span{display:block;font-size:14px;color:#604d69;margin-top:4px}
.mr-d{position:absolute;border-radius:50%;background:#d9cfde;pointer-events:none}`

/** task: {title, by, due}. opts: {who, wait, scale, onStop, onEnd}. Returns {leave, remove}. */
window.runTask = (stage, task, opts = {}) => {
  const who = BODY[opts.who] ? opts.who : 'card', wait = opts.wait ?? 7000
  if (!document.getElementById('mr-css')) { const s = document.createElement('style'); s.id = 'mr-css'; s.textContent = css; document.head.append(s) }
  const box = document.createElement('div'); box.className = 'mr-c'
  const limb = (n, w) => `<path data-l="${n}" fill="none" stroke="${LIMB[who]}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`
  const shoe = (n) => `<g data-s="${n}"><path d="M-25 9Q-27 -4 -12 -7L5 -11Q10 -2 9 9Z" fill="${SHOE[who]}"/><path d="M-26 9H9" stroke="#fff" stroke-width="5" stroke-linecap="round"/></g>`
  const hand = (n) => `<circle data-h="${n}" r="9" fill="#fff" stroke="${LIMB[who]}" stroke-width="3"/>`
  box.innerHTML = `<svg xmlns="${NS}" viewBox="0 0 200 240" width="200" height="240"><ellipse data-shadow cx="98" cy="234" rx="58" ry="6" fill="#0003"/>
<g data-all>${limb('armB', 9)}${hand('armB')}${limb('legB', 12)}${shoe('legB')}<g data-body>${BODY[who]}</g>${limb('legA', 12)}${shoe('legA')}${limb('armA', 9)}${hand('armA')}</g></svg>`
  const bub = document.createElement('div'); bub.className = 'mr-b'
  for (const [tag, text] of [['b', task.head || 'مهمة جديدة ليك!'], ['strong', task.title], ['span', [task.by && 'من ' + task.by, task.due].filter(Boolean).join(' · ')]])
    if (text) { const e = document.createElement(tag); e.textContent = text; bub.append(e) }
  stage.append(box, bub)
  const q = (s) => box.querySelector(s), all = q('[data-all]'), body = q('[data-body]'), shadow = q('[data-shadow]')
  // the shoulders and hips sit on the body's edge; the character faces left
  const HIP = { A: [84, 154], B: [112, 154] }, SH = who === 'letter' ? { A: [34, 104], B: [158, 104] } : { A: [44, 106], B: [150, 106] }
  const bend = (x, y, a1, a2, l1, l2) => { const kx = x - Math.sin(a1 * D) * l1, ky = y + Math.cos(a1 * D) * l1; return [kx, ky, kx - Math.sin(a2 * D) * l2, ky + Math.cos(a2 * D) * l2] }
  const leg = (n, a, b) => { const [x, y] = HIP[n], [kx, ky, fx, fy] = bend(x, y, a, a - b, 34, 34)
    q(`[data-l=leg${n}]`).setAttribute('d', `M${x} ${y}L${kx} ${ky}L${fx} ${fy}`); q(`[data-s=leg${n}]`).setAttribute('transform', `translate(${fx} ${fy}) rotate(${(a - b) * .75})`) }
  const arm = (n, a, b) => { const [x, y] = SH[n], [kx, ky, fx, fy] = bend(x, y, a, a + b, 25, 25)
    q(`[data-l=arm${n}]`).setAttribute('d', `M${x} ${y}L${kx} ${ky}L${fx} ${fy}`); const h = q(`[data-h=arm${n}]`); h.setAttribute('cx', fx); h.setAttribute('cy', fy) }

  const W = () => stage.clientWidth, S = () => opts.scale ?? Math.max(.62, Math.min(1, W() / 900))
  const puff = (x) => { if (matchMedia('(prefers-reduced-motion:reduce)').matches) return
    const p = document.createElement('i'), r = 8 + Math.random() * 14; p.className = 'mr-d'; p.style.cssText = `left:${x}px;bottom:${Math.random() * 8}px;width:${r}px;height:${r}px`; stage.append(p)
    p.animate([{ transform: 'scale(.4)', opacity: .9 }, { transform: `translate(${30 + Math.random() * 40}px,-${14 + Math.random() * 26}px) scale(1.7)`, opacity: 0 }], 620).onfinish = () => p.remove() }

  const start = performance.now(), IN = 1700, SKID = 420
  let out = Infinity, dead = false, lastPuff = 0, stopped = false
  const remove = () => { if (dead) return; dead = true; box.remove(); bub.remove(); opts.onEnd?.() }
  const pose = (t) => { // t: ms since the start
    const s = S(), w = W(), half = 100 * s, from = w + 40 * s, mid = w * .5 - half
    let x, mode, k = 0
    if (t < IN) { k = t / IN; x = from + (mid + 60 * s - from) * k; mode = 'run' }
    else if (t < IN + SKID) { k = (t - IN) / SKID; x = mid + 60 * s * (1 - k) ** 2; mode = 'skid' }
    else if (t < out) { x = mid; mode = 'show' }
    else { k = (t - out) / 1300; x = mid - (mid + 260 * s) * k ** 1.6; mode = 'run' }
    let lift = 0, lean = 0, sq = 1
    if (mode === 'run') {
      const p = t / 1000 * 17
      lift = Math.abs(Math.sin(p)) * 15; lean = -11 + Math.sin(p * 2) * 2
      leg('A', 52 * Math.sin(p), 12 + 82 * Math.max(0, Math.cos(p))); leg('B', -52 * Math.sin(p), 12 + 82 * Math.max(0, -Math.cos(p)))
      arm('A', -58 * Math.sin(p), 80); arm('B', 58 * Math.sin(p), 80)
      if (t - lastPuff > 85) { lastPuff = t; puff(x + 130 * s) }
    } else if (mode === 'skid') {
      lean = 17 * Math.sin(Math.PI * Math.min(1, k * 1.1)); leg('A', 48 * (1 - k), 6); leg('B', 30 * (1 - k), 14 * (1 - k)); arm('A', 95, 20); arm('B', -95, -20)
      if (t - lastPuff > 45) { lastPuff = t; puff(x + 40 * s) }
    } else {
      const u = (t - IN - SKID) / 1000, h = Math.max(0, Math.sin(u * 7)) * (u % 3.6 < 1.8 ? 1 : 0)
      lift = h * 26; sq = 1 + h * .05; lean = Math.sin(u * 3.500) * 3
      leg('A', 8 + h * 20, h * 34); leg('B', -8 - h * 14, h * 34); arm('A', 150 + Math.sin(u * 15) * 24, 14); arm('B', -48 - h * 50, -50)
    }
    all.setAttribute('transform', `translate(0 ${-lift}) rotate(${lean} 98 222)`); body.setAttribute('transform', `translate(96 155) scale(${2 - sq} ${sq}) translate(-96 -155)`)
    shadow.setAttribute('rx', 58 - lift * .7); box.style.transform = `translateX(${x - 100 * (1 - s)}px) scale(${s})`
    const show = mode === 'show'; bub.classList.toggle('on', show); bub.style.bottom = 284 * s + 'px'
    bub.style.left = Math.max(8, Math.min(w - bub.offsetWidth - 8, mid + half - bub.offsetWidth / 2)) + 'px'
    if (show && !stopped) { stopped = true; opts.onStop?.() }
    if (t > IN + SKID + wait && out === Infinity) out = t
    if (t > out + 1300) remove()
  }
  const loop = () => { if (dead) return; pose(performance.now() - start); if (!dead) requestAnimationFrame(loop) }
  if (opts.at != null) pose(opts.at); else loop() // `at` draws one still moment, for checks
  return { leave: () => { if (out === Infinity) out = Math.max(IN + SKID, performance.now() - start) }, remove, box, bub }
}
}
