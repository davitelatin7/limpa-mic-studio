import processorsUrl from './worklets/processors.ts?worker&url'
import { MicrophoneManager, DEFAULT_CAPTURE, MicError, type CaptureOptions, type MicDevice, type PermissionStateX } from './MicrophoneManager.ts'
import { NoiseReductionEngine, type EngineAssets } from './NoiseReductionEngine.ts'
import { ProcessingGraph } from './ProcessingGraph.ts'
import { RecordingManager, type Recording, type RecorderState } from './RecordingManager.ts'
import { importAudioFile, toMono48k } from './AudioImporter.ts'
import { enhanceWithClear, disposeClearEnhancer } from './ClearEnhancer.ts'
import { exportMix, type ExportFormat, type ExportResult } from './AudioExporter.ts'
import type { WavDepth } from './encoders/wav.ts'
import { defaultMixParams, dbToGain, type MixParams } from './params.ts'
import { ENGINE_INFO, ENGINE_SAMPLE_RATE, type EngineId } from './engines/types.ts'
import { createStore } from '../state/store.ts'

export type SourceMode = 'mic' | 'file'
export type AbMode = 'processed' | 'original'

export interface EngineStatus {
  state: 'idle' | 'loading' | 'ready' | 'error'
  engine: EngineId
  progress: number
  label: string
  message?: string
  latencyMs?: number
}

export interface FileInfo {
  name: string
  duration: number
  sampleRate: number
  channels: number
  decoder: 'nativo' | 'mediabunny'
}

export type FileProcessingMode = 'neural' | 'studio'

export interface FileProcessing {
  state: 'idle' | 'processing' | 'done' | 'error'
  progress: number
  engine?: EngineId
  processor?: FileProcessingMode
  stage?: string
  indeterminate?: boolean
  ms?: number
  message?: string
}

export interface ExportState {
  state: 'idle' | 'working' | 'done' | 'error'
  progress: number
  stage: string
  message?: string
  result?: ExportResult & { url: string }
}

export interface AppState {
  contextReady: boolean
  source: SourceMode
  liveEngine: EngineId
  fileEngine: EngineId
  fileProcessingMode: FileProcessingMode
  denoiseStrength: number
  engineStatus: EngineStatus
  // microfone
  permission: PermissionStateX
  devices: MicDevice[]
  selectedDeviceId: string | null
  capture: CaptureOptions
  micStatus: 'off' | 'connecting' | 'on' | 'error'
  micError: string | null
  activeDevice: { label: string; sampleRate?: number; echoCancellation?: boolean; noiseSuppression?: boolean; autoGainControl?: boolean } | null
  monitoring: boolean
  inputGainDb: number
  neuralBypass: boolean
  vad: number
  load: number
  ab: AbMode
  params: MixParams
  // gravação
  recState: RecorderState
  recordings: Recording[]
  recError: string | null
  // arquivo
  file: FileInfo | null
  fileError: string | null
  fileImporting: boolean
  processing: FileProcessing
  playing: boolean
  // exportação
  exportState: ExportState
  notice: string | null
}

const initialState: AppState = {
  contextReady: false,
  source: 'mic',
  liveEngine: 'gtcrn',
  fileEngine: 'dfn3',
  fileProcessingMode: 'neural',
  denoiseStrength: 0.85,
  engineStatus: { state: 'idle', engine: 'gtcrn', progress: 0, label: '' },
  permission: 'unknown',
  devices: [],
  selectedDeviceId: null,
  capture: { ...DEFAULT_CAPTURE },
  micStatus: 'off',
  micError: null,
  activeDevice: null,
  monitoring: false,
  inputGainDb: 0,
  neuralBypass: false,
  vad: -1,
  load: 0,
  ab: 'processed',
  params: defaultMixParams(),
  recState: 'idle',
  recordings: [],
  recError: null,
  file: null,
  fileError: null,
  fileImporting: false,
  processing: { state: 'idle', progress: 0 },
  playing: false,
  exportState: { state: 'idle', progress: 0, stage: '' },
  notice: null,
}

