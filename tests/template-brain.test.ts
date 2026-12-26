/**
 * Mẫu nhanh Thời sự 0.7 — «bộ não» Claude: chọn lời của mẫu (bắt mép từ, kiểm tra sau Claude, cache, nhánh luật),
 * chọn nhạc theo hook (xếp hạng, câu tìm Openverse, tiếng mở màn), mood đoán theo hook, thời lượng thân «giọng của mẫu»,
 * job cũ vẫn đọc được, planner thân «giọng của mẫu» (A-roll giữ tiếng, phụ đề, khung tít, không chữ AI trong thân, hook né cảnh A-roll).
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { MediaEntry, TranscriptChunk } from '@shared/brain/media-index'
import { alarming, moodLean, type LibTrack, type MusicMood } from '@shared/music-mood'
import type { TextClip } from '@shared/schema/project'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
import { TemplateJobSchema, type NewsParams } from '@shared/templates/job'
import { BODY_MIN, sectionTiming, speechTarget } from '@shared/templates/timing'
import { clipEnd } from '@shared/timeline/ops'
import { setClaudeFactory, UsageMeter } from '../src/main/brain/claude/client'
import { compileEdl } from '../src/main/brain/compile/compile'
import { qaCheck } from '../src/main/brain/qa/qa'
import { acceptFix, alignQuote, cleanCut, pickSpeech, rulesCuts, snapToWords, speechExcerpt, type BrainCache, type PickSpeechInput, type SpeechClip, type SpeechSeg, dropRepeatedTakes } from '../src/main/templates/editor'
import type { ClipInfo } from '../src/main/templates/grid'
import { guessMood, musicPool, musicPrompt, pickMusic, shortlist } from '../src/main/templates/music-director'
import { planNews } from '../src/main/templates/news/plan'
import { speechGain } from '../src/main/templates/runner'
import { fakeClaude, type FakeTurn } from './helpers/fake-claude'

const r3 = (v: number): number => Math.round(v * 1000) / 1000
const S = (us: number): number => us / 1e6

/** đoạn lời: mỗi chữ 0.25s, cách nhau 0.05s */
function chunk(t0: number, text: string, extra: Partial<TranscriptChunk> = {}): TranscriptChunk {
  const words = text.split(/\s+/).map((t, i) => ({ t, s: r3(t0 + i * 0.3), e: r3(t0 + i * 0.3 + 0.25) }))
  return { in: t0, out: words[words.length - 1].e, text, words, meanP: 0.9, flags: [], ...extra }
}

const KHO = 'Trời ơi cả kho hàng ướt sũng hết rồi mọi người ơi' // 12 chữ: 0.5 → 4.05
const NOI = 'Nồi chiên không dầu này tui xả giá một trăm chín chín nghìn thôi' // 14 chữ: 5 → 9.15
const MAY = 'Máy xay sinh tố giá sốc luôn nha cả nhà' // 10 chữ: 1 → 3.95

function speechClips(): SpeechClip[] {
  return [
    { id: 'c1', name: 'C001.MP4', durationSec: 12, order: 0, subject: 'người đàn ông trong kho', transcript: [chunk(0.5, KHO), chunk(5, NOI)] },
    { id: 'c2', name: 'C002.MP4', durationSec: 10, order: 1, transcript: [chunk(1, MAY), chunk(6, 'ừm ờ ừm', { flags: ['hallucination'] })] },
    { id: 'c3', name: 'C003.MP4', durationSec: 8, order: 2, transcript: [] },
  ]
}

const memCache = (): BrainCache & { map: Map<string, unknown> } => {
  const map = new Map<string, unknown>()
  return { map, get: async <T,>(k: string) => (map.get(k) as T) ?? null, set: async (k, v) => void map.set(k, v) }
}

const claudeOf = (meter = new UsageMeter()) => ({ apiKey: 'sk-test', model: 'claude-opus-5-5', meter })
const json = (v: unknown): FakeTurn => ({ content: [{ type: 'text', text: JSON.stringify(v) }] })

afterEach(() => setClaudeFactory(null))

