import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { ScriptSpecSchema, type ScriptSpec } from '@shared/brain/script-spec'
import { readScriptFile, readScriptRows, readScriptVariants, tablesToRows } from '../src/main/ai/script'
import { setClaudeFactory } from '../src/main/brain/claude/client'
import { interpretSpec } from '../src/main/brain/script/interpret'
import { buildScriptSpec, classifyScreenText, parseTimeHint, splitSpokenLines } from '../src/main/brain/script/spec'
import { createStandardProject, dirRole, STANDARD_DIRS } from '../src/main/brain/workflow/standard-project'
import { writeScriptTemplate, writeScriptXlsx } from '../src/main/brain/workflow/template-xlsx'

const tmpRoots: string[] = []
const tmp = async (): Promise<string> => {
  const d = await mkdtemp(join(tmpdir(), 'nsv-spec-'))
  tmpRoots.push(d)
  return d
}
afterAll(async () => {
  for (const d of tmpRoots) await rm(d, { recursive: true, force: true })
})

const row = (...cells: string[]): string => `<tr>${cells.map((c) => `<td><p>${c}</p></td>`).join('')}</tr>`
const HTML =
  '<p>KỊCH BẢN TEST</p><table>' +
  row('Hình ảnh/Diễn xuất', 'Lời thoại Host', 'Text trên màn hình') +
  row('Host cầm máy, cận sản phẩm. Giá cũ gạch ngang #nay', 'Máy làm sữa hạt A-100 từ 1 triệu 590 chỉ còn 900K! Nồi chiên A-105 chỉ còn 1 triệu tư!', 'A-100: 1.590K → 900K; A-105: 1.390K') +
  row('Host chỉ tay vào lịch', 'Hẹn bạn ngày 27/11 lúc 9h sáng nhé!', '27/11 – 9H–22H') +
  row('Host tiến sát camera, kết bằng logo', '(chỉ thẳng camera) Đặt báo thức ngay kẻo lỡ deal nha!', 'ĐẶT BÁO THỨC NGAY!') +
  row('Sản phẩm S16 hiện ra, hiệu ứng đếm ngược', '', 'GIÁ LIVE CHỈ 4.XXX') +
  '</table>'

