/**
 * Điều khiển từ Claude: máy chủ điều khiển (127.0.0.1 + token), cầu MCP stdio, bộ cài Claude Desktop / Claude Code.
 * Chỉ dùng thư mục tạm + mạng 127.0.0.1 — KHÔNG đụng claude_desktop_config.json thật.
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { CONTROL_FILE, type ControlHandlers, type SourceScan } from '../src/shared/control'
import type { JobState, NewsParams, TemplateJob } from '../src/shared/templates/job'
import { startControlServer, type ControlServer } from '../src/main/control/server'
import {
  buildServerEntry,
  claudeCodeCommand,
  claudeDesktopConfigPath,
  installClaudeDesktop,
  isClaudeDesktopInstalled,
  uninstallClaudeDesktop,
} from '../src/main/control/install'
import { createBridge, parseArgs, type SpawnLike } from '../src/mcp/bridge'
import { toolList, TOOLS } from '../src/mcp/tools'

const ROOT = resolve(__dirname, '..')
const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const JPEG_FAKE = Buffer.from('fake-contact-sheet-jpeg').toString('base64')

const temps: string[] = []
function tmp(prefix = 'nsv-mcp-'): string {
  const d = mkdtempSync(join(tmpdir(), prefix))
  temps.push(d)
  return d
}
afterAll(() => temps.forEach((d) => rmSync(d, { recursive: true, force: true })))

const NEWS_JOB = (folder: string) => ({
  sourceFolders: [folder],
  count: 3,
  template: { id: 'news', params: { hook: { text: 'Nóng: cháy lớn ở chợ Bến Thành sáng nay' }, body: { form: 'music' }, durationSec: 30 } },
})

/** handler giả: ghi lại lệnh nhận được, job xong ngay với 2 MP4 + ảnh xem trước */
function fakeHandlers(dir: string) {
  const calls: { method: string; params: unknown }[] = []
  const preview = join(dir, 'preview-1.png')
  writeFileSync(preview, Buffer.from(PNG_1PX, 'base64'))
  let job: TemplateJob | null = null
  const state = (id: string): JobState => ({
    id,
    job: job!,
    status: 'done',
    progress: 1,
    stage: 'export',
    message: 'Xong',
    outDir: dir,
    createdAt: Date.now() - 5000,
    startedAt: Date.now() - 4000,
    finishedAt: Date.now(),
    variants: [
      { index: 0, status: 'done', videoFile: join(dir, 'Video 1.mp4'), projectFile: join(dir, 'Video 1.aies'), previewFile: preview, durationSec: 30, warnings: [] },
      { index: 1, status: 'done', videoFile: join(dir, 'Video 2.mp4'), previewFile: join(dir, 'khong-co.jpg'), warnings: ['ít footage'] },
    ],
  })
  const handlers: ControlHandlers = {
    async status(p) {
      calls.push({ method: 'status', params: p })
      return {
        app: 'CUKCUK',
        version: '0.6.0-test',
        claude: true,
        tts: { engine: 'fpt', voice: 'banmai', ok: true },
        music: { tracks: 3, byMood: { dramatic: 1, happy: 1, review: 0, daily: 0, news: 1, calm: 0, epic: 0 }, online: false },
        jobs: { running: 0, queued: 0 },
        outDir: dir,
      }
    },
    async scanSource(p): Promise<SourceScan> {
      calls.push({ method: 'scanSource', params: p })
      return {
        folder: p.folder,
        files: [
          { name: 'a.mp4', kind: 'video', durationSec: 12.5, width: 1080, height: 1920 },
          { name: 'b.jpg', kind: 'image', width: 800, height: 600 },
        ],
        totals: { video: 1, image: 1, audio: 0, durationSec: 12.5 },
        ...(p.sheet ? { sheet: { mime: 'image/jpeg' as const, base64: JPEG_FAKE, legend: ['1: a.mp4 @0s', '2: b.jpg'] } } : {}),
        warnings: [],
      }
    },
    async listVoices(p) {
      calls.push({ method: 'listVoices', params: p })
      return [{ engine: 'fpt', id: 'banmai', name: 'Ban Mai', region: 'bac', gender: 'nữ', source: 'FPT.AI' }]
    },
    async listMusic(p) {
      calls.push({ method: 'listMusic', params: p })
      return []
    },
    async createVideos(p) {
      calls.push({ method: 'createVideos', params: p })
      job = p
      return { jobId: 'job-1', estimateSec: 90, outDir: dir, warnings: [] }
    },
    async jobStatus(p) {
      calls.push({ method: 'jobStatus', params: p })
      if (p.jobId !== 'job-1') throw new Error(`Không thấy job ${p.jobId}`)
      return state(p.jobId)
    },
    async cancelJob(p) {
      calls.push({ method: 'cancelJob', params: p })
      return { ok: true }
    },
    async listJobs(p) {
      calls.push({ method: 'listJobs', params: p })
      return job ? [state('job-1')] : []
    },
    async openProject(p) {
      calls.push({ method: 'openProject', params: p })
      return { ok: true }
    },
  }
  return { handlers, calls }
}

