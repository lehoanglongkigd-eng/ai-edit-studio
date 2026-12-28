/** (0.10) Xuất dự án sang CapCut: đúng mốc / khung / âm lượng, không ghi đè, không lộ thông tin máy */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegPath from 'ffmpeg-static'
import { speechBounds } from '../src/main/brain/voice/generate'
import { afterAll, describe, expect, it } from 'vitest'
import { DUCK } from '@shared/music-mood'
import type { AudioClip, Clip, Project, TextClip, Track, VideoClip } from '@shared/schema/project'
import { ProjectSchema } from '@shared/schema/project'
import { buildDraft, duckAt, parseColor, sampleTimes, talkSpans, wrapText } from '../src/main/capcut/draft'
import { exportToCapcut, findDraftsDir, freeDraftName } from '../src/main/capcut/export'
import { familyKey, fontBook, readMetrics, windowsFontDirs } from '../src/main/capcut/fonts'
import { mergeUses, MIN_MUSIC_SEC, nearSfx, nearTextAnimation, nearTransition, scanCapcutLibrary, soundAt, usesOf } from '../src/main/capcut/library'
import { capcutTts, chunkStarts, voiceChunks, voiceProject, voicesIn } from '../src/main/capcut/voice'
import skeleton from '../src/main/capcut/skeleton.json'

