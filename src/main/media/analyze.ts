/**
 * PHÂN TÍCH MEDIA (không cần AI):
 *  - Video: chấm điểm từng nửa giây theo độ sáng, độ bão hoà màu, chuyển động; dò điểm cắt cảnh
 *    → chọn ĐOẠN ĐẸP khi lấy một shot ngắn từ video dài (tránh đoạn tối/đứng yên/rung, không vắt qua điểm cắt).
 *  - Nhạc: phát hiện nhịp (BPM + vị trí beat) để cắt cảnh theo nhịp.
 *  - Trích khung hình nhỏ cho AI thị giác.
 */
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BeatInfo } from '@shared/ipc'
import { CAMERA_SIZE, cameraTracker, type CameraAnalysis } from './camera'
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
  /** độ sáng trung bình 0..255 (0.9.4: footage 10-bit/HDR quy về 8-bit trước khi đo) */
  luma: number[]
  /** độ bão hoà trung bình */
  sat: number[]
  /** điểm cắt cảnh trong file (giây) */
  cuts: number[]
  /** (0.9.4) độ nhoè từng mẫu (blurdetect ở 320px: ~5 = nét · ≥ 7 = nhoè rõ) — bản phân tích cũ không có */
  blur?: number[]
  /** (0.9.4) vân tay hình dHash 64-bit (hex) ở ~0/25/50/75% clip — dò cảnh quay trùng */
  hashes?: string[]
  /** (0.9.4) 'key' = chỉ giải mã khung khoá (~1 khung/giây, nhanh ~10×) · 'full' = giải mã đủ */
  mode?: 'key' | 'full'
  /** (0.18) máy quay từng lúc: rung, giữ vững, lia, đẩy (xem `camera.ts`). Clip dài: chỉ đo quanh khoảnh khắc hay */
  camera?: CameraAnalysis
}

/**
 * Cách giải mã khi đo chuyển động (hàm thuần). Clip ≥ 12 giây: CHỈ giải mã khung khoá (điện thoại / DJI / máy ảnh
 * đặt ~1 khung khoá mỗi giây → đủ cho đường cong chuyển động, nhanh ~10×); clip ngắn giải mã đủ (lưới khung hình cần
 * khung dày; cần lưới khung hình: từ 24 giây). macOS: HEVC / ProRes từ ~1080p trở lên giải mã phần cứng (H.264 qua VideoToolbox còn rơi khung → CPU).
 * Đo trên M1 Max, DJI HEVC 10-bit 1728×3072 dài 103 giây: CPU đủ khung 21,7s · VT đủ khung 10,6s · CPU khung khoá 6,9s · VT khung khoá 0,8s.
 */
export function motionDecodePlan(
  meta: { codec?: string; width?: number; height?: number; durationSec?: number },
  platform: string = process.platform,
  /** cần cả lưới 24 khung cho Claude → chỉ dùng khung khoá khi mỗi ô cách ≥ 1 giây (clip ≥ 24 giây), khỏi ô trùng nhau */
  forSheet = false,
): { keyframes: boolean; hwaccel?: string; step: number } {
  const keyframes = (meta.durationSec ?? 0) >= (forSheet ? 24 : 12)
  const px = (meta.width ?? 0) * (meta.height ?? 0)
  const hw = platform === 'darwin' && !!meta.codec && /^(hevc|h265|prores)$/i.test(meta.codec) && px >= 1920 * 1080 * 0.9
  return { keyframes, ...(hw ? { hwaccel: 'videotoolbox' } : {}), step: keyframes ? 0.5 : 0.25 }
}

interface MotionSample {
  t: number
  y: number
  s: number
  d: number
  b?: number
  sc: number
}

/** Đọc dòng `metadata=print` của ffmpeg → từng mẫu theo khung (hàm thuần) */
export function parseMotionLines(out: string): MotionSample[] {
  const samples: MotionSample[] = []
  let cur: MotionSample | null = null
  for (const line of out.split('\n')) {
    if (line.startsWith('frame:')) {
      const m = /pts_time:([\d.]+)/.exec(line)
      const prev = samples[samples.length - 1]
      cur = { t: m ? Number(m[1]) : (prev?.t ?? -0.25) + 0.25, y: prev?.y ?? 128, s: prev?.s ?? 30, d: 0, sc: 0 }
      samples.push(cur)
    } else if (!cur) continue
    else if (line.startsWith('lavfi.signalstats.YAVG=')) cur.y = Number(line.split('=')[1])
    else if (line.startsWith('lavfi.signalstats.SATAVG=')) cur.s = Number(line.split('=')[1])
    else if (line.startsWith('lavfi.signalstats.YDIF=')) cur.d = Number(line.split('=')[1])
    else if (line.startsWith('lavfi.scd.score=')) cur.sc = Number(line.split('=')[1])
    else if (line.startsWith('lavfi.blur=')) cur.b = Number(line.split('=')[1])
  }
  return samples
}

