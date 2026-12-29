/**
 * MAIN PROCESS — vòng đời ứng dụng, cửa sổ, bảo mật.
 * Renderer chạy cô lập (contextIsolation + sandbox, không nodeIntegration);
 * mọi truy cập file/FFmpeg/AI đi qua IPC đã khai báo trong @shared/ipc.
 */
import { APP_NAME } from '@shared/app'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { rm } from 'node:fs/promises'
import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, shell } from 'electron'
import { IPC } from '@shared/ipc'
import { abortRuns, phoneLearn, registerIpc } from './ipc'
import { allowPath, handleMediaProtocol, registerMediaScheme } from './protocol'
import { loadSettings, paths } from './store'
import { checkForUpdatesFromMenu, initUpdater } from './updater'
import { closeRender, isRasterWindow } from './render/service'
import { closePhone, registerPhoneIpc, ringPhones, startPhone } from './phone/host'
import { closeTemplates, initTemplates, jobQueue, phoneDeps, registerTemplateIpc, stopJobs, syncControlServer } from './templates/service'
import { initCrashGuard, openLogFolder, recoverWindow } from './crash'
import { writeLog } from './log'
import { setFfmpegFailHook } from './media/ffmpeg'

// nhật ký ra file + bắt lỗi chưa bắt + tắt GPU nếu lần trước card đồ hoạ làm văng — phải chạy trước app ready
initCrashGuard()
// lệnh ffmpeg lỗi → ghi đủ lệnh + mã thoát + đuôi stderr vào nsv-edit.log (lỗi không ghi lý do như mã 222 vẫn lần ra được)
setFfmpegFailHook(({ args, code, stderr }) =>
  writeLog('warn', `[ffmpeg] thoát mã ${code}${process.arch === 'x64' && app.runningUnderARM64Translation ? ' (bản Intel chạy qua Rosetta)' : ''}: ffmpeg ${args.map((a) => (/[\s"']/.test(a) ? JSON.stringify(a) : a)).join(' ').slice(0, 3000)}\n${stderr.trim().split('\n').slice(-20).join('\n') || '(stderr trống)'}`, true),
)
registerMediaScheme()
// (0.16) tên app trên thông báo Windows: phải trùng appId của bản cài (electron-builder.cjs) thì thông báo mới hiện
if (process.platform === 'win32' && app.isPackaged) app.setAppUserModelId('vn.aieditstudio.app')

const argValue = (name: string): string | undefined => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const smokeOut = argValue('smoke-test')
const smokeExport = argValue('smoke-export')
const smokeActions = argValue('smoke-actions')
let pendingOpen = argValue('open')
/** mở nền (Claude gọi qua MCP khi app chưa mở): không cửa sổ, ẩn Dock, rảnh lâu thì tự thoát */
let background = process.argv.includes('--background') && !smokeOut
let lastActivity = Date.now()
let mainWindow: BrowserWindow | null = null
/** (0.16) thông báo đang hiện: giữ lại để còn bấm được, có cái mới thì thay cái cũ */
let notice: Notification | null = null

// một phiên bản duy nhất (theo thư mục dữ liệu): mở lần hai → đưa cửa sổ đang có lên (kèm file cần mở)
if (!smokeOut && !app.requestSingleInstanceLock()) {
  app.quit()
  process.exit(0)
}
app.on('second-instance', (_e, argv) => {
  const open = argv.find((a) => a.startsWith('--open='))?.slice(7)
  if (argv.includes('--background')) return
  showMainWindow(open)
})
let dirtyState: { dirty: boolean; projectId: string | null } = { dirty: false, projectId: null }
let forceClose = false
/** đang thoát app (⌘Q / menu Thoát / cập nhật) — khi đó đóng cửa sổ là thoát thật, không về trang chủ */
let quitting = false

