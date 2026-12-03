/**
 * DANH MỤC CHUYỂN CẢNH + công thức dùng chung Preview (Canvas) và Export (FFmpeg):
 *  - mặt nạ (lộ dần hình MỚI theo hình dạng): maskPath() cho Canvas ≡ maskGeq() cho geq;
 *  - chuyển động (trượt, đẩy, lia, phóng, xoay, nảy, rung, loé màu…): bảng MOTION — render-model (Preview)
 *    và graph.ts (Export) đọc CÙNG một công thức nên "thấy gì xuất nấy".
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
  // ── Cơ bản
  { type: 'fade', label: 'Hoà tan', group: 'basic', energy: 'calm', suggestSec: 0.6 },
  { type: 'dip', label: 'Mờ qua nền đen', group: 'basic', energy: 'calm', suggestSec: 0.8 },
  { type: 'blur', label: 'Nhoè dần', group: 'basic', energy: 'calm', suggestSec: 0.6 },
  { type: 'rise', label: 'Nổi lên', group: 'basic', energy: 'calm', suggestSec: 0.6 },
  { type: 'drop', label: 'Hạ xuống', group: 'basic', energy: 'calm', suggestSec: 0.6 },
  { type: 'drift-left', label: 'Lướt sang trái', group: 'basic', energy: 'calm', suggestSec: 0.6 },
  { type: 'drift-right', label: 'Lướt sang phải', group: 'basic', energy: 'calm', suggestSec: 0.6 },
  // ── Trượt & đẩy
  { type: 'slide-left', label: 'Trượt sang trái', group: 'slide', energy: 'medium', suggestSec: 0.5 },
  { type: 'slide-right', label: 'Trượt sang phải', group: 'slide', energy: 'medium', suggestSec: 0.5 },
  { type: 'slide-up', label: 'Trượt lên', group: 'slide', energy: 'medium', suggestSec: 0.5 },
  { type: 'slide-down', label: 'Trượt xuống', group: 'slide', energy: 'medium', suggestSec: 0.5 },
  { type: 'slide-ul', label: 'Trượt chéo lên trái', group: 'slide', energy: 'medium', suggestSec: 0.5 },
  { type: 'slide-ur', label: 'Trượt chéo lên phải', group: 'slide', energy: 'medium', suggestSec: 0.5 },
  { type: 'slide-dl', label: 'Trượt chéo xuống trái', group: 'slide', energy: 'medium', suggestSec: 0.5 },
  { type: 'slide-dr', label: 'Trượt chéo xuống phải', group: 'slide', energy: 'medium', suggestSec: 0.5 },
  { type: 'push-left', label: 'Đẩy sang trái', group: 'slide', energy: 'medium', suggestSec: 0.45 },
  { type: 'push-right', label: 'Đẩy sang phải', group: 'slide', energy: 'medium', suggestSec: 0.45 },
  { type: 'push-up', label: 'Đẩy lên', group: 'slide', energy: 'medium', suggestSec: 0.45 },
  { type: 'push-down', label: 'Đẩy xuống', group: 'slide', energy: 'medium', suggestSec: 0.45 },
  // ── Quét
  { type: 'wipe-left', label: 'Quét sang trái', group: 'wipe', energy: 'medium', suggestSec: 0.6 },
  { type: 'wipe-right', label: 'Quét sang phải', group: 'wipe', energy: 'medium', suggestSec: 0.6 },
  { type: 'wipe-up', label: 'Quét lên', group: 'wipe', energy: 'medium', suggestSec: 0.6 },
  { type: 'wipe-down', label: 'Quét xuống', group: 'wipe', energy: 'medium', suggestSec: 0.6 },
  { type: 'diag-tl', label: 'Quét chéo từ góc trên trái', group: 'wipe', energy: 'medium', suggestSec: 0.6 },
  { type: 'diag-tr', label: 'Quét chéo từ góc trên phải', group: 'wipe', energy: 'medium', suggestSec: 0.6 },
  { type: 'diag-bl', label: 'Quét chéo từ góc dưới trái', group: 'wipe', energy: 'medium', suggestSec: 0.6 },
  { type: 'diag-br', label: 'Quét chéo từ góc dưới phải', group: 'wipe', energy: 'medium', suggestSec: 0.6 },
  { type: 'wave-right', label: 'Quét gợn sóng ngang', group: 'wipe', energy: 'medium', suggestSec: 0.7 },
  { type: 'wave-down', label: 'Quét gợn sóng dọc', group: 'wipe', energy: 'medium', suggestSec: 0.7 },
  { type: 'zigzag', label: 'Quét răng cưa', group: 'wipe', energy: 'medium', suggestSec: 0.6 },
  { type: 'clock', label: 'Quét kim đồng hồ', group: 'wipe', energy: 'medium', suggestSec: 0.7 },
  { type: 'clock-ccw', label: 'Quét ngược kim đồng hồ', group: 'wipe', energy: 'medium', suggestSec: 0.7 },
  { type: 'fan', label: 'Quạt mở từ trên', group: 'wipe', energy: 'medium', suggestSec: 0.7 },
  { type: 'windmill', label: 'Chong chóng', group: 'wipe', energy: 'dynamic', suggestSec: 0.6 },
  { type: 'blinds-h', label: 'Rèm ngang', group: 'wipe', energy: 'medium', suggestSec: 0.6 },
  { type: 'blinds-v', label: 'Rèm dọc', group: 'wipe', energy: 'medium', suggestSec: 0.6 },
  { type: 'bars-v', label: 'Thanh dọc rơi so le', group: 'wipe', energy: 'dynamic', suggestSec: 0.7 },
  { type: 'bars-h', label: 'Thanh ngang trượt so le', group: 'wipe', energy: 'dynamic', suggestSec: 0.7 },
  { type: 'stripes', label: 'Sọc chéo', group: 'wipe', energy: 'medium', suggestSec: 0.6 },
  // ── Hình khối
  { type: 'circle', label: 'Mở vòng tròn', group: 'shape', energy: 'medium', suggestSec: 0.6 },
  { type: 'circle-out', label: 'Khép vòng tròn', group: 'shape', energy: 'medium', suggestSec: 0.6 },
  { type: 'diamond', label: 'Mở hình thoi', group: 'shape', energy: 'medium', suggestSec: 0.6 },
  { type: 'diamond-out', label: 'Khép hình thoi', group: 'shape', energy: 'medium', suggestSec: 0.6 },
  { type: 'iris', label: 'Mở khung chữ nhật', group: 'shape', energy: 'medium', suggestSec: 0.6 },
  { type: 'iris-out', label: 'Khép khung chữ nhật', group: 'shape', energy: 'medium', suggestSec: 0.6 },
  { type: 'hexagon', label: 'Mở lục giác', group: 'shape', energy: 'medium', suggestSec: 0.6 },
  { type: 'triangle', label: 'Mở tam giác', group: 'shape', energy: 'medium', suggestSec: 0.6 },
  { type: 'cross', label: 'Mở chữ thập', group: 'shape', energy: 'medium', suggestSec: 0.6 },
  { type: 'x-wipe', label: 'Mở chữ X', group: 'shape', energy: 'dynamic', suggestSec: 0.6 },
  { type: 'split-h', label: 'Tách đôi ngang', group: 'shape', energy: 'medium', suggestSec: 0.6 },
  { type: 'split-v', label: 'Tách đôi dọc', group: 'shape', energy: 'medium', suggestSec: 0.6 },
  { type: 'barn-h', label: 'Khép cửa ngang', group: 'shape', energy: 'medium', suggestSec: 0.6 },
  { type: 'barn-v', label: 'Khép cửa dọc', group: 'shape', energy: 'medium', suggestSec: 0.6 },
  { type: 'checker', label: 'Ô bàn cờ', group: 'shape', energy: 'dynamic', suggestSec: 0.7 },
  { type: 'blocks', label: 'Tan ô ngẫu nhiên', group: 'shape', energy: 'dynamic', suggestSec: 0.7 },
  // ── Chuyển động
  { type: 'zoom-in', label: 'Phóng vào', group: 'motion', energy: 'medium', suggestSec: 0.5 },
  { type: 'zoom-out', label: 'Thu nhỏ vào', group: 'motion', energy: 'medium', suggestSec: 0.5 },
  { type: 'zoom-blur', label: 'Phóng nhoè', group: 'motion', energy: 'dynamic', suggestSec: 0.45 },
  { type: 'pop-in', label: 'Nảy vào', group: 'motion', energy: 'dynamic', suggestSec: 0.5 },
  { type: 'spin', label: 'Xoay vào', group: 'motion', energy: 'dynamic', suggestSec: 0.5 },
  { type: 'spin-back', label: 'Xoay ngược vào', group: 'motion', energy: 'dynamic', suggestSec: 0.5 },
  { type: 'twirl', label: 'Xoáy vào', group: 'motion', energy: 'dynamic', suggestSec: 0.6 },
  { type: 'whip-left', label: 'Lia nhanh sang trái', group: 'motion', energy: 'dynamic', suggestSec: 0.3 },
  { type: 'whip-right', label: 'Lia nhanh sang phải', group: 'motion', energy: 'dynamic', suggestSec: 0.3 },
  { type: 'whip-up', label: 'Lia nhanh lên', group: 'motion', energy: 'dynamic', suggestSec: 0.3 },
  { type: 'whip-down', label: 'Lia nhanh xuống', group: 'motion', energy: 'dynamic', suggestSec: 0.3 },
  { type: 'shake', label: 'Rung lắc', group: 'motion', energy: 'dynamic', suggestSec: 0.4 },
  // ── Hiệu ứng
  { type: 'flash', label: 'Loé sáng trắng', group: 'stylish', energy: 'dynamic', suggestSec: 0.35 },
  { type: 'flash-black', label: 'Chớp đen', group: 'stylish', energy: 'dynamic', suggestSec: 0.3 },
  { type: 'burn', label: 'Loé cam (cháy phim)', group: 'stylish', energy: 'dynamic', suggestSec: 0.45 },
  { type: 'glitch', label: 'Nhiễu số (glitch)', group: 'stylish', energy: 'dynamic', suggestSec: 0.3 },
]

export const TRANSITION_LABEL: Record<string, string> = Object.fromEntries(TRANSITION_CATALOG.map((t) => [t.type, t.label]))

export const GROUP_LABEL: Record<TransitionGroup, string> = {
  basic: 'Cơ bản',
  slide: 'Trượt & đẩy',
  wipe: 'Quét',
  shape: 'Hình khối',
  motion: 'Chuyển động',
  stylish: 'Hiệu ứng',
}

// ───────────────────────── Chuyển động (Preview ≡ Export) ─────────────────────────

/** Tham số các kiểu chuyển động (dùng chung Preview/Export) */
export const ZOOM_IN_FROM = 1.2
export const ZOOM_OUT_FROM = 0.75
export const SPIN_DEG = -35
export const SPIN_SCALE_FROM = 0.55
/** whip: độ nhoè tối đa theo hướng lia (sigma theo cạnh ngắn 1080) */
export const WHIP_BLUR_1080 = 40
export const BLUR_MAX_SIGMA_1080 = 24
/** glitch: độ lệch kênh màu tối đa (tỉ lệ chiều rộng) và biên độ rung ngang */
export const GLITCH_SHIFT = 0.025
export const GLITCH_JITTER = 0.018
/** Tần số rung glitch (rad/giây) — dùng sin(t) để Preview/Export giống nhau */
export const GLITCH_FREQ = 97
/** rung lắc: biên độ (tỉ lệ khung) + tần số (rad/giây) theo hai trục; hình phóng nhẹ để không lộ mép */
export const SHAKE_AMP = 0.035
export const SHAKE_WX = 71
export const SHAKE_WY = 89
/** nảy vào: hệ số "vượt" của easeOutBack */
export const POP_OVERSHOOT = 1.70158

