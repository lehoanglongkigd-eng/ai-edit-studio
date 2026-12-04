/**
 * PLANNER «THỜI SỰ» (hàm thuần, không I/O): từ source đã hiểu + voice + nhạc đã chọn → ScriptSpec + MediaIndex +
 * TakeIndex + EDL, rồi `finishEdit` (trình dựng tất định, QA, báo cáo, «Sửa bằng lời») làm nốt phần còn lại.
 *
 *   HOOK  — khoảnh khắc mạnh nhất, voice AI đọc lời mở đầu, tiếng mở màn (Claude chọn), nhạc thấp;
 *           kiểu «Hóng biến»: khung tít nhãn đỏ + hộp trắng chữ đỏ · kiểu «Bản tin»: tít chạy theo từng chữ
 *   THÂN  — dạng "chỉ nhạc": B-roll cắt theo nhịp (quay chậm nếu mood cho phép), chữ rải đều, nhạc đầy;
 *           dạng "nhạc + voice": voice đọc tiếp + phụ đề;
 *           dạng "giọng của mẫu": các đoạn lời thật Claude chọn làm A-roll (giữ tiếng gốc), phụ đề hiện từng chữ,
 *           chữ tóm ý từng đoạn, nhạc nền nhỏ dưới lời
 *   CTA   — tiếng dâng (riser) kết đúng điểm vào CTA → SFX chốt hạ + loé sáng + rung, chữ CTA mạnh, nhạc dâng
 */
import { createHash } from 'node:crypto'
import type { Edl, EdlAroll, EdlBroll, EdlFx, EdlGraphic, EdlScene, FxKind, Grade, Graphic } from '@shared/brain/edl'
import type { MediaEntry, MediaIndex, TakeCandidate, TakeIndex } from '@shared/brain/media-index'
import type { ScriptSpec, SpecLine, SpecScene } from '@shared/brain/script-spec'
import type { MusicMood, MusicWindow } from '@shared/music-mood'
import type { NewsParams, TemplateJob } from '@shared/templates/job'
import { spreadTexts } from '@shared/templates/spread'
import type { SectionTiming } from '@shared/templates/timing'
import { ttsCandidate } from '../../brain/voice/tts-stage'
import type { SpeechSeg } from '../editor'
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

/** khung tít kiểu «Hóng biến» (đã đủ chữ: tít người dùng / Claude viết / lời hook) */
export interface PlannedCard {
  kicker?: string
  headline: string
  slot: 'lower' | 'top'
}

export interface PlannedSpeech {
  segments: SpeechSeg[]
  /** media entry các clip có lời (role host + transcript) — thay entry cùng id trong `media` */
  media: MediaEntry[]
}

export interface NewsPlanInput {
  job: TemplateJob
  params: NewsParams
  /** mood đã chốt (người dùng chọn hoặc Claude chọn theo hook) */
  mood: MusicMood
  /** kiểu «Hóng biến» */
  card?: PlannedCard | null
  /** tiếng mở màn hook (mặc định hit) */
  hookSfx?: FxKind
  /** thân «giọng của mẫu» */
  speech?: PlannedSpeech | null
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
  const { params: p, timing: t, mood } = inp
  const gossip = p.look === 'gossip'
  const warnings: string[] = [...t.warnings]
  const hookLine = line(HOOK_LINE, inp.hook.text)
  const bodyLine = inp.body ? line(BODY_LINE, inp.body.text) : null
  const segs = inp.speech?.segments ?? []
  const speechLines: SpecLine[] = segs.map((sg, i) => ({ ...line(`body.s${i + 1}`, sg.text || '…'), delivery: 'host' }))
  const bodyLines = bodyLine ? [bodyLine] : speechLines
  const spec: ScriptSpec = {
    v: 1,
    title: inp.job.name,
    source: 'text',
    scenes: [scene('hook', 0, 'Hook', [hookLine]), scene('body', 1, 'Thân', bodyLines), ...(t.cta ? [scene('cta', 2, 'CTA', [])] : [])],
    lint: [],
    interpreted: false,
    hash: createHash('sha1')
      .update(`${inp.hook.text}|${inp.body?.text ?? ''}|${segs.map((x) => `${x.clipId}@${x.in}-${x.out}`).join(',')}|${p.cta.text ?? ''}`)
      .digest('hex')
      .slice(0, 12),
  }
  // clip có lời dùng làm A-roll → thay bằng entry role host + transcript (giữ tiếng, nhạc tự nhỏ khi có lời, né mặt)
  const hostById = new Map((inp.speech?.media ?? []).map((m) => [m.id, m]))
  const clipMedia = inp.media.map((m) => hostById.get(m.id) ?? m)
  const media = [...clipMedia, inp.hook.entry, ...(inp.body ? [inp.body.entry] : []), ...(inp.music ? [inp.music.entry] : [])]
  const index: MediaIndex = { v: 1, media, ignored: [], hash: createHash('sha1').update(media.map((m) => m.id).join(',')).digest('hex').slice(0, 16) }
  const hookTake = ttsCandidate(hookLine, inp.hook.entry)
  const bodyTake = bodyLine && inp.body ? ttsCandidate(bodyLine, inp.body.entry) : null
  const hostTakes: Record<string, TakeCandidate[]> = {}
  segs.forEach((sg, i) => {
    const id = speechLines[i].id
    hostTakes[id] = [
      { takeId: `${sg.clipId}@${sg.in.toFixed(2)}`, mediaId: sg.clipId, kind: 'host', in: sg.in, out: sg.out, lineIds: [id], heard: sg.text, coverage: 1, fluency: 1, complete: true, attempt: 1, attempts: 1, score: 1, flags: ['template-pick'] },
    ]
  })
  const takes: TakeIndex = { lines: { [HOOK_LINE]: [hookTake], ...(bodyTake ? { [BODY_LINE]: [bodyTake] } : {}), ...hostTakes } }

