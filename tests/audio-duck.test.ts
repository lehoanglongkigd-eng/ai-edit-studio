/** Lời ngắn hơn video (chỉ có hook) + nhạc nền tự hạ khi có lời → nhạc vẫn phải kêu tới hết video */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { sec } from '../src/shared/time'
import { assetFromProbe, createAudioClip, createProject, createTrack } from '../src/shared/timeline/factory'
import { resolveFfmpeg, runFfmpeg, runFfmpegCapture } from '../src/main/media/ffmpeg'
import { buildAudioJob } from '../src/main/render/graph'

const root = mkdtempSync(join(tmpdir(), 'nsv-duck-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('xuất âm thanh: nhạc tự hạ khi có lời', () => {
  it('lời 2 giây, video 8 giây → nhạc còn kêu sau khi hết lời', async () => {
    const bins = await resolveFfmpeg()
    const voice = join(root, 'voice.wav')
    const music = join(root, 'music.wav')
    await runFfmpeg(bins, ['-f', 'lavfi', '-i', 'sine=f=300:d=2', voice])
    await runFfmpeg(bins, ['-f', 'lavfi', '-i', 'sine=f=440:d=10', music])
    const p = createProject({ aspectRatio: '9:16' })
    const va = assetFromProbe(voice, 'audio', { duration: sec(2), hasAudio: true, hasVideo: false })
    const ma = assetFromProbe(music, 'audio', { duration: sec(10), hasAudio: true, hasVideo: false })
    p.assets.push(va, ma)
    const vt = createTrack('audio', 'voice')
    vt.clips.push(createAudioClip(va, 0))
    const mt = createTrack('audio', 'music')
    mt.clips.push(createAudioClip(ma, 0, { duration: sec(8), volume: 0.6 }))
    p.tracks.push(vt, mt)
    const job = buildAudioJob(p, sec(8), (a) => a.path, { ducking: true })
    expect(job.graph).toContain('sidechaincompress')
    const out = join(root, 'mix.wav')
    await runFfmpeg(bins, [...job.inputArgs, '-filter_complex', job.graph!, '-map', `[${job.outLabel}]`, out])
    const log = await runFfmpegCapture(bins, ['-ss', '5', '-t', '2', '-i', out, '-af', 'astats=metadata=0', '-f', 'null', '-'])
    const rms = Number(/RMS level dB:\s*(-?[\d.]+|-inf)/.exec(log.slice(log.lastIndexOf('Overall')))?.[1] ?? '-inf')
    // sine 0.6 ≈ -7.4 dB; chỉ cần chắc chắn không im lặng
    expect(rms).toBeGreaterThan(-30)
  }, 60_000)

  // (0.9.8) bản Windows (FFmpeg 6.1): adelay dời mốc thời gian thay vì chèn lặng → rơi giọng hook, tiếng sớm hơn hình
  it('đoạn tiếng đặt đúng chỗ bằng khoảng lặng thật: hook ở 0s, lời thân ở 4s, đủ độ dài', async () => {
    const bins = await resolveFfmpeg()
    const hook = join(root, 'hook.wav')
    const body = join(root, 'body.wav')
    await runFfmpeg(bins, ['-f', 'lavfi', '-i', 'sine=f=300:d=2', hook])
    await runFfmpeg(bins, ['-f', 'lavfi', '-i', 'sine=f=800:d=2', body])
    const p = createProject({ aspectRatio: '9:16' })
    const ha = assetFromProbe(hook, 'audio', { duration: sec(2), hasAudio: true, hasVideo: false })
    const ba = assetFromProbe(body, 'audio', { duration: sec(2), hasAudio: true, hasVideo: false })
    p.assets.push(ha, ba)
    const vt = createTrack('audio', 'voice')
    // đoạn lời thân đứng TRƯỚC giọng hook trong danh sách (như dự án Mẫu nhanh: clip A-roll trước, giọng AI sau)
    vt.clips.push(createAudioClip(ba, sec(4)), createAudioClip(ha, 0))
    p.tracks.push(vt)
    const job = buildAudioJob(p, sec(8), (a) => a.path, { ducking: true })
    expect(job.graph).not.toContain('adelay')
    expect(job.graph).toMatch(/anullsrc=r=48000:cl=stereo:d=4\.1,atrim=end_sample=192000/)
    const out = join(root, 'place.wav')
    await runFfmpeg(bins, [...job.inputArgs, '-filter_complex', job.graph!, '-map', `[${job.outLabel}]`, out])
    const rms = async (from: number, dur: number): Promise<number> => {
      const log = await runFfmpegCapture(bins, ['-ss', String(from), '-t', String(dur), '-i', out, '-af', 'astats=metadata=0', '-f', 'null', '-'])
      const v = /RMS level dB:\s*(-?[\d.]+|-inf)/.exec(log.slice(log.lastIndexOf('Overall')))?.[1] ?? '-inf'
      return v === '-inf' ? -200 : Number(v)
    }
    expect(await rms(0.3, 1.2)).toBeGreaterThan(-30) // giọng hook
    expect(await rms(2.4, 1.2)).toBeLessThan(-60) // lặng giữa hai đoạn
    expect(await rms(4.3, 1.2)).toBeGreaterThan(-30) // lời thân đúng 4s
    expect(await rms(6.4, 1.2)).toBeLessThan(-60)
    const probe = await runFfmpegCapture(bins, ['-i', out, '-f', 'null', '-'])
    expect(probe).toMatch(/Duration: 00:00:08\.0/)
  }, 60_000)
})
