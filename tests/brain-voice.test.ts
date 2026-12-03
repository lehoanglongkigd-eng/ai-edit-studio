/**
 * NGUỒN TIẾNG HỖN HỢP: câu host (lần quay host) · câu voice (file thu riêng) · câu chưa ai đọc (giọng AI)
 * · câu host chưa quay (AI đọc thay + đánh dấu). Source thô lẫn clip có người nói chuyện ngoài lề và bài hát.
 */
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Edl } from '@shared/brain/edl'
import type { MediaEntry, MediaIndex, Shot, TakeIndex, TranscriptChunk } from '@shared/brain/media-index'
import { allLines, type ScriptSpec } from '@shared/brain/script-spec'
import { VOICE_AI_MANIFEST } from '@shared/brain/voice-ai'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
import { clipEnd } from '@shared/timeline/ops'
import type { TtsClient } from '../src/main/ai/providers/types'
import { compileEdl } from '../src/main/brain/compile/compile'
import { offlineEdl } from '../src/main/brain/heuristic/offline-brain'
import { reclassifyBySpeech } from '../src/main/brain/index/reclassify'
import { decideRole, folderNameRole } from '../src/main/brain/index/roles'
import { buildTakeIndex, markOffscript } from '../src/main/brain/index/take-index'
import { qaCheck } from '../src/main/brain/qa/qa'
import { swapTakeInEdl } from '../src/main/brain/rebuild'
import { buildReport } from '../src/main/brain/report'
import { buildScriptSpec } from '../src/main/brain/script/spec'
import { readVoiceManifest } from '../src/main/brain/voice/generate'
import { voiceAiStage } from '../src/main/brain/voice/tts-stage'
import { dirRole } from '../src/main/brain/workflow/standard-project'
import { resolveFfmpeg, runFfmpegCapture, type FfmpegBins } from '../src/main/media/ffmpeg'

const SCRIPT = `<table>
<tr><th>Cảnh</th><th>Lời thoại Host</th><th>Voice</th><th>Text trên màn hình</th><th>Hình ảnh/Diễn xuất</th></tr>
<tr><td>1. Mở đầu</td><td>Black Friday đại tiệc sale lớn nhất năm của Magic chính thức đổ bộ!</td><td></td><td>BLACK FRIDAY</td><td>Host nói vào máy</td></tr>
<tr><td>2. Giá</td><td>Máy làm sữa hạt A-100 chỉ còn 900K.</td><td>Lưỡi dao tám cánh xay mịn trong chín mươi giây.</td><td>A-100: 900K</td><td>Cận sản phẩm, zoom SP</td></tr>
<tr><td>3. Voucher</td><td></td><td>Voucher độc quyền chỉ có trên livestream của Magic.</td><td>VOUCHER: 50K; 100K</td><td>Cảnh sản phẩm</td></tr>
<tr><td>4. Kết</td><td>Lưu lịch ngay và vào live săn deal nhé!</td><td></td><td>CTA: Vào live ngay</td><td>Host chỉ vào máy</td></tr>
</table>`

const chunk = (text: string, at: number, flags: TranscriptChunk['flags'] = [], step = 0.32): TranscriptChunk => {
  const ws = text.split(' ').map((t, i) => ({ t, s: +(at + i * step).toFixed(2), e: +(at + i * step + step * 0.8).toFixed(2) }))
  return { in: at, out: ws[ws.length - 1].e, text, words: ws, flags }
}
const shot = (mediaId: string, i: number, a: number, b: number, o: Partial<Shot> = {}): Shot => ({
  id: `${mediaId}#${i}`,
  in: a,
  out: b,
  type: 'other',
  summary: '',
  codes: [],
  quality: { score: 0.75 },
  usable: [[a + 0.1, b - 0.1]],
  faceBand: null,
  people: false,
  source: 'heuristic',
  ...o,
})

