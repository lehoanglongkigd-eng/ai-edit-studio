/**
 * THƯ VIỆN STICKER CÓ SẴN — mỗi sticker là "công thức vẽ" (hình + chữ + màu) để vẽ nét căng ở mọi cỡ,
 * đổi màu theo bộ nhận diện thương hiệu, không phụ thuộc file ảnh bên ngoài.
 * Renderer vẽ công thức thành PNG (lib/stickerRaster.ts) → lưu vào thư mục sticker của app → chèn như ảnh.
 */
import type { MotionType } from './schema/project'

export type StickerShape = 'burst' | 'pill' | 'tag' | 'ribbon' | 'badge' | 'bubble' | 'arrow' | 'ring' | 'underline' | 'check' | 'cross' | 'sparkle' | 'emoji' | 'heart' | 'star'

export interface StickerRecipe {
  id: string
  name: string
  category: StickerCategory
  shape: StickerShape
  /** chữ trên sticker (\n xuống dòng) hoặc ký tự emoji */
  text?: string
  /** màu nền/hình chính, màu chữ, màu viền */
  fill?: string
  color?: string
  stroke?: string
  /** hướng mũi tên (độ, 0 = sang phải) */
  angle?: number
  /** chuyển động gợi ý khi chèn */
  motion?: MotionType
  /** tỉ lệ khung vẽ rộng/cao */
  aspect?: number
}

export type StickerCategory = 'sale' | 'pointer' | 'social' | 'emoji' | 'deco'

export const STICKER_CATEGORIES: { id: StickerCategory; label: string }[] = [
  { id: 'sale', label: 'Bán hàng' },
  { id: 'pointer', label: 'Chỉ dẫn' },
  { id: 'social', label: 'Mạng xã hội' },
  { id: 'emoji', label: 'Cảm xúc' },
  { id: 'deco', label: 'Trang trí' },
]

const RED = '#E11D2E'
const YEL = '#FFD23F'
const BLK = '#111111'
const WHT = '#FFFFFF'

