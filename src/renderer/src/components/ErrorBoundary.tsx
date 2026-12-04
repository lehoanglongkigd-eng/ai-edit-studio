/**
 * Lỗi khi vẽ giao diện (React) → thay vì màn hình trống (trông như app văng): ghi lỗi vào nhật ký của main + hiện thông báo
 * kèm nút Tải lại giao diện (dự án có bản tự lưu) / Mở thư mục nhật ký. Lỗi JS ngoài React (window error, promise) cũng ghi nhật ký.
 */
import { Component, type ErrorInfo, type ReactNode } from 'react'
import { APP_NAME } from '@shared/app'
import { api } from '../api'

const text = (e: unknown): string => (e instanceof Error ? (e.stack ?? `${e.name}: ${e.message}`) : String(e))

/** chuyển lỗi JS chưa bắt của renderer vào nhật ký (gom trùng: cùng một lỗi lặp lại liên tục chỉ ghi vài lần) */
export function forwardRendererErrors(): void {
  const seen = new Map<string, number>()
  const send = (kind: string, e: unknown): void => {
    const t = text(e)
    const n = (seen.get(t) ?? 0) + 1
    seen.set(t, n)
    if (n <= 3) api.app.logError(`${kind}: ${t}`)
  }
  window.addEventListener('error', (ev) => send('Lỗi chưa bắt', ev.error ?? `${ev.message} (${ev.filename}:${ev.lineno})`))
  window.addEventListener('unhandledrejection', (ev) => send('Promise lỗi chưa bắt', ev.reason))
}

/**
 * Thả file ra chỗ không nhận (lưới media, Preview, Inspector…) → mặc định Chromium mở luôn file đó thay cả giao diện.
 * Chỗ nhận thả (Timeline, hộp kiểu edit) tự preventDefault trước → ở đây chỉ chặn phần còn lại, con trỏ hiện «không thả được».
 */
export function blockStrayDrops(): void {
  window.addEventListener('dragover', (ev) => {
    if (ev.defaultPrevented) return
    ev.preventDefault()
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'none'
  })
  window.addEventListener('drop', (ev) => ev.preventDefault())
}

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    api.app.logError(`Giao diện lỗi: ${text(error)}\nTại: ${(info.componentStack ?? '').trim().split('\n').slice(0, 8).join('\n')}`)
  }

  render(): ReactNode {
    const e = this.state.error
    if (!e) return this.props.children
    return (
      <div style={{ height: '100vh', display: 'grid', placeItems: 'center', padding: 32 }}>
        <div style={{ maxWidth: 560, display: 'grid', gap: 12 }}>
          <h2 style={{ margin: 0 }}>{APP_NAME} gặp lỗi giao diện</h2>
          <div className="hint">Dự án đang mở có bản tự lưu — bấm Tải lại giao diện để làm tiếp. Nếu lỗi lặp lại, gửi file nsv-edit.log trong thư mục nhật ký cho người hỗ trợ.</div>
          <pre style={{ margin: 0, maxHeight: 160, overflow: 'auto', whiteSpace: 'pre-wrap', fontSize: 11, opacity: 0.75 }}>{e.message}</pre>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn primary" onClick={() => location.reload()}>
              Tải lại giao diện
            </button>
            <button className="btn" onClick={() => void api.app.openLogs()}>
              Mở thư mục nhật ký
            </button>
          </div>
        </div>
      </div>
    )
  }
}
