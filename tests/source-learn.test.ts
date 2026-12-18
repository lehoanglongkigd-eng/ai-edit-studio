/**
 * 0.9.4 — HỌC KHI SỬA + CACHE ĐỌC SOURCE: so bản AI dựng với bản người dùng sửa → điểm theo thư mục source (lưu lại
 * không cộng dồn); Claude xem clip / Mắt Thần chỉ chạy cho clip CHƯA có trong cache.
 */
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Project } from '@shared/schema/project'

vi.mock('electron', async () => {
  const os = await import('node:os')
  const path = await import('node:path')
  const ud = path.join(os.tmpdir(), `nsv-srclearn-${process.pid}`, 'ud')
  const stub = {}
  return { app: { getPath: () => ud, isPackaged: false, getAppPath: () => ud }, safeStorage: { isEncryptionAvailable: () => false }, BrowserWindow: stub, ipcMain: { handle: () => undefined }, dialog: stub, shell: stub }
})

const calls = { claude: 0 }
vi.mock('../src/main/brain/claude/client', async (orig) => ({
  ...(await orig<object>()),
  claudeClient: () => ({
    messages: {
      parse: async (req: { messages: { content: { type: string }[] }[] }) => {
        calls.claude++
        const n = req.messages[0].content.filter((c) => c.type === 'image').length
        return {
          model: 'claude-haiku-5-5',
          usage: null,
          stop_reason: 'end_turn',
          parsed_output: { clips: Array.from({ length: n }, (_, i) => ({ clip: i + 1, subject: `cảnh ${i + 1}`, unusable: false, people: false, highlights: [{ fromFrame: 1, toFrame: 2, what: 'x', importance: 4, kind: 'action' }] })), topicGuess: 'thử' },
        }
      },
    },
  }),
}))

import { UsageMeter } from '../src/main/brain/claude/client'
import type { MotionAnalysis } from '../src/main/media/analyze'
import { buildCatalog } from '../src/main/templates/catalog'
import { applySignals, editSignals, learnFromProject, prefsFor } from '../src/main/templates/learn'
import { lookClips } from '../src/main/templates/source-eye'

const ROOT = join(tmpdir(), `nsv-srclearn-${process.pid}`)
const SRC = join(ROOT, 'source')

beforeAll(async () => {
  await rm(ROOT, { recursive: true, force: true })
  await mkdir(SRC, { recursive: true })
  for (const f of ['a.mp4', 'b.mp4', 'c.mp4']) await writeFile(join(SRC, f), `giả ${f}`)
})
afterAll(async () => {
  await rm(ROOT, { recursive: true, force: true })
})

// ── dự án giả: 3 clip trên track chính (a mở đầu) ──
const asset = (id: string, name: string): Project['assets'][number] => ({ id, kind: 'video', path: join(SRC, name), name, meta: { hasAudio: false, hasVideo: true, duration: 10e6 }, origin: { type: 'local' }, tags: [] })
const vclip = (id: string, assetId: string, start: number, dur: number) => ({ id, type: 'video', assetId, start: start * 1e6, duration: dur * 1e6, enabled: true, sourceIn: 0, speed: 1, volume: 1, muted: true, fit: 'cover', transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 } })
function project(clips: [string, number, number][], extraAssets: string[] = []): Project {
  return {
    schemaVersion: '1',
    id: 'p1',
    name: 'thử',
    createdAt: '',
    updatedAt: '',
    settings: {} as Project['settings'],
    scenes: [],
    assets: [asset('A', 'a.mp4'), asset('B', 'b.mp4'), asset('C', 'c.mp4'), ...extraAssets.map((n) => asset(n.split('.')[0].toUpperCase(), n))],
    tracks: [{ id: 't1', type: 'video', role: 'main', name: 'Hình', muted: false, hidden: false, locked: false, volume: 1, clips: clips.map(([a, s, d], i) => vclip(`k${i}`, a, s, d)) as never }],
    markers: [],
    generation: { runId: 'r', startedAt: '', styleId: 's', styleVersion: 1, providers: {}, warnings: [], stats: {}, brain: { by: 'template' } },
  }
}

