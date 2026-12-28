/**
 * THỜI LƯỢNG 3 PHẦN của Mẫu nhanh (Hook → Thân → CTA) — hàm thuần, dùng cả lúc dựng (main) lẫn thanh ước lượng
 * trực tiếp trên form (renderer). Giây timeline, video bắt đầu ở 0.
 */

const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v))

/** số âm tiết (tiếng Việt: mỗi chữ cách nhau một dấu cách ≈ một âm tiết; số đọc thành nhiều âm tiết) */
export function syllables(text: string): number {
  let n = 0
  for (const w of text.split(/\s+/).filter(Boolean)) {
    const digits = w.replace(/\D/g, '')
    n += digits.length >= 2 ? Math.min(8, digits.length + 1) : 1
  }
  return n
}

/** Ước lượng thời gian đọc (giây) — giọng AI tin tức ~4.2 âm tiết/giây, ngắt ở dấu câu */
export function estimateSpeechSec(text: string, rate = 4.2): number {
  const t = text.trim()
  if (!t) return 0
  const commas = (t.match(/[,;:–—]/g) ?? []).length
  const stops = (t.match(/[.!?…]+/g) ?? []).length
  return Math.round((syllables(t) / rate + commas * 0.22 + Math.max(0, stops - 1) * 0.38 + 0.25) * 100) / 100
}

/**
 * (0.16) TỐC ĐỘ ĐỌC THẬT, âm tiết mỗi giây tính cả chỗ nghỉ — đo trên các câu đã tạo: giọng CapCut 4,64 (app rút bớt quãng nghỉ), Vbee
 * tốc độ 1 là 4,58 và nhanh chậm theo đúng tốc độ chọn. Nguồn khác chưa đo đủ thì giữ mức chung 4.
 */
export function speechPace(voice?: VoicePace | null): number {
  if (voice?.type === 'capcut') return 4.6
  if (voice?.type === 'vbee') return Math.round(4.6 * clamp(voice.speed ?? 1, 0.5, 1.9) * 100) / 100
  return 4
}
export interface VoicePace {
  type: string
  speed?: number
}
/** (0.16) giây đọc hết đoạn chữ này bằng giọng đã chọn; nguồn giọng chưa đo thì ước lượng như cũ (hàm thuần) */
export const readSec = (text: string, voice?: VoicePace | null): number =>
  voice?.type === 'capcut' || voice?.type === 'vbee' ? Math.round((syllables(text) / speechPace(voice)) * 100) / 100 : estimateSpeechSec(text)

/** (0.12) nghỉ giữa hook và lời thân: 0,35 nghe bị hở */
export const HOOK_TAIL = 0.2
export const BODY_VOICE_TAIL = 0.6
/** (0.16) phần video không có lời: nghỉ sau câu mở đầu và ngân sau câu cuối */
export const QUIET_TAIL = HOOK_TAIL + BODY_VOICE_TAIL
/** ngân sau câu nói cuối của mẫu trước khi vào CTA */
export const SPEECH_TAIL = 0.25
/** thân «giọng của mẫu» khi người dùng không đặt thời lượng */
export const SPEECH_DEFAULT_TOTAL = 30

/** Độ dài thân «giọng của mẫu» nên nhắm tới (giây) — tổng mục tiêu trừ hook & CTA */
export function speechTarget(totalSec: number | undefined, hookVoiceSec: number, cta: { on: boolean; text?: string }): number {
  const T = totalSec ?? SPEECH_DEFAULT_TOTAL
  return Math.max(BODY_MIN, T - Math.max(1.5, hookVoiceSec + HOOK_TAIL) - (cta.on ? ctaLength(cta.text ?? '') : 0) - SPEECH_TAIL)
}
export const BODY_MIN = 3
export const CTA_MIN = 2.5
export const CTA_MAX = 3.5

/** Độ dài phần CTA: đủ đọc câu chốt + tiếng chốt hạ ngân */
export const ctaLength = (text: string): number => clamp(1.2 + 0.28 * text.split(/\s+/).filter(Boolean).length, CTA_MIN, CTA_MAX)

export interface Span {
  start: number
  end: number
}

export interface SectionTiming {
  hook: Span
  body: Span
  cta: Span | null
  total: number
  /** (dạng voice) lời thân bắt đầu ở body.start, dài narrationSec */
  narration: Span | null
  warnings: string[]
  /** không dựng được (vd. tổng thời lượng quá ngắn) — thông báo cho người dùng */
  error?: string
}

export interface TimingInput {
  /** độ dài voice hook (giây) — chưa tạo voice thì dùng estimateSpeechSec */
  hookVoiceSec: number
  body: { form: 'music'; durationSec: number } | { form: 'voice'; narrationSec: number; durationSec?: number } | { form: 'speech'; speechSec: number }
  cta: { on: boolean; text?: string }
  /** nhịp nhạc trên TIMELINE (giây) — có thì điểm chuyển phần bắt vào nhịp; `downbeats` = đầu ô nhịp */
  beats?: number[]
  downbeats?: number[]
}

