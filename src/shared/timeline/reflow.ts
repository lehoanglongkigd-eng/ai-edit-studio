/**
 * REFLOW — căn nhịp lại toàn bộ timeline khi voice thay đổi.
 *
 * Ý tưởng: mọi thay đổi voice được quy về một ÁNH XẠ THỜI GIAN tuyến tính từng đoạn
 * (old bounds → new bounds). Áp ánh xạ đó lên mọi clip/phân cảnh/marker:
 *   - clip nằm trong phân cảnh bị co/giãn → co/giãn theo tỉ lệ (phụ đề vẫn khớp lời)
 *   - clip phía sau → dời đều
 *   - audio khác (sfx) chỉ dời điểm bắt đầu, không kéo giãn âm thanh
 *   - nhạc nền được trải lại cho phủ đúng tổng thời lượng mới
 * Nhờ vậy thời lượng tổng & từng phân cảnh luôn THEO VOICE, không bị ép khung cố định.
 */
import { newId } from '../ids'
import type { AudioClip, Project, TrackRole, WordTiming } from '../schema/project'
import { frameUs } from '../time'
import { scaleKeyframes } from './keyframes'
import { clipEnd, findClip, getAsset, sortClips } from './ops'

export function buildTimeMap(oldB: number[], newB: number[]): (t: number) => number {
  if (oldB.length !== newB.length) throw new Error('buildTimeMap: số mốc không khớp')
  return (t: number): number => {
    if (oldB.length === 0) return t
    if (t <= oldB[0]) return t + (newB[0] - oldB[0])
    for (let i = 0; i + 1 < oldB.length; i++) {
      const a = oldB[i]
      const b = oldB[i + 1]
      if (t <= b) {
        const na = newB[i]
        const nb = newB[i + 1]
        if (b === a) return nb
        return Math.round(na + ((t - a) * (nb - na)) / (b - a))
      }
    }
    const last = oldB.length - 1
    return t + (newB[last] - oldB[last])
  }
}

export interface TimeMapOptions {
  skipClipIds?: Set<string>
  skipRoles?: Set<TrackRole>
}

/** Áp ánh xạ thời gian lên toàn bộ dự án (trừ các clip/track được bỏ qua) */
export function applyTimeMap(p: Project, map: (t: number) => number, opts: TimeMapOptions = {}): void {
  const minDur = Math.max(1, Math.round(frameUs(p.settings.fps)))
  for (const track of p.tracks) {
    if (opts.skipRoles?.has(track.role)) continue
    for (const clip of track.clips) {
      if (opts.skipClipIds?.has(clip.id)) continue
      const s = map(clip.start)
      if (clip.type === 'audio') {
        clip.start = Math.max(0, s)
        continue
      }
      const e = map(clipEnd(clip))
      let dur = Math.max(minDur, e - s)
      if (clip.type === 'video') {
        const assetDur = getAsset(p, clip.assetId)?.meta.duration
        if (assetDur) {
          const available = Math.max(minDur, (assetDur - clip.sourceIn) / clip.speed)
          if (dur > available) {
            const ratio = dur / available
            if (ratio <= 1.25) {
              // kéo chậm nhẹ (≤ 25%) để phủ kín phân cảnh — mắt thường khó nhận ra
              clip.speed = Math.max(0.1, clip.speed / ratio)
            } else if (clip.ai) {
              clip.ai.needsReview = true
              clip.ai.reason = `${clip.ai.reason ?? ''} · Nguồn ngắn hơn phân cảnh, đang giữ khung cuối`.trim()
            }
          }
        }
      }
      if (clip.type !== 'effect' && clip.keyframes) scaleKeyframes(clip.keyframes, dur / clip.duration)
      if (clip.type === 'text' && clip.words) {
        const f = dur / clip.duration
        for (const w of clip.words) {
          w.start = Math.round(w.start * f)
          w.end = Math.round(w.end * f)
        }
      }
      clip.start = Math.max(0, s)
      clip.duration = Math.round(dur)
    }
    sortClips(track)
  }
  for (const s of p.scenes) {
    const ns = map(s.start)
    const ne = map(s.start + s.duration)
    s.start = Math.max(0, ns)
    s.duration = Math.max(minDur, ne - ns)
  }
  for (const m of p.markers) m.time = Math.max(0, map(m.time))
}

/** Tổng thời lượng nội dung (không tính nhạc nền) */
export function contentDuration(p: Project): number {
  let end = 0
  for (const t of p.tracks) {
    if (t.role === 'music') continue
    for (const c of t.clips) end = Math.max(end, clipEnd(c))
  }
  return end
}

