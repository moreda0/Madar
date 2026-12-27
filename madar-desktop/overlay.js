{
  let run, over = false
  const inside = (r, p) => p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom
  layer.onRun(({ task, wait }) => { run = runTask(document.getElementById('stage'), task, { wait, scale: 1, onEnd: layer.done }) })
  // only the character and its bubble catch the mouse; everything around them stays clickable underneath
  layer.onMouse((p) => {
    const on = !!run && [run.box, ...(run.bub.classList.contains('on') ? [run.bub] : [])].some((b) => inside(b.getBoundingClientRect(), p))
    if (on !== over) { over = on; document.body.style.cursor = on ? 'pointer' : ''; layer.hit(on) }
  })
  addEventListener('click', () => { if (over) { over = false; layer.click(); run.leave() } })
}
