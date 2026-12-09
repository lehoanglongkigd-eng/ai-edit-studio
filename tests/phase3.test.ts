/**
 * Kiểm thử: chuyển cảnh & hiệu ứng mới (Preview ≡ Export, xuất FFmpeg thật), tách voice từ video,
 * phông chữ tiếng Việt, học bộ chuyển cảnh/phông/hiệu ứng, Replicate (giả lập HTTP), AI chọn video/ảnh.
 */
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { FONT_CATALOG, findFont, fontCss, fontLabel, nearestWeight } from '@shared/fonts'
import { TransitionTypeSchema, type EffectType, type TransitionType } from '@shared/schema/project'
import { analyzeProject, learnStyle } from '@shared/styles/learn'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
import { sec } from '@shared/time'
import { EFFECT_CATALOG, colorMatrix } from '@shared/timeline/effects'
import { assetFromProbe, createEffectClip, createImageClip, createProject, createTrack, createVideoClip } from '@shared/timeline/factory'
import { MASK_TYPES, TRANSITION_CATALOG, maskGeq, maskPath, type MaskKind, type PathSink } from '@shared/timeline/transitions'
import { replicateInput, replicateVideoFootage } from '../src/main/ai/providers/footage'
import { decideFootageKind } from '../src/main/ai/visuals'
import { resolveFfmpeg, runFfmpegCapture, type FfmpegBins } from '../src/main/media/ffmpeg'
import { probeMedia } from '../src/main/media/probe'
import { DEFAULT_VOICE_PREP, inspectVoiceSource, levelStats, prepareVoice } from '../src/main/media/voice-prep'
import { exportProject } from '../src/main/render/exporter'
import { makeTestMedia } from './helpers/media'

let bins: FfmpegBins
let media: Record<string, string>
const root = join(tmpdir(), `aies-p3-${Date.now()}`)

beforeAll(async () => {
  bins = await resolveFfmpeg()
  media = await makeTestMedia(bins, join(root, 'media'))
})
afterEach(() => vi.unstubAllGlobals())

// ── Mặt nạ chuyển cảnh: đường vẽ Preview (Canvas) phải trùng điều kiện geq (Export) ──

/** Ghi lại hình (chữ nhật, đa giác, cung/quạt) để kiểm tra điểm nằm trong vùng lộ */
class Recorder implements PathSink {
  shapes: ({ k: 'rect'; x: number; y: number; w: number; h: number } | { k: 'poly'; pts: [number, number][] } | { k: 'arc'; cx: number; cy: number; r: number; a0: number; a1: number; sector: boolean })[] = []
  private cur: [number, number][] | null = null
  rect(x: number, y: number, w: number, h: number): void {
    this.shapes.push({ k: 'rect', x, y, w, h })
  }
  arc(cx: number, cy: number, r: number, a0: number, a1: number): void {
    const sector = Boolean(this.cur && this.cur.length === 1 && this.cur[0][0] === cx && this.cur[0][1] === cy)
    this.shapes.push({ k: 'arc', cx, cy, r, a0, a1, sector })
    this.cur = null
  }
  moveTo(x: number, y: number): void {
    this.cur = [[x, y]]
  }
  lineTo(x: number, y: number): void {
    this.cur?.push([x, y])
  }
  closePath(): void {
    if (this.cur && this.cur.length >= 3) this.shapes.push({ k: 'poly', pts: this.cur })
    this.cur = null
  }
  contains(x: number, y: number): boolean {
    return this.shapes.some((s) => {
      if (s.k === 'rect') return x >= Math.min(s.x, s.x + s.w) && x <= Math.max(s.x, s.x + s.w) && y >= Math.min(s.y, s.y + s.h) && y <= Math.max(s.y, s.y + s.h)
      if (s.k === 'poly') {
        let inside = false
        for (let i = 0, j = s.pts.length - 1; i < s.pts.length; j = i++) {
          const [xi, yi] = s.pts[i]
          const [xj, yj] = s.pts[j]
          if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
        }
        return inside
      }
      const d = Math.hypot(x - s.cx, y - s.cy)
      if (d > s.r) return false
      if (!s.sector) return true
      // góc quy về [a0, a0 + 2π) — cung có thể bắt đầu dưới -π (quét ngược, quạt)
      const T = Math.PI * 2
      const a = s.a0 + ((((Math.atan2(y - s.cy, x - s.cx) - s.a0) % T) + T) % T)
      return a <= s.a1
    })
  }
}

