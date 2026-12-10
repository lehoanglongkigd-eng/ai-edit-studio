/**
 * 0.9.4 — LỌC SOURCE + đo hình nhanh (hàm thuần): lý do bỏ clip, cảnh quay trùng, danh sách người dùng chọn,
 * lấy mẫu khung khoá, vân tay hình, Mắt Thần đọc phụ đề cháy sẵn.
 */
import { describe, expect, it } from 'vitest'
import type { EyeFrame } from '@shared/eye'
import { dhashFrames, hamming, motionDecodePlan, parseMotionLines, resampleMotion, type MotionAnalysis } from '../src/main/media/analyze'
import type { Catalog } from '../src/main/templates/catalog'
import { clipNotes } from '../src/main/templates/directives'
import type { ClipInfo } from '../src/main/templates/grid'
import { assignClips, type GridSlot } from '../src/main/templates/grid'
import { clipEyeTimes, summarizeClipEye, type ClipEye } from '../src/main/templates/source-eye'
import { applySourceFilter, filterVerdicts, filterWarning, sceneDistance, type FilterItem } from '../src/main/templates/source-filter'

const motion = (o: Partial<MotionAnalysis> & { n?: number; y?: number; b?: number } = {}): MotionAnalysis => {
  const n = o.n ?? 20
  return {
    step: 0.5,
    duration: n * 0.5,
    motion: Array(n).fill(4),
    luma: Array(n).fill(o.y ?? 120),
    sat: Array(n).fill(30),
    cuts: o.cuts ?? [],
    blur: Array(n).fill(o.b ?? 5),
    mode: 'key',
    ...(o.hashes ? { hashes: o.hashes } : {}),
  }
}
const eye = (o: Partial<ClipEye> = {}): ClipEye => ({ v: 1, frames: 6, face: 0, people: 0, captions: 0, captionLines: 0, screen: 0, text: [], labels: [], ...o })
const item = (id: string, o: Partial<FilterItem> = {}): FilterItem => ({ id, path: `/src/${id}.mp4`, name: `${id}.mp4`, kind: 'video', durationSec: 10, motion: motion(), ...o })

