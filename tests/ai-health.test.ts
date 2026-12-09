/**
 * Kiểm tra kết nối AI (0.8): gọi đúng dịch vụ đã cấu hình, báo lỗi rõ, tính liên kết + cách nối một chạm.
 * Không gọi mạng (fetch giả, Claude / Vbee giả).
 */
import { describe, expect, it } from 'vitest'
import { applyHealthFix } from '@shared/ai-health'
import { DEFAULT_SETTINGS, type AppSettings, type SecretName } from '@shared/schema/settings'
import { checkAiHealth, type HealthDeps } from '../src/main/ai/health'

const WHISPER = { binaryPath: '/opt/whisper-cli', modelPath: '/opt/ggml-large-v3-turbo.bin' }

/** cài đặt giống máy người dùng: Claude + Vbee + Replicate, AI thị giác & nhận lời nói đang tắt */
function userSettings(): AppSettings {
  const s = structuredClone(DEFAULT_SETTINGS)
  s.providers.llm = { type: 'anthropic', model: 'claude-opus-5-5', effort: 'medium' }
  s.providers.vision = { type: 'none' }
  s.providers.asr = { type: 'none' }
  s.providers.tts = { ...(s.providers.tts as object), type: 'vbee', voice: 'sg_female_thaotrinh_full_44k-phg' } as AppSettings['providers']['tts']
  s.providers.footage.replicate = { enabled: true, model: 'bytedance/seedance-1-lite', maxPerRun: 6 } as AppSettings['providers']['footage']['replicate']
  return s
}

function deps(settings: AppSettings, keys: Partial<Record<SecretName, string>>, over: Partial<HealthDeps> = {}): HealthDeps & { urls: string[] } {
  const urls: string[] = []
  const fetchImpl = (async (url: string) => {
    urls.push(url)
    const body = url.includes('/account') ? { username: 'nsv' } : url.includes('/models/') ? { name: 'seedance-1-lite' } : {}
    return new Response(JSON.stringify(body), { status: 200 })
  }) as unknown as typeof fetch
  return {
    urls,
    settings,
    secret: (n) => keys[n] ?? null,
    fetchImpl,
    testClaude: async (_k, m) => ({ ok: true, message: `Đã kết nối Claude (${m}).` }),
    vbeeVoices: async () => [{ value: 'sg_female_thaotrinh_full_44k-phg', label: 'Thảo Trinh' }, { value: 'hn_male_manhdung_news_48k-fhg', label: 'Mạnh Dũng' }],
    elevenVoices: async () => [],
    detectWhisper: () => WHISPER,
    exists: () => true,
    ...over,
  }
}

