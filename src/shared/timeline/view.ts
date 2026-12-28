/** (0.17) HÌNH ĐANG HIỆN ở một giây của dự án: file nào, giây thứ mấy trong file, nằm đâu trên khung. Nhờ vậy lấy được một khung hình mà không phải xuất cả video. Hàm thuần */
import { fitSize, kenBurnsAt, type Rect } from '../aspect'
import type { Asset, Project, VisualClip } from '../schema/project'
import { animatedTransform } from './render-model'

export interface SeenLayer {
  asset: Asset
  clipId: string
  still: boolean
  /** giây trong file gốc */
  sec: number
  /** chỗ đặt trên khung (px, chưa xoay) */
  rect: Rect
  opacity: number
}

/** các lớp hình từ dưới lên; dưới lớp đã phủ kín khung thì bỏ */
export function layersAt(p: Project, sec: number): SeenLayer[] {
  const { width: W, height: H, aspectRatio } = p.settings
  const t = Math.round(sec * 1e6)
  const assets = new Map(p.assets.map((a) => [a.id, a]))
  const out: SeenLayer[] = []
  for (const track of p.tracks) {
    if (track.type !== 'video' || track.hidden) continue
    const c = track.clips.find((x): x is VisualClip => (x.type === 'video' || x.type === 'image') && x.enabled && x.start <= t && t < x.start + x.duration)
    const asset = c && assets.get(c.assetId)
    if (!c || !asset) continue
    const local = t - c.start
    const { fit, transform: tf } = animatedTransform(c, aspectRatio, local)
    const base = fitSize(asset.meta.width ?? W, asset.meta.height ?? H, W, H, fit)
    const kb = c.kenBurns ? kenBurnsAt(c.kenBurns, local / c.duration) : { zoom: 1, fx: 0.5, fy: 0.5 }
    const [w, h] = [base.w * tf.scale * kb.zoom, base.h * tf.scale * kb.zoom]
    const x = tf.x * W + base.w * tf.scale * (kb.zoom - 1) * (0.5 - kb.fx) - w / 2
    const y = tf.y * H + base.h * tf.scale * (kb.zoom - 1) * (0.5 - kb.fy) - h / 2
    const last = asset.meta.duration ? asset.meta.duration / 1e6 - 0.06 : Infinity
    out.push({ asset, clipId: c.id, still: c.type === 'image', sec: c.type === 'video' ? Math.max(0, Math.min(last, (c.sourceIn + local * c.speed) / 1e6)) : 0, rect: { x, y, w, h }, opacity: tf.opacity })
    if (tf.opacity > 0.98 && x <= 1 && y <= 1 && x + w >= W - 1 && y + h >= H - 1) out.splice(0, out.length - 1)
  }
  return out
}
