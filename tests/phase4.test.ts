/**
 * Kiểm thử 0.4.3: màu (bộ lọc), chuyển động sticker, sticker (tên file/kích thước/vị trí), thư viện & bộ nhận diện,
 * Claude đạo diễn (applyDirection), copy style từ video mẫu, đánh giá bản quyền nhạc.
 */
import { existsSync } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { applyLook, COLOR_LOOKS, isNeutralColor } from '@shared/color'
import { BrandKitSchema, brandFontCss, brandTextStyle, ClipTemplateSchema, type BrandKit } from '@shared/library'
import { motionAt, popAt, POP_IN_US } from '@shared/motion'
import { assessRights, MUSIC_SOURCES } from '@shared/music'
import { AssetSchema, type Scene } from '@shared/schema/project'
import { EditingStyleSchema } from '@shared/schema/style'
import { stickerById, stickerFileName, stickerKey, stickerPlacement, stickerSize, STICKERS } from '@shared/stickers'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
import { sec } from '@shared/time'
import { assetFromProbe, createImageClip, createTextClip, createTrack, createVideoClip } from '@shared/timeline/factory'
import { buildCopiedStyle, colorStatsFromRgb, copyStyleFromVideo, guessLook, sampleTimes, type CopyStyleAnalysis } from '../src/main/ai/copystyle'
import { applyDirection } from '../src/main/ai/direction'
import type { ScenePlan } from '../src/main/ai/planner'
import { resolveFfmpeg, runFfmpegCapture, type FfmpegBins } from '../src/main/media/ffmpeg'

const root = join(tmpdir(), `aies-p4-${Date.now()}`)
afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('màu: bộ lọc có sẵn', () => {
  it('"Gốc" là trung tính, cường độ co giãn tuyến tính', () => {
    expect(isNeutralColor(applyLook(COLOR_LOOKS.find((l) => l.id === 'none')!, 1))).toBe(true)
    const warm = COLOR_LOOKS.find((l) => l.id === 'warm')!
    expect(applyLook(warm, 1).temperature).toBeCloseTo(0.5, 3)
    expect(applyLook(warm, 0.5).temperature).toBeCloseTo(0.25, 3)
    expect(isNeutralColor(applyLook(warm, 0))).toBe(true)
  })
})

describe('chuyển động sticker', () => {
  it('none = đứng yên; pop phóng từ nhỏ về đúng cỡ', () => {
    const m = motionAt('none', 1.3)
    expect([m.dx, m.dy, m.scaleMul, m.rot]).toEqual([0, 0, 1, 0])
    expect(popAt(0).scaleMul).toBeLessThan(1)
    expect(popAt(POP_IN_US).scaleMul).toBeCloseTo(1, 2)
    expect(popAt(POP_IN_US * 3).alpha).toBe(1)
  })
})

describe('sticker', () => {
  it('tên file ổn định, an toàn và khác nhau theo công thức', () => {
    const a = stickerKey(STICKERS[0])
    const b = stickerKey(STICKERS[1])
    expect(stickerFileName(a)).toBe(stickerFileName(a))
    expect(stickerFileName(a)).not.toBe(stickerFileName(b))
    expect(stickerFileName(a)).toMatch(/^[\w-]+-[0-9a-f]{8}\.png$/)
  })
  it('kích thước theo tỉ lệ và vị trí mặc định theo loại', () => {
    const s = stickerSize({ aspect: 2 }, 720)
    expect(s.width / s.height).toBeCloseTo(2, 1)
    for (const r of STICKERS) {
      const p = stickerPlacement(r)
      expect(p.widthFrac).toBeGreaterThan(0.05)
      expect(p.widthFrac).toBeLessThanOrEqual(0.62)
      expect(p.x).toBeGreaterThanOrEqual(0)
      expect(p.x).toBeLessThanOrEqual(1)
    }
  })
})

const KIT: BrandKit = {
  id: 'brand-test',
  name: 'Thử',
  primary: '#CC293D',
  secondary: '#06974C',
  textOnPrimary: '#FFFFFF',
  colors: [{ name: 'Đỏ', hex: '#CC293D' }],
  heading: { name: 'SVN-Gilroy', fallbackId: 'montserrat' },
  body: { name: 'SF Display', fallbackId: 'inter' },
  logos: [],
  rules: ['Logo đặt góc trên bên phải'],
}

