/**
 * ĐỌC & PHÂN CẢNH KỊCH BẢN (không cần AI — LLM chỉ bổ sung sau).
 *
 * Cú pháp hỗ trợ (không phân biệt hoa thường, có/không dấu):
 *   # Tiêu đề phân cảnh        |  CẢNH 1: Tiêu đề        → bắt đầu phân cảnh mới
 *   [FOOTAGE: drone bay qua biển lúc bình minh]          → yêu cầu cảnh quay (tự tìm/tạo footage)
 *   [ẢNH: ...]  [VIDEO: ...]  [B-ROLL: ...]  [HÌNH: ...]  → yêu cầu hình ảnh/video cụ thể
 *   [TEXT: Chữ hiện trên màn hình]  [TIÊU ĐỀ: ...]        → chữ/tiêu đề trên khung hình
 *   [NHẠC: sôi động]  [GHI CHÚ: ...]
 *   Đoạn văn thường                                        → lời thoại (voice)
 * Không có đánh dấu phân cảnh → mỗi đoạn văn (cách nhau dòng trống) là một phân cảnh.
 */
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import type { Directive, DirectiveType } from '@shared/schema/project'
import { countSyllables, normalizeVi, splitSentences } from '@shared/text-vi'

export interface ParsedScene {
  title?: string
  narration: string
  directives: Directive[]
  /** Thời lượng chỉ định (giây) cho cảnh không lời, vd "[FOOTAGE: intro | 3s]" */
  fixedSec?: number
  /** lời theo cách nói khi có dòng "Host:" / "VO:" (không có → mọi câu tự động) */
  speech?: SpeechSegment[]
}

type Mammoth = { extractRawText(o: { path: string }): Promise<{ value: string }>; convertToHtml(o: { path: string }): Promise<{ value: string }> }
async function mammothMod(): Promise<Mammoth> {
  const m = (await import('mammoth')) as unknown as Mammoth & { default?: Mammoth }
  return m.default ?? m
}

/** Cột nào của bảng được dùng vào việc gì (tên cột như trong file) */
export interface ScriptColumns {
  /** lời thoại → căn lời người nói, phụ đề (bảng chỉ có một cột lời: cột đó, kể cả khi tên là "Voice") */
  narration: string
  /** cột Voice / thuyết minh — CHỈ khi bảng có cả cột lời host lẫn cột voice */
  vo?: string
  /** hình ảnh / diễn xuất → gợi ý chọn & chèn cảnh */
  visual?: string
  /** chữ trên màn hình → tiêu đề */
  text?: string
  time?: string
  /** hook / phân đoạn → tên phân cảnh + gợi ý */
  scene?: string
  /** mã sản phẩm ("Mã SP") — vẫn được liệt kê trong `notes` như trước */
  code?: string
  /** cột ngữ cảnh khác (bối cảnh, góc máy, đạo cụ, ghi chú…) → gợi ý chèn cảnh */
  notes: string[]
}

/** Một hàng (phân cảnh) của bảng kịch bản, đã tách theo vai trò cột. Ô nhiều dòng giữ "\n". */
export interface ScriptRow {
  /** nhãn cảnh: cột Cảnh/Phân đoạn (≤ 40 ký tự) hoặc "Cảnh N" */
  label: string
  /** nội dung cột phân cảnh (hook/mục đích…) nguyên văn */
  scene?: string
  /** cột thời lượng ("0–4s") */
  timeHint?: string
  /** LỜI NÓI (mọi cột lời, đã bỏ chỉ dẫn trong ngoặc & nhãn "Host:"/"VO:") */
  narration: string
  /** lời nói theo thứ tự, kèm cách nói (host trước máy / voice đọc / tự động) */
  speech?: SpeechSegment[]
  /** chỉ dẫn diễn xuất tách từ lời thoại: "(cười, chỉ vào nồi)" */
  acting: string[]
  /** cột Hình ảnh / Diễn xuất */
  visual: string
  /** cột chữ trên màn hình */
  screenText: string
  /** cột Mã SP */
  productCode?: string
  /** các cột ngữ cảnh khác (trừ Mã SP) */
  notes: string[]
  /** tên cột → nội dung ô (toàn bộ hàng) */
  columns: Record<string, string>
}

/** cách nói một câu: host nói trước máy · voice đọc thuyết minh · tự động (host nếu quay được, không thì voice) */
export type Delivery = 'host' | 'vo' | 'auto'
export interface SpeechSegment {
  text: string
  delivery: Delivery
}

/** Một bảng kịch bản (một phương án) đã tách thành hàng */
export interface ScriptRowTable {
  title: string
  columns: ScriptColumns
  rows: ScriptRow[]
}

/** Một kịch bản đọc từ bảng trong file Word (có thể có nhiều kịch bản trong một file) */
export interface TableScript {
  columns?: ScriptColumns
  title: string
  /** kịch bản ở cú pháp của app (# phân cảnh, [TEXT: …], [GỢI Ý HÌNH: …]) */
  text: string
  scenes: number
}

const cellText = (html: string): string =>
  html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/p>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()

