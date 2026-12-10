import { describe, expect, it } from 'vitest'
import { buildGraphic, formatVnd, graphicLabel, type GraphicContext } from '@shared/brain/graphics'
import { BUILTIN_TEXT_PRESETS, textClipFromPreset } from '@shared/brain/text-presets'
import { GraphicSchema, type Graphic } from '@shared/brain/edl'
import { BrandKitSchema, type BrandKit } from '@shared/library'
import { TextClipSchema, type TextClip } from '@shared/schema/project'
import { sec } from '@shared/time'
import { createTextClip } from '@shared/timeline/factory'
import {
  COUNTER_UP_SPAN,
  counterDisplay,
  counterLayoutText,
  formatCounter,
  textFrameParams,
  textNeedsSequence,
  textParamsKey,
} from '@shared/timeline/render-model'

const words = (t: string): string[] => t.split(/\s+/).filter(Boolean)
const params = (c: TextClip, local: number, units?: { lines: number; items: number }) => textFrameParams(c, local, c.text.length, words(c.text), units)

describe('Chữ đồ hoạ — tham số khung (hiện dần, gạch chạy, bộ đếm)', () => {
  it('hiện dần từng từ: rải đều 70% đầu clip khi không có mốc; theo mốc từ khi có', () => {
    const c = createTextClip('một hai ba bốn', 0, { duration: sec(3) })
    expect(textNeedsSequence(c)).toBe(false)
    c.animationIn = { type: 'fade', duration: sec(0.2) }
    c.reveal = { unit: 'word' }
    expect(textNeedsSequence(c)).toBe(true)
    expect(params(c, 0).revealCount).toBe(1)
    expect(params(c, sec(1.05)).revealCount).toBe(3)
    expect(params(c, sec(2.2)).revealCount).toBe(4)
    expect(params(c, sec(2.9)).revealCount).toBe(4)
    // cùng trạng thái → cùng khoá (khử trùng ảnh khi xuất), khác trạng thái → khác khoá
    expect(textParamsKey(params(c, sec(2.2)))).toBe(textParamsKey(params(c, sec(2.9))))
    expect(textParamsKey(params(c, 0))).not.toBe(textParamsKey(params(c, sec(1.05))))
    c.words = [
      { text: 'một', start: sec(0.5), end: sec(0.8) },
      { text: 'hai', start: sec(0.8), end: sec(1.2) },
      { text: 'ba', start: sec(1.2), end: sec(2) },
      { text: 'bốn', start: sec(2), end: sec(2.5) },
    ]
    expect(params(c, sec(0.2)).revealCount).toBe(0)
    expect(params(c, sec(1)).revealCount).toBe(2)
    expect(params(c, sec(2.1)).revealCount).toBe(4)
  })

  it('hiện dần từng dòng / từng mục dùng số dòng & số mục của bố cục', () => {
    const c = createTextClip('Mục một\nMục hai\nMục ba', 0, { duration: sec(2.1) })
    c.reveal = { unit: 'item' }
    expect(params(c, 0).revealCount).toBe(1)
    expect(params(c, sec(0.5)).revealCount).toBe(2)
    expect(params(c, sec(1.5)).revealCount).toBe(3)
    c.reveal = { unit: 'line' }
    // bố cục tự xuống dòng thành 6 dòng
    expect(params(c, sec(0.5), { lines: 6, items: 3 }).revealCount).toBe(3)
    expect(params(c, sec(2), { lines: 6, items: 3 }).revealCount).toBe(6)
  })

  it('gạch ngang chạy dần trong animUs rồi giữ nguyên; gạch tĩnh không cần chuỗi ảnh', () => {
    const c = createTextClip('1.590K', 0, { duration: sec(2) })
    c.style.strike = { color: '#ff0000', width: 6 }
    expect(textNeedsSequence(c)).toBe(false)
    expect(params(c, 0).strikeP).toBeUndefined()
    c.style.strike.animUs = sec(0.4)
    expect(textNeedsSequence(c)).toBe(true)
    expect(params(c, 0).strikeP).toBe(0)
    const mid = params(c, sec(0.2)).strikeP!
    expect(mid).toBeGreaterThan(0.3)
    expect(mid).toBeLessThan(1)
    expect(params(c, sec(0.4)).strikeP).toBe(1)
    expect(textParamsKey(params(c, sec(0.5)))).toBe(textParamsKey(params(c, sec(1.9))))
    expect(textParamsKey(params(c, sec(0.1)))).not.toBe(textParamsKey(params(c, sec(0.3))))
  })

  it('bộ đếm: tăng chậm dần tới số cuối ở 85% clip; đếm lùi đều theo thời gian thật; {n} trong chữ', () => {
    const c = createTextClip('', 0, { duration: sec(3) })
    c.counter = { from: 0, to: 1_590_000, format: 'vnd' }
    expect(textNeedsSequence(c)).toBe(true)
    expect(params(c, 0).counterText).toBe('0đ')
    const mid = params(c, sec(1)).counterText!
    expect(mid).toMatch(/^[\d.]+đ$/)
    expect(params(c, sec(3) * COUNTER_UP_SPAN).counterText).toBe('1.590.000đ')
    expect(params(c, sec(2.99)).counterText).toBe('1.590.000đ')
    expect(textParamsKey(params(c, sec(2.7)))).toBe(textParamsKey(params(c, sec(2.99))))
    expect(textParamsKey(params(c, 0))).not.toBe(textParamsKey(params(c, sec(1))))
    // khung giữ cỡ theo chuỗi rộng nhất
    expect(counterLayoutText(c)).toBe('8.888.888đ')

    const d = createTextClip('CÒN {n} NGÀY', 0, { duration: sec(3) })
    d.counter = { from: 3, to: 0, format: 'days' }
    expect(params(d, 0).counterText).toBe('CÒN 3 NGÀY')
    expect(params(d, sec(1.2)).counterText).toBe('CÒN 2 NGÀY')
    expect(params(d, sec(2.9)).counterText).toBe('CÒN 0 NGÀY')
    expect(counterLayoutText(d)).toBe('CÒN 8 NGÀY')

    const t = createTextClip('', 0, { duration: sec(10) })
    t.counter = { from: 3725, to: 3715, format: 'hh:mm:ss' }
    expect(params(t, 0).counterText).toBe('01:02:05')
    expect(params(t, sec(5)).counterText).toBe('01:02:00')
    expect(counterDisplay({ ...t, text: '' }, 59)).toBe('00:00:59')
    expect(formatCounter(65, 'mm:ss')).toBe('01:05')
    expect(formatCounter(1234567, 'int')).toBe('1.234.567')
    expect(formatCounter(899_600, 'k')).toBe('900K')
  })

  it('định dạng tiền Việt', () => {
    expect(formatVnd(1_590_000)).toBe('1.590.000đ')
    expect(formatVnd(1_590_000, 'k')).toBe('1.590K')
    expect(formatVnd(900_000, 'k')).toBe('900K')
    expect(formatVnd(1500, 'k')).toBe('1,5K')
    expect(formatVnd(0)).toBe('0đ')
  })
})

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
  slogan: 'Sống khoẻ mỗi ngày',
})

