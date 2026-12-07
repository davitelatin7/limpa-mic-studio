/** Codificação MP3 em Web Worker com @breezystack/lamejs (LGPL-3.0). */
import { Mp3Encoder } from '@breezystack/lamejs'

export interface Mp3Job {
  channels: Float32Array[]
  sampleRate: number
  kbps: number
}

self.onmessage = (e: MessageEvent<Mp3Job>) => {
  const post = (m: unknown) => (self as unknown as Worker).postMessage(m)
  try {
    const { channels, sampleRate, kbps } = e.data
    const numCh = Math.min(2, channels.length)
    const enc = new Mp3Encoder(numCh, sampleRate, kbps)
    const toI16 = (f: Float32Array) => {
      const o = new Int16Array(f.length)
      for (let i = 0; i < f.length; i++) {
        const x = Math.max(-1, Math.min(1, f[i]))
        o[i] = x < 0 ? x * 32768 : x * 32767
      }
      return o
    }
    const L = toI16(channels[0])
    const R = numCh > 1 ? toI16(channels[1]) : undefined
    const parts: Uint8Array[] = []
    const block = 1152 * 20
    for (let i = 0; i < L.length; i += block) {
      const out = enc.encodeBuffer(L.subarray(i, i + block), R?.subarray(i, i + block))
      if (out.length) parts.push(new Uint8Array(out))
      post({ type: 'progress', value: i / L.length })
    }
    const end = enc.flush()
    if (end.length) parts.push(new Uint8Array(end))
    post({ type: 'done', parts })
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) })
  }
}
