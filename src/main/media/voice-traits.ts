/**
 * ĐO ĐẶC ĐIỂM GIỌNG từ một file (nghe mẫu Vbee, hoặc file bạn thích): cao độ trung vị (F0, tương quan chuẩn hoá trên khung 40 ms),
 * biến thiên cao độ (nửa cung), độ sáng (năng lượng sai phân / năng lượng tín hiệu — tần số cao càng nhiều càng lớn).
 * Chạy trên máy, không gọi dịch vụ ngoài; 30 giây âm thanh ≈ vài trăm ms.
 */
import type { VoiceTraits } from '@shared/voice-match'
import { decodePcmMono, type FfmpegBins } from './ffmpeg'

export const TRAIT_RATE = 16_000

const quantile = (xs: number[], q: number): number => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  const p = (s.length - 1) * q
  const lo = Math.floor(p)
  return s[lo] + (s[Math.min(s.length - 1, lo + 1)] - s[lo]) * (p - lo)
}

/** đặc điểm giọng từ PCM mono (tối đa `maxSec` giây đầu) */
export function traitsFromPcm(pcm: Int16Array, rate = TRAIT_RATE, maxSec = 40): VoiceTraits {
  const n = Math.min(pcm.length, Math.round(rate * maxSec))
  const x = new Float32Array(n)
  for (let i = 0; i < n; i++) x[i] = pcm[i] / 32768
  const frame = Math.round(rate * 0.04)
  const hop = Math.round(rate * 0.02)
  const minLag = Math.floor(rate / 450)
  const maxLag = Math.ceil(rate / 85)
  const starts: number[] = []
  const rms: number[] = []
  for (let s = 0; s + frame + maxLag < n; s += hop) {
    let e = 0
    for (let i = 0; i < frame; i++) e += x[s + i] * x[s + i]
    starts.push(s)
    rms.push(Math.sqrt(e / frame))
  }
  if (!starts.length) return { f0: 0, spread: 0, brightness: 0, voiced: 0 }
  // khung có tiếng: đủ to so với đoạn to nhất (bỏ khoảng lặng / hơi thở)
  const gate = Math.max(0.004, quantile(rms, 0.9) * 0.2)
  const f0s: number[] = []
  const bright: number[] = []
  const ncc = new Float32Array(maxLag + 2)
  for (let k = 0; k < starts.length; k++) {
    if (rms[k] < gate) continue
    const s = starts[k]
    let e0 = 0
    for (let i = 0; i < frame; i++) e0 += x[s + i] * x[s + i]
    let best = -1
    let bestLag = 0
    for (let lag = minLag; lag <= maxLag + 1; lag++) {
      let c = 0
      let e1 = 0
      for (let i = 0; i < frame; i++) {
        const b = x[s + i + lag]
        c += x[s + i] * b
        e1 += b * b
      }
      const v = e0 > 0 && e1 > 0 ? c / Math.sqrt(e0 * e1) : 0
      ncc[lag] = v
      if (lag <= maxLag && v > best) {
        best = v
        bestLag = lag
      }
    }
    if (best < 0.55 || !bestLag) continue
    // tránh nhầm quãng tám thấp (đỉnh ở 2× chu kỳ): chu kỳ một nửa gần bằng đỉnh → lấy chu kỳ ngắn hơn
    for (;;) {
      const half = Math.round(bestLag / 2)
      if (half < minLag) break
      let h = half
      for (const d of [-1, 1]) if (half + d >= minLag && ncc[half + d] > ncc[h]) h = half + d
      if (ncc[h] < best * 0.88) break
      bestLag = h
      best = ncc[h]
    }
    // nội suy parabol quanh đỉnh
    const a = ncc[bestLag - 1] ?? 0
    const b = ncc[bestLag]
    const c = ncc[bestLag + 1] ?? 0
    const den = a - 2 * b + c
    const lag = bestLag + (bestLag > minLag && den < 0 ? (0.5 * (a - c)) / den : 0)
    f0s.push(rate / lag)
    let d2 = 0
    for (let i = 1; i < frame; i++) {
      const d = x[s + i] - x[s + i - 1]
      d2 += d * d
    }
    bright.push(Math.sqrt(d2 / e0))
  }
  if (!f0s.length) return { f0: 0, spread: 0, brightness: 0, voiced: 0 }
  const p25 = quantile(f0s, 0.25)
  const p75 = quantile(f0s, 0.75)
  return {
    f0: Math.round(quantile(f0s, 0.5) * 10) / 10,
    spread: Math.round(12 * Math.log2(p75 / Math.max(1, p25)) * 100) / 100,
    // sai phân của sóng sin tần số f: 2·sin(πf/fs) → quy về 0..1 theo dải tiếng nói (≈ 0.15 trầm dày … 0.8 rất sáng)
    brightness: Math.round(Math.min(1, quantile(bright, 0.5) / 1.2) * 1000) / 1000,
    voiced: Math.round((f0s.length / starts.length) * 100) / 100,
  }
}

/** đo đặc điểm giọng của một file âm thanh / video */
export async function measureVoice(bins: FfmpegBins, file: string, maxSec = 40): Promise<VoiceTraits> {
  return traitsFromPcm(await decodePcmMono(bins, file, TRAIT_RATE), TRAIT_RATE, maxSec)
}
