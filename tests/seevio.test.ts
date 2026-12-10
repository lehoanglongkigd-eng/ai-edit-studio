/**
 * 0.9 — Seedance qua Seevio (seevio.ai): API riêng, khoá `sk_live_…`, tính theo credit.
 * Không gọi mạng: fetch giả.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppSettingsSchema, DEFAULT_SETTINGS, type AppSettings, type SecretName } from '@shared/schema/settings'
import { looksLikeSeevioKey, seedanceVia, seevioModelId, seevioUsd } from '@shared/seedance'
import { fillMissing } from '../src/main/ai/fill-missing'
import { checkAiHealth, type HealthDeps } from '../src/main/ai/health'
import { SeedanceError } from '../src/main/ai/providers/seedance'
import { checkSeevioKey, seevioBody, seevioError, seevioFailed, seevioFootage } from '../src/main/ai/providers/seevio'
import type { FootageRequest } from '../src/main/ai/providers/types'

const API = 'https://api.seevio.ai'
const FLASH = 'dreamina-seedance-2-5-flash-261115'
const KEY = 'sk_live_test123'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nsv-seevio-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function req(over: Partial<FootageRequest> = {}): FootageRequest {
  return {
    prompt: 'Nồi cơm điện đang nấu, hơi nước bốc lên',
    promptEn: 'Rice cooker steaming on a kitchen counter, soft morning light, slow push in',
    keywords: [],
    kind: 'video',
    width: 1080,
    height: 1920,
    aspect: '9:16',
    durationSec: 4.3,
    outDir: dir,
    variant: 0,
    stylePrompt: 'cozy kitchen',
    ...over,
  }
}

interface Call {
  method: string
  url: string
  auth: string | null
  body: Record<string, unknown> | null
}

/** Seevio giả: tạo task → lần lượt trả trạng thái; link video ở CDN khác */
function fakeSeevio(o: { statuses?: Array<Record<string, unknown> | Response>; create?: Response } = {}) {
  const calls: Call[] = []
  const statuses = [
    ...(o.statuses ?? [
      { status: 'queued', billing_status: 'reserved', credits: 75 },
      { status: 'generating', billing_status: 'reserved', credits: 75 },
      { status: 'completed', billing_status: 'charged', credits: 75, data: { results: ['https://cdn.seevio.ai/api/videos/x.mp4'] } },
    ]),
  ]
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    const headers = (init.headers ?? {}) as Record<string, string>
    const body = typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null
    calls.push({ method: init.method ?? 'GET', url, auth: headers.Authorization ?? null, body })
    if (url.startsWith('https://cdn.seevio.ai/')) return new Response(Buffer.from('MP4DATA'), { status: 200 })
    if (init.method === 'POST') return o.create ?? new Response(JSON.stringify({ taskId: 'tsk1', credits: 75 }), { status: 200 })
    const next = statuses.length > 1 ? statuses.shift()! : statuses[0]
    if (next instanceof Response) return next
    return new Response(JSON.stringify({ id: 'tsk1', model: 'seedance-2-5-flash', ...next }), { status: 200 })
  }) as unknown as typeof fetch
  return { calls, fetchImpl }
}

const noSleep = { sleep: async () => undefined }
const cfg = { model: FLASH, resolution: '720p' as const, maxPerRun: 2 }

describe('Seevio — nhận dạng và quy đổi', () => {
  it('khoá sk_live_ / sk_test_ là Seevio; UUID BytePlus thì không', () => {
    expect(looksLikeSeevioKey('sk_live_abc')).toBe(true)
    expect(looksLikeSeevioKey(' sk_test_abc')).toBe(true)
    expect(looksLikeSeevioKey('3f6c2a9e-1b2c-4d5e-8f90-1234567890ab')).toBe(false)
    expect(looksLikeSeevioKey(null)).toBe(false)
  })
  it('chọn đường gọi: người dùng chọn rõ thì theo đó, bỏ trống thì theo dạng khoá', () => {
    expect(seedanceVia({}, 'sk_live_x')).toBe('seevio')
    expect(seedanceVia({}, 'uuid-key')).toBe('byteplus')
    expect(seedanceVia({ via: 'byteplus' }, 'sk_live_x')).toBe('byteplus')
    expect(seedanceVia({ via: 'seevio' }, 'uuid-key')).toBe('seevio')
  })
  it('model BytePlus → mã model Seevio', () => {
    expect(seevioModelId(FLASH)).toBe('seedance-2-5-flash')
    expect(seevioModelId('dreamina-seedance-2-5-260628')).toBe('seedance-2-5')
    expect(seevioModelId('dreamina-seedance-2-0-fast-260128')).toBe('seedance-2-0-fast')
    expect(seevioModelId('dreamina-seedance-2-0-mini-260615')).toBe('seedance-2-0-mini')
    expect(seevioModelId('seedance-2-0')).toBe('seedance-2-0')
    expect(seevioModelId('la-hoac')).toBe('seedance-2-5-flash')
  })
  it('credit → USD chỉ khi có đơn giá', () => {
    expect(seevioUsd(75, 0.04)).toBe(3)
    expect(seevioUsd(75)).toBeUndefined()
    expect(seevioUsd(0, 0.04)).toBeUndefined()
  })
  it('cài đặt mới (via, usdPerCredit) hợp lệ; cài đặt cũ không có vẫn đọc được', () => {
    const s = structuredClone(DEFAULT_SETTINGS)
    s.providers.footage.seedance = { enabled: true, model: FLASH, resolution: '720p', maxPerRun: 1, via: 'seevio', usdPerCredit: 0.03 }
    expect(AppSettingsSchema.safeParse(s).success).toBe(true)
    s.providers.footage.seedance = { enabled: true, model: FLASH, resolution: '720p', maxPerRun: 1 }
    expect(AppSettingsSchema.safeParse(s).success).toBe(true)
  })
})