/** Dịch biểu thức geq của FFmpeg sang JS để đối chiếu */
function geqFn(expr: string): (X: number, Y: number, W: number, H: number) => boolean {
  const body = expr.replace(/\bPI\b/g, 'Math.PI')
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const f = new Function(
    'X',
    'Y',
    'W',
    'H',
    `const gte=(a,b)=>a>=b?1:0,lte=(a,b)=>a<=b?1:0,abs=Math.abs,hypot=Math.hypot,atan2=Math.atan2,floor=Math.floor,` +
      `mod=(a,b)=>a-Math.floor(a/b)*b,clip=(v,a,b)=>Math.min(b,Math.max(a,v)),sin=Math.sin,cos=Math.cos,min=Math.min,max=Math.max,` +
      `lt=(a,b)=>a<b?1:0,gt=(a,b)=>a>b?1:0;return (${body})`,
  ) as (X: number, Y: number, W: number, H: number) => number
  return (X, Y, W, H) => f(X, Y, W, H) > 0
}

describe('Chuyển cảnh mới — Preview ≡ Export', () => {
  it('danh mục có ≥ 60 kiểu, không trùng, đủ nhãn, phủ hết schema', () => {
    const types = TRANSITION_CATALOG.map((t) => t.type)
    expect(types.filter((t) => t !== 'none').length).toBeGreaterThanOrEqual(60)
    expect([...types].sort()).toEqual([...TransitionTypeSchema.options].sort())
    expect(new Set(types).size).toBe(types.length)
    expect(TRANSITION_CATALOG.every((t) => t.label.length > 1)).toBe(true)
  })

  it.each(MASK_TYPES.map((m) => [m]))('mặt nạ %s: đường Canvas khớp điều kiện geq', (kind) => {
    const W = 160
    const H = 90
    for (const p of [0.2, 0.55, 0.9]) {
      const rec = new Recorder()
      maskPath(rec, kind as MaskKind, p, W, H)
      const g = geqFn(maskGeq(kind as MaskKind, String(p)))
      let diff = 0
      let n = 0
      for (let Y = 0.5; Y < H; Y += 3) {
        for (let X = 0.5; X < W; X += 3) {
          n++
          // geq: gốc ở góc trên-trái; Canvas: gốc ở tâm
          if (g(X, Y, W, H) !== rec.contains(X - W / 2, Y - H / 2)) diff++
        }
      }
      // cho phép lệch vài điểm sát biên
      expect(diff / n).toBeLessThan(0.02)
    }
  })

  it('xuất video thật với MỌI chuyển cảnh + MỌI hiệu ứng (FFmpeg chấp nhận bộ lọc)', async () => {
    const p = createProject({ aspectRatio: '16:9', name: 'All FX' })
    p.settings.width = 320
    p.settings.height = 180
    const pr = await probeMedia(bins, media.image)
    const a = assetFromProbe(pr.path, pr.kind, pr.meta)
    const pr2 = await probeMedia(bins, media.video)
    const b = assetFromProbe(pr2.path, pr2.kind, pr2.meta)
    p.assets.push(a, b)
    const main = p.tracks[0]
    const types = TRANSITION_CATALOG.map((t) => t.type).filter((t) => t !== 'none') as TransitionType[]
    const shot = sec(0.6)
    types.forEach((type, i) => {
      const c = i % 2 ? createVideoClip(b, i * shot, { duration: shot }) : createImageClip(a, i * shot, { duration: shot })
      c.transitionIn = { type, duration: sec(0.3) }
      main.clips.push(c)
    })
    const total = types.length * shot
    const fx = EFFECT_CATALOG.map((e) => e.type)
    fx.forEach((effect, i) => {
      const tr = createTrack('effect', 'effect')
      const c = createEffectClip(effect as EffectType, Math.round((i * total) / fx.length), Math.round(total / fx.length))
      c.intensity = 0.7
      tr.clips.push(c)
      p.tracks.push(tr)
    })
    const out = join(root, 'out', 'all-fx.mp4')
    await exportProject({ project: p, outPath: out, overlays: [], quality: 'draft', hardware: false, resolvePath: (x) => x.path, bins, tmpDir: join(root, 'tmp-fx'), chunkSec: 4, onProgress: () => undefined })
    const res = await probeMedia(bins, out)
    expect(res.kind).toBe('video')
    expect(res.meta.duration! / 1e6).toBeGreaterThan(total / 1e6 - 0.2)
  }, 240_000)

  it('hiệu ứng màu: ma trận đúng (đen trắng = luma, ấm tăng đỏ giảm lam)', () => {
    expect(colorMatrix('grayscale', 1)?.slice(0, 3)).toEqual([0.299, 0.587, 0.114])
    const w = colorMatrix('warm', 1)!
    expect(w[0]).toBeGreaterThan(1)
    expect(w[8]).toBeLessThan(1)
    expect(colorMatrix('letterbox', 1)).toBeNull()
  })
})

