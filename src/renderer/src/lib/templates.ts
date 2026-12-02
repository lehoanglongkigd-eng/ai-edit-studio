/**
 * TEMPLATE: cụm chữ + sticker + logo dựng sẵn (bán hàng, hotline, intro logo…) tự đổi theo bộ nhận diện,
 * và template của tôi (lưu từ các clip đang chọn, chèn lại ở đầu phát).
 */
import { newId } from '@shared/ids'
import type { BrandKit, ClipTemplate, TemplateItem, TextPreset } from '@shared/library'
import type { Clip, Project, TrackRole } from '@shared/schema/project'
import { brandSticker, stickerById, type StickerRecipe } from '@shared/stickers'
import { sec } from '@shared/time'
import { addAsset, clipEnd, cloneDeep, ensureTrack, findClip, placeClip } from '@shared/timeline/ops'
import { editor } from '../store/editor'
import { imageSize, renderStickerFile, stickerClip, type PlaceOpts, type StickerImage } from './stickerInsert'
import { brandTextPresets, BUILTIN_TEXT_PRESETS, textClipFromPreset, textTrackRole } from './textPresets'

export type TplPart =
  | { kind: 'text'; preset: TextPreset; text?: string; start: number; duration: number; transform?: { x?: number; y?: number } }
  | { kind: 'sticker'; recipe: StickerRecipe; start: number; duration: number; place: PlaceOpts }
  | { kind: 'logo'; start: number; duration: number; place: PlaceOpts }

export interface BuiltinTemplate {
  id: string
  name: string
  description: string
  build(b: BrandKit | null): TplPart[]
}

const tp = (id: string): TextPreset => BUILTIN_TEXT_PRESETS.find((p) => p.id === id)!
const bp = (b: BrandKit | null, kind: string, fallback: string): TextPreset =>
  (b && brandTextPresets(b).find((p) => p.id.startsWith(`brand-${kind}-`))) || tp(fallback)

function st(id: string, b: BrandKit | null): StickerRecipe {
  const r = stickerById(id)!
  return b && r.shape !== 'emoji' ? brandSticker(r, { primary: b.primary, accent: b.accent ?? b.secondary, text: b.textOnPrimary }) : r
}

