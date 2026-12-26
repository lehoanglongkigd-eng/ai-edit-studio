/**
 * (0.13) HỘP CHỮ CHO CAPCUT — nền chữ của CapCut không có viền dày và bóng lệch, nên hộp kiểu «Mẫu nhanh» (trắng, viền đen,
 * bóng đỏ) được vẽ sẵn thành ảnh nền trong, đặt ngay dưới lớp chữ. Chữ vẫn sửa được trong CapCut. Cùng số đo với cách app tự vẽ
 * (textRaster): viền nằm giữa mép hộp, bóng là bóng của hộp chứ không của viền (hàm thuần).
 */
import { encodePng } from '../media/png'

/** đỏ, lục, lam, độ đục 0..1 */
export type Paint = [number, number, number, number]
export interface BoxSpec {
  /** cỡ hộp (px), chưa kể nửa viền ngoài và bóng */
  w: number
  h: number
  radius: number
  fill: Paint
  border?: { paint: Paint; width: number }
  shadow?: { paint: Paint; x: number; y: number; blur: number }
}

/** phần chừa quanh hộp, bốn phía bằng nhau → tâm ảnh = tâm hộp = tâm chữ */
export const boxMargin = (b: BoxSpec): number => Math.ceil((b.border?.width ?? 0) / 2 + (b.shadow ? Math.max(Math.abs(b.shadow.x), Math.abs(b.shadow.y)) + b.shadow.blur : 0) + 2)
export const boxSize = (b: BoxSpec): { width: number; height: number } => ({ width: Math.ceil(b.w) + boxMargin(b) * 2, height: Math.ceil(b.h) + boxMargin(b) * 2 })

/** khoảng cách tới mép hộp bo góc, âm = bên trong */
function toEdge(x: number, y: number, hw: number, hh: number, r: number): number {
  const k = Math.min(r, hw, hh)
  const qx = Math.abs(x) - hw + k
  const qy = Math.abs(y) - hh + k
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - k
}

export function boxPng(b: BoxSpec): Buffer {
  const { width, height } = boxSize(b)
  const out = Buffer.alloc(width * height * 4)
  const half = (b.border?.width ?? 0) / 2
  const layers: { paint: Paint; dx: number; dy: number; grow: number; soft: number }[] = [
    ...(b.shadow ? [{ paint: b.shadow.paint, dx: b.shadow.x, dy: b.shadow.y, grow: 0, soft: Math.max(1, b.shadow.blur) }] : []),
    ...(b.border ? [{ paint: b.border.paint, dx: 0, dy: 0, grow: half, soft: 1 }] : []),
    { paint: b.fill, dx: 0, dy: 0, grow: -half, soft: 1 },
  ]
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const px = x + 0.5 - width / 2
      const py = y + 0.5 - height / 2
      let a = 0
      const c = [0, 0, 0]
      for (const l of layers) {
        const d = toEdge(px - l.dx, py - l.dy, b.w / 2 + l.grow, b.h / 2 + l.grow, Math.max(0, b.radius + l.grow))
        const k = l.paint[3] * Math.max(0, Math.min(1, 0.5 - d / l.soft))
        if (k <= 0) continue
        // chồng lớp sau lên lớp trước
        for (let i = 0; i < 3; i++) c[i] = l.paint[i] * k + c[i] * (1 - k)
        a = k + a * (1 - k)
      }
      if (a <= 0) continue
      const o = (y * width + x) * 4
      for (let i = 0; i < 3; i++) out[o + i] = Math.round((c[i] / a) * 255)
      out[o + 3] = Math.round(a * 255)
    }
  return encodePng(width, height, out, true)
}
