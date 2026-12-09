/**
 * ĐẶC TRƯNG NHẠC cho kho nhạc theo mood (không cần AI), có cache theo file:
 *  - FFmpeg 1 lượt: ebur128 (độ to từng 100 ms + LUFS tích hợp + LRA) và astats trên nhánh lọc cao (độ sáng)
 *  - PCM mono 11 kHz: dò nhịp (cùng thuật toán detectBeats), nhịp mạnh theo trọng âm, điểm hết tiếng, kiểu kết thúc
 */
import type { MusicFeatures } from '@shared/music-mood'
import { cached } from '../cache'
import { beatsFromPcm } from '../media/analyze'
import { decodePcmMono, runFfmpegCapture, type FfmpegBins } from '../media/ffmpeg'

/** cùng tần số lấy mẫu với detectBeats → beat giống hệt chỗ khác trong app */
const RATE = 11025
const BLOCK = 0.02

export async function analyzeMusic(bins: FfmpegBins, file: string): Promise<MusicFeatures> {
  return cached('musicfeat', file, 'v1', () => computeMusicFeatures(bins, file))
}

export interface LoudnessLog {
  /** khung 100 ms: t = cuối cửa sổ 400 ms, m = độ to tức thời (LUFS) */
  frames: { t: number; m: number }[]
  integrated: number | null
  lra: number | null
  fullRmsDb: number | null
  highRmsDb: number | null
}

const num = (s: string | undefined): number => {
  const v = Number(s)
  return Number.isFinite(v) ? v : -120
}

/** đọc log ebur128 + astats (định dạng FFmpeg 6 → 9) */
export function parseLoudnessLog(text: string): LoudnessLog {
  const frames: { t: number; m: number }[] = []
  for (const mm of text.matchAll(/\bt:\s*([\d.]+)\s+TARGET:[^\n]*?M:\s*(\S+)\s+S:\s*(\S+)/g)) frames.push({ t: Number(mm[1]), m: Math.max(-120, num(mm[2])) })
  const sumAt = text.lastIndexOf('Integrated loudness:')
  const sum = sumAt >= 0 ? text.slice(sumAt) : ''
  const iM = /I:\s*(-?[\d.]+)\s*LUFS/.exec(sum)
  const lraM = /LRA:\s*(-?[\d.]+)\s*LU\b/.exec(sum)
  const rms = (id: string): number | null => {
    const m = new RegExp(`\\[(?:astats@)?${id} @ [^\\]]*\\] RMS level dB:\\s*(\\S+)`).exec(text)
    return m ? num(m[1]) : null
  }
  return { frames, integrated: iM ? Number(iM[1]) : null, lra: lraM ? Number(lraM[1]) : null, fullRmsDb: rms('nsvfull'), highRmsDb: rms('nsvhigh') }
}

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x))
const r3 = (x: number): number => Math.round(x * 1000) / 1000
const dbOf = (power: number): number => (power > 1e-12 ? 10 * Math.log10(power) : -120)

function percentile(xs: number[], p: number): number {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))]
}

/**
 * Tinh chỉnh lưới nhịp: beatsFromPcm ước chu kỳ còn sai ~0.3% → bài dài trôi ±0.1–0.2 s ở hai đầu (vỡ mối nối khi lặp).
 * Dùng đường khởi âm mịn (5.8 ms) + tự tương quan ở độ trễ nhiều phách để chốt chu kỳ, rồi dò pha trên cả bài.
 * Trả độ tin cậy = độ nổi của lưới so với pha ngẫu nhiên (nhạc không nhịp/ồn trắng → ~0).
 */
