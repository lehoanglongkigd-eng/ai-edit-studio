/**
 * GIỌNG VIỆT ĐÁM MÂY — Vbee (API realtime) & Viettel AI: thân request, header key, chia câu ≤ 300 ký tự (Vbee) rồi nối,
 * cảm xúc → tốc độ, lỗi dịch vụ → thông điệp tiếng Việt, thử lại khi bận, cấu hình / nhãn / kiểm tra key, giọng cho Claude (MCP).
 * fetch giả — không gọi mạng thật, không tốn ký tự.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { TtsProviderSchema, type SecretName } from '@shared/schema/settings'
import { VBEE_PACES, VBEE_REALTIME } from '@shared/tts-voices'
import { defaultTts, emotionSpeed, TTS_ENGINES, ttsIdentity, ttsLabel, ttsProblem, VBEE_DEFAULT_VOICE, VBEE_VOICES, vbeeSpeed, VIETTEL_DEFAULT_VOICE, VIETTEL_VOICES, viettelSpeed, type TtsKeys } from '@shared/tts-voices'
import { buildTts, ttsKeys } from '../src/main/ai/providers/registry'
import { chunkText, cleanVbeeAuth, VBEE_MAX_CHARS, VBEE_REQ_URL, VBEE_URL, VBEE_WEBHOOK, vbeeRealtimeTwin, vbeeTts, VIETTEL_URL, viettelTts } from '../src/main/ai/providers/vn-tts'
import { resolveFfmpeg, runFfmpegCapture, type FfmpegBins } from '../src/main/media/ffmpeg'
import { hookVoiceFor } from '../src/mcp/tools'

interface Call {
  url: string
  method: string
  headers: Record<string, string>
  body: Record<string, unknown>
}

const MP3 = Buffer.alloc(1200, 7)
const bins = {} as FfmpegBins
const noSleep = async (): Promise<void> => undefined

/** fetch giả: ghi lại lời gọi, trả lần lượt các phản hồi (hết danh sách → âm thanh) */
function fakeFetch(responses: (() => Response)[] = []): { fetchImpl: typeof fetch; calls: Call[] } {
  const calls: Call[] = []
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, method: init.method ?? 'GET', headers: (init.headers ?? {}) as Record<string, string>, body: init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {} })
    const r = responses.shift()
    return r ? r() : new Response(MP3, { status: 200, headers: { 'content-type': 'audio/mpeg' } })
  }) as unknown as typeof fetch
  return { fetchImpl, calls }
}

const json = (status: number, body: unknown): (() => Response) => () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

let dir: string
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nsv-vntts-'))
})
afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('chia câu cho API giới hạn ký tự', () => {
  it('câu ngắn giữ nguyên, gom khoảng trắng', () => {
    expect(chunkText('  Xả  kho   giá sốc!  ', 300)).toEqual(['Xả kho giá sốc!'])
    expect(chunkText('   ', 300)).toEqual([])
  })

  it('văn bản dài → chia theo câu, mỗi đoạn ≤ giới hạn, không mất chữ', () => {
    const sentence = 'Nồi chiên không dầu giảm còn một trăm chín mươi chín nghìn, chỉ trong livestream tối nay thôi nhé.'
    const text = Array.from({ length: 9 }, () => sentence).join(' ')
    const parts = chunkText(text, VBEE_MAX_CHARS)
    expect(parts.length).toBeGreaterThan(2)
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(VBEE_MAX_CHARS)
    for (const p of parts) expect(p.endsWith('.')).toBe(true)
    expect(parts.join(' ')).toBe(text)
  })

  it('câu quá dài → chia ở dấu phẩy, rồi theo từ; chuỗi liền quá dài cắt cứng', () => {
    const long = Array.from({ length: 30 }, (_, i) => `ý số ${i + 1} rất quan trọng`).join(', ')
    const parts = chunkText(long, 80)
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(80)
    expect(parts.join(' ')).toBe(long)
    const words = chunkText(Array.from({ length: 40 }, () => 'chữ').join(' '), 30)
    for (const p of words) expect(p.length).toBeLessThanOrEqual(30)
    const blob = chunkText('a'.repeat(70), 30)
    expect(blob).toEqual(['a'.repeat(30), 'a'.repeat(30), 'a'.repeat(10)])
  })
})