interface RawRes {
  status: number
  body: any
}
/** HTTP thô (đặt được Host / Origin tuỳ ý) */
function raw(port: number, o: { method?: string; path?: string; headers?: Record<string, string>; body?: string | Buffer; chunks?: Buffer[] } = {}): Promise<RawRes> {
  return new Promise((resolveRes, reject) => {
    const req = request({ host: '127.0.0.1', port, method: o.method ?? 'POST', path: o.path ?? '/rpc', headers: { 'content-type': 'application/json', ...o.headers } }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => {
        const t = Buffer.concat(chunks).toString('utf8')
        let body: unknown = t
        try {
          body = JSON.parse(t)
        } catch {
          /* giữ chuỗi */
        }
        resolveRes({ status: res.statusCode ?? 0, body })
      })
    })
    req.on('error', reject)
    if (o.chunks) {
      for (const c of o.chunks) req.write(c)
      req.end()
    } else req.end(o.body)
  })
}

const rpcBody = (method: string, params?: unknown): string => JSON.stringify({ method, params })

describe('máy chủ điều khiển (127.0.0.1 + token)', () => {
  let dir: string
  let server: ControlServer
  let fake: ReturnType<typeof fakeHandlers>
  let auth: Record<string, string>

  beforeAll(async () => {
    dir = tmp()
    fake = fakeHandlers(dir)
    fake.handlers.listMusic = async () => {
      throw new Error('Kho nhạc đang bận')
    }
    server = await startControlServer({ dir, handlers: fake.handlers, version: '0.6.0-test' })
    auth = { authorization: `Bearer ${server.token}` }
  })
  afterAll(() => server.close())

  it('ghi control.json quyền 0600, token 32 byte hex', () => {
    const file = join(dir, CONTROL_FILE)
    const info = JSON.parse(readFileSync(file, 'utf8'))
    expect(info).toMatchObject({ port: server.port, token: server.token, pid: process.pid, version: '0.6.0-test' })
    expect(typeof info.startedAt).toBe('number')
    expect(server.token).toMatch(/^[0-9a-f]{64}$/)
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([])
  })

  it('GET /health không cần token', async () => {
    expect(await raw(server.port, { method: 'GET', path: '/health' })).toEqual({ status: 200, body: { ok: true, version: '0.6.0-test' } })
  })

  it('thiếu / sai token → 401', async () => {
    expect((await raw(server.port, { body: rpcBody('status') })).status).toBe(401)
    expect((await raw(server.port, { body: rpcBody('status'), headers: { authorization: `Bearer ${'0'.repeat(64)}` } })).status).toBe(401)
    expect((await raw(server.port, { body: rpcBody('status'), headers: { authorization: server.token } })).status).toBe(401)
  })

  it('có Origin (trình duyệt) → 403, kể cả đúng token', async () => {
    const r = await raw(server.port, { body: rpcBody('status'), headers: { ...auth, origin: 'http://evil.example' } })
    expect(r.status).toBe(403)
    expect((await raw(server.port, { method: 'GET', path: '/health', headers: { origin: 'null' } })).status).toBe(403)
  })

  it('Host lạ (DNS rebinding) → 403; localhost:<port> được nhận', async () => {
    expect((await raw(server.port, { body: rpcBody('status'), headers: { ...auth, host: `evil.example:${server.port}` } })).status).toBe(403)
    expect((await raw(server.port, { body: rpcBody('status'), headers: { ...auth, host: `127.0.0.1:${server.port + 1}` } })).status).toBe(403)
    const ok = await raw(server.port, { body: rpcBody('status'), headers: { ...auth, host: `localhost:${server.port}` } })
    expect(ok.status).toBe(200)
    expect(ok.body.result.app).toBe('CUKCUK')
  })

  it('body > 1 MB → 413 (có Content-Length lẫn chunked)', async () => {
    const big = JSON.stringify({ method: 'status', params: { pad: 'x'.repeat(1_100_000) } })
    expect((await raw(server.port, { body: big, headers: auth })).status).toBe(413)
    const chunk = Buffer.alloc(256 * 1024, 0x20)
    expect((await raw(server.port, { chunks: [chunk, chunk, chunk, chunk, chunk], headers: { ...auth, 'transfer-encoding': 'chunked' } })).status).toBe(413)
  })

  it('lệnh lạ → 404; JSON hỏng → 400', async () => {
    const r = await raw(server.port, { body: rpcBody('deleteEverything'), headers: auth })
    expect(r.status).toBe(404)
    expect(r.body.error).toContain('deleteEverything')
    expect((await raw(server.port, { body: rpcBody('__proto__'), headers: auth })).status).toBe(404)
    expect((await raw(server.port, { body: '{oops', headers: auth })).status).toBe(400)
  })

  it('tham số sai → 400 với thông báo tiếng Việt kèm đường dẫn trường', async () => {
    const r = await raw(server.port, { body: rpcBody('jobStatus', { waitSec: 99 }), headers: auth })
    expect(r.status).toBe(400)
    expect(r.body.error).toContain('jobStatus')
    expect(r.body.error).toContain('• jobId:')
    expect(r.body.error).toContain('• waitSec:')
    expect(r.body.error).toMatch(/Quá lớn|không hợp lệ/)

    const job = NEWS_JOB(dir)
    delete (job.template.params as { durationSec?: number }).durationSec
    const r2 = await raw(server.port, { body: rpcBody('createVideos', job), headers: auth })
    expect(r2.status).toBe(400)
    expect(r2.body.error).toContain('template.params.durationSec')
    expect(r2.body.error).toContain('cần tổng thời lượng')
  })

  it('createVideos → jobStatus (mặc định waitSec 0) → listMusic lỗi 500', async () => {
    const c = await raw(server.port, { body: rpcBody('createVideos', NEWS_JOB(dir)), headers: auth })
    expect(c.status).toBe(200)
    expect(c.body.result).toEqual({ jobId: 'job-1', estimateSec: 90, outDir: dir, warnings: [] })
    const created = fake.calls.find((x) => x.method === 'createVideos')!.params as TemplateJob
    expect(created.aspect).toBe('9:16')
    expect(created.export.on).toBe(true)
    expect(created.template.params.mood).toBe('auto')

    const s = await raw(server.port, { body: rpcBody('jobStatus', { jobId: 'job-1' }), headers: auth })
    expect(s.status).toBe(200)
    expect(s.body.result.status).toBe('done')
    expect(fake.calls.filter((x) => x.method === 'jobStatus').at(-1)!.params).toEqual({ jobId: 'job-1', waitSec: 0 })

    const m = await raw(server.port, { body: rpcBody('listMusic', {}), headers: auth })
    expect(m).toEqual({ status: 500, body: { error: 'Kho nhạc đang bận' } })
  })
})

