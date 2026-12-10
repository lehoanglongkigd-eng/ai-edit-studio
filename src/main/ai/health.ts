/**
 * KIỂM TRA KẾT NỐI AI (0.8) — gọi thật từng dịch vụ đã cấu hình bằng lệnh miễn phí / gần như miễn phí:
 *  - Claude: 1 câu trả lời 1 từ (~0,0001 USD) — key đúng, có quyền dùng model, còn hạn mức;
 *  - Vbee: lấy danh sách giọng (miễn phí) + giọng đang chọn có trong tài khoản; ElevenLabs: danh sách giọng;
 *  - Replicate: thông tin tài khoản + model (miễn phí, không tạo video); Seedance: hỏi 1 task không có (401 = khoá sai);
 *  - Pexels / Pixabay: tìm 1 kết quả; ComfyUI / máy local: hỏi trạng thái;
 *  - whisper.cpp: file chạy + model có trên máy.
 * Kèm «liên kết»: AI nào đang nối với AI nào (Claude → AI thị giác, giọng Vbee → whisper lấy mốc từng chữ, bộ não →
 * Replicate lấp cảnh thiếu B-roll…) — chỗ còn đứt có cách nối một chạm (`fix`).
 * Mọi phụ thuộc tiêm vào (test không gọi mạng); khoá không bao giờ rời tiến trình chính.
 */
