/**
 * (0.18) MÁY QUAY ĐANG LÀM GÌ ở từng khoảnh khắc: giữ vững, lia, đẩy vào, hay đang rung.
 *
 * Trước đây app chỉ đo «hình thay đổi nhiều hay ít» (YDIF) rồi chọn chỗ thay đổi nhiều nhất, nên khúc cầm máy bị giật lại
 * được điểm cao. Phần này tách hai thứ đó ra:
 *  - đo hình dịch đi bao nhiêu giữa hai khung liền nhau, cho cả khung (ngang, dọc, phóng, xoay) và cho riêng từng ô;
 *  - cộng dồn thành đường đi. Phần đi êm là lia / đẩy máy, phần lắc quanh đường êm đó là RUNG;
 *  - máy rung thì mọi ô đều rung. Tay đặt cái bếp vào khung chỉ làm động vài ô nó đi qua, nền vẫn êm: không phải rung.
 * Từ đó ra «êm tới đâu» từng mẫu, các đoạn (rung, giữ vững, lia, đẩy, lùi) và câu ghi chú cho Claude.
 * Toàn hàm thuần chạy trên khung xám rất nhỏ (cạnh dài 96 điểm): một clip 5 giây tính khoảng 0,15 giây.
 */
import type { ClipSteady } from '@shared/ipc'

/** Khung xám để đo: cạnh dài 96 điểm */
export const CAMERA_SIZE = 96

/** Khung hình dịch bao nhiêu từ khung trước sang khung sau (đơn vị: điểm ảnh của khung nhỏ; `zoom`, `turn`: tỉ lệ, radian) */
export interface Move {
  dx: number
  dy: number
  zoom: number
  turn: number
  /** phần khung hình khớp với chuyển động chung, 0..1 — thấp = đổi cảnh */
  fit: number
  /** khác nhau trung bình trước khi khớp — gần 0 = hai khung y hệt nhau */
  diff: number
  /** riêng từng ô: dịch ngang, dịch dọc (NaN = ô trơn hoặc đổi hẳn nội dung, không đo được) */
  cells: Float32Array
}

interface Level {
  w: number
  h: number
  px: Float32Array
  gx: Float32Array
  gy: Float32Array
}

/**
 * Cân độ tương phản từng vùng nhỏ: vân gỗ mờ cũng «có tiếng nói» như mép cái bếp đen. Không cân thì vật tương phản mạnh
 * đi ngang khung sẽ át hết nền, tưởng máy đang rung.
 */
function even(px: Float32Array, w: number, h: number): Float32Array {
  const W = w + 1
  const s1 = new Float64Array(W * (h + 1))
  const s2 = new Float64Array(W * (h + 1))
  for (let y = 0; y < h; y++) {
    let a = 0
    let b = 0
    for (let x = 0; x < w; x++) {
      const v = px[y * w + x]
      a += v
      b += v * v
      s1[(y + 1) * W + x + 1] = s1[y * W + x + 1] + a
      s2[(y + 1) * W + x + 1] = s2[y * W + x + 1] + b
    }
  }
  const out = new Float32Array(w * h)
  const R = 4
  for (let y = 0; y < h; y++) {
    const y0 = y > R ? y - R : 0
    const y1 = y + R + 1 < h ? y + R + 1 : h
    for (let x = 0; x < w; x++) {
      const x0 = x > R ? x - R : 0
      const x1 = x + R + 1 < w ? x + R + 1 : w
      const n = (y1 - y0) * (x1 - x0)
      const m = (s1[y1 * W + x1] - s1[y0 * W + x1] - s1[y1 * W + x0] + s1[y0 * W + x0]) / n
      const q = (s2[y1 * W + x1] - s2[y0 * W + x1] - s2[y1 * W + x0] + s2[y0 * W + x0]) / n
      out[y * w + x] = (10 * (px[y * w + x] - m)) / (Math.sqrt(Math.max(0, q - m * m)) + 1.5)
    }
  }
  return out
}

