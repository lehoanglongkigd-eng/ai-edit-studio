import { describe, expect, it } from 'vitest'
import { hookScriptFromTable, htmlTables, parseHookScript } from '../src/shared/templates/hook-script'

describe('kịch bản từng video — đọc chữ', () => {
  it('khối đánh số «Video N» có nhãn Hook / Tít / Nội dung', () => {
    const r = parseHookScript(
      [
        'KỊCH BẢN BẾP ĐIỆN — tuần 50',
        '',
        'Video 1:',
        'Hook: Hàng loạt vụ nổ bình ga khiến người dân TP.HCM hoảng sợ!',
        'Tít: NỔ BÌNH GA LIÊN TIẾP',
        'Nội dung: Chỉ trong một tuần, nhiều vụ cháy nổ xảy ra.',
        'Người dân đổ xô đi mua bếp điện.',
        '',
        'Video 2 - Hook: Bếp ga cũ trong nhà bạn có thể là quả bom nổ chậm',
        'Nội dung: Chuyên gia khuyên thay bếp sau 5 năm.',
      ].join('\n'),
    )
    expect(r).toHaveLength(2)
    expect(r[0]).toEqual({ hook: 'Hàng loạt vụ nổ bình ga khiến người dân TP.HCM hoảng sợ!', headline: 'NỔ BÌNH GA LIÊN TIẾP', narration: 'Chỉ trong một tuần, nhiều vụ cháy nổ xảy ra. Người dân đổ xô đi mua bếp điện.' })
    expect(r[1].hook).toBe('Bếp ga cũ trong nhà bạn có thể là quả bom nổ chậm')
    expect(r[1].narration).toBe('Chuyên gia khuyên thay bếp sau 5 năm.')
  })

  it('«1.» «2)» không nhãn: dòng đầu là hook, còn lại là lời thân; số liệu «12.5» không bị coi là số thứ tự', () => {
    const r = parseHookScript('1. Giá vàng hôm nay tăng sốc\nVàng SJC lên\n12.5 triệu một chỉ\n2) Người dân xếp hàng mua vàng từ sáng sớm')
    expect(r.map((x) => x.hook)).toEqual(['Giá vàng hôm nay tăng sốc', 'Người dân xếp hàng mua vàng từ sáng sớm'])
    expect(r[0].narration).toBe('Vàng SJC lên 12.5 triệu một chỉ')
    expect(r[1].narration).toBeUndefined()
  })

  it('mỗi dòng một hook (dán danh sách)', () => {
    expect(parseHookScript('Hook một nè\nHook hai nè\nHook ba nè').map((x) => x.hook)).toEqual(['Hook một nè', 'Hook hai nè', 'Hook ba nè'])
    expect(parseHookScript('Hook một nè\n\nHook hai nè\n\nHook ba nè')).toHaveLength(3)
    expect(parseHookScript('“Hook có ngoặc”\n«Hook kiểu Pháp»').map((x) => x.hook)).toEqual(['Hook có ngoặc', 'Hook kiểu Pháp'])
  })

  it('nhiều nhãn Hook liền nhau không đánh số; đoạn cách dòng trống', () => {
    const a = parseHookScript('Hook: Một\nNội dung: lời một\nHook: Hai\nNội dung: lời hai')
    expect(a.map((x) => [x.hook, x.narration])).toEqual([
      ['Một', 'lời một'],
      ['Hai', 'lời hai'],
    ])
    const b = parseHookScript('Hook đoạn một\nlời thân một\n\nHook đoạn hai\nlời thân hai')
    expect(b.map((x) => [x.hook, x.narration])).toEqual([
      ['Hook đoạn một', 'lời thân một'],
      ['Hook đoạn hai', 'lời thân hai'],
    ])
    expect(parseHookScript('   \n  ')).toEqual([])
  })
})

describe('kịch bản từng video — đọc bảng Word / Excel', () => {
  it('cột Hook + Tít + Nội dung; hàng trống bị bỏ', () => {
    const html =
      '<p>x</p><table><tr><th>STT</th><th>Câu hook</th><th>Tít</th><th>Nội dung</th></tr><tr><td>1</td><td>Hook &amp; một</td><td>TÍT 1</td><td><p>Lời</p><p>thân 1</p></td></tr><tr><td>2</td><td></td><td></td><td></td></tr><tr><td>3</td><td>Hook ba</td><td></td><td></td></tr></table>'
    const [t] = htmlTables(html)
    expect(t[1]).toEqual(['1', 'Hook & một', 'TÍT 1', 'Lời\nthân 1'])
    const r = hookScriptFromTable(t)!
    expect(r).toEqual([{ hook: 'Hook & một', headline: 'TÍT 1', narration: 'Lời thân 1' }, { hook: 'Hook ba' }])
  })

  it('chỉ có cột Kịch bản → câu đầu làm hook; bảng không liên quan → null', () => {
    const r = hookScriptFromTable([
      ['Kịch bản'],
      ['Bếp ga phát nổ giữa đêm khuya! Cả xóm bừng tỉnh vì tiếng nổ lớn.'],
    ])!
    expect(r[0]).toEqual({ hook: 'Bếp ga phát nổ giữa đêm khuya!', narration: 'Cả xóm bừng tỉnh vì tiếng nổ lớn.' })
    expect(hookScriptFromTable([['Tên', 'Giá'], ['Bếp', '1tr']])).toBeNull()
  })
})
