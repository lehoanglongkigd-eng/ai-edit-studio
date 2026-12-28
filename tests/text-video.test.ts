/** (0.17) video chỉ có nhạc và chữ, và bộ chọn tiếng động */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { MediaEntry } from '@shared/brain/media-index'
import { ENDS_AT_ANCHOR, isSoundFx, PASSES_ANCHOR, SOUND_FX, soundKey } from '@shared/brain/edl'
import { musicAlone } from '@shared/music-mood'
import type { Asset, AudioClip, TextClip } from '@shared/schema/project'
import { sfxDef } from '@shared/sfx'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
import { TemplateJobSchema, type PointsParams, type PointsParamsInput } from '@shared/templates/job'
import { placeSounds, sfxAmount, type SoundSpot } from '@shared/templates/sfx-plan'
import { linesIn, lineSec, LINES_MAX, textSec, textSpans, textTiming, tooLong, wordsFor } from '@shared/templates/text-form'
import { clipEnd, projectDuration } from '@shared/timeline/ops'
import { UsageMeter } from '../src/main/brain/claude/client'
import { compileEdl } from '../src/main/brain/compile/compile'
import { qaCheck } from '../src/main/brain/qa/qa'
import { nearSfx, SFX_NAMES } from '../src/main/capcut/library'
import { evenOut, shapeOf } from '../src/main/media/sound-shape'
import type { ClipInfo } from '../src/main/templates/grid'
import { linesPrompt } from '../src/main/templates/points/lines'
import { writePoints, writeScripts } from '../src/main/templates/points/script'
import { supplyPoints } from '../src/main/templates/points/supply'
import { planText, textLines, type TextPlanInput } from '../src/main/templates/points/text'

