/**
 * Ảnh AI OpenAI (0.9): gpt-image-2 — kích thước tuỳ ý nhưng MỖI CẠNH CHIA HẾT CHO 16 (1080x1920 không hợp lệ).
 * gpt-image-1 đã bị OpenAI tắt ngày 23/10/2026 → cài đặt cũ tự đổi sang gpt-image-2.
 */
import type { AspectRatio } from './schema/project'
import type { AppSettings } from './schema/settings'

export const OPENAI_IMAGE_MODEL = 'gpt-image-2'
export const OPENAI_BASE_URL = 'https://api.openai.com/v1'

/** model cũ đã ngừng → model thay thế */
const RETIRED: Record<string, string> = { 'gpt-image-1': OPENAI_IMAGE_MODEL }

export const isGptImage = (model: string): boolean => /^gpt-image/i.test(model.trim())

const by16 = (n: number): number => Math.max(16, Math.round(n / 16) * 16)

/** kích thước hợp lệ cho gpt-image-2 theo tỉ lệ (cạnh dài mặc định 2048) */
export function gptImageSize(aspect: AspectRatio | '1:1', longSide = 2048): { width: number; height: number; size: string } {
  const L = by16(longSide)
  const S = aspect === '1:1' ? L : by16((L * 9) / 16)
  const [width, height] = aspect === '9:16' ? [S, L] : [L, S]
  return { width, height, size: `${width}x${height}` }
}

/** token OpenAI trả về sau mỗi lần tạo / vẽ lại ảnh (gpt-image-*) */
export interface ImageUsage {
  total_tokens?: number
  input_tokens?: number
  output_tokens?: number
  input_tokens_details?: { text_tokens?: number; image_tokens?: number }
}

/**
 * Bảng giá ảnh OpenAI (USD / 1 triệu token, bảng giá công bố 12/2026): chữ vào / ảnh vào / ảnh ra.
 * Model khác (máy chủ tự chạy, API tương thích) → không quy ra tiền, chỉ báo token.
 */
const IMAGE_PRICE: Record<string, { text: number; image: number; out: number }> = {
  'gpt-image-2': { text: 5, image: 8, out: 30 },
}

/** tiền một lần gọi ảnh (hàm thuần) — null khi không biết giá model hoặc không có token */
export function imageUsd(model: string, u: ImageUsage | null | undefined): number | null {
  const p = IMAGE_PRICE[model.trim().toLowerCase()]
  if (!p || !u) return null
  const out = u.output_tokens ?? 0
  const img = u.input_tokens_details?.image_tokens ?? 0
  const text = u.input_tokens_details?.text_tokens ?? Math.max(0, (u.input_tokens ?? 0) - img)
  if (!out && !img && !text) return null
  return (text * p.text + img * p.image + out * p.out) / 1e6
}

/** kiểm tra chuỗi kích thước «WxH» hợp lệ với gpt-image-2 */
export function validGptSize(size: string): boolean {
  const m = /^(\d+)x(\d+)$/.exec(size.trim())
  if (!m) return false
  const w = Number(m[1])
  const h = Number(m[2])
  return w >= 256 && h >= 256 && w % 16 === 0 && h % 16 === 0 && Math.max(w, h) <= 3840
}

/** chuyển cài đặt cũ (gọi khi đọc cài đặt). Trả true nếu có đổi */
export function migrateImageSettings(s: AppSettings): boolean {
  const img = s.providers.footage.image
  if (img.type !== 'openai-compatible') return false
  const next = RETIRED[img.model.trim()]
  if (!next) return false
  img.model = next
  // kích thước cũ của gpt-image-1 (1024x1536…) vẫn hợp lệ; ô trống → app tự chọn theo tỉ lệ
  return true
}
