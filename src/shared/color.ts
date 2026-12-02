/**
 * BỘ CHỈNH MÀU — một công thức dùng chung cho Preview (SVG filter) và Export (FFmpeg curves +
 * colorchannelmixer + vignette) để màu xem trước ≈ màu video xuất.
 *
 *  1) Đường cong từng kênh: phơi sáng & cân bằng trắng (nhân) → tương phản (quanh 0.5) → độ sáng (cộng)
 *     → vùng tối / vùng sáng → phai màu (nâng điểm đen).
 *  2) Ma trận 3×3: bão hoà rồi xoay tông màu (cùng ma trận chuẩn của CSS/SVG).
 *  3) Vignette tối góc.
 */
import { isNeutralHsl } from './hsl'
import type { ColorAdjust } from './schema/project'

export const NEUTRAL_COLOR: ColorAdjust = { brightness: 0, contrast: 1, saturation: 1 }

/** Các thông số đầy đủ (mặc định trung tính) */
export function fullColor(c?: ColorAdjust | null): Required<Omit<ColorAdjust, 'look' | 'lookAmount' | 'hsl'>> {
  return {
    brightness: c?.brightness ?? 0,
    contrast: c?.contrast ?? 1,
    saturation: c?.saturation ?? 1,
    exposure: c?.exposure ?? 0,
    temperature: c?.temperature ?? 0,
    tint: c?.tint ?? 0,
    highlights: c?.highlights ?? 0,
    shadows: c?.shadows ?? 0,
    hue: c?.hue ?? 0,
    fade: c?.fade ?? 0,
    vignette: c?.vignette ?? 0,
    whites: c?.whites ?? 0,
    blacks: c?.blacks ?? 0,
  }
}

const EPS = 1e-4
export function isNeutralColor(c?: ColorAdjust | null): boolean {
  if (!c) return true
  const f = fullColor(c)
  return (
    Math.abs(f.brightness) < EPS &&
    Math.abs(f.contrast - 1) < EPS &&
    Math.abs(f.saturation - 1) < EPS &&
    Math.abs(f.exposure) < EPS &&
    Math.abs(f.temperature) < EPS &&
    Math.abs(f.tint) < EPS &&
    Math.abs(f.highlights) < EPS &&
    Math.abs(f.shadows) < EPS &&
    Math.abs(f.hue) < EPS &&
    Math.abs(f.fade) < EPS &&
    Math.abs(f.vignette) < EPS &&
    Math.abs(f.whites) < EPS &&
    Math.abs(f.blacks) < EPS &&
    isNeutralHsl(c.hsl)
  )
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)

/** Hệ số nhân từng kênh do nhiệt độ màu (ấm/lạnh) & sắc độ (xanh lá/tím hồng) */
export function wbGains(temperature: number, tint: number): [number, number, number] {
  return [1 + 0.1 * temperature + 0.04 * tint, 1 - 0.07 * tint, 1 - 0.12 * temperature + 0.04 * tint]
}

/** Đường cong kênh `ch` (0=R,1=G,2=B): giá trị vào 0..1 → ra 0..1 */
export function channelCurve(c: ColorAdjust | null | undefined, ch: 0 | 1 | 2, v: number): number {
  const f = fullColor(c)
  const g = wbGains(f.temperature, f.tint)[ch] * Math.pow(2, f.exposure)
  let x = v * g
  x = (x - 0.5) * f.contrast + 0.5
  x += f.brightness
  const ws = Math.pow(clamp01(1 - x / 0.6), 2)
  const wh = Math.pow(clamp01((x - 0.4) / 0.6), 2)
  x += 0.3 * f.shadows * ws + 0.3 * f.highlights * wh
  // điểm trắng / điểm đen: kéo đầu sáng & đầu tối của dải tông
  x += 0.18 * f.whites * Math.pow(clamp01((x - 0.55) / 0.45), 1.5) + 0.12 * f.blacks * Math.pow(clamp01(1 - x / 0.45), 1.5)
  x = 0.12 * f.fade + x * (1 - 0.18 * f.fade)
  return clamp01(x)
}