describe('bắt mép từ + kiểm tra cách cắt', () => {
  it('đoạn bắt vào mép từ, đệm 0.08s nhưng không lấn sang từ bên cạnh', () => {
    const c1 = speechClips()[0]
    const a = snapToWords(c1, 5.2, 6.0)!
    expect(a.text).toBe('Nồi chiên không dầu')
    expect(a.in).toBeCloseTo(4.92, 2) // 5 − 0.08 (từ trước kết thúc ở 4.05)
    expect(a.out).toBeCloseTo(6.2, 2) // 6.15 + 0.08 nhưng từ sau bắt đầu ở 6.2
    // cắt giữa chữ «Nồi» → bỏ «Nồi», không lấn vào nó
    const b = snapToWords(c1, 5.35, 6.0)!
    expect(b.text.startsWith('chiên')).toBe(true)
    expect(b.in).toBeCloseTo(5.25, 2)
    // đoạn bị cờ bịa lời không có chữ
    expect(snapToWords(speechClips()[1], 6, 7)).toBeNull()
  })

  it('căn theo lời Claude chép nguyên văn: mốc đoán lệch vẫn ra đúng chữ đầu / chữ cuối, không dính chữ lửng', () => {
    const c1 = speechClips()[0]
    // NOI: Nồi 5–5.25 … giá 7.1–7.35, một 7.4 … chín 8.0–8.25
    expect(alignQuote(c1, 5.4, 8.1, 'Nồi chiên KHÔNG dầu, này tui xả giá!')).toEqual({ a: 5, b: 7.35 })
    // mốc đoán theo cách cũ kéo thêm «một trăm chín» và mất «Nồi»
    expect(snapToWords(c1, 5.4, 8.1)!.text).toBe('chiên không dầu này tui xả giá một trăm chín')
    const cut = cleanCut([{ clip: 'c1', from: 5.4, to: 8.1, say: 'Nồi chiên không dầu này tui xả giá' }], speechClips(), 20, () => undefined)
    expect(cut.segments[0]).toMatchObject({ text: 'Nồi chiên không dầu này tui xả giá', in: 4.92, out: 7.4 })
    // lời chép không khớp → theo mốc from/to như cũ
    expect(alignQuote(c1, 5.4, 8.1, 'hoàn toàn khác hẳn câu kia')).toBeNull()
    const off = cleanCut([{ clip: 'c1', from: 5.2, to: 6.0, say: 'hoàn toàn khác hẳn câu kia' }], speechClips(), 20, () => undefined)
    expect(off.segments[0].text).toBe('Nồi chiên không dầu')
  })

  it('bỏ clip lạ / đoạn quá ngắn / trùng / lời bịa; (0.9.6) chữ tóm ý Claude trả về bị bỏ qua', () => {
    const warn: string[] = []
    const raw = [
      { clip: 'c9', from: 1, to: 3 },
      { clip: 'c1', from: 0.5, to: 3.9, line1: 'KHO HÀNG', line2: 'ƯỚT SŨNG' },
      { clip: 'c1', from: 1, to: 2 },
      { clip: 'c2', from: 1, to: 1.2 },
      { clip: 'c2', from: 6, to: 7 },
    ]
    const cut = cleanCut(raw, speechClips(), 20, (m) => warn.push(m))
    expect(cut.segments).toHaveLength(1)
    expect(cut.segments[0]).toMatchObject({ clipId: 'c1', text: KHO })
    expect(cut.segments[0]).not.toHaveProperty('caption')
    expect(cut.sec).toBeCloseTo(cut.segments[0].out - cut.segments[0].in, 2)
    expect(warn.join(' ')).toMatch(/clip không có/)
    expect(warn.join(' ')).toMatch(/Bỏ 3 đoạn/)
  })

  it('dài quá mục tiêu nhiều → bỏ bớt đoạn cuối (vẫn giữ ít nhất ~70% mục tiêu)', () => {
    const warn: string[] = []
    const raw = [
      { clip: 'c1', from: 0.5, to: 4 },
      { clip: 'c1', from: 5, to: 8.9 },
      { clip: 'c2', from: 1, to: 3.9 },
    ]
    const cut = cleanCut(raw, speechClips(), 3, (m) => warn.push(m))
    expect(cut.segments.map((s) => s.clipId)).toEqual(['c1'])
    expect(warn.join(' ')).toMatch(/bỏ 2 đoạn cuối/)
  })

  it('trích lời cho Claude Desktop (nsv_scan_source withSpeech): có mốc giây, bỏ lời bịa, cắt khi quá dài', () => {
    const [c1, c2] = speechClips()
    expect(speechExcerpt(c1.transcript)).toBe(`0.5–4.0: ${KHO} | 5.0–${c1.transcript[1].out.toFixed(1)}: ${NOI}`)
    expect(speechExcerpt(c2.transcript)).toBe(`1.0–4.0: ${MAY}`)
    const short = speechExcerpt(c1.transcript, 70)
    expect(short.length).toBeLessThanOrEqual(75)
    expect(short.endsWith('…')).toBe(true)
  })

  it('không có Claude: chọn theo luật, mỗi bản mở đầu bằng đoạn khác nhau', () => {
    const cuts = rulesCuts(speechClips(), 6, 2)
    expect(cuts).toHaveLength(2)
    const key = (s: SpeechSeg): string => `${s.clipId}@${s.in}`
    expect(key(cuts[0].segments[0])).not.toBe(key(cuts[1].segments[0]))
    for (const c of cuts) {
      expect(c.segments.every((s) => s.clipId !== 'c3')).toBe(true)
      expect(c.sec <= 6 * 1.2 || c.segments.length === 1).toBe(true)
    }
  })
})

