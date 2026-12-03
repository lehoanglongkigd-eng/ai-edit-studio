/**
 * DANH MỤC HIỆU ỨNG TOÀN KHUNG + tham số dùng chung Preview (Canvas/SVG filter) và Export (FFmpeg).
 * Hiệu ứng màu dùng cùng một ma trận 3×3 → colorchannelmixer (Export) ≡ feColorMatrix (Preview).
 */
import type { EffectType } from '../schema/project'

export type EffectGroup = 'color' | 'film' | 'motion' | 'stylize'

export interface EffectInfo {
  type: EffectType
  label: string
  group: EffectGroup
  /** CSS filter cho ô xem trước trong thư viện */
  thumbCss: string
}

/** Danh sách hiệu ứng người dùng chọn được (thư viện Hiệu ứng, kiểu edit) */
export const EFFECT_CATALOG: EffectInfo[] = [
  { type: 'warm', label: 'Ấm áp', group: 'color', thumbCss: 'sepia(0.35) saturate(1.4) hue-rotate(-12deg)' },
  { type: 'cool', label: 'Lạnh xanh', group: 'color', thumbCss: 'saturate(1.2) hue-rotate(18deg)' },
  { type: 'vintage', label: 'Hoài cổ', group: 'color', thumbCss: 'sepia(0.6) saturate(0.8) contrast(0.9)' },
  { type: 'sepia', label: 'Nâu cổ điển', group: 'color', thumbCss: 'sepia(1)' },
  { type: 'grayscale', label: 'Đen trắng', group: 'color', thumbCss: 'grayscale(1)' },
  { type: 'bw-contrast', label: 'Đen trắng gắt', group: 'color', thumbCss: 'grayscale(1) contrast(1.6)' },
  { type: 'grain', label: 'Hạt phim', group: 'film', thumbCss: 'contrast(1.1) saturate(0.9)' },
  { type: 'vignette', label: 'Tối góc', group: 'film', thumbCss: 'brightness(0.85)' },
  { type: 'letterbox', label: 'Viền điện ảnh', group: 'film', thumbCss: 'contrast(1.05)' },
  { type: 'glow', label: 'Toả sáng mềm', group: 'stylize', thumbCss: 'brightness(1.2) blur(0.6px)' },
  { type: 'blur', label: 'Làm mờ', group: 'stylize', thumbCss: 'blur(2px)' },
  { type: 'rgb-split', label: 'Lệch màu RGB', group: 'stylize', thumbCss: 'saturate(1.6) hue-rotate(8deg)' },
  { type: 'vhs', label: 'Băng VHS', group: 'stylize', thumbCss: 'saturate(1.3) contrast(1.1) blur(0.4px)' },
  { type: 'shake', label: 'Rung máy', group: 'motion', thumbCss: 'blur(0.5px)' },
]

/**
 * Lớp "Màu toàn bài" (v1.3): chỉnh màu toàn dự án — tham số nằm ở `EffectClip.color`, áp cho mọi lớp hình
 * nằm dưới (trên video, dưới chữ/sticker). KHÔNG nằm trong danh sách chọn hiệu ứng (`EFFECT_CATALOG`) —
 * tạo/sửa qua thanh chỉnh màu toàn bài (`setProjectGrade`).
 */
export const GRADE_EFFECT: EffectInfo = { type: 'grade', label: 'Màu toàn bài', group: 'color', thumbCss: 'saturate(1.15) contrast(1.05)' }

/** Mọi hiệu ứng (kể cả lớp màu toàn bài) — để tra nhãn/thông tin */
export const EFFECT_CATALOG_ALL: EffectInfo[] = [...EFFECT_CATALOG, GRADE_EFFECT]

export const EFFECT_LABEL: Record<string, string> = Object.fromEntries(EFFECT_CATALOG_ALL.map((e) => [e.type, e.label]))

/** Ma trận màu 3×3 (theo hàng: R←[r,g,b], G←…, B←…) — null nếu hiệu ứng không thuần màu */
export function colorMatrix(effect: EffectType, i: number): number[] | null {
  const mix = (a: number[], b: number[], t: number): number[] => a.map((v, k) => v * (1 - t) + b[k] * t)
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1]
  const SEPIA = [0.393, 0.769, 0.189, 0.349, 0.686, 0.168, 0.272, 0.534, 0.131]
  const LUMA = [0.299, 0.587, 0.114, 0.299, 0.587, 0.114, 0.299, 0.587, 0.114]
  switch (effect) {
    case 'warm':
      return [1 + 0.12 * i, 0.04 * i, 0, 0, 1 + 0.03 * i, 0, 0, 0, 1 - 0.18 * i]
    case 'cool':
      return [1 - 0.12 * i, 0, 0, 0, 1 + 0.02 * i, 0.03 * i, 0, 0.04 * i, 1 + 0.15 * i]
    case 'vintage':
      // pha nâu + giảm bão hoà
      return mix(mix(I, LUMA, 0.25 * i), SEPIA, 0.45 * i)
    case 'sepia':
      return mix(I, SEPIA, i)
    case 'grayscale':
      return mix(I, LUMA, i)
    default:
      return null
  }
}

/** Độ dày mỗi viền đen điện ảnh (tỉ lệ chiều cao khung) */
export const letterboxBar = (i: number, landscape: boolean): number => (landscape ? 0.06 + 0.07 * i : 0.04 + 0.05 * i)

/** Rung máy: mức phóng để có lề rung + vị trí lệch (−1..1 của lề) theo thời gian tuyệt đối (giây) */
export const shakeZoom = (i: number): number => 1.03 + 0.05 * i
export const SHAKE_FX = [11.3, 23.7] as const
export const SHAKE_FY = [13.1, 19.9] as const
export function shakeAt(tSec: number): { sx: number; sy: number } {
  return {
    sx: 0.6 * Math.sin(tSec * SHAKE_FX[0]) + 0.4 * Math.sin(tSec * SHAKE_FX[1]),
    sy: 0.6 * Math.sin(tSec * SHAKE_FY[0] + 1.7) + 0.4 * Math.sin(tSec * SHAKE_FY[1]),
  }
}

/** Lệch kênh màu (pixel, theo chiều rộng khung) */
export const rgbSplitPx = (i: number, width: number): number => Math.max(1, Math.round(width * (0.003 + 0.009 * i)))
/** Hạt phim: cường độ nhiễu FFmpeg (0..100) và độ đậm lớp nhiễu ở Preview */
export const grainStrength = (i: number): number => Math.round(8 + 22 * i)
export const grainAlpha = (i: number): number => 0.06 + 0.14 * i
/** Toả sáng: độ nhoè (sigma theo cạnh ngắn 1080) và độ đậm lớp sáng */
export const glowSigma1080 = (i: number): number => 12 + 20 * i
export const glowOpacity = (i: number): number => 0.3 + 0.35 * i
/** Đen trắng gắt: hệ số tương phản */
export const bwContrast = (i: number): number => 1 + 0.6 * i
