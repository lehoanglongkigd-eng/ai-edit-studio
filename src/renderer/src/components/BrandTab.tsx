/**
 * TAB THƯƠNG HIỆU: chọn bộ nhận diện cho video (màu, phông, logo, slogan, hotline, quy tắc guideline),
 * nạp file .aibrand, để Claude đọc guideline PDF, sửa bộ nhận diện, áp phông & màu cho chữ trong video.
 */
import { Brush, Download, FileText, FileUp, ImagePlus, Pencil, Plus, Trash2, Type, Upload } from 'lucide-react'
import { useState } from 'react'
import { FONT_CATALOG, fontCssById } from '@shared/fonts'
import { mediaUrl } from '@shared/ipc'
import { newId } from '@shared/ids'
import { brandFontCss, type BrandFont, type BrandKit } from '@shared/library'
import { api, cleanError, isDesktop } from '../api'
import { editor, useEditor } from '../store/editor'
import { activeBrand, library, useLibrary } from '../store/library'
import { ColorField, Field, Modal, Select, Toggle } from './ui'

function emptyBrand(): BrandKit {
  const now = new Date().toISOString()
  return {
    id: newId('brand'),
    name: 'Thương hiệu mới',
    primary: '#E11D2E',
    textOnPrimary: '#FFFFFF',
    colors: [{ name: 'Màu chính', hex: '#E11D2E' }],
    heading: { name: 'Montserrat', fallbackId: 'montserrat' },
    body: { name: 'Be Vietnam Pro', fallbackId: 'be-vietnam-pro' },
    logos: [],
    rules: [],
    createdAt: now,
    updatedAt: now,
  }
}

/** Áp phông & màu thương hiệu cho chữ đang có trong video */
function applyBrandToText(b: BrandKit): void {
  const head = brandFontCss(b.heading, fontCssById(b.heading.fallbackId))
  const body = brandFontCss(b.body, fontCssById(b.body.fallbackId))
  let n = 0
  editor().apply(`Áp thương hiệu ${b.name} cho chữ`, (d) => {
    for (const t of d.tracks) {
      if (t.locked) continue
      for (const c of t.clips) {
        if (c.type !== 'text') continue
        n++
        if (c.kind === 'subtitle') {
          c.style.fontFamily = body
          if (c.style.highlight) c.style.highlight.color = b.primary
          continue
        }
        c.style.fontFamily = head
        if (c.style.background) {
          c.style.background.color = b.primary
          c.style.color = b.textOnPrimary ?? '#FFFFFF'
        } else if (c.style.stroke && c.style.stroke.width > 0) c.style.stroke.color = b.primary
      }
    }
  })
  editor().notify(n ? `Đã áp phông & màu ${b.name} cho ${n} chữ trong video.` : 'Video chưa có chữ nào.', n ? 'success' : 'info')
}

