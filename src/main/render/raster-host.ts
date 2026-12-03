/**
 * CỬA SỔ VẼ CHỮ ẨN — job tự động cần ảnh chữ (đúng phông tiếng Việt, hiệu ứng) mà chỉ renderer vẽ được.
 * Mở một cửa sổ không hiện nạp renderer `?worker=raster`, gửi dự án → nhận ảnh chữ.
 * Treo quá hạn / renderer chết → huỷ cửa sổ, lần sau tự mở lại. Rảnh lâu → tự đóng cho nhẹ máy.
 */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { BrowserWindow, ipcMain, type IpcMainEvent } from 'electron'
import { IPC, type RasterResult, type TextOverlay } from '@shared/ipc'
import type { Project } from '@shared/schema/project'

export interface RasterHostOptions {
  /** quá hạn cho một dự án (mặc định 60 giây) */
  timeoutMs?: number
  /** rảnh bao lâu thì đóng cửa sổ (mặc định 3 phút) */
  idleMs?: number
}

export interface RasterHost {
  rasterize(project: Project, signal?: AbortSignal): Promise<TextOverlay[]>
  close(): void
  /** cửa sổ ẩn (để main loại khỏi các phép đếm cửa sổ) */
  isRasterWindow(w: BrowserWindow): boolean
}

const hasText = (p: Project): boolean => p.tracks.some((t) => t.type === 'text' && !t.hidden && t.clips.some((c) => c.type === 'text' && c.enabled))

export function createRasterHost(opts: RasterHostOptions = {}): RasterHost {
  const timeoutMs = opts.timeoutMs ?? 60_000
  const idleMs = opts.idleMs ?? 180_000
  let win: BrowserWindow | null = null
  let ready: Promise<void> | null = null
  let idleTimer: NodeJS.Timeout | null = null
  let chain: Promise<unknown> = Promise.resolve()
  const pending = new Map<string, { resolve(o: TextOverlay[]): void; reject(e: Error): void }>()

  const failAll = (msg: string): void => {
    for (const [id, p] of pending) {
      pending.delete(id)
      p.reject(new Error(msg))
    }
  }

  const destroy = (): void => {
    const w = win
    win = null
    ready = null
    if (w && !w.isDestroyed()) w.destroy()
  }

  const onDone = (e: IpcMainEvent, r: RasterResult): void => {
    if (!win || win.isDestroyed() || e.sender !== win.webContents) return
    const p = pending.get(r.id)
    if (!p) return
    pending.delete(r.id)
    if (r.error || !r.overlays) p.reject(new Error(`Vẽ chữ lỗi: ${r.error ?? 'không có kết quả'}`))
    else p.resolve(r.overlays)
  }
  ipcMain.on(IPC.rasterDone, onDone)

  function open(): Promise<void> {
    if (win && !win.isDestroyed() && ready) return ready
    const w = new BrowserWindow({
      show: false,
      width: 400,
      height: 300,
      skipTaskbar: true,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        // cửa sổ ẩn bị hạ ưu tiên hẹn giờ → vẽ chậm; tắt để chạy hết tốc độ
        backgroundThrottling: false,
      },
    })
    win = w
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    w.webContents.on('will-navigate', (ev) => ev.preventDefault())
    w.webContents.on('render-process-gone', (_e, d) => {
      if (win !== w) return
      failAll(`Cửa sổ vẽ chữ bị dừng (${d.reason}).`)
      destroy()
    })
    w.on('closed', () => {
      if (win === w) {
        win = null
        ready = null
        failAll('Cửa sổ vẽ chữ đã đóng.')
      }
    })
    ready = new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => {
        ipcMain.removeListener(IPC.rasterReady, onReady)
        reject(new Error('Cửa sổ vẽ chữ không khởi động được (quá 30 giây).'))
      }, 30_000)
      function onReady(e: IpcMainEvent): void {
        if (e.sender !== w.webContents) return
        clearTimeout(t)
        ipcMain.removeListener(IPC.rasterReady, onReady)
        resolve()
      }
      ipcMain.on(IPC.rasterReady, onReady)
    })
    ready.catch(() => {
      if (win === w) destroy()
    })
    if (process.env.ELECTRON_RENDERER_URL) void w.loadURL(`${process.env.ELECTRON_RENDERER_URL}?worker=raster`)
    else void w.loadFile(join(__dirname, '../renderer/index.html'), { query: { worker: 'raster' } })
    return ready
  }

  async function once(project: Project, signal?: AbortSignal): Promise<TextOverlay[]> {
    if (signal?.aborted) throw new Error('Đã huỷ.')
    await open()
    const w = win
    if (!w || w.isDestroyed()) throw new Error('Cửa sổ vẽ chữ không sẵn sàng.')
    const id = randomUUID()
    return new Promise<TextOverlay[]>((resolve, reject) => {
      const finish = (): void => {
        clearTimeout(t)
        signal?.removeEventListener('abort', onAbort)
      }
      const t = setTimeout(() => {
        pending.delete(id)
        finish()
        // treo → bỏ cửa sổ, lần sau mở mới
        destroy()
        reject(new Error(`Vẽ chữ quá ${Math.round(timeoutMs / 1000)} giây.`))
      }, timeoutMs)
      const onAbort = (): void => {
        pending.delete(id)
        finish()
        reject(new Error('Đã huỷ.'))
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      pending.set(id, {
        resolve: (o) => {
          finish()
          resolve(o)
        },
        reject: (e) => {
          finish()
          reject(e)
        },
      })
      w.webContents.send(IPC.rasterJob, { id, project })
    })
  }

  function rasterize(project: Project, signal?: AbortSignal): Promise<TextOverlay[]> {
    if (!hasText(project)) return Promise.resolve([])
    if (idleTimer) clearTimeout(idleTimer)
    const run = chain.then(async () => {
      try {
        return await once(project, signal)
      } catch (e) {
        // renderer chết / treo giữa chừng → thử lại một lần với cửa sổ mới
        if (signal?.aborted || win) throw e
        return once(project, signal)
      }
    })
    chain = run.catch(() => undefined)
    void run
      .finally(() => {
        if (idleTimer) clearTimeout(idleTimer)
        idleTimer = setTimeout(() => {
          if (!pending.size) destroy()
        }, idleMs)
      })
      .catch(() => undefined)
    return run
  }

  return {
    rasterize,
    close() {
      if (idleTimer) clearTimeout(idleTimer)
      ipcMain.removeListener(IPC.rasterDone, onDone)
      failAll('Ứng dụng đang thoát.')
      destroy()
    },
    isRasterWindow: (w) => w === win,
  }
}
