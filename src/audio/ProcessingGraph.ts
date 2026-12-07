import { AudioMixer } from './AudioMixer.ts'
import { ToolsChain } from './ToolsChain.ts'
import type { MixParams } from './params.ts'

/**
 * Mixer + ferramentas, montados sobre qualquer BaseAudioContext. É usado tanto no
 * contexto em tempo real quanto no OfflineAudioContext da exportação.
 */
export class ProcessingGraph {
  readonly mixer: AudioMixer
  readonly tools: ToolsChain
  readonly output: GainNode

  constructor(ctx: BaseAudioContext) {
    this.mixer = new AudioMixer(ctx)
    this.tools = new ToolsChain(ctx)
    this.mixer.output.connect(this.tools.input)
    this.output = this.tools.output
  }

  get voiceIn() {
    return this.mixer.voiceIn
  }
  get ambientIn() {
    return this.mixer.ambientIn
  }

  apply(p: MixParams, immediate = false) {
    this.mixer.apply(p, immediate)
    this.tools.apply(p)
  }

  dispose() {
    this.mixer.disconnect()
    this.tools.dispose()
  }
}
