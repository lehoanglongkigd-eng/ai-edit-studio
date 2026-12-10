/**
 * "MẮT THẦN" — phần thuần (không I/O): gộp kết quả nhận diện từng khung hình thành hiểu biết về media,
 * phân vai (người nói / người / sản phẩm / đồ hoạ / cảnh / video đã dựng), và đặt chữ tránh mặt người.
 */
import { ASPECT_PRESETS, placeRect } from './aspect'
import type { AspectRatio, AssetEye, Fit, Transform } from './schema/project'
import type { UprightAngle } from './timeline/upright'

export const EYE_VERSION = 2

export interface EyeText {
  s: string
  box: number[]
  conf: number
}

/** Kết quả một khung hình từ công cụ native (Apple Vision) */
export interface EyeFrame {
  t?: number
  /** [x, y, w, h, conf, roll°] — roll (Mắt Thần bản 2): mặt nghiêng trong ảnh, ±90° = hình nằm nghiêng */
  faces: number[][]
  humans: number[][]
  text: EyeText[]
  /** [nhãn, độ tin] */
  labels: [string, number][]
  salient: number[][]
}

export interface EyeNativeResult {
  ok: boolean
  w?: number
  h?: number
  frames?: EyeFrame[]
  error?: string
}

export interface EyeInput {
  kind: 'video' | 'image'
  native?: EyeNativeResult | null
  durationSec?: number
  hasAudio?: boolean
  /** tỉ lệ thời gian có tiếng nói 0..1 */
  speechRatio?: number
  /** điểm cắt cảnh (giây) */
  cuts?: number[]
}

/** Thời điểm lấy khung hình để nhìn một video dài `dur` giây (3–8 khung, rải đều, tránh mép) */
export function eyeTimes(dur: number): number[] {
  if (!(dur > 0)) return [0.5]
  const n = Math.max(3, Math.min(8, Math.round(dur / 4) + 2))
  return Array.from({ length: n }, (_, k) => Math.round(((k + 0.5) / n) * dur * 100) / 100)
}

const PRODUCT_LABEL =
  /(appliance|machine|cookware|utensil|kitchen|pot|pan|kettle|oven|blender|cooker|bottle|container|jar|cup|mug|thermos|electronic|device|fan|tool|box|package|packaging|furniture|vacuum|iron|heater|lamp)/
const GRAPHIC_LABEL = /(document|screenshot|text|poster|menu|sign|chart|diagram|illustration)/
const PERSON_LABEL = /^(people|adult|child|person|portrait|crowd|selfie)$/

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? s[Math.floor(s.length / 2)] : 0
}
const r3 = (v: number): number => Math.round(v * 1000) / 1000

/** Mặt đủ lớn & đủ chắc (bỏ mặt li ti trên poster/bao bì phía xa) */
const realFace = (f: number[]): boolean => (f[4] ?? 1) >= 0.5 && f[2] * f[3] >= 0.002

/** góc nghiêng mặt → góc xoay chuẩn gần nhất (null = nghiêng lưng chừng, không kết luận) */
function snapRoll(roll: number): 0 | UprightAngle | null {
  const a = ((((roll % 360) + 540) % 360) - 180) // −180..180
  if (Math.abs(a) <= 30) return 0
  if (a >= 60 && a <= 120) return 90
  if (a <= -60 && a >= -120) return -90
  if (Math.abs(a) >= 150) return 180
  return null
}

/**
 * Clip quay nghiêng? (hàm thuần) — theo góc nghiêng mặt người lớn nhất ở từng khung. Mặt nghiêng ≈ +90° (đầu quay sang
 * trái) → cần xoay clip +90° theo chiều kim đồng hồ; ≈ −90° → −90°; ≈ 180° (lộn ngược) → 180°.
 * Kết luận khi ≥ 2 khung có mặt và ≥ 60% số khung có mặt cùng một góc (người nghiêng đầu thoáng qua không tính).
 */
export function uprightFix(frames: EyeFrame[]): 0 | UprightAngle {
  const rolls = frames
    .map((f) => f.faces.filter(realFace).sort((a, b) => b[2] * b[3] - a[2] * a[3])[0])
    .filter((f): f is number[] => Boolean(f) && f.length >= 6)
    .map((f) => snapRoll(f[5]))
  if (rolls.length < 2) return 0
  const count = new Map<0 | UprightAngle, number>()
  for (const r of rolls) if (r !== null) count.set(r, (count.get(r) ?? 0) + 1)
  const best = [...count.entries()].sort((a, b) => b[1] - a[1])[0]
  if (!best || best[0] === 0 || best[1] < 2 || best[1] < rolls.length * 0.6) return 0
  return best[0]
}