describe('Seevio — tham số gửi đi', () => {
  it('đúng khuôn Seevio: model + input { prompt, generation_type, duration, resolution, aspect_ratio, generate_audio:false }', () => {
    const b = seevioBody(cfg, req())
    expect(b.model).toBe('seedance-2-5-flash')
    const i = b.input as Record<string, unknown>
    expect(i).toMatchObject({ generation_type: 'text-to-video', duration: 5, resolution: '720p', aspect_ratio: '9:16', generate_audio: false, watermark: false, output_format: 'mp4' })
    expect(String(i.prompt)).toMatch(/Rice cooker/)
    expect(b).not.toHaveProperty('content')
    expect(seevioBody({ ...cfg, resolution: '1080p' }, req({ aspect: '16:9' })).input).toMatchObject({ resolution: '720p', aspect_ratio: '16:9' })
  })
})

describe('Seevio — tạo video', () => {
  it('tạo → hỏi trạng thái → tải về; khoá chỉ gửi tới api.seevio.ai, không gửi tới CDN', async () => {
    const f = fakeSeevio()
    const c = seevioFootage({ ...cfg, usdPerCredit: 0.02 }, KEY, { fetchImpl: f.fetchImpl, ...noSleep })
    expect(c.id).toBe('seedance:seevio-seedance-2-5-flash')
    expect(c.supports('video')).toBe(true)
    expect(c.supports('image')).toBe(false)
    const got = await c.generate(req())
    expect(got).not.toBeNull()
    expect(existsSync(got!.path)).toBe(true)
    expect(readFileSync(got!.path, 'utf8')).toBe('MP4DATA')
    expect(got!.provider).toMatch(/Seevio/)
    expect(got!.usage).toEqual({ credits: 75, usd: 1.5 })
    expect(f.calls[0]).toMatchObject({ method: 'POST', url: `${API}/v1/videos/generations`, auth: `Bearer ${KEY}` })
    expect(f.calls.filter((x) => x.url === `${API}/v1/tasks/tsk1`)).toHaveLength(3)
    const cdn = f.calls.find((x) => x.url.startsWith('https://cdn.seevio.ai/'))!
    expect(cdn.auth).toBeNull()
  })
  it('dựng lại cùng mô tả → dùng lại file, không gọi mạng, không tính vào giới hạn', async () => {
    const f = fakeSeevio()
    const c = seevioFootage(cfg, KEY, { fetchImpl: f.fetchImpl, ...noSleep })
    const a = await c.generate(req())
    const n = f.calls.length
    const b = await c.generate(req())
    expect(b?.path).toBe(a?.path)
    expect(b?.usage).toBeUndefined()
    expect(f.calls.length).toBe(n)
  })
  it('chạm giới hạn clip / lần dựng → trả null', async () => {
    const f = fakeSeevio()
    const c = seevioFootage({ ...cfg, maxPerRun: 1 }, KEY, { fetchImpl: f.fetchImpl, ...noSleep })
    expect(await c.generate(req())).not.toBeNull()
    expect(await c.generate(req({ prompt: 'cảnh khác hẳn', promptEn: 'a different shot' }))).toBeNull()
  })
  it('429 khi hỏi trạng thái → chờ Retry-After rồi hỏi tiếp', async () => {
    const waits: number[] = []
    const f = fakeSeevio({
      statuses: [
        new Response(JSON.stringify({ error: { code: 'rate_limited', message: 'Rate limit exceeded.' } }), { status: 429, headers: { 'retry-after': '5' } }),
        { status: 'completed', credits: 75, data: { results: ['https://cdn.seevio.ai/api/videos/y.mp4'] } },
      ],
    })
    const c = seevioFootage(cfg, KEY, { fetchImpl: f.fetchImpl, sleep: async (ms) => void waits.push(ms) })
    expect(await c.generate(req())).not.toBeNull()
    expect(waits).toContain(5000)
  })
  it('task thất bại → lỗi tiếng Việt, báo đã hoàn credit', async () => {
    const f = fakeSeevio({ statuses: [{ status: 'failed', billing_status: 'refunded', credits: 75, failed_reason: 'provider_failed' }] })
    const c = seevioFootage(cfg, KEY, { fetchImpl: f.fetchImpl, ...noSleep })
    await expect(c.generate(req())).rejects.toThrow(/thất bại.*hoàn credit/)
  })
  it('hết credit (402) → báo cần mua thêm, kèm số credit cần / còn', async () => {
    const f = fakeSeevio({ create: new Response(JSON.stringify({ error: { code: 'insufficient_credits', message: 'x', required: 75, available: 10 } }), { status: 402 }) })
    const c = seevioFootage(cfg, KEY, { fetchImpl: f.fetchImpl, ...noSleep })
    await expect(c.generate(req())).rejects.toThrow(/không đủ credit \(cần 75, còn 10/)
  })
  it('quá thời gian → bỏ cảnh', async () => {
    let t = 0
    const f = fakeSeevio({ statuses: [{ status: 'generating', credits: 75 }] })
    const c = seevioFootage(cfg, KEY, { fetchImpl: f.fetchImpl, sleep: async () => void (t += 60_000), now: () => t, timeoutMs: 120_000 })
    await expect(c.generate(req())).rejects.toThrow(/quá 2 phút/)
  })
  it('chưa có khoá → lỗi rõ ràng', async () => {
    await expect(seevioFootage(cfg, null).generate(req())).rejects.toThrow(/Chưa nhập khoá Seevio/)
  })
  it('lấp cảnh thiếu cộng dồn credit vào kết quả', async () => {
    const f = fakeSeevio()
    const c = seevioFootage(cfg, KEY, { fetchImpl: f.fetchImpl, ...noSleep })
    const res = await fillMissing([{ id: 's1', prompt: 'nồi cơm', kind: 'video', sec: 5 }], { footage: [c], outDir: dir, aspect: '9:16', stylePrompt: '', maxAi: 2 })
    expect(res.made).toBe(1)
    expect(res.credits).toBe(75)
  })
})

describe('Seevio — lỗi và kiểm tra khoá', () => {
  it('dịch mã lỗi', () => {
    expect(seevioError(401, { error: { code: 'invalid_api_key', message: 'bad' } }).message).toMatch(/khoá API sai/)
    expect(seevioError(400, { error: { code: 'invalid_request', message: 'input.prompt is required.' } }).message).toMatch(/không nhận tham số: input.prompt/)
    expect(seevioError(429, {}).message).toMatch(/quá nhiều yêu cầu/)
    expect(seevioFailed('content_moderation', 'refunded').message).toMatch(/từ chối nội dung.*hoàn credit/)
    expect(seevioFailed('provider_failed', 'refund_failed').message).toMatch(/hoàn credit lỗi/)
    expect(seevioError(500, 'oops')).toBeInstanceOf(SeedanceError)
  })
  it('kiểm tra khoá gần như miễn phí: 401 sai, 404 = khoá được chấp nhận', async () => {
    const urls: string[] = []
    const at = (status: number) =>
      (async (url: string) => {
        urls.push(url)
        return new Response(JSON.stringify({ error: { code: status === 404 ? 'not_found' : 'invalid_api_key', message: '' } }), { status })
      }) as unknown as typeof fetch
    expect((await checkSeevioKey(KEY, { model: FLASH, fetchImpl: at(401) })).state).toBe('error')
    expect((await checkSeevioKey(KEY, { model: FLASH, fetchImpl: at(503) })).state).toBe('warn')
    const ok = await checkSeevioKey(KEY, { model: FLASH, fetchImpl: at(404) })
    expect(ok.state).toBe('ok')
    expect(ok.message).toMatch(/Seevio OK.*seedance-2-5-flash/)
    expect(urls[0]).toBe(`${API}/v1/tasks/nsv-health-check`)
  })
  it('kiểm tra kết nối AI: khoá sk_live_ → hỏi Seevio, không hỏi BytePlus', async () => {
    const urls: string[] = []
    const s: AppSettings = structuredClone(DEFAULT_SETTINGS)
    s.providers.footage.seedance = { enabled: true, model: FLASH, resolution: '720p', maxPerRun: 1 }
    const keys: Partial<Record<SecretName, string>> = { seedance: KEY }
    const d: HealthDeps = {
      settings: s,
      secret: (n) => keys[n] ?? null,
      fetchImpl: (async (url: string) => {
        urls.push(url)
        return new Response('{}', { status: 404 })
      }) as unknown as typeof fetch,
      testClaude: async () => ({ ok: true, message: 'ok' }),
      vbeeVoices: async () => [],
      elevenVoices: async () => [],
      detectWhisper: () => null,
      exists: () => true,
    }
    const h = await checkAiHealth(d)
    expect(h.items.find((i) => i.id === 'seedance')).toMatchObject({ state: 'ok' })
    expect(h.items.find((i) => i.id === 'seedance')?.message).toMatch(/Seevio OK/)
    expect(urls.some((u) => u.startsWith(API))).toBe(true)
    expect(urls.some((u) => u.includes('bytepluses'))).toBe(false)
  })
})
