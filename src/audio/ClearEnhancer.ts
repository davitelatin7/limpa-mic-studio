/**
 * Integração lazy do Clear: redução neural de ruído + desreverberação para arquivos.
 * O modelo só é carregado quando o usuário escolhe o modo Studio IA.
 */

export interface ClearEnhanceResult {
  samples: Float32Array
  measuredLUFS?: number
  measuredTruePeakDBFS?: number
  realtimeFactor?: number
}

interface ClearInstance {
  enhance(
    samples: Float32Array,
    sampleRate: number,
    options?: { strength?: number; targetLUFS?: string | number | null },
  ): Promise<ClearEnhanceResult>
  dispose(): void
}

let clearPromise: Promise<ClearInstance> | null = null
let clearInstance: ClearInstance | null = null

export async function loadClearEnhancer(onProgress?: (fraction: number) => void): Promise<ClearInstance> {
  if (!clearPromise) {
    clearPromise = import('@desert-ant-labs/clear').then(async ({ Clear }) => {
      const instance = await Clear.load({
        onProgress: (fraction: number) => onProgress?.(Math.max(0, Math.min(1, fraction))),
      })
      clearInstance = instance as unknown as ClearInstance
      return clearInstance
    }).catch((error) => {
      clearPromise = null
      throw error
    })
  }
  return clearPromise
}

export async function enhanceWithClear(
  input: Float32Array,
  strength: number,
  onLoadProgress?: (fraction: number) => void,
): Promise<ClearEnhanceResult> {
  const clear = await loadClearEnhancer(onLoadProgress)
  // Desliga a normalização/masterização do SDK para não alterar o nível original.
  // strength mistura o sinal tratado com o original e permite preservar a textura da voz.
  return clear.enhance(input, 48_000, {
    strength: Math.max(0, Math.min(1, strength)),
    targetLUFS: null,
  })
}

export function disposeClearEnhancer() {
  clearInstance?.dispose()
  clearInstance = null
  clearPromise = null
}
