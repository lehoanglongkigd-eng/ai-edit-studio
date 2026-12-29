/**
 * LƯỚI ĐIỂM CẮT + CHỌN CLIP cho Mẫu nhanh — hàm thuần (không I/O), có seed:
 *  - cutGrid: chia Hook / Thân / CTA thành các shot, điểm cắt bám nhịp nhạc, nhịp nhanh/chậm theo mood
 *  - assignClips: hook lấy khoảnh khắc mạnh nhất, CTA lấy cảnh "chốt", thân lấy các khoảnh khắc còn lại theo
 *    trình tự source; một video KHÔNG lặp đoạn, các bản trong cùng mẻ tránh dùng lại đoạn/clip của nhau.
 */
import type { MusicMood } from '@shared/music-mood'
import type { TransitionType } from '@shared/schema/project'
import { seededRandom } from '@shared/ids'
import type { SectionTiming } from '@shared/templates/timing'
import type { MotionAnalysis } from '../media/analyze'
import { calmIn } from '../media/camera'
import { heuristicHighlights, layoutOnBeats, windowIn, type Highlight } from '../ai/montage-plan'

export type Section = 'hook' | 'body' | 'cta'

export interface GridSlot {
  section: Section
  /** giây timeline */
  start: number
  dur: number
}

export interface ClipInfo {
  id: string
  name: string
  kind: 'video' | 'image'
  /** giây (ảnh: 0) */
  durationSec: number
  /** thứ tự trong source (tên file tự nhiên) — trình tự kể chuyện */
  order: number
  unusable?: boolean
  /** clip có người nói/đứng hình (B-roll vẫn dùng được, chỉ ưu tiên thấp cho hook) */
  people?: boolean
  subject?: string
  highlights: Highlight[]
  motion?: MotionAnalysis | null
  /** (0.9.4) đường dẫn file — để nhớ người dùng hay bỏ / hay chèn clip nào */
  path?: string
  /** (0.9.4) chất lượng hình 0..1 (đo sáng / nét — 1 = tốt); thiếu = 1 */
  quality?: number
  /** (0.9.4) đã học từ những lần người dùng sửa video Mẫu nhanh: + hay giữ / chèn thêm · − hay bỏ / thay (≈ −3..3) */
  pref?: number
  /** (0.9.4) đã học riêng cho cảnh mở đầu: + giữ làm mở đầu · − hay bị đổi (≈ −2..2) */
  hookPref?: number
  /** (0.9.4) Mắt Thần: tỉ lệ khung thấy mặt người (0..1) */
  face?: number
  /** (0.9.4) Mắt Thần: chữ đọc được trên hình (bao bì, biển hiệu…) */
  onScreenText?: string[]
  /** (0.9.4) lý do bị lọc khỏi source (kèm unusable = true) */
  filtered?: string
  /** (0.18) số khung mỗi giây */
  fps?: number
}

export interface Assigned extends GridSlot {
  clipId: string
  /** giây nguồn */
  in: number
  out: number
  /** 1 = thường, < 1 = quay chậm */
  speed: number
  motion: 'none' | 'push-in' | 'kenburns' | 'zoom-product'
  key: string
  /** (0.10) chuyển cảnh vào shot này */
  transition?: TransitionType
  what: string
}

/** độ dài shot trung bình theo mood (giây) */
export const SHOT_SEC: Record<MusicMood, number> = { dramatic: 1.7, news: 2.6, happy: 1.5, review: 2.3, daily: 2.5, calm: 3.2, epic: 2.1 }
/** mood cho phép quay chậm khi khoảnh khắc ngắn hơn shot */
const SLOWMO: Record<MusicMood, boolean> = { dramatic: true, news: false, happy: false, review: false, daily: false, calm: true, epic: true }

const r3 = (v: number): number => Math.round(v * 1000) / 1000

/** Chia [0, len] thành n đoạn bám nhịp (beats tính từ đầu đoạn); đoạn cuối luôn kết thúc đúng len */
function splitOnBeats(len: number, n: number, beats: number[], rng: () => number, minShot: number): { start: number; dur: number }[] {
  if (n <= 1 || len < minShot * 2) return [{ start: 0, dur: len }]
  const lens = Array.from({ length: n }, () => (len / n) * (0.8 + rng() * 0.4))
  const out = layoutOnBeats(lens, beats, len, minShot)
  if (!out.length) return [{ start: 0, dur: len }]
  const last = out[out.length - 1]
  last.dur = len - last.start
  return out
}

