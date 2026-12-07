/**
 * Gerencia dispositivos de entrada: permissão, enumeração, seleção, captura,
 * desconexão e remoção física do dispositivo.
 */
export interface MicDevice {
  deviceId: string
  label: string
  groupId: string
  isDefault: boolean
}

export interface CaptureOptions {
  echoCancellation: boolean
  noiseSuppression: boolean
  autoGainControl: boolean
}

export const DEFAULT_CAPTURE: CaptureOptions = {
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
}

export type PermissionStateX = 'unknown' | 'prompt' | 'granted' | 'denied' | 'unsupported'

export class MicError extends Error {
  readonly code: 'denied' | 'notfound' | 'busy' | 'overconstrained' | 'insecure' | 'unsupported' | 'unknown'
  constructor(code: MicError['code'], message: string) {
    super(message)
    this.code = code
  }
}

function describe(err: unknown): MicError {
  if (err instanceof MicError) return err
  const name = (err as { name?: string })?.name
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return new MicError('denied', 'Permissão de microfone negada. Libere o acesso nas configurações do site (ícone de cadeado na barra de endereço).')
    case 'NotFoundError':
      return new MicError('notfound', 'Nenhum microfone encontrado. Conecte um dispositivo e clique em atualizar.')
    case 'NotReadableError':
      return new MicError('busy', 'O microfone está em uso por outro aplicativo ou falhou no sistema operacional.')
    case 'OverconstrainedError':
      return new MicError('overconstrained', 'O dispositivo selecionado não está mais disponível.')
    default:
      return new MicError('unknown', (err as Error)?.message || 'Falha ao acessar o microfone.')
  }
}

export class MicrophoneManager {
  stream: MediaStream | null = null
  private onEnded: (() => void) | null = null
  private onDevices: (() => void) | null = null

  static supported() {
    return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
  }

  async permissionState(): Promise<PermissionStateX> {
    if (!MicrophoneManager.supported()) return 'unsupported'
    try {
      const st = await navigator.permissions.query({ name: 'microphone' as PermissionName })
      return st.state as PermissionStateX
    } catch {
      return 'unknown'
    }
  }

  /** Lista entradas de áudio. Sem permissão os rótulos vêm vazios (restrição do navegador). */
  async listDevices(): Promise<MicDevice[]> {
    if (!MicrophoneManager.supported()) return []
    const all = await navigator.mediaDevices.enumerateDevices()
    const inputs = all.filter((d) => d.kind === 'audioinput')
    // Chrome expõe "default" e "communications" como aliases; mantemos "default".
    return inputs
      .filter((d) => d.deviceId !== 'communications')
      .map((d, i) => ({
        deviceId: d.deviceId,
        label: d.label || `Microfone ${i + 1}`,
        groupId: d.groupId,
        isDefault: d.deviceId === 'default',
      }))
  }

  watchDevices(cb: () => void) {
    this.onDevices = cb
    navigator.mediaDevices?.addEventListener('devicechange', cb)
  }

  unwatchDevices() {
    if (this.onDevices) navigator.mediaDevices?.removeEventListener('devicechange', this.onDevices)
    this.onDevices = null
  }

  /** Abre o microfone. Só deve ser chamada a partir de uma ação explícita do usuário. */
  async open(deviceId: string | null, opts: CaptureOptions, onEnded: () => void): Promise<MediaStream> {
    if (!MicrophoneManager.supported()) {
      throw new MicError(window.isSecureContext ? 'unsupported' : 'insecure', window.isSecureContext ? 'Este navegador não suporta captura de áudio.' : 'A captura de microfone exige HTTPS (ou localhost).')
    }
    this.close()
    const audio: MediaTrackConstraints = {
      echoCancellation: opts.echoCancellation,
      noiseSuppression: opts.noiseSuppression,
      autoGainControl: opts.autoGainControl,
      channelCount: { ideal: 1 },
      sampleRate: { ideal: 48000 },
    }
    if (deviceId && deviceId !== 'default') audio.deviceId = { exact: deviceId }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio, video: false })
    } catch (err) {
      throw describe(err)
    }
    this.onEnded = onEnded
    const track = this.stream.getAudioTracks()[0]
    track.addEventListener('ended', this.handleEnded)
    return this.stream
  }

  private handleEnded = () => {
    const cb = this.onEnded
    this.close()
    cb?.()
  }

  get track(): MediaStreamTrack | null {
    return this.stream?.getAudioTracks()[0] ?? null
  }

  /** Configuração efetivamente aplicada pelo navegador. */
  get settings(): MediaTrackSettings | null {
    return this.track?.getSettings() ?? null
  }

  close() {
    if (!this.stream) return
    for (const t of this.stream.getTracks()) {
      t.removeEventListener('ended', this.handleEnded)
      t.stop()
    }
    this.stream = null
    this.onEnded = null
  }
}
