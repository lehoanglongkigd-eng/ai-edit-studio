/**
 * PHÂN TÍCH MEDIA (không cần AI):
 *  - Video: chấm điểm từng nửa giây theo độ sáng, độ bão hoà màu, chuyển động; dò điểm cắt cảnh
 *    → chọn ĐOẠN ĐẸP khi lấy một shot ngắn từ video dài (tránh đoạn tối/đứng yên/rung, không vắt qua điểm cắt).
 *  - Nhạc: phát hiện nhịp (BPM + vị trí beat) để cắt cảnh theo nhịp.
 *  - Trích khung hình nhỏ cho AI thị giác.
 */
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { BeatInfo } from '@shared/ipc'
import { decodePcmMono, runFfmpegCapture, type FfmpegBins } from './ffmpeg'
import { sheetChain } from './sheets'
import { spawn } from 'node:child_process'

export interface VideoAnalysis {
  /** bước lấy mẫu (giây) */
  step: number
  duration: number
  /** điểm "đẹp" 0..1 cho từng mẫu */
  scores: number[]
  /** điểm cắt cảnh (giây) */
  cuts: number[]
}

function runCaptureStdout(bins: FfmpegBins, args: string[], signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Đã huỷ'))
    const child = spawn(bins.ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', ...args], { windowsHide: true })
    const out: Buffer[] = []
    let err = ''
    const onAbort = (): void => void child.kill('SIGKILL')
    signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout.on('data', (d: Buffer) => out.push(d))
    child.stderr.on('data', (d: Buffer) => (err += d.toString()))
    child.on('error', reject)
    child.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort)
      if (signal?.aborted) reject(new Error('Đã huỷ'))
      else if (code === 0) resolve(Buffer.concat(out).toString())
      else reject(new Error(err.slice(-500)))
    })
  })
}

export function scoreSample(yavg: number, sat: number, ydif: number): number {
  const bright = yavg < 35 ? 0.2 : yavg < 55 ? 0.6 : yavg > 235 ? 0.6 : 1
  const satN = Math.min(1, sat / 60)
  const motion = ydif < 0.5 ? 0.6 : ydif <= 20 ? 1 : ydif <= 35 ? 0.7 : 0.4
  return bright * (0.5 + 0.3 * satN + 0.2 * motion)
}

export async function analyzeVideo(bins: FfmpegBins, path: string, step = 0.5): Promise<VideoAnalysis> {
  const out = await runCaptureStdout(bins, [
    '-i', path, '-an', '-vf', `fps=${1 / step},scale=160:-2,signalstats,scdet=threshold=8,metadata=print:file=-`, '-f', 'null', '-',
  ])
  const scores: number[] = []
  const cuts: number[] = []
  let t = 0
  let y = 128
  let s = 30
  let d = 5
  const flush = (): void => {
    scores.push(Math.round(scoreSample(y, s, d) * 1000) / 1000)
  }
  let started = false
  for (const line of out.split('\n')) {
    if (line.startsWith('frame:')) {
      if (started) flush()
      started = true
      const m = /pts_time:([\d.]+)/.exec(line)
      t = m ? Number(m[1]) : t + step
    } else if (line.startsWith('lavfi.signalstats.YAVG=')) y = Number(line.split('=')[1])
    else if (line.startsWith('lavfi.signalstats.SATAVG=')) s = Number(line.split('=')[1])
    else if (line.startsWith('lavfi.signalstats.YDIF=')) d = Number(line.split('=')[1])
    else if (line.startsWith('lavfi.scd.score=')) {
      if (Number(line.split('=')[1]) >= 12 && t > 0) cuts.push(t)
    }
  }
  if (started) flush()
  return { step, duration: scores.length * step, scores, cuts }
}

/** Đường cong chuyển động/sáng/màu theo thời gian (montage: tìm đúng giây có hành động) */
export interface MotionAnalysis {
  step: number
  duration: number
  /** chênh lệch khung hình liên tiếp (YDIF) — cao khi có hành động/chuyển động */
  motion: number[]
  /** độ sáng trung bình 0..255 */
  luma: number[]
  /** độ bão hoà trung bình */
  sat: number[]
  /** điểm cắt cảnh trong file (giây) */
  cuts: number[]
}

/**
 * Đường cong chuyển động (mỗi `step` giây). `sheet`: dựng luôn lưới khung hình (contact sheet) trong CÙNG lượt giải mã
 * → khỏi giải mã cả clip lần nữa (footage 4K: tiết kiệm ~một nửa thời gian đọc source).
 */
