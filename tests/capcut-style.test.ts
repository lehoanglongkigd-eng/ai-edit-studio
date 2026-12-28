// (0.10) «mẫu của tôi» học từ dự án CapCut + màn hình ra lệnh
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { styleSummary, type CapcutStyle } from '@shared/capcut-style'
import { DUCK } from '@shared/music-mood'
import { ProjectSchema, type AudioClip, type Project, type TextClip } from '@shared/schema/project'
import { TemplateJobSchema } from '@shared/templates/job'
import { applyStyle, learnStyle, listDrafts, mergeStyles, readable, readDraftStyle, readStyles, writeStyles } from '../src/main/capcut/style'
import { pickCuts } from '../src/main/templates/points/plan'
import { buildCommand, commandProblems, emptyCommand, readCommand, sizeOf, targetOf, vibeHints } from '@shared/command'

const SEC = 1_000_000
const at = (start: number, duration: number) => ({ start: start * SEC, duration: duration * SEC })
const words = (id: string, text: string, o: { size?: number; color?: number[]; stroke?: number; type?: string; font?: string } = {}) => ({
  id,
  type: o.type ?? 'text',
  content: JSON.stringify({
    text,
    styles: [{ size: o.size ?? 15, font: { path: o.font ?? 'C:/f/Montserrat-Bold.otf' }, fill: { content: { solid: { color: o.color ?? [1, 1, 1] } } }, ...(o.stroke ? { strokes: [{ width: o.stroke, content: { solid: { color: [0, 0, 0] } } }] } : {}) }],
  }),
})
const seg = (material_id: string, start: number, dur: number, y = 0, scale = 1, refs: string[] = []) => ({ material_id, target_timerange: at(start, dur), clip: { scale: { x: scale, y: scale }, transform: { x: 0, y } }, extra_material_refs: refs })
const DRAFT = {
  duration: 20 * SEC,
  materials: {
    transitions: [{ id: 't1', effect_id: 'E1', name: 'Kéo vào' }],
    texts: [words('h', 'Bí quyết sấy tóc', { color: [1, 0, 0], stroke: 0.06 }), words('a', 'TÓC BỒNG', {}), words('b', 'TÓC MƯỢT', {}), words('s', 'sấy từ chân tóc', { type: 'subtitle', size: 10 }), words('x', '→', { size: 90 })],
    material_animations: [{ id: 'an', animations: [{ type: 'in', material_type: 'sticker', id: '9', resource_id: 'R9', name: 'Khắc laser' }] }],
    audios: [
      { id: 'v', type: 'text_to_audio', duration: 9 * SEC, name: 'giọng' },
      { id: 'm', type: 'music', duration: 60 * SEC, name: 'Bài A', path: 'C:/m/a.mp3' },
      { id: 'f', type: 'sound', duration: SEC, name: 'whoosh', path: 'C:/m/w.mp3' },
    ],
  },
  tracks: [
    { type: 'video', segments: [seg('1', 0, 1.2, 0, 1, ['t1']), seg('2', 1.2, 1.4), seg('3', 2.6, 1.4), seg('4', 4, 6)] },
    { type: 'text', segments: [seg('h', 0, 2, 0.5, 0.8), seg('a', 3, 2, 0.6, 0.8, ['an']), seg('b', 6, 2, 0.6, 0.8, ['an']), seg('s', 0, 2, -0.5), seg('x', 1, 1, 0), seg('khong-co', 1, 1, 0)] },
    { type: 'audio', segments: [{ ...seg('v', 0, 9), volume: 1 }, { ...seg('m', 0, 20), volume: 0.2 }, { ...seg('f', 3, 1), volume: 0.7 }] },
  ],
}
const learnt = () => mergeStyles([readDraftStyle(DRAFT)], () => true)
const STYLE: CapcutStyle = { id: 'cc_1', name: 'Gu Magic', kind: 'beauty', from: ['x'], createdAt: '', ...learnt() }

