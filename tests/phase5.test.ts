/**
 * Phase 5: HSL theo dải màu (LUT dùng chung Preview/Export), hiệu ứng âm thanh, kho SFX tổng hợp,
 * montage chỉ nhạc + video (chọn đúng giây có hành động, cắt theo nhịp).
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { AUDIO_FX, audioFxFilters } from '@shared/audiofx'
import { isNeutralColor } from '@shared/color'
import { bandWeights, cubeFile, HSL_BANDS, hslKey, hslLut, hslPixel, isNeutralHsl } from '@shared/hsl'
import { ProjectSchema } from '@shared/schema/project'
import { SFX, sfxCuePoints, sfxGraph } from '@shared/sfx'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
import { sec } from '@shared/time'
import { assetFromProbe, createAudioClip, createProject, createTrack, createVideoClip } from '@shared/timeline/factory'
import { contactSheet, runMontage } from '../src/main/ai/montage'
import { desiredLen, fitPicks, framesToRange, gridFor, heuristicHighlights, layoutOnBeats, motionPeak, phraseEnd, windowIn } from '../src/main/ai/montage-plan'
import { analyzeMotion, detectBeats, type MotionAnalysis } from '../src/main/media/analyze'
import { resolveFfmpeg } from '../src/main/media/ffmpeg'
import { buildAudioJob, ffQuotePath } from '../src/main/render/graph'

const root = join(tmpdir(), `nsv-phase5-${process.pid}`)
mkdirSync(root, { recursive: true })
afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('HSL theo dải màu', () => {
  it('trọng số các dải luôn cộng lại = 1', () => {
    for (let h = 0; h < 360; h += 7) {
      const w = bandWeights(h)
      expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6)
    }
    expect(bandWeights(0)[0]).toBeCloseTo(1)
    expect(bandWeights(225)[HSL_BANDS.findIndex((b) => b.id === 'blue')]).toBeCloseTo(1)
  })

  it('HSL rỗng = không đổi màu; LUT trung tính là bảng đồng nhất', () => {
    expect(isNeutralHsl(undefined)).toBe(true)
    expect(isNeutralHsl({ red: { h: 0, s: 0, l: 0 } })).toBe(true)
    expect(isNeutralHsl({ red: { h: 0, s: -0.5, l: 0 } })).toBe(false)
    expect(isNeutralColor({ brightness: 0, contrast: 1, saturation: 1, hsl: { red: { h: 0, s: 0.3, l: 0 } } })).toBe(false)
    expect(isNeutralColor({ brightness: 0, contrast: 1, saturation: 1 })).toBe(true)
    const n = 5
    const lut = hslLut({}, n)
    let o = 0
    for (let b = 0; b < n; b++)
      for (let g = 0; g < n; g++)
        for (let r = 0; r < n; r++) {
          expect(lut[o++]).toBeCloseTo(r / (n - 1), 5)
          expect(lut[o++]).toBeCloseTo(g / (n - 1), 5)
          expect(lut[o++]).toBeCloseTo(b / (n - 1), 5)
        }
  })

  it('giảm bão hoà dải Đỏ: đỏ nhạt đi, xanh lam giữ nguyên, xám không đổi', () => {
    const adj = { red: { h: 0, s: -1, l: 0 } }
    const [r, g, b] = hslPixel(0.85, 0.15, 0.15, adj)
    expect(r - g).toBeLessThan(0.1)
    expect(b).toBeCloseTo(g, 2)
    const blue = hslPixel(0.1, 0.2, 0.9, adj)
    expect(blue[2]).toBeCloseTo(0.9, 2)
    expect(hslPixel(0.5, 0.5, 0.5, adj)).toEqual([0.5, 0.5, 0.5])
  })

  it('file .cube đúng định dạng + khoá ổn định', () => {
    const c = cubeFile({ blue: { h: 0.5, s: 0, l: 0 } }, 9)
    const lines = c.trim().split('\n')
    expect(lines[1]).toBe('LUT_3D_SIZE 9')
    expect(lines.length).toBe(4 + 9 ** 3)
    expect(hslKey({ blue: { h: 0.5, s: 0, l: 0 } })).toBe(hslKey({ blue: { h: 0.5, s: 0, l: 0 } }))
    expect(hslKey({ blue: { h: 0.5, s: 0, l: 0 } })).not.toBe(hslKey({ blue: { h: 0.4, s: 0, l: 0 } }))
  })

  it('FFmpeg lut3d cho màu giống hslPixel (đường dẫn có dấu cách, ":" , nháy, ngoặc)', async () => {
    const bins = await resolveFfmpeg()
    const dir = join(root, "a [b], c; d")
    mkdirSync(dir, { recursive: true })
    const adj = { red: { h: 0, s: -1, l: 0 }, blue: { h: 0.5, s: 0.5, l: 0 } }
    const f = join(dir, "hsl: it's.cube")
    writeFileSync(f, cubeFile(adj))
    const out = execFileSync(bins.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0xdd2222:s=16x16:d=0.1', '-frames:v', '1', '-vf', `format=rgb24,lut3d=file=${ffQuotePath(f)}:interp=trilinear`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
    const exp = hslPixel(0xdd / 255, 0x22 / 255, 0x22 / 255, adj).map((v) => Math.round(v * 255))
    for (let i = 0; i < 3; i++) expect(Math.abs(out[i] - exp[i])).toBeLessThan(6)
  })
})

describe('Hiệu ứng âm thanh', () => {
  it('mọi hiệu ứng chạy được trong FFmpeg và giữ nguyên độ dài', async () => {
    const bins = await resolveFfmpeg()
    for (const fx of AUDIO_FX) {
      const out = execFileSync(bins.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=f=220:d=2:r=44100', '-af', [...fx.filters, 'atrim=end=2', 'aformat=sample_fmts=s16:sample_rates=48000:channel_layouts=stereo'].join(','), '-f', 's16le', '-'], { maxBuffer: 1e8 })
      const secs = out.length / 4 / 48000
      expect(secs, fx.id).toBeGreaterThan(1.9)
      expect(secs, fx.id).toBeLessThan(2.05)
    }
  })

  it('Export chèn hiệu ứng vào clip (trước đổi tốc độ, cắt đuôi vang)', () => {
    const p = createProject({ aspectRatio: '16:9' })
    const a = assetFromProbe('/x/voice.wav', 'audio', { duration: sec(5), hasAudio: true, hasVideo: false })
    p.assets.push(a)
    const t = createTrack('audio', 'voice')
    t.clips.push(createAudioClip(a, 0, { duration: sec(4), speed: 2, audioFx: 'echo' }))
    p.tracks = [t]
    const job = buildAudioJob(p, sec(4), (x) => x.path, { ducking: true })
    const g = job.graph ?? ''
    expect(g).toContain(audioFxFilters('echo')[0])
    expect(g.indexOf('aecho')).toBeLessThan(g.indexOf('atempo'))
    expect(g).toContain('atrim=end=8')
    expect(audioFxFilters('none')).toEqual([])
  })
})

describe('Kho SFX', () => {
  it('mọi SFX dựng sẵn tạo được âm thanh đúng độ dài', async () => {
    const bins = await resolveFfmpeg()
    expect(new Set(SFX.map((s) => s.id)).size).toBe(SFX.length)
    for (const s of SFX) {
      const out = execFileSync(bins.ffmpeg, ['-v', 'error', '-filter_complex', sfxGraph(s), '-map', '[out]', '-f', 's16le', '-acodec', 'pcm_s16le', '-'], { maxBuffer: 1e8 })
      const secs = out.length / 4 / 48000
      let peak = 0
      for (let i = 0; i < out.length; i += 2) peak = Math.max(peak, Math.abs(out.readInt16LE(i)))
      expect(Math.abs(secs - s.dur), s.id).toBeLessThan(0.02)
      expect(peak, s.id).toBeGreaterThan(3000)
    }
  })

  it('mốc tự gắn: whoosh ở chuyển cảnh, pop khi sticker xuất hiện', () => {
    const p = createProject({ aspectRatio: '9:16' })
    const a = assetFromProbe('/x/a.mp4', 'video', { duration: sec(10), hasAudio: false, hasVideo: true })
    p.assets.push(a)
    const main = createTrack('video', 'main')
    main.clips.push(createVideoClip(a, 0, { duration: sec(2) }), createVideoClip(a, sec(2), { duration: sec(2), transitionIn: { type: 'slide-left', duration: sec(0.3) } }), createVideoClip(a, sec(4), { duration: sec(2) }))
    const st = createTrack('video', 'sticker')
    st.clips.push(createVideoClip(a, sec(1.5), { duration: sec(1) }))
    p.tracks = [main, st]
    expect(sfxCuePoints(p, 'cuts')).toEqual([sec(2)])
    expect(sfxCuePoints(p, 'cuts', false)).toEqual([sec(2), sec(4)])
    expect(sfxCuePoints(p, 'stickers')).toEqual([sec(1.5)])
  })
})

/** đường cong giả: chuyển động mạnh quanh giây `peak` */
function fakeMotion(dur: number, peak: number, step = 0.25): MotionAnalysis {
  const n = Math.round(dur / step)
  const motion = Array.from({ length: n }, (_, i) => {
    const t = i * step + step / 2
    return 1 + 20 * Math.exp(-((t - peak) ** 2) / 0.08)
  })
  return { step, duration: n * step, motion, luma: motion.map(() => 120), sat: motion.map(() => 60), cuts: [] }
}

