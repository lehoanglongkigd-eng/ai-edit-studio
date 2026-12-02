import type { AspectRatio, Fit, FormatOverride, KenBurns, Transform } from './schema/project'

export interface AspectPreset {
  width: number
  height: number
  label: string
  platform: string
}

export const ASPECT_PRESETS: Record<AspectRatio, AspectPreset> = {
  '16:9': { width: 1920, height: 1080, label: 'Ngang 16:9', platform: 'YouTube' },
  '9:16': { width: 1080, height: 1920, label: 'Dọc 9:16', platform: 'TikTok · Reels · Shorts' },
}

/** Hệ số quy đổi cỡ chữ: fontSize lưu theo cạnh ngắn = 1080px */
export function textScale(width: number, height: number): number {
  return Math.min(width, height) / 1080
}

export type TextPosition = 'bottom' | 'middle' | 'top'

/** Vị trí dọc mặc định của phụ đề — 9:16 đặt cao hơn để tránh vùng nút/caption của TikTok, Reels */
export function subtitleAnchorY(ar: AspectRatio, position: TextPosition): number {
  if (position === 'middle') return 0.5
  if (position === 'top') return ar === '9:16' ? 0.2 : 0.12
  return ar === '9:16' ? 0.7 : 0.86
}

/** Đoán vị trí (bottom/middle/top) từ toạ độ y hiện tại để giữ ý đồ khi đổi tỉ lệ */
export function inferTextPosition(ar: AspectRatio, y: number): TextPosition | null {
  for (const pos of ['bottom', 'middle', 'top'] as const) {
    if (Math.abs(subtitleAnchorY(ar, pos) - y) < 0.02) return pos
  }
  return null
}

export function fitSize(srcW: number, srcH: number, dstW: number, dstH: number, fit: Fit): { w: number; h: number } {
  if (fit === 'fill' || srcW <= 0 || srcH <= 0) return { w: dstW, h: dstH }
  const s = fit === 'cover' ? Math.max(dstW / srcW, dstH / srcH) : Math.min(dstW / srcW, dstH / srcH)
  return { w: srcW * s, h: srcH * s }
}

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** Hình chữ nhật đích (pixel khung hình, trước khi xoay) — dùng chung cho Preview & Export */
export function placeRect(srcW: number, srcH: number, canvasW: number, canvasH: number, fit: Fit, t: Transform): Rect {
  const base = fitSize(srcW, srcH, canvasW, canvasH, fit)
  const w = base.w * t.scale
  const h = base.h * t.scale
  return { x: t.x * canvasW - w / 2, y: t.y * canvasH - h / 2, w, h }
}

/** Áp dụng ghi đè theo tỉ lệ khung hình (nếu có) */
export function resolveLayout(
  ar: AspectRatio,
  fit: Fit,
  transform: Transform,
  overrides?: Partial<Record<AspectRatio, FormatOverride>>,
): { fit: Fit; transform: Transform } {
  const o = overrides?.[ar]
  if (!o) return { fit, transform }
  return { fit: o.fit ?? fit, transform: { ...transform, ...(o.transform ?? {}) } }
}

/** Cửa sổ Ken Burns tại tiến độ p (0..1): vùng nhìn = 1/zoom kích thước gốc, lệch theo tiêu điểm */
export function kenBurnsAt(kb: KenBurns, p: number): { zoom: number; fx: number; fy: number } {
  const e = p < 0 ? 0 : p > 1 ? 1 : p
  return {
    zoom: kb.fromScale + (kb.toScale - kb.fromScale) * e,
    fx: kb.fromX + (kb.toX - kb.fromX) * e,
    fy: kb.fromY + (kb.toY - kb.fromY) * e,
  }
}

/** Số chẵn ≥ 2 (yêu cầu của bộ mã hoá yuv420) */
export const even = (n: number): number => Math.max(2, Math.round(n / 2) * 2)
