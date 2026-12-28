/**
 * TRÌNH DỰNG TẤT ĐỊNH: EDL (bộ não quyết định) → timeline dự án.
 * Cùng EDL luôn ra cùng một timeline (trừ id ngẫu nhiên). Không gọi AI, không đọc file.
 *
 * Luật cứng:
 *  - A-roll cắt đúng in/out bộ não chọn (đã bám mép chữ), nối liền trên track chính.
 *  - Cảnh không có lời host (not_shot) → B-roll VIDEO phủ track chính + chữ của kịch bản; KHÔNG ảnh người.
 *  - Ảnh tĩnh chỉ là ảnh sản phẩm và luôn có chuyển động (Ken Burns / zoom SP).
 *  - B-roll luôn tắt tiếng; tiếng host gắn thẻ 'voice' để nhạc tự hạ khi xuất.
 *  - Voice-over (vo[]): tiếng đặt trên track Voice, xếp nối tiếp A-roll theo thứ tự câu; B-roll phủ KÍN
 *    đoạn đó trên track chính (thiếu thì kéo dài / dùng lại B-roll khác, không để đen).
 */
import { subtitleAnchorY } from '@shared/aspect'
import { commonSafe, subtitleSafeBottom, subtitleSafeY } from '@shared/safe-zones'
import { applyLook, COLOR_LOOKS, NEUTRAL_COLOR } from '@shared/color'
import { faceOnCanvas, pickTextY, textBlockHeight } from '@shared/eye'
import { buildGraphic, type GraphicContext } from '@shared/brain/graphics'
import { ENDS_AT_ANCHOR, isSoundFx, PASSES_ANCHOR, SOFT_SFX, soundKey, type Anchor, type Edl, type EdlAroll, type EdlBroll, type EdlGraphic, type EdlMusic, type EdlScene, type EdlVo, type Grade, type Graphic } from '@shared/brain/edl'
import type { IndexWord, MediaEntry, MediaIndex, Shot } from '@shared/brain/media-index'
import type { QaProblem } from '@shared/brain/report'
import type { ScriptSpec, SpecLine } from '@shared/brain/script-spec'
import { brandTextStyle, type BrandKit } from '@shared/library'
import {
  SCHEMA_VERSION,
  type Asset,
  type AssetEye,
  type AudioClip,
  type ColorAdjust,
  type EffectClip,
  type ImageClip,
  type KenBurns,
  type Project,
  type TextClip,
  type Track,
  type VideoClip,
  type TransitionType,
} from '@shared/schema/project'
import type { EditingStyle } from '@shared/schema/style'
import { applyCorrections } from '@shared/styles/lessons'
import { balanceLines, chunkNarration, timeChunks, type TimedWord } from '@shared/subtitles'
import { sec } from '@shared/time'
import { assetFromProbe, createAudioClip, createEffectClip, createImageClip, createProject, createTextClip, createTrack, createVideoClip } from '@shared/timeline/factory'
import { clipEnd, cloneDeep, setProjectGrade } from '@shared/timeline/ops'
import { applyPunchIns, closeSmallGaps, musicLoop, steadyChunks } from '../../ai/director'
import { textSimilarity } from '../index/asr-guard'
import { evenOut, type SoundShape } from '../../media/sound-shape'

export interface CompileInput {
  edl: Edl
  spec: ScriptSpec
  index: MediaIndex
  style: EditingStyle
  brand?: BrandKit | null
  runId: string
  projectName: string
  /** asset SFX đã tạo sẵn (id SFX → asset) cho fx âm thanh (whoosh, pop, riser, cine-hit…) */
  sfx?: Map<string, Asset>
  /** (0.17) hình dạng từng file tiếng (theo đường dẫn) để đặt đúng chỗ và cân độ to; không có = theo mốc quen của từng loại */
  sfxShape?: Map<string, SoundShape>
  startedAt?: string
}

export interface LineSpan {
  lineId: string
  sceneId: string
  start: number
  end: number
  words: TimedWord[]
}

export interface SceneSpan {
  sceneId: string
  start: number
  end: number
  /** hết phần lời (A-roll + voice-over) (µs) */
  arollEnd: number
  /** các đoạn lời theo thứ tự: A-roll (hình host) hoặc voice-over (cần B-roll phủ) */
  segs: { kind: 'aroll' | 'vo'; start: number; end: number }[]
}

export interface CompileResult {
  project: Project
  problems: QaProblem[]
  scenes: SceneSpan[]
  lines: LineSpan[]
  /** clip A-roll → câu + nguồn (cho QA/báo cáo) */
  aroll: { clipId: string; sceneId: string; item: EdlAroll; start: number; end: number }[]
  /** clip voice-over → câu + nguồn */
  vo: { clipId: string; sceneId: string; item: EdlVo; start: number; end: number }[]
}

const us = (s: number): number => Math.round(s * 1e6)
const SCENE_FILL_MIN = 2
const SCENE_FILL_MAX = 8

const SUB_REST = 0.45
/** (0.17) hộp tít tắt giữa cụm phụ đề thì hiện phần còn lại của cụm, không thì hình trống chữ cả giây (hàm thuần) */
export function afterTitle(ch: { start: number; end: number; text: string }, from: number, heard: TimedWord[]): { start: number; end: number; text: string } | null {
  if (ch.start >= from - us(0.05)) return ch
  const text = ch.text.split(/\s+/).filter(Boolean)
  const words = heard.filter((w) => w.start >= ch.start - 50_000 && w.start < ch.end)
  const starts = words.length === text.length ? words.map((w) => w.start) : text.map((_, i) => ch.start + ((ch.end - ch.start) * i) / text.length)
  const k = starts.findIndex((t) => t >= from - us(0.05))
  return k < 1 || ch.end - starts[k] < us(SUB_REST) ? null : { start: Math.round(starts[k]), end: ch.end, text: text.slice(k).join(' ') }
}

/** Tách khoảng thời gian một clip A-roll ra từng câu theo số từ (xấp xỉ khi một đoạn nói nhiều câu) */
export function splitLines(lineIds: string[], lineText: (id: string) => string, start: number, end: number, words: TimedWord[]): { lineId: string; start: number; end: number; words: TimedWord[] }[] {
  if (lineIds.length <= 1) return lineIds.map((lineId) => ({ lineId, start, end, words }))
  const n = lineIds.map((id) => Math.max(1, lineText(id).split(/\s+/).filter(Boolean).length))
  const total = n.reduce((a, b) => a + b, 0)
  const out: { lineId: string; start: number; end: number; words: TimedWord[] }[] = []
  if (words.length >= lineIds.length) {
    let k = 0
    lineIds.forEach((lineId, i) => {
      const take = i === lineIds.length - 1 ? words.length - k : Math.max(1, Math.round((words.length * n[i]) / total))
      const ws = words.slice(k, k + take)
      k += take
      const s = i === 0 ? start : ws[0]?.start ?? out[i - 1].end
      out.push({ lineId, start: s, end: ws[ws.length - 1]?.end ?? s, words: ws })
    })
    out.forEach((o, i) => {
      if (i + 1 < out.length) o.end = Math.max(o.end, out[i + 1].start)
      else o.end = end
    })
    return out
  }
  let a = start
  lineIds.forEach((lineId, i) => {
    const b = i === lineIds.length - 1 ? end : a + Math.round(((end - start) * n[i]) / total)
    out.push({ lineId, start: a, end: b, words: words.filter((w) => w.start >= a && w.start < b) })
    a = b
  })
  return out
}

