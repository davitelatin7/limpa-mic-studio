/** Codificador WAV (PCM 16/24 bits inteiro ou 32 bits float), sem dependências. */
export type WavDepth = 16 | 24 | 32

export function encodeWav(channels: Float32Array[], sampleRate: number, depth: WavDepth = 24): Blob {
  const numCh = channels.length
  const frames = channels[0]?.length ?? 0
  const bps = depth / 8
  const dataSize = frames * numCh * bps
  const buf = new ArrayBuffer(44 + dataSize)
  const dv = new DataView(buf)
  const w = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i))
  }
  w(0, 'RIFF')
  dv.setUint32(4, 36 + dataSize, true)
  w(8, 'WAVE')
  w(12, 'fmt ')
  dv.setUint32(16, 16, true)
  dv.setUint16(20, depth === 32 ? 3 : 1, true) // 3 = IEEE float
  dv.setUint16(22, numCh, true)
  dv.setUint32(24, sampleRate, true)
  dv.setUint32(28, sampleRate * numCh * bps, true)
  dv.setUint16(32, numCh * bps, true)
  dv.setUint16(34, depth, true)
  w(36, 'data')
  dv.setUint32(40, dataSize, true)
  let o = 44
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < numCh; c++) {
      const x = Math.max(-1, Math.min(1, channels[c][i]))
      if (depth === 16) {
        dv.setInt16(o, Math.round(x < 0 ? x * 32768 : x * 32767), true)
      } else if (depth === 24) {
        const v = Math.round(x < 0 ? x * 8388608 : x * 8388607)
        dv.setUint8(o, v & 0xff)
        dv.setUint8(o + 1, (v >> 8) & 0xff)
        dv.setUint8(o + 2, (v >> 16) & 0xff)
      } else {
        dv.setFloat32(o, channels[c][i], true)
      }
      o += bps
    }
  }
  return new Blob([buf], { type: 'audio/wav' })
}
