/**
 * KIỂM TRA KẾT NỐI AI (0.8) — gọi thật từng dịch vụ đã cấu hình bằng lệnh miễn phí / gần như miễn phí:
 *  - Claude: 1 câu trả lời 1 từ (~0,0001 USD) — key đúng, có quyền dùng model, còn hạn mức;
 *  - Vbee: lấy danh sách giọng (miễn phí) + giọng đang chọn có trong tài khoản; ElevenLabs: danh sách giọng;
 *  - Replicate: thông tin tài khoản + model (miễn phí, không tạo video); Seedance: hỏi 1 task không có (401 = khoá sai);
 *  - Pexels / Pixabay: tìm 1 kết quả; ComfyUI / máy local: hỏi trạng thái;
 *  - whisper.cpp: file chạy + model có trên máy.
 * Chỗ nào bật được bằng một nút thì kèm `fix`.
 * Mọi phụ thuộc tiêm vào (test không gọi mạng); khoá không bao giờ rời tiến trình chính.
 */
import { existsSync } from 'node:fs'
import { basename } from 'node:path'
import type { AiHealth, HealthFix, HealthItem, HealthState } from '@shared/ai-health'
import type { AppSettings, SecretName } from '@shared/schema/settings'
import { checkSeedanceKey } from './providers/seedance'
import { checkSeevioKey } from './providers/seevio'
import { seedanceVia } from '@shared/seedance'

export interface HealthDeps {
  settings: AppSettings
  secret(name: SecretName): string | null
  fetchImpl?: typeof fetch
  testClaude(key: string, model: string): Promise<{ ok: boolean; message: string }>
  vbeeVoices(auth: { token: string; appId: string }): Promise<{ value: string; label: string }[]>
  elevenVoices(key: string): Promise<unknown[]>
  detectWhisper(): { binaryPath: string; modelPath: string } | null
  exists?(path: string): boolean
}

const TIMEOUT = 15_000
const trimSlash = (u: string): string => u.replace(/\/+$/, '')
const short = (e: unknown): string => (e instanceof Error ? e.message : String(e)).split('\n')[0].slice(0, 180)

async function getJson(d: HealthDeps, url: string, headers: Record<string, string> = {}): Promise<{ status: number; json: unknown }> {
  const res = await (d.fetchImpl ?? fetch)(url, { headers: { accept: 'application/json', ...headers }, signal: AbortSignal.timeout(TIMEOUT) })
  const text = await res.text()
  let json: unknown = null
  try {
    json = JSON.parse(text)
  } catch {
    json = text.slice(0, 200)
  }
  return { status: res.status, json }
}

/** máy local / tương thích OpenAI: GET /models */
async function openAiModels(d: HealthDeps, baseUrl: string, key: string | null): Promise<{ state: HealthState; message: string }> {
  try {
    const r = await getJson(d, `${trimSlash(baseUrl)}/models`, key ? { Authorization: `Bearer ${key}` } : {})
    if (r.status === 401 || r.status === 403) return { state: 'error', message: `${baseUrl} từ chối API key (${r.status})` }
    if (r.status >= 400) return { state: 'error', message: `${baseUrl} trả lỗi ${r.status}` }
    return { state: 'ok', message: `Kết nối được ${baseUrl}` }
  } catch (e) {
    return { state: 'error', message: `Không kết nối được ${baseUrl} (${short(e)})` }
  }
}

