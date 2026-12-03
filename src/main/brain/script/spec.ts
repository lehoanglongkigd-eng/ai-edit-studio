/**
 * ĐỌC HIỂU KỊCH BẢN (offline, không cần AI) → ScriptSpec.
 *  - cột "Lời thoại Host" → các câu thoại s1.l1… (phần CHÍNH để cắt đối chiếu lần quay)
 *  - cột "Text trên màn hình" → chữ đã phân loại (giá, mã SP, ngày giờ, CTA, voucher, đếm ngược, danh sách…)
 *  - cột "Hình ảnh/Diễn xuất" (+ #tag) → diễn xuất, cách sản phẩm xuất hiện, ý đồ hiệu ứng
 * Claude có thể đọc lại để bổ sung (interpret.ts) — nhưng bản offline phải tự dùng được.
 */
import { basename, extname } from 'node:path'
import type { EffectIntent, ScreenText, ScreenTextKind, ScriptSpec, SpecLine, SpecScene } from '@shared/brain/script-spec'
import { hashString } from '@shared/ids'
import { readScriptRows, scriptTextToRows, splitScreenTextCell, tablesToRows, type Delivery, type ScriptColumns, type ScriptRow } from '../../ai/script'
import { lintSpec } from './lint'
import {
  codeKey,
  extractProductCodes,
  findProductCodes,
  foldVi,
  lineNumbers,
  normalizeVi,
  parseViAmounts,
  parseViDateTimes,
  sameAmount,
  stripDiacritics,
  uniqueCodes,
} from './numbers-vi'

export interface BuildSpecInput {
  /** file kịch bản (.xlsx/.docx/.txt/.md) */
  path?: string
  /** hoặc nội dung: văn bản theo cú pháp app, hoặc HTML có <table> */
  text?: string
  /** phương án (bảng) thứ mấy trong file */
  variant?: number
  /** văn bản: cách nói của dòng không có "Host:" / "VO:" (ô "Ghi nhanh" = 'vo') */
  defaultDelivery?: Delivery
  /** văn bản: mỗi dòng tự quyết cách nói (ô "Ghi nhanh") */
  perLine?: boolean
}

export async function buildScriptSpec(input: BuildSpecInput): Promise<ScriptSpec> {
  const variant = input.variant ?? 0
  if (input.path) {
    const r = await readScriptRows(input.path, variant)
    return specFromRows(r.rows, { source: r.source, title: r.title ?? basename(input.path, extname(input.path)), columns: r.columns })
  }
  const text = input.text ?? ''
  if (/<table[\s>]/i.test(text)) {
    const tables = tablesToRows(text)
    if (tables.length) {
      const t = tables[Math.max(0, Math.min(variant, tables.length - 1))]
      return specFromRows(t.rows, { source: 'table', title: t.title, columns: t.columns })
    }
  }
  return specFromRows(scriptTextToRows(text, { defaultDelivery: input.defaultDelivery, perLine: input.perLine }), { source: 'text' })
}

// ───────────────────────── tag & ý đồ hiệu ứng ─────────────────────────

const TAG_INTENTS: Record<string, EffectIntent> = {
  'punch-in': 'punch-in',
  punchin: 'punch-in',
  'zoom-mat': 'punch-in',
  'zoom-sp': 'zoom-product',
  'zoom-san-pham': 'zoom-product',
  'zoom-product': 'zoom-product',
  'can-sp': 'zoom-product',
  'gach-gia': 'strike-price',
  'strike-price': 'strike-price',
  'dem-nguoc': 'countdown',
  countdown: 'countdown',
  'hien-tung-chu': 'reveal-word',
  'reveal-word': 'reveal-word',
  'chu-chay': 'reveal-word',
  'hien-tung-dong': 'reveal-line',
  'reveal-line': 'reveal-line',
  'logo-cuoi': 'logo-end',
  'logo-end': 'logo-end',
  logo: 'logo-end',
  flash: 'flash',
  'chop-sang': 'flash',
  rung: 'shake',
  shake: 'shake',
  whoosh: 'whoosh',
  vut: 'whoosh',
  nay: 'pop',
  pop: 'pop',
  'sp-hien': 'product-reveal',
  'hien-sp': 'product-reveal',
  'product-reveal': 'product-reveal',
}