describe('thư viện & bộ nhận diện', () => {
  it('schema bộ nhận diện và template', () => {
    expect(BrandKitSchema.safeParse(KIT).success).toBe(true)
    expect(BrandKitSchema.safeParse({ ...KIT, primary: 'red' }).success).toBe(false)
    expect(ClipTemplateSchema.safeParse({ id: 't', name: 'T', duration: sec(2), items: [] }).success).toBe(true)
  })
  it('kiểu chữ theo thương hiệu: phông riêng trước, nền màu chính, chữ trên nền', () => {
    expect(brandFontCss(KIT.heading, 'Montserrat, sans-serif')).toBe('"SVN-Gilroy", Montserrat, sans-serif')
    const base = BUILTIN_STYLES[0].text.titles.style
    const st = brandTextStyle({ ...base, background: { color: '#000000', padding: 10, radius: 4 }, highlight: { color: '#FFFF00' } }, KIT, 'heading')
    expect(st.fontFamily.startsWith('"SVN-Gilroy"')).toBe(true)
    expect(st.background?.color).toBe('#CC293D')
    expect(st.color).toBe('#FFFFFF')
    expect(st.highlight?.color).toBe('#CC293D')
  })
})

describe('Claude đạo diễn: applyDirection', () => {
  it('đặt chuyển cảnh, màu, sticker theo cảnh và lời kêu gọi cuối video', async () => {
    const projectDir = join(root, 'direct')
    await mkdir(projectDir, { recursive: true })
    const scenes = [0, 1].map(
      (i): Scene => ({ id: `sc${i}`, index: i, narration: `Cảnh ${i}`, keywords: [], directives: [], start: sec(i * 4), duration: sec(4), timingSource: 'estimated' }),
    )
    const asset = assetFromProbe(join(projectDir, 'a.mp4'), 'video', { duration: sec(10), width: 1080, height: 1920, hasAudio: false, hasVideo: true })
    const main = createTrack('video', 'main')
    main.clips.push(createVideoClip(asset, 0, { duration: sec(4), sceneId: 'sc0' }), createVideoClip(asset, sec(4), { duration: sec(4), sceneId: 'sc1' }))
    const overlay = createTrack('video', 'overlay')
    const titleTrack = createTrack('text', 'title')
    const plan = {
      musicMood: 'vui',
      colorLook: 'warm',
      cta: 'Mua ngay!',
      scenes: [
        { index: 0, transition: 'none', sticker: 'none', colorLook: 'warm' },
        { index: 1, transition: 'zoom-in', sticker: STICKERS[0].id, colorLook: 'food' },
      ],
    } as unknown as ScenePlan
    const assets = [asset]
    const r = await applyDirection({ plan, direct: true, brand: null, scenes, projectDir, relPath: (p) => p, W: 1080, H: 1920, ar: '9:16', total: sec(8), runId: 'run', main, overlay, titleTrack, assets })
    expect(main.clips[1].type === 'video' && main.clips[1].transitionIn?.type).toBe('zoom-in')
    expect(main.clips.every((c) => c.type === 'video' && c.color && !isNeutralColor(c.color))).toBe(true)
    const stickerTrack = r.tracks.find((t) => t.role === 'sticker')!
    expect(stickerTrack.clips).toHaveLength(1)
    expect(stickerTrack.clips[0].sceneId).toBe('sc1')
    const st = assets.find((a) => a.origin.provider === 'sticker')!
    expect(st.path.endsWith(stickerFileName(stickerKey(stickerById(STICKERS[0].id)!)))).toBe(true)
    expect(JSON.parse(st.origin.prompt!).id).toBe(STICKERS[0].id)
    const cta = r.tracks.find((t) => t.name === 'Kêu gọi')!
    expect(cta.clips[0].type === 'text' && cta.clips[0].text).toBe('Mua ngay!')
    expect(cta.clips[0].start).toBe(sec(5))
  })

  it('không đạo diễn: không đổi chuyển cảnh, không sticker', async () => {
    const asset = assetFromProbe('/x/a.png', 'image', { width: 100, height: 100, hasAudio: false, hasVideo: true })
    const main = createTrack('video', 'main')
    main.clips.push(createImageClip(asset, 0, { duration: sec(3), sceneId: 's' }))
    const r = await applyDirection({
      plan: null,
      direct: false,
      brand: null,
      scenes: [],
      projectDir: root,
      relPath: (p) => p,
      W: 1920,
      H: 1080,
      ar: '16:9',
      total: sec(3),
      runId: 'r',
      main,
      overlay: createTrack('video', 'overlay'),
      titleTrack: createTrack('text', 'title'),
      assets: [asset],
    })
    expect(r.tracks).toHaveLength(0)
    expect(createTextClip('x', 0, { kind: 'title' }).kind).toBe('title')
  })
})