const ALL: Graphic[] = [
  { kind: 'headline', text: 'Giảm 50% chỉ hôm nay' },
  { kind: 'price', label: 'Giá sốc', old: 1_590_000, new: 900_000, code: 'A-100' },
  { kind: 'price', new: 900 },
  { kind: 'code', code: 'A-100' },
  { kind: 'datetime', date: '27/11', time: '9h-22h' },
  { kind: 'cta', text: 'Mua ngay' },
  { kind: 'list', items: ['Chống dính', 'Bảo hành 2 năm', 'Giao nhanh'], reveal: 'item' },
  { kind: 'list', items: ['Một', 'Hai'], reveal: 'all' },
  { kind: 'voucher', values: ['50K', '100K', 'Freeship'] },
  { kind: 'countdown', from: 10, to: 0, unit: 'sec' },
  { kind: 'countdown', from: 3, to: 0, unit: 'days' },
  { kind: 'countdown', from: 3600, to: 3590, unit: 'hms' },
  { kind: 'keyword', text: 'Siêu bền', reveal: 'word' },
  { kind: 'keyword', text: 'Nhẹ tay', reveal: 'line' },
  { kind: 'keyword', text: 'Đẹp', reveal: 'none' },
  { kind: 'endcard', text: 'Cảm ơn đã xem', logo: true },
  { kind: 'endcard', logo: true },
  { kind: 'newscard', kicker: 'Chấn động', headline: 'Vừa nhận hộp quà cho sinh nhật tiền tỉ, Phạm Thoại đứng hình về thứ bốc khói bên trong' },
  { kind: 'newscard', headline: 'Toang thật rồi' },
  { kind: 'newsbox', kicker: 'CHẤN ĐỘNG', headline: 'Vừa nhận hộp quà cho sinh nhật tiền tỉ, Phạm Thoại đứng hình về thứ bốc khói bên trong' },
  { kind: 'newsbox', headline: 'Toang thật rồi' },
  { kind: 'punch', line1: 'Nồi chiên không dầu', line2: '199 rẻ điêng' },
  { kind: 'punch', line1: 'Săn ngay trên live | 10h - 26.11' },
]

