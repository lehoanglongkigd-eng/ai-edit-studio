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
}

type Mammoth = { extractRawText(o: { path: string }): Promise<{ value: string }>; convertToHtml(o: { path: string }): Promise<{ value: string }> }
async function mammothMod(): Promise<Mammoth> {
  const m = (await import('mammoth')) as unknown as Mammoth & { default?: Mammoth }
  return m.default ?? m
}

/** Cột nào của bảng được dùng vào việc gì (tên cột như trong file) */
export interface ScriptColumns {
  /** lời thoại → căn lời người nói, phụ đề */
  narration: string
  /** hình ảnh / diễn xuất → gợi ý chọn & chèn cảnh */
  visual?: string
  /** chữ trên màn hình → tiêu đề */
  text?: string
  time?: string
  /** hook / phân đoạn → tên phân cảnh + gợi ý */
  scene?: string
  /** cột ngữ cảnh khác (bối cảnh, góc máy, đạo cụ, ghi chú…) → gợi ý chèn cảnh */
  notes: string[]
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

type ColKey = 'narration' | 'visual' | 'text' | 'time' | 'scene'
const COL_PATTERNS: [ColKey, RegExp][] = [
  ['narration', /(loi thoai|loi doc|loi dan|thoai|voice|narration|loi mc|loi host|noi dung doc|script)/],
  ['text', /(text|chu tren|tren man hinh|on-?screen|caption|tieu de|title)/],
  ['visual', /(hinh anh|dien xuat|canh quay|visual|shot|mo ta|hinh)/],
  ['time', /(thoi luong|thoi gian|time|giay|luong)/],
  ['scene', /(hook|phan canh|phan doan|giai doan|cau truc|muc dich|y tuong|^canh$|scene)/],
]
/** cột số thứ tự → bỏ */
const INDEX_COL = /^(stt|tt|so thu tu|#|no\.?|so)$/

interface HeaderInfo {
  map: Partial<Record<ColKey, number>>
  /** cột ngữ cảnh còn lại (bối cảnh, góc máy, đạo cụ, ghi chú…) → gợi ý chèn cảnh */
  notes: number[]
  names: string[]
}

/** Nhận diện hàng tiêu đề cột → vị trí từng cột (cần có cột lời thoại) */
function headerMap(cells: string[]): HeaderInfo | null {
  const map: Partial<Record<ColKey, number>> = {}
  const notes: number[] = []
  cells.forEach((c, i) => {
    const n = normalizeVi(c).trim()
    if (!n || n.length > 40) return
    for (const [key, re] of COL_PATTERNS)
      if (map[key] === undefined && re.test(n)) {
        map[key] = i
        return
      }
    if (!INDEX_COL.test(n)) notes.push(i)
  })
  return map.narration !== undefined ? { map, notes, names: cells } : null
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
  const out: TableScript[] = []
  let cur: { title: string; lines: string[]; scenes: number } | null = null
  let cols: Partial<Record<ColKey, number>> | null = null
  let header: HeaderInfo | null = null
  let pendingTitle = ''
  const push = (): void => {
    if (cur && cur.scenes && header) {
      const n = (k: ColKey): string | undefined => (header!.map[k] !== undefined ? header!.names[header!.map[k]!] : undefined)
      const columns: ScriptColumns = { narration: n('narration')!, visual: n('visual'), text: n('text'), time: n('time'), scene: n('scene'), notes: header.notes.map((i) => header!.names[i]) }
      out.push({ title: cur.title, text: cur.lines.join('\n'), scenes: cur.scenes, columns })
    }
    cur = null
  }
  const parts = html.split(/<table[^>]*>/i)
  parts.forEach((part, pi) => {
    const [tableHtml, after] = pi === 0 ? ['', part] : (part.split(/<\/table>/i) as [string, string?])
    for (const rowHtml of (tableHtml ?? '').split(/<tr[^>]*>/i).slice(1)) {
      const cells = rowHtml.split(/<t[dh](?:\s[^>]*)?>/i).slice(1).map(cellText)
      const filled = cells.filter(Boolean)
      if (!filled.length) continue
      const hm = headerMap(cells)
      if (hm) {
        // hàng tiêu đề cột → bắt đầu kịch bản mới
        push()
        cols = hm.map
        header = hm
        cur = { title: pendingTitle || `Kịch bản ${out.length + 1}`, lines: [], scenes: 0 }
        pendingTitle = ''
        continue
      }
      if (filled.length === 1 && (!cols || cells.length < 2 || filled[0] === cells[0])) {
        // hàng chỉ có một ô (tiêu đề "KỊCH BẢN 2: …") → tiêu đề cho kịch bản kế tiếp
        if (filled[0].length < 160 && (!cols || cells.filter(Boolean).length === 1)) {
          pendingTitle = filled[0]
          continue
        }
      }
      if (!cols || !cur) continue
      const c = cols as Partial<Record<ColKey, number>>
      const get = (k: ColKey): string => (c[k] !== undefined ? (cells[c[k]!] ?? '') : '')
      // chỉ cột LỜI THOẠI là lời nói (căn lời, phụ đề); hình ảnh/diễn xuất/hook/bối cảnh… là gợi ý chèn cảnh & chữ
      const { spoken: narration, acting } = splitStageDirections(get('narration'))
      const scene = get('scene')
      const notes = (header?.notes ?? []).map((i) => cells[i] ?? '').filter(Boolean)
      const visual = [get('visual'), ...acting, ...notes].filter(Boolean).join(' · ')
      const text = get('text')
      const time = get('time')
      if (!narration && !visual && !text) continue
      const sc = cur as { title: string; lines: string[]; scenes: number }
      sc.scenes++
      const label = scene && scene.length <= 40 ? scene.replace(/[\]\[#]/g, ' ').trim() : ''
      sc.lines.push(`# ${label || `Cảnh ${sc.scenes}`}${time ? ` (${time.replace(/\s+/g, '')})` : ''}`)
      const hint = [scene && !label ? scene : '', visual].filter(Boolean).join(' · ')
      if (hint) sc.lines.push(`[GỢI Ý HÌNH: ${hint.replace(/[\]\[]/g, ' ')}]`)
      if (narration) sc.lines.push(narration.replace(/[\]\[]/g, ' '))
      for (const t of text.split(/\s*;\s*/).map((x) => x.trim()).filter(Boolean)) sc.lines.push(`[TEXT: ${t.replace(/[\]\[]/g, ' ')}]`)
      sc.lines.push('')
    }
    // đoạn văn giữa các bảng: dòng cuối có chữ làm tiêu đề kịch bản kế tiếp
    const paras = (after ?? '').split(/<\/p>/i).map(cellText).filter(Boolean)
    if (paras.length) pendingTitle = paras[paras.length - 1].slice(0, 160)
  })
  push()
  return out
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

/** Các kịch bản dạng bảng trong file Word/Excel (rỗng nếu không có bảng kịch bản) */
export async function readScriptVariants(path: string): Promise<TableScript[]> {
  const ext = extname(path).toLowerCase()
  if (ext === '.xlsx') return tablesToScripts(await xlsxToHtml(path))
  if (ext !== '.docx') return []
  const html = (await (await mammothMod()).convertToHtml({ path })).value
  return tablesToScripts(html)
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

export function parseScript(input: string): ParsedScene[] {
  const lines = input.normalize('NFC').replace(/\r\n?/g, '\n').split('\n')
  const hasMarkers = lines.some((l) => /^\s*#{1,6}\s+\S/.test(l) || SCENE_RE.test(l))
  const scenes: ParsedScene[] = []
  const st: { cur: ParsedScene | null; pending: Directive[]; pendingFixed?: number } = { cur: null, pending: [] }

  const flush = (): void => {
    const c = st.cur
    if (c && (c.narration.trim() || c.directives.length)) {
      c.narration = c.narration.replace(/\s+/g, ' ').trim()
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
    const split = splitStageDirections(text.replace(SPEAKER_RE, ''))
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
  }
  flush()
  if (st.pending.length) scenes.push({ narration: '', directives: st.pending, fixedSec: st.pendingFixed })
  return splitLongScenes(scenes)
}

/** Phân cảnh quá dài (> ~40s đọc) được tách theo câu để hình ảnh không bị lặp lâu */
function splitLongScenes(scenes: ParsedScene[]): ParsedScene[] {
  const out: ParsedScene[] = []
  for (const s of scenes) {
    if (countSyllables(s.narration) <= MAX_SCENE_SYLLABLES) {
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
