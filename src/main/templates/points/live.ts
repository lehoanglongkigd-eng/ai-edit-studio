/**
 * (0.17) VIDEO CẮT TỪ LIVESTREAM — hàm thuần. Các đoạn lời thật đã chọn (`moments.ts`) nối liền nhau, giữ nguyên tiếng: câu mở màn có hộp tít đè
 * lên, sau đó là phụ đề chạy theo giọng. Cảnh live quay một góc từ đầu tới cuối nên mỗi chỗ cắt đổi cỡ hình, đoạn nói dài thì đẩy gần rồi trả
 * lại theo nhịp nghỉ của người nói. Nhạc nằm dưới giọng.
 */
import { createHash } from 'node:crypto'
import type { BoxTone } from '@shared/box-tones'
import type { Edl, EdlAroll, EdlFx, EdlGraphic, EdlScene } from '@shared/brain/edl'
import type { MediaEntry, MediaIndex, TakeCandidate } from '@shared/brain/media-index'
import type { ScriptSpec, SpecLine } from '@shared/brain/script-spec'
import type { MusicMood } from '@shared/music-mood'
import { templateLabel, type PointKind } from '@shared/templates/job'
import type { SfxAmount } from '@shared/templates/sfx-plan'
import type { SectionTiming } from '@shared/templates/timing'
import { wordsIn } from '../../brain/compile/compile'
import type { SpeechSeg } from '../editor'
import { gradeOf, specScene, type NewsPlan, type NewsPlanInput } from '../news/plan'
import { addSounds, saidSpots, soundTone, type Spot } from './sounds'

export interface LivePlanInput extends Pick<NewsPlanInput, 'job' | 'jobId' | 'variant' | 'seed' | 'media' | 'music' | 'sfxRules'> {
  kind: PointKind
  mood: MusicMood
  segments: SpeechSeg[]
  /** clip có lời dùng trong video (role host, kèm lời từng chữ) */
  speech: MediaEntry[]
  title: string
  /** chữ trong hộp như «Mẫu nhanh»; bỏ trống = tít gọn */
  boxed?: { kicker?: string; /** (0.18) bộ màu của mẫu có sẵn */ tone?: BoxTone }
  /** câu mời chốt hiện vài giây cuối */
  cta?: string
  subtitles: boolean
  color: 'original' | 'auto'
  sounds?: SfxAmount
  /** âm lượng nhạc lúc không có lời */
  musicVolume?: number
}

type W = { t: string; s: number; e: number }
const r3 = (v: number): number => Math.round(v * 1000) / 1000

/** cảnh mở màn = đoạn đầu, thân = các đoạn còn lại (hàm thuần) */
export function liveTiming(segments: { in: number; out: number }[]): SectionTiming {
  const len = segments.map((s) => r3(s.out - s.in))
  const [hook, total] = [len[0] ?? 0, r3(len.reduce((a, b) => a + b, 0))]
  return { hook: { start: 0, end: hook }, body: { start: hook, end: total }, cta: null, total, narration: null, warnings: [], ...(total < 3 ? { error: 'Lời chọn được quá ngắn để thành một video.' } : {}) }
}

/** chỗ người nói nghỉ lâu nhất quanh giây `at` của đoạn (giây từ đầu đoạn); không có chữ nào quanh đó thì đúng `at` */
function pauseNear(words: W[], from: number, at: number, reach = 1.1): number {
  let [best, top] = [at, -Infinity]
  for (let i = 1; i < words.length; i++) {
    const x = words[i].s - from
    if (Math.abs(x - at) > reach) continue
    const score = words[i].s - words[i - 1].e - 0.12 * Math.abs(x - at) + (/[.?!,…]$/.test(words[i - 1].t) ? 0.25 : 0)
    if (score > top) [best, top] = [x - 0.04, score]
  }
  return r3(best)
}

/** hộp tít đứng bao lâu: đủ đọc rồi nhường chỗ cho phụ đề; câu mở màn ngắn thì đứng hết câu (hàm thuần) */
export function holdTitle(words: W[], from: number, sec: number): number {
  if (sec <= 5) return sec
  const at = pauseNear(words, from, 3.5, 0.9)
  return sec - at < 1.2 ? sec : at
}