export interface MotionRecipe {
  /** hình mới mờ dần vào (alpha × tiến độ) */
  fade?: boolean
  /** lệch vị trí ban đầu (× rộng, × cao) → về 0 theo easeOutCubic */
  slide?: readonly [number, number]
  /** đẩy: như trượt, đồng thời hình CŨ bị đẩy ra theo hướng ngược */
  push?: readonly [number, number]
  /** lia nhanh: lệch (× rộng, × cao) theo whipEase */
  whip?: readonly [number, number]
  /** tỉ lệ ban đầu → 1 (easeOutCubic) */
  scaleFrom?: number
  /** nảy: tỉ lệ ban đầu → vượt quá → 1 (easeOutBack) */
  popFrom?: number
  /** góc xoay ban đầu (độ) → 0 (easeOutCubic) */
  rotateFrom?: number
  /** nhoè giảm dần tuyến tính: sigma tối đa (theo cạnh ngắn 1080) + hướng */
  blur?: { sigma: number; dir: 'both' | 'h' | 'v' }
  /** lớp màu phủ mờ dần tuyến tính (#RRGGBB) */
  flash?: string
  glitch?: boolean
  shake?: boolean
  /** hình mới hiện ngay (không cần hình trước nằm dưới) */
  noUnderlay?: boolean
}