/** Buffers de um arquivo importado, todos mono 48 kHz e alinhados amostra a amostra. */
interface FileBuffers {
  original: AudioBuffer
  voice: AudioBuffer | null
  residual: AudioBuffer | null
}

/**
 * Orquestrador de áudio: um único AudioContext, um único grafo de processamento,
 * e as fontes (microfone em tempo real ou arquivo processado) conectadas a ele.
 *
 *  mic → ganho de entrada → [separador neural] ─ voz ─────→ mixer ─→ ferramentas ─→ A/B ─→ monitor/medidor
 *                                              ├ resíduo ─→ mixer          │
 *                                              └ original alinhado ──────→ A/B (lado "original")
 *                                                                          └→ gravação (sempre tratado)
 */
export class AudioEngine {
  readonly store = createStore<AppState>(initialState)
  readonly mic = new MicrophoneManager()
  readonly nr = new NoiseReductionEngine()
  readonly recorder = new RecordingManager()

  ctx: AudioContext | null = null
  graph: ProcessingGraph | null = null
  inputAnalyser: AnalyserNode | null = null
  masterAnalyser: AnalyserNode | null = null
  dryAnalyser: AnalyserNode | null = null
  processedAnalyser: AnalyserNode | null = null

  private initPromise: Promise<void> | null = null
  private micSource: MediaStreamAudioSourceNode | null = null
  private inputTrim: GainNode | null = null
  private separator: AudioWorkletNode | null = null
  private dryBus: GainNode | null = null
  private abProcessed: GainNode | null = null
  private abDry: GainNode | null = null
  private monitorOut: GainNode | null = null
  private recordDest: MediaStreamAudioDestinationNode | null = null
  private engineSwitchToken = 0

  private fileBuffers: FileBuffers | null = null
  private playSources: AudioBufferSourceNode[] = []
  private playStartCtxTime = 0
  private playOffset = 0
  private processAbort: AbortController | null = null
  private denoiseReprocessTimer: ReturnType<typeof setTimeout> | null = null

  get state() {
    return this.store.get()
  }

  /* ------------------------------------------------------------ contexto */

