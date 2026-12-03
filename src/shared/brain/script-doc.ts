/**
 * KỊCH BẢN DẠNG BẢNG — dữ liệu của trang "Kịch bản & Voice": Claude viết / người dùng sửa / lưu .xlsx
 * (đúng cột kịch bản mẫu NSV) / mở lại file cũ. Dùng chung main ↔ renderer.
 */

/** Một cảnh (một hàng bảng, theo thứ tự cột của kịch bản mẫu, trừ STT) */
export interface ScriptDocScene {
  /** khoá ổn định cho giao diện (không ghi ra file) */
  id?: string
  scene?: string
  time?: string
  /** câu host nói trước máy (nhiều câu: xuống dòng) */
  host?: string
  /** câu voice đọc thuyết minh, phủ B-roll (nhiều câu: xuống dòng) */
  vo?: string
  screenText?: string
  visual?: string
  code?: string
  note?: string
}

/** Một phương án kịch bản (một bảng) */
export interface ScriptDoc {
  title: string
  scenes: ScriptDocScene[]
}

export type ScriptStyle = 'host' | 'vo' | 'mix'

/** Thông tin để Claude viết kịch bản */
export interface ScriptBrief {
  product: string
  code?: string
  priceOld?: string
  priceNew?: string
  /** ưu đãi / voucher / quà */
  offer?: string
  /** ngày giờ live / hạn ưu đãi */
  when?: string
  /** điểm nổi bật (mỗi dòng một ý) */
  highlights?: string
  /** khách hàng mục tiêu */
  audience?: string
  /** kênh đăng: TikTok, Reels, Shopee… */
  channel?: string
  aspect?: string
  durationSec: number
  /** host nói trước máy / voice đọc nền / kết hợp */
  style: ScriptStyle
  tone?: string
  cta?: string
  /** tài liệu dán vào (sale kit…) */
  docs?: string
  /** file tài liệu đính kèm (.docx .xlsx .pdf .txt .md) */
  docPaths?: string[]
  /** số phương án 1–3 */
  variants: number
  /** yêu cầu thêm */
  notes?: string
}

/** Các cột chữ của một cảnh (để lặp khi đọc/ghi/sửa) */
export const SCRIPT_DOC_FIELDS = ['scene', 'time', 'host', 'vo', 'screenText', 'visual', 'code', 'note'] as const
export type ScriptDocField = (typeof SCRIPT_DOC_FIELDS)[number]

/** Tách các câu đọc trong một ô (mỗi dòng một câu; bỏ dòng trống) */
export function cellLines(s: string | undefined): string[] {
  return (s ?? '')
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean)
}

/** Câu cần đọc của cả kịch bản theo thứ tự (cảnh → host → voice), kèm cách nói */
export function docLines(doc: ScriptDoc): { sceneIndex: number; scene: string; delivery: 'host' | 'vo'; text: string }[] {
  const out: { sceneIndex: number; scene: string; delivery: 'host' | 'vo'; text: string }[] = []
  doc.scenes.forEach((s, i) => {
    const label = s.scene?.trim() || `Cảnh ${i + 1}`
    for (const t of cellLines(s.host)) out.push({ sceneIndex: i, scene: label, delivery: 'host', text: t })
    for (const t of cellLines(s.vo)) out.push({ sceneIndex: i, scene: label, delivery: 'vo', text: t })
  })
  return out
}
