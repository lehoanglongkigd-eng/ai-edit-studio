/**
 * (0.9) Clip quay nghiêng: máy quay ghi sai cờ xoay (VD quay ngang nhưng ghi «xoay 90°») → mọi trình phát, cả app,
 * hiện người nằm nghiêng. Mắt Thần đo góc nghiêng mặt người (`uprightFix` trong eye.ts); ở đây xoay clip trên timeline
 * cho đứng thẳng, phóng vừa đủ để vẫn phủ kín khung như cũ, và căn theo mặt người. Không đụng file gốc.
 */
import { fitSize } from '../aspect'
import type { Fit, Keyframe, Project, Transform } from '../schema/project'

/** góc cần xoay (độ, dương = theo chiều kim đồng hồ) */
export type UprightAngle = 90 | -90 | 180

export interface UprightFix {
  angle: UprightAngle
  /** vùng mặt điển hình [x, y, w, h] theo hướng đang hiển thị (nghiêng) — để căn khung sau khi xoay */
  faceBox?: number[]
}

const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v))
const r4 = (v: number): number => Math.round(v * 10000) / 10000

/** điểm (0..1) trên hình đang hiển thị → vị trí trên hình sau khi xoay `angle` theo chiều kim đồng hồ */
export function rotatePoint(x: number, y: number, angle: UprightAngle): { x: number; y: number } {
  if (angle === 90) return { x: 1 - y, y: x }
  if (angle === -90) return { x: y, y: 1 - x }
  return { x: 1 - x, y: 1 - y }
}

/**
 * Bố cục mới của một clip quay nghiêng (hàm thuần): xoay thêm `angle`, phóng để hình đã xoay vẫn phủ kín (cover) /
 * nằm gọn (contain) như kiểu khớp khung cũ, giữ độ zoom sẵn có, và dời khung cho mặt người nằm giữa ngang, ~40% chiều cao.
 * Trả thêm hệ số phóng `k` và độ dời (dx, dy) để chỉnh keyframe cùng chiều.
 */
export function uprightLayout(
  srcW: number,
  srcH: number,
  W: number,
  H: number,
  fit: Fit,
  tf: Transform,
  fix: UprightFix,
): { transform: Transform; k: number; dx: number; dy: number } {
  const base = fitSize(srcW, srcH, W, H, fit)
  const quarter = fix.angle !== 180
  // khung đã xoay 90°: rộng ↔ cao đổi chỗ
  const rw = quarter ? base.h : base.w
  const rh = quarter ? base.w : base.h
  const k = !quarter ? 1 : fit === 'contain' ? Math.min(W / rw, H / rh) : Math.max(W / rw, H / rh)
  const scale = tf.scale * k
  const iw = rw * scale
  const ih = rh * scale
  let x = tf.x
  let y = tf.y
  if (fix.faceBox) {
    const c = rotatePoint(fix.faceBox[0] + fix.faceBox[2] / 2, fix.faceBox[1] + fix.faceBox[3] / 2, fix.angle)
    // tâm clip sao cho mặt người ở giữa ngang, 40% chiều cao — không để lộ mép (chỉ dời trong phần hình thừa)
    const mx = Math.max(0, (iw - W) / 2) / W
    const my = Math.max(0, (ih - H) / 2) / H
    x = clamp(0.5 - ((c.x - 0.5) * iw) / W, 0.5 - mx, 0.5 + mx)
    y = clamp(0.4 - ((c.y - 0.5) * ih) / H, 0.5 - my, 0.5 + my)
  }
  const transform: Transform = { ...tf, rotation: (((tf.rotation + fix.angle + 540) % 360) - 180) || 0, scale: r4(scale), x: r4(x), y: r4(y) }
  if (transform.rotation === -180) transform.rotation = 180
  return { transform, k, dx: transform.x - tf.x, dy: transform.y - tf.y }
}

const mapKf = (kf: Keyframe[] | undefined, f: (v: number) => number): Keyframe[] | undefined => kf?.map((p) => ({ ...p, v: r4(f(p.v)) }))

/**
 * Xoay thẳng mọi clip hình (video / ảnh) của các file quay nghiêng (hàm thuần, sửa tại chỗ).
 * Bỏ qua clip đã có góc xoay (người dùng tự xoay / đã sửa lần trước). Trả tên các file đã sửa.
 */
export function fixSidewaysClips(project: Project, fixes: Map<string, UprightFix>): string[] {
  if (!fixes.size) return []
  const ar = project.settings.aspectRatio
  const W = project.settings.width
  const H = project.settings.height
  const byId = new Map(project.assets.map((a) => [a.id, a]))
  const fixed = new Set<string>()
  for (const t of project.tracks)
    for (const c of t.clips) {
      if (c.type !== 'video' && c.type !== 'image') continue
      const a = byId.get(c.assetId)
      const fix = a ? fixes.get(a.path) : undefined
      if (!a || !fix) continue
      const ov = c.formatOverrides?.[ar]
      const fit = ov?.fit ?? c.fit
      const cur = { ...c.transform, ...(ov?.transform ?? {}) }
      if (cur.rotation % 360 !== 0 || c.keyframes?.rotation?.length) continue
      const r = uprightLayout(a.meta.width ?? W, a.meta.height ?? H, W, H, fit, cur, fix)
      c.transform = { ...c.transform, ...r.transform }
      if (ov?.transform) ov.transform = { ...ov.transform, rotation: r.transform.rotation, scale: r.transform.scale, x: r.transform.x, y: r.transform.y }
      if (c.keyframes) {
        const kf = c.keyframes
        if (kf.scale) kf.scale = mapKf(kf.scale, (v) => v * r.k)
        if (kf.x) kf.x = mapKf(kf.x, (v) => v + r.dx)
        if (kf.y) kf.y = mapKf(kf.y, (v) => v + r.dy)
      }
      fixed.add(a.name)
    }
  return [...fixed]
}