/** Lưới shot cho cả video. `beats` = nhịp trên timeline (giây). `shotScale` < 1 = nhịp nhanh hơn (ghi chú «nhịp nhanh») */
export function cutGrid(t: Pick<SectionTiming, 'hook' | 'body' | 'cta'>, beats: number[], mood: MusicMood, seed: number, shotScale = 1): GridSlot[] {
  const rng = seededRandom(seed ^ 0x9e3779b9)
  const avg = SHOT_SEC[mood] * Math.max(0.4, Math.min(2, shotScale))
  const rel = (a: number, b: number): number[] => beats.filter((x) => x > a + 0.05 && x < b - 0.05).map((x) => x - a)
  const out: GridSlot[] = []
  const add = (section: Section, a: number, b: number, n: number, minShot: number): void => {
    for (const p of splitOnBeats(b - a, n, rel(a, b), rng, minShot)) out.push({ section, start: r3(a + p.start), dur: r3(p.dur) })
  }
  const hookLen = t.hook.end - t.hook.start
  add('hook', t.hook.start, t.hook.end, hookLen <= 3.6 ? 1 : Math.max(2, Math.round(hookLen / 2.6)), 1)
  const bodyLen = t.body.end - t.body.start
  if (bodyLen > 0.05) add('body', t.body.start, t.body.end, Math.max(1, Math.round(bodyLen / avg)), Math.min(1, avg * 0.6))
  if (t.cta) out.push({ section: 'cta', start: r3(t.cta.start), dur: r3(t.cta.end - t.cta.start) })
  // khớp tuyệt đối: slot sau bắt đầu đúng chỗ slot trước kết thúc
  for (let i = 1; i < out.length; i++) out[i - 1].dur = r3(out[i].start - out[i - 1].start)
  return out
}

interface Moment {
  key: string
  clip: ClipInfo
  from: number
  to: number
  importance: number
  kind: string
  what: string
  /** giây bắt đầu do người dùng / Claude chỉ định → lấy đúng từ `from`, không dời theo chuyển động */
  fixed?: boolean
  /** (0.18) phần thời gian máy bị rung trong khoảnh khắc này (0..1) — rung càng nhiều càng ít được chọn */
  shaky?: number
}

/** loại cảnh hợp mở đầu / hợp câu chốt */
export const HOOK_KINDS = new Set(['action', 'reveal', 'people'])
export const CTA_KINDS = new Set(['result', 'reveal', 'establishing'])

function momentsOf(c: ClipInfo): Moment[] {
  if (c.unusable) return []
  const key = (from: number): string => `${c.id}@${from.toFixed(1)}`
  if (c.kind === 'image') return [{ key: key(0), clip: c, from: 0, to: 0, importance: 2, kind: 'detail', what: c.subject || c.name }]
  let hs = c.highlights.filter((h) => h.to > h.from || c.durationSec < 1)
  if (!hs.length && c.motion?.motion.length) hs = heuristicHighlights(c.motion)
  if (!hs.length) hs = [{ from: c.durationSec * 0.2, to: c.durationSec * 0.8, what: c.subject || c.name, importance: 2, kind: 'establishing' }]
  const cam = c.motion?.camera
  return hs.map((h) => ({ key: key(h.from), clip: c, from: h.from, to: h.to, importance: h.importance, kind: h.kind, what: h.what || c.subject || c.name, ...(cam ? { shaky: calmIn(cam, h.from, h.to).shaky } : {}) }))
}

/** Đoạn phụ trượt trên clip dài (khi khoảnh khắc không đủ cho số shot) — tránh trùng đoạn đã chọn */
function extraWindows(c: ClipInfo, len: number, taken: { from: number; to: number }[]): Moment[] {
  if (c.kind !== 'video' || c.unusable || c.durationSec < len + 0.5) return []
  const out: Moment[] = []
  const cam = c.motion?.camera
  for (let a = 0.2; a + len <= c.durationSec - 0.1; a += Math.max(len, 1.5)) {
    if (taken.some((t) => a < t.to + 0.3 && a + len > t.from - 0.3)) continue
    out.push({ key: `${c.id}@${a.toFixed(1)}x`, clip: c, from: a, to: a + len, importance: 1.5, kind: 'establishing', what: c.subject || c.name, ...(cam ? { shaky: calmIn(cam, a, a + len).shaky } : {}) })
  }
  return out
}

export interface ForcedHook {
  clipId: string
  from?: number
  what?: string
  /** (0.18) giây do Claude ước lượng theo khung hình: được dời một chút cho trúng chỗ máy êm. Người dùng chọn thì lấy đúng */
  soft?: boolean
}

