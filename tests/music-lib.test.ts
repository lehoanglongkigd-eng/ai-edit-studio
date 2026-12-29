/**
 * Kiểm thử 0.6 — kho nhạc theo mood (phần main): đặc trưng nhạc bằng FFmpeg trên nhạc tự sinh (click/kick 120 BPM),
 * quét kho + mood gán tay, Openverse (fetch giả — KHÔNG gọi mạng thật) + tải file có giới hạn dung lượng + ghi công.
 * userData của app được giả lập bằng thư mục tạm (mock electron) → không đụng dữ liệu thật.
 */
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/schema/settings'
import type { TrackLicense } from '@shared/music-mood'
import { CancelledError, resolveFfmpeg, runFfmpegCapture, type FfmpegBins } from '../src/main/media/ffmpeg'
import { analyzeMusic, computeMusicFeatures, parseLoudnessLog } from '../src/main/music-lib/features'
import { moodCounts, musicLibraryFolders, scanMusicLibrary, setTrackMood } from '../src/main/music-lib/library'
import { attributionText, downloadOpenverseTrack, searchOpenverse, type OpenverseTrack } from '../src/main/music-lib/openverse'
import { musicDir } from '../src/main/music'

vi.mock('electron', async () => {
  const os = await import('node:os')
  const path = await import('node:path')
  const ud = path.join(os.tmpdir(), `nsv-musiclib-${process.pid}`)
  const stub = {}
  return {
    app: { getPath: () => ud },
    safeStorage: { isEncryptionAvailable: () => false },
    BrowserWindow: stub,
    ipcMain: { handle: () => undefined },
    session: stub,
    shell: stub,
    protocol: stub,
    dialog: stub,
    net: stub,
  }
})

const UD = join(tmpdir(), `nsv-musiclib-${process.pid}`)
const root = join(tmpdir(), `nsv-musiclib-media-${process.pid}`)
let bins: FfmpegBins

/** kick 55 Hz mỗi 0.5 s (nhấn mạnh mỗi 2 s = phách 1) + tick 3 kHz ở nửa phách */
const CLICK = (d: number): string =>
  `aevalsrc='(0.5+0.4*lt(mod(t,2),0.5))*sin(2*PI*55*t)*exp(-20*mod(t,0.5))+0.1*sin(2*PI*3000*t)*exp(-60*mod(t+0.25,0.5))':s=44100:d=${d}`

async function makeClick(out: string, d: number, af?: string): Promise<string> {
  await mkdir(join(out, '..'), { recursive: true })
  await runFfmpegCapture(bins, ['-loglevel', 'error', '-f', 'lavfi', '-i', CLICK(d), ...(af ? ['-af', af] : []), '-c:a', 'libmp3lame', '-b:a', '128k', out])
  return out
}

const F = {
  fade: join(root, 'synth', 'click120-fade.mp3'),
  cut: join(root, 'synth', 'click120-cut.mp3'),
  folder: join(root, 'folderA'),
}

beforeAll(async () => {
  await rm(UD, { recursive: true, force: true })
  bins = await resolveFfmpeg()
  await Promise.all([
    makeClick(F.fade, 120, 'afade=t=out:st=112:d=6,apad=pad_dur=1.5'), // 2 phút, nhỏ dần về im lặng
    makeClick(F.cut, 30.3), // bị cắt ngang giữa phách
    makeClick(join(musicDir(), 'Happy Ukulele Day.mp3'), 8),
    makeClick(join(F.folder, 'kich-tinh', 'track1.mp3'), 20),
    makeClick(join(F.folder, 'Calm Piano [ov-abc12345].mp3'), 10),
  ])
  const lic: TrackLicense = { code: 'by', title: 'Calm Piano', creator: 'Ann', url: 'https://creativecommons.org/licenses/by/4.0/', attribution: '"Calm Piano" by Ann is licensed under CC BY 4.0.' }
  await writeFile(join(F.folder, 'Calm Piano [ov-abc12345].mp3.license.json'), JSON.stringify({ v: 1, source: 'openverse', id: 'abc12345', title: 'Calm Piano', license: lic }))
  await writeFile(join(F.folder, 'notes.txt'), 'không phải nhạc')
  await writeFile(join(F.folder, '.an.mp3'), 'ẩn')
  await writeFile(join(F.folder, 'broken.mp3'), Buffer.alloc(3000, 7)) // hỏng → bỏ qua
}, 120_000)

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
  await rm(UD, { recursive: true, force: true })
})

