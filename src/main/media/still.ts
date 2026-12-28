/** (0.17) MỘT KHUNG HÌNH CỦA DỰ ÁN, ghép thẳng từ file gốc bằng FFmpeg, không chữ, không hiệu ứng. Dùng để xem chỗ trống dán nhãn và làm ảnh bìa */
import { spawn } from 'node:child_process'
import type { Asset, Project } from '@shared/schema/project'
import { layersAt, type SeenLayer } from '@shared/timeline/view'
import type { FfmpegBins } from './ffmpeg'
import { sdrFilterFor } from './hdr'

/** lệnh ghép các lớp lên khung w×h (hàm thuần); `sdr` = bộ đổi màu cho từng lớp quay HDR */
export function stillArgs(p: Pick<Project, 'settings'>, layers: (SeenLayer & { path: string; sdr?: string | null })[], size: { w: number; h: number }): string[] {
  const k = size.w / p.settings.width
  const box = (v: number): number => Math.max(2, Math.round(v * k))
  const parts = layers.map((l, i) => {
    const [w, h] = [box(l.rect.w), box(l.rect.h)]
    // hình nhỏ thì thu lại trước rồi mới đổi màu cho nhanh
    const scale = `scale=${w}:${h}:flags=${size.w < 400 ? 'area' : 'lanczos'}`
    // tua tới giữa file thì khung đầu không đúng mốc 0, để nguyên là lớp này hiện muộn và khung hình đen
    return `[${i + 1}:v]setpts=PTS-STARTPTS,${l.sdr ? (w < 1200 ? `${scale},${l.sdr}` : `${l.sdr},${scale}`) : scale},setsar=1[l${i}];[${i ? `b${i - 1}` : '0:v'}][l${i}]overlay=${Math.round(l.rect.x * k)}:${Math.round(l.rect.y * k)}:eof_action=repeat[b${i}]`
  })
  return [
    '-hide_banner', '-nostdin', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', `color=black:s=${size.w}x${size.h}:d=1:r=1`,
    ...layers.flatMap((l) => [...(l.still ? [] : ['-ss', l.sec.toFixed(3)]), '-i', l.path]),
    '-filter_complex', parts.join(';'), '-map', `[b${layers.length - 1}]`, '-frames:v', '1',
  ]
}

const run = (bin: string, args: string[], signal?: AbortSignal): Promise<Buffer> =>
  new Promise((done, fail) => {
    const child = spawn(bin, args, { windowsHide: true })
    const out: Buffer[] = []
    let err = ''
    child.stdout.on('data', (d: Buffer) => out.push(d))
    child.stderr.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-1200)))
    const stop = (): void => void child.kill('SIGKILL')
    signal?.addEventListener('abort', stop, { once: true })
    child.on('error', fail)
    child.on('close', (code) => {
      signal?.removeEventListener('abort', stop)
      if (code === 0 && !signal?.aborted) done(Buffer.concat(out))
      else fail(new Error(err.trim().split('\n').pop() || 'Không đọc được khung hình.'))
    })
  })

export interface StillSource {
  bins: FfmpegBins
  /** đường dẫn thật của file; null = không còn trên máy */
  path(a: Asset): string | null
  signal?: AbortSignal
}

/** `out` = ghi ra ảnh; bỏ trống = trả điểm ảnh RGB thô. Không có hình nào ở giây đó → null */
export async function stillOf(p: Project, sec: number, size: { w: number; h: number }, s: StillSource, out?: string): Promise<Buffer | null> {
  const layers = await Promise.all(
    layersAt(p, sec).flatMap((l) => {
      const path = s.path(l.asset)
      return path ? [(async () => ({ ...l, path, sdr: l.still ? null : await sdrFilterFor(s.bins, path).catch(() => null) }))()] : []
    }),
  )
  if (!layers.length) return null
  const args = stillArgs(p, layers, size)
  const pic = await run(s.bins.ffmpeg, out ? [...args, '-q:v', '2', out] : [...args, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], s.signal)
  return out || pic.length >= size.w * size.h * 3 ? pic : null
}