describe('filterVerdicts — lý do bỏ clip', () => {
  it('giữ clip bình thường, bỏ clip hỏng rõ kèm lý do tiếng Việt', () => {
    const v = filterVerdicts([
      item('ok'),
      item('ngan', { durationSec: 0.8 }),
      item('toi', { motion: motion({ y: 18 }) }),
      item('chay', { motion: motion({ y: 245 }) }),
      item('nhoe', { motion: motion({ b: 8.2 }) }),
      item('hong', { ai: { unusable: true, subject: 'quay đất' } }),
      item('dung', { eye: eye({ captions: 0.8, captionLines: 9 }) }),
      item('cat', { durationSec: 30, motion: motion({ cuts: [2, 5, 8, 11, 14] }) }),
      item('mh', { eye: eye({ screen: 0.8 }) }),
      item('lac'),
    ], { offTopic: new Map([['lac', 'quay con mèo']]) })
    const by = Object.fromEntries(v.map((x) => [x.id, x]))
    expect(by.ok.keep).toBe(true)
    expect(by.ok.why).toBe('')
    expect(by.ngan).toMatchObject({ keep: false, code: 'short' })
    expect(by.ngan.why).toContain('0,8 giây')
    expect(by.toi).toMatchObject({ keep: false, code: 'dark' })
    expect(by.chay).toMatchObject({ keep: false, code: 'bright' })
    expect(by.nhoe).toMatchObject({ keep: false, code: 'blur' })
    expect(by.hong).toMatchObject({ keep: false, code: 'broken' })
    expect(by.hong.why).toContain('quay đất')
    expect(by.dung).toMatchObject({ keep: false, code: 'edited' })
    expect(by.cat).toMatchObject({ keep: false, code: 'edited' })
    expect(by.cat.why).toContain('5 điểm cắt')
    expect(by.mh).toMatchObject({ keep: false, code: 'screen' })
    expect(by.lac).toMatchObject({ keep: false, code: 'offtopic' })
    expect(by.lac.why).toContain('quay con mèo')
  })

  it('thận trọng: hơi tối / hơi nhoè vẫn giữ nhưng chấm chất lượng thấp hơn; bản phân tích cũ (không có mode) không bị phán sáng tối', () => {
    const [a, b, c] = filterVerdicts([item('a', { motion: motion({ y: 50 }) }), item('b', { motion: motion({ b: 6.9 }) }), item('c', { motion: { ...motion({ y: 520 }), mode: undefined } })])
    expect(a.keep).toBe(true)
    expect(a.quality).toBeLessThan(1)
    expect(b.keep).toBe(true)
    expect(b.quality).toBeLessThan(1)
    expect(c.keep).toBe(true)
    expect(c.quality).toBe(1)
  })

  it('cảnh quay trùng: giữ bản tốt hơn, clip dài máy đặt cố định / độ dài khác xa không tính', () => {
    const h = ['0f0f0f0f0f0f0f0f', 'ff00ff00ff00ff00', '00ff00ff00ff00ff', 'aaaaaaaaaaaaaaaa']
    const near = ['0f0f0f0f0f0f0f0e', 'ff00ff00ff00ff01', '00ff00ff00ff00ff', 'aaaaaaaaaaaaaaab']
    const v = filterVerdicts([
      item('t1', { durationSec: 8, motion: motion({ hashes: h }), best: 3 }),
      item('t2', { durationSec: 9, motion: motion({ hashes: near }), best: 5 }),
      item('dai1', { durationSec: 80, motion: motion({ hashes: h }) }),
      item('ngan2', { durationSec: 3, motion: motion({ hashes: near }) }),
    ])
    const by = Object.fromEntries(v.map((x) => [x.id, x]))
    expect(by.t2.keep).toBe(true)
    expect(by.t1).toMatchObject({ keep: false, code: 'dup' })
    expect(by.t1.why).toContain('t2.mp4')
    expect(by.dai1.keep).toBe(true)
    expect(by.ngan2.keep).toBe(true)
    expect(sceneDistance(motion({ hashes: h }), motion({ hashes: near }))).toBeLessThanOrEqual(1)
    expect(sceneDistance(motion({ hashes: h }), motion())).toBeNull()
  })

  it('logo TikTok (OCR đọc lệch) → vẫn giữ, kèm lưu ý', () => {
    const [v] = filterVerdicts([item('tt', { eye: eye({ text: ['(TrThkTok-', 'TMTokUI•'] }) })])
    expect(v.keep).toBe(true)
    expect(v.note).toContain('TikTok')
  })

  it('cảnh báo «Đã lọc bỏ N clip: tên — lý do»', () => {
    expect(filterWarning([])).toBe('')
    expect(filterWarning([{ name: 'a.mp4', why: 'tối quá' }, { name: 'b.mp4', why: '' }])).toBe('Đã lọc bỏ 2 clip: a.mp4 — tối quá; b.mp4 — bạn bỏ chọn.')
  })
})

const clip = (id: string, o: Partial<ClipInfo> = {}): ClipInfo => ({ id, name: `${id}.mp4`, kind: 'video', durationSec: 10, order: 0, highlights: [{ from: 1, to: 3, what: id, importance: 3, kind: 'action' }], path: `/src/${id}.mp4`, ...o })
const catalog = (clips: ClipInfo[], verdicts: Catalog['verdicts']): Catalog => ({
  folders: ['/src'],
  clips,
  media: clips.map((c) => ({ id: c.id, path: `/src/${c.id}.mp4`, name: c.name, kind: 'video', role: 'broll', roleWhy: '', codes: [] }) as unknown as Catalog['media'][number]),
  audio: [],
  ignored: [],
  topic: '',
  seen: 0,
  fresh: 0,
  timings: {},
  eyes: {},
  verdicts,
})
const keepV = (id: string): Catalog['verdicts'][number] => ({ id, path: `/src/${id}.mp4`, name: `${id}.mp4`, keep: true, why: '', quality: 1 })
const dropV = (id: string, why: string): Catalog['verdicts'][number] => ({ id, path: `/src/${id}.mp4`, name: `${id}.mp4`, keep: false, why, quality: 1 })