describe('đóng máy chủ', () => {
  it('close() xoá control.json của mình; không xoá nếu app khác đã ghi đè', async () => {
    const dir = tmp()
    const { handlers } = fakeHandlers(dir)
    const a = await startControlServer({ dir, handlers, version: 't' })
    const file = join(dir, CONTROL_FILE)
    expect(existsSync(file)).toBe(true)
    await a.close()
    expect(existsSync(file)).toBe(false)
    await expect(raw(a.port, { method: 'GET', path: '/health' })).rejects.toThrow()

    const b = await startControlServer({ dir, handlers, version: 't' })
    const other = { port: 1, token: 'f'.repeat(64), pid: process.pid, version: 'x', startedAt: 0 }
    writeFileSync(file, JSON.stringify(other))
    await b.close()
    expect(JSON.parse(readFileSync(file, 'utf8')).token).toBe(other.token)
  })
})

// ───────── cầu MCP ─────────

type Rpc = { jsonrpc: '2.0'; id: number | string | null; result?: any; error?: { code: number; message: string } }

function client(bridge: { handle(line: string): Promise<string | null> }) {
  let n = 0
  return {
    async req(method: string, params?: unknown): Promise<Rpc> {
      const out = await bridge.handle(JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }))
      expect(out).not.toBeNull()
      expect(out!.includes('\n')).toBe(false)
      return JSON.parse(out!) as Rpc
    },
    async call(name: string, args?: unknown): Promise<{ content: any[]; isError?: boolean }> {
      const r = await this.req('tools/call', { name, arguments: args })
      expect(r.error).toBeUndefined()
      return r.result
    },
  }
}