describe('Tách voice từ video tự quay', () => {
  it('levelStats: có tiếng nói / chỉ có ồn', () => {
    const rate = 8000
    const pcm = new Int16Array(rate * 4)
    for (let i = 0; i < pcm.length; i++) {
      const t = i / rate
      const noise = (Math.random() - 0.5) * 300
      const speaking = t % 1 < 0.5 ? Math.sin(2 * Math.PI * 220 * t) * 9000 : 0
      pcm[i] = noise + speaking
    }
    const st = levelStats(pcm, rate)
    expect(st.ratio).toBeGreaterThan(0.35)
    expect(st.ratio).toBeLessThan(0.65)
    const noiseOnly = pcm.map(() => (Math.random() - 0.5) * 300)
    expect(levelStats(noiseOnly, rate).ratio).toBe(0)
  })

  it('video có giọng + khoảng lặng dài → tách, lọc ồn, rút lặng', async () => {
    const dir = join(root, 'voice')
    const src = join(dir, 'tu-quay.mp4')
    const { mkdir } = await import('node:fs/promises')
    await mkdir(dir, { recursive: true })
    // 1s "nói" (tiếng điều biến) — 2,5s lặng — 1s nói, kèm ồn nền, đóng gói trong video
    await runFfmpegCapture(bins, [
      '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'color=c=0x335577:s=320x180:r=25:d=4.5',
      '-f', 'lavfi', '-i', "aevalsrc='0.5*sin(2*PI*220*t)*(0.6+0.4*sin(2*PI*5*t))*(lt(t,1)+gt(t,3.5))':s=48000:d=4.5",
      '-f', 'lavfi', '-i', 'anoisesrc=color=pink:amplitude=0.01:d=4.5:r=48000',
      '-filter_complex', '[1:a][2:a]amix=inputs=2:normalize=0[a]',
      '-map', '0:v', '-map', '[a]', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', src,
    ])
    const info = await inspectVoiceSource(bins, src)
    expect(info.isVideo).toBe(true)
    expect(info.hasAudio).toBe(true)
    expect(info.speechRatio).toBeGreaterThan(0.2)
    const model = join(process.cwd(), 'resources', 'rnnoise', 'voice.rnnn')
    const r = await prepareVoice(bins, src, join(dir, 'out'), { ...DEFAULT_VOICE_PREP, maxPauseSec: 0.6, rnnoiseModel: existsSync(model) ? model : null })
    expect(r).not.toBeNull()
    expect(existsSync(r!.path)).toBe(true)
    expect(r!.steps).toContain('tách tiếng khỏi video')
    expect(r!.removedSec).toBeGreaterThan(1.2)
    const out = await probeMedia(bins, r!.path)
    expect(out.kind).toBe('audio')
    // gọi lại → dùng bản đã xử lý (cache)
    const again = await prepareVoice(bins, src, join(dir, 'out'), { ...DEFAULT_VOICE_PREP, maxPauseSec: 0.6, rnnoiseModel: existsSync(model) ? model : null })
    expect(again!.path).toBe(r!.path)
  }, 120_000)
})

describe('Phông chữ tiếng Việt', () => {
  it('mọi phông trong bộ đều có file tiếng Việt cho từng độ đậm', () => {
    expect(FONT_CATALOG.length).toBeGreaterThanOrEqual(40)
    for (const f of FONT_CATALOG) {
      for (const w of f.weights) {
        expect(existsSync(join('node_modules', '@fontsource', f.id, 'files', `${f.id}-vietnamese-${w}-normal.woff2`)), `${f.id} ${w}`).toBe(true)
      }
    }
  })
  it('nhận diện phông, độ đậm gần nhất, kiểu edit mặc định dùng phông trong bộ', () => {
    const anton = findFont(fontCss(FONT_CATALOG.find((f) => f.id === 'anton')!))
    expect(anton?.label).toContain('Anton')
    expect(nearestWeight(anton, 900)).toBe(400)
    expect(fontLabel('"Lora", Georgia, serif')).toBe('Lora')
    for (const s of BUILTIN_STYLES) {
      expect(findFont(s.text.subtitles.style.fontFamily), s.id).toBeTruthy()
      expect(findFont(s.text.titles.style.fontFamily), s.id).toBeTruthy()
    }
  })
})

