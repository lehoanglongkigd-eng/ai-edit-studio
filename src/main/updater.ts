/**
 * TỰ CẬP NHẬT ỨNG DỤNG (electron-updater).
 *
 * Nguồn cập nhật được ghi vào app lúc build (resources/app-update.yml — xem electron-builder.cjs):
 * GitHub Releases hoặc máy chủ web. Mỗi lần mở app (và 6 giờ/lần) kiểm tra bản mới:
 *  - Windows (NSIS) & Mac đã ký Developer ID: electron-updater tải ngầm → "Khởi động lại để cập nhật" (cài im lặng).
 *  - Mac chưa ký Developer ID (ký ad-hoc): Squirrel.Mac từ chối cài → app TỰ cập nhật bằng cách riêng:
 *    tải .zip đúng kiến trúc, kiểm tra sha512 + chữ ký + mã app, giải nén sẵn; khi khởi động lại (hoặc tắt app)
 *    một script tách rời đợi app thoát rồi thay thư mục .app trong Applications và mở lại.
 *  - (0.9.7) App bị macOS chạy từ chỗ tạm (mở thẳng trong cửa sổ .dmg, mở từ Downloads…): bản mới cài vào Applications
 *    (thay bản cũ ở đó nếu có) rồi mở bản trong Applications.
 *  - Không tự thay được (không có quyền ghi): báo bản mới + link tải DMG.
 * Dự án, kiểu edit, cài đặt, API key nằm ngoài thư mục app nên cập nhật không làm mất dữ liệu.
 * Nhật ký: <userData>/logs/updater.log
 */
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants, createWriteStream } from 'node:fs'
import { access, appendFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { app, BrowserWindow, ipcMain, net, shell } from 'electron'
import { autoUpdater, type UpdateInfo } from 'electron-updater'
import { IPC, type UpdateStatus } from '@shared/ipc'
import { loadSettings, paths } from './store'
import {
  downloadUrlFor,
  friendlyUpdateError,
  MAC_SWAP_SCRIPT,
  macBundleOf,
  macUpdatePlan,
  parseUpdateConfig,
  pickMacZip,
  plainNotes,
  releaseAssetUrl,
  translocationOrigin,
  type UpdateFeed,
} from './updater-core'

const FIRST_CHECK_DELAY_MS = 12_000
const CHECK_EVERY_MS = 6 * 3600_000

let status: UpdateStatus = { state: 'idle', current: app.getVersion(), autoInstall: true }
let feed: UpdateFeed | null = null
let interactive = false
let running: Promise<UpdateStatus> | null = null
let hooks: { isDirty: () => boolean; beforeQuit: () => void } = { isDirty: () => false, beforeQuit: () => undefined }
/** auto: electron-updater tự cài · mac-self: Mac tự thay app (bộ riêng) · manual: báo bản mới + link tải */
let mode: 'auto' | 'mac-self' | 'manual' = 'auto'
let macManualReason: string | null = null
/** Mac: bản mới đã giải nén & kiểm tra, chờ thay khi app thoát */
let macPending: { version: string; app: string } | null = null
/** (0.9.7) Mac tự cập nhật: thay app nào, cài vào thư mục nào (xem macUpdatePlan) */
let macPlan: { old: string; dir: string; moved: boolean } | null = null
const execFileP = promisify(execFile)
const pendingDir = (): string => join(paths.userData, 'pending-update')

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

/** Đọc một khoá trong Info.plist của một app */
async function plistValue(bundle: string, key: string): Promise<string> {
  const r = await execFileP('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', join(bundle, 'Contents', 'Info.plist')])
  return r.stdout.trim()
}

/**
 * Mac chưa ký Developer ID: app có tự thay được không; trả lý do nếu không. (0.9.7) App đang chạy từ chỗ tạm của macOS
 * (mở thẳng trong cửa sổ .dmg, mở từ Downloads…) vẫn tự cập nhật được: bản mới cài vào Applications.
 */
