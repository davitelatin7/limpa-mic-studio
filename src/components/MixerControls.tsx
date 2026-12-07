import type { CSSProperties } from 'react'
import { Fader } from './ui/Fader.tsx'
import { engine } from '../audio/AudioEngine.ts'
import type { ChannelParams } from '../audio/params.ts'
import { useApp } from '../hooks/useApp.ts'
import { Meter } from './AudioMeters.tsx'
import { Slider } from './ui/Slider.tsx'

type ChannelKey = 'voice' | 'ambient'

interface StripProps {
  ch: ChannelKey
  name: string
  sub: string
  color: string
  disabled: boolean
  getAnalyser: () => AnalyserNode | null
}

function ChannelStrip({ ch, name, sub, color, disabled, getAnalyser }: StripProps) {
  const p = useApp((s) => s.params[ch])
  const otherSolo = useApp((s) => s.params[ch === 'voice' ? 'ambient' : 'voice'].solo)
  const set = (patch: Partial<ChannelParams>) => engine.setParams((m) => ({ ...m, [ch]: { ...m[ch], ...patch } }))
  const pct = Math.round(p.volume * 100)
  const silenced = p.mute || (otherSolo && !p.solo)

  return (
    <div className={`strip ${silenced ? 'is-silenced' : ''}`} style={{ '--ch': color } as CSSProperties}>
      <div className="strip__head">
        <span className="strip__name">{name}</span>
        <span className="strip__sub">{sub}</span>
      </div>
      <div className="strip__body">
        <Fader
          label={`Volume ${name}`}
          value={p.volume}
          min={0}
          max={1.5}
          step={0.01}
          unity={1}
          color={color}
          defaultValue={ch === 'voice' ? 1 : 0}
          format={(v) => `${Math.round(v * 100)}%`}
          onChange={(v) => set({ volume: v })}
          disabled={disabled}
        />
        <Meter getAnalyser={getAnalyser} label={`Nível ${name}`} showValue={false} className="strip__meter" />
      </div>
      <output className="strip__value mono">{pct}%</output>
      <Slider label="Ganho" value={p.trimDb} min={-12} max={12} step={0.5} defaultValue={0} disabled={disabled} format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`} onChange={(v) => set({ trimDb: v })} />
      <div className="strip__buttons">
        <button type="button" className="chan-btn is-mute" aria-pressed={p.mute} disabled={disabled} onClick={() => set({ mute: !p.mute })} title={`Silenciar ${name}`}>
          M
        </button>
        <button type="button" className="chan-btn is-solo" aria-pressed={p.solo} disabled={disabled} onClick={() => set({ solo: !p.solo })} title={`Ouvir somente ${name}`}>
          S
        </button>
      </div>
    </div>
  )
}

export function MixerControls() {
  const source = useApp((s) => s.source)
  const micOn = useApp((s) => s.micStatus === 'on')
  const processed = useApp((s) => s.processing.state === 'done')
  const engineReady = useApp((s) => s.engineStatus.state === 'ready')
  const active = source === 'mic' ? micOn && engineReady : processed
  const outputDb = useApp((s) => s.params.outputDb)

  return (
    <section className="panel mixer" aria-labelledby="mixer-title">
      <div className="panel__head">
        <h2 id="mixer-title" className="panel__title">Mixer</h2>
        <button type="button" className="btn btn--ghost mixer__reset" onClick={() => engine.setParams((m) => ({ ...m, voice: { volume: 1, trimDb: 0, mute: false, solo: false }, ambient: { volume: 0, trimDb: 0, mute: false, solo: false } }))}>
          Restaurar
        </button>
      </div>
      <div className="mixer__strips">
        <ChannelStrip ch="voice" name="Voz" sub="Saída neural" color="var(--voice)" disabled={false} getAnalyser={() => (active ? (engine.graph?.mixer.voiceMeter ?? null) : null)} />
        <ChannelStrip ch="ambient" name="Ambiente" sub="Resíduo estimado" color="var(--ambient)" disabled={false} getAnalyser={() => (active ? (engine.graph?.mixer.ambientMeter ?? null) : null)} />
        <div className="strip strip--master">
          <div className="strip__head">
            <span className="strip__name">Saída</span>
            <span className="strip__sub">Monitor</span>
          </div>
          <div className="strip__body">
            <Meter getAnalyser={() => engine.masterAnalyser} label="Nível de saída" showValue className="strip__meter strip__meter--master" />
          </div>
          <output className="strip__value strip__value--sm mono" title="Ganho de saída">{outputDb > 0 ? '+' : ''}{outputDb.toFixed(1)}</output>
        </div>
      </div>
      <p className="hint mixer__note">
        {!active
          ? source === 'mic'
            ? 'Conecte o microfone para ativar o mixer.'
            : 'Processe o arquivo com a IA para separar voz e ambiente.'
          : 'Ambiente = tudo o que o modelo removeu (estimativa, não uma separação perfeita). Voz e Ambiente em 100% reconstroem o original.'}
      </p>
    </section>
  )
}
