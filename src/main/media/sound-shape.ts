/**
 * (0.17) HÌNH DẠNG MỘT TIẾNG ĐỘNG: kêu từ giây nào, to nhất ở giây nào, to cỡ nào. Tiếng trong kho CapCut mỗi bài thu một kiểu (có bài
 * lặng nửa giây đầu, có bài to gấp ba bài khác), không đo thì tiếng vút rơi sau điểm cắt và tiếng to tiếng nhỏ lộn xộn.
 */
import { decodePcmMono, type FfmpegBins } from './ffmpeg'

export interface SoundShape {
  /** giây bắt đầu nghe rõ */
  onset: number
  /** giây to nhất */
  peak: number
  /** độ to của 0,1 giây to nhất (dBFS) */
  db: number
  /** đỉnh sóng, 0 → 1: nhân to quá 1 là rè */
  top: number
}

const RATE = 24_000
const known = new Map<string, Promise<SoundShape | null>>()

/** đo trên mẫu âm thanh đã giải mã (hàm thuần) */
export function shapeOf(pcm: Int16Array, rate: number): SoundShape | null {
  const hop = Math.max(1, Math.round(rate / 100))
  const n = Math.ceil(pcm.length / hop)
  if (!n) return null
  const energy = new Float64Array(n)
  let top = 0
  for (let i = 0; i < pcm.length; i++) {
    const v = Math.abs(pcm[i]) / 32768
    energy[Math.floor(i / hop)] += v * v
    if (v > top) top = v
  }
  /** năng lượng trung bình của `w` khung kể từ khung `i` */
  const over = (i: number, w: number): number => {
    let sum = 0
    for (let k = i; k < Math.min(n, i + w); k++) sum += energy[k]
    return sum / (w * hop)
  }
  let [loud, short, at] = [0, 0, 0]
  for (let i = 0; i < n; i++) {
    loud = Math.max(loud, over(i, 10))
    const e = over(i, 3)
    if (e > short) [short, at] = [e, i]
  }
  if (loud < 1e-8) return null
  let onset = 0
  while (onset < at && over(onset, 3) < short * 0.06) onset++
  return { onset: onset / 100, peak: (at + 1.5) / 100, db: Math.round(100 * Math.log10(loud)) / 10, top: Math.round(top * 1000) / 1000 }
}

/** đo một file, nhớ theo đường dẫn; không đọc được → null (dùng mốc quen của từng loại tiếng) */
export function soundShape(bins: FfmpegBins, path: string): Promise<SoundShape | null> {
  const had = known.get(path)
  if (had) return had
  const job = decodePcmMono(bins, path, RATE).then((pcm) => shapeOf(pcm.subarray(0, RATE * 8), RATE)).catch(() => null)
  known.set(path, job)
  return job
}

/** các bài thu cùng loại trong kho chênh nhau tới 30 dB: đưa về gần mức `want` (dB) cho nghe đều tay (hàm thuần) */
export const evenOut = (s: Pick<SoundShape, 'db'>, want: number): number => Math.min(6, Math.max(0.4, 10 ** ((want - s.db) / 20)))
