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
  /** nhóm để lọc / sửa kiểu hàng loạt */
  group: TextGroup
  sceneId?: string
  text: string
}

/** nhóm chữ khi sửa hàng loạt: phụ đề · box tin tức cố định (nhãn + tít) · chữ khác (tít AI, chữ tóm ý, CTA, chữ tự thêm) */
export type TextGroup = 'subtitle' | 'newsbox' | 'text'

export function textGroup(c: TextClip): TextGroup {
  if (c.kind === 'subtitle') return 'subtitle'
  return c.name?.startsWith('Box tin tức') ? 'newsbox' : 'text'
}

/** đổi kiểu chung cho nhiều clip chữ — trường nào bỏ trống thì giữ nguyên */
export interface TextStylePatch {
  /** bật / tắt box nền */
  box?: boolean
  boxColor?: string
  color?: string
  strokeColor?: string
  /** độ dày viền chữ (0 = không viền) */
  strokeWidth?: number
  fontSize?: number
  /** vị trí dọc 0–1 (tâm chữ) */
  y?: number
  uppercase?: boolean
}

/** màu box mặc định khi bật box cho chữ chưa có box */
export const DEFAULT_BOX = '#E11D2E'

/** áp kiểu chung cho các clip chữ có id trong `ids` → số clip đã đổi */
export function restyleTexts(p: Project, ids: ReadonlySet<string>, patch: TextStylePatch): number {
  let n = 0
  for (const t of p.tracks)
    for (const c of t.clips) {
      if (c.type !== 'text' || !ids.has(c.id)) continue
      const st = c.style
      if (patch.box === false) delete st.background
      else if (patch.box === true && !st.background) st.background = { color: patch.boxColor ?? DEFAULT_BOX, padding: Math.max(8, Math.round(st.fontSize * 0.3)), radius: 6 }
      if (patch.boxColor && st.background) st.background.color = patch.boxColor
      if (patch.color) st.color = patch.color
      if (patch.strokeColor !== undefined || patch.strokeWidth !== undefined) {
        const width = Math.max(0, Math.min(30, patch.strokeWidth ?? st.stroke?.width ?? 0))
        st.stroke = { color: patch.strokeColor ?? st.stroke?.color ?? '#000000', width }
      }
      if (patch.fontSize) st.fontSize = Math.max(8, Math.min(400, Math.round(patch.fontSize)))
      if (patch.uppercase !== undefined) st.uppercase = patch.uppercase
      if (patch.y !== undefined) c.transform = { ...c.transform, y: Math.max(0, Math.min(1, Math.round(patch.y * 1000) / 1000)) }
      if (c.ai?.generated) c.ai = { ...c.ai, userModified: true }
      n++
    }
  return n
}

/** mọi clip chữ theo thứ tự thời gian */
export function textItems(p: Project): TextItem[] {
  const out: TextItem[] = []
  for (const t of p.tracks)
    for (const c of t.clips) if (c.type === 'text') out.push({ clipId: c.id, trackId: t.id, start: c.start, kind: c.kind, group: textGroup(c), ...(c.sceneId ? { sceneId: c.sceneId } : {}), text: c.text })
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
