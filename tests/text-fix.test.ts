/**
 * Sửa chữ hàng loạt trên timeline (nút «Sửa chữ»): tìm & thay chính tả trong mọi clip chữ, nguyên từ tiếng Việt có dấu,
 * giữ mốc karaoke khi số từ không đổi, không đụng clip không phải chữ.
 */
import { describe, expect, it } from 'vitest'
import { createProject, createTextClip, createTrack } from '@shared/timeline/factory'
import type { Project, TextClip } from '@shared/schema/project'
import { countMatches, findPattern, replaceAllText, restyleTexts, setClipText, TEXT_PRESETS, textItems } from '@shared/timeline/text-fix'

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

describe('sửa kiểu hàng loạt (0.9.1)', () => {
  function boxWorld(): { p: Project; subs: TextClip[]; ai: TextClip; box: TextClip } {
    const p = createProject({ aspectRatio: '9:16' })
    const t = createTrack('text', 'title', 'Chữ')
    const subs = [0, 1, 2].map((i) => createTextClip(`phụ đề ${i}`, i * 1_000_000, { kind: 'subtitle' }))
    const ai = createTextClip('Người dân chuyển sang bếp điện', 500_000, { kind: 'caption' })
    ai.name = 'Tít "Người dân chuyển sang bếp điện"'
    ai.style.background = { color: '#E11D2E', padding: 18, radius: 6 }
    ai.ai = { generated: true }
    const box = createTextClip('HÀNG LOẠT VỤ NỔ', 0, { kind: 'caption' })
    box.name = 'Box tin tức "HÀNG LOẠT VỤ NỔ"'
    box.style.background = { color: '#FFFFFF', padding: 34, radius: 28 }
    t.clips.push(...subs, ai, box)
    p.tracks.push(t)
    return { p, subs, ai, box }
  }

  it('chia nhóm: phụ đề · chữ AI & tít · box tin tức', () => {
    const { p } = boxWorld()
    const g = textItems(p).reduce<Record<string, number>>((a, x) => ({ ...a, [x.group]: (a[x.group] ?? 0) + 1 }), {})
    expect(g).toEqual({ subtitle: 3, text: 1, newsbox: 1 })
  })

  it('tắt / bật box chỉ ở nhóm chọn, không đụng box tin tức; bật lại dùng màu chọn', () => {
    const { p, ai, box } = boxWorld()
    const ids = new Set(textItems(p).filter((x) => x.group === 'text').map((x) => x.clipId))
    expect(restyleTexts(p, ids, { box: false })).toBe(1)
    expect(ai.style.background).toBeUndefined()
    expect(ai.ai?.userModified).toBe(true)
    expect(box.style.background?.color).toBe('#FFFFFF')
    restyleTexts(p, ids, { box: true, boxColor: '#0A6E3C' })
    expect(ai.style.background).toMatchObject({ color: '#0A6E3C', radius: 6 })
  })

  it('phụ đề: đổi màu chữ, viền, cỡ, vị trí, in hoa cùng lúc cho mọi dòng', () => {
    const { p, subs, ai } = boxWorld()
    const ids = new Set(subs.map((c) => c.id))
    expect(restyleTexts(p, ids, { color: '#E8302D', strokeColor: '#FFFFFF', strokeWidth: 8, fontSize: 72, y: 0.7456, uppercase: true })).toBe(3)
    for (const c of subs) {
      expect(c.style).toMatchObject({ color: '#E8302D', stroke: { color: '#FFFFFF', width: 8 }, fontSize: 72, uppercase: true })
      expect(c.transform.y).toBe(0.746)
    }
    expect(ai.style.color).not.toBe('#E8302D')
    // chỉ đổi độ dày → giữ màu viền
    restyleTexts(p, ids, { strokeWidth: 0 })
    expect(subs[0].style.stroke).toEqual({ color: '#FFFFFF', width: 0 })
  })
  it('0.9.3: phông, độ đậm, karaoke, đổ bóng, hiện từng từ cho cả nhóm', () => {
    const { p, subs } = boxWorld()
    const ids = new Set(subs.map((c) => c.id))
    restyleTexts(p, ids, { fontFamily: "'Montserrat', sans-serif", fontWeight: 870, highlight: '#FFE14D', shadow: true, reveal: 'word' })
    for (const c of subs) {
      expect(c.style.fontFamily).toBe("'Montserrat', sans-serif")
      expect(c.style.fontWeight).toBe(900)
      expect(c.style.highlight).toEqual({ color: '#FFE14D' })
      expect(c.style.shadow).toBeDefined()
      expect(c.reveal).toEqual({ unit: 'word' })
    }
    restyleTexts(p, ids, { highlight: null, shadow: false, reveal: null })
    expect(subs[0].style.highlight).toBeUndefined()
    expect(subs[0].style.shadow).toBeUndefined()
    expect(subs[0].reveal).toBeUndefined()
  })

  it('0.9.3: hiệu ứng vào / ra — không dài quá nửa dòng, «Không» thì xoá', () => {
    const { p, subs } = boxWorld()
    const ids = new Set(subs.map((c) => c.id))
    const dur = subs[0].duration
    restyleTexts(p, ids, { animIn: { type: 'pop', duration: 5_000_000 }, animOut: { type: 'fade', duration: 100_000 } })
    expect(subs[0].animationIn).toEqual({ type: 'pop', duration: Math.round(dur * 0.5) })
    expect(subs[0].animationOut).toEqual({ type: 'fade', duration: 100_000 })
    restyleTexts(p, ids, { animIn: { type: 'none', duration: 0 }, animOut: null })
    expect(subs[0].animationIn).toBeUndefined()
    expect(subs[0].animationOut).toBeUndefined()
  })

  it('0.9.3: kiểu nhanh đổi cả bộ; «Box đen» bật box, «Đỏ viền trắng» tắt box', () => {
    const { p, subs } = boxWorld()
    const ids = new Set(subs.map((c) => c.id))
    const by = (id: string) => TEXT_PRESETS.find((x) => x.id === id)!.patch
    restyleTexts(p, ids, by('black-box'))
    expect(subs[0].style.background?.color).toBe('#111111')
    restyleTexts(p, ids, by('red-white'))
    expect(subs[0].style).toMatchObject({ color: '#E8302D', stroke: { color: '#FFFFFF', width: 8 }, fontWeight: 900, uppercase: true })
    expect(subs[0].style.background).toBeUndefined()
    expect(subs[0].animationIn?.type).toBe('pop')
    expect(new Set(TEXT_PRESETS.map((x) => x.id)).size).toBe(TEXT_PRESETS.length)
  })
})
