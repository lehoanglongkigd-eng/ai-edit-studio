/**
 * Kiểm tra kết nối AI (0.8): trạng thái từng dịch vụ + các «liên kết» giữa chúng (Claude → AI thị giác, giọng AI → whisper,
 * bộ não → Replicate…). Kiểu dữ liệu dùng chung main ↔ renderer + cách nối một chạm (hàm thuần).
 */
import type { AppSettings } from './schema/settings'

/** ok = chạy được · warn = chạy nhưng chưa nối / thiếu · error = lỗi · off = chưa bật */
export type HealthState = 'ok' | 'warn' | 'error' | 'off'
/** cách nối một chạm: bật AI thị giác bằng khoá Claude · bật whisper.cpp đã có trên máy */
export type HealthFix = 'vision-claude' | 'asr-whisper'

export interface HealthItem {
  id: string
  label: string
  state: HealthState
  message: string
  fix?: HealthFix
}

export interface HealthLink {
  from: string
  to: string
  label: string
  state: HealthState
  message: string
  fix?: HealthFix
}

export interface AiHealth {
  items: HealthItem[]
  links: HealthLink[]
  checkedAt: string
}

export const FIX_LABEL: Record<HealthFix, string> = { 'vision-claude': 'Bật AI thị giác bằng Claude', 'asr-whisper': 'Bật whisper.cpp (đã có trên máy)' }

/** Áp cách nối một chạm vào cài đặt (hàm thuần; renderer gọi trên bản nháp). AI thị giác dùng model rẻ của đạo diễn (mỗi media xem 1 lần, lưu đệm) */
export function applyHealthFix(s: AppSettings, fix: HealthFix, whisper: { binaryPath: string; modelPath: string } | null): boolean {
  if (fix === 'vision-claude') {
    if (s.providers.vision?.type === 'anthropic') return false
    s.providers.vision = { type: 'anthropic', model: s.director?.shotModel || 'claude-haiku-5-5' }
    return true
  }
  if (fix === 'asr-whisper' && whisper) {
    const lang = s.providers.asr.type !== 'none' ? s.providers.asr.language : 'vi'
    s.providers.asr = { type: 'whisper-cpp', binaryPath: whisper.binaryPath, modelPath: whisper.modelPath, language: lang || 'vi' }
    return true
  }
  return false
}