const r2 = (v: number): number => Math.round(v * 100) / 100

/**
 * Mẫu khung khoá (cách nhau ~1 giây, không đều) → lưới đều `step` giây, nội suy tuyến tính (hàm thuần).
 * Điểm cắt: điểm cảnh ≥ 14 (giữa hai khung khoá cách ~1 giây, lia máy nhanh cũng ra điểm cao hơn khi giải mã đủ khung).
 */
export function resampleMotion(samples: MotionSample[], step: number, durationSec?: number): MotionAnalysis {
  const sorted = [...samples].sort((a, b) => a.t - b.t)
  const gaps = sorted.slice(1).map((x, i) => x.t - sorted[i].t).filter((g) => g > 0).sort((a, b) => a - b)
  const gap = gaps.length ? gaps[Math.floor(gaps.length / 2)] : step
  const end = durationSec && durationSec > 0 ? durationSec : (sorted[sorted.length - 1]?.t ?? 0) + gap
  const n = Math.max(1, Math.round(end / step))
  const at = (t: number, k: (x: MotionSample) => number | undefined): number | undefined => {
    if (!sorted.length) return undefined
    let i = 0
    while (i < sorted.length - 1 && sorted[i + 1].t <= t) i++
    const a = sorted[i]
    const b = sorted[Math.min(sorted.length - 1, i + 1)]
    const va = k(a)
    const vb = k(b)
    if (va === undefined || vb === undefined) return va ?? vb
    if (b.t <= a.t || t <= a.t) return va
    if (t >= b.t) return vb
    return va + ((vb - va) * (t - a.t)) / (b.t - a.t)
  }
  const motion: number[] = []
  const luma: number[] = []
  const sat: number[] = []
  const blur: number[] = []
  const hasBlur = sorted.some((x) => x.b !== undefined)
  for (let i = 0; i < n; i++) {
    const t = i * step + step / 2
    motion.push(r2(at(t, (x) => x.d) ?? 0))
    luma.push(Math.round(at(t, (x) => x.y) ?? 128))
    sat.push(Math.round(at(t, (x) => x.s) ?? 30))
    if (hasBlur) blur.push(r2(at(t, (x) => x.b) ?? 5))
  }
  // khung khoá đầu không có khung trước để so
  if (sorted.length > 1 && motion.length > 1) {
    const first = sorted[1].t
    for (let i = 0; i < motion.length && i * step < first; i++) motion[i] = r2(sorted[1].d)
  }
  const cuts = sorted.filter((x, i) => i > 0 && x.sc >= 14 && x.t > 0).map((x) => r2(x.t))
  return { step, duration: n * step, motion, luma, sat, cuts, ...(hasBlur ? { blur } : {}), mode: 'key' }
}

/** dHash 64-bit (hex) của các khung 9×8 xám liền nhau (hàm thuần) */
export function dhashFrames(raw: Uint8Array): string[] {
  const out: string[] = []
  for (let f = 0; f + 72 <= raw.length; f += 72) {
    let hex = ''
    for (let row = 0; row < 8; row++) {
      let byte = 0
      for (let c = 0; c < 8; c++) byte = (byte << 1) | (raw[f + row * 9 + c] > raw[f + row * 9 + c + 1] ? 1 : 0)
      hex += byte.toString(16).padStart(2, '0')
    }
    out.push(hex)
  }
  return out
}

/** Số bit khác nhau giữa hai dHash hex (0..64) */
export function hamming(a: string, b: string): number {
  let n = 0
  for (let i = 0; i + 2 <= Math.min(a.length, b.length); i += 2) {
    let x = parseInt(a.slice(i, i + 2), 16) ^ parseInt(b.slice(i, i + 2), 16)
    while (x) {
      n += x & 1
      x >>= 1
    }
  }
  return n
}

