import {
  AudioWaveform,
  Check,
  ChevronDown,
  Disc3,
  Headphones,
  Mic2,
  Radio,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Waves,
} from 'lucide-react'
import { engine } from '../audio/AudioEngine.ts'
import { ENGINE_INFO } from '../audio/engines/types.ts'
import { defaultMixParams, voicePreset, type VoicePresetId, type MixParams } from '../audio/params.ts'
import { useApp } from '../hooks/useApp.ts'
import { Slider } from './ui/Slider.tsx'
import { Switch } from './ui/Switch.tsx'

const PRESETS: { id: VoicePresetId; label: string; description: string }[] = [
  { id: 'natural', label: 'Natural', description: 'Sem acabamento adicional. Mantém o sinal limpo sem alterar o timbre.' },
  { id: 'studio', label: 'Studio', description: 'EQ discreto, compressão leve, de-esser e limiter para fala próxima e consistente.' },
  { id: 'podcast', label: 'Podcast', description: 'Compressão leve, presença discreta e controle de sibilância.' },
  { id: 'broadcast', label: 'Broadcast', description: 'Voz mais consistente e à frente, com processamento um pouco mais evidente.' },
  { id: 'warm', label: 'Warm', description: 'Um pouco mais de corpo nos graves, sem alterar pitch.' },
]

