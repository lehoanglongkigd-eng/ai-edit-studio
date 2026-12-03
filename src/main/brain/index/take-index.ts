/**
 * CHỈ MỤC LẦN QUAY — với mỗi câu kịch bản, tìm MỌI lần host nói câu đó trong toàn bộ source:
 *  - so khớp cục bộ (kiểu Smith-Waterman) trên chuỗi token đã bỏ dấu, chịu lỗi nhận dạng (xeo↔sale, like↔live…)
 *  - một file có thể chứa nhiều lần thử của cùng câu (nói hỏng → nói lại) → mỗi lần là một ứng viên
 *  - chấm điểm: độ phủ câu, trôi chảy (ít vấp/lặp/ngắt), đủ câu, lần quay sau được ưu tiên nhẹ
 * Bỏ qua đoạn bị gắn cờ bịa/slate. Đoạn không khớp câu nào → gắn cờ 'offscript' (nói chuyện ngoài lề).
 * Nguồn gồm cả FILE VOICE (thu giọng đọc / voice AI): ứng viên có `kind: 'voice'` — chỉ lấy tiếng, phủ B-roll.
 * Cách nói của câu quyết định ưu tiên: câu host → lần quay host trước; câu voice → file voice trước;
 * câu tự động → host nhỉnh hơn khi ngang điểm.
 */
import type { MediaEntry, TakeCandidate, TakeIndex } from '@shared/brain/media-index'
import { deliveryOf, type SpecLine } from '@shared/brain/script-spec'
import { same, tokens } from '../../ai/takes'
import { amountSpans } from '../script/numbers-vi'

interface Tok {
  t: string
  /** chỉ số từ (đầu/cuối) trong luồng từ của file — một token số tiền có thể trải nhiều từ ("1 triệu rưỡi") */
  w: number
  we: number
}

interface StreamWord {
  text: string
  s: number
  e: number
  p?: number
  lowconf: boolean
  chunk: number
  /** token đã quy đổi số tiền (từ nằm giữa cụm số → rỗng) */
  toks: string[]
}

/** Số tiền → một token chung: "1.500K" = "1 triệu rưỡi" = "1tr5" → "#1500000" (số < 1000 hiểu là nghìn) */
const canonAmount = (v: number): string | null => (Number.isFinite(v) && v >= 100 ? `#${Math.round(v < 1000 ? v * 1000 : v)}` : null)

/** Chỗ trống giá "7XX", "4.XXX" (kịch bản hoặc host đọc nguyên) → "#~7": khớp mọi số tiền bắt đầu bằng 7 */
const PLACEHOLDER = /^(\d+)[.,]?x{2,}[.,!?]*$/i
const plainTokens = (text: string): string[] =>
  text
    .split(/\s+/)
    .filter(Boolean)
    .flatMap((w) => {
      const m = PLACEHOLDER.exec(w)
      return m ? [`#~${m[1]}`] : tokens(w)
    })

/** Token hoá câu kịch bản có quy đổi số tiền */
export function lineTokens(text: string): string[] {
  const t = text.normalize('NFC')
  const out: string[] = []
  let k = 0
  for (const sp of amountSpans(t)) {
    const c = canonAmount(sp.v)
    if (!c || sp.start < k) continue
    out.push(...plainTokens(t.slice(k, sp.start)), c)
    k = sp.end
  }
  out.push(...plainTokens(t.slice(k)))
  return out
}