describe('ScriptSpec — bảng 3 cột (Hình ảnh/Diễn xuất · Lời thoại Host · Text trên màn hình)', () => {
  let spec: ScriptSpec
  it('đọc thành cảnh, câu thoại, chữ đã phân loại', async () => {
    spec = await buildScriptSpec({ text: HTML })
    expect(ScriptSpecSchema.parse(spec)).toBeTruthy()
    expect(spec.source).toBe('table')
    expect(spec.title).toBe('KỊCH BẢN TEST')
    expect(spec.interpreted).toBe(false)
    expect(spec.columns).toMatchObject({ 'Lời thoại Host': 'narration', 'Text trên màn hình': 'text', 'Hình ảnh/Diễn xuất': 'visual' })
    expect(spec.scenes.map((s) => s.id)).toEqual(['s1', 's2', 's3', 's4'])
    const [s1, s2, s3, s4] = spec.scenes
    expect(s1.lines.map((l) => l.id)).toEqual(['s1.l1', 's1.l2'])
    expect(s1.lines[0]).toMatchObject({ codes: ['A-100'], numbers: [1_590_000, 900_000] })
    expect(s1.screenTexts[0]).toMatchObject({ kind: 'price', code: 'A-100', oldPrice: 1_590_000, newPrice: 900_000, lineId: 's1.l1' })
    expect(s1.screenTexts[1]).toMatchObject({ kind: 'price', code: 'A-105', newPrice: 1_390_000, lineId: 's1.l2' })
    expect(s1.productCodes).toEqual(['A-100', 'A-105'])
    expect(s2.screenTexts[0]).toMatchObject({ kind: 'datetime', date: '27/11', time: '09:00–22:00', lineId: 's2.l1' })
    expect(s3.screenTexts[0]).toMatchObject({ kind: 'cta', lineId: 's3.l1' })
    expect(s3.lines[0].text).toBe('Đặt báo thức ngay kẻo lỡ deal nha!')
    expect(s3.visual.acting).toContain('chỉ thẳng camera')
    expect(s4.lines).toEqual([])
    expect(s4.screenTexts[0]).toMatchObject({ kind: 'price', code: 'S16' })
    expect(s4.screenTexts[0].newPrice).toBeUndefined()
  })
  it('ý đồ hiệu ứng từ từ khoá & #tag', () => {
    const [s1, , s3, s4] = spec.scenes
    expect(s1.visual.intents).toEqual(expect.arrayContaining(['zoom-product', 'strike-price', 'pop']))
    expect(s3.visual.intents).toEqual(expect.arrayContaining(['punch-in', 'logo-end']))
    expect(s4.visual.intents).toEqual(expect.arrayContaining(['product-reveal', 'countdown']))
  })
  it('lint: chỗ chưa điền "4.XXX", giá nói ≠ giá chữ, cảnh không lời', () => {
    const codes = spec.lint.map((l) => `${l.sceneId}:${l.code}`)
    expect(codes).toContain('s4:placeholder')
    expect(codes).toContain('s1:price-mismatch')
    expect(codes).toContain('s4:no-lines')
    const mm = spec.lint.find((l) => l.code === 'price-mismatch')!
    expect(mm.message).toMatch(/A-105/)
    expect(mm.message).toMatch(/1\.390\.000đ/)
    expect(mm.message).toMatch(/1\.400\.000đ/)
    // A-100 khớp → không báo
    expect(spec.lint.filter((l) => l.code === 'price-mismatch')).toHaveLength(1)
  })
  it('mã băm ổn định, đổi lời thì đổi mã', async () => {
    const again = await buildScriptSpec({ text: HTML })
    expect(again.hash).toBe(spec.hash)
    const changed = await buildScriptSpec({ text: HTML.replace('kẻo lỡ deal', 'kẻo hết deal') })
    expect(changed.hash).not.toBe(spec.hash)
  })
})

describe('phân loại chữ trên màn hình & tách câu', () => {
  it.each([
    ['A-100: 900K', { kind: 'price', code: 'A-100', newPrice: 900_000 }],
    ['1.590K → 900K', { kind: 'price', oldPrice: 1_590_000, newPrice: 900_000 }],
    ['GIÁ: 1.500.000 → 900.000', { kind: 'price', oldPrice: 1_500_000, newPrice: 900_000 }],
    ['CHỈ CÒN 900K', { kind: 'price', newPrice: 900_000 }],
    ['TỪ 1.590K', { kind: 'price', oldPrice: 1_590_000 }],
    ['MÃ: A004', { kind: 'code', code: 'A004' }],
    ['NGÀY: 27/11 9H–22H', { kind: 'datetime', date: '27/11', time: '09:00–22:00' }],
    ['LIVE 20H', { kind: 'datetime', time: '20:00' }],
    ['CTA: Vào live ngay', { kind: 'cta', text: 'Vào live ngay' }],
    ['ĐẶT BÁO THỨC NGAY!', { kind: 'cta' }],
    ['VOUCHER: 50K; 100K', { kind: 'voucher', items: ['50K', '100K'] }],
    ['13 TIẾNG', { kind: 'countdown' }],
    ['SĂN DEAL – SĂN QUÀ – SĂN VOUCHER', { kind: 'list', items: ['SĂN DEAL', 'SĂN QUÀ', 'SĂN VOUCHER'] }],
    ['BLACK FRIDAY – ĐẠI TIỆC SALE LỚN NHẤT NĂM', { kind: 'headline' }],
  ])('%s', (raw, want) => {
    expect(classifyScreenText(raw)).toMatchObject({ raw, ...want })
  })
  it('chuỗi số tiền trong cảnh có voucher → voucher', () => {
    expect(classifyScreenText('60K – 300K – 500K – 800K', { voucher: true })).toMatchObject({ kind: 'voucher', items: ['60K', '300K', '500K', '800K'] })
    expect(classifyScreenText('60K – 300K – 500K – 800K')).toMatchObject({ kind: 'list' })
  })
  it('câu ngắn được gộp, số thập phân không bị tách', () => {
    expect(splitSpokenLines('BLACK FRIDAY! Đại tiệc sale lớn nhất năm! Giá 1.590K chỉ còn 900K. HẸN BẠN!')).toEqual(['BLACK FRIDAY! Đại tiệc sale lớn nhất năm!', 'Giá 1.590K chỉ còn 900K. HẸN BẠN!'])
  })
  it('thời lượng từ gợi ý', () => {
    expect(parseTimeHint('(0–4s)')).toBe(4)
    expect(parseTimeHint('4-17s')).toBe(13)
    expect(parseTimeHint('4 –17s')).toBe(13)
    expect(parseTimeHint('5 giây')).toBe(5)
    expect(parseTimeHint('0:04-0:10')).toBe(6)
    expect(parseTimeHint('')).toBeUndefined()
  })
  it('kịch bản văn bản thường (cú pháp app)', async () => {
    const spec = await buildScriptSpec({ text: '# Cảnh 1 (0–4s)\n[TEXT: CHỈ CÒN 900K]\nMáy A-100 chỉ còn 900K!\n\n# Cảnh 2\nHình ảnh: logo cuối\nHẹn gặp cả nhà trên live nhé!' })
    expect(spec.source).toBe('text')
    expect(spec.scenes).toHaveLength(2)
    expect(spec.scenes[0]).toMatchObject({ label: 'Cảnh 1', timeHint: '0–4s', targetSec: 4 })
    expect(spec.scenes[0].screenTexts[0]).toMatchObject({ kind: 'price', newPrice: 900_000, lineId: 's1.l1' })
    expect(spec.scenes[1].visual.intents).toContain('logo-end')
  })
})

