/**
 * TAB STICKER: thư viện sticker vẽ sẵn (bán hàng, chỉ dẫn, mạng xã hội, cảm xúc, trang trí), đổi màu theo
 * bộ nhận diện thương hiệu, logo thương hiệu, và "Sticker của tôi" (nạp PNG/WebP/GIF của riêng bạn).
 */
import { ImagePlus, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { mediaUrl } from '@shared/ipc'
import { MOTION_LABEL } from '@shared/motion'
import { brandSticker, STICKER_CATEGORIES, STICKERS, stickerKey, type StickerCategory, type StickerRecipe } from '@shared/stickers'
import { sec } from '@shared/time'
import { projectDuration } from '@shared/timeline/ops'
import { api, cleanError } from '../api'
import { defaultPlacement, imageSize, placeSticker, renderStickerFile } from '../lib/stickerInsert'
import { ensureStickerFonts, stickerThumb } from '../lib/stickerRaster'
import { editor, useEditor } from '../store/editor'
import { activeBrand, library, useLibrary } from '../store/library'
import { ContextMenu } from './ContextMenu'

type Cat = StickerCategory | 'all' | 'mine' | 'brand'

export function StickerTab() {
  const [cat, setCat] = useState<Cat>('all')
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [useBrand, setUseBrand] = useState(true)
  const [menu, setMenu] = useState<{ x: number; y: number; path: string } | null>(null)
  const brandId = useEditor((s) => s.project?.settings.brandId)
  const { brands, stickers: mine } = useLibrary()
  const brand = activeBrand(brandId, brands)

  useEffect(() => {
    let live = true
    void ensureStickerFonts().then(() => live && setReady(true))
    return () => {
      live = false
    }
  }, [])

  const recipes = useMemo(() => {
    const list = cat === 'all' ? STICKERS : STICKERS.filter((s) => s.category === cat)
    return brand && useBrand ? list.map((r) => (r.shape === 'emoji' || r.category === 'emoji' ? r : brandSticker(r, { primary: brand.primary, accent: brand.accent ?? brand.secondary, text: brand.textOnPrimary }))) : list
  }, [cat, brand, useBrand])

  const add = async (r: StickerRecipe): Promise<void> => {
    if (!editor().project) return
    setBusy(r.id)
    try {
      const img = await renderStickerFile(r)
      placeSticker(img, { ...defaultPlacement(r), motion: r.motion ?? 'none', pop: true, label: `Thêm sticker ${r.name}` })
    } catch (e) {
      editor().notify(`Không thêm được sticker: ${cleanError(e)}`, 'error')
    } finally {
      setBusy(null)
    }
  }

  const addImage = async (path: string, name: string, logo = false): Promise<void> => {
    if (!editor().project) return
    const size = await imageSize(path)
    placeSticker(
      { path, ...size, name },
      logo
        ? { widthFrac: 0.26, x: 0.8, y: 0.09, duration: Math.max(sec(2.5), projectDuration(editor().project!) - editor().playhead), pop: false, label: 'Thêm logo' }
        : { widthFrac: 0.3, x: 0.5, y: 0.4, pop: true, label: 'Thêm sticker của tôi' },
    )
  }

  const importMine = async (): Promise<void> => {
    const added = await api.library.importStickers()
    await library().reloadStickers()
    if (added.length) {
      setCat('mine')
      editor().notify(`Đã thêm ${added.length} sticker vào thư viện của bạn.`, 'success')
    }
  }

  const cats: { id: Cat; label: string }[] = [
    { id: 'all', label: 'Tất cả' },
    ...STICKER_CATEGORIES,
    ...(brand ? [{ id: 'brand' as Cat, label: brand.name }] : []),
    { id: 'mine', label: `Của tôi${mine.length ? ` (${mine.length})` : ''}` },
  ]

  return (
    <div>
      <div className="chip-set" style={{ marginBottom: 8 }}>
        {cats.map((c) => (
          <button key={c.id} className={`chip-toggle ${cat === c.id ? 'on' : ''}`} onClick={() => setCat(c.id)}>
            {c.label}
          </button>
        ))}
      </div>
      {brand && cat !== 'mine' && cat !== 'brand' && (
        <label className="hint" style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
          <input type="checkbox" checked={useBrand} onChange={(e) => setUseBrand(e.target.checked)} />
          Đổi màu theo bộ nhận diện <b style={{ color: brand.primary }}>{brand.name}</b>
        </label>
      )}

      {cat === 'brand' && brand && (
        <>
          <div className="preset-group">Logo</div>
          {brand.logos.length ? (
            <div className="sticker-grid">
              {brand.logos.map((l) => (
                <button key={l.id} className={`sticker-cell ${l.onDark ? 'dark' : ''}`} title={`Chèn logo ${l.name} (góc trên phải)`} onClick={() => void addImage(l.file, `Logo ${l.name}`, true)}>
                  <img src={mediaUrl(l.file)} alt={l.name} />
                </button>
              ))}
            </div>
          ) : (
            <div className="hint">Bộ nhận diện này chưa có logo — thêm logo trong tab Thương hiệu.</div>
          )}
          <div className="preset-group">Sticker màu thương hiệu</div>
          <div className="sticker-grid">
            {STICKERS.filter((s) => s.category === 'sale' || s.category === 'social')
              .slice(0, 16)
              .map((r) => brandSticker(r, { primary: brand.primary, accent: brand.accent ?? brand.secondary, text: brand.textOnPrimary }))
              .map((r) => (
                <StickerCell key={r.id} r={r} ready={ready} busy={busy === r.id} onAdd={add} />
              ))}
          </div>
        </>
      )}

      {cat === 'mine' && (
        <>
          <button className="btn sm block" onClick={() => void importMine()}>
            <ImagePlus size={13} /> Thêm sticker của tôi (PNG nền trong, WebP, GIF)
          </button>
          {mine.length ? (
            <div className="sticker-grid" style={{ marginTop: 8 }}>
              {mine.map((p) => (
                <button
                  key={p}
                  className="sticker-cell"
                  title="Bấm để chèn · chuột phải để xoá"
                  onClick={() => void addImage(p, p.split(/[\\/]/).pop()!.replace(/^[a-z0-9]+-/, '').replace(/\.[^.]+$/, ''))}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    setMenu({ x: e.clientX, y: e.clientY, path: p })
                  }}
                >
                  <img src={mediaUrl(p)} alt="" />
                </button>
              ))}
            </div>
          ) : (
            <div className="hint" style={{ marginTop: 8 }}>Chưa có sticker riêng. Ảnh PNG nền trong suốt hiển thị đẹp nhất.</div>
          )}
          <div className="hint" style={{ marginTop: 8 }}>Ảnh GIF động được dùng như ảnh tĩnh (khung đầu).</div>
        </>
      )}

      {cat !== 'mine' && cat !== 'brand' && (
        <div className="sticker-grid">
          {recipes.map((r) => (
            <StickerCell key={stickerKey(r)} r={r} ready={ready} busy={busy === r.id} onAdd={add} />
          ))}
        </div>
      )}
      <div className="hint" style={{ marginTop: 10 }}>
        Sticker nằm trên track <b>Sticker</b> (trên chữ), tự nảy vào và chuyển động. Kéo trên khung xem trước để đặt vị trí, kéo góc để đổi cỡ; đổi chuyển động trong bảng bên phải.
      </div>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            {
              label: 'Xoá khỏi sticker của tôi',
              icon: <Trash2 size={13} />,
              onClick: async () => {
                try {
                  await api.library.removeSticker(menu.path)
                  await library().reloadStickers()
                } catch (e) {
                  editor().notify(cleanError(e), 'error')
                }
              },
            },
          ]}
        />
      )}
    </div>
  )
}

function StickerCell({ r, ready, busy, onAdd }: { r: StickerRecipe; ready: boolean; busy: boolean; onAdd: (r: StickerRecipe) => Promise<void> }) {
  const src = ready ? stickerThumb(r, stickerKey(r)) : null
  return (
    <button className={`sticker-cell ${busy ? 'busy' : ''}`} title={`${r.name}${r.motion && r.motion !== 'none' ? ` · ${MOTION_LABEL[r.motion]}` : ''}`} onClick={() => void onAdd(r)} disabled={busy}>
      {src ? <img src={src} alt={r.name} /> : <span className="hint">…</span>}
    </button>
  )
}
