import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { analyzeVideo, detectBeats, pickBestWindow } from '../src/main/media/analyze'
import { resolveFfmpeg, runFfmpegCapture, type FfmpegBins } from '../src/main/media/ffmpeg'

let bins: FfmpegBins
const root = join(tmpdir(), `aies-phase2-${Date.now()}`)

beforeAll(async () => {
  bins = await resolveFfmpeg()
  await mkdir(root, { recursive: true })
})

describe('Phân tích media', () => {
  it('phát hiện nhịp nhạc 120 BPM', async () => {
    const f = join(root, 'click120.wav')
    // tiếng "tách" 40ms mỗi 0,5s + nền sine nhỏ, lệch pha 0,1s
    await runFfmpegCapture(bins, [
      '-loglevel', 'error', '-f', 'lavfi', '-i',
      "aevalsrc='0.9*sin(2*PI*1000*t)*lt(mod(t-0.1+0.5,0.5),0.04)+0.05*sin(2*PI*220*t)':s=22050:d=12",
      f,
    ])
    const b = await detectBeats(bins, f)
    expect(b.bpm).toBeGreaterThan(117)
    expect(b.bpm).toBeLessThan(123)
    expect(b.beats.length).toBeGreaterThan(18)
    // các beat rơi gần 0.1 + k*0.5
    const off = b.beats.slice(2, 10).map((t) => Math.abs(((t - 0.1 + 0.25) % 0.5) - 0.25))
    expect(Math.max(...off)).toBeLessThan(0.06)
  })

  it('chọn đoạn đẹp: tránh đoạn tối & điểm cắt', async () => {
    const f = join(root, 'mixed.mp4')
    // 0–3s đen, 3–6s sáng có chuyển động, 6–9s cảnh khác (cắt tại 6s)
    await runFfmpegCapture(bins, [
      '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'color=c=black:s=320x180:r=25:d=3',
      '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=25:d=3',
      '-f', 'lavfi', '-i', 'mandelbrot=s=320x180:r=25:end_scale=0.5,trim=duration=3',
      '-filter_complex', '[0][1][2]concat=n=3:v=1:a=0', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', f,
    ])
    const a = await analyzeVideo(bins, f)
    expect(a.duration).toBeGreaterThan(8)
    expect(a.cuts.some((c) => Math.abs(c - 3) < 0.6)).toBe(true)
    expect(a.cuts.some((c) => Math.abs(c - 6) < 0.6)).toBe(true)
    const s = pickBestWindow(a, 2)
    expect(s).toBeGreaterThanOrEqual(3)
    expect(s + 2).toBeLessThanOrEqual(6.01 + 3)
    expect(s < 6 ? s + 2 <= 6.01 : true).toBe(true)
    // đã dùng đoạn 3–5 → chọn chỗ khác
    const s2 = pickBestWindow(a, 2, [[s, s + 2]])
    expect(Math.abs(s2 - s)).toBeGreaterThanOrEqual(1)
  })
})

import { writeFile } from 'node:fs/promises'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
import { applyCorrections, lessonsFromEdit, mergeLessons } from '@shared/styles/lessons'
import { sec } from '@shared/time'
import { assetFromProbe, createImageClip, createProject, createTextClip, createTrack } from '@shared/timeline/factory'
import { clipEnd } from '@shared/timeline/ops'
import type { Project, Scene } from '@shared/schema/project'
import { redoScene, runDirector } from '../src/main/ai/director'
import { fillComfyWorkflow, placeholderFootage } from '../src/main/ai/providers/footage'
import { wordsFromCharTimes } from '../src/main/ai/providers/speech'
import { VisualPlanner } from '../src/main/ai/visuals'
import { makeTestMedia } from './helpers/media'

describe('Học từ chỉnh sửa', () => {
  it('rút bài học đổi hình + từ điển sửa lỗi phụ đề', () => {
    const p = createProject()
    const a1 = assetFromProbe('/m/bien.jpg', 'image', { width: 10, height: 10, hasAudio: false, hasVideo: true }, { type: 'local' }, { description: 'biển xanh' })
    const a2 = assetFromProbe('/m/lang-chai.jpg', 'image', { width: 10, height: 10, hasAudio: false, hasVideo: true }, { type: 'local' }, { description: 'người kéo lưới' })
    p.assets.push(a1, a2)
    p.scenes = [{ id: 's1', index: 0, title: 'Làng chài', narration: 'Người dân làng chài kéo lưới', keywords: [], directives: [], start: 0, duration: sec(4), timingSource: 'tts' }]
    p.tracks[0].clips.push(createImageClip(a1, 0, { duration: sec(4), sceneId: 's1', ai: { generated: true } }))
    const sub = createTrack('text', 'subtitle')
    sub.clips.push(createTextClip('Làng chài Nhơn Lí rất đẹp', 0, { kind: 'subtitle', sceneId: 's1' }))
    p.tracks.push(sub)
    const edited: Project = JSON.parse(JSON.stringify(p))
    edited.tracks[0].clips[0] = { ...edited.tracks[0].clips[0], assetId: a2.id } as typeof edited.tracks[0]['clips'][0]
    ;(edited.tracks[1].clips[0] as { text: string }).text = 'Làng chài Nhơn Lý rất đẹp'
    const lessons = lessonsFromEdit(p, edited)
    expect(lessons.examples[0].kind).toBe('visual')
    expect(lessons.examples[0].user).toContain('người kéo lưới')
    expect(lessons.corrections).toEqual([{ from: 'Lí', to: 'Lý', count: 1 }])
    const { style } = mergeLessons(BUILTIN_STYLES[0], lessons)
    expect(style.examples).toHaveLength(1)
    expect(applyCorrections('THĂM NHƠN LÍ, ĐẸP', style.corrections)).toBe('THĂM NHƠN LÝ, ĐẸP')
    expect(applyCorrections('Lí do', style.corrections)).toBe('Lý do')
  })
})

