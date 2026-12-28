/**
 * ĐỒ HOẠ CHỮ CHO BỘ NÃO DỰNG — biến một `Graphic` của EDL thành các clip chữ (TextClip) đã định kiểu
 * và định vị theo ô (trên / giữa / dưới) cho cả 9:16 lẫn 16:9. Hàm thuần, TẤT ĐỊNH (id theo `idPrefix`),
 * chạy được ở main (bộ não) và renderer. Hoạt ảnh (gạch giá chạy, hiện dần, bộ đếm) do trình vẽ chữ
 * dùng chung Preview/Export thực hiện — xem `textFrameParams` trong render-model.
 */
import { fontCssById } from '../fonts'
import { hashString } from '../ids'
import { brandFontCss, type BrandKit } from '../library'
import type { AspectRatio, TextAnimation, TextClip, TextKind, TextStyle, WordTiming } from '../schema/project'
import { sec } from '../time'
import { createTextClip, defaultTextStyle } from '../timeline/factory'
import { formatVnd } from '../timeline/render-model'
import type { Graphic } from './edl'
import { commonSafe } from '../safe-zones'
import { balanceLines } from '../subtitles'
import { NO_STROKE } from './text-presets'

export { formatVnd }

export interface GraphicContext {
  /** µs trên timeline */
  start: number
  /** µs */
  duration: number
  aspect: AspectRatio
  slot: 'top' | 'middle' | 'lower' | 'low'
  /** bộ nhận diện (phông/màu) */
  brand?: BrandKit | null
  /** mốc từ (µs, tính từ `start`) — để hiện dần khớp lời đọc */
  words?: WordTiming[]
  sceneId?: string
  /** tiền tố id clip (ổn định giữa các lần dựng) */
  idPrefix?: string
  /** «Edit theo mẫu»: phông tít / chữ thường học từ mẫu (CSS font-family) — Brand kit vẫn thắng */
  fonts?: { head?: string; body?: string }
}

// ───────── bố cục ─────────

/** Cỡ chữ tính theo cạnh ngắn = 1080 → chiều cao khung theo cùng đơn vị */
const frameH = (ar: AspectRatio): number => (ar === '9:16' ? 1920 : 1080)
const dy = (ar: AspectRatio, px: number): number => px / frameH(ar)

/** Tâm dọc của ô đồ hoạ — ô dưới nằm TRÊN vùng phụ đề (9:16: 0.7 · 16:9: 0.86) */
export function graphicSlotY(ar: AspectRatio, slot: GraphicContext['slot']): number {
  if (slot === 'top') return ar === '9:16' ? 0.22 : 0.17
  if (slot === 'lower') return ar === '9:16' ? 0.57 : 0.66
  // (0.17) không có phụ đề thì chữ đứng ngay chỗ phụ đề, khỏi che sản phẩm và mặt ở giữa khung
  if (slot === 'low') return ar === '9:16' ? 0.751 : 0.82
  return ar === '9:16' ? 0.46 : 0.5
}

/** Xếp chồng các khối (cao theo px@1080) quanh tâm y0, cách nhau `gap` px → tâm dọc từng khối (cả cụm dời vào trong khung) */
function stack(ar: AspectRatio, y0: number, heights: number[], gap = 14): number[] {
  const total = heights.reduce((a, h) => a + h, 0) + gap * Math.max(0, heights.length - 1)
  const half = dy(ar, total / 2)
  const yc = Math.min(Math.max(y0, 0.06 + half), 0.94 - half)
  let top = -total / 2
  return heights.map((h) => {
    const c = top + h / 2
    top += h + gap
    return yc + dy(ar, c)
  })
}

/** Chiều cao ước lượng của một khối chữ (px@1080) */
const blockH = (st: TextStyle, lines = 1): number => st.fontSize * st.lineHeight * lines + (st.background ? st.background.padding * 2 + (st.background.border?.width ?? 0) : 0)

/** Số dòng ước lượng khi chữ xuống dòng trong bề rộng `maxWidth` (in hoa ≈ 0,58 cỡ chữ mỗi ký tự) */
const estLines = (ar: AspectRatio, text: string, st: TextStyle): number => Math.max(1, Math.ceil((text.length * st.fontSize * 0.58) / (st.maxWidth * (ar === '9:16' ? 1080 : 1920))))

/** Tách "dòng 1 | dòng 2" (hoặc xuống dòng) → [dòng 1, dòng 2?] */
export function splitPunch(text: string): [string, string | undefined] {
  const parts = text
    .split(/\s*(?:\||\n)\s*/)
    .map((s) => s.trim())
    .filter(Boolean)
  return parts.length >= 2 ? [parts[0], parts.slice(1).join(' ')] : [parts[0] ?? '', undefined]
}

const clampY = (y: number): number => Math.min(0.92, Math.max(0.08, y))

// ───────── phông & màu theo thương hiệu ─────────

interface Look {
  head: string
  headW: number
  body: string
  /** phông số (giá, bộ đếm) */
  num: string
  numW: number
  primary: string
  onPrimary: string
  accent: string
}

function lookOf(b?: BrandKit | null, fonts?: GraphicContext['fonts']): Look {
  if (b) {
    const head = brandFontCss(b.heading, fontCssById(b.heading.fallbackId))
    return {
      head,
      headW: b.heading.weight ?? 900,
      body: brandFontCss(b.body, fontCssById(b.body.fallbackId)),
      num: head,
      numW: b.heading.weight ?? 900,
      primary: b.primary,
      onPrimary: b.textOnPrimary ?? '#FFFFFF',
      accent: b.accent ?? '#FFE14D',
    }
  }
  return {
    head: fonts?.head ?? fontCssById('montserrat'),
    headW: 900,
    body: fonts?.body ?? fontCssById('be-vietnam-pro'),
    num: fonts?.head ?? fontCssById('anton'),
    numW: 400,
    primary: '#E11D2E',
    onPrimary: '#FFFFFF',
    accent: '#FFE14D',
  }
}