/** Khung xám → ba mức (một phần tư, một nửa, nguyên cỡ), đã làm mềm cho bớt hạt và cân tương phản, kèm độ dốc sáng */
export function pyramid(gray: Uint8Array, w: number, h: number): Level[] {
  const soft = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    const y0 = y > 0 ? y - 1 : 0
    const y1 = y < h - 1 ? y + 1 : y
    for (let x = 0; x < w; x++) {
      const x0 = x > 0 ? x - 1 : 0
      const x1 = x < w - 1 ? x + 1 : x
      soft[y * w + x] =
        (4 * gray[y * w + x] + 2 * (gray[y * w + x0] + gray[y * w + x1] + gray[y0 * w + x] + gray[y1 * w + x]) + gray[y0 * w + x0] + gray[y0 * w + x1] + gray[y1 * w + x0] + gray[y1 * w + x1]) / 16
    }
  }
  const level = (raw: Float32Array, lw: number, lh: number): Level => {
    const px = even(raw, lw, lh)
    const gx = new Float32Array(lw * lh)
    const gy = new Float32Array(lw * lh)
    for (let y = 1; y < lh - 1; y++) {
      for (let x = 1; x < lw - 1; x++) {
        const i = y * lw + x
        gx[i] = (px[i + 1] - px[i - 1]) / 2
        gy[i] = (px[i + lw] - px[i - lw]) / 2
      }
    }
    return { w: lw, h: lh, px, gx, gy }
  }
  const half = (px: Float32Array, lw: number, lh: number): { px: Float32Array; w: number; h: number } => {
    const hw = lw >> 1
    const hh = lh >> 1
    const out = new Float32Array(hw * hh)
    for (let y = 0; y < hh; y++) for (let x = 0; x < hw; x++) out[y * hw + x] = (px[2 * y * lw + 2 * x] + px[2 * y * lw + 2 * x + 1] + px[(2 * y + 1) * lw + 2 * x] + px[(2 * y + 1) * lw + 2 * x + 1]) / 4
    return { px: out, w: hw, h: hh }
  }
  const a = half(soft, w, h)
  const b = half(a.px, a.w, a.h)
  return [level(b.px, b.w, b.h), level(a.px, a.w, a.h), level(soft, w, h)]
}

/** Giải hệ 4 ẩn đối xứng (khử Gauss, chọn trụ). Trả về false khi khung quá trơn, không đủ chi tiết để đo */
function solve4(m: Float64Array, v: Float64Array): boolean {
  for (let c = 0; c < 4; c++) {
    let p = c
    for (let r = c + 1; r < 4; r++) if (Math.abs(m[r * 4 + c]) > Math.abs(m[p * 4 + c])) p = r
    if (Math.abs(m[p * 4 + c]) < 1e-6) return false
    if (p !== c) {
      for (let k = c; k < 4; k++) {
        const t = m[c * 4 + k]
        m[c * 4 + k] = m[p * 4 + k]
        m[p * 4 + k] = t
      }
      const t = v[c]
      v[c] = v[p]
      v[p] = t
    }
    for (let r = c + 1; r < 4; r++) {
      const f = m[r * 4 + c] / m[c * 4 + c]
      for (let k = c; k < 4; k++) m[r * 4 + k] -= f * m[c * 4 + k]
      v[r] -= f * v[c]
    }
  }
  for (let c = 3; c >= 0; c--) {
    let s = v[c]
    for (let k = c + 1; k < 4; k++) s -= m[c * 4 + k] * v[k]
    v[c] = s / m[c * 4 + c]
  }
  return true
}

/** chia khung thành ô, đo riêng từng ô: máy rung thì ô nào cũng rung, còn vật tự di chuyển chỉ động vài ô nó đi qua */
const COLS = 5
const ROWS = 7
const CELLS = COLS * ROWS
const noCells = (v = 0): Float32Array => new Float32Array(2 * CELLS).fill(v)

const bins = new Uint32Array(129)
const normal = new Float64Array(16)
const pull = new Float64Array(4)

/**
 * Khớp hai khung ở một mức, bắt đầu từ `p` (dx, dy, phóng, xoay tính bằng điểm ảnh ở mức đó), sửa thẳng vào `p`.
 * Mỗi vòng giảm dần tiếng nói của những điểm không khớp. Trả về phần điểm ảnh khớp, −1 = không đo được.
 */
