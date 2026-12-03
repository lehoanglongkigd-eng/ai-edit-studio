/**
 * PLANNER «THỜI SỰ» (hàm thuần, không I/O): từ source đã hiểu + voice + nhạc đã chọn → ScriptSpec + MediaIndex +
 * TakeIndex + EDL, rồi `finishEdit` (trình dựng tất định, QA, báo cáo, «Sửa bằng lời») làm nốt phần còn lại.
 *
 *   HOOK  — khoảnh khắc mạnh nhất, voice AI đọc lời mở đầu, tít chạy theo từng chữ, tiếng "hit" mở màn, nhạc thấp
 *   THÂN  — B-roll cắt theo nhịp (quay chậm nếu mood cho phép), chữ rải đều (tít bản tin), nhạc đầy;
 *           dạng "nhạc + voice": voice đọc tiếp + phụ đề
 *   CTA   — tiếng dâng (riser) kết đúng điểm vào CTA → SFX chốt hạ + loé sáng + rung, chữ CTA mạnh, nhạc dâng
 */
import { createHash } from 'node:crypto'
import type { Edl, EdlBroll, EdlFx, EdlGraphic, EdlScene, Grade } from '@shared/brain/edl'
import type { MediaEntry, MediaIndex, TakeIndex } from '@shared/brain/media-index'
import type { ScriptSpec, SpecLine, SpecScene } from '@shared/brain/script-spec'
import type { MusicMood, MusicWindow } from '@shared/music-mood'
import type { NewsParams, TemplateJob } from '@shared/templates/job'
import { spreadTexts } from '@shared/templates/spread'
import type { SectionTiming } from '@shared/templates/timing'
import { ttsCandidate } from '../../brain/voice/tts-stage'
import { assignClips, cutGrid, type Assigned, type ClipInfo } from '../grid'

export const HOOK_LINE = 'hook.l1'
export const BODY_LINE = 'body.l1'
/** hook ngắn hơn ngần này → tít chạy theo chữ; dài hơn → phụ đề karaoke */
export const HOOK_TITLE_MAX = 48

export interface PlannedVoice {
  entry: MediaEntry
  text: string
}

export interface PlannedMusic {
  entry: MediaEntry
  window: MusicWindow
}

export interface NewsPlanInput {
  job: TemplateJob
  params: NewsParams
  jobId: string
  variant: number
  seed: number
  clips: ClipInfo[]
  /** media entry của từng clip (id trùng ClipInfo.id) */
  media: MediaEntry[]
  hook: PlannedVoice
  body?: PlannedVoice | null
  music?: PlannedMusic | null
  timing: SectionTiming
  /** nhịp nhạc trên timeline (giây) */
  beats: number[]
  /** đoạn / clip hook đã dùng ở bản trước (cập nhật tại chỗ) */
  used: Map<string, number>
  hookUsed: Set<string>
}

export interface NewsPlan {
  spec: ScriptSpec
  index: MediaIndex
  takes: TakeIndex
  edl: Edl
  assigned: Assigned[]
  warnings: string[]
}

const LOOK: Record<MusicMood, { look: string; amount: number }> = {
  dramatic: { look: 'cinema', amount: 0.45 },
  news: { look: 'punch', amount: 0.2 },
  happy: { look: 'bright', amount: 0.45 },
  review: { look: 'product', amount: 0.35 },
  daily: { look: 'warm', amount: 0.35 },
  calm: { look: 'soft', amount: 0.35 },
  epic: { look: 'cinema', amount: 0.6 },
}

const r3 = (v: number): number => Math.round(v * 1000) / 1000

const line = (id: string, text: string): SpecLine => ({ id, text, codes: [], numbers: [], delivery: 'vo' })
const scene = (id: string, index: number, label: string, lines: SpecLine[]): SpecScene => ({
  id,
  index,
  label,
  lines,
  screenTexts: [],
  visual: { raw: '', acting: [], intents: [] },
  productCodes: [],
  notes: [],
})

