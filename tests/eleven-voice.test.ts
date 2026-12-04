/**
 * GIỌNG ELEVENLABS CÓ CẢM XÚC (mẫu nhanh Thời sự): thân request theo model, cảm xúc → voice_settings,
 * bỏ thẻ [cảm xúc] khỏi mốc từ, danh sách giọng (của tôi / có sẵn / cộng đồng + vùng miền), thêm giọng cộng đồng,
 * khoá cache voice theo cách đọc, tạo tối đa 3 câu cùng lúc. fetch giả — không gọi mạng thật.
 */
import { copyFile, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { VOICE_AI_MANIFEST, voiceCacheKey, voiceKey, type VoiceAiManifest } from '@shared/brain/voice-ai'
import {
  defaultTts,
  ELEVEN_DEFAULT_MODEL,
  ELEVEN_MODELS,
  elevenVoiceSettings,
  EMOTIONS,
  emotionTag,
  REGION_LABEL,
  ttsLabel,
  ttsProblem,
  VoiceEmotionSchema,
  type VoiceEmotion,
} from '@shared/tts-voices'
import { addSharedVoice, elevenErrorMessage, listElevenVoices, listSharedVoices, regionOf } from '../src/main/ai/providers/eleven-voices'
import { elevenLabsTts } from '../src/main/ai/providers/speech'
import type { TtsClient, TtsOptions } from '../src/main/ai/providers/types'
import { generateVoices, readVoiceManifest, voiceStyle } from '../src/main/brain/voice/generate'
import { resolveFfmpeg, runFfmpegCapture, type FfmpegBins } from '../src/main/media/ffmpeg'

interface Call {
  url: string
  method: string
  headers: Record<string, string>
  body: Record<string, unknown> | null
}

/** fetch giả: ghi lại request, trả lời theo hàm `reply` */
function mockFetch(reply: (c: Call) => { status?: number; json?: unknown; text?: string }): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = []
  const f = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const c: Call = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null,
    }
    calls.push(c)
    const r = reply(c)
    return new Response(r.text ?? JSON.stringify(r.json ?? {}), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } })
  }
  return { fetch: f as typeof fetch, calls }
}

/** mốc ký tự đều 0.1 s / ký tự cho chuỗi gửi lên */
function alignmentFor(text: string): { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] } {
  const characters = [...text]
  return {
    characters,
    character_start_times_seconds: characters.map((_, i) => +(i * 0.1).toFixed(2)),
    character_end_times_seconds: characters.map((_, i) => +((i + 1) * 0.1).toFixed(2)),
  }
}

const AUDIO = Buffer.from('fake-mp3').toString('base64')
const VI = 'Tin nóng: giá vàng tăng mạnh'
const roots: string[] = []
const tmp = async (): Promise<string> => {
  const d = await mkdtemp(join(tmpdir(), 'nsv-eleven-'))
  roots.push(d)
  return d
}

