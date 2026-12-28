/**
 * Mẫu nhanh 0.9 — box tin tức cố định (hình học, tự thu cỡ ≤ 4 dòng, hiện suốt video), phụ đề nhỏ sát mép an toàn,
 * cảnh mở đầu chỉ định (người dùng chọn / Claude chọn), ghi chú khi dựng (nhịp, hiệu ứng, cảnh thiếu → chèn cảnh AI),
 * chữ thân AI viết, schema mới + job cũ vẫn đọc được.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { buildGraphic, capEm, fitNewsbox, NEWSBOX, NEWSBOX_LOWER, type GraphicContext } from '@shared/brain/graphics'
import type { MediaEntry } from '@shared/brain/media-index'
import { commonSafe, subtitleSafeBottom, subtitleSafeY } from '@shared/safe-zones'
import type { TextClip, VisualClip } from '@shared/schema/project'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
import { hookHeadline, TemplateJobSchema, withHookHeadline, type NewsParams } from '@shared/templates/job'
import { sectionTiming } from '@shared/templates/timing'
import { clipEnd } from '@shared/timeline/ops'
import { textBlockHeight } from '@shared/eye'
import { setClaudeFactory, UsageMeter } from '../src/main/brain/claude/client'
import { compileEdl } from '../src/main/brain/compile/compile'
import { cleanDirectives, directEdit, directPrompt, rulesDirectives, type DirectInput } from '../src/main/templates/directives'
import { notesAskForScenes } from '@shared/templates/notes'
import { assignClips, cutGrid, type ClipInfo } from '../src/main/templates/grid'
import { redSubStyle, smallSubStyle, SUB_RED, wordRevealSubs } from '../src/main/templates/look'
import { BrandKitSchema, type BrandKit } from '@shared/library'
import { notesSfxRules } from '@shared/templates/sfx-cues'
import { applyInserts, planNews, type PlannedInsert } from '../src/main/templates/news/plan'
import { fakeClaude, type FakeTurn } from './helpers/fake-claude'

const S = (us: number): number => us / 1e6
const sec = (s: number): number => Math.round(s * 1e6)

function world(n = 8): { clips: ClipInfo[]; media: MediaEntry[] } {
  const clips: ClipInfo[] = []
  const media: MediaEntry[] = []
  for (let i = 0; i < n; i++) {
    const id = `c${i + 1}`
    const dur = 6 + (i % 3) * 3
    clips.push({
      id,
      name: `C00${i + 1}.MP4`,
      kind: 'video',
      durationSec: dur,
      order: i,
      highlights: [
        { from: 1, to: 2.5, what: `hành động ${i + 1}`, importance: i === 3 ? 5 : 2 + (i % 3), kind: i === 3 ? 'action' : 'detail' },
        { from: dur - 3, to: dur - 1.5, what: `chi tiết ${i + 1}`, importance: 2, kind: 'detail' },
      ],
      motion: null,
    })
    media.push({ id, path: `/src/C00${i + 1}.MP4`, name: `C00${i + 1}.MP4`, kind: 'video', role: 'broll', durationSec: dur, width: 1080, height: 1920, hasAudio: false, codes: [] })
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

const beats = Array.from({ length: 140 }, (_, i) => Math.round(i * 0.5 * 1000) / 1000)
const downbeats = beats.filter((_, i) => i % 4 === 0)

function params(o: Record<string, unknown> = {}): NewsParams {
  return TemplateJobSchema.parse({
    sourceFolders: ['/src'],
    template: {
      id: 'news',
      params: {
        hook: { text: 'Chấn động: cháy lớn giữa trung tâm!' },
        durationSec: 30,
        body: { form: 'music' },
        mood: 'dramatic',
        texts: { on: true, lines: ['Hàng trăm người đổ ra đường', 'Lực lượng chức năng có mặt', 'Chưa ghi nhận thương vong'] },
        cta: { on: true, text: 'Theo dõi để cập nhật', sfx: 'cine-hit' },
        ...o,
      },
    },
  }).template.params as NewsParams
}

const CARD = { kicker: 'CHẤN ĐỘNG', headline: 'Cháy lớn giữa trung tâm thành phố, hàng trăm người đổ ra đường xem lực lượng chức năng dập lửa', slot: 'lower' as const }

function build(p: NewsParams, extra: Partial<Parameters<typeof planNews>[0]> = {}, style = BUILTIN_STYLES[0], brand: BrandKit | null = null) {
  const { clips, media } = world()
  const hook = tts('aiHook', p.hook.text, 3)
  const body = p.body.form === 'voice' ? tts('aiBody', p.body.narration, 14) : null
  const timing = sectionTiming({ hookVoiceSec: 3.04, body: p.body.form === 'music' ? { form: 'music', durationSec: p.durationSec! } : { form: 'voice', narrationSec: 14, durationSec: p.durationSec }, cta: p.cta, beats, downbeats })
  const music = { entry: { id: 'mus1', path: '/m/news.mp3', name: 'news.mp3', kind: 'audio', role: 'music', durationSec: 120, hasAudio: true, codes: [] } as MediaEntry, window: { mode: 'peak' as const, segments: [{ in: 20, out: 20 + timing.total }], fadeInSec: 0.1, fadeOutSec: 1.5, endsNaturally: false } }
  const job = TemplateJobSchema.parse({ sourceFolders: ['/src'], template: { id: 'news', params: p } })
  const plan = planNews({ job, params: p, mood: 'dramatic', jobId: 'j', variant: 1, seed: 11, clips, media, hook: { entry: hook, text: p.hook.text }, body: body ? { entry: body, text: p.body.form === 'voice' ? p.body.narration : '' } : null, music, timing, beats, used: new Map(), hookUsed: new Set(), ...extra })
  const r = compileEdl({ edl: plan.edl, spec: plan.spec, index: plan.index, style, runId: 't', projectName: 'Tin', brand })
  return { plan, r, timing, clips }
}

const texts = (r: ReturnType<typeof compileEdl>): TextClip[] => r.project.tracks.flatMap((t) => t.clips).filter((c): c is TextClip => c.type === 'text')

afterEach(() => setClaudeFactory(null))

describe('schema Mẫu nhanh 0.9', () => {
  it('mặc định: box tắt, cảnh mở đầu AI chọn, phụ đề nhỏ, chữ thân tự ghi; job 0.8 vẫn đọc được', () => {
    const p = params()
    expect(p.newsbox).toEqual({ on: false, position: 'lower', span: 'video' })
    expect(p.hook.clip).toEqual({ mode: 'auto' })
    expect(p.subtitleSize).toBe('red')
    expect(p.texts.ai).toBe(false)
    expect(p.notes).toBeUndefined()
  })

  it('job cũ bật chữ thân «AI viết» vẫn đọc được; «Tự ghi» bật mà trống → lỗi rõ', () => {
    expect(() => params({ texts: { on: true, ai: true } })).not.toThrow()
    expect(() => params({ texts: { on: true, lines: [] } })).toThrow(/Tự ghi/)
  })

  it('cảnh mở đầu chọn file + giây bắt đầu; ghi chú tối đa 1000 ký tự', () => {
    const p = params({ hook: { text: 'Biến lớn!', clip: { mode: 'file', path: '/src/C003.MP4', from: 2.5 } }, notes: 'nhịp nhanh, bắt mắt' })
    expect(p.hook.clip).toEqual({ mode: 'file', path: '/src/C003.MP4', from: 2.5 })
    expect(p.notes).toBe('nhịp nhanh, bắt mắt')
    expect(() => params({ notes: 'x'.repeat(1001) })).toThrow()
  })
})

describe('box tin tức cố định (newsbox)', () => {
  const ctx = (aspect: '9:16' | '16:9', slot: GraphicContext['slot']): GraphicContext => ({ start: sec(0), duration: sec(20), aspect, slot, idPrefix: 'nb' })

  it('đúng kiểu mẫu: nhãn đỏ nền trắng đè mép trên hộp; hộp trắng viền đen 8, bóng đỏ lệch không mờ; chữ đỏ in hoa viền trắng', () => {
    const clips = buildGraphic({ kind: 'newsbox', kicker: 'CHẤN ĐỘNG', headline: CARD.headline }, ctx('9:16', 'middle'))
    expect(clips).toHaveLength(2)
    const [box, kick] = clips
    expect(box.text).toBe(CARD.headline)
    expect(box.style).toMatchObject({ color: NEWSBOX.red, uppercase: true, stroke: { color: '#FFFFFF' } })
    expect(box.style.background).toMatchObject({ color: '#FFFFFF', border: { color: NEWSBOX.ink, width: 8 }, shadow: { color: NEWSBOX.red, blur: 0, offsetX: 14, offsetY: 14 } })
    expect(kick.text).toBe('CHẤN ĐỘNG')
    expect(kick.style.color).toBe(NEWSBOX.red)
    expect(kick.style.background?.color).toBe('#FFFFFF')
    expect(kick.transform.y).toBeLessThan(box.transform.y)
    // nhãn vẽ sau hộp → nằm đè lên viền
    expect(clips.indexOf(kick)).toBeGreaterThan(clips.indexOf(box))
  })

  it('tít dài tự thu cỡ để không quá 4 dòng; tít ngắn giữ cỡ to', () => {
    const long = fitNewsbox(CARD.headline, '9:16')
    expect(long.lines).toBeLessThanOrEqual(4)
    expect(long.fontSize).toBeLessThan(92)
    expect(fitNewsbox('Toang thật rồi', '9:16')).toEqual({ fontSize: 92, lines: 2 }) // tít ngắn giữ cỡ to (rộng ~830px > 796px trong hộp → 2 dòng)
    expect(fitNewsbox('Nóng', '9:16')).toEqual({ fontSize: 92, lines: 1 })
  })

  it('chữ rộng (SHOWROOM) không bị đoán hụt dòng; tít khoá đúng số dòng đã dàn → nhãn không đè chữ dòng đầu', () => {
    // lần chạy thật 0.9: đếm ký tự đều nhau đoán 4 dòng ở cỡ 68, vẽ thật ra 5 dòng → hộp cao hơn → nhãn «GIÁ SỐC» che chữ «FRIDAY»
    const head = 'BLACK FRIDAY MAGIC GIẢM SỐC CẢ SHOWROOM, NỒI CHIÊN CHỈ CÒN 1 TRIỆU TƯ'
    const fit = fitNewsbox(head, '9:16')
    expect(fit.lines).toBeLessThanOrEqual(4)
    expect(fit.fontSize).toBeLessThan(68)
    expect(capEm('W')).toBeGreaterThan(capEm('O'))
    expect(capEm('Ỉ')).toBe(capEm('I')) // dấu tiếng Việt không đổi bề rộng
    const [box] = buildGraphic({ kind: 'newsbox', kicker: 'GIÁ SỐC', headline: head }, ctx('9:16', 'middle'))
    expect(box.style.maxLines).toBe(fit.lines)
    expect(box.style.fontSize).toBe(fit.fontSize)
  })

  it('mọi vị trí, cả 2 tỉ lệ: cả cụm nằm trong khung an toàn chung của các nền tảng', () => {
    for (const aspect of ['9:16', '16:9'] as const) {
      const safe = commonSafe(aspect)
      for (const slot of ['top', 'middle', 'lower'] as const) {
        if (aspect === '9:16' && slot === 'lower') continue // chỗ cố định người dùng chốt — test riêng bên dưới
        for (const c of buildGraphic({ kind: 'newsbox', kicker: 'NÓNG', headline: CARD.headline }, ctx(aspect, slot))) {
          const h = textBlockHeight(c.text.toUpperCase(), c.style.fontSize, c.style.lineHeight, c.style.maxWidth, aspect)
          expect(c.transform.y - h / 2, `${aspect} ${slot}`).toBeGreaterThanOrEqual(safe.y - 0.01)
          expect(c.transform.y + h / 2, `${aspect} ${slot}`).toBeLessThanOrEqual(safe.y + safe.h + 0.01)
        }
      }
    }
  })

  it('«Dưới» khung dọc = đúng chỗ đã chốt: tâm hộp 0,751, tít 4 dòng → nhãn ở 0,61, nhãn nằm trên hộp', () => {
    const head = 'HÀNG LOẠT VỤ NỔ BÌNH GA KHIẾN BẾP ĐIỆN CHÁY HÀNG TRÊN MỌI MẶT TRẬN'
    const fit = fitNewsbox(head, '9:16')
    const [box, kick] = buildGraphic({ kind: 'newsbox', kicker: 'CHẤN ĐỘNG', headline: head }, ctx('9:16', 'lower'))
    expect(box.transform.y).toBe(NEWSBOX_LOWER.head)
    if (fit.lines === 4 && fit.fontSize === 66) expect(kick.transform.y).toBeCloseTo(0.61, 2)
    expect(kick.transform.y).toBeLessThan(box.transform.y - 0.08)
    // tít ngắn: hộp thấp hơn → nhãn vẫn bám mép trên hộp
    const [b2, k2] = buildGraphic({ kind: 'newsbox', kicker: 'NÓNG', headline: 'Toang thật rồi' }, ctx('9:16', 'lower'))
    expect(b2.transform.y).toBe(NEWSBOX_LOWER.head)
    expect(k2.transform.y).toBeGreaterThan(kick.transform.y)
  })

  it('bật box (kể cả kiểu «Bản tin»): thay khung tít ở hook, hiện tới HẾT video, chữ khác né sang ô trên, hook không phụ đề', () => {
    const { plan, r } = build(params({ look: 'news', newsbox: { on: true } }), { card: CARD })
    const g = plan.edl.scenes[0].graphics[0]
    expect(g).toMatchObject({ id: 'hook.box', span: 'video', slot: 'lower', graphic: { kind: 'newsbox', kicker: 'CHẤN ĐỘNG' } })
    const box = texts(r).find((c) => c.text === CARD.headline)!
    expect(S(box.start)).toBe(0)
    expect(S(clipEnd(box))).toBeCloseTo(30, 1)
    const body = plan.edl.scenes.find((s) => s.sceneId === 'body')!
    expect(body.graphics.every((x) => x.slot === 'top')).toBe(true)
    expect(plan.edl.scenes.find((s) => s.sceneId === 'cta')!.graphics[0].slot).toBe('top')
    expect(plan.edl.scenes[0].subtitles).toBe(false)
  })

  it('box «Dưới» hiện suốt video + phụ đề đỏ: phụ đề không đè lên box mà nhích lên trên cụm box', () => {
    const p = params({ newsbox: { on: true }, body: { form: 'voice', narration: 'Lo ngại nguy cơ cháy nổ bình ga sau hàng loạt sự cố, người dân chuyển sang bếp từ.' }, durationSec: undefined, texts: { on: false } })
    const { r } = build(p, { card: CARD }, redSubStyle(BUILTIN_STYLES[0]))
    const all = texts(r)
    const kick = all.find((c) => c.text === CARD.kicker)!
    const subs = all.filter((c) => c.kind === 'subtitle')
    expect(subs.length).toBeGreaterThan(0)
    for (const c of subs) {
      const h = textBlockHeight(c.text.toUpperCase(), c.style.fontSize, c.style.lineHeight, c.style.maxWidth, '9:16')
      expect(c.transform.y + h / 2).toBeLessThan(kick.transform.y)
    }
  })

  it('box chỉ ở hook: hết hook thì tắt; box đặt trên → chữ khác xuống ô dưới', () => {
    const { plan, r, timing } = build(params({ newsbox: { on: true, span: 'hook', position: 'top' } }), { card: CARD })
    const box = texts(r).find((c) => c.text === CARD.headline)!
    expect(S(clipEnd(box))).toBeLessThanOrEqual(timing.hook.end + 0.01)
    expect(plan.edl.scenes.find((s) => s.sceneId === 'body')!.graphics.every((x) => x.slot !== 'lower')).toBe(true)
  })
})

describe('phụ đề nhỏ trong vùng an toàn', () => {
  it('subtitleSafeY: đáy khối chữ nằm trên mép an toàn thấp nhất (TikTok / Shorts / Reels / FB), thấp hơn kiểu cũ 0,7', () => {
    const bottom = subtitleSafeBottom('9:16')
    expect(bottom).toBeCloseTo(1480 / 1920, 4)
    for (const h of [0.03, 0.06, 0.1]) {
      const y = subtitleSafeY('9:16', h)
      expect(y + h / 2).toBeLessThanOrEqual(bottom)
      expect(y).toBeGreaterThanOrEqual(0.55)
    }
    expect(subtitleSafeY('9:16', 0.06)).toBeGreaterThan(0.7)
    expect(subtitleSafeY('16:9', 0.06) + 0.03).toBeLessThanOrEqual(subtitleSafeBottom('16:9'))
  })

  it('dựng thân voice với phụ đề nhỏ: cỡ 46, tối đa 2 dòng, không ở giữa khung, đáy trên mép an toàn', () => {
    const style = smallSubStyle(BUILTIN_STYLES[0], null)
    expect(style.text.subtitles).toMatchObject({ maxLines: 2, position: 'bottom', safeBottom: true })
    const p = params({ body: { form: 'voice', narration: 'Đám cháy bùng phát lúc chiều tối, lan nhanh sang các dãy nhà lân cận. Lực lượng cứu hoả đã có mặt kịp thời.' }, durationSec: undefined, texts: { on: false } })
    const { r } = build(p, {}, style)
    const subs = texts(r).filter((c) => c.kind === 'subtitle')
    expect(subs.length).toBeGreaterThan(0)
    const bottom = subtitleSafeBottom('9:16')
    for (const c of subs) {
      expect(c.style.fontSize).toBe(46)
      expect(c.text.split('\n').length).toBeLessThanOrEqual(2)
      const h = textBlockHeight(c.text, c.style.fontSize, c.style.lineHeight, c.style.maxWidth, '9:16')
      expect(c.transform.y).toBeGreaterThan(0.6)
      expect(c.transform.y + h / 2).toBeLessThanOrEqual(bottom + 1e-6)
    }
  })
})

describe('phụ đề đỏ viền trắng như mẫu (0.9.1)', () => {
  const BRAND: BrandKit = BrandKitSchema.parse({
    id: 'b1',
    name: 'NSV',
    primary: '#0A6E3C',
    accent: '#FFC107',
    textOnPrimary: '#FFFFFF',
    colors: [],
    heading: { name: 'Brand Head', fallbackId: 'montserrat', weight: 800 },
    body: { name: 'Brand Body', fallbackId: 'be-vietnam-pro' },
    logos: [],
    rules: [],
  })

  it('chữ đỏ in hoa viền trắng, không nền, từng cụm ≤ 4 chữ, đáy trên mép an toàn; Brand kit không đổi font', () => {
    const style = redSubStyle(BUILTIN_STYLES[0])
    const p = params({ body: { form: 'voice', narration: 'Lo ngại nguy cơ cháy nổ bình ga sau hàng loạt sự cố xảy ra gần đây, người dân quyết định chuyển sang dùng bếp từ.' }, durationSec: undefined, texts: { on: false } })
    const { r } = build(p, {}, style, BRAND)
    const subs = texts(r).filter((c) => c.kind === 'subtitle')
    expect(subs.length).toBeGreaterThan(3)
    const bottom = subtitleSafeBottom('9:16')
    for (const c of subs) {
      expect(c.style).toMatchObject({ color: SUB_RED, uppercase: true, fontWeight: 900, stroke: { color: '#FFFFFF', width: 8 } })
      expect(c.style.background).toBeUndefined()
      expect(c.style.highlight).toBeUndefined()
      expect(c.style.fontFamily).toMatch(/Montserrat/)
      expect(c.text.split(/\s+/).length).toBeLessThanOrEqual(4)
      const h = textBlockHeight(c.text.toUpperCase(), c.style.fontSize, c.style.lineHeight, c.style.maxWidth, '9:16')
      expect(c.transform.y).toBeGreaterThan(0.65)
      expect(c.transform.y + h / 2).toBeLessThanOrEqual(bottom + 1e-6)
    }
  })
})

describe('cảnh mở đầu chỉ định', () => {
  it('forceHook: shot đầu lấy đúng clip + giây chọn; thân không dùng lại khoảnh khắc đó', () => {
    const { clips } = world()
    const t = sectionTiming({ hookVoiceSec: 3, body: { form: 'music', durationSec: 30 }, cta: { on: true, text: 'Theo dõi' } })
    const a = assignClips(cutGrid(t, beats, 'news', 3), clips, { seed: 3, mood: 'news', forceHook: { clipId: 'c6', from: 2 } }).assigned
    expect(a[0]).toMatchObject({ clipId: 'c6', section: 'hook' })
    expect(a[0].in).toBeCloseTo(2, 1)
    const overlap = a.slice(1).filter((x) => x.clipId === 'c6' && Math.min(x.out, a[0].out) - Math.max(x.in, a[0].in) > 0.3)
    expect(overlap).toEqual([])
  })

  it('clip không có / hỏng → tự chọn + cảnh báo', () => {
    const { clips } = world()
    const t = sectionTiming({ hookVoiceSec: 3, body: { form: 'music', durationSec: 20 }, cta: { on: false } })
    const r = assignClips(cutGrid(t, beats, 'news', 1), clips, { seed: 1, mood: 'news', forceHook: { clipId: 'zz' } })
    expect(r.assigned[0].clipId).toBe('c4')
    expect(r.warnings.join(' ')).toMatch(/mở đầu/)
  })

  it('planner truyền forceHook xuống', () => {
    const { plan } = build(params(), { forceHook: { clipId: 'c2', from: 1 } })
    expect(plan.assigned[0].clipId).toBe('c2')
  })
})

describe('ghi chú khi dựng', () => {
  it('luật từ khoá (không có Claude): nhanh + bắt mắt + câu thiếu cảnh → cảnh AI', () => {
    const d = rulesDirectives('Clip nhịp nhanh, bắt mắt. Khúc giữa thiếu cảnh xe cứu hoả, tìm và chèn giúp tôi!', 4)
    expect(d).toMatchObject({ pace: 'fast', fx: 'more', by: 'rules' })
    expect(d.missing).toHaveLength(1)
    expect(d.missing[0]).toMatchObject({ section: 'body', sec: 4 })
    expect(d.missing[0].prompt).toMatch(/xe cứu hoả/)
    expect(rulesDirectives('chậm rãi, tối giản', 4)).toMatchObject({ pace: 'slow', fx: 'less', missing: [] })
    expect(rulesDirectives('thiếu cảnh biển', 0).missing).toEqual([])
    expect(rulesDirectives(undefined, 4)).toMatchObject({ pace: 'normal', fx: 'normal', missing: [] })
  })

  const inp = (o: Partial<DirectInput> = {}): DirectInput => ({ hook: 'Cháy lớn giữa trung tâm', notes: 'nhịp nhanh, khúc giữa thiếu cảnh xe cứu hoả', bodyForm: 'music', totalSec: 30, wantHook: true, clips: world().clips, maxMissing: 2, ...o })
  const reply = {
    pace: 'fast',
    fx: 'more',
    hook: { clip: 'c5', from: 99, why: 'khói bốc cao khớp hook' },
    texts: ['Lửa bùng lên lúc chiều tối', '  Hàng trăm người   đổ ra đường ', 'Cứu hoả có mặt kịp thời', 'dòng thừa'],
    missing: [
      { section: 'body', at: 1.4, sec: 12, prompt: 'xe cứu hoả lao trên phố', promptEn: 'fire trucks racing down a city street at dusk' },
      { section: 'body', at: 0.2, sec: 4, prompt: 'đám đông', promptEn: '' },
      { section: 'cta', at: 0.5, sec: 4, prompt: 'thứ ba vượt trần', promptEn: 'x' },
    ],
    // (0.9.4) chữ trích phải có thật trong lời — «giá vé» không có → bỏ
    sfx: [
      { words: 'Cháy lớn', sound: 'whoosh-deep', why: 'nhấn lửa' },
      { words: 'giá vé', sound: 'cash', why: 'bịa' },
    ],
    todo: ['Đổi phông chữ'],
  }

  it('làm sạch kết quả Claude: kẹp giây clip, cắt số cảnh, kẹp vị trí + độ dài cảnh; (0.9.6) không còn chữ thân AI', () => {
    const d = cleanDirectives(reply as Parameters<typeof cleanDirectives>[0], inp())
    expect(d.hook).toMatchObject({ clipId: 'c5', from: 8 }) // c5 dài 9s → kẹp 8
    // lời Claude cũ trong cache còn «texts» → bỏ qua
    expect(d).not.toHaveProperty('texts')
    expect(directPrompt(inp())).not.toMatch(/texts/)
    expect(d.missing).toHaveLength(2)
    expect(d.missing[0]).toMatchObject({ at: 1, sec: 8, promptEn: 'fire trucks racing down a city street at dusk' })
    expect(d.missing[1].promptEn).toBeUndefined()
    expect(cleanDirectives({ ...reply, hook: { clip: 'c99', from: 1, why: '' } } as Parameters<typeof cleanDirectives>[0], inp()).hook).toBeUndefined()
    expect(cleanDirectives(reply as Parameters<typeof cleanDirectives>[0], inp({ wantHook: false })).hook).toBeUndefined()
  })

  it('(0.17.1) «chưa tự làm được» chỉ còn việc thật: lời đã viết đúng chữ, hay chuyện nội bộ của app thì không báo', () => {
    const todo = ["Đọc chữ 'gas' thành 'ga' trong voice AI (kiểm tra phát âm)", 'Ghi chú «kịch tính và gây cấn» không có nhịp cụ thể nên giữ normal; muốn mạnh hơn thì chỉnh pace/fx tay', 'Đổi phông chữ']
    const r = { ...reply, todo } as Parameters<typeof cleanDirectives>[0]
    const said = { bodyForm: 'voice' as const, bodyText: 'Rò rỉ ga trong bếp kín là rất nguy hiểm', scripted: true }
    expect(cleanDirectives(r, inp(said)).todo).toEqual(['Đổi phông chữ'])
    // lời còn chữ đó, hoặc lời do người dùng tự viết, thì vẫn phải nhắc
    expect(cleanDirectives(r, inp({ ...said, bodyText: 'Bình gas mini nổ' })).todo).toHaveLength(2)
    expect(cleanDirectives(r, inp({ ...said, scripted: undefined })).todo).toHaveLength(2)
    expect(directPrompt(inp(said))).toMatch(/coi như xong, KHÔNG liệt kê/)
  })

  it('(0.9.4) cảnh AI (tốn phí) CHỈ khi ghi chú yêu cầu chèn / tạo cảnh — Claude tự đề xuất cũng bỏ', () => {
    const r = reply as Parameters<typeof cleanDirectives>[0]
    // ghi chú thử thật: lời đọc nói «nổ bình ga», không có clip nổ, ghi chú không nhắc chèn cảnh → không tạo
    expect(cleanDirectives(r, inp({ notes: 'Ít hiệu ứng, sạch, khi nhắc đến giá có sfx tiền' })).missing).toEqual([])
    expect(cleanDirectives(r, inp({ notes: undefined })).missing).toEqual([])
    expect(directPrompt(inp({ notes: 'Ít hiệu ứng, sạch' }))).toMatch(/missing: \[\] \(ghi chú không yêu cầu chèn cảnh/)
    expect(directPrompt(inp())).toMatch(/missing: CHỈ những cảnh ghi chú yêu cầu/)
    for (const ask of ['khúc giữa thiếu cảnh xe cứu hoả', 'Chèn thêm cảnh khói bốc cao', 'tìm và chèn giúp cảnh biển', 'tạo cảnh bếp từ bằng AI', 'thêm 1 cảnh người dân sơ tán', 'Bổ sung hình đám cháy', 'dùng Seedance tạo đoạn mở đầu'])
      expect(notesAskForScenes(ask), ask).toBe(true)
    for (const no of ['Ít hiệu ứng, sạch, khi nhắc đến giá có sfx tiền', 'Nhịp nhanh, bắt mắt', 'mở đầu bằng cảnh khói bốc cao', 'chữ to, màu đỏ', 'cắt bỏ cảnh tối', ''])
      expect(notesAskForScenes(no), no).toBe(false)
    expect(rulesDirectives('Ít hiệu ứng, sạch. Mở đầu bằng cảnh khói bốc cao', 4).missing).toEqual([])
  })

  it('directEdit: gửi ghi chú + danh sách clip cho Claude, cache theo nội dung, không gọi khi không cần', async () => {
    const fake = fakeClaude((): FakeTurn => ({ content: [{ type: 'text', text: JSON.stringify(reply) }] }))
    setClaudeFactory(fake.factory)
    const map = new Map<string, unknown>()
    const cache = { get: async <T,>(k: string) => (map.get(k) as T) ?? null, set: async (k: string, v: unknown) => void map.set(k, v) }
    const claude = { apiKey: 'k', model: 'claude-opus-5-5', meter: new UsageMeter() }
    const d = await directEdit(inp(), { claude, cache })
    expect(d).toMatchObject({ pace: 'fast', fx: 'more', by: 'claude' })
    expect(d.sfx).toEqual([{ terms: ['chay lon'], kind: 'whoosh-deep', fold: true, by: 'claude' }])
    const body = JSON.stringify(fake.requests[0].body)
    expect(body).toContain('thiếu cảnh xe cứu hoả')
    expect(body).toContain('C005.MP4')
    await directEdit(inp(), { claude, cache })
    expect(fake.requests).toHaveLength(1)
    const none = await directEdit(inp({ notes: undefined, wantHook: false }), { claude, cache })
    expect(none.by).toBe('none')
    expect(fake.requests).toHaveLength(1)
  })

  it('Claude lỗi → làm theo từ khoá + cảnh báo', async () => {
    setClaudeFactory(fakeClaude(() => ({ status: 500 })).factory)
    const warns: string[] = []
    const d = await directEdit(inp(), { claude: { apiKey: 'k', model: 'm', meter: new UsageMeter() }, warn: (m) => warns.push(m) })
    expect(d).toMatchObject({ pace: 'fast', by: 'rules' })
    expect(warns.join(' ')).toMatch(/ghi chú/)
  })

  it('nhịp nhanh → nhiều shot thân hơn; hiệu ứng «more» thêm whoosh + punch-in, «less» bỏ swoosh của chữ', () => {
    const count = (b: ReturnType<typeof build>): number => b.plan.assigned.filter((a) => a.section === 'body').length
    expect(count(build(params(), { pace: 'fast' }))).toBeGreaterThan(count(build(params())))
    expect(count(build(params(), { pace: 'slow' }))).toBeLessThan(count(build(params())))
    const more = build(params(), { fx: 'more' }).plan.edl.scenes.find((s) => s.sceneId === 'body')!.fx.map((f) => f.kind)
    expect(more).toContain('punch-in')
    expect(more.filter((k) => k === 'whoosh').length).toBeGreaterThan(2)
    const less = build(params(), { fx: 'less' }).plan.edl.scenes.find((s) => s.sceneId === 'body')!.fx.map((f) => f.kind)
    expect(less).not.toContain('swoosh')
  })

  it('0.9.3 SFX sinh động: «Vừa» có tiếng ở điểm cắt, nhiều loại tiếng khác nhau, riser dẫn hook → thân', () => {
    const body = build(params()).plan.edl.scenes.find((s) => s.sceneId === 'body')!.fx.map((f) => f.kind)
    const sounds = body.filter((k) => !['punch-in', 'flash', 'shake'].includes(k))
    expect(sounds.length).toBeGreaterThan(2)
    expect(new Set(sounds).size).toBeGreaterThanOrEqual(3)
    expect(body).not.toContain('punch-in')
    const less = build(params(), { fx: 'less' }).plan.edl.scenes.find((s) => s.sceneId === 'body')!.fx.map((f) => f.kind)
    expect(less).toEqual(['whoosh'])
  })

  it('(0.9.6) job cũ bật chữ thân «AI viết» → không có chữ thân (chữ AI hay che mặt), không cảnh báo thừa', () => {
    const { r, plan } = build(params({ texts: { on: true, ai: true } }))
    expect(texts(r).filter((c) => c.sceneId === 'body' && c.kind !== 'subtitle')).toEqual([])
    expect(plan.warnings.join(' ')).not.toMatch(/AI viết/)
    // chữ tự ghi vẫn có, mỗi dòng một lần
    const lines = ['Lửa bùng lên lúc chiều tối', 'Hàng trăm người đổ ra đường', 'Cứu hoả có mặt kịp thời']
    const own = texts(build(params({ texts: { on: true, lines } })).r).filter((c) => c.sceneId === 'body' && c.kind !== 'subtitle').sort((a, b) => a.start - b.start)
    expect(own.map((c) => c.text)).toEqual(lines)
  })
})

describe('chèn cảnh AI vào chỗ thiếu', () => {
  const aiClip = (id: string, kind: 'video' | 'image', dur: number): PlannedInsert => ({
    section: 'body',
    at: 0.5,
    sec: 5,
    prompt: 'xe cứu hoả lao trên phố',
    clip: { id, name: `${id}.mp4`, kind, durationSec: dur, order: 10_000, highlights: [{ from: 0, to: dur, what: 'xe cứu hoả', importance: 4, kind: 'detail' }], motion: null },
    media: { id, path: `/ai/${id}.mp4`, name: `${id}.mp4`, kind, role: 'broll', ...(kind === 'video' ? { durationSec: dur } : {}), hasAudio: false, codes: [] },
  })

  it('applyInserts: thay shot gần giữa thân, gộp shot ngắn cho đủ ≥ 2,5 s, lưới vẫn liền mạch', () => {
    const { clips } = world()
    const t = sectionTiming({ hookVoiceSec: 3, body: { form: 'music', durationSec: 30 }, cta: { on: true, text: 'Theo dõi' } })
    const a = assignClips(cutGrid(t, beats, 'dramatic', 1), clips, { seed: 1, mood: 'dramatic' }).assigned
    const warns: string[] = []
    const out = applyInserts(a, [aiClip('aiX', 'video', 5)], t, (m) => warns.push(m))
    const shot = out.find((x) => x.clipId === 'aiX')!
    expect(shot.dur).toBeGreaterThanOrEqual(2.5)
    const mid = (t.body.start + t.body.end) / 2
    expect(Math.abs(shot.start + shot.dur / 2 - mid)).toBeLessThan(4)
    for (let i = 1; i < out.length; i++) expect(out[i].start).toBeCloseTo(out[i - 1].start + out[i - 1].dur, 3)
    expect(out.reduce((s, x) => s + x.dur, 0)).toBeCloseTo(a.reduce((s, x) => s + x.dur, 0), 3)
    expect(warns).toEqual([])
  })

  it('planner + trình dựng: cảnh AI có trong media và nằm trên track hình; ảnh AI → Ken Burns', () => {
    const { plan, r } = build(params(), { inserts: [aiClip('aiV', 'video', 5), { ...aiClip('aiI', 'image', 0), at: 0.15 }] })
    expect(plan.index.media.map((m) => m.id)).toEqual(expect.arrayContaining(['aiV', 'aiI']))
    const main = r.project.tracks.find((t) => t.role === 'main')!.clips as VisualClip[]
    const ids = new Set(main.map((c) => plan.index.media.find((m) => m.path === (r.project.assets.find((a) => a.id === c.assetId)?.path ?? ''))?.id))
    expect(ids.has('aiV')).toBe(true)
    expect(ids.has('aiI')).toBe(true)
    expect(plan.assigned.find((x) => x.clipId === 'aiI')!.motion).toBe('kenburns')
    expect(plan.edl.notes!.join(' ')).toMatch(/2 cảnh AI/)
  })

  it('phụ đề lời mẫu theo bản Claude sửa chính tả; lần quay vẫn giữ lời nghe được', () => {
    const { plan } = build(params(), { speech: { segments: [{ clipId: 'c1', in: 0.5, out: 5, text: 'đại tiệc siêu xeo chính thức đổ bỡ', shown: 'đại tiệc siêu sale chính thức đổ bộ' }], media: [] } })
    const ln = plan.spec.scenes.flatMap((s) => s.lines).find((l) => l.id === 'body.s1')!
    expect(ln.text).toBe('đại tiệc siêu sale chính thức đổ bộ')
    expect(plan.takes.lines['body.s1'][0].heard).toBe('đại tiệc siêu xeo chính thức đổ bỡ')
  })

  it('thân «giọng của mẫu» không có B-roll → báo không chèn được vào thân', () => {
    const { plan } = build(params(), { inserts: [aiClip('aiV', 'video', 5)], speech: { segments: [{ clipId: 'c1', in: 0.5, out: 5, text: 'Lời thật', why: '' }], media: [] } })
    expect(plan.warnings.join(' ')).toMatch(/hook \/ CTA/)
  })
})

describe('Mẫu nhanh 0.9.4', () => {
  const VOICE = { body: { form: 'voice', narration: 'Lo ngại nguy cơ cháy nổ bình ga sau hàng loạt sự cố liên tiếp trong tuần, nhiều người dân đã chuyển sang dùng bếp từ cho an toàn.' }, durationSec: undefined }

  it('phụ đề nói tới đâu hiện tới đó: mỗi cụm một dòng ngắn ≤ 4 chữ, chữ hiện theo mốc giọng, không bật cả cụm', () => {
    const style = wordRevealSubs(redSubStyle(BUILTIN_STYLES[0]))
    expect(style.text.subtitles).toMatchObject({ maxLines: 1, reveal: 'word', wordsPerChunk: { min: 2, max: 4 } })
    const { r } = build(params(VOICE), {}, style)
    const subs = texts(r).filter((c) => c.kind === 'subtitle')
    expect(subs.length).toBeGreaterThan(5)
    for (const c of subs) {
      expect(c.text.split(/\s+/).length).toBeLessThanOrEqual(4)
      expect(c.text).not.toContain('\n')
      expect(c.reveal).toEqual({ unit: 'word' })
      expect(c.animationIn).toBeUndefined()
    }
    // có mốc từng chữ của giọng → chữ thứ 2 trở đi hiện muộn hơn chữ đầu
    const timed = subs.filter((c) => c.words?.length && c.words.length > 1)
    expect(timed.length).toBeGreaterThan(0)
    for (const c of timed) expect(c.words![1].start).toBeGreaterThan(c.words![0].start)
    // phụ đề nhỏ gọn: tối đa 6 chữ, một dòng
    const small = wordRevealSubs(smallSubStyle(BUILTIN_STYLES[0], null))
    expect(small.text.subtitles).toMatchObject({ maxLines: 1, wordsPerChunk: { min: 3, max: 6 } })
  })

  it('màu: «Giữ màu gốc» → không look, không tự cân; «Tự cân» (mặc định) → look nhẹ ≤ 0,3', () => {
    const orig = build(params({ color: 'original' })).plan.edl.grade!
    expect(orig.look).toBeUndefined()
    expect(orig.autoBalance).toBe(false)
    expect(orig.amount).toBe(0)
    const auto = build(params()).plan.edl.grade!
    expect(params().color).toBe('auto')
    expect(auto.autoBalance).toBe(true)
    expect(auto.amount).toBeLessThanOrEqual(0.3)
  })

  it('SFX theo nội dung: lời đọc nhắc giá → ka-ching đúng chữ «giá»; ghi chú «ít hiệu ứng» vẫn giữ tiếng tiền, bỏ whoosh điểm cắt', () => {
    const narr = 'Sau hàng loạt vụ việc, giá bếp từ chỉ còn 990 nghìn đồng, người dân đổ xô đi mua ngay trong tuần này.'
    const p = params({ body: { form: 'voice', narration: narr }, durationSec: undefined, notes: 'Ít hiệu ứng, sạch, khi nhắc đến giá có sfx tiền' })
    const { plan, r } = build(p, { fx: 'less', sfxRules: notesSfxRules(p.notes) })
    const body = plan.edl.scenes.find((x) => x.sceneId === 'body')!
    const cash = body.fx.filter((f) => f.kind === 'cash')
    expect(cash.length).toBeGreaterThan(0)
    expect(cash.length).toBeLessThanOrEqual(2)
    const first = cash[0].anchor
    expect(first.at).toBe('line')
    const ws = narr.split(/\s+/)
    expect(first.at === 'line' && ws[first.word ?? 0].toLowerCase()).toBe('giá')
    expect(body.fx.some((f) => f.kind === 'whoosh-double' || f.kind === 'swipe' || f.kind === 'zoom')).toBe(false)
    // ra timeline: có clip SFX «cash» (asset SFX giả lập không có → compile bỏ qua, nhưng EDL đã đúng)
    expect(r.project).toBeTruthy()
  })

  it('lời thân bằng file giọng thu sẵn: không cần gõ lời; không có cả lời lẫn file → báo thiếu', () => {
    const ok = TemplateJobSchema.safeParse({ sourceFolders: ['/src'], template: { id: 'news', params: { hook: { text: 'Tin nóng' }, body: { form: 'voice', narration: '', voiceFile: '/v/video1.m4a' } } } })
    expect(ok.success).toBe(true)
    const bad = TemplateJobSchema.safeParse({ sourceFolders: ['/src'], template: { id: 'news', params: { hook: { text: 'Tin nóng' }, body: { form: 'voice', narration: '' } } } })
    expect(bad.success).toBe(false)
  })
})

describe('(0.9.5) tít giống lời hook', () => {
  // hook thật người dùng gõ cho dựng hàng loạt (ảnh chụp bước 3)
  const HOOKS = [
    'cầm 10k thì chốt được gì ở phiên live gần 100 tiếng của gia đình nhà Nhân?',
    'khui hàng bom ná thở - bà Nhân ngỡ ngàng trước kho hàng bom của MAGIC khi tận mắt check var',
    'đột nhập kho hàng khổ nhì TikTok, bà Nhân phát hiện ra loạt deal nồi chiên hấp chỉ 9k',
  ]

  it('fromHook: tít = đúng lời hook (đè cả tít gõ tay / tít trong file); không bật thì giữ nguyên job', () => {
    const p = withHookHeadline(params({ hook: { text: HOOKS[2], card: { kicker: 'CHẤN ĐỘNG', headline: 'Tít cũ', fromHook: true } }, newsbox: { on: true } }))
    expect(p.hook.card.headline).toBe(HOOKS[2])
    expect(p.hook.text).toBe(HOOKS[2])
    const off = params({ hook: { text: HOOKS[2], card: { kicker: 'auto', headline: 'Tít cũ' } } })
    expect(withHookHeadline(off)).toBe(off)
    expect(off.hook.card.headline).toBe('Tít cũ')
  })

  it('lời hook → tít: gọn khoảng trắng; hook dài quá 200 ký tự cắt ở ranh giới từ', () => {
    expect(hookHeadline('  biến   lớn\n giữa phố  ')).toBe('biến lớn giữa phố')
    const long = hookHeadline('chấn động '.repeat(40))
    expect(long.length).toBeLessThanOrEqual(200)
    expect(long).toMatch(/(chấn|động)$/)
    expect(() => params({ hook: { text: 'chấn động '.repeat(38), card: { kicker: 'auto', fromHook: true } } })).not.toThrow()
  })

  it('box tin tức hiện đúng y lời hook; hook thật của người dùng vừa 4 dòng', () => {
    for (const h of HOOKS) expect(fitNewsbox(hookHeadline(h), '9:16').lines).toBeLessThanOrEqual(4)
    const p = withHookHeadline(params({ hook: { text: HOOKS[1], card: { kicker: 'CHẤN ĐỘNG', fromHook: true } }, newsbox: { on: true } }))
    const { r } = build(p, { card: { kicker: 'CHẤN ĐỘNG', headline: p.hook.card.headline!, slot: 'lower' } })
    expect(texts(r).some((c) => c.text === HOOKS[1])).toBe(true)
  })
})