/**
 * Đường cong chuyển động (mỗi `step` giây). `sheet`: dựng luôn lưới khung hình (contact sheet) trong CÙNG lượt giải mã
 * → khỏi giải mã cả clip lần nữa (footage 4K: tiết kiệm ~một nửa thời gian đọc source).
 * (0.9.4) `keyframes`: chỉ giải mã khung khoá (nhanh ~10×, xem motionDecodePlan) — khung khoá quá thưa (> 2,5 giây)
 * thì tự giải mã đủ. Luôn quy về 8-bit trước khi đo (footage iPhone HLG 10-bit trước đây ra độ sáng ~520 → tưởng cháy sáng).
 * Đo thêm độ nhoè (blurdetect) và vân tay hình (dHash, khi biết `durationSec`) trong cùng lượt.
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
    keyframes?: boolean
    /** độ dài clip (giây, từ probe) — cần cho vân tay hình & lưới đều khi chỉ giải mã khung khoá */
    durationSec?: number
    /** (0.18) đo luôn máy rung / lia trong cùng lượt giải mã (chỉ khi giải mã đủ khung) */
    camera?: boolean
  } = {},
): Promise<MotionAnalysis> {
  const { sheet, signal } = opts
  const key = Boolean(opts.keyframes)
  const hw = opts.hwaccel ? ['-hwaccel', opts.hwaccel] : []
  const cam = Boolean(opts.camera) && !key
  // (0.18) bỏ các khung không khung nào khác dựa vào (iPhone 60 hình/giây → còn đều 30): nhanh gần gấp đôi mà vẫn đủ để đo rung
  const pre = key ? ['-skip_frame', 'nokey'] : cam ? ['-skip_frame', 'noref'] : []
  const dur = opts.durationSec ?? 0
  const motionChain = `${key ? '' : `fps=${1 / step},`}scale=320:-2:flags=fast_bilinear,format=yuv420p,blurdetect=block_width=32:block_height=32,scale=160:-2,signalstats,scdet=threshold=8,metadata=print:file=-`
  const hashFile = dur > 0 ? join(tmpdir(), `aies-hash-${randomBytes(6).toString('hex')}.gray`) : null
  const branches: { label: string; chain: string; out: string[] }[] = [{ label: 'mo', chain: motionChain, out: ['-f', 'null', '-'] }]
  if (sheet) branches.push({ label: 'cs', chain: sheetChain(sheet), out: ['-frames:v', '1', '-q:v', '5', '-y', sheet.out] })
  if (hashFile) branches.push({ label: 'hh', chain: `fps=${(4 / dur).toFixed(6)},scale=9:8:flags=area,format=gray`, out: ['-f', 'rawvideo', '-y', hashFile] })
  const camFiles = cam ? cameraFiles() : null
  if (camFiles) branches.push({ label: 'cg', chain: CAMERA_SPLIT, out: cameraOut(camFiles) })
  const args =
    branches.length === 1
      ? [...pre, ...hw, '-i', path, '-an', '-vf', motionChain, '-f', 'null', '-']
      : [
          ...pre, ...hw, '-i', path, '-an',
          '-filter_complex', `[0:v]split=${branches.length}${branches.map((b) => `[i${b.label}]`).join('')};${branches.map((b) => `[i${b.label}]${b.chain}[${b.label}]`).join(';')}`,
          ...branches.flatMap((b) => ['-map', `[${b.label}]`, ...b.out]),
        ]
  let out: string
  try {
    out = await runCaptureStdout(bins, args, signal)
  } catch (e) {
    if (hashFile) await rm(hashFile, { force: true }).catch(() => undefined)
    await dropCamera(camFiles)
    // phần đo máy quay làm hỏng cả lượt (FFmpeg cũ, video lạ) → đo như trước, không có máy quay
    if (cam && !signal?.aborted) return analyzeMotion(bins, path, step, { ...opts, camera: false })
    throw e
  }
  const hashes = hashFile ? dhashFrames(await readFile(hashFile).catch(() => Buffer.alloc(0))).slice(0, 4) : []
  if (hashFile) await rm(hashFile, { force: true }).catch(() => undefined)
  const camera = camFiles ? await readCamera(camFiles, dur, signal) : null
  const samples = parseMotionLines(out)
  if (key) {
    // khung khoá thưa (video đã dựng / quay màn hình mã hoá GOP dài) → giải mã đủ cho chắc. Máy quay thì khỏi đo cả clip dài: bước sau đo riêng
    // quanh vài khoảnh khắc hay (catalog.ts)
    const span = dur || (samples[samples.length - 1]?.t ?? 0)
    if (samples.length < Math.max(3, span / 2.5)) return analyzeMotion(bins, path, 0.25, { ...opts, keyframes: false, camera: false })
    return { ...resampleMotion(samples, step, dur || undefined), ...(hashes.length ? { hashes } : {}) }
  }
  const motion = samples.map((x) => r2(x.d))
  // khung đầu không có khung trước để so → lấy bằng khung kế
  if (motion.length > 1) motion[0] = motion[1]
  const hasBlur = samples.some((x) => x.b !== undefined)
  return {
    step,
    duration: samples.length * step,
    motion,
    luma: samples.map((x) => Math.round(x.y)),
    sat: samples.map((x) => Math.round(x.s)),
    cuts: samples.filter((x) => x.sc >= 12 && x.t > 0).map((x) => x.t),
    ...(hasBlur ? { blur: samples.map((x) => r2(x.b ?? 5)) } : {}),
    ...(hashes.length ? { hashes } : {}),
    mode: 'full',
    ...(camera ? { camera } : {}),
  }
}

