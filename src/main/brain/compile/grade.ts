/**
 * CHỈNH MÀU TỰ ĐỘNG — hàm thuần ở main (không đăng ký IPC; handler gọi vào đây):
 *  - autoBalanceColors: cân sáng / cân trắng / tương phản từng clip hình về trung tính.
 *  - matchReferenceColor: so thống kê màu của clip mẫu với dự án → bộ chỉnh màu toàn bài.
 * Lấy mẫu vài khung 48×48 RGB qua FFmpeg (rawvideo) → nhanh (~1–2 giây cho 20 clip), không cache.
 * Mọi hệ số dùng đúng công thức của @shared/color (wbGains, đường cong, ma trận bão hoà) để kết quả
 * áp vào Preview/Export ra đúng hướng đã đo.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { channelCurve, isNeutralColor, satHueMatrix } from '@shared/color'
import { isAbsolutePath } from '@shared/paths'
import type { Asset, ColorAdjust, Project, VisualClip } from '@shared/schema/project'
import { CancelledError, type FfmpegBins } from '../../media/ffmpeg'
import { mapLimit, probeMedia } from '../../media/probe'

/** Cạnh khung lấy mẫu (pixel) */
const SIDE = 48
const FRAME_BYTES = SIDE * SIDE * 3
/** Số tiến trình FFmpeg chạy song song */
const PARALLEL = 6

export interface GradeOptions {
  /** đổi đường dẫn asset (tương đối so với thư mục dự án) ra tuyệt đối; mặc định dùng nguyên `asset.path` */
  resolvePath?: (a: Asset) => string
}

/** Thống kê màu của khung hình (giá trị 0..1, theo sRGB) */
export interface RgbStats {
  r: number
  g: number
  b: number
  /** độ sáng trung bình (Rec.709) */
  luma: number
  /** độ lệch chuẩn độ sáng ≈ tương phản */
  contrast: number
  /** độ đậm màu: khoảng cách trung bình tới xám (theo trọng số của ma trận bão hoà) */
  chroma: number
  /** số khung đã gộp */
  n: number
}

const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v))
const r3 = (v: number): number => Math.round(v * 1000) / 1000
/** bỏ hiệu chỉnh quá nhỏ (tránh "chỉnh" vô nghĩa) */
const dz = (v: number, eps: number): number => (Math.abs(v) < eps ? 0 : v)

/** Thống kê màu từ ảnh RGB24 thô; `color` = bộ chỉnh màu đang áp cho clip (tính màu SAU chỉnh) */
export function rgbStats(buf: Uint8Array, color?: ColorAdjust | null): RgbStats {
  const n = Math.floor(buf.length / 3)
  if (!n) return { r: 0.5, g: 0.5, b: 0.5, luma: 0.5, contrast: 0.2, chroma: 0.1, n: 0 }
  const adj = color && !isNeutralColor(color)
  const lut = adj ? ([0, 1, 2] as const).map((ch) => Float32Array.from({ length: 256 }, (_, v) => channelCurve(color, ch, v / 255))) : null
  const m = adj ? satHueMatrix(color) : null
  let sr = 0
  let sg = 0
  let sb = 0
  let sl = 0
  let sl2 = 0
  let sc = 0
  for (let i = 0; i < n; i++) {
    let r = buf[i * 3] / 255
    let g = buf[i * 3 + 1] / 255
    let b = buf[i * 3 + 2] / 255
    if (lut && m) {
      const cr = lut[0][buf[i * 3]]
      const cg = lut[1][buf[i * 3 + 1]]
      const cb = lut[2][buf[i * 3 + 2]]
      r = clamp(m[0] * cr + m[1] * cg + m[2] * cb, 0, 1)
      g = clamp(m[3] * cr + m[4] * cg + m[5] * cb, 0, 1)
      b = clamp(m[6] * cr + m[7] * cg + m[8] * cb, 0, 1)
    }
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b
    const gray = 0.213 * r + 0.715 * g + 0.072 * b
    sr += r
    sg += g
    sb += b
    sl += l
    sl2 += l * l
    sc += Math.hypot(r - gray, g - gray, b - gray)
  }
  const luma = sl / n
  return { r: sr / n, g: sg / n, b: sb / n, luma, contrast: Math.sqrt(Math.max(0, sl2 / n - luma * luma)), chroma: sc / n, n: 1 }
}

