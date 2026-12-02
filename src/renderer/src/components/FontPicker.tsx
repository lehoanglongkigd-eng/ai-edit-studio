/** Chọn phông chữ: danh sách theo nhóm, mỗi dòng hiển thị bằng chính phông đó (có tiếng Việt) */
import { Check, ChevronDown, Search } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { FONT_CATALOG, FONT_CATEGORY_LABEL, findFont, firstFamily, fontCss, fontCssById, fontLabel, type FontCategory } from '@shared/fonts'
import { brandFontCss } from '@shared/library'
import { useLibrary } from '../store/library'

const SAMPLE = 'Tiếng Việt — Ảnh đẹp'

export function FontPicker({ value, onChange }: { value: string; onChange: (css: string) => void }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  const cur = findFont(value)
  const brands = useLibrary((s) => s.brands)
  // phông thương hiệu (theo guideline) — dùng phông thật nếu đã nạp file, không thì phông dự phòng
  const brandFonts = useMemo(() => {
    const seen = new Set<string>()
    const out: { key: string; label: string; css: string; brand: string; loaded: boolean }[] = []
    for (const b of brands)
      for (const f of [b.heading, b.body]) {
        const css = brandFontCss(f, fontCssById(f.fallbackId))
        if (seen.has(css)) continue
        seen.add(css)
        out.push({ key: `${b.id}-${f.name}-${f.fallbackId}`, label: f.name, css, brand: b.name, loaded: Boolean(f.file) })
      }
    const k = q.trim().toLowerCase()
    return out.filter((f) => !k || f.label.toLowerCase().includes(k) || f.brand.toLowerCase().includes(k))
  }, [brands, q])
  const curBrand = !cur || firstFamily(value) !== cur.family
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
            {brandFonts.length > 0 && (
              <div>
                <div className="font-group">Phông thương hiệu</div>
                {brandFonts.map((f) => (
                  <div
                    key={f.key}
                    className={`font-item ${curBrand && value === f.css ? 'on' : ''}`}
                    title={f.loaded ? `Phông của ${f.brand}` : `${f.brand}: chưa nạp file phông — đang dùng phông dự phòng gần giống`}
                    onClick={() => {
                      onChange(f.css)
                      setOpen(false)
                    }}
                  >
                    <span className="font-name">
                      {f.label}
                      {!f.loaded && ' *'}
                    </span>
                    <span className="font-sample" style={{ fontFamily: f.css, fontWeight: 700 }}>
                      {f.brand}
                    </span>
                    {curBrand && value === f.css && <Check size={13} />}
                  </div>
                ))}
              </div>
            )}
            {groups.map((g) => (
              <div key={g.c}>
                <div className="font-group">{FONT_CATEGORY_LABEL[g.c]}</div>
                {g.fonts.map((f) => (
                  <div
                    key={f.id}
                    className={`font-item ${!curBrand && cur?.id === f.id ? 'on' : ''}`}
                    onClick={() => {
                      onChange(fontCss(f))
                      setOpen(false)
                    }}
                  >
                    <span className="font-name">{f.label}</span>
                    <span className="font-sample" style={{ fontFamily: fontCss(f), fontWeight: f.weights.includes(700) ? 700 : f.weights[0] }}>
                      {SAMPLE}
                    </span>
                    {!curBrand && cur?.id === f.id && <Check size={13} />}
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
