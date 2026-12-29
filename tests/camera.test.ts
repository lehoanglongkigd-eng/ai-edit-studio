/**
 * (0.18) Đo máy quay: rung, lia, đẩy. Dựng cảnh giả bằng một tấm hoạ tiết lớn rồi «quay» nó theo đường đi biết trước,
 * nên biết chắc đáp án: máy đứng yên, lia đều, đẩy vào, cầm rung, vật tự đi ngang khung, đổi cảnh.
 */
import { describe, expect, it } from 'vitest'
import { framesToRange, heuristicHighlights, windowIn } from '../src/main/ai/montage-plan'
import { parseFrameTimes, type MotionAnalysis } from '../src/main/media/analyze'
import { calmIn, cameraFrom, cameraNote, cameraRanges, cameraSpans, longestCalm, mergeCamera, spanName, steadiness, steadyOf, type CameraAnalysis } from '../src/main/media/camera'
import { assignClips, noReplay, type ClipInfo } from '../src/main/templates/grid'
import { filterVerdicts } from '../src/main/templates/source-filter'

const W = 54
const H = 96
const FPS = 30

/** Hoạ tiết mịn, cố định theo hạt: tổng vài lớp nhiễu mượt ở nhiều cỡ */
function texture(seed: number): (x: number, y: number) => number {
  const N = 64
  const layers = [5, 11, 23].map((size, l) => {
    let s = seed * 7919 + l * 104729 + 1
    const v = new Float64Array(N * N).map(() => {
      s = (s * 1103515245 + 12345) & 0x7fffffff
      return s / 0x7fffffff
    })
    return { size, v }
  })
  return (x, y) => {
    let out = 0
    for (const { size, v } of layers) {
      const u = x / size + 1000
      const w = y / size + 1000
      const i = Math.floor(u)
      const j = Math.floor(w)
      const ease = (t: number): number => t * t * (3 - 2 * t)
      const a = ease(u - i)
      const b = ease(w - j)
      const at = (p: number, q: number): number => v[(((q % N) + N) % N) * N + (((p % N) + N) % N)]
      out += (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b
    }
    return out / layers.length
  }
}

interface Pose {
  /** máy quay lệch sang phải / xuống dưới bao nhiêu điểm ảnh, phóng to mấy lần */
  x?: number
  y?: number
  zoom?: number
}

/** Quay `sec` giây: `pose(t)` = máy đang ở đâu · `over` = vật che lên hình (trả về mức xám, hoặc null) */
function film(sec: number, pose: (t: number) => Pose, o: { over?: (x: number, y: number, t: number) => number | null; seed?: (t: number) => number; fps?: number } = {}): { t: number; gray: Uint8Array }[] {
  const pics = new Map<number, (x: number, y: number) => number>()
  const pic = (s: number): ((x: number, y: number) => number) => pics.get(s) ?? (pics.set(s, texture(s)), pics.get(s)!)
  const fps = o.fps ?? FPS
  return Array.from({ length: Math.round(sec * fps) }, (_, i) => {
    const t = i / fps
    const p = pose(t)
    const f = pic(o.seed?.(t) ?? 1)
    const z = p.zoom ?? 1
    const gray = new Uint8Array(W * H)
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const v = o.over?.(x, y, t)
        gray[y * W + x] = v ?? Math.round(30 + 190 * f((x - W / 2) / z + (p.x ?? 0), (y - H / 2) / z + (p.y ?? 0)))
      }
    return { t, gray }
  })
}
const cam = (frames: { t: number; gray: Uint8Array }[], sec: number): CameraAnalysis => cameraFrom(frames, W, H, sec)!
const mid = (a: number[]): number => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)]
/** cầm tay rung: lắc 3–5 lần mỗi giây, `size` điểm ảnh */
const hand = (t: number, size: number): Pose => ({ x: size * Math.sin(2 * Math.PI * 4.1 * t), y: size * Math.cos(2 * Math.PI * 3.3 * t + 1) })