export const BUILTIN_TEMPLATES: BuiltinTemplate[] = [
  {
    id: 'sale-combo',
    name: 'Giá sốc + Mua ngay',
    description: 'Băng rôn GIÁ SỐC, giá nổi bật, nút MUA NGAY có mũi tên',
    build: (b) => [
      { kind: 'sticker', recipe: st('gia-soc', b), start: 0, duration: sec(5), place: { widthFrac: 0.62, x: 0.5, y: 0.2, motion: 'pulse' } },
      { kind: 'text', preset: tp('price'), start: sec(0.3), duration: sec(4.7), transform: { y: 0.45 } },
      { kind: 'text', preset: bp(b, 'cta', 'cta'), start: sec(0.8), duration: sec(4.2), transform: { y: 0.72 } },
      { kind: 'sticker', recipe: st('arrow-right', b), start: sec(0.8), duration: sec(4.2), place: { widthFrac: 0.16, x: 0.17, y: 0.72, motion: 'bounce' } },
    ],
  },
  {
    id: 'flash-sale',
    name: 'Flash sale',
    description: 'FLASH SALE rung, nhãn -50%, chữ CHỈ HÔM NAY',
    build: (b) => [
      { kind: 'sticker', recipe: st('flash-sale', b), start: 0, duration: sec(4), place: { widthFrac: 0.46, x: 0.5, y: 0.28, motion: 'shake' } },
      { kind: 'sticker', recipe: st('off50', b), start: sec(0.4), duration: sec(3.6), place: { widthFrac: 0.27, x: 0.78, y: 0.5, motion: 'pulse' } },
      { kind: 'text', preset: tp('yellow-box'), text: 'CHỈ HÔM NAY', start: sec(0.7), duration: sec(3.3), transform: { y: 0.7 } },
    ],
  },
  {
    id: 'freeship',
    name: 'Freeship + Quà tặng',
    description: 'Nhãn FREESHIP, băng rôn QUÀ TẶNG, hộp quà nhún nhảy',
    build: (b) => [
      { kind: 'sticker', recipe: st('freeship', b), start: 0, duration: sec(4), place: { widthFrac: 0.52, x: 0.5, y: 0.24, motion: 'bounce' } },
      { kind: 'sticker', recipe: st('qua-tang', b), start: sec(0.5), duration: sec(3.5), place: { widthFrac: 0.56, x: 0.5, y: 0.7, motion: 'pulse' } },
      { kind: 'sticker', recipe: stickerById('emoji-12')!, start: sec(0.9), duration: sec(3.1), place: { widthFrac: 0.17, x: 0.8, y: 0.47, motion: 'wobble' } },
    ],
  },
  {
    id: 'hotline',
    name: 'Hotline cuối video',
    description: 'Thanh hotline màu thương hiệu + logo góc trên',
    build: (b) => [
      { kind: 'text', preset: bp(b, 'hotline', 'lower-third'), text: b?.hotline ? undefined : 'Hotline: 1800 xxxx', start: 0, duration: sec(4) },
      ...(b?.logos.length ? [{ kind: 'logo' as const, start: 0, duration: sec(4), place: { widthFrac: 0.26, x: 0.8, y: 0.09, pop: true } }] : []),
      ...(b?.website ? [{ kind: 'text' as const, preset: bp(b, 'web', 'caption'), start: sec(0.4), duration: sec(3.6) }] : []),
    ],
  },
  {
    id: 'intro-logo',
    name: 'Intro logo',
    description: 'Logo nảy vào giữa khung, slogan hiện bên dưới',
    build: (b) => [
      ...(b?.logos.length
        ? [{ kind: 'logo' as const, start: 0, duration: sec(2.8), place: { widthFrac: 0.56, x: 0.5, y: 0.42, pop: true } }]
        : [{ kind: 'text' as const, preset: tp('tiktok'), text: b?.name.toUpperCase() ?? 'TÊN THƯƠNG HIỆU', start: 0, duration: sec(2.8), transform: { y: 0.42 } }]),
      { kind: 'text', preset: bp(b, 'slogan', 'quote'), text: b?.slogan ? undefined : 'Slogan thương hiệu', start: sec(0.5), duration: sec(2.3), transform: { y: 0.6 } },
    ],
  },
  {
    id: 'follow',
    name: 'Kêu gọi theo dõi',
    description: 'Nút + THEO DÕI, trái tim phập phồng, lời nhắc',
    build: (b) => [
      { kind: 'text', preset: tp('caption'), text: 'Theo dõi để xem thêm mẹo hay', start: 0, duration: sec(4), transform: { y: 0.45 } },
      { kind: 'sticker', recipe: stickerById('follow')!, start: sec(0.3), duration: sec(3.7), place: { widthFrac: 0.5, x: 0.5, y: 0.62, motion: 'pulse' } },
      { kind: 'sticker', recipe: st('heart', b), start: sec(0.6), duration: sec(3.4), place: { widthFrac: 0.15, x: 0.8, y: 0.54, motion: 'pulse' } },
    ],
  },
  {
    id: 'unbox',
    name: 'Mở hộp / Review',
    description: 'Chữ MỞ HỘP, bong bóng WOW!, lấp lánh',
    build: (b) => [
      { kind: 'text', preset: tp('tiktok'), text: 'MỞ HỘP', start: 0, duration: sec(3), transform: { y: 0.5 } },
      { kind: 'sticker', recipe: st('wow', b), start: sec(0.3), duration: sec(2.7), place: { widthFrac: 0.3, x: 0.74, y: 0.24, motion: 'wobble' } },
      { kind: 'sticker', recipe: stickerById('sparkle')!, start: sec(0.1), duration: sec(2.9), place: { widthFrac: 0.2, x: 0.24, y: 0.3, motion: 'pulse', pop: true } },
    ],
  },
  {
    id: 'feature',
    name: 'Điểm nổi bật',
    description: 'Khoanh đỏ vào chi tiết + dấu tích + chú thích',
    build: (b) => [
      { kind: 'sticker', recipe: st('ring-red', b), start: 0, duration: sec(3), place: { widthFrac: 0.42, x: 0.5, y: 0.4, motion: 'pulse' } },
      { kind: 'sticker', recipe: st('check', b), start: sec(0.3), duration: sec(2.7), place: { widthFrac: 0.12, x: 0.16, y: 0.66 } },
      { kind: 'text', preset: tp('caption'), text: 'Tính năng nổi bật', start: sec(0.3), duration: sec(2.7), transform: { x: 0.55, y: 0.66 } },
    ],
  },
]