type ColKey = 'vo' | 'narration' | 'visual' | 'text' | 'time' | 'scene'
const COL_PATTERNS: [ColKey, RegExp][] = [
  // cột voice / thuyết minh (đọc lồng tiếng) — xét TRƯỚC cột lời thoại
  // (chỉ nhận "VO" khi cả ô là "VO"/"V.O" — "vỗ", "vợ", "võ" bỏ dấu cũng thành "vo")
  ['vo', /(voice|^v\.?o\.?$|thuyet minh|loi doc|doc nen|loi dan|dan chuyen|narrat|long tieng)/],
  // ("thoại" phải đứng đầu ô — "điện thoại" không phải cột lời)
  ['narration', /(loi thoai|^thoai|loi mc|loi host|loi noi|noi dung doc|^script|^loi$)/],
  ['text', /(text|chu tren|tren man hinh|on-?screen|caption|tieu de|title)/],
  ['visual', /(hinh anh|dien xuat|canh quay|visual|shot|mo ta|hinh)/],
  ['time', /(thoi luong|thoi gian|time|giay|luong)/],
  ['scene', /(hook|phan canh|phan doan|giai doan|cau truc|muc dich|y tuong|^canh$|scene)/],
]
/** cột số thứ tự → bỏ */
const INDEX_COL = /^(stt|tt|so thu tu|#|no\.?|so)$/
/** cột mã sản phẩm (vẫn là cột ngữ cảnh như trước, nhưng được đọc riêng thành `productCode`) */
const CODE_COL = /^(ma|ma sp|ma san pham|ma hang|ma hang hoa|ma model|model|sku|code|product code)$/

interface HeaderInfo {
  map: Partial<Record<ColKey, number>>
  /** cột ngữ cảnh còn lại (bối cảnh, góc máy, đạo cụ, ghi chú…) → gợi ý chèn cảnh */
  notes: number[]
  /** cột mã sản phẩm (nằm trong `notes`) */
  code?: number
  names: string[]
}

/**
 * Nhận diện hàng tiêu đề cột → vị trí từng cột (cần có cột lời thoại hoặc cột voice).
 * `strict` (đang ở giữa một bảng): cần ≥ 2 cột nhận ra — để một ô dữ liệu ngắn như "Điện thoại" hay
 * "Thu voice riêng" không bị coi là hàng tiêu đề mới.
 */
function headerMap(cells: string[], strict = false): HeaderInfo | null {
  const map: Partial<Record<ColKey, number>> = {}
  const notes: number[] = []
  let code: number | undefined
  cells.forEach((c, i) => {
    const n = normalizeVi(c).trim()
    if (!n || n.length > 40) return
    for (const [key, re] of COL_PATTERNS)
      if (map[key] === undefined && re.test(n)) {
        map[key] = i
        return
      }
    if (INDEX_COL.test(n)) return
    if (code === undefined && CODE_COL.test(n)) code = i
    notes.push(i)
  })
  if (map.narration === undefined && map.vo === undefined) return null
  if (strict) {
    // giữa bảng: phải có ≥ 2 cột nhận ra VÀ phần lớn ô là tên cột (hàng dữ liệu hiếm khi như vậy)
    const known = Object.keys(map).length + (code !== undefined ? 1 : 0)
    const filled = cells.filter((c) => c.trim()).length
    const idx = cells.filter((c) => INDEX_COL.test(normalizeVi(c).trim())).length
    if (known < 2 || (known + idx) / Math.max(1, filled) < 0.6) return null
  }
  return { map, notes, code, names: cells }
}

const decodeEntities = (s: string): string =>
  s
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')

/** ranh giới đoạn <p> trong ô Word (có thể chỉ là dòng bị ngắt khi chuyển từ PDF) */
const SOFT_BREAK = ' '
const HARD_END = /[.!?…:;。]["”’')\]]*$/u
const LIST_START = /^(?:[-–—•+*▪●]\s|\d{1,2}[.)]\s)/u
const LABEL_START = /^\p{L}[\p{L}\p{N}]*(?:\s+[\p{L}\p{N}]+){0,2}\s*[:：]/u
const CODE_START = /^[A-Z]{1,4}-?\d{2,4}[A-Z]{0,3}\s*[:：]/u
const TAG_START = /^#[\p{L}\p{N}]/u
const HYPHEN_END = /[\p{L}\p{N}][-‐‑]$/u

/** Hai đoạn liền nhau trong một ô: nối liền ("AC-" + "261"), nối bằng khoảng trắng (dòng bị ngắt) hay xuống dòng thật */
function softJoin(prev: string, next: string): string {
  if (HYPHEN_END.test(prev) && /^[\p{L}\p{N}]/u.test(next)) return ''
  if (HARD_END.test(prev) || LIST_START.test(next) || LABEL_START.test(next) || CODE_START.test(next) || TAG_START.test(next)) return '\n'
  return ' '
}

/**
 * Ô bảng → văn bản GIỮ XUỐNG DÒNG: <br> (Excel Alt+Enter, Word Shift+Enter) là xuống dòng thật;
 * các đoạn <p> trong ô Word được nối lại khi trông như dòng bị ngắt (không kết thúc câu, không phải mục/nhãn).
 * Thay "\n" bằng " " thì ra đúng `cellText` (trừ chỗ nối gạch "AC-\n261" → "AC-261").
 */
function cellLines(html: string): string {
  const flat = decodeEntities(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, SOFT_BREAK)
      .replace(/<[^>]+>/g, ' '),
  )
  const out: string[] = []
  for (const hard of flat.split(/\r?\n/)) {
    let line = ''
    for (const piece of hard.split(SOFT_BREAK)) {
      const p = piece.replace(/\s+/g, ' ').trim()
      if (!p) continue
      line = line ? `${line}${softJoin(line, p)}${p}` : p
    }
    for (const l of line.split('\n')) if (l.trim()) out.push(l.trim())
  }
  return out.join('\n')
}

