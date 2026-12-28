// (0.13) chữ trong hộp như «Mẫu nhanh»: chọn kiểu chữ, vẽ hộp, đưa sang CapCut, giữ chữ khi áp mẫu đã học
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { fitPointBox, buildGraphic, NEWSBOX, NEWSBOX_SOFT } from '@shared/brain/graphics'
import { fromVideo, hookShotOf, moodOfStyle, musicUnder, styleSummary, textLookOf, vibeOf, type CapcutStyle } from '@shared/capcut-style'
import { DUCK } from '@shared/music-mood'
import { ProjectSchema, type Project, type TextClip } from '@shared/schema/project'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
import { boxMargin, boxPng, boxSize, type BoxSpec } from '../src/main/capcut/box-art'
import { buildDraft } from '../src/main/capcut/draft'
import { exportToCapcut } from '../src/main/capcut/export'
import { EMPTY_LIBRARY } from '../src/main/capcut/library'
import { capcutFontFiles, fontBook } from '../src/main/capcut/fonts'
import { applyStyle } from '../src/main/capcut/style'
import { boxSubStyle } from '../src/main/templates/look'

const dir = mkdtempSync(join(tmpdir(), 'nsv-hop-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const SEC = 1_000_000

/** đọc lại PNG do app ghi (không lọc dòng) → điểm ảnh RGBA */
function pixels(png: Buffer): { w: number; h: number; at(x: number, y: number): number[] } {
  const w = png.readUInt32BE(16)
  const h = png.readUInt32BE(20)
  const len = png.readUInt32BE(33)
  const raw = inflateSync(png.subarray(41, 41 + len))
  return { w, h, at: (x, y) => [...raw.subarray(y * (w * 4 + 1) + 1 + x * 4, y * (w * 4 + 1) + 5 + x * 4)] }
}
const BOX: BoxSpec = { w: 300, h: 120, radius: 28, fill: [1, 1, 1, 1], border: { paint: [0.0667, 0.0667, 0.0667, 1], width: 8 }, shadow: { paint: [0.89, 0.07, 0.106, 1], x: 14, y: 14, blur: 0 } }

describe('kiểu chữ', () => {
  const style = (o: Partial<CapcutStyle>): CapcutStyle => ({ id: 'cc', name: 'x', kind: 'knowledge', from: [], createdAt: '', shotSec: 2, transPerMin: 4, transitions: [], music: [], ...o })
  it('tự chọn: Kiến thức dùng hộp, Beauty chữ gọn; mẫu từ dự án của mình thì giữ chữ của mình', () => {
    expect(textLookOf('auto', 'knowledge', null)).toBe('box')
    expect(textLookOf('auto', 'beauty', null)).toBe('slim')
    expect(textLookOf('auto', 'knowledge', style({}))).toBe('sample')
    expect(textLookOf('auto', 'knowledge', style({ link: 'https://x' }))).toBe('box')
    expect(textLookOf('auto', 'beauty', style({ link: 'https://x' }))).toBe('sample')
    expect(textLookOf('auto', 'beauty', style({ link: 'https://x', boxed: true }))).toBe('box')
  })
  it('người dùng chọn thì theo đúng lựa chọn; chọn «theo mẫu» mà không có mẫu thì về kiểu mặc định', () => {
    expect(textLookOf('slim', 'knowledge', style({ link: 'https://x' }))).toBe('slim')
    expect(textLookOf('box', 'beauty', null)).toBe('box')
    expect(textLookOf('sample', 'knowledge', null)).toBe('box')
    expect(textLookOf('sample', 'knowledge', style({ link: 'https://x' }))).toBe('sample')
  })
  it('không khí của mẫu: lấy điều đã lưu, mẫu cũ thì đoán từ phần ghi cách kể', () => {
    expect(moodOfStyle(null)).toBeUndefined()
    expect(moodOfStyle(style({ mood: 'epic', guide: ['Video tin tức'] }))).toBe('epic')
    expect(moodOfStyle(style({ guide: ['Video tin tức pháp luật dạng dọc'] }))).toBe('news')
    expect(moodOfStyle(style({ guide: ['Nhạc hồi hộp, giật tít'] }))).toBe('dramatic')
    expect(moodOfStyle(style({ guide: ['Vlog nấu ăn nhẹ nhàng'] }))).toBeUndefined()
    expect([fromVideo(style({ guide: ['x'] })), fromVideo(style({}))]).toEqual([true, false])
    expect([vibeOf(null), vibeOf(style({ guide: [' Video tin tức ', 'b'] }))]).toEqual(['', 'Video tin tức'])
  })
  it('phần tóm tắt mẫu nói đúng cách để nhạc, không khí nhạc, chữ trong hộp và nhịp mở đầu', () => {
    const lines = styleSummary(style({ link: 'https://x', musicVolume: 0.05, mood: 'dramatic', boxed: true }))
    expect(lines).toEqual(expect.arrayContaining(['Nhạc nhỏ hơn giọng, app cân theo từng bài cho nghe rõ', 'Nhạc kịch tính', 'Tít nằm trong hộp']))
    expect(styleSummary(style({ musicVolume: 0.1 }))).toContain('Nhạc để 10% khi có giọng')
    expect(styleSummary(style({ hookShotSec: 1.5 }))[0]).toBe('Khoảng 2 giây một cảnh, mở đầu nhanh hơn (1,5 giây)')
  })
  it('nhịp mở đầu và mức nhạc của mẫu; mẫu học từ bản cũ thì đọc trong phần ghi cách kể', () => {
    expect(hookShotOf(style({ hookShotSec: 1.2 }))).toBe(1.2)
    expect(hookShotOf(style({ guide: ['Tin tức', '3 giây đầu cắt nhanh hơn phần sau: khoảng 1.5 giây mỗi shot để giữ chân người xem.'] }))).toBe(1.5)
    expect(hookShotOf(style({ guide: ['Tin tức'] }))).toBeUndefined()
    expect(musicUnder(style({ link: 'https://x', musicVolume: 0.1 }))).toBeCloseTo(20)
    expect(musicUnder(style({ musicVolume: 0.1 }))).toBeUndefined()
    expect(musicUnder(null)).toBeUndefined()
  })
  it('phụ đề đỏ viền trắng, mỗi lần một dòng', () => {
    const s = boxSubStyle(BUILTIN_STYLES[0]).text.subtitles
    expect(s).toMatchObject({ maxLines: 1, wordsPerChunk: { min: 2, max: 4 }, style: { fontWeight: 900, uppercase: true, stroke: { color: '#FFFFFF' } } })
  })
})

describe('hộp nhỏ của từng ý', () => {
  it('tối đa hai dòng, nhỏ hơn hộp mở đầu, nhãn đè mép trên; Beauty tông dịu', () => {
    const ctx = { start: 0, duration: 3 * SEC, aspect: '9:16' as const, slot: 'top' as const }
    const [box, kick] = buildGraphic({ kind: 'newsbox', compact: true, kicker: 'Lời khuyên 1', headline: 'Khoá van sau mỗi lần nấu' }, ctx) as TextClip[]
    expect(fitPointBox('Khoá van sau mỗi lần nấu', '9:16').lines).toBeLessThanOrEqual(2)
    expect(box.style.fontSize).toBeLessThanOrEqual(66)
    expect(box.style.background).toMatchObject({ color: '#FFFFFF', border: { color: NEWSBOX.ink, width: 6 }, shadow: { color: NEWSBOX.red } })
    expect(kick.transform.y).toBeLessThan(box.transform.y)
    const [soft] = buildGraphic({ kind: 'newsbox', compact: true, tone: 'soft', headline: 'Sấy từ gốc' }, ctx) as TextClip[]
    expect(soft.style.color).toBe(NEWSBOX_SOFT.red)
  })
  it('tít suýt vừa một dòng thì thu nhẹ về một dòng để nhãn luôn dính mép hộp; dài hơn mới hai dòng', () => {
    const ctx = { start: 0, duration: 3 * SEC, aspect: '9:16' as const, slot: 'top' as const }
    const box = (headline: string): TextClip => buildGraphic({ kind: 'newsbox', compact: true, kicker: 'Nguyên nhân', headline }, ctx)[0] as TextClip
    const one = box('Rủi ro nằm ở khí gas')
    expect(one.style.maxLines).toBe(1)
    expect(one.style.fontSize).toBeGreaterThanOrEqual(60)
    expect(box('Sấy từ gốc').style).toMatchObject({ maxLines: 1, fontSize: 66 })
    expect(box('Cháy nổ gas xảy ra liên tiếp').style).toMatchObject({ maxLines: 2, fontSize: 66 })
  })
})

describe('vẽ hộp', () => {
  it('nền trắng, viền đen giữa mép, bóng đỏ lệch góc dưới phải, ngoài hộp trong suốt; tâm ảnh = tâm hộp', () => {
    const p = pixels(boxPng(BOX))
    expect({ width: p.w, height: p.h }).toEqual(boxSize(BOX))
    const m = boxMargin(BOX)
    expect(p.at(p.w / 2, p.h / 2)).toEqual([255, 255, 255, 255])
    expect(p.at(p.w / 2, m)).toEqual([17, 17, 17, 255])
    expect(p.at(p.w / 2, p.h - m + 10)).toEqual([227, 18, 27, 255])
    expect(p.at(0, 0)[3]).toBe(0)
    expect(p.at(m, m)[3]).toBeLessThan(40)
  })
  it('hộp không viền, không bóng vẫn vẽ được; nền mờ giữ độ đục', () => {
    const p = pixels(boxPng({ w: 60, h: 40, radius: 0, fill: [0, 0, 0, 0.5] }))
    expect(p.at(30, 20)).toEqual([0, 0, 0, 128])
  })
})

const T = { x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1 }
const boxed = (o: Partial<TextClip> = {}): TextClip =>
  ({
    ...(buildGraphic({ kind: 'newsbox', kicker: 'CHẤN ĐỘNG', headline: 'Nổ bình gas liên tiếp' }, { start: 0, duration: 3 * SEC, aspect: '9:16', slot: 'lower' })[0] as TextClip),
    ...o,
  }) as TextClip
const FONT = { path: 'C:/f.ttf', width: (s: string) => s.length * 0.6, covers: () => true, line: 1.22 }
const project = (texts: TextClip[], file = join(dir, 'anh.png')): Project =>
  ProjectSchema.parse({
    schemaVersion: '1.5.0', id: 'p', name: 'Hộp chữ', createdAt: '2026-12-25', updatedAt: '2026-12-25',
    settings: { aspectRatio: '9:16', width: 1080, height: 1920, fps: 30, sampleRate: 48000, background: '#000', durationMode: 'auto' },
    assets: [{ id: 'pic', kind: 'image', path: file, name: 'anh.png', meta: { width: 1080, height: 1920, hasAudio: false, hasVideo: true }, origin: { type: 'local' }, tags: [] }],
    scenes: [], markers: [],
    tracks: [
      { id: 'tx', type: 'text', role: 'title', name: 't', muted: false, hidden: false, locked: false, volume: 1, clips: texts },
      { id: 'v', type: 'video', role: 'main', name: 'v', muted: false, hidden: false, locked: false, volume: 1, clips: [{ id: 'i', type: 'image', start: 0, duration: 4 * SEC, enabled: true, assetId: 'pic', fit: 'cover', transform: T }] },
    ],
  })

describe('sang CapCut', () => {
  let n = 0
  const go = (p: Project, box = true) => {
    const specs: BoxSpec[] = []
    const d = buildDraft(p, { id: () => `ID${++n}`, path: (a) => a.path, font: () => FONT, textIn: () => ({ material: { id: 'x', name: 'Bật', resource_id: 'x' }, durationUs: 1 }) as never, ...(box ? { box: (s: BoxSpec) => (specs.push(s), `C:/du an/nsv/hop-${specs.length}.png`) } : {}) })
    return { d, specs, tracks: d.content.tracks as any[], mats: d.content.materials as any }
  }
  it('hộp thành ảnh nằm trên hình, dưới chữ; chữ hết nền, hộp và chữ bật cùng nhịp', () => {
    const { d, specs, tracks, mats } = go(project([boxed()]))
    expect(tracks.map((t) => t.type)).toEqual(['video', 'video', 'text'])
    const [main, box, text] = tracks.map((t) => t.segments[0])
    expect(mats.videos.find((m: any) => m.id === main.material_id).path).toContain('anh.png')
    expect(mats.videos.find((m: any) => m.id === box.material_id)).toMatchObject({ path: 'C:/du an/nsv/hop-1.png', type: 'photo' })
    expect(mats.texts.find((m: any) => m.id === text.material_id).background_style).toBe(0)
    expect(box.clip.transform).toEqual(text.clip.transform)
    expect(box.target_timerange).toEqual(text.target_timerange)
    const keys = (s: any) => s.common_keyframes.find((k: any) => k.property_type === 'KFTypeScaleX').keyframe_list.map((k: any) => k.values[0])
    const base = keys(box)[2]
    expect(keys(text)).toEqual([0.7, 1.06, 1])
    keys(box).forEach((v: number, i: number) => expect(v / base).toBeCloseTo([0.7, 1.06, 1][i], 3))
    // rộng thật trên khung = rộng ảnh: ảnh phóng kín bề ngang rồi thu theo tỉ lệ
    expect(base * 1080).toBeCloseTo(boxSize(specs[0]).width, 0)
    // cao theo dòng của CapCut, không theo dòng của app
    expect(specs[0].h).toBeGreaterThan(2 * 92 * 1.22 + 60)
    expect(d.media[0].drawn ?? d.media[1].drawn).toBe(true)
    expect(d.notes.join()).toContain('kéo lại cỡ hộp')
  })
  it('không cho chỗ ghi ảnh → về nền của CapCut như cũ; chữ nền thường không thành ảnh', () => {
    const old = go(project([boxed()]), false)
    expect(old.mats.texts[0].background_style).toBe(2)
    expect(old.d.notes.join()).toContain('không có viền')
    const plain = boxed()
    const { specs, mats } = go(project([{ ...plain, style: { ...plain.style, background: { color: '#000000', padding: 10, radius: 8 } } }]))
    expect(specs).toHaveLength(0)
    expect(mats.texts[0].background_style).toBe(2)
  })
  it('ghi ra dự án: ảnh hộp nằm trong thư mục dự án, hộp giống nhau dùng chung file; mất hết cảnh vẫn báo lỗi', async () => {
    writeFileSync(join(dir, 'anh.png'), 'x')
    const root = join(dir, 'du-an')
    mkdirSync(root, { recursive: true })
    const fonts = { pick: () => FONT }
    const p = project([boxed(), boxed({ id: 't2', start: 3 * SEC, duration: SEC })])
    const r = await exportToCapcut(p, null, { platform: 'win32', draftsDir: root, fonts })
    expect(existsSync(join(r.folder, 'nsv', 'hop-chu-1.png'))).toBe(true)
    expect(existsSync(join(r.folder, 'nsv', 'hop-chu-2.png'))).toBe(false)
    const c = JSON.parse(readFileSync(join(r.folder, 'draft_content.json'), 'utf8'))
    expect(c.materials.videos.filter((v: any) => v.path.endsWith('hop-chu-1.png')).every((v: any) => existsSync(v.path))).toBe(true)
    await expect(exportToCapcut(project([boxed()], join(dir, 'mat.png')), null, { platform: 'win32', draftsDir: root, fonts })).rejects.toThrow('không còn trên máy')
  })
  it('cụm phụ đề ngắn nảy nhẹ như «Mẫu nhanh», chữ dài mới dùng hiệu ứng chữ CapCut', async () => {
    writeFileSync(join(dir, 'anh.png'), 'x')
    const root = join(dir, 'phu-de')
    mkdirSync(root, { recursive: true })
    const plain = boxed()
    const sub = (id: string, start: number, duration: number): TextClip => ({ ...plain, id, kind: 'subtitle', text: 'cụm chữ', start, duration, style: { ...plain.style, background: undefined }, animationIn: { type: 'pop', duration: 300_000 } })
    const laser = { id: '7229621702668325378', name: 'Khắc laser', durationUs: 500_000, uses: 9, material: { id: '7229621702668325378', name: 'Khắc laser', type: 'in' } }
    const r = await exportToCapcut(project([sub('a', 0, 0.9 * SEC), sub('b', SEC, 2.5 * SEC)]), null, { platform: 'win32', draftsDir: root, fonts: { pick: () => FONT }, library: { ...EMPTY_LIBRARY, textIn: [laser] } })
    const c = JSON.parse(readFileSync(join(r.folder, 'draft_content.json'), 'utf8'))
    const segs = c.tracks.filter((t: any) => t.type === 'text').flatMap((t: any) => t.segments)
    const anim = (s: any): string[] => c.materials.material_animations.filter((m: any) => s.extra_material_refs.includes(m.id)).flatMap((m: any) => m.animations.map((a: any) => a.name))
    const pops = (s: any): boolean => s.common_keyframes.some((k: any) => k.property_type === 'KFTypeScaleX')
    expect(segs.map((s: any) => [anim(s), pops(s)])).toEqual([[[], true], [['Khắc laser'], false]])
  })
})

describe('áp mẫu đã học mà giữ chữ', () => {
  const style: CapcutStyle = { id: 'cc', name: 'x', kind: 'knowledge', from: ['x'], link: 'https://x', createdAt: '', shotSec: 2, transPerMin: 4, transitions: [], music: [], musicVolume: 0.05, hook: { size: 10, color: '#2B3A67', upper: true, y: 0.1 }, title: { size: 10, color: '#2B3A67', upper: true, y: 0.1 } }
  const withMusic = (): Project => {
    const p = project([boxed({ kind: 'title' })])
    return { ...p, tracks: [...p.tracks, { id: 'm', type: 'audio', role: 'music', name: 'm', muted: false, hidden: false, locked: false, volume: 1, clips: [{ id: 'mm', type: 'audio', start: 0, duration: 4 * SEC, enabled: true, assetId: 'pic', sourceIn: 0, speed: 1, volume: 0.5, muted: false, fadeIn: 0, fadeOut: 0 }] }] }
  }
  const music = (p: Project): number => (p.tracks.find((t) => t.role === 'music')!.clips[0] as { volume: number }).volume
  it('chữ giữ nguyên; mẫu từ video thì để yên mức nhạc app đã cân, mẫu từ dự án của mình thì theo đúng mức của mình', () => {
    const p = withMusic()
    const q = applyStyle(p, style, { titles: true, text: false })
    expect(q.tracks[0]).toEqual(p.tracks[0])
    expect(q.capcut).toMatchObject({ families: [], style: { id: 'cc' } })
    expect(music(q)).toBe(music(p))
    const own = { ...style, link: undefined, musicVolume: 0.1 }
    const read = { ...p, tracks: [...p.tracks, { ...p.tracks.at(-1), id: 'doc', role: 'voice' }] } as Project
    expect(music(applyStyle(read, own, { titles: true, text: false })) * DUCK).toBeCloseTo(0.1, 2)
    // (0.17) không có lời thì nhạc là tiếng chính, không hạ theo mức «nhạc dưới lời» của mẫu
    expect(music(applyStyle(p, own, { titles: true, text: false }))).toBe(music(p))
  })
  it('kiểu «theo mẫu» vẫn đổi chữ như trước', () => {
    const q = applyStyle(withMusic(), style, { titles: true })
    expect((q.tracks[0].clips[0] as TextClip).style.color).toBe('#2B3A67')
    expect(q.capcut?.families.length).toBe(1)
  })
})

describe('phông trong kho CapCut', () => {
  it('chỉ tìm thêm khi máy chưa có đúng độ đậm; không có thư mục thì trả rỗng', () => {
    expect(capcutFontFiles({ LOCALAPPDATA: join(dir, 'khong-co') })).toEqual([])
    expect(capcutFontFiles({})).toEqual([])
    const root = join(dir, 'CapCut', 'User Data', 'Cache', 'effect', '1', 'a')
    mkdirSync(root, { recursive: true })
    writeFileSync(join(root, 'X.ttf'), 'x')
    writeFileSync(join(root, 'x.json'), 'x')
    expect(capcutFontFiles({ LOCALAPPDATA: dir })).toEqual([join(root, 'X.ttf')])
  })
  it.skipIf(process.platform !== 'win32')('phông có sẵn đúng độ đậm trong máy thì không quét thêm', () => {
    let asked = 0
    const book = fontBook([join(process.env.WINDIR!, 'Fonts')], [], [], () => (asked++, []))
    book.pick('"Arial"', 700, 'Xin chào')
    expect(asked).toBe(0)
    book.pick('"Không có"', 900, 'Xin chào')
    expect(asked).toBe(1)
  })
})
