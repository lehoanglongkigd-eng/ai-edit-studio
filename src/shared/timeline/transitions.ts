/**
 * DANH MỤC CHUYỂN CẢNH + công thức mặt nạ dùng chung Preview (Canvas path) và Export (FFmpeg geq).
 * Mỗi mặt nạ định nghĩa vùng đã lộ ra của hình MỚI theo tiến độ p (0..1),
 * trong hộp bao của lớp (bw × bh, gốc toạ độ ở tâm).
 */
import type { TransitionType } from '../schema/project'

export type TransitionGroup = 'basic' | 'slide' | 'wipe' | 'shape' | 'motion' | 'stylish'
export type TransitionEnergy = 'calm' | 'medium' | 'dynamic'

export interface TransitionInfo {
  type: TransitionType
  label: string
  group: TransitionGroup
  /** độ "mạnh" — kiểu edit chọn theo nhịp: kể chuyện → calm, mạng xã hội → dynamic */
  energy: TransitionEnergy
  /** thời lượng gợi ý (giây) */
  suggestSec: number
}

export const TRANSITION_CATALOG: TransitionInfo[] = [
  { type: 'none', label: 'Không', group: 'basic', energy: 'calm', suggestSec: 0 },
  { type: 'fade', label: 'Hoà tan', group: 'basic', energy: 'calm', suggestSec: 0.6 },
  { type: 'dip', label: 'Mờ qua nền đen', group: 'basic', energy: 'calm', suggestSec: 0.8 },
  { type: 'flash', label: 'Loé sáng trắng', group: 'stylish', energy: 'dynamic', suggestSec: 0.35 },
  { type: 'blur', label: 'Nhoè dần', group: 'basic', energy: 'calm', suggestSec: 0.6 },
  { type: 'zoom-in', label: 'Phóng vào', group: 'motion', energy: 'medium', suggestSec: 0.5 },
  { type: 'zoom-out', label: 'Thu nhỏ vào', group: 'motion', energy: 'medium', suggestSec: 0.5 },
  { type: 'spin', label: 'Xoay vào', group: 'motion', energy: 'dynamic', suggestSec: 0.5 },
  { type: 'whip-left', label: 'Lia nhanh sang trái', group: 'motion', energy: 'dynamic', suggestSec: 0.3 },
  { type: 'whip-right', label: 'Lia nhanh sang phải', group: 'motion', energy: 'dynamic', suggestSec: 0.3 },
  { type: 'glitch', label: 'Nhiễu số (glitch)', group: 'stylish', energy: 'dynamic', suggestSec: 0.3 },
  { type: 'slide-left', label: 'Trượt sang trái', group: 'slide', energy: 'medium', suggestSec: 0.5 },
  { type: 'slide-right', label: 'Trượt sang phải', group: 'slide', energy: 'medium', suggestSec: 0.5 },
  { type: 'slide-up', label: 'Trượt lên', group: 'slide', energy: 'medium', suggestSec: 0.5 },
  { type: 'slide-down', label: 'Trượt xuống', group: 'slide', energy: 'medium', suggestSec: 0.5 },
  { type: 'wipe-left', label: 'Quét sang trái', group: 'wipe', energy: 'medium', suggestSec: 0.6 },
  { type: 'wipe-right', label: 'Quét sang phải', group: 'wipe', energy: 'medium', suggestSec: 0.6 },
  { type: 'wipe-up', label: 'Quét lên', group: 'wipe', energy: 'medium', suggestSec: 0.6 },
  { type: 'wipe-down', label: 'Quét xuống', group: 'wipe', energy: 'medium', suggestSec: 0.6 },
  { type: 'diag-tl', label: 'Quét chéo từ góc trên', group: 'wipe', energy: 'medium', suggestSec: 0.6 },
  { type: 'diag-br', label: 'Quét chéo từ góc dưới', group: 'wipe', energy: 'medium', suggestSec: 0.6 },
  { type: 'clock', label: 'Quét kim đồng hồ', group: 'wipe', energy: 'medium', suggestSec: 0.7 },
  { type: 'blinds-h', label: 'Rèm ngang', group: 'wipe', energy: 'medium', suggestSec: 0.6 },
  { type: 'blinds-v', label: 'Rèm dọc', group: 'wipe', energy: 'medium', suggestSec: 0.6 },
  { type: 'circle', label: 'Mở vòng tròn', group: 'shape', energy: 'medium', suggestSec: 0.6 },
  { type: 'diamond', label: 'Mở hình thoi', group: 'shape', energy: 'medium', suggestSec: 0.6 },
  { type: 'iris', label: 'Mở khung chữ nhật', group: 'shape', energy: 'medium', suggestSec: 0.6 },
  { type: 'split-h', label: 'Tách đôi ngang', group: 'shape', energy: 'medium', suggestSec: 0.6 },
  { type: 'split-v', label: 'Tách đôi dọc', group: 'shape', energy: 'medium', suggestSec: 0.6 },
  { type: 'checker', label: 'Ô bàn cờ', group: 'shape', energy: 'dynamic', suggestSec: 0.7 },
]