/** điểm nhịp gần `t` nhất trong [lo, hi] (ưu tiên đầu ô nhịp nếu chênh không quá 0.12s); null nếu không có */
export function snap(t: number, lo: number, hi: number, beats: number[] | undefined, downbeats: number[] | undefined): number | null {
  let best: number | null = null
  const consider = (b: number, bonus: number): void => {
    if (b < lo - 1e-6 || b > hi + 1e-6) return
    if (best === null || Math.abs(b - t) - bonus < Math.abs(best - t)) best = b
  }
  for (const b of beats ?? []) consider(b, 0)
  for (const b of downbeats ?? []) consider(b, 0.12)
  return best
}

export function sectionTiming(inp: TimingInput): SectionTiming {
  const warnings: string[] = []
  const hookEnd0 = Math.max(1.5, inp.hookVoiceSec + HOOK_TAIL)
  const ctaLen = inp.cta.on ? ctaLength(inp.cta.text ?? '') : 0
  const { beats, downbeats } = inp
  // hook hết lời → thân vào đúng nhịp kế tiếp (lùi tối đa 0.45s)
  const hookEnd = snap(hookEnd0, hookEnd0, hookEnd0 + 0.45, beats, downbeats) ?? hookEnd0
  const r2 = (v: number): number => Math.round(v * 1000) / 1000

  if (inp.body.form === 'music') {
    const T = inp.body.durationSec
    let ctaStart = T - ctaLen
    if (ctaLen > 0) {
      // CTA vào đúng phách mạnh (xê dịch ±0.35s, CTA vẫn trong 2.2–3.9s)
      const s = snap(ctaStart, Math.max(T - CTA_MAX - 0.4, hookEnd + BODY_MIN), Math.min(T - CTA_MIN + 0.3, T - 2.2), beats, downbeats)
      if (s !== null) ctaStart = s
    }
    const bodyLen = ctaStart - hookEnd
    const minTotal = Math.ceil(hookEnd + BODY_MIN + ctaLen)
    if (bodyLen < BODY_MIN - 1e-6)
      return {
        hook: { start: 0, end: r2(hookEnd) },
        body: { start: r2(hookEnd), end: r2(Math.max(hookEnd, ctaStart)) },
        cta: ctaLen ? { start: r2(ctaStart), end: r2(T) } : null,
        total: T,
        narration: null,
        warnings,
        error: `Tổng ${T}s quá ngắn: hook ${hookEnd.toFixed(1)}s${ctaLen ? ` + CTA ${ctaLen.toFixed(1)}s` : ''} — cần ít nhất ${minTotal}s (hoặc rút ngắn lời hook).`,
      }
    if (hookEnd > T * 0.5) warnings.push(`Hook dài ${hookEnd.toFixed(1)}s — chiếm hơn nửa video, nên rút gọn lời hook.`)
    return { hook: { start: 0, end: r2(hookEnd) }, body: { start: r2(hookEnd), end: r2(ctaStart) }, cta: ctaLen ? { start: r2(ctaStart), end: r2(T) } : null, total: T, narration: null, warnings }
  }

  if (inp.body.form === 'speech') {
    // thân = các đoạn lời của mẫu nối nhau (độ dài do bước chọn lời quyết định)
    const bodyStart = hookEnd
    const natural = bodyStart + Math.max(BODY_MIN, inp.body.speechSec) + SPEECH_TAIL
    const bodyEnd = ctaLen > 0 ? (snap(natural, natural, natural + 0.5, beats, downbeats) ?? natural) : natural
    const total = bodyEnd + ctaLen
    return { hook: { start: 0, end: r2(hookEnd) }, body: { start: r2(bodyStart), end: r2(bodyEnd) }, cta: ctaLen ? { start: r2(bodyEnd), end: r2(total) } : null, total: r2(total), narration: null, warnings }
  }

  // thân = nhạc + voice đọc tiếp
  const nar = inp.body.narrationSec
  const bodyStart = hookEnd
  const natural = bodyStart + nar + BODY_VOICE_TAIL
  const want = inp.body.durationSec ? Math.max(inp.body.durationSec - ctaLen, natural) : natural
  if (inp.body.durationSec && natural + ctaLen > inp.body.durationSec + 0.5)
    warnings.push(`Lời thân dài hơn thời lượng đặt (${inp.body.durationSec}s) — video sẽ dài ${(natural + ctaLen).toFixed(1)}s để đọc hết lời.`)
  let bodyEnd = want
  if (ctaLen > 0) bodyEnd = snap(want, want, want + 0.5, beats, downbeats) ?? want
  const total = bodyEnd + ctaLen
  return {
    hook: { start: 0, end: r2(hookEnd) },
    body: { start: r2(bodyStart), end: r2(bodyEnd) },
    cta: ctaLen ? { start: r2(bodyEnd), end: r2(total) } : null,
    total: r2(total),
    narration: { start: r2(bodyStart), end: r2(bodyStart + nar) },
    warnings,
  }
}
