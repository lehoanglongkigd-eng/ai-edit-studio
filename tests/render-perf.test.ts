/**
 * Tối ưu tốc độ xuất / đọc source (0.6): các thay đổi phải giữ nguyên hình ra.
 *  - zoompan (Ken Burns) ép chạy ở YUV (không để rơi vào RGB cỡ 2×)
 *  - lớp đứng yên tràn khung (16:9 phủ 9:16) cắt phần ngoài khung trước khi chỉnh màu / ghép lớp
 *  - đo chuyển động + lưới khung hình trong một lượt giải mã cho kết quả y hệt hai lượt riêng
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { sec } from '@shared/time'
import { assetFromProbe, createImageClip, createProject, createVideoClip } from '@shared/timeline/factory'
import { ensureTrack } from '@shared/timeline/ops'
import type { Project } from '@shared/schema/project'
import { buildVideoJob, planWindows, visibleCrop, zoomFormat } from '../src/main/render/graph'
import { analyzeMotion } from '../src/main/media/analyze'
import { contactSheet } from '../src/main/media/sheets'
import { gridFor } from '../src/main/ai/montage-plan'
import { resolveFfmpeg } from '../src/main/media/ffmpeg'

const root = mkdtempSync(join(tmpdir(), 'nsv-perf-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

function project916(): Project {
  return createProject({ name: 't', aspectRatio: '9:16' })
}

describe('Xuất video — đồ thị lọc nhanh', () => {
  it('Ken Burns: đổi sang YUV trước zoompan (ảnh: một lần trước khi lặp khung; PNG giữ alpha)', () => {
    const p = project916()
    const tr = ensureTrack(p, 'video', 'main')
    const v = assetFromProbe('/m/a.mp4', 'video', { width: 3840, height: 2160, duration: sec(10), hasAudio: false, hasVideo: true, codec: 'h264' })
    const img = assetFromProbe('/m/b.png', 'image', { width: 1200, height: 1200, hasAudio: false, hasVideo: true })
    p.assets.push(v, img)
    const kb = { fromScale: 1, toScale: 1.1, fromX: 0.5, fromY: 0.5, toX: 0.5, toY: 0.5 }
    tr.clips.push({ ...createVideoClip(v, 0, { duration: sec(2) }), kenBurns: kb }, { ...createImageClip(img, sec(2), { duration: sec(2) }), kenBurns: kb })
    const g = buildVideoJob(p, planWindows(sec(4), 30, 60)[0], (a) => a.path, new Map()).graph
    expect(g).toMatch(/\[0:v\][^\n]*setsar=1,format=yuv420p,zoompan=/)
    // ảnh: đổi định dạng TRƯỚC loop (một lần), PNG có thể trong suốt → yuva420p
    expect(g).toMatch(/\[1:v\]scale=\d+:\d+:flags=bicubic,setsar=1,format=yuva420p,loop=/)
    expect(zoomFormat('image', undefined, '/x/a.JPG')).toBe('yuv420p')
    expect(zoomFormat('video', 'prores', '/x/a.mov')).toBe('yuva420p')
    expect(zoomFormat('video', 'hevc', '/x/a.mov')).toBe('yuv420p')
  })

  it('visibleCrop: phần nhìn thấy, mọi biên chẵn, khớp cách overlay làm tròn vị trí', () => {
    // 16:9 4K phủ khung 9:16 1080×1920 → rect 3414×1920 ở giữa
    expect(visibleCrop(540, 960, 3414, 1920, 1080, 1920)).toEqual({ sx: 1168, sy: 0, w: 1080, h: 1920, x: 0, y: 0 })
    // nằm gọn trong khung → không cắt
    expect(visibleCrop(540, 960, 1080, 1920, 1080, 1920)).toBeNull()
    expect(visibleCrop(540, 960, 600, 400, 1080, 1920)).toBeNull()
    // lệch phải, tràn cả trên dưới
    const r = visibleCrop(900, 960, 1200, 2400, 1080, 1920)!
    for (const n of [r.sx, r.sy, r.w, r.h, r.x, r.y]) expect(n % 2).toBe(0)
    expect(r.x).toBe(Math.trunc(900 - 600) & ~1)
    expect(r.x + r.w).toBeGreaterThanOrEqual(1080)
    expect(r.y).toBe(0)
    expect(r.h).toBe(1920)
    // ngoài khung hoàn toàn → không thấy gì
    expect(visibleCrop(-2000, 960, 1000, 1920, 1080, 1920)).toBeNull()
  })

  it('lớp đứng yên tràn khung được cắt trước chỉnh màu; lớp có keyframe vị trí thì không', () => {
    const p = project916()
    const tr = ensureTrack(p, 'video', 'main')
    const v = assetFromProbe('/m/a.mp4', 'video', { width: 3840, height: 2160, duration: sec(10), hasAudio: false, hasVideo: true, codec: 'h264' })
    p.assets.push(v)
    const still = { ...createVideoClip(v, 0, { duration: sec(2) }), color: { contrast: 1.2 } }
    const moving = { ...createVideoClip(v, sec(2), { duration: sec(2) }), keyframes: { x: [{ t: 0, v: 0.4 }, { t: sec(2), v: 0.6 }] } }
    tr.clips.push(still as never, moving as never)
    const g = buildVideoJob(p, planWindows(sec(4), 30, 60)[0], (a) => a.path, new Map()).graph
    const l0 = g.split('\n').find((l) => l.startsWith('[0:v]'))!
    const l1 = g.split('\n').find((l) => l.startsWith('[1:v]'))!
    expect(l0).toMatch(/scale=\d+:1920:flags=bicubic,setsar=1,crop=w=1080:h=1920:x=\d+:y=0:exact=1/)
    // cắt trước format=rgba
    expect(l0.indexOf('crop=')).toBeLessThan(l0.indexOf('format=rgba'))
    expect(l1).not.toContain('crop=')
    // overlay của lớp đã cắt đặt ở số cố định
    expect(g).toMatch(/overlay=x='0':y='0'/)
    // tắt được (để so sánh)
    expect(buildVideoJob(p, planWindows(sec(4), 30, 60)[0], (a) => a.path, new Map(), { visibleCrop: false }).graph).not.toContain('crop=w=')
  })

  it('cắt phần ngoài khung cho hình y hệt (ffmpeg, mã hoá không mất dữ liệu)', async () => {
    const bins = await resolveFfmpeg()
    const src = join(root, 'wide.mp4')
    execFileSync(bins.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-y', src])
    const p = createProject({ name: 't', aspectRatio: '9:16' })
    p.settings.width = 360
    p.settings.height = 640
    const tr = ensureTrack(p, 'video', 'main')
    const v = assetFromProbe(src, 'video', { width: 640, height: 360, duration: sec(1), hasAudio: false, hasVideo: true, codec: 'h264' })
    p.assets.push(v)
    tr.clips.push({ ...createVideoClip(v, 0, { duration: sec(1) }), color: { saturation: 1.3 } } as never)
    const w = planWindows(sec(1), 30, 60)[0]
    const render = (crop: boolean): Buffer => {
      const job = buildVideoJob(p, w, (a) => a.path, new Map(), { visibleCrop: crop })
      expect(job.graph.includes('crop=w=')).toBe(crop)
      return execFileSync(bins.ffmpeg, ['-v', 'error', ...job.inputArgs, '-filter_complex', job.graph, '-map', `[${job.outLabel}]`, '-frames:v', '10', '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-'], { maxBuffer: 64 << 20 })
    }
    const a = render(false)
    const b = render(true)
    expect(b.length).toBe(a.length)
    let maxDiff = 0
    for (let i = 0; i < a.length; i++) maxDiff = Math.max(maxDiff, Math.abs(a[i] - b[i]))
    // chỉ có thể lệch ±vài mức ở cột mép (nội suy màu khi đổi hệ màu), không nhìn thấy được
    expect(maxDiff).toBeLessThanOrEqual(4)
  })
})

describe('Đọc source — một lượt giải mã', () => {
  it('đo chuyển động + lưới khung hình gộp một lượt = hai lượt riêng (y hệt)', async () => {
    const bins = await resolveFfmpeg()
    const src = join(root, 'clip.mp4')
    execFileSync(bins.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=25:d=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-y', src])
    const g = gridFor(4)
    const sep = await analyzeMotion(bins, src)
    await contactSheet(bins, src, 4, join(root, 'a.jpg'))
    const one = await analyzeMotion(bins, src, 0.25, { sheet: { out: join(root, 'b.jpg'), ...g } })
    expect(one).toEqual(sep)
    expect(readFileSync(join(root, 'b.jpg')).equals(readFileSync(join(root, 'a.jpg')))).toBe(true)
  })

  it('(0.18) clip dài có khung khoá thưa: giải mã đủ để đo hình, nhưng không đo máy quay cả clip', async () => {
    const bins = await resolveFfmpeg()
    const src = join(root, 'thua.mp4')
    execFileSync(bins.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=160x284:r=10:d=30', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '600', '-sc_threshold', '0', '-pix_fmt', 'yuv420p', '-y', src])
    const long = await analyzeMotion(bins, src, 0.5, { keyframes: true, durationSec: 30, camera: true })
    expect([long.mode, long.step, long.camera]).toEqual(['full', 0.25, undefined])
    expect(long.motion.length).toBeGreaterThan(100)
    // đo thẳng, không qua khung khoá (clip ngắn) thì vẫn có
    expect((await analyzeMotion(bins, src, 0.25, { durationSec: 30, camera: true })).camera).toBeDefined()
  })

  it('huỷ giữa chừng → dừng ngay', async () => {
    const bins = await resolveFfmpeg()
    const src = join(root, 'clip.mp4')
    const ctrl = new AbortController()
    ctrl.abort()
    await expect(analyzeMotion(bins, src, 0.25, { signal: ctrl.signal })).rejects.toThrow(/huỷ/)
  })
})
