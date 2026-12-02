import { readdir, stat } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import type { ProbeResult } from '@shared/ipc'
import type { AssetKind } from '@shared/schema/project'
import { decodePcmMono, runFfmpegCapture, runFfprobeJson, type FfmpegBins } from './ffmpeg'

export const VIDEO_EXTS = new Set(['.mp4', '.mov', '.m4v', '.mkv', '.webm', '.avi', '.mts', '.m2ts'])
export const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.gif', '.tif', '.tiff'])
export const AUDIO_EXTS = new Set(['.mp3', '.wav', '.m4a', '.aac', '.flac', '.ogg', '.opus', '.aiff', '.aif'])

export function kindFromExt(path: string): AssetKind | null {
  const e = extname(path).toLowerCase()
  if (VIDEO_EXTS.has(e)) return 'video'
  if (IMAGE_EXTS.has(e)) return 'image'
  if (AUDIO_EXTS.has(e)) return 'audio'
  return null
}

interface FfStream {
  codec_type?: string
  codec_name?: string
  width?: number
  height?: number
  avg_frame_rate?: string
  r_frame_rate?: string
  nb_frames?: string
  disposition?: { attached_pic?: number }
  tags?: { rotate?: string }
  side_data_list?: { rotation?: number }[]
}
interface FfProbe {
  streams?: FfStream[]
  format?: { duration?: string; format_name?: string; size?: string }
}

const parseRate = (r?: string): number | undefined => {
  if (!r) return undefined
  const [a, b] = r.split('/').map(Number)
  const v = b ? a / b : a
  return Number.isFinite(v) && v > 0 && v < 1000 ? Math.round(v * 1000) / 1000 : undefined
}

export async function probeMedia(bins: FfmpegBins, path: string): Promise<ProbeResult> {
  const j = (await runFfprobeJson(bins, ['-show_format', '-show_streams', path])) as FfProbe
  const streams = j.streams ?? []
  const v = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic)
  const a = streams.find((s) => s.codec_type === 'audio')
  const extKind = kindFromExt(path)
  const fmt = j.format?.format_name ?? ''
  const stillCodec = v && /^(png|mjpeg|webp|bmp|tiff|gif)$/.test(v.codec_name ?? '')
  const isImage = extKind === 'image' || (Boolean(stillCodec) && !a && (/image2|_pipe/.test(fmt) || Number(v?.nb_frames ?? 0) <= 1))
  const kind: AssetKind = isImage ? 'image' : v ? 'video' : a ? 'audio' : (() => {
    throw new Error(`Không đọc được media: ${basename(path)}`)
  })()
  const durSec = Number(j.format?.duration)
  let width = v?.width
  let height = v?.height
  const rot = Math.abs(Number(v?.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? v?.tags?.rotate ?? 0)) % 180
  if (rot === 90 && width && height) [width, height] = [height, width]
  return {
    path,
    kind,
    meta: {
      duration: kind !== 'image' && Number.isFinite(durSec) && durSec > 0 ? Math.round(durSec * 1e6) : undefined,
      width: kind !== 'audio' ? width : undefined,
      height: kind !== 'audio' ? height : undefined,
      fps: kind === 'video' ? parseRate(v?.avg_frame_rate) ?? parseRate(v?.r_frame_rate) : undefined,
      hasAudio: Boolean(a),
      hasVideo: kind !== 'audio',
      codec: (kind === 'audio' ? a?.codec_name : v?.codec_name) ?? undefined,
      sizeBytes: j.format?.size ? Number(j.format.size) : undefined,
    },
  }
}

/** Chạy giới hạn song song */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i], i)
    }
  })
  await Promise.all(workers)
  return out
}

/** Quét đệ quy thư mục media (bỏ file ẩn), sắp xếp tự nhiên 1,2,…,10 */
export async function scanMediaFolder(folder: string, maxDepth = 5): Promise<string[]> {
  const out: string[] = []
  async function walk(dir: string, depth: number): Promise<void> {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue
      const full = join(dir, e.name)
      if (e.isDirectory()) {
        if (depth < maxDepth) await walk(full, depth + 1)
      } else if (kindFromExt(e.name)) {
        out.push(full)
      }
    }
  }
  const st = await stat(folder)
  if (st.isDirectory()) await walk(folder, 0)
  return out.sort((x, y) => x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' }))
}

export async function makeThumbnail(bins: FfmpegBins, src: string, out: string, kind: AssetKind, atSec = 0.5, width = 320): Promise<void> {
  const seek = kind === 'video' ? ['-ss', String(Math.max(0, atSec))] : []
  await runFfmpegCapture(bins, ['-loglevel', 'error', ...seek, '-i', src, '-frames:v', '1', '-vf', `scale=${width}:-2`, '-q:v', '5', out])
}

/** Dạng sóng: `perSec` đỉnh mỗi giây, giá trị 0..1 */
export async function computeWaveform(bins: FfmpegBins, src: string, perSec = 25): Promise<number[]> {
  const rate = 8000
  const pcm = await decodePcmMono(bins, src, rate)
  const bucket = Math.max(1, Math.floor(rate / perSec))
  const peaks: number[] = []
  for (let i = 0; i < pcm.length; i += bucket) {
    let m = 0
    const end = Math.min(pcm.length, i + bucket)
    for (let k = i; k < end; k++) {
      const v = Math.abs(pcm[k])
      if (v > m) m = v
    }
    peaks.push(Math.round((m / 32768) * 1000) / 1000)
  }
  return peaks
}

/** Khoảng lặng trong file âm thanh (giây) — dùng để căn ranh giới phân cảnh khi không có ASR */
export async function detectSilences(
  bins: FfmpegBins,
  src: string,
  noiseDb = -35,
  minDur = 0.25,
): Promise<{ start: number; end: number }[]> {
  const log = await runFfmpegCapture(bins, ['-i', src, '-vn', '-af', `silencedetect=noise=${noiseDb}dB:d=${minDur}`, '-f', 'null', '-'])
  const out: { start: number; end: number }[] = []
  let cur: number | null = null
  for (const line of log.split('\n')) {
    const s = /silence_start:\s*(-?[\d.]+)/.exec(line)
    if (s) cur = Math.max(0, Number(s[1]))
    const e = /silence_end:\s*([\d.]+)/.exec(line)
    if (e && cur !== null) {
      out.push({ start: cur, end: Number(e[1]) })
      cur = null
    }
  }
  return out
}

/** Phát hiện điểm cắt cảnh trong video tham chiếu (giây) */
export async function detectSceneCuts(bins: FfmpegBins, src: string, threshold = 0.32, signal?: AbortSignal): Promise<number[]> {
  const log = await runFfmpegCapture(
    bins,
    ['-i', src, '-an', '-vf', `scale=320:-2,select='gt(scene,${threshold})',showinfo`, '-f', 'null', '-'],
    signal,
  )
  const cuts: number[] = []
  for (const line of log.split('\n')) {
    if (!line.includes('Parsed_showinfo')) continue
    const m = /pts_time:\s*([\d.]+)/.exec(line)
    if (m) cuts.push(Number(m[1]))
  }
  return cuts
}