export function refineBeats(pcm: Int16Array, rate: number, bpm0: number, endSec: number): { bpm: number; beats: number[]; confidence: number } | null {
  const h = 64
  const w = 256
  const n = Math.min(Math.floor((pcm.length - w) / h), Math.floor((endSec * rate) / h))
  if (!(bpm0 > 0) || n < 64) return null
  // năng lượng từng bước 5.8 ms (toàn dải + dải trầm) → cửa sổ 23 ms = 4 bước liền nhau (bộ nhớ ~N/64)
  const steps = n + w / h
  const he = new Float64Array(steps)
  const hl = new Float64Array(steps)
  const k = 1 - Math.exp((-2 * Math.PI * 150) / rate)
  let lp = 0
  for (let j = 0; j < steps; j++) {
    let s = 0
    let sl = 0
    for (let i = j * h; i < (j + 1) * h && i < pcm.length; i++) {
      const x = pcm[i] / 32768
      lp += k * (x - lp)
      s += x * x
      sl += lp * lp
    }
    he[j] = s
    hl[j] = sl
  }
  const le = new Float64Array(n)
  const ll = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    le[i] = Math.log10(1e-7 + (he[i] + he[i + 1] + he[i + 2] + he[i + 3]) / w)
    ll[i] = Math.log10(1e-7 + (hl[i] + hl[i + 1] + hl[i + 2] + hl[i + 3]) / w)
  }
  const raw = new Float64Array(n)
  for (let i = 4; i < n; i++) raw[i] = Math.max(0, le[i] - le[i - 4]) + 0.5 * Math.max(0, ll[i] - ll[i - 4])
  // trừ trung bình trượt ±90 ms → chỉ giữ đỉnh
  const o = new Float64Array(n)
  const R = 16
  let run = 0
  for (let i = 0; i < Math.min(n, R); i++) run += raw[i]
  for (let i = 0; i < n; i++) {
    if (i + R < n) run += raw[i + R]
    if (i - R - 1 >= 0) run -= raw[i - R - 1]
    const cnt = Math.min(n - 1, i + R) - Math.max(0, i - R) + 1
    o[i] = Math.max(0, raw[i] - run / cnt)
  }
  let mass = 0
  for (let i = 0; i < n; i++) mass += o[i]
  if (mass < 1e-6) return null
  const ac = (L: number): number => {
    let s = 0
    for (let i = 0; i + L < n; i++) s += o[i] * o[i + L]
    return s
  }
  const fps = rate / h
  let P = (fps * 60) / bpm0
  let tol = 0.03 * P
  for (const m of [2, 4, 8, 16, 32, 64]) {
    if (m * P > 0.6 * n) break
    const c = m * P
    const half = Math.max(2, Math.ceil(m * tol))
    let bestL = Math.round(c)
    let bestV = -Infinity
    for (let L = Math.max(1, Math.floor(c - half)); L <= Math.ceil(c + half); L++) {
      const v = ac(L)
      if (v > bestV) {
        bestV = v
        bestL = L
      }
    }
    const a0 = ac(bestL - 1)
    const a2 = ac(bestL + 1)
    const den = a0 - 2 * bestV + a2
    const Lr = bestL + (den < 0 ? (0.5 * (a0 - a2)) / den : 0)
    P = Lr / m
    tol = 1.5 / m // độ chính xác chu kỳ sau bước này (khung/phách)
  }
  // dò pha trên cả bài (đỉnh khởi âm hơi nhoè ±1 khung)
  const os = new Float64Array(n)
  for (let i = 0; i < n; i++) os[i] = Math.max(o[i], i > 0 ? o[i - 1] * 0.7 : 0, i + 1 < n ? o[i + 1] * 0.7 : 0)
  let bestPh = 0
  let bestS = -Infinity
  let sumS = 0
  let cntS = 0
  for (let ph = 0; ph < P; ph += 0.5) {
    let s = 0
    for (let t = ph; t < n; t += P) s += os[Math.round(t)] ?? 0
    sumS += s
    cntS++
    if (s > bestS) {
      bestS = s
      bestPh = ph
    }
  }
  const ratio = bestS / Math.max(1e-9, sumS / cntS)
  // beat = lưới đều, nắn nhẹ (±min(17 ms, 6% phách)) về đỉnh khởi âm gần nhất
  const rad = Math.max(1, Math.min(3, Math.round(0.06 * P)))
  const beats: number[] = []
  let t0 = bestPh
  while (t0 - P > -1.5) t0 -= P // phách sát đầu bài
  for (let t = Math.max(0, t0); t < n; t += P) {
    let bi = Math.round(t)
    let bv = o[bi] ?? 0
    for (let j = Math.max(0, Math.round(t) - rad); j <= Math.min(n - 1, Math.round(t) + rad); j++)
      if (o[j] > bv * 1.15) {
        bv = o[j]
        bi = j
      }
    beats.push(r3((bv > 0 ? bi : t) / fps))
  }
  return { bpm: Math.round(((fps * 60) / P) * 10) / 10, beats, confidence: r3(clamp01((ratio - 1.4) / 2.6)) }
}

