/**
 * TRANG KỊCH BẢN & VOICE — phía main: bảng ↔ .xlsx ↔ bộ đọc của bộ não, kiểm tra kịch bản,
 * Claude viết / sửa kịch bản (Claude giả, không gọi mạng).
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { docLines, type ScriptDoc } from '@shared/brain/script-doc'
import { allLines } from '@shared/brain/script-spec'
import { setClaudeFactory } from '../src/main/brain/claude/client'
import { buildScriptSpec } from '../src/main/brain/script/spec'
import { checkScriptDoc, docToHtml, openScriptDocs, reviseScript, writeScript } from '../src/main/brain/script/write'
import { writeScriptXlsx } from '../src/main/brain/workflow/template-xlsx'
import { fakeClaude } from './helpers/fake-claude'

const DOC: ScriptDoc = {
  title: 'PA1 – Giá sốc',
  scenes: [
    { scene: 'Hook', time: '0–4s', host: 'Black Friday đại tiệc sale lớn nhất năm!', screenText: 'BLACK FRIDAY', visual: 'Host nói vào máy #punch-in' },
    { scene: 'Giá', time: '4–10s', host: 'Máy làm sữa hạt A-100 chỉ còn 900K.', vo: 'Lưỡi dao tám cánh xay mịn trong chín mươi giây.\nTự vệ sinh sau mỗi lần dùng.', screenText: 'GIÁ: 1.590.000 → 900.000\nMÃ: A-100', code: 'A-100' },
    { scene: 'Kết', vo: 'Lưu lịch ngay và vào live săn deal nhé!', screenText: 'CTA: Vào live ngay' },
  ],
}

let dir: string
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nsv-script-'))
})
afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})
afterEach(() => setClaudeFactory(null))

describe('bảng kịch bản ↔ bộ đọc của bộ não', () => {
  it('HTML của bảng đọc ra đúng câu host / voice theo thứ tự', async () => {
    const spec = await buildScriptSpec({ text: docToHtml(DOC) })
    expect(allLines(spec).map((l) => [l.id, l.delivery, l.text])).toEqual([
      ['s1.l1', 'host', 'Black Friday đại tiệc sale lớn nhất năm!'],
      ['s2.l1', 'host', 'Máy làm sữa hạt A-100 chỉ còn 900K.'],
      ['s2.l2', 'vo', 'Lưỡi dao tám cánh xay mịn trong chín mươi giây.'],
      ['s2.l3', 'vo', 'Tự vệ sinh sau mỗi lần dùng.'],
      ['s3.l1', 'vo', 'Lưu lịch ngay và vào live săn deal nhé!'],
    ])
    // danh sách câu của trang Kịch bản & Voice khớp đúng thứ tự & chữ của bộ não (để voice AI dùng lại được)
    expect(docLines(DOC).map((l) => l.text)).toEqual(allLines(spec).map((l) => l.text))
  })

  it('lưu .xlsx rồi mở lại → đúng bảng (nhiều phương án)', async () => {
    const f = join(dir, 'kb.xlsx')
    const pa2: ScriptDoc = { title: 'PA2 – Câu hỏi', scenes: [{ scene: 'Hook', host: 'Bạn đã thử sữa hạt tự làm chưa?' }] }
    await writeScriptXlsx(f, [DOC, pa2])
    const r = await openScriptDocs(f)
    expect(r.docs.map((d) => d.title)).toEqual(['PA1 – Giá sốc', 'PA2 – Câu hỏi'])
    const s2 = r.docs[0].scenes[1]
    expect(s2).toMatchObject({ scene: 'Giá', time: '4–10s', host: 'Máy làm sữa hạt A-100 chỉ còn 900K.', vo: 'Lưỡi dao tám cánh xay mịn trong chín mươi giây.\nTự vệ sinh sau mỗi lần dùng.', code: 'A-100' })
    expect(s2.screenText).toContain('GIÁ: 1.590.000 → 900.000')
    expect(r.docs[0].scenes[2]).toMatchObject({ host: '', vo: 'Lưu lịch ngay và vào live săn deal nhé!' })
  })

  it('kịch bản văn bản một cột lời → câu chung xếp vào cột Host; chỉ dẫn diễn xuất sang cột hình', async () => {
    const f = join(dir, 'kb.txt')
    await writeFile(f, '# Mở đầu\nChào cả nhà (cười) hôm nay có deal lớn!\n\n# Kết\nVO: Vào live ngay nhé!\n', 'utf8')
    const r = await openScriptDocs(f)
    expect(r.docs[0].scenes[0].host).toBe('Chào cả nhà hôm nay có deal lớn!')
    expect(r.docs[0].scenes[0].visual).toContain('cười')
    expect(r.docs[0].scenes[1]).toMatchObject({ host: '', vo: 'Vào live ngay nhé!' })
  })

  it('kiểm tra: ước thời lượng từng cảnh, đếm câu, bắt lỗi giá — số cảnh theo bảng', async () => {
    const bad: ScriptDoc = { title: 'x', scenes: [{ scene: 'Trống' }, { scene: 'Giá', host: 'Máy A-100 chỉ còn 300K.', screenText: 'GIÁ: 1.590.000 → 900.000\nMÃ: A-100', code: 'A-100' }] }
    const c = await checkScriptDoc(bad)
    expect(c.scenes[0].sec).toBe(0)
    expect(c.scenes[1].hostSec).toBeGreaterThan(0.8)
    expect(c.lines).toEqual({ host: 1, vo: 0 })
    const ok = await checkScriptDoc(DOC)
    expect(ok.lines).toEqual({ host: 2, vo: 3 })
    expect(ok.totalSec).toBeGreaterThan(8)
    expect(ok.totalSec).toBeLessThan(25)
    for (const l of c.lint) if (l.sceneId) expect(l.sceneId).toBe('s2')
  })
})

describe('Claude viết / sửa kịch bản', () => {
  const out = {
    docs: [
      { title: 'PA1', scenes: [{ scene: 'Hook', time: '0–3s', host: 'Sữa hạt tự làm chỉ 90 giây!', vo: '', screenText: 'Xay mịn 90 giây', visual: 'Host giơ ly sữa #punch-in', code: 'A-100', note: '' }] },
      { title: 'PA2', scenes: [{ scene: 'Hook', time: '0–3s', host: '', vo: 'Bạn có biết sữa hạt tự làm rẻ hơn một nửa?', screenText: '', visual: 'Cận rót sữa', code: '', note: '' }] },
      { title: 'PA3 (thừa)', scenes: [] },
    ],
    notes: 'PA1 host mở đầu, PA2 voice.',
  }

  it('viết đúng số phương án, gửi brief + tài liệu, trả bảng đã chuẩn hoá', async () => {
    const f = fakeClaude([{ content: [{ type: 'text', text: JSON.stringify(out) }] }])
    setClaudeFactory(f.factory)
    const doc = join(dir, 'salekit.txt')
    await writeFile(doc, 'A-100: lưỡi dao 8 cánh, xay 90 giây, tự vệ sinh.', 'utf8')
    const r = await writeScript({ product: 'Máy làm sữa hạt A-100', priceOld: '1.590K', priceNew: '900K', durationSec: 20, style: 'mix', variants: 2, docPaths: [doc] }, { apiKey: 'k' })
    expect(r.docs.map((d) => d.title)).toEqual(['PA1', 'PA2'])
    expect(r.docs[1].scenes[0]).toMatchObject({ host: '', vo: 'Bạn có biết sữa hạt tự làm rẻ hơn một nửa?' })
    expect(r.notes).toMatch(/PA1/)
    const body = JSON.stringify(f.requests[0].body)
    expect(body).toContain('Máy làm sữa hạt A-100')
    expect(body).toContain('lưỡi dao 8 cánh')
    expect(body).toContain('Viết 2 phương án')
    expect(body).toContain('KẾT HỢP')
  })

  it('sửa bằng lời: gửi bảng hiện tại + yêu cầu, trả một bảng', async () => {
    const f = fakeClaude([{ content: [{ type: 'text', text: JSON.stringify({ doc: out.docs[0], notes: 'Đã rút ngắn hook.' }) }] }])
    setClaudeFactory(f.factory)
    const r = await reviseScript(DOC, 'hook ngắn lại', undefined, { apiKey: 'k' })
    expect(r.docs).toHaveLength(1)
    expect(r.docs[0].scenes[0].host).toBe('Sữa hạt tự làm chỉ 90 giây!')
    const body = JSON.stringify(f.requests[0].body)
    expect(body).toContain('hook ngắn lại')
    expect(body).toContain('Black Friday đại tiệc sale')
  })

  it('thiếu key / thiếu brief → báo rõ', async () => {
    const saved = process.env.ANTHROPIC_API_KEY
    delete process.env.ANTHROPIC_API_KEY
    try {
      await expect(writeScript({ product: 'A', durationSec: 15, style: 'host', variants: 1 }, { apiKey: null })).rejects.toThrow(/kết nối Claude/)
      await expect(writeScript({ product: ' ', durationSec: 15, style: 'host', variants: 1 }, { apiKey: 'k' })).rejects.toThrow(/tên sản phẩm/)
    } finally {
      if (saved) process.env.ANTHROPIC_API_KEY = saved
    }
  })
})
