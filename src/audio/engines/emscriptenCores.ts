/**
 * Carregadores mínimos para os binários WASM do RNNoise e do GTCRN.
 *
 * Os binários vêm de @sapphi-red/web-noise-suppressor (MIT), que por sua vez
 * empacota shiguredo/rnnoise-wasm (Apache-2.0, RNNoise BSD) e sapphi-red/gtcrn-wasm
 * (GTCRN, MIT). Escrevemos nosso próprio "glue" porque precisamos de acesso
 * quadro a quadro ao modelo para gerar, além da voz limpa, a faixa de resíduo
 * alinhada no tempo. Os imports exigidos pelos binários são apenas três funções
 * de runtime do Emscripten, implementadas abaixo.
 *
 * Este arquivo não usa APIs de DOM: roda em AudioWorkletGlobalScope, Worker e Node.
 */
import type { DenoiseCore } from './types.ts'

const F32 = 4

class HeapView {
  private memory: WebAssembly.Memory
  private f32: Float32Array
  private u8: Uint8Array
  constructor(memory: WebAssembly.Memory) {
    this.memory = memory
    this.f32 = new Float32Array(memory.buffer)
    this.u8 = new Uint8Array(memory.buffer)
  }
  private refresh() {
    if (this.f32.buffer !== this.memory.buffer) {
      this.f32 = new Float32Array(this.memory.buffer)
      this.u8 = new Uint8Array(this.memory.buffer)
    }
  }
  get F32() {
    this.refresh()
    return this.f32
  }
  get U8() {
    this.refresh()
    return this.u8
  }
  grow(requested: number): boolean {
    const current = this.memory.buffer.byteLength
    if (requested <= current) return true
    const pages = Math.ceil((requested - current) / 65536)
    try {
      this.memory.grow(pages)
      this.refresh()
      return true
    } catch {
      return false
    }
  }
}

function toModule(bytes: ArrayBuffer | Uint8Array | WebAssembly.Module): WebAssembly.Module {
  if (bytes instanceof WebAssembly.Module) return bytes
  return new WebAssembly.Module(bytes as BufferSource)
}

/* ------------------------------------------------------------------ RNNoise */

interface RnnoiseExports {
  memory: WebAssembly.Memory
  __wasm_call_ctors(): void
  emscripten_stack_init?(): void
  rnnoise_get_frame_size(): number
  rnnoise_create(model: number): number
  rnnoise_destroy(st: number): void
  rnnoise_process_frame(st: number, out: number, input: number): number
  malloc(size: number): number
  free(ptr: number): void
}

export function createRnnoiseCore(wasm: ArrayBuffer | Uint8Array | WebAssembly.Module): DenoiseCore {
  let heap: HeapView | null = null
  const env = {
    emscripten_memcpy_big: (dest: number, src: number, num: number) => {
      heap!.U8.copyWithin(dest, src, src + num)
    },
    emscripten_resize_heap: (requested: number) => (heap!.grow(requested >>> 0) ? 1 : 0),
    __assert_fail: () => {
      throw new Error('RNNoise: assertion failed')
    },
  }
  const instance = new WebAssembly.Instance(toModule(wasm), { env })
  const ex = instance.exports as unknown as RnnoiseExports
  heap = new HeapView(ex.memory)
  ex.emscripten_stack_init?.()
  ex.__wasm_call_ctors()

  const frameSize = ex.rnnoise_get_frame_size()
  const state = ex.rnnoise_create(0)
  const inPtr = ex.malloc(frameSize * F32)
  const outPtr = ex.malloc(frameSize * F32)
  if (!state || !inPtr || !outPtr) throw new Error('RNNoise: falha ao alocar memória')
  let alive = true

  return {
    id: 'rnnoise',
    frameSize,
    // RNNoise usa janela de 2×480 com overlap-add: atraso de um quadro (medido nos testes).
    algorithmicDelay: frameSize,
    process(input, output) {
      if (!alive) throw new Error('RNNoise destruído')
      const f32 = heap!.F32
      const inOff = inPtr / F32
      // O modelo espera escala de PCM 16 bits.
      for (let i = 0; i < frameSize; i++) f32[inOff + i] = input[i] * 32768
      const vad = ex.rnnoise_process_frame(state, outPtr, inPtr)
      const out = heap!.F32
      const outOff = outPtr / F32
      for (let i = 0; i < frameSize; i++) output[i] = out[outOff + i] / 32768
      return vad
    },
    destroy() {
      if (!alive) return
      alive = false
      ex.free(inPtr)
      ex.free(outPtr)
      ex.rnnoise_destroy(state)
    },
  }
}

/* -------------------------------------------------------------------- GTCRN */

/**
 * Exports minificados do gtcrn.wasm (mapeamento extraído do glue oficial do pacote):
 * c=memory, d=__wasm_call_ctors, e=gtcrn_create, f=free, g=gtcrn_destroy,
 * h=gtcrn_model_run, i=gtcrn_process (16 kHz), j=gtcrn_process_48k, k=malloc.
 * Imports: a.a=__assert_fail, a.b=emscripten_resize_heap.
 */
interface GtcrnExports {
  c: WebAssembly.Memory
  d(): void
  e(): number
  f(ptr: number): void
  g(st: number): void
  j(st: number, input: number, out: number): void
  k(size: number): number
}

const GTCRN_FRAME_48K = 768
/**
 * Atraso do GTCRN a 48 kHz (STFT a 16 kHz + reamostragem interna), medido por
 * correlação cruzada com fala real: pico nítido em 890 amostras (~18,5 ms).
 */
const GTCRN_DELAY = 890

export function createGtcrnCore(wasm: ArrayBuffer | Uint8Array | WebAssembly.Module): DenoiseCore {
  let heap: HeapView | null = null
  const imports = {
    a: {
      a: () => {
        throw new Error('GTCRN: assertion failed')
      },
      b: (requested: number) => (heap!.grow(requested >>> 0) ? 1 : 0),
    },
  }
  const instance = new WebAssembly.Instance(toModule(wasm), imports)
  const ex = instance.exports as unknown as GtcrnExports
  if (!(ex.c instanceof WebAssembly.Memory) || typeof ex.j !== 'function') {
    throw new Error('GTCRN: binário WASM com interface inesperada')
  }
  heap = new HeapView(ex.c)
  ex.d()
  const state = ex.e()
  const frameSize = GTCRN_FRAME_48K
  const inPtr = ex.k(frameSize * F32)
  const outPtr = ex.k(frameSize * F32)
  if (!state || !inPtr || !outPtr) throw new Error('GTCRN: falha ao alocar memória')
  let alive = true

  return {
    id: 'gtcrn',
    frameSize,
    // Valor medido nos testes por correlação cruzada (ver tests/engines.test.ts).
    algorithmicDelay: GTCRN_DELAY,
    process(input, output) {
      if (!alive) throw new Error('GTCRN destruído')
      heap!.F32.set(input, inPtr / F32)
      ex.j(state, inPtr, outPtr)
      const off = outPtr / F32
      output.set(heap!.F32.subarray(off, off + frameSize))
      return -1
    },
    destroy() {
      if (!alive) return
      alive = false
      ex.f(inPtr)
      ex.f(outPtr)
      ex.g(state)
    },
  }
}

