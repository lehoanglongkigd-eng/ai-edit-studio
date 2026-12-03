import { describe, expect, it } from 'vitest'
import {
  amountsNearCodes,
  codeKey,
  extractProductCodes,
  hasPlaceholder,
  lineNumbers,
  normalizeVi,
  parseViAmounts,
  parseViDateTimes,
  sameAmount,
  stripDiacritics,
} from '../src/main/brain/script/numbers-vi'

describe('parseViAmounts — giá nói & viết kiểu Việt', () => {
  it.each([
    ['1 triệu 590', 1_590_000],
    ['1 triệu rưỡi', 1_500_000],
    ['2 triệu tư', 2_400_000],
    ['2 triệu mốt', 2_100_000],
    ['1,5 triệu', 1_500_000],
    ['1.5 triệu', 1_500_000],
    ['1.590K', 1_590_000],
    ['900K', 900_000],
    ['900k', 900_000],
    ['1tr4', 1_400_000],
    ['1 triệu 4', 1_400_000],
    ['1 triệu 590 nghìn', 1_590_000],
    ['1.590.000đ', 1_590_000],
    ['7 triệu 990', 7_990_000],
    ['chín trăm', 900],
    ['chín trăm chín mươi nghìn', 990_000],
    ['một triệu năm trăm chín mươi nghìn', 1_590_000],
    ['một trăm linh năm', 105],
    ['hai mươi lăm', 25],
    ['mười lăm', 15],
    ['1 nghìn 2', 1_200],
  ])('%s → %d', (text, value) => {
    expect(parseViAmounts(text)).toEqual([value])
  })

  it('nhiều con số trong câu, theo thứ tự', () => {
    expect(parseViAmounts('Máy làm sữa hạt A-100 từ 1 triệu 590 chỉ còn 900K!')).toEqual([1_590_000, 900_000])
    expect(parseViAmounts('voucher 60K, 300K, 500K và đến 800K')).toEqual([60_000, 300_000, 500_000, 800_000])
    expect(parseViAmounts('GIÁ: 1.590.000 → 900.000')).toEqual([1_590_000, 900_000])
    expect(parseViAmounts('500K 1 triệu')).toEqual([500_000, 1_000_000])
    expect(parseViAmounts('8 trong 1, 13 tiếng')).toEqual([8, 1, 13])
  })

  it('chỗ chưa điền → NaN', () => {
    const [a] = parseViAmounts('giá chỉ 7XX')
    expect(Number.isNaN(a)).toBe(true)
    const v = parseViAmounts('niêm yết 7 triệu 990, lên live chỉ còn 4.XXX!')
    expect(v[0]).toBe(7_990_000)
    expect(Number.isNaN(v[1])).toBe(true)
    expect(hasPlaceholder('GIÁ LIVE CHỈ 4.XXX')).toBe(true)
    expect(hasPlaceholder('Giá ???')).toBe(true)
    expect(hasPlaceholder('XXL size')).toBe(false)
  })

  it('ngày, giờ, mã SP, chữ số đứng lẻ KHÔNG thành giá', () => {
    expect(parseViAmounts('27/11')).toEqual([])
    expect(parseViAmounts('9h')).toEqual([])
    expect(parseViAmounts('22H')).toEqual([])
    expect(parseViAmounts('27/11 – 09:00–22:00')).toEqual([])
    expect(parseViAmounts('Nồi A-105 và AC-261')).toEqual([])
    expect(parseViAmounts('Năm nay phải săn cả quà, một nhịp thôi')).toEqual([])
    expect(parseViAmounts('hàng triệu người')).toEqual([])
  })
})

describe('parseViDateTimes', () => {
  it('ngày & giờ (24h, sáng/tối)', () => {
    expect(parseViDateTimes('27/11')).toEqual({ dates: ['27/11'], times: [], hours: [] })
    expect(parseViDateTimes('9h')).toMatchObject({ times: ['09:00'], hours: [9] })
    expect(parseViDateTimes('22H')).toMatchObject({ times: ['22:00'], hours: [22] })
    expect(parseViDateTimes('NGÀY: 27/11 9H–22H')).toEqual({ dates: ['27/11'], times: ['09:00', '22:00'], hours: [9, 22] })
    expect(parseViDateTimes('27/11, từ 9 giờ sáng đến 10 giờ tối')).toEqual({ dates: ['27/11'], times: ['09:00', '22:00'], hours: [9, 22] })
    expect(parseViDateTimes('ngày 27 tháng 11 lúc 9h30').dates).toEqual(['27/11'])
    expect(parseViDateTimes('9h30').hours).toEqual([9.5])
  })
  it('lineNumbers = giá + giờ', () => {
    expect(lineNumbers('Hẹn bạn 27/11 lúc 9h sáng, giá 900K')).toEqual([900_000, 9])
  })
})

describe('mã sản phẩm', () => {
  it('chữ + số, có/không gạch nối; không nhầm giờ/ngày/giá', () => {
    expect(extractProductCodes('Máy A-100, nồi AC-261, quạt A004, nồi S16, bình MC570 — 9H, 22H, 27/11, 1tr590, top10')).toEqual(['A-100', 'AC-261', 'A004', 'S16', 'MC570'])
  })
  it('gộp mã viết khác nhau', () => {
    expect(extractProductCodes('AC-261 và AC261')).toEqual(['AC-261'])
    expect(codeKey('ac-261')).toBe(codeKey('AC261'))
  })
  it('giá đi kèm từng mã', () => {
    const m = amountsNearCodes('A-100 từ 1 triệu 590 chỉ còn 900K, còn A-105 chỉ 1 triệu tư')
    expect(m.get('A100')).toEqual([1_590_000, 900_000])
    expect(m.get('A105')).toEqual([1_400_000])
  })
})

describe('chuẩn hoá chữ', () => {
  it('normalizeVi giữ dấu, stripDiacritics bỏ dấu', () => {
    expect(normalizeVi('  ĐẶT BÁO THỨC, NGAY!  ')).toBe('đặt báo thức ngay')
    expect(stripDiacritics('Đặt báo thức')).toBe('Dat bao thuc')
  })
  it('sameAmount chấp nhận lệch ×1000 ("chín trăm" ≙ 900K)', () => {
    expect(sameAmount(900, 900_000)).toBe(true)
    expect(sameAmount(1_400_000, 1_390_000)).toBe(false)
    expect(sameAmount(30, 300_000)).toBe(false)
  })
})