let bins: FfmpegBins
let wav: string
beforeAll(async () => {
  bins = await resolveFfmpeg()
  wav = join(await tmp(), 'tone.wav')
  await runFfmpegCapture(bins, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=0.8:sample_rate=16000', '-af', 'adelay=200,apad=pad_dur=0.2', '-y', wav])
})
afterAll(async () => {
  for (const r of roots) await rm(r, { recursive: true, force: true })
})

/** gọi elevenLabsTts với fetch giả, trả về thân request + kết quả */
async function synth(model: string, text: string, opts?: TtsOptions, respond?: (c: Call) => unknown): Promise<{ body: Record<string, unknown>; call: Call; res: Awaited<ReturnType<TtsClient['synthesize']>>; client: TtsClient }> {
  const m = mockFetch((c) => ({ json: respond ? respond(c) : { audio_base64: AUDIO, alignment: alignmentFor(String(c.body?.text)) } }))
  const client = elevenLabsTts({ voiceId: 'pNInz6obpgDQGcFmaJgB', model }, 'k-test', m.fetch)
  const res = await client.synthesize(text, join(await tmp(), 'out'), undefined, opts)
  return { body: m.calls[0].body!, call: m.calls[0], res, client }
}

describe('ElevenLabs: model & cảm xúc', () => {
  it('danh sách model, model mặc định đọc được tiếng Việt, defaultTts dùng model mặc định', () => {
    const ids = ELEVEN_MODELS.map((m) => m.id)
    expect(ids).toEqual(expect.arrayContaining(['eleven_flash_v2_5', 'eleven_turbo_v2_5', 'eleven_v3', 'eleven_multilingual_v2']))
    expect(ELEVEN_MODELS.find((m) => m.id === 'eleven_multilingual_v2')!.vi).toBe(false)
    expect(ELEVEN_MODELS.find((m) => m.id === 'eleven_v3')).toMatchObject({ vi: true, tags: true })
    expect(ELEVEN_MODELS.find((m) => m.id === ELEVEN_DEFAULT_MODEL)!.vi).toBe(true)
    expect(defaultTts('elevenlabs')).toEqual({ type: 'elevenlabs', voiceId: '', model: ELEVEN_DEFAULT_MODEL })
  })

  it('nhãn giọng ưu tiên tên; model không có tiếng Việt không bị coi là lỗi', () => {
    expect(ttsLabel({ type: 'elevenlabs', voiceId: 'pNInz6obpgDQGcFmaJgB', model: 'eleven_v3', name: 'Adam' })).toBe('ElevenLabs · Adam')
    expect(ttsLabel({ type: 'elevenlabs', voiceId: 'abc', model: 'eleven_v3' })).toBe('ElevenLabs · abc')
    expect(ttsProblem({ type: 'elevenlabs', voiceId: 'abc', model: 'eleven_multilingual_v2' }, { fpt: false, elevenlabs: true, tts: false, vbee: false, viettel: false })).toBeNull()
  })

  it('7 cảm xúc có nhãn Việt; thẻ cảm xúc rỗng với auto / trung tính', () => {
    expect(EMOTIONS.map((e) => e.label)).toEqual(['Bản tin', 'Kịch tích', 'Gấp gáp', 'Hào hứng', 'Ấm áp', 'Nghiêm túc', 'Trung tính'])
    expect(EMOTIONS.map((e) => e.id).sort()).toEqual(VoiceEmotionSchema.options.filter((x) => x !== 'auto').sort())
    expect(emotionTag('excited')).toBe('[excited]')
    expect(emotionTag('auto')).toBe('')
    expect(emotionTag('neutral')).toBe('')
    expect(emotionTag(undefined)).toBe('')
    for (const e of EMOTIONS.filter((x) => x.id !== 'neutral')) expect(emotionTag(e.id)).toMatch(/^\[[a-z ]+\]$/)
  })

  it('cảm xúc → voice_settings: biểu cảm hơn = kém ổn định + style cao; speed 0.7..1.2; v3 làm tròn stability 0 / 0.5 / 1', () => {
    const flash = 'eleven_flash_v2_5'
    expect(elevenVoiceSettings(undefined, flash)).toEqual(elevenVoiceSettings('neutral', flash))
    expect(elevenVoiceSettings('auto', flash)).toEqual(elevenVoiceSettings('neutral', flash))
    expect(elevenVoiceSettings('neutral', flash)).toEqual({ stability: 0.5, similarity_boost: 0.75, style: 0, use_speaker_boost: true, speed: 1 })
    const ex = elevenVoiceSettings('excited', flash)
    const se = elevenVoiceSettings('serious', flash)
    expect(ex.stability).toBeLessThan(se.stability)
    expect(ex.style).toBeGreaterThan(se.style)
    expect(elevenVoiceSettings('urgent', flash).speed!).toBeGreaterThan(1)
    expect(elevenVoiceSettings('dramatic', flash).speed!).toBeLessThan(1)
    for (const e of VoiceEmotionSchema.options as VoiceEmotion[]) {
      for (const m of ELEVEN_MODELS) {
        const s = elevenVoiceSettings(e, m.id)
        if (s.speed !== undefined) expect(s.speed).toBeGreaterThanOrEqual(0.7)
        if (s.speed !== undefined) expect(s.speed).toBeLessThanOrEqual(1.2)
        for (const v of [s.stability, s.similarity_boost, s.style]) expect(v >= 0 && v <= 1).toBe(true)
      }
      expect([0, 0.5, 1]).toContain(elevenVoiceSettings(e, 'eleven_v3').stability)
    }
    expect(elevenVoiceSettings('dramatic', 'eleven_v3').stability).toBe(0)
    expect(elevenVoiceSettings('excited', 'eleven_v3').stability).toBe(0)
    expect(elevenVoiceSettings('news', 'eleven_v3').stability).toBe(0.5)
    expect(elevenVoiceSettings('serious', 'eleven_v3').stability).toBe(1)
    expect(elevenVoiceSettings('news', 'eleven_v3').speed).toBeUndefined()
  })
})

describe('ElevenLabs TTS: thân request theo model', () => {
  it('Flash v2.5 + câu tiếng Việt: language_code vi, previous/next_text, voice_settings theo cảm xúc, không thẻ', async () => {
    const { body, call, client } = await synth('eleven_flash_v2_5', VI, { emotion: 'news', previousText: 'Câu trước.', nextText: 'Câu sau.' })
    expect(call.url).toBe('https://api.elevenlabs.io/v1/text-to-speech/pNInz6obpgDQGcFmaJgB/with-timestamps?output_format=mp3_44100_128')
    expect(call.method).toBe('POST')
    expect(call.headers['xi-api-key']).toBe('k-test')
    expect(body).toEqual({
      text: VI,
      model_id: 'eleven_flash_v2_5',
      voice_settings: elevenVoiceSettings('news', 'eleven_flash_v2_5'),
      language_code: 'vi',
      previous_text: 'Câu trước.',
      next_text: 'Câu sau.',
    })
    expect(client.id).toBe('elevenlabs:eleven_flash_v2_5')
    expect(client.voice).toBe('pNInz6obpgDQGcFmaJgB')
  })

  it('Turbo v2.5 + câu không dấu: không tự gửi language_code; languageCode chỉ định thì gửi', async () => {
    const a = await synth('eleven_turbo_v2_5', 'Breaking news tonight')
    expect(a.body.language_code).toBeUndefined()
    expect(a.body.model_id).toBe('eleven_turbo_v2_5')
    const b = await synth('eleven_turbo_v2_5', 'Breaking news tonight', { languageCode: 'en' })
    expect(b.body.language_code).toBe('en')
  })

  it('v3: thẻ cảm xúc đặt trước câu, stability đã làm tròn, không language_code / previous_text / next_text', async () => {
    const { body } = await synth('eleven_v3', VI, { emotion: 'excited', previousText: 'Câu trước.', nextText: 'Câu sau.', languageCode: 'vi' })
    expect(body).toEqual({ text: `[excited] ${VI}`, model_id: 'eleven_v3', voice_settings: { stability: 0, similarity_boost: 0.75, style: 0.65, use_speaker_boost: false } })
    // trung tính: không thẻ
    const n = await synth('eleven_v3', VI, { emotion: 'neutral' })
    expect(n.body.text).toBe(VI)
  })

  it('Multilingual v2 (không có tiếng Việt): câu Việt → tự đổi sang model mặc định; câu tiếng Anh giữ nguyên model', async () => {
    const vi = await synth('eleven_multilingual_v2', VI, { emotion: 'warm', previousText: 'Trước.' })
    expect(vi.body.model_id).toBe(ELEVEN_DEFAULT_MODEL)
    expect(vi.body.language_code).toBe('vi')
    expect(vi.body.voice_settings).toEqual(elevenVoiceSettings('warm', ELEVEN_DEFAULT_MODEL))
    expect(vi.client.id).toBe(`elevenlabs:${ELEVEN_DEFAULT_MODEL}`)
    const en = await synth('eleven_multilingual_v2', 'Gold prices surge', { previousText: 'Before.' })
    expect(en.body).toEqual({ text: 'Gold prices surge', model_id: 'eleven_multilingual_v2', voice_settings: elevenVoiceSettings(undefined, 'eleven_multilingual_v2'), previous_text: 'Before.' })
    // model trống → model mặc định
    expect((await synth('', VI)).body.model_id).toBe(ELEVEN_DEFAULT_MODEL)
  })

  it('mốc từ: thẻ [..] không thành từ, mốc chữ thật đúng vị trí; không có alignment → không có words', async () => {
    const { res } = await synth('eleven_v3', 'Xin chào bạn', { emotion: 'dramatic' })
    // gửi "[dramatic] Xin chào bạn": "Xin" bắt đầu ở ký tự 11 → 1.1 s
    expect(res.words).toEqual([
      { text: 'Xin', start: 1.1, end: 1.4 },
      { text: 'chào', start: 1.5, end: 1.9 },
      { text: 'bạn', start: 2, end: 2.3 },
    ])
    // thẻ nhiều chữ, dính liền chữ thật
    const multi = await synth('eleven_v3', 'Xin chào', undefined, () => ({ audio_base64: AUDIO, alignment: alignmentFor('[dramatic tone]Xin [sighs] chào') }))
    expect(multi.res.words!.map((w) => w.text)).toEqual(['Xin', 'chào'])
    expect(multi.res.words![0].start).toBe(1.5)
    expect(multi.res.words![1].start).toBe(2.7)
    // model thường: không bỏ ngoặc (model đọc thành tiếng)
    const flash = await synth('eleven_flash_v2_5', '[Nóng] Bão số 3', undefined, (c) => ({ audio_base64: AUDIO, alignment: alignmentFor(String(c.body?.text)) }))
    expect(flash.res.words![0].text).toBe('[Nóng]')
    const none = await synth('eleven_flash_v2_5', VI, undefined, () => ({ audio_base64: AUDIO }))
    expect(none.res.words).toBeUndefined()
    expect(none.res.path.endsWith('out.mp3')).toBe(true)
    expect(await readFile(none.res.path, 'utf8')).toBe('fake-mp3')
  })

  it('lỗi HTTP → lời Việt rõ ràng (401 / hết quota / 402 / 422)', async () => {
    const fail = async (status: number, json: unknown): Promise<string> => {
      const m = mockFetch(() => ({ status, json }))
      const c = elevenLabsTts({ voiceId: 'v', model: 'eleven_flash_v2_5' }, 'k', m.fetch)
      return c.synthesize(VI, join(await tmp(), 'x')).then(
        () => 'ok',
        (e: Error) => e.message,
      )
    }
    expect(await fail(401, { detail: { status: 'invalid_api_key', message: 'Invalid API key' } })).toMatch(/API key không đúng/)
    expect(await fail(401, { detail: { status: 'quota_exceeded', message: 'This request exceeds your quota of 10000.' } })).toMatch(/hết ký tự \(quota\)/)
    expect(await fail(401, { detail: { status: 'missing_permissions', message: 'missing text_to_speech' } })).toMatch(/thiếu quyền/)
    expect(await fail(402, { detail: { status: 'payment_required', message: 'x' } })).toMatch(/gói trả phí/)
    expect(await fail(422, { detail: [{ loc: ['body', 'model_id'], msg: 'invalid model', type: 'value_error' }] })).toMatch(/^ElevenLabs không nhận yêu cầu \(422\).*invalid model/)
    expect(elevenErrorMessage(404, '{"detail":{"status":"voice_not_found","message":"A voice with that ID does not exist"}}')).toMatch(/không tìm thấy giọng/)
    expect(elevenErrorMessage(500, 'boom')).toBe('ElevenLabs lỗi 500: boom')
  })
})

describe('ElevenLabs: danh sách giọng', () => {
  it('regionOf: dấu hiệu Việt + Anh, không nhầm "Việt Nam" / "giọng nam" / "trung tính" / giọng Mỹ miền Nam', () => {
    expect(regionOf({ accent: 'northern', labels: { language: 'vi' } })).toBe('bac')
    expect(regionOf({ description: 'Giọng Hà Nội chuẩn, đọc tin tức' })).toBe('bac')
    expect(regionOf({ name: 'Minh - Hanoi news' })).toBe('bac')
    expect(regionOf({ description: 'giọng miền Trung, Huế' })).toBe('trung')
    expect(regionOf({ accent: 'central vietnamese' })).toBe('trung')
    expect(regionOf({ description: 'Đà Nẵng' })).toBe('trung')
    expect(regionOf({ accent: 'southern', labels: { locale: 'vi-VN' } })).toBe('nam')
    expect(regionOf({ description: 'Giọng Sài Gòn trẻ trung' })).toBe('nam')
    expect(regionOf({ name: 'Lan (HCM)' })).toBe('nam')
    expect(regionOf({ description: 'giọng miền nam ấm' })).toBe('nam')
    expect(regionOf({ description: 'Giọng nam trầm, tiếng Việt Nam, trung tính' })).toBeUndefined()
    expect(regionOf({ accent: 'southern', labels: { language: 'en' } })).toBeUndefined()
    expect(regionOf({ accent: 'american', description: 'deep south US' })).toBeUndefined()
    expect(regionOf({})).toBeUndefined()
    expect(REGION_LABEL).toEqual({ bac: 'Miền Bắc', trung: 'Miền Trung', nam: 'Miền Nam' })
  })

  it('listElevenVoices: GET /v1/voices (cả giọng legacy), giọng của tôi trước, Adam là giọng có sẵn', async () => {
    const m = mockFetch(() => ({
      json: {
        voices: [
          { voice_id: 'pNInz6obpgDQGcFmaJgB', name: 'Adam', category: 'premade', labels: { accent: 'american', gender: 'male', age: 'middle aged', use_case: 'narration' }, preview_url: 'https://x/adam.mp3' },
          {
            voice_id: 'my1',
            name: 'Giọng tôi',
            category: 'cloned',
            labels: { gender: 'female' },
            description: 'Giọng Hà Nội',
            verified_languages: [{ language: 'vi', accent: 'northern', locale: 'vi-VN', preview_url: 'https://x/my1.mp3' }],
          },
          { voice_id: 'lib1', name: 'Nam Sài Gòn', category: 'professional', labels: { accent: 'southern', language: 'vi' } },
        ],
      },
    }))
    const list = await listElevenVoices('k-test', m.fetch)
    expect(m.calls[0].url).toBe('https://api.elevenlabs.io/v1/voices?show_legacy=true')
    expect(m.calls[0].headers['xi-api-key']).toBe('k-test')
    expect(list.map((v) => [v.id, v.source])).toEqual([
      ['my1', 'mine'],
      ['lib1', 'mine'],
      ['pNInz6obpgDQGcFmaJgB', 'premade'],
    ])
    expect(list[0]).toEqual({
      id: 'my1',
      name: 'Giọng tôi',
      source: 'mine',
      gender: 'female',
      accent: 'northern',
      language: 'vi',
      region: 'bac',
      description: 'Giọng Hà Nội',
      previewUrl: 'https://x/my1.mp3',
      category: 'cloned',
    })
    expect(list[1].region).toBe('nam')
    expect(list[2]).toMatchObject({ name: 'Adam', gender: 'male', age: 'middle aged', accent: 'american', useCase: 'narration', previewUrl: 'https://x/adam.mp3' })
    expect(list[2].region).toBeUndefined()
  })

  it('listSharedVoices: GET /v1/shared-voices?language=vi&page_size=…, giọng cộng đồng có ownerId + vùng miền', async () => {
    const m = mockFetch(() => ({
      json: {
        voices: [
          { public_owner_id: 'own1', voice_id: 'sv1', name: 'Thu Hà', accent: 'northern', gender: 'female', age: 'young', language: 'vi', locale: 'vi-VN', use_case: 'news', category: 'professional', description: 'Phát thanh viên', preview_url: 'https://x/sv1.mp3' },
          { public_owner_id: 'own2', voice_id: 'sv2', name: 'Anh Khoa', accent: 'standard', gender: 'male', language: 'vi', description: 'Giọng miền Trung mộc mạc' },
          { public_owner_id: 'own3', voice_id: 'sv3', name: 'Bảo', accent: 'southern', language: 'vi' },
          { voice_id: 'bad' },
        ],
        has_more: false,
      },
    }))
    const list = await listSharedVoices('k-test', { search: ' tin tức ', gender: 'female', pageSize: 500 }, m.fetch)
    const url = new URL(m.calls[0].url)
    expect(url.pathname).toBe('/v1/shared-voices')
    expect(Object.fromEntries(url.searchParams)).toEqual({ language: 'vi', search: 'tin tức', gender: 'female', page_size: '100' })
    expect(list).toHaveLength(3)
    expect(list[0]).toEqual({
      id: 'sv1',
      name: 'Thu Hà',
      source: 'shared',
      gender: 'female',
      age: 'young',
      accent: 'northern',
      language: 'vi',
      region: 'bac',
      description: 'Phát thanh viên',
      previewUrl: 'https://x/sv1.mp3',
      ownerId: 'own1',
      category: 'professional',
      useCase: 'news',
    })
    expect(list.map((v) => v.region)).toEqual(['bac', 'trung', 'nam'])
    // mặc định 30 giọng tiếng Việt; language '' = mọi ngôn ngữ
    await listSharedVoices('k', {}, m.fetch)
    expect(m.calls[1].url).toBe('https://api.elevenlabs.io/v1/shared-voices?language=vi&page_size=30')
    await listSharedVoices('k', { language: '' }, m.fetch)
    expect(m.calls[2].url).toBe('https://api.elevenlabs.io/v1/shared-voices?page_size=30')
  })

  it('addSharedVoice: POST /v1/voices/add/{owner}/{voice} {new_name} → voice_id; đã thêm rồi → id cũ', async () => {
    const m = mockFetch(() => ({ json: { voice_id: 'new-id' } }))
    expect(await addSharedVoice('k-test', { ownerId: 'own1', id: 'sv1', name: 'Thu Hà' }, m.fetch)).toBe('new-id')
    expect(m.calls[0]).toMatchObject({ url: 'https://api.elevenlabs.io/v1/voices/add/own1/sv1', method: 'POST', body: { new_name: 'Thu Hà' } })
    expect(m.calls[0].headers['xi-api-key']).toBe('k-test')
    const dup = mockFetch(() => ({ status: 400, json: { detail: { status: 'voice_already_exists', message: 'Voice already exists in your library' } } }))
    expect(await addSharedVoice('k', { ownerId: 'own1', id: 'sv1', name: 'Thu Hà' }, dup.fetch)).toBe('sv1')
    const paid = mockFetch(() => ({ status: 402, json: { detail: { status: 'payment_required', message: 'Upgrade' } } }))
    await expect(addSharedVoice('k', { ownerId: 'o', id: 'v', name: 'n' }, paid.fetch)).rejects.toThrow(/gói trả phí/)
  })
})

/** TTS giả: chép file wav mẫu, ghi lại số câu đang chạy cùng lúc; style() như ElevenLabs (cảm xúc + model) */
function fakeTts(o: { calls: { text: string; opts?: TtsOptions }[]; delayMs?: number; model?: string; active?: { now: number; max: number } }): TtsClient {
  return {
    id: `fake-tts:${o.model ?? 'm1'}`,
    voice: 'Adam',
    style: (_text, opts) => `${opts?.emotion ?? 'auto'}|${o.model ?? 'm1'}`,
    async synthesize(text, base, signal, opts) {
      o.calls.push({ text, opts })
      if (o.active) {
        o.active.now++
        o.active.max = Math.max(o.active.max, o.active.now)
      }
      try {
        await new Promise<void>((res, rej) => {
          const t = setTimeout(res, o.delayMs ?? 0)
          signal?.addEventListener('abort', () => (clearTimeout(t), rej(new Error('aborted'))), { once: true })
        })
        const out = `${base}.wav`
        await copyFile(wav, out)
        return { path: out }
      } finally {
        if (o.active) o.active.now--
      }
    },
  }
}

describe('voice AI: khoá cache theo cách đọc', () => {
  it('voiceCacheKey: không cảm xúc = khoá cũ; có style → khoá mới; đổi cảm xúc / model → đổi khoá', () => {
    const key = voiceKey(VI)
    expect(voiceCacheKey({ key })).toBe(key)
    expect(voiceCacheKey({ key, style: '' })).toBe(key)
    const flash = elevenLabsTts({ voiceId: 'v', model: 'eleven_flash_v2_5' }, 'k')
    const v3 = elevenLabsTts({ voiceId: 'v', model: 'eleven_v3' }, 'k')
    expect(voiceStyle(flash, { text: VI })).toBe('')
    expect(voiceStyle(flash, { text: VI, emotion: 'auto' })).toBe('')
    const news = voiceStyle(flash, { text: VI, emotion: 'news' })
    expect(news.startsWith('news|eleven_flash_v2_5|')).toBe(true)
    expect(voiceStyle(flash, { text: VI, emotion: 'dramatic' })).not.toBe(news)
    expect(voiceStyle(v3, { text: VI, emotion: 'news' })).not.toBe(news)
    // ngữ cảnh câu trước / sau không đổi khoá
    expect(voiceStyle(flash, { text: VI, emotion: 'news', previousText: 'x', nextText: 'y' })).toBe(news)
    // engine không có style() → khoá theo tên cảm xúc
    expect(voiceStyle({}, { text: VI, emotion: 'warm' })).toBe('warm')
    expect(voiceCacheKey({ key, style: news })).not.toBe(key)
  })

  it('dự án cũ (không cảm xúc) dùng lại; đổi cảm xúc / model → tạo mới; cảm xúc + ngữ cảnh truyền tới TTS', async () => {
    const dir = await tmp()
    // bản tạo từ trước 0.6 (không style)
    await copyFile(wav, join(dir, 'cau-old.wav'))
    const old: VoiceAiManifest = {
      v: 1,
      items: [{ key: voiceKey(VI), text: VI, file: 'cau-old.wav', durationSec: 1.2, engine: 'fake-tts', voice: 'Adam', createdAt: '2026-01-01T00:00:00.000Z' }],
    }
    await writeFile(join(dir, VOICE_AI_MANIFEST), JSON.stringify(old), 'utf8')
    const calls: { text: string; opts?: TtsOptions }[] = []
    const run = (emotion?: VoiceEmotion, model?: string) =>
      generateVoices([{ text: VI, lineId: 's1.l1', emotion, previousText: 'Câu trước.', nextText: 'Câu sau.' }], { dir, tts: fakeTts({ calls, model }), bins, sameVoiceOnly: true })

    let r = await run()
    expect(r).toMatchObject({ created: 0, reused: 1 })
    expect(r.items[0]!.file).toBe('cau-old.wav')
    expect(calls).toHaveLength(0)

    r = await run('news')
    expect(r).toMatchObject({ created: 1, reused: 0 })
    expect(calls[0]).toEqual({ text: VI, opts: { emotion: 'news', previousText: 'Câu trước.', nextText: 'Câu sau.' } })
    expect(r.items[0]).toMatchObject({ emotion: 'news', style: 'news|m1', key: voiceKey(VI) })
    const news = r.items[0]!

    expect(await run('news')).toMatchObject({ created: 0, reused: 1 })
    expect(calls).toHaveLength(1)
    expect((await run('dramatic')).created).toBe(1)
    expect((await run('news', 'm2')).created).toBe(1)
    expect(calls).toHaveLength(3)

    // không chỉ định cảm xúc → vẫn là bản cũ (ưu tiên bản không cảm xúc)
    r = await run()
    expect(r.items[0]!.file).toBe('cau-old.wav')
    // 'auto' = không chỉ định
    expect((await run('auto')).items[0]!.file).toBe('cau-old.wav')
    const m = await readVoiceManifest(dir)
    expect(m.items.map((it) => it.style ?? '')).toEqual(['', 'news|m1', 'dramatic|m1', 'news|m2'])
    expect(m.items.find((it) => it.style === 'news|m1')!.file).toBe(news.file)
    // không file tạm sót lại
    expect((await readdir(dir)).filter((f) => f.startsWith('.'))).toEqual([])
    // chỉ dùng lại (không TTS): khớp theo tên cảm xúc
    const reuse = await generateVoices([{ text: VI, emotion: 'dramatic' }], { dir, tts: null, bins })
    expect(reuse.items[0]!.style).toBe('dramatic|m1')
    // force + cùng cảm xúc → thay đúng bản đó, giữ bản khác
    const f = await generateVoices([{ text: VI, emotion: 'news' }], { dir, tts: fakeTts({ calls }), bins, force: true })
    const after = await readVoiceManifest(dir)
    expect(after.items.filter((it) => it.style === 'news|m1').map((it) => it.file)).toEqual([f.items[0]!.file])
    expect(after.items.some((it) => it.file === news.file)).toBe(false)
    expect((await readdir(dir)).includes(news.file)).toBe(false)
    expect(after.items.some((it) => it.file === 'cau-old.wav')).toBe(true)
  })
})

describe('voice AI: tạo cùng lúc', () => {
  it('tối đa 3 câu cùng lúc, kết quả + onItem đúng thứ tự, câu trùng chỉ tạo một lần', async () => {
    const dir = await tmp()
    const calls: { text: string; opts?: TtsOptions }[] = []
    const active = { now: 0, max: 0 }
    const texts = ['Một hai ba', 'Bốn năm sáu', 'Bảy tám chín', 'Mười mười một', 'Mười hai', 'Một hai ba', 'Mười ba mười bốn', 'Mười lăm']
    const seen: number[] = []
    const r = await generateVoices(
      texts.map((text, i) => ({ text, lineId: `l${i}` })),
      { dir, tts: fakeTts({ calls, delayMs: 60, active }), bins, onItem: (i, n, item) => (expect(n).toBe(texts.length), expect(item?.text).toBe(texts[i]), seen.push(i)) },
    )
    expect(active.max).toBe(3)
    expect(seen).toEqual(texts.map((_, i) => i))
    expect(r.items.map((it) => it?.text)).toEqual(texts)
    expect(r).toMatchObject({ created: 7, reused: 1, errors: [] })
    expect(calls).toHaveLength(7)
    expect(r.items[5]).toBe(r.items[0])
    const m = JSON.parse(await readFile(join(dir, VOICE_AI_MANIFEST), 'utf8')) as VoiceAiManifest
    expect(m.items).toHaveLength(7)
    expect((await readdir(dir)).filter((f) => f.startsWith('.'))).toEqual([])
  })

  it('hai lượt tạo cùng lúc vào một thư mục: manifest giữ đủ câu của cả hai', async () => {
    const dir = await tmp()
    const calls: { text: string; opts?: TtsOptions }[] = []
    const a = ['Câu A một', 'Câu A hai', 'Câu A ba', 'Câu A bốn']
    const b = ['Câu B một', 'Câu B hai', 'Câu B ba']
    const [ra, rb] = await Promise.all([
      generateVoices(a.map((text) => ({ text })), { dir, tts: fakeTts({ calls, delayMs: 30 }), bins }),
      generateVoices(b.map((text) => ({ text, emotion: 'urgent' as const })), { dir, tts: fakeTts({ calls, delayMs: 20 }), bins }),
    ])
    expect(ra.created + rb.created).toBe(7)
    const m = await readVoiceManifest(dir)
    expect(m.items.map((it) => it.text).sort()).toEqual([...a, ...b].sort())
    expect((await readdir(dir)).filter((f) => f.startsWith('.'))).toEqual([])
  })

  it('huỷ giữa chừng → dừng, giữ câu đã xong, không sót file tạm', async () => {
    const dir = await tmp()
    const calls: { text: string; opts?: TtsOptions }[] = []
    const ctrl = new AbortController()
    const texts = Array.from({ length: 9 }, (_, i) => `Câu số ${i + 1} của bản tin`)
    let doneCount = 0
    const p = generateVoices(
      texts.map((text) => ({ text })),
      { dir, tts: fakeTts({ calls, delayMs: 80 }), bins, signal: ctrl.signal, onItem: (_i, _n, item) => item && ++doneCount === 3 && ctrl.abort() },
    )
    await expect(p).rejects.toThrow()
    expect(calls.length).toBeLessThan(texts.length)
    const m = await readVoiceManifest(dir)
    expect(m.items.length).toBeGreaterThanOrEqual(3)
    expect(m.items.length).toBeLessThan(texts.length)
    expect((await readdir(dir)).filter((f) => f.startsWith('.'))).toEqual([])
  })
})
