/**
 * (0.18) VIDEO CHỈ CÓ NHẠC: không giọng, không chữ, nên hình phải tự kéo người xem đi. Ba việc, đều là hàm thuần:
 *  1. CHỌN KHÚC ĐẸP trong từng clip (`goodShots`): chỉ lấy trong đoạn máy êm, ưu tiên chỗ Claude chấm hay và cú lia, cú đẩy máy êm;
 *  2. CẮT THEO NHỊP (`reelTiming`): cảnh nào cũng đủ dài để xem, không dài quá phần đẹp của nó, đổi cảnh đúng phách nhạc;
 *  3. LẬP BẢN DỰNG (`planReel`).
 * Hỏi Claude nên xếp khúc nào trước, khúc nào sau thì ở `reel-ask.ts`.
 */
import { createHash } from 'node:crypto'
import type { Edl } from '@shared/brain/edl'
import type { MediaIndex } from '@shared/brain/media-index'
import type { ScriptSpec } from '@shared/brain/script-spec'
import { musicAlone } from '@shared/music-mood'
import type { TransitionType } from '@shared/schema/project'
import { templateLabel, type PointKind } from '@shared/templates/job'
import type { SfxAmount } from '@shared/templates/sfx-plan'
import { snap, type SectionTiming, type Span } from '@shared/templates/timing'
import { heuristicHighlights, MOVING, windowIn } from '../../ai/montage-plan'
import { calmIn, cameraSpans, type CameraSpan } from '../../media/camera'
import { bodyOrder, CTA_KINDS, HOOK_KINDS, type Assigned, type ClipInfo } from '../grid'
import { gradeOf, shotsOf, specScene, type NewsPlan, type NewsPlanInput } from '../news/plan'
import { pickCuts } from './pictures'
import { addSounds, soundTone, type Spot } from './sounds'

/** một khúc quay lấy được: máy êm từ đầu tới cuối */
export interface ReelShot {
  /** mã để Claude gọi, VD k12 */
  code: string
  clip: ClipInfo
  /** giây trong clip (ảnh: 0 và 0) */
  from: number
  to: number
  what: string
  /** 1..5 */
  importance: number
  kind: string
  /** máy quay đi thế nào trong khúc này; bỏ trống = giữ vững hoặc chưa đo */
  camera?: Pick<CameraSpan, 'kind' | 'way'>
  /** êm tới đâu, 0..1 */
  calm: number
  /** quay 50 khung mỗi giây trở lên: chậm lại một nửa vẫn mượt */
  slowable: boolean
  score: number
}

export interface ReelCut extends ReelShot {
  /** cảnh đáng ngắm: để lâu hơn các cảnh khác */
  long?: boolean
  /** chiếu chậm lại một nửa */
  slow?: boolean
}

interface Part {
  from: number
  to: number
}

/** chiếu chậm lại còn chừng này; từ 48 khung mỗi giây thì vẫn đủ khung để mượt */
const SLOW = 0.5
const SLOW_FPS = 48
/** khúc ngắn hơn ngần này thì chưa kịp nhìn */
const PART_MIN = 0.9
/** hai chỗ đổi cảnh cách nhau ít nhất chừng này giây */
export const SHOT_MIN = 0.7
/** trung bình mỗi cảnh dưới mức này là nhìn không kịp: phải bớt cảnh */
const AVG_MIN = 0.8
/** một tấm ảnh đứng lâu nhất chừng này giây */
const IMAGE_SEC = 3.5
/** cả source không đủ ngần này giây cảnh êm thì chưa thành video */
export const REEL_MIN = 4

const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v))
const r2 = (v: number): number => Math.round(v * 100) / 100
const r3 = (v: number): number => Math.round(v * 1000) / 1000
const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0)
const len = (p: Part): number => p.to - p.from
const shared = (a: Part, b: Part): number => Math.min(a.to, b.to) - Math.max(a.from, b.from)

