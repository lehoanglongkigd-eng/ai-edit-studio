/**
 * (0.10) MÁY CHỦ CHO ĐIỆN THOẠI — trang ra lệnh mở bằng trình duyệt điện thoại, chỉ trong mạng nhà / công ty, mặc định TẮT.
 *
 * Ra ngoài mạng (4G) thì đi qua Tailscale của người dùng: mã hoá, chỉ thiết bị trong tài khoản đó thấy PC, không mở cổng ra internet.
 *
 * Chặn: máy ngoài mạng nội bộ / Tailscale (theo IP), Host không phải địa chỉ IP hay tên máy này trong mạng (DNS rebinding), Origin lạ (CSRF), thiếu mã ghép (Bearer),
 * nội dung > 128 KB. Mã ghép nằm sau dấu # của link nên không đi qua mạng khi mở trang. Điện thoại chỉ làm được các việc trong
 * `PhoneHandlers`: thấy tên thư mục và ảnh nhỏ chụp từ clip, không mở hay tải được file, không đổi cài đặt.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os'
import type { z } from 'zod'
import { PhoneCommandSchema, PhoneSendSchema, type PhoneCheck, type PhoneCommand, type PhoneFolder, type PhoneJob, type PhoneLesson, type PhoneOptions, type PhoneSource } from '@shared/phone'

// đủ chỗ cho 10 bài dán một lần
const MAX_BODY = 128 * 1024

export interface PhoneHandlers {
  options(): Promise<PhoneOptions>
  folder(id: string): Promise<PhoneFolder>
  /** (0.16) source có gì, kèm hình cho `count` khung */
  source(id: string, count: number): Promise<PhoneSource>
  check(c: PhoneCommand): Promise<PhoneCheck>
  send(c: z.infer<typeof PhoneSendSchema>): Promise<PhoneJob>
  jobs(): Promise<PhoneJob[]>
  /** (0.17) hình của các mẫu đã học: mã mẫu → ảnh nhỏ */
  samples(): Promise<Record<string, string>>
  /** (0.16) hình các khung của một lượt */
  pics(id: string): Promise<(string | null)[]>
  /** (0.17) ảnh bìa cỡ thật của video thứ `n` (từ 1) */
  cover(id: string, n: number): Promise<{ image: string; title: string }>
  /** (0.16) cho app làm tiếp khi đang chờ người dùng ở bước giọng CapCut */
  again(id: string): Promise<boolean>
  cancel(id: string): Promise<boolean>
  /** (0.16) «Dùng lại lệnh»: lượt cũ → lệnh để sửa. (0.17.1) `voice` = lượt chỉ có nhạc và chữ, lần này cho có giọng đọc */
  draft(id: string, voice?: boolean): Promise<{ command: PhoneCommand; folderName: string }>
  /** (0.16) học mẫu từ link TikTok / YouTube; `lesson` = đang tới đâu */
  learn(link: string): Promise<PhoneLesson>
  lesson(): Promise<PhoneLesson | null>
}
export interface PhoneServer {
  port: number
  close(): Promise<void>
}

/** lỗi do người dùng sửa được → hiện nguyên câu trên điện thoại */
export class PhoneError extends Error {}

/** IP trong mạng nội bộ (hoặc chính máy này) */
export function isLocalIp(raw: string | undefined): boolean {
  const ip = (raw ?? '').replace(/^::ffff:/, '')
  const m = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(ip)
  if (!m) return false
  const [a, b] = [Number(m[1]), Number(m[2])]
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254)
}

/** dải địa chỉ Tailscale cấp cho máy trong mạng riêng của người dùng (100.64.0.0/10) */
const isTailnetIp = (raw: string | undefined): boolean => {
  const m = /^(?:::ffff:)?100\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(raw ?? '')
  return !!m && Number(m[1]) >= 64 && Number(m[1]) <= 127
}
/**
 * địa chỉ Tailscale của PC (không đổi). Phải đúng card mạng Tailscale: nhà mạng và Cloudflare WARP cũng dùng dải số này
 * (Mac đặt tên card chung là utun…)
 */
