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

export type VoiceRegion = 'bac' | 'trung' | 'nam'

export const REGION_LABEL: Record<VoiceRegion, string> = { bac: 'Miền Bắc', trung: 'Miền Trung', nam: 'Miền Nam' }

/** Một giọng Việt của dịch vụ đám mây (Vbee / Viettel AI): mã giọng + nhãn + vùng miền */
export interface VnVoice {
  value: string
  label: string
  region: VoiceRegion
  gender: 'female' | 'male'
}

/**
 * Viettel AI — 16 giọng (GET https://viettelai.vn/tts/voices). Xếp giọng nữ trẻ, nhiều năng lượng lên đầu:
 * Phương Trang (mẫu quảng cáo của Viettel), Thanh Phương (review phim), Diễm My (podcast miền Nam).
 */
export const VIETTEL_VOICES: VnVoice[] = [
  { value: 'hn-phuongtrang', label: 'Phương Trang — nữ miền Bắc · quảng cáo, tươi', region: 'bac', gender: 'female' },
  { value: 'hn-thanhphuong', label: 'Thanh Phương — nữ miền Bắc · review, kể chuyện', region: 'bac', gender: 'female' },
  { value: 'hcm-diemmy', label: 'Diễm My — nữ miền Nam · trẻ, gần gũi', region: 'nam', gender: 'female' },
  { value: 'hn-quynhanh', label: 'Quỳnh Anh — nữ miền Bắc', region: 'bac', gender: 'female' },
  { value: 'hn-thaochi', label: 'Thảo Chi — nữ miền Bắc', region: 'bac', gender: 'female' },
  { value: 'hn-thanhha', label: 'Thanh Hà — nữ miền Bắc', region: 'bac', gender: 'female' },
  { value: 'hcm-phuongly', label: 'Phương Ly — nữ miền Nam', region: 'nam', gender: 'female' },
  { value: 'hcm-thuydung', label: 'Thùy Dung — nữ miền Nam', region: 'nam', gender: 'female' },
  { value: 'hcm-thuyduyen', label: 'Thùy Duyên — nữ miền Nam', region: 'nam', gender: 'female' },
  { value: 'hn-leyen', label: 'Lê Yến — nữ miền Nam', region: 'nam', gender: 'female' },
  { value: 'hue-maingoc', label: 'Mai Ngọc — nữ miền Trung', region: 'trung', gender: 'female' },
  { value: 'hn-namkhanh', label: 'Nam Khánh — nam miền Bắc', region: 'bac', gender: 'male' },
  { value: 'hn-thanhtung', label: 'Thanh Tùng — nam miền Bắc', region: 'bac', gender: 'male' },
  { value: 'hn-tienquan', label: 'Tiến Quân — nam miền Bắc', region: 'bac', gender: 'male' },
  { value: 'hue-baoquoc', label: 'Bảo Quốc — nam miền Trung', region: 'trung', gender: 'male' },
  { value: 'hcm-minhquan', label: 'Minh Quân — nam miền Nam', region: 'nam', gender: 'male' },
]
export const VIETTEL_DEFAULT_VOICE = 'hn-phuongtrang'

// ---------------- Vbee ----------------

/** một giọng Vbee (danh sách dựng sẵn hoặc lấy từ tài khoản qua API) */
export interface VbeeVoice extends VnVoice {
  /** link nghe mẫu (miễn phí, không tốn ký tự) */
  demo?: string
  /** có trong API Realtime (đọc nhanh nhất) */
  realtime?: boolean
  /** kiểu giọng đoán từ mã (kể chuyện, tin tức, tổng đài…) */
  style?: string
  /** VBEE = giọng của Vbee · PERSONAL = giọng riêng của bạn · COMMUNITY = cộng đồng */
  ownership?: 'VBEE' | 'PERSONAL' | 'COMMUNITY'
  /** hệ số trừ ký tự (1 = bình thường) */
  creditFactor?: number
}

