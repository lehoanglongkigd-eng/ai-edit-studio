/**
 * BỘ CHỈNH MÀU của clip hình/video: bộ lọc có sẵn (kèm cường độ) + chỉnh tay (phơi sáng, nhiệt độ,
 * sắc độ, tương phản, vùng sáng/tối, bão hoà, tông màu, phai màu, tối góc), sao chép/dán màu,
 * áp cho tất cả clip.
 */
import { Copy, ClipboardPaste, Layers, RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { HSL_BANDS, isNeutralHsl } from '@shared/hsl'
import { COLOR_LOOKS, NEUTRAL_COLOR, applyLook, fullColor, isNeutralColor } from '@shared/color'
import type { ColorAdjust, HslAdjust, HslBandId, ImageClip, VideoClip } from '@shared/schema/project'
import { findClip, markUserModified } from '@shared/timeline/ops'
import { editor, useEditor } from '../store/editor'
import { Field, Section, Slider } from './ui'

type Key = 'exposure' | 'brightness' | 'contrast' | 'highlights' | 'shadows' | 'whites' | 'blacks' | 'temperature' | 'tint' | 'saturation' | 'hue' | 'fade' | 'vignette'

const SLIDERS: { k: Key; label: string; min: number; max: number; step: number; fmt?: (v: number) => string; group: string }[] = [
  { k: 'exposure', label: 'Phơi sáng', min: -1.5, max: 1.5, step: 0.01, group: 'Ánh sáng' },
  { k: 'brightness', label: 'Độ sáng', min: -0.5, max: 0.5, step: 0.01, group: 'Ánh sáng' },
  { k: 'contrast', label: 'Tương phản', min: 0.5, max: 1.8, step: 0.01, group: 'Ánh sáng' },
  { k: 'highlights', label: 'Vùng sáng', min: -1, max: 1, step: 0.01, group: 'Ánh sáng' },
  { k: 'shadows', label: 'Vùng tối', min: -1, max: 1, step: 0.01, group: 'Ánh sáng' },
  { k: 'whites', label: 'Trắng', min: -1, max: 1, step: 0.01, group: 'Ánh sáng' },
  { k: 'blacks', label: 'Đen', min: -1, max: 1, step: 0.01, group: 'Ánh sáng' },
  { k: 'temperature', label: 'Nhiệt độ', min: -1, max: 1, step: 0.01, group: 'Màu' },
  { k: 'tint', label: 'Sắc độ', min: -1, max: 1, step: 0.01, group: 'Màu' },
  { k: 'saturation', label: 'Bão hoà', min: 0, max: 2, step: 0.01, group: 'Màu' },
  { k: 'hue', label: 'Tông màu', min: -180, max: 180, step: 1, fmt: (v) => `${Math.round(v)}°`, group: 'Màu' },
  { k: 'fade', label: 'Phai màu', min: 0, max: 1, step: 0.01, group: 'Hiệu ứng' },
  { k: 'vignette', label: 'Tối góc', min: 0, max: 1, step: 0.01, group: 'Hiệu ứng' },
]

const isVisual = (c: { type: string }): c is VideoClip | ImageClip => c.type === 'video' || c.type === 'image'

/** Bộ nhớ tạm "sao chép màu" trong phiên làm việc */
let colorClipboard: ColorAdjust | null = null

export function ColorPanel({ clip }: { clip: VideoClip | ImageClip }) {
  const apply = useEditor((s) => s.apply)
  const cur = fullColor(clip.color)
  const look = clip.color?.look ?? 'none'
  const amount = clip.color?.lookAmount ?? 1

  const write = (label: string, color: ColorAdjust | undefined, key?: string): void =>
    apply(
      label,
      (d) => {
        const c = findClip(d, clip.id)?.clip
        if (!c || !isVisual(c)) return
        if (!color || isNeutralColor(color)) delete c.color
        else c.color = color
        markUserModified(c)
      },
      { key: key ? `${clip.id}:col-${key}` : undefined },
    )

  const set = (k: Key, v: number): void => write(`Chỉnh màu: ${SLIDERS.find((s) => s.k === k)?.label}`, { ...NEUTRAL_COLOR, ...clip.color, [k]: v }, k)

  const pickLook = (id: string): void => {
    const lk = COLOR_LOOKS.find((l) => l.id === id)!
    write(`Bộ lọc màu: ${lk.name}`, applyLook(lk, id === 'none' ? 0 : look === id ? amount : 1))
  }

  const applyAll = (): void => {
    const color = clip.color
    let n = 0
    apply('Áp màu cho tất cả clip', (d) => {
      for (const t of d.tracks)
        for (const c of t.clips) {
          if (!isVisual(c) || t.locked || c.id === clip.id) continue
          if (!color) delete c.color
          else c.color = JSON.parse(JSON.stringify(color)) as ColorAdjust
          markUserModified(c)
          n++
        }
    })
    editor().notify(n ? `Đã áp màu cho ${n} clip hình/video khác.` : 'Không có clip hình/video nào khác.', 'success')
  }

  let lastGroup = ''
  return (
    <Section
      title="Chỉnh màu"
      right={
        <div style={{ display: 'flex', gap: 4 }}>
          <button className="btn sm ghost" title="Sao chép màu" onClick={() => ((colorClipboard = clip.color ?? { ...NEUTRAL_COLOR }), editor().notify('Đã sao chép màu — chọn clip khác rồi bấm Dán.', 'info'))}>
            <Copy size={12} />
          </button>
          <button className="btn sm ghost" title="Dán màu đã sao chép" disabled={!colorClipboard} onClick={() => colorClipboard && write('Dán màu', JSON.parse(JSON.stringify(colorClipboard)) as ColorAdjust)}>
            <ClipboardPaste size={12} />
          </button>
          <button className="btn sm ghost" title="Đặt lại màu gốc" disabled={isNeutralColor(clip.color)} onClick={() => write('Đặt lại màu', undefined)}>
            <RotateCcw size={12} />
          </button>
        </div>
      }
    >
      <div className="look-grid">
        {COLOR_LOOKS.map((l) => (
          <button key={l.id} className={`look ${look === l.id ? 'on' : ''}`} onClick={() => pickLook(l.id)} title={l.name}>
            <i style={{ background: `linear-gradient(135deg, ${l.swatch[0]}, ${l.swatch[1]})` }} />
            <span>{l.name}</span>
          </button>
        ))}
      </div>
      {look !== 'none' && (
        <Field label="Cường độ lọc">
          <Slider
            value={amount}
            min={0}
            max={1}
            step={0.01}
            format={(v) => `${Math.round(v * 100)}%`}
            parse={(s) => Number(s) / 100}
            onChange={(v) => write('Cường độ bộ lọc', applyLook(COLOR_LOOKS.find((l) => l.id === look)!, v), 'look')}
          />
        </Field>
      )}
      {SLIDERS.map((s) => {
        const head = s.group !== lastGroup ? <div className="color-group" key={`g-${s.group}`}>{s.group}</div> : null
        lastGroup = s.group
        return (
          <div key={s.k}>
            {head}
            <Field label={s.label}>
              <Slider value={cur[s.k]} min={s.min} max={s.max} step={s.step} format={s.fmt} onChange={(v) => set(s.k, v)} />
            </Field>
          </div>
        )
      })}
      <HslEditor clip={clip} write={write} />
      <button className="btn sm" style={{ marginTop: 6, width: '100%' }} onClick={applyAll} title="Dùng cùng màu này cho mọi clip hình/video trong dự án">
        <Layers size={12} /> Áp màu này cho tất cả clip
      </button>
    </Section>
  )
}

/** HSL theo dải màu: chọn dải (chấm màu) rồi chỉnh Tông / Bão hoà / Độ sáng của riêng dải đó */
function HslEditor({ clip, write }: { clip: VideoClip | ImageClip; write: (label: string, color: ColorAdjust | undefined, key?: string) => void }) {
  const [band, setBand] = useState<HslBandId>('red')
  const hsl: HslAdjust = clip.color?.hsl ?? {}
  const cur = hsl[band] ?? { h: 0, s: 0, l: 0 }
  const info = HSL_BANDS.find((b) => b.id === band)!
  const setHsl = (next: HslAdjust, label: string, key?: string): void => {
    const clean: HslAdjust = {}
    for (const b of HSL_BANDS) {
      const v = next[b.id]
      if (v && (Math.abs(v.h) > 1e-3 || Math.abs(v.s) > 1e-3 || Math.abs(v.l) > 1e-3)) clean[b.id] = v
    }
    const color: ColorAdjust = { ...NEUTRAL_COLOR, ...clip.color }
    if (Object.keys(clean).length) color.hsl = clean
    else delete color.hsl
    write(label, color, key)
  }
  const set = (k: 'h' | 's' | 'l', v: number): void => setHsl({ ...hsl, [band]: { ...cur, [k]: v } }, `HSL ${info.label}`, `hsl-${band}-${k}`)
  const pct = (v: number): string => `${v > 0 ? '+' : ''}${Math.round(v * 100)}`
  return (
    <>
      <div className="color-group" style={{ display: 'flex', alignItems: 'center' }}>
        <span style={{ flex: 1 }}>HSL</span>
        {!isNeutralHsl(hsl) && (
          <button className="btn sm ghost" title="Đặt lại HSL" onClick={() => setHsl({}, 'Đặt lại HSL')}>
            <RotateCcw size={11} />
          </button>
        )}
      </div>
      <div className="hsl-bands">
        {HSL_BANDS.map((b) => {
          const v = hsl[b.id]
          const changed = Boolean(v && (v.h || v.s || v.l))
          return (
            <button key={b.id} className={`hsl-dot ${band === b.id ? 'on' : ''} ${changed ? 'changed' : ''}`} style={{ background: b.swatch }} title={b.label} onClick={() => setBand(b.id)} />
          )
        })}
      </div>
      <Field label={`Tông · ${info.label}`}>
        <Slider value={cur.h} min={-1} max={1} step={0.01} format={pct} parse={(s) => Number(s) / 100} onChange={(v) => set('h', v)} />
      </Field>
      <Field label="Bão hoà">
        <Slider value={cur.s} min={-1} max={1} step={0.01} format={pct} parse={(s) => Number(s) / 100} onChange={(v) => set('s', v)} />
      </Field>
      <Field label="Độ sáng">
        <Slider value={cur.l} min={-1} max={1} step={0.01} format={pct} parse={(s) => Number(s) / 100} onChange={(v) => set('l', v)} />
      </Field>
    </>
  )
}
