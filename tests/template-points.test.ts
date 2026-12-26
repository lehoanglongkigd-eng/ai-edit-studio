/** (0.10) Mẫu nhanh theo ý (Kiến thức · Beauty): kịch bản, ghép clip, thẻ chữ, mốc từng ý, trình dựng, form */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MediaEntry } from '@shared/brain/media-index'
import type { MusicMood } from '@shared/music-mood'
import type { TextClip, VisualClip } from '@shared/schema/project'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
import { riskyClaims, strayNumbers } from '@shared/templates/claims'
import type { FootageClient } from '../src/main/ai/providers/types'
import { imagePoints, pointsAsNews, TemplateJobSchema, type PointKind, type PointsParams, type PointsParamsInput } from '@shared/templates/job'
import { sectionTiming } from '@shared/templates/timing'
import { clipEnd, projectDuration } from '@shared/timeline/ops'
import { compileEdl } from '../src/main/brain/compile/compile'
import { qaCheck } from '../src/main/brain/qa/qa'
import { UsageMeter } from '../src/main/brain/claude/client'
import { assignClips, noReplay, type Assigned, type ClipInfo } from '../src/main/templates/grid'
import { cardFile, drawCard } from '../src/main/templates/points/cards'
import { boxHold, firstWords, planPoints, pointBoxSec, pointSpans, spanSlots, type PlannedPoint, type PointsPlanInput } from '../src/main/templates/points/plan'
import { matchClips, pointsNarration, pointsPrompt, relevance, shortTitle, writePoints, type PointsScript } from '../src/main/templates/points/script'
import { isCard, nearPoints, supplyPoints } from '../src/main/templates/points/supply'
import { planOf } from '../src/main/templates/runner'
import { ttsProblem, viVoices } from '@shared/tts-voices'
import { buildPointsJob, emptyPoints, pointsProblems } from '../src/renderer/src/components/templates/points-form'

const reply = vi.hoisted(() => ({ value: null as unknown, prompts: [] as string[] }))
vi.mock('../src/main/brain/claude/client', async (orig) => ({
  ...(await orig<typeof import('../src/main/brain/claude/client')>()),
  claudeClient: () => ({
    messages: {
      parse: async (q: { messages: { content: string }[] }) => {
        reply.prompts.push(q.messages[0].content)
        return { model: 'claude-test', usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: 'end_turn', parsed_output: reply.value }
      },
    },
  }),
}))

