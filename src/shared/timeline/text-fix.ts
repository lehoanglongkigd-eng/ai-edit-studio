/**
 * SỬA CHỮ HÀNG LOẠT trên timeline — phụ đề (whisper nghe sai), tít, chữ tóm ý, CTA… Tìm & thay trong mọi clip chữ,
 * hoặc sửa từng clip. Số từ không đổi thì giữ nguyên mốc karaoke từng từ; đổi số từ thì trình vẽ tự chia lại theo ký tự.
 */
import { fontCssById } from '../fonts'
import type { Project, TextAnimationType, TextClip } from '../schema/project'
import { sec } from '../time'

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
  // ── 0.9.3: sửa hàng loạt cả phông, độ đậm, karaoke, đổ bóng, hiệu ứng vào / ra ──
  fontFamily?: string
  fontWeight?: number
  /** màu từ đang nói (karaoke); null = tắt */
  highlight?: string | null
  /** đổ bóng chữ */
  shadow?: boolean
  /** hiệu ứng vào / ra (duration µs); null hoặc type 'none' = không có */
  animIn?: { type: TextAnimationType; duration: number } | null
  animOut?: { type: TextAnimationType; duration: number } | null
  /** hiện dần từng từ / từng dòng; null = hiện cả câu */
  reveal?: 'word' | 'line' | null
}

/** tên tiếng Việt các hiệu ứng chữ (dùng chung Inspector + Sửa hàng loạt) */
export const TEXT_ANIM_OPTIONS: { value: TextAnimationType; label: string }[] = [
  { value: 'none', label: 'Không' },
  { value: 'fade', label: 'Mờ dần' },
  { value: 'slide-up', label: 'Trượt lên' },
  { value: 'slide-down', label: 'Trượt xuống' },
  { value: 'pop', label: 'Bật nảy (pop)' },
  { value: 'typewriter', label: 'Đánh máy' },
]

const SHADOW = { color: 'rgba(0,0,0,0.45)', blur: 8, offsetX: 0, offsetY: 3 }

/** hiệu ứng không dài quá nửa clip (phụ đề từng cụm chỉ ~0,6 s) */
const fitAnim = (a: { type: TextAnimationType; duration: number }, clipDur: number): { type: TextAnimationType; duration: number } => ({
  type: a.type,
  duration: Math.max(sec(0.06), Math.min(a.duration, Math.round(clipDur * 0.5))),
})

/** KIỂU NHANH cho cả nhóm chữ (bấm một lần đổi phông, màu, viền, box, karaoke, hiệu ứng) */
export interface TextPreset {
  id: string
  label: string
  patch: TextStylePatch
  /** để vẽ mẫu nhỏ trên nút */
  sample: { color: string; stroke?: string; box?: string; hl?: string; upper: boolean }
}

const RED = '#E8302D'
export const TEXT_PRESETS: TextPreset[] = [
  {
    id: 'red-white',
    label: 'Đỏ viền trắng',
    patch: { fontFamily: fontCssById('montserrat'), fontWeight: 900, color: RED, strokeColor: '#FFFFFF', strokeWidth: 8, box: false, uppercase: true, highlight: null, shadow: false, animIn: { type: 'pop', duration: sec(0.3) }, animOut: null },
    sample: { color: RED, stroke: '#FFFFFF', upper: true },
  },
  {
    id: 'white-black',
    label: 'Trắng viền đen',
    patch: { fontFamily: fontCssById('be-vietnam-pro'), fontWeight: 700, color: '#FFFFFF', strokeColor: '#000000', strokeWidth: 4, box: false, uppercase: false, highlight: null, shadow: true, animIn: { type: 'fade', duration: sec(0.18) }, animOut: null },
    sample: { color: '#FFFFFF', stroke: '#000000', upper: false },
  },
  {
    id: 'karaoke-yellow',
    label: 'Karaoke vàng',
    patch: { fontFamily: fontCssById('montserrat'), fontWeight: 900, color: '#FFFFFF', strokeColor: '#000000', strokeWidth: 7, box: false, uppercase: true, highlight: '#FFE14D', shadow: true, animIn: { type: 'pop', duration: sec(0.25) }, animOut: null },
    sample: { color: '#FFFFFF', stroke: '#000000', hl: '#FFE14D', upper: true },
  },
  {
    id: 'gossip',
    label: 'Hóng biến',
    patch: { fontFamily: fontCssById('montserrat'), fontWeight: 900, color: '#FFFFFF', strokeColor: '#000000', strokeWidth: 9, box: false, uppercase: true, highlight: '#FF2A2A', shadow: true, animIn: { type: 'pop', duration: sec(0.3) }, animOut: null },
    sample: { color: '#FFFFFF', stroke: '#000000', hl: '#FF2A2A', upper: true },
  },
  {
    id: 'yellow-bold',
    label: 'Vàng nổi',
    patch: { fontFamily: fontCssById('montserrat'), fontWeight: 900, color: '#FFD400', strokeColor: '#000000', strokeWidth: 7, box: false, uppercase: true, highlight: null, shadow: true, animIn: { type: 'slide-up', duration: sec(0.25) }, animOut: { type: 'fade', duration: sec(0.15) } },
    sample: { color: '#FFD400', stroke: '#000000', upper: true },
  },
  {
    id: 'black-box',
    label: 'Box đen',
    patch: { fontFamily: fontCssById('be-vietnam-pro'), fontWeight: 700, color: '#FFFFFF', strokeWidth: 0, box: true, boxColor: '#111111', uppercase: false, highlight: null, shadow: false, animIn: { type: 'fade', duration: sec(0.18) }, animOut: { type: 'fade', duration: sec(0.15) } },
    sample: { color: '#FFFFFF', box: '#111111', upper: false },
  },
  {
    id: 'red-box',
    label: 'Box đỏ',
    patch: { fontFamily: fontCssById('montserrat'), fontWeight: 900, color: '#FFFFFF', strokeWidth: 0, box: true, boxColor: '#E11D2E', uppercase: true, highlight: null, shadow: false, animIn: { type: 'pop', duration: sec(0.25) }, animOut: null },
    sample: { color: '#FFFFFF', box: '#E11D2E', upper: true },
  },
]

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
      if (patch.fontFamily) st.fontFamily = patch.fontFamily
      if (patch.fontWeight) st.fontWeight = Math.max(100, Math.min(900, Math.round(patch.fontWeight / 100) * 100))
      if (patch.highlight === null) delete st.highlight
      else if (patch.highlight) st.highlight = { color: patch.highlight }
      if (patch.shadow === false) delete st.shadow
      else if (patch.shadow === true && !st.shadow) st.shadow = { ...SHADOW }
      if (patch.animIn !== undefined) {
        if (!patch.animIn || patch.animIn.type === 'none') delete c.animationIn
        else c.animationIn = fitAnim(patch.animIn, c.duration)
      }
      if (patch.animOut !== undefined) {
        if (!patch.animOut || patch.animOut.type === 'none') delete c.animationOut
        else c.animationOut = fitAnim(patch.animOut, c.duration)
      }
      if (patch.reveal !== undefined) {
        if (patch.reveal) c.reveal = { unit: patch.reveal }
        else delete c.reveal
      }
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