/** `splitStageDirections` cho văn bản nhiều dòng (giữ xuống dòng) */
function splitStageDirectionsLines(text: string): { spoken: string; acting: string[] } {
  const acting: string[] = []
  const spoken = text
    .replace(/\(([^()]{1,120})\)/g, (whole, inner: string) => {
      if (/\d/.test(inner)) return whole
      acting.push(inner.replace(/\s+/g, ' ').trim())
      return ' '
    })
    .replace(/^\s*(?:host|mc|vo|voice|người dẫn|nguoi dan|người nói|lời thoại|loi thoai|thoại|thoai|nhân vật\s*\d*|dẫn chuyện)\s*[:：]\s*/iu, '')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
  return { spoken, acting }
}

const HOST_PREFIX = /^\s*(?:host|mc|người dẫn|nguoi dan|người nói|nguoi noi|nhân vật\s*\d*|nhan vat\s*\d*)\s*[:：]\s*/iu
const VO_PREFIX = /^\s*(?:vo|v\.o\.?|voice(?:\s*over)?|thuyết minh|thuyet minh|lời dẫn|loi dan|dẫn chuyện|dan chuyen|lời đọc|loi doc|narrator|lồng tiếng|long tieng)\s*[:：]\s*/iu
const NEUTRAL_PREFIX = /^\s*(?:lời thoại|loi thoai|thoại|thoai)\s*[:：]\s*/iu

/**
 * Ô lời nói → các đoạn theo thứ tự, kèm cách nói. Dòng bắt đầu bằng "Host:" / "VO:" đổi cách nói cho dòng đó
 * và các dòng sau (đến khi gặp nhãn khác); dòng không nhãn dùng `def`. Chỉ dẫn trong ngoặc tách ra `acting`.
 */
export function speechFromCell(text: string, def: Delivery): { segments: SpeechSegment[]; acting: string[] } {
  const acting: string[] = []
  const segments: SpeechSegment[] = []
  let cur = def
  for (const raw of text.split('\n')) {
    let line = raw
    if (HOST_PREFIX.test(line)) {
      cur = 'host'
      line = line.replace(HOST_PREFIX, '')
    } else if (VO_PREFIX.test(line)) {
      cur = 'vo'
      line = line.replace(VO_PREFIX, '')
    } else line = line.replace(NEUTRAL_PREFIX, '')
    const { spoken, acting: a } = splitStageDirectionsLines(line)
    acting.push(...a)
    if (!spoken) continue
    const last = segments[segments.length - 1]
    if (last && last.delivery === cur) last.text = `${last.text}\n${spoken}`
    else segments.push({ text: spoken, delivery: cur })
  }
  return { segments, acting }
}

/** mục có nhãn danh sách giữ nguyên cả mục: "VOUCHER: 50K; 100K" */
const LIST_LABEL = /^(voucher|ma giam gia|ma giam|coupon|ds|list|danh sach|items?)$/

/**
 * Ô "chữ trên màn hình" → từng mục chữ: tách theo xuống dòng thật, " | " và ";"
 * (riêng "VOUCHER: 50K; 100K" / "DS: …" giữ thành một mục).
 */
export function splitScreenTextCell(cell: string): string[] {
  const out: string[] = []
  for (const line of cell.split(/\n|\s+\|\s+/)) {
    const l = line.trim()
    if (!l) continue
    const head = /^([^:：]{1,24})[:：]/.exec(l)?.[1]
    if (head && LIST_LABEL.test(normalizeVi(head))) {
      out.push(l.replace(/[;,\s]+$/, ''))
      continue
    }
    for (const part of l.split(/\s*;\s*/)) if (part.trim()) out.push(part.trim())
  }
  return out
}