/** Kiểm tra tất cả + tính liên kết */
export async function checkAiHealth(d: HealthDeps): Promise<AiHealth> {
  const P = d.settings.providers
  const exists = d.exists ?? existsSync
  const items: HealthItem[] = []
  const add = (id: string, label: string, state: HealthState, message: string, fix?: HealthFix): HealthItem => {
    const it: HealthItem = { id, label, state, message, ...(fix ? { fix } : {}) }
    items.push(it)
    return it
  }

  // ── chạy song song các lệnh mạng ──
  const claudeKey = d.secret('anthropic')
  const claudeModel = P.llm.type === 'anthropic' ? P.llm.model : P.vision?.type === 'anthropic' ? P.vision.model : 'claude-opus-5-5'
  const needClaude = P.llm.type === 'anthropic' || P.vision?.type === 'anthropic' || Boolean(claudeKey)
  const claudeP = needClaude && claudeKey ? d.testClaude(claudeKey, claudeModel).catch((e) => ({ ok: false, message: short(e) })) : Promise.resolve(null)

  const tts = P.tts
  const ttsP = (async (): Promise<{ state: HealthState; message: string }> => {
    if (tts.type === 'none') return { state: 'off', message: 'Không dùng. Giọng CapCut vẫn chạy bình thường.' }
    if (tts.type === 'vbee') {
      const token = d.secret('vbee')
      const appId = d.secret('vbeeApp')
      if (!token || !appId) return { state: 'error', message: 'Thiếu token hoặc App ID của Vbee' }
      try {
        const voices = await d.vbeeVoices({ token, appId })
        const mine = voices.find((v) => v.value === tts.voice.trim())
        if (!voices.length) return { state: 'warn', message: 'Vbee nhận khoá nhưng tài khoản chưa có giọng tiếng Việt nào' }
        return mine
          ? { state: 'ok', message: `${voices.length} giọng, đang dùng «${mine.label}»` }
          : { state: 'warn', message: `Vbee chạy được, nhưng giọng «${tts.voice}» không có trong tài khoản. Chọn lại ở mục Giọng đọc.` }
      } catch (e) {
        return { state: 'error', message: short(e) }
      }
    }
    if (tts.type === 'elevenlabs') {
      const key = d.secret('elevenlabs')
      if (!key) return { state: 'error', message: 'Chưa dán khoá ElevenLabs' }
      try {
        const v = await d.elevenVoices(key)
        return { state: 'ok', message: `${v.length} giọng trong tài khoản` }
      } catch (e) {
        return { state: 'error', message: short(e) }
      }
    }
    if (tts.type === 'fpt' || tts.type === 'viettel') {
      const key = d.secret(tts.type)
      return key ? { state: 'ok', message: `Đã có khoá ${tts.type === 'fpt' ? 'FPT.AI' : 'Viettel AI'} (bấm «Đọc thử» ở Giọng đọc để nghe)` } : { state: 'error', message: `Thiếu khoá ${tts.type === 'fpt' ? 'FPT.AI' : 'Viettel AI'}` }
    }
    if (tts.type === 'openai-compatible') return openAiModels(d, tts.baseUrl, d.secret('tts'))
    return { state: 'ok', message: 'Giọng máy (có sẵn trong hệ điều hành)' }
  })()

  const rep = P.footage.replicate
  const repP = (async (): Promise<{ state: HealthState; message: string } | null> => {
    if (!rep?.enabled) return null
    const token = d.secret('replicate')
    if (!token) return { state: 'error', message: 'Đã bật nhưng chưa dán khoá Replicate' }
    try {
      const auth = { Authorization: `Bearer ${token}` }
      const acc = await getJson(d, 'https://api.replicate.com/v1/account', auth)
      if (acc.status === 401) return { state: 'error', message: 'Replicate không nhận khoá này (401). Tạo khoá mới ở replicate.com/account/api-tokens.' }
      if (acc.status >= 400) return { state: 'error', message: `Replicate lỗi ${acc.status}` }
      const user = (acc.json as { username?: string })?.username
      const model = await getJson(d, `https://api.replicate.com/v1/models/${rep.model}`, auth)
      if (model.status === 404) return { state: 'error', message: `Replicate chạy được${user ? ` (${user})` : ''}, nhưng không có bản «${rep.model}»` }
      return { state: 'ok', message: `Chạy được${user ? ` (${user})` : ''}, bản ${rep.model}, tối đa ${rep.maxPerRun} clip mỗi lượt` }
    } catch (e) {
      return { state: 'error', message: `Không kết nối được Replicate (${short(e)})` }
    }
  })()

  const sd = P.footage.seedance
  const sdP = (async (): Promise<{ state: HealthState; message: string } | null> => {
    if (!sd?.enabled) return null
    const key = d.secret('seedance')
    if (!key) return { state: 'error', message: `Đã bật nhưng thiếu khoá Seedance (${sd.via === 'seevio' ? 'Seevio' : 'BytePlus ModelArk hoặc Seevio'})` }
    const o = { model: sd.model, ...(sd.baseUrl ? { baseUrl: sd.baseUrl } : {}), ...(d.fetchImpl ? { fetchImpl: d.fetchImpl } : {}) }
    const r = seedanceVia(sd, key) === 'seevio' ? await checkSeevioKey(key, o) : await checkSeedanceKey(key, o)
    return r.state === 'ok' ? { ...r, message: `${r.message}, tối đa ${sd.maxPerRun} clip mỗi lượt` } : r
  })()

  const stockP = (async (): Promise<{ id: string; label: string; state: HealthState; message: string }[]> => {
    const out: { id: string; label: string; state: HealthState; message: string }[] = []
    if (P.footage.pexels.enabled) {
      const key = d.secret('pexels')
      if (!key) out.push({ id: 'pexels', label: 'Pexels', state: 'error', message: 'Đã bật nhưng chưa dán khoá' })
      else
        try {
          const r = await getJson(d, 'https://api.pexels.com/v1/search?query=kitchen&per_page=1', { Authorization: key })
          out.push(r.status < 400 ? { id: 'pexels', label: 'Pexels', state: 'ok', message: 'Chạy được' } : { id: 'pexels', label: 'Pexels', state: 'error', message: `Pexels từ chối (${r.status})` })
        } catch (e) {
          out.push({ id: 'pexels', label: 'Pexels', state: 'error', message: short(e) })
        }
    }
    if (P.footage.pixabay?.enabled) {
      const key = d.secret('pixabay')
      if (!key) out.push({ id: 'pixabay', label: 'Pixabay', state: 'error', message: 'Đã bật nhưng chưa dán khoá' })
      else
        try {
          const r = await getJson(d, `https://pixabay.com/api/videos/?key=${encodeURIComponent(key)}&q=kitchen&per_page=3`)
          out.push(r.status < 400 ? { id: 'pixabay', label: 'Pixabay', state: 'ok', message: 'Chạy được' } : { id: 'pixabay', label: 'Pixabay', state: 'error', message: `Pixabay từ chối (${r.status})` })
        } catch (e) {
          out.push({ id: 'pixabay', label: 'Pixabay', state: 'error', message: short(e) })
        }
    }
    if (P.footage.comfyui?.enabled) {
      try {
        const r = await getJson(d, `${trimSlash(P.footage.comfyui.baseUrl)}/system_stats`)
        const wf = P.footage.comfyui.workflowPath
        out.push(
          r.status >= 400
            ? { id: 'comfyui', label: 'ComfyUI', state: 'error', message: `ComfyUI trả lỗi ${r.status}` }
            : !wf || !exists(wf)
              ? { id: 'comfyui', label: 'ComfyUI', state: 'warn', message: 'ComfyUI đang chạy nhưng chưa chọn file workflow' }
              : { id: 'comfyui', label: 'ComfyUI', state: 'ok', message: `ComfyUI OK — workflow ${basename(wf)}` },
        )
      } catch (e) {
        out.push({ id: 'comfyui', label: 'ComfyUI', state: 'error', message: `ComfyUI chưa chạy ở ${P.footage.comfyui.baseUrl} (${short(e)})` })
      }
    }
    if (P.footage.image.type === 'openai-compatible') {
      const r = await openAiModels(d, P.footage.image.baseUrl, d.secret('image'))
      out.push({ id: 'image', label: 'Ảnh AI', ...r })
    }
    return out
  })()

  const llmLocalP = P.llm.type === 'openai-compatible' ? openAiModels(d, P.llm.baseUrl, d.secret('llm')) : Promise.resolve(null)
  const visionLocalP = P.vision?.type === 'openai-compatible' ? openAiModels(d, P.vision.baseUrl, d.secret('vision')) : Promise.resolve(null)
  const [claude, ttsR, repR, sdR, stock, llmLocal, visionLocal] = await Promise.all([claudeP, ttsP, repP, sdP, stockP, llmLocalP, visionLocalP])

  // ── Claude / LLM ──
  const claudeOk = Boolean(claude?.ok)
  if (P.llm.type === 'anthropic') add('claude', 'Claude (viết kịch bản, học clip mẫu)', !claudeKey ? 'error' : claudeOk ? 'ok' : 'error', !claudeKey ? 'Chưa dán khoá Claude' : claude!.message)
  else if (P.llm.type === 'openai-compatible') add('claude', 'AI viết kịch bản', llmLocal!.state, llmLocal!.message)
  else add('claude', 'Claude (viết kịch bản, học clip mẫu)', claudeOk ? 'warn' : 'off', claudeOk ? 'Đã có khoá nhưng đang tắt. Chọn Claude ở mục ngay dưới để AI viết kịch bản.' : 'Đang tắt nên bạn phải tự viết kịch bản.')

  // ── AI thị giác ──
  const v = P.vision
  if (v?.type === 'anthropic') add('vision', 'Xem hình trong source', !claudeKey ? 'error' : claudeOk ? 'ok' : 'error', !claudeKey ? 'Chưa dán khoá Claude' : claudeOk ? 'Dùng chung khoá Claude' : `Khoá Claude lỗi: ${claude?.message ?? ''}`)
  else if (v?.type === 'openai-compatible') add('vision', 'Xem hình trong source', visionLocal!.state, visionLocal!.message)
  else add('vision', 'Xem hình trong source', claudeOk ? 'warn' : 'off', 'Đang tắt nên cảnh ghép theo tên file, dễ lệch lời.', claudeOk ? 'vision-claude' : undefined)

  // ── Nhận lời nói ──
  const a = P.asr
  const found = a.type === 'whisper-cpp' && a.binaryPath && a.modelPath && exists(a.binaryPath) && exists(a.modelPath) ? null : d.detectWhisper()
  if (a.type === 'whisper-cpp') {
    if (a.binaryPath && a.modelPath && exists(a.binaryPath) && exists(a.modelPath)) {
      add('asr', 'Nghe lời trong clip', 'ok', 'Chạy ngay trên máy, không mất phí')
    } else add('asr', 'Nghe lời trong clip', 'error', found ? 'File cũ không còn, nhưng máy có sẵn một bản khác.' : 'Không thấy file của bộ nghe. Cài lại ở mục Nghe lời nói trong clip.', found ? 'asr-whisper' : undefined)
  } else if (a.type === 'openai-compatible') {
    const r = await openAiModels(d, a.baseUrl, d.secret('asr'))
    add('asr', 'Nghe lời trong clip', r.state, r.message)
  } else add('asr', 'Nghe lời trong clip', 'warn', found ? 'Đang tắt dù máy đã cài sẵn. Tắt thì không cắt được livestream và chữ chạy không khớp lời.' : 'Chưa cài. Cài một lần ở mục Nghe lời nói trong clip, miễn phí.', found ? 'asr-whisper' : undefined)

  // ── giọng đọc, footage ──
  add('tts', 'Giọng đọc ngoài CapCut', ttsR.state, ttsR.message)
  if (sdR) add('seedance', 'Video AI (Seedance)', sdR.state, sdR.message)
  if (repR) add('replicate', 'Video AI (Replicate)', repR.state, repR.message)
  for (const s of stock) add(s.id, s.label, s.state, s.message)

  return { items, checkedAt: new Date().toISOString() }
}