describe('Claude chọn lời (Claude giả)', () => {
  const reply = {
    kicker: 'TOANG THẬT RỒI',
    headline: 'Kho hàng ướt sũng, xả giá như cho',
    cuts: [
      {
        segments: [
          { clip: 'c1', say: NOI, fixed: NOI, from: 5, to: 8.9, why: 'câu giá', line1: 'NỒI CHIÊN KHÔNG DẦU', line2: '199K RẺ ĐIÊNG' },
          { clip: 'c2', say: MAY, fixed: MAY, from: 1, to: 3.9, why: 'giá sốc', line1: '', line2: '' },
        ],
      },
      {
        segments: [
          { clip: 'c2', say: MAY, fixed: MAY, from: 1, to: 3.9, why: '', line1: 'MÁY XAY', line2: 'GIÁ SỐC!!!' },
          { clip: 'c1', say: KHO, fixed: KHO, from: 0.5, to: 4, why: '', line1: '', line2: '' },
        ],
      },
    ],
  }
  const input = (o: Partial<PickSpeechInput> = {}): PickSpeechInput => ({ hook: 'Phạm Thoại đứng hình vì cả kho hàng ướt sũng', needHeadline: true, targetSec: 8, count: 2, clips: speechClips(), ...o })

  it('đọc kết quả Claude: 2 bản, nhãn + tít, không chữ tóm ý; prompt chỉ gồm lời dùng được; có tính tiền', async () => {
    const fake = fakeClaude(() => json(reply))
    setClaudeFactory(fake.factory)
    const meter = new UsageMeter()
    const plan = await pickSpeech(input(), { claude: claudeOf(meter), cache: memCache() })
    expect(plan.by).toBe('claude')
    expect(plan.cuts).toHaveLength(2)
    // lời Claude cũ (cache) còn line1 / line2 → bỏ qua, không thành chữ trên hình
    expect(plan.cuts[0].segments[0]).toMatchObject({ clipId: 'c1', text: NOI })
    expect(plan.cuts.flatMap((c) => c.segments).some((x) => 'caption' in x)).toBe(false)
    expect(plan.cuts[1].segments[0].clipId).toBe('c2')
    expect(plan.kicker).toBe('TOANG THẬT RỒI')
    expect(plan.headline).toMatch(/ướt sũng/)
    expect(fake.requests).toHaveLength(1)
    const body = fake.requests[0].body as { model: string; output_config?: { format?: { type: string } }; messages: { content: string }[] }
    expect(body.model).toBe('claude-opus-5-5')
    expect(body.output_config?.format?.type).toBe('json_schema')
    const prompt = body.messages[0].content
    expect(prompt).toContain('[c1]')
    expect(prompt).toContain(NOI)
    expect(prompt).not.toContain('[c3]') // không có lời
    expect(prompt).not.toContain('ừm ờ') // lời bịa
    expect(prompt).not.toMatch(/tóm ý|line1/)
    expect(meter.totals.calls).toBe(1)
  })

  it('cache: dựng lại cùng lời + hook không gọi Claude lần nữa; không cần tít thì không lấy nhãn/tít', async () => {
    const fake = fakeClaude(() => json(reply))
    setClaudeFactory(fake.factory)
    const cache = memCache()
    const a = await pickSpeech(input(), { claude: claudeOf(), cache })
    const b = await pickSpeech(input(), { claude: claudeOf(), cache })
    expect(fake.requests).toHaveLength(1)
    expect(b.cuts).toEqual(a.cuts)
    const c = await pickSpeech(input({ needHeadline: false, headline: 'Tít có sẵn' }), { claude: claudeOf(), cache })
    expect(fake.requests).toHaveLength(2)
    expect(c.kicker).toBeUndefined()
    expect(c.headline).toBeUndefined()
  })

  it('Claude lỗi → chọn theo luật + cảnh báo; chưa kết nối Claude → theo luật; không có lời → báo lỗi rõ', async () => {
    setClaudeFactory(fakeClaude(() => ({ status: 500 })).factory)
    const e = await pickSpeech(input(), { claude: claudeOf() })
    expect(e.by).toBe('rules')
    expect(e.warnings.join(' ')).toMatch(/Claude chọn lời lỗi/)
    const n = await pickSpeech(input(), { claude: null })
    expect(n.by).toBe('rules')
    expect(n.cuts.length).toBe(2)
    expect(n.warnings.join(' ')).toMatch(/Chưa kết nối Claude/)
    await expect(pickSpeech(input({ clips: [speechClips()[2]] }), { claude: null })).rejects.toThrow(/Không nghe được lời nói/)
  })
})

function track(i: number, mood: MusicMood, o: Partial<LibTrack> = {}): LibTrack {
  return { path: `/m/t${i}.mp3`, title: `Track ${i}`, durationSec: 120, bpm: 110, mood, scores: { [mood]: 0.8 } as LibTrack['scores'], source: 'library', naturalEnd: true, energy: 0.6, ...o }
}

