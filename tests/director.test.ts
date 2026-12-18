import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { isAbsolutePath } from '@shared/paths'
import { ProjectSchema, validateProjectIntegrity, type Project } from '@shared/schema/project'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
import { clipEnd, findClip } from '@shared/timeline/ops'
import { retimeVoiceClip } from '@shared/timeline/reflow'
import { alignProportional, alignWithWords } from '../src/main/ai/align'
import { runDirector } from '../src/main/ai/director'
import { placeholderFootage } from '../src/main/ai/providers/footage'
import { parseScript } from '../src/main/ai/script'
import { chunkNarration, timeChunks } from '@shared/subtitles'
import { resolveFfmpeg, runFfmpegCapture, type FfmpegBins } from '../src/main/media/ffmpeg'
import { probeMedia } from '../src/main/media/probe'
import { exportProject } from '../src/main/render/exporter'
import { makeTestMedia } from './helpers/media'

const SCRIPT = `# Mở đầu
[FOOTAGE: drone bay qua biển xanh lúc bình minh]
Chào mừng các bạn đến với hành trình khám phá biển xanh miền Trung. Hôm nay chúng ta sẽ đi qua những bãi biển đẹp nhất.

# Thành phố về đêm
Khi màn đêm buông xuống, thành phố đêm rực rỡ ánh đèn, dòng người tấp nập trên những con phố.
[TEXT: Thành phố không ngủ]

# Cà phê sáng
Buổi sáng, không gì tuyệt hơn một ly cà phê sáng bên bờ biển, nghe sóng vỗ rì rào.

# Kết
[ẢNH: hoàng hôn trên biển | 3s]
`

describe('Phân tích kịch bản', () => {
  it('nhận tiêu đề, chỉ dẫn footage/text/ảnh, cảnh không lời có thời lượng', () => {
    const s = parseScript(SCRIPT)
    expect(s).toHaveLength(4)
    expect(s[0].title).toBe('Mở đầu')
    expect(s[0].directives[0]).toEqual({ type: 'footage', value: 'drone bay qua biển xanh lúc bình minh' })
    expect(s[1].directives.find((d) => d.type === 'text')?.value).toBe('Thành phố không ngủ')
    expect(s[3].narration).toBe('')
    expect(s[3].fixedSec).toBe(3)
    expect(s[3].directives[0].type).toBe('image')
  })

  it('không đánh dấu → mỗi đoạn văn là một phân cảnh; nhận "CẢNH 2:"', () => {
    expect(parseScript('Đoạn một.\n\nĐoạn hai.\n\nĐoạn ba.')).toHaveLength(3)
    const s = parseScript('CẢNH 1: Giới thiệu\nXin chào.\nCảnh 2 - Nội dung\nPhần chính.')
    expect(s.map((x) => x.title)).toEqual(['Giới thiệu', 'Nội dung'])
  })
})

describe('Căn voice & phụ đề', () => {
  it('căn theo mốc từ ASR', () => {
    const words = 'xin chào các bạn hôm nay trời đẹp quá'.split(' ').map((w, i) => ({ text: w, start: i * 0.5, end: i * 0.5 + 0.4 }))
    const r = alignWithWords(['Xin chào các bạn.', 'Hôm nay trời đẹp quá!'], words, 4.5)
    expect(r.matchedRatio).toBe(1)
    expect(r.spans[1].start).toBeGreaterThan(1.8)
    expect(r.spans[1].start).toBeLessThan(2.1)
  })

  it('chia theo tỉ lệ rồi hít vào khoảng lặng', () => {
    const spans = alignProportional(['một hai ba bốn', 'năm sáu bảy tám'], 10, [{ start: 5.6, end: 6.2 }])
    expect(spans[0].end).toBeCloseTo(5.9)
  })

  it('chia phụ đề không vượt giới hạn ký tự', () => {
    const chunks = chunkNarration('Khi màn đêm buông xuống, thành phố rực rỡ ánh đèn, dòng người tấp nập trên những con phố đông đúc.', 20, 2)
    expect(chunks.every((c) => c.length <= 40)).toBe(true)
    const timed = timeChunks(chunks, 0, 6_000_000)
    expect(timed[timed.length - 1].end).toBeLessThanOrEqual(6_000_000)
  })
})