describe('cầu MCP — giao thức + công cụ với app đang chạy', () => {
  let dir: string
  let server: ControlServer
  let fake: ReturnType<typeof fakeHandlers>
  const logs: string[] = []
  let c: ReturnType<typeof client>
  let bridge: ReturnType<typeof createBridge>

  beforeAll(async () => {
    dir = tmp()
    fake = fakeHandlers(dir)
    server = await startControlServer({ dir, handlers: fake.handlers, version: '0.6.0-test' })
    bridge = createBridge({ userDataDir: dir, version: '9.9.9', log: (m) => logs.push(m), spawnImpl: () => expect.fail('không được mở app khi app đang chạy') })
    c = client(bridge)
  })
  afterAll(() => server.close())

  it('initialize: echo phiên bản giao thức được hỗ trợ, không thì bản mới nhất', async () => {
    const r = await c.req('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'claude-ai', version: '1' } })
    expect(r.result.protocolVersion).toBe('2025-03-26')
    expect(r.result.capabilities).toEqual({ tools: { listChanged: false } })
    expect(r.result.serverInfo).toMatchObject({ name: 'nsv-edit', version: '9.9.9' })
    expect(r.result.instructions).toContain('nsv_scan_source')
    expect(r.result.instructions).toContain('nsv_job_status')
    expect((await c.req('initialize', { protocolVersion: '2099-01-01' })).result.protocolVersion).toBe('2025-06-18')
    expect((await c.req('initialize', { protocolVersion: '2024-11-05' })).result.protocolVersion).toBe('2024-11-05')
  })

  it('notification không trả lời; ping; method lạ -32601; JSON hỏng -32700', async () => {
    expect(await bridge.handle(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }))).toBeNull()
    expect(await bridge.handle('   ')).toBeNull()
    expect((await c.req('ping')).result).toEqual({})
    const u = await c.req('resources/list')
    expect(u.error?.code).toBe(-32601)
    const bad = JSON.parse((await bridge.handle('{"jsonrpc":"2.0","id":1,'))!)
    expect(bad).toMatchObject({ jsonrpc: '2.0', id: null, error: { code: -32700 } })
  })

  it('tools/list: 9 công cụ, inputSchema là JSON Schema object thuần, mô tả tiếng Việt ≤ 1200 ký tự', async () => {
    const r = await c.req('tools/list')
    const tools = r.result.tools as { name: string; description: string; inputSchema: any; annotations: any }[]
    expect(tools.map((t) => t.name).sort()).toEqual(
      ['nsv_cancel_job', 'nsv_create_videos', 'nsv_job_status', 'nsv_list_jobs', 'nsv_list_music', 'nsv_list_voices', 'nsv_open_project', 'nsv_scan_source', 'nsv_status'].sort(),
    )
    for (const t of tools) {
      expect(t.inputSchema.type, t.name).toBe('object')
      expect(t.inputSchema.$schema, t.name).toBeUndefined()
      expect(typeof t.inputSchema.properties, t.name).toBe('object')
      expect(JSON.parse(JSON.stringify(t.inputSchema))).toEqual(t.inputSchema)
      expect(t.description.length, t.name).toBeLessThanOrEqual(1200)
      expect(t.description.length, t.name).toBeGreaterThan(60)
      expect(typeof t.annotations.readOnlyHint, t.name).toBe('boolean')
    }
    const create = tools.find((t) => t.name === 'nsv_create_videos')!
    expect(create.inputSchema.required).toEqual(expect.arrayContaining(['sourceFolders', 'template']))
    expect(create.inputSchema.properties.origin).toBeUndefined()
    expect(create.inputSchema.properties.count.description).toContain('KHÁC NHAU')
    const news = create.inputSchema.properties.template.oneOf[0]
    expect(news.properties.params.properties.hook.properties.text.description).toContain('giọng AI')
    // (0.17) dạng nhạc và chữ, cắt livestream, tiếng động, nhãn dán, ảnh bìa: Claude phải biết là có
    expect(create.inputSchema.properties.template.oneOf[1].properties.params.properties.form.description).toContain('livestream')
    for (const k of ['sfx', 'stickers', 'cover']) expect(create.inputSchema.properties[k].description, k).toBeTruthy()
    expect(create.inputSchema.properties.seed.maximum).toBeUndefined()
    expect(tools.find((t) => t.name === 'nsv_job_status')!.inputSchema.required).toEqual(['jobId'])
    expect(tools.find((t) => t.name === 'nsv_status')!.annotations.readOnlyHint).toBe(true)
    expect(create.annotations.readOnlyHint).toBe(false)
    expect(toolList()).toBe(toolList())
    expect(TOOLS).toHaveLength(9)
  })

  it('nsv_status → tóm tắt + JSON', async () => {
    const r = await c.call('nsv_status', {})
    expect(r.isError).toBeUndefined()
    expect(r.content[0].type).toBe('text')
    expect(r.content[0].text).toContain('CUKCUK 0.6.0-test')
    expect(r.content[0].text).toContain('sẵn sàng')
  })

  it('nsv_scan_source → JSON (không kèm base64) + khối ảnh contact sheet', async () => {
    const r = await c.call('nsv_scan_source', { folder: '/Users/a/Footage' })
    expect(r.isError).toBeUndefined()
    expect(r.content).toHaveLength(2)
    expect(r.content[0].text).toContain('1 video')
    expect(r.content[0].text).toContain('1: a.mp4 @0s')
    expect(r.content[0].text).not.toContain(JPEG_FAKE)
    expect(r.content[1]).toEqual({ type: 'image', data: JPEG_FAKE, mimeType: 'image/jpeg' })
    expect(fake.calls.at(-1)).toEqual({ method: 'scanSource', params: { folder: '/Users/a/Footage', sheet: true, withSpeech: false } })

    const noSheet = await c.call('nsv_scan_source', { folder: '/x', sheet: false })
    expect(noSheet.content.map((b) => b.type)).toEqual(['text'])
  })

  it('nsv_list_voices kèm hookVoice dán thẳng vào hook.voice', async () => {
    const r = await c.call('nsv_list_voices', { region: 'bac' })
    expect(r.content[0].text).toContain('"hookVoice"')
    expect(r.content[0].text).toContain('"type": "fpt"')
  })

  it('nsv_create_videos → nsv_job_status: origin = mcp, liệt kê MP4 + ảnh xem trước có thật', async () => {
    const r = await c.call('nsv_create_videos', { ...NEWS_JOB('/Users/a/Footage'), origin: 'ui' })
    expect(r.isError).toBeUndefined()
    expect(r.content[0].text).toContain('job-1')
    expect(r.content[0].text).toContain('nsv_job_status')
    const sent = fake.calls.filter((x) => x.method === 'createVideos').at(-1)!.params as TemplateJob
    expect(sent.origin).toBe('mcp')
    expect(sent.count).toBe(3)
    expect((sent.template.params as NewsParams).hook.emotion).toBe('auto')

    const s = await c.call('nsv_job_status', { jobId: 'job-1', waitSec: 45 })
    expect(s.isError).toBeUndefined()
    expect(s.content[0].text).toContain('ĐÃ XONG')
    expect(s.content[0].text).toContain(join(dir, 'Video 1.mp4'))
    expect(s.content[0].text).toContain(join(dir, 'Video 2.mp4'))
    // variant 2 trỏ tới ảnh không tồn tại → chỉ 1 ảnh
    expect(s.content.slice(1)).toEqual([{ type: 'image', data: PNG_1PX, mimeType: 'image/png' }])
    expect(fake.calls.filter((x) => x.method === 'jobStatus').at(-1)!.params).toEqual({ jobId: 'job-1', waitSec: 45 })

    const jobs = await c.call('nsv_list_jobs', {})
    expect(jobs.content[0].text).toContain('job-1')
    expect(fake.calls.at(-1)).toEqual({ method: 'listJobs', params: { limit: 10 } })
  })

  it('đối số sai / lỗi app → isError (không phải lỗi JSON-RPC); công cụ lạ → -32602', async () => {
    const bad = await c.call('nsv_create_videos', { sourceFolders: [], template: { id: 'news', params: {} } })
    expect(bad.isError).toBe(true)
    expect(bad.content[0].text).toContain('sourceFolders')
    expect(bad.content[0].text).toContain('template.params.hook')

    const miss = await c.call('nsv_job_status', { jobId: 'nope' })
    expect(miss).toEqual({ content: [{ type: 'text', text: 'Không thấy job nope' }], isError: true })

    const u = await c.req('tools/call', { name: 'nsv_format_disk', arguments: {} })
    expect(u.error?.code).toBe(-32602)
  })
})

