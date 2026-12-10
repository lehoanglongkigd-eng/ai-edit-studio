/**
 * 0.9 — Seedance (BytePlus ModelArk) + ảnh OpenAI gpt-image-2 + chính sách «luôn tạo bằng AI».
 * Không gọi mạng: fetch giả, đồng hồ giả.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { gptImageSize, migrateImageSettings, validGptSize } from '@shared/ai-image'
import { cleanSecret, DEFAULT_SETTINGS, type AppSettings, type SecretName } from '@shared/schema/settings'
import { seedanceDuration, seedanceResolution, seedanceUsd } from '@shared/seedance'
import { aiFillPlan, aiOnlySources, fillMissing } from '../src/main/ai/fill-missing'
import { checkAiHealth, type HealthDeps } from '../src/main/ai/health'
import { openAiImageEdit, openAiImageFootage } from '../src/main/ai/providers/footage'
import { checkSeedanceKey, seedanceBody, seedanceError, seedanceFootage, SeedanceError } from '../src/main/ai/providers/seedance'
import type { FootageClient, FootageRequest } from '../src/main/ai/providers/types'

const BASE = 'https://ark.ap-southeast.bytepluses.com/api/v3'
const FLASH = 'dreamina-seedance-2-5-flash-261115'
const V20 = 'dreamina-seedance-2-0-260128'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nsv-seedance-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  vi.unstubAllGlobals()
})

function req(over: Partial<FootageRequest> = {}): FootageRequest {
  return {
    prompt: 'Giá vàng tăng mạnh, cửa hàng vàng đông khách',
    promptEn: 'Busy gold shop counter, customers queueing, warm light, slow dolly in',
    keywords: [],
    kind: 'video',
    width: 1080,
    height: 1920,
    aspect: '9:16',
    durationSec: 4.3,
    outDir: dir,
    variant: 0,
    stylePrompt: 'news b-roll',
    ...over,
  }
}

interface Call {
  method: string
  url: string
  auth: string | null
  body: Record<string, unknown> | null
}

/** BytePlus giả: lần lượt trả các trạng thái task; link tải video ở máy chủ khác */
function fakeArk(o: { statuses?: Array<Record<string, unknown>>; create?: (body: Record<string, unknown>, n: number) => Response | null } = {}) {
  const calls: Call[] = []
  const statuses = [...(o.statuses ?? [{ status: 'queued' }, { status: 'running' }, { status: 'succeeded', content: { video_url: 'https://tos.example.com/v.mp4?sig=1' }, usage: { total_tokens: 108_900 } }])]
  let creates = 0
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    const headers = (init.headers ?? {}) as Record<string, string>
    const body = typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null
    calls.push({ method: init.method ?? 'GET', url, auth: headers.Authorization ?? null, body })
    if (url.startsWith('https://tos.example.com/')) return new Response(Buffer.from('MP4DATA'), { status: 200 })
    if (init.method === 'POST') {
      const n = creates++
      const r = o.create ? o.create(body!, n) : null
      return r ?? new Response(JSON.stringify({ id: `cgt-${n + 1}` }), { status: 200 })
    }
    if (init.method === 'DELETE') return new Response('{}', { status: 200 })
    const next = statuses.length > 1 ? statuses.shift()! : statuses[0]
    return new Response(JSON.stringify({ id: 'cgt-1', ...next }), { status: 200 })
  }) as unknown as typeof fetch
  return { calls, fetchImpl }
}

const noSleep = { sleep: async () => undefined }