describe('đo máy quay từ khung hình', () => {
  it('máy đứng yên: không rung, cả clip là «giữ vững»', () => {
    const c = cam(film(3, () => ({})), 3)
    expect(Math.max(...c.shake)).toBeLessThan(0.5)
    expect(cameraSpans(c)).toEqual([{ from: 0, to: 3, kind: 'still' }])
    expect(longestCalm(c)).toBe(3)
  })

  it('lia đều sang phải 30% bề ngang mỗi giây: đo đúng tốc độ, đúng hướng, không tính là rung', () => {
    const c = cam(film(3, (t) => ({ x: 0.3 * W * t })), 3)
    expect(mid(c.panX)).toBeGreaterThan(27)
    expect(mid(c.panX)).toBeLessThan(33)
    expect(Math.abs(mid(c.panY))).toBeLessThan(2)
    expect(mid(c.shake)).toBeLessThan(1)
    expect(cameraSpans(c)).toMatchObject([{ kind: 'pan', way: 'right' }])
    expect(cameraSpans(cam(film(2, (t) => ({ y: -0.3 * W * t })), 2))).toMatchObject([{ kind: 'pan', way: 'up' }])
  })

  it('đẩy máy vào gần rồi lùi ra', () => {
    expect(cameraSpans(cam(film(2.5, (t) => ({ zoom: 1 + 0.2 * t })), 2.5))).toMatchObject([{ kind: 'push' }])
    expect(cameraSpans(cam(film(2.5, (t) => ({ zoom: 1.6 - 0.22 * t })), 2.5))).toMatchObject([{ kind: 'pull' }])
  })

  it('cầm tay lắc: thấy rung; lắc nhẹ thì vẫn cho qua', () => {
    // lắc ±1 điểm trên 54 = ±1,9% bề ngang
    const bad = cam(film(3, (t) => hand(t, 1)), 3)
    expect(mid(bad.shake)).toBeGreaterThan(8)
    expect(cameraSpans(bad)).toEqual([{ from: 0, to: 3, kind: 'shaky' }])
    expect(longestCalm(bad)).toBe(0)
    const ok = cam(film(3, (t) => hand(t, 0.1)), 3)
    expect(cameraSpans(ok)).toEqual([{ from: 0, to: 3, kind: 'still' }])
  })

  it('giật ở cuối clip lúc bấm dừng quay: chỉ khúc cuối là rung', () => {
    const c = cam(film(4, (t) => (t < 3.4 ? { x: 0.2 * W * t } : { x: 0.2 * W * 3.4 - 60 * (t - 3.4) ** 2, y: 90 * (t - 3.4) ** 2 })), 4)
    const s = cameraSpans(c)
    expect(s[0]).toMatchObject({ kind: 'pan', way: 'right', from: 0 })
    expect(s[s.length - 1].kind).toBe('shaky')
    expect(s[s.length - 1].from).toBeGreaterThan(2.9)
    expect(calmIn(c, 0.3, 2.8).shaky).toBe(0)
  })

  it('tay đặt vật vào khung mà máy đứng yên: KHÔNG phải rung', () => {
    const thing = texture(9)
    // vật to che hơn nửa khung, vào từ bên phải, vừa đi vừa khựng
    const at = (t: number): number => 60 - 45 * Math.min(1, Math.max(0, t - 0.8) / 0.7) + 3 * Math.sin(20 * t) * (t > 0.8 && t < 1.6 ? 1 : 0)
    const c = cam(film(3, () => ({}), { over: (x, y, t) => (x > at(t) && y > 25 ? Math.round(200 * thing((x - at(t)) * 1.7, y * 1.7)) : null) }), 3)
    expect(Math.max(...c.shake)).toBeLessThan(3)
    expect(cameraSpans(c).every((s) => s.kind !== 'shaky')).toBe(true)
  })

  it('đổi cảnh giữa clip không bị tính là giật; khung lặp lại (24 lên 30 hình/giây) cũng không', () => {
    const cut = cam(film(3, () => ({}), { seed: (t) => (t < 1.5 ? 1 : 2) }), 3)
    expect(Math.max(...cut.shake)).toBeLessThan(2)
    const slow = film(3, (t) => ({ x: 0.25 * W * t }), { fps: 24 })
    const doubled = Array.from({ length: 90 }, (_, i) => ({ t: i / 30, gray: slow[Math.min(slow.length - 1, Math.floor((i / 30) * 24))].gray }))
    expect(mid(cam(doubled, 3).shake)).toBeLessThan(3)
  })

  it('khung trơn một màu, hay quá ít khung: không bịa ra chuyển động', () => {
    const plain = Array.from({ length: 30 }, (_, i) => ({ t: i / 30, gray: new Uint8Array(W * H).fill(120 + (i % 2)) }))
    expect(Math.max(...cam(plain, 1).shake)).toBeLessThan(0.5)
    expect(cameraFrom(plain.slice(0, 2), W, H, 0.1)).toBeNull()
  })
})