const REAL = '/Users/mac/Công việc/Magic branding/Teaser live 27-11/kịch bản teaser 27.11 (1).xlsx'
describe('kịch bản thật (teaser 27/11)', () => {
  it.skipIf(!existsSync(REAL))('6 cảnh, giá A-100 900K ở cảnh 2, bắt lỗi giá MC-570 & "4.XXX"', async () => {
    const spec = await buildScriptSpec({ path: REAL })
    expect(ScriptSpecSchema.parse(spec)).toBeTruthy()
    expect(spec.scenes).toHaveLength(6)
    expect(spec.scenes.flatMap((s) => s.lines).length).toBeGreaterThan(6)
    const a100 = spec.scenes[1].screenTexts.find((t) => t.kind === 'price' && t.code === 'A-100')
    expect(a100).toMatchObject({ newPrice: 900_000, lineId: 's2.l1' })
    expect(spec.scenes[1].productCodes).toEqual(expect.arrayContaining(['A-100', 'A-105', 'AC-261', 'MC-570']))
    expect(spec.scenes[0].targetSec).toBe(4)
    expect(spec.scenes[1].visual.intents).toContain('strike-price')
    expect(spec.lint.some((l) => l.code === 'placeholder' && l.sceneId === 's3')).toBe(true)
    expect(spec.lint.some((l) => l.code === 'price-mismatch' && /MC-570/.test(l.message))).toBe(true)
    const second = await buildScriptSpec({ path: REAL, variant: 1 })
    expect(second.title).toMatch(/KỊCH BẢN 2/)
  })
})

