/**
 * "HỌC DẦN" KIỂU EDIT
 * ------------------------------------------------------------------
 * Không cần huấn luyện mô hình: ta đo các đặc trưng dựng (nhịp cắt, chuyển cảnh,
 * phụ đề, nhạc, mật độ B-roll…) từ
 *   (a) dự án người dùng đã chỉnh tay sau khi AI dựng,
 *   (b) video tham chiếu (phát hiện điểm cắt bằng FFmpeg),
 * rồi trộn vào kiểu edit theo trung bình trượt (EMA) với tốc độ học `learnRate`.
 * Mỗi lần học tăng `version` và ghi lịch sử để có thể xem lại/hoàn tác.
 */
import { inferTextPosition } from '../aspect'
import type { EffectType, Project, TransitionType } from '../schema/project'
import { fontLabel } from '../fonts'
import type { EditingStyle, LearningEntry } from '../schema/style'
import { toSec } from '../time'
import { clipEnd } from '../timeline/ops'

export interface ObservedStats {
  avgShotSec?: number
  medianShotSec?: number
  minShotSec?: number
  maxShotSec?: number
  transitionRate?: number
  dominantTransition?: TransitionType
  transitionSec?: number
  subtitlesEnabled?: boolean
  subtitleCharsPerClip?: number
  subtitleFontSize?: number
  subtitleColor?: string
  subtitlePosition?: 'bottom' | 'middle' | 'top'
  subtitleUppercase?: boolean
  musicEnabled?: boolean
  musicVolume?: number
  brollCoverage?: number
  kenBurnsRate?: number
  shotCount?: number
  /** các kiểu chuyển cảnh đã dùng (≥ 2 kiểu → học thành bộ chuyển cảnh xen kẽ) */
  transitionTypes?: TransitionType[]
  /** phông chữ phụ đề / tiêu đề dùng nhiều nhất */
  subtitleFont?: string
  titleFont?: string
  /** hiệu ứng phủ gần hết video */
  overlays?: { effect: EffectType; intensity: number }[]
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const mode = <T>(xs: T[]): T | undefined => {
  const m = new Map<T, number>()
  for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1)
  return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
}

/** Đo đặc trưng dựng của một dự án (thường là bản người dùng đã sửa xong) */
export function analyzeProject(p: Project): ObservedStats {
  const out: ObservedStats = {}
  const titles = p.tracks.filter((t) => t.role === 'title').flatMap((t) => t.clips).filter((c) => c.type === 'text')
  if (titles.length) out.titleFont = mode(titles.map((c) => (c.type === 'text' ? c.style.fontFamily : '')))
  const projEnd = Math.max(1, ...p.tracks.flatMap((t) => t.clips.map((c) => clipEnd(c))))
  out.overlays = p.tracks
    .filter((t) => t.type === 'effect' && !t.hidden)
    .flatMap((t) => t.clips)
    .filter((c) => c.type === 'effect' && c.enabled && c.duration >= projEnd * 0.6)
    .map((c) => (c.type === 'effect' ? { effect: c.effect, intensity: c.intensity } : null))
    .filter((x) => x !== null)
  const main = p.tracks.find((t) => t.role === 'main')
  const shots = main ? main.clips.filter((c) => c.type === 'video' || c.type === 'image') : []
  if (shots.length) {
    const durs = shots.map((c) => toSec(c.duration))
    out.shotCount = shots.length
    out.avgShotSec = durs.reduce((a, b) => a + b, 0) / durs.length
    out.medianShotSec = median(durs)
    out.minShotSec = Math.min(...durs)
    out.maxShotSec = Math.max(...durs)
    const withTr = shots.filter((c) => (c.type === 'video' || c.type === 'image') && c.transitionIn && c.transitionIn.type !== 'none')
    out.transitionRate = shots.length > 1 ? withTr.length / (shots.length - 1) : 0
    const types = withTr.map((c) => ((c.type === 'video' || c.type === 'image') && c.transitionIn ? c.transitionIn.type : 'none'))
    out.dominantTransition = mode(types) ?? 'none'
    out.transitionTypes = [...new Set(types)].filter((t) => t !== 'none')
    if (withTr.length) {
      out.transitionSec =
        withTr.reduce((a, c) => a + ((c.type === 'video' || c.type === 'image') && c.transitionIn ? toSec(c.transitionIn.duration) : 0), 0) /
        withTr.length
    }
    const kb = shots.filter((c) => (c.type === 'video' || c.type === 'image') && c.kenBurns)
    out.kenBurnsRate = kb.length / shots.length
  }
  const subs = p.tracks.filter((t) => t.role === 'subtitle').flatMap((t) => t.clips.filter((c) => c.type === 'text'))
  out.subtitlesEnabled = subs.length > 0
  if (subs.length) {
    const texts = subs.map((c) => (c.type === 'text' ? c : null)).filter((c) => c !== null)
    out.subtitleCharsPerClip = texts.reduce((a, c) => a + c.text.length, 0) / texts.length
    out.subtitleFontSize = median(texts.map((c) => c.style.fontSize))
    out.subtitleColor = mode(texts.map((c) => c.style.color))
    out.subtitleUppercase = texts.filter((c) => c.style.uppercase).length > texts.length / 2
    out.subtitleFont = mode(texts.map((c) => c.style.fontFamily))
    const pos = mode(texts.map((c) => inferTextPosition(p.settings.aspectRatio, c.transform.y) ?? 'bottom'))
    if (pos) out.subtitlePosition = pos
  }
  const music = p.tracks.filter((t) => t.role === 'music' && !t.muted).flatMap((t) => t.clips.map((c) => ({ c, t })))
  out.musicEnabled = music.length > 0
  if (music.length) {
    out.musicVolume = median(music.map(({ c, t }) => (c.type === 'audio' ? c.volume * t.volume : 0)))
  }
  const total = Math.max(1, ...p.tracks.flatMap((t) => t.clips.map(clipEnd)))
  const overlay = p.tracks
    .filter((t) => t.role === 'overlay' && !t.hidden)
    .flatMap((t) => t.clips)
    .reduce((a, c) => a + c.duration, 0)
  out.brollCoverage = Math.min(1, overlay / total)
  return out
}

