/**
 * GHÉP MẪU (hàm thuần): số đo FFmpeg (nhịp, hoà tan, màu, nhạc, lời) + phân tích của Claude + câu lệnh → kiểu edit mới
 * có khối `sample`. Dùng lại buildCopiedStyle (Copy style cũ) cho phần chung rồi chép chính xác hơn: độ đậm, giãn chữ,
 * bóng, bo góc, hiệu ứng + thời lượng, số chữ mỗi lần hiện phụ đề, thời lượng chuyển cảnh đo được, luật SFX, nhạc, màu.
 */
import { fontById, fontCss, FONT_CATALOG, nearestWeight } from '@shared/fonts'
import type { TextStyle, TransitionType } from '@shared/schema/project'
import type { AssetNeed, SampleColorStats, SampleProfile, SampleSource, SampleText, SfxRule } from '@shared/schema/sample'
import { SAMPLE_VERSION, SFX_TRIGGER_LABEL } from '@shared/schema/sample'
import type { EditingStyle } from '@shared/schema/style'
import { sfxDef } from '@shared/sfx'
import { statsFromCutTimes, type ObservedStats } from '@shared/styles/learn'
import { buildCopiedStyle, type CopyStyleAnalysis, type FrameColorStats } from '../ai/copystyle'
import type { ClipFacts, SampleAnalysis, SampleTextLook } from './claude'
import { defaultSfxFor, type MeasuredSfxRule } from './sfx-detect'

export interface ClipMeasure {
  facts: ClipFacts
  color: SampleColorStats | null
  /** nhạc / độ to / lời của clip (null = clip không có tiếng) */
  audio: { bpm: number; beatConfidence: number; energy: number; brightness: number; dropSec: number | null; lufs: number | null; speechRatio: number; heard: boolean; underVoiceDb: number | null } | null
  hookShotSec?: number
  /** luật SFX đo từ âm thanh clip */
  sfx?: MeasuredSfxRule[]
}

export interface SampleBuildInput {
  name: string
  prompt?: string
  sources: SampleSource[]
  clips: ClipMeasure[]
  analysis: SampleAnalysis | null
  costUsd: number
  now: string
}

const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v))
const r2 = (v: number): number => Math.round(v * 100) / 100
const median = (xs: number[]): number | null => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const HEX_RE = /^#[0-9a-fA-F]{6}$/
const hex = (v: string | undefined, d: string): string => (v && HEX_RE.test(v) ? v.toUpperCase() : d)

const WEIGHT = { regular: 500, semibold: 600, bold: 700, black: 900 } as const
const SPACING = { tight: -1, normal: 0, wide: 4 } as const
const ANIM_SEC = { instant: 0, fast: 0.15, normal: 0.3, slow: 0.6 } as const
const TRANS_SEC = { fast: 0.2, normal: 0.4, slow: 0.7 } as const
const FONT_PX = { small: 44, medium: 56, large: 72, huge: 92 } as const

/** Đổi thống kê RGB (grade.ts) sang dạng FrameColorStats mà Copy style cũ dùng để đoán bộ lọc màu */
export function frameColorFrom(s: SampleColorStats | null): FrameColorStats | null {
  if (!s) return null
  return { luma: s.luma, contrast: s.contrast, saturation: clamp(s.chroma * 2.2, 0, 1), warmth: s.r - s.b }
}

/** Gộp nhịp cắt của nhiều clip */
export function mergedStats(clips: ClipMeasure[]): ObservedStats {
  const per = clips.map((c) => statsFromCutTimes(c.facts.cuts, Math.min(c.facts.durationSec, 180)))
  const meds = per.map((p) => p.medianShotSec).filter((x): x is number => x != null)
  if (!meds.length) return {}
  const all = per.filter((p) => p.shotCount)
  return {
    shotCount: all.reduce((a, p) => a + (p.shotCount ?? 0), 0),
    medianShotSec: median(meds) ?? undefined,
    avgShotSec: median(per.map((p) => p.avgShotSec).filter((x): x is number => x != null)) ?? undefined,
    minShotSec: Math.min(...all.map((p) => p.minShotSec ?? Infinity)),
    maxShotSec: Math.max(...all.map((p) => p.maxShotSec ?? 0)),
  }
}

