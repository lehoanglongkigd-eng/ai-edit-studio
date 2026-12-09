/**
 * Các lỗi tìm thấy khi chạy thử bản cài 0.4.2: khung đen chớp, nhạc hết trước video, kịch bản Excel,
 * tìm whisper.cpp, tên thư mục dự án theo giờ máy.
 */
import { describe, expect, it } from 'vitest'
import type { Asset, Clip, VideoClip } from '@shared/schema/project'
import { localStamp, sec } from '@shared/time'
import { assetFromProbe, createImageClip, createVideoClip } from '@shared/timeline/factory'
import { clipEnd } from '@shared/timeline/ops'
import { closeSmallGaps, musicLoop } from '../src/main/ai/director'
import { pickWhisperModel } from '../src/main/ai/providers/whisper-detect'
import { tablesToScripts, xlsxSheetsToHtml } from '../src/main/ai/script'

describe('musicLoop — nhạc nền phủ hết video', () => {
  it('nhạc dài hơn video → một đoạn duy nhất', () => {
    expect(musicLoop(sec(400), sec(319.7))).toEqual([{ start: 0, duration: sec(319.7), sourceIn: 0 }])
  })
  it('nhạc ngắn hơn video → lặp nối tiếp đến hết', () => {
    const segs = musicLoop(sec(100), sec(250))
    expect(segs).toEqual([
      { start: 0, duration: sec(100), sourceIn: 0 },
      { start: sec(100), duration: sec(100), sourceIn: 0 },
      { start: sec(200), duration: sec(50), sourceIn: 0 },
    ])
    const end = segs[segs.length - 1].start + segs[segs.length - 1].duration
    expect(end).toBe(sec(250))
  })
  it('vào bài từ giữa (canh đoạn bùng nổ như mẫu): lượt đầu từ điểm vào, lượt lặp sau từ đầu bài', () => {
    expect(musicLoop(sec(60), sec(30), sec(20))).toEqual([{ start: 0, duration: sec(30), sourceIn: sec(20) }])
    expect(musicLoop(sec(60), sec(70), sec(20))).toEqual([
      { start: 0, duration: sec(40), sourceIn: sec(20) },
      { start: sec(40), duration: sec(30), sourceIn: 0 },
    ])
    expect(musicLoop(sec(60), sec(30), sec(59.5))[0].sourceIn).toBe(0) // điểm vào sát cuối bài → bỏ qua
  })
  it('mẩu thừa < 0,5s ở cuối thì bỏ (không lặp vụn)', () => {
    expect(musicLoop(sec(313.73), sec(314))).toHaveLength(1)
  })
  it('bản 0.4.2: nhạc 313,73s, video 319,7s → lặp thêm 1 đoạn ~6s', () => {
    const segs = musicLoop(sec(313.73), sec(319.7))
    expect(segs).toHaveLength(2)
    expect(segs[1].duration).toBe(sec(319.7) - sec(313.73))
  })
})

describe('closeSmallGaps — lấp khe hở nhỏ trên track chính', () => {
  const vid = (dur: number): Asset => assetFromProbe('/x/v.mp4', 'video', { duration: dur, width: 1080, height: 1920, hasAudio: true, hasVideo: true })
  const img = (): Asset => assetFromProbe('/x/a.jpg', 'image', { width: 1080, height: 1080, hasAudio: false, hasVideo: true })

  it('kéo dài clip video trước nếu file nguồn còn đủ', () => {
    const a = vid(sec(20))
    const c1 = createVideoClip(a, 0, { sourceIn: sec(1), duration: sec(5) })
    const c2 = createVideoClip(a, sec(5.3), { sourceIn: sec(8), duration: sec(2) })
    const clips: Clip[] = [c1, c2]
    expect(closeSmallGaps(clips, () => sec(20))).toBe(1)
    expect(clipEnd(c1)).toBe(c2.start)
    expect(c2.start).toBe(sec(5.3))
  })

  it('clip trước hết nguồn → kéo clip sau lùi sớm (giữ khớp hình/tiếng)', () => {
    const a = vid(sec(6))
    const c1 = createVideoClip(a, 0, { sourceIn: sec(1), duration: sec(5) }) // hết nguồn ở 6s
    const c2 = createVideoClip(a, sec(5.3), { sourceIn: sec(2), duration: sec(2) })
    expect(closeSmallGaps([c1, c2], () => sec(6))).toBe(1)
    expect(c1.duration).toBe(sec(5))
    expect(c2.start).toBe(sec(5))
    expect((c2 as VideoClip).sourceIn).toBe(sec(1.7))
    expect(clipEnd(c2)).toBe(sec(7.3))
  })

  it('ảnh luôn kéo dài được; khe lớn (cố ý) giữ nguyên; khe ở đầu cũng lấp', () => {
    const i1 = createImageClip(img(), sec(0.2), { duration: sec(3) })
    const i2 = createImageClip(img(), sec(3.5), { duration: sec(3) })
    const i3 = createImageClip(img(), sec(10), { duration: sec(3) })
    expect(closeSmallGaps([i3, i1, i2], () => undefined)).toBe(2)
    expect(i1.start).toBe(0)
    expect(clipEnd(i1)).toBe(i2.start)
    expect(i3.start).toBe(sec(10))
  })

  it('không đủ nguồn cả hai phía → để nguyên, không làm lệch', () => {
    const a = vid(sec(5))
    const c1 = createVideoClip(a, 0, { sourceIn: 0, duration: sec(5) })
    const c2 = createVideoClip(a, sec(5.2), { sourceIn: 0, duration: sec(2) })
    expect(closeSmallGaps([c1, c2], () => sec(5))).toBe(0)
    expect(c2.start).toBe(sec(5.2))
  })
})