describe('file kịch bản mẫu .xlsx', () => {
  it('app tự đọc lại được: 4 cảnh, host / voice / kết hợp, chữ & hiệu ứng đúng cú pháp', async () => {
    const dir = await tmp()
    const p = join(dir, 'sub', 'Kich-ban-mau.xlsx')
    await writeScriptTemplate(p)
    // bộ đọc cũ (cú pháp app) vẫn hiểu
    const legacy = await readScriptFile(p)
    expect(legacy).toContain('[TEXT: GIÁ: 1.590.000 → 900.000]')
    expect(legacy).toContain('[TEXT: VOUCHER: 50K; 100K]')
    const spec = await buildScriptSpec({ path: p })
    expect(spec.columns).toMatchObject({
      'Lời thoại Host (nói trước máy)': 'narration',
      'Voice (đọc thuyết minh)': 'vo',
      'Chữ trên màn hình': 'text',
      'Hình ảnh/Diễn xuất': 'visual',
      'Thời lượng': 'time',
      Cảnh: 'scene',
      'Mã SP': 'code',
      'Ghi chú quay': 'note',
    })
    expect(spec.scenes).toHaveLength(4)
    const [s1, s2, s3, s4] = spec.scenes
    expect(s1).toMatchObject({ label: 'Deal sữa hạt', timeHint: '0–5s', targetSec: 5, productCodes: ['A-100'] })
    expect(s1.lines.map((l) => l.delivery)).toEqual(['host'])
    expect(s1.screenTexts).toEqual([
      expect.objectContaining({ kind: 'price', oldPrice: 1_590_000, newPrice: 900_000, code: 'A-100', lineId: 's1.l1' }),
      expect.objectContaining({ kind: 'code', code: 'A-100' }),
    ])
    expect(s1.visual.intents).toEqual(expect.arrayContaining(['zoom-product', 'strike-price']))
    expect(s1.visual.acting).toContain('cười, giơ máy về phía camera')
    expect(s1.lines.every((l) => !l.text.includes('cười'))).toBe(true)
    // cảnh chỉ có voice: mọi câu đọc thuyết minh
    expect(s2.lines.length).toBeGreaterThanOrEqual(2)
    expect(new Set(s2.lines.map((l) => l.delivery))).toEqual(new Set(['vo']))
    // cảnh kết hợp: câu host trước, câu voice sau (thứ tự cột trái → phải)
    expect(s3.lines.map((l) => l.delivery)).toEqual(['host', 'vo'])
    expect(s3.lines[0].text).toMatch(/Hẹn cả nhà ngày 27\/11/)
    expect(s3.screenTexts).toEqual([
      expect.objectContaining({ kind: 'datetime', date: '27/11', time: '09:00–22:00' }),
      expect.objectContaining({ kind: 'voucher', items: ['50K', '100K'] }),
    ])
    expect(s3.visual.intents).toEqual(expect.arrayContaining(['pop']))
    expect(s4.screenTexts[0]).toMatchObject({ kind: 'cta', text: 'Vào live ngay', lineId: 's4.l1' })
    expect(s4.visual.intents).toEqual(expect.arrayContaining(['punch-in', 'logo-end']))
    expect(spec.lint.filter((l) => l.severity !== 'info')).toEqual([])
    // chỉ một phương án (sheet "Luật quay" không bị đọc nhầm thành kịch bản)
    expect((await readScriptVariants(p)).length).toBe(1)
  })

  it('ghi kịch bản bất kỳ (nhiều phương án) rồi đọc lại đúng từng hàng', async () => {
    const dir = await tmp()
    const p = join(dir, 'kb.xlsx')
    await writeScriptXlsx(p, [
      { title: 'PA 1: Nồi chiên', scenes: [{ scene: 'Mở', host: 'Chào cả nhà!', vo: 'Nồi chiên AF-50 giảm còn 990K.', screenText: 'GIÁ: 1.490.000 → 990.000', code: 'AF-50' }, { scene: 'Kết', host: 'Vào live nhé!' }] },
      { title: 'PA 2: Chỉ voice', scenes: [{ scene: 'Một', vo: 'Điện thoại đặt hàng ngay hôm nay.' }] },
    ])
    const variants = await readScriptVariants(p)
    expect(variants.map((v) => v.title)).toEqual(['PA 1: Nồi chiên', 'PA 2: Chỉ voice'])
    const r1 = await readScriptRows(p, 0)
    expect(r1.rows.map((r) => r.label)).toEqual(['Mở', 'Kết'])
    expect(r1.rows[0].speech).toEqual([
      { text: 'Chào cả nhà!', delivery: 'host' },
      { text: 'Nồi chiên AF-50 giảm còn 990K.', delivery: 'vo' },
    ])
    expect(r1.rows[0].productCode).toBe('AF-50')
    const s2 = await buildScriptSpec({ path: p, variant: 1 })
    expect(s2.scenes[0].lines.map((l) => [l.text, l.delivery])).toEqual([['Điện thoại đặt hàng ngay hôm nay.', 'vo']])
  })
})