export async function analyzeMotion(
  bins: FfmpegBins,
  path: string,
  step = 0.25,
  opts: {
    sheet?: { out: string; delta: number; cols: number; rows: number }
    signal?: AbortSignal
    /** giải mã phần cứng (chỉ nên dùng cho HEVC — xem hwDecodable) */
    hwaccel?: string
  } = {},
): Promise<MotionAnalysis> {
  const { sheet, signal } = opts
  const hw = opts.hwaccel ? ['-hwaccel', opts.hwaccel] : []
  const motionChain = `fps=${1 / step},scale=160:-2,signalstats,scdet=threshold=8,metadata=print:file=-`
  const out = await runCaptureStdout(
    bins,
    sheet
      ? [
          ...hw, '-i', path, '-an',
          '-filter_complex', `[0:v]split=2[m][c];[m]${motionChain}[mo];[c]${sheetChain(sheet)}[cs]`,
          '-map', '[mo]', '-f', 'null', '-',
          '-map', '[cs]', '-frames:v', '1', '-q:v', '5', '-y', sheet.out,
        ]
      : [...hw, '-i', path, '-an', '-vf', motionChain, '-f', 'null', '-'],
    signal,
  )
  const motion: number[] = []
  const luma: number[] = []
  const sat: number[] = []
  const cuts: number[] = []
  let t = 0
  let y = 128
  let s = 30
  let d = 0
  let started = false
  const flush = (): void => {
    motion.push(Math.round(d * 100) / 100)
    luma.push(Math.round(y))
    sat.push(Math.round(s))
  }
  for (const line of out.split('\n')) {
    if (line.startsWith('frame:')) {
      if (started) flush()
      started = true
      const m = /pts_time:([\d.]+)/.exec(line)
      t = m ? Number(m[1]) : t + step
    } else if (line.startsWith('lavfi.signalstats.YAVG=')) y = Number(line.split('=')[1])
    else if (line.startsWith('lavfi.signalstats.SATAVG=')) s = Number(line.split('=')[1])
    else if (line.startsWith('lavfi.signalstats.YDIF=')) d = Number(line.split('=')[1])
    else if (line.startsWith('lavfi.scd.score=')) {
      if (Number(line.split('=')[1]) >= 12 && t > 0) cuts.push(t)
    }
  }
  if (started) flush()
  // khung đầu không có khung trước để so → lấy bằng khung kế
  if (motion.length > 1) motion[0] = motion[1]
  return { step, duration: motion.length * step, motion, luma, sat, cuts }
}

/**
 * Chọn điểm bắt đầu (giây) cho đoạn dài `len` giây: điểm trung bình cao, không vắt qua điểm cắt,
 * hạn chế trùng đoạn đã dùng.
 */
export function pickBestWindow(a: VideoAnalysis, len: number, used: [number, number][] = [], maxStart = a.duration - len): number {
  if (!a.scores.length || maxStart <= 0) return 0
  const n = Math.max(1, Math.round(len / a.step))
  let best = 0
  let bestScore = -Infinity
  for (let i = 0; i * a.step <= maxStart + 1e-6; i++) {
    const s0 = i * a.step
    const s1 = s0 + len
    let sum = 0
    let cnt = 0
    for (let k = i; k < Math.min(a.scores.length, i + n); k++) {
      sum += a.scores[k]
      cnt++
    }
    let score = cnt ? sum / cnt : 0
    score -= 0.35 * a.cuts.filter((c) => c > s0 + 0.25 && c < s1 - 0.25).length
    let overlap = 0
    for (const [u0, u1] of used) overlap += Math.max(0, Math.min(s1, u1) - Math.max(s0, u0))
    score -= 0.8 * (overlap / len)
    if (score > bestScore + 1e-9) {
      bestScore = score
      best = s0
    }
  }
  return best
}

// ───────── Nhịp nhạc ─────────

