import { useRef, type KeyboardEvent, type PointerEvent } from 'react'

interface Props {
  label: string
  value: number
  min: number
  max: number
  step: number
  unity?: number
  color: string
  defaultValue: number
  format: (v: number) => string
  onChange: (v: number) => void
  disabled?: boolean
}

/**
 * Fader vertical de console (role="slider"): arraste, clique na trilha, roda do mouse,
 * teclado (setas, PageUp/Down, Home/End) e duplo clique para restaurar.
 */
export function Fader({ label, value, min, max, step, unity, color, defaultValue, format, onChange, disabled }: Props) {
  const track = useRef<HTMLDivElement>(null)
  const frac = (value - min) / (max - min)
  const clamp = (v: number) => Math.min(max, Math.max(min, Math.round(v / step) * step))

  const fromPointer = (e: PointerEvent) => {
    const r = track.current!.getBoundingClientRect()
    const f = 1 - (e.clientY - r.top) / r.height
    onChange(clamp(min + f * (max - min)))
  }
  const onKey = (e: KeyboardEvent) => {
    const big = (max - min) / 10
    let v = value
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') v += step
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') v -= step
    else if (e.key === 'PageUp') v += big
    else if (e.key === 'PageDown') v -= big
    else if (e.key === 'Home') v = min
    else if (e.key === 'End') v = max
    else return
    e.preventDefault()
    onChange(clamp(v))
  }

  return (
    <div
      className={`vfader ${disabled ? 'is-disabled' : ''}`}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={format(value)}
      aria-orientation="vertical"
      aria-disabled={disabled}
      title="Duplo clique para restaurar"
      onKeyDown={disabled ? undefined : onKey}
      onDoubleClick={() => !disabled && onChange(defaultValue)}
      onWheel={(e) => {
        if (disabled) return
        onChange(clamp(value + (e.deltaY < 0 ? step : -step) * 2))
      }}
      onPointerDown={(e) => {
        if (disabled) return
        e.currentTarget.setPointerCapture(e.pointerId)
        fromPointer(e)
      }}
      onPointerMove={(e) => {
        if (!disabled && e.currentTarget.hasPointerCapture(e.pointerId)) fromPointer(e)
      }}
    >
      <div ref={track} className="vfader__track">
        <i className="vfader__fill" style={{ height: `${frac * 100}%`, background: color }} />
        {unity !== undefined && <span className="vfader__unity" style={{ bottom: `${((unity - min) / (max - min)) * 100}%` }} />}
        <span className="vfader__cap" style={{ bottom: `${frac * 100}%` }} />
      </div>
    </div>
  )
}
