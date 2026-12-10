/**
 * Thao tác chỉnh sửa Timeline — HÀM THUẦN, thay đổi trực tiếp đối tượng `p`.
 * Thiết kế để chạy bên trong Immer `produceWithPatches` (renderer) → mọi thao tác
 * tự động có Undo/Redo; đồng thời dùng được ở main process & unit test.
 */
import { ASPECT_PRESETS, inferTextPosition, subtitleAnchorY } from '../aspect'
import { isNeutralColor } from '../color'
import { newId } from '../ids'
import {
  TRACK_CLIP_TYPES,
  isSourcedClip,
  type AspectRatio,
  type Asset,
  type Clip,
  type ColorAdjust,
  type EffectClip,
  type ImageClip,
  type Project,
  type Track,
  type TrackRole,
  type TrackType,
  type VideoClip,
} from '../schema/project'
import { clamp, frameUs } from '../time'
import { createAudioClip, createEffectClip, createImageClip, createTrack, createVideoClip, defaultTransform } from './factory'
import { shiftKeyframes } from './keyframes'

export const clipEnd = (c: { start: number; duration: number }): number => c.start + c.duration

export interface ClipRef {
  track: Track
  clip: Clip
  index: number
}

/** Bản sao sâu — dùng được cả với Immer draft (proxy) */
export const cloneDeep = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

export function findClip(p: Project, clipId: string): ClipRef | null {
  for (const track of p.tracks) {
    const index = track.clips.findIndex((c) => c.id === clipId)
    if (index >= 0) return { track, clip: track.clips[index], index }
  }
  return null
}

export const findTrack = (p: Project, trackId: string): Track | null => p.tracks.find((t) => t.id === trackId) ?? null
export const getAsset = (p: Project, assetId: string): Asset | null => p.assets.find((a) => a.id === assetId) ?? null

export function sortClips(track: Track): void {
  track.clips.sort((a, b) => a.start - b.start)
}

export function isRangeFree(track: Track, start: number, end: number, ignoreId?: string): boolean {
  return track.clips.every((c) => c.id === ignoreId || clipEnd(c) <= start || c.start >= end)
}

export function projectDuration(p: Project): number {
  if (p.settings.durationMode === 'fixed' && p.settings.fixedDuration) return p.settings.fixedDuration
  let end = 0
  for (const t of p.tracks) for (const c of t.clips) end = Math.max(end, clipEnd(c))
  return end
}

const trackTypeFor = (clip: Clip): TrackType =>
  clip.type === 'video' || clip.type === 'image' ? 'video' : clip.type === 'audio' ? 'audio' : clip.type

const defaultRoleFor = (clip: Clip): TrackRole =>
  clip.type === 'video' || clip.type === 'image'
    ? 'main'
    : clip.type === 'audio'
      ? 'music'
      : clip.type === 'text'
        ? 'title'
        : 'effect'

/**
 * Chèn track theo thứ tự xếp lớp chuẩn (dưới → trên):
 * video (chính, lớp phủ) → text → hiệu ứng ; audio luôn nằm cuối danh sách.
 */
export function insertTrack(p: Project, track: Track): Track {
  const lastIndex = (pred: (t: Track) => boolean): number => {
    let i = -1
    p.tracks.forEach((t, k) => {
      if (pred(t)) i = k
    })
    return i
  }
  let at: number
  if (track.type === 'audio') {
    at = p.tracks.length
  } else if (track.type === 'video' && track.role === 'sticker') {
    // sticker nằm trên chữ
    at = Math.max(lastIndex((t) => t.type === 'text'), lastIndex((t) => t.type === 'video')) + 1
  } else if (track.type === 'video') {
    at = lastIndex((t) => t.type === 'video' && t.role !== 'sticker') + 1
  } else if (track.type === 'text') {
    const lt = lastIndex((t) => t.type === 'text')
    at = lt >= 0 ? lt + 1 : lastIndex((t) => t.type === 'video') + 1
  } else {
    at = lastIndex((t) => t.type !== 'audio') + 1
  }
  p.tracks.splice(at, 0, track)
  return track
}