/** Gộp thống kê nhiều khung (trung bình) */
export function mergeStats(list: RgbStats[]): RgbStats | null {
  const ok = list.filter((s) => s.n > 0)
  if (!ok.length) return null
  const avg = (k: keyof RgbStats): number => ok.reduce((a, s) => a + s[k] * s.n, 0) / ok.reduce((a, s) => a + s.n, 0)
  return { r: avg('r'), g: avg('g'), b: avg('b'), luma: avg('luma'), contrast: avg('contrast'), chroma: avg('chroma'), n: ok.reduce((a, s) => a + s.n, 0) }
}

/** Độ sáng trung bình mục tiêu khi cân sáng */
export const TARGET_LUMA = 0.47
/** Độ tương phản (độ lệch chuẩn độ sáng) mục tiêu */
export const TARGET_CONTRAST = 0.2

/**
 * Hiệu chỉnh đưa một clip về trung tính: phơi sáng (độ sáng TB ≈ 0.47), cân trắng kiểu "gray-world"
 * (giải ngược wbGains để R ≈ G ≈ B), tương phản (độ lệch chuẩn ≈ 0.2). Chỉ áp một phần độ lệch & giới hạn
 * nhẹ để không phá chủ ý của cảnh quay (hoàng hôn, đèn vàng…).
 */
export function balanceFromStats(s: RgbStats): ColorAdjust {
  // phơi sáng (stop): 70% độ lệch, tối đa +1 / −0.8
  let exposure = 0
  if (s.luma > 0.005) {
    const ev = Math.log2(TARGET_LUMA / s.luma)
    exposure = Math.abs(ev) > 0.12 ? clamp(ev * 0.7, -0.8, 1) : 0
  } else exposure = 1
  // cân trắng: ln r + ln gR = ln g + ln gG = ln b + ln gB với gR≈1+0.1T+0.04t, gG≈1−0.07t, gB≈1−0.12T+0.04t
  let temperature = 0
  let tint = 0
  if (s.luma > 0.04 && Math.min(s.r, s.g, s.b) > 0.01) {
    const lr = Math.log(s.r)
    const lg = Math.log(s.g)
    const lb = Math.log(s.b)
    const T = (lb - lr) / 0.22
    const t = (lg - lr - 0.1 * T) / 0.11
    temperature = dz(clamp(T * 0.6, -0.6, 0.6), 0.03)
    tint = dz(clamp(t * 0.6, -0.4, 0.4), 0.03)
  }
  // tương phản: chỉ khi khung có chi tiết (ảnh một màu thì độ lệch chuẩn ≈ 0)
  const contrast = s.contrast > 0.03 ? 1 + dz(clamp(Math.sqrt(TARGET_CONTRAST / s.contrast), 0.88, 1.2) - 1, 0.03) : 1
  // tương phản xoay quanh 0.5 làm lệch độ sáng TB → bù lại bằng độ sáng
  const m1 = Math.min(1, s.luma * Math.pow(2, exposure))
  const brightness = clamp((m1 - 0.5) * (1 - contrast), -0.15, 0.15)
  return { brightness: r3(brightness), contrast: r3(contrast), saturation: 1, exposure: r3(exposure), temperature: r3(temperature), tint: r3(tint) }
}

/** Bộ chỉnh màu toàn bài đưa thống kê `proj` (dự án) tiến về `ref` (clip mẫu): độ sáng, tương phản, bão hoà, nhiệt độ */
export function matchFromStats(proj: RgbStats, ref: RgbStats, amount = 0.85): ColorAdjust {
  const contrast = proj.contrast > 0.02 && ref.contrast > 0.005 ? clamp(1 + (ref.contrast / proj.contrast - 1) * amount, 0.7, 1.5) : 1
  const saturation = proj.chroma > 0.02 ? clamp(1 + (ref.chroma / proj.chroma - 1) * amount, 0.4, 1.6) : 1
  let temperature = 0
  if (Math.min(proj.r, proj.b, ref.r, ref.b) > 0.01) {
    const warmth = (s: RgbStats): number => Math.log(s.r / s.b)
    temperature = clamp(((warmth(ref) - warmth(proj)) / 0.22) * amount, -0.7, 0.7)
  }
  const afterContrast = (proj.luma - 0.5) * contrast + 0.5
  const brightness = clamp((ref.luma - afterContrast) * amount, -0.3, 0.3)
  return { brightness: r3(dz(brightness, 0.01)), contrast: r3(dz(contrast - 1, 0.02) + 1), saturation: r3(dz(saturation - 1, 0.02) + 1), temperature: r3(dz(temperature, 0.02)) }
}