/** Từ (đã lọc slate/bịa) của file trong khoảng [a, b] giây nguồn */
export function wordsIn(m: MediaEntry | undefined, a: number, b: number): IndexWord[] {
  if (!m?.transcript) return []
  const out: IndexWord[] = []
  for (const c of m.transcript) {
    if (c.flags.includes('slate') || c.flags.includes('hallucination')) continue
    if (c.out < a - 0.05 || c.in > b + 0.05) continue
    for (const w of c.words) if (w.s >= a - 0.05 && w.e <= b + 0.08) out.push(w)
  }
  return out.sort((x, y) => x.s - y.s)
}

/** Ken Burns theo kiểu chuyển động EDL */
export function motionKenBurns(motion: EdlBroll['motion'], flip: boolean, focus?: { x: number; y: number }): KenBurns | undefined {
  const fx = focus?.x ?? 0.5
  const fy = focus?.y ?? 0.5
  switch (motion) {
    case 'push-in':
      return { fromScale: 1, toScale: 1.1, fromX: 0.5, fromY: 0.5, toX: fx, toY: fy }
    case 'zoom-product':
      return { fromScale: 1, toScale: 1.25, fromX: 0.5, fromY: 0.5, toX: fx, toY: fy }
    case 'kenburns':
      return flip
        ? { fromScale: 1.04, toScale: 1.14, fromX: 0.46, fromY: 0.5, toX: 0.54, toY: 0.48 }
        : { fromScale: 1.14, toScale: 1.04, fromX: 0.54, fromY: 0.48, toX: 0.46, toY: 0.5 }
    default:
      return undefined
  }
}

/** Màu toàn bài từ EDL (bộ lọc + chỉnh nhanh; tự cân/khớp mẫu chạy ở pipeline vì cần đọc khung hình) */
export function gradeColor(g: Grade | undefined): ColorAdjust | null {
  if (!g) return null
  const look = g.look ? COLOR_LOOKS.find((l) => l.id === g.look) : undefined
  const base: ColorAdjust = look ? applyLook(look, g.amount) : { ...NEUTRAL_COLOR }
  const a = g.adjust
  if (a) {
    if (a.brightness != null) base.brightness = Math.max(-1, Math.min(1, base.brightness + a.brightness))
    if (a.contrast != null) base.contrast = Math.max(0, Math.min(3, base.contrast * a.contrast))
    if (a.saturation != null) base.saturation = Math.max(0, Math.min(3, base.saturation * a.saturation))
    if (a.temperature != null) base.temperature = Math.max(-1, Math.min(1, (base.temperature ?? 0) + a.temperature))
  }
  return base
}

/** Ô mặc định cho từng loại đồ hoạ khi bộ não để 'auto' */
const defaultSlot = (g: Graphic): GraphicContext['slot'] => (g.kind === 'headline' || g.kind === 'punch' ? 'top' : g.kind === 'endcard' || g.kind === 'countdown' ? 'middle' : 'lower')

/** Ô đồ hoạ có trùng dải mặt người không */
const slotHitsFace = (slot: GraphicContext['slot'], band: Shot['faceBand']): boolean =>
  band != null && ((slot === 'top' && band === 'top') || (slot === 'middle' && band === 'middle') || ((slot === 'lower' || slot === 'low') && band === 'bottom'))

function eyeOf(m: MediaEntry): AssetEye | undefined {
  if (!m.eyeRole) return undefined
  const people = m.shots?.some((s) => s.people) ?? false
  return {
    v: 1,
    role: m.eyeRole as AssetEye['role'],
    face: m.faceBox ? 0.9 : 0,
    ...(m.faceBox ? { faceBox: m.faceBox } : {}),
    people: people || m.faceBox ? 0.9 : 0,
    text: m.eyeText ?? [],
    labels: [],
    native: true,
  }
}

