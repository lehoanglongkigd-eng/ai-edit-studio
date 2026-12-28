/** Tự cập nhật ứng dụng — phía giao diện: nhận trạng thái từ main, báo người dùng, cài bản mới */
import type { UpdateStatus } from '@shared/ipc'
import { api, cleanError } from '../api'
import { editor } from '../store/editor'
import { isActive, useJobs } from '../store/jobs'

/** Windows: bản mới chỉ cài khi bấm «Khởi động lại để cập nhật» (không tự cài lúc tắt app — xem updater.ts) */
const isWindows = typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent)

/** Theo dõi trạng thái cập nhật; trả về hàm huỷ */
export function watchUpdates(): () => void {
  let lastKey = ''
  const handle = (st: UpdateStatus): void => {
    editor().set('update', st)
    // cài không thành (vd. Mac từ chối chữ ký) → bỏ trạng thái "đang cài"
    if (st.state !== 'downloaded' && editor().busy?.startsWith('Đang cài bản mới')) editor().set('busy', null)
    const key = `${st.state}|${st.version ?? ''}`
    const changed = key !== lastKey
    lastKey = key
    const n = editor().notify
    if (st.state === 'downloaded' && (changed || st.interactive)) {
      n(`Bản ${st.version} đã tải xong. Bấm «Khởi động lại để cập nhật» ở góc trên${isWindows ? '' : ', hoặc để bản mới tự cài khi bạn tắt app'}.`, 'success')
    } else if (st.state === 'available' && !st.autoInstall && (changed || st.interactive)) {
      n(`Có bản mới ${st.version}. Bấm «Tải bản mới» ở góc trên.`, 'info')
    } else if (st.interactive && st.state === 'latest') {
      n(`Bạn đang dùng bản mới nhất (${st.current}).`, 'success')
    } else if (st.interactive && (st.state === 'error' || st.state === 'disabled') && st.message) {
      n(st.message, st.state === 'error' ? 'error' : 'info')
    }
  }
  void api.update.status().then(handle, () => undefined)
  return api.update.onStatus(handle)
}

export async function checkForUpdates(): Promise<void> {
  try {
    await api.update.check()
  } catch (e) {
    editor().notify(cleanError(e), 'error')
  }
}

/** Khởi động lại để cài bản mới; đang dựng dở thì hỏi trước */
export async function installUpdate(): Promise<void> {
  if (useJobs.getState().jobs.some(isActive) && !window.confirm('Đang dựng dở. Khởi động lại bây giờ thì lượt này dừng giữa chừng, bạn phải bấm dựng lại. Vẫn cập nhật?')) return
  try {
    editor().set('busy', 'Đang cài bản mới — app sẽ tự khởi động lại…')
    await api.update.install()
  } catch (e) {
    editor().set('busy', null)
    editor().notify(cleanError(e), 'error')
  }
}

/** Mac chưa ký số: mở link tải bộ cài bản mới, hướng dẫn cài đè */
export async function openUpdateDownload(): Promise<void> {
  try {
    await api.update.openDownload()
    editor().notify('Đang tải bộ cài bản mới bằng trình duyệt. Mở file .dmg, kéo CUKCUK vào Applications rồi chọn «Thay thế». Mẫu đã học và cài đặt được giữ nguyên.', 'info')
  } catch (e) {
    editor().notify(cleanError(e), 'error')
  }
}

/** Câu mô tả trạng thái cho mục Cài đặt */
export function describeUpdate(u: UpdateStatus | null): string {
  if (!u) return 'Đang đọc…'
  const at = u.checkedAt ? ` · kiểm tra lúc ${new Date(u.checkedAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}` : ''
  switch (u.state) {
    case 'disabled':
      return u.message ?? 'Bản này không tự cập nhật.'
    case 'idle':
      return 'Chưa kiểm tra.'
    case 'checking':
      return 'Đang kiểm tra…'
    case 'latest':
      return `Đang dùng bản mới nhất${at}.`
    case 'available':
      return u.autoInstall ? `Có bản ${u.version}, đang chuẩn bị tải…` : `Có bản ${u.version}. ${u.message ?? 'Máy Mac này chưa tự cài được (app chưa ký số) — tải bộ cài và cài đè.'}`
    case 'downloading':
      return `Đang tải bản ${u.version}: ${u.percent ?? 0}%`
    case 'downloaded':
      return `Bản ${u.version} đã sẵn sàng — khởi động lại để cài${isWindows ? '' : ' (hoặc tự cài khi tắt app)'}.`
    case 'error':
      return u.message ?? 'Lỗi cập nhật.'
  }
}
