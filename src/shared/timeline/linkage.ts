/**
 * LIÊN KẾT + KÉO NHIỀU CLIP kiểu CapCut (0.9.2) — HÀM THUẦN, chạy trong Immer draft như các thao tác khác.
 *
 * Liên kết (bật mặc định): chữ / lớp phủ / sticker / hiệu ứng / SFX «dính» vào clip của track chính nằm dưới điểm bắt đầu
 * của chúng. Kéo, cắt, xoá-dồn clip chính → các lớp dính dời theo đúng khoảng clip chính dời.
 * Không dính: voice và nhạc nền (đi theo lời / cả bài), phụ đề (đi theo voice), lớp màu toàn bài, đồ hoạ dài gần cả video
 * (box tin tức suốt video), track khoá, và chính các clip đang được kéo.
 */
import { TRACK_CLIP_TYPES, type Clip, type Project, type Track, type TrackRole } from '../schema/project'
import { clipEnd, compactTrack, findClip, insertTrack, isRangeFree, markUserModified, placeClip, pruneEmptyTracks, sortClips, type EditOptions } from './ops'
import { createTrack } from './factory'

/** id «track mới» khi thả clip vào vùng trống trên cùng của timeline */
export const NEW_TRACK = '__new__'

export interface LinkAnchor {
  clipId: string
  anchorId: string
  anchorStart: number
}

const mainTrack = (p: Project): Track | undefined => p.tracks.find((t) => t.role === 'main')

function linkable(t: Track, c: Clip, mainTotal: number): boolean {
  if (t.locked || t.role === 'main' || t.role === 'voice' || t.role === 'music') return false
  if (t.type === 'effect' && t.clips.length === 1 && c.duration >= mainTotal * 0.9) return false // màu toàn bài
  if (c.type === 'text' && c.kind === 'subtitle') return false
  return c.duration < mainTotal * 0.5
}

/** ghi lại mỗi lớp đang dính vào clip chính nào (trước khi sửa) */
export function linkAnchors(p: Project, exclude: ReadonlySet<string> = new Set()): LinkAnchor[] {
  const main = mainTrack(p)
  if (!main?.clips.length) return []
  const mains = [...main.clips].sort((a, b) => a.start - b.start)
  const mainTotal = Math.max(1, clipEnd(mains[mains.length - 1]))
  const out: LinkAnchor[] = []
  for (const t of p.tracks) {
    for (const c of t.clips) {
      if (exclude.has(c.id) || !linkable(t, c, mainTotal)) continue
      const a = mains.find((m) => c.start >= m.start && c.start < clipEnd(m))
      if (a) out.push({ clipId: c.id, anchorId: a.id, anchorStart: a.start })
    }
  }
  return out
}

/**
 * dời các lớp dính theo clip chính của chúng (sau khi sửa). Clip chính bị xoá → lớp giữ nguyên chỗ.
 * Dời xong mà chồng lên clip khác cùng track → chuyển sang track trống (không bao giờ mất clip). Trả số lớp đã dời.
 */
export function applyLinkage(p: Project, anchors: LinkAnchor[]): number {
  const main = mainTrack(p)
  if (!main || !anchors.length) return 0
  const startOf = new Map(main.clips.map((m) => [m.id, m.start]))
  const moved: Clip[] = []
  for (const a of anchors) {
    const now = startOf.get(a.anchorId)
    if (now === undefined || now === a.anchorStart) continue
    const ref = findClip(p, a.clipId)
    if (!ref || ref.track.locked) continue
    ref.clip.start = Math.max(0, ref.clip.start + (now - a.anchorStart))
    moved.push(ref.clip)
  }
  if (!moved.length) return 0
  for (const t of p.tracks) sortClips(t)
  // giải chồng lấn: lần lượt theo thời gian, clip đã dời mà vướng → sang track cùng vai trò còn trống / track mới
  for (const c of [...moved].sort((x, y) => x.start - y.start)) {
    const ref = findClip(p, c.id)
    if (!ref || isRangeFree(ref.track, c.start, clipEnd(c), c.id)) continue
    ref.track.clips.splice(ref.index, 1)
    placeClip(p, c, ref.track.id)
  }
  pruneEmptyTracks(p)
  return moved.length
}