/** giọng có API Realtime (giọng mặc định Thảo Trinh 44k chỉ đọc qua Batch) */
const RT = 'hn_female_ngochuyen_full_48k-fhg'

describe('Vbee (API realtime)', () => {
  it('gửi đúng header token + App-Id và thân sync; cảm xúc hào hứng đọc nhanh hơn', async () => {
    const { fetchImpl, calls } = fakeFetch()
    const tts = vbeeTts({ voice: RT, speed: 1 }, { token: 'tok', appId: 'app' }, bins, { fetchImpl, sleep: noSleep })
    const r = await tts.synthesize('Toang thật rồi, kho hàng ướt sũng!', join(dir, 'vb1'), undefined, { emotion: 'excited' })
    expect(r.path).toBe(join(dir, 'vb1.mp3'))
    expect((await readFile(r.path)).length).toBe(MP3.length)
    expect(r.words).toBeUndefined()
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe(VBEE_URL)
    expect(calls[0].headers).toMatchObject({ Authorization: 'Bearer tok', 'App-Id': 'app', 'Content-Type': 'application/json' })
    expect(calls[0].body).toEqual({ text: 'Toang thật rồi, kho hàng ướt sũng!', mode: 'sync', voiceCode: RT, outputFormat: 'mp3', bitrate: 128, speed: 1.1 })
    expect(tts.id).toBe('vbee-tts')
    expect(tts.style?.('x', { emotion: 'excited' })).toBe('excited|1.1|natural|0')
    expect(ttsIdentity({ type: 'vbee', voice: RT, speed: 1 })).toEqual({ engine: tts.id, voice: tts.voice })
  })

  it('mạng chập chờn (DNS lỗi) → thử lại; lỗi mãi → báo kiểm tra mạng (không treo, không lộ lỗi kỹ thuật)', async () => {
    let n = 0
    const flaky = (async () => {
      if (n++ === 0) throw new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } })
      return new Response(MP3, { status: 200, headers: { 'content-type': 'audio/mpeg' } })
    }) as unknown as typeof fetch
    const logs: string[] = []
    const r = await vbeeTts({ voice: RT, speed: 1 }, { token: 't', appId: 'a' }, bins, { fetchImpl: flaky, sleep: noSleep, log: (m) => logs.push(m) }).synthesize('Chào cả nhà!', join(dir, 'vbnet'))
    expect((await readFile(r.path)).length).toBe(MP3.length)
    expect(n).toBe(2)
    expect(logs.join('\n')).toMatch(/realtime .* 12 ký tự/)
    expect(logs.join('\n')).not.toMatch(/Bearer|tok/)
    const down = (async () => {
      throw new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } })
    }) as unknown as typeof fetch
    await expect(vbeeTts({ voice: RT, speed: 1 }, { token: 't', appId: 'a' }, bins, { fetchImpl: down, sleep: noSleep, log: () => undefined }).synthesize('Chào!', join(dir, 'vbnet2'))).rejects.toThrow(/Không kết nối được máy chủ giọng đọc \(ENOTFOUND\) — kiểm tra mạng/)
  })

  it('Batch bị từ chối (webhook) → giọng realtime chia câu ≤ 300 ký tự, gọi theo thứ tự rồi nối thành 1 file', async () => {
    const { fetchImpl, calls: all } = fakeFetch([json(400, { error: { code: 'BAD_REQUEST', message: 'webhookUrl must be a valid URL' } })])
    const calls = all.slice(1)
    const joined: string[][] = []
    const join2 = async (files: string[], out: string): Promise<void> => {
      joined.push(files)
      const { writeFile } = await import('node:fs/promises')
      await writeFile(out, MP3)
    }
    const text = Array.from({ length: 8 }, (_, i) => `Câu thứ ${i + 1} kể chuyện đứng hình vì hộp quà to đùng giữa phòng livestream.`).join(' ')
    const tts = vbeeTts({ voice: RT, speed: 1 }, { token: 't', appId: 'a' }, bins, { fetchImpl, join: join2, sleep: noSleep })
    const r = await tts.synthesize(text, join(dir, 'vb2'))
    calls.push(...all.slice(1 + calls.length))
    expect(all[0].body).toMatchObject({ mode: 'async', webhookUrl: VBEE_WEBHOOK })
    expect(calls.every((c) => c.body.mode === 'sync')).toBe(true)
    expect(calls.length).toBeGreaterThan(1)
    for (const c of calls) expect(String(c.body.text).length).toBeLessThanOrEqual(300)
    expect(calls.map((c) => c.body.text).join(' ')).toBe(text)
    expect(joined).toHaveLength(1)
    expect(joined[0]).toEqual(calls.map((_, i) => join(dir, `vb2_p${i}.mp3`)))
    expect(r.path).toBe(join(dir, 'vb2.mp3'))
  })

  it('nối thật bằng ffmpeg: 3 đoạn MP3 → 1 file dài bằng tổng', async () => {
    const real = await resolveFfmpeg()
    const tone = async (i: number): Promise<Buffer> => {
      const f = join(dir, `tone${i}.mp3`)
      await runFfmpegCapture(real, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `sine=frequency=${300 + i * 100}:duration=1`, '-ar', '48000', '-b:a', '128k', f])
      return readFile(f)
    }
    const audio = [await tone(0), await tone(1), await tone(2)]
    let k = 0
    // tài khoản không nhận Batch (webhook) → dùng Realtime: chia 3 đoạn rồi nối
    const fetchImpl = (async (_url: string, init: RequestInit) =>
      /"async"/.test(String(init.body))
        ? new Response(JSON.stringify({ error: { code: 'BAD_REQUEST', message: 'webhookUrl is invalid' } }), { status: 400, headers: { 'content-type': 'application/json' } })
        : new Response(audio[k++ % 3], { status: 200, headers: { 'content-type': 'audio/mpeg' } })) as unknown as typeof fetch
    const text = Array.from({ length: 3 }, (_, i) => `${'Đoạn số '.repeat(25)}${i}.`).join(' ')
    expect(chunkText(text, VBEE_MAX_CHARS)).toHaveLength(3)
    const r = await vbeeTts({ voice: RT, speed: 1 }, { token: 't', appId: 'a' }, real, { fetchImpl, sleep: noSleep }).synthesize(text, join(dir, 'joined'))
    const probe = await runFfmpegCapture(real, ['-hide_banner', '-i', r.path, '-f', 'null', '-'])
    const m = /time=(\d+):(\d+):([\d.]+)/.exec(probe.split('time=').length > 1 ? `time=${probe.split('time=').pop()}` : '')
    const sec = m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0
    expect(sec).toBeGreaterThan(2.8)
    expect(sec).toBeLessThan(3.3)
    const { readdir } = await import('node:fs/promises')
    expect((await readdir(dir)).filter((f) => f.startsWith('joined_p') || f.endsWith('.list.txt'))).toEqual([])
  })

  it('lỗi dịch vụ → thông điệp tiếng Việt dễ hiểu', async () => {
    const mk = (res: () => Response) => vbeeTts({ voice: 'sai_ma', speed: 1 }, { token: 't', appId: 'a' }, bins, { fetchImpl: fakeFetch([res, res, res]).fetchImpl, sleep: noSleep })
    await expect(mk(json(401, { error: { code: 'UNAUTHORIZED', message: 'Invalid token' } })).synthesize('a', join(dir, 'e1'))).rejects.toThrow(/token \/ App ID/)
    await expect(mk(json(400, { error: { code: 'BAD_REQUEST', message: 'voiceCode is invalid' } })).synthesize('a', join(dir, 'e2'))).rejects.toThrow(/mã giọng «sai_ma»/)
    await expect(mk(json(400, { error: { code: 'BAD_REQUEST', message: 'Not enough credits' } })).synthesize('a', join(dir, 'e3'))).rejects.toThrow(/hết ký tự/)
    await expect(mk(json(429, { error: { code: 'TTS_CCR_MAX_LIMIT_REACHED', message: 'busy' } })).synthesize('a', join(dir, 'e4'))).rejects.toThrow(/Vbee đang bận/)
  })

  it('Batch (mọi giọng): gửi async + nhịp TikTok + nhấn nhá → hỏi trạng thái tới COMPLETED → tải audioLink; whisper cho mốc từng chữ', async () => {
    const audio = () => new Response(MP3, { status: 200, headers: { 'content-type': 'audio/mpeg' } })
    const { fetchImpl, calls } = fakeFetch([json(200, { requestId: 'r1', status: 'PROCESSING' }), json(200, { requestId: 'r1', status: 'PROCESSING' }), json(200, { requestId: 'r1', status: 'COMPLETED', audioLink: 'https://cdn.vbee.vn/a/r1.mp3' }), audio])
    const aligned: string[] = []
    const tts = vbeeTts({ voice: 'hn_female_hermer_stor_48k-fhg', speed: 1, pace: 'snappy', emphasis: 40 }, { token: 't', appId: 'a' }, bins, {
      fetchImpl,
      sleep: noSleep,
      align: async (_path, text) => {
        aligned.push(text)
        return [{ text: 'Chào', start: 0.1, end: 0.4 }, { text: 'cả nhà!', start: 0.45, end: 0.9 }]
      },
    })
    const r = await tts.synthesize('Chào   cả nhà!', join(dir, 'vb4'))
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([`POST ${VBEE_URL}`, `GET ${VBEE_REQ_URL('r1')}`, `GET ${VBEE_REQ_URL('r1')}`, 'GET https://cdn.vbee.vn/a/r1.mp3'])
    expect(calls[0].body).toEqual({ text: 'Chào cả nhà!', mode: 'async', voiceCode: 'hn_female_hermer_stor_48k-fhg', outputFormat: 'mp3', bitrate: 128, speed: 1, webhookUrl: VBEE_WEBHOOK, clientPause: VBEE_PACES.snappy, emphasisIntensity: 40 })
    expect(calls[1].headers).toMatchObject({ Authorization: 'Bearer t', 'App-Id': 'a' })
    expect((await readFile(r.path)).length).toBe(MP3.length)
    expect(aligned).toEqual(['Chào cả nhà!'])
    expect(r.words).toHaveLength(2)
    expect(VBEE_WEBHOOK).toMatch(/\.invalid\//)
  })

  it('Batch: giọng không hỗ trợ nhấn nhá → gửi lại không nhấn nhá; FAILED → báo lỗi', async () => {
    const { fetchImpl, calls } = fakeFetch([json(400, { error: { code: 'BAD_REQUEST', message: 'emphasisIntensity is not supported for this voice' } }), json(200, { requestId: 'r2', status: 'PROCESSING' }), json(200, { requestId: 'r2', status: 'FAILED', error_message: 'Text invalid' })])
    const tts = vbeeTts({ voice: 'sg_male_chidat_ebook_48k-phg', speed: 1, emphasis: 70 }, { token: 't', appId: 'a' }, bins, { fetchImpl, sleep: noSleep })
    await expect(tts.synthesize('Xin chào', join(dir, 'vb5'))).rejects.toThrow(/Vbee không đọc được câu này: Text invalid/)
    expect(calls[0].body.emphasisIntensity).toBe(70)
    expect(calls[1].body.emphasisIntensity).toBeUndefined()
    expect(calls[1].body.clientPause).toBeUndefined()
  })

  it('Batch quá hạn → báo lỗi, không chờ mãi', async () => {
    let now = 0
    const realNow = Date.now
    Date.now = () => realNow() + now
    try {
      const fetchImpl = (async (url: string) => {
        now += 120_000
        return new Response(JSON.stringify(url === VBEE_URL ? { requestId: 'r3', status: 'PROCESSING' } : { requestId: 'r3', status: 'PROCESSING' }), { status: 200, headers: { 'content-type': 'application/json' } })
      }) as unknown as typeof fetch
      const tts = vbeeTts({ voice: 'sg_male_chidat_ebook_48k-phg', speed: 1 }, { token: 't', appId: 'a' }, bins, { fetchImpl, sleep: noSleep })
      await expect(tts.synthesize('Xin chào', join(dir, 'vb6'))).rejects.toThrow(/quá lâu/)
    } finally {
      Date.now = realNow
    }
  })

  it('400 «Bad Request» trơn (lỗi Windows): gửi lại bản gọn (bỏ nhịp ngắt / nhấn nhá / bitrate) → chạy; câu sau gửi gọn luôn; nhật ký có thân lỗi gốc', async () => {
    const bad = json(400, { error: { code: 'BAD_REQUEST', message: 'Bad Request' } })
    const done = (id: string) => json(200, { requestId: id, status: 'COMPLETED', audioLink: `https://cdn.vbee.vn/${id}.mp3` })
    const audio = () => new Response(MP3, { status: 200, headers: { 'content-type': 'audio/mpeg' } })
    const { fetchImpl, calls } = fakeFetch([bad, json(200, { requestId: 'r7' }), done('r7'), audio, json(200, { requestId: 'r8' }), done('r8'), audio])
    const logs: string[] = []
    const tts = vbeeTts({ voice: 'sg_female_thaotrinh_full_44k-phg', speed: 1, pace: 'snappy', emphasis: 40 }, { token: 't', appId: 'a' }, bins, { fetchImpl, sleep: noSleep, log: (m) => logs.push(m) })
    await tts.synthesize('trời ơi, nhà magic sắp có sự kiện live cực', join(dir, 'vb7'))
    expect(calls[0].body).toMatchObject({ clientPause: VBEE_PACES.snappy, emphasisIntensity: 40, bitrate: 128 })
    expect(calls[1].body).toEqual({ text: 'trời ơi, nhà magic sắp có sự kiện live cực', mode: 'async', voiceCode: 'sg_female_thaotrinh_full_44k-phg', speed: 1, webhookUrl: VBEE_WEBHOOK })
    await tts.synthesize('Câu thứ hai.', join(dir, 'vb7b'))
    expect(calls[4].body).toEqual({ text: 'Câu thứ hai.', mode: 'async', voiceCode: 'sg_female_thaotrinh_full_44k-phg', speed: 1, webhookUrl: VBEE_WEBHOOK })
    const log = logs.join('\n')
    expect(log).toMatch(/lỗi HTTP 400: \{"error":\{"code":"BAD_REQUEST","message":"Bad Request"\}\}/)
    expect(log).toMatch(/batch sg_female_thaotrinh_full_44k-phg tốc độ 1, nhịp snappy, nhấn nhá 40, \d+ ký tự → lỗi/)
    expect(log).toMatch(/gửi lại bản gọn/)
  })

  it('400 trơn cả bản gọn → đọc bằng giọng Realtime cùng người (Thảo Trinh 44k → 48k); Realtime cũng lỗi → báo lỗi kèm gợi ý cách xử lý', async () => {
    const bad = json(400, { error: { code: 'BAD_REQUEST', message: 'Bad Request' } })
    const { fetchImpl, calls } = fakeFetch([bad, bad])
    const r = await vbeeTts({ voice: 'sg_female_thaotrinh_full_44k-phg', speed: 1 }, { token: 't', appId: 'a' }, bins, { fetchImpl, sleep: noSleep, log: () => undefined }).synthesize('Chào cả nhà!', join(dir, 'vb8'))
    expect((await readFile(r.path)).length).toBe(MP3.length)
    expect(calls.map((c) => c.body.mode)).toEqual(['async', 'async', 'sync'])
    expect(calls[2].body.voiceCode).toBe('sg_female_thaotrinh_full_48k-fhg')
    expect(vbeeRealtimeTwin('sg_female_thaotrinh_full_44k-phg')).toBe('sg_female_thaotrinh_full_48k-fhg')
    expect(vbeeRealtimeTwin(RT)).toBe(RT)
    expect(vbeeRealtimeTwin('sg_male_chidat_ebook_48k-phg')).toBeUndefined()

    const raw = () => new Response('Bad Request', { status: 400, headers: { 'content-type': 'text/plain' } })
    const all = fakeFetch([bad, bad, raw]).fetchImpl
    await expect(vbeeTts({ voice: 'sg_female_thaotrinh_full_44k-phg', speed: 1 }, { token: 't', appId: 'a' }, bins, { fetchImpl: all, sleep: noSleep, log: () => undefined }).synthesize('Chào!', join(dir, 'vb9'))).rejects.toThrow(
      /Vbee báo lỗi \(400\): Bad Request — Vbee không nói rõ lý do\. Hay gặp: tài khoản Vbee hết ký tự .*giọng «sg_female_thaotrinh_full_44k-phg».*token và App ID.*Nghe thử/,
    )
    // giọng không có bản Realtime → báo lỗi có gợi ý, không gọi Realtime
    const { fetchImpl: f2, calls: c2 } = fakeFetch([bad, bad])
    await expect(vbeeTts({ voice: 'sg_male_chidat_ebook_48k-phg', speed: 1 }, { token: 't', appId: 'a' }, bins, { fetchImpl: f2, sleep: noSleep, log: () => undefined }).synthesize('Chào!', join(dir, 'vb10'))).rejects.toThrow(/không nói rõ lý do/)
    expect(c2.map((c) => c.body.mode)).toEqual(['async', 'async'])
  })

  it('Realtime 400 trơn → thử Batch (đọc được mọi giọng)', async () => {
    const { fetchImpl, calls } = fakeFetch([json(400, { message: 'Bad Request' }), json(200, { requestId: 'r11' }), json(200, { requestId: 'r11', status: 'COMPLETED', audioLink: 'https://cdn.vbee.vn/r11.mp3' })])
    const r = await vbeeTts({ voice: RT, speed: 1 }, { token: 't', appId: 'a' }, bins, { fetchImpl, sleep: noSleep, log: () => undefined }).synthesize('Chào!', join(dir, 'vb11'))
    expect((await readFile(r.path)).length).toBe(MP3.length)
    expect(calls.map((c) => c.body.mode ?? c.method)).toEqual(['sync', 'async', 'GET', 'GET'])
  })

  it('token / App ID dán kèm dấu nháy, «Bearer », xuống dòng, ký tự vô hình → làm sạch; dán ngược ô → đổi lại', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.abc_DEF-123'
    expect(cleanVbeeAuth(` "Bearer ${jwt}"\n`, '​7f3c2a10-1b2c-4d5e-8f90-a1b2c3d4e5f6﻿ ')).toEqual({ token: jwt, appId: '7f3c2a10-1b2c-4d5e-8f90-a1b2c3d4e5f6', swapped: false })
    expect(cleanVbeeAuth('7f3c2a10-1b2c-4d5e-8f90-a1b2c3d4e5f6', jwt)).toEqual({ token: jwt, appId: '7f3c2a10-1b2c-4d5e-8f90-a1b2c3d4e5f6', swapped: true })
    expect(cleanVbeeAuth('tok', 'app')).toEqual({ token: 'tok', appId: 'app', swapped: false })
  })

  it('bận (429) → thử lại rồi thành công', async () => {
    const { fetchImpl, calls } = fakeFetch([json(429, { error: { code: 'TTS_CCR_MAX_LIMIT_REACHED', message: 'busy' } })])
    const waits: number[] = []
    const tts = vbeeTts({ voice: RT, speed: 1 }, { token: 't', appId: 'a' }, bins, { fetchImpl, sleep: async (ms) => void waits.push(ms) })
    await tts.synthesize('Thử lại nhé.', join(dir, 'vb3'))
    expect(calls).toHaveLength(2)
    expect(waits).toEqual([1500])
  })
})