/** Phân tích mới → dạng Copy style cũ (để dùng lại buildCopiedStyle) */
function toCopyAnalysis(a: SampleAnalysis, beatDriven: boolean): CopyStyleAnalysis {
  const look = (role: SampleTextLook['role']): CopyStyleAnalysis['subtitles'] => {
    const t = a.texts.find((x) => x.role === role && x.present)
    if (!t)
      return { present: false, position: role === 'subtitle' ? 'bottom' : 'top', fontId: 'be-vietnam-pro', color: '#FFFFFF', strokeWidth: 0, uppercase: false, size: 'medium', wordHighlight: false, animation: 'fade' }
    return {
      present: true,
      position: t.position,
      fontId: t.fontId,
      color: t.color,
      strokeColor: t.strokeColor,
      strokeWidth: t.strokeWidth,
      boxColor: t.boxColor,
      uppercase: t.uppercase,
      size: t.size,
      wordHighlight: t.highlight === 'karaoke',
      highlightColor: t.highlightColor,
      animation: t.animIn,
    }
  }
  return {
    summary: a.summary,
    subtitles: look('subtitle'),
    titles: look('title'),
    stickers: a.stickers,
    stickerNotes: a.stickerNotes,
    transitions: a.transitions.map((t) => t.type),
    colorLook: a.colorLook,
    overlays: a.overlays,
    zoomMotion: a.zoom.slowZoom || a.zoom.punchIn,
    music: a.music.present ? (beatDriven ? 'beat-driven' : 'background') : 'none',
    energy: a.energy,
    rules: a.rules,
  }
}

/** số hữu hạn (phân tích cũ trong cache có thể thiếu trường mới) */
const fin = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const hexOr = (v: unknown): string | null => (typeof v === 'string' && HEX_RE.test(v.trim()) ? v.trim().toUpperCase() : null)

/** Kiểu chữ chi tiết theo phân tích (đè lên kiểu chữ mà buildCopiedStyle đã chép) — GIỮ đủ khối nền, viền, bóng lệch đo được */
export function refineTextStyle(dst: TextStyle, t: SampleTextLook): TextStyle {
  const f = fontById(t.fontId)
  const out: TextStyle = { ...dst }
  if (f) out.fontFamily = fontCss(f)
  out.fontSize = FONT_PX[t.size]
  out.fontWeight = nearestWeight(f, WEIGHT[t.weight])
  out.italic = t.italic
  out.letterSpacing = SPACING[t.letterSpacing]
  out.uppercase = t.uppercase
  out.color = hex(t.color, '#FFFFFF')
  if (t.align === 'left' || t.align === 'center' || t.align === 'right') out.align = t.align
  if (t.strokeWidth > 0) out.stroke = { color: hex(t.strokeColor, '#000000'), width: clamp(Math.round(t.strokeWidth), 1, 16) }
  else delete out.stroke
  const pad = fin(t.boxPadding)
  if (t.boxColor) {
    const padding = pad != null && pad > 0 ? clamp(Math.round(pad), 4, 90) : 14
    const bw = fin(t.boxBorderWidth) ?? 0
    const bc = hexOr(t.boxBorderColor)
    const off = fin(t.boxShadowOffset) ?? 0
    const blur = fin(t.boxShadowBlur) ?? 0
    const sc = hexOr(t.boxShadowColor)
    out.background = {
      color: hex(t.boxColor, '#000000'),
      padding,
      radius: clamp(Math.round(t.boxRadius), 0, 60),
      ...(bw > 0 && bc ? { border: { color: bc, width: clamp(Math.round(bw), 1, 30) } } : {}),
      ...(sc && (off > 0 || blur > 0) ? { shadow: { color: sc, blur: clamp(Math.round(blur), 0, 40), offsetX: clamp(Math.round(off), 0, 60), offsetY: clamp(Math.round(off), 0, 60) } } : {}),
    }
  } else delete out.background
  const wf = fin(t.widthFrac)
  if (wf != null && wf > 0) out.maxWidth = r2(clamp(wf - (out.background ? (2 * out.background.padding) / 1080 : 0), 0.2, 0.95))
  const tsc = hexOr(t.textShadowColor)
  if (t.shadow) out.shadow = tsc ? { color: tsc, blur: 6, offsetX: 0, offsetY: 3 } : { color: '#000000AA', blur: 8, offsetX: 0, offsetY: 3 }
  else delete out.shadow
  // karaoke = tô dần từng từ theo lời; từ khoá = vài từ (số, giá, ngày) đổi màu → chọn từ lúc áp lên chữ thật
  if (t.highlight === 'karaoke') out.highlight = { color: hex(t.highlightColor, '#FFE600') }
  else delete out.highlight
  if (t.highlight === 'keywords' && t.highlightColor) out.emphasis = { words: [], color: hex(t.highlightColor, '#FFE600') }
  else delete out.emphasis
  return out
}

