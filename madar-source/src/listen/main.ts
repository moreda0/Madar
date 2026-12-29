/** listen.html: a hidden frame that holds the speech model. public/sw.js serves it with the header that
 *  lets it use several processor cores (Document-Isolation-Policy), which the main page can't have without losing other things */
const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
worker.onmessage = (e) => parent.postMessage({ listen: e.data }, location.origin)
worker.onerror = () => parent.postMessage({ listen: { broken: true } }, location.origin)
window.addEventListener('message', (e) => {
  if (e.origin !== location.origin || e.source !== parent || !e.data?.sound) return
  worker.postMessage(e.data, [e.data.sound.buffer])
})
