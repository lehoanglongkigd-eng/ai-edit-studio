/** TAB TEMPLATE: template dựng sẵn (đổi theo bộ nhận diện) + template của tôi (lưu từ clip đang chọn) */
import { BookmarkPlus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { formatClock } from '@shared/time'
import { stickerKey } from '@shared/stickers'
import { cleanError } from '../api'
import { ensureStickerFonts, stickerThumb } from '../lib/stickerRaster'
import { applyBuiltinTemplate, applyUserTemplate, BUILTIN_TEMPLATES, templateFromSelection, templateStickers } from '../lib/templates'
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

  useEffect(() => {
    let live = true
    void ensureStickerFonts().then(() => live && setReady(true))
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

      <div className="preset-group">Dựng sẵn{brand ? <> · theo <span style={{ color: brand.primary }}>{brand.name}</span></> : ''}</div>
      <div className="tpl-list">
        {BUILTIN_TEMPLATES.map((t) => (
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
              {ready &&
                templateStickers(t, brand)
                  .slice(0, 3)
                  .map((r) => <img key={stickerKey(r)} src={stickerThumb(r, stickerKey(r))} alt="" />)}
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
