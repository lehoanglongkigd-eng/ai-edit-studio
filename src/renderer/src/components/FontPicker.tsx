/** Chọn phông chữ: danh sách theo nhóm, mỗi dòng hiển thị bằng chính phông đó (có tiếng Việt) */
import { Check, ChevronDown, Search } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { FONT_CATALOG, FONT_CATEGORY_LABEL, findFont, fontCss, fontLabel, type FontCategory } from '@shared/fonts'

const SAMPLE = 'Tiếng Việt — Ảnh đẹp'

export function FontPicker({ value, onChange }: { value: string; onChange: (css: string) => void }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  const cur = findFont(value)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent): void => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [open])
  const groups = useMemo(() => {
    const k = q.trim().toLowerCase()
    const list = FONT_CATALOG.filter((f) => !k || f.label.toLowerCase().includes(k) || f.family.toLowerCase().includes(k))
    return (Object.keys(FONT_CATEGORY_LABEL) as FontCategory[]).map((c) => ({ c, fonts: list.filter((f) => f.category === c) })).filter((g) => g.fonts.length)
  }, [q])
  return (
    <div className="font-picker" ref={ref}>
      <button type="button" className="select font-picker-btn" onClick={() => setOpen(!open)} style={{ fontFamily: value }}>
        <span>{fontLabel(value)}</span>
        <ChevronDown size={13} />
      </button>
      {open && (
        <div className="font-pop">
          <div className="font-search">
            <Search size={13} />
            <input autoFocus placeholder={`Tìm trong ${FONT_CATALOG.length} phông…`} value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="font-list">
            {groups.map((g) => (
              <div key={g.c}>
                <div className="font-group">{FONT_CATEGORY_LABEL[g.c]}</div>
                {g.fonts.map((f) => (
                  <div
                    key={f.id}
                    className={`font-item ${cur?.id === f.id ? 'on' : ''}`}
                    onClick={() => {
                      onChange(fontCss(f))
                      setOpen(false)
                    }}
                  >
                    <span className="font-name">{f.label}</span>
                    <span className="font-sample" style={{ fontFamily: fontCss(f), fontWeight: f.weights.includes(700) ? 700 : f.weights[0] }}>
                      {SAMPLE}
                    </span>
                    {cur?.id === f.id && <Check size={13} />}
                  </div>
                ))}
              </div>
            ))}
            {!groups.length && <div className="hint" style={{ padding: 10 }}>Không có phông phù hợp.</div>}
          </div>
        </div>
      )}
    </div>
  )
}
