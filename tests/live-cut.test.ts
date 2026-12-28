/** (0.17) cắt video ngắn từ livestream: nghe lướt → chọn đoạn → nghe kỹ → ghép, giữ nguyên giọng thật */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MediaEntry, TranscriptChunk } from '@shared/brain/media-index'
import { buildCommand, commandMinutes, emptyCommand, targetOf } from '@shared/command'
import type { LibTrack, MusicFeatures } from '@shared/music-mood'
import type { Project, TextClip, VideoClip } from '@shared/schema/project'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
import { LIVE_TOPIC } from '@shared/templates/form'
import { TemplateJobSchema, type JobState, type TemplateJobInput } from '@shared/templates/job'
import { jobHead, leftSec, sizeOfJob, sizeSec, stepNames, videoLine } from '@shared/templates/progress'
import { projectDuration } from '@shared/timeline/ops'
import { setClaudeFactory, UsageMeter } from '../src/main/brain/claude/client'
import { afterTitle, compileEdl } from '../src/main/brain/compile/compile'
import { qaCheck } from '../src/main/brain/qa/qa'
import { resolveFfmpeg, type FfmpegBins } from '../src/main/media/ffmpeg'
import type { SpeechClip } from '../src/main/templates/editor'
import { noticeOf } from '../src/main/templates/notice'
import { boxSubStyle } from '../src/main/templates/look'
import { closeRegions, listenClose, listenFast, overBed, plainPrice, quietPieces, type ListenOptions } from '../src/main/templates/listen'
import { closeUps, holdTitle, liveTiming, planLive, type LivePlanInput } from '../src/main/templates/points/live'
import { keepFix, levelGains, type Listener } from '../src/main/templates/points/live-cut'
import { cleanParts, linesOf, momentsPrompt, pickMoments, plainMoments, plainTitle, quoteEdges, readParts, seatMoments, type Moment } from '../src/main/templates/points/moments'
import { JobQueue } from '../src/main/templates/runner'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir(), getVersion: () => '0', isPackaged: false } }))
const dir = mkdtempSync(join(tmpdir(), 'nsv-live-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

// ───────── lời giả: mỗi chữ 0,3 giây, hết câu nghỉ một chút ─────────

const WORD = 0.3
const r2 = (v: number): number => Math.round(v * 100) / 100
function talk(sentences: string[], start = 0, gap = 0.4): TranscriptChunk[] {
  let t = start
  return sentences.map((text) => {
    const words = text.split(' ').map((w, i) => ({ t: w, s: r2(t + i * WORD), e: r2(t + i * WORD + WORD - 0.02) }))
    const chunk = { in: words[0].s, out: words[words.length - 1].e, text, words, flags: [] }
    t = r2(chunk.out + 0.02 + gap)
    return chunk
  })
}
const SAID = [
  'Chào mọi người mới vào phòng nha',
  'Cảm ơn bạn Lan đã thả tim cho shop',
  'Nồi này dung tích tám lít chiên một lần được hai con gà luôn',
  'Bạn nào hỏi có phải trở mặt không thì mình trả lời luôn',
  'Vòng nhiệt chạy ba trăm sáu mươi độ nên không cần trở mặt',
  'Mấy nồi khác tầm mười lăm phút là phải mở ra xoay một lần',
  'Còn em này bỏ vào rồi đi làm việc khác',
  'Lòng nồi chống dính nên rửa dưới vòi nước là sạch',
  'Mình đổ dầu ra rồi lau bằng khăn mềm thôi',
  'Đừng dùng miếng cọ sắt kẻo xước lớp chống dính',
  'Ai chốt đơn thì bấm vào giỏ hàng giúp mình nha',
  'Hẹn giờ thì xoay núm bên phải tới số phút mình muốn',
  'Hết giờ nồi tự tắt và kêu một tiếng',
  'Nên đêm khuya bỏ khoai vào ngủ quên cũng không sao',
]
const clipOf = (id = 'c1', sentences = SAID, start = 0): SpeechClip => {
  const transcript = talk(sentences, start)
  return { id, name: `${id}.mp4`, durationSec: Math.ceil(transcript[transcript.length - 1].out + 1), order: 0, transcript }
}
const CLIP = clipOf()
const at = (i: number): TranscriptChunk => CLIP.transcript[i]
const part = (i: number, j = i, say?: string) => ({ clip: 'c1', from: at(i).in, to: at(j).out, say: say ?? CLIP.transcript.slice(i, j + 1).map((x) => x.text).join(' '), fixed: '' })

describe('nghe bản ghi dài', () => {
  /** khung 50 ms: nói −20 dB, nghỉ −70 dB */
  const sound = (spans: [number, number][], sec: number): number[] => Array.from({ length: Math.round(sec * 20) }, (_, i) => (spans.some(([a, b]) => i / 20 >= a && i / 20 < b) ? -20 : -70))

  it('mẩu nào cũng dưới 28 giây, cắt ở chỗ nghỉ, bỏ khoảng im lâu', () => {
    const spans: [number, number][] = Array.from({ length: 12 }, (_, i) => [i * 5, i * 5 + 4.5])
    const list = quietPieces(sound([...spans, [80, 90]], 100)).map((p) => [p.from / 20, p.to / 20])
    for (const [a, b] of list) expect(b - a).toBeLessThanOrEqual(28)
    // chỗ cắt giữa hai mẩu nằm trong khoảng nghỉ
    for (const [, b] of list.slice(0, -1)) expect(b % 5 >= 4.4 || b % 5 < 0.3).toBe(true)
    expect(list[list.length - 1][0]).toBeGreaterThan(79)
    expect(list.reduce((n, [a, b]) => n + b - a, 0)).toBeLessThan(75)
  })
  it('im lặng cả file thì không có gì để nghe; biết trong clip đã có nhạc hay chưa', () => {
    expect(quietPieces(Array(400).fill(-80))).toEqual([])
    expect(overBed(sound([[0, 6]], 10))).toBeGreaterThan(40)
    expect(overBed(Array.from({ length: 400 }, (_, i) => (i % 3 ? -18 : -28)))).toBeLessThan(16)
  })

  const RATE = 16000
  const LONG = talk(Array.from({ length: 100 }, (_, i) => `Câu thứ ${i} nói về món đồ số ${i} trong phòng`), 1)
  const total = LONG[LONG.length - 1].out + 2
  const all = LONG.flatMap((c, line) => c.words.map((w) => ({ ...w, line })))
  const heard: number[] = []
  /** bản ghi giả: chữ thứ k kêu to đúng 5000 + k, nên bộ nghe giả biết mẩu âm thanh nhận được có những chữ nào, ở giây nào */
  const engine = (other = false): NonNullable<ListenOptions['engine']> => ({
    decode: async (_b, _p, _r, p) => {
      heard.push(p!.from)
      const pcm = new Int16Array(Math.max(0, Math.round(Math.min(p!.sec, total - p!.from) * RATE)))
      all.forEach((w, k) => {
        for (let i = Math.max(0, Math.round((w.s - p!.from) * RATE)); i < Math.min(pcm.length, Math.round((w.e - p!.from) * RATE)); i++) pcm[i] = i % 40 < 20 ? 5000 + k : -5000 - k
      })
      return pcm
    },
    hear: async (_c, wavs) =>
      wavs.map((f) => {
        const b = readFileSync(f)
        const spot = new Map<number, { text: string; start: number; end: number }>()
        for (let i = 0; i < (b.length - 44) / 2; i += 16) {
          const k = Math.abs(b.readInt16LE(44 + i * 2)) - 5000
          if (k < 0) continue
          const w = spot.get(k)
          if (w) w.end = i / RATE
          else spot.set(k, { text: other ? 'xin' : all[k].t, start: i / RATE, end: i / RATE })
        }
        const lines = [...new Set([...spot.keys()].map((k) => all[k].line))].map((n) => ({ meanP: 0.9, words: [...spot].flatMap(([k, w]) => (all[k].line === n ? [w] : [])) }))
        return { words: lines.flatMap((x) => x.words), meanP: 0.9, lines } as never
      }),
  })
  const options = (more: Partial<ListenOptions> = {}): ListenOptions => ({ bins: {} as FfmpegBins, whisper: { binaryPath: '', modelPath: '', language: 'vi' }, path: 'x', tmpDir: dir, engine: engine(), ...more })

  it('nghe lướt đủ câu từ đầu tới cuối, không câu nào lặp ở chỗ nối hai khúc, báo được còn bao lâu', async () => {
    const told: number[][] = []
    const got = await listenFast(options(), total, (a, b) => told.push([a, b]))
    expect(total).toBeGreaterThan(300)
    expect(got.map((c) => c.text)).toEqual(LONG.map((c) => c.text))
    got.forEach((c, i) => expect(Math.abs(c.in - LONG[i].in)).toBeLessThan(0.3))
    expect(told.length).toBeGreaterThanOrEqual(2)
    expect(told[told.length - 1][0]).toBeCloseTo(total, 1)
    expect(told[told.length - 1][1]).toBe(0)
  })
  it('dừng giữa chừng rồi nghe lại thì chỉ nghe phần chưa nghe', async () => {
    const saved = new Map<string, unknown>()
    const keep = async <T,>(k: string, make: () => Promise<T>): Promise<T> => {
      if (!saved.has(k)) saved.set(k, await make())
      return saved.get(k) as T
    }
    heard.length = 0
    await listenFast(options({ keep }), total)
    const once = heard.length
    const again = await listenFast(options({ keep }), total)
    expect(once).toBeGreaterThanOrEqual(2)
    expect(heard).toHaveLength(once)
    expect(again).toHaveLength(LONG.length)
  })
  it('nghe kỹ lại đúng đoạn đã chọn: mốc cắt nằm trong khoảng nghỉ, lời ngoài đoạn giữ nguyên', async () => {
    const loose = LONG.map((c) => ({ ...c, in: c.in + 0.4, out: c.out + 0.4, words: c.words.map((w) => ({ ...w, s: w.s + 0.4, e: w.e + 0.4 })) }))
    const clip: SpeechClip = { id: 'c1', name: 'x', durationSec: total, order: 0, transcript: loose }
    heard.length = 0
    const r = await listenClose(options(), clip, [{ in: loose[10].in, out: loose[12].out, text: loose.slice(10, 13).map((c) => c.text).join(' ') }])
    expect(heard).toHaveLength(1)
    const [s] = r.spans
    expect(s.text).toBe(LONG.slice(10, 13).map((c) => c.text).join(' '))
    // giữa câu trước với câu đầu đoạn, giữa câu cuối đoạn với câu sau
    expect(s.in).toBeGreaterThanOrEqual(LONG[9].out - 0.05)
    expect(s.in).toBeLessThanOrEqual(LONG[10].in + 0.02)
    expect(s.out).toBeGreaterThanOrEqual(LONG[12].out - 0.02)
    expect(s.out).toBeLessThanOrEqual(LONG[13].in + 0.02)
    // hai lần nghe lệch nhau 0,4 giây nên ở mép vùng nghe lại có thể thừa thiếu một chữ, cách đoạn đã chọn hơn một giây
    expect(Math.abs(r.transcript.flatMap((c) => c.words).length - all.length)).toBeLessThanOrEqual(2)
    for (const i of [0, 5, 20, 99]) expect(r.transcript.some((c) => c.text === LONG[i].text)).toBe(true)
    expect(r.transcript.find((c) => c.text === LONG[50].text)!.in).toBeCloseTo(loose[50].in, 2)
    expect(r.over).toBeGreaterThan(16)
  })
  it('nghe kỹ ra khác hẳn (nhạc át) thì tin lời nghe lướt', async () => {
    const clip: SpeechClip = { id: 'c1', name: 'x', durationSec: total, order: 0, transcript: LONG }
    const r = await listenClose(options({ engine: engine(true) }), clip, [{ in: LONG[3].in, out: LONG[4].out, text: `${LONG[3].text} ${LONG[4].text}` }])
    expect(r.spans[0].text).toBe(`${LONG[3].text} ${LONG[4].text}`)
    expect(['triệu', 'trăm', 'dài'].map((x) => plainPrice('3,99', x))).toEqual(['399', '399', '3,99'])
    expect(closeRegions([{ in: 10, out: 20 }, { in: 22, out: 30 }, { in: 60, out: 70 }])).toEqual([{ from: 8.5, to: 31.5 }, { from: 58.5, to: 71.5 }])
  })
})

describe('căn lời chép vào đúng chữ', () => {
  const words = talk(['Và lọc vòng nhiệt là vòng nhiệt 360 độ cho em', '360 độ là như thế nào', 'Khi mà anh sử dụng'], 2).flatMap((c) => c.words)
  it('câu sau lặp lại chữ của câu trước thì lấy chỗ gần mốc, không kéo ngược lên câu trước', () => {
    const second = words[11]
    const got = quoteEdges(words, second.s - 0.3, words[words.length - 1].e, '360 độ là như thế nào Khi mà anh sử dụng')!
    expect(got.a).toBe(second.s)
    expect(got.b).toBe(words[words.length - 1].e)
  })
  it('giữa chừng nghe sai vài chữ vẫn căn được hai mép; chữ không có trong clip thì bỏ', () => {
    expect(quoteEdges(words, words[0].s, words[10].e, 'Và lọc vòng nhịp là vòng nhận 360 độ cho em')).toEqual({ a: words[0].s, b: words[10].e })
    expect(quoteEdges(words, 2, 8, 'Nồi này rửa dưới vòi nước là sạch bong')).toBeNull()
  })
})

describe('chọn đoạn trong lời', () => {
  it('dòng đưa cho Claude: câu nói liền thì gộp, bản ghi dài chia nhiều phần gối nhau một phút', () => {
    const lines = linesOf(CLIP)
    expect(lines.length).toBeLessThan(CLIP.transcript.length)
    for (const x of lines) expect(x.to - x.from).toBeLessThan(13)
    expect(lines.map((x) => x.text).join(' ')).toBe(SAID.join(' '))
    const long = linesOf(clipOf('c1', Array.from({ length: 300 }, (_, i) => `${SAID[i % SAID.length]} ${i}`)))
    const parts = readParts(long, 6000)
    expect(parts.length).toBeGreaterThan(2)
    parts.slice(1).forEach((p, i) => {
      const before = parts[i]
      expect(p[0].from).toBeLessThan(before[before.length - 1].to)
      expect(before[before.length - 1].to - p[0].from).toBeLessThan(75)
    })
    expect(new Set(parts.flat().map((x) => x.from)).size).toBe(long.length)
  })
  it('câu mở màn lấy từ giữa thì lên đầu, phần thân không lặp lại câu đó', () => {
    const segs = cleanParts([part(4), part(2, 6)], [CLIP], 25)
    expect(segs[0].text).toBe(SAID[4])
    expect(segs.slice(1).map((s) => s.text).join(' ')).toBe([SAID[2], SAID[3], SAID[5], SAID[6]].join(' '))
    for (const s of segs) expect(s.out).toBeGreaterThan(s.in)
  })
  it('sửa chữ nghe sai thì nhận, bịa thêm số thì không; dài quá thì bỏ phần cuối', () => {
    const fix = { ...part(7), fixed: 'Lòng nồi chống dính, nên rửa dưới vòi nước là sạch.' }
    expect(cleanParts([fix], [CLIP], 20)[0].shown).toBe(fix.fixed)
    expect(cleanParts([{ ...part(7), fixed: 'Lòng nồi chống dính 5 lớp nên rửa dưới vòi nước là sạch' }], [CLIP], 20)[0].shown).toBeUndefined()
    expect(cleanParts([part(2), part(3), part(4), part(5), part(6), part(7)], [CLIP], 9)).toHaveLength(2)
    expect(cleanParts([{ clip: 'c9', from: 0, to: 9, say: 'x', fixed: '' }], [CLIP], 20)).toEqual([])
  })

  const moment = (video: number, score: number, i: number, j: number, headline: string): Moment & { video: number; score: number } => {
    const segments = cleanParts([part(i, j)], [CLIP], 60)
    return { video, score, about: headline, kicker: 'THỬ LIỀN', headline, segments, sec: r2(segments.reduce((a, s) => a + s.out - s.in, 0)), by: 'claude' }
  }
  it('video có chủ đề riêng lấy đúng đoạn của nó; hai video không dùng chung lời', () => {
    const all = [moment(0, 9, 2, 6, 'Hai con gà'), moment(0, 8, 3, 6, 'Khỏi trở mặt'), moment(2, 5, 7, 9, 'Rửa nồi'), moment(0, 6, 11, 13, 'Hẹn giờ')]
    const seats = seatMoments(all, { count: 3, topics: ['', 'vệ sinh', ''] })
    expect(seats.map((m) => m?.headline)).toEqual(['Hai con gà', 'Rửa nồi', 'Hẹn giờ'])
    expect(seatMoments(all, { count: 3, topics: ['', '', 'bảo hành'] }).map((m) => m?.headline)).toEqual(['Hai con gà', 'Hẹn giờ', undefined])
  })
  it('chưa có Claude: lấy khúc nói liền mạch, có nhắc chủ đề thì ưu tiên, video sau không lấy trùng', () => {
    const ask = { topic: 'chống dính', sec: 10, count: 2, clips: [CLIP] }
    const one = plainMoments(ask, 'rửa nồi chống dính', [])!
    expect(one.segments.map((s) => s.text).join(' ')).toContain('chống dính')
    const two = plainMoments(ask, '', [one])!
    const overlap = two.segments.some((a) => one.segments.some((b) => a.in < b.out && b.in < a.out))
    expect(overlap).toBe(false)
    expect(one.sec).toBeGreaterThan(7)
  })

  const prompts: string[] = []
  const claude = { apiKey: 'x', model: 'claude-test', meter: new UsageMeter() }
  const answer = (fn: (prompt: string) => unknown): void => {
    prompts.length = 0
    setClaudeFactory((() => ({
      messages: {
        parse: async (q: { messages: { content: string }[] }) => {
          prompts.push(q.messages[0].content)
          return { model: 'claude-test', usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: 'end_turn', parsed_output: fn(q.messages[0].content) }
        },
      },
    })) as never)
  }
  const cut = (video: number, headline: string, ...parts: ReturnType<typeof part>[]) => ({ video, about: headline, kicker: 'THỬ LIỀN', headline, score: 8, parts })

  it('dặn Claude đủ: chủ đề, số giây, ghi chú, chủ đề riêng từng video, cách làm của video mẫu', () => {
    const p = momentsPrompt({ topic: 'nồi chiên', topics: ['vệ sinh', ''], notes: 'giữ giá', guide: ['Mở đầu bằng câu hỏi'], sec: 30, count: 2, clips: [CLIP] }, linesOf(CLIP))
    for (const x of ['nồi chiên', 'Video 1: vệ sinh', 'Video 2: tự chọn', 'giữ giá', 'Mở đầu bằng câu hỏi', '30 giây', SAID[4]]) expect(p).toContain(x)
  })
  it('thiếu đoạn cho một chủ đề thì nói rõ rồi lấy đoạn khác; lời không đủ thì trả ít hơn, không chép lại', async () => {
    answer(() => ({ cuts: [cut(0, 'Khỏi trở mặt', part(4), part(5, 6))] }))
    const r = await pickMoments({ topic: '', topics: ['', 'bảo hành'], sec: 12, count: 2, clips: [CLIP] }, { claude })
    expect(r.moments).toHaveLength(2)
    expect(r.moments[0].headline).toBe('Khỏi trở mặt')
    expect(r.moments[1].by).toBe('rules')
    expect(r.warnings.join()).toContain('«bảo hành» (video 2)')
    const few = await pickMoments({ topic: '', sec: 40, count: 5, clips: [clipOf('c1', SAID.slice(2, 9))] }, { claude: null })
    expect(few.moments.length).toBeLessThan(3)
  })
  it('không có Claude: tít lấy câu nói được nhiều điều nhất, bỏ tiếng đệm và câu rao hàng', () => {
    expect(plainTitle('Rồi, dung tích 8 lít giúp em chiên cho em 2 con gà, ok không? Em đang sale rất đậm nha')).toBe('Dung tích 8 lít chiên 2 con gà')
    expect(plainTitle('Anh chị yêu nào mình muốn tham khảo thì chốt đơn cho em Chế độ là có 8 chương trình nấu nha anh chị ơi')).toBe('Chế độ là có 8 chương trình nấu')
    expect(plainTitle('Nồi đẹp')).toBe('Nồi đẹp')
    const sell = clipOf('c1', ['Ai chốt đơn thì bấm giỏ hàng giúp em nha', 'Hôm nay sale rất đậm chỉ còn một triệu', 'Mọi người comment rồi thả tim cho em nha', 'Lòng nồi chống dính nên rửa dưới vòi nước là sạch', 'Hẹn giờ tối đa 60 phút xong là tự động tắt', 'Vỉ tháo rời được nên lau rất dễ dàng'])
    expect(plainMoments({ topic: '', sec: 9, count: 1, clips: [sell] }, '', [])!.segments.map((s) => s.text).join(' ')).toMatch(/^Lòng nồi chống dính/)
  })
  it('Claude hỏng thì vẫn có đoạn, kèm lời nhắn; clip không có lời thì báo thẳng', async () => {
    answer(() => {
      throw new Error('hết lượt')
    })
    const r = await pickMoments({ topic: 'nồi chiên', sec: 12, count: 1, clips: [CLIP] }, { claude })
    expect(r.moments).toHaveLength(1)
    expect(r.warnings.join()).toContain('hết lượt')
    await expect(pickMoments({ topic: '', sec: 12, count: 1, clips: [{ ...CLIP, transcript: [] }] }, { claude })).rejects.toThrow('Không nghe được lời')
  })
  it('bản sửa chữ vẫn dùng được sau khi nghe kỹ, trừ khi lệch con số; âm lượng đưa về ngang nhau', () => {
    expect(keepFix('nồi này tám lít chiên hai con gà', 'Nồi này 8 lít, chiên hai con gà.')).toBe('Nồi này 8 lít, chiên hai con gà.')
    expect(keepFix('nồi này 6 lít chiên hai con gà', 'Nồi này 8 lít, chiên hai con gà.')).toBeUndefined()
    expect(keepFix('giá 1 triệu 3,99 thôi nha mọi người', 'Giá 1 triệu 399 thôi nha mọi người')).toBe('Giá 1 triệu 399 thôi nha mọi người')
    expect(keepFix('hôm nay trời mưa to quá chừng', 'Nồi này 8 lít, chiên hai con gà.')).toBeUndefined()
    const [a, b] = levelGains([{ sec: 10, lufs: -16 }, { sec: 10, lufs: -16 }])
    expect([a, b]).toEqual([1, 1])
    const [loud, soft] = levelGains([{ sec: 20, lufs: -10 }, { sec: 5, lufs: -18 }])
    expect(loud).toBeLessThan(1)
    expect(soft).toBeGreaterThan(loud!)
    expect(levelGains([{ sec: 3, lufs: null }])).toEqual([undefined])
  })
})

// ───────── ghép ─────────

const host: MediaEntry = { id: 'c1', path: '/src/live.mp4', name: 'live.mp4', kind: 'video', role: 'host', durationSec: CLIP.durationSec, width: 1080, height: 1920, hasAudio: true, codes: [], transcript: CLIP.transcript }
const song: MediaEntry = { id: 'nhac', path: '/m/nhac.mp3', name: 'nhac.mp3', kind: 'audio', role: 'music', durationSec: 90, hasAudio: true, codes: [] }
const segments = cleanParts([part(4), part(2, 3), part(5, 9)], [CLIP], 60)
const plan = (o: Partial<LivePlanInput> = {}) => {
  const list = o.segments ?? segments
  return planLive({
    job: TemplateJobSchema.parse({ sourceFolders: ['/src'], template: { id: 'knowledge', params: { topic: 'Nồi chiên', form: 'live' } } }),
    jobId: 'job_thu', variant: 1, seed: 5, kind: 'knowledge', mood: 'happy', segments, speech: [host], media: [{ ...host, role: 'broll', transcript: undefined }], title: 'Không cần trở mặt', subtitles: true, color: 'auto',
    music: { entry: song, window: { segments: [{ in: 10, out: 10 + liveTiming(list).total }], fadeInSec: 0.1, fadeOutSec: 1, endsNaturally: false } as never },
    ...o,
  })
}
const compiled = (p: ReturnType<typeof plan>) => compileEdl({ edl: p.edl, spec: p.spec, index: p.index, style: boxSubStyle(BUILTIN_STYLES[0]), runId: 't', projectName: 'Live' })
const clipsOf = (p: Project, role: string) => p.tracks.filter((t) => t.role === role).flatMap((t) => t.clips).sort((a, b) => a.start - b.start)

describe('ghép video từ lời thật', () => {
  const total = liveTiming(segments).total
  it('hình liền từ đầu tới cuối, đúng thứ tự đoạn, giữ tiếng gốc, không lỗi chặn', () => {
    const p = plan()
    const r = compiled(p)
    expect(r.problems.filter((x) => x.severity === 'block')).toEqual([])
    expect(qaCheck({ edl: p.edl, spec: p.spec, index: p.index, takes: p.takes, compiled: r }).filter((x) => x.severity === 'block')).toEqual([])
    const main = clipsOf(r.project, 'main') as VideoClip[]
    main.slice(1).forEach((c, i) => expect(Math.abs(c.start - main[i].start - main[i].duration)).toBeLessThan(40_000))
    expect(projectDuration(r.project) / 1e6).toBeCloseTo(total, 0)
    expect(main[0].sourceIn / 1e6).toBeCloseTo(segments[0].in, 1)
    expect(main.every((c) => (c.volume ?? 1) > 0)).toBe(true)
  })
  it('đoạn nói dài thì hình đổi cỡ vài lần, đổi ở chỗ nghỉ', () => {
    const w = CLIP.transcript.slice(2, 10).flatMap((c) => c.words)
    const [from, sec] = [w[0].s, w[w.length - 1].e - w[0].s]
    const ups = closeUps(w, from, sec)
    expect(ups.length).toBeGreaterThanOrEqual(2)
    ups.slice(1).forEach((u, i) => expect(u.at).toBeGreaterThan(ups[i].at + ups[i].dur + 2))
    for (const u of ups) {
      const next = w.find((x) => x.s - from >= u.at)!
      const prev = [...w].reverse().find((x) => x.s - from < u.at)!
      expect(next.s - prev.e).toBeGreaterThan(0.3)
    }
    expect(closeUps(w, from, 6)).toEqual([])
    const scales = new Set((clipsOf(compiled(plan()).project, 'main') as VideoClip[]).map((c) => c.transform.scale))
    expect(scales.size).toBeGreaterThanOrEqual(2)
  })
  it('hộp tít đè lúc mở màn rồi nhường chỗ cho phụ đề; tắt phụ đề thì tít đứng tối đa năm giây', () => {
    const long = cleanParts([part(2, 5), part(7, 9)], [CLIP], 60)
    const [hook] = plan({ segments: long, boxed: { kicker: 'THỬ LIỀN' } }).edl.scenes
    expect(hook.graphics[0].graphic).toEqual({ kind: 'newsbox', kicker: 'THỬ LIỀN', headline: 'Không cần trở mặt' })
    expect(hook.subtitlesFrom).toBeGreaterThan(2.4)
    expect(hook.subtitlesFrom).toBeLessThan(4.6)
    expect(hook.graphics[0].dur!).toBeLessThanOrEqual(hook.subtitlesFrom!)
    const subs = clipsOf(compiled(plan({ segments: long })).project, 'subtitle') as TextClip[]
    expect(subs.length).toBeGreaterThan(5)
    // tít vừa tắt là có phụ đề, kể cả khi đang giữa một cụm chữ
    expect(subs[0].start / 1e6).toBeGreaterThanOrEqual(hook.subtitlesFrom! - 0.06)
    expect(subs[0].start / 1e6).toBeLessThan(hook.subtitlesFrom! + 0.75)
    expect(afterTitle({ start: 0, end: 2e6, text: 'một hai ba bốn' }, 0.9e6, [])).toEqual({ start: 1e6, end: 2e6, text: 'ba bốn' })
    expect(afterTitle({ start: 0, end: 2e6, text: 'một hai ba bốn' }, 1.8e6, [])).toBeNull()
    expect(plan({ segments: long, boxed: {} }).edl.scenes[0].graphics[0].graphic).toMatchObject({ kicker: 'TRÊN LIVE' })
    expect(plan({ segments: long, subtitles: false }).edl.scenes[0].graphics[0].dur!).toBeLessThanOrEqual(5)
    expect(holdTitle([], 0, 3)).toBe(3)
  })
  it('nhạc nằm dưới giọng; tiếng động có nhưng không dày; tắt thì không còn', () => {
    const p = plan({ musicVolume: 0.2 })
    expect(p.edl.music).toMatchObject({ duck: true, volume: 0.2 })
    const sounds = (x: ReturnType<typeof plan>): number => x.edl.scenes.flatMap((s) => s.fx).filter((f) => f.kind !== 'punch-in').length
    expect(sounds(p)).toBeGreaterThanOrEqual(3)
    expect(sounds(p)).toBeLessThan(total / 2)
    expect(sounds(plan({ sounds: 'off' }))).toBe(0)
  })
  it('chỉ một đoạn nói vẫn ghép được; câu mời chốt đứng phía trên vài giây cuối', () => {
    const one = cleanParts([part(4, 7)], [CLIP], 60)
    const p = plan({ segments: one, cta: 'Bấm giỏ hàng nhé' })
    const r = compiled(p)
    expect(r.problems.filter((x) => x.severity === 'block')).toEqual([])
    expect(p.edl.scenes).toHaveLength(1)
    const end = p.edl.scenes[0].graphics.find((g) => g.id === 'end.cta')!
    expect(end.slot).toBe('top')
    expect((end.anchor as { offset: number }).offset + end.dur!).toBeLessThanOrEqual(liveTiming(one).total)
  })
})

// ───────── cả lượt: hàng đợi thật, FFmpeg thật; bộ nghe, Claude, nhạc giả ─────────

describe('dựng cả lượt từ một bản ghi', () => {
  let bins: FfmpegBins
  let queue: JobQueue
  const file = join(dir, 'live-toi-qua.mp4')
  const beats = Array.from({ length: 200 }, (_, i) => i * 0.5)
  const feat: MusicFeatures = { v: 1, durationSec: 100, bpm: 120, beats, barSec: 2, downbeats: beats.filter((_, i) => i % 4 === 0), loudness: Array.from({ length: 100 }, () => 0.6), energy: 0.6, brightness: 0.6, dynamics: 0.3, onsetRate: 2, naturalEnd: false } as never
  const songs = ['Một', 'Hai', 'Ba'].map((n): LibTrack => ({ path: join(dir, `${n}.mp3`), title: n, durationSec: 100, bpm: 120, mood: 'happy', scores: {} as LibTrack['scores'], source: 'capcut', naturalEnd: false, energy: 0.6 }))
  const drafts: Project[] = []
  const calls = { fast: 0, close: 0, tts: 0, states: [] as { stage: string; message: string; heardAt?: number; progress: number }[] }
  let hasEar = true
  /** lý do CapCut không nhận dự án; rỗng = nhận bình thường */
  let capcutDown = ''
  const ear: Listener = {
    fast: async (_p, sec, _s, say) => (calls.fast++, say(sec / 2, 5), say(sec, 0), CLIP.transcript),
    close: async (_p, clip, spans) => (calls.close++, { transcript: clip.transcript, spans, over: 30 }),
  }

  beforeAll(async () => {
    bins = await resolveFfmpeg()
    mkdirSync(dir, { recursive: true })
    writeFileSync(file, 'live')
    for (const s of songs) writeFileSync(s.path, 'x')
    queue = new JobQueue({
      dataDir: join(dir, 'jobs'),
      voiceDir: join(dir, 'voice'),
      bins,
      probe: async (path) => ({ path, kind: 'video', meta: { duration: CLIP.durationSec * 1e6, width: 1080, height: 1920, fps: 30, hasAudio: true } }) as never,
      motion: async () => {
        throw new Error('không được đo hình')
      },
      claude: async () => ({ apiKey: 'x', model: 'claude-test' }),
      brain: async () => ({ apiKey: 'x', model: 'claude-test' }),
      listen: async () => (hasEar ? ear : null),
      loudness: async () => -20,
      tts: async () => (calls.tts++, { cfg: { type: 'none' }, client: null }) as never,
      music: { library: async () => songs, features: async () => feat },
      sfx: async (id) => join(dir, `${id}.wav`),
      style: async (id) => BUILTIN_STYLES.find((s) => s.id === id) ?? BUILTIN_STYLES[0],
      brand: async () => null,
      projectsDir: async () => join(dir, 'du-an'),
      outDir: async () => join(dir, 'ra'),
      capcut: async (project) => {
        if (capcutDown) throw new Error(capcutDown)
        return drafts.push(project), { name: project.name, folder: dir, notes: [] }
      },
      onEvent: (s) => void calls.states.push({ stage: s.stage, message: s.message, progress: s.progress, ...(s.heardAt ? { heardAt: s.heardAt } : {}) }),
    })
    await queue.init()
  }, 60_000)
  beforeEach(() => {
    Object.assign(calls, { fast: 0, close: 0, tts: 0, states: [] })
    drafts.length = 0
    hasEar = true
    capcutDown = ''
  })

  const asked: string[] = []
  const say = (cuts: unknown[]): void => {
    asked.length = 0
    setClaudeFactory((() => ({
      messages: {
        parse: async (q: { messages: { content: unknown }[] }) => {
          const p = JSON.stringify(q.messages[0].content)
          asked.push(p)
          if (!/cắt clip ngắn từ livestream/.test(p)) throw new Error('không trả lời câu này')
          return { model: 'claude-test', usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: 'end_turn', parsed_output: { cuts } }
        },
      },
    })) as never)
  }
  const cut = (headline: string, ...parts: ReturnType<typeof part>[]) => ({ video: 0, about: headline, kicker: 'THỬ LIỀN', headline, score: 8, parts: parts.map((p) => ({ ...p, clip: 'm0' })) })
  /** mã clip do app đặt: lấy từ câu hỏi gửi Claude */
  const withIds = (cuts: ReturnType<typeof cut>[]): void => {
    asked.length = 0
    setClaudeFactory((() => ({
      messages: {
        parse: async (q: { messages: { content: unknown }[] }) => {
          const p = JSON.stringify(q.messages[0].content)
          asked.push(p)
          const id = /\[([\w-]+)\] live-toi-qua/.exec(p)?.[1]
          if (!id) throw new Error('không trả lời câu này')
          return { model: 'claude-test', usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: 'end_turn', parsed_output: { cuts: cuts.map((c) => ({ ...c, parts: c.parts.map((x) => ({ ...x, clip: id })) })) } }
        },
      },
    })) as never)
  }
  const wait = async (id: string): Promise<JobState> => {
    for (;;) {
      const s = await queue.waitFor(id, 30)
      if (s.status !== 'queued' && s.status !== 'running') return s
    }
  }
  const job = (count: number, params: Record<string, unknown> = {}): TemplateJobInput => ({ name: 'Nồi chiên', sourceFolders: [file], count, seed: 3, export: { on: false, quality: 'draft', hardware: false }, capcut: { on: true }, template: { id: 'knowledge', params: { topic: LIVE_TOPIC, form: 'live', durationSec: 15, ...params } } }) as TemplateJobInput
  const words = (p: Project): string => p.tracks.flatMap((t) => t.clips).flatMap((c) => (c.type === 'text' ? [(c as TextClip).text] : [])).join(' ').replace(/\s+/g, ' ')

  it('hai video hai chuyện khác nhau, không gọi giọng đọc, không xem hình, có tít và phụ đề', async () => {
    withIds([cut('Khỏi trở mặt', part(4), part(5, 6)), cut('Rửa trong một phút', part(7, 9))])
    const s = await wait(queue.submit(job(2)).id)
    expect(s.status, s.error ?? s.message).toBe('done')
    expect([calls.fast, calls.close, calls.tts]).toEqual([1, 1, 0])
    expect(drafts).toHaveLength(2)
    expect(words(drafts[0])).toContain('Khỏi trở mặt')
    expect(words(drafts[1])).toContain('Rửa trong một phút')
    expect(s.variants.map((v) => v.title)).toEqual(['Khỏi trở mặt', 'Rửa trong một phút'])
    expect(s.plan?.scripts?.map((x) => x.hook)).toEqual([SAID[4], [SAID[7], SAID[8], SAID[9]].join(' ')])
    expect(s.plan?.scripts?.[0].points.some((p) => p.near)).toBe(false)
    // giọng nhỏ (−20) được nâng lên
    const main = drafts[0].tracks.find((t) => t.role === 'main')!.clips as VideoClip[]
    expect(main[0].volume).toBeGreaterThan(1.2)
    const songsUsed = drafts.map((d) => d.assets.find((a) => songs.some((x) => x.path === a.path))?.path)
    expect(new Set(songsUsed).size).toBe(2)
    // báo được đang nghe tới đâu và còn bao lâu
    const hearing = calls.states.filter((x) => x.stage === 'speech')
    expect(hearing.length).toBeGreaterThan(0)
    expect(hearing.every((x) => x.progress < 0.3)).toBe(true)
    expect(hearing.some((x) => /^Đang nghe clip: \d+ giây trên \d+ giây$/.test(x.message))).toBe(true)
    expect(s.heardAt).toBeUndefined()
  }, 60_000)

  it('lời không đủ thì dựng ít hơn và nói rõ, không chép lại video cũ', async () => {
    withIds([cut('Khỏi trở mặt', part(2, 13))])
    const s = await wait(queue.submit(job(3, { durationSec: 60 })).id)
    expect(s.status, s.error ?? s.message).toBe('done')
    expect(s.variants.map((v) => v.status)).toEqual(['done', 'error', 'error'])
    expect(s.variants[1].error).toContain('chỉ đủ cho 1 video')
    expect(drafts).toHaveLength(1)
  }, 60_000)

  it('CapCut đang bận thì video vẫn giữ, bấm «Đưa lại sang CapCut» là xong, không dựng lại', async () => {
    withIds([cut('Khỏi trở mặt', part(4), part(5, 6)), cut('Rửa trong một phút', part(7, 9))])
    capcutDown = 'CapCut đang cập nhật'
    const s = await wait(queue.submit(job(2)).id)
    expect(s.status, s.error ?? s.message).toBe('done')
    expect(s.variants.map((v) => [v.capcut, v.warnings.filter((w) => /CapCut/.test(w))])).toEqual([[undefined, ['Chưa đưa được sang CapCut: CapCut đang cập nhật']], [undefined, ['Chưa đưa được sang CapCut: CapCut đang cập nhật']]])
    expect(jobHead(s, Date.now())).toMatchObject({ title: '2 video đã dựng, chưa sang CapCut', note: expect.stringContaining('«Đưa lại sang CapCut»') })
    // vẫn chưa được thì nói lý do, không nhân đôi câu báo
    await expect(queue.toCapcut(s.id)).rejects.toThrow('CapCut đang cập nhật')
    expect(queue.get(s.id)!.variants[0].warnings.filter((w) => /CapCut/.test(w))).toHaveLength(1)
    // sang được một nửa thì đếm đúng một nửa
    const half = structuredClone(queue.get(s.id)!)
    half.variants[0].capcut = { name: 'x', folder: dir, notes: [] }
    expect(jobHead(half, Date.now())).toMatchObject({ title: '1 trên 2 video đã nằm trong CapCut', note: expect.stringContaining('Còn 1 video chưa sang được') })
    expect([videoLine(half, 0), videoLine(half, 1)]).toEqual([expect.stringMatching(/^Xong, dài \d+ giây$/), 'Đã dựng, chưa sang CapCut'])
    expect(noticeOf({ ...half, status: 'running' }, half)?.title).toBe('1 video chưa sang được CapCut')
    capcutDown = ''
    const heard = calls.close
    expect(await queue.toCapcut(s.id)).toBe(true)
    expect(queue.get(s.id)!.variants.map((v) => [Boolean(v.capcut), v.warnings.some((w) => /CapCut/.test(w))])).toEqual([[true, false], [true, false]])
    expect(words(drafts[0])).toContain('Khỏi trở mặt')
    expect(calls.close).toBe(heard)
    expect(jobHead(queue.get(s.id)!, Date.now()).title).toBe('2 video đã nằm trong CapCut')
    // xong cả rồi thì không còn gì để đưa
    expect(await queue.toCapcut(s.id)).toBe(false)
  }, 60_000)

  it('chưa cài bộ nghe thì báo cách cài; xem trước thì chưa nghe kỹ', async () => {
    say([])
    hasEar = false
    const s = await wait(queue.submit(job(1)).id)
    expect(s.status).toBe('error')
    expect(s.error).toContain('Nghe lời nói trong clip')
    hasEar = true
    withIds([cut('Khỏi trở mặt', part(4), part(5, 6))])
    const p = await queue.preview(job(1), { signal: new AbortController().signal, say: () => undefined })
    expect(p.script).toMatchObject({ headline: 'Khỏi trở mặt', kicker: 'THỬ LIỀN', hook: SAID[4] })
    expect(p.script!.sec).toBeGreaterThan(7)
    expect(calls.close).toBe(0)
  }, 60_000)
})

describe('báo mất bao lâu', () => {
  const d = { ...emptyCommand(), folders: ['/a'], mode: 'live' as const, count: 2 }
  const to = targetOf(d.pick, [], d.mode)
  it('livestream càng dài thì đoán càng lâu; đang nghe thì tính theo tốc độ thật', () => {
    const cmd = TemplateJobSchema.parse(buildCommand(d, to, { capcut: true }))
    const [short, long] = [600, 7200].map((sourceSec) => sizeSec(sizeOfJob(cmd, false, sourceSec)))
    expect(long - short).toBeGreaterThan(1500)
    expect(sizeSec(sizeOfJob(cmd, true, 7200))).toBeLessThan(400)
    expect(commandMinutes(d, to, { capcut: true, seen: false, sourceSec: 3600 })).toMatch(/^khoảng (2[0-9]) phút$/)
    expect(stepNames(cmd)[0]).toBe('Nghe hết clip')
    const now = 1_000_000
    const s = { job: cmd, status: 'running', progress: 0.1, stage: 'speech', message: '', variants: [{}, {}], startedAt: now - 60_000, heardAt: now + 900_000 } as unknown as JobState
    expect(leftSec(s, now)).toBeGreaterThan(900)
    expect(leftSec(s, now)).toBeLessThan(1200)
  })
})
