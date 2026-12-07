import { Upload, Sparkles, X, AlertTriangle, CheckCircle2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { engine } from '../audio/AudioEngine.ts'
import { ACCEPT_ATTR } from '../audio/AudioImporter.ts'
import { ENGINE_INFO, type EngineId } from '../audio/engines/types.ts'
import type { FileProcessingMode } from '../audio/AudioEngine.ts'
import { formatTime, useApp } from '../hooks/useApp.ts'
import { Segmented } from './ui/Segmented.tsx'

const ENGINES: EngineId[] = ['dfn3', 'gtcrn', 'rnnoise']

export function FilePanel() {
  const file = useApp((s) => s.file)
  const fileError = useApp((s) => s.fileError)
  const importing = useApp((s) => s.fileImporting)
  const processing = useApp((s) => s.processing)
  const fileEngine = useApp((s) => s.fileEngine)
  const fileProcessingMode = useApp((s) => s.fileProcessingMode)
  const engineStatus = useApp((s) => s.engineStatus)
  const input = useRef<HTMLInputElement>(null)
  const [drag, setDrag] = useState(false)
  const working = processing.state === 'processing'
  const loadingModel = working && fileProcessingMode === 'neural' && engineStatus.state === 'loading'

  const pick = (f: File | undefined | null) => {
    if (f) void engine.importFile(f)
  }

  return (
    <section className="panel source-panel" aria-labelledby="file-title">
      <div className="panel__head">
        <h2 id="file-title" className="panel__title">Arquivo</h2>
      </div>

      <div
        className={`dropzone ${drag ? 'is-drag' : ''} ${file ? 'has-file' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          setDrag(true)
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDrag(false)
          pick(e.dataTransfer.files[0])
        }}
      >
        <input ref={input} type="file" accept={ACCEPT_ATTR} className="sr-only" id="file-input" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = '' }} />
        {file ? (
          <div className="file-info">
            <div className="file-info__name" title={file.name}>{file.name}</div>
            <div className="file-info__meta mono">
              {formatTime(file.duration)} · {(file.sampleRate / 1000).toFixed(1)} kHz · {file.channels === 1 ? 'mono' : `${file.channels} canais`}
              {file.decoder === 'mediabunny' ? ' · convertido' : ''}
            </div>
          </div>
        ) : (
          <div className="dropzone__empty">
            <Upload aria-hidden />
            <span>Arraste um arquivo de áudio ou</span>
          </div>
        )}
        <button type="button" className="btn" onClick={() => input.current?.click()} disabled={importing || working}>
          <Upload aria-hidden /> {importing ? 'Importando…' : file ? 'Trocar' : 'Importar'}
        </button>
      </div>
      <p className="hint">WAV, MP3, M4A/AAC, OGG, Opus, WebM e FLAC, conforme o suporte do seu navegador. Estéreo é convertido para mono para o processamento.</p>

      {fileError && (
        <div className="alert" role="alert">
          <AlertTriangle aria-hidden />
          <span>{fileError}</span>
        </div>
      )}

      <div className="engine-pick file-processing-pick">
        <span className="label">Método de tratamento</span>
        <Segmented
          label="Método de tratamento do arquivo"
          value={fileProcessingMode}
          onChange={(v) => engine.setFileProcessingMode(v as FileProcessingMode)}
          options={[
            { value: 'neural', label: 'Redução neural', disabled: working, title: 'GTCRN, RNNoise ou DeepFilterNet3 para ruído de fundo.' },
            { value: 'studio', label: 'Studio IA · eco + ruído', disabled: working, title: 'Modelo Clear com redução de ruído e desreverberação de sala.' },
          ]}
        />
        {fileProcessingMode === 'neural' ? (
          <>
            <span className="label">Modelo de redução de ruído</span>
            <Segmented
              label="Modelo neural para o arquivo"
              value={fileEngine}
              onChange={(v) => engine.setFileEngine(v)}
              options={ENGINES.map((id) => ({ value: id, label: ENGINE_INFO[id].short, disabled: working, title: ENGINE_INFO[id].description }))}
            />
            <p className="hint">{ENGINE_INFO[fileEngine].description}</p>
          </>
        ) : (
          <div className="studio-clean-info">
            <div className="studio-clean-info__title"><Sparkles size={15} aria-hidden /> Clear Studio · desreverberação neural</div>
            <p>Reduz ruído de fundo e reflexões da sala em gravações e arquivos. Processa localmente; o modelo é baixado e guardado em cache no primeiro uso.</p>
            <p className="hint">Este modo trata uma faixa de voz única. Não cria stems separados de fala e ruído. Para microfone ao vivo, use o cancelamento de eco de retorno no painel lateral.</p>
          </div>
        )}
      </div>

      <div className="process-row">
        {working ? (
          <>
            <div className="process-row__progress">
              <span className="label">{loadingModel ? engineStatus.label : processing.stage ?? `Processando com ${ENGINE_INFO[processing.engine ?? fileEngine].name}`}</span>
              <div className={`progress ${processing.indeterminate ? 'progress--indeterminate' : ''}`}>
                <i style={{ width: processing.indeterminate ? undefined : `${Math.round((loadingModel ? engineStatus.progress : processing.progress) * 100)}%` }} />
              </div>
            </div>
            <button type="button" className="btn btn--ghost" onClick={() => engine.cancelProcessing()}>
              <X aria-hidden /> Cancelar
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn--primary" disabled={!file || importing} onClick={() => void engine.processFile()}>
              <Sparkles aria-hidden /> {processing.state === 'done' ? 'Processar novamente' : 'Processar com IA'}
            </button>
            {processing.state === 'done' && processing.engine && (
              <span className="process-row__done">
                <CheckCircle2 aria-hidden size={15} /> {processing.processor === 'studio' ? 'Clear Studio · ruído + reverberação' : ENGINE_INFO[processing.engine].name} · {((processing.ms ?? 0) / 1000).toFixed(1)} s
              </span>
            )}
          </>
        )}
      </div>
      {processing.state === 'error' && (
        <div className="alert" role="alert">
          <AlertTriangle aria-hidden />
          <span>{processing.message}</span>
        </div>
      )}
    </section>
  )
}