export function BrandTab() {
  const project = useEditor((s) => s.project)
  const { brands } = useLibrary()
  const brand = activeBrand(project?.settings.brandId, brands)
  const [editing, setEditing] = useState<{ kit: BrandKit; notes?: string[]; isNew: boolean } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const choose = (id: string | null): void => {
    if (!project) return
    editor().apply(id ? `Chọn thương hiệu ${brands.find((b) => b.id === id)?.name ?? ''}` : 'Bỏ thương hiệu', (d) => {
      if (id) d.settings.brandId = id
      else delete d.settings.brandId
    })
  }

  const fromPdf = async (): Promise<void> => {
    const files = await api.dialog.openFiles({ title: 'Chọn file guideline thương hiệu (PDF)', filters: [{ name: 'PDF', extensions: ['pdf'] }] })
    if (!files[0]) return
    setBusy('pdf')
    try {
      const { kit, logoNotes } = await api.library.brandFromPdf(files[0])
      setEditing({ kit, notes: logoNotes, isNew: true })
    } catch (e) {
      editor().notify(`Claude chưa đọc được guideline: ${cleanError(e)}`, 'error')
    } finally {
      setBusy(null)
    }
  }

  const importFile = async (): Promise<void> => {
    try {
      const kit = await api.library.importBrand()
      if (!kit) return
      await library().load()
      if (project && !project.settings.brandId) choose(kit.id)
      editor().notify(`Đã nạp bộ nhận diện ${kit.name}.`, 'success')
    } catch (e) {
      editor().notify(`Không nạp được: ${cleanError(e)}`, 'error')
    }
  }

  return (
    <div>
      <div className="hint" style={{ marginBottom: 8 }}>
        Bộ nhận diện cho video này — chữ, sticker, template và AI dựng sẽ theo màu, phông, logo, slogan, hotline và quy tắc guideline.
      </div>
      <div className={`list-item ${!brand ? 'on' : ''}`} onClick={() => choose(null)}>
        <span className="brand-dot" style={{ background: 'var(--border-2)' }} />
        <div style={{ fontWeight: 600 }}>Không dùng</div>
      </div>
      {brands.map((b) => (
        <div key={b.id} className={`list-item brand-item ${brand?.id === b.id ? 'on' : ''}`} onClick={() => choose(b.id)}>
          {b.logos[0] ? <img className={`brand-logo ${b.logos[0].onDark ? 'dark' : ''}`} src={mediaUrl(b.logos[0].file)} alt="" /> : <span className="brand-dot" style={{ background: b.primary }} />}
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontWeight: 600 }}>{b.name}</div>
            <div className="brand-swatches">
              {[b.primary, ...b.colors.map((c) => c.hex).filter((h) => h !== b.primary)].slice(0, 7).map((h) => (
                <i key={h} style={{ background: h }} title={h} />
              ))}
            </div>
          </div>
        </div>
      ))}
      <div style={{ display: 'grid', gap: 6, marginTop: 10 }}>
        <button className="btn sm" onClick={() => void fromPdf()} disabled={!isDesktop || busy === 'pdf'} title="Claude đọc guideline PDF (cả hình) → màu, phông, slogan, hotline, quy tắc">
          <FileText size={13} /> {busy === 'pdf' ? 'Claude đang đọc guideline… (1–2 phút)' : 'Đọc guideline PDF bằng Claude…'}
        </button>
        <button className="btn sm" onClick={() => void importFile()} disabled={!isDesktop}>
          <FileUp size={13} /> Nạp bộ nhận diện (.aibrand)…
        </button>
        <button className="btn sm" onClick={() => setEditing({ kit: emptyBrand(), isNew: true })}>
          <Plus size={13} /> Tạo bộ nhận diện mới
        </button>
      </div>

      {brand && (
        <div className="brand-card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <b style={{ flex: 1 }}>{brand.name}</b>
            <button className="btn sm ghost" title="Sửa" onClick={() => setEditing({ kit: JSON.parse(JSON.stringify(brand)) as BrandKit, isNew: false })}>
              <Pencil size={12} />
            </button>
            <button
              className="btn sm ghost"
              title="Xuất file .aibrand (gửi cho máy khác)"
              onClick={async () => {
                const f = await api.library.exportBrand(brand)
                if (f) editor().notify(`Đã xuất ${f.split(/[\\/]/).pop()}`, 'success')
              }}
            >
              <Download size={12} />
            </button>
          </div>
          <div className="brand-fonts">
            <span style={{ fontFamily: brandFontCss(brand.heading, fontCssById(brand.heading.fallbackId)), fontWeight: 800 }}>Aa {brand.heading.name}</span>
            <span style={{ fontFamily: brandFontCss(brand.body, fontCssById(brand.body.fallbackId)) }}>Aa {brand.body.name}</span>
          </div>
          {brand.slogan && <div className="hint">Slogan: {brand.slogan}</div>}
          {brand.hotline && <div className="hint">Hotline: {brand.hotline}</div>}
          {brand.website && <div className="hint">Web: {brand.website}</div>}
          {brand.rules.length > 0 && (
            <details style={{ marginTop: 6 }}>
              <summary className="hint" style={{ cursor: 'pointer' }}>
                {brand.rules.length} quy tắc guideline (AI tuân theo khi dựng)
              </summary>
              <ul className="brand-rules">
                {brand.rules.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </details>
          )}
          <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
            <button className="btn sm" onClick={() => applyBrandToText(brand)}>
              <Type size={12} /> Áp phông & màu cho chữ trong video
            </button>
            <button className="btn sm" onClick={() => editor().set('panel', 'stickers')}>
              <Brush size={12} /> Logo & sticker màu thương hiệu
            </button>
          </div>
        </div>
      )}
      {editing && <BrandEditor initial={editing.kit} notes={editing.notes} isNew={editing.isNew} onClose={() => setEditing(null)} onSaved={(k) => (editing.isNew && project ? choose(k.id) : undefined)} />}
    </div>
  )
}

