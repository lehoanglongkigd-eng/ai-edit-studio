/**
 * Sửa chữ hàng loạt trên timeline (nút «Sửa chữ»): tìm & thay chính tả trong mọi clip chữ, nguyên từ tiếng Việt có dấu,
 * giữ mốc karaoke khi số từ không đổi, không đụng clip không phải chữ.
 */
import { describe, expect, it } from 'vitest'
import { createProject, createTextClip, createTrack } from '@shared/timeline/factory'
import type { Project, TextClip } from '@shared/schema/project'
import { countMatches, findPattern, replaceAllText, setClipText, textItems } from '@shared/timeline/text-fix'

function world(): { p: Project; sub: TextClip; title: TextClip } {
  const p = createProject({ aspectRatio: '9:16' })
  const t = createTrack('text', 'title', 'Chữ')
  const sub = createTextClip('cả một cái lồi như thế này', 2_000_000, { kind: 'subtitle' })
  sub.words = sub.text.split(' ').map((w, i) => ({ text: w, start: i * 300_000, end: i * 300_000 + 250_000 }))
  const title = createTextClip('Lồi chiên giá sốc', 500_000, { kind: 'title' })
  const other = createTextClip('Phồi lồi lồi', 4_000_000, { kind: 'caption' })
  t.clips.push(sub, title, other)
  p.tracks.push(t)
  return { p, sub, title }
}

describe('sửa chữ hàng loạt', () => {
  it('liệt kê mọi clip chữ theo thời gian', () => {
    const { p } = world()
    expect(textItems(p).map((x) => [x.kind, x.text])).toEqual([
      ['title', 'Lồi chiên giá sốc'],
      ['subtitle', 'cả một cái lồi như thế này'],
      ['caption', 'Phồi lồi lồi'],
    ])
  })

  it('nguyên từ có dấu: «lồi» không ăn vào «Phồi»; không phân biệt hoa thường mặc định', () => {
    const { p } = world()
    expect(countMatches(p, 'lồi')).toBe(4)
    expect(countMatches(p, 'lồi', { matchCase: true })).toBe(3)
    expect(countMatches(p, 'ồi', { wholeWord: false })).toBe(5)
    expect(countMatches(p, '   ')).toBe(0)
    expect(findPattern('')).toBeNull()
  })

  it('thay tất cả: đúng số chỗ, giữ mốc karaoke khi số từ không đổi, ký tự đặc biệt giữ nguyên', () => {
    const { p, sub, title } = world()
    const before = sub.words!.map((w) => [w.start, w.end])
    expect(replaceAllText(p, 'lồi', 'nồi')).toBe(4)
    expect(sub.text).toBe('cả một cái nồi như thế này')
    expect(sub.words!.map((w) => w.text)).toEqual(sub.text.split(' '))
    expect(sub.words!.map((w) => [w.start, w.end])).toEqual(before)
    expect(title.text).toBe('nồi chiên giá sốc')
    expect(textItems(p)[2].text).toBe('Phồi nồi nồi')
    // «$&» trong chữ thay phải giữ nguyên, không bị hiểu là mẫu thay của RegExp
    expect(replaceAllText(p, 'giá sốc', '$& 99K')).toBe(1)
    expect(title.text).toBe('nồi chiên $& 99K')
  })

  it('sửa một clip đổi số từ: bỏ qua mốc cũ (trình vẽ tự chia lại), không vỡ', () => {
    const { sub } = world()
    setClipText(sub, 'cả một nồi')
    expect(sub.text).toBe('cả một nồi')
    expect(sub.words).toHaveLength(7) // giữ nguyên — wordTimes() thấy lệch số từ thì chia theo ký tự
  })

  it('chữ gõ kiểu tổ hợp (NFD) vẫn khớp chữ dựng sẵn (NFC)', () => {
    const { p } = world()
    expect(countMatches(p, 'lồi'.normalize('NFD'))).toBe(4)
  })
})