/** Chèn template dựng sẵn tại đầu phát (vẽ sticker trước, rồi thêm tất cả trong 1 bước hoàn tác) */
export async function applyBuiltinTemplate(t: BuiltinTemplate, brand: BrandKit | null): Promise<void> {
  const s = editor()
  if (!s.project) return
  const at = s.playhead
  const parts = t.build(brand)
  const images = new Map<TplPart, StickerImage>()
  for (const p of parts) {
    if (p.kind === 'sticker') images.set(p, await renderStickerFile(p.recipe))
    if (p.kind === 'logo' && brand?.logos[0]) {
      const l = brand.logos.find((x) => !x.onDark) ?? brand.logos[0]
      images.set(p, { path: l.file, ...(await imageSize(l.file)), name: `Logo ${l.name}` })
    }
  }
  const ids: string[] = []
  editor().apply(`Template: ${t.name}`, (d) => {
    for (const p of parts) {
      if (p.kind === 'text') {
        const c = textClipFromPreset(p.preset, at + p.start, p.text)
        c.duration = p.duration
        if (p.transform) c.transform = { ...c.transform, ...p.transform }
        placeClip(d, c, ensureTrack(d, 'text', textTrackRole(p.preset.kind)).id)
        ids.push(c.id)
        continue
      }
      const img = images.get(p)
      if (!img) continue
      const { clip, asset } = stickerClip(img, { motion: p.kind === 'sticker' ? (p.recipe.motion ?? 'none') : 'none', pop: true, ...p.place, start: at + p.start, duration: p.duration })
      clip.assetId = addAsset(d, asset).id
      placeClip(d, clip, ensureTrack(d, 'video', 'sticker').id)
      ids.push(clip.id)
    }
  })
  editor().select(ids)
}

// ───────── Template của tôi ─────────

/** Lưu các clip đang chọn thành template (thời gian tương đối, kèm media) */
export function templateFromSelection(p: Project, ids: string[], name: string): ClipTemplate | null {
  const refs = ids.map((id) => findClip(p, id)).filter((r): r is NonNullable<typeof r> => Boolean(r))
  if (!refs.length) return null
  const t0 = Math.min(...refs.map((r) => r.clip.start))
  const items: TemplateItem[] = refs.map(({ clip, track }) => {
    const c = cloneDeep(clip) as Clip
    c.start -= t0
    const assetId = 'assetId' in c ? c.assetId : undefined
    const asset = assetId ? p.assets.find((a) => a.id === assetId) : undefined
    return { track: { type: track.type, role: track.role }, clip: c, ...(asset ? { asset: cloneDeep(asset) } : {}) }
  })
  return {
    id: newId('tpl'),
    name,
    duration: Math.max(...refs.map((r) => clipEnd(r.clip))) - t0,
    items,
    createdAt: new Date().toISOString(),
  }
}

/** Chèn template của tôi tại đầu phát */
export function applyUserTemplate(t: ClipTemplate): void {
  const s = editor()
  if (!s.project) return
  const at = s.playhead
  const ids: string[] = []
  s.apply(`Template: ${t.name}`, (d) => {
    for (const it of t.items) {
      const c = cloneDeep(it.clip) as Clip
      c.id = newId('clip')
      c.start = at + it.clip.start
      if (it.asset && 'assetId' in c) {
        const src = cloneDeep(it.asset)
        if (d.assets.some((x) => x.id === src.id && x.path !== src.path)) src.id = newId('ast')
        c.assetId = addAsset(d, src).id
      }
      // không chèn vào track chính có nam châm (tránh đẩy lệch các clip đang có)
      const role: TrackRole = it.track.role === 'main' ? 'overlay' : it.track.role
      placeClip(d, c, ensureTrack(d, it.track.type, role).id)
      ids.push(c.id)
    }
  })
  s.select(ids)
}

/** Ảnh sticker đại diện cho template dựng sẵn */
export function templateStickers(t: BuiltinTemplate, b: BrandKit | null): StickerRecipe[] {
  return t.build(b).flatMap((p) => (p.kind === 'sticker' ? [p.recipe] : []))
}