describe('applySourceFilter — áp cho một job (catalog dùng chung không bị sửa)', () => {
  const cat = catalog([clip('a'), clip('b'), clip('c', { unusable: true }), clip('d')], [keepV('a'), dropV('b', 'tối quá'), dropV('c', 'Claude thấy clip hỏng'), keepV('d')])

  it('không có danh sách → bỏ theo gợi ý + lạc đề, kèm cảnh báo; catalog gốc giữ nguyên', () => {
    const r = applySourceFilter(cat, { offTopic: new Map([['d', 'quay nhầm']]) })
    expect(r.cat.clips.map((c) => c.unusable)).toEqual([false, true, true, true])
    expect(r.cat.clips[1].filtered).toBe('tối quá')
    expect(r.warning).toBe('Đã lọc bỏ 3 clip: b.mp4 — tối quá; c.mp4 — Claude thấy clip hỏng; d.mp4 — lạc đề: quay nhầm.')
    expect(cat.clips[1].unusable).toBeUndefined()
    expect(cat.clips[3].filtered).toBeUndefined()
  })

  it('danh sách người dùng là quyết định cuối: clip gợi ý bỏ mà bật lại vẫn dùng; file không gợi ý mà bỏ chọn → «bạn bỏ chọn»', () => {
    const r = applySourceFilter(cat, { exclude: ['/src/a.mp4'], offTopic: new Map([['d', 'x']]) })
    expect(r.cat.clips.map((c) => c.unusable)).toEqual([true, false, false, false])
    expect(r.warning).toContain('a.mp4 — bạn bỏ chọn')
  })

  it('cảnh mở đầu người dùng chọn không bao giờ bị lọc; lọc hết → dùng lại toàn bộ và báo', () => {
    expect(applySourceFilter(cat, { keep: ['/src/b.mp4'] }).cat.clips[1].unusable).toBe(false)
    const all = applySourceFilter(cat, { exclude: ['/src/a.mp4', '/src/b.mp4', '/src/c.mp4', '/src/d.mp4'] })
    expect(all.cat.clips.every((c) => !c.unusable || c.id === 'c')).toBe(true)
    expect(all.warning).toContain('không còn clip nào')
  })

  it('điểm đã học gắn vào clip → chấm cảnh: clip hay bị bỏ ít được chọn hơn', () => {
    const prefs = new Map([
      ['/src/a.mp4', { s: -3, h: -2 }],
      ['/src/d.mp4', { s: 2, h: 2 }],
    ])
    const r = applySourceFilter(catalog([clip('a'), clip('d')], [keepV('a'), keepV('d')]), { prefs })
    expect(r.cat.clips[0]).toMatchObject({ pref: -3, hookPref: -2 })
    const slots: GridSlot[] = [{ section: 'hook', start: 0, dur: 2 } as GridSlot]
    const hooks = Array.from({ length: 12 }, (_, seed) => assignClips(slots, r.cat.clips, { seed, mood: 'news' as never }).assigned[0]?.clipId)
    expect(hooks.filter((x) => x === 'd').length).toBeGreaterThan(hooks.filter((x) => x === 'a').length)
  })
})