function FontRow({ label, value, onChange }: { label: string; value: BrandFont; onChange: (f: BrandFont) => void }) {
  return (
    <Field label={label}>
      <div style={{ display: 'grid', gap: 4 }}>
        <input className="input" value={value.name} onChange={(e) => onChange({ ...value, name: e.target.value })} placeholder="Tên phông theo guideline" />
        <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
          <span className="hint" style={{ whiteSpace: 'nowrap' }}>
            Dự phòng
          </span>
          <Select value={value.fallbackId} options={FONT_CATALOG.map((f) => ({ value: f.id, label: f.label }))} onChange={(v) => onChange({ ...value, fallbackId: v })} />
        </div>
        <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
          <button
            className="btn sm"
            onClick={async () => {
              const [f] = await api.library.importFile('font')
              if (f) onChange({ ...value, file: f })
            }}
          >
            <Upload size={12} /> {value.file ? 'Đổi file phông' : 'Nạp file phông (.ttf/.otf)'}
          </button>
          {value.file && (
            <button className="btn sm ghost" title="Bỏ file phông (dùng phông dự phòng)" onClick={() => onChange({ ...value, file: undefined })}>
              <Trash2 size={12} />
            </button>
          )}
        </div>
        <div className="hint">{value.file ? `Đang dùng file: ${value.file.split(/[\\/]/).pop()}` : 'Chưa có file phông — dùng phông dự phòng gần giống.'}</div>
      </div>
    </Field>
  )
}

