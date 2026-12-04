/**
 * NHẠC: mở thư viện nhạc có giấy phép trong cửa sổ riêng (nhớ đăng nhập TikTok/YouTube), bắt file tải về →
 * gửi về giao diện để thêm vào dự án kèm nhãn giấy phép; kiểm tra bản quyền file nhạc.
 */
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { BrowserWindow, ipcMain, session, shell, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { APP_NAME } from '@shared/app'
import { IPC, type MusicDownload } from '@shared/ipc'
import { assessRights, musicSource as findMusic, type SongMatch } from '@shared/music'
import { SFX_SOURCES } from '@shared/sfx'
import type { MusicRights } from '@shared/schema/project'
import { runFfmpegCapture, runFfprobeJson, type FfmpegBins } from './media/ffmpeg'
import { allowPath } from './protocol'
import { sfxMineDir } from './sfx'
import { getSecret, paths } from './store'

const PARTITION = 'persist:music-library'
const AUDIO_EXT = new Set(['.mp3', '.wav', '.m4a', '.aac', '.flac', '.ogg', '.opus'])
export const musicDir = (): string => join(paths.userData, 'library', 'music')
const isSfxSource = (id: string | undefined): boolean => SFX_SOURCES.some((s) => s.id === id)
/** nguồn nhạc hoặc kho SFX (dùng chung cửa sổ thư viện) */
const musicSource = (id: string | undefined): { name: string; url: string; license: string } | undefined => findMusic(id) ?? SFX_SOURCES.find((s) => s.id === id)

/** Cửa sổ thư viện đang mở → giao diện nhận file tải về + nguồn */
const windows = new Map<number, { sourceId: string; owner: WebContents }>()
let hooked = false

/** UA Chrome chuẩn (Google/TikTok chặn đăng nhập trong trình duyệt nhúng có chữ "Electron") */
function chromeUA(): string {
  const os = process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10_15_7' : process.platform === 'win32' ? 'Windows NT 10.0; Win64; x64' : 'X11; Linux x86_64'
  return `Mozilla/5.0 (${os}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`
}

function uniquePath(dir: string, name: string): string {
  const clean = name.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'music.mp3'
  const ext = extname(clean)
  const stem = clean.slice(0, clean.length - ext.length).slice(0, 80)
  let p = join(dir, `${stem}${ext}`)
  for (let i = 2; existsSync(p); i++) p = join(dir, `${stem} (${i})${ext}`)
  return p
}

function hookSession(): void {
  if (hooked) return
  hooked = true
  const ses = session.fromPartition(PARTITION)
  ses.setUserAgent(chromeUA())
  ses.on('will-download', (_e, item, wc) => {
    const host = wc ? BrowserWindow.fromWebContents(wc) : null
    const info = host ? windows.get(host.id) : undefined
    const sfx = isSfxSource(info?.sourceId)
    const dir = sfx ? sfxMineDir() : musicDir()
    void mkdir(dir, { recursive: true }).catch(() => undefined)
    const target = uniquePath(dir, item.getFilename())
    item.setSavePath(target)
    const pageUrl = wc?.getURL()
    item.once('done', (_ev, state) => {
      if (state !== 'completed' || !info || info.owner.isDestroyed()) return
      allowPath(dir)
      const src = musicSource(info.sourceId)
      const isAudio = AUDIO_EXT.has(extname(target).toLowerCase())
      const msg: MusicDownload = { path: target, sourceId: info.sourceId, sourceName: src?.name ?? info.sourceId, license: src?.license ?? '', pageUrl, isAudio, ...(sfx ? { sfx: true } : {}) }
      info.owner.send(IPC.musicDownloaded, msg)
    })
  })
}

export function openMusicLibrary(e: IpcMainInvokeEvent, sourceId: string): void {
  const src = musicSource(sourceId)
  if (!src) throw new Error('Không có nguồn nhạc này')
  hookSession()
  // đã mở → đưa lên trước
  for (const [id, w] of windows) {
    if (w.sourceId !== sourceId) continue
    const bw = BrowserWindow.fromId(id)
    if (bw && !bw.isDestroyed()) {
      bw.show()
      bw.focus()
      return
    }
  }
  const owner = e.sender
  const parent = BrowserWindow.fromWebContents(owner) ?? undefined
  const prefs = { partition: PARTITION, contextIsolation: true, sandbox: true, nodeIntegration: false }
  const w = new BrowserWindow({ width: 1240, height: 860, title: `${src.name} — ${APP_NAME}`, parent, autoHideMenuBar: true, webPreferences: prefs })
  windows.set(w.id, { sourceId, owner })
  const id = w.id
  w.on('closed', () => windows.delete(id))
  // cửa sổ con (đăng nhập Google/TikTok) dùng chung phiên + nhận diện là cùng nguồn
  w.webContents.setWindowOpenHandler(() => ({ action: 'allow', overrideBrowserWindowOptions: { parent: w, autoHideMenuBar: true, webPreferences: prefs } }))
  w.webContents.on('did-create-window', (child) => {
    windows.set(child.id, { sourceId, owner })
    const cid = child.id
    child.on('closed', () => windows.delete(cid))
  })
  // trang chuyển hướng (Google / TikTok) → loadURL báo ERR_ABORTED: không phải lỗi
  w.loadURL(src.url).catch(() => undefined)
}

/** Thẻ trong file nhạc (khoá viết thường) */
async function readTags(bins: FfmpegBins, path: string): Promise<Record<string, string>> {
  const j = (await runFfprobeJson(bins, ['-show_format', '-show_streams', path]).catch(() => null)) as {
    format?: { tags?: Record<string, string> }
    streams?: { tags?: Record<string, string> }[]
  } | null
  const out: Record<string, string> = {}
  for (const tags of [j?.format?.tags, ...(j?.streams ?? []).map((s) => s.tags)]) for (const [k, v] of Object.entries(tags ?? {})) if (typeof v === 'string' && v.trim()) out[k.toLowerCase()] = v
  return out
}

interface AuddResponse {
  status?: string
  error?: { error_message?: string }
  result?: { artist?: string; title?: string; album?: string; label?: string; release_date?: string; song_link?: string } | null
}

/** Nhận diện bài hát bằng AudD (gửi 15 giây nhạc) — chỉ chạy khi người dùng đã dán key AudD */
async function identify(bins: FfmpegBins, path: string, durationSec: number, token: string): Promise<SongMatch | null> {
  const dir = await mkdtemp(join(tmpdir(), 'aies-audd-'))
  try {
    const clip = join(dir, 'clip.mp3')
    const start = durationSec > 40 ? durationSec * 0.3 : 0
    await runFfmpegCapture(bins, ['-loglevel', 'error', '-ss', start.toFixed(1), '-t', '15', '-i', path, '-vn', '-ac', '1', '-ar', '44100', '-b:a', '96k', clip])
    const fd = new FormData()
    fd.append('api_token', token)
    fd.append('return', 'spotify')
    fd.append('file', new Blob([await readFile(clip)], { type: 'audio/mpeg' }), 'clip.mp3')
    const res = await fetch('https://api.audd.io/', { method: 'POST', body: fd, signal: AbortSignal.timeout(45000) })
    const j = (await res.json()) as AuddResponse
    if (j.status !== 'success') throw new Error(`AudD: ${j.error?.error_message ?? `lỗi ${res.status}`}`)
    const r = j.result
    if (!r?.title) return null
    return { artist: r.artist ?? '', title: r.title, album: r.album, label: r.label, releaseDate: r.release_date, link: r.song_link }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export interface RightsRequest {
  path: string
  license?: string
  provider?: string
}

export async function checkRights(bins: FfmpegBins, list: RightsRequest[], fingerprint: boolean): Promise<{ rights: MusicRights[]; errors: string[] }> {
  const token = fingerprint ? await getSecret('audd') : null
  const rights: MusicRights[] = []
  const errors: string[] = []
  for (const r of list) {
    const tags = await readTags(bins, r.path)
    const name = r.path.split(/[\\/]/).pop() ?? r.path
    let match: SongMatch | null | undefined
    if (token && !r.license) {
      const dur = Number((await runFfprobeJson(bins, ['-show_format', r.path]).catch(() => null) as { format?: { duration?: string } } | null)?.format?.duration ?? 0)
      try {
        match = await identify(bins, r.path, dur, token)
      } catch (e) {
        errors.push(`${name}: ${(e as Error).message}`)
      }
    }
    rights.push(assessRights({ name, tags, license: r.license, provider: r.provider, fingerprinted: match !== undefined, match }))
  }
  return { rights, errors }
}

export function registerMusicIpc(getBins: () => Promise<FfmpegBins>): void {
  ipcMain.handle(IPC.musicOpenLibrary, (e, id: string) => openMusicLibrary(e, id))
  ipcMain.handle(IPC.musicOpenExternal, async (_e, id: string) => {
    const src = musicSource(id)
    if (src) await shell.openExternal(src.url)
  })
  ipcMain.handle(IPC.musicCheckRights, async (_e, list: RightsRequest[], fingerprint: boolean) => checkRights(await getBins(), list, fingerprint))
}