describe('học khi sửa — tín hiệu từ một lần sửa', () => {
  const orig = project([['A', 0, 2], ['B', 2, 3], ['C', 5, 3]])
  it('không sửa phần hình → không học gì', () => {
    expect(editSignals(orig, project([['A', 0, 2], ['B', 2, 3], ['C', 5, 3]])).size).toBe(0)
  })
  it('bỏ clip → trừ · chèn clip → cộng · giữ cảnh mở đầu → cộng điểm mở đầu', () => {
    const sig = editSignals(orig, project([['A', 0, 2], ['C', 2, 3], ['D', 5, 3]], ['d.mp4']))
    expect(sig.get(join(SRC, 'b.mp4'))).toEqual({ s: -1, h: 0 })
    expect(sig.get(join(SRC, 'd.mp4'))).toEqual({ s: 1, h: 0 })
    expect(sig.get(join(SRC, 'a.mp4'))).toEqual({ s: 0, h: 0.5 })
    expect(sig.has(join(SRC, 'c.mp4'))).toBe(false)
  })
  it('đổi cảnh mở đầu → clip cũ trừ điểm mở đầu, clip mới cộng', () => {
    const sig = editSignals(orig, project([['B', 0, 2], ['A', 2, 3], ['C', 5, 3]]))
    expect(sig.get(join(SRC, 'a.mp4'))?.h).toBe(-1)
    expect(sig.get(join(SRC, 'b.mp4'))?.h).toBe(1)
  })
  it('lưu lại cùng dự án nhiều lần không cộng dồn; sửa tiếp chỉ tính phần chênh', () => {
    const f = { v: 1 as const, folders: {}, projects: {} }
    const sig1 = editSignals(orig, project([['A', 0, 2], ['C', 2, 3]]))
    applySignals(f, '/p/project.json', sig1)
    applySignals(f, '/p/project.json', sig1)
    applySignals(f, '/p/project.json', sig1)
    const files = (f.folders as Record<string, { files: Record<string, { s: number; h: number }>; edits: number }>)[SRC]
    expect(files.files['b.mp4']).toEqual({ s: -1, h: 0 })
    expect(files.edits).toBe(1)
    // người dùng thêm lại b → điểm b quay về 0 (bị xoá khỏi file)
    applySignals(f, '/p/project.json', editSignals(orig, orig))
    expect(files.files['b.mp4']).toBeUndefined()
    // dự án khác cũng bỏ b → cộng dồn giữa các dự án
    applySignals(f, '/p/project.json', sig1)
    applySignals(f, '/q/project.json', sig1)
    expect(files.files['b.mp4'].s).toBe(-2)
  })
  it('lưu / xuất dự án Mẫu nhanh có bản AI gốc → ghi điểm vào userData, lần dựng sau đọc được', async () => {
    const dir = join(ROOT, 'proj')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'project.ai-original.json'), JSON.stringify(orig))
    const edited = project([['A', 0, 2], ['C', 2, 3]])
    expect(await learnFromProject(join(dir, 'project.json'), edited)).toBeGreaterThan(0)
    expect(await learnFromProject(join(dir, 'project.json'), edited)).toBeGreaterThan(0)
    const prefs = await prefsFor([join(SRC, 'a.mp4'), join(SRC, 'b.mp4'), join(SRC, 'c.mp4')])
    expect(prefs.get(join(SRC, 'b.mp4'))).toEqual({ s: -1, h: 0 })
    expect(prefs.get(join(SRC, 'a.mp4'))).toEqual({ s: 0, h: 0.5 })
    expect(prefs.has(join(SRC, 'c.mp4'))).toBe(false)
    // dự án không phải Mẫu nhanh → không học
    const other = join(ROOT, 'other')
    await mkdir(other, { recursive: true })
    await writeFile(join(other, 'project.ai-original.json'), JSON.stringify({ ...orig, generation: { ...orig.generation, brain: { by: 'claude' } } }))
    expect(await learnFromProject(join(other, 'project.json'), edited)).toBe(0)
  })
})