describe('Claude chọn nhạc theo hook (Claude giả)', () => {
  const brief = { hook: 'Phạm Thoại đứng hình vì hộp quà bí ẩn', bodyForm: 'speech' as const, totalSec: 30, count: 2, card: true }
  const cands = [track(1, 'dramatic', { tags: ['suspense', 'dark'] }), track(2, 'dramatic'), track(3, 'happy')]
  const reply = {
    mood: 'dramatic',
    ranked: [
      { n: 2, why: 'hồi hộp, nền đều' },
      { n: 9, why: 'không có' },
      { n: 2, why: 'trùng' },
      { n: 1, why: 'tối, có cao trào' },
    ],
    queries: ['suspense tension', ' ', 'dark mystery pulse', 'heartbeat', 'thừa'],
    hookSfx: 'tape-stop',
    why: 'Không khí hồi hộp kiểu bóc phốt',
    kicker: 'BIẾN CĂNG',
    headline: 'Phạm Thoại đứng hình khi mở hộp quà',
  }

  it('xếp hạng theo Claude (bỏ số lạ, bỏ trùng), câu tìm Openverse, tiếng mở màn, nhãn + tít khi cần', async () => {
    const fake = fakeClaude(() => json(reply))
    setClaudeFactory(fake.factory)
    const pick = await pickMusic(brief, cands, { claude: claudeOf(), cache: memCache() })
    expect(pick.by).toBe('claude')
    expect(pick.ranked.map((r) => r.path)).toEqual(['/m/t2.mp3', '/m/t1.mp3'])
    expect(pick.queries).toEqual(['suspense tension', 'dark mystery pulse', 'heartbeat'])
    expect(pick.hookSfx).toBe('tape-stop')
    expect(pick.kicker).toBe('BIẾN CĂNG')
    expect(pick.headline).toMatch(/hộp quà/)
    const prompt = (fake.requests[0].body.messages as { content: string }[])[0].content
    expect(prompt).toContain('#1 "Track 1"')
    expect(prompt).toContain('thể loại: suspense, dark')
    expect(prompt).toContain(brief.hook)
    expect(prompt).toMatch(/LỜI NÓI THẬT/)
  })

  it('người dùng chọn mood → giữ mood đó; không cần tít → không lấy nhãn/tít; không có Claude → đoán mood theo hook', async () => {
    setClaudeFactory(fakeClaude(() => json(reply)).factory)
    const pick = await pickMusic({ ...brief, mood: 'epic', card: false }, cands, { claude: claudeOf() })
    expect(pick.mood).toBe('epic')
    expect(pick.kicker).toBeUndefined()
    expect(musicPrompt({ ...brief, mood: 'epic' }, cands)).toMatch(/Người dùng chọn không khí: epic/)
    const rules = await pickMusic({ ...brief, hook: 'Xả kho giá sốc, nồi chiên chỉ 199K' }, cands, { claude: null })
    expect(rules).toMatchObject({ by: 'rules', mood: 'happy', ranked: [], queries: [] })
  })

  it('(0.13) không khí đã chốt: ghi vào lời dặn Claude, Claude chọn khác phía thì giữ mood đã chốt; không có Claude cũng theo', async () => {
    const gas = { ...brief, hook: 'Liên tiếp những vụ nổ bình gas', kind: 'Kiến thức', lean: { mood: 'dramatic' as const, by: 'topic' as const }, vibe: 'Video tin tức an toàn' }
    const prompt = musicPrompt(gas, cands)
    expect(prompt).toContain('kiểu Kiến thức')
    expect(prompt).toContain('tai nạn / cảnh báo an toàn → nhạc phải căng')
    expect(prompt).toContain('Video tin tức an toàn')
    expect(musicPrompt({ ...gas, lean: { mood: 'happy', by: 'sample' } }, cands)).toContain('đúng không khí happy')
    expect(musicPrompt({ ...gas, mood: 'epic' }, cands)).not.toContain('nhạc phải')
    setClaudeFactory(fakeClaude(() => json({ ...reply, mood: 'happy' })).factory)
    expect((await pickMusic(gas, cands, { claude: claudeOf() })).mood).toBe('dramatic')
    setClaudeFactory(fakeClaude(() => json({ ...reply, mood: 'news' })).factory)
    expect((await pickMusic(gas, cands, { claude: claudeOf() })).mood).toBe('news')
    expect((await pickMusic({ ...gas, hook: 'Mẹo hay' }, cands, { claude: null })).mood).toBe('dramatic')
  })

  it('(0.13) chuyện tai nạn / cảnh báo → kịch tích; mẫu vui thì giữ vui; người dùng chọn thì theo', () => {
    const head = 'Liên tiếp những vụ nổ bình gas gần đây khiến nhiều gia đình hoang mang'
    expect(alarming(head)).toBe(true)
    expect(alarming('Cach phong tranh no gas trong bep')).toBe(true)
    // «canh bào ngư» không phải «cảnh báo»; một từ nhẹ chưa đủ
    expect(alarming('Cách nấu canh bào ngư')).toBe(false)
    expect(alarming('3 thói quen nguy hiểm khi dùng bếp từ')).toBe(false)
    expect(alarming('3 thói quen nguy hiểm khi dùng bếp', 'Đã có tai nạn, nhiều người nhập viện')).toBe(true)
    expect(alarming('Khoai chiên lúc nào cũng khô?', 'Đừng xếp đầy khay')).toBe(false)
    expect(moodLean({ head, sample: 'news' })).toEqual({ mood: 'dramatic', by: 'topic' })
    expect(moodLean({ head: 'Khoai chiên bị khô', sample: 'news' })).toEqual({ mood: 'news', by: 'sample' })
    expect(moodLean({ head, sample: 'happy' })).toEqual({ mood: 'happy', by: 'sample' })
    expect(moodLean({ head, user: 'calm', sample: 'news' })).toEqual({ mood: 'calm', by: 'user' })
    expect(moodLean({ head: 'Khoai chiên bị khô' })).toBeNull()
  })

  it('(0.13) kho CapCut trước, thiếu bài hợp mới lấy bài của app; không bao giờ đưa bài vui cho chuyện căng', () => {
    const cc = (i: number, title: string, mood: MusicMood = 'happy') => track(i, mood, { source: 'capcut', title })
    const lib = [cc(1, 'Cute life', 'news'), cc(2, 'Cinema Trailer01'), cc(3, 'Power Up'), track(4, 'dramatic', { source: 'openverse', manual: true }), track(5, 'dramatic', { manual: true })]
    const names = (mood: MusicMood | null, need: number, own = lib) => musicPool(own, mood, need).tracks.map((t) => t.path)
    expect(names('dramatic', 1)).toEqual(['/m/t2.mp3', '/m/t5.mp3'])
    expect(names('dramatic', 3)).toEqual(['/m/t2.mp3', '/m/t5.mp3', '/m/t4.mp3'])
    expect(names('dramatic', 1, lib.slice(0, 1).concat(lib[3]))).toEqual(['/m/t4.mp3'])
    expect(musicPool([lib[0], lib[2]], 'dramatic', 1)).toEqual({ tracks: [lib[2]], sure: false })
    expect(names('happy', 1)).toEqual(['/m/t1.mp3'])
    // chưa chốt không khí → cả kho như cũ
    expect(names(null, 1)).toHaveLength(5)
    expect(names(null, 1, lib.slice(3))).toHaveLength(2)
  })

  it('Claude lỗi → về chọn theo mood, có cảnh báo', async () => {
    setClaudeFactory(fakeClaude(() => ({ status: 500 })).factory)
    const pick = await pickMusic(brief, cands, { claude: claudeOf() })
    expect(pick.by).toBe('rules')
    expect(pick.warning).toMatch(/Claude chọn nhạc lỗi/)
  })

  it('đoán mood theo lời hook kiểu hóng biến / săn sale / cảm động', () => {
    expect(guessMood('Phạm Thoại đứng hình vì hộp quà')).toBe('dramatic')
    expect(guessMood('CHẤN ĐỘNG: toang thật rồi')).toBe('dramatic')
    // chủ đề tai nạn: không rơi vào nhạc vui dù mẫu Kiến thức mặc định vui
    expect(guessMood('Liên tiếp những vụ nổ bình gas khiến nhiều gia đình hoang mang', 'happy')).toBe('dramatic')
    expect(guessMood('Xả kho giá sốc, nồi chiên chỉ 199K')).toBe('happy')
    expect(guessMood('Khoảnh khắc cảm động: nhân viên rơi nước mắt')).toBe('calm')
    expect(guessMood('Một câu không có gì đặc biệt')).toBe('dramatic')
    // (0.10) mẫu Kiến thức / Beauty: không rõ → nhạc tươi; có từ khoá thì vẫn theo từ khoá
    expect(guessMood('Một câu không có gì đặc biệt', 'happy')).toBe('happy')
    expect(guessMood('Khoảnh khắc cảm động: nhân viên rơi nước mắt', 'happy')).toBe('calm')
  })

  it('danh sách ứng viên ≤ 40 bài, đủ các mood, ưu tiên bài đủ dài', () => {
    const moods: MusicMood[] = ['dramatic', 'happy', 'calm']
    const many = Array.from({ length: 60 }, (_, i) => track(i, moods[i % 3], { durationSec: i % 5 === 0 ? 10 : 120 }))
    const s = shortlist(many, 30)
    expect(s.length).toBe(40)
    expect(new Set(s.map((t) => t.mood)).size).toBe(3)
    expect(s.every((t) => t.durationSec >= 18)).toBe(true)
  })
})