const reply = vi.hoisted(() => ({ value: null as unknown, next: [] as unknown[], prompts: [] as string[] }))
vi.mock('../src/main/brain/claude/client', async (orig) => ({
  ...(await orig<typeof import('../src/main/brain/claude/client')>()),
  claudeClient: () => ({
    messages: {
      parse: async (q: { messages: { content: string }[] }) => {
        reply.prompts.push(q.messages[0].content)
        return { model: 'claude-test', usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: 'end_turn', parsed_output: reply.next.length ? reply.next.shift() : reply.value }
      },
    },
  }),
}))
const dir = mkdtempSync(join(tmpdir(), 'nsv-chu-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const LINES = ['Sáng nào tóc cũng xẹp lép', 'Mình thử uốn đuôi trước khi đi làm', 'Kẹp từng lọn nhỏ thôi', 'Để nguội rồi mới chải', 'Tóc phồng tới tận chiều']
const beats = Array.from({ length: 200 }, (_, i) => i * 0.5)
const downbeats = beats.filter((_, i) => i % 4 === 0)

describe('mốc từng câu chữ', () => {
  it('câu nào cũng đủ lâu để đọc, câu dài đứng lâu hơn, đổi câu đúng phách', () => {
    const { spans, total } = textSpans(LINES, { beats, downbeats })
    expect(spans).toHaveLength(5)
    expect(spans[0].start).toBe(0)
    spans.forEach((s, i) => {
      expect(s.end - s.start).toBeGreaterThanOrEqual(lineSec(LINES[i]) * 0.8 - 0.01)
      if (i) expect(s.start).toBe(spans[i - 1].end)
    })
    for (const s of spans.slice(1)) expect(Math.abs(s.start * 2 - Math.round(s.start * 2))).toBeLessThan(0.001)
    expect(spans[4].end).toBe(total)
    expect(lineSec('Kẹp từng lọn')).toBeLessThan(lineSec('Mình thử uốn đuôi trước khi đi làm mỗi sáng'))
  })
  it('đặt bao nhiêu giây thì co giãn cho gần, nhưng không ép tới mức đọc không kịp', () => {
    const usual = textSpans(LINES).total
    expect(textSpans(LINES, { sec: usual + 4 }).total).toBeCloseTo(usual + 4, 0)
    expect(textSpans(LINES, { sec: 5 }).total).toBeGreaterThan(usual * 0.8)
    expect(textSpans(LINES, { sec: 300 }).total).toBeLessThan(usual * 1.7)
  })
  it('số câu viết cho số giây đã đặt thì dựng ra đúng chừng ấy giây', () => {
    for (const sec of [15, 20, 30, 40]) {
      const n = linesIn(sec)
      const total = textSec({ hook: 'a b c d e f g', points: Array.from({ length: n }, () => ({ title: 'a b c d e f g' })), ending: 'a b c d e f g' })
      if (n < LINES_MAX) expect(Math.abs(total - sec)).toBeLessThanOrEqual(2)
      // cả bài chừng ấy chữ thì mỗi câu vẫn ngắn, liếc là đọc xong
      expect(wordsFor(sec) / (n + 2)).toBeGreaterThanOrEqual(5)
      expect(wordsFor(sec) / (n + 2)).toBeLessThanOrEqual(8)
    }
  })
  it('(0.17.1) bài thật từng ra 26 giây khi đặt 20 thì bị coi là dài quá; bài vừa thì không', () => {
    const real = { hook: 'Lại thêm một vụ nổ bình ga', points: ['Lửa bùng lên giữa phố chỉ trong tích tắc', 'Nhà sập, xe hư, người bị thương', 'Bếp ga hở van là nguy cơ ngay trong bếp', 'Bếp từ không dùng ga, không có lửa trần', 'Đặt nồi, bấm nút là nấu được ngay', 'Nhược điểm là cần nồi đáy nhiễm từ'].map((title) => ({ title })), ending: 'Đổi sang bếp từ Magic cho cả nhà yên tâm' }
    expect(textSpans([real.hook, ...real.points.map((x) => x.title), real.ending], { sec: 20 }).total).toBeGreaterThan(24)
    expect([tooLong(real, 20), tooLong(real, 30)]).toEqual([true, false])
  })
})

describe('chọn tiếng động', () => {
  const eight: SoundSpot[] = [{ t: 0, role: 'open' }, ...Array.from({ length: 8 }, (_, i): SoundSpot[] => [{ t: 3 + i * 4, role: 'turn' }, { t: 3.15 + i * 4, role: 'mark' }]).flat(), { t: 36, role: 'end' }]
  const kinds = (o: Partial<Parameters<typeof placeSounds>[1]> = {}): string[] => placeSounds(eight, { seed: 3, tone: 'soft', amount: 'normal', ...o }).map((x) => x.kind)

  it('tám ý không còn cùng một cặp tiếng: nhiều loại, hai tiếng gần nhau không trùng', () => {
    for (const tone of ['soft', 'bright', 'tense'] as const) {
      const got = kinds({ tone })
      expect(new Set(got).size, got.join()).toBeGreaterThanOrEqual(8)
      got.slice(1).forEach((k, i) => expect(k).not.toBe(got[i]))
    }
  })
  it('mỗi video một bộ tiếng khác; dựng lại cùng video thì y như cũ', () => {
    expect(kinds()).toEqual(kinds())
    const five = [1, 2, 3, 4, 5].map((n) => kinds({ seed: 1 + n * 7919 }).join())
    expect(new Set(five).size).toBe(5)
  })
  it('chuyện căng không có tiếng chuông, tiếng nảy; làm đẹp không có tiếng đập mạnh', () => {
    for (let seed = 1; seed < 30; seed++) {
      for (const k of kinds({ tone: 'tense', seed })) expect(['ding', 'pop', 'sparkle', 'tada', 'bubble', 'success']).not.toContain(k)
      for (const k of kinds({ tone: 'soft', seed })) expect(['boom', 'cine-hit', 'punch', 'bass-drop', 'alarm', 'glitch']).not.toContain(k)
    }
  })
  it('chữ có nghĩa thì tiếng theo nghĩa; nói giá là tiếng tiền', () => {
    const got = placeSounds([{ t: 0, role: 'open' }, { t: 4, role: 'mark', text: 'Giá chỉ 299k' }], { seed: 1, tone: 'soft', amount: 'less' })
    expect(got.map((x) => x.kind)).toContain('cash')
  })
  it('tắt thì không tiếng nào, ít thì ít hơn, nhiều thì nhiều hơn', () => {
    expect(kinds({ amount: 'off' })).toEqual([])
    expect(kinds({ amount: 'less' }).length).toBeLessThan(kinds().length)
    expect(kinds().length).toBeLessThan(kinds({ amount: 'more' }).length)
    expect([sfxAmount(undefined), sfxAmount('auto', 'many'), sfxAmount('auto', 'none'), sfxAmount('off', 'many'), sfxAmount('auto', 'many', 'less'), sfxAmount('more', 'none', 'less')]).toEqual(['normal', 'more', 'less', 'off', 'less', 'more'])
  })
  it('kho CapCut có mấy bài cùng loại thì xoay vòng; máy không có bài nào thì vẫn còn tiếng của app', () => {
    for (const k of SOUND_FX) expect(sfxDef(k), k).toBeDefined()
    const has = SFX_NAMES.pop.slice(0, 3).map((name) => ({ name, path: `/${name}` }) as never)
    expect(new Set([0, 1, 2, 3].map((n) => nearSfx(has, 'pop', n)?.name)).size).toBe(3)
    expect(nearSfx([], 'pop', 5)).toBeNull()
    expect(soundKey({ kind: 'ding' })).toBe('ding')
    expect(soundKey({ kind: 'ding', pick: 4 })).toBe('ding#4')
  })
})

describe('đo tiếng để đặt đúng chỗ và đều tay', () => {
  const rate = 24_000
  const tone = (quiet: number, loud: number, amp: number): Int16Array => {
    const out = new Int16Array(Math.round((quiet + loud) * rate))
    for (let i = Math.round(quiet * rate); i < out.length; i++) out[i] = Math.sin(i / 6) * amp * 32767
    return out
  }
  it('bài thu có khoảng lặng đầu thì biết tiếng bắt đầu từ đâu', () => {
    const s = shapeOf(tone(0.32, 0.4, 0.5), rate)!
    expect(s.onset).toBeCloseTo(0.32, 1)
    expect(s.top).toBeCloseTo(0.5, 1)
    expect(shapeOf(tone(1, 0, 0), rate)).toBeNull()
  })
  it('bài nhỏ được nâng, bài to được hạ, không quá tay', () => {
    const [low, high] = [shapeOf(tone(0, 0.5, 0.01), rate)!, shapeOf(tone(0, 0.5, 0.9), rate)!]
    expect(evenOut(low, -8)).toBe(6)
    expect(evenOut(high, -8)).toBeLessThan(1)
    expect(evenOut(high, -8)).toBeGreaterThanOrEqual(0.4)
  })
})

// ───────── từ câu chữ tới bản dựng ─────────

const clip = (id: string, order: number, durationSec = 9): ClipInfo => ({ id, name: `${id}.mp4`, kind: 'video', durationSec, order, subject: id, highlights: [{ from: 1, to: 4, what: id, importance: 3, kind: 'detail' }], motion: null })
const entry = (c: ClipInfo): MediaEntry => ({ id: c.id, path: `/src/${c.name}`, name: c.name, kind: 'video', role: 'broll', durationSec: c.durationSec, width: 1080, height: 1920, hasAudio: false, codes: [] })
const CLIPS = ['uốn đuôi', 'kẹp tóc', 'chải tóc', 'tóc phồng', 'soi gương', 'máy uốn'].map((x, i) => clip(x, i))
const song: MediaEntry = { id: 'nhac', path: '/m/nhac.mp3', name: 'nhac.mp3', kind: 'audio', role: 'music', durationSec: 90, hasAudio: true, codes: [] }
const params = (o: Partial<PointsParamsInput> = {}): PointsParams =>
  TemplateJobSchema.parse({ sourceFolders: ['/src'], template: { id: 'beauty', params: { topic: 'Tóc phồng tự nhiên', form: 'text', ...o } } }).template.params as PointsParams

const plan = (o: Partial<TextPlanInput> = {}) => {
  const lines = { hook: LINES[0], points: LINES.slice(1, 4).map((title, i) => ({ ...(i === 1 ? { label: 'Bước 2' } : {}), title, clipIds: [CLIPS[i].id] })), ending: LINES[4], ...o }
  const timing = textTiming([lines.hook, ...lines.points.map((x) => x.title), ...(lines.ending ? [lines.ending] : [])], { beats, downbeats })
  return planText({
    job: TemplateJobSchema.parse({ sourceFolders: ['/src'], template: { id: 'beauty', params: { topic: 'Tóc', form: 'text' } } }),
    jobId: 'job_thu', variant: 1, seed: 5, kind: 'beauty', mood: 'happy', clips: CLIPS, media: CLIPS.map(entry), used: new Map(), hookUsed: new Set(), beats, timing, color: 'auto',
    music: { entry: song, window: { segments: [{ in: 10, out: 10 + timing.total }], fadeInSec: 0.1, fadeOutSec: 1, endsNaturally: false } as never },
    ...lines,
  })
}
const compiled = (p: ReturnType<typeof plan>, sfx?: Map<string, Asset>, sfxShape?: never) => compileEdl({ edl: p.edl, spec: p.spec, index: p.index, style: BUILTIN_STYLES[0], runId: 't', projectName: 'Tóc', ...(sfx ? { sfx } : {}), ...(sfxShape ? { sfxShape } : {}) })

describe('dựng video chỉ có nhạc và chữ', () => {
  it('không có giọng, không phụ đề; mỗi câu một chữ, đứng nguyên một chỗ, nối nhau tới hết video', () => {
    const p = plan()
    const r = compiled(p)
    expect(p.edl.scenes.map((s) => [s.vo.length, s.aroll.length, s.subtitles])).toEqual([[0, 0, false], [0, 0, false]])
    expect(r.project.tracks.some((t) => t.role === 'voice' && t.clips.length)).toBe(false)
    const titles = (r.project.tracks.filter((t) => t.role === 'title').flatMap((t) => t.clips) as TextClip[]).filter((c) => c.kind === 'title').sort((a, b) => a.start - b.start)
    expect(titles.map((c) => c.text.replace(/\n/g, ' '))).toEqual(LINES)
    // chữ không nhảy chỗ (câu có nhãn thì cả cụm vẫn quanh tâm đó)
    for (const c of titles) expect(Math.abs(c.transform.y - 0.76)).toBeLessThan(0.03)
    titles.slice(1).forEach((c, i) => expect(c.start).toBeGreaterThanOrEqual(clipEnd(titles[i])))
    const end = projectDuration(r.project)
    expect((end - clipEnd(titles[4])) / 1e6).toBeLessThan(0.3)
    expect(end / 1e6).toBeCloseTo(textTiming(LINES, { beats, downbeats }).total, 1)
  })
  it('hình kín từ đầu tới cuối, câu nào có clip riêng thì lấy đúng clip đó, bản dựng không có lỗi chặn', () => {
    const p = plan()
    const r = compiled(p)
    const shots = r.project.tracks.find((t) => t.role === 'main')!.clips.sort((a, b) => a.start - b.start)
    shots.slice(1).forEach((c, i) => expect(Math.abs(c.start - clipEnd(shots[i]))).toBeLessThan(5000))
    const third = p.edl.scenes[1].graphics[1]
    const from = third.anchor.at === 'scene' ? third.anchor.offset : 0
    const at = p.edl.scenes[1].broll.filter((b) => b.anchor.at === 'scene' && b.anchor.offset >= from - 0.01 && b.anchor.offset < from + third.dur!)
    expect(at.every((b) => b.src.mediaId === 'kẹp tóc')).toBe(true)
    expect(qaCheck({ edl: p.edl, spec: p.spec, index: p.index, takes: p.takes, compiled: r }).filter((x) => x.severity === 'block')).toEqual([])
    expect(r.problems.filter((x) => x.severity === 'block')).toEqual([])
  })
  it('ít clip hơn số giây thì vẫn kín hình, dùng lại cảnh chứ không để đen', () => {
    const one = [clip('uốn đuôi', 0, 3)]
    const r = compiled(plan({ clips: one, media: one.map(entry) }))
    expect(r.problems.filter((x) => x.severity === 'block')).toEqual([])
  })
  it('nhạc là tiếng chính: không tự hạ, bài to thì vặn xuống mức thường, bài nhỏ để nguyên', () => {
    expect(plan().edl.music).toMatchObject({ duck: false, volume: 0.7 })
    expect(plan({ musicLufs: -8 }).edl.music!.volume).toBeCloseTo(0.5, 1)
    expect([musicAlone(-20), musicAlone(-14), musicAlone()]).toEqual([1, 1, 0.7])
    const music = compiled(plan({ musicLufs: -8 })).project.tracks.find((t) => t.role === 'music')!.clips[0] as AudioClip
    expect(music.volume).toBeCloseTo(0.5, 1)
  })
  it('hộp chữ: câu mở đầu hộp lớn có nhãn, các câu sau hộp nhỏ cùng tông nhẹ của làm đẹp', () => {
    const [a, b] = plan({ boxed: { kicker: 'THỬ LIỀN' } }).edl.scenes
    expect(a.graphics[0].graphic).toEqual({ kind: 'newsbox', tone: 'soft', kicker: 'THỬ LIỀN', headline: LINES[0] })
    expect(b.graphics.map((g) => g.graphic)).toMatchObject(LINES.slice(1).map((headline) => ({ kind: 'newsbox', compact: true, tone: 'soft', headline })))
    expect(b.graphics[1].graphic).toMatchObject({ kicker: 'Bước 2' })
  })
  it('tiếng động: có, nhiều loại, rơi đúng lúc đổi câu; tắt thì không còn tiếng nào', () => {
    const p = plan()
    const fx = p.edl.scenes.flatMap((s) => s.fx)
    expect(fx.length).toBeGreaterThanOrEqual(5)
    expect(new Set(fx.map((f) => f.kind)).size).toBeGreaterThanOrEqual(5)
    expect(plan({ sounds: 'off' }).edl.scenes.flatMap((s) => s.fx).filter((f) => isSoundFx(f.kind))).toEqual([])
    // bài thu lặng 0,3 giây đầu: app kéo lên trước để tiếng vang đúng chỗ
    const file = (k: string): Asset => ({ id: `s_${k}`, path: `/sfx/${k}.mp3`, name: k, kind: 'audio', meta: { duration: 900_000, hasAudio: true } }) as unknown as Asset
    const hits = fx.filter((f) => isSoundFx(f.kind) && !ENDS_AT_ANCHOR.includes(f.kind) && !PASSES_ANCHOR.includes(f.kind))
    const map = new Map(fx.map((f) => [soundKey(f), file(soundKey(f))]))
    const shapes = new Map([...map.values()].map((a) => [a.path, { onset: 0.3, peak: 0.4, db: -8, top: 0.5 }]))
    const r = compileEdl({ edl: p.edl, spec: p.spec, index: p.index, style: BUILTIN_STYLES[0], runId: 't', projectName: 'Tóc', sfx: map, sfxShape: shapes })
    const placed = r.project.tracks.find((t) => t.role === 'sfx')!.clips as AudioClip[]
    const body = textTiming(LINES, { beats, downbeats }).body.start
    for (const f of hits.filter((x) => p.edl.scenes[1].fx.includes(x) && x.anchor.at === 'scene' && x.anchor.offset > 0)) {
      const c = placed.find((x) => x.assetId === `s_${soundKey(f)}` && Math.abs(x.start / 1e6 + 0.3 - (body + (f.anchor as { offset: number }).offset)) < 0.03)
      expect(c, soundKey(f)).toBeDefined()
    }
  })
  it('thư mục trống: chữ trên thẻ nằm giữa thẻ', async () => {
    const s = await supplyPoints('beauty', 'card', LINES.slice(1, 4).map((title) => ({ title, say: title, clipIds: [] })), false, '9:16', { dataDir: dir, stylePrompt: '', probe: async () => { throw new Error('không gọi') } })
    const p = plan({ clips: s.clips, media: s.media, points: s.points.map((x) => ({ title: x.title, clipIds: x.clipIds })) })
    expect(p.edl.scenes.flatMap((x) => x.graphics).every((g) => g.slot === 'middle')).toBe(true)
  })
  it('có câu kêu gọi riêng: lời kết lên trước, câu kêu gọi đứng cuối', () => {
    const got = textLines({ hook: 'A', ending: 'Tóc phồng cả ngày', endingClips: ['x'] }, [{ title: 'B', clipIds: ['b'] }], 'Lưu lại nhé', (x) => x.toUpperCase())
    expect(got).toEqual({ hook: 'A', points: [{ title: 'B', clipIds: ['b'] }, { title: 'TÓC PHỒNG CẢ NGÀY', clipIds: ['x'] }], ending: 'LƯU LẠI NHÉ', shown: ['A', 'B', 'TÓC PHỒNG CẢ NGÀY', 'LƯU LẠI NHÉ'] })
  })
})

describe('Claude viết chữ', () => {
  const claude = () => ({ apiKey: 'x', model: 'claude-test', meter: new UsageMeter() })
  const line = (text: string, clips: string[] = [], label = '') => ({ text, label, clips, nearClips: [], scene: '', sceneEn: '' })
  const answer = (hook: string, texts: string[]) => ({ hook, kicker: 'THỬ LIỀN', hookClip: 'c1', lines: texts.map((x, i) => line(x, [`c${i + 1}`], i === 1 ? 'Bước 2' : '')), ending: 'Tóc phồng tới chiều luôn nhé.', hookClips: ['c1'], endingClips: ['c4'], missingInfo: [] })

  it('dặn đúng số câu, không nhắc giọng đọc; chữ giữ đủ câu, bỏ dấu chấm cuối', async () => {
    reply.prompts.length = 0
    reply.value = answer('Sáng nào tóc cũng xẹp lép?', ['Mình thử uốn đuôi trước khi đi làm.', 'Kẹp từng lọn nhỏ thôi', 'Để nguội rồi mới chải…'])
    const s = await writePoints('beauty', params({ durationSec: 20 }), CLIPS, '', { claude: claude() })
    expect(reply.prompts).toHaveLength(1)
    expect(reply.prompts[0]).toContain(`ĐÚNG ${linesIn(20)} câu ở giữa`)
    expect(reply.prompts[0]).toContain('không có giọng đọc')
    expect(s).toMatchObject({ hook: 'Sáng nào tóc cũng xẹp lép?', hookTitle: 'Sáng nào tóc cũng xẹp lép?', hookClip: 'uốn đuôi', ending: 'Tóc phồng tới chiều luôn nhé', ai: true })
    expect(s.headline).toBeUndefined()
    expect(s.points.map((x) => [x.label, x.title, x.say, x.clipIds.join()])).toEqual([
      ['', 'Mình thử uốn đuôi trước khi đi làm', 'Mình thử uốn đuôi trước khi đi làm', 'uốn đuôi'],
      ['Bước 2', 'Kẹp từng lọn nhỏ thôi', 'Kẹp từng lọn nhỏ thôi', 'kẹp tóc'],
      ['', 'Để nguội rồi mới chải…', 'Để nguội rồi mới chải…', 'chải tóc'],
    ])
  })
  it('(0.17.1) viết dài quá số giây đã đặt thì viết gọn lại một lần, câu mới giữ cảnh của câu gốc', async () => {
    const long = ['Buổi sáng nào tóc cũng xẹp lép dính vào da', 'Mình thử uốn phần đuôi trước khi đi làm', 'Kẹp từng lọn nhỏ thôi đừng tham lọn to', 'Để nguội hẳn rồi mới chải nhẹ từ dưới', 'Xịt một lớp mỏng giữ nếp cho cả ngày', 'Chiều soi gương tóc vẫn còn phồng nguyên']
    const cut = { scripts: [{ hook: 'Tóc xẹp mỗi sáng?', lines: [{ from: 2, text: 'Uốn đuôi trước khi đi làm' }, { from: 3, text: 'Kẹp từng lọn nhỏ' }, { from: 4, text: 'Để nguội rồi chải' }, { from: 9, text: 'Câu không có thật' }], ending: 'Tối nay thử nhé' }] }
    reply.prompts.length = 0
    reply.next = [answer('Vì sao tóc bạn cứ xẹp lép mỗi sáng thức dậy?', long), cut]
    const s = await writePoints('beauty', params({ durationSec: 20 }), CLIPS, '', { claude: claude() })
    expect(reply.prompts).toHaveLength(2)
    expect(reply.prompts[1]).toContain(`ĐÚNG ${linesIn(20)} câu ở giữa`)
    expect(s.points.map((x) => [x.title, x.clipIds.join()])).toEqual([['Uốn đuôi trước khi đi làm', 'kẹp tóc'], ['Kẹp từng lọn nhỏ', 'chải tóc'], ['Để nguội rồi chải', 'tóc phồng']])
    expect([s.hook, s.hookTitle, s.ending]).toEqual(['Tóc xẹp mỗi sáng?', 'Tóc xẹp mỗi sáng?', 'Tối nay thử nhé'])
    // trả lời không dùng được thì giữ bài đang có, không hỏng cả lượt
    reply.next = [answer('Vì sao tóc bạn cứ xẹp lép mỗi sáng thức dậy?', long), { scripts: [] }]
    expect((await writePoints('beauty', params({ durationSec: 20 }), CLIPS, '', { claude: claude() })).points).toHaveLength(6)
    reply.next = []
  })
  it('câu viết lố dài thì tách đôi, vẫn đúng cảnh; soi chữ quá mức như thường', async () => {
    reply.value = answer('Tóc dày lên dứt điểm', ['Uốn phần đuôi trước rồi mới tới phần chân tóc, làm chậm thôi để tóc giữ nếp lâu hơn cả ngày'])
    const s = await writePoints('beauty', params(), CLIPS, '', { claude: claude() })
    expect(s.points.length).toBe(2)
    expect(s.points.map((x) => x.clipIds)).toEqual([['uốn đuôi'], ['uốn đuôi']])
    expect(s.points.every((x) => x.title.length <= 70)).toBe(true)
    expect(s.warnings.join()).toMatch(/dứt điểm/)
  })
  it('người dùng tự viết: chữ giữ nguyên, Claude chỉ ghép cảnh', async () => {
    reply.value = answer('khác', ['x', 'y'])
    const own = { hook: 'Tóc xẹp thì sao', hookTitle: 'Tóc xẹp thì sao', points: [{ title: 'Uốn đuôi', say: 'Uốn đuôi' }, { title: 'Chải nhẹ', say: 'Chải nhẹ' }], ending: '' }
    const s = await writePoints('beauty', params(own), CLIPS, '', { claude: claude() })
    expect([s.hook, ...s.points.map((x) => x.title), s.ending]).toEqual(['Tóc xẹp thì sao', 'Uốn đuôi', 'Chải nhẹ', ''])
    expect(s.points.map((x) => x.clipIds)).toEqual([['uốn đuôi'], ['kẹp tóc']])
  })
  it('nhiều video: mỗi video một bài chữ riêng, dặn đừng giống nhau', async () => {
    reply.prompts.length = 0
    reply.value = {
      scripts: [
        { angle: 'Sáng vội', ...answer('Năm phút trước giờ làm', ['Cắm máy trong lúc đánh răng', 'Uốn đúng hai lọn trước mặt']) },
        { angle: 'Làm sai', ...answer('Hoá ra trước giờ mình uốn sai', ['Kẹp sát da đầu là tóc gãy nếp', 'Chừa ra hai đốt ngón tay']) },
      ],
    }
    const r = await writeScripts('beauty', params(), 2, CLIPS, '', { claude: claude() })
    expect(r.scripts.map((s) => s.angle)).toEqual(['Sáng vội', 'Làm sai'])
    expect(reply.prompts[0]).toContain('VIẾT 2 BÀI')
    const again = linesPrompt('beauty', params(), [], '', [], { at: [0], done: r.scripts, again: true })
    expect(again).toContain('Năm phút trước giờ làm | Cắm máy trong lúc đánh răng')
  })
})