export function ensureTrack(p: Project, type: TrackType, role: TrackRole, name?: string): Track {
  return p.tracks.find((t) => t.type === type && t.role === role) ?? insertTrack(p, createTrack(type, role, name))
}

/** Xoá các track rỗng (trừ track video chính) — giống hành vi CapCut */
export function pruneEmptyTracks(p: Project): void {
  p.tracks = p.tracks.filter((t) => t.clips.length > 0 || t.role === 'main')
}

/**
 * Đặt clip lên track ưu tiên; nếu bị vướng → tìm track cùng vai trò còn trống,
 * không có thì tạo track mới (lớp phủ) — người dùng không bao giờ mất clip vì chồng lấn.
 */
export function placeClip(p: Project, clip: Clip, preferredTrackId?: string): Track {
  const start = clip.start
  const end = clipEnd(clip)
  const compatible = (t: Track): boolean => TRACK_CLIP_TYPES[t.type].includes(clip.type) && !t.locked
  const pref = preferredTrackId ? findTrack(p, preferredTrackId) : null
  let target: Track | null = null
  if (pref && compatible(pref) && isRangeFree(pref, start, end)) target = pref
  if (!target && !pref) {
    const role = defaultRoleFor(clip)
    target = p.tracks.find((t) => compatible(t) && t.role === role && isRangeFree(t, start, end)) ?? null
  }
  if (!target) {
    const base = pref?.role ?? defaultRoleFor(clip)
    const wantRole: TrackRole = base === 'main' ? 'overlay' : base
    target =
      p.tracks.find((t) => compatible(t) && t.role === wantRole && isRangeFree(t, start, end)) ??
      insertTrack(p, createTrack(trackTypeFor(clip), wantRole))
  }
  target.clips.push(clip)
  sortClips(target)
  return target
}

/** Nam châm: xếp liền các clip của track từ 0, không khoảng trống (keepOrder = giữ thứ tự mảng hiện tại) */
export function compactTrack(track: Track, keepOrder = false): void {
  if (!keepOrder) sortClips(track)
  let t = 0
  for (const c of track.clips) {
    c.start = t
    t += c.duration
  }
}

export function markUserModified(clip: Clip): void {
  if (clip.ai) clip.ai.userModified = true
}

export interface EditOptions {
  /** Bật nam châm cho track chính (ripple) */
  magnet?: boolean
}

export function moveClip(p: Project, clipId: string, newStart: number, targetTrackId?: string, opts: EditOptions = {}): void {
  const ref = findClip(p, clipId)
  if (!ref || ref.track.locked) return
  const { track, clip } = ref
  const target = targetTrackId ? findTrack(p, targetTrackId) : track
  if (!target || target.locked || !TRACK_CLIP_TYPES[target.type].includes(clip.type)) return
  const start = Math.max(0, Math.round(newStart))
  track.clips.splice(ref.index, 1)
  markUserModified(clip)

  if (opts.magnet && target.role === 'main') {
    if (track !== target && track.role === 'main') compactTrack(track)
    sortClips(target)
    const idx = target.clips.filter((c) => c.start + c.duration / 2 < start).length
    target.clips.splice(idx, 0, clip)
    compactTrack(target, true)
    pruneEmptyTracks(p)
    return
  }
  if (opts.magnet && track.role === 'main') compactTrack(track)
  clip.start = start
  if (isRangeFree(target, start, start + clip.duration)) {
    target.clips.push(clip)
    sortClips(target)
  } else {
    placeClip(p, clip, target.id)
  }
  pruneEmptyTracks(p)
}

/** Giới hạn điểm kết thúc theo độ dài file nguồn (null = không giới hạn: ảnh, chữ, hiệu ứng) */
export function sourceLimitEnd(p: Project, clip: Clip): number | null {
  if (!isSourcedClip(clip)) return null
  const dur = getAsset(p, clip.assetId)?.meta.duration
  if (!dur) return null
  return clip.start + Math.max(0, dur - clip.sourceIn) / clip.speed
}