describe('Nhà cung cấp mới (phần xử lý dữ liệu)', () => {
  it('ElevenLabs: ghép mốc ký tự thành mốc từ', () => {
    const w = wordsFromCharTimes(['X', 'i', 'n', ' ', 'c', 'h', 'à', 'o'], [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7], [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8])
    expect(w).toEqual([
      { text: 'Xin', start: 0, end: 0.3 },
      { text: 'chào', start: 0.4, end: 0.8 },
    ])
  })
  it('ComfyUI: thay biến trong workflow, giữ kiểu số', () => {
    const wf = { '3': { inputs: { seed: '{{seed}}', text: 'a photo of {{prompt}}', width: '{{width}}' } } }
    expect(fillComfyWorkflow(wf, { seed: 42, prompt: 'biển', width: 1024 })).toEqual({ '3': { inputs: { seed: 42, text: 'a photo of biển', width: 1024 } } })
  })
})

describe('Cắt theo nhịp nhạc', () => {
  it('điểm cắt rơi đúng beat', () => {
    const scenes: Scene[] = [{ id: 's', index: 0, narration: 'abc', keywords: [], directives: [], start: 0, duration: sec(8), timingSource: 'estimated' }]
    const style = { ...BUILTIN_STYLES[1], pacing: { ...BUILTIN_STYLES[1].pacing, avgShotSec: 2, beatSync: true } }
    const beats = [0.5, 1.0, 1.5, 2.1, 2.6, 3.1, 3.6, 4.2, 4.7, 5.2, 5.7, 6.3, 6.8, 7.3].map((b) => sec(b))
    const pl = new VisualPlanner({ style, scenes, assets: [], aspect: '16:9', width: 1920, height: 1080, genDir: '/tmp', genEnabled: false, runId: 'r', seed: 1, beats })
    const shots = pl.planInterval(0, 0, sec(8))
    expect(shots.length).toBeGreaterThan(2)
    for (const s of shots.slice(1)) expect(beats).toContain(s.start)
  })
})

describe('Director + dựng lại phân cảnh (FFmpeg thật)', () => {
  it('chọn đoạn đẹp & dựng lại 1 phân cảnh giữ clip người dùng đã sửa', async () => {
    const media = join(root, 'media2')
    await makeTestMedia(bins, media)
    const script = '# Biển\nBiển xanh lúc bình minh thật đẹp. Sóng vỗ nhẹ nhàng.\n\n# Phố\nThành phố đêm rực rỡ ánh đèn, người qua lại.'
    const projectDir = join(root, 'proj2')
    const deps = {
      bins,
      providers: { llm: null, asr: null, tts: null, footage: [placeholderFootage(bins)] },
      onProgress: () => undefined,
      analyze: (p: string) => analyzeVideo(bins, p),
    }
    const { project } = await runDirector(
      {
        req: { projectName: 'R', mediaFolders: [media], mediaFiles: [], voicePaths: [], voiceMode: 'estimate', styleId: BUILTIN_STYLES[0].id, aspectRatio: '16:9', generateFootage: false, useLlm: false, smartSegments: true },
        scriptText: script,
        style: BUILTIN_STYLES[0],
        projectDir,
        runId: 'run_redo',
      },
      deps,
    )
    const main = project.tracks.find((t) => t.role === 'main')!
    expect(main.clips.some((c) => c.ai?.reason?.includes('đoạn đẹp'))).toBe(true)
    const sc = project.scenes[1]
    const inScene = main.clips.filter((c) => c.sceneId === sc.id)
    expect(inScene.length).toBeGreaterThan(0)
    // người dùng đã chỉnh clip đầu của phân cảnh 2 → phải được giữ nguyên
    inScene[0].ai = { ...inScene[0].ai!, userModified: true }
    const file = join(projectDir, 'project.json')
    await writeFile(file, JSON.stringify(project))
    const res = await redoScene({ project, projectFile: file, sceneId: sc.id, style: BUILTIN_STYLES[0], variant: 1, generateFootage: false, projectDir }, deps)
    expect(res.removeIds).not.toContain(inScene[0].id)
    expect(res.removeIds.length).toBe(inScene.length - 1)
    const kept = inScene[0]
    for (const c of res.main) {
      expect(c.sceneId).toBe(sc.id)
      expect(c.start >= clipEnd(kept) - 1 || clipEnd(c) <= kept.start + 1).toBe(true)
    }
    const covered = res.main.reduce((s, c) => s + c.duration, 0) + kept.duration
    expect(Math.abs(covered - sc.duration)).toBeLessThan(sec(0.2))
  })
})

import { snapCutsToBeats } from '@shared/timeline/beat-ops'
describe('Căn cắt theo nhịp trên timeline', () => {
  it('dời điểm nối giữa hai clip vào beat gần nhất', () => {
    const p = createProject()
    const a = assetFromProbe('/a.png', 'image', { width: 10, height: 10, hasAudio: false, hasVideo: true })
    p.assets.push(a)
    p.tracks[0].clips.push(createImageClip(a, 0, { duration: sec(2.2) }), createImageClip(a, sec(2.2), { duration: sec(2.0) }))
    const n = snapCutsToBeats(p, [sec(1.5), sec(2.0), sec(2.5)], sec(0.3))
    expect(n).toBe(1)
    expect(p.tracks[0].clips[0].duration).toBe(sec(2.0))
    expect(p.tracks[0].clips[1].start).toBe(sec(2.0))
    expect(clipEnd(p.tracks[0].clips[1])).toBe(sec(4.2))
  })
})
