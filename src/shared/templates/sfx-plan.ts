/**
 * (0.17) TIẾNG ĐỘNG CHO CẢ VIDEO. Trước đây ý nào cũng cùng một cặp «vút rồi ting», nghe hết video là thuộc. Giờ bộ xếp cảnh chỉ nói chỗ
 * nào cần tiếng (mở màn, sang ý, chữ hiện, điểm cắt, chốt), còn tiếng nào do đây chọn:
 *  - chữ có nghĩa thì tiếng theo nghĩa: nói giá là tiếng tiền, nói chụp là tiếng máy ảnh (xem `sfx-cues.ts`);
 *  - chỗ khác thì xoay vòng trong một bộ tiếng hợp không khí video, vài tiếng gần nhau không trùng;
 *  - mỗi video một điểm bắt đầu riêng, và mỗi loại tiếng lại đổi bài thu khác nhau trong kho CapCut (`pick`).
 * Hàm thuần: cùng `seed` thì ra cùng kết quả.
 */
import type { FxKind } from '../brain/edl'
import type { SfxLevel } from './form'
import { textCueKind, type SfxRule } from './sfx-cues'

/** soft = làm đẹp, nhẹ nhàng · bright = chia sẻ, vui · tense = tin nóng, cảnh báo */
export type SfxTone = 'soft' | 'bright' | 'tense'
/** open = mở màn · turn = hình sang ý mới · mark = chữ hiện ra · cut = điểm cắt giữa ý · build = tiếng dâng dẫn vào chỗ đáng chú ý · end = câu chốt */
export type SfxRole = 'open' | 'turn' | 'mark' | 'cut' | 'build' | 'end'
export type SfxAmount = 'off' | 'less' | 'normal' | 'more'

/** một chỗ có thể đặt tiếng */
export interface SoundSpot {
  /** giây trên video */
  t: number
  role: SfxRole
  /** điểm cắt có hiệu ứng chuyển cảnh: hình chạy vèo mà không có tiếng thì hụt */
  moving?: boolean
  /** chữ trên hình ở chỗ này, để chọn tiếng hợp nghĩa */
  text?: string
  /** đã biết tiếng: chữ trong lời đọc khớp từ điển hoặc khớp ghi chú của người dựng */
  cue?: FxKind
  gain?: number
}
export interface PlacedSound {
  /** thứ tự của chỗ đặt trong danh sách đưa vào */
  spot: number
  kind: FxKind
  /** bài thu thứ mấy của loại tiếng này trong kho */
  pick: number
  gain: number
}

const PALETTE: Record<SfxTone, Record<SfxRole, FxKind[]>> = {
  soft: {
    open: ['sparkle', 'chime', 'magic', 'swell'],
    turn: ['swoosh', 'page', 'whoosh', 'swipe', 'zoom'],
    mark: ['pop', 'ding', 'bubble', 'sparkle', 'tap', 'chime', 'water-drop'],
    cut: ['swoosh', 'swipe', 'click', 'page'],
    build: ['swell'],
    end: ['success', 'sparkle', 'notify', 'magic'],
  },
  bright: {
    open: ['level-up', 'whoosh-double', 'notify', 'pop', 'hit'],
    turn: ['whoosh', 'page', 'swipe', 'whoosh-double', 'zoom', 'swoosh'],
    mark: ['ding', 'pop', 'success', 'tap', 'level-up', 'bubble', 'click', 'message'],
    cut: ['swoosh', 'pop', 'swipe', 'click'],
    build: ['riser-short'],
    end: ['success', 'notify', 'tada', 'level-up'],
  },
  tense: {
    open: ['cine-hit', 'boom', 'whoosh-deep', 'bass-drop', 'hit'],
    turn: ['whoosh-deep', 'whoosh', 'whoosh-double', 'swipe', 'zoom'],
    mark: ['hit', 'punch', 'glitch', 'tape-stop', 'heartbeat', 'click'],
    cut: ['whoosh', 'swipe', 'swoosh'],
    build: ['riser-short'],
    end: ['cine-hit', 'hit', 'gong'],
  },
}

const GAIN: Record<SfxRole, number> = { open: 0.9, turn: 1, mark: 0.8, cut: 0.6, build: 0.8, end: 0.95 }
/** tiếng dài hoặc chói để nhỏ lại, đứng cạnh các tiếng khác mới không lấn lời */
const EASE: Partial<Record<FxKind, number>> = { alarm: 0.45, ticktock: 0.45, typing: 0.6, heartbeat: 0.85, wrong: 0.7, 'tape-stop': 0.7, glitch: 0.6, boom: 0.85, tada: 0.7, applause: 0.5 }

/** tiếng theo nghĩa nhưng lạc không khí: đang kể tai nạn mà kêu chuông vui, đang làm đẹp mà hú còi */
export const UNFIT: Record<SfxTone, FxKind[]> = {
  soft: ['boom', 'alarm', 'hit', 'whoosh-deep'],
  bright: [],
  tense: ['ding', 'sparkle', 'success', 'magic', 'tada', 'level-up'],
}

/** chỗ nào giữ trước khi hai chỗ sát nhau */
const RANK: Record<SfxRole, number> = { open: 9, end: 8, turn: 6, mark: 5, build: 4, cut: 1 }
/** tiếng di chuyển (vút, lật trang) và tiếng chạm (ting, bụp) đi cặp được với nhau, cùng loại thì phải cách ra */
const moves = (r: SfxRole): boolean => r === 'turn' || r === 'cut'
const GAP: Record<Exclude<SfxAmount, 'off'>, { hit: number; move: number }> = { less: { hit: 1.8, move: 4 }, normal: { hit: 0.8, move: 1.2 }, more: { hit: 0.5, move: 0.5 } }

