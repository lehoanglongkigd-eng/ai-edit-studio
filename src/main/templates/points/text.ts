/**
 * (0.17) VIDEO CHỈ CÓ NHẠC VÀ CHỮ — hàm thuần. Không ai đọc nên nhạc dẫn nhịp: mỗi câu đứng đủ lâu để đọc, đổi câu đúng phách, chữ luôn ở
 * một chỗ để mắt khỏi tìm. Hình, tiếng động, màu đi chung đường với video đọc lời (`pictures.ts`, `sounds.ts`).
 */
import { createHash } from 'node:crypto'
import type { BoxTone } from '@shared/box-tones'
import type { Edl, EdlGraphic } from '@shared/brain/edl'
import type { MediaIndex } from '@shared/brain/media-index'
import type { ScriptSpec } from '@shared/brain/script-spec'
import { isTenseMood, MOOD_KICKER, musicAlone } from '@shared/music-mood'
import { templateLabel } from '@shared/templates/job'
import type { SfxAmount } from '@shared/templates/sfx-plan'
import type { TextTiming } from '@shared/templates/text-form'
import { applyInserts, gradeOf, shotsOf, specScene, type NewsPlan, type NewsPlanInput } from '../news/plan'
import { pointPictures, type PicturesInput } from './pictures'
import type { PlannedPoint } from './plan'
import { addSounds, soundTone, type Spot } from './sounds'
import { isCard } from './supply'

export interface TextPlanInput extends Omit<PicturesInput, 'points' | 'timing'>, Pick<NewsPlanInput, 'job' | 'jobId' | 'media' | 'music' | 'inserts' | 'sfxRules'> {
  /** câu mở đầu, rồi từng câu ở `points`, rồi `ending`: cùng thứ tự với `timing.spans` */
  hook: string
  points: Omit<PlannedPoint, 'say'>[]
  timing: TextTiming
  color: 'original' | 'auto'
  /** chữ trong hộp như «Mẫu nhanh»; bỏ trống = tít gọn */
  boxed?: { kicker?: string; /** (0.18) bộ màu của mẫu có sẵn */ tone?: BoxTone }
  sounds?: SfxAmount
  /** độ to của đoạn nhạc sẽ phát (LUFS) */
  musicLufs?: number
}

const r3 = (v: number): number => Math.round(v * 1000) / 1000

