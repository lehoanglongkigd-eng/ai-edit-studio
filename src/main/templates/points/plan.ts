/**
 * (0.10) PLANNER THEO Ý (Kiến thức · Beauty) — hàm thuần, bọc planner Thời sự: giọng / nhạc / màu / CTA dùng chung, riêng
 *  - mốc từng ý lấy theo CHỮ giọng đọc tới → cảnh cắt đúng lúc sang ý mới;
 *  - mỗi ý chỉ lấy hình từ clip khớp ý đó (thẻ chữ nếu không có), lời kết lấy cảnh còn lại;
 *  - mỗi ý có tít giữ suốt ý; ý dùng thẻ chữ thì tít nằm giữa thẻ.
 *  - (0.13) `boxed`: tít trong hộp trắng viền đen như «Mẫu nhanh» — hộp lớn lúc mở đầu, hộp nhỏ hiện vài giây ở đầu mỗi ý.
 */
import type { EdlFx, EdlGraphic, FxKind } from '@shared/brain/edl'
import { templateLabel, type PointKind } from '@shared/templates/job'
import { foldText, isTenseMood, type MusicMood } from '@shared/music-mood'
import { splitSentences } from '@shared/text-vi'
import { wordsIn } from '../../brain/compile/compile'
import { ttsCandidate } from '../../brain/voice/tts-stage'
import { PACE_SCALE } from '../directives'
import type { TransitionType } from '@shared/schema/project'
import { assignClips, cutGrid, noReplay, SHOT_SEC, type Assigned, type ClipInfo, type GridSlot } from '../grid'
import { BODY_LINE, planNews, type NewsPlan, type NewsPlanInput } from '../news/plan'
import { relevance } from './script'
import { isCard, isDrawn } from './supply'

export interface PlannedPoint {
  label?: string
  title: string
  /** lời hiện (đã áp lưu ý chữ) */
  say: string
  clipIds: string[]
}

export interface PointsPlanInput extends NewsPlanInput {
  kind: PointKind
  hookTitle: string
  points: PlannedPoint[]
  ending: string
  /** (0.11.1) clip hợp với lời mở đầu / lời kết (Claude chọn) */
  hookClipIds?: string[]
  endingClipIds?: string[]
  subtitles: boolean
  /** chuyển cảnh ở đầu mỗi ý */
  transitions?: boolean
  /** (0.10) «mẫu của tôi»: nhịp cắt + số chuyển cảnh mỗi phút đo từ dự án của người dùng */
  rhythm?: { shotSec: number; transPerMin: number; /** (0.13) nhịp riêng của đoạn mở đầu */ hookShotSec?: number }
  /** (0.13) âm lượng nhạc đã cân theo độ to của bài và của giọng (mức lúc không có lời) */
  musicVolume?: number
  /** (0.13) tít trong hộp: nhãn + tít lớn cho lúc mở đầu (trống = nhãn theo không khí, tít = hookTitle) */
  boxed?: { kicker?: string; headline?: string }
}

export interface PointSpan {
  start: number
  end: number
}

const r3 = (v: number): number => Math.round(v * 1000) / 1000
const count = (s: string): number => s.split(/\s+/).filter(Boolean).length

/**
 * Chữ đầu tiên của từng đoạn trong dãy chữ giọng đọc (hàm thuần). Số chữ khớp → chính xác; lệch (giọng đọc gộp / tách số)
 * → chia theo tỉ lệ rồi dò chữ trùng quanh đó.
 */
export function firstWords(words: { t: string }[], texts: string[]): number[] {
  const n = texts.map((t) => Math.max(1, count(t)))
  const total = n.reduce((a, b) => a + b, 0)
  const out: number[] = []
  let acc = 0
  texts.forEach((text, i) => {
    let at = total === words.length ? acc : Math.round((acc * words.length) / total)
    if (total !== words.length && i) {
      const head = text.split(/\s+/).filter(Boolean).slice(0, 2).map(foldText)
      const score = (k: number): number => head.filter((h, j) => h && foldText(words[k + j]?.t ?? '') === h).length
      let best = at
      for (let d = 1; d <= 6; d++) for (const k of [at - d, at + d]) if (k > out[i - 1] && k < words.length && score(k) > score(best)) best = k
      at = best
    }
    out.push(i ? Math.max(out[i - 1] + 1, at) : 0)
    acc += n[i]
  })
  return out.map((k) => Math.min(k, Math.max(0, words.length - 1)))
}

