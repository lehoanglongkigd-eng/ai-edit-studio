/**
 * Bộ dựng template: kiểu dữ liệu + hàm tắt để khai báo template dựng sẵn ngắn gọn
 * (chữ theo kiểu cài sẵn, sticker theo công thức, logo của bộ nhận diện).
 */
import type { BrandKit, TextPreset } from '@shared/library'
import { brandSticker, STICKERS, stickerById, type StickerRecipe } from '@shared/stickers'
import { sec } from '@shared/time'
import type { PlaceOpts } from './stickerInsert'
import { brandTextPresets, BUILTIN_TEXT_PRESETS } from './textPresets'

export type TplPart =
  | { kind: 'text'; preset: TextPreset; text?: string; start: number; duration: number; transform?: { x?: number; y?: number } }
  | { kind: 'sticker'; recipe: StickerRecipe; start: number; duration: number; place: PlaceOpts }
  | { kind: 'logo'; start: number; duration: number; place: PlaceOpts }

export type TemplateGroup = 'sale' | 'cta' | 'intro' | 'review' | 'info' | 'social' | 'holiday'

export const TEMPLATE_GROUPS: { id: TemplateGroup; label: string }[] = [
  { id: 'sale', label: 'Bán hàng' },
  { id: 'cta', label: 'Kêu gọi' },
  { id: 'review', label: 'Review & SP' },
  { id: 'intro', label: 'Mở đầu & kết' },
  { id: 'info', label: 'Thông tin' },
  { id: 'social', label: 'Mạng xã hội' },
  { id: 'holiday', label: 'Lễ Tết' },
]

export interface BuiltinTemplate {
  id: string
  name: string
  description: string
  group: TemplateGroup
  build(b: BrandKit | null): TplPart[]
}

/** kiểu chữ cài sẵn theo mã */
export const tp = (id: string): TextPreset => {
  const p = BUILTIN_TEXT_PRESETS.find((x) => x.id === id)
  if (!p) throw new Error(`Thiếu kiểu chữ ${id}`)
  return p
}
/** kiểu chữ theo bộ nhận diện (nếu có), không thì kiểu dự phòng */
export const bp = (b: BrandKit | null, kind: string, fallback: string): TextPreset =>
  (b && brandTextPresets(b).find((p) => p.id.startsWith(`brand-${kind}-`))) || tp(fallback)

/** sticker theo mã, đổi màu theo bộ nhận diện (trừ emoji) */
export function st(id: string, b: BrandKit | null): StickerRecipe {
  const r = stickerById(id)
  if (!r) throw new Error(`Thiếu sticker ${id}`)
  return b && r.shape !== 'emoji' ? brandSticker(r, { primary: b.primary, accent: b.accent ?? b.secondary, text: b.textOnPrimary }) : r
}

/** sticker giữ nguyên màu gốc (Tết, ngôi sao vàng, pháo giấy nhiều màu…) */
export function raw(id: string): StickerRecipe {
  const r = stickerById(id)
  if (!r) throw new Error(`Thiếu sticker ${id}`)
  return r
}

/** sticker emoji theo ký tự */
export function emoji(ch: string): StickerRecipe {
  const r = STICKERS.find((s) => s.shape === 'emoji' && s.text === ch)
  if (!r) throw new Error(`Thiếu emoji ${ch}`)
  return r
}

/** phần chữ: kiểu, nội dung (bỏ trống = chữ mẫu của kiểu), giây bắt đầu, giây dài, vị trí */
export const T = (preset: string | TextPreset, text: string | undefined, start: number, dur: number, transform?: { x?: number; y?: number }): TplPart => ({
  kind: 'text',
  preset: typeof preset === 'string' ? tp(preset) : preset,
  ...(text !== undefined ? { text } : {}),
  start: sec(start),
  duration: sec(dur),
  ...(transform ? { transform } : {}),
})

/** phần sticker: công thức, giây bắt đầu, giây dài, bề rộng (tỉ lệ khung), tâm x/y, chuyển động */
export const K = (recipe: StickerRecipe, start: number, dur: number, widthFrac: number, x: number, y: number, extra: Partial<PlaceOpts> = {}): TplPart => ({
  kind: 'sticker',
  recipe,
  start: sec(start),
  duration: sec(dur),
  place: { widthFrac, x, y, ...(recipe.motion ? { motion: recipe.motion } : {}), ...extra },
})

/** phần logo (chỉ khi bộ nhận diện có logo) */
export const Lg = (b: BrandKit | null, start: number, dur: number, widthFrac: number, x: number, y: number): TplPart[] =>
  b?.logos.length ? [{ kind: 'logo', start: sec(start), duration: sec(dur), place: { widthFrac, x, y, pop: true } }] : []
