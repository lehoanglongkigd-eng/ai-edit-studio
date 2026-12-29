/**
 * (0.18) CLIP GỬI TỪ ĐIỆN THOẠI — chọn clip trong Thư viện ảnh, app ghi vào một thư mục riêng trên máy tính rồi dùng làm source.
 *
 * Gửi từng khúc nối tiếp: khoá màn hình hay rớt mạng giữa chừng thì gửi tiếp từ chỗ máy tính đã nhận. Đang nhận dở thì file mang đuôi `.dang-gui`
 * nên lúc quét source không ai lấy nhầm. Chỉ nhận video và ảnh, tên file app đặt lại cho an toàn, không bao giờ ghi đè.
 */
import { randomBytes } from 'node:crypto'
import { mkdir, open as openFile, readdir, rmdir, stat, statfs, unlink } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import type { Readable } from 'node:stream'
import type { PhoneUpload } from '@shared/phone'
import { renameRetry } from '../fs-retry'
import { kindFromExt } from '../media/probe'
import { PhoneError } from './server'

/** tên thư mục: hiện nguyên trên điện thoại */
export const INBOX = 'Từ điện thoại'
const PART = '.dang-gui'
/** chừa lại cho việc dựng */
const KEEP_FREE = 3e9
/** file nhận dở của lần mở app trước để quá lâu thì dọn */
const STALE_MS = 24 * 3600_000

interface Item {
  size: number
  /** đã nhận tới đâu */
  at: number
  path: string
  done: boolean
  turn: Promise<unknown>
  /** cắt khúc đang nhận */
  stop?: () => void
}
interface Delivery {
  dir: string
  items: (Item | null)[]
  touched: number
  /** đã chốt thành source: mạng chập chờn hỏi lại thì trả lời y như cũ, và không xoá nữa */
  ended?: boolean
}
const open = new Map<string, Delivery>()

// vài trình duyệt Android đưa file không có đuôi
const EXT_OF: Record<string, string> = { 'video/quicktime': '.mov', 'video/mp4': '.mp4', 'video/webm': '.webm', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' }
/** tên file dùng được trên Windows và Mac; null = không phải video hay ảnh app đọc được */
export function clipName(name: string, type = ''): string | null {
  const base = name.normalize('NFC').split(/[\\/]/).pop()!
  const kind = kindFromExt(base)
  const own = kind === 'video' || kind === 'image' ? extname(base) : ''
  const ext = own || EXT_OF[type.toLowerCase()]
  if (!ext) return null
  const stem = [...base.slice(0, base.length - own.length)]
    .map((c) => (c < ' ' || '<>:"|?*'.includes(c) ? '-' : c))
    .join('')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '')
    .slice(0, 80)
    .trim()
  // Windows giữ riêng mấy tên này cho thiết bị
  return `${!stem || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(stem) ? `clip${stem && ` ${stem}`}` : stem}${ext}`
}

