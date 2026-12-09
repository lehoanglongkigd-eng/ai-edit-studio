/** Khung an toàn mạng xã hội (0.8): đủ nền tảng, vùng hợp lệ, chữ mặc định của app không bị che, chữ đè nút → báo đúng vùng */
import { describe, expect, it } from 'vitest'
import { subtitleAnchorY } from '@shared/aspect'
import { coveredBy, coveredOn, fitIntoSafe, SAFE_ZONES, zoneById, zonesFor } from '@shared/safe-zones'

const inUnit = (x: { x: number; y: number; w: number; h: number }): boolean => x.x >= 0 && x.y >= 0 && x.w > 0 && x.h > 0 && x.x + x.w <= 1 + 1e-9 && x.y + x.h <= 1 + 1e-9

describe('khung an toàn mạng xã hội', () => {
  it('đủ TikTok, Shorts, Reels, Facebook (dọc + ngang), YouTube ngang; vùng nằm trong khung, khung an toàn không đè vùng bị che', () => {
    expect(zonesFor('9:16').map((z) => z.id)).toEqual(['tiktok', 'shorts', 'reels', 'fb-reels'])
    expect(zonesFor('16:9').map((z) => z.id)).toEqual(['youtube', 'facebook'])
    for (const z of SAFE_ZONES) {
      expect(inUnit(z.safe)).toBe(true)
      for (const k of z.blocks) {
        expect(inUnit(k)).toBe(true)
        expect(coveredBy({ ...z, blocks: [k] }, z.safe).filter((x) => !x.startsWith('Sát'))).toEqual([])
      }
    }
    expect(zoneById('nope', '9:16').id).toBe('tiktok')
    expect(zoneById('shorts', '16:9').id).toBe('youtube')
  })

  it('phụ đề / tít ở vị trí mặc định của app → an toàn trên mọi nền tảng', () => {
    for (const ar of ['9:16', '16:9'] as const) {
      const h = ar === '9:16' ? 140 / 1920 : 90 / 1080
      const w = 0.8
      for (const pos of ['bottom', 'top', 'middle'] as const) {
        const cy = subtitleAnchorY(ar, pos)
        expect(coveredOn(zonesFor(ar), { x: 0.1, y: cy - h / 2, w, h }), `${ar} ${pos}`).toEqual([])
      }
    }
  })

  it('chữ đè cột nút bên phải / mô tả bên dưới / sát mép → báo đúng vùng', () => {
    const tt = zoneById('tiktok', '9:16')
    expect(coveredBy(tt, { x: 0.55, y: 0.45, w: 0.42, h: 0.06 })).toEqual(['Kênh · thích · bình luận · lưu · chia sẻ'])
    expect(coveredBy(tt, { x: 0.1, y: 0.82, w: 0.6, h: 0.08 })).toEqual(['Tên kênh · mô tả · nhạc · thanh điều hướng'])
    expect(coveredBy(tt, { x: 0.005, y: 0.4, w: 0.3, h: 0.05 })).toEqual(['Sát mép khung (dễ bị cắt khi hiển thị)'])
    // chạm mép vùng che rất ít (< 4% diện tích chữ) → bỏ qua
    expect(coveredBy(tt, { x: 0.1, y: 0.7, w: 0.6, h: 0.093 })).toEqual([])
    // 1459–1498 px: chỉ Facebook Reels (mô tả từ 1480 px) che
    const on = coveredOn(zonesFor('9:16'), { x: 0.1, y: 0.76, w: 0.6, h: 0.02 })
    expect(on.map((x) => x.zone.id)).toEqual(['fb-reels'])
  })

  it('đưa vào khung an toàn: chữ rộng quá → thu hẹp; đè cột nút / mô tả → dời vào trong; đã an toàn → giữ nguyên', () => {
    const tt = zoneById('tiktok', '9:16')
    // chữ CTA 85% bề rộng (như trong dự án thử) đè cột nút bên phải
    const wide = { x: 0.075, y: 0.17, w: 0.9, h: 0.06 }
    const f = fitIntoSafe(tt, wide)
    expect(f.widthK).toBeLessThan(1)
    expect(f.widthK * wide.w).toBeCloseTo(tt.safe.w - 0.02, 5)
    // sau khi thu hẹp (đo lại) → dời cho lọt khung
    const narrowed = { x: 0.1, y: 0.17, w: f.widthK * wide.w, h: 0.09 }
    const g = fitIntoSafe(tt, narrowed)
    const moved = { ...narrowed, x: narrowed.x + g.dx, y: narrowed.y + g.dy }
    expect(coveredBy(tt, moved)).toEqual([])
    // đè phần mô tả bên dưới → dời lên
    const low = { x: 0.2, y: 0.78, w: 0.5, h: 0.06 }
    const h = fitIntoSafe(tt, low)
    expect(h.widthK).toBe(1)
    expect(h.dy).toBeLessThan(0)
    expect(coveredBy(tt, { ...low, y: low.y + h.dy })).toEqual([])
    expect(fitIntoSafe(tt, { x: 0.2, y: 0.4, w: 0.5, h: 0.06 })).toEqual({ widthK: 1, dx: 0, dy: 0 })
  })
})