export function trimClip(
  p: Project,
  clipId: string,
  edge: 'start' | 'end',
  time: number,
  opts: EditOptions = {},
): void {
  const ref = findClip(p, clipId)
  if (!ref || ref.track.locked) return
  const { track, clip } = ref
  const minDur = Math.max(1, Math.round(frameUs(p.settings.fps)))
  const ripple = Boolean(opts.magnet && track.role === 'main')
  const sorted = [...track.clips].sort((a, b) => a.start - b.start)
  const i = sorted.findIndex((c) => c.id === clip.id)
  const prev = ripple ? undefined : sorted[i - 1]
  const next = ripple ? undefined : sorted[i + 1]
  const end = clipEnd(clip)

  if (edge === 'start') {
    let lo = prev ? clipEnd(prev) : 0
    if (isSourcedClip(clip)) lo = Math.max(lo, clip.start - clip.sourceIn / clip.speed)
    const ns = Math.round(clamp(time, lo, end - minDur))
    if (isSourcedClip(clip)) clip.sourceIn = Math.max(0, Math.round(clip.sourceIn + (ns - clip.start) * clip.speed))
    const delta = ns - clip.start
    clip.duration = end - ns
    clip.start = ns
    if (clip.type !== 'effect' && clip.keyframes) {
      const k = shiftKeyframes(clip.keyframes, -delta, clip.duration)
      if (k) clip.keyframes = k
      else delete clip.keyframes
    }
  } else {
    let hi = next ? next.start : Number.POSITIVE_INFINITY
    const limit = sourceLimitEnd(p, clip)
    if (limit !== null) hi = Math.min(hi, limit)
    const ne = Math.round(clamp(time, clip.start + minDur, Math.max(clip.start + minDur, hi)))
    clip.duration = ne - clip.start
  }
  markUserModified(clip)
  if (ripple) compactTrack(track)
}

/** Tách clip tại thời điểm `at` → trả về id clip phần sau (null nếu không tách được) */
export function splitClip(p: Project, clipId: string, at: number): string | null {
  const ref = findClip(p, clipId)
  if (!ref || ref.track.locked) return null
  const { track, clip } = ref
  const minDur = frameUs(p.settings.fps)
  const cut = Math.round(at)
  if (cut <= clip.start + minDur || cut >= clipEnd(clip) - minDur) return null
  const right = cloneDeep(clip)
  right.id = newId('clip')
  right.start = cut
  right.duration = clipEnd(clip) - cut
  const fraction = (cut - clip.start) / clip.duration
  if (isSourcedClip(right) && isSourcedClip(clip)) {
    right.sourceIn = Math.round(clip.sourceIn + (cut - clip.start) * clip.speed)
  }
  if ((right.type === 'video' || right.type === 'image') && (clip.type === 'video' || clip.type === 'image')) {
    delete right.transitionIn
    if (clip.kenBurns && right.kenBurns) {
      const kb = clip.kenBurns
      const mid = {
        scale: kb.fromScale + (kb.toScale - kb.fromScale) * fraction,
        x: kb.fromX + (kb.toX - kb.fromX) * fraction,
        y: kb.fromY + (kb.toY - kb.fromY) * fraction,
      }
      clip.kenBurns = { ...kb, toScale: mid.scale, toX: mid.x, toY: mid.y }
      right.kenBurns = { ...kb, fromScale: mid.scale, fromX: mid.x, fromY: mid.y }
    }
  }
  if (right.type === 'audio' && clip.type === 'audio') {
    right.fadeIn = 0
    clip.fadeOut = 0
  }
  if (right.type === 'text' && clip.type === 'text') {
    delete right.animationIn
    delete clip.animationOut
    if (clip.words) {
      const local = cut - clip.start
      right.words = clip.words.filter((w) => w.end > local).map((w) => ({ ...w, start: Math.max(0, w.start - local), end: w.end - local }))
      clip.words = clip.words.filter((w) => w.start < local)
    }
  }
  if (clip.type !== 'effect' && right.type !== 'effect' && clip.keyframes) {
    const local = cut - clip.start
    const rk = shiftKeyframes(clip.keyframes, -local, clipEnd(clip) - cut)
    const lk = shiftKeyframes(clip.keyframes, 0, local)
    if (rk) right.keyframes = rk
    else delete right.keyframes
    if (lk) clip.keyframes = lk
    else delete clip.keyframes
  }
  clip.duration = cut - clip.start
  markUserModified(clip)
  track.clips.splice(ref.index + 1, 0, right)
  return right.id
}

