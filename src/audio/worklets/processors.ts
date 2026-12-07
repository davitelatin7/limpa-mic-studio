/**
 * Processadores AudioWorklet do Limpa Mic Studio (um único módulo).
 *
 *  - lms-separator : roda o modelo neural e entrega 3 saídas alinhadas
 *                    [0] voz limpa, [1] resíduo estimado (ambiente), [2] original atrasado
 *  - lms-gate      : noise gate com histerese, hold, ataque e release
 *  - lms-limiter   : limitador com lookahead (teto em dBFS) e medição de redução de ganho
 *  - lms-deesser   : redutor dinâmico de sibilância, sem alteração de pitch
 *
 * Este arquivo é empacotado separadamente pelo Vite (?worker&url) e carregado com
 * audioWorklet.addModule(). Ele roda tanto no AudioContext quanto no OfflineAudioContext.
 */
/// <reference path="./worklet-env.d.ts" />
import { createRnnoiseCore, createGtcrnCore } from '../engines/emscriptenCores.ts'
import { createDfn3Core } from '../engines/dfn3Core.ts'
import { StreamSeparator } from '../engines/StreamSeparator.ts'
import type { DenoiseCore, EngineId } from '../engines/types.ts'

// AudioWorkletGlobalScope não tem crypto em todos os navegadores; o runtime do
// DeepFilterNet (Rust/getrandom) só precisa de sementes para tabelas hash.
const g = globalThis as unknown as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }
if (!g.crypto || !g.crypto.getRandomValues) {
  g.crypto = {
    getRandomValues: (a: Uint8Array) => {
      for (let i = 0; i < a.length; i++) a[i] = (Math.random() * 256) | 0
      return a
    },
  }
}

export interface SeparatorOptions {
  engine: EngineId
  wasm: ArrayBuffer | WebAssembly.Module
  model?: ArrayBuffer
}

function buildCore(o: SeparatorOptions): DenoiseCore {
  switch (o.engine) {
    case 'rnnoise':
      return createRnnoiseCore(o.wasm)
    case 'gtcrn':
      return createGtcrnCore(o.wasm)
    case 'dfn3':
      if (!o.model) throw new Error('Modelo DeepFilterNet3 ausente')
      return createDfn3Core(o.wasm, new Uint8Array(o.model))
  }
}

class SeparatorProcessor extends AudioWorkletProcessor {
  private sep: StreamSeparator | null = null
  private mono = new Float32Array(128)
  private scratchV = new Float32Array(128)
  private scratchR = new Float32Array(128)
  private alive = true
  private reportEvery: number
  private counter = 0
  private busyAccum = 0
  private busyMax = 0

  constructor(options: { processorOptions: SeparatorOptions }) {
    super()
    this.reportEvery = Math.round(sampleRate / 128 / 10) // ~10 relatórios/s
    this.port.onmessage = (e: MessageEvent) => {
      const m = e.data as { type: string; value?: boolean | number }
      if (m.type === 'bypass') this.sep?.setBypass(!!m.value)
      if (m.type === 'strength' && typeof m.value === 'number') this.sep?.setStrength(m.value)
      if (m.type === 'destroy') this.destroy()
    }
    try {
      if (sampleRate !== 48000) throw new Error(`Os modelos exigem 48 kHz (contexto em ${sampleRate} Hz)`)
      const t0 = Date.now()
      this.sep = new StreamSeparator(buildCore(options.processorOptions))
      this.port.postMessage({ type: 'ready', latency: this.sep.latency, initMs: Date.now() - t0 })
    } catch (err) {
      this.port.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) })
    }
  }

  private destroy() {
    if (!this.alive) return
    this.alive = false
    this.sep?.destroy()
    this.sep = null
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    if (!this.alive) return false
    const input = inputs[0]
    const voice = outputs[0]?.[0]
    const resid = outputs[1]?.[0]
    const dry = outputs[2]?.[0]
    if (!voice || !this.sep) return true
    const n = voice.length
    if (this.mono.length !== n) {
      this.mono = new Float32Array(n)
      this.scratchV = new Float32Array(n)
      this.scratchR = new Float32Array(n)
    }
    // downmix para mono (entrada desconectada = silêncio, mantendo o relógio do modelo)
    const mono = this.mono
    if (!input || input.length === 0) mono.fill(0)
    else if (input.length === 1) mono.set(input[0])
    else {
      const k = 1 / input.length
      for (let i = 0; i < n; i++) {
        let s = 0
        for (let c = 0; c < input.length; c++) s += input[c][i]
        mono[i] = s * k
      }
    }
    const t0 = Date.now()
    this.sep.process(mono, this.scratchV, this.scratchR)
    const dt = Date.now() - t0
    voice.set(this.scratchV)
    if (resid) resid.set(this.scratchR)
    if (dry) for (let i = 0; i < n; i++) dry[i] = this.scratchV[i] + this.scratchR[i]

    this.busyAccum += dt
    if (dt > this.busyMax) this.busyMax = dt
    if (++this.counter >= this.reportEvery) {
      const budgetMs = (this.counter * n * 1000) / sampleRate
      this.port.postMessage({
        type: 'stats',
        vad: this.sep.lastVad,
        load: this.busyAccum / budgetMs,
      })
      this.counter = 0
      this.busyAccum = 0
      this.busyMax = 0
    }
    return true
  }
}