/** đường đo dựng tay: mỗi đoạn [giây, rung, lia ngang, đẩy] */
const made = (parts: [number, number, number?, number?][]): CameraAnalysis => {
  const c: CameraAnalysis = { step: 0.1, shake: [], panX: [], panY: [], push: [] }
  for (const [sec, shake, pan = 0, push = 0] of parts)
    for (let i = 0; i < Math.round(sec * 10); i++) {
      c.shake.push(shake)
      c.panX.push(pan)
      c.panY.push(0)
      c.push.push(push)
    }
  return c
}
const motion = (sec: number, camera?: CameraAnalysis, bump?: (t: number) => number): MotionAnalysis => {
  const n = Math.round(sec / 0.25)
  return { step: 0.25, duration: sec, motion: Array.from({ length: n }, (_, i) => bump?.(i * 0.25) ?? 4), luma: Array(n).fill(120), sat: Array(n).fill(50), cuts: [], mode: 'full', ...(camera ? { camera } : {}) }
}

describe('đọc kết quả đo', () => {
  it('xem trước ở tấm Source: nói đúng clip rung chỗ nào, có cú lia nào, vì sao không dùng', () => {
    const say = (...parts: [number, number, number?, number?][]): string => steadyOf(made(parts)).say
    expect(say([4, 1])).toBe('Máy giữ vững cả clip.')
    expect(say([1, 12], [3, 1])).toBe('Rung ở đầu clip, app sẽ né.')
    expect(say([3, 1], [1, 12])).toBe('Rung ở cuối clip, app sẽ né.')
    expect(say([2, 1], [1, 12], [2, 1])).toBe('Rung ở giây 2,0 đến 3,0, app sẽ né.')
    expect(say([2, 1], [1, 12], [2, 1], [1, 12], [2, 1])).toBe('Rung 2 chỗ, app sẽ né.')
    expect(steadyOf(made([[5, 12]]))).toMatchObject({ bad: true, say: 'Rung cả clip, app sẽ không dùng.' })
    // clip một giây mà máy vững thì đừng đổ cho rung
    expect(steadyOf(made([[1, 1]]))).toMatchObject({ bad: true, say: 'Clip quá ngắn, app sẽ không dùng.' })
    const two = steadyOf(made([[2, 1, 20], [1, 12], [2, 1]]))
    expect(two.say).toMatch(/^Lia sang (trái|phải) êm\. Rung ở giây 2,0 đến 3,0, app sẽ né\.$/)
    expect(two.marks.map((m) => [m.kind, m.from, m.to])).toEqual([['move', 0, 2], ['shaky', 2, 3]])
    expect([two.dur, two.bad]).toEqual([5, false])
  })

  it('đang lia thì cho lắc nhiều hơn; lia nhanh tới nhoè hình thì không dùng', () => {
    const q = (shake: number, pan: number): number => steadiness(made([[0.1, shake, pan]]))[0]
    expect(q(1.5, 0)).toBe(1)
    expect(q(7, 0)).toBe(0)
    expect(q(4.2, 40)).toBeGreaterThan(q(4.2, 0))
    expect(q(1, 160)).toBe(0)
  })

  it('đoạn vụn nhập vào bên cạnh, lia chéo là một cú lia, cú giật ngắn vẫn giữ lại', () => {
    const c = made([[1, 1], [0.2, 1, 20], [1, 1], [0.3, 9], [1.5, 1, 25]])
    expect(cameraSpans(c).map((s) => [s.kind, s.from, s.to])).toEqual([['still', 0, 2.2], ['shaky', 2.2, 2.5], ['pan', 2.5, 4]])
    const across = made([[0.7, 1, 20], [0.7, 1, 0], [0.7, 1, 20]])
    for (let i = 7; i < 14; i++) across.panY[i] = 15
    expect(cameraSpans(across)).toEqual([{ from: 0, to: 2.1, kind: 'pan', way: 'right' }])
    expect(spanName({ kind: 'pan', way: 'down' })).toBe('lia xuống êm')
  })

  it('ghi chú cho Claude theo số khung của lưới hình', () => {
    const c = made([[0.6, 9], [2.3, 1, -25], [2.1, 1]])
    expect(cameraNote(c, 0.5, 10)).toBe('khung 1–2 rung, khung 3–6 lia sang trái êm, khung 7–10 máy giữ vững')
    expect(framesToRange(3, 6, 0.5, 5)).toEqual([0.75, 2.75])
  })

  it('clip dài: chọn vài đoạn đáng đo, ghép lại, chỗ chưa đo không kết luận', () => {
    const h = (from: number, to: number, importance: number) => ({ from, to, importance })
    expect(cameraRanges([h(10, 12, 5), h(11, 14, 4), h(60, 90, 3), h(30, 31, 1), h(40, 41, 2), h(50, 51, 2)], 100)).toEqual([[9.2, 14.8], [39.2, 41.8], [71, 79]])
    const long = mergeCamera([{ from: 10, cam: made([[1, 9], [2, 1]]) }], 30)!
    expect(long.shake).toHaveLength(300)
    expect(cameraSpans(long).map((s) => [s.kind, s.from, s.to])).toEqual([['shaky', 10, 11], ['still', 11, 13]])
    expect(calmIn(long, 0, 5).shaky).toBe(0)
    const item = (camera: CameraAnalysis) => ({ id: 'a', path: 'a', name: 'a', kind: 'video' as const, durationSec: 30, motion: motion(30, camera) })
    expect(filterVerdicts([item(long)])[0].keep).toBe(true)
    expect(mergeCamera([], 5)).toBeNull()
  })

  it('đọc giờ từng khung do FFmpeg ghi ra', () => {
    const text = '#software: Lavf61\n#tb 0: 1/600\n#media_type 0: video\n#codec_id 0: rawvideo\n#dimensions 0: 54x96\n#sar 0: 1/1\n0,          0,          0,       20,     5184, 0x1\n0,         20,         20,       20,     5184, 0x2\n0,         41,         41,       20,     5184, 0x3\n'
    const r = parseFrameTimes(text)!
    expect([r.w, r.h, ...r.times.map((t) => Math.round(t * 600))]).toEqual([54, 96, 0, 20, 41])
    expect(parseFrameTimes('không phải')).toBeNull()
  })
})