export function planNews(inp: NewsPlanInput): NewsPlan {
  const { params: p, timing: t } = inp
  const warnings: string[] = [...t.warnings]
  const hookLine = line(HOOK_LINE, inp.hook.text)
  const bodyLine = inp.body ? line(BODY_LINE, inp.body.text) : null
  const spec: ScriptSpec = {
    v: 1,
    title: inp.job.name,
    source: 'text',
    scenes: [scene('hook', 0, 'Hook', [hookLine]), scene('body', 1, 'Thân', bodyLine ? [bodyLine] : []), ...(t.cta ? [scene('cta', 2, 'CTA', [])] : [])],
    lint: [],
    interpreted: false,
    hash: createHash('sha1').update(`${inp.hook.text}|${inp.body?.text ?? ''}|${p.cta.text ?? ''}`).digest('hex').slice(0, 12),
  }
  const media = [...inp.media, inp.hook.entry, ...(inp.body ? [inp.body.entry] : []), ...(inp.music ? [inp.music.entry] : [])]
  const index: MediaIndex = { v: 1, media, ignored: [], hash: createHash('sha1').update(media.map((m) => m.id).join(',')).digest('hex').slice(0, 16) }
  const hookTake = ttsCandidate(hookLine, inp.hook.entry)
  const bodyTake = bodyLine && inp.body ? ttsCandidate(bodyLine, inp.body.entry) : null
  const takes: TakeIndex = { lines: { [HOOK_LINE]: [hookTake], ...(bodyTake ? { [BODY_LINE]: [bodyTake] } : {}) } }

  // ── lưới shot + chọn clip ──
  const grid = cutGrid(t, inp.beats, p.mood, inp.seed)
  const { assigned, warnings: w2 } = assignClips(grid, inp.clips, { seed: inp.seed, mood: p.mood, used: inp.used, hookUsed: inp.hookUsed })
  warnings.push(...w2)
  const brollOf = (sec: 'hook' | 'body' | 'cta', s0: number): EdlBroll[] =>
    assigned
      .filter((a) => a.section === sec)
      .map((a, i) => ({
        id: `${sec}.b${i + 1}`,
        src: { mediaId: a.clipId, in: a.in, out: Math.max(a.out, a.in + 0.05) },
        anchor: { at: 'scene', offset: r3(Math.max(0, a.start - s0)) },
        dur: Math.max(0.3, r3(a.dur)),
        motion: a.motion,
        ...(a.speed < 0.999 ? { speed: a.speed } : {}),
        why: a.what.slice(0, 120),
      }))

  // ── HOOK ──
  const hookTitle = inp.hook.text.length <= HOOK_TITLE_MAX
  const hookVoiceLen = Math.max(0.3, hookTake.out - hookTake.in)
  const hookGraphics: EdlGraphic[] = hookTitle
    ? [{ id: 'hook.t', graphic: { kind: 'keyword', text: inp.hook.text, reveal: 'word' }, anchor: { at: 'line', lineId: HOOK_LINE, word: 0 }, dur: r3(Math.max(1, t.hook.end - 0.05)), slot: 'top', fromScript: true }]
    : []
  const hookScene: EdlScene = {
    sceneId: 'hook',
    status: 'ok',
    aroll: [],
    vo: [{ id: 'hook.v', lineIds: [HOOK_LINE], src: { mediaId: inp.hook.entry.id, in: hookTake.in, out: hookTake.out }, why: 'Voice AI đọc hook' }],
    lengthSec: r3(t.hook.end - t.hook.start),
    subtitles: !hookTitle,
    broll: brollOf('hook', t.hook.start),
    graphics: hookGraphics,
    fx: [{ kind: 'hit', anchor: { at: 'scene', offset: 0 }, gain: 0.9 }],
    why: 'Hook: khoảnh khắc mạnh nhất + voice mở đầu',
  }

  // ── THÂN ──
  const bodyLen = t.body.end - t.body.start
  const cuts = assigned.filter((a) => a.section === 'body').map((a) => a.start)
  const bodyFx: EdlFx[] = [{ kind: 'whoosh', anchor: { at: 'scene', offset: 0 }, gain: 0.8 }]
  const bodyGraphics: EdlGraphic[] = []
  if (p.texts.on && p.texts.lines.length) {
    const sp = spreadTexts(p.texts.lines, t.body.start, t.body.end, { cuts })
    if (!sp.fits) warnings.push(sp.error ?? 'Chữ không đủ chỗ trong thân video.')
    for (const it of sp.items) {
      const offset = r3(it.start - t.body.start)
      bodyGraphics.push({ id: `body.t${it.index + 1}`, graphic: { kind: 'lowerthird', title: it.text }, anchor: { at: 'scene', offset }, dur: r3(it.end - it.start), slot: 'lower', fromScript: true })
      bodyFx.push({ kind: 'swoosh', anchor: { at: 'scene', offset }, gain: 0.5 })
    }
  }
  const bodyScene: EdlScene = {
    sceneId: 'body',
    status: 'ok',
    aroll: [],
    vo: bodyTake && inp.body ? [{ id: 'body.v', lineIds: [BODY_LINE], src: { mediaId: inp.body.entry.id, in: bodyTake.in, out: bodyTake.out }, why: 'Voice AI đọc tiếp lời thân' }] : [],
    lengthSec: r3(bodyLen),
    subtitles: Boolean(bodyTake) && p.subtitles === 'narration',
    broll: brollOf('body', t.body.start),
    graphics: bodyGraphics,
    fx: bodyFx,
    why: p.body.form === 'voice' ? 'Thân: nhạc + voice đọc tiếp' : 'Thân: nhạc theo mood, cắt theo nhịp',
  }

  // ── CTA ──
  const scenes: EdlScene[] = [hookScene, bodyScene]
  if (t.cta) {
    const ctaLen = t.cta.end - t.cta.start
    const hard = p.cta.sfx === 'boom' || p.cta.sfx === 'cine-hit' || p.cta.sfx === 'bass-drop'
    const fx: EdlFx[] = [
      ...(bodyLen >= 4 ? [{ kind: (bodyLen >= 7 ? 'riser' : 'riser-short') as EdlFx['kind'], anchor: { at: 'scene' as const, offset: 0 } }] : []),
      { kind: p.cta.sfx, anchor: { at: 'scene', offset: 0 }, gain: 1.1 },
      { kind: 'flash', anchor: { at: 'scene', offset: 0 } },
      ...(hard ? [{ kind: 'shake' as const, anchor: { at: 'scene' as const, offset: 0 }, dur: 0.35 }] : []),
    ]
    scenes.push({
      sceneId: 'cta',
      status: 'ok',
      aroll: [],
      vo: [],
      lengthSec: r3(ctaLen),
      broll: brollOf('cta', t.cta.start),
      graphics: p.cta.text?.trim() ? [{ id: 'cta.t', graphic: { kind: 'cta', text: p.cta.text.trim() }, anchor: { at: 'scene', offset: 0.08 }, dur: r3(Math.max(1, ctaLen - 0.08)), slot: 'middle', fromScript: true }] : [],
      fx,
      why: 'CTA: câu chốt + SFX chốt hạ',
    })
  }

  // ── nhạc: thấp dưới hook, đầy ở thân, dâng ở CTA ──
  let music: Edl['music']
  if (inp.music) {
    const voiceBody = Boolean(bodyTake)
    const hookVoiceEnd = t.hook.start + hookVoiceLen
    const keys = [
      { at: 0, gain: 0.45 },
      { at: r3(hookVoiceEnd), gain: 0.45 },
      { at: r3(Math.min(t.hook.end + 0.25, hookVoiceEnd + 0.6)), gain: 1 },
      ...(t.cta ? [{ at: r3(Math.max(0, t.cta.start - 0.05)), gain: 1 }, { at: r3(t.cta.start), gain: 1.2 }] : []),
    ]
    music = {
      mediaId: inp.music.entry.id,
      gain: 1,
      duck: true,
      segments: inp.music.window.segments,
      volume: voiceBody ? 0.34 : 0.62,
      keys,
      fadeInSec: inp.music.window.fadeInSec,
      fadeOutSec: inp.music.window.endsNaturally ? 0.05 : Math.max(0.3, inp.music.window.fadeOutSec),
    }
  } else warnings.push('Không có nhạc cho mood này — video chỉ có voice + SFX.')

  const grade: Grade = { look: LOOK[p.mood].look, amount: LOOK[p.mood].amount, autoBalance: true, matchRef: false }
  const edl: Edl = {
    v: 1,
    by: 'template',
    template: { id: 'news', jobId: inp.jobId, variant: inp.variant, seed: inp.seed },
    scriptHash: spec.hash,
    indexHash: index.hash,
    aspect: inp.job.aspect,
    scenes,
    subtitles: { on: !hookTitle || bodyScene.subtitles === true, mode: 'karaoke' },
    ...(music ? { music } : {}),
    grade,
    notes: [`Mẫu nhanh · Thời sự · bản ${inp.variant}`, `Mood ${p.mood}`],
  }
  return { spec, index, takes, edl, assigned, warnings }
}
