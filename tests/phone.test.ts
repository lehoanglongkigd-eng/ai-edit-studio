// (0.10) ra lệnh từ điện thoại: mã QR, máy chủ trong mạng nội bộ, thư mục được phép, đổi lệnh thành job
import { mkdirSync, mkdtempSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { createServer } from 'node:net'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { BOX_TONES } from '@shared/box-tones'
import { errorBytes, formatBits, MASKS, qrMatrix } from '@shared/qr'
import { ACCENTS, accentOf } from '@shared/accent'
import { DEFAULT_SETTINGS } from '@shared/schema/settings'
import { TemplateJobSchema, type JobState, type TemplateJobInput } from '@shared/templates/job'
import { PRESETS } from '@shared/templates/presets'
import { isLocalIp, lanAddresses, lanName, mayConnect, tailnetAddress } from '../src/main/phone/server'

const env = vi.hoisted(() => ({ dir: '', ipc: new Map<string, (...a: unknown[]) => unknown>(), secrets: {} as Record<string, boolean>, styles: [] as unknown[], hear: false, accent: '' }))
vi.mock('electron', () => ({ app: { getPath: () => env.dir, isPackaged: false, getVersion: () => '0' }, ipcMain: { handle: (k: string, f: (...a: unknown[]) => unknown) => env.ipc.set(k, f) }, powerSaveBlocker: { start: () => 1, stop: () => undefined }, safeStorage: {}, BrowserWindow: {}, shell: {}, protocol: {}, net: {} }))
vi.mock('../src/main/store', () => ({ paths: { get userData() { return env.dir }, get cache() { return env.dir }, projectsDir: () => env.dir }, publicSettings: async () => ({ ...DEFAULT_SETTINGS, look: { accent: env.accent }, secrets: env.secrets, providers: { ...DEFAULT_SETTINGS.providers, ...(env.hear ? { asr: { type: 'whisper-cpp', binaryPath: 'w', modelPath: 'm' } } : {}) } }) }))
vi.mock('../src/main/capcut/host', () => ({ capcutStyles: async () => env.styles, capcutLibrary: async () => ({ voices: ['Nguồn nhỏ ngọt ngào ✦', 'Giọng bé'] }) }))
// không gọi Tailscale thật của máy đang chạy bài thử
vi.mock('../src/main/phone/tailnet', async (real) => ({ ...(await real<object>()), tailnet: async () => ({ state: 'none' }) }))
import { closePhone, folderId, folderPath, jobForPhone, noPath, phoneRoots, registerPhoneIpc, startPhone } from '../src/main/phone/host'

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
    const job = TemplateJobSchema.parse(input)
    const s: JobState = { id: `job_${jobs.length + 1}`, job, status: 'queued', progress: 0, stage: 'source', message: 'Bắt đầu…', variants: Array.from({ length: job.count }, (_, i) => ({ index: i + 1, status: 'queued' as const, warnings: [] })), createdAt: 1 }
    jobs.unshift(s)
    return s
  }
  const call = (path: string, o: { body?: unknown; key?: string | null; headers?: Record<string, string>; raw?: string | Buffer } = {}): Promise<{ status: number; body: any; headers: Record<string, unknown> }> =>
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
  const again: string[] = []
  const src = join(root, 'Source')
  /** (0.16) PC giả: quét được 2 clip 1 ảnh, chụp được ảnh nhỏ, học mẫu theo kịch bản của từng bài thử */
  const scans: string[] = []
  const shots: { path: string; sec?: number; width: number }[] = []
  const JPG = `data:image/jpeg;base64,${Buffer.from('anh').toString('base64')}`
  let learn: ((link: string, say: (p: number, m: string) => void) => Promise<{ id: string; name: string }>) | null = null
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
    await startPhone({
      submit,
      list: async () => jobs,
      cancel: async (id) => id === jobs[0]?.id,
      retryVoice: async (id) => again.push(id) > 0,
      scan: async (folder) => {
        scans.push(folder)
        return { video: 2, image: 1, files: [{ path: join(folder, 'a.MP4'), kind: 'video', sec: 10 }, { path: join(folder, 'c.mp4'), kind: 'video', sec: 6 }, { path: join(folder, 'b.jpg'), kind: 'image', sec: 0 }] }
      },
      picture: async (shot, width) => {
        shots.push({ ...shot, width })
        return shot.path.endsWith('c.mp4') ? null : Buffer.from('anh')
      },
      learn: { ready: async () => Boolean(learn), run: (link, say) => learn!(link, say) },
    })
  })
  afterAll(() => closePhone())

  it('trang mở được không cần mã nhưng không chứa gì riêng; có chặn chèn mã lạ', async () => {
    const r = await call('/', { key: null })
    expect(r.status).toBe(200)
    expect(r.body).toContain('CUKCUK')
    expect(r.body).not.toContain(KEY)
    expect(r.body).not.toContain('__NONCE__')
    expect(String(r.headers['content-security-policy'])).toContain("default-src 'none'")
    // khoá chèn mã lạ nên kiểu và lệnh viết thẳng trong thẻ sẽ không chạy; và trang không được gọi ra mạng ngoài
    expect(r.body).not.toMatch(/<[^>]+ (?:style|on[a-z]+)="/)
    expect(r.body.replaceAll('http://www.w3.org/', '')).not.toMatch(/https?:\/\//)
  })
  it('phông, biểu tượng, nền: lấy được không cần mã, thứ gì trang cần đều có', async () => {
    const page = (await call('/', { key: null })).body as string
    const want = [...new Set([...page.matchAll(/(?:href="|src="|url\()(\/[^")]+)/g)].map((m) => m[1]))]
    expect(want).toHaveLength(16)
    for (const path of want) {
      const r = await call(path, { key: null })
      expect([path, r.status, r.headers['content-type']]).toEqual([path, 200, path.endsWith('.png') ? 'image/png' : path.endsWith('.webp') ? 'image/webp' : 'font/woff2'])
      expect(Number(r.headers['content-length'])).toBeGreaterThan(1000)
    }
    expect((await call('/font/khong-co.woff2', { key: null })).status).toBe(404)
    expect((await call('/constructor', { key: null })).status).toBe(404)
  })
  it('thiếu mã, sai mã, sai Host, trang khác gọi, nội dung quá lớn → từ chối', async () => {
    expect((await call('/api/options', { key: null })).status).toBe(401)
    expect((await call('/api/options', { key: 'x'.repeat(22) })).status).toBe(401)
    expect((await call('/api/options', { headers: { Host: `ke-xau.com:${port}` } })).status).toBe(403)
    expect((await call('/api/options', { headers: { Origin: 'http://ke-xau.com' } })).status).toBe(403)
    expect((await call('/api/send', { raw: 'x'.repeat(140_000) })).status).toBe(413)
    expect((await call('/api/send', { raw: '{' })).status).toBe(400)
    expect((await call('/api/jobs', { body: {} })).status).toBe(404)
    expect((await call('/api/constructor', { body: {} })).status).toBe(404)
    for (const path of ['source', 'pics', 'cover', 'again', 'draft', 'learn', 'upload', 'piece?id=x&n=0&at=0', 'uploaded', 'unsend']) expect((await call(`/api/${path}`, { key: null, body: {} })).status).toBe(401)
    for (const path of ['lesson', 'samples']) expect((await call(`/api/${path}`, { key: null })).status).toBe(401)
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
    expect(day).toMatchObject({ name: 'Máy sấy', up: top.id, videos: 1, images: 1, kids: [{ name: 'Ngày 1' }], files: [{ name: 'a.MP4' }] })
    const deep = await open((await open(day.kids[0].id)).kids[0].id)
    expect(deep).toMatchObject({ name: 'Gốc', label: 'Ngày 1 › Gốc', kids: [] })
    expect((await call('/api/check', { body: cmd({ folder: deep.id }) })).body.problems.map((x: { at: string }) => x.at)).not.toContain('folders')
  })
  it('source đã chọn: có mấy clip, ảnh nhỏ cho từng khung; hỏi lại ngay thì không quét lần nữa', async () => {
    const id = folderId(src, join(src, 'Máy sấy'))
    expect((await call('/api/source', { body: { id, count: 2 } })).body).toEqual({ ready: true, videos: 2, images: 1, long: '16 giây', pics: [JPG, null], tiles: [JPG, JPG, null, null] })
    expect(shots.splice(0).filter((x) => x.width === 320)).toEqual([{ path: join(src, 'Máy sấy', 'a.MP4'), sec: 1, width: 320 }, { path: join(src, 'Máy sấy', 'c.mp4'), sec: 1, width: 320 }])
    expect((await call('/api/source', { body: { id, count: 1 } })).body.pics).toHaveLength(1)
    expect(scans.filter((x) => x === join(src, 'Máy sấy'))).toHaveLength(1)
    expect((await call('/api/source', { body: { id: folderId(join(root, 'Rieng')), count: 1 } })).status).toBe(422)
    shots.length = 0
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
  it('kiểm tra lệnh: đọc số video, độ dài; báo chỗ thiếu kèm tên ô; giọng CapCut nhắc máy tính phải mở khoá', async () => {
    const ok = (await call('/api/check', { body: cmd() })).body
    expect(ok).toMatchObject({ sec: 30, count: 2 })
    // (0.13) nói trước chữ và nhạc sẽ ra sao; người dùng bấm chọn thì đổi theo
    expect(ok.look).toContain('Tít')
    expect((await call('/api/check', { body: cmd({ look: 'box', mood: 'epic' }) })).body).toMatchObject({ look: expect.stringContaining('Tít trong hộp'), music: expect.stringContaining('hùng tráng') })
    expect((await call('/api/check', { body: cmd({ mood: 'la' }) })).status).toBe(400)
    // (0.15) từ 2 video thì điện thoại hiện ô chủ đề cho từng video
    expect(ok.takes).toEqual({ from: 0, choices: expect.arrayContaining(['Nguyên nhân', 'Tính năng', 'Lý do']), strays: expect.arrayContaining(['Hậu trường']) })
    expect((await call('/api/check', { body: cmd({ count: 1 }) })).body.takes).toBeNull()
    expect((await call('/api/check', { body: cmd({ takes: [{ pick: 'x', text: 'a'.repeat(201) }] }) })).status).toBe(400)
    // (0.16) khung trên điện thoại vẽ đúng kiểu chữ và câu của từng video
    expect(ok).toMatchObject({ news: false, cover: { look: 'slim', kicker: expect.any(String) }, titles: ['AI tự chọn', 'AI tự chọn'], minutes: expect.stringMatching(/^khoảng \d+ phút$/) })
    expect((await call('/api/check', { body: cmd({ look: 'box', takes: [{ pick: 'Nguyên nhân' }, { text: 'chọn máy hợp tóc' }] }) })).body).toMatchObject({ cover: { look: 'box', paint: BOX_TONES.soft }, titles: ['Nguyên nhân', 'chọn máy hợp tóc'] })
    if (process.platform === 'win32') {
      expect(ok.problems).toEqual([])
      expect(ok.notes.join()).toContain('mở khoá màn hình')
      expect((await call('/api/check', { body: cmd({ capcut: '' }) })).body.notes.join()).toContain('cần người ngồi ở máy tính')
    }
    const gaps = async (body: object): Promise<[string, string][]> => (await call('/api/check', { body })).body.problems.map((x: { at: string; say: string }) => [x.at, x.say])
    expect(await gaps({ text: '' })).toEqual([['folders', 'Chọn thư mục source.'], ['voice', 'Chọn giọng đọc.'], ['topic', 'Ghi chủ đề của video.']])
    // chưa dán khoá Vbee, hay chưa cài dịch vụ giọng nào khác → không coi là đã chọn giọng
    for (const voice of ['vbee', 'other']) expect((await gaps(cmd({ voice }))).map(([at]) => at)).toEqual(['voice'])
    // đường dẫn thật hay thư mục ngoài danh sách đều vô nghĩa
    for (const folder of [join(root, 'Rieng'), folderId(join(root, 'Rieng'))]) expect((await gaps(cmd({ folder }))).map(([at]) => at)).toContain('folders')
  })
  it('gửi: thành job đúng thư mục, giọng Vbee đã chọn; bấm hai lần chỉ dựng một; chỉ huỷ được lệnh của điện thoại', async () => {
    env.secrets = { anthropic: true, vbee: true, vbeeApp: true }
    const body = cmd({ voice: 'vbee', vbee: 'hn_female_hermer_stor_48k-fhg', look: 'box', mood: 'epic', takes: [{ pick: 'Nguyên nhân', text: '' }, { text: 'chọn máy hợp tóc' }], once: 'abcdefgh12' })
    const [a, b] = await Promise.all([call('/api/send', { body }), call('/api/send', { body })])
    expect([a.status, b.status]).toEqual([200, 200])
    expect(jobs).toHaveLength(1)
    expect(jobs[0].job).toMatchObject({ origin: 'phone', sourceFolders: [join(src, 'Máy sấy')], count: 2, template: { id: 'beauty', params: { voice: { type: 'vbee', voice: 'hn_female_hermer_stor_48k-fhg' }, durationSec: 30, textLook: 'box', mood: 'epic', topics: ['Nguyên nhân', 'chọn máy hợp tóc'] } } })
    expect((await call('/api/jobs')).body).toMatchObject([{ id: 'job_1', active: true, name: 'Làm 2 video 30s chỉ cách sấy tóc', title: '2 video đang chờ tới lượt', step: 0, need: null, reuse: false, videos: [{ title: 'Nguyên nhân', line: 'Đang chờ', state: 'wait' }, { title: 'chọn máy hợp tóc' }] }])
    await submit({ ...jobs[0].job, origin: 'ui' })
    expect((await call('/api/jobs')).body).toHaveLength(1)
    expect((await call('/api/cancel', { body: { id: 'job_2' } })).body).toEqual({ ok: false })
  })
  it('theo dõi: hình từng khung, «Cho app bấm lại», «Dùng lại lệnh» chỉ với lệnh gửi từ điện thoại', async () => {
    const [ui, phone] = jobs
    expect(ui.job.origin).toBe('ui')
    // chưa xem source xong thì lấy hình rải đều trong thư mục, như lúc soạn
    expect((await call('/api/pics', { body: { id: phone.id } })).body).toEqual([JPG, null])
    expect(shots.map((x) => x.width)).toEqual([320, 320])
    expect((await call('/api/pics', { body: { id: ui.id } })).body).toEqual([])

    expect((await call('/api/again', { body: { id: ui.id } })).body).toEqual({ ok: false })
    expect((await call('/api/again', { body: { id: phone.id } })).body).toEqual({ ok: true })
    expect(again).toEqual([phone.id])

    const r = (await call('/api/draft', { body: { id: phone.id } })).body
    expect(r).toMatchObject({ folderName: 'Source › Máy sấy', command: { pick: 'beauty', voice: 'vbee', vbee: 'hn_female_hermer_stor_48k-fhg', script: 'ai', topic: 'Làm 2 video 30s chỉ cách sấy tóc', look: 'box', mood: 'epic', count: 2, takes: [{ pick: 'Nguyên nhân', text: '' }, { pick: '', text: 'chọn máy hợp tóc' }] } })
    // lấy lại rồi gửi thẳng thì ra đúng lệnh cũ, và chưa hề lộ đường dẫn
    expect(JSON.stringify(r)).not.toContain(JSON.stringify(root).slice(1, -1))
    await call('/api/send', { body: { ...r.command, once: 'laylailenh1' } })
    expect(jobs.shift()!.job).toMatchObject({ sourceFolders: [join(src, 'Máy sấy')], template: phone.job.template })
    expect((await call('/api/draft', { body: { id: ui.id } })).status).toBe(422)
  })
  it('đang dựng, cần người, xong, lỗi: nói đúng việc, giấu đường dẫn trên máy tính', () => {
    const now = Date.now()
    const base: JobState = { ...jobs[jobs.length - 1], status: 'running', progress: 0.36, startedAt: now - 60_000, variants: [{ index: 1, status: 'queued', warnings: [] }, { index: 2, status: 'queued', warnings: [] }] }
    const wait = jobForPhone({ ...base, need: { kind: 'voice', project: 'Giọng đọc - Sấy tóc', why: 'CapCut không mở được dự án giọng', retry: true } }, [], now)
    expect(wait).toMatchObject({ active: true, step: 2, title: 'Đang dừng ở bước tạo giọng', need: { go: 'Cho app bấm lại', body: expect.stringContaining('Ở xa máy thì bấm nút này') }, videos: [{ line: 'Chờ giọng', state: 'voice' }, {}] })
    // app đang tự bấm thì không gọi người ở xa
    expect(jobForPhone({ ...base, need: { kind: 'hands', project: 'x' } }, [], now).need).toBeNull()
    const done = jobForPhone({ ...base, status: 'done', progress: 1, finishedAt: now, variants: [{ index: 1, status: 'done', durationSec: 31.6, warnings: ['Không đọc được D:\\Quay\\Máy sấy\\a.mp4'], capcut: { name: 'Sấy tóc — video 1', folder: 'D:\\CapCut\\x', notes: [] } }, { index: 2, status: 'error', error: 'Thiếu cảnh', warnings: [] }] }, [], now)
    expect(done).toMatchObject({ active: false, ok: true, fresh: true, reuse: true, step: 5, title: '1 trên 2 video đã nằm trong CapCut', capcut: ['Sấy tóc — video 1'], notes: ['Video 1: Không đọc được a.mp4', 'Video 2: Thiếu cảnh'], videos: [{ line: '32 giây', state: 'done', part: 1, real: false }, { line: 'Chưa được', state: 'error' }] })
    expect(JSON.stringify(done)).not.toContain('CapCut\\\\x')
    const bad = jobForPhone({ ...base, status: 'error', error: 'Không thấy thư mục D:\\Quay\\Máy sấy' }, [], now)
    expect(bad).toMatchObject({ ok: false, title: 'Chưa dựng được video', note: 'Không thấy thư mục Máy sấy' })
    // hình đổi thì mã hình đổi, để điện thoại biết mà tải lại
    expect(done.pics).toBe(jobForPhone({ ...base, status: 'done' }, [], now).pics)
    expect(jobForPhone({ ...base, status: 'done', variants: [{ index: 1, status: 'done', videoFile: 'D:\\x.mp4', warnings: [] }] }, [], now).pics).not.toBe(done.pics)
  })
  it('bỏ phần thư mục trên máy tính, giữ tên file và phần còn lại của câu', () => {
    expect(noPath('Thiếu D:\\Quay\\Ngày 1\\a b.mp4 nên bỏ qua')).toBe('Thiếu a b.mp4 nên bỏ qua')
    expect(noPath('Mở «\\\\may-chu\\chung\\nhạc.mp3»')).toBe('Mở «nhạc.mp3»')
    expect(noPath('Không đọc được /Users/ai/Movies/quay.mov')).toBe('Không đọc được quay.mov')
    expect(noPath('Bếp 220V/50Hz, dài 7/10 giây, lúc 14:30')).toBe('Bếp 220V/50Hz, dài 7/10 giây, lúc 14:30')
  })
  it('chọn được giọng CapCut, giọng Vbee gọn chữ; mẫu học từ link không lộ file phông', async () => {
    env.styles = [{ id: 'cc_1', name: 'Mẫu link', kind: 'knowledge', from: ['clip'], createdAt: '2026-12-01', shotSec: 2, transPerMin: 4, transitions: [], music: [], guide: [], hook: { size: 15, y: 0.4, color: '#ffffff', font: 'C:\\Fonts\\la.ttf' } }]
    const o = (await call('/api/options')).body
    expect(o).toMatchObject({ claude: true, vbee: true, otherVoice: null, canLearn: false, imageBy: null, capcutVoices: process.platform === 'win32' ? ['Nguồn nhỏ ngọt ngào ✦', 'Giọng bé'] : [] })
    expect(o.vbeeVoices.map((v: { name: string }) => v.name).join()).not.toMatch(/[—·]/)
    // (0.18) trang tô theo màu nhấn đang chọn trên máy tính
    const { id: _id, name: _name, ...lime } = ACCENTS[0]
    expect(o.accent).toEqual(lime)
    env.accent = 'orange'
    expect((await call('/api/options')).body.accent.key).toBe(accentOf('orange').key)
    env.accent = ''
    // mẫu đã học đứng trước mẫu có sẵn, kèm kiểu chữ để vẽ hình đại diện
    expect(o.templates.map((x: { id: string }) => x.id)).toEqual(['cc_1', 'knowledge', 'beauty', 'news', ...PRESETS.map((x) => x.id)])
    // (0.18) mẫu có sẵn: nằm ngăn nào, hình vẽ gì, dựng được dạng nào
    // dạng chỉ nhạc không có lời nào, nên lời giới thiệu mẫu Beauty cũng không hứa «nói đúng»
    expect(o.templates.find((x: { id: string }) => x.id === 'beauty')).toMatchObject({ note: expect.stringContaining('nói đúng'), musicNote: expect.not.stringContaining('nói') })
    expect(o.templates.find((x: { id: string }) => x.id === 'nsv_can-canh')).toMatchObject({ shelf: 'music', form: 'music', only: 'music', art: expect.any(String), cover: { look: 'none' } })
    expect(o.templates.find((x: { id: string }) => x.id === 'nsv_canh-bao')).toMatchObject({ shelf: 'voice', only: 'words', cover: { look: 'box', paint: BOX_TONES.night } })
    expect(o.templates[0]).toMatchObject({ name: 'Mẫu link', say: 'Mẫu link', note: expect.stringContaining('2 giây một cảnh'), shelf: 'mine', kind: 'knowledge', cover: { sample: { size: 15 } } })
    expect(o.forms.map((x: { id: string; label: string }) => [x.id, x.label])).toEqual([['voice', 'Có giọng đọc'], ['text', 'Chỉ nhạc và chữ'], ['music', 'Beauty, chỉ nhạc'], ['live', 'Cắt livestream']])
    const c = (await call('/api/check', { body: cmd({ pick: 'cc_1', look: 'sample' }) })).body
    expect(c.cover).toMatchObject({ look: 'sample', sample: { size: 15, color: '#ffffff' } })
    expect(JSON.stringify([o, c])).not.toContain('Fonts')
    env.styles = []
  })
  it('mẫu đã học hiện bằng hình thật của clip mẫu, chỉ gửi hình chứ không gửi đường dẫn', async () => {
    const mau = (o: object) => ({ name: 'Mẫu', kind: 'beauty', from: ['clip'], createdAt: '2026-12-01', shotSec: 2, transPerMin: 0, transitions: [], music: [], guide: [], ...o })
    env.styles = [mau({ id: 'cc_1', form: 'text', stickers: true, cover: join(root, 'mau', 'cc_1.jpg') }), mau({ id: 'cc_2' })]
    expect((await call('/api/samples')).body).toEqual({ cc_1: JPG })
    const o = (await call('/api/options')).body
    expect(o.templates[0]).toMatchObject({ id: 'cc_1', form: 'text', stickers: true })
    expect(JSON.stringify(o)).not.toContain('cc_1.jpg')
    env.styles = []
  })
  it('cắt livestream: chọn đúng một file; máy chưa cài phần nghe thì báo; nhạc và chữ thì không đòi giọng', async () => {
    const file = folderId(src, join(src, 'Máy sấy', 'a.MP4'))
    const live = cmd({ folder: file, mode: 'live', voice: null, text: '', sfx: 'more', stickers: false, cover: false })
    expect(await folderPath([{ id: folderId(src), path: src }], file, true)).toEqual({ root: src, path: join(src, 'Máy sấy', 'a.MP4') })
    expect(await folderPath([{ id: folderId(src), path: src }], folderId(src, join(src, 'Máy sấy', 'b.jpg')), true)).toBeNull()
    expect((await call('/api/check', { body: live })).body).toMatchObject({ mode: 'live', problems: [{ at: 'ear' }], notes: [] })
    env.hear = true
    // video dài 16 giây trong PC giả: nghe mau nên báo được luôn mất bao lâu
    expect((await call('/api/check', { body: live })).body).toMatchObject({ problems: [], minutes: expect.stringMatching(/phút$/) })
    const sent = await call('/api/send', { body: { ...live, once: 'cat-live-01' } })
    expect(sent.body).toMatchObject({ steps: expect.arrayContaining(['Nghe hết clip']) })
    const job = jobs.shift()!.job
    expect(job).toMatchObject({ sourceFolders: [join(src, 'Máy sấy', 'a.MP4')], sfx: 'more', template: { params: { form: 'live' } } })
    expect([Boolean(job.stickers), Boolean(job.cover)]).toEqual([false, false])
    env.hear = false
    const text = (await call('/api/check', { body: cmd({ mode: 'text', voice: null }) })).body
    expect(text).toMatchObject({ mode: 'text', problems: [] })
    expect(text.notes.join()).not.toContain('CapCut')
    // (0.17.1) dạng không giọng mà lời dặn nói tới giọng đọc thì trang hỏi lại, không lẳng lặng dựng
    expect(text.wantsVoice).toBe(false)
    expect((await call('/api/check', { body: cmd({ mode: 'text', voice: null, text: 'chữ gas đọc thành ga' }) })).body.wantsVoice).toBe(true)
    // dựng rồi mới thấy không có giọng: lấy lại đúng lệnh đó cho có giọng đọc
    const quiet = (await call('/api/send', { body: cmd({ mode: 'text', voice: null, once: 'khong-giong-1' }) })).body
    expect(quiet.quiet).toMatch(/không có giọng đọc/)
    expect((await call('/api/draft', { body: { id: quiet.id } })).body.command).toMatchObject({ mode: 'text' })
    expect((await call('/api/draft', { body: { id: quiet.id, voice: true } })).body.command).toMatchObject({ mode: 'voice' })
    jobs.shift()
    // Thời sự có giọng đọc thì dùng khung bản tin; bỏ giọng thì vẫn dựng được
    expect((await call('/api/check', { body: cmd({ pick: 'news', mode: 'text', voice: null }) })).body).toMatchObject({ news: false, mode: 'text', problems: [] })
    expect((await call('/api/check', { body: cmd({ pick: 'news' }) })).body).toMatchObject({ news: true, mode: 'voice' })
  })
  it('ảnh bìa: xem cỡ thật trên điện thoại, chỉ với lượt gửi từ điện thoại', async () => {
    const file = join(root, 'bia.jpg')
    writeFileSync(file, 'anh bia')
    const phone = jobs.find((x) => x.job.origin === 'phone')!
    const ui = jobs.find((x) => x.job.origin === 'ui')!
    expect((await call('/api/cover', { body: { id: phone.id, count: 1 } })).status).toBe(422)
    phone.variants[0].thumbnailFile = ui.variants[0].thumbnailFile = file
    expect((await call('/api/cover', { body: { id: phone.id, count: 1 } })).body).toMatchObject({ image: `data:image/jpeg;base64,${Buffer.from('anh bia').toString('base64')}` })
    expect((await call('/api/cover', { body: { id: ui.id, count: 1 } })).status).toBe(422)
    expect(jobForPhone(phone).videos.map((x) => [x.cover, x.real])).toEqual([[true, true], [false, false]])
  })
  it('(0.18) gửi clip từ điện thoại lên rồi dùng làm source, gửi thêm được, cắt livestream thì lấy thẳng video', async () => {
    const start = async (files: object[], into = ''): Promise<{ id: string; take: number[]; skip: string[] }> => (await call('/api/upload', { body: { files, into } })).body
    const piece = (id: string, n: number, at: number, raw: string): ReturnType<typeof call> => call(`/api/piece?id=${id}&n=${n}&at=${at}`, { raw: Buffer.from(raw) })
    const o = (await call('/api/options')).body
    expect(o.inbox).toBe(folderId(join(root, 'Từ điện thoại')))

    const a = await start([{ name: 'IMG_1.MOV', size: 6, type: 'video/quicktime' }, { name: 'b.heic', size: 3 }, { name: 'c.jpg', size: 2 }])
    expect(a).toMatchObject({ take: [0, 2], skip: ['b.heic'] })
    expect((await piece(a.id, 0, 0, 'abc')).body).toEqual({ at: 3 })
    expect((await call('/api/uploaded', { body: { id: a.id } })).status).toBe(422)
    expect((await piece(a.id, 0, 3, 'def')).body).toEqual({ at: 6 })
    expect((await piece(a.id, 2, 0, 'xy')).body).toEqual({ at: 2 })
    const { folder, clip } = (await call('/api/uploaded', { body: { id: a.id } })).body
    expect(clip).toBeNull()
    expect(folder).toMatchObject({ id: expect.stringContaining(`${o.inbox}.`), name: expect.stringMatching(/^Từ điện thoại › \d{4}-\d\d-\d\d \d\dh\d\d$/) })
    // thành source như mọi thư mục khác, và nằm sẵn trong danh sách để dùng lại
    expect((await call('/api/check', { body: cmd({ folder: folder.id }) })).body.problems).toEqual([])
    expect((await call('/api/options')).body.folders.map((f: { name: string }) => f.name)).toContain('Từ điện thoại')
    expect((await call('/api/folder', { body: { id: folder.id } })).body).toMatchObject({ up: o.inbox, videos: 1, images: 1, files: [{ name: 'IMG_1.MOV' }] })

    const b = await start([{ name: 'IMG_2.MOV', size: 1 }], folder.id)
    await piece(b.id, 0, 0, 'z')
    expect((await call('/api/uploaded', { body: { id: b.id } })).body).toMatchObject({ folder: { id: folder.id }, clip: { name: 'IMG_2.MOV' } })
    expect((await call('/api/folder', { body: { id: folder.id } })).body.videos).toBe(2)

    // thư mục ngoài chỗ của app thì không ghi vào được: coi như lượt mới
    const c = await start([{ name: 'IMG_3.MOV', size: 1 }], folderId(src, join(src, 'Máy sấy')))
    await piece(c.id, 0, 0, 'z')
    const live = (await call('/api/uploaded', { body: { id: c.id } })).body
    expect(live.folder.id).not.toBe(folder.id)
    expect(readdirSync(join(src, 'Máy sấy'))).toEqual(['a.MP4', 'b.jpg', 'Ngày 1'])
    env.hear = true
    expect((await call('/api/check', { body: cmd({ mode: 'live', voice: null, text: '', folder: live.clip.id }) })).body.problems).toEqual([])
    env.hear = false

    const d = await start([{ name: 'IMG_4.MOV', size: 9 }])
    await piece(d.id, 0, 0, 'zz')
    expect((await call('/api/unsend', { body: { id: d.id } })).body).toEqual({ ok: true })
    expect((await piece(d.id, 0, 2, 'zz')).status).toBe(422)
    // clip dài hơn lúc chọn: đang gửi dở vẫn phải nhận được lời giải thích chứ không phải «mất kết nối»
    const e = await start([{ name: 'IMG_5.MOV', size: 1000 }])
    const late = await call(`/api/piece?id=${e.id}&n=0&at=0`, { raw: Buffer.alloc(6 << 20) })
    expect([late.status, late.body.error]).toEqual([422, expect.stringContaining('không khớp')])
    expect((await call('/api/upload', { body: { files: Array.from({ length: 101 }, () => ({ name: 'a.mp4', size: 1 })) } })).body.error).toContain('tối đa 100')
  })
  it('học mẫu từ link: nhận cả đoạn «Chia sẻ», báo đang tới đâu, hỏng thì nói lý do', async () => {
    const LINK = 'https://vt.tiktok.com/ZSabc123/'
    expect((await call('/api/lesson')).body).toBeNull()
    expect((await call('/api/learn', { body: { link: LINK } })).body.error).toContain('chưa có công cụ tải video')
    const got: string[] = []
    let finish = (_: { id: string; name: string }): void => undefined
    learn = (link, say) => {
      got.push(link)
      say(0.4, 'Claude đang xem video…')
      return new Promise((ok) => (finish = ok))
    }
    expect((await call('/api/learn', { body: { link: 'https://ke-xau.com/x' } })).body.error).toBe('Chỉ nhận link TikTok, YouTube hoặc mẫu CapCut.')
    expect((await call('/api/learn', { body: { link: `Xem video hay này ${LINK} trên TikTok` } })).body).toEqual({ message: 'Claude đang xem video…', progress: 0.4 })
    // đang học thì bấm nữa vẫn là lần đó
    await call('/api/learn', { body: { link: LINK } })
    expect(got).toEqual([LINK])
    finish({ id: 'cc_9', name: 'Mẫu mới' })
    expect((await call('/api/lesson')).body).toMatchObject({ progress: 1, done: { id: 'cc_9', name: 'Mẫu mới' } })
    learn = async () => { throw new Error('Không mở được C:\\Temp\\clip.mp4\nchi tiết dài') }
    await call('/api/learn', { body: { link: LINK } })
    expect((await call('/api/lesson')).body.error).toBe('Không mở được clip.mp4')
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