const ANALYSIS: CopyStyleAnalysis = {
  summary: 'Video bán hàng nhịp nhanh, phụ đề vàng viền đen',
  subtitles: { present: true, position: 'middle', fontId: 'montserrat', color: '#ffe600', strokeColor: '#000000', strokeWidth: 8, uppercase: true, size: 'large', wordHighlight: true, highlightColor: '#ff2d55', animation: 'pop' },
  titles: { present: true, position: 'top', fontId: 'anton', color: '#FFFFFF', strokeWidth: 0, boxColor: '#E11D2E', uppercase: true, size: 'huge', wordHighlight: false, animation: 'slide-up' },
  stickers: 'many',
  stickerNotes: 'emoji lửa, mũi tên đỏ',
  transitions: ['zoom-in', 'whip-left', 'none'],
  colorLook: 'punch',
  overlays: [{ effect: 'grain', intensity: 0.3 }],
  zoomMotion: true,
  music: 'beat-driven',
  energy: 'fast',
  rules: ['Mở đầu bằng cận cảnh sản phẩm kèm chữ lớn', 'Mỗi câu thoại 1 cảnh'],
}

describe('copy style từ video mẫu', () => {
  it('đo màu & đoán bộ lọc', () => {
    const gray = new Uint8Array(48 * 48 * 3).fill(128)
    const g = colorStatsFromRgb(gray)
    expect(g.saturation).toBe(0)
    expect(guessLook(g)).toBe('bw')
    const warm = new Uint8Array(48 * 48 * 3)
    for (let i = 0; i < warm.length; i += 3) [warm[i], warm[i + 1], warm[i + 2]] = [220, 150, 90]
    expect(colorStatsFromRgb(warm).warmth).toBeGreaterThan(0.3)
    expect(['warm', 'food']).toContain(guessLook(colorStatsFromRgb(warm)))
  })

  it('chọn mốc khung hình: giữa shot + sau điểm cắt, tăng dần', () => {
    const ts = sampleTimes([2, 4, 6, 8], 10)
    expect(ts.length).toBeLessThanOrEqual(12)
    expect(ts.filter((t) => t.kind === 'shot')).toHaveLength(5)
    expect(ts.filter((t) => t.kind === 'cut')).toHaveLength(4)
    for (let i = 1; i < ts.length; i++) expect(ts[i].t).toBeGreaterThanOrEqual(ts[i - 1].t)
  })

  it('ghép phân tích của Claude thành kiểu edit hợp lệ', () => {
    const { style, changes } = buildCopiedStyle(BUILTIN_STYLES[0], {
      name: 'mau',
      ref: '/x/mau.mp4',
      stats: { shotCount: 12, medianShotSec: 0.9, avgShotSec: 1, minShotSec: 0.5, maxShotSec: 2 },
      color: null,
      ai: ANALYSIS,
      durationSec: 12,
    })
    expect(EditingStyleSchema.safeParse(style).success).toBe(true)
    expect(style.id).not.toBe(BUILTIN_STYLES[0].id)
    expect(style.builtIn).toBe(false)
    expect(style.name).toBe('Copy: mau')
    expect(style.pacing.avgShotSec).toBe(0.9)
    expect(style.pacing.cutOn).toBe('phrase')
    expect(style.pacing.beatSync).toBe(true)
    expect(style.transitions.betweenScenes).toBe('zoom-in')
    expect(style.transitions.betweenPool).toEqual(['zoom-in', 'whip-left'])
    const sub = style.text.subtitles
    expect(sub.position).toBe('middle')
    expect(sub.style.color).toBe('#FFE600')
    expect(sub.style.stroke).toEqual({ color: '#000000', width: 8 })
    expect(sub.style.highlight?.color).toBe('#FF2D55')
    expect(style.text.titles.style.background?.color).toBe('#E11D2E')
    expect(style.effects.colorLook).toBe('punch')
    expect(style.effects.stickers).toBe('many')
    expect(style.effects.overlays).toEqual([{ effect: 'grain', intensity: 0.3 }])
    expect(style.rules.some((r) => r.includes('sticker'))).toBe(true)
    expect(style.learning.history[0].source).toBe('reference-video')
    expect(changes.length).toBeGreaterThan(4)
  })

  it('video mẫu thật (không Claude): chép nhịp cắt + tông màu', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', '')
    const bins: FfmpegBins = await resolveFfmpeg()
    const dir = join(root, 'copy')
    await mkdir(dir, { recursive: true })
    const f = join(dir, 'mau.mp4')
    // 3 shot × 2 giây rất khác nhau → 2 điểm cắt
    await runFfmpegCapture(bins, [
      '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'color=c=0xd02020:s=640x360:r=25:d=2',
      '-f', 'lavfi', '-i', 'color=c=0x20d040:s=640x360:r=25:d=2',
      '-f', 'lavfi', '-i', 'color=c=0x2040e0:s=640x360:r=25:d=2',
      '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]', '-map', '[v]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', f,
    ])
    expect(existsSync(f)).toBe(true)
    const r = await copyStyleFromVideo({ bins, path: f, base: BUILTIN_STYLES[0], apiKey: null })
    vi.unstubAllEnvs()
    expect(r.usedClaude).toBe(false)
    expect(EditingStyleSchema.safeParse(r.style).success).toBe(true)
    expect(r.style.pacing.avgShotSec).toBeGreaterThan(1.5)
    expect(r.style.pacing.avgShotSec).toBeLessThan(2.5)
    expect(r.style.effects.colorLook).toBeDefined()
    expect(r.style.learning.history[0].observed.shotCount).toBe(3)
  })
})

