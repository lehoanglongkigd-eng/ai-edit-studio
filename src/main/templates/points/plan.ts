/**
 * (0.10) PLANNER THEO Ý (Kiến thức · Beauty) — hàm thuần, bọc planner Thời sự: giọng / nhạc / màu / CTA dùng chung, riêng
 *  - mốc từng ý lấy theo CHỮ giọng đọc tới → cảnh cắt đúng lúc sang ý mới;
 *  - mỗi ý chỉ lấy hình từ clip khớp ý đó (thẻ chữ nếu không có), lời kết lấy cảnh còn lại;
 *  - mỗi ý có tít giữ suốt ý; ý dùng thẻ chữ thì tít nằm giữa thẻ.
 *  - (0.13) `boxed`: tít trong hộp trắng viền đen như «Mẫu nhanh» — hộp lớn lúc mở đầu, hộp nhỏ hiện vài giây ở đầu mỗi ý.
 */
import type { BoxTone } from '@shared/box-tones'
import type { EdlGraphic } from '@shared/brain/edl'
import { templateLabel } from '@shared/templates/job'
import { foldText, MOOD_KICKER } from '@shared/music-mood'
import type { SfxAmount } from '@shared/templates/sfx-plan'
import { splitSentences } from '@shared/text-vi'
import { wordsIn } from '../../brain/compile/compile'
import { ttsCandidate } from '../../brain/voice/tts-stage'
import type { Assigned } from '../grid'
import { BODY_LINE, HOOK_LINE, planNews, type NewsPlan, type NewsPlanInput } from '../news/plan'
import { pointPictures, type PicturesInput, type PointSpan } from './pictures'
import { addSounds, saidSpots, soundTone, type Spot } from './sounds'
import { isCard } from './supply'

export { pickCuts, spanSlots, type PointSpan } from './pictures'

export interface PlannedPoint {
  label?: string
  title: string
  /** lời hiện (đã áp lưu ý chữ) */
  say: string
  clipIds: string[]
}

/** `kind`, `ending`, clip hợp lời mở đầu và lời kết, chuyển cảnh, nhịp của mẫu: xem `PicturesInput` */
export interface PointsPlanInput extends NewsPlanInput, Omit<PicturesInput, 'points' | keyof NewsPlanInput> {
  hookTitle: string
  points: PlannedPoint[]
  subtitles: boolean
  /** (0.17) tiếng động nhiều hay ít (bỏ trống = vừa) */
  sounds?: SfxAmount
  /** (0.13) âm lượng nhạc đã cân theo độ to của bài và của giọng (mức lúc không có lời) */
  musicVolume?: number
  /** (0.13) tít trong hộp: nhãn + tít lớn cho lúc mở đầu (trống = nhãn theo không khí, tít = hookTitle) */
  boxed?: { kicker?: string; headline?: string; /** (0.18) bộ màu của mẫu có sẵn */ tone?: BoxTone }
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

  const pics = pointPictures(inp, spans, texts)
  const { assigned, inside, cuts } = pics
  warnings.push(...pics.warnings)

  const plan = planNews({ ...inp, assigned, card: null, fx: inp.fx === 'more' ? 'more' : 'less' })
  warnings.push(...plan.warnings)

