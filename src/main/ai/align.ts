/**
 * CĂN LỜI KỊCH BẢN ↔ VOICE
 *  - Có ASR (mốc từng từ): so khớp tham lam có cửa sổ trượt trên âm tiết đã chuẩn hoá.
 *  - Không có ASR: chia theo số âm tiết (+ trọng số ngắt câu), rồi "hít" ranh giới vào
 *    khoảng lặng gần nhất phát hiện bằng FFmpeg silencedetect → cắt voice không bị cụt chữ.
 */
import { countSyllables, normalizeVi, splitSentences } from '@shared/text-vi'

export interface AsrWord {
  text: string
  /** giây */
  start: number
  end: number
}

export interface Span {
  start: number
  end: number
}

const toks = (s: string): string[] => {
  const n = normalizeVi(s)
  return n ? n.split(' ') : []
}

/** Tách "từ" ASR nhiều âm tiết thành từng âm tiết, chia đều thời gian */
export function explodeWords(words: AsrWord[]): AsrWord[] {
  const out: AsrWord[] = []
  for (const w of words) {
    const parts = toks(w.text)
    if (!parts.length) continue
    const d = (w.end - w.start) / parts.length
    parts.forEach((p, i) => out.push({ text: p, start: w.start + i * d, end: w.start + (i + 1) * d }))
  }
  return out
}

/** Trả về khoảng [start, end] (giây, theo voice) cho từng phân cảnh + tỉ lệ từ khớp được */
export function alignWithWords(narrations: string[], words: AsrWord[], totalSec: number): { spans: Span[]; matchedRatio: number } {
  const asr = explodeWords(words)
  const script: { t: string; scene: number }[] = []
  narrations.forEach((n, i) => toks(n).forEach((t) => script.push({ t, scene: i })))
  const first: (number | null)[] = narrations.map(() => null)
  const last: (number | null)[] = narrations.map(() => null)
  let j = 0
  let matched = 0
  let misses = 0
  for (const s of script) {
    let found = -1
    const win = misses > 8 ? 80 : 14
    for (let k = j; k < Math.min(asr.length, j + win); k++) {
      if (asr[k].text === s.t) {
        found = k
        break
      }
    }
    if (found >= 0) {
      matched++
      misses = 0
      j = found + 1
      if (first[s.scene] === null) first[s.scene] = asr[found].start
      last[s.scene] = asr[found].end
    } else {
      misses++
    }
  }
  const syl = narrations.map((n) => Math.max(1, countSyllables(n)))
  // nội suy cho phân cảnh không khớp từ nào
  const starts: number[] = []
  const ends: number[] = []
  for (let i = 0; i < narrations.length; i++) {
    if (first[i] !== null && last[i] !== null) {
      starts[i] = first[i] as number
      ends[i] = last[i] as number
    }
  }
  for (let i = 0; i < narrations.length; i++) {
    if (starts[i] !== undefined) continue
    let a = i - 1
    while (a >= 0 && ends[a] === undefined) a--
    let b = i + 1
    while (b < narrations.length && starts[b] === undefined) b++
    const from = a >= 0 ? ends[a] : 0
    const to = b < narrations.length ? starts[b] : totalSec
    const group = syl.slice(a + 1, b)
    const sum = group.reduce((x, y) => x + y, 0)
    let acc = from
    for (let k = a + 1; k < b; k++) {
      const d = ((to - from) * syl[k]) / Math.max(1, sum)
      starts[k] = acc
      ends[k] = acc + d
      acc += d
    }
  }
  return { spans: contiguous(starts, ends, totalSec), matchedRatio: script.length ? matched / script.length : 0 }
}

/** Ranh giới giữa hai phân cảnh = giữa khoảng nghỉ; đầu = 0, cuối = hết voice */
function contiguous(starts: number[], ends: number[], totalSec: number): Span[] {
  const n = starts.length
  const out: Span[] = []
  let prev = 0
  for (let i = 0; i < n; i++) {
    const end = i === n - 1 ? totalSec : Math.max(prev + 0.05, (ends[i] + Math.max(ends[i], starts[i + 1])) / 2)
    out.push({ start: prev, end: Math.min(totalSec, end) })
    prev = Math.min(totalSec, end)
  }
  return out
}

/** Chia theo âm tiết + trọng số ngắt câu, sau đó hít vào khoảng lặng gần nhất */
export function alignProportional(narrations: string[], totalSec: number, silences: Span[] = []): Span[] {
  const weights = narrations.map((n) => Math.max(1, countSyllables(n) + 1.5 * splitSentences(n).length))
  const sum = weights.reduce((a, b) => a + b, 0)
  const bounds: number[] = [0]
  let acc = 0
  for (let i = 0; i < weights.length - 1; i++) {
    acc += weights[i]
    bounds.push((totalSec * acc) / sum)
  }
  bounds.push(totalSec)
  if (silences.length) {
    const avg = totalSec / Math.max(1, narrations.length)
    const reach = Math.max(1.5, avg * 0.3)
    for (let i = 1; i < bounds.length - 1; i++) {
      let best: number | null = null
      let bestScore = -Infinity
      for (const s of silences) {
        const mid = (s.start + s.end) / 2
        const dist = Math.abs(mid - bounds[i])
        if (dist > reach) continue
        const score = Math.min(1, s.end - s.start) - dist / reach
        if (score > bestScore) {
          bestScore = score
          best = mid
        }
      }
      if (best !== null && best > bounds[i - 1] + 0.2 && best < bounds[i + 1] - 0.2) bounds[i] = best
    }
  }
  const out: Span[] = []
  for (let i = 0; i < narrations.length; i++) out.push({ start: bounds[i], end: bounds[i + 1] })
  return out
}

/** Ước lượng thời lượng đọc khi chưa có voice (giây) */
export function estimateSpeechSec(narration: string, syllablesPerSec: number): number {
  const syl = countSyllables(narration)
  const pauses = splitSentences(narration).length * 0.35
  return syl / syllablesPerSec + pauses
}
