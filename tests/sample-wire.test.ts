/**
 * 0.9 — dạng gửi Claude khi học mẫu: API từ chối lược đồ quá lớn («compiled grammar is too large»), nên các danh sách
 * dài (phông, chuyển cảnh, SFX) là chữ tự do rồi app tự chuẩn hoá. Test giả không bắt được lỗi API đó → canh kích thước ở đây.
 */
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { defaultTextLayout, normalizeSampleAnalysis, SampleAnalysisSchema, SampleAnalysisWireSchema, SampleLayoutWireSchema, type SampleAnalysisWire, type SampleLayoutWire } from '../src/main/sample/claude'

function walk(node: unknown, visit: (n: Record<string, unknown>, inArray: boolean) => void, inArray = false): void {
  if (!node || typeof node !== 'object') return
  const n = node as Record<string, unknown>
  visit(n, inArray)
  for (const [k, v] of Object.entries(n)) {
    if (Array.isArray(v)) v.forEach((x) => walk(x, visit, inArray))
    else walk(v, visit, inArray || k === 'items')
  }
}

const text = (o: Partial<SampleAnalysisWire['texts'][number]> = {}): SampleAnalysisWire['texts'][number] => ({
  role: 'title',
  present: true,
  position: 'middle',
  fontSeen: '',
  fontId: 'bungee',
  googleFont: '',
  paidFont: false,
  weight: 'black',
  italic: false,
  color: '#FFFFFF',
  strokeColor: '',
  strokeWidth: 0,
  boxColor: '',
  boxRadius: 0,
  shadow: false,
  uppercase: true,
  size: 'large',
  letterSpacing: 'normal',
  animIn: 'pop',
  animInSpeed: 'fast',
  animOut: 'fade',
  wordsMin: 0,
  wordsMax: 0,
  highlight: 'none',
  highlightColor: '',
  holdSec: 0,
  note: '',
  ...o,
})

const lay = (o: Partial<SampleLayoutWire['texts'][number]> = {}): SampleLayoutWire['texts'][number] => ({
  role: 'title',
  y: 0.45,
  x: 0.5,
  widthFrac: 0.8,
  align: 'center',
  lines: 3,
  wordsPerLine: 5,
  example: '',
  timing: 'video',
  boxPadding: 0,
  boxBorderColor: '',
  boxBorderWidth: 0,
  boxShadowColor: '',
  boxShadowOffset: 0,
  boxShadowBlur: 0,
  textShadowColor: '',
  kickerText: '',
  kickerColor: '',
  kickerBoxColor: '',
  ...o,
})

const wire = (o: Partial<SampleAnalysisWire> = {}): SampleAnalysisWire => ({
  summary: 'x',
  texts: [text()],
  transitions: [{ type: 'fade', share: 1, speed: 'normal' }],
  stickers: 'none',
  stickerNotes: '',
  colorLook: SampleAnalysisSchema.shape.colorLook.options[0],
  overlays: [],
  zoom: { punchIn: false, slowZoom: false, shake: false },
  music: { present: false, mood: SampleAnalysisSchema.shape.music.shape.mood.options[0], genre: '', query: '' },
  energy: 'medium',
  sfx: [],
  rules: [],
  ...o,
})

describe.each([
  ['phong cách', SampleAnalysisWireSchema],
  ['bố cục chữ', SampleLayoutWireSchema],
] as const)('lược đồ gửi Claude khi học mẫu — %s', (_n, schema) => {
  const json = z.toJSONSchema(schema)
  it('không có danh sách lựa chọn dài (phông / chuyển cảnh / SFX đã thành chữ tự do)', () => {
    let longest = 0
    walk(json, (n) => {
      if (Array.isArray(n.enum)) longest = Math.max(longest, n.enum.length)
    })
    expect(longest).toBeLessThanOrEqual(20)
  })
  it('không có trường tuỳ chọn trong mảng (mỗi trường tuỳ chọn làm lược đồ phình to)', () => {
    const optional: string[] = []
    walk(json, (n, inArray) => {
      if (!inArray || n.type !== 'object' || !n.properties) return
      const req = new Set((n.required as string[]) ?? [])
      for (const k of Object.keys(n.properties as object)) if (!req.has(k)) optional.push(k)
    })
    expect(optional).toEqual([])
  })
})

describe('lược đồ gửi Claude — tách 2 lượt', () => {
  const props = (j: unknown): number => {
    let n = 0
    walk(j, (x, inArray) => {
      if (inArray && x.type === 'object' && x.properties) n = Math.max(n, Object.keys(x.properties as object).length)
    })
    return n
  }
  it('mỗi mục chữ của từng lượt ít trường hơn hẳn mục chữ gộp (gộp thì API báo «grammar too large»)', () => {
    const merged = props(z.toJSONSchema(SampleAnalysisSchema))
    expect(props(z.toJSONSchema(SampleAnalysisWireSchema))).toBeLessThanOrEqual(merged - 15)
    expect(props(z.toJSONSchema(SampleLayoutWireSchema))).toBeLessThanOrEqual(merged / 2)
  })
  it('tổng số lựa chọn trong các danh sách ít hơn nửa dạng chuẩn', () => {
    const total = (j: unknown): number => {
      let n = 0
      walk(j, (x) => {
        if (Array.isArray(x.enum)) n += x.enum.length
      })
      return n
    }
    expect(total(z.toJSONSchema(SampleAnalysisWireSchema))).toBeLessThan(total(z.toJSONSchema(SampleAnalysisSchema)) / 2)
  })
})