export interface AssignOptions {
  seed: number
  mood: MusicMood
  /** đoạn đã dùng trong các bản trước của mẻ (key → số lần) — bị phạt để các bản khác nhau */
  used?: Map<string, number>
  /** clip đã dùng làm hook ở bản trước (mở đầu khác nhau) */
  hookUsed?: Set<string>
  /** khoảng nguồn đã dùng chỗ khác trong bản này (VD đoạn lời của mẫu làm A-roll) — tránh lặp cảnh */
  avoid?: Map<string, { from: number; to: number }[]>
  /** cảnh mở đầu chỉ định (người dùng chọn file / Claude chọn khớp lời hook): shot hook đầu tiên lấy clip này từ giây `from` */
  forceHook?: ForcedHook
  /**
   * (0.9.6) số thứ tự bản trong lượt (0 = bản đầu) — đổi cách xếp thân để các video không đi chung một trình tự source
   * (xem `bodyOrder`). Không có = theo trình tự quay như cũ
   */
  variant?: number
  /** (0.13) phạt mỗi lần lấy thêm một đoạn cùng clip ở thân (mặc định 0,4); lớn = đoạn ngắn đổi clip mỗi cảnh khi còn clip khác */
  apart?: number
}

/**
 * (0.9.6) XẾP THÂN THEO BẢN (hàm thuần): bản 1 theo trình tự quay · bản 2 khoảnh khắc mạnh nhất lên đầu rồi theo trình tự ·
 * bản 3 bắt đầu từ giữa source (vòng lại đầu) · bản 4 ngược trình tự · bản 5 trở đi lặp lại kiểu trên. `items` đã xếp theo
 * trình tự quay.
 */
export function bodyOrder<T extends { importance: number }>(items: T[], variant: number): T[] {
  const n = items.length
  if (n < 3) return [...items]
  switch (((variant % 4) + 4) % 4) {
    case 1: {
      const top = items.reduce((b, m, i) => (m.importance > items[b].importance ? i : b), 0)
      return [items[top], ...items.filter((_, i) => i !== top)]
    }
    case 2: {
      const mid = Math.floor(n / 2)
      return [...items.slice(mid), ...items.slice(0, mid)]
    }
    case 3:
      return [...items].reverse()
    default:
      return [...items]
  }
}

export interface AssignResult {
  assigned: Assigned[]
  warnings: string[]
}

