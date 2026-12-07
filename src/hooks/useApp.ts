import { useEffect, useLayoutEffect, useRef } from 'react'
import { engine, type AppState } from '../audio/AudioEngine.ts'
import { useStore } from '../state/store.ts'

export function useApp<S>(selector: (s: AppState) => S): S {
  return useStore(engine.store, selector)
}

/** Executa `cb` a cada quadro de animação enquanto `active` for verdadeiro. */
export function useRaf(cb: (t: number) => void, active = true) {
  const ref = useRef(cb)
  useLayoutEffect(() => {
    ref.current = cb
  })
  useEffect(() => {
    if (!active) return
    let id = 0
    const loop = (t: number) => {
      ref.current(t)
      id = requestAnimationFrame(loop)
    }
    id = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(id)
  }, [active])
}

/** Ajusta um canvas à densidade de pixels da tela e retorna o contexto 2D. */
export function fitCanvas(canvas: HTMLCanvasElement) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const w = Math.max(1, Math.round(canvas.clientWidth * dpr))
  const h = Math.max(1, Math.round(canvas.clientHeight * dpr))
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  }
  const g = canvas.getContext('2d')!
  return { g, w, h, dpr }
}

export function formatTime(sec: number, withMs = false) {
  if (!Number.isFinite(sec) || sec < 0) sec = 0
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  const base = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return withMs ? `${base}.${String(Math.floor((sec % 1) * 10))}` : base
}
