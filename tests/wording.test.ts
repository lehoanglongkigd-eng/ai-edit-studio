/** (0.9.5) «Lưu ý chữ & giọng đọc»: lời đọc ↔ chữ trên màn hình (9 ngàn đồng → 9k, giá từ 1 triệu → 1xxx, 9k đọc 9 nghìn) */
import { describe, expect, it } from 'vitest'
import { spreadWords } from '@shared/brain/voice-ai'
import type { MediaEntry } from '@shared/brain/media-index'
import { matchCues } from '@shared/templates/sfx-cues'
import { TemplateJobSchema } from '@shared/templates/job'
import { parseWordRules, wordingOn, WordingSchema, type WordingInput } from '@shared/templates/wording'
import { maskVnd, shortVnd, shownEntry, shownText, shownWords, spokenVnd, toSpoken } from '../src/main/templates/wording'

const W = (o: WordingInput) => WordingSchema.parse(o)
const texts = (ws: { t: string }[]): string => ws.map((w) => w.t).join(' ')

describe('đọc dòng người dùng gõ', () => {
  it('«→», «->», «=», «thì ghi là», «đọc là»; dòng thiếu dấu báo lại; trùng vế trái giữ dòng đầu', () => {
    const r = parseWordRules('9 ngàn đồng → 9k\n- 1 triệu -> 1tr\n\nMAGIC = ma gic\ngiá hơn 1tr thì ghi là 1xxx\n9K đọc là chín nghìn\nnhịp nhanh hơn\n9 ngàn đồng → 9 nghìn')
    expect(r.rules).toEqual([
      { from: '9 ngàn đồng', to: '9k' },
      { from: '1 triệu', to: '1tr' },
      { from: 'MAGIC', to: 'ma gic' },
      { from: 'giá hơn 1tr', to: '1xxx' },
      { from: '9K', to: 'chín nghìn' },
    ])
    expect(r.bad).toEqual(['nhịp nhanh hơn'])
    // gạch nối trong câu không phải dấu ngăn
    expect(parseWordRules('khui hàng bom - bà Nhân ngỡ ngàng').bad).toHaveLength(1)
  })

  it('không bật gì → job không có `wording`; schema mặc định tắt hết', () => {
    expect(wordingOn(W({}))).toBe(false)
    expect(wordingOn(W({ priceMask: true }))).toBe(true)
    const p = TemplateJobSchema.parse({ sourceFolders: ['/s'], template: { id: 'news', params: { hook: { text: 'Biến lớn!' }, body: { form: 'music' }, durationSec: 20, wording: { text: [{ from: '9 ngàn đồng', to: '9k' }] } } } }).template.params
    expect(p.wording).toEqual({ text: [{ from: '9 ngàn đồng', to: '9k' }], voice: [], priceShort: false, priceMask: false, voicePrice: false })
  })
})

describe('giá: viết gọn / che / đọc rõ', () => {
  it('viết gọn', () => {
    expect(shortVnd(9000)).toBe('9k')
    expect(shortVnd(9500)).toBe('9k5')
    expect(shortVnd(990_000)).toBe('990k')
    expect(shortVnd(1_000_000)).toBe('1tr')
    expect(shortVnd(1_200_000)).toBe('1tr2')
    expect(shortVnd(1_290_000)).toBe('1tr290')
    expect(shortVnd(500)).toBeNull()
  })
  it('che giá từ 1 triệu; dưới 1 triệu không che', () => {
    expect(maskVnd(1_290_000)).toBe('1xxx')
    expect(maskVnd(12_990_000)).toBe('12xxx')
    expect(maskVnd(990_000)).toBeNull()
  })
  it('đọc rõ', () => {
    expect(spokenVnd(9000)).toBe('9 nghìn')
    expect(spokenVnd(9500)).toBe('9 nghìn 500')
    expect(spokenVnd(1_200_000)).toBe('1 triệu 200 nghìn')
    expect(spokenVnd(2_000_000)).toBe('2 triệu')
  })
})