describe('bản quyền nhạc', () => {
  const now = '2026-12-02T00:00:00.000Z'
  it('ưu tiên giấy phép nguồn tải', () => {
    const r = assessRights({ name: 'abc.mp3', tags: { tsrc: 'VNA011900001' }, license: 'Pixabay Content License' }, now)
    expect(r.status).toBe('licensed')
    expect(r.basis).toBe('license')
  })
  it('nhận diện được bài thương mại → có bản quyền', () => {
    const r = assessRights({ name: 'x.mp3', tags: {}, fingerprinted: true, match: { artist: 'Ca sĩ', title: 'Bài hát', label: 'Universal' } }, now)
    expect(r.status).toBe('copyrighted')
    expect(r.basis).toBe('fingerprint')
    expect(r.title).toBe('Bài hát')
  })
  it('thẻ ISRC / hãng đĩa lớn / tên file tải lậu → có bản quyền', () => {
    expect(assessRights({ name: 'a.mp3', tags: { tsrc: 'USUM71900001' } }, now).status).toBe('copyrighted')
    expect(assessRights({ name: 'a.mp3', tags: { copyright: '℗ 2019 Sony Music Entertainment' } }, now).status).toBe('copyrighted')
    expect(assessRights({ name: 'Lac Troi (Official MV).mp3', tags: {} }, now).status).toBe('copyrighted')
    expect(assessRights({ name: 'y2mate.com - bai hat.mp3', tags: {} }, now).status).toBe('copyrighted')
  })
  it('nguồn miễn phí ghi trong file → có giấy phép; không rõ → chưa rõ', () => {
    expect(assessRights({ name: 'a.mp3', tags: { comment: 'Music from Pixabay' } }, now).status).toBe('licensed')
    expect(assessRights({ name: 'nhac-nen.mp3', tags: {} }, now).status).toBe('unknown')
    expect(assessRights({ name: 'soft-piano.mp3', tags: {} }, now).status).toBe('unknown')
    expect(assessRights({ name: 'x.mp3', tags: {}, fingerprinted: true, match: null }, now).basis).toBe('fingerprint')
  })
  it('kết quả lưu được trong asset; nguồn nhạc có URL https', () => {
    const a = assetFromProbe('/m.mp3', 'audio', { duration: sec(3), hasAudio: true, hasVideo: false })
    a.rights = assessRights({ name: 'm.mp3', tags: {} }, now)
    expect(AssetSchema.safeParse(a).success).toBe(true)
    for (const s of MUSIC_SOURCES) expect(s.url.startsWith('https://')).toBe(true)
  })
})

beforeAll(async () => {
  await mkdir(root, { recursive: true })
})
