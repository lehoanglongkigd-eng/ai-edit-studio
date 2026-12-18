import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import type { TextOverlay } from '@shared/ipc'
import { sec } from '@shared/time'
import { assetFromProbe, createAudioClip, createEffectClip, createTextClip, createTrack } from '@shared/timeline/factory'
import { createProject } from '@shared/timeline/factory'
import { findClip, insertMedia, placeClip } from '@shared/timeline/ops'
import { resolveFfmpeg, type FfmpegBins } from '../src/main/media/ffmpeg'
import { probeMedia } from '../src/main/media/probe'
import { exportProject } from '../src/main/render/exporter'
import { buildVideoJob } from '../src/main/render/graph'
import { makeTestMedia } from './helpers/media'

let bins: FfmpegBins
let media: Record<string, string>
const root = join(tmpdir(), `aies-export-${Date.now()}`)

beforeAll(async () => {
  bins = await resolveFfmpeg()
  media = await makeTestMedia(bins, join(root, 'media'))
})

async function asset(path: string) {
  const pr = await probeMedia(bins, path)
  return assetFromProbe(pr.path, pr.kind, pr.meta)
}

describe('Xuất video bằng FFmpeg (chạy thật)', () => {
  it('probe nhận đúng loại media', async () => {
    expect((await probeMedia(bins, media.video)).kind).toBe('video')
    expect((await probeMedia(bins, media.image)).kind).toBe('image')
    const a = await probeMedia(bins, media.voice)
    expect(a.kind).toBe('audio')
    expect(a.meta.duration).toBeGreaterThan(sec(4.9))
  })

  it('dựng & xuất nhiều khúc: chuyển cảnh, Ken Burns, lớp phủ, chữ, hiệu ứng, ducking', async () => {
    const p = createProject({ aspectRatio: '16:9', name: 'Test' })
    p.settings.width = 640
    p.settings.height = 360
    const v = insertMedia(p, await asset(media.video), 0)
    const img = insertMedia(p, await asset(media.image), sec(4))
    const imgClip = findClip(p, img.id)!.clip
    if (imgClip.type === 'image') {
      imgClip.transitionIn = { type: 'fade', duration: sec(0.6) }
      imgClip.kenBurns = { fromScale: 1, toScale: 1.25, fromX: 0.5, fromY: 0.5, toX: 0.3, toY: 0.4 }
    }
    const ov = insertMedia(p, await asset(media.video2), sec(1))
    const ovClip = findClip(p, ov.id)!.clip
    expect(findClip(p, ov.id)!.track.role).toBe('overlay')
    if (ovClip.type === 'video') {
      ovClip.duration = sec(2)
      ovClip.transform = { x: 0.78, y: 0.25, scale: 0.35, rotation: 8, opacity: 0.9 }
      ovClip.transitionIn = { type: 'slide-left', duration: sec(0.5) }
    }
    const textTrack = createTrack('text', 'subtitle')
    p.tracks.push(textTrack)
    const t = createTextClip('Xin chào', sec(0.5), { kind: 'subtitle', duration: sec(5) })
    t.animationIn = { type: 'slide-up', duration: sec(0.4) }
    placeClip(p, t, textTrack.id)
    placeClip(p, createEffectClip('grayscale', sec(2), sec(1)))
    const voiceTrack = createTrack('audio', 'voice')
    const musicTrack = createTrack('audio', 'music')
    p.tracks.push(voiceTrack, musicTrack)
    const va = await asset(media.voice)
    const ma = await asset(media.music)
    p.assets.push(va, ma)
    voiceTrack.clips.push(createAudioClip(va, sec(0.5)))
    musicTrack.clips.push(createAudioClip(ma, 0, { volume: 0.5, fadeIn: sec(0.5), fadeOut: sec(1) }))
    musicTrack.clips.push(createAudioClip(ma, sec(3), { volume: 0.5 }))

    const overlays: TextOverlay[] = [
      { clipId: t.id, pngBase64: (await readFile(media.textPng)).toString('base64'), x: 20, y: 280, width: 600, height: 90 },
    ]
    const graph = buildVideoJob(p, { from: 0, to: sec(7) }, (a) => a.path, new Map([[t.id, { path: media.textPng, x: 20, y: 280, width: 600, height: 90 }]]))
    expect(graph.graph).toContain('zoompan')
    expect(graph.graph).toContain('colorchannelmixer=rr=0.299')
    expect(v).toBeTruthy()

    const out = join(root, 'out', 'result.mp4')
    let last = 0
    await exportProject({
      project: p,
      outPath: out,
      overlays,
      quality: 'draft',
      hardware: false,
      resolvePath: (a) => a.path,
      bins,
      tmpDir: join(root, 'tmp'),
      chunkSec: 2,
      onProgress: (f) => {
        expect(f).toBeGreaterThanOrEqual(last - 1e-9)
        last = f
      },
    })
    const res = await probeMedia(bins, out)
    expect(res.kind).toBe('video')
    expect(res.meta.hasAudio).toBe(true)
    expect(res.meta.width).toBe(640)
    expect(res.meta.duration! / 1e6).toBeGreaterThan(6.9)
    expect(res.meta.duration! / 1e6).toBeLessThan(7.15)
    expect(last).toBe(1)
  })

  // (0.9.8) Windows: NVENC lỗi ở nhiều khúc chạy song song → trước đây khúc lỗi thứ hai ném «FFmpeg lỗi … h264_nvenc»
  // (cờ chung đã bị khúc đầu chuyển sang phần mềm) thay vì làm lại bằng phần mềm
  it('GPU lỗi ở mọi khúc chạy song song → tất cả khúc làm lại bằng phần mềm, vẫn xuất được', async () => {
    const p = createProject({ aspectRatio: '16:9', name: 'GPU lỗi' })
    p.settings.width = 320
    p.settings.height = 180
    insertMedia(p, await asset(media.video), 0)
    const notices: string[] = []
    const out = join(root, 'out', 'gpu-fail.mp4')
    await exportProject({
      project: p,
      outPath: out,
      overlays: [],
      quality: 'draft',
      hardware: true,
      // bộ mã hoá không chạy được trên máy này → mọi khúc đều lỗi cùng lúc
      // (Mac không có NVENC; Windows không có VideoToolbox — máy Windows có card NVIDIA thì NVENC chạy được thật)
      hw:
        process.platform === 'darwin'
          ? { encoder: 'h264_nvenc', encoderLabel: 'NVIDIA NVENC (máy này không có)', decode: null, tried: [] }
          : { encoder: 'h264_videotoolbox', encoderLabel: 'Apple VideoToolbox (máy này không có)', decode: null, tried: [] },
      resolvePath: (a) => a.path,
      bins,
      tmpDir: join(root, 'tmp-gpu'),
      chunkSec: 1,
      parallel: 4,
      onNotice: (m) => notices.push(m),
    })
    const res = await probeMedia(bins, out)
    expect(res.kind).toBe('video')
    expect(res.meta.duration! / 1e6).toBeGreaterThan(3.5)
    expect(notices.join(' ')).toMatch(/phần mềm/)
  })
})