// ───────── lấy mẫu khung hình ─────────

/** Đọc 1 khung RGB24 48×48 (t = null: ảnh tĩnh) — null nếu không đọc được (VD: quá cuối file) */
function rawFrame(bins: FfmpegBins, path: string, t: number | null, signal?: AbortSignal): Promise<Buffer | null> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve(null)
    const seek = t !== null ? ['-ss', Math.max(0, t).toFixed(3)] : []
    const child = spawn(
      bins.ffmpeg,
      ['-hide_banner', '-nostdin', '-loglevel', 'error', ...seek, '-i', path, '-an', '-sn', '-frames:v', '1', '-vf', `scale=${SIDE}:${SIDE}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'],
      { windowsHide: true },
    )
    const out: Buffer[] = []
    child.stdout.on('data', (d: Buffer) => out.push(d))
    child.stderr.resume()
    const onAbort = (): void => void child.kill('SIGKILL')
    signal?.addEventListener('abort', onAbort, { once: true })
    child.on('error', () => resolve(null))
    child.on('close', () => {
      signal?.removeEventListener('abort', onAbort)
      const b = Buffer.concat(out)
      resolve(b.length >= FRAME_BYTES ? b.subarray(0, FRAME_BYTES) : null)
    })
  })
}

interface FrameJob {
  key: string
  path: string
  /** giây trong file nguồn; null = ảnh tĩnh */
  t: number | null
  color?: ColorAdjust
}

/** Các clip hình (video/ảnh) trên track chính & lớp phủ, theo thứ tự thời gian, có file đọc được */
function visualClips(p: Project, opts: GradeOptions): { clip: VisualClip; asset: Asset; path: string }[] {
  const assets = new Map(p.assets.map((a) => [a.id, a]))
  const out: { clip: VisualClip; asset: Asset; path: string }[] = []
  for (const track of p.tracks) {
    if (track.type !== 'video' || (track.role !== 'main' && track.role !== 'overlay')) continue
    for (const c of track.clips) {
      if (!c.enabled || (c.type !== 'video' && c.type !== 'image')) continue
      const asset = assets.get(c.assetId)
      if (!asset || asset.origin.type === 'placeholder') continue
      const path = opts.resolvePath ? opts.resolvePath(asset) : asset.path
      if (!isAbsolutePath(path) || !existsSync(path)) continue
      out.push({ clip: c, asset, path })
    }
  }
  return out.sort((a, b) => a.clip.start - b.clip.start)
}

/** Mốc lấy mẫu (giây trong file nguồn) ở các phần `fracs` của clip trên timeline */
function clipTimes(clip: VisualClip, asset: Asset, fracs: number[]): (number | null)[] {
  if (clip.type !== 'video') return [null]
  const max = asset.meta.duration ? asset.meta.duration / 1e6 - 0.05 : Number.POSITIVE_INFINITY
  return fracs.map((f) => Math.max(0, Math.min(max, (clip.sourceIn + f * clip.duration * clip.speed) / 1e6)))
}

async function sampleStats(bins: FfmpegBins, jobs: FrameJob[], signal?: AbortSignal): Promise<Map<string, RgbStats[]>> {
  const res = await mapLimit(jobs, PARALLEL, async (j) => {
    const buf = await rawFrame(bins, j.path, j.t, signal)
    return buf ? rgbStats(buf, j.color) : null
  })
  if (signal?.aborted) throw new CancelledError()
  const by = new Map<string, RgbStats[]>()
  jobs.forEach((j, i) => {
    const s = res[i]
    if (!s) return
    const list = by.get(j.key) ?? []
    list.push(s)
    by.set(j.key, list)
  })
  return by
}

/** Chọn đều tối đa `n` phần tử */
const pickEven = <T>(arr: T[], n: number): T[] => (arr.length <= n ? arr : Array.from({ length: n }, (_, i) => arr[Math.floor(((i + 0.5) * arr.length) / n)]))

/**
 * Tự cân màu: với mỗi clip video/ảnh trên track chính & lớp phủ, lấy mẫu 2–3 khung của FILE GỐC → hiệu chỉnh
 * phơi sáng / nhiệt độ / sắc độ / tương phản (+ độ sáng bù) về trung tính. Trả về clipId → ColorAdjust
 * (giá trị tuyệt đối cho các khoá đó; nơi gọi gộp vào màu sẵn có của clip).
 */
export async function autoBalanceColors(project: Project, bins: FfmpegBins, signal?: AbortSignal, opts: GradeOptions = {}): Promise<Record<string, ColorAdjust>> {
  const clips = visualClips(project, opts)
  const fracs = clips.length > 12 ? [0.3, 0.7] : [0.2, 0.5, 0.8]
  const jobs: FrameJob[] = clips.flatMap(({ clip, asset, path }) => clipTimes(clip, asset, fracs).map((t) => ({ key: clip.id, path, t })))
  const by = await sampleStats(bins, jobs, signal)
  const out: Record<string, ColorAdjust> = {}
  for (const { clip } of clips) {
    const s = mergeStats(by.get(clip.id) ?? [])
    if (s) out[clip.id] = balanceFromStats(s)
  }
  return out
}

/**
 * Khớp màu theo clip mẫu: so thống kê (sau khi áp màu riêng của từng clip) của tối đa 20 clip dự án với
 * ~6 khung của video mẫu → bộ chỉnh màu toàn bài (độ sáng, tương phản, bão hoà, nhiệt độ).
 */
export async function matchReferenceColor(project: Project, referencePath: string, bins: FfmpegBins, signal?: AbortSignal, opts: GradeOptions = {}): Promise<ColorAdjust> {
  const pr = await probeMedia(bins, referencePath)
  if (pr.kind === 'audio') throw new Error('Clip mẫu phải là video hoặc ảnh.')
  const refDur = (pr.meta.duration ?? 0) / 1e6
  const refTimes: (number | null)[] = pr.kind === 'image' || refDur <= 0.2 ? [null] : Array.from({ length: 6 }, (_, i) => refDur * (0.05 + (0.9 * (i + 0.5)) / 6))
  const ref = await referenceStats(bins, referencePath, refTimes, signal)
  if (!ref) throw new Error('Không đọc được khung hình của clip mẫu.')
  return matchProjectToStats(project, ref, bins, signal, opts)
}

/** Thống kê màu của một clip mẫu tại các mốc (giây; null = ảnh tĩnh) — null nếu không đọc được khung nào */
export async function referenceStats(bins: FfmpegBins, path: string, times: (number | null)[], signal?: AbortSignal): Promise<RgbStats | null> {
  const by = await sampleStats(bins, times.map((t) => ({ key: '#ref', path, t })), signal)
  return mergeStats(by.get('#ref') ?? [])
}

/** «Edit theo mẫu»: khớp màu dự án theo thống kê màu đã lưu của mẫu (không cần file clip mẫu) */
export async function matchProjectToStats(project: Project, ref: RgbStats, bins: FfmpegBins, signal?: AbortSignal, opts: GradeOptions = {}): Promise<ColorAdjust> {
  const clips = pickEven(visualClips(project, opts), 20)
  if (!clips.length) throw new Error('Dự án chưa có clip hình (video/ảnh) nào để khớp màu.')
  const jobs: FrameJob[] = clips.flatMap(({ clip, asset, path }) => clipTimes(clip, asset, [0.3, 0.7]).map((t) => ({ key: '#proj', path, t, color: clip.color })))
  const by = await sampleStats(bins, jobs, signal)
  const proj = mergeStats(by.get('#proj') ?? [])
  if (!proj) throw new Error('Không đọc được khung hình nào của dự án.')
  return matchFromStats(proj, ref)
}