function BrandEditor({ initial, notes, isNew, onClose, onSaved }: { initial: BrandKit; notes?: string[]; isNew: boolean; onClose: () => void; onSaved: (k: BrandKit) => void }) {
  const [k, setK] = useState<BrandKit>(initial)
  const [rules, setRules] = useState(initial.rules.join('\n'))
  const set = (patch: Partial<BrandKit>): void => setK((x) => ({ ...x, ...patch }))
  const hexOk = (h?: string): boolean => !h || /^#[0-9a-fA-F]{6}$/.test(h)
  const valid = k.name.trim() && hexOk(k.primary) && hexOk(k.secondary) && hexOk(k.accent) && hexOk(k.textOnPrimary) && k.colors.every((c) => hexOk(c.hex))

  const save = async (): Promise<void> => {
    const kit: BrandKit = {
      ...k,
      name: k.name.trim(),
      rules: rules
        .split(/\r?\n/)
        .map((r) => r.replace(/^\s*[-*•]\s*/, '').trim())
        .filter(Boolean),
      updatedAt: new Date().toISOString(),
    }
    try {
      await library().save('brands', kit)
      onSaved(kit)
      editor().notify(`Đã lưu bộ nhận diện ${kit.name}.`, 'success')
      onClose()
    } catch (e) {
      editor().notify(`Không lưu được: ${cleanError(e)}`, 'error')
    }
  }

  return (
    <Modal
      title={isNew ? 'Bộ nhận diện thương hiệu mới' : `Sửa ${initial.name}`}
      onClose={onClose}
      width={620}
      footer={
        <>
          {!isNew && (
            <button
              className="btn danger"
              style={{ marginRight: 'auto' }}
              onClick={async () => {
                await library().remove('brands', k.id)
                const p = editor().project
                if (p?.settings.brandId === k.id)
                  editor().apply('Bỏ thương hiệu', (d) => {
                    delete d.settings.brandId
                  })
                onClose()
              }}
            >
              <Trash2 size={13} /> Xoá
            </button>
          )}
          <button className="btn" onClick={onClose}>
            Huỷ
          </button>
          <button className="btn primary" disabled={!valid} onClick={() => void save()}>
            Lưu
          </button>
        </>
      }
    >
      {notes && notes.length > 0 && (
        <div className="callout ai" style={{ marginBottom: 10 }}>
          <b>Claude đã đọc guideline{k.source ? ` "${k.source}"` : ''}.</b> Kiểm tra lại rồi bấm Lưu. Logo trong guideline (hãy nạp file logo PNG):
          <ul className="brand-rules">
            {notes.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        </div>
      )}
      <Field label="Tên">
        <input className="input" value={k.name} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      <Field label="Màu chính">
        <ColorField value={k.primary} onChange={(v) => set({ primary: v.toUpperCase() })} />
      </Field>
      <Field label="Màu phụ">
        <ColorField value={k.secondary ?? '#000000'} onChange={(v) => set({ secondary: v.toUpperCase() })} />
      </Field>
      <Field label="Màu nhấn">
        <ColorField value={k.accent ?? k.secondary ?? '#FFFFFF'} onChange={(v) => set({ accent: v.toUpperCase() })} />
      </Field>
      <Field label="Chữ trên nền chính">
        <ColorField value={k.textOnPrimary ?? '#FFFFFF'} onChange={(v) => set({ textOnPrimary: v.toUpperCase() })} />
      </Field>
      <Field label="Bảng màu">
        <div style={{ display: 'grid', gap: 4 }}>
          {k.colors.map((c, i) => (
            <div key={i} style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              <input className="input" style={{ width: 120 }} value={c.name} onChange={(e) => set({ colors: k.colors.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
              <div style={{ flex: 1 }}>
                <ColorField value={c.hex} onChange={(v) => set({ colors: k.colors.map((x, j) => (j === i ? { ...x, hex: v.toUpperCase() } : x)) })} />
              </div>
              <button className="btn sm ghost" onClick={() => set({ colors: k.colors.filter((_, j) => j !== i) })}>
                <Trash2 size={12} />
              </button>
            </div>
          ))}
          <button className="btn sm" onClick={() => set({ colors: [...k.colors, { name: `Màu ${k.colors.length + 1}`, hex: '#FFFFFF' }] })}>
            <Plus size={12} /> Thêm màu
          </button>
        </div>
      </Field>
      <FontRow label="Phông tiêu đề" value={k.heading} onChange={(f) => set({ heading: f })} />
      <FontRow label="Phông nội dung" value={k.body} onChange={(f) => set({ body: f })} />
      <Field label="Logo">
        <div style={{ display: 'grid', gap: 4 }}>
          {k.logos.map((l, i) => (
            <div key={l.id} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <img className={`brand-logo ${l.onDark ? 'dark' : ''}`} src={mediaUrl(l.file)} alt="" />
              <input className="input" style={{ flex: 1, minWidth: 0 }} value={l.name} onChange={(e) => set({ logos: k.logos.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
              <Toggle checked={Boolean(l.onDark)} onChange={(v) => set({ logos: k.logos.map((x, j) => (j === i ? { ...x, onDark: v } : x)) })} label="Nền tối" />
              <button className="btn sm ghost" onClick={() => set({ logos: k.logos.filter((_, j) => j !== i) })}>
                <Trash2 size={12} />
              </button>
            </div>
          ))}
          <button
            className="btn sm"
            onClick={async () => {
              const files = await api.library.importFile('logo')
              if (files.length) set({ logos: [...k.logos, ...files.map((f) => ({ id: newId('logo'), name: f.split(/[\\/]/).pop()!.replace(/-[0-9a-f]{12}\.[^.]+$/, ''), file: f }))] })
            }}
          >
            <ImagePlus size={12} /> Thêm logo (PNG nền trong)
          </button>
        </div>
      </Field>
      <Field label="Slogan">
        <input className="input" value={k.slogan ?? ''} onChange={(e) => set({ slogan: e.target.value || undefined })} />
      </Field>
      <Field label="Hotline">
        <input className="input" value={k.hotline ?? ''} onChange={(e) => set({ hotline: e.target.value || undefined })} />
      </Field>
      <Field label="Website">
        <input className="input" value={k.website ?? ''} onChange={(e) => set({ website: e.target.value || undefined })} />
      </Field>
      <Field label="Quy tắc guideline">
        <textarea className="textarea" rows={6} value={rules} onChange={(e) => setRules(e.target.value)} placeholder={'Mỗi dòng một quy tắc, ví dụ:\nLogo đặt góc trên, chừa khoảng trống bằng chiều cao chữ M\nKhông đổi màu logo, không kéo méo'} />
      </Field>
    </Modal>
  )
}
