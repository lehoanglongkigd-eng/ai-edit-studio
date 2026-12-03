import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { codesInText, normCode, sharesCode } from '../src/shared/brain/codes'
import { setClaudeFactory, UsageMeter } from '../src/main/brain/claude/client'
import { buildMediaIndex, roleCounts } from '../src/main/brain/index/build-index'
import { decideRole, folderNameRole, folderRole } from '../src/main/brain/index/roles'
import { logImages, logVideoShots, mergeShotLog, subtractRanges } from '../src/main/brain/index/shot-log'
import { faceBandOf, rawShots, shotBounds, usableRanges } from '../src/main/brain/index/shots'
import { runFfmpegCapture, resolveFfmpeg, type FfmpegBins } from '../src/main/media/ffmpeg'
import { rangeGrid, rangeSheet, rangeTimes } from '../src/main/media/sheets'
import { analyzeVideo } from '../src/main/media/analyze'
import { fakeClaude } from './helpers/fake-claude'
import type { AssetEye } from '../src/shared/schema/project'
import type { ProbeResult } from '../src/shared/ipc'

describe('chia shot', () => {
  it('ghép shot quá ngắn, chia shot quá dài', () => {
    expect(shotBounds([3, 3.4, 10], 12)).toEqual([
      [0, 3.4],
      [3.4, 10],
      [10, 12],
    ])
    const long = shotBounds([], 30, 0.8, 12)
    expect(long.length).toBe(3)
    expect(long[0][0]).toBe(0)
    expect(long[2][1]).toBe(30)
  })
  it('đoạn dùng được bỏ chỗ tối/nhoè và chừa mép', () => {
    const scores = [0.9, 0.9, 0.9, 0.9, 0.1, 0.1, 0.9, 0.9, 0.9, 0.9]
    const r = usableRanges(scores, 0.5, 0, 5)
    expect(r.length).toBe(2)
    expect(r[0][0]).toBeCloseTo(0.12)
    expect(r[0][1]).toBeCloseTo(2)
    expect(r[1][0]).toBeCloseTo(3)
    expect(r[1][1]).toBeCloseTo(4.88)
  })
  it('shot thô có điểm & cờ tối', () => {
    const raw = rawShots({ step: 0.5, duration: 6, scores: [0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9], cuts: [3] })
    expect(raw.length).toBe(2)
    expect(raw[0].dark).toBe(true)
    expect(raw[0].usable).toEqual([])
    expect(raw[1].dark).toBe(false)
    expect(raw[1].usable.length).toBe(1)
  })
  it('dải mặt', () => {
    expect(faceBandOf([0.4, 0.1, 0.2, 0.2])).toBe('top')
    expect(faceBandOf([0.4, 0.4, 0.2, 0.2])).toBe('middle')
    expect(faceBandOf([0.4, 0.7, 0.2, 0.2])).toBe('bottom')
    expect(faceBandOf(undefined)).toBe(null)
  })
  it('trừ khoảng hỏng', () => {
    expect(subtractRanges([[0, 10]], [[2, 3], [9, 11]])).toEqual([
      [0, 2],
      [3, 9],
    ])
  })
})

describe('vai trò file', () => {
  it('theo thư mục quy chuẩn NSV & tên quen thuộc', () => {
    expect(folderNameRole('02_Quay-Host')).toBe('host')
    expect(folderNameRole('03_B-roll')).toBe('broll')
    expect(folderNameRole('04_San-pham')).toBe('product')
    expect(folderNameRole('05_Nhac')).toBe('music')
    expect(folderNameRole('06_Clip-mau')).toBe('reference')
    expect(folderNameRole('Gốc')).toBe(null)
    expect(folderNameRole('_NSV')).toBe(null)
    expect(folderRole('Dự án/03_B-roll/A004')).toBe('broll')
  })
  const eye = (role: AssetEye['role'], extra: Partial<AssetEye> = {}): AssetEye => ({ v: 1, role, face: role === 'talking' ? 0.9 : 0, people: 0, text: [], labels: [], native: true, ...extra })
  it('theo Mắt Thần / tiếng nói / loại file', () => {
    expect(decideRole({ name: 'C5008.MP4', kind: 'video', relDir: 'Gốc', hasAudio: true, eye: eye('talking') }).role).toBe('host')
    expect(decideRole({ name: 'Teaser 27-11.mp4', kind: 'video', relDir: '', hasAudio: true, eye: eye('edited', { cutsPerMin: 30 }) }).role).toBe('reference')
    expect(decideRole({ name: 'C5022.MP4', kind: 'video', relDir: 'Gốc', hasAudio: true, eye: eye('product', { speech: 0.05 }) }).role).toBe('broll')
    expect(decideRole({ name: 'x.mp4', kind: 'video', relDir: '', hasAudio: true, speechRatio: 0.7 }).role).toBe('host')
    expect(decideRole({ name: 'Violin Động Lực.mp3', kind: 'audio', relDir: '', hasAudio: true, durationSec: 120 }).role).toBe('music')
    expect(decideRole({ name: 'whoosh.wav', kind: 'audio', relDir: '', hasAudio: true, durationSec: 1 }).role).toBe('sfx')
    expect(decideRole({ name: 'logo-magic.png', kind: 'image', relDir: '', hasAudio: false }).role).toBe('logo')
    expect(decideRole({ name: 'A-105.jpg', kind: 'image', relDir: '', hasAudio: false }).role).toBe('product')
    expect(decideRole({ name: 'host.jpg', kind: 'image', relDir: '', hasAudio: false, eye: eye('person', { face: 0.9 }) }).role).toBe('unknown')
    expect(decideRole({ name: 'quat.mp4', kind: 'video', relDir: '03_B-roll', hasAudio: true, eye: eye('talking') }).role).toBe('broll')
    expect(decideRole({ name: 'x.mp4', kind: 'video', relDir: '', hasAudio: true, override: 'reference' }).role).toBe('reference')
  })
})

