import { spawnSync } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import type { TextOverlay } from '@shared/ipc'
import { validateProjectIntegrity, type Asset, type ImageClip, type Project } from '@shared/schema/project'
import { sec } from '@shared/time'
import { assetFromProbe, createAudioClip, createImageClip, createProject, createTextClip, createTrack, createVideoClip } from '@shared/timeline/factory'
import { evalKeyframes, keyframeExpr, keyframeTimes, setKeyframe } from '@shared/timeline/keyframes'
import { clipEnd, detachAudio, duplicateClip, findClip, insertFreezeFrame, placeClip, splitClip, trimClip } from '@shared/timeline/ops'
import { spanStateAt, textFrameParams, visualSpans } from '@shared/timeline/render-model'
import { resolveFfmpeg, runFfmpegCapture, type FfmpegBins } from '../src/main/media/ffmpeg'
import { probeMedia } from '../src/main/media/probe'
import { exportProject } from '../src/main/render/exporter'

let bins: FfmpegBins
const root = join(tmpdir(), `aies-phase1-${Date.now()}`)
const files: Record<string, string> = {}

async function solid(name: string, color: string, w = 640, h = 360): Promise<string> {
  const out = join(root, `${name}.png`)
  await runFfmpegCapture(bins, ['-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=${color}:s=${w}x${h}`, '-frames:v', '1', out])
  return out
}

/** Màu RGB trung bình của 1 vùng (x,y,w,h theo pixel) tại thời điểm t */
function pixel(video: string, tSec: number, x: number, y: number, w = 8, h = 8): [number, number, number] {
  const r = spawnSync(bins.ffmpeg, ['-v', 'error', '-ss', String(tSec), '-i', video, '-frames:v', '1', '-vf', `crop=${w}:${h}:${x}:${y},scale=1:1:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
  const b = r.stdout as Buffer
  return [b[0], b[1], b[2]]
}

const img = async (path: string): Promise<Asset> => {
  const pr = await probeMedia(bins, path)
  return assetFromProbe(pr.path, pr.kind, pr.meta)
}

beforeAll(async () => {
  bins = await resolveFfmpeg()
  await mkdir(root, { recursive: true })
  files.red = await solid('red', 'red')
  files.blue = await solid('blue', 'blue')
  files.green = await solid('green', '0x00ff00')
  files.yellow = await solid('yellow', 'yellow')
  files.box = await solid('box', 'white', 120, 120)
  files.t1 = await solid('t1', 'white@0.9', 200, 60)
  files.t2 = await solid('t2', 'yellow', 200, 60)
  files.tone = join(root, 'tone.wav')
  await runFfmpegCapture(bins, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6', files.tone])
  files.av = join(root, 'av.mp4')
  await runFfmpegCapture(bins, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=4', '-f', 'lavfi', '-i', 'sine=d=4', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', files.av])
})

describe('Keyframe (lõi)', () => {
  it('nội suy tuyến tính/ease, giữ giá trị ngoài khoảng', () => {
    const k = [
      { t: 0, v: 0 },
      { t: 1_000_000, v: 10, ease: 'ease' as const },
      { t: 2_000_000, v: 0 },
    ]
    expect(evalKeyframes(k, -5, 99)).toBe(0)
    expect(evalKeyframes(k, 500_000, 99)).toBe(5)
    expect(evalKeyframes(k, 1_500_000, 99)).toBe(5)
    expect(evalKeyframes(k, 1_250_000, 99)).toBeCloseTo(10 - 10 * (0.0625 * 3 - 2 * 0.015625))
    expect(evalKeyframes(k, 9e9, 99)).toBe(0)
    expect(keyframeExpr(k, 't')).toContain('if(lt(t,1)')
  })

  it('tách clip chia keyframe hai phía & thêm keyframe biên; cắt đầu dời keyframe', () => {
    const p = createProject()
    const a = assetFromProbe('/x.png', 'image', { width: 640, height: 360, hasAudio: false, hasVideo: true })
    const c = createImageClip(a, 0, { duration: sec(4) })
    p.assets.push(a)
    p.tracks[0].clips.push(c)
    setKeyframe(c, 'x', 0, 0)
    setKeyframe(c, 'x', sec(4), 1)
    const rid = splitClip(p, c.id, sec(1))!
    const right = findClip(p, rid)!.clip as ImageClip
    expect(evalKeyframes(right.keyframes!.x, 0, -1)).toBeCloseTo(0.25)
    expect(evalKeyframes(right.keyframes!.x, sec(3), -1)).toBeCloseTo(1)
    expect(evalKeyframes(c.keyframes!.x, sec(1), -1)).toBeCloseTo(0.25)
    trimClip(p, rid, 'start', sec(2))
    expect(evalKeyframes(right.keyframes!.x, 0, -1)).toBeCloseTo(0.5)
    expect(keyframeTimes(right)[0]).toBe(0)
  })
})

describe('Thao tác menu chuột phải', () => {
  it('nhân bản, tách âm thanh, đóng băng khung', async () => {
    const p = createProject()
    const v = await img(files.av)
    p.assets.push(v)
    const c = createVideoClip(v, 0)
    p.tracks[0].clips.push(c)
    const dup = duplicateClip(p, c.id)!
    expect(findClip(p, dup)!.clip.start).toBe(clipEnd(c))
    const aid = detachAudio(p, c.id)!
    const ac = findClip(p, aid)!
    expect(ac.track.role).toBe('sfx')
    expect(ac.clip.duration).toBe(c.duration)
    expect(c.type === 'video' && c.muted).toBe(true)
    const frame = await img(files.yellow)
    const before = findClip(p, dup)!.clip.start
    const fid = insertFreezeFrame(p, c.id, sec(1), frame, sec(2))!
    expect(findClip(p, fid)!.clip.start).toBe(sec(1))
    expect(findClip(p, dup)!.clip.start).toBe(before + sec(2))
    expect(validateProjectIntegrity(p).errors).toEqual([])
  })
})

describe('Chữ động', () => {
  it('pop phóng to dần, đánh máy hiện dần ký tự, karaoke theo mốc từ', () => {
    const c = createTextClip('một hai ba', 0, { duration: sec(3) })
    c.animationIn = { type: 'pop', duration: sec(0.4) }
    expect(textFrameParams(c, 0, 10, []).scale).toBeCloseTo(0.6)
    expect(textFrameParams(c, sec(1), 10, []).scale).toBe(1)
    c.animationIn = { type: 'typewriter', duration: sec(1) }
    expect(textFrameParams(c, sec(0.5), 10, []).chars).toBe(5)
    c.style.highlight = { color: '#ff0' }
    c.words = [
      { text: 'một', start: 0, end: sec(1) },
      { text: 'hai', start: sec(1), end: sec(2) },
      { text: 'ba', start: sec(2), end: sec(3) },
    ]
    expect(textFrameParams(c, sec(1.5), 10, ['một', 'hai', 'ba']).activeWord).toBe(1)
  })
})

describe('Xuất: chuyển cảnh mới, keyframe, chữ chuỗi ảnh, đường cong âm lượng (FFmpeg thật)', () => {
  it('pixel đúng tại các thời điểm then chốt', async () => {
    const p: Project = createProject({ name: 'p1' })
    p.settings.width = 640
    p.settings.height = 360
    const main = p.tracks[0]
    const colors = ['red', 'blue', 'green', 'yellow', 'red'] as const
    const types = ['wipe-left', 'circle', 'zoom-in', 'blur'] as const
    for (let i = 0; i < colors.length; i++) {
      const a = await img(files[colors[i]])
      p.assets.push(a)
      const c = createImageClip(a, sec(2 * i), { duration: sec(2) })
      if (i > 0) c.transitionIn = { type: types[i - 1], duration: sec(1) }
      main.clips.push(c)
    }
    // lớp phủ có keyframe vị trí/độ đục/xoay/scale trong 0–2s
    const boxA = await img(files.box)
    p.assets.push(boxA)
    const ov = createTrack('video', 'overlay')
    p.tracks.push(ov)
    const box = createImageClip(boxA, 0, { duration: sec(2), fit: 'contain' })
    box.transform = { x: 0.2, y: 0.5, scale: 0.25, rotation: 0, opacity: 1 }
    setKeyframe(box, 'x', 0, 0.2)
    setKeyframe(box, 'x', sec(2), 0.8)
    setKeyframe(box, 'opacity', 0, 0.3)
    setKeyframe(box, 'opacity', sec(1), 1)
    setKeyframe(box, 'rotation', 0, 0)
    setKeyframe(box, 'rotation', sec(2), 45)
    setKeyframe(box, 'scale', 0, 0.25)
    setKeyframe(box, 'scale', sec(2), 0.35)
    ov.clips.push(box)
    // chữ dạng chuỗi ảnh (giả lập renderer): trắng 0–1s, vàng 1–3s
    const tt = createTrack('text', 'subtitle')
    p.tracks.push(tt)
    const t = createTextClip('karaoke', sec(6), { duration: sec(3) })
    t.style.highlight = { color: '#ffff00' }
    placeClip(p, t, tt.id)
    const { readFile } = await import('node:fs/promises')
    const b1 = (await readFile(files.t1)).toString('base64')
    const b2 = (await readFile(files.t2)).toString('base64')
    const overlays: TextOverlay[] = [
      { clipId: t.id, pngBase64: b1, x: 20, y: 20, width: 200, height: 60, sequence: { images: [b1, b2], frames: [{ image: 0, duration: sec(1) }, { image: 1, duration: sec(2) }] } },
    ]
    // nhạc có đường cong âm lượng: tắt dần về 0 trong 2s cuối
    const ma = await img(files.tone)
    p.assets.push(ma)
    const mt = createTrack('audio', 'music')
    p.tracks.push(mt)
    const m = createAudioClip(ma, 0, { duration: sec(6) })
    setKeyframe(m, 'volume', sec(4), 1)
    setKeyframe(m, 'volume', sec(6), 0)
    mt.clips.push(m)

    // preview & export dùng chung trạng thái
    const sp = visualSpans(p).find((s) => s.clip.id === main.clips[1].id)!
    expect(spanStateAt(sp, sec(2.5), 640, 360, '16:9')!.mask).toEqual({ kind: 'wipe-left', p: 0.5 })

    const out = join(root, 'p1.mp4')
    await exportProject({ project: p, outPath: out, overlays, quality: 'draft', hardware: false, resolvePath: (a) => a.path, bins, tmpDir: join(root, 'tmp'), chunkSec: 3 })
    const pr = await probeMedia(bins, out)
    expect(pr.meta.duration! / 1e6).toBeGreaterThan(9.9)
    expect(pr.meta.duration! / 1e6).toBeLessThan(10.15)

    const isRed = (c: number[]): boolean => c[0] > 180 && c[1] < 90 && c[2] < 90
    const isBlue = (c: number[]): boolean => c[2] > 180 && c[0] < 90 && c[1] < 90
    const isGreen = (c: number[]): boolean => c[1] > 180 && c[0] < 90 && c[2] < 90
    // wipe-left 2→3s: giữa chuyển cảnh nửa trái vẫn đỏ, nửa phải đã xanh dương
    expect(isRed(pixel(out, 2.5, 60, 300))).toBe(true)
    expect(isBlue(pixel(out, 2.5, 560, 300))).toBe(true)
    // circle 4→5s: tâm đã xanh lá, góc vẫn xanh dương
    expect(isGreen(pixel(out, 4.5, 316, 176))).toBe(true)
    expect(isBlue(pixel(out, 4.5, 0, 0))).toBe(true)
    // keyframe x: hộp trắng ở bên trái lúc 0.1s, bên phải lúc 1.9s
    const lum = (c: number[]): number => (c[0] + c[1] + c[2]) / 3
    expect(lum(pixel(out, 1.9, 505, 176))).toBeGreaterThan(200)
    expect(lum(pixel(out, 1.9, 130, 176))).toBeLessThan(150)
    // xoay theo keyframe (~43°): góc của hình vuông chưa xoay phải là nền đỏ (không sót điểm ảnh khung cũ)
    expect(isRed(pixel(out, 1.9, 432, 115, 6, 6))).toBe(true)
    // keyframe độ đục: lúc 0.05s hộp mờ (≈0.3) → pha với nền đỏ
    const early = pixel(out, 0.05, 130, 176)
    expect(early[1]).toBeGreaterThan(40)
    expect(early[1]).toBeLessThan(140)
    // chữ chuỗi ảnh: 6.5s trắng, 7.5s vàng
    const w1 = pixel(out, 6.5, 60, 40)
    const w2 = pixel(out, 7.5, 60, 40)
    expect(w1[2]).toBeGreaterThan(200)
    expect(w2[2]).toBeLessThan(80)
    expect(w2[0]).toBeGreaterThan(200)
  })
})