const SOFT_SHADOW = { color: 'rgba(0,0,0,0.5)', blur: 14, offsetX: 0, offsetY: 4 }

function style(ar: AspectRatio, kind: TextKind, patch: Partial<TextStyle>): TextStyle {
  const out: TextStyle = { ...defaultTextStyle(kind), maxWidth: ar === '9:16' ? 0.86 : 0.62, ...patch }
  // bỏ khoá undefined (VD: shadow: undefined = không đổ bóng) để JSON gọn
  for (const k of Object.keys(out) as (keyof TextStyle)[]) if (out[k] === undefined) delete out[k]
  return out
}

/** (0.10) màu viền chữ của mẫu Kiến thức (tím than) / Beauty (nâu hồng) — đủ tương phản trên cả nền sáng */
export const POINT_INK = { knowledge: '#2A2438', beauty: '#4A2630' } as const

/** màu cố định của box tin tức (theo mẫu kênh tin nóng — không đổi theo Brand kit để giữ đúng kiểu) */
export const NEWSBOX = { red: '#E3121B', ink: '#111111', paper: '#FFFFFF' } as const
/** (0.13) cùng kiểu hộp, tông dịu cho Beauty */
export const NEWSBOX_SOFT = { red: '#B4475C', ink: '#4A2630', paper: '#FFFFFF' } as const

/**
 * Vị trí «Dưới» của box tin tức khung dọc — đúng chỗ người dùng đã kéo tay và chốt (0.9.1): tâm hộp tít 0,751 chiều cao,
 * tâm nhãn cách mép trên hộp 88px (tít 4 dòng → nhãn ở 0,61). Cố định, không kéo vào khung an toàn (đáy hộp lấn vùng mô tả).
 */
export const NEWSBOX_LOWER = { head: 0.751, kickAbovePx: 88 } as const

/**
 * Cỡ chữ lớn nhất để tít box tin tức nằm gọn trong `maxLines` dòng (ước lượng ngắt dòng theo từ, in hoa đậm ≈ 0,6 cỡ chữ
 * mỗi ký tự). Hàm thuần — test kiểm tra tít dài không vượt 4 dòng.
 */
export function fitNewsbox(text: string, ar: AspectRatio, maxLines = 4): { fontSize: number; lines: number } {
  const v = ar === '9:16'
  // biên an toàn 4%: ước lượng hụt → bộ vẽ xuống thêm dòng → hộp cao hơn dự tính → nhãn đè chữ dòng đầu
  const innerW = ((v ? 0.8 : 0.56) * (v ? 1080 : 1920) - 2 * (v ? 34 : 30)) * 0.96
  return fitText(text, innerW, v ? 92 : 80, v ? 46 : 40, maxLines)
}

/**
 * (0.13) hộp nhỏ cho tít từng ý: to nhất mà ≤ 2 dòng (dọc 66 → 44). Suýt vừa một dòng thì thu nhẹ cho gọn một dòng: tính hai
 * dòng mà vẽ thật chỉ một thì hộp thấp đi, nhãn hở khỏi mép hộp (Montserrat đen thật rộng hơn ước lượng 1–7%).
 * (0.17) `tall`: câu dài được xuống dòng thứ ba thay vì thu chữ nhỏ (video chỉ có nhạc và chữ, bên dưới không có phụ đề).
 */
export function fitPointBox(text: string, ar: AspectRatio, tall = false): { fontSize: number; lines: number } {
  const v = ar === '9:16'
  const big = v ? 66 : 60
  const innerW = ((v ? 0.8 : 0.56) * (v ? 1080 : 1920) - 2 * 26) * 0.96
  const one = fitText(text, innerW, big, big - 6, 1)
  if (one.lines === 1) return one
  const two = fitText(text, innerW, big, v ? 44 : 40, 2)
  return tall && two.fontSize < big * 0.88 ? fitText(text, innerW, big, v ? 44 : 40, 3) : two
}

/**
 * (0.9.6) Cỡ chữ lớn nhất trong [small, big] để chữ IN HOA đậm nằm gọn ≤ `maxLines` dòng trong bề rộng `innerW` px (ngắt
 * dòng theo từ). Không vừa ở cỡ nhỏ nhất → trả cỡ nhỏ nhất + số dòng thật. Hàm thuần.
 * (0.17) Suýt vừa ít hơn một dòng thì bộ vẽ thật có khi xếp được: hộp thấp đi mà nhãn vẫn chờ ở chỗ cũ. Thu thêm chút (≤ 12%) cho
 * tới cỡ mà rộng hẹp vài phần trăm vẫn ra cùng số dòng.
 */
