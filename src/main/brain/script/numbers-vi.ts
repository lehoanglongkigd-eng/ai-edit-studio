/**
 * HIỂU CON SỐ TIẾNG VIỆT trong kịch bản & lời nói (không cần AI).
 *  - giá: "1 triệu 590", "1 triệu rưỡi", "2 triệu tư", "1,5 triệu", "1.590K", "900k", "1tr4", "chín trăm", "1.590.000đ"
 *  - chỗ chưa điền: "7XX", "4.XXX" → NaN (cờ "giá chưa chốt")
 *  - ngày/giờ ("27/11", "9h", "22H", "09:00", "10 giờ tối") KHÔNG bị hiểu nhầm thành giá — đọc riêng bằng `parseViDateTimes`
 *  - mã sản phẩm: A-100, A004, S16, MC570, AC-261 (chữ + số, có/không gạch nối)
 */

/** chữ thường, NFC, bỏ dấu câu (giữ dấu tiếng Việt) */
export function normalizeVi(s: string): string {
  return s
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** bỏ dấu tiếng Việt (đ → d), giữ nguyên hoa/thường và dấu câu */
export function stripDiacritics(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFC')
}

/** dạng so khớp: không dấu, chữ thường, chỉ chữ/số cách nhau một khoảng trắng */
export const foldVi = (s: string): string => normalizeVi(stripDiacritics(s))

// ───────────────────────── mã sản phẩm ─────────────────────────

export interface CodeHit {
  code: string
  start: number
  end: number
}

/** tiền tố chữ hay đi kèm số nhưng không phải mã sản phẩm */
const CODE_STOP = new Set(['TOP', 'NO', 'SO', 'LIVE', 'VOL', 'EP', 'PART', 'DAY', 'TV', 'VIP', 'HOT', 'NEW', 'SALE', 'BF', 'FB', 'TT', 'KM', 'GIO'])
const CODE_RE = /(?<![\p{L}\p{N}_])([A-Za-z]{1,4})([-‐‑–]?)(\d{2,4})([A-Z]{0,3})(?![\p{L}\p{N}])/gu

/** Mã sản phẩm kèm vị trí trong chuỗi */
export function findProductCodes(text: string): CodeHit[] {
  const out: CodeHit[] = []
  for (const m of text.normalize('NFC').matchAll(CODE_RE)) {
    const [whole, letters, dash, digits, suffix] = m
    // chữ thường chỉ nhận khi có gạch nối ("a-100"), tránh "lan2", "top10"…
    if (letters !== letters.toUpperCase() && !dash) continue
    if (CODE_STOP.has(letters.toUpperCase())) continue
    out.push({ code: `${letters.toUpperCase()}${dash ? '-' : ''}${digits}${suffix}`, start: m.index!, end: m.index! + whole.length })
  }
  return out
}

/** khoá so khớp mã: "AC-261" ≡ "AC261" ≡ "ac-261" */
export const codeKey = (code: string): string => code.toUpperCase().replace(/[^A-Z0-9]/g, '')

/** Mã sản phẩm trong chuỗi (không trùng, giữ dạng viết đầu tiên) */
export function extractProductCodes(text: string): string[] {
  return uniqueCodes(findProductCodes(text).map((h) => h.code))
}

export function uniqueCodes(codes: Iterable<string>): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const c of codes) {
    const k = codeKey(c)
    if (!k || seen.has(k)) continue
    seen.add(k)
    out.push(c)
  }
  return out
}

// ───────────────────────── ngày / giờ ─────────────────────────

export interface ViDateTimes {
  /** "27/11" */
  dates: string[]
  /** "09:00" (24h) */
  times: string[]
  /** giờ dạng số (9, 22, 9.5) — theo thứ tự xuất hiện */
  hours: number[]
}

interface Span {
  start: number
  end: number
}