function align(T: Level, I: Level, p: Float64Array, rounds: number): number {
  const { w, h } = T
  const cx = (w - 1) / 2
  const cy = (h - 1) / 2
  const S = Math.min(w, h) / 2
  const m = normal
  const v = pull
  // khung đủ cỡ: lấy so le mỗi hàng một nửa số điểm là đủ chính xác, nhanh gấp đôi
  const skip = w * h > 3000 ? 2 : 1
  let sigma = 16
  let fit = 0
  for (let it = 0; it < rounds; it++) {
    m.fill(0)
    v.fill(0)
    bins.fill(0)
    let seen = 0
    let near = 0
    for (let y = 1; y < h - 1; y++) {
      const Y = (y - cy) / S
      for (let x = skip === 2 ? 1 + ((y + it) & 1) : 1; x < w - 1; x += skip) {
        const X = (x - cx) / S
        const u = x + p[0] + p[2] * X - p[3] * Y
        const t = y + p[1] + p[2] * Y + p[3] * X
        if (u < 0 || t < 0 || u >= w - 1 || t >= h - 1) continue
        const ui = u | 0
        const ti = t | 0
        const fu = u - ui
        const ft = t - ti
        const j = ti * w + ui
        const s = (I.px[j] * (1 - fu) + I.px[j + 1] * fu) * (1 - ft) + (I.px[j + w] * (1 - fu) + I.px[j + w + 1] * fu) * ft
        const i = y * w + x
        const e = s - T.px[i]
        const ae = e < 0 ? -e : e
        bins[ae >= 32 ? 128 : (ae * 4) | 0]++
        seen++
        if (ae < 5) near++
        const q = e / sigma
        const k = 1 / (1 + q * q)
        const wt = k * k
        const g0 = T.gx[i]
        const g1 = T.gy[i]
        const g2 = g0 * X + g1 * Y
        const g3 = g1 * X - g0 * Y
        const w0 = wt * g0
        const w1 = wt * g1
        const w2 = wt * g2
        const w3 = wt * g3
        m[0] += w0 * g0
        m[1] += w0 * g1
        m[2] += w0 * g2
        m[3] += w0 * g3
        m[5] += w1 * g1
        m[6] += w1 * g2
        m[7] += w1 * g3
        m[10] += w2 * g2
        m[11] += w2 * g3
        m[15] += w3 * g3
        v[0] -= w0 * e
        v[1] -= w1 * e
        v[2] -= w2 * e
        v[3] -= w3 * e
      }
    }
    if (seen < 30) return -1
    fit = near / seen
    // chút «neo» về đứng yên: khung trơn (tường trắng, trời) thì đừng bịa ra chuyển động
    const hold = 0.02 * seen
    m[4] = m[1]
    m[8] = m[2]
    m[9] = m[6]
    m[12] = m[3]
    m[13] = m[7]
    m[14] = m[11]
    for (let k = 0; k < 4; k++) m[k * 5] += hold
    if (!solve4(m, v)) return -1
    for (let k = 0; k < 4; k++) p[k] += v[k]
    // độ lệch điển hình → vòng sau siết dần
    let half = seen / 2
    let bin = 0
    while (bin < 128 && (half -= bins[bin]) > 0) bin++
    sigma = Math.max(1.6, 2.6 * ((bin + 0.5) / 4))
    if (Math.abs(v[0]) + Math.abs(v[1]) + Math.abs(v[2]) + Math.abs(v[3]) < 0.006) break
  }
  return fit
}

/** Lệch trung bình của ô [x0, x1) × [y0, y1) nếu ô dịch (u, v); kèm lực kéo về chỗ khớp hơn */
function cellPull(T: Level, I: Level, x0: number, x1: number, y0: number, y1: number, u: number, v: number, out: Float64Array): boolean {
  const { w, h } = T
  const ui = Math.floor(u)
  const vi = Math.floor(v)
  if (x0 + ui < 0 || y0 + vi < 0 || x1 + ui >= w || y1 + vi >= h) return false
  const fu = u - ui
  const fv = v - vi
  let e = 0
  let a = 0
  let b = 0
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const j = (y + vi) * w + x + ui
      const i = y * w + x
      const d = (I.px[j] * (1 - fu) + I.px[j + 1] * fu) * (1 - fv) + (I.px[j + w] * (1 - fu) + I.px[j + w + 1] * fu) * fv - T.px[i]
      e += d < 0 ? -d : d
      // lệch quá nhiều = mép vật đang che: đừng để kéo mạnh
      const k = d > 8 ? 8 : d < -8 ? -8 : d
      a += T.gx[i] * k
      b += T.gy[i] * k
    }
  }
  out[0] = e / ((x1 - x0) * (y1 - y0))
  out[1] = a
  out[2] = b
  return true
}

const cellOut = new Float64Array(3)