/**
 * Tách tại đầu phát: ưu tiên clip đang chọn; nếu không chọn gì → tách clip track chính.
 * Trả về id các clip mới.
 */
export function splitAtPlayhead(p: Project, time: number, selectedIds: string[]): string[] {
  const targets: string[] = []
  if (selectedIds.length) {
    for (const id of selectedIds) {
      const r = findClip(p, id)
      if (r && r.clip.start < time && clipEnd(r.clip) > time) targets.push(id)
    }
  } else {
    const main = p.tracks.find((t) => t.role === 'main')
    const c = main?.clips.find((x) => x.start < time && clipEnd(x) > time)
    if (c) targets.push(c.id)
  }
  return targets.map((id) => splitClip(p, id, time)).filter((x): x is string => x !== null)
}

export function deleteClips(p: Project, ids: string[], opts: EditOptions & { ripple?: boolean } = {}): void {
  const idSet = new Set(ids)
  for (const track of p.tracks) {
    if (track.locked) continue
    const removed = track.clips.filter((c) => idSet.has(c.id)).sort((a, b) => b.start - a.start)
    if (!removed.length) continue
    track.clips = track.clips.filter((c) => !idSet.has(c.id))
    if (opts.ripple) {
      for (const r of removed) {
        for (const c of track.clips) if (c.start >= clipEnd(r) - 1) c.start = Math.max(0, c.start - r.duration)
      }
    }
    if (opts.magnet && track.role === 'main') compactTrack(track)
  }
  pruneEmptyTracks(p)
}

type Patch<T> = { [K in keyof T]?: T[K] extends object ? Patch<T[K]> | null : T[K] | null }

/** Gộp sâu; giá trị `null` = xoá thuộc tính tuỳ chọn */
export function deepMerge<T extends object>(target: T, patch: Patch<T>): void {
  const t = target as Record<string, unknown>
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    if (v === undefined) continue
    if (v === null) {
      delete t[k]
    } else if (typeof v === 'object' && !Array.isArray(v) && typeof t[k] === 'object' && t[k] !== null && !Array.isArray(t[k])) {
      deepMerge(t[k] as object, v as Patch<object>)
    } else {
      t[k] = typeof v === 'object' ? cloneDeep(v) : v
    }
  }
}

export type ClipPatch = Patch<VideoClip> | Patch<ImageClip> | Record<string, unknown>

export function updateClip(p: Project, clipId: string, patch: ClipPatch): void {
  const ref = findClip(p, clipId)
  if (!ref || ref.track.locked) return
  deepMerge(ref.clip as object, patch as Patch<object>)
  markUserModified(ref.clip)
}

export function updateTrack(p: Project, trackId: string, patch: Partial<Pick<Track, 'muted' | 'hidden' | 'locked' | 'volume' | 'name'>>): void {
  const t = findTrack(p, trackId)
  if (t) Object.assign(t, patch)
}

export function addAsset(p: Project, asset: Asset): Asset {
  const existing = p.assets.find((a) => a.path === asset.path)
  if (existing) return existing
  p.assets.push(asset)
  return asset
}

/**
 * Thêm media vào timeline tại vị trí `at`. Ảnh/video → track chính nếu trống tại đó, không thì lớp phủ;
 * audio → track nhạc nền.
 */
export function insertMedia(p: Project, asset: Asset, at: number, preferredTrackId?: string): Clip {
  const a = addAsset(p, asset)
  let clip: Clip
  if (a.kind === 'video') clip = createVideoClip(a, at)
  else if (a.kind === 'image') clip = createImageClip(a, at)
  else clip = createAudioClip(a, at)
  if (!preferredTrackId && a.kind === 'audio') preferredTrackId = ensureTrack(p, 'audio', 'music').id
  placeClip(p, clip, preferredTrackId)
  return clip
}

