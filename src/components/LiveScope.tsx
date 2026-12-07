import { useRef } from 'react'
import { engine } from '../audio/AudioEngine.ts'
import { fitCanvas, useApp, useRaf } from '../hooks/useApp.ts'
import { readLevel } from './AudioMeters.tsx'

const COLS = 480

/**
 * Visualização em tempo real: envelope do sinal original (cinza) sobreposto ao
 * resultado tratado (lavanda), rolando da direita para a esquerda.
 */
export function LiveScope() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const on = useApp((s) => s.micStatus === 'on')
  const vad = useApp((s) => s.vad)
  const hist = useRef({ orig: new Float32Array(COLS), proc: new Float32Array(COLS), head: 0, buf: new Float32Array(2048) })

  useRaf(() => {
    const c = canvas.current
    if (!c) return
    const h = hist.current
    const dry = engine.dryAnalyser
    const pro = engine.processedAnalyser
    let o = 0
    let p = 0
    if (on && dry && pro) {
      o = readLevel(dry, h.buf).peak
      p = readLevel(pro, h.buf).peak
    }
    h.orig[h.head] = o
    h.proc[h.head] = p
    h.head = (h.head + 1) % COLS

    const { g, w, h: H, dpr } = fitCanvas(c)
    g.clearRect(0, 0, w, H)
    const mid = H / 2
    // grade sutil
    g.fillStyle = 'rgba(255,255,255,0.05)'
    g.fillRect(0, Math.round(mid), w, 1)
    const colW = w / COLS
    const scale = (x: number) => {
      // escala logarítmica suave para mostrar níveis baixos (ruído)
      const db = x > 0 ? 20 * Math.log10(x) : -90
      return Math.max(0, ((db + 72) / 72) ** 1.6) * 0.92
    }
    const drawSeries = (arr: Float32Array, color: string) => {
      g.fillStyle = color
      for (let i = 0; i < COLS; i++) {
        const v = arr[(h.head + i) % COLS]
        const amp = scale(v) * (mid - 4 * dpr)
        if (amp <= 0.5) continue
        const x = i * colW
        g.fillRect(x, mid - amp, Math.max(1, colW - 0.5 * dpr), amp * 2)
      }
    }
    drawSeries(h.orig, 'rgba(120,120,135,0.45)')
    drawSeries(h.proc, '#b9aef7')
  })

  return (
    <div className="stage__canvas-wrap">
      <canvas ref={canvas} className="stage__canvas" aria-label="Visualização do sinal original e tratado em tempo real" role="img" />
      {!on && <div className="stage__empty">Conecte um microfone para ver o sinal em tempo real</div>}
      <div className="stage__legend">
        <span><i className="sw sw--orig" /> Original</span>
        <span><i className="sw sw--voice" /> Tratado</span>
        {on && vad >= 0 && (
          <span className={`vad ${vad > 0.6 ? 'is-on' : ''}`} title="Probabilidade de voz estimada pelo RNNoise">
            Voz {Math.round(vad * 100)}%
          </span>
        )}
      </div>
    </div>
  )
}
