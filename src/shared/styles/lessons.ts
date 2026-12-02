/**
 * HỌC SÂU HƠN TỪ CHỈNH SỬA: so sánh bản AI dựng gốc với bản người dùng đã sửa →
 *  - bài học few-shot (đổi hình, đổi nhịp, đổi chuyển cảnh…) → đưa vào prompt LLM lần sau
 *  - từ điển sửa lỗi phụ đề (từ AI viết → từ người dùng sửa) → tự áp khi tạo phụ đề lần sau
 */
import type { Asset, Project, TextClip, VisualClip } from '../schema/project'
import type { EditingStyle, StyleExample } from '../schema/style'
import { clipEnd } from '../timeline/ops'

export interface Correction {
  from: string
  to: string
  count: number
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Áp từ điển sửa lỗi (khớp nguyên từ, không phân biệt hoa thường, giữ IN HOA nếu gốc in hoa) */
export function applyCorrections(text: string, corrections?: Correction[]): string {
  if (!corrections?.length) return text
  let out = text
  for (const c of corrections) {
    if (!c.from || c.from === c.to) continue
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])(${escapeRe(c.from)})(?=$|[^\\p{L}\\p{N}])`, 'giu')
    out = out.replace(re, (_m, pre: string, word: string) => pre + (word === word.toUpperCase() && word !== word.toLowerCase() ? c.to.toUpperCase() : c.to))
  }
  return out
}

const words = (s: string): string[] => s.replace(/\n/g, ' ').split(/\s+/).filter(Boolean)
const stripPunct = (w: string): string => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')

/** Từ bị thay trong phụ đề (cùng clip, cùng số từ) */
function textCorrections(orig: Project, edited: Project): Correction[] {
  const before = new Map<string, TextClip>()
  for (const t of orig.tracks) for (const c of t.clips) if (c.type === 'text' && c.kind === 'subtitle') before.set(c.id, c)
  const found = new Map<string, Correction>()
  for (const t of edited.tracks) {
    for (const c of t.clips) {
      if (c.type !== 'text' || c.kind !== 'subtitle') continue
      const o = before.get(c.id)
      if (!o || o.text === c.text) continue
      const a = words(o.text)
      const b = words(c.text)
      if (a.length !== b.length) continue
      for (let i = 0; i < a.length; i++) {
        const x = stripPunct(a[i])
        const y = stripPunct(b[i])
        if (!x || !y || x.toLowerCase() === y.toLowerCase()) continue
        // giữ dạng chữ thường/hoa tự nhiên của từ người dùng sửa
        const to = y === y.toUpperCase() && y !== y.toLowerCase() && x === x.toUpperCase() ? y.charAt(0) + y.slice(1).toLowerCase() : y
        const key = `${x.toLowerCase()}→${to}`
        const cur = found.get(key)
        if (cur) cur.count++
        else found.set(key, { from: x, to, count: 1 })
      }
    }
  }
  return [...found.values()]
}

const sceneLabel = (p: Project, sceneId: string): string => {
  const s = p.scenes.find((x) => x.id === sceneId)
  if (!s) return ''
  return `${s.title ? `${s.title}: ` : ''}${s.narration}`.slice(0, 140)
}

const describeAsset = (a: Asset | undefined): string => (a ? `${a.name}${a.description ? ` (${a.description})` : ''}` : '?')

const mainClipsOf = (p: Project, sceneId: string): VisualClip[] => {
  const main = p.tracks.find((t) => t.role === 'main')
  return (main?.clips.filter((c) => (c.type === 'video' || c.type === 'image') && c.sceneId === sceneId) ?? []) as VisualClip[]
}

/** Rút bài học từ cặp (bản AI → bản người dùng sửa) */
export function lessonsFromEdit(orig: Project, edited: Project): { examples: StyleExample[]; corrections: Correction[] } {
  const examples: StyleExample[] = []
  const now = new Date().toISOString()
  const assetsO = new Map(orig.assets.map((a) => [a.id, a]))
  const assetsE = new Map(edited.assets.map((a) => [a.id, a]))
  for (const sc of edited.scenes) {
    const a = mainClipsOf(orig, sc.id)
    const b = mainClipsOf(edited, sc.id)
    if (!a.length || !b.length) continue
    const ctx = sceneLabel(edited, sc.id)
    const setA = new Set(a.map((c) => c.assetId))
    const setB = new Set(b.map((c) => c.assetId))
    const added = [...setB].filter((x) => !setA.has(x))
    const removed = [...setA].filter((x) => !setB.has(x))
    if (added.length && removed.length) {
      examples.push({
        at: now,
        kind: 'visual',
        context: ctx,
        ai: removed.map((id) => describeAsset(assetsO.get(id))).join('; ').slice(0, 220),
        user: added.map((id) => describeAsset(assetsE.get(id) ?? assetsO.get(id))).join('; ').slice(0, 220),
      })
    }
    const avg = (cs: VisualClip[]): number => cs.reduce((s, c) => s + c.duration, 0) / cs.length / 1e6
    const ra = avg(a)
    const rb = avg(b)
    if (Math.abs(rb - ra) / ra > 0.3 && Math.abs(b.length - a.length) >= 1) {
      examples.push({ at: now, kind: 'pacing', context: ctx, ai: `${a.length} shot ~${ra.toFixed(1)}s`, user: `${b.length} shot ~${rb.toFixed(1)}s` })
    }
    const ta = a.slice(1).map((c) => c.transitionIn?.type ?? 'none').join(',')
    const tb = b.slice(1).map((c) => c.transitionIn?.type ?? 'none').join(',')
    if (ta && tb && ta !== tb && b.length === a.length) {
      examples.push({ at: now, kind: 'transition', context: ctx, ai: ta, user: tb })
    }
  }
  // B-roll: người dùng xoá phần lớn footage bổ sung → bài học
  const overlayLen = (p: Project): number => p.tracks.filter((t) => t.role === 'overlay').flatMap((t) => t.clips).reduce((s, c) => s + c.duration, 0)
  const oa = overlayLen(orig)
  const ob = overlayLen(edited)
  if (oa > 0 && ob < oa * 0.5) examples.push({ at: now, kind: 'visual', context: 'Toàn video', ai: `B-roll ${(oa / 1e6).toFixed(0)}s`, user: `giảm còn ${(ob / 1e6).toFixed(0)}s — người dùng không thích chèn nhiều footage bổ sung` })
  // Thời lượng tiêu đề
  const titles = (p: Project): number[] => p.tracks.filter((t) => t.role === 'title').flatMap((t) => t.clips).map((c) => clipEnd(c) - c.start)
  const tA = titles(orig)
  const tB = titles(edited)
  if (tA.length && tB.length === 0) examples.push({ at: now, kind: 'text', context: 'Toàn video', ai: `${tA.length} tiêu đề phân cảnh`, user: 'người dùng xoá hết tiêu đề' })
  return { examples, corrections: textCorrections(orig, edited) }
}

/** Gộp bài học vào kiểu edit (giữ 20 ví dụ mới nhất, cộng dồn số lần sửa) */
export function mergeLessons(style: EditingStyle, lessons: { examples: StyleExample[]; corrections: Correction[] }): { style: EditingStyle; changes: string[] } {
  const s = JSON.parse(JSON.stringify(style)) as EditingStyle
  const changes: string[] = []
  if (lessons.examples.length) {
    s.examples = [...lessons.examples, ...(s.examples ?? [])].slice(0, 20)
    changes.push(`+${lessons.examples.length} bài học (hình/nhịp/chuyển cảnh)`)
  }
  if (lessons.corrections.length) {
    const map = new Map((s.corrections ?? []).map((c) => [`${c.from.toLowerCase()}→${c.to}`, { ...c }]))
    for (const c of lessons.corrections) {
      const k = `${c.from.toLowerCase()}→${c.to}`
      const cur = map.get(k)
      if (cur) cur.count += c.count
      else map.set(k, { ...c })
    }
    s.corrections = [...map.values()].sort((a, b) => b.count - a.count).slice(0, 200)
    changes.push(`+${lessons.corrections.length} từ sửa lỗi phụ đề (${lessons.corrections.slice(0, 3).map((c) => `${c.from}→${c.to}`).join(', ')})`)
  }
  return { style: s, changes }
}

/** Văn bản bài học cho prompt LLM */
export function lessonsPrompt(style: EditingStyle): string[] {
  return (style.examples ?? []).slice(0, 12).map((e) => `[${e.kind}] "${e.context.slice(0, 90)}" — AI đã chọn: ${e.ai} → người dùng sửa thành: ${e.user}`)
}