  /** Cria o AudioContext e o grafo. Precisa ser chamado a partir de um gesto do usuário. */
  ensureContext(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.createContext().catch((err) => {
        this.initPromise = null
        throw err
      })
    }
    return this.initPromise.then(() => this.ctx!.resume())
  }

  private async createContext() {
    if (typeof AudioContext === 'undefined' || typeof AudioWorkletNode === 'undefined') {
      throw new Error('Este navegador não suporta Web Audio com AudioWorklet.')
    }
    const ctx = new AudioContext({ sampleRate: ENGINE_SAMPLE_RATE, latencyHint: 'interactive' })
    if (ctx.sampleRate !== ENGINE_SAMPLE_RATE) {
      await ctx.close()
      throw new Error(`O navegador não permitiu criar o contexto de áudio em 48 kHz (obteve ${ctx.sampleRate} Hz).`)
    }
    await ctx.audioWorklet.addModule(processorsUrl)
    const graph = new ProcessingGraph(ctx)
    graph.apply(this.state.params, true)

    const mkAnalyser = () => {
      const a = ctx.createAnalyser()
      a.fftSize = 2048
      a.smoothingTimeConstant = 0
      return a
    }
    this.inputAnalyser = mkAnalyser()
    this.masterAnalyser = mkAnalyser()
    this.dryAnalyser = mkAnalyser()
    this.processedAnalyser = mkAnalyser()

    this.inputTrim = ctx.createGain()
    this.inputTrim.connect(this.inputAnalyser)
    this.dryBus = ctx.createGain()
    this.abProcessed = ctx.createGain()
    this.abDry = ctx.createGain()
    const monitorBus = ctx.createGain()
    this.monitorOut = ctx.createGain()
    this.recordDest = ctx.createMediaStreamDestination()
    this.recordDest.channelCount = 1

    graph.output.connect(this.abProcessed).connect(monitorBus)
    graph.output.connect(this.processedAnalyser)
    graph.output.connect(this.recordDest)
    this.dryBus.connect(this.abDry).connect(monitorBus)
    this.dryBus.connect(this.dryAnalyser)
    monitorBus.connect(this.masterAnalyser)
    monitorBus.connect(this.monitorOut).connect(ctx.destination)

    this.ctx = ctx
    this.graph = graph
    this.applyAb()
    this.applyMonitor()
    ctx.addEventListener('statechange', () => this.store.set({ contextReady: ctx.state === 'running' }))
    this.store.set({ contextReady: ctx.state === 'running' })
  }

  /* ------------------------------------------------------------ motores */

  private async loadEngine(engine: EngineId): Promise<EngineAssets> {
    this.store.set({ engineStatus: { state: 'loading', engine, progress: 0, label: `Carregando ${ENGINE_INFO[engine].name}` } })
    try {
      const assets = await this.nr.loadAssets(engine, (f, label) =>
        this.store.set((s) => ({ engineStatus: { ...s.engineStatus, engine, state: 'loading', progress: f, label: `Carregando ${label}` } })),
      )
      return assets
    } catch (err) {
      this.store.set({ engineStatus: { state: 'error', engine, progress: 0, label: 'Falha ao carregar modelo', message: (err as Error).message } })
      throw err
    }
  }

  /** Cria (ou troca) o separador neural em tempo real sem desmontar o restante do grafo. */
  private async installSeparator(engine: EngineId) {
    const ctx = this.ctx!
    const token = ++this.engineSwitchToken
    const assets = await this.loadEngine(engine)
    this.store.set((s) => ({ engineStatus: { ...s.engineStatus, state: 'loading', progress: 1, label: `Iniciando ${ENGINE_INFO[engine].name}` } }))
    const { node, latency } = await this.nr.createSeparatorNode(ctx, engine, assets)
    if (token !== this.engineSwitchToken) {
      node.port.postMessage({ type: 'destroy' })
      return
    }
    node.port.onmessage = (e) => {
      const m = e.data
      if (m.type === 'stats') this.store.set({ vad: m.vad, load: m.load })
    }
    node.port.postMessage({ type: 'bypass', value: this.state.neuralBypass })
    node.port.postMessage({ type: 'strength', value: this.state.denoiseStrength })
    const old = this.separator
    this.separator = node
    this.inputTrim!.connect(node)
    if (this.state.source === 'mic') this.routeSeparator(true)
    if (old) {
      this.inputTrim!.disconnect(old)
      old.disconnect()
      old.port.onmessage = null
      old.port.postMessage({ type: 'destroy' })
    }
    this.store.set({
      engineStatus: { state: 'ready', engine, progress: 1, label: ENGINE_INFO[engine].name, latencyMs: (latency / ENGINE_SAMPLE_RATE) * 1000 },
    })
  }

  private routeSeparator(on: boolean) {
    const sep = this.separator
    if (!sep || !this.graph || !this.dryBus) return
    try {
      sep.disconnect()
    } catch {
      /* nada conectado */
    }
    if (on) {
      sep.connect(this.graph.voiceIn, 0)
      sep.connect(this.graph.ambientIn, 1)
      sep.connect(this.dryBus, 2)
    }
  }

  async setLiveEngine(engine: EngineId) {
    this.store.set({ liveEngine: engine })
    if (this.state.micStatus === 'on') {
      try {
        await this.installSeparator(engine)
      } catch (err) {
        this.store.set({ notice: `Não foi possível iniciar ${ENGINE_INFO[engine].name}: ${(err as Error).message}` })
      }
    }
  }

  setNeuralBypass(v: boolean) {
    this.store.set({ neuralBypass: v })
    this.separator?.port.postMessage({ type: 'bypass', value: v })
  }

  /** Intensidade da limpeza neural (0..1), aplicada ao vivo e nos arquivos. */
  setDenoiseStrength(value: number) {
    const strength = Math.max(0, Math.min(1, value))
    this.store.set({ denoiseStrength: strength })
    this.separator?.port.postMessage({ type: 'strength', value: strength })
    // Ao editar um arquivo já processado, reaplica o modelo após o usuário soltar o slider.
    if (this.state.source === 'file' && this.fileBuffers?.voice) {
      if (this.denoiseReprocessTimer) clearTimeout(this.denoiseReprocessTimer)
      this.denoiseReprocessTimer = setTimeout(() => {
        this.denoiseReprocessTimer = null
        if (this.state.source === 'file' && this.fileBuffers?.voice) void this.processFile()
      }, 350)
    }
  }

  /* ---------------------------------------------------------- microfone */

  async initDevices() {
    const permission = await this.mic.permissionState()
    this.store.set({ permission })
    await this.refreshDevices()
    this.mic.watchDevices(() => void this.refreshDevices())
  }

  async refreshDevices() {
    try {
      const devices = await this.mic.listDevices()
      const s = this.state
      let selected = s.selectedDeviceId
      if (!selected || !devices.some((d) => d.deviceId === selected)) {
        selected = devices.find((d) => d.isDefault)?.deviceId ?? devices[0]?.deviceId ?? null
      }
      this.store.set({ devices, selectedDeviceId: selected })
    } catch (err) {
      this.store.set({ micError: (err as Error).message })
    }
  }

  async connectMic(deviceId = this.state.selectedDeviceId) {
    this.store.set({ micStatus: 'connecting', micError: null, selectedDeviceId: deviceId })
    try {
      await this.ensureContext()
      if (this.recorder.state !== 'idle') throw new Error('Finalize a gravação antes de trocar o microfone.')
      this.detachMicSource()
      const stream = await this.mic.open(deviceId, this.state.capture, () => this.handleDeviceLost())
      const src = this.ctx!.createMediaStreamSource(stream)
      src.connect(this.inputTrim!)
      this.micSource = src
      this.inputTrim!.gain.value = dbToGain(this.state.inputGainDb)
      const st = this.mic.settings
      this.store.set({
        micStatus: 'on',
        permission: 'granted',
        activeDevice: {
          label: this.mic.track?.label || 'Microfone',
          sampleRate: st?.sampleRate,
          echoCancellation: st?.echoCancellation === true,
          noiseSuppression: st?.noiseSuppression,
          autoGainControl: st?.autoGainControl === true,
        },
      })
      // rótulos só aparecem após a permissão
      await this.refreshDevices()
      if (st?.deviceId && this.state.devices.some((d) => d.deviceId === st.deviceId) && deviceId !== 'default') {
        this.store.set({ selectedDeviceId: st.deviceId })
      }
      if (!this.separator || (this.store.get().engineStatus.engine !== this.state.liveEngine)) {
        await this.installSeparator(this.state.liveEngine)
      } else if (this.state.source === 'mic') {
        this.routeSeparator(true)
      }
    } catch (err) {
      this.detachMicSource()
      this.mic.close()
      const e = err as MicError
      this.store.set({
        micStatus: 'error',
        micError: e.message,
        permission: e.code === 'denied' ? 'denied' : this.state.permission,
        activeDevice: null,
      })
    }
  }

  disconnectMic() {
    if (this.recorder.state !== 'idle') void this.stopRecording()
    this.detachMicSource()
    this.mic.close()
    this.store.set({ micStatus: 'off', activeDevice: null, vad: -1 })
  }

  private detachMicSource() {
    if (this.micSource) {
      this.micSource.disconnect()
      this.micSource = null
    }
  }

  private handleDeviceLost() {
    const wasRecording = this.recorder.state !== 'idle'
    this.detachMicSource()
    this.store.set({
      micStatus: 'error',
      activeDevice: null,
      micError: 'O microfone foi desconectado. Selecione outro dispositivo ou reconecte-o.',
    })
    if (wasRecording) void this.stopRecording('Gravação finalizada porque o microfone foi desconectado.')
    void this.refreshDevices()
  }

  setCapture(patch: Partial<CaptureOptions>) {
    this.store.set((s) => ({ capture: { ...s.capture, ...patch } }))
    if (this.state.micStatus === 'on') void this.connectMic()
  }

  setInputGain(db: number) {
    this.store.set({ inputGainDb: db })
    if (this.inputTrim && this.ctx) this.inputTrim.gain.setTargetAtTime(dbToGain(db), this.ctx.currentTime, 0.01)
  }

  setMonitoring(v: boolean) {
    this.store.set({ monitoring: v })
    this.applyMonitor()
  }

  private applyMonitor() {
    if (!this.monitorOut || !this.ctx) return
    const s = this.state
    const on = s.source === 'file' ? true : s.monitoring
    this.monitorOut.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.01)
  }

  /* ------------------------------------------------------------- mixer */

  setParams(update: (p: MixParams) => MixParams) {
    const params = update(structuredClone(this.state.params))
    this.store.set({ params })
    this.graph?.apply(params)
  }

  resetParams() {
    this.setParams(() => defaultMixParams())
  }

  setAb(ab: AbMode) {
    this.store.set({ ab })
    this.applyAb()
  }

  private applyAb() {
    if (!this.ctx || !this.abProcessed || !this.abDry) return
    const s = this.state
    const fileUnprocessed = s.source === 'file' && !this.fileBuffers?.voice
    const original = s.ab === 'original' || fileUnprocessed
    const t = this.ctx.currentTime
    this.abProcessed.gain.setTargetAtTime(original ? 0 : 1, t, 0.008)
    this.abDry.gain.setTargetAtTime(original ? 1 : 0, t, 0.008)
  }

  /* --------------------------------------------------------- fonte */

  setSource(source: SourceMode) {
    if (source === this.state.source) return
    if (source === 'file' && this.recorder.state !== 'idle') {
      this.store.set({ notice: 'Finalize a gravação antes de trocar para o modo arquivo.' })
      return
    }
    this.stopPlayback()
    this.store.set({ source })
    this.routeSeparator(source === 'mic')
    this.applyAb()
    this.applyMonitor()
  }

  /* ---------------------------------------------------------- gravação */

  async startRecording() {
    if (this.state.micStatus !== 'on' || !this.recordDest) {
      this.store.set({ recError: 'Conecte um microfone antes de gravar.' })
      return
    }
    try {
      this.recorder.start(this.recordDest.stream)
      this.store.set({ recState: 'recording', recError: null })
    } catch (err) {
      this.store.set({ recError: (err as Error).message })
    }
  }

  pauseRecording() {
    this.recorder.pause()
    this.store.set({ recState: this.recorder.state })
  }

  resumeRecording() {
    this.recorder.resume()
    this.store.set({ recState: this.recorder.state })
  }

  async stopRecording(reason?: string) {
    try {
      const { blob, duration, mimeType } = await this.recorder.stop()
      const n = this.state.recordings.length + 1
      const stamp = new Date()
      const rec: Recording = {
        id: `${stamp.getTime()}`,
        name: `Gravação ${n}`,
        blob,
        url: URL.createObjectURL(blob),
        mimeType,
        duration,
        createdAt: stamp.getTime(),
        engine: this.state.neuralBypass ? 'sem IA' : ENGINE_INFO[this.state.liveEngine].name,
      }
      this.store.set((s) => ({ recordings: [rec, ...s.recordings], recState: 'idle', recError: reason ?? null }))
    } catch (err) {
      this.store.set({ recState: 'idle', recError: (err as Error).message })
    }
  }

  cancelRecording() {
    this.recorder.cancel()
    this.store.set({ recState: 'idle' })
  }

  deleteRecording(id: string) {
    const rec = this.state.recordings.find((r) => r.id === id)
    if (rec) URL.revokeObjectURL(rec.url)
    this.store.set((s) => ({ recordings: s.recordings.filter((r) => r.id !== id) }))
  }

  renameRecording(id: string, name: string) {
    this.store.set((s) => ({ recordings: s.recordings.map((r) => (r.id === id ? { ...r, name } : r)) }))
  }

  /** Abre uma gravação no editor (como arquivo) para exportar em outros formatos. */
  async openRecordingInEditor(id: string) {
    const rec = this.state.recordings.find((r) => r.id === id)
    if (!rec) return
    const ext = rec.mimeType.includes('ogg') ? 'ogg' : rec.mimeType.includes('mp4') ? 'm4a' : 'webm'
    await this.importFile(new File([rec.blob], `${rec.name}.${ext}`, { type: rec.mimeType }))
  }

  /* ----------------------------------------------------------- arquivo */

  async importFile(file: File) {
    if (this.denoiseReprocessTimer) {
      clearTimeout(this.denoiseReprocessTimer)
      this.denoiseReprocessTimer = null
    }
    this.store.set({ fileImporting: true, fileError: null })
    try {
      await this.ensureContext()
      const imported = await importAudioFile(file, this.ctx!)
      const mono = await toMono48k(imported.buffer)
      const original = this.ctx!.createBuffer(1, mono.length, ENGINE_SAMPLE_RATE)
      original.copyToChannel(mono as Float32Array<ArrayBuffer>, 0)
      this.stopPlayback()
      this.processAbort?.abort()
      this.fileBuffers = { original, voice: null, residual: null }
      this.playOffset = 0
      this.revokeExport()
      this.store.set({
        file: {
          name: imported.name,
          duration: original.duration,
          sampleRate: imported.buffer.sampleRate,
          channels: imported.buffer.numberOfChannels,
          decoder: imported.decoder,
        },
        processing: { state: 'idle', progress: 0 },
        exportState: { state: 'idle', progress: 0, stage: '' },
        fileImporting: false,
      })
      this.setSource('file')
      this.applyAb()
      this.fileVersion++
    } catch (err) {
      this.store.set({ fileImporting: false, fileError: (err as Error).message })
    }
  }

  /** Incrementado a cada mudança de buffers (para redesenhar a waveform). */
  fileVersion = 0

  getFileBuffers() {
    return this.fileBuffers
  }

  setFileEngine(engine: EngineId) {
    this.store.set({ fileEngine: engine })
  }

  setFileProcessingMode(mode: FileProcessingMode) {
    if (mode === this.state.fileProcessingMode) return
    this.processAbort?.abort()
    if (this.fileBuffers) {
      this.fileBuffers.voice = null
      this.fileBuffers.residual = null
    }
    this.stopPlayback()
    this.revokeExport()
    this.store.set({
      fileProcessingMode: mode,
      processing: { state: 'idle', progress: 0 },
      exportState: { state: 'idle', progress: 0, stage: '' },
    })
    this.applyAb()
    this.fileVersion++
  }

  async processFile() {
    const fb = this.fileBuffers
    if (!fb) return
    const engine = this.state.fileEngine
    const processor = this.state.fileProcessingMode
    this.processAbort?.abort()
    const abort = new AbortController()
    this.processAbort = abort
    this.store.set({ processing: { state: 'processing', progress: 0, engine, processor, stage: processor === 'studio' ? 'Carregando modelo de estúdio…' : 'Carregando modelo neural…' } })
    try {
      if (processor === 'studio') {
        const startedAt = performance.now()
        const input = fb.original.getChannelData(0)
        const result = await enhanceWithClear(input, this.state.denoiseStrength, (fraction) => {
          if (abort.signal.aborted) return
          this.store.set({ processing: { state: 'processing', progress: fraction, engine, processor, stage: 'Baixando modelo de desreverberação…' } })
        })
        if (abort.signal.aborted) throw new DOMException('Processamento cancelado.', 'AbortError')

        this.store.set({ processing: { state: 'processing', progress: 1, engine, processor, stage: 'Removendo ruído e reverberação da sala…', indeterminate: true } })
        const voiceSamples = new Float32Array(input.length)
        // Preserve o comprimento completo mesmo se uma implementação futura devolver frames truncados.
        voiceSamples.set(input)
        voiceSamples.set(result.samples.subarray(0, input.length))
        // Clear entrega uma única voz aprimorada; não anuncia um canal separado de ruído.
        const silentResidual = new Float32Array(input.length)
        const wasPlaying = this.state.playing
        const pos = this.getPosition()
        this.stopPlayback()
        const ctx = this.ctx!
        const voice = ctx.createBuffer(1, voiceSamples.length, ENGINE_SAMPLE_RATE)
        voice.copyToChannel(voiceSamples as Float32Array<ArrayBuffer>, 0)
        const residual = ctx.createBuffer(1, silentResidual.length, ENGINE_SAMPLE_RATE)
        residual.copyToChannel(silentResidual as Float32Array<ArrayBuffer>, 0)
        fb.voice = voice
        fb.residual = residual
        this.fileVersion++
        this.revokeExport()
        this.store.set({ processing: { state: 'done', progress: 1, engine, processor, stage: 'Desreverberação concluída', ms: performance.now() - startedAt }, exportState: { state: 'idle', progress: 0, stage: '' } })
        this.applyAb()
        this.playOffset = pos
        if (wasPlaying) this.play()
        return
      }

      const assets = await this.loadEngine(engine)
      this.store.set((s) => ({ engineStatus: { ...s.engineStatus, state: 'ready', label: ENGINE_INFO[engine].name } }))
      const res = await this.nr.processOffline(
        engine,
        assets,
        fb.original.getChannelData(0),
        (f) => this.store.set({ processing: { state: 'processing', progress: f, engine } }),
        abort.signal,
        this.state.denoiseStrength,
      )
      const wasPlaying = this.state.playing
      const pos = this.getPosition()
      this.stopPlayback()
      const ctx = this.ctx!
      const voice = ctx.createBuffer(1, res.voice.length, ENGINE_SAMPLE_RATE)
      voice.copyToChannel(res.voice as Float32Array<ArrayBuffer>, 0)
      const residual = ctx.createBuffer(1, res.residual.length, ENGINE_SAMPLE_RATE)
      residual.copyToChannel(res.residual as Float32Array<ArrayBuffer>, 0)
      fb.voice = voice
      fb.residual = residual
      this.fileVersion++
      this.revokeExport()
      this.store.set({ processing: { state: 'done', progress: 1, engine, processor: 'neural', stage: 'Redução neural concluída', ms: res.ms }, exportState: { state: 'idle', progress: 0, stage: '' } })
      this.applyAb()
      this.playOffset = pos
      if (wasPlaying) this.play()
    } catch (err) {
      if ((err as Error).name === 'AbortError') return
      this.store.set({ processing: { state: 'error', progress: 0, engine, processor, message: (err as Error).message } })
    }
  }

  cancelProcessing() {
    this.processAbort?.abort()
    this.store.set({ processing: { state: 'idle', progress: 0 } })
  }

  /* ------------------------------------------------------- reprodução */

  play() {
    const fb = this.fileBuffers
    if (!fb || !this.ctx || !this.graph || !this.dryBus) return
    void this.ctx.resume()
    this.stopSources()
    const dur = fb.original.duration
    if (this.playOffset >= dur - 0.01) this.playOffset = 0
    const when = this.ctx.currentTime + 0.03
    const mk = (buf: AudioBuffer, dest: AudioNode) => {
      const s = this.ctx!.createBufferSource()
      s.buffer = buf
      s.connect(dest)
      s.start(when, this.playOffset)
      this.playSources.push(s)
      return s
    }
    const main = mk(fb.original, this.dryBus)
    if (fb.voice && fb.residual) {
      mk(fb.voice, this.graph.voiceIn)
      mk(fb.residual, this.graph.ambientIn)
    }
    main.onended = () => {
      if (this.playSources[0] === main) {
        this.playOffset = 0
        this.stopSources()
        this.store.set({ playing: false })
      }
    }
    this.playStartCtxTime = when
    this.store.set({ playing: true })
  }

  pause() {
    if (!this.state.playing) return
    this.playOffset = this.getPosition()
    this.stopSources()
    this.store.set({ playing: false })
  }

  stopPlayback() {
    this.stopSources()
    this.playOffset = 0
    if (this.state.playing) this.store.set({ playing: false })
  }

  seek(t: number) {
    const dur = this.fileBuffers?.original.duration ?? 0
    this.playOffset = Math.max(0, Math.min(t, dur))
    if (this.state.playing) this.play()
  }

  getPosition(): number {
    if (!this.state.playing || !this.ctx) return this.playOffset
    const dur = this.fileBuffers?.original.duration ?? 0
    return Math.min(dur, this.playOffset + Math.max(0, this.ctx.currentTime - this.playStartCtxTime))
  }

  private stopSources() {
    for (const s of this.playSources) {
      s.onended = null
      try {
        s.stop()
      } catch {
        /* já parado */
      }
      s.disconnect()
    }
    this.playSources = []
  }

  /* ------------------------------------------------------ exportação */

  canExport() {
    return !!this.fileBuffers?.voice && this.state.processing.state !== 'processing'
  }

  async exportFile(opts: { format: ExportFormat; fileName: string; wavDepth: WavDepth; mp3Kbps: number }) {
    const fb = this.fileBuffers
    if (this.state.processing.state === 'processing') {
      this.store.set({ exportState: { state: 'error', progress: 0, stage: '', message: 'Aguarde o novo processamento terminar antes de exportar.' } })
      return
    }
    if (!fb?.voice || !fb.residual) {
      this.store.set({ exportState: { state: 'error', progress: 0, stage: '', message: 'Processe o arquivo com a IA antes de exportar o resultado tratado.' } })
      return
    }
    this.revokeExport()
    this.store.set({ exportState: { state: 'working', progress: 0, stage: 'Preparando' } })
    try {
      const result = await exportMix({
        voice: fb.voice.getChannelData(0),
        residual: fb.residual.getChannelData(0),
        sampleRate: ENGINE_SAMPLE_RATE,
        params: this.state.params,
        ...opts,
        onProgress: (progress, stage) => this.store.set((s) => ({ exportState: { ...s.exportState, state: 'working', progress, stage } })),
      })
      const url = URL.createObjectURL(result.blob)
      this.store.set({ exportState: { state: 'done', progress: 1, stage: 'Concluído', result: { ...result, url } } })
    } catch (err) {
      this.store.set({ exportState: { state: 'error', progress: 0, stage: '', message: (err as Error).message } })
    }
  }

  private revokeExport() {
    const url = this.state.exportState.result?.url
    if (url) URL.revokeObjectURL(url)
  }

  clearNotice() {
    this.store.set({ notice: null })
  }

  /* ---------------------------------------------------------- métricas */

  get compressorReductionDb() {
    return this.graph?.tools.compressorReductionDb ?? 0
  }
  get limiterReductionDb() {
    return this.graph?.tools.limiterReductionDb ?? 0
  }
  get gateState() {
    return this.graph?.tools.gateState ?? { open: true, gainDb: 0 }
  }

  /** Libera todos os recursos (microfone, contexto, URLs). */
  async dispose() {
    this.recorder.cancel()
    this.mic.unwatchDevices()
    this.mic.close()
    this.stopSources()
    this.processAbort?.abort()
    if (this.denoiseReprocessTimer) clearTimeout(this.denoiseReprocessTimer)
    this.denoiseReprocessTimer = null
    this.separator?.port.postMessage({ type: 'destroy' })
    for (const r of this.state.recordings) URL.revokeObjectURL(r.url)
    this.revokeExport()
    disposeClearEnhancer()
    this.graph?.dispose()
    await this.ctx?.close()
    this.ctx = null
    this.initPromise = null
  }
}

export const engine = new AudioEngine()
if (import.meta.hot) {
  import.meta.hot.dispose(() => void engine.dispose())
}

// Ganchos para testes automatizados (somente com ?e2e na URL).
if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('e2e')) {
  ;(window as unknown as { __lms: AudioEngine }).__lms = engine
}