const DATE_RES: RegExp[] = [
  /(?<![\p{N}.,/])(\d{1,2})\s*\/\s*(\d{1,2})(?:\s*\/\s*(\d{2,4}))?(?![\p{N}])/gu,
  /ngày\s+(\d{1,2})\s*(?:tháng\s+|[.-])(\d{1,2})(?![\p{N}])/gu,
  /(?<![\p{N}])(\d{1,2})\s+tháng\s+(\d{1,2})(?![\p{N}])/gu,
]
const CLOCK_RE = /(?<![\p{L}\p{N}:.,])(\d{1,2})\s*(?:h|giờ)\s*(\d{2})?(?:\s*(?:phút|p))?(?:\s+(sáng|trưa|chiều|tối|đêm))?(?![\p{L}\p{N}])/gu
const COLON_TIME_RE = /(?<![\p{N}:.,])(\d{1,2}):(\d{2})(?![\p{N}])/gu

function scanDateTimes(lower: string): { dates: { s: string; span: Span }[]; times: { h: number; s: string; span: Span }[] } {
  const dates: { s: string; span: Span }[] = []
  const times: { h: number; s: string; span: Span }[] = []
  const taken = (a: number, b: number): boolean => [...dates.map((d) => d.span), ...times.map((t) => t.span)].some((x) => a < x.end && b > x.start)
  for (const re of DATE_RES)
    for (const m of lower.matchAll(re)) {
      const d = Number(m[1])
      const mo = Number(m[2])
      if (d < 1 || d > 31 || mo < 1 || mo > 12) continue
      const span = { start: m.index!, end: m.index! + m[0].length }
      if (taken(span.start, span.end)) continue
      dates.push({ s: `${d}/${mo}`, span })
    }
  const pushTime = (h: number, min: number, period: string | undefined, span: Span): void => {
    if (h > 24 || min > 59 || taken(span.start, span.end)) return
    if (period && h < 12 && /chiều|tối/.test(period)) h += 12
    else if (period === 'đêm' && h < 12 && h >= 6) h += 12
    else if (period === 'trưa' && h < 5) h += 12
    times.push({ h: h + min / 60, s: `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`, span })
  }
  for (const m of lower.matchAll(COLON_TIME_RE)) pushTime(Number(m[1]), Number(m[2]), undefined, { start: m.index!, end: m.index! + m[0].length })
  for (const m of lower.matchAll(CLOCK_RE)) pushTime(Number(m[1]), m[2] ? Number(m[2]) : 0, m[3], { start: m.index!, end: m.index! + m[0].length })
  dates.sort((a, b) => a.span.start - b.span.start)
  times.sort((a, b) => a.span.start - b.span.start)
  return { dates, times }
}

/** Ngày & giờ trong câu/chữ: "27/11", "ngày 27 tháng 11", "9h", "22H", "09:00", "9 giờ sáng", "10 giờ tối" */
export function parseViDateTimes(text: string): ViDateTimes {
  const { dates, times } = scanDateTimes(text.normalize('NFC').toLowerCase())
  return { dates: [...new Set(dates.map((d) => d.s))], times: times.map((t) => t.s), hours: times.map((t) => t.h) }
}

// ───────────────────────── số tiền / số lượng ─────────────────────────

const PLACEHOLDER_NUM_RE = /(?<![\p{L}])(?:\d+[.,]?)*[xX]{2,}(?:[.,][xX\d]+)*[kK]?(?![\p{L}])/gu

const DIGIT_WORDS: Record<string, number> = {
  không: 0,
  một: 1,
  mốt: 1,
  hai: 2,
  ba: 3,
  bốn: 4,
  tư: 4,
  năm: 5,
  lăm: 5,
  nhăm: 5,
  sáu: 6,
  bảy: 7,
  bẩy: 7,
  tám: 8,
  chín: 9,
  mười: 10,
}
const MUL_WORDS: Record<string, number> = { trăm: 100, tram: 100, mươi: 10, chục: 10, chuc: 10 }
const BIG_WORDS: Record<string, number> = { nghìn: 1e3, ngàn: 1e3, nghin: 1e3, ngan: 1e3, triệu: 1e6, trieu: 1e6, củ: 1e6, tỷ: 1e9, tỉ: 1e9 }
const HALF_WORDS = new Set(['rưỡi', 'ruoi'])
const FILL_WORDS = new Set(['linh', 'lẻ'])
const CUR_WORDS = new Set(['đ', 'vnd', 'vnđ', 'đồng', 'dong', 'd'])

