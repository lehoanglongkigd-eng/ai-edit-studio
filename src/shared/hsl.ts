/**
 * HSL THEO DẢI MÀU (giống HSL của CapCut/Lightroom): chỉnh tông (H), độ bão hoà (S), độ sáng (L) riêng cho
 * 8 dải màu. Một hàm thuần `hslPixel` sinh BẢNG MÀU 3D (LUT 33³) dùng chung:
 *   - Export: ghi file .cube → FFmpeg `lut3d` (nội suy tam tuyến tính)
 *   - Preview: texture 3D trong WebGL2 (nội suy tam tuyến tính) → màu xem trước ≡ màu xuất.
 */
import type { HslAdjust, HslBandId } from './schema/project'

export const HSL_BANDS: { id: HslBandId; label: string; hue: number; swatch: string }[] = [
  { id: 'red', label: 'Đỏ', hue: 0, swatch: '#ef4444' },
  { id: 'orange', label: 'Cam', hue: 30, swatch: '#f97316' },
  { id: 'yellow', label: 'Vàng', hue: 60, swatch: '#eab308' },
  { id: 'green', label: 'Lục', hue: 120, swatch: '#22c55e' },
  { id: 'aqua', label: 'Lục lam', hue: 180, swatch: '#06b6d4' },
  { id: 'blue', label: 'Lam', hue: 225, swatch: '#3b82f6' },
  { id: 'purple', label: 'Tím', hue: 270, swatch: '#8b5cf6' },
  { id: 'magenta', label: 'Hồng tía', hue: 315, swatch: '#ec4899' },
]

/** tông màu lệch tối đa (độ) khi H = ±1 */
export const HSL_HUE_RANGE = 30
export const LUT_SIZE = 33

const EPS = 1e-4
export function isNeutralHsl(h: HslAdjust | null | undefined): boolean {
  if (!h) return true
  return Object.values(h).every((b) => !b || (Math.abs(b.h) < EPS && Math.abs(b.s) < EPS && Math.abs(b.l) < EPS))
}

/** Trọng số từng dải tại tông màu h (độ): cosin nâng giữa 2 tâm kề nhau → tổng luôn = 1 */
export function bandWeights(h: number): number[] {
  const hh = ((h % 360) + 360) % 360
  const n = HSL_BANDS.length
  const w = new Array<number>(n).fill(0)
  for (let i = 0; i < n; i++) {
    const a = HSL_BANDS[i].hue
    const b = i + 1 < n ? HSL_BANDS[i + 1].hue : HSL_BANDS[0].hue + 360
    let x = hh
    if (x < a) x += 360
    if (x >= a && x <= b) {
      const t = (x - a) / (b - a)
      const wa = 0.5 * (1 + Math.cos(Math.PI * t))
      w[i] += wa
      w[(i + 1) % n] += 1 - wa
      return w
    }
  }
  w[0] = 1
  return w
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const mx = Math.max(r, g, b)
  const mn = Math.min(r, g, b)
  const l = (mx + mn) / 2
  if (mx - mn < 1e-6) return [0, 0, l]
  const d = mx - mn
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn)
  let h: number
  if (mx === r) h = (g - b) / d + (g < b ? 6 : 0)
  else if (mx === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  return [h * 60, s, l]
}

function hue2rgb(p: number, q: number, t: number): number {
  let x = t
  if (x < 0) x += 1
  if (x > 1) x -= 1
  if (x < 1 / 6) return p + (q - p) * 6 * x
  if (x < 1 / 2) return q
  if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6
  return p
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s <= 1e-6) return [l, l, l]
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const hh = (((h % 360) + 360) % 360) / 360
  return [hue2rgb(p, q, hh + 1 / 3), hue2rgb(p, q, hh), hue2rgb(p, q, hh - 1 / 3)]
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)
const smooth = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}

/** Áp HSL cho 1 điểm màu (0..1) */
export function hslPixel(r: number, g: number, b: number, adj: HslAdjust): [number, number, number] {
  const [h, s, l] = rgbToHsl(r, g, b)
  // màu xám gần như không đổi; màu quá tối/quá sáng giảm tác động
  const k = smooth(0.03, 0.2, s) * smooth(0.02, 0.12, l) * smooth(0.02, 0.12, 1 - l)
  if (k <= 1e-4) return [r, g, b]
  const w = bandWeights(h)
  let dh = 0
  let ds = 0
  let dl = 0
  HSL_BANDS.forEach((band, i) => {
    const v = adj[band.id]
    if (!v || w[i] === 0) return
    dh += w[i] * v.h
    ds += w[i] * v.s
    dl += w[i] * v.l
  })
  if (Math.abs(dh) < EPS && Math.abs(ds) < EPS && Math.abs(dl) < EPS) return [r, g, b]
  const h2 = h + dh * HSL_HUE_RANGE * k
  const s2 = clamp01(ds >= 0 ? s + (1 - s) * ds * k * 0.9 : s * (1 + ds * k))
  const l2 = clamp01(dl >= 0 ? l + (1 - l) * dl * k * 0.5 : l * (1 + dl * k * 0.5))
  return hslToRgb(h2, s2, l2)
}

/** Bảng LUT 3D RGB (thứ tự .cube: R chạy nhanh nhất, rồi G, rồi B) — mỗi phần tử 0..1 */
export function hslLut(adj: HslAdjust, n = LUT_SIZE): Float32Array {
  const out = new Float32Array(n * n * n * 3)
  let o = 0
  for (let bi = 0; bi < n; bi++)
    for (let gi = 0; gi < n; gi++)
      for (let ri = 0; ri < n; ri++) {
        const [r, g, b] = hslPixel(ri / (n - 1), gi / (n - 1), bi / (n - 1), adj)
        out[o++] = r
        out[o++] = g
        out[o++] = b
      }
  return out
}

/** Nội dung file .cube cho FFmpeg lut3d */
export function cubeFile(adj: HslAdjust, n = LUT_SIZE): string {
  const lut = hslLut(adj, n)
  const lines = ['TITLE "NSV Edit HSL"', `LUT_3D_SIZE ${n}`, 'DOMAIN_MIN 0 0 0', 'DOMAIN_MAX 1 1 1']
  for (let i = 0; i < lut.length; i += 3) lines.push(`${lut[i].toFixed(5)} ${lut[i + 1].toFixed(5)} ${lut[i + 2].toFixed(5)}`)
  return lines.join('\n') + '\n'
}

/** Khoá ổn định cho một bộ HSL (đặt tên file LUT, cache) */
export function hslKey(adj: HslAdjust): string {
  const parts = HSL_BANDS.map((b) => {
    const v = adj[b.id]
    return v ? `${Math.round(v.h * 100)},${Math.round(v.s * 100)},${Math.round(v.l * 100)}` : '0,0,0'
  }).join(';')
  let h = 0x811c9dc5
  for (let i = 0; i < parts.length; i++) {
    h ^= parts.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}
