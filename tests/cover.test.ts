/** (0.17) ảnh bìa: chọn khung trong dự án, phóng khối tít của chính video, ghi ra ảnh đúng cỡ */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { coverName, coverSpots, coverTitle, rankSpots, readFrame, type CoverSpot, type FrameLook } from '@shared/cover'
import type { TextOverlay } from '@shared/ipc'
import { ProjectSchema, type Clip, type Project, type TextClip, type Track, type VideoClip } from '@shared/schema/project'
import { shownText } from '@shared/templates/sticker-plan'
import { jobShot } from '@shared/templates/shots'
import type { JobState } from '@shared/templates/job'
import { setClaudeFactory, UsageMeter } from '../src/main/brain/claude/client'
import { boxPng } from '../src/main/capcut/box-art'
import { resolveFfmpeg, runFfmpegCapture, type FfmpegBins } from '../src/main/media/ffmpeg'
import { coverFilter, makeCover } from '../src/main/render/cover'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir(), getVersion: () => '0', isPackaged: false } }))
const dir = mkdtempSync(join(tmpdir(), 'nsv-bia-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const SEC = 1_000_000
const T = { x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1 }
const STYLE: TextClip['style'] = { fontFamily: 'Arial', fontSize: 92, fontWeight: 900, italic: false, uppercase: true, color: '#C1121F', align: 'center', lineHeight: 1.1, letterSpacing: 0, maxWidth: 0.8, maxLines: 3, background: { color: '#fff', padding: 34, radius: 28 } }
const text = (o: Partial<TextClip>): TextClip => ({ id: 't', type: 'text', kind: 'caption', start: 0, duration: 3 * SEC, enabled: true, text: 'Nồi chiên này không cần trở mặt', style: STYLE, transform: { ...T, y: 0.751 }, animationIn: { type: 'pop', duration: 300_000 }, ...o }) as TextClip
const video = (id: string, start: number, len: number, o: Partial<VideoClip> = {}): VideoClip => ({ id, type: 'video', start: start * SEC, duration: len * SEC, enabled: true, assetId: 'a', fit: 'cover', transform: T, sourceIn: 0, speed: 1, volume: 1, muted: false, ...o })
const track = (type: Track['type'], role: Track['role'], clips: Clip[]): Track => ({ id: `${role}-${clips[0]?.id}`, type, role, name: role, muted: false, hidden: false, locked: false, volume: 1, clips })
const asset = (id: string): Project['assets'][number] => ({ id, kind: 'video', path: join(dir, `${id}.mp4`), name: `${id}.mp4`, meta: { duration: 20 * SEC, width: 360, height: 640, hasAudio: false, hasVideo: true }, origin: { type: 'local' }, tags: [] })
const project = (tracks: Track[]): Project =>
  ProjectSchema.parse({
    schemaVersion: '1.5.0', id: 'p', name: 'Thử', createdAt: '2026-12-28', updatedAt: '2026-12-28',
    settings: { aspectRatio: '9:16', width: 1080, height: 1920, fps: 30, sampleRate: 48000, background: '#000', durationMode: 'auto' },
    assets: [asset('a'), asset('b')], scenes: [], markers: [], tracks,
  })
const hook = [text({}), text({ id: 'k', text: 'Khỏi canh giờ', start: 0.12 * SEC, style: { ...STYLE, fontSize: 50, maxWidth: 0.64 }, transform: { ...T, y: 0.606 } })]

describe('giây nào đáng xem', () => {
  it('giữa mỗi cảnh, cảnh dài ba chỗ; cảnh bị lớp khác che thì bỏ; đánh dấu cảnh mở đầu', () => {
    const p = project([track('video', 'main', [video('m1', 0, 2), video('m2', 2, 6), video('m3', 8, 2)]), track('video', 'overlay', [video('o', 2, 6, { assetId: 'b', sourceIn: 5 * SEC })])])
    const s = coverSpots(p)
    expect(s.map((x) => [x.sec, x.path.slice(-5), x.open])).toEqual([[1, 'a.mp4', 2], [3.2, 'b.mp4', 1], [5, 'b.mp4', 0], [6.8, 'b.mp4', 0], [9, 'a.mp4', 0]])
    expect(s[1].at).toBeCloseTo(6.2, 1)
  })
  it('video nhiều cảnh thì giữ mấy cảnh đầu và rải đều phần sau', () => {
    const many = project([track('video', 'main', Array.from({ length: 40 }, (_, i) => video(`c${i}`, i, 1)))])
    const s = coverSpots(many)
    expect(s).toHaveLength(12)
    expect(s.slice(0, 4).map((x) => x.sec)).toEqual([0.5, 1.5, 2.5, 3.5])
    expect(s.at(-1)!.sec).toBeGreaterThan(33)
  })
})

describe('khung nào đẹp', () => {
  const px = (f: (x: number, y: number) => number[]) => {
    const data = new Uint8Array(54 * 96 * 3)
    for (let y = 0; y < 96; y++) for (let x = 0; x < 54; x++) data.set(f(x, y), (y * 54 + x) * 3)
    return { w: 54, h: 96, data }
  }
  it('đo nét, sáng, màu; chỗ tít che thì không tính', () => {
    const flat = readFrame(px(() => [128, 128, 128]), null)
    for (const v of [flat.sharp, flat.colour, flat.contrast]) expect(v).toBeCloseTo(0, 5)
    expect(flat.light).toBeCloseTo(0.5, 1)
    expect(readFrame(px((x) => (x % 2 ? [255, 255, 255] : [0, 0, 0])), null).sharp).toBe(1)
    const low = px((x, y) => (y > 48 && x % 2 ? [255, 255, 255] : [0, 0, 0]))
    expect(readFrame(low, { x0: 0, x1: 1, y0: 0.48, y1: 1 }).sharp).toBeLessThan(0.1)
  })
  const look = (o: Partial<FrameLook> = {}): FrameLook => ({ sharp: 0.5, light: 0.5, colour: 0.3, contrast: 0.6, skin: 0, ...o })
  const spot = (id: string, l: FrameLook, o: Partial<CoverSpot> = {}): CoverSpot & { look: FrameLook } => ({ sec: 5, path: id, at: 5, open: 0, look: l, ...o })
  it('nét, sáng vừa, có người thì hơn; tối đen, một màu thì xuống cuối', () => {
    const r = rankSpots([spot('tối', look({ light: 0.05 })), spot('mờ', look({ sharp: 0.1 })), spot('người', look({ skin: 0.1 })), spot('trống', look({ contrast: 0.05, sharp: 0.02 })), spot('thường', look())])
    expect(r.map((x) => x.path).slice(0, 2)).toEqual(['người', 'thường'])
    expect(r.map((x) => x.path).slice(3).sort()).toEqual(['trống', 'tối'].sort())
  })
  it('cảnh mở đầu được ưu tiên; hình video khác đã lấy thì né', () => {
    expect(rankSpots([spot('sau', look({ skin: 0.1 })), spot('đầu', look(), { open: 2 })])[0].path).toBe('đầu')
    const two = [spot('x', look({ sharp: 0.9 })), spot('y', look())]
    expect(rankSpots(two)[0].path).toBe('x')
    expect(rankSpots(two, [{ path: 'x', at: 6 }])[0].path).toBe('y')
  })
})

describe('khối tít', () => {
  it('đúng hộp và nhãn của video, to hơn, nằm gọn trong phần lưới không cắt; phụ đề không theo lên', () => {
    const p = project([track('text', 'title', [...hook, text({ id: 'later', start: 5 * SEC, text: 'Ý sau' })]), track('text', 'subtitle', [text({ id: 's', kind: 'subtitle', text: 'lời đọc' })])])
    const t = coverTitle(p)!
    const got = shownText(t.project, 0.4, 0.6)
    expect(got.map((x) => x.clip.text)).toEqual(['Nồi chiên này không cần trở mặt', 'Khỏi canh giờ'])
    expect(got[0].clip.transform.scale).toBeGreaterThan(1)
    expect(got[0].clip.animationIn).toBeUndefined()
    expect(got[1].clip.start).toBe(0)
    for (const x of got) {
      expect(x.box.x0).toBeGreaterThan(0.01)
      expect(x.box.x1).toBeLessThan(0.99)
      expect(x.box.y0).toBeGreaterThan(0.13)
      expect(x.box.y1).toBeLessThan(0.87)
    }
    // nhãn vẫn nằm trên hộp như trong video
    expect(got[1].box.y1).toBeLessThan(got[0].box.y1)
    expect(got[1].clip.transform.y).toBeLessThan(got[0].clip.transform.y)
    expect(coverTitle(project([track('text', 'subtitle', [text({ kind: 'subtitle' })])]))).toBeNull()
  })
  it('tên file đọc được, bỏ ký tự Windows cấm', () => {
    expect(coverName(2, 'Bếp ga hay bếp từ? 50/50')).toBe('Ảnh bìa 2 - Bếp ga hay bếp từ 50 50.jpg')
    expect(coverName(1, ' ')).toBe('Ảnh bìa 1.jpg')
  })
})

describe('làm ảnh bìa thật', () => {
  let bins: FfmpegBins
  beforeAll(async () => {
    bins = await resolveFfmpeg()
    await Promise.all([
      runFfmpegCapture(bins, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=360x640:d=20:r=10', '-pix_fmt', 'yuv420p', '-g', '10', join(dir, 'a.mp4')]),
      runFfmpegCapture(bins, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=gray:s=360x640:d=20:r=10', '-pix_fmt', 'yuv420p', join(dir, 'b.mp4')]),
    ])
  }, 60_000)
  beforeEach(() => setClaudeFactory(null))
  const p = project([track('video', 'main', [video('m1', 0, 2, { assetId: 'b' }), video('m2', 2, 2), video('m3', 4, 2, { sourceIn: 9 * SEC })]), track('text', 'title', hook)])
  const png = boxPng({ w: 200, h: 80, radius: 10, fill: [255, 255, 255, 1] }).toString('base64')
  const drawn: Project[] = []
  const deps = () => ({ bins, tmpDir: dir, path: (a: { path: string }) => (existsSync(a.path) ? a.path : null), rasterize: async (x: Project) => (drawn.push(x), [{ pngBase64: png, x: 100, y: 1300 } as unknown as TextOverlay]) })
  /** cỡ ảnh JPEG đọc từ khối SOF */
  const size = (f: string): number[] => {
    const b = readFileSync(f)
    for (let i = 2; i < b.length; ) {
      const [m, len] = [b[i + 1], b.readUInt16BE(i + 2)]
      if (m >= 0xc0 && m <= 0xc3) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)]
      i += 2 + len
    }
    return []
  }

  it('chưa kết nối Claude: app tự chọn, bỏ cảnh một màu; ảnh đúng cỡ khung, đã dán tít của video', async () => {
    const out = join(dir, 'ra', 'bìa.jpg')
    const r = await makeCover({ project: p, out, title: 'x' }, deps())
    expect(r).toMatchObject({ path: out, by: 'auto' })
    expect(r.shot.path).toContain('a.mp4')
    expect(size(out)).toEqual([1080, 1920])
    expect(shownText(drawn.at(-1)!, 0.4, 0.6)).toHaveLength(2)
    // video sau trong lượt lấy hình khác
    const next = await makeCover({ project: p, out, title: 'x', taken: [r.shot] }, deps())
    expect(Math.abs(next.shot.at - r.shot.at)).toBeGreaterThanOrEqual(3)
  }, 60_000)
  it('có Claude thì Claude chọn trong các khung app đưa; Claude lỗi vẫn ra bìa', async () => {
    const seen: any[] = []
    const reply = (frame: number) => ({ messages: { parse: async (q: any) => (seen.push(q), { model: 'claude-haiku-5-5', usage: { input_tokens: 10, output_tokens: 5 }, parsed_output: { frame } }) } })
    setClaudeFactory(() => reply(2) as never)
    const meter = new UsageMeter()
    const o = { ...deps(), claude: { apiKey: 'k' }, meter }
    const r = await makeCover({ project: p, out: join(dir, 'c.jpg'), title: 'Khỏi trở mặt' }, o)
    expect(r.by).toBe('claude')
    const parts = seen[0].messages[0].content
    expect(parts.filter((x: any) => x.type === 'image')).toHaveLength(3)
    expect(parts.at(-1).text).toContain('Khỏi trở mặt')
    setClaudeFactory(() => reply(99) as never)
    expect((await makeCover({ project: p, out: join(dir, 'c.jpg'), title: 'x' }, o)).by).toBe('auto')
    setClaudeFactory(() => ({ messages: { parse: async () => Promise.reject(new Error('mất mạng')) } }) as never)
    expect((await makeCover({ project: p, out: join(dir, 'c.jpg'), title: 'x' }, o)).by).toBe('auto')
  }, 60_000)
  it('mất hết file nguồn thì báo rõ, không ghi ảnh đen', async () => {
    await expect(makeCover({ project: p, out: join(dir, 'd.jpg'), title: 'x' }, { ...deps(), path: () => null })).rejects.toThrow('không lấy được khung hình')
    expect(existsSync(join(dir, 'd.jpg'))).toBe(false)
  })
  it('lệnh ghép dán lần lượt từng khối chữ', () => {
    expect(coverFilter([{ x: 10.4, y: 20 }, { x: 0, y: 5 }])).toContain('[b0][1:v]overlay=10:20[b1];[b1][2:v]overlay=0:5[b2];[b2]')
  })
})

it('màn chính lấy ảnh bìa làm hình của video', () => {
  const s = { variants: [{ index: 1, status: 'done', warnings: [], thumbnailFile: '/bia.jpg' }], job: {}, plan: undefined } as unknown as JobState
  expect(jobShot(s, 0, [])).toEqual({ shot: { path: '/bia.jpg' }, real: true })
})