export function ToolsPanel() {
  const strength = useApp((s) => s.denoiseStrength)
  const liveEngine = useApp((s) => s.liveEngine)
  const fileEngine = useApp((s) => s.fileEngine)
  const fileProcessingMode = useApp((s) => s.fileProcessingMode)
  const source = useApp((s) => s.source)
  const engineStatus = useApp((s) => s.engineStatus)
  const processing = useApp((s) => s.processing)
  const capture = useApp((s) => s.capture)
  const micOn = useApp((s) => s.micStatus === 'on')
  const recording = useApp((s) => s.recState !== 'idle')
  const params = useApp((s) => s.params)
  const activeEngine = source === 'mic' ? liveEngine : fileEngine
  const engineName = ENGINE_INFO[activeEngine].name
  const modelReady = engineStatus.state === 'ready' && engineStatus.engine === activeEngine
  const modelLoading = engineStatus.state === 'loading' && engineStatus.engine === activeEngine
  const percent = Math.round(strength * 100)
  const studioFileMode = source === 'file' && fileProcessingMode === 'studio'
  const deEsser = params.deEsser
  const compressor = params.compressor
  const eq = params.eq
  const gate = params.gate
  const limiter = params.limiter

  const update = <K extends 'deEsser' | 'compressor' | 'eq' | 'gate' | 'limiter'>(key: K, patch: Partial<MixParams[K]>) => {
    engine.setParams((current) => ({ ...current, [key]: { ...current[key], ...patch } } as MixParams))
  }

  const applyPreset = (id: VoicePresetId) => {
    const preset = voicePreset(id)
    engine.setParams((current) => ({ ...preset, voice: current.voice, ambient: current.ambient, outputDb: current.outputDb }))
  }
  const resetStudioEffects = () => {
    const defaults = defaultMixParams()
    engine.setParams((current) => ({ ...current, gate: defaults.gate, eq: defaults.eq, deEsser: defaults.deEsser, compressor: defaults.compressor, limiter: defaults.limiter }))
  }

  return (
    <div className="tools-stack">
      <section className="noise-control" aria-labelledby="noise-control-title">
        <div className="noise-control__top">
          <div className="noise-control__identity">
            <span className="noise-control__icon"><SlidersHorizontal size={17} aria-hidden /></span>
            <div>
              <h2 id="noise-control-title">Redução de ruído</h2>
              <p>{studioFileMode ? 'Intensidade da limpeza neural e da desreverberação.' : 'Limpeza neural sem EQ, compressor ou mudança de pitch.'}</p>
            </div>
          </div>
          <button type="button" className="btn btn--ghost icon-btn noise-control__reset" onClick={() => engine.setDenoiseStrength(0.85)} title="Restaurar intensidade recomendada" aria-label="Restaurar intensidade recomendada">
            <RotateCcw size={15} aria-hidden />
          </button>
        </div>

        <div className="noise-control__value-row">
          <span className="noise-control__value-label"><Sparkles size={14} aria-hidden /> {studioFileMode ? 'Força do Studio IA' : 'Intensidade da limpeza'}</span>
          <output className="noise-control__value" aria-live="polite">{percent}%</output>
        </div>
        <div className="noise-control__slider">
          <span>Mais natural</span>
          <Slider
            label="Intensidade da redução de ruído"
            value={percent}
            min={0}
            max={100}
            step={1}
            defaultValue={85}
            hideLabel
            onChange={(v) => engine.setDenoiseStrength(v / 100)}
          />
          <span>Mais remoção</span>
        </div>

        <div className="noise-control__footer">
          <span className={`noise-control__status ${modelReady ? 'is-ready' : ''}`}>
            <i /> {modelReady ? 'Motor neural ativo' : modelLoading ? 'Carregando modelo' : 'Motor neural'} · {engineName}
          </span>
          <span className="noise-control__preserve"><ShieldCheck size={13} aria-hidden /> Voz sem pitch shift</span>
        </div>
        <p className="noise-control__note">{studioFileMode ? 'O Clear mistura o áudio aprimorado com o original nessa proporção. Use 60–80% para preservar mais respiração e textura.' : 'Ajuste até o ruído desaparecer sem deixar a fala metálica.'} {source === 'file' && processing.state === 'done' ? 'O arquivo será processado novamente ao soltar o controle.' : ''}</p>
      </section>

      <section className="studio-panel" aria-labelledby="studio-title">
        <div className="studio-panel__header">
          <div className="studio-panel__title-wrap">
            <span className="studio-panel__icon"><AudioWaveform size={17} aria-hidden /></span>
            <div>
              <h2 id="studio-title">Acabamento de estúdio</h2>
              <p>Efeitos opcionais; Studio é o ponto de partida recomendado para voz falada.</p>
            </div>
          </div>
          <button type="button" className="btn btn--ghost icon-btn" onClick={resetStudioEffects} title="Desligar todos os efeitos" aria-label="Desligar todos os efeitos">
            <RotateCcw size={15} aria-hidden />
          </button>
        </div>

        <div className="studio-presets" role="group" aria-label="Presets de voz">
          {PRESETS.map((preset) => (
            <button key={preset.id} type="button" className={`studio-preset ${preset.id === 'natural' && !eq.enabled && !compressor.enabled && !deEsser.enabled && !limiter.enabled && !gate.enabled ? 'is-active' : ''}`} onClick={() => applyPreset(preset.id)} title={preset.description}>
              {preset.id === 'natural' && <Check size={12} aria-hidden />}
              {preset.label}
            </button>
          ))}
        </div>
        <p className="studio-panel__hint">{!eq.enabled && !compressor.enabled && !deEsser.enabled && !limiter.enabled && !gate.enabled ? 'Processamento tonal desligado: a voz permanece sem acabamento adicional.' : 'Preset aplicado. Compare com o original e reduza os controles caso a voz perca naturalidade.'}</p>

        <div className="studio-tools">
          <details className="studio-tool" open>
            <summary>
              <span className="studio-tool__identity"><Waves size={15} aria-hidden /><span><b>De-esser</b><small>Suaviza sons de “S” e “CH” excessivos</small></span></span>
              <span className={`studio-tool__state ${deEsser.enabled ? 'is-on' : ''}`}>{deEsser.enabled ? 'Ativo' : 'Off'} <ChevronDown size={14} aria-hidden /></span>
            </summary>
            <div className="studio-tool__body">
              <Switch label="Ativar de-esser" checked={deEsser.enabled} onChange={(v) => update('deEsser', { enabled: v })} />
              <Slider label="Intensidade" value={Math.round(deEsser.amount * 100)} min={0} max={100} step={1} defaultValue={35} disabled={!deEsser.enabled} format={(v) => `${v}%`} onChange={(v) => update('deEsser', { amount: v / 100 })} />
              <Slider label="Região de frequência" value={deEsser.frequencyHz} min={3500} max={8500} step={100} defaultValue={5600} disabled={!deEsser.enabled} format={(v) => `${(v / 1000).toFixed(1)} kHz`} onChange={(v) => update('deEsser', { frequencyHz: v })} />
              <Slider label="Limiar" value={deEsser.thresholdDb} min={-50} max={-12} step={1} defaultValue={-32} disabled={!deEsser.enabled} format={(v) => `${v} dB`} onChange={(v) => update('deEsser', { thresholdDb: v })} />
            </div>
          </details>

          <details className="studio-tool">
            <summary>
              <span className="studio-tool__identity"><Disc3 size={15} aria-hidden /><span><b>Compressor</b><small>Controla picos e aproxima o volume da fala</small></span></span>
              <span className={`studio-tool__state ${compressor.enabled ? 'is-on' : ''}`}>{compressor.enabled ? 'Ativo' : 'Off'} <ChevronDown size={14} aria-hidden /></span>
            </summary>
            <div className="studio-tool__body">
              <Switch label="Ativar compressor" checked={compressor.enabled} onChange={(v) => update('compressor', { enabled: v })} />
              <Slider label="Limiar" value={compressor.thresholdDb} min={-36} max={-6} step={1} defaultValue={-21} disabled={!compressor.enabled} format={(v) => `${v} dB`} onChange={(v) => update('compressor', { thresholdDb: v })} />
              <Slider label="Proporção" value={compressor.ratio} min={1} max={5} step={0.1} defaultValue={2.2} disabled={!compressor.enabled} format={(v) => `${v.toFixed(1)}:1`} onChange={(v) => update('compressor', { ratio: v })} />
              <Slider label="Ganho de compensação" value={compressor.makeupDb} min={0} max={6} step={0.5} defaultValue={1} disabled={!compressor.enabled} format={(v) => `+${v.toFixed(1)} dB`} onChange={(v) => update('compressor', { makeupDb: v })} />
            </div>
          </details>

          <details className="studio-tool">
            <summary>
              <span className="studio-tool__identity"><SlidersHorizontal size={15} aria-hidden /><span><b>Equalizador</b><small>Correções leves de graves, médios e presença</small></span></span>
              <span className={`studio-tool__state ${eq.enabled ? 'is-on' : ''}`}>{eq.enabled ? 'Ativo' : 'Off'} <ChevronDown size={14} aria-hidden /></span>
            </summary>
            <div className="studio-tool__body">
              <Switch label="Ativar equalizador" checked={eq.enabled} onChange={(v) => update('eq', { enabled: v })} />
              <Switch label="Corte de graves / rumble" checked={eq.highpass} onChange={(v) => update('eq', { highpass: v })} disabled={!eq.enabled} />
              {eq.highpass && <Slider label="Frequência do corte" value={eq.highpassFreq} min={45} max={140} step={5} defaultValue={75} disabled={!eq.enabled} format={(v) => `${v} Hz`} onChange={(v) => update('eq', { highpassFreq: v })} />}
              {eq.bands.map((band, index) => (
                <Slider key={index} label={['Graves', 'Corpo', 'Médios', 'Presença', 'Brilho'][index]} value={band.gainDb} min={-4} max={4} step={0.25} defaultValue={0} disabled={!eq.enabled} format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(2)} dB`} onChange={(v) => {
                  const bands = eq.bands.map((item, i) => i === index ? { ...item, gainDb: v } : item)
                  update('eq', { bands })
                }} />
              ))}
            </div>
          </details>

          <details className="studio-tool">
            <summary>
              <span className="studio-tool__identity"><Radio size={15} aria-hidden /><span><b>Gate de voz</b><small>Atenua o fundo nos intervalos de silêncio</small></span></span>
              <span className={`studio-tool__state ${gate.enabled ? 'is-on' : ''}`}>{gate.enabled ? 'Ativo' : 'Off'} <ChevronDown size={14} aria-hidden /></span>
            </summary>
            <div className="studio-tool__body">
              <Switch label="Ativar gate" checked={gate.enabled} onChange={(v) => update('gate', { enabled: v })} />
              <Slider label="Sensibilidade de abertura" value={gate.thresholdDb} min={-65} max={-25} step={1} defaultValue={-50} disabled={!gate.enabled} format={(v) => `${v} dB`} onChange={(v) => update('gate', { thresholdDb: v })} />
              <p className="hint">Use com cuidado: um limiar alto pode cortar sílabas baixas e finais de palavras.</p>
            </div>
          </details>

          <details className="studio-tool">
            <summary>
              <span className="studio-tool__identity"><ShieldCheck size={15} aria-hidden /><span><b>Limiter</b><small>Protege a saída contra clipping</small></span></span>
              <span className={`studio-tool__state ${limiter.enabled ? 'is-on' : ''}`}>{limiter.enabled ? 'Ativo' : 'Off'} <ChevronDown size={14} aria-hidden /></span>
            </summary>
            <div className="studio-tool__body">
              <Switch label="Ativar limiter" checked={limiter.enabled} onChange={(v) => update('limiter', { enabled: v })} />
              <Slider label="Teto de saída" value={limiter.ceilingDb} min={-6} max={-0.3} step={0.1} defaultValue={-1.2} disabled={!limiter.enabled} format={(v) => `${v.toFixed(1)} dBFS`} onChange={(v) => update('limiter', { ceilingDb: v })} />
            </div>
          </details>
        </div>
      </section>

      <section className="echo-panel" aria-labelledby="echo-title">
        <div className="echo-panel__head">
          <span className="echo-panel__icon"><Headphones size={16} aria-hidden /></span>
          <div>
            <h2 id="echo-title">Eco de retorno</h2>
            <p>Cancelamento nativo do navegador</p>
          </div>
        </div>
        <Switch label="Reduzir som dos alto-falantes no microfone" checked={capture.echoCancellation} onChange={(v) => engine.setCapture({ echoCancellation: v })} disabled={source !== 'mic' || !micOn || recording} />
        <p className="echo-panel__note"><Mic2 size={13} aria-hidden /> Atua no som dos alto-falantes que retorna ao microfone. Para reverberação do quarto, abra uma gravação no editor e escolha <b>Studio IA · eco + ruído</b> no método de tratamento do arquivo.</p>
        {!micOn && <p className="hint">Conecte o microfone para aplicar essa configuração.</p>}
      </section>
    </div>
  )
}
