/**
 * CHỐNG VĂNG & GHI LẠI KHI VĂNG (main process).
 *  - Nhật ký ra file (log.ts) + crashReporter lưu dump trên máy (không gửi đi đâu).
 *  - Lỗi JS chưa bắt ở main → ghi nhật ký, app chạy tiếp (không bung hộp lỗi «A JavaScript error occurred…» rồi treo).
 *  - Giao diện bị dừng (renderer crash / hết bộ nhớ) → ghi nhật ký rồi tải lại cửa sổ; dừng liên tục thì hỏi người dùng.
 *  - Card đồ hoạ làm văng (hay gặp trên Windows: driver cũ / card yếu) ≥ 2 lần một phiên → lần mở sau chạy không tăng tốc phần cứng
 *    (Chromium văng hẳn «GPU process isn't usable» khi GPU chết liên tục). Tự thử lại tăng tốc sau 30 ngày.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { release, totalmem } from 'node:os'
import { join } from 'node:path'
import { app, crashReporter, dialog, shell, type BrowserWindow } from 'electron'
import { APP_NAME } from '@shared/app'
import { flushLog, initLog, logDir, writeLog } from './log'

const GPU_RETRY_MS = 30 * 86_400_000

interface GpuState {
  disable: boolean
  crashes: number
  at: number
}

const gpuFile = (): string => join(app.getPath('userData'), 'gpu-state.json')

function readGpuState(): GpuState | null {
  try {
    const j = JSON.parse(readFileSync(gpuFile(), 'utf8')) as Partial<GpuState>
    return typeof j.at === 'number' ? { disable: !!j.disable, crashes: Number(j.crashes) || 0, at: j.at } : null
  } catch {
    return null
  }
}

const err = (e: unknown): string => (e instanceof Error ? (e.stack ?? e.message) : String(e))

/** lý do dừng của Chromium → tiếng Việt dễ hiểu */
export function goneReason(reason: string): string {
  return (
    {
      crashed: 'bị lỗi và dừng đột ngột',
      oom: 'hết bộ nhớ (RAM)',
      killed: 'bị hệ điều hành / phần mềm khác tắt',
      'launch-failed': 'không khởi động được',
      'integrity-failure': 'lỗi toàn vẹn mã (phần mềm diệt virus chặn?)',
      'abnormal-exit': 'thoát bất thường',
      'memory-eviction': 'bị hệ điều hành thu hồi bộ nhớ',
    }[reason] ?? reason
  )
}

/** Gọi một lần ở đầu main (TRƯỚC app ready: tắt tăng tốc phần cứng chỉ có tác dụng trước ready) */
export function initCrashGuard(): void {
  initLog(app.getPath('userData'), `${APP_NAME} ${app.getVersion()} · ${process.platform} ${release()} ${process.arch} · RAM ${Math.round(totalmem() / 2 ** 30)} GB · Electron ${process.versions.electron} · ${app.isPackaged ? 'bản cài' : 'bản dev'}`)
  try {
    crashReporter.start({ uploadToServer: false })
  } catch (e) {
    writeLog('warn', `Không bật được crashReporter: ${err(e)}`)
  }
  // ghi ra stdout đã đóng (chạy không có console) → EPIPE: bỏ qua thay vì thành lỗi chưa bắt
  process.stdout?.on?.('error', () => undefined)
  process.stderr?.on?.('error', () => undefined)
  process.on('uncaughtException', (e) => writeLog('fatal', `Lỗi chưa bắt ở main: ${err(e)}`, true))
  process.on('unhandledRejection', (r) => writeLog('error', `Promise lỗi chưa bắt ở main: ${err(r)}`, true))
  process.on('exit', () => flushLog())

  const gpu = readGpuState()
  if (gpu?.disable && Date.now() - gpu.at < GPU_RETRY_MS) {
    app.disableHardwareAcceleration()
    writeLog('warn', `Card đồ hoạ đã làm app văng ${gpu.crashes} lần (${new Date(gpu.at).toLocaleString()}) → chạy không tăng tốc phần cứng`)
  }
  let gpuCrashes = 0
  app.on('child-process-gone', (_e, d) => {
    if (d.reason === 'clean-exit') return
    writeLog('error', `Tiến trình phụ dừng: ${d.type}${d.name ? ` (${d.name})` : ''} — ${goneReason(d.reason)}, mã ${d.exitCode}`, true)
    if (d.type !== 'GPU' || d.reason === 'killed') return
    gpuCrashes++
    if (gpuCrashes === 2) {
      try {
        writeFileSync(gpuFile(), JSON.stringify({ disable: true, crashes: gpuCrashes, at: Date.now() }))
        writeLog('warn', 'GPU văng nhiều lần → lần mở sau sẽ tắt tăng tốc phần cứng', true)
      } catch (e) {
        writeLog('warn', `Không ghi được gpu-state.json: ${err(e)}`)
      }
    }
  })
  app.on('render-process-gone', (_e, wc, d) => {
    let page = ''
    try {
      page = new URL(wc.getURL()).searchParams.get('worker') ?? 'giao diện chính'
    } catch {
      // trang chưa tải
    }
    writeLog('error', `Cửa sổ ${page || '(chưa tải)'} bị dừng: ${goneReason(d.reason)} (${d.reason}, mã ${d.exitCode})`, true)
  })
  app.on('will-quit', () => {
    writeLog('info', 'Thoát app', true)
  })
}

/** mở thư mục nhật ký trong Finder / Explorer */
export async function openLogFolder(): Promise<void> {
  flushLog()
  const d = logDir()
  if (d) await shell.openPath(d)
}

const crashTimes: number[] = []

/**
 * Cửa sổ chính bị dừng (không phải tự đóng) → tải lại (dự án có bản tự lưu). Dừng ≥ 3 lần trong 2 phút → hỏi:
 * Tải lại / Mở thư mục nhật ký / Thoát — để không lặp vô hạn.
 */
export function recoverWindow(w: BrowserWindow, reason: string, onReload: () => void): void {
  const now = Date.now()
  crashTimes.push(now)
  while (crashTimes.length && now - crashTimes[0] > 120_000) crashTimes.shift()
  const reload = (): void => {
    if (w.isDestroyed()) return
    onReload()
    writeLog('warn', 'Tải lại giao diện sau khi bị dừng', true)
    w.webContents.reload()
  }
  if (crashTimes.length < 3) {
    setTimeout(reload, 400)
    return
  }
  if (w.isDestroyed()) return
  const choice = dialog.showMessageBoxSync(w, {
    type: 'error',
    buttons: ['Tải lại', 'Mở thư mục nhật ký', 'Thoát'],
    defaultId: 0,
    cancelId: 2,
    title: APP_NAME,
    message: `Giao diện ${APP_NAME} bị dừng nhiều lần.`,
    detail: `Lý do: ${goneReason(reason)}. Dự án đang mở có bản tự lưu.\nNếu lặp lại, gửi file nsv-edit.log trong thư mục nhật ký cho người hỗ trợ.`,
  })
  if (choice === 0) reload()
  else if (choice === 1) {
    void openLogFolder()
    reload()
  } else app.quit()
}