describe('kịch bản phân biệt Host / Voice', () => {
  const table = (head: string[], rows: string[][]): string => `<table><tr>${head.map((h) => `<td>${h}</td>`).join('')}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</table>`

  it('một cột lời → câu tự động (như cũ); tiền tố "VO:" / "Host:" đổi cách nói cho các dòng sau', () => {
    const [t] = tablesToRows(table(['Cảnh', 'Lời thoại'], [['1', 'Xin chào cả nhà!'], ['2', 'Host: Nồi này siêu bền.<br>VO: Lòng nồi 5 lớp.<br>Chống dính tuyệt đối.<br>Host: Mua ngay nhé!']]))
    expect(t.rows[0].speech).toBeUndefined()
    expect(t.rows[0].narration).toBe('Xin chào cả nhà!')
    expect(t.rows[1].speech).toEqual([
      { text: 'Nồi này siêu bền.', delivery: 'host' },
      { text: 'Lòng nồi 5 lớp.\nChống dính tuyệt đối.', delivery: 'vo' },
      { text: 'Mua ngay nhé!', delivery: 'host' },
    ])
  })

  it('có cả cột Host lẫn cột Voice → câu host / câu voice; một cột "Voice" duy nhất vẫn là lời chính', () => {
    const [t] = tablesToRows(table(['Cảnh', 'Lời host', 'Thuyết minh', 'Hình ảnh'], [['Mở', 'Chào cả nhà!', 'Máy xay A-100 xay mịn trong 90 giây.', 'Cận máy']]))
    expect(t.columns.narration).toBe('Lời host')
    expect(t.columns.vo).toBe('Thuyết minh')
    expect(t.rows[0].speech?.map((x) => x.delivery)).toEqual(['host', 'vo'])
    const [u] = tablesToRows(table(['Cảnh', 'Voice'], [['Mở', 'Chào cả nhà!']]))
    expect(u.columns.narration).toBe('Voice')
    expect(u.columns.vo).toBeUndefined()
    expect(u.rows[0].narration).toBe('Chào cả nhà!')
  })

  it('ô dữ liệu ngắn ("Điện thoại", "Vỗ tay", "Thu voice riêng") không bị coi là hàng tiêu đề mới', () => {
    const [t, ...rest] = tablesToRows(
      table(['Phân cảnh', 'Lời thoại', 'Hình ảnh', 'Ghi chú'], [
        ['Điện thoại', 'Gọi ngay hotline nhé!', 'Cận điện thoại', 'Thu voice riêng'],
        ['Kết', 'Cảm ơn cả nhà!', 'Vỗ tay', ''],
      ]),
    )
    expect(rest).toHaveLength(0)
    expect(t.rows.map((r) => r.narration)).toEqual(['Gọi ngay hotline nhé!', 'Cảm ơn cả nhà!'])
  })

  it('mã câu giữ thứ tự s{N}.l{k}; hash đổi khi đổi cách nói', async () => {
    const a = await buildScriptSpec({ text: '# Mở\nHost: Chào cả nhà.\nVO: Máy xay A-100 mới về.' })
    expect(a.scenes[0].lines.map((l) => [l.id, l.delivery ?? 'auto'])).toEqual([
      ['s1.l1', 'host'],
      ['s1.l2', 'vo'],
    ])
    const b = await buildScriptSpec({ text: '# Mở\nChào cả nhà.\nMáy xay A-100 mới về.' })
    expect(b.scenes[0].lines.map((l) => l.delivery ?? 'auto')).toEqual(['auto', 'auto'])
    expect(a.hash).not.toBe(b.hash)
  })
})