async function macSelfUpdateBlocker(): Promise<string | null> {
  const bundle = macBundleOf(app.getPath('exe'))
  if (!bundle) return 'không xác định được vị trí app'
  const mounts = /\/AppTranslocation\//.test(bundle) ? await execFileP('/sbin/mount').then((r) => r.stdout).catch(() => '') : ''
  const plan = macUpdatePlan(bundle, translocationOrigin(mounts, bundle))
  if (plan.old !== bundle) void log('info', `app đang chạy từ ${bundle} → bản mới sẽ cài vào ${plan.old}`)
  try {
    await access(plan.dir, constants.W_OK)
    if (await stat(plan.old).then(() => true, () => false)) {
      await access(plan.old, constants.W_OK)
      // trong Applications đã có app trùng tên nhưng là app khác → không đè
      if (plan.old !== bundle && (await plistValue(plan.old, 'CFBundleIdentifier').catch(() => '')) !== (await plistValue(bundle, 'CFBundleIdentifier'))) {
        return `thư mục Applications đã có một app khác cùng tên «${basename(plan.old)}»`
      }
    }
  } catch {
    return plan.moved ? 'app đang chạy thẳng từ file cài .dmg và tài khoản này không có quyền ghi vào Applications — hãy kéo NSV Edit vào Applications rồi mở lại' : 'tài khoản máy này không có quyền ghi vào thư mục chứa app'
  }
  macPlan = plan
  return null
}

/** Tải file về đĩa (theo dõi %, ngắt nếu 60 giây không nhận được dữ liệu); trả sha512 base64 */
async function downloadTo(url: string, dest: string, size: number | undefined, onPercent: (p: number) => void): Promise<string> {
  const ctrl = new AbortController()
  let idle = setTimeout(() => ctrl.abort(), 60_000)
  try {
    const res = await net.fetch(url, { signal: ctrl.signal, cache: 'no-store' })
    if (!res.ok || !res.body) throw new Error(`Máy chủ cập nhật trả lỗi HTTP ${res.status}`)
    const total = size || Number(res.headers.get('content-length')) || 0
    const hash = createHash('sha512')
    let got = 0
    let last = -1
    const meter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        clearTimeout(idle)
        idle = setTimeout(() => ctrl.abort(), 60_000)
        hash.update(chunk)
        got += chunk.length
        const pct = total ? Math.min(99, Math.floor((got * 100) / total)) : 0
        if (pct !== last) {
          last = pct
          onPercent(pct)
        }
        cb(null, chunk)
      },
    })
    await pipeline(Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]), meter, createWriteStream(dest))
    return hash.digest('base64')
  } finally {
    clearTimeout(idle)
  }
}

/** Mac tự cập nhật: tải .zip → kiểm tra → giải nén sẵn; lỗi thì chuyển về cách tải tay */
async function macSelfDownload(info: UpdateInfo): Promise<void> {
  const version = info.version
  emit({ state: 'downloading', version, percent: 0 })
  try {
    if (!feed) throw new Error('Không có nguồn cập nhật')
    const file = pickMacZip(info.files, process.arch)
    if (!file) throw new Error(`Bản ${version} không có gói .zip cho Mac ${process.arch}`)
    const url = releaseAssetUrl(feed, version, file.url)
    if (!url) throw new Error(`Tên file cập nhật không hợp lệ: ${file.url}`)
    const dir = pendingDir()
    await rm(dir, { recursive: true, force: true })
    await mkdir(join(dir, 'staged'), { recursive: true })
    const zip = join(dir, basename(file.url))
    void log('info', `Mac tự cập nhật: tải ${url}`)
    const sha = await downloadTo(url, zip, file.size, (percent) => emit({ state: 'downloading', version, percent }))
    if (sha !== file.sha512) throw new Error('sha512 checksum mismatch')
    const staged = join(dir, 'staged')
    await execFileP('/usr/bin/ditto', ['-x', '-k', zip, staged])
    await rm(zip, { force: true })
    const name = (await readdir(staged)).find((n) => n.endsWith('.app'))
    if (!name) throw new Error('Gói cập nhật không chứa ứng dụng .app')
    const next = join(staged, name)
    // đúng app này, đúng phiên bản, chữ ký nguyên vẹn
    const current = macBundleOf(app.getPath('exe'))
    if (!current) throw new Error('Không xác định được vị trí app')
    const [idNow, idNew, verNew] = await Promise.all([plistValue(current, 'CFBundleIdentifier'), plistValue(next, 'CFBundleIdentifier'), plistValue(next, 'CFBundleShortVersionString')])
    if (idNew !== idNow) throw new Error(`Gói cập nhật là app khác (${idNew})`)
    if (verNew !== version) throw new Error(`Gói cập nhật sai phiên bản (${verNew} ≠ ${version})`)
    await execFileP('/usr/bin/codesign', ['--verify', '--deep', '--strict', next])
    await execFileP('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', next]).catch(() => undefined)
    macPending = { version, app: next }
    void log('info', `Mac tự cập nhật: bản ${version} sẵn sàng (${next})`)
    emit({ state: 'downloaded', version, percent: 100 })
  } catch (e) {
    void log('error', e)
    macPending = null
    mode = 'manual'
    void rm(pendingDir(), { recursive: true, force: true }).catch(() => undefined)
    emit({ state: 'available', version, autoInstall: false, percent: undefined, message: `Không tự cập nhật được (${friendlyUpdateError(e)}) — tải bản mới và cài đè.` })
  }
}