type PTok =
  | { t: 'n'; v: number; digits: number; word: boolean; decimal: boolean }
  | { t: 'mul'; m: number }
  | { t: 'big'; b: number }
  | { t: 'half' }
  | { t: 'fill' }
  | { t: 'cur' }

function numToken(s: string): { v: number; digits: number; decimal: boolean } {
  if (/^\d{1,3}(?:\.\d{3})+$/.test(s) || /^\d{1,3}(?:,\d{3})+$/.test(s)) return { v: Number(s.replace(/[.,]/g, '')), digits: s.replace(/\D/g, '').length, decimal: false }
  if (/^\d+[.,]\d+$/.test(s)) return { v: Number(s.replace(',', '.')), digits: 0, decimal: true }
  if (/^\d+$/.test(s)) return { v: Number(s), digits: s.length, decimal: false }
  return { v: Number(s.replace(/[.,]/g, '')), digits: 0, decimal: false }
}

/** Tính giá trị một cụm số (có thể ra nhiều số nếu gặp đơn vị lớn hơn: "500K 1 triệu") */
function evalPhrase(toks: PTok[]): number[] {
  const out: number[] = []
  let total = 0
  let group = 0
  let pending: Extract<PTok, { t: 'n' }> | null = null
  let lastBig = 0
  let lastMul = 0
  let lastKind: 'big' | 'mul' | null = null
  let fill = false
  let has = false
  const finish = (): void => {
    if (pending) {
      const p = pending
      if (fill) group += p.v
      else if (lastKind === 'big' && group === 0) {
        // "1 triệu 590" → 590 nghìn · "1 triệu 4"/"2 triệu tư" → 400 nghìn · "1 nghìn 2" → 1.200
        if (p.word && p.v < 10) total += (p.v * lastBig) / 10
        else if (!p.decimal && p.digits > 0 && p.digits <= 3) total += (p.v * lastBig) / 10 ** p.digits
        else total += p.v
      } else if (lastKind === 'mul' && lastMul === 100 && p.v < 10 && (p.word || p.digits === 1)) group += p.v * 10 // "trăm hai" = 120
      else group += p.v
    }
    // "1 triệu năm trăm" (nói tắt) → năm trăm NGHÌN
    if (group) total += lastBig ? (group * lastBig) / 1000 : group
    if (has) out.push(total)
    total = 0
    group = 0
    pending = null
    lastBig = 0
    lastMul = 0
    lastKind = null
    fill = false
    has = false
  }
  for (const tok of toks) {
    switch (tok.t) {
      case 'n':
        if (pending) group += pending.v // "mười lăm"
        pending = tok
        has = true
        break
      case 'mul':
        group += (pending ? pending.v : 1) * tok.m
        pending = null
        lastKind = 'mul'
        lastMul = tok.m
        break
      case 'big': {
        if (lastBig && tok.b >= lastBig) {
          // đơn vị lớn hơn/bằng đơn vị trước → số mới ("500K 1 triệu")
          const p = pending
          pending = null
          finish()
          if (p) {
            pending = p
            has = true
          }
        }
        let g = group + (pending ? pending.v : 0)
        if (g === 0) g = 1
        total += g * tok.b
        group = 0
        pending = null
        lastBig = tok.b
        lastKind = 'big'
        fill = false
        has = true
        break
      }
      case 'half':
        if (!pending && lastKind === 'big' && group === 0) total += lastBig / 2
        else if (!pending && lastKind === 'mul') group += lastMul / 2
        break
      case 'fill':
        fill = true
        break
      case 'cur':
        break
    }
  }
  finish()
  return out
}