/** Nhãn nhỏ dính trên khối chữ (vd «CHẤN ĐỘNG»): cùng phông, ~55% cỡ, khối nền riêng, viền mảnh hơn */
export function kickerStyle(main: TextStyle, t: SampleTextLook): TextStyle | null {
  const text = typeof t.kickerText === 'string' ? t.kickerText.trim() : ''
  if (!text) return null
  const bg = main.background
  const box = hexOr(t.kickerBoxColor)
  const st: TextStyle = {
    ...main,
    fontSize: Math.max(28, Math.round(main.fontSize * 0.55)),
    fontWeight: Math.max(main.fontWeight, 800),
    uppercase: true,
    color: hexOr(t.kickerColor) ?? (box ? '#FFFFFF' : main.color),
    maxWidth: 0.8,
    align: 'center',
  }
  delete st.highlight
  delete st.emphasis
  delete st.stroke
  if (box)
    st.background = {
      color: box,
      padding: 12,
      radius: Math.min(14, bg?.radius ?? 10),
      ...(bg?.border ? { border: { color: bg.border.color, width: Math.max(2, Math.round(bg.border.width * 0.6)) } } : {}),
      ...(bg?.shadow ? { shadow: { ...bg.shadow, offsetX: Math.round(bg.shadow.offsetX / 2), offsetY: Math.round(bg.shadow.offsetY / 2) } } : {}),
    }
  else delete st.background
  return st
}

/** Bố cục + thời điểm + khuôn chữ của một ô chữ (chỉ khi phân tích có số đo — phân tích cũ trả {}) */
export function slotExtras(t: SampleTextLook, style: TextStyle): Pick<SampleText, 'layout' | 'timing' | 'lines' | 'wordsPerLine' | 'example' | 'kicker'> {
  const y = fin(t.y)
  const x = fin(t.x)
  const lines = fin(t.lines)
  const wpl = fin(t.wordsPerLine)
  const ex = typeof t.example === 'string' ? t.example.trim().slice(0, 200) : ''
  const timing = ['hook', 'video', 'scene', 'end', 'speech'].includes(t.timing as string) ? t.timing : undefined
  const k = kickerStyle(style, t)
  return {
    ...(y != null && y > 0 && y < 1 ? { layout: { x: r2(clamp(x ?? 0.5, 0.1, 0.9)), y: r2(clamp(y, 0.03, 0.97)), maxWidth: style.maxWidth, align: style.align } } : {}),
    ...(timing ? { timing } : {}),
    ...(lines != null && lines >= 1 ? { lines: clamp(Math.round(lines), 1, 8) } : {}),
    ...(wpl != null && wpl >= 1 ? { wordsPerLine: clamp(Math.round(wpl), 1, 20) } : {}),
    ...(ex ? { example: ex } : {}),
    ...(k ? { kicker: { text: t.kickerText.trim().slice(0, 40), style: k } } : {}),
  }
}