describe('Montage — lập kế hoạch', () => {
  it('lưới khung hình & đổi khung → giây', () => {
    expect(gridFor(6)).toMatchObject({ delta: 0.5, frames: 12, cols: 6, rows: 2 })
    const g = gridFor(48)
    expect(g.frames).toBe(24)
    expect(g.delta).toBe(2)
    const [a, b] = framesToRange(5, 6, 2, 48)
    expect(a).toBeCloseTo(7)
    expect(b).toBeCloseTo(11)
    expect(framesToRange(3, 1, 1, 10)).toEqual([0, 2.5])
  })

  it('đúng giây có hành động: canh cửa sổ quanh đỉnh chuyển động', () => {
    const m = fakeMotion(20, 12.3)
    const peak = motionPeak(m, 10, 14)!
    expect(Math.abs(peak - 12.3)).toBeLessThan(0.3)
    // khoảnh khắc ngắn hơn đoạn → 35% trước đỉnh
    const s0 = windowIn(m, 11.5, 13, 1.5, 20)
    expect(s0).toBeLessThan(12.3)
    expect(s0 + 1.5).toBeGreaterThan(12.3)
    expect(Math.abs(s0 - (12.3 - 0.525))).toBeLessThan(0.3)
    // khoảnh khắc dài → trượt tới chỗ nhiều hành động
    const s1 = windowIn(m, 5, 18, 1.5, 20)
    expect(s1).toBeLessThan(12.3)
    expect(s1 + 1.5).toBeGreaterThan(12.3)
    // không vượt cuối clip
    expect(windowIn(fakeMotion(4, 3.9), 3, 4, 2, 4)).toBeLessThanOrEqual(2)
  })

  it('không có Claude: dò được khoảnh khắc theo chuyển động', () => {
    const hs = heuristicHighlights(fakeMotion(12, 8))
    expect(hs.length).toBeGreaterThan(0)
    expect(hs.some((h) => h.from <= 8 && h.to >= 8)).toBe(true)
  })

  it('bớt khoảnh khắc ít quan trọng khi dư, thêm dự phòng khi thiếu', () => {
    const P = (clip: number, importance: number, len = 2) => ({ clip, highlight: 0, len, importance })
    const cut = fitPicks([P(0, 5), P(1, 1), P(2, 4), P(3, 2), P(4, 5)], [], 6)
    expect(cut.map((p) => p.clip)).toEqual([0, 2, 4])
    const grow = fitPicks([P(0, 5)], [P(7, 3), P(8, 2)], 5)
    expect(grow.map((p) => p.clip)).toEqual([0, 7, 8])
    expect(desiredLen({ from: 0, to: 0.5, what: '', importance: 5, kind: 'action' }, 1.5, 0.6, 3)).toBeCloseTo(1)
  })

  it('xếp theo nhịp: điểm cắt rơi đúng beat, tổng = độ dài video', () => {
    const beats = Array.from({ length: 80 }, (_, i) => i * 0.5)
    const lay = layoutOnBeats([1.4, 1.1, 2.2, 1.3], beats, 6, 0.5)
    expect(lay[0].start).toBe(0)
    const end = lay[lay.length - 1].start + lay[lay.length - 1].dur
    expect(end).toBeCloseTo(6, 5)
    for (const s of lay.slice(1)) expect(beats.some((b) => Math.abs(b - s.start) < 1e-6)).toBe(true)
    for (let i = 1; i < lay.length; i++) expect(lay[i].start).toBeCloseTo(lay[i - 1].start + lay[i - 1].dur, 6)
    // kết thúc tròn câu nhạc (đầu ô nhịp)
    expect(phraseEnd(beats, 15.2, 40)).toBe(16)
    expect(phraseEnd([], 15.2, 12)).toBe(12)
  })
})

