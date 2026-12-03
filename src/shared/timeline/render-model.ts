/**
 * Mô hình hiển thị DÙNG CHUNG cho Preview (canvas) và Export (FFmpeg) →
 * đảm bảo "thấy gì xuất nấy": cùng một công thức chuyển cảnh, keyframe, hoạt ảnh chữ, Ken Burns.
 */
import { resolveLayout } from '../aspect'
import type { AspectRatio, Clip, EffectClip, Project, TextClip, Track, Transform, TransitionType, VisualClip } from '../schema/project'
import { evalKeyframes } from './keyframes'
import { clipEnd } from './ops'
import {
  backOut,
  BLUR_MAX_SIGMA_1080,
  GLITCH_FREQ,
  GLITCH_JITTER,
  isMaskTransition,
  motionOf,
  SHAKE_AMP,
  SHAKE_WX,
  SHAKE_WY,
  ZOOM_IN_FROM,
  type MaskKind,
} from './transitions'

export { BLUR_MAX_SIGMA_1080, ZOOM_IN_FROM }

/** Hai clip coi là liền kề nếu cách nhau ≤ 2ms */
export const ADJACENT_TOLERANCE_US = 2000

export interface VisualSpan {
  clip: VisualClip
  track: Track
  /** Chỉ số track trong project.tracks (thứ tự vẽ dưới → trên) */
  trackIndex: number
  /** Bắt đầu hiển thị (µs) */
  showStart: number
  /** Kết thúc hiển thị (µs) — có thể dài hơn clip để làm nền cho chuyển cảnh của clip kế tiếp */
  showEnd: number
  inType: TransitionType
  /** Thời lượng chuyển cảnh vào (µs) */
  inDur: number
  /** Mờ dần ở cuối clip (µs) — dùng cho kiểu 'dip' */
  outFade: number
  /** Bị clip kế tiếp "đẩy" ra (push-*): hướng (× rộng, × cao) + thời lượng (µs), tính từ cuối clip */
  outPush?: { dx: number; dy: number; dur: number }
}

export const easeOutCubic = (p: number): number => 1 - Math.pow(1 - Math.min(1, Math.max(0, p)), 3)

export const isWipe = (t: TransitionType): t is 'wipe-left' | 'wipe-right' | 'wipe-up' | 'wipe-down' => t.startsWith('wipe-')
/** Các kiểu cần hình trước đó nằm bên dưới trong lúc chuyển (dip/loé/chớp/glitch/rung: hình mới hiện ngay, không cần) */
export const needsUnderlay = (t: TransitionType): boolean => t !== 'none' && !motionOf(t).noUnderlay
/** Các kiểu mờ dần alpha của hình mới */
export const fadesAlpha = (t: TransitionType): boolean => Boolean(motionOf(t).fade)
/** Lia nhanh: trượt nhanh hơn trượt thường */
export const whipEase = (p: number): number => Math.pow(1 - Math.min(1, Math.max(0, p)), 4)
/** Biên độ rung glitch tại thời điểm tuyệt đối t (µs) với cường độ g (0..1) */
export const glitchJitter = (tUs: number, g: number, width: number): number => width * GLITCH_JITTER * g * Math.sin((tUs / 1e6) * GLITCH_FREQ)
/** Rung lắc tại thời điểm tuyệt đối t (µs), cường độ g (0..1) → lệch (pixel) theo hai trục */
export const shakeOffset = (tUs: number, g: number, width: number, height: number): [number, number] => [
  width * SHAKE_AMP * g * Math.sin((tUs / 1e6) * SHAKE_WX),
  height * SHAKE_AMP * g * Math.cos((tUs / 1e6) * SHAKE_WY),
]
/** Hình CŨ bị đẩy ra: lệch (pixel) khi tiến độ đẩy là p */
export const pushOutOffset = (dx: number, dy: number, p: number, width: number, height: number): [number, number] => [
  width * dx * easeOutCubic(p),
  height * dy * easeOutCubic(p),
]