// ───────── (0.18) Máy quay: rung, lia, đẩy ─────────

interface CameraFiles {
  /** khung xám liền nhau */
  raw: string
  /** thời điểm từng khung + cỡ khung (dạng framecrc của FFmpeg) */
  times: string
}

const cameraFiles = (): CameraFiles => {
  const base = join(tmpdir(), `aies-cam-${randomBytes(6).toString('hex')}`)
  return { raw: `${base}.gray`, times: `${base}.txt` }
}
const dropCamera = async (f: CameraFiles | null): Promise<void> => {
  if (f) await Promise.all([rm(f.raw, { force: true }), rm(f.times, { force: true })]).catch(() => undefined)
}

const CAMERA_CHAIN = `scale=${CAMERA_SIZE}:${CAMERA_SIZE}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=area,setsar=1,format=gray`
/** Một dãy khung nhỏ, hai đầu ra: dữ liệu xám `[cg]` và thời điểm từng khung `[ct]` (khung không đều nhau vẫn đo đúng tốc độ) */
const CAMERA_SPLIT = `${CAMERA_CHAIN},split=2[ct]`
const cameraOut = (f: CameraFiles): string[] => ['-fps_mode', 'passthrough', '-f', 'rawvideo', '-y', f.raw, '-map', '[ct]', '-fps_mode', 'passthrough', '-f', 'framecrc', '-y', f.times]

/** Đọc bảng framecrc: cỡ khung + giây của từng khung (hàm thuần) */
export function parseFrameTimes(text: string): { w: number; h: number; times: number[] } | null {
  const size = /#dimensions 0:\s*(\d+)x(\d+)/.exec(text)
  const tb = /#tb 0:\s*(\d+)\/(\d+)/.exec(text)
  if (!size || !tb) return null
  const unit = Number(tb[1]) / Number(tb[2])
  const times: number[] = []
  for (const line of text.split('\n')) {
    if (line[0] === '#' || !line.includes(',')) continue
    const pts = Number(line.split(',')[2])
    if (Number.isFinite(pts)) times.push(pts * unit)
  }
  return { w: Number(size[1]), h: Number(size[2]), times }
}

async function readCamera(f: CameraFiles, durationSec: number, signal?: AbortSignal): Promise<CameraAnalysis | null> {
  try {
    const [raw, text] = await Promise.all([readFile(f.raw), readFile(f.times, 'utf8')])
    const info = parseFrameTimes(text)
    if (!info || !info.times.length) return null
    const { w, h, times } = info
    const track = cameraTracker(w, h)
    const start = times[0]
    let last = -1
    let used = 0
    for (let i = 0; i < times.length && (i + 1) * w * h <= raw.length; i++) {
      const t = times[i] - start
      // quay chậm 120–240 hình/giây: lấy bớt, 50 hình/giây là thừa đủ
      if (last >= 0 && t - last < 0.019) continue
      last = t
      track.push(t, raw.subarray(i * w * h, (i + 1) * w * h))
      // tính trong tiến trình chính: cứ một lúc lại nhường cho việc khác
      if (++used % 24 === 0) {
        await new Promise((r) => setImmediate(r))
        if (signal?.aborted) return null
      }
    }
    return track.done(durationSec || last)
  } catch {
    return null
  } finally {
    await dropCamera(f)
  }
}

/** Đo máy quay riêng một đoạn (clip dài: chỉ đo quanh khoảnh khắc hay, khỏi giải mã cả clip). Lỗi → null */
export async function measureCamera(bins: FfmpegBins, path: string, from: number, len: number, o: { signal?: AbortSignal; hwaccel?: string } = {}): Promise<CameraAnalysis | null> {
  const f = cameraFiles()
  const args = [
    '-skip_frame', 'noref', ...(o.hwaccel ? ['-hwaccel', o.hwaccel] : []), '-ss', from.toFixed(3), '-t', len.toFixed(3), '-i', path, '-an',
    '-filter_complex', `[0:v]${CAMERA_SPLIT}[cg]`, '-map', '[cg]', ...cameraOut(f),
  ]
  try {
    await runCaptureStdout(bins, args, o.signal)
  } catch {
    await dropCamera(f)
    return null
  }
  return readCamera(f, len, o.signal)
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
