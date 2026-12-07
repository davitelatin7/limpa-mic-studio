import { Play, Pause, Square, SkipBack } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { engine } from '../audio/AudioEngine.ts'
import { formatTime, useApp, useRaf } from '../hooks/useApp.ts'
import { MonitorSwitch } from './MicPanel.tsx'
import { Segmented } from './ui/Segmented.tsx'
import { Switch } from './ui/Switch.tsx'

function AbSwitch({ disabled }: { disabled?: boolean }) {
  const ab = useApp((s) => s.ab)
  return (
    <div className="ab" title="Compare o original com o resultado tratado (atalho: tecla B)">
      <span className="label">A/B</span>
      <Segmented
        label="Comparação A/B"
        value={ab}
        onChange={(v) => engine.setAb(v)}
        options={[
          { value: 'original', label: 'A · Original', disabled },
          { value: 'processed', label: 'B · Tratado', disabled },
        ]}
      />
    </div>
  )
}

export function Transport() {
  const source = useApp((s) => s.source)
  const file = useApp((s) => s.file)
  const playing = useApp((s) => s.playing)
  const processed = useApp((s) => s.processing.state === 'done')
  const micOn = useApp((s) => s.micStatus === 'on')
  const bypass = useApp((s) => s.neuralBypass)
  const timeRef = useRef<HTMLSpanElement>(null)

  useRaf(() => {
    if (timeRef.current) timeRef.current.textContent = formatTime(engine.getPosition(), true)
  }, source === 'file' && !!file)

  // atalhos: espaço = play/pause, B = alterna A/B
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.closest('input, select, textarea, [contenteditable]')) return
      if (e.code === 'Space' && engine.state.source === 'file' && engine.state.file) {
        e.preventDefault()
        if (engine.state.playing) engine.pause()
        else engine.play()
      } else if (e.key === 'b' || e.key === 'B') {
        engine.setAb(engine.state.ab === 'original' ? 'processed' : 'original')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  if (source === 'mic') {
    return (
      <div className="transport">
        <div className="transport__group">
          <MonitorSwitch />
          <Switch label="Bypass da IA" checked={bypass} onChange={(v) => engine.setNeuralBypass(v)} disabled={!micOn} title="Desliga o modelo neural mantendo a mesma latência" />
        </div>
        <AbSwitch disabled={!micOn} />
      </div>
    )
  }

  return (
    <div className="transport">
      <div className="transport__group">
        <button type="button" className="btn btn--ghost icon-btn" onClick={() => engine.seek(0)} disabled={!file} aria-label="Voltar ao início">
          <SkipBack aria-hidden />
        </button>
        <button
          type="button"
          className="btn btn--primary btn--lg icon-btn transport__play"
          onClick={() => (playing ? engine.pause() : engine.play())}
          disabled={!file}
          aria-label={playing ? 'Pausar' : 'Reproduzir'}
        >
          {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
        </button>
        <button type="button" className="btn btn--ghost icon-btn" onClick={() => engine.stopPlayback()} disabled={!file} aria-label="Parar">
          <Square aria-hidden />
        </button>
        <div className="transport__time mono" aria-live="off">
          <span ref={timeRef}>00:00.0</span>
          <span className="transport__dur"> / {formatTime(file?.duration ?? 0, true)}</span>
        </div>
      </div>
      <AbSwitch disabled={!file || !processed} />
    </div>
  )
}
