import rnnoiseUrl from './wasm/rnnoise.wasm?url'
import rnnoiseSimdUrl from './wasm/rnnoise_simd.wasm?url'
import gtcrnUrl from './wasm/gtcrn.wasm?url'
import DenoiseWorker from './workers/offline-denoise.worker.ts?worker'
import type { DenoiseJob, DenoiseWorkerMessage } from './workers/offline-denoise.worker.ts'
import type { EngineId } from './engines/types.ts'
import type { SeparatorOptions } from './worklets/processors.ts'

const DFN3_BASE = `${import.meta.env.BASE_URL}models/dfn3/`

export interface EngineAssets {
  wasm: ArrayBuffer
  /** Módulo compilado de forma assíncrona na thread principal (evita compilar no áudio). */
  module: WebAssembly.Module
  model?: ArrayBuffer
}

export type ProgressFn = (fraction: number, label: string) => void

/** Detecta suporte a WebAssembly SIMD (mesmo teste usado pelo build oficial do rnnoise-wasm). */
function simdSupported() {
  try {
    return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]))
  } catch {
    return false
  }
}

async function fetchWithProgress(url: string, onBytes: (loaded: number, total: number) => void): Promise<ArrayBuffer> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Falha ao baixar ${url} (HTTP ${res.status})`)
  const total = Number(res.headers.get('content-length')) || 0
  if (!res.body) {
    const buf = await res.arrayBuffer()
    onBytes(buf.byteLength, buf.byteLength)
    return buf
  }
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let loaded = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    loaded += value.byteLength
    onBytes(loaded, total)
  }
  const out = new Uint8Array(loaded)
  let off = 0
  for (const c of chunks) {
    out.set(c, off)
    off += c.byteLength
  }
  return out.buffer
}

/**
 * Carrega os modelos neurais (com progresso), cria os nós de tempo real e
 * processa arquivos em Web Worker. Nenhum áudio sai do navegador.
 */
export class NoiseReductionEngine {
  private cache = new Map<EngineId, Promise<EngineAssets>>()

  loadAssets(engine: EngineId, onProgress?: ProgressFn): Promise<EngineAssets> {
    let p = this.cache.get(engine)
    if (!p) {
      p = this.download(engine, onProgress)
      this.cache.set(engine, p)
      p.catch(() => this.cache.delete(engine))
    }
    return p
  }

  private async download(engine: EngineId, onProgress?: ProgressFn): Promise<EngineAssets> {
    if (engine === 'rnnoise') {
      const url = simdSupported() ? rnnoiseSimdUrl : rnnoiseUrl
      const wasm = await fetchWithProgress(url, (l, t) => onProgress?.(t ? l / t : 0, 'RNNoise'))
      return { wasm, module: await WebAssembly.compile(wasm) }
    }
    if (engine === 'gtcrn') {
      const wasm = await fetchWithProgress(gtcrnUrl, (l, t) => onProgress?.(t ? l / t : 0, 'GTCRN'))
      return { wasm, module: await WebAssembly.compile(wasm) }
    }
    // DeepFilterNet3: runtime (~8,6 MB) + modelo (~8 MB)
    const sizes = { wasm: 8_632_836, model: 7_983_136 }
    let wl = 0
    let ml = 0
    const report = () => onProgress?.((wl + ml) / (sizes.wasm + sizes.model), 'DeepFilterNet3')
    const [wasm, model] = await Promise.all([
      fetchWithProgress(`${DFN3_BASE}df_bg.wasm`, (l, t) => {
        if (t) sizes.wasm = t
        wl = l
        report()
      }),
      fetchWithProgress(`${DFN3_BASE}DeepFilterNet3_onnx.bin`, (l, t) => {
        if (t) sizes.model = t
        ml = l
        report()
      }),
    ])
    const head = new Uint8Array(model, 0, 2)
    if (head[0] !== 0x1f || head[1] !== 0x8b) throw new Error('Arquivo do modelo DeepFilterNet3 corrompido (gzip esperado)')
    onProgress?.(1, 'Compilando DeepFilterNet3')
    return { wasm, module: await WebAssembly.compile(wasm), model }
  }

  /**
   * Cria o nó do separador neural (1 entrada, 3 saídas: voz, resíduo, original alinhado).
   * Resolve quando o modelo estiver inicializado dentro do AudioWorklet.
   */
  async createSeparatorNode(ctx: BaseAudioContext, engine: EngineId, assets: EngineAssets): Promise<{ node: AudioWorkletNode; latency: number }> {
    const make = (wasm: ArrayBuffer | WebAssembly.Module) => {
      const processorOptions: SeparatorOptions = { engine, wasm, model: assets.model }
      return new AudioWorkletNode(ctx, 'lms-separator', {
        numberOfInputs: 1,
        numberOfOutputs: 3,
        outputChannelCount: [1, 1, 1],
        channelCount: 1,
        channelCountMode: 'explicit',
        channelInterpretation: 'speakers',
        processorOptions,
      })
    }
    // Preferimos enviar o módulo já compilado (evita compilar na thread de áudio).
    // Se o navegador não aceitar clonar WebAssembly.Module para o worklet, enviamos os bytes.
    let node: AudioWorkletNode
    try {
      node = make(assets.module)
    } catch {
      node = make(assets.wasm)
    }
    const latency = await new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Tempo esgotado ao iniciar o modelo neural')), 20000)
      node.port.onmessage = (e) => {
        if (e.data.type === 'ready') {
          clearTimeout(timer)
          resolve(e.data.latency as number)
        } else if (e.data.type === 'error') {
          clearTimeout(timer)
          reject(new Error(e.data.message))
        }
      }
    })
    return { node, latency }
  }

  /** Processa um sinal mono de 48 kHz em Web Worker. */
  processOffline(
    engine: EngineId,
    assets: EngineAssets,
    samples: Float32Array,
    onProgress?: (f: number) => void,
    signal?: AbortSignal,
    strength = 0.85,
  ): Promise<{ voice: Float32Array; residual: Float32Array; latency: number; ms: number }> {
    return new Promise((resolve, reject) => {
      const worker = new DenoiseWorker()
      const cleanup = () => worker.terminate()
      signal?.addEventListener('abort', () => {
        cleanup()
        reject(new DOMException('Processamento cancelado', 'AbortError'))
      })
      worker.onmessage = (e: MessageEvent<DenoiseWorkerMessage>) => {
        const m = e.data
        if (m.type === 'progress') onProgress?.(m.value)
        else if (m.type === 'done') {
          cleanup()
          resolve(m)
        } else {
          cleanup()
          reject(new Error(m.message))
        }
      }
      worker.onerror = (e) => {
        cleanup()
        reject(new Error(e.message || 'Falha no worker de processamento'))
      }
      const copy = samples.slice()
      const job: DenoiseJob = { engine, wasm: assets.module, model: assets.model, samples: copy, strength }
      worker.postMessage(job, [copy.buffer])
    })
  }
}
