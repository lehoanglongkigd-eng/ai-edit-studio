/** Chèn sticker / logo / ảnh trang trí lên track Sticker tại đầu phát */
import { fitSize } from '@shared/aspect'
import { mediaUrl } from '@shared/ipc'
import type { ImageClip, Motion, MotionType, Project } from '@shared/schema/project'
import { resolveAssetPath } from '@shared/paths'
import { stickerKey, stickerPlacement, type StickerRecipe } from '@shared/stickers'
import { sec } from '@shared/time'
import { assetFromProbe, createImageClip, defaultTransform } from '@shared/timeline/factory'
import { addAsset, ensureTrack, placeClip } from '@shared/timeline/ops'
import { api } from '../api'
import { editor } from '../store/editor'
import { drawSticker, ensureStickerFonts } from './stickerRaster'

export interface StickerImage {
  path: string
  width: number
  height: number
  name: string
  /** công thức vẽ (để vẽ lại file nếu bị thiếu) */
  recipe?: StickerRecipe
}

/** Vẽ công thức sticker thành PNG và lưu (cạnh dự án) */
export async function renderStickerFile(r: StickerRecipe): Promise<StickerImage> {
  await ensureStickerFonts()
  const cv = drawSticker(r, 720)
  const b64 = cv.toDataURL('image/png').split(',')[1]
  const path = await api.library.stickerFile(stickerKey(r), b64, editor().file)
  return { path, width: cv.width, height: cv.height, name: `Sticker ${r.name}`, recipe: r }
}

/** Kích thước ảnh (đọc từ file) */
export function imageSize(path: string): Promise<{ width: number; height: number }> {
  return new Promise((res) => {
    const img = new Image()
    img.onload = () => res({ width: img.naturalWidth || 512, height: img.naturalHeight || 512 })
    img.onerror = () => res({ width: 512, height: 512 })
    img.src = /^(data:|https?:|blob:)/.test(path) ? path : mediaUrl(path)
  })
}

export interface PlaceOpts {
  /** bề rộng mong muốn (tỉ lệ khung hình) */
  widthFrac?: number
  x?: number
  y?: number
  start?: number
  duration?: number
  motion?: MotionType
  pop?: boolean
  label?: string
}

/** Tạo clip ảnh (sticker/logo) — dùng chung cho thư viện sticker và template */
export function stickerClip(img: StickerImage, o: PlaceOpts): { clip: ImageClip; asset: ReturnType<typeof assetFromProbe> } {
  const p = editor().project!
  const W = p.settings.width
  const H = p.settings.height
  const asset = assetFromProbe(img.path, 'image', { width: img.width, height: img.height, hasAudio: false, hasVideo: true }, { type: 'stock', provider: 'sticker', ...(img.recipe ? { prompt: JSON.stringify(img.recipe) } : {}) }, { name: img.name })
  const base = fitSize(img.width, img.height, W, H, 'contain')
  let scale = ((o.widthFrac ?? 0.3) * W) / base.w
  // không cao quá 40% khung
  if (base.h * scale > H * 0.4) scale = (H * 0.4) / base.h
  const motion: Motion | undefined = o.motion && o.motion !== 'none' ? { type: o.motion, pop: o.pop ?? true } : o.pop ? { type: 'none', pop: true } : undefined
  const clip = createImageClip(asset, o.start ?? editor().playhead, {
    name: img.name,
    fit: 'contain',
    duration: o.duration ?? sec(2.5),
    transform: { ...defaultTransform(), x: o.x ?? 0.5, y: o.y ?? 0.4, scale: Math.round(scale * 1000) / 1000 },
    ...(motion ? { motion } : {}),
  })
  return { clip, asset }
}

/** Chèn một ảnh sticker vào dự án (track Sticker, trên chữ) */
export function placeSticker(img: StickerImage, o: PlaceOpts = {}): string {
  const { clip, asset } = stickerClip(img, o)
  editor().apply(o.label ?? 'Thêm sticker', (d) => {
    const a = addAsset(d, asset)
    clip.assetId = a.id
    placeClip(d, clip, ensureTrack(d, 'video', 'sticker').id)
  })
  editor().select([clip.id])
  return clip.id
}

/** Vị trí & cỡ mặc định theo loại sticker */
export const defaultPlacement = (r: StickerRecipe): PlaceOpts => stickerPlacement(r)

/**
 * Vẽ lại file PNG của sticker còn thiếu (sticker do AI dựng chọn, hoặc dự án chép sang máy khác thiếu thư mục
 * stickers) — dựa trên công thức lưu trong asset.
 */
export async function hydrateStickers(p: Project, file: string | null): Promise<number> {
  const list = p.assets.filter((a) => a.origin.provider === 'sticker' && a.origin.prompt?.startsWith('{'))
  if (!list.length) return 0
  const abs = list.map((a) => resolveAssetPath(file, a.path))
  const missing = new Set(await api.media.missing(abs).catch(() => [] as string[]))
  if (!missing.size) return 0
  await ensureStickerFonts()
  let n = 0
  for (const [k, a] of list.entries()) {
    if (!missing.has(abs[k])) continue
    try {
      const r = JSON.parse(a.origin.prompt!) as StickerRecipe
      const b64 = drawSticker(r, 720).toDataURL('image/png').split(',')[1]
      await api.library.stickerFile(stickerKey(r), b64, file)
      n++
    } catch {
      // bỏ qua sticker hỏng
    }
  }
  return n
}
