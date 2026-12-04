/**
 * Preview hiệu ứng âm thanh: "nướng" cả file nguồn qua chuỗi bộ lọc của hiệu ứng (giống hệt lúc xuất)
 * → file .m4a trong cache, Player phát file này thay cho âm thanh gốc.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, rm, stat } from 'node:fs/promises'
import { renameRetry } from '../fs-retry'
import { join } from 'node:path'
import { audioFxFilters } from '@shared/audiofx'
import type { AudioFxType } from '@shared/schema/project'
import { runFfmpeg, type FfmpegBins } from './ffmpeg'

const inflight = new Map<string, Promise<string>>()

export async function bakeAudioFx(bins: FfmpegBins, cacheDir: string, src: string, fx: AudioFxType): Promise<string> {
  const filters = audioFxFilters(fx)
  if (!filters.length) return src
  const st = await stat(src)
  const key = createHash('sha1').update(`${src}|${st.size}|${Math.round(st.mtimeMs)}|${fx}|${filters.join(',')}`).digest('hex').slice(0, 20)
  const dir = join(cacheDir, 'audiofx')
  const out = join(dir, `${key}.m4a`)
  if (existsSync(out)) return out
  const running = inflight.get(out)
  if (running) return running
  const job = (async (): Promise<string> => {
    await mkdir(dir, { recursive: true })
    const part = join(dir, `${key}.part.m4a`)
    try {
      await runFfmpeg(bins, ['-y', '-i', src, '-vn', '-af', [...filters, 'aformat=sample_rates=48000:channel_layouts=stereo'].join(','), '-c:a', 'aac', '-b:a', '160k', part])
      await renameRetry(part, out)
      return out
    } catch (e) {
      await rm(part, { force: true }).catch(() => undefined)
      throw e
    } finally {
      inflight.delete(out)
    }
  })()
  inflight.set(out, job)
  return job
}