describe('pickWhisperModel — chọn model whisper.cpp đã tải', () => {
  it('ưu tiên large-v3-turbo, bỏ model VAD/kiểm thử', () => {
    expect(pickWhisperModel(['ggml-silero-v5.1.2.bin', 'ggml-base.bin', 'ggml-large-v3-turbo.bin', 'ggml-small.bin'])).toBe('ggml-large-v3-turbo.bin')
  })
  it('bản gốc trước bản lượng tử hoá cùng cỡ', () => {
    expect(pickWhisperModel(['ggml-medium-q5_0.bin', 'ggml-medium.bin'])).toBe('ggml-medium.bin')
  })
  it('không có model hợp lệ → null', () => {
    expect(pickWhisperModel(['for-tests-ggml-tiny.bin', 'readme.txt', 'ggml-vad.bin'])).toBeNull()
  })
})

describe('kịch bản Excel (.xlsx)', () => {
  // bảng không bắt đầu từ cột A; có tiêu đề "KỊCH BẢN 2", chuỗi dùng chung + chuỗi trực tiếp
  const shared =
    '<sst><si><t>STT</t></si><si><t>Lời thoại</t></si><si><t>Hình ảnh</t></si><si><t>Thời lượng</t></si>' +
    '<si><r><t>Chào cả </t></r><r><t>nhà &amp; bạn bè</t></r></si><si><t>Cận mặt host</t></si><si><t>KỊCH BẢN 2: Ngắn</t></si></sst>'
  const sheet =
    '<worksheet><sheetData>' +
    '<row r="2"><c r="B2" t="s"><v>0</v></c><c r="C2" t="s"><v>1</v></c><c r="D2" t="s"><v>2</v></c><c r="E2" t="s"><v>3</v></c></row>' +
    '<row r="3"><c r="B3"><v>1</v></c><c r="C3" t="s"><v>4</v></c><c r="D3" t="s"><v>5</v></c><c r="E3" t="inlineStr"><is><t>3s</t></is></c></row>' +
    '<row r="4"><c r="B4" s="1"/><c r="C4" t="inlineStr"><is><t>Giá chỉ 700k</t></is></c></row>' +
    '<row r="6"><c r="B6" t="s"><v>6</v></c></row>' +
    '<row r="7"><c r="B7" t="s"><v>0</v></c><c r="C7" t="s"><v>1</v></c></row>' +
    '<row r="8"><c r="B8"><v>1</v></c><c r="C8" t="inlineStr"><is><t>Xin chào</t></is></c></row>' +
    '</sheetData></worksheet>'

  it('bỏ cột trống, đọc chuỗi dùng chung (nhiều đoạn) và chuỗi trực tiếp', () => {
    const html = xlsxSheetsToHtml(shared, [sheet])
    expect(html.startsWith('<table><tr><td>STT</td><td>Lời thoại</td>')).toBe(true)
    expect(html).toContain('<td>Chào cả nhà &amp; bạn bè</td>')
    expect(html).not.toContain('<td></td><td>STT')
  })

  it('thành các kịch bản như bảng Word: mỗi hàng một phân cảnh, tách theo hàng tiêu đề', () => {
    const scripts = tablesToScripts(xlsxSheetsToHtml(shared, [sheet]))
    expect(scripts.map((s) => [s.title, s.scenes])).toEqual([
      ['Kịch bản 1', 2],
      ['KỊCH BẢN 2: Ngắn', 1],
    ])
    expect(scripts[0].text).toContain('# Cảnh 1 (3s)')
    expect(scripts[0].text).toContain('[GỢI Ý HÌNH: Cận mặt host]')
    expect(scripts[0].text).toContain('Chào cả nhà & bạn bè')
    expect(scripts[1].text).toContain('Xin chào')
  })
})

describe('localStamp — tên thư mục dự án theo giờ máy', () => {
  it('dùng giờ địa phương, đủ 12 chữ số', () => {
    expect(localStamp(new Date(2026, 11, 2, 9, 5))).toBe('202612020905')
  })
})