/** khoảng thời gian (giây timeline) của từng đoạn lời; đoạn sau vào sớm 0,12 s trước chữ đầu (hàm thuần) */
export function pointSpans(words: { t: string; s: number }[], texts: string[], voiceIn: number, body: PointSpan): PointSpan[] {
  if (!texts.length) return []
  const len = body.end - body.start
  let starts: number[]
  if (words.length >= texts.length) starts = firstWords(words, texts).map((k, i) => (i ? body.start + words[k].s - voiceIn - 0.12 : body.start))
  else {
    const total = texts.reduce((a, t) => a + Math.max(1, count(t)), 0)
    let acc = 0
    starts = texts.map((t) => {
      const s = body.start + (len * acc) / total
      acc += Math.max(1, count(t))
      return s
    })
  }
  for (let i = 1; i < starts.length; i++) starts[i] = Math.min(body.end - 0.6 * (starts.length - i), Math.max(starts[i - 1] + 0.6, starts[i]))
  return starts.map((s, i) => ({ start: r3(s), end: r3(starts[i + 1] ?? body.end) }))
}

/** chia một đoạn thành shot dài ~`avg` giây, điểm cắt giữa đoạn bám nhịp gần nhất (hàm thuần) */
export function spanSlots(sp: PointSpan, avg: number, maxShots: number, beats: number[]): GridSlot[] {
  const len = sp.end - sp.start
  const n = Math.max(1, Math.min(maxShots, Math.round(len / avg)))
  const cuts = [sp.start]
  const least = Math.min(1, avg * 0.75)
  for (let i = 1; i < n; i++) {
    const at = sp.start + (len * i) / n
    const near = beats.reduce<number | null>((b, x) => (Math.abs(x - at) <= 0.35 && (b === null || Math.abs(x - at) < Math.abs(b - at)) ? x : b), null)
    const c = near ?? at
    if (c - cuts[cuts.length - 1] >= least && sp.end - c >= least) cuts.push(c)
  }
  return cuts.map((c, i) => ({ section: 'body', start: r3(c), dur: r3((cuts[i + 1] ?? sp.end) - c) }))
}

/** chọn `n` chỗ đặt chuyển cảnh: ưu tiên chỗ sang ý mới, thừa thì rải đều vào các điểm cắt còn lại (hàm thuần) */
export function pickCuts(main: number[], inside: number[], n: number): number[] {
  const even = (xs: number[], k: number): number[] => xs.filter((_, i) => Math.floor(((i + 1) * k) / xs.length) > Math.floor((i * k) / xs.length))
  return n <= main.length ? even(main, Math.max(0, n)) : [...main, ...even(inside, Math.min(inside.length, n - main.length))].sort((a, b) => a - b)
}

/** số shot khác nhau một nhóm clip cho được (ảnh = 1, video ≈ mỗi 1,5 s một shot) */
const capacity = (clips: ClipInfo[]): number => Math.max(1, clips.reduce((a, c) => a + (c.kind === 'image' ? 1 : Math.max(1, Math.floor(c.durationSec / 1.5))), 0))

/** (0.13) nhãn đè trên hộp tít khi kịch bản không có */
const KICKER: Record<MusicMood, string> = { dramatic: 'CẢNH BÁO', news: 'TIN NÓNG', epic: 'ĐÁNG CHÚ Ý', happy: 'MẸO HAY', review: 'TRẢI NGHIỆM', daily: 'MẸO HAY', calm: 'BẠN CÓ BIẾT' }

/**
 * (0.13) hộp tít mở đầu đứng bao lâu (giây từ đầu cảnh, hàm thuần): hết câu đầu của lời mở đầu để người xem kịp đọc, phần lời còn lại
 * nhường cho phụ đề. Lời ngắn, một câu, hoặc phần còn lại quá ngắn → đứng hết đoạn mở đầu.
 */
export function boxHold(words: { t: string; s: number; e: number }[], text: string, voiceIn: number, hookSec: number): number {
  if (hookSec <= 5) return hookSec
  const at = (parts: string[]): number[] => (parts.length > 1 && words.length >= parts.length ? firstWords(words, parts).slice(1).map((k) => words[k].s - voiceIn - 0.06) : [])
  const ok = (x: number): boolean => x >= 2.4 && x <= 6.5 && hookSec - x >= 1.2
  const cut = at(splitSentences(text)).find(ok) ?? at(text.split(/(?<=[,;:–—])\s+/)).find(ok)
  return cut === undefined ? hookSec : r3(cut)
}

