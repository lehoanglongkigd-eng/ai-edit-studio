/**
 * A-roll: dùng HÌNH người nói trong video tự quay — cắt lặng đồng bộ hình + tiếng, zoom xen kẽ, B-roll phủ lên.
 */
import { copyFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { ProjectSchema, validateProjectIntegrity, type Scene, type VideoClip } from '@shared/schema/project'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
import { sec } from '@shared/time'
import { createVideoClip, assetFromProbe } from '@shared/timeline/factory'
import { clipEnd } from '@shared/timeline/ops'
import { applyPunchIns, arollBrollWindows, runDirector, snapToJoints } from '../src/main/ai/director'
import { placeholderFootage } from '../src/main/ai/providers/footage'
import { resolveFfmpeg, runFfmpegCapture, type FfmpegBins } from '../src/main/media/ffmpeg'
import { probeMedia } from '../src/main/media/probe'
import { prepareARoll, speechSegments } from '../src/main/media/voice-prep'
import { buildAudioJob } from '../src/main/render/graph'
import { makeTestMedia } from './helpers/media'

let bins: FfmpegBins
const root = join(tmpdir(), `aies-aroll-${Date.now()}`)
let talking = ''

/** Video "người nói": nói 1,5s — lặng 2s — nói 2s — lặng 0,4s — nói 1,5s — lặng 1,6s — nói 1s (có ồn nền) */
async function makeTalkingVideo(out: string): Promise<void> {
  const speak = '(lt(t,1.5)+between(t,3.5,5.5)+between(t,5.9,7.4)+between(t,9,10))'
  await runFfmpegCapture(bins, [
    '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=10.5',
    '-f', 'lavfi', '-i', `aevalsrc='0.45*sin(2*PI*200*t)*(0.6+0.4*sin(2*PI*4*t))*${speak}':s=48000:d=10.5`,
    '-f', 'lavfi', '-i', 'anoisesrc=color=pink:amplitude=0.008:d=10.5:r=48000',
    '-filter_complex', '[1:a][2:a]amix=inputs=2:normalize=0[a]',
    '-map', '0:v', '-map', '[a]', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', out,
  ])
}

beforeAll(async () => {
  bins = await resolveFfmpeg()
  await makeTestMedia(bins, join(root, 'media'))
  await mkdir(join(root, 'src'), { recursive: true })
  talking = join(root, 'src', 'tu-quay.mp4')
  await makeTalkingVideo(talking)
}, 120_000)

describe('A-roll — tìm đoạn nói & cắt lặng', () => {
  it('speechSegments: chỉ cắt khoảng lặng dài hơn ngưỡng, giữ lề trước/sau', () => {
    const rate = 8000
    const pcm = new Int16Array(rate * 8)
    const speak = (t: number): boolean => t < 1.5 || (t >= 3.5 && t < 5.5) || (t >= 5.9 && t < 7.4)
    for (let i = 0; i < pcm.length; i++) {
      const t = i / rate
      pcm[i] = (Math.random() - 0.5) * 200 + (speak(t) ? Math.sin(2 * Math.PI * 200 * t) * 9000 : 0)
    }
    const segs = speechSegments(pcm, rate, { maxPauseSec: 0.6 })
    // lặng 2s (1,5→3,5) bị cắt; lặng 0,4s (5,5→5,9) được giữ → 2 đoạn
    expect(segs).toHaveLength(2)
    expect(segs[0].start).toBeLessThanOrEqual(0.05)
    expect(segs[0].end).toBeGreaterThan(1.5)
    expect(segs[0].end).toBeLessThan(1.9)
    expect(segs[1].start).toBeGreaterThan(3.2)
    expect(segs[1].start).toBeLessThan(3.5)
    expect(segs[1].end).toBeGreaterThan(7.4)
    // không có tiếng nói → không có đoạn
    expect(speechSegments(pcm.map(() => (Math.random() - 0.5) * 200), rate, { maxPauseSec: 0.6 })).toEqual([])
  })

  it('prepareARoll: giữ hình gốc + tiếng sạch, trả các đoạn nói', async () => {
    const r = await prepareARoll(bins, talking, join(root, 'prep'), { denoise: true, normalize: true, compactPauses: true, maxPauseSec: 0.6 })
    expect(r).not.toBeNull()
    expect(r!.segments.length).toBe(3)
    expect(r!.keptSec).toBeLessThan(r!.sourceSec - 2.5)
    const v = await probeMedia(bins, r!.video)
    expect(v.kind).toBe('video')
    expect(v.meta.hasAudio).toBe(true)
    expect(Math.abs(v.meta.duration! / 1e6 - 10.5)).toBeLessThan(0.2)
    expect((await probeMedia(bins, r!.audio)).kind).toBe('audio')
    // không phải video → null
    expect(await prepareARoll(bins, r!.audio, join(root, 'prep'), { denoise: true, normalize: true, compactPauses: true, maxPauseSec: 0.6 })).toBeNull()
  }, 60_000)

  it('snapToJoints kéo ranh giới phân cảnh về chỗ cắt gần nhất', () => {
    const spans = [
      { start: 0, end: 2.1 },
      { start: 2.1, end: 5 },
      { start: 5, end: 8 },
    ]
    snapToJoints(spans, [1.9, 6], 0.35)
    expect(spans[0].end).toBe(1.9)
    expect(spans[1].start).toBe(1.9)
    // 5 cách chỗ cắt 6 quá xa → giữ nguyên
    expect(spans[1].end).toBe(5)
  })

  it('applyPunchIns: zoom đổi ở chỗ cắt nhảy, giữ nguyên khi liền mạch', () => {
    const a = assetFromProbe('/x.mp4', 'video', { duration: sec(20), width: 1920, height: 1080, hasAudio: true, hasVideo: true })
    const c1 = createVideoClip(a, 0, { sourceIn: 0, duration: sec(2) })
    const c2 = createVideoClip(a, sec(2), { sourceIn: sec(4), duration: sec(1) }) // cắt
    const c3 = createVideoClip(a, sec(3), { sourceIn: sec(5), duration: sec(1) }) // liền mạch với c2
    const c4 = createVideoClip(a, sec(4), { sourceIn: sec(9), duration: sec(1) }) // cắt
    applyPunchIns([c1, c2, c3, c4], 1.12)
    expect([c1, c2, c3, c4].map((c) => c.transform.scale)).toEqual([1, 1.12, 1.12, 1])
    expect(c2.transform.y).toBeGreaterThan(0.5)
  })

  it('arollBrollWindows: thấy mặt ở đầu, cảnh ngắn không chèn, cảnh có [FOOTAGE] luôn chèn', () => {
    const style = BUILTIN_STYLES.find((s) => s.id === 'style_vlog_talking')!
    const sc = (i: number, start: number, dur: number): Scene => ({ id: `s${i}`, index: i, start: sec(start), duration: sec(dur), narration: 'x', directives: [], keywords: [], timingSource: 'voice-file' }) as unknown as Scene
    const scenes = [sc(0, 0, 8), sc(1, 8, 2), sc(2, 10, 2), sc(3, 12, 20)]
    const voice = new Map(scenes.map((s, i) => [i, { start: s.start, end: s.start + s.duration }]))
    const parsed = scenes.map((_, i) => ({ directives: i === 2 ? [{ type: 'footage' as const, value: 'flycam', raw: '[FOOTAGE: flycam]' }] : [] }))
    const w = arollBrollWindows(scenes, voice, parsed as never, style)
    expect(w.find((x) => x.sceneIdx === 0)!.start).toBeGreaterThanOrEqual(sec(2))
    expect(w.some((x) => x.sceneIdx === 1)).toBe(false)
    expect(w.some((x) => x.sceneIdx === 2)).toBe(true)
    expect(w.filter((x) => x.sceneIdx === 3).length).toBeGreaterThanOrEqual(2)
    for (const x of w) expect(x.end).toBeLessThanOrEqual(scenes[x.sceneIdx].start + scenes[x.sceneIdx].duration)
  })
})

describe('A-roll — AI dựng trọn vẹn', () => {
  it('video tự quay → track chính là người nói (cắt lặng, khớp tiếng), B-roll phủ lên, nhạc tự hạ khi nói', async () => {
    const style = BUILTIN_STYLES.find((s) => s.id === 'style_vlog_talking')!
    const { project } = await runDirector(
      {
        req: {
          projectName: 'Vlog',
          mediaFolders: [join(root, 'media')],
          mediaFiles: [],
          voicePaths: [talking],
          voiceMode: 'files',
          styleId: style.id,
          aspectRatio: '9:16',
          generateFootage: true,
          useLlm: false,
          aroll: true,
        },
        scriptText: '# Mở đầu\nXin chào các bạn, hôm nay mình đi biển.\n\n# Biển\nBiển xanh ở đây rất đẹp và trong.\n\n# Kết\nCảm ơn các bạn đã xem video.',
        style,
        projectDir: join(root, 'project'),
        runId: 'run_aroll1',
      },
      {
        bins,
        providers: { llm: null, asr: null, tts: null, footage: [placeholderFootage(bins)] },
        onProgress: () => undefined,
        prepareARoll: (p, outDir, o) => prepareARoll(bins, p, outDir, { denoise: o.clean, normalize: o.clean, compactPauses: o.compactPauses, maxPauseSec: o.maxPauseSec }),
      },
    )
    expect(() => ProjectSchema.parse(project)).not.toThrow()
    expect(validateProjectIntegrity(project).errors).toEqual([])
    const main = project.tracks.find((t) => t.role === 'main')!
    const arollAsset = project.assets.find((a) => a.tags.includes('aroll'))!
    expect(arollAsset.kind).toBe('video')
    const clips = main.clips as VideoClip[]
    expect(clips.length).toBeGreaterThanOrEqual(3)
    // mọi clip chính là người nói, có tiếng, nối liền không khoảng trống
    let t = 0
    for (const c of clips) {
      expect(c.assetId).toBe(arollAsset.id)
      expect(c.muted).toBe(false)
      expect(Math.abs(c.start - t)).toBeLessThan(2000)
      t = clipEnd(c)
    }
    // đã cắt lặng: tổng ngắn hơn video gốc ≥ 2,5s; không còn track voice riêng
    expect(t).toBeLessThan(sec(10.5 - 2.5))
    expect(project.tracks.find((t) => t.role === 'voice')).toBeUndefined()
    // có zoom xen kẽ ở chỗ cắt
    expect(clips.some((c) => c.transform.scale > 1)).toBe(true)
    // B-roll (nếu có) nằm trên track phủ, không đè 2 giây đầu
    for (const b of project.tracks.find((x) => x.role === 'overlay')?.clips ?? []) expect(b.start).toBeGreaterThanOrEqual(sec(2) - 1000)
    // xuất: tiếng người nói vào "bus giọng" → nhạc tự hạ (sidechain)
    const job = buildAudioJob(project, t, (a) => (a.path.startsWith('/') ? a.path : join(root, 'project', a.path)), { ducking: true })
    if (project.tracks.some((x) => x.role === 'music' && x.clips.length)) expect(job.graph).toContain('sidechaincompress')
  }, 120_000)

  it('nhiều clip quay lại nhiều lần → chọn take đạt cho từng câu, câu chưa quay thành cảnh B-roll + chữ', async () => {
    const style = BUILTIN_STYLES.find((s) => s.id === 'style_vlog_talking')!
    const a = join(root, 'src', 'take-a.mp4')
    const b = join(root, 'src', 'take-b.mp4')
    await copyFile(talking, a)
    await copyFile(talking, b)
    // mốc từ giả (theo âm thanh CHỈ gồm đoạn nói: 0–1,6s | lặng 0,3s | đoạn 2 từ ~1,9s…):
    // clip A đọc hỏng "xin chào" ở đoạn 1 rồi đọc lại đủ câu ở đoạn 2; clip B đọc câu 2 ở đoạn 2
    const at = (text: string, t0: number, step: number): { text: string; start: number; end: number }[] =>
      text.split(' ').map((w, i) => ({ text: w, start: t0 + i * step, end: t0 + i * step + step * 0.8 }))
    const wordsA = [...at('xin chào', 0, 0.5), ...at('xin chào các bạn hôm nay mình đi biển', 2.05, 0.4)]
    const wordsB = at('biển xanh ở đây rất đẹp và trong', 2.05, 0.45)
    const { project, warnings } = await runDirector(
      {
        req: {
          projectName: 'Takes',
          mediaFolders: [join(root, 'media')],
          mediaFiles: [],
          voicePaths: [a, b],
          voiceMode: 'files',
          styleId: style.id,
          aspectRatio: '9:16',
          generateFootage: true,
          useLlm: false,
          aroll: true,
        },
        scriptText:
          '# Mở đầu\nXin chào các bạn, hôm nay mình đi biển.\n\n# Biển\nBiển xanh ở đây rất đẹp và trong.\n\n# Kết\nCảm ơn các bạn đã xem video.\n[TEXT: HẸN GẶP LẠI]',
        style,
        projectDir: join(root, 'project-takes'),
        runId: 'run_takes1',
      },
      {
        bins,
        providers: {
          llm: null,
          asr: { id: 'fake', transcribe: async (p) => ({ text: '', words: basename(p).startsWith('take-a') ? wordsA : wordsB }) },
          tts: null,
          footage: [placeholderFootage(bins)],
        },
        onProgress: () => undefined,
        prepareARoll: (p, outDir, o) =>
          prepareARoll(bins, p, outDir, { denoise: o.clean, normalize: o.clean, compactPauses: o.compactPauses, maxPauseSec: o.maxPauseSec }, undefined, o.mux ?? true),
      },
    )
    expect(() => ProjectSchema.parse(project)).not.toThrow()
    expect(validateProjectIntegrity(project).errors).toEqual([])
    const arollAssets = project.assets.filter((x) => x.tags.includes('aroll'))
    expect(arollAssets).toHaveLength(2)
    const main = project.tracks.find((t) => t.role === 'main')!
    const [s0, s1, s2] = project.scenes
    const inScene = (sid: string) => main.clips.filter((c) => c.sceneId === sid) as VideoClip[]
    // câu 1: lấy lần đọc đạt (từ ~3,5s), bỏ lần đọc hỏng ở đầu clip
    const c0 = inScene(s0.id)
    expect(c0.length).toBeGreaterThanOrEqual(1)
    expect(c0[0].assetId).toBe(arollAssets[0].id)
    expect(c0[0].sourceIn).toBeGreaterThan(sec(3))
    // câu 2: clip B
    expect(inScene(s1.id).every((c) => c.assetId === arollAssets[1].id)).toBe(true)
    // câu 3 chưa quay → cảnh ngắn, hình B-roll nằm trên track chính, có chữ, không phụ đề
    expect(s2.duration).toBeLessThanOrEqual(sec(3.5))
    const fill = inScene(s2.id)
    expect(fill.length).toBeGreaterThanOrEqual(1)
    expect(fill.every((c) => !arollAssets.some((x) => x.id === c.assetId))).toBe(true)
    const texts = project.tracks.filter((t) => t.type === 'text').flatMap((t) => t.clips) as { kind?: string; sceneId?: string }[]
    expect(texts.some((c) => c.sceneId === s2.id && c.kind === 'title')).toBe(true)
    expect(texts.some((c) => c.sceneId === s2.id && c.kind === 'subtitle')).toBe(false)
    expect(warnings.some((w) => w.includes('Không tìm thấy take'))).toBe(true)
    // track chính liền mạch, không khung đen
    const sorted = [...main.clips].sort((x, y) => x.start - y.start)
    for (let k = 1; k < sorted.length; k++) expect(Math.abs(sorted[k].start - clipEnd(sorted[k - 1]))).toBeLessThan(sec(0.05))
  }, 120_000)
})
