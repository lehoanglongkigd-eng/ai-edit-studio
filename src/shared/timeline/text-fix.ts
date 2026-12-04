/**
 * SỬA CHỮ HÀNG LOẠT trên timeline — phụ đề (whisper nghe sai), tít, chữ tóm ý, CTA… Tìm & thay trong mọi clip chữ,
 * hoặc sửa từng clip. Số từ không đổi thì giữ nguyên mốc karaoke từng từ; đổi số từ thì trình vẽ tự chia lại theo ký tự.
 */
import type { Project, TextClip } from '../schema/project'

export interface TextFixOptions {
  /** phân biệt hoa / thường (mặc định không) */
  matchCase?: boolean
  /** chỉ khớp nguyên từ (mặc định có — «bom» không ăn vào «bomb») */
  wholeWord?: boolean
}

export interface TextItem {
  clipId: string
  trackId: string
  start: number
  kind: TextClip['kind']
  sceneId?: string
  text: string
}

/** mọi clip chữ theo thứ tự thời gian */
export function textItems(p: Project): TextItem[] {
  const out: TextItem[] = []
  for (const t of p.tracks)
    for (const c of t.clips) if (c.type === 'text') out.push({ clipId: c.id, trackId: t.id, start: c.start, kind: c.kind, ...(c.sceneId ? { sceneId: c.sceneId } : {}), text: c.text })
  return out.sort((a, b) => a.start - b.start || a.clipId.localeCompare(b.clipId))
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** biểu thức tìm (null nếu ô tìm trống) — ranh giới từ theo chữ Unicode để khớp đúng tiếng Việt có dấu */
export function findPattern(find: string, o: TextFixOptions = {}): RegExp | null {
  const f = find.normalize('NFC').trim()
  if (!f) return null
  const body = escapeRe(f)
  const src = o.wholeWord === false ? body : `(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`
  return new RegExp(src, `gu${o.matchCase ? '' : 'i'}`)
}

/** đặt chữ mới cho một clip; số từ không đổi → giữ mốc karaoke, chỉ đổi chữ từng từ */
export function setClipText(c: TextClip, text: string): void {
  const next = text.normalize('NFC')
  c.text = next
  if (c.words?.length) {
    const toks = next.split(/\s+/).filter(Boolean)
    if (toks.length === c.words.length) c.words = c.words.map((w, i) => ({ ...w, text: toks[i] }))
  }
}

/** số chỗ khớp trong cả dự án */
export function countMatches(p: Project, find: string, o: TextFixOptions = {}): number {
  const re = findPattern(find, o)
  if (!re) return 0
  let n = 0
  for (const t of p.tracks) for (const c of t.clips) if (c.type === 'text') n += c.text.normalize('NFC').match(re)?.length ?? 0
  return n
}

/** thay mọi chỗ khớp (sửa trực tiếp dự án) → số chỗ đã thay */
export function replaceAllText(p: Project, find: string, replace: string, o: TextFixOptions = {}): number {
  const re = findPattern(find, o)
  if (!re) return 0
  const rep = replace.normalize('NFC')
  let n = 0
  for (const t of p.tracks)
    for (const c of t.clips) {
      if (c.type !== 'text') continue
      const before = c.text.normalize('NFC')
      const hits = before.match(re)?.length ?? 0
      if (!hits) continue
      // hàm thay (không dùng chuỗi) để «$1», «$&» trong chữ người dùng gõ giữ nguyên
      setClipText(c, before.replace(re, () => rep))
      n += hits
    }
  return n
}