describe('thư mục dự án chuẩn', () => {
  it('tạo đủ thư mục + kịch bản mẫu + hướng dẫn; không ghi đè thư mục có dữ liệu', async () => {
    const parent = await tmp()
    const root = await createStandardProject(parent, 'Teaser 27-11')
    const entries = await readdir(root)
    for (const d of STANDARD_DIRS) expect(entries).toContain(d.dir)
    expect(entries).toContain('HUONG-DAN.txt')
    expect(await readdir(join(root, '01_Kich-ban'))).toContain('Kich-ban-mau.xlsx')
    await expect(createStandardProject(parent, 'Teaser 27-11')).rejects.toThrow(/đã có dữ liệu/)
    // thư mục rỗng có sẵn thì dùng được
    await mkdir(join(parent, 'Rong'))
    await expect(createStandardProject(parent, 'Rong')).resolves.toBe(join(parent, 'Rong'))
    await writeFile(join(parent, 'la-file'), 'x')
    await expect(createStandardProject(parent, 'la-file')).rejects.toThrow()
    await expect(createStandardProject(parent, '../x')).rejects.toThrow(/không hợp lệ/)
  })
  it('nhận vai trò thư mục theo tên lỏng', () => {
    expect(STANDARD_DIRS.map((d) => dirRole(d.dir))).toEqual(STANDARD_DIRS.map((d) => d.role))
    expect(dirRole('Quay host')).toBe('host')
    expect(dirRole('B roll')).toBe('broll')
    expect(dirRole('San pham')).toBe('product')
    expect(dirRole('Nhạc nền')).toBe('music')
    expect(dirRole('Clip mẫu')).toBe('reference')
    expect(dirRole('Kịch bản')).toBe('script')
    expect(dirRole('02 - Quay Host')).toBe('host')
    expect(dirRole('Premiere project')).toBeNull()
  })
})

describe('interpretSpec — Claude đọc hiểu (client giả)', () => {
  afterAll(() => setClaudeFactory(null))
  const fakeClient = (respond: () => unknown) =>
    setClaudeFactory(
      () =>
        ({
          beta: {
            messages: {
              stream: () => ({
                finalMessage: async () => {
                  const r = respond()
                  return { model: 'claude-opus-5-5', usage: { input_tokens: 10, output_tokens: 10 }, stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(r) }] }
                },
              }),
            },
          },
        }) as never,
    )

  it('gộp kết quả: không đổi câu thoại, bỏ chữ bịa, giữ #tag, lỗi → trả nguyên spec', async () => {
    const spec = await buildScriptSpec({ text: HTML })
    fakeClient(() => ({
      scenes: [
        {
          id: 's1',
          screenTexts: [
            { raw: 'A-100: 1.590K → 900K', kind: 'price', text: null, label: 'Máy làm sữa hạt', oldPrice: 1590000, newPrice: 900000, code: 'A-100', date: null, time: null, items: null, lineId: 's1.l1' },
            { raw: 'CHỮ BỊA RA', kind: 'headline', text: 'CHỮ BỊA RA', label: null, oldPrice: null, newPrice: null, code: null, date: null, time: null, items: null, lineId: 's9.l9' },
          ],
          acting: ['Host cầm máy'],
          productAppearance: 'Máy A-100 cận cảnh',
          intents: ['zoom-product'],
          productCodes: ['A-100', 'Z-999'],
        },
      ],
    }))
    const out = await interpretSpec(spec, { apiKey: 'test', model: 'claude-opus-5-5' })
    expect(out.interpreted).toBe(true)
    expect(out.hash).toBe(spec.hash)
    expect(out.scenes.map((s) => s.lines)).toEqual(spec.scenes.map((s) => s.lines))
    const s1 = out.scenes[0]
    expect(s1.screenTexts).toEqual([expect.objectContaining({ raw: 'A-100: 1.590K → 900K', label: 'Máy làm sữa hạt', lineId: 's1.l1' })])
    expect(s1.visual.intents).toEqual(expect.arrayContaining(['pop', 'zoom-product', 'strike-price']))
    expect(s1.productCodes).not.toContain('Z-999')
    expect(out.scenes[1]).toEqual(spec.scenes[1])

    fakeClient(() => {
      throw new Error('mạng lỗi')
    })
    expect(await interpretSpec(spec, { apiKey: 'test', model: 'x' })).toBe(spec)
  })
})
