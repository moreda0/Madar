/** The speech model's files: downloaded once from Hugging Face, piece by piece, checked, and kept in the browser */
import sums from './files.json'

type FileName = 'encoder' | 'decoder'
const FILES: FileName[] = ['encoder', 'decoder']
export const PIECE = 32 * 1024 * 1024
const CACHE = 'madar-listen' // public/sw.js leaves it alone when Madar updates

// Cohere Transcribe 2.0 Nano (Apache-2.0) as converted by Kaption. One fixed version, so what is downloaded
// is exactly what was tested; files.json holds the sum of each piece
const HOST = 'https://huggingface.co/kaptionai/cohere-transcribe-2-nano-web/resolve/263517a604acb1ff7f080f421204b6143504fbe6/q4/'
const keyOf = (file: FileName, i: number) => `https://madar.listen/${file}/${sums[file].sha256[i]}`
export const DOWNLOAD_SIZE = FILES.reduce((n, f) => n + sums[f].size, 0)

/** Every piece is here */
export async function isDownloaded(): Promise<boolean> {
  if (!(await caches.has(CACHE))) return false
  const have = new Set((await (await caches.open(CACHE)).keys()).map((r) => r.url))
  return FILES.every((f) => sums[f].sha256.every((_, i) => have.has(keyOf(f, i))))
}

export const removeDownload = () => caches.delete(CACHE)

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')

/** Goes on from where it stopped if the connection drops */
export async function download(onStep: (share: number) => void, signal?: AbortSignal): Promise<void> {
  const c = await caches.open(CACHE)
  await navigator.storage?.persist?.().catch(() => false)
  let done = 0
  for (const f of FILES) {
    const { size, sha256 } = sums[f]
    for (const [i, sum] of sha256.entries()) {
      const from = i * PIECE, to = Math.min(size, from + PIECE)
      for (let attempt = 0; !(await c.match(keyOf(f, i))); attempt++) {
        try {
          const r = await fetch(`${HOST}${f}.onnx`, { headers: { Range: `bytes=${from}-${to - 1}` }, signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' })
          if (r.status !== 206) throw new Error(`answer ${r.status}`)
          const body = await r.arrayBuffer()
          if (hex(await crypto.subtle.digest('SHA-256', body)) !== sum) throw new Error('not the tested file')
          await c.put(keyOf(f, i), new Response(body))
        } catch (e) {
          if (signal?.aborted || attempt >= 3 || (e as Error)?.name === 'QuotaExceededError') throw e
          await new Promise((ok) => setTimeout(ok, 2000 * (attempt + 1)))
        }
      }
      done += to - from
      onStep(done / DOWNLOAD_SIZE)
    }
  }
}

/** One file, put back together */
export async function readFile(f: FileName): Promise<Uint8Array> {
  const c = await caches.open(CACHE)
  const out = new Uint8Array(sums[f].size)
  for (const i of sums[f].sha256.keys()) {
    const piece = await c.match(keyOf(f, i))
    if (!piece) throw new Error('missing piece')
    out.set(new Uint8Array(await piece.arrayBuffer()), i * PIECE)
  }
  return out
}
