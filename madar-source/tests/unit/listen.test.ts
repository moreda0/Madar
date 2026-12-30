import { describe, expect, it } from 'vitest'
import { circling, features, silent, toText, unpack } from '../../src/listen/engine'
import vocab from '../../src/listen/vocab.json'
import files from '../../src/listen/files.json'
import { PIECE } from '../../src/listen/files'

describe('writing speech down on the device', () => {
  it('reads sound the way the model was taught to', () => {
    const sound = Float32Array.from({ length: 8000 }, (_, i) => 0.3 * Math.sin((i * i) / 40000) + 0.1 * Math.sin(i / 7))
    const f = features(sound)
    expect(f.frames).toBe(50)
    // from the model's reference front end (librosa)
    const want = [1.88, 1.802, -0.253, 4.145]
    ;[[0, 0], [10, 5], [25, 60], [49, 127]].forEach(([t, m], i) => expect(f.data[t * 128 + m]).toBeCloseTo(want[i], 2))
  })
  it('turns tokens back into words, single bytes included', () => {
    const id = (s: string) => vocab.indexOf(s)
    expect(toText([id('▁'), id('<0xD8>'), id('<0xA7>'), 3], vocab)).toBe('ا')
  })
  it('stops when the words go round in circles', () => {
    expect(circling([1, 2, 3, 4, 5])).toBe(-1)
    expect(circling([9, 7, 7, 7])).toBe(-1) // "لا لا لا" is normal talk
    expect(circling([9, 1, 2, 3, 4, 1, 2, 3, 4, 1, 2, 3, 4])).toBe(5)
  })
  it('skips a piece where nobody spoke', () => {
    expect(silent(new Float32Array(16000))).toBe(true)
    expect(silent(new Float32Array(16000).fill(0.05))).toBe(false)
    expect(silent(new Float32Array(16000).fill(0.001))).toBe(false) // faint talk isn't silence
  })
  it('unpacks 4-bit weights', () => {
    const file = new Uint8Array(24)
    file[0] = 0x9a // 10 then 9 -> +2, +1
    new DataView(file.buffer).setFloat32(16, 0.5, true)
    file.set([1, 0, 0, 0], 20)
    const out = unpack(file, { size: 12, unpack: [{ q: 0, s: 16, k: 2, n: 1, at: 0 }], copy: [{ from: 20, len: 4, at: 8 }] })
    expect([...out.slice(0, 2)]).toEqual([1, 0.5])
    expect(new Uint8Array(out.buffer)[8]).toBe(1)
  })
  it('has a sum for every piece of the download', () => {
    for (const f of Object.values(files)) expect(f.sha256.length).toBe(Math.ceil(f.size / PIECE))
  })
})