describe('thời lượng thân «giọng của mẫu» + job cũ', () => {
  it('mục tiêu lời = tổng − hook − CTA; dựng theo lời thật thì tổng gần đúng mục tiêu', () => {
    const cta = { on: true, text: 'SĂN NGAY TRÊN LIVE' }
    const target = speechTarget(30, 3, cta)
    expect(target).toBeGreaterThan(20)
    expect(target).toBeLessThan(26)
    const t = sectionTiming({ hookVoiceSec: 3, body: { form: 'speech', speechSec: target }, cta })
    expect(t.error).toBeUndefined()
    expect(t.total).toBeCloseTo(30, 0)
    expect(t.body.start).toBe(t.hook.end)
    expect(t.cta!.start).toBe(t.body.end)
    // lời quá ngắn → thân vẫn tối thiểu
    const short = sectionTiming({ hookVoiceSec: 3, body: { form: 'speech', speechSec: 0.5 }, cta: { on: false } })
    expect(short.body.end - short.body.start).toBeGreaterThanOrEqual(BODY_MIN)
    expect(speechTarget(undefined, 3, { on: false })).toBeGreaterThan(25)
  })

  it('job cũ (không có look / khung tít / mood auto) vẫn đọc được với mặc định mới', () => {
    const old = TemplateJobSchema.parse({ sourceFolders: ['/src'], template: { id: 'news', params: { hook: { text: 'Tin nóng hôm nay' }, durationSec: 30, body: { form: 'music' }, mood: 'news' } } })
    const p = old.template.params as NewsParams
    expect(p.look).toBe('gossip')
    expect(p.hook.card).toEqual({ kicker: 'auto', slot: 'lower' })
    expect(p.mood).toBe('news')
    const fresh = TemplateJobSchema.parse({ sourceFolders: ['/src'], template: { id: 'news', params: { hook: { text: 'Tin nóng hôm nay' }, body: { form: 'speech' } } } })
    expect(fresh.template.params.mood).toBe('auto')
    expect((fresh.template.params as NewsParams).body).toEqual({ form: 'speech' })
    // (0.9.6) job cũ có `captions` vẫn đọc được — trường đó bị bỏ
    const old2 = TemplateJobSchema.parse({ sourceFolders: ['/src'], template: { id: 'news', params: { hook: { text: 'Tin nóng hôm nay' }, body: { form: 'speech', captions: true } } } })
    expect((old2.template.params as NewsParams).body).toEqual({ form: 'speech' })
    expect(fresh.template.params.durationSec).toBeUndefined()
  })
})