  // ── lưới shot + chọn clip (thân «giọng của mẫu» không cần B-roll; hook tránh cảnh đã làm A-roll) ──
  const grid0 = cutGrid(t, inp.beats, mood, inp.seed)
  const grid = segs.length ? grid0.filter((g) => g.section !== 'body') : grid0
  const avoid = new Map<string, { from: number; to: number }[]>()
  for (const sg of segs) avoid.set(sg.clipId, [...(avoid.get(sg.clipId) ?? []), { from: sg.in, to: sg.out }])
  const { assigned, warnings: w2 } = assignClips(grid, inp.clips, { seed: inp.seed, mood, used: inp.used, hookUsed: inp.hookUsed, avoid })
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
  const hookVoiceLen = Math.max(0.3, hookTake.out - hookTake.in)
  const card = gossip ? inp.card : null
  const hookTitle = !card && inp.hook.text.length <= HOOK_TITLE_MAX
  const hookDur = r3(Math.max(1, t.hook.end - 0.05))
  const hookGraphics: EdlGraphic[] = card
    ? [{ id: 'hook.card', graphic: { kind: 'newscard', ...(card.kicker?.trim() ? { kicker: card.kicker.trim() } : {}), headline: card.headline }, anchor: { at: 'scene', offset: 0 }, dur: hookDur, slot: card.slot, fromScript: true }]
    : hookTitle
      ? [{ id: 'hook.t', graphic: { kind: 'keyword', text: inp.hook.text, reveal: 'word' }, anchor: { at: 'line', lineId: HOOK_LINE, word: 0 }, dur: hookDur, slot: 'top', fromScript: true }]
      : []
  const hookScene: EdlScene = {
    sceneId: 'hook',
    status: 'ok',
    aroll: [],
    vo: [{ id: 'hook.v', lineIds: [HOOK_LINE], src: { mediaId: inp.hook.entry.id, in: hookTake.in, out: hookTake.out }, why: 'Voice AI đọc hook' }],
    lengthSec: r3(t.hook.end - t.hook.start),
    // khung tít / tít chạy chữ đã nói lời hook → không thêm phụ đề
    subtitles: !card && !hookTitle,
    broll: brollOf('hook', t.hook.start),
    graphics: hookGraphics,
    fx: [{ kind: inp.hookSfx ?? 'hit', anchor: { at: 'scene', offset: 0 }, gain: 0.9 }],
    why: card ? 'Hook: khoảnh khắc mạnh nhất + voice mở đầu + khung tít' : 'Hook: khoảnh khắc mạnh nhất + voice mở đầu',
  }

