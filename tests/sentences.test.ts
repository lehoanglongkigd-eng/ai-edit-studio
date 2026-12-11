/**
 * (0.9.6) Tách câu không cắt đôi con số / chữ viết tắt có dấu chấm — phụ đề từng hiện «CHỈ 9.» rồi «000 ĐỒNG, CAO NHẤT LÀ».
 */
import { describe, expect, it } from 'vitest'
import { chunkNarration } from '@shared/subtitles'
import { splitSentences } from '@shared/text-vi'

describe('splitSentences', () => {
  it('dấu chấm trong số / chữ viết tắt không kết câu', () => {
    expect(splitSentences('Giá rẻ nhất chỉ 9.000 đồng, cao nhất là 1.299.000 đồng.')).toEqual(['Giá rẻ nhất chỉ 9.000 đồng, cao nhất là 1.299.000 đồng.'])
    expect(splitSentences('Nồi 1.5 lít giao ở TP.HCM nhé!')).toEqual(['Nồi 1.5 lít giao ở TP.HCM nhé!'])
  })

  it('vẫn tách câu như cũ: . ! ? … rồi khoảng trắng, ngoặc / nháy đóng dính câu trước, dấu 。 luôn tách', () => {
    expect(splitSentences('Sốc quá! Giá chỉ 9k. Mua ngay?')).toEqual(['Sốc quá!', 'Giá chỉ 9k.', 'Mua ngay?'])
    expect(splitSentences('Anh ấy nói "xả hết." Rồi đi… Thật sao')).toEqual(['Anh ấy nói "xả hết."', 'Rồi đi…', 'Thật sao'])
    expect(splitSentences('一。二')).toEqual(['一。', '二'])
  })

  it('dấu câu đứng riêng không thành câu; chuỗi chỉ có dấu câu / rỗng giữ như cũ', () => {
    expect(splitSentences('. Tin nóng')).toEqual(['Tin nóng'])
    expect(splitSentences('Tin nóng !!')).toEqual(['Tin nóng !!'])
    expect(splitSentences('...')).toEqual(['...'])
    expect(splitSentences('   ')).toEqual([])
  })
})

describe('phụ đề đỏ viền trắng (cụm 2–4 chữ, 1 dòng) không tách «9.000»', () => {
  it('«9.000» nằm trọn trong một cụm', () => {
    const chunks = chunkNarration('Giá rẻ nhất chỉ 9.000 đồng, cao nhất là 200.000 đồng', 16, 1, { min: 2, max: 4 })
    expect(chunks.some((c) => c.includes('9.000'))).toBe(true)
    expect(chunks.some((c) => c.includes('200.000'))).toBe(true)
    expect(chunks.some((c) => /^000\b/.test(c) || /\b9\.$/.test(c))).toBe(false)
  })
})