const two = (n: number): string => String(n).padStart(2, '0')
/** «2026-12-29 08h15»: xếp theo tên là xếp theo thời gian */
const stamp = (d: Date): string => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}h${two(d.getMinutes())}`
const numbered = (name: string, n: number): string => (n < 2 ? name : `${name.slice(0, name.length - extname(name).length)} (${n})${extname(name)}`)
const size = (n: number): string => (n >= 1e9 ? `${(n / 1e9).toFixed(1).replace('.', ',')} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`)

/** thư mục mới cho lượt gửi này; cùng phút đã có một lượt thì đánh số */
async function freshDir(root: string): Promise<string> {
  await mkdir(root, { recursive: true })
  for (let n = 1; ; n++) {
    const dir = join(root, stamp(new Date()) + (n < 2 ? '' : ` (${n})`))
    try {
      await mkdir(dir)
      return dir
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || n > 99) throw e
    }
  }
}
/** dọn file nhận dở của lần trước (app bị tắt giữa chừng); clip đã nhận đủ thì không đụng tới */
async function sweep(root: string): Promise<void> {
  const busy = new Set([...open.values()].map((d) => d.dir))
  for (const e of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    const dir = join(root, e.name)
    if (!e.isDirectory() || busy.has(dir)) continue
    const parts = (await readdir(dir).catch(() => [] as string[])).filter((x) => x.endsWith(PART))
    for (const x of parts) if (await stat(join(dir, x)).then((s) => Date.now() - s.mtimeMs > STALE_MS, () => false)) await unlink(join(dir, x)).catch(() => undefined)
    // chỉ xoá được khi đã trống
    if (parts.length) await rmdir(dir).catch(() => undefined)
  }
}

/** điện thoại báo sắp gửi gì. `into` = gửi thêm vào thư mục của lượt trước */
export async function startDelivery(root: string, into: string | null, files: { name: string; size: number; type: string }[]): Promise<PhoneUpload> {
  const names = files.map((f) => (f.size > 0 ? clipName(f.name, f.type) : null))
  const take = names.flatMap((x, i) => (x ? [i] : []))
  const skip = files.filter((_, i) => !names[i]).map((f) => f.name.slice(0, 60))
  if (!take.length) throw new PhoneError(`App chưa đọc được loại file này: ${skip.slice(0, 3).join(', ')}. Chọn video hoặc ảnh trong Thư viện ảnh.`)
  await mkdir(root, { recursive: true })
  const total = take.reduce((a, i) => a + files[i].size, 0)
  const free = await statfs(root).then((s) => s.bavail * s.bsize, () => Infinity)
  if (total > free - KEEP_FREE) throw new PhoneError(`Ổ đĩa của máy tính còn trống ${size(free)}, không đủ chỗ cho ${size(total)} clip này.`)
  void sweep(root).catch(() => undefined)
  const dir = into ?? (await freshDir(root))
  const used = new Set((await readdir(dir)).map((x) => x.toLowerCase().replace(PART, '')))
  // lượt khác đang gửi vào cùng thư mục thì tên của nó đã giữ chỗ, dù clip chưa tới nên chưa có file
  for (const d of open.values()) if (d.dir === dir) for (const f of d.items) if (f) used.add(basename(f.path).toLowerCase())
  const items = names.map((name, i): Item | null => {
    if (!name) return null
    let n = 1
    while (used.has(numbered(name, n).toLowerCase())) n++
    used.add(numbered(name, n).toLowerCase())
    return { size: files[i].size, at: 0, path: join(dir, numbered(name, n)), done: false, turn: Promise.resolve() }
  })
  const id = randomBytes(12).toString('base64url')
  open.set(id, { dir, items, touched: Date.now() })
  // điện thoại tắt trang giữa chừng thì lượt đó nằm lại: giữ vài lượt mới nhất là đủ
  if (open.size > 6) open.delete(open.keys().next().value!)
  return { id, take, skip }
}

const lost = (): PhoneError => new PhoneError('Lượt gửi này không còn trên máy tính. Chọn lại clip rồi gửi nhé.')

/**
 * nhận một khúc của file thứ `n`, bắt đầu từ byte `at`; trả về chỗ đã nhận tới. Lệch chỗ thì không ghi gì, chỉ báo lại chỗ đúng để điện
 * thoại gửi tiếp từ đó (khúc rỗng = hỏi xem đã tới đâu)
 */
export async function receivePiece(id: string, n: number, at: number, body: Readable): Promise<{ at: number }> {
  const d = open.get(id)
  const f = d?.items[n]
  if (!d || !f) throw lost()
  d.touched = Date.now()
  // khúc trước còn treo ở đường mạng cũ thì cắt hẳn, kẻo hai khúc ghi chồng lên nhau
  f.stop?.()
  const run = f.turn.then(async () => {
    if (f.done || at !== f.at) return void body.resume()
    f.stop = () => void body.destroy()
    const file = await openFile(f.path + PART, f.at ? 'r+' : 'w')
    try {
      // lỗi giữa chừng thì chỉ thôi đọc chứ đừng cắt đường mạng: còn phải trả lời cho điện thoại biết vì sao
      for await (const chunk of body.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
        if (f.at + chunk.length > f.size) throw new PhoneError('Clip gửi lên không khớp với lúc chọn. Chọn lại clip đó rồi gửi nhé.')
        for (let k = 0; k < chunk.length; ) k += (await file.write(chunk, k, chunk.length - k, f.at + k)).bytesWritten
        f.at += chunk.length
        d.touched = Date.now()
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOSPC') throw new PhoneError('Ổ đĩa của máy tính đã đầy nên chưa nhận hết clip. Dọn bớt rồi gửi lại nhé.')
      throw e
    } finally {
      f.stop = undefined
      await file.close()
    }
    if (f.at < f.size) return
    // clip nặng vừa ghi xong có khi bị phần mềm diệt virus giữ vài giây để quét: chờ lâu hơn bình thường, kẻo mất cả lượt gửi
    await renameRetry(f.path + PART, f.path, 9)
    f.done = true
  })
  f.turn = run.catch(() => undefined)
  await run
  return { at: f.at }
}

/** xong cả lượt: thư mục và những clip đã nhận đủ */
export async function finishDelivery(id: string): Promise<{ dir: string; files: string[] }> {
  const d = open.get(id)
  if (!d) throw lost()
  const files = d.items.flatMap((f) => (f?.done ? [f.path] : []))
  if (files.length < d.items.filter(Boolean).length) throw new PhoneError('Máy tính chưa nhận đủ clip. Chọn lại rồi gửi nhé.')
  d.ended = true
  return { dir: d.dir, files }
}

/** «Dừng gửi»: bỏ những gì vừa nhận trong lượt này, clip gửi từ trước vẫn còn */
export async function dropDelivery(id: string): Promise<boolean> {
  const d = open.get(id)
  if (!d || d.ended) return false
  open.delete(id)
  for (const f of d.items) {
    if (!f) continue
    f.stop?.()
    await f.turn
    await unlink(f.done ? f.path : f.path + PART).catch(() => undefined)
  }
  await rmdir(d.dir).catch(() => undefined)
  return true
}

/** còn đang nhận clip (trong hai phút gần đây): máy tính đừng ngủ */
export const receiving = (): boolean => [...open.values()].some((d) => !d.ended && Date.now() - d.touched < 120_000)