/** Từng ô dịch bao nhiêu: thử ba chỗ bắt đầu (theo chuyển động chung, đứng yên, theo đà của chính ô đó), lấy chỗ khớp nhất rồi tinh chỉnh */
function cellMoves(T: Level, I: Level, p: Float64Array, before?: Float32Array): Float32Array {
  const { w, h } = T
  const cx = (w - 1) / 2
  const cy = (h - 1) / 2
  const S = Math.min(w, h) / 2
  const out = noCells(NaN)
  for (let r = 0; r < ROWS; r++) {
    const y0 = Math.max(1, Math.round((r * h) / ROWS))
    const y1 = Math.min(h - 2, Math.round(((r + 1) * h) / ROWS))
    for (let c = 0; c < COLS; c++) {
      const x0 = Math.max(1, Math.round((c * w) / COLS))
      const x1 = Math.min(w - 2, Math.round(((c + 1) * w) / COLS))
      const n = (x1 - x0) * (y1 - y0)
      if (n < 20) continue
      let A = 0
      let B = 0
      let C = 0
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = y * w + x
          A += T.gx[i] * T.gx[i]
          B += T.gx[i] * T.gy[i]
          C += T.gy[i] * T.gy[i]
        }
      }
      // ô trơn, hoặc chỉ có một mép thẳng (trượt dọc theo mép thì không thấy gì): không đo được
      const low = (A + C - Math.sqrt((A - C) * (A - C) + 4 * B * B)) / 2 / n
      if (low < MIN_DETAIL) continue
      const k = 2 * (r * COLS + c)
      const X = ((x0 + x1 - 1) / 2 - cx) / S
      const Y = ((y0 + y1 - 1) / 2 - cy) / S
      let u = 0
      let v = 0
      let best = Infinity
      const tryAt = (a: number, b: number): void => {
        if (!cellPull(T, I, x0, x1, y0, y1, a, b, cellOut) || cellOut[0] >= best) return
        best = cellOut[0]
        u = a
        v = b
      }
      tryAt(p[0] + p[2] * X - p[3] * Y, p[1] + p[2] * Y + p[3] * X)
      tryAt(0, 0)
      if (before && !Number.isNaN(before[k])) tryAt(before[k], before[k + 1])
      if (best === Infinity) continue
      const det = A * C - B * B
      for (let it = 0; it < 4; it++) {
        if (!cellPull(T, I, x0, x1, y0, y1, u, v, cellOut)) break
        best = cellOut[0]
        const du = -(C * cellOut[1] - B * cellOut[2]) / det
        const dv = -(A * cellOut[2] - B * cellOut[1]) / det
        u += Math.max(-1, Math.min(1, du))
        v += Math.max(-1, Math.min(1, dv))
        if (Math.abs(du) + Math.abs(dv) < 0.01) break
      }
      // khớp xong mà vẫn lệch nhiều: ô vừa đổi hẳn nội dung (vật đi ngang che mất)
      if (best > 5) continue
      out[k] = u
      out[k + 1] = v
    }
  }
  return out
}
/** ô phải có đủ chi tiết theo cả hai chiều mới đo được */
const MIN_DETAIL = 0.6

/** Chuyển động giữa hai khung: cả khung (dò từ khung thô tới khung đủ cỡ) và riêng từng ô */
export function moveBetween(a: Level[], b: Level[], before?: Move): Move {
  const full = a[a.length - 1]
  const next = b[b.length - 1]
  let diff = 0
  for (let i = 0; i < full.px.length; i += 3) diff += Math.abs(full.px[i] - next.px[i])
  diff /= Math.ceil(full.px.length / 3)
  if (diff < 0.02) return { dx: 0, dy: 0, zoom: 0, turn: 0, fit: 1, diff, cells: noCells() }
  const S = Math.min(full.w, full.h) / 2
  const p = new Float64Array(4)
  let fit = 0
  for (let l = 0; l < a.length; l++) {
    if (l) for (let k = 0; k < 4; k++) p[k] *= 2
    fit = align(a[l], b[l], p, l === a.length - 1 ? 5 : 7)
    if (fit < 0) {
      p.fill(0)
      fit = 0
    }
  }
  return { dx: p[0], dy: p[1], zoom: p[2] / S, turn: p[3] / S, fit, diff, cells: cellMoves(full, next, p, before?.cells) }
}

/** Đường đo của máy quay, mỗi `step` giây một mẫu. Tốc độ tính theo bề ngắn khung hình: 100 = đi hết bề ngắn trong 1 giây */
export interface CameraAnalysis {
  step: number
  /** mức rung: phần nghìn bề ngắn khung hình (≤ 2 vững · 2–4 cầm tay bình thường · ≥ 6 thấy rung rõ · −1 = chưa đo chỗ này) */
  shake: number[]
  /** máy lia ngang (+ = sang phải), lia dọc (+ = xuống dưới), % bề ngắn mỗi giây */
  panX: number[]
  panY: number[]
  /** đẩy vào (+) / lùi ra (−), % mỗi giây */
  push: number[]
}

export const CAMERA_STEP = 0.1
/** nửa cửa sổ để tách phần đi êm khỏi phần lắc (giây) */
const REACH = 0.35

/** Khớp đường cong bậc hai quanh giữa cửa sổ → [giá trị giữa, tốc độ giữa, độ lắc quanh đường đó (bình phương trung bình)] */
function smoothFit(t: number[], y: number[], w: number[]): [number, number, number] {
  let s0 = 0
  let s1 = 0
  let s2 = 0
  let s3 = 0
  let s4 = 0
  let a0 = 0
  let a1 = 0
  let a2 = 0
  for (let i = 0; i < t.length; i++) {
    const x = t[i]
    const k = w[i]
    s0 += k
    s1 += k * x
    s2 += k * x * x
    s3 += k * x * x * x
    s4 += k * x * x * x * x
    a0 += k * y[i]
    a1 += k * y[i] * x
    a2 += k * y[i] * x * x
  }
  const det = s0 * (s2 * s4 - s3 * s3) - s1 * (s1 * s4 - s2 * s3) + s2 * (s1 * s3 - s2 * s2)
  let c0: number
  let c1: number
  let c2 = 0
  if (Math.abs(det) < 1e-14 || t.length < 4) {
    const d = s0 * s2 - s1 * s1
    if (Math.abs(d) < 1e-14) return [s0 ? a0 / s0 : 0, 0, 0]
    c1 = (s0 * a1 - s1 * a0) / d
    c0 = (a0 - c1 * s1) / s0
  } else {
    c0 = (a0 * (s2 * s4 - s3 * s3) - s1 * (a1 * s4 - s3 * a2) + s2 * (a1 * s3 - s2 * a2)) / det
    c1 = (s0 * (a1 * s4 - a2 * s3) - a0 * (s1 * s4 - s2 * s3) + s2 * (s1 * a2 - s2 * a1)) / det
    c2 = (s0 * (s2 * a2 - s3 * a1) - s1 * (s1 * a2 - s2 * a1) + a0 * (s1 * s3 - s2 * s2)) / det
  }
  let e = 0
  for (let i = 0; i < t.length; i++) {
    const d = y[i] - (c0 + c1 * t[i] + c2 * t[i] * t[i])
    e += w[i] * d * d
  }
  return [c0, c1, s0 ? e / s0 : 0]
}