/** tuỳ chọn khi thay media (hộp «Thay thế clip» kiểu CapCut) */
export interface ReplaceOpts {
  /** điểm vào trong file mới (µs) — đoạn người dùng chọn trên dải khung hình; tự kẹp để đủ dài cho clip */
  sourceIn?: number
  /**
   * true  = giữ mọi hiệu ứng của clip gốc (vị trí / zoom, màu, chuyển cảnh, keyframe, chuyển động, Ken Burns, âm lượng)
   * false = clip mới «sạch»: khung mặc định, không màu, không keyframe, không chuyển cảnh
   * bỏ trống = như cũ (giữ vị trí, màu, chuyển cảnh; bỏ keyframe)
   */
  keepEffects?: boolean
}

/**
 * Thay media cho clip nhưng GIỮ NGUYÊN vị trí & thời lượng (không làm lệch nhịp với voice).
 * Nếu nguồn mới ngắn hơn → giữ khung cuối và đánh dấu cần xem lại.
 */
export function replaceClipMedia(p: Project, clipId: string, asset: Asset, opts: ReplaceOpts = {}): void {
  const ref = findClip(p, clipId)
  if (!ref || ref.track.locked) return
  const old = ref.clip
  const a = addAsset(p, asset)
  if (old.type !== 'video' && old.type !== 'image') {
    if (old.type === 'audio' && a.kind === 'audio') {
      old.assetId = a.id
      old.name = a.name
      const limit = a.meta.duration ? a.meta.duration / old.speed : old.duration
      old.duration = Math.max(1, Math.round(Math.min(old.duration, limit)))
      old.sourceIn = clampSourceIn(opts.sourceIn ?? 0, a.meta.duration, old.duration * old.speed)
      markUserModified(old)
    }
    return
  }
  if (a.kind === 'audio') return
  const keep = opts.keepEffects
  const common = {
    id: old.id,
    start: old.start,
    duration: old.duration,
    sceneId: old.sceneId,
    enabled: old.enabled,
    assetId: a.id,
    name: a.name,
    fit: old.fit,
    transform: keep === false ? defaultTransform() : old.transform,
    formatOverrides: keep === false ? undefined : old.formatOverrides,
    color: keep === false ? undefined : old.color,
    transitionIn: keep === false ? undefined : old.transitionIn,
    ...(keep ? { keyframes: old.keyframes, motion: old.motion } : {}),
    ai: old.ai ? { ...old.ai, userModified: true, needsReview: false } : undefined,
  }
  let next: Clip
  if (a.kind === 'video') {
    const sourceIn = clampSourceIn(opts.sourceIn ?? 0, a.meta.duration, old.duration)
    const v: VideoClip = {
      ...common,
      type: 'video',
      sourceIn,
      speed: 1,
      volume: keep && old.type === 'video' ? old.volume : 1,
      muted: old.type === 'video' ? old.muted : true,
      ...(keep && old.type === 'video' && old.audioFx ? { audioFx: old.audioFx } : {}),
      ...(keep && old.kenBurns ? { kenBurns: old.kenBurns } : {}),
    }
    if (a.meta.duration && a.meta.duration - sourceIn < old.duration && v.ai) v.ai.needsReview = true
    next = v
  } else {
    next = { ...common, type: 'image', kenBurns: keep === false ? undefined : old.kenBurns } satisfies ImageClip
  }
  for (const k of Object.keys(next) as (keyof Clip)[]) if (next[k] === undefined) delete next[k]
  ref.track.clips[ref.index] = next
}

/** điểm vào hợp lệ: ≥ 0 và để đủ `need` µs phía sau (file ngắn hơn clip → 0) */
export function clampSourceIn(sourceIn: number, fileDur: number | undefined, need: number): number {
  const maxIn = fileDur ? Math.max(0, fileDur - need) : sourceIn
  return Math.max(0, Math.round(Math.min(sourceIn, maxIn)))
}

