/**
 * NHẬT KÝ APP — chép console của main (job Mẫu nhanh, Vbee, lỗi renderer, app văng…) ra file
 * <userData>/logs/nsv-edit.log để chẩn đoán trên máy người dùng (bản đóng gói không có cửa sổ console, nhất là Windows).
 * Ghi gom mỗi 0,5 giây; lỗi nặng (app sắp văng) ghi ngay. File quá 2 MB → đổi thành nsv-edit.old.log (giữ 1 bản cũ).
 * Che key / token trước khi ghi.
 */
import { appendFileSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { format } from 'node:util'

const MAX_BYTES = 2 * 1024 * 1024

let file: string | null = null
let dir: string | null = null
let buf: string[] = []
let timer: NodeJS.Timeout | null = null
let size = 0

/** che token / key lỡ lọt vào thông điệp (JWT, sk-…, Bearer …, «token=…») */
export function scrub(s: string): string {
  return s
    .replace(/\beyJ[\w-]{6,}\.[\w-]{6,}\.[\w-]+/g, 'eyJ…[ẩn]')
    .replace(/\b(sk|pk|xi|key)[-_][\w-]{12,}/gi, '$1-…[ẩn]')
    .replace(/(Bearer\s+)[^\s"',]+/gi, '$1…[ẩn]')
    .replace(/((?:token|api[_-]?key|secret|password)["']?\s*[:=]\s*["']?)[^\s"',&]{6,}/gi, '$1…[ẩn]')
}

const stamp = (): string => {
  const d = new Date()
  const p = (n: number, w = 2): string => String(n).padStart(w, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`
}

function rotateIfBig(): void {
  if (!file || size < MAX_BYTES) return
  try {
    rmSync(`${file.replace(/\.log$/, '')}.old.log`, { force: true })
    renameSync(file, `${file.replace(/\.log$/, '')}.old.log`)
  } catch {
    // file đang bị khoá (antivirus Windows) → ghi tiếp, lần sau xoay
  }
  size = 0
}

/** ghi phần đang gom ra đĩa (đồng bộ — gọi được cả khi app sắp văng) */
export function flushLog(): void {
  if (!file || !buf.length) return
  const text = buf.join('')
  buf = []
  try {
    appendFileSync(file, text)
    size += Buffer.byteLength(text)
    rotateIfBig()
  } catch {
    // ổ đầy / không ghi được → bỏ qua, không làm app hỏng vì nhật ký
  }
}

/** thêm một dòng vào nhật ký; `now` = ghi ngay (lỗi nặng) */
export function writeLog(level: string, text: string, now = false): void {
  if (!file) return
  buf.push(`${stamp()} [${level}] ${scrub(text).replace(/\r?\n(?!$)/g, '\n    ')}\n`)
  if (now || buf.length > 400) flushLog()
  else if (!timer) {
    timer = setTimeout(() => {
      timer = null
      flushLog()
    }, 500)
    timer.unref?.()
  }
}

/** thư mục chứa nhật ký (null nếu chưa bật) */
export const logDir = (): string | null => dir

/**
 * Bật nhật ký: chép mọi console.log / info / warn / error của main ra file (vẫn in ra console như cũ).
 * Gọi một lần, sớm nhất có thể (trước app ready được — chỉ cần biết thư mục userData).
 */
export function initLog(userData: string, header: string): string | null {
  if (file) return file
  try {
    dir = join(userData, 'logs')
    mkdirSync(dir, { recursive: true })
    file = join(dir, 'nsv-edit.log')
    try {
      size = statSync(file).size
    } catch {
      size = 0
    }
    rotateIfBig()
  } catch {
    file = null
    return null
  }
  for (const level of ['log', 'info', 'warn', 'error'] as const) {
    const orig = console[level].bind(console)
    console[level] = (...args: unknown[]) => {
      try {
        orig(...args)
      } catch {
        // stdout đã đóng (EPIPE khi chạy không có console) → bỏ qua
      }
      writeLog(level === 'log' ? 'info' : level, format(...args), level === 'error')
    }
  }
  writeLog('info', `──── ${header} ────`, true)
  return file
}
