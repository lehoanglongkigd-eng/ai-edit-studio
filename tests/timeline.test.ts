import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { ProjectSchema, validateProjectIntegrity, type Asset, type AudioClip, type Project } from '@shared/schema/project'
import { EditingStyleSchema } from '@shared/schema/style'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
import { analyzeProject, learnStyle, statsFromCutTimes } from '@shared/styles/learn'
import { sec } from '@shared/time'
import { assetFromProbe, createAudioClip, createProject, createTextClip, createTrack } from '@shared/timeline/factory'
import {
  clipEnd,
  deleteClips,
  findClip,
  insertMedia,
  moveClip,
  projectDuration,
  replaceClipMedia,
  setAspectRatio,
  splitClip,
  trimClip,
} from '@shared/timeline/ops'
import { buildTimeMap, fitMusicToDuration, retimeVoiceClip } from '@shared/timeline/reflow'
import { spanStateAt, visualSpans } from '@shared/timeline/render-model'

const video = (name: string, durSec: number): Asset =>
  assetFromProbe(`/media/${name}.mp4`, 'video', { duration: sec(durSec), width: 1920, height: 1080, fps: 30, hasAudio: true, hasVideo: true })
const image = (name: string): Asset => assetFromProbe(`/media/${name}.jpg`, 'image', { width: 1600, height: 900, hasAudio: false, hasVideo: true })
const audio = (name: string, durSec: number): Asset =>
  assetFromProbe(`/media/${name}.mp3`, 'audio', { duration: sec(durSec), hasAudio: true, hasVideo: false })

function mainClips(p: Project) {
  return p.tracks.find((t) => t.role === 'main')!.clips
}

describe('Timeline ops', () => {
  it('thêm media, tách clip giữ đúng điểm nguồn', () => {
    const p = createProject()
    const c = insertMedia(p, video('bien', 10), 0)
    const rightId = splitClip(p, c.id, sec(4))!
    const left = findClip(p, c.id)!.clip
    const right = findClip(p, rightId)!.clip
    expect(left.duration).toBe(sec(4))
    expect(right.start).toBe(sec(4))
    expect(right.duration).toBe(sec(6))
    expect(right.type === 'video' && right.sourceIn).toBe(sec(4))
    expect(validateProjectIntegrity(p).errors).toEqual([])
  })

  it('cắt đầu/cuối bị giới hạn bởi độ dài nguồn và clip lân cận', () => {
    const p = createProject()
    const a = insertMedia(p, video('a', 5), 0)
    const b = insertMedia(p, video('b', 5), sec(5))
    expect(mainClips(p)).toHaveLength(2)
    trimClip(p, a.id, 'end', sec(20))
    expect(findClip(p, a.id)!.clip.duration).toBe(sec(5))
    trimClip(p, b.id, 'start', sec(1))
    expect(findClip(p, b.id)!.clip.start).toBe(sec(5))
    trimClip(p, b.id, 'start', sec(6))
    const cb = findClip(p, b.id)!.clip
    expect(cb.start).toBe(sec(6))
    expect(cb.type === 'video' && cb.sourceIn).toBe(sec(1))
  })

  it('kéo clip vào chỗ đã có clip → tự tạo track lớp phủ (như CapCut)', () => {
    const p = createProject()
    const a = insertMedia(p, video('a', 5), 0)
    const b = insertMedia(p, image('b'), sec(5))
    moveClip(p, b.id, sec(1))
    const ref = findClip(p, b.id)!
    expect(ref.track.role).toBe('overlay')
    expect(findClip(p, a.id)!.track.role).toBe('main')
  })

  it('nam châm: xoá clip giữa → các clip sau dồn lại', () => {
    const p = createProject()
    const a = insertMedia(p, video('a', 3), 0)
    const b = insertMedia(p, video('b', 4), sec(3))
    const c = insertMedia(p, video('c', 5), sec(7))
    deleteClips(p, [b.id], { magnet: true })
    expect(findClip(p, c.id)!.clip.start).toBe(sec(3))
    expect(projectDuration(p)).toBe(sec(8))
    moveClip(p, c.id, 0, undefined, { magnet: true })
    expect(mainClips(p).map((x) => x.id)).toEqual([c.id, a.id])
  })

  it('thay media giữ nguyên vị trí/thời lượng, đổi ảnh → video', () => {
    const p = createProject()
    const img = insertMedia(p, image('cho'), 0)
    replaceClipMedia(p, img.id, video('thay', 2))
    const c = findClip(p, img.id)!.clip
    expect(c.type).toBe('video')
    expect(c.duration).toBe(sec(3))
    expect(validateProjectIntegrity(p).errors).toEqual([])
  })

  it('0.9.3 thay thế clip: chọn đoạn trong file mới (kẹp cho đủ dài) + giữ / bỏ hiệu ứng gốc', () => {
    const p = createProject()
    const c0 = insertMedia(p, video('goc', 4), 0)
    if (c0.type !== 'video') throw new Error('cần clip video')
    c0.duration = sec(3)
    c0.color = { brightness: 0.2, contrast: 1, saturation: 1 }
    c0.transitionIn = { type: 'fade', duration: sec(0.3) }
    // giữ hiệu ứng, chọn đoạn từ giây 5 của file 10 s
    replaceClipMedia(p, c0.id, video('moi', 10), { sourceIn: sec(5), keepEffects: true })
    let c = findClip(p, c0.id)!.clip
    expect(c.type === 'video' && c.sourceIn).toBe(sec(5))
    expect(c.duration).toBe(sec(3))
    expect(c.type === 'video' && c.transitionIn?.type).toBe('fade')
    // điểm vào quá xa → kẹp để còn đủ 3 s
    replaceClipMedia(p, c0.id, video('moi2', 10), { sourceIn: sec(9), keepEffects: true })
    c = findClip(p, c0.id)!.clip
    expect(c.type === 'video' && c.sourceIn).toBe(sec(7))
    // bỏ hiệu ứng gốc → khung mặc định, không chuyển cảnh, không màu
    replaceClipMedia(p, c0.id, video('moi3', 10), { sourceIn: 0, keepEffects: false })
    c = findClip(p, c0.id)!.clip
    expect(c.type === 'video' && c.transitionIn).toBeUndefined()
    expect(c.type === 'video' && c.color).toBeUndefined()
    expect(c.type === 'video' && c.transform.scale).toBe(1)
    expect(validateProjectIntegrity(p).errors).toEqual([])
  })

  it('đổi 16:9 → 9:16 đặt lại phụ đề theo vùng an toàn', () => {
    const p = createProject({ aspectRatio: '16:9' })
    const sub = createTrack('text', 'subtitle')
    p.tracks.push(sub)
    const t = createTextClip('Xin chào', 0, { kind: 'subtitle', aspectRatio: '16:9' })
    sub.clips.push(t)
    setAspectRatio(p, '9:16')
    expect(p.settings.width).toBe(1080)
    expect(p.settings.height).toBe(1920)
    expect(t.transform.y).toBeCloseTo(0.7)
  })
})

