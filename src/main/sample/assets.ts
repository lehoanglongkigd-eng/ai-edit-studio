/**
 * TÀI NGUYÊN CỦA MẪU — chỉ chạy khi người dùng đồng ý («Bạn có muốn tải không?»):
 *  - nhạc miễn phí bản quyền giống mẫu: tìm Openverse (CC0 / PDM / CC BY) theo câu tìm + mood, tải 3 bài, đo nhịp /
 *    năng lượng / độ sáng, giữ bài giống nhất (xoá bài thừa) → kho nhạc của bạn;
 *  - SFX không có sẵn: tìm Freesound qua Openverse (âm ngắn ≤ 12 s) → «SFX của tôi»;
 *  - phông Google Fonts (chỉ phông có dấu tiếng Việt) → phông đứng đầu font-family của kiểu chữ tương ứng.
 * Và lúc dựng: chọn nhạc theo lựa chọn ở màn xem lại (bài đã tải / kho của bạn / âm thanh gốc của clip mẫu).
 * KHÔNG bao giờ tự tải bài có bản quyền đã nhận diện được.
 */
import { existsSync } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { MusicMoodSchema, type LibTrack, type MusicFeatures } from '@shared/music-mood'
import type { SampleMusic } from '@shared/schema/sample'
import type { EditingStyle } from '@shared/schema/style'
import { runFfmpegCapture, type FfmpegBins } from '../media/ffmpeg'
import { downloadOpenverseTrack, needsAttribution, searchOpenverse, type OpenverseTrack } from '../music-lib/openverse'
import { withGoogleFamily } from './fonts-google'
import { SAMPLE_MAX_SEC } from './measure'

export interface SampleAssetDeps {
  bins: FfmpegBins
  /** kho nhạc (tải về `<musicDir>/openverse`) */
  musicDir: string
  /** «SFX của tôi» */
  sfxDir: string
  /** đo đặc trưng bài nhạc (BPM, năng lượng, độ sáng) */
  analyze: (file: string) => Promise<MusicFeatures>
  fetchImpl?: typeof fetch
  signal?: AbortSignal
  progress?: (p: { key: string; state: 'start' | 'done' | 'failed'; message: string }) => void
}

/** Khoảng cách 2 bài nhạc (nhỏ = giống): nhịp (cho phép gấp đôi / nửa), năng lượng, độ sáng, mood */
export function musicDistance(target: Pick<SampleMusic, 'bpm' | 'energy' | 'brightness'> & { mood?: string }, f: { bpm: number; energy: number; brightness?: number; mood?: string }): number {
  const bpm = target.bpm > 0 && f.bpm > 0 ? Math.min(...[1, 2, 0.5].map((k) => Math.abs(Math.log2((f.bpm * k) / target.bpm)))) : 0.3
  const mood = target.mood && f.mood ? (target.mood === f.mood ? 0 : 0.3) : 0
  return Math.round((bpm * 2 + Math.abs(f.energy - target.energy) + 0.5 * Math.abs((f.brightness ?? 0.5) - target.brightness) + mood) * 1000) / 1000
}

const label = (t: OpenverseTrack): string => `${t.license.code === 'cc0' ? 'CC0' : t.license.code === 'pdm' ? 'Public Domain' : 'CC BY'}`

