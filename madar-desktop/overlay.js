{
  let run, over = false, gone = false
  layer.onRun(({ task, wait }) => { run = runFilm(document.getElementById('stage'), task, { wait, audio: new AudioContext(), onEnd: layer.done }) })
  // only the character and his words catch the mouse; everything around them stays clickable underneath
  layer.onMouse((p) => {
    const on = !!run && !gone && run.hits().some((r) => p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom)
    if (on !== over) { over = on; document.body.style.cursor = on ? 'pointer' : ''; layer.hit(on) }
  })
  addEventListener('click', () => { if (over) { over = false; gone = true; layer.click(); run.leave() } })
}
