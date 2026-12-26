// (0.10) ra lệnh từ điện thoại: mã QR, máy chủ trong mạng nội bộ, thư mục được phép, đổi lệnh thành job
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { createServer } from 'node:net'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { errorBytes, formatBits, MASKS, qrMatrix } from '@shared/qr'
import { DEFAULT_SETTINGS } from '@shared/schema/settings'
import { TemplateJobSchema, type JobState, type TemplateJobInput } from '@shared/templates/job'
import { isLocalIp, lanAddresses, lanName, mayConnect, tailnetAddress } from '../src/main/phone/server'

const env = vi.hoisted(() => ({ dir: '', ipc: new Map<string, (...a: unknown[]) => unknown>(), secrets: {} as Record<string, boolean> }))
vi.mock('electron', () => ({ app: { getPath: () => env.dir, isPackaged: false, getVersion: () => '0' }, ipcMain: { handle: (k: string, f: (...a: unknown[]) => unknown) => env.ipc.set(k, f) }, safeStorage: {}, BrowserWindow: {}, shell: {}, protocol: {}, net: {} }))
vi.mock('../src/main/store', () => ({ paths: { get userData() { return env.dir }, get cache() { return env.dir } }, publicSettings: async () => ({ ...DEFAULT_SETTINGS, secrets: env.secrets }) }))
vi.mock('../src/main/capcut/host', () => ({ capcutStyles: async () => [] }))
import { closePhone, folderId, folderPath, phoneRoots, registerPhoneIpc, startPhone } from '../src/main/phone/host'

/** đọc ngược mã QR theo chuẩn (viết riêng, không dùng lại phần vẽ) */
function readQr(m: boolean[][]): string {
  const n = m.length
  const v = (n - 17) / 4
  let f = 0
  for (const [x, y] of [[0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [7, 8], [8, 8], [8, 7], [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0]]) f = f * 2 + (m[y][x] ? 1 : 0)
  const mask = [0, 1, 2, 3, 4, 5, 6, 7].find((k) => formatBits(k) === f)
  if (mask === undefined) throw new Error('sai định dạng')
  const used = (x: number, y: number): boolean => (x < 9 && y < 9) || (x > n - 9 && y < 9) || (x < 9 && y > n - 9) || x === 6 || y === 6 || (v > 1 && Math.abs(x - (n - 7)) <= 2 && Math.abs(y - (n - 7)) <= 2)
  const bits: number[] = []
  let up = true
  for (let col = n - 1; col > 0; col -= 2) {
    if (col === 6) col--
    for (let i = 0; i < n; i++) {
      const y = up ? n - 1 - i : i
      for (const x of [col, col - 1]) if (!used(x, y)) bits.push(m[y][x] !== MASKS[mask](x, y) ? 1 : 0)
    }
    up = !up
  }
  const words = Array.from({ length: Math.floor(bits.length / 8) }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8).join(''), 2))
  const [blocks, ec] = [[1, 10], [1, 16], [1, 26], [2, 18], [2, 24], [4, 16]][v - 1]
  const per = words.length / blocks - ec
  const parts = Array.from({ length: blocks }, (_, b) => Array.from({ length: per }, (_, i) => words[i * blocks + b]))
  parts.forEach((d, b) => expect(errorBytes(d, ec)).toEqual(Array.from({ length: ec }, (_, i) => words[per * blocks + i * blocks + b])))
  const all = parts.flat().map((w) => w.toString(2).padStart(8, '0')).join('')
  const len = parseInt(all.slice(4, 12), 2)
  return Buffer.from(Array.from({ length: len }, (_, i) => parseInt(all.slice(12 + i * 8, 20 + i * 8), 2))).toString('utf8')
}