// ───────── planner thân «giọng của mẫu» ─────────

const beats = Array.from({ length: 140 }, (_, i) => Math.round(i * 0.5 * 1000) / 1000)
const downbeats = beats.filter((_, i) => i % 4 === 0)

function world(): { clips: ClipInfo[]; media: MediaEntry[] } {
  const clips: ClipInfo[] = []
  const media: MediaEntry[] = []
  for (let i = 0; i < 6; i++) {
    const id = `c${i + 1}`
    const dur = 12
    clips.push({
      id,
      name: `C00${i + 1}.MP4`,
      kind: 'video',
      durationSec: dur,
      order: i,
      highlights: [
        { from: 1, to: 2.6, what: `khoảnh khắc ${i + 1}`, importance: i === 0 ? 5 : 2 + (i % 3), kind: i === 0 ? 'action' : 'detail' },
        { from: 9, to: 10.5, what: `chi tiết ${i + 1}`, importance: 2, kind: 'detail' },
      ],
      motion: null,
    })
    media.push({ id, path: `/src/C00${i + 1}.MP4`, name: `C00${i + 1}.MP4`, kind: 'video', role: 'broll', durationSec: dur, width: 1080, height: 1920, hasAudio: true, codes: [] })
  }
  return { clips, media }
}

const tts = (id: string, text: string, dur: number): MediaEntry => {
  const words = text.split(/\s+/)
  const step = (dur - 0.2) / words.length
  return {
    id,
    path: `/voice/${id}.m4a`,
    name: `${id}.m4a`,
    kind: 'audio',
    role: 'voice',
    durationSec: dur + 0.2,
    hasAudio: true,
    codes: [],
    transcript: [{ in: 0.1, out: dur, text, words: words.map((t, i) => ({ t, s: 0.1 + i * step, e: 0.1 + (i + 1) * step })), flags: [] }],
    tts: { engine: 'fake', voice: 'Adam' },
  }
}