describe('Viettel AI', () => {
  it('token trong thân, mp3 (tts_return_option 3), tốc độ làm tròn 0.1 trong 0.8..1.2', async () => {
    const { fetchImpl, calls } = fakeFetch()
    const tts = viettelTts({ voice: 'hn-phuongtrang', speed: 1 }, 'vt-token', bins, { fetchImpl, sleep: noSleep })
    const r = await tts.synthesize('Săn ngay trên live!', join(dir, 'vt1'), undefined, { emotion: 'dramatic' })
    expect((await readFile(r.path)).length).toBe(MP3.length)
    expect(calls[0].url).toBe(VIETTEL_URL)
    expect(calls[0].body).toEqual({ text: 'Săn ngay trên live!', voice: 'hn-phuongtrang', speed: 0.9, tts_return_option: 3, token: 'vt-token', without_filter: false })
    expect(calls[0].headers.Authorization).toBeUndefined()
    expect(ttsIdentity({ type: 'viettel', voice: 'hn-phuongtrang', speed: 1 })).toEqual({ engine: tts.id, voice: tts.voice })
  })

  it('trả JSON thay vì âm thanh (kể cả HTTP 200) → báo lỗi bằng vi_message', async () => {
    const bad = viettelTts({ voice: 'hn-phuongtrang', speed: 1 }, 'x', bins, { fetchImpl: fakeFetch([json(401, { code: 401, vi_message: 'Token không hợp lệ', en_message: 'Invalid token' })]).fetchImpl, sleep: noSleep })
    await expect(bad.synthesize('a', join(dir, 'vt2'))).rejects.toThrow(/Viettel AI từ chối token \(Token không hợp lệ\)/)
    const ok200 = viettelTts({ voice: 'hn-phuongtrang', speed: 1 }, 'x', bins, { fetchImpl: fakeFetch([json(200, { code: 400, vi_message: 'Giọng không tồn tại' })]).fetchImpl, sleep: noSleep })
    await expect(ok200.synthesize('a', join(dir, 'vt3'))).rejects.toThrow(/Giọng không tồn tại/)
  })
})

