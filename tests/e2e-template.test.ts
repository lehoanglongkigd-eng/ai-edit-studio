/**
 * E2E MẪU NHANH «Thời sự» — chạy HÀNG ĐỢI JOB THẬT (catalog → giọng → nhạc → EDL → finish → xuất MP4),
 * dữ liệu tự tạo: clip ffmpeg (dọc + một clip ngang 16:9 + ảnh), nhạc nhịp 120 BPM, giọng máy `say -v Linh`.
 * Không Claude, không mạng, userData giả lập (mock electron) → không đụng dữ liệu thật.
 * Bật bằng NSV_E2E=1 (macOS có giọng Linh). Ảnh chữ không vẽ (cần renderer) → MP4 kiểm tra hình/tiếng/thời lượng;
 * chữ kiểm tra trong dự án. Kết quả ghi ra NSV_E2E_OUT/template.
 */
import { execFile, execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Project, TextClip } from '@shared/schema/project'
import type { TtsProvider } from '@shared/schema/settings'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
import type { JobState, TemplateJobInput } from '@shared/templates/job'
import type { LibTrack } from '@shared/music-mood'
import { buildTts } from '../src/main/ai/providers/registry'
import { transcribeHost } from '../src/main/brain/index/asr-v2'
import { analyzeMotion } from '../src/main/media/analyze'
import { resolveFfmpeg, runFfmpegCapture, type FfmpegBins } from '../src/main/media/ffmpeg'
import { probeMedia } from '../src/main/media/probe'
import { analyzeMusic } from '../src/main/music-lib/features'
import { scanMusicLibrary } from '../src/main/music-lib/library'
import { exportProject } from '../src/main/render/exporter'
import { detectHw } from '../src/main/render/hw'
import { videoPreview } from '../src/main/render/preview'
import { ensureSfx } from '../src/main/sfx'
import { JobQueue } from '../src/main/templates/runner'

vi.mock('electron', async () => {
  const os = await import('node:os')
  const path = await import('node:path')
  const ud = path.join(process.env.NSV_E2E_OUT ?? path.join(os.tmpdir(), 'nsv-e2e'), 'template', 'userData')
  const stub = {}
  return {
    app: { getPath: () => ud, getVersion: () => '0.0.0-test', isPackaged: false },
    safeStorage: { isEncryptionAvailable: () => false },
    BrowserWindow: stub,
    ipcMain: { handle: () => undefined, on: () => undefined },
    session: stub,
    shell: stub,
    protocol: stub,
    dialog: stub,
    net: stub,
  }
})

const sh = promisify(execFile)
const OUT = join(process.env.NSV_E2E_OUT ?? join(tmpdir(), 'nsv-e2e'), 'template')
const SRC = join(OUT, 'source')
const MUSIC = join(OUT, 'music')
/** clip có người nói (giọng máy Linh) cho thân «giọng của mẫu» */
const TALK = join(OUT, 'source-talk')
/** whisper.cpp như e2e-asr — không có thì bỏ qua ca «giọng của mẫu» */
const WHISPER = { binaryPath: '/opt/homebrew/bin/whisper-cli', modelPath: join(process.env.HOME ?? '', '.cache/whisper.cpp/ggml-large-v3-turbo.bin'), language: 'vi' }
const hasWhisper = existsSync(WHISPER.binaryPath) && existsSync(WHISPER.modelPath)
const hasLinh = ((): boolean => {
  if (process.platform !== 'darwin') return false
  try {
    return execFileSync('say', ['-v', '?'], { encoding: 'utf8' }).includes('Linh')
  } catch {
    return false
  }
})()
const run = process.env.NSV_E2E === '1' && hasLinh
const TTS: Extract<TtsProvider, { type: 'system' }> = { type: 'system', voice: 'Linh', rate: 1 }

/** kick 55 Hz mỗi 0.5 s (nhấn mạnh mỗi 2 s) + tick ở nửa phách — nhịp 120 BPM rõ ràng */
const CLICK = (d: number): string =>
  `aevalsrc='(0.5+0.4*lt(mod(t,2),0.5))*sin(2*PI*55*t)*exp(-20*mod(t,0.5))+0.1*sin(2*PI*3000*t)*exp(-60*mod(t+0.25,0.5))':s=44100:d=${d}`