interface RawTok {
  text: string
  start: number
  end: number
  num: boolean
}

/** Các vùng không phải số tiền: mã SP, ngày, giờ, chỗ trống "XXX" */
function maskSpans(lower: string, original: string): { masks: Span[]; placeholders: number[] } {
  const masks: Span[] = []
  for (const h of findProductCodes(original)) masks.push({ start: h.start, end: h.end })
  const { dates, times } = scanDateTimes(lower)
  for (const d of dates) masks.push(d.span)
  for (const t of times) masks.push(t.span)
  const placeholders: number[] = []
  for (const m of lower.matchAll(PLACEHOLDER_NUM_RE)) {
    masks.push({ start: m.index!, end: m.index! + m[0].length })
    placeholders.push(m.index!)
  }
  return { masks, placeholders }
}

function amountHits(text: string): { pos: number; end: number; v: number }[] {
  const original = text.normalize('NFC')
  const lower = original.toLowerCase()
  const { masks, placeholders } = maskSpans(lower, original)
  // vùng bị che → ký tự ngắt cụm (giữ nguyên độ dài UTF-16 để vị trí không lệch)
  let src = lower
  if (masks.length) {
    const arr = lower.split('')
    for (const m of masks) for (let i = m.start; i < m.end && i < arr.length; i++) arr[i] = '\u0001'
    src = arr.join('')
  }
  const toks: RawTok[] = []
  for (const m of src.matchAll(/\d+(?:[.,]\d+)*|\p{L}+/gu)) toks.push({ text: m[0], start: m.index!, end: m.index! + m[0].length, num: /^\d/.test(m[0]) })

  const hits: { pos: number; end: number; v: number }[] = placeholders.map((pos) => ({ pos, end: pos, v: NaN }))
  let phrase: PTok[] = []
  let phraseStart = 0
  let phraseEnd = 0
  let prevEnd = -1
  let prevTok: PTok | null = null
  const flush = (): void => {
    if (phrase.length) {
      const hasDigit = phrase.some((p) => p.t === 'n' && !p.word)
      const wordsOnly = !hasDigit
      const strong = phrase.some((p) => p.t === 'mul' || p.t === 'big' || p.t === 'half' || (p.t === 'n' && p.word && p.v === 10))
      // chữ số đứng một mình ("năm nay", "một nhịp", "ba mẹ") không phải con số
      if (!wordsOnly || strong) for (const v of evalPhrase(phrase)) hits.push({ pos: phraseStart, end: phraseEnd, v })
    }
    phrase = []
    prevTok = null
  }
  for (const rt of toks) {
    const gap = prevEnd >= 0 ? src.slice(prevEnd, rt.start) : ''
    const joined = prevEnd >= 0 && /^\s*$/.test(gap) && !gap.includes('\n')
    let tok: PTok | null = null
    if (rt.num) {
      const n = numToken(rt.text)
      tok = { t: 'n', v: n.v, digits: n.digits, word: false, decimal: n.decimal }
    } else {
      const w = rt.text
      if (w in DIGIT_WORDS) tok = { t: 'n', v: DIGIT_WORDS[w], digits: 1, word: true, decimal: false }
      else if (w in MUL_WORDS) tok = { t: 'mul', m: MUL_WORDS[w] }
      else if (w in BIG_WORDS) tok = { t: 'big', b: BIG_WORDS[w] }
      else if (w === 'k' && gap === '' && prevTok?.t === 'n' && !prevTok.word) tok = { t: 'big', b: 1e3 }
      else if (w === 'tr' && prevTok?.t === 'n' && (gap === '' || gap === ' ')) tok = { t: 'big', b: 1e6 }
      else if (HALF_WORDS.has(w)) tok = { t: 'half' }
      else if (FILL_WORDS.has(w)) tok = { t: 'fill' }
      else if (CUR_WORDS.has(w) && prevTok?.t !== undefined && (gap === '' || w.length > 1)) tok = { t: 'cur' }
    }
    if (!tok) {
      flush()
      prevEnd = rt.end
      continue
    }
    let canJoin = joined && phrase.length > 0
    if (canJoin && tok.t === 'n' && prevTok?.t === 'n') {
      // hai số liền nhau chỉ ghép khi là "mười" + chữ số ("mười lăm")
      canJoin = prevTok.word && prevTok.v === 10 && tok.word && tok.v < 10
    }
    if (canJoin && prevTok?.t === 'cur') canJoin = false
    if (!canJoin) {
      flush()
      // từ đơn vị/phụ không mở đầu được một số ("hàng triệu", "trăm")
      if (tok.t !== 'n') {
        prevEnd = rt.end
        continue
      }
      phraseStart = rt.start
    }
    phrase.push(tok)
    prevTok = tok
    prevEnd = rt.end
    phraseEnd = rt.end
  }
  flush()
  return hits.sort((a, b) => a.pos - b.pos)
}