const r1 = (v: number): number => Math.round(v * 10) / 10

/**
 * Các khung xám liền nhau + thời điểm từng khung → đường đo của máy quay (hàm thuần).
 * Khung y hệt khung trước (video xuất lại ở tốc độ khác) được bỏ qua để khỏi tính thành giật.
 */
export function cameraFrom(frames: { t: number; gray: Uint8Array }[], w: number, h: number, durationSec: number): CameraAnalysis | null {
  const track = cameraTracker(w, h)
  for (const f of frames) track.push(f.t, f.gray)
  return track.done(durationSec)
}

interface PathPoint {
  t: number
  x: number
  y: number
  z: number
  r: number
  /** đường đi bị cắt ở đây (đổi cảnh): không nối với điểm trước */
  part: number
  /** đường đi cộng dồn từng ô và số lần ô bị mất dấu (mất dấu thì không nối qua) */
  cells: Float32Array
  lost: Uint16Array
}

/** Phần ô yên nhất phải êm thì mới coi là máy êm: máy rung thì mọi ô đều rung, tay người chỉ động vài ô */
const CALM_SHARE = 0.3

/** Như `cameraFrom` nhưng nhận từng khung một, để vừa đọc video vừa tính, không giữ cả clip trong bộ nhớ */
export function cameraTracker(w: number, h: number): { push(t: number, gray: Uint8Array): void; done(durationSec: number): CameraAnalysis | null } {
  const unit = Math.min(w, h)
  const path: PathPoint[] = []
  let last: Level[] | null = null
  let before: Move | undefined
  return {
    push(t, gray) {
      const now = pyramid(gray, w, h)
      const at = path[path.length - 1]
      if (!last || !at) {
        path.push({ t, x: 0, y: 0, z: 0, r: 0, part: 0, cells: noCells(), lost: new Uint16Array(CELLS) })
        last = now
        return
      }
      if (t <= at.t) return
      const mv = moveBetween(last, now, before)
      if (mv.diff < 0.02 && t - at.t < 0.2) return
      last = now
      if (mv.fit < 0.35 && mv.diff > 4) {
        before = undefined
        path.push({ t, x: 0, y: 0, z: 0, r: 0, part: at.part + 1, cells: noCells(), lost: at.lost })
        return
      }
      before = mv
      const cells = Float32Array.from(at.cells)
      const lost = Uint16Array.from(at.lost)
      for (let c = 0; c < CELLS; c++) {
        if (Number.isNaN(mv.cells[2 * c])) lost[c]++
        else {
          cells[2 * c] += mv.cells[2 * c] / unit
          cells[2 * c + 1] += mv.cells[2 * c + 1] / unit
        }
      }
      path.push({ t, x: at.x + mv.dx / unit, y: at.y + mv.dy / unit, z: at.z + mv.zoom, r: at.r + mv.turn, part: at.part, cells, lost })
    },
    done(durationSec) {
      if (path.length < 4) return null
      const end = Math.max(durationSec, path[path.length - 1].t)
      const n = Math.max(1, Math.round(end / CAMERA_STEP))
      const out: CameraAnalysis = { step: CAMERA_STEP, shake: [], panX: [], panY: [], push: [] }
      const hold = (): void => {
        out.shake.push(out.shake[out.shake.length - 1] ?? 0)
        out.panX.push(out.panX[out.panX.length - 1] ?? 0)
        out.panY.push(out.panY[out.panY.length - 1] ?? 0)
        out.push.push(out.push[out.push.length - 1] ?? 0)
      }
      let from = 0
      for (let i = 0; i < n; i++) {
        const c = Math.min(path[path.length - 1].t, (i + 0.5) * CAMERA_STEP)
        while (from < path.length - 1 && path[from].t < c - REACH) from++
        // khung gần tâm nhất cho biết đang ở cảnh nào
        let mid = from
        for (let k = from; k < path.length && path[k].t <= c + REACH; k++) if (Math.abs(path[k].t - c) < Math.abs(path[mid].t - c)) mid = k
        const pts: PathPoint[] = []
        for (let k = from; k < path.length && path[k].t <= c + REACH; k++) if (path[k].part === path[mid].part) pts.push(path[k])
        if (pts.length < 4) {
          hold()
          continue
        }
        const t = pts.map((q) => q.t - c)
        const k = t.map((x) => 1 - 0.75 * Math.min(1, Math.abs(x) / REACH) ** 2)
        const shakes: number[] = []
        const vx: number[] = []
        const vy: number[] = []
        const first = pts[0]
        const end1 = pts[pts.length - 1]
        for (let b = 0; b < CELLS; b++) {
          // ô mất dấu quá nửa số khung trong lúc này: bỏ
          if (end1.lost[b] - first.lost[b] > (pts.length - 1) / 2) continue
          const [, ux, ex] = smoothFit(t, pts.map((q) => q.cells[2 * b]), k)
          const [, uy, ey] = smoothFit(t, pts.map((q) => q.cells[2 * b + 1]), k)
          shakes.push(Math.sqrt(ex + ey))
          vx.push(ux)
          vy.push(uy)
        }
        const [, gx, ex] = smoothFit(t, pts.map((q) => q.x), k)
        const [, gy, ey] = smoothFit(t, pts.map((q) => q.y), k)
        const [, gz, ez] = smoothFit(t, pts.map((q) => q.z), k)
        const [, , er] = smoothFit(t, pts.map((q) => q.r), k)
        const at = (a: number[], q: number): number => a.sort((p, r) => p - r)[Math.min(a.length - 1, Math.floor(a.length * q))]
        const enough = shakes.length >= 6
        // khung quá trơn, không đủ ô để so: đành theo chuyển động chung (phóng / xoay làm mép khung xê dịch cỡ nửa bề ngắn)
        out.shake.push(r1(1000 * (enough ? at(shakes, CALM_SHARE) : Math.sqrt(ex + ey + 0.25 * (ez + er)))))
        // cảnh trôi sang trái = máy lia sang phải
        out.panX.push(r1(-100 * (enough ? at(vx, 0.5) : gx)))
        out.panY.push(r1(-100 * (enough ? at(vy, 0.5) : gy)))
        out.push.push(r1(100 * gz))
      }
      return out
    },
  }
}