/** Phân tích nhịp cắt từ danh sách thời điểm cắt (giây) của video tham chiếu */
export function statsFromCutTimes(cutTimesSec: number[], durationSec: number): ObservedStats {
  const pts = [0, ...cutTimesSec.filter((t) => t > 0.05 && t < durationSec - 0.05).sort((a, b) => a - b), durationSec]
  const shots: number[] = []
  for (let i = 1; i < pts.length; i++) if (pts[i] - pts[i - 1] > 0.1) shots.push(pts[i] - pts[i - 1])
  if (!shots.length) return {}
  return {
    shotCount: shots.length,
    avgShotSec: shots.reduce((a, b) => a + b, 0) / shots.length,
    medianShotSec: median(shots),
    minShotSec: Math.min(...shots),
    maxShotSec: Math.max(...shots),
  }
}

const ema = (old: number, obs: number, rate: number): number => old + (obs - old) * rate
const round2 = (x: number): number => Math.round(x * 100) / 100

/** Giá trị lưu vào lịch sử học — schema chỉ nhận số/chuỗi/boolean nên danh sách được ghi thành chuỗi */
function historyValue(v: unknown): number | string | boolean {
  if (typeof v === 'number') return round2(v)
  if (typeof v === 'string' || typeof v === 'boolean') return v
  if (Array.isArray(v))
    return v
      .map((x) => (x && typeof x === 'object' && 'effect' in x ? `${(x as { effect: string }).effect}` : String(x)))
      .join(', ')
  return JSON.stringify(v)
}

