/**
 * BỘ LỌC "BỊA" CỦA WHISPER — chạy trên từng đoạn ngắn đã nhận lời:
 *  - câu khuôn mẫu Whisper hay sinh trên khoảng lặng/ồn ("hãy subscribe cho kênh…", "cảm ơn các bạn đã theo dõi…")
 *  - chuỗi từ dồn cùng một mốc (người thật không nói nhanh vậy)
 *  - xác suất token thấp, tốc độ nói bất thường
 *  - cùng một câu y hệt xuất hiện ở ≥ 3 file khác nhau
 * KHÔNG gộp câu lặp lại: host thường nói một câu nhiều lần trong cùng file (đó là các lần thử thật).
 */
import type { TranscriptFlag } from '@shared/brain/media-index'
import { countSyllables } from '@shared/text-vi'
import type { AsrWord } from '../../ai/align'
import { dropHallucinations, tokens } from '../../ai/takes'

/** Cụm khuôn mẫu (đã bỏ dấu, chữ thường) — có là coi như bịa */
const HALLU_PATTERNS: RegExp[] = [
  /\bsubscribe\b/,
  /\bghien mi go\b/,
  /\blalaschool\b/,
  /\bcam on cac ban da (theo doi|xem|lang nghe)\b/,
  /\bhen gap lai (cac ban )?(trong|o) (nhung )?video\b/,
  /\bdang ky kenh\b/,
  /\bkhong bo lo nhung video\b/,
  /\bnhan nut (like|chuong|dang ky)\b/,
  /\blike (va|and) share\b/,
  /\bvideo hap dan\b/,
  /\bthanks? for watching\b/,
]

const fold = (s: string): string => tokens(s).join(' ')

export function hallucinatedText(text: string): boolean {
  const t = fold(text)
  return HALLU_PATTERNS.some((r) => r.test(t))
}

export interface GuardResult {
  words: AsrWord[]
  flags: TranscriptFlag[]
  /** số từ thật còn lại */
  real: number
}

/** Kiểm tra một đoạn: bỏ từ bịa, gắn cờ. `durSec` = độ dài đoạn âm thanh có tiếng */
export function guardChunk(words: AsrWord[], meanP: number | null, durSec: number): GuardResult {
  const flags: TranscriptFlag[] = []
  let kept = dropHallucinations([words])[0]
  const text = kept.map((w) => w.text).join(' ')
  if (hallucinatedText(text)) {
    // cụm khuôn mẫu còn sót (dropHallucinations chỉ cắt theo từ neo) → bỏ cả đoạn
    kept = []
  }
  if (kept.length < words.length * 0.6 && words.length >= 3) flags.push('hallucination')
  if (meanP != null && meanP < 0.45 && kept.length) flags.push('lowconf')
  const syl = countSyllables(kept.map((w) => w.text).join(' '))
  const rate = durSec > 0.3 ? syl / durSec : 0
  if (kept.length && rate > 9.5) flags.push('lowconf')
  return { words: kept, flags: [...new Set(flags)], real: kept.length }
}

/** Câu y hệt (≥ 4 token) ở ≥ 3 file khác nhau → bịa (người thật không nói y hệt từng chữ ở mọi lần quay) */
export function crossFileRepeats(files: { text: string }[][]): Set<string> {
  const files4 = new Map<string, Set<number>>()
  files.forEach((chunks, fi) => {
    for (const c of chunks) {
      const k = fold(c.text)
      if (k.split(' ').length < 4) continue
      const set = files4.get(k) ?? new Set<number>()
      set.add(fi)
      files4.set(k, set)
    }
  })
  return new Set([...files4].filter(([, s]) => s.size >= 3).map(([k]) => k))
}

export const chunkKey = fold

/** Độ giống nhau của hai câu theo token (Dice trên tập token) */
export function textSimilarity(a: string, b: string): number {
  const ta = tokens(a)
  const tb = tokens(b)
  if (!ta.length || !tb.length) return 0
  const cb = new Map<string, number>()
  for (const t of tb) cb.set(t, (cb.get(t) ?? 0) + 1)
  let common = 0
  for (const t of ta) {
    const n = cb.get(t) ?? 0
    if (n > 0) {
      common++
      cb.set(t, n - 1)
    }
  }
  return (2 * common) / (ta.length + tb.length)
}