const bundledFamily = (name: string): string | undefined => FONT_CATALOG.find((f) => f.family.toLowerCase() === name.trim().toLowerCase())?.family

/** Phông của một loại chữ: có sẵn / Google Fonts (cần tải) / trả phí (dùng phông gần nhất) */
export function sampleFont(t: SampleTextLook): SampleText['font'] {
  const f = fontById(t.fontId)
  const family = f ? fontCss(f) : 'Inter, Arial, sans-serif'
  const g = t.googleFont.trim()
  const seen = t.fontSeen.trim() || f?.family || ''
  if (t.paidFont) return { seen, family, source: 'missing', ...(g && !bundledFamily(g) ? { googleFamily: g } : {}) }
  if (g && !bundledFamily(g)) return { seen, family, source: 'google', googleFamily: g }
  return { seen, family, source: 'bundled' }
}

/** Gộp luật SFX đo được của nhiều clip: mỗi mốc giữ luật nghe thấy nhiều lần nhất, lệch = trung vị */
export function mergeMeasured(list: MeasuredSfxRule[]): MeasuredSfxRule[] {
  const out: MeasuredSfxRule[] = []
  for (const trigger of [...new Set(list.map((x) => x.trigger))]) {
    const xs = list.filter((x) => x.trigger === trigger)
    const top = [...xs].sort((p, q) => q.count - p.count)[0]
    out.push({ ...top, offsetSec: r2(median(xs.map((x) => x.offsetSec)) ?? top.offsetSec), count: xs.reduce((n, x) => n + x.count, 0) })
  }
  return out
}