/** Nhãn cảnh lấy từ cột phân cảnh (rỗng nếu quá dài để làm nhãn) */
const sceneLabelOf = (scene: string): string => (scene && scene.length <= 40 ? scene.replace(/[\]\[#]/g, ' ').trim() : '')

const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim()

function columnsOf(h: HeaderInfo): ScriptColumns {
  const n = (k: ColKey): string | undefined => (h.map[k] !== undefined ? h.names[h.map[k]!] : undefined)
  const split = h.map.narration !== undefined && h.map.vo !== undefined
  return {
    narration: (n('narration') ?? n('vo'))!,
    ...(split ? { vo: n('vo') } : {}),
    visual: n('visual'),
    text: n('text'),
    time: n('time'),
    scene: n('scene'),
    ...(h.code !== undefined ? { code: h.names[h.code] } : {}),
    notes: h.notes.map((i) => h.names[i]),
  }
}

/**
 * Bảng kịch bản (HTML từ Word/Excel) → các bảng (phương án), mỗi bảng là danh sách hàng đã phân vai cột.
 * Hàng tiêu đề cột (có cột "Lời thoại") mở một bảng mới; hàng một ô / đoạn văn trước bảng là tiêu đề.
 */
export function tablesToRows(html: string): ScriptRowTable[] {
  const out: ScriptRowTable[] = []
  let cur: ScriptRowTable | null = null
  let header: HeaderInfo | null = null
  let pendingTitle = ''
  const push = (): void => {
    if (cur && cur.rows.length) out.push(cur)
    cur = null
  }
  const parts = html.split(/<table[^>]*>/i)
  parts.forEach((part, pi) => {
    const [tableHtml, after] = pi === 0 ? ['', part] : (part.split(/<\/table>/i) as [string, string?])
    for (const [ri, rowHtml] of (tableHtml ?? '').split(/<tr[^>]*>/i).slice(1).entries()) {
      const rawCells = rowHtml.split(/<t[dh](?:\s[^>]*)?>/i).slice(1)
      const cells = rawCells.map(cellText)
      const filled = cells.filter(Boolean)
      if (!filled.length) continue
      // hàng đầu của một bảng / ngay sau dòng tiêu đề kịch bản: nhận tiêu đề dễ; giữa bảng: phải chắc chắn hơn
      const hm = headerMap(cells, header !== null && ri > 0 && !pendingTitle)
      if (hm) {
        // hàng tiêu đề cột → bắt đầu kịch bản mới
        push()
        header = hm
        cur = { title: pendingTitle || `Kịch bản ${out.length + 1}`, columns: columnsOf(hm), rows: [] }
        pendingTitle = ''
        continue
      }
      const h = header as HeaderInfo | null
      if (filled.length === 1 && (!h || cells.length < 2 || filled[0] === cells[0])) {
        // hàng chỉ có một ô (tiêu đề "KỊCH BẢN 2: …") → tiêu đề cho kịch bản kế tiếp
        if (filled[0].length < 160 && (!h || cells.filter(Boolean).length === 1)) {
          pendingTitle = filled[0]
          continue
        }
      }
      const table = cur as ScriptRowTable | null
      if (!h || !table) continue
      const rich = rawCells.map(cellLines)
      const getRich = (k: ColKey): string => (h.map[k] !== undefined ? (rich[h.map[k]!] ?? '') : '')
      const getOne = (k: ColKey): string => (h.map[k] !== undefined ? (cells[h.map[k]!] ?? '') : '')
      // chỉ cột LỜI (lời thoại host / voice) là lời nói (căn lời, phụ đề); hình ảnh/diễn xuất/hook/bối cảnh… là gợi ý chèn cảnh & chữ
      // bảng có CẢ cột host lẫn cột voice → phân biệt cách nói; chỉ một cột lời → tự động (như trước)
      const split = h.map.narration !== undefined && h.map.vo !== undefined
      const main = speechFromCell(getRich(h.map.narration !== undefined ? 'narration' : 'vo'), split ? 'host' : 'auto')
      const extra = split ? speechFromCell(getRich('vo'), 'vo') : { segments: [], acting: [] }
      const speech: SpeechSegment[] = []
      for (const seg of [...main.segments, ...extra.segments]) {
        const last = speech[speech.length - 1]
        if (last && last.delivery === seg.delivery) last.text = `${last.text}\n${seg.text}`
        else speech.push({ ...seg })
      }
      const narration = speech.map((x) => x.text).join('\n')
      const acting = [...main.acting, ...extra.acting]
      const scene = getOne('scene')
      const productCode = h.code !== undefined ? cells[h.code] || undefined : undefined
      const notes = h.notes.filter((i) => i !== h.code).map((i) => cells[i] ?? '').filter(Boolean)
      const visual = getRich('visual')
      const screenText = getRich('text')
      const time = getOne('time')
      if (!narration && !visual && !acting.length && !notes.length && !productCode && !screenText) continue
      const columns: Record<string, string> = {}
      h.names.forEach((name, i) => {
        const base = name.trim() || `Cột ${i + 1}`
        let key = base
        for (let k = 2; key in columns; k++) key = `${base} (${k})`
        columns[key] = rich[i] ?? ''
      })
      table.rows.push({
        label: sceneLabelOf(scene) || `Cảnh ${table.rows.length + 1}`,
        ...(scene ? { scene } : {}),
        ...(time ? { timeHint: time } : {}),
        narration,
        ...(speech.some((x) => x.delivery !== 'auto') ? { speech } : {}),
        acting,
        visual,
        screenText,
        ...(productCode ? { productCode } : {}),
        notes,
        columns,
      })
    }
    // đoạn văn giữa các bảng: dòng cuối có chữ làm tiêu đề kịch bản kế tiếp
    const paras = (after ?? '').split(/<\/p>/i).map(cellText).filter(Boolean)
    if (paras.length) pendingTitle = paras[paras.length - 1].slice(0, 160)
  })
  push()
  return out
}

/**
 * Lời thoại trong ô/dòng có thể lẫn chỉ dẫn diễn xuất: "(cười, chỉ vào nồi)", "Host: …" → tách ra.
 * Ngoặc có số ("(8 lít)") được giữ vì thường là lời đọc.
 */
export function splitStageDirections(line: string): { spoken: string; acting: string[] } {
  const acting: string[] = []
  const spoken = line
    .replace(/\(([^()]{1,120})\)/g, (whole, inner: string) => {
      if (/\d/.test(inner)) return whole
      acting.push(inner.trim())
      return ' '
    })
    .replace(/^\s*(?:host|mc|vo|voice|người dẫn|nguoi dan|người nói|lời thoại|loi thoai|thoại|thoai|nhân vật\s*\d*|dẫn chuyện)\s*[:：]\s*/iu, '')
    .replace(/\s+/g, ' ')
    .trim()
  return { spoken, acting }
}

/** Chuyển bảng kịch bản (Word) thành kịch bản của app — mỗi hàng là một phân cảnh */
export function tablesToScripts(html: string): TableScript[] {
  return tablesToRows(html).map((t) => {
    const lines: string[] = []
    for (const r of t.rows) {
      const narration = oneLine(r.narration)
      const visual = [oneLine(r.visual), ...r.acting, ...(r.productCode ? [r.productCode] : []), ...r.notes].filter(Boolean).join(' · ')
      const scene = r.scene ?? ''
      lines.push(`# ${r.label}${r.timeHint ? ` (${r.timeHint.replace(/\s+/g, '')})` : ''}`)
      const hint = [scene && !sceneLabelOf(scene) ? scene : '', visual].filter(Boolean).join(' · ')
      if (hint) lines.push(`[GỢI Ý HÌNH: ${hint.replace(/[\]\[]/g, ' ')}]`)
      if (narration) lines.push(narration.replace(/[\]\[]/g, ' '))
      for (const x of splitScreenTextCell(r.screenText)) lines.push(`[TEXT: ${x.replace(/[\]\[]/g, ' ')}]`)
      lines.push('')
    }
    return { title: t.title, text: lines.join('\n'), scenes: t.rows.length, columns: t.columns }
  })
}

const xmlText = (x: string): string =>
  x
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&')
const htmlEsc = (x: string): string => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const colIndex = (ref: string): number => [...(/^[A-Z]+/.exec(ref)?.[0] ?? 'A')].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1

/**
 * Bảng tính Excel (.xlsx) → HTML bảng (mỗi sheet một bảng) để đọc như kịch bản bảng của Word.
 * Bỏ các cột trống ở mọi hàng (bảng thường không bắt đầu từ cột A).
 */
export function xlsxSheetsToHtml(sharedStringsXml: string, sheetXmls: string[]): string {
  const shared = [...sharedStringsXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => xmlText([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')))
  return sheetXmls
    .map((xml) => {
      const rows = [...xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((r) => {
        const cells: string[] = []
        for (const c of r[1].matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
          const attrs = c[1]
          const body = c[2] ?? ''
          const ref = /\br="([A-Z]+)\d+"/.exec(attrs)?.[1]
          const i = ref ? colIndex(ref) : cells.length
          const type = /\bt="([^"]+)"/.exec(attrs)?.[1]
          const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1]
          const text =
            type === 's' ? (shared[Number(v)] ?? '') : type === 'inlineStr' ? xmlText([...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')) : v !== undefined ? xmlText(v) : ''
          cells[i] = text
        }
        return cells
      })
      const width = Math.max(0, ...rows.map((r) => r.length))
      const used = Array.from({ length: width }, (_, i) => rows.some((r) => (r[i] ?? '').trim()))
      const body = rows
        .map((r) => `<tr>${used.map((u, i) => (u ? `<td>${htmlEsc(r[i] ?? '').replace(/\r?\n/g, '<br>')}</td>` : '')).join('')}</tr>`)
        .join('')
      return `<table>${body}</table>`
    })
    .join('<p></p>')
}

async function xlsxToHtml(path: string): Promise<string> {
  const JSZip = ((await import('jszip')) as unknown as { default: { loadAsync(d: Buffer): Promise<{ file(n: string): { async(t: 'string'): Promise<string> } | null; files: Record<string, unknown> }> } }).default
  const zip = await JSZip.loadAsync(await readFile(path))
  const read = async (n: string): Promise<string> => (await zip.file(n)?.async('string')) ?? ''
  const sheets = Object.keys(zip.files)
    .filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))
    .sort((a, b) => Number(/(\d+)\.xml$/.exec(a)![1]) - Number(/(\d+)\.xml$/.exec(b)![1]))
  return xlsxSheetsToHtml(await read('xl/sharedStrings.xml'), await Promise.all(sheets.map(read)))
}

/** HTML bảng của file Word/Excel (null nếu không phải .docx/.xlsx) */
export async function tablesHtml(path: string): Promise<string | null> {
  const ext = extname(path).toLowerCase()
  if (ext === '.xlsx') return xlsxToHtml(path)
  if (ext === '.docx') return (await (await mammothMod()).convertToHtml({ path })).value
  return null
}

/** Chữ thô của tài liệu tham khảo (.docx / .xlsx / .txt / .md …) — đưa cho Claude khi viết kịch bản */
export async function readDocText(path: string): Promise<string> {
  const ext = extname(path).toLowerCase()
  if (ext === '.docx') return (await (await mammothMod()).extractRawText({ path })).value
  if (ext === '.xlsx')
    return (await xlsxToHtml(path))
      .replace(/<br\s*\/?>/gi, ' / ')
      .replace(/<\/t[dh]>/gi, ' | ')
      .replace(/<\/tr>|<p><\/p>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, '&')
  return readFile(path, 'utf8')
}

/** Các kịch bản dạng bảng trong file Word/Excel (rỗng nếu không có bảng kịch bản) */
export async function readScriptVariants(path: string): Promise<TableScript[]> {
  const html = await tablesHtml(path)
  return html === null ? [] : tablesToScripts(html)
}

/** Kết quả đọc kịch bản thành hàng (một phương án) */
export interface ScriptRowsResult {
  /** 'table' = bảng Word/Excel · 'text' = văn bản thường (txt/md/docx không bảng) */
  source: 'table' | 'text'
  title?: string
  columns?: ScriptColumns
  rows: ScriptRow[]
  /** số phương án (bảng) trong file */
  variants: number
}

const TIME_IN_TITLE = /\s*[([]\s*(\d+(?:[.,]\d+)?\s*(?:s|giây|giay|sec)?\s*(?:[-–—~]|đến|tới)\s*\d+(?:[.,]\d+)?\s*(?:s|giây|giay|sec)|\d+(?:[.,]\d+)?\s*(?:s|giây|giay|sec))\s*[)\]]\s*$/iu

/** Kịch bản văn bản (cú pháp của app) → hàng, qua `parseScript` */
export function scriptTextToRows(text: string, opts: ParseScriptOptions = {}): ScriptRow[] {
  return parseScript(text, opts).map((s, i) => {
    let label = s.title?.trim() ?? ''
    let timeHint: string | undefined
    const tm = TIME_IN_TITLE.exec(label)
    if (tm) {
      timeHint = tm[1].replace(/\s+/g, '')
      label = label.slice(0, tm.index).trim()
    }
    if (!timeHint && s.fixedSec) timeHint = `${s.fixedSec}s`
    const visual: string[] = []
    const screen: string[] = []
    const notes: string[] = []
    for (const d of s.directives) {
      if (d.type === 'text') screen.push(d.value)
      else if (d.type === 'note' && d.value.startsWith(VISUAL_HINT)) visual.push(d.value.slice(VISUAL_HINT.length))
      else if (d.type === 'footage' || d.type === 'image' || d.type === 'video') visual.push(d.value)
      else if (d.type === 'music') notes.push(`Nhạc: ${d.value}`)
      else notes.push(d.value)
    }
    return {
      label: label || `Cảnh ${i + 1}`,
      ...(timeHint ? { timeHint } : {}),
      narration: s.narration,
      ...(s.speech ? { speech: s.speech } : {}),
      acting: [],
      visual: visual.join('\n'),
      screenText: screen.join('\n'),
      notes,
      columns: {},
    }
  })
}

/**
 * Đọc kịch bản (.xlsx / .docx / .txt / .md / .srt) thành các hàng phân cảnh của một phương án.
 * File bảng → `tablesToRows`; văn bản thường → `parseScript` rồi đổi sang hàng.
 */
export async function readScriptRows(path: string, variant = 0): Promise<ScriptRowsResult> {
  const html = await tablesHtml(path)
  if (html !== null) {
    const tables = tablesToRows(html)
    if (tables.length) {
      const t = tables[Math.max(0, Math.min(variant, tables.length - 1))]
      return { source: 'table', title: t.title, columns: t.columns, rows: t.rows, variants: tables.length }
    }
    if (extname(path).toLowerCase() === '.xlsx') throw new Error('File Excel không có bảng kịch bản (cần một hàng tiêu đề có cột "Lời thoại").')
    const raw = (await (await mammothMod()).extractRawText({ path })).value
    return { source: 'text', rows: scriptTextToRows(raw), variants: 1 }
  }
  return { source: 'text', rows: scriptTextToRows(await readScriptFile(path, variant)), variants: 1 }
}

export async function readScriptFile(path: string, variant = 0): Promise<string> {
  const ext = extname(path).toLowerCase()
  if (ext === '.xlsx') {
    const tables = await readScriptVariants(path)
    if (!tables.length) throw new Error('File Excel không có bảng kịch bản (cần một hàng tiêu đề có cột "Lời thoại").')
    return tables[Math.max(0, Math.min(variant, tables.length - 1))].text
  }
  if (ext === '.docx') {
    // kịch bản dạng bảng (Thời lượng | Hình ảnh | Lời thoại | Text) → mỗi hàng một phân cảnh
    const tables = await readScriptVariants(path)
    if (tables.length) return tables[Math.max(0, Math.min(variant, tables.length - 1))].text
    return (await (await mammothMod()).extractRawText({ path })).value
  }
  const raw = (await readFile(path, 'utf8')).replace(/^﻿/, '')
  if (ext === '.srt' || ext === '.vtt') {
    return raw
      .split(/\r?\n/)
      .filter((l) => !/^\d+$/.test(l.trim()) && !/-->/.test(l) && l.trim() !== 'WEBVTT')
      .join('\n')
  }
  return raw
}

const TAGS: [RegExp, DirectiveType][] = [
  [/^(footage|b-?roll|canh quay|visual|shot|hinh anh|hinh|minh hoa)$/, 'footage'],
  [/^(anh|image|photo|picture)$/, 'image'],
  [/^(video|clip)$/, 'video'],
  [/^(text|chu|tieu de|title|caption|on-?screen)$/, 'text'],
  [/^(nhac|music|bgm|am nhac)$/, 'music'],
  [/^(ghi chu|note|luu y)$/, 'note'],
]

function tagType(tag: string): DirectiveType | null {
  const t = normalizeVi(tag).replace(/\s+/g, ' ').trim()
  for (const [re, type] of TAGS) if (re.test(t)) return type
  return null
}

const DIRECTIVE_RE = /[[{]\s*([^\]}:：\-–|]{1,24}?)\s*[:：\-–]\s*([^\]}]+?)\s*[\]}]/g
const SCENE_RE = /^\s*(?:c[aảạ]nh|ph[aâ]n\s+c[aả]nh|scene|[dđ]o[aạ]n)\s*\d*\s*[:.\-–)]\s*(.*)$/iu
const DURATION_RE = /(?:\||,|\()\s*(\d+(?:[.,]\d+)?)\s*(?:s|giay|giây|sec)\s*\)?\s*$/i
const SPEAKER_RE = /^\s*(?:vo|voice|lời dẫn|loi dan|lời thoại|loi thoai|narrator|mc|dẫn chuyện)\s*[:：]\s*/iu