export function fitText(text: string, innerW: number, big: number, small: number, maxLines: number): { fontSize: number; lines: number } {
  const words = text.trim().toUpperCase().split(/\s+/).filter(Boolean)
  const SPACE = capEm(' ')
  /** số dòng, và dòng cuối dài bao nhiêu phần bề rộng */
  const lay = (size: number, width = innerW): { lines: number; last: number } => {
    let lines = 1
    let cur = 0
    for (const w of words) {
      const ww = wordEm(w) * size
      const add = cur ? SPACE * size + ww : ww
      if (cur && cur + add > width) {
        lines++
        cur = ww
      } else cur += add
    }
    return { lines, last: cur / width }
  }
  /** một chữ lẻ rớt xuống dòng cuối mà thu nhẹ là lên được dòng trên thì thu */
  const tidy = (at: { fontSize: number; lines: number }): { fontSize: number; lines: number } => {
    if (at.lines < 2 || lay(at.fontSize).last > 0.4) return at
    for (let size = at.fontSize - 2; size >= Math.max(small, at.fontSize * 0.88); size -= 2) if (lay(size).lines < at.lines) return { fontSize: size, lines: at.lines - 1 }
    return at
  }
  let fits: { fontSize: number; lines: number } | null = null
  for (let size = big; size >= small && !(fits && size < fits.fontSize * 0.88); size -= 2) {
    const { lines } = lay(size)
    if (lines > maxLines) continue
    if (lay(size, innerW * 1.045).lines === lines) return tidy({ fontSize: size, lines })
    fits ??= { fontSize: size, lines }
  }
  // cỡ nhỏ nhất vẫn dư dòng: tính theo bề rộng thật, bộ vẽ tự thu thêm chút nếu cần
  return fits ?? { fontSize: small, lines: lay(small, innerW * 1.045).lines }
}

/** (0.9.6) khung tít «Hóng biến»: cỡ chữ để tít ≤ 4 dòng (dọc 66 → 46, ngang 58 → 40) — hộp không phình che nửa khung */
export function fitNewscard(text: string, ar: AspectRatio, hasKicker: boolean): { fontSize: number; lines: number } {
  const v = ar === '9:16'
  const pad = v ? (hasKicker ? 36 : 26) : hasKicker ? 30 : 22
  const innerW = ((v ? 0.8 : 0.58) * (v ? 1080 : 1920) - 2 * pad) * 0.96
  return fitText(text, innerW, v ? 66 : 58, v ? 46 : 40, 4)
}

/**
 * (0.9.6) tít chạy chữ ở hook: to nhất mà ≤ 2 dòng (dọc 112 → 64); dài hơn thì 3 dòng (76 → 56) — không còn 3 dòng chữ
 * cỡ 70 phủ nửa trên khung
 */
export function fitHookTitle(text: string, ar: AspectRatio): { fontSize: number; lines: number } {
  const v = ar === '9:16'
  const innerW = (v ? 0.86 * 1080 : 0.62 * 1920) * 0.94
  const two = fitText(text, innerW, v ? 112 : 104, 64, 2)
  if (two.lines <= 2) return two
  return fitText(text, innerW, v ? 76 : 72, 56, 3)
}

/**
 * Bề rộng ước lượng (em) của chữ IN HOA nét đậm (900): chữ rộng (M, W) / hẹp (I, 1, dấu câu) / còn lại.
 * Đếm ký tự đều nhau (0,6 em) đoán hụt dòng có chữ rộng («SHOWROOM») → tít 4 dòng thành 5 khi vẽ thật.
 */
export function capEm(ch: string): number {
  const b = ch.normalize('NFD')[0] ?? ch
  return CAP_EM[b] ?? (/[a-z]/.test(b) ? CAP_EM[b.toUpperCase()] : 0.74)
}
/** (0.17) đo thật từ Montserrat 900: trước đây chữ nào cũng tính 0,74 nên có tít bị đoán dư một dòng, nhãn đứng xa hộp */
const CAP_EM: Record<string, number> = {
  ' ': 0.3, A: 0.81, B: 0.77, C: 0.74, D: 0.83, Đ: 0.85, E: 0.67, F: 0.64, G: 0.77, H: 0.8, I: 0.35, J: 0.57, K: 0.77, L: 0.62, M: 0.95, N: 0.8, O: 0.85, P: 0.74, Q: 0.85,
  R: 0.75, S: 0.66, T: 0.65, U: 0.79, V: 0.79, W: 1.21, X: 0.76, Y: 0.71, Z: 0.69, 0: 0.69, 1: 0.42, 2: 0.61, 3: 0.61, 4: 0.71, 5: 0.62, 6: 0.66, 7: 0.65, 8: 0.68, 9: 0.66,
  '.': 0.3, ',': 0.3, ':': 0.3, ';': 0.3, '!': 0.31, '?': 0.61, '%': 0.92, '(': 0.38, ')': 0.38, '[': 0.38, ']': 0.38, '|': 0.34, "'": 0.27, '"': 0.49, '/': 0.44, '-': 0.39, '+': 0.62, '&': 0.78,
}
const wordEm = (w: string): number => [...w].reduce((s, c) => s + capEm(c), 0)

/** Cỡ chữ theo độ dài (chữ dài → nhỏ lại để không quá 2–3 dòng) */
const sizeFor = (text: string, big: number, mid: number, small: number): number => (text.length <= 16 ? big : text.length <= 32 ? mid : small)

// ───────── tiện ích ─────────

/** Giá tiền: số < 1000 coi là nghìn đồng (900 → 900.000đ) — không có giá bán nào dưới 1.000đ */
const vnd = (n: number): number => (n > 0 && n < 1000 ? n * 1000 : n)
const priceText = (n: number): string => (n >= 10_000 && n % 1000 === 0 ? formatVnd(n, 'k') : formatVnd(n, 'full'))

const norm = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')

