/** Chia lời thoại thành các dòng phụ đề & căn thời gian (theo mốc từ nếu có) */
import { normalizeVi, splitSentences } from './text-vi'
import { leansOn, wordPairs } from './vi-words'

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
 * (0.13) chỗ ngắt tránh rơi vào giữa một từ ghép («sự / cố», «bắt / đầu») và tránh để chữ nối («và», «quá», «không») đứng cuối cụm.
 */
export function chunkNarration(text: string, maxCharsPerLine: number, maxLines: number, words?: { min: number; max: number }): string[] {
  const glued = wordPairs(text)
  const chunks = chunkByChars(text, maxCharsPerLine, maxLines, glued)
  return words ? chunks.flatMap((c) => splitWords(c, words.min, words.max, glued)) : chunks
}

/** hai chữ liền nhau là một từ → tránh ngắt ở giữa */
type Glued = (a: string, b: string) => boolean

/** chia W chữ thành đúng n phần có tổng chi phí nhỏ nhất (quy hoạch động); chi phí Infinity = không được phép */
function cheapest(W: number, n: number, cost: (from: number, to: number) => number): { cost: number; at: [number, number][] } | null {
  // best[k][i]: chi phí nhỏ nhất chia i chữ đầu thành k phần; from[k][i]: chỗ bắt đầu phần cuối
  const best = Array.from({ length: n + 1 }, () => new Array<number>(W + 1).fill(Infinity))
  const from = Array.from({ length: n + 1 }, () => new Array<number>(W + 1).fill(-1))
  best[0][0] = 0
  for (let k = 1; k <= n; k++)
    for (let i = k; i <= W; i++)
      for (let j = k - 1; j < i; j++) {
        if (best[k - 1][j] === Infinity) continue
        const c = best[k - 1][j] + cost(j, i)
        if (c < best[k][i]) {
          best[k][i] = c
          from[k][i] = j
        }
      }
  if (best[n][W] === Infinity) return null
  const at: [number, number][] = []
  for (let k = n, i = W; k >= 1; k--) {
    const j = from[k][i]
    at.unshift([j, i])
    i = j
  }
  return { cost: best[n][W], at }
}

/** Chia một cụm thành các phần ≤ max chữ, dài đều nhau (vd 7 chữ, max 4 → 4 + 3; không ra 4 + 3 + 0) */
export function splitWords(chunk: string, min: number, max: number, glued?: Glued): string[] {
  const w = chunk.split(/\s+/).filter(Boolean)
  const hi = Math.max(1, Math.round(max))
  if (w.length <= hi) return w.length ? [w.join(' ')] : []
  let n = Math.ceil(w.length / hi)
  // phần quá ngắn (< min) → bớt số phần nếu vẫn không vượt max nhiều (+1 chữ)
  while (n > 1 && Math.floor(w.length / n) < Math.max(1, min) && Math.ceil(w.length / (n - 1)) <= hi + 1) n--
  const at: [number, number][] = []
  let i = 0
  for (let k = 0; k < n; k++) {
    const size = Math.round((w.length - i) / (n - k))
    at.push([i, i + size])
    i += size
  }
  const ugly = (j: number): number => (!glued || j <= 0 ? 0 : glued(w[j - 1], w[j]) ? 3 : leansOn(w[j - 1]) ? 1.2 : 0)
  let parts = at
  if (at.some(([j]) => ugly(j))) {
    // ngắt đều thì đứt một từ → lệch một hai chữ, hoặc thêm một phần, miễn mỗi phần vẫn đọc được
    const cap = Math.max(hi, ...at.map(([a, b]) => b - a))
    const cost = (m: number) => (a: number, b: number): number => (b - a > cap ? Infinity : (b - a - w.length / m) ** 2 + (b - a < min ? 4 : 0) + ugly(a))
    const total = at.reduce((s, [a, b]) => s + cost(n)(a, b), 0)
    const tries = [cheapest(w.length, n, cost(n)), cheapest(w.length, n + 1, cost(n + 1))].flatMap((r, k) => (r ? [{ at: r.at, cost: r.cost + 2.5 * k }] : []))
    const better = tries.sort((a, b) => a.cost - b.cost)[0]
    if (better && better.cost < total) parts = better.at
  }
  return parts.map(([a, b]) => w.slice(a, b).join(' '))
}

