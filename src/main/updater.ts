/**
 * TỰ CẬP NHẬT ỨNG DỤNG (electron-updater).
 *
 * Nguồn cập nhật được ghi vào app lúc build (resources/app-update.yml — xem electron-builder.cjs):
 * GitHub Releases hoặc máy chủ web. Mỗi lần mở app (và 6 giờ/lần) kiểm tra bản mới:
 *  - Windows (NSIS) & Mac đã ký Developer ID: tải ngầm → "Khởi động lại để cập nhật" (cài im lặng).
 *  - Mac chưa ký số: Apple không cho tự thay app → báo bản mới + mở link tải DMG để cài đè.
 * Dự án, kiểu edit, cài đặt, API key nằm ngoài thư mục app nên cập nhật không làm mất dữ liệu.
 * Nhật ký: <userData>/logs/updater.log
 */
import { execFile } from 'node:child_process'
import { appendFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { app, BrowserWindow, ipcMain, shell } from 'electron'
import { autoUpdater } from 'electron-updater'
import { IPC, type UpdateStatus } from '@shared/ipc'
import { loadSettings, paths } from './store'
import { downloadUrlFor, friendlyUpdateError, parseUpdateConfig, plainNotes, type UpdateFeed } from './updater-core'

const FIRST_CHECK_DELAY_MS = 12_000
const CHECK_EVERY_MS = 6 * 3600_000

let status: UpdateStatus = { state: 'idle', current: app.getVersion(), autoInstall: true }
let feed: UpdateFeed | null = null
let interactive = false
let running: Promise<UpdateStatus> | null = null
let hooks: { isDirty: () => boolean; beforeQuit: () => void } = { isDirty: () => false, beforeQuit: () => undefined }

function emit(patch: Partial<UpdateStatus>): UpdateStatus {
  status = { ...status, ...patch, current: app.getVersion(), interactive }
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(IPC.updateEvent, status)
  return status
}

const logPath = (): string => join(paths.userData, 'logs', 'updater.log')
async function log(level: string, msg: unknown): Promise<void> {
  try {
    const file = logPath()
    await mkdir(dirname(file), { recursive: true })
    const size = await stat(file).then((s) => s.size).catch(() => 0)
    const line = `${new Date().toISOString()} [${level}] ${msg instanceof Error ? msg.stack ?? msg.message : String(msg)}\n`
    if (size > 1_000_000) await writeFile(file, line)
    else await appendFile(file, line)
  } catch {
    // ghi log lỗi không được thì bỏ qua
  }
}

/** Mac: chỉ tự cài được khi app ký bằng Developer ID (Squirrel kiểm tra chữ ký bản mới) */
async function macSignedWithDeveloperId(): Promise<boolean> {
  const bundle = app.getPath('exe').replace(/\/Contents\/MacOS\/[^/]+$/, '')
  try {
    const r = await promisify(execFile)('/usr/bin/codesign', ['-dv', '--verbose=2', bundle])
    return /Authority=Developer ID Application/.test(r.stderr)
  } catch {
    return false
  }
}

function startDownload(): void {
  emit({ state: 'downloading', percent: 0 })
  autoUpdater.downloadUpdate().catch((e: unknown) => void log('error', e))
}

async function check(isInteractive: boolean): Promise<UpdateStatus> {
  if (!feed) return emit({ interactive: isInteractive })
  // đang tải / đã tải xong → chỉ báo lại trạng thái hiện tại
  if (status.state === 'downloading' || status.state === 'downloaded') {
    interactive = isInteractive
    return emit({})
  }
  if (running) return running
  interactive = isInteractive
  emit({ state: 'checking', message: undefined })
  running = autoUpdater
    .checkForUpdates()
    .then(() => status)
    .catch((e: unknown) => {
      void log('error', e)
      return emit({ state: 'error', message: friendlyUpdateError(e) })
    })
    .finally(() => {
      running = null
    })
  return running
}

/** Gọi một lần khi app sẵn sàng. isDirty: dự án còn thay đổi chưa lưu; beforeQuit: bỏ qua hộp hỏi khi đóng. */
export async function initUpdater(opts: { isDirty: () => boolean; beforeQuit: () => void }): Promise<void> {
  hooks = opts
  ipcMain.handle(IPC.updateStatus, () => status)
  ipcMain.handle(IPC.updateCheck, () => check(true))
  ipcMain.handle(IPC.updateInstall, () => {
    if (status.state !== 'downloaded') throw new Error('Chưa có bản cập nhật đã tải xong.')
    if (hooks.isDirty()) throw new Error('Hãy lưu dự án trước khi khởi động lại để cập nhật.')
    void log('info', `cài bản ${status.version}`)
    hooks.beforeQuit()
    // Windows: cài im lặng vào đúng thư mục cũ rồi mở lại app; Mac: Squirrel thay app rồi mở lại
    setImmediate(() => autoUpdater.quitAndInstall(true, true))
  })
  ipcMain.handle(IPC.updateOpenDownload, async () => {
    if (!feed || !status.version) return
    const url = downloadUrlFor(feed, status.version, process.platform, process.arch)
    if (url) await shell.openExternal(url)
  })

  if (!app.isPackaged) {
    emit({ state: 'disabled', message: 'Bản chạy thử (dev) không tự cập nhật.' })
    return
  }
  const cfg = await readFile(join(process.resourcesPath, 'app-update.yml'), 'utf8').catch(() => null)
  feed = cfg ? parseUpdateConfig(cfg) : null
  if (!feed) {
    emit({ state: 'disabled', message: 'Bản build này chưa gắn nguồn cập nhật (build tại máy). Bản phát hành qua GitHub sẽ tự cập nhật.' })
    return
  }

  // --update-force-auto chỉ có hiệu lực trong chế độ smoke-test (kiểm thử luồng tải trên Mac chưa ký số)
  const forceAuto = process.argv.includes('--update-force-auto') && process.argv.some((x) => x.startsWith('--smoke-test='))
  const autoInstall = forceAuto || process.platform !== 'darwin' || (await macSignedWithDeveloperId())
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = autoInstall
  autoUpdater.allowPrerelease = false
  autoUpdater.allowDowngrade = false
  autoUpdater.logger = {
    info: (m?: unknown) => void log('info', m),
    warn: (m?: unknown) => void log('warn', m),
    error: (m?: unknown) => void log('error', m),
    debug: () => undefined,
  }
  autoUpdater.on('update-available', (info) => {
    emit({ state: 'available', version: info.version, notes: plainNotes(info.releaseNotes), percent: undefined, message: undefined })
    if (status.autoInstall) startDownload()
  })
  autoUpdater.on('update-not-available', () => emit({ state: 'latest', version: undefined, notes: undefined, checkedAt: new Date().toISOString() }))
  autoUpdater.on('download-progress', (p) => emit({ state: 'downloading', percent: Math.round(p.percent) }))
  autoUpdater.on('update-downloaded', (info) => emit({ state: 'downloaded', version: info.version, percent: 100 }))
  autoUpdater.on('error', (e) => {
    void log('error', e)
    if ((status.state === 'downloading' || status.state === 'downloaded') && process.platform === 'darwin') {
      // Mac từ chối thay app (thường do chưa ký số) → chuyển sang tải tay, không báo lỗi khó hiểu
      autoUpdater.autoInstallOnAppQuit = false
      emit({ state: 'available', autoInstall: false, percent: undefined, message: 'Máy này không tự cài được — tải bản mới và cài đè.' })
      return
    }
    emit({ state: 'error', message: friendlyUpdateError(e) })
  })
  emit({ state: 'idle', autoInstall })
  void log('info', `khởi động ${app.getVersion()} · nguồn ${JSON.stringify(feed)} · tự cài: ${autoInstall}`)

  const auto = async (): Promise<void> => {
    const s = await loadSettings()
    if (s.updates?.autoCheck !== false) await check(false)
  }
  setTimeout(() => void auto(), FIRST_CHECK_DELAY_MS)
  setInterval(() => void auto(), CHECK_EVERY_MS)
}

/** Menu "Kiểm tra cập nhật…" */
export function checkForUpdatesFromMenu(): void {
  void check(true)
}