/** khoá nhớ «khúc này đã dùng ở video khác», cùng kiểu với `Assigned.key` */
export const shotKey = (s: Pick<ReelShot, 'clip' | 'from'>): string => `${s.clip.id}@${s.from.toFixed(1)}`
export const moving = (s: Pick<ReelShot, 'camera'>): boolean => s.camera !== undefined && s.camera.kind !== 'still' && s.camera.kind !== 'shaky'

// ───────── 1. Chọn khúc đẹp ─────────

/** nới `p` ra cho đủ `want` giây mà không ra khỏi `room` */
function widen(p: Part, want: number, room: Part): Part {
  const more = Math.max(0, want - len(p)) / 2
  let from = Math.max(room.from, p.from - more)
  let to = Math.min(room.to, p.to + more)
  if (to - from < want) {
    from = Math.max(room.from, to - want)
    to = Math.min(room.to, from + want)
  }
  return { from, to }
}

/** phần của `p` còn lại sau khi bỏ các đoạn đã lấy */
function without(p: Part, taken: Part[]): Part[] {
  let rest = [p]
  for (const t of taken) rest = rest.flatMap((x) => (shared(x, t) <= 0.05 ? [x] : [{ from: x.from, to: t.from }, { from: t.to, to: x.to }].filter((y) => len(y) > 0.05)))
  return rest
}

const longest = (xs: Part[]): Part | undefined => xs.reduce<Part | undefined>((a, b) => (!a || len(b) > len(a) + 1e-6 ? b : a), undefined)

/**
 * Các đoạn dùng được trong clip: máy không rung, bỏ lúc vừa bấm quay và lúc sắp bấm dừng, không vắt qua chỗ đổi cảnh. `loose` = lấy cả
 * chỗ chưa đo (clip dài chỉ đo quanh khoảnh khắc hay), chỉ dùng khi thiếu cảnh.
 */
export function calmParts(c: ClipInfo, loose = false): Part[] {
  const dur = c.durationSec
  const edge = dur > 2.4 ? 0.2 : 0
  const cam = c.motion?.camera
  const spans = cam?.shake.length ? cameraSpans(cam) : []
  const joined: Part[] = []
  if (!spans.length) joined.push({ from: 0, to: dur })
  else if (loose) joined.push(...without({ from: 0, to: dur }, spans.filter((s) => s.kind === 'shaky')))
  else
    for (const s of spans) {
      if (s.kind === 'shaky') continue
      const last = joined[joined.length - 1]
      if (last && s.from - last.to < 0.05) last.to = s.to
      else joined.push({ from: s.from, to: s.to })
    }
  const cuts = c.motion?.cuts ?? []
  return joined
    .map((p) => ({ from: Math.max(p.from, edge), to: Math.min(p.to, dur - edge) }))
    .flatMap((p) => without(p, cuts.filter((x) => x > p.from && x < p.to).map((x) => ({ from: x - 0.08, to: x + 0.08 }))))
    .filter((p) => len(p) >= Math.min(PART_MIN, dur * 0.9))
    .map((p) => ({ from: r2(p.from), to: r2(p.to) }))
}

type Draft = Part & { what: string; importance: number; kind: string }

/** máy quay làm gì nổi nhất trong đoạn này */
function cameraIn(c: ClipInfo, p: Part): ReelShot['camera'] {
  const cam = c.motion?.camera
  if (!cam?.shake.length) return undefined
  const best = cameraSpans(cam)
    .filter((s) => s.kind === 'pan' || s.kind === 'push' || s.kind === 'pull')
    .map((s) => ({ s, n: shared(s, p) }))
    .sort((a, b) => b.n - a.n)[0]
  return best && best.n >= Math.min(0.6, len(p) * 0.4) ? { kind: best.s.kind, ...(best.s.way ? { way: best.s.way } : {}) } : { kind: 'still' }
}

/**
 * các khúc nên lấy trong một clip, không đè lên nhau. `blind` = trần điểm của khoảnh khắc app tự đoán theo chuyển động: có clip khác được
 * Claude xem hình rồi khen thì chỗ chỉ biết là «có chuyển động» không được đứng trên
 */
