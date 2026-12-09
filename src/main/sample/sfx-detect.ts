/**
 * BẮT SFX TRONG CLIP MẪU (không AI) — tìm các âm ngắn, đột ngột (whoosh, pop, ding, hit…) rồi suy ra LUẬT CHÈN:
 *  - năng lượng dải cao (sai phân mẫu ≈ lọc thông cao) từng khung 23 ms → nổi hẳn so với nền ±0,5 s = một âm;
 *  - bỏ âm nằm trong lời nói (phụ âm bật) và âm trùng nhịp trống của nhạc (khi nhạc đều nhịp);
 *  - tiếng vút lên (riser): năng lượng dải cao tăng đều ≥ 0,6 s;
 *  - gắn âm với mốc: điểm cắt (lệch trung vị, mỗi mấy lần cắt), đầu / cuối video, trước đoạn bùng nổ.
 * Claude không nghe được → phần này cho THỜI ĐIỂM chính xác; Claude (nhìn hình) gợi ý LOẠI âm.
 * Phần tính toán là hàm thuần (test với PCM tạo trong test).
 */
import type { SfxTrigger } from '@shared/schema/sample'
import { decodePcmMono, type FfmpegBins } from '../media/ffmpeg'
import { SAMPLE_MAX_SEC } from './measure'

export const SFX_RATE = 22050
const HOP = 512
const FPS = SFX_RATE / HOP

export interface SfxEvent {
  /** giây bắt đầu âm */
  t: number
  /** độ nổi so với nền (dB) */
  db: number
  /** độ dài ước lượng (giây) */
  durSec: number
  /** tỉ lệ năng lượng dải cao / toàn dải (0..1) — whoosh / ding cao, hit / boom thấp */
  hf: number
}

export interface SfxScan {
  events: SfxEvent[]
  /** tiếng vút lên: giây kết thúc + độ dài */
  risers: { end: number; durSec: number }[]
}

const median = (xs: ArrayLike<number>): number => {
  const s = Array.from(xs).sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : 0
}

/** năng lượng (dB) toàn dải + dải cao từng khung */
export function frameEnergies(pcm: Int16Array): { full: Float64Array; high: Float64Array } {
  const n = Math.max(0, Math.floor(pcm.length / HOP))
  const full = new Float64Array(n)
  const high = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    let ef = 0
    let eh = 0
    const o = i * HOP
    for (let k = 0; k < HOP; k++) {
      const v = pcm[o + k] / 32768
      const d = (pcm[o + k] - (o + k > 0 ? pcm[o + k - 1] : 0)) / 32768
      ef += v * v
      eh += d * d
    }
    full[i] = 10 * Math.log10(1e-10 + ef / HOP)
    high[i] = 10 * Math.log10(1e-10 + eh / HOP)
  }
  return { full, high }
}

/**
 * Tìm âm ngắn + riser từ PCM mono (SFX_RATE). `speech` = đoạn có lời (giây), `beats` = nhịp nhạc (giây, khi nhạc đều).
 */
export function detectSfx(pcm: Int16Array, o: { speech?: { start: number; end: number }[]; beats?: number[] } = {}): SfxScan {
  const { full, high } = frameEnergies(pcm)
  const n = high.length
  const W = Math.round(FPS * 0.5)
  const base = new Float64Array(n)
  for (let i = 0; i < n; i++) base[i] = median(high.subarray(Math.max(0, i - W), Math.min(n, i + W + 1)))
  const inSpeech = (t: number): boolean => (o.speech ?? []).some((s) => t >= s.start - 0.05 && t <= s.end + 0.05)
  const onBeat = (t: number): boolean => (o.beats ?? []).some((b) => Math.abs(b - t) <= 0.06)
  const events: SfxEvent[] = []
  const gap = Math.round(FPS * 0.15)
  for (let i = 1; i < n - 1; i++) {
    const rise = high[i] - base[i]
    if (rise < 9 || high[i] < -50) continue
    // đỉnh cục bộ ±0,15 s
    let peak = true
    for (let k = Math.max(0, i - gap); k <= Math.min(n - 1, i + gap); k++) if (high[k] > high[i]) peak = false
    if (!peak) continue
    // điểm bắt đầu: lùi tới khi còn nổi < 3 dB
    let a = i
    while (a > 0 && high[a - 1] - base[a - 1] >= 3 && i - a < FPS) a--
    let b = i
    while (b < n - 1 && high[b + 1] - base[b + 1] >= 3 && b - i < FPS * 2) b++
    const t = a / FPS
    if (inSpeech(t) || onBeat(t)) continue
    if (events.length && t - events[events.length - 1].t < 0.15) continue
    let eh = 0
    let ef = 0
    for (let k = a; k <= b; k++) {
      eh += 10 ** (high[k] / 10)
      ef += 10 ** (full[k] / 10)
    }
    events.push({ t: Math.round(t * 1000) / 1000, db: Math.round(rise * 10) / 10, durSec: Math.round(((b - a + 1) / FPS) * 100) / 100, hf: Math.round(Math.min(1, eh / (eh + ef + 1e-12)) * 100) / 100 })
  }
  // riser: trung bình trượt 0,2 s của dải cao tăng đều ≥ 10 dB trong ≥ 0,6 s rồi tắt / chuyển
  const S = Math.round(FPS * 0.2)
  const sm = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    let s = 0
    let c = 0
    for (let k = Math.max(0, i - S); k <= Math.min(n - 1, i + S); k++) {
      s += high[k]
      c++
    }
    sm[i] = s / c
  }
  const risers: SfxScan['risers'] = []
  let i = 0
  while (i < n - 1) {
    let j = i
    let down = 0
    while (j < n - 1 && down < 3) {
      if (sm[j + 1] >= sm[j] - 0.15) {
        down = 0
      } else down++
      j++
    }
    const end = j - down
    const len = (end - i) / FPS
    if (len >= 0.6 && len <= 4 && sm[end] - sm[i] >= 10 && sm[end] > -45) {
      risers.push({ end: Math.round((end / FPS) * 1000) / 1000, durSec: Math.round(len * 100) / 100 })
      i = end + 1
    } else i = Math.max(i + 1, end)
  }
  return { events, risers }
}

