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

/**
 * Chia lời thành từng lần hiện phụ đề theo số ký tự / dòng. «Edit theo mẫu»: `words` = số chữ mỗi lần hiện học từ mẫu
 * (vd 2–4 chữ kiểu TikTok) → cụm dài hơn `max` chữ được chia đều, mỗi phần không ít hơn `min` chữ nếu được.
 */
export function chunkNarration(text: string, maxCharsPerLine: number, maxLines: number, words?: { min: number; max: number }): string[] {
  const chunks = chunkByChars(text, maxCharsPerLine, maxLines)
  return words ? chunks.flatMap((c) => splitWords(c, words.min, words.max)) : chunks
}

/** Chia một cụm thành các phần ≤ max chữ, dài đều nhau (vd 7 chữ, max 4 → 4 + 3; không ra 4 + 3 + 0) */
export function splitWords(chunk: string, min: number, max: number): string[] {
  const w = chunk.split(/\s+/).filter(Boolean)
  const hi = Math.max(1, Math.round(max))
  if (w.length <= hi) return w.length ? [w.join(' ')] : []
  let n = Math.ceil(w.length / hi)
  // phần quá ngắn (< min) → bớt số phần nếu vẫn không vượt max nhiều (+1 chữ)
  while (n > 1 && Math.floor(w.length / n) < Math.max(1, min) && Math.ceil(w.length / (n - 1)) <= hi + 1) n--
  const out: string[] = []
  let i = 0
  for (let k = 0; k < n; k++) {
    const size = Math.round((w.length - i) / (n - k))
    out.push(w.slice(i, i + size).join(' '))
    i += size
  }
  return out
}

function chunkByChars(text: string, maxCharsPerLine: number, maxLines: number): string[] {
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
      // cụm vẫn quá dài → chia thành các phần dài ĐỀU nhau theo từ (0.9.4: không còn phần đuôi 1 chữ lẻ kiểu «TUẦN,»)
      const parts = splitBalanced(ph.split(/\s+/).filter(Boolean), limit)
      out.push(...parts.slice(0, -1))
      buf = parts[parts.length - 1] ?? ''
    }
    if (buf) out.push(buf)
  }
  return out
}

/**
 * (0.9.4) Chia dãy chữ thành ít phần nhất mà mỗi phần ≤ `limit` ký tự, các phần dài gần bằng nhau (quy hoạch động).
 * VD «chỉ trong một tuần,» (giới hạn 16) → «chỉ trong» + «một tuần,» thay vì «chỉ trong một» + «tuần,».
 */
export function splitBalanced(words: string[], limit: number): string[] {
  const W = words.length
  if (!W) return []
  const total = words.join(' ').length
  const lenOf = (i: number, j: number): number => words.slice(i, j).join(' ').length
  for (let n = Math.max(1, Math.ceil(total / limit)); n <= W; n++) {
    const target = total / n
    // best[k][i]: chi phí nhỏ nhất chia i chữ đầu thành k phần; from[k][i]: chỗ bắt đầu phần cuối
    const best = Array.from({ length: n + 1 }, () => new Array<number>(W + 1).fill(Infinity))
    const from = Array.from({ length: n + 1 }, () => new Array<number>(W + 1).fill(-1))
    best[0][0] = 0
    for (let k = 1; k <= n; k++)
      for (let i = k; i <= W; i++)
        for (let j = k - 1; j < i; j++) {
          if (best[k - 1][j] === Infinity) continue
          const len = lenOf(j, i)
          if (len > limit && i - j > 1) continue
          const c = best[k - 1][j] + (len - target) ** 2
          if (c < best[k][i]) {
            best[k][i] = c
            from[k][i] = j
          }
        }
    if (best[n][W] === Infinity) continue
    const out: string[] = []
    let i = W
    for (let k = n; k >= 1; k--) {
      const j = from[k][i]
      out.unshift(words.slice(j, i).join(' '))
      i = j
    }
    return out
  }
  return words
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
