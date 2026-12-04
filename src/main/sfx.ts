/**
 * KHO SFX (main): tạo SFX dựng sẵn bằng FFmpeg (lần đầu dùng → cache .wav), quản lý "SFX của tôi"
 * (file người dùng nhập hoặc tải từ Pixabay trong app) trong userData/library/sfx.
 */
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, rm, stat } from 'node:fs/promises'
import { renameRetry } from './fs-retry'
import { basename, extname, join } from 'node:path'
import { BrowserWindow, dialog, ipcMain } from 'electron'
import { IPC, type SfxFile } from '@shared/ipc'
import { sfxDef, sfxFileName, sfxGraph } from '@shared/sfx'
import { runFfmpeg, runFfmpegCapture, type FfmpegBins } from './media/ffmpeg'
import { allowPath } from './protocol'
import { paths } from './store'

export const sfxDir = (): string => join(paths.userData, 'library', 'sfx')
export const sfxMineDir = (): string => join(sfxDir(), 'mine')
const builtinDir = (): string => join(sfxDir(), 'builtin')
const AUDIO_EXT = new Set(['.mp3', '.wav', '.m4a', '.aac', '.flac', '.ogg', '.opus'])
const inflight = new Map<string, Promise<string>>()

/** Đỉnh âm lượng (dBFS) của file */
async function peakDb(bins: FfmpegBins, file: string): Promise<number> {
  const log = await runFfmpegCapture(bins, ['-i', file, '-af', 'volumedetect', '-f', 'null', '-'])
  const m = /max_volume:\s*(-?[\d.]+) dB/.exec(log)
  return m ? Number(m[1]) : 0
}

/** Đường dẫn file SFX dựng sẵn (tạo nếu chưa có), đã cân đỉnh về -1.5 dBFS */
export async function ensureSfx(bins: FfmpegBins, id: string): Promise<string> {
  const def = sfxDef(id)
  if (!def) throw new Error(`Không có SFX "${id}"`)
  const dir = builtinDir()
  const out = join(dir, sfxFileName(id))
  if (existsSync(out)) return out
  const running = inflight.get(out)
  if (running) return running
  const job = (async (): Promise<string> => {
    await mkdir(dir, { recursive: true })
    allowPath(dir)
    const raw = join(dir, `${id}.raw.wav`)
    const part = join(dir, `${id}.part.wav`)
    try {
      await runFfmpeg(bins, ['-filter_complex', sfxGraph(def), '-map', '[out]', '-c:a', 'pcm_f32le', raw])
      const gain = Math.max(-12, Math.min(24, -1.5 - (await peakDb(bins, raw))))
      await runFfmpeg(bins, ['-i', raw, '-af', `volume=${gain.toFixed(2)}dB`, '-c:a', 'pcm_s16le', part])
      await renameRetry(part, out)
      return out
    } finally {
      await rm(raw, { force: true }).catch(() => undefined)
      await rm(part, { force: true }).catch(() => undefined)
      inflight.delete(out)
    }
  })()
  inflight.set(out, job)
  return job
}

export async function listMineSfx(): Promise<SfxFile[]> {
  const dir = sfxMineDir()
  await mkdir(dir, { recursive: true })
  allowPath(dir)
  const out: SfxFile[] = []
  for (const f of await readdir(dir).catch(() => [] as string[])) {
    if (!AUDIO_EXT.has(extname(f).toLowerCase())) continue
    const p = join(dir, f)
    const st = await stat(p).catch(() => null)
    if (st?.isFile()) out.push({ path: p, name: f.slice(0, f.length - extname(f).length), addedAt: st.mtimeMs })
  }
  return out.sort((a, b) => b.addedAt - a.addedAt)
}

function uniquePath(dir: string, name: string): string {
  const ext = extname(name)
  const stem = name.slice(0, name.length - ext.length).replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80) || 'sfx'
  let p = join(dir, `${stem}${ext}`)
  for (let i = 2; existsSync(p); i++) p = join(dir, `${stem} (${i})${ext}`)
  return p
}

export async function importSfx(files: string[]): Promise<SfxFile[]> {
  const dir = sfxMineDir()
  await mkdir(dir, { recursive: true })
  allowPath(dir)
  const added: SfxFile[] = []
  for (const f of files) {
    if (!AUDIO_EXT.has(extname(f).toLowerCase())) continue
    const dst = uniquePath(dir, basename(f))
    await copyFile(f, dst)
    added.push({ path: dst, name: basename(dst, extname(dst)), addedAt: Date.now() })
  }
  return added
}

export function registerSfxIpc(getBins: () => Promise<FfmpegBins>): void {
  ipcMain.handle(IPC.sfxEnsure, async (_e, id: string) => ensureSfx(await getBins(), id))
  ipcMain.handle(IPC.sfxListMine, () => listMineSfx())
  ipcMain.handle(IPC.sfxImport, async (e, files?: string[]) => {
    let list = files
    if (!list?.length) {
      const w = BrowserWindow.fromWebContents(e.sender) ?? undefined
      const opts = { title: 'Nhập SFX của tôi', properties: ['openFile', 'multiSelections'] as ('openFile' | 'multiSelections')[], filters: [{ name: 'Âm thanh', extensions: [...AUDIO_EXT].map((x) => x.slice(1)) }] }
      const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts)
      if (r.canceled) return []
      list = r.filePaths
    }
    return importSfx(list)
  })
  ipcMain.handle(IPC.sfxRemove, async (_e, path: string) => {
    // chỉ xoá file nằm trong thư mục "SFX của tôi"
    const dir = sfxMineDir()
    if (!path.startsWith(dir)) throw new Error('Chỉ xoá được SFX của tôi')
    await rm(path, { force: true })
  })
}