// ───────── Đọc kết quả đo ─────────

const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v))
/** chỗ chưa đo (clip dài chỉ đo quanh khoảnh khắc hay): coi như tạm được */
const UNKNOWN = 0.75
/** dưới mức này coi là rung */
export const SHAKY = 0.45

/**
 * Êm tới đâu ở từng mẫu: 1 = vững, 0 = rung rõ hoặc lia nhanh tới nhoè hình. Đang lia thì cho lắc nhiều hơn một chút,
 * mắt không nhận ra.
 */
export function steadiness(cam: CameraAnalysis): number[] {
  return cam.shake.map((s, i) => {
    if (s < 0) return UNKNOWN
    const speed = Math.hypot(cam.panX[i] ?? 0, cam.panY[i] ?? 0)
    const calm = 1 - (s - 2 - 0.04 * Math.min(60, speed)) / 4
    const sharp = 1 - (speed - 70) / 60
    return clamp(Math.min(calm, sharp), 0, 1)
  })
}

export type CameraKind = 'shaky' | 'still' | 'pan' | 'push' | 'pull'

export interface CameraSpan {
  /** giây trong clip */
  from: number
  to: number
  kind: CameraKind
  /** hướng lia */
  way?: 'left' | 'right' | 'up' | 'down'
}

const r2 = (v: number): number => Math.round(v * 100) / 100

/** Đoạn ngắn hơn ngần này thì nhập vào đoạn bên cạnh (giây). Cú giật ngắn vẫn phải thấy; lia chưa tới nửa giây chưa phải là lia */
const LEAST: Record<string, number> = { '?': 0.1, shaky: 0.2, still: 0.3, pan: 0.6, push: 0.6, pull: 0.6 }
const FACING: Record<string, string> = { left: 'right', right: 'left', up: 'down', down: 'up' }

