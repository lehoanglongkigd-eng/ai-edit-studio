/**
 * Seedance (BytePlus ModelArk) — danh sách model + quy tắc tham số, dùng chung main ↔ giao diện Cài đặt.
 * Tài liệu: POST {base}/contents/generations/tasks → GET {base}/contents/generations/tasks/{id}.
 * Tính phí theo token (~109k token cho 5 giây 720p); tài khoản cần nạp tiền / mua gói và kích hoạt model trong ModelArk.
 */
import type { AspectRatio } from './schema/project'

export const SEEDANCE_BASE_URL = 'https://ark.ap-southeast.bytepluses.com/api/v3'

export type SeedanceResolution = '480p' | '720p' | '1080p'

export interface SeedanceModel {
  id: string
  label: string
  note: string
  resolutions: SeedanceResolution[]
  minSec: number
  maxSec: number
}

export const SEEDANCE_MODELS: SeedanceModel[] = [
  { id: 'dreamina-seedance-2-5-flash-261115', label: 'Seedance 2.5 Flash', note: 'nhanh, rẻ — hợp B-roll', resolutions: ['480p', '720p'], minSec: 4, maxSec: 30 },
  { id: 'dreamina-seedance-2-5-260628', label: 'Seedance 2.5', note: 'đẹp nhất, chậm & đắt hơn', resolutions: ['480p', '720p', '1080p'], minSec: 4, maxSec: 30 },
  { id: 'dreamina-seedance-2-0-260128', label: 'Seedance 2.0', note: 'bản trước', resolutions: ['480p', '720p', '1080p'], minSec: 4, maxSec: 15 },
  { id: 'dreamina-seedance-2-0-fast-260128', label: 'Seedance 2.0 Fast', note: 'nhanh', resolutions: ['480p', '720p'], minSec: 4, maxSec: 15 },
  { id: 'dreamina-seedance-2-0-mini-260615', label: 'Seedance 2.0 Mini', note: 'rẻ nhất', resolutions: ['480p', '720p'], minSec: 4, maxSec: 15 },
]

export const SEEDANCE_DEFAULT = { enabled: false, model: SEEDANCE_MODELS[0].id, resolution: '720p' as SeedanceResolution, maxPerRun: 6 }

/** model lạ (người dùng gõ tay / model mới) → giới hạn an toàn của 2.0 */
export function seedanceModel(id: string): SeedanceModel {
  return SEEDANCE_MODELS.find((m) => m.id === id) ?? { id, label: id, note: '', resolutions: ['480p', '720p', '1080p'], minSec: 4, maxSec: 15 }
}

/** số giây gửi đi: làm tròn lên, trong giới hạn của model (ngắn hơn = rẻ hơn — không tạo dư) */
export function seedanceDuration(modelId: string, sec: number): number {
  const m = seedanceModel(modelId)
  const s = Number.isFinite(sec) && sec > 0 ? Math.ceil(sec) : 5
  return Math.max(m.minSec, Math.min(m.maxSec, s))
}

/** độ phân giải model hỗ trợ (chọn 1080p cho model chỉ có 720p → 720p) */
export function seedanceResolution(modelId: string, want: SeedanceResolution): SeedanceResolution {
  const m = seedanceModel(modelId)
  if (m.resolutions.includes(want)) return want
  return m.resolutions.includes('720p') ? '720p' : m.resolutions[m.resolutions.length - 1]
}

export const seedanceRatio = (aspect: AspectRatio): '9:16' | '16:9' => (aspect === '9:16' ? '9:16' : '16:9')

/** đổi token ra USD khi người dùng nhập đơn giá (USD / 1 triệu token) */
export const seedanceUsd = (tokens: number, pricePerMTokens?: number): number | undefined =>
  pricePerMTokens && pricePerMTokens > 0 && tokens > 0 ? Math.round(((tokens / 1e6) * pricePerMTokens) * 1e4) / 1e4 : undefined

// ───────── Seevio (seevio.ai) — bán lại Seedance qua API riêng, tính theo credit ─────────

/** Đường gọi Seedance: thẳng BytePlus ModelArk hoặc qua Seevio */
export type SeedanceVia = 'byteplus' | 'seevio'

export const SEEVIO_BASE_URL = 'https://api.seevio.ai'

/** model BytePlus (id trong Cài đặt) → mã model của Seevio; id lạ dạng `seedance-…` giữ nguyên */
export function seevioModelId(id: string): string {
  if (/^seedance-[\w-]+$/.test(id)) return id
  const m = /seedance-(\d)-(\d)(?:-(flash|fast|mini))?/.exec(id)
  return m ? `seedance-${m[1]}-${m[2]}${m[3] ? `-${m[3]}` : ''}` : 'seedance-2-5-flash'
}

/** Khoá Seevio có dạng `sk_live_…` / `sk_test_…` — khoá BytePlus là UUID */
export const looksLikeSeevioKey = (key: string | null | undefined): boolean => Boolean(key && /^sk_(live|test)_/i.test(key.trim()))

/** Chọn đường gọi: người dùng chọn rõ → theo đó; để «tự nhận» → theo dạng khoá */
export function seedanceVia(cfg: { via?: SeedanceVia }, key: string | null | undefined): SeedanceVia {
  return cfg.via ?? (looksLikeSeevioKey(key) ? 'seevio' : 'byteplus')
}

/** credit → USD khi người dùng nhập đơn giá gói Seevio (0,010–0,040 USD / credit) */
export const seevioUsd = (credits: number, usdPerCredit?: number): number | undefined =>
  usdPerCredit && usdPerCredit > 0 && credits > 0 ? Math.round(credits * usdPerCredit * 1e4) / 1e4 : undefined
