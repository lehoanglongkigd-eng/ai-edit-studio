/** (0.9.4) SFX hiểu nội dung: chữ trong lời → tiếng hợp nghĩa */
import { describe, expect, it } from 'vitest'
import { matchCues, notesSfxRules, sfxCues, textCueKind } from '@shared/templates/sfx-cues'
import { chunkNarration, splitBalanced } from '@shared/subtitles'
import { spreadWords } from '@shared/brain/voice-ai'

const words = (text: string, sec = 10): { t: string; s: number }[] => spreadWords(text, 0, sec)
const W = (text: string): string[] => text.split(/\s+/)

describe('SFX theo nội dung', () => {
  it('nhắc giá / số tiền / mua → ka-ching; sale, % → đồng xu; «giá trị» không tính', () => {
    const t = W('Giá chỉ 199k, mua ngay hôm nay kẻo hết. Sale 50% cho 100 khách đầu')
    const m = matchCues(t)
    const at = (w: string): string | undefined => m.find((c) => t[c.word].toLowerCase().startsWith(w))?.kind
    expect(at('giá')).toBe('cash')
    expect(at('199k')).toBe('cash')
    expect(at('mua')).toBe('cash')
    expect(at('sale')).toBe('coin')
    expect(matchCues(W('Giá trị cốt lõi của gia đình')).length).toBe(0)
    expect(matchCues(W('chỉ 2 triệu đồng'))[0]).toMatchObject({ word: 1, kind: 'cash' })
    expect(matchCues(W('Mùa này hàng về'))).toEqual([])
  })

  it('nổ → boom, sốc → hit, cảnh báo → còi, hàng giả → buzzer, chính hãng → ding', () => {
    const kinds = matchCues(W('Vụ nổ kinh hoàng — cảnh báo hàng giả, hãy mua hàng chính hãng')).map((c) => c.kind)
    expect(kinds).toEqual(['boom', 'hit', 'alarm', 'wrong', 'cash', 'ding'])
  })

  it('ghi chú «khí nhắc đến giá có sfx tiền, mua» → luật ka-ching cho giá / tiền / mua / số tiền', () => {
    const rules = notesSfxRules('Nhịp nhanh, bắt mắt. Ít hiệu ứng, sạch, khí nhắc đến giá có sfx tiền, mua')
    expect(rules).toHaveLength(1)
    expect(rules[0]).toMatchObject({ kind: 'cash', price: true, by: 'notes' })
    // chủ đề lạ → dùng nguyên cụm chữ, so khớp bỏ dấu
    const r2 = notesSfxRules('chỗ nào nói tới "bếp từ" thì chèn tiếng ding')
    expect(r2[0]).toMatchObject({ terms: ['bep tu'], kind: 'ding', fold: true })
    expect(matchCues(W('Người dân chuyển sang Bếp Từ'), r2)[0]).toMatchObject({ word: 4, kind: 'ding', prio: 3 })
    expect(notesSfxRules('Nhịp nhanh, bắt mắt')).toEqual([])
  })

  it('«ít hiệu ứng» → chỉ tiếng tiền / luật ghi chú, tối đa 2; «vừa» giãn cách ≥ 1,6 s, không lặp một tiếng quá dày', () => {
    const text = 'Cảnh báo vụ nổ kinh hoàng, giá bếp ga tăng vọt, giá chỉ còn 2 triệu đồng, mua ngay kẻo hết'
    const less = sfxCues(words(text, 8), { level: 'less' })
    expect(less.length).toBeLessThanOrEqual(2)
    expect(less.every((c) => c.kind === 'cash')).toBe(true)
    const ws = words(text, 12)
    const normal = sfxCues(ws, { level: 'normal' })
    expect(normal.length).toBeGreaterThan(1)
    for (let i = 1; i < normal.length; i++) expect(ws[normal[i].word].s - ws[normal[i - 1].word].s).toBeGreaterThanOrEqual(1.6)
    const cash = normal.filter((c) => c.kind === 'cash')
    for (let i = 1; i < cash.length; i++) expect(ws[cash[i].word].s - ws[cash[i - 1].word].s).toBeGreaterThanOrEqual(3)
  })

  it('chữ trên màn hình: «199K RẺ ĐIÊNG» → ka-ching, «GIẢM 50%» → đồng xu, chữ thường → null', () => {
    expect(textCueKind('199K RẺ ĐIÊNG')).toBe('cash')
    expect(textCueKind('GIẢM 50%')).toBe('coin')
    expect(textCueKind('NGƯỜI DÂN HOANG MANG')).toBeNull()
  })
})

describe('phụ đề một dòng: chia đều, không còn chữ lẻ', () => {
  it('«chỉ trong một tuần,» (16 ký tự / dòng) → 2 + 2 chữ, không ra 3 + 1', () => {
    expect(splitBalanced(['CHỈ', 'TRONG', 'MỘT', 'TUẦN,'], 16)).toEqual(['CHỈ TRONG', 'MỘT TUẦN,'])
    const chunks = chunkNarration('Chỉ trong một tuần, nhiều vụ cháy nổ bình ga xảy ra liên tiếp. Cảnh báo, bình ga cũ để lâu năm có thể phát nổ bất cứ lúc nào.', 16, 1, { min: 2, max: 4 })
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(16)
      expect(c.split(' ').length).toBeGreaterThanOrEqual(2)
    }
  })
})
