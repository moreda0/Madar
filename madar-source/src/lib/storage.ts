import { create } from 'zustand'

/**
 * Where the device keeps its copy: IndexedDB, which has room for years of records
 * (localStorage stops at about 5 MB). Falls back to localStorage when IndexedDB is blocked.
 * Anything an older version left in localStorage moves over on first read.
 */

/** true when the device refused to save: the app shows a warning until a save works again */
export const useStorageProblem = create<{ failed: boolean }>()(() => ({ failed: false }))
const report = (failed: boolean) => { if (useStorageProblem.getState().failed !== failed) useStorageProblem.setState({ failed }) }

let opening: Promise<IDBDatabase | null> | null = null
function open() {
  return (opening ??= new Promise<IDBDatabase | null>((res) => {
    try {
      const r = indexedDB.open('madar', 1)
      r.onupgradeneeded = () => r.result.createObjectStore('kv')
      r.onsuccess = () => res(r.result)
      r.onerror = () => res(null)
      r.onblocked = () => res(null)
    } catch { res(null) }
  }))
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  if (!db) throw new Error('no-idb')
  return new Promise((res, rej) => {
    const t = db.transaction('kv', mode)
    const r = run(t.objectStore('kv'))
    t.oncomplete = () => res(r.result)
    t.onerror = () => rej(t.error)
    t.onabort = () => rej(t.error)
  })
}

const old = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
const dropOld = (k: string) => { try { localStorage.removeItem(k) } catch { /* blocked */ } }

export async function kvGet<T>(k: string): Promise<T | null> {
  try {
    const v = await tx<T | undefined>('readonly', (s) => s.get(k) as IDBRequest<T | undefined>)
    if (v !== undefined) return v
  } catch { /* use the fallback */ }
  return old(k) as T | null
}

export async function kvSet(k: string, v: unknown): Promise<void> {
  try {
    await tx('readwrite', (s) => s.put(v, k))
    dropOld(k)
    report(false)
  } catch {
    if (typeof v !== 'string') { report(true); return }
    try { localStorage.setItem(k, v); report(false) } catch { report(true) }
  }
}

export async function kvDel(k: string): Promise<void> {
  dropOld(k)
  try { await tx('readwrite', (s) => s.delete(k)) } catch { /* nothing there */ }
}

/** Saves only the newest value, at most a few times a second, and right away when the page is put away */
function lazySaver(delay: number) {
  const waiting = new Map<string, () => string>()
  let timer: ReturnType<typeof setTimeout> | null = null
  const flush = () => {
    if (timer) clearTimeout(timer)
    timer = null
    const all = [...waiting]
    waiting.clear()
    return Promise.all(all.map(([k, v]) => kvSet(k, v())))
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', () => { if (document.hidden) flush() })
  }
  return {
    set: (k: string, v: () => string) => { waiting.set(k, v); timer ??= setTimeout(flush, delay) },
    drop: (k: string) => waiting.delete(k),
    flush,
  }
}
export const saver = lazySaver(250)