describe('Montage — chạy thật (không Claude, dò chuyển động)', () => {
  it('lấy đúng đoạn có hành động trong clip dài, cắt theo nhịp nhạc', async () => {
    const bins = await resolveFfmpeg()
    const dir = join(root, 'montage')
    const media = join(dir, 'media')
    mkdirSync(media, { recursive: true })
    // 3 clip 8 giây cảnh tĩnh, mỗi clip chỉ có 1 giây có vật chuyển động (giây 2, 5, 6)
    const peaks = [2, 5, 6]
    for (const [i, p] of peaks.entries()) {
      execFileSync(bins.ffmpeg, [
        '-v', 'error', '-y',
        '-f', 'lavfi', '-i', `color=c=0x${['a05030', '3070a0', '50a040'][i]}:s=320x240:r=25:d=8`,
        '-f', 'lavfi', '-i', 'color=c=white:s=90x90:r=25:d=8',
        '-filter_complex', `[0:v][1:v]overlay=x='if(between(t,${p - 0.5},${p + 0.5}),(t-${p - 0.5})*250,-100)':y=60:eval=frame:shortest=1`,
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(media, `clip${i + 1}.mp4`),
      ])
    }
    // nhạc 120 BPM, 30 giây
    const music = join(dir, 'nhac-nen.wav')
    execFileSync(bins.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc=exprs='0.8*sin(2*PI*70*t)*exp(-mod(t,0.5)*18)+0.15*sin(2*PI*440*t)':s=44100:d=30", music])
    expect(existsSync(music)).toBe(true)
    const style = BUILTIN_STYLES[0]
    const r = await runMontage(
      {
        req: {
          mode: 'montage', projectName: 'Thử montage', mediaFolders: [media], mediaFiles: [], voicePaths: [], voiceMode: 'estimate',
          styleId: style.id, aspectRatio: '9:16', generateFootage: false, useLlm: false,
          montage: { musicPath: music, durationSec: 6, useClaude: false, sfx: false, title: false },
        },
        style,
        projectDir: join(dir, 'proj'),
        runId: 'run_test',
      },
      { bins, onProgress: () => undefined, motion: (p) => analyzeMotion(bins, p), beats: (p) => detectBeats(bins, p), claude: null },
    )
    expect(ProjectSchema.safeParse(r.project).success).toBe(true)
    const main = r.project.tracks.find((t) => t.role === 'main')!
    expect(main.clips.length).toBeGreaterThanOrEqual(3)
    const vids = main.clips.filter((c) => c.type === 'video')
    // mỗi clip nguồn: đoạn được chọn phải chứa giây có chuyển động
    for (const [i, p] of peaks.entries()) {
      const asset = r.project.assets.find((a) => a.name === `clip${i + 1}.mp4`)!
      const used = vids.filter((c) => c.type === 'video' && c.assetId === asset.id)
      expect(used.length, `clip${i + 1}`).toBeGreaterThan(0)
      expect(
        used.some((c) => c.type === 'video' && c.sourceIn / 1e6 <= p + 0.3 && (c.sourceIn + c.duration * c.speed) / 1e6 >= p - 0.3),
        `clip${i + 1} lấy đúng giây ${p}`,
      ).toBe(true)
      for (const c of used) if (c.type === 'video') expect(c.muted).toBe(true)
    }
    // liền mạch, có nhạc
    const sorted = [...main.clips].sort((a, b) => a.start - b.start)
    for (let i = 1; i < sorted.length; i++) expect(Math.abs(sorted[i].start - (sorted[i - 1].start + sorted[i - 1].duration))).toBeLessThan(2000)
    const total = sorted[sorted.length - 1].start + sorted[sorted.length - 1].duration
    expect(total / 1e6).toBeGreaterThan(4)
    expect(total / 1e6).toBeLessThan(7.5)
    expect(r.project.tracks.some((t) => t.role === 'music' && t.clips.length > 0)).toBe(true)
  }, 60000)
})

describe('Montage — lưới khung hình cho Claude', () => {
  it('video ngang & dọc: đủ khung, đúng số cột/hàng', async () => {
    const bins = await resolveFfmpeg()
    const dir = join(root, 'sheet')
    mkdirSync(dir, { recursive: true })
    for (const [w, h, d] of [[640, 360, 7], [360, 640, 30]] as const) {
      const v = join(dir, `v${w}x${h}.mp4`)
      execFileSync(bins.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=${w}x${h}:r=25:d=${d}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', v])
      const out = join(dir, `s${w}.jpg`)
      const g = await contactSheet(bins, v, d, out)
      expect(g.frames).toBe(d === 7 ? 14 : 24)
      const [sw, sh] = execFileSync(bins.ffprobe, ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', out]).toString().trim().split(',').map(Number)
      const tw = w > h ? 320 : 180
      const th = Math.round((tw * h) / w / 2) * 2
      // ô + viền 4px giữa các ô
      expect(sw).toBeGreaterThanOrEqual(g.cols * tw)
      expect(sw).toBeLessThanOrEqual(g.cols * tw + (g.cols + 1) * 4)
      expect(sh).toBeGreaterThanOrEqual(g.rows * th)
      expect(sh).toBeLessThanOrEqual(g.rows * th + (g.rows + 1) * 4)
    }
  })
})