/** Phát hiện nhịp từ tín hiệu PCM (mono) — năng lượng khởi âm + tự tương quan + dò pha */
export function beatsFromPcm(pcm: Int16Array, rate: number): BeatInfo {
  const hop = 256
  const win = 1024
  const n = Math.floor((pcm.length - win) / hop)
  if (n < 16) return { bpm: 0, beats: [], confidence: 0 }
  const energy = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    let e = 0
    const o = i * hop
    for (let k = 0; k < win; k++) {
      const v = pcm[o + k] / 32768
      e += v * v
    }
    energy[i] = Math.log(1e-6 + e / win)
  }
  // khởi âm = phần tăng năng lượng, trừ trung bình trượt
  const onset = new Float64Array(n)
  for (let i = 1; i < n; i++) onset[i] = Math.max(0, energy[i] - energy[i - 1])
  const smooth = new Float64Array(n)
  const W = 8
  for (let i = 0; i < n; i++) {
    let s = 0
    let c = 0
    for (let k = Math.max(0, i - W); k <= Math.min(n - 1, i + W); k++) {
      s += onset[k]
      c++
    }
    smooth[i] = Math.max(0, onset[i] - s / c)
  }
  const fps = rate / hop
  const minLag = Math.floor((fps * 60) / 190)
  const maxLag = Math.ceil((fps * 60) / 60)
  let bestLag = 0
  let bestVal = -Infinity
  let total = 0
  let count = 0
  for (let lag = minLag; lag <= Math.min(maxLag, n - 1); lag++) {
    let s = 0
    for (let i = lag; i < n; i++) s += smooth[i] * smooth[i - lag]
    const bpm = (fps * 60) / lag
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.9, 2))
    const v = s * prior
    total += v
    count++
    if (v > bestVal) {
      bestVal = v
      bestLag = lag
    }
  }
  if (!bestLag || bestVal <= 0) return { bpm: 0, beats: [], confidence: 0 }
  // tinh chỉnh chu kỳ (nội suy parabol)
  const ac = (lag: number): number => {
    let s = 0
    for (let i = lag; i < n; i++) s += smooth[i] * smooth[i - lag]
    return s
  }
  const a0 = ac(bestLag - 1)
  const a1 = ac(bestLag)
  const a2 = ac(bestLag + 1)
  const denom = a0 - 2 * a1 + a2
  const period = bestLag + (denom !== 0 ? (0.5 * (a0 - a2)) / denom : 0)
  // dò pha
  let bestPhase = 0
  let bestPhaseVal = -Infinity
  for (let ph = 0; ph < period; ph += 0.5) {
    let s = 0
    for (let t = ph; t < n; t += period) s += smooth[Math.round(t)] ?? 0
    if (s > bestPhaseVal) {
      bestPhaseVal = s
      bestPhase = ph
    }
  }
  const beats: number[] = []
  const radius = Math.max(1, Math.round(period * 0.08))
  for (let t = bestPhase; t < n; t += period) {
    let bi = Math.round(t)
    let bv = -1
    for (let k = Math.max(0, bi - radius); k <= Math.min(n - 1, bi + radius); k++) {
      if (smooth[k] > bv) {
        bv = smooth[k]
        bi = k
      }
    }
    beats.push(Math.round(((bi * hop + win) / rate) * 1000) / 1000)
  }
  const mean = count ? total / count : 1
  return { bpm: Math.round(((fps * 60) / period) * 10) / 10, beats, confidence: Math.min(1, bestVal / (mean * 4 || 1)) }
}

export async function detectBeats(bins: FfmpegBins, path: string): Promise<BeatInfo> {
  const rate = 11025
  return beatsFromPcm(await decodePcmMono(bins, path, rate), rate)
}

/** Khung hình JPEG nhỏ (base64) để gửi AI thị giác: ảnh → 1 khung, video → 3 khung */
/** tên file khung tạm, riêng cho mỗi lần gọi: AI thị giác xem 3 clip song song — chỉ dùng mili-giây thì 2 clip trùng tên, xoá mất khung của nhau (ENOENT) */
export const visionFrameFile = (tmpDir: string, i: number): string => join(tmpDir, `v_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}_${i}.jpg`)

export async function visionFrames(bins: FfmpegBins, path: string, kind: 'image' | 'video', durationUs: number | undefined, tmpDir: string): Promise<string[]> {
  await mkdir(tmpDir, { recursive: true })
  const times = kind === 'video' && durationUs ? [0.15, 0.5, 0.85].map((f) => (durationUs / 1e6) * f) : [0]
  const out: string[] = []
  for (let i = 0; i < times.length; i++) {
    const f = visionFrameFile(tmpDir, i)
    const seek = kind === 'video' ? ['-ss', times[i].toFixed(2)] : []
    await runFfmpegCapture(bins, ['-loglevel', 'error', ...seek, '-i', path, '-frames:v', '1', '-vf', 'scale=512:512:force_original_aspect_ratio=decrease', '-q:v', '5', f])
    out.push((await readFile(f)).toString('base64'))
    await rm(f, { force: true })
  }
  return out
}