import { existsSync } from 'node:fs'
import { basename } from 'node:path'
import type { AiHealth, HealthFix, HealthItem, HealthLink, HealthState } from '@shared/ai-health'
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
    if (tts.type === 'none') return { state: 'off', message: 'Chưa chọn giọng đọc — video chỉ có voice bạn thu sẵn' }
    if (tts.type === 'vbee') {
      const token = d.secret('vbee')
      const appId = d.secret('vbeeApp')
      if (!token || !appId) return { state: 'error', message: 'Thiếu token hoặc App ID của Vbee' }
      try {
        const voices = await d.vbeeVoices({ token, appId })
        const mine = voices.find((v) => v.value === tts.voice.trim())
        if (!voices.length) return { state: 'warn', message: 'Vbee nhận khoá nhưng tài khoản chưa có giọng tiếng Việt nào' }
        return mine
          ? { state: 'ok', message: `Vbee OK — ${voices.length} giọng, đang dùng «${mine.label}»` }
          : { state: 'warn', message: `Vbee OK (${voices.length} giọng) nhưng mã giọng «${tts.voice}» không có trong tài khoản — chọn lại giọng ở Giọng đọc` }
      } catch (e) {
        return { state: 'error', message: short(e) }
      }
    }
    if (tts.type === 'elevenlabs') {
      const key = d.secret('elevenlabs')
      if (!key) return { state: 'error', message: 'Thiếu API key ElevenLabs' }
      try {
        const v = await d.elevenVoices(key)
        return { state: 'ok', message: `ElevenLabs OK — ${v.length} giọng trong tài khoản` }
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
    if (!token) return { state: 'error', message: 'Đã bật nhưng thiếu API token Replicate' }
    try {
      const auth = { Authorization: `Bearer ${token}` }
      const acc = await getJson(d, 'https://api.replicate.com/v1/account', auth)
      if (acc.status === 401) return { state: 'error', message: 'Replicate từ chối token (401) — tạo token mới ở replicate.com/account/api-tokens' }
      if (acc.status >= 400) return { state: 'error', message: `Replicate lỗi ${acc.status}` }
      const user = (acc.json as { username?: string })?.username
      const model = await getJson(d, `https://api.replicate.com/v1/models/${rep.model}`, auth)
      if (model.status === 404) return { state: 'error', message: `Replicate OK${user ? ` (${user})` : ''} nhưng không có model «${rep.model}»` }
      return { state: 'ok', message: `Replicate OK${user ? ` (${user})` : ''} — model ${rep.model}, tối đa ${rep.maxPerRun} clip / lần dựng` }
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
    return r.state === 'ok' ? { ...r, message: `${r.message} · tối đa ${sd.maxPerRun} clip / lần dựng` } : r
  })()

  const stockP = (async (): Promise<{ id: string; label: string; state: HealthState; message: string }[]> => {
    const out: { id: string; label: string; state: HealthState; message: string }[] = []
    if (P.footage.pexels.enabled) {
      const key = d.secret('pexels')
      if (!key) out.push({ id: 'pexels', label: 'Pexels', state: 'error', message: 'Đã bật nhưng thiếu API key' })
      else
        try {
          const r = await getJson(d, 'https://api.pexels.com/v1/search?query=kitchen&per_page=1', { Authorization: key })
          out.push(r.status < 400 ? { id: 'pexels', label: 'Pexels', state: 'ok', message: 'Pexels OK' } : { id: 'pexels', label: 'Pexels', state: 'error', message: `Pexels từ chối (${r.status})` })
        } catch (e) {
          out.push({ id: 'pexels', label: 'Pexels', state: 'error', message: short(e) })
        }
    }
    if (P.footage.pixabay?.enabled) {
      const key = d.secret('pixabay')
      if (!key) out.push({ id: 'pixabay', label: 'Pixabay', state: 'error', message: 'Đã bật nhưng thiếu API key' })
      else
        try {
          const r = await getJson(d, `https://pixabay.com/api/videos/?key=${encodeURIComponent(key)}&q=kitchen&per_page=3`)
          out.push(r.status < 400 ? { id: 'pixabay', label: 'Pixabay', state: 'ok', message: 'Pixabay OK' } : { id: 'pixabay', label: 'Pixabay', state: 'error', message: `Pixabay từ chối (${r.status})` })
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
      out.push({ id: 'image', label: 'AI tạo ảnh', ...r })
    }
    return out
  })()

  const llmLocalP = P.llm.type === 'openai-compatible' ? openAiModels(d, P.llm.baseUrl, d.secret('llm')) : Promise.resolve(null)
  const visionLocalP = P.vision?.type === 'openai-compatible' ? openAiModels(d, P.vision.baseUrl, d.secret('vision')) : Promise.resolve(null)
  const [claude, ttsR, repR, sdR, stock, llmLocal, visionLocal] = await Promise.all([claudeP, ttsP, repP, sdP, stockP, llmLocalP, visionLocalP])

  // ── Claude / LLM ──
  const claudeOk = Boolean(claude?.ok)
  if (P.llm.type === 'anthropic') add('claude', 'Claude (đạo diễn, viết kịch bản, học mẫu)', !claudeKey ? 'error' : claudeOk ? 'ok' : 'error', !claudeKey ? 'Thiếu API key Claude' : claude!.message)
  else if (P.llm.type === 'openai-compatible') add('claude', 'LLM local / tương thích OpenAI', llmLocal!.state, llmLocal!.message)
  else add('claude', 'Claude / LLM', claudeOk ? 'warn' : 'off', claudeOk ? 'Đã có khoá Claude nhưng đang chọn «Không (từ khoá)» — bật Claude (API) để AI đọc hiểu kịch bản' : 'Chưa bật — app dựng theo từ khoá')

  // ── AI thị giác ──
  const v = P.vision
  if (v?.type === 'anthropic') add('vision', 'AI thị giác', !claudeKey ? 'error' : claudeOk ? 'ok' : 'error', !claudeKey ? 'Thiếu API key Claude' : claudeOk ? `Dùng chung khoá Claude (${v.model})` : `Khoá Claude lỗi: ${claude?.message ?? ''}`)
  else if (v?.type === 'openai-compatible') add('vision', 'AI thị giác (local)', visionLocal!.state, visionLocal!.message)
  else add('vision', 'AI thị giác', claudeOk ? 'warn' : 'off', claudeOk ? 'Đang tắt → media khớp theo TÊN FILE. Bật để Claude nhìn nội dung từng clip (dùng chung khoá Claude)' : 'Đang tắt — media khớp theo tên file', claudeOk ? 'vision-claude' : undefined)

  // ── Nhận lời nói ──
  const a = P.asr
  const found = a.type === 'whisper-cpp' && a.binaryPath && a.modelPath && exists(a.binaryPath) && exists(a.modelPath) ? null : d.detectWhisper()
  let asrOk = false
  if (a.type === 'whisper-cpp') {
    if (a.binaryPath && a.modelPath && exists(a.binaryPath) && exists(a.modelPath)) {
      asrOk = true
      add('asr', 'Nhận lời nói (whisper.cpp)', 'ok', `whisper.cpp + model ${basename(a.modelPath)} (chạy trên máy, miễn phí)`)
    } else add('asr', 'Nhận lời nói (whisper.cpp)', 'error', found ? 'Đường dẫn cũ không còn — đã tìm thấy whisper.cpp khác trên máy' : 'Không thấy file whisper.cpp / model', found ? 'asr-whisper' : undefined)
  } else if (a.type === 'openai-compatible') {
    const r = await openAiModels(d, a.baseUrl, d.secret('asr'))
    asrOk = r.state === 'ok'
    add('asr', 'Nhận lời nói (API)', r.state, r.message)
  } else add('asr', 'Nhận lời nói', 'warn', found ? 'Đang tắt dù whisper.cpp đã có trên máy → không nghe được lời trong clip, phụ đề chỉ ước lượng' : 'Đang tắt — cài whisper.cpp ở mục Nhận lời nói (tải 1 lần, miễn phí)', found ? 'asr-whisper' : undefined)

  // ── giọng đọc, footage ──
  add('tts', 'Giọng đọc AI', ttsR.state, ttsR.message)
  if (sdR) add('seedance', 'Video AI (Seedance)', sdR.state, sdR.message)
  if (repR) add('replicate', 'Video AI (Replicate)', repR.state, repR.message)
  for (const s of stock) add(s.id, s.label, s.state, s.message)

  // ── LIÊN KẾT ──
  const links: HealthLink[] = []
  const link = (from: string, to: string, label: string, state: HealthState, message: string, fix?: HealthFix): void => void links.push({ from, to, label, state, message, ...(fix ? { fix } : {}) })
  const brainOk = (P.llm.type === 'anthropic' && claudeOk) || (P.llm.type === 'openai-compatible' && llmLocal?.state === 'ok')
  link('claude', 'brain', 'Claude → đạo diễn dựng video, Edit theo mẫu, Montage, Mẫu nhanh', brainOk ? 'ok' : 'warn', brainOk ? 'Claude đọc kịch bản, chọn lần quay, viết tít, học kiểu edit từ clip mẫu' : 'Chưa có Claude → dựng bằng bộ não offline (từ khoá, không hiểu nội dung)')
  link('claude', 'vision', 'Claude → AI thị giác (khớp hình theo nội dung)', v?.type && v.type !== 'none' ? (items.find((i) => i.id === 'vision')?.state ?? 'warn') : claudeOk ? 'warn' : 'off', v?.type && v.type !== 'none' ? 'Media được nhìn nội dung trước khi ghép vào câu kịch bản' : 'Chưa nối — media ghép theo tên file', !v || v.type === 'none' ? (claudeOk ? 'vision-claude' : undefined) : undefined)
  const noTimings = tts.type === 'vbee' || tts.type === 'viettel' || tts.type === 'fpt' || tts.type === 'system' || tts.type === 'openai-compatible'
  if (tts.type !== 'none')
    link(
      'tts',
      'asr',
      `Giọng ${tts.type === 'vbee' ? 'Vbee' : tts.type === 'elevenlabs' ? 'ElevenLabs' : tts.type} → whisper (mốc từng chữ cho phụ đề / karaoke)`,
      !noTimings ? 'ok' : asrOk && a.type === 'whisper-cpp' ? 'ok' : 'warn',
      !noTimings ? 'ElevenLabs tự trả mốc từng chữ' : asrOk && a.type === 'whisper-cpp' ? 'Giọng AI được whisper nghe lại → phụ đề khớp đúng từng chữ' : 'Chưa nối → phụ đề của giọng AI chỉ chia đều theo độ dài câu',
      noTimings && !(asrOk && a.type === 'whisper-cpp') && found ? 'asr-whisper' : undefined,
    )
  link('asr', 'brain', 'whisper → nghe lời trong clip (chọn lần quay, phụ đề, Edit theo mẫu)', asrOk ? 'ok' : 'warn', asrOk ? 'Bộ não nghe lời host trong từng clip để chọn lần quay đúng câu' : 'Chưa nối → chọn lần quay theo khoảng lặng, không biết host nói gì', !asrOk && found ? 'asr-whisper' : undefined)
  const footageOn = [sdR?.state === 'ok' ? 'Seedance' : '', repR?.state === 'ok' ? 'Replicate' : '', ...stock.filter((s) => s.state === 'ok').map((s) => s.label)].filter(Boolean)
  link(
    'footage',
    'brain',
    `Bộ não → ${footageOn.length ? footageOn.join(', ') : 'nguồn footage'} (lấp cảnh thiếu B-roll)`,
    footageOn.length ? 'ok' : sd?.enabled || rep?.enabled || P.footage.pexels.enabled ? 'error' : 'off',
    footageOn.length ? `Cảnh thiếu hình → ${brainOk ? 'Claude viết mô tả hình → ' : ''}${footageOn[0]} tạo / tìm footage lấp vào (bật «Tự tạo/tìm footage» trong hộp Dựng)` : 'Chưa có nguồn footage nào chạy được → cảnh thiếu B-roll để trống / dùng lại hình khác',
  )
  return { items, links, checkedAt: new Date().toISOString() }
}