/**
 * Vị trí các cụm số tiền trong câu (theo chuỗi đã chuẩn hoá NFC): `start`–`end` là khoảng ký tự của cả cụm
 * ("1 triệu rưỡi", "900K"). Một cụm chứa hai số ("500K 1 triệu") cho hai mục cùng khoảng.
 */
export function amountSpans(text: string): { start: number; end: number; v: number }[] {
  return amountHits(text)
    .filter((h) => Number.isFinite(h.v) && h.end > h.pos)
    .map((h) => ({ start: h.pos, end: h.end, v: h.v }))
}

/**
 * Các con số (giá, số lượng) trong câu theo thứ tự — đơn vị VND khi có "K/nghìn/triệu…".
 * Chỗ chưa điền ("7XX", "4.XXX") cho NaN. Ngày, giờ, mã sản phẩm KHÔNG tính.
 */
export function parseViAmounts(text: string): number[] {
  return amountHits(text).map((h) => h.v)
}

/** Con số dùng để đối chiếu lời nói (giá/số lượng + giờ), bỏ chỗ chưa điền */
export function lineNumbers(text: string): number[] {
  return [...parseViAmounts(text).filter(Number.isFinite), ...parseViDateTimes(text).hours]
}

/** Có chỗ chưa điền kiểu "XXX", "4.XXX", "???" */
export function hasPlaceholder(text: string): boolean {
  return new RegExp(PLACEHOLDER_NUM_RE.source, 'u').test(text) || /\?{3,}/.test(text)
}

/** Hai con số coi là một: bằng nhau, hoặc lệch ×1000 (nói "chín trăm" ≙ chữ "900K") */
export function sameAmount(a: number, b: number): boolean {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false
  const eq = (x: number, y: number): boolean => Math.abs(x - y) <= Math.max(1e-6, Math.abs(y) * 1e-9)
  return eq(a, b) || eq(a * 1000, b) || eq(b * 1000, a)
}

/** Giá nhắc kèm từng mã sản phẩm trong câu: "A-100 từ 1 triệu 590 chỉ còn 900K, A-105 …" */
export function amountsNearCodes(text: string): Map<string, number[]> {
  const t = text.normalize('NFC')
  const codes = findProductCodes(t)
  const out = new Map<string, number[]>()
  codes.forEach((c, i) => {
    const after = t.slice(c.end, codes[i + 1]?.start ?? t.length)
    let nums = parseViAmounts(after).filter(Number.isFinite)
    if (!nums.length) nums = parseViAmounts(t.slice(codes[i - 1]?.end ?? 0, c.start)).filter(Number.isFinite)
    const k = codeKey(c.code)
    out.set(k, [...(out.get(k) ?? []), ...nums])
  })
  return out
}

/** 1590000 → "1.590.000đ" */
export function formatVnd(n: number): string {
  if (!Number.isFinite(n)) return '?'
  return `${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ`
}