const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
const diffs = (xs: number[]): number[] => xs.slice(1).map((x, i) => x - xs[i])

describe('đặc trưng nhạc (FFmpeg thật, nhạc tự sinh 120 BPM)', () => {
  it('đọc log ebur128/astats của FFmpeg 6 và 9', () => {
    const log = [
      '[Parsed_ebur128_2 @ 0x1] t: 0.0999773  TARGET:-23 LUFS    M:-120.7 S:-120.7     I: -70.0 LUFS       LRA:   0.0 LU',
      '[Parsed_ebur128_2 @ 0x1] t: 1.1        TARGET:-23 LUFS    M: -14.5 S: -15.2     I: -15.0 LUFS       LRA:   1.0 LU',
      '[Parsed_ebur128_2 @ 0x1] t: 121.4      TARGET:-23 LUFS    M:   nan S:-153.1     I: -24.1 LUFS       LRA:   1.0 LU',
      '[nsvhigh @ 0x2] RMS level dB: -47.543861',
      '[Parsed_ebur128_2 @ 0x1] Summary:',
      '  Integrated loudness:',
      '    I:         -24.1 LUFS',
      '    Threshold: -34.8 LUFS',
      '  Loudness range:',
      '    LRA:         6.5 LU',
      '[astats@nsvfull @ 0x3] RMS level dB: -20.790036',
    ].join('\n')
    const p = parseLoudnessLog(log)
    expect(p.frames.map((f) => f.m)).toEqual([-120, -14.5, -120])
    expect(p.integrated).toBeCloseTo(-24.1, 5)
    expect(p.lra).toBeCloseTo(6.5, 5)
    expect(p.highRmsDb).toBeCloseTo(-47.54, 2)
    expect(p.fullRmsDb).toBeCloseTo(-20.79, 2)
  })

  it('bài 2 phút nhỏ dần: ~120 BPM, phách cách ~0.5 s, phách mạnh đúng pha, hết tiếng trước khoảng lặng, tự kết', async () => {
    const t0 = performance.now()
    const f = await computeMusicFeatures(bins, F.fade)
    const ms = Math.round(performance.now() - t0)
    console.log(`[music-lib] computeMusicFeatures (2 phút mp3): ${ms} ms`)
    expect(ms).toBeLessThan(15000)
    expect(f.v).toBe(1)
    expect(f.durationSec).toBeGreaterThan(120.5)
    expect(f.durationSec).toBeLessThan(122.5)
    expect(Math.abs(f.bpm - 120)).toBeLessThan(1)
    expect(Math.abs(median(diffs(f.beats)) - 0.5)).toBeLessThan(0.02)
    expect(f.beats.length).toBeGreaterThan(220)
    // lưới không trôi: phách cuối vẫn trùng kick (bội số 0.5 s)
    for (const b of f.beats.filter((x) => x < 112)) expect(Math.abs(b - Math.round(b * 2) / 2)).toBeLessThan(0.03)
    expect(Math.abs(f.barSec - 2)).toBeLessThan(0.03)
    expect(Math.abs(median(diffs(f.downbeats)) - 2)).toBeLessThan(0.03)
    // kick nhấn mạnh ở các bội số 2 s → phách mạnh rơi đúng đó
    for (const d of f.downbeats.filter((x) => x < 110)) expect(Math.abs(d - Math.round(d / 2) * 2)).toBeLessThan(0.05)
    expect(f.endSec).toBeGreaterThan(112)
    expect(f.endSec).toBeLessThan(118.6)
    expect(f.naturalEnd).toBe(true)
    expect(f.loudness).toHaveLength(Math.ceil(f.durationSec))
    expect(Math.max(...f.loudness)).toBe(1)
    expect(f.loudness[119]).toBe(0)
    for (const k of ['energy', 'brightness', 'dynamics'] as const) {
      expect(f[k]).toBeGreaterThanOrEqual(0)
      expect(f[k]).toBeLessThanOrEqual(1)
    }
    expect(f.peak.start).toBeGreaterThanOrEqual(0)
    expect(f.peak.end).toBeLessThanOrEqual(f.endSec + 1e-6)
    expect(Math.abs(f.peak.end - f.peak.start - 16)).toBeLessThan(0.3)
    expect(f.beatConfidence).toBeGreaterThan(0.5)
  })

  it('bài bị cắt ngang: hết tiếng sát cuối file, KHÔNG tự kết', async () => {
    const f = await computeMusicFeatures(bins, F.cut)
    expect(Math.abs(f.bpm - 120)).toBeLessThan(1)
    expect(f.endSec).toBeGreaterThan(29.9)
    expect(f.endSec).toBeLessThanOrEqual(f.durationSec)
    expect(f.naturalEnd).toBe(false)
  })

  it('analyzeMusic có cache theo file (kind musicfeat)', async () => {
    const a = await analyzeMusic(bins, F.cut)
    expect(await analyzeMusic(bins, F.cut)).toEqual(a)
    // lần sau đọc đúng file đã ghi, không nghe lại: sửa số trong file thì kết quả đổi theo (đo bằng giây thì máy bận là trượt)
    const dir = join(UD, 'cache', 'musicfeat')
    const kept = (await readdir(dir)).filter((x) => x.endsWith('.json')).map((x) => join(dir, x))
    const old = await Promise.all(kept.map((f) => readFile(f, 'utf8')))
    const at = old.indexOf(JSON.stringify(a))
    expect(at).toBeGreaterThanOrEqual(0)
    await writeFile(kept[at], JSON.stringify({ ...a, bpm: 1 }))
    expect(await analyzeMusic(bins, F.cut)).toEqual({ ...a, bpm: 1 })
    await writeFile(kept[at], old[at])
  })
})

