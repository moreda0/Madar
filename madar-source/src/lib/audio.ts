/** Recordings, cut and converted on the device so each piece is small enough to send on its own */

const RATE = 16000
const PIECE_SECONDS = 120

/** 16-bit mono WAV: plain, and every speech service reads it */
export function wav(samples: Float32Array, rate = RATE): Blob {
  const v = new DataView(new ArrayBuffer(44 + samples.length * 2))
  const text = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVEfmt ')
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true)
  text(36, 'data'); v.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 0x7fff, true)
  return new Blob([v.buffer], { type: 'audio/wav' })
}

/** Where to cut: about every two minutes, at the quietest moment of the last ten seconds so words stay whole */
export function cuts(samples: Float32Array, rate = RATE, seconds = PIECE_SECONDS): number[] {
  const out = [0]
  const step = Math.round(rate / 10)
  while (samples.length - out[out.length - 1] > seconds * rate) {
    const end = out[out.length - 1] + seconds * rate
    let best = end, quiet = Infinity
    for (let at = end - Math.min(10, seconds / 2) * rate; at + step <= end; at += step) {
      let sum = 0
      for (let i = at; i < at + step; i++) sum += Math.abs(samples[i])
      if (sum < quiet) { quiet = sum; best = at + step / 2 }
    }
    out.push(Math.round(best))
  }
  return [...out, samples.length]
}

/** Any recording the browser can read -> one 16 kHz channel. Throws when it can't read it */
export async function toSound(file: Blob): Promise<Float32Array> {
  const ctx = new OfflineAudioContext(1, 1, RATE)
  const audio = await ctx.decodeAudioData(await file.arrayBuffer())
  const mono = audio.getChannelData(0)
  for (let c = 1; c < audio.numberOfChannels; c++) {
    const more = audio.getChannelData(c)
    for (let i = 0; i < mono.length; i++) mono[i] = (mono[i] * c + more[i]) / (c + 1)
  }
  return mono
}

/** The same, as WAV pieces to send */
export async function toPieces(file: Blob): Promise<(() => Blob)[]> {
  const mono = await toSound(file)
  const at = cuts(mono)
  // made one at a time, when its turn comes: a long meeting would fill a phone's memory
  return at.slice(1).map((end, i) => () => wav(mono.subarray(at[i], end)))
}

const PART_MS = 5 * 60_000

/** Records the microphone as a row of five-minute files, each playable on its own */
export class MeetingRecorder {
  private rows: { mr: MediaRecorder; list: Blob[] }[] = []
  private timer: ReturnType<typeof setInterval>
  private stream: MediaStream
  constructor(stream: MediaStream, partMs = PART_MS) {
    this.stream = stream
    this.next()
    this.timer = setInterval(() => this.next(), partMs)
  }
  private next() {
    const mr = new MediaRecorder(this.stream, { audioBitsPerSecond: 32000 })
    const list: Blob[] = []
    mr.ondataavailable = (e) => { if (e.data.size) list.push(e.data) }
    // the new one starts before the old one ends, so nothing is missed in between
    mr.start(1000)
    const before = this.rows[this.rows.length - 1]?.mr
    this.rows.push({ mr, list })
    if (before && before.state !== 'inactive') before.stop()
  }
  /** Everything recorded so far */
  files(): File[] {
    return this.rows.filter((r) => r.list.length).map(({ mr, list }) => {
      const type = mr.mimeType || 'audio/webm'
      return new File(list, type.includes('mp4') ? 'meeting.m4a' : 'meeting.webm', { type })
    })
  }
  stop(): Promise<File[]> {
    clearInterval(this.timer)
    const { mr } = this.rows[this.rows.length - 1]
    return new Promise((resolve) => {
      const end = () => { this.stream.getTracks().forEach((t) => t.stop()); resolve(this.files()) }
      if (mr.state === 'inactive') return end()
      mr.onstop = end
      mr.stop()
    })
  }
}

/** How loud the microphone is, five times a second: 0.004 and up is somebody talking near it. Call the answer to stop */
export function watchLevel(stream: MediaStream, onLevel: (level: number) => void): () => void {
  const ctx = new AudioContext()
  const ear = ctx.createAnalyser()
  ear.fftSize = 4096
  ctx.createMediaStreamSource(stream).connect(ear)
  const at = new Float32Array(ear.fftSize)
  const timer = setInterval(() => {
    // a paused reader answers zeros, which isn't the same as silence
    if (ctx.state !== 'running') { ctx.resume().catch(() => {}); return }
    ear.getFloatTimeDomainData(at)
    let sum = 0
    for (const v of at) sum += Math.abs(v)
    onLevel(sum / at.length)
  }, 200)
  return () => { clearInterval(timer); ctx.close().catch(() => {}) }
}
