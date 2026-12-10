/**
 * KHUNG AN TOÀN MẠNG XÃ HỘI (0.8) — vùng giao diện của từng nền tảng che mất video (nút thích / bình luận, tên kênh, mô tả,
 * thanh điều khiển…) để đặt chữ, logo, sản phẩm tránh ra. Số đo theo khung 1080×1920 (dọc) / 1920×1080 (ngang), lấy theo
 * giao diện app điện thoại 2025–2026 có chừa lề (giao diện mỗi máy / mỗi bản app lệch vài chục px).
 * Thuần — dùng chung cho lớp phủ ở trình phát, cảnh báo «chữ bị che» và test.
 */
import type { AspectRatio } from './schema/project'

export type SafePlatform = 'tiktok' | 'shorts' | 'reels' | 'fb-reels' | 'youtube' | 'facebook'

/** hình chữ nhật theo tỉ lệ khung (0..1) */
export interface FracRect {
  x: number
  y: number
  w: number
  h: number
}

export interface SafeBlock extends FracRect {
  label: string
}

export interface SafeZone {
  id: SafePlatform
  label: string
  aspect: AspectRatio
  /** vùng đặt chữ / sản phẩm không bị che */
  safe: FracRect
  /** các vùng giao diện nền tảng che lên video */
  blocks: SafeBlock[]
}

const V = { w: 1080, h: 1920 }
const L = { w: 1920, h: 1080 }
const r = (f: { w: number; h: number }, x: number, y: number, w: number, h: number): FracRect => ({ x: x / f.w, y: y / f.h, w: w / f.w, h: h / f.h })
const b = (f: { w: number; h: number }, x: number, y: number, w: number, h: number, label: string): SafeBlock => ({ ...r(f, x, y, w, h), label })

export const SAFE_ZONES: SafeZone[] = [
  {
    id: 'tiktok',
    label: 'TikTok',
    aspect: '9:16',
    safe: r(V, 60, 150, 880, 1370),
    blocks: [
      b(V, 0, 0, 1080, 150, 'LIVE · Đang theo dõi · Dành cho bạn'),
      b(V, 950, 640, 130, 860, 'Kênh · thích · bình luận · lưu · chia sẻ'),
      b(V, 0, 1520, 1080, 400, 'Tên kênh · mô tả · nhạc · thanh điều hướng'),
    ],
  },
  {
    id: 'shorts',
    label: 'YouTube Shorts',
    aspect: '9:16',
    safe: r(V, 48, 120, 900, 1440),
    blocks: [
      b(V, 0, 0, 1080, 120, 'Tìm kiếm · camera'),
      b(V, 960, 760, 120, 800, 'Thích · không thích · bình luận · chia sẻ · remix'),
      b(V, 0, 1560, 1080, 360, 'Tiêu đề · kênh · Đăng ký · nhạc'),
    ],
  },
  {
    id: 'reels',
    label: 'Instagram Reels',
    aspect: '9:16',
    safe: r(V, 48, 200, 900, 1340),
    blocks: [
      b(V, 0, 0, 1080, 200, 'Reels · camera'),
      b(V, 960, 900, 120, 700, 'Thích · bình luận · gửi · âm thanh'),
      b(V, 0, 1540, 1080, 380, 'Tên kênh · mô tả · âm thanh'),
    ],
  },
  {
    id: 'fb-reels',
    label: 'Facebook Reels',
    aspect: '9:16',
    safe: r(V, 48, 190, 900, 1290),
    blocks: [
      b(V, 0, 0, 1080, 190, 'Reels · tạo · tìm kiếm'),
      b(V, 960, 880, 120, 720, 'Thích · bình luận · chia sẻ'),
      b(V, 0, 1480, 1080, 440, 'Tên trang · mô tả · âm thanh'),
    ],
  },
  {
    id: 'youtube',
    label: 'YouTube (ngang)',
    aspect: '16:9',
    // trình phát chỉ hiện thanh điều khiển khi rê chuột / tạm dừng (~8% chiều cao ở trình phát cỡ thường)
    safe: r(L, 96, 70, 1728, 920),
    blocks: [
      b(L, 0, 0, 1920, 70, 'Tiêu đề · xem sau · chia sẻ (khi rê chuột)'),
      b(L, 0, 990, 1920, 90, 'Thanh tiến trình · nút điều khiển'),
    ],
  },
  {
    id: 'facebook',
    label: 'Facebook (ngang)',
    aspect: '16:9',
    safe: r(L, 96, 54, 1728, 936),
    blocks: [b(L, 0, 990, 1920, 90, 'Thanh tiến trình · âm thanh · toàn màn hình')],
  },
]