function createWindow(): BrowserWindow {
  forceClose = false
  dirtyState = { dirty: false, projectId: null }
  const isMac = process.platform === 'darwin'
  const w = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1100,
    minHeight: 680,
    show: false,
    backgroundColor: '#09090b',
    title: APP_NAME,
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    trafficLightPosition: { x: 14, y: 18 },
    // (0.18) nút thu / phóng / đóng nằm thẳng trên nền, không có dải màu riêng
    titleBarOverlay: isMac ? undefined : { color: '#00000000', symbolColor: '#f3f3f6', height: 60 },
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  })
  w.once('ready-to-show', () => {
    if (!smokeOut) w.show()
  })
  // Hỏi trước khi đóng nếu dự án còn thay đổi chưa lưu
  w.on('close', (ev) => {
    // kiểu CapCut: đang mở dự án mà bấm nút đóng cửa sổ → về trang chủ (tạo / mở dự án); ở trang chủ bấm đóng mới thoát
    if (!forceClose && !smokeOut && !quitting && dirtyState.projectId && !w.webContents.isCrashed()) {
      ev.preventDefault()
      w.webContents.send(IPC.appGoHome)
      return
    }
    if (forceClose || smokeOut || !dirtyState.dirty) return
    ev.preventDefault()
    const choice = dialog.showMessageBoxSync(w, {
      type: 'question',
      buttons: ['Lưu', 'Không lưu', 'Huỷ'],
      defaultId: 0,
      cancelId: 2,
      title: APP_NAME,
      message: 'Dự án có thay đổi chưa lưu.',
      detail: 'Bạn muốn lưu trước khi đóng?',
    })
    if (choice === 2) quitting = false
    if (choice === 0) w.webContents.send(IPC.appSaveAndClose)
    else if (choice === 1) {
      const id = dirtyState.projectId
      forceClose = true
      void (id ? rm(join(paths.userData, 'autosave', `${id.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`), { force: true }) : Promise.resolve()).finally(() => w.close())
    }
  })
  // Chặn điều hướng/popup lạ; link http(s) mở bằng trình duyệt ngoài
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  // chỉ cho tải lại chính trang app — thả file (video/ảnh từ Explorer/Finder) ra ngoài vùng nhận thì Chromium mở file đó thay
  // cả giao diện (mất dự án đang sửa) → chặn mọi điều hướng khác
  w.webContents.on('will-navigate', (ev, url) => {
    const bare = url.split(/[?#]/)[0]
    const dev = process.env.ELECTRON_RENDERER_URL
    const ok = dev ? bare.startsWith(dev) : bare === pathToFileURL(join(__dirname, '../renderer/index.html')).href
    if (!ok) {
      ev.preventDefault()
      writeLog('warn', `Chặn điều hướng cửa sổ chính tới ${bare.slice(0, 200)}`)
    }
  })
  if (process.env.ELECTRON_RENDERER_URL) void w.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void w.loadFile(join(__dirname, '../renderer/index.html'))
  return w
}

function buildMenu(): void {
  const isMac = process.platform === 'darwin'
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(isMac
        ? [
            {
              label: APP_NAME,
              submenu: [
                { role: 'about' as const },
                { label: 'Kiểm tra cập nhật…', click: () => checkForUpdatesFromMenu() },
                { type: 'separator' as const },
                { role: 'services' as const },
                { type: 'separator' as const },
                { role: 'hide' as const },
                { role: 'hideOthers' as const },
                { role: 'unhide' as const },
                { type: 'separator' as const },
                { role: 'quit' as const },
              ],
            },
          ]
        : []),
      { role: 'editMenu' },
      {
        label: 'Xem',
        submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'togglefullscreen' }],
      },
      { role: 'windowMenu' },
      { label: 'Trợ giúp', submenu: [{ label: 'Kiểm tra cập nhật…', click: () => checkForUpdatesFromMenu() }] },
    ]),
  )
}

// macOS: mở file dự án từ Finder
app.on('open-file', (ev, file) => {
  ev.preventDefault()
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.appOpenProject, file)
  else if (app.isReady()) showMainWindow(file)
  else pendingOpen = file
})

