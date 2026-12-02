/**
 * Chọn take theo kịch bản (footage nhiều lần quay) + đọc kịch bản dạng bảng trong Word.
 */
import { describe, expect, it } from 'vitest'
import { placeTexts } from '../src/main/ai/director'
import { parseScript, tablesToScripts, VISUAL_HINT } from '../src/main/ai/script'
import { dropHallucinations, selectTakes, splitSentences, tokens, type TakeWord } from '../src/main/ai/takes'

/** Lời nói → mốc từ giả (mỗi từ 0,3s, bắt đầu từ t0) */
function said(text: string, t0 = 0): TakeWord[] {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((w, i) => ({ text: w, start: t0 + i * 0.3, end: t0 + i * 0.3 + 0.25 }))
}

describe('tokens / splitSentences', () => {
  it('bỏ dấu, tách chữ-số, quy cách đọc tương đương', () => {
    expect(tokens('Nồi A-100 giá 900K')).toEqual(['noi', 'a', '100', 'gia', '900', 'k'])
    expect(tokens('8 giờ tối')).toEqual(['8', 'h', 'toi'])
    expect(tokens('Livestream')).toEqual(['live'])
  })
  it('câu quá ngắn gộp vào câu kế', () => {
    expect(splitSentences('Chào cả nhà! Tối nay 8 giờ lên live nhé. Ok.')).toEqual(['Chào cả nhà!', 'Tối nay 8 giờ lên live nhé. Ok.'])
    expect(splitSentences('Ừ. Tối nay 8 giờ lên live.')).toEqual(['Ừ. Tối nay 8 giờ lên live.'])
    expect(splitSentences('Deal sốc nồi cơm điện chỉ 199K. Hẹn gặp cả nhà lúc 8 giờ tối nay.')).toHaveLength(2)
  })
})

describe('dropHallucinations', () => {
  it('cắt câu "hãy subscribe…" Whisper sinh ra, giữ lời thật trong cùng clip', () => {
    const ws = [...said('deal hot nồi chiên không dầu'), ...said('Hãy subscribe cho kênh Ghiền Mì Gõ để không bỏ lỡ', 5)]
    const [clean] = dropHallucinations([ws])
    expect(clean.map((w) => w.text).join(' ')).toBe('deal hot nồi chiên không dầu')
  })
  it('cắt "cảm ơn các bạn đã theo dõi…" và chuỗi từ dồn cùng một mốc', () => {
    const ws = [...said('bếp hồng ngoại chỉ 700 nghìn'), ...said('Cảm ơn các bạn đã theo dõi và hẹn gặp lại', 4)]
    expect(dropHallucinations([ws])[0].map((w) => w.text).join(' ')).toBe('bếp hồng ngoại chỉ 700 nghìn')
    const stuck = 'nồi cơm tách đường giá tốt'.split(' ').map((text) => ({ text, start: 2.8, end: 2.85 }))
    expect(dropHallucinations([[...said('máy làm sữa hạt'), ...stuck]])[0]).toHaveLength(4)
  })
  it('bỏ cả clip khi nguyên văn lặp lại ở ≥ 3 clip (clip không có lời)', () => {
    const h = 'Cảm ơn các bạn đã theo dõi'
    const out = dropHallucinations([said(h), said(h), said(h), said('tối nay tám giờ lên live')])
    expect(out.slice(0, 3).every((x) => x.length === 0)).toBe(true)
    expect(out[3]).toHaveLength(6)
  })
})