/** dài bao nhiêu ký tự, không tính dấu câu cuối (hẹp, không đáng để đẩy cả chữ sang cụm sau) */
const inkLen = (s: string): number => s.replace(/[,.;:!?…]+$/, '').length

function chunkByChars(text: string, maxCharsPerLine: number, maxLines: number, glued?: Glued): string[] {
  const limit = maxCharsPerLine * maxLines
  const out: string[] = []
  for (const sentence of splitSentences(text)) {
    if (inkLen(sentence) <= limit) {
      out.push(sentence)
      continue
    }
    const phrases = sentence.split(/(?<=[,;:–—])\s+/)
    let buf = ''
    for (const ph of phrases) {
      if (inkLen(buf ? `${buf} ${ph}` : ph) <= limit) {
        buf = buf ? `${buf} ${ph}` : ph
        continue
      }
      if (buf) out.push(buf)
      buf = ''
      if (inkLen(ph) <= limit) {
        buf = ph
        continue
      }
      // cụm vẫn quá dài → chia thành các phần dài ĐỀU nhau theo từ (0.9.4: không còn phần đuôi 1 chữ lẻ kiểu «TUẦN,»)
      const parts = splitBalanced(ph.split(/\s+/).filter(Boolean), limit, glued)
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
 * `glued`: ngắt giữa một từ ghép thì bị phạt, thà các phần lệch nhau vài chữ.
 */
export function splitBalanced(words: string[], limit: number, glued?: Glued): string[] {
  const W = words.length
  if (!W) return []
  // tính sẵn cho từng chữ: lời dài không dấu câu (vài trăm chữ) vẫn chia trong chớp mắt
  const start = [0]
  for (const w of words) start.push(start[start.length - 1] + w.length + 1)
  const tail = words.map((w) => w.length - inkLen(w))
  const lenOf = (i: number, j: number): number => start[j] - start[i] - 1 - tail[j - 1]
  const torn = words.map((w, j) => j > 0 && Boolean(glued?.(words[j - 1], w)))
  const lean = words.map((_, j) => j > 0 && Boolean(glued) && leansOn(words[j - 1]))
  const total = start[W] - 1
  let first: { at: [number, number][]; torn: number } | null = null
  for (let n = Math.max(1, Math.ceil(lenOf(0, W) / limit)); n <= W; n++) {
    const target = total / n
    const tear = Math.max(72, (target * 0.7) ** 2)
    const r = cheapest(W, n, (j, i) => {
      const len = lenOf(j, i)
      if (len > limit && i - j > 1) return Infinity
      // chữ nối đứng cuối cụm trước, hay cụm chỉ có một chữ, đều khó coi nhưng còn hơn cắt đôi một từ
      const ugly = torn[j] ? tear : lean[j] ? tear * 0.4 : 0
      return (len - target) ** 2 + ugly + (glued && i - j === 1 ? tear / 6 : 0)
    })
    if (!r) continue
    const now = { at: r.at, torn: r.at.filter(([j]) => torn[j]).length }
    // ít phần nhất mà phải cắt đôi một từ → thử thêm một phần, đỡ được từ nào thì lấy
    if (!first && now.torn) {
      first = now
      continue
    }
    const pick = first && first.torn <= now.torn ? first : now
    return pick.at.map(([j, i]) => words.slice(j, i).join(' '))
  }
  return first ? first.at.map(([j, i]) => words.slice(j, i).join(' ')) : words
}

/** Ngắt dòng mềm cho phụ đề 2 dòng (cân bằng độ dài) */
export function balanceLines(text: string, maxCharsPerLine: number, maxLines: number): string {
  if (text.length <= maxCharsPerLine || maxLines < 2) return text
  const words = text.split(' ')
  const glued = wordPairs()
  let best = text
  let bestDiff = Infinity
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' ')
    const b = words.slice(i).join(' ')
    if (a.length > maxCharsPerLine * 1.15 || b.length > maxCharsPerLine * 1.15) continue
    // xuống dòng giữa một từ ghép thì thà hai dòng lệch nhau một chút
    const diff = Math.abs(a.length - b.length) + (glued(words[i - 1], words[i]) ? 8 : leansOn(words[i - 1]) ? 4 : 0)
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