describe('chọn khúc theo máy quay', () => {
  it('né khúc rung dù ở đó hình đổi nhiều nhất', () => {
    const c = made([[2, 10], [4, 1]])
    // chỗ rung có chênh lệch khung hình cao gấp năm
    const m = motion(6, c, (t) => (t < 2 ? 20 : 4))
    const at = windowIn(m, 0, 6, 1.5, 6)
    expect(at).toBeGreaterThanOrEqual(2)
    expect(windowIn(motion(6, undefined, (t) => (t < 2 ? 20 : 4)), 0, 6, 1.5, 6)).toBeLessThan(1)
    expect(heuristicHighlights(m, 1)[0].from).toBeGreaterThan(1.5)
  })

  it('khoảnh khắc Claude chỉ dính chỗ giật: dời một chút cho êm nhưng vẫn ôm được khoảnh khắc', () => {
    const c = made([[2, 1], [0.5, 12], [3.5, 1]])
    const at = windowIn(motion(6, c), 2, 4, 1.5, 6)
    expect(at).toBeGreaterThanOrEqual(2.4)
    expect(at + 1.5).toBeLessThanOrEqual(4.6)
  })

  it('có cú lia êm thì chọn cú lia, và tránh hai đầu clip', () => {
    const c = made([[2.5, 1], [2.5, 1, 25], [2, 1]])
    const at = windowIn(motion(7, c), 0, 7, 2, 7)
    expect(at).toBeGreaterThanOrEqual(2.4)
    expect(at).toBeLessThanOrEqual(3.1)
    const flat = windowIn(motion(6, made([[6, 1]])), 0, 6, 1.5, 6)
    expect(flat).toBeGreaterThanOrEqual(0.2)
    expect(flat + 1.5).toBeLessThanOrEqual(5.8)
  })

  const clip = (id: string, order: number, camera: CameraAnalysis, highlights: ClipInfo['highlights']): ClipInfo => ({ id, name: `${id}.mp4`, kind: 'video', durationSec: camera.shake.length / 10, order, highlights, motion: motion(camera.shake.length / 10, camera) })
  const h = (from: number, to: number, importance = 3) => ({ from, to, what: 'x', importance, kind: 'action' })

  it('ghép cảnh: hai khoảnh khắc ngang nhau thì lấy cái không rung', () => {
    const clips = [clip('rung', 0, made([[6, 10]]), [h(1, 4)]), clip('em', 1, made([[6, 1]]), [h(1, 4)])]
    for (let seed = 1; seed < 12; seed++) {
      const r = assignClips([{ section: 'body', start: 0, dur: 2 }], clips, { seed, mood: 'happy' })
      expect(r.assigned[0].clipId).toBe('em')
    }
  })

  it('cảnh mở đầu Claude ước lượng rơi đúng chỗ giật thì dời; người dùng chọn thì giữ đúng giây', () => {
    const clips = [clip('a', 0, made([[1.5, 1], [0.6, 14], [3.9, 1]]), [h(1.5, 4)])]
    const go = (soft: boolean): number => assignClips([{ section: 'hook', start: 0, dur: 1.5 }], clips, { seed: 1, mood: 'happy', forceHook: { clipId: 'a', from: 1.5, soft } }).assigned[0].in
    expect(go(false)).toBe(1.5)
    expect(go(true)).toBeGreaterThanOrEqual(2)
  })

  it('đổi đoạn vì đã chiếu rồi: chỗ thay cũng phải êm', () => {
    const clips = [clip('a', 0, made([[2, 1], [2, 12], [3, 1]]), [])]
    const r = noReplay([{ section: 'body', start: 0, dur: 1.5, clipId: 'a', in: 0.2, out: 1.7, speed: 1, motion: 'none', key: 'a@0.2', what: 'a' }], clips, { shown: new Map([['a', [{ from: 0, to: 2 }]]]) })
    expect(r.repeats).toBe(0)
    expect(r.assigned[0].in).toBeGreaterThanOrEqual(3.9)
  })

  it('rung cả clip thì gợi ý bỏ, nói rõ lý do', () => {
    const item = (id: string, camera: CameraAnalysis) => ({ id, path: id, name: id, kind: 'video' as const, durationSec: camera.shake.length / 10, motion: motion(camera.shake.length / 10, camera) })
    const [bad, good] = filterVerdicts([item('rung', made([[0.8, 1], [3, 12], [0.7, 1]])), item('em', made([[1, 12], [2, 1]]))])
    expect(bad).toMatchObject({ keep: false, code: 'shaky', why: 'rung cả clip, không có nổi một giây êm' })
    expect(good.keep).toBe(true)
  })
})
