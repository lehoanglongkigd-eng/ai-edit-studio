/**
 * SÂN KHẤU XEM TRƯỚC — tìm lớp (hình/video/chữ/sticker) đang hiện tại một thời điểm để bấm chọn,
 * kéo di chuyển, kéo góc phóng to/thu nhỏ, xoay… trực tiếp trên khung hình (giống CapCut).
 */
import { placeRect } from '@shared/aspect'
import type { AspectRatio, Project, TextClip, VisualClip } from '@shared/schema/project'
import { setKeyframe } from '@shared/timeline/keyframes'
import { clipEnd, findClip, markUserModified } from '@shared/timeline/ops'
import { animatedTransform, textStateAt } from '@shared/timeline/render-model'
import { rasterizeAt } from './textRaster'

export interface StageLayer {
  clipId: string
  kind: 'media' | 'text'
  /** tâm (pixel khung hình) */
  cx: number
  cy: number
  /** kích thước trước khi xoay */
  w: number
  h: number
  /** độ */
  rotation: number
  locked: boolean
}

/** Các lớp hiện tại thời điểm t — lớp trên cùng đứng đầu */
export function stageLayers(p: Project, t: number): StageLayer[] {
  const W = p.settings.width
  const H = p.settings.height
  const ar = p.settings.aspectRatio
  const assets = new Map(p.assets.map((a) => [a.id, a]))
  const out: StageLayer[] = []
  for (let ti = p.tracks.length - 1; ti >= 0; ti--) {
    const track = p.tracks[ti]
    if (track.hidden) continue
    for (const c of track.clips) {
      if (!c.enabled || c.start > t || clipEnd(c) <= t) continue
      const local = t - c.start
      if (c.type === 'text') {
        const st = textStateAt(c, t, H, W)
        if (!st) continue
        const r = rasterizeAt(c, W, H, ar, local)
        out.push({ clipId: c.id, kind: 'text', cx: r.x + st.offsetX + r.w / 2, cy: r.y + st.offsetY + r.h / 2, w: r.w, h: r.h, rotation: 0, locked: track.locked })
      } else if (c.type === 'video' || c.type === 'image') {
        const a = assets.get(c.assetId)
        const lay = animatedTransform(c, ar, local)
        const r = placeRect(a?.meta.width ?? W, a?.meta.height ?? H, W, H, lay.fit, lay.transform)
        out.push({ clipId: c.id, kind: 'media', cx: r.x + r.w / 2, cy: r.y + r.h / 2, w: r.w, h: r.h, rotation: lay.transform.rotation, locked: track.locked })
      }
    }
  }
  return out
}

/** Điểm (pixel khung hình) có nằm trong lớp (tính cả góc xoay) không */
export function hitLayer(l: StageLayer, x: number, y: number, pad = 0): boolean {
  const rad = (-l.rotation * Math.PI) / 180
  const dx = x - l.cx
  const dy = y - l.cy
  const lx = dx * Math.cos(rad) - dy * Math.sin(rad)
  const ly = dx * Math.sin(rad) + dy * Math.cos(rad)
  return Math.abs(lx) <= l.w / 2 + pad && Math.abs(ly) <= l.h / 2 + pad
}

/** Lớp trên cùng tại điểm; chữ được ưu tiên hơn hình nền phủ kín khung */
export function pickLayer(layers: StageLayer[], x: number, y: number, pad = 0): StageLayer | null {
  for (const l of layers) if (hitLayer(l, x, y, pad)) return l
  return null
}

/** 4 góc của lớp (pixel khung hình) theo thứ tự: trái-trên, phải-trên, phải-dưới, trái-dưới */
export function layerCorners(l: StageLayer): [number, number][] {
  const rad = (l.rotation * Math.PI) / 180
  const c = Math.cos(rad)
  const s = Math.sin(rad)
  return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([sx, sy]) => {
    const x = (sx * l.w) / 2
    const y = (sy * l.h) / 2
    return [l.cx + x * c - y * s, l.cy + x * s + y * c] as [number, number]
  })
}

export type LayoutProp = 'x' | 'y' | 'scale' | 'rotation'

/**
 * Ghi thuộc tính bố cục giống Inspector: thuộc tính có keyframe → sửa/đặt keyframe tại đầu phát;
 * clip có bố cục riêng cho tỉ lệ hiện tại → ghi vào bố cục riêng; còn lại → transform gốc.
 */
export function writeLayout(d: Project, clipId: string, ar: AspectRatio, patch: Partial<Record<LayoutProp, number>>, playhead: number): void {
  const ref = findClip(d, clipId)
  if (!ref || ref.track.locked) return
  const c = ref.clip
  if (c.type !== 'video' && c.type !== 'image' && c.type !== 'text') return
  const vc = c as VisualClip | TextClip
  const local = Math.max(0, Math.min(vc.duration, playhead - vc.start))
  const own = vc.formatOverrides?.[ar]
  for (const [k, v] of Object.entries(patch) as [LayoutProp, number][]) {
    if (vc.keyframes?.[k]?.length) {
      setKeyframe(vc, k, local, v, 25_000)
      continue
    }
    if (own) own.transform = { ...(own.transform ?? {}), [k]: v }
    else vc.transform[k] = v
  }
  markUserModified(vc)
}

/** Đổi cỡ chữ / độ rộng khung chữ */
export function writeTextBox(d: Project, clipId: string, patch: { fontSize?: number; maxWidth?: number }): void {
  const ref = findClip(d, clipId)
  if (!ref || ref.track.locked || ref.clip.type !== 'text') return
  if (patch.fontSize !== undefined) ref.clip.style.fontSize = Math.round(Math.max(8, Math.min(600, patch.fontSize)))
  if (patch.maxWidth !== undefined) ref.clip.style.maxWidth = Math.round(Math.max(0.1, Math.min(1, patch.maxWidth)) * 1000) / 1000
  markUserModified(ref.clip)
}

/** Hút về đường giữa khung khi gần (ngưỡng theo pixel khung hình) */
export function snapCenter(v: number, size: number, threshold: number): { v: number; snapped: boolean } {
  return Math.abs(v * size - size / 2) <= threshold ? { v: 0.5, snapped: true } : { v, snapped: false }
}

/** Hút góc xoay về bội 90° (hoặc bội `step` khi giữ Shift) */
export function snapAngle(deg: number, step?: number): number {
  if (step) return Math.round(deg / step) * step
  const r = Math.round(deg / 90) * 90
  return Math.abs(deg - r) <= 4 ? r : Math.round(deg * 10) / 10
}