describe('mã QR', () => {
  it('byte sửa lỗi và định dạng đúng bảng của chuẩn', () => {
    expect(errorBytes([32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17], 10)).toEqual([196, 35, 39, 119, 235, 215, 231, 226, 93, 23])
    expect(formatBits(0)).toBe(0b101010000010010)
    expect(formatBits(5)).toBe(0b100000011001110)
  })
  it.each(['a', 'http://10.0.0.5:8790', 'http://192.168.1.23:8790/#abcdefg', 'http://192.168.100.100:8790/#AbCdEfGhIjKlMnOpQrStUv', 'x'.repeat(80), 'y'.repeat(106)])('đọc lại đúng «%s»', (text) => {
    expect(readQr(qrMatrix(text))).toBe(text)
  })
  it('ô định vị ở ba góc; quá dài thì báo', () => {
    const m = qrMatrix('http://192.168.1.2:8790/#abc')
    const n = m.length
    for (const [x, y] of [[0, 0], [n - 7, 0], [0, n - 7]]) expect(m.slice(y, y + 7).map((r) => r.slice(x, x + 7).map(Number).join(''))).toEqual(['1111111', '1000001', '1011101', '1011101', '1011101', '1000001', '1111111'])
    expect(() => qrMatrix('x'.repeat(200))).toThrow('quá dài')
  })
})

describe('mạng', () => {
  it('chỉ nhận máy trong mạng nội bộ', () => {
    for (const ip of ['192.168.1.5', '::ffff:10.1.2.3', '172.16.0.1', '127.0.0.1']) expect(isLocalIp(ip)).toBe(true)
    for (const ip of ['8.8.8.8', '172.32.0.1', '192.169.1.1', '::1', '', undefined]) expect(isLocalIp(ip)).toBe(false)
  })
  it('4G: chỉ nhận điện thoại vào qua card Tailscale của PC này', () => {
    const a = (address: string) => ({ address, family: 'IPv4', internal: false }) as never
    const pc = '100.101.5.6'
    expect(tailnetAddress({ 'Wi-Fi': [a('192.168.1.9')], Tailscale: [a(pc)] })).toBe(pc)
    expect(tailnetAddress({ utun4: [a(pc)] })).toBe(pc)
    // WARP và nhà mạng dùng chung dải số nhưng không phải Tailscale
    expect(tailnetAddress({ CloudflareWARP: [a('100.96.0.2')], 'Wi-Fi': [a('100.70.1.1')] })).toBeUndefined()
    expect(mayConnect('100.88.1.2', pc, () => pc)).toBe(true)
    expect(mayConnect('::ffff:100.88.1.2', `::ffff:${pc}`, () => pc)).toBe(true)
    expect(mayConnect('100.88.1.2', '192.168.1.9', () => pc)).toBe(false)
    expect(mayConnect('100.88.1.2', '100.70.1.1', () => undefined)).toBe(false)
    expect(mayConnect('100.20.1.2', pc, () => pc)).toBe(false)
    expect(mayConnect('8.8.8.8', pc, () => pc)).toBe(false)
  })
  it('Wi-Fi đứng trước mạng ảo, bỏ địa chỉ không dùng được', () => {
    const a = (address: string, internal = false) => ({ address, family: 'IPv4', internal }) as never
    expect(lanAddresses({ 'vEthernet (WSL)': [a('172.20.0.1')], Loopback: [a('127.0.0.1', true)], 'Wi-Fi': [a('192.168.1.9')], X: [a('169.254.3.3')] }).map((x) => x.ip)).toEqual(['192.168.1.9', '172.20.0.1'])
  })
})