/** Gộp các khung hình → hiểu biết về media */
export function summarizeEye(input: EyeInput): AssetEye {
  const frames = input.native?.ok ? (input.native.frames ?? []) : []
  const n = frames.length
  const faceFrames = frames.map((f) => f.faces.filter(realFace).sort((a, b) => b[2] * b[3] - a[2] * a[3])[0]).filter((f): f is number[] => Boolean(f))
  const face = n ? faceFrames.length / n : 0
  const peopleFrames = frames.filter((f) => f.faces.some(realFace) || f.humans.some((h) => (h[4] ?? 1) >= 0.5 && h[2] * h[3] >= 0.02)).length
  const faceBox = faceFrames.length ? [0, 1, 2, 3].map((i) => r3(median(faceFrames.map((b) => b[i])))) : undefined

  // chữ trên hình: gộp trùng, ưu tiên dòng xuất hiện nhiều & dài
  const textCount = new Map<string, { s: string; n: number }>()
  for (const f of frames)
    for (const t of f.text) {
      const s = t.s.replace(/\s+/g, ' ').trim()
      if (t.conf < 0.5 || s.length < 2 || !/[\p{L}\d]{2}/u.test(s)) continue
      const k = s.toLowerCase()
      const cur = textCount.get(k)
      if (cur) cur.n++
      else textCount.set(k, { s, n: 1 })
    }
  const text = [...textCount.values()].sort((a, b) => b.n - a.n || b.s.length - a.s.length).slice(0, 16).map((x) => x.s)

  // nhãn: độ tin trung bình trên các khung
  const labelSum = new Map<string, number>()
  for (const f of frames) for (const [id, c] of f.labels) labelSum.set(id, (labelSum.get(id) ?? 0) + c)
  const labels = [...labelSum.entries()]
    .map(([id, sum]) => [id, sum / Math.max(1, n)] as const)
    .filter(([, c]) => c >= 0.25)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([id]) => id)

  const sal = frames.map((f) => f.salient[0]).filter((b): b is number[] => Boolean(b))
  const subject = sal.length ? [0, 1, 2, 3].map((i) => r3(median(sal.map((b) => b[i])))) : undefined

  const dur = input.durationSec ?? 0
  const cutsPerMin = input.kind === 'video' && input.cuts && dur > 0 ? Math.round((input.cuts.length / (dur / 60)) * 10) / 10 : undefined
  const speech = input.kind === 'video' && input.hasAudio !== false && input.speechRatio !== undefined ? Math.round(input.speechRatio * 100) / 100 : undefined
  const people = n ? peopleFrames / n : 0
  const upright = uprightFix(frames)

  const productish = labels.some((l) => PRODUCT_LABEL.test(l))
  const graphicish = labels.some((l) => GRAPHIC_LABEL.test(l)) || text.length >= 8
  const personLabel = labels.some((l) => PERSON_LABEL.test(l))
  let role: AssetEye['role']
  if (input.kind === 'video' && cutsPerMin !== undefined && dur >= 8 && cutsPerMin >= 6) role = 'edited'
  else if (input.kind === 'video' && (speech ?? 0) >= 0.25 && (face >= 0.5 || (!input.native?.ok && (speech ?? 0) >= 0.4))) role = 'talking'
  else if (face >= (input.kind === 'image' ? 0.5 : 0.34) || people >= 0.5 || (personLabel && !productish && n > 0)) role = 'person'
  else if (productish) role = 'product'
  else if (graphicish) role = 'graphic'
  else role = input.kind === 'image' ? 'product' : 'scene'

  return {
    v: EYE_VERSION,
    role,
    face: r3(face),
    ...(faceBox ? { faceBox } : {}),
    people: r3(people),
    ...(speech !== undefined ? { speech } : {}),
    ...(cutsPerMin !== undefined ? { cutsPerMin } : {}),
    text,
    labels,
    ...(subject ? { subject } : {}),
    native: Boolean(input.native?.ok),
    ...(upright ? { upright } : {}),
  }
}

