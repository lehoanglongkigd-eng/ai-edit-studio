/**
 * Trình dựng với các trường EDL của Mẫu nhanh: cảnh dài cố định, quay chậm, SFX chốt hạ (riser kết đúng neo),
 * nhạc vào giữa bài / nối đoạn / mức theo đoạn, tắt phụ đề theo cảnh, tít bản tin.
 */
import { describe, expect, it } from 'vitest'
import type { Edl } from '@shared/brain/edl'
import type { Asset, AudioClip, TextClip, VideoClip } from '@shared/schema/project'
import { assetFromProbe } from '@shared/timeline/factory'
import { clipEnd } from '@shared/timeline/ops'
import { buildGraphic, graphicLabel } from '@shared/brain/graphics'
import { compileEdl } from '../src/main/brain/compile/compile'
import { makeWorld } from './helpers/brain-world'

const S = (us: number): number => us / 1e6

const sfxAsset = (id: string, sec: number): Asset =>
  assetFromProbe(`/sfx/${id}.m4a`, 'audio', { duration: Math.round(sec * 1e6), hasAudio: true, hasVideo: false }, { type: 'generated', provider: 'nsv-sfx' }, { tags: ['sfx'], name: `SFX · ${id}` })

/** EDL kiểu Mẫu nhanh dựng trên thế giới giả: hook (cảnh 1, B-roll) → thân 20s B-roll quay chậm → CTA 3s */
function templateEdl(): Edl {
  return {
    v: 1,
    by: 'template',
    template: { id: 'news', jobId: 'j1', variant: 1, seed: 7 },
    scriptHash: 'x',
    indexHash: 'world',
    aspect: '9:16',
    scenes: [
      {
        sceneId: 's1',
        status: 'ok',
        aroll: [],
        vo: [],
        lengthSec: 4,
        subtitles: false,
        broll: [{ id: 'h1', src: { mediaId: 'broll1', in: 1, out: 5 }, anchor: { at: 'scene', offset: 0 }, dur: 4, motion: 'push-in' }],
        graphics: [],
        fx: [{ kind: 'hit', anchor: { at: 'scene', offset: 0 }, gain: 1.2 }],
      },
      {
        sceneId: 's2',
        status: 'ok',
        aroll: [],
        vo: [],
        lengthSec: 20,
        broll: [
          { id: 'b1', src: { mediaId: 'broll2', in: 0, out: 6 }, anchor: { at: 'scene', offset: 0 }, dur: 8, motion: 'none', speed: 0.75 },
          { id: 'b2', src: { mediaId: 'broll1', in: 5, out: 9 }, anchor: { at: 'scene', offset: 8 }, dur: 6, motion: 'none', speed: 0.5 },
          { id: 'b3', src: { mediaId: 'broll2', in: 6, out: 12 }, anchor: { at: 'scene', offset: 14 }, dur: 6, motion: 'none' },
        ],
        graphics: [{ id: 't1', graphic: { kind: 'lowerthird', title: 'Hàng trăm người đổ ra đường', sub: 'Cập nhật 20:00' }, anchor: { at: 'scene', offset: 2 }, dur: 3, slot: 'top', fromScript: true }],
        fx: [],
      },
      {
        sceneId: 's3',
        status: 'ok',
        aroll: [],
        vo: [],
        lengthSec: 3,
        broll: [{ id: 'c1', src: { mediaId: 'broll1', in: 2, out: 5 }, anchor: { at: 'scene', offset: 0 }, dur: 3, motion: 'zoom-product' }],
        graphics: [{ id: 'cta', graphic: { kind: 'cta', text: 'Theo dõi ngay' }, anchor: { at: 'scene', offset: 0 }, slot: 'middle', fromScript: true }],
        fx: [
          { kind: 'riser', anchor: { at: 'scene', offset: 0 } },
          { kind: 'cine-hit', anchor: { at: 'scene', offset: 0 } },
        ],
      },
    ],
    subtitles: { on: true, mode: 'karaoke' },
    music: { mediaId: 'music', gain: 1, duck: true, in: 12.5, volume: 0.3, keys: [{ at: 0, gain: 0.5 }, { at: 4, gain: 1 }, { at: 24, gain: 1.3 }] },
    notes: [],
  }
}