/** Trộn đặc trưng quan sát được vào kiểu edit → trả về kiểu edit mới (version + 1) */
export function learnStyle(
  style: EditingStyle,
  obs: ObservedStats,
  source: LearningEntry['source'],
  ref: string,
): { style: EditingStyle; changes: string[] } {
  const s = JSON.parse(JSON.stringify(style)) as EditingStyle
  const r = s.learning.learnRate
  const changes: string[] = []
  const num = (label: string, get: () => number, set: (v: number) => void, observed: number | undefined): void => {
    if (observed === undefined || !Number.isFinite(observed)) return
    const before = get()
    const after = round2(ema(before, observed, r))
    if (Math.abs(after - before) >= 0.01) {
      set(after)
      changes.push(`${label}: ${before} → ${after}`)
    }
  }
  const P = s.pacing
  num('Nhịp shot TB (s)', () => P.avgShotSec, (v) => (P.avgShotSec = v), obs.medianShotSec ?? obs.avgShotSec)
  num('Shot ngắn nhất (s)', () => P.minShotSec, (v) => (P.minShotSec = Math.max(0.3, v)), obs.minShotSec)
  num('Shot dài nhất (s)', () => P.maxShotSec, (v) => (P.maxShotSec = Math.max(P.avgShotSec, v)), obs.maxShotSec)
  if (source === 'project') {
    num('Tần suất chuyển cảnh', () => s.transitions.withinProbability, (v) => (s.transitions.withinProbability = Math.min(1, v)), obs.transitionRate)
    num('Thời lượng chuyển cảnh (s)', () => s.transitions.durationSec, (v) => (s.transitions.durationSec = v), obs.transitionSec)
    if (obs.dominantTransition && obs.dominantTransition !== 'none' && obs.dominantTransition !== s.transitions.betweenScenes && (obs.transitionRate ?? 0) > 0.3) {
      changes.push(`Chuyển cảnh chính: ${s.transitions.betweenScenes} → ${obs.dominantTransition}`)
      s.transitions.betweenScenes = obs.dominantTransition
    }
    // dùng nhiều kiểu chuyển cảnh → học thành bộ để AI xen kẽ
    if (obs.transitionTypes && obs.transitionTypes.length >= 2) {
      const pool = obs.transitionTypes.slice(0, 8)
      const before = (s.transitions.betweenPool ?? []).join(',')
      if (pool.join(',') !== before) {
        s.transitions.betweenPool = pool
        s.transitions.withinPool = pool
        changes.push(`Bộ chuyển cảnh: ${pool.join(', ')}`)
      }
    }
    if (obs.subtitleFont && obs.subtitleFont !== s.text.subtitles.style.fontFamily) {
      changes.push(`Phông phụ đề: ${fontLabel(s.text.subtitles.style.fontFamily)} → ${fontLabel(obs.subtitleFont)}`)
      s.text.subtitles.style.fontFamily = obs.subtitleFont
    }
    if (obs.titleFont && obs.titleFont !== s.text.titles.style.fontFamily) {
      changes.push(`Phông tiêu đề: ${fontLabel(s.text.titles.style.fontFamily)} → ${fontLabel(obs.titleFont)}`)
      s.text.titles.style.fontFamily = obs.titleFont
    }
    if (obs.overlays) {
      const key = (o: { effect: string; intensity: number }[]): string => o.map((x) => `${x.effect}:${x.intensity.toFixed(2)}`).sort().join(',')
      if (key(obs.overlays) !== key(s.effects.overlays ?? [])) {
        changes.push(`Hiệu ứng phủ: ${obs.overlays.length ? obs.overlays.map((o) => o.effect).join(', ') : 'không'}`)
        s.effects.overlays = obs.overlays
      }
    }
    const sub = s.text.subtitles
    if (obs.subtitlesEnabled !== undefined && obs.subtitlesEnabled !== sub.enabled) {
      changes.push(`Phụ đề: ${sub.enabled ? 'bật' : 'tắt'} → ${obs.subtitlesEnabled ? 'bật' : 'tắt'}`)
      sub.enabled = obs.subtitlesEnabled
    }
    num('Cỡ chữ phụ đề', () => sub.style.fontSize, (v) => (sub.style.fontSize = Math.round(v)), obs.subtitleFontSize)
    if (obs.subtitleCharsPerClip) {
      const perLine = obs.subtitleCharsPerClip / Math.max(1, sub.maxLines)
      num('Ký tự/dòng phụ đề', () => sub.maxCharsPerLine, (v) => (sub.maxCharsPerLine = Math.max(8, Math.round(v))), perLine * 1.15)
    }
    if (obs.subtitleColor && obs.subtitleColor !== sub.style.color) {
      changes.push(`Màu phụ đề: ${sub.style.color} → ${obs.subtitleColor}`)
      sub.style.color = obs.subtitleColor
    }
    if (obs.subtitlePosition && obs.subtitlePosition !== sub.position) {
      changes.push(`Vị trí phụ đề: ${sub.position} → ${obs.subtitlePosition}`)
      sub.position = obs.subtitlePosition
    }
    if (obs.subtitleUppercase !== undefined && obs.subtitleUppercase !== sub.style.uppercase) {
      changes.push(`Chữ in hoa: ${sub.style.uppercase} → ${obs.subtitleUppercase}`)
      sub.style.uppercase = obs.subtitleUppercase
    }
    if (obs.musicEnabled !== undefined && obs.musicEnabled !== s.audio.music.enabled) {
      changes.push(`Nhạc nền: ${s.audio.music.enabled ? 'bật' : 'tắt'} → ${obs.musicEnabled ? 'bật' : 'tắt'}`)
      s.audio.music.enabled = obs.musicEnabled
    }
    num('Âm lượng nhạc', () => s.audio.music.volume, (v) => (s.audio.music.volume = v), obs.musicVolume)
    if (obs.kenBurnsRate !== undefined) {
      const want = obs.kenBurnsRate > 0.4
      if (want !== s.effects.kenBurnsOnImages) {
        changes.push(`Zoom chậm ảnh: ${s.effects.kenBurnsOnImages} → ${want}`)
        s.effects.kenBurnsOnImages = want
      }
    }
  }
  P.minShotSec = Math.min(P.minShotSec, P.avgShotSec)
  P.maxShotSec = Math.max(P.maxShotSec, P.avgShotSec)
  s.learning.samples += 1
  s.learning.history = [
    ...s.learning.history,
    {
      at: new Date().toISOString(),
      source,
      ref,
      observed: Object.fromEntries(
        Object.entries(obs)
          .filter(([, v]) => v !== undefined)
          .map(([k, v]) => [k, historyValue(v)]),
      ),
      changes,
    },
  ].slice(-50)
  if (changes.length) {
    s.version += 1
    s.updatedAt = new Date().toISOString()
  }
  if (s.builtIn) {
    s.builtIn = false
  }
  return { style: s, changes }
}
