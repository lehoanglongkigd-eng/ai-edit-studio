/**
 * VIDEO HDR (0.9.4) — điện thoại (iPhone «Video HDR», nhiều máy Android) quay HLG / PQ hệ màu BT.2020 10-bit.
 * App trước đây đọc thẳng như video thường (SDR) → màu nhạt, vùng sáng chói / cháy khi chỉnh thêm.
 * Giờ mọi chỗ giải mã hình bằng FFmpeg (xuất video, proxy xem trước, ảnh thu nhỏ, đo màu tự cân) chuyển HDR → SDR
 * BT.709 bằng zscale + tonemap (đường cong hable, giữ độ đậm màu) — giống màu xem trên điện thoại.
 * FFmpeg không có zscale (bản build lạ) → giữ cách cũ, không lỗi.
 */
import { spawn } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { runFfprobeJson, type FfmpegBins } from './ffmpeg'

export type HdrKind = 'hlg' | 'pq'

/** color_transfer của ffprobe → loại HDR (null = video thường) */
export function hdrKindOf(transfer: string | undefined | null): HdrKind | null {
  const t = (transfer ?? '').toLowerCase()
  if (t === 'arib-std-b67') return 'hlg'
  if (t === 'smpte2084') return 'pq'
  return null
}

/**
 * Chuỗi filter FFmpeg chuyển một luồng HDR (đã thu nhỏ cũng được) về SDR BT.709 yuv420p.
 * Ghi rõ thông số đầu vào (không dựa vào nhãn khung — sau scale / zoompan nhãn có thể mất).
 * HLG: npl 203 (mức trắng chuẩn của HLG) cho độ sáng giống điện thoại; PQ: npl 100.
 */
export function tonemapFilter(kind: HdrKind): string {
  const tin = kind === 'hlg' ? 'arib-std-b67' : 'smpte2084'
  const npl = kind === 'hlg' ? 203 : 100
  return `zscale=tin=${tin}:min=bt2020nc:pin=bt2020:rin=tv:t=linear:npl=${npl},format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p`
}

const filterCheck = new Map<string, Promise<boolean>>()

/** FFmpeg này có zscale + tonemap không (kiểm một lần mỗi file chạy) */
export function canTonemap(bins: FfmpegBins): Promise<boolean> {
  let p = filterCheck.get(bins.ffmpeg)
  if (!p) {
    p = new Promise<boolean>((resolve) => {
      const child = spawn(bins.ffmpeg, ['-hide_banner', '-filters'], { windowsHide: true })
      let out = ''
      child.stdout.on('data', (d: Buffer) => (out += d.toString()))
      child.stderr.resume()
      child.on('error', () => resolve(false))
      child.on('close', () => resolve(/\szscale\s/.test(out) && /\stonemap\s/.test(out)))
    })
    filterCheck.set(bins.ffmpeg, p)
  }
  return p
}

const cache = new Map<string, Promise<HdrKind | null>>()

/** Loại HDR của file video (cache theo đường dẫn + dung lượng + thời điểm sửa). Lỗi đọc → null */
export async function probeHdr(bins: FfmpegBins, path: string): Promise<HdrKind | null> {
  const st = await stat(path).catch(() => null)
  if (!st) return null
  const key = `${path}|${st.size}|${st.mtimeMs}`
  let p = cache.get(key)
  if (!p) {
    p = (async () => {
      try {
        const j = (await runFfprobeJson(bins, ['-select_streams', 'v:0', '-show_entries', 'stream=color_transfer', path])) as { streams?: { color_transfer?: string }[] }
        return hdrKindOf(j.streams?.[0]?.color_transfer)
      } catch {
        return null
      }
    })()
    cache.set(key, p)
    if (cache.size > 2000) cache.delete(cache.keys().next().value as string)
  }
  return p
}

/**
 * Filter chuyển HDR → SDR cho file này, hoặc null (video thường / FFmpeg không hỗ trợ).
 * Dùng cho các lệnh FFmpeg một file (proxy, ảnh thu nhỏ, lấy khung đo màu).
 */
export async function sdrFilterFor(bins: FfmpegBins, path: string): Promise<string | null> {
  const kind = await probeHdr(bins, path)
  if (!kind || !(await canTonemap(bins))) return null
  return tonemapFilter(kind)
}

/** Bảng đường dẫn → loại HDR cho cả dự án (xuất video). Rỗng khi FFmpeg không hỗ trợ tonemap */
export async function hdrMap(bins: FfmpegBins, paths: string[]): Promise<Map<string, HdrKind>> {
  const out = new Map<string, HdrKind>()
  if (!paths.length || !(await canTonemap(bins))) return out
  const uniq = [...new Set(paths)]
  const kinds = await Promise.all(uniq.map((p) => probeHdr(bins, p)))
  uniq.forEach((p, i) => {
    const k = kinds[i]
    if (k) out.set(p, k)
  })
  return out
}
