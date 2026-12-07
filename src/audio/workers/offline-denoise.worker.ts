/**
 * Worker de processamento de arquivos: roda o modelo neural fora da thread de
 * interface, mais rápido que o tempo real, e devolve voz e resíduo alinhados.
 */
import { createRnnoiseCore, createGtcrnCore } from '../engines/emscriptenCores.ts'
import { createDfn3Core } from '../engines/dfn3Core.ts'
import { StreamSeparator } from '../engines/StreamSeparator.ts'
import type { DenoiseCore, EngineId } from '../engines/types.ts'

export interface DenoiseJob {
  engine: EngineId
  wasm: ArrayBuffer | WebAssembly.Module
  model?: ArrayBuffer
  samples: Float32Array
  strength?: number
}
export type DenoiseWorkerMessage =
  | { type: 'progress'; value: number }
  | { type: 'done'; voice: Float32Array; residual: Float32Array; latency: number; ms: number }
  | { type: 'error'; message: string }

function build(job: DenoiseJob): DenoiseCore {
  if (job.engine === 'rnnoise') return createRnnoiseCore(job.wasm)
  if (job.engine === 'gtcrn') return createGtcrnCore(job.wasm)
  return createDfn3Core(job.wasm, new Uint8Array(job.model!))
}

self.onmessage = (e: MessageEvent<DenoiseJob>) => {
  const post = (m: DenoiseWorkerMessage, t?: Transferable[]) => (self as unknown as Worker).postMessage(m, t ?? [])
  try {
    const t0 = performance.now()
    const job = e.data
    const sep = new StreamSeparator(build(job))
    sep.setStrength(job.strength ?? 0.85)
    const L = sep.latency
    const src = job.samples
    const total = src.length + L
    const B = 4800
    const voice = new Float32Array(src.length)
    const residual = new Float32Array(src.length)
    const inBlock = new Float32Array(B)
    const vBlock = new Float32Array(B)
    const rBlock = new Float32Array(B)
    let lastReport = 0
    for (let pos = 0; pos < total; pos += B) {
      const n = Math.min(B, total - pos)
      inBlock.fill(0)
      if (pos < src.length) inBlock.set(src.subarray(pos, Math.min(pos + n, src.length)))
      sep.process(inBlock.subarray(0, n), vBlock.subarray(0, n), rBlock.subarray(0, n))
      // descarta as primeiras L amostras (latência) para alinhar com o original
      for (let i = 0; i < n; i++) {
        const outIdx = pos + i - L
        if (outIdx >= 0 && outIdx < src.length) {
          voice[outIdx] = vBlock[i]
          residual[outIdx] = rBlock[i]
        }
      }
      const prog = pos / total
      if (prog - lastReport > 0.01) {
        lastReport = prog
        post({ type: 'progress', value: prog })
      }
    }
    sep.destroy()
    post({ type: 'done', voice, residual, latency: L, ms: performance.now() - t0 }, [voice.buffer, residual.buffer])
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) })
  }
}
