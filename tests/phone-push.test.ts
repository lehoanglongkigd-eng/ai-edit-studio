// (0.18) báo về điện thoại khi dựng xong: mã hoá đúng chuẩn, nhờ Tailscale mở địa chỉ https, điện thoại đăng ký rồi nhận tin
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { PhoneInfo } from '@shared/phone'
import { DEFAULT_SETTINGS } from '@shared/schema/settings'
import { TemplateJobSchema, type JobState } from '@shared/templates/job'
import { noticeFar } from '../src/main/templates/notice'
import { newPushKeys, PhoneBellSchema, pushAuth, PushKeysSchema, sealPush, sendPush, type PhoneBell } from '../src/main/phone/push'

type Net = { state: 'none' | 'out' } | { state: 'on'; host: string }
const env = vi.hoisted(() => ({ dir: '', ipc: new Map<string, (...a: unknown[]) => unknown>(), net: { state: 'out' } as Net, open: null as null | ((to: number, ask: (u: string) => void) => Promise<number>), calls: [] as string[] }))
vi.mock('electron', () => ({ app: { getPath: () => env.dir, isPackaged: false, getVersion: () => '0' }, ipcMain: { handle: (k: string, f: (...a: unknown[]) => unknown) => env.ipc.set(k, f) }, powerSaveBlocker: { start: () => 1, stop: () => undefined }, safeStorage: {}, BrowserWindow: {}, shell: { openPath: async (p: string) => (env.calls.push(`mở ${p}`), '') }, protocol: {}, net: {} }))
vi.mock('../src/main/store', () => ({ paths: { get userData() { return env.dir }, get cache() { return env.dir }, projectsDir: () => env.dir }, publicSettings: async () => ({ ...DEFAULT_SETTINGS, secrets: {} }) }))
vi.mock('../src/main/capcut/host', () => ({ capcutStyles: async () => [], capcutLibrary: async () => ({ voices: [] }) }))
// không bao giờ gọi Tailscale thật của máy đang chạy bài thử
vi.mock('../src/main/phone/tailnet', async (real) => ({
  ...(await real<object>()),
  tailnet: async () => env.net,
  openHttps: async (to: number, ask: (u: string) => void) => (env.calls.push(`bật ${to}`), env.open ? env.open(to, ask) : 443),
  closeHttps: async (to: number) => void env.calls.push(`tắt ${to}`),
  warmHttps: async () => true,
}))
import { closePhone, registerPhoneIpc, ringPhones, startPhone } from '../src/main/phone/host'
const real = await vi.importActual<typeof import('../src/main/phone/tailnet')>('../src/main/phone/tailnet')

const b64 = (s: string): Buffer => Buffer.from(s, 'base64url')
/** một điện thoại giả: có khoá riêng nên đọc lại được tin PC gửi */
function phone(endpoint = `https://web.push.apple.com/${randomBytes(9).toString('base64url')}`) {
  const e = createECDH('prime256v1')
  e.generateKeys()
  const auth = randomBytes(16)
  const bell: PhoneBell = { endpoint, keys: { p256dh: e.getPublicKey('base64url'), auth: auth.toString('base64url') } }
  const read = (b: Buffer): string => {
    const [salt, n] = [b.subarray(0, 16), b[20]]
    const from = b.subarray(21, 21 + n)
    const key = (ikm: Buffer, s: Buffer, info: string | Buffer, len: number): Buffer => Buffer.from(hkdfSync('sha256', ikm, s, info, len))
    const secret = key(e.computeSecret(from), auth, Buffer.concat([Buffer.from('WebPush: info\0'), e.getPublicKey(), from]), 32)
    const d = createDecipheriv('aes-128-gcm', key(secret, salt, 'Content-Encoding: aes128gcm\0', 16), key(secret, salt, 'Content-Encoding: nonce\0', 12))
    d.setAuthTag(b.subarray(-16))
    const out = Buffer.concat([d.update(b.subarray(21 + n, -16)), d.final()])
    expect(out.at(-1)).toBe(2)
    return out.subarray(0, -1).toString('utf8')
  }
  return { bell, read }
}