describe('planner thân «giọng của mẫu» → trình dựng', () => {
  const p: NewsParams = TemplateJobSchema.parse({
    sourceFolders: ['/src'],
    template: { id: 'news', params: { hook: { text: 'Phạm Thoại đứng hình vì cả kho hàng ướt sũng' }, body: { form: 'speech' }, cta: { on: true, text: 'SĂN NGAY TRÊN LIVE | 10H - 26.11.26', sfx: 'cine-hit' } } },
  }).template.params as NewsParams

  const build = () => {
    const { clips, media } = world()
    // c1: lời ở 1.0–2.85 (trùng khoảnh khắc mạnh nhất 1–2.6) → hook phải né; c2: lời ở 3–5.4
    const c1Tr = [chunk(1, 'Trời ơi kho hàng ướt hết')]
    const c2Tr = [chunk(3, 'Nồi chiên này xả giá một trăm chín chín')]
    const host = [
      { ...media[0], role: 'host' as const, transcript: c1Tr },
      { ...media[1], role: 'host' as const, transcript: c2Tr },
    ]
    const segs: SpeechSeg[] = [
      { clipId: 'c1', in: 0.92, out: 2.83, text: 'Trời ơi kho hàng ướt hết', gain: 0.5 },
      { clipId: 'c2', in: 2.92, out: 5.43, text: 'Nồi chiên này xả giá một trăm chín chín' },
    ]
    const speechSec = segs.reduce((a, s) => a + s.out - s.in, 0)
    const hook = tts('aiHook', p.hook.text, 3)
    const timing = sectionTiming({ hookVoiceSec: 3.04, body: { form: 'speech', speechSec }, cta: p.cta, beats, downbeats })
    const music = { entry: { id: 'mus1', path: '/m/sus.mp3', name: 'sus.mp3', kind: 'audio', role: 'music', durationSec: 120, hasAudio: true, codes: [] } as MediaEntry, window: { mode: 'peak' as const, segments: [{ in: 20, out: 20 + timing.total }], fadeInSec: 0.1, fadeOutSec: 1.5, endsNaturally: false } }
    const job = TemplateJobSchema.parse({ sourceFolders: ['/src'], template: { id: 'news', params: p } })
    const plan = planNews({
      job,
      params: p,
      mood: 'dramatic',
      card: { kicker: 'CHẤN ĐỘNG', headline: 'Phạm Thoại mất ăn mất ngủ khi cả kho hàng ướt sũng', slot: 'lower' },
      hookSfx: 'tape-stop',
      speech: { segments: segs, media: host },
      jobId: 'j',
      variant: 1,
      seed: 11,
      clips,
      media,
      hook: { entry: hook, text: p.hook.text },
      body: null,
      music,
      timing,
      beats,
      used: new Map(),
      hookUsed: new Set(),
    })
    const r = compileEdl({ edl: plan.edl, spec: plan.spec, index: plan.index, style: BUILTIN_STYLES[0], runId: 't', projectName: 'Tin' })
    return { plan, r, timing, segs }
  }

  it('thân = các đoạn lời làm A-roll giữ tiếng (role host), không B-roll, có phụ đề, nhạc nền nhỏ', () => {
    const { plan, segs } = build()
    const body = plan.edl.scenes.find((s) => s.sceneId === 'body')!
    expect(body.aroll.map((a) => [a.src.mediaId, a.src.in, a.src.out])).toEqual(segs.map((s) => [s.clipId, s.in, s.out]))
    expect(body.broll).toEqual([])
    expect(body.subtitles).toBe(true)
    expect(plan.index.media.find((m) => m.id === 'c1')).toMatchObject({ role: 'host' })
    expect(plan.index.media.find((m) => m.id === 'c3')).toMatchObject({ role: 'broll' })
    expect(plan.takes.lines['body.s1'][0]).toMatchObject({ kind: 'host', mediaId: 'c1' })
    expect(plan.spec.scenes.find((s) => s.id === 'body')!.lines.every((l) => l.delivery === 'host')).toBe(true)
    expect(plan.edl.music!.volume).toBe(0.4)
  })

  it('cân âm lượng lời gốc: đoạn đo to được nhân gain (A-roll → clip host), đoạn chuẩn giữ nguyên', () => {
    const { plan, r } = build()
    const body = plan.edl.scenes.find((s) => s.sceneId === 'body')!
    expect(body.aroll.map((a) => a.gain)).toEqual([0.5, undefined])
    const hosts = r.project.tracks.flatMap((t) => t.clips).filter((c) => c.type === 'video' && c.sceneId === 'body' && c.name?.startsWith('Host'))
    const vv = BUILTIN_STYLES[0].audio.voiceVolume
    expect(hosts.map((c) => (c as { volume: number }).volume)).toEqual([Math.min(4, vv * 0.5), vv])
    // −10 LUFS (livestream to) → giảm ~6 dB; −22 → tăng ~6 dB; kẹp 0.25–2.5; không đo được / gần như im → giữ nguyên
    expect(speechGain(-10)).toBe(0.5)
    expect(speechGain(-22)).toBe(2)
    expect(speechGain(0)).toBe(0.25)
    expect(speechGain(-45)).toBe(2.5)
    expect(speechGain(-16)).toBe(1)
    expect(speechGain(null)).toBeNull()
    expect(speechGain(-70)).toBeNull()
  })

  it('khung tít ở hook (không phụ đề trùng), tiếng mở màn Claude chọn, thân không có chữ AI (chỉ phụ đề), CTA 2 dòng', () => {
    const { plan } = build()
    const hook = plan.edl.scenes.find((s) => s.sceneId === 'hook')!
    expect(hook.graphics[0].graphic).toEqual({ kind: 'newscard', kicker: 'CHẤN ĐỘNG', headline: 'Phạm Thoại mất ăn mất ngủ khi cả kho hàng ướt sũng' })
    expect(hook.graphics[0].slot).toBe('lower')
    expect(hook.subtitles).toBe(false)
    expect(hook.fx[0].kind).toBe('tape-stop')
    const body = plan.edl.scenes.find((s) => s.sceneId === 'body')!
    // (0.9.6) bỏ chữ tóm ý Claude viết — hay đè lên mặt người nói
    expect(body.graphics).toEqual([])
    const cta = plan.edl.scenes.find((s) => s.sceneId === 'cta')!
    expect(cta.graphics[0].graphic).toEqual({ kind: 'punch', line1: 'SĂN NGAY TRÊN LIVE | 10H - 26.11.26' })
  })

  it('hook né cảnh đã dùng làm A-roll', () => {
    const { plan, segs } = build()
    const hook = plan.edl.scenes.find((s) => s.sceneId === 'hook')!
    expect(hook.broll.length).toBeGreaterThan(0)
    for (const b of hook.broll) for (const s of segs) if (b.src.mediaId === s.clipId) expect(b.src.out <= s.in + 0.05 || b.src.in >= s.out - 0.05).toBe(true)
  })

  it('trình dựng: tổng đúng thời lượng, lời mẫu có phụ đề, khung tít thành chữ, thân không chữ AI, không lỗi chặn', () => {
    const { plan, r, timing } = build()
    const main = r.project.tracks.find((t) => t.role === 'main')!.clips.slice().sort((a, b) => a.start - b.start)
    expect(S(clipEnd(main[main.length - 1]))).toBeCloseTo(timing.total, 1)
    const texts = r.project.tracks.flatMap((t) => t.clips).filter((c): c is TextClip => c.type === 'text')
    expect(texts.some((c) => c.kind === 'subtitle' && c.sceneId === 'body')).toBe(true)
    expect(texts.filter((c) => c.sceneId === 'hook' && c.kind === 'subtitle')).toEqual([])
    expect(texts.some((c) => c.sceneId === 'hook' && /KHO HÀNG ƯỚT SŨNG/i.test(c.text))).toBe(true)
    expect(texts.filter((c) => c.sceneId === 'body' && c.kind !== 'subtitle')).toEqual([])
    const qa = qaCheck({ edl: plan.edl, spec: plan.spec, index: plan.index, takes: plan.takes, compiled: r })
    expect(qa.filter((q) => q.severity === 'block')).toEqual([])
  })
})

