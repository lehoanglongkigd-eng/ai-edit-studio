/**
 * Trình dựng tất định + QA + bộ não offline trên thế giới giả (không cần file thật).
 */
import { describe, expect, it } from 'vitest'
import type { Edl } from '@shared/brain/edl'
import type { TextClip, VisualClip } from '@shared/schema/project'
import { clipEnd } from '@shared/timeline/ops'
import { brollMaxSec, mentionWord, offlineEdl, pickTakes, referencePace } from '../src/main/brain/heuristic/offline-brain'
import { findShots } from '../src/main/brain/index/shot-search'
import { fileNameCodes, isCameraName } from '@shared/brain/codes'
import { makeWorld } from './helpers/brain-world'

const clone = (e: Edl): Edl => JSON.parse(JSON.stringify(e)) as Edl
const sec = (us: number): number => us / 1e6

describe('bộ não offline + trình dựng', () => {
  it('bản nháp offline dựng sạch: không khoảng trống, cảnh chưa quay dựng bằng VIDEO B-roll, có lớp màu', async () => {
    const w = await makeWorld()
    expect(w.draft.scenes.map((s) => s.status)).toEqual(['ok', 'ok', 'not_shot'])
    const s3 = w.draft.scenes[2]
    expect(s3.fillSec).toBeGreaterThanOrEqual(3)
    expect(s3.fillSec).toBeLessThanOrEqual(6)
    expect(s3.broll.length).toBeGreaterThan(0)
    for (const b of s3.broll) expect(w.index.media.find((m) => m.id === b.src.mediaId)?.kind).toBe('video')
    const qa = w.check(w.draft)
    expect(qa.filter((q) => q.severity === 'block')).toEqual([])
    expect(qa.filter((q) => q.code === 'text-overlap' || q.code === 'text-over-face')).toEqual([])
    const r = w.compile(w.draft)
    const main = r.project.tracks.find((t) => t.type === 'video')!
    const clips = [...main.clips].sort((a, b) => a.start - b.start)
    for (let i = 1; i < clips.length; i++) expect(clips[i].start - clipEnd(clips[i - 1])).toBeLessThan(50_000)
    // không lấy lời slate "Cảnh một lần một"
    const a1 = r.aroll.find((a) => a.sceneId === 's1')!
    expect(a1.item.src.in).toBeGreaterThan(1.5)
    // lớp màu toàn bài (look của kiểu edit / bộ não chọn)
    const graded = w.compile({ ...w.draft, grade: { look: 'warm', amount: 0.5, autoBalance: false, matchRef: false } })
    expect(graded.project.tracks.some((t) => t.clips.some((c) => c.type === 'effect' && (c as { effect?: string }).effect === 'grade'))).toBe(true)
  })

  it('không bao giờ dùng ảnh tĩnh có người, B-roll không che mặt host 2 giây đầu', async () => {
    const w = await makeWorld()
    const e = clone(w.draft)
    e.scenes[0].broll.push({ id: 's1.bx', src: { mediaId: 'imgPerson', in: 0, out: 0 }, anchor: { at: 'line', lineId: 's1.l1', word: 6 }, dur: 1.5, motion: 'kenburns' })
    e.scenes[0].broll.push({ id: 's1.by', src: { mediaId: 'broll2', in: 0.2, out: 2.2 }, anchor: { at: 'scene', offset: 0 }, dur: 1.6, motion: 'none' })
    const r = w.compile(e)
    expect(r.problems.some((p) => p.code === 'person-still')).toBe(true)
    const visuals = r.project.tracks.flatMap((t) => t.clips).filter((c): c is VisualClip => c.type === 'video' || c.type === 'image')
    expect(visuals.some((c) => c.assetId && r.project.assets.find((a) => a.id === c.assetId)?.name === 'host-still.jpg')).toBe(false)
    const overlay = r.project.tracks.filter((t) => t.type === 'video')[1]
    for (const c of overlay?.clips ?? []) expect(sec(c.start)).toBeGreaterThanOrEqual(1.99)
  })

  it('nhiều giá cùng một câu → hiện lần lượt theo lúc host nói, giá mới thay giá cũ', async () => {
    const w = await makeWorld()
    const e = clone(w.draft)
    // dồn cả 2 giá vào câu s2.l1 (như kịch bản có 3 món trong một câu)
    const g = e.scenes[1].graphics
    for (const x of g) x.anchor = { at: 'line', lineId: 's2.l1', word: 0 }
    g[1].anchor = { at: 'line', lineId: 's2.l1', word: 4 }
    const r = w.compile(e)
    const prices = r.project.tracks
      .filter((t) => t.type === 'text')
      .flatMap((t) => t.clips as TextClip[])
      .filter((c) => c.kind !== 'subtitle' && /900K|1\.4TR|1\.400K|1TR4/i.test(c.text))
    expect(prices.length).toBeGreaterThanOrEqual(2)
    const sorted = prices.sort((a, b) => a.start - b.start)
    expect(clipEnd(sorted[0])).toBeLessThanOrEqual(sorted[sorted.length - 1].start + 1000)
    expect(w.check(e).filter((q) => q.code === 'text-overlap')).toEqual([])
  })

  it('QA bắt A-roll dính slate và in/out vượt file', async () => {
    const w = await makeWorld()
    const e = clone(w.draft)
    e.scenes[0].aroll[0].src = { mediaId: 'hostA', in: 0, out: 6.5 }
    e.scenes[1].aroll[0].src.out = 40
    const qa = w.check(e)
    expect(qa.some((q) => q.code === 'slate-in-aroll' && q.severity === 'block')).toBe(true)
    expect(qa.some((q) => q.code === 'src-range')).toBe(true)
  })
})

