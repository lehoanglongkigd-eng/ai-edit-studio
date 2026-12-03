/**
 * HỌC SÂU HƠN TỪ CHỈNH SỬA: so sánh bản AI dựng gốc với bản người dùng đã sửa →
 *  - bài học few-shot (đổi hình, đổi nhịp, đổi chuyển cảnh…) → đưa vào prompt LLM lần sau
 *  - từ điển sửa lỗi phụ đề (từ AI viết → từ người dùng sửa) → tự áp khi tạo phụ đề lần sau
 */
import type { Asset, Clip, Project, TextClip, VisualClip } from '../schema/project'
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
  // bộ não 0.5: lần quay, B-roll, ảnh tĩnh, chữ đồ hoạ
  examples.push(...edlLessonsFromEdit(orig, edited))
  return { examples, corrections: textCorrections(orig, edited) }
}

const sec1 = (us: number): string => `${(us / 1e6).toFixed(1)}s`

/**
 * Bài học riêng cho bản dựng của BỘ NÃO 0.5 (so bản AI gốc với bản người dùng sửa, theo id clip):
 *  - đổi lần quay A-roll (file khác / đoạn khác) → bộ não biết người dùng thích lần quay nào;
 *  - cắt ngắn B-roll, xoá ảnh tĩnh → nhịp & loại hình nên dùng;
 *  - phóng to/thu nhỏ, dời chữ đồ hoạ → cỡ & vị trí chữ ưa thích.
 * Chỉ áp cho dự án do bộ não dựng (generation.brain).
 */
export function edlLessonsFromEdit(orig: Project, edited: Project): StyleExample[] {
  if (!orig.generation?.brain) return []
  const now = new Date().toISOString()
  const out: StyleExample[] = []
  const assetsO = new Map(orig.assets.map((a) => [a.id, a]))
  const assetsE = new Map(edited.assets.map((a) => [a.id, a]))
  const index = (p: Project): Map<string, { clip: Clip; role: string }> => {
    const m = new Map<string, { clip: Clip; role: string }>()
    for (const t of p.tracks) for (const c of t.clips) m.set(c.id, { clip: c, role: t.role })
    return m
  }
  const O = index(orig)
  const E = index(edited)

  // 1. lần quay A-roll
  const swaps: StyleExample[] = []
  for (const [id, { clip: o, role }] of O) {
    if (role !== 'main' || o.type !== 'video') continue
    const e = E.get(id)?.clip
    if (!e || e.type !== 'video') continue
    if (e.assetId === o.assetId && Math.abs(e.sourceIn - o.sourceIn) < 500_000) continue
    swaps.push({
      at: now,
      kind: 'visual',
      context: (o.sceneId && sceneLabel(edited, o.sceneId)) || 'A-roll',
      ai: `lần quay ${assetsO.get(o.assetId)?.name ?? '?'} từ ${sec1(o.sourceIn)}`,
      user: `đổi sang ${(assetsE.get(e.assetId) ?? assetsO.get(e.assetId))?.name ?? '?'} từ ${sec1(e.sourceIn)}`,
    })
  }
  out.push(...swaps.slice(0, 4))

  // 2. B-roll bị cắt ngắn (cùng clip) / ảnh tĩnh bị xoá
  const kept = [...O.values()].filter(({ clip, role }) => role === 'overlay' && clip.type === 'video' && E.has(clip.id))
  const shorter = kept.filter(({ clip }) => E.get(clip.id)!.clip.duration < clip.duration * 0.75)
  if (shorter.length >= 2 && shorter.length >= kept.length / 3) {
    const avg = (xs: number[]): number => xs.reduce((s, x) => s + x, 0) / Math.max(1, xs.length)
    out.push({ at: now, kind: 'pacing', context: 'B-roll phủ lên host', ai: `mỗi B-roll ~${sec1(avg(shorter.map(({ clip }) => clip.duration)))}`, user: `cắt còn ~${sec1(avg(shorter.map(({ clip }) => E.get(clip.id)!.clip.duration)))}` })
  }
  const removedImgs = [...O.values()].filter(({ clip, role }) => clip.type === 'image' && role !== 'sticker' && clip.ai?.generated && !E.has(clip.id))
  if (removedImgs.length) {
    out.push({
      at: now,
      kind: 'visual',
      context: 'Ảnh tĩnh chèn vào bản dựng',
      ai: removedImgs.slice(0, 3).map(({ clip }) => assetsO.get((clip as VisualClip).assetId)?.name ?? '?').join(', '),
      user: `người dùng xoá ${removedImgs.length} ảnh tĩnh — ưu tiên video B-roll`,
    })
  }

  // 3. chữ đồ hoạ: cỡ & vị trí
  const pairs: [TextClip, TextClip][] = []
  for (const [id, { clip: o }] of O) {
    if (o.type !== 'text' || o.kind === 'subtitle' || !o.ai?.generated) continue
    const e = E.get(id)?.clip
    if (e?.type === 'text') pairs.push([o, e])
  }
  const bigger = pairs.filter(([o, e]) => e.style.fontSize > o.style.fontSize * 1.15)
  const smaller = pairs.filter(([o, e]) => e.style.fontSize < o.style.fontSize / 1.15)
  const dir = bigger.length >= 2 && bigger.length > smaller.length ? bigger : smaller.length >= 2 && smaller.length > bigger.length ? smaller : []
  if (dir.length) {
    const ratio = dir.reduce((s, [o, e]) => s + e.style.fontSize / o.style.fontSize, 0) / dir.length
    out.push({ at: now, kind: 'text', context: `Chữ đồ hoạ (${[...new Set(dir.map(([o]) => o.kind))].join(', ')})`, ai: `cỡ chữ ~${Math.round(dir[0][0].style.fontSize)}`, user: `${ratio > 1 ? 'to hơn' : 'nhỏ hơn'} ×${ratio.toFixed(2)}` })
  }
  const moved = pairs.filter(([o, e]) => Math.abs(e.transform.y - o.transform.y) > 0.08)
  if (moved.length >= 2) {
    const dy = moved.reduce((s, [o, e]) => s + (e.transform.y - o.transform.y), 0) / moved.length
    out.push({ at: now, kind: 'text', context: 'Vị trí chữ đồ hoạ', ai: `y ~${moved[0][0].transform.y.toFixed(2)}`, user: `dời ${dy < 0 ? 'lên trên' : 'xuống dưới'} ~${Math.abs(dy * 100).toFixed(0)}% chiều cao khung` })
  }
  return out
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