/** Mac: chạy script tách rời — đợi app thoát, thay app trong Applications, (mở lại) */
function macSelfInstall(relaunch: boolean): boolean {
  const pending = macPending
  const plan = macPlan
  if (!pending || !plan) return false
  macPending = null
  const target = join(plan.dir, basename(pending.app))
  void log('info', `Mac tự cập nhật: thay ${plan.old} → ${target} (mở lại: ${relaunch})`)
  const child = spawn('/bin/sh', ['-c', MAC_SWAP_SCRIPT, 'nsv-update', String(process.pid), plan.old, pending.app, target, relaunch ? '1' : '0', logPath()], {
    detached: true,
    stdio: 'ignore',
  })
  child.unref()
  return true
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
    if (mode === 'mac-self' && !macPending) throw new Error('Bản cập nhật chưa sẵn sàng — thử kiểm tra lại.')
    void log('info', `cài bản ${status.version}`)
    hooks.beforeQuit()
    if (mode === 'mac-self') {
      macSelfInstall(true)
      setImmediate(() => app.quit())
      return
    }
    // Windows: cài im lặng vào đúng thư mục cũ rồi mở lại app; Mac đã ký: Squirrel thay app rồi mở lại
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
  if (process.platform !== 'darwin' || forceAuto || (await macSignedWithDeveloperId())) mode = 'auto'
  else {
    macManualReason = await macSelfUpdateBlocker()
    mode = macManualReason ? 'manual' : 'mac-self'
    // bản tải dở / chưa cài từ lần trước
    await rm(pendingDir(), { recursive: true, force: true }).catch(() => undefined)
    // tắt app khi đã tải xong → tự thay bằng bản mới (giống Windows), lần mở sau là bản mới
    app.on('will-quit', () => {
      if (mode === 'mac-self') macSelfInstall(false)
    })
  }
  const autoInstall = mode !== 'manual'
  autoUpdater.autoDownload = false
  // Windows: KHÔNG tự cài khi tắt app — trình cài chạy ngầm 5–20 giây và tắt cưỡng bức mọi tiến trình NSV Edit; người dùng mở lại
  // app trong lúc đó (hoặc Claude gọi app chạy nền) → app biến mất, không tự mở lại (trông như văng). Chỉ cài khi bấm
  // «Khởi động lại để cập nhật» (quitAndInstall: cài xong tự mở lại).
  autoUpdater.autoInstallOnAppQuit = mode === 'auto' && process.platform !== 'win32'
  autoUpdater.allowPrerelease = false
  autoUpdater.allowDowngrade = false
  autoUpdater.logger = {
    info: (m?: unknown) => void log('info', m),
    warn: (m?: unknown) => void log('warn', m),
    error: (m?: unknown) => void log('error', m),
    debug: () => undefined,
  }
  autoUpdater.on('update-available', (info) => {
    emit({
      state: 'available',
      version: info.version,
      notes: plainNotes(info.releaseNotes),
      percent: undefined,
      message: mode === 'manual' && macManualReason ? `Máy này chưa tự cập nhật được: ${macManualReason}.` : undefined,
    })
    if (mode === 'auto') startDownload()
    else if (mode === 'mac-self') void macSelfDownload(info)
  })
  autoUpdater.on('update-not-available', () => emit({ state: 'latest', version: undefined, notes: undefined, checkedAt: new Date().toISOString() }))
  autoUpdater.on('download-progress', (p) => emit({ state: 'downloading', percent: Math.round(p.percent) }))
  autoUpdater.on('update-downloaded', (info) => emit({ state: 'downloaded', version: info.version, percent: 100 }))
  autoUpdater.on('error', (e) => {
    void log('error', e)
    if (mode === 'auto' && (status.state === 'downloading' || status.state === 'downloaded') && process.platform === 'darwin') {
      // Mac từ chối thay app (thường do chưa ký số) → chuyển sang tải tay, không báo lỗi khó hiểu
      autoUpdater.autoInstallOnAppQuit = false
      emit({ state: 'available', autoInstall: false, percent: undefined, message: 'Máy này không tự cài được — tải bản mới và cài đè.' })
      return
    }
    emit({ state: 'error', message: friendlyUpdateError(e) })
  })
  emit({ state: 'idle', autoInstall })
  void log('info', `khởi động ${app.getVersion()} · nguồn ${JSON.stringify(feed)} · cách cập nhật: ${mode}${macManualReason ? ` (${macManualReason})` : ''}`)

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