describe('chọn lần quay & B-roll', () => {
  it('học nhịp clip mẫu: mẫu cắt nhanh → B-roll phủ lên host ngắn theo', async () => {
    const w = await makeWorld()
    const base = Math.max(0, ...w.draft.scenes.flatMap((s) => s.broll.filter((x) => x.anchor.at === 'line').map((x) => x.dur)))
    expect(base).toBeGreaterThan(1.5)
    const shots = Array.from({ length: 12 }, (_, i) => ({ id: `ref#${i}`, in: i * 0.9, out: (i + 1) * 0.9, type: 'other' as const, summary: '', codes: [], quality: { score: 0.7 }, usable: [[i * 0.9, (i + 1) * 0.9]] as [number, number][], faceBand: null, people: false, source: 'heuristic' as const }))
    const index = { ...w.index, media: [...w.index.media, { id: 'ref', path: '/w/mau.mp4', name: 'mau.mp4', kind: 'video' as const, role: 'reference' as const, durationSec: 10.8, hasAudio: true, codes: [], shots }] }
    const pace = referencePace(index)
    expect(pace).toMatchObject({ name: 'mau.mp4', shots: 12, medianShotSec: 0.9 })
    expect(brollMaxSec(pace)).toBeCloseTo(1.35, 2)
    const fast = offlineEdl({ spec: w.spec, index, takes: w.takes, style: w.style, aspect: '9:16', hasReference: true })
    const lens = fast.scenes.flatMap((s) => s.broll.filter((x) => x.anchor.at === 'line').map((x) => x.dur))
    expect(lens.length).toBeGreaterThan(0)
    expect(Math.max(...lens)).toBeLessThanOrEqual(1.35)
    expect(fast.grade?.matchRef).toBe(true)
  })

  it('cả cảnh lấy MỘT file, nối tiếp lần nói của câu trước', async () => {
    const w = await makeWorld()
    const s2 = w.spec.scenes[1]
    const picks = pickTakes(s2.lines, w.takes, new Set())
    const ps = s2.lines.map((l) => picks.get(l.id)!)
    expect(new Set(ps.map((p) => p.mediaId)).size).toBe(1)
    expect(ps[1].in).toBeGreaterThanOrEqual(ps[0].out - 0.35)
  })

  it('video B-roll xếp trên ảnh; ảnh nhỏ phải phóng to bị loại; tên file máy quay không phải mã SP', async () => {
    const w = await makeWorld()
    const hits = findShots(w.index, { types: ['product-closeup', 'hands-demo', 'lifestyle'], images: true, canvas: { w: 1080, h: 1920 } })
    expect(hits[0].media.kind).toBe('video')
    const small = hits.find((h) => h.media.id === 'imgSmall')
    const big = hits.find((h) => h.media.id === 'imgBig')
    expect(small && big && small.score < big.score).toBe(true)
    expect(hits.some((h) => h.media.id === 'imgPerson')).toBe(false)
    expect(isCameraName('C5022')).toBe(true)
    expect(isCameraName('DSC_0012')).toBe(true)
    expect(isCameraName('A004_can-nap')).toBe(false)
    expect(fileNameCodes('C5022.MP4')).toEqual([])
    expect(fileNameCodes('A004_can-nap.mp4')).toEqual(['A-004'])
  })

  it('tìm từ host nói tới giá trong lời nghe được', () => {
    const heard = 'Hãy làm sữa hạt chỉ tầm 900k, nồi chiên không dầu chỉ tầm 1 triệu tư, bếp hồng ngoài chỉ tầm 700k'.split(' ')
    const st = (v: number) => ({ kind: 'price' as const, raw: '', newPrice: v })
    expect(mentionWord(st(900000), heard)).toBe(6)
    expect(mentionWord(st(1400000), heard)).toBeGreaterThan(10)
    expect(mentionWord(st(700000), heard)).toBe(heard.length - 1)
  })
})