describe('chuẩn hoá câu trả lời', () => {
  it('ghép số đo bố cục theo loại chữ; thiếu số đo → bố cục mặc định theo vị trí', () => {
    const a = normalizeSampleAnalysis(
      wire({ texts: [text({ role: 'title' }), text({ role: 'subtitle', position: 'bottom', wordsMax: 3 })] }),
      { texts: [lay({ role: 'title', y: 0.42, kickerText: 'CHẤN ĐỘNG', boxBorderWidth: 8 })] },
    )
    expect(a.texts[0]).toMatchObject({ role: 'title', y: 0.42, kickerText: 'CHẤN ĐỘNG', boxBorderWidth: 8 })
    expect(a.texts[1]).toMatchObject({ role: 'subtitle', y: 0.78, timing: 'speech', wordsPerLine: 3 })
    expect(a.texts[1]).not.toHaveProperty('role', 'title')
    expect(SampleAnalysisSchema.safeParse(a).success).toBe(true)
    expect(defaultTextLayout({ role: 'title', position: 'top', wordsMax: 0 })).toMatchObject({ y: 0.18, timing: 'hook', wordsPerLine: 5 })
  })
  it('2 mục cùng loại → lấy số đo lần lượt', () => {
    const a = normalizeSampleAnalysis(wire({ texts: [text({ role: 'caption' }), text({ role: 'caption' })] }), { texts: [lay({ role: 'caption', y: 0.2 }), lay({ role: 'caption', y: 0.8 })] })
    expect(a.texts.map((t) => t.y)).toEqual([0.2, 0.8])
  })
  it('phông: đúng id giữ nguyên; ghi tên họ → đổi ra id; lạ hẳn → phông đầu danh sách', () => {
    const a = normalizeSampleAnalysis(wire({ texts: [text({ fontId: 'bungee' }), text({ fontId: 'Bungee' }), text({ fontId: 'xyz', googleFont: 'Be Vietnam Pro' }), text({ fontId: 'zzz' })] }))
    expect(a.texts[0].fontId).toBe('bungee')
    expect(a.texts[1].fontId).toBe('bungee')
    expect(a.texts[2].fontId).toBe('be-vietnam-pro')
    expect(SampleAnalysisSchema.shape.texts.element.shape.fontId.options).toContain(a.texts[3].fontId)
  })
  it('màu rỗng / sai → không có; #abc → #AABBCC; kết quả hợp lệ theo dạng chuẩn', () => {
    const a = normalizeSampleAnalysis(wire({ texts: [text({ strokeColor: '', boxColor: '#e11d2e', highlightColor: '#abc' }), text({ strokeColor: 'đỏ' })] }))
    expect(a.texts[0]).not.toHaveProperty('strokeColor')
    expect(a.texts[0].boxColor).toBe('#e11d2e')
    expect(a.texts[0].highlightColor).toBe('#AABBCC')
    expect(a.texts[1]).not.toHaveProperty('strokeColor')
    expect(SampleAnalysisSchema.safeParse(a).success).toBe(true)
  })
  it('chuyển cảnh lạ bị bỏ; bỏ hết → cắt thẳng', () => {
    expect(normalizeSampleAnalysis(wire({ transitions: [{ type: 'Fade', share: 0.7, speed: 'fast' }, { type: 'warp-9000', share: 0.3, speed: 'fast' }] })).transitions).toEqual([{ type: 'fade', share: 0.7, speed: 'fast' }])
    expect(normalizeSampleAnalysis(wire({ transitions: [{ type: 'warp-9000', share: 1, speed: 'fast' }] })).transitions).toEqual([{ type: 'none', share: 1, speed: 'normal' }])
  })
  it('SFX lạ → "other" + tìm theo chính câu Claude ghi', () => {
    const a = normalizeSampleAnalysis(
      wire({
        sfx: [
          { trigger: 'cut', sound: 'whoosh', otherQuery: '', offsetSec: 0, every: 1, why: '' },
          { trigger: 'cut', sound: 'cash-register', otherQuery: '', offsetSec: 0, every: 1, why: '' },
          { trigger: 'cut', sound: 'other', otherQuery: 'camera shutter', offsetSec: 0, every: 1, why: '' },
        ],
      }),
    )
    expect(a.sfx.map((x) => [x.sound, x.otherQuery])).toEqual([
      ['whoosh', ''],
      ['other', 'cash register'],
      ['other', 'camera shutter'],
    ])
  })
})