/** Lấy mẫu đường cong n điểm đều (0..1) cho 3 kênh */
export function curveTable(c: ColorAdjust | null | undefined, n = 33): [number[], number[], number[]] {
  const xs = Array.from({ length: n }, (_, i) => i / (n - 1))
  return ([0, 1, 2] as const).map((ch) => xs.map((x) => channelCurve(c, ch, x))) as [number[], number[], number[]]
}

/** Đường cong có khác đường thẳng y=x không */
export function curveIsIdentity(c: ColorAdjust | null | undefined): boolean {
  const t = curveTable(c, 9)
  return t.every((row) => row.every((v, i) => Math.abs(v - i / 8) < 0.002))
}

/** Ma trận 3×3 (theo hàng): bão hoà rồi xoay tông màu — như CSS saturate() + hue-rotate() */
export function satHueMatrix(c: ColorAdjust | null | undefined): number[] {
  const f = fullColor(c)
  const s = f.saturation
  const S = [
    0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s,
    0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s,
    0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s,
  ]
  const a = (f.hue * Math.PI) / 180
  const co = Math.cos(a)
  const si = Math.sin(a)
  const Hm = [
    0.213 + co * 0.787 - si * 0.213, 0.715 - co * 0.715 - si * 0.715, 0.072 - co * 0.072 + si * 0.928,
    0.213 - co * 0.213 + si * 0.143, 0.715 + co * 0.285 + si * 0.14, 0.072 - co * 0.072 - si * 0.283,
    0.213 - co * 0.213 - si * 0.787, 0.715 - co * 0.715 + si * 0.715, 0.072 + co * 0.928 + si * 0.072,
  ]
  const out: number[] = []
  for (let r = 0; r < 3; r++) for (let col = 0; col < 3; col++) out.push(Hm[r * 3] * S[col] + Hm[r * 3 + 1] * S[3 + col] + Hm[r * 3 + 2] * S[6 + col])
  return out
}

export const matrixIsIdentity = (m: number[]): boolean => m.every((v, i) => Math.abs(v - (i % 4 === 0 ? 1 : 0)) < 0.002)

/** Góc (radian) cho FFmpeg vignette theo độ mạnh 0..1 */
export const vignetteAngle = (amount: number): number => 0.15 + amount * 0.75

/** Độ tối ở góc khung (0..1) tương ứng — dùng cho Preview */
export const vignetteCornerDark = (amount: number): number => (amount <= 0 ? 0 : 1 - Math.pow(Math.cos(vignetteAngle(amount)), 4))

const n4 = (v: number): string => (Math.round(v * 10000) / 10000).toString()

/** Chuỗi bộ lọc FFmpeg cho clip (rỗng nếu trung tính) */
export function ffmpegColorFilters(c: ColorAdjust | null | undefined): string[] {
  if (!c || isNeutralColor(c)) return []
  const out: string[] = []
  if (!curveIsIdentity(c)) {
    const t = curveTable(c, 21)
    const pts = (row: number[]): string => row.map((y, i) => `${n4(i / 20)}/${n4(y)}`).join(' ')
    out.push(`curves=r='${pts(t[0])}':g='${pts(t[1])}':b='${pts(t[2])}'`)
  }
  const m = satHueMatrix(c)
  if (!matrixIsIdentity(m)) {
    const [rr, rg, rb, gr, gg, gb, br, bg, bb] = m.map(n4)
    out.push(`colorchannelmixer=rr=${rr}:rg=${rg}:rb=${rb}:gr=${gr}:gg=${gg}:gb=${gb}:br=${br}:bg=${bg}:bb=${bb}`)
  }
  const vg = c.vignette ?? 0
  if (vg > 0.001) out.push(`vignette=angle=${n4(vignetteAngle(vg))}`)
  return out
}

