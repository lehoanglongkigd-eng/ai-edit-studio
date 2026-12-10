/**
 * «EDIT THEO MẪU» — tài nguyên + áp nhạc / SFX: chọn bài giống mẫu (nhịp gấp đôi / nửa, năng lượng, độ sáng, mood),
 * tải từ Openverse (fetch giả, không gọi mạng) giữ bài giống nhất + xoá bài thừa, SFX theo câu tìm (lọc nguồn
 * Freesound), lỗi từng mục không chặn mục khác; điểm vào bài canh đoạn bùng nổ; mốc SFX + chèn SFX trên dự án.
 */
import { existsSync } from 'node:fs'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ProbeResult } from '@shared/ipc'
import type { MusicFeatures } from '@shared/music-mood'
import type { Project } from '@shared/schema/project'
import type { SampleProfile, SfxRule } from '@shared/schema/sample'
import { EditingStyleSchema, type EditingStyle } from '@shared/schema/style'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
import { assetFromProbe, createAudioClip, createProject, createTextClip, createTrack, createVideoClip } from '@shared/timeline/factory'
import type { FfmpegBins } from '../src/main/media/ffmpeg'
import { applySampleMusic, applySampleSfx, musicInPoint, sfxAnchors, type ApplySampleDeps } from '../src/main/sample/apply'
import { fetchSampleAssets, musicDistance, resolveSampleMusic, type SampleAssetDeps } from '../src/main/sample/assets'
import { downloadGoogleFont, listGoogleFonts, parseGoogleCss, validFamily, withGoogleFamily } from '../src/main/sample/fonts-google'