function draftsOf(c: ClipInfo, parts: Part[], blind: number): Draft[] {
  if (!parts.length) return []
  const name = c.subject || c.name
  const say = (what: string): string => (!what.trim() || what === MOVING ? name : what)
  const roomFor = (p: Part): Part | undefined => {
    const best = parts.map((x) => ({ x, n: shared(x, p) })).sort((a, b) => b.n - a.n)[0]
    return best && best.n >= 0.3 ? best.x : undefined
  }
  const cam = c.motion?.camera
  const moves = cam?.shake.length ? cameraSpans(cam).filter((s) => (s.kind === 'pan' || s.kind === 'push' || s.kind === 'pull') && len(s) >= 1) : []
  const seen = c.highlights.filter((h) => h.to > h.from)
  const good = seen.length ? seen : c.motion?.motion.length ? heuristicHighlights(c.motion) : []
  const wanted = good.flatMap((h): Draft[] => {
    const room = roomFor(h)
    if (!room) return []
    let p = widen({ from: Math.max(room.from, h.from - 0.4), to: Math.min(room.to, h.to + 0.4) }, 1.8, room)
    // đang lia mà cắt ngang thì hụt: lấy trọn cú lia nếu cả khúc chưa quá dài
    for (const m of moves) {
      if (shared(m, p) < 0.5) continue
      const all = { from: Math.max(room.from, Math.min(p.from, m.from)), to: Math.min(room.to, Math.max(p.to, m.to)) }
      if (len(all) <= 5) p = all
    }
    return [{ ...p, what: say(h.what), importance: h.what === MOVING ? Math.min(blind, h.importance) : h.importance, kind: h.kind }]
  })
  const travels = moves.flatMap((m): Draft[] => {
    const room = roomFor(m)
    if (!room) return []
    const p = { from: Math.max(room.from, m.from), to: Math.min(room.to, m.to) }
    return len(p) < 1 ? [] : [{ ...widen(p, 1.4, room), what: name, importance: 3, kind: 'move' }]
  })
  const most = clamp(Math.round(c.durationSec / 4) + 1, 1, 6)
  const out: Draft[] = []
  for (const x of [...wanted, ...travels].sort((a, b) => b.importance - a.importance || a.from - b.from)) {
    if (out.length >= most) break
    const rest = longest(without(x, out))
    if (rest && (len(rest) > len(x) - 0.2 || len(rest) >= 1.2)) out.push({ ...x, ...rest })
  }
  if (out.length) return out
  // không chỗ nào Claude khen rơi vào đoạn êm: lấy chỗ êm nhất của clip
  const room = longest(parts)!
  const want = Math.min(2.5, len(room))
  const from = clamp(windowIn(c.motion, room.from, room.to, want, c.durationSec, 0), room.from, room.to - want)
  return [{ from, to: from + want, what: name, importance: 2, kind: 'establishing' }]
}

/** thiếu cảnh thì cắt phần êm còn lại thành từng khúc chừng 2,5 giây */
function sparesOf(c: ClipInfo, parts: Part[], taken: Part[], importance: number): Draft[] {
  return parts
    .flatMap((p) => without(p, taken))
    .filter((p) => len(p) >= 1.2)
    .flatMap((p) => {
      const n = Math.max(1, Math.round(len(p) / 2.5))
      return Array.from({ length: n }, (_, i): Draft => ({ from: p.from + (len(p) * i) / n, to: p.from + (len(p) * (i + 1)) / n, what: c.subject || c.name, importance, kind: 'establishing' }))
    })
}

/**
 * CÁC KHÚC ĐẸP của cả source. `need` = cần chừng mấy giây cảnh cho cả lượt dựng: thiếu thì lấy thêm phần êm còn lại, vẫn thiếu mới tới
 * phần chưa đo của clip dài. `max` = trần số khúc đưa cho Claude đọc; clip nào cũng còn ít nhất một khúc.
 */