/** Token hoá các từ của một đoạn lời (giữ biên từng từ) có quy đổi số tiền: token số gắn vào từ đầu cụm */
export function wordTokens(texts: string[]): { toks: string[][]; ends: number[] } {
  const parts = texts.map((x) => x.normalize('NFC').trim())
  const offs: number[] = []
  let joined = ''
  for (const p of parts) {
    offs.push(joined.length)
    joined += `${p} `
  }
  const toks = parts.map((p) => plainTokens(p))
  const ends = parts.map((_, i) => i)
  const wordAt = (pos: number): number => {
    let i = 0
    while (i + 1 < offs.length && offs[i + 1] <= pos) i++
    return i
  }
  let lastEnd = -1
  for (const sp of amountSpans(joined)) {
    const c = canonAmount(sp.v)
    if (!c || sp.start < lastEnd) continue
    const a = wordAt(sp.start)
    let b = wordAt(Math.max(sp.start, sp.end - 1))
    // "900 k" (whisper tách chữ k) → k thuộc cụm số
    if (b + 1 < parts.length && /^(k|tr|nghìn|ngàn|ngan|nghin)[.,!?]*$/i.test(parts[b + 1])) b++
    toks[a] = [c]
    for (let i = a + 1; i <= b; i++) toks[i] = []
    ends[a] = b
    lastEnd = sp.end
  }
  return { toks, ends }
}

const round = (x: number): number => Math.round(x * 1000) / 1000

/** Độ giống token: 1 = khớp (kể cả sai 1 ký tự), 0.75 = gần giống (Levenshtein), 0 = khác */
export function tokenSim(a: string, b: string): number {
  if (a[0] === '#' || b[0] === '#') {
    if (a === b) return 1
    const pa = a.startsWith('#~') ? a.slice(2) : null
    const pb = b.startsWith('#~') ? b.slice(2) : null
    if (pa && b[0] === '#' && !pb) return b.slice(1).startsWith(pa) ? 0.75 : 0
    if (pb && a[0] === '#' && !pa) return a.slice(1).startsWith(pb) ? 0.75 : 0
    return 0
  }
  if (same(a, b)) return 1
  if (a.length < 3 || b.length < 3) return 0
  const m = a.length
  const n = b.length
  if (Math.abs(m - n) > 2) return 0
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...new Array<number>(n).fill(0)])
  for (let j = 1; j <= n; j++) d[0][j] = j
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
  const ratio = 1 - d[m][n] / Math.max(m, n)
  return ratio >= 0.66 ? 0.75 : 0
}

export interface Occurrence {
  /** vị trí token đầu/cuối khớp trong luồng */
  from: number
  to: number
  matched: number
  /** token của luồng nằm trong đoạn nhưng không khớp (nói thừa, vấp) */
  inserted: number
  firstHit: boolean
  lastHit: boolean
  /** chỉ số token câu khớp đầu/cuối */
  minI: number
  maxI: number
  score: number
}

/** So khớp cục bộ câu ↔ luồng token; trả về đoạn khớp tốt nhất (bỏ qua token đã dùng) */
export function bestLocal(line: string[], stream: Tok[], used: Uint8Array): Occurrence | null {
  const n = line.length
  const m = stream.length
  if (!n || !m) return null
  const MATCH = 2
  const GAP_LINE = -1.1 // từ kịch bản bị bỏ
  const GAP_STREAM = -0.7 // nói thừa
  const H = Array.from({ length: n + 1 }, () => new Float64Array(m + 1))
  const B = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1)) // 1 chéo, 2 lên, 3 trái
  let best = 0
  let bi = 0
  let bj = 0
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const sim = used[j - 1] ? 0 : tokenSim(line[i - 1], stream[j - 1].t)
      const diag = H[i - 1][j - 1] + (sim > 0 ? MATCH * sim : -1.2)
      const up = H[i - 1][j] + GAP_LINE
      const left = H[i][j - 1] + GAP_STREAM
      let v = 0
      let b = 0
      if (diag > v) (v = diag), (b = 1)
      if (up > v) (v = up), (b = 2)
      if (left > v) (v = left), (b = 3)
      H[i][j] = v
      B[i][j] = b
      if (v > best) (best = v), (bi = i), (bj = j)
    }
  }
  if (best <= 0) return null
  let i = bi
  let j = bj
  let matched = 0
  let minI = n
  let maxI = 0
  let from = bj - 1
  while (i > 0 && j > 0 && H[i][j] > 0) {
    const b = B[i][j]
    if (b === 1) {
      if (!used[j - 1] && tokenSim(line[i - 1], stream[j - 1].t) > 0) {
        matched++
        minI = Math.min(minI, i - 1)
        maxI = Math.max(maxI, i - 1)
      }
      from = j - 1
      i--
      j--
    } else if (b === 2) i--
    else if (b === 3) {
      from = j - 1
      j--
    } else break
  }
  const to = bj - 1
  const span = to - from + 1
  return { from, to, matched, inserted: Math.max(0, span - matched), firstHit: minI <= 1, lastHit: maxI >= n - 2, minI, maxI, score: best }
}

