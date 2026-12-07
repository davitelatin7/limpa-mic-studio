import { effectiveChannelGains, type MixParams } from './params.ts'

/**
 * Mixer de dois canais independentes:
 *   VOZ               ← saída neural (voz limpa)
 *   AMBIENTE ESTIMADO ← resíduo do modelo (original alinhado − voz)
 * Cada canal tem trim (dB), fader 0–150%, mute, solo e medidor pós-fader.
 * Com voz 100% e ambiente 100% a soma reconstrói o original (atrasado).
 */
export class AudioMixer {
  readonly voiceIn: GainNode
  readonly ambientIn: GainNode
  readonly output: GainNode
  readonly voiceMeter: AnalyserNode
  readonly ambientMeter: AnalyserNode
  private voiceGain: GainNode
  private ambientGain: GainNode
  private ctx: BaseAudioContext

  constructor(ctx: BaseAudioContext) {
    this.ctx = ctx
    this.voiceIn = ctx.createGain()
    this.ambientIn = ctx.createGain()
    this.voiceGain = ctx.createGain()
    this.ambientGain = ctx.createGain()
    this.output = ctx.createGain()
    this.voiceMeter = ctx.createAnalyser()
    this.ambientMeter = ctx.createAnalyser()
    for (const a of [this.voiceMeter, this.ambientMeter]) {
      a.fftSize = 2048
      a.smoothingTimeConstant = 0
    }
    this.voiceIn.connect(this.voiceGain).connect(this.output)
    this.ambientIn.connect(this.ambientGain).connect(this.output)
    this.voiceGain.connect(this.voiceMeter)
    this.ambientGain.connect(this.ambientMeter)
  }

  apply(p: MixParams, immediate = false) {
    const g = effectiveChannelGains(p)
    this.set(this.voiceGain.gain, g.voice, immediate)
    this.set(this.ambientGain.gain, g.ambient, immediate)
  }

  private set(param: AudioParam, v: number, immediate: boolean) {
    if (immediate || this.ctx instanceof OfflineAudioContext) param.value = v
    else param.setTargetAtTime(v, this.ctx.currentTime, 0.015)
  }

  disconnect() {
    for (const n of [this.voiceIn, this.ambientIn, this.voiceGain, this.ambientGain, this.output]) n.disconnect()
  }
}
