/**
 * KEYFRAME — nội suy giá trị theo thời gian (dùng chung Preview & Export).
 * t của keyframe tính từ ĐẦU CLIP (µs). Trước keyframe đầu = giá trị đầu, sau keyframe cuối = giá trị cuối.
 * ease 'ease' = smoothstep (3p² − 2p³) cho đoạn bắt đầu tại keyframe đó.
 */
import type { Clip, Keyframe, KeyframeProp, Keyframes } from '../schema/project'

export const ease = (p: number, kind: Keyframe['ease']): number => {
  const c = p < 0 ? 0 : p > 1 ? 1 : p
  return kind === 'ease' ? c * c * (3 - 2 * c) : c
}

export function evalKeyframes(kfs: Keyframe[] | undefined, t: number, fallback: number): number {
  if (!kfs || !kfs.length) return fallback
  if (t <= kfs[0].t) return kfs[0].v
  for (let i = 0; i + 1 < kfs.length; i++) {
    const a = kfs[i]
    const b = kfs[i + 1]
    if (t <= b.t) {
      if (b.t === a.t) return b.v
      return a.v + (b.v - a.v) * ease((t - a.t) / (b.t - a.t), a.ease)
    }
  }
  return kfs[kfs.length - 1].v
}

export const hasKeyframes = (k: Keyframes | undefined, prop: KeyframeProp): boolean => Boolean(k?.[prop]?.length)

export function clipKeyframes(c: Clip): Keyframes | undefined {
  return c.type === 'effect' ? undefined : c.keyframes
}

const num = (x: number): string => {
  const v = Number(x.toFixed(6))
  return Object.is(v, -0) ? '0' : String(v)
}

/**
 * Biểu thức FFmpeg (eval từng khung) tương đương evalKeyframes.
 * @param tSec biểu thức thời gian tính bằng GIÂY kể từ đầu clip, vd "(t+0.5)"
 * @param map biến đổi giá trị (vd nhân với chiều rộng khung hình)
 */
export function keyframeExpr(kfs: Keyframe[], tSec: string, map: (v: number) => number = (v) => v): string {
  if (!kfs.length) return '0'
  const T = tSec
  const pts = kfs.map((k) => ({ t: k.t / 1e6, v: map(k.v), ease: k.ease }))
  let expr = num(pts[pts.length - 1].v)
  for (let i = pts.length - 2; i >= 0; i--) {
    const a = pts[i]
    const b = pts[i + 1]
    const d = b.t - a.t
    const p = d > 0 ? `clip((${T}-${num(a.t)})/${num(d)},0,1)` : '1'
    const e = a.ease === 'ease' ? `(${p})*(${p})*(3-2*(${p}))` : p
    const seg = `${num(a.v)}+${num(b.v - a.v)}*${e}`
    expr = `if(lt(${T},${num(b.t)}),${seg},${expr})`
  }
  return `if(lt(${T},${num(pts[0].t)}),${num(pts[0].v)},${expr})`
}

// ───────── Thao tác (thay đổi trực tiếp, chạy được trong Immer) ─────────

const sortKf = (a: Keyframe, b: Keyframe): number => a.t - b.t

/** Thêm/cập nhật keyframe tại thời điểm (dung sai tol µs) */
export function setKeyframe(c: Clip, prop: KeyframeProp, t: number, v: number, tol = 20_000): void {
  if (c.type === 'effect') return
  const k = (c.keyframes = c.keyframes ?? {})
  const list = (k[prop] = k[prop] ?? [])
  const tt = Math.max(0, Math.min(c.duration, Math.round(t)))
  const ex = list.find((x) => Math.abs(x.t - tt) <= tol)
  if (ex) ex.v = v
  else list.push({ t: tt, v })
  list.sort(sortKf)
}

export function removeKeyframe(c: Clip, prop: KeyframeProp, t: number, tol = 20_000): void {
  if (c.type === 'effect' || !c.keyframes?.[prop]) return
  c.keyframes[prop] = c.keyframes[prop]!.filter((x) => Math.abs(x.t - t) > tol)
  if (!c.keyframes[prop]!.length) delete c.keyframes[prop]
  if (!Object.keys(c.keyframes).length) delete c.keyframes
}

export function keyframeAt(c: Clip, prop: KeyframeProp, t: number, tol = 20_000): Keyframe | undefined {
  return clipKeyframes(c)?.[prop]?.find((x) => Math.abs(x.t - t) <= tol)
}

/** Mọi mốc keyframe của clip (đã gộp, tăng dần) */
export function keyframeTimes(c: Clip): number[] {
  const k = clipKeyframes(c)
  if (!k) return []
  return [...new Set(Object.values(k).flatMap((l) => (l ?? []).map((x) => x.t)))].sort((a, b) => a - b)
}

/** Dời toàn bộ keyframe (khi cắt đầu clip) & bỏ phần ngoài [0, duration] */
export function shiftKeyframes(k: Keyframes | undefined, delta: number, duration: number): Keyframes | undefined {
  if (!k) return k
  const out: Keyframes = {}
  for (const [prop, list] of Object.entries(k) as [KeyframeProp, Keyframe[]][]) {
    if (!list?.length) continue
    const moved = list.map((x) => ({ ...x, t: x.t + delta }))
    const inside = moved.filter((x) => x.t >= 0 && x.t <= duration)
    // giữ giá trị tại mép bằng keyframe biên
    const v0 = evalKeyframes(moved, 0, list[0].v)
    const v1 = evalKeyframes(moved, duration, list[list.length - 1].v)
    if (!inside.some((x) => x.t === 0) && moved[0].t < 0) inside.unshift({ t: 0, v: v0 })
    if (!inside.some((x) => x.t === duration) && moved[moved.length - 1].t > duration) inside.push({ t: duration, v: v1 })
    if (inside.length) out[prop] = inside.sort(sortKf)
  }
  return Object.keys(out).length ? out : undefined
}

/** Co giãn thời gian keyframe khi clip bị co/giãn (reflow theo voice) */
export function scaleKeyframes(k: Keyframes | undefined, factor: number): void {
  if (!k || factor === 1) return
  for (const list of Object.values(k)) for (const x of list ?? []) x.t = Math.round(x.t * factor)
}