describe('selectTakes', () => {
  it('chọn take đạt (lần đọc sau) cho từng câu, bỏ lần đọc hỏng & đếm số', () => {
    const files = [
      // clip 1: đọc hỏng câu 1 rồi đọc lại
      [...said('một hai ba tối nay tám giờ'), ...said('tối nay 8 giờ Magic lên live deal sốc', 3)],
      // clip 2: câu 2, đọc 2 lần (lần 2 đầy đủ)
      [...said('nồi chiên không dầu chỉ'), ...said('nồi chiên không dầu chỉ còn 990 nghìn', 4)],
    ]
    const narr = ['Tối nay 8h Magic lên live deal sốc!', 'Nồi chiên không dầu chỉ còn 990K.']
    const r = selectTakes(narr, files)
    expect(r.missing).toEqual([])
    expect(r.takes).toHaveLength(2)
    const [a, b] = r.takes
    expect(a).toMatchObject({ sceneIdx: 0, file: 0 })
    expect(a.start).toBeCloseTo(3, 5) // lần đọc đầy đủ, không phải "một hai ba…"
    expect(b).toMatchObject({ sceneIdx: 1, file: 1 })
    expect(b.start).toBeCloseTo(4, 5) // hoà điểm → take sau
    expect(b.score).toBe(1)
  })
  it('hoà điểm nhưng take sau có vấp dài giữa câu → giữ take gọn', () => {
    const good = said('nồi lẩu đa năng chỉ 700 nghìn', 1)
    // take sau: cùng lời nhưng ngắt 5 giây giữa câu
    const loose = [...said('nồi lẩu', 10), ...said('đa năng chỉ 700 nghìn', 16)]
    const r = selectTakes(['Nồi lẩu hấp đa năng A-091 chỉ còn 700K!'], [good, loose])
    expect(r.takes[0].file).toBe(0)
  })
  it('không "với" sang câu kế để khớp thêm vài từ (giá trùng)', () => {
    const files = [said('nồi lẩu đa năng chỉ từ 7XX bếp hồng ngoại chỉ tầm 700k', 0)]
    const r = selectTakes(['Nồi lẩu hấp đa năng A-091 chỉ còn 700K!'], files)
    expect(r.takes).toHaveLength(1)
    // dừng ở "7XX" (từ thứ 7, kết thúc ~2,05s), không kéo tới "700k" của câu bếp hồng ngoại
    expect(r.takes[0].end).toBeLessThan(2.2)
  })
  it('hoà điểm → ưu tiên cùng clip với câu trước (liền bối cảnh) hơn clip quay sau', () => {
    const files = [
      [...said('nồi cơm tách đường chỉ 1 triệu 9'), ...said('bếp hồng ngoại chỉ tầm 700 nghìn', 4)],
      said('bếp hồng ngoại chỉ tầm 700 nghìn', 1), // clip quay sau (vd cảnh tập dượt)
    ]
    const r = selectTakes(['Nồi cơm tách đường AC261 chỉ 1 triệu 9!', 'Bếp hồng ngoại A-53 chỉ 700K!'], files)
    expect(r.takes.map((t) => t.file)).toEqual([0, 0])
  })
  it('expand: nới take ra trọn câu nói liền mạch, bỏ đếm "1 2 3", không lấn câu khác', () => {
    const ws = [...said('1 2 3', 0), ...said('hãy nhanh tay đăng ký sự kiện live ngày 27 tháng 11 này từ 9 giờ tới 22 giờ vào ngay livestream để săn deal hời', 2)]
    const narr = ['Lưu ngay lịch 27/11, từ 9 giờ sáng!']
    const plain = selectTakes(narr, [ws]).takes[0]
    const wide = selectTakes(narr, [ws], { expand: true }).takes[0]
    expect(wide.start).toBeCloseTo(2, 5) // từ "hãy", không lấy "1 2 3"
    expect(wide.start).toBeLessThan(plain.start)
    expect(wide.end).toBeGreaterThan(plain.end + 2)
    // câu khác đã có take trong cùng clip → không nới lấn sang
    const two = selectTakes(['Hãy nhanh tay đăng ký sự kiện live!', 'Lưu ngay lịch 27/11, từ 9 giờ sáng!'], [ws], { expand: true }).takes
    expect(two).toHaveLength(2)
    expect(two[0].end).toBeLessThanOrEqual(two[1].start + 0.01)
  })
  it('pad: sát từ kế tiếp thì cắt trước từ đó, có khoảng lặng thì chừa hơi', () => {
    // "nồi lẩu…700k" liền ngay "bếp…" (mốc kết thúc = đầu từ kế)
    const ws = said('nồi lẩu đa năng chỉ còn 700k bếp hồng ngoại chỉ tầm 700k')
    for (let i = 0; i + 1 < ws.length; i++) ws[i].end = ws[i + 1].start
    const narr = ['Nồi lẩu hấp đa năng A-091 chỉ còn 700K!', 'Bếp hồng ngoại A-53 chỉ 700K!']
    const r = selectTakes(narr, [ws], { pad: true })
    const bep = ws[7].start
    expect(r.takes[0].end).toBeLessThan(bep)
    expect(r.takes[0].end).toBeGreaterThan(bep - 0.15)
    // từ cuối clip → thêm hơi 0,25s
    expect(r.takes[1].end).toBeCloseTo(ws[ws.length - 1].end + 0.25, 5)
  })
  it('câu không có trong footage → missing; không dùng một đoạn cho hai câu', () => {
    const files = [said('hẹn gặp cả nhà lúc tám giờ tối nay nhé')]
    const r = selectTakes(['Hẹn gặp cả nhà lúc 8 giờ tối nay.', 'Hẹn gặp cả nhà lúc 8 giờ tối nay.', 'Quà tặng cho 100 đơn đầu tiên.'], files)
    expect(r.takes).toHaveLength(1)
    expect(r.missing.map((m) => m.sceneIdx)).toEqual([1, 2])
  })
  it('đoạn dàn trải (từ khớp rải rác qua nhiều lần đọc) bị trừ điểm', () => {
    const files = [said('nồi xa xa xa chiên xa xa xa không xa xa xa dầu xa xa xa chỉ xa xa xa còn xa xa xa 990 xa xa xa nghìn')]
    const r = selectTakes(['Nồi chiên không dầu chỉ còn 990K.'], files)
    expect(r.takes).toHaveLength(0)
  })
})