/** Trải lại nhạc nền: cắt bớt phần thừa, kéo dài/lặp lại nếu thiếu — để phủ đúng tổng thời lượng */
export function fitMusicToDuration(p: Project, total = contentDuration(p)): void {
  if (total <= 0) return
  for (const track of p.tracks) {
    if (track.role !== 'music') continue
    sortClips(track)
    const clips = track.clips.filter((c): c is AudioClip => c.type === 'audio')
    if (!clips.length) continue
    const fadeOut = clips[clips.length - 1].fadeOut
    track.clips = clips.filter((c) => c.start < total)
    let last = track.clips[track.clips.length - 1] as AudioClip | undefined
    if (!last) continue
    let guard = 0
    while (clipEnd(last) < total && guard++ < 500) {
      const asset = getAsset(p, last.assetId)
      const srcDur = asset?.meta.duration
      const canExtend = srcDur ? Math.max(0, (srcDur - last.sourceIn) / last.speed - last.duration) : 0
      if (canExtend > frameUs(p.settings.fps)) {
        last.duration = Math.round(Math.min(total - last.start, last.duration + canExtend))
        continue
      }
      if (!srcDur) break
      const loop: AudioClip = {
        ...last,
        id: newId('clip'),
        start: clipEnd(last),
        sourceIn: 0,
        duration: Math.round(Math.min(total - clipEnd(last), srcDur / last.speed)),
        fadeIn: 0,
      }
      track.clips.push(loop)
      last.fadeOut = 0
      last = loop
    }
    if (clipEnd(last) > total) last.duration = Math.max(1, total - last.start)
    last.fadeOut = fadeOut
  }
}

export interface VoiceChange {
  assetId?: string
  sourceIn?: number
  duration?: number
  words?: WordTiming[]
  text?: string
}

/**
 * Sửa/đổi một đoạn voice và (tuỳ chọn) căn nhịp lại các phần liên quan.
 * Phân cảnh chứa voice được co/giãn đúng bằng độ chênh thời lượng; phần sau dời theo.
 */
export function retimeVoiceClip(p: Project, clipId: string, change: VoiceChange, opts: { reflow: boolean }): number {
  const ref = findClip(p, clipId)
  if (!ref || ref.clip.type !== 'audio') return 0
  const clip = ref.clip
  const oldEnd = clipEnd(clip)
  const scene = clip.sceneId ? p.scenes.find((s) => s.id === clip.sceneId) : undefined
  if (change.assetId) clip.assetId = change.assetId
  if (change.sourceIn !== undefined) clip.sourceIn = Math.max(0, Math.round(change.sourceIn))
  if (change.duration !== undefined) clip.duration = Math.max(1, Math.round(change.duration))
  if (clip.voice) {
    if (change.words) clip.voice.words = change.words
    if (change.text !== undefined) clip.voice.text = change.text
  }
  if (clip.ai) clip.ai.userModified = true
  const delta = clipEnd(clip) - oldEnd
  if (!opts.reflow || delta === 0) return delta
  const a = scene ? scene.start : clip.start
  const b = scene ? scene.start + scene.duration : oldEnd
  const map = buildTimeMap([a, b], [a, Math.max(a + 1, b + delta)])
  applyTimeMap(p, map, { skipClipIds: new Set([clip.id]), skipRoles: new Set(['music']) })
  fitMusicToDuration(p)
  return delta
}

/**
 * Một file voice phủ nhiều phân cảnh (đã căn lại bằng ASR/silence): cập nhật mốc từng phân cảnh
 * theo `segments` (thời gian nguồn) rồi căn nhịp toàn bộ timeline.
 */
export function applyVoiceSegments(
  p: Project,
  clipId: string,
  segments: { sceneId: string; start: number; end: number }[],
): void {
  const ref = findClip(p, clipId)
  if (!ref || ref.clip.type !== 'audio') return
  const clip = ref.clip
  const toTimeline = (src: number): number => Math.round(clip.start + (src - clip.sourceIn) / clip.speed)
  const scenes = [...p.scenes].sort((x, y) => x.start - y.start)
  const oldB: number[] = []
  const newB: number[] = []
  let prevEnd = -1
  for (const s of scenes) {
    const seg = segments.find((g) => g.sceneId === s.id)
    if (!seg) continue
    const ns = Math.max(prevEnd, toTimeline(seg.start))
    const ne = Math.max(ns + 1, toTimeline(seg.end))
    oldB.push(s.start, s.start + s.duration)
    newB.push(ns, ne)
    prevEnd = ne
  }
  if (clip.voice) clip.voice.segments = segments
  if (!oldB.length) return
  applyTimeMap(p, buildTimeMap(oldB, newB), { skipClipIds: new Set([clip.id]), skipRoles: new Set(['music']) })
  fitMusicToDuration(p)
}
