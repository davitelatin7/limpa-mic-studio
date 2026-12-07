/**
 * DeepFilterNet3 (libDF de Rikorose/DeepFilterNet, MIT/Apache-2.0) compilado para
 * WebAssembly a partir do código oficial (feature `wasm`, tract como runtime ONNX).
 * O modelo DeepFilterNet3_onnx.tar.gz é o arquivo oficial do repositório.
 *
 * Roda em Web Worker (processamento de arquivos) e em Node (testes).
 */
import { initSync, df_create, df_get_frame_length, df_process_frame, df_set_atten_lim } from './dfn3/df.js'
import type { DenoiseCore } from './types.ts'

let initialized = false

/** Atraso medido por correlação cruzada com fala real: 1440 amostras (1 quadro + 2 de lookahead, 30 ms). */
export const DFN3_DELAY = 1440

export function createDfn3Core(
  wasm: ArrayBuffer | Uint8Array | WebAssembly.Module,
  modelTarGz: Uint8Array,
  attenLimDb = 100,
): DenoiseCore {
  if (!initialized) {
    initSync(wasm instanceof WebAssembly.Module ? wasm : new WebAssembly.Module(wasm as BufferSource))
    initialized = true
  }
  const st = df_create(modelTarGz, attenLimDb)
  const frameSize = df_get_frame_length(st)
  let alive = true
  return {
    id: 'dfn3',
    frameSize,
    algorithmicDelay: DFN3_DELAY,
    process(input, output) {
      if (!alive) throw new Error('DeepFilterNet3 destruído')
      output.set(df_process_frame(st, input))
      return -1
    },
    setAttenLim(db: number) {
      if (!alive) return
      df_set_atten_lim(st, Math.max(0, Math.min(100, db)))
    },
    destroy() {
      // A API wasm do libDF não expõe df_free; o estado é liberado com o Worker.
      alive = false
    },
  }
}