describe('kiểm tra kết nối AI', () => {
  it('máy của bạn: Claude / Vbee / Replicate chạy; AI thị giác + whisper chưa nối → có nút nối', async () => {
    const d = deps(userSettings(), { anthropic: 'sk-ant', vbee: 't', vbeeApp: 'a', replicate: 'r8' })
    const h = await checkAiHealth(d)
    const st = Object.fromEntries(h.items.map((i) => [i.id, i.state]))
    expect(st).toMatchObject({ claude: 'ok', vision: 'warn', asr: 'warn', tts: 'ok', replicate: 'ok' })
    expect(h.items.find((i) => i.id === 'tts')?.message).toMatch(/Thảo Trinh/)
    expect(h.items.find((i) => i.id === 'replicate')?.message).toMatch(/nsv.*seedance-1-lite.*6 clip/)
    expect(d.urls).toEqual(['https://api.replicate.com/v1/account', 'https://api.replicate.com/v1/models/bytedance/seedance-1-lite'])
    const link = (from: string, to: string) => h.links.find((l) => l.from === from && l.to === to)
    expect(link('claude', 'brain')?.state).toBe('ok')
    expect(link('claude', 'vision')).toMatchObject({ state: 'warn', fix: 'vision-claude' })
    expect(link('tts', 'asr')).toMatchObject({ state: 'warn', fix: 'asr-whisper' })
    expect(link('asr', 'brain')).toMatchObject({ state: 'warn', fix: 'asr-whisper' })
    expect(link('footage', 'brain')).toMatchObject({ state: 'ok' })
    expect(link('footage', 'brain')?.label).toMatch(/Replicate/)
  })

  it('nối một chạm → kiểm tra lại: mọi liên kết xanh', async () => {
    const s = userSettings()
    expect(applyHealthFix(s, 'vision-claude', null)).toBe(true)
    expect(applyHealthFix(s, 'asr-whisper', WHISPER)).toBe(true)
    expect(applyHealthFix(s, 'vision-claude', null)).toBe(false) // đã nối rồi
    expect(s.providers.vision).toEqual({ type: 'anthropic', model: 'claude-haiku-5-5' })
    expect(s.providers.asr).toEqual({ type: 'whisper-cpp', ...WHISPER, language: 'vi' })
    const h = await checkAiHealth(deps(s, { anthropic: 'sk-ant', vbee: 't', vbeeApp: 'a', replicate: 'r8' }))
    expect(h.items.every((i) => i.state === 'ok')).toBe(true)
    expect(h.links.every((l) => l.state === 'ok')).toBe(true)
  })

  it('lỗi thật được báo rõ: khoá Claude sai, giọng không có trong tài khoản, token Replicate bị từ chối, thiếu khoá', async () => {
    const s = userSettings()
    s.providers.tts = { ...s.providers.tts, voice: 'giong_cu' } as AppSettings['providers']['tts']
    const d = deps(s, { anthropic: 'sk-sai', vbee: 't', vbeeApp: 'a', replicate: 'r8' }, {
      testClaude: async () => ({ ok: false, message: 'API key không đúng hoặc đã bị thu hồi.' }),
      fetchImpl: (async () => new Response('{}', { status: 401 })) as unknown as typeof fetch,
    })
    const h = await checkAiHealth(d)
    const by = (id: string) => h.items.find((i) => i.id === id)!
    expect(by('claude')).toMatchObject({ state: 'error', message: 'API key không đúng hoặc đã bị thu hồi.' })
    expect(by('vision').fix).toBeUndefined() // Claude lỗi → không gợi ý nối vào Claude
    expect(by('tts')).toMatchObject({ state: 'warn' })
    expect(by('tts').message).toMatch(/giong_cu.*không có trong tài khoản/)
    expect(by('replicate')).toMatchObject({ state: 'error' })
    expect(by('replicate').message).toMatch(/401/)
    expect(h.links.find((l) => l.from === 'footage')?.state).toBe('error')

    const none = await checkAiHealth(deps(userSettings(), {}))
    expect(none.items.find((i) => i.id === 'claude')).toMatchObject({ state: 'error', message: 'Thiếu API key Claude' })
    expect(none.items.find((i) => i.id === 'tts')).toMatchObject({ state: 'error', message: 'Thiếu token hoặc App ID của Vbee' })
  })

  it('whisper đã bật nhưng file bị xoá → báo lỗi + tìm bản khác trên máy', async () => {
    const s = userSettings()
    s.providers.asr = { type: 'whisper-cpp', binaryPath: '/cu/whisper', modelPath: '/cu/model.bin', language: 'vi' }
    const h = await checkAiHealth(deps(s, { anthropic: 'k', vbee: 't', vbeeApp: 'a', replicate: 'r' }, { exists: (p) => p.startsWith('/opt') }))
    expect(h.items.find((i) => i.id === 'asr')).toMatchObject({ state: 'error', fix: 'asr-whisper' })
    expect(applyHealthFix(s, 'asr-whisper', WHISPER)).toBe(true)
    expect(s.providers.asr).toMatchObject({ binaryPath: WHISPER.binaryPath, language: 'vi' })
  })
})