describe('cache đọc source — lần hai không xem lại', () => {
  // Mắt Thần chỉ có trên Mac; Windows không chạy thẳng được script có shebang
  it.skipIf(process.platform === 'win32')('Mắt Thần: clip đã nhìn lấy từ cache, không chạy lại công cụ native', async () => {
    const bin = join(ROOT, 'fake-vision.mjs')
    const count = join(ROOT, 'vision-calls.txt')
    await writeFile(
      bin,
      `#!/usr/bin/env node
import { appendFileSync } from 'node:fs'
let s = ''
process.stdin.on('data', (d) => (s += d))
process.stdin.on('end', () => {
  const req = JSON.parse(s)
  appendFileSync(${JSON.stringify(count)}, req.items.length + '\\n')
  for (const it of req.items) console.log(JSON.stringify({ id: it.id, ok: true, w: 360, h: 640, frames: (it.times ?? [0]).map((t) => ({ t, faces: [[0.4, 0.2, 0.2, 0.15, 0.9, 0]], humans: [], text: [], labels: [['people', 0.8]], salient: [] })) }))
})
`,
    )
    await chmod(bin, 0o755)
    const clips = ['a', 'b'].map((x) => ({ id: x, path: join(SRC, `${x}.mp4`), kind: 'video' as const, durationSec: 10 }))
    const first = await lookClips(bin, clips)
    expect(first.get('a')?.face).toBe(1)
    const more = await lookClips(bin, [...clips, { id: 'c', path: join(SRC, 'c.mp4'), kind: 'video', durationSec: 10 }])
    expect(more.size).toBe(3)
    // lần 1: 2 clip · lần 2: chỉ clip mới «c»
    expect((await readFile(count, 'utf8')).trim().split('\n')).toEqual(['2', '1'])
  })

  it('catalog: Claude xem clip + lưới khung hình chỉ cho clip chưa có trong cache', async () => {
    const sheets: string[] = []
    const motions: string[] = []
    const fakeMotion = (): MotionAnalysis => ({ step: 0.5, duration: 10, motion: Array(20).fill(3), luma: Array(20).fill(120), sat: Array(20).fill(30), cuts: [], blur: Array(20).fill(5), mode: 'key' })
    const deps = {
      bins: { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe', major: 6, version: '', probeVersion: '' },
      probe: async (p: string) => ({ path: p, kind: 'video' as const, meta: { duration: 10e6, width: 1080, height: 1920, hasAudio: false, hasVideo: true, codec: 'hevc' } }),
      motion: async (p: string) => {
        motions.push(p)
        return fakeMotion()
      },
      motionSheet: async (p: string, _d: number, out: string) => {
        sheets.push(p)
        await writeFile(out, 'jpg giả')
        return { motion: fakeMotion(), grid: { delta: 0.5, frames: 20, cols: 6, rows: 4 } }
      },
      eye: async () => new Map(),
      claude: { apiKey: 'x', model: 'claude-haiku-5-5', meter: new UsageMeter() },
      tmpDir: join(ROOT, 'tmp'),
    }
    calls.claude = 0
    const c1 = await buildCatalog([SRC], deps)
    expect(c1.clips).toHaveLength(3)
    expect(c1.fresh).toBe(3)
    expect(calls.claude).toBe(1)
    expect(sheets).toHaveLength(3)
    expect(c1.verdicts.every((v) => v.keep)).toBe(true)
    expect(c1.clips[0]).toMatchObject({ subject: expect.stringMatching(/^cảnh \d$/), quality: 1, path: join(SRC, 'a.mp4') })
    sheets.length = 0
    const c2 = await buildCatalog([SRC], deps)
    expect(c2.fresh).toBe(0)
    expect(c2.seen).toBe(3)
    expect(calls.claude).toBe(1)
    expect(sheets).toHaveLength(0)
    expect(motions).toHaveLength(3)
  })
})
