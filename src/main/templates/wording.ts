/**
 * (0.9.5) Áp «Lưu ý chữ & giọng đọc» (xem @shared/templates/wording):
 *  - `toSpoken`: lời gửi giọng AI (luật giọng + đọc rõ giá viết tắt) + danh sách chỗ đã đổi
 *  - `shownWords`: mốc từng chữ của giọng → chữ hiện trên màn hình (gộp lại chữ đã đổi khi đọc, rồi luật chữ + giá gọn / che giá)
 *  - `shownText`: chuỗi người dùng / Claude viết (tít, chữ thân, CTA, phụ đề) → chữ hiện trên màn hình
 * Hàm thuần, không gọi mạng.
 */
import type { MediaEntry } from '@shared/brain/media-index'
import type { Wording, WordRule } from '@shared/templates/wording'
import { amountSpans, normalizeVi } from '../brain/script/numbers-vi'

export interface Word {
  t: string
  s: number
  e: number
}
/** một chỗ đổi khi đọc: chữ gốc (hiện) ↔ lời gửi giọng AI */
export interface Swap {
  written: string
  spoken: string
}

const toks = (s: string): string[] => normalizeVi(s).split(' ').filter(Boolean)
const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** cụm chữ như một từ trọn vẹn (không dính chữ/số hai bên), không phân biệt hoa thường */
const phraseRe = (from: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])${esc(from.normalize('NFC')).replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`, 'giu')

/** cụm số có đơn vị tiền (bỏ «100 tiếng», «2 cái», «50%») */
const MONEY_UNIT_RE = /(\d\s*(?:k|tr)|nghìn|ngàn|nghin|ngan|triệu|trieu|tỷ|tỉ|đồng|dong|vnđ|vnd|₫|\dđ|\d\s*đ(?![\p{L}]))/iu
/** chữ đứng trước cho biết đây là giá («hơn 1 triệu», «chỉ 1 triệu») — để che giá không che nhầm «1 triệu người xem» */
const PRICE_CUE = new Set(['giá', 'chỉ', 'còn', 'chốt', 'mua', 'bán', 'tầm', 'khoảng', 'hơn', 'dưới', 'từ', 'deal', 'sale', 'giảm', 'xả', 'trị', 'rẻ', 'cầm', 'tiền', 'mất', 'bỏ', 'trả', 'chot', 'khoang', 'duoi', 'giam'])
const CURRENCY_RE = /(đồng|dong|vnđ|vnd|₫|\d\s*đ(?![\p{L}])|\d\s*k(?![\p{L}])|nghìn|ngàn)/iu

/** «9 ngàn đồng» → «9k», «1 triệu 2» → «1tr2», «1 triệu 290 nghìn» → «1tr290»; không gọn được → null */
export function shortVnd(v: number): string | null {
  if (!Number.isFinite(v) || v < 1000) return null
  if (v < 1e6) {
    if (v % 1000 === 0) return `${v / 1000}k`
    if (v % 100 === 0) return `${Math.floor(v / 1000)}k${(v % 1000) / 100}`
    return null
  }
  if (v < 1e9) {
    const m = Math.floor(v / 1e6)
    const r = v % 1e6
    if (r === 0) return `${m}tr`
    if (r % 1e5 === 0) return `${m}tr${r / 1e5}`
    if (r % 1000 === 0) return `${m}tr${String(r / 1000).padStart(3, '0')}`
    return null
  }
  return v % 1e9 === 0 ? `${v / 1e9} tỷ` : null
}

/** che giá từ 1 triệu: 1.290.000 → «1xxx», 12.990.000 → «12xxx» */
export function maskVnd(v: number): string | null {
  return Number.isFinite(v) && v >= 1e6 && v < 1e9 ? `${Math.floor(v / 1e6)}xxx` : null
}

/** giá viết tắt → lời đọc rõ: 9000 → «9 nghìn», 1.200.000 → «1 triệu 200 nghìn» */
export function spokenVnd(v: number): string | null {
  if (!Number.isFinite(v) || v < 1000) return null
  if (v < 1e6) {
    const k = Math.floor(v / 1000)
    const r = v % 1000
    return r ? `${k} nghìn ${r}` : `${k} nghìn`
  }
  if (v < 1e9) {
    const m = Math.floor(v / 1e6)
    const r = v % 1e6
    if (!r) return `${m} triệu`
    return r % 1000 === 0 ? `${m} triệu ${r / 1000} nghìn` : null
  }
  return v % 1e9 === 0 ? `${v / 1e9} tỷ` : null
}

interface Hit {
  start: number
  end: number
  to: string
}

/** các chỗ khớp luật (cụm dài trước, không chồng nhau) */
function ruleHits(text: string, rules: WordRule[], taken: Hit[]): Hit[] {
  const out: Hit[] = []
  const free = (a: number, b: number): boolean => ![...taken, ...out].some((h) => a < h.end && b > h.start)
  for (const r of [...rules].sort((a, b) => b.from.length - a.from.length)) {
    for (const m of text.matchAll(phraseRe(r.from))) {
      const a = m.index!
      const b = a + m[0].length
      if (free(a, b)) out.push({ start: a, end: b, to: r.to })
    }
  }
  return out
}

const apply = (text: string, hits: Hit[]): string => {
  let out = text
  for (const h of [...hits].sort((a, b) => b.start - a.start)) out = out.slice(0, h.start) + h.to + out.slice(h.end)
  return out
}

/**
 * Lời gửi giọng AI: luật giọng của người dùng, rồi (nếu bật) đọc rõ giá viết tắt («9k» → «9 nghìn»).
 * `swaps` theo thứ tự trong câu — để chữ trên màn hình vẫn hiện như đã gõ.
 */
export function toSpoken(text: string, w: Wording | undefined): { text: string; swaps: Swap[] } {
  const src = text.normalize('NFC')
  if (!w || (!w.voice.length && !w.voicePrice)) return { text: src, swaps: [] }
  const hits = ruleHits(src, w.voice, [])
  if (w.voicePrice) {
    for (const a of amountSpans(src)) {
      const seg = src.slice(a.start, a.end)
      // chỉ giá VIẾT TẮT (9k, 1tr2, 1.290.000đ) — «9 nghìn» đã đọc được
      if (!/\d\s*(?:k|tr)(?![\p{L}])|\dtr\d|\d[.,]\d{3}|\d\s*(?:đ|₫|vnđ|vnd)(?![\p{L}])/iu.test(seg)) continue
      if (hits.some((h) => a.start < h.end && a.end > h.start)) continue
      const say = spokenVnd(a.v)
      if (!say) continue
      const cur = /(?:đ|₫|vnđ|vnd)$/iu.test(seg.trim()) ? ' đồng' : ''
      hits.push({ start: a.start, end: a.end, to: `${say}${cur}` })
    }
  }
  hits.sort((a, b) => a.start - b.start)
  return { text: apply(src, hits), swaps: hits.map((h) => ({ written: src.slice(h.start, h.end), spoken: h.to })) }
}

/** giá trên màn hình (gọn / che) cho một đoạn chữ; trước đó là chữ gì (để biết có phải giá) */
function priceHits(text: string, w: Wording, taken: Hit[]): Hit[] {
  if (!w.priceShort && !w.priceMask) return []
  const out: Hit[] = []
  for (const a of amountSpans(text)) {
    if ([...taken, ...out].some((h) => a.start < h.end && a.end > h.start)) continue
    const seg = text.slice(a.start, a.end)
    if (!MONEY_UNIT_RE.test(seg)) continue
    // «1 triệu người xem» không phải giá: cần đơn vị tiền trong cụm hoặc chữ báo giá ngay trước («chỉ», «hơn», «giá»…)
    const before = toks(text.slice(Math.max(0, a.start - 40), a.start)).slice(-3)
    if (!CURRENCY_RE.test(seg) && !before.some((t) => PRICE_CUE.has(t))) continue
    let to: string | null = null
    if (w.priceMask) to = maskVnd(a.v)
    if (!to && w.priceShort) to = shortVnd(a.v)
    if (to && to !== seg) out.push({ start: a.start, end: a.end, to })
  }
  return out
}

/** Chuỗi → chữ hiện trên màn hình: luật chữ của người dùng, rồi giá gọn / che giá (hàm thuần) */
export function shownText(text: string, w: Wording | undefined): string {
  if (!w || (!w.text.length && !w.priceShort && !w.priceMask)) return text
  return text
    .split('\n')
    .map((line) => {
      const src = line.normalize('NFC')
      const user = ruleHits(src, w.text, [])
      return apply(src, [...user, ...priceHits(src, w, user)])
    })
    .join('\n')
}

/** thay chữ ws[i..j) bằng `text`: giữ dấu câu đứng trước / sau, mốc chia đều theo số chữ mới */
function replaceRun(ws: Word[], i: number, j: number, text: string, lead = '', trail = ''): Word[] {
  const parts = text.split(/\s+/).filter(Boolean)
  if (!parts.length) return ws
  const s0 = ws[i].s
  const e1 = ws[j - 1].e
  const step = (e1 - s0) / parts.length
  const r3 = (x: number): number => Math.round(x * 1000) / 1000
  const out = parts.map((p, k) => ({ t: `${k === 0 ? lead : ''}${p}${k === parts.length - 1 ? trail : ''}`, s: r3(s0 + step * k), e: r3(k === parts.length - 1 ? e1 : s0 + step * (k + 1) - Math.min(0.02, step * 0.1)) }))
  return [...ws.slice(0, i), ...out, ...ws.slice(j)]
}

const leadOf = (t: string): string => /^[^\p{L}\p{N}]*/u.exec(t)?.[0] ?? ''
const trailOf = (t: string): string => /[^\p{L}\p{N}]*$/u.exec(t)?.[0] ?? ''

/**
 * Mốc từng chữ của giọng → chữ hiện: (1) chỗ đã đổi khi đọc gộp lại thành chữ gốc («9 nghìn» → «9k»),
 * (2) luật chữ + giá gọn / che giá. Số chữ có thể đổi; mốc thời gian giữ trong khoảng của cụm cũ.
 */
export function shownWords(words: Word[], w: Wording | undefined, swaps: Swap[] = []): Word[] {
  let ws = words.map((x) => ({ ...x }))
  const locked = new Set<Word>()
  // (1) gộp chỗ đổi khi đọc
  let cur = 0
  for (const sw of swaps) {
    const want = toks(sw.spoken)
    if (!want.length) continue
    let found = -1
    for (let i = cur; i < ws.length && found < 0; i++) {
      let k = 0
      let j = i
      while (j < ws.length && k < want.length) {
        const n = toks(ws[j].t)
        if (!n.length) {
          j++
          continue
        }
        if (n.join(' ') !== want.slice(k, k + n.length).join(' ')) break
        k += n.length
        j++
      }
      if (k === want.length) {
        found = i
        const before = ws.length
        ws = replaceRun(ws, i, j, sw.written.replace(/\s+/g, ' ').trim(), leadOf(ws[i].t), trailOf(ws[j - 1].t))
        const n = ws.length - before + (j - i)
        for (let q = i; q < i + n; q++) locked.add(ws[q])
        cur = i + n
      }
    }
  }
  if (!w || (!w.text.length && !w.priceShort && !w.priceMask)) return ws
  // (2) luật chữ + giá: làm trên chuỗi ghép, rồi ánh xạ khoảng ký tự → chữ
  const pos: { a: number; b: number }[] = []
  let joined = ''
  for (const x of ws) {
    if (joined) joined += ' '
    pos.push({ a: joined.length, b: joined.length + x.t.normalize('NFC').length })
    joined += x.t.normalize('NFC')
  }
  const user = ruleHits(joined, w.text, [])
  // từ phải sang trái: chữ bên trái chưa đổi nên `pos` vẫn đúng; hai chỗ dính cùng một chữ → bỏ chỗ sau
  const hits = [...user, ...priceHits(joined, w, user)].sort((a, b) => b.start - a.start)
  let touched = Infinity
  for (const h of hits) {
    const i = pos.findIndex((p) => p.b > h.start)
    let j = i
    while (j < pos.length && pos[j].a < h.end) j++
    if (i < 0 || j <= i || j > touched) continue
    if (ws.slice(i, j).some((x) => locked.has(x))) continue
    const head = joined.slice(pos[i].a, h.start)
    const tail = joined.slice(h.end, pos[j - 1].b)
    ws = replaceRun(ws, i, j, h.to, head, tail)
    touched = i
  }
  return ws
}

/** media giọng (AI / thu sẵn / lời trong clip) → bản sao có chữ hiện đã áp luật (âm thanh giữ nguyên) */
export function shownEntry(m: MediaEntry, w: Wording | undefined, swaps: Swap[] = []): MediaEntry {
  if (!m.transcript?.length || (!swaps.length && (!w || (!w.text.length && !w.priceShort && !w.priceMask)))) return m
  return {
    ...m,
    transcript: m.transcript.map((ch, k) => {
      const words = shownWords(ch.words, w, k === 0 ? swaps : [])
      return { ...ch, words, text: words.length ? words.map((x) => x.t).join(' ') : shownText(ch.text, w) }
    }),
  }
}