describe('kho nhạc: quét, mood tự nhận, mood gán tay', () => {
  it('musicLibraryFolders: kho của app trước, bỏ trùng/rỗng', () => {
    const s = { ...DEFAULT_SETTINGS, musicLibrary: { folders: [F.folder, F.folder, ''], online: true } }
    expect(musicLibraryFolders(s)).toEqual([musicDir(), F.folder])
    expect(musicLibraryFolders({ ...DEFAULT_SETTINGS, musicLibrary: undefined })).toEqual([musicDir()])
  })

  it('quét đệ quy, bỏ file ẩn/không phải nhạc/hỏng, đọc giấy phép, mood theo tên + thư mục', async () => {
    const prog: [number, number][] = []
    const tracks = await scanMusicLibrary(bins, [musicDir(), F.folder, join(root, 'khong-ton-tai')], { onProgress: (d, t) => prog.push([d, t]), concurrency: 2 })
    expect(prog[0]).toEqual([0, 4])
    expect(prog[prog.length - 1]).toEqual([4, 4])
    expect(tracks.map((t) => t.title).sort()).toEqual(['Calm Piano', 'Happy Ukulele Day', 'track1'])
    const by = Object.fromEntries(tracks.map((t) => [t.title, t]))
    expect(by['Happy Ukulele Day']).toMatchObject({ mood: 'happy', source: 'library' })
    expect(by.track1).toMatchObject({ mood: 'dramatic', source: 'folder' }) // thư mục "kich-tinh"
    expect(by['Calm Piano']).toMatchObject({ mood: 'calm', source: 'openverse' })
    expect(by['Calm Piano'].license?.code).toBe('by')
    expect(by.track1.manual).toBeUndefined()
    expect(Math.abs(by.track1.bpm - 120)).toBeLessThan(1)
    expect(by.track1.durationSec).toBeGreaterThan(19.5)
    const c = moodCounts(tracks)
    expect(c).toMatchObject({ happy: 1, dramatic: 1, calm: 1, epic: 0, news: 0, review: 0, daily: 0 })
  })

  it('setTrackMood: gán tay → quét lại thấy manual; null → bỏ gán; ghi nối tiếp không mất', async () => {
    const t1 = join(F.folder, 'kich-tinh', 'track1.mp3')
    const t2 = join(musicDir(), 'Happy Ukulele Day.mp3')
    await Promise.all([setTrackMood(t1, 'epic'), setTrackMood(t2, 'news')])
    const saved = JSON.parse(await readFile(join(UD, 'library', 'music-moods.json'), 'utf8')) as { moods: Record<string, string> }
    expect(saved.moods).toEqual({ [t1]: 'epic', [t2]: 'news' })
    let tracks = await scanMusicLibrary(bins, [musicDir(), F.folder])
    expect(tracks.find((t) => t.path === t1)).toMatchObject({ mood: 'epic', manual: true })
    expect(tracks.find((t) => t.path === t2)).toMatchObject({ mood: 'news', manual: true })
    await setTrackMood(t1, null)
    tracks = await scanMusicLibrary(bins, [musicDir(), F.folder])
    const back = tracks.find((t) => t.path === t1)
    expect(back?.mood).toBe('dramatic')
    expect(back?.manual).toBeUndefined()
    await setTrackMood(t2, null)
  })

  it('huỷ bằng signal → CancelledError', async () => {
    const ac = new AbortController()
    ac.abort()
    await expect(scanMusicLibrary(bins, [F.folder], { signal: ac.signal })).rejects.toBeInstanceOf(CancelledError)
  })
})

