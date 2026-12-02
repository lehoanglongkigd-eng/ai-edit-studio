/**
 * Mô hình hiển thị DÙNG CHUNG cho Preview (canvas) và Export (FFmpeg) →
 * đảm bảo "thấy gì xuất nấy": cùng một công thức chuyển cảnh, keyframe, hoạt ảnh chữ, Ken Burns.
 */
import { resolveLayout } from '../aspect'
import type { AspectRatio, Clip, EffectClip, Project, TextClip, Track, Transform, TransitionType, VisualClip } from '../schema/project'
import { evalKeyframes } from './keyframes'
import { clipEnd } from './ops'
import {
  GLITCH_FREQ,
  GLITCH_JITTER,
  isMaskTransition,
  SPIN_DEG,
  SPIN_SCALE_FROM,
  WHIP_BLUR_1080,
  ZOOM_OUT_FROM,
  type MaskKind,
} from './transitions'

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
}

export const easeOutCubic = (p: number): number => 1 - Math.pow(1 - Math.min(1, Math.max(0, p)), 3)

/** Tham số các kiểu chuyển cảnh (dùng chung Preview/Export) */
export const ZOOM_IN_FROM = 1.2
export const BLUR_MAX_SIGMA_1080 = 24

export const isWipe = (t: TransitionType): t is 'wipe-left' | 'wipe-right' | 'wipe-up' | 'wipe-down' => t.startsWith('wipe-')
/** Các kiểu cần hình trước đó nằm bên dưới trong lúc chuyển (dip/flash/glitch: hình mới hiện ngay, không cần) */
const needsUnderlay = (t: TransitionType): boolean => t !== 'none' && t !== 'dip' && t !== 'flash' && t !== 'glitch'
/** Các kiểu mờ dần alpha của hình mới */
export const fadesAlpha = (t: TransitionType): boolean =>
  t === 'fade' || t === 'dip' || t === 'zoom-in' || t === 'zoom-out' || t === 'spin' || t === 'blur'
/** Lia nhanh: trượt nhanh hơn trượt thường */
export const whipEase = (p: number): number => Math.pow(1 - Math.min(1, Math.max(0, p)), 4)
/** Biên độ rung glitch tại thời điểm tuyệt đối t (µs) với cường độ g (0..1) */
export const glitchJitter = (tUs: number, g: number, width: number): number => width * GLITCH_JITTER * g * Math.sin((tUs / 1e6) * GLITCH_FREQ)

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
      if (nextAdjacent && next.transitionIn && next.transitionIn.type !== 'none') {
        const nd = Math.min(next.transitionIn.duration, next.duration)
        if (next.transitionIn.type === 'dip') outFade = Math.min(Math.round(nd / 2), clip.duration)
        else if (needsUnderlay(next.transitionIn.type)) showEnd += nd
      }
      const t = clip.transitionIn
      let inType: TransitionType = t?.type ?? 'none'
      let inDur = t && t.type !== 'none' ? Math.min(t.duration, clip.duration) : 0
      if (inType === 'dip') inDur = Math.round(inDur / 2)
      if (inDur <= 0) inType = 'none'
      spans.push({ clip, track, trackIndex, showStart: clip.start, showEnd, inType, inDur, outFade })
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
  /** Lớp trắng phủ lên hình (0..1) — chuyển cảnh loé sáng */
  flash: number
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
  let glitch = 0
  let mask: LayerState['mask']
  if (span.inDur > 0 && t < c.start + span.inDur) {
    const pr = Math.max(0, local / span.inDur)
    const e = 1 - easeOutCubic(pr)
    if (fadesAlpha(span.inType)) alpha *= pr
    if (isMaskTransition(span.inType)) mask = { kind: span.inType, p: pr }
    switch (span.inType) {
      case 'zoom-out':
        scaleMul = 1 - (1 - ZOOM_OUT_FROM) * e
        break
      case 'spin':
        scaleMul = 1 - (1 - SPIN_SCALE_FROM) * e
        rotationAdd = SPIN_DEG * e
        break
      case 'whip-left':
      case 'whip-right': {
        const w = whipEase(pr)
        offsetX = (span.inType === 'whip-left' ? width : -width) * w
        blur = WHIP_BLUR_1080 * (1 - pr)
        blurH = true
        break
      }
      case 'flash':
        flash = 1 - pr
        break
      case 'glitch':
        glitch = 1 - pr
        offsetX = glitchJitter(t, glitch, width)
        break
      case 'slide-left':
        offsetX = width * e
        break
      case 'slide-right':
        offsetX = -width * e
        break
      case 'slide-up':
        offsetY = height * e
        break
      case 'slide-down':
        offsetY = -height * e
        break
      case 'zoom-in':
        scaleMul = 1 + (ZOOM_IN_FROM - 1) * e
        break
      case 'blur':
        blur = BLUR_MAX_SIGMA_1080 * (1 - pr)
        break
      default:
        break
    }
  }
  if (span.outFade > 0) {
    const end = clipEnd(c)
    if (t > end - span.outFade) alpha *= Math.max(0, (end - t) / span.outFade)
  }
  const progress = Math.min(1, Math.max(0, local / c.duration))
  const sourceTime = c.type === 'video' ? c.sourceIn + local * c.speed : 0
  return { alpha, offsetX, offsetY, progress, sourceTime, fit: lay.fit, transform: lay.transform, scaleMul, mask, blur, blurH, rotationAdd, flash, glitch }
}

/** Biên độ trượt của hoạt ảnh chữ (tỉ lệ theo chiều cao khung) */
export const TEXT_SLIDE_RATIO = 0.04
/** Các hoạt ảnh chữ được "vẽ sẵn theo khung" (renderer xuất chuỗi ảnh) */
export const isFrameTextAnim = (t?: string): boolean => t === 'pop' || t === 'typewriter'

export function textNeedsSequence(c: TextClip): boolean {
  return isFrameTextAnim(c.animationIn?.type) || isFrameTextAnim(c.animationOut?.type) || Boolean(c.style.highlight)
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

/** Tham số vẽ chữ tại thời điểm local (µs từ đầu clip) */
export function textFrameParams(clip: TextClip, local: number, totalChars: number, words: string[]): TextFrameParams {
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
  return out
}

export const textParamsKey = (p: TextFrameParams): string =>
  `${p.chars ?? 'a'}|${Math.round(p.scale * 100)}|${Math.round(p.alpha * 40)}|${p.activeWord ?? 'n'}`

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

/** Chuỗi CSS filter cho canvas (preview) tương ứng hiệu chỉnh màu + hiệu ứng */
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
  if ((clip.type === 'video' || clip.type === 'image') && clip.color) {
    const c = clip.color
    return `brightness(${1 + c.brightness}) contrast(${c.contrast}) saturate(${c.saturation})`
  }
  return ''
}

/** Âm lượng của clip tại thời điểm (đường cong keyframe 'volume') */
export function volumeAt(c: Clip, local: number): number {
  if (c.type !== 'audio' && c.type !== 'video') return 0
  return evalKeyframes(c.keyframes?.volume, local, c.volume)
}