describe('đo hình nhanh (khung khoá) + vân tay hình', () => {
  it('cách giải mã: clip dài chỉ khung khoá; HEVC ≥1080p trên macOS giải mã phần cứng; H.264 không; lưới cần clip ≥ 24 giây', () => {
    expect(motionDecodePlan({ codec: 'hevc', width: 1728, height: 3072, durationSec: 103 }, 'darwin')).toEqual({ keyframes: true, hwaccel: 'videotoolbox', step: 0.5 })
    expect(motionDecodePlan({ codec: 'h264', width: 3840, height: 2160, durationSec: 87 }, 'darwin')).toEqual({ keyframes: true, step: 0.5 })
    expect(motionDecodePlan({ codec: 'hevc', width: 3840, height: 2160, durationSec: 8 }, 'darwin')).toEqual({ keyframes: false, hwaccel: 'videotoolbox', step: 0.25 })
    expect(motionDecodePlan({ codec: 'hevc', width: 3840, height: 2160, durationSec: 20 }, 'win32', true)).toEqual({ keyframes: false, step: 0.25 })
  })

  it('mẫu khung khoá ~1 giây → lưới đều 0,5 giây, nội suy, điểm cắt ≥ 14', () => {
    const out = [0, 1, 2, 3]
      .map((t, i) => [`frame:${i} pts:${t} pts_time:${t}`, `lavfi.blur=${5 + i}`, `lavfi.signalstats.YAVG=${100 + 10 * i}`, 'lavfi.signalstats.SATAVG=20', `lavfi.signalstats.YDIF=${i * 2}`, `lavfi.scd.score=${i === 2 ? 20 : 3}`].join('\n'))
      .join('\n')
    const s = parseMotionLines(out)
    expect(s).toHaveLength(4)
    expect(s[2]).toMatchObject({ t: 2, y: 120, d: 4, sc: 20, b: 7 })
    const m = resampleMotion(s, 0.5, 4)
    expect(m.motion).toHaveLength(8)
    expect(m.step).toBe(0.5)
    expect(m.luma[2]).toBe(113) // t = 1,25 → giữa 110 và 120
    expect(m.cuts).toEqual([2])
    expect(m.blur?.[0]).toBe(5.25)
    expect(m.mode).toBe('key')
  })

  it('dHash 9×8 → 64 bit; khung giống nhau khoảng cách 0', () => {
    const f = new Uint8Array(72).map((_, i) => (i * 37) % 251)
    const two = new Uint8Array(144)
    two.set(f, 0)
    two.set(f, 72)
    const [a, b] = dhashFrames(two)
    expect(a).toHaveLength(16)
    expect(hamming(a, b)).toBe(0)
    expect(hamming('00', 'ff')).toBe(8)
  })
})

describe('Mắt Thần cho lọc source', () => {
  const fr = (text: EyeFrame['text'], o: Partial<EyeFrame> = {}): EyeFrame => ({ faces: [], humans: [], text, labels: [], salient: [], ...o })
  it('phụ đề cháy sẵn: dòng chữ rộng, đổi theo thời gian; chữ bao bì nhỏ không tính', () => {
    const cap = summarizeClipEye({
      ok: true,
      frames: [
        fr([{ s: 'CHỈ 9K MỘT NỒI CHIÊN', box: [0.1, 0.75, 0.7, 0.03], conf: 0.5 }]),
        fr([{ s: 'XẢ HẾT KHO HÀNG MAGIC', box: [0.1, 0.78, 0.7, 0.03], conf: 0.5 }]),
        fr([{ s: 'TẶNG KÈM 0 ĐỒNG NHÉ', box: [0.2, 0.77, 0.6, 0.03], conf: 0.5 }]),
      ],
    })!
    expect(cap.captions).toBe(1)
    expect(cap.captionLines).toBe(3)
    const box = summarizeClipEye({ ok: true, frames: [fr([{ s: 'ELECTRIC', box: [0.5, 0.8, 0.17, 0.06], conf: 0.5 }]), fr([{ s: 'ELECTRI', box: [0.5, 0.8, 0.17, 0.06], conf: 0.5 }])] })!
    expect(box.captions).toBe(0)
    expect(box.text[0]).toMatch(/ELECTRI/)
    expect(summarizeClipEye({ ok: false })).toBeNull()
    expect(clipEyeTimes(100)).toHaveLength(6)
    expect(clipEyeTimes(2)).toHaveLength(3)
  })

  it('ghi chú clip cho Claude: chữ trên hình, hình tối, điều đã học', () => {
    expect(clipNotes({ onScreenText: ['MAGIC A-105'], quality: 0.6, pref: -1.5, hookPref: 1 })).toBe('chữ trên hình: MAGIC A-105; hình hơi tối / nhoè; người dùng hay BỎ clip này; người dùng thích làm cảnh mở đầu')
    expect(clipNotes({})).toBe('')
  })
})