const US = 1_000_000
const BINS = { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' } as unknown as FfmpegBins
const ROOT = join(tmpdir(), `nsv-sample-assets-${process.pid}`)

function sample(over: Partial<SampleProfile> = {}): SampleProfile {
  return {
    v: 1,
    createdAt: '2026-12-08T10:00:00.000Z',
    name: 'Mẫu thử',
    summary: '',
    sources: [],
    texts: [],
    music: { present: true, bpm: 120, energy: 0.8, brightness: 0.6, mood: 'happy', query: 'upbeat pop', dropSec: 5, cutsOnBeat: 0.8, underVoiceDb: 10, choice: 'match-free' },
    sfx: { rules: [], perMinute: 0 },
    pacing: { medianShotSec: 2, shotCount: 4 },
    transitions: [],
    zoom: { punchIn: false, slowZoom: false, shake: false },
    color: { stats: null, look: 'none' },
    loudnessLufs: null,
    assets: [],
    costUsd: 0,
    ...over,
  } as SampleProfile
}

const styleWith = (s: SampleProfile): EditingStyle => EditingStyleSchema.parse({ ...structuredClone(BUILTIN_STYLES[0]), sample: s })

function features(bpm: number, energy: number, brightness: number): MusicFeatures {
  return { v: 1, durationSec: 120, bpm, beats: [], barSec: 0, downbeats: [], loudness: [], energy, brightness, dynamics: 0.3, peak: { start: 40, end: 56 }, endSec: 120, naturalEnd: true }
}

/** kết quả thô Openverse tối thiểu */
function ov(id: string, o: Record<string, unknown> = {}): Record<string, unknown> {
  return { id, title: `Bài ${id}`, url: `https://cdn.example.org/${id}.mp3`, creator: 'Tác giả', license: 'cc0', license_version: '1.0', duration: 120_000, filetype: 'mp3', category: 'music', ...o }
}

/** fetch giả: tìm (theo q) + tải (trả vài KB âm thanh giả); ghi lại URL đã gọi */
function fakeOpenverse(results: Record<string, Record<string, unknown>[]>, opts: { failDownload?: string[] } = {}): { fetchImpl: typeof fetch; calls: string[] } {
  const calls: string[] = []
  const fetchImpl = (async (url: string | URL | Request) => {
    const u = String(url)
    calls.push(u)
    if (u.startsWith('https://api.openverse.org/')) {
      const q = new URL(u).searchParams.get('q') ?? ''
      const list = results[q] ?? []
      return new Response(JSON.stringify({ result_count: list.length, results: list }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (opts.failDownload?.some((x) => u.includes(x))) return new Response('lỗi', { status: 500 })
    return new Response(new Uint8Array(4096).fill(7), { status: 200, headers: { 'content-type': 'audio/mpeg' } })
  }) as typeof fetch
  return { fetchImpl, calls }
}

beforeAll(async () => {
  await mkdir(ROOT, { recursive: true })
})
afterAll(async () => {
  await rm(ROOT, { recursive: true, force: true })
})

describe('chọn nhạc giống mẫu', () => {
  it('nhịp gấp đôi / nửa coi như giống; năng lượng, độ sáng, mood cộng thêm khoảng cách', () => {
    const t = { bpm: 120, energy: 0.8, brightness: 0.6, mood: 'happy' }
    expect(musicDistance(t, { bpm: 120, energy: 0.8, brightness: 0.6, mood: 'happy' })).toBe(0)
    expect(musicDistance(t, { bpm: 60, energy: 0.8, brightness: 0.6, mood: 'happy' })).toBe(0)
    expect(musicDistance(t, { bpm: 240, energy: 0.8, brightness: 0.6 })).toBe(0)
    expect(musicDistance(t, { bpm: 120, energy: 0.8, brightness: 0.6, mood: 'calm' })).toBe(0.3)
    const near = musicDistance(t, { bpm: 124, energy: 0.75, brightness: 0.6 })
    const far = musicDistance(t, { bpm: 90, energy: 0.3, brightness: 0.2 })
    expect(near).toBeLessThan(far)
  })

  it('điểm vào bài: đoạn bùng nổ rơi đúng giây như mẫu, dời theo số nguyên nhịp; thiếu dữ liệu / quá sát cuối → 0', () => {
    expect(musicInPoint(40, 8.4, 120, 180)).toBe(31.5) // 31,6 s → 63 nhịp × 0,5 s
    expect(musicInPoint(40, 8.4, undefined, 180)).toBe(31.6)
    expect(musicInPoint(undefined, 8.4, 120, 180)).toBe(0)
    expect(musicInPoint(40, undefined, 120, 180)).toBe(0)
    expect(musicInPoint(5, 8.4, 120, 180)).toBe(0) // drop của bài đến sớm hơn mẫu → vào từ đầu
    expect(musicInPoint(118, 2, 120, 120)).toBe(0) // vào quá sát cuối bài
  })
})

describe('tải tài nguyên của mẫu (Openverse giả)', () => {
  it('nhạc: tải 3 bài, giữ bài giống nhất, xoá bài thừa + giấy phép; SFX theo câu tìm (lọc nguồn Freesound) → cập nhật luật', async () => {
    const dir = join(ROOT, 'fetch1')
    const musicDir = join(dir, 'music')
    const sfxDir = join(dir, 'sfx')
    await mkdir(sfxDir, { recursive: true })
    const { fetchImpl, calls } = fakeOpenverse({
      'upbeat pop': [ov('a1'), ov('a2', { license: 'by', license_version: '4.0', attribution: '"Bài a2" by Tác giả, CC BY 4.0' }), ov('a3'), ov('a4')],
      riser: [ov('s1', { category: null, duration: 3_000, title: 'Riser lên' })],
    })
    // a2 giống mẫu nhất (120 BPM, năng lượng 0,8), a1 / a3 lệch
    const feats: Record<string, MusicFeatures> = { a1: features(90, 0.3, 0.2), a2: features(121, 0.78, 0.6), a3: features(150, 0.5, 0.9) }
    const analyzed: string[] = []
    const progress: string[] = []
    const d: SampleAssetDeps = {
      bins: BINS,
      musicDir,
      sfxDir,
      fetchImpl,
      analyze: async (f) => {
        analyzed.push(f)
        const id = /\[ov-(\w+)\]/.exec(f)?.[1] ?? ''
        return feats[id] ?? features(100, 0.5, 0.5)
      },
      progress: (p) => progress.push(`${p.state}:${p.key}`),
    }
    const riser: SfxRule = { trigger: 'before-drop', sfx: { kind: 'openverse', id: '', name: 'riser', query: 'riser', fallbackId: 'riser' }, offsetSec: -2, every: 1, gainDb: -6, label: 'riser', enabled: true }
    const s = sample({
      sfx: { rules: [riser], perMinute: 4 },
      assets: [
        { kind: 'sfx', key: 'sfx:riser', name: 'SFX «riser»', source: 'Freesound (Openverse)', status: 'needed' },
        { kind: 'music', key: 'music:match-free', name: 'Nhạc miễn phí giống mẫu', source: 'Openverse', status: 'needed' },
        { kind: 'font', key: 'font:Bungee', name: 'Bungee', source: 'Google Fonts', status: 'needed' },
      ],
    })
    const r = await fetchSampleAssets(styleWith(s), ['sfx:riser', 'music:match-free'], d)
    const out = r.style.sample!
    // nhạc: bài a2, giấy phép CC BY + ghi nguồn
    expect(out.music!.track).toMatchObject({ title: 'Bài a2', license: 'CC BY', attribution: '"Bài a2" by Tác giả, CC BY 4.0' })
    expect(out.music!.choice).toBe('match-free')
    expect(existsSync(out.music!.track!.path)).toBe(true)
    expect(analyzed).toHaveLength(3) // chỉ tải + đo 3 bài
    const left = (await readdir(join(musicDir, 'openverse'))).filter((f) => !f.startsWith('.'))
    expect(left.filter((f) => f.endsWith('.mp3'))).toHaveLength(1)
    expect(left.filter((f) => f.endsWith('.license.json'))).toHaveLength(1)
    // SFX: luật openverse có file + giấy phép; tìm theo nguồn Freesound, không lọc category
    const sfx = out.sfx!.rules[0].sfx
    expect(sfx.path && existsSync(sfx.path)).toBe(true)
    expect(sfx).toMatchObject({ id: 's1', license: 'CC0', query: 'riser', fallbackId: 'riser' })
    const sfxSearch = new URL(calls.find((u) => u.includes('q=riser'))!)
    expect(sfxSearch.searchParams.get('source')).toBe('freesound')
    expect(sfxSearch.searchParams.get('category')).toBeNull()
    expect(new URL(calls.find((u) => u.includes('q=upbeat'))!).searchParams.get('category')).toBe('music')
    // trạng thái + tiến độ; phông không được tick → giữ nguyên
    expect(out.assets.map((a) => a.status)).toEqual(['downloaded', 'downloaded', 'needed'])
    expect([...new Set(progress)]).toEqual(['start:sfx:riser', 'done:sfx:riser', 'start:music:match-free', 'done:music:match-free'])
    expect(progress.filter((x) => x === 'start:music:match-free').length).toBeGreaterThan(3) // tìm → tải bài 1/3 → đo… (tiến độ chi tiết)
    expect(r.warnings).toEqual([])
    // bản gốc không bị sửa
    expect(s.assets[0].status).toBe('needed')
  })

  it('lỗi từng mục không chặn mục khác: SFX không tìm thấy → «failed» + cảnh báo; phông chưa hỗ trợ → «failed»', async () => {
    const dir = join(ROOT, 'fetch2')
    await mkdir(join(dir, 'sfx'), { recursive: true })
    const { fetchImpl } = fakeOpenverse({ 'upbeat pop': [ov('b1')] })
    const s = sample({
      assets: [
        { kind: 'sfx', key: 'sfx:cash register', name: 'SFX «cash register»', source: 'Freesound (Openverse)', status: 'needed' },
        { kind: 'font', key: 'font:Bungee', name: 'Bungee', source: 'Google Fonts', status: 'needed' },
        { kind: 'music', key: 'music:match-free', name: 'Nhạc', source: 'Openverse', status: 'needed' },
      ],
    })
    const r = await fetchSampleAssets(styleWith(s), ['sfx:cash register', 'font:Bungee', 'music:match-free'], { bins: BINS, musicDir: join(dir, 'music'), sfxDir: join(dir, 'sfx'), fetchImpl, analyze: async () => features(120, 0.8, 0.6) })
    expect(r.style.sample!.assets.map((a) => a.status)).toEqual(['failed', 'failed', 'downloaded'])
    expect(r.warnings).toHaveLength(2)
    expect(r.warnings[0]).toMatch(/cash register/)
    expect(r.style.sample!.music!.track?.title).toBe('Bài b1')
  })

  it('huỷ → dừng ngay, báo «Đã huỷ»', async () => {
    const ac = new AbortController()
    ac.abort()
    const s = sample({ assets: [{ kind: 'music', key: 'music:match-free', name: 'Nhạc', source: 'Openverse', status: 'needed' }] })
    await expect(fetchSampleAssets(styleWith(s), ['music:match-free'], { bins: BINS, musicDir: ROOT, sfxDir: ROOT, analyze: async () => features(1, 1, 1), signal: ac.signal })).rejects.toThrow(/huỷ/)
  })

  it('lúc dựng: bài đã tải / bài giống nhất trong kho / không có gì → null', async () => {
    const file = join(ROOT, 'da-tai.mp3')
    await writeFile(file, 'x')
    const s1 = styleWith(sample({ music: { ...sample().music!, track: { path: file, title: 'Đã tải' } } }))
    expect(await resolveSampleMusic(s1, { bins: BINS, samplesDir: ROOT })).toMatchObject({ path: file, title: 'Đã tải' })
    const s2 = styleWith(sample({ music: { ...sample().music!, track: { path: join(ROOT, 'mat.mp3'), title: 'Mất file' } } }))
    expect(await resolveSampleMusic(s2, { bins: BINS, samplesDir: ROOT })).toBeNull()
    const lib = [
      { path: file, title: 'Chậm buồn', durationSec: 120, bpm: 70, mood: 'sad', scores: {}, source: 'library', naturalEnd: true, energy: 0.2, brightness: 0.3 },
      { path: file, title: 'Sôi động', durationSec: 120, bpm: 122, mood: 'happy', scores: {}, source: 'library', naturalEnd: true, energy: 0.8, brightness: 0.6 },
      { path: file, title: 'Quá ngắn', durationSec: 10, bpm: 120, mood: 'happy', scores: {}, source: 'library', naturalEnd: true, energy: 0.8, brightness: 0.6 },
    ] as never
    const s3 = styleWith(sample({ music: { ...sample().music!, choice: 'library' } }))
    expect(await resolveSampleMusic(s3, { bins: BINS, samplesDir: ROOT, library: async () => lib })).toMatchObject({ title: 'Sôi động' })
    const s4 = styleWith(sample({ music: { ...sample().music!, choice: 'sample-original' } })) // không có clip «của tôi»
    expect(await resolveSampleMusic(s4, { bins: BINS, samplesDir: ROOT })).toBeNull()
    // 0.9: «nhạc miễn phí giống mẫu» chưa tải (bỏ qua bước tải) → bài giống nhất trong kho, không để video câm nhạc
    expect(await resolveSampleMusic(s2, { bins: BINS, samplesDir: ROOT, library: async () => lib })).toMatchObject({ title: 'Sôi động', note: expect.stringMatching(/chưa tải bài giống mẫu/) })
    expect(await resolveSampleMusic(s2, { bins: BINS, samplesDir: ROOT, library: async () => [] })).toBeNull()
  })
})

// ───────── áp nhạc + SFX lên dự án ─────────

/** dự án 8 s: 4 cảnh 2 s, tít «Giá 199k» ở 1 s, phụ đề ở 0,5 s; nhạc AI; một SFX bạn tự thêm ở 4,1 s */
function project(): { p: Project; files: Record<string, string> } {
  const p = createProject({ aspectRatio: '9:16' })
  const vid = assetFromProbe(join(ROOT, 'v.mp4'), 'video', { duration: 30 * US, hasAudio: false, hasVideo: true })
  const oldMusic = assetFromProbe(join(ROOT, 'cu.mp3'), 'audio', { duration: 60 * US, hasAudio: true, hasVideo: false })
  const mySfx = assetFromProbe(join(ROOT, 'cua-toi.wav'), 'audio', { duration: 500_000, hasAudio: true, hasVideo: false })
  p.assets.push(vid, oldMusic, mySfx)
  const main = createTrack('video', 'main')
  for (let i = 0; i < 4; i++) main.clips.push(createVideoClip(vid, i * 2 * US, { duration: 2 * US, sourceIn: i * 2 * US }))
  const text = createTrack('text', 'subtitle')
  text.clips.push(createTextClip('Giá 199k', 1 * US, { kind: 'title', duration: 2 * US }), createTextClip('xin chào', 500_000, { kind: 'subtitle', duration: US }))
  const sfx = createTrack('audio', 'sfx')
  sfx.clips.push(createAudioClip(mySfx, 4_100_000, { duration: 500_000 }), createAudioClip(mySfx, 6 * US, { duration: 500_000, ai: { generated: true, runId: 'cu' } }))
  const music = createTrack('audio', 'music')
  music.clips.push(createAudioClip(oldMusic, 0, { duration: 8 * US, ai: { generated: true, runId: 'cu' } }))
  p.tracks.push(main, text, sfx, music)
  return { p, files: {} }
}

describe('áp nhạc + SFX theo mẫu', () => {
  const whoosh = join(ROOT, 'whoosh.wav')
  const pop = join(ROOT, 'pop.wav')
  const newSong = join(ROOT, 'bai-moi.mp3')
  const durations: Record<string, number> = { [whoosh]: 400_000, [pop]: 300_000, [newSong]: 100 * US }
  const probe = async (path: string): Promise<ProbeResult> => ({ path, kind: 'audio', meta: { duration: durations[path] ?? US, hasAudio: true, hasVideo: false } })
  const deps: ApplySampleDeps = { bins: BINS, probe, sfx: async (id) => (id === 'pop' ? pop : whoosh), runId: 'mau' }
  beforeAll(async () => {
    for (const f of [whoosh, pop, newSong]) await writeFile(f, 'x')
  })

  it('mốc SFX: cắt cảnh, tít hiện, chữ có số / giá, đầu / cuối, trước đoạn bùng nổ', () => {
    const { p } = project()
    const s = sample()
    expect(sfxAnchors(p, 'cut', s)).toEqual([2 * US, 4 * US, 6 * US])
    expect(sfxAnchors(p, 'title-in', s)).toEqual([US])
    expect(sfxAnchors(p, 'number', s)).toEqual([US])
    expect(sfxAnchors(p, 'subtitle-in', s)).toEqual([500_000])
    expect(sfxAnchors(p, 'video-start', s)).toEqual([0])
    expect(sfxAnchors(p, 'end', s)).toEqual([8 * US])
    expect(sfxAnchors(p, 'before-drop', s)).toEqual([5 * US]) // đoạn bùng nổ của mẫu
    expect(sfxAnchors(p, 'drop', s, 3 * US)).toEqual([3 * US]) // ưu tiên đoạn bùng nổ của bài đang dùng
  })

  it('SFX: thay SFX do AI chèn, giữ SFX bạn tự thêm, mỗi N mốc, cách nhau ≥ 0,25 s, âm lượng theo dB, âm thay thế khi chưa tải', async () => {
    const { p } = project()
    const rules: SfxRule[] = [
      { trigger: 'cut', sfx: { kind: 'builtin', id: 'whoosh', name: 'Whoosh' }, offsetSec: -0.1, every: 1, gainDb: -6, label: 'whoosh mỗi lần cắt', enabled: true },
      { trigger: 'title-in', sfx: { kind: 'openverse', id: '', name: 'pop', query: 'pop', fallbackId: 'pop' }, offsetSec: 0, every: 1, gainDb: 0, label: 'pop khi tít hiện', enabled: true },
      { trigger: 'number', sfx: { kind: 'builtin', id: 'ding', name: 'Ding' }, offsetSec: 0.1, every: 1, gainDb: 0, label: 'ding', enabled: true }, // trùng tít (cách 0,1 s) → bỏ
      { trigger: 'end', sfx: { kind: 'builtin', id: 'boom', name: 'Boom' }, offsetSec: 0, every: 1, gainDb: 0, label: 'boom cuối', enabled: false },
    ]
    const n = await applySampleSfx(p, sample({ sfx: { rules, perMinute: 10 } }), deps)
    const clips = p.tracks.find((t) => t.role === 'sfx')!.clips
    const starts = clips.map((c) => c.start)
    // whoosh 1,9 / 5,9 (3,9 bỏ: SFX của bạn ở 4,1 chỉ cách 0,2 s) · pop 1,0 · ding 1,1 bỏ (quá sát pop)
    expect(starts).toEqual([US, 1_900_000, 4_100_000, 5_900_000])
    expect(n).toBe(3)
    expect(clips.filter((c) => !c.ai?.generated)).toHaveLength(1) // SFX bạn tự thêm còn nguyên
    expect(clips.some((c) => c.ai?.runId === 'cu')).toBe(false) // SFX AI cũ đã thay
    const w = clips.find((c) => c.start === 1_900_000)!
    expect(w.type === 'audio' && w.volume).toBe(0.5) // −6 dB
    expect(w.duration).toBe(400_000)
    const popAsset = p.assets.find((a) => a.path === pop)
    expect(popAsset).toBeTruthy() // luật openverse chưa tải → âm có sẵn thay thế
  })

  it('SFX mỗi 2 lần cắt; chưa có track SFX thì tạo trước track nhạc', async () => {
    const { p } = project()
    p.tracks = p.tracks.filter((t) => t.role !== 'sfx')
    const rules: SfxRule[] = [{ trigger: 'cut', sfx: { kind: 'builtin', id: 'whoosh', name: 'Whoosh' }, offsetSec: 0, every: 2, gainDb: 0, label: 'whoosh', enabled: true }]
    expect(await applySampleSfx(p, sample({ sfx: { rules, perMinute: 5 } }), deps)).toBe(2)
    const roles = p.tracks.map((t) => t.role)
    expect(roles.indexOf('sfx')).toBe(roles.indexOf('music') - 1)
    expect(p.tracks.find((t) => t.role === 'sfx')!.clips.map((c) => c.start)).toEqual([2 * US, 6 * US])
  })

  it('SFX dài vướng SFX kế tiếp → sang track SFX thứ hai, không đè nhau trên cùng track', async () => {
    const { p } = project()
    p.tracks = p.tracks.filter((t) => t.role !== 'sfx')
    // whoosh dài 0,4 s mỗi lần cắt + pop 0,2 s sau mỗi lần cắt → chồng nhau
    const rules: SfxRule[] = [
      { trigger: 'cut', sfx: { kind: 'builtin', id: 'whoosh', name: 'Whoosh' }, offsetSec: 0, every: 1, gainDb: 0, label: 'whoosh', enabled: true },
      { trigger: 'cut', sfx: { kind: 'builtin', id: 'pop', name: 'Pop' }, offsetSec: 0.3, every: 1, gainDb: 0, label: 'pop', enabled: true },
    ]
    expect(await applySampleSfx(p, sample({ sfx: { rules, perMinute: 10 } }), deps)).toBe(6)
    const sfxTracks = p.tracks.filter((t) => t.role === 'sfx')
    expect(sfxTracks.length).toBe(2)
    for (const t of sfxTracks) for (let i = 1; i < t.clips.length; i++) expect(t.clips[i].start).toBeGreaterThanOrEqual(t.clips[i - 1].start + t.clips[i - 1].duration)
    expect(sfxTracks.flatMap((t) => t.clips.map((c) => c.start)).sort((a, b) => a - b)).toEqual([2 * US, 2_300_000, 4 * US, 4_300_000, 6 * US, 6_300_000])
  })

  it('nhạc: thay nhạc AI bằng bài theo mẫu, canh đoạn bùng nổ; bài bạn tự đặt thì giữ nguyên', async () => {
    const { p } = project()
    const style = styleWith(sample())
    const pick = { path: newSong, title: 'Bài mới', note: 'nhạc miễn phí giống mẫu', dropSec: 40, bpm: 120 }
    expect(await applySampleMusic(p, style, pick, deps)).toBe(true)
    const mc = p.tracks.find((t) => t.role === 'music')!.clips
    expect(mc).toHaveLength(1)
    const c = mc[0]
    expect(c.type === 'audio' && p.assets.find((a) => a.id === c.assetId)?.path).toBe(newSong)
    expect(c.type === 'audio' && c.sourceIn).toBe(35 * US) // bùng nổ ở giây 40 của bài → giây 5 của video
    expect(c.duration).toBe(8 * US)
    expect(c.ai?.generated).toBe(true)
    // chạy lại với đúng bài → không đổi gì
    expect(await applySampleMusic(p, style, pick, deps)).toBe(false)
    // nhạc bạn tự đặt → giữ
    const { p: mine } = project()
    const m = mine.tracks.find((t) => t.role === 'music')!
    m.clips[0].ai = undefined
    expect(await applySampleMusic(mine, style, pick, deps)).toBe(false)
  })
})

// ───────── phông Google Fonts (fetch giả) ─────────

/** CSS2 API giả: bộ cyrillic / vietnamese / latin-ext / latin; phông biến thiên dùng chung file cho 400 + 700 */
function googleCss(family: string, o: { vietnamese?: boolean; weights?: string[] } = {}): string {
  const slug = family.toLowerCase().replace(/ /g, '')
  const subsets = ['cyrillic', ...(o.vietnamese === false ? [] : ['vietnamese']), 'latin-ext', 'latin']
  return (o.weights ?? ['400'])
    .flatMap((w) =>
      subsets.map(
        (sub) => `/* ${sub} */
@font-face {
  font-family: '${family}';
  font-style: normal;
  font-weight: ${w};
  font-display: swap;
  src: url(https://fonts.gstatic.com/s/${slug}/v1/${sub}.woff2) format('woff2');
  unicode-range: U+0000-00FF, U+0131;
}`,
      ),
    )
    .join('\n')
}

describe('phông Google Fonts', () => {
  it('đọc CSS2: bộ chữ, độ đậm, nghiêng, unicode-range; bỏ URL ngoài fonts.gstatic.com', () => {
    const faces = parseGoogleCss(`${googleCss('Bungee', { weights: ['400', '700'] })}\n/* latin */\n@font-face { font-family: 'X'; src: url(https://evil.example/x.woff2); }`)
    expect(faces).toHaveLength(8)
    expect(faces[1]).toMatchObject({ subset: 'vietnamese', family: 'Bungee', weight: '400', style: 'normal', unicodeRange: 'U+0000-00FF, U+0131' })
    expect(faces.every((f) => f.url.startsWith('https://fonts.gstatic.com/'))).toBe(true)
    expect(validFamily('Be Vietnam Pro')).toBe(true)
    expect(validFamily('../etc')).toBe(false)
    expect(withGoogleFamily("Anton, 'Bungee', Arial, sans-serif", 'Bungee')).toBe("'Bungee', Anton, Arial, sans-serif")
  })

  it('tải: thiếu độ đậm → thử lại mặc định; chỉ bộ vietnamese/latin/latin-ext; file chung chỉ tải 1 lần; đã có thì dùng lại', async () => {
    const dir = join(ROOT, 'gfonts')
    const calls: string[] = []
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url)
      calls.push(u)
      if (u.startsWith('https://fonts.googleapis.com/css2')) {
        expect((init?.headers as Record<string, string>)['User-Agent']).toMatch(/Chrome/)
        if (u.includes(':wght@')) return new Response('bad weight', { status: 400 })
        return new Response(googleCss('Bungee Inline'), { status: 200, headers: { 'content-type': 'text/css' } })
      }
      return new Response(new Uint8Array(2048).fill(1), { status: 200 })
    }) as typeof fetch
    const m = await downloadGoogleFont('Bungee Inline', { dir, fetchImpl })
    expect(m).toMatchObject({ family: 'Bungee Inline', license: 'SIL OFL', source: 'Google Fonts' })
    expect(m.faces.map((f) => f.subset)).toEqual(['vietnamese', 'latin-ext', 'latin'])
    expect(calls.filter((u) => u.includes('css2'))).toHaveLength(3) // 400;700;900 → 400;700 → mặc định
    expect(calls.filter((u) => u.includes('gstatic'))).toHaveLength(3)
    expect(calls.some((u) => u.includes('cyrillic'))).toBe(false)
    const listed = await listGoogleFonts(dir)
    expect(listed).toHaveLength(3)
    expect(listed[0]).toMatchObject({ family: 'Bungee Inline', weight: '400', style: 'normal' })
    expect(existsSync(listed[0].path)).toBe(true)
    expect((await readdir(dir)).filter((f) => f.startsWith('.'))).toEqual([]) // không còn thư mục tạm
    const n = calls.length
    await downloadGoogleFont('Bungee Inline', { dir, fetchImpl })
    expect(calls.length).toBe(n) // đã có → không tải lại
    // phông biến thiên: 400 / 700 / 900 chung một file mỗi bộ chữ
    const variable = (async (url: string | URL | Request) => {
      const u = String(url)
      if (u.includes('css2')) return new Response(googleCss('Inter Tight', { weights: ['400', '700', '900'] }), { status: 200 })
      return new Response(new Uint8Array(1024), { status: 200 })
    }) as typeof fetch
    const v = await downloadGoogleFont('Inter Tight', { dir, fetchImpl: variable })
    expect(v.faces).toHaveLength(9)
    expect(new Set(v.faces.map((f) => f.file)).size).toBe(3)
  })

  it('không có dấu tiếng Việt / không có phông / tên lạ → báo rõ, không để lại file', async () => {
    const dir = join(ROOT, 'gfonts-bad')
    const noVi = (async (url: string | URL | Request) => (String(url).includes('css2') ? new Response(googleCss('Lobster Two', { vietnamese: false }), { status: 200 }) : new Response(new Uint8Array(10), { status: 200 }))) as typeof fetch
    await expect(downloadGoogleFont('Lobster Two', { dir, fetchImpl: noVi })).rejects.toThrow(/tiếng Việt/)
    const none = (async () => new Response('nope', { status: 400 })) as unknown as typeof fetch
    await expect(downloadGoogleFont('Khong Co Phong', { dir, fetchImpl: none })).rejects.toThrow(/không có phông/)
    await expect(downloadGoogleFont('../../x', { dir, fetchImpl: none })).rejects.toThrow(/không hợp lệ/)
    expect(await listGoogleFonts(dir)).toEqual([])
  })

  it('tải phông của mẫu → phông Google đứng đầu font-family của mẫu + kiểu chữ phụ đề / tít của kiểu edit', async () => {
    const st = (fontFamily: string) => ({ ...structuredClone(BUILTIN_STYLES[0].text.subtitles.style), fontFamily })
    const s = sample({
      texts: [
        { role: 'subtitle', font: { seen: 'Bungee', family: 'Anton, sans-serif', source: 'google', googleFamily: 'Bungee' }, style: st('Anton, sans-serif'), position: 'bottom', animIn: 'pop', animInSec: 0.15, animOut: 'none', animOutSec: 0, highlight: 'none', note: '' },
        { role: 'title', font: { seen: 'Montserrat', family: 'Montserrat, sans-serif', source: 'bundled' }, style: st('Montserrat, sans-serif'), position: 'top', animIn: 'fade', animInSec: 0.3, animOut: 'fade', animOutSec: 0.3, highlight: 'none', note: '' },
      ] as SampleProfile['texts'],
      assets: [{ kind: 'font', key: 'font:Bungee', name: 'Bungee', source: 'Google Fonts', status: 'needed' }],
    })
    const style = styleWith(s)
    style.text.subtitles.style.fontFamily = 'Anton, sans-serif'
    const asked: string[] = []
    const r = await fetchSampleAssets(style, ['font:Bungee'], { bins: BINS, musicDir: ROOT, sfxDir: ROOT, analyze: async () => features(1, 1, 1) }, async (f) => {
      asked.push(f)
      return 'Bungee'
    })
    expect(asked).toEqual(['Bungee'])
    const out = r.style
    expect(out.sample!.assets[0].status).toBe('downloaded')
    expect(out.sample!.texts[0].style.fontFamily).toBe("'Bungee', Anton, sans-serif")
    expect(out.sample!.texts[0].font.family).toBe("'Bungee', Anton, sans-serif")
    expect(out.text.subtitles.style.fontFamily).toBe("'Bungee', Anton, sans-serif")
    expect(out.sample!.texts[1].style.fontFamily).toBe('Montserrat, sans-serif') // tít dùng phông có sẵn → giữ
  })
})
