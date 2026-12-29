/**
 * MONTAGE (chỉ nhạc + video) — phần lập kế hoạch THUẦN (không I/O, dễ kiểm thử):
 *   - khoảnh khắc đáng giá trong clip (Claude chỉ ra khung hình, hoặc tự dò theo chuyển động)
 *   - tinh chỉnh đúng GIÂY có hành động bằng đường cong chuyển động (vd lúc thả đồ ăn vào nồi)
 *   - chọn bớt/thêm cho vừa thời lượng, xếp điểm cắt theo nhịp nhạc
 */
import type { MotionAnalysis } from '../media/analyze'
import { calmIn, cameraSpans, steadiness } from '../media/camera'

export interface Highlight {
  /** giây trong file nguồn */
  from: number
  to: number
  what: string
  /** 1..5 */
  importance: number
  kind: string
}

export interface MontageClip {
  /** chỉ số asset trong danh sách hình/video */
  index: number
  kind: 'video' | 'image'
  /** giây (ảnh: 0) */
  duration: number
  subject: string
  unusable: boolean
  highlights: Highlight[]
  motion?: MotionAnalysis | null
}

export interface Pick {
  clip: number
  highlight: number
}

export interface Slot extends Pick {
  /** giây trên timeline */
  start: number
  dur: number
  /** giây trong file nguồn */
  sourceIn: number
}

const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v))

/** Khoảng thời gian (giây) của các khung lưới: khung k (1 = đầu) lấy ở giây (k-1)·Δ */
export function framesToRange(fromFrame: number, toFrame: number, delta: number, dur: number): [number, number] {
  const a = Math.max(1, Math.min(fromFrame, toFrame))
  const b = Math.max(a, Math.max(fromFrame, toFrame))
  const from = clamp((a - 1) * delta - delta * 0.5, 0, dur)
  const to = clamp((b - 1) * delta + delta * 0.5, from, dur)
  return [from, to]
}

/** Lưới khung hình cho Claude xem: Δ giây giữa 2 khung, tối đa 24 khung */
export function gridFor(durSec: number, max = 24): { delta: number; frames: number; cols: number; rows: number } {
  const delta = Math.max(0.5, durSec / max)
  const frames = Math.max(1, Math.min(max, Math.floor(durSec / delta + 1e-6) || 1))
  const cols = Math.min(6, frames)
  return { delta, frames, cols, rows: Math.ceil(frames / cols) }
}

/** chuyển động đã chuẩn hoá 0..1 (chia cho phân vị 90 của chính clip) + chất lượng hình (sáng/màu) */
function curves(m: MotionAnalysis): { motion: number[]; quality: number[] } {
  const sorted = [...m.motion].sort((a, b) => a - b)
  const p90 = Math.max(1, sorted[Math.floor(sorted.length * 0.9)] ?? 1)
  // (0.18) máy rung cũng làm hình đổi nhiều: phần đó không phải hành động, đừng cộng điểm
  const curve = m.camera ? steadiness(m.camera) : undefined
  const calm = m.motion.map((_, i) => (m.camera ? calmIn(m.camera, i * m.step, (i + 1) * m.step, curve).calm : 1))
  const motion = m.motion.map((v, i) => Math.min(1.2, v / p90) * (0.25 + 0.75 * calm[i]))
  const quality = m.luma.map((y, i) => {
    const bright = y < 30 ? 0.1 : y < 50 ? 0.5 : y > 240 ? 0.5 : 1
    return bright * (0.6 + 0.4 * Math.min(1, (m.sat[i] ?? 30) / 60)) * (0.3 + 0.7 * (calm[i] ?? 1))
  })
  return { motion, quality }
}

/** làm mượt trung bình trượt bán kính r mẫu */
function smooth(v: number[], r: number): number[] {
  return v.map((_, i) => {
    let s = 0
    let n = 0
    for (let k = Math.max(0, i - r); k <= Math.min(v.length - 1, i + r); k++) {
      s += v[k]
      n++
    }
    return n ? s / n : 0
  })
}

