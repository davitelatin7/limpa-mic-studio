import { Download, Pause, Play, Trash2, FileAudio } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { engine } from '../audio/AudioEngine.ts'
import type { Recording } from '../audio/RecordingManager.ts'
import { formatTime, useApp, useRaf } from '../hooks/useApp.ts'

function extFor(mime: string) {
  if (mime.includes('ogg')) return 'ogg'
  if (mime.includes('mp4')) return 'm4a'
  return 'webm'
}

export function RecordingHistory() {
  const recordings = useApp((s) => s.recordings)
  const audio = useRef<HTMLAudioElement | null>(null)
  const [playingId, setPlayingId] = useState<string | null>(null)
  const bars = useRef(new Map<string, HTMLElement>())

  useEffect(() => {
    const a = new Audio()
    a.preload = 'auto'
    a.onended = () => setPlayingId(null)
    audio.current = a
    return () => {
      a.pause()
      a.removeAttribute('src')
      a.load()
    }
  }, [])

  useEffect(() => {
    if (playingId && !recordings.some((r) => r.id === playingId)) {
      audio.current?.pause()
      setPlayingId(null)
    }
  }, [recordings, playingId])

  useRaf(() => {
    const a = audio.current
    if (!a || !playingId) return
    const el = bars.current.get(playingId)
    const rec = recordings.find((r) => r.id === playingId)
    const dur = Number.isFinite(a.duration) && a.duration > 0 ? a.duration : (rec?.duration ?? 1)
    if (el) el.style.width = `${Math.min(100, (a.currentTime / dur) * 100)}%`
  }, !!playingId)

  const toggle = (r: Recording) => {
    const a = audio.current
    if (!a) return
    if (playingId === r.id) {
      a.pause()
      setPlayingId(null)
      return
    }
    a.src = r.url
    a.currentTime = 0
    void a.play().then(() => setPlayingId(r.id)).catch(() => setPlayingId(null))
  }

  if (recordings.length === 0) return <p className="history__empty">As gravações desta sessão aparecem aqui.</p>

  return (
    <div className="history">
      <h3 className="history__title">Gravações da sessão</h3>
      <ul className="history__list">
        {recordings.map((r) => (
          <li key={r.id} className={`take ${playingId === r.id ? 'is-playing' : ''}`}>
            <button type="button" className="btn icon-btn take__play" onClick={() => toggle(r)} aria-label={playingId === r.id ? `Pausar ${r.name}` : `Ouvir ${r.name}`}>
              {playingId === r.id ? <Pause aria-hidden /> : <Play aria-hidden />}
            </button>
            <div className="take__main">
              <input className="take__name" value={r.name} aria-label="Nome da gravação" onChange={(e) => engine.renameRecording(r.id, e.target.value)} />
              <div className="take__meta mono">
                {formatTime(r.duration)} · {r.engine} · {(r.blob.size / 1024).toFixed(0)} KB
              </div>
              <div className="take__bar">
                <i ref={(el) => { if (el) bars.current.set(r.id, el); else bars.current.delete(r.id) }} />
              </div>
            </div>
            <div className="take__actions">
              <a className="btn btn--ghost icon-btn" href={r.url} download={`${r.name.trim() || 'gravacao'}.${extFor(r.mimeType)}`} aria-label={`Baixar ${r.name}`} title="Baixar">
                <Download aria-hidden />
              </a>
              <button type="button" className="btn btn--ghost icon-btn" onClick={() => void engine.openRecordingInEditor(r.id)} aria-label={`Abrir ${r.name} no editor`} title="Abrir no editor (exportar WAV/MP3)">
                <FileAudio aria-hidden />
              </button>
              <button type="button" className="btn btn--ghost icon-btn take__delete" onClick={() => engine.deleteRecording(r.id)} aria-label={`Excluir ${r.name}`} title="Excluir">
                <Trash2 aria-hidden />
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
