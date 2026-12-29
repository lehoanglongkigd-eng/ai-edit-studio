/**
 * HÌNH CHO TỪNG Ý (0.10, tách riêng ở 0.17 để video đọc lời và video chỉ có chữ dùng chung) — hàm thuần: mỗi đoạn chỉ lấy cảnh từ clip hợp
 * với đoạn đó, cắt theo nhịp nhạc và theo nhịp của mẫu đã học, không chiếu lại đoạn vừa chiếu, rồi chọn chỗ đặt chuyển cảnh.
 */
import type { TransitionType } from '@shared/schema/project'
import type { PointKind } from '@shared/templates/job'
import type { Span } from '@shared/templates/timing'
import { PACE_SCALE } from '../directives'
import { assignClips, cutGrid, noReplay, SHOT_SEC, type Assigned, type ClipInfo, type GridSlot } from '../grid'
import type { NewsPlanInput } from '../news/plan'
import { relevance } from './script'
import { isCard, isDrawn } from './supply'

export type PointSpan = Span

export interface PicturesInput extends Pick<NewsPlanInput, 'clips' | 'mood' | 'pace' | 'used' | 'hookUsed' | 'variant' | 'seed' | 'forceHook' | 'timing' | 'beats'> {
  kind: PointKind
  points: { clipIds: string[] }[]
  ending: string
  /** (0.11.1) clip hợp với lời mở đầu / lời kết (Claude chọn) */
  hookClipIds?: string[]
  endingClipIds?: string[]
  /** chuyển cảnh ở đầu mỗi ý */
  transitions?: boolean
  /** (0.10) «mẫu của tôi»: nhịp cắt + số chuyển cảnh mỗi phút đo từ dự án của người dùng */
  rhythm?: { shotSec: number; transPerMin: number; /** (0.13) nhịp riêng của đoạn mở đầu */ hookShotSec?: number; /** (0.18) các kiểu chuyển cảnh của mẫu có sẵn */ moves?: TransitionType[] }
}

export interface Pictures {
  assigned: Assigned[]
  /** điểm cắt ở đầu mỗi ý và câu chốt */
  main: number[]
  /** các điểm cắt còn lại, nằm giữa ý */
  inside: number[]
  /** chỗ có chuyển cảnh */
  cuts: Set<number>
  warnings: string[]
}

const r3 = (v: number): number => Math.round(v * 1000) / 1000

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

/** `spans` = khoảng thời gian của từng ý rồi tới lời kết, `texts` = lời (hoặc chữ) của chúng, cùng thứ tự */
export function pointPictures(inp: PicturesInput, spans: PointSpan[], texts: string[]): Pictures {
  const { timing: t, kind } = inp
  const beauty = kind === 'beauty'
  const warnings: string[] = []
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
  const kinds: TransitionType[] = inp.rhythm?.moves?.length ? inp.rhythm.moves : beauty ? ['zoom-in', 'fade', 'blur'] : ['whip-left', 'zoom-in', 'flash', 'slide-up']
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
  return { assigned, main, inside, cuts, warnings }
}
