/**
 * MAIN PROCESS — vòng đời ứng dụng, cửa sổ, bảo mật.
 * Renderer chạy cô lập (contextIsolation + sandbox, không nodeIntegration);
 * mọi truy cập file/FFmpeg/AI đi qua IPC đã khai báo trong @shared/ipc.
 */
import { APP_NAME } from '@shared/app'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { rm } from 'node:fs/promises'
import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron'
import { IPC } from '@shared/ipc'
import { registerIpc } from './ipc'
import { allowPath, handleMediaProtocol, registerMediaScheme } from './protocol'
import { loadSettings, paths } from './store'
import { checkForUpdatesFromMenu, initUpdater } from './updater'

registerMediaScheme()

const argValue = (name: string): string | undefined => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const smokeOut = argValue('smoke-test')
const smokeExport = argValue('smoke-export')
const smokeActions = argValue('smoke-actions')
let pendingOpen = argValue('open')
let mainWindow: BrowserWindow | null = null
let dirtyState: { dirty: boolean; projectId: string | null } = { dirty: false, projectId: null }
let forceClose = false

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
    backgroundColor: '#0e0e11',
    title: APP_NAME,
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    trafficLightPosition: { x: 14, y: 13 },
    titleBarOverlay: isMac ? undefined : { color: '#141417', symbolColor: '#d4d4d8', height: 42 },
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
  w.webContents.on('will-navigate', (ev, url) => {
    if (!url.startsWith(process.env.ELECTRON_RENDERER_URL ?? 'file://')) ev.preventDefault()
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
  if (mainWindow) mainWindow.webContents.send(IPC.appOpenProject, file)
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
  buildMenu()
  mainWindow = createWindow()
  void initUpdater({
    isDirty: () => dirtyState.dirty,
    beforeQuit: () => {
      forceClose = true
    },
  })

  ipcMain.once(IPC.appReady, () => {
    if (pendingOpen && existsSync(pendingOpen)) mainWindow?.webContents.send(IPC.appOpenProject, resolve(pendingOpen))
    pendingOpen = undefined
    if (smokeOut) {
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
  mainWindow.webContents.on('console-message', (details) => {
    if (smokeOut || !app.isPackaged) console.log(`[renderer:${details.level}] ${details.message}`)
  })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' || smokeOut) app.quit()
})
