/**
 * (0.9.6) TRÍ NHỚ CỦA LƯỢT «mỗi video một hook» — mỗi video là một job riêng (chạy lần lượt), trước đây mỗi job bắt đầu với
 * sổ «đã dùng» trống nên 5 video dễ chọn cùng cảnh, cùng mở đầu, cùng đoạn lời. Job sau đọc những gì các video khác của
 * lượt đã chọn (lưu trong `variant.picks`, còn sau khi app mở lại) để tự né — không cần người dùng bật gì.
 * Hàm thuần.
 */
import type { JobState, SpeechPick } from '@shared/templates/job'

export interface BatchPicks {
  /** khoá khoảnh khắc → số video đã dùng */
  moments: Map<string, number>
  /** clip đã làm cảnh mở đầu */
  hookClips: Set<string>
  /** cảnh mở đầu cụ thể (clip + giây) */
  hooks: { clipId: string; from: number }[]
  /** đoạn lời «giọng của mẫu» các video khác đã dùng */
  speech: SpeechPick[]
  /** bài nhạc đã dùng */
  tracks: Set<string>
  /** số video khác của lượt đã dựng xong (có dữ liệu) */
  videos: number
}

export const emptyPicks = (): BatchPicks => ({ moments: new Map(), hookClips: new Set(), hooks: [], speech: [], tracks: new Set(), videos: 0 })

/** gom lựa chọn của các video KHÁC cùng lượt với `self` (mọi vị trí trong lượt — dựng lại video 2 cũng né video 3, 4…) */
export function batchPicks(self: Pick<JobState, 'id' | 'job'>, all: Iterable<JobState>): BatchPicks {
  const out = emptyPicks()
  const id = self.job.batch?.id
  if (!id) return out
  for (const o of all) {
    if (o.id === self.id || o.job.batch?.id !== id) continue
    for (const v of o.variants) {
      const p = v.picks
      if (!p && !v.music) continue
      out.videos++
      for (const k of p?.moments ?? []) out.moments.set(k, (out.moments.get(k) ?? 0) + 1)
      if (p?.hook) {
        out.hookClips.add(p.hook.clipId)
        out.hooks.push(p.hook)
      }
      out.speech.push(...(p?.speech ?? []))
      if (v.music?.path) out.tracks.add(v.music.path)
    }
  }
  return out
}

/** phần trùng (giây) của hai khoảng */
const overlap = (a: { in: number; out: number }, b: { in: number; out: number }): number => Math.max(0, Math.min(a.out, b.out) - Math.max(a.in, b.in))

/** đoạn lời trùng phần lớn (≥ 50% đoạn ngắn hơn) một đoạn đã dùng */
export function speechReused(seg: { clipId: string; in: number; out: number }, used: SpeechPick[]): boolean {
  return used.some((u) => u.clipId === seg.clipId && overlap(seg, u) >= 0.5 * Math.min(seg.out - seg.in, u.out - u.in))
}