/** chạy một thao tác sửa với liên kết (tắt liên kết → chỉ chạy thao tác) */
export function withLinkage(p: Project, on: boolean, op: () => void, exclude: Iterable<string> = []): void {
  if (!on) {
    op()
    return
  }
  const anchors = linkAnchors(p, new Set(exclude))
  op()
  applyLinkage(p, anchors)
}

const roleForNew = (c: Clip, from: Track): TrackRole =>
  c.type === 'text' ? (c.kind === 'subtitle' ? 'subtitle' : 'title') : c.type === 'video' || c.type === 'image' ? (from.role === 'sticker' ? 'sticker' : 'overlay') : c.type === 'audio' ? (from.role === 'voice' || from.role === 'music' ? from.role : 'sfx') : 'effect'

/** tạo track mới cùng loại cho clip (thả vào vùng «hàng mới») — nằm trên cùng nhóm cùng loại */
export function newTrackFor(p: Project, c: Clip, from: Track): Track {
  const type = c.type === 'video' || c.type === 'image' ? 'video' : c.type === 'audio' ? 'audio' : c.type
  return insertTrack(p, createTrack(type, roleForNew(c, from)))
}

/**
 * KÉO NHIỀU CLIP: dời mọi clip đã chọn cùng một khoảng thời gian (giữ khoảng cách giữa chúng, không đổi track).
 * Track chính bật nam châm → xếp lại liền nhau theo thứ tự mới. Vướng clip không được chọn → sang track trống.
 */
export function moveClipsBy(p: Project, ids: string[], deltaUs: number, opts: EditOptions = {}): void {
  const refs = ids.map((id) => findClip(p, id)).filter((r): r is NonNullable<typeof r> => r !== null && !r.track.locked)
  if (!refs.length) return
  const minStart = Math.min(...refs.map((r) => r.clip.start))
  const delta = Math.round(Math.max(deltaUs, -minStart))
  if (!delta) return
  const sel = new Set(refs.map((r) => r.clip.id))
  const touched = new Set<Track>()
  for (const r of refs) {
    r.clip.start = Math.max(0, r.clip.start + delta)
    markUserModified(r.clip)
    touched.add(r.track)
  }
  for (const t of touched) {
    if (opts.magnet && t.role === 'main') {
      compactTrack(t)
      continue
    }
    sortClips(t)
    // clip đã chọn chồng lên clip KHÔNG chọn cùng track → chuyển sang track khác
    for (const c of t.clips.filter((x) => sel.has(x.id))) {
      const clash = t.clips.some((o) => !sel.has(o.id) && o.start < clipEnd(c) && clipEnd(o) > c.start)
      if (!clash) continue
      t.clips.splice(t.clips.indexOf(c), 1)
      placeClip(p, c, t.id)
    }
  }
  pruneEmptyTracks(p)
}

/** kéo một clip sang «hàng mới» (vùng trống trên cùng) — tạo track cùng loại rồi đặt clip vào đó */
export function moveClipToNewTrack(p: Project, clipId: string, newStart: number, opts: EditOptions = {}): void {
  const ref = findClip(p, clipId)
  if (!ref || ref.track.locked) return
  const { track, clip } = ref
  track.clips.splice(ref.index, 1)
  if (opts.magnet && track.role === 'main') compactTrack(track)
  clip.start = Math.max(0, Math.round(newStart))
  markUserModified(clip)
  const t = newTrackFor(p, clip, track)
  if (!TRACK_CLIP_TYPES[t.type].includes(clip.type)) {
    placeClip(p, clip, track.id)
  } else t.clips.push(clip)
  pruneEmptyTracks(p)
}

/** đưa các clip đã chọn ra mỗi clip một hàng riêng (như CapCut: mỗi chữ một hàng, dễ chọn / kéo / sửa) */
export function separateRows(p: Project, ids: string[]): number {
  let n = 0
  for (const id of ids) {
    const ref = findClip(p, id)
    if (!ref || ref.track.locked || ref.track.role === 'main' || ref.track.clips.length < 2) continue
    ref.track.clips.splice(ref.index, 1)
    newTrackFor(p, ref.clip, ref.track).clips.push(ref.clip)
    n++
  }
  pruneEmptyTracks(p)
  return n
}

