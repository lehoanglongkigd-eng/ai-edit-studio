/**
 * MÁY CHỦ ĐIỀU KHIỂN — HTTP chỉ nghe 127.0.0.1, cổng ngẫu nhiên, token 32 byte. Cầu MCP (src/mcp/bridge.ts) đọc
 * <userData>/control.json rồi gọi POST /rpc { method, params } để Claude ra lệnh cho app.
 *
 * Chặn trình duyệt: có header Origin → 403 (CSRF), Host lạ → 403 (DNS rebinding). Body > 1 MB → 413.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { renameRetry } from '../fs-retry'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { CONTROL_FILE, CONTROL_MAX_BODY, ControlParams, formatIssues, isControlMethod, parseVi, type ControlFile, type ControlHandlers } from '@shared/control'

export interface ControlServerOptions {
  /** thư mục ghi control.json (userData của app) */
  dir: string
  handlers: ControlHandlers
  version: string
}

export interface ControlServer {
  port: number
  token: string
  close(): Promise<void>
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

function send(res: ServerResponse, status: number, body: unknown): void {
  if (res.headersSent) return
  const data = JSON.stringify(body)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(data), 'Cache-Control': 'no-store' })
  res.end(data)
}

/** đọc body; vượt giới hạn → 413 (bỏ phần còn lại, quá nhiều thì cắt kết nối) */
function readBody(req: IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length'])
    if (Number.isFinite(declared) && declared > limit) {
      req.resume()
      return reject(new HttpError(413, `Body quá lớn (tối đa ${limit} byte).`))
    }
    const chunks: Buffer[] = []
    let size = 0
    let over = false
    req.on('data', (c: Buffer) => {
      size += c.length
      if (over) {
        if (size > limit * 16) req.destroy()
        return
      }
      if (size > limit) {
        over = true
        chunks.length = 0
        reject(new HttpError(413, `Body quá lớn (tối đa ${limit} byte).`))
        return
      }
      chunks.push(c)
    })
    req.on('end', () => !over && resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', (e) => !over && reject(e))
  })
}

function tokenOk(header: string | undefined, token: string): boolean {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(header ?? '')
  if (!m) return false
  const a = Buffer.from(m[1])
  const b = Buffer.from(token)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** ghi nguyên tử, quyền 0600 (token chỉ chủ máy đọc được) */
async function writePrivateJson(file: string, data: unknown): Promise<void> {
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  await writeFile(tmp, JSON.stringify(data, null, 2), { mode: 0o600 })
  try {
    await renameRetry(tmp, file)
  } catch (e) {
    await unlink(tmp).catch(() => undefined)
    throw e
  }
}

export async function startControlServer(opts: ControlServerOptions): Promise<ControlServer> {
  const token = randomBytes(32).toString('hex')
  const file = join(opts.dir, CONTROL_FILE)
  let port = 0

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // trình duyệt luôn gửi Origin cho request khác nguồn — tiến trình cục bộ (cầu MCP) thì không
    if (req.headers.origin !== undefined) return send(res, 403, { error: 'Không nhận request từ trình duyệt.' })
    const host = (req.headers.host ?? '').toLowerCase()
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return send(res, 403, { error: 'Host không hợp lệ.' })

    const path = (req.url ?? '/').split('?')[0]
    if (path === '/health') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Chỉ nhận GET.' })
      return send(res, 200, { ok: true, version: opts.version })
    }
    if (path !== '/rpc') return send(res, 404, { error: 'Không có đường dẫn này.' })
    if (req.method !== 'POST') return send(res, 405, { error: 'Chỉ nhận POST.' })
    if (!tokenOk(req.headers.authorization, token)) {
      req.resume()
      return send(res, 401, { error: 'Sai hoặc thiếu token (đọc lại control.json).' })
    }

    let body: unknown
    try {
      const raw = await readBody(req, CONTROL_MAX_BODY)
      body = JSON.parse(raw)
    } catch (e) {
      if (e instanceof HttpError) return send(res, e.status, { error: e.message })
      return send(res, 400, { error: 'Body không phải JSON hợp lệ.' })
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return send(res, 400, { error: 'Body phải là { method, params }.' })
    const { method, params } = body as { method?: unknown; params?: unknown }
    if (!isControlMethod(method)) return send(res, 404, { error: `Không có lệnh "${String(method)}".` })

    const parsed = parseVi(ControlParams[method], params ?? {})
    if (!parsed.success) return send(res, 400, { error: formatIssues(parsed.error, `Tham số "${method}" không hợp lệ`) })
    try {
      const fn = opts.handlers[method] as (p: unknown) => Promise<unknown>
      const result = await fn.call(opts.handlers, parsed.data)
      send(res, 200, { result: result ?? null })
    } catch (e) {
      send(res, 500, { error: e instanceof Error ? e.message : String(e) })
    }
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((e) => send(res, 500, { error: e instanceof Error ? e.message : String(e) }))
  })
  // jobStatus long-poll tới 50 giây: socket rảnh tối đa 2 phút. requestTimeout chỉ tính lúc NHẬN request
  // (đã thử: không cắt phản hồi long-poll), nên 60 giây là đủ
  server.timeout = 120_000
  server.requestTimeout = 60_000
  server.headersTimeout = 30_000
  server.keepAliveTimeout = 5_000

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject)
      resolve()
    })
  })
  port = (server.address() as AddressInfo).port

  try {
    await mkdir(opts.dir, { recursive: true })
    const info: ControlFile = { port, token, pid: process.pid, version: opts.version, startedAt: Date.now() }
    await writePrivateJson(file, info)
  } catch (e) {
    server.close()
    throw e
  }

  let closing: Promise<void> | null = null
  return {
    port,
    token,
    close: () =>
      (closing ??= (async () => {
        await new Promise<void>((resolve) => {
          server.close(() => resolve())
          server.closeAllConnections()
        })
        // chỉ xoá nếu control.json vẫn là của mình (app khác có thể đã ghi đè)
        try {
          const cur = JSON.parse(await readFile(file, 'utf8')) as { token?: unknown }
          if (cur.token === token) await unlink(file)
        } catch {
          /* không còn file / hỏng → bỏ qua */
        }
      })()),
  }
}