function extractDirectives(line: string): { text: string; directives: Directive[]; fixedSec?: number } {
  const directives: Directive[] = []
  let fixedSec: number | undefined
  const text = line.replace(DIRECTIVE_RE, (whole, tag: string, value: string) => {
    // gợi ý hình (mô tả diễn xuất/khung hình) — dùng để khớp media, KHÔNG bắt buộc tạo footage
    if (/^(goi y hinh|mo ta hinh|dien xuat)$/.test(normalizeVi(tag).replace(/\s+/g, ' ').trim())) {
      directives.push({ type: 'note', value: `${VISUAL_HINT}${value.trim()}` })
      return ' '
    }
    const type = tagType(tag)
    if (!type) return whole
    let v = value.trim()
    const d = DURATION_RE.exec(v)
    if (d) {
      fixedSec = Number(d[1].replace(',', '.'))
      v = v.slice(0, d.index).trim()
    }
    directives.push({ type, value: v })
    return ' '
  })
  return { text, directives, fixedSec }
}

const LINE_LABEL_RE = /^(\p{L}[^:：[\]{}]{1,31})[:：]\s*(.+)$/u
const VISUAL_LABEL = /^(hinh anh|hinh|dien xuat|goc may|goc quay|boi canh|ngu canh|canh quay|dao cu|mo ta|mo ta hinh|visual|shot|b-?roll|hanh dong|trang phuc|bo cuc)$/
const TEXT_LABEL = /^(text|chu|text tren man hinh|chu tren man hinh|caption|tieu de|title|on-?screen text)$/
const MUSIC_LABEL = /^(nhac|nhac nen|am thanh|sfx|music|bgm|hieu ung am thanh)$/