function media(): MediaEntry[] {
  return [
    {
      id: 'hostA',
      path: '/w/02_Quay-Host/C001.MP4',
      name: 'C001.MP4',
      kind: 'video',
      role: 'host',
      durationSec: 14,
      width: 1080,
      height: 1920,
      hasAudio: true,
      eyeRole: 'talking',
      faceBox: [0.4, 0.3, 0.2, 0.12],
      codes: [],
      transcript: [chunk('Cảnh một lần một', 0.2, ['slate']), chunk('Black Friday đại tiệc sale lớn nhất năm của Magic chính thức đổ bộ', 2), chunk('Từ từ để mình uống nước', 8.5)],
      shots: [shot('hostA', 0, 0, 14, { type: 'host', people: true, faceBand: 'middle' })],
    },
    {
      id: 'hostB',
      path: '/w/02_Quay-Host/C002.MP4',
      name: 'C002.MP4',
      kind: 'video',
      role: 'host',
      durationSec: 6,
      width: 1080,
      height: 1920,
      hasAudio: true,
      eyeRole: 'talking',
      faceBox: [0.4, 0.3, 0.2, 0.12],
      codes: [],
      transcript: [chunk('Máy làm sữa hạt A100 chỉ còn 900k', 1)],
      shots: [shot('hostB', 0, 0, 6, { type: 'host', people: true, faceBand: 'middle' })],
    },
    // clip quay cảnh người nói chuyện (không phải lời kịch bản) — bị nhận nhầm là host lúc quét
    {
      id: 'talk',
      path: '/w/IMG_0001.MOV',
      name: 'IMG_0001.MOV',
      kind: 'video',
      role: 'host',
      durationSec: 8,
      width: 1080,
      height: 1920,
      hasAudio: true,
      codes: [],
      transcript: [chunk('Hôm nay trời đẹp quá mình đi chơi thôi các bạn ơi', 0.5)],
      shots: [shot('talk', 0, 0, 8, { type: 'lifestyle', people: true })],
    },
    { id: 'voice1', path: '/w/thu-am-01.m4a', name: 'thu-am-01.m4a', kind: 'audio', role: 'voice', durationSec: 4, hasAudio: true, codes: [], transcript: [chunk('Lưỡi dao tám cánh xay mịn trong chín mươi giây', 0.3)] },
    // bài hát có lời — lúc quét bị nghi là voice
    { id: 'song', path: '/w/track07.mp3', name: 'track07.mp3', kind: 'audio', role: 'voice', durationSec: 120, hasAudio: true, codes: [], transcript: [chunk('anh yêu em mãi mãi không bao giờ rời xa', 5)] },
    { id: 'broll1', path: '/w/C010.MP4', name: 'C010.MP4', kind: 'video', role: 'broll', durationSec: 9, width: 2160, height: 3840, hasAudio: false, codes: ['A-100'], shots: [shot('broll1', 0, 0, 9, { type: 'product-closeup', summary: 'cận máy làm sữa hạt', codes: ['A-100'] })] },
    { id: 'broll2', path: '/w/C011.MP4', name: 'C011.MP4', kind: 'video', role: 'broll', durationSec: 12, width: 2160, height: 3840, hasAudio: false, codes: [], shots: [shot('broll2', 0, 0, 6, { type: 'lifestyle' }), shot('broll2', 1, 6, 12, { type: 'hands-demo' })] },
    { id: 'img', path: '/w/A-100.jpg', name: 'A-100.jpg', kind: 'image', role: 'product', width: 2000, height: 2000, hasAudio: false, codes: ['A-100'], shots: [shot('img', 0, 0, 0, { type: 'product-closeup', usable: [], codes: ['A-100'] })] },
    { id: 'music', path: '/w/nhac.mp3', name: 'nhac.mp3', kind: 'audio', role: 'music', durationSec: 60, hasAudio: true, codes: [] },
  ]
}

const style = BUILTIN_STYLES[0]
let bins: FfmpegBins
const roots: string[] = []
beforeAll(async () => {
  bins = await resolveFfmpeg()
})
afterAll(async () => {
  for (const r of roots) await rm(r, { recursive: true, force: true })
})