export function goodShots(clips: ClipInfo[], o: { need?: number; max?: number } = {}): ReelShot[] {
  const usable = clips.filter((c) => !c.unusable)
  const blind = usable.some((c) => c.highlights.some((h) => h.what !== MOVING)) ? 3 : 5
  const shotOf = (c: ClipInfo, d: Draft): ReelShot => {
    const p = { from: r2(d.from), to: r2(d.to) }
    const camera = cameraIn(c, p)
    const calm = c.kind === 'image' ? 1 : calmIn(c.motion?.camera, p.from, p.to).calm
    const base = { code: '', clip: c, ...p, what: d.what, importance: d.importance, kind: d.kind, ...(camera ? { camera } : {}), calm: r2(calm), slowable: c.kind === 'video' && (c.fps ?? 0) >= SLOW_FPS }
    return { ...base, score: r2(d.importance + (moving(base) ? 0.8 : 0) + 0.8 * calm - 1.5 * (1 - (c.quality ?? 1)) + 0.7 * (c.pref ?? 0) - (c.kind === 'image' ? 0.8 : 0)) }
  }
  const all = usable.flatMap((c) => (c.kind === 'image' ? [shotOf(c, { from: 0, to: 0, what: c.subject || c.name, importance: c.highlights[0]?.importance ?? 2, kind: 'detail' })] : draftsOf(c, calmParts(c), blind).map((d) => shotOf(c, d))))
  // một cảnh chạy lâu nhất chừng ba giây, nên khúc dài cũng chỉ tính ngần ấy
  const enough = (): boolean => sum(all.map((s) => (s.clip.kind === 'image' ? 2.5 : Math.min(3, len(s))))) >= (o.need ?? 0)
  for (const [loose, importance] of [[false, 1.5], [true, 1]] as const) {
    if (enough()) break
    const more = usable.filter((c) => c.kind === 'video').flatMap((c) => sparesOf(c, calmParts(c, loose), all.filter((s) => s.clip.id === c.id), importance).map((d) => shotOf(c, d)))
    for (const s of more.sort((a, b) => b.score - a.score)) {
      if (enough()) break
      all.push(s)
    }
  }
  const max = o.max ?? 90
  const best = new Map<string, ReelShot>()
  for (const s of all) if (!best.has(s.clip.id) || best.get(s.clip.id)!.score < s.score) best.set(s.clip.id, s)
  const keep = all.length <= max ? all : [...best.values(), ...all.filter((s) => best.get(s.clip.id) !== s).sort((a, b) => b.score - a.score)].slice(0, max)
  return [...keep].sort((a, b) => a.clip.order - b.clip.order || a.from - b.from).map((s, i) => ({ ...s, code: `k${i + 1}` }))
}

/** khúc này chiếu được lâu nhất mấy giây */
export const roomOf = (s: ReelCut, stretch = false): number => (s.clip.kind === 'image' ? IMAGE_SEC : len(s) / (s.slow || (stretch && s.slowable) ? SLOW : 1))

// ───────── Xếp cảnh khi không có Claude, và bù cho đủ độ dài ─────────