/* ------------------------------------------------------------------- Gate */

class GateProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'threshold', defaultValue: -50, minValue: -90, maxValue: 0, automationRate: 'k-rate' },
      { name: 'range', defaultValue: -40, minValue: -90, maxValue: 0, automationRate: 'k-rate' },
      { name: 'attack', defaultValue: 2, minValue: 0.1, maxValue: 100, automationRate: 'k-rate' },
      { name: 'hold', defaultValue: 80, minValue: 0, maxValue: 1000, automationRate: 'k-rate' },
      { name: 'release', defaultValue: 120, minValue: 5, maxValue: 2000, automationRate: 'k-rate' },
    ]
  }
  private env = 0
  private gain = 1
  private holdLeft = 0
  private open = false
  private counter = 0

  process(inputs: Float32Array[][], outputs: Float32Array[][], p: Record<string, Float32Array>): boolean {
    const input = inputs[0]
    const output = outputs[0]
    if (!output || output.length === 0) return true
    const n = output[0].length
    if (!input || input.length === 0) {
      for (const ch of output) ch.fill(0)
      return true
    }
    const thr = Math.pow(10, p.threshold[0] / 20)
    const closeThr = thr * 0.708 // histerese de 3 dB
    const floor = Math.pow(10, p.range[0] / 20)
    const atk = 1 - Math.exp(-1 / ((p.attack[0] / 1000) * sampleRate))
    const rel = 1 - Math.exp(-1 / ((p.release[0] / 1000) * sampleRate))
    const holdSamples = (p.hold[0] / 1000) * sampleRate
    const envRel = Math.exp(-1 / (0.02 * sampleRate))
    for (let i = 0; i < n; i++) {
      let peak = 0
      for (let c = 0; c < input.length; c++) {
        const a = Math.abs(input[c][i])
        if (a > peak) peak = a
      }
      this.env = peak > this.env ? peak : this.env * envRel
      if (this.env >= thr) {
        this.open = true
        this.holdLeft = holdSamples
      } else if (this.env < closeThr) {
        if (this.holdLeft > 0) this.holdLeft--
        else this.open = false
      }
      const target = this.open ? 1 : floor
      this.gain += (target - this.gain) * (target > this.gain ? atk : rel)
      for (let c = 0; c < output.length; c++) output[c][i] = (input[c] ?? input[0])[i] * this.gain
    }
    if (++this.counter >= 12) {
      this.counter = 0
      this.port.postMessage({ open: this.open, gainDb: 20 * Math.log10(Math.max(this.gain, 1e-6)) })
    }
    return true
  }
}

/* ---------------------------------------------------------------- Limiter */

const LOOKAHEAD_S = 0.005

class LimiterProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'ceiling', defaultValue: -1, minValue: -24, maxValue: 0, automationRate: 'k-rate' },
      { name: 'release', defaultValue: 80, minValue: 5, maxValue: 1000, automationRate: 'k-rate' },
    ]
  }
  private la = Math.max(1, Math.round(LOOKAHEAD_S * sampleRate))
  private delay: Float32Array[] = []
  private peaks = new Float32Array(this.la + 1)
  private pos = 0
  private gain = 1
  private minGain = 1
  private counter = 0

  process(inputs: Float32Array[][], outputs: Float32Array[][], p: Record<string, Float32Array>): boolean {
    const input = inputs[0]
    const output = outputs[0]
    if (!output || output.length === 0) return true
    const n = output[0].length
    const chs = output.length
    while (this.delay.length < chs) this.delay.push(new Float32Array(this.la + 1))
    const ceiling = Math.pow(10, p.ceiling[0] / 20)
    const rel = 1 - Math.exp(-1 / ((p.release[0] / 1000) * sampleRate))
    const atk = 1 - Math.exp(-1 / ((LOOKAHEAD_S / 4) * sampleRate))
    const L = this.la + 1
    for (let i = 0; i < n; i++) {
      let peak = 0
      for (let c = 0; c < chs; c++) {
        const x = input?.[c]?.[i] ?? input?.[0]?.[i] ?? 0
        this.delay[c][this.pos] = x
        const a = Math.abs(x)
        if (a > peak) peak = a
      }
      this.peaks[this.pos] = peak
      // pico máximo dentro da janela de lookahead
      let wmax = 0
      for (let k = 0; k < L; k++) if (this.peaks[k] > wmax) wmax = this.peaks[k]
      const target = wmax > ceiling ? ceiling / wmax : 1
      this.gain += (target - this.gain) * (target < this.gain ? atk : rel)
      if (this.gain < this.minGain) this.minGain = this.gain
      const readPos = (this.pos + 1) % L
      for (let c = 0; c < chs; c++) {
        let y = this.delay[c][readPos] * this.gain
        // segurança final: nunca ultrapassa o teto
        if (y > ceiling) y = ceiling
        else if (y < -ceiling) y = -ceiling
        output[c][i] = y
      }
      this.pos = readPos
    }
    if (++this.counter >= 12) {
      this.counter = 0
      this.port.postMessage({ reductionDb: 20 * Math.log10(Math.max(this.minGain, 1e-6)) })
      this.minGain = 1
    }
    return true
  }
}


/* ---------------------------------------------------------------- De-esser */

/**
 * Redutor dinâmico de sibilância. Separa uma banda alta por filtro complementar
 * de primeira ordem e reduz apenas essa banda quando o detector excede o limiar.
 * Não altera taxa, pitch ou duração; amount=0 é bypass matemático.
 */
class DeEsserProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'frequency', defaultValue: 5600, minValue: 3000, maxValue: 9000, automationRate: 'k-rate' },
      { name: 'threshold', defaultValue: -32, minValue: -60, maxValue: 0, automationRate: 'k-rate' },
      { name: 'amount', defaultValue: 0.35, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'attack', defaultValue: 3, minValue: 0.1, maxValue: 100, automationRate: 'k-rate' },
      { name: 'release', defaultValue: 80, minValue: 5, maxValue: 500, automationRate: 'k-rate' },
    ]
  }
  private low = 0
  private env = 0

  process(inputs: Float32Array[][], outputs: Float32Array[][], p: Record<string, Float32Array>): boolean {
    const input = inputs[0]
    const output = outputs[0]
    if (!output || output.length === 0) return true
    if (!input || input.length === 0) {
      for (const ch of output) ch.fill(0)
      return true
    }
    const n = output[0].length
    const cutoff = Math.min(9000, Math.max(3000, p.frequency[0]))
    const lp = 1 - Math.exp((-2 * Math.PI * cutoff) / sampleRate)
    const threshold = Math.pow(10, p.threshold[0] / 20)
    const amount = Math.max(0, Math.min(1, p.amount[0]))
    const attack = 1 - Math.exp(-1 / ((p.attack[0] / 1000) * sampleRate))
    const release = 1 - Math.exp(-1 / ((p.release[0] / 1000) * sampleRate))
    for (let i = 0; i < n; i++) {
      const x = input[0]?.[i] ?? 0
      this.low += lp * (x - this.low)
      const high = x - this.low
      const detector = Math.abs(high)
      this.env += (detector - this.env) * (detector > this.env ? attack : release)
      let gain = 1
      if (this.env > threshold && threshold > 0) {
        const ratio = 4
        gain = Math.pow(threshold / this.env, 1 - 1 / ratio)
      }
      const shapedGain = 1 - amount * (1 - gain)
      output[0][i] = this.low + high * shapedGain
      for (let c = 1; c < output.length; c++) output[c][i] = input[c]?.[i] ?? x
    }
    return true
  }
}

registerProcessor('lms-separator', SeparatorProcessor)
registerProcessor('lms-gate', GateProcessor)
registerProcessor('lms-limiter', LimiterProcessor)
registerProcessor('lms-deesser', DeEsserProcessor)