/** 5 giọng API Realtime nhận (tài liệu api-docs.vbee.vn) — giọng khác đọc bằng Batch */
export const VBEE_REALTIME = new Set(['hn_female_ngochuyen_full_48k-fhg', 'sg_female_tuongvy_call_44k-fhg', 'hn_female_maiphuong_vdts_48k-fhg', 'sg_female_lantrinh_vdts_48k-fhg', 'sg_female_thaotrinh_full_48k-fhg'])

export type VbeePace = 'snappy' | 'natural'
/** ngắt nghỉ (giây) gửi Vbee Batch: snappy = gọn kiểu TikTok; natural = để Vbee tự (0.45 câu · 0.25 phẩy · 0.3 chấm phẩy · 0.6 xuống dòng) */
export const VBEE_PACES: Record<Exclude<VbeePace, 'natural'>, { sentenceBreak: number; mediumBreak: number; majorBreak: number; paragraphBreak: number }> = {
  snappy: { sentenceBreak: 0.22, mediumBreak: 0.12, majorBreak: 0.16, paragraphBreak: 0.35 },
}

/** vùng miền theo tiền tố mã giọng Vbee (hn_ / sg_ / hue_) */
export function vbeeRegion(code: string): VoiceRegion | undefined {
  return /^hn_/i.test(code) ? 'bac' : /^(sg|hcm)_/i.test(code) ? 'nam' : /^(hue|dn)_/i.test(code) ? 'trung' : undefined
}

/** giọng trẻ em (Ngân Hà, Việt Bách…) — không xếp vào «ngọt, trẻ» (cần giọng cô gái trẻ, không phải bé) */
export const vbeeChild = (code: string): boolean => /child|kid/i.test(code)

/** kiểu giọng đoán từ mã: …_stor_… kể chuyện, …_news_… tin tức, …_call_… tổng đài… */
export function vbeeStyle(code: string): string | undefined {
  const c = code.toLowerCase()
  if (vbeeChild(c)) return 'giọng trẻ em'
  if (/stor|story/.test(c)) return 'kể chuyện, mềm'
  if (/call/.test(c)) return 'thân thiện, tư vấn'
  if (/talk|podcast/.test(c)) return 'trò chuyện'
  if (/book/.test(c)) return 'đọc sách'
  if (/ads|promo|review/.test(c)) return 'quảng cáo, review'
  if (/news/.test(c)) return 'tin tức, rõ'
  return undefined
}

const vb = (value: string, name: string, gender: 'female' | 'male', demo: string, extra: Partial<VbeeVoice> = {}): VbeeVoice => {
  const region = vbeeRegion(value) ?? 'bac'
  const style = extra.style ?? vbeeStyle(value)
  return { value, label: `${name} — ${gender === 'female' ? 'nữ' : 'nam'} ${REGION_LABEL[region].toLowerCase()}${style ? ` · ${style}` : ''}`, region, gender, demo: `https://vbee.s3.ap-southeast-1.amazonaws.com/audios/demo/vbee/${demo}`, realtime: VBEE_REALTIME.has(value), ...(style ? { style } : {}), ownership: 'VBEE', creditFactor: 1, ...extra }
}

/**
 * Giọng Vbee dựng sẵn (ví dụ chính thức của API danh sách giọng) — dùng khi chưa tải được danh sách từ tài khoản.
 * Giọng nữ đứng trước; tài khoản có thêm giọng thì bấm «Tải giọng từ Vbee».
 */
