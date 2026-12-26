/** (0.13) phụ đề không cắt đôi từ ghép tiếng Việt */
import { describe, expect, it } from 'vitest'
import { balanceLines, chunkNarration, splitBalanced, splitWords } from '@shared/subtitles'
import { leansOn, wordPairs } from '@shared/vi-words'

const GAS =
  'Chỉ một sự cố rò rỉ gas, lửa có thể bùng lên rất nhanh. Nhà cửa, xe cộ hư hại, người bị thương. Nếu vẫn dùng gas, hãy kiểm tra van, dây dẫn định kỳ và khoá van sau khi nấu. Bếp từ không dùng gas, không có ngọn lửa trần, nên giảm hẳn nguy cơ cháy nổ do rò rỉ khí. Bếp từ cần nguồn điện ổn định và nồi đáy nhiễm từ. An toàn bắt đầu từ căn bếp, hãy lưu lại video và chia sẻ cho người thân nhé.'
const tornIn = (text: string, chunks: string[]): string[] => {
  const glued = wordPairs(text)
  return chunks.slice(1).flatMap((c, i) => {
    const [a, b] = [chunks[i].split(' ').at(-1)!, c.split(' ')[0]]
    return glued(a, b) ? [`${a}|${b}`] : []
  })
}

describe('nhận ra từ ghép', () => {
  const glued = wordPairs()
  it('từ trong danh sách, chữ hoa, dấu thanh kiểu cũ và mới đều nhận', () => {
    expect([glued('sự', 'cố'), glued('SỰ', 'CỐ'), glued('khóa', 'van'), glued('khoá', 'van'), glued('mười', 'lăm')]).toEqual([true, true, true, true, true])
    expect(glued('cố', 'rò')).toBe(false)
  })
  it('có dấu câu ở giữa thì không phải một từ', () => {
    expect(glued('gia,', 'đình')).toBe(false)
    expect(glued('gia', 'đình.')).toBe(true)
  })
  it('cụm hai chữ lặp lại trong lời đọc cũng là một từ (tên hàng), trừ chữ nối', () => {
    const own = wordPairs('Buheung Pro nhẹ tay. Mua Buheung Pro là có quà, là có thật.')
    expect(own('Buheung', 'Pro')).toBe(true)
    expect(own('là', 'có')).toBe(false)
    expect(glued('Buheung', 'Pro')).toBe(false)
  })
  it('chữ nối', () => {
    expect(['và', 'QUÁ', 'không'].every(leansOn)).toBe(true)
    expect(leansOn('gas')).toBe(false)
  })
})

describe('chia phụ đề', () => {
  it('kiểu «Mẫu nhanh» (một dòng, 2–4 chữ): không cắt đôi từ nào, không rơi chữ', () => {
    const c = chunkNarration(GAS, 16, 1, { min: 2, max: 4 })
    expect(c.join(' ')).toBe(GAS)
    expect(tornIn(GAS, c)).toEqual([])
    expect(c.slice(0, 2)).toEqual(['Chỉ một sự cố', 'rò rỉ gas,'])
    // dấu phẩy cuối không đẩy một chữ lẻ sang cụm sau; chữ nối không đứng cuối cụm khi tránh được
    expect(c).toEqual(expect.arrayContaining(['hãy kiểm tra van,', 'và khoá van', 'không dùng gas,', 'người thân nhé.']))
    expect(c.every((x) => x.split(' ').length <= 5 && x.replace(/[,.]$/, '').length <= 16)).toBe(true)
  })
  it('ít cụm nhất mà phải cắt đôi một từ thì thêm một cụm', () => {
    const t = 'cầm 10k thì chốt được gì ở phiên live gần 100 tiếng của gia đình nhà Nhân?'
    const c = chunkNarration(t, 16, 1, { min: 2, max: 4 })
    expect(tornIn(t, c)).toEqual([])
    expect(c.some((x) => x.includes('gia đình'))).toBe(true)
  })
  it('chia theo số chữ của mẫu: lệch một chữ hoặc thêm một phần để giữ nguyên từ', () => {
    // chia đều 3 + 3 thì đứt «từ từ» → 2 + 4, không băm thành ba phần
    expect(splitWords('mở van từ từ bắt đầu', 2, 4)).toEqual(['mở van từ', 'từ bắt đầu'])
    expect(splitWords('mở van từ từ bắt đầu', 2, 4, wordPairs())).toEqual(['mở van', 'từ từ bắt đầu'])
    expect(splitWords('giữ cho gia đình luôn vui', 2, 4)).toEqual(['giữ cho gia', 'đình luôn vui'])
    const c = splitWords('giữ cho gia đình luôn vui', 2, 4, wordPairs())
    expect(c.join(' ')).toBe('giữ cho gia đình luôn vui')
    expect(c.some((x) => x.includes('gia đình'))).toBe(true)
  })
  it('không có danh sách từ thì chia đều như cũ', () => {
    expect(splitBalanced('Chỉ một sự cố rò rỉ gas,'.split(' '), 16)).toEqual(['Chỉ một sự', 'cố rò rỉ gas,'])
    expect(splitBalanced('Chỉ một sự cố rò rỉ gas,'.split(' '), 16, wordPairs())).toEqual(['Chỉ một sự cố', 'rò rỉ gas,'])
    expect(splitBalanced(['một', 'hai', 'ba'], 40)).toEqual(['một hai ba'])
  })
  it('lời rất dài không có dấu câu vẫn chia nhanh', () => {
    const w = GAS.replace(/[,.]/g, '').toLowerCase().split(' ')
    const long = Array.from({ length: 400 }, (_, i) => w[i % w.length]).join(' ')
    const from = performance.now()
    const c = chunkNarration(long, 16, 1, { min: 2, max: 4 })
    // cách cũ mất hơn 5 giây
    expect(performance.now() - from).toBeLessThan(1500)
    expect(c.join(' ')).toBe(long)
    expect(c.every((x) => x.length <= 16)).toBe(true)
  })
  it('phụ đề hai dòng: không xuống dòng giữa một từ', () => {
    expect(balanceLines('đây khiến nhiều gia đình hoang mang.', 24, 2)).not.toMatch(/gia\nđình/)
    expect(balanceLines('ngắn thôi', 24, 2)).toBe('ngắn thôi')
  })
})