/** Dòng dạng "Hình ảnh: …", "Diễn xuất: …", "Text: …" → chỉ dẫn (không phải lời đọc) */
function labeledLine(line: string): Directive | null {
  const m = LINE_LABEL_RE.exec(line)
  if (!m) return null
  const label = normalizeVi(m[1]).replace(/\s+/g, ' ').trim()
  const value = m[2].trim()
  if (!value) return null
  if (VISUAL_LABEL.test(label)) return { type: 'note', value: `${VISUAL_HINT}${value}` }
  if (TEXT_LABEL.test(label)) return { type: 'text', value }
  if (MUSIC_LABEL.test(label)) return { type: 'music', value }
  return null
}

/** Tiền tố của ghi chú là gợi ý hình */
export const VISUAL_HINT = 'Gợi ý hình: '

const MAX_SCENE_SYLLABLES = 120

export interface ParseScriptOptions {
  /** cách nói của dòng không có "Host:" / "VO:" — 'auto' (mặc định); ô "Ghi nhanh" của hộp Dựng dùng 'vo' (AI đọc) */
  defaultDelivery?: Delivery
  /** mỗi dòng tự quyết cách nói ("Host:" chỉ áp cho đúng dòng đó, không giữ cho các dòng sau) — ô "Ghi nhanh" */
  perLine?: boolean
}

