/**
 * ĐO HÌNH của clip mẫu bằng FFmpeg (không AI): 1 lượt đọc điểm cảnh + độ sáng từng khung (15 khung/giây, ảnh 160px)
 *  → cắt cứng theo ngưỡng THÍCH NGHI (trung vị + k·MAD: clip nhiều chuyển động vẫn không báo cắt giả),
 *  → hoà tan / mờ dần + thời lượng đo được: dựa vào độ lệch khung YDIF (điểm cảnh của FFmpeg gần như = 0 suốt lúc hoà tan
 *    vì nó đo «thay đổi đột ngột»; YDIF thì nổi thành một bậc cao hơn nền trong suốt đoạn chuyển),
 *  → chớp sáng (độ sáng vọt lên rồi về), → thống kê màu tham chiếu (khớp màu kể cả khi đã xoá clip mẫu).
 * Phần tính toán là hàm thuần (test với dãy số giả).
 */
import type { SampleColorStats } from '@shared/schema/sample'
import { mergeStats, referenceStats } from '../brain/compile/grade'
import { runFfmpegCapture, type FfmpegBins } from '../media/ffmpeg'

/** chỉ đọc tối đa ngần này giây đầu clip mẫu */
export const SAMPLE_MAX_SEC = 180
const FPS = 15

export interface FrameMeta {
  t: number
  /** điểm thay đổi cảnh 0..1 (lavfi.scene_score) */
  scene: number
  /** độ sáng trung bình 0..255 (lavfi.signalstats.YAVG) */
  yavg: number
  /** độ lệch độ sáng trung bình so với khung trước 0..255 (lavfi.signalstats.YDIF); −1 = không đọc được */
  ydif: number
}

/** Đọc log `metadata=print` (scene_score + YAVG) → dãy khung theo thời gian */
export function parseFrameMeta(log: string): FrameMeta[] {
  const out: FrameMeta[] = []
  let cur: FrameMeta | null = null
  for (const line of log.split('\n')) {
    const f = /pts_time:\s*(-?[\d.]+)/.exec(line)
    if (f) {
      const t = Number(f[1])
      if (!cur || Math.abs(cur.t - t) > 1e-6) {
        cur = { t, scene: 0, yavg: -1, ydif: -1 }
        out.push(cur)
      }
      continue
    }
    if (!cur) continue
    const s = /lavfi\.scene_score=([\d.eE+-]+)/.exec(line)
    if (s) cur.scene = Number(s[1]) || 0
    const y = /lavfi\.signalstats\.YAVG=([\d.eE+-]+)/.exec(line)
    if (y) cur.yavg = Number(y[1])
    const d = /lavfi\.signalstats\.YDIF=([\d.eE+-]+)/.exec(line)
    if (d) cur.ydif = Number(d[1])
  }
  return out.filter((m) => Number.isFinite(m.t)).sort((a, b) => a.t - b.t)
}

const median = (xs: number[]): number => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

export interface CutAnalysis {
  /** thời điểm cắt cứng (giây) */
  cuts: number[]
  /** hoà tan / mờ dần: giữa đoạn chuyển + thời lượng */
  dissolves: { t: number; durationSec: number }[]
  /** chớp sáng (giây) */
  flashes: number[]
  /** ngưỡng cắt cứng đã dùng */
  threshold: number
}

/**
 * Tách điểm cắt từ dãy điểm cảnh. Cắt cứng: vượt ngưỡng thích nghi và là đỉnh cục bộ, cách nhau ≥ 0,2 s.
 * Hoà tan: ≥ 3 khung liên tiếp có YDIF cao hơn hẳn nền xung quanh (trung vị ±2 s) mà điểm cảnh vẫn dưới ngưỡng cắt,
 * dài 0,2–2 s, tổng phần vượt nền đủ lớn, không sát điểm cắt cứng.
 */