/** Giây có chuyển động mạnh nhất trong [a, b] (null nếu không có dữ liệu) */
export function motionPeak(m: MotionAnalysis | null | undefined, a: number, b: number): number | null {
  if (!m || !m.motion.length) return null
  const { motion, quality } = curves(m)
  const sm = smooth(motion.map((x, i) => x * (0.4 + 0.6 * quality[i])), 1)
  const i0 = Math.max(0, Math.floor(a / m.step))
  const i1 = Math.min(sm.length - 1, Math.ceil(b / m.step))
  if (i1 < i0) return null
  let best = i0
  for (let i = i0; i <= i1; i++) if (sm[i] > sm[best]) best = i
  return best * m.step + m.step / 2
}

/**
 * Chọn điểm vào (giây) cho đoạn dài `len` trong khoảnh khắc [a, b]:
 *  - khoảnh khắc ngắn hơn đoạn → canh quanh giây có hành động (35% trước, 65% sau để thấy trọn hành động)
 *  - khoảnh khắc dài hơn → trượt cửa sổ trong [a, b] lấy chỗ nhiều hành động + hình đẹp, tránh vắt qua điểm cắt
 *  - (0.18) đo được máy quay → chọn chỗ máy ÊM trước, xem `calmWindow`; `slack` = được dời ra ngoài khoảnh khắc mấy giây
 */
export function windowIn(m: MotionAnalysis | null | undefined, a: number, b: number, len: number, clipDur: number, slack = 0.6): number {
  const maxStart = Math.max(0, clipDur - len)
  if (m?.camera?.shake.length && m.motion.length) return calmWindow(m, a, b, len, clipDur, slack)
  if (b - a <= len + 1e-6 || !m || !m.motion.length) {
    const peak = motionPeak(m, a, b) ?? (a + b) / 2
    return clamp(peak - len * 0.35, 0, maxStart)
  }
  const { motion, quality } = curves(m)
  const n = Math.max(1, Math.round(len / m.step))
  let best = a
  let bestScore = -Infinity
  for (let s0 = a; s0 <= Math.min(b - len, maxStart) + 1e-6; s0 += m.step) {
    const i = Math.floor(s0 / m.step)
    let sum = 0
    for (let k = i; k < Math.min(motion.length, i + n); k++) sum += 0.6 * Math.min(1, motion[k]) + 0.4 * quality[k]
    let score = sum / n
    score -= 0.4 * m.cuts.filter((c) => c > s0 + 0.2 && c < s0 + len - 0.2).length
    if (score > bestScore + 1e-9) {
      bestScore = score
      best = s0
    }
  }
  return clamp(best, 0, maxStart)
}

/**
 * (0.18) ĐOẠN ĐẸP dài `len` quanh khoảnh khắc [a, b], khi đã đo máy quay. Chấm từng chỗ bắt đầu (cách nhau 0,1 giây):
 *  - máy êm nặng điểm nhất, dính khúc rung thì trừ mạnh; được dời ra ngoài khoảnh khắc tới `slack` giây để né chỗ rung;
 *  - vẫn phải ôm được khoảnh khắc, có hành động, và lúc hành động rơi vào khoảng một phần ba đầu đoạn;
 *  - đang lia hay đẩy máy êm một hướng thì cộng: cảnh có chuyển động sống hơn cảnh đứng;
 *  - tránh sát hai đầu clip (lúc bấm quay, bấm dừng) và không vắt qua điểm cắt.
 */