  // ── THÂN ──
  const bodyLen = t.body.end - t.body.start
  const bodyFx: EdlFx[] = [{ kind: 'whoosh', anchor: { at: 'scene', offset: 0 }, gain: segs.length ? 0.6 : 0.8 }]
  const bodyGraphics: EdlGraphic[] = []
  const textGraphic = (text: string): Graphic => (gossip ? { kind: 'punch', line1: text } : { kind: 'lowerthird', title: text })
  // chữ tóm ý từng đoạn lời (Claude viết) — neo đầu đoạn, ô trên
  segs.forEach((sg, i) => {
    if (!sg.caption?.line1) return
    bodyGraphics.push({
      id: `body.c${i + 1}`,
      graphic: { kind: 'punch', line1: sg.caption.line1, ...(sg.caption.line2 ? { line2: sg.caption.line2 } : {}) },
      anchor: { at: 'line', lineId: speechLines[i].id, word: 0 },
      dur: r3(Math.min(6, Math.max(1.2, sg.out - sg.in))),
      slot: 'top',
      fromScript: true,
    })
  })
  const cuts = segs.length ? [] : assigned.filter((a) => a.section === 'body').map((a) => a.start)
  if (p.texts.on && p.texts.lines.length) {
    const sp = spreadTexts(p.texts.lines, t.body.start, t.body.end, { cuts })
    if (!sp.fits) warnings.push(sp.error ?? 'Chữ không đủ chỗ trong thân video.')
    for (const it of sp.items) {
      const offset = r3(it.start - t.body.start)
      bodyGraphics.push({ id: `body.t${it.index + 1}`, graphic: textGraphic(it.text), anchor: { at: 'scene', offset }, dur: r3(it.end - it.start), slot: gossip ? 'top' : 'lower', fromScript: true })
      bodyFx.push({ kind: 'swoosh', anchor: { at: 'scene', offset }, gain: 0.5 })
    }
  }
  const aroll: EdlAroll[] = segs.map((sg, i) => ({ id: `body.a${i + 1}`, lineIds: [speechLines[i].id], src: { mediaId: sg.clipId, in: sg.in, out: sg.out }, ...(sg.gain && Math.abs(sg.gain - 1) > 0.03 ? { gain: sg.gain } : {}), ...(sg.why ? { why: sg.why.slice(0, 120) } : {}) }))
  const bodyScene: EdlScene = {
    sceneId: 'body',
    status: 'ok',
    aroll,
    vo: bodyTake && inp.body ? [{ id: 'body.v', lineIds: [BODY_LINE], src: { mediaId: inp.body.entry.id, in: bodyTake.in, out: bodyTake.out }, why: 'Voice AI đọc tiếp lời thân' }] : [],
    lengthSec: r3(bodyLen),
    subtitles: (Boolean(bodyTake) || segs.length > 0) && p.subtitles === 'narration',
    broll: segs.length ? [] : brollOf('body', t.body.start),
    graphics: bodyGraphics,
    fx: bodyFx,
    why: segs.length ? 'Thân: giọng của mẫu — các đoạn lời Claude chọn' : p.body.form === 'voice' ? 'Thân: nhạc + voice đọc tiếp' : 'Thân: nhạc theo mood, cắt theo nhịp',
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
    const ctaText = p.cta.text?.trim()
    scenes.push({
      sceneId: 'cta',
      status: 'ok',
      aroll: [],
      vo: [],
      lengthSec: r3(ctaLen),
      broll: brollOf('cta', t.cta.start),
      graphics: ctaText ? [{ id: 'cta.t', graphic: gossip ? { kind: 'punch', line1: ctaText } : { kind: 'cta', text: ctaText }, anchor: { at: 'scene', offset: 0.08 }, dur: r3(Math.max(1, ctaLen - 0.08)), slot: 'middle', fromScript: true }] : [],
      fx,
      why: 'CTA: câu chốt + SFX chốt hạ',
    })
  }

  // ── nhạc: thấp dưới hook, đầy ở thân (thân có lời mẫu: nền nhỏ dưới lời), dâng ở CTA ──
  let music: Edl['music']
  if (inp.music) {
    const voiceBody = Boolean(bodyTake)
    const speechBody = segs.length > 0
    const hookVoiceEnd = t.hook.start + hookVoiceLen
    const bodyGain = speechBody ? 0.5 : 1
    const keys = [
      { at: 0, gain: 0.45 },
      { at: r3(hookVoiceEnd), gain: 0.45 },
      { at: r3(Math.min(t.hook.end + 0.25, hookVoiceEnd + 0.6)), gain: bodyGain },
      ...(t.cta ? [{ at: r3(Math.max(0, t.cta.start - 0.05)), gain: bodyGain }, { at: r3(t.cta.start), gain: speechBody ? 1.6 : 1.2 }] : []),
    ]
    music = {
      mediaId: inp.music.entry.id,
      gain: 1,
      duck: true,
      segments: inp.music.window.segments,
      volume: voiceBody ? 0.34 : speechBody ? 0.4 : 0.62,
      keys,
      fadeInSec: inp.music.window.fadeInSec,
      fadeOutSec: inp.music.window.endsNaturally ? 0.05 : Math.max(0.3, inp.music.window.fadeOutSec),
    }
  } else warnings.push('Không có nhạc cho mood này — video chỉ có voice + SFX.')

  const grade: Grade = { look: LOOK[mood].look, amount: LOOK[mood].amount, autoBalance: true, matchRef: false }
  const edl: Edl = {
    v: 1,
    by: 'template',
    template: { id: 'news', jobId: inp.jobId, variant: inp.variant, seed: inp.seed },
    scriptHash: spec.hash,
    indexHash: index.hash,
    aspect: inp.job.aspect,
    scenes,
    subtitles: { on: hookScene.subtitles === true || bodyScene.subtitles === true, mode: 'karaoke' },
    ...(music ? { music } : {}),
    grade,
    notes: [`Mẫu nhanh · Thời sự · ${gossip ? 'Hóng biến' : 'Bản tin'} · bản ${inp.variant}`, `Mood ${mood}`, ...(segs.length ? [`Giọng của mẫu: ${segs.length} đoạn lời`] : [])],
  }
  return { spec, index, takes, edl, assigned, warnings }
}