app.whenReady().then(async () => {
  app.setAboutPanelOptions({ applicationName: APP_NAME, applicationVersion: app.getVersion(), copyright: 'Nguồn Sống Việt' })
  const settings = await loadSettings()
  for (const dir of [paths.cache, paths.projectsDir(settings)]) {
    await mkdir(dir, { recursive: true }).catch(() => undefined)
    allowPath(dir)
  }
  handleMediaProtocol()
  registerIpc()
  ipcMain.on(IPC.appSetDirty, (_e, st: { dirty: boolean; projectId: string | null }) => {
    dirtyState = st
  })
  ipcMain.on(IPC.appCloseNow, () => {
    forceClose = true
    mainWindow?.close()
  })
  ipcMain.handle(IPC.appAskSave, (e, action: string): 'save' | 'discard' | 'cancel' => {
    const w = BrowserWindow.fromWebContents(e.sender)
    const opts = { type: 'question' as const, buttons: ['Lưu', 'Không lưu', 'Huỷ'], defaultId: 0, cancelId: 2, title: APP_NAME, message: 'Dự án có thay đổi chưa lưu.', detail: `Bạn muốn lưu trước khi ${String(action).slice(0, 60)}?` }
    const choice = w ? dialog.showMessageBoxSync(w, opts) : dialog.showMessageBoxSync(opts)
    return choice === 0 ? 'save' : choice === 1 ? 'discard' : 'cancel'
  })
  ipcMain.handle(IPC.appOpenLogs, () => openLogFolder())
  // lỗi giao diện bắt được (ErrorBoundary / window.onerror) → nhật ký
  ipcMain.on(IPC.appLogError, (_e, text: unknown) => writeLog('error', `[renderer] ${String(text).slice(0, 4000)}`, true))
  buildMenu()
  registerTemplateIpc()
  registerPhoneIpc()
  // hàng đợi Mẫu nhanh (khôi phục job dở) + cổng điều khiển cho Claude
  void initTemplates({
    broadcast: (ch, payload) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(ch, payload)
    },
    openProject: async (file) => {
      if (!existsSync(file)) return false
      showMainWindow(file)
      return true
    },
    touch: () => {
      lastActivity = Date.now()
    },
    notify: (n) => {
      const open = mainWindow && !mainWindow.isDestroyed()
      if (smokeOut || (open && mainWindow!.isFocused()) || !Notification.isSupported()) return
      notice?.close()
      const now = new Notification({ title: n.title, body: n.body })
      notice = now
      now.on('click', () => showMainWindow())
      now.show()
      if (n.brief) setTimeout(() => now.close(), 4000)
    },
    notifyPhone: (id, n) => void ringPhones({ id, title: n.title, body: n.body }).catch((e: Error) => console.error('[phone]', e)),
    log: (m) => console.log(m),
  }).catch((e: Error) => console.error('[templates] khởi động hàng đợi lỗi:', e))
  // cổng cho Claude bật độc lập: hàng đợi hỏng lúc mở app thì lệnh của Claude tự khởi động lại hàng đợi
  void syncControlServer().catch((e: Error) => console.error('[control]', e))
  void startPhone({ ...phoneDeps((m) => console.log(m)), learn: phoneLearn }).catch((e: Error) => console.error('[phone]', e))
  if (background) enterBackground()
  else mainWindow = openMainWindow()
  void initUpdater({
    isDirty: () => dirtyState.dirty,
    beforeQuit: () => {
      forceClose = true
    },
  })

  let smokeStarted = false
  ipcMain.on(IPC.appReady, (e) => {
    if (!mainWindow || e.sender !== mainWindow.webContents) return
    if (pendingOpen && existsSync(pendingOpen)) mainWindow.webContents.send(IPC.appOpenProject, resolve(pendingOpen))
    pendingOpen = undefined
    if (smokeOut && !smokeStarted) {
      smokeStarted = true
      // Chế độ kiểm thử tự động: (tuỳ chọn) xuất video từ giao diện, chụp màn hình rồi thoát
      setTimeout(async () => {
        for (const act of (smokeActions ?? '').split(',').filter(Boolean)) {
          const r: unknown = await mainWindow!.webContents
            .executeJavaScript(`window.__aiesSmokeAction && window.__aiesSmokeAction(${JSON.stringify(act)})`)
            .catch((e: Error) => `lỗi: ${e.message}`)
          console.log(`[smoke-action] ${act} → ${String(r)}`)
        }
        if (smokeExport) {
          const r: unknown = await mainWindow!.webContents
            .executeJavaScript(`window.__aiesSmokeExport && window.__aiesSmokeExport(${JSON.stringify(resolve(smokeExport))})`)
            .catch((e: Error) => `lỗi: ${e.message}`)
          console.log(`[smoke-export] ${String(r)}`)
        }
        // chờ React vẽ lại trạng thái cuối (badge "đang xử lý", toast) trước khi chụp
        await mainWindow!.webContents.executeJavaScript('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))').catch(() => undefined)
        const img = await mainWindow!.webContents.capturePage()
        await writeFile(resolve(smokeOut), img.toPNG())
        console.log(`[smoke-test] saved ${resolve(smokeOut)} ${img.getSize().width}x${img.getSize().height}`)
        app.quit()
      }, Number(argValue('smoke-delay') ?? 3500))
    }
  })

  app.on('activate', () => {
    if (!mainWindow || mainWindow.isDestroyed()) showMainWindow()
  })

  // chạy nền: rảnh (không job, không lệnh từ Claude) 10 phút → tự thoát
  setInterval(() => {
    if (background && (!mainWindow || mainWindow.isDestroyed()) && !jobsBusy() && Date.now() - lastActivity > 10 * 60_000) app.quit()
  }, 60_000).unref()
}).catch((e: Error) => {
  // khởi động hỏng: không để tiến trình treo không cửa sổ mà vẫn giữ khoá «một phiên bản» (mở lại app sẽ im lặng thoát)
  writeLog('fatal', `Khởi động lỗi: ${e.stack ?? e.message}`, true)
  if (!background) dialog.showErrorBox(APP_NAME, `Không khởi động được ${APP_NAME}:\n${e.message}\n\nGửi file nsv-edit.log (thư mục dữ liệu app → logs) cho người hỗ trợ.`)
  app.exit(1)
})

