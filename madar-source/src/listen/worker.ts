/// <reference lib="webworker" />
/** Runs the speech model on this device. The sound it's given goes nowhere else */
import * as ort from 'onnxruntime-web/wasm'
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import vocab from './vocab.json'
import decoderUrl from './decoder.onnx?url'
import decoderMap from './decoder.json'
import { circling, features, silent, toText, unpack } from './engine'
import { readFile } from './files'

type Session = ort.InferenceSession
let ready: Promise<{ enc: Session; dec: Session }> | null = null

function load() {
  return (ready ??= (async () => {
    ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, location.href).href }
    // leaves some of the computer for the person using it
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(8, Math.floor(navigator.hardwareConcurrency * 0.6))) : 1
    const options: ort.InferenceSession.SessionOptions = { executionProviders: ['wasm'], graphOptimizationLevel: 'all', enableCpuMemArena: false }
    const enc = await ort.InferenceSession.create(await readFile('encoder'), options)
    const graph = await fetch(decoderUrl).then((r) => { if (!r.ok) throw new Error('decoder graph'); return r.arrayBuffer() })
    const weights = unpack(await readFile('decoder'), decoderMap)
    const dec = await ort.InferenceSession.create(new Uint8Array(graph), { ...options, externalData: [{ path: 'w.bin', data: new Uint8Array(weights.buffer) }] })
    return { enc, dec }
  })().catch((e) => { ready = null; throw e }))
}

const START = [13764, 7, 4, 5, 221, 28] // word for word, Arabic
const END = 3
const LAYERS = 4

async function hear(sound: Float32Array): Promise<string> {
  if (silent(sound)) return ''
  const { enc, dec } = await load()
  const f = features(sound)
  const heard = await enc.run({ input_features: new ort.Tensor('float32', f.data, [1, f.frames, 128]) })
  const cross = Object.fromEntries(Object.entries(heard).filter(([k]) => k.startsWith('cross')))
  let kv: Record<string, ort.Tensor> = {}
  for (let i = 0; i < LAYERS; i++) for (const t of ['key', 'value']) kv[`past_${t}.${i}`] = new ort.Tensor('float32', new Float32Array(0), [1, 4, 0, 128])
  const got: number[] = []
  let ids = START
  // nobody says more than this many pieces of words in a second
  const most = Math.min(500, 20 + Math.round((sound.length / 16000) * 14))
  while (got.length < most) {
    const out = await dec.run({ input_ids: new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]), ...cross, ...kv })
    const all = out.logits.data as Float32Array
    const last = all.length - 16384
    let best = 0
    for (let i = 1; i < 16384; i++) if (all[last + i] > all[last + best]) best = i
    if (best === END) break
    got.push(best)
    const end = circling(got)
    if (end >= 0) { got.length = end; break }
    ids = [best]
    kv = Object.fromEntries(Object.keys(kv).map((k) => [k, out[k.replace('past', 'present')]]))
  }
  return toText(got, vocab)
}

// the engine starts copies of this file as its own helpers; those must not answer the page
if (!self.name.startsWith('em-pthread')) {
  let line: Promise<unknown> = Promise.resolve()
  self.onmessage = (e: MessageEvent<{ id: number; sound: Float32Array }>) => {
    const { id, sound } = e.data
    // one at a time
    line = line.then(() => hear(sound)).then(
      (text) => self.postMessage({ id, text }),
      (err) => { console.error('listen failed', (err as Error)?.message); self.postMessage({ id, error: 'failed' }) },
    )
  }
  self.postMessage({ hello: true })
}
