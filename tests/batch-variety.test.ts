/**
 * (0.9.6) Lượt «mỗi video một hook»: các video không trùng cảnh / thứ tự source / đoạn lời / cảnh mở đầu / nhạc (sổ của
 * lượt), và tít dài quá khung → rút gọn (Claude / luật) + trần số dòng của khung tít, tít chạy chữ.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { buildGraphic } from '@shared/brain/graphics'
import type { TranscriptChunk } from '@shared/brain/media-index'
import { sectionTiming } from '@shared/templates/timing'
import type { JobState, JobVariant, SpeechPick } from '@shared/templates/job'
import { keepsNumbers, rulesCompact, titleFits } from '@shared/templates/title-fit'
import { sec } from '@shared/time'
import { setClaudeFactory, UsageMeter } from '../src/main/brain/claude/client'
import { batchPicks, speechReused } from '../src/main/templates/batch-memory'
import { cleanDirectives, directEdit, directPrompt, type DirectInput } from '../src/main/templates/directives'
import { pickSpeech, rulesCuts, speechPrompt, varyFromBatch, type BrainCache, type PickSpeechInput, type SpeechClip } from '../src/main/templates/editor'
import { assignClips, bodyOrder, cutGrid, type ClipInfo } from '../src/main/templates/grid'
import { compactTitle } from '../src/main/templates/headline'
import { fakeClaude, type FakeTurn } from './helpers/fake-claude'

afterEach(() => setClaudeFactory(null))

const r3 = (v: number): number => Math.round(v * 1000) / 1000
const json = (v: unknown): FakeTurn => ({ content: [{ type: 'text', text: JSON.stringify(v) }] })
const claudeOf = () => ({ apiKey: 'sk-test', model: 'claude-opus-5-5', meter: new UsageMeter() })
const memCache = (): BrainCache => {
  const map = new Map<string, unknown>()
  return { get: async <T,>(k: string) => (map.get(k) as T) ?? null, set: async (k, v) => void map.set(k, v) }
}

function world(n = 8): ClipInfo[] {
  return Array.from({ length: n }, (_, i) => {
    const dur = 6 + (i % 3) * 3
    return {
      id: `c${i + 1}`,
      name: `C00${i + 1}.MP4`,
      kind: 'video' as const,
      durationSec: dur,
      order: i,
      highlights: [
        { from: 1, to: 2.5, what: `hành động ${i + 1}`, importance: i === 3 ? 5 : 2 + (i % 3), kind: i === 3 ? 'action' : 'detail' },
        { from: dur - 3, to: dur - 1.5, what: `chi tiết ${i + 1}`, importance: 2, kind: 'detail' },
      ],
      motion: null,
    }
  })
}
const beats = Array.from({ length: 140 }, (_, i) => r3(i * 0.5))

function job(id: string, batchId: string | undefined, index: number, variants: Partial<JobVariant>[]): JobState {
  return { id, job: { batch: batchId ? { id: batchId, index, total: 3, name: 'x' } : undefined }, variants } as unknown as JobState
}

describe('sổ của lượt (batchPicks)', () => {
  it('gom cảnh / mở đầu / lời / nhạc của các video KHÁC cùng lượt — bỏ chính nó, bỏ lượt khác', () => {
    const v1: Partial<JobVariant> = {
      music: { path: '/m/a.mp3' } as JobVariant['music'],
      picks: { moments: ['c1@1', 'c2@1'], hook: { clipId: 'c1', from: 1 }, speech: [{ clipId: 'c1', in: 0.5, out: 4, text: 'kho' }] },
    }
    const v2: Partial<JobVariant> = { music: { path: '/m/b.mp3' } as JobVariant['music'], picks: { moments: ['c2@1', 'c3@1'], hook: { clipId: 'c3', from: 1 } } }
    const self = job('j2', 'B', 1, [{ picks: { moments: ['c9@1'] } }])
    const all = [job('j1', 'B', 0, [v1]), self, job('j3', 'B', 2, [v2]), job('jx', 'OTHER', 0, [{ picks: { moments: ['c7@1'] } }]), job('jy', undefined, 0, [v1])]
    const m = batchPicks(self, all)
    expect(m.videos).toBe(2)
    expect([...m.moments.entries()].sort()).toEqual([
      ['c1@1', 1],
      ['c2@1', 2],
      ['c3@1', 1],
    ])
    expect([...m.hookClips].sort()).toEqual(['c1', 'c3'])
    expect(m.speech).toHaveLength(1)
    expect([...m.tracks].sort()).toEqual(['/m/a.mp3', '/m/b.mp3'])
    // job lẻ (không thuộc lượt) → sổ trống
    expect(batchPicks(job('jz', undefined, 0, []), all).videos).toBe(0)
  })

  it('speechReused: trùng ≥ 50% đoạn ngắn hơn, cùng clip', () => {
    const used: SpeechPick[] = [{ clipId: 'c1', in: 5, out: 9, text: '' }]
    expect(speechReused({ clipId: 'c1', in: 5.2, out: 8.8 }, used)).toBe(true)
    expect(speechReused({ clipId: 'c1', in: 8, out: 12 }, used)).toBe(false) // trùng 1s / 4s
    expect(speechReused({ clipId: 'c2', in: 5, out: 9 }, used)).toBe(false)
  })
})

describe('thứ tự source theo bản', () => {
  const items = [1, 2, 9, 3, 4, 5].map((importance, i) => ({ i, importance }))
  it('bodyOrder: bản 1 theo trình tự · 2 mạnh nhất lên đầu · 3 từ giữa · 4 ngược', () => {
    expect(bodyOrder(items, 0).map((x) => x.i)).toEqual([0, 1, 2, 3, 4, 5])
    expect(bodyOrder(items, 1).map((x) => x.i)).toEqual([2, 0, 1, 3, 4, 5])
    expect(bodyOrder(items, 2).map((x) => x.i)).toEqual([3, 4, 5, 0, 1, 2])
    expect(bodyOrder(items, 3).map((x) => x.i)).toEqual([5, 4, 3, 2, 1, 0])
    expect(bodyOrder(items, 4).map((x) => x.i)).toEqual([0, 1, 2, 3, 4, 5])
  })

  it('assignClips: bản khác → thân đi trình tự khác; sổ của lượt → mở đầu + cảnh khác bản trước', () => {
    const clips = world()
    const t = sectionTiming({ hookVoiceSec: 3, body: { form: 'music', durationSec: 24 }, cta: { on: false } })
    const grid = cutGrid(t, beats, 'news', 1)
    const a = assignClips(grid, clips, { seed: 1, mood: 'news' }).assigned
    const body = (xs: typeof a): string[] => xs.filter((x) => x.section === 'body').map((x) => x.clipId)
    const b = assignClips(grid, clips, { seed: 1, mood: 'news', variant: 2 }).assigned
    expect(new Set(body(b))).toEqual(new Set(body(a))) // cùng bộ cảnh (cùng sổ trống) …
    expect(body(b)).not.toEqual(body(a)) // … nhưng thứ tự khác
    for (const xs of [a, b]) for (let i = 1; i < body(xs).length; i++) expect(body(xs)[i]).not.toBe(body(xs)[i - 1])

    // video 2 của lượt: sổ bắt đầu từ lựa chọn của video 1
    const used = new Map(a.map((x) => [x.key, 1]))
    const hookUsed = new Set([a[0].clipId])
    const c = assignClips(grid, clips, { seed: 1 + 7919, mood: 'news', used, hookUsed, variant: 1 }).assigned
    expect(c[0].clipId).not.toBe(a[0].clipId)
    // (assignClips ghi tiếp vào sổ `used` → so với khoá của video 1)
    const prev = new Set(a.map((x) => x.key))
    const again = c.filter((x) => prev.has(x.key)).length
    // 16 khoảnh khắc cho 2 × 9 shot → phải dùng lại tối thiểu 2; không có sổ của lượt thì trùng gần hết
    expect(again).toBeLessThanOrEqual(3)
    const noMem = assignClips(grid, clips, { seed: 1 + 7919, mood: 'news', variant: 1 }).assigned
    expect(noMem.filter((x) => prev.has(x.key)).length).toBeGreaterThan(again)
  })
})

const chunk = (t0: number, text: string): TranscriptChunk => {
  const words = text.split(/\s+/).map((t, i) => ({ t, s: r3(t0 + i * 0.3), e: r3(t0 + i * 0.3 + 0.25) }))
  return { in: t0, out: words[words.length - 1].e, text, words, meanP: 0.9, flags: [] }
}
const KHO = 'Trời ơi cả kho hàng ướt sũng hết rồi mọi người ơi'
const NOI = 'Nồi chiên không dầu này tui xả giá một trăm chín chín nghìn thôi'
const MAY = 'Máy xay sinh tố giá sốc luôn nha cả nhà'
const speechClips = (): SpeechClip[] => [
  { id: 'c1', name: 'C001.MP4', durationSec: 12, order: 0, transcript: [chunk(0.5, KHO), chunk(5, NOI)] },
  { id: 'c2', name: 'C002.MP4', durationSec: 10, order: 1, transcript: [chunk(1, MAY)] },
]

describe('đoạn lời không trùng giữa các video', () => {
  const avoid: SpeechPick[] = [{ clipId: 'c1', in: 4.9, out: 9.2, text: NOI }]

  it('rulesCuts: đoạn video khác đã dùng không mở đầu, xuống cuối', () => {
    const plain = rulesCuts(speechClips(), 8, 1)
    const opener0 = plain[0].segments[0]
    const varied = rulesCuts(speechClips(), 8, 1, [{ clipId: opener0.clipId, in: opener0.in, out: opener0.out, text: opener0.text }])
    expect(varied[0].segments[0].clipId + varied[0].segments[0].in).not.toBe(opener0.clipId + opener0.in)
  })

  it('varyFromBatch: đưa đoạn chưa dùng lên đầu; dùng lại quá nửa → báo', () => {
    const warns: string[] = []
    const cut = {
      segments: [
        { clipId: 'c1', in: 5, out: 9, text: NOI },
        { clipId: 'c2', in: 1, out: 3.9, text: MAY },
      ],
    } as Parameters<typeof varyFromBatch>[0]
    const v = varyFromBatch(cut, avoid, (m) => warns.push(m))
    expect(v.segments.map((x) => x.clipId)).toEqual(['c2', 'c1'])
    expect(warns).toEqual([])
    varyFromBatch({ segments: [cut.segments[0]] } as typeof cut, avoid, (m) => warns.push(m))
    expect(warns.join(' ')).toMatch(/dùng lại 1\/1/)
    expect(varyFromBatch(cut, [], () => {})).toBe(cut)
  })

  it('pickSpeech: prompt liệt kê đoạn đã dùng + vị trí trong lượt; đổi sổ → hỏi lại (khoá cache khác)', async () => {
    const reply = { kicker: '', headline: '', cuts: [{ segments: [{ clip: 'c1', say: NOI, fixed: NOI, from: 5, to: 8.9, why: '' }, { clip: 'c2', say: MAY, fixed: MAY, from: 1, to: 3.9, why: '' }] }] }
    const fake = fakeClaude(() => json(reply))
    setClaudeFactory(fake.factory)
    const cache = memCache()
    const inp = (o: Partial<PickSpeechInput> = {}): PickSpeechInput => ({ hook: 'Kho ướt sũng', needHeadline: false, targetSec: 8, count: 1, clips: speechClips(), ...o })
    expect(speechPrompt(inp())).not.toMatch(/ĐÃ dùng/)
    const p = speechPrompt(inp({ avoid, variant: { index: 1, total: 3 } }))
    expect(p).toMatch(/video 2\/3/)
    expect(p).toMatch(/\[c1\].*Nồi chiên/)
    await pickSpeech(inp(), { claude: claudeOf(), cache })
    const plan = await pickSpeech(inp({ avoid, variant: { index: 1, total: 3 } }), { claude: claudeOf(), cache })
    expect(fake.requests).toHaveLength(2)
    // Claude vẫn mở bằng đoạn đã dùng → app đảo đoạn mới lên trước
    expect(plan.cuts[0].segments[0].clipId).toBe('c2')
  })
})

describe('cảnh mở đầu không trùng', () => {
  const inp = (o: Partial<DirectInput> = {}): DirectInput => ({ hook: 'Cháy lớn', bodyForm: 'music', totalSec: 30, wantHook: true, clips: world(), maxMissing: 0, ...o })
  const reply = { pace: 'normal', fx: 'normal', hook: { clip: 'c5', from: 99, why: 'khói' }, missing: [], sfx: [], todo: [] }

  it('prompt nhắc cảnh video khác đã mở đầu; Claude vẫn chọn trùng (cùng clip, lệch < 2.5s) → bỏ để app tự chọn', () => {
    expect(directPrompt(inp({ avoidHooks: [{ clipId: 'c5', from: 7 }] }))).toMatch(/ĐÃ mở đầu bằng: c5 giây 7\.0/)
    expect(directPrompt(inp())).not.toMatch(/ĐÃ mở đầu/)
    const r = reply as Parameters<typeof cleanDirectives>[0]
    // c5 dài 9s → from 99 kẹp còn 8
    expect(cleanDirectives(r, inp({ avoidHooks: [{ clipId: 'c5', from: 7 }] })).hook).toBeUndefined()
    expect(cleanDirectives(r, inp({ avoidHooks: [{ clipId: 'c5', from: 2 }] })).hook).toMatchObject({ clipId: 'c5', from: 8 })
    expect(cleanDirectives(r, inp({ avoidHooks: [{ clipId: 'c2', from: 8 }] })).hook?.clipId).toBe('c5')
  })

  it('directEdit: đổi cảnh cần né → khoá cache khác (hỏi lại)', async () => {
    const fake = fakeClaude(() => json(reply))
    setClaudeFactory(fake.factory)
    const cache = memCache()
    await directEdit(inp(), { claude: claudeOf(), cache })
    await directEdit(inp(), { claude: claudeOf(), cache })
    await directEdit(inp({ avoidHooks: [{ clipId: 'c5', from: 8 }] }), { claude: claudeOf(), cache })
    expect(fake.requests).toHaveLength(2)
  })
})

const LONG =
  'Phạm Thoại mất ăn mất ngủ khi cả kho hàng ướt sũng sau trận mưa lớn, quyết định xả hàng giá 9.000 đồng như cho không, khách kéo đến chật kín cả con hẻm suốt đêm qua'

describe('tít dài / to → gọn', () => {
  it('titleFits: tít ngắn vừa, tít rất dài không vừa (cả box tin tức lẫn khung «Hóng biến»)', () => {
    expect(titleFits('Kho hàng ướt sũng, xả giá 9.000đ', '9:16', 'newsbox')).toBe(true)
    expect(titleFits(LONG, '9:16', 'newsbox')).toBe(false)
    expect(titleFits(LONG, '9:16', 'newscard')).toBe(false)
    expect(titleFits(LONG, '16:9', 'newsbox')).toBe(false)
  })

  it('rulesCompact: giữ trọn cụm đầu nếu vừa, không thì cắt theo chữ + «…»', () => {
    const fits = (t: string): boolean => titleFits(t, '9:16', 'newsbox')
    const a = rulesCompact(LONG, fits)
    expect(fits(a)).toBe(true)
    expect(LONG.startsWith(a.replace(/…$/, ''))).toBe(true)
    expect(a.length).toBeGreaterThan(20)
    const noComma = LONG.replace(/,/g, '')
    const b = rulesCompact(noComma, fits)
    expect(b.endsWith('…')).toBe(true)
    expect(fits(b)).toBe(true)
    expect(rulesCompact('Ngắn gọn', fits)).toBe('Ngắn gọn')
  })

  it('keepsNumbers: số mới phải có trong tít gốc (9.000 = 9000)', () => {
    expect(keepsNumbers('Xả hàng 9000đ', LONG)).toBe(true)
    expect(keepsNumbers('Xả hàng 5.000đ', LONG)).toBe(false)
    expect(keepsNumbers('Kho ướt sũng', LONG)).toBe(true)
  })

  it('compactTitle: vừa → giữ, không gọi Claude; dài → Claude rút gọn (cache); Claude bịa số → app tự cắt', async () => {
    let title = 'Kho ướt sũng, Phạm Thoại xả hàng 9.000đ'
    const fake = fakeClaude(() => json({ title }))
    setClaudeFactory(fake.factory)
    const cache = memCache()
    const base = { hook: LONG, ar: '9:16' as const, kind: 'newsbox' as const }
    expect(await compactTitle({ ...base, text: 'Kho ướt sũng' }, { claude: claudeOf(), cache })).toEqual({ text: 'Kho ướt sũng', by: 'fit' })
    expect(fake.requests).toHaveLength(0)
    const a = await compactTitle({ ...base, text: LONG }, { claude: claudeOf(), cache })
    expect(a).toEqual({ text: title, by: 'claude' })
    const prompt = JSON.stringify(fake.requests[0].body)
    expect(prompt).toMatch(/Giữ NGUYÊN mọi con số/)
    await compactTitle({ ...base, text: LONG }, { claude: claudeOf(), cache })
    expect(fake.requests).toHaveLength(1)
    title = 'Kho ướt sũng, xả hàng chỉ 5.000đ'
    const b = await compactTitle({ ...base, text: `${LONG}!` }, { claude: claudeOf(), cache: memCache() })
    expect(b.by).toBe('rules')
    expect(b.text).not.toMatch(/5\.000/)
    const none = await compactTitle({ ...base, text: LONG }, { claude: null })
    expect(none.by).toBe('rules')
    expect(titleFits(none.text, '9:16', 'newsbox')).toBe(true)
  })

  it('Claude lỗi → cắt theo luật + cảnh báo', async () => {
    setClaudeFactory(fakeClaude(() => ({ status: 500 })).factory)
    const warns: string[] = []
    const r = await compactTitle({ text: LONG, hook: LONG, ar: '9:16', kind: 'newscard' }, { claude: claudeOf(), warn: (m) => warns.push(m) })
    expect(r.by).toBe('rules')
    expect(warns.join(' ')).toMatch(/rút gọn tít lỗi/)
  })

  it('khung tít «Hóng biến» tối đa 4 dòng (tự thu cỡ); tít chạy chữ hook ≤ 2 dòng ở cỡ lớn, dài thì 3 dòng nhỏ hơn', () => {
    const ctx = { start: 0, duration: sec(3), aspect: '9:16' as const, slot: 'lower' as const, brand: null }
    const card = buildGraphic({ kind: 'newscard', headline: LONG, kicker: 'Toang' }, ctx)
    const head = card.find((c) => c.text.toUpperCase() === LONG.toUpperCase() || c.text === LONG)!
    expect(head.style.maxLines).toBeLessThanOrEqual(4)
    expect(head.style.fontSize).toBeGreaterThanOrEqual(46)
    const short = buildGraphic({ kind: 'keyword', text: 'Xả kho', reveal: 'word' }, ctx)
    expect(short[0].style.fontSize).toBe(112)
    expect(short[0].style.maxLines).toBe(2)
    const mid = buildGraphic({ kind: 'keyword', text: 'Cả kho hàng ướt sũng hết rồi mọi người', reveal: 'word' }, ctx)
    expect(mid[0].style.fontSize).toBeLessThan(112)
    expect(mid[0].style.fontSize).toBeGreaterThanOrEqual(56)
    expect(mid[0].style.maxLines).toBeLessThanOrEqual(3)
  })
})
