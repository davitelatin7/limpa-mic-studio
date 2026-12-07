import processorsUrl from './worklets/processors.ts?worker&url'
import Mp3Worker from './encoders/mp3.worker.ts?worker'
import { encodeWav, type WavDepth } from './encoders/wav.ts'
import { ProcessingGraph } from './ProcessingGraph.ts'
import type { MixParams } from './params.ts'

export type ExportFormat = 'wav' | 'webm' | 'mp3'

export interface ExportRequest {
  voice: Float32Array
  residual: Float32Array
  sampleRate: number
  params: MixParams
  format: ExportFormat
  wavDepth: WavDepth
  mp3Kbps: number
  fileName: string
  onProgress: (fraction: number, stage: string) => void
}

export interface ExportResult {
  blob: Blob
  fileName: string
  peakDb: number
  duration: number
}

export async function webmOpusSupported() {
  if (typeof AudioEncoder === 'undefined') return false
  try {
    const { canEncodeAudio } = await import('mediabunny')
    return await canEncodeAudio('opus', { numberOfChannels: 1, sampleRate: 48000 })
  } catch {
    return false
  }
}

/**
 * Renderiza a mixagem tratada num OfflineAudioContext com o MESMO grafo do tempo real
 * (mixer + gate + EQ + de-esser + compressor + ganho + limiter) e codifica no formato escolhido.
 * A entrada são as faixas de voz e resíduo já separadas pelo modelo neural; o original
 * nunca é exportado no lugar do resultado tratado.
 */
export async function renderMix(voice: Float32Array, residual: Float32Array, sampleRate: number, params: MixParams, onProgress?: (f: number) => void): Promise<AudioBuffer> {
  const length = voice.length
  const ctx = new OfflineAudioContext({ numberOfChannels: 1, length, sampleRate })
  await ctx.audioWorklet.addModule(processorsUrl)
  const graph = new ProcessingGraph(ctx)
  graph.apply(params, true)
  graph.output.connect(ctx.destination)
  const mk = (data: Float32Array, dest: AudioNode) => {
    const buf = ctx.createBuffer(1, length, sampleRate)
    buf.copyToChannel(data as Float32Array<ArrayBuffer>, 0)
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.connect(dest)
    src.start(0)
  }
  mk(voice, graph.voiceIn)
  mk(residual, graph.ambientIn)
  // progresso via suspend() em intervalos regulares
  const duration = length / sampleRate
  const steps = 20
  for (let i = 1; i < steps; i++) {
    const t = (duration * i) / steps
    const q = Math.floor((t * sampleRate) / 128) * 128 / sampleRate
    if (q <= 0 || q >= duration) continue
    ctx.suspend(q).then(() => {
      onProgress?.(i / steps)
      void ctx.resume()
    }).catch(() => {})
  }
  const rendered = await ctx.startRendering()
  graph.dispose()
  return rendered
}

function peakDbOf(data: Float32Array) {
  let p = 0
  for (let i = 0; i < data.length; i++) {
    const a = Math.abs(data[i])
    if (a > p) p = a
  }
  return p > 0 ? 20 * Math.log10(p) : -Infinity
}

export function sanitizeFileName(name: string) {
  const base = name.trim().replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').slice(0, 120)
  return base || 'limpa-mic'
}

export async function exportMix(req: ExportRequest): Promise<ExportResult> {
  req.onProgress(0, 'Renderizando mixagem')
  const rendered = await renderMix(req.voice, req.residual, req.sampleRate, req.params, (f) => req.onProgress(f * 0.6, 'Renderizando mixagem'))
  const data = rendered.getChannelData(0)
  const peakDb = peakDbOf(data)
  if (!Number.isFinite(peakDb)) throw new Error('A mixagem resultou em silêncio total. Verifique mute/solo e os volumes dos canais.')
  const base = sanitizeFileName(req.fileName)
  let blob: Blob
  let ext: string
  if (req.format === 'wav') {
    req.onProgress(0.7, 'Gerando WAV')
    blob = encodeWav([data], rendered.sampleRate, req.wavDepth)
    ext = 'wav'
  } else if (req.format === 'webm') {
    req.onProgress(0.65, 'Codificando Opus')
    blob = await encodeWebmOpus(rendered, (f) => req.onProgress(0.65 + f * 0.35, 'Codificando Opus'))
    ext = 'webm'
  } else {
    req.onProgress(0.65, 'Codificando MP3')
    blob = await encodeMp3([data], rendered.sampleRate, req.mp3Kbps, (f) => req.onProgress(0.65 + f * 0.35, 'Codificando MP3'))
    ext = 'mp3'
  }
  req.onProgress(1, 'Concluído')
  return { blob, fileName: `${base}.${ext}`, peakDb, duration: rendered.duration }
}

async function encodeWebmOpus(buffer: AudioBuffer, onProgress: (f: number) => void): Promise<Blob> {
  if (!(await webmOpusSupported())) throw new Error('Este navegador não oferece codificador Opus (WebCodecs). Use WAV ou MP3.')
  const { AudioBufferSource, BufferTarget, Output, WebMOutputFormat, QUALITY_HIGH } = await import('mediabunny')
  const output = new Output({ format: new WebMOutputFormat(), target: new BufferTarget() })
  const source = new AudioBufferSource({ codec: 'opus', quality: QUALITY_HIGH })
  output.addAudioTrack(source)
  await output.start()
  // envia em blocos de 1 s para respeitar o backpressure do codificador
  const sr = buffer.sampleRate
  const chunk = sr
  const data = buffer.getChannelData(0)
  for (let i = 0; i < buffer.length; i += chunk) {
    const n = Math.min(chunk, buffer.length - i)
    const part = new AudioBuffer({ length: n, numberOfChannels: 1, sampleRate: sr })
    part.copyToChannel(data.subarray(i, i + n), 0)
    await source.add(part)
    onProgress(i / buffer.length)
  }
  source.close()
  await output.finalize()
  const out = output.target.buffer
  if (!out) throw new Error('Falha ao finalizar o arquivo WebM')
  return new Blob([out], { type: 'audio/webm;codecs=opus' })
}

function encodeMp3(channels: Float32Array[], sampleRate: number, kbps: number, onProgress: (f: number) => void): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const w = new Mp3Worker()
    w.onmessage = (e) => {
      const m = e.data
      if (m.type === 'progress') onProgress(m.value)
      else if (m.type === 'done') {
        w.terminate()
        resolve(new Blob(m.parts, { type: 'audio/mpeg' }))
      } else {
        w.terminate()
        reject(new Error(m.message))
      }
    }
    w.onerror = (e) => {
      w.terminate()
      reject(new Error(e.message || 'Falha no codificador MP3'))
    }
    w.postMessage({ channels: channels.map((c) => c.slice()), sampleRate, kbps })
  })
}
