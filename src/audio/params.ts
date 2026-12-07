/**
 * Parâmetros do mixer e das ferramentas. São dados puros (serializáveis), aplicados
 * tanto no grafo em tempo real quanto no grafo offline da exportação, garantindo que
 * o arquivo exportado respeita exatamente os mesmos ajustes que o usuário ouve.
 */
export interface ChannelParams {
  /** Volume do fader: 0 a 1.5 (0% a 150%). */
  volume: number
  /** Ganho de ajuste em dB (-12 a +12). */
  trimDb: number
  mute: boolean
  solo: boolean
}

export interface GateParams {
  enabled: boolean
  thresholdDb: number
  rangeDb: number
  attackMs: number
  holdMs: number
  releaseMs: number
}

export interface EqBand {
  type: BiquadFilterType
  freq: number
  gainDb: number
  q: number
}

export interface EqParams {
  enabled: boolean
  highpass: boolean
  highpassFreq: number
  bands: EqBand[]
}

export interface CompressorParams {
  enabled: boolean
  thresholdDb: number
  ratio: number
  kneeDb: number
  attackMs: number
  releaseMs: number
  makeupDb: number
}

export interface LimiterParams {
  enabled: boolean
  ceilingDb: number
  releaseMs: number
}

export interface DeEsserParams {
  enabled: boolean
  /** Frequência central da região de sibilância. */
  frequencyHz: number
  thresholdDb: number
  /** Intensidade de 0 (off) a 1 (máximo). */
  amount: number
  attackMs: number
  releaseMs: number
}

export interface MixParams {
  voice: ChannelParams
  ambient: ChannelParams
  gate: GateParams
  eq: EqParams
  compressor: CompressorParams
  deEsser: DeEsserParams
  limiter: LimiterParams
  /** Ganho de saída em dB, antes do limiter. */
  outputDb: number
}

export const EQ_BAND_LABELS = ['Grave', 'Corpo', 'Médio', 'Presença', 'Brilho']

export function defaultMixParams(): MixParams {
  return {
    voice: { volume: 1, trimDb: 0, mute: false, solo: false },
    ambient: { volume: 0, trimDb: 0, mute: false, solo: false },
    gate: { enabled: false, thresholdDb: -50, rangeDb: -40, attackMs: 2, holdMs: 80, releaseMs: 150 },
    eq: {
      enabled: false,
      highpass: false,
      highpassFreq: 80,
      bands: [
        { type: 'lowshelf', freq: 120, gainDb: 0, q: 0.7 },
        { type: 'peaking', freq: 350, gainDb: 0, q: 1 },
        { type: 'peaking', freq: 1500, gainDb: 0, q: 1 },
        { type: 'peaking', freq: 4500, gainDb: 0, q: 1 },
        { type: 'highshelf', freq: 10000, gainDb: 0, q: 0.7 },
      ],
    },
    compressor: { enabled: false, thresholdDb: -20, ratio: 3, kneeDb: 6, attackMs: 5, releaseMs: 120, makeupDb: 0 },
    deEsser: { enabled: false, frequencyHz: 5600, thresholdDb: -32, amount: 0.35, attackMs: 3, releaseMs: 80 },
    limiter: { enabled: false, ceilingDb: -1, releaseMs: 80 },
    outputDb: 0,
  }
}

export const dbToGain = (db: number) => Math.pow(10, db / 20)

/** Ganho efetivo de cada canal levando em conta mute e solo. */
export function effectiveChannelGains(p: MixParams) {
  const anySolo = p.voice.solo || p.ambient.solo
  const g = (c: ChannelParams) => {
    if (c.mute) return 0
    if (anySolo && !c.solo) return 0
    return c.volume * dbToGain(c.trimDb)
  }
  return { voice: g(p.voice), ambient: g(p.ambient) }
}


export type VoicePresetId = 'natural' | 'studio' | 'podcast' | 'broadcast' | 'warm'

/** Presets leves e não destrutivos. O preset natural mantém toda a cadeia desligada. */
export function voicePreset(id: VoicePresetId): MixParams {
  const p = defaultMixParams()
  if (id === 'natural') return p

  p.eq.enabled = true
  p.eq.highpass = true
  p.eq.highpassFreq = id === 'broadcast' ? 85 : 75
  p.eq.bands = [
    { type: 'lowshelf', freq: 120, gainDb: id === 'warm' ? 0.8 : 0, q: 0.7 },
    { type: 'peaking', freq: 300, gainDb: id === 'broadcast' ? -1.5 : id === 'studio' ? -1.2 : -1, q: 0.9 },
    { type: 'peaking', freq: 1500, gainDb: id === 'studio' ? 0.2 : 0.3, q: 1 },
    { type: 'peaking', freq: 4300, gainDb: id === 'broadcast' ? 1.2 : id === 'studio' ? 1.0 : 0.7, q: 0.85 },
    { type: 'highshelf', freq: 10000, gainDb: id === 'broadcast' ? 0.6 : id === 'studio' ? 0.4 : 0.2, q: 0.7 },
  ]
  p.compressor = {
    enabled: true,
    thresholdDb: id === 'broadcast' ? -24 : id === 'studio' ? -23 : -21,
    ratio: id === 'broadcast' ? 2.8 : id === 'studio' ? 2.5 : 2.2,
    kneeDb: 9,
    attackMs: id === 'broadcast' ? 8 : 10,
    releaseMs: id === 'broadcast' ? 110 : 130,
    makeupDb: id === 'broadcast' ? 1.8 : id === 'studio' ? 1.2 : 1,
  }
  p.deEsser = {
    enabled: true,
    frequencyHz: id === 'warm' ? 6200 : 5600,
    thresholdDb: -33,
    amount: id === 'broadcast' ? 0.48 : id === 'studio' ? 0.28 : 0.35,
    attackMs: 3,
    releaseMs: 80,
  }
  p.limiter = { enabled: true, ceilingDb: -1.2, releaseMs: 100 }
  // O gate fica desligado por padrão para não cortar o começo/fim de palavras.
  return p
}