export function buildSampleStyle(base: EditingStyle, input: SampleBuildInput): { style: EditingStyle; changes: string[] } {
  const a = input.analysis
  const stats = mergedStats(input.clips)
  const colorStats = (() => {
    const list = input.clips.map((c) => c.color).filter((x): x is SampleColorStats => Boolean(x))
    if (!list.length) return null
    const n = list.reduce((s, c) => s + c.n, 0) || 1
    const avg = (k: keyof SampleColorStats): number => list.reduce((s, c) => s + c[k] * c.n, 0) / n
    return { r: avg('r'), g: avg('g'), b: avg('b'), luma: avg('luma'), contrast: avg('contrast'), chroma: avg('chroma'), n }
  })()
  const audios = input.clips.map((c) => c.audio).filter((x): x is NonNullable<ClipMeasure['audio']> => Boolean(x))
  const beatClip = input.clips.find((c) => c.audio && c.audio.bpm > 0 && c.audio.beatConfidence >= 0.25)
  const onBeat = median(input.clips.map((c) => c.facts.cutsOnBeat).filter((x): x is number => x != null)) ?? 0
  const beatDriven = Boolean(beatClip) && onBeat >= 0.45
  const durationSec = input.clips.reduce((s, c) => s + Math.min(180, c.facts.durationSec), 0)

  const { style: s, changes } = buildCopiedStyle(base, {
    name: input.name,
    ref: input.sources.map((x) => x.ref).join(' · ').slice(0, 300),
    stats,
    color: frameColorFrom(colorStats),
    ai: a ? toCopyAnalysis(a, beatDriven) : null,
    durationSec,
  })
  s.name = `Mẫu: ${input.name}`.slice(0, 60)
  // tỉ lệ theo clip mẫu (không kế thừa kiểu edit nền): mẫu dọc → dựng dọc 9:16
  const tall = input.clips.filter((c) => c.facts.height > c.facts.width && c.facts.width > 0).length
  const wide = input.clips.filter((c) => c.facts.width > c.facts.height && c.facts.height > 0).length
  if (tall !== wide) {
    s.format = { ...s.format, preferredAspect: tall > wide ? '9:16' : '16:9' }
    changes.push(`Tỉ lệ: ${tall > wide ? 'dọc 9:16' : 'ngang 16:9'} như mẫu`)
  }
  if (a?.summary) s.description = a.summary
  else if (input.prompt) s.description = input.prompt.slice(0, 200)

  // ── chữ: chi tiết hơn Copy style ──
  const texts: SampleText[] = []
  if (a) {
    for (const t of a.texts.filter((x) => x.present)) {
      const animInSec = ANIM_SEC[t.animInSpeed]
      const wpc = t.role === 'subtitle' && t.wordsMax > 0 ? { min: clamp(Math.round(t.wordsMin || 1), 1, 12), max: clamp(Math.round(t.wordsMax), Math.max(1, Math.round(t.wordsMin || 1)), 16) } : undefined
      let style: TextStyle
      if (t.role === 'subtitle') {
        style = s.text.subtitles.style = refineTextStyle(s.text.subtitles.style, t)
        s.text.subtitles.animation = t.animIn
        if (wpc) {
          s.text.subtitles.wordsPerChunk = wpc
          s.text.subtitles.maxLines = wpc.max <= 4 ? 1 : 2
        }
      } else if (t.role === 'title') {
        style = s.text.titles.style = refineTextStyle(s.text.titles.style, t)
        s.text.titles.animation = t.animIn
        if (t.holdSec > 0) s.text.titles.durationSec = r2(clamp(t.holdSec, 0.6, 10))
      } else style = refineTextStyle(s.text.titles.style, { ...t, size: t.size === 'huge' ? 'large' : t.size })
      texts.push({
        role: t.role,
        font: sampleFont(t),
        style,
        position: t.position,
        animIn: t.animIn,
        animInSec,
        animOut: t.animOut,
        animOutSec: t.animOut === 'none' ? 0 : animInSec,
        ...(wpc ? { wordsPerChunk: wpc } : {}),
        highlight: t.highlight,
        ...(t.holdSec > 0 ? { holdSec: r2(clamp(t.holdSec, 0.3, 20)) } : {}),
        note: t.note,
        ...slotExtras(t, style),
      })
      changes.push(`${t.role === 'subtitle' ? 'Phụ đề' : t.role === 'title' ? 'Tít' : 'Chú thích'}: ${t.fontSeen || fontById(t.fontId)?.label || t.fontId}${wpc ? `, ${wpc.min}–${wpc.max} chữ / lần` : ''}, hiện «${t.animIn}» ${animInSec}s`)
    }
  }

  // ── chuyển cảnh: thời lượng đo được (hoà tan) hoặc theo tốc độ Claude thấy ──
  const dissolves = input.clips.flatMap((c) => c.facts.dissolves.map((d) => d.durationSec))
  const transitions: SampleProfile['transitions'] = []
  if (a) {
    const top = a.transitions.filter((t) => t.type !== 'none')
    for (const t of a.transitions) {
      const measured = (t.type === 'fade' || t.type === 'dip') && dissolves.length ? median(dissolves) : null
      transitions.push({ type: t.type, durationSec: r2(measured ?? (t.type === 'none' ? 0 : TRANS_SEC[t.speed])), share: r2(clamp(t.share, 0, 1)) })
    }
    if (top.length) {
      const first = transitions.find((t) => t.type === top[0].type)
      if (first) s.transitions.durationSec = clamp(first.durationSec, 0.1, 1.5)
      // tỉ lệ cắt thẳng: mẫu chủ yếu cắt thẳng thì chuyển cảnh chỉ xen đúng tỉ lệ đó, không phải mọi lần đổi cảnh
      const total = transitions.reduce((n, t) => n + t.share, 0)
      const none = transitions.filter((t) => t.type === 'none').reduce((n, t) => n + t.share, 0)
      if (total > 0 && none > 0) {
        s.transitions.cutShare = r2(clamp(none / total, 0, 0.95))
        const k = changes.findIndex((c) => c.startsWith('Chuyển cảnh:'))
        const msg = `Chuyển cảnh: ${Math.round((none / total) * 100)}% cắt thẳng, còn lại ${changes[k]?.slice('Chuyển cảnh: '.length).toLowerCase() || 'chuyển cảnh'}`
        if (k >= 0) changes[k] = msg
        else changes.push(msg)
      }
    }
  } else if (dissolves.length >= Math.max(2, 0.25 * input.clips.reduce((n, c) => n + c.facts.cuts.length, 0))) {
    // không có Claude: chỉ đổi sang hoà tan khi đo thấy đủ nhiều (tránh nhầm chuyển động máy là hoà tan)
    const d = median(dissolves) ?? 0.4
    transitions.push({ type: 'fade', durationSec: r2(d), share: 1 })
    s.transitions.betweenScenes = 'fade'
    s.transitions.durationSec = r2(clamp(d, 0.1, 1.5))
  }
  const flashCount = input.clips.reduce((n, c) => n + c.facts.flashes.length, 0)
  if (flashCount >= 2 && !transitions.some((t) => t.type === 'flash')) transitions.push({ type: 'flash' as TransitionType, durationSec: 0.2, share: 0.2 })

  // ── nhịp đầu clip (hook) ──
  const hook = median(input.clips.map((c) => c.hookShotSec).filter((x): x is number => x != null))
  if (hook && stats.medianShotSec && hook < stats.medianShotSec * 0.7) {
    s.rules = [`3 giây đầu cắt nhanh hơn phần sau: khoảng ${r2(hook)} giây mỗi shot để giữ chân người xem.`, ...s.rules].slice(0, 16)
    changes.push(`Hook: 3 giây đầu ${r2(hook)}s/shot`)
  }
  if (a?.zoom.shake) s.rules = [...s.rules, 'Rung hình nhẹ ở khoảnh khắc nhấn mạnh (punch).'].slice(0, 16)

  // ── nhạc ──
  const firstAudio = beatClip?.audio ?? audios[0] ?? null
  const musicPresent = a ? a.music.present : Boolean(firstAudio && firstAudio.bpm > 0 && firstAudio.speechRatio < 0.9)
  s.audio.music.enabled = musicPresent
  s.pacing.beatSync = beatDriven
  const underVoice = median(audios.map((x) => x.underVoiceDb).filter((x): x is number => x != null))
  if (underVoice != null) s.audio.music.ducking = underVoice >= 6
  const music: SampleProfile['music'] = musicPresent
    ? {
        present: true,
        bpm: r2(firstAudio?.bpm ?? 0),
        energy: r2(firstAudio?.energy ?? (a?.energy === 'fast' ? 0.75 : a?.energy === 'calm' ? 0.3 : 0.5)),
        brightness: r2(firstAudio?.brightness ?? 0.5),
        mood: a?.music.mood ?? 'review',
        query: a?.music.query ?? '',
        ...(firstAudio?.dropSec != null ? { dropSec: r2(firstAudio.dropSec) } : {}),
        cutsOnBeat: r2(onBeat),
        underVoiceDb: underVoice,
        choice: 'match-free',
      }
    : undefined
  if (music) changes.push(`Nhạc: ${music.bpm ? `${Math.round(music.bpm)} BPM, ` : ''}${a?.music.genre || music.mood}${beatDriven ? `, cắt theo nhịp (${Math.round(onBeat * 100)}%)` : ''}`)

  // ── SFX: thời điểm đo từ âm thanh mẫu (chính xác) + loại âm Claude chọn theo hình (không có → âm có sẵn gần nhất) ──
  const measured = mergeMeasured(input.clips.flatMap((c) => c.sfx ?? []))
  const guessed = a?.sfx ?? []
  const triggers = [...new Set([...measured.map((m) => m.trigger), ...guessed.map((g) => g.trigger)])]
  const rules: SfxRule[] = []
  const sfxNeeds: AssetNeed[] = []
  for (const trigger of triggers) {
    const m = measured.find((x) => x.trigger === trigger)
    const g = guessed.find((x) => x.trigger === trigger && (x.sound === 'other' || sfxDef(x.sound)))
    const fallbackId = m ? defaultSfxFor(m) : defaultSfxFor({ trigger, durSec: 0.4, hf: 0.5 })
    const query = g?.sound === 'other' ? g.otherQuery.trim() : ''
    const sfx: SfxRule['sfx'] = query
      ? { kind: 'openverse', id: '', name: query, query, fallbackId }
      : { kind: 'builtin', id: g && g.sound !== 'other' ? g.sound : fallbackId, name: sfxDef(g && g.sound !== 'other' ? g.sound : fallbackId)?.label ?? fallbackId }
    if (query && !sfxNeeds.some((x) => x.key === `sfx:${query}`)) sfxNeeds.push({ kind: 'sfx', key: `sfx:${query}`, name: query, source: 'Freesound (Openverse)', sizeMB: 0.3, license: 'CC0 / CC BY', status: 'needed' })
    rules.push({
      trigger,
      sfx,
      offsetSec: r2(clamp(m ? m.offsetSec : g?.offsetSec ?? 0, -4, 2)),
      every: clamp(Math.round(m ? m.every : g?.every || 1), 1, 8),
      gainDb: -4,
      label: `${sfx.name} ${SFX_TRIGGER_LABEL[trigger]}`,
      enabled: true,
      ...(m ? { measured: true } : {}),
    })
  }
  if (rules.length) changes.push(`SFX: ${rules.map((r) => r.label + (r.measured ? ' (đo từ âm mẫu)' : '')).join(' · ')}`)

  // ── tài nguyên cần tải (phông Google) ──
  const assets: AssetNeed[] = [...sfxNeeds]
  for (const t of texts)
    if (t.font.source === 'google' && t.font.googleFamily && !assets.some((x) => x.key === `font:${t.font.googleFamily}`))
      assets.push({ kind: 'font', key: `font:${t.font.googleFamily}`, name: t.font.googleFamily, source: 'Google Fonts', license: 'SIL OFL', status: 'needed' })

  if (music?.choice === 'match-free')
    assets.push({ kind: 'music', key: 'music:match-free', name: `Nhạc miễn phí giống mẫu${music.bpm ? ` (~${Math.round(music.bpm)} BPM)` : ''}`, source: 'Openverse', sizeMB: 6, license: 'CC0 / CC BY', status: 'needed' })
  const profile: SampleProfile = {
    v: SAMPLE_VERSION,
    createdAt: input.now,
    ...(input.prompt?.trim() ? { prompt: input.prompt.trim() } : {}),
    summary: a?.summary || input.prompt?.trim() || `Học nhịp dựng${colorStats ? ' và tông màu' : ''} từ ${input.name}`,
    sources: input.sources,
    texts,
    ...(music ? { music } : {}),
    sfx: { rules, perMinute: durationSec > 0 ? r2((rules.length * 60) / Math.max(15, durationSec)) : 0 },
    pacing: { medianShotSec: r2(stats.medianShotSec ?? s.pacing.avgShotSec), shotCount: stats.shotCount ?? 0, ...(hook ? { hookShotSec: r2(hook) } : {}) },
    transitions,
    zoom: a ? a.zoom : { punchIn: false, slowZoom: s.effects.kenBurnsOnVideo, shake: false },
    color: { stats: colorStats, look: s.effects.colorLook ?? 'none' },
    loudnessLufs: median(audios.map((x) => x.lufs).filter((x): x is number => x != null)),
    ...(audios.length ? { speechRatio: r2(clamp(median(audios.map((x) => x.speechRatio)) ?? 0, 0, 1)) } : {}),
    assets,
    costUsd: r2(input.costUsd * 100) / 100,
  }
  s.sample = profile
  return { style: s, changes }
}
