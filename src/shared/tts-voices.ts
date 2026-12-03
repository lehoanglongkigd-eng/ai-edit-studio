/**
 * Giọng AI (TTS): danh sách giọng có sẵn, nhãn hiển thị, kiểm tra dùng được chưa — dùng chung cho
 * Cài đặt AI, hộp Dựng (câu chưa có tiếng → AI đọc) và trang Kịch bản & Voice.
 */
import { z } from 'zod'
import type { TtsProvider } from './schema/settings'

/** cảm xúc giọng đọc ('auto' = theo mood nhạc / Claude chọn theo câu) */
export const VoiceEmotionSchema = z.enum(['auto', 'neutral', 'news', 'serious', 'dramatic', 'urgent', 'excited', 'warm'])
export type VoiceEmotion = z.infer<typeof VoiceEmotionSchema>

export const FPT_VOICES: { value: string; label: string }[] = [
  { value: 'banmai', label: 'Ban Mai — nữ miền Bắc' },
  { value: 'thuminh', label: 'Thu Minh — nữ miền Bắc' },
  { value: 'leminh', label: 'Lê Minh — nam miền Bắc' },
  { value: 'myan', label: 'Mỹ An — nữ miền Trung' },
  { value: 'giahuy', label: 'Gia Huy — nam miền Trung' },
  { value: 'lannhi', label: 'Lan Nhi — nữ miền Nam' },
  { value: 'linhsan', label: 'Linh San — nữ miền Nam' },
]

export type TtsEngine = TtsProvider['type']

// ---------------- Cảm xúc giọng đọc ----------------

export interface EmotionDef {
  id: Exclude<VoiceEmotion, 'auto'>
  label: string
  hint: string
}

export const EMOTIONS: EmotionDef[] = [
  { id: 'news', label: 'Bản tin', hint: 'Rõ, chắc giọng, nhịp hơi nhanh như phát thanh viên' },
  { id: 'dramatic', label: 'Kịch tích', hint: 'Nhấn nhá, chậm lại ở ý quan trọng, tạo hồi hộp' },
  { id: 'urgent', label: 'Gấp gáp', hint: 'Nhanh, dồn dập — tin nóng, cảnh báo' },
  { id: 'excited', label: 'Hào hứng', hint: 'Tươi, nhiều năng lượng — khuyến mãi, tin vui' },
  { id: 'warm', label: 'Ấm áp', hint: 'Nhẹ nhàng, gần gũi — kể chuyện, cảm ơn' },
  { id: 'serious', label: 'Nghiêm túc', hint: 'Đều, chắc, ít cảm xúc — thông báo, tin pháp lý' },
  { id: 'neutral', label: 'Trung tính', hint: 'Đọc bình thường theo giọng gốc' },
]

// ---------------- ElevenLabs: model, thông số giọng theo cảm xúc ----------------

/** vi = đọc được tiếng Việt · tags = hiểu thẻ [cảm xúc] (eleven_v3) · langCode = nhận language_code · context = nhận previous_text/next_text */
export interface ElevenModel {
  id: string
  label: string
  vi: boolean
  tags: boolean
  langCode: boolean
  context: boolean
}

export const ELEVEN_MODELS: ElevenModel[] = [
  { id: 'eleven_flash_v2_5', label: 'Flash v2.5 — nhanh, rẻ, đọc tiếng Việt', vi: true, tags: false, langCode: true, context: true },
  { id: 'eleven_turbo_v2_5', label: 'Turbo v2.5 — chất lượng cao, đọc tiếng Việt', vi: true, tags: false, langCode: true, context: true },
  { id: 'eleven_v3', label: 'Eleven v3 — biểu cảm mạnh nhất (thẻ cảm xúc)', vi: true, tags: true, langCode: false, context: false },
  { id: 'eleven_multilingual_v2', label: 'Multilingual v2 — không đọc tiếng Việt', vi: false, tags: false, langCode: false, context: true },
]

/** model mặc định — đọc được tiếng Việt */
export const ELEVEN_DEFAULT_MODEL = 'eleven_flash_v2_5'

/** model cũ chỉ đọc tiếng Anh / không có tiếng Việt (không nằm trong danh sách chọn) */
const ELEVEN_LEGACY_NO_VI = new Set(['eleven_monolingual_v1', 'eleven_multilingual_v1', 'eleven_turbo_v2', 'eleven_flash_v2', 'eleven_english_sts_v2'])

