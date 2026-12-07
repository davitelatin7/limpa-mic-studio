export const ACCEPTED_EXTENSIONS = ['.wav', '.mp3', '.m4a', '.aac', '.ogg', '.oga', '.opus', '.webm', '.flac', '.mp4']
export const ACCEPT_ATTR = [...ACCEPTED_EXTENSIONS, 'audio/*'].join(',')
export const MAX_IMPORT_BYTES = 500 * 1024 * 1024

export interface ImportedAudio {
  name: string
  buffer: AudioBuffer
  /** Caminho de decodificação efetivamente usado. */
  decoder: 'nativo' | 'mediabunny'
}

/**
 * Importa um arquivo de áudio:
 *  1. decodeAudioData nativo do navegador;
 *  2. se falhar, demultiplexa o contêiner com mediabunny e decodifica via WebCodecs.
 * Se nenhum caminho conseguir decodificar, o formato é reportado como não suportado
 * neste navegador (nunca fingimos suporte).
 */
export async function importAudioFile(file: File, ctx: BaseAudioContext): Promise<ImportedAudio> {
  if (file.size === 0) throw new Error('Arquivo vazio.')
  if (file.size > MAX_IMPORT_BYTES) throw new Error('Arquivo muito grande (limite de 500 MB).')
  const bytes = await file.arrayBuffer()
  try {
    const buffer = await ctx.decodeAudioData(bytes.slice(0))
    if (buffer.length === 0) throw new Error('sem amostras')
    return { name: file.name, buffer, decoder: 'nativo' }
  } catch {
    // segue para o caminho alternativo
  }
  try {
    const buffer = await decodeWithMediabunny(file)
    return { name: file.name, buffer, decoder: 'mediabunny' }
  } catch (err) {
    const ext = file.name.split('.').pop()?.toUpperCase() ?? '?'
    throw new Error(`Não foi possível decodificar este arquivo (${ext}) neste navegador. ${err instanceof Error ? err.message : ''}`.trim())
  }
}

async function decodeWithMediabunny(file: File): Promise<AudioBuffer> {
  // carregado sob demanda: só é necessário quando o decodificador nativo falha
  const { ALL_FORMATS, AudioBufferSink, BlobSource, Input } = await import('mediabunny')
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) })
  try {
    const track = await input.getPrimaryAudioTrack()
    if (!track) throw new Error('Nenhuma faixa de áudio encontrada.')
    if (!(await track.canDecode())) throw new Error(`Codec ${track.codec ?? 'desconhecido'} sem decodificador disponível.`)
    const sink = new AudioBufferSink(track)
    const parts: AudioBuffer[] = []
    for await (const wrapped of sink.buffers()) parts.push(wrapped.buffer)
    if (parts.length === 0) throw new Error('Nenhuma amostra decodificada.')
    const sr = parts[0].sampleRate
    const ch = parts[0].numberOfChannels
    const len = parts.reduce((s, b) => s + b.length, 0)
    const out = new AudioBuffer({ length: len, numberOfChannels: ch, sampleRate: sr })
    let off = 0
    for (const b of parts) {
      for (let c = 0; c < ch; c++) out.copyToChannel(b.getChannelData(Math.min(c, b.numberOfChannels - 1)), c, off)
      off += b.length
    }
    return out
  } finally {
    input.dispose?.()
  }
}

/** Converte qualquer AudioBuffer para mono 48 kHz usando o reamostrador do próprio navegador. */
export async function toMono48k(buffer: AudioBuffer): Promise<Float32Array> {
  const len = Math.ceil((buffer.duration * 48000))
  const off = new OfflineAudioContext({ numberOfChannels: 1, length: len, sampleRate: 48000 })
  const src = off.createBufferSource()
  src.buffer = buffer
  src.connect(off.destination)
  src.start()
  const rendered = await off.startRendering()
  return rendered.getChannelData(0).slice()
}