let bins: FfmpegBins
let queue: JobQueue
const events: JobState[] = []

async function ffprobe(file: string): Promise<{ dur: number; w: number; h: number; vcodec: string; acodec: string }> {
  const { stdout } = await sh(bins.ffprobe, ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height', '-of', 'json', file])
  const j = JSON.parse(stdout) as { format: { duration: string }; streams: { codec_type: string; codec_name: string; width?: number; height?: number }[] }
  const v = j.streams.find((s) => s.codec_type === 'video')
  const a = j.streams.find((s) => s.codec_type === 'audio')
  return { dur: Number(j.format.duration), w: v?.width ?? 0, h: v?.height ?? 0, vcodec: v?.codec_name ?? '', acodec: a?.codec_name ?? '' }
}

/** các khoảng im lặng (giây) trong file */
async function silences(file: string, minSec = 0.6): Promise<[number, number][]> {
  const { stderr } = await sh(bins.ffmpeg, ['-hide_banner', '-i', file, '-af', `silencedetect=noise=-45dB:d=${minSec}`, '-f', 'null', '-'])
  const out: [number, number][] = []
  let s = -1
  for (const line of stderr.split('\n')) {
    const a = /silence_start: ([\d.]+)/.exec(line)
    const b = /silence_end: ([\d.]+)/.exec(line)
    if (a) s = Number(a[1])
    if (b && s >= 0) out.push([s, Number(b[1])])
  }
  return out
}

async function wait(id: string): Promise<JobState> {
  for (let i = 0; i < 60; i++) {
    const s = await queue.waitFor(id, 30)
    if (s.status !== 'queued' && s.status !== 'running') return s
  }
  throw new Error('job không xong sau 30 phút')
}

const loadProject = async (f: string): Promise<Project> => JSON.parse(await readFile(f, 'utf8')) as Project

describe.skipIf(!run)('E2E Mẫu nhanh Thời sự (NSV_E2E=1)', () => {
  beforeAll(async () => {
    bins = await resolveFfmpeg()
    await rm(OUT, { recursive: true, force: true })
    await mkdir(SRC, { recursive: true })
    await mkdir(MUSIC, { recursive: true })
    // source: 5 clip dọc khác nhau + 1 clip NGANG 16:9 (phủ khung dọc → cắt phần ngoài khung) + 1 ảnh
    const clips: [string, string, number][] = [
      ['canh-1.mp4', 'testsrc2=s=1080x1920:r=30', 6],
      ['canh-2.mp4', 'mandelbrot=s=1080x1920:r=30', 7],
      ['canh-3.mp4', 'smptehdbars=s=1080x1920:r=30', 5],
      ['canh-4.mp4', 'life=s=540x960:r=30:mold=10:ratio=0.3,scale=1080:1920:flags=neighbor', 6],
      ['canh-5.mp4', 'cellauto=s=540x960:r=30:rule=110,scale=1080:1920:flags=neighbor', 7],
      ['ngang-16x9.mp4', 'testsrc=s=1920x1080:r=30', 6],
    ]
    await Promise.all([
      ...clips.map(([name, src, d]) =>
        runFfmpegCapture(bins, ['-loglevel', 'error', '-f', 'lavfi', '-i', src, '-t', String(d), '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', join(SRC, name)]),
      ),
      runFfmpegCapture(bins, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1200x1200', '-frames:v', '1', join(SRC, 'anh-san-pham.jpg')]),
      runFfmpegCapture(bins, ['-loglevel', 'error', '-f', 'lavfi', '-i', CLICK(70), '-c:a', 'libmp3lame', '-b:a', '128k', join(MUSIC, 'Kich tinh trailer tension 1.mp3')]),
      runFfmpegCapture(bins, ['-loglevel', 'error', '-f', 'lavfi', '-i', CLICK(70), '-af', 'volume=0.9', '-c:a', 'libmp3lame', '-b:a', '128k', join(MUSIC, 'Kich tinh trailer tension 2.mp3')]),
    ])
    if (hasWhisper) {
      await mkdir(TALK, { recursive: true })
      const talks: [string, string, string][] = [
        ['noi-1.mp4', 'testsrc2=s=1080x1920:r=30', 'Trời ơi, cả kho hàng ướt sũng hết rồi mọi người ơi. Tui buồn lắm luôn đó.'],
        ['noi-2.mp4', 'smptehdbars=s=1080x1920:r=30', 'Nồi chiên không dầu này tui xả giá một trăm chín mươi chín nghìn thôi nha cả nhà.'],
        ['noi-3.mp4', 'mandelbrot=s=1080x1920:r=30', 'Máy xay sinh tố giá sốc luôn, số lượng có hạn, mọi người nhanh tay nha.'],
      ]
      for (const [name, src, line] of talks) {
        const aiff = join(TALK, `${name}.aiff`)
        await sh('say', ['-v', 'Linh', '-o', aiff, line])
        await runFfmpegCapture(bins, ['-loglevel', 'error', '-f', 'lavfi', '-i', src, '-i', aiff, '-filter_complex', '[1:a]adelay=500:all=1,apad=pad_dur=1[a]', '-map', '0:v', '-map', '[a]', '-shortest', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', join(TALK, name)])
        await rm(aiff, { force: true })
      }
    }
    const hw = await detectHw(bins).catch(() => null)
    const lib: LibTrack[] = (await scanMusicLibrary(bins, [MUSIC])).map((t) => ({ ...t, mood: 'dramatic', manual: true }))
    queue = new JobQueue({
      dataDir: join(OUT, 'jobs'),
      voiceDir: join(OUT, 'voice-ai'),
      bins,
      probe: (p) => probeMedia(bins, p),
      motion: (p) => analyzeMotion(bins, p).catch(() => null),
      claude: async () => null,
      tts: async (voice) => {
        const cfg = voice ?? TTS
        const client = await buildTts(cfg, () => null, bins)
        if (!client) throw new Error('không tạo được giọng máy')
        return { client, cfg }
      },
      music: { library: async () => lib, features: (p) => analyzeMusic(bins, p) },
      ...(hasWhisper ? { asr: (p: string, signal: AbortSignal) => transcribeHost({ bins, whisper: WHISPER, asr: null, audioPath: p, sourcePath: p, tmpDir: join(OUT, 'tmp'), signal }) } : {}),
      sfx: (id) => ensureSfx(bins, id),
      style: async (id) => BUILTIN_STYLES.find((s) => s.id === id) ?? BUILTIN_STYLES.find((s) => s.id === 'style_news_explainer') ?? BUILTIN_STYLES[0],
      brand: async () => null,
      projectsDir: async () => join(OUT, 'projects'),
      outDir: async () => join(OUT, 'out'),
      exportVideo: async (r) => {
        await exportProject({
          project: r.project,
          outPath: r.outFile,
          overlays: [],
          quality: r.quality,
          hardware: r.hardware && Boolean(hw?.encoder),
          hw,
          parallel: 2,
          resolvePath: (a) => a.path,
          bins,
          tmpDir: join(OUT, 'tmp', `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`),
          signal: r.signal,
          onProgress: (f) => r.onProgress(f),
        })
      },
      preview: (video, out) => videoPreview(bins, video, out),
      onEvent: (s) => events.push(s),
    })
    await queue.init()
  }, 300_000)

  afterAll(() => {
    // giữ kết quả trong OUT để xem lại
  })

  const base = (over: Partial<TemplateJobInput['template']['params']>, extra: Partial<TemplateJobInput> = {}): TemplateJobInput => ({
    name: 'Tin nong',
    sourceFolders: [SRC],
    count: 3,
    aspect: '9:16',
    seed: 7,
    export: { on: true, quality: 'draft', hardware: true },
    template: {
      id: 'news',
      params: {
        hook: { text: 'Tin nóng: mưa lớn gây ngập nặng tại trung tâm thành phố chiều nay', voice: TTS },
        body: { form: 'music' },
        durationSec: 20,
        mood: 'dramatic',
        texts: { on: true, lines: ['Nước dâng 60cm chỉ sau 30 phút', 'Hàng trăm xe chết máy', 'Cảnh báo mưa tiếp tục tối nay'] },
        cta: { on: true, text: 'Theo dõi ngay', sfx: 'cine-hit' },
        ...over,
      },
    },
    ...extra,
  })

  it('thân chỉ nhạc: 3 video 20s, khác nhau, chữ đủ một lần, CTA có SFX, nhạc vào đúng phách', async () => {
    const t0 = Date.now()
    const s = await wait(queue.submit(base({})).id)
    const took = (Date.now() - t0) / 1000
    expect(s.status, s.error ?? s.message).toBe('done')
    expect(s.variants).toHaveLength(3)
    const hooks = new Set<string>()
    const sets: Set<string>[] = []
    for (const v of s.variants) {
      expect(v.status, v.error).toBe('done')
      expect(existsSync(v.videoFile!)).toBe(true)
      expect(existsSync(v.previewFile!)).toBe(true)
      const pr = await ffprobe(v.videoFile!)
      expect(Math.abs(pr.dur - 20)).toBeLessThan(0.1)
      expect([pr.w, pr.h]).toEqual([1080, 1920])
      expect(pr.vcodec).toBe('h264')
      expect(pr.acodec).toBe('aac')
      // tiếng liên tục: không có khoảng im > 0,6s trước đoạn tắt nhạc cuối
      const gaps = (await silences(v.videoFile!)).filter(([a]) => a < 18.5)
      expect(gaps, JSON.stringify(gaps)).toEqual([])

      const p = await loadProject(v.projectFile!)
      const texts = p.tracks.flatMap((t) => t.clips).filter((c): c is TextClip => c.type === 'text')
      const all = texts.map((c) => c.text.replace(/\s+/g, ' ').trim())
      for (const line of ['Nước dâng 60cm chỉ sau 30 phút', 'Hàng trăm xe chết máy', 'Cảnh báo mưa tiếp tục tối nay']) expect(all.filter((x) => x === line), line).toHaveLength(1)
      expect(all.some((x) => /theo dõi ngay/i.test(x))).toBe(true)
      // CTA: có SFX chốt hạ trên timeline
      const assets = new Map(p.assets.map((a) => [a.id, a]))
      const audio = p.tracks.flatMap((t) => t.clips).filter((c) => c.type === 'audio')
      expect(audio.some((c) => assets.get((c as { assetId: string }).assetId)?.tags.includes('sfx'))).toBe(true)
      // nhạc: điểm vào bài nằm trên một phách
      const music = audio.find((c) => /Kich tinh/.test(assets.get((c as { assetId: string }).assetId)?.path ?? ''))
      expect(music).toBeTruthy()
      const feat = await analyzeMusic(bins, assets.get((music as { assetId: string }).assetId)!.path)
      const inSec = (music as { sourceIn: number }).sourceIn / 1e6
      expect(Math.min(...feat.beats.map((b) => Math.abs(b - inSec)))).toBeLessThan(0.05)
      // bộ clip hình của bản này
      const vis = p.tracks.flatMap((t) => t.clips).filter((c) => c.type === 'video' || c.type === 'image')
      hooks.add(`${(vis[0] as { assetId: string }).assetId}@${(vis[0] as { sourceIn?: number }).sourceIn ?? 0}`)
      sets.push(new Set(vis.map((c) => `${(c as { assetId: string }).assetId}@${Math.round(((c as { sourceIn?: number }).sourceIn ?? 0) / 1e5)}`)))
    }
    // các bản khác nhau: mở đầu khác, bộ đoạn khác
    expect(hooks.size).toBeGreaterThan(1)
    for (let i = 0; i < sets.length; i++)
      for (let j = i + 1; j < sets.length; j++) {
        const inter = [...sets[i]].filter((x) => sets[j].has(x)).length
        const uni = new Set([...sets[i], ...sets[j]]).size
        expect(inter / uni).toBeLessThan(0.6)
      }
    const rep = JSON.parse(await readFile(join(s.outDir!, 'report.json'), 'utf8')) as { timings: Record<string, number> }
    console.log(`[e2e-template] 3 × 20s: ${took.toFixed(1)}s · ${JSON.stringify(rep.timings)}`)
  }, 900_000)

  it('thân nhạc + voice đọc tiếp: độ dài theo lời, lời thân nối sau hook, tiếng không đứt', async () => {
    const narration = 'Theo đài khí tượng, lượng mưa đo được trong hai giờ lên tới một trăm hai mươi mi li mét. Nhiều tuyến đường chính ngập sâu, giao thông ùn tắc kéo dài.'
    const s = await wait(queue.submit(base({ body: { form: 'voice', narration }, durationSec: undefined }, { name: 'Tin nong 2', count: 2, seed: 11 })).id)
    expect(s.status, s.error ?? s.message).toBe('done')
    for (const v of s.variants) {
      expect(v.status, v.error).toBe('done')
      const pr = await ffprobe(v.videoFile!)
      expect(pr.dur).toBeGreaterThan(10)
      expect(Math.abs(pr.dur - (v.durationSec ?? 0))).toBeLessThan(0.1)
      const gaps = (await silences(v.videoFile!)).filter(([a]) => a < pr.dur - 1.5)
      expect(gaps, JSON.stringify(gaps)).toEqual([])
      const p = await loadProject(v.projectFile!)
      const voices = p.tracks.flatMap((t) => t.clips).filter((c) => c.type === 'audio' && p.assets.find((a) => a.id === (c as { assetId: string }).assetId)?.tags.includes('tts'))
      expect(voices.length).toBeGreaterThanOrEqual(2)
    }
  }, 900_000)

  it.skipIf(!hasWhisper)('thân «giọng của mẫu» (không Claude): nghe lời trong clip, giữ tiếng thật, khung tít, CTA 2 dòng', async () => {
    const s = await wait(
      queue.submit(
        base({ body: { form: 'speech' }, durationSec: 20, texts: { on: false, lines: [] }, cta: { on: true, text: 'SĂN NGAY TRÊN LIVE | 10H TỐI NAY', sfx: 'cine-hit' } }, { name: 'Hong bien', sourceFolders: [TALK], count: 2, seed: 5 }),
      ).id,
    )
    expect(s.status, s.error ?? s.message).toBe('done')
    for (const v of s.variants) {
      expect(v.status, v.error).toBe('done')
      expect(v.speech?.length, JSON.stringify(v)).toBeGreaterThan(0)
      const pr = await ffprobe(v.videoFile!)
      expect(Math.abs(pr.dur - (v.durationSec ?? 0))).toBeLessThan(0.1)
      expect([pr.w, pr.h]).toEqual([1080, 1920])
      // tiếng liên tục (lời mẫu nối sau hook, nhạc nền dưới lời)
      const gaps = (await silences(v.videoFile!)).filter(([a]) => a < pr.dur - 1.5)
      expect(gaps, JSON.stringify(gaps)).toEqual([])
      const p = await loadProject(v.projectFile!)
      const assets = new Map(p.assets.map((a) => [a.id, a]))
      // A-roll: clip có lời trên track chính, KHÔNG tắt tiếng
      const host = p.tracks.flatMap((t) => t.clips).filter((c) => c.type === 'video' && /noi-\d/.test(assets.get((c as { assetId: string }).assetId)?.path ?? '') && !(c as { muted?: boolean }).muted)
      expect(host.length).toBeGreaterThan(0)
      const texts = p.tracks.flatMap((t) => t.clips).filter((c): c is TextClip => c.type === 'text')
      // khung tít: nhãn mặc định + tít = lời hook (chưa có Claude); CTA tách 2 dòng; có phụ đề lời mẫu
      expect(texts.some((c) => c.text === 'CHẤN ĐỘNG')).toBe(true)
      expect(texts.some((c) => c.text === 'SĂN NGAY TRÊN LIVE')).toBe(true)
      expect(texts.some((c) => c.text === '10H TỐI NAY')).toBe(true)
      expect(texts.some((c) => c.kind === 'subtitle' && c.sceneId === 'body')).toBe(true)
      console.log(`[e2e-template] giọng của mẫu v${v.index}: ${v.durationSec}s · ${v.speech!.map((x) => `${x.clip} ${x.in}-${x.out}`).join(' + ')} · lưu ý: ${v.warnings.join(' | ') || 'không'}`)
    }
  }, 900_000)
})