describe('Seedance — tham số gửi đi', () => {
  it('đúng tên trường BytePlus: ratio, resolution, duration, generate_audio, watermark', () => {
    const b = seedanceBody({ model: FLASH, resolution: '1080p', maxPerRun: 6 }, req(), null)
    expect(b).toMatchObject({ model: FLASH, ratio: '9:16', resolution: '720p', duration: 5, generate_audio: false, watermark: false })
    const content = b.content as { type: string; text?: string }[]
    expect(content).toHaveLength(1)
    expect(content[0].text).toMatch(/^Busy gold shop counter.*news b-roll.*No on-screen text/)
  })
  it('giới hạn số giây theo model, làm tròn lên', () => {
    expect(seedanceDuration(V20, 20)).toBe(15)
    expect(seedanceDuration(FLASH, 20)).toBe(20)
    expect(seedanceDuration(FLASH, 1.2)).toBe(4)
    expect(seedanceDuration(FLASH, 6.1)).toBe(7)
    expect(seedanceDuration('model-la', 40)).toBe(15)
    expect(seedanceResolution(V20, '1080p')).toBe('1080p')
    expect(seedanceResolution(FLASH, '1080p')).toBe('720p')
  })
  it('ảnh khung đầu gửi dạng data URL, vai trò first_frame; 16:9 → ratio 16:9', () => {
    const b = seedanceBody({ model: V20, resolution: '720p', maxPerRun: 6 }, req({ aspect: '16:9' }), 'data:image/png;base64,AAA')
    expect(b.ratio).toBe('16:9')
    expect((b.content as unknown[])[1]).toEqual({ type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' }, role: 'first_frame' })
  })
  it('đổi token ra USD khi có đơn giá', () => {
    expect(seedanceUsd(108_900, 2.5)).toBeCloseTo(0.2723, 4)
    expect(seedanceUsd(108_900)).toBeUndefined()
  })
})

describe('Seedance — tạo, chờ, tải về', () => {
  it('tạo → hỏi trạng thái tới khi xong → tải ngay về thư mục dự án (không gửi khoá cho link tải)', async () => {
    const ark = fakeArk()
    const c = seedanceFootage({ model: FLASH, resolution: '720p', maxPerRun: 6, pricePerMTokens: 2.5 }, 'ark-key', { fetchImpl: ark.fetchImpl, ...noSleep })
    const got = await c.generate(req())
    expect(got?.kind).toBe('video')
    expect(got?.provider).toBe('seedance:Seedance 2.5 Flash')
    expect(readFileSync(got!.path, 'utf8')).toBe('MP4DATA')
    expect(got?.usage).toEqual({ tokens: 108_900, usd: 0.2723 })
    expect(ark.calls.map((x) => `${x.method} ${x.url.replace(BASE, '')}`)).toEqual([
      'POST /contents/generations/tasks',
      'GET /contents/generations/tasks/cgt-1',
      'GET /contents/generations/tasks/cgt-1',
      'GET /contents/generations/tasks/cgt-1',
      'GET https://tos.example.com/v.mp4?sig=1',
    ])
    expect(ark.calls[0].auth).toBe('Bearer ark-key')
    expect(ark.calls.at(-1)!.auth).toBeNull()
  })

  it('dựng lại cùng mô tả → dùng lại file, không gọi API, không tính vào giới hạn', async () => {
    const ark = fakeArk()
    const c = seedanceFootage({ model: FLASH, resolution: '720p', maxPerRun: 1 }, 'k', { fetchImpl: ark.fetchImpl, ...noSleep })
    const a = await c.generate(req())
    const n = ark.calls.length
    const b = await c.generate(req())
    expect(b?.path).toBe(a?.path)
    expect(b?.usage).toBeUndefined()
    expect(ark.calls.length).toBe(n)
    // giới hạn 1 clip / lần dựng: mô tả khác → bỏ (null), không gọi API
    expect(await c.generate(req({ promptEn: 'Soldiers walking on a dusty road' }))).toBeNull()
    expect(ark.calls.length).toBe(n)
  })

  it('ảnh khung đầu bị từ chối vì mặt người → tự tạo lại chỉ từ mô tả', async () => {
    const png = join(dir, 'frame.png')
    writeFileSync(png, Buffer.from([137, 80, 78, 71]))
    const ark = fakeArk({
      create: (_b, n) => (n === 0 ? new Response(JSON.stringify({ error: { code: 'InputImageSensitiveContentDetected.PrivacyInformation', message: 'The input image may contain real person' } }), { status: 400 }) : null),
    })
    const log: string[] = []
    const c = seedanceFootage({ model: FLASH, resolution: '720p', maxPerRun: 6 }, 'k', { fetchImpl: ark.fetchImpl, ...noSleep, log: (m) => log.push(m) })
    const got = await c.generate(req({ refImage: { path: png } }))
    expect(got).not.toBeNull()
    const posts = ark.calls.filter((x) => x.method === 'POST')
    expect(posts).toHaveLength(2)
    expect((posts[0].body!.content as { type: string }[]).map((x) => x.type)).toEqual(['text', 'image_url'])
    expect((posts[0].body!.content as { image_url?: { url: string } }[])[1].image_url?.url).toMatch(/^data:image\/png;base64,/)
    expect((posts[1].body!.content as { type: string }[]).map((x) => x.type)).toEqual(['text'])
    expect(log.join()).toMatch(/chỉ từ mô tả/)
  })

  it('ảnh đã biết có người → không gửi ảnh ngay từ đầu', async () => {
    const png = join(dir, 'host.png')
    writeFileSync(png, Buffer.from([1, 2, 3]))
    const ark = fakeArk()
    const c = seedanceFootage({ model: FLASH, resolution: '720p', maxPerRun: 6 }, 'k', { fetchImpl: ark.fetchImpl, ...noSleep })
    await c.generate(req({ refImage: { path: png, hasPeople: true } }))
    expect((ark.calls[0].body!.content as unknown[]).length).toBe(1)
  })

  it('task thất bại / hết hạn / khoá sai → lỗi tiếng Việt rõ ràng', async () => {
    const failed = fakeArk({ statuses: [{ status: 'failed', error: { code: 'OutputVideoSensitiveContentDetected', message: 'output may contain sensitive content' } }] })
    await expect(seedanceFootage({ model: FLASH, resolution: '720p', maxPerRun: 6 }, 'k', { fetchImpl: failed.fetchImpl, ...noSleep }).generate(req())).rejects.toThrow(/từ chối nội dung mô tả/)
    const expired = fakeArk({ statuses: [{ status: 'expired' }] })
    await expect(seedanceFootage({ model: FLASH, resolution: '720p', maxPerRun: 6 }, 'k', { fetchImpl: expired.fetchImpl, ...noSleep }).generate(req())).rejects.toThrow(/hết hạn/)
    const bad = fakeArk({ create: () => new Response(JSON.stringify({ error: { code: 'AuthenticationError', message: 'invalid key' } }), { status: 401 }) })
    await expect(seedanceFootage({ model: FLASH, resolution: '720p', maxPerRun: 6 }, 'k', { fetchImpl: bad.fetchImpl, ...noSleep }).generate(req())).rejects.toThrow(/khoá API sai/)
    await expect(seedanceFootage({ model: FLASH, resolution: '720p', maxPerRun: 6 }, null, { fetchImpl: bad.fetchImpl }).generate(req())).rejects.toThrow(/Chưa nhập khoá Seedance/)
  })

  it('quá thời gian chờ → huỷ task, bỏ cảnh', async () => {
    const ark = fakeArk({ statuses: [{ status: 'running' }] })
    let t = 0
    const c = seedanceFootage({ model: FLASH, resolution: '720p', maxPerRun: 6 }, 'k', { fetchImpl: ark.fetchImpl, now: () => t, sleep: async () => void (t += 60_000), timeoutMs: 180_000 })
    await expect(c.generate(req())).rejects.toThrow(/quá 3 phút/)
    expect(ark.calls.some((x) => x.method === 'DELETE' && x.url.endsWith('/tasks/cgt-1'))).toBe(true)
  })

  it('người dùng bấm huỷ → gửi lệnh huỷ task', async () => {
    const ark = fakeArk({ statuses: [{ status: 'queued' }] })
    const ctrl = new AbortController()
    const c = seedanceFootage({ model: FLASH, resolution: '720p', maxPerRun: 6 }, 'k', { fetchImpl: ark.fetchImpl, sleep: async () => ctrl.abort() })
    await expect(c.generate(req(), ctrl.signal)).rejects.toThrow(/Đã huỷ/)
    expect(ark.calls.some((x) => x.method === 'DELETE')).toBe(true)
    expect(existsSync(join(dir, 'x'))).toBe(false)
  })

  it('bảng dịch lỗi', () => {
    expect(seedanceError(402, {}, FLASH).message).toMatch(/nạp tiền/)
    expect(seedanceError(403, { error: { code: 'ModelNotOpen', message: 'model not activated' } }, FLASH).message).toMatch(/chưa được kích hoạt/)
    expect(seedanceError(429, { error: { code: 'RateLimitExceeded.EndpointRPM' } }, FLASH).message).toMatch(/giới hạn tốc độ/)
    const face = seedanceError(400, { error: { code: 'InputImageSensitiveContentDetected', message: 'image' } }, FLASH)
    expect(face).toBeInstanceOf(SeedanceError)
    expect(face.face).toBe(true)
    expect(seedanceError(400, { error: { code: 'InvalidParameter', message: 'duration out of range' } }, FLASH).message).toMatch(/không nhận tham số.*duration/)
  })

  it('kiểm tra khoá gần như miễn phí: 401 sai, 403 chưa có quyền, 404 = khoá được chấp nhận', async () => {
    const at = (status: number) => (async () => new Response(JSON.stringify({ error: { code: status === 404 ? 'ResourceNotFound' : 'AuthenticationError' } }), { status })) as unknown as typeof fetch
    expect((await checkSeedanceKey('k', { model: FLASH, fetchImpl: at(401) })).state).toBe('error')
    expect((await checkSeedanceKey('k', { model: FLASH, fetchImpl: at(403) })).state).toBe('warn')
    const ok = await checkSeedanceKey('k', { model: FLASH, fetchImpl: at(404) })
    expect(ok.state).toBe('ok')
    expect(ok.message).toMatch(/Seedance 2.5 Flash/)
  })
})

describe('kiểm tra kết nối AI — Seedance', () => {
  function deps(settings: AppSettings, keys: Partial<Record<SecretName, string>>, status = 404): HealthDeps & { urls: string[] } {
    const urls: string[] = []
    return {
      urls,
      settings,
      secret: (n) => keys[n] ?? null,
      fetchImpl: (async (url: string) => {
        urls.push(url)
        return new Response('{}', { status })
      }) as unknown as typeof fetch,
      testClaude: async () => ({ ok: true, message: 'ok' }),
      vbeeVoices: async () => [],
      elevenVoices: async () => [],
      detectWhisper: () => null,
      exists: () => true,
    }
  }
  const withSeedance = (): AppSettings => {
    const s = structuredClone(DEFAULT_SETTINGS)
    s.providers.footage.seedance = { enabled: true, model: FLASH, resolution: '720p', maxPerRun: 4 }
    return s
  }
  it('bật mà thiếu khoá → lỗi; có khoá → OK + nối vào bộ não lấp cảnh thiếu', async () => {
    const miss = await checkAiHealth(deps(withSeedance(), {}))
    expect(miss.items.find((i) => i.id === 'seedance')).toMatchObject({ state: 'error' })
    expect(miss.links.find((l) => l.from === 'footage')?.state).toBe('error')
    const d = deps(withSeedance(), { seedance: 'ark' })
    const h = await checkAiHealth(d)
    expect(h.items.find((i) => i.id === 'seedance')).toMatchObject({ state: 'ok' })
    expect(h.items.find((i) => i.id === 'seedance')?.message).toMatch(/4 clip/)
    expect(d.urls).toEqual([`${BASE}/contents/generations/tasks/cgt-nsv-health-check`])
    expect(h.links.find((l) => l.from === 'footage')).toMatchObject({ state: 'ok' })
    expect(h.links.find((l) => l.from === 'footage')?.label).toMatch(/Seedance/)
  })
  it('chưa bật → không gọi BytePlus', async () => {
    const d = deps(structuredClone(DEFAULT_SETTINGS), { seedance: 'ark' })
    const h = await checkAiHealth(d)
    expect(h.items.some((i) => i.id === 'seedance')).toBe(false)
    expect(d.urls.some((u) => u.includes('bytepluses'))).toBe(false)
  })
})

describe('ảnh OpenAI gpt-image-2', () => {
  it('kích thước: mỗi cạnh chia hết cho 16', () => {
    expect(gptImageSize('9:16').size).toBe('1152x2048')
    expect(gptImageSize('16:9').size).toBe('2048x1152')
    expect(gptImageSize('16:9', 1536).size).toBe('1536x864')
    expect(validGptSize('1080x1920')).toBe(false)
    expect(validGptSize('1152x2048')).toBe(true)
    expect(validGptSize('abc')).toBe(false)
  })
  it('cài đặt cũ gpt-image-1 (đã bị tắt) → gpt-image-2', () => {
    const s = structuredClone(DEFAULT_SETTINGS)
    s.providers.footage.image = { type: 'openai-compatible', baseUrl: 'https://api.openai.com/v1', model: 'gpt-image-1', size: '' }
    expect(migrateImageSettings(s)).toBe(true)
    expect(s.providers.footage.image).toMatchObject({ model: 'gpt-image-2' })
    expect(migrateImageSettings(s)).toBe(false)
  })
  it('tạo ảnh footage: size hợp lệ theo tỉ lệ, chất lượng vừa, ghi token', async () => {
    const bodies: Record<string, unknown>[] = []
    vi.stubGlobal('fetch', async (_u: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)))
      return new Response(JSON.stringify({ data: [{ b64_json: Buffer.from('PNG').toString('base64') }], usage: { total_tokens: 4200 } }), { status: 200 })
    })
    const c = openAiImageFootage({ baseUrl: 'https://api.openai.com/v1', model: 'gpt-image-2', size: '' }, 'sk')
    const got = await c.generate(req({ kind: 'image' }))
    expect(bodies[0]).toMatchObject({ model: 'gpt-image-2', size: '1152x2048', quality: 'medium', n: 1 })
    expect(String(bodies[0].prompt)).toMatch(/No text/)
    expect(got?.usage).toEqual({ tokens: 4200 })
    expect(readFileSync(got!.path, 'utf8')).toBe('PNG')
  })
  it('vẽ lại từ khung hình (/images/edits): ảnh tham chiếu dạng data URL; size sai → báo lỗi trước khi gọi', async () => {
    const frame = join(dir, 'f.jpg')
    writeFileSync(frame, Buffer.from('JPG'))
    const calls: { url: string; body: Record<string, unknown> }[] = []
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) })
      return new Response(JSON.stringify({ data: [{ b64_json: Buffer.from('OUT').toString('base64') }] }), { status: 200 })
    })
    const cfg = { baseUrl: 'https://api.openai.com/v1', model: 'gpt-image-2' }
    await expect(openAiImageEdit(cfg, 'sk', { images: [frame], prompt: 'p', size: '1080x1920', out: join(dir, 'x.png') })).rejects.toThrow(/chia hết cho 16/)
    expect(calls).toHaveLength(0)
    const r = await openAiImageEdit(cfg, 'sk', { images: [frame], prompt: 'thumbnail', size: '1152x2048', out: join(dir, 'thumbs', 't.png') })
    expect(calls[0].url).toBe('https://api.openai.com/v1/images/edits')
    expect(calls[0].body).toMatchObject({ model: 'gpt-image-2', size: '1152x2048', quality: 'medium', images: [{ image_url: `data:image/jpeg;base64,${Buffer.from('JPG').toString('base64')}` }] })
    expect(readFileSync(r.path, 'utf8')).toBe('OUT')
  })
})

