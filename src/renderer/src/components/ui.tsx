import { X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export function Section({ title, right, children }: { title?: ReactNode; right?: ReactNode; children: ReactNode }) {
  return (
    <div className="section">
      {(title || right) && (
        <div className="section-title">
          <span>{title}</span>
          {right}
        </div>
      )}
      {children}
    </div>
  )
}

export function Field({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="field">
      <label>{label}</label>
      <div>{children}</div>
    </div>
  )
}

export function Slider(props: {
  /** tên của thanh trượt cho người dùng trình đọc màn hình */
  label?: string
  value: number
  min: number
  max: number
  step?: number
  onChange: (v: number) => void
  format?: (v: number) => string
  parse?: (s: string) => number
}) {
  const { value, min, max, step = 0.01, onChange, format = (v) => String(Math.round(v * 100) / 100), parse = Number } = props
  const [text, setText] = useState(format(value))
  useEffect(() => setText(format(value)), [value, format])
  return (
    <div className="slider">
      <input type="range" aria-label={props.label} min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <input
        className="val"
        aria-label={props.label}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          const v = parse(text.replace(',', '.').replace(/[^\d.-]/g, ''))
          if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v)))
          else setText(format(value))
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
        }}
      />
    </div>
  )
}

export function Select<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <select className="select" value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  )
}

export function Segmented<T extends string>({ value, options, onChange, accent }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; accent?: boolean }) {
  return (
    <div className={`seg ${accent ? 'accent' : ''}`}>
      {options.map((o) => (
        <button key={o.value} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)} type="button">
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; disabled?: boolean }) {
  return (
    <span
      className={`toggle ${checked ? 'on' : ''}`}
      onClick={() => !disabled && onChange(!checked)}
      role="switch"
      aria-checked={checked}
      aria-disabled={disabled || undefined}
      style={disabled ? { opacity: 0.55, cursor: 'default' } : undefined}
    >
      <span className="sw" />
      {label}
    </span>
  )
}

const toHex = (c: string): string => {
  if (/^#[0-9a-f]{6}$/i.test(c)) return c
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(c)
  if (m) return `#${[m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, '0')).join('')}`
  return '#ffffff'
}

export function ColorField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="color-field">
      <input type="color" value={toHex(value)} onChange={(e) => onChange(e.target.value)} />
      <input className="input" value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  )
}

export function IconButton({ icon, title, onClick, active, disabled }: { icon: ReactNode; title: string; onClick?: () => void; active?: boolean; disabled?: boolean }) {
  return (
    <button className={`icon-btn ${active ? 'active' : ''}`} title={title} aria-label={title} onClick={onClick} disabled={disabled} type="button">
      {icon}
    </button>
  )
}

export function Modal({ title, icon, onClose, children, footer, width, className }: { title: ReactNode; icon?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: number; className?: string }) {
  useEffect(() => {
    const h = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])
  // ra thẳng thân trang: nằm trong một tấm kính thì hộp bị nhốt trong khung của tấm đó
  return createPortal(
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={className ? `modal ${className}` : 'modal'} style={width ? { width: `min(${width}px, calc(100vw - 40px))` } : undefined}>
        <div className="modal-head">
          {icon}
          <span style={{ flex: 1 }}>{title}</span>
          <IconButton icon={<X size={16} />} title="Đóng" onClick={onClose} />
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

export const pct = (v: number): string => `${Math.round(v * 100)}%`
export const secs = (v: number): string => `${(Math.round(v * 10) / 10).toString().replace('.', ',')}s`