/** số lẻ ổn định từ hạt giống, để mỗi video bắt đầu ở một chỗ khác trong bộ tiếng */
const mix = (seed: number, k: number): number => {
  let x = (Math.imul(Math.floor(Math.abs(seed)) + 0x9e37, 0x85ebca6b) ^ Math.imul(k + 1, 0xc2b2ae35)) >>> 0
  x = Math.imul(x ^ (x >>> 15), 0x2545f491) >>> 0
  return (x ^ (x >>> 13)) >>> 0
}

/** nhiều hay ít: người dùng chọn thì theo người dùng; để «Tự chọn» thì theo ghi chú («ít hiệu ứng»), rồi tới mẫu đã học */
export function sfxAmount(choice: SfxLevel | undefined, sample?: 'none' | 'few' | 'many', noted: 'less' | 'normal' | 'more' = 'normal'): SfxAmount {
  if (choice && choice !== 'auto') return choice
  if (noted !== 'normal') return noted
  return sample === 'many' ? 'more' : sample ? 'less' : 'normal'
}

/** (0.18) video chỉ có nhạc: để nhạc chạy một mình, trừ khi người dùng chọn hoặc dặn có tiếng động, hay mẫu đã học dùng nhiều (hàm thuần) */
export function reelSfx(choice: SfxLevel | undefined, sample?: 'none' | 'few' | 'many', notes = ''): SfxAmount {
  if (choice && choice !== 'auto') return choice
  if (/(?:không|đừng|khỏi|bỏ|tắt)[^.,;\n]{0,24}(?:tiếng động|sfx|âm thanh)/i.test(notes)) return 'off'
  return sample === 'many' || /tiếng động|sfx|hiệu ứng âm thanh/i.test(notes) ? 'less' : 'off'
}

export function placeSounds(spots: SoundSpot[], o: { seed: number; tone: SfxTone; amount: SfxAmount; rules?: SfxRule[] }): PlacedSound[] {
  const { amount } = o
  if (amount === 'off') return []
  const gap = GAP[amount]
  const list = spots.map((s, spot) => ({ ...s, spot, cue: s.cue ?? (s.text && (s.role === 'mark' || s.role === 'open' || s.role === 'end') ? (textCueKind(s.text, o.rules, UNFIT[o.tone]) ?? undefined) : undefined) }))
  type Spot = (typeof list)[number]
  const rank = (s: Spot): number => RANK[s.role] + (s.cue ? 2 : 0)
  const marks = list.filter((s) => s.role === 'mark' && !s.cue)
  const turns = list.filter((s) => s.role === 'turn')
  const quiet = (s: Spot): boolean => {
    if (s.role === 'cut') return amount !== 'more' && !(s.moving && amount === 'normal' && o.tone !== 'soft')
    if (s.cue) return false
    // chữ nào cũng kêu thì thành tiếng đếm nhịp: bớt một phần ba, mỗi video bớt ở chỗ khác
    if (s.role === 'mark') return amount === 'less' || (amount === 'normal' && marks.length > 2 && (marks.indexOf(s) + mix(o.seed, 7)) % 3 === 2)
    if (s.role === 'turn') return amount === 'less' && turns.indexOf(s) % 2 === 1
    return s.role === 'build' && amount === 'less'
  }
  const kept: Spot[] = []
  for (const s of list.filter((x) => !quiet(x)).sort((a, b) => rank(b) - rank(a) || a.t - b.t)) {
    const clash = kept.some((k) => k.role !== 'build' && s.role !== 'build' && moves(k.role) === moves(s.role) && Math.abs(k.t - s.t) < (k.role === 'open' ? Math.max(1, gap.hit) : moves(s.role) ? gap.move : gap.hit))
    if (!clash) kept.push(s)
  }
  kept.sort((a, b) => a.t - b.t || rank(b) - rank(a))

  const at = new Map<string, number>()
  const times = new Map<FxKind, number>()
  const recent: { kind: FxKind; t: number }[] = []
  return kept.map((s) => {
    const pool = PALETTE[o.tone][s.role]
    const stale = (k: FxKind, n = Math.min(3, pool.length - 1)): boolean => n > 0 && recent.slice(-n).some((r) => r.kind === k)
    // tiếng theo nghĩa được nhắc lại khi đã cách vài giây
    let kind = s.cue && !recent.some((r) => r.kind === s.cue && s.t - r.t < 3) ? s.cue : null
    if (!kind) {
      const from = at.get(s.role) ?? mix(o.seed, RANK[s.role]) % pool.length
      const hop = pool.findIndex((_, i) => !stale(pool[(from + i) % pool.length]))
      const i = (from + Math.max(0, hop)) % pool.length
      kind = pool[i]
      at.set(s.role, i + 1)
    }
    recent.push({ kind, t: s.t })
    const n = times.get(kind) ?? 0
    times.set(kind, n + 1)
    const seat = [...kind].reduce((a, c) => a + c.charCodeAt(0), 0)
    return { spot: s.spot, kind, pick: (mix(o.seed, seat) % 60) + n, gain: Math.round((kind === s.cue && s.gain ? s.gain : GAIN[s.role] * (EASE[kind] ?? 1)) * (amount === 'less' ? 0.85 : 1) * 100) / 100 }
  })
}
