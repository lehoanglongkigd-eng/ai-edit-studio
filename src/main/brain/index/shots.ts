/**
 * CHIA SHOT (không cần AI): điểm cắt cảnh + điểm "đẹp" từng nửa giây (analyzeVideo) → các shot,
 * mỗi shot có điểm chất lượng và các ĐOẠN DÙNG ĐƯỢC (bỏ đoạn tối/nhoè/đứng yên, chừa mép điểm cắt).
 * Kết quả là shot "thô" (source: 'heuristic'); nhật ký hình (shot-log) sẽ điền loại shot, mô tả, mã SP.
 */
import type { Shot, ShotType } from '@shared/brain/media-index'

export interface AnalysisLike {
  step: number
  duration: number
  scores: number[]
  cuts: number[]
}

export interface RawShot {
  in: number
  out: number
  score: number
  usable: [number, number][]
  dark: boolean
}

const r2 = (v: number): number => Math.round(v * 100) / 100

/** Ghép shot quá ngắn (< minLen) vào shot bên cạnh; chia shot quá dài (> maxLen) thành các phần đều nhau */
export function shotBounds(cuts: number[], durSec: number, minLen = 0.8, maxLen = 12): [number, number][] {
  const pts = [0, ...cuts.filter((c) => c > 0.05 && c < durSec - 0.05).sort((a, b) => a - b), durSec]
  let segs: [number, number][] = []
  for (let i = 0; i + 1 < pts.length; i++) if (pts[i + 1] - pts[i] > 0.01) segs.push([pts[i], pts[i + 1]])
  // ghép đoạn ngắn
  let changed = true
  while (changed && segs.length > 1) {
    changed = false
    const k = segs.findIndex(([a, b]) => b - a < minLen)
    if (k >= 0) {
      const left = k > 0 ? segs[k - 1] : null
      const right = k + 1 < segs.length ? segs[k + 1] : null
      // ghép vào bên ngắn hơn (giữ shot dài nguyên vẹn hơn)
      if (left && (!right || left[1] - left[0] <= right[1] - right[0])) {
        segs.splice(k - 1, 2, [left[0], segs[k][1]])
      } else if (right) {
        segs.splice(k, 2, [segs[k][0], right[1]])
      }
      changed = true
    }
  }
  // chia đoạn dài
  const out: [number, number][] = []
  for (const [a, b] of segs) {
    const n = Math.max(1, Math.ceil((b - a) / maxLen - 1e-9))
    for (let i = 0; i < n; i++) out.push([r2(a + ((b - a) * i) / n), r2(a + ((b - a) * (i + 1)) / n)])
  }
  segs = out
  return segs
}

/** Các đoạn liên tục có điểm ≥ ngưỡng, dài ≥ minLen, chừa mép `edge` giây ở hai đầu shot */
export function usableRanges(scores: number[], step: number, a: number, b: number, thr = 0.45, minLen = 1, edge = 0.12): [number, number][] {
  const lo = a + edge
  const hi = b - edge
  if (hi - lo < 0.3) return []
  const res: [number, number][] = []
  let start: number | null = null
  const i0 = Math.max(0, Math.floor(lo / step))
  const i1 = Math.min(scores.length - 1, Math.ceil(hi / step) - 1)
  for (let i = i0; i <= i1 + 1; i++) {
    const ok = i <= i1 && (scores[i] ?? 0) >= thr
    const t = Math.min(hi, Math.max(lo, i * step))
    if (ok && start === null) start = t
    if (!ok && start !== null) {
      const end = Math.min(hi, Math.max(lo, i * step))
      if (end - start >= Math.min(minLen, hi - lo - 0.01)) res.push([r2(start), r2(end)])
      start = null
    }
  }
  return res
}

/** Shot thô từ kết quả phân tích video */
export function rawShots(an: AnalysisLike, durSec?: number): RawShot[] {
  const dur = durSec && durSec > 0 ? durSec : an.duration
  if (!(dur > 0)) return []
  return shotBounds(an.cuts, dur).map(([a, b]) => {
    const i0 = Math.max(0, Math.floor(a / an.step))
    const i1 = Math.max(i0, Math.min(an.scores.length - 1, Math.ceil(b / an.step) - 1))
    const xs = an.scores.slice(i0, i1 + 1)
    const mean = xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : 0.5
    // scoreSample: tối (<35) → nhân 0.2 ⇒ điểm < 0.2
    const dark = xs.length > 0 && xs.filter((v) => v < 0.2).length / xs.length > 0.6
    return { in: r2(a), out: r2(b), score: Math.round(mean * 1000) / 1000, usable: usableRanges(an.scores, an.step, a, b), dark }
  })
}

/** Shot heuristic hoàn chỉnh (khi không có nhật ký hình AI) */
/** Loại shot đoán từ Mắt Thần khi không có nhật ký hình AI */
export function eyeShotType(eyeRole?: string): ShotType | undefined {
  switch (eyeRole) {
    case 'product':
      return 'product-closeup'
    case 'scene':
      return 'lifestyle'
    case 'graphic':
      return 'graphic'
    default:
      return undefined
  }
}

export function heuristicShots(mediaId: string, raw: RawShot[], o: { host?: boolean; people?: boolean; faceBand?: Shot['faceBand']; type?: ShotType } = {}): Shot[] {
  return raw.map((r, i) => ({
    id: `${mediaId}#${i}`,
    in: r.in,
    out: r.out,
    type: o.host ? 'host' : (o.type ?? 'other'),
    summary: '',
    codes: [],
    quality: { score: r.score, ...(r.dark ? { dark: true } : {}) },
    usable: r.usable.length ? r.usable : r.out - r.in >= 0.6 ? [[r.in, r.out]] : [],
    faceBand: o.faceBand ?? null,
    people: Boolean(o.people || o.host),
    source: 'heuristic',
  }))
}

/** Dải dọc của mặt người theo hộp mặt [x, y, w, h] (0..1, gốc trên-trái) */
export function faceBandOf(box?: number[]): Shot['faceBand'] {
  if (!box || box.length < 4) return null
  const cy = box[1] + box[3] / 2
  return cy < 0.4 ? 'top' : cy > 0.66 ? 'bottom' : 'middle'
}
