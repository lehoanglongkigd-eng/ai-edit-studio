import { describe, expect, it } from 'vitest'
import { validateProjectIntegrity, type Asset, type Project } from '@shared/schema/project'
import { sec } from '@shared/time'
import { assetFromProbe, createProject, createTextClip } from '@shared/timeline/factory'
import { moveClipToNewTrack, moveClipsBy, separateRows, withLinkage } from '@shared/timeline/linkage'
import { deleteClips, findClip, insertMedia, moveClip, placeClip, trimClip } from '@shared/timeline/ops'

const video = (name: string, durSec: number): Asset =>
  assetFromProbe(`/media/${name}.mp4`, 'video', { duration: sec(durSec), width: 1080, height: 1920, fps: 30, hasAudio: true, hasVideo: true })

/** A(0–4) B(4–8) C(8–12) trên track chính + chữ «tB» ở giữa B, phụ đề ở B, box suốt video */
function setup(): { p: Project; ids: Record<string, string> } {
  const p = createProject()
  const a = insertMedia(p, video('a', 4), 0)
  const b = insertMedia(p, video('b', 4), sec(4))
  const c = insertMedia(p, video('c', 4), sec(8))
  const tB = createTextClip('Chữ của B', sec(5), { duration: sec(2) })
  const sub = createTextClip('phụ đề', sec(5), { kind: 'subtitle', duration: sec(1) })
  const box = createTextClip('BOX SUỐT VIDEO', 0, { duration: sec(12) })
  placeClip(p, tB)
  placeClip(p, sub)
  placeClip(p, box)
  return { p, ids: { a: a.id, b: b.id, c: c.id, tB: tB.id, sub: sub.id, box: box.id } }
}
const at = (p: Project, id: string): number => findClip(p, id)!.clip.start

describe('Liên kết kiểu CapCut', () => {
  it('kéo clip chính (nam châm) → chữ dính đi theo; phụ đề và box suốt video đứng yên', () => {
    const { p, ids } = setup()
    // kéo B ra sau C: thứ tự mới A C B → B bắt đầu ở 8s
    withLinkage(p, true, () => moveClip(p, ids.b, sec(11), undefined, { magnet: true }), [ids.b])
    expect(at(p, ids.b)).toBe(sec(8))
    expect(at(p, ids.tB)).toBe(sec(9))
    expect(at(p, ids.sub)).toBe(sec(5))
    expect(at(p, ids.box)).toBe(0)
    expect(validateProjectIntegrity(p).errors).toEqual([])
  })

  it('tắt liên kết → chữ giữ nguyên chỗ', () => {
    const { p, ids } = setup()
    withLinkage(p, false, () => moveClip(p, ids.b, sec(11), undefined, { magnet: true }), [ids.b])
    expect(at(p, ids.tB)).toBe(sec(5))
  })

  it('cắt đầu clip A (dồn) → chữ của B dời theo B; xoá B → chữ của B giữ chỗ', () => {
    const { p, ids } = setup()
    withLinkage(p, true, () => trimClip(p, ids.a, 'end', sec(3), { magnet: true }))
    expect(at(p, ids.b)).toBe(sec(3))
    expect(at(p, ids.tB)).toBe(sec(4))
    withLinkage(p, true, () => deleteClips(p, [ids.b], { magnet: true }))
    expect(findClip(p, ids.b)).toBeNull()
    expect(at(p, ids.tB)).toBe(sec(4))
  })

  it('chữ dời mà vướng chữ khác cùng hàng → sang hàng khác, không mất clip', () => {
    const { p, ids } = setup()
    const tC = createTextClip('Chữ của C', sec(9), { duration: sec(2) })
    placeClip(p, tC, findClip(p, ids.tB)!.track.id)
    expect(findClip(p, tC.id)!.track.id).toBe(findClip(p, ids.tB)!.track.id)
    // đổi chỗ B ↔ C: chữ B sang 9s đúng chỗ chữ C đang đứng (chữ C cũng dời về 5s)
    withLinkage(p, true, () => moveClip(p, ids.b, sec(11), undefined, { magnet: true }), [ids.b])
    expect(at(p, ids.tB)).toBe(sec(9))
    expect(at(p, tC.id)).toBe(sec(5))
    expect(validateProjectIntegrity(p).errors).toEqual([])
  })
})

describe('Kéo nhiều clip, hàng mới, tách hàng', () => {
  it('dời cả nhóm chữ giữ khoảng cách; không kéo quá 0', () => {
    const { p, ids } = setup()
    const t2 = createTextClip('Chữ 2', sec(10), { duration: sec(1) })
    placeClip(p, t2)
    moveClipsBy(p, [ids.tB, t2.id], sec(1))
    expect(at(p, ids.tB)).toBe(sec(6))
    expect(at(p, t2.id)).toBe(sec(11))
    moveClipsBy(p, [ids.tB, t2.id], -sec(100))
    expect(at(p, ids.tB)).toBe(0)
    expect(at(p, t2.id)).toBe(sec(5))
    expect(validateProjectIntegrity(p).errors).toEqual([])
  })

  it('thả vào hàng mới → track chữ mới; tách hàng → mỗi chữ một hàng', () => {
    const { p, ids } = setup()
    const oldTrack = findClip(p, ids.tB)!.track.id
    moveClipToNewTrack(p, ids.tB, sec(6))
    const ref = findClip(p, ids.tB)!
    expect(ref.track.clips).toHaveLength(1)
    expect(ref.clip.start).toBe(sec(6))
    expect(ref.track.id).not.toBe(oldTrack)
    expect(ref.track.type).toBe('text')
    const t2 = createTextClip('Chữ 2', sec(10), { duration: sec(1) })
    placeClip(p, t2, ref.track.id)
    expect(separateRows(p, [t2.id])).toBe(1)
    expect(findClip(p, t2.id)!.track.id).not.toBe(findClip(p, ids.tB)!.track.id)
    expect(validateProjectIntegrity(p).errors).toEqual([])
  })
})