export function assignClips(slots: GridSlot[], clips: ClipInfo[], o: AssignOptions): AssignResult {
  const rng = seededRandom(o.seed)
  const used = o.used ?? new Map<string, number>()
  const hookUsed = o.hookUsed ?? new Set<string>()
  const clipUse = new Map<string, number>()
  for (const [k, n] of used) {
    const id = k.split('@')[0]
    clipUse.set(id, (clipUse.get(id) ?? 0) + n)
  }
  const warnings: string[] = []
  const all = clips.flatMap(momentsOf)
  if (!all.length) throw new Error('Không có video/ảnh nào dùng được trong thư mục source.')
  const jitter = new Map(all.map((m) => [m.key, rng()]))
  const avoided = (m: Moment): boolean => (o.avoid?.get(m.clip.id) ?? []).some((r) => Math.min(r.to, m.to) - Math.max(r.from, m.from) > Math.min(0.5, (m.to - m.from) / 2))
  // (0.9.4) clip hơi tối / hơi nhoè bị trừ; clip người dùng hay giữ / hay chèn được cộng, hay bỏ bị trừ (đã học)
  const learned = (c: ClipInfo): number => 0.7 * Math.max(-3, Math.min(3, c.pref ?? 0)) - 1.5 * (1 - Math.max(0, Math.min(1, c.quality ?? 1)))
  const base = (m: Moment): number =>
    m.importance + (jitter.get(m.key) ?? 0) * 1.2 - 1.6 * (used.get(m.key) ?? 0) - 0.5 * (clipUse.get(m.clip.id) ?? 0) - (m.clip.kind === 'image' ? 0.8 : 0) - (avoided(m) ? 6 : 0) - 2.5 * Math.max(0, (m.shaky ?? 0) - 0.15) + learned(m.clip)
  const taken = new Set<string>()
  const takenRanges = new Map<string, { from: number; to: number }[]>()
  const take = (m: Moment): Moment => {
    taken.add(m.key)
    const r = takenRanges.get(m.clip.id) ?? []
    r.push({ from: m.from, to: m.to })
    takenRanges.set(m.clip.id, r)
    return m
  }
  const best = (score: (m: Moment) => number, pool: Moment[] = all): Moment | null => {
    let b: Moment | null = null
    let bs = -Infinity
    for (const m of pool) {
      if (taken.has(m.key)) continue
      const s = score(m)
      if (s > bs) {
        bs = s
        b = m
      }
    }
    return b
  }

  const pick = new Map<GridSlot, Moment>()
  // cảnh mở đầu chỉ định → shot hook đầu tiên
  const hookSlots = slots.filter((x) => x.section === 'hook')
  const fc = o.forceHook ? clips.find((c) => c.id === o.forceHook!.clipId && !c.unusable) : undefined
  if (fc && hookSlots[0]) {
    const dur = hookSlots[0].dur
    const from = fc.kind === 'image' ? 0 : Math.max(0, Math.min(o.forceHook!.from ?? momentsOf(fc).sort((a, b) => b.importance - a.importance)[0]?.from ?? 0, Math.max(0, fc.durationSec - Math.min(dur, fc.durationSec))))
    const to = fc.kind === 'image' ? 0 : Math.min(fc.durationSec, from + dur)
    pick.set(hookSlots[0], take({ key: `${fc.id}@${from.toFixed(1)}h`, clip: fc, from, to, importance: 5, kind: 'action', what: o.forceHook!.what || fc.subject || fc.name, fixed: o.forceHook!.from !== undefined && !(o.forceHook!.soft && fc.motion?.camera) }))
    // khoảnh khắc trùng đoạn mở đầu → không dùng lại ở thân
    for (const m of all) if (m.clip.id === fc.id && (fc.kind === 'image' || Math.min(m.to, to) - Math.max(m.from, from) > 0.3)) taken.add(m.key)
  } else if (o.forceHook) warnings.push('Không tìm thấy clip mở đầu đã chọn (hoặc clip hỏng) → AI tự chọn cảnh mở đầu.')
  // hook: khoảnh khắc mạnh nhất, mở đầu khác các bản trước
  for (const [i, s] of hookSlots.entries()) {
    if (pick.has(s)) continue
    // (0.13) hai cảnh liền nhau cùng một clip nhìn như chưa cắt → ưu tiên đổi clip khi còn cảnh mạnh ngang ngửa
    const prev = i ? pick.get(hookSlots[i - 1])?.clip.id : undefined
    const m = best(
      (m) =>
        base(m) -
        (m.clip.id === prev ? 2 : 0) +
        (m.importance >= 4 ? 1.2 : 0) +
        (HOOK_KINDS.has(m.kind) ? 0.5 : 0) -
        (hookUsed.has(m.clip.id) ? 3 : 0) -
        (m.clip.kind === 'image' ? 1 : 0) +
        0.8 * Math.max(-2, Math.min(2, m.clip.hookPref ?? 0)),
    )
    if (m) pick.set(s, take(m))
  }
  // CTA: cảnh chốt (thành quả / lộ diện / toàn cảnh)
  const ctaSlot = slots.find((x) => x.section === 'cta')
  if (ctaSlot) {
    const m = best((m) => base(m) + (CTA_KINDS.has(m.kind) ? 0.8 : 0) - (m.clip.id === [...pick.values()][0]?.clip.id ? 2 : 0))
    if (m) pick.set(ctaSlot, take(m))
  }
  // thân: chọn N khoảnh khắc tốt nhất còn lại, rồi xếp theo trình tự source
  const bodySlots = slots.filter((x) => x.section === 'body')
  const chosen: Moment[] = []
  for (let i = 0; i < bodySlots.length; i++) {
    const m = best((m) => base(m) - (o.apart ?? 0.4) * chosen.filter((c) => c.clip.id === m.clip.id).length)
    if (!m) break
    chosen.push(take(m))
  }
  if (chosen.length < bodySlots.length) {
    const avgLen = bodySlots.reduce((s, x) => s + x.dur, 0) / Math.max(1, bodySlots.length)
    const extra = clips.flatMap((c) => extraWindows(c, avgLen, takenRanges.get(c.id) ?? []))
    while (chosen.length < bodySlots.length) {
      const m = best(base, extra)
      if (!m) break
      chosen.push(take(m))
    }
  }
  let repeats = 0
  while (chosen.length < bodySlots.length) {
    // source quá ít: dùng lại khoảnh khắc ít dùng nhất (khác clip vừa đặt), báo cho người dùng
    const m = all[(chosen.length + repeats) % all.length]
    chosen.push(m)
    repeats++
  }
  if (repeats) warnings.push(`Source ít hình: ${repeats} shot phải dùng lại đoạn đã có — thêm clip để video đa dạng hơn.`)
  chosen.sort((a, b) => a.clip.order - b.clip.order || a.from - b.from)
  // tránh hai shot liền nhau cùng một clip: lấy lần lượt món sớm nhất (theo thứ tự của bản này) khác clip vừa đặt
  const rest = o.variant ? bodyOrder(chosen, o.variant) : [...chosen]
  chosen.length = 0
  while (rest.length) {
    const prev = chosen[chosen.length - 1]?.clip.id
    // clip còn nhiều món quá nửa → phải đặt nó ngay (không thì cuối cùng hai món liền nhau)
    const count = new Map<string, number>()
    for (const m of rest) count.set(m.clip.id, (count.get(m.clip.id) ?? 0) + 1)
    const [top, n] = [...count.entries()].sort((x, y) => y[1] - x[1])[0]
    const k = n * 2 > rest.length && top !== prev ? rest.findIndex((m) => m.clip.id === top) : rest.findIndex((m) => m.clip.id !== prev)
    chosen.push(rest.splice(k >= 0 ? k : 0, 1)[0])
  }
  bodySlots.forEach((s, i) => {
    if (chosen[i]) pick.set(s, chosen[i])
  })

  const slow = SLOWMO[o.mood]
  const assigned: Assigned[] = []
  let k = 0
  for (const s of slots) {
    const m = pick.get(s) ?? pick.get(slots.find((x) => pick.has(x))!)!
    const c = m.clip
    let speed = 1
    let a = 0
    let b = 0
    if (c.kind === 'video') {
      const natural = m.to - m.from + 0.6
      // khoảnh khắc ngắn hơn shot → quay chậm (mood cho phép) thay vì lấy phần thừa nhạt
      if (slow && natural < s.dur * 0.85) speed = Math.max(0.5, Math.round((natural / s.dur) * 20) / 20)
      if (c.durationSec < s.dur * speed) speed = Math.max(0.5, Math.round((c.durationSec / s.dur) * 20) / 20)
      const need = Math.min(c.durationSec, s.dur * speed)
      a = m.fixed ? Math.max(0, Math.min(m.from, c.durationSec - need)) : windowIn(c.motion ?? null, m.from, m.to, need, c.durationSec)
      b = Math.min(c.durationSec, a + need)
    }
    const motion: Assigned['motion'] = c.kind === 'image' ? 'kenburns' : s.section === 'hook' || s.section === 'cta' ? 'push-in' : k++ % 3 === 2 ? 'push-in' : 'none'
    assigned.push({ ...s, clipId: c.id, in: r3(a), out: r3(b), speed, motion, key: m.key, what: m.what })
  }
  for (const x of assigned) used.set(x.key, (used.get(x.key) ?? 0) + 1)
  const hook = assigned.find((x) => x.section === 'hook')
  if (hook) hookUsed.add(hook.clipId)
  return { assigned, warnings }
}