describe('Chuyển cảnh dùng chung preview/export', () => {
  it('fade: clip trước được kéo dài làm nền, clip sau mờ dần vào', () => {
    const p = createProject()
    const a = insertMedia(p, image('a'), 0)
    const b = insertMedia(p, image('b'), sec(3))
    const bc = findClip(p, b.id)!.clip
    if (bc.type === 'image') bc.transitionIn = { type: 'fade', duration: sec(1) }
    const spans = visualSpans(p)
    const sa = spans.find((s) => s.clip.id === a.id)!
    expect(sa.showEnd).toBe(sec(4))
    const sb = spans.find((s) => s.clip.id === b.id)!
    expect(spanStateAt(sb, sec(3.5), 1920, 1080)!.alpha).toBeCloseTo(0.5)
  })
})

describe('Reflow theo voice', () => {
  it('time map tuyến tính từng đoạn', () => {
    const m = buildTimeMap([0, 10, 20], [0, 15, 25])
    expect(m(5)).toBe(8)
    expect(m(10)).toBe(15)
    expect(m(30)).toBe(35)
  })

  it('đổi voice dài hơn 2s → phân cảnh giãn, phần sau dời, nhạc phủ lại', () => {
    const p = createProject()
    const vo = createTrack('audio', 'voice')
    const sub = createTrack('text', 'subtitle')
    const music = createTrack('audio', 'music')
    p.tracks.push(sub, vo, music)
    const v1 = audio('vo1', 4)
    const v1b = audio('vo1b', 6)
    const v2 = audio('vo2', 5)
    const m = audio('nhac', 60)
    p.assets.push(v1, v1b, v2, m)
    p.scenes = [
      { id: 's1', index: 0, narration: 'Một', keywords: [], directives: [], start: 0, duration: sec(4.5), timingSource: 'voice-file' },
      { id: 's2', index: 1, narration: 'Hai', keywords: [], directives: [], start: sec(4.5), duration: sec(5.5), timingSource: 'voice-file' },
    ]
    const c1 = createAudioClip(v1, 0, { sceneId: 's1', voice: { text: 'Một', source: 'file', autoReflow: true } })
    const c2 = createAudioClip(v2, sec(4.5), { sceneId: 's2' })
    vo.clips.push(c1, c2)
    const shot1 = insertMedia(p, image('s1'), 0)
    findClip(p, shot1.id)!.clip.duration = sec(4.5)
    findClip(p, shot1.id)!.clip.sceneId = 's1'
    const shot2 = insertMedia(p, image('s2'), sec(4.5))
    findClip(p, shot2.id)!.clip.duration = sec(5.5)
    const t1 = createTextClip('Một', 0, { kind: 'subtitle', sceneId: 's1' })
    t1.duration = sec(4)
    sub.clips.push(t1)
    music.clips.push(createAudioClip(m, 0, { duration: sec(10) }))

    const delta = retimeVoiceClip(p, c1.id, { assetId: v1b.id, duration: sec(6) }, { reflow: true })
    expect(delta).toBe(sec(2))
    expect(p.scenes[0].duration).toBe(sec(6.5))
    expect(p.scenes[1].start).toBe(sec(6.5))
    expect(findClip(p, c2.id)!.clip.start).toBe(sec(6.5))
    expect(findClip(p, shot1.id)!.clip.duration).toBe(sec(6.5))
    expect(findClip(p, shot2.id)!.clip.start).toBe(sec(6.5))
    expect(t1.duration).toBeGreaterThan(sec(5.7))
    const mClip = music.clips[0] as AudioClip
    expect(clipEnd(mClip)).toBe(sec(12))
  })

  it('nhạc ngắn hơn video → tự lặp lại cho đủ', () => {
    const p = createProject()
    const music = createTrack('audio', 'music')
    p.tracks.push(music)
    const m = audio('loop', 4)
    p.assets.push(m)
    music.clips.push(createAudioClip(m, 0))
    const longImg = insertMedia(p, image('x'), 0)
    findClip(p, longImg.id)!.clip.duration = sec(10)
    fitMusicToDuration(p)
    expect(music.clips.length).toBe(3)
    expect(clipEnd(music.clips[2])).toBe(sec(10))
  })
})