describe('kịch bản dạng bảng (Word)', () => {
  const row = (...cells: string[]): string => `<tr>${cells.map((c) => `<td><p>${c}</p></td>`).join('')}</tr>`
  const html =
    '<p>KỊCH BẢN 1: TEASER NGẮN</p>' +
    `<table>${row('Thời lượng', 'Hình ảnh / Diễn xuất', 'Lời thoại', 'Text trên màn hình')}` +
    row('0-3s', 'Host cầm nồi, cười', 'Tối nay 8h Magic lên live!', 'LIVE 20H; DEAL SỐC') +
    row('3-6s', 'Cận sản phẩm', 'Nồi chiên chỉ còn 990K.', '') +
    '</table><p>KỊCH BẢN 2: BẢN DÀI</p>' +
    `<table>${row('Lời thoại', 'Text')}${row('Chào cả nhà, hẹn gặp lúc 8 giờ tối nay.', 'HẸN 20H')}</table>`

  it('mỗi bảng một kịch bản, mỗi hàng một phân cảnh, giữ tiêu đề', () => {
    const v = tablesToScripts(html)
    expect(v.map((x) => [x.title, x.scenes])).toEqual([
      ['KỊCH BẢN 1: TEASER NGẮN', 2],
      ['KỊCH BẢN 2: BẢN DÀI', 1],
    ])
  })
  it('cột hình ảnh → gợi ý hình, cột text → [TEXT] từng mục', () => {
    const scenes = parseScript(tablesToScripts(html)[0].text)
    expect(scenes).toHaveLength(2)
    expect(scenes[0].narration).toBe('Tối nay 8h Magic lên live!')
    expect(scenes[0].directives.filter((d) => d.type === 'text').map((d) => d.value)).toEqual(['LIVE 20H', 'DEAL SỐC'])
    expect(scenes[0].directives.find((d) => d.type === 'note')?.value).toBe(`${VISUAL_HINT}Host cầm nồi, cười`)
    expect(scenes[1].narration).toBe('Nồi chiên chỉ còn 990K.')
  })
})

