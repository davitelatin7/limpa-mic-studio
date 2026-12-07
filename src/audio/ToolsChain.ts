import { dbToGain, type MixParams } from './params.ts'

/**
 * Cadeia de ferramentas aplicada à mixagem:
 *   Gate → Filtro passa-altas → EQ 5 bandas → De-esser → Compressor (+ makeup) → Ganho de saída → Limiter
 * Ferramentas desativadas são removidas do caminho do sinal (bypass real).
 */
export class ToolsChain {
  readonly input: GainNode
  readonly output: GainNode
  readonly gate: AudioWorkletNode
  readonly highpass: BiquadFilterNode
  readonly bands: BiquadFilterNode[]
  readonly compressor: DynamicsCompressorNode
  readonly deEsser: AudioWorkletNode
  readonly makeup: GainNode
  readonly outGain: GainNode
  readonly limiter: AudioWorkletNode
  private ctx: BaseAudioContext
  private wiredKey = ''
  gateState = { open: true, gainDb: 0 }
  limiterReductionDb = 0

  constructor(ctx: BaseAudioContext) {
    this.ctx = ctx
    this.input = ctx.createGain()
    this.output = ctx.createGain()
    this.gate = new AudioWorkletNode(ctx, 'lms-gate', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit' })
    this.highpass = ctx.createBiquadFilter()
    this.highpass.type = 'highpass'
    this.highpass.Q.value = 0.707
    this.bands = Array.from({ length: 5 }, () => ctx.createBiquadFilter())
    this.compressor = ctx.createDynamicsCompressor()
    this.deEsser = new AudioWorkletNode(ctx, 'lms-deesser', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit' })
    this.makeup = ctx.createGain()
    this.outGain = ctx.createGain()
    this.limiter = new AudioWorkletNode(ctx, 'lms-limiter', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit' })
    this.gate.port.onmessage = (e) => (this.gateState = e.data)
    this.limiter.port.onmessage = (e) => (this.limiterReductionDb = e.data.reductionDb)
  }

  apply(p: MixParams) {
    const now = this.ctx.currentTime
    const set = (param: AudioParam, v: number) => {
      if (this.ctx instanceof OfflineAudioContext) param.value = v
      else param.setTargetAtTime(v, now, 0.01)
    }
    const gp = this.gate.parameters
    gp.get('threshold')!.value = p.gate.thresholdDb
    gp.get('range')!.value = p.gate.rangeDb
    gp.get('attack')!.value = p.gate.attackMs
    gp.get('hold')!.value = p.gate.holdMs
    gp.get('release')!.value = p.gate.releaseMs

    set(this.highpass.frequency, p.eq.highpassFreq)
    p.eq.bands.forEach((b, i) => {
      const f = this.bands[i]
      f.type = b.type
      set(f.frequency, b.freq)
      set(f.gain, b.gainDb)
      set(f.Q, b.q)
    })
    const c = this.compressor
    c.threshold.value = p.compressor.thresholdDb
    c.ratio.value = p.compressor.ratio
    c.knee.value = p.compressor.kneeDb
    c.attack.value = p.compressor.attackMs / 1000
    c.release.value = p.compressor.releaseMs / 1000
    set(this.makeup.gain, dbToGain(p.compressor.makeupDb))
    const dp = this.deEsser.parameters
    dp.get('frequency')!.value = p.deEsser.frequencyHz
    dp.get('threshold')!.value = p.deEsser.thresholdDb
    dp.get('amount')!.value = p.deEsser.amount
    dp.get('attack')!.value = p.deEsser.attackMs
    dp.get('release')!.value = p.deEsser.releaseMs
    set(this.outGain.gain, dbToGain(p.outputDb))
    const lp = this.limiter.parameters
    lp.get('ceiling')!.value = p.limiter.ceilingDb
    lp.get('release')!.value = p.limiter.releaseMs
    this.rewire(p)
  }

  /** Reconecta a cadeia incluindo apenas as ferramentas ativas. */
  private rewire(p: MixParams) {
    const key = [p.gate.enabled, p.eq.enabled, p.eq.highpass, p.deEsser.enabled, p.compressor.enabled, p.limiter.enabled].join()
    if (key === this.wiredKey) return
    this.wiredKey = key
    const nodes: AudioNode[] = [this.input]
    if (p.gate.enabled) nodes.push(this.gate)
    if (p.eq.enabled) {
      if (p.eq.highpass) nodes.push(this.highpass)
      nodes.push(...this.bands)
    }
    if (p.deEsser.enabled) nodes.push(this.deEsser)
    if (p.compressor.enabled) nodes.push(this.compressor, this.makeup)
    nodes.push(this.outGain)
    if (p.limiter.enabled) nodes.push(this.limiter)
    nodes.push(this.output)
    for (const n of [this.input, this.gate, this.highpass, ...this.bands, this.deEsser, this.compressor, this.makeup, this.outGain, this.limiter]) n.disconnect()
    for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1])
  }

  get compressorReductionDb() {
    return this.compressor.reduction
  }

  dispose() {
    for (const n of [this.input, this.gate, this.highpass, ...this.bands, this.deEsser, this.compressor, this.makeup, this.outGain, this.limiter, this.output]) n.disconnect()
    this.gate.port.onmessage = null
    this.limiter.port.onmessage = null
  }
}
