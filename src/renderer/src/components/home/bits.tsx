/** (0.17) mảnh nhỏ dùng chung trên các tấm */
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'

/** hàng nút chọn một trong vài thứ. (0.18) Cái đang chọn nằm dưới một viên kính, bấm cái khác thì viên kính trượt sang */
export function Seg<T extends string | number>({ label, value, options, onPick, big }: { label: string; value: T | null; options: { value: T; label: ReactNode; title?: string }[]; onPick(v: T): void; /** (0.18) hàng lớn, chia đều bề ngang */ big?: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const [pill, setPill] = useState<CSSProperties | null>(null)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const put = (): void => {
      const b = el.querySelector<HTMLElement>('[aria-pressed="true"]')
      setPill(b && { width: b.offsetWidth, height: b.offsetHeight, transform: `translate(${b.offsetLeft}px, ${b.offsetTop}px)` })
    }
    put()
    // chữ vừa nạp xong phông hay cửa sổ đổi cỡ thì các nút đổi bề ngang
    const eye = new ResizeObserver(put)
    for (const b of el.children) if (b instanceof HTMLButtonElement) eye.observe(b, { box: 'border-box' })
    return () => eye.disconnect()
  }, [value, options.length, big])
  return (
    <div ref={box} className={`seg-row ${big ? 'big' : ''}`} role="group" aria-label={label}>
      {pill && <i className="seg-pill" style={pill} />}
      {options.map((o) => (
        <button key={o.value} type="button" title={o.title} aria-pressed={o.value === value} onClick={() => onPick(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** các lựa chọn rời, tự xuống dòng */
export function Picks<T extends string | number>({ label, value, options, onPick }: { label: string; value: T | null; options: { value: T; label: ReactNode; title?: string }[]; onPick(v: T): void }) {
  return (
    <div className="picks" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" title={o.title} aria-pressed={o.value === value} onClick={() => onPick(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export const withNow = (xs: number[], n: number): number[] => [...new Set([...xs, n])].sort((a, b) => a - b)
