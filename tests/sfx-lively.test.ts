/**
 * (0.9.3) Rải SFX tự động cho sinh động: tiếng hợp kiểu chuyển cảnh, xoay vòng nhiều tiếng, pop khi chữ hiện,
 * Sôi động có riser + nện ở cao trào, không chồng tiếng, bấm lại không đặt trùng.
 */
import { describe, expect, it } from 'vitest'
import type { Asset, Project } from '@shared/schema/project'
import { planLivelySfx, sfxDef } from '@shared/sfx'
import { sec } from '@shared/time'
import { assetFromProbe, createAudioClip, createProject, createTextClip, createTrack, createVideoClip } from '@shared/timeline/factory'
import { ensureTrack, placeClip } from '@shared/timeline/ops'

const vid = (name: string): Asset => assetFromProbe(`/m/${name}.mp4`, 'video', { duration: sec(30), width: 1080, height: 1920, fps: 30, hasAudio: false, hasVideo: true })

function world(): Project {
  const p = createProject({ aspectRatio: '9:16' })
  const main = p.tracks.find((t) => t.role === 'main') ?? (() => {
    const t = createTrack('video', 'main')
    p.tracks.push(t)
    return t
  })()
  // 8 shot × 2 s = 16 s; shot 3 có chuyển cảnh zoom, shot 5 glitch
  for (let i = 0; i < 8; i++) {
    const a = vid(`s${i}`)
    p.assets.push(a)
    const c = createVideoClip(a, sec(i * 2), { duration: sec(2) })
    if (i === 3) c.transitionIn = { type: 'zoom-in', duration: sec(0.3) }
    if (i === 5) c.transitionIn = { type: 'glitch', duration: sec(0.3) }
    main.clips.push(c)
  }
  const tt = createTrack('text', 'title')
  tt.clips.push(createTextClip('TÍT', sec(0.1), { kind: 'title' }), createTextClip('chú thích', sec(5), { kind: 'caption' }), createTextClip('phụ đề', sec(7), { kind: 'subtitle' }))
  p.tracks.push(tt)
  return p
}

describe('rải SFX tự động', () => {
  it('Vừa: mọi điểm cắt có tiếng, zoom → zoom vèo, glitch → glitch; chữ hiện có pop; không tính phụ đề', () => {
    const cues = planLivelySfx(world(), 'normal')
    const cut = (s: number) => cues.find((c) => c.anchor === sec(s))
    expect(cut(6)?.id).toBe('zoom')
    expect(cut(10)?.id).toBe('glitch')
    expect(cues.filter((c) => c.why === 'chuyển cảnh')).toHaveLength(7)
    // nhiều tiếng chuyển cảnh khác nhau, không chỉ whoosh
    expect(new Set(cues.filter((c) => c.why === 'chuyển cảnh').map((c) => c.id)).size).toBeGreaterThanOrEqual(4)
    expect(cues.some((c) => c.anchor === sec(5) && c.why === 'chữ hiện')).toBe(true)
    expect(cues.some((c) => c.anchor === sec(7) && c.why === 'chữ hiện')).toBe(false)
    // whoosh đặt sớm nửa tiếng → giữa tiếng trùng điểm cắt
    const w = cues.find((c) => c.id === 'whoosh')!
    expect(w.anchor - w.at).toBe(Math.round((sfxDef('whoosh')!.dur * 1e6) / 2))
    // các mốc cách nhau ≥ 0,3 s
    const anchors = [...new Set(cues.map((c) => c.anchor))].sort((a, b) => a - b)
    for (let i = 1; i < anchors.length; i++) expect(anchors[i] - anchors[i - 1]).toBeGreaterThanOrEqual(300_000)
  })

  it('Nhẹ ít hơn Vừa; Sôi động thêm riser + nện ở cao trào và to hơn', () => {
    const p = world()
    const light = planLivelySfx(p, 'light')
    const normal = planLivelySfx(p, 'normal')
    const lively = planLivelySfx(p, 'lively')
    expect(light.length).toBeLessThan(normal.length)
    const riser = lively.find((c) => c.id === 'riser-short')!
    expect(riser).toBeDefined()
    expect(riser.at + Math.round(sfxDef('riser-short')!.dur * 1e6)).toBe(riser.anchor)
    expect(lively.some((c) => c.id === 'hit' && c.anchor === riser.anchor)).toBe(true)
    const vol = (l: typeof normal) => l.find((c) => c.anchor === sec(2))!.volume
    expect(vol(lively)).toBeGreaterThan(vol(normal))
  })

  it('bấm lại sau khi đã đặt → không đặt trùng', () => {
    const p = world()
    const first = planLivelySfx(p, 'lively')
    const sfxAsset = assetFromProbe('/sfx/x.wav', 'audio', { duration: sec(0.7), hasAudio: true, hasVideo: false })
    p.assets.push(sfxAsset)
    const track = ensureTrack(p, 'audio', 'sfx')
    for (const c of first) {
      const len = Math.round((sfxDef(c.id)?.dur ?? 0.7) * 1e6)
      placeClip(p, createAudioClip(sfxAsset, c.at, { duration: len }), track.id)
    }
    expect(planLivelySfx(p, 'lively')).toEqual([])
  })
})
