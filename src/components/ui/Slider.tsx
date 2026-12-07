import { useId, type CSSProperties } from 'react'

interface Props {
  label: string
  value: number
  min: number
  max: number
  step?: number
  format?: (v: number) => string
  onChange: (v: number) => void
  defaultValue?: number
  disabled?: boolean
  color?: string
  hideLabel?: boolean
}

/** Slider horizontal com rótulo, valor e duplo clique para restaurar o padrão. */
export function Slider({ label, value, min, max, step = 1, format, onChange, defaultValue, disabled, color, hideLabel }: Props) {
  const id = useId()
  const pct = ((value - min) / (max - min)) * 100
  const style = { '--pct': `${pct}%`, ...(color ? { '--fill': color } : {}) } as CSSProperties
  const text = format ? format(value) : String(value)
  return (
    <div className="slider">
      <label htmlFor={id} className={hideLabel ? 'sr-only' : 'slider__label'}>
        {label}
      </label>
      {!hideLabel && <output htmlFor={id} className="slider__value">{text}</output>}
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        style={style}
        aria-valuetext={text}
        title={defaultValue !== undefined ? 'Duplo clique para restaurar' : undefined}
        onChange={(e) => onChange(Number(e.target.value))}
        onDoubleClick={() => defaultValue !== undefined && onChange(defaultValue)}
      />
    </div>
  )
}
