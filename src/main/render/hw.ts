/**
 * Tăng tốc phần cứng khi xuất video & tạo proxy:
 *  - Mã hoá: macOS → VideoToolbox; Windows → NVIDIA NVENC → Intel Quick Sync → AMD AMF (thử mã hoá thật vài khung để chắc chạy được).
 *  - Giải mã: macOS → VideoToolbox; Windows → NVIDIA: CUDA (NVDEC), máy khác: D3D11VA. File GPU không giải mã được (ProRes,
 *    HEVC 4:2:2…) thì ffmpeg tự giải mã phần mềm; lỗi giữa chừng thì exporter tự chuyển sang giải mã bằng CPU.
 * Kết quả dò được nhớ theo đường dẫn ffmpeg trong suốt phiên chạy app.
 */
import { spawn } from 'node:child_process'
import type { ExportQuality, HwInfo } from '@shared/ipc'
import type { FfmpegBins } from '../media/ffmpeg'

export type HwEncoder = 'h264_videotoolbox' | 'h264_nvenc' | 'h264_qsv' | 'h264_amf'

const CANDIDATES: Record<string, HwEncoder[]> = {
  darwin: ['h264_videotoolbox'],
  win32: ['h264_nvenc', 'h264_qsv', 'h264_amf'],
  linux: ['h264_nvenc', 'h264_qsv'],
}

export const ENCODER_LABEL: Record<HwEncoder, string> = {
  h264_videotoolbox: 'Apple VideoToolbox',
  h264_nvenc: 'NVIDIA NVENC',
  h264_qsv: 'Intel Quick Sync',
  h264_amf: 'AMD AMF',
}

const run = (bin: string, args: string[], timeoutMs = 15_000): Promise<{ code: number | null; out: string }> =>
  new Promise((resolve) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let out = ''
    child.stdout.on('data', (d: Buffer) => (out += d.toString()))
    child.stderr.on('data', (d: Buffer) => (out += d.toString()))
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs)
    child.on('error', () => {
      clearTimeout(timer)
      resolve({ code: -1, out })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, out })
    })
  })

const cache = new Map<string, Promise<HwInfo>>()

/**
 * -hwaccel cho giải mã khi xuất (chỉ áp cho HEVC/ProRes — xem hwDecodable trong graph.ts).
 * (0.9.9) Windows + NVIDIA: NVDEC qua `-hwaccel cuda` thay cho D3D11VA. D3D11VA lỗi «Unable to lock D3D11VA surface» khi nhiều
 * khúc xuất song song cùng giải mã HEVC 4K; NVDEC chạy ổn và nhanh hơn (GTX 1660 Ti, video 30 s 1080×1920 chất lượng chuẩn,
 * footage DJI HEVC 10-bit: ~17 s, so với ~21,7 s khi D3D11VA lỗi rồi lùi về mã hoá phần mềm).
 */
export function hwDecodeFor(platform: NodeJS.Platform, encoder: HwEncoder | null, cudaOk: boolean): string | null {
  if (platform === 'darwin') return 'videotoolbox'
  if (platform !== 'win32') return null
  return encoder === 'h264_nvenc' && cudaOk ? 'cuda' : 'd3d11va'
}

/** Dò bộ mã hoá/giải mã phần cứng dùng được trên máy này */
export function detectHw(bins: FfmpegBins, platform: NodeJS.Platform = process.platform): Promise<HwInfo> {
  const key = `${bins.ffmpeg}|${platform}`
  let p = cache.get(key)
  if (!p) {
    p = (async (): Promise<HwInfo> => {
      const list = await run(bins.ffmpeg, ['-hide_banner', '-encoders'])
      const tried: string[] = []
      let encoder: HwEncoder | null = null
      for (const enc of CANDIDATES[platform] ?? []) {
        if (!list.out.includes(enc)) continue
        tried.push(enc)
        // mã hoá thử 10 khung — có trong bản ffmpeg chưa chắc có GPU/driver tương ứng
        const r = await run(bins.ffmpeg, ['-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=gray:s=640x360:r=25', '-frames:v', '10', ...encoderArgs(enc, 'draft', 640, 360), '-f', 'null', '-'])
        if (r.code === 0) {
          encoder = enc
          break
        }
      }
      // máy NVIDIA: thử tạo thiết bị CUDA — được thì giải mã bằng NVDEC
      const cudaOk =
        platform === 'win32' &&
        encoder === 'h264_nvenc' &&
        (await run(bins.ffmpeg, ['-hide_banner', '-v', 'error', '-init_hw_device', 'cuda=cu', '-f', 'lavfi', '-i', 'color=c=gray:s=64x64:r=25', '-frames:v', '1', '-f', 'null', '-'])).code === 0
      const decode = hwDecodeFor(platform, encoder, cudaOk)
      return { encoder, encoderLabel: encoder ? ENCODER_LABEL[encoder] : null, decode, tried }
    })()
    cache.set(key, p)
  }
  return p
}

/** Tham số mã hoá H.264 cho bộ mã hoá phần cứng (bitrate theo độ phân giải: 1080p chuẩn ≈ 12 Mbps) */
export function encoderArgs(enc: HwEncoder, quality: ExportQuality, width: number, height: number): string[] {
  const px = Math.max(0.25, (width * height) / (1920 * 1080))
  const mbps = { draft: 6, standard: 12, high: 20 }[quality] * px
  const br = `${Math.round(mbps * 10) / 10}M`
  const max = `${Math.round(mbps * 15) / 10}M`
  switch (enc) {
    case 'h264_videotoolbox':
      return ['-c:v', enc, '-b:v', br, '-maxrate', max, '-bufsize', max, '-allow_sw', '1', '-profile:v', 'high']
    case 'h264_nvenc': {
      const cq = { draft: '28', standard: '21', high: '18' }[quality]
      const preset = { draft: 'p1', standard: 'p4', high: 'p6' }[quality]
      return ['-c:v', enc, '-preset', preset, '-rc', 'vbr', '-cq', cq, '-b:v', br, '-maxrate', max, '-profile:v', 'high']
    }
    case 'h264_qsv': {
      const gq = { draft: '28', standard: '22', high: '19' }[quality]
      return ['-c:v', enc, '-preset', quality === 'high' ? 'slow' : 'veryfast', '-global_quality', gq, '-look_ahead', '0']
    }
    case 'h264_amf': {
      const qp = { draft: '28', standard: '22', high: '19' }[quality]
      return ['-c:v', enc, '-quality', quality === 'high' ? 'quality' : 'speed', '-rc', 'cqp', '-qp_i', qp, '-qp_p', qp, '-qp_b', qp]
    }
  }
}

/** Tham số mã hoá phần mềm (libx264) — luôn chạy được */
export function softwareArgs(quality: ExportQuality): string[] {
  const preset = { draft: 'ultrafast', standard: 'veryfast', high: 'medium' }[quality]
  const crf = { draft: '28', standard: '21', high: '18' }[quality]
  return ['-c:v', 'libx264', '-preset', preset, '-crf', crf]
}