/** Đổi tỉ lệ khung hình 16:9 ⇄ 9:16, tự đặt lại vị trí phụ đề/tiêu đề theo vùng an toàn */
export function setAspectRatio(p: Project, ar: AspectRatio): void {
  const old = p.settings.aspectRatio
  if (old === ar) return
  const preset = ASPECT_PRESETS[ar]
  p.settings.aspectRatio = ar
  p.settings.width = preset.width
  p.settings.height = preset.height
  for (const t of p.tracks) {
    for (const c of t.clips) {
      if (c.type !== 'text' || c.formatOverrides?.[ar]) continue
      const pos = inferTextPosition(old, c.transform.y)
      if (pos) c.transform.y = subtitleAnchorY(ar, pos)
    }
  }
}

/** Nhân bản clip — đặt ngay sau bản gốc (hoặc sang track khác nếu bị vướng) */
export function duplicateClip(p: Project, clipId: string): string | null {
  const ref = findClip(p, clipId)
  if (!ref || ref.track.locked) return null
  const copy = cloneDeep(ref.clip)
  copy.id = newId('clip')
  copy.start = clipEnd(ref.clip)
  if (copy.type === 'video' || copy.type === 'image') delete copy.transitionIn
  if (copy.ai) copy.ai.userModified = true
  placeClip(p, copy, ref.track.id)
  return copy.id
}

/** Tách âm thanh khỏi video → clip audio riêng (cùng nguồn, cùng nhịp), video tắt tiếng */
export function detachAudio(p: Project, clipId: string): string | null {
  const ref = findClip(p, clipId)
  if (!ref || ref.clip.type !== 'video' || ref.track.locked) return null
  const v = ref.clip
  const asset = getAsset(p, v.assetId)
  if (!asset?.meta.hasAudio) return null
  const a = createAudioClip(asset, v.start, {
    sourceIn: v.sourceIn,
    duration: v.duration,
    speed: v.speed,
    volume: v.volume,
    sceneId: v.sceneId,
    name: `Âm thanh — ${v.name ?? asset.name}`,
  })
  if (v.keyframes?.volume) a.keyframes = { volume: cloneDeep(v.keyframes.volume) }
  v.muted = true
  placeClip(p, a, ensureTrack(p, 'audio', 'sfx', 'Âm thanh tách').id)
  return a.id
}

/**
 * Đóng băng khung hình: tách clip tại `at`, chèn ảnh tĩnh (khung đã trích) dài `dur`,
 * dồn các clip phía sau CỦA TRACK ĐÓ (như CapCut).
 */
export function insertFreezeFrame(p: Project, clipId: string, at: number, frame: Asset, dur: number): string | null {
  const ref = findClip(p, clipId)
  if (!ref || ref.clip.type !== 'video' || ref.track.locked) return null
  const track = ref.track
  const v = ref.clip
  const cut = Math.round(Math.min(Math.max(at, v.start), clipEnd(v)))
  if (cut > v.start && cut < clipEnd(v)) splitClip(p, v.id, cut)
  for (const c of track.clips) if (c.start >= cut) c.start += dur
  const a = addAsset(p, frame)
  const img = createImageClip(a, cut, { duration: dur, sceneId: v.sceneId, name: 'Đóng băng khung', fit: v.fit, transform: { ...v.transform } })
  if (v.formatOverrides) img.formatOverrides = cloneDeep(v.formatOverrides)
  if (v.color) img.color = { ...v.color }
  track.clips.push(img)
  sortClips(track)
  return img.id
}

/** Danh sách clip đang có tại thời điểm t */
export function clipsAt(p: Project, t: number): { track: Track; clip: Clip }[] {
  const out: { track: Track; clip: Clip }[] = []
  for (const track of p.tracks) for (const clip of track.clips) if (clip.start <= t && clipEnd(clip) > t) out.push({ track, clip })
  return out
}