function streamOf(m: MediaEntry): { words: StreamWord[]; toks: Tok[] } {
  const words: StreamWord[] = []
  const chunks = (m.transcript ?? []).map((c, ci) => ({ c, ci })).sort((a, b) => a.c.in - b.c.in)
  chunks.forEach(({ c, ci }) => {
    if (c.flags.includes('hallucination') || c.flags.includes('slate')) return
    const wt = wordTokens(c.words.map((w) => w.t))
    c.words.forEach((w, k) => words.push({ text: w.t, s: w.s, e: w.e, p: w.p, lowconf: c.flags.includes('lowconf'), chunk: ci, toks: wt.toks[k], _end: wt.ends[k] - k } as StreamWord & { _end: number }))
  })
  const toks: Tok[] = []
  words.forEach((w, wi) => {
    const span = (w as StreamWord & { _end?: number })._end ?? 0
    delete (w as StreamWord & { _end?: number })._end
    w.toks.forEach((t) => toks.push({ t, w: wi, we: Math.min(words.length - 1, wi + span) }))
  })
  return { words, toks }
}

/** Tiểu từ cuối câu tiếng Việt — nói thêm vẫn là trọn câu ("…mới đã đó nha") */
const TAIL_PARTICLES = new Set(['nha', 'nhe', 'nhen', 'nghen', 'do', 'ne', 'a', 'luon', 'nhi', 'nho', 'day', 'nua', 'nay', 'ha', 'ho', 'nhay'])

/**
 * Mở rộng đoạn khớp ra mép: từ kịch bản đầu/cuối câu không khớp (nhận dạng sai chữ) mà ngay trước/sau đoạn
 * có từ nói liền mạch trong cùng đoạn lời → lấy cả (giới hạn theo số từ thiếu + 3). Cuối câu: thêm tối đa
 * 3 tiểu từ ("đó nha", "này nữa nha").
 */
export function extendEdges(words: StreamWord[], toks: Tok[], occ: Occurrence, lt: string[], starts: string[][] = []): { w0: number; w1: number; head: boolean; tail: boolean; bonus: number } {
  // từ k trở đi có phải là đầu một câu kịch bản khác không ("bếp hồng ngoại…" sau câu nồi lẩu)
  const startsAt = (k: number): boolean => {
    const ahead = words.slice(k, k + 4).flatMap((w) => w.toks)
    return starts.some((st) => st.length >= 2 && ahead.length >= 2 && tokenSim(st[0], ahead[0]) > 0 && tokenSim(st[1], ahead[1]) > 0)
  }
  let w0 = toks[occ.from].w
  let w1 = toks[occ.to].we
  const lead = occ.minI
  const trail = lt.length - 1 - occ.maxI
  let head = false
  let tail = false
  let bonus = 0
  const tokCount = (w: StreamWord): number => w.toks.length
  const contiguous = (a: StreamWord, b: StreamWord): boolean => a.chunk === b.chunk && b.s - a.e < 0.45
  if (lead > 0) {
    const want = lt.slice(0, lead)
    let k = w0
    let n = 0
    let hit = 0
    while (k > 0 && contiguous(words[k - 1], words[k]) && n + tokCount(words[k - 1]) <= lead + 3) {
      k--
      n += tokCount(words[k])
      hit += words[k].toks.filter((t) => want.some((x) => tokenSim(x, t) > 0)).length
    }
    // chỉ nhận khi có ít nhất 1 từ giống, hoặc số từ thêm không vượt số từ thiếu
    if (k < w0 && (hit > 0 || n <= lead)) {
      w0 = k
      head = true
      bonus += 0.5 * Math.min(lead, n)
    }
  }
  {
    let k = w1
    let n = 0
    let parts = 0
    while (k + 1 < words.length && contiguous(words[k], words[k + 1])) {
      const tt = words[k + 1].toks
      const particle = tt.length > 0 && tt.every((t) => TAIL_PARTICLES.has(t))
      if (particle && parts < 3) parts++
      else if (trail > 0 && n + tt.length <= trail + 1 && !startsAt(k + 1)) n += tt.length
      else break
      k++
    }
    if (k > w1) {
      w1 = k
      tail = true
      if (trail > 0) bonus += 0.5 * Math.min(trail, n)
    }
  }
  return { w0, w1, head, tail, bonus }
}

