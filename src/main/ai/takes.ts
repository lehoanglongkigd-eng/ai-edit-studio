/**
 * CHỌN TAKE THEO KỊCH BẢN — footage người nói thường có NHIỀU lần quay cho cùng một câu (đọc hỏng, đọc lại,
 * đếm "1 2 3"…) và lời nói không khớp từng chữ với kịch bản. Từ mốc từ (ASR) của từng clip:
 *  - tách lời kịch bản thành câu, với mỗi câu tìm đoạn trong các clip khớp nhất (so khớp mờ, bỏ dấu, chịu lỗi nhận dạng),
 *  - hoà điểm → ưu tiên take SAU (thường là lần quay đạt), không dùng lại một đoạn cho hai câu,
 *  - lọc "ảo giác" của Whisper trên clip không có lời (câu lặp ở nhiều clip, "hãy subscribe…").
 */
import { normalizeVi } from '@shared/text-vi'

export interface TakeWord {
  text: string
  /** giây */
  start: number
  end: number
}

export interface SentenceTake {
  sceneIdx: number
  sentence: string
  file: number
  /** giây, thời gian nguồn */
  start: number
  end: number
  /** 0..1 — tỉ lệ từ của câu khớp */
  score: number
}

/** Tách token để so khớp: bỏ dấu, chữ thường, tách chữ/số ("A-100" → a 100, "900K" → 900 k) */
export function tokens(s: string): string[] {
  return normalizeVi(s)
    .replace(/(\d)([a-z])/g, '$1 $2')
    .replace(/([a-z])(\d)/g, '$1 $2')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter(Boolean)
    .map((t) => CANON[t] ?? t)
}

/** Cách viết/đọc tương đương & lỗi nhận dạng hay gặp (đã bỏ dấu) → một dạng chung */
const CANON: Record<string, string> = {
  gio: 'h',
  nghin: 'k',
  ngan: 'k',
  dieu: 'deal',
  deo: 'deal',
  diu: 'deal',
  like: 'live',
  laiv: 'live',
  livestream: 'live',
  sale: 'sale',
  seo: 'sale',
  xeo: 'sale',
  rui: 'ruoi',
  ruoi: 'ruoi',
}

/** Hai token coi là giống: bằng nhau, hoặc dài ≥ 4 và sai 1 ký tự (lỗi nhận dạng: like/live…) */
export function same(a: string, b: string): boolean {
  if (a === b) return true
  if (a.length < 4 || b.length < 4 || Math.abs(a.length - b.length) > 1) return false
  let i = 0
  let j = 0
  let diff = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++
      j++
      continue
    }
    if (++diff > 1) return false
    if (a.length > b.length) i++
    else if (b.length > a.length) j++
    else {
      i++
      j++
    }
  }
  return diff + (a.length - i) + (b.length - j) <= 1
}