describe('luôn tạo bằng AI — lấp cảnh thiếu', () => {
  const client = (id: string, source: FootageClient['source'], kinds: string[], fn?: (r: FootageRequest) => Promise<unknown>): FootageClient & { reqs: FootageRequest[] } => {
    const reqs: FootageRequest[] = []
    return {
      id,
      source,
      reqs,
      supports: (k) => kinds.includes(k),
      async generate(r) {
        reqs.push(r)
        if (fn) return (await fn(r)) as never
        return { path: `${dir}/${id}_${r.variant}.${r.kind === 'image' ? 'png' : 'mp4'}`, kind: r.kind === 'image' ? 'image' : 'video', provider: id, prompt: r.promptEn ?? r.prompt, usage: { tokens: 100, usd: 0.01 } }
      },
    }
  }
  it('chỉ nguồn AI, Seedance trước, bỏ kho stock', () => {
    const list = [client('pexels', 'stock', ['video', 'image', 'any']), client('ai-image:gpt-image-2', 'ai-image', ['image', 'any']), client('replicate:wan', 'ai-video', ['video', 'any']), client('seedance:x', 'ai-video', ['video', 'any']), client('placeholder', 'placeholder', ['video', 'image', 'any'])]
    expect(aiOnlySources(list).map((c) => c.id)).toEqual(['seedance:x', 'replicate:wan', 'ai-image:gpt-image-2'])
    expect(aiFillPlan(list, 9, 6).text).toMatch(/tối đa 6 cảnh AI bằng Seedance, replicate, ảnh gpt-image-2 \(thiếu 9/)
    expect(aiFillPlan([list[0]], 2, 6).text).toMatch(/chưa bật nguồn AI/)
  })
  it('Seedance lỗi / hết lượt → ảnh AI; trần số cảnh; viết mô tả tiếng Anh một lượt', async () => {
    let n = 0
    const sd = client('seedance:x', 'ai-video', ['video', 'any'], async (r) => {
      n++
      if (n === 1) throw new Error('Seedance: tài khoản BytePlus chưa nạp tiền')
      return { path: `${dir}/sd.mp4`, kind: 'video', provider: 'seedance', prompt: r.prompt, usage: { tokens: 109_000, usd: 0.27 } }
    })
    const img = client('ai-image:gpt-image-2', 'ai-image', ['image', 'any'])
    const asked: string[] = []
    const r = await fillMissing(
      [
        { id: 's1', prompt: 'chiến sự ở biên giới', kind: 'video', sec: 5 },
        { id: 's2', prompt: 'giá vàng', promptEn: 'gold bars', kind: 'video', sec: 6 },
        { id: 's3', prompt: 'bánh bông lan', kind: 'image', sec: 3 },
        { id: 's4', prompt: 'chợ sáng', kind: 'video', sec: 4 },
      ],
      {
        footage: [sd, img],
        outDir: dir,
        aspect: '9:16',
        stylePrompt: 'news',
        maxAi: 3,
        writePrompts: async (items) => {
          asked.push(...items.map((i) => i.sceneId))
          return new Map(items.map((i) => [i.sceneId, `EN ${i.brief}`]))
        },
      },
    )
    expect(asked).toEqual(['s1', 's3', 's4'])
    const by = Object.fromEntries(r.shots.map((s) => [s.id, s]))
    // s1: Seedance lỗi → ảnh AI
    expect(by.s1.footage?.provider).toBe('ai-image:gpt-image-2')
    expect(by.s1.errors[0]).toMatch(/chưa nạp tiền/)
    expect(img.reqs[0]).toMatchObject({ kind: 'image', promptEn: 'EN chiến sự ở biên giới' })
    // s2: Seedance video
    expect(by.s2.footage?.kind).toBe('video')
    expect(sd.reqs[1]).toMatchObject({ promptEn: 'gold bars', durationSec: 6, kind: 'video' })
    // s3: chỉ ảnh → không hỏi Seedance
    expect(by.s3.tried).toEqual(['ai-image:gpt-image-2'])
    // s4: chạm trần 3 cảnh
    expect(by.s4.footage).toBeNull()
    expect(r.skipped).toEqual(['s4'])
    expect(r.made).toBe(3)
    expect(r.tokens).toBe(109_200)
    expect(r.usd).toBeCloseTo(0.29, 4)
  })
  it('không có nguồn AI → trả trống, không lỗi', async () => {
    const r = await fillMissing([{ id: 'a', prompt: 'x', kind: 'video', sec: 4 }], { footage: [client('pexels', 'stock', ['video'])], outDir: dir, aspect: '16:9', stylePrompt: '', maxAi: 5 })
    expect(r.made).toBe(0)
    expect(r.shots[0].errors[0]).toMatch(/Chưa bật nguồn AI/)
  })
})

describe('khoá dán vào', () => {
  it('làm sạch: khoảng trắng / xuống dòng / ký tự ẩn, dấu nháy, «Bearer», «Authorization:»', () => {
    const k = '1a2b3c4d-0000-4e5f-9a8b-123456789abc'
    for (const raw of [` ${k}\n`, `"${k}"`, `Bearer ${k}`, `Authorization: Bearer ${k}`, `​${k}﻿`, `«${k}»`, `${k.slice(0, 10)}\n${k.slice(10)}`]) expect(cleanSecret(raw)).toBe(k)
    expect(cleanSecret('sk-proj-AbC_123')).toBe('sk-proj-AbC_123')
    expect(cleanSecret('   ')).toBe('')
  })

  it('BytePlus báo sai định dạng khoá → chỉ đúng chỗ lấy API Key ModelArk', () => {
    const e = seedanceError(401, { error: { code: 'AuthenticationError', message: 'The API key format is incorrect. Request id: 02179', type: 'Unauthorized' } }, 'x')
    expect(e.message).toMatch(/không đúng định dạng.*API Key Management/)
    expect(seedanceError(401, { error: { code: 'AuthenticationError', message: 'The API key is invalid' } }, 'x').message).toMatch(/khoá API sai/)
  })
})
