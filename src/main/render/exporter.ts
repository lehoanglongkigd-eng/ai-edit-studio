/**
 * Điều phối xuất video: âm thanh 1 lượt → video theo khúc → ghép concat + mux.
 * Không giới hạn thời lượng: khúc mặc định 60s, tự chia nhỏ khi một khúc mở quá nhiều media.
 */
import { expandMotions } from '@shared/motion'
import { existsSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { cpus } from 'node:os'
import { dirname, join } from 'node:path'
import type { ExportQuality, HwInfo, TextOverlay } from '@shared/ipc'
import type { Asset, HslAdjust, Project } from '@shared/schema/project'
import { cubeFile, hslKey, isNeutralHsl } from '@shared/hsl'
import { projectDuration } from '@shared/timeline/ops'
import { filterScriptArgs, runFfmpeg, type FfmpegBins } from '../media/ffmpeg'
import { hdrMap, tonemapFilter, type HdrKind } from '../media/hdr'
import { buildAudioJob, buildVideoJob, countInputs, planWindows, type OverlayFile, type Window } from './graph'
import { encoderArgs, softwareArgs, type HwEncoder } from './hw'

export interface ExportOptions {
  project: Project
  outPath: string
  overlays: TextOverlay[]
  quality: ExportQuality
  /** dùng GPU nếu máy có (encoder dò bằng detectHw); lỗi giữa chừng → bỏ giải mã GPU trước, vẫn lỗi mới chuyển về libx264 */
  hardware: boolean
  hw?: HwInfo | null
  /** giải mã media nguồn bằng phần cứng (mặc định: theo `hardware`) */
  hwDecode?: boolean
  /** báo khi phải hạ bậc: giải mã bằng CPU, hoặc chuyển về mã hoá phần mềm */
  onNotice?: (message: string) => void
  resolvePath: (a: Asset) => string
  bins: FfmpegBins
  tmpDir: string
  signal?: AbortSignal
  onProgress?: (fraction: number, message: string) => void
  /** độ dài khúc (giây) — mặc định chia đều theo số luồng song song, 8–60s */
  chunkSec?: number
  /** số khúc dựng song song (mặc định theo số nhân CPU, tối đa 4) */
  parallel?: number
  maxInputsPerChunk?: number
  keepTemp?: boolean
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
  // chuyển động có sẵn (sticker…) → keyframe, giống Preview
  const p = expandMotions(o.project)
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

    // 2) Âm thanh — một lượt, chạy SONG SONG với phần hình
    const audioPath = join(o.tmpDir, 'audio.m4a')
    const aj = buildAudioJob(p, total, o.resolvePath, { ducking: true })
    // tín hiệu riêng cho phần âm thanh: phần hình lỗi thì dừng luôn ffmpeg âm thanh (không thì nó còn ghi audio.m4a, Windows
    // không xoá được thư mục tạm → rác trong %TEMP%)
    const audioCtrl = new AbortController()
    o.signal?.addEventListener('abort', () => audioCtrl.abort(), { once: true })
    const audioTask = (async (): Promise<void> => {
      if (aj.graph) {
        const script = join(o.tmpDir, 'audio.ffgraph')
        await writeFile(script, aj.graph)
        await runFfmpeg(
          o.bins,
          [...aj.inputArgs, ...filterScriptArgs(o.bins, script), '-map', `[${aj.outLabel}]`, '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', audioPath],
          { signal: audioCtrl.signal },
        )
      } else {
        await runFfmpeg(
          o.bins,
          ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', (total / 1e6).toFixed(6), '-c:a', 'aac', '-b:a', '128k', audioPath],
          { signal: audioCtrl.signal },
        )
      }
    })()
    audioTask.catch(() => undefined) // lỗi được ném lại khi chờ bên dưới
    report(0.02, 'Đang trộn âm thanh & dựng hình…')

    // HSL theo dải màu → mỗi bộ HSL khác nhau một file LUT .cube
    const luts = new Map<string, string>()
    await mkdir(join(o.tmpDir, 'lut'), { recursive: true })
    for (const t of p.tracks)
      for (const c of t.clips) {
        const hsl = c.type === 'video' || c.type === 'image' ? c.color?.hsl : undefined
        if (!hsl || isNeutralHsl(hsl)) continue
        const key = hslKey(hsl)
        if (luts.has(key)) continue
        const file = join(o.tmpDir, 'lut', `hsl-${key}.cube`)
        await writeFile(file, cubeFile(hsl))
        luts.set(key, file)
      }
    const lutFile = (adj: HslAdjust): string | null => luts.get(hslKey(adj)) ?? null
    // (0.9.4) video HDR điện thoại → chuyển về SDR khi dựng (màu giống trên điện thoại, không cháy sáng)
    const videoPaths = p.assets.filter((a) => a.kind === 'video' && a.origin.type !== 'placeholder').map((a) => o.resolvePath(a))
    const hdrs = await hdrMap(o.bins, videoPaths.filter((x) => existsSync(x))).catch(() => new Map<string, HdrKind>())
    const hdr = (path: string): string | null => {
      const k = hdrs.get(path)
      return k ? tonemapFilter(k) : null
    }

    // 3) Video theo khúc — dựng SONG SONG nhiều khúc (ffmpeg dựng hình gần như chỉ dùng 1 nhân CPU cho mỗi tiến trình)
    const fps = p.settings.fps
    const cores = Math.max(1, cpus().length)
    const parallel = Math.max(1, Math.min(o.parallel ?? Math.floor(cores / 3), 4))
    const chunkSec = o.chunkSec ?? Math.max(8, Math.min(60, Math.ceil(total / 1e6 / parallel)))
    const windows = adaptiveWindows(p, planWindows(total, fps, chunkSec), overlays, o.maxInputsPerChunk ?? 48, fps)
    const decodeThreads = Math.max(2, Math.min(4, Math.floor(cores / Math.min(parallel, windows.length))))
    const chunkFiles = windows.map((_, i) => join(o.tmpDir, `chunk_${String(i).padStart(4, '0')}.mp4`))
    const enc = o.hardware && o.hw?.encoder ? (o.hw.encoder as HwEncoder) : null
    let codec = enc ? encoderArgs(enc, o.quality, p.settings.width, p.settings.height) : softwareArgs(o.quality)
    let hwDecode = (o.hwDecode ?? o.hardware) ? (o.hw?.decode ?? null) : null
    let usingHw = Boolean(enc)
    const doneUs = windows.map(() => 0)
    let finished = 0
    const tick = (): void => {
      const sum = doneUs.reduce((a, b) => a + b, 0)
      const tag = usingHw ? ` · ${o.hw?.encoderLabel ?? 'GPU'}` : ''
      const par = Math.min(parallel, windows.length) > 1 ? ` · ${Math.min(parallel, windows.length)} luồng song song` : ''
      report(0.03 + 0.92 * (sum / total), `Đang dựng hình ${finished}/${windows.length} khúc${par}${tag}…`)
    }
    const renderChunk = async (i: number): Promise<void> => {
      const w = windows[i]
      const script = join(o.tmpDir, `chunk_${String(i).padStart(4, '0')}.ffgraph`)
      // (0.9.8) lần dựng này dùng gì — ghi riêng từng khúc: các khúc chạy song song, khúc khác có thể đã đổi cấu hình chung
      // trong lúc khúc này còn đang chạy (trước đây xét cờ CHUNG → khúc GPU lỗi sau khúc đầu ném lỗi NVENC thay vì làm lại)
      const used = { decode: null as string | null, hw: false }
      const encode = async (): Promise<void> => {
        doneUs[i] = 0
        // chốt cấu hình TRƯỚC khi chờ ghi file — trong lúc chờ, khúc khác có thể hạ bậc cấu hình chung
        used.decode = hwDecode
        used.hw = usingHw
        const codecArgs = codec
        const job = buildVideoJob(p, w, o.resolvePath, overlays, { hwDecode: used.decode, decodeThreads, lutFile, hdr })
        await writeFile(script, job.graph)
        await runFfmpeg(
          o.bins,
          [...job.inputArgs, ...filterScriptArgs(o.bins, script), '-map', `[${job.outLabel}]`, '-frames:v', String(job.frames), '-r', String(fps), ...codecArgs, '-pix_fmt', 'yuv420p', '-an', chunkFiles[i]],
          {
            signal: o.signal,
            onProgress: (us) => {
              doneUs[i] = Math.min(us, w.to - w.from)
              tick()
            },
          },
        )
      }
      // GPU/driver lỗi giữa chừng → hạ một bậc rồi làm lại khúc này; các khúc sau dùng luôn bậc đã hạ:
      //   giải mã GPU + mã hoá GPU → giải mã CPU + mã hoá GPU → giải mã CPU + mã hoá phần mềm
      // (0.9.9) trước đây lỗi giải mã cũng bỏ luôn bộ mã hoá GPU. Windows + NVIDIA: D3D11VA giải mã HEVC lỗi «Unable to lock
      // D3D11VA surface» khi nhiều khúc chạy song song, trong khi NVENC vẫn chạy tốt → bị đẩy sang mã hoá phần mềm oan
      for (;;) {
        try {
          await encode()
          break
        } catch (e) {
          if (o.signal?.aborted) throw e
          if (used.decode !== null) {
            if (hwDecode !== null) {
              hwDecode = null
              o.onNotice?.(`Giải mã video bằng GPU bị lỗi trên máy này → giải mã bằng CPU${usingHw ? `, vẫn mã hoá bằng ${o.hw?.encoderLabel ?? 'GPU'}` : ''}.`)
            }
          } else if (used.hw) {
            if (usingHw) {
              usingHw = false
              codec = softwareArgs(o.quality)
              o.onNotice?.('Tăng tốc phần cứng bị lỗi trên máy này → chuyển sang mã hoá phần mềm (chậm hơn nhưng chắc chắn).')
            }
          } else throw e
        }
      }
      doneUs[i] = w.to - w.from
      finished++
      tick()
    }
    let next = 0
    let failed: unknown = null
    await Promise.all(
      Array.from({ length: Math.min(parallel, windows.length) }, async () => {
        while (next < windows.length && !failed) {
          const i = next++
          try {
            await renderChunk(i)
          } catch (e) {
            failed ??= e
          }
        }
      }),
    )
    if (failed) {
      audioCtrl.abort()
      await audioTask.catch(() => undefined)
      throw failed
    }
    report(0.95, 'Đang chờ trộn âm thanh…')
    await audioTask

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