/** Các đoạn liền nhau theo kiểu chuyển động của máy */
export function cameraSpans(cam: CameraAnalysis): CameraSpan[] {
  const calm = steadiness(cam)
  const wayOf = (x: number, y: number): CameraSpan['way'] => (Math.abs(x) >= Math.abs(y) ? (x > 0 ? 'right' : 'left') : y > 0 ? 'down' : 'up')
  const kinds = calm.map((q, i) => {
    if (cam.shake[i] < 0) return '?'
    if (q < SHAKY) return 'shaky'
    const x = cam.panX[i]
    const y = cam.panY[i]
    const z = cam.push[i]
    // đẩy vào 10%/giây làm mép khung xê dịch cỡ 5% bề ngắn: so với lia để biết cái nào nổi hơn
    if (Math.abs(z) >= 8 && Math.abs(z) * 0.6 > Math.hypot(x, y)) return z > 0 ? 'push' : 'pull'
    if (Math.hypot(x, y) < 9) return 'still'
    return `pan:${wayOf(x, y)}`
  })
  interface Run {
    from: number
    to: number
    k: string
  }
  const runs: Run[] = []
  for (let i = 0; i < kinds.length; i++) {
    const last = runs[runs.length - 1]
    if (last && last.k === kinds[i]) last.to = i + 1
    else runs.push({ from: i, to: i + 1, k: kinds[i] })
  }
  const base = (r: Run): string => r.k.split(':')[0]
  const way = (r: Run): string => r.k.split(':')[1] ?? ''
  const len = (r: Run): number => (r.to - r.from) * cam.step
  /** lia chéo: phải rồi xuống rồi phải là một cú lia, đặt tên theo hướng đi xa nhất. Quay ngược lại thì là cú khác */
  const join = (): void => {
    for (let i = runs.length - 1; i > 0; i--) {
      const a = runs[i - 1]
      const b = runs[i]
      const same = a.k === b.k
      if (!same && !(base(a) === 'pan' && base(b) === 'pan' && FACING[way(a)] !== way(b))) continue
      a.to = b.to
      if (!same) {
        let x = 0
        let y = 0
        for (let k = a.from; k < a.to; k++) {
          x += cam.panX[k]
          y += cam.panY[k]
        }
        a.k = `pan:${wayOf(x, y)}`
      }
      runs.splice(i, 1)
    }
  }
  join()
  while (runs.length > 1) {
    let k = -1
    for (let i = 0; i < runs.length; i++) if (len(runs[i]) < LEAST[base(runs[i])] - 1e-6 && (k < 0 || len(runs[i]) < len(runs[k]))) k = i
    if (k < 0) break
    const a = runs[k - 1]
    const b = runs[k + 1]
    // nhập vào bên dài hơn, nhưng đừng cho khúc êm lẫn vào khúc rung khi còn bên khác
    const rank = (r: Run | undefined): number => (r ? len(r) - (base(r) === 'shaky' ? 100 : 0) : -Infinity)
    if (rank(a) >= rank(b)) a.to = runs[k].to
    else b.from = runs[k].from
    runs.splice(k, 1)
    join()
  }
  return runs
    .filter((r) => r.k !== '?')
    .map((r) => ({ from: r2(r.from * cam.step), to: r2(r.to * cam.step), kind: base(r) as CameraKind, ...(way(r) ? { way: way(r) as CameraSpan['way'] } : {}) }))
}

const WAY = { left: 'lia sang trái', right: 'lia sang phải', up: 'lia lên', down: 'lia xuống' } as const

/** Tên đoạn bằng tiếng Việt */
export const spanName = (s: Pick<CameraSpan, 'kind' | 'way'>): string => (s.kind === 'shaky' ? 'rung' : s.kind === 'still' ? 'máy giữ vững' : s.kind === 'push' ? 'đẩy máy vào gần' : s.kind === 'pull' ? 'lùi máy ra xa' : `${WAY[s.way ?? 'right']} êm`)

/**
 * Ghi chú máy quay cho Claude, tính theo SỐ KHUNG trong lưới hình (Claude chỉ thấy khung đứng yên, không tự biết chỗ nào
 * rung). `delta` = số giây giữa hai khung của lưới.
 */
export function cameraNote(cam: CameraAnalysis, delta: number, frames: number): string {
  const spans = cameraSpans(cam)
  const names: string[] = []
  for (let k = 0; k < frames; k++) {
    // khung k đại diện cho quãng quanh nó; có dính khúc rung từ một phần ba quãng trở lên thì tính là rung
    const a = Math.max(0, (k - 0.5) * delta)
    const b = (k + 0.5) * delta
    let best = ''
    let most = 0
    for (const s of spans) {
      const over = (Math.min(b, s.to) - Math.max(a, s.from)) * (s.kind === 'shaky' ? 2 : 1)
      if (over > most + 1e-6) {
        most = over
        best = spanName(s)
      }
    }
    names.push(best)
  }
  const parts: string[] = []
  for (let i = 0; i < names.length; ) {
    let j = i
    while (j + 1 < names.length && names[j + 1] === names[i]) j++
    if (names[i]) parts.push(`khung ${i === j ? i + 1 : `${i + 1}–${j + 1}`} ${names[i]}`)
    i = j + 1
  }
  return parts.join(', ')
}

