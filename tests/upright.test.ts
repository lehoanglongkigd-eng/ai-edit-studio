/**
 * 0.9 — clip quay nghiêng (máy quay ghi sai cờ xoay): Mắt Thần đo góc nghiêng mặt người → xoay clip thẳng trên timeline,
 * phóng vừa đủ phủ khung, căn theo mặt người. Số liệu thật lấy từ lần chạy thử: clip C5028 (đầu quay sang trái,
 * Apple Vision báo mặt nghiêng +97° / +97° / +107°), ảnh tự xoay: −90° (đầu sang phải), 180° (lộn ngược).
 */
import { describe, expect, it } from 'vitest'
import { summarizeEye, uprightFix, type EyeFrame } from '@shared/eye'
import type { Asset, Project, VideoClip } from '@shared/schema/project'
import { createProject, createTrack, createVideoClip } from '@shared/timeline/factory'
import { fixSidewaysClips, rotatePoint, uprightLayout } from '@shared/timeline/upright'
import { uprightProject } from '../src/main/media/upright'

const frame = (faces: number[][]): EyeFrame => ({ faces, humans: [], text: [], labels: [], salient: [] })
// C5028 thật (khung 360×640): giây 2 không thấy mặt, giây 6 / 8 / 10 mặt nghiêng ~+97…107°
const C5028 = [frame([]), frame([[0.164, 0.346, 0.294, 0.165, 0.783, 97.663]]), frame([[0.234, 0.341, 0.277, 0.156, 0.766, 96.702]]), frame([[0.279, 0.36, 0.185, 0.104, 0.603, 107.446]])]

describe('phát hiện clip quay nghiêng theo góc mặt người', () => {
  it('đầu sang trái (+90°) → xoay +90°; sang phải → −90°; lộn ngược → 180°', () => {
    expect(uprightFix(C5028)).toBe(90)
    const f = (roll: number): EyeFrame => frame([[0.4, 0.4, 0.11, 0.2, 0.88, roll]])
    expect(uprightFix([f(-90.088), f(-88), f(-95)])).toBe(-90)
    expect(uprightFix([f(179.9), f(-178), f(176)])).toBe(180)
  })

  it('clip đứng thẳng / nghiêng đầu thoáng qua / ít khung có mặt / Mắt Thần bản cũ (không có góc) → không xoay', () => {
    const f = (roll: number): EyeFrame => frame([[0.4, 0.3, 0.2, 0.11, 0.87, roll]])
    expect(uprightFix([f(0), f(2.9), f(-1)])).toBe(0)
    expect(uprightFix([f(0), f(95), f(1), f(-2)])).toBe(0) // 1/4 khung nghiêng
    expect(uprightFix([frame([]), f(95), frame([])])).toBe(0) // chỉ 1 khung có mặt
    expect(uprightFix([f(45), f(40)])).toBe(0) // nghiêng lưng chừng — không kết luận
    expect(uprightFix([frame([[0.4, 0.3, 0.2, 0.11, 0.87]]), frame([[0.4, 0.3, 0.2, 0.11, 0.87]])])).toBe(0)
    // mặt nhỏ li ti (poster phía xa) không tính
    expect(uprightFix([frame([[0.1, 0.1, 0.02, 0.02, 0.9, 90]]), frame([[0.1, 0.1, 0.02, 0.02, 0.9, 90]])])).toBe(0)
  })

  it('tóm tắt Mắt Thần ghi upright để các bước sau dùng', () => {
    expect(summarizeEye({ kind: 'video', native: { ok: true, frames: C5028 }, durationSec: 12 }).upright).toBe(90)
    expect(summarizeEye({ kind: 'video', native: { ok: true, frames: [frame([]), frame([])] }, durationSec: 12 }).upright).toBeUndefined()
  })
})