describe('Học kiểu edit: bộ chuyển cảnh, phông, hiệu ứng phủ', () => {
  it('dự án dùng nhiều kiểu chuyển cảnh + hiệu ứng phủ → kiểu edit học được', () => {
    const p = createProject({ aspectRatio: '16:9', name: 'Learn' })
    const a = assetFromProbe('/x.png', 'image', { width: 100, height: 100, hasAudio: false, hasVideo: true })
    p.assets.push(a)
    const kinds: TransitionType[] = ['flash', 'whip-left', 'glitch', 'flash', 'spin', 'whip-left']
    for (let i = 0; i < 7; i++) {
      const c = createImageClip(a, i * sec(2), { duration: sec(2) })
      if (i > 0) c.transitionIn = { type: kinds[i - 1], duration: sec(0.3) }
      p.tracks[0].clips.push(c)
    }
    const fx = createTrack('effect', 'effect')
    const g = createEffectClip('grain', 0, sec(14))
    g.intensity = 0.4
    fx.clips.push(g)
    p.tracks.push(fx)
    const obs = analyzeProject(p)
    expect(obs.transitionTypes?.sort()).toEqual(['flash', 'glitch', 'spin', 'whip-left'])
    const { style, changes } = learnStyle(BUILTIN_STYLES[0], obs, 'project', 'Learn')
    expect(style.transitions.betweenPool).toEqual(expect.arrayContaining(['flash', 'glitch', 'spin', 'whip-left']))
    expect(style.effects.overlays).toEqual([{ effect: 'grain', intensity: 0.4 }])
    expect(changes.some((c) => c.startsWith('Bộ chuyển cảnh'))).toBe(true)
  })
})

describe('AI tự quyết định & tạo footage video', () => {
  it('chọn video khi cảnh có chuyển động, ảnh khi tĩnh; LLM được ưu tiên', () => {
    expect(decideFootageKind('Người dân kéo lưới trên bãi biển', false)).toBe('video')
    expect(decideFootageKind('Sóng vỗ vào ghềnh đá', false)).toBe('video')
    expect(decideFootageKind('Toàn cảnh ngôi chùa cổ', false)).toBe('image')
    expect(decideFootageKind('Toàn cảnh ngôi chùa cổ', true)).toBe('any')
    expect(decideFootageKind('Toàn cảnh ngôi chùa cổ', false, 'video')).toBe('video')
  })

  it('Replicate: gọi đúng endpoint, chờ kết quả, tải video, giới hạn số clip', async () => {
    const calls: { url: string; init?: RequestInit }[] = []
    let polls = 0
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      const json = (o: unknown): Response => new Response(JSON.stringify(o), { status: 200, headers: { 'Content-Type': 'application/json' } })
      if (url.endsWith('/models/wan-video/wan-2.2-t2v-fast/predictions')) return json({ id: 'p1', status: 'starting' })
      if (url.endsWith('/predictions/p1')) return json(++polls < 2 ? { id: 'p1', status: 'processing' } : { id: 'p1', status: 'succeeded', output: 'https://replicate.delivery/x/out.mp4' })
      if (url === 'https://replicate.delivery/x/out.mp4') return new Response(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]), { status: 200 })
      return new Response('not found', { status: 404 })
    })
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    const prov = replicateVideoFootage({ model: 'wan-video/wan-2.2-t2v-fast', maxPerRun: 1 }, 'r8_test')
    const req = { prompt: 'sóng biển', promptEn: 'ocean waves at sunrise', keywords: [], kind: 'video' as const, width: 1280, height: 720, aspect: '16:9' as const, durationSec: 3, outDir: join(root, 'rep'), variant: 0, stylePrompt: 'cinematic' }
    const pending = prov.generate(req)
    await vi.runAllTimersAsync()
    const got = await pending
    vi.useRealTimers()
    expect(got?.kind).toBe('video')
    expect(existsSync(got!.path)).toBe(true)
    const create = calls[0]
    expect(create.init?.method).toBe('POST')
    expect((create.init?.headers as Record<string, string>).Authorization).toBe('Bearer r8_test')
    expect(JSON.parse(String(create.init?.body))).toEqual({ input: { prompt: 'ocean waves at sunrise. cinematic', aspect_ratio: '16:9', resolution: '480p' } })
    // tải file kết quả kèm token
    expect((calls.at(-1)!.init?.headers as Record<string, string>).Authorization).toBe('Bearer r8_test')
    // cùng mô tả → dùng lại file đã tạo (không gọi mạng, không tốn tiền, không tính vào giới hạn)
    const n = calls.length
    expect((await prov.generate(req))?.path).toBe(got!.path)
    expect(calls.length).toBe(n)
    // mô tả mới khi đã đạt giới hạn → không gọi thêm
    expect(await prov.generate({ ...req, promptEn: 'city lights at night' })).toBeNull()
    expect(calls.length).toBe(n)
    expect(replicateInput('google/veo-3.1-fast', 'x', '9:16', 6)).toEqual({ prompt: 'x', aspect_ratio: '9:16', duration: 6, generate_audio: false })
  })
})