describe('placeTexts — chữ [TEXT] hiện đúng lúc nói', () => {
  const S = (x: number): number => Math.round(x * 1e6)
  const spans = [
    { sentence: 'Máy làm sữa hạt A-100 từ 1 triệu 590 chỉ còn 900K!', start: S(1), end: S(3) },
    { sentence: 'Nồi chiên không dầu A-105 chỉ còn 1 triệu 4!', start: S(3), end: S(5) },
    { sentence: 'Bếp hồng ngoại A-53 chỉ 700K!', start: S(5), end: S(6.5) },
  ]
  it('khớp theo mã/giá, không chồng lấn, chữ không khớp xếp vào chỗ trống', () => {
    const out = placeTexts(['BẾP A-53: 700K', 'A-100: 900K', 'A-105: 1.400K', 'DEAL SỐC'], spans, S(0), S(8), S(1.5))
    const at = Object.fromEntries(out.map((o) => [o.text, o]))
    expect(at['A-100: 900K'].start).toBe(S(1))
    expect(at['A-105: 1.400K'].start).toBe(S(3))
    expect(at['BẾP A-53: 700K'].start).toBe(S(5))
    // "DEAL SỐC" không khớp câu nào → chỗ trống đầu tiên (0–1s)
    expect(at['DEAL SỐC'].start).toBe(S(0))
    expect(at['DEAL SỐC'].end).toBeLessThanOrEqual(S(1))
    for (let k = 1; k < out.length; k++) expect(out[k].start).toBeGreaterThanOrEqual(out[k - 1].end)
  })
})

describe('matchProductMedia / steadyChunks', () => {
  const img = (name: string) => ({ path: `/m/${name}`, kind: 'image' }) as never
  it('ảnh mang đúng mã sản phẩm của câu', async () => {
    const { matchProductMedia } = await import('../src/main/ai/director')
    const assets = [img('A-105.jpg'), img('noi-lau-hap-da-nang-magic-a-091-1.jpg'), img('uni52-magic-mc570.png'), img('1-10.jpg')]
    expect(matchProductMedia('Nồi lẩu hấp đa năng A-091 chỉ còn 700K!', assets)?.code).toBe('A-091')
    expect(matchProductMedia('Bình giữ nhiệt MC-570 chỉ còn 300K!', assets)?.asset).toBe(assets[2])
    expect(matchProductMedia('Bếp hồng ngoại A-53 chỉ 700K!', assets)).toBeUndefined()
    // số trong câu thường (giờ, giá) không phải mã
    expect(matchProductMedia('Hẹn gặp lúc 9 giờ, ngày 27 tháng 11, giá 110K', assets)).toBeUndefined()
  })
  it('B-roll: bỏ ảnh mang mã sản phẩm khác sản phẩm của phân cảnh', async () => {
    const { buildQuery, indexAsset, rankAssets, productCodes } = await import('../src/main/ai/matcher')
    expect([...productCodes('Nồi cơm AC261, bình MC-570, S16 giá 7 triệu 990, 900K, 27/11')]).toEqual(['ac261', 'mc570', 's16'])
    const a = (name: string) => ({ id: name, path: `/m/${name}`, kind: 'image', tags: [], origin: { type: 'local' } }) as never
    const index = [a('noi-lau-hap-da-nang-magic-a-091-1.jpg'), a('noi-chien-S16.jpg'), a('THUMBNAIL-MAGIC-19.jpg')].map(indexAsset)
    const opts = { kinds: ['image'] as never, usage: new Map(), avoidReuse: false, preferVideo: false }
    const s16 = rankAssets(buildQuery('Đặc biệt, nồi chiên hấp đa năng 8 trong 1 S16 giá live chỉ 4.xxx'), index, opts).map((c) => c.asset.id)
    expect(s16).toEqual(expect.arrayContaining(['noi-chien-S16.jpg', 'THUMBNAIL-MAGIC-19.jpg']))
    expect(s16).not.toContain('noi-lau-hap-da-nang-magic-a-091-1.jpg')
    // câu không nhắc mã nào → mọi ảnh vẫn dùng được
    expect(rankAssets(buildQuery('Voucher độc quyền trên live'), index, opts)).toHaveLength(3)
  })
  it('phụ đề trong câu nối liền, đủ dài', async () => {
    const { steadyChunks } = await import('../src/main/ai/director')
    const S = (x: number): number => Math.round(x * 1e6)
    const out = steadyChunks([{ text: 'a', start: S(1), end: S(1.1) }, { text: 'b', start: S(1.1), end: S(1.2) }], ['máy làm sữa hạt', 'chỉ còn 900K'], S(1), S(3))
    expect(out[0].start).toBe(S(1))
    expect(out[out.length - 1].end).toBe(S(3))
    expect(out[1].start).toBe(out[0].end)
    expect(out.every((c) => c.end - c.start >= S(0.35))).toBe(true)
  })
})
