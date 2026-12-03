/**
 * Mẫu nhanh — thời lượng Hook/Thân/CTA và rải chữ trong thân (hàm thuần dùng chung form ↔ lúc dựng).
 */
import { describe, expect, it } from 'vitest'
import { ctaLength, estimateSpeechSec, sectionTiming } from '@shared/templates/timing'
import { readSec, spreadTexts, TEXT_GAP, TEXT_GUARD_END } from '@shared/templates/spread'
import { TemplateJobSchema } from '@shared/templates/job'

describe('sectionTiming', () => {
  it('thân "chỉ nhạc": tổng đúng T, CTA 2.5–3.5s ở cuối, thân = phần còn lại', () => {
    const t = sectionTiming({ hookVoiceSec: 3.2, body: { form: 'music', durationSec: 30 }, cta: { on: true, text: 'Theo dõi kênh để xem tiếp' } })
    expect(t.error).toBeUndefined()
    expect(t.total).toBe(30)
    expect(t.hook.end).toBeCloseTo(3.55, 2)
    expect(t.body.start).toBe(t.hook.end)
    expect(t.cta!.end).toBe(30)
    expect(t.cta!.end - t.cta!.start).toBeCloseTo(ctaLength('Theo dõi kênh để xem tiếp'), 2)
    expect(t.body.end).toBe(t.cta!.start)
  })

  it('không bật CTA → thân chạy tới hết video', () => {
    const t = sectionTiming({ hookVoiceSec: 2, body: { form: 'music', durationSec: 20 }, cta: { on: false } })
    expect(t.cta).toBeNull()
    expect(t.body.end).toBe(20)
  })

  it('tổng quá ngắn → báo lỗi rõ ràng kèm thời lượng tối thiểu', () => {
    const t = sectionTiming({ hookVoiceSec: 6, body: { form: 'music', durationSec: 10 }, cta: { on: true, text: 'Mua ngay' } })
    expect(t.error).toMatch(/cần ít nhất \d+s/)
  })

  it('bắt nhịp: thân vào đúng nhịp sau hook, CTA vào đúng phách mạnh', () => {
    const beats = Array.from({ length: 80 }, (_, i) => i * 0.5)
    const downbeats = beats.filter((_, i) => i % 4 === 0)
    const t = sectionTiming({ hookVoiceSec: 3.1, body: { form: 'music', durationSec: 30 }, cta: { on: true, text: 'Đăng ký ngay' }, beats, downbeats })
    expect(t.hook.end % 0.5).toBeCloseTo(0, 5)
    expect(t.hook.end).toBeGreaterThanOrEqual(3.45)
    expect(beats).toContain(t.cta!.start)
    // gần đầu ô nhịp (≤ 0.12s chênh) → ưu tiên đầu ô nhịp
    const t2 = sectionTiming({ hookVoiceSec: 3.1, body: { form: 'music', durationSec: 30.45 }, cta: { on: true, text: 'Đăng ký ngay' }, beats, downbeats })
    expect(downbeats).toContain(t2.cta!.start)
    expect(t.total).toBe(30)
  })

  it('thân "nhạc + voice": tổng theo độ dài lời, thời lượng đặt dài hơn thì nhạc kéo tiếp', () => {
    const t = sectionTiming({ hookVoiceSec: 3, body: { form: 'voice', narrationSec: 15 }, cta: { on: true, text: 'Theo dõi ngay' } })
    expect(t.narration).toEqual({ start: t.body.start, end: t.body.start + 15 })
    expect(t.body.end).toBeCloseTo(t.body.start + 15.6, 2)
    const longer = sectionTiming({ hookVoiceSec: 3, body: { form: 'voice', narrationSec: 15, durationSec: 30 }, cta: { on: true, text: 'Theo dõi ngay' } })
    expect(longer.total).toBeCloseTo(30, 1)
    const shorter = sectionTiming({ hookVoiceSec: 3, body: { form: 'voice', narrationSec: 15, durationSec: 12 }, cta: { on: false } })
    expect(shorter.total).toBeGreaterThan(18)
    expect(shorter.warnings.join(' ')).toMatch(/dài hơn thời lượng đặt/)
  })

  it('ước lượng thời gian đọc tiếng Việt hợp lý', () => {
    const s = estimateSpeechSec('Chấn động! Vừa mở hộp quà, cả nhà đứng hình vì thứ bốc khói bên trong.')
    expect(s).toBeGreaterThan(3)
    expect(s).toBeLessThan(6)
    expect(estimateSpeechSec('')).toBe(0)
  })
})