const dir = mkdtempSync(join(tmpdir(), 'nsv-points-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
beforeEach(() => void (reply.prompts.length = 0))

const clip = (id: string, name: string, order: number, durationSec = 8): ClipInfo => ({
  id,
  name,
  kind: 'video',
  durationSec,
  order,
  highlights: [
    { from: 0.5, to: 2.5, what: name.replace(/\.\w+$/, '').replace(/-/g, ' '), importance: 3, kind: 'detail' },
    { from: 4, to: 6, what: 'cận cảnh', importance: 2, kind: 'detail' },
  ],
  motion: null,
})
const entry = (c: ClipInfo): MediaEntry => ({ id: c.id, path: `/src/${c.name}`, name: c.name, kind: 'video', role: 'broll', durationSec: c.durationSec, width: 1080, height: 1920, hasAudio: false, codes: [] })
const CLIPS = [clip('a', 'xếp chồng khoai.mp4', 0), clip('b', 'xịt dầu lên khoai.mp4', 1), clip('c', 'lắc rổ chiên.mp4', 2), clip('d', 'bếp nhà.mp4', 3)]

const POINTS = [
  { label: 'Lỗi 1', title: 'Xếp chồng khoai', say: 'Xếp chồng khoai làm hơi nóng không tới được mặt dưới.' },
  { label: 'Lỗi 2', title: 'Quên xịt dầu', say: 'Quên xịt dầu nên vỏ khoai khô và cứng.' },
  { label: 'Lỗi 3', title: 'Không lắc rổ', say: 'Không lắc rổ giữa chừng thì miếng vàng miếng trắng.' },
]
const params = (o: Partial<PointsParamsInput> = {}, id: PointKind = 'knowledge'): PointsParams =>
  TemplateJobSchema.parse({ sourceFolders: ['/src'], template: { id, params: { topic: 'Khoai chiên bị khô', ...o } } }).template.params as PointsParams

const tts = (id: string, text: string, dur: number, words = text.split(/\s+/)): MediaEntry => {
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
    tts: { engine: 'fake', voice: 'x' },
  }
}

describe('soát lời', () => {
  it('bắt chữ quảng cáo quá mức, không bắt nhầm chữ thường', () => {
    expect(riskyClaims('Máy trị nám dứt điểm, hiệu quả 100%, tốt nhất hiện nay')).toEqual(expect.arrayContaining(['trị nám', 'dứt điểm', '100%', 'tốt nhất']))
    expect(riskyClaims('Bình chữa cháy có giá trị sử dụng 5 năm, chính trị viên, sấy nhẹ tay')).toEqual([])
  })
  it('số không có trong thông tin → báo; số đếm ý và số khác cách viết thì không', () => {
    expect(strayNumbers('3 lỗi hay gặp. Bước 2: chỉnh 180 độ trong 1.500 giây', ['180 độ', '1500'])).toEqual([])
    expect(strayNumbers('Gió 22 m/s, tiết kiệm 35%', ['gió 22 m/s'])).toEqual(['35'])
  })
})

describe('kịch bản', () => {
  it('ghép clip theo chữ trùng, mỗi clip một ý; hết clip thì rỗng', () => {
    expect(matchClips(POINTS, CLIPS)).toEqual([['a'], ['b'], ['c']])
    expect(matchClips(POINTS, [])).toEqual([[], [], []])
    expect(matchClips(POINTS, [CLIPS[3]])).toEqual([['d'], [], []])
  })
  it('tít ngắn cắt ở ranh giới từ', () => {
    expect(shortTitle('Khoai chiên khô.')).toBe('Khoai chiên khô')
    const t = shortTitle('Đồ chiên lúc nào cũng khô và cứng dù bạn đã làm đúng công thức', 30)
    expect(t.length).toBeLessThanOrEqual(30)
    expect('Đồ chiên lúc nào cũng khô và cứng dù bạn'.startsWith(t)).toBe(true)
  })
  it('không có Claude: cần tự ghi; đã ghi thì giữ nguyên chữ', async () => {
    await expect(writePoints('knowledge', params(), CLIPS, '', { claude: null })).rejects.toThrow('kết nối Claude')
    const s = await writePoints('knowledge', params({ hook: 'Khoai chiên lúc nào cũng khô?', points: POINTS }), CLIPS, '', { claude: null })
    expect(s.by).toBe('user')
    expect(s.points.map((p) => p.say)).toEqual(POINTS.map((p) => p.say))
    expect(s.ending).toBe('')
    expect(pointsNarration(s)).toBe(POINTS.map((p) => p.say).join(' '))
  })
  it('Claude viết: đổi mã clip về clip thật, bỏ mã lạ, báo số bịa và chữ quá mức', async () => {
    reply.value = {
      hook: 'Tóc khô xơ sau khi sấy?',
      hookTitle: 'Sấy tóc sai cách',
      hookClip: 'c2',
      hookClips: ['c3', 'c99', 'c2'],
      endingClips: ['c1'],
      points: [{ label: 'Bước 1', title: 'Lau khô nhẹ', say: 'Lau nhẹ giúp giảm 47% hư tổn, dứt điểm xơ rối 😀', clips: ['c1', 'c99'], scene: 'lau tóc', sceneEn: 'drying hair' }],
      ending: 'Lưu lại nhé',
      missingInfo: ['công suất máy'],
    }
    const s = await writePoints('beauty', params({ facts: 'Máy sấy 1600W' }, 'beauty'), CLIPS, '', { claude: { apiKey: 'x', model: 'claude-test', meter: new UsageMeter() } })
    expect(s).toMatchObject({ hookClip: 'b', hookClips: ['c', 'b'], endingClips: ['a'] })
    expect(s.points[0].clipIds).toEqual(['a'])
    expect(s.points[0].nearIds).toBeUndefined()
    expect(s.points[0].say).not.toContain('😀')
    expect(s.warnings.join('\n')).toMatch(/47/)
    expect(s.warnings.join('\n')).toMatch(/dứt điểm/)
    expect(s.warnings.join('\n')).toMatch(/công suất máy/)
  })
  it('(0.13) nhãn và tít trong hộp: Claude viết, bỏ biểu tượng, vẫn soi chữ quá mức; người dùng tự ghi tít thì dùng tít đó', async () => {
    reply.value = { hook: 'Khoai chiên lúc nào cũng khô?', hookTitle: 'Khoai khô', kicker: 'SỰ THẬT 😱', headline: 'Chiên khoai kiểu này khỏi hẳn khô 100%.', hookClip: null, hookClips: [], endingClips: [], points: POINTS.map((p) => ({ ...p, clips: [], scene: '', sceneEn: '' })), ending: '', missingInfo: [] }
    const claude = { apiKey: 'x', model: 'claude-test', meter: new UsageMeter() }
    const s = await writePoints('knowledge', params(), CLIPS, '', { claude })
    expect(s).toMatchObject({ kicker: 'SỰ THẬT', headline: 'Chiên khoai kiểu này khỏi hẳn khô 100%' })
    expect(s.warnings.join('\n')).toMatch(/100/)
    const mine = await writePoints('knowledge', params({ hookTitle: 'Khoai giòn lâu' }), CLIPS, '', { claude })
    expect(mine.hookTitle).toBe('Khoai giòn lâu')
    expect(mine.headline).toBeUndefined()
  })
  it('(0.15) ý không có clip đúng việc: nhận clip gần nhất Claude chọn, bỏ mã lạ; có clip đúng việc thì không cần', async () => {
    const at = (clips: string[], nearClips?: string[]) => ({ label: 'z', title: 'Tít z', say: 'Lời đọc z.', clips, ...(nearClips ? { nearClips } : {}), scene: '', sceneEn: '' })
    reply.value = { hook: 'Mở đầu', hookTitle: 'Tít', hookClip: null, hookClips: [], endingClips: [], points: [at([], ['c2', 'c99', 'c2']), at(['c1'], ['c3']), at([])], ending: 'Kết', missingInfo: [] }
    const s = await writePoints('knowledge', params(), CLIPS, '', { claude: { apiKey: 'x', model: 'claude-test', meter: new UsageMeter() } })
    expect(s.points.map((p) => [p.clipIds, p.nearIds])).toEqual([[[], ['b']], [['a'], undefined], [[], undefined]])
    expect(pointsPrompt('knowledge', params(), [], '')).toContain('nearClips')
  })
  it('người dùng ghi sẵn các ý + có Claude: chữ giữ nguyên, Claude chỉ ghép clip', async () => {
    reply.value = { hook: 'x', hookTitle: 'Tít', hookClip: null, hookClips: [], endingClips: [], points: POINTS.map((_, i) => ({ label: 'z', title: 'z', say: 'z', clips: [`c${i + 1}`], scene: '', sceneEn: '' })), ending: 'z', missingInfo: [] }
    const s = await writePoints('knowledge', params({ hook: 'Khoai khô?', points: POINTS }), CLIPS, '', { claude: { apiKey: 'x', model: 'claude-test', meter: new UsageMeter() } })
    expect(s.points.map(({ title, say }) => ({ title, say }))).toEqual(POINTS.map(({ title, say }) => ({ title, say })))
    expect(s.points.map((p) => p.clipIds)).toEqual([['a'], ['b'], ['c']])
    expect(s.hook).toBe('Khoai khô?')
    expect(s.ending).toBe('')
  })
  it('đề bài: beauty cấm lời kiểu y tế, chỉ dùng thông tin thật', () => {
    const q = pointsPrompt('beauty', params({ facts: 'Máy sấy 1600W' }, 'beauty'), [], '')
    expect(q).toContain('Máy sấy 1600W')
    expect(q).toContain('đặc trị')
    expect(q).toContain('KHÔNG bịa số liệu')
  })
})

describe('thẻ chữ và cảnh thiếu', () => {
  it('thẻ là PNG đúng khung, cùng tham số cùng file', async () => {
    const small = drawCard('beauty', 0, 54, 96)
    expect(small.subarray(1, 4).toString()).toBe('PNG')
    expect([small.readUInt32BE(16), small.readUInt32BE(20)]).toEqual([54, 96])
    const a = await cardFile(dir, 'knowledge', 0, '9:16')
    expect(readFileSync(a.path).readUInt32BE(16)).toBe(1080)
    expect((await cardFile(dir, 'knowledge', 4, '9:16')).path).toBe(a.path)
    expect((await cardFile(dir, 'knowledge', 1, '9:16')).path).not.toBe(a.path)
  })
  const deps = { dataDir: dir, probe: async () => { throw new Error('không gọi') }, stylePrompt: '' }
  const pts = POINTS.map((p, i) => ({ ...p, clipIds: i === 0 ? ['a'] : [] }))
  it('ý thiếu cảnh → thẻ; chọn «dùng cảnh khác» thì không, trừ khi thư mục trống', async () => {
    const s = await supplyPoints('knowledge', 'card', pts, true, '9:16', deps)
    expect(s.cards).toBe(2)
    expect(s.points.map((p) => p.clipIds[0]).map((x) => isCard(x))).toEqual([false, true, true])
    expect(s.media.every((m) => m.role === 'broll' && m.kind === 'image')).toBe(true)
    expect((await supplyPoints('knowledge', 'reuse', pts, true, '9:16', deps)).cards).toBe(0)
    expect((await supplyPoints('knowledge', 'reuse', pts.map((p) => ({ ...p, clipIds: [] })), false, '9:16', deps)).cards).toBe(3)
  })
  it('(0.15) thiếu cảnh từ hai ý thì lấy cảnh gần nhất Claude chọn; thiếu đúng một ý vẫn là thẻ chữ', async () => {
    const near = pts.map((p, i) => ({ ...p, ...(i ? { nearIds: ['b', 'c'] } : {}) }))
    const s = await supplyPoints('knowledge', 'card', near, true, '9:16', deps)
    expect(s.points.map((p) => p.clipIds)).toEqual([['a'], ['b', 'c'], ['b', 'c']])
    expect(s).toMatchObject({ cards: 0, near: [1, 2], clips: [] })
    // ý nào Claude không tìm được cảnh gần nhất thì vẫn là thẻ
    const mixed = await supplyPoints('knowledge', 'card', [near[0], near[1], pts[2]], true, '9:16', deps)
    expect([mixed.near, mixed.cards, isCard(mixed.points[2].clipIds[0])]).toEqual([[1], 1, true])
    const one = await supplyPoints('knowledge', 'card', [near[0], { ...near[1], clipIds: ['b'] }, near[2]], true, '9:16', deps)
    expect([one.near, one.cards]).toEqual([[], 1])
    // «dùng cảnh khác» thì một ý cũng lấy cảnh gần nhất
    const reuse = await supplyPoints('knowledge', 'reuse', [near[0], { ...near[1], clipIds: ['b'] }, near[2]], true, '9:16', deps)
    expect([reuse.near, reuse.cards]).toEqual([[2], 0])
    // ý sẽ có ảnh AI thì không tính là thiếu
    expect(nearPoints('card', near, [1])).toEqual([])
  })
  it('(0.15) kế hoạch ghi đúng cảnh sẽ lên hình và ý nào là cảnh gần nhất', () => {
    const script: PointsScript = { hook: 'x', hookTitle: 'x', points: pts.map((p, i) => ({ ...p, ...(i ? { nearIds: ['b'] } : {}) })), ending: '', by: 'claude', warnings: [] }
    const shown = (...more: ['off' | 'missing', ('card' | 'reuse' | 'ai')?]) => planOf({ clips: [], topic: '' }, [script], more[0], 0, [], more[1]).script!.points.map((p) => [p.clipIds.join(), Boolean(p.near), Boolean(p.image)])
    expect(shown('off')).toEqual([['a', false, false], ['b', true, false], ['b', true, false]])
    expect(shown('missing')).toEqual([['a', false, false], ['', false, true], ['', false, true]])
    expect(shown('off', 'ai')).toEqual([['a', false, false], ['', false, false], ['', false, false]])
  })
  it('chọn AI mà chưa bật nguồn → thẻ chữ + báo, không tốn phí', async () => {
    const s = await supplyPoints('knowledge', 'ai', pts, true, '9:16', { ...deps, ai: null })
    expect(s.ai.credits + s.ai.usd).toBe(0)
    expect(s.cards).toBe(2)
    expect(s.warnings.join()).toContain('chưa bật nguồn AI')
  })
})

describe('ảnh AI minh hoạ', () => {
  const made: string[] = []
  const client = (source: 'ai-image' | 'ai-video', fail = false): FootageClient => ({
    id: `${source}:thu`,
    source,
    supports: (k) => (source === 'ai-image' ? k === 'image' : k === 'video'),
    generate: async (r) => {
      made.push(`${source}|${r.kind}|${r.promptEn ?? r.prompt}`)
      if (fail) throw new Error('hết tiền')
      return { path: `/ai/${made.length}.png`, kind: r.kind === 'video' ? 'video' : 'image', provider: 'thu', prompt: r.prompt, usage: { usd: 0.05 } }
    },
  })
  const deps = { dataDir: dir, probe: async () => { throw new Error('không đo') }, stylePrompt: '' }
  const pts = POINTS.map((p, i) => ({ ...p, clipIds: i === 0 ? ['a'] : [], scene: `cảnh ${i + 1}`, sceneEn: `scene ${i + 1}` }))
  beforeEach(() => void (made.length = 0))
  it('chỗ thiếu cảnh: chỉ vẽ cho ý không có clip, không gọi nguồn video', async () => {
    const s = await supplyPoints('knowledge', 'card', pts, true, '9:16', { ...deps, ai: { footage: [client('ai-video'), client('ai-image')], maxAi: 1 } }, 'missing')
    expect(made).toEqual(['ai-image|image|scene 2', 'ai-image|image|scene 3'])
    expect(s.points.map((p) => p.clipIds)).toEqual([['a'], ['img_y2'], ['img_y3']])
    expect(s).toMatchObject({ cards: 0, ai: { made: 2, usd: 0.1 } })
  })
  it('mỗi ý một ảnh: ý có cảnh quay giữ nguyên cảnh và thêm ảnh', async () => {
    const s = await supplyPoints('knowledge', 'card', pts, true, '9:16', { ...deps, ai: { footage: [client('ai-image')], maxAi: 1 } }, 'each')
    expect(s.points.map((p) => p.clipIds)).toEqual([['a', 'img_y1'], ['img_y2'], ['img_y3']])
  })
  it('không chọn thì không vẽ; vẽ lỗi hoặc chưa bật nguồn thì báo và dùng thẻ chữ', async () => {
    await supplyPoints('knowledge', 'card', pts, true, '9:16', { ...deps, ai: { footage: [client('ai-image')], maxAi: 6 } })
    expect(made).toEqual([])
    const bad = await supplyPoints('knowledge', 'card', pts, true, '9:16', { ...deps, ai: { footage: [client('ai-image', true)], maxAi: 6 } }, 'missing')
    expect(bad.cards).toBe(2)
    expect(bad.warnings.join()).toContain('hết tiền')
    const none = await supplyPoints('knowledge', 'card', pts, true, '9:16', { ...deps, ai: null }, 'each')
    expect(none.warnings.join()).toContain('Chưa bật nguồn vẽ ảnh AI')
  })
  it('trần số ảnh: ưu tiên ý thiếu cảnh', () => {
    const many = Array.from({ length: 7 }, (_, i) => ({ clipIds: i === 6 ? [] : ['x'] }))
    expect(imagePoints('each', many)).toEqual([0, 1, 2, 3, 4, 6])
    expect(imagePoints('missing', many)).toEqual([6])
    expect(imagePoints('off', many)).toEqual([])
  })
  it('ảnh đã vẽ luôn lên hình đúng ý của nó, cảnh quay vẫn còn', () => {
    const img = (n: number): ClipInfo => ({ ...clip(`img_y${n}`, `${n}.png`, 100 + n, 0), kind: 'image' })
    const clips = [...CLIPS, img(1), img(2), img(3)]
    for (const kind of ['knowledge', 'beauty'] as const) {
      const { plan } = build(kind, { clips, ids: [['a', 'img_y1'], ['b', 'img_y2'], ['c', 'img_y3']], media: clips.map((c) => ({ ...entry(c), kind: c.kind })) })
      const shots = plan.edl.scenes[1].broll.map((x) => x.src.mediaId)
      for (const id of ['img_y1', 'img_y2', 'img_y3', 'a', 'b', 'c']) expect(shots).toContain(id)
      expect(plan.edl.scenes[0].broll.some((x) => x.src.mediaId.startsWith('img_'))).toBe(false)
    }
  })
  it('tự viết mà chưa có tít: Claude đặt tít, lời giữ nguyên; kèm cách kể của video mẫu', async () => {
    reply.value = { hook: 'x', hookTitle: 'Khoai khô', hookClip: null, hookClips: [], endingClips: [], points: POINTS.map((p) => ({ label: 'L', title: `Gọn ${p.label}`, say: 'đổi lời', clips: [], scene: '', sceneEn: '' })), ending: 'x', missingInfo: [] }
    const s = await writePoints('knowledge', params({ hook: 'Khoai khô?', points: POINTS.map((p, i) => ({ ...p, ...(i ? {} : { auto: true }) })) }), CLIPS, '', { claude: { apiKey: 'x', model: 'claude-test', meter: new UsageMeter() }, guide: ['Mở bằng câu hỏi sốc'] })
    expect(s.points.map((p) => p.title)).toEqual(['Gọn Lỗi 1', POINTS[1].title, POINTS[2].title])
    expect(s.points.map((p) => p.say)).toEqual(POINTS.map((p) => p.say))
    expect(reply.prompts.at(-1)).toContain('Mở bằng câu hỏi sốc')
  })
})

describe('mốc từng ý', () => {
  const w = (s: string) => s.split(' ').map((t) => ({ t }))
  it('khớp số chữ → đúng chữ đầu mỗi ý; lệch số chữ → dò chữ trùng gần đó', () => {
    expect(firstWords(w('một hai ba bốn năm sáu'), ['một hai', 'ba bốn năm', 'sáu'])).toEqual([0, 2, 5])
    // giọng đọc tách «180» thành ba chữ
    expect(firstWords(w('chỉnh một trăm tám mươi độ rồi quên xịt dầu nhé'), ['chỉnh 180 độ rồi', 'quên xịt dầu nhé'])).toEqual([0, 7])
  })
  it('không có mốc chữ → chia theo tỉ lệ; luôn tăng dần và phủ hết thân', () => {
    const s = pointSpans([], ['một hai ba', 'bốn', 'năm sáu'], 0, { start: 3, end: 15 })
    expect(s[0].start).toBe(3)
    expect(s.at(-1)!.end).toBe(15)
    s.slice(1).forEach((x, i) => expect(x.start).toBe(s[i].end))
    expect(s.every((x) => x.end > x.start)).toBe(true)
  })
  it('chia shot: không vượt số cảnh có thật, điểm cắt bám nhịp', () => {
    expect(spanSlots({ start: 0, end: 9 }, 2.5, 1, [])).toHaveLength(1)
    const s = spanSlots({ start: 0, end: 9 }, 3, 5, [3.2, 6.1])
    expect(s.map((x) => x.start)).toEqual([0, 3.2, 6.1])
    expect(s.reduce((a, x) => a + x.dur, 0)).toBeCloseTo(9, 2)
  })
})

function build(kind: PointKind, o: { clips?: ClipInfo[]; ids?: string[][]; ending?: string; subtitles?: boolean; media?: MediaEntry[]; cta?: boolean; transitions?: boolean; hookIds?: string[]; endingIds?: string[]; boxed?: { kicker?: string; headline?: string }; mood?: MusicMood; hook?: { text: string; sec: number }; rhythm?: PointsPlanInput['rhythm']; music?: PointsPlanInput['music']; musicVolume?: number } = {}) {
  const clips = o.clips ?? CLIPS
  const p = pointsAsNews(params({ subtitles: o.subtitles ?? true, ...(o.cta ? { cta: { on: true, text: 'Lưu lại nhé' } } : {}) }, kind), { hook: o.hook?.text ?? 'Khoai chiên lúc nào cũng khô?', narration: POINTS.map((x) => x.say).join(' ') })
  const planned: PlannedPoint[] = POINTS.map((x, i) => ({ ...x, clipIds: (o.ids ?? [['a'], ['b'], ['c']])[i] }))
  const ending = o.ending ?? 'Lưu lại để lần sau chiên ngon hơn nhé.'
  const text = [...POINTS.map((x) => x.say), ...(ending ? [ending] : [])].join(' ')
  const hookSec = o.hook?.sec ?? 2.6
  const hook = tts('aiHook', p.hook.text, hookSec)
  const body = tts('aiBody', text, 15)
  const beats = Array.from({ length: 80 }, (_, i) => i * 0.5)
  const timing = sectionTiming({ hookVoiceSec: hookSec, body: { form: 'voice', narrationSec: 15 }, cta: { on: p.cta.on, text: p.cta.text }, beats })
  const plan = planPoints({
    job: TemplateJobSchema.parse({ sourceFolders: ['/src'], template: { id: kind, params: { topic: 'Khoai' } } }),
    jobId: 'job_test',
    params: p,
    variant: 1,
    clips,
    media: o.media ?? clips.map(entry),
    hook: { entry: hook, text: p.hook.text },
    body: { entry: body, text },
    music: o.music ?? null,
    ...(o.musicVolume ? { musicVolume: o.musicVolume } : {}),
    timing,
    beats,
    mood: o.mood ?? 'review',
    seed: 7,
    used: new Map(),
    hookUsed: new Set(),
    kind,
    hookTitle: 'Khoai chiên bị khô',
    points: planned,
    ending,
    ...(o.hookIds ? { hookClipIds: o.hookIds } : {}),
    ...(o.endingIds ? { endingClipIds: o.endingIds } : {}),
    subtitles: o.subtitles ?? true,
    ...(o.transitions === undefined ? {} : { transitions: o.transitions }),
    ...(o.boxed ? { boxed: o.boxed } : {}),
    ...(o.rhythm ? { rhythm: o.rhythm } : {}),
  })
  const r = compileEdl({ edl: plan.edl, spec: plan.spec, index: plan.index, style: BUILTIN_STYLES[0], runId: 't', projectName: 'Khoai' })
  const qa = qaCheck({ edl: plan.edl, spec: plan.spec, index: plan.index, takes: plan.takes, compiled: r })
  expect(qa.filter((q) => q.severity === 'block')).toEqual([])
  return { plan, timing, project: r.project }
}

describe('dựng theo ý', () => {
  const texts = (p: ReturnType<typeof build>['project']) => p.tracks.filter((t) => t.role === 'title').flatMap((t) => t.clips as TextClip[])
  const shots = (p: ReturnType<typeof build>['project']) => p.tracks.filter((t) => t.type === 'video').flatMap((t) => t.clips as VisualClip[]).sort((a, b) => a.start - b.start)

  it.each(['knowledge', 'beauty'] as const)('%s: mỗi ý một tít đúng lúc, hình thuộc đúng clip của ý', (kind) => {
    const { plan, timing, project } = build(kind)
    const titles = texts(project).filter((c) => POINTS.some((p) => p.title === c.text)).sort((a, b) => a.start - b.start)
    expect(titles.map((c) => c.text)).toEqual(POINTS.map((p) => p.title))
    titles.slice(1).forEach((c, i) => expect(c.start).toBeGreaterThanOrEqual(clipEnd(titles[i])))
    const pic = shots(project)
    const nameAt = (us: number) => project.assets.find((a) => a.id === pic.find((c) => c.start <= us && clipEnd(c) > us)?.assetId)?.name
    titles.forEach((c, i) => expect(nameAt(c.start + 400_000)).toBe(CLIPS[i].name))
    expect(projectDuration(project) / 1e6).toBeCloseTo(timing.total, 1)
    expect(plan.edl.template?.id).toBe(kind)
    expect(plan.edl.notes?.[0]).toContain(kind === 'beauty' ? 'Beauty' : 'Kiến thức')
    // hình phủ kín, không khoảng đen
    pic.slice(1).forEach((c, i) => expect(c.start - clipEnd(pic[i])).toBeLessThanOrEqual(2000))
  })

  it('mở đầu và lời kết chỉ lấy đúng clip hợp chuyện, không bốc cảnh khác trong thư mục', () => {
    const extra = [clip('noi1', 'nồi chiên 1.mp4', 50, 20), clip('noi2', 'nồi chiên 2.mp4', 51, 20), clip('no1', 'nổ gas.mp4', 52, 20), clip('bep1', 'bếp từ.mp4', 53, 20)]
    const clips = [...CLIPS, ...extra]
    const long = { clips, ids: [['no1'], ['b'], ['c']] }
    const at = (p: ReturnType<typeof build>['plan'], i: number, from = 0): string[] => p.edl.scenes[i].broll.filter((x) => (x.anchor?.offset ?? 0) >= from).map((x) => x.src.mediaId)
    const picked = build('knowledge', { ...long, hookIds: ['no1', 'bep1'], endingIds: ['bep1'] })
    expect(at(picked.plan, 0).every((x) => ['no1', 'bep1'].includes(x))).toBe(true)
    expect(at(picked.plan, 1).at(-1)).toBe('bep1')
    // hết cảnh mới của ý → bù bằng clip hợp lời nhất, không phải clip nào cũng được
    expect(relevance('cân nhắc bếp từ cho gia đình', extra[3])).toBeGreaterThan(relevance('cân nhắc bếp từ cho gia đình', extra[2]))
    // Claude không chọn → Kiến thức mở đầu bằng cảnh của ý đầu
    expect(new Set(at(build('knowledge', long).plan, 0))).toEqual(new Set(['no1']))
  })

  it('thẻ chữ: tít nằm giữa khung; toàn thẻ (thư mục trống) vẫn dựng được', async () => {
    const s = await supplyPoints('knowledge', 'card', POINTS.map((p) => ({ ...p, clipIds: [] })), false, '9:16', { dataDir: dir, stylePrompt: '', probe: async () => { throw new Error('x') } })
    const { project, plan } = build('knowledge', { clips: s.clips, media: s.media, ids: s.points.map((p) => p.clipIds) })
    expect(shots(project).every((c) => c.type === 'image')).toBe(true)
    expect(plan.edl.scenes[1].graphics.every((g) => g.slot === 'middle')).toBe(true)
    const t = texts(project).find((c) => c.text === POINTS[1].title)!
    expect(t.transform.y).toBeGreaterThan(0.35)
    expect(t.transform.y).toBeLessThan(0.65)
  })

  // lỗi người dùng gặp: clip 4,6 s mà ý dài ~5 s → chiếu 2,69–4,59 rồi chiếu lại 2,46–4,59
  const replays = (pic: VisualClip[]): number => {
    const seen: { id: string; a: number; b: number }[] = []
    let k = 0
    for (const c of pic) {
      if (c.type !== 'video') continue
      const x = { id: c.assetId, a: c.sourceIn, b: c.sourceIn + c.duration * c.speed }
      if (seen.some((s) => s.id === x.id && Math.min(s.b, x.b) - Math.max(s.a, x.a) > 310_000)) k++
      seen.push(x)
    }
    return k
  }
  it.each(['knowledge', 'beauty'] as const)('%s: clip ngắn không bị chiếu lại đoạn vừa chiếu', (kind) => {
    for (const len of [3.2, 4.6, 6]) {
      const clips = [...CLIPS.slice(0, 3).map((c) => ({ ...c, durationSec: len })), { ...CLIPS[3], durationSec: 30 }]
      const { project } = build(kind, { clips })
      const pic = shots(project)
      expect(replays(pic)).toBe(0)
      pic.slice(1).forEach((c, i) => expect(c.start - clipEnd(pic[i])).toBeLessThanOrEqual(2000))
    }
  })
  it('không chiếu lại: chỗ trống của clip → nối dài shot trước (không lấn đoạn khác) → clip khác → đành dùng lại', () => {
    const at = (id: string, start: number, from: number, dur = 2): Assigned => ({ section: 'body', start, dur, clipId: id, in: from, out: from + dur, speed: 1, motion: 'none', key: `${id}@${from}`, what: id })
    const c = (id: string, d: number) => ({ ...clip(id, `${id}.mp4`, 0), durationSec: d })
    const go = (as: Assigned[], cs: ClipInfo[], o = {}) => noReplay(as, cs, { pool: () => ['a'], merge: true, ...o })
    expect(go([at('a', 0, 0), at('a', 2, 0.5)], [c('a', 5)]).assigned.map((x) => x.in)).toEqual([0, 2])
    const one = go([at('a', 0, 0.6), at('a', 2, 0.4)], [c('a', 3)])
    expect(one.assigned).toMatchObject([{ in: 0, out: 3, dur: 4, speed: 0.75 }])
    // shot giữa chỉ được nối trong khoảng trống của nó
    const mid = go([at('a', 0, 0), at('a', 2, 2), at('a', 4, 1)], [c('a', 4.3), c('b', 9)], { spare: () => ['a', 'b'] })
    expect(mid.assigned.map((x) => x.clipId)).toEqual(['a', 'a', 'b'])
    expect(mid.repeats).toBe(0)
    expect(go([at('a', 0, 0), at('a', 2, 0)], [c('a', 2.2)], { keep: new Set([2]) }).repeats).toBe(1)
    // đoạn đã làm lời thật thì tránh
    expect(noReplay([at('a', 0, 0)], [c('a', 6)], { shown: new Map([['a', [{ from: 0, to: 3 }]]]) }).assigned[0].in).toBe(3)
  })
  it('chuyển cảnh ở đầu mỗi ý + giữa ý dài, còn lại cắt thẳng; tắt được', () => {
    const { project, plan } = build('beauty')
    const pic = shots(project)
    const moved = pic.filter((c) => c.transitionIn)
    expect(moved.length).toBeGreaterThanOrEqual(4)
    expect(moved.length).toBeLessThan(pic.length - 2)
    expect(pic[0].transitionIn).toBeUndefined()
    expect(new Set(moved.map((c) => c.transitionIn!.type)).size).toBeGreaterThanOrEqual(3)
    // nhịp gần với dự án người dùng tự dựng
    const len = pic.map((c) => c.duration / 1e6).sort((a, b) => a - b)[Math.floor(pic.length / 2)]
    expect(len).toBeLessThanOrEqual(2)
    expect(len).toBeGreaterThan(0.9)
    expect(plan.edl.scenes[1].broll[0].transitionIn).toBeDefined()
    expect(shots(build('knowledge', { transitions: false }).project).some((c) => c.transitionIn)).toBe(false)
  })

  it('(0.13) tít trong hộp: hộp lớn đứng hết câu đầu rồi nhường phụ đề, mỗi ý một hộp nhỏ rút sau vài giây', () => {
    const hook = { text: 'Liên tiếp những vụ nổ bình gas khiến nhiều gia đình hoang mang. Vậy làm sao để căn bếp nhà mình an toàn hơn?', sec: 8 }
    const { plan, project } = build('knowledge', { boxed: { kicker: 'CHẤN ĐỘNG', headline: 'Nổ bình gas liên tiếp' }, mood: 'dramatic', hook, cta: true })
    const [h, b, c] = plan.edl.scenes
    expect(h.graphics).toMatchObject([{ slot: 'lower', graphic: { kind: 'newsbox', kicker: 'CHẤN ĐỘNG', headline: 'Nổ bình gas liên tiếp' } }])
    // 12 / 23 chữ ≈ nửa lời mở đầu
    expect(h.subtitlesFrom).toBeGreaterThan(3)
    expect(h.subtitlesFrom).toBeLessThan(5.5)
    expect(h.graphics[0].dur).toBeLessThanOrEqual(h.subtitlesFrom!)
    const subs = project.tracks.find((t) => t.role === 'subtitle')!.clips as TextClip[]
    const first = Math.min(...subs.map((x) => x.start)) / 1e6
    expect(first).toBeGreaterThanOrEqual(h.subtitlesFrom! - 0.06)
    expect(first).toBeLessThan(h.subtitlesFrom! + 0.4)
    expect(subs.find((x) => x.start / 1e6 === first)?.text).toMatch(/^Vậy/i)
    // hộp nhỏ từng ý
    expect(b.graphics).toHaveLength(3)
    b.graphics.forEach((g, i) => expect(g).toMatchObject({ slot: 'top', graphic: { kind: 'newsbox', compact: true, kicker: POINTS[i].label, headline: POINTS[i].title } }))
    b.graphics.forEach((g) => expect(g.dur).toBeLessThanOrEqual(4))
    expect(c.graphics[0].graphic).toEqual({ kind: 'newsbox', headline: 'Lưu lại nhé' })
    // chuyện căng: tiếng trầm, không còn tiếng nảy và tiếng chuông
    expect(h.fx[0].kind).toBe('cine-hit')
    expect(b.fx.map((f) => f.kind)).toEqual(expect.arrayContaining(['whoosh-deep', 'hit']))
    expect([...h.fx, ...b.fx].some((f) => f.kind === 'pop' || f.kind === 'ding')).toBe(false)
  })
  it('(0.13) hộp tít: lời mở đầu ngắn thì đứng hết đoạn, không có nhãn thì lấy nhãn theo không khí; thẻ chữ thì hộp ở giữa', async () => {
    const short = build('knowledge', { boxed: {}, mood: 'dramatic' }).plan.edl.scenes[0]
    expect(short.graphics[0].graphic).toMatchObject({ kicker: 'CẢNH BÁO', headline: 'Khoai chiên bị khô' })
    expect(short.subtitles).toBe(false)
    expect(build('knowledge', { boxed: {}, mood: 'happy' }).plan.edl.scenes[0].fx[0].kind).toBe('pop')
    expect(build('beauty', { boxed: {} }).plan.edl.scenes[1].graphics[0].graphic).toMatchObject({ kind: 'newsbox', tone: 'soft' })
    const s = await supplyPoints('knowledge', 'card', POINTS.map((p) => ({ ...p, clipIds: [] })), false, '9:16', { dataDir: dir, stylePrompt: '', probe: async () => { throw new Error('x') } })
    const cards = build('knowledge', { clips: s.clips, media: s.media, ids: s.points.map((p) => p.clipIds), boxed: {} }).plan.edl.scenes[1]
    expect(cards.graphics.every((g) => g.slot === 'middle')).toBe(true)
    expect(cards.graphics[0].dur).toBeGreaterThan(3)
  })
  it('(0.13) mẫu mở đầu cắt nhanh thì đoạn mở đầu cắt nhanh theo; không đủ cảnh hợp lời thì giữ nhịp thường', () => {
    const hook = { text: 'Liên tiếp những vụ nổ bình gas khiến nhiều gia đình hoang mang. Vậy làm sao để căn bếp nhà mình an toàn hơn?', sec: 7 }
    const shotsIn = (o: Parameters<typeof build>[1]): number => build('knowledge', { hook, ...o }).plan.assigned.filter((a) => a.section === 'hook').length
    const slow = { shotSec: 2.6, transPerMin: 6 }
    const usual = shotsIn({ rhythm: slow })
    expect(usual).toBeLessThanOrEqual(3)
    expect(shotsIn({ rhythm: { ...slow, hookShotSec: 1.5 }, hookIds: ['a', 'd'] })).toBeGreaterThan(usual)
    // cắt nhanh thì hai cảnh liền nhau phải khác clip, không thì nhìn như chưa cắt
    const ids = build('knowledge', { hook, rhythm: { ...slow, hookShotSec: 1.5 }, hookIds: ['a', 'd'] }).plan.assigned.filter((a) => a.section === 'hook').map((a) => a.clipId)
    expect(ids.some((x, i) => x === ids[i - 1])).toBe(false)
    // Claude chỉ chọn một clip ngắn cho lời mở đầu: không cắt vụn ra rồi lấy cảnh không liên quan
    const tight = CLIPS.map((c) => (c.id === 'd' ? { ...c, durationSec: 3 } : c))
    expect(shotsIn({ rhythm: { ...slow, hookShotSec: 1.5 }, clips: tight, hookIds: ['d'] })).toBe(usual)
  })
  it('(0.13) một ý có hai clip thì hai cảnh lấy hai clip, kể cả khi một clip có nhiều đoạn mạnh hơn', () => {
    const strong = CLIPS.map((c) => (c.id === 'a' ? { ...c, highlights: c.highlights.map((h) => ({ ...h, importance: 5 as const })) } : c))
    // lời mở đầu lấy clip khác để không đụng tới hai clip của ý 1
    const body = build('knowledge', { clips: strong, ids: [['a', 'd'], ['b'], ['c']], hookIds: ['b', 'c'] }).plan.assigned.filter((x) => x.section === 'body')
    const own = body.slice(0, body.findIndex((x) => x.clipId === 'b')).map((x) => x.clipId)
    expect(new Set(own)).toEqual(new Set(['a', 'd']))
    const slots = [0, 1].map((i) => ({ section: 'body' as const, start: i * 2, dur: 2 }))
    for (let seed = 1; seed <= 12; seed++) expect(new Set(assignClips(slots, [strong[0], strong[3]], { seed, mood: 'news', apart: 4 }).assigned.map((x) => x.clipId)).size).toBe(2)
  })
  it('(0.13) nhạc: có mức đã cân thì dùng mức đó; mở đầu không bị nhỏ riêng vì chỗ đó cũng cần không khí', () => {
    const song: MediaEntry = { id: 'mus', path: '/nhac.mp3', name: 'nhac.mp3', kind: 'audio', role: 'music', durationSec: 60, hasAudio: true, codes: [] }
    const music = { entry: song, window: { segments: [{ in: 0, out: 40 }], fadeInSec: 0.1, fadeOutSec: 1, endsNaturally: false } } as unknown as PointsPlanInput['music']
    const edl = build('knowledge', { music, musicVolume: 0.42, cta: true }).plan.edl
    expect(edl.music!.volume).toBe(0.42)
    expect(edl.music!.keys!.every((k) => k.gain >= 1)).toBe(true)
    expect(build('knowledge', { music }).plan.edl.music!.volume).toBeCloseTo(0.51)
  })
  it('(0.13) hộp đứng bao lâu', () => {
    const w = (n: number, sec: number) => Array.from({ length: n }, (_, i) => ({ t: `chữ${i}`, s: (i * sec) / n, e: ((i + 1) * sec) / n }))
    expect(boxHold(w(10, 4), 'một hai ba. bốn năm sáu bảy tám chín mười.', 0, 4.2)).toBe(4.2)
    expect(boxHold(w(20, 8), `${'a '.repeat(10).trim()}. ${'b '.repeat(10).trim()}.`, 0, 8.2)).toBeCloseTo(3.94, 1)
    expect(boxHold(w(20, 8), 'c '.repeat(20).trim(), 0, 8.2)).toBe(8.2)
    expect(pointBoxSec('Khoá van gas', 8)).toBeCloseTo(2.4, 1)
    expect(pointBoxSec('Khoá van gas', 3)).toBeCloseTo(2.92, 2)
  })

  it('tắt phụ đề / bật câu chốt', () => {
    const off = build('beauty', { subtitles: false }).project
    expect(off.tracks.filter((t) => t.role === 'subtitle').flatMap((t) => t.clips)).toHaveLength(0)
    const on = build('beauty', { cta: true }).project
    const cta = on.tracks.flatMap((t) => t.clips).find((c): c is TextClip => c.type === 'text' && c.text === 'Lưu lại nhé')!
    expect(cta.style.background).toBeUndefined()
    expect(cta.style.uppercase).toBe(false)
    expect(on.tracks.find((t) => t.role === 'subtitle')!.clips.length).toBeGreaterThan(3)
  })
})

describe('giọng', () => {
  it('máy không có giọng Việt → báo chọn Vbee / CapCut, không đọc giọng Anh; form không tự chọn giọng thay người dùng', () => {
    const sys = { type: 'system' as const, voice: '', rate: 1 }
    const none = {} as Parameters<typeof ttsProblem>[1]
    expect(viVoices([{ lang: 'en_US' }, { lang: 'vi_VN' }])).toBe(1)
    expect(ttsProblem(sys, none, 0)).toMatch(/Vbee.*CapCut/)
    expect(ttsProblem(sys, none, 1)).toBeNull()
    expect(ttsProblem({ type: 'capcut' }, none, 0)).toBeNull()
    const d = { ...emptyPoints('beauty'), folders: ['/src'], topic: 'Sấy tóc' }
    expect(d.voice).toBeNull()
    expect(pointsProblems('beauty', d, true).join()).toMatch(/Vbee.*CapCut/)
    expect(pointsProblems('beauty', { ...d, voice: { type: 'capcut' } }, true)).toEqual([])
  })
})

describe('form', () => {
  const d = { ...emptyPoints('knowledge'), folders: ['/src'], voice: { type: 'capcut' as const } }
  it('Claude viết: cần chủ đề + Claude; tự ghi: cần mở đầu + ý đủ tít và lời', () => {
    expect(pointsProblems('knowledge', { ...d, topic: 'Khoai khô' }, true)).toEqual([])
    expect(pointsProblems('knowledge', { ...d, topic: 'Khoai khô' }, false).join()).toContain('Claude')
    const own = { ...d, mode: 'manual' as const, hook: 'Khoai khô?', rows: [{ label: '', title: 'Xếp chồng', say: '' }] }
    expect(pointsProblems('knowledge', own, false)).toEqual(['Ý 1: còn thiếu lời đọc.'])
    const ok = { ...own, rows: [{ label: '', title: 'Xếp chồng', say: 'Đừng xếp chồng khoai.' }, { label: '', title: '', say: '' }] }
    expect(pointsProblems('knowledge', ok, false)).toEqual([])
    const job = TemplateJobSchema.parse(buildPointsJob('knowledge', ok))
    expect((job.template.params as PointsParams).points).toHaveLength(1)
    expect((job.template.params as PointsParams).topic).toBe('Khoai khô?')
  })
  it('đổi sang «Claude viết» thì chữ tự ghi cũ không bị gửi kèm; mặc định không tạo cảnh AI', () => {
    const job = TemplateJobSchema.parse(buildPointsJob('beauty', { ...d, topic: 'Sấy tóc', hook: 'cũ', rows: [{ label: '', title: 'cũ', say: 'cũ cũ' }] }))
    const q = job.template.params as PointsParams
    expect(q.hook).toBe('')
    expect(q.points).toEqual([])
    expect(q.missing).toBe('card')
  })
})