/** Trung bình độ êm trong [a, b] giây và phần thời gian bị rung (0..1) */
export function calmIn(cam: CameraAnalysis | undefined, a: number, b: number, curve?: number[]): { calm: number; shaky: number } {
  if (!cam || !cam.shake.length) return { calm: UNKNOWN, shaky: 0 }
  const q = curve ?? steadiness(cam)
  const i0 = clamp(Math.floor(a / cam.step + 1e-6), 0, q.length - 1)
  const i1 = clamp(Math.ceil(b / cam.step - 1e-6) - 1, i0, q.length - 1)
  let sum = 0
  let bad = 0
  for (let i = i0; i <= i1; i++) {
    sum += q[i]
    if (q[i] < SHAKY) bad++
  }
  return { calm: sum / (i1 - i0 + 1), shaky: bad / (i1 - i0 + 1) }
}

/** Đoạn êm liền mạch dài nhất trong clip (giây) — dưới 1 giây = cả clip không có chỗ nào dùng được */
export function longestCalm(cam: CameraAnalysis): number {
  let best = 0
  let run = 0
  for (const q of steadiness(cam)) {
    run = q >= SHAKY ? run + 1 : 0
    if (run > best) best = run
  }
  return r2(best * cam.step)
}

/** Ghép các đoạn đo rời nhau của một clip dài thành một đường đo; chỗ chưa đo ghi −1 */
export function mergeCamera(parts: { from: number; cam: CameraAnalysis }[], durationSec: number): CameraAnalysis | null {
  if (!parts.length) return null
  const n = Math.max(1, Math.round(durationSec / CAMERA_STEP))
  const out: CameraAnalysis = { step: CAMERA_STEP, shake: Array(n).fill(-1), panX: Array(n).fill(0), panY: Array(n).fill(0), push: Array(n).fill(0) }
  for (const p of parts) {
    const at = Math.round(p.from / CAMERA_STEP)
    p.cam.shake.forEach((v, i) => {
      const k = at + i
      if (k < 0 || k >= n) return
      out.shake[k] = v
      out.panX[k] = p.cam.panX[i]
      out.panY[k] = p.cam.panY[i]
      out.push[k] = p.cam.push[i]
    })
  }
  return out
}

const viSec = (v: number): string => v.toFixed(1).replace('.', ',')
/** (0.18) nói với người dùng: clip này rung chỗ nào, có cú lia nào đẹp; các đoạn để vẽ dưới hình xem trước */
export function steadyOf(cam: CameraAnalysis): ClipSteady {
  const spans = cameraSpans(cam)
  const dur = Math.round(cam.shake.length * cam.step * 10) / 10
  const marks = spans.flatMap((s): ClipSteady['marks'] => (s.kind === 'still' ? [] : [{ from: s.from, to: s.to, kind: s.kind === 'shaky' ? 'shaky' : 'move' }]))
  // cùng mức với bước lọc source (source-filter.ts)
  if (dur < 1.2) return { dur, marks, bad: true, say: 'Clip quá ngắn, app sẽ không dùng.' }
  if (longestCalm(cam) < 1) return { dur, marks, bad: true, say: 'Rung cả clip, app sẽ không dùng.' }
  const shaky = spans.filter((s) => s.kind === 'shaky')
  const move = spans.filter((s) => s.kind !== 'shaky' && s.kind !== 'still').sort((a, b) => b.to - b.from - (a.to - a.from))[0]
  const good = move ? `${spanName(move)[0].toUpperCase()}${spanName(move).slice(1)}.` : shaky.length ? '' : 'Máy giữ vững cả clip.'
  const at = shaky.length === 1 ? (shaky[0].from < 0.2 ? 'Rung ở đầu clip' : shaky[0].to > dur - 0.2 ? 'Rung ở cuối clip' : `Rung ở giây ${viSec(shaky[0].from)} đến ${viSec(shaky[0].to)}`) : `Rung ${shaky.length} chỗ`
  return { dur, marks, bad: false, say: [good, shaky.length ? `${at}, app sẽ né.` : ''].filter(Boolean).join(' ') }
}

/** Clip dài: những đoạn đáng đo (quanh khoảnh khắc hay nhất, thêm 0,8 giây mỗi đầu, tối đa 4 đoạn, mỗi đoạn 8 giây) */
export function cameraRanges(highlights: { from: number; to: number; importance: number }[], durationSec: number): [number, number][] {
  const top = [...highlights].sort((a, b) => b.importance - a.importance || a.from - b.from).slice(0, 4)
  const list = top
    .map((h): [number, number] => {
      const mid = (h.from + h.to) / 2
      const half = Math.min(4, (h.to - h.from) / 2 + 0.8)
      return [clamp(mid - half, 0, durationSec), clamp(mid + half, 0, durationSec)]
    })
    .filter(([a, b]) => b - a >= 0.8)
    .sort((a, b) => a[0] - b[0])
  const out: [number, number][] = []
  for (const r of list) {
    const last = out[out.length - 1]
    if (last && r[0] <= last[1] + 0.3) last[1] = Math.max(last[1], r[1])
    else out.push([...r])
  }
  return out
}