/** Hư từ tiếng Việt (đã bỏ dấu) — không dùng để đo độ giống ý */
const STOP = new Set(['cho', 'cua', 'voi', 'nay', 'kia', 'thi', 'mot', 'nhung', 'cac', 'nhe', 'nha', 'roi', 'con', 'van', 'cung', 'hay', 'den', 'tren', 'duoc', 'dang', 'trong', 'ngoai', 'nhat', 'chi', 'lai', 'rat', 'nua', 'day', 'kho', 'the', 'vay', 'nao', 'bao', 'nhieu', 'tai', 'vao', 'cau', 'minh', 'ban', 'moi', 'nguoi', 'luon', 'khong', 'chua', 'het', 'tung', 'tat', 'mai', 'tuy', 'theo'])

/** Câu chưa có lần quay trong file mà lời ngay sau câu trước (hoặc trước câu sau) giống ý ≥ 30% → ứng viên 'paraphrase' */
export function paraphraseTakes(
  lines: SpecLine[],
  lineToks: string[][],
  words: StreamWord[],
  spans: { li: number; w0: number; w1: number }[],
): { lineId: string; w0: number; w1: number; coverage: number; fluency: number }[] {
  const out: { lineId: string; w0: number; w1: number; coverage: number; fluency: number }[] = []
  const busy = new Uint8Array(words.length)
  for (const sp of spans) busy.fill(1, sp.w0, sp.w1 + 1)
  const has = new Set(spans.map((s) => s.li))
  const near = (a: StreamWord, b: StreamWord): boolean => Math.abs(b.s - a.e) < 1.2 && Math.abs(b.chunk - a.chunk) <= 1
  // chỉ đếm từ có nghĩa (≥ 3 ký tự, không phải hư từ) — "từ từ… máy" không được coi là "máy làm sữa hạt từ…"
  const content = (t: string): boolean => t[0] === '#' || (t.length >= 3 && !STOP.has(t))
  lines.forEach((line, li) => {
    if (has.has(li)) return
    const lt = lineToks[li]
    if (lt.length < 4) return
    const maxTok = Math.ceil(lt.length * 2.2) + 2
    const tryRegion = (from: number, dir: 1 | -1): { w0: number; w1: number; cov: number; precision: number; flu: number } | null => {
      if (from < 0 || from >= words.length || busy[from]) return null
      const anchor = words[from - dir]
      if (!anchor || !near(dir === 1 ? anchor : words[from], dir === 1 ? words[from] : anchor)) return null
      let a = from
      let b = from
      let n = words[from].toks.length
      if (dir === 1) while (b + 1 < words.length && !busy[b + 1] && near(words[b], words[b + 1]) && n + words[b + 1].toks.length <= maxTok) n += words[++b].toks.length
      else while (a - 1 >= 0 && !busy[a - 1] && near(words[a - 1], words[a]) && n + words[a - 1].toks.length <= maxTok) n += words[--a].toks.length
      const heard = words.slice(a, b + 1).flatMap((w) => w.toks).filter(content)
      if (heard.length < 3) return null
      const uniq = [...new Set(lt.filter(content))]
      if (uniq.length < 3) return null
      // từ ngắn (≤ 3 ký tự) phải trùng hẳn — "hấp"≠"hạt", "lẩu"≠"làm"
      const sim = (x: string, t: string): boolean => (Math.min(x.length, t.length) <= 3 ? x === t : tokenSim(x, t) > 0)
      const covHit = uniq.filter((x) => heard.some((t) => sim(x, t))).length
      const precHit = heard.filter((t) => uniq.some((x) => sim(x, t))).length
      if (covHit < 3) return null
      const cov = covHit / uniq.length
      const precision = precHit / heard.length
      let pauses = 0
      for (let k = a + 1; k <= b; k++) if (words[k].s - words[k - 1].e > 0.7) pauses++
      return { w0: a, w1: b, cov, precision, flu: Math.max(0, Math.min(1, 0.55 + 0.45 * precision - 0.15 * pauses)) }
    }
    const regions = [
      ...spans.filter((s) => s.li === li - 1).map((s) => tryRegion(s.w1 + 1, 1)),
      ...spans.filter((s) => s.li === li + 1).map((s) => tryRegion(s.w0 - 1, -1)),
    ].filter((r): r is NonNullable<typeof r> => r !== null && r.cov >= 0.3 && r.precision >= 0.35)
    for (const r of regions) {
      if (busy[r.w0] || busy[r.w1]) continue
      busy.fill(1, r.w0, r.w1 + 1)
      out.push({ lineId: line.id, w0: r.w0, w1: r.w1, coverage: Math.min(0.85, r.cov), fluency: r.flu })
    }
  })
  return out
}