/** Tải nhạc miễn phí giống mẫu nhất */
export async function fetchMatchingMusic(m: SampleMusic, d: SampleAssetDeps, note?: (message: string) => void): Promise<NonNullable<SampleMusic['track']>> {
  const mood = MusicMoodSchema.safeParse(m.mood)
  const opts = { fetchImpl: d.fetchImpl, minSec: 30, signal: d.signal }
  note?.('Đang tìm nhạc miễn phí giống mẫu…')
  let found = m.query.trim() ? await searchOpenverse({ queries: [m.query] }, opts) : []
  if (found.length < 3 && mood.success) found = [...found, ...(await searchOpenverse(mood.data, opts)).filter((x) => !found.some((y) => y.id === x.id))]
  if (!found.length) throw new Error('Openverse không có bài miễn phí hợp — thử chọn «Kho nhạc của tôi».')
  const dest = join(d.musicDir, 'openverse')
  const got: { t: OpenverseTrack; file: string; dist: number }[] = []
  for (const t of found) {
    if (got.length >= 3) break
    if (d.signal?.aborted) throw new Error('Đã huỷ')
    try {
      note?.(`Đang tải bài ${got.length + 1}/3: ${t.title}…`)
      const file = await downloadOpenverseTrack(t, dest, { fetchImpl: d.fetchImpl, signal: d.signal })
      note?.(`Đang đo nhịp, năng lượng bài ${got.length + 1}/3…`)
      const f = await d.analyze(file)
      got.push({ t, file, dist: musicDistance(m, f) })
    } catch (e) {
      if (d.signal?.aborted) throw e
    }
  }
  if (!got.length) throw new Error('Không tải được bài nhạc nào từ Openverse.')
  got.sort((a, b) => a.dist - b.dist)
  const best = got[0]
  // bỏ bài thừa (không làm đầy kho nhạc của bạn)
  for (const x of got.slice(1)) {
    await rm(x.file, { force: true }).catch(() => undefined)
    await rm(`${x.file}.license.json`, { force: true }).catch(() => undefined)
  }
  return { path: best.file, title: best.t.title, license: label(best.t), ...(needsAttribution(best.t.license) && best.t.license.attribution ? { attribution: best.t.license.attribution } : {}) }
}

/** Tải một SFX từ Freesound (qua Openverse) theo câu tìm */
export async function fetchSfx(query: string, d: SampleAssetDeps): Promise<{ path: string; id: string; name: string; license: string; attribution?: string }> {
  const found = await searchOpenverse({ queries: [query] }, { fetchImpl: d.fetchImpl, category: 'sound_effect', maxSec: 12, pageSize: 10, signal: d.signal })
  if (!found.length) throw new Error(`Không tìm thấy SFX miễn phí «${query}»`)
  let last: Error | null = null
  for (const t of found.slice(0, 3)) {
    try {
      const path = await downloadOpenverseTrack(t, d.sfxDir, { fetchImpl: d.fetchImpl, maxBytes: 8 * 1024 * 1024, signal: d.signal })
      return { path, id: t.id, name: t.title, license: label(t), ...(needsAttribution(t.license) && t.license.attribution ? { attribution: t.license.attribution } : {}) }
    } catch (e) {
      if (d.signal?.aborted) throw e
      last = e as Error
    }
  }
  throw last ?? new Error(`Không tải được SFX «${query}»`)
}

/**
 * Tải các tài nguyên người dùng đã chọn (theo khoá) → kiểu edit mới (mẫu đã cập nhật đường dẫn + trạng thái).
 * Lỗi từng mục không chặn mục khác (ghi «failed», dùng âm / phông gần nhất).
 */
export async function fetchSampleAssets(style: EditingStyle, keys: string[], d: SampleAssetDeps, fonts?: (family: string) => Promise<string | void>): Promise<{ style: EditingStyle; warnings: string[] }> {
  const out = structuredClone(style)
  const s = out.sample
  const warnings: string[] = []
  if (!s) return { style: out, warnings }
  for (const a of s.assets) {
    if (!keys.includes(a.key) || a.status === 'downloaded') continue
    if (d.signal?.aborted) throw new Error('Đã huỷ')
    d.progress?.({ key: a.key, state: 'start', message: `Đang tải ${a.name}…` })
    try {
      if (a.kind === 'music' && s.music) {
        s.music.track = await fetchMatchingMusic(s.music, d, (message) => d.progress?.({ key: a.key, state: 'start', message }))
        s.music.choice = 'match-free'
        a.name = `Nhạc: ${s.music.track.title}`
        a.license = s.music.track.license
      } else if (a.kind === 'sfx') {
        const q = a.key.replace(/^sfx:/, '')
        const got = await fetchSfx(q, d)
        for (const r of s.sfx?.rules ?? []) if (r.sfx.kind === 'openverse' && r.sfx.query === q) r.sfx = { ...r.sfx, id: got.id, path: got.path, license: got.license, ...(got.attribution ? { attribution: got.attribution } : {}) }
        a.license = got.license
      } else if (a.kind === 'font') {
        if (!fonts) throw new Error('Chưa hỗ trợ tải phông ở bản này')
        const fam = (await fonts(a.name)) || a.name
        // phông Google đứng đầu font-family (phông có sẵn gần nhất làm dự phòng) — cả mẫu lẫn kiểu chữ của kiểu edit
        for (const t of s.texts) {
          if (t.font.googleFamily !== a.name) continue
          const css = withGoogleFamily(t.style.fontFamily, fam)
          t.font = { ...t.font, source: 'google', family: css }
          t.style = { ...t.style, fontFamily: css }
          if (t.role === 'subtitle') out.text.subtitles.style.fontFamily = withGoogleFamily(out.text.subtitles.style.fontFamily, fam)
          if (t.role === 'title') out.text.titles.style.fontFamily = withGoogleFamily(out.text.titles.style.fontFamily, fam)
        }
      } else continue
      a.status = 'downloaded'
      d.progress?.({ key: a.key, state: 'done', message: `Đã tải ${a.name}` })
    } catch (e) {
      if (d.signal?.aborted) throw e
      a.status = 'failed'
      const msg = (e as Error).message.split('\n')[0]
      warnings.push(`${a.name}: ${msg}`)
      d.progress?.({ key: a.key, state: 'failed', message: msg })
    }
  }
  return { style: out, warnings }
}