describe('chữ trên màn hình', () => {
  it('giá viết gọn: «9 ngàn đồng» → «9k», «1 triệu 2» → «1tr2»; «100 tiếng», «2 cái», «50%» giữ nguyên', () => {
    const w = W({ priceShort: true })
    expect(shownText('giá chỉ 9 ngàn đồng thôi', w)).toBe('giá chỉ 9k thôi')
    expect(shownText('chỉ còn 1 triệu 2, mua ngay', w)).toBe('chỉ còn 1tr2, mua ngay')
    expect(shownText('phiên live gần 100 tiếng, mua 2 cái giảm 50%', w)).toBe('phiên live gần 100 tiếng, mua 2 cái giảm 50%')
  })

  it('che giá từ 1 triệu → «1xxx» (giá dưới 1 triệu giữ / viết gọn); «1 triệu người xem» không phải giá', () => {
    const w = W({ priceMask: true, priceShort: true })
    expect(shownText('nồi chiên giờ chỉ hơn 1 triệu 290 nghìn', w)).toBe('nồi chiên giờ chỉ hơn 1xxx')
    expect(shownText('giá 1.290.000đ', w)).toBe('giá 1xxx')
    expect(shownText('deal 9 ngàn đồng', w)).toBe('deal 9k')
    expect(shownText('1 triệu người xem phiên live', w)).toBe('1 triệu người xem phiên live')
  })

  it('luật người dùng ghi: không phân biệt hoa thường, đúng cụm trọn từ, trước giá gọn', () => {
    const w = W({ text: [{ from: '9 ngàn đồng', to: '9K' }, { from: 'nồi chiên', to: 'NỒI CHIÊN' }], priceShort: true })
    expect(shownText('Nồi chiên 9 Ngàn Đồng, quá rẻ', w)).toBe('NỒI CHIÊN 9K, quá rẻ')
    expect(shownText('bồi chiên', w)).toBe('bồi chiên')
    expect(shownText('dòng 1\ngiá 9 ngàn đồng', w)).toBe('dòng 1\ngiá 9K')
  })
})

describe('giọng đọc', () => {
  it('đọc rõ giá viết tắt: «10k» → «10 nghìn», «1tr2» → «1 triệu 200 nghìn», «1.290.000đ» → «… đồng»; «9 nghìn» giữ', () => {
    const w = W({ voicePrice: true })
    const r = toSpoken('cầm 10k thì chốt được gì, deal 1tr2 hay 1.290.000đ? còn 9 nghìn', w)
    expect(r.text).toBe('cầm 10 nghìn thì chốt được gì, deal 1 triệu 200 nghìn hay 1 triệu 290 nghìn đồng? còn 9 nghìn')
    expect(r.swaps.map((x) => x.written)).toEqual(['10k', '1tr2', '1.290.000đ'])
  })

  it('luật người dùng thắng luật giá; không bật → giữ nguyên lời', () => {
    const w = W({ voice: [{ from: '9k', to: 'chín nghìn đồng' }, { from: 'MAGIC', to: 'ma gic' }], voicePrice: true })
    expect(toSpoken('Magic xả kho 9k', w).text).toBe('ma gic xả kho chín nghìn đồng')
    expect(toSpoken('xả kho 9k', W({})).text).toBe('xả kho 9k')
  })
})

describe('mốc từng chữ → chữ hiện (phụ đề nói tới đâu hiện tới đó)', () => {
  it('chỗ đổi khi đọc gộp lại thành chữ gốc, dấu câu giữ, mốc nằm trong cụm cũ', () => {
    const w = W({ voicePrice: true })
    const say = toSpoken('cầm 10k thì chốt được gì?', w)
    const ws = spreadWords(say.text, 0.1, 3)
    const out = shownWords(ws, w, say.swaps)
    expect(texts(out)).toBe('cầm 10k thì chốt được gì?')
    const k = out.find((x) => x.t === '10k')!
    expect(k.s).toBe(ws[1].s)
    expect(k.e).toBe(ws[2].e)
  })

  it('luật chữ + che giá trên mốc chữ; chữ đã gộp từ giọng không bị đổi lần nữa', () => {
    const w = W({ text: [{ from: '9 ngàn đồng', to: '9k' }], priceMask: true, voicePrice: true })
    const ws = spreadWords('deal 9 ngàn đồng, nồi chiên chỉ hơn 1 triệu 290 nghìn.', 0, 5)
    expect(texts(shownWords(ws, w))).toBe('deal 9k, nồi chiên chỉ hơn 1xxx.')
    const say = toSpoken('giá 1tr2 thôi', w)
    expect(texts(shownWords(spreadWords(say.text, 0, 2), w, say.swaps))).toBe('giá 1tr2 thôi')
  })

  it('media giọng → bản sao có chữ hiện (gốc giữ nguyên); không bật gì → trả lại đúng media', () => {
    const w = W({ priceShort: true })
    const m: MediaEntry = { id: 'v', path: '/v.mp3', name: 'v.mp3', kind: 'audio', role: 'voice', durationSec: 3, hasAudio: true, codes: [], transcript: [{ in: 0, out: 3, text: 'chỉ 9 ngàn đồng', words: spreadWords('chỉ 9 ngàn đồng', 0, 3), flags: [] }] }
    const out = shownEntry(m, w)
    expect(out.transcript![0].text).toBe('chỉ 9k')
    expect(m.transcript![0].text).toBe('chỉ 9 ngàn đồng')
    expect(shownEntry(m, W({}))).toBe(m)
  })

  it('SFX tiền vẫn nhận ra giá đã viết gọn / đã che', () => {
    for (const p of ['1tr2', '9k5', '1xxx']) expect(matchCues(['chỉ', p]).some((c) => c.word === 1 && c.kind === 'cash')).toBe(true)
  })
})