/** hai cảnh liền nhau cùng một clip nhìn như bị nhảy hình: đổi chỗ với cảnh gần nhất của clip khác */
export function apart<T extends Pick<ReelShot, 'clip'>>(list: T[]): T[] {
  const out = [...list]
  for (let i = 1; i < out.length - 1; i++) {
    if (out[i].clip.id !== out[i - 1].clip.id) continue
    const j = out.findIndex((x, k) => k > i && k < out.length - 1 && x.clip.id !== out[i - 1].clip.id)
    if (j > 0) [out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

export interface OrderOptions {
  sec: number
  /** trung bình một cảnh mấy giây */
  avg: number
  /** video thứ mấy trong lượt (từ 0) */
  variant: number
  /** khúc đã dùng ở video khác → số lần */
  used?: Map<string, number>
  /** clip đã mở đầu video khác */
  opened?: Set<string>
}

/** (không có Claude) mở bằng khúc hút mắt nhất, kết bằng thành phẩm hoặc toàn cảnh, giữa là các khúc hay nhất theo trình tự quay */
export function orderShots(shots: ReelShot[], o: OrderOptions): ReelCut[] {
  if (!shots.length) return []
  const value = (s: ReelShot): number => s.score - 2 * (o.used?.get(shotKey(s)) ?? 0)
  const top = (list: ReelShot[], f: (s: ReelShot) => number): ReelShot | undefined => list.reduce<ReelShot | undefined>((a, b) => (!a || f(b) > f(a) + 1e-9 ? b : a), undefined)
  const first = top(shots, (s) => value(s) + (HOOK_KINDS.has(s.kind) ? 1 : 0) + (moving(s) ? 0.6 : 0) + 0.7 * (s.clip.hookPref ?? 0) - (o.opened?.has(s.clip.id) ? 4 : 0))!
  const last = top(shots.filter((s) => s !== first), (s) => value(s) + (CTA_KINDS.has(s.kind) ? 1.2 : 0) - (s.clip.id === first.clip.id ? 2 : 0))
  if (!last) return [first]
  const middle: ReelShot[] = []
  const count = new Map([[first.clip.id, 1], [last.clip.id, first.clip.id === last.clip.id ? 2 : 1]])
  for (let n = Math.max(0, Math.round(o.sec / o.avg) - 2); n > 0; n--) {
    const next = top(shots.filter((s) => s !== first && s !== last && !middle.includes(s)), (s) => value(s) - 1.2 * (count.get(s.clip.id) ?? 0))
    if (!next) break
    middle.push(next)
    count.set(next.clip.id, (count.get(next.clip.id) ?? 0) + 1)
  }
  const inOrder = bodyOrder(middle.sort((a, b) => a.clip.order - b.clip.order || a.from - b.from), o.variant)
  return apart([first, ...inOrder, last]).map((s, i, all): ReelCut => (i === all.length - 1 && s.slowable ? { ...s, slow: true } : { ...s }))
}

/**
 * Cho vừa độ dài: chưa đủ thì thêm khúc trong `spare` (xếp sẵn, hợp nhất trước) vào trước cảnh kết; nhiều quá, mỗi cảnh chưa kịp nhìn,
 * thì bỏ bớt khúc kém nhất ở giữa. Không đụng cảnh mở đầu và cảnh kết.
 */
export function fillCuts(cuts: ReelCut[], spare: ReelShot[], sec: number): ReelCut[] {
  const out = [...cuts]
  const has = new Set(out.map(shotKey))
  const rest = spare.filter((s) => !has.has(shotKey(s)))
  while (rest.length && (out.length < 2 || sum(out.map((c) => roomOf(c))) < sec)) {
    const before = out[Math.max(0, out.length - 2)]
    const i = Math.max(0, rest.findIndex((s) => s.clip.id !== before?.clip.id))
    out.splice(Math.max(1, out.length - 1), 0, ...rest.splice(i, 1))
  }
  while (out.length > 2 && sec / out.length < AVG_MIN) {
    const worst = out.slice(1, -1).reduce((a, b) => (b.score + (b.long ? 1 : 0) < a.score + (a.long ? 1 : 0) ? b : a))
    out.splice(out.indexOf(worst), 1)
  }
  return out
}

// ───────── 2. Cắt theo nhịp ─────────

export interface ReelTiming extends SectionTiming {
  /** cảnh thứ i chiếu từ giây nào tới giây nào */
  spans: Span[]
}

/** chia `total` giây theo `weights`, không phần nào quá `rooms` của nó; dư ra thì các phần còn chỗ chia nhau */
function share(total: number, weights: number[], rooms: number[]): number[] {
  const out = weights.map(() => 0)
  let left = total
  let open = weights.map((_, i) => i)
  while (open.length && left > 1e-6) {
    const w = sum(open.map((i) => weights[i]))
    const full = open.filter((i) => (left * weights[i]) / w >= rooms[i] - 1e-9)
    if (!full.length) {
      for (const i of open) out[i] = (left * weights[i]) / w
      break
    }
    for (const i of full) out[i] = rooms[i]
    left -= sum(full.map((i) => rooms[i]))
    open = open.filter((i) => !full.includes(i))
  }
  return out
}

/** cảnh nào cũng dài bằng nhau thì xem như máy cắt: xen hai cảnh nhanh với một cảnh thong thả */
const FEEL = [1.05, 0.82, 0.82, 1.25]

/** một khúc duy nhất thì chia đôi, chiếu liền nhau: video nào cũng có phần mở và phần thân */
const halves = (c: ReelCut): ReelCut[] => {
  const mid = r2((c.from + c.to) / 2)
  return [{ ...c, to: mid }, { ...c, from: mid }]
}

/** cả bộ cảnh kéo được dài nhất mấy giây, tính cả chiếu chậm những khúc chậm được */
export const longestReel = (cuts: ReelCut[]): number => r2(sum(cuts.map((c) => roomOf(c, true))))

/**
 * Cảnh nào chiếu từ giây nào: cảnh mở đầu và cảnh kết lâu hơn một chút, cú lia được đi trọn, cảnh `long` để lâu; rồi dời chỗ đổi cảnh về
 * phách gần nhất (đầu ô nhịp trước). Không cảnh nào dài quá khúc êm của nó. Thiếu cảnh thì chiếu chậm khúc chậm được, vẫn thiếu thì
 * video ngắn lại.
 */
export function reelTiming(list: ReelCut[], o: { sec: number; beats?: number[]; downbeats?: number[] }): ReelTiming & { cuts: ReelCut[] } {
  const cuts = list.length === 1 ? halves(list[0]) : list
  const n = cuts.length
  const none = (error: string): ReelTiming & { cuts: ReelCut[] } => ({ cuts, spans: [], hook: { start: 0, end: 0 }, body: { start: 0, end: 0 }, cta: null, total: 0, narration: null, warnings: [], error })
  if (n < 2) return none('Không có khúc quay nào đủ êm để dựng. Thêm clip quay vững tay hơn nhé.')
  const short = sum(cuts.map((c) => roomOf(c))) < o.sec
  const rooms = cuts.map((c) => roomOf(c, short))
  const most = sum(rooms)
  if (most < REEL_MIN) return none(`Source chỉ có ${most.toFixed(1).replace('.', ',')} giây cảnh quay êm, chưa đủ một video. Thêm clip rồi dựng lại nhé.`)
  const want = Math.min(o.sec, most)
  const avg = want / n
  const weight = (c: ReelCut, i: number): number => (c.long ? 1.5 : i === n - 1 ? 1.35 : i ? FEEL[i % FEEL.length] : 1.1) * (moving(c) ? clamp(len(c) / avg, 1, 1.2) : 1)
  const lens = share(want, cuts.map(weight), rooms)
  const end = snap(want, Math.max(want - 0.5, SHOT_MIN * n), Math.min(want + 0.5, most), o.beats, o.downbeats) ?? want
  const at = [0]
  let ideal = 0
  for (let i = 1; i < n; i++) {
    ideal += lens[i - 1]
    const last = at[i - 1]
    const lo = Math.max(last + SHOT_MIN, ideal - 0.42, end - sum(rooms.slice(i)))
    const hi = Math.min(last + rooms[i - 1], ideal + 0.42, end - SHOT_MIN * (n - i))
    at.push(r3(lo > hi ? Math.min(last + rooms[i - 1], Math.max(last + 0.4, hi)) : (snap(ideal, lo, hi, o.beats, o.downbeats) ?? clamp(ideal, lo, hi))))
  }
  const total = r3(Math.min(end, at[n - 1] + rooms[n - 1]))
  const spans = at.map((start, i): Span => ({ start, end: at[i + 1] ?? total }))
  return {
    cuts,
    spans,
    hook: spans[0],
    body: { start: spans[0].end, end: total },
    cta: null,
    total,
    narration: null,
    warnings: most < o.sec * 0.85 ? [`Source chỉ đủ ${Math.round(most)} giây cảnh quay êm và hợp, nên video dài ${Math.round(total)} giây thay vì ${Math.round(o.sec)} giây. Thêm clip thì video đủ dài.`] : [],
  }
}

// ───────── 3. Bản dựng ─────────

export interface ReelPlanInput extends Pick<NewsPlanInput, 'job' | 'jobId' | 'variant' | 'seed' | 'mood' | 'media' | 'music' | 'used' | 'hookUsed' | 'sfxRules'> {
  kind: PointKind
  /** cùng thứ tự với `timing.spans` */
  cuts: ReelCut[]
  timing: ReelTiming
  color: 'original' | 'auto'
  transitions?: boolean
  /** chuyển cảnh mỗi phút, đo từ mẫu đã học */
  transPerMin?: number
  /** các kiểu chuyển cảnh của mẫu có sẵn */
  moves?: TransitionType[]
  sounds?: SfxAmount
  /** độ to của đoạn nhạc sẽ phát (LUFS) */
  musicLufs?: number
}

/** chuyển cảnh mỗi phút khi chưa học mẫu nào: phần lớn cắt thẳng theo nhịp, thỉnh thoảng một chỗ mềm */
const TRANS_PER_MIN = 9

/** cảnh thứ i: lấy đúng mấy giây nào của khúc, nhanh chậm ra sao, có đẩy nhẹ vào không */
function assignedOf(cuts: ReelCut[], spans: Span[]): Assigned[] {
  let still = 0
  return cuts.map((c, i): Assigned => {
    const dur = r3(spans[i].end - spans[i].start)
    const base = { section: i ? ('body' as const) : ('hook' as const), start: spans[i].start, dur, clipId: c.clip.id, key: shotKey(c), what: c.what }
    if (c.clip.kind === 'image') return { ...base, in: 0, out: dur, speed: 1, motion: 'kenburns' }
    const room = len(c)
    const speed = c.slow ? SLOW : c.slowable && dur > room + 0.02 ? r2(Math.max(SLOW, Math.floor((room / dur) * 100) / 100)) : 1
    const need = Math.min(room, dur * speed)
    const from = clamp(windowIn(c.clip.motion, c.from, c.to, need, c.clip.durationSec, 0), c.from, c.to - need)
    // máy đang lia thì để yên; cảnh đứng yên thì xen kẽ đẩy nhẹ vào cho hình sống hơn
    return { ...base, in: r3(from), out: r3(from + need), speed, motion: !moving(c) && !c.slow && still++ % 2 === 0 ? 'push-in' : 'none' }
  })
}

/**
 * Lúc xem trước chưa có bài nhạc: mỗi cảnh sẽ lấy chừng từ giây nào tới giây nào. Có nhạc rồi thì chỗ đổi cảnh chỉ xê dịch chưa tới một giây
 * cho đúng phách. Ảnh, hoặc bộ cảnh chưa dựng được → trả nguyên khúc
 */
export function roughCuts(cuts: ReelCut[], sec: number): { from: number; to: number; slow: boolean }[] {
  const t = reelTiming(cuts, { sec })
  if (t.error || t.cuts.length !== cuts.length) return cuts.map((c) => ({ from: c.from, to: c.to, slow: Boolean(c.slow) }))
  return assignedOf(t.cuts, t.spans).map((a) => ({ from: r2(a.in), to: r2(a.out), slow: a.speed < 1 }))
}

export function planReel(inp: ReelPlanInput): NewsPlan {
  const { kind, timing: t, cuts } = inp
  const beauty = kind === 'beauty'
  const warnings = [...t.warnings]
  const plain = assignedOf(cuts, t.spans)
  // hai cú lia cùng hướng nối nhau thì cắt thẳng đã mượt, đừng chèn chuyển cảnh vào
  const flows = (i: number): boolean => moving(cuts[i]) && moving(cuts[i - 1]) && cuts[i].camera!.kind === cuts[i - 1].camera!.kind && cuts[i].camera!.way === cuts[i - 1].camera!.way
  const free = plain.flatMap((a, i) => (i && !flows(i) ? [a.start] : []))
  const soft = new Set(inp.transitions === false ? [] : pickCuts([], free, Math.min(free.length, Math.round(((inp.transPerMin ?? TRANS_PER_MIN) * t.total) / 60))))
  const kinds: TransitionType[] = inp.moves?.length ? inp.moves : beauty ? ['fade', 'blur', 'zoom-in'] : ['zoom-in', 'whip-left', 'flash']
  let turn = 0
  const assigned = plain.map((a): Assigned => (soft.has(a.start) ? { ...a, transition: kinds[turn++ % kinds.length] } : a))
  for (const a of assigned) inp.used.set(a.key, (inp.used.get(a.key) ?? 0) + 1)
  inp.hookUsed.add(assigned[0].clipId)

  const spec: ScriptSpec = {
    v: 1,
    title: inp.job.name,
    source: 'text',
    scenes: [specScene('hook', 0, 'Mở đầu', []), specScene('body', 1, 'Thân', [])],
    lint: [],
    interpreted: false,
    hash: createHash('sha1').update(assigned.map((a) => `${a.key}/${a.dur}`).join('|')).digest('hex').slice(0, 12),
  }
  const media = [...inp.media, ...(inp.music ? [inp.music.entry] : [])]
  const index: MediaIndex = { v: 1, media, ignored: [], hash: createHash('sha1').update(media.map((m) => m.id).join(',')).digest('hex').slice(0, 16) }
  const music = inp.music
  if (!music) warnings.push('Chưa có bài nhạc nào dùng được, mà video này chỉ có nhạc. Thêm nhạc trong CapCut rồi dựng lại nhé.')
  const edl: Edl = {
    v: 1,
    by: 'template',
    template: { id: kind, jobId: inp.jobId, variant: inp.variant, seed: inp.seed },
    scriptHash: spec.hash,
    indexHash: index.hash,
    aspect: inp.job.aspect,
    scenes: [
      { sceneId: 'hook', status: 'ok', aroll: [], vo: [], lengthSec: r3(t.hook.end - t.hook.start), subtitles: false, broll: shotsOf(assigned, 'hook', t.hook.start), graphics: [], fx: [], why: 'Mở đầu bằng cảnh hút mắt nhất' },
      { sceneId: 'body', status: 'ok', aroll: [], vo: [], lengthSec: r3(t.body.end - t.body.start), subtitles: false, broll: shotsOf(assigned, 'body', t.body.start), graphics: [], fx: [], why: `${cuts.length - 1} cảnh, đổi cảnh theo nhịp nhạc` },
    ],
    subtitles: { on: false, mode: 'karaoke' },
    ...(music
      ? {
          music: {
            mediaId: music.entry.id,
            gain: 1,
            duck: false,
            segments: music.window.segments,
            volume: musicAlone(inp.musicLufs),
            fadeInSec: music.window.fadeInSec,
            fadeOutSec: music.window.endsNaturally ? 0.05 : Math.max(0.6, music.window.fadeOutSec),
          },
        }
      : {}),
    grade: gradeOf(inp.color, inp.mood),
    notes: [`${templateLabel(kind)}, chỉ có nhạc · bản ${inp.variant}`],
  }
  const spots: Spot[] = [
    { t: 0, role: 'open' },
    ...assigned.slice(1).map((a): Spot => ({ t: a.start, role: 'cut', moving: soft.has(a.start) })),
    { t: assigned[assigned.length - 1].start, role: 'end' },
  ]
  // nhạc là tiếng chính: không dặn gì thì để nhạc chạy một mình
  addSounds(edl, t, spots, { seed: inp.seed, tone: soundTone(kind, inp.mood), amount: inp.sounds ?? 'off', ...(inp.sfxRules ? { rules: inp.sfxRules } : {}), lift: 1.5 })
  return { spec, index, takes: { lines: {} }, edl, assigned, warnings: [...new Set(warnings)] }
}