export function visualSpans(p: Project): VisualSpan[] {
  const spans: VisualSpan[] = []
  p.tracks.forEach((track, trackIndex) => {
    if (track.type !== 'video' || track.hidden) return
    const clips = track.clips
      .filter((c): c is VisualClip => c.enabled && (c.type === 'video' || c.type === 'image'))
      .sort((a, b) => a.start - b.start)
    clips.forEach((clip, i) => {
      const next = clips[i + 1]
      const nextAdjacent = next !== undefined && Math.abs(clipEnd(clip) - next.start) <= ADJACENT_TOLERANCE_US
      let showEnd = clipEnd(clip)
      let outFade = 0
      let outPush: VisualSpan['outPush']
      if (nextAdjacent && next.transitionIn && next.transitionIn.type !== 'none') {
        const nd = Math.min(next.transitionIn.duration, next.duration)
        if (next.transitionIn.type === 'dip') outFade = Math.min(Math.round(nd / 2), clip.duration)
        else if (needsUnderlay(next.transitionIn.type)) showEnd += nd
        const push = motionOf(next.transitionIn.type).push
        if (push && nd > 0) outPush = { dx: -push[0], dy: -push[1], dur: nd }
      }
      const t = clip.transitionIn
      let inType: TransitionType = t?.type ?? 'none'
      let inDur = t && t.type !== 'none' ? Math.min(t.duration, clip.duration) : 0
      if (inType === 'dip') inDur = Math.round(inDur / 2)
      if (inDur <= 0) inType = 'none'
      spans.push({ clip, track, trackIndex, showStart: clip.start, showEnd, inType, inDur, outFade, ...(outPush ? { outPush } : {}) })
    })
  })
  return spans
}

/** Transform tại thời điểm (bố cục theo tỉ lệ + keyframe) */
export function animatedTransform(c: VisualClip | TextClip, ar: AspectRatio, local: number): { fit: VisualClip['fit']; transform: Transform } {
  const fit = c.type === 'text' ? 'contain' : c.fit
  const lay = resolveLayout(ar, fit, c.transform, c.formatOverrides)
  const k = c.keyframes
  if (!k) return lay
  const tf = { ...lay.transform }
  tf.x = evalKeyframes(k.x, local, tf.x)
  tf.y = evalKeyframes(k.y, local, tf.y)
  tf.opacity = Math.max(0, Math.min(1, evalKeyframes(k.opacity, local, tf.opacity)))
  if (c.type !== 'text') {
    tf.scale = Math.max(0.01, evalKeyframes(k.scale, local, tf.scale))
    tf.rotation = evalKeyframes(k.rotation, local, tf.rotation)
  }
  return { fit: lay.fit, transform: tf }
}

export interface LayerState {
  /** Độ trong suốt tổng (đã nhân opacity) */
  alpha: number
  /** Lệch vị trí (pixel khung hình) do chuyển cảnh trượt */
  offsetX: number
  offsetY: number
  /** Tiến độ trong clip 0..1 (cho Ken Burns) */
  progress: number
  /** Thời điểm trong file nguồn (µs) — video */
  sourceTime: number
  fit: VisualClip['fit']
  /** Transform đã áp keyframe (chưa nhân scaleMul) */
  transform: Transform
  /** Hệ số phóng thêm do chuyển cảnh zoom-in */
  scaleMul: number
  /** Mặt nạ chuyển cảnh (toạ độ của lớp): p = phần đã lộ 0..1 */
  mask?: { kind: MaskKind; p: number }
  /** Độ nhoè (sigma, pixel theo cạnh ngắn 1080) */
  blur: number
  /** Nhoè chỉ theo chiều ngang (lia nhanh) */
  blurH?: boolean
  /** Góc xoay thêm do chuyển cảnh (độ) */
  rotationAdd: number
  /** Lớp màu phủ lên hình (0..1) — chuyển cảnh loé sáng/chớp */
  flash: number
  /** Màu lớp phủ (mặc định trắng) */
  flashColor?: string
  /** Cường độ nhiễu số (0..1) — lệch kênh màu + rung */
  glitch: number
}