describe('học từ dự án CapCut', () => {
  it('rút nhịp cắt, chuyển cảnh, chữ, nhạc, tiếng động', () => {
    const s = learnt()
    expect(s.shotSec).toBe(1.4)
    expect(s.transPerMin).toBe(3)
    expect(s.transitions).toEqual([{ id: 'E1', name: 'Kéo vào' }])
    expect(s.hook).toMatchObject({ color: '#ff0000', size: 12, y: 0.5, stroke: { color: '#000000', width: 0.06 }, upper: false })
    expect(s.title).toMatchObject({ color: '#ffffff', size: 12, y: 0.6, upper: true, anim: { id: 'R9', name: 'Khắc laser' }, font: 'C:/f/Montserrat-Bold.otf' })
    expect(s.sub).toMatchObject({ size: 10, y: -0.5 })
    expect(s.musicVolume).toBe(0.2)
    expect(s.sfxVolume).toBe(0.7)
    expect(s.music).toEqual([{ name: 'Bài A', path: 'C:/m/a.mp3' }])
  })
  it('file phông / nhạc không còn trên máy thì bỏ; quá ít cảnh thì báo', () => {
    const s = mergeStyles([readDraftStyle(DRAFT)], () => false)
    expect(s.title?.font).toBeUndefined()
    expect(s.music).toEqual([])
    expect(() => mergeStyles([readDraftStyle({})], () => true)).toThrow('quá ít cảnh')
  })
  it('đọc danh sách, học, lưu; không ra ngoài thư mục dự án', async () => {
    const root = mkdtempSync(join(tmpdir(), 'nsv-style-'))
    mkdirSync(join(root, 'Gu'))
    const file = join(root, 'Gu', 'draft_content.json')
    writeFileSync(file, JSON.stringify(DRAFT))
    writeFileSync(join(root, 'Gu', 'draft_meta_info.json'), JSON.stringify({ tm_duration: 20 * SEC }))
    expect(await listDrafts(root, new Set(['Gu']))).toMatchObject([{ name: 'Gu', durationSec: 20, mine: true }])
    const s = await learnStyle(root, { drafts: ['Gu', '../Gu'], name: ' ', kind: 'beauty' })
    expect(s).toMatchObject({ name: 'Gu', from: ['Gu'], kind: 'beauty' })
    await expect(learnStyle(root, { drafts: ['../Gu', '..'], name: 'x', kind: 'beauty' })).rejects.toThrow('Chọn ít nhất')
    expect(readFileSync(file, 'utf8')).toBe(JSON.stringify(DRAFT))
    const store = join(root, 'kho', 'styles.json')
    await writeStyles(store, [s])
    expect(await readStyles(store)).toEqual([s])
    expect(await readStyles(join(root, 'khong-co.json'))).toEqual([])
  })
  it('tóm tắt cho người dùng đọc', () => {
    expect(styleSummary(STYLE)[0]).toBe('Khoảng 1,4 giây một cảnh')
    expect(styleSummary(STYLE).join()).toContain('Kéo vào')
  })
})