describe('AI Director dựng toàn bộ video (offline, FFmpeg thật)', () => {
  let bins: FfmpegBins
  const root = join(tmpdir(), `aies-director-${Date.now()}`)
  let voice: string

  beforeAll(async () => {
    bins = await resolveFfmpeg()
    await makeTestMedia(bins, join(root, 'media'))
    // "voice" giả: 3 đoạn tiếng có khoảng lặng ở giữa (để dò ranh giới phân cảnh)
    voice = join(root, 'voice', 'loi-doc.wav')
    await mkdir(join(root, 'voice'), { recursive: true })
    await runFfmpegCapture(bins, [
      '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'sine=frequency=300:duration=5.5',
      '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono:d=0.7',
      '-f', 'lavfi', '-i', 'sine=frequency=350:duration=4',
      '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono:d=0.7',
      '-f', 'lavfi', '-i', 'sine=frequency=400:duration=3.5',
      '-filter_complex', '[0][1][2][3][4]concat=n=5:v=0:a=1[a]', '-map', '[a]', voice,
    ])
  })

  it('kịch bản + media + 1 file voice → timeline hoàn chỉnh, thời lượng theo voice', async () => {
    const style = BUILTIN_STYLES.find((s) => s.id === 'style_storytelling')!
    const progress: string[] = []
    const { project, warnings } = await runDirector(
      {
        req: {
          projectName: 'Biển miền Trung',
          mediaFolders: [join(root, 'media')],
          mediaFiles: [],
          voicePaths: [voice],
          voiceMode: 'files',
          styleId: style.id,
          aspectRatio: '16:9',
          generateFootage: true,
          useLlm: false,
        },
        scriptText: SCRIPT,
        style,
        projectDir: join(root, 'project'),
        runId: 'run_test01',
      },
      {
        bins,
        providers: { llm: null, asr: null, tts: null, footage: [placeholderFootage(bins)] },
        onProgress: (stage, _p, msg) => progress.push(`${stage}: ${msg}`),
      },
    )
    expect(() => ProjectSchema.parse(project)).not.toThrow()
    expect(validateProjectIntegrity(project).errors).toEqual([])
    expect(project.scenes).toHaveLength(4)
    const main = project.tracks.find((t) => t.role === 'main')!
    const voiceTrack = project.tracks.find((t) => t.role === 'voice')!
    // 3 phân cảnh có lời → 3 clip voice cắt từ 1 file
    expect(voiceTrack.clips).toHaveLength(3)
    const voiceTotal = voiceTrack.clips.reduce((a, c) => a + c.duration, 0)
    expect(voiceTotal / 1e6).toBeGreaterThan(14.2)
    expect(voiceTotal / 1e6).toBeLessThan(14.6)
    // phủ kín track chính, không hở
    const sorted = [...main.clips].sort((a, b) => a.start - b.start)
    expect(sorted[0].start).toBe(0)
    for (let i = 1; i < sorted.length; i++) expect(Math.abs(sorted[i].start - clipEnd(sorted[i - 1]))).toBeLessThan(2)
    const total = clipEnd(sorted[sorted.length - 1])
    // = lead 0.3 + voice 14.4 + cảnh ảnh 3s + tail 1s
    expect(total / 1e6).toBeGreaterThan(18.4)
    expect(total / 1e6).toBeLessThan(19)
    // chỉ dẫn [FOOTAGE] → footage tạo tự động được chèn đúng phân cảnh 1
    const s0 = project.scenes[0]
    const first = sorted[0]
    expect(first.sceneId).toBe(s0.id)
    const firstAsset = project.assets.find((a) => 'assetId' in first && a.id === first.assetId)!
    expect(firstAsset.origin.type).toBe('placeholder')
    expect(first.ai?.needsReview).toBe(true)
    // khớp media theo tên file: cảnh "Thành phố về đêm" dùng thanh-pho-dem.mp4
    const s1clips = main.clips.filter((c) => c.sceneId === project.scenes[1].id)
    const names = s1clips.map((c) => ('assetId' in c ? project.assets.find((a) => a.id === c.assetId)?.name : ''))
    expect(names).toContain('thanh-pho-dem.mp4')
    // phụ đề, tiêu đề [TEXT], nhạc nền
    expect(project.tracks.find((t) => t.role === 'subtitle')!.clips.length).toBeGreaterThanOrEqual(3)
    expect(project.tracks.find((t) => t.role === 'title')!.clips.some((c) => c.type === 'text' && c.text === 'Thành phố không ngủ')).toBe(true)
    const music = project.tracks.find((t) => t.role === 'music')!
    expect(Math.abs(clipEnd(music.clips[music.clips.length - 1]) - total)).toBeLessThan(2)
    expect(progress.some((p) => p.startsWith('done'))).toBe(true)
    expect(warnings.filter((w) => w.startsWith('Lỗi'))).toEqual([])

    // Đổi voice phân cảnh 2 dài hơn 1,5s → các phần sau tự dời theo
    const v2 = voiceTrack.clips[1]
    const after = project.scenes[2].start
    const projCopy: Project = JSON.parse(JSON.stringify(project))
    retimeVoiceClip(projCopy, v2.id, { duration: v2.duration + 1_500_000 }, { reflow: true })
    expect(projCopy.scenes[2].start - after).toBe(1_500_000)
    expect(findClip(projCopy, voiceTrack.clips[2].id)!.clip.start - voiceTrack.clips[2].start).toBe(1_500_000)

    await writeFile(join(root, 'project', 'project.json'), JSON.stringify(project, null, 2))
    // Xuất thử bản nháp nhỏ để chắc chắn dự án AI dựng xuất được
    const small: Project = JSON.parse(JSON.stringify(project))
    small.settings.width = 480
    small.settings.height = 270
    const out = join(root, 'out.mp4')
    await exportProject({
      project: small,
      outPath: out,
      overlays: [],
      quality: 'draft',
      hardware: false,
      resolvePath: (a) => (isAbsolutePath(a.path) ? a.path : join(root, 'project', a.path)),
      bins,
      tmpDir: join(root, 'tmp'),
    })
    const pr = await probeMedia(bins, out)
    expect(Math.abs(pr.meta.duration! - total) / 1e6).toBeLessThan(0.15)
  })
})
