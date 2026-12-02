/**
 * Điều phối xuất video: âm thanh 1 lượt → video theo khúc → ghép concat + mux.
 * Không giới hạn thời lượng: khúc mặc định 60s, tự chia nhỏ khi một khúc mở quá nhiều media.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { ExportQuality, TextOverlay } from '@shared/ipc'
import type { Asset, Project } from '@shared/schema/project'
import { projectDuration } from '@shared/timeline/ops'
import { filterScriptArgs, runFfmpeg, type FfmpegBins } from '../media/ffmpeg'
import { buildAudioJob, buildVideoJob, countInputs, planWindows, type OverlayFile, type Window } from './graph'

export interface ExportOptions {
  project: Project
  outPath: string
  overlays: TextOverlay[]
  quality: ExportQuality
  hardware: boolean
  resolvePath: (a: Asset) => string
  bins: FfmpegBins
  tmpDir: string
  signal?: AbortSignal
  onProgress?: (fraction: number, message: string) => void
  chunkSec?: number
  maxInputsPerChunk?: number
  keepTemp?: boolean
}

function videoCodecArgs(quality: ExportQuality, hardware: boolean): string[] {
  if (hardware && process.platform === 'darwin') {
    const br = { draft: '6M', standard: '12M', high: '20M' }[quality]
    return ['-c:v', 'h264_videotoolbox', '-b:v', br, '-allow_sw', '1']
  }
  const preset = { draft: 'ultrafast', standard: 'veryfast', high: 'medium' }[quality]
  const crf = { draft: '28', standard: '21', high: '18' }[quality]
  return ['-c:v', 'libx264', '-preset', preset, '-crf', crf]
}

/** Chia khúc thích nghi: nếu một khúc cần mở quá nhiều media thì chia đôi */
function adaptiveWindows(p: Project, base: Window[], overlays: Map<string, OverlayFile>, maxInputs: number, fps: number): Window[] {
  const out: Window[] = []
  const frameUs = 1e6 / fps
  const visit = (w: Window): void => {
    const frames = Math.round((w.to - w.from) / frameUs)
    if (countInputs(p, w, overlays) <= maxInputs || frames < 2 * Math.round(fps * 2)) {
      out.push(w)
      return
    }
    const midFrame = Math.round(w.from / frameUs) + Math.floor(frames / 2)
    const mid = Math.round(midFrame * frameUs)
    visit({ from: w.from, to: mid })
    visit({ from: mid, to: w.to })
  }
  base.forEach(visit)
  return out
}

export async function exportProject(o: ExportOptions): Promise<string> {
  const p = o.project
  const total = projectDuration(p)
  if (total <= 0) throw new Error('Dự án trống — chưa có clip nào để xuất.')
  await mkdir(o.tmpDir, { recursive: true })
  await mkdir(dirname(o.outPath), { recursive: true })
  const report = (f: number, msg: string): void => o.onProgress?.(Math.min(1, Math.max(0, f)), msg)

  try {
    // 1) Chữ: PNG do renderer vẽ sẵn
    const overlays = new Map<string, OverlayFile>()
    await mkdir(join(o.tmpDir, 'text'), { recursive: true })
    const q = (f: string): string => `file '${f.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`
    for (const t of o.overlays) {
      const path = join(o.tmpDir, 'text', `${t.clipId}.png`)
      await writeFile(path, Buffer.from(t.pngBase64, 'base64'))
      let sequence: string | undefined
      if (t.sequence?.frames.length) {
        const imgs: string[] = []
        for (let i = 0; i < t.sequence.images.length; i++) {
          const ip = join(o.tmpDir, 'text', `${t.clipId}_${i}.png`)
          await writeFile(ip, Buffer.from(t.sequence.images[i], 'base64'))
          imgs.push(ip)
        }
        const lines: string[] = []
        for (const fr of t.sequence.frames) lines.push(q(imgs[fr.image]), `duration ${(fr.duration / 1e6).toFixed(6)}`)
        lines.push(q(imgs[t.sequence.frames[t.sequence.frames.length - 1].image]))
        sequence = join(o.tmpDir, 'text', `${t.clipId}.txt`)
        await writeFile(sequence, lines.join('\n'))
      }
      overlays.set(t.clipId, { path, sequence, x: t.x, y: t.y, width: t.width, height: t.height })
    }

    // 2) Âm thanh — một lượt
    report(0.01, 'Đang trộn âm thanh…')
    const audioPath = join(o.tmpDir, 'audio.m4a')
    const aj = buildAudioJob(p, total, o.resolvePath, { ducking: true })
    if (aj.graph) {
      const script = join(o.tmpDir, 'audio.ffgraph')
      await writeFile(script, aj.graph)
      await runFfmpeg(
        o.bins,
        [...aj.inputArgs, ...filterScriptArgs(o.bins, script), '-map', `[${aj.outLabel}]`, '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', audioPath],
        { signal: o.signal, onProgress: (us) => report(0.01 + 0.14 * (us / total), 'Đang trộn âm thanh…') },
      )
    } else {
      await runFfmpeg(
        o.bins,
        ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', (total / 1e6).toFixed(6), '-c:a', 'aac', '-b:a', '128k', audioPath],
        { signal: o.signal },
      )
    }

    // 3) Video theo khúc
    const fps = p.settings.fps
    const windows = adaptiveWindows(p, planWindows(total, fps, o.chunkSec ?? 60), overlays, o.maxInputsPerChunk ?? 48, fps)
    const chunkFiles: string[] = []
    const codec = videoCodecArgs(o.quality, o.hardware)
    for (let i = 0; i < windows.length; i++) {
      const w = windows[i]
      const job = buildVideoJob(p, w, o.resolvePath, overlays)
      const script = join(o.tmpDir, `chunk_${String(i).padStart(4, '0')}.ffgraph`)
      const out = join(o.tmpDir, `chunk_${String(i).padStart(4, '0')}.mp4`)
      await writeFile(script, job.graph)
      const base = 0.15 + 0.8 * (w.from / total)
      const span = 0.8 * ((w.to - w.from) / total)
      await runFfmpeg(
        o.bins,
        [
          ...job.inputArgs,
          ...filterScriptArgs(o.bins, script),
          '-map',
          `[${job.outLabel}]`,
          '-frames:v',
          String(job.frames),
          '-r',
          String(fps),
          ...codec,
          '-pix_fmt',
          'yuv420p',
          '-an',
          out,
        ],
        {
          signal: o.signal,
          onProgress: (us) => report(base + span * Math.min(1, us / (w.to - w.from)), `Đang dựng hình ${i + 1}/${windows.length}…`),
        },
      )
      chunkFiles.push(out)
    }

    // 4) Ghép khúc + mux âm thanh
    report(0.96, 'Đang ghép file…')
    const list = join(o.tmpDir, 'chunks.txt')
    await writeFile(list, chunkFiles.map((f) => `file '${f.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'))
    await runFfmpeg(
      o.bins,
      [
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        list,
        '-i',
        audioPath,
        '-map',
        '0:v:0',
        '-map',
        '1:a:0',
        '-c',
        'copy',
        '-t',
        (total / 1e6).toFixed(6),
        '-movflags',
        '+faststart',
        o.outPath,
      ],
      { signal: o.signal },
    )
    report(1, 'Hoàn tất')
    return o.outPath
  } finally {
    if (!o.keepTemp) await rm(o.tmpDir, { recursive: true, force: true }).catch(() => undefined)
  }
}
