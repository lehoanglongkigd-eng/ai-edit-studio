/** (0.17) mảnh nhỏ dùng chung trên các tấm */
import type { ReactNode } from 'react'

/** hàng nút chọn một trong vài thứ */
export function Seg<T extends string | number>({ label, value, options, onPick }: { label: string; value: T | null; options: { value: T; label: ReactNode; title?: string }[]; onPick(v: T): void }) {
  return (
    <div className="seg-row" role="group" aria-label={label}>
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