/** Phân tích không cache (dùng trực tiếp khi đo thời gian/kiểm thử) */
export async function computeMusicFeatures(bins: FfmpegBins, file: string): Promise<MusicFeatures> {
  return (await musicFeaturesWithLog(bins, file)).features
}

/** Như computeMusicFeatures + log độ to (LUFS tích hợp, độ to từng 100 ms) — «Edit theo mẫu» đo nhạc dưới giọng */
export async function musicFeaturesWithLog(bins: FfmpegBins, file: string): Promise<{ features: MusicFeatures; loudness: LoudnessLog }> {
  const graph =
    '[0:a:0]asplit=2[a][b];[a]astats@nsvfull=measure_perchannel=none:measure_overall=RMS_level,ebur128=framelog=info[o1];' +
    '[b]highpass=f=2500:poles=2,highpass=f=2500:poles=2,astats@nsvhigh=measure_perchannel=none:measure_overall=RMS_level[o2]'
  const [pcm, log] = await Promise.all([
    decodePcmMono(bins, file, RATE),
    runFfmpegCapture(bins, ['-nostats', '-i', file, '-vn', '-filter_complex', graph, '-map', '[o1]', '-map', '[o2]', '-f', 'null', '-']),
  ])
  const loudness = parseLoudnessLog(log)
  return { features: featuresFrom(pcm, loudness), loudness }
}