export function analyzeCuts(frames: FrameMeta[]): CutAnalysis {
  const sc = frames.map((f) => f.scene)
  const med = median(sc)
  const mad = median(sc.map((s) => Math.abs(s - med)))
  const threshold = Math.min(0.5, Math.max(0.2, med + 8 * mad))
  const cuts: number[] = []
  for (let i = 0; i < frames.length; i++) {
    const s = sc[i]
    if (s < threshold || s < (sc[i - 1] ?? 0) || s < (sc[i + 1] ?? 0)) continue
    const t = frames[i].t
    if (t < 0.1 || (cuts.length && t - cuts[cuts.length - 1] < 0.2)) continue
    cuts.push(Math.round(t * 1000) / 1000)
  }
  // chớp sáng: độ sáng vọt ≥ 60 so với trước đó rồi hạ lại trong 0,4 s
  const flashes: number[] = []
  for (let k = 1; k < frames.length; k++) {
    const y0 = frames[k - 1].yavg
    const y = frames[k].yavg
    if (y0 < 0 || y < 0 || y - y0 < 60) continue
    const back = frames.slice(k + 1).find((f) => f.t - frames[k].t <= 0.4 && f.yavg >= 0 && y - f.yavg >= 45)
    if (back && (!flashes.length || frames[k].t - flashes[flashes.length - 1] > 0.3)) flashes.push(Math.round(frames[k].t * 1000) / 1000)
  }
  // hoà tan: YDIF nổi bậc so với nền (trung vị cửa sổ ±2 s)
  const yd = frames.map((f) => f.ydif)
  const W = FPS * 2
  const base = yd.map((_, k) => median(yd.slice(Math.max(0, k - W), k + W + 1).filter((v) => v >= 0)))
  const up = yd.map((v, k) => v >= 0 && sc[k] < threshold && v - base[k] >= 2 && v >= base[k] * 1.6)
  const dissolves: { t: number; durationSec: number }[] = []
  let i = 0
  while (i < frames.length) {
    if (!up[i]) {
      i++
      continue
    }
    let j = i
    let excess = 0
    while (j < frames.length && up[j]) {
      excess += yd[j] - base[j]
      j++
    }
    const a = frames[i].t - 1 / FPS
    const b = frames[j - 1].t
    const dur = b - a
    const nearCut = cuts.some((c) => c > a - 0.15 && c < b + 0.15) || flashes.some((f) => f > a - 0.2 && f < b + 0.2)
    if (j - i >= 3 && dur >= 0.2 && dur <= 2 && excess >= 10 && !nearCut) dissolves.push({ t: Math.round(((a + b) / 2) * 1000) / 1000, durationSec: Math.round(dur * 100) / 100 })
    i = j
  }
  return { cuts, dissolves, flashes, threshold }
}

/** Đo điểm cảnh + độ sáng từng khung (tối đa SAMPLE_MAX_SEC giây đầu) */
export async function frameMeta(bins: FfmpegBins, path: string, signal?: AbortSignal): Promise<FrameMeta[]> {
  const log = await runFfmpegCapture(
    bins,
    [
      '-t', String(SAMPLE_MAX_SEC), '-i', path, '-an', '-sn',
      '-vf', `fps=${FPS},scale=160:-2,select='gte(scene,0)',signalstats,metadata=print:key=lavfi.scene_score,metadata=print:key=lavfi.signalstats.YAVG,metadata=print:key=lavfi.signalstats.YDIF`,
      '-f', 'null', '-',
    ],
    signal,
  )
  return parseFrameMeta(log)
}

/** Nhịp 3 giây đầu (hook) */
export function hookShotSec(cuts: number[], durSec: number): number | undefined {
  const end = Math.min(3, durSec)
  const n = cuts.filter((c) => c < end).length
  return n ? Math.round((end / (n + 1)) * 100) / 100 : undefined
}

/** Thống kê màu tham chiếu của clip mẫu (~8 khung) */
export async function sampleColor(bins: FfmpegBins, path: string, durSec: number, signal?: AbortSignal): Promise<SampleColorStats | null> {
  const n = 8
  const times = Array.from({ length: n }, (_, i) => Math.min(SAMPLE_MAX_SEC, durSec) * (0.05 + (0.9 * (i + 0.5)) / n))
  return referenceStats(bins, path, times, signal)
}

/** Gộp thống kê màu nhiều clip mẫu */
export function mergeColor(list: (SampleColorStats | null)[]): SampleColorStats | null {
  return mergeStats(list.filter((x): x is SampleColorStats => Boolean(x)))
}