describe('xoay thẳng trên timeline', () => {
  it('đổi toạ độ điểm khi xoay', () => {
    expect(rotatePoint(0.2, 0.3, 90)).toEqual({ x: 0.7, y: 0.2 })
    expect(rotatePoint(0.2, 0.3, -90)).toEqual({ x: 0.3, y: 0.8 })
    expect(rotatePoint(0.2, 0.3, 180)).toEqual({ x: 0.8, y: 0.7 })
  })

  it('9:16, clip nghiêng 2160×3840: xoay +90°, phóng ~1,78× để phủ kín, mặt người về giữa ngang', () => {
    const tf = { x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1 }
    const face = [0.164, 0.346, 0.294, 0.165]
    const r = uprightLayout(2160, 3840, 1080, 1920, 'cover', tf, { angle: 90, faceBox: face })
    expect(r.transform.rotation).toBe(90)
    expect(r.transform.scale).toBeCloseTo(1920 / 1080, 3)
    // hình đã xoay: 3413×1920 → phủ kín khung 1080×1920
    const iw = 1920 * r.transform.scale
    const ih = 1080 * r.transform.scale
    expect(iw).toBeGreaterThanOrEqual(1080)
    expect(ih).toBeGreaterThanOrEqual(1919.9)
    // mặt người nằm giữa ngang khung
    const c = rotatePoint(face[0] + face[2] / 2, face[1] + face[3] / 2, 90)
    expect(r.transform.x * 1080 + (c.x - 0.5) * iw).toBeCloseTo(540, 0)
    // không lộ mép: tâm chỉ dời trong phần hình thừa
    expect(Math.abs(r.transform.x - 0.5) * 1080).toBeLessThanOrEqual((iw - 1080) / 2 + 0.5)
    expect(r.transform.y).toBe(0.5)
    // giữ độ zoom sẵn có (VD zoom 1,1 của nhịp dựng)
    expect(uprightLayout(2160, 3840, 1080, 1920, 'cover', { ...tf, scale: 1.1 }, { angle: 90 }).transform.scale).toBeCloseTo(1.1 * (1920 / 1080), 3)
  })

  it('16:9: clip nghiêng thu về vừa khít khung ngang; lộn ngược chỉ xoay 180°', () => {
    const tf = { x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1 }
    const r = uprightLayout(2160, 3840, 1920, 1080, 'cover', tf, { angle: -90 })
    expect(r.transform.rotation).toBe(-90)
    expect(r.transform.scale).toBeCloseTo(0.5625, 4)
    const flip = uprightLayout(1920, 1080, 1920, 1080, 'cover', tf, { angle: 180 })
    expect(flip.transform).toMatchObject({ rotation: 180, scale: 1, x: 0.5, y: 0.5 })
  })

  const asset = (id: string, path: string, origin: Asset['origin']['type'] = 'local'): Asset => ({
    id,
    kind: 'video',
    path,
    name: path.split('/').pop()!,
    meta: { duration: 12_000_000, width: 2160, height: 3840, hasAudio: true, hasVideo: true },
    origin: { type: origin },
    tags: [],
  })
  const project = (): { p: Project; clips: VideoClip[] } => {
    const p = createProject({ aspectRatio: '9:16' })
    const side = asset('a1', '/src/C5028.MP4')
    const ok = asset('a2', '/src/C5008.MP4')
    const ai = asset('a3', 'generated/seedance_x.mp4', 'generated')
    p.assets.push(side, ok, ai)
    const tr = createTrack('video', 'main')
    const c1 = createVideoClip(side, 0, { fit: 'cover' })
    const c2 = createVideoClip(side, 2_000_000, { fit: 'cover', keyframes: { scale: [{ t: 0, v: 1 }, { t: 1_000_000, v: 1.2 }] } })
    const c3 = createVideoClip(ok, 4_000_000, { fit: 'cover' })
    const c4 = createVideoClip(side, 6_000_000, { fit: 'cover' })
    c4.transform = { ...c4.transform, rotation: 90 } // người dùng đã tự xoay → giữ nguyên
    const c5 = createVideoClip(ai, 8_000_000, { fit: 'cover' })
    tr.clips.push(c1, c2, c3, c4, c5)
    p.tracks = [tr]
    return { p, clips: [c1, c2, c3, c4, c5] }
  }

  it('sửa mọi clip của file nghiêng (cả keyframe zoom); bỏ clip đã xoay tay và file khác', () => {
    const { p, clips } = project()
    const names = fixSidewaysClips(p, new Map([['/src/C5028.MP4', { angle: 90 as const }]]))
    expect(names).toEqual(['C5028.MP4'])
    const [c1, c2, c3, c4] = clips
    expect(c1.transform.rotation).toBe(90)
    expect(c1.transform.scale).toBeCloseTo(1.7778, 3)
    expect(c2.keyframes!.scale!.map((k) => k.v)).toEqual([1.7778, 2.1333])
    expect(c3.transform.rotation).toBe(0)
    expect(c4.transform).toMatchObject({ rotation: 90, scale: 1 })
    // chạy lại lần nữa (dựng lại / mở lại) không xoay chồng
    fixSidewaysClips(p, new Map([['/src/C5028.MP4', { angle: 90 as const }]]))
    expect(c1.transform.rotation).toBe(90)
    expect(c1.transform.scale).toBeCloseTo(1.7778, 3)
  })

  it('cả dự án: chỉ kiểm file thật đang dùng (bỏ footage AI), đường dẫn tương đối theo thư mục dự án', async () => {
    const { p, clips } = project()
    const asked: string[] = []
    const names = await uprightProject(
      p,
      async (path) => {
        asked.push(path)
        return path.endsWith('C5028.MP4') ? { angle: 90, faceBox: [0.164, 0.346, 0.294, 0.165] } : { angle: 0 }
      },
      '/proj',
    )
    expect(names).toEqual(['C5028.MP4'])
    expect(asked.sort()).toEqual(['/src/C5008.MP4', '/src/C5028.MP4'])
    expect(clips[0].transform.rotation).toBe(90)
    expect(clips[0].transform.x).toBeLessThan(0.5) // dời để mặt người (lệch phải sau khi xoay) về giữa
    // lỗi khi kiểm một file → bỏ qua file đó, không hỏng cả lần dựng
    const again = project()
    expect(await uprightProject(again.p, async () => Promise.reject(new Error('vision lỗi')))).toEqual([])
  })
})