describe('spreadTexts', () => {
  const lines = ['Hàng trăm người đổ ra đường', 'Lực lượng chức năng có mặt', 'Nguyên nhân ban đầu được xác định', 'Thiệt hại ước tính hàng tỷ đồng', 'Người dân được khuyến cáo tránh khu vực']

  it('mỗi dòng đúng một lần, đúng thứ tự, không chồng nhau, kết thúc trước CTA', () => {
    const r = spreadTexts(lines, 3.5, 27)
    expect(r.fits).toBe(true)
    expect(r.items.map((i) => i.text)).toEqual(lines)
    for (let i = 0; i < r.items.length; i++) {
      const it = r.items[i]
      expect(it.end - it.start).toBeGreaterThanOrEqual(1.2 - 1e-6)
      expect(it.end - it.start).toBeLessThanOrEqual(6 + 1e-6)
      if (i > 0) expect(it.start).toBeGreaterThanOrEqual(r.items[i - 1].end + TEXT_GAP - 1e-3)
    }
    expect(r.items[r.items.length - 1].end).toBeLessThanOrEqual(27 - TEXT_GUARD_END + 1e-6)
    expect(r.items[0].start).toBeGreaterThanOrEqual(3.5)
  })

  it('rải đều: khoảng cách giữa các lần xuất hiện gần bằng nhau, phủ tới gần cuối thân', () => {
    const r = spreadTexts(lines, 3.5, 27)
    const gaps = r.items.slice(1).map((it, i) => it.start - r.items[i].start)
    const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length
    for (const g of gaps) expect(Math.abs(g - avg)).toBeLessThan(0.01)
    expect(r.items[r.items.length - 1].end).toBeGreaterThan(27 - TEXT_GUARD_END - 3)
  })

  it('quá nhiều dòng → báo lỗi, không lặp, không bỏ ngầm', () => {
    const many = Array.from({ length: 12 }, (_, i) => `Dòng số ${i + 1}`)
    const r = spreadTexts(many, 3, 12)
    expect(r.fits).toBe(false)
    expect(r.items).toEqual([])
    expect(r.error).toMatch(/tối đa \d+ dòng/)
    expect(spreadTexts(many.slice(0, r.maxLines), 3, 12).fits).toBe(true)
  })

  it('đổi chữ đúng điểm cắt hình khi gần', () => {
    const base = spreadTexts(lines.slice(0, 3), 3, 21)
    const cut = base.items[1].start + 0.2
    const r = spreadTexts(lines.slice(0, 3), 3, 21, { cuts: [cut] })
    expect(r.items[1].start).toBeCloseTo(cut, 5)
  })

  it('một dòng dài → hiện đủ để đọc', () => {
    const r = spreadTexts(['Một dòng chữ khá dài để kiểm tra thời gian hiện trên màn hình'], 3, 20)
    expect(r.items[0].end - r.items[0].start).toBeGreaterThanOrEqual(readSec('Một dòng chữ khá dài để kiểm tra thời gian hiện trên màn hình') - 1e-6)
  })
})

describe('TemplateJobSchema', () => {
  it('điền mặc định hợp lý và kiểm tra ràng buộc thân/chữ/CTA', () => {
    const ok = TemplateJobSchema.parse({ sourceFolders: ['/x'], template: { id: 'news', params: { hook: { text: 'Chấn động!' }, durationSec: 30, body: { form: 'music' } } } })
    expect(ok.count).toBe(1)
    expect(ok.aspect).toBe('9:16')
    expect(ok.export.on).toBe(true)
    expect(ok.template.params.mood).toBe('dramatic')
    const bad = TemplateJobSchema.safeParse({ sourceFolders: ['/x'], template: { id: 'news', params: { hook: { text: 'Hi hi' }, body: { form: 'music' }, texts: { on: true }, cta: { on: true } } } })
    expect(bad.success).toBe(false)
    const paths = bad.success ? [] : bad.error.issues.map((i) => i.path.join('.'))
    expect(paths).toEqual(expect.arrayContaining(['template.params.durationSec', 'template.params.texts.lines', 'template.params.cta.text']))
  })
})