/**
 * (0.10) KHÔNG PHÁT LẠI CẢNH (hàm thuần): source ít thì bộ chọn có thể lấy lại đoạn vừa chiếu → người xem thấy hình giật lùi.
 * Lần lượt từng shot theo thời gian, đoạn đã chiếu thì: lấy chỗ chưa chiếu của clip được phép (`pool`) → nối dài shot trước
 * (cùng clip, có thể chậm lại) → mượn chỗ chưa chiếu của clip khác (`spare`) → đành dùng lại. `keep` = mốc không được gộp
 * (đầu mỗi ý), `shown` = đoạn đã dùng ở chỗ khác. `repeats` = số shot vẫn phải dùng lại.
 */
export function noReplay(assigned: Assigned[], clips: ClipInfo[], o: { pool?(a: Assigned): string[]; spare?(a: Assigned): string[]; keep?: Set<number>; merge?: boolean; shown?: Map<string, { from: number; to: number }[]> } = {}): { assigned: Assigned[]; repeats: number } {
  const byId = new Map(clips.map((c) => [c.id, c]))
  const shown = new Map([...(o.shown ?? [])].map(([k, v]) => [k, [...v]]))
  const mark = (id: string, from: number, to: number): void => void shown.set(id, [...(shown.get(id) ?? []), { from, to }])
  const clash = (id: string, from: number, to: number): number => (shown.get(id) ?? []).reduce((a, r) => a + Math.max(0, Math.min(r.to, to) - Math.max(r.from, from)), 0)
  /** chỗ trống gần `near` nhất trong clip, dài ≥ need */
  const free = (c: ClipInfo, need: number, near: number): number | null => {
    if (c.kind !== 'video' || c.unusable) return null
    const used = [...(shown.get(c.id) ?? [])].sort((a, b) => a.from - b.from)
    let best: number | null = null
    let from = 0
    for (const r of [...used, { from: c.durationSec, to: c.durationSec }]) {
      if (r.from - from >= need) {
        // (0.18) đo được máy quay thì trong khoảng trống ấy chọn chỗ êm, không lấy đại chỗ gần nhất
        const at = c.motion?.camera ? Math.max(from, Math.min(windowIn(c.motion, from, r.from, need, c.durationSec, 0), r.from - need)) : Math.max(from, Math.min(near, r.from - need))
        if (best === null || Math.abs(at - near) < Math.abs(best - near)) best = at
      }
      from = Math.max(from, r.to)
    }
    return best
  }
  const out: Assigned[] = []
  let repeats = 0
  for (const a of [...assigned].sort((x, y) => x.start - y.start)) {
    const c = byId.get(a.clipId)
    const need = a.out - a.in
    const still = c?.kind === 'image'
    const seen = still ? (shown.get(a.clipId)?.length ?? 0) > 0 : clash(a.clipId, a.in, a.out) > Math.min(0.3, need / 4)
    const put = (x: Assigned): void => {
      out.push(x)
      mark(x.clipId, x.in, x.out)
    }
    if (!c || !seen) {
      put(a)
      continue
    }
    const move = (ids: string[], own: boolean): boolean => {
      const list = ids.map((id) => byId.get(id)).filter((x): x is ClipInfo => !!x && (own || x.id !== a.clipId))
      // clip khác shot liền trước thì hay hơn
      const prevId = out[out.length - 1]?.clipId
      for (const x of [...list].sort((p, q) => Number(p.id === prevId) - Number(q.id === prevId))) {
        if (x.kind === 'image' && !x.unusable && !shown.has(x.id)) {
          put({ ...a, clipId: x.id, in: 0, out: 0, speed: 1, motion: 'kenburns', key: `${x.id}@0.0`, what: x.subject || x.name })
          return true
        }
        const full = a.dur
        const at = free(x, full, x.id === a.clipId ? a.in : (x.highlights[0]?.from ?? 0))
        if (at === null) continue
        put({ ...a, clipId: x.id, in: r3(at), out: r3(at + full), speed: 1, motion: a.motion === 'kenburns' ? 'none' : a.motion, key: `${x.id}@${at.toFixed(1)}`, what: x.id === a.clipId ? a.what : x.subject || x.name })
        return true
      }
      return false
    }
    if (move([a.clipId, ...(o.pool?.(a) ?? clips.map((x) => x.id)).filter((id) => id !== a.clipId)], true)) continue
    const prev = out[out.length - 1]
    if (o.merge && prev && prev.clipId === a.clipId && prev.section === a.section && !o.keep?.has(a.start)) {
      const dur = r3(prev.dur + a.dur)
      if (still) {
        prev.dur = dur
        continue
      }
      // chỉ nối trong khoảng trống quanh shot trước, không lấn đoạn đã chiếu khác; thiếu một ít thì quay chậm
      const rest = [...(shown.get(c.id) ?? [])]
      const mine = rest.findIndex((r) => r.from === prev.in && r.to === prev.out)
      if (mine >= 0) rest.splice(mine, 1)
      const mid = (prev.in + prev.out) / 2
      const lo = Math.max(0, ...rest.filter((r) => (r.from + r.to) / 2 <= mid).map((r) => r.to))
      const hi = Math.min(c.durationSec, ...rest.filter((r) => (r.from + r.to) / 2 > mid).map((r) => r.from))
      const len = Math.min(hi - lo, dur)
      if (len / dur >= 0.6) {
        const at = r3(Math.max(lo, Math.min(prev.in, hi - len)))
        Object.assign(prev, { dur, in: at, out: r3(at + len), speed: Math.min(1, Math.floor((len / dur) * 100) / 100) })
        shown.set(c.id, [...rest, { from: prev.in, to: prev.out }])
        continue
      }
    }
    if (o.spare && move(o.spare(a), false)) continue
    repeats++
    put(a)
  }
  return { assigned: out, repeats }
}
