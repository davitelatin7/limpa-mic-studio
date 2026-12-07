import type { DenoiseCore } from './types.ts'

/**
 * Adapta um motor quadro-a-quadro (480 ou 768 amostras) para blocos de qualquer
 * tamanho (128 no AudioWorklet) e gera DUAS saídas perfeitamente alinhadas:
 *
 *   voz      = blend entre a saída neural e o original alinhado
 *   resíduo  = entrada original atrasada − voz (complementar)
 *
 * Latência total, determinística: frameSize (bufferização) + algorithmicDelay (modelo).
 * O sinal original é atrasado exatamente por essa latência antes da subtração,
 * de modo que voz + resíduo reconstrói o original (atrasado) amostra a amostra.
 * O resíduo é uma ESTIMATIVA do ambiente: tudo que o modelo removeu.
 */
export class StreamSeparator {
  readonly latency: number
  private core: DenoiseCore
  private frameIn: Float32Array
  private frameOut: Float32Array
  private fill = 0
  /** FIFO circular da voz processada. */
  private voiceRing: Float32Array
  private voiceRead = 0
  private voiceWrite = 0
  /** Linha de atraso do original. */
  private dryRing: Float32Array
  private dryPos = 0
  private bypass = false
  private strength = 0.85
  lastVad = -1

  constructor(core: DenoiseCore) {
    this.core = core
    const N = core.frameSize
    this.latency = N + core.algorithmicDelay
    this.frameIn = new Float32Array(N)
    this.frameOut = new Float32Array(N)
    // Capacidade folgada; pré-preenche N zeros para nunca faltar amostra.
    this.voiceRing = new Float32Array(N * 4 + 4096)
    this.voiceWrite = N
    this.dryRing = new Float32Array(this.latency + 1)
    this.setStrength(this.strength)
  }

  get engineId() {
    return this.core.id
  }

  /** Bypass mantém a latência (sem saltos de alinhamento): voz = original atrasado, resíduo = 0. */
  setBypass(v: boolean) {
    this.bypass = v
  }

  /**
   * Intensidade 0..1. Faz blend entre o sinal original alinhado e a voz denoised.
   * Isso não aplica pitch-shift, EQ ou compressão: apenas controla quanto do
   * resultado neural entra na saída. Em motores compatíveis, também regula
   * o limite máximo de atenuação do modelo.
   */
  setStrength(v: number) {
    this.strength = Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0.85))
    this.core.setAttenLim?.(this.strength * 30)
  }

  /**
   * Processa `input.length` amostras. `voiceOut` e `residualOut` precisam ter o mesmo tamanho.
   */
  process(input: Float32Array, voiceOut: Float32Array, residualOut: Float32Array) {
    const N = this.core.frameSize
    const ring = this.voiceRing
    const cap = ring.length
    const dry = this.dryRing
    const dryLen = dry.length
    for (let i = 0; i < input.length; i++) {
      const x = input[i]
      // acumula quadro
      this.frameIn[this.fill++] = x
      if (this.fill === N) {
        this.fill = 0
        this.lastVad = this.core.process(this.frameIn, this.frameOut)
        for (let k = 0; k < N; k++) {
          ring[this.voiceWrite] = this.frameOut[k]
          this.voiceWrite = (this.voiceWrite + 1) % cap
        }
      }
      // linha de atraso do original (latency amostras)
      dry[this.dryPos] = x
      const delayedIdx = (this.dryPos + 1) % dryLen
      const delayed = dry[delayedIdx]
      this.dryPos = delayedIdx

      const v = ring[this.voiceRead]
      ring[this.voiceRead] = 0
      this.voiceRead = (this.voiceRead + 1) % cap

      if (this.bypass || this.strength <= 0) {
        voiceOut[i] = delayed
        residualOut[i] = 0
      } else {
        // Crossfade linear preserva o pitch e a estrutura temporal do sinal original.
        // Menor intensidade mantém mais sinal original; maior intensidade prioriza a voz limpa.
        const cleaned = delayed + (v - delayed) * this.strength
        voiceOut[i] = cleaned
        residualOut[i] = delayed - cleaned
      }
    }
  }

  destroy() {
    this.core.destroy()
  }
}