describe('áp mẫu', () => {
  const T = { x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1 }
  const st: TextClip['style'] = { fontFamily: '"Montserrat"', fontSize: 80, fontWeight: 900, italic: false, color: '#123456', align: 'center', lineHeight: 1.2, letterSpacing: 0, maxWidth: 0.9, uppercase: false }
  const text = (o: Partial<TextClip>): TextClip => ({ id: 't', type: 'text', kind: 'title', start: 0, duration: 2 * SEC, enabled: true, text: 'Xin', style: st, transform: { ...T, y: 0.25 }, ...o })
  const song: AudioClip = { id: 'm', type: 'audio', start: 0, duration: 4 * SEC, enabled: true, assetId: 'song', sourceIn: 0, speed: 1, volume: 0.1, muted: false, fadeIn: 0, fadeOut: 0, keyframes: { volume: [{ t: 0, v: 0.4 }, { t: SEC, v: 0.1 }] } } as AudioClip
  const p = {
    tracks: [
      { id: '1', type: 'text', role: 'text', clips: [text({}), text({ id: 'y1', start: 3 * SEC }), text({ id: 'the', start: 6 * SEC, transform: T }), text({ id: 'nhan', kind: 'caption', start: 3 * SEC, transform: { ...T, y: 0.15 } }), text({ id: 'sub', kind: 'subtitle', transform: { ...T, y: 0.8 } })] },
      { id: '2', type: 'audio', role: 'music', clips: [song] },
      { id: '3', type: 'audio', role: 'voice', volume: 1, clips: [{ ...song, id: 'doc', volume: 1, keyframes: undefined }] },
    ],
    assets: [],
  } as unknown as Project
  const get = (q: Project, id: string) => q.tracks[0].clips.find((c) => c.id === id) as TextClip
  it('tít, phụ đề, nhãn, nhạc theo mẫu; tít giữa thẻ chữ giữ chỗ; bản gốc không đổi', () => {
    const q = applyStyle(p, STYLE, { titles: true })
    expect(get(q, 't')).toMatchObject({ style: { color: '#ff0000' }, transform: { y: 0.25 } })
    expect(get(q, 'y1')).toMatchObject({ style: { color: '#ffffff', uppercase: true }, transform: { y: 0.2 } })
    expect(get(q, 'nhan').transform.y).toBeCloseTo(0.1)
    expect(get(q, 'nhan').style.color).toBe('#123456')
    expect(get(q, 'the').transform.y).toBe(0.5)
    expect(get(q, 'sub').transform.y).toBe(0.75)
    const m = q.tracks[1].clips[0] as AudioClip
    // (0.13) lúc có lời đúng mức người dùng để (0,2): lúc ghi sang CapCut còn nhân mức tự hạ
    expect(m.keyframes!.volume!.map((k) => k.v)).toEqual([1, 0.56])
    expect(0.56 * DUCK).toBeCloseTo(0.2, 2)
    expect(q.capcut?.style.id).toBe('cc_1')
    expect(get(p, 't').style.color).toBe('#123456')
  })
  it('Thời sự: giữ khung tít, chỉ đổi phụ đề', () => {
    const q = applyStyle(p, STYLE, { titles: false })
    expect(get(q, 't').style.color).toBe('#123456')
    expect(get(q, 'sub').transform.y).toBe(0.75)
  })
  it('chưa học được phụ đề: giữ kiểu cũ, chỉ ghi phông để đổi khi sang CapCut', () => {
    const q = applyStyle({ ...p, tracks: [{ ...p.tracks[0], clips: [get(p, 'sub')] }] } as Project, { ...STYLE, sub: undefined }, { titles: true })
    expect(get(q, 'sub')).toEqual(get(p, 'sub'))
    expect(q.capcut?.families).toEqual(['"Montserrat"'])
  })
  it('tít tối màu học từ thẻ nền sáng: thêm viền trắng cho đọc được trên cảnh quay', () => {
    const navy = { size: 12, color: '#2B3A67', upper: false, y: 0.1 }
    expect(readable(navy).stroke).toEqual({ color: '#FFFFFF', width: 0.12 })
    expect(readable({ ...navy, color: '#FFE600' }).stroke).toBeUndefined()
    expect(readable({ ...navy, background: { color: '#FFFFFF', radius: 0 } }).stroke).toBeUndefined()
    expect(get(applyStyle(p, { ...STYLE, title: navy, hook: navy }, { titles: true }), 't').style.stroke?.color).toBe('#FFFFFF')
  })
  it('mẫu đi theo file dự án', () => {
    expect(ProjectSchema.shape.capcut.parse({ style: STYLE, families: ['a'] })).toEqual({ style: STYLE, families: ['a'] })
  })
  it('số chuyển cảnh: ưu tiên đầu ý, thừa thì rải đều', () => {
    expect(pickCuts([5, 10, 15], [2, 7, 12, 17], 0)).toEqual([])
    expect(pickCuts([5, 10, 15], [2, 7, 12, 17], 3)).toEqual([5, 10, 15])
    expect(pickCuts([5, 10, 15], [2, 7, 12, 17], 2)).toHaveLength(2)
    expect(pickCuts([5, 10, 15], [2, 7, 12, 17], 5)).toHaveLength(5)
    expect(pickCuts([5], [2], 99)).toEqual([2, 5])
    expect(pickCuts([], [], 3)).toEqual([])
  })
})