describe('mã hoá thông báo', () => {
  it('khớp từng byte với ví dụ trong RFC 8291', () => {
    const to = { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' }
    expect(sealPush('When I grow up, I want to be a watermelon', to, { salt: b64('DGv6ra1nlYgDCS1FRnbzlw'), from: b64('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw') }).toString('base64url')).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    )
  })
  it('điện thoại đọc lại được, mỗi lần một khoá khác', () => {
    const p = phone()
    const [a, b] = [sealPush('Đã dựng xong 3 video', p.bell.keys), sealPush('Đã dựng xong 3 video', p.bell.keys)]
    expect([p.read(a), p.read(b)]).toEqual(['Đã dựng xong 3 video', 'Đã dựng xong 3 video'])
    expect(a.equals(b)).toBe(false)
    expect(() => phone().read(a)).toThrow()
  })
  it('chữ ký của PC đúng, chỉ dùng được cho hãng đó, hết hạn trong một ngày; không kèm email', () => {
    const keys = newPushKeys()
    expect(PushKeysSchema.safeParse(keys).success).toBe(true)
    const said = pushAuth('https://web.push.apple.com/QMx', keys, 1_800_000_000_000)
    const [, jwt, k] = /^vapid t=([^,]+), k=(.+)$/.exec(said)!
    const [head, body, sig] = jwt.split('.')
    expect(k).toBe(keys.pub)
    const pub = b64(keys.pub)
    const key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') } })
    expect(verify('sha256', Buffer.from(`${head}.${body}`), { key, dsaEncoding: 'ieee-p1363' }, b64(sig))).toBe(true)
    const x = JSON.parse(b64(body).toString()) as { aud: string; exp: number; sub: string }
    expect(x.aud).toBe('https://web.push.apple.com')
    expect(x.exp - 1_800_000_000).toBeLessThanOrEqual(86_400)
    expect(x.sub).toMatch(/^https:\/\/github\.com\//)
  })
  it('chỉ gửi tới máy chủ thông báo của các hãng', () => {
    const { keys } = phone().bell
    const ok = (endpoint: string): boolean => PhoneBellSchema.safeParse({ endpoint, keys }).success
    for (const x of ['https://web.push.apple.com/a', 'https://fcm.googleapis.com/fcm/send/a', 'https://jmt17.google.com/fcm/send/a', 'https://updates.push.services.mozilla.com/wpush/v2/a', 'https://wns2-par02p.notify.windows.com/w/?token=a']) expect(ok(x)).toBe(true)
    for (const x of ['http://web.push.apple.com/a', 'https://127.0.0.1/a', 'https://192.168.1.1/a', 'https://web.push.apple.com.ke-xau.com/a', 'https://kexaupush.apple.com/a', 'https://www.google.com/a', 'https://web.push.apple.com:8443/a', 'https://a@web.push.apple.com/a', 'file:///C:/a', 'x']) expect(ok(x)).toBe(false)
    for (const bad of [{ ...keys, auth: 'AAAA' }, { ...keys, p256dh: Buffer.alloc(65).toString('base64url') }, { ...keys, auth: 'a b' }]) expect(PhoneBellSchema.safeParse({ endpoint: 'https://web.push.apple.com/a', keys: bad }).success).toBe(false)
  })
  it('hãng bận thì gửi lại; điện thoại gỡ app thì thôi; bị từ chối thì không gửi dồn', async () => {
    const keys = newPushKeys()
    const p = phone()
    const send = async (...codes: (number | [number, string] | Error)[]) => {
      const sent: { url: string; o: RequestInit }[] = []
      const log: string[] = []
      const go = (async (url: string, o: RequestInit) => {
        sent.push({ url, o })
        const c = codes.shift()!
        if (c instanceof Error) throw c
        return new Response(Array.isArray(c) ? c[1] : null, { status: Array.isArray(c) ? c[0] : c })
      }) as typeof fetch
      return { r: await sendPush(p.bell, keys, { id: 'job_1', title: 'Xong', body: 'x'.repeat(900) }, { fetch: go, wait: 1, log: (m) => log.push(m) }), sent, log }
    }
    const a = await send(503, new Error('mất mạng'), 201)
    expect([a.r, a.sent.length]).toEqual(['ok', 3])
    const h = a.sent[2].o.headers as Record<string, string>
    expect(h).toMatchObject({ 'Content-Encoding': 'aes128gcm', TTL: '86400', Urgency: 'high' })
    expect(h.Topic).toMatch(/^[\w-]{1,32}$/)
    expect(a.sent[2].o.redirect).toBe('error')
    const note = JSON.parse(p.read(Buffer.from(a.sent[2].o.body as Uint8Array))) as { id: string; body: string }
    expect([note.id, note.body.length]).toEqual(['job_1', 400])
    expect((a.sent[2].o.body as Uint8Array).length).toBeLessThan(4096)
    for (const gone of [410, 404, [400, '{"reason":"BadWebPushToken"}'] as [number, string]]) expect(await send(gone)).toMatchObject({ r: 'gone', sent: { length: 1 } })
    const no = await send([403, '{"reason":"BadJwtToken"}'])
    expect([no.r, no.sent.length, no.log[0]]).toEqual(['fail', 1, expect.stringContaining('403')])
    // lời ghi lại không kèm địa chỉ riêng của điện thoại
    expect(no.log.join()).not.toContain(p.bell.endpoint.split('/').pop())
    expect((await send(500, 500, 500)).r).toBe('fail')
  })
})

describe('nhờ Tailscale mở địa chỉ https', () => {
  const serve = (list: Record<number, string>): string => JSON.stringify({ TCP: Object.fromEntries(Object.keys(list).map((p) => [p, { HTTPS: true }])), Web: Object.fromEntries(Object.entries(list).map(([p, to]) => [`may-dung.abc.ts.net:${p}`, { Handlers: { '/': { Proxy: to } } }])) })
  /** Tailscale giả: nói những câu `say`, rồi kết thúc với mã `code` (bỏ trống = đứng chờ người dùng) */
  const cli = (say: string[], code?: number) => {
    const ran: string[][] = []
    const kid = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: () => kid.emit('close', null) })
    const start = ((_cli: string, args: string[], o: { signal?: AbortSignal }) => {
      ran.push(args)
      o.signal?.addEventListener('abort', () => kid.emit('error', new Error('aborted')))
      setTimeout(() => {
        for (const x of say) kid.stderr.write(x)
        if (code !== undefined) setTimeout(() => kid.emit('close', code), 5)
      }, 1)
      return kid
    }) as never
    return { kid, ran, start }
  }
  it('đọc trạng thái: chỉ tin tên máy .ts.net khi đang đăng nhập và đang bật', () => {
    const say = (BackendState: string, DNSName?: string) => real.readStatus(JSON.stringify({ BackendState, Self: { DNSName } }))
    expect(say('Running', 'May-Dung.abc.ts.net.')).toEqual({ state: 'on', host: 'may-dung.abc.ts.net' })
    for (const x of ['NeedsLogin', 'Stopped', 'Starting', 'NoState']) expect(say(x, 'may-dung.abc.ts.net.')).toEqual({ state: 'out' })
    expect([say('Running', ''), say('Running', 'ke-xau.com.'), say('Running', 'a/b.ts.net')]).toEqual([{ state: 'out' }, { state: 'out' }, { state: 'out' }])
    expect([real.httpsHost('a.ts.net', 443), real.httpsHost('a.ts.net', 8443)]).toEqual(['a.ts.net', 'a.ts.net:8443'])
  })
  it('đang mở sẵn cho app thì dùng lại, không gọi thêm; cổng người dùng đang dùng thì tránh', async () => {
    expect(real.readServe(serve({ 443: 'http://localhost:3000', 8443: 'http://127.0.0.1:8790' }), 8790)).toEqual({ mine: 8443, used: [443, 8443] })
    expect(real.readServe('{}', 8790)).toEqual({ used: [] })
    const go = async (now: string, c = cli([], 0)) => [await real.openHttps(8790, () => undefined, { run: async () => now, start: c.start }), c.ran[0]] as const
    expect(await go(serve({ 8443: 'http://127.0.0.1:8790/' }))).toEqual([8443, undefined])
    expect(await go('')).toEqual([443, ['serve', '--bg', '--https=443', 'http://127.0.0.1:8790']])
    expect(await go(serve({ 443: 'http://127.0.0.1:3000' }))).toEqual([8443, ['serve', '--bg', '--https=8443', 'http://127.0.0.1:8790']])
    await expect(go(serve({ 443: 'http://127.0.0.1:1', 8443: 'http://127.0.0.1:2', 10443: 'http://127.0.0.1:3' }))).rejects.toThrow('hết các cổng')
    // hỏi không được thì dừng: mở đại cổng 443 là đè lên thứ người dùng đang mở
    const c = cli([], 0)
    for (const run of [async () => Promise.reject(new Error('timeout')), async () => 'flag provided but not defined: -json']) await expect(real.openHttps(8790, () => undefined, { run, start: c.start })).rejects.toThrow('Không hỏi được Tailscale')
    expect(c.ran).toEqual([])
  })
  it('cần cho phép một lần thì đưa đúng trang của Tailscale rồi chờ; bỏ giữa chừng hoặc lỗi thì nói rõ', async () => {
    const asked: string[] = []
    const url = 'https://login.tailscale.com/f/serve?node=nABC123'
    const a = cli(['Serve is not enabled on your tailnet.\nTo enable, visit:\n\n         https://login.tail', 'scale.com/f/serve?node=nABC123\n'])
    const p = real.openHttps(8790, (u) => asked.push(u), { run: async () => '{}', start: a.start })
    await expect.poll(() => asked.at(-1)).toBe(url)
    a.kid.emit('close', 0)
    expect(await p).toBe(443)
    await expect(real.openHttps(8790, () => undefined, { run: async () => '{}', start: cli([`visit: ${url}\n`]).start, patience: 30 })).rejects.toThrow('Chưa thấy bạn cho phép')
    await expect(real.openHttps(8790, () => undefined, { run: async () => '{}', start: cli(['Access denied: serve config denied\n'], 1).start })).rejects.toThrow('không cho app bật')
    await expect(real.openHttps(8790, () => undefined, { run: async () => '{}', start: cli(['lạ\n', 'something broke\n'], 1).start })).rejects.toThrow('something broke')
    const stop = new AbortController()
    const q = real.openHttps(8790, () => undefined, { run: async () => '{}', start: cli([]).start, signal: stop.signal })
    setTimeout(() => stop.abort(), 10)
    await expect(q).rejects.toThrow('aborted')
    expect(real.askIn('https://ke-xau.com/login.tailscale.com/x')).toBeUndefined()
  })
  it('thôi mở thì chỉ gỡ cổng của app, không đụng phần người dùng tự đặt', async () => {
    const off = async (now: string) => {
      const ran: string[][] = []
      await real.closeHttps(8790, { run: async (a) => (ran.push(a), a[1] === 'status' ? now : '') })
      return ran.slice(1)
    }
    expect(await off(serve({ 443: 'http://127.0.0.1:3000', 8443: 'http://127.0.0.1:8790' }))).toEqual([['serve', '--https=8443', 'off']])
    expect(await off(serve({ 443: 'http://127.0.0.1:3000' }))).toEqual([])
  })
  it('gọi thử địa chỉ mới tới khi mở được', async () => {
    let n = 0
    const go = (async () => { if (++n < 3) throw new Error('chưa có chứng chỉ'); return new Response('x') }) as typeof fetch
    expect(await real.warmHttps('https://a.ts.net/icon.png', { fetch: go, step: 5 })).toBe(true)
    expect(n).toBe(3)
    n = -1e9
    expect(await real.warmHttps('https://a.ts.net/icon.png', { fetch: go, step: 5, ms: 40 })).toBe(false)
  })
})