/**
 * Lúc dựng: file nhạc theo lựa chọn của mẫu — bài đã tải / bài giống nhất trong kho của bạn / âm thanh gốc của clip mẫu
 * (chỉ clip đã đánh dấu «của tôi»). null = không ép nhạc (để pipeline tự chọn như cũ).
 */
export async function resolveSampleMusic(
  style: EditingStyle,
  d: { bins: FfmpegBins; samplesDir: string; library?: () => Promise<LibTrack[]>; signal?: AbortSignal },
): Promise<{ path: string; title: string; note: string } | null> {
  const m = style.sample?.music
  if (!m?.present) return null
  const fromLibrary = async (why: string): Promise<{ path: string; title: string; note: string } | null> => {
    if (!d.library) return null
    const lib = (await d.library().catch(() => [] as LibTrack[])).filter((t) => t.durationSec >= 20 && existsSync(t.path))
    if (!lib.length) return null
    const best = lib.map((t) => ({ t, dist: musicDistance({ ...m, mood: m.mood }, { bpm: t.bpm, energy: t.energy, brightness: t.brightness, mood: t.mood }) })).sort((a, b) => a.dist - b.dist)[0]
    return { path: best.t.path, title: best.t.title, note: `${why}bài giống mẫu nhất trong kho: «${best.t.title}»` }
  }
  if (m.choice === 'match-free') {
    if (m.track?.path && existsSync(m.track.path)) return { path: m.track.path, title: m.track.title, note: `nhạc miễn phí giống mẫu «${m.track.title}»` }
    // 0.9: chưa tải bài giống mẫu (người dùng bỏ qua bước tải) → bài gần nhất trong kho, như giao diện đã hứa — không để video câm nhạc
    return fromLibrary('chưa tải bài giống mẫu → ')
  }
  if (m.choice === 'library') return fromLibrary('')
  if (m.choice === 'sample-original') {
    const fileOf = (x: { kind: string; ref: string; file?: string }): string => (x.kind === 'link' ? (x.file ?? '') : x.ref)
    // ưu tiên clip của bạn; 0.9: clip người khác (file trên máy) cũng dùng được — giao diện đã cảnh báo bản quyền
    const usable = (style.sample?.sources ?? []).filter((x) => x.kind !== 'prompt' && fileOf(x) && existsSync(fileOf(x)))
    const src = usable.find((x) => x.own) ?? usable[0]
    if (!src) return null
    const dir = join(d.samplesDir, style.id)
    const out = join(dir, `goc-${src.hash ?? 'clip'}.m4a`)
    if (!existsSync(out)) {
      await mkdir(dir, { recursive: true })
      await runFfmpegCapture(d.bins, ['-loglevel', 'error', '-y', '-t', String(SAMPLE_MAX_SEC), '-i', fileOf(src), '-vn', '-sn', '-c:a', 'aac', '-b:a', '192k', out], d.signal)
    }
    return { path: out, title: `Âm thanh gốc · ${src.name}`, note: `âm thanh gốc của «${src.name}»` }
  }
  return null
}
