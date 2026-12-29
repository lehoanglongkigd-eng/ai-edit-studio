/**
 * (0.18) BỘ MÀU CỦA HỘP TÍT. `hot` là kiểu người dùng đã chốt (chữ đỏ, hộp trắng viền đen, phụ đề đỏ viền trắng), `soft` là tông Beauty.
 * Các bộ còn lại để mỗi mẫu có sẵn trông một kiểu: cùng dáng hộp, khác màu.
 */
import { z } from 'zod'

export const BoxToneSchema = z.enum(['hot', 'soft', 'sun', 'navy', 'leaf', 'plum', 'night'])
export type BoxTone = z.infer<typeof BoxToneSchema>

export interface BoxPaint {
  /** chữ và bóng của hộp */
  red: string
  /** viền hộp */
  ink: string
  /** nền hộp */
  paper: string
}
export const BOX_TONES: Record<BoxTone, BoxPaint> = {
  hot: { red: '#E3121B', ink: '#111111', paper: '#FFFFFF' },
  soft: { red: '#B4475C', ink: '#4A2630', paper: '#FFFFFF' },
  sun: { red: '#C8102E', ink: '#1A1205', paper: '#FFDF4A' },
  navy: { red: '#1B3FB5', ink: '#0B1B4D', paper: '#FFFFFF' },
  leaf: { red: '#167A3A', ink: '#0C3A1D', paper: '#FFFFFF' },
  plum: { red: '#7428B5', ink: '#2A0B45', paper: '#FFFFFF' },
  night: { red: '#FFD43B', ink: '#FFD43B', paper: '#141414' },
}

/** phụ đề đi cùng hộp: màu chữ và màu viền chữ. `hot` bỏ trống = giữ màu đỏ đo từ clip mẫu */
export const SUB_TONES: Record<BoxTone, { color?: string; edge?: string }> = {
  hot: {},
  soft: { color: BOX_TONES.soft.red },
  sun: { color: '#FFDF4A', edge: '#1A1205' },
  navy: { color: BOX_TONES.navy.red },
  leaf: { color: BOX_TONES.leaf.red },
  plum: { color: BOX_TONES.plum.red },
  night: { color: '#FFD43B', edge: '#141414' },
}

/** một câu tả bộ màu cho người dùng */
export const TONE_SAY: Record<BoxTone, string> = {
  hot: 'Tít đỏ trong hộp trắng viền đen, phụ đề đỏ viền trắng.',
  soft: 'Tít trong hộp trắng, tông hồng dịu.',
  sun: 'Tít đỏ trong hộp vàng, phụ đề vàng viền đen.',
  navy: 'Tít xanh biển trong hộp trắng.',
  leaf: 'Tít xanh lá trong hộp trắng.',
  plum: 'Tít tím trong hộp trắng.',
  night: 'Tít vàng trong hộp đen như biển cảnh báo.',
}
