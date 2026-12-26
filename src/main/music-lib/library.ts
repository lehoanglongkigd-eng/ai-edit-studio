/**
 * KHO NHẠC THEO MOOD: quét kho nhạc của app (userData/library/music) + các thư mục người dùng thêm, phân tích đặc
 * trưng (có cache), tự gắn mood theo âm thanh + tên file/thư mục; người dùng sửa tay mood → lưu ở
 * userData/library/music-moods.json. Bài tải từ Openverse có `<file>.license.json` đi kèm.
 */
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { renameRetry } from '../fs-retry'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { MusicMoodSchema, moodOfName, scoreMoods, topMood, type LibTrack, type MusicMood, type TrackLicense } from '@shared/music-mood'
import type { AppSettings } from '@shared/schema/settings'
import { CancelledError, type FfmpegBins } from '../media/ffmpeg'
import { musicDir } from '../music'
import { paths } from '../store'
import { analyzeMusic } from './features'

export const MUSIC_EXT = new Set(['.mp3', '.m4a', '.wav', '.aac', '.flac', '.ogg'])
const LICENSE_CODES = new Set(['cc0', 'pdm', 'by', 'by-sa'])
const MAX_DEPTH = 8

const moodsFile = (): string => join(paths.userData, 'library', 'music-moods.json')

export function musicLibraryFolders(settings: AppSettings): string[] {
  const out: string[] = []
  for (const f of [musicDir(), ...(settings.musicLibrary?.folders ?? [])]) {
    if (!f?.trim()) continue
    const r = resolve(f)
    if (!out.includes(r)) out.push(r)
  }
  return out
}

/** liệt kê file nhạc (đệ quy, bỏ file/thư mục ẩn, không theo symlink thư mục để tránh vòng lặp) */
async function listAudio(root: string, depth = 0, out: string[] = []): Promise<string[]> {
  let ents
  try {
    ents = await readdir(root, { withFileTypes: true })
  } catch {
    return out // thư mục không tồn tại/không đọc được → bỏ qua
  }
  for (const e of ents) {
    if (e.name.startsWith('.')) continue
    const p = join(root, e.name)
    if (e.isDirectory()) {
      if (depth < MAX_DEPTH && e.name !== 'node_modules') await listAudio(p, depth + 1, out)
    } else if (MUSIC_EXT.has(extname(e.name).toLowerCase())) {
      if (e.isFile()) out.push(p)
      else if (e.isSymbolicLink()) {
        const st = await stat(p).catch(() => null)
        if (st?.isFile()) out.push(p)
      }
    }
  }
  return out
}

interface Sidecar {
  source?: string
  title?: string
  license?: TrackLicense
  tags?: string[]
}

async function readSidecar(file: string): Promise<Sidecar | null> {
  const p = `${file}.license.json`
  if (!existsSync(p)) return null
  try {
    const j = JSON.parse(await readFile(p, 'utf8')) as Record<string, unknown>
    const l = j.license as Partial<TrackLicense> | undefined
    const license =
      l && typeof l.code === 'string' && LICENSE_CODES.has(l.code) && typeof l.attribution === 'string'
        ? ({
            code: l.code,
            attribution: l.attribution,
            ...(typeof l.url === 'string' ? { url: l.url } : {}),
            ...(typeof l.creator === 'string' ? { creator: l.creator } : {}),
            ...(typeof l.title === 'string' ? { title: l.title } : {}),
            ...(typeof l.sourceUrl === 'string' ? { sourceUrl: l.sourceUrl } : {}),
          } as TrackLicense)
        : undefined
    const tags = Array.isArray(j.tags) ? j.tags.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 12) : []
    return { source: typeof j.source === 'string' ? j.source : undefined, title: typeof j.title === 'string' ? j.title : undefined, license, ...(tags.length ? { tags } : {}) }
  } catch {
    return null
  }
}

/** mood gán tay: { v: 1, moods: { <đường dẫn tuyệt đối>: mood } } */
export async function readMoodOverrides(): Promise<Record<string, MusicMood>> {
  try {
    const j = JSON.parse(await readFile(moodsFile(), 'utf8')) as { moods?: Record<string, unknown> } | Record<string, unknown>
    const raw = (j && typeof j === 'object' && 'moods' in j && j.moods && typeof j.moods === 'object' ? j.moods : j) as Record<string, unknown>
    const out: Record<string, MusicMood> = {}
    for (const [k, v] of Object.entries(raw)) {
      const m = MusicMoodSchema.safeParse(v)
      if (m.success) out[k] = m.data
    }
    return out
  } catch {
    return {}
  }
}

let moodChain: Promise<unknown> = Promise.resolve()