describe('mã sản phẩm', () => {
  it('chuẩn hoá & tìm mã', () => {
    expect(normCode('a-004')).toBe('A004')
    expect(codesInText('noi-lau-hap-da-nang-magic-a-091-1')).toContain('A-091')
    expect(codesInText('Quà A004 Pro Max', ['A-004'])).toEqual(['A-004'])
    expect(codesInText('Live 27/11 từ 9h tới 22h, TH11')).toEqual([])
    expect(codesInText('uni52-magic-mc570')).toEqual(expect.arrayContaining(['UNI-52', 'MC-570']))
    expect(sharesCode(['A-004'], ['a004'])).toBe(true)
  })
})

describe('lưới khung hình theo đoạn', () => {
  it('bố cục ≤ 1568px', () => {
    expect(rangeGrid(6, false)).toEqual({ cols: 4, rows: 2, cell: 384 })
    expect(rangeGrid(6, true)).toEqual({ cols: 6, rows: 1, cell: 240 })
    expect(rangeTimes(2, 4, 4)).toEqual([2.25, 2.75, 3.25, 3.75])
  })
})

describe('nhật ký hình (Claude giả + FFmpeg thật)', () => {
  let bins: FfmpegBins
  let dir = ''
  let video = ''
  let image = ''
  beforeAll(async () => {
    bins = await resolveFfmpeg()
    dir = await mkdtemp(join(tmpdir(), 'nsv-eyes-'))
    video = join(dir, 'A004_can-nap.mp4')
    image = join(dir, 'A-105.png')
    // 2 shot: đỏ 3s rồi testsrc 4s (có điểm cắt ở giây 3)
    await runFfmpegCapture(bins, [
      '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'color=c=0xcc2222:s=640x360:r=25:d=3',
      '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=4',
      '-filter_complex', '[0:v][1:v]concat=n=2:v=1[v]', '-map', '[v]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', video,
    ])
    await runFfmpegCapture(bins, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=800x800', '-frames:v', '1', image])
  }, 60_000)
  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true })
  })
  afterEach(() => setClaudeFactory(null))

  it('lưới khung hình theo đoạn ra file JPEG', async () => {
    const out = join(dir, 'sheet.jpg')
    const r = await rangeSheet(bins, video, 3.2, 6.8, 4, out)
    expect(existsSync(out)).toBe(true)
    expect(r.times.length).toBe(4)
    expect(r.times[0]).toBeGreaterThan(3.2)
  })

  it('Haiku ghi nhật ký từng shot; khung hỏng bị loại khỏi đoạn dùng được', async () => {
    const an = await analyzeVideo(bins, video)
    const raw = rawShots(an, 7)
    expect(raw.length).toBe(2)
    const fake = fakeClaude((req) => {
      const n = ((req.body.messages as { content: { type: string }[] }[])[0].content.filter((b) => b.type === 'image') ?? []).length
      expect(n).toBe(2)
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              shots: [
                { shot: 1, type: 'slate', summary: 'Màn hình đỏ', codes: [], people: false, faceBand: 'none', blur: false, dark: false, shaky: false, badFrames: [] },
                { shot: 2, type: 'product-closeup', summary: 'Cận quạt A004', codes: ['a-004'], people: false, faceBand: 'none', blur: false, dark: false, shaky: false, badFrames: [1] },
              ],
            }),
          },
        ],
        usage: { input_tokens: 3000, output_tokens: 200 },
      }
    })
    setClaudeFactory(fake.factory)
    const meter = new UsageMeter()
    let cacheHits = 0
    const cache = async <T,>(_k: string, _s: string, _e: string, make: () => Promise<T>): Promise<T> => {
      cacheHits++
      return make()
    }
    const r = await logVideoShots(
      { bins, apiKey: 'sk-test', model: 'claude-haiku-5-5', tmpDir: dir, meter, cache, knownCodes: ['A-004'] },
      { id: 'm1', path: video, name: 'A004_can-nap.mp4', portrait: false },
      raw,
    )
    expect(r.error).toBeUndefined()
    expect(cacheHits).toBe(1)
    expect(fake.requests.length).toBe(1)
    const body = fake.requests[0].body as Record<string, unknown>
    expect(body.model).toBe('claude-haiku-5-5')
    expect(body.fallbacks).toBeUndefined()
    expect((body.output_config as { effort: string }).effort).toBe('low')
    expect(r.shots[0].type).toBe('slate')
    expect(r.shots[0].usable).toEqual([])
    expect(r.shots[1].type).toBe('product-closeup')
    expect(r.shots[1].codes).toEqual(['A-004'])
    expect(r.shots[1].source).toBe('claude')
    // khung 1 hỏng → đoạn dùng được bắt đầu muộn hơn đầu shot
    expect(r.shots[1].usable[0][0]).toBeGreaterThan(raw[1].in + 0.3)
    expect(meter.totals.calls).toBe(1)
    expect(meter.usd).toBeGreaterThan(0)
  }, 60_000)

  it('Claude lỗi → shot heuristic, không làm hỏng lượt dựng', async () => {
    setClaudeFactory(fakeClaude([{ status: 500 }]).factory)
    const r = await logVideoShots(
      { bins, apiKey: 'sk-test', model: 'claude-haiku-5-5', tmpDir: dir },
      { id: 'm1', path: video, name: 'v.mp4', portrait: false, host: true },
      [{ in: 0, out: 3, score: 0.8, usable: [[0.12, 2.88]], dark: false }],
    )
    expect(r.error).toBeTruthy()
    expect(r.shots[0].source).toBe('heuristic')
    expect(r.shots[0].type).toBe('host')
  })

  it('nhật ký ảnh tĩnh', async () => {
    setClaudeFactory(
      fakeClaude([{ content: [{ type: 'text', text: JSON.stringify({ images: [{ image: 1, type: 'product-closeup', summary: 'Quạt', codes: ['a-105'], people: false, clean: true }] }) }] }]).factory,
    )
    const r = await logImages({ bins, apiKey: 'sk-test', model: 'claude-haiku-5-5', tmpDir: dir }, [{ id: 'i1', path: image, name: 'A-105.png' }])
    expect(r.logs.get('i1')?.codes).toEqual(['A-105'])
  })

  it('gộp nhật ký thiếu shot → shot đó dùng heuristic', () => {
    const s = mergeShotLog('m', [{ in: 0, out: 2, score: 0.7, usable: [[0.1, 1.9]], dark: false }], [[0.5, 1.5]], [])
    expect(s[0].source).toBe('heuristic')
    expect(s[0].id).toBe('m#0')
  })

  it('dựng trí nhớ media bằng dịch vụ giả', async () => {
    const probe = async (p: string): Promise<ProbeResult> => {
      if (p.endsWith('.mp3')) return { path: p, kind: 'audio', meta: { duration: 90e6, hasAudio: true, hasVideo: false } }
      if (p.endsWith('.png')) return { path: p, kind: 'image', meta: { width: 800, height: 800, hasAudio: false, hasVideo: true } }
      return { path: p, kind: 'video', meta: { duration: 7e6, width: 640, height: 360, hasAudio: true, hasVideo: true } }
    }
    const root = dir
    const files = [join(root, '02_Quay-Host/C1.mp4'), join(root, '03_B-roll/A004.mp4'), join(root, 'nhac.mp3'), join(root, 'A-105.png')]
    const idx = await buildMediaIndex(
      { root, files, ignored: [{ path: join(root, 'x.prproj'), reason: 'dự án Premiere' }], knownCodes: ['A-004', 'A-105'] },
      {
        probe,
        analyze: async () => ({ step: 0.5, duration: 7, scores: Array(14).fill(0.8), cuts: [3] }),
        transcribe: async () => [{ in: 0.5, out: 2, text: 'xin chào', words: [{ t: 'xin', s: 0.5, e: 0.9 }, { t: 'chào', s: 1, e: 2 }], flags: [] }],
      },
    )
    expect(roleCounts(idx)).toMatchObject({ host: 1, broll: 1, music: 1, product: 1 })
    const host = idx.media.find((m) => m.role === 'host')!
    expect(host.transcript?.[0].text).toBe('xin chào')
    expect(host.shots?.every((s) => s.type === 'host')).toBe(true)
    const broll = idx.media.find((m) => m.role === 'broll')!
    expect(broll.codes).toContain('A-004')
    expect(broll.shots?.length).toBe(2)
    expect(broll.transcript).toBeUndefined()
    expect(idx.ignored.length).toBe(1)
    expect(idx.hash).toMatch(/^[0-9a-f]{16}$/)
  })
})