export function spanStateAt(span: VisualSpan, t: number, width: number, height: number, ar: AspectRatio = width >= height ? '16:9' : '9:16'): LayerState | null {
  if (t < span.showStart || t >= span.showEnd) return null
  const c = span.clip
  const local = t - c.start
  const lay = animatedTransform(c, ar, Math.min(local, c.duration))
  let alpha = lay.transform.opacity
  let offsetX = 0
  let offsetY = 0
  let scaleMul = 1
  let blur = 0
  let blurH = false
  let rotationAdd = 0
  let flash = 0
  let flashColor: string | undefined
  let glitch = 0
  let mask: LayerState['mask']
  if (span.inDur > 0 && t < c.start + span.inDur) {
    const pr = Math.max(0, local / span.inDur)
    const e = 1 - easeOutCubic(pr)
    const m = motionOf(span.inType)
    if (m.fade) alpha *= pr
    if (isMaskTransition(span.inType)) mask = { kind: span.inType, p: pr }
    const mv = m.slide ?? m.push
    if (mv) {
      offsetX += width * mv[0] * e
      offsetY += height * mv[1] * e
    }
    if (m.whip) {
      const w = whipEase(pr)
      offsetX += width * m.whip[0] * w
      offsetY += height * m.whip[1] * w
    }
    if (m.scaleFrom !== undefined) scaleMul *= 1 - (1 - m.scaleFrom) * e
    if (m.popFrom !== undefined) scaleMul *= m.popFrom + (1 - m.popFrom) * backOut(pr)
    if (m.rotateFrom) rotationAdd = m.rotateFrom * e
    if (m.blur) {
      blur = m.blur.sigma * (1 - pr)
      blurH = m.blur.dir === 'h'
    }
    if (m.flash) {
      flash = 1 - pr
      flashColor = m.flash
    }
    if (m.glitch) {
      glitch = 1 - pr
      offsetX += glitchJitter(t, glitch, width)
    }
    if (m.shake) {
      const [sx, sy] = shakeOffset(t, e, width, height)
      offsetX += sx
      offsetY += sy
    }
  }
  if (span.outPush && t >= clipEnd(c)) {
    const [px, py] = pushOutOffset(span.outPush.dx, span.outPush.dy, (t - clipEnd(c)) / span.outPush.dur, width, height)
    offsetX += px
    offsetY += py
  }
  if (span.outFade > 0) {
    const end = clipEnd(c)
    if (t > end - span.outFade) alpha *= Math.max(0, (end - t) / span.outFade)
  }
  const progress = Math.min(1, Math.max(0, local / c.duration))
  const sourceTime = c.type === 'video' ? c.sourceIn + local * c.speed : 0
  return { alpha, offsetX, offsetY, progress, sourceTime, fit: lay.fit, transform: lay.transform, scaleMul, mask, blur, blurH, rotationAdd, flash, flashColor, glitch }
}

/** Biên độ trượt của hoạt ảnh chữ (tỉ lệ theo chiều cao khung) */
export const TEXT_SLIDE_RATIO = 0.04
/** Các hoạt ảnh chữ được "vẽ sẵn theo khung" (renderer xuất chuỗi ảnh) */
export const isFrameTextAnim = (t?: string): boolean => t === 'pop' || t === 'typewriter'

export function textNeedsSequence(c: TextClip): boolean {
  return (
    isFrameTextAnim(c.animationIn?.type) ||
    isFrameTextAnim(c.animationOut?.type) ||
    Boolean(c.style.highlight) ||
    Boolean(c.reveal) ||
    Boolean(c.style.strike?.animUs) ||
    Boolean(c.counter)
  )
}

