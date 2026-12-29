import { cuts } from './audio'
import { isDownloaded } from '../listen/files'

/**
 * Writing down speech on this computer, with a model that knows Egyptian Arabic far better than the online one.
 * The sound never leaves the device. It needs a one-time download, and a computer rather than a phone:
 * everywhere else the online service (madar-meetings) does the work as before.
 */

/** Strong enough for it. Firefox and Safari don't say how much memory there is, so they stay on the online service */
export function canRun(nav: { userAgent: string; deviceMemory?: number; hardwareConcurrency?: number } = navigator): boolean {
  return !/Android|iPhone|iPad|Mobile/i.test(nav.userAgent) && (nav.deviceMemory ?? 0) >= 8 && (nav.hardwareConcurrency ?? 1) >= 4
    && typeof caches !== 'undefined' && typeof WebAssembly !== 'undefined'
}
export const canListenHere = async () => canRun() && await isDownloaded().catch(() => false)

let frame: HTMLIFrameElement | null = null
let sleep: ReturnType<typeof setTimeout> | undefined
let opening: Promise<Window> | null = null
const waiting = new Map<number, { ok: (t: string) => void; no: (e: Error) => void }>()
let count = 0

function shut(why = 'closed') {
  clearTimeout(sleep)
  frame?.remove()
  frame = null
  opening = null
  waiting.forEach((w) => w.no(new Error(why)))
  waiting.clear()
}

const onAnswer = (e: MessageEvent) => {
  if (e.origin !== location.origin || !frame || e.source !== frame.contentWindow || !e.data?.listen) return
  const d = e.data.listen as { id?: number; text?: string; error?: string; broken?: boolean }
  if (d.broken) return shut('broken')
  const w = d.id !== undefined ? waiting.get(d.id) : undefined
  if (!w) return
  waiting.delete(d.id!)
  if (d.error) w.no(new Error(d.error))
  else w.ok(d.text ?? '')
}

function open(): Promise<Window> {
  return (opening ??= new Promise((ok, no) => {
    const f = document.createElement('iframe')
    f.src = './listen.html'
    f.hidden = true
    f.title = 'مدار'
    const late = setTimeout(() => { shut(); no(new Error('no answer')) }, 30_000)
    const hello = (e: MessageEvent) => {
      if (e.source !== f.contentWindow || !e.data?.listen?.hello) return
      clearTimeout(late)
      window.removeEventListener('message', hello)
      ok(f.contentWindow!)
    }
    window.addEventListener('message', hello)
    window.addEventListener('message', onAnswer)
    frame = f
    document.body.append(f)
  }))
}

/** 16 kHz sound -> text, in pieces of at most 28 seconds cut where it's quiet */
export async function listenHere(sound: Float32Array, onStep?: (share: number) => void): Promise<string> {
  clearTimeout(sleep)
  const at = cuts(sound, 16000, 28)
  const out: string[] = []
  try {
    for (let i = 1; i < at.length; i++) {
      const w = await open()
      const id = ++count
      const piece = sound.slice(at[i - 1], at[i])
      out.push(await new Promise<string>((ok, no) => { waiting.set(id, { ok, no }); w.postMessage({ id, sound: piece }, location.origin, [piece.buffer]) }))
      onStep?.(i / (at.length - 1))
    }
  } finally {
    // the model takes a lot of memory: let go of it once it's no longer needed
    sleep = setTimeout(() => shut(), 60_000)
  }
  return out.filter(Boolean).join(' ')
}