const S = (dx: number, dy: number): readonly [number, number] => [dx, dy] as const
const DRIFT = 0.08

/** Công thức chuyển động của từng kiểu (kiểu mặt nạ không có chuyển động → {}) */
export const MOTION: Partial<Record<TransitionType, MotionRecipe>> = {
  fade: { fade: true },
  dip: { fade: true, noUnderlay: true },
  blur: { fade: true, blur: { sigma: BLUR_MAX_SIGMA_1080, dir: 'both' } },
  rise: { fade: true, slide: S(0, DRIFT) },
  drop: { fade: true, slide: S(0, -DRIFT) },
  'drift-left': { fade: true, slide: S(DRIFT, 0) },
  'drift-right': { fade: true, slide: S(-DRIFT, 0) },
  'slide-left': { slide: S(1, 0) },
  'slide-right': { slide: S(-1, 0) },
  'slide-up': { slide: S(0, 1) },
  'slide-down': { slide: S(0, -1) },
  'slide-ul': { slide: S(1, 1) },
  'slide-ur': { slide: S(-1, 1) },
  'slide-dl': { slide: S(1, -1) },
  'slide-dr': { slide: S(-1, -1) },
  'push-left': { push: S(1, 0) },
  'push-right': { push: S(-1, 0) },
  'push-up': { push: S(0, 1) },
  'push-down': { push: S(0, -1) },
  'zoom-in': { fade: true, scaleFrom: ZOOM_IN_FROM },
  'zoom-out': { fade: true, scaleFrom: ZOOM_OUT_FROM },
  'zoom-blur': { fade: true, scaleFrom: 1.35, blur: { sigma: BLUR_MAX_SIGMA_1080, dir: 'both' } },
  'pop-in': { fade: true, popFrom: 0.5 },
  spin: { fade: true, scaleFrom: SPIN_SCALE_FROM, rotateFrom: SPIN_DEG },
  'spin-back': { fade: true, scaleFrom: SPIN_SCALE_FROM, rotateFrom: -SPIN_DEG },
  twirl: { fade: true, scaleFrom: 0.3, rotateFrom: -180 },
  'whip-left': { whip: S(1, 0), blur: { sigma: WHIP_BLUR_1080, dir: 'h' } },
  'whip-right': { whip: S(-1, 0), blur: { sigma: WHIP_BLUR_1080, dir: 'h' } },
  'whip-up': { whip: S(0, 1), blur: { sigma: WHIP_BLUR_1080, dir: 'v' } },
  'whip-down': { whip: S(0, -1), blur: { sigma: WHIP_BLUR_1080, dir: 'v' } },
  shake: { shake: true, scaleFrom: 1 + 2.3 * SHAKE_AMP, noUnderlay: true },
  flash: { flash: '#FFFFFF', noUnderlay: true },
  'flash-black': { flash: '#000000', noUnderlay: true },
  burn: { flash: '#FF8A1F', noUnderlay: true },
  glitch: { glitch: true, noUnderlay: true },
}