/** Khớp mốc lời đọc vào từng từ của chữ (theo thứ tự, cho phép lệch vài từ); null nếu khớp quá ít */
function syncWords(text: string, words: WordTiming[] | undefined, duration: number): WordTiming[] | undefined {
  const tokens = text.split(/\s+/).filter(Boolean)
  const ws = (words ?? []).filter((w) => w.end > 0 && w.start < duration).sort((a, b) => a.start - b.start)
  if (!tokens.length || !ws.length) return undefined
  const hit: (WordTiming | null)[] = tokens.map(() => null)
  if (tokens.length === ws.length) for (let i = 0; i < tokens.length; i++) hit[i] = ws[i]
  else {
    let cur = 0
    tokens.forEach((tok, i) => {
      const nt = norm(tok)
      for (let j = cur; j < Math.min(ws.length, cur + 6); j++) {
        if (nt && norm(ws[j].text) === nt) {
          hit[i] = ws[j]
          cur = j + 1
          return
        }
      }
    })
    if (hit.filter(Boolean).length * 2 < tokens.length) return undefined
  }
  const out: WordTiming[] = []
  let last = 0
  tokens.forEach((t, i) => {
    let s = hit[i]?.start
    if (s === undefined) s = hit.slice(i + 1).find((h) => h)?.start ?? last
    const start = Math.max(last, Math.min(duration - 1, Math.max(0, Math.round(s))))
    const end = Math.max(start + 1, Math.min(duration, Math.round(hit[i]?.end ?? start + 1)))
    out.push({ text: t, start, end })
    last = start
  })
  return out
}

// ───────── nhãn ─────────

