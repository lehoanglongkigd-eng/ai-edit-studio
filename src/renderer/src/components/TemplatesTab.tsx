/** TAB TEMPLATE: template dựng sẵn (đổi theo bộ nhận diện) + template của tôi (lưu từ clip đang chọn) */
import { BookmarkPlus, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { formatClock } from '@shared/time'
import { stickerKey } from '@shared/stickers'
import { cleanError } from '../api'
import { ensureStickerFonts, stickerThumb } from '../lib/stickerRaster'
import { applyBuiltinTemplate, applyUserTemplate, BUILTIN_TEMPLATES, TEMPLATE_GROUPS, templateFromSelection, type TemplateGroup } from '../lib/templates'
import { BUILTIN_TEXT_PRESETS, presetCss } from '../lib/textPresets'
import { loadFonts } from '../lib/fonts'
import { editor, useEditor } from '../store/editor'
import { activeBrand, library, useLibrary } from '../store/library'
import { ContextMenu } from './ContextMenu'

export function TemplatesTab() {
  const brandId = useEditor((s) => s.project?.settings.brandId)
  const selection = useEditor((s) => s.selection)
  const { brands, templates } = useLibrary()
  const brand = activeBrand(brandId, brands)
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [naming, setNaming] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null)
  const [group, setGroup] = useState<TemplateGroup | 'all'>('all')
  const shown = useMemo(
    () =>
      BUILTIN_TEMPLATES.filter((t) => group === 'all' || t.group === group).map((t) => {
        const parts = t.build(brand)
        const stickers = parts.flatMap((p) => (p.kind === 'sticker' ? [p.recipe] : []))
        const text = parts.find((p) => p.kind === 'text')
        return { t, stickers, text: text?.kind === 'text' ? text : undefined }
      }),
    [group, brand],
  )

  useEffect(() => {
    let live = true
    void ensureStickerFonts().then(() => live && setReady(true))
    void loadFonts(BUILTIN_TEXT_PRESETS.map((p) => p.style))
    return () => {
      live = false
    }
  }, [])

  const saveSelection = async (): Promise<void> => {
    const s = editor()
    if (!s.project || naming === null) return
    const t = templateFromSelection(s.project, s.selection, naming.trim() || `Template ${templates.length + 1}`)
    if (!t) return
    try {
      await library().save('templates', t)
      s.notify(`Đã lưu template "${t.name}" (${t.items.length} clip).`, 'success')
      setNaming(null)
    } catch (e) {
      s.notify(`Không lưu được template: ${cleanError(e)}`, 'error')
    }
  }

  return (
    <div>
      <div className="preset-group" style={{ marginTop: 0 }}>
        Template của tôi
      </div>
      {naming === null ? (
        <button
          className="btn sm block"
          disabled={!selection.length}
          title={selection.length ? 'Lưu các clip đang chọn (chữ, sticker, ảnh, video, hiệu ứng) để chèn lại ở video khác' : 'Chọn một hoặc nhiều clip trên timeline trước'}
          onClick={() => setNaming('')}
        >
          <BookmarkPlus size={13} /> Lưu {selection.length ? `${selection.length} clip đang chọn` : 'clip đang chọn'} thành template
        </button>
      ) : (
        <div style={{ display: 'flex', gap: 6 }}>
          <input
            className="input"
            autoFocus
            placeholder="Tên template…"
            value={naming}
            onChange={(e) => setNaming(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void saveSelection()
              if (e.key === 'Escape') setNaming(null)
            }}
            style={{ flex: 1, minWidth: 0 }}
          />
          <button className="btn sm primary" onClick={() => void saveSelection()}>
            Lưu
          </button>
        </div>
      )}
      {templates.length > 0 && (
        <div className="tpl-list">
          {templates.map((t) => (
            <button
              key={t.id}
              className="tpl-card"
              onClick={() => applyUserTemplate(t)}
              onContextMenu={(e) => {
                e.preventDefault()
                setMenu({ x: e.clientX, y: e.clientY, id: t.id })
              }}
              title="Bấm để chèn tại đầu phát · chuột phải để xoá"
            >
              <b>{t.name}</b>
              <small>
                {t.items.length} clip · {formatClock(t.duration)}
              </small>
            </button>
          ))}
        </div>
      )}

      <div className="preset-group">
        Dựng sẵn ({BUILTIN_TEMPLATES.length}){brand ? <> · theo <span style={{ color: brand.primary }}>{brand.name}</span></> : ''}
      </div>
      <div className="chip-set" style={{ marginBottom: 8 }}>
        {[{ id: 'all' as const, label: 'Tất cả' }, ...TEMPLATE_GROUPS].map((g) => (
          <button key={g.id} className={`chip-toggle ${group === g.id ? 'on' : ''}`} onClick={() => setGroup(g.id)}>
            {g.label}
          </button>
        ))}
      </div>
      <div className="tpl-list">
        {shown.map(({ t, stickers, text }) => (
          <button
            key={t.id}
            className={`tpl-card ${busy === t.id ? 'busy' : ''}`}
            disabled={busy === t.id}
            onClick={async () => {
              setBusy(t.id)
              try {
                await applyBuiltinTemplate(t, brand)
              } catch (e) {
                editor().notify(`Không chèn được template: ${cleanError(e)}`, 'error')
              } finally {
                setBusy(null)
              }
            }}
          >
            <div className="tpl-thumbs">
              {/* ít sticker (chỉ 1 cái trang trí) → hiện thêm chữ mẫu cho dễ hình dung */}
              {text && (!ready || stickers.length < 2) && (
                <span className="tpl-text" style={presetCss(text.preset.style, 13)}>
                  {(text.text ?? text.preset.sample).split('\n')[0]}
                </span>
              )}
              {ready && stickers.slice(0, text && stickers.length < 2 ? 1 : 3).map((r, i) => <img key={`${stickerKey(r)}-${i}`} src={stickerThumb(r, stickerKey(r))} alt="" />)}
            </div>
            <b>{t.name}</b>
            <small>{t.description}</small>
          </button>
        ))}
      </div>
      <div className="hint" style={{ marginTop: 10 }}>
        Template chèn tại đầu phát, mỗi lớp là clip riêng — sửa chữ, kéo vị trí, đổi cỡ như bình thường.
        {!brand && ' Chọn bộ nhận diện (tab Thương hiệu) để template tự lấy màu, phông, logo, hotline.'}
      </div>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[{ label: 'Xoá template', icon: <Trash2 size={13} />, danger: true, onClick: () => void library().remove('templates', menu.id) }]}
        />
      )}
    </div>
  )
}
