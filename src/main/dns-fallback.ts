/**
 * TRA DNS DỰ PHÒNG (0.8): có máy macOS không phân giải được tên miền gốc (VD `vbee.vn` — getaddrinfo báo ENOTFOUND) dù
 * máy chủ DNS trả địa chỉ bình thường (`www.vbee.vn`, `api.vbee.vn` vẫn được). Khi fetch lỗi DNS → hỏi thẳng máy chủ DNS
 * (`dns.resolve4`, không qua bộ phân giải hệ thống) rồi gửi lại cùng request bằng `node:https` (giữ SNI + kiểm chứng chỉ
 * theo tên miền gốc). Trả `Response` chuẩn để code gọi không cần đổi.
 */
import { Resolver } from 'node:dns/promises'
import { request } from 'node:https'
import type { LookupFunction } from 'node:net'

const DNS_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'EAI_NONAME', 'EAI_FAIL'])

/** lỗi fetch là lỗi phân giải tên miền? (undici gói lỗi gốc trong `cause`) */
export function isDnsError(e: unknown): boolean {
  for (let x: unknown = e, i = 0; x && i < 4; x = (x as { cause?: unknown }).cause, i++) {
    const code = (x as { code?: unknown }).code
    if (typeof code === 'string' && DNS_CODES.has(code)) return true
  }
  return false
}

/** địa chỉ IPv4 hỏi thẳng máy chủ DNS của máy, không được thì hỏi DNS công cộng */
export async function resolveDirect(host: string, servers: string[][] = [[], ['8.8.8.8', '1.1.1.1']]): Promise<string[]> {
  for (const s of servers) {
    try {
      const r = new Resolver({ timeout: 5000, tries: 2 })
      if (s.length) r.setServers(s)
      const a = await r.resolve4(host)
      if (a.length) return a
    } catch {
      // thử máy chủ khác
    }
  }
  return []
}

/** gửi request qua https tới địa chỉ IP đã tra (vẫn kiểm chứng chỉ theo tên miền) → Response */
async function httpsVia(url: URL, ip: string, init: RequestInit): Promise<Response> {
  const lookup: LookupFunction = (_h, opts, cb) => {
    if ((opts as { all?: boolean }).all) (cb as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [{ address: ip, family: 4 }])
    else cb(null, ip, 4)
  }
  const headers = Object.fromEntries(new Headers(init.headers).entries())
  const body = typeof init.body === 'string' ? init.body : undefined
  return new Promise<Response>((resolve, reject) => {
    const req = request(url, { method: init.method ?? 'GET', headers, lookup, servername: url.hostname, timeout: 20_000 }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => {
        const h = new Headers()
        for (const [k, v] of Object.entries(res.headers)) if (v != null) h.set(k, Array.isArray(v) ? v.join(', ') : String(v))
        const status = res.statusCode ?? 0
        resolve(new Response(status === 204 || status === 304 ? null : Buffer.concat(chunks), { status, headers: h }))
      })
      res.on('error', reject)
    })
    req.on('timeout', () => req.destroy(new Error(`Hết thời gian chờ ${url.hostname}`)))
    req.on('error', reject)
    init.signal?.addEventListener('abort', () => req.destroy(new Error('Đã huỷ')), { once: true })
    if (body) req.write(body)
    req.end()
  })
}

/** fetch như thường; lỗi phân giải tên miền (https) → tự tra DNS rồi gửi lại */
export function withDnsFallback(fetchImpl: typeof fetch = fetch, resolve: (host: string) => Promise<string[]> = resolveDirect): typeof fetch {
  return (async (input: string | URL | Request, init: RequestInit = {}) => {
    try {
      return await fetchImpl(input, init)
    } catch (e) {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
      if (!isDnsError(e) || url.protocol !== 'https:' || init.signal?.aborted) throw e
      const ips = await resolve(url.hostname)
      if (!ips.length) throw e
      return httpsVia(url, ips[0], init)
    }
  }) as typeof fetch
}