export const EYE_ROLE_LABEL: Record<AssetEye['role'], string> = {
  talking: 'Người nói',
  person: 'Có người',
  product: 'Sản phẩm',
  graphic: 'Ảnh chữ/đồ hoạ',
  scene: 'Cảnh',
  edited: 'Video đã dựng',
}

/** Nhãn ngắn cho huy hiệu trên ảnh thu nhỏ */
export const EYE_ROLE_SHORT: Record<AssetEye['role'], string> = {
  talking: 'Người nói',
  person: 'Có người',
  product: 'Sản phẩm',
  graphic: 'Ảnh chữ',
  scene: 'Cảnh',
  edited: 'Đã dựng',
}

/** Clip không nên dùng làm hình minh hoạ (B-roll): người đang nói (tắt tiếng trông kỳ) & video đã dựng sẵn (có chữ/cắt) */
export const notBroll = (eye: AssetEye | undefined): boolean => eye?.role === 'talking' || eye?.role === 'edited'

/** Mô tả ngắn cho khớp hình theo nội dung (chữ đọc được trên hình) */
export function eyeDescription(eye: AssetEye): string {
  const parts: string[] = []
  if (eye.text.length) parts.push(`Chữ trên hình: ${eye.text.slice(0, 8).join('; ')}`)
  return parts.join('. ')
}

export interface NormRect {
  x: number
  y: number
  w: number
  h: number
}

/** Vùng mặt (toạ độ khung xuất 0..1) khi media được đặt lên khung theo fit + transform */
export function faceOnCanvas(
  faceBox: number[],
  srcW: number,
  srcH: number,
  canvasW: number,
  canvasH: number,
  fit: Fit,
  transform: Transform,
): NormRect | null {
  if (!srcW || !srcH) return null
  const r = placeRect(srcW, srcH, canvasW, canvasH, fit, transform)
  const x = (r.x + faceBox[0] * r.w) / canvasW
  const y = (r.y + faceBox[1] * r.h) / canvasH
  const w = (faceBox[2] * r.w) / canvasW
  const h = (faceBox[3] * r.h) / canvasH
  if (x + w <= 0 || y + h <= 0 || x >= 1 || y >= 1) return null
  return { x, y, w, h }
}

/** Chiều cao (0..1 khung hình) ước lượng của khối chữ */
export function textBlockHeight(text: string, fontSize: number, lineHeight: number, maxWidth: number, ar: AspectRatio): number {
  const { width: W, height: H } = ASPECT_PRESETS[ar]
  const k = Math.min(W, H) / 1080
  const perLine = Math.max(6, Math.floor((maxWidth * W) / (fontSize * 0.58 * k)))
  const lines = text
    .split('\n')
    .reduce((n, para) => n + Math.max(1, Math.ceil(para.length / perLine)), 0)
  return (lines * fontSize * lineHeight * k) / H
}

/**
 * Vị trí y (tâm khối chữ, 0..1) gần `preferred` nhất mà khối chữ cao `h` KHÔNG đè lên các vùng cần tránh
 * (mặt người, phụ đề). Không có chỗ trống → chọn chỗ đè ít nhất.
 */
export function pickTextY(
  preferred: number,
  h: number,
  avoid: { y0: number; y1: number }[],
  margin = 0.02,
  /** giới hạn vùng tìm (tâm khối chữ) — vd phụ đề chỉ được dời xuống, không nhảy lên đỉnh khung */
  range: { lo?: number; hi?: number } = {},
): number {
  const lo = Math.max(0.06 + h / 2, range.lo ?? 0)
  const hi = Math.min(0.94 - h / 2, range.hi ?? 1)
  if (lo >= hi) return preferred
  let best = Math.min(hi, Math.max(lo, preferred))
  let bestCost = Infinity
  for (let y = lo; y <= hi + 1e-9; y += 0.005) {
    const a = y - h / 2 - margin
    const b = y + h / 2 + margin
    const overlap = avoid.reduce((s, r) => s + Math.max(0, Math.min(b, r.y1) - Math.max(a, r.y0)), 0)
    const cost = overlap * 100 + Math.abs(y - preferred)
    if (cost < bestCost - 1e-9) {
      bestCost = cost
      best = y
    }
  }
  return Math.round(best * 1000) / 1000
}
