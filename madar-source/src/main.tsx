import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { initSync } from './lib/sync'
import { useStore } from './lib/store'

async function start() {
  // the saved copy is read first, so nothing is ever drawn (or synced) from a half-loaded store
  await useStore.persist.rehydrate()
  await initSync().catch((e) => console.error(e))
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}
start()

// a page's code can be gone after an update: load the new version once
window.addEventListener('vite:preloadError', (e) => {
  if (Date.now() - Number(sessionStorage.getItem('madar-reload') ?? 0) < 60000) return
  e.preventDefault()
  sessionStorage.setItem('madar-reload', String(Date.now()))
  location.reload()
})

// Offline support + installability. Skipped in the single-file preview build.
if ('serviceWorker' in navigator && import.meta.env.PROD && !import.meta.env.VITE_SINGLEFILE) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      /* not available here (e.g. inside a sandboxed frame) */
    })
  })
}