export function planText(inp: TextPlanInput): NewsPlan {
  const { kind, timing: t } = inp
  const beauty = kind === 'beauty'
  const warnings: string[] = []
  const lines: { label?: string; title: string }[] = [{ title: inp.hook }, ...inp.points, ...(inp.ending ? [{ title: inp.ending }] : [])]
  const shown = lines.map((x) => [x.label?.trim(), x.title].filter(Boolean).join(' '))

  // chưa học mẫu nào thì chừng hai giây một cảnh: chữ ngắn, hình phải động hơn video có người đọc
  const pics = pointPictures({ ...inp, rhythm: inp.rhythm ?? { shotSec: beauty ? 1.9 : 1.6, transPerMin: 10 } }, t.spans.slice(1), shown.slice(1))
  warnings.push(...pics.warnings)
  const assigned = inp.inserts?.length ? applyInserts(pics.assigned, inp.inserts, t, (m) => warnings.push(m)) : pics.assigned

  const onCard = (at: number): boolean => assigned.some((a) => isCard(a.clipId) && a.start <= at + 0.02 && a.start + a.dur > at + 0.02)
  const tone = inp.boxed?.tone ? { tone: inp.boxed.tone } : beauty ? { tone: 'soft' as const } : {}
  const graphicOf = (i: number, from: number): EdlGraphic => {
    const { label, title } = lines[i]
    const span = t.spans[i]
    const tag = label?.trim()
    return {
      id: i ? `body.p${i}` : 'hook.p',
      graphic: inp.boxed
        ? { kind: 'newsbox', ...(i ? { compact: true } : {}), ...tone, ...(i ? (tag ? { kicker: tag } : {}) : { kicker: inp.boxed.kicker?.trim() || MOOD_KICKER[inp.mood] }), headline: title }
        : { kind: 'pointcard', tone: kind, ...(i ? {} : { hook: true }), ...(tag ? { label: tag } : {}), title },
      anchor: { at: 'scene', offset: r3(span.start - from) },
      dur: r3(span.end - span.start - 0.08),
      // hộp lớn mở đầu có chỗ cố định của nó, các câu sau đứng cùng tầm đó
      slot: onCard(span.start) ? 'middle' : inp.boxed && !i ? 'lower' : 'low',
      fromScript: true,
    }
  }

  const spec: ScriptSpec = {
    v: 1,
    title: inp.job.name,
    source: 'text',
    scenes: [specScene('hook', 0, 'Mở đầu', []), specScene('body', 1, 'Thân', [])],
    lint: [],
    interpreted: false,
    hash: createHash('sha1').update(shown.join('|')).digest('hex').slice(0, 12),
  }
  const media = [...inp.media, ...(inp.inserts ?? []).map((x) => x.media).filter((m, i, all) => all.findIndex((y) => y.id === m.id) === i), ...(inp.music ? [inp.music.entry] : [])]
  const index: MediaIndex = { v: 1, media, ignored: [], hash: createHash('sha1').update(media.map((m) => m.id).join(',')).digest('hex').slice(0, 16) }
  const music = inp.music
  if (!music) warnings.push('Chưa có bài nhạc nào dùng được, mà video này chỉ có nhạc và chữ. Thêm nhạc trong CapCut rồi dựng lại nhé.')
  const edl: Edl = {
    v: 1,
    by: 'template',
    template: { id: kind, jobId: inp.jobId, variant: inp.variant, seed: inp.seed },
    scriptHash: spec.hash,
    indexHash: index.hash,
    aspect: inp.job.aspect,
    scenes: [
      { sceneId: 'hook', status: 'ok', aroll: [], vo: [], lengthSec: r3(t.hook.end - t.hook.start), subtitles: false, broll: shotsOf(assigned, 'hook', t.hook.start), graphics: [graphicOf(0, t.hook.start)], fx: [], why: 'Mở đầu: câu đầu trên cảnh hút mắt nhất' },
      { sceneId: 'body', status: 'ok', aroll: [], vo: [], lengthSec: r3(t.body.end - t.body.start), subtitles: false, broll: shotsOf(assigned, 'body', t.body.start), graphics: lines.slice(1).map((_, i) => graphicOf(i + 1, t.body.start)), fx: [], why: `Thân: ${lines.length - 1} câu, đổi câu theo nhịp nhạc` },
    ],
    subtitles: { on: false, mode: 'karaoke' },
    ...(music
      ? {
          music: {
            mediaId: music.entry.id,
            gain: 1,
            // nhạc là tiếng chính, không có lời nào để nhường
            duck: false,
            segments: music.window.segments,
            volume: musicAlone(inp.musicLufs),
            fadeInSec: music.window.fadeInSec,
            fadeOutSec: music.window.endsNaturally ? 0.05 : Math.max(0.6, music.window.fadeOutSec),
          },
        }
      : {}),
    grade: gradeOf(inp.color, inp.mood),
    notes: [`${templateLabel(kind)}, chỉ nhạc và chữ · bản ${inp.variant}`],
  }

  const last = lines.length - 1
  const spots: Spot[] = [
    { t: 0, role: 'open', text: shown[0] },
    ...t.spans.slice(1).flatMap((s, i): Spot[] => [{ t: s.start, role: 'turn' }, { t: s.start + 0.12, role: inp.ending && i + 1 === last ? 'end' : 'mark', text: shown[i + 1] }]),
    ...(isTenseMood(inp.mood) && last >= 4 ? [{ t: t.spans[last - 1].start, role: 'build' as const }] : []),
    ...pics.inside.map((at): Spot => ({ t: at, role: 'cut', moving: pics.cuts.has(at) })),
  ]
  // nhạc to gấp mấy lần lúc có giọng đọc nên tiếng động cũng nâng theo
  addSounds(edl, t, spots, { seed: inp.seed, tone: soundTone(kind, inp.mood), amount: inp.sounds ?? 'normal', ...(inp.sfxRules ? { rules: inp.sfxRules } : {}), lift: 1.5 })
  return { spec, index, takes: { lines: {} }, edl, assigned, warnings: [...new Set(warnings)] }
}

/** kịch bản → chữ lên hình theo thứ tự, kèm clip của từng câu. Có câu kêu gọi riêng thì câu đó đứng cuối, lời kết thành câu áp chót (hàm thuần) */
export function textLines(
  s: { hook: string; ending: string; endingClips?: string[] },
  points: { label?: string; title: string; clipIds: string[] }[],
  cta: string | undefined,
  show: (text: string) => string,
): Pick<TextPlanInput, 'hook' | 'points' | 'ending'> & { shown: string[] } {
  const last = cta?.trim()
  const own = points.map((x) => ({ ...(x.label ? { label: x.label } : {}), title: show(x.title), clipIds: x.clipIds }))
  const all = [...own, ...(last && s.ending ? [{ title: show(s.ending), clipIds: s.endingClips ?? [] }] : [])]
  const [hook, ending] = [show(s.hook), show(last || s.ending)]
  return { hook, points: all, ending, shown: [hook, ...all.map((x) => ['label' in x ? x.label : '', x.title].filter(Boolean).join(' ')), ...(ending ? [ending] : [])] }
}