describe('trình dựng — trường EDL của Mẫu nhanh', () => {
  it('cảnh dài đúng lengthSec (không bị kẹp 2–8s), tổng = 27s, track chính phủ kín', async () => {
    const w = await makeWorld()
    const r = compileEdl({ edl: templateEdl(), spec: w.spec, index: w.index, style: w.style, runId: 't', projectName: 'T' })
    expect(r.scenes.map((s) => S(s.end - s.start))).toEqual([4, 20, 3])
    const main = r.project.tracks.find((t) => t.role === 'main')!
    const clips = [...main.clips].sort((a, b) => a.start - b.start)
    expect(clips[0].start).toBe(0)
    for (let i = 1; i < clips.length; i++) expect(clips[i].start - clipEnd(clips[i - 1])).toBeLessThan(50_000)
    expect(S(clipEnd(clips[clips.length - 1]))).toBeCloseTo(27, 1)
  })

  it('B-roll quay chậm: speed đặt trên clip, không đọc quá cuối file nguồn', async () => {
    const w = await makeWorld()
    const r = compileEdl({ edl: templateEdl(), spec: w.spec, index: w.index, style: w.style, runId: 't', projectName: 'T' })
    const vids = r.project.tracks.flatMap((t) => t.clips).filter((c): c is VideoClip => c.type === 'video')
    const slow = vids.filter((c) => c.speed < 1)
    expect(slow.map((c) => c.speed).sort()).toEqual([0.5, 0.75])
    for (const c of vids) {
      const a = r.project.assets.find((x) => x.id === c.assetId)!
      expect(c.sourceIn + c.duration * c.speed).toBeLessThanOrEqual((a.meta.duration ?? 0) + 1000)
    }
  })

  it('SFX: hit đúng đầu video, riser KẾT THÚC đúng đầu CTA, cine-hit nện đúng đầu CTA, gain áp vào mức', async () => {
    const w = await makeWorld()
    const sfx = new Map([
      ['hit', sfxAsset('hit', 0.6)],
      ['riser', sfxAsset('riser', 2)],
      ['cine-hit', sfxAsset('cine-hit', 1.5)],
    ])
    const r = compileEdl({ edl: templateEdl(), spec: w.spec, index: w.index, style: w.style, runId: 't', projectName: 'T', sfx })
    const sfxTrack = r.project.tracks.find((t) => t.role === 'sfx')!
    const byName = (n: string): AudioClip => sfxTrack.clips.find((c) => c.type === 'audio' && c.assetId === sfx.get(n)!.id) as AudioClip
    expect(byName('hit').start).toBe(0)
    expect(byName('hit').volume).toBeCloseTo(0.84, 5)
    const ctaStart = r.scenes[2].start
    expect(clipEnd(byName('riser'))).toBe(ctaStart)
    expect(byName('cine-hit').start).toBe(ctaStart)
  })

  it('(0.17.1) tiếng ngân dài ở câu cuối hết đúng lúc hết hình, nhỏ dần: đuôi video không đen', async () => {
    const w = await makeWorld()
    const sfx = new Map([
      ['hit', sfxAsset('hit', 0.6)],
      ['riser', sfxAsset('riser', 2)],
      // chuông thật trong kho CapCut ngân tới sáu giây, câu chốt chỉ còn ba giây
      ['cine-hit', sfxAsset('cine-hit', 6)],
    ])
    const r = compileEdl({ edl: templateEdl(), spec: w.spec, index: w.index, style: w.style, runId: 't', projectName: 'T', sfx })
    const clips = r.project.tracks.find((t) => t.role === 'sfx')!.clips as AudioClip[]
    const bell = clips.find((c) => c.assetId === sfx.get('cine-hit')!.id)!
    expect(S(clipEnd(bell))).toBeCloseTo(27, 3)
    expect(bell.fadeOut).toBeGreaterThan(200_000)
    expect(S(Math.max(...r.project.tracks.flatMap((t) => t.clips.map(clipEnd))))).toBeCloseTo(27, 1)
    // tiếng nào vốn đã gọn trong video thì để nguyên
    expect(clips.find((c) => c.assetId === sfx.get('hit')!.id)).toMatchObject({ duration: 600_000, fadeOut: 0 })
  })

  it('nhạc: vào giữa bài (in), mức tuyệt đối + keyframe theo đoạn, kết đúng cuối video', async () => {
    const w = await makeWorld()
    const r = compileEdl({ edl: templateEdl(), spec: w.spec, index: w.index, style: w.style, runId: 't', projectName: 'T' })
    const mus = r.project.tracks.find((t) => t.role === 'music')!.clips as AudioClip[]
    expect(mus.length).toBe(1)
    expect(S(mus[0].sourceIn)).toBeCloseTo(12.5, 5)
    expect(S(clipEnd(mus[0]))).toBeCloseTo(27, 3)
    const kf = mus[0].keyframes!.volume!
    expect(kf[0]).toMatchObject({ t: 0, v: 0.15 })
    expect(kf.find((k) => k.t === 4_000_000)?.v).toBeCloseTo(0.3, 5)
    expect(kf[kf.length - 1].t).toBe(mus[0].duration)
    expect(kf[kf.length - 1].v).toBeCloseTo(0.39, 2)
  })

  it('nhạc nối đoạn (segments): phát nối tiếp đúng thứ tự, tổng = độ dài video', async () => {
    const w = await makeWorld()
    const e = templateEdl()
    e.music = { mediaId: 'music', gain: 1, duck: true, segments: [{ in: 8, out: 16 }, { in: 8, out: 16 }, { in: 8, out: 24 }] }
    const r = compileEdl({ edl: e, spec: w.spec, index: w.index, style: w.style, runId: 't', projectName: 'T' })
    const mus = (r.project.tracks.find((t) => t.role === 'music')!.clips as AudioClip[]).sort((a, b) => a.start - b.start)
    expect(mus.map((c) => [S(c.start), S(c.sourceIn)])).toEqual([
      [0, 8],
      [8, 8],
      [16, 8],
    ])
    expect(S(clipEnd(mus[2]))).toBeCloseTo(27, 3)
  })

  it('edl cũ (không in/segments) vẫn phát nhạc từ 0 như trước', async () => {
    const w = await makeWorld()
    const e = templateEdl()
    e.music = { mediaId: 'music', gain: 1, duck: true }
    const r = compileEdl({ edl: e, spec: w.spec, index: w.index, style: w.style, runId: 't', projectName: 'T' })
    const mus = r.project.tracks.find((t) => t.role === 'music')!.clips as AudioClip[]
    expect(mus[0].sourceIn).toBe(0)
    expect(mus[0].keyframes).toBeUndefined()
  })

  it('tắt phụ đề theo cảnh: lời trong cảnh subtitles=false không ra phụ đề', async () => {
    const w = await makeWorld()
    const e = JSON.parse(JSON.stringify(w.draft)) as Edl
    const on = compileEdl({ edl: e, spec: w.spec, index: w.index, style: w.style, runId: 't', projectName: 'T' })
    const subsIn = (r: typeof on, sceneId: string): number => r.project.tracks.flatMap((t) => t.clips).filter((c) => c.type === 'text' && (c as TextClip).kind === 'subtitle' && c.sceneId === sceneId).length
    expect(subsIn(on, 's1')).toBeGreaterThan(0)
    e.scenes[0].subtitles = false
    const off = compileEdl({ edl: e, spec: w.spec, index: w.index, style: w.style, runId: 't', projectName: 'T' })
    expect(subsIn(off, 's1')).toBe(0)
    expect(subsIn(off, 's2')).toBe(subsIn(on, 's2'))
  })

  it('tít bản tin: khối tiêu đề màu brand + dòng phụ, nằm gọn trong khung', () => {
    const clips = buildGraphic({ kind: 'lowerthird', title: 'Hàng trăm người đổ ra đường', sub: 'Cập nhật 20:00' }, { start: 0, duration: 3_000_000, aspect: '9:16', slot: 'top' })
    expect(clips.length).toBe(2)
    expect(clips[0].style.background?.color).toBe('#E11D2E')
    expect(clips[1].start).toBeGreaterThan(clips[0].start)
    for (const c of clips) {
      expect(c.transform.y).toBeGreaterThan(0.05)
      expect(c.transform.y).toBeLessThan(0.5)
    }
    expect(clips[0].transform.y).toBeLessThan(clips[1].transform.y)
    expect(graphicLabel({ kind: 'lowerthird', title: 'Tin nóng' })).toBe('Tít "Tin nóng"')
  })
})