export const TRANSITION_LABEL: Record<string, string> = Object.fromEntries(TRANSITION_CATALOG.map((t) => [t.type, t.label]))

export const GROUP_LABEL: Record<TransitionGroup, string> = {
  basic: 'Cơ bản',
  slide: 'Trượt',
  wipe: 'Quét',
  shape: 'Hình khối',
  motion: 'Chuyển động',
  stylish: 'Hiệu ứng',
}

/** Các kiểu dùng mặt nạ (lộ dần hình mới theo hình dạng) */
export const MASK_TYPES = [
  'wipe-left',
  'wipe-right',
  'wipe-up',
  'wipe-down',
  'circle',
  'diamond',
  'iris',
  'split-h',
  'split-v',
  'clock',
  'blinds-h',
  'blinds-v',
  'diag-tl',
  'diag-br',
  'checker',
] as const
export type MaskKind = (typeof MASK_TYPES)[number]
const MASK_SET = new Set<string>(MASK_TYPES)
export const isMaskTransition = (t: TransitionType): t is MaskKind => MASK_SET.has(t)

/** Số dải rèm / số ô bàn cờ theo cạnh */
export const BLINDS = 8
export const CHECKER = 6

/**
 * Điều kiện FFmpeg geq (1 = đã lộ) cho mặt nạ — X,Y,W,H là toạ độ/kích thước khung của lớp, P là biểu thức tiến độ 0..1.
 * Dùng cùng hình học với maskPath() để Preview và Export giống nhau.
 */
export function maskGeq(kind: MaskKind, P: string): string {
  switch (kind) {
    case 'wipe-left':
      return `gte(X,W*(1-${P}))`
    case 'wipe-right':
      return `lte(X,W*${P})`
    case 'wipe-up':
      return `gte(Y,H*(1-${P}))`
    case 'wipe-down':
      return `lte(Y,H*${P})`
    case 'circle':
      return `lte(hypot(X-W/2,Y-H/2),${P}*hypot(W,H)/2)`
    case 'diamond':
      return `lte(abs(X-W/2)/W+abs(Y-H/2)/H,${P})`
    case 'iris':
      return `lte(abs(X-W/2),W/2*${P})*lte(abs(Y-H/2),H/2*${P})`
    case 'split-h':
      return `lte(abs(X-W/2),W/2*${P})`
    case 'split-v':
      return `lte(abs(Y-H/2),H/2*${P})`
    case 'clock':
      // góc tính từ 12 giờ, theo chiều kim đồng hồ
      return `lte(mod(atan2(X-W/2,H/2-Y)+2*PI,2*PI),2*PI*${P})`
    case 'blinds-h':
      return `lte(mod(Y,H/${BLINDS}),H/${BLINDS}*${P})`
    case 'blinds-v':
      return `lte(mod(X,W/${BLINDS}),W/${BLINDS}*${P})`
    case 'diag-tl':
      return `lte(X/W+Y/H,2*${P})`
    case 'diag-br':
      return `gte(X/W+Y/H,2-2*${P})`
    case 'checker':
      // ô chẵn lộ trong nửa đầu, ô lẻ nửa sau (mỗi ô quét từ trên xuống)
      return `lte(mod(Y,H/${CHECKER}),H/${CHECKER}*clip(2*${P}-mod(floor(X*${CHECKER}/W)+floor(Y*${CHECKER}/H),2),0,1))`
  }
}

