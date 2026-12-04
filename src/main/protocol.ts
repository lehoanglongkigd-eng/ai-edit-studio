/**
 * Giao thức studio-media:// — renderer đọc file media cục bộ an toàn:
 *  - chỉ phục vụ file nằm trong các thư mục người dùng đã chọn/được app tạo (allowlist)
 *  - hỗ trợ HTTP Range → tua video mượt trong Player
 */
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { protocol } from 'electron'
import { MEDIA_SCHEME } from '@shared/ipc'

const roots = new Set<string>()

/** Windows không phân biệt hoa / thường (C:\Users ≡ c:\users — Claude gõ tay khác hộp chọn thư mục) → so chữ thường */
const norm = (p: string): string => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p))

export function allowPath(p: string): void {
  if (p) roots.add(norm(p))
}

export function isAllowed(p: string): boolean {
  const r = norm(p)
  for (const root of roots) {
    if (r === root || r.startsWith(root.endsWith(sep) ? root : root + sep)) return true
  }
  return false
}

/** Phải gọi TRƯỚC app.ready */
export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
  ])
}

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.flac': 'audio/flac',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
}

export function handleMediaProtocol(): void {
  protocol.handle(MEDIA_SCHEME, async (request) => {
    const url = new URL(request.url)
    const filePath = decodeURIComponent(url.pathname.replace(/^\/+/, ''))
    // ổ đĩa Windows (C:\…), ổ mạng UNC (\\NAS\share\…) hoặc đường dẫn POSIX
    const abs = /^[A-Za-z]:[\\/]/.test(filePath) || /^\\\\[^\\]/.test(filePath) ? filePath : filePath.startsWith('/') ? filePath : `/${filePath}`
    if (!isAllowed(abs)) return new Response('Forbidden', { status: 403 })
    let size: number
    try {
      size = (await stat(abs)).size
    } catch {
      return new Response('Not found', { status: 404 })
    }
    const headers: Record<string, string> = {
      'Content-Type': MIME[extname(abs).toLowerCase()] ?? 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-cache',
    }
    const range = request.headers.get('range')
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range)
      let start = m?.[1] ? Number(m[1]) : 0
      let end = m?.[2] ? Number(m[2]) : size - 1
      if (m && !m[1] && m[2]) {
        start = Math.max(0, size - Number(m[2]))
        end = size - 1
      }
      end = Math.min(end, size - 1)
      if (start >= size || start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
      const body = Readable.toWeb(createReadStream(abs, { start, end })) as unknown as ReadableStream
      return new Response(body, {
        status: 206,
        headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) },
      })
    }
    const body = Readable.toWeb(createReadStream(abs)) as unknown as ReadableStream
    return new Response(body, { status: 200, headers: { ...headers, 'Content-Length': String(size) } })
  })
}