/** TTS giả: 0.3 s im lặng + 1.6 s tiếng (wav) */
function fakeTts(calls: string[]): TtsClient {
  return {
    id: 'fake-tts:test',
    voice: 'Linh',
    async synthesize(text, base) {
      calls.push(text)
      const out = `${base}.wav`
      await runFfmpegCapture(bins, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=1.6:sample_rate=16000', '-af', 'adelay=300,apad=pad_dur=0.2', '-y', out])
      return { path: out }
    },
  }
}

interface Setup {
  spec: ScriptSpec
  index: MediaIndex
  takes: TakeIndex
}
async function setup(): Promise<Setup> {
  const spec = await buildScriptSpec({ text: SCRIPT })
  const index: MediaIndex = { v: 1, media: media(), ignored: [], hash: 'w' }
  const speakers = index.media.filter((m) => (m.role === 'host' || m.role === 'voice') && m.transcript?.length)
  const ti = buildTakeIndex(allLines(spec), speakers)
  markOffscript(speakers, ti.offscript)
  return { spec, index, takes: ti.index }
}

describe('vai trò voice', () => {
  it('thư mục / tên file / tiếng nói → voice; nhạc vẫn là nhạc', () => {
    expect(folderNameRole('03_Voice')).toBe('voice')
    expect(folderNameRole('Thu âm')).toBe('voice')
    expect(dirRole('03_Voice')).toBe('voice')
    expect(decideRole({ name: 'a.m4a', kind: 'audio', relDir: '03_Voice', hasAudio: true }).role).toBe('voice')
    expect(decideRole({ name: 'IMG_1.MOV', kind: 'video', relDir: '03_Voice', hasAudio: true }).role).toBe('voice')
    expect(decideRole({ name: 'voice-canh3.m4a', kind: 'audio', relDir: '', hasAudio: true, durationSec: 30 }).role).toBe('voice')
    expect(decideRole({ name: 'rec01.m4a', kind: 'audio', relDir: '', hasAudio: true, durationSec: 6, speechRatio: 0.8 }).role).toBe('voice')
    expect(decideRole({ name: 'nhac-beat.mp3', kind: 'audio', relDir: '', hasAudio: true, durationSec: 90, speechRatio: 0.8 }).role).toBe('music')
    expect(decideRole({ name: 'ting.wav', kind: 'audio', relDir: '', hasAudio: true, durationSec: 1, speechRatio: 0 }).role).toBe('sfx')
  })
})

describe('mỗi câu tự tìm nguồn tiếng', () => {
  it('đọc cách nói từ kịch bản; câu voice lấy file voice, câu host lấy lần quay host', async () => {
    const { spec, takes } = await setup()
    expect(allLines(spec).map((l) => [l.id, l.delivery])).toEqual([
      ['s1.l1', 'host'],
      ['s2.l1', 'host'],
      ['s2.l2', 'vo'],
      ['s3.l1', 'vo'],
      ['s4.l1', 'host'],
    ])
    expect(takes.lines['s1.l1'][0]).toMatchObject({ mediaId: 'hostA', kind: 'host' })
    expect(takes.lines['s2.l1'][0]).toMatchObject({ mediaId: 'hostB', kind: 'host' })
    expect(takes.lines['s2.l2'][0]).toMatchObject({ mediaId: 'voice1', kind: 'voice' })
    expect(takes.lines['s3.l1']).toEqual([])
    expect(takes.lines['s4.l1']).toEqual([])
  })

  it('clip có người nói ngoài lề → B-roll; bài hát không khớp → nhạc; file voice khớp giữ nguyên', async () => {
    const { index, takes } = await setup()
    const rc = reclassifyBySpeech(index, takes, '/w')
    expect(rc.toBroll).toEqual(['talk'])
    expect(rc.toMusic).toEqual(['song'])
    const by = new Map(index.media.map((m) => [m.id, m]))
    expect(by.get('talk')!.role).toBe('broll')
    expect(by.get('song')!.role).toBe('music')
    expect(by.get('voice1')!.role).toBe('voice')
    expect(by.get('hostA')!.role).toBe('host')
  })

  it('file voice trong thư mục voice không khớp câu nào → giữ, chỉ cảnh báo', async () => {
    const { index, takes } = await setup()
    index.media.find((m) => m.id === 'song')!.path = '/w/03_Voice/track07.mp3'
    const rc = reclassifyBySpeech(index, takes, '/w')
    expect(rc.unusedVoice).toEqual(['song'])
    expect(rc.toMusic).toEqual([])
  })

  it('kịch bản không khớp gì → không đoán bừa', async () => {
    const { index } = await setup()
    const rc = reclassifyBySpeech(index, { lines: {} }, '/w')
    expect(rc).toEqual({ toBroll: [], toMusic: [], unusedVoice: [] })
  })
})

describe('bước Voice AI', () => {
  it('câu chưa có tiếng → AI đọc (đánh dấu câu host), lần sau dùng lại theo chữ', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nsv-voice-'))
    roots.push(dir)
    const { spec, index, takes } = await setup()
    const before = JSON.parse(JSON.stringify(takes)) as TakeIndex
    const calls: string[] = []
    const sceneOf = (id: string): string | undefined => spec.scenes.find((s) => s.lines.some((l) => l.id === id))?.label
    const vs = await voiceAiStage({ lines: allLines(spec), sceneOf, index, takes, dir, tts: fakeTts(calls), bins })
    expect(vs).toMatchObject({ missing: 2, created: 2, reused: 0, aiForHost: ['s4.l1'], still: [] })
    expect(calls).toEqual(['Voucher độc quyền chỉ có trên livestream của Magic.', 'Lưu lịch ngay và vào live săn deal nhé!'])
    const c3 = takes.lines['s3.l1'][0]
    expect(c3).toMatchObject({ kind: 'voice', score: 1 })
    expect(c3.flags).toContain('tts')
    expect(takes.lines['s4.l1'][0].flags).toEqual(expect.arrayContaining(['tts', 'voice-for-host', 'ai-for-host']))
    const m3 = index.media.find((m) => m.id === c3.mediaId)!
    expect(m3).toMatchObject({ role: 'voice', kind: 'audio', tts: { engine: 'fake-tts', voice: 'Linh' } })
    // bỏ im lặng đầu file: lời bắt đầu ~0.3 s
    expect(c3.in).toBeGreaterThan(0.15)
    expect(c3.in).toBeLessThan(0.4)
    expect(m3.transcript![0].words.map((w) => w.t).join(' ')).toBe('Voucher độc quyền chỉ có trên livestream của Magic.')
    expect(existsSync(join(dir, VOICE_AI_MANIFEST))).toBe(true)
    expect((await readVoiceManifest(dir)).items).toHaveLength(2)

    // lần dựng sau (chưa cấu hình TTS cũng được): dùng lại đúng câu đã tạo, không gọi TTS
    const index2: MediaIndex = { v: 1, media: media(), ignored: [], hash: 'w' }
    const vs2 = await voiceAiStage({ lines: allLines(spec), sceneOf, index: index2, takes: before, dir, tts: null, bins })
    expect(vs2).toMatchObject({ created: 0, reused: 2, still: [] })
    expect(before.lines['s3.l1'][0].mediaId).toBe(c3.mediaId)
  })

  it('không có giọng AI và chưa tạo trước → câu vẫn trống, báo rõ', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nsv-voice-'))
    roots.push(dir)
    const { spec, index, takes } = await setup()
    const vs = await voiceAiStage({ lines: allLines(spec), sceneOf: () => undefined, index, takes, dir, tts: null, bins })
    expect(vs).toMatchObject({ missing: 2, created: 0, reused: 0, still: ['s3.l1', 's4.l1'] })
  })
})