// ───────── Openverse (fetch giả) ─────────

function ovResult(over: Record<string, unknown>): Record<string, unknown> {
  const id = String(over.id ?? 'id')
  return {
    id,
    title: `Track ${id}`,
    indexed_on: '2024-05-01T10:00:00Z',
    foreign_landing_url: `https://www.jamendo.com/track/${id}`,
    url: `https://prod-1.storage.jamendo.com/?trackid=${id}&format=mp31`,
    creator: 'Some Artist',
    creator_url: 'https://www.jamendo.com/artist/1',
    license: 'by',
    license_version: '3.0',
    license_url: 'https://creativecommons.org/licenses/by/3.0/',
    provider: 'jamendo',
    source: 'jamendo',
    category: 'music',
    genres: ['electronic'],
    filesize: null,
    filetype: 'mp32',
    tags: [{ name: 'upbeat', accuracy: null }],
    alt_files: null,
    attribution: `"Track ${id}" by Some Artist is licensed under CC BY 3.0. To view a copy of this license, visit https://creativecommons.org/licenses/by/3.0/.`,
    fields_matched: ['title'],
    mature: false,
    audio_set: null,
    duration: 185000,
    bit_rate: null,
    sample_rate: null,
    thumbnail: `https://api.openverse.org/v1/audio/${id}/thumb/`,
    detail_url: `https://api.openverse.org/v1/audio/${id}/`,
    related_url: `https://api.openverse.org/v1/audio/${id}/related/`,
    waveform: `https://api.openverse.org/v1/audio/${id}/waveform/`,
    ...over,
  }
}

function jsonResponse(results: Record<string, unknown>[]): Response {
  return new Response(JSON.stringify({ result_count: results.length, page_count: 1, page_size: 20, page: 1, results }), { status: 200, headers: { 'content-type': 'application/json' } })
}