/** Gán tay mood cho bài (null = bỏ gán, quay về mood tự nhận). Ghi nguyên tử, các lần gọi nối tiếp nhau. */
export async function setTrackMood(path: string, mood: MusicMood | null): Promise<void> {
  const run = async (): Promise<void> => {
    const map = await readMoodOverrides()
    const key = resolve(path)
    if (mood === null) delete map[key]
    else map[key] = MusicMoodSchema.parse(mood)
    const f = moodsFile()
    await mkdir(dirname(f), { recursive: true })
    const tmp = `${f}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
    await writeFile(tmp, JSON.stringify({ v: 1, moods: map }, null, 2))
    await renameRetry(tmp, f)
  }
  const p = moodChain.then(run, run)
  moodChain = p.catch(() => undefined)
  return p
}

const cleanTitle = (file: string): string =>
  basename(file, extname(file))
    .replace(/\s*\[ov-[a-z0-9]+\]$/i, '')
    .replace(/[_]+/g, ' ')
    .trim() || basename(file)

const inside = (file: string, dir: string): boolean => {
  const r = relative(dir, file)
  return !!r && !r.startsWith('..') && !r.startsWith(sep) && !/^[a-zA-Z]:/.test(r)
}

/**
 * Quét kho nhạc: mỗi file phân tích (cache) → điểm mood theo âm thanh + tên file + tên thư mục con. Lỗi từng file thì
 * bỏ qua file đó. Huỷ bằng `signal` (ném CancelledError).
 */
export async function scanMusicLibrary(
  bins: FfmpegBins,
  folders: string[],
  opts: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void; concurrency?: number; /** (0.10) bài nằm ngoài các thư mục, tên file không nói lên gì (kho CapCut) */ extra?: { file: string; title: string; words: string; uses?: number }[] } = {},
): Promise<LibTrack[]> {
  const seen = new Set<string>()
  const files: { file: string; root: string }[] = []
  for (const root of folders) {
    if (!root?.trim()) continue
    const r = resolve(root)
    for (const f of (await listAudio(r)).sort()) {
      const key = resolve(f)
      if (seen.has(key)) continue
      seen.add(key)
      files.push({ file: key, root: r })
    }
  }
  const extra = new Map((opts.extra ?? []).map((x) => [resolve(x.file), x]))
  for (const file of extra.keys()) {
    if (seen.has(file)) continue
    seen.add(file)
    files.push({ file, root: dirname(file) })
  }
  if (opts.signal?.aborted) throw new CancelledError()
  const overrides = await readMoodOverrides()
  const appDir = resolve(musicDir())
  const total = files.length
  opts.onProgress?.(0, total)
  const out: (LibTrack | null)[] = new Array(total).fill(null)
  let next = 0
  let done = 0

  const one = async ({ file, root }: { file: string; root: string }): Promise<LibTrack | null> => {
    const side = await readSidecar(file)
    const f = await analyzeMusic(bins, file)
    const cc = extra.get(file)
    const title = cc?.title || side?.title?.trim() || side?.license?.title?.trim() || cleanTitle(file)
    const sub = relative(root, dirname(file))
    // tên bài nói rõ mood thì theo tên, mục trong kho CapCut (VD «Công nghệ») chỉ để đoán khi tên không nói gì
    const name = cc ? (moodOfName(cc.title) ? cc.title : `${cc.title} ${cc.words}`) : [sub && !sub.startsWith('..') ? sub : '', basename(file, extname(file)), side?.title ?? ''].filter(Boolean).join(' ')
    const scores = scoreMoods(f, name)
    const manual = overrides[file]
    const source: LibTrack['source'] = cc ? 'capcut' : side?.source === 'openverse' ? 'openverse' : inside(file, appDir) ? 'library' : 'folder'
    return {
      path: file,
      title,
      durationSec: f.durationSec,
      bpm: f.bpm,
      mood: manual ?? topMood(scores),
      scores,
      ...(manual ? { manual: true } : {}),
      source,
      ...(side?.license ? { license: side.license } : {}),
      ...(cc?.uses ? { uses: cc.uses } : {}),
      naturalEnd: f.naturalEnd,
      energy: f.energy,
      brightness: f.brightness,
      dynamics: f.dynamics,
      // mục trong kho CapCut («Cute», «Vlog»…); mã nội bộ kiểu «search_audio» thì bỏ
      ...(side?.tags?.length ? { tags: side.tags } : cc?.words && !/^[a-z_]+$/.test(cc.words) ? { tags: [cc.words] } : {}),
    }
  }

  const worker = async (): Promise<void> => {
    for (;;) {
      if (opts.signal?.aborted) throw new CancelledError()
      const i = next++
      if (i >= total) return
      out[i] = await one(files[i]).catch(() => null) // file hỏng/không đọc được → bỏ qua
      done++
      opts.onProgress?.(done, total)
    }
  }
  const n = Math.max(1, Math.min(opts.concurrency ?? 3, total || 1))
  await Promise.all(Array.from({ length: n }, worker))
  if (opts.signal?.aborted) throw new CancelledError()
  return out.filter((t): t is LibTrack => t !== null)
}

export function moodCounts(tracks: LibTrack[]): Record<MusicMood, number> {
  const c = Object.fromEntries(MusicMoodSchema.options.map((m) => [m, 0])) as Record<MusicMood, number>
  for (const t of tracks) if (t.mood in c) c[t.mood]++
  return c
}