/** Thông tin model (model lạ → coi như đọc được tiếng Việt, không bật tính năng thêm) */
export function elevenModel(id: string | undefined): ElevenModel {
  const m = ELEVEN_MODELS.find((x) => x.id === (id || ELEVEN_DEFAULT_MODEL))
  return m ?? { id: id!, label: id!, vi: !ELEVEN_LEGACY_NO_VI.has(id!), tags: false, langCode: false, context: false }
}

/** Câu có chữ tiếng Việt (có dấu)? */
export function hasVietnamese(text: string): boolean {
  return /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(text.normalize('NFC'))
}

/** Model thật sự dùng: model không đọc được tiếng Việt mà câu là tiếng Việt → ELEVEN_DEFAULT_MODEL */
export function resolveElevenModel(model: string | undefined, vietnamese: boolean): string {
  const id = model || ELEVEN_DEFAULT_MODEL
  return vietnamese && !elevenModel(id).vi ? ELEVEN_DEFAULT_MODEL : id
}

export interface ElevenVoiceSettings {
  stability: number
  similarity_boost: number
  style: number
  use_speaker_boost: boolean
  speed?: number
}

/** thông số theo cảm xúc (model v2.5 / multilingual); stability thấp = biểu cảm hơn, style = mức "diễn" */
const EMOTION_SETTINGS: Record<Exclude<VoiceEmotion, 'auto'>, { stability: number; similarity: number; style: number; speed: number }> = {
  neutral: { stability: 0.5, similarity: 0.75, style: 0, speed: 1 },
  news: { stability: 0.6, similarity: 0.8, style: 0.15, speed: 1.05 },
  serious: { stability: 0.75, similarity: 0.8, style: 0.05, speed: 0.95 },
  dramatic: { stability: 0.25, similarity: 0.8, style: 0.6, speed: 0.9 },
  urgent: { stability: 0.35, similarity: 0.8, style: 0.45, speed: 1.15 },
  excited: { stability: 0.28, similarity: 0.75, style: 0.65, speed: 1.1 },
  warm: { stability: 0.55, similarity: 0.85, style: 0.35, speed: 0.95 },
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

/**
 * voice_settings gửi ElevenLabs theo cảm xúc ('auto' / không có = trung tính).
 * eleven_v3 chỉ nhận stability 0 (Creative) · 0.5 (Natural) · 1 (Robust) → làm tròn theo ngưỡng 0.3 / 0.7;
 * v3 không có speaker boost / speed (cảm xúc đi bằng thẻ [..]). speed luôn trong 0.7..1.2.
 */
export function elevenVoiceSettings(emotion: VoiceEmotion | undefined, modelId: string): ElevenVoiceSettings {
  const e = EMOTION_SETTINGS[!emotion || emotion === 'auto' ? 'neutral' : emotion]
  if (elevenModel(modelId).tags) return { stability: e.stability < 0.3 ? 0 : e.stability > 0.7 ? 1 : 0.5, similarity_boost: e.similarity, style: e.style, use_speaker_boost: false }
  return { stability: e.stability, similarity_boost: e.similarity, style: e.style, use_speaker_boost: true, speed: clamp(e.speed, 0.7, 1.2) }
}

const EMOTION_TAG: Partial<Record<VoiceEmotion, string>> = {
  news: '[professional]',
  serious: '[serious]',
  dramatic: '[dramatic]',
  urgent: '[urgent]',
  excited: '[excited]',
  warm: '[warm]',
}

/** Thẻ cảm xúc đặt trước câu cho model hiểu thẻ (eleven_v3); '' với auto / trung tính */
export function emotionTag(emotion: VoiceEmotion | undefined): string {
  return (emotion && EMOTION_TAG[emotion]) || ''
}

// ---------------- ElevenLabs: giọng (của tôi / có sẵn / cộng đồng) ----------------

export type VoiceRegion = 'bac' | 'trung' | 'nam'

export const REGION_LABEL: Record<VoiceRegion, string> = { bac: 'Miền Bắc', trung: 'Miền Trung', nam: 'Miền Nam' }

export interface ElevenVoice {
  id: string
  name: string
  /** mine = giọng trong tài khoản (tự tạo / đã thêm) · premade = giọng có sẵn (Adam…) · shared = thư viện cộng đồng (phải thêm vào tài khoản mới dùng được) */
  source: 'mine' | 'premade' | 'shared'
  gender?: string
  age?: string
  accent?: string
  language?: string
  region?: VoiceRegion
  description?: string
  previewUrl?: string
  /** public_owner_id — cần để thêm giọng cộng đồng vào tài khoản */
  ownerId?: string
  category?: string
  useCase?: string
}

export const TTS_ENGINES: { value: TtsEngine; label: string }[] = [
  { value: 'system', label: 'Giọng của máy (offline, miễn phí)' },
  { value: 'fpt', label: 'FPT.AI (giọng Việt)' },
  { value: 'elevenlabs', label: 'ElevenLabs' },
  { value: 'openai-compatible', label: 'API tương thích OpenAI' },
]

/** Cấu hình mặc định khi đổi engine (giữ giá trị trong Cài đặt nếu cùng engine) */
export function defaultTts(type: TtsEngine, settings?: TtsProvider): TtsProvider {
  if (settings?.type === type) return structuredClone(settings)
  switch (type) {
    case 'system':
      return { type: 'system', voice: '', rate: 1 }
    case 'fpt':
      return { type: 'fpt', voice: 'banmai', speed: 0 }
    case 'elevenlabs':
      return { type: 'elevenlabs', voiceId: '', model: ELEVEN_DEFAULT_MODEL }
    case 'openai-compatible':
      return { type: 'openai-compatible', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini-tts', voice: 'alloy' }
    default:
      return { type: 'none' }
  }
}

/** Nhãn ngắn của một giọng: "FPT.AI · Ban Mai", "Giọng máy · Linh" */
export function ttsLabel(t: TtsProvider | null | undefined): string {
  if (!t || t.type === 'none') return 'chưa chọn'
  switch (t.type) {
    case 'system':
      return `Giọng máy · ${t.voice || 'tự chọn tiếng Việt'}${t.rate !== 1 ? ` · ${t.rate.toFixed(2)}×` : ''}`
    case 'fpt':
      return `FPT.AI · ${FPT_VOICES.find((v) => v.value === t.voice)?.label.split(' — ')[0] ?? t.voice}${t.speed ? ` · ${t.speed > 0 ? '+' : ''}${t.speed}` : ''}`
    case 'elevenlabs':
      return `ElevenLabs · ${t.name?.trim() || t.voiceId || '(chưa chọn giọng)'}`
    case 'openai-compatible':
      return `${t.model} · ${t.voice}`
  }
}

/**
 * Giọng này dùng được chưa (đủ key / thông tin)? Trả về lý do nếu chưa.
 * ElevenLabs: model không đọc được tiếng Việt KHÔNG coi là lỗi — lúc đọc câu tiếng Việt tự đổi sang ELEVEN_DEFAULT_MODEL.
 */
export function ttsProblem(t: TtsProvider | null | undefined, keys: { fpt: boolean; elevenlabs: boolean; tts: boolean }, systemVoices = 1): string | null {
  if (!t || t.type === 'none') return 'Chưa chọn giọng AI.'
  switch (t.type) {
    case 'system':
      return systemVoices > 0 ? null : 'Máy này không có giọng đọc của hệ điều hành.'
    case 'fpt':
      return keys.fpt ? null : 'Giọng FPT.AI cần API key — dán ở Cài đặt AI → Giọng đọc.'
    case 'elevenlabs':
      return !t.voiceId ? 'Chọn giọng ElevenLabs (hoặc nhập Voice ID).' : keys.elevenlabs ? null : 'Giọng ElevenLabs cần API key — dán ở Cài đặt AI → Giọng đọc.'
    case 'openai-compatible':
      return null
  }
}

/** Hai cấu hình là cùng một giọng (để biết voice đã tạo có còn đúng giọng đang chọn) */
export function sameTts(a: TtsProvider | null | undefined, b: TtsProvider | null | undefined): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
}

/**
 * Engine + tên giọng mà file voice AI ghi lại (khớp `TtsClient.id` / `voice` phía main) — để biết câu đã tạo
 * có cùng giọng đang chọn không. Tốc độ đọc không tính.
 */
export function ttsIdentity(t: TtsProvider | null | undefined, systemVoices: { name: string; lang: string }[] = []): { engine: string; voice: string } | null {
  if (!t || t.type === 'none') return null
  switch (t.type) {
    case 'system':
      return { engine: 'system-tts', voice: t.voice || systemVoices.find((v) => v.lang.startsWith('vi'))?.name || 'mặc định' }
    case 'fpt':
      return { engine: 'fpt-tts-v5', voice: t.voice || 'banmai' }
    case 'elevenlabs':
      return { engine: 'elevenlabs', voice: t.voiceId }
    case 'openai-compatible':
      return { engine: 'openai-compatible-tts', voice: t.voice }
  }
}
