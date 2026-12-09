/**
 * Cài đặt → Hiệu năng → Bộ nhớ đệm: đo dung lượng userData/cache và dọn phần làm lại được
 * (kết quả phân tích, ảnh thu nhỏ, sóng âm, file tạm, giọng nghe thử).
 * Không đụng: proxy (có nút riêng), hiệu ứng âm đã nướng, sticker / khung hình mà dự án còn trỏ tới.
 */
import { readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { CacheUsage } from '@shared/ipc'

/** thư mục / file trong cache mà dự án đang mở có thể còn dùng → không dọn */
export const CACHE_KEEP = new Set(['proxy', 'audiofx', 'stickers', 'frames', 'voice-traits.json'])
/** file tạm mới hơn mốc này có thể thuộc một lượt dựng đang chạy → để lại */
const TMP_GRACE_MS = 2 * 3600_000

async function walk(p: string, visit: (file: string, size: number, mtimeMs: number) => void): Promise<void> {
  const st = await stat(p).catch(() => null)
  if (!st) return
  if (!st.isDirectory()) return visit(p, st.size, st.mtimeMs)
  for (const name of await readdir(p).catch(() => [] as string[])) await walk(join(p, name), visit)
}

export async function cacheUsage(dir: string): Promise<CacheUsage> {
  const u: CacheUsage = { bytes: 0, clearable: 0, files: 0 }
  for (const name of await readdir(dir).catch(() => [] as string[])) {
    const keep = CACHE_KEEP.has(name)
    await walk(join(dir, name), (_f, size) => {
      u.bytes += size
      u.files++
      if (!keep) u.clearable += size
    })
  }
  return u
}

/** Dọn cache làm lại được → số byte đã giải phóng */
export async function clearCache(dir: string, now = Date.now()): Promise<number> {
  let freed = 0
  for (const name of await readdir(dir).catch(() => [] as string[])) {
    if (CACHE_KEEP.has(name)) continue
    const p = join(dir, name)
    if (name === 'tmp') {
      // từng file: bỏ qua file vừa tạo (có thể đang được một lượt dựng dùng)
      const old: { f: string; size: number }[] = []
      await walk(p, (f, size, mtimeMs) => void (now - mtimeMs > TMP_GRACE_MS && old.push({ f, size })))
      for (const { f, size } of old) if (await rm(f, { force: true }).then(() => true, () => false)) freed += size
      continue
    }
    let size = 0
    await walk(p, (_f, s) => void (size += s))
    if (await rm(p, { recursive: true, force: true }).then(() => true, () => false)) freed += size
  }
  return freed
}