export const VBEE_VOICES: VbeeVoice[] = [
  vb('sg_female_thaotrinh_full_44k-phg', 'Thảo Trinh (44k)', 'female', 'sg_female_thaotrinh_full_44k-phg.mp3'),
  vb('hn_female_hermer_stor_48k-fhg', 'Ngọc Lan', 'female', 'hn_female_hermer_stor_48k-fhg.mp3'),
  vb('hn_female_lenka_stor_48k-phg', 'Nguyệt Dương', 'female', 'hn_female_lenka_stor_48k-phg.wav'),
  vb('sg_female_tuongvy_call_44k-fhg', 'Tường Vy', 'female', 'sg_female_tuongvy_call_44k-fhg.mp3'),
  vb('hn_female_maiphuong_vdts_48k-fhg', 'Mai Phương', 'female', 'hn_female_maiphuong_vdts_48k_cs-thg.mp3'),
  vb('sg_female_lantrinh_vdts_48k-fhg', 'Lan Trinh', 'female', 'sg_female_lantrinh_fast_vdts_48k_cs-thg.mp3'),
  vb('hn_female_ngochuyen_full_48k-fhg', 'Ngọc Huyền', 'female', 'hn_female_ngochuyen_fast_news_48k-thg.mp3', { style: 'tin tức, rõ' }),
  vb('sg_female_thaotrinh_full_48k-fhg', 'Thảo Trinh (48k)', 'female', 'sg_female_thaotrinh_fast_news_48k_cs-thg.mp3', { style: 'tin tức, rõ' }),
  vb('hue_female_huonggiang_full_48k-fhg', 'Hương Giang', 'female', 'hue_female_huonggiang_news_48k_cs-thg.mp3', { style: 'tin tức, rõ' }),
  vb('hn_female_hachi_book_22k-vc', 'Hà Chi', 'female', 'hn_female_hachi_book_22k-vc.mp3'),
  vb('hn_male_thanhlong_talk_48k-fhg', 'Thanh Long', 'male', 'hn_male_thanhlong_talk_48k-fhg.mp3'),
  vb('hn_male_manhdung_news_48k-fhg', 'Mạnh Dũng', 'male', 'hn_male_manhdung_news_48k_cs-thg.mp3'),
  vb('hn_male_phuthang_news65dt_44k-fhg', 'Anh Khôi', 'male', 'hn_male_phuthang_news65dt_44k-fhg.mp3'),
  vb('hn_male_phuthang_stor80dt_48k-fhg', 'Anh Khôi (kể chuyện)', 'male', 'hn_male_phuthang_stor80dt_48k-fhg.mp3'),
  vb('sg_male_minhhoang_full_48k-fhg', 'Minh Hoàng', 'male', 'sg_male_minhhoang_fast_news_48k_cs-thg.mp3', { style: 'tin tức, rõ' }),
  vb('sg_male_trungkien_vdts_48k-fhg', 'Trung Kiên', 'male', 'sg_male_trungkien_vdts_48k-fhg.mp3'),
  vb('sg_male_chidat_ebook_48k-phg', 'Chí Đạt', 'male', 'sg_male_chidat_ebook_48k-phg.wav'),
  vb('hue_male_duyphuong_full_48k-fhg', 'Duy Phương', 'male', 'sg_female_duyphuong_fast_news_48k_cs-thg.mp3'),
  vb('hn_male_vietbach_child_22k-vc', 'Việt Bách', 'male', 'hn_male_vietbach_child_22k-vc.mp3'),
]
/** mặc định: Thảo Trinh (44k) — nữ miền Nam trẻ, ngọt, sáng (kiểu giọng review / TikTok); chọn sau khi nghe thử 16 giọng nữ (12/2026). Đọc qua Batch */
export const VBEE_DEFAULT_VOICE = 'sg_female_thaotrinh_full_44k-phg'

/** tên ngắn của một giọng trong danh sách ("Ngọc Huyền"); mã lạ → chính mã đó */
export const vnVoiceName = (list: VnVoice[], code: string): string => list.find((v) => v.value === code)?.label.split(' — ')[0] ?? code

export type TtsEngine = TtsProvider['type']

/** engine nào đã lưu API key (Vbee cần cả token lẫn App ID) */
export interface TtsKeys {
  fpt: boolean
  elevenlabs: boolean
  tts: boolean
  vbee: boolean
  viettel: boolean
}

// ---------------- Cảm xúc giọng đọc ----------------

export interface EmotionDef {
  id: Exclude<VoiceEmotion, 'auto'>
  label: string
  hint: string
}