/** Câu (theo . ! ? …) — câu quá ngắn (< 3 token) gộp vào câu sau */
export function splitSentences(text: string): string[] {
  const raw = text
    .split(/(?<=[.!?…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean)
  const out: string[] = []
  let carry = ''
  for (const s of raw) {
    const cur = carry ? `${carry} ${s}` : s
    if (tokens(cur).length < 3) carry = cur
    else {
      out.push(cur)
      carry = ''
    }
  }
  if (carry) {
    if (out.length) out[out.length - 1] += ` ${carry}`
    else out.push(carry)
  }
  return out
}

/** Câu "ảo" Whisper hay sinh ra trên đoạn không có lời — từ neo / cụm neo + từ vựng của các câu đó */
const HALLU_ANCHORS = new Set(['subscribe', 'ghien', 'lalaschool'])
const HALLU_PHRASES = [['cam', 'on', 'cac', 'ban', 'da', 'theo', 'doi'], ['dang', 'ky', 'kenh']]
const HALLU_VOCAB = new Set([
  'hay', 'subscribe', 'cho', 'kenh', 'ghien', 'mi', 'go', 'de', 'khong', 'bo', 'lo', 'nhung', 'video', 'hap', 'dan', 'dang', 'ky',
  'cam', 'on', 'cac', 'ban', 'da', 'theo', 'doi', 'va', 'ung', 'ho', 'hen', 'gap', 'lai', 'lalaschool',
])

/** Từ bị Whisper "dồn" cùng một mốc (≥ 4 từ liền, mỗi từ cách < 40 ms) — dấu hiệu lời bịa, người thật không nói nhanh vậy */
function collapsed(ws: TakeWord[]): boolean[] {
  const bad = new Array<boolean>(ws.length).fill(false)
  let a = 0
  for (let i = 1; i <= ws.length; i++) {
    if (i < ws.length && ws[i].start - ws[i - 1].start < 0.04) continue
    if (i - a >= 4) for (let j = a; j < i; j++) bad[j] = true
    a = i
  }
  return bad
}

/**
 * Lọc lời "ảo" Whisper sinh ra trên đoạn không có tiếng nói: cắt riêng câu khuôn mẫu ("hãy subscribe cho kênh…",
 * "cảm ơn các bạn đã theo dõi…") và chuỗi từ dồn một mốc, vẫn giữ lời thật trong cùng clip; bỏ cả clip nếu
 * nguyên văn lặp lại ở ≥ 3 clip.
 */
export function dropHallucinations(files: TakeWord[][]): TakeWord[][] {
  const key = (ws: TakeWord[]): string => tokens(ws.map((w) => w.text).join(' ')).join(' ')
  const counts = new Map<string, number>()
  for (const ws of files) {
    const k = key(ws)
    if (k) counts.set(k, (counts.get(k) ?? 0) + 1)
  }
  return files.map((ws) => {
    const k = key(ws)
    if (!k) return []
    if ((counts.get(k) ?? 0) >= 3 && k.split(' ').length >= 4) return []
    const toks = ws.map((w) => tokens(w.text))
    const anchor = toks.map((t) => t.some((x) => HALLU_ANCHORS.has(x)))
    // cụm neo: chuỗi token liên tiếp trùng cụm khuôn mẫu
    const flat = toks.flatMap((t, wi) => t.map((x) => ({ x, wi })))
    for (const ph of HALLU_PHRASES)
      for (let i = 0; i + ph.length <= flat.length; i++) if (ph.every((x, j) => flat[i + j].x === x)) for (let j = 0; j < ph.length; j++) anchor[flat[i + j].wi] = true
    const drop = collapsed(ws)
    toks.forEach((_, i) => {
      if (!anchor[i]) return
      let a = i
      while (a > 0 && toks[a - 1].length && toks[a - 1].every((x) => HALLU_VOCAB.has(x))) a--
      let b = i
      while (b + 1 < ws.length && toks[b + 1].every((x) => HALLU_VOCAB.has(x))) b++
      for (let j = a; j <= b; j++) drop[j] = true
    })
    return ws.filter((_, i) => !drop[i])
  })
}

interface Tok {
  t: string
  /** chỉ số từ (ASR) chứa token này */
  w: number
}

/** LCS giữa câu và một cửa sổ token → vị trí (trong cửa sổ) các token khớp, theo thứ tự (dồn trái hoặc dồn phải) */
function lcs(sent: string[], win: Tok[], left = false): number[] {
  const n = sent.length
  const m = win.length
  if (!n || !m) return []
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++) dp[i][j] = same(sent[i - 1], win[j - 1].t) ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1])
  const pos: number[] = []
  let i = n
  let j = m
  while (i > 0 && j > 0) {
    // dồn trái: bỏ qua token cuối cửa sổ nếu vẫn đạt cùng độ dài LCS
    if (left && dp[i][j - 1] === dp[i][j]) j--
    else if (same(sent[i - 1], win[j - 1].t) && dp[i][j] === dp[i - 1][j - 1] + 1) {
      pos.push(j - 1)
      i--
      j--
    } else if (dp[i - 1][j] >= dp[i][j - 1]) i--
    else j--
  }
  return pos.reverse()
}

/**
 * Đoạn con tốt nhất trong các vị trí khớp: điểm = số khớp / max(độ dài câu, độ dài đoạn + phạt khoảng hở),
 * khoảng hở ≥ 3 token giữa hai chỗ khớp (lời khác chen vào, vd câu kế tiếp) bị phạt — tránh "với" sang câu khác.
 */
function bestRange(pos: number[], T: number, minN: number): { first: number; last: number; n: number; score: number } | null {
  let best: { first: number; last: number; n: number; score: number } | null = null
  for (let a = 0; a < pos.length; a++) {
    let pen = 0
    for (let b = a; b < pos.length; b++) {
      if (b > a) {
        const gap = pos[b] - pos[b - 1] - 1
        if (gap >= 3) pen += gap - 2
      }
      const n = b - a + 1
      if (n < minN) continue
      const span = pos[b] - pos[a] + 1 + pen
      const score = n / Math.max(T, span)
      if (!best || score > best.score + 1e-9) best = { first: pos[a], last: pos[b], n, score }
    }
  }
  return best
}