const NO_MOTION: MotionRecipe = {}
export const motionOf = (t: TransitionType): MotionRecipe => MOTION[t] ?? NO_MOTION

/** easeOutBack: 0 → vượt quá 1 → 1 */
export const backOut = (p: number): number => {
  const q = Math.min(1, Math.max(0, p)) - 1
  return 1 + (POP_OVERSHOOT + 1) * q * q * q + POP_OVERSHOOT * q * q
}

// ───────────────────────── Mặt nạ (Preview ≡ Export) ─────────────────────────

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
  'diag-tr',
  'diag-bl',
  'cross',
  'x-wipe',
  'barn-h',
  'barn-v',
  'iris-out',
  'circle-out',
  'diamond-out',
  'clock-ccw',
  'fan',
  'windmill',
  'stripes',
  'blocks',
  'bars-v',
  'bars-h',
  'wave-right',
  'wave-down',
  'zigzag',
  'hexagon',
  'triangle',
] as const
export type MaskKind = (typeof MASK_TYPES)[number]
const MASK_SET = new Set<string>(MASK_TYPES)
export const isMaskTransition = (t: TransitionType): t is MaskKind => MASK_SET.has(t)

/** Số dải rèm / số ô bàn cờ theo cạnh */
export const BLINDS = 8
export const CHECKER = 6
/** sọc chéo, ô tan ngẫu nhiên, thanh so le */
export const STRIPES = 10
export const CELLS = 8
export const BARS = 12
/** gợn sóng: biên độ (tỉ lệ cạnh) + số chu kỳ; răng cưa: số đoạn */
export const WAVE_AMP = 0.05
export const WAVE_CYCLES = 3
export const ZIGZAG = 8