export const STICKERS: StickerRecipe[] = [
  // ── Bán hàng ──
  { id: 'sale-burst', name: 'SALE', category: 'sale', shape: 'burst', text: 'SALE', fill: RED, color: WHT, stroke: YEL, motion: 'pulse' },
  { id: 'hot-burst', name: 'HOT', category: 'sale', shape: 'burst', text: 'HOT', fill: YEL, color: RED, stroke: RED, motion: 'wobble' },
  { id: 'new-badge', name: 'NEW', category: 'sale', shape: 'badge', text: 'NEW', fill: '#16A34A', color: WHT, stroke: WHT, motion: 'pulse' },
  { id: 'off50', name: '-50%', category: 'sale', shape: 'burst', text: '-50%', fill: YEL, color: RED, stroke: BLK, motion: 'pulse' },
  { id: 'gia-soc', name: 'Giá sốc', category: 'sale', shape: 'ribbon', text: 'GIÁ SỐC', fill: RED, color: YEL, stroke: '#7F0A14', aspect: 2.6, motion: 'pulse' },
  { id: 'freeship', name: 'Freeship', category: 'sale', shape: 'pill', text: 'FREESHIP', fill: '#0EA5E9', color: WHT, stroke: WHT, aspect: 2.8, motion: 'bounce' },
  { id: 'mua-ngay', name: 'Mua ngay', category: 'sale', shape: 'pill', text: 'MUA NGAY', fill: RED, color: WHT, stroke: YEL, aspect: 2.8, motion: 'pulse' },
  { id: 'voucher', name: 'Voucher', category: 'sale', shape: 'tag', text: 'VOUCHER', fill: YEL, color: BLK, stroke: BLK, aspect: 2.4, motion: 'wobble' },
  { id: 'qua-tang', name: 'Quà tặng', category: 'sale', shape: 'ribbon', text: 'QUÀ TẶNG', fill: '#DB2777', color: WHT, stroke: '#831843', aspect: 2.6, motion: 'bounce' },
  { id: 'chinh-hang', name: 'Chính hãng', category: 'sale', shape: 'badge', text: 'CHÍNH\nHÃNG', fill: '#1D4ED8', color: WHT, stroke: YEL },
  { id: 'bao-hanh', name: 'Bảo hành', category: 'sale', shape: 'badge', text: 'BẢO HÀNH\n12 THÁNG', fill: '#15803D', color: WHT, stroke: WHT },
  { id: 'best-seller', name: 'Bán chạy', category: 'sale', shape: 'ribbon', text: 'BÁN CHẠY NHẤT', fill: BLK, color: YEL, stroke: YEL, aspect: 3.2 },
  { id: 'hom-nay', name: 'Chỉ hôm nay', category: 'sale', shape: 'pill', text: 'CHỈ HÔM NAY', fill: YEL, color: RED, stroke: RED, aspect: 3, motion: 'shake' },
  { id: 'flash-sale', name: 'Flash sale', category: 'sale', shape: 'burst', text: 'FLASH\nSALE', fill: '#F97316', color: WHT, stroke: YEL, motion: 'shake' },
  { id: 'live', name: 'Livestream', category: 'sale', shape: 'pill', text: '● LIVE', fill: RED, color: WHT, stroke: WHT, aspect: 2.2, motion: 'pulse' },
  { id: 'price-tag', name: 'Giá', category: 'sale', shape: 'tag', text: '199K', fill: RED, color: WHT, stroke: WHT, aspect: 2.2 },
  // ── Chỉ dẫn ──
  { id: 'arrow-right', name: 'Mũi tên →', category: 'pointer', shape: 'arrow', fill: RED, stroke: WHT, angle: 0, aspect: 2, motion: 'bounce' },
  { id: 'arrow-left', name: 'Mũi tên ←', category: 'pointer', shape: 'arrow', fill: RED, stroke: WHT, angle: 180, aspect: 2, motion: 'bounce' },
  { id: 'arrow-down', name: 'Mũi tên ↓', category: 'pointer', shape: 'arrow', fill: YEL, stroke: BLK, angle: 90, aspect: 0.5, motion: 'bounce' },
  { id: 'arrow-up', name: 'Mũi tên ↑', category: 'pointer', shape: 'arrow', fill: YEL, stroke: BLK, angle: -90, aspect: 0.5, motion: 'bounce' },
  { id: 'arrow-diag', name: 'Mũi tên chéo', category: 'pointer', shape: 'arrow', fill: RED, stroke: WHT, angle: 35, motion: 'bounce' },
  { id: 'ring-red', name: 'Khoanh đỏ', category: 'pointer', shape: 'ring', fill: RED, motion: 'pulse' },
  { id: 'ring-yellow', name: 'Khoanh vàng', category: 'pointer', shape: 'ring', fill: YEL, motion: 'pulse' },
  { id: 'underline', name: 'Gạch chân', category: 'pointer', shape: 'underline', fill: YEL, aspect: 3.5 },
  { id: 'check', name: 'Dấu tích', category: 'pointer', shape: 'check', fill: '#16A34A', stroke: WHT },
  { id: 'cross', name: 'Dấu X', category: 'pointer', shape: 'cross', fill: RED, stroke: WHT },
  // ── Mạng xã hội ──
  { id: 'like', name: 'Thích', category: 'social', shape: 'pill', text: '👍 THÍCH', fill: '#2563EB', color: WHT, stroke: WHT, aspect: 2.6, motion: 'pulse' },
  { id: 'follow', name: 'Theo dõi', category: 'social', shape: 'pill', text: '+ THEO DÕI', fill: '#FE2C55', color: WHT, stroke: WHT, aspect: 3, motion: 'pulse' },
  { id: 'subscribe', name: 'Đăng ký', category: 'social', shape: 'pill', text: '▶ ĐĂNG KÝ', fill: '#FF0000', color: WHT, stroke: WHT, aspect: 2.8, motion: 'pulse' },
  { id: 'comment', name: 'Bình luận', category: 'social', shape: 'bubble', text: 'Bình luận\nngay!', fill: WHT, color: BLK, stroke: BLK, motion: 'float' },
  { id: 'link-bio', name: 'Link ở bio', category: 'social', shape: 'pill', text: '🔗 LINK Ở BIO', fill: BLK, color: WHT, stroke: YEL, aspect: 3.2, motion: 'bounce' },
  { id: 'wow', name: 'WOW', category: 'social', shape: 'bubble', text: 'WOW!', fill: YEL, color: RED, stroke: BLK, motion: 'wobble' },
  { id: 'heart', name: 'Tim', category: 'social', shape: 'heart', fill: '#F43F5E', stroke: WHT, motion: 'pulse' },
  // ── Cảm xúc (emoji của hệ điều hành) ──
  ...['🔥', '😍', '😱', '🤩', '😂', '🥰', '👍', '👏', '🎉', '💯', '⚡', '✨', '🎁', '🛒', '💥', '❤️', '😋', '🤯', '👉', '👀'].map(
    (e, i): StickerRecipe => ({ id: `emoji-${i}`, name: e, category: 'emoji', shape: 'emoji', text: e, motion: i % 3 === 0 ? 'pulse' : i % 3 === 1 ? 'wobble' : 'bounce' }),
  ),
  // ── Trang trí ──
  { id: 'sparkle', name: 'Lấp lánh', category: 'deco', shape: 'sparkle', fill: YEL, motion: 'pulse' },
  { id: 'sparkle-w', name: 'Lấp lánh trắng', category: 'deco', shape: 'sparkle', fill: WHT, motion: 'pulse' },
  { id: 'star', name: 'Ngôi sao', category: 'deco', shape: 'star', fill: YEL, stroke: '#B45309', motion: 'spin' },
  { id: 'burst-empty', name: 'Nổ', category: 'deco', shape: 'burst', fill: YEL, stroke: RED, motion: 'pulse' },
]

