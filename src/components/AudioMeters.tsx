import { useRef, useState } from 'react'
import { fitCanvas, useRaf } from '../hooks/useApp.ts'

const FLOOR = -60

export function readLevel(a: AnalyserNode, buf: Float32Array<ArrayBuffer>) {
  a.getFloatTimeDomainData(buf)
  let peak = 0
  let sum = 0
  for (let i = 0; i < buf.length; i++) {
    const v = buf[i]
    const x = v < 0 ? -v : v
    if (x > peak) peak = x
    sum += v * v
  }
  return { peak, rms: Math.sqrt(sum / buf.length) }
}

export const toDb = (x: number) => (x > 0 ? 20 * Math.log10(x) : -Infinity)
const norm = (db: number) => Math.max(0, Math.min(1, (db - FLOOR) / -FLOOR))

interface MeterProps {
  getAnalyser: () => AnalyserNode | null
  orientation?: 'vertical' | 'horizontal'
  label: string
  showValue?: boolean
  className?: string
}

/**
 * Medidor de pico + RMS (dBFS) desenhado em canvas a cada quadro, com retenção de
 * pico e indicador de clipping (≥ -0,1 dBFS, mantido por 1,5 s).
 */
export function Meter({ getAnalyser, orientation = 'vertical', label, showValue = true, className }: MeterProps) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const valueRef = useRef<HTMLSpanElement>(null)
  const state = useRef({ peakHold: -Infinity, holdUntil: 0, rmsSmooth: -Infinity, peakSmooth: -Infinity, clipUntil: 0, buf: new Float32Array(2048) })
  const [clip, setClip] = useState(false)

  useRaf((t) => {
    const c = canvas.current
    if (!c) return
    const s = state.current
    const a = getAnalyser()
    let peakDb = -Infinity
    let rmsDb = -Infinity
    if (a) {
      if (s.buf.length !== a.fftSize) s.buf = new Float32Array(a.fftSize)
      const l = readLevel(a, s.buf)
      peakDb = toDb(l.peak)
      rmsDb = toDb(l.rms)
    }
    // balística: subida imediata, queda ~20 dB/s
    const fall = 0.35
    s.peakSmooth = peakDb > s.peakSmooth ? peakDb : Math.max(peakDb, s.peakSmooth - fall)
    s.rmsSmooth = rmsDb > s.rmsSmooth ? rmsDb : Math.max(rmsDb, s.rmsSmooth - fall)
    if (peakDb > s.peakHold || t > s.holdUntil) {
      s.peakHold = peakDb
      s.holdUntil = t + 1200
    }
    if (peakDb >= -0.1) s.clipUntil = t + 1500
    const clipping = t < s.clipUntil
    if (clipping !== clip) setClip(clipping)

    const { g, w, h } = fitCanvas(c)
    g.clearRect(0, 0, w, h)
    const vertical = orientation === 'vertical'
    const len = vertical ? h : w
    const thick = vertical ? w : h
    const draw = (from: number, to: number, color: string, alpha = 1) => {
      g.globalAlpha = alpha
      g.fillStyle = color
      if (vertical) g.fillRect(0, h - to * len, thick, (to - from) * len)
      else g.fillRect(from * len, 0, (to - from) * len, thick)
      g.globalAlpha = 1
    }
    // trilho
    draw(0, 1, '#1c1c21')
    // zonas: verde-lavanda até -18, âmbar até -6, vermelho acima
    const seg = (lvl: number, alpha: number) => {
      const n = norm(lvl)
      const z1 = norm(-18)
      const z2 = norm(-6)
      draw(0, Math.min(n, z1), '#b9aef7', alpha)
      if (n > z1) draw(z1, Math.min(n, z2), '#d8b679', alpha)
      if (n > z2) draw(z2, n, '#ef5f6b', alpha)
    }
    seg(s.peakSmooth, 0.35)
    seg(s.rmsSmooth, 1)
    // retenção de pico
    if (Number.isFinite(s.peakHold) && s.peakHold > FLOOR) {
      const p = norm(s.peakHold)
      g.fillStyle = s.peakHold > -0.1 ? '#ef5f6b' : '#ececf1'
      const px = Math.max(1, Math.round(len * 0.008))
      if (vertical) g.fillRect(0, h - p * len, thick, px)
      else g.fillRect(p * len - px, 0, px, thick)
    }
    if (valueRef.current && showValue) {
      const v = s.peakHold
      valueRef.current.textContent = Number.isFinite(v) && v > -90 ? v.toFixed(1) : '-∞'
    }
  })

  return (
    <div className={`meter meter--${orientation} ${className ?? ''}`} role="meter" aria-label={label} aria-valuemin={FLOOR} aria-valuemax={0}>
      <span className={`meter__clip ${clip ? 'is-on' : ''}`} title="Clipping">CLIP</span>
      <canvas ref={canvas} className="meter__bar" />
      {showValue && <span ref={valueRef} className="meter__value mono">-∞</span>}
    </div>
  )
}

/** Medidor de redução de ganho (compressor/limiter/gate). */
export function GainReduction({ getDb, label, range = 24 }: { getDb: () => number; label: string; range?: number }) {
  const bar = useRef<HTMLElement>(null)
  const val = useRef<HTMLSpanElement>(null)
  const smooth = useRef(0)
  useRaf(() => {
    const db = Math.min(0, getDb() || 0)
    smooth.current = db < smooth.current ? db : smooth.current + (db - smooth.current) * 0.15
    const f = Math.min(1, -smooth.current / range)
    if (bar.current) bar.current.style.width = `${f * 100}%`
    if (val.current) val.current.textContent = `${smooth.current.toFixed(1)} dB`
  })
  return (
    <div className="gr" aria-label={label}>
      <span className="gr__label">{label}</span>
      <div className="gr__track">
        <i ref={bar} />
      </div>
      <span ref={val} className="gr__value mono">0.0 dB</span>
    </div>
  )
}