const TAG_RE = /(^|[\s,;(])#([\p{L}\p{N}][\p{L}\p{N}_-]*)/gu
const tagKey = (t: string): string => stripDiacritics(t).toLowerCase().replace(/_/g, '-')

/** #tag ý đồ hiệu ứng trong chuỗi (chỉ tag app hiểu) */
export function tagIntents(text: string): EffectIntent[] {
  const out: EffectIntent[] = []
  for (const m of text.matchAll(TAG_RE)) {
    const it = TAG_INTENTS[tagKey(m[2])]
    if (it && !out.includes(it)) out.push(it)
  }
  return out
}

/** bỏ các #tag app hiểu khỏi chuỗi (tag lạ giữ nguyên) */
function stripTags(text: string): string {
  return text
    .split('\n')
    .map((l) =>
      l
        .replace(TAG_RE, (whole, pre: string, tag: string) => (TAG_INTENTS[tagKey(tag)] ? pre : whole))
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean)
    .join('\n')
}

const PRODUCT_CTX = /(sản phẩm|\bsp\b|máy|nồi|quạt|bếp|bình|hộp|deal|giá|product)/u
const HOST_CTX = /(host|\bmc\b|người mẫu|ekip|nhân vật|\bkol\b|cười|biểu cảm|chỉ tay|chỉ vào|chỉ thẳng|giơ|cầm|nhìn|tạo dáng|\bhô\b|vỗ tay|tiến|đẩy|đặt|nháy mắt|gật|ngạc nhiên|hào hứng|bất ngờ|giả vờ)/u

const KW_RULES: { re: RegExp; intent: EffectIntent | ((s: string, hasCode: boolean) => EffectIntent | null) }[] = [
  { re: /(zoom|cận|phóng to|phóng lớn|punch|tiến (sát|gần) (camera|ống kính|máy quay)|sát camera|dí sát)/u, intent: (s, code) => (PRODUCT_CTX.test(s) || code ? 'zoom-product' : 'punch-in') },
  { re: /(gạch giá|gạch ngang|giá cũ|gạch bỏ)/u, intent: 'strike-price' },
  { re: /(đếm ngược|countdown|đếm giờ)/u, intent: 'countdown' },
  { re: /(chữ chạy|chạy chữ|hiện từng chữ|từng chữ|chữ hiện theo|karaoke)/u, intent: 'reveal-word' },
  { re: /(từng dòng|lần lượt (xuất hiện|hiện))/u, intent: 'reveal-line' },
  { re: /logo/u, intent: 'logo-end' },
  { re: /(nảy|\bpop\b|bật lên|bật lớn|bật ra|nhún)/u, intent: 'pop' },
  { re: /(xuất hiện|hiện ra|trượt vào|bay vào|vào khung hình|lộ diện|mở hộp|unbox)/u, intent: (s, code) => (PRODUCT_CTX.test(s) || code ? 'product-reveal' : null) },
  { re: /(flash|chớp sáng|lóe sáng|loé sáng|nháy sáng|chớp nháy)/u, intent: 'flash' },
  { re: /(\brung\b|lắc mạnh|shake|giật hình)/u, intent: 'shake' },
  { re: /(whoosh|vút|lướt nhanh|swipe|lia nhanh)/u, intent: 'whoosh' },
]

const visualSentences = (text: string): string[] =>
  stripTags(text)
    .split(/\n|(?<=[.!?…;])\s+/u)
    .map((s) => s.trim())
    .filter(Boolean)

/** Ý đồ hiệu ứng từ từ khoá tiếng Việt trong cột hình ảnh/diễn xuất */
export function keywordIntents(text: string): EffectIntent[] {
  const out: EffectIntent[] = []
  for (const sentence of visualSentences(text)) {
    const s = sentence.normalize('NFC').toLowerCase()
    const hasCode = extractProductCodes(sentence).length > 0
    for (const rule of KW_RULES) {
      if (!rule.re.test(s)) continue
      const it = typeof rule.intent === 'function' ? rule.intent(s, hasCode) : rule.intent
      if (it && !out.includes(it)) out.push(it)
    }
  }
  return out
}

// ───────────────────────── câu thoại ─────────────────────────

const MIN_LINE_WORDS = 3
const wordCount = (s: string): number => (normalizeVi(s) ? normalizeVi(s).split(' ').length : 0)

/**
 * Lời thoại → các câu: tách theo xuống dòng và . ! ? … (không tách "1.590K");
 * câu quá ngắn ("BLACK FRIDAY!", "HẸN BẠN!") được gộp với câu kế tiếp (hoặc câu trước nếu ở cuối).
 */
export function splitSpokenLines(narration: string): string[] {
  const segs: string[] = []
  for (const line of narration.split('\n'))
    for (const s of line.split(/(?<=[.!?…]+["”’')\]]*)\s+/u)) {
      const t = s.trim()
      if (t && /[\p{L}\p{N}]/u.test(t)) segs.push(t)
    }
  const out: string[] = []
  let carry = ''
  for (const s of segs) {
    const cur = carry ? `${carry} ${s}` : s
    if (wordCount(cur) < MIN_LINE_WORDS) {
      carry = cur
      continue
    }
    out.push(cur)
    carry = ''
  }
  if (carry) {
    if (out.length) out[out.length - 1] = `${out[out.length - 1]} ${carry}`
    else out.push(carry)
  }
  return out
}

// ───────────────────────── chữ trên màn hình ─────────────────────────

/** Ô chữ trên màn hình → từng mục: xuống dòng, " | ", ";" (trừ "VOUCHER: 50K; 100K" giữ nguyên một mục); bỏ #tag */
export const splitScreenTexts = (cell: string): string[] => splitScreenTextCell(stripTags(cell))

/** khoá so khớp nhãn: không dấu, chữ thường, giữ dấu ":" */
const foldKey = (s: string): string => stripDiacritics(s).toLowerCase().replace(/\s+/g, ' ').trim()

type LabelKind = ScreenTextKind | 'unwrap'
const LABELS: [RegExp, LabelKind][] = [
  [/^(gia|gia live|gia ban|gia soc|gia sale|gia goc|gia km|gia khuyen mai|gia uu dai|gia moi|price)$/, 'price'],
  [/^(ma|ma sp|ma san pham|ma hang|code|sku|model)$/, 'code'],
  [/^(ngay|ngay live|ngay gio|thoi gian|lich|lich live|gio|gio live|khung gio|date|time)$/, 'datetime'],
  [/^(cta|keu goi|call to action)$/, 'cta'],
  [/^(voucher|ma giam gia|ma giam|coupon)$/, 'voucher'],
  [/^(dem nguoc|countdown)$/, 'countdown'],
  [/^(ds|list|danh sach|items?)$/, 'list'],
  [/^(tieu de|tieu de lon|headline|title)$/, 'headline'],
  [/^(tu khoa|keyword|nhan manh|key)$/, 'keyword'],
  [/^(text|chu|chu tren man hinh)$/, 'unwrap'],
]
const LABEL_RE = /^(\p{L}[^:：]{0,23}?)\s*[:：]\s*(.+)$/u

const MONEY_RE = /(\d\s*(?:k|nghìn|ngàn|tr|triệu|tỷ|tỉ|đ|₫|vnđ|vnd|đồng)(?![\p{L}])|\d{1,3}(?:[.,]\d{3})+(?!\d)|(?:^|\s)(?:giá|chỉ còn|còn)\s+(?:\d|[xX]{2,}))/iu
const PLACEHOLDER_RE = /(?<![\p{L}])(?:\d+[.,]?)*[xX]{2,}(?:[.,][xX\d]+)*[kK]?(?![\p{L}])/u
const PLACEHOLDER_G = new RegExp(PLACEHOLDER_RE.source, 'gu')
const ARROW_RE = /(→|->|=>|➜|➔|⇒|⟶|>>|(?<![\p{L}])(?:chỉ còn|còn|xuống)(?![\p{L}]))/iu
const OLD_WORD_RE = /(?<![\p{L}])(từ|giá gốc|giá cũ|niêm yết|gốc)(?![\p{L}])/iu
const NEW_FROM_RE = /(?<![\p{L}])(chỉ từ|giá từ|chỉ)\s+(?:từ\s+)?\d/iu
const AMOUNT_SUBSTR_RE = /\d[\d.,]*\s*(?:k|nghìn|ngàn|tr|triệu|tỷ|tỉ|đ|₫|vnđ|vnd|đồng)?(?:\s*\d+(?![\d.,]))?/giu
const PRICE_WORDS_RE = /(?<![\p{L}])(giá|chỉ còn|chỉ|còn|từ|live|sale|gốc|niêm yết|cũ|mới|only|sốc|ưu đãi|khuyến mãi|xuống)(?![\p{L}])/giu
const LIST_SPLIT_RE = /\s+[–—-]\s+|\s*[•|+]\s*|\s*,\s*/u
const COUNTDOWN_RE = /(đếm ngược|countdown|^\s*(còn\s+)?\d+\s*(tiếng|phút|giây|ngày)(?![\p{L}])|^\s*còn\s+\d+\s*giờ(?![\p{L}]))/iu
const CTA_RE =
  /^(cta\b|đặt|lưu|vào|xem|săn|bấm|nhấn|follow|đăng ký|theo dõi|mua|chốt|inbox|comment|bình luận|chia sẻ|ghé|tải|click|tap|đừng bỏ lỡ|nhanh tay|hẹn|có mặt|đến ngay|canh|rinh|order|like|share|nhắn|gọi|liên hệ|truy cập|quét|đặt lịch|ib)(?![\p{L}])/iu
const VOUCHER_RE = /(voucher|mã giảm|coupon|freeship)/iu

const isAmountItem = (s: string): boolean => {
  const t = s.trim().toLowerCase()
  return !!t && t.replace(AMOUNT_SUBSTR_RE, ' ').replace(/[\s–—\-,;/|•+&]/g, '') === '' && /\d/.test(t)
}

function priceFields(body: string): Pick<ScreenText, 'oldPrice' | 'newPrice'> {
  const amounts = parseViAmounts(body)
  const fin = (v: number | undefined): number | undefined => (v !== undefined && Number.isFinite(v) && v > 0 ? v : undefined)
  if (amounts.length >= 2) {
    const a = amounts[0]
    const b = amounts[amounts.length - 1]
    if (ARROW_RE.test(body) || OLD_WORD_RE.test(body) || (Number.isFinite(a) && Number.isFinite(b) && a > b)) return { oldPrice: fin(a), newPrice: fin(b) }
    return { newPrice: fin(b) }
  }
  if (amounts.length === 1) {
    if (OLD_WORD_RE.test(body) && !NEW_FROM_RE.test(body) && !/chỉ còn|còn/iu.test(body)) return { oldPrice: fin(amounts[0]) }
    return { newPrice: fin(amounts[0]) }
  }
  return {}
}

function priceLabel(body: string): string | undefined {
  // giữ nguyên mã SP ("Máy A-100 900K") trong khi bỏ các con số
  const hits = findProductCodes(body)
  let t0 = body
  for (const h of [...hits].reverse()) t0 = `${t0.slice(0, h.start)}\u0002${t0.slice(h.end)}`
  let k = 0
  const t = t0
    .replace(PLACEHOLDER_G, ' ')
    .replace(AMOUNT_SUBSTR_RE, ' ')
    .replace(PRICE_WORDS_RE, ' ')
    .replace(/[→>=➜➔⇒⟶:：\-–—!.,;]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\u0002/g, () => hits[k++]?.code ?? '')
  return /\p{L}/u.test(t) ? t : undefined
}

const listItems = (body: string): string[] =>
  body
    .split(/\s*;\s*|\s*,\s*|\s+[–—-]\s+|\s*[•|+]\s*|\s+\/\s+/u)
    .map((s) => s.trim())
    .filter(Boolean)

function dateTimeFields(body: string): Pick<ScreenText, 'date' | 'time'> {
  const dt = parseViDateTimes(body)
  return {
    ...(dt.dates.length ? { date: dt.dates.join(', ') } : {}),
    ...(dt.times.length ? { time: dt.times.slice(0, 2).join('–') } : {}),
  }
}

/** Phân loại một mục chữ trên màn hình (offline, bằng mẫu) */
export function classifyScreenText(raw0: string, ctx: { voucher?: boolean } = {}): ScreenText {
  const raw = raw0.trim()
  let body = raw
  let forced: ScreenTextKind | undefined
  let label: string | undefined
  let code: string | undefined
  const m = LABEL_RE.exec(raw)
  if (m) {
    const key = foldKey(m[1])
    const known = LABELS.find(([re]) => re.test(key))?.[1]
    const labelCodes = extractProductCodes(m[1])
    if (known === 'unwrap') body = m[2].trim()
    else if (known) {
      forced = known
      body = m[2].trim()
    } else if (labelCodes.length && foldVi(m[1]).replace(/\s/g, '').length <= codeKey(labelCodes[0]).length + 1) {
      // "A-100: 900K" → giá của mã A-100
      code = labelCodes[0]
      label = m[1].trim()
      body = m[2].trim()
      if (/\d/.test(body) || PLACEHOLDER_RE.test(body)) forced = 'price'
    } else if (MONEY_RE.test(m[2]) || PLACEHOLDER_RE.test(m[2])) {
      label = m[1].trim()
      body = m[2].trim()
      forced = 'price'
    }
  }
  const make = (kind: ScreenTextKind, extra: Partial<ScreenText> = {}): ScreenText => {
    const st: ScreenText = { raw, kind, ...extra }
    for (const k of Object.keys(st) as (keyof ScreenText)[]) if (st[k] === undefined) delete st[k]
    return st
  }
  const priceOf = (s: string): ScreenText => make('price', { label: label ?? priceLabel(s), code: code ?? extractProductCodes(raw)[0], ...priceFields(s) })

  switch (forced) {
    case 'price':
      return priceOf(body)
    case 'code':
      return make('code', { code: extractProductCodes(body)[0] ?? body, text: body })
    case 'datetime':
      return make('datetime', { ...dateTimeFields(body), text: body })
    case 'cta':
    case 'countdown':
    case 'headline':
    case 'keyword':
      return make(forced, { text: body })
    case 'voucher':
    case 'list':
      return make(forced, { items: listItems(body), text: body })
  }

  const lower = body.normalize('NFC').toLowerCase()
  if (COUNTDOWN_RE.test(lower)) return make('countdown', { text: body })
  const dt = parseViDateTimes(body)
  const money = MONEY_RE.test(body) || (PLACEHOLDER_RE.test(body) && /giá|chỉ|còn/iu.test(body))
  if ((dt.dates.length || dt.times.length) && !money) return make('datetime', { ...dateTimeFields(body), text: body })
  const codes = extractProductCodes(body)
  if (codes.length && !money && foldVi(body).startsWith(foldVi(codes[0]))) return make('code', { code: codes[0], text: body })
  // danh sách: ≥3 mục ngắn, hoặc ≥2 mục toàn là số tiền ("60K – 300K – 500K")
  const items = body.split(LIST_SPLIT_RE).map((s) => s.trim()).filter(Boolean)
  const allAmounts = items.length >= 2 && items.every(isAmountItem)
  if (allAmounts) {
    const am = items.map((s) => parseViAmounts(s)[0])
    const drop = items.length === 2 && Number.isFinite(am[0]) && Number.isFinite(am[1]) && am[0] > am[1]
    if (!drop && !ARROW_RE.test(body)) return make(ctx.voucher || VOUCHER_RE.test(body) ? 'voucher' : 'list', { items, text: body })
  }
  if (items.length >= 3 && items.every((s) => wordCount(s) <= 5) && !money) return make('list', { items, text: body })
  if (VOUCHER_RE.test(body)) {
    const vi = listItems(body).filter(isAmountItem)
    return make('voucher', { ...(vi.length ? { items: vi } : {}), text: body })
  }
  if (money) return priceOf(body)
  if (CTA_RE.test(lower)) return make('cta', { text: body })
  if (wordCount(body) <= 2 && !/[.!?]/.test(body)) return make('keyword', { text: body })
  return make('headline', { text: body })
}

/** câu thoại đi kèm chữ: theo mã SP → con số → ngày/giờ → từ khoá trùng */
function linkLine(st: ScreenText, lines: SpecLine[]): string | undefined {
  if (!lines.length) return undefined
  const codes = new Set([...(st.code ? [st.code] : []), ...extractProductCodes(st.raw)].map(codeKey))
  if (codes.size) {
    const l = lines.find((x) => x.codes.some((c) => codes.has(codeKey(c))))
    if (l) return l.id
  }
  const amounts = [st.newPrice, st.oldPrice, ...(st.items ?? []).flatMap((i) => parseViAmounts(i))].filter((v): v is number => v !== undefined && Number.isFinite(v))
  if (st.kind !== 'datetime' && !amounts.length) amounts.push(...parseViAmounts(st.raw).filter(Number.isFinite))
  if (amounts.length) {
    const l = lines.find((x) => amounts.some((a) => x.numbers.some((n) => sameAmount(n, a))))
    if (l) return l.id
  }
  const dt = parseViDateTimes(st.raw)
  if (dt.dates.length || dt.hours.length) {
    const l =
      lines.find((x) => parseViDateTimes(x.text).dates.some((d) => dt.dates.includes(d))) ??
      lines.find((x) => parseViDateTimes(x.text).hours.some((h) => dt.hours.includes(h)))
    if (l) return l.id
  }
  const words = new Set(foldVi(st.text ?? st.raw).split(' ').filter((w) => w.length >= 2))
  if (!words.size) return undefined
  let best: { id: string; score: number } | null = null
  for (const x of lines) {
    const lw = new Set(foldVi(x.text).split(' '))
    let hit = 0
    for (const w of words) if (lw.has(w)) hit++
    const score = hit / words.size
    if (score >= 0.5 && (!best || score > best.score)) best = { id: x.id, score }
  }
  return best?.id
}

// ───────────────────────── thời lượng ─────────────────────────

const toSec = (x: string): number => {
  if (x.includes(':')) {
    const [mm, ss] = x.split(':')
    return Number(mm) * 60 + Number(ss)
  }
  return Number(x.replace(',', '.'))
}
const NUM = '(\\d+(?::\\d{1,2})?(?:[.,]\\d+)?)'
const RANGE_RE = new RegExp(`${NUM}\\s*(?:s|giây|giay|sec)?\\s*(?:[-–—~]|đến|tới|to)\\s*${NUM}\\s*(?:s|giây|giay|sec)?`, 'iu')
const SINGLE_RE = /(\d+(?:[.,]\d+)?)\s*(?:s|giây|giay|sec)(?![\p{L}])/iu

/** "(0–4s)" → 4 · "4-17s" → 13 · "5 giây" → 5 · "0:04-0:10" → 6 */
export function parseTimeHint(hint: string | undefined): number | undefined {
  if (!hint) return undefined
  const h = hint.normalize('NFC').toLowerCase()
  const r = RANGE_RE.exec(h)
  let v: number | undefined
  if (r) v = toSec(r[2]) - toSec(r[1])
  else {
    const s = SINGLE_RE.exec(h)
    if (s) v = toSec(s[1])
    else if (/^\s*\d+(?:[.,]\d+)?\s*$/.test(h)) v = toSec(h.trim())
  }
  return v !== undefined && Number.isFinite(v) && v > 0 ? Math.round(v * 1000) / 1000 : undefined
}

const TIME_IN_LABEL = /\s*[([]\s*([^()[\]]*\d[^()[\]]*(?:s|giây|giay|sec))\s*[)\]]\s*$/iu

// ───────────────────────── ghép thành spec ─────────────────────────

export interface SpecMeta {
  source: 'table' | 'text'
  title?: string
  columns?: ScriptColumns
}

function columnRoles(c: ScriptColumns | undefined): Record<string, string> | undefined {
  if (!c) return undefined
  const out: Record<string, string> = {}
  const set = (name: string | undefined, role: string): void => {
    if (name && !(name in out)) out[name] = role
  }
  set(c.narration, 'narration')
  set(c.vo, 'vo')
  set(c.visual, 'visual')
  set(c.text, 'text')
  set(c.time, 'time')
  set(c.scene, 'scene')
  set(c.code, 'code')
  for (const n of c.notes) set(n, 'note')
  return out
}

function sceneFromRow(row: ScriptRow, index: number): SpecScene {
  const id = `s${index + 1}`
  // #tag có thể nằm ở bất kỳ cột nào → gom ý đồ, bỏ tag khỏi lời thoại & chữ
  const tags = tagIntents([row.visual, row.screenText, row.narration, ...row.notes].join('\n'))
  // lời nói theo từng đoạn cách nói (host / voice / tự động) — tách câu trong từng đoạn, không gộp câu khác cách nói
  const segments = row.speech?.length ? row.speech : [{ text: row.narration, delivery: 'auto' as const }]
  const lines: SpecLine[] = segments
    .flatMap((seg) => splitSpokenLines(stripTags(seg.text)).map((text) => ({ text, delivery: seg.delivery })))
    .map(({ text, delivery }, k) => ({
      id: `${id}.l${k + 1}`,
      text,
      codes: extractProductCodes(text),
      numbers: lineNumbers(text),
      ...(delivery !== 'auto' ? { delivery } : {}),
    }))
  const voucherCtx = VOUCHER_RE.test(`${row.narration}\n${row.screenText}\n${row.visual}`)
  const screenTexts = splitScreenTexts(row.screenText).map((t) => {
    const st = classifyScreenText(t, { voucher: voucherCtx })
    const lineId = linkLine(st, lines)
    return lineId ? { ...st, lineId } : st
  })
  const sentences = visualSentences(row.visual)
  const acting = [...row.acting, ...sentences.filter((s) => HOST_CTX.test(s.toLowerCase()))]
  const product = sentences.filter((s) => PRODUCT_CTX.test(s.toLowerCase()) || extractProductCodes(s).length > 0)
  const intents: EffectIntent[] = [...tags]
  for (const it of keywordIntents(row.visual)) if (!intents.includes(it)) intents.push(it)
  if (screenTexts.some((s) => s.kind === 'price' && s.oldPrice !== undefined && s.newPrice !== undefined) && !intents.includes('strike-price')) intents.push('strike-price')
  const productCodes = uniqueCodes([
    ...(row.productCode ? (extractProductCodes(row.productCode).length ? extractProductCodes(row.productCode) : row.productCode.split(/[,;/\n]+/).map((s) => s.trim()).filter(Boolean)) : []),
    ...lines.flatMap((l) => l.codes),
    ...screenTexts.flatMap((s) => [...(s.code ? [s.code] : []), ...extractProductCodes(s.raw)]),
    ...extractProductCodes(row.visual),
    ...row.notes.flatMap((n) => extractProductCodes(n)),
  ])
  // chữ giá không ghi mã: cảnh chỉ có một sản phẩm → gắn mã đó
  if (productCodes.length === 1) for (const s of screenTexts) if (s.kind === 'price' && !s.code) s.code = productCodes[0]
  let label = row.label
  let timeHint = row.timeHint
  if (!timeHint) {
    const tm = TIME_IN_LABEL.exec(label)
    if (tm && parseTimeHint(tm[1])) {
      timeHint = tm[1].trim()
      label = label.slice(0, tm.index).trim() || label
    }
  }
  const targetSec = parseTimeHint(timeHint)
  return {
    id,
    index,
    label,
    ...(timeHint ? { timeHint } : {}),
    ...(targetSec ? { targetSec } : {}),
    lines,
    screenTexts,
    visual: {
      raw: row.visual,
      acting: [...new Set(acting)],
      ...(product.length ? { productAppearance: product.join(' ') } : {}),
      intents,
    },
    productCodes,
    notes: row.notes,
  }
}

/** Mã băm ổn định của nội dung kịch bản (đổi chữ/câu → đổi mã) */
export function specContentHash(scenes: SpecScene[]): string {
  const norm = (s: string | undefined): string => (s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim()
  const content = JSON.stringify(scenes.map((s) => [norm(s.label), norm(s.timeHint), s.lines.map((l) => (l.delivery && l.delivery !== 'auto' ? `${norm(l.text)}|${l.delivery}` : norm(l.text))), s.screenTexts.map((t) => norm(t.raw)), norm(s.visual.raw), s.notes.map(norm)]))
  const h1 = hashString(content).toString(16).padStart(8, '0')
  const h2 = hashString([...content].reverse().join('')).toString(16).padStart(8, '0')
  return `${h1}${h2}`
}

/** Các hàng kịch bản → ScriptSpec (đã lint, chưa qua Claude) */
export function specFromRows(rows: ScriptRow[], meta: SpecMeta): ScriptSpec {
  const scenes = rows.map((r, i) => sceneFromRow(r, i))
  const columns = columnRoles(meta.columns)
  const spec: ScriptSpec = {
    v: 1,
    ...(meta.title ? { title: meta.title } : {}),
    source: meta.source,
    ...(columns ? { columns } : {}),
    scenes,
    lint: [],
    interpreted: false,
    hash: specContentHash(scenes),
  }
  spec.lint = lintSpec(spec)
  return spec
}