export function tailnetAddress(all: NodeJS.Dict<NetworkInterfaceInfo[]>): string | undefined {
  return Object.entries(all).flatMap(([name, list]) => (/tailscale|^utun\d/i.test(name) ? (list ?? []).filter((x) => x.family === 'IPv4' && isTailnetIp(x.address)) : []))[0]?.address
}
/** máy trong mạng nội bộ, hoặc điện thoại vào qua đúng card Tailscale của PC này */
export const mayConnect = (remote: string | undefined, local: string | undefined, tailnet: () => string | undefined): boolean =>
  isLocalIp(remote) || (isTailnetIp(remote) && !!local && local.replace(/^::ffff:/, '') === tailnet())

/** tên máy trong mạng nội bộ (mDNS: Windows, Mac, iPhone, Android mới đều hiểu) → link không đổi khi địa chỉ IP đổi */
export const lanName = (host: string): string | undefined => {
  const n = host.toLowerCase().replace(/\.(local|lan|home)$/, '')
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(n) ? `${n}.local` : undefined
}

/** địa chỉ của PC mà điện thoại vào được: Wi-Fi / dây mạng trước, mạng ảo (máy ảo, VPN) sau */
export function lanAddresses(all: NodeJS.Dict<NetworkInterfaceInfo[]>): { name: string; ip: string }[] {
  const rank = (name: string): number => (/virtual|vethernet|vmware|vbox|wsl|docker|hyper-v|tailscale|zerotier|vpn|tun|tap|bluetooth/i.test(name) ? 2 : /wi-?fi|wlan|wireless|ethernet|^en\d/i.test(name) ? 0 : 1)
  return Object.entries(all)
    .flatMap(([name, list]) => (list ?? []).filter((x) => x.family === 'IPv4' && !x.internal && isLocalIp(x.address) && !x.address.startsWith('169.254.')).map((x) => ({ name, ip: x.address })))
    .sort((a, b) => rank(a.name) - rank(b.name))
}

function keyOk(header: string | undefined, key: string): boolean {
  const a = Buffer.from(/^Bearer\s+(\S+)\s*$/i.exec(header ?? '')?.[1] ?? '')
  const b = Buffer.from(key)
  return a.length === b.length && timingSafeEqual(a, b)
}

