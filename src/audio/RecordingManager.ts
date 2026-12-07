/**
 * Grava o áudio PROCESSADO (pós-mixer e pós-ferramentas) a partir de um
 * MediaStreamAudioDestinationNode dedicado, com MediaRecorder.
 */
export type RecorderState = 'idle' | 'recording' | 'paused'

export interface Recording {
  id: string
  name: string
  blob: Blob
  url: string
  mimeType: string
  duration: number
  createdAt: number
  engine: string
}

const CANDIDATES = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm']

export function pickRecorderMime(): string {
  if (typeof MediaRecorder === 'undefined') return ''
  return CANDIDATES.find((m) => MediaRecorder.isTypeSupported(m)) ?? ''
}

export class RecordingManager {
  private recorder: MediaRecorder | null = null
  private chunks: Blob[] = []
  private startedAt = 0
  private accumulated = 0
  state: RecorderState = 'idle'

  static supported() {
    return typeof MediaRecorder !== 'undefined'
  }

  /** Tempo efetivamente gravado (exclui pausas), em segundos. */
  get elapsed() {
    if (this.state === 'recording') return (this.accumulated + performance.now() - this.startedAt) / 1000
    return this.accumulated / 1000
  }

  start(stream: MediaStream) {
    if (this.state !== 'idle') throw new Error('Já existe uma gravação em andamento')
    const mimeType = pickRecorderMime()
    this.recorder = new MediaRecorder(stream, { mimeType: mimeType || undefined, audioBitsPerSecond: 192000 })
    this.chunks = []
    this.recorder.ondataavailable = (e) => {
      if (e.data.size > 0) this.chunks.push(e.data)
    }
    this.recorder.start(250)
    this.accumulated = 0
    this.startedAt = performance.now()
    this.state = 'recording'
  }

  pause() {
    if (this.state !== 'recording' || !this.recorder) return
    this.recorder.pause()
    this.accumulated += performance.now() - this.startedAt
    this.state = 'paused'
  }

  resume() {
    if (this.state !== 'paused' || !this.recorder) return
    this.recorder.resume()
    this.startedAt = performance.now()
    this.state = 'recording'
  }

  /** Finaliza e devolve o arquivo gravado. */
  stop(): Promise<{ blob: Blob; duration: number; mimeType: string }> {
    const rec = this.recorder
    if (!rec || this.state === 'idle') return Promise.reject(new Error('Nenhuma gravação ativa'))
    const duration = this.elapsed
    return new Promise((resolve, reject) => {
      rec.onstop = () => {
        const mimeType = rec.mimeType || this.chunks[0]?.type || 'audio/webm'
        const blob = new Blob(this.chunks, { type: mimeType })
        this.chunks = []
        this.recorder = null
        this.state = 'idle'
        this.accumulated = 0
        if (blob.size === 0) reject(new Error('A gravação não gerou dados.'))
        else resolve({ blob, duration, mimeType })
      }
      rec.onerror = () => reject(new Error('Falha no MediaRecorder'))
      rec.stop()
    })
  }

  /** Cancela sem gerar arquivo. */
  cancel() {
    if (this.recorder && this.state !== 'idle') {
      this.recorder.ondataavailable = null
      this.recorder.onstop = null
      try {
        this.recorder.stop()
      } catch {
        /* já parado */
      }
    }
    this.recorder = null
    this.chunks = []
    this.state = 'idle'
    this.accumulated = 0
  }
}