export interface SelectOptions {
  /** điểm tối thiểu để nhận một take */
  minScore?: number
  /** chênh điểm coi là hoà → ưu tiên cùng clip với câu trước, rồi take gọn, rồi take sau */
  tieMargin?: number
  /**
   * Nới take ra trọn câu nói tự nhiên (lời nói liền mạch quanh đoạn khớp, vd người nói nói khác kịch bản một chút)
   * — không lấn sang đoạn của câu khác đã có take, không lấy lần đọc lại / đếm "1 2 3".
   */
  expand?: boolean
  /**
   * Thêm hơi đầu/cuối cho take (giây, thời gian nguồn): sát từ liền trước/sau thì chỉ chừa khe nhỏ
   * (mốc kết thúc của ASR thường = đầu từ kế → thêm đệm sẽ lẹm sang từ kế).
   */
  pad?: boolean
}

interface Cand {
  file: number
  w0: number
  w1: number
  start: number
  end: number
  score: number
  adj: number
  tight: number
}

/** từ đệm / đếm nhịp — không nới take qua các từ này */
const FILLER = new Set(['u', 'a', 'o', 'oi', 'uh', 'um', 'ok', 'okay', 'mot', 'hai', 'ba', '1', '2', '3'])

/**
 * Chọn take cho mọi câu trong lời các phân cảnh.
 * @param narrations lời từng phân cảnh (theo thứ tự)
 * @param files mốc từ của từng clip (đã lọc ảo giác), theo thứ tự quay
 */