/** Alpha/offset của lớp chữ (fade, trượt, keyframe x/y/opacity). Pop/đánh máy/karaoke nằm trong ảnh. */
export function textStateAt(clip: TextClip, t: number, height: number, width = 0): { alpha: number; offsetX: number; offsetY: number } | null {
  if (t < clip.start || t >= clipEnd(clip)) return null
  const local = t - clip.start
  const k = clip.keyframes
  let alpha = k?.opacity?.length ? Math.max(0, Math.min(1, evalKeyframes(k.opacity, local, 1))) : clip.transform.opacity
  const offsetX = k?.x?.length && width ? (evalKeyframes(k.x, local, clip.transform.x) - clip.transform.x) * width : 0
  let offsetY = k?.y?.length ? (evalKeyframes(k.y, local, clip.transform.y) - clip.transform.y) * height : 0
  const amp = height * TEXT_SLIDE_RATIO
  const ai = clip.animationIn
  if (ai && ai.type !== 'none' && !isFrameTextAnim(ai.type) && t < clip.start + ai.duration) {
    const pr = Math.min(1, local / Math.min(ai.duration, clip.duration))
    alpha *= pr
    const e = 1 - easeOutCubic(pr)
    if (ai.type === 'slide-up') offsetY += amp * e
    if (ai.type === 'slide-down') offsetY -= amp * e
  }
  const ao = clip.animationOut
  const end = clipEnd(clip)
  if (ao && ao.type !== 'none' && !isFrameTextAnim(ao.type) && t > end - ao.duration) {
    const q = Math.max(0, (end - t) / Math.min(ao.duration, clip.duration))
    alpha *= q
    const e = 1 - easeOutCubic(q)
    if (ao.type === 'slide-up') offsetY -= amp * e
    if (ao.type === 'slide-down') offsetY += amp * e
  }
  return { alpha, offsetX, offsetY }
}

export interface TextFrameParams {
  /** số ký tự hiện (đánh máy); undefined = tất cả */
  chars?: number
  /** tỉ lệ phóng (pop) */
  scale: number
  /** alpha nội bộ ảnh (pop) */
  alpha: number
  /** chỉ số từ đang đọc (karaoke); -1 = chưa tới từ nào */
  activeWord?: number
  /** hiện dần: số đơn vị (từ/dòng/mục) đã hiện; undefined = tất cả */
  revealCount?: number
  /** gạch ngang chạy dần: tiến độ 0..1; undefined = gạch đủ (nếu có gạch) */
  strikeP?: number
  /** bộ đếm số: chữ hiển thị tại thời điểm này (đã chèn số); undefined = số cuối */
  counterText?: string
}

const POP_OVERSHOOT = 1.08
/** Biên an toàn của khung chữ khi pop phóng quá cỡ */
export const POP_MARGIN = POP_OVERSHOOT

function popCurve(p: number): number {
  // 0.6 → 1.08 → 1.0 (back-out)
  const c = Math.min(1, Math.max(0, p))
  if (c < 0.7) return 0.6 + (POP_OVERSHOOT - 0.6) * easeOutCubic(c / 0.7)
  return POP_OVERSHOOT - (POP_OVERSHOOT - 1) * ((c - 0.7) / 0.3)
}

/** Mốc từ (µs từ đầu clip) — dùng words của clip, nếu thiếu thì chia theo số ký tự */
export function wordTimes(clip: TextClip, words: string[]): { start: number; end: number }[] {
  if (clip.words && clip.words.length === words.length) return clip.words.map((w) => ({ start: w.start, end: w.end }))
  const total = words.reduce((a, w) => a + w.length + 1, 0)
  const lead = Math.min(clip.animationIn?.duration ?? 0, clip.duration * 0.2)
  const span = Math.max(1, clip.duration - lead)
  let acc = lead
  return words.map((w) => {
    const d = (span * (w.length + 1)) / Math.max(1, total)
    const r = { start: Math.round(acc), end: Math.round(acc + d) }
    acc += d
    return r
  })
}

// ───────── v1.3: chữ đồ hoạ — hiện dần, gạch ngang chạy, bộ đếm số ─────────

/** Hiện dần không có mốc từ: các đơn vị rải đều trong 70% đầu clip (đơn vị đầu hiện ngay) */
export const REVEAL_SPAN = 0.7
/** Bộ đếm TĂNG chạy chậm dần, tới số cuối ở 85% clip rồi giữ; đếm LÙI chạy đều theo thời gian thật */
export const COUNTER_UP_SPAN = 0.85

const groupDigits = (s: string): string => s.replace(/\B(?=(\d{3})+(?!\d))/g, '.')
const pad2 = (n: number): string => String(Math.floor(n)).padStart(2, '0')