describe('cầu MCP — app chưa chạy / tự mở / token đổi', () => {
  const prevRunAsNode = process.env.ELECTRON_RUN_AS_NODE
  const servers: ControlServer[] = []
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => s.close()))
    if (prevRunAsNode === undefined) delete process.env.ELECTRON_RUN_AS_NODE
    else process.env.ELECTRON_RUN_AS_NODE = prevRunAsNode
  })

  it('không có control.json, không có --app → lỗi rõ ràng «Hãy mở CUKCUK…»', async () => {
    const c = client(createBridge({ userDataDir: tmp(), log: () => undefined }))
    const r = await c.call('nsv_status', {})
    expect(r.isError).toBe(true)
    expect(r.content[0].text).toMatch(/^Hãy mở CUKCUK/)
  })

  it('tự mở app nền (--background, detached, không truyền ELECTRON_RUN_AS_NODE) rồi chờ control.json + /health', async () => {
    process.env.ELECTRON_RUN_AS_NODE = '1'
    const dir = tmp()
    const { handlers } = fakeHandlers(dir)
    const spawned: { cmd: string; args: string[]; opts: any }[] = []
    let unref = 0
    const spawnImpl: SpawnLike = (cmd, args, opts) => {
      spawned.push({ cmd, args, opts })
      // "app" khởi động sau 300 ms
      setTimeout(() => void startControlServer({ dir, handlers, version: 'launched' }).then((s) => servers.push(s)), 300)
      return { unref: () => void unref++, on: () => undefined }
    }
    const c = client(createBridge({ userDataDir: dir, appPath: '/Applications/NSV Edit.app/Contents/MacOS/NSV Edit', spawnImpl, log: () => undefined }))
    // hai lệnh song song chỉ mở app một lần
    const [a, b] = await Promise.all([c.call('nsv_status', {}), c.call('nsv_list_voices', {})])
    expect(a.isError).toBeUndefined()
    expect(b.isError).toBeUndefined()
    expect(spawned).toHaveLength(1)
    expect(spawned[0].cmd).toBe('/Applications/NSV Edit.app/Contents/MacOS/NSV Edit')
    expect(spawned[0].args).toEqual(['--background'])
    expect(spawned[0].opts).toMatchObject({ detached: true, stdio: 'ignore' })
    expect(spawned[0].opts.env.ELECTRON_RUN_AS_NODE).toBeUndefined()
    expect(unref).toBe(1)
  })

  it('control.json cũ (cổng đã đóng) → mở lại app', async () => {
    const dir = tmp()
    const { handlers } = fakeHandlers(dir)
    const old = await startControlServer({ dir, handlers, version: 'old' })
    const stale = readFileSync(join(dir, CONTROL_FILE), 'utf8')
    await old.close()
    writeFileSync(join(dir, CONTROL_FILE), stale)
    let spawns = 0
    const spawnImpl: SpawnLike = () => {
      spawns++
      void startControlServer({ dir, handlers, version: 'new' }).then((s) => servers.push(s))
      return { unref: () => undefined }
    }
    const r = await client(createBridge({ userDataDir: dir, appPath: '/x/CUKCUK', spawnImpl, log: () => undefined })).call('nsv_status', {})
    expect(r.isError).toBeUndefined()
    expect(spawns).toBe(1)
  })

  it('mở app không lên kịp / lỗi spawn → isError dễ hiểu', async () => {
    const quiet = createBridge({ userDataDir: tmp(), appPath: '/x/CUKCUK', spawnImpl: () => ({ unref: () => undefined }), launchTimeoutMs: 500, log: () => undefined })
    const r = await client(quiet).call('nsv_status', {})
    expect(r.isError).toBe(true)
    expect(r.content[0].text).toContain('chưa sẵn sàng')

    const broken: SpawnLike = () => ({
      unref: () => undefined,
      on: (_ev, cb) => setTimeout(() => cb(Object.assign(new Error('spawn /x/CUKCUK ENOENT'), { code: 'ENOENT' })), 10),
    })
    const r2 = await client(createBridge({ userDataDir: tmp(), appPath: '/x/CUKCUK', spawnImpl: broken, log: () => undefined })).call('nsv_status', {})
    expect(r2.isError).toBe(true)
    expect(r2.content[0].text).toContain('Không mở được CUKCUK')
    expect(r2.content[0].text).toContain('ENOENT')
  })

  it('401 → đọc lại control.json một lần (app vừa khởi động lại)', async () => {
    const dir = tmp()
    const { handlers } = fakeHandlers(dir)
    const s = await startControlServer({ dir, handlers, version: 't' })
    servers.push(s)
    const file = join(dir, CONTROL_FILE)
    const real = readFileSync(file, 'utf8')
    writeFileSync(file, JSON.stringify({ ...JSON.parse(real), token: 'a'.repeat(64) }))
    let unauthorized = 0
    const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
      const res = await fetch(url, init)
      if (res.status === 401) {
        unauthorized++
        writeFileSync(file, real) // app mới đã ghi token mới
      }
      return res
    }
    const r = await client(createBridge({ userDataDir: dir, fetchImpl, log: () => undefined })).call('nsv_status', {})
    expect(r.isError).toBeUndefined()
    expect(unauthorized).toBe(1)

    // token vẫn sai sau khi đọc lại → báo lỗi, không lặp vô hạn
    writeFileSync(file, JSON.stringify({ ...JSON.parse(real), token: 'b'.repeat(64) }))
    const r2 = await client(createBridge({ userDataDir: dir, log: () => undefined })).call('nsv_status', {})
    expect(r2.isError).toBe(true)
    expect(r2.content[0].text).toContain('token')
  })

  it('notifications/cancelled huỷ lệnh đang chờ (long-poll) — không trả lời lệnh đã huỷ', async () => {
    const dir = tmp()
    const { handlers } = fakeHandlers(dir)
    let release = (): void => undefined
    handlers.jobStatus = () => new Promise((_, reject) => (release = () => reject(new Error('hết'))))
    const s = await startControlServer({ dir, handlers, version: 't' })
    servers.push(s)
    const bridge = createBridge({ userDataDir: dir, log: () => undefined })
    const pending = bridge.handle(JSON.stringify({ jsonrpc: '2.0', id: 'poll-1', method: 'tools/call', params: { name: 'nsv_job_status', arguments: { jobId: 'job-1', waitSec: 50 } } }))
    await new Promise((r) => setTimeout(r, 200))
    expect(await bridge.handle(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'poll-1', reason: 'user' } }))).toBeNull()
    expect(await pending).toBeNull()
    release()
  })

  it('parseArgs: cờ dòng lệnh và biến môi trường', () => {
    expect(parseArgs(['--user-data-dir', '/a b/c', '--app', '/x/CUKCUK'], {})).toEqual({ userDataDir: '/a b/c', appPath: '/x/CUKCUK' })
    expect(parseArgs(['--user-data-dir=/d'], {})).toEqual({ userDataDir: '/d', appPath: undefined })
    expect(parseArgs([], { NSV_USER_DATA: '/env' })).toEqual({ userDataDir: '/env', appPath: undefined })
  })
})