/** đoạn nói liền trên bảy giây: đẩy gần chừng bốn giây rồi trả lại, đổi ở chỗ người nói nghỉ (hàm thuần) */
export function closeUps(words: W[], from: number, sec: number): { at: number; dur: number }[] {
  const out: { at: number; dur: number }[] = []
  for (let t = 4.6; sec >= 7 && t < sec - 2.2; ) {
    const a = pauseNear(words, from, t, 1.8)
    const b = a + 4 > sec - 1.6 ? sec : pauseNear(words, from, a + 4, 1.8)
    out.push({ at: a, dur: r3(b - a) })
    t = b + 4.6
  }
  return out
}

export function planLive(inp: LivePlanInput): NewsPlan {
  const { segments: segs, kind, mood } = inp
  const warnings: string[] = []
  const t = liveTiming(segs)
  const host = new Map(inp.speech.map((m) => [m.id, m]))
  const starts = segs.reduce<number[]>((a, _, i) => [...a, i ? r3(a[i - 1] + segs[i - 1].out - segs[i - 1].in) : 0], [])
  const words = segs.map((s): W[] => (host.get(s.clipId) ? wordsIn(host.get(s.clipId)!, s.in, s.out) : []))
  const lines = segs.map((s, i): SpecLine => ({ id: i ? `body.s${i}` : 'hook.s1', text: s.shown || s.text || '…', codes: [], numbers: [], delivery: 'host' }))
  const tone = inp.boxed?.tone ? { tone: inp.boxed.tone } : kind === 'beauty' ? { tone: 'soft' as const } : {}

  const aroll = (i: number): EdlAroll => {
    const s = segs[i]
    return { id: `a${i + 1}`, lineIds: [lines[i].id], src: { mediaId: s.clipId, in: s.in, out: s.out }, ...(s.gain && Math.abs(s.gain - 1) > 0.03 ? { gain: s.gain } : {}) }
  }
  const near = (i: number, start: number): EdlFx[] => closeUps(words[i], segs[i].in, segs[i].out - segs[i].in).map((z) => ({ kind: 'punch-in', anchor: { at: 'scene', offset: r3(starts[i] - start + z.at) }, dur: z.dur }))

  const hold = inp.subtitles ? holdTitle(words[0], segs[0].in, t.hook.end) : Math.min(t.hook.end, 5)
  const title: EdlGraphic = {
    id: 'hook.box',
    graphic: inp.boxed ? { kind: 'newsbox', kicker: inp.boxed.kicker?.trim() || 'TRÊN LIVE', headline: inp.title, ...tone } : { kind: 'pointcard', tone: kind, hook: true, title: inp.title },
    anchor: { at: 'scene', offset: 0 },
    dur: r3(Math.max(1, hold - 0.05)),
    slot: 'lower',
    fromScript: true,
  }
  const scenes: EdlScene[] = [
    {
      sceneId: 'hook',
      status: 'ok',
      aroll: [aroll(0)],
      vo: [],
      lengthSec: t.hook.end,
      subtitles: inp.subtitles && hold < t.hook.end - 0.3,
      ...(inp.subtitles && hold < t.hook.end - 0.3 ? { subtitlesFrom: hold } : {}),
      broll: [],
      graphics: [title],
      fx: near(0, 0),
      why: 'Mở đầu: câu mạnh nhất trong đoạn',
    },
  ]
  if (segs.length > 1)
    scenes.push({
      sceneId: 'body',
      status: 'ok',
      aroll: segs.slice(1).map((_, i) => aroll(i + 1)),
      vo: [],
      lengthSec: r3(t.body.end - t.body.start),
      subtitles: inp.subtitles,
      broll: [],
      graphics: [],
      fx: segs.slice(1).flatMap((_, i) => near(i + 1, t.body.start)),
      why: `Thân: ${segs.length - 1} đoạn nói, giữ nguyên giọng thật`,
    })
  const cta = inp.cta?.trim()
  if (cta) {
    const [last, start] = scenes.length > 1 ? [scenes[1], t.body.start] : [scenes[0], 0]
    const dur = Math.min(3, t.total - start - (scenes.length > 1 ? 0 : hold) - 0.2)
    // phụ đề đang chạy ở dưới nên câu mời đứng phía trên
    if (dur >= 1.2) last.graphics.push({ id: 'end.cta', graphic: inp.boxed ? { kind: 'newsbox', compact: true, headline: cta, ...tone } : { kind: 'pointcard', tone: kind, title: cta }, anchor: { at: 'scene', offset: r3(t.total - start - dur) }, dur: r3(dur - 0.05), slot: 'top', fromScript: true })
  }

  const spec: ScriptSpec = {
    v: 1,
    title: inp.job.name,
    source: 'text',
    scenes: [specScene('hook', 0, 'Mở đầu', [lines[0]]), ...(segs.length > 1 ? [specScene('body', 1, 'Thân', lines.slice(1))] : [])],
    lint: [],
    interpreted: false,
    hash: createHash('sha1').update(segs.map((x) => `${x.clipId}@${x.in}-${x.out}`).join(',')).digest('hex').slice(0, 12),
  }
  const media = [...inp.media.map((m) => host.get(m.id) ?? m), ...(inp.music ? [inp.music.entry] : [])]
  const index: MediaIndex = { v: 1, media, ignored: [], hash: createHash('sha1').update(media.map((m) => m.id).join(',')).digest('hex').slice(0, 16) }
  const takes: Record<string, TakeCandidate[]> = Object.fromEntries(
    segs.map((s, i) => [
      lines[i].id,
      [{ takeId: `${s.clipId}@${s.in.toFixed(2)}`, mediaId: s.clipId, kind: 'host' as const, in: s.in, out: s.out, lineIds: [lines[i].id], heard: s.text, coverage: 1, fluency: 1, complete: true, attempt: 1, attempts: 1, score: 1, flags: ['template-pick'] }],
    ]),
  )
  const edl: Edl = {
    v: 1,
    by: 'template',
    template: { id: kind, jobId: inp.jobId, variant: inp.variant, seed: inp.seed },
    scriptHash: spec.hash,
    indexHash: index.hash,
    aspect: inp.job.aspect,
    scenes,
    subtitles: { on: inp.subtitles, mode: 'karaoke' },
    ...(inp.music
      ? {
          music: {
            mediaId: inp.music.entry.id,
            gain: 1,
            duck: true,
            segments: inp.music.window.segments,
            volume: inp.musicVolume ?? 0.3,
            fadeInSec: inp.music.window.fadeInSec,
            fadeOutSec: inp.music.window.endsNaturally ? 0.05 : Math.max(0.5, inp.music.window.fadeOutSec),
          },
        }
      : {}),
    grade: gradeOf(inp.color, mood),
    notes: [`${templateLabel(kind)}, cắt từ livestream · bản ${inp.variant}`, `${segs.length} đoạn lời thật`],
  }

  const amount = inp.sounds ?? 'normal'
  const said = { amount, tone: soundTone(kind, mood), ...(inp.sfxRules ? { rules: inp.sfxRules } : {}) }
  const spots: Spot[] = [
    { t: 0, role: 'open', text: inp.title },
    ...segs.flatMap((s, i): Spot[] => {
      const prev = segs[i - 1]
      // nhảy sang chuyện khác hay lúc khác thì có tiếng lướt, chỉ bỏ chỗ thừa thì cắt êm
      const far = prev && (prev.clipId !== s.clipId || i === 1 || Math.abs(s.in - prev.out) > 20)
      return [...(i ? [{ t: starts[i], role: far ? ('turn' as const) : ('cut' as const) }] : []), ...saidSpots(lines[i].id, words[i], s.in, starts[i], said)]
    }),
    ...(cta ? [{ t: Math.max(0, t.total - 2.9), role: 'end' as const, text: cta }] : []),
  ]
  addSounds(edl, t, spots, { seed: inp.seed, ...said })
  if (!inp.music) warnings.push('Chưa có bài nhạc nào dùng được nên video chỉ có giọng thật.')
  return { spec, index, takes: { lines: takes }, edl, assigned: [], warnings }
}
