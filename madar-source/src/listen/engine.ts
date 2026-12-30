/** The arithmetic around the speech model (Cohere Transcribe 2, Apache-2.0): sound -> features, tokens -> text.
 *  The numbers are the model's own (its processor_config.json); changing one makes it hear nonsense. */

export const RATE = 16000
const FFT = 512, WIN = 400, HOP = 160, MELS = 128

/** Slaney-style mel filters, as librosa makes them: [mel][fft bin] */
const filters = (() => {
  const toMel = (f: number) => (f < 1000 ? (f * 3) / 200 : 15 + Math.log(f / 1000) / (Math.log(6.4) / 27))
  const toHz = (m: number) => (m < 15 ? (m * 200) / 3 : 1000 * Math.exp((m - 15) * (Math.log(6.4) / 27)))
  const top = toMel(RATE / 2)
  const hz = Array.from({ length: MELS + 2 }, (_, i) => toHz((top * i) / (MELS + 1)))
  return Array.from({ length: MELS }, (_, m) =>
    Float64Array.from({ length: FFT / 2 + 1 }, (_, k) => {
      const f = (k * RATE) / FFT
      return Math.max(0, Math.min((f - hz[m]) / (hz[m + 1] - hz[m]), (hz[m + 2] - f) / (hz[m + 2] - hz[m + 1]))) * (2 / (hz[m + 2] - hz[m]))
    }))
})()

const hann = Float64Array.from({ length: WIN }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WIN - 1)))

function fft(re: Float64Array, im: Float64Array) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]] }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len / 2
    for (let k = 0; k < half; k++) {
      const wr = Math.cos((-2 * Math.PI * k) / len), wi = Math.sin((-2 * Math.PI * k) / len)
      for (let a = k; a < n; a += len) {
        const b = a + half
        const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr
        re[b] = re[a] - xr; im[b] = im[a] - xi
        re[a] += xr; im[a] += xi
      }
    }
  }
}

/** 16 kHz sound -> what the encoder reads: [frames × 128], each band brought to mean 0 and spread 1 */
export function features(sound: Float32Array): { data: Float32Array; frames: number } {
  const frames = Math.max(1, Math.floor(sound.length / HOP))
  const out = new Float32Array(frames * MELS)
  const re = new Float64Array(FFT), im = new Float64Array(FFT), power = new Float64Array(FFT / 2 + 1)
  const at = (i: number) => (i < 0 || i >= sound.length ? 0 : i ? sound[i] - 0.97 * sound[i - 1] : sound[0])
  for (let t = 0; t < frames; t++) {
    re.fill(0); im.fill(0)
    const pad = (FFT - WIN) / 2
    for (let i = 0; i < WIN; i++) re[i + pad] = at(t * HOP - FFT / 2 + pad + i) * hann[i]
    fft(re, im)
    for (let k = 0; k <= FFT / 2; k++) power[k] = re[k] * re[k] + im[k] * im[k]
    for (let m = 0; m < MELS; m++) {
      const row = filters[m]
      let sum = 0
      for (let k = 0; k <= FFT / 2; k++) sum += row[k] * power[k]
      out[t * MELS + m] = Math.log(sum + 2 ** -24)
    }
  }
  for (let m = 0; m < MELS; m++) {
    let mean = 0, spread = 0
    for (let t = 0; t < frames; t++) mean += out[t * MELS + m] / frames
    for (let t = 0; t < frames; t++) spread += (out[t * MELS + m] - mean) ** 2
    spread = Math.sqrt(spread / Math.max(1, frames - 1)) + 1e-5
    for (let t = 0; t < frames; t++) out[t * MELS + m] = (out[t * MELS + m] - mean) / spread
  }
  return { data: out, frames }
}

/** Token numbers -> text. Pieces like <0xD8> are single bytes of a letter */
export function toText(ids: number[], vocab: (string | null)[]): string {
  const bytes: number[] = []
  const enc = new TextEncoder()
  for (const id of ids) {
    const piece = vocab[id]
    if (piece == null) continue
    const byte = /^<0x([0-9A-F]{2})>$/.exec(piece)
    if (byte) bytes.push(parseInt(byte[1], 16))
    else bytes.push(...enc.encode(piece.replaceAll('▁', ' ')))
  }
  return new TextDecoder().decode(new Uint8Array(bytes)).trim()
}

/** Unclear sound can send the model round in circles. The length of the text without the circles, or -1 when it's fine */
export function circling(ids: number[]): number {
  for (let n = 1; n <= 40; n++) {
    const times = n < 4 ? 6 : 3 // a word said five times over is still normal talk
    let same = ids.length >= n * times
    for (let i = ids.length - n * (times - 1); same && i < ids.length; i++) same = ids[i] === ids[i - n]
    if (same) return ids.length - n * (times - 1)
  }
  return -1
}

/** Nothing at all in this piece (a muted microphone). Faint talk must go through: the model hears it as well as loud talk,
 *  and answers plain noise with nothing */
export function silent(sound: Float32Array): boolean {
  const step = RATE / 10
  let loud = 0
  for (let at = 0; at + step <= sound.length; at += step) {
    let sum = 0
    for (let i = at; i < at + step; i++) sum += Math.abs(sound[i])
    if (sum / step > 0.0002) loud++
  }
  return loud < 3
}

export interface Unpack { size: number; unpack: { q: number; s: number; k: number; n: number; at: number }[]; copy: { from: number; len: number; at: number }[] }

/** The downloaded decoder is packed in 4 bits, and the browser's engine unpacks it again for every single word, which
 *  takes most of the time. Unpacked once here instead: same numbers, many times faster (decoder-*.json says what is where) */
export function unpack(file: Uint8Array, map: Unpack): Float32Array {
  const out = new Float32Array(map.size / 4)
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength)
  for (const { q, s, k, n, at } of map.unpack) {
    const blocks = Math.ceil(k / 32), base = at / 4
    for (let col = 0; col < n; col++) {
      for (let b = 0; b < blocks; b++) {
        const block = col * blocks + b
        const scale = view.getFloat32(s + block * 4, true)
        const from = q + block * 16
        for (let i = 0; i < 16; i++) {
          const two = file[from + i], row = b * 32 + i * 2
          if (row < k) out[base + row * n + col] = ((two & 15) - 8) * scale
          if (row + 1 < k) out[base + (row + 1) * n + col] = ((two >> 4) - 8) * scale
        }
      }
    }
  }
  const bytes = new Uint8Array(out.buffer)
  for (const c of map.copy) bytes.set(file.subarray(c.from, c.from + c.len), c.at)
  return out
}