describe('buildGraphic — đồ hoạ EDL → clip chữ', () => {
  it('mọi loại đồ hoạ (9:16 & 16:9, có/không thương hiệu) cho clip hợp lệ, nằm trong khoảng thời gian', () => {
    for (const aspect of ['9:16', '16:9'] as const) {
      for (const brand of [null, BRAND]) {
        for (const slot of ['top', 'middle', 'lower'] as const) {
          ALL.forEach((g, gi) => {
            GraphicSchema.parse(g)
            const ctx: GraphicContext = { start: sec(5), duration: sec(2.5), aspect, slot, brand, sceneId: 'sc1', idPrefix: `g${gi}` }
            const clips = buildGraphic(g, ctx)
            if (g.kind !== 'endcard') expect(clips.length, g.kind).toBeGreaterThan(0)
            const ids = new Set<string>()
            for (const c of clips) {
              expect(() => TextClipSchema.parse(c), `${g.kind} ${aspect}`).not.toThrow()
              expect(c.start).toBeGreaterThanOrEqual(ctx.start)
              expect(c.start + c.duration).toBeLessThanOrEqual(ctx.start + ctx.duration)
              expect(['title', 'caption']).toContain(c.kind)
              expect(c.ai?.generated).toBe(true)
              expect(c.sceneId).toBe('sc1')
              expect(c.id.startsWith(`g${gi}-`)).toBe(true)
              expect(c.transform.y).toBeGreaterThan(0.05)
              expect(c.transform.y).toBeLessThan(0.95)
              ids.add(c.id)
            }
            expect(ids.size).toBe(clips.length)
          })
        }
      }
    }
  })

  it('giá: giá cũ gạch chạy ~0,4s, giá mới bật vào sau ~0,35s, nhãn & mã; tất định', () => {
    const g: Graphic = { kind: 'price', label: 'Giá sốc', old: 1_590_000, new: 900_000 }
    const ctx: GraphicContext = { start: sec(10), duration: sec(3), aspect: '9:16', slot: 'lower', idPrefix: 'p1' }
    const clips = buildGraphic(g, ctx)
    expect(clips.map((c) => c.text)).toEqual(['Giá sốc', '1.590K', '900K'])
    const [label, old, nw] = clips
    expect(old.style.strike?.animUs).toBe(sec(0.4))
    expect(textNeedsSequence(old)).toBe(true)
    expect(nw.start).toBe(sec(10.35))
    expect(nw.start + nw.duration).toBe(sec(13))
    expect(nw.animationIn?.type).toBe('pop')
    expect(nw.style.fontSize).toBeGreaterThan(old.style.fontSize * 1.8)
    // xếp chồng: nhãn trên, giá cũ, giá mới dưới cùng
    expect(label.transform.y).toBeLessThan(old.transform.y)
    expect(old.transform.y).toBeLessThan(nw.transform.y)
    expect(buildGraphic(g, ctx)).toEqual(clips)
    expect(graphicLabel(g)).toBe('Giá 1.590K → 900K')
    // không có giá cũ → chỉ giá mới, không trễ; số < 1000 coi là nghìn đồng
    const only = buildGraphic({ kind: 'price', new: 900 }, ctx)
    expect(only).toHaveLength(1)
    expect(only[0].text).toBe('900K')
    expect(only[0].start).toBe(sec(10))
    // id ổn định cả khi không truyền idPrefix
    const a = buildGraphic(g, { ...ctx, idPrefix: undefined })
    expect(a.map((c) => c.id)).toEqual(buildGraphic(g, { ...ctx, idPrefix: undefined }).map((c) => c.id))
  })

  it('tiêu đề nhấn số; danh sách & voucher hiện từng mục; đếm ngược đúng định dạng; từ khoá khớp lời đọc', () => {
    const ctx: GraphicContext = { start: 0, duration: sec(3), aspect: '16:9', slot: 'middle', brand: BRAND }
    const [h] = buildGraphic({ kind: 'headline', text: 'Giảm 50% chỉ hôm nay' }, ctx)
    expect(h.style.emphasis).toEqual({ words: [1], color: '#FFC107' })
    expect(h.animationIn?.type).toBe('pop')
    expect(h.style.fontFamily).toContain('Brand Head')
    const [l] = buildGraphic({ kind: 'list', items: ['A', 'B', 'C'], reveal: 'item' }, ctx)
    expect(l.reveal).toEqual({ unit: 'item' })
    expect(l.text.split('\n')).toHaveLength(3)
    const [v] = buildGraphic({ kind: 'voucher', values: ['50K', 'Freeship'] }, ctx)
    expect(v.text).toBe('VOUCHER 50K\nFreeship')
    expect(v.reveal).toEqual({ unit: 'item' })
    expect(v.style.background?.color).toBe('#0A6E3C')
    const fmt = (unit: 'sec' | 'days' | 'hms') => buildGraphic({ kind: 'countdown', from: 5, to: 0, unit }, ctx)[0].counter?.format
    expect([fmt('sec'), fmt('days'), fmt('hms')]).toEqual(['int', 'days', 'hh:mm:ss'])
    const [dt] = buildGraphic({ kind: 'datetime', date: '27/11', time: '9h-22h' }, ctx)
    expect(dt.text).toBe('27/11 • 9h – 22h')
    expect(dt.style.uppercase).toBe(true)
    const [cd] = buildGraphic({ kind: 'code', code: 'A-100' }, ctx)
    expect(cd.text).toBe('MÃ A-100')
    const [k] = buildGraphic(
      { kind: 'keyword', text: 'Siêu bền, siêu nhẹ', reveal: 'word' },
      {
        ...ctx,
        words: [
          { text: 'nồi', start: 0, end: sec(0.3) },
          { text: 'siêu', start: sec(0.4), end: sec(0.7) },
          { text: 'bền', start: sec(0.7), end: sec(1) },
          { text: 'siêu', start: sec(1.1), end: sec(1.4) },
          { text: 'nhẹ', start: sec(1.4), end: sec(1.8) },
        ],
      },
    )
    expect(k.reveal).toEqual({ unit: 'word' })
    expect(k.words?.map((w) => w.start)).toEqual([sec(0.4), sec(0.7), sec(1.1), sec(1.4)])
    expect(params(k, sec(0.8)).revealCount).toBe(2)
    const [e] = buildGraphic({ kind: 'endcard', logo: true }, ctx)
    expect(e.text).toBe('Sống khoẻ mỗi ngày')
    expect(buildGraphic({ kind: 'endcard', logo: true }, { ...ctx, brand: null })).toEqual([])
  })

  it('khung tít: nhãn màu chính đè lên mép trên hộp trắng viền đậm chữ màu chính; không nhãn thì chỉ hộp', () => {
    const g: Graphic = { kind: 'newscard', kicker: 'Chấn động', headline: 'Vừa nhận hộp quà cho sinh nhật tiền tỉ, Phạm Thoại đứng hình' }
    for (const slot of ['top', 'lower'] as const) {
      const clips = buildGraphic(g, { start: 0, duration: sec(4), aspect: '9:16', slot, brand: BRAND, idPrefix: 'nc' })
      expect(clips).toHaveLength(2)
      const [head, kicker] = clips
      // hộp tít vẽ trước, nhãn vẽ sau (đè lên viền)
      expect(head.text).toContain('Phạm Thoại')
      expect(kicker.text).toBe('Chấn động')
      expect(head.style.background?.color).toBe('#FFFFFF')
      expect(head.style.background?.border?.width).toBeGreaterThan(4)
      expect(head.style.background?.shadow).toBeDefined()
      expect(head.style.color).toBe(BRAND.primary)
      expect(head.style.uppercase).toBe(true)
      expect(kicker.style.background?.color).toBe(BRAND.primary)
      expect(kicker.style.background?.border?.color).toBe('#FFFFFF')
      expect(kicker.start).toBeGreaterThan(head.start) // nhãn bật sau một nhịp
      // nhãn nằm trên tâm hộp và chồng lên mép trên hộp (không tách rời)
      expect(kicker.transform.y).toBeLessThan(head.transform.y)
      expect(head.transform.y - kicker.transform.y).toBeLessThan(0.12)
    }
    const top = buildGraphic(g, { start: 0, duration: sec(4), aspect: '9:16', slot: 'top', brand: null })
    const low = buildGraphic(g, { start: 0, duration: sec(4), aspect: '9:16', slot: 'lower', brand: null })
    expect(top[0].transform.y).toBeLessThan(low[0].transform.y)
    const solo = buildGraphic({ kind: 'newscard', headline: 'Toang thật rồi' }, { start: 0, duration: sec(3), aspect: '9:16', slot: 'lower', brand: null })
    expect(solo).toHaveLength(1)
    expect(graphicLabel(g)).toContain('Chấn động')
  })

  it('chữ tóm ý: dòng 1 trắng viền đen, dòng 2 màu chính to hơn hiện sau; "|" tự tách 2 dòng', () => {
    const clips = buildGraphic({ kind: 'punch', line1: 'Nồi chiên không dầu', line2: '199 rẻ điêng' }, { start: sec(1), duration: sec(3), aspect: '9:16', slot: 'top', brand: BRAND })
    expect(clips.map((c) => c.text)).toEqual(['Nồi chiên không dầu', '199 rẻ điêng'])
    expect(clips[0].style.color).toBe('#FFFFFF')
    expect(clips[0].style.stroke?.color).toBe('#000000')
    expect(clips[1].style.color).toBe(BRAND.primary)
    expect(clips[1].style.fontSize).toBeGreaterThan(clips[0].style.fontSize)
    expect(clips[1].start).toBeGreaterThan(clips[0].start)
    expect(clips[1].transform.y).toBeGreaterThan(clips[0].transform.y)
    const split = buildGraphic({ kind: 'punch', line1: 'Săn ngay trên live | 10h - 26.11' }, { start: 0, duration: sec(3), aspect: '9:16', slot: 'middle', brand: null })
    expect(split.map((c) => c.text)).toEqual(['Săn ngay trên live', '10h - 26.11'])
    const one = buildGraphic({ kind: 'punch', line1: 'Giá sốc' }, { start: 0, duration: sec(2), aspect: '16:9', slot: 'top', brand: null })
    expect(one).toHaveLength(1)
  })

  it('kiểu chữ cài sẵn dùng được ở shared (main)', () => {
    const p = BUILTIN_TEXT_PRESETS.find((x) => x.id === 'lower-third')!
    const c = textClipFromPreset(p, sec(1), '9:16', 'Tên')
    expect(TextClipSchema.parse(c).text).toBe('Tên')
    expect(c.transform.x).toBe(0.3)
  })
})
