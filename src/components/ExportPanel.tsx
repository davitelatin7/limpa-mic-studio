import { Download, FileOutput, AlertTriangle, Play, Pause } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { engine } from '../audio/AudioEngine.ts'
import { webmOpusSupported, type ExportFormat } from '../audio/AudioExporter.ts'
import type { WavDepth } from '../audio/encoders/wav.ts'
import { formatTime, useApp } from '../hooks/useApp.ts'
import { Segmented } from './ui/Segmented.tsx'

export function ExportPanel() {
  const file = useApp((s) => s.file)
  const processed = useApp((s) => s.processing.state === 'done')
  const ex = useApp((s) => s.exportState)
  const playing = useApp((s) => s.playing)
  const ab = useApp((s) => s.ab)
  const [format, setFormat] = useState<ExportFormat>('wav')
  const [depth, setDepth] = useState<WavDepth>(24)
  const [kbps, setKbps] = useState(192)
  const [name, setName] = useState('')
  const [opus, setOpus] = useState<boolean | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const preview = useRef<HTMLAudioElement | null>(null)

  useEffect(() => {
    void webmOpusSupported().then(setOpus)
  }, [])
  useEffect(() => {
    if (file) setName(`${file.name.replace(/\.[^.]+$/, '')}-limpo`)
  }, [file])
  useEffect(() => () => preview.current?.pause(), [])
  useEffect(() => {
    preview.current?.pause()
    setPreviewing(false)
  }, [ex.result?.url])

  const working = ex.state === 'working'
  const canExport = !!file && processed && !working && name.trim().length > 0

  const togglePreview = () => {
    const url = ex.result?.url
    if (!url) return
    if (!preview.current) {
      preview.current = new Audio()
      preview.current.onended = () => setPreviewing(false)
    }
    const a = preview.current
    if (previewing) {
      a.pause()
      setPreviewing(false)
    } else {
      engine.pause()
      if (a.src !== url) a.src = url
      void a.play().then(() => setPreviewing(true))
    }
  }

  return (
    <div className="export">
      {!file && <p className="hint">Importe e processe um arquivo (ou abra uma gravação no editor) para exportar.</p>}
      {file && !processed && (
        <div className="alert alert--info">
          <AlertTriangle aria-hidden />
          <span>Processe o arquivo com a IA antes de exportar. O original nunca é exportado no lugar do resultado tratado.</span>
        </div>
      )}
      <div className="export__grid">
        <label className="field export__name">
          <span>Nome do arquivo</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} disabled={!file} maxLength={120} />
        </label>
        <div className="field">
          <span>Formato</span>
          <Segmented
            label="Formato"
            value={format}
            onChange={setFormat}
            options={[
              { value: 'wav', label: 'WAV' },
              { value: 'webm', label: 'WebM/Opus', disabled: opus === false, title: opus === false ? 'Codificador Opus indisponível neste navegador' : undefined },
              { value: 'mp3', label: 'MP3' },
            ]}
          />
        </div>
        {format === 'wav' && (
          <div className="field">
            <span>Resolução</span>
            <Segmented
              label="Resolução WAV"
              value={String(depth) as '16' | '24' | '32'}
              onChange={(v) => setDepth(Number(v) as WavDepth)}
              options={[
                { value: '16', label: '16 bit' },
                { value: '24', label: '24 bit' },
                { value: '32', label: '32 float' },
              ]}
            />
          </div>
        )}
        {format === 'mp3' && (
          <div className="field">
            <span>Taxa</span>
            <Segmented
              label="Taxa MP3"
              value={String(kbps) as '128' | '192' | '320'}
              onChange={(v) => setKbps(Number(v))}
              options={[
                { value: '128', label: '128k' },
                { value: '192', label: '192k' },
                { value: '320', label: '320k' },
              ]}
            />
          </div>
        )}
      </div>

      <div className="export__actions">
        <button type="button" className="btn btn--ghost" disabled={!file || !processed} onClick={() => { if (ab !== 'processed') engine.setAb('processed'); if (playing) engine.pause(); else engine.play() }}>
          {playing ? <Pause aria-hidden /> : <Play aria-hidden />} Prévia da mixagem
        </button>
        <button type="button" className="btn btn--primary" disabled={!canExport} onClick={() => void engine.exportFile({ format, fileName: name, wavDepth: depth, mp3Kbps: kbps })}>
          <FileOutput aria-hidden /> {working ? 'Exportando…' : 'Exportar'}
        </button>
      </div>
      <p className="hint">48 kHz mono. A exportação usa exatamente os ajustes atuais de Voz, Ambiente e ferramentas.</p>

      {working && (
        <div className="export__progress">
          <span className="label">{ex.stage} · {Math.round(ex.progress * 100)}%</span>
          <div className="progress">
            <i style={{ width: `${Math.round(ex.progress * 100)}%` }} />
          </div>
        </div>
      )}
      {ex.state === 'error' && (
        <div className="alert" role="alert">
          <AlertTriangle aria-hidden />
          <span>{ex.message}</span>
        </div>
      )}
      {ex.state === 'done' && ex.result && (
        <div className="export__result">
          <button type="button" className="btn icon-btn" onClick={togglePreview} aria-label={previewing ? 'Pausar arquivo exportado' : 'Ouvir arquivo exportado'}>
            {previewing ? <Pause aria-hidden /> : <Play aria-hidden />}
          </button>
          <div className="export__file">
            <span className="export__fname">{ex.result.fileName}</span>
            <span className="mono hint">
              {formatTime(ex.result.duration)} · {(ex.result.blob.size / 1024 / 1024).toFixed(2)} MB · pico {ex.result.peakDb.toFixed(1)} dBFS
            </span>
          </div>
          <a className="btn btn--primary" href={ex.result.url} download={ex.result.fileName}>
            <Download aria-hidden /> Baixar
          </a>
        </div>
      )}
    </div>
  )
}