describe('Kiểu edit học dần', () => {
  it('built-in hợp lệ theo schema', () => {
    for (const s of BUILTIN_STYLES) expect(() => EditingStyleSchema.parse(s)).not.toThrow()
  })

  it('học nhịp cắt từ video tham chiếu', () => {
    const obs = statsFromCutTimes([1.5, 3, 4.5, 6], 7.5)
    expect(obs.avgShotSec).toBeCloseTo(1.5)
    const { style, changes } = learnStyle(BUILTIN_STYLES[0], obs, 'reference-video', 'ref.mp4')
    expect(style.pacing.avgShotSec).toBeLessThan(BUILTIN_STYLES[0].pacing.avgShotSec)
    expect(style.version).toBe(2)
    expect(changes.length).toBeGreaterThan(0)
    expect(style.learning.history).toHaveLength(1)
  })

  it('đo đặc trưng dự án đã chỉnh', () => {
    const p = createProject()
    for (let i = 0; i < 4; i++) insertMedia(p, image(`i${i}`), sec(3 * i))
    const obs = analyzeProject(p)
    expect(obs.shotCount).toBe(4)
    expect(obs.avgShotSec).toBeCloseTo(3)
  })
})

describe('Schema', () => {
  it('xuất được JSON Schema & dự án mẫu hợp lệ', () => {
    const p = createProject({ aspectRatio: '9:16' })
    insertMedia(p, video('x', 3), 0)
    expect(() => ProjectSchema.parse(JSON.parse(JSON.stringify(p)))).not.toThrow()
    const js = z.toJSONSchema(ProjectSchema, { io: 'input' }) as { properties?: Record<string, unknown> }
    expect(js.properties).toHaveProperty('tracks')
  })
})

describe('Phụ đề theo voice', () => {
  it('sửa lời thoại → tạo lại phụ đề trong khoảng voice, giữ kiểu chữ cũ', async () => {
    const { rebuildSceneSubtitles } = await import('@shared/timeline/subtitle-ops')
    const p = createProject()
    const vo = createTrack('audio', 'voice')
    const sub = createTrack('text', 'subtitle')
    p.tracks.push(sub, vo)
    const a = audio('v', 6)
    p.assets.push(a)
    p.scenes = [{ id: 's1', index: 0, narration: 'Cũ', keywords: [], directives: [], start: 0, duration: sec(7), timingSource: 'tts' }]
    vo.clips.push(createAudioClip(a, sec(0.5), { sceneId: 's1', voice: { text: 'Cũ', source: 'tts', autoReflow: true } }))
    const old = createTextClip('Cũ', sec(0.5), { kind: 'subtitle', sceneId: 's1' })
    old.style.color = '#ffcc00'
    sub.clips.push(old)
    const n = rebuildSceneSubtitles(p, 's1', 'Câu thứ nhất khá dài để chia dòng. Câu thứ hai cũng vậy, có dấu phẩy ở giữa.')
    expect(n).toBeGreaterThanOrEqual(2)
    expect(sub.clips.every((c) => c.type === 'text' && c.style.color === '#ffcc00')).toBe(true)
    expect(sub.clips[0].start).toBe(sec(0.5))
    expect(clipEnd(sub.clips[sub.clips.length - 1])).toBeLessThanOrEqual(sec(6.5))
    expect(p.scenes[0].narration).toContain('Câu thứ nhất')
  })
})