describe('cầu MCP — chạy thật qua stdio (tiến trình con)', () => {
  it('initialize → tools/list → tools/call; stdout chỉ có dòng JSON-RPC', async () => {
    const dir = tmp()
    const { handlers } = fakeHandlers(dir)
    const server = await startControlServer({ dir, handlers, version: '0.6.0-e2e' })
    const env = { ...process.env }
    delete env.NSV_USER_DATA
    // node + CLI của tsx (= node_modules/.bin/tsx, nhưng chạy được cả trên Windows)
    const tsxCli = join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs')
    const child = spawn(process.execPath, [tsxCli, join(ROOT, 'src', 'mcp', 'bridge.ts'), '--user-data-dir', dir], { cwd: ROOT, env, stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()))
    try {
      const responses = await new Promise<Rpc[]>((resolveAll, reject) => {
        const timer = setTimeout(() => reject(new Error(`hết giờ — stdout: ${stdout} — stderr: ${stderr}`)), 60_000)
        child.on('exit', (code) => reject(new Error(`bridge thoát sớm (${code}) — stderr: ${stderr}`)))
        child.stdout.on('data', (d: Buffer) => {
          stdout += d.toString()
          const lines = stdout.split('\n').filter(Boolean)
          if (lines.length >= 4 && stdout.endsWith('\n')) {
            clearTimeout(timer)
            resolveAll(lines.map((l) => JSON.parse(l) as Rpc))
          }
        })
        const send = (m: unknown): boolean => child.stdin.write(`${JSON.stringify(m)}\n`)
        send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } } })
        send({ jsonrpc: '2.0', method: 'notifications/initialized' })
        send({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
        send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'nsv_status', arguments: {} } })
        child.stdin.write('không phải json\n')
      })
      for (const r of responses) expect(r.jsonrpc).toBe('2.0')
      const byId = new Map(responses.map((r) => [r.id, r]))
      expect(byId.get(1)!.result.serverInfo.name).toBe('nsv-edit')
      expect(byId.get(2)!.result.tools).toHaveLength(9)
      expect(byId.get(3)!.result.content[0].text).toContain('0.6.0-test')
      expect(byId.get(null)!.error!.code).toBe(-32700)
      expect(stderr).toContain('[nsv-mcp]')
    } finally {
      child.kill()
      await server.close()
    }
  }, 90_000)
})