/** Giao diện tối thiểu của CanvasRenderingContext2D/Path2D để dựng đường mặt nạ (không phụ thuộc DOM) */
export interface PathSink {
  rect(x: number, y: number, w: number, h: number): void
  arc(x: number, y: number, r: number, a0: number, a1: number): void
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
  closePath(): void
}

/** Dựng vùng đã lộ (toạ độ gốc ở tâm hộp bw×bh) — tương đương maskGeq */
export function maskPath(sink: PathSink, kind: MaskKind, p: number, bw: number, bh: number): void {
  const L = -bw / 2
  const T = -bh / 2
  const poly = (pts: [number, number][]): void => {
    sink.moveTo(pts[0][0], pts[0][1])
    for (const q of pts.slice(1)) sink.lineTo(q[0], q[1])
    sink.closePath()
  }
  switch (kind) {
    case 'wipe-left':
      return sink.rect(bw / 2 - bw * p, T, bw * p, bh)
    case 'wipe-right':
      return sink.rect(L, T, bw * p, bh)
    case 'wipe-up':
      return sink.rect(L, bh / 2 - bh * p, bw, bh * p)
    case 'wipe-down':
      return sink.rect(L, T, bw, bh * p)
    case 'circle':
      return sink.arc(0, 0, (p * Math.hypot(bw, bh)) / 2, 0, Math.PI * 2)
    case 'diamond':
      return poly([
        [bw * p, 0],
        [0, bh * p],
        [-bw * p, 0],
        [0, -bh * p],
      ])
    case 'iris':
      return sink.rect((-bw / 2) * p, (-bh / 2) * p, bw * p, bh * p)
    case 'split-h':
      return sink.rect((-bw / 2) * p, T, bw * p, bh)
    case 'split-v':
      return sink.rect(L, (-bh / 2) * p, bw, bh * p)
    case 'clock': {
      if (p <= 0) return
      const R = Math.hypot(bw, bh)
      sink.moveTo(0, 0)
      sink.arc(0, 0, R, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, p))
      return sink.closePath()
    }
    case 'blinds-h':
      for (let i = 0; i < BLINDS; i++) sink.rect(L, T + (i * bh) / BLINDS, bw, (bh / BLINDS) * p)
      return
    case 'blinds-v':
      for (let i = 0; i < BLINDS; i++) sink.rect(L + (i * bw) / BLINDS, T, (bw / BLINDS) * p, bh)
      return
    case 'diag-tl':
      return poly([
        [L, T],
        [L + 2 * p * bw, T],
        [L, T + 2 * p * bh],
      ])
    case 'diag-br':
      return poly([
        [-L, -T],
        [-L - 2 * p * bw, -T],
        [-L, -T - 2 * p * bh],
      ])
    case 'checker': {
      const cw = bw / CHECKER
      const ch = bh / CHECKER
      for (let i = 0; i < CHECKER; i++)
        for (let j = 0; j < CHECKER; j++) {
          const q = Math.max(0, Math.min(1, 2 * p - ((i + j) % 2)))
          if (q > 0) sink.rect(L + i * cw, T + j * ch, cw, ch * q)
        }
      return
    }
  }
}

/** Tham số các kiểu chuyển động (dùng chung Preview/Export) */
export const ZOOM_OUT_FROM = 0.75
export const SPIN_DEG = -35
export const SPIN_SCALE_FROM = 0.55
/** whip: độ nhoè ngang tối đa (sigma theo cạnh ngắn 1080) */
export const WHIP_BLUR_1080 = 40
/** glitch: độ lệch kênh màu tối đa (tỉ lệ chiều rộng) và biên độ rung ngang */
export const GLITCH_SHIFT = 0.025
export const GLITCH_JITTER = 0.018
/** Tần số rung glitch (rad/giây) — dùng sin(t) để Preview/Export giống nhau */
export const GLITCH_FREQ = 97

/** Chọn chuyển cảnh theo độ mạnh (kiểu edit tự động đa dạng) */
export function transitionsByEnergy(energy: TransitionEnergy | 'any', exclude: TransitionType[] = ['none']): TransitionType[] {
  return TRANSITION_CATALOG.filter((t) => (energy === 'any' || t.energy === energy) && !exclude.includes(t.type)).map((t) => t.type)
}