export async function scanSampleSfx(bins: FfmpegBins, wav: string, o: { speech?: { start: number; end: number }[]; beats?: number[] }): Promise<SfxScan> {
  const pcm = await decodePcmMono(bins, wav, SFX_RATE)
  return detectSfx(pcm.subarray(0, SFX_RATE * SAMPLE_MAX_SEC), o)
}

export interface MeasuredSfxRule {
  trigger: SfxTrigger
  offsetSec: number
  every: number
  /** số lần nghe thấy trong mẫu */
  count: number
  /** độ dài trung bình (giây) + tỉ lệ dải cao — để chọn âm có sẵn gần nhất */
  durSec: number
  hf: number
}

/**
 * Âm nghe được → luật chèn: ≥ 40% số âm sát điểm cắt (−0,5 … +0,3 s) và phủ ≥ 20% số lần cắt → «mỗi lần cắt»
 * (lệch = trung vị, mỗi N lần cắt); âm trong 0,6 s đầu → «đầu video»; 1,2 s cuối → «cuối video»; riser kết thúc sát
 * đoạn bùng nổ / điểm cắt → «trước đoạn bùng nổ».
 */
export function sfxRulesFrom(scan: SfxScan, cuts: number[], durationSec: number, dropSec?: number | null): MeasuredSfxRule[] {
  const out: MeasuredSfxRule[] = []
  const ev = scan.events
  const avg = (xs: number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)
  const used = new Set<SfxEvent>()
  if (cuts.length >= 3) {
    const near: { e: SfxEvent; d: number }[] = []
    for (const e of ev) {
      let best: number | null = null
      for (const c of cuts) {
        const d = e.t - c
        if (d >= -0.5 && d <= 0.3 && (best == null || Math.abs(d) < Math.abs(best))) best = d
      }
      if (best != null) near.push({ e, d: best })
    }
    if (near.length >= 2 && near.length >= ev.length * 0.4 && near.length >= cuts.length * 0.2) {
      near.forEach((x) => used.add(x.e))
      out.push({
        trigger: 'cut',
        offsetSec: Math.round(median(near.map((x) => x.d)) * 100) / 100,
        every: Math.max(1, Math.min(8, Math.round(cuts.length / near.length))),
        count: near.length,
        durSec: Math.round(avg(near.map((x) => x.e.durSec)) * 100) / 100,
        hf: Math.round(avg(near.map((x) => x.e.hf)) * 100) / 100,
      })
    }
  }
  const first = ev.find((e) => e.t <= 0.6 && !used.has(e))
  if (first) out.push({ trigger: 'video-start', offsetSec: Math.round(first.t * 100) / 100, every: 1, count: 1, durSec: first.durSec, hf: first.hf })
  const last = [...ev].reverse().find((e) => e.t >= durationSec - 1.2 && !used.has(e))
  if (last && durationSec > 3) out.push({ trigger: 'end', offsetSec: Math.round((last.t - durationSec) * 100) / 100, every: 1, count: 1, durSec: last.durSec, hf: last.hf })
  const anchor = dropSec ?? null
  const r = scan.risers.find((x) => (anchor != null && Math.abs(x.end - anchor) <= 0.4) || cuts.some((c) => Math.abs(x.end - c) <= 0.25))
  if (r) out.push({ trigger: 'before-drop', offsetSec: -Math.round(r.durSec * 100) / 100, every: 1, count: scan.risers.length, durSec: r.durSec, hf: 0.6 })
  return out
}

/** Âm có sẵn mặc định theo mốc + độ dài / độ sáng nghe được */
export function defaultSfxFor(r: Pick<MeasuredSfxRule, 'trigger' | 'durSec' | 'hf'>): string {
  switch (r.trigger) {
    case 'cut':
      return r.durSec >= 0.5 ? 'whoosh' : r.hf >= 0.45 ? 'swipe' : 'hit'
    case 'video-start':
      return r.hf >= 0.45 ? 'swoosh' : 'cine-hit'
    case 'end':
      return r.durSec >= 0.8 ? 'swell' : 'boom'
    case 'before-drop':
      return r.durSec >= 1.5 ? 'riser' : 'riser-short'
    case 'drop':
      return 'bass-drop'
    case 'title-in':
      return 'pop'
    case 'number':
      return 'ding'
    case 'subtitle-in':
      return 'click'
    case 'emphasis':
      return 'punch'
    default:
      return 'tap'
  }
}