function calmWindow(m: MotionAnalysis, a: number, b: number, len: number, clipDur: number, slack: number): number {
  const cam = m.camera!
  const maxStart = Math.max(0, clipDur - len)
  const curve = steadiness(cam)
  const { motion, quality } = curves(m)
  const peak = motionPeak(m, a, b) ?? (a + b) / 2
  // hành động nổi hẳn lên thì mới canh theo nó; hình đều đều thì lúc nào cũng như nhau
  const here = motion.slice(Math.floor(a / m.step), Math.max(Math.floor(a / m.step) + 1, Math.ceil(b / m.step)))
  const high = Math.max(...here, 1e-6)
  const stands = clamp(1 - here.reduce((x, y) => x + y, 0) / here.length / high, 0, 1)
  const moves = cameraSpans(cam).filter((s) => s.kind === 'pan' || s.kind === 'push' || s.kind === 'pull')
  const lo = clamp(Math.min(a, b - len) - slack, 0, maxStart)
  const hi = clamp(Math.max(a, b - len) + slack, lo, maxStart)
  let best = lo
  let top = -Infinity
  for (let k = 0; ; k++) {
    const s0 = Math.min(hi, lo + k * 0.1)
    const s1 = s0 + len
    let act = 0
    let n = 0
    for (let i = Math.floor(s0 / m.step); i < Math.min(motion.length, Math.ceil(s1 / m.step)); i++) {
      act += 0.6 * Math.min(1, motion[i]) + 0.4 * quality[i]
      n++
    }
    const { calm, shaky } = calmIn(cam, s0, s1, curve)
    const cover = Math.max(0, Math.min(s1, b) - Math.max(s0, a)) / Math.max(0.1, Math.min(len, b - a))
    const move = moves.reduce((x, s) => Math.max(x, Math.min(s1, s.to) - Math.max(s0, s.from)), 0) / len
    const score =
      0.5 * (n ? act / n : 0) +
      0.8 * calm -
      1.2 * shaky +
      0.6 * Math.min(1, cover) +
      0.15 * Math.max(0, move) -
      0.3 * stands * Math.min(1, Math.abs((peak - s0) / len - 0.35)) -
      0.4 * m.cuts.filter((c) => c > s0 + 0.2 && c < s1 - 0.2).length -
      (maxStart > 0.3 ? (s0 < 0.2 ? 0.08 : 0) + (s1 > clipDur - 0.25 ? 0.12 : 0) : 0)
    if (score > top + 1e-9) {
      top = score
      best = s0
    }
    if (s0 >= hi - 1e-9) break
  }
  return best
}

/** tên chung của khoảnh khắc dò theo chuyển động, chưa ai xem trong đó có gì */
export const MOVING = 'đoạn có chuyển động'
/** Không có Claude: dò khoảnh khắc theo đỉnh chuyển động + chất lượng hình (mỗi ~6 giây tối đa 1, tối đa 4) */
export function heuristicHighlights(m: MotionAnalysis, maxN?: number): Highlight[] {
  if (!m.motion.length) return []
  const { motion, quality } = curves(m)
  const interest = smooth(motion.map((x, i) => (0.55 * Math.min(1, x) + 0.45 * quality[i]) * (quality[i] < 0.2 ? 0.2 : 1)), 2)
  const want = maxN ?? Math.max(1, Math.min(4, Math.round(m.duration / 6)))
  const gap = Math.max(2.5, m.duration / (want * 2))
  const order = interest.map((v, i) => [v, i] as const).sort((x, y) => y[0] - x[0])
  const peaks: { t: number; v: number }[] = []
  for (const [v, i] of order) {
    const t = i * m.step + m.step / 2
    if (peaks.some((p) => Math.abs(p.t - t) < gap)) continue
    peaks.push({ t, v })
    if (peaks.length >= want) break
  }
  const top = peaks[0]?.v ?? 1
  return peaks
    .sort((x, y) => x.t - y.t)
    .map((p) => ({
      from: clamp(p.t - 0.9, 0, m.duration),
      to: clamp(p.t + 0.9, 0, m.duration),
      what: MOVING,
      importance: Math.max(1, Math.min(5, Math.round(1 + 4 * (p.v / Math.max(1e-6, top)) * Math.min(1, top * 1.4)))),
      kind: 'action',
    }))
}