// ───────── bộ cài ─────────

describe('cài vào Claude Desktop / Claude Code (file tạm)', () => {
  const entry = buildServerEntry({
    execPath: '/Applications/NSV Edit.app/Contents/MacOS/NSV Edit',
    bridgePath: "/Applications/NSV Edit.app/Contents/Resources/app.asar.unpacked/out/mcp/nsv-mcp.cjs",
    userDataDir: "/Users/an/Library/Application Support/AI Edit Studio",
    appPath: '/Applications/NSV Edit.app/Contents/MacOS/NSV Edit',
  })
  const baks = (dir: string): string[] => readdirSync(dir).filter((f) => f.includes('.bak-'))

  it('đường dẫn cấu hình theo hệ điều hành', () => {
    expect(claudeDesktopConfigPath('darwin', {}, '/Users/an')).toBe('/Users/an/Library/Application Support/Claude/claude_desktop_config.json')
    expect(claudeDesktopConfigPath('win32', { APPDATA: 'C:\\Users\\an\\AppData\\Roaming' }, 'C:\\Users\\an')).toBe('C:\\Users\\an\\AppData\\Roaming\\Claude\\claude_desktop_config.json')
    expect(claudeDesktopConfigPath('linux', {}, '/home/an')).toBe('/home/an/.config/Claude/claude_desktop_config.json')
  })

  it('buildServerEntry chạy cầu bằng chính app ở chế độ node', () => {
    expect(entry.command).toBe('/Applications/NSV Edit.app/Contents/MacOS/NSV Edit')
    expect(entry.args).toEqual([
      '/Applications/NSV Edit.app/Contents/Resources/app.asar.unpacked/out/mcp/nsv-mcp.cjs',
      '--user-data-dir',
      '/Users/an/Library/Application Support/AI Edit Studio',
      '--app',
      '/Applications/NSV Edit.app/Contents/MacOS/NSV Edit',
    ])
    expect(entry.env).toEqual({ ELECTRON_RUN_AS_NODE: '1' })
    expect(buildServerEntry({ execPath: 'e', bridgePath: 'b', userDataDir: 'u' }).args).toEqual(['b', '--user-data-dir', 'u'])
  })

  it('chưa có file → tạo mới chỉ với mcpServers.nsv-edit', async () => {
    const dir = tmp()
    const file = join(dir, 'Claude', 'claude_desktop_config.json')
    const r = await installClaudeDesktop(entry, file)
    expect(r).toEqual({ ok: true, configPath: file, replaced: false })
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ mcpServers: { 'nsv-edit': entry } })
    expect(await isClaudeDesktopInstalled(file)).toBe(true)
  })

  it('giữ nguyên khoá / server khác, sao lưu trước khi sửa, cài lại → replaced', async () => {
    const dir = tmp()
    const file = join(dir, 'claude_desktop_config.json')
    const original = { globalShortcut: 'Cmd+Space', mcpServers: { filesystem: { command: 'npx', args: ['-y', 'x'] }, 'nsv-old': { command: 'a' } }, other: [1, 2] }
    const originalText = JSON.stringify(original, null, 4)
    writeFileSync(file, originalText)
    expect(await isClaudeDesktopInstalled(file)).toBe(false)

    const r = await installClaudeDesktop(entry, file)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.replaced).toBe(false)
    expect(r.backup).toMatch(/claude_desktop_config\.json\.bak-\d{8}-\d{6}$/)
    expect(readFileSync(r.backup!, 'utf8')).toBe(originalText)
    const text = readFileSync(file, 'utf8')
    expect(text).toBe(`${JSON.stringify(JSON.parse(text), null, 2)}\n`)
    const cfg = JSON.parse(text)
    expect(cfg).toEqual({ ...original, mcpServers: { ...original.mcpServers, 'nsv-edit': entry } })

    const r2 = await installClaudeDesktop(entry, file)
    expect(r2).toMatchObject({ ok: true, replaced: true })
    if (!r2.ok) return
    expect(r2.backup).not.toBe(r.backup)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(cfg)
    expect(baks(dir)).toHaveLength(2)
    expect(readFileSync(r.backup!, 'utf8')).toBe(originalText) // bản sao lưu đầu không bị ghi đè

    const u = await uninstallClaudeDesktop(file)
    expect(u).toMatchObject({ ok: true, removed: true })
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(original)
    expect(await isClaudeDesktopInstalled(file)).toBe(false)
    expect(await uninstallClaudeDesktop(file)).toEqual({ ok: true, configPath: file, removed: false })
  })

  it('JSON hỏng → ok:false, KHÔNG ghi gì (kể cả sao lưu)', async () => {
    const dir = tmp()
    const file = join(dir, 'claude_desktop_config.json')
    const broken = '{ "mcpServers": { "x": { "command": "a", } '
    writeFileSync(file, broken)
    const r = await installClaudeDesktop(entry, file)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toContain('không phải JSON hợp lệ')
    expect(readFileSync(file, 'utf8')).toBe(broken)
    expect(readdirSync(dir)).toEqual(['claude_desktop_config.json'])
    expect((await uninstallClaudeDesktop(file)).ok).toBe(false)
    expect(await isClaudeDesktopInstalled(file)).toBe(false)

    writeFileSync(file, '[1,2]')
    expect((await installClaudeDesktop(entry, file)).ok).toBe(false)
    writeFileSync(file, '{"mcpServers": "oops"}')
    expect((await installClaudeDesktop(entry, file)).ok).toBe(false)
    expect(readdirSync(dir)).toEqual(['claude_desktop_config.json'])
  })

  it('claudeCodeCommand: trích dẫn POSIX đúng (đường dẫn có dấu cách, dấu nháy)', () => {
    const cmd = claudeCodeCommand(entry)
    expect(cmd.startsWith('claude mcp add nsv-edit --scope user -e ELECTRON_RUN_AS_NODE=1 -- ')).toBe(true)
    expect(cmd).toContain("'/Applications/NSV Edit.app/Contents/MacOS/NSV Edit'")

    const tricky = buildServerEntry({ execPath: "/Apps/Bob's NSV $HOME `x`/CUKCUK", bridgePath: '/b/nsv-mcp.cjs', userDataDir: '/u/AI Edit Studio', appPath: 'C:\\Program Files\\NSV' })
    const tc = claudeCodeCommand(tricky)
    if (process.platform === 'win32') return
    // chạy qua sh thật: thay `claude` bằng printf để xem từng đối số shell nhận được
    const out = spawnSync('/bin/sh', ['-c', tc.replace(/^claude /, "printf '%s\\n' ")], { encoding: 'utf8' })
    expect(out.status).toBe(0)
    expect(out.stdout.split('\n').slice(0, -1)).toEqual([
      'mcp',
      'add',
      'nsv-edit',
      '--scope',
      'user',
      '-e',
      'ELECTRON_RUN_AS_NODE=1',
      '--',
      tricky.command,
      ...tricky.args,
    ])
  })
})
