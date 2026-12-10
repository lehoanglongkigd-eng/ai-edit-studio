/**
 * 0.9 — THUMBNAIL CHO NỀN TẢNG:
 *  - tên file `_thumb.jpg` (Mẫu nhanh `_vN_thumb.jpg`, khác `_vN.jpg` dải xem trước);
 *  - khung ứng viên ưu tiên đoạn hook, cỡ ảnh gpt-image hợp lệ, câu lệnh vẽ KHÔNG chữ;
 *  - tít do app vẽ (box tin tức đứng yên, trong vùng an toàn); tít hook lấy từ dự án;
 *  - chạy thật FFmpeg: Claude (giả) chọn khung → ảnh AI (giả) → dán tít → JPG đúng cỡ (ngang = 1280×720 YouTube);
 *    lỗi ảnh AI → dùng khung gốc + cảnh báo, không hỏng.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { commonSafe } from '@shared/safe-zones'
import type { TextClip } from '@shared/schema/project'
import { TemplateJobSchema } from '@shared/templates/job'
import { projectHookTitle, thumbPath, thumbTitleProject } from '@shared/thumbnail'
import { createProject, createTextClip, createTrack } from '@shared/timeline/factory'
import { setClaudeFactory, UsageMeter } from '../src/main/brain/claude/client'
import type { FfmpegBins } from '../src/main/media/ffmpeg'
import { makePlatformThumbnail, thumbFilter, thumbImageCfg, thumbImageSize, thumbOutSize, thumbPrompt, thumbTimes } from '../src/main/render/thumbnail'
import { fakeClaude } from './helpers/fake-claude'

const US = 1_000_000

describe('thumbnail — hàm thuần', () => {
  it('tên file cạnh video, khác dải xem trước của Mẫu nhanh', () => {
    expect(thumbPath('/a/b/Giá vàng_16x9.mp4')).toBe('/a/b/Giá vàng_16x9_thumb.jpg')
    expect(thumbPath('/out/tin_v2.mp4')).toBe('/out/tin_v2_thumb.jpg')
    expect(thumbPath('/out/tin_v2.mp4')).not.toBe('/out/tin_v2.jpg')
  })

  it('khung ứng viên: trong video (bỏ mép), tăng dần, ~1/3 rơi vào đoạn hook', () => {
    const t = thumbTimes(30, 8, 4)
    expect(t.length).toBe(8)
    expect(t[0]).toBeGreaterThanOrEqual(0.4)
    expect(t[t.length - 1]).toBeLessThanOrEqual(29.6)
    expect([...t].sort((a, b) => a - b)).toEqual(t)
    expect(t.filter((x) => x <= 4).length).toBeGreaterThanOrEqual(3)
    // video rất ngắn vẫn có khung hợp lệ
    const s = thumbTimes(1, 8)
    expect(s.length).toBeGreaterThan(0)
    expect(s.every((x) => x > 0 && x < 1)).toBe(true)
  })

  it('cỡ gpt-image chia hết cho 16 theo hướng; file ra ngang = 1280 (YouTube), dọc giữ khung', () => {
    for (const s of [thumbImageSize(1080, 1920), thumbImageSize(1920, 1080), thumbImageSize(1080, 1080)]) for (const n of s.split('x').map(Number)) expect(n % 16).toBe(0)
    expect(thumbImageSize(1080, 1920)).toBe('1152x2048')
    expect(thumbOutSize(1920, 1080)).toEqual({ width: 1280, height: 720 })
    expect(thumbOutSize(1080, 1920)).toEqual({ width: 1080, height: 1920 })
  })

  it('câu lệnh vẽ: theo ghi chú / promptEn của Claude, luôn cấm chữ', () => {
    const p = thumbPrompt('mặt người ngạc nhiên, nền đỏ')
    expect(p).toContain('mặt người ngạc nhiên, nền đỏ')
    expect(p).toMatch(/no text/i)
    expect(thumbPrompt('x', 'A shocked man, red background.')).toMatch(/^A shocked man, red background\. .*no text/i)
  })

  it('bộ lọc: phủ kín khung → dán từng tít → thu về cỡ ra', () => {
    expect(thumbFilter(1920, 1080, [{ x: 10.4, y: 600 }, { x: 0, y: 0 }])).toBe(
      '[0:v]scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080,setsar=1[b0];[b0][1:v]overlay=10:600[b1];[b1][2:v]overlay=0:0[b2];[b2]scale=1280:720:flags=lanczos[out]',
    )
    expect(thumbFilter(1080, 1920, [])).toMatch(/\[b0\]null\[out\]$/)
  })

  it('nguồn ảnh AI: tắt / OpenAI chính hãng chưa khoá → không dùng; máy chủ riêng không khoá → dùng', () => {
    expect(thumbImageCfg({ type: 'none' }, 'k')).toBeNull()
    expect(thumbImageCfg({ type: 'openai-compatible', baseUrl: 'https://api.openai.com/v1', model: 'gpt-image-2' }, null)).toBeNull()
    expect(thumbImageCfg({ type: 'openai-compatible', baseUrl: 'https://api.openai.com/v1', model: 'gpt-image-2' }, 'sk')).toEqual({ cfg: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-image-2' }, apiKey: 'sk' })
    expect(thumbImageCfg({ type: 'openai-compatible', baseUrl: 'http://127.0.0.1:8080/v1', model: 'flux' }, null)?.apiKey).toBeNull()
  })

  it('tít app vẽ: box tin tức đứng yên, đúng cỡ khung, trong vùng an toàn; tít rỗng → không vẽ', () => {
    expect(thumbTitleProject('9:16', '   ')).toBeNull()
    const p = thumbTitleProject('16:9', 'Giá vàng hôm nay lập đỉnh mới chưa từng có', 'Chấn động', { width: 1280, height: 720 })!
    expect(p.settings).toMatchObject({ width: 1280, height: 720, aspectRatio: '16:9' })
    const clips = p.tracks.flatMap((t) => t.clips) as TextClip[]
    expect(clips.length).toBeGreaterThanOrEqual(2) // nhãn + tít
    expect(clips.some((c) => /CHẤN ĐỘNG/i.test(c.text))).toBe(true)
    const s = commonSafe('16:9')
    for (const c of clips) {
      expect(c.start).toBe(0)
      expect(c.animationIn).toBeUndefined()
      expect(c.transform.y).toBeGreaterThanOrEqual(s.y)
      expect(c.transform.y).toBeLessThanOrEqual(s.y + s.h)
    }
  })

  it('tít hook của dự án: chữ tít bật sớm nhất (bỏ phụ đề, bỏ nhãn ngắn); độ dài hook theo chữ đó', () => {
    const p = createProject({ aspectRatio: '9:16' })
    const t = createTrack('text', 'title')
    t.clips.push(
      createTextClip('CHẤN ĐỘNG', 0, { kind: 'caption', duration: 20 * US }),
      createTextClip('Người dân đổ xô đi mua vàng', 5 * US, { kind: 'title', duration: 3 * US }),
      createTextClip('Giá vàng lập đỉnh mới chưa từng có', 0, { kind: 'title', duration: 3.4 * US }),
    )
    const s = createTrack('text', 'subtitle')
    s.clips.push(createTextClip('vàng tăng mạnh sáng nay rồi', 0, { kind: 'subtitle', duration: 2 * US }))
    p.tracks.push(t, s)
    expect(projectHookTitle(p)).toEqual({ title: 'Giá vàng lập đỉnh mới chưa từng có', hookSec: 3.4 })
    expect(projectHookTitle(createProject())).toEqual({ title: '', hookSec: 3 })
  })

  it('Mẫu nhanh: export.thumbnail tuỳ chọn (job cũ không có), bật không ghi chú → ghi chú rỗng', () => {
    const base = { sourceFolders: ['/src'], template: { id: 'news', params: { hook: { text: 'Tin nóng hôm nay' }, durationSec: 30, body: { form: 'music' }, mood: 'news' } } }
    const off = TemplateJobSchema.safeParse(base)
    expect(off.success && off.data.export.thumbnail).toBeUndefined()
    const on = TemplateJobSchema.safeParse({ ...base, export: { thumbnail: { on: true } } })
    expect(on.success && on.data.export.thumbnail).toEqual({ on: true, note: '' })
    expect(TemplateJobSchema.shape.export.safeParse({ thumbnail: { on: true, note: 'x'.repeat(501) } }).success).toBe(false)
  })
})

// ───────── chạy thật FFmpeg ─────────

const HAS_FF = spawnSync('ffmpeg', ['-version']).status === 0 && spawnSync('ffprobe', ['-version']).status === 0
const BINS: FfmpegBins = { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe', major: 7, version: '7', probeVersion: '7' }

function ff(args: string[]): void {
  const r = spawnSync('ffmpeg', ['-loglevel', 'error', '-y', ...args])
  if (r.status !== 0) throw new Error(r.stderr.toString())
}
function dims(file: string): { w: number; h: number } {
  const r = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file]).stdout.toString().trim()
  const [w, h] = r.split(',').map(Number)
  return { w, h }
}
/** màu trung bình (r,g,b) của một vùng ảnh */
function avg(file: string, x: number, y: number, w: number, h: number): number[] {
  const buf = spawnSync('ffmpeg', ['-loglevel', 'error', '-i', file, '-vf', `crop=${w}:${h}:${x}:${y},scale=1:1`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']).stdout
  return [buf[0], buf[1], buf[2]]
}

describe.skipIf(!HAS_FF)('thumbnail — FFmpeg thật', () => {
  let dir = ''
  let video = ''
  let red = ''
  let blue = ''
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'nsv-thumb-'))
    video = join(dir, 'tin.mp4')
    ff(['-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=25:duration=4', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', video])
    red = join(dir, 'red.png')
    ff(['-f', 'lavfi', '-i', 'color=c=red:s=600x200', '-frames:v', '1', red])
    blue = join(dir, 'blue.png')
    ff(['-f', 'lavfi', '-i', 'color=c=blue:s=2048x1152', '-frames:v', '1', blue])
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
  afterEach(() => {
    setClaudeFactory(null)
    vi.unstubAllGlobals()
  })

  it('Claude chọn khung theo ghi chú → AI vẽ lại → dán tít → JPG 1280×720', async () => {
    const f = fakeClaude(() => ({ content: [{ type: 'text', text: JSON.stringify({ frame: 3, promptEn: 'A bright test pattern, bold colors.', why: 'rõ nét' }) }], usage: { input_tokens: 3000, output_tokens: 120 } }))
    setClaudeFactory(f.factory)
    let sent: { prompt?: string; size?: string; images?: { image_url: string }[] } = {}
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      sent = JSON.parse(String(init.body)) as typeof sent
      return new Response(JSON.stringify({ data: [{ b64_json: readFileSync(blue).toString('base64') }], usage: { total_tokens: 6300, input_tokens: 1300, output_tokens: 5000, input_tokens_details: { text_tokens: 300, image_tokens: 1000 } } }), { status: 200, headers: { 'content-type': 'application/json' } })
    })
    const meter = new UsageMeter()
    const out = join(dir, 'tin_thumb.jpg')
    const r = await makePlatformThumbnail(
      { video, out, width: 1920, height: 1080, durationSec: 4, note: 'nền xanh, tương phản cao', hookSec: 1.5, overlays: [{ clipId: 't', pngBase64: readFileSync(red).toString('base64'), x: 660, y: 700, width: 600, height: 200 }] },
      { bins: BINS, tmpDir: dir, claude: { apiKey: 'sk-test' }, image: { cfg: { baseUrl: 'http://anh.local/v1', model: 'gpt-image-2' }, apiKey: 'k' }, meter },
    )
    expect(r).toMatchObject({ path: out, redrawn: true, titled: true, by: 'claude', warnings: [] })
    // chi phí: ảnh theo bảng giá gpt-image-2, Claude chọn khung vào đồng hồ của job
    expect(r.imageUsd).toBeCloseTo(0.1595, 4)
    expect(r.imageTokens).toBe(6300)
    expect(r.claudeUsd).toBeCloseTo(meter.usd, 4)
    expect(meter.usd).toBeGreaterThan(0)
    expect(r.frameSec).toBe(thumbTimes(4, 8, 1.5)[2])
    expect(dims(out)).toEqual({ w: 1280, h: 720 })
    // nền là ảnh AI (xanh), vùng tít là ảnh app vẽ (đỏ) — toạ độ khung 1920 thu về 1280 (× 2/3)
    const bg = avg(out, 40, 40, 100, 100)
    expect(bg[2]).toBeGreaterThan(180)
    expect(bg[0]).toBeLessThan(60)
    const title = avg(out, 460, 480, 360, 100)
    expect(title[0]).toBeGreaterThan(180)
    expect(title[2]).toBeLessThan(60)
    // gửi đúng: Claude xem ảnh + ghi chú; API ảnh nhận khung đã chọn + câu lệnh không chữ + cỡ hợp lệ
    const body = JSON.stringify(f.requests[0].body.messages)
    expect(body).toContain('nền xanh, tương phản cao')
    expect((body.match(/"type":"image"/g) ?? []).length).toBe(thumbTimes(4, 8, 1.5).length)
    expect(f.requests[0].body.model).toBe('claude-haiku-5-5')
    expect(sent.size).toBe('2048x1152')
    expect(sent.prompt).toMatch(/^A bright test pattern.*no text/i)
    expect(sent.images?.[0].image_url).toMatch(/^data:image\/png;base64,/)
    expect(meter.totals.usd).toBeGreaterThan(0)
  })

  it('không Claude, ảnh AI lỗi → khung đầu đoạn hook + tít, có cảnh báo; không tít → ảnh sạch', async () => {
    vi.stubGlobal('fetch', async () => new Response('{"error":{"message":"billing"}}', { status: 400 }))
    const out = join(dir, 'b_thumb.jpg')
    const r = await makePlatformThumbnail({ video, out, width: 1920, height: 1080, durationSec: 4, note: '', hookSec: 1.5 }, { bins: BINS, tmpDir: dir, image: { cfg: { baseUrl: 'http://anh.local/v1', model: 'gpt-image-2' }, apiKey: 'k' } })
    expect(r).toMatchObject({ redrawn: false, titled: false, by: 'auto', frameSec: thumbTimes(4, 8, 1.5)[0] })
    expect(r.warnings.join(' ')).toMatch(/AI vẽ ảnh lỗi.*khung hình/)
    expect(dims(out)).toEqual({ w: 1280, h: 720 })
    // không bật ảnh AI → cảnh báo rõ, vẫn ra ảnh
    const r2 = await makePlatformThumbnail({ video, out: join(dir, 'c_thumb.jpg'), width: 1920, height: 1080, durationSec: 4, note: 'x' }, { bins: BINS, tmpDir: dir })
    expect(r2.warnings.join(' ')).toMatch(/Chưa bật ảnh AI/)
  })
})