export const EMOTIONS: EmotionDef[] = [
  { id: 'news', label: 'Bản tin', hint: 'Rõ, chắc giọng, nhịp hơi nhanh như phát thanh viên' },
  { id: 'dramatic', label: 'Kịch tính', hint: 'Nhấn nhá, chậm lại ở ý quan trọng, tạo hồi hộp' },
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

/** hệ số tốc độ theo cảm xúc cho giọng không có thông số cảm xúc riêng (Vbee, Viettel): hào hứng / gấp gáp đọc nhanh hơn, kịch tích chậm lại */
export function emotionSpeed(emotion: VoiceEmotion | undefined): number {
  return !emotion || emotion === 'auto' ? 1 : EMOTION_SETTINGS[emotion].speed
}

/** tốc độ gửi Viettel AI: chỉ nhận 0.8 · 0.9 · 1.0 · 1.1 · 1.2 */
export const viettelSpeed = (speed: number, emotion?: VoiceEmotion): number => Math.round(clamp((speed || 1) * emotionSpeed(emotion), 0.8, 1.2) * 10) / 10

/** tốc độ gửi Vbee: 0.25..1.9, làm tròn 0.05 */
export const vbeeSpeed = (speed: number, emotion?: VoiceEmotion): number => Math.round(clamp((speed || 1) * emotionSpeed(emotion), 0.25, 1.9) * 20) / 20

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
  { value: 'vbee', label: 'Vbee (giọng Việt, khuyên dùng)' },
  { value: 'fpt', label: 'FPT.AI (giọng Việt)' },
  { value: 'viettel', label: 'Viettel AI (giọng Việt)' },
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
    case 'vbee':
      return { type: 'vbee', voice: VBEE_DEFAULT_VOICE, speed: 1, pace: 'snappy' }
    case 'viettel':
      return { type: 'viettel', voice: VIETTEL_DEFAULT_VOICE, speed: 1 }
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
    case 'vbee':
      return `Vbee · ${t.name?.trim() || vnVoiceName(VBEE_VOICES, t.voice) || '(chưa chọn giọng)'}${t.speed !== 1 ? ` · ${t.speed.toFixed(2)}×` : ''}`
    case 'capcut':
      return t.voice === '' ? 'Giọng CapCut · bạn tự bấm' : `Giọng CapCut · ${t.voice ?? 'giọng hay dùng'} · tự động`
    case 'viettel':
      return `Viettel AI · ${vnVoiceName(VIETTEL_VOICES, t.voice) || '(chưa chọn giọng)'}${t.speed !== 1 ? ` · ${t.speed.toFixed(1)}×` : ''}`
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
/** số giọng tiếng Việt có sẵn trong máy */
export const viVoices = (list: { lang: string }[]): number => list.filter((v) => /^vi/i.test(v.lang)).length

export function ttsProblem(t: TtsProvider | null | undefined, keys: TtsKeys, systemVoices = 1): string | null {
  if (!t || t.type === 'none') return 'Chưa chọn giọng đọc — chọn Vbee hoặc giọng CapCut.'
  switch (t.type) {
    case 'system':
      return systemVoices > 0 ? null : 'Máy này không có giọng đọc tiếng Việt — chọn giọng Vbee hoặc giọng CapCut.'
    case 'fpt':
      return keys.fpt ? null : 'Giọng FPT.AI cần API key — dán ở Cài đặt → Giọng đọc.'
    case 'vbee':
      return !t.voice.trim() ? 'Chọn giọng Vbee (hoặc dán mã giọng).' : keys.vbee ? null : 'Giọng Vbee cần token + App ID — dán ở Cài đặt → Giọng đọc.'
    case 'viettel':
      return !t.voice.trim() ? 'Chọn giọng Viettel AI.' : keys.viettel ? null : 'Giọng Viettel AI cần token — dán ở Cài đặt → Giọng đọc.'
    case 'elevenlabs':
      return !t.voiceId ? 'Chọn giọng ElevenLabs (hoặc nhập Voice ID).' : keys.elevenlabs ? null : 'Giọng ElevenLabs cần API key — dán ở Cài đặt → Giọng đọc.'
    case 'openai-compatible':
    case 'capcut':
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
    case 'vbee':
      return { engine: 'vbee-tts', voice: t.voice }
    case 'capcut':
      return { engine: 'capcut-tts', voice: 'CapCut' }
    case 'viettel':
      return { engine: 'viettel-tts', voice: t.voice }
    case 'elevenlabs':
      return { engine: 'elevenlabs', voice: t.voiceId }
    case 'openai-compatible':
      return { engine: 'openai-compatible-tts', voice: t.voice }
  }
}
