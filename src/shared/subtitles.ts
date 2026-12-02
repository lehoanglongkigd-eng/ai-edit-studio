/** Chia lời thoại thành các dòng phụ đề & căn thời gian (theo mốc từ nếu có) */
import { normalizeVi, splitSentences } from './text-vi'

export interface TimedWord {
  text: string
  /** µs trên timeline */
  start: number
  end: number
}

export interface SubtitleChunk {
  text: string
  start: number
  end: number
}

export function chunkNarration(text: string, maxCharsPerLine: number, maxLines: number): string[] {
  const limit = maxCharsPerLine * maxLines
  const out: string[] = []
  for (const sentence of splitSentences(text)) {
    if (sentence.length <= limit) {
      out.push(sentence)
      continue
    }
    const phrases = sentence.split(/(?<=[,;:–—])\s+/)
    let buf = ''
    for (const ph of phrases) {
      if ((buf ? `${buf} ${ph}` : ph).length <= limit) {
        buf = buf ? `${buf} ${ph}` : ph
        continue
      }
      if (buf) out.push(buf)
      buf = ''
      if (ph.length <= limit) {
        buf = ph
        continue
      }
      // cụm vẫn quá dài → đóng gói theo từ
      for (const w of ph.split(/\s+/)) {
        if ((buf ? `${buf} ${w}` : w).length > limit && buf) {
          out.push(buf)
          buf = w
        } else {
          buf = buf ? `${buf} ${w}` : w
        }
      }
    }
    if (buf) out.push(buf)
  }
  return out
}

/** Ngắt dòng mềm cho phụ đề 2 dòng (cân bằng độ dài) */
export function balanceLines(text: string, maxCharsPerLine: number, maxLines: number): string {
  if (text.length <= maxCharsPerLine || maxLines < 2) return text
  const words = text.split(' ')
  let best = text
  let bestDiff = Infinity
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' ')
    const b = words.slice(i).join(' ')
    if (a.length > maxCharsPerLine * 1.15 || b.length > maxCharsPerLine * 1.15) continue
    const diff = Math.abs(a.length - b.length)
    if (diff < bestDiff) {
      bestDiff = diff
      best = `${a}\n${b}`
    }
  }
  return best
}

export function timeChunks(chunks: string[], start: number, end: number, words?: TimedWord[]): SubtitleChunk[] {
  const out: SubtitleChunk[] = []
  if (!chunks.length || end <= start) return out
  if (words && words.length) {
    const ws = words.map((w) => ({ ...w, n: normalizeVi(w.text) })).filter((w) => w.n)
    let j = 0
    for (const c of chunks) {
      const toks = normalizeVi(c).split(' ').filter(Boolean)
      let firstW: number | null = null
      let lastW: number | null = null
      for (const t of toks) {
        for (let k = j; k < Math.min(ws.length, j + 10); k++) {
          if (ws[k].n === t || ws[k].n.split(' ').includes(t)) {
            if (firstW === null) firstW = ws[k].start
            lastW = ws[k].end
            j = k + 1
            break
          }
        }
      }
      out.push({ text: c, start: firstW ?? NaN, end: lastW ?? NaN })
    }
    // nội suy chỗ thiếu
    for (let i = 0; i < out.length; i++) {
      if (!Number.isNaN(out[i].start)) continue
      const prevEnd = i > 0 && !Number.isNaN(out[i - 1].end) ? out[i - 1].end : start
      let k = i
      while (k < out.length && Number.isNaN(out[k].start)) k++
      const nextStart = k < out.length ? out[k].start : end
      const step = (nextStart - prevEnd) / (k - i)
      for (let m = i; m < k; m++) {
        out[m].start = prevEnd + step * (m - i)
        out[m].end = prevEnd + step * (m - i + 1)
      }
    }
  } else {
    const total = chunks.reduce((a, c) => a + c.length + 4, 0)
    let t = start
    for (const c of chunks) {
      const d = ((end - start) * (c.length + 4)) / total
      out.push({ text: c, start: t, end: t + d })
      t += d
    }
  }
  // làm liền mạch, tối thiểu 0,5s, không chồng lấn
  for (let i = 0; i < out.length; i++) {
    const next = out[i + 1]
    if (next && next.start - out[i].end < 300_000) out[i].end = next.start
    if (out[i].end - out[i].start < 500_000) out[i].end = Math.min(next ? next.start : end, out[i].start + 500_000)
    out[i].start = Math.round(out[i].start)
    out[i].end = Math.round(Math.max(out[i].start + 1, out[i].end))
  }
  return out
}
