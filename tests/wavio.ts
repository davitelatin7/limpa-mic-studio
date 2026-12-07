import { readFileSync, writeFileSync } from 'node:fs'

/** Leitor WAV mínimo (PCM 16/24/32, float32), retorna mono (média dos canais). */
export function readWavMono(path: string): { data: Float32Array; sampleRate: number } {
  const buf = readFileSync(path)
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  let off = 12
  let fmt = 1, ch = 1, sr = 48000, bits = 16
  let dataOff = -1, dataLen = 0
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4)
    const size = dv.getUint32(off + 4, true)
    if (id === 'fmt ') {
      fmt = dv.getUint16(off + 8, true)
      ch = dv.getUint16(off + 10, true)
      sr = dv.getUint32(off + 12, true)
      bits = dv.getUint16(off + 22, true)
      if (fmt === 0xfffe) fmt = dv.getUint16(off + 32, true)
    } else if (id === 'data') {
      dataOff = off + 8
      dataLen = Math.min(size, buf.length - dataOff)
    }
    off += 8 + size + (size & 1)
  }
  if (dataOff < 0) throw new Error('sem chunk data')
  const bps = bits / 8
  const frames = Math.floor(dataLen / (bps * ch))
  const out = new Float32Array(frames)
  for (let i = 0; i < frames; i++) {
    let s = 0
    for (let c = 0; c < ch; c++) {
      const p = dataOff + (i * ch + c) * bps
      if (fmt === 3) s += dv.getFloat32(p, true)
      else if (bits === 16) s += dv.getInt16(p, true) / 32768
      else if (bits === 24) s += ((dv.getUint8(p) | (dv.getUint8(p + 1) << 8) | (dv.getInt8(p + 2) << 16))) / 8388608
      else s += dv.getInt32(p, true) / 2147483648
    }
    out[i] = s / ch
  }
  return { data: out, sampleRate: sr }
}

export function writeWavMono(path: string, data: Float32Array, sampleRate = 48000) {
  const b = Buffer.alloc(44 + data.length * 2)
  b.write('RIFF', 0); b.writeUInt32LE(36 + data.length * 2, 4); b.write('WAVE', 8)
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(sampleRate, 24); b.writeUInt32LE(sampleRate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34)
  b.write('data', 36); b.writeUInt32LE(data.length * 2, 40)
  for (let i = 0; i < data.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(data[i] * 32767))), 44 + i * 2)
  writeFileSync(path, b)
}