/** (0.13) hộp nhỏ của một ý: đủ đọc rồi rút cho thoáng hình; phần còn lại quá ngắn thì để luôn tới hết ý (hàm thuần) */
export function pointBoxSec(title: string, spanSec: number): number {
  const read = Math.min(4, Math.max(2.4, 1.3 + 0.32 * count(title)))
  return r3(spanSec - read < 1.2 ? Math.max(0.8, spanSec - 0.08) : read)
}

export function planPoints(inp: PointsPlanInput): NewsPlan {
  const { timing: t, kind } = inp
  const beauty = kind === 'beauty'
  const warnings: string[] = []
  const entry = inp.body!.entry
  const take = ttsCandidate({ id: BODY_LINE, text: inp.body!.text, codes: [], numbers: [], delivery: 'vo' }, entry)
  const texts = [...inp.points.map((p) => p.say), ...(inp.ending ? [inp.ending] : [])]
  const spans = pointSpans(wordsIn(entry, take.in, take.out), texts, take.in, t.body)

  // ── hình ──
  const usable = inp.clips.filter((c) => !c.unusable)
  const real = usable.filter((c) => !isCard(c.id))
  // ảnh AI thuộc riêng ý của nó: mở đầu, lời kết, chỗ bù lấy cảnh quay
  const filmedAll = real.filter((c) => !isDrawn(c.id))
  const wide = filmedAll.length ? filmedAll : real.length ? real : usable
  // đo từ các dự án người dùng tự dựng: phần lớn 0,8–1,6 giây một cảnh
  const avg = (inp.rhythm ? Math.min(4, Math.max(0.8, inp.rhythm.shotSec)) : Math.min(2, Math.max(1.3, SHOT_SEC[inp.mood] * 0.95))) * PACE_SCALE[inp.pace ?? 'normal']
  // (0.13) mỗi ý chỉ vài cảnh: hai cảnh cùng một clip nhìn như chưa cắt → đổi clip khi ý đó còn clip khác
  const opts = { mood: inp.mood, used: inp.used, hookUsed: inp.hookUsed, variant: Math.max(0, inp.variant - 1), apart: 4 }
  const avoid = new Map<string, { from: number; to: number }[]>()
  const note = (xs: Assigned[]): void => {
    for (const a of xs) avoid.set(a.clipId, [...(avoid.get(a.clipId) ?? []), { from: a.in, to: a.out }])
  }
  const choose = (slots: GridSlot[], clips: ClipInfo[], seed: number, force?: NewsPlanInput['forceHook']): Assigned[] => {
    const r = assignClips(slots, clips, { ...opts, seed, avoid, ...(force ? { forceHook: force } : {}) })
    warnings.push(...r.warnings.filter((w) => !w.startsWith('Source ít hình')))
    note(r.assigned)
    return r.assigned
  }
  const ends = cutGrid(t, inp.beats, inp.mood, inp.seed, PACE_SCALE[inp.pace ?? 'normal']).filter((g) => g.section !== 'body')
  // (0.11.1) lúc nêu vấn đề và lúc chốt phải thấy đúng chuyện đang nói, không bốc cảnh bất kỳ trong thư mục: theo clip Claude chọn;
  // chưa có thì Kiến thức mở đầu bằng cảnh của ý đầu (ý đầu là thực trạng / vấn đề). Không đủ cảnh khác nhau → lấy rộng như cũ
  const among = (ids: string[] | undefined): ClipInfo[] => filmedAll.filter((c) => ids?.includes(c.id))
  const first = beauty ? [] : among(inp.points[0]?.clipIds)
  const firstNeed = spans[0] ? Math.round((spans[0].end - spans[0].start) / avg) : 0
  const picks = among(inp.hookClipIds)
  const usual = ends.filter((g) => g.section === 'hook')
  // (0.13) video mẫu mở đầu cắt nhanh hơn phần sau → theo nhịp đó, miễn các cảnh hợp lời mở đầu còn đủ đoạn khác nhau
  const quick = inp.rhythm?.hookShotSec ? Math.max(0.9, inp.rhythm.hookShotSec) * PACE_SCALE[inp.pace ?? 'normal'] : null
  const room = picks.length ? capacity(picks) : first.length ? capacity(first) - firstNeed : capacity(wide)
  const fast = quick ? spanSlots(t.hook, quick, room, inp.beats).map((g) => ({ ...g, section: 'hook' as const })) : []
  // chỉ có thẻ chữ → mở đầu một thẻ, không nhảy giữa các thẻ
  const hook = !real.length ? [{ section: 'hook' as const, start: t.hook.start, dur: r3(t.hook.end - t.hook.start) }] : fast.length > usual.length ? fast : usual
  const need = hook.length + firstNeed
  const forHook = picks.length && capacity(picks) >= hook.length ? picks : first.length && capacity(first) >= need ? first : wide
  /** cảnh quay xếp theo độ hợp với lời: chỗ nào phải bù cảnh thì bù bằng clip nói đúng chuyện đó trước */
  const ranked = (text: string): { c: ClipInfo; n: number }[] => filmedAll.map((c) => ({ c, n: relevance(text, c) })).sort((a, b) => b.n - a.n || a.c.order - b.c.order)
  const chosen = among(inp.endingClipIds)
  const forEnding = chosen.length ? chosen : ranked(inp.ending).filter((x) => x.n >= 2).slice(0, 6).map((x) => x.c)
  const ownAt = (i: number): ClipInfo[] => (inp.points[i] ? usable.filter((c) => inp.points[i].clipIds.includes(c.id)) : forEnding)
  const hookPool = inp.forceHook && !forHook.some((c) => c.id === inp.forceHook!.clipId) ? [...wide.filter((c) => c.id === inp.forceHook!.clipId), ...forHook] : forHook
  const open = [...choose(hook, hookPool, inp.seed, inp.forceHook), ...choose(ends.filter((g) => g.section === 'cta'), wide, inp.seed + 7)]
  const body = spans.flatMap((sp, i) => {
    const own = ownAt(i)
    const clips = own.length ? own : wide
    // (0.11) ảnh AI đã trả tiền thì phải lên hình: giữ cho nó shot thứ hai của ý (ý chỉ có một shot thì để cảnh quay)
    const drawn = own.find((c) => isDrawn(c.id))
    const filmed = own.filter((c) => !isDrawn(c.id))
    if (!drawn || !filmed.length) return choose(spanSlots(sp, avg, real.length || own.length ? capacity(clips) : 1, inp.beats), clips, inp.seed + 101 * (i + 1))
    const slots = spanSlots(sp, Math.min(avg, (sp.end - sp.start) / 2), Math.max(2, capacity(filmed) + 1), inp.beats)
    if (slots.length < 2) return choose(slots, filmed, inp.seed + 101 * (i + 1))
    const image = choose([slots[1]], [drawn], inp.seed + 101 * (i + 1))
    return [...choose(slots.filter((_, k) => k !== 1), filmed, inp.seed + 101 * (i + 1)), ...image].sort((a, b) => a.start - b.start)
  })
  const picked = [...open.filter((a) => a.section === 'hook'), ...body, ...open.filter((a) => a.section === 'cta')]
  const starts = new Set(spans.map((s) => s.start))
  const spanAt = (a: Assigned): number => spans.findIndex((s) => a.start >= s.start - 0.01 && a.start < s.end - 0.01)
  const all = wide.map((c) => c.id)
  const ownOf = (a: Assigned): string[] => {
    const own = a.section === 'body' ? ownAt(spanAt(a)).map((c) => c.id) : a.section === 'hook' ? hookPool.map((c) => c.id) : []
    return own.length ? own : all
  }
  const tidy = noReplay(picked, usable, { pool: ownOf, spare: (a) => (filmedAll.length && a.section === 'body' ? [...ranked(texts[spanAt(a)] ?? '').map((x) => x.c.id), ...all] : all), keep: starts, merge: true })
  if (tidy.repeats && real.length) warnings.push(`${tidy.repeats} đoạn phải dùng lại cảnh đã có — thêm clip để video đa dạng hơn.`)
  // chuyển cảnh ở đầu mỗi ý (và câu chốt) + một chỗ giữa ý dài; các chỗ còn lại cắt thẳng cho gọn
  const kinds: TransitionType[] = beauty ? ['zoom-in', 'fade', 'blur'] : ['whip-left', 'zoom-in', 'flash', 'slide-up']
  const inner: TransitionType = beauty ? 'fade' : 'zoom-in'
  const mids = new Set(
    spans.flatMap((s) => {
      const xs = tidy.assigned.filter((a) => a.section === 'body' && a.start >= s.start - 0.01 && a.start < s.end - 0.01)
      return xs.length >= 3 ? [xs[Math.floor(xs.length / 2)].start] : []
    }),
  )
  const main = tidy.assigned.filter((a) => a.start > 0 && (starts.has(a.start) || a.section === 'cta')).map((a) => a.start)
  const inside = tidy.assigned.map((a) => a.start).filter((x) => x > 0 && !main.includes(x))
  const cuts = new Set(inp.transitions === false ? [] : inp.rhythm ? pickCuts(main, inside, Math.round((inp.rhythm.transPerMin * t.total) / 60)) : [...main, ...mids])
  let turn = 0
  const assigned = tidy.assigned.map((a, i): Assigned => {
    // cảnh đứng yên xen kẽ đẩy nhẹ vào cho hình sống hơn
    const moved: Assigned = a.motion === 'none' && i % 2 === 0 ? { ...a, motion: 'push-in' } : a
    if (!cuts.has(a.start)) return moved
    return { ...moved, transition: main.includes(a.start) ? kinds[turn++ % kinds.length] : inner }
  })

  // (0.13) chuyện căng (tai nạn, cảnh báo, tin nóng): tiếng trầm và mạnh thay cho tiếng nảy, tiếng chuông vui tai
  const tense = !beauty && isTenseMood(inp.mood)
  const hookSfx: FxKind = beauty ? 'sparkle' : inp.mood === 'news' ? 'hit' : tense ? 'cine-hit' : 'pop'
  const plan = planNews({ ...inp, assigned, card: null, hookSfx, fx: inp.fx === 'more' ? 'more' : 'less' })
  warnings.push(...plan.warnings)

  // ── chữ + tiếng ──
  const edl = plan.edl
  const [hookScene, bodyScene] = edl.scenes
  const onCard = (a: Assigned | undefined): boolean => Boolean(a && isCard(a.clipId))
  const box = inp.boxed
  const tone = beauty ? { tone: 'soft' as const } : {}
  const headline = box?.headline?.trim() || inp.hookTitle
  if (box && headline) {
    const hookTake = ttsCandidate({ id: 'hook', text: inp.hook.text, codes: [], numbers: [], delivery: 'vo' }, inp.hook.entry)
    const len = t.hook.end - t.hook.start
    const hold = inp.subtitles ? boxHold(wordsIn(inp.hook.entry, hookTake.in, hookTake.out), inp.hook.text, hookTake.in, len) : len
    hookScene.graphics = [
      { id: 'hook.box', graphic: { kind: 'newsbox', kicker: box.kicker?.trim() || KICKER[inp.mood], headline, ...tone }, anchor: { at: 'scene', offset: 0 }, dur: r3(Math.max(1, hold - 0.05)), slot: onCard(assigned[0]) ? 'middle' : 'lower', fromScript: true },
    ]
    hookScene.subtitles = inp.subtitles && hold < len
    if (hookScene.subtitles) hookScene.subtitlesFrom = hold
  } else {
    hookScene.graphics = inp.hookTitle
      ? [{ id: 'hook.p', graphic: { kind: 'pointcard', tone: kind, hook: true, title: inp.hookTitle }, anchor: { at: 'scene', offset: 0 }, dur: r3(Math.max(1, t.hook.end - t.hook.start - 0.05)), slot: onCard(assigned[0]) ? 'middle' : 'top', fromScript: true }]
      : []
    hookScene.subtitles = inp.subtitles
  }
  hookScene.why = 'Mở đầu: tít + lời nêu vấn đề'
  const fx: EdlFx[] = []
  bodyScene.graphics = inp.points.flatMap((p, i): EdlGraphic[] => {
    const sp = spans[i]
    const offset = r3(sp.start - t.body.start)
    if (beauty) fx.push({ kind: 'swoosh', anchor: { at: 'scene', offset }, gain: 1.1 })
    else if (tense) fx.push({ kind: 'whoosh-deep', anchor: { at: 'scene', offset }, gain: 1 }, { kind: 'hit', anchor: { at: 'scene', offset: r3(offset + 0.15) }, gain: 0.7 })
    else fx.push({ kind: 'whoosh', anchor: { at: 'scene', offset }, gain: 1.2 }, { kind: 'ding', anchor: { at: 'scene', offset: r3(offset + 0.15) }, gain: 0.8 })
    const first = assigned.find((a) => a.section === 'body' && a.start >= sp.start - 0.01)
    if (box) {
      const own = assigned.filter((a) => a.section === 'body' && a.start >= sp.start - 0.01 && a.start < sp.end - 0.01)
      // thẻ chữ là nền trống: hộp phải đứng hết các shot thẻ
      const cards = own.filter(onCard)
      const cardEnd = cards.length ? cards[cards.length - 1].start + cards[cards.length - 1].dur - sp.start - 0.08 : 0
      return [
        {
          id: `body.p${i + 1}`,
          graphic: { kind: 'newsbox', compact: true, ...tone, ...(p.label?.trim() ? { kicker: p.label.trim() } : {}), headline: p.title },
          anchor: { at: 'scene', offset },
          dur: r3(Math.min(Math.max(0.8, sp.end - sp.start - 0.08), Math.max(pointBoxSec(p.title, sp.end - sp.start), cardEnd))),
          slot: onCard(first) ? 'middle' : 'top',
          fromScript: true,
        },
      ]
    }
    return [
      {
        id: `body.p${i + 1}`,
        graphic: { kind: 'pointcard', tone: kind, ...(p.label?.trim() ? { label: p.label.trim() } : {}), title: p.title },
        anchor: { at: 'scene', offset },
        dur: r3(Math.max(0.8, sp.end - sp.start - 0.08)),
        slot: onCard(first) ? 'middle' : 'top',
        fromScript: true,
      },
    ]
  })
  // giữ tiếng theo nội dung lời (neo vào chữ) + tiếng điểm cắt khi ghi chú đòi «bắt mắt»; bỏ tiếng vút mở thân (đã có ở ý 1)
  bodyScene.fx = [...fx, ...bodyScene.fx.filter((f) => f.anchor.at === 'line' || (inp.fx === 'more' && f.anchor.offset > 0.5))]
  bodyScene.subtitles = inp.subtitles
  bodyScene.why = `Thân: ${inp.points.length} ý, mỗi ý một tít + cảnh khớp${inp.ending ? ' · lời kết' : ''}`
  // câu chốt cùng kiểu chữ với các ý (hộp đỏ của Thời sự lạc tông)
  for (const g of edl.scenes[2]?.graphics ?? []) if (g.graphic.kind === 'cta') g.graphic = box ? { kind: 'newsbox', headline: g.graphic.text, ...tone } : { kind: 'pointcard', tone: kind, title: g.graphic.text }
  // Kiến thức: tiếng nhẹ ở chỗ chuyển cảnh giữa ý (Beauty để yên cho nhẹ nhàng); nhạc nghe rõ hơn dưới giọng (dự án của người dùng để nhạc 0,2–0,38)
  for (const at of inside) if (!beauty && cuts.has(at) && at > t.body.start && at < t.body.end) bodyScene.fx.push({ kind: tense ? 'whoosh' : 'pop', anchor: { at: 'scene', offset: r3(at - t.body.start) }, gain: tense ? 0.6 : 0.7 })
  if (edl.music) {
    edl.music.volume = inp.musicVolume ?? Math.min(0.6, (edl.music.volume ?? 0.34) * 1.5)
    // (0.13) mở đầu và thân đều có giọng đọc → nhạc một mức, không nhỏ riêng ở câu mở đầu (chỗ cần không khí nhất)
    edl.music.keys = edl.music.keys?.map((k) => ({ ...k, gain: Math.max(1, k.gain) }))
  }
  edl.subtitles = { on: inp.subtitles, mode: 'karaoke' }
  edl.template = { id: kind, jobId: inp.jobId, variant: inp.variant, seed: inp.seed }
  edl.notes = [`Mẫu nhanh · ${templateLabel(kind)} · bản ${inp.variant}`, ...(edl.notes ?? []).slice(1)]
  return { ...plan, warnings: [...new Set(warnings)] }
}