/** cửa sổ chính + log renderer + chuyển sang chạy nền khi đóng mà job còn chạy */
function openMainWindow(): BrowserWindow {
  const w = createWindow()
  w.webContents.on('console-message', (details) => {
    if (smokeOut || !app.isPackaged) console.log(`[renderer:${details.level}] ${details.message}`)
    else if (details.level === 'error' || details.level === 'warning') writeLog(details.level === 'error' ? 'error' : 'warn', `[renderer] ${details.message.slice(0, 2000)}`)
  })
  // giao diện văng (lỗi / hết RAM) → ghi nhật ký rồi tải lại thay vì để cửa sổ trắng
  w.webContents.on('render-process-gone', (_e, d) => {
    if (d.reason === 'clean-exit') return
    recoverWindow(w, d.reason, () => {
      dirtyState = { dirty: false, projectId: null }
    })
  })
  w.webContents.on('preload-error', (_e, path, error) => writeLog('error', `Preload lỗi (${path}): ${error.stack ?? error.message}`, true))
  w.webContents.on('did-fail-load', (_e, code, desc, url, isMain) => {
    if (isMain) writeLog('error', `Không tải được giao diện: ${desc} (${code}) ${url}`, true)
  })
  w.on('unresponsive', () => writeLog('warn', 'Cửa sổ chính không phản hồi (đang treo)', true))
  w.on('responsive', () => writeLog('info', 'Cửa sổ chính phản hồi lại'))
  w.on('closed', () => {
    if (mainWindow === w) mainWindow = null
    if (smokeOut) return
    // cửa sổ vẽ chữ ẩn không tính → tự quyết định thay window-all-closed
    const others = BrowserWindow.getAllWindows().filter((x) => !x.isDestroyed() && !isRasterWindow(x))
    if (others.length) return
    if (jobsBusy()) enterBackground()
    else if (process.platform !== 'darwin') app.quit()
  })
  return w
}

app.on('window-all-closed', () => {
  if (smokeOut) return app.quit()
  // đang chạy nền (Claude mở app qua MCP): cửa sổ vẽ chữ ẩn tự đóng khi rảnh → không thoát; luật rảnh 10 phút lo việc thoát
  if (background) return
  // còn job đang chạy → ở lại chạy nền cho xong (Claude/hàng đợi vẫn làm việc)
  if (jobsBusy()) {
    enterBackground()
    return
  }
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  quitting = true
  closeRender()
  void closeTemplates()
})

// thoát thật (before-quit còn huỷ được khi người dùng bấm «Huỷ» ở hộp hỏi lưu): dừng job / việc đang chạy để ffmpeg, whisper con
// dừng theo — Windows không tự giết tiến trình con khi app thoát
app.on('will-quit', () => {
  abortRuns()
  stopJobs()
  void closePhone()
})

function jobsBusy(): boolean {
  try {
    const b = jobQueue().busy
    return b.running + b.queued > 0
  } catch {
    return false
  }
}

function enterBackground(): void {
  background = true
  lastActivity = Date.now()
  if (process.platform === 'darwin') app.dock?.hide()
}

/** mở (hoặc đưa lên) cửa sổ chính; thoát chế độ chạy nền */
function showMainWindow(openFile?: string): void {
  if (background) {
    background = false
    if (process.platform === 'darwin') void app.dock?.show()
  }
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (openFile) pendingOpen = openFile
    mainWindow = openMainWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
  if (openFile && existsSync(openFile)) mainWindow.webContents.send(IPC.appOpenProject, resolve(openFile))
}