export const stickerById = (id: string): StickerRecipe | undefined => STICKERS.find((s) => s.id === id)

/** Đổi màu sticker theo bộ nhận diện (màu chính / màu nhấn / màu chữ) */
export function brandSticker(r: StickerRecipe, brand: { primary: string; accent?: string; text?: string }): StickerRecipe {
  if (r.shape === 'emoji') return r
  return {
    ...r,
    id: `${r.id}@${brand.primary.replace('#', '')}`,
    fill: brand.primary,
    color: brand.text ?? '#FFFFFF',
    stroke: brand.accent ?? r.stroke,
  }
}

/** Khoá nhận dạng ảnh đã vẽ (để không vẽ/lưu lại khi đã có) */
export const stickerKey = (r: StickerRecipe): string =>
  `${r.id}-${[r.shape, r.text ?? '', r.fill ?? '', r.color ?? '', r.stroke ?? '', r.angle ?? '', r.aspect ?? ''].join('|')}`

/** Tên file PNG của sticker (giống nhau ở main & renderer → AI dựng ghi đường dẫn trước, giao diện vẽ sau) */
export function stickerFileName(key: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return `${key.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 60)}-${h.toString(16).padStart(8, '0')}.png`
}

/** Kích thước ảnh sticker khi vẽ (cạnh dài = size) */
export function stickerSize(r: Pick<StickerRecipe, 'aspect'>, size = 720): { width: number; height: number } {
  const a = r.aspect ?? 1
  return { width: Math.round(a >= 1 ? size : size * a), height: Math.round(a >= 1 ? size / a : size) }
}

/** Vị trí & bề rộng mặc định (tỉ lệ khung hình) theo loại sticker */
export function stickerPlacement(r: StickerRecipe): { widthFrac: number; x: number; y: number } {
  if (r.shape === 'emoji') return { widthFrac: 0.2, x: 0.74, y: 0.3 }
  if (r.category === 'pointer') return { widthFrac: r.shape === 'underline' ? 0.5 : 0.3, x: 0.5, y: 0.5 }
  const aspect = r.aspect ?? 1
  if (aspect > 1.5) return { widthFrac: Math.min(0.62, 0.2 * aspect), x: 0.5, y: 0.3 }
  return { widthFrac: 0.32, x: 0.72, y: 0.26 }
}