export interface TakeIndexResult {
  index: TakeIndex
  /** mediaId → chỉ số đoạn lời không khớp câu kịch bản nào (nói ngoài lề) */
  offscript: Record<string, number[]>
}

/** Phạt điểm khi nguồn tiếng không đúng cách nói của câu (vẫn dùng được nếu không còn nguồn nào khác) */
export function deliveryPenalty(line: Pick<SpecLine, 'delivery'>, kind: 'host' | 'voice'): { penalty: number; flag?: string } {
  const d = deliveryOf(line)
  if (d === 'host' && kind === 'voice') return { penalty: 0.3, flag: 'voice-for-host' }
  if (d === 'vo' && kind === 'host') return { penalty: 0.2, flag: 'host-audio' }
  if (d === 'auto' && kind === 'voice') return { penalty: 0.05 }
  return { penalty: 0 }
}

/** Dựng chỉ mục lần quay cho các câu kịch bản trên các file host + file voice */
export function buildTakeIndex(lines: SpecLine[], hosts: MediaEntry[]): TakeIndexResult {
  const lineToks = lines.map((l) => lineTokens(l.text))
  const otherStarts = lineToks.map((_, i) => lineToks.filter((_, j) => j !== i).map((t) => t.slice(0, 2)))
  const raw: Record<string, Omit<TakeCandidate, 'attempt' | 'attempts' | 'score'>[]> = {}
  const usedChunks: Record<string, Set<number>> = {}
  const order = [...hosts].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
  for (const m of order) {
    const { words, toks } = streamOf(m)
    usedChunks[m.id] = new Set()
    if (!toks.length) continue
    const fileSpans: { li: number; w0: number; w1: number }[] = []
    // mỗi câu: lấy lần lượt các lần nói (che phần đã khớp để tìm lần tiếp theo)
    lines.forEach((line, li) => {
      const lt = lineToks[li]
      if (!lt.length) return
      const used = new Uint8Array(toks.length)
      for (let guard = 0; guard < 8; guard++) {
        const occ = bestLocal(lt, toks, used)
        if (!occ) break
        const coverage = occ.matched / lt.length
        const minCov = lt.length <= 4 ? 0.75 : 0.4
        if (coverage < minCov || occ.matched < 2) break
        used.fill(1, occ.from, occ.to + 1)
        // mở rộng mép: host nói khác chữ ở đầu/cuối câu ("săn xe ốc lát" ↔ "săn sale Black Friday") → lấy trọn
        const ext = extendEdges(words, toks, occ, lt, otherStarts[li])
        const w0 = ext.w0
        const w1 = ext.w1
        const span = words.slice(w0, w1 + 1)
        fileSpans.push({ li, w0, w1 })
        let pauses = 0
        let repeats = 0
        for (let k = 1; k < span.length; k++) {
          if (span[k].s - span[k - 1].e > 0.7) pauses++
          if (span[k].toks.length && span[k].toks.join(' ') === span[k - 1].toks.join(' ')) repeats++
        }
        const insertRatio = occ.inserted / Math.max(1, occ.to - occ.from + 1)
        const fluency = Math.max(0, Math.min(1, 1 - 0.8 * insertRatio - 0.15 * pauses - 0.2 * repeats))
        const complete = coverage >= 0.8 && (occ.firstHit || ext.head) && (occ.lastHit || ext.tail)
        const lowconf = span.some((w) => w.lowconf)
        const flags: string[] = []
        if (lowconf) flags.push('lowconf')
        if (!complete) flags.push('incomplete')
        span.forEach((w) => usedChunks[m.id].add(w.chunk))
        ;(raw[line.id] ??= []).push({
          takeId: `${m.id}@${span[0].s.toFixed(2)}`,
          mediaId: m.id,
          kind: m.role === 'voice' ? 'voice' : 'host',
          in: round(Math.max(0, span[0].s - 0.06)),
          out: round(span[span.length - 1].e + 0.08),
          lineIds: [line.id],
          heard: span.map((w) => w.text).join(' '),
          coverage: round(Math.min(1, coverage + ext.bonus / lt.length)),
          fluency: round(fluency),
          complete,
          flags,
        })
      }
    })
    // câu host nói DIỄN Ý (khác chữ nhiều) ngay sau/trước câu đã khớp trong cùng file → vẫn là lần quay
    for (const c of paraphraseTakes(lines, lineToks, words, fileSpans)) {
      for (let k = c.w0; k <= c.w1; k++) usedChunks[m.id].add(words[k].chunk)
      const span = words.slice(c.w0, c.w1 + 1)
      ;(raw[c.lineId] ??= []).push({
        takeId: `${m.id}@${span[0].s.toFixed(2)}`,
        mediaId: m.id,
        kind: m.role === 'voice' ? 'voice' : 'host',
        in: round(Math.max(0, span[0].s - 0.06)),
        out: round(span[span.length - 1].e + 0.08),
        lineIds: [c.lineId],
        heard: span.map((w) => w.text).join(' '),
        coverage: round(c.coverage),
        fluency: round(c.fluency),
        complete: false,
        flags: ['paraphrase', ...(span.some((w) => w.lowconf) ? ['lowconf'] : [])],
      })
    }
  }
  const index: TakeIndex = { lines: {} }
  for (const line of lines) {
    const list = raw[line.id] ?? []
    const n = list.length
    const scored: TakeCandidate[] = list.map((c, k) => {
      const lateness = n > 1 ? k / (n - 1) : 1
      const dp = deliveryPenalty(line, c.kind ?? 'host')
      const score = 0.55 * c.coverage + 0.25 * c.fluency + (c.complete ? 0.12 : 0) + 0.08 * lateness - (c.flags.includes('lowconf') ? 0.12 : 0) - dp.penalty
      return { ...c, flags: dp.flag ? [...c.flags, dp.flag] : c.flags, attempt: k + 1, attempts: n, score: round(score) }
    })
    scored.sort((a, b) => b.score - a.score)
    index.lines[line.id] = scored
  }
  const offscript: Record<string, number[]> = {}
  for (const m of hosts) {
    const idx: number[] = []
    ;(m.transcript ?? []).forEach((c, ci) => {
      if (c.flags.length || !c.words.length) return
      if (!usedChunks[m.id]?.has(ci)) idx.push(ci)
    })
    if (idx.length) offscript[m.id] = idx
  }
  return { index, offscript }
}

/** Gắn cờ 'offscript' vào media index (sửa tại chỗ) */
export function markOffscript(hosts: MediaEntry[], offscript: Record<string, number[]>): void {
  for (const m of hosts) for (const ci of offscript[m.id] ?? []) {
    const c = m.transcript?.[ci]
    if (c && !c.flags.includes('offscript')) c.flags.push('offscript')
  }
}