describe('dựng video với nguồn tiếng hỗn hợp', () => {
  let world: Setup & { edl: Edl }
  beforeAll(async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nsv-voice-'))
    roots.push(dir)
    const s = await setup()
    reclassifyBySpeech(s.index, s.takes, '/w')
    await voiceAiStage({ lines: allLines(s.spec), sceneOf: () => undefined, index: s.index, takes: s.takes, dir, tts: fakeTts([]), bins })
    world = { ...s, edl: offlineEdl({ spec: s.spec, index: s.index, takes: s.takes, style, aspect: '9:16' }) }
  })
  const compile = (e: Edl) => compileEdl({ edl: e, spec: world.spec, index: world.index, style, runId: 't', projectName: 'Thử' })

  it('bộ não offline: câu host → A-roll, câu voice / AI → vo + B-roll phủ đủ', () => {
    const sc = new Map(world.edl.scenes.map((s) => [s.sceneId, s]))
    expect(sc.get('s1')!.aroll.map((a) => a.src.mediaId)).toEqual(['hostA'])
    expect(sc.get('s1')!.vo).toEqual([])
    expect(sc.get('s2')!.aroll.map((a) => a.lineIds)).toEqual([['s2.l1']])
    expect(sc.get('s2')!.vo.map((v) => [v.lineIds, v.src.mediaId])).toEqual([[['s2.l2'], 'voice1']])
    expect(sc.get('s2')!.status).toBe('ok')
    expect(sc.get('s3')!.vo.map((v) => v.lineIds)).toEqual([['s3.l1']])
    expect(sc.get('s3')!.status).toBe('ok')
    expect(sc.get('s4')!.aroll).toEqual([])
    expect(sc.get('s4')!.vo.map((v) => v.lineIds)).toEqual([['s4.l1']])
    expect(sc.get('s4')!.status).toBe('partial')
    expect(sc.get('s4')!.why).toMatch(/AI đọc thay/)
    for (const s of world.edl.scenes)
      for (const v of s.vo) {
        const cover = s.broll.filter((b) => b.anchor.at === 'line' && b.anchor.lineId === v.lineIds[0]).reduce((n, b) => n + b.dur, 0)
        expect(cover).toBeGreaterThanOrEqual(v.src.out - v.src.in - 0.3)
      }
    // không dùng clip người nói / ảnh người để phủ voice
    const ids = world.edl.scenes.flatMap((s) => s.broll.map((b) => b.src.mediaId))
    expect(ids).not.toContain('hostA')
    expect(ids).not.toContain('hostB')
  })

  it('trình dựng: track Voice, xếp đúng thứ tự câu, hình phủ kín, phụ đề đủ mọi câu, đánh dấu AI đọc thay', () => {
    const r = compile(world.edl)
    const p = r.project
    const voice = p.tracks.find((t) => t.role === 'voice')!
    expect(voice.clips).toHaveLength(3)
    // cảnh 2: host nói trước, voice sau
    const a2 = r.aroll.find((x) => x.sceneId === 's2')!
    const v2 = r.vo.find((x) => x.sceneId === 's2')!
    expect(a2.end).toBeLessThanOrEqual(v2.start)
    // mọi câu đều có khung thời gian (phụ đề / neo chữ)
    expect(new Set(r.lines.map((l) => l.lineId))).toEqual(new Set(['s1.l1', 's2.l1', 's2.l2', 's3.l1', 's4.l1']))
    const subs = p.tracks.find((t) => t.role === 'subtitle')!.clips
    for (const l of r.lines) expect(subs.some((c) => c.start >= l.start - 1000 && c.start < l.end)).toBe(true)
    // đoạn voice: track chính kín hình, không phải hình host nói
    const main = p.tracks.find((t) => t.role === 'main')!.clips
    const hostAssets = new Set(p.assets.filter((a) => a.tags.includes('host')).map((a) => a.id))
    for (const v of r.vo) {
      let t = v.start
      for (const c of main.filter((c) => clipEnd(c) > v.start && c.start < v.end).sort((x, y) => x.start - y.start)) {
        expect(c.start).toBeLessThanOrEqual(t + 100_000)
        expect(c.type === 'video' || c.type === 'image').toBe(true)
        if (c.type === 'video' || c.type === 'image') expect(hostAssets.has(c.assetId)).toBe(false)
        t = Math.max(t, clipEnd(c))
      }
      expect(t).toBeGreaterThanOrEqual(v.end - 100_000)
    }
    // tiếng voice gắn thẻ 'voice' → nhạc tự hạ
    const vAssets = new Set(voice.clips.map((c) => (c.type === 'audio' ? c.assetId : '')))
    for (const a of p.assets.filter((x) => vAssets.has(x.id))) expect(a.tags).toContain('voice')
    expect(p.markers.some((m) => /AI đọc thay host/.test(m.label))).toBe(true)
    const qa = qaCheck({ edl: world.edl, spec: world.spec, index: world.index, takes: world.takes, compiled: r })
    expect(qa.filter((q) => q.severity === 'block')).toEqual([])
    expect(qa.some((q) => q.code === 'ai-read-host' && q.sceneId === 's4')).toBe(true)
  })

  it('đoạn voice thiếu B-roll → trình dựng mượn B-roll khác; không có hình nào → báo chặn', () => {
    const e = JSON.parse(JSON.stringify(world.edl)) as Edl
    e.scenes.find((s) => s.sceneId === 's3')!.broll = []
    const r = compile(e)
    expect(r.problems.filter((q) => q.code === 'vo-uncovered')).toEqual([])
    const bare = JSON.parse(JSON.stringify(world.edl)) as Edl
    for (const s of bare.scenes) s.broll = []
    expect(compile(bare).problems.some((q) => q.code === 'vo-uncovered' && q.severity === 'block')).toBe(true)
  })

  it('A-roll trỏ vào file âm thanh → báo chặn (phải là voice-over)', () => {
    const e = JSON.parse(JSON.stringify(world.edl)) as Edl
    const s2 = e.scenes.find((s) => s.sceneId === 's2')!
    s2.aroll.push({ id: 's2.a9', lineIds: ['s2.l2'], src: s2.vo[0].src })
    s2.vo = []
    expect(compile(e).problems.some((q) => q.code === 'aroll-no-picture')).toBe(true)
  })

  it('báo cáo ghi nguồn tiếng từng câu; đổi lần quay giữ phần voice của cảnh', async () => {
    const r = compile(world.edl)
    const qa = qaCheck({ edl: world.edl, spec: world.spec, index: world.index, takes: world.takes, compiled: r })
    const rep = buildReport({ edl: world.edl, spec: world.spec, index: world.index, takes: world.takes, compiled: r, qa, summary: 'x', costUsd: 0, startedAt: new Date(), timings: {}, warnings: [], ignored: [] })
    const via = Object.fromEntries(rep.scenes.flatMap((s) => s.lines.map((l) => [l.lineId, l.via])))
    expect(via).toEqual({ 's1.l1': 'host', 's2.l1': 'host', 's2.l2': 'voice', 's3.l1': 'ai', 's4.l1': 'ai' })
    const l22 = rep.scenes.find((s) => s.sceneId === 's2')!.lines.find((l) => l.lineId === 's2.l2')!
    expect(l22.takes[0]).toMatchObject({ kind: 'voice', chosen: true })
    const swapped = swapTakeInEdl({ edl: world.edl, spec: world.spec, index: world.index, takes: world.takes }, 's2', 's2.l1', world.takes.lines['s2.l1'][0].takeId)
    const s2 = swapped.scenes.find((s) => s.sceneId === 's2')!
    expect(s2.aroll.map((a) => a.lineIds)).toEqual([['s2.l1']])
    expect(s2.vo.map((v) => [v.lineIds, v.src.mediaId])).toEqual([[['s2.l2'], 'voice1']])
    expect(s2.status).toBe('ok')
    // edl.json cũ (chưa có vo) vẫn đọc được
    const old = JSON.parse(JSON.stringify(world.edl)) as { scenes: Record<string, unknown>[] }
    for (const s of old.scenes) delete s.vo
    const { EdlSchema } = await import('@shared/brain/edl')
    expect(EdlSchema.parse(old).scenes.every((s) => Array.isArray(s.vo))).toBe(true)
    expect(JSON.parse(await readFile(join(roots[0], VOICE_AI_MANIFEST), 'utf8')).v).toBe(1)
  })
})

