/**
 * Ô "Ghi nhanh" trong hộp Dựng bằng AI: gõ lời voice + chữ màn hình + lời dặn cách edit, không cần file kịch bản.
 */
import { describe, expect, it } from 'vitest'
import { allLines, deliveryOf, ScriptSpecSchema } from '@shared/brain/script-spec'
import { parseScript } from '../src/main/ai/script'
import { specText } from '../src/main/brain/agent/prompts'
import { loadScriptCandidates } from '../src/main/brain/pipeline'

const QUICK = `Chấn động: hàu nướng mỡ hành chỉ 1.290K một khay!
Chữ: TIÊU ĐỀ: CHẤN ĐỘNG

Host: Trời ơi, nhìn khay hàu này đi cả nhà.
Thơm phức, béo ngậy, nướng xong là hết sạch.
Chữ: NHẤN MẠNH: TRỜI ƠI
Hình: cận khay hàu, khói bốc lên

Giá gốc 2.490K, hôm nay chỉ còn 1.290K.
Chữ: GIÁ: 2.490K → 1.290K`

describe('Ghi nhanh — đọc lời voice gõ tay', () => {
  it('dòng thường = voice, "Host:" chỉ áp đúng dòng đó, dòng trống = cảnh mới', () => {
    const scenes = parseScript(QUICK, { defaultDelivery: 'vo', perLine: true })
    expect(scenes).toHaveLength(3)
    const ds = scenes.map((s) => (s.speech ?? []).map((p) => p.delivery))
    expect(ds[0]).toEqual(['vo'])
    expect(ds[1]).toEqual(['host', 'vo'])
    expect(ds[2]).toEqual(['vo'])
  })

  it('không truyền tuỳ chọn → giữ cách đọc cũ ("Host:" áp cho các dòng sau, mặc định tự động)', () => {
    const scenes = parseScript('Host: Câu một.\nCâu hai.\n\nCâu ba.')
    const s0 = scenes[0].speech ?? []
    expect(new Set(s0.map((p) => p.delivery))).toEqual(new Set(['host']))
    expect(s0.map((p) => p.text).join(' ')).toContain('Câu hai')
    expect(scenes[1].speech?.map((p) => p.delivery) ?? ['auto']).not.toContain('vo')
  })

  it('loadScriptCandidates quick → spec "Ghi nhanh" với cách nói, chữ màn hình, gợi ý hình', async () => {
    const warns: string[] = []
    const [c] = await loadScriptCandidates([], QUICK, (m) => warns.push(m), { quick: true })
    expect(c.label).toBe('Ghi nhanh')
    expect(c.spec.title).toBe('Ghi nhanh')
    const lines = allLines(c.spec)
    expect(lines.map((l) => deliveryOf(l))).toEqual(['vo', 'host', 'vo', 'vo'])
    expect(lines[0].text).toContain('hàu nướng')
    const kinds = c.spec.scenes.map((s) => s.screenTexts.map((t) => t.kind))
    expect(kinds[0]).toContain('headline')
    expect(kinds[1]).toContain('keyword')
    expect(kinds[2]).toContain('price')
    expect(c.spec.scenes[1].visual.raw).toContain('cận khay hàu')
    // "Chữ:" / "Hình:" không bị đọc thành lời
    expect(lines.some((l) => /TIÊU ĐỀ|cận khay/.test(l.text))).toBe(false)
  })

  it('chỉ có dòng Chữ:/Hình: → không có kịch bản (để hộp Dựng báo cần gõ lời)', async () => {
    const out = await loadScriptCandidates([], 'Chữ: TIÊU ĐỀ: SALE\nHình: cận sản phẩm', () => undefined, { quick: true })
    expect(out).toHaveLength(0)
  })
})

describe('Lời dặn cách edit', () => {
  it('lưu trong spec và đưa vào đề bài của Claude đạo diễn', async () => {
    const [c] = await loadScriptCandidates([], QUICK, () => undefined, { quick: true })
    const spec = ScriptSpecSchema.parse({ ...c.spec, editNotes: 'Kiểu tin nóng giật tít, zoom vào khay hàu khi nói giá.' })
    const text = specText(spec)
    expect(text).toContain('USER EDIT NOTES')
    expect(text).toContain('zoom vào khay hàu khi nói giá')
    expect(specText(c.spec)).not.toContain('USER EDIT NOTES')
  })
})
