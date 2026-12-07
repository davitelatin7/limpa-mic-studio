import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { engine } from '../audio/AudioEngine.ts'
import { fitCanvas, formatTime, useApp, useRaf } from '../hooks/useApp.ts'

interface Peaks {
  min: Float32Array
  max: Float32Array
}

function computePeaks(data: Float32Array, cols: number): Peaks {
  const min = new Float32Array(cols)
  const max = new Float32Array(cols)
  const step = data.length / cols
  for (let c = 0; c < cols; c++) {
    const a = Math.floor(c * step)
    const b = Math.min(data.length, Math.floor((c + 1) * step))
    let lo = 0
    let hi = 0
    for (let i = a; i < b; i++) {
      const v = data[i]
      if (v < lo) lo = v
      if (v > hi) hi = v
    }
    min[c] = lo
    max[c] = hi
  }
  return { min, max }
}

/** Waveform do arquivo: original (cinza) e voz tratada (lavanda), com cabeça de leitura e navegação. */
export function Waveform() {
  const base = useRef<HTMLCanvasElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const timeRef = useRef<HTMLSpanElement>(null)
  const file = useApp((s) => s.file)
  const processing = useApp((s) => s.processing)
  const playing = useApp((s) => s.playing)
  const ab = useApp((s) => s.ab)
  const [hover, setHover] = useState<number | null>(null)
  const version = useRef(-1)
  const peaks = useRef<{ orig: Peaks | null; voice: Peaks | null; cols: number }>({ orig: null, voice: null, cols: 0 })
  const duration = file?.duration ?? 0

  // desenha a waveform estática quando os buffers ou o tamanho mudam
  useEffect(() => {
    const c = base.current
    if (!c) return
    const draw = () => {
      const fb = engine.getFileBuffers()
      const { g, w, h } = fitCanvas(c)
      g.clearRect(0, 0, w, h)
      if (!fb) return
      const cols = Math.max(64, Math.floor(w / 2))
      if (version.current !== engine.fileVersion || peaks.current.cols !== cols) {
        version.current = engine.fileVersion
        peaks.current = {
          cols,
          orig: computePeaks(fb.original.getChannelData(0), cols),
          voice: fb.voice ? computePeaks(fb.voice.getChannelData(0), cols) : null,
        }
      }
      const mid = h / 2
      const colW = w / cols
      const drawPeaks = (p: Peaks, color: string) => {
        g.fillStyle = color
        for (let i = 0; i < cols; i++) {
          const y1 = mid - p.max[i] * mid * 0.95
          const y2 = mid - p.min[i] * mid * 0.95
          g.fillRect(i * colW, y1, Math.max(1, colW * 0.7), Math.max(1, y2 - y1))
        }
      }
      const { orig, voice } = peaks.current
      const showOrigStrong = !voice || ab === 'original'
      if (orig) drawPeaks(orig, showOrigStrong ? 'rgba(170,170,185,0.75)' : 'rgba(120,120,135,0.35)')
      if (voice && ab !== 'original') drawPeaks(voice, '#b9aef7')
    }
    draw()
    const ro = new ResizeObserver(draw)
    ro.observe(c)
    return () => ro.disconnect()
  }, [file, processing.state, ab])

  useRaf(() => {
    const pos = engine.getPosition()
    if (head.current && duration > 0) head.current.style.transform = `translateX(${(pos / duration) * (head.current.parentElement?.clientWidth ?? 0)}px)`
    if (timeRef.current) timeRef.current.textContent = formatTime(pos, true)
  }, !!file)

  const timeAt = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * duration
  }
  const onKey = (e: KeyboardEvent) => {
    const pos = engine.getPosition()
    if (e.key === 'ArrowRight') engine.seek(pos + 5)
    else if (e.key === 'ArrowLeft') engine.seek(pos - 5)
    else if (e.key === 'Home') engine.seek(0)
    else return
    e.preventDefault()
  }

  return (
    <div className="stage__canvas-wrap">
      {file ? (
        <div
          className="wave"
          role="slider"
          tabIndex={0}
          aria-label="Linha do tempo"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(engine.getPosition())}
          aria-valuetext={formatTime(engine.getPosition())}
          onKeyDown={onKey}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            engine.seek(timeAt(e))
          }}
          onPointerMove={(e) => {
            setHover(timeAt(e))
            if (e.buttons === 1) engine.seek(timeAt(e))
          }}
          onPointerLeave={() => setHover(null)}
        >
          <canvas ref={base} className="stage__canvas" />
          <div ref={head} className={`wave__head ${playing ? 'is-playing' : ''}`} />
          {hover !== null && (
            <div className="wave__hover mono" style={{ left: `${(hover / duration) * 100}%` }}>
              {formatTime(hover, true)}
            </div>
          )}
          <span ref={timeRef} className="sr-only" />
        </div>
      ) : (
        <div className="stage__empty">Importe um arquivo para ver a forma de onda</div>
      )}
      <div className="stage__legend">
        <span><i className="sw sw--orig" /> Original</span>
        <span><i className="sw sw--voice" /> Voz tratada</span>
        {file && processing.state !== 'done' && <span className="stage__note">Ainda não processado</span>}
      </div>
    </div>
  )
}
