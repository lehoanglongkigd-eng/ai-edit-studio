/** Tra DNS dự phòng (0.8): chỉ chạy khi fetch lỗi phân giải tên miền; lỗi khác giữ nguyên */
import { describe, expect, it } from 'vitest'
import { isDnsError, withDnsFallback } from '../src/main/dns-fallback'

const dnsErr = (): Error => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('getaddrinfo ENOTFOUND vbee.vn'), { code: 'ENOTFOUND' }) })

describe('tra DNS dự phòng', () => {
  it('nhận ra lỗi DNS trong cause của fetch', () => {
    expect(isDnsError(dnsErr())).toBe(true)
    expect(isDnsError(Object.assign(new Error('x'), { code: 'EAI_AGAIN' }))).toBe(true)
    expect(isDnsError(Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }) }))).toBe(false)
    expect(isDnsError(null)).toBe(false)
  })

  it('fetch được → không tra DNS; lỗi không phải DNS / http / không tra được → ném lỗi gốc', async () => {
    const asked: string[] = []
    const resolve = async (h: string): Promise<string[]> => (asked.push(h), [])
    const ok = withDnsFallback(async () => new Response('{}', { status: 200 }), resolve)
    expect((await ok('https://vbee.vn/api')).status).toBe(200)
    expect(asked).toEqual([])
    const refused = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } })
    await expect(withDnsFallback(async () => Promise.reject(refused), resolve)('https://vbee.vn/api')).rejects.toBe(refused)
    const e = dnsErr()
    await expect(withDnsFallback(async () => Promise.reject(e), resolve)('http://vbee.vn/api')).rejects.toBe(e)
    await expect(withDnsFallback(async () => Promise.reject(e), resolve)('https://vbee.vn/api')).rejects.toBe(e)
    expect(asked).toEqual(['vbee.vn'])
  })
})