describe('danh sách giọng máy (macOS `say -v ?`)', () => {
  it('nhận cả tên kèm ngôn ngữ của máy tiếng Việt (chỉ cách 1 dấu cách), bỏ phần ngôn ngữ, bỏ trùng', async () => {
    const { parseSayVoices } = await import('../src/main/ai/providers/speech')
    const out = [
      'Daniel              en_GB    # Hello! My name is Daniel.',
      'Linh (Tiếng Việt (Việt Nam)) vi_VN    # Xin chào! Tên tôi là Linh.',
      'Linh (Tiếng Việt (Việt Nam)) vi_VN    # Xin chào! Tên tôi là Linh.',
      'Eddy (Tiếng Anh (Mỹ)) en_US    # Hello! My name is Eddy.',
      'Eddy (Tiếng Đức (Đức)) de_DE    # Hallo! Ich heiße Eddy.',
      'Ava (Premium)       en_US    # Hello! My name is Ava.',
      '',
    ].join('\n')
    expect(parseSayVoices(out)).toEqual([
      { name: 'Daniel', lang: 'en_GB' },
      { name: 'Linh', lang: 'vi_VN' },
      { name: 'Eddy', lang: 'en_US' },
      { name: 'Eddy', lang: 'de_DE' },
      { name: 'Ava (Premium)', lang: 'en_US' },
    ])
  })
})