/** Định dạng tiền Việt: 'full' = 1.590.000đ · 'k' = 1.590K (lẻ 1 chữ số thập phân: 1,5K) */
export function formatVnd(n: number, style: 'full' | 'k' = 'full'): string {
  const neg = n < 0 ? '-' : ''
  const a = Math.abs(n)
  if (style === 'k') {
    const r = Math.round(a / 100) / 10
    const int = Math.trunc(r)
    const dec = Math.round((r - int) * 10)
    return `${neg}${groupDigits(String(int))}${dec ? `,${dec}` : ''}K`
  }
  return `${neg}${groupDigits(String(Math.round(a)))}đ`
}

export type CounterFormat = NonNullable<TextClip['counter']>['format']

/** Chuỗi số của bộ đếm theo định dạng */
export function formatCounter(v: number, format: CounterFormat): string {
  const r = Math.round(v)
  switch (format) {
    case 'vnd':
      return formatVnd(r, 'full')
    case 'k':
      return formatVnd(Math.round(v / 1000) * 1000, 'k')
    case 'mm:ss': {
      const s = Math.max(0, r)
      return `${pad2(s / 60)}:${pad2(s % 60)}`
    }
    case 'hh:mm:ss': {
      const s = Math.max(0, r)
      return `${pad2(s / 3600)}:${pad2((s % 3600) / 60)}:${pad2(s % 60)}`
    }
    case 'days':
      return String(Math.max(0, r))
    default:
      return `${r < 0 ? '-' : ''}${groupDigits(String(Math.abs(r)))}`
  }
}

/** Giá trị bộ đếm tại thời điểm local (µs từ đầu clip) */
export function counterValueAt(clip: TextClip, local: number): number {
  const c = clip.counter
  if (!c) return 0
  const d = Math.max(1, clip.duration)
  const p = c.to >= c.from ? easeOutCubic(local / (d * COUNTER_UP_SPAN)) : Math.min(1, Math.max(0, local / d))
  return c.from + (c.to - c.from) * p
}

/** Chữ hiển thị của bộ đếm: thay {n} trong chữ; không có {n} thì số là toàn bộ chữ (ngày: "3 ngày") */
export function counterDisplay(clip: TextClip, value: number): string {
  const c = clip.counter
  if (!c) return clip.text
  const n = formatCounter(value, c.format)
  if (clip.text.includes('{n}')) return clip.text.split('{n}').join(n)
  return c.format === 'days' ? `${n} ngày` : n
}

/** Chuỗi RỘNG NHẤT của bộ đếm (mọi chữ số → 8) — dùng để giữ khung chữ cố định khi số chạy */
export function counterLayoutText(clip: TextClip): string {
  const c = clip.counter
  if (!c) return clip.text
  const a = counterDisplay(clip, c.from)
  const b = counterDisplay(clip, c.to)
  const digits = (s: string): number => (s.match(/\d/g) ?? []).length
  const wide = digits(a) > digits(b) || (digits(a) === digits(b) && a.length >= b.length) ? a : b
  return wide.replace(/\d/g, '8')
}

/** Số mục (mỗi dòng của chữ gốc là một mục) */
export const textItemCount = (text: string): number => text.split('\n').length

/** Số đơn vị đã hiện tại thời điểm local; `units` = tổng số đơn vị (từ/dòng/mục) */
export function revealCountAt(clip: TextClip, local: number, units: number): number {
  if (!clip.reveal || units <= 0) return units
  if (clip.reveal.unit === 'word' && clip.words && clip.words.length === units) {
    let n = 0
    for (const w of clip.words) if (local >= w.start) n++
    return n
  }
  const span = Math.max(1, clip.duration * REVEAL_SPAN)
  return Math.min(units, Math.floor((Math.max(0, local) / span) * units) + 1)
}

