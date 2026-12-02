/**
 * CHUYỂN ĐỘNG CÓ SẴN cho sticker / ảnh / video (nảy vào, nhún, lắc lư, phập phồng, trôi, xoay, rung).
 * Lưu gọn trên clip (`motion`), khi vẽ/xuất được "trải" thành keyframe (lấy mẫu 15 lần/giây) cộng dồn lên
 * bố cục & keyframe của người dùng → Preview và Export dùng đúng cùng dữ liệu.
 */
import type { AspectRatio, Keyframe, KeyframeProp, MotionType, Project, VisualClip } from './schema/project'
import { animatedTransform } from './timeline/render-model'

export const MOTION_LABEL: Record<MotionType, string> = {
  none: 'Không',
  bounce: 'Nhún nhảy',
  wobble: 'Lắc lư',
  pulse: 'Phập phồng',
  float: 'Trôi nhẹ',
  spin: 'Xoay tròn',
  shake: 'Rung',
}

const SAMPLES_PER_SEC = 15
/** thời lượng hiệu ứng nảy vào */
export const POP_IN_US = 400_000

const TAU = Math.PI * 2

/** Độ lệch do chuyển động tại thời điểm t (giây trong clip) */
export function motionAt(type: MotionType, tSec: number, amount = 1): { dx: number; dy: number; scaleMul: number; rot: number } {
  const a = amount
  switch (type) {
    case 'bounce':
      return { dx: 0, dy: -0.022 * a * Math.abs(Math.sin((TAU * tSec) / 1.6)), scaleMul: 1, rot: 0 }
    case 'wobble':
      return { dx: 0, dy: 0, scaleMul: 1, rot: 7 * a * Math.sin((TAU * tSec) / 0.9) }
    case 'pulse':
      return { dx: 0, dy: 0, scaleMul: 1 + 0.07 * a * Math.sin((TAU * tSec) / 0.8), rot: 0 }
    case 'float':
      return { dx: 0, dy: 0.012 * a * Math.sin((TAU * tSec) / 2.2), scaleMul: 1, rot: 2 * a * Math.sin((TAU * tSec) / 3) }
    case 'spin':
      return { dx: 0, dy: 0, scaleMul: 1, rot: (360 * tSec) / (2.5 / Math.max(0.2, a)) }
    case 'shake':
      return { dx: 0.006 * a * Math.sin(TAU * tSec * 3.1), dy: 0.004 * a * Math.sin(TAU * tSec * 2.3 + 1), scaleMul: 1, rot: 2.5 * a * Math.sin(TAU * tSec * 2.7) }
    default:
      return { dx: 0, dy: 0, scaleMul: 1, rot: 0 }
  }
}

/** Hệ số phóng & độ đục khi nảy vào (0..POP_IN_US) */
export function popAt(localUs: number): { scaleMul: number; alpha: number } {
  if (localUs >= POP_IN_US) return { scaleMul: 1, alpha: 1 }
  const p = Math.max(0, localUs / POP_IN_US)
  // vượt 115% rồi về 100%
  const s = p < 0.65 ? (p / 0.65) * 1.15 : 1.15 - 0.15 * ((p - 0.65) / 0.35)
  return { scaleMul: Math.max(0.01, s), alpha: Math.min(1, p / 0.25) }
}

const hasMotion = (c: VisualClip): boolean => Boolean(c.motion && (c.motion.type !== 'none' || c.motion.pop))

/** Trải chuyển động của một clip thành keyframe tuyệt đối (giữ nguyên bố cục/keyframe gốc của người dùng) */
export function motionKeyframes(c: VisualClip, ar: AspectRatio): Partial<Record<KeyframeProp, Keyframe[]>> {
  const m = c.motion
  if (!m) return {}
  const step = Math.round(1e6 / SAMPLES_PER_SEC)
  const times: number[] = []
  if (m.pop) for (let t = 0; t < Math.min(POP_IN_US, c.duration); t += 40_000) times.push(t)
  for (let t = m.pop ? POP_IN_US : 0; t < c.duration; t += step) times.push(t)
  times.push(c.duration)
  const out: Record<'x' | 'y' | 'scale' | 'rotation' | 'opacity', Keyframe[]> = { x: [], y: [], scale: [], rotation: [], opacity: [] }
  for (const t of [...new Set(times)].sort((a, b) => a - b)) {
    const base = animatedTransform(c, ar, t).transform
    const mo = motionAt(m.type, t / 1e6, m.amount ?? 1)
    const pop = m.pop ? popAt(t) : { scaleMul: 1, alpha: 1 }
    out.x.push({ t, v: base.x + mo.dx })
    out.y.push({ t, v: base.y + mo.dy })
    out.scale.push({ t, v: base.scale * mo.scaleMul * pop.scaleMul })
    out.rotation.push({ t, v: base.rotation + mo.rot })
    out.opacity.push({ t, v: base.opacity * pop.alpha })
  }
  // bỏ thuộc tính không đổi để chuỗi lọc khi xuất gọn hơn
  const res: Partial<Record<KeyframeProp, Keyframe[]>> = {}
  for (const [k, arr] of Object.entries(out) as [keyof typeof out, Keyframe[]][]) {
    if (arr.some((kf) => Math.abs(kf.v - arr[0].v) > 1e-6)) res[k] = arr
  }
  return res
}

/** Bản sao dự án đã trải mọi chuyển động thành keyframe (dùng cho vẽ khung & xuất video) */
export function expandMotions(p: Project): Project {
  if (!p.tracks.some((t) => t.clips.some((c) => (c.type === 'video' || c.type === 'image') && hasMotion(c)))) return p
  const ar = p.settings.aspectRatio
  return {
    ...p,
    tracks: p.tracks.map((t) => ({
      ...t,
      clips: t.clips.map((c) => {
        if ((c.type !== 'video' && c.type !== 'image') || !hasMotion(c)) return c
        const kf = motionKeyframes(c, ar)
        const { motion: _m, ...rest } = c
        return { ...rest, keyframes: { ...(c.keyframes ?? {}), ...kf } } as VisualClip
      }),
    })),
  }
}
