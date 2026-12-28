/** (0.16) ẢNH NHỎ CHỤP TỪ MỘT CLIP, giữ trên đĩa để lần sau có ngay. Giao diện trên PC và trang điện thoại dùng chung */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { paths } from '../store'
import type { FfmpegBins } from './ffmpeg'
import { limiter, makeThumbnail, probeMedia } from './probe'

/** thumbnail / sóng âm: giao diện gọi một lần mỗi ô media → mở thư mục hàng trăm clip đẻ hàng trăm ffmpeg cùng lúc (hết RAM trên máy 8 GB) — xếp hàng, tối đa 3 */
export const heavy = limiter(3)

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
