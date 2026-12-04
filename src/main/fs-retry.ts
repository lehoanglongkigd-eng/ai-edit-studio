/**
 * Đổi tên file có thử lại — trên Windows, Defender / bộ lập chỉ mục tìm kiếm hay giữ file mới tạo vài chục ms → rename báo
 * EPERM / EACCES / EBUSY dù không có lỗi thật. Thử lại tối đa 6 lần (≈ 1,5 giây) rồi mới báo lỗi.
 */
import { rename } from 'node:fs/promises'

const TRANSIENT = new Set(['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY', 'EEXIST'])

export async function renameRetry(from: string, to: string, tries = 6): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      await rename(from, to)
      return
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? ''
      if (i >= tries - 1 || !TRANSIENT.has(code)) throw e
      await new Promise((r) => setTimeout(r, 40 * 2 ** i))
    }
  }
}
