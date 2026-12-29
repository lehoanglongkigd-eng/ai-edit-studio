/** (0.16) ẢNH NHỎ CHỤP TỪ MỘT CLIP, giữ trên đĩa để lần sau có ngay. Giao diện trên PC và trang điện thoại dùng chung */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { paths } from '../store'
import { renameRetry } from '../fs-retry'
import { runFfmpegCapture, type FfmpegBins } from './ffmpeg'
import { sdrFilterFor } from './hdr'
import { limiter, makeThumbnail, probeMedia } from './probe'

/** thumbnail / sóng âm: giao diện gọi một lần mỗi ô media → mở thư mục hàng trăm clip đẻ hàng trăm ffmpeg cùng lúc (hết RAM trên máy 8 GB) — xếp hàng, tối đa 3 */
export const heavy = limiter(3)

/**
 * (0.18) bản nhỏ của một clip để xem trước khi rê chuột: chỉ cần tới khi giao diện không phát thẳng được file gốc (card hình không giải mã
 * HEVC, đuôi file lạ). Tám giây kể từ giây `sec`, không tiếng; null = không làm được
 */
export async function peekFile(bins: () => Promise<FfmpegBins>, src: string, sec = 0): Promise<string | null> {
  try {
    const st = await stat(src)
    const dir = join(paths.cache, 'peek')
    const from = sec > 0 ? Math.round(sec * 10) / 10 : 0
    const out = join(dir, `${createHash('sha1').update(`${src}|${st.size}|${st.mtimeMs}|${from}|2`).digest('hex').slice(0, 20)}.mp4`)
    if (existsSync(out)) return out
    await heavy(async () => {
      if (existsSync(out)) return
      await mkdir(dir, { recursive: true })
      const b = await bins()
      const sdr = await sdrFilterFor(b, src)
      const tmp = `${out}.${process.pid}.tmp`
      try {
        await runFfmpegCapture(b, ['-y', '-loglevel', 'error', ...(from ? ['-ss', String(from)] : []), '-skip_frame', 'noref', '-i', src, '-t', '8', '-an', '-vf', `scale=360:-2${sdr ? `,${sdr}` : ''},format=yuv420p`, '-r', '24', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '27', '-movflags', '+faststart', '-f', 'mp4', tmp])
        await renameRetry(tmp, out)
      } finally {
        await rm(tmp, { force: true }).catch(() => undefined)
      }
    })
    return existsSync(out) ? out : null
  } catch {
    return null
  }
}

/** trả đường dẫn file ảnh; null = không chụp được (file hỏng, đã xoá, chỉ có tiếng) */
export async function thumbFile(bins: () => Promise<FfmpegBins>, src: string, atSec?: number, width = 320): Promise<string | null> {
  try {
    const st = await stat(src)
    const wide = Math.min(1280, Math.max(96, Math.round(width)))
    // cỡ 320 giữ nguyên khoá cũ để không phải trích lại
    const key = createHash('sha1').update(`${src}|${st.size}|${st.mtimeMs}|${atSec ?? 0.5}|sdr${wide === 320 ? '' : `|${wide}`}`).digest('hex').slice(0, 20) // |sdr (0.9.4): ảnh HDR làm lại đúng màu
    const dir = join(paths.cache, 'thumbs')
    const out = join(dir, `${key}.jpg`)
    if (existsSync(out)) return out
    const ok = await heavy(async () => {
      if (existsSync(out)) return true
      await mkdir(dir, { recursive: true })
      const b = await bins()
      const pr = await probeMedia(b, src)
      if (pr.kind === 'audio') return false
      await makeThumbnail(b, src, out, pr.kind, atSec ?? Math.min(1, (pr.meta.duration ?? 0) / 2e6), wide)
      // giây xin nằm ngoài clip thì ffmpeg không ra ảnh nào mà cũng không báo lỗi
      return existsSync(out)
    })
    return ok ? out : null
  } catch {
    return null
  }
}