/** Bộ lọc màu có sẵn (giống "Filter" của CapCut) */
export interface ColorLook {
  id: string
  name: string
  /** màu đại diện cho ô xem nhanh */
  swatch: [string, string]
  params: Partial<ColorAdjust>
}

export const COLOR_LOOKS: ColorLook[] = [
  { id: 'none', name: 'Gốc', swatch: ['#8a8f98', '#3a3d44'], params: {} },
  { id: 'bright', name: 'Tươi sáng', swatch: ['#ffd27a', '#55b6ff'], params: { exposure: 0.15, contrast: 1.08, saturation: 1.2, shadows: 0.25 } },
  { id: 'warm', name: 'Ấm áp', swatch: ['#ffb36b', '#c45c2a'], params: { temperature: 0.5, saturation: 1.1, highlights: -0.1 } },
  { id: 'cool', name: 'Mát lạnh', swatch: ['#9ad7ff', '#2b5d8a'], params: { temperature: -0.5, tint: -0.05, contrast: 1.05 } },
  { id: 'food', name: 'Ẩm thực', swatch: ['#ffcc66', '#d9482b'], params: { temperature: 0.3, saturation: 1.3, exposure: 0.1, contrast: 1.06 } },
  { id: 'product', name: 'Sản phẩm trong', swatch: ['#f4f7fb', '#8fb6d9'], params: { exposure: 0.2, highlights: -0.2, shadows: 0.3, saturation: 1.05, temperature: -0.1 } },
  { id: 'skin', name: 'Da đẹp', swatch: ['#ffd9c7', '#d18a73'], params: { temperature: 0.18, tint: 0.1, highlights: -0.12, contrast: 0.95, saturation: 0.95, exposure: 0.08 } },
  { id: 'cinema', name: 'Điện ảnh', swatch: ['#e0a96d', '#1f4b5a'], params: { contrast: 1.15, saturation: 0.85, highlights: -0.2, shadows: 0.1, fade: 0.12, temperature: 0.12, vignette: 0.35 } },
  { id: 'vintage', name: 'Hoài cổ', swatch: ['#d9c08f', '#6b5a3e'], params: { fade: 0.35, saturation: 0.7, temperature: 0.3, contrast: 0.9, vignette: 0.3 } },
  { id: 'punch', name: 'Tương phản mạnh', swatch: ['#ff3d5a', '#111111'], params: { contrast: 1.35, saturation: 1.15, shadows: -0.15, highlights: 0.05 } },
  { id: 'soft', name: 'Mờ sương', swatch: ['#f2eee8', '#b9b2a8'], params: { fade: 0.3, contrast: 0.85, highlights: 0.1, saturation: 0.9 } },
  { id: 'bw', name: 'Đen trắng', swatch: ['#f5f5f5', '#141414'], params: { saturation: 0, contrast: 1.2 } },
]

const NUM_KEYS = ['brightness', 'contrast', 'saturation', 'exposure', 'temperature', 'tint', 'highlights', 'shadows', 'hue', 'fade', 'vignette'] as const

/** Áp bộ lọc có sẵn với cường độ 0..1 (thông số chỉnh tay khác giữ nguyên khi `keep`) */
export function applyLook(look: ColorLook, amount: number): ColorAdjust {
  const base = fullColor(NEUTRAL_COLOR)
  const out: ColorAdjust = { ...NEUTRAL_COLOR }
  for (const k of NUM_KEYS) {
    const target = look.params[k] ?? base[k]
    const v = base[k] + (target - base[k]) * amount
    if (Math.abs(v - base[k]) > EPS || k === 'brightness' || k === 'contrast' || k === 'saturation') (out as unknown as Record<string, number>)[k] = Math.round(v * 1000) / 1000
  }
  if (look.id !== 'none') {
    out.look = look.id
    out.lookAmount = Math.round(amount * 100) / 100
  }
  return out
}