function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size <= MAX_BODY) chunks.push(c)
      else if (size > MAX_BODY * 16) req.destroy()
    })
    req.on('end', () => resolve(size > MAX_BODY ? null : Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

export async function startPhoneServer(o: { ports: number[]; bind?: string; /** tên máy trong mạng, vd «may-dung.local» */ name?: string; key: string; page: string; /** phông, biểu tượng: ai mở được trang cũng lấy được */ assets?: Record<string, { type: string; body: Buffer }>; handlers: PhoneHandlers; onSeen?(): void; log?(m: string): void }): Promise<PhoneServer> {
  let port = 0
  const json = (res: ServerResponse, status: number, body: unknown): void => {
    if (res.headersSent) return
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
    res.end(JSON.stringify(body))
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!mayConnect(req.socket.remoteAddress, req.socket.localAddress, () => tailnetAddress(networkInterfaces()))) return void req.socket.destroy()
    const host = (req.headers.host ?? '').toLowerCase()
    const [name, at] = host.split(':')
    if ((name !== o.name && !/^\d{1,3}(\.\d{1,3}){3}$/.test(name)) || Number(at) !== port) return json(res, 403, { error: 'Địa chỉ không hợp lệ.' })
    if (req.headers.origin !== undefined && req.headers.origin.toLowerCase() !== `http://${host}`) return json(res, 403, { error: 'Không nhận lệnh từ trang khác.' })

    const path = (req.url ?? '/').split('?')[0]
    if (path === '/' && (req.method === 'GET' || req.method === 'HEAD')) {
      const nonce = randomBytes(16).toString('base64')
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      })
      return void res.end(o.page.replaceAll('__NONCE__', nonce))
    }
    const asset = req.method === 'GET' && o.assets && Object.hasOwn(o.assets, path) ? o.assets[path] : undefined
    if (asset) {
      res.writeHead(200, { 'Content-Type': asset.type, 'Content-Length': asset.body.length, 'Cache-Control': 'public, max-age=604800', 'X-Content-Type-Options': 'nosniff' })
      return void res.end(asset.body)
    }
    if (!path.startsWith('/api/')) return json(res, 404, { error: 'Không có trang này.' })
    if (!keyOk(req.headers.authorization, o.key)) {
      req.resume()
      return json(res, 401, { error: 'Điện thoại chưa ghép với máy tính này. Quét lại mã QR trong CUKCUK trên máy tính.' })
    }
    o.onSeen?.()
    const h = o.handlers
    const what = `${req.method} ${path}`
    if (what === 'GET /api/options') return json(res, 200, await h.options())
    if (what === 'GET /api/jobs') return json(res, 200, await h.jobs())
    if (what === 'GET /api/lesson') return json(res, 200, await h.lesson())
    if (what === 'GET /api/samples') return json(res, 200, await h.samples())
    /** việc chỉ cần một hai con số hay cái tên */
    const small: Record<string, (b: { id: string; count: number; link: string; voice: boolean }) => Promise<unknown>> = {
      'POST /api/folder': (b) => h.folder(b.id),
      'POST /api/source': (b) => h.source(b.id, b.count),
      'POST /api/pics': (b) => h.pics(b.id),
      'POST /api/cover': (b) => h.cover(b.id, b.count),
      'POST /api/again': async (b) => ({ ok: await h.again(b.id) }),
      'POST /api/cancel': async (b) => ({ ok: await h.cancel(b.id) }),
      'POST /api/draft': (b) => h.draft(b.id, b.voice),
      'POST /api/learn': (b) => h.learn(b.link),
    }
    const go = Object.hasOwn(small, what) ? small[what] : undefined
    if (!go && what !== 'POST /api/check' && what !== 'POST /api/send') {
      req.resume()
      return json(res, 404, { error: 'Không có lệnh này.' })
    }
    const raw = await readBody(req)
    if (raw === null) return json(res, 413, { error: 'Nội dung quá dài.' })
    let body: unknown
    try {
      body = JSON.parse(raw)
    } catch {
      return json(res, 400, { error: 'Lệnh gửi lên bị lỗi. Tải lại trang rồi thử lại.' })
    }
    if (go) {
      const b = (typeof body === 'object' && body ? body : {}) as Record<string, unknown>
      return json(res, 200, await go({ id: String(b.id ?? ''), count: Math.min(10, Math.max(1, Math.round(Number(b.count)) || 1)), link: String(b.link ?? '').slice(0, 500), voice: b.voice === true }))
    }
    const parsed = (path === '/api/send' ? PhoneSendSchema : PhoneCommandSchema).safeParse(body)
    if (!parsed.success) return json(res, 400, { error: 'Có ô chưa hợp lệ hoặc quá dài.' })
    return json(res, 200, path === '/api/send' ? await h.send(parsed.data as z.infer<typeof PhoneSendSchema>) : await h.check(parsed.data))
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((e: unknown) => {
      if (e instanceof PhoneError) return json(res, 422, { error: e.message })
      // lỗi lạ có thể kèm đường dẫn trên PC → chỉ ghi nhật ký, không gửi sang điện thoại
      o.log?.(`[phone] ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`)
      json(res, 500, { error: 'Máy tính gặp lỗi khi nhận lệnh. Mở CUKCUK trên máy tính để xem.' })
    })
  })
  server.requestTimeout = 30_000
  server.headersTimeout = 15_000
  server.keepAliveTimeout = 5_000
  server.maxConnections = 64

  for (const [i, p] of o.ports.entries()) {
    const err = await new Promise<NodeJS.ErrnoException | null>((resolve) => {
      server.once('error', resolve)
      server.listen(p, o.bind ?? '0.0.0.0', () => {
        server.off('error', resolve)
        resolve(null)
      })
    })
    if (!err) break
    if (i === o.ports.length - 1 || !['EADDRINUSE', 'EACCES'].includes(err.code ?? '')) throw err
  }
  port = (server.address() as AddressInfo).port
  return {
    port,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}