  // ── chữ + tiếng ──
  const edl = plan.edl
  const [hookScene, bodyScene] = edl.scenes
  const onCard = (a: Assigned | undefined): boolean => Boolean(a && isCard(a.clipId))
  const box = inp.boxed
  const tone = inp.boxed?.tone ? { tone: inp.boxed.tone } : beauty ? { tone: 'soft' as const } : {}
  const headline = box?.headline?.trim() || inp.hookTitle
  const hookTake = ttsCandidate({ id: 'hook', text: inp.hook.text, codes: [], numbers: [], delivery: 'vo' }, inp.hook.entry)
  const hookWords = wordsIn(inp.hook.entry, hookTake.in, hookTake.out)
  if (box && headline) {
    const len = t.hook.end - t.hook.start
    const hold = inp.subtitles ? boxHold(hookWords, inp.hook.text, hookTake.in, len) : len
    hookScene.graphics = [
      { id: 'hook.box', graphic: { kind: 'newsbox', kicker: box.kicker?.trim() || MOOD_KICKER[inp.mood], headline, ...tone }, anchor: { at: 'scene', offset: 0 }, dur: r3(Math.max(1, hold - 0.05)), slot: onCard(assigned[0]) ? 'middle' : 'lower', fromScript: true },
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
  bodyScene.graphics = inp.points.flatMap((p, i): EdlGraphic[] => {
    const sp = spans[i]
    const offset = r3(sp.start - t.body.start)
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
  bodyScene.subtitles = inp.subtitles
  bodyScene.why = `Thân: ${inp.points.length} ý, mỗi ý một tít + cảnh khớp${inp.ending ? ' · lời kết' : ''}`
  // câu chốt cùng kiểu chữ với các ý (hộp đỏ của Thời sự lạc tông)
  for (const g of edl.scenes[2]?.graphics ?? []) if (g.graphic.kind === 'cta') g.graphic = box ? { kind: 'newsbox', headline: g.graphic.text, ...tone } : { kind: 'pointcard', tone: kind, title: g.graphic.text }
  // (0.17) tiếng động: mở màn, sang ý, chữ hiện, chữ có nghĩa trong lời, câu kết. Chọn tiếng nào xem `placeSounds`
  const amount = inp.sounds ?? 'normal'
  const said = { amount, tone: soundTone(kind, inp.mood), ...(inp.sfxRules ? { rules: inp.sfxRules } : {}) }
  const starts = inp.points.map((_, i) => spans[i].start)
  const spots: Spot[] = [
    { t: t.hook.start, role: 'open', text: headline },
    // chữ trong một giây đầu nhường cho tiếng mở màn
    ...saidSpots(HOOK_LINE, hookWords, hookTake.in, t.hook.start, said),
    ...starts.flatMap((at, i): Spot[] => [
      { t: at, role: 'turn' },
      { t: at + 0.15, role: 'mark', text: [inp.points[i].label, inp.points[i].title].filter(Boolean).join(' ') },
    ]),
    // tiếng dâng dẫn vào ý cuối, chỗ người xem hay lướt đi nhất
    ...(starts.length >= 3 ? [{ t: starts[starts.length - 1], role: 'build' as const }] : []),
    ...saidSpots(BODY_LINE, wordsIn(entry, take.in, take.out), take.in, t.body.start, said),
    ...(inp.ending && spans[starts.length] ? [{ t: spans[starts.length].start + 0.1, role: 'end' as const }] : []),
    ...inside.filter((at) => at > t.body.start && at < t.body.end).map((at): Spot => ({ t: at, role: 'cut', moving: cuts.has(at) })),
  ]
  addSounds(edl, t, spots, { seed: inp.seed, ...said })
  if (edl.music) {
    edl.music.volume = inp.musicVolume ?? Math.min(0.6, (edl.music.volume ?? 0.34) * 1.5)
    // (0.13) mở đầu và thân đều có giọng đọc → nhạc một mức, không nhỏ riêng ở câu mở đầu (chỗ cần không khí nhất)
    edl.music.keys = edl.music.keys?.map((k) => ({ ...k, gain: Math.max(1, k.gain) }))
  }
  edl.subtitles = { on: inp.subtitles, mode: 'karaoke' }
  edl.template = { id: kind, jobId: inp.jobId, variant: inp.variant, seed: inp.seed }
  edl.notes = [`${templateLabel(kind)} · bản ${inp.variant}`, ...(edl.notes ?? []).slice(1)]
  return { ...plan, warnings: [...new Set(warnings)] }
}