describe('màn hình ra lệnh', () => {
  const d = { ...emptyCommand(), folders: ['/src'], voice: { type: 'capcut' as const }, text: 'Làm 2 video 30s về cách sấy tóc bồng' }
  it.each([
    ['Làm 2 video 30s về sấy tóc', { sec: 30, count: 2 }],
    ['làm video dài khoảng 1 phút về nồi chiên', { sec: 60 }],
    ['video 1 phút rưỡi, hai video', { sec: 90, count: 2 }],
    ['cách sấy tóc, 45 giây, nhịp nhanh', { sec: 45 }],
    ['Đồ chiên ngon: hấp 60 giây, chiên trong 20 phút', {}],
    ['sấy tóc 30 giây là khô', {}],
    ['dùng 3 clip trong folder', {}],
    ['video 5s', {}],
    ['3 lỗi khiến tóc khô', {}],
  ])('đọc «%s»', (text, want) => {
    expect(readCommand(text)).toEqual(want)
  })
  it('bấm chọn thắng câu lệnh; Thời sự không dò trong câu đọc', () => {
    expect(sizeOf(d, 'beauty')).toEqual({ sec: 30, count: 2 })
    expect(sizeOf({ ...d, sec: 60, count: 1 }, 'beauty')).toEqual({ sec: 60, count: 1 })
    expect(sizeOf(d, 'news')).toEqual({ sec: 40, count: 1 })
  })
  it('mẫu của tôi: dùng mẫu gốc của nó, gửi kèm mã; sang CapCut thì không xuất MP4', () => {
    const to = targetOf('cc_1', [STYLE])
    const job = TemplateJobSchema.parse(buildCommand(d, to, { capcut: true }))
    expect(job).toMatchObject({ capcut: { on: true, style: 'cc_1' }, export: { on: false }, count: 2, template: { id: 'beauty', params: { durationSec: 30, missing: 'card', notes: d.text } } })
    expect(TemplateJobSchema.parse(buildCommand(d, targetOf('news', []), { capcut: false }))).toMatchObject({ export: { on: true }, template: { id: 'news', params: { hook: { text: d.text }, body: { form: 'voice', ai: true } } } })
    expect(targetOf('cc_da_xoa', [STYLE])).toMatchObject({ kind: 'knowledge', style: null })
  })
  it('(0.13) hàng Chữ và Nhạc: tự chọn thì không gửi gì thêm, chọn tay thì đi theo lệnh; Thời sự không có hàng Chữ', () => {
    const to = targetOf('knowledge', [])
    const params = (x: Partial<typeof d>, t = to) => TemplateJobSchema.parse(buildCommand({ ...d, ...x }, t, { capcut: true })).template.params
    expect(params({})).toMatchObject({ mood: 'auto', textLook: 'auto' })
    expect(params({ look: 'slim', mood: 'dramatic' })).toMatchObject({ mood: 'dramatic', textLook: 'slim' })
    expect(params({ mood: 'epic' }, targetOf('news', []))).toMatchObject({ mood: 'epic' })
    expect(params({ mood: 'epic', script: 'own', own: 'Mở đầu\n\nÝ một\nLời ý một' }, targetOf('news', []))).toMatchObject({ mood: 'epic' })
  })
  it('(0.13) nói trước chữ và nhạc sẽ ra sao', () => {
    const know = targetOf('knowledge', [])
    const hint = (x: Partial<typeof d>, to = know) => vibeHints({ ...d, text: '', topic: 'Khoai chiên bị khô', ...x }, to)
    expect(hint({}).look).toContain('hộp trắng')
    expect(hint({}).music).toContain('App chọn theo nội dung')
    expect(hint({ topic: 'Liên tiếp những vụ nổ bình gas' }).music).toContain('nhạc kịch tính')
    expect(hint({ text: 'nhịp nhanh, nhạc vui tươi' }).music).toContain('Bạn dặn nhạc vui vẻ')
    expect(hint({ mood: 'calm' }).music).toContain('Chỉ dùng nhạc nhẹ nhàng')
    expect(hint({ look: 'slim' }).look).toContain('Tít trắng gọn')
    const learnt = { ...STYLE, id: 'cc_2', kind: 'knowledge' as const, link: 'https://x', mood: 'news' as const }
    expect(hint({}, targetOf('cc_2', [learnt])).music).toContain('Theo mẫu: nhạc tin tức')
    expect(hint({}, targetOf('cc_2', [learnt])).look).toContain('hộp trắng')
    expect(hint({ look: 'sample' }, targetOf('cc_2', [learnt])).look).toContain('mẫu đã chọn')
    expect(hint({}, targetOf('news', [])).look).toBe('')
  })
  it('chỗ còn thiếu: không có giọng nào chọn sẵn', () => {
    const to = targetOf('beauty', [])
    expect(emptyCommand().voice).toBeNull()
    expect(commandProblems(d, to)).toEqual([])
    expect(commandProblems(emptyCommand(), to)).toEqual(['Chọn thư mục source.', 'Chọn giọng đọc.', 'Ghi chủ đề của video.'])
    expect(commandProblems({ ...d, text: 'dài '.repeat(150) }, targetOf('news', []))[0]).toContain('400')
    expect(commandProblems({ ...d, text: 'dài '.repeat(200) }, to)).toEqual([])
  })
})