export function compileEdl(input: CompileInput): CompileResult {
  const { edl, spec, index, style } = input
  const runId = input.runId
  const problems: QaProblem[] = []
  const ar = edl.aspect
  const project = createProject({ name: input.projectName, aspectRatio: ar })
  project.tracks = []
  const W = project.settings.width
  const H = project.settings.height
  const media = new Map(index.media.map((m) => [m.id, m]))
  const lineById = new Map<string, SpecLine>(spec.scenes.flatMap((s) => s.lines.map((l) => [l.id, l] as const)))
  const lineText = (id: string): string => lineById.get(id)?.text ?? ''

  // ── asset (tạo khi dùng tới) ──
  const assets = new Map<string, Asset>()
  const assetMedia = new Map<string, string>()
  const assetOf = (mediaId: string): Asset | null => {
    const hit = assets.get(mediaId)
    if (hit) return hit
    const m = media.get(mediaId)
    if (!m) return null
    const a = assetFromProbe(
      m.path,
      m.kind,
      { ...(m.durationSec != null ? { duration: us(m.durationSec) } : {}), ...(m.width ? { width: m.width } : {}), ...(m.height ? { height: m.height } : {}), ...(m.codec ? { codec: m.codec } : {}), hasAudio: m.hasAudio, hasVideo: m.kind !== 'audio' },
      { type: 'local' },
      { tags: [m.role, ...(m.role === 'host' || m.role === 'voice' ? ['voice'] : []), ...(m.tts ? ['tts'] : [])], ...(m.description ? { description: m.description } : {}) },
    )
    const eye = eyeOf(m)
    if (eye) a.eye = eye
    assets.set(mediaId, a)
    assetMedia.set(a.id, mediaId)
    project.assets.push(a)
    return a
  }
  const srcLen = (mediaId: string): number | undefined => media.get(mediaId)?.durationSec

  const main = createTrack('video', 'main')
  const overlay = createTrack('video', 'overlay', 'B-roll (bộ não)')
  const gfxTrack = createTrack('text', 'title', 'Đồ hoạ chữ')
  const subTrack = createTrack('text', 'subtitle')
  const fxTrack = createTrack('effect', 'effect', 'Hiệu ứng nhấn')
  const voiceTrack = createTrack('audio', 'voice', 'Voice (thuyết minh)')
  const sfxTrack = createTrack('audio', 'sfx')
  const musicTrack = createTrack('audio', 'music')

  const sceneSpans: SceneSpan[] = []
  const lineSpans: LineSpan[] = []
  const arollOut: CompileResult['aroll'] = []
  const voOut: CompileResult['vo'] = []
  const arollClips: VideoClip[] = []
  const lineOrder = new Map(spec.scenes.flatMap((s) => s.lines).map((l, i) => [l.id, i] as const))
  const firstLine = (ids: string[]): number => Math.min(Number.MAX_SAFE_INTEGER, ...ids.map((id) => lineOrder.get(id) ?? Number.MAX_SAFE_INTEGER))
  const explicitZoom = new Set<string>()
  let kbFlip = false
  let t = 0

  // ───────── 1. Lời (A-roll + voice-over) theo thứ tự câu & khung thời gian từng cảnh ─────────
  for (const sc of edl.scenes) {
    const S = t
    const segs: SceneSpan['segs'] = []
    const vos = sc.vo ?? []
    const items = [...sc.aroll.map((a, k) => ({ a, v: null as EdlVo | null, k })), ...vos.map((v, k) => ({ a: null as EdlAroll | null, v, k: k + sc.aroll.length }))].sort(
      (x, y) => firstLine((x.a ?? x.v)!.lineIds) - firstLine((y.a ?? y.v)!.lineIds) || x.k - y.k,
    )
    for (const it of items) {
      const src = (it.a ?? it.v)!.src
      const id = (it.a ?? it.v)!.id
      const m = media.get(src.mediaId)
      const asset = assetOf(src.mediaId)
      const what = it.a ? 'A-roll' : 'Voice'
      if (!m || !asset) {
        problems.push({ severity: 'block', code: 'missing-media', sceneId: sc.sceneId, message: `${what} ${id}: không có media ${src.mediaId}` })
        continue
      }
      const len = srcLen(src.mediaId)
      const sIn = Math.max(0, src.in)
      const sOut = len != null ? Math.min(len, src.out) : src.out
      if (len != null && src.out > len + 0.05)
        problems.push({ severity: 'warn', code: 'src-range', sceneId: sc.sceneId, message: `${what} ${id}: out ${src.out.toFixed(2)}s vượt độ dài file ${m.name} (${len.toFixed(2)}s) — đã cắt bớt` })
      if (sOut - sIn < 0.2) {
        problems.push({ severity: 'warn', code: 'aroll-too-short', sceneId: sc.sceneId, message: `${what} ${id} quá ngắn (${(sOut - sIn).toFixed(2)}s) — bỏ qua` })
        continue
      }
      const dur = us(sOut - sIn)
      const words: TimedWord[] = wordsIn(m, sIn, sOut).map((w) => ({ text: w.t, start: t + us(w.s - sIn), end: t + us(w.e - sIn) }))
      if (it.a) {
        const a = it.a
        if (m.kind !== 'video') {
          problems.push({ severity: 'block', code: 'aroll-no-picture', sceneId: sc.sceneId, message: `A-roll ${a.id}: ${m.name} là file âm thanh — câu này phải là voice-over (vo) có B-roll phủ` })
          continue
        }
        const clip = createVideoClip(asset, t, {
          sourceIn: us(sIn),
          duration: dur,
          sceneId: sc.sceneId,
          volume: Math.min(4, style.audio.voiceVolume * (a.gain ?? 1)),
          name: `Host · ${a.lineIds.join(', ') || sc.sceneId}`,
          ai: { generated: true, runId, reason: (a.why ? `A-roll: ${a.why}` : `A-roll: câu ${a.lineIds.join(', ')}`).slice(0, 200) },
        })
        if (a.zoom && a.zoom > 1.001) {
          clip.transform = { ...clip.transform, scale: Math.round(a.zoom * 1000) / 1000, y: Math.round((0.5 + (a.zoom - 1) / 4) * 1000) / 1000 }
          explicitZoom.add(clip.id)
        }
        arollClips.push(clip)
        for (const ls of splitLines(a.lineIds, lineText, t, t + dur, words)) lineSpans.push({ ...ls, sceneId: sc.sceneId })
        arollOut.push({ clipId: clip.id, sceneId: sc.sceneId, item: a, start: t, end: t + dur })
        segs.push({ kind: 'aroll', start: t, end: t + dur })
      } else {
        const v = it.v!
        if (!m.hasAudio) {
          problems.push({ severity: 'block', code: 'missing-media', sceneId: sc.sceneId, message: `Voice ${v.id}: ${m.name} không có tiếng` })
          continue
        }
        const clip = createAudioClip(asset, t, {
          sourceIn: us(sIn),
          duration: dur,
          sceneId: sc.sceneId,
          volume: style.audio.voiceVolume,
          name: `${m.tts ? 'Voice AI' : 'Voice'} · ${v.lineIds.join(', ') || sc.sceneId}`,
          ai: { generated: true, runId, reason: (v.why ? `Voice: ${v.why}` : `Voice: câu ${v.lineIds.join(', ')}`).slice(0, 200) },
        })
        voiceTrack.clips.push(clip)
        for (const ls of splitLines(v.lineIds, lineText, t, t + dur, words)) lineSpans.push({ ...ls, sceneId: sc.sceneId })
        voOut.push({ clipId: clip.id, sceneId: sc.sceneId, item: v, start: t, end: t + dur })
        segs.push({ kind: 'vo', start: t, end: t + dur })
      }
      t += dur
    }
    const arollEnd = t
    const hasSpeech = segs.length > 0
    const brollSum = sc.broll.reduce((s, b) => s + b.dur, 0)
    if (sc.lengthSec) {
      // Mẫu nhanh: cảnh dài đúng lengthSec (không ngắn hơn phần lời)
      t = Math.max(arollEnd, S + us(sc.lengthSec))
    } else {
      const fill = sc.fillSec ?? (hasSpeech ? 0 : Math.max(3, Math.min(6, brollSum || 4)))
      const fillUs = fill > 0 ? us(Math.max(hasSpeech ? 0.5 : SCENE_FILL_MIN, Math.min(SCENE_FILL_MAX, fill))) : 0
      t = arollEnd + fillUs
    }
    sceneSpans.push({ sceneId: sc.sceneId, start: S, end: t, arollEnd, segs })
  }
  const total = t
  // zoom xen kẽ ở chỗ cắt nhảy (giữ zoom bộ não đặt riêng)
  const before = new Map(arollClips.map((c) => [c.id, c.transform]))
  applyPunchIns(arollClips, 1.08 + 0.08 * style.effects.kenBurnsStrength)
  for (const c of arollClips) if (explicitZoom.has(c.id)) c.transform = before.get(c.id)!
  main.clips.push(...arollClips)

  const spanOf = (sceneId: string): SceneSpan => sceneSpans.find((s) => s.sceneId === sceneId)!
  const lineSpanOf = (lineId: string): LineSpan | undefined => lineSpans.find((l) => l.lineId === lineId)

  /** Mốc timeline (µs) của một neo trong cảnh */
  const resolve = (anchor: Anchor, sc: SceneSpan): { at: number; line?: LineSpan } => {
    const clampAt = (v: number): number => Math.max(sc.start, Math.min(Math.max(sc.start, sc.end - sec(0.3)), Math.round(v)))
    if (anchor.at === 'scene') return { at: clampAt(anchor.offset >= 0 ? sc.start + us(anchor.offset) : sc.end + us(anchor.offset)) }
    const ls = lineSpanOf(anchor.lineId)
    if (!ls || ls.sceneId !== sc.sceneId) return { at: clampAt(sc.start + us(anchor.offset ?? 0)) }
    const w = anchor.word != null ? ls.words[Math.min(anchor.word, ls.words.length - 1)] : undefined
    return { at: clampAt((w ? w.start : ls.start) + us(anchor.offset ?? 0)), line: ls }
  }

  // ───────── 2. B-roll ─────────
  /** chuyển cảnh của một shot chỉ đặt ở mẩu đầu tiên */
  const entered = new Set<string>()
  const enter = (b: EdlBroll, start: number): { transitionIn?: { type: TransitionType; duration: number } } => {
    if (!b.transitionIn || b.transitionIn === 'none' || start <= 0 || entered.has(b.id)) return {}
    entered.add(b.id)
    return { transitionIn: { type: b.transitionIn, duration: sec(0.4) } }
  }
  const visualFor = (b: EdlBroll, sceneId: string, start: number, dur: number, onMain: boolean): VideoClip | ImageClip | null => {
    const m = media.get(b.src.mediaId)
    const asset = assetOf(b.src.mediaId)
    if (!m || !asset) {
      problems.push({ severity: 'warn', code: 'missing-media', sceneId, message: `B-roll ${b.id}: không có media ${b.src.mediaId}` })
      return null
    }
    const shot = m.shots?.find((s) => s.in <= b.src.in + 0.01 && s.out >= b.src.in) ?? m.shots?.[0]
    if (m.kind === 'image') {
      if (m.role === 'unknown' || shot?.people) {
        problems.push({ severity: 'block', code: 'person-still', sceneId, message: `Bỏ ảnh tĩnh có người: ${m.name}` })
        return null
      }
      kbFlip = !kbFlip
      return createImageClip(asset, start, {
        duration: dur,
        sceneId,
        kenBurns: motionKenBurns(b.motion === 'none' ? 'kenburns' : b.motion, kbFlip),
        name: `Ảnh SP · ${m.name}`,
        ...enter(b, start),
        ai: { generated: true, runId, reason: (b.why ? `B-roll: ${b.why}` : `Ảnh sản phẩm ${m.codes.join(', ')}`).slice(0, 200) },
      })
    }
    if (m.kind !== 'video') return null
    if (m.role === 'host' && !onMain) {
      problems.push({ severity: 'warn', code: 'host-as-broll', sceneId, message: `B-roll ${b.id} lấy từ file host ${m.name} (người nói bị tắt tiếng)` })
    }
    const len = m.durationSec ?? b.src.out
    const speed = b.speed && b.speed < 0.999 ? Math.max(0.25, b.speed) : 1
    const sIn = Math.max(0, Math.min(b.src.in, Math.max(0, len - 0.3)))
    const avail = Math.max(0.3, Math.min(len, Math.max(b.src.out, sIn + 0.3)) - sIn)
    // quay chậm: một giây nguồn phủ 1/speed giây timeline
    const d = Math.min(dur, us(avail / speed))
    kbFlip = !kbFlip
    return createVideoClip(asset, start, {
      sourceIn: us(sIn),
      duration: Math.max(sec(0.3), d),
      ...(speed !== 1 ? { speed } : {}),
      sceneId,
      muted: true,
      volume: 0,
      kenBurns: motionKenBurns(b.motion, kbFlip),
      name: `B-roll · ${m.name}`,
      ...enter(b, start),
      ai: { generated: true, runId, reason: (b.why ? `B-roll: ${b.why}` : `B-roll ${shot?.summary ?? ''}`).slice(0, 200) },
    })
  }

  const HOST_FIRST = sec(2)
  const allBroll = edl.scenes.flatMap((sc) => sc.broll)
  /**
   * Phủ khoảng [g0, g1] trên track chính bằng B-roll nối liền (món cuối lấy hết phần còn lại).
   * Thiếu → kéo dài clip cuối nếu được → dùng lại B-roll khác của cảnh / cả bài. Trả về µs còn hở.
   */
  const coverGap = (sceneId: string, g0: number, g1: number, items: EdlBroll[], spare: EdlBroll[]): number => {
    let at = g0
    let lastClip: VideoClip | ImageClip | null = null
    const place = (b: EdlBroll, want: number): void => {
      const clip = visualFor(b, sceneId, at, want, true)
      if (!clip) return
      main.clips.push(clip)
      lastClip = clip
      at = clipEnd(clip)
    }
    for (let k = 0; k < items.length && at < g1 - sec(0.2); k++) place(items[k], k === items.length - 1 ? g1 - at : Math.min(us(items[k].dur), g1 - at))
    const extend = (): void => {
      const c = lastClip as VideoClip | ImageClip | null
      if (!c || at >= g1 - sec(0.2)) return
      const ok = c.type === 'image' || us(srcLen(assetMedia.get(c.assetId) ?? '') ?? 0) >= c.sourceIn + (g1 - c.start) * c.speed
      if (ok) {
        c.duration = g1 - c.start
        at = g1
      }
    }
    extend()
    // dùng lại B-roll khác (khác clip vừa đặt) cho tới khi kín
    const pool = spare.filter((b) => !items.includes(b))
    for (let k = 0; k < pool.length * 2 && at < g1 - sec(0.2) && k < 24; k++) {
      place(pool[k % pool.length], g1 - at)
      extend()
    }
    return Math.max(0, g1 - at)
  }

  for (const sc of edl.scenes) {
    const span = spanOf(sc.sceneId)
    const placed: { start: number; end: number }[] = []
    const voSegs = span.segs.filter((g) => g.kind === 'vo')
    const arollSegs = span.segs.filter((g) => g.kind === 'aroll')
    const gaps: { start: number; end: number; vo: boolean; items: EdlBroll[] }[] = [
      ...voSegs.map((g) => ({ start: g.start, end: g.end, vo: true, items: [] as EdlBroll[] })),
      ...(span.end - span.arollEnd > 1000 ? [{ start: span.arollEnd, end: span.end, vo: false, items: [] as EdlBroll[] }] : []),
    ]
    // Mẫu nhanh (cảnh dài cố định, không A-roll): đoạn lời + phần lấp liền nhau là MỘT dải B-roll liên tục —
    // điểm cắt theo đúng độ dài từng B-roll (lưới nhịp), không bị cắt cưỡng bức ở mốc hết lời
    if (sc.lengthSec && !arollSegs.length && gaps.length > 1) {
      gaps.sort((x, y) => x.start - y.start)
      for (let k = gaps.length - 1; k > 0; k--) {
        if (gaps[k].start - gaps[k - 1].end > 2000) continue
        gaps[k - 1].end = Math.max(gaps[k - 1].end, gaps[k].end)
        gaps[k - 1].vo = gaps[k - 1].vo || gaps[k].vo
        gaps.splice(k, 1)
      }
    }
    const gapAt = (at: number): (typeof gaps)[number] | undefined =>
      gaps.find((g) => at >= g.start - sec(0.05) && at < g.end - sec(0.05)) ?? gaps.find((g) => g.start >= at) ?? gaps[gaps.length - 1]
    for (const b of sc.broll) {
      const { at, line } = resolve(b.anchor, span)
      const inAroll = arollSegs.find((g) => at >= g.start && at < g.end - sec(0.05))
      // neo vào câu voice / rơi vào đoạn voice / sau phần lời → B-roll lấp trên track chính
      const lineInVo = line && voSegs.some((g) => line.start >= g.start - 1000 && line.start < g.end)
      if (!inAroll || lineInVo) {
        const g = gapAt(lineInVo ? line!.start : at)
        if (g) g.items.push(b)
        continue
      }
      // phủ lên A-roll: không vượt đoạn A-roll đó, không chồng B-roll khác; 2 giây đầu video luôn thấy mặt host
      let start = Math.max(at, HOST_FIRST)
      const prev = placed.filter((p) => p.end > start).sort((x, y) => x.end - y.end).pop()
      if (prev) start = prev.end
      const seg = arollSegs.find((g) => start >= g.start && start < g.end)
      if (!seg) continue
      const end = Math.min(seg.end, start + us(b.dur))
      if (end - start < sec(0.6)) continue
      const clip = visualFor(b, sc.sceneId, start, end - start, false)
      if (!clip) continue
      if (!placed.some((p) => Math.abs(p.end - start) < 2000)) clip.transitionIn = { type: 'fade', duration: sec(0.2) }
      overlay.clips.push(clip)
      placed.push({ start, end: clipEnd(clip) })
    }
    // đoạn voice-over + phần lấp cuối cảnh: B-roll nối liền trên track chính
    const sceneSpare = [...sc.broll, ...allBroll.filter((b) => !sc.broll.includes(b))]
    for (const g of gaps) {
      const hole = { at: g.start / 1e6, gapSec: Math.round((g.end - g.start) / 1e5) / 10 }
      if (!g.items.length && !g.vo && !sceneSpare.length) {
        problems.push({ severity: sc.aroll.length || voSegs.length ? 'warn' : 'block', code: 'fill-short', sceneId: sc.sceneId, message: `Cảnh ${sc.sceneId}: thiếu ${((g.end - g.start) / 1e6).toFixed(1)}s hình lấp (B-roll không đủ)`, ...hole })
        continue
      }
      // phần lấp cuối cảnh chỉ dùng B-roll của chính nó (giữ hành vi cũ); đoạn voice bắt buộc kín → được dùng lại B-roll khác.
      // (0.17) cảnh dài cố định mà không có lời (video chỉ có nhạc và chữ) cũng phải kín hình từ đầu tới cuối
      const left = coverGap(sc.sceneId, g.start, g.end, g.items, g.vo || !g.items.length || (sc.lengthSec && !voSegs.length && !arollSegs.length) ? sceneSpare : [])
      if (left > sec(0.2))
        problems.push(
          g.vo
            ? { severity: 'block', code: 'vo-uncovered', sceneId: sc.sceneId, message: `Cảnh ${sc.sceneId}: ${(left / 1e6).toFixed(1)}s lời voice chưa có hình (thiếu B-roll / ảnh sản phẩm)`, at: hole.at, gapSec: Math.round(left / 1e5) / 10 }
            : { severity: sc.aroll.length || voSegs.length ? 'warn' : 'block', code: 'fill-short', sceneId: sc.sceneId, message: `Cảnh ${sc.sceneId}: thiếu ${(left / 1e6).toFixed(1)}s hình lấp (B-roll không đủ)`, at: hole.at, gapSec: Math.round(left / 1e5) / 10 },
        )
    }
    // chuyển cảnh vào
    if (sc.transitionIn && sc.transitionIn !== 'none' && span.start > 0) {
      const first = main.clips.find((c) => c.start === span.start)
      if (first && (first.type === 'video' || first.type === 'image')) first.transitionIn = { type: sc.transitionIn, duration: sec(0.3) }
    }
  }
  main.clips.sort((x, y) => x.start - y.start)
  overlay.clips.sort((x, y) => x.start - y.start)

  // ───────── 3. Hiệu ứng nhấn (punch-in, rung, loé, âm thanh) ─────────
  for (const sc of edl.scenes) {
    const span = spanOf(sc.sceneId)
    for (const fx of sc.fx) {
      const { at } = resolve(fx.anchor, span)
      const d = us(fx.dur ?? (fx.kind === 'punch-in' ? 1.2 : fx.kind === 'shake' ? 0.4 : 0.3))
      if (fx.kind === 'punch-in') {
        const c = main.clips.find((x): x is VideoClip => x.type === 'video' && media.get(assetMedia.get(x.assetId) ?? '')?.role === 'host' && x.start <= at && clipEnd(x) > at + sec(0.3))
        if (!c) continue
        const end = Math.min(clipEnd(c), at + d)
        // tách clip: [trước][zoom][sau]
        const parts: VideoClip[] = []
        const mk = (s: number, e: number, zoom: boolean): VideoClip => {
          const n = cloneDeep(c)
          n.id = `${c.id}_${parts.length}`
          n.start = s
          n.duration = e - s
          n.sourceIn = c.sourceIn + Math.round((s - c.start) * c.speed)
          if (zoom) n.transform = { ...n.transform, scale: Math.round(Math.max(1.15, (c.transform.scale ?? 1) + 0.12) * 1000) / 1000, y: 0.54 }
          if (s !== c.start) delete n.transitionIn
          return n
        }
        if (at - c.start >= sec(0.2)) parts.push(mk(c.start, at, false))
        parts.push(mk(parts.length ? at : c.start, end, true))
        if (clipEnd(c) - end >= sec(0.2)) parts.push(mk(end, clipEnd(c), false))
        else parts[parts.length - 1].duration = clipEnd(c) - parts[parts.length - 1].start
        main.clips.splice(main.clips.indexOf(c), 1, ...parts)
        const ar0 = arollOut.find((x) => x.clipId === c.id)
        if (ar0) ar0.clipId = parts[0].id
      } else if (fx.kind === 'shake') {
        const e = createEffectClip('shake', at, d) as EffectClip
        e.intensity = 0.6
        e.ai = { generated: true, runId, reason: 'Rung nhấn theo kịch bản' }
        fxTrack.clips.push(e)
      } else if (fx.kind === 'flash') {
        const c = [...main.clips].reverse().find((x) => (x.type === 'video' || x.type === 'image') && x.start <= at + sec(0.15) && x.start >= at - sec(0.6))
        if (c && (c.type === 'video' || c.type === 'image')) c.transitionIn = { type: 'flash', duration: sec(0.25) }
      } else if (isSoundFx(fx.kind)) {
        const a = input.sfx?.get(soundKey(fx)) ?? input.sfx?.get(fx.kind)
        if (!a) continue
        const len = a.meta.duration ?? sec(1)
        const shape = input.sfxShape?.get(a.path)
        // riser kết thúc đúng điểm neo; whoosh vào sớm 0.3s cho "vút" trùng chỗ cắt; tiếng nện đặt đúng neo
        // 0.9.3: whoosh kép / vuốt / zoom vèo đặt giữa tiếng trùng điểm cắt; pop / bubble / tap / lấp lánh nhẹ như pop
        // (0.17) mỗi bài thu to nhất ở một chỗ khác nhau → đo thật: tiếng lướt thì đỉnh trùng điểm cắt, tiếng chạm thì vừa kêu là trùng chữ
        const centered = fx.kind === 'whoosh-double' || fx.kind === 'swipe' || fx.kind === 'zoom' || fx.kind === 'page' || fx.kind === 'wind'
        const usual = fx.kind === 'whoosh' || fx.kind === 'swoosh' ? sec(0.3) : centered ? Math.round(len / 2) : 0
        const lead = ENDS_AT_ANCHOR.includes(fx.kind) ? len : shape ? us(PASSES_ANCHOR.includes(fx.kind) ? shape.peak : Math.min(0.5, shape.onset)) : usual
        // mức nhắm tới = mức các bài app tự tạo vốn có, nên bài thu trong kho được nâng hạ cho ngang chúng
        const [base0, want] = ENDS_AT_ANCHOR.includes(fx.kind) ? [0.42, -10] : SOFT_SFX.includes(fx.kind) ? [0.5, -12] : [0.7, -8]
        const base = base0 * (shape ? evenOut(shape, want) : 1)
        const most = shape ? Math.min(4, 0.95 / Math.max(0.2, shape.top)) : 1.5
        sfxTrack.clips.push(createAudioClip(a, Math.max(0, at - lead), { volume: Math.round(Math.min(most, base * (fx.gain ?? 1)) * 1000) / 1000, sceneId: sc.sceneId, ai: { generated: true, runId, reason: `SFX ${fx.kind}` } }))
      }
    }
  }
  main.clips.sort((x, y) => x.start - y.start)
  // (0.17.1) tiếng ngân dài ở câu cuối (chuông, tiếng nện) kéo cả video dài hơn hình nên đuôi video đen → tiếng cũng hết đúng lúc hết hình, nhỏ dần
  sfxTrack.clips = sfxTrack.clips.filter((c) => total - c.start >= sec(0.05))
  for (const c of sfxTrack.clips) {
    if (c.type !== 'audio' || clipEnd(c) <= total) continue
    c.duration = total - c.start
    c.fadeOut = Math.min(sec(0.35), Math.round(c.duration / 2))
  }

  // ───────── 4. Mặt người theo thời gian (để chữ né mặt) ─────────
  const assetById = new Map(project.assets.map((a) => [a.id, a]))
  const facesDuring = (t0: number, t1: number): { y0: number; y1: number }[] => {
    const out: { y0: number; y1: number }[] = []
    for (const c of [...main.clips, ...overlay.clips]) {
      if ((c.type !== 'video' && c.type !== 'image') || c.start >= t1 || clipEnd(c) <= t0) continue
      const a = assetById.get(c.assetId)
      const m = media.get(assetMedia.get(c.assetId) ?? '')
      if (a?.eye?.faceBox && a.eye.face >= 0.3 && m?.role === 'host') {
        const f = faceOnCanvas(a.eye.faceBox, a.meta.width ?? 0, a.meta.height ?? 0, W, H, c.fit, c.transform)
        if (f) out.push({ y0: f.y - f.h * 0.6, y1: f.y + f.h * 1.3 })
        continue
      }
      const src = c.type === 'video' ? c.sourceIn / 1e6 : 0
      const band = m?.shots?.find((s) => s.in <= src + 0.01 && s.out > src)?.faceBand
      if (band) out.push(band === 'top' ? { y0: 0.1, y1: 0.42 } : band === 'middle' ? { y0: 0.3, y1: 0.62 } : { y0: 0.55, y1: 0.85 })
    }
    return out
  }
  const bandAt = (at: number): Shot['faceBand'] => {
    const f = facesDuring(at, at + sec(0.5))
    if (!f.length) return null
    const cy = f.reduce((s, r) => s + (r.y0 + r.y1) / 2, 0) / f.length
    return cy < 0.4 ? 'top' : cy > 0.66 ? 'bottom' : 'middle'
  }

  // ───────── 5. Phụ đề ─────────
  // «Edit theo mẫu»: đồ hoạ (tít, giá, bộ đếm…) dùng phông học từ mẫu thay vì phông cố định
  const sampleTitle = style.sample?.texts.find((t) => t.role === 'title')?.style.fontFamily
  const sampleBody = style.sample?.texts.find((t) => t.role === 'subtitle' || t.role === 'caption')?.style.fontFamily
  const sampleFonts = sampleTitle || sampleBody ? { head: sampleTitle ?? sampleBody, body: sampleBody ?? sampleTitle } : null
  const subs = style.text.subtitles
  const brand = input.brand ?? null
  const subStyle = brand && !subs.lockStyle ? brandTextStyle(subs.style, brand, 'body') : subs.style
  const subPlaced: { start: number; end: number; y0: number; y1: number }[] = []
  const noSubs = new Set(edl.scenes.filter((s) => s.subtitles === false).map((s) => s.sceneId))
  const subsFrom = new Map(edl.scenes.flatMap((s) => (s.subtitlesFrom ? [[s.sceneId, spanOf(s.sceneId).start + us(s.subtitlesFrom)] as const] : [])))
  if (edl.subtitles.on) {
    for (const ls of lineSpans) {
      if (noSubs.has(ls.sceneId)) continue
      const script = lineText(ls.lineId)
      const heard = ls.words.map((w) => w.text).join(' ')
      // lời nói lệch kịch bản nhiều → phụ đề theo lời thật (đã sửa lỗi chính tả quen thuộc)
      const text = applyCorrections(script && (!heard || textSimilarity(script, heard) >= 0.55) ? script : heard || script, style.corrections)
      if (!text.trim()) continue
      const chunks = chunkNarration(text, subs.maxCharsPerLine, subs.maxLines, subs.wordsPerChunk)
      const timed = steadyChunks(timeChunks(chunks, ls.start, ls.end, ls.words), chunks, ls.start, ls.end)
      for (const whole of timed) {
        // (0.13) hộp tít còn trên hình → câu này đã nằm trong hộp, chưa hiện phụ đề
        const ch = afterTitle(whole, subsFrom.get(ls.sceneId) ?? 0, ls.words)
        if (!ch) continue
        const body = balanceLines(subs.style.uppercase ? ch.text.toUpperCase() : ch.text, subs.maxCharsPerLine, subs.maxLines)
        const clip: TextClip = createTextClip(body, ch.start, { kind: 'subtitle', duration: Math.max(1, ch.end - ch.start), sceneId: ls.sceneId, style: cloneDeep(subStyle), ai: { generated: true, runId } })
        const sh = textBlockHeight(body, subs.style.fontSize, subs.style.lineHeight, subs.style.maxWidth, ar)
        // «gần đáy trong vùng an toàn» (Mẫu nhanh 0.9): đáy phụ đề sát mép an toàn chung của các nền tảng
        const sy = subs.position === 'bottom' && subs.safeBottom ? subtitleSafeY(ar, sh) : subtitleAnchorY(ar, subs.position)
        const faces = facesDuring(ch.start, ch.end)
        // né mặt người nhưng không bao giờ đẩy xuống vùng tên kênh / mô tả của TikTok, Reels…
        const hi = Math.max(sy, Math.min(0.9, subtitleSafeBottom(ar) - 0.008 - sh / 2))
        clip.transform.y = faces.length ? pickTextY(sy, sh, faces, 0.015, { lo: sy - 0.04, hi }) : sy
        subPlaced.push({ start: ch.start, end: ch.end, y0: clip.transform.y - sh / 2, y1: clip.transform.y + sh / 2 })
        const wordReveal = subs.reveal === 'word'
        if (edl.subtitles.mode === 'karaoke' || wordReveal) {
          const ws = ls.words.filter((w) => w.start >= ch.start - 50_000 && w.start < ch.end)
          if (ws.length === body.split(/\s+/).filter(Boolean).length) clip.words = ws.map((w) => ({ text: w.text, start: Math.max(0, w.start - ch.start), end: Math.max(1, w.end - ch.start) }))
        }
        // (0.9.4) nói tới đâu hiện tới đó: chữ trong cụm hiện dần theo mốc từng chữ của giọng (không có mốc → rải đều)
        if (wordReveal) clip.reveal = { unit: 'word' }
        const animDur = subs.animation === 'typewriter' ? Math.min(sec(0.8), Math.round((ch.end - ch.start) * 0.4)) : subs.animation === 'pop' ? sec(0.3) : sec(0.18)
        if (wordReveal) delete clip.animationIn
        else if (subs.animation !== 'none') clip.animationIn = { type: subs.animation, duration: animDur }
        clip.animationOut = { type: 'fade', duration: sec(0.12) }
        subTrack.clips.push(clip)
      }
    }
  }

  // ───────── 6. Đồ hoạ chữ ─────────
  const gPlaced: { slot: GraphicContext['slot']; start: number; end: number; kind: string; ids: Set<string>; y0: number; y1: number }[] = []
  const boxOf = (c: TextClip): { y0: number; y1: number } => {
    const h = textBlockHeight(c.style.uppercase ? c.text.toUpperCase() : c.text, c.style.fontSize, c.style.lineHeight, c.style.maxWidth, ar)
    return { y0: c.transform.y - h / 2, y1: c.transform.y + h / 2 }
  }
  const order: GraphicContext['slot'][] = ['lower', 'top', 'middle']
  for (const sc of edl.scenes) {
    const span = spanOf(sc.sceneId)
    const items: { g: EdlGraphic; at: number; end: number }[] = sc.graphics.map((g) => {
      const { at, line } = resolve(g.anchor, span)
      // box tin tức cố định: hiện tới hết video, không cắt theo cảnh
      const limit = g.span === 'video' ? (sceneSpans[sceneSpans.length - 1]?.end ?? span.end) : span.end
      const def = g.span === 'video' ? limit - at : line ? Math.max(sec(1.5), line.end - at + sec(0.4)) : Math.max(sec(1.5), span.end - at)
      const end = Math.min(limit, at + (g.dur && g.span !== 'video' ? us(g.dur) : def))
      return { g, at, end: Math.max(end, Math.min(limit, at + sec(1))) }
    })
    items.sort((a, b) => a.at - b.at)
    for (const it of items) {
      // cùng loại (giá → giá, mã → mã…) đang hiện → món mới THAY món cũ tại chỗ, không chồng thêm ô khác
      const prev = gPlaced.filter((p) => p.kind === it.g.graphic.kind && p.start < it.at - sec(0.5) && p.end > it.at + sec(0.05))
      for (const p of prev) {
        p.end = it.at
        gfxTrack.clips = gfxTrack.clips.filter((c) => !(p.ids.has(c.id) && c.start >= it.at - sec(0.3)))
        for (const c of gfxTrack.clips) if (p.ids.has(c.id) && clipEnd(c) > it.at) c.duration = Math.max(sec(0.3), it.at - c.start)
      }
      const want = prev[0]?.slot ?? (it.g.slot === 'auto' ? defaultSlot(it.g.graphic) : it.g.slot)
      const band = bandAt(it.at)
      const free = (slot: GraphicContext['slot']): boolean => !gPlaced.some((p) => p.slot === slot && p.start < it.end - sec(0.05) && p.end > it.at + sec(0.05))
      const prefs = [want, ...order.filter((s) => s !== want)]
      let slot = prefs.find((s) => free(s) && !(it.g.slot === 'auto' && slotHitsFace(s, band))) ?? prefs.find(free)
      if (!slot) {
        // mọi ô bận: cắt ngắn đồ hoạ trước ở ô mong muốn
        slot = want
        for (const p of gPlaced) if (p.slot === slot && p.end > it.at) p.end = it.at
        for (const c of gfxTrack.clips) if ((c as TextClip & { _slot?: string })._slot === slot && clipEnd(c) > it.at) c.duration = Math.max(sec(0.3), it.at - c.start)
      }
      if (it.end - it.at < sec(0.6)) continue
      const words = (lineSpans.find((l) => it.g.anchor.at === 'line' && l.lineId === it.g.anchor.lineId)?.words ?? [])
        .filter((w) => w.start >= it.at && w.start < it.end)
        .map((w) => ({ text: w.text, start: w.start - it.at, end: Math.max(w.start - it.at + 1, w.end - it.at) }))
      const clips = buildGraphic(it.g.graphic, { start: it.at, duration: it.end - it.at, aspect: ar, slot, brand, words, sceneId: sc.sceneId, idPrefix: `${sc.sceneId}-${it.g.id}`, ...(sampleFonts ? { fonts: sampleFonts } : {}) })
      // cả cụm chữ né mặt host, phụ đề và đồ hoạ khác đang hiện (dời dọc cả cụm, giữ bố cục bên trong)
      let ext = { y0: 1, y1: 0 }
      for (const c of clips) {
        const b = boxOf(c)
        ext = { y0: Math.min(ext.y0, b.y0), y1: Math.max(ext.y1, b.y1) }
      }
      if (clips.length && it.g.slot === 'auto' && ext.y1 > ext.y0) {
        const avoid = [
          ...facesDuring(it.at, it.end),
          ...subTrack.clips.filter((c): c is TextClip => c.type === 'text' && c.start < it.end && clipEnd(c) > it.at).map(boxOf),
          ...gPlaced.filter((p) => p.start < it.end - sec(0.05) && p.end > it.at + sec(0.05)).map((p) => ({ y0: p.y0, y1: p.y1 })),
        ]
        const h = ext.y1 - ext.y0
        const c0 = (ext.y0 + ext.y1) / 2
        const delta = pickTextY(c0, h, avoid, 0.01) - c0
        if (Math.abs(delta) > 0.002) {
          for (const c of clips) c.transform.y = Math.round((c.transform.y + delta) * 1000) / 1000
          ext = { y0: ext.y0 + delta, y1: ext.y1 + delta }
        }
      }
      for (const c of clips) {
        c.ai = { generated: true, runId, reason: it.g.fromScript ? 'Chữ theo cột "Text trên màn hình" của kịch bản' : 'Chữ bộ não thêm để nhấn ý' }
        ;(c as TextClip & { _slot?: string })._slot = slot
        gfxTrack.clips.push(c)
      }
      gPlaced.push({ slot, start: it.at, end: it.end, kind: it.g.graphic.kind, ids: new Set(clips.map((c) => c.id)), y0: ext.y0, y1: ext.y1 })
    }
  }
  for (const c of gfxTrack.clips) delete (c as TextClip & { _slot?: string })._slot
  // đồ hoạ ô cố định (box tin tức suốt video…) không né phụ đề → phụ đề đang trùng thì nhích lên ngay trên cụm đồ hoạ
  const safeTop = commonSafe(ar).y
  for (const s of subTrack.clips) {
    if (s.type !== 'text') continue
    const b = boxOf(s)
    const hits = gPlaced.filter((p) => p.start < clipEnd(s) - sec(0.05) && p.end > s.start + sec(0.05) && p.y0 - 0.03 < b.y1 && p.y1 + 0.03 > b.y0)
    if (!hits.length) continue
    const top = Math.min(...hits.map((p) => p.y0)) - 0.03
    const y = top - 0.01 - (b.y1 - b.y0) / 2
    if (y - (b.y1 - b.y0) / 2 >= safeTop) s.transform.y = Math.round(y * 1000) / 1000
  }

  // ───────── 7. Nhạc nền ─────────
  if (edl.music) {
    const a = assetOf(edl.music.mediaId)
    if (a && total > 0) musicTrack.clips.push(...musicClips(edl.music, a, total, style, runId))
    else if (!a) problems.push({ severity: 'warn', code: 'missing-media', message: `Không có file nhạc ${edl.music.mediaId}` })
  }

  // ───────── 8. Ráp dự án ─────────
  const assetDur = new Map(project.assets.map((a) => [a.id, a.meta.duration]))
  closeSmallGaps(main.clips, (id) => assetDur.get(id))
  project.tracks = [main, overlay, fxTrack, gfxTrack, subTrack, voiceTrack, sfxTrack, musicTrack].filter((tr) => tr.clips.length > 0 || tr.role === 'main') as Track[]
  const color = gradeColor(edl.grade)
  if (color) setProjectGrade(project, color)
  if (brand) project.settings.brandId = brand.id
  // marker: cảnh chưa quay / dựng thiếu
  for (const sc of edl.scenes) {
    const span = spanOf(sc.sceneId)
    const label = spec.scenes.find((s) => s.id === sc.sceneId)?.label ?? sc.sceneId
    if (sc.status === 'not_shot') project.markers.push({ id: `mk_${sc.sceneId}`, time: span.start, label: `${label}: chưa có lời — dựng bằng B-roll + chữ, nên xem lại`.slice(0, 120), kind: 'review', color: '#f59e0b' })
    else if (sc.status === 'partial') project.markers.push({ id: `mk_${sc.sceneId}`, time: span.start, label: `${label}: thiếu một phần lời thoại`.slice(0, 120), kind: 'review', color: '#f59e0b' })
  }
  // câu HOST mà AI đọc thay (chưa quay được) → đánh dấu đúng chỗ để quay bổ sung
  for (const v of voOut) {
    const m = media.get(v.item.src.mediaId)
    if (!m?.tts) continue
    const hostLines = v.item.lineIds.filter((id) => lineById.get(id)?.delivery === 'host')
    if (!hostLines.length) continue
    project.markers.push({ id: `mk_ai_${v.item.id}`, time: v.start, label: `AI đọc thay host (${hostLines.join(', ')}) — nên quay bổ sung`.slice(0, 120), kind: 'review', color: '#a855f7' })
  }
  const now = new Date().toISOString()
  project.schemaVersion = SCHEMA_VERSION
  project.createdAt = input.startedAt ?? now
  project.updatedAt = now
  project.style = { id: style.id, name: style.name, version: style.version }
  project.generation = {
    runId,
    startedAt: input.startedAt ?? now,
    finishedAt: now,
    styleId: style.id,
    styleVersion: style.version,
    providers: { brain: edl.by },
    warnings: [],
    stats: {
      scenes: edl.scenes.length,
      shots: main.clips.length,
      broll: overlay.clips.length + main.clips.filter((c) => !arollOut.some((a) => a.clipId === c.id)).length,
      ...(voOut.length ? { voiceOver: voOut.length } : {}),
      graphics: gfxTrack.clips.length,
      durationSec: Math.round(total / 1e4) / 100,
    },
    brain: { by: edl.by },
  }
  return { project, problems, scenes: sceneSpans, lines: lineSpans, aroll: arollOut, vo: voOut }
}