const short = (s: string, n = 28): string => {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n - 1)}…` : t
}

const COUNT_UNIT: Record<'sec' | 'days' | 'hms', string> = { sec: 'giây', days: 'ngày', hms: 'giờ' }

/** Nhãn ngắn (tiếng Việt) cho báo cáo dựng — VD: "Giá 1.590K → 900K" */
export function graphicLabel(g: Graphic): string {
  switch (g.kind) {
    case 'headline':
      return `Tiêu đề "${short(g.text)}"`
    case 'price': {
      const nw = priceText(vnd(g.new))
      return g.old !== undefined ? `Giá ${priceText(vnd(g.old))} → ${nw}` : `Giá ${nw}`
    }
    case 'code':
      return `Mã ${g.code}`
    case 'datetime':
      return `Lịch ${g.date}${g.time ? ` ${g.time}` : ''}`
    case 'cta':
      return `Kêu gọi "${short(g.text)}"`
    case 'list':
      return `Danh sách ${g.items.length} mục`
    case 'voucher':
      return `Voucher ${g.values.join(', ')}`
    case 'countdown':
      return `Đếm ngược ${g.from} → ${g.to} ${COUNT_UNIT[g.unit]}`
    case 'keyword':
      return `Từ khoá "${short(g.text)}"`
    case 'endcard':
      return g.text ? `Màn kết "${short(g.text)}"` : 'Màn kết'
    case 'lowerthird':
      return `Tít "${short(g.title)}"`
    case 'newscard':
      return `Khung tít${g.kicker ? ` ${g.kicker.trim()}` : ''} "${short(g.headline)}"`
    case 'newsbox':
      return `Box tin tức${g.kicker ? ` ${g.kicker.trim()}` : ''} "${short(g.headline)}"`
    case 'punch':
      return `Chữ "${short([g.line1, g.line2].filter(Boolean).join(' / '))}"`
    case 'pointcard':
      return `Ý${g.label ? ` ${g.label.trim()}` : ''} "${short(g.title)}"`
  }
}

// ───────── dựng ─────────

interface Part {
  text: string
  kind: TextKind
  style: TextStyle
  y: number
  /** trễ so với đầu đồ hoạ (µs) */
  delay?: number
  animIn?: TextAnimation
  extra?: Partial<Pick<TextClip, 'reveal' | 'counter' | 'words'>>
}

const POP = (): TextAnimation => ({ type: 'pop', duration: sec(0.3) })
const FADE = (d = 0.2): TextAnimation => ({ type: 'fade', duration: sec(d) })

/** Biến đồ hoạ EDL thành clip chữ (đã định kiểu/định vị), nằm gọn trong ctx.start..start+duration */
export function buildGraphic(g: Graphic, ctx: GraphicContext): TextClip[] {
  const ar = ctx.aspect
  const L = lookOf(ctx.brand, ctx.fonts)
  const y0 = graphicSlotY(ar, ctx.slot)
  const parts: Part[] = []

  switch (g.kind) {
    case 'price': {
      const label = g.label?.trim()
      const st = {
        label: style(ar, 'caption', { fontFamily: L.body, fontWeight: 900, fontSize: 42, uppercase: true, color: L.onPrimary, stroke: NO_STROKE, shadow: undefined, background: { color: L.primary, padding: 12, radius: 8 } }),
        old: style(ar, 'caption', {
          fontFamily: L.num,
          fontWeight: L.numW,
          fontSize: 66,
          lineHeight: 1.1,
          color: '#E5E7EB',
          stroke: { color: '#000000', width: 5 },
          shadow: SOFT_SHADOW,
          strike: { color: '#FF2D2D', width: 7, animUs: sec(0.4) },
        }),
        new: style(ar, 'title', { fontFamily: L.num, fontWeight: L.numW, fontSize: 150, lineHeight: 1.05, color: L.accent, stroke: { color: L.primary, width: 12 }, shadow: { color: 'rgba(0,0,0,0.6)', blur: 14, offsetX: 0, offsetY: 6 } }),
        code: style(ar, 'caption', { fontFamily: L.body, fontWeight: 900, fontSize: 38, uppercase: true, color: '#111111', stroke: NO_STROKE, shadow: undefined, background: { color: '#FFFFFF', padding: 10, radius: 8 } }),
      }
      const rows: { key: keyof typeof st; text: string }[] = []
      if (label) rows.push({ key: 'label', text: label })
      if (g.old !== undefined && g.old > 0) rows.push({ key: 'old', text: priceText(vnd(g.old)) })
      rows.push({ key: 'new', text: priceText(vnd(g.new)) })
      if (g.code?.trim()) rows.push({ key: 'code', text: /^mã\b/i.test(g.code.trim()) ? g.code.trim() : `MÃ ${g.code.trim()}` })
      const ys = stack(ar, y0, rows.map((r) => blockH(st[r.key])))
      const hasOld = rows.some((r) => r.key === 'old')
      rows.forEach((r, i) => {
        if (r.key === 'new') parts.push({ text: r.text, kind: 'title', style: st.new, y: ys[i], delay: hasOld ? sec(0.35) : 0, animIn: POP() })
        else if (r.key === 'old') parts.push({ text: r.text, kind: 'caption', style: st.old, y: ys[i], animIn: FADE(0.15) })
        else parts.push({ text: r.text, kind: 'caption', style: st[r.key], y: ys[i], delay: r.key === 'code' && hasOld ? sec(0.5) : 0, animIn: FADE() })
      })
      break
    }
    case 'headline': {
      const text = g.text.trim()
      const words = text.split(/\s+/).filter(Boolean)
      const nums = words.map((w, i) => (/\d/.test(w) ? i : -1)).filter((i) => i >= 0)
      const st = style(ar, 'title', {
        fontFamily: L.head,
        fontWeight: L.headW,
        fontSize: sizeFor(text, 100, 84, 68),
        lineHeight: 1.12,
        uppercase: true,
        color: '#FFFFFF',
        stroke: { color: '#000000', width: 10 },
        shadow: SOFT_SHADOW,
        ...(nums.length ? { emphasis: { words: nums, color: L.accent } } : {}),
      })
      parts.push({ text, kind: 'title', style: st, y: y0, animIn: POP() })
      break
    }
    case 'keyword': {
      const text = g.text.trim()
      // (0.9.6) gọn: ≤ 2 dòng ở cỡ to nhất vừa (dài thì 3 dòng nhỏ hơn); bộ vẽ giữ đúng số dòng, thừa thì thu cỡ
      const fit = fitHookTitle(text, ar)
      const st = style(ar, 'title', {
        fontFamily: L.head,
        fontWeight: L.headW,
        fontSize: fit.fontSize,
        maxLines: Math.max(2, fit.lines),
        lineHeight: 1.1,
        uppercase: true,
        color: L.accent,
        stroke: { color: '#000000', width: 11 },
        shadow: SOFT_SHADOW,
      })
      const extra: Part['extra'] = {}
      if (g.reveal !== 'none') extra.reveal = { unit: g.reveal }
      if (g.reveal === 'word') {
        const w = syncWords(text, ctx.words, ctx.duration)
        if (w) extra.words = w
      }
      parts.push({ text, kind: 'title', style: st, y: y0, animIn: g.reveal === 'none' ? POP() : FADE(0.12), extra })
      break
    }
    case 'list': {
      const items = g.items.map((s) => s.trim()).filter(Boolean)
      const chips = g.reveal === 'item'
      const text = items.map((s) => (chips ? s : `• ${s}`)).join('\n')
      const st = style(ar, 'caption', {
        fontFamily: L.body,
        fontWeight: 700,
        fontSize: ar === '9:16' ? 52 : 46,
        lineHeight: 1.25,
        align: 'left',
        maxWidth: ar === '9:16' ? 0.82 : 0.56,
        color: '#FFFFFF',
        stroke: NO_STROKE,
        shadow: undefined,
        background: { color: 'rgba(0,0,0,0.62)', padding: 14, radius: 12 },
      })
      parts.push({ text, kind: 'caption', style: st, y: y0, animIn: FADE(), extra: chips ? { reveal: { unit: 'item' } } : {} })
      break
    }
    case 'voucher': {
      const vals = g.values.map((v) => v.trim()).filter(Boolean)
      const text = vals.map((v) => (/voucher|giảm|mã|freeship|%/i.test(v) ? v : `VOUCHER ${v}`)).join('\n')
      const st = style(ar, 'caption', {
        fontFamily: L.head,
        fontWeight: L.headW,
        fontSize: 56,
        lineHeight: 1.2,
        uppercase: true,
        color: L.onPrimary,
        stroke: NO_STROKE,
        shadow: undefined,
        background: { color: L.primary, padding: 16, radius: 40 },
      })
      parts.push({ text, kind: 'caption', style: st, y: y0, animIn: POP(), extra: vals.length > 1 ? { reveal: { unit: 'item' } } : {} })
      break
    }
    case 'countdown': {
      const format = g.unit === 'sec' ? 'int' : g.unit === 'days' ? 'days' : 'hh:mm:ss'
      const st = style(ar, 'title', {
        fontFamily: L.num,
        fontWeight: L.numW,
        fontSize: g.unit === 'sec' ? 160 : g.unit === 'days' ? 110 : 112,
        lineHeight: 1.05,
        uppercase: true,
        color: '#FFFFFF',
        stroke: { color: L.primary, width: 10 },
        shadow: SOFT_SHADOW,
        ...(g.unit === 'hms' ? { stroke: NO_STROKE, shadow: undefined, background: { color: 'rgba(0,0,0,0.65)', padding: 18, radius: 16 } } : {}),
      })
      parts.push({ text: g.unit === 'days' ? 'CÒN {n} NGÀY' : '{n}', kind: 'title', style: st, y: y0, animIn: POP(), extra: { counter: { from: g.from, to: g.to, format } } })
      break
    }
    case 'datetime': {
      const time = g.time?.trim().replace(/\s*[-–—]\s*/g, ' – ')
      const text = time ? `${g.date.trim()} • ${time}` : g.date.trim()
      const st = style(ar, 'caption', {
        fontFamily: L.head,
        fontWeight: L.headW,
        fontSize: 64,
        lineHeight: 1.15,
        uppercase: true,
        color: L.onPrimary,
        stroke: NO_STROKE,
        shadow: SOFT_SHADOW,
        background: { color: L.primary, padding: 20, radius: 16 },
      })
      parts.push({ text, kind: 'caption', style: st, y: y0, animIn: POP() })
      break
    }
    case 'cta': {
      const st = style(ar, 'title', {
        fontFamily: L.head,
        fontWeight: L.headW,
        fontSize: 72,
        uppercase: true,
        letterSpacing: 2,
        color: L.onPrimary,
        stroke: NO_STROKE,
        shadow: undefined,
        background: { color: L.primary, padding: 24, radius: 60 },
      })
      parts.push({ text: g.text.trim(), kind: 'title', style: st, y: y0, animIn: POP() })
      break
    }
    case 'code': {
      const code = g.code.trim()
      const text = g.label?.trim() ? `${g.label.trim()} ${code}` : /^mã\b/i.test(code) ? code : `MÃ ${code}`
      const st = style(ar, 'caption', {
        fontFamily: L.body,
        fontWeight: 900,
        fontSize: 42,
        uppercase: true,
        color: '#111111',
        stroke: NO_STROKE,
        shadow: SOFT_SHADOW,
        background: { color: '#FFFFFF', padding: 12, radius: 8 },
      })
      parts.push({ text, kind: 'caption', style: st, y: y0, animIn: FADE() })
      break
    }
    case 'lowerthird': {
      // tít bản tin: khối màu brand chữ trắng đậm + dòng phụ nền trắng chữ đen (chữ dài → nhỏ lại)
      const title = g.title.trim()
      const sub = g.sub?.trim()
      const st = {
        title: style(ar, 'caption', {
          fontFamily: L.head,
          fontWeight: L.headW,
          fontSize: sizeFor(title, ar === '9:16' ? 64 : 56, ar === '9:16' ? 54 : 48, ar === '9:16' ? 46 : 42),
          lineHeight: 1.18,
          uppercase: true,
          color: L.onPrimary,
          stroke: NO_STROKE,
          shadow: undefined,
          background: { color: L.primary, padding: 18, radius: 6 },
        }),
        sub: style(ar, 'caption', {
          fontFamily: L.body,
          fontWeight: 800,
          fontSize: ar === '9:16' ? 38 : 34,
          lineHeight: 1.2,
          color: '#111111',
          stroke: NO_STROKE,
          shadow: undefined,
          background: { color: '#FFFFFF', padding: 10, radius: 6 },
        }),
      }
      const lines = (t: string, size: number): number => Math.max(1, Math.ceil((t.length * size * 0.56) / ((ar === '9:16' ? 0.86 : 0.62) * 1080)))
      const rows = [{ key: 'title' as const, text: title }, ...(sub ? [{ key: 'sub' as const, text: sub }] : [])]
      const ys = stack(ar, y0, rows.map((r) => blockH(st[r.key], lines(r.text, st[r.key].fontSize))), 8)
      rows.forEach((r, i) => parts.push({ text: r.text, kind: 'caption', style: st[r.key], y: ys[i], delay: r.key === 'sub' ? sec(0.2) : 0, animIn: r.key === 'title' ? POP() : FADE(0.18) }))
      break
    }
    case 'newscard': {
      // khung tít thời sự: hộp trắng viền đậm chữ đỏ + nhãn đỏ đè mép trên (giống tít các kênh hóng biến)
      const headline = g.headline.trim()
      const kicker = g.kicker?.trim()
      const v = ar === '9:16'
      // có nhãn → hộp tít dày lề hơn để nhãn đè lên phần lề, không che dấu (Ấ, Ằ…) của dòng đầu
      const headPad = v ? (kicker ? 36 : 26) : kicker ? 30 : 22
      // (0.9.6) tít tối đa 4 dòng (tự thu cỡ) — tít dài không còn thành hộp to che nửa khung
      const fit = fitNewscard(headline, ar, Boolean(kicker))
      const st = {
        head: style(ar, 'caption', {
          fontFamily: L.head,
          fontWeight: L.headW,
          fontSize: fit.fontSize,
          maxLines: Math.min(4, fit.lines),
          lineHeight: 1.16,
          uppercase: true,
          color: L.primary,
          stroke: NO_STROKE,
          shadow: undefined,
          maxWidth: v ? 0.8 : 0.58,
          background: { color: '#FFFFFF', padding: headPad, radius: 26, border: { color: '#1A1A1A', width: 7 }, shadow: { color: 'rgba(0,0,0,0.45)', blur: 18, offsetX: 0, offsetY: 6 } },
        }),
        kicker: style(ar, 'caption', {
          fontFamily: L.head,
          fontWeight: L.headW,
          fontSize: v ? 54 : 46,
          lineHeight: 1.1,
          uppercase: true,
          letterSpacing: 1,
          color: L.onPrimary,
          stroke: NO_STROKE,
          shadow: undefined,
          maxWidth: v ? 0.7 : 0.5,
          background: { color: L.primary, padding: 14, radius: 14, border: { color: '#FFFFFF', width: 4 }, shadow: { color: 'rgba(0,0,0,0.35)', blur: 10, offsetX: 0, offsetY: 3 } },
        }),
      }
      const rows = [...(kicker ? [{ key: 'kicker' as const, text: kicker }] : []), { key: 'head' as const, text: headline }]
      // nhãn đè lên mép trên hộp tít (khoảng cách âm) — chỉ lấn vào lề trên của hộp, không chạm dòng chữ
      const ys = stack(ar, y0, rows.map((r) => blockH(st[r.key], r.key === 'head' ? Math.min(4, fit.lines) : estLines(ar, r.text, st[r.key]))), kicker ? -Math.round(Math.min(blockH(st.kicker) * 0.42, headPad * 0.8)) : 0)
      // hộp tít trước, nhãn sau → nhãn vẽ đè lên viền hộp
      const order = rows.map((r, i) => ({ r, y: ys[i] })).sort((a, b) => (a.r.key === 'head' ? -1 : b.r.key === 'head' ? 1 : 0))
      for (const { r, y } of order) parts.push({ text: r.text, kind: 'caption', style: st[r.key], y, delay: r.key === 'kicker' ? sec(0.12) : 0, animIn: POP() })
      break
    }
    case 'newsbox': {
      // box tin tức cố định (ảnh mẫu kênh tin nóng): nhãn chữ đỏ nền trắng đè mép trên; hộp trắng bo góc viền đen dày,
      // bóng đỏ lệch không mờ; tít đỏ in hoa viền trắng 3–4 dòng, tự thu cỡ cho vừa. Cả cụm luôn nằm trong khung an toàn chung.
      const headline = g.headline.trim()
      const kicker = g.kicker?.trim()
      const v = ar === '9:16'
      // (0.13) `compact` = hộp nhỏ của từng ý: cùng kiểu, nét và bóng mảnh theo cỡ chữ
      const small = g.compact === true
      const C = g.tone === 'soft' ? NEWSBOX_SOFT : NEWSBOX
      const fit = small ? fitPointBox(headline, ar, ctx.slot === 'low') : fitNewsbox(headline, ar)
      const pad = small ? 26 : v ? 34 : 30
      const head = style(ar, 'caption', {
        fontFamily: L.head,
        fontWeight: 900,
        fontSize: fit.fontSize,
        // hộp nhỏ: dòng thưa hơn chút cho nhãn đè mép trên không chạm dấu của dòng đầu
        lineHeight: small ? 1.2 : 1.1,
        uppercase: true,
        align: 'center',
        color: C.red,
        stroke: { color: C.paper, width: small ? 2 : 3 },
        shadow: undefined,
        maxWidth: v ? 0.8 : 0.56,
        // khoá đúng số dòng đã dàn: chữ vẽ thật dài hơn ước lượng thì thu cỡ, hộp không cao thêm → nhãn không đè chữ
        maxLines: fit.lines,
        background: { color: C.paper, padding: pad, radius: small ? 22 : 28, border: { color: C.ink, width: small ? 6 : 8 }, shadow: { color: C.red, blur: 0, offsetX: small ? 10 : 14, offsetY: small ? 10 : 14 } },
      })
      const kick = style(ar, 'caption', {
        fontFamily: L.head,
        fontWeight: 900,
        fontSize: small ? 38 : v ? 50 : 42,
        lineHeight: 1.05,
        uppercase: true,
        letterSpacing: 1,
        align: 'center',
        color: C.red,
        stroke: NO_STROKE,
        shadow: undefined,
        maxWidth: v ? 0.64 : 0.44,
        background: { color: C.paper, padding: small ? 11 : 14, radius: small ? 12 : 14, border: { color: C.ink, width: small ? 4 : 5 }, shadow: { color: C.red, blur: 0, offsetX: small ? 5 : 7, offsetY: small ? 5 : 7 } },
      })
      const hH = fit.fontSize * (small ? 1.2 : 1.1) * fit.lines + pad * 2 + (small ? 6 : 8)
      const kH = kicker ? blockH(kick) : 0
      const overlap = kicker ? Math.round(Math.min(kH * 0.45, pad * (small ? 0.6 : 0.8))) : 0
      // tâm cả cụm theo ô, rồi kéo vào khung an toàn chung (TikTok / Shorts / Reels / FB cùng không che)
      const safe = commonSafe(ar)
      const total = dy(ar, kH - overlap + hH + 14)
      const top0 = Math.min(Math.max(y0 - total / 2, safe.y + 0.005), safe.y + safe.h - total - 0.005)
      // «Dưới» khung dọc: chỗ cố định người dùng đã chốt, nhãn nổi trên mép hộp
      const fixed = v && ctx.slot === 'lower' && !small
      const headY = fixed ? NEWSBOX_LOWER.head : top0 + dy(ar, kH - overlap + hH / 2)
      const kickY = fixed ? headY - dy(ar, hH / 2 + NEWSBOX_LOWER.kickAbovePx) : top0 + dy(ar, kH / 2)
      // hộp trước, nhãn sau → nhãn vẽ đè lên viền hộp
      parts.push({ text: headline, kind: 'caption', style: head, y: headY, animIn: POP() })
      if (kicker) parts.push({ text: kicker, kind: 'caption', style: kick, y: kickY, delay: sec(0.12), animIn: POP() })
      break
    }
    case 'punch': {
      // chữ tóm ý: dòng 1 trắng viền đen, dòng 2 màu chính (to hơn) hiện trễ một nhịp
      const [l1, l2] = g.line2?.trim() ? [g.line1.trim(), g.line2.trim()] : splitPunch(g.line1)
      const v = ar === '9:16'
      const st = {
        l1: style(ar, 'title', {
          fontFamily: L.head,
          fontWeight: L.headW,
          fontSize: v ? sizeFor(l1, 76, 66, 54) : sizeFor(l1, 68, 58, 48),
          lineHeight: 1.1,
          uppercase: true,
          color: '#FFFFFF',
          stroke: { color: '#000000', width: 9 },
          shadow: SOFT_SHADOW,
        }),
        l2: style(ar, 'title', {
          fontFamily: L.head,
          fontWeight: L.headW,
          fontSize: v ? sizeFor(l2 ?? '', 90, 76, 62) : sizeFor(l2 ?? '', 80, 66, 54),
          lineHeight: 1.08,
          uppercase: true,
          color: L.primary,
          stroke: { color: '#FFFFFF', width: 8 },
          shadow: SOFT_SHADOW,
        }),
      }
      const rows = [{ key: 'l1' as const, text: l1 }, ...(l2 ? [{ key: 'l2' as const, text: l2 }] : [])].filter((r) => r.text)
      const ys = stack(ar, y0, rows.map((r) => blockH(st[r.key], estLines(ar, r.text, st[r.key]))), 4)
      rows.forEach((r, i) => parts.push({ text: r.text, kind: 'title', style: st[r.key], y: ys[i], delay: r.key === 'l2' ? sec(0.15) : 0, animIn: POP() }))
      break
    }
    case 'pointcard': {
      // (0.10) theo kiểu chữ người dùng hay dựng trong CapCut: gọn, đậm, ở phía trên. Tít mở đầu + nhãn màu thương hiệu viền
      // trắng; tít từng ý trắng, viền mảnh (Kiến thức) mảnh hơn nữa (Beauty) để không chìm trên nền sáng
      const v = ar === '9:16'
      const beauty = g.tone === 'beauty'
      const ink = POINT_INK[g.tone]
      const title = g.title.trim()
      const label = g.label?.trim()
      const innerW = (v ? 0.86 * 1080 : 0.62 * 1920) * 0.92
      const hot = ctx.brand?.primary ?? (beauty ? '#C2475F' : '#EC1D1D')
      const fit = fitText(title, innerW, v ? (g.hook ? 92 : 80) : 76, v ? 54 : 48, 2)
      const shown = fit.lines > 1 ? balanceLines(title, Math.max(8, Math.ceil(title.length * 0.6)), 2) : title
      const st = {
        label: style(ar, 'caption', {
          fontFamily: L.head,
          fontWeight: beauty ? 800 : L.headW,
          fontSize: beauty ? 44 : 62,
          lineHeight: 1.1,
          uppercase: true,
          color: beauty ? L.onPrimary : hot,
          stroke: beauty ? NO_STROKE : { color: '#FFFFFF', width: 8 },
          shadow: beauty ? undefined : SOFT_SHADOW,
          ...(beauty ? { background: { color: ctx.brand?.primary ?? '#D4848F', padding: 16, radius: 40 } } : {}),
        }),
        title: style(ar, 'title', {
          fontFamily: L.head,
          fontWeight: beauty ? 800 : L.headW,
          fontSize: fit.fontSize,
          lineHeight: 1.12,
          maxLines: Math.max(1, Math.min(3, fit.lines)),
          uppercase: !beauty,
          color: g.hook ? hot : '#FFFFFF',
          stroke: g.hook ? { color: '#FFFFFF', width: 9 } : { color: ink, width: beauty ? 5 : 6 },
          shadow: SOFT_SHADOW,
        }),
      }
      const rows = [...(label ? [{ key: 'label' as const, text: label }] : []), { key: 'title' as const, text: shown }]
      const ys = stack(ar, y0, rows.map((r) => blockH(st[r.key], r.key === 'title' ? fit.lines : 1)), beauty ? 18 : 6)
      rows.forEach((r, i) => parts.push({ text: r.text, kind: r.key === 'title' ? 'title' : 'caption', style: st[r.key], y: ys[i], delay: r.key === 'title' && label ? sec(0.1) : 0, animIn: POP() }))
      break
    }
    case 'endcard': {
      const text = (g.text ?? ctx.brand?.slogan ?? '').trim()
      if (!text) break
      // logo (ảnh) do trình dựng đặt ở tâm ô → chữ nằm ngay dưới logo
      const y = g.logo ? y0 + (ar === '9:16' ? 0.12 : 0.18) : y0
      const st = style(ar, 'title', { fontFamily: L.head, fontWeight: L.headW, fontSize: sizeFor(text, 76, 64, 52), letterSpacing: 1, color: '#FFFFFF', stroke: NO_STROKE, shadow: SOFT_SHADOW })
      parts.push({ text, kind: 'title', style: st, y, animIn: FADE(0.4) })
      break
    }
  }

  const label = graphicLabel(g)
  const prefix = ctx.idPrefix ?? `gfx_${hashString(`${JSON.stringify(g)}@${ctx.start}`).toString(36)}`
  const total = Math.max(1, Math.round(ctx.duration))
  return parts
    .filter((pt) => pt.text.trim())
    .map((pt, i) => {
      const delay = Math.min(Math.round(pt.delay ?? 0), Math.floor(total * 0.4))
      const duration = Math.max(1, total - delay)
      const c = createTextClip(pt.text, Math.round(ctx.start) + delay, { kind: pt.kind, aspectRatio: ar, duration })
      c.id = `${prefix}-${i}`
      c.name = label
      c.style = pt.style
      c.transform = { ...c.transform, x: 0.5, y: clampY(pt.y) }
      const ain = pt.animIn ?? FADE()
      c.animationIn = { ...ain, duration: Math.max(1, Math.min(ain.duration, Math.floor(duration / 2))) }
      c.animationOut = { type: 'fade', duration: Math.max(1, Math.min(sec(0.2), Math.floor(duration / 4))) }
      if (ctx.sceneId) c.sceneId = ctx.sceneId
      c.ai = { generated: true, reason: label }
      if (pt.extra?.reveal) c.reveal = pt.extra.reveal
      if (pt.extra?.counter) c.counter = pt.extra.counter
      if (pt.extra?.words) c.words = pt.extra.words
      return c
    })
}