/** Tham số vẽ chữ tại thời điểm local (µs từ đầu clip). `units`: số dòng (sau khi xuống dòng) & số mục của bố cục */
export function textFrameParams(clip: TextClip, local: number, totalChars: number, words: string[], units?: { lines: number; items: number }): TextFrameParams {
  const out: TextFrameParams = { scale: 1, alpha: 1 }
  const d = clip.duration
  const ai = clip.animationIn
  const ao = clip.animationOut
  if (ai && isFrameTextAnim(ai.type)) {
    const dur = Math.min(ai.duration, d)
    if (local < dur) {
      const p = local / dur
      if (ai.type === 'pop') {
        out.scale = popCurve(p)
        out.alpha = Math.min(1, p * 2.5)
      } else out.chars = Math.floor(totalChars * p)
    }
  }
  if (ao && isFrameTextAnim(ao.type)) {
    const dur = Math.min(ao.duration, d)
    if (local > d - dur) {
      const q = Math.max(0, (d - local) / dur)
      if (ao.type === 'pop') {
        out.scale = 0.6 + 0.4 * easeOutCubic(q)
        out.alpha = Math.min(out.alpha, Math.min(1, q * 2.5))
      } else out.chars = Math.min(out.chars ?? totalChars, Math.ceil(totalChars * q))
    }
  }
  if (clip.style.highlight && words.length) {
    const times = wordTimes(clip, words)
    let idx = -1
    for (let i = 0; i < times.length; i++) if (local >= times[i].start) idx = i
    out.activeWord = idx
  }
  if (clip.reveal) {
    const u = clip.reveal.unit
    const items = units?.items ?? textItemCount(clip.text)
    const n = u === 'word' ? (words.length || clip.text.split(/\s+/).filter(Boolean).length) : u === 'line' ? (units?.lines ?? items) : items
    out.revealCount = revealCountAt(clip, local, n)
  }
  const strike = clip.style.strike
  if (strike?.animUs && strike.animUs > 0) out.strikeP = easeOutCubic(local / strike.animUs)
  if (clip.counter) out.counterText = counterDisplay(clip, counterValueAt(clip, local))
  return out
}

export const textParamsKey = (p: TextFrameParams): string =>
  `${p.chars ?? 'a'}|${Math.round(p.scale * 100)}|${Math.round(p.alpha * 40)}|${p.activeWord ?? 'n'}|${p.revealCount ?? 'r'}|${p.strikeP === undefined ? 's' : Math.round(p.strikeP * 100)}|${p.counterText ?? ''}`

export function textClipsAt(p: Project, t: number): { clip: TextClip; trackIndex: number }[] {
  const out: { clip: TextClip; trackIndex: number }[] = []
  p.tracks.forEach((track, trackIndex) => {
    if (track.type !== 'text' || track.hidden) return
    for (const c of track.clips) if (c.type === 'text' && c.enabled && c.start <= t && clipEnd(c) > t) out.push({ clip: c, trackIndex })
  })
  return out
}

export function effectClipsAt(p: Project, t: number): { clip: EffectClip; trackIndex: number }[] {
  const out: { clip: EffectClip; trackIndex: number }[] = []
  p.tracks.forEach((track, trackIndex) => {
    if (track.type !== 'effect' || track.hidden) return
    for (const c of track.clips) if (c.type === 'effect' && c.enabled && c.start <= t && clipEnd(c) > t) out.push({ clip: c, trackIndex })
  })
  return out
}

/** Chuỗi CSS filter cho canvas (preview) của hiệu ứng làm mờ/đen trắng/sepia */
export function cssFilterFor(clip: Clip | EffectClip): string {
  if (clip.type === 'effect') {
    const i = clip.intensity
    switch (clip.effect) {
      case 'grayscale':
        return `grayscale(${i})`
      case 'sepia':
        return `sepia(${i})`
      case 'blur':
        return `blur(${Math.round(2 + 14 * i)}px)`
      default:
        return ''
    }
  }
  // màu của clip: xem colorFilter() (renderer) / ffmpegColorFilters() (export) — cùng công thức @shared/color
  return ''
}

/** Âm lượng của clip tại thời điểm (đường cong keyframe 'volume') */
export function volumeAt(c: Clip, local: number): number {
  if (c.type !== 'audio' && c.type !== 'video') return 0
  return evalKeyframes(c.keyframes?.volume, local, c.volume)
}
