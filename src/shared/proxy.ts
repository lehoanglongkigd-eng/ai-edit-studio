/**
 * Proxy xem trước: bản nhẹ (cạnh ngắn 540px, H.264, khung khoá dày) của video nặng — chỉ dùng trong Player,
 * xuất video luôn đọc file gốc.
 */
import type { AssetMeta } from './schema/project'

/** Chiều cạnh ngắn của proxy */
export const PROXY_SHORT_SIDE = 540

/** Codec Chromium giải mã kém/không giải mã được, hoặc rất nặng khi tua */
const HEAVY_CODEC = /^(hevc|h265|prores|dnxhd|dnxhr|mpeg2video|mpeg4|cfhd|vp9|av1|mjpeg|rawvideo|v210|qtrle)$/i

/** Video có cần proxy để xem trước mượt không */
export function needsProxy(kind: string, meta: Pick<AssetMeta, 'width' | 'height' | 'codec' | 'sizeBytes' | 'duration'>): boolean {
  if (kind !== 'video') return false
  const long = Math.max(meta.width ?? 0, meta.height ?? 0)
  if (long > 1920) return true
  if (meta.codec && HEAVY_CODEC.test(meta.codec)) return true
  // bitrate cao (> 40 Mbps) — tua chậm dù độ phân giải thường
  if (meta.sizeBytes && meta.duration && (meta.sizeBytes * 8) / (meta.duration / 1e6) > 40e6) return true
  return false
}

/** Kích thước proxy giữ đúng tỉ lệ (số chẵn) */
export function proxySize(width: number, height: number): { width: number; height: number } {
  const even = (v: number): number => Math.max(2, Math.round(v / 2) * 2)
  if (!width || !height) return { width: PROXY_SHORT_SIDE, height: PROXY_SHORT_SIDE }
  const k = PROXY_SHORT_SIDE / Math.min(width, height)
  if (k >= 1) return { width: even(width), height: even(height) }
  return { width: even(width * k), height: even(height * k) }
}
