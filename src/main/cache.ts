/**
 * Cache JSON theo nội dung file (đường dẫn + dung lượng + thời gian sửa) trong userData/cache/<kind>/ — dùng cho
 * phân tích beat, giọng, đặc trưng nhạc, chấm clip… Ghi nguyên tử (file tạm + rename) nên nhiều job song song an toàn.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { renameRetry } from './fs-retry'
import { basename, join } from 'node:path'
import { paths } from './store'

/** việc đang chạy theo khoá — hai job cùng hỏi một file thì chỉ phân tích một lần */
const inflight = new Map<string, Promise<unknown>>()

export const cacheKey = (parts: string): string => createHash('sha1').update(parts).digest('hex').slice(0, 24)

export async function cached<T>(kind: string, src: string, extra: string, make: () => Promise<T>): Promise<T> {
  return cachedByKey(kind, await fileKey(src, extra), make)
}
/** (0.18) file này đã có kết quả chưa; không đọc, không tính */
export const isCached = (kind: string, src: string, extra: string): Promise<boolean> => fileKey(src, extra).then((k) => existsSync(cacheFile(kind, k)), () => false)

/**
 * Tên file của một khoá (0.11.1): khoá kiểu «points:ab12…» có dấu hai chấm, Windows không cho đặt tên file như vậy
 * (ghi tạm thì lọt vào luồng ẩn của file, đổi tên thì báo EINVAL) → thay mọi ký tự lạ bằng «_».
 */
export const cacheFile = (kind: string, key: string): string => join(paths.cache, kind, `${key.replace(/[^a-zA-Z0-9._-]/g, '_')}.json`)

/** Cache theo khoá tự tính (vd. hash của nhiều file + tham số) */
export async function cachedByKey<T>(kind: string, key: string, make: () => Promise<T>): Promise<T> {
  const dir = join(paths.cache, kind)
  const f = cacheFile(kind, key)
  if (existsSync(f)) {
    try {
      return JSON.parse(await readFile(f, 'utf8')) as T
    } catch {
      // cache hỏng → làm lại
    }
  }
  const id = `${kind}/${key}`
  const running = inflight.get(id)
  if (running) return running as Promise<T>
  const p = (async () => {
    const v = await make()
    // ghi cache hỏng (ổ đầy, file bị khoá trên Windows…) không được làm mất kết quả vừa tính (có khi là vài phút whisper)
    const tmp = `${f}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
    try {
      await mkdir(dir, { recursive: true })
      await writeFile(tmp, JSON.stringify(v))
      await renameRetry(tmp, f)
    } catch (e) {
      console.warn(`[cache] không ghi được ${kind}/${basename(f)}: ${(e as Error).message}`)
      await rm(tmp, { force: true }).catch(() => undefined)
    }
    return v
  })()
  inflight.set(id, p)
  try {
    return await p
  } finally {
    inflight.delete(id)
  }
}

/** Đọc cache theo khoá (null nếu chưa có / hỏng) */
export async function cacheGet<T>(kind: string, key: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(cacheFile(kind, key), 'utf8')) as T
  } catch {
    return null
  }
}

/** Ghi cache theo khoá (nguyên tử). Ghi hỏng thì chỉ ghi nhật ký: kết quả đã có trong tay, không được làm hỏng cả job (0.11.1) */
export async function cacheSet<T>(kind: string, key: string, v: T): Promise<void> {
  const f = cacheFile(kind, key)
  const tmp = `${f}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
  try {
    await mkdir(join(paths.cache, kind), { recursive: true })
    await writeFile(tmp, JSON.stringify(v))
    await renameRetry(tmp, f)
  } catch (e) {
    console.warn(`[cache] không ghi được ${kind}/${basename(f)}: ${(e as Error).message}`)
    await rm(tmp, { force: true }).catch(() => undefined)
  }
}

/** Khoá cache theo nội dung file (đường dẫn + dung lượng + thời gian sửa) */
export async function fileKey(src: string, extra: string): Promise<string> {
  const st = await stat(src)
  return cacheKey(`${src}|${st.size}|${st.mtimeMs}|${extra}`)
}