/** Các mốc dính (snap): biên clip, đầu phát, ranh giới phân cảnh */
export function snapPoints(p: Project, excludeIds: Set<string>, extra: number[] = []): number[] {
  const pts = new Set<number>([0, ...extra])
  for (const t of p.tracks) for (const c of t.clips) if (!excludeIds.has(c.id)) {
    pts.add(c.start)
    pts.add(clipEnd(c))
  }
  for (const s of p.scenes) pts.add(s.start)
  return [...pts].sort((a, b) => a - b)
}

// ───────── v1.3: MÀU TOÀN BÀI (lớp chỉnh màu phủ cả dự án) ─────────

export const GRADE_TRACK_NAME = 'Màu toàn bài'

export const isGradeClip = (c: Clip): c is EffectClip => c.type === 'effect' && c.effect === 'grade'

/** Track hiệu ứng chứa lớp màu toàn bài (null nếu chưa có) */
export function gradeTrack(p: Project): Track | null {
  return p.tracks.find((t) => t.type === 'effect' && t.clips.some(isGradeClip)) ?? null
}

/** Bộ chỉnh màu toàn bài hiện tại (null = chưa chỉnh) */
export function projectGrade(p: Project): ColorAdjust | null {
  const c = gradeTrack(p)?.clips.find(isGradeClip)
  return c?.color ?? null
}

/** Vị trí đúng của track màu: ngay TRÊN mọi track video (trừ sticker), DƯỚI chữ & sticker (chỉ số trong `others`) */
function gradeTrackIndex(others: Track[]): number {
  let lastVideo = -1
  others.forEach((t, i) => {
    if (t.type === 'video' && t.role !== 'sticker') lastVideo = i
  })
  return lastVideo + 1
}

/**
 * Đặt/bỏ màu toàn bài: tạo (hoặc cập nhật) track hiệu ứng "Màu toàn bài" với MỘT clip 'grade' phủ hết dự án;
 * `null` hoặc màu trung tính → gỡ bỏ lớp màu (và track của nó).
 */
export function setProjectGrade(p: Project, color: ColorAdjust | null): void {
  const existing = gradeTrack(p)
  if (!color || isNeutralColor(color)) {
    for (const t of p.tracks) if (t.type === 'effect' && t.clips.some(isGradeClip)) t.clips = t.clips.filter((c) => !isGradeClip(c))
    if (existing && !existing.clips.length) p.tracks = p.tracks.filter((t) => t !== existing)
    return
  }
  let track = existing
  if (!track) {
    track = createTrack('effect', 'effect', GRADE_TRACK_NAME)
    p.tracks.splice(gradeTrackIndex(p.tracks), 0, track)
  }
  // chỉ giữ một clip màu toàn bài
  let clip = track.clips.find(isGradeClip)
  for (const t of p.tracks) if (t.type === 'effect' && t.clips.some((c) => isGradeClip(c) && c !== clip)) t.clips = t.clips.filter((c) => !isGradeClip(c) || c === clip)
  if (!clip) {
    clip = createEffectClip('grade', 0, Math.max(1, projectDuration(p)))
    clip.name = GRADE_TRACK_NAME
    track.clips.push(clip)
  }
  clip.color = cloneDeep(color)
  clip.enabled = true
  ensureGradeSpan(p)
}

/** Giữ lớp màu toàn bài phủ đúng toàn bộ timeline & đúng tầng (gọi sau mỗi chỉnh sửa; không có màu thì bỏ qua) */
export function ensureGradeSpan(p: Project): void {
  const track = gradeTrack(p)
  if (!track) return
  const clip = track.clips.find(isGradeClip)!
  let end = 0
  if (p.settings.durationMode === 'fixed' && p.settings.fixedDuration) end = p.settings.fixedDuration
  else for (const t of p.tracks) for (const c of t.clips) if (!isGradeClip(c)) end = Math.max(end, clipEnd(c))
  if (end > 0) {
    if (clip.start !== 0) clip.start = 0
    if (clip.duration !== end) clip.duration = end
  }
  const cur = p.tracks.indexOf(track)
  const others = p.tracks.filter((t) => t !== track)
  const at = gradeTrackIndex(others)
  if (at !== cur) {
    p.tracks.splice(cur, 1)
    p.tracks.splice(at, 0, track)
  }
}