/**
 * Clip nhạc nền theo EDL. Mặc định (edl cũ): phát từ đầu bài, lặp cả bài nếu thiếu.
 * Mẫu nhanh: `segments` (đoạn nguồn nối tiếp — canh nhạc / lặp theo ô nhịp) hoặc `in` (điểm vào bài),
 * `volume` (mức tuyệt đối) và `keys` (mức theo đoạn → keyframe volume trên từng clip).
 */
export function musicClips(music: EdlMusic, a: Asset, total: number, style: EditingStyle, runId: string): AudioClip[] {
  const vol = Math.min(1, music.volume ?? style.audio.music.volume * music.gain)
  const assetLen = a.meta.duration ?? total
  const fadeIn = sec(music.fadeInSec ?? style.audio.music.fadeInSec)
  const fadeOut = sec(music.fadeOutSec ?? style.audio.music.fadeOutSec)
  // đoạn nguồn → vị trí timeline
  let parts: { start: number; sourceIn: number; duration: number }[]
  if (music.segments?.length) {
    parts = []
    let t0 = 0
    for (const sg of music.segments) {
      if (t0 >= total) break
      const sIn = Math.max(0, Math.min(us(sg.in), assetLen - sec(0.2)))
      const d = Math.min(Math.max(0, Math.min(us(sg.out), assetLen) - sIn), total - t0)
      if (d < sec(0.2)) continue
      parts.push({ start: t0, sourceIn: sIn, duration: d })
      t0 += d
    }
  } else {
    const sIn = music.in ? Math.max(0, Math.min(us(music.in), assetLen - sec(1))) : 0
    const first = Math.min(total, assetLen - sIn)
    parts = [{ start: 0, sourceIn: sIn, duration: first }]
    if (first < total) for (const seg of musicLoop(assetLen, total - first)) parts.push({ start: first + seg.start, sourceIn: 0, duration: seg.duration })
  }
  const keys = [...(music.keys ?? [])].sort((x, y) => x.at - y.at)
  /** hệ số mức nhạc tại µs timeline (nội suy tuyến tính giữa các mốc) */
  const gainAt = (tl: number): number => {
    if (!keys.length) return 1
    const s = tl / 1e6
    if (s <= keys[0].at) return keys[0].gain
    for (let i = 1; i < keys.length; i++) {
      if (s <= keys[i].at) {
        const k0 = keys[i - 1]
        const k1 = keys[i]
        const f = k1.at - k0.at > 1e-6 ? (s - k0.at) / (k1.at - k0.at) : 1
        return k0.gain + (k1.gain - k0.gain) * f
      }
    }
    return keys[keys.length - 1].gain
  }
  return parts.map((p, k, all) => {
    const c = createAudioClip(a, p.start, {
      sourceIn: p.sourceIn,
      duration: p.duration,
      volume: vol,
      fadeIn: k === 0 ? fadeIn : sec(0.05),
      fadeOut: k === all.length - 1 ? fadeOut : sec(0.05),
      name: all.length > 1 ? `${a.name} (đoạn ${k + 1})` : a.name,
      ai: { generated: true, runId, reason: music.segments?.length || music.in ? 'Nhạc nền (canh theo nhịp, tự hạ khi có lời)' : 'Nhạc nền (tự hạ khi host nói)' },
    })
    if (keys.length) {
      // mốc trong clip + hai đầu clip (keyframe t tính từ đầu clip)
      const ts = new Set<number>([0, p.duration])
      for (const kf of keys) {
        const tl = us(kf.at)
        if (tl > p.start && tl < p.start + p.duration) ts.add(tl - p.start)
      }
      c.keyframes = { volume: [...ts].sort((x, y) => x - y).map((t) => ({ t, v: Math.round(Math.min(4, vol * gainAt(p.start + t)) * 1000) / 1000 })) }
    }
    return c
  })
}

/** Cảnh EDL trống (không A-roll, không B-roll) — tiện cho bộ não offline/agent */
export const emptyScene = (sceneId: string, status: EdlScene['status']): EdlScene => ({ sceneId, status, aroll: [], vo: [], broll: [], graphics: [], fx: [] })