describe('cấu hình, nhãn, key', () => {
  const none: TtsKeys = { fpt: false, elevenlabs: false, tts: false, vbee: false, viettel: false }

  it('cấu hình mặc định hợp lệ theo schema, có trong danh sách engine', () => {
    for (const t of ['vbee', 'viettel'] as const) {
      const cfg = defaultTts(t)
      expect(TtsProviderSchema.parse(cfg)).toEqual(cfg)
      expect(TTS_ENGINES.some((e) => e.value === t)).toBe(true)
    }
    expect(defaultTts('viettel')).toEqual({ type: 'viettel', voice: VIETTEL_DEFAULT_VOICE, speed: 1 })
    expect(VIETTEL_VOICES).toHaveLength(16)
    expect(VBEE_VOICES.filter((v) => v.realtime)).toHaveLength(5)
    expect(VBEE_VOICES.length).toBeGreaterThan(15)
    expect(new Set(VBEE_VOICES.map((v) => v.value)).size).toBe(VBEE_VOICES.length)
    expect(defaultTts('vbee')).toEqual({ type: 'vbee', voice: VBEE_DEFAULT_VOICE, speed: 1, pace: 'snappy' })
    expect(() => TtsProviderSchema.parse({ type: 'viettel', voice: 'x', speed: 1.5 })).toThrow()
  })

  it('nhãn ngắn và lý do chưa dùng được', () => {
    expect(ttsLabel({ type: 'viettel', voice: 'hn-phuongtrang', speed: 1 })).toBe('Viettel AI · Phương Trang')
    expect(ttsLabel({ type: 'vbee', voice: VBEE_DEFAULT_VOICE, speed: 1.2 })).toBe('Vbee · Thảo Trinh (44k) · 1.20×')
    expect(VBEE_VOICES[0].value).toBe(VBEE_DEFAULT_VOICE)
    expect(VBEE_REALTIME.has(VBEE_DEFAULT_VOICE)).toBe(false)
    expect(ttsLabel({ type: 'vbee', voice: 'ma_tu_nhap', speed: 1 })).toBe('Vbee · ma_tu_nhap')
    expect(ttsProblem({ type: 'viettel', voice: 'hn-phuongtrang', speed: 1 }, none)).toMatch(/Viettel AI cần token/)
    expect(ttsProblem({ type: 'viettel', voice: 'hn-phuongtrang', speed: 1 }, { ...none, viettel: true })).toBeNull()
    expect(ttsProblem({ type: 'vbee', voice: VBEE_DEFAULT_VOICE, speed: 1 }, none)).toMatch(/token \+ App ID/)
    expect(ttsProblem({ type: 'vbee', voice: ' ', speed: 1 }, { ...none, vbee: true })).toMatch(/Chọn giọng Vbee/)
  })

  it('tốc độ theo cảm xúc nằm trong khoảng dịch vụ nhận', () => {
    expect(emotionSpeed('auto')).toBe(1)
    expect(viettelSpeed(1.2, 'urgent')).toBe(1.2)
    expect(viettelSpeed(0.8, 'dramatic')).toBe(0.8)
    expect(vbeeSpeed(1, 'urgent')).toBe(1.15)
    expect(vbeeSpeed(1.9, 'excited')).toBe(1.9)
  })

  it('Vbee cần CẢ token lẫn App ID mới tạo được giọng', async () => {
    const secrets = (m: Partial<Record<SecretName, string>>) => (n: SecretName) => m[n] ?? null
    expect(ttsKeys(secrets({ vbee: 't' })).vbee).toBe(false)
    expect(ttsKeys(secrets({ vbee: 't', vbeeApp: 'a', viettel: 'v' }))).toMatchObject({ vbee: true, viettel: true })
    expect(await buildTts({ type: 'vbee', voice: VBEE_DEFAULT_VOICE, speed: 1 }, secrets({ vbee: 't' }), bins)).toBeNull()
    expect((await buildTts({ type: 'vbee', voice: VBEE_DEFAULT_VOICE, speed: 1 }, secrets({ vbee: 't', vbeeApp: 'a' }), bins))?.id).toBe('vbee-tts')
    expect((await buildTts({ type: 'viettel', voice: 'hcm-diemmy', speed: 1 }, secrets({ viettel: 'v' }), bins))?.voice).toBe('hcm-diemmy')
    expect(await buildTts({ type: 'viettel', voice: 'hcm-diemmy', speed: 1 }, secrets({}), bins)).toBeNull()
  })

  it('Claude (MCP) dán được giọng Vbee / Viettel vào hook.voice', () => {
    expect(hookVoiceFor({ engine: 'viettel', id: 'hcm-diemmy', name: 'Diễm My', source: 'viettel' })).toEqual({ type: 'viettel', voice: 'hcm-diemmy', speed: 1 })
    expect(hookVoiceFor({ engine: 'vbee', id: 'hn_female_hermer_stor_48k-fhg', name: 'Ngọc Lan (ngọt, trẻ, kể chuyện, mềm)', source: 'vbee' })).toEqual({ type: 'vbee', voice: 'hn_female_hermer_stor_48k-fhg', speed: 1, pace: 'snappy', name: 'Ngọc Lan' })
  })
})
