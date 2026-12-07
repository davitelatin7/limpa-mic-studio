import { Mic, FileAudio } from 'lucide-react'
import { engine } from '../audio/AudioEngine.ts'
import { ENGINE_INFO } from '../audio/engines/types.ts'
import { useApp } from '../hooks/useApp.ts'
import { Segmented } from './ui/Segmented.tsx'

export function Header() {
  const source = useApp((s) => s.source)
  const status = useApp((s) => s.engineStatus)
  const micStatus = useApp((s) => s.micStatus)
  const device = useApp((s) => s.activeDevice?.label ?? null)
  const load = useApp((s) => s.load)
  const recState = useApp((s) => s.recState)
  const processing = useApp((s) => s.processing)
  const bypass = useApp((s) => s.neuralBypass)

  let statusText = 'IA aguardando'
  let statusClass = ''
  if (status.state === 'loading') {
    statusText = `${status.label} ${Math.round(status.progress * 100)}%`
    statusClass = 'is-busy'
  } else if (status.state === 'error') {
    statusText = 'Erro no modelo'
    statusClass = 'is-error'
  } else if (processing.state === 'processing') {
    statusText = `Processando ${Math.round(processing.progress * 100)}%`
    statusClass = 'is-busy'
  } else if (status.state === 'ready') {
    statusText = bypass && source === 'mic' ? 'IA em bypass' : `${ENGINE_INFO[status.engine].name} ativo`
    statusClass = bypass && source === 'mic' ? '' : 'is-ok'
  }

  return (
    <header className="header">
      <div className="brand">
        <svg className="brand__mark" viewBox="0 0 32 32" aria-hidden="true">
          <g fill="currentColor">
            <rect x="5" y="13" width="3" height="6" rx="1.5" />
            <rect x="10" y="9" width="3" height="14" rx="1.5" />
            <rect x="15" y="5" width="3" height="22" rx="1.5" />
            <rect x="20" y="10" width="3" height="12" rx="1.5" opacity=".55" />
            <rect x="25" y="14" width="3" height="4" rx="1.5" opacity=".3" />
          </g>
        </svg>
        <h1 className="brand__name">
          LIMPA MIC <span>STUDIO</span>
        </h1>
      </div>

      <Segmented
        label="Fonte de áudio"
        className="header__source"
        value={source}
        onChange={(v) => engine.setSource(v)}
        options={[
          { value: 'mic', label: <><Mic aria-hidden /> Microfone</> },
          { value: 'file', label: <><FileAudio aria-hidden /> Arquivo</>, disabled: recState !== 'idle', title: recState !== 'idle' ? 'Finalize a gravação primeiro' : undefined },
        ]}
      />

      <div className="header__status" aria-live="polite">
        {recState !== 'idle' && (
          <span className="pill is-rec">
            <i className="dot" /> {recState === 'paused' ? 'Pausado' : 'Gravando'}
          </span>
        )}
        <span className={`pill ${statusClass}`} title={status.message}>
          <i className="dot" /> {statusText}
          {status.state === 'ready' && status.latencyMs !== undefined && source === 'mic' && micStatus === 'on' && (
            <span className="mono pill__meta">{status.latencyMs.toFixed(0)} ms</span>
          )}
          {source === 'mic' && micStatus === 'on' && status.state === 'ready' && (
            <span className={`mono pill__meta ${load > 0.8 ? 'is-hot' : ''}`} title="Uso da thread de áudio pelo modelo">
              CPU {Math.round(load * 100)}%
            </span>
          )}
        </span>
        <span className={`pill ${micStatus === 'on' ? 'is-ok' : micStatus === 'error' ? 'is-error' : ''} header__device`} title={device ?? undefined}>
          <Mic aria-hidden size={12} /> {device ?? (micStatus === 'connecting' ? 'Conectando…' : 'Microfone desconectado')}
        </span>
      </div>
    </header>
  )
}