export const zonesFor = (aspect: AspectRatio): SafeZone[] => SAFE_ZONES.filter((z) => z.aspect === aspect)
export const zoneById = (id: string | null | undefined, aspect: AspectRatio): SafeZone => zonesFor(aspect).find((z) => z.id === id) ?? zonesFor(aspect)[0]

const overlap = (a: FracRect, c: FracRect): number => Math.max(0, Math.min(a.x + a.w, c.x + c.w) - Math.max(a.x, c.x)) * Math.max(0, Math.min(a.y + a.h, c.y + c.h) - Math.max(a.y, c.y))

/**
 * Chữ / lớp (hình chữ nhật theo tỉ lệ khung) bị giao diện nền tảng che? Trả tên các vùng che lên (bỏ qua chạm mép < 4% diện
 * tích lớp) — rỗng = an toàn. Lớp lọt ra ngoài khung an toàn mà không đè vùng nào (VD sát mép trái) → «Sát mép khung».
 */
export function coveredBy(zone: SafeZone, box: FracRect): string[] {
  const area = Math.max(1e-9, box.w * box.h)
  const hit = zone.blocks.filter((k) => overlap(box, k) / area > 0.04).map((k) => k.label)
  if (hit.length) return hit
  const inside = overlap(box, zone.safe) / area
  return inside < 0.96 ? ['Sát mép khung (dễ bị cắt khi hiển thị)'] : []
}

/**
 * Đưa một lớp vào khung an toàn: hệ số thu hẹp bề rộng (chữ rộng hơn khung) + độ dời tâm (tỉ lệ khung). Bề rộng đổi thì
 * chữ xuống dòng → cao hơn, nên người gọi thu hẹp trước rồi đo lại và gọi lần nữa để lấy độ dời.
 */
export function fitIntoSafe(zone: SafeZone, box: FracRect, margin = 0.01): { widthK: number; dx: number; dy: number } {
  const s = zone.safe
  const widthK = box.w > s.w - 2 * margin ? Math.max(0.3, (s.w - 2 * margin) / box.w) : 1
  const shift = (start: number, size: number, from: number, len: number): number => {
    if (size > len - 2 * margin) return from + len / 2 - (start + size / 2)
    if (start < from + margin) return from + margin - start
    if (start + size > from + len - margin) return from + len - margin - (start + size)
    return 0
  }
  return { widthK, dx: shift(box.x, box.w, s.x, s.w), dy: shift(box.y, box.h, s.y, s.h) }
}

/** Cả nhóm nền tảng: chữ bị che ở nền tảng nào (dùng khi đăng cùng video lên nhiều nơi) */
export function coveredOn(zones: SafeZone[], box: FracRect): { zone: SafeZone; by: string[] }[] {
  return zones.map((zone) => ({ zone, by: coveredBy(zone, box) })).filter((x) => x.by.length)
}

/** khung an toàn CHUNG của mọi nền tảng cùng tỉ lệ (giao các khung an toàn) — chữ nằm trong đây thì không nền tảng nào che */
export function commonSafe(aspect: AspectRatio): FracRect {
  const zs = zonesFor(aspect)
  const x0 = Math.max(...zs.map((z) => z.safe.x))
  const y0 = Math.max(...zs.map((z) => z.safe.y))
  const x1 = Math.min(...zs.map((z) => z.safe.x + z.safe.w))
  const y1 = Math.min(...zs.map((z) => z.safe.y + z.safe.h))
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/** mép dưới an toàn cho phụ đề (tỉ lệ khung) — dưới mép này là tên kênh / mô tả / thanh điều khiển */
export const subtitleSafeBottom = (aspect: AspectRatio): number => {
  const s = commonSafe(aspect)
  return s.y + s.h
}

/**
 * Tâm dọc phụ đề «gần đáy nhưng trong vùng an toàn»: đáy khối chữ (cao `blockH`, tỉ lệ khung) nằm ngay trên mép an toàn
 * thấp nhất của các nền tảng, chừa lề `margin`. Không bao giờ lên quá giữa khung.
 */
export function subtitleSafeY(aspect: AspectRatio, blockH: number, margin = 0.012): number {
  const y = subtitleSafeBottom(aspect) - margin - blockH / 2
  return Math.round(Math.max(0.55, y) * 10000) / 10000
}