/** Độ dài mong muốn của một khoảnh khắc trên timeline (giây) */
export function desiredLen(h: Highlight, avgShot: number, minShot: number, maxShot: number): number {
  const base = avgShot * (0.7 + 0.15 * (h.importance - 1))
  const natural = h.to - h.from + 0.5
  return clamp(Math.min(base, natural), minShot, maxShot)
}

/**
 * Giữ thứ tự kể chuyện, bỏ bớt khoảnh khắc ít quan trọng khi dư nhiều thời lượng; thiếu thì thêm `extras`.
 * Trả về danh sách pick cùng độ dài dự kiến.
 */
export function fitPicks(picks: (Pick & { len: number; importance: number })[], extras: (Pick & { len: number; importance: number })[], target: number): (Pick & { len: number })[] {
  const list = [...picks]
  const total = (): number => list.reduce((s, p) => s + p.len, 0)
  // dư ít → layoutOnBeats rút ngắn đều các đoạn; dư nhiều (>30%) mới bỏ khoảnh khắc
  while (total() > target * 1.3 && list.length > 2) {
    // bỏ khoảnh khắc ít quan trọng nhất (cùng mức → bỏ cái sau)
    let worst = 0
    for (let i = 1; i < list.length; i++) if (list[i].importance < list[worst].importance || (list[i].importance === list[worst].importance && i > worst)) worst = i
    list.splice(worst, 1)
  }
  for (const e of extras) {
    if (total() >= target * 0.95) break
    list.push(e)
  }
  return list.map(({ clip, highlight, len }) => ({ clip, highlight, len }))
}

/**
 * Xếp các đoạn liền nhau từ 0 tới T, điểm cắt bám nhịp nhạc gần nhất (trong ±35% độ dài đoạn).
 * Thiếu → kéo dài đều các đoạn (tối đa maxStretch lần); vẫn thiếu → kết thúc sớm (T rút lại).
 */
export function layoutOnBeats(lens: number[], beats: number[], T: number, minShot: number, maxStretch = 1.6): { start: number; dur: number }[] {
  if (!lens.length) return []
  const sum = lens.reduce((a, b) => a + b, 0)
  const k = sum < T ? Math.min(maxStretch, T / sum) : T / sum
  const scaled = lens.map((l) => Math.max(minShot, l * k))
  const end = Math.min(T, scaled.reduce((a, b) => a + b, 0))
  const out: { start: number; dur: number }[] = []
  let t = 0
  for (let i = 0; i < scaled.length; i++) {
    const last = i === scaled.length - 1
    let e = last ? end : t + scaled[i]
    if (!last && beats.length) {
      const tol = scaled[i] * 0.35
      let best: number | null = null
      for (const b of beats) {
        if (b < t + minShot - 1e-6 || Math.abs(b - e) > tol) continue
        if (best === null || Math.abs(b - e) < Math.abs(best - e)) best = b
      }
      if (best !== null) e = best
    }
    // chừa chỗ cho các đoạn sau
    const remain = scaled.length - 1 - i
    e = Math.min(e, end - remain * minShot)
    if (e - t < minShot * 0.5) break
    out.push({ start: t, dur: e - t })
    t = e
    if (t >= end - 1e-6) break
  }
  return out
}

/** Điểm kết thúc video: nhịp gần `target` nhất, ưu tiên đầu ô nhịp (mỗi 4 nhịp) để nhạc dừng tròn câu */
export function phraseEnd(beats: number[], target: number, musicDur: number): number {
  const T = Math.min(target, musicDur)
  if (beats.length < 8) return T
  let best = T
  let bestCost = Infinity
  for (const [i, b] of beats.entries()) {
    if (b > musicDur || b < T * 0.8 || b > T * 1.08) continue
    const cost = Math.abs(b - T) / T + (i % 4 === 0 ? 0 : 0.05)
    if (cost < bestCost) {
      bestCost = cost
      best = b
    }
  }
  return best
}
