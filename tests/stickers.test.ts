/** (0.17) nhãn dán: đọc kho CapCut, tìm lúc hợp lời, chọn chỗ không đè mặt người, ghi vào dự án CapCut */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { stickerKind } from '@shared/capcut-stickers'
import type { CapcutStyle } from '@shared/capcut-style'
import { emptyCommand, withPick } from '@shared/command'
import { ProjectSchema, type Clip, type Project, type StickerPlace, type TextClip, type Track, type VideoClip } from '@shared/schema/project'
import { meets, pickCues, seatsFor, shownText, stickerCues, textArea, type StickerCue } from '@shared/templates/sticker-plan'
import { scanTerms } from '@shared/templates/sfx-cues'
import { layersAt } from '@shared/timeline/view'
import { buildDraft } from '../src/main/capcut/draft'
import { mergeUses, stickerArt, usesOf, type CapcutSticker } from '../src/main/capcut/library'
import { lookOf, placeStickers, readArea, type Pixels, type StickerLook } from '../src/main/capcut/stickers'
import { stillArgs } from '../src/main/media/still'

const dir = mkdtempSync(join(tmpdir(), 'nsv-nhan-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const SEC = 1_000_000
const T = { x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1 }
const STYLE: TextClip['style'] = { fontFamily: 'Arial', fontSize: 70, fontWeight: 800, italic: false, uppercase: false, color: '#C1121F', align: 'center', lineHeight: 1.2, letterSpacing: 0, maxWidth: 0.8, background: { color: '#fff', padding: 24, radius: 0 } }
const text = (o: Partial<TextClip>): TextClip => ({ id: 't', type: 'text', kind: 'title', start: 0, duration: 3 * SEC, enabled: true, text: 'Xin chào', style: STYLE, transform: { ...T, y: 0.75 }, ...o })
const video = (o: Partial<VideoClip>): VideoClip => ({ id: 'v', type: 'video', start: 0, duration: 30 * SEC, enabled: true, assetId: 'a', fit: 'cover', transform: T, sourceIn: 0, speed: 1, volume: 1, muted: false, ...o })
const track = (type: Track['type'], role: Track['role'], clips: Clip[]): Track => ({ id: `${role}-${clips[0]?.id}`, type, role, name: role, muted: false, hidden: false, locked: false, volume: 1, clips })
const asset = (id: string, o: object = {}): Project['assets'][number] => ({ id, kind: 'video', path: `/${id}.mp4`, name: `${id}.mp4`, meta: { duration: 60 * SEC, width: 1080, height: 1920, hasAudio: false, hasVideo: true, ...o }, origin: { type: 'local' }, tags: [] })
const project = (tracks: Track[], o: object = {}): Project =>
  ProjectSchema.parse({
    schemaVersion: '1.5.0', id: 'p', name: 'Thử', createdAt: '2026-12-28', updatedAt: '2026-12-28',
    settings: { aspectRatio: '9:16', width: 1080, height: 1920, fps: 30, sampleRate: 48000, background: '#000', durationMode: 'auto' },
    assets: [asset('a'), asset('b', { width: 1920, height: 1080 })], scenes: [], markers: [], tracks, ...o,
  })
const sub = (t: string, at: number, len = 2): TextClip => text({ id: `s${at}`, kind: 'subtitle', text: t, start: at * SEC, duration: len * SEC, style: { ...STYLE, background: undefined }, transform: { ...T, y: 0.74 } })
const sticker = (role: CapcutSticker['role'], id: string = role, o: Partial<CapcutSticker> = {}): CapcutSticker => ({ id, role, name: id, file: `/${id}.gif`, width: 280, height: 280, frames: 1, scale: 0.6, uses: 1, material: { resource_id: id, name: id, path: `/${id}` }, ...o })

describe('kho nhãn dán', () => {
  it('nhãn quen nhận theo mã, nhãn lạ nhận theo tên; mèo, logo, khung thì bỏ', () => {
    expect(stickerKind('7489038608054226237', 'gì cũng được')).toEqual({ role: 'announce', dir: 'left' })
    expect(['Giảm giá 50% OFF', 'Hộp quà', '爱心', 'Warning sign', 'Three lines white', 'Sparkle'].map((x) => stickerKind('0', x)?.role)).toEqual(['sale', 'gift', 'love', 'warn', 'emph', 'shine'])
    expect(['Cat meme', 'Subscribe button', 'TikTok logo', 'Live badge', 'Bông tuyết 雪花', 'xyz'].map((x) => stickerKind('0', x))).toEqual([null, null, null, null, null, null])
  })
  it('lấy từ dự án: đếm lần dùng, cỡ hay dùng, bỏ nhãn mất file và nhãn không rõ nghĩa', () => {
    const mat = (id: string, name: string, path = `/kho/${id}`) => ({ id: `m${id}`, type: 'sticker', resource_id: id, name, path })
    const seg = (id: string, scale: number) => ({ material_id: `m${id}`, clip: { scale: { x: scale, y: scale } } })
    const draft = { materials: { stickers: [mat('1', 'Hộp quà'), mat('2', 'Trái tim', '/mat'), mat('3', 'linh tinh')] }, tracks: [{ type: 'sticker', segments: [seg('1', 0.4), seg('1', 0.8), seg('1', 0.5), seg('2', 1), seg('3', 1)] }] }
    const lib = mergeUses([usesOf(draft)], (p) => p !== '/mat', (p) => ({ file: `${p}/final.gif`, width: 280, height: 280, frames: 3 }))
    expect(lib.stickers.map((s) => [s.name, s.role, s.uses, s.scale, s.file])).toEqual([['Hộp quà', 'gift', 3, 0.5, '/kho/1/final.gif']])
  })
  it('đọc cỡ hình thật từ thư mục nhãn; thiếu thông tin thì bỏ', () => {
    const d = join(dir, 'n1')
    mkdirSync(d)
    expect(stickerArt(d)).toBeNull()
    writeFileSync(join(d, 'heycanInfo.json'), JSON.stringify({ type: 'gif', singleWidth: 280, singleHeight: 233, frameCount: 12 }))
    writeFileSync(join(d, 'final.gif'), 'x')
    expect(stickerArt(d)).toEqual({ file: join(d, 'final.gif'), width: 280, height: 233, frames: 12 })
  })
})

describe('lúc nào dán', () => {
  const has = (): boolean => true
  it('không nối chữ qua dấu câu', () => {
    const e = [{ kind: 'stop', terms: ['không nên'] }] as const
    expect(scanTerms('rẻ hơn không nên mua'.split(' '), e)).toHaveLength(1)
    expect(scanTerms('Có phải không? Nên mua'.split(' '), e)).toHaveLength(0)
  })
  it('ý bị cắt giữa hai cụm phụ đề vẫn nhận ra, dán đúng lúc nói tới', () => {
    const p = project([track('video', 'main', [video({})]), track('text', 'subtitle', [sub('hôm nay shop tặng', 4), sub('kèm một nồi', 6)])])
    const c = stickerCues(p, { tone: 'bright', has })
    expect(c.map((x) => [x.role, x.at])).toEqual([['gift', 5.5]])
  })
  it('chuyện nghiêm trọng: không tim, không hoa, không lấp lánh', () => {
    const p = project([track('video', 'main', [video({})]), track('text', 'subtitle', [sub('đừng yêu cái đẹp nguy hiểm', 4)])])
    expect(stickerCues(p, { tone: 'tense', has }).map((x) => x.role)).toEqual(['warn'])
    expect(stickerCues(p, { tone: 'bright', has }).map((x) => x.role)).toEqual(expect.arrayContaining(['stop', 'love', 'shine', 'warn']))
  })
  it('chỉ tìm loại nhãn mà máy đang có', () => {
    const p = project([track('video', 'main', [video({})]), track('text', 'subtitle', [sub('tặng quà giảm giá', 4)])])
    expect(new Set(stickerCues(p, { tone: 'bright', has: (r) => r === 'sale' }).map((x) => x.role))).toEqual(new Set(['sale']))
  })
  it('chọn ít mà rõ: ý mạnh trước, cách nhau, không quá hai lần một loại; điểm xuyết chỉ để lấp chỗ trống, mỗi video một kiểu', () => {
    const c = (role: StickerCue['role'], at: number, score: number): StickerCue => ({ role, at, until: at + 2, why: '', score })
    const many = [c('shine', 0.3, 1), c('emph', 0.3, 0.9), c('gift', 4, 5), c('gift', 5, 5), c('sale', 9, 5), c('gift', 14, 5), c('gift', 24, 5), c('clock', 28, 2)]
    const got = pickCues(many, { total: 40, tone: 'bright', seed: 0 })
    expect(got.map((x) => [x.role, x.at])).toEqual([['gift', 4], ['sale', 9], ['gift', 14], ['clock', 28]])
    const few = many.slice(0, 3)
    expect([0, 1].map((seed) => pickCues(few, { total: 40, tone: 'bright', seed }).map((x) => x.role))).toEqual([['shine', 'gift'], ['emph', 'gift']])
    expect(pickCues(many, { total: 9, tone: 'bright', seed: 0 })).toHaveLength(1)
    for (const [i, x] of got.entries()) if (i) expect(x.at - got[i - 1].at).toBeGreaterThanOrEqual(3.5)
  })
})

describe('dán ở đâu', () => {
  const main = textArea(text({ text: 'Một dòng tít vừa phải' }), project([]))
  it('không đè chữ, không ra ngoài khung; nét nhấn chỉ bám vào khung chữ', () => {
    for (const role of ['gift', 'emph'] as const) {
      const seats = seatsFor({ w: 0.2, h: 0.11, texts: [main], portrait: true, role })
      expect(seats.length).toBe(role === 'emph' ? 2 : 8)
      for (const s of seats) {
        expect(meets({ x0: s.x - 0.1, x1: s.x + 0.1, y0: s.y - 0.055, y1: s.y + 0.04 }, main)).toBe(false)
        expect(s.x - 0.1).toBeGreaterThanOrEqual(0.02)
        expect(s.x + 0.1).toBeLessThanOrEqual(0.98)
      }
    }
    expect(seatsFor({ w: 0.2, h: 0.11, texts: [], portrait: true, role: 'emph' })).toEqual([])
  })
  it('chữ đang hiện đúng lúc đó mới tính', () => {
    const p = project([track('text', 'title', [text({}), text({ id: 'u', start: 5 * SEC })])])
    expect(shownText(p, 0.5, 1).map((x) => x.clip.id)).toEqual(['t'])
    expect(shownText(p, 3.5, 4)).toEqual([])
  })
  it('đọc một vùng hình: da người, độ rối, màu', () => {
    const face = pixels(() => [205, 150, 125])
    const wall = pixels(() => [90, 90, 95])
    const mess = pixels((x, y) => ((x + y) % 2 ? [250, 250, 250] : [0, 0, 0]))
    const all = { x0: 0, y0: 0, x1: 1, y1: 1 }
    expect(readArea(face, all).skin).toBe(1)
    expect(readArea(wall, all)).toMatchObject({ skin: 0, busy: 0 })
    expect(readArea(mess, all).busy).toBe(1)
  })
  it('phần nhìn thấy của nhãn: bỏ lề trong suốt, gộp mọi khung hình', () => {
    const N = 72
    const b = new Uint8Array(N * N * 4 * 2)
    const dot = (f: number, x: number, y: number, c: number[]): void => b.set([...c, 255], (f * N * N + y * N + x) * 4)
    dot(0, 18, 36, [255, 255, 255])
    dot(1, 53, 40, [255, 255, 255])
    const l = lookOf(b)!
    expect(l.box).toEqual({ x0: 18 / N, y0: 36 / N, x1: 54 / N, y1: 41 / N })
    expect(l.flat).toBe(true)
    expect(lookOf(new Uint8Array(N * N * 4))).toBeNull()
  })
})
function pixels(f: (x: number, y: number) => number[]): Pixels {
  const [w, h] = [54, 96]
  const data = new Uint8Array(w * h * 3)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(f(x, y), (y * w + x) * 3)
  return { w, h, data }
}

describe('dán vào video', () => {
  const p = project([track('video', 'main', [video({ duration: 16 * SEC })]), track('text', 'title', [text({ text: 'Mua một tặng một', duration: 3 * SEC })])])
  const look: StickerLook = { box: { x0: 0.25, y0: 0.25, x1: 0.75, y1: 0.75 }, rgb: [230, 60, 60], flat: false }
  const put = (view: Pixels, list = [sticker('gift')], seed = 1, l: StickerLook = look): Promise<StickerPlace[]> => placeStickers(p, list, { tone: 'bright', seed }, { view: async () => view, look: async () => l })
  /** tâm và bề ngang phần nhìn thấy, đổi ngược từ hình gốc */
  const seen = (s: StickerPlace): { x: number; w: number } => ({ x: s.x, w: s.width * 0.5 })

  it('nền trống: dán một nhãn, cỡ theo phần nhìn thấy chứ không theo cả lề trong suốt', async () => {
    const [s, ...rest] = await put(pixels(() => [60, 70, 90]))
    expect(rest).toEqual([])
    expect(s).toMatchObject({ id: 'gift', start: 0.35 * SEC })
    expect(seen(s).w).toBeGreaterThanOrEqual(0.12)
    expect(seen(s).w).toBeLessThanOrEqual(0.24)
  })
  it('bên trái là mặt người thì sang bên phải; cả khung là người thì thôi', async () => {
    const half = (left: boolean): Pixels => pixels((x) => (x < 27 === left ? [205, 150, 125] : [60, 70, 90]))
    expect(seen((await put(half(true)))[0]).x).toBeGreaterThan(0.5)
    expect(seen((await put(half(false)))[0]).x).toBeLessThan(0.5)
    expect(await put(pixels((x, y) => ((x + y) % 2 ? [205, 150, 125] : [190, 130, 105])))).toEqual([])
  })
  it('nét trắng trên nền trắng thì chìm mất, không dán', async () => {
    const white: StickerLook = { ...look, rgb: [250, 250, 250], flat: true }
    expect(await put(pixels(() => [245, 245, 245]), undefined, 1, white)).toEqual([])
    expect(await put(pixels(() => [40, 40, 40]), undefined, 1, white)).toHaveLength(1)
  })
  it('tay đưa tiền, loa luôn quay vào trong; mỗi video dùng một nhãn khác', async () => {
    const wall = pixels(() => [60, 70, 90])
    const [s] = await put(wall, [sticker('gift', 'tay', { dir: 'left' })])
    expect(Boolean(s.flip)).toBe(s.x < 0.5)
    const two = [sticker('gift', 'hộp'), sticker('gift', 'nơ')]
    expect(new Set(await Promise.all([1, 2].map(async (seed) => (await put(wall, two, seed))[0].id))).size).toBe(2)
  })
  it('ghi vào dự án CapCut: đúng chỗ, đúng cỡ, nằm trên hình dưới chữ; nhãn không còn trong kho thì bỏ', () => {
    const at: StickerPlace = { id: 'gift', name: 'Hộp quà', start: SEC, duration: 2 * SEC, x: 0.25, y: 0.4, width: 0.35, rotation: -6, flip: true }
    const make = (list: StickerPlace[]) => {
      let n = 0
      return buildDraft({ ...p, stickers: list }, { id: () => `ID${++n}`, path: () => '/a.mp4', font: () => ({ path: 'C:/f.ttf', width: (s) => s.length * 0.5, covers: () => true }), sticker: (id) => (id === 'gift' ? sticker('gift') : null) })
    }
    const d = make([at, { ...at, id: 'mất', start: 5 * SEC }])
    const kinds = d.content.tracks.map((t: any) => t.type)
    const i = kinds.indexOf('sticker')
    expect(kinds.slice(0, i).every((k: string) => k === 'video')).toBe(true)
    expect(kinds.slice(i + 1)).not.toContain('video')
    expect(d.content.tracks[i].segments).toHaveLength(1)
    const s = d.content.tracks[i].segments[0]
    expect(s.target_timerange).toEqual({ start: SEC, duration: 2 * SEC })
    expect(s.clip).toMatchObject({ transform: { x: -0.5, y: 0.2 }, rotation: -6, flip: { horizontal: true, vertical: false } })
    const full = (0.35 * 720) / 280
    const keys = (prop: string) => s.common_keyframes.find((k: any) => k.property_type === prop).keyframe_list.map((k: any) => k.values[0])
    expect(keys('KFTypeScaleX').at(-1)).toBeCloseTo(full, 4)
    expect(keys('KFTypeAlpha')).toEqual([1, 1, 0])
    const mat = d.content.materials.stickers
    expect(mat).toHaveLength(1)
    expect(mat[0]).toMatchObject({ id: s.material_id, resource_id: 'gift', path: '/gift' })
    expect(d.notes.join()).toContain('Nhãn dán CapCut đã dán: gift')
    expect(make([]).content.tracks.map((t: any) => t.type)).not.toContain('sticker')
  })
})

describe('khung hình của dự án', () => {
  const two = project([track('video', 'main', [video({ duration: 10 * SEC, sourceIn: 5 * SEC, speed: 2 })]), track('video', 'overlay', [video({ id: 'o', assetId: 'b', start: 2 * SEC, duration: 2 * SEC, fit: 'contain' })])])
  it('đúng giây trong file gốc; lớp phủ kín thì không cần lớp dưới', () => {
    expect(layersAt(two, 1).map((l) => [l.asset.id, l.sec])).toEqual([['a', 7]])
    expect(layersAt(two, 3).map((l) => l.asset.id)).toEqual(['a', 'b'])
    const cover = { ...two, tracks: two.tracks.map((t) => (t.role === 'overlay' ? { ...t, clips: t.clips.map((c) => ({ ...c, fit: 'cover' }) as Clip) } : t)) }
    expect(layersAt(cover, 3).map((l) => l.asset.id)).toEqual(['b'])
    expect(layersAt(two, 20)).toEqual([])
  })
  it('lệnh ghép: thu đúng cỡ, tính giờ lại từ đầu sau khi tua', () => {
    const a = stillArgs(two, layersAt(two, 3).map((l) => ({ ...l, path: l.asset.path })), { w: 54, h: 96 }).join(' ')
    expect(a).toContain('-ss 11.000 -i /a.mp4')
    expect(a).toContain('-ss 1.000 -i /b.mp4')
    expect(a.match(/setpts=PTS-STARTPTS/g)).toHaveLength(2)
    expect(a).toContain('scale=54:96')
    expect(a).toContain('scale=54:30')
  })
})

describe('công tắc «Nhãn dán»', () => {
  const s = (id: string, stickers?: boolean): CapcutStyle => ({ id, name: id, kind: 'beauty', ...(stickers === undefined ? {} : { stickers }) }) as unknown as CapcutStyle
  const styles = [s('có', true), s('không', false), s('cũ')]
  it('theo mẫu vừa chọn, trừ khi người dùng đã tự gạt', () => {
    const pick = (d: ReturnType<typeof emptyCommand>, id: string) => withPick(d, id, styles)
    expect(pick(emptyCommand(), 'không').stickers).toBe(false)
    expect(pick(pick(emptyCommand(), 'không'), 'cũ').stickers).toBe(true)
    expect(pick(pick(emptyCommand(), 'không'), 'beauty').stickers).toBe(true)
    const off = { ...emptyCommand(), stickers: false }
    expect(pick(off, 'có').stickers).toBe(false)
    expect(pick({ ...pick(emptyCommand(), 'không'), stickers: true }, 'beauty').stickers).toBe(true)
  })
})
