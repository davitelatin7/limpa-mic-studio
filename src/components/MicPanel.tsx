import { RefreshCw, Power, PowerOff, Headphones, AlertTriangle, Settings2 } from 'lucide-react'
import { useState } from 'react'
import { engine } from '../audio/AudioEngine.ts'
import { ENGINE_INFO, type EngineId } from '../audio/engines/types.ts'
import { useApp } from '../hooks/useApp.ts'
import { Meter } from './AudioMeters.tsx'
import { Segmented } from './ui/Segmented.tsx'
import { Slider } from './ui/Slider.tsx'
import { Switch } from './ui/Switch.tsx'

const ENGINES: EngineId[] = ['gtcrn', 'rnnoise']

function deviceLabel(label: string, isDefault: boolean) {
  const clean = label.replace(/^(default|padrão)\s*-\s*/i, '')
  return isDefault ? `Padrão do sistema · ${clean}` : clean
}

export function MicPanel() {
  const devices = useApp((s) => s.devices)
  const selected = useApp((s) => s.selectedDeviceId)
  const micStatus = useApp((s) => s.micStatus)
  const micError = useApp((s) => s.micError)
  const permission = useApp((s) => s.permission)
  const capture = useApp((s) => s.capture)
  const active = useApp((s) => s.activeDevice)
  const inputGainDb = useApp((s) => s.inputGainDb)
  const liveEngine = useApp((s) => s.liveEngine)
  const engineStatus = useApp((s) => s.engineStatus)
  const recState = useApp((s) => s.recState)
  const [showOpts, setShowOpts] = useState(false)
  const on = micStatus === 'on'
  const busy = micStatus === 'connecting' || engineStatus.state === 'loading'
  const recording = recState !== 'idle'

  return (
    <section className="panel source-panel" aria-labelledby="mic-title">
      <div className="panel__head">
        <h2 id="mic-title" className="panel__title">Entrada</h2>
        <div className="panel__actions">
          <button type="button" className="btn btn--ghost icon-btn" onClick={() => engine.refreshDevices()} aria-label="Atualizar lista de microfones" title="Atualizar lista de microfones">
            <RefreshCw aria-hidden />
          </button>
          <button type="button" className={`btn btn--ghost icon-btn ${showOpts ? 'is-active' : ''}`} aria-expanded={showOpts} aria-controls="capture-opts" onClick={() => setShowOpts((v) => !v)} aria-label="Opções de captura" title="Opções de captura do navegador">
            <Settings2 aria-hidden />
          </button>
        </div>
      </div>

      <div className="mic-row">
        <label className="field mic-row__device">
          <span>Microfone</span>
          <select
            className="select"
            value={selected ?? ''}
            disabled={recording || devices.length === 0}
            onChange={(e) => {
              const id = e.target.value
              if (on) void engine.connectMic(id)
              else engine.store.set({ selectedDeviceId: id })
            }}
          >
            {devices.length === 0 && <option value="">Nenhum dispositivo encontrado</option>}
            {devices.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {deviceLabel(d.label, d.isDefault)}
              </option>
            ))}
          </select>
        </label>
        {on ? (
          <button type="button" className="btn mic-row__btn" onClick={() => engine.disconnectMic()} disabled={recording}>
            <PowerOff aria-hidden /> Desconectar
          </button>
        ) : (
          <button type="button" className="btn btn--primary mic-row__btn" onClick={() => engine.connectMic()} disabled={busy}>
            <Power aria-hidden /> {micStatus === 'connecting' ? 'Conectando…' : micStatus === 'error' ? 'Reconectar' : 'Conectar'}
          </button>
        )}
      </div>

      {permission !== 'granted' && micStatus === 'off' && devices.length > 0 && (
        <p className="hint">O navegador vai pedir permissão. Os nomes dos dispositivos aparecem após a autorização.</p>
      )}
      {micError && (
        <div className="alert" role="alert">
          <AlertTriangle aria-hidden />
          <span>{micError}</span>
        </div>
      )}

      {showOpts && (
        <div id="capture-opts" className="capture-opts">
          <p className="hint">Processamento nativo opcional do navegador. Mantenha desligado para que a IA receba o sinal bruto; o eco de retorno é ajustado no painel de estúdio.</p>
          <Switch label="Supressão de ruído do navegador" checked={capture.noiseSuppression} onChange={(v) => engine.setCapture({ noiseSuppression: v })} disabled={recording} />
          <Switch label="Controle automático de ganho" checked={capture.autoGainControl} onChange={(v) => engine.setCapture({ autoGainControl: v })} disabled={recording} />
          {active && (
            <p className="hint mono">
              Aplicado: {active.sampleRate ? `${active.sampleRate / 1000} kHz` : 'taxa n/d'} · NS {active.noiseSuppression ? 'on' : 'off'} · AGC {active.autoGainControl ? 'on' : 'off'} · EC {active.echoCancellation ? 'on' : 'off'}
            </p>
          )}
        </div>
      )}

      <div className="input-strip">
        <Slider label="Ganho de entrada" value={inputGainDb} min={-24} max={24} step={0.5} defaultValue={0} format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`} onChange={(v) => engine.setInputGain(v)} />
        <Meter getAnalyser={() => (on ? engine.inputAnalyser : null)} orientation="horizontal" label="Nível de entrada" />
      </div>

      <div className="engine-pick">
        <span className="label" id="live-engine-label">Modelo neural em tempo real</span>
        <Segmented
          label="Modelo neural em tempo real"
          value={liveEngine}
          onChange={(v) => void engine.setLiveEngine(v)}
          options={ENGINES.map((id) => ({ value: id, label: ENGINE_INFO[id].short, disabled: recording || busy, title: ENGINE_INFO[id].description }))}
        />
        <p className="hint">{ENGINE_INFO[liveEngine].description}</p>
        {engineStatus.state === 'loading' && (
          <div className="progress" aria-label={engineStatus.label}>
            <i style={{ width: `${Math.round(engineStatus.progress * 100)}%` }} />
          </div>
        )}
        {engineStatus.state === 'error' && engineStatus.message && (
          <div className="alert" role="alert">
            <AlertTriangle aria-hidden />
            <span>{engineStatus.message}</span>
          </div>
        )}
      </div>
    </section>
  )
}

export function MonitorSwitch() {
  const monitoring = useApp((s) => s.monitoring)
  const on = useApp((s) => s.micStatus === 'on')
  return (
    <label className="switch monitor-switch" title="Ouça o resultado nos fones. Use fones de ouvido para evitar microfonia.">
      <input type="checkbox" role="switch" checked={monitoring} disabled={!on} onChange={(e) => engine.setMonitoring(e.target.checked)} />
      <Headphones aria-hidden size={15} />
      <span>Monitorar</span>
    </label>
  )
}