export function selectTakes(narrations: string[], files: TakeWord[][], o: SelectOptions = {}): { takes: SentenceTake[]; missing: { sceneIdx: number; sentence: string }[] } {
  const minScore = o.minScore ?? 0.4
  const tie = o.tieMargin ?? 0.08
  const toks: Tok[][] = files.map((ws) => ws.flatMap((w, wi) => tokens(w.text).map((t) => ({ t, w: wi }))))
  const used: [number, number][][] = files.map(() => [])
  const takes: (SentenceTake & { w0: number; w1: number })[] = []
  const missing: { sceneIdx: number; sentence: string; cands: Cand[] }[] = []
  /** mọi đoạn khớp (≥ điểm tối thiểu) của các câu đã có take — vùng "của câu khác" khi nới take */
  const claimed: { sentence: string; file: number; w0: number; w1: number }[] = []
  let prevFile = -1
  narrations.forEach((narr, sceneIdx) => {
    for (const sentence of splitSentences(narr)) {
      const T = tokens(sentence)
      if (!T.length) continue
      const heads = new Set(T.slice(0, Math.min(4, T.length)))
      // thời lượng nói hợp lý của câu (~0,22 s/âm tiết) — take dài hơn nhiều = có vấp/ngắt giữa câu
      const expectSec = 0.22 * T.length + 0.5
      const cands: Cand[] = []
      const weak: Cand[] = []
      toks.forEach((ft, fi) => {
        const W = Math.ceil(T.length * 1.6) + 2
        for (let s = 0; s < ft.length; s++) {
          if (![...heads].some((h) => same(h, ft[s].t))) continue
          const win = ft.slice(s, s + W)
          // điểm = số từ khớp / max(độ dài câu, độ dài đoạn lấy) → đoạn dàn trải nhiều lần đọc bị trừ điểm
          const minN = Math.min(3, T.length)
          const rs = [bestRange(lcs(T, win), T.length, minN), bestRange(lcs(T, win, true), T.length, minN)]
          const r = rs.reduce<ReturnType<typeof bestRange>>((a, b) => (b && (!a || b.score > a.score) ? b : a), null)
          if (!r) continue
          const w0 = win[r.first].w
          const w1 = win[r.last].w
          const start = files[fi][w0].start
          const end = files[fi][w1].end
          const tight = Math.min(1, (expectSec * 1.5) / Math.max(0.1, end - start))
          const c: Cand = { file: fi, w0, w1, start, end, score: r.score, adj: r.score * (0.7 + 0.3 * tight), tight }
          if (r.score < minScore) {
            if (r.score >= minScore * 0.6) weak.push(c)
            continue
          }
          if (used[fi].some(([a, b]) => start < b - 0.05 && end > a + 0.05)) continue
          cands.push(c)
        }
      })
      if (!cands.length) {
        missing.push({ sceneIdx, sentence, cands: weak })
        continue
      }
      // hoà điểm → cùng clip với câu trước (liền mạch bối cảnh) → take gọn → take sau (lần quay sau thường đạt)
      const top = Math.max(...cands.map((c) => c.adj))
      let pool = cands.filter((c) => c.adj >= top - tie)
      if (pool.some((c) => c.file === prevFile)) pool = pool.filter((c) => c.file === prevFile)
      const maxTight = Math.max(...pool.map((c) => c.tight))
      pool = pool.filter((c) => c.tight >= maxTight - 0.15)
      const b = pool.reduce((x, y) => (y.file > x.file || (y.file === x.file && y.start > x.start) ? y : x))
      used[b.file].push([b.start, b.end])
      takes.push({ sceneIdx, sentence, file: b.file, start: b.start, end: b.end, score: Math.round(b.score * 100) / 100, w0: b.w0, w1: b.w1 })
      for (const c of cands) claimed.push({ sentence, file: c.file, w0: c.w0, w1: c.w1 })
      prevFile = b.file
    }
  })
  if (o.expand) {
    const usedW: [number, number][][] = files.map(() => [])
    for (const t of takes) usedW[t.file].push([t.w0, t.w1])
    for (const t of takes) {
      const ws = files[t.file]
      const blocked = (j: number): boolean =>
        usedW[t.file].some(([a, b]) => j >= a && j <= b) || claimed.some((c) => c.file === t.file && c.sentence !== t.sentence && j >= c.w0 && j <= c.w1)
      const tk = (j: number): string[] => tokens(ws[j].text)
      const isFiller = (j: number): boolean => tk(j).every((x) => FILLER.has(x))
      const head = [t.w0, t.w0 + 1].filter((j) => j <= t.w1).map((j) => tk(j).join(' '))
      // lần đọc lại bắt đầu bằng đúng 2 từ đầu của take
      const restart = (j: number): boolean => head.length === 2 && j + 1 < ws.length && tk(j).join(' ') === head[0] && tk(j + 1).join(' ') === head[1]
      let w1 = t.w1
      while (w1 + 1 < ws.length && ws[w1 + 1].start - ws[w1].start < 0.9 && ws[w1 + 1].start - t.end < 4 && !blocked(w1 + 1) && !isFiller(w1 + 1) && !restart(w1 + 1)) w1++
      let w0 = t.w0
      while (w0 > 0 && ws[w0].start - ws[w0 - 1].start < 0.9 && t.start - ws[w0 - 1].start < 2.5 && !blocked(w0 - 1) && !isFiller(w0 - 1)) w0--
      // từ đầu không được là lần đọc dở trước đó (lặp lại từ đầu take)
      if (w0 < t.w0 && tk(w0).join(' ') === head[0]) w0 = t.w0
      if (w0 === t.w0 && w1 === t.w1) continue
      usedW[t.file].push([w0, w1])
      t.w0 = w0
      t.w1 = w1
      t.start = ws[w0].start
      t.end = ws[w1].end
      // câu thiếu (cùng phân cảnh) mà phần nới chứa → coi như đã nói (phụ đề)
      for (let k = missing.length - 1; k >= 0; k--) {
        const m = missing[k]
        if (m.sceneIdx !== t.sceneIdx) continue
        if (m.cands.some((c) => c.file === t.file && c.w0 >= w0 && c.w1 <= w1)) {
          t.sentence = `${t.sentence} ${m.sentence}`
          missing.splice(k, 1)
        }
      }
    }
  }
  if (o.pad) {
    for (const t of takes) {
      const ws = files[t.file]
      const prev = ws[t.w0 - 1]
      const next = ws[t.w1 + 1]
      const s0 = ws[t.w0].start
      t.start = Math.max(0, prev && s0 - prev.start < 0.9 ? Math.max(prev.start + 0.12, s0 - 0.03) : s0 - 0.12)
      t.end = next && next.start - ws[t.w1].start < 0.9 + (ws[t.w1].end - ws[t.w1].start) && next.start - ws[t.w1].end < 0.3 ? Math.max(ws[t.w1].start + 0.1, next.start - 0.08) : ws[t.w1].end + 0.25
    }
  }
  return { takes: takes.map(({ w0: _a, w1: _b, ...x }) => x), missing: missing.map(({ cands: _c, ...m }) => m) }
}