describe('Openverse', () => {
  it('chỉ giữ CC0/PDM/BY (bỏ BY-SA), ưu tiên attribution của API, lọc độ dài, gửi đúng tham số + UA chung', async () => {
    const calls: { url: string; init?: RequestInit }[] = []
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init })
      return jsonResponse([
        ovResult({ id: 'a1', license: 'cc0', license_version: '1.0', license_url: 'https://creativecommons.org/publicdomain/zero/1.0/', attribution: null }),
        ovResult({ id: 'a2', license: 'by-nc', license_url: 'https://creativecommons.org/licenses/by-nc/3.0/' }),
        ovResult({ id: 'a3', license: 'by-sa', license_version: '4.0', license_url: 'https://creativecommons.org/licenses/by-sa/4.0/', attribution: '' }),
        ovResult({ id: 'a4', license: 'by-nd' }),
        ovResult({ id: 'a5', license: 'pdm', license_version: '1.0', attribution: null }),
        ovResult({ id: 'a6', license: 'by' }),
        ovResult({ id: 'a7', license: 'sampling+' }),
        ovResult({ id: 'a8', license: 'by-nc-sa' }),
        ovResult({ id: 'a9', license: 'by', mature: true }),
        ovResult({ id: 'a10', license: 'by', url: null }),
        ovResult({ id: 'a11', license: 'by', duration: 12000 }), // quá ngắn
        ovResult({ id: 'a12', license: 'by', license_version: '4.0', license_url: 'https://creativecommons.org/licenses/by/4.0/', attribution: '' }),
      ])
    }) as typeof fetch
    const res = await searchOpenverse('dramatic', { fetchImpl, minSec: 30, pageSize: 20 })
    expect(res.map((t) => t.id)).toEqual(['a1', 'a5', 'a6', 'a12'])
    expect(res.map((t) => t.license.code)).toEqual(['cc0', 'pdm', 'by', 'by'])
    const u = new URL(calls[0].url)
    expect(u.origin + u.pathname).toBe('https://api.openverse.org/v1/audio/')
    expect(u.searchParams.get('license')).toBe('cc0,pdm,by')
    expect(u.searchParams.get('license_type')).toBe('commercial')
    expect(u.searchParams.get('category')).toBe('music')
    expect(u.searchParams.get('page_size')).toBe('20')
    expect(u.searchParams.get('q')).toBe('dramatic tension')
    expect((calls[0].init?.headers as Record<string, string>)['User-Agent']).toBe('NSV-Edit/0.6')
    expect(calls).toHaveLength(2) // chưa đủ 20 bài → thử câu tìm thứ 2
    const a6 = res.find((t) => t.id === 'a6')!
    expect(a6.license.attribution).toContain('is licensed under CC BY 3.0')
    expect(a6.durationSec).toBe(185)
    expect(a6.landingUrl).toBe('https://www.jamendo.com/track/a6')
    expect(res.find((t) => t.id === 'a12')!.license.attribution).toBe('"Track a12" by Some Artist is licensed under CC BY 4.0. https://creativecommons.org/licenses/by/4.0/')
    expect(res.find((t) => t.id === 'a1')!.license.attribution).toContain('is marked with CC0')
  })

  it('đủ bài thì không gọi thêm; lỗi 429 báo rõ', async () => {
    let n = 0
    const ok = (async () => {
      n++
      return jsonResponse([ovResult({ id: 'x1' }), ovResult({ id: 'x2' })])
    }) as unknown as typeof fetch
    expect(await searchOpenverse('calm', { fetchImpl: ok, pageSize: 2 })).toHaveLength(2)
    expect(n).toBe(1)
    const limited = (async () => new Response('{}', { status: 429 })) as unknown as typeof fetch
    await expect(searchOpenverse('calm', { fetchImpl: limited })).rejects.toThrow(/giới hạn/)
  })

  it('attributionText: chỉ BY/BY-SA cần ghi công, bỏ trùng; CC0/PDM → rỗng', () => {
    const l = (code: TrackLicense['code'], attribution: string, sourceUrl?: string): TrackLicense => ({ code, attribution, sourceUrl })
    expect(attributionText([{ title: 'A', license: l('cc0', 'x') }, { title: 'B', license: l('pdm', 'y') }, { title: 'C' }])).toBe('')
    const txt = attributionText([
      { title: 'A', license: l('by', '"A" by X is licensed under CC BY 4.0.', 'https://jamendo.com/a') },
      { title: 'A', license: l('by', '"A" by X is licensed under CC BY 4.0.', 'https://jamendo.com/a') },
      { title: 'B', license: l('by-sa', '"B" by Y is licensed under CC BY-SA 3.0.') },
      { title: 'C', license: l('cc0', 'z') },
    ])
    expect(txt.split('\n')).toEqual(['"A" by X is licensed under CC BY 4.0. Source: https://jamendo.com/a', '"B" by Y is licensed under CC BY-SA 3.0.'])
  })

  describe('downloadOpenverseTrack (luồng giả)', () => {
    const dl = join(root, 'dl')
    const track: OpenverseTrack = {
      id: '5b2f0a7c-1111-2222-3333-444455556666',
      title: 'Rise: Of/The "Hero"?',
      creator: 'Some Artist',
      url: 'https://prod-1.storage.jamendo.com/?trackid=1&format=mp31',
      durationSec: 185,
      filetype: 'mp32',
      landingUrl: 'https://www.jamendo.com/track/1',
      license: { code: 'by', attribution: '"Rise" by Some Artist is licensed under CC BY 3.0.', url: 'https://creativecommons.org/licenses/by/3.0/' },
    }
    /** luồng phát từng khúc, đếm số byte đã bị đọc + có bị huỷ không */
    function streamOf(total: number, chunk: number): { body: ReadableStream<Uint8Array>; stat: { pulled: number; cancelled: boolean } } {
      const stat = { pulled: 0, cancelled: false }
      const body = new ReadableStream<Uint8Array>({
        pull(c) {
          if (stat.pulled >= total) return c.close()
          const n = Math.min(chunk, total - stat.pulled)
          const b = new Uint8Array(n)
          for (let i = 0; i < n; i++) b[i] = (stat.pulled + i) & 255
          stat.pulled += n
          c.enqueue(b)
        },
        cancel() {
          stat.cancelled = true
        },
      })
      return { body, stat }
    }

    it('ghi luồng ra file tạm → đổi tên, kèm .license.json, tên file an toàn; tải lại cùng bài thì dùng file cũ', async () => {
      const s = streamOf(300_000, 16_384)
      let calls = 0
      const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
        calls++
        expect(String(url)).toBe(track.url)
        expect((init?.headers as Record<string, string>)['User-Agent']).toBe('NSV-Edit/0.6')
        return new Response(s.body, { status: 200, headers: { 'content-type': 'audio/mpeg' } })
      }) as typeof fetch
      const p = await downloadOpenverseTrack(track, dl, { fetchImpl })
      expect(p.startsWith(dl)).toBe(true)
      expect(p.endsWith('.mp3')).toBe(true)
      expect(basename(p)).not.toMatch(/[:"?]/)
      expect(p).toContain('[ov-5b2f0a7c]')
      const data = await readFile(p)
      expect(data.length).toBe(300_000)
      expect(data[12345]).toBe(12345 & 255)
      const side = JSON.parse(await readFile(`${p}.license.json`, 'utf8')) as { source: string; id: string; license: TrackLicense }
      expect(side.source).toBe('openverse')
      expect(side.id).toBe(track.id)
      expect(side.license).toEqual(track.license)
      expect((await readdir(dl)).filter((x) => x.endsWith('.part') || x.endsWith('.tmp'))).toEqual([])
      expect(await downloadOpenverseTrack(track, dl, { fetchImpl })).toBe(p)
      expect(calls).toBe(1)
    })

    it('vượt maxBytes khi đang tải → dừng, huỷ luồng, không để lại file', async () => {
      const dir = join(root, 'dl-big')
      const s = streamOf(5_000_000, 65_536)
      const fetchImpl = (async () => new Response(s.body, { status: 200, headers: { 'content-type': 'audio/mpeg' } })) as unknown as typeof fetch
      await expect(downloadOpenverseTrack({ ...track, id: 'big-1' }, dir, { fetchImpl, maxBytes: 1_000_000 })).rejects.toThrow(/giới hạn/)
      expect(s.stat.cancelled).toBe(true)
      expect(s.stat.pulled).toBeLessThan(2_000_000)
      expect(existsSync(dir) ? await readdir(dir) : []).toEqual([])
    })

    it('Content-Length quá lớn → từ chối trước khi đọc; HTML thay vì nhạc → lỗi', async () => {
      const dir = join(root, 'dl-big2')
      const s = streamOf(1000, 1000)
      const big = (async () => new Response(s.body, { status: 200, headers: { 'content-type': 'audio/mpeg', 'content-length': String(40 * 1024 * 1024) } })) as unknown as typeof fetch
      await expect(downloadOpenverseTrack({ ...track, id: 'big-2' }, dir, { fetchImpl: big })).rejects.toThrow(/quá lớn/)
      expect(s.stat.pulled).toBeLessThanOrEqual(1000)
      const html = (async () => new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })) as unknown as typeof fetch
      await expect(downloadOpenverseTrack({ ...track, id: 'html-1' }, dir, { fetchImpl: html })).rejects.toThrow(/không trả file âm thanh/)
      expect(await readdir(dir)).toEqual([])
    })
  })
})