/** số giả ngẫu nhiên 0..1 cố định theo ô (i, j) — cùng công thức ở geq */
export function cellHash(i: number, j: number): number {
  const v = Math.abs(Math.sin(i * 12.9898 + j * 78.233)) * 43758.5453
  return v - Math.floor(v)
}
const hashGeq = (I: string, J: string): string => `mod(abs(sin((${I})*12.9898+(${J})*78.233))*43758.5453,1)`

/** đa giác đều (tâm khung): số cạnh + góc đỉnh đầu tiên */
const NGON = { hexagon: { n: 6, rot: 0 }, triangle: { n: 3, rot: -Math.PI / 2 } } as const
const num = (v: number): string => `(${(Math.abs(v) < 1e-9 ? 0 : v).toFixed(6)})`

/**
 * Điều kiện FFmpeg geq (≠0 = đã lộ) cho mặt nạ — X,Y,W,H là toạ độ/kích thước khung của lớp, P là biểu thức tiến độ 0..1.
 * Dùng cùng hình học với maskPath() để Preview và Export giống nhau.
 */
export function maskGeq(kind: MaskKind, P: string): string {
  const u = '(X-W/2)/W'
  const v = '(Y-H/2)/H'
  const ang = 'atan2(X-W/2,H/2-Y)' // góc từ 12 giờ theo chiều kim đồng hồ (-π..π)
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
      return `lte(mod(${ang}+2*PI,2*PI),2*PI*${P})`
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
    case 'diag-tr':
      return `lte((W-X)/W+Y/H,2*${P})`
    case 'diag-bl':
      return `gte((W-X)/W+Y/H,2-2*${P})`
    case 'cross':
      return `max(lte(abs(X-W/2),W/2*${P}),lte(abs(Y-H/2),H/2*${P}))`
    case 'x-wipe':
      return `lte(min(abs(${u}-${v}),abs(${u}+${v})),0.5*${P})`
    case 'barn-h':
      return `gte(abs(X-W/2),W/2*(1-${P}))`
    case 'barn-v':
      return `gte(abs(Y-H/2),H/2*(1-${P}))`
    case 'iris-out':
      return `max(gte(abs(X-W/2),W/2*(1-${P})),gte(abs(Y-H/2),H/2*(1-${P})))`
    case 'circle-out':
      return `gte(hypot(X-W/2,Y-H/2),(1-${P})*hypot(W,H)/2)`
    case 'diamond-out':
      return `gte(abs(X-W/2)/W+abs(Y-H/2)/H,1-${P})`
    case 'clock-ccw':
      return `lte(mod(atan2(W/2-X,H/2-Y)+2*PI,2*PI),2*PI*${P})`
    case 'fan':
      return `lte(abs(${ang}),PI*${P})`
    case 'windmill':
      return `lte(mod(${ang}+2*PI,PI/2),PI/2*${P})`
    case 'stripes': {
      const q = 2 / STRIPES
      return `lte(mod(X/W+Y/H,${q}),${q}*${P})`
    }
    case 'blocks':
      return `lt(${hashGeq(`floor(X*${CELLS}/W)`, `floor(Y*${CELLS}/H)`)},${P})`
    case 'bars-v':
      return `lte(Y,H*clip(2*${P}-${hashGeq(`floor(X*${BARS}/W)`, '1')},0,1))`
    case 'bars-h':
      return `lte(X,W*clip(2*${P}-${hashGeq(`floor(Y*${BARS}/H)`, '2')},0,1))`
    case 'wave-right':
      return `lte(X,W*(1.2*${P}-0.1+${WAVE_AMP}*sin(Y/H*${2 * WAVE_CYCLES}*PI)))`
    case 'wave-down':
      return `lte(Y,H*(1.2*${P}-0.1+${WAVE_AMP}*sin(X/W*${2 * WAVE_CYCLES}*PI)))`
    case 'zigzag':
      return `lte(X,W*(1.2*${P}-0.1+${WAVE_AMP}*(abs(mod(Y/H*${ZIGZAG},2)-1)*2-1)))`
    case 'hexagon':
    case 'triangle': {
      const { n, rot } = NGON[kind]
      const parts: string[] = []
      for (let k = 0; k < n; k++) {
        const phi = rot + ((2 * k + 1) * Math.PI) / n
        parts.push(`lte((X-W/2)*${num(Math.cos(phi))}+(Y-H/2)*${num(Math.sin(phi))},${P}*hypot(W,H)/2)`)
      }
      return parts.join('*')
    }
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
  const R = Math.hypot(bw, bh)
  /** đa giác — luôn cùng chiều quay để các mảnh chồng nhau vẫn "cộng" (luật nonzero của Canvas) */
  const poly = (pts: [number, number][]): void => {
    let area = 0
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) area += (pts[j][0] - pts[i][0]) * (pts[j][1] + pts[i][1])
    const q = area < 0 ? [...pts].reverse() : pts
    sink.moveTo(q[0][0], q[0][1])
    for (const r of q.slice(1)) sink.lineTo(r[0], r[1])
    sink.closePath()
  }
  const sector = (a0: number, a1: number): void => {
    if (a1 - a0 <= 0) return
    sink.moveTo(0, 0)
    sink.arc(0, 0, R, a0, a1)
    sink.closePath()
  }
  /** vùng NGOÀI một đường cong kín (lồi, đối xứng) — 4 mảnh góc phần tư, không cần lỗ thủng */
  const outside = (edge: (a: number) => [number, number]): void => {
    const B = R * 2
    for (let qd = 0; qd < 4; qd++) {
      const a0 = (qd * Math.PI) / 2
      const a1 = a0 + Math.PI / 2
      const sx = Math.cos(a0 + Math.PI / 4) > 0 ? 1 : -1
      const sy = Math.sin(a0 + Math.PI / 4) > 0 ? 1 : -1
      const pts: [number, number][] = [
        [B * Math.cos(a0), B * Math.sin(a0)],
        [sx * B, sy * B],
        [B * Math.cos(a1), B * Math.sin(a1)],
      ]
      const N = 24
      for (let i = N; i >= 0; i--) pts.push(edge(a0 + ((a1 - a0) * i) / N))
      poly(pts)
    }
  }
  /** mép quét theo hàm tỉ lệ f(t∈0..1) dọc trục (ngang: x = L + bw·f(y)) */
  const edgeWipe = (f: (s: number) => number, samples: number[], vertical: boolean): void => {
    const pts: [number, number][] = []
    if (!vertical) {
      pts.push([L, T])
      for (const s of samples) pts.push([L + bw * f(s), T + bh * s])
      pts.push([L, T + bh])
    } else {
      pts.push([L, T])
      for (const s of samples) pts.push([L + bw * s, T + bh * f(s)])
      pts.push([L + bw, T])
    }
    poly(pts)
  }
  const range = (n: number): number[] => Array.from({ length: n + 1 }, (_, i) => i / n)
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
    case 'clock':
      return sector(-Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, p))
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
    case 'diag-tr':
      return poly([
        [-L, T],
        [-L - 2 * p * bw, T],
        [-L, T + 2 * p * bh],
      ])
    case 'diag-bl':
      return poly([
        [L, -T],
        [L + 2 * p * bw, -T],
        [L, -T - 2 * p * bh],
      ])
    case 'cross':
      sink.rect((-bw / 2) * p, T, bw * p, bh)
      return sink.rect(L, (-bh / 2) * p, bw, bh * p)
    case 'x-wipe': {
      const d = 0.5 * p
      const P = (uu: number, vv: number): [number, number] => [uu * bw, vv * bh]
      poly([P(-1, -1 - d), P(1, 1 - d), P(1, 1 + d), P(-1, -1 + d)])
      return poly([P(-1, 1 - d), P(1, -1 - d), P(1, -1 + d), P(-1, 1 + d)])
    }
    case 'barn-h':
      sink.rect(L, T, (bw / 2) * p, bh)
      return sink.rect(bw / 2 - (bw / 2) * p, T, (bw / 2) * p, bh)
    case 'barn-v':
      sink.rect(L, T, bw, (bh / 2) * p)
      return sink.rect(L, bh / 2 - (bh / 2) * p, bw, (bh / 2) * p)
    case 'iris-out':
      sink.rect(L, T, (bw / 2) * p, bh)
      sink.rect(bw / 2 - (bw / 2) * p, T, (bw / 2) * p, bh)
      sink.rect(L, T, bw, (bh / 2) * p)
      return sink.rect(L, bh / 2 - (bh / 2) * p, bw, (bh / 2) * p)
    case 'circle-out': {
      const r = ((1 - p) * Math.hypot(bw, bh)) / 2
      return outside((a) => [r * Math.cos(a), r * Math.sin(a)])
    }
    case 'diamond-out': {
      const k = 1 - p
      // điểm trên mép thoi |x|/bw + |y|/bh = k theo hướng góc a
      return outside((a) => {
        const c = Math.cos(a)
        const s = Math.sin(a)
        const t = k / (Math.abs(c) / bw + Math.abs(s) / bh || 1)
        return [t * c, t * s]
      })
    }
    case 'clock-ccw':
      return sector(-Math.PI / 2 - Math.PI * 2 * Math.min(1, p), -Math.PI / 2)
    case 'fan':
      return sector(-Math.PI / 2 - Math.PI * Math.min(1, p), -Math.PI / 2 + Math.PI * Math.min(1, p))
    case 'windmill':
      for (let k = 0; k < 4; k++) sector(-Math.PI / 2 + (k * Math.PI) / 2, -Math.PI / 2 + (k * Math.PI) / 2 + (Math.PI / 2) * Math.min(1, p))
      return
    case 'stripes': {
      const q = 2 / STRIPES
      for (let k = 0; k < STRIPES; k++) {
        const c0 = k * q
        const c1 = c0 + q * p
        if (c1 <= c0) continue
        const P = (uu: number, vv: number): [number, number] => [L + uu * bw, T + vv * bh]
        poly([P(c0, 0), P(c1, 0), P(c1 - 1, 1), P(c0 - 1, 1)])
      }
      return
    }
    case 'blocks': {
      const cw = bw / CELLS
      const ch = bh / CELLS
      for (let i = 0; i < CELLS; i++) for (let j = 0; j < CELLS; j++) if (cellHash(i, j) < p) sink.rect(L + i * cw, T + j * ch, cw, ch)
      return
    }
    case 'bars-v':
      for (let i = 0; i < BARS; i++) {
        const q = Math.max(0, Math.min(1, 2 * p - cellHash(i, 1)))
        if (q > 0) sink.rect(L + (i * bw) / BARS, T, bw / BARS, bh * q)
      }
      return
    case 'bars-h':
      for (let j = 0; j < BARS; j++) {
        const q = Math.max(0, Math.min(1, 2 * p - cellHash(j, 2)))
        if (q > 0) sink.rect(L, T + (j * bh) / BARS, bw * q, bh / BARS)
      }
      return
    case 'wave-right':
      return edgeWipe((s) => 1.2 * p - 0.1 + WAVE_AMP * Math.sin(s * 2 * WAVE_CYCLES * Math.PI), range(16 * WAVE_CYCLES), false)
    case 'wave-down':
      return edgeWipe((s) => 1.2 * p - 0.1 + WAVE_AMP * Math.sin(s * 2 * WAVE_CYCLES * Math.PI), range(16 * WAVE_CYCLES), true)
    case 'zigzag':
      // mép thẳng giữa các đỉnh răng → chỉ cần các đỉnh
      return edgeWipe((s) => 1.2 * p - 0.1 + WAVE_AMP * (Math.abs((((s * ZIGZAG) % 2) + 2) % 2 - 1) * 2 - 1), range(ZIGZAG), false)
    case 'hexagon':
    case 'triangle': {
      const { n, rot } = NGON[kind]
      const rr = (p * Math.hypot(bw, bh)) / 2 / Math.cos(Math.PI / n)
      if (rr <= 0) return
      return poly(Array.from({ length: n }, (_, k): [number, number] => [rr * Math.cos(rot + (2 * Math.PI * k) / n), rr * Math.sin(rot + (2 * Math.PI * k) / n)]))
    }
  }
}

/** Chọn chuyển cảnh theo độ mạnh (kiểu edit tự động đa dạng) */
export function transitionsByEnergy(energy: TransitionEnergy | 'any', exclude: TransitionType[] = ['none']): TransitionType[] {
  return TRANSITION_CATALOG.filter((t) => (energy === 'any' || t.energy === energy) && !exclude.includes(t.type)).map((t) => t.type)
}