describe('điện thoại bật nhận báo', () => {
  const root = mkdtempSync(join(tmpdir(), 'cukcuk-bell-'))
  const KEY = 'k'.repeat(22)
  const FAR = 'may-dung.abc.ts.net'
  let port = 0
  const saved = () => JSON.parse(readFileSync(join(root, 'phone.json'), 'utf8')) as { bells: PhoneBell[]; push?: unknown; https?: unknown; key: string }
  const call = (path: string, o: { body?: unknown; key?: string | null; headers?: Record<string, string> } = {}): Promise<{ status: number; body: any; headers: Record<string, unknown> }> =>
    new Promise((ok, bad) => {
      const r = request({ host: '127.0.0.1', port, path, method: o.body === undefined ? 'GET' : 'POST', headers: { ...(o.key === null ? {} : { Authorization: `Bearer ${o.key ?? saved().key}` }), ...o.headers } }, (res) => {
        let t = ''
        res.on('data', (c) => (t += c))
        res.on('end', () => ok({ status: res.statusCode!, body: /json/.test(String(res.headers['content-type'])) ? JSON.parse(t) : t, headers: res.headers }))
      })
      r.on('error', bad)
      r.end(o.body === undefined ? undefined : JSON.stringify(o.body))
    })
  const ask = (k: string, ...a: unknown[]): Promise<PhoneInfo> => env.ipc.get(k)!({}, ...a) as Promise<PhoneInfo>
  const mail: { url: string; body: Buffer }[] = []
  let code = 201
  beforeAll(async () => {
    env.dir = root
    process.env.NSV_PHONE_BIND = '127.0.0.1'
    port = await new Promise<number>((ok) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)) }) })
    writeFileSync(join(root, 'phone.json'), JSON.stringify({ on: true, key: KEY, port, folders: [] }))
    vi.stubGlobal('fetch', async (url: string, o: RequestInit) => (mail.push({ url, body: Buffer.from(o.body as Uint8Array) }), new Response(null, { status: code })))
    registerPhoneIpc()
    await startPhone({ submit: async () => { throw new Error('không dùng') }, list: async () => [], cancel: async () => false, retryVoice: async () => false, scan: async () => ({ video: 0, image: 0, files: [] }), picture: async () => null })
  })
  afterEach(() => { mail.length = 0; code = 201 })
  afterAll(async () => {
    await closePhone()
    vi.unstubAllGlobals()
  })

  it('chưa bật trên máy tính: điện thoại chưa đăng ký được; Tailscale tắt thì nói rõ', async () => {
    expect((await call('/api/options')).body.bell).toBeNull()
    expect(await call('/api/bell', { body: { sub: phone().bell, hello: true } })).toMatchObject({ status: 422, body: { error: expect.stringContaining('«Bật báo»') } })
    expect(await ask('phone:bell', true)).toMatchObject({ tailscale: 'out', bell: { on: false, phones: 0, problem: expect.stringContaining('chưa đăng nhập') } })
    env.net = { state: 'none' }
    expect((await ask('phone:bell', true)).bell.problem).toContain('chưa cài')
    expect(env.calls).toEqual([])
    await ask('phone:tailscale')
    expect(env.calls.splice(0)).toEqual([expect.stringContaining('ailscale')])
  })
  it('bật: có địa chỉ https, mã QR mới đứng đầu, mã cũ vẫn dùng được; chờ cho phép thì hiện trang cần mở', async () => {
    env.net = { state: 'on', host: FAR }
    let allow = (): void => undefined
    env.open = (_to, say) => new Promise((ok) => { say('https://login.tailscale.com/f/serve?node=n1'); allow = () => ok(443) })
    const wait = await ask('phone:bell', true)
    expect(wait.bell).toMatchObject({ on: false, ask: 'https://login.tailscale.com/f/serve?node=n1' })
    allow()
    await expect.poll(async () => (await ask('phone:info')).bell).toEqual({ on: true, phones: 0 })
    env.open = null
    expect(env.calls.splice(0)).toEqual([`bật ${port}`])
    const { links } = await ask('phone:info')
    expect(links[0]).toMatchObject({ kind: 'anywhere', url: `https://${FAR}/#${KEY}` })
    expect(links.slice(1).every((l) => l.url.startsWith('http://') && l.url.endsWith(`:${port}/#${KEY}`))).toBe(true)
    expect(saved()).toMatchObject({ https: { host: FAR, port: 443, to: port }, push: { pub: expect.any(String) } })
  })
  it('qua Tailscale: đúng tên máy và đúng trang mới nhận; từ internet thì không', async () => {
    const at = (headers: Record<string, string>) => call('/api/options', { headers }).then((r) => r.status)
    expect(await at({ Host: FAR })).toBe(200)
    expect(await at({ Host: FAR, Origin: `https://${FAR}` })).toBe(200)
    expect(await at({ Host: FAR, Origin: `http://${FAR}` })).toBe(403)
    expect(await at({ Host: FAR, Origin: 'https://ke-xau.com' })).toBe(403)
    expect(await at({ Host: `${FAR}:${port}` })).toBe(403)
    expect(await at({ Host: 'may-khac.abc.ts.net' })).toBe(403)
    expect(await at({ Host: FAR, 'Tailscale-Funnel-Request': '?1' })).toBe(403)
    expect((await call('/', { key: null, headers: { Host: FAR, 'Tailscale-Funnel-Request': '?1' } })).status).toBe(403)
  })
  it('ghim ra màn hình chính: địa chỉ mở app kèm mã ghép, chỉ khi người xem đã có mã', async () => {
    const r = await call(`/app.webmanifest?k=${KEY}`, { key: null, headers: { Host: FAR } })
    expect(r.headers['content-type']).toContain('application/manifest+json')
    expect(r.body).toMatchObject({ name: 'CUKCUK', display: 'standalone', start_url: `/?k=${KEY}`, scope: '/' })
    for (const k of ['', '?k=', '?k=x', `?k=${KEY}x`]) expect((await call(`/app.webmanifest${k}`, { key: null })).body.start_url).toBe('/')
  })
  it('phần chạy ngầm: giữ sẵn những thứ trang cần, không giữ câu trả lời của máy tính; cùng dấu với trang', async () => {
    const [sw, page, api] = await Promise.all([call('/sw.js', { key: null }), call('/', { key: null }), call('/api/options')])
    expect(sw.headers['content-type']).toContain('text/javascript')
    const mark = String(api.headers['x-page'])
    expect(mark).toMatch(/^[0-9a-f]{12}$/)
    expect(sw.body).toContain(`'cukcuk-${mark}'`)
    expect(page.body).toContain(`<meta name="page" content="${mark}">`)
    const keep = JSON.parse(/const KEEP = (\[.*\])/.exec(sw.body)![1]) as string[]
    expect(keep).toContain('/icon.png')
    for (const path of keep) expect((await call(path, { key: null })).status).toBe(200)
    expect(sw.body).not.toMatch(/__\w+__|\/api\//)
    expect(sw.body).not.toContain(KEY)
    expect(() => new Function(sw.body)).not.toThrow()
    expect(String(page.headers['content-security-policy'])).toMatch(/worker-src 'self'; manifest-src 'self'/)
  })
  it('điện thoại bật thì nhận ngay một tin thử; bật không được thì không ghi lại', async () => {
    const { bell } = (await call('/api/options')).body
    expect(bell).toEqual({ key: expect.stringMatching(/^[\w-]{87}$/), url: `https://${FAR}/` })
    const p = phone()
    for (const sub of [undefined, {}, { ...p.bell, endpoint: 'https://192.168.1.1/x' }]) expect((await call('/api/bell', { body: { sub, hello: true } })).status).toBe(400)
    expect((await call('/api/bell', { key: null, body: { sub: p.bell } })).status).toBe(401)
    expect(mail).toEqual([])
    code = 403
    expect(await call('/api/bell', { body: { sub: p.bell, hello: true } })).toMatchObject({ status: 422, body: { error: expect.stringContaining('chưa gửi được') } })
    expect(saved().bells).toEqual([])
    code = 201
    mail.length = 0
    expect((await call('/api/bell', { body: { sub: p.bell, hello: true } })).body).toEqual({ ok: true })
    expect(mail.map((m) => [m.url, JSON.parse(p.read(m.body)).title])).toEqual([[p.bell.endpoint, 'Đã bật báo']])
    // mở lại trang thì chỉ nhắc máy tính, không báo thử nữa, không ghi trùng
    await call('/api/bell', { body: { sub: p.bell } })
    expect([mail.length, saved().bells]).toEqual([1, [p.bell]])
    expect((await ask('phone:info')).bell.phones).toBe(1)
    // danh sách điện thoại, khoá ký không lộ ra trang
    expect(JSON.stringify((await call('/api/options')).body)).not.toContain(p.bell.endpoint)
  })
  it('dựng xong: mọi điện thoại đều nhận, không kèm đường dẫn; máy đã gỡ app thì thôi gửi', async () => {
    const p = phone('https://fcm.googleapis.com/fcm/send/abc')
    await call('/api/bell', { body: { sub: p.bell } })
    await ringPhones({ id: 'job_7', title: 'Chưa dựng được video', body: 'Không đọc được C:\\Users\\Ai\\Clip\\a.mp4' })
    expect(mail).toHaveLength(2)
    const got = JSON.parse(p.read(mail.find((m) => m.url === p.bell.endpoint)!.body)) as { id: string; body: string }
    expect(got.id).toBe('job_7')
    expect(got.body).not.toMatch(/C:|Users/)
    await call('/api/bell', { body: { off: p.bell.endpoint } })
    expect(saved().bells).toHaveLength(1)
    code = 410
    await ringPhones({ id: 'job_8', title: 'a', body: 'b' })
    expect(saved().bells).toEqual([])
    mail.length = 0
    await ringPhones({ id: 'job_9', title: 'a', body: 'b' })
    expect(mail).toEqual([])
  })
  it('đổi mã thì điện thoại cũ hết nhận báo; tắt báo thì đóng địa chỉ https', async () => {
    await call('/api/bell', { body: { sub: phone().bell } })
    expect(saved().bells).toHaveLength(1)
    await ask('phone:renew')
    expect(saved()).toMatchObject({ bells: [], https: { host: FAR } })
    expect((await call('/api/options', { headers: { Host: FAR } })).status).toBe(200)
    env.calls.length = 0
    expect((await ask('phone:bell', false)).bell).toEqual({ on: false, phones: 0 })
    expect(env.calls.splice(0)).toEqual([`tắt ${port}`])
    expect((await call('/api/options', { headers: { Host: FAR } })).status).toBe(403)
    expect((await call('/api/options')).body.bell).toBeNull()
    expect(saved().https).toBeUndefined()
  })
  it('tắt báo rồi bật lại ngay: lượt nối lại đã hẹn từ lúc mở cổng không chen vào', async () => {
    await ask('phone:bell', true)
    // đổi mã thì cổng mở lại, app hẹn một giây sau xem địa chỉ https còn đúng không
    await ask('phone:renew')
    await ask('phone:bell', false)
    await ask('phone:bell', true)
    env.calls.length = 0
    await new Promise((ok) => setTimeout(ok, 1300))
    expect(env.calls).toEqual([])
    await ask('phone:bell', false)
  })
  it('đọc trượt file cài đặt thì đọc lại, không làm mất mã QR cố định; file hỏng thật thì để riêng ra', async () => {
    const file = join(root, 'phone.json')
    const good = readFileSync(file, 'utf8')
    writeFileSync(file, good.slice(0, 20))
    setTimeout(() => writeFileSync(file, good), 100)
    await ask('phone:set-folders', [root])
    expect(saved()).toMatchObject({ key: JSON.parse(good).key, folders: [root] })
    writeFileSync(file, 'hỏng')
    // hai nơi cùng đọc file hỏng thì chỉ một nơi dời được nó, nơi kia không coi đó là lỗi
    const [seen] = await Promise.all([ask('phone:info'), ringPhones({ id: 'job_1', title: 'a', body: 'b' })])
    expect(seen.folders).toEqual([])
    expect(readFileSync(`${file}.hong`, 'utf8')).toBe('hỏng')
    writeFileSync(file, good)
  })
  it('tắt điện thoại thì đóng luôn địa chỉ https, bật lại thì mở lại đúng địa chỉ cũ', async () => {
    await ask('phone:bell', true)
    const was = saved().https
    env.calls.length = 0
    expect((await ask('phone:set-on', false)).running).toBe(false)
    expect(env.calls.splice(0)).toEqual([`tắt ${port}`])
    expect(saved().https).toEqual(was)
    await ask('phone:set-on', true)
    await expect.poll(() => env.calls, { timeout: 5000 }).toEqual([`bật ${port}`])
    await expect.poll(() => saved().https).toEqual(was)
    expect((await ask('phone:info')).bell.on).toBe(true)
  })
  it('mở lại app: địa chỉ https được nối lại đúng cổng; máy đổi tên thì mời bật lại', async () => {
    await ask('phone:bell', true)
    const x = saved()
    await closePhone()
    env.calls.length = 0
    writeFileSync(join(root, 'phone.json'), JSON.stringify({ ...x, https: { host: FAR, port: 443, to: 1234 } }))
    await startPhone({ submit: async () => { throw new Error('không dùng') }, list: async () => [], cancel: async () => false, retryVoice: async () => false, scan: async () => ({ video: 0, image: 0, files: [] }), picture: async () => null })
    await expect.poll(() => env.calls, { timeout: 5000 }).toEqual(['tắt 1234', `bật ${port}`])
    await expect.poll(() => saved().https).toEqual({ host: FAR, port: 443, to: port })
    env.net = { state: 'on', host: 'ten-moi.abc.ts.net' }
    expect((await ask('phone:info')).bell.on).toBe(false)
    expect((await call('/api/options')).body.bell).toBeNull()
  })
})

