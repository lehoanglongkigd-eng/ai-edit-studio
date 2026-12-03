/**
 * THƯ VIỆN STICKER CÓ SẴN — mỗi sticker là "công thức vẽ" (hình + chữ + màu) để vẽ nét căng ở mọi cỡ,
 * đổi màu theo bộ nhận diện thương hiệu, không phụ thuộc file ảnh bên ngoài.
 * Renderer vẽ công thức thành PNG (lib/stickerRaster.ts) → lưu vào thư mục sticker của app → chèn như ảnh.
 */
import type { MotionType } from './schema/project'

export type StickerShape =
  | 'burst'
  | 'pill'
  | 'tag'
  | 'ribbon'
  | 'badge'
  | 'bubble'
  | 'arrow'
  | 'ring'
  | 'underline'
  | 'check'
  | 'cross'
  | 'sparkle'
  | 'emoji'
  | 'heart'
  | 'star'
  // ── 0.5: thêm hình
  | 'seal' // tem răng cưa
  | 'stamp' // con dấu chữ nhật nghiêng
  | 'banner' // băng rôn có đuôi gấp
  | 'box' // hộp chữ góc bo nhỏ
  | 'bolt' // tia sét
  | 'crown' // vương miện
  | 'brackets' // khung ngắm 4 góc
  | 'curve-arrow' // mũi tên cong vẽ tay
  | 'cursor' // con trỏ chuột đang bấm
  | 'bell' // chuông thông báo
  | 'confetti' // pháo giấy
  | 'cloud' // bong bóng suy nghĩ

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

export type StickerCategory = 'sale' | 'pointer' | 'social' | 'emoji' | 'deco' | 'holiday'

export const STICKER_CATEGORIES: { id: StickerCategory; label: string }[] = [
  { id: 'sale', label: 'Bán hàng' },
  { id: 'pointer', label: 'Chỉ dẫn' },
  { id: 'social', label: 'Mạng xã hội' },
  { id: 'emoji', label: 'Cảm xúc' },
  { id: 'deco', label: 'Trang trí' },
  { id: 'holiday', label: 'Lễ Tết' },
]