describe('điện thoại ra lệnh', () => {
  const root = mkdtempSync(join(tmpdir(), 'nsv-phone-'))
  const jobs: JobState[] = []
  const KEY = 'k'.repeat(22)
  let port = 0
  const free = (): Promise<number> => new Promise((ok) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)) }) })
  const submit = async (input: TemplateJobInput): Promise<JobState> => {
    const s = { id: `job_${jobs.length + 1}`, job: TemplateJobSchema.parse(input), status: 'queued', progress: 0, stage: '', message: 'Bắt đầu…', variants: [], createdAt: 1 } as unknown as JobState
    jobs.unshift(s)
    return s
  }
  const call = (path: string, o: { body?: unknown; key?: string | null; headers?: Record<string, string>; raw?: string } = {}): Promise<{ status: number; body: any; headers: Record<string, unknown> }> =>
    new Promise((resolve, reject) => {
      const data = o.raw ?? (o.body === undefined ? undefined : JSON.stringify(o.body))
      const r = request({ host: '127.0.0.1', port, path, method: data === undefined ? 'GET' : 'POST', headers: { ...(o.key === null ? {} : { Authorization: `Bearer ${o.key ?? KEY}` }), ...o.headers } }, (res) => {
        let t = ''
        res.on('data', (c) => (t += c))
        res.on('end', () => resolve({ status: res.statusCode!, body: /json/.test(String(res.headers['content-type'])) ? JSON.parse(t) : t, headers: res.headers }))
      })
      r.on('error', reject)
      r.end(data)
    })
  const src = join(root, 'Source')
  const cmd = (o: object = {}) => ({ folder: folderId(src, join(src, 'Máy sấy')), pick: 'beauty', voice: 'capcut', text: 'Làm 2 video 30s chỉ cách sấy tóc', ...o })

  beforeAll(async () => {
    env.dir = root
    env.secrets = { anthropic: true }
    process.env.NSV_PHONE_BIND = '127.0.0.1'
    mkdirSync(join(src, 'Máy sấy'), { recursive: true })
    mkdirSync(join(src, 'Máy sấy', 'Ngày 1', 'Gốc'), { recursive: true })
    writeFileSync(join(src, 'Máy sấy', 'a.MP4'), '')
    writeFileSync(join(src, 'Máy sấy', 'b.jpg'), '')
    mkdirSync(join(src, '.an'))
    mkdirSync(join(root, 'Rieng'))
    port = await free()
    writeFileSync(join(root, 'phone.json'), JSON.stringify({ on: true, key: KEY, port, folders: [src] }))
    registerPhoneIpc()
    await startPhone({ submit, list: async () => jobs, cancel: async (id) => id === jobs[0]?.id })
  })
  afterAll(() => closePhone())

  it('trang mở được không cần mã nhưng không chứa gì riêng; có chặn chèn mã lạ', async () => {
    const r = await call('/', { key: null })
    expect(r.status).toBe(200)
    expect(r.body).toContain('NSV Edit')
    expect(r.body).not.toContain(KEY)
    expect(r.body).not.toContain('__NONCE__')
    expect(String(r.headers['content-security-policy'])).toContain("default-src 'none'")
  })
  it('thiếu mã, sai mã, sai Host, trang khác gọi, nội dung quá lớn → từ chối', async () => {
    expect((await call('/api/options', { key: null })).status).toBe(401)
    expect((await call('/api/options', { key: 'x'.repeat(22) })).status).toBe(401)
    expect((await call('/api/options', { headers: { Host: `ke-xau.com:${port}` } })).status).toBe(403)
    expect((await call('/api/options', { headers: { Origin: 'http://ke-xau.com' } })).status).toBe(403)
    expect((await call('/api/send', { raw: 'x'.repeat(140_000) })).status).toBe(413)
    expect((await call('/api/send', { raw: '{' })).status).toBe(400)
    expect((await call('/api/jobs', { body: {} })).status).toBe(404)
    expect((await call('/../phone.json')).status).toBe(404)
  })
  it('chỉ thấy tên thư mục PC cho phép, không thấy đường dẫn', async () => {
    const r = await call('/api/options')
    expect(r.body.folders).toEqual([{ id: folderId(src), name: 'Source', recent: false }])
    expect(JSON.stringify(r.body)).not.toContain(root.split(/[\\/]/).pop())
    expect(await phoneRoots([join(root, 'khong-co')], [])).toEqual([])
    // source đã dựng trên PC tự có sẵn, đứng trước, kèm tên thư mục cha
    expect((await phoneRoots([src], [src, join(root, 'Rieng'), join(root, 'Rieng')])).map((f) => [f.name.split(' › ')[1] ?? f.name, f.recent])).toEqual([['Rieng', true], ['Source', false]])
  })
  it('mở dần từng thư mục, đếm video / ảnh, quay lên được', async () => {
    const open = async (id: string) => (await call('/api/folder', { body: { id } })).body
    const top = await open(folderId(src))
    expect(top).toMatchObject({ name: 'Source', label: 'Source', up: null, kids: [{ name: 'Máy sấy' }] })
    const day = await open(top.kids[0].id)
    expect(day).toMatchObject({ name: 'Máy sấy', up: top.id, videos: 1, images: 1, kids: [{ name: 'Ngày 1' }] })
    const deep = await open((await open(day.kids[0].id)).kids[0].id)
    expect(deep).toMatchObject({ name: 'Gốc', label: 'Ngày 1 › Gốc', kids: [] })
    expect((await call('/api/check', { body: cmd({ folder: deep.id }) })).body.problems).not.toContain('Chọn thư mục source.')
  })
  it('không lách ra ngoài thư mục được phép', async () => {
    const roots = [{ id: folderId(src), path: src }]
    const bad = (rel: string): string => `${folderId(src)}.${Buffer.from(rel).toString('base64url')}`
    for (const rel of ['..', '../Rieng', 'Máy sấy/../../Rieng', join(root, 'Rieng'), 'khong-co', 'Máy sấy/a.MP4']) {
      expect(await folderPath(roots, bad(rel))).toBeNull()
      expect((await call('/api/folder', { body: { id: bad(rel) } })).status).toBe(422)
    }
    symlinkSync(join(root, 'Rieng'), join(src, 'loi-tat'), 'junction')
    expect(await folderPath(roots, bad('loi-tat'))).toBeNull()
    expect(await folderPath(roots, bad('Máy sấy'))).toEqual({ root: src, path: join(src, 'Máy sấy') })
  })
  // máy có tên lạ (máy build của GitHub) thì app không làm mã theo tên → không có gì để thử
  it.skipIf(!lanName(hostname()))('mã cố định theo tên máy: vào được bằng tên máy này, tên khác thì không', async () => {
    const name = lanName(hostname())!
    expect((await call('/api/options', { headers: { Host: `${name.toUpperCase()}:${port}`, Origin: `http://${name}:${port}` } })).status).toBe(200)
    expect((await call('/api/options', { headers: { Host: `x${name}:${port}` } })).status).toBe(403)
    const a = (await env.ipc.get('phone:info')!({})) as { links: { url: string; kind: string }[] }
    const own = (x: typeof a) => x.links.find((l) => l.kind === 'fixed')
    expect(own(a)).toMatchObject({ url: `http://${name}:${port}/#${KEY}` })
    // tắt rồi bật lại vẫn đúng mã đó
    await env.ipc.get('phone:set-on')!({}, false)
    const b = (await env.ipc.get('phone:set-on')!({}, true)) as typeof a
    expect(own(b)).toEqual(own(a))
    expect(lanName('Máy của tôi')).toBeUndefined()
    expect(lanName('MacBook.local')).toBe('macbook.local')
  })
  it('kiểm tra lệnh: đọc số video, độ dài; báo chỗ thiếu; giọng CapCut nhắc cần người ở PC', async () => {
    const ok = (await call('/api/check', { body: cmd() })).body
    expect(ok).toMatchObject({ sec: 30, count: 2 })
    // (0.13) nói trước chữ và nhạc sẽ ra sao; người dùng bấm chọn thì đổi theo
    expect(ok.look).toContain('Tít')
    expect((await call('/api/check', { body: cmd({ look: 'box', mood: 'epic' }) })).body).toMatchObject({ look: expect.stringContaining('Tít trong hộp'), music: expect.stringContaining('hùng tráng') })
    expect((await call('/api/check', { body: cmd({ mood: 'la' }) })).status).toBe(400)
    // (0.15) từ 2 video thì điện thoại hiện ô chủ đề cho từng video
    expect(ok.takes).toEqual({ from: 0, choices: expect.arrayContaining(['Nguyên nhân', 'Tính năng', 'Lý do']) })
    expect((await call('/api/check', { body: cmd({ count: 1 }) })).body.takes).toBeNull()
    expect((await call('/api/check', { body: cmd({ takes: [{ pick: 'x', text: 'a'.repeat(201) }] }) })).status).toBe(400)
    if (process.platform === 'win32') {
      expect(ok.problems).toEqual([])
      expect(ok.notes.join()).toContain('PC')
    }
    expect((await call('/api/check', { body: { text: '' } })).body.problems).toEqual(['Chọn thư mục source.', 'Chọn giọng đọc.', 'Ghi chủ đề của video.'])
    // chưa dán khoá Vbee → không coi là đã chọn giọng
    expect((await call('/api/check', { body: cmd({ voice: 'vbee' }) })).body.problems).toEqual(['Chọn giọng đọc.'])
    // đường dẫn thật hay thư mục ngoài danh sách đều vô nghĩa
    for (const folder of [join(root, 'Rieng'), folderId(join(root, 'Rieng'))]) expect((await call('/api/check', { body: cmd({ folder }) })).body.problems).toContain('Chọn thư mục source.')
  })
  it('gửi: thành job đúng thư mục, giọng Vbee đã chọn; bấm hai lần chỉ dựng một; chỉ huỷ được lệnh của điện thoại', async () => {
    env.secrets = { anthropic: true, vbee: true, vbeeApp: true }
    const body = cmd({ voice: 'vbee', vbee: 'hn_female_hermer_stor_48k-fhg', look: 'box', mood: 'epic', takes: [{ pick: 'Nguyên nhân', text: '' }, { text: 'chọn máy hợp tóc' }], once: 'abcdefgh12' })
    const [a, b] = await Promise.all([call('/api/send', { body }), call('/api/send', { body })])
    expect([a.status, b.status]).toEqual([200, 200])
    expect(jobs).toHaveLength(1)
    expect(jobs[0].job).toMatchObject({ origin: 'phone', sourceFolders: [join(src, 'Máy sấy')], count: 2, template: { id: 'beauty', params: { voice: { type: 'vbee', voice: 'hn_female_hermer_stor_48k-fhg' }, durationSec: 30, textLook: 'box', mood: 'epic', topics: ['Nguyên nhân', 'chọn máy hợp tóc'] } } })
    expect((await call('/api/jobs')).body).toMatchObject([{ id: 'job_1', active: true, text: 'Làm 2 video 30s chỉ cách sấy tóc' }])
    await submit({ ...jobs[0].job, origin: 'ui' })
    expect((await call('/api/jobs')).body).toHaveLength(1)
    expect((await call('/api/cancel', { body: { id: 'job_2' } })).body).toEqual({ ok: false })
  })
  it('chưa kết nối Claude → báo rõ, không gửi', async () => {
    env.secrets = { vbee: true, vbeeApp: true }
    const n = jobs.length
    const r = await call('/api/send', { body: cmd({ voice: 'vbee', once: 'zzzzzzzz99' }) })
    expect(r.status).toBe(422)
    expect(r.body.error).toContain('Claude')
    expect(jobs).toHaveLength(n)
  })
  it('đổi mã → điện thoại cũ bị ngắt; tắt → đóng cổng', async () => {
    const on = (await env.ipc.get('phone:renew')!({})) as { running: boolean }
    expect(on.running).toBe(true)
    expect((await call('/api/options')).status).toBe(401)
    expect(await env.ipc.get('phone:set-on')!({}, false)).toMatchObject({ on: false, running: false, links: [] })
    await expect(call('/')).rejects.toThrow()
  })
})