const dir = mkdtempSync(join(tmpdir(), 'nsv-capcut-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const SEC = 1_000_000
const T = { x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1 }
const STYLE: TextClip['style'] = { fontFamily: '"Montserrat", Arial', fontSize: 59, fontWeight: 900, italic: false, color: '#FFFFFF', align: 'center', lineHeight: 1.2, letterSpacing: 0, maxWidth: 0.9, uppercase: false }
const video = (o: Partial<VideoClip>): VideoClip => ({ id: 'v', type: 'video', start: 0, duration: 2 * SEC, enabled: true, assetId: 'wide', fit: 'cover', transform: T, sourceIn: SEC, speed: 1, volume: 1, muted: true, ...o })
const text = (o: Partial<TextClip>): TextClip => ({ id: 't', type: 'text', kind: 'title', start: 0, duration: 2 * SEC, enabled: true, text: 'Xin chào', style: STYLE, transform: { ...T, y: 0.25 }, ...o })
const audio = (o: Partial<AudioClip>): AudioClip => ({ id: 'm', type: 'audio', start: 0, duration: 4 * SEC, enabled: true, assetId: 'song', sourceIn: 0, speed: 1, volume: 0.5, muted: false, fadeIn: 0, fadeOut: 0, ...o })
const track = (type: Track['type'], role: Track['role'], clips: Clip[], o: Partial<Track> = {}): Track => ({ id: `${role}-${clips.length}`, type, role, name: role, muted: false, hidden: false, locked: false, volume: 1, clips, ...o })
const project = (tracks: Track[]): Project =>
  ProjectSchema.parse({
    schemaVersion: '1.5.0',
    id: 'p',
    name: 'Thử: CapCut?',
    createdAt: '2026-12-25',
    updatedAt: '2026-12-25',
    settings: { aspectRatio: '9:16', width: 1080, height: 1920, fps: 30, sampleRate: 48000, background: '#000', durationMode: 'auto' },
    assets: [
      { id: 'wide', kind: 'video', path: join(dir, 'ngang.mp4'), name: 'ngang.mp4', meta: { duration: 10 * SEC, width: 1920, height: 1080, hasAudio: true, hasVideo: true }, origin: { type: 'local' }, tags: [] },
      { id: 'song', kind: 'audio', path: join(dir, 'nhac.mp3'), name: 'nhac.mp3', meta: { duration: 30 * SEC, hasAudio: true, hasVideo: false }, origin: { type: 'local' }, tags: [] },
      { id: 'lost', kind: 'image', path: join(dir, 'mat.png'), name: 'mat.png', meta: { width: 100, height: 100, hasAudio: false, hasVideo: true }, origin: { type: 'local' }, tags: [] },
    ],
    scenes: [],
    markers: [],
    tracks,
  })
for (const f of ['ngang.mp4', 'nhac.mp3']) writeFileSync(join(dir, f), 'x')

let n = 0
const convert = (p: Project) => buildDraft(p, { id: () => `ID${++n}`, path: (a) => (existsSync(a.path) ? a.path : null), font: () => ({ path: 'C:/f.ttf', width: (s) => s.length * 0.5, covers: () => true }) })
const segs = (d: ReturnType<typeof convert>, type: string) => d.content.tracks.filter((t: any) => t.type === type).flatMap((t: any) => t.segments)
const keysOf = (s: any, prop: string) => s.common_keyframes.find((k: any) => k.property_type === prop)?.keyframe_list.map((k: any) => [k.time_offset, k.values[0]])
const matOf = (d: ReturnType<typeof convert>, bucket: string, s: any) => d.content.materials[bucket].find((m: any) => m.id === s.material_id)

describe('hình', () => {
  it('clip ngang phủ khung dọc: phóng bằng cover / contain; zoom chậm thành keyframe theo giờ file nguồn', () => {
    const d = convert(project([track('video', 'main', [video({ kenBurns: { fromScale: 1, toScale: 1.2, fromX: 0.5, fromY: 0.5, toX: 0.5, toY: 0.5 } })])]))
    const [s] = segs(d, 'video')
    const cover = 1920 / 1080 / (1080 / 1920)
    expect(s.clip.scale.x).toBeCloseTo(cover, 4)
    expect(s.source_timerange).toEqual({ start: SEC, duration: 2 * SEC })
    const k = keysOf(s, 'KFTypeScaleX')
    expect(k[0][0]).toBe(SEC)
    expect(k[1][0]).toBe(3 * SEC)
    expect(k[1][1]).toBeCloseTo(cover * 1.2, 4)
    expect(keysOf(s, 'KFTypePositionX')).toBeUndefined()
  })
  it('tốc độ khác 1: đoạn nguồn dài theo tốc độ, bảng tốc độ khớp; không lấy quá đuôi file', () => {
    const d = convert(project([track('video', 'main', [video({ speed: 2, sourceIn: 8 * SEC })])]))
    const [s] = segs(d, 'video')
    expect(s.speed).toBe(2)
    expect(s.source_timerange).toEqual({ start: 6 * SEC, duration: 4 * SEC })
    expect(d.content.materials.speeds.find((x: any) => s.extra_material_refs.includes(x.id)).speed).toBe(2)
  })
  it('dời hình: x, y đổi về −1..1, luôn ghi cả hai chiều; đẩy theo giờ nguồn', () => {
    const d = convert(project([track('video', 'main', [video({ keyframes: { x: [{ t: 0, v: 0.5 }, { t: SEC, v: 0.75 }] } })])]))
    const [s] = segs(d, 'video')
    expect(keysOf(s, 'KFTypePositionX')).toEqual([[SEC, 0], [2 * SEC, 0.5], [3 * SEC, 0.5]])
    expect(keysOf(s, 'KFTypePositionY')).toHaveLength(3)
  })
  it('clip liền nhau không hở / không chồng dù mốc lẻ khung; track chính hở thì tắt nam châm', () => {
    const a = video({ id: 'a', duration: 1_016_000 })
    const d = convert(project([track('video', 'main', [a, video({ id: 'b', start: 1_016_000 })])]))
    const [x, y] = segs(d, 'video')
    expect(y.target_timerange.start).toBe(x.target_timerange.start + x.target_timerange.duration)
    expect(d.content.config.maintrack_adsorb).toBe(true)
    expect(convert(project([track('video', 'main', [a, video({ id: 'b', start: 3 * SEC })])])).content.config.maintrack_adsorb).toBe(false)
  })
  it('file mất → bỏ qua và báo; clip tắt / track ẩn không sang', () => {
    const lost: Clip = { id: 'i', type: 'image', start: 0, duration: SEC, enabled: true, assetId: 'lost', fit: 'cover', transform: T }
    const d = convert(project([track('video', 'main', [video({}), video({ id: 'z', start: 2 * SEC, enabled: false })]), track('video', 'overlay', [lost]), track('text', 'title', [text({})], { hidden: true })]))
    expect(segs(d, 'video')).toHaveLength(1)
    expect(segs(d, 'text')).toHaveLength(0)
    expect(d.notes.join()).toContain('mat.png')
  })
})

describe('chữ', () => {
  it('cỡ, chỗ đứng, viền, từ khoá tô màu', () => {
    const d = convert(project([track('text', 'title', [text({ text: 'Giá sốc hôm nay', style: { ...STYLE, stroke: { color: '#112233', width: 5.9 }, emphasis: { words: [1], color: '#FF0000' } } })])]))
    const [s] = segs(d, 'text')
    const m = matOf(d, 'texts', s)
    const c = JSON.parse(m.content)
    expect(m.font_size).toBe(10)
    expect(m.border_width).toBeCloseTo(0.1, 4)
    expect(s.clip.transform).toEqual({ x: 0, y: 0.5 })
    expect(c.text).toBe('Giá sốc hôm nay')
    expect(c.styles.map((x: any) => x.range)).toEqual([[0, 4], [4, 8], [8, 15]])
    expect(c.styles[1].fill.content.solid.color).toEqual([1, 0, 0])
  })
  it('chữ dài tự xuống dòng, quá số dòng thì thu cỡ, không dòng nào rộng quá khung', () => {
    const long = 'Mười hai chữ khá dài để thử xuống dòng trong khung dọc của điện thoại'
    const d = convert(project([track('text', 'title', [text({ text: long, style: { ...STYLE, fontSize: 100, maxLines: 2 } })])]))
    const m = matOf(d, 'texts', segs(d, 'text')[0])
    const lines = JSON.parse(m.content).text.split('\n')
    expect(lines.join(' ')).toBe(long)
    expect(m.font_size * 5.9 * 0.5 * Math.max(...lines.map((l: string) => l.length))).toBeLessThanOrEqual(1080 * 0.94)
  })
  it('chữ chồng giờ → tách track; hộp nền; giá gạch vẫn có nét gạch', () => {
    const d = convert(project([track('text', 'title', [text({}), text({ id: 't2', start: SEC, text: '1.590.000đ', style: { ...STYLE, background: { color: 'rgba(212,132,143,0.8)', padding: 10, radius: 20 }, strike: { color: '#FF0000', width: 6 } } })])]))
    const ts = d.content.tracks.filter((t: any) => t.type === 'text')
    expect(ts).toHaveLength(3)
    const m = matOf(d, 'texts', ts[1].segments[0])
    expect([m.background_style, m.background_color, m.background_alpha, m.check_flag & 16]).toEqual([2, '#d4848f', 0.8, 16])
    expect(JSON.parse(matOf(d, 'texts', ts[2].segments[0]).content).text).toMatch(/^—+$/)
  })
  it('hàm lẻ', () => {
    expect(parseColor('#fff').rgb).toEqual([1, 1, 1])
    expect(parseColor('rgba(0,0,0,0.5)').a).toBe(0.5)
    expect(wrapText('a b\nc', 1, (s) => s.length)).toEqual(['a', 'b', 'c'])
    expect(sampleTimes([[{ t: 0, v: 0, ease: 'ease' }, { t: 100, v: 1 }]], 200, false)).toEqual([0, 25, 50, 75, 100, 200])
  })
})

describe('âm thanh', () => {
  it('âm lượng × track, mờ dần, đường âm lượng; tắt tiếng thì không sang', () => {
    const c = audio({ fadeIn: 200_000, fadeOut: SEC, sourceIn: 5 * SEC, keyframes: { volume: [{ t: 0, v: 0.5 }, { t: SEC, v: 0.2 }] } })
    const d = convert(project([track('audio', 'music', [c], { volume: 0.5 }), track('audio', 'sfx', [audio({ id: 'x', muted: true })])]))
    const [s] = segs(d, 'audio')
    expect(segs(d, 'audio')).toHaveLength(1)
    expect(s.volume).toBe(0.25)
    expect(keysOf(s, 'KFTypeVolume').slice(0, 2)).toEqual([[5 * SEC, 0.25], [6 * SEC, 0.1]])
    const fade = d.content.materials.audio_fades.find((f: any) => s.extra_material_refs.includes(f.id))
    expect([fade.fade_in_duration, fade.fade_out_duration]).toEqual([200_000, SEC])
  })
  it('(0.13) có lời thì nhạc hạ sẵn trong dự án, hết lời thì lên lại; lời phủ cả bài thì chỉ một mức, không đặt mốc', () => {
    const voice = (o: Partial<AudioClip>) => track('audio', 'voice', [audio({ id: 'v1', volume: 1, ...o })])
    const music = (p: Project): any => segs(convert(p), 'audio').find((x: any) => x.volume < 1)
    const song = track('audio', 'music', [audio({ duration: 6 * SEC, sourceIn: 5 * SEC })])
    const m = music(project([voice({ duration: 2 * SEC }), song]))
    expect(m.volume).toBeCloseTo(0.5 * DUCK, 3)
    expect(keysOf(m, 'KFTypeVolume').map(([t, v]: number[]) => [t / SEC, Math.round(v * 100) / 100])).toEqual([[5, 0.18], [7, 0.18], [7.4, 0.5], [11, 0.5]])
    const flat = music(project([voice({ duration: 6 * SEC }), song]))
    expect(flat.volume).toBeCloseTo(0.5 * DUCK, 3)
    expect(keysOf(flat, 'KFTypeVolume')).toBeUndefined()
    // tiếng động không bị hạ
    expect(segs(convert(project([voice({ duration: 6 * SEC }), track('audio', 'sfx', [audio({ id: 'x', volume: 0.5 })])])), 'audio').map((x: any) => x.volume).sort()).toEqual([0.5, 1])
  })
  it('(0.13) khoảng có lời: nghỉ ngắn coi như liền, tính cả người nói trong video, bỏ tiếng đã tắt', () => {
    const p = project([
      track('audio', 'voice', [audio({ id: 'a', duration: SEC }), audio({ id: 'b', start: 1.5 * SEC, duration: SEC }), audio({ id: 'c', start: 5 * SEC, duration: SEC }), audio({ id: 'd', start: 8 * SEC, duration: SEC, muted: true })]),
      track('video', 'main', [video({ start: 20 * SEC, muted: false })]),
      track('audio', 'music', [audio({ start: 30 * SEC })]),
    ])
    expect(talkSpans(p)).toEqual([{ a: 0, b: 2.5 * SEC }, { a: 5 * SEC, b: 6 * SEC }])
    p.assets[0].tags = ['voice']
    expect(talkSpans(p)[2]).toEqual({ a: 20 * SEC, b: 22 * SEC })
    const s = [{ a: SEC, b: 2 * SEC }]
    expect([0, 0.85 * SEC, SEC, 2 * SEC, 2.4 * SEC].map((t) => duckAt(s, t))).toEqual([1, 1, DUCK, DUCK, 1])
    expect(duckAt([], 0)).toBe(1)
  })
})

describe('ghi dự án', () => {
  const root = join(dir, 'drafts')
  const fonts = { pick: () => ({ path: 'C:/f.ttf', width: (s: string) => s.length * 0.5, covers: () => true }) }
  const p = project([track('video', 'main', [video({})]), track('text', 'title', [text({})]), track('audio', 'music', [audio({})])])

  it('mỗi lần một thư mục mới, đủ file, tham chiếu khớp; không sót file tạm', async () => {
    mkdirSync(root)
    const a = await exportToCapcut(p, null, { platform: 'win32', draftsDir: root, fonts })
    const before = readFileSync(join(a.folder, 'draft_content.json'), 'utf8')
    const b = await exportToCapcut(p, null, { platform: 'win32', draftsDir: root, fonts })
    expect([a.name, b.name]).toEqual(['Thử CapCut', 'Thử CapCut v2'])
    expect(readFileSync(join(a.folder, 'draft_content.json'), 'utf8')).toBe(before)
    expect(readdirSync(root).sort()).toEqual(['Thử CapCut', 'Thử CapCut v2'])
    const c = JSON.parse(before)
    const meta = JSON.parse(readFileSync(join(a.folder, 'draft_meta_info.json'), 'utf8'))
    const main = JSON.parse(readFileSync(join(a.folder, 'Timelines', 'project.json'), 'utf8')).main_timeline_id
    expect(main).toBe(c.id)
    expect(readFileSync(join(a.folder, 'Timelines', main, 'draft_content.json'), 'utf8')).toBe(before)
    expect(meta.draft_name).toBe('Thử CapCut')
    const ids = Object.values(c.materials as Record<string, { id: string }[]>).flat().map((m) => m.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const s of c.tracks.flatMap((t: any) => t.segments)) for (const r of [s.material_id, ...s.extra_material_refs]) expect(ids).toContain(r)
    expect(a.opened).toBe(false)
  })
  it('chưa cài CapCut / không phải Windows / mất hết media → báo rõ, không tạo gì', async () => {
    await expect(exportToCapcut(p, null, { platform: 'win32', env: { LOCALAPPDATA: join(dir, 'trong') }, fonts })).rejects.toThrow('Không thấy CapCut')
    await expect(exportToCapcut(p, null, { platform: 'darwin', draftsDir: root, fonts })).rejects.toThrow('Windows')
    const gone = project([track('video', 'main', [{ id: 'i', type: 'image', start: 0, duration: SEC, enabled: true, assetId: 'lost', fit: 'cover', transform: T }]), track('text', 'title', [text({})])])
    await expect(exportToCapcut(gone, null, { platform: 'win32', draftsDir: root, fonts })).rejects.toThrow('không còn trên máy')
    expect(readdirSync(root)).toHaveLength(2)
  })
  it('CapCut đang chạy → không bật lại; chưa chạy → bật', async () => {
    const env = { LOCALAPPDATA: join(dir, 'may') }
    mkdirSync(join(dir, 'may', 'CapCut', 'Apps'), { recursive: true })
    writeFileSync(join(dir, 'may', 'CapCut', 'Apps', 'CapCut.exe'), '')
    const out = join(dir, 'chay')
    mkdirSync(out)
    let started = 0
    const go = (on: boolean) => exportToCapcut(p, null, { platform: 'win32', env, draftsDir: out, fonts, running: async () => on, launch: async () => void started++ })
    expect(await go(true)).toMatchObject({ opened: false, running: true })
    expect(started).toBe(0)
    expect(await go(false)).toMatchObject({ opened: true, running: false })
    expect(started).toBe(1)
  })
  it('tìm thư mục dự án theo cài đặt CapCut', async () => {
    const data = join(dir, 'app', 'CapCut', 'User Data')
    const custom = join(dir, 'kho rieng')
    mkdirSync(join(data, 'Config'), { recursive: true })
    mkdirSync(join(data, 'Projects', 'com.lveditor.draft'), { recursive: true })
    const env = { LOCALAPPDATA: join(dir, 'app') }
    expect(await findDraftsDir(env)).toBe(join(data, 'Projects', 'com.lveditor.draft'))
    writeFileSync(join(data, 'Config', 'globalSetting'), `[General]\ncurrentCustomDraftPath=${custom.replace(/\\/g, '\\\\')}\n`)
    expect(await findDraftsDir(env)).toBe(join(data, 'Projects', 'com.lveditor.draft'))
    mkdirSync(custom)
    expect(await findDraftsDir(env)).toBe(custom)
    expect(freeDraftName('x', 'a/b:c. ', () => false)).toBe('a b c')
  })
  it('khung file CapCut không chứa thông tin máy / người dùng', () => {
    const s = JSON.stringify(skeleton)
    expect(s).not.toMatch(/Users|AppData|[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-|[0-9a-f]{32}/)
    expect([skeleton.content.platform.device_id, skeleton.content.platform.mac_address, skeleton.meta.draft_name]).toEqual(['', '', ''])
  })
})

describe('kho CapCut trên máy', () => {
  const song = (name: string, sec: number, o = {}) => ({ type: 'music', name, path: `C:/kho/${name}.mp3`, duration: sec * SEC, music_id: `m-${name}`, category_name: 'Tiếp thị', copyright_limit_type: 'none', request_id: 'bí mật', ...o })
  const tr = (id: string, sec: number, o = {}) => ({ type: 'transition', name: `CC ${id}`, effect_id: id, path: `C:/kho/${id}`, duration: sec * SEC, is_overlap: true, ...o })
  const content = (audios: object[], transitions: object[]) => ({ materials: { audios, transitions } })

  it('gộp theo số lần dùng; bỏ file mất, bài bị hạn chế, nhạc riêng, bài quá ngắn', () => {
    const uses = [
      usesOf(content([song('Vui', 130), song('Mất', 130), song('Hạn chế', 130, { copyright_limit_type: 'x' }), song('Riêng', 130, { type: 'extract_music' }), song('Ding', 2)], [tr('1', 0.5), tr('2', 0.8)])),
      usesOf(content([song('Êm', MIN_MUSIC_SEC), song('Vui', 130)], [tr('2', 0.4), tr('2', 0.4), tr('ai', 1, { is_ai_transition: true })])),
      usesOf(null),
    ]
    const lib = mergeUses(uses, (p) => !p.includes('Mất'))
    expect(lib.music.map((m) => [m.name, m.uses])).toEqual([['Vui', 2], ['Êm', 1]])
    expect(lib.sfx.map((m) => m.name)).toEqual(['Ding'])
    expect(lib.transitions.map((t) => [t.id, t.uses, t.durationUs])).toEqual([['2', 3, 400_000], ['1', 1, 500_000]])
    expect(JSON.stringify(lib)).not.toContain('bí mật')
    expect(soundAt(lib, 'c:\\KHO\\Vui.mp3')?.name).toBe('Vui')
    expect(nearSfx(lib.sfx, 'ding')?.name).toBe('Ding')
    expect(nearSfx(lib.sfx, 'riser')).toBeNull()
    // không có loại gần nghĩa → loại hay dùng nhất; kho trống → không có
    expect(nearTransition(lib.transitions, 'fade')?.id).toBe('2')
    expect(nearTransition([], 'fade')).toBeNull()
  })

  // «Cinema Trailer01» nằm trong mục «Hiệu ứng âm thanh» của CapCut nên trước đây app không thấy
  it('(0.13) bản nhạc dài trong mục hiệu ứng âm thanh vẫn là nhạc; tiếng mèo kêu thì không', () => {
    const lib = mergeUses([usesOf(content([song('Cinema Trailer01', 119, { type: 'sound' }), song('Cat Purring, Pt. 07', 60, { type: 'sound' }), song('Nhạc nền phỏng vấn', 90, { type: 'sound' }), song('Trailer', 20, { type: 'sound' })], []))], () => true)
    expect(lib.music.map((m) => m.name)).toEqual(['Cinema Trailer01', 'Nhạc nền phỏng vấn'])
  })

  it('quét dự án, đọc lại từ đệm khi dự án không đổi; dự án hỏng không làm hỏng cả kho', async () => {
    const root = join(dir, 'kho')
    const mp3 = join(root, 'bai.mp3')
    for (const d of ['A', 'B']) mkdirSync(join(root, d), { recursive: true })
    writeFileSync(mp3, 'x')
    writeFileSync(join(root, 'A', 'draft_content.json'), JSON.stringify(content([song('Bài', 90, { path: mp3 })], [])))
    writeFileSync(join(root, 'B', 'draft_content.json'), 'khoá')
    const cacheFile = join(dir, 'dem', 'kho.json')
    expect((await scanCapcutLibrary({ cacheFile, draftsDir: root })).music.map((m) => m.name)).toEqual(['Bài'])
    const c = JSON.parse(readFileSync(cacheFile, 'utf8'))
    for (const d of Object.values<any>(c.drafts)) for (const a of d.uses.audios) a.name = 'Từ đệm'
    writeFileSync(cacheFile, JSON.stringify(c))
    expect((await scanCapcutLibrary({ cacheFile, draftsDir: root })).music.map((m) => m.name)).toEqual(['Từ đệm'])
    expect(await scanCapcutLibrary({ cacheFile, draftsDir: null })).toEqual({ music: [], sfx: [], transitions: [], textIn: [], stickers: [], fonts: [], voices: [] })
  })

  it('chuyển cảnh gắn vào đoạn trước, không dài quá đoạn; bài nhạc mang đúng mã của kho', () => {
    const lib = mergeUses([usesOf(content([song('Vui', 130, { path: join(dir, 'nhac.mp3') })], [tr('6724845717472416269', 0.5)]))], () => true)
    const fade = { type: 'fade' as const, duration: 400_000 }
    const make = (gap: number) =>
      buildDraft(project([track('video', 'main', [video({ id: 'a' }), video({ id: 'b', start: 2 * SEC + gap, duration: SEC, transitionIn: fade })]), track('audio', 'music', [audio({})])]), {
        id: () => `ID${++n}`,
        path: (a) => (existsSync(a.path) ? a.path : null),
        font: () => ({ path: 'C:/f.ttf', width: (s) => s.length * 0.5, covers: () => true }),
        sound: (p) => soundAt(lib, p)?.material ?? null,
        transition: (t) => nearTransition(lib.transitions, t),
      })
    const d = make(0)
    const [t] = d.content.materials.transitions
    expect([t.effect_id, t.duration]).toEqual(['6724845717472416269', 400_000])
    const [a, b] = segs(d, 'video')
    expect(a.extra_material_refs).toContain(t.id)
    expect(b.extra_material_refs).not.toContain(t.id)
    expect(a.target_timerange.start + a.target_timerange.duration).toBe(b.target_timerange.start)
    expect(d.notes.join()).toContain('CC 6724845717472416269')
    const m = d.content.materials.audios[0]
    expect([m.name, m.music_id, m.type, m.category_name]).toEqual(['Vui', 'm-Vui', 'music', 'Tiếp thị'])
    // hai đoạn không liền nhau → cắt thẳng và báo
    const g = make(SEC)
    expect(g.content.materials.transitions).toEqual([])
    expect(g.notes.join()).toContain('cắt thẳng')
  })
})

describe('chữ theo kho CapCut', () => {
  it('hiệu ứng chữ + phông + giọng hay dùng; chuyển cảnh cùng kiểu thì xoay vòng', () => {
    const anim = (id: string, name: string, o = {}) => ({ id, resource_id: id, type: 'in', material_type: 'sticker', name, path: `C:/kho/${id}`, duration: 500_000, request_id: 'bí mật', ...o })
    const lib = mergeUses(
      [
        usesOf({
          materials: {
            audios: [{ type: 'text_to_audio', name: 'x...', path: 'a', tone_type: 'Nguồn nhỏ ngọt ngào' }],
            material_animations: [{ animations: [anim('7229621702668325378', 'Khắc laser'), anim('9', 'Máy chữ', { type: 'caption' }), anim('8', 'Trượt', { material_type: 'video' })] }],
            texts: [{ font_path: 'C:/f/A.ttf' }, { font_path: 'C:/f/B.otf' }, { font_path: 'C:/f/B.otf' }],
            transitions: ['6724845717472416269', '7530461967044185360'].map((id) => ({ name: id, effect_id: id, path: id, duration: 1 })),
          },
        }),
      ],
      () => true,
    )
    expect([lib.textIn.map((a) => a.name), lib.fonts, lib.voices]).toEqual([['Khắc laser'], ['C:/f/B.otf', 'C:/f/A.ttf'], ['Nguồn nhỏ ngọt ngào']])
    expect(JSON.stringify(lib)).not.toContain('bí mật')
    expect([0, 1, 2].map((t) => nearTransition(lib.transitions, 'fade', t)?.id)).toEqual(['6724845717472416269', '7530461967044185360', '6724845717472416269'])
    const d = buildDraft(project([track('text', 'title', [text({ animationIn: { type: 'pop', duration: 300_000 } })])]), { id: () => `ID${++n}`, path: () => null, font: () => ({ path: 'C:/f.ttf', width: (s) => s.length * 0.5, covers: () => true }), textIn: (t) => nearTextAnimation(lib.textIn, t) })
    const [s] = segs(d, 'text')
    const [a] = d.content.materials.material_animations.find((m: any) => s.extra_material_refs.includes(m.id)).animations
    expect([a.name, a.duration, a.start]).toEqual(['Khắc laser', 500_000, 0])
    // có hiệu ứng CapCut thì không chồng thêm phóng to bằng keyframe
    expect(keysOf(s, 'KFTypeScaleX')).toBeUndefined()
    expect(s.clip.scale.x).toBe(1)
  })
  it('hai dòng chia đều, không rớt một chữ xuống dòng cuối', () => {
    const d = convert(project([track('text', 'title', [text({ text: 'Mỗi kiểu tóc một đầu sấy riêng', style: { ...STYLE, fontSize: 90, maxWidth: 0.95 } })])]))
    const lines = JSON.parse(matOf(d, 'texts', segs(d, 'text')[0]).content).text.split('\n')
    expect(lines).toHaveLength(2)
    expect(Math.abs(lines[0].length - lines[1].length)).toBeLessThan(9)
  })
})

describe('giọng CapCut', () => {
  const HOOK = 'Cùng một chiếc máy sấy, mỗi mái tóc lại cần một đầu sấy khác nhau.'
  const BODY = 'Tóc xoăn thì chọn đầu khuếch tán. Nâng nhẹ phần đuôi tóc để sấy. Giá 1.500 đồng thôi!'
  const tts = (name: string, start: number, i: number) => ({ mat: { id: `a${i}`, type: 'text_to_audio', name, path: `##_draftpath_placeholder_0E-1_##/textReading/${i}.wav` }, seg: { material_id: `a${i}`, target_timerange: { start: start * SEC, duration: SEC } } })
  const content = (xs: ReturnType<typeof tts>[]) => ({ materials: { audios: xs.map((x) => x.mat) }, tracks: [{ segments: xs.map((x) => x.seg) }] })

  it('tách câu: đúng chữ, không tách số; dự án lời đọc mỗi câu một dòng, không chồng nhau', () => {
    expect(voiceChunks(BODY)).toEqual(['Tóc xoăn thì chọn đầu khuếch tán.', 'Nâng nhẹ phần đuôi tóc để sấy.', 'Giá 1.500 đồng thôi!'])
    expect(voiceChunks('Khô rồi? Đúng thế, tóc đã khô hẳn.')).toHaveLength(1)
    for (const t of [HOOK, BODY, 'Không có dấu chấm']) expect(voiceChunks(t).join(' ')).toBe(t)
    const p = ProjectSchema.parse(voiceProject('Giọng đọc - thử', voiceChunks(`${HOOK} ${BODY}`)))
    const d = buildDraft(p, { id: () => `ID${++n}`, path: () => null, rawText: true, font: () => ({ path: 'C:/f.ttf', width: (s) => s.length * 0.5, covers: () => true }) })
    expect(segs(d, 'text').map((s: any) => JSON.parse(matOf(d, 'texts', s).content).text)).toEqual(voiceChunks(`${HOOK} ${BODY}`))
    expect(d.content.tracks).toHaveLength(1)
  })
  it('nhận file giọng theo 10 chữ đầu + vị trí; thiếu câu thì biết câu nào; tên lạ thì theo thứ tự', () => {
    const chunks = ['Muốn tóc suôn mượt, dùng đầu thẳng.', 'Muốn tóc bồng bềnh, lắp đầu phồng.', 'Lưu lại để thử nhé!']
    const at = chunkStarts(chunks)
    const two = [tts('Muốn tóc b...', at[1], 1), tts('Muốn tóc s...', at[0], 0)]
    expect(voicesIn(content(two), 'D:\\nháp', chunks, () => true)).toEqual(['D:/nháp/textReading/0.wav', 'D:/nháp/textReading/1.wav', null])
    const odd = [tts('?', at[2], 2), tts('?', at[0], 0), tts('?', at[1], 1)]
    expect(voicesIn(content(odd), 'D:/n', chunks, () => true)).toEqual([0, 1, 2].map((i) => `D:/n/textReading/${i}.wav`))
    expect(voicesIn(content(two), 'D:/n', chunks, () => false)).toEqual([null, null, null])
    expect(voicesIn(null, 'D:/n', chunks)).toEqual([null, null, null])
  })
  it('(0.12) tự bấm: bận thì thử lại, bấm xong không bấm lần hai, nhầm giọng / tốn điểm thì ghi chú', async () => {
    const bins = { ffmpeg: ffmpegPath as unknown as string, ffprobe: '', major: 6, version: '6', probeVersion: '6' }
    const folder = join(dir, 'giong-auto')
    mkdirSync(join(folder, 'textReading'), { recursive: true })
    const chunks = voiceChunks(BODY)
    chunks.forEach((_, i) => writeFileSync(join(folder, 'textReading', `${i}.wav`), 'x'))
    const save = (k: number) => writeFileSync(join(folder, 'draft_content.json'), JSON.stringify(content(chunks.slice(0, k).map((c, i) => ({ ...tts(`${c.slice(0, 10)}...`, chunkStarts(chunks)[i], i), tone_type: 'Diana' })))))
    save(0)
    let runs = 0
    let closed = 0
    const auto = { voice: 'Nguồn nhỏ ngọt ngào', run: async () => { if (++runs === 1) throw new Error('bận'); save(chunks.length); return { credits: true } }, close: async () => void closed++, again: () => true }
    const c = capcutTts({ bins, indexFile: join(dir, 'giong-auto.json'), pollMs: 5, auto, create: async (p) => ({ name: p.name, folder, opened: false }) })
    await c.prepare!([BODY], { name: 'x' })
    expect([runs, closed]).toEqual([2, 1])
    expect(c.notes!.join()).toContain('tốn điểm')
    // hỏng hẳn → quay về cách bấm tay, có nói lý do
    save(0)
    const said: string[] = []
    const bad = { ...auto, run: async () => { throw new Error('không thấy nút') }, again: () => false }
    await expect(capcutTts({ bins, indexFile: join(dir, 'giong-auto.json'), pollMs: 5, waitMs: 40, auto: bad, create: async (p) => ({ name: p.name, folder, opened: false }) }).prepare!([BODY], { name: 'x', say: (m) => void said.push(m) })).rejects.toThrow('chạy lại')
    expect(said.join()).toContain('không thấy nút')
  })
  it('chờ đủ câu rồi ghép (FFmpeg thật): mốc chữ khớp từng câu; chạy lại dùng tiếp dự án cũ; xoá dự án thì báo', async () => {
    const bins = { ffmpeg: ffmpegPath as unknown as string, ffprobe: '', major: 6, version: '6', probeVersion: '6' }
    const folder = join(dir, 'giong')
    mkdirSync(join(folder, 'textReading'), { recursive: true })
    const chunks = [...voiceChunks(HOOK), ...voiceChunks(BODY)]
    const at = chunkStarts(chunks)
    // mỗi câu: 0,3 s im lặng, tiếng 1 s, 0,7 s im lặng
    chunks.forEach((_, i) => execFileSync(bins.ffmpeg, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=300:d=1', '-af', 'adelay=300,apad=pad_dur=0.7', join(folder, 'textReading', `${i}.wav`)]))
    const save = (k: number) => writeFileSync(join(folder, 'draft_content.json'), JSON.stringify(content(chunks.slice(0, k).map((c, i) => tts(`${c.slice(0, 10)}...`, at[i], i)))))
    save(2)
    let made = 0
    const said: string[] = []
    const make = () => capcutTts({ bins, indexFile: join(dir, 'giong.json'), pollMs: 20, favorites: ['Nguồn nhỏ ngọt ngào'], create: async (p) => (made++, { name: p.name, folder, opened: false }) })
    const c = make()
    await c.prepare!([HOOK, BODY], { name: 'Sấy tóc', say: (m) => void (said.push(m), save(4)) })
    expect(said.join()).toContain('2/4')
    const r = await c.synthesize(BODY, join(dir, 'than'))
    const words = r.words!
    expect(words.map((w) => w.text).join(' ')).toBe(BODY)
    // câu 2 bắt đầu ngay sau câu 1 (~1,1 s), khoảng lặng thừa đã bỏ
    const second = words.find((w) => w.text === 'Nâng')!
    expect(second.start).toBeGreaterThan(1.0)
    expect(second.start).toBeLessThan(1.4)
    expect((await speechBounds(bins, r.path)).durationSec).toBeLessThan(4)
    await make().prepare!([HOOK, BODY], { name: 'Sấy tóc' })
    expect(made).toBe(1)
    const stop = new AbortController()
    save(1)
    setTimeout(() => stop.abort(), 60)
    await expect(make().prepare!([HOOK, BODY], { name: 'x', signal: stop.signal })).rejects.toThrow('Đã huỷ')
    await expect(capcutTts({ bins, indexFile: join(dir, 'giong.json'), pollMs: 5, waitMs: 20, create: async () => ({ name: '', folder, opened: false }) }).prepare!([HOOK, BODY], { name: 'x' })).rejects.toThrow('chạy lại')
  })
})

describe('phông', () => {
  it('nhận ra họ phông qua tiền tố Việt hoá và tên độ đậm', () => {
    expect(familyKey('SVN-Montserrat Black')).toBe('montserrat')
    expect(familyKey('Be Vietnam Pro ExtraBold')).toBe('bevietnampro')
  })
  it.skipIf(process.platform !== 'win32')('đo được phông Windows, đủ dấu tiếng Việt, báo phông bị thay', () => {
    const m = readMetrics(join(process.env.WINDIR!, 'Fonts', 'arial.ttf'))
    expect(m.width('A')).toBeCloseTo(0.667, 2)
    expect(m.covers('Đồ chiên khô ữợệẵ')).toBe(true)
    const f = fontBook(windowsFontDirs()).pick('"Không Có Phông Này", Arial', 900, 'Đồ chiên')
    expect(f.replaced).toBe('Không Có Phông Này')
    expect(existsSync(f.path)).toBe(true)
  })
})