/** Ghép đặc trưng từ PCM mono (RATE) + log độ to — tách riêng để kiểm thử */
export function featuresFrom(pcm: Int16Array, lg: LoudnessLog): MusicFeatures {
  const durationSec = pcm.length / RATE

  // ── công suất theo khối 20 ms (toàn dải + dải trầm cho trọng âm) ──
  const bs = Math.round(BLOCK * RATE)
  const nb = Math.floor(pcm.length / bs)
  const pw = new Float64Array(nb)
  const low = new Float64Array(nb)
  const k = 1 - Math.exp((-2 * Math.PI * 150) / RATE)
  let lp = 0
  for (let b = 0; b < nb; b++) {
    let s = 0
    let sl = 0
    for (let i = b * bs; i < (b + 1) * bs; i++) {
      const x = pcm[i] / 32768
      lp += k * (x - lp)
      s += x * x
      sl += lp * lp
    }
    pw[b] = s / bs
    low[b] = sl / bs
  }
  const meanPow = (a: number, b: number): number => {
    const i0 = Math.max(0, Math.floor(a / BLOCK))
    const i1 = Math.min(nb, Math.ceil(b / BLOCK))
    let s = 0
    for (let i = i0; i < i1; i++) s += pw[i]
    return i1 > i0 ? s / (i1 - i0) : 0
  }

  // ── điểm hết tiếng: khối cuối còn to hơn ngưỡng (−45 dB so với mức to của bài) ──
  const ref = Math.sqrt(percentile(Array.from(pw), 0.95))
  const thr = Math.max(ref * 10 ** (-45 / 20), 10 ** (-70 / 20))
  let last = -1
  for (let b = nb - 1; b >= 0; b--)
    if (Math.sqrt(pw[b]) > thr) {
      last = b
      break
    }
  const endSec = last >= 0 ? Math.min(durationSec, (last + 1) * BLOCK) : 0

  // ── kiểu kết thúc: đuôi (0.6 s cuối trước khi hết tiếng) nhỏ hơn hẳn thân bài → tự kết ──
  let naturalEnd = false
  if (endSec >= 3) {
    const secDb: number[] = []
    for (let s = 0; s + 1 <= endSec - 1; s++) secDb.push(dbOf(meanPow(s, s + 1)))
    const bodyDb = percentile(secDb, 0.75)
    const tailDb = dbOf(meanPow(endSec - 0.6, endSec))
    const fadeDb = dbOf(meanPow(endSec - 2.5, endSec - 0.5))
    naturalEnd = bodyDb - tailDb >= 10 || (bodyDb - fadeDb >= 6 && bodyDb - tailDb >= 7)
  }

  // ── độ to theo giây (ebur128, LUFS) → chuẩn hoá 0..1 theo bài ──
  const nSec = Math.max(1, Math.ceil(durationSec - 1e-6))
  const acc = new Float64Array(nSec)
  const cnt = new Uint32Array(nSec)
  for (const fr of lg.frames) {
    const c = fr.t - 0.2 // tâm cửa sổ 400 ms
    const i = Math.floor(c)
    if (i < 0 || i >= nSec) continue
    acc[i] += fr.m > -119 ? 10 ** (fr.m / 10) : 0
    cnt[i]++
  }
  const secL = Array.from(acc, (s, i) => (cnt[i] ? dbOf(s / cnt[i]) : -120))
  const hi = Math.max(...secL)
  const loudness = secL.map((l) => (hi > -70 ? r3(clamp01((l - (hi - 30)) / 30)) : 0))

  // ── năng lượng / độ sáng / biến thiên ──
  const integrated = lg.integrated !== null && lg.integrated > -69 ? lg.integrated : hi > -70 ? percentile(secL.filter((l) => l > hi - 20), 0.5) : -70
  const energy = r3(clamp01((integrated + 30) / 22))
  const brightness = lg.fullRmsDb !== null && lg.highRmsDb !== null && lg.fullRmsDb > -90 ? r3(clamp01((lg.highRmsDb - lg.fullRmsDb + 32) / 22)) : 0.5
  const audible = secL.slice(0, Math.max(1, Math.floor(endSec))).filter((l) => l > hi - 30)
  const mu = audible.reduce((a, b) => a + b, 0) / Math.max(1, audible.length)
  const sd = Math.sqrt(audible.reduce((a, b) => a + (b - mu) ** 2, 0) / Math.max(1, audible.length))
  const dynamics = r3(clamp01(0.7 * ((lg.lra ?? sd * 1.5) / 15) + 0.3 * (sd / 8)))

  // ── nhịp + nhịp mạnh (mỗi 4 phách, chọn pha có trọng âm lớn nhất: dải trầm + toàn dải) ──
  const bi = beatsFromPcm(pcm, RATE)
  const rb = bi.bpm > 0 ? refineBeats(pcm, RATE, bi.bpm, endSec) : null
  const bpm = rb?.bpm ?? 0
  const beats = rb ? rb.beats.filter((t) => t <= endSec + 0.05) : []
  const barSec = bpm > 0 ? r3((4 * 60) / bpm) : 0
  let downbeats: number[] = []
  if (beats.length >= 2) {
    const accent = beats.map((t) => {
      let best = 0
      for (let b = Math.max(0, Math.floor((t - 0.05) / BLOCK)); b <= Math.min(nb - 1, Math.floor((t + 0.1) / BLOCK)); b++) best = Math.max(best, 2 * low[b] + pw[b])
      return Math.log10(1e-9 + best)
    })
    let phase = 0
    let bestV = -Infinity
    for (let p = 0; p < 4; p++) {
      let s = 0
      let c = 0
      for (let i = p; i < beats.length; i += 4) {
        s += accent[i]
        c++
      }
      if (c && s / c > bestV + 1e-9) {
        bestV = s / c
        phase = p
      }
    }
    downbeats = beats.filter((_, i) => i % 4 === phase)
  }

  // ── đoạn sôi nhất ~8 ô nhịp ──
  const W = Math.min(barSec > 0 ? 8 * barSec : 16, Math.max(0, endSec))
  const meanL = (a: number, b: number): number => {
    let s = 0
    let w = 0
    for (let i = Math.max(0, Math.floor(a)); i < Math.min(loudness.length, Math.ceil(b)); i++) {
      const o = Math.min(b, i + 1) - Math.max(a, i)
      if (o > 0) {
        s += loudness[i] * o
        w += o
      }
    }
    return w ? s / w : 0
  }
  const starts = downbeats.length ? downbeats.filter((d) => d + W <= endSec + 1e-6) : []
  if (!starts.length) for (let s = 0; s + W <= endSec + 1e-6; s++) starts.push(s)
  let peak = { start: 0, end: W }
  let peakV = -Infinity
  for (const s of starts) {
    const v = meanL(s, s + W)
    if (v > peakV + 1e-9) {
      peakV = v
      peak = { start: r3(s), end: r3(s + W) }
    }
  }

  return {
    v: 1,
    durationSec: r3(durationSec),
    bpm,
    beats,
    barSec,
    downbeats,
    loudness,
    energy,
    brightness,
    dynamics,
    peak,
    endSec: r3(endSec),
    naturalEnd,
    beatConfidence: rb ? rb.confidence : 0,
  }
}