const RED = '#E11D2E'
const YEL = '#FFD23F'
const BLK = '#111111'
const WHT = '#FFFFFF'
const GOLD = '#F5B700'
const GRN = '#16A34A'
const BLU = '#2563EB'
const PNK = '#EC4899'
const PUR = '#7C3AED'
const ORG = '#F97316'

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
  ...(['-10%', '-20%', '-30%', '-70%'] as const).map(
    (t, i): StickerRecipe => ({ id: `off${t.replace(/\D/g, '')}`, name: t, category: 'sale', shape: 'burst', text: t, fill: i % 2 ? RED : YEL, color: i % 2 ? YEL : RED, stroke: BLK, motion: 'pulse' }),
  ),
  { id: 'sieu-sale', name: 'Siêu sale', category: 'sale', shape: 'burst', text: 'SIÊU\nSALE', fill: RED, color: YEL, stroke: YEL, motion: 'shake' },
  { id: 'hot-deal', name: 'Hot deal', category: 'sale', shape: 'burst', text: 'HOT\nDEAL', fill: ORG, color: WHT, stroke: YEL, motion: 'wobble' },
  { id: 'deal-1111', name: '11.11', category: 'sale', shape: 'burst', text: '11.11', fill: '#EE4D2D', color: WHT, stroke: YEL, motion: 'pulse' },
  { id: 'deal-1212', name: '12.12', category: 'sale', shape: 'burst', text: '12.12', fill: PUR, color: WHT, stroke: YEL, motion: 'pulse' },
  { id: 'black-friday', name: 'Black Friday', category: 'sale', shape: 'box', text: 'BLACK\nFRIDAY', fill: BLK, color: YEL, stroke: YEL, aspect: 1.6, motion: 'pulse' },
  { id: 'xa-kho', name: 'Xả kho', category: 'sale', shape: 'stamp', text: 'XẢ KHO', fill: RED, aspect: 2.4, motion: 'pulse' },
  { id: 'chot-don', name: 'Chốt đơn', category: 'sale', shape: 'stamp', text: 'CHỐT ĐƠN', fill: GRN, aspect: 2.6, motion: 'pulse' },
  { id: 'kiem-dinh', name: 'Đã kiểm định', category: 'sale', shape: 'stamp', text: 'ĐÃ KIỂM ĐỊNH', fill: BLU, aspect: 3 },
  { id: 'mua1tang1', name: 'Mua 1 tặng 1', category: 'sale', shape: 'seal', text: 'MUA 1\nTẶNG 1', fill: RED, color: WHT, stroke: YEL, motion: 'wobble' },
  { id: 'top-1', name: 'Top 1', category: 'sale', shape: 'seal', text: 'TOP 1', fill: GOLD, color: BLK, stroke: WHT, motion: 'pulse' },
  { id: 'so-1', name: 'Lựa chọn số 1', category: 'sale', shape: 'banner', text: 'LỰA CHỌN SỐ 1', fill: BLU, color: WHT, stroke: '#1E3A8A', aspect: 3.4 },
  { id: 'chinh-hang-100', name: '100% chính hãng', category: 'sale', shape: 'stamp', text: '100% CHÍNH HÃNG', fill: GRN, aspect: 3.4 },
  { id: 'so-luong', name: 'Số lượng có hạn', category: 'sale', shape: 'box', text: 'SỐ LƯỢNG\nCÓ HẠN', fill: BLK, color: YEL, stroke: YEL, aspect: 1.6, motion: 'pulse' },
  { id: 'doi-tra', name: 'Đổi trả 7 ngày', category: 'sale', shape: 'badge', text: 'ĐỔI TRẢ\n7 NGÀY', fill: '#0EA5E9', color: WHT, stroke: WHT },
  { id: 'moi-ve', name: 'Hàng mới về', category: 'sale', shape: 'banner', text: 'HÀNG MỚI VỀ', fill: GRN, color: WHT, stroke: '#14532D', aspect: 3, motion: 'bounce' },
  { id: 'khuyen-mai', name: 'Khuyến mãi', category: 'sale', shape: 'banner', text: 'KHUYẾN MÃI', fill: RED, color: YEL, stroke: '#7F0A14', aspect: 3, motion: 'pulse' },
  { id: 'doc-quyen', name: 'Độc quyền', category: 'sale', shape: 'ribbon', text: 'ĐỘC QUYỀN', fill: PUR, color: WHT, stroke: YEL, aspect: 2.8 },
  { id: 'new-arrival', name: 'New arrival', category: 'sale', shape: 'ribbon', text: 'NEW ARRIVAL', fill: BLK, color: WHT, stroke: WHT, aspect: 3.2 },
  { id: 'combo', name: 'Combo', category: 'sale', shape: 'box', text: 'COMBO\nTIẾT KIỆM', fill: ORG, color: WHT, stroke: WHT, aspect: 1.8, motion: 'bounce' },
  { id: 'cod', name: 'Thanh toán khi nhận', category: 'sale', shape: 'box', text: 'THANH TOÁN\nKHI NHẬN HÀNG', fill: WHT, color: BLK, stroke: RED, aspect: 2.2 },
  { id: 'limited', name: 'Limited', category: 'sale', shape: 'box', text: 'LIMITED', fill: RED, color: WHT, stroke: BLK, aspect: 2.4, motion: 'shake' },
  { id: 'tra-gop', name: 'Trả góp 0%', category: 'sale', shape: 'pill', text: 'TRẢ GÓP 0%', fill: BLU, color: WHT, stroke: YEL, aspect: 3, motion: 'bounce' },
  { id: 'giao-nhanh', name: 'Giao nhanh 2h', category: 'sale', shape: 'pill', text: '🚚 GIAO NHANH 2H', fill: GRN, color: WHT, stroke: WHT, aspect: 3.4, motion: 'bounce' },
  { id: 'sap-het', name: 'Sắp hết hàng', category: 'sale', shape: 'pill', text: 'SẮP HẾT HÀNG', fill: RED, color: WHT, stroke: YEL, aspect: 3.2, motion: 'shake' },
  { id: 'gia-tot', name: 'Giá tốt', category: 'sale', shape: 'tag', text: 'GIÁ TỐT', fill: GRN, color: WHT, stroke: WHT, aspect: 2.4 },
  { id: 'giam-them', name: 'Giảm thêm', category: 'sale', shape: 'tag', text: 'GIẢM THÊM 50K', fill: YEL, color: RED, stroke: RED, aspect: 3, motion: 'wobble' },
  { id: 'vua-ban-chay', name: 'Vua bán chạy', category: 'sale', shape: 'banner', text: 'VUA BÁN CHẠY', fill: GOLD, color: '#7C2D12', stroke: '#92400E', aspect: 3.2, motion: 'wobble' },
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
  { id: 'arrow-right-y', name: 'Mũi tên vàng →', category: 'pointer', shape: 'arrow', fill: YEL, stroke: BLK, angle: 0, aspect: 2, motion: 'bounce' },
  { id: 'arrow-left-w', name: 'Mũi tên trắng ←', category: 'pointer', shape: 'arrow', fill: WHT, stroke: BLK, angle: 180, aspect: 2, motion: 'bounce' },
  { id: 'arrow-diag-l', name: 'Mũi tên chéo trái', category: 'pointer', shape: 'arrow', fill: YEL, stroke: BLK, angle: 145, motion: 'bounce' },
  { id: 'curve-right', name: 'Mũi tên cong →', category: 'pointer', shape: 'curve-arrow', fill: WHT, stroke: BLK, angle: 0, aspect: 1.6, motion: 'bounce' },
  { id: 'curve-left', name: 'Mũi tên cong ←', category: 'pointer', shape: 'curve-arrow', fill: YEL, stroke: BLK, angle: 180, aspect: 1.6, motion: 'bounce' },
  { id: 'curve-red', name: 'Mũi tên cong đỏ', category: 'pointer', shape: 'curve-arrow', fill: RED, stroke: WHT, angle: 0, aspect: 1.6, motion: 'bounce' },
  { id: 'brackets', name: 'Khung ngắm', category: 'pointer', shape: 'brackets', fill: WHT, aspect: 1.4, motion: 'pulse' },
  { id: 'brackets-y', name: 'Khung ngắm vàng', category: 'pointer', shape: 'brackets', fill: YEL, aspect: 1.4, motion: 'pulse' },
  { id: 'cursor', name: 'Con trỏ bấm', category: 'pointer', shape: 'cursor', fill: WHT, stroke: BLK, motion: 'pulse' },
  { id: 'ring-white', name: 'Khoanh trắng', category: 'pointer', shape: 'ring', fill: WHT, motion: 'pulse' },
  { id: 'underline-red', name: 'Gạch chân đỏ', category: 'pointer', shape: 'underline', fill: RED, aspect: 3.5 },
  { id: 'check-blue', name: 'Dấu tích xanh', category: 'pointer', shape: 'check', fill: BLU, stroke: WHT },
  { id: 'xem-ngay', name: 'Xem ngay', category: 'pointer', shape: 'pill', text: 'XEM NGAY ➜', fill: YEL, color: BLK, stroke: BLK, aspect: 3, motion: 'bounce' },
  { id: 'bam-vao', name: 'Bấm vào đây', category: 'pointer', shape: 'pill', text: '👆 BẤM VÀO ĐÂY', fill: RED, color: WHT, stroke: WHT, aspect: 3.4, motion: 'pulse' },
  // ── Mạng xã hội ──
  { id: 'like', name: 'Thích', category: 'social', shape: 'pill', text: '👍 THÍCH', fill: '#2563EB', color: WHT, stroke: WHT, aspect: 2.6, motion: 'pulse' },
  { id: 'follow', name: 'Theo dõi', category: 'social', shape: 'pill', text: '+ THEO DÕI', fill: '#FE2C55', color: WHT, stroke: WHT, aspect: 3, motion: 'pulse' },
  { id: 'subscribe', name: 'Đăng ký', category: 'social', shape: 'pill', text: '▶ ĐĂNG KÝ', fill: '#FF0000', color: WHT, stroke: WHT, aspect: 2.8, motion: 'pulse' },
  { id: 'comment', name: 'Bình luận', category: 'social', shape: 'bubble', text: 'Bình luận\nngay!', fill: WHT, color: BLK, stroke: BLK, motion: 'float' },
  { id: 'link-bio', name: 'Link ở bio', category: 'social', shape: 'pill', text: '🔗 LINK Ở BIO', fill: BLK, color: WHT, stroke: YEL, aspect: 3.2, motion: 'bounce' },
  { id: 'wow', name: 'WOW', category: 'social', shape: 'bubble', text: 'WOW!', fill: YEL, color: RED, stroke: BLK, motion: 'wobble' },
  { id: 'heart', name: 'Tim', category: 'social', shape: 'heart', fill: '#F43F5E', stroke: WHT, motion: 'pulse' },
  { id: 'share', name: 'Chia sẻ', category: 'social', shape: 'pill', text: '↗ CHIA SẺ', fill: GRN, color: WHT, stroke: WHT, aspect: 2.8, motion: 'pulse' },
  { id: 'save', name: 'Lưu lại', category: 'social', shape: 'pill', text: '🔖 LƯU LẠI', fill: '#F59E0B', color: WHT, stroke: WHT, aspect: 2.8, motion: 'pulse' },
  { id: 'bell', name: 'Chuông', category: 'social', shape: 'bell', fill: YEL, stroke: BLK, motion: 'wobble' },
  { id: 'bam-chuong', name: 'Bấm chuông', category: 'social', shape: 'pill', text: '🔔 BẤM CHUÔNG', fill: BLK, color: YEL, stroke: YEL, aspect: 3.2, motion: 'wobble' },
  { id: 'inbox', name: 'Inbox ngay', category: 'social', shape: 'bubble', text: 'INBOX\nNGAY!', fill: BLU, color: WHT, stroke: WHT, motion: 'float' },
  { id: 'go-1', name: 'Gõ "1"', category: 'social', shape: 'bubble', text: 'Gõ "1" để\nnhận ưu đãi', fill: YEL, color: BLK, stroke: BLK, motion: 'float' },
  { id: 'ghim', name: 'Ghim bình luận', category: 'social', shape: 'pill', text: '📌 XEM BÌNH LUẬN GHIM', fill: WHT, color: BLK, stroke: RED, aspect: 4, motion: 'bounce' },
  { id: 'tag-ban', name: 'Tag bạn bè', category: 'social', shape: 'pill', text: '@ TAG BẠN BÈ', fill: PUR, color: WHT, stroke: WHT, aspect: 3, motion: 'bounce' },
  { id: 'xem-het', name: 'Xem hết video', category: 'social', shape: 'pill', text: 'XEM ĐẾN CUỐI 👀', fill: BLK, color: WHT, stroke: YEL, aspect: 3.4, motion: 'pulse' },
  { id: 'phan-2', name: 'Phần 2', category: 'social', shape: 'box', text: 'PHẦN 2 ➜', fill: YEL, color: BLK, stroke: BLK, aspect: 2.4, motion: 'bounce' },
  { id: 'dang-live', name: 'Đang live', category: 'social', shape: 'box', text: '● ĐANG LIVE', fill: RED, color: WHT, stroke: WHT, aspect: 2.8, motion: 'pulse' },
  { id: 'ban-co-biet', name: 'Bạn có biết?', category: 'social', shape: 'cloud', text: 'Bạn có\nbiết?', fill: WHT, color: BLK, stroke: BLK, motion: 'float' },
  // ── Cảm xúc (emoji của hệ điều hành) ──
  // (thêm emoji mới ở CUỐI để không đổi mã emoji-<số> của sticker cũ)
  ...['🔥', '😍', '😱', '🤩', '😂', '🥰', '👍', '👏', '🎉', '💯', '⚡', '✨', '🎁', '🛒', '💥', '❤️', '😋', '🤯', '👉', '👀',
    '💰', '🎯', '📦', '🚚', '⏰', '✅', '❌', '⭐', '🌟', '💎', '👑', '🙌', '😎', '🥳', '😮', '🤔', '💪', '📣', '🔔', '🏆'].map(
    (e, i): StickerRecipe => ({ id: `emoji-${i}`, name: e, category: 'emoji', shape: 'emoji', text: e, motion: i % 3 === 0 ? 'pulse' : i % 3 === 1 ? 'wobble' : 'bounce' }),
  ),
  // ── Trang trí ──
  { id: 'sparkle', name: 'Lấp lánh', category: 'deco', shape: 'sparkle', fill: YEL, motion: 'pulse' },
  { id: 'sparkle-w', name: 'Lấp lánh trắng', category: 'deco', shape: 'sparkle', fill: WHT, motion: 'pulse' },
  { id: 'star', name: 'Ngôi sao', category: 'deco', shape: 'star', fill: YEL, stroke: '#B45309', motion: 'spin' },
  { id: 'burst-empty', name: 'Nổ', category: 'deco', shape: 'burst', fill: YEL, stroke: RED, motion: 'pulse' },
  { id: 'burst-red', name: 'Nổ đỏ', category: 'deco', shape: 'burst', fill: RED, stroke: YEL, motion: 'pulse' },
  { id: 'sparkle-pink', name: 'Lấp lánh hồng', category: 'deco', shape: 'sparkle', fill: '#F9A8D4', motion: 'pulse' },
  { id: 'star-white', name: 'Sao trắng', category: 'deco', shape: 'star', fill: WHT, stroke: BLK, motion: 'spin' },
  { id: 'star-red', name: 'Sao đỏ', category: 'deco', shape: 'star', fill: RED, stroke: YEL, motion: 'spin' },
  { id: 'heart-pink', name: 'Tim hồng', category: 'deco', shape: 'heart', fill: PNK, stroke: WHT, motion: 'pulse' },
  { id: 'heart-red', name: 'Tim đỏ', category: 'deco', shape: 'heart', fill: RED, motion: 'pulse' },
  { id: 'bolt', name: 'Tia sét', category: 'deco', shape: 'bolt', fill: YEL, stroke: BLK, aspect: 0.7, motion: 'shake' },
  { id: 'bolt-blue', name: 'Tia sét xanh', category: 'deco', shape: 'bolt', fill: '#38BDF8', stroke: WHT, aspect: 0.7, motion: 'shake' },
  { id: 'crown', name: 'Vương miện', category: 'deco', shape: 'crown', fill: GOLD, stroke: '#92400E', aspect: 1.3, motion: 'wobble' },
  { id: 'confetti', name: 'Pháo giấy', category: 'deco', shape: 'confetti', fill: RED, color: YEL, stroke: BLU, motion: 'float' },
  { id: 'confetti-gold', name: 'Pháo giấy vàng', category: 'deco', shape: 'confetti', fill: GOLD, color: WHT, stroke: '#FDE68A', motion: 'float' },
  { id: 'cloud', name: 'Mây', category: 'deco', shape: 'cloud', fill: WHT, stroke: '#CBD5E1', motion: 'float' },
  { id: 'seal-blank', name: 'Tem trống', category: 'deco', shape: 'seal', fill: GOLD, stroke: WHT, motion: 'spin' },
  // ── Lễ Tết ──
  { id: 'tet', name: 'Chúc mừng năm mới', category: 'holiday', shape: 'banner', text: 'CHÚC MỪNG NĂM MỚI', fill: '#C8102E', color: GOLD, stroke: '#7F0A14', aspect: 3.6, motion: 'pulse' },
  { id: 'tet-sale', name: 'Tết sale', category: 'holiday', shape: 'burst', text: 'TẾT\nSALE', fill: '#C8102E', color: GOLD, stroke: GOLD, motion: 'shake' },
  { id: 'li-xi', name: 'Lì xì', category: 'holiday', shape: 'box', text: 'LÌ XÌ\nĐẦU NĂM', fill: '#C8102E', color: GOLD, stroke: GOLD, aspect: 1.4, motion: 'wobble' },
  { id: 'happy-new-year', name: 'Happy new year', category: 'holiday', shape: 'stamp', text: 'HAPPY NEW YEAR', fill: GOLD, aspect: 3.2 },
  { id: 'phu-nu-83', name: '8/3', category: 'holiday', shape: 'badge', text: 'MỪNG\n8/3', fill: PNK, color: WHT, stroke: WHT, motion: 'pulse' },
  { id: 'phu-nu-2010', name: '20/10', category: 'holiday', shape: 'badge', text: '20/10\nTRI ÂN', fill: '#DB2777', color: WHT, stroke: YEL, motion: 'pulse' },
  { id: 'trung-thu', name: 'Trung thu', category: 'holiday', shape: 'banner', text: 'TRUNG THU', fill: ORG, color: WHT, stroke: '#9A3412', aspect: 3, motion: 'bounce' },
  { id: 'noel', name: 'Giáng sinh', category: 'holiday', shape: 'ribbon', text: 'MERRY CHRISTMAS', fill: '#15803D', color: WHT, stroke: RED, aspect: 3.4 },
  { id: 'halloween', name: 'Halloween', category: 'holiday', shape: 'box', text: 'HALLOWEEN', fill: ORG, color: BLK, stroke: BLK, aspect: 2.6, motion: 'shake' },
  { id: 'sinh-nhat', name: 'Sinh nhật', category: 'holiday', shape: 'banner', text: 'MỪNG SINH NHẬT', fill: '#0EA5E9', color: WHT, stroke: '#075985', aspect: 3.4, motion: 'bounce' },
  { id: 'khai-truong', name: 'Khai trương', category: 'holiday', shape: 'banner', text: 'KHAI TRƯƠNG', fill: RED, color: YEL, stroke: '#7F0A14', aspect: 3, motion: 'pulse' },
  { id: 'quoc-khanh', name: 'Quốc khánh', category: 'holiday', shape: 'ribbon', text: 'MỪNG QUỐC KHÁNH 2/9', fill: '#DA251D', color: '#FFCD00', stroke: '#FFCD00', aspect: 3.8 },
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
