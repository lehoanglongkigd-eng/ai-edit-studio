import { mkdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { enablePatches, produceWithPatches } from 'immer'
import { beforeAll, describe, expect, it } from 'vitest'
import type { TextOverlay } from '@shared/ipc'
import { validateProjectIntegrity, type Project } from '@shared/schema/project'
import { sec } from '@shared/time'
import { assetFromProbe, createImageClip, createProject, createTextClip, createTrack } from '@shared/timeline/factory'
import { EFFECT_CATALOG, EFFECT_LABEL } from '@shared/timeline/effects'
import { deleteClips, ensureGradeSpan, gradeTrack, insertMedia, insertTrack, placeClip, projectDuration, projectGrade, setProjectGrade } from '@shared/timeline/ops'
import { autoBalanceColors, balanceFromStats, matchReferenceColor, rgbStats } from '../src/main/brain/compile/grade'
import { resolveFfmpeg, runFfmpegCapture, type FfmpegBins } from '../src/main/media/ffmpeg'
import { probeMedia } from '../src/main/media/probe'
import { exportProject } from '../src/main/render/exporter'
import { buildVideoJob } from '../src/main/render/graph'

enablePatches()

const fakeVideo = (name: string, durSec = 4) =>
  assetFromProbe(`/tmp/${name}.mp4`, 'video', { duration: sec(durSec), width: 640, height: 360, hasAudio: false, hasVideo: true })

function layered(): Project {
  const p = createProject({ aspectRatio: '16:9' })
  insertMedia(p, fakeVideo('a'), 0)
  insertMedia(p, fakeVideo('b', 2), sec(1)) // chồng lên → track lớp phủ
  const title = insertTrack(p, createTrack('text', 'title'))
  placeClip(p, createTextClip('Chào', 0, { duration: sec(2) }), title.id)
  insertTrack(p, createTrack('video', 'sticker'))
  insertTrack(p, createTrack('audio', 'music'))
  return p
}

const idx = (p: Project, pred: (t: Project['tracks'][number]) => boolean): number[] => p.tracks.flatMap((t, i) => (pred(t) ? [i] : []))

describe('Màu toàn bài — track & phủ timeline', () => {
  it('setProjectGrade đặt track ngay trên video, dưới chữ & sticker, phủ hết dự án; null thì gỡ bỏ', () => {
    const p = layered()
    const color = { brightness: 0.05, contrast: 1.2, saturation: 0.8, look: 'cinema', lookAmount: 0.6 }
    setProjectGrade(p, color)
    const g = gradeTrack(p)!
    expect(g.name).toBe('Màu toàn bài')
    expect(g.role).toBe('effect')
    const gi = p.tracks.indexOf(g)
    for (const i of idx(p, (t) => t.type === 'video' && t.role !== 'sticker')) expect(i).toBeLessThan(gi)
    for (const i of idx(p, (t) => t.type === 'text' || t.role === 'sticker')) expect(i).toBeGreaterThan(gi)
    expect(g.clips).toHaveLength(1)
    expect(g.clips[0]).toMatchObject({ type: 'effect', effect: 'grade', start: 0, duration: sec(4), color })
    expect(projectGrade(p)).toEqual(color)
    expect(validateProjectIntegrity(p).errors).toEqual([])
    // cập nhật: vẫn một clip
    setProjectGrade(p, { brightness: 0, contrast: 1, saturation: 0 })
    expect(gradeTrack(p)!.clips).toHaveLength(1)
    expect(projectGrade(p)?.saturation).toBe(0)
    // trung tính / null → gỡ track
    setProjectGrade(p, { brightness: 0, contrast: 1, saturation: 1 })
    expect(gradeTrack(p)).toBeNull()
    expect(p.tracks.some((t) => t.name === 'Màu toàn bài')).toBe(false)
    setProjectGrade(p, null)
    expect(projectGrade(p)).toBeNull()
  })

  it('ensureGradeSpan: giãn/co theo timeline, giữ đúng tầng khi thêm track; không sinh patch khi không đổi', () => {
    const p = createProject({ aspectRatio: '9:16' })
    insertMedia(p, fakeVideo('a'), 0)
    ensureGradeSpan(p) // chưa có màu → không làm gì
    expect(gradeTrack(p)).toBeNull()
    setProjectGrade(p, { brightness: 0, contrast: 1, saturation: 1.3 })
    const img = createImageClip(fakeVideo('img'), sec(4), { duration: sec(3) })
    p.tracks[0].clips.push(img)
    expect(projectDuration(p)).toBe(sec(7))
    ensureGradeSpan(p)
    expect(gradeTrack(p)!.clips[0].duration).toBe(sec(7))
    deleteClips(p, [img.id])
    ensureGradeSpan(p)
    expect(gradeTrack(p)!.clips[0].duration).toBe(sec(4))
    expect(projectDuration(p)).toBe(sec(4))
    // track chữ đầu tiên được chèn ngay sau video (dưới lớp màu) → ensureGradeSpan đưa lớp màu xuống dưới chữ
    const title = insertTrack(p, createTrack('text', 'title'))
    expect(p.tracks.indexOf(title)).toBeLessThan(p.tracks.indexOf(gradeTrack(p)!))
    ensureGradeSpan(p)
    expect(p.tracks.indexOf(title)).toBeGreaterThan(p.tracks.indexOf(gradeTrack(p)!))
    // lớp phủ video mới nằm dưới lớp màu
    insertMedia(p, fakeVideo('ov', 1), sec(1))
    ensureGradeSpan(p)
    const gi = p.tracks.indexOf(gradeTrack(p)!)
    expect(idx(p, (t) => t.type === 'video').every((i) => i < gi)).toBe(true)
    // như trong editor.apply: không đổi gì → không có patch (không thêm bước Undo thừa)
    const [, patches] = produceWithPatches(p, (d) => ensureGradeSpan(d))
    expect(patches).toEqual([])
    const [next, patches2] = produceWithPatches(p, (d) => {
      d.tracks[0].clips[0].duration = sec(6)
      ensureGradeSpan(d)
    })
    expect(patches2.length).toBeGreaterThan(1)
    expect(gradeTrack(next)!.clips[0].duration).toBe(sec(6))
  })

  it('danh mục: lớp màu có nhãn nhưng không nằm trong danh sách chọn hiệu ứng', () => {
    expect(EFFECT_LABEL.grade).toBe('Màu toàn bài')
    expect(EFFECT_CATALOG.some((e) => e.type === 'grade')).toBe(false)
  })

  it('đồ thị FFmpeg: lớp màu dùng curves/colorchannelmixer, trung tính → null', () => {
    const p = createProject({ aspectRatio: '16:9' })
    insertMedia(p, fakeVideo('a', 2), 0)
    setProjectGrade(p, { brightness: 0, contrast: 1.3, saturation: 0.5, vignette: 0.4 })
    const job = buildVideoJob(p, { from: 0, to: sec(2) }, (a) => a.path, new Map())
    expect(job.graph).toMatch(/curves=r=/)
    expect(job.graph).toMatch(/colorchannelmixer=rr=/)
    expect(job.graph).toMatch(/vignette=angle=/)
    const gc = gradeTrack(p)!.clips[0]
    if (gc.type === 'effect') delete gc.color
    expect(buildVideoJob(p, { from: 0, to: sec(2) }, (a) => a.path, new Map()).graph).toMatch(/\[eb\d+\]null\[ec\d+\]/)
  })
})

describe('Màu toàn bài — xuất & đo màu (FFmpeg thật)', () => {
  let bins: FfmpegBins
  const root = join(tmpdir(), `aies-grade-${Date.now()}`)
  const media: Record<string, string> = {}
  const W = 320
  const H = 180

  beforeAll(async () => {
    bins = await resolveFfmpeg()
    await mkdir(root, { recursive: true })
    const mk = async (name: string, color: string, kind: 'mp4' | 'png' = 'mp4', size = `${W}x${H}`): Promise<void> => {
      const out = join(root, `${name}.${kind}`)
      const args = kind === 'mp4' ? ['-f', 'lavfi', '-i', `color=c=${color}:s=${size}:r=30:d=1.5`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', out] : ['-f', 'lavfi', '-i', `color=c=${color}:s=${size},format=rgba`, '-frames:v', '1', out]
      await runFfmpegCapture(bins, ['-loglevel', 'error', ...args])
      media[name] = out
    }
    await Promise.all([mk('blue', '0x3366cc'), mk('grey', '0x808080'), mk('dark', '0x202020'), mk('bluish', '0x6080b0'), mk('redText', '0xcc3333', 'png', '80x40')])
  })

  async function asset(path: string) {
    const pr = await probeMedia(bins, path)
    return assetFromProbe(pr.path, pr.kind, pr.meta)
  }

  /** Màu trung bình (0..255) của vùng [x0,x1)×[y0,y1) tại giây t */
  async function regionMean(file: string, t: number, x0: number, y0: number, x1: number, y1: number): Promise<[number, number, number]> {
    const raw = `${file}.${t}.rgb`
    await runFfmpegCapture(bins, ['-loglevel', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', raw])
    const buf = await readFile(raw)
    const s = [0, 0, 0]
    let n = 0
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        const i = (y * W + x) * 3
        s[0] += buf[i]
        s[1] += buf[i + 1]
        s[2] += buf[i + 2]
        n++
      }
    return s.map((v) => v / n) as [number, number, number]
  }

  async function exportGraded(src: string, color: Parameters<typeof setProjectGrade>[1], name: string, withText = false): Promise<string> {
    const p = createProject({ aspectRatio: '16:9', name })
    p.settings.width = W
    p.settings.height = H
    insertMedia(p, await asset(src), 0)
    const overlays: TextOverlay[] = []
    if (withText) {
      const tr = insertTrack(p, createTrack('text', 'title'))
      const t = createTextClip('A', 0, { duration: sec(1.5) })
      placeClip(p, t, tr.id)
      overlays.push({ clipId: t.id, pngBase64: (await readFile(media.redText)).toString('base64'), x: 0, y: 0, width: 80, height: 40 })
    }
    setProjectGrade(p, color)
    const out = join(root, `${name}.mp4`)
    await exportProject({ project: p, outPath: out, overlays, quality: 'draft', hardware: false, resolvePath: (a) => a.path, bins, tmpDir: join(root, `tmp-${name}`), chunkSec: 2 })
    return out
  }

  it('bão hoà 0 → video thành xám, chữ (nằm trên lớp màu) giữ nguyên màu', async () => {
    const src = await regionMean(media.blue, 0.75, 200, 100, 300, 170)
    expect(src[2] - src[0]).toBeGreaterThan(100)
    const out = await exportGraded(media.blue, { brightness: 0, contrast: 1, saturation: 0 }, 'sat0', true)
    const vid = await regionMean(out, 0.75, 200, 100, 300, 170)
    expect(Math.abs(vid[2] - vid[0])).toBeLessThan(10)
    expect(Math.abs(vid[1] - vid[0])).toBeLessThan(10)
    const txt = await regionMean(out, 0.75, 10, 10, 70, 30)
    expect(txt[0] - txt[2]).toBeGreaterThan(100)
  })

  it('nhiệt độ +1 → đỏ tăng, lam giảm (cùng công thức wbGains với Preview)', async () => {
    const src = await regionMean(media.grey, 0.75, 40, 40, 280, 140)
    const out = await exportGraded(media.grey, { brightness: 0, contrast: 1, saturation: 1, temperature: 1 }, 'warm')
    const res = await regionMean(out, 0.75, 40, 40, 280, 140)
    expect(res[0]).toBeGreaterThan(src[0] + 8)
    expect(res[2]).toBeLessThan(src[2] - 8)
  })

  it('tự cân màu: clip tối → phơi sáng dương; clip ám xanh → ấm lên; khớp màu theo mẫu xám tối → giảm bão hoà & sáng', async () => {
    const p = createProject({ aspectRatio: '16:9' })
    const dark = insertMedia(p, await asset(media.dark), 0)
    const bluish = insertMedia(p, await asset(media.bluish), sec(1.5))
    const t0 = Date.now()
    const res = await autoBalanceColors(p, bins)
    expect(Date.now() - t0).toBeLessThan(5000)
    expect(res[dark.id].exposure).toBeGreaterThan(0.3)
    expect(res[bluish.id].temperature).toBeGreaterThan(0.1)
    expect(Math.abs(res[dark.id].temperature ?? 0)).toBeLessThan(0.05)
    const m = await matchReferenceColor(p, media.dark, bins)
    expect(m.saturation).toBeLessThan(0.9)
    expect(m.brightness).toBeLessThan(0)
    // thuần: ảnh đã cân bằng thì gần như không chỉnh
    const mid = new Uint8Array(48 * 48 * 3).map((_, i) => (i % 3 === 0 ? 110 : 125) + ((i * 7) % 60))
    const fix = balanceFromStats(rgbStats(mid))
    expect(Math.abs(fix.exposure ?? 0)).toBeLessThan(0.3)
  })

  it('(0.9.4) cảnh tối có vùng rất sáng (đám cháy, đèn đêm) → không đẩy sáng, không làm cháy thêm', () => {
    // 85% điểm ảnh tối (~30), 15% vùng lửa gần trắng (~250) — trước đây bị +1 stop theo độ sáng trung bình
    const px = 48 * 48
    const fire = new Uint8Array(px * 3).map((_, i) => (Math.floor(i / 3) < px * 0.15 ? (i % 3 === 2 ? 200 : 252) : i % 3 === 0 ? 40 : 28))
    const st = rgbStats(fire)
    expect(st.clip!).toBeGreaterThan(0.1)
    const fix = balanceFromStats(st)
    expect(fix.exposure ?? 0).toBeLessThanOrEqual(0)
    expect(fix.contrast ?? 1).toBeLessThanOrEqual(1)
    // cảnh tối đều (không vùng cháy) → chỉ sáng lên nhẹ, có trần
    const dim = balanceFromStats(rgbStats(new Uint8Array(px * 3).fill(35)))
    expect(dim.exposure ?? 0).toBeGreaterThan(0)
    expect(dim.exposure ?? 0).toBeLessThanOrEqual(0.35)
  })
})
