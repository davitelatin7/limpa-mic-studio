/**
 * Contrato comum dos motores neurais de redução de ruído.
 *
 * Todos os motores trabalham em mono, 48 kHz, com amostras float em [-1, 1].
 * O mesmo código roda no AudioWorklet (tempo real), no Web Worker (arquivos)
 * e no Node (testes automatizados).
 */
export type EngineId = 'rnnoise' | 'gtcrn' | 'dfn3'

export interface DenoiseCore {
  readonly id: EngineId
  /** Amostras por quadro processado. */
  readonly frameSize: number
  /**
   * Atraso algorítmico do modelo em amostras: a saída do índice `n`
   * corresponde à entrada do índice `n - algorithmicDelay`.
   * Medido empiricamente nos testes (tests/engines.test.ts).
   */
  readonly algorithmicDelay: number
  /** Processa exatamente `frameSize` amostras. Retorna probabilidade de voz (0..1) quando o modelo fornece, senão -1. */
  process(input: Float32Array, output: Float32Array): number
  /** Limite opcional de atenuação em dB (suportado por DeepFilterNet). */
  setAttenLim?(db: number): void
  destroy(): void
}

export const ENGINE_SAMPLE_RATE = 48000

export interface EngineInfo {
  id: EngineId
  name: string
  short: string
  description: string
  realtime: boolean
  license: string
}

export const ENGINE_INFO: Record<EngineId, EngineInfo> = {
  rnnoise: {
    id: 'rnnoise',
    name: 'RNNoise',
    short: 'RNNoise',
    description: 'Rede recorrente leve (Xiph). Baixa latência e baixo consumo de CPU.',
    realtime: true,
    license: 'BSD-3-Clause (modelo) · Apache-2.0 (build WASM)',
  },
  gtcrn: {
    id: 'gtcrn',
    name: 'GTCRN',
    short: 'GTCRN',
    description: 'Rede convolucional-recorrente de 2024 com melhor preservação da voz.',
    realtime: true,
    license: 'MIT',
  },
  dfn3: {
    id: 'dfn3',
    name: 'DeepFilterNet3',
    short: 'DFN3',
    description: 'Filtragem profunda full-band. Maior qualidade, mais CPU. Usado no processamento de arquivos.',
    realtime: false,
    license: 'MIT / Apache-2.0',
  },
}