describe('bỏ lần quay lặp / nói vấp trong thân «giọng của mẫu»', () => {
  // lời thật từ lần chạy 0.9 (clip Teaser Magic): C5009 nói vấp rồi nói lại, C5010 là lần quay trọn của cùng câu
  const seg = (clip: string, text: string): { clip: string; text: string } => ({ clip, text })
  const real = [
    seg('C5029', 'Hãy làm sữa hạt chỉ tầm 900k, nồi chiên không dầu chỉ tầm 1 triệu tư, bếp hồng ngoài chỉ tầm 700k, mua sắm thả ga mà lại còn có quà mang về.'),
    seg('C5008', 'Black Friday, đại tiệc siêu xeo lớn nhất năm của Magic chính thức đổ bỡ!'),
    seg('C5009', 'Mày làm sửa hẹt'),
    seg('C5009', 'Máy làm sữa hạt 1 triệu rưỡi Chỉ còn 900 Nồi chiên không dầu 1 triệu'),
    seg('C5010', 'Máy làm sữa hạt 1 triệu rưỡi chỉ còn 900 Nồi chiên không dầu 2 triệu rưỡi chỉ còn 1 triệu tư'),
  ]

  it('giữ lần nói trọn nhất, bỏ câu vấp và lần quay thiếu', () => {
    const r = dropRepeatedTakes(real)
    expect(r.dropped).toBe(2)
    expect(r.kept.map((x) => x.clip)).toEqual(['C5029', 'C5008', 'C5010'])
  })

  it('câu chỉ khác con số là hai ý khác nhau; câu quá ngắn không xét', () => {
    const r = dropRepeatedTakes([seg('a', 'Bếp hồng ngoại giá chỉ còn 700k'), seg('b', 'Nồi chiên không dầu giá chỉ còn 900k hôm nay'), seg('c', 'Giá sốc')])
    expect(r.dropped).toBe(0)
    // mẩu câu (≥ 3 chữ) nằm trọn trong câu khác → thừa, bỏ
    expect(dropRepeatedTakes([seg('a', 'Giá chỉ còn'), seg('b', 'Nồi chiên giá chỉ còn 900k')]).kept.map((x) => x.clip)).toEqual(['b'])
  })
})

describe('phụ đề lời mẫu: Claude sửa chữ máy nghe sai', () => {
  it('nhận bản sửa chính tả; không nhận khi đổi số, viết lại câu hoặc dài / ngắn hẳn', () => {
    const heard = 'Black Friday, đại tiệc siêu xeo lớn nhất năm của Magic chính thức đổ bỡ!'
    expect(acceptFix(heard, 'Black Friday, đại tiệc siêu sale lớn nhất năm của Magic chính thức đổ bộ!')).toBe('Black Friday, đại tiệc siêu sale lớn nhất năm của Magic chính thức đổ bộ!')
    expect(acceptFix('Muốn săn đi hơi, muốn nhận quà xịn', 'Muốn săn deal hời, muốn nhận quà xịn')).toBe('Muốn săn deal hời, muốn nhận quà xịn')
    // giữ con số: 900 → 700 là đổi ý
    expect(acceptFix('Máy làm sữa hạt chỉ còn 900', 'Máy làm sữa hạt chỉ còn 700')).toBeNull()
    // viết lại câu / thêm ý
    expect(acceptFix('bếp hồng ngoài chỉ tầm 700k', 'Mua ngay bếp hồng ngoại xịn giá chỉ 700k tại showroom Magic hôm nay')).toBeNull()
    expect(acceptFix('Hôm nay trời rất đẹp quá', 'Giảm giá sốc toàn bộ cửa hàng')).toBeNull()
    // không sai / trống → không có bản sửa
    expect(acceptFix(heard, heard)).toBeNull()
    expect(acceptFix(heard, '')).toBeNull()
    expect(acceptFix(heard, undefined)).toBeNull()
  })

  it('đoạn căn được đúng chữ → phụ đề theo bản sửa; lời nghe (mốc karaoke) giữ nguyên', () => {
    const cut = cleanCut(
      [{ clip: 'c1', from: 5.4, to: 8.1, say: 'Nồi chiên không dầu này tui xả giá', fixed: 'Nồi chiên không dầu này tôi xả giá' }],
      speechClips(),
      20,
      () => undefined,
    )
    expect(cut.segments[0]).toMatchObject({ text: 'Nồi chiên không dầu này tui xả giá', shown: 'Nồi chiên không dầu này tôi xả giá' })
    // không căn được chữ (lấy theo mốc giây) → không dùng bản sửa (có thể lệch chữ)
    const off = cleanCut([{ clip: 'c1', from: 5.2, to: 6.0, say: 'hoàn toàn khác hẳn câu kia', fixed: 'hoàn toàn khác hẳn câu kìa' }], speechClips(), 20, () => undefined)
    expect(off.segments[0].shown).toBeUndefined()
  })
})
