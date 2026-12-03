/**
 * Giọng AI (TTS): danh sách giọng có sẵn, nhãn hiển thị, kiểm tra dùng được chưa — dùng chung cho
 * Cài đặt AI, hộp Dựng (câu chưa có tiếng → AI đọc) và trang Kịch bản & Voice.
 */
import type { TtsProvider } from './schema/settings'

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
      return { type: 'elevenlabs', voiceId: '', model: 'eleven_multilingual_v2' }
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
      return `ElevenLabs · ${t.voiceId || '(chưa có Voice ID)'}`
    case 'openai-compatible':
      return `${t.model} · ${t.voice}`
  }
}

/** Giọng này dùng được chưa (đủ key / thông tin)? Trả về lý do nếu chưa. */
export function ttsProblem(t: TtsProvider | null | undefined, keys: { fpt: boolean; elevenlabs: boolean; tts: boolean }, systemVoices = 1): string | null {
  if (!t || t.type === 'none') return 'Chưa chọn giọng AI.'
  switch (t.type) {
    case 'system':
      return systemVoices > 0 ? null : 'Máy này không có giọng đọc của hệ điều hành.'
    case 'fpt':
      return keys.fpt ? null : 'Giọng FPT.AI cần API key — dán ở Cài đặt AI → Giọng đọc.'
    case 'elevenlabs':
      return !t.voiceId ? 'Nhập Voice ID ElevenLabs.' : keys.elevenlabs ? null : 'Giọng ElevenLabs cần API key — dán ở Cài đặt AI → Giọng đọc.'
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