export function parseScript(input: string, opts: ParseScriptOptions = {}): ParsedScene[] {
  const def: Delivery = opts.defaultDelivery ?? 'auto'
  const lines = input.normalize('NFC').replace(/\r\n?/g, '\n').split('\n')
  const hasMarkers = lines.some((l) => /^\s*#{1,6}\s+\S/.test(l) || SCENE_RE.test(l))
  const scenes: ParsedScene[] = []
  const st: { cur: ParsedScene | null; pending: Directive[]; pendingFixed?: number } = { cur: null, pending: [] }
  /** cách nói đang áp dụng trong từng phân cảnh ("Host:" / "VO:" giữ cho các dòng sau) */
  const delivery = new Map<ParsedScene, Delivery>()

  const flush = (): void => {
    const c = st.cur
    if (c && (c.narration.trim() || c.directives.length)) {
      c.narration = c.narration.replace(/\s+/g, ' ').trim()
      if (c.speech && !c.speech.some((x) => x.delivery !== 'auto')) delete c.speech
      scenes.push(c)
    }
    st.cur = null
  }
  const begin = (title?: string): ParsedScene => {
    flush()
    const c: ParsedScene = { title, narration: '', directives: [...st.pending], fixedSec: st.pendingFixed }
    st.pending = []
    st.pendingFixed = undefined
    st.cur = c
    return c
  }

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) {
      if (!hasMarkers && st.cur?.narration.trim()) flush()
      continue
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(line)
    const sceneMark = heading ? null : SCENE_RE.exec(line)
    if (heading || sceneMark) {
      const { text, directives, fixedSec } = extractDirectives((heading ? heading[1] : sceneMark?.[1]) ?? '')
      const c = begin(text.trim() || undefined)
      c.directives.push(...directives)
      if (fixedSec) c.fixedSec = fixedSec
      continue
    }
    const labeled = labeledLine(line)
    if (labeled) {
      const c = st.cur
      if (c && (hasMarkers || c.narration)) c.directives.push(labeled)
      else st.pending.push(labeled)
      continue
    }
    const { text, directives, fixedSec } = extractDirectives(line)
    let said: Delivery | null = null
    let body = text
    if (HOST_PREFIX.test(body)) {
      said = 'host'
      body = body.replace(HOST_PREFIX, '')
    } else if (VO_PREFIX.test(body)) {
      said = 'vo'
      body = body.replace(VO_PREFIX, '')
    }
    const split = splitStageDirections(body.replace(SPEAKER_RE, ''))
    if (split.acting.length) directives.push({ type: 'note', value: `${VISUAL_HINT}${split.acting.join(' · ')}` })
    const narration = split.spoken
    if (!narration) {
      // dòng chỉ có chỉ dẫn: thuộc phân cảnh đang mở (có đánh dấu) / đang có lời; nếu không → phân cảnh kế tiếp
      const c = st.cur
      if (c && (hasMarkers || c.narration)) {
        c.directives.push(...directives)
        if (fixedSec) c.fixedSec = fixedSec
      } else {
        st.pending.push(...directives)
        if (fixedSec) st.pendingFixed = fixedSec
      }
      continue
    }
    const c = st.cur ?? begin()
    c.directives.push(...directives)
    if (fixedSec) c.fixedSec = fixedSec
    c.narration += ` ${narration}`
    if (said && !opts.perLine) delivery.set(c, said)
    const d = opts.perLine ? (said ?? def) : (delivery.get(c) ?? def)
    const sp = (c.speech ??= [])
    const last = sp[sp.length - 1]
    if (last && last.delivery === d) last.text = `${last.text}\n${narration}`
    else sp.push({ text: narration, delivery: d })
  }
  flush()
  if (st.pending.length) scenes.push({ narration: '', directives: st.pending, fixedSec: st.pendingFixed })
  return splitLongScenes(scenes)
}

/** Phân cảnh quá dài (> ~40s đọc) được tách theo câu để hình ảnh không bị lặp lâu */
function splitLongScenes(scenes: ParsedScene[]): ParsedScene[] {
  const out: ParsedScene[] = []
  for (const s of scenes) {
    if (s.speech || countSyllables(s.narration) <= MAX_SCENE_SYLLABLES) {
      out.push(s)
      continue
    }
    const sentences = splitSentences(s.narration)
    let buf: string[] = []
    let count = 0
    let first = true
    const push = (): void => {
      if (!buf.length) return
      out.push({ title: first ? s.title : undefined, narration: buf.join(' '), directives: first ? s.directives : [] })
      first = false
      buf = []
      count = 0
    }
    for (const sen of sentences) {
      const n = countSyllables(sen)
      if (count + n > MAX_SCENE_SYLLABLES * 0.7 && buf.length) push()
      buf.push(sen)
      count += n
    }
    push()
  }
  return out
}