describe('khi nào báo về điện thoại', () => {
  const job = TemplateJobSchema.parse({ name: 'Bình gas mini', sourceFolders: ['/s'], count: 2, template: { id: 'knowledge', params: { topic: 'Bếp gas' } }, origin: 'phone' })
  const at = (o: Partial<JobState> = {}): JobState => ({ id: 'j', job, status: 'running', progress: 0.4, stage: 'voice', message: '', variants: [1, 2].map((index) => ({ index, status: 'done', warnings: [], capcut: { name: 'a', folder: '', notes: [] } })), createdAt: 1, ...o })
  it('xong, hỏng, cần người; không báo lúc app tự bấm hay chỉ nhích phần trăm', () => {
    expect(noticeFar(undefined, at({ status: 'done' }))).toBeNull()
    expect(noticeFar(at(), at({ progress: 0.9 }))).toBeNull()
    expect(noticeFar(at(), at({ need: { kind: 'hands', project: 'p' } }))).toBeNull()
    expect(noticeFar(at(), at({ status: 'cancelled' }))).toBeNull()
    expect(noticeFar(at(), at({ status: 'done' }))).toEqual({ title: '2 video đã nằm trong CapCut', body: 'Bình gas mini' })
    expect(noticeFar(at(), at({ status: 'error', message: 'Không thấy thư mục' }))?.title).toBe('Chưa dựng được video')
    expect(noticeFar(at(), at({ need: { kind: 'voice', project: 'p', retry: true } as never }))?.body).toContain('«Cho app bấm lại»')
    expect(noticeFar(at(), at({ need: { kind: 'voice', project: 'p' } as never }))?.body).toContain('người ngồi ở máy tính')
    expect(noticeFar(at(), at({ need: { kind: 'open', project: 'p' } as never }))?.title).toContain('dự án khác')
    const half = at({ status: 'done', job: { ...job, capcut: { on: true } } as never })
    half.variants[1] = { index: 2, status: 'done', warnings: [], projectFile: '/x.aies' }
    expect(noticeFar(at(), half)).toEqual({ title: '1 video chưa sang được CapCut', body: 'Đã dựng xong. Mở ra để xem lý do.' })
  })
})
