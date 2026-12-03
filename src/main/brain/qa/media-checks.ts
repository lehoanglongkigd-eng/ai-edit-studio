/**
 * KIỂM TRA HÌNH THẬT (FFmpeg): đoạn đứng hình (freezedetect) và đoạn đen (blackdetect) trong các clip video
 * đã đặt lên timeline. Chạy ở 160px, song song 3 — vài giây cho cả bản dựng.
 */
import type { QaProblem } from '@shared/brain/report'
import type { Project } from '@shared/schema/project'
import { mapLimit } from '../../media/probe'
import { runFfmpegCapture, type FfmpegBins } from '../../media/ffmpeg'

export interface Interval {
  start: number
  end: number
}

/** Đọc log freezedetect/blackdetect → các khoảng (giây, tính từ đầu đoạn) */
export function parseDetect(log: string, dur: number): { freeze: Interval[]; black: Interval[] } {
  const freeze: Interval[] = []
  const black: Interval[] = []
  let fs: number | null = null
  for (const line of log.split('\n')) {
    const a = /freeze_start: ([\d.]+)/.exec(line)
    if (a) fs = Number(a[1])
    const b = /freeze_end: ([\d.]+)/.exec(line)
    if (b && fs !== null) {
      freeze.push({ start: fs, end: Number(b[1]) })
      fs = null
    }
    const c = /black_start:([\d.]+)\s+black_end:([\d.]+)/.exec(line)
    if (c) black.push({ start: Number(c[1]), end: Number(c[2]) })
  }
  if (fs !== null) freeze.push({ start: fs, end: dur })
  return { freeze, black }
}

export async function mediaChecks(project: Project, bins: FfmpegBins, resolvePath: (path: string) => string, signal?: AbortSignal): Promise<QaProblem[]> {
  const assets = new Map(project.assets.map((a) => [a.id, a]))
  const clips = project.tracks
    .filter((t) => t.type === 'video')
    .flatMap((t) => t.clips)
    .filter((c) => c.type === 'video' && c.duration >= 1_000_000)
  const out: QaProblem[] = []
  await mapLimit(clips, 3, async (c) => {
    if (c.type !== 'video') return
    const a = assets.get(c.assetId)
    if (!a) return
    const dur = (c.duration * c.speed) / 1e6
    try {
      const log = await runFfmpegCapture(
        bins,
        ['-loglevel', 'info', '-ss', (c.sourceIn / 1e6).toFixed(3), '-t', dur.toFixed(3), '-i', resolvePath(a.path), '-an', '-vf', 'scale=160:-2,freezedetect=n=-60dB:d=1.5,blackdetect=d=0.5:pix_th=0.10', '-f', 'null', '-'],
        signal,
      )
      const r = parseDetect(log, dur)
      const at = (s: number): number => Math.round((c.start / 1e6 + s / c.speed) * 100) / 100
      for (const f of r.freeze) out.push({ severity: 'warn', code: 'freeze', sceneId: c.sceneId, at: at(f.start), message: `${a.name}: hình đứng yên ${(f.end - f.start).toFixed(1)}s ở ${at(f.start)}s` })
      for (const b of r.black) out.push({ severity: b.end - b.start > 1 ? 'block' : 'warn', code: 'black', sceneId: c.sceneId, at: at(b.start), message: `${a.name}: hình đen ${(b.end - b.start).toFixed(1)}s ở ${at(b.start)}s` })
    } catch (e) {
      if (signal?.aborted) throw e
    }
  })
  return out.sort((x, y) => (x.at ?? 0) - (y.at ?? 0))
}
