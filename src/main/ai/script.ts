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

export async function readScriptFile(path: string): Promise<string> {
  const ext = extname(path).toLowerCase()
  if (ext === '.docx') {
    const mammoth = (await import('mammoth')) as unknown as { extractRawText(o: { path: string }): Promise<{ value: string }> }
    const mod = (mammoth as unknown as { default?: typeof mammoth }).default ?? mammoth
    return (await mod.extractRawText({ path })).value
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
    const { text, directives, fixedSec } = extractDirectives(line)
    const narration = text.replace(SPEAKER_RE, '').replace(/\s+/g, ' ').trim()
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
