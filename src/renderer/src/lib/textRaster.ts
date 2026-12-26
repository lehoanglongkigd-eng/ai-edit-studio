/**
 * Vẽ chữ thành bitmap — DÙNG CHUNG cho Preview và Export (gửi PNG sang FFmpeg)
 * → font, tiếng Việt có dấu, viền, bóng, nền, hoạt ảnh pop/đánh máy/karaoke giống hệt nhau.
 */
import { findFont, nearestWeight } from '@shared/fonts'
import { resolveLayout, textScale } from '@shared/aspect'
import type { AspectRatio, TextClip } from '@shared/schema/project'
import {
  POP_MARGIN,
  counterDisplay,
  counterLayoutText,
  isFrameTextAnim,
  textFrameParams,
  textNeedsSequence,
  textParamsKey,
  type TextFrameParams,
} from '@shared/timeline/render-model'
import { frameUs } from '@shared/time'

export interface RasterText {
  canvas: HTMLCanvasElement
  /** góc trái trên (pixel khung hình) — chưa tính hoạt ảnh trượt/keyframe */
  x: number
  y: number
  w: number
  h: number
}

interface LWord {
  text: string
  /** vị trí bắt đầu trong dòng (ký tự) */
  offset: number
  /** chỉ số từ trong toàn bộ chữ */
  index: number
}
interface LLine {
  text: string
  width: number
  charStart: number
  words: LWord[]
  /** chỉ số mục = dòng của chữ gốc (trước khi tự xuống dòng) */
  item: number
  /** tâm dọc của dòng trong khung (pixel) */
  y: number
}

export interface TextLayout {
  clip: TextClip
  font: string
  k: number
  lineH: number
  /** bề rộng tối đa trước khi xuống dòng (pixel) */
  maxW: number
  lines: LLine[]
  words: string[]
  totalChars: number
  /** số mục (dòng của chữ gốc) */
  items: number
  /** khoảng cách thêm giữa các mục (pixel) — khi nền vẽ thành từng "chip" */
  itemGap: number
  /** hiện dần từng mục + có nền → mỗi mục một khối nền riêng (chip) */
  chips: boolean
  boxW: number
  boxH: number
  margin: number
  pad: number
  stroke: number
  /** hệ số khung dự phòng cho pop */
  popMargin: number
  rotation: number
  cx: number
  cy: number
}

let measureCtx: CanvasRenderingContext2D | null = null
const setSpacing = (ctx: CanvasRenderingContext2D, px: number): void => {
  if ('letterSpacing' in ctx) (ctx as unknown as { letterSpacing: string }).letterSpacing = `${px}px`
}

function wrapLine(ctx: CanvasRenderingContext2D, line: string, maxW: number): string[] {
  const words = line.split(/\s+/).filter(Boolean)
  if (!words.length) return ['']
  const out: string[] = []
  let cur = words[0]
  for (let i = 1; i < words.length; i++) {
    const test = `${cur} ${words[i]}`
    if (ctx.measureText(test).width <= maxW) cur = test
    else {
      out.push(cur)
      cur = words[i]
    }
  }
  out.push(cur)
  return out
}

/** Tách chữ thành dòng (tự xuống dòng theo bề rộng) + từ; y được đặt sau */
function linesOf(m: CanvasRenderingContext2D, text: string, maxW: number): LLine[] {
  let wi = 0
  let chars = 0
  const out: LLine[] = []
  text.split('\n').forEach((src, item) => {
    for (const l of wrapLine(m, src, maxW)) {
      const words: LWord[] = []
      const re = /\S+/g
      let mm: RegExpExecArray | null
      while ((mm = re.exec(l)) !== null) words.push({ text: mm[0], offset: mm.index, index: wi++ })
      out.push({ text: l, width: m.measureText(l).width, charStart: chars, words, item, y: 0 })
      chars += l.length
    }
  })
  return out
}

/** Đặt tâm dọc từng dòng (có khoảng cách thêm giữa các mục khi vẽ chip) */
function placeLines(lines: LLine[], top: number, lineH: number, itemGap: number): LLine[] {
  lines.forEach((l, li) => (l.y = top + li * lineH + l.item * itemGap + lineH / 2))
  return lines
}

export function layoutText(clip: TextClip, W: number, H: number, ar: AspectRatio): TextLayout {
  const tr = resolveLayout(ar, 'contain', clip.transform, clip.formatOverrides).transform
  const st = clip.style
  const k = textScale(W, H) * tr.scale
  let fontPx = Math.max(4, st.fontSize * k)
  const fontOf = (px: number): string => `${st.italic ? 'italic ' : ''}${nearestWeight(findFont(st.fontFamily), st.fontWeight)} ${px}px ${st.fontFamily}`
  measureCtx = measureCtx ?? document.createElement('canvas').getContext('2d')!
  const m = measureCtx
  m.font = fontOf(fontPx)
  setSpacing(m, st.letterSpacing * k)
  // bộ đếm số: dàn khung theo chuỗi RỘNG NHẤT → khung cố định khi số chạy
  const raw = clip.counter ? counterLayoutText(clip) : clip.text
  const text = st.uppercase ? raw.toUpperCase() : raw
  let maxW = Math.max(fontPx * 2, st.maxWidth * W)
  let lines = linesOf(m, text, maxW)
  // giới hạn số dòng: thu cỡ chữ (đo thật) tới khi vừa — box tít / nhãn đè mép box giữ đúng hình dạng đã dàn
  if (st.maxLines && lines.length > st.maxLines) {
    const floor = Math.max(4, fontPx * 0.55)
    while (lines.length > st.maxLines && fontPx > floor) {
      fontPx = Math.max(floor, fontPx * 0.95)
      m.font = fontOf(fontPx)
      maxW = Math.max(fontPx * 2, st.maxWidth * W)
      lines = linesOf(m, text, maxW)
    }
  }
  // (0.13) chữ trong hộp: dồn các dòng dài gần bằng nhau, khỏi rớt một chữ lẻ xuống dòng cuối (cùng cách lúc ghi sang CapCut)
  if (st.background && st.maxLines && lines.length > 1 && !text.includes('\n'))
    for (let q = 0.95; q >= 0.5; q -= 0.05) {
      const even = linesOf(m, text, maxW * q)
      if (even.length !== lines.length) break
      lines = even
    }
  const font = fontOf(fontPx)
  const items = text.split('\n').length
  const chars = lines.reduce((a, l) => a + l.text.length, 0)
  const lineH = fontPx * st.lineHeight
  const textW = Math.max(1, ...lines.map((l) => l.width))
  const pad = (st.background?.padding ?? 0) * k
  const chips = Boolean(st.background) && clip.reveal?.unit === 'item' && items > 1
  const itemGap = chips ? pad * 2 + fontPx * 0.25 : 0
  const stroke = (st.stroke?.width ?? 0) * k
  const sh = st.shadow
  const shadowExt = sh ? sh.blur * k + Math.max(Math.abs(sh.offsetX), Math.abs(sh.offsetY)) * k : 0
  // gạch ngang nhô ra hai đầu chữ + nửa độ dày nét
  const strikeExt = st.strike && st.strike.width > 0 ? (st.strike.width * k) / 2 + lineH * 0.06 : 0
  // viền + bóng của hộp nền nhô ra ngoài hộp
  const bb = st.background
  const boxExt = bb ? ((bb.border?.width ?? 0) * k) / 2 + (bb.shadow ? bb.shadow.blur * k + Math.max(Math.abs(bb.shadow.offsetX), Math.abs(bb.shadow.offsetY)) * k : 0) : 0
  const margin = Math.ceil(stroke + shadowExt + strikeExt + boxExt + 4)
  const usesPop = clip.animationIn?.type === 'pop' || clip.animationOut?.type === 'pop'
  placeLines(lines, margin + pad, lineH, itemGap)
  return {
    clip,
    font,
    k,
    lineH,
    maxW,
    lines,
    words: lines.flatMap((l) => l.words.map((w) => w.text)),
    totalChars: chars,
    items,
    itemGap,
    chips,
    boxW: Math.ceil(textW + pad * 2 + margin * 2),
    boxH: Math.ceil(lines.length * lineH + (items - 1) * itemGap + pad * 2 + margin * 2),
    margin,
    pad,
    stroke,
    popMargin: usesPop ? POP_MARGIN : 1,
    rotation: tr.rotation,
    cx: tr.x * W,
    cy: tr.y * H,
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.arcTo(x + w, y, x + w, y + h, rr)
  ctx.arcTo(x + w, y + h, x, y + h, rr)
  ctx.arcTo(x, y + h, x, y, rr)
  ctx.arcTo(x, y, x + w, y, rr)
  ctx.closePath()
}

function drawBox(L: TextLayout, p: TextFrameParams): HTMLCanvasElement {
  const st = L.clip.style
  const k = L.k
  const cv = document.createElement('canvas')
  cv.width = L.boxW
  cv.height = L.boxH
  const ctx = cv.getContext('2d')!
  ctx.font = L.font
  setSpacing(ctx, st.letterSpacing * k)
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  // bộ đếm số: dựng lại dòng theo số hiện tại, căn giữa theo chiều dọc trong khung đã giữ chỗ
  let lines = L.lines
  let totalChars = L.totalChars
  if (L.clip.counter) {
    const raw = p.counterText ?? counterDisplay(L.clip, L.clip.counter.to)
    lines = linesOf(ctx, st.uppercase ? raw.toUpperCase() : raw, L.maxW)
    totalChars = lines.reduce((a, l) => a + l.text.length, 0)
    placeLines(lines, L.margin + L.pad + ((L.lines.length - lines.length) * L.lineH) / 2, L.lineH, L.itemGap)
  }
  const lineX = (line: LLine): number =>
    st.align === 'left' ? L.margin + L.pad : st.align === 'right' ? L.boxW - L.margin - L.pad - line.width : (L.boxW - line.width) / 2
  // hiện dần: đơn vị (từ / dòng / mục) nào đã hiện
  const unit = L.clip.reveal?.unit
  const rc = p.revealCount
  const lineShown = (line: LLine, li: number): boolean => rc === undefined || (unit === 'line' ? li < rc : unit === 'item' ? line.item < rc : true)
  const wordShown = (w: LWord): boolean => rc === undefined || unit !== 'word' || w.index < rc
  if (st.background) {
    const bg = st.background
    const r = bg.radius * k
    // nền (+ bóng hộp) rồi viền — đường viền nằm giữa mép hộp
    const paint = (): void => {
      ctx.save()
      if (bg.shadow) {
        ctx.shadowColor = bg.shadow.color
        ctx.shadowBlur = bg.shadow.blur * k
        ctx.shadowOffsetX = bg.shadow.offsetX * k
        ctx.shadowOffsetY = bg.shadow.offsetY * k
      }
      ctx.fillStyle = bg.color
      ctx.fill()
      ctx.restore()
      if (bg.border && bg.border.width > 0) {
        ctx.lineWidth = bg.border.width * k
        ctx.strokeStyle = bg.border.color
        ctx.lineJoin = 'round'
        ctx.stroke()
      }
    }
    if (L.chips) {
      // mỗi mục một khối nền (chip) — hiện cùng mục
      const seen = new Set<number>()
      lines.forEach((line, li) => {
        if (seen.has(line.item) || !lineShown(line, li)) return
        seen.add(line.item)
        const own = lines.filter((l) => l.item === line.item)
        const x0 = Math.min(...own.map(lineX)) - L.pad
        const x1 = Math.max(...own.map((l) => lineX(l) + l.width)) + L.pad
        const y0 = own[0].y - L.lineH / 2 - L.pad
        const y1 = own[own.length - 1].y + L.lineH / 2 + L.pad
        roundRect(ctx, x0, y0, x1 - x0, y1 - y0, r)
        paint()
      })
    } else {
      roundRect(ctx, L.margin, L.margin, L.boxW - L.margin * 2, L.boxH - L.margin * 2, r)
      paint()
    }
  }
  const sh = st.shadow
  const visible = p.chars ?? totalChars
  // danh sách từ cần vẽ (cắt bớt nếu đang "đánh máy" / chưa tới lượt hiện)
  const items: { text: string; x: number; y: number; index: number }[] = []
  const strikeSegs: { x0: number; x1: number; y: number }[] = []
  lines.forEach((line, li) => {
    if (!lineShown(line, li)) return
    const x0 = lineX(line)
    let any = false
    for (const w of line.words) {
      if (!wordShown(w)) continue
      const shown = Math.max(0, Math.min(w.text.length, visible - (line.charStart + w.offset)))
      if (!shown) continue
      any = true
      items.push({ text: w.text.slice(0, shown), x: x0 + ctx.measureText(line.text.slice(0, w.offset)).width, y: line.y, index: w.index })
    }
    if (any) strikeSegs.push({ x0, x1: x0 + line.width, y: line.y })
  })
  if (L.stroke > 0 && st.stroke) {
    ctx.save()
    ctx.lineJoin = 'round'
    ctx.miterLimit = 2
    ctx.lineWidth = L.stroke * 2
    ctx.strokeStyle = st.stroke.color
    if (sh) {
      ctx.shadowColor = sh.color
      ctx.shadowBlur = sh.blur * k
      ctx.shadowOffsetX = sh.offsetX * k
      ctx.shadowOffsetY = sh.offsetY * k
    }
    for (const it of items) ctx.strokeText(it.text, it.x, it.y)
    ctx.restore()
  }
  ctx.save()
  if (sh && !(L.stroke > 0)) {
    ctx.shadowColor = sh.color
    ctx.shadowBlur = sh.blur * k
    ctx.shadowOffsetX = sh.offsetX * k
    ctx.shadowOffsetY = sh.offsetY * k
  }
  const emph = new Set(st.emphasis?.words ?? [])
  for (const it of items) {
    const hi = st.highlight && p.activeWord !== undefined && it.index <= p.activeWord
    ctx.fillStyle = hi ? st.highlight!.color : st.emphasis && emph.has(it.index) ? st.emphasis.color : st.color
    ctx.fillText(it.text, it.x, it.y)
  }
  ctx.restore()
  // gạch ngang (giá cũ): chạy dần từ trái sang phải qua từng dòng
  const strike = st.strike
  if (strike && strike.width > 0 && strikeSegs.length) {
    const ext = L.lineH * 0.06
    const segs = strikeSegs.map((g) => ({ ...g, x0: g.x0 - ext, x1: g.x1 + ext }))
    const total = segs.reduce((a, g) => a + (g.x1 - g.x0), 0)
    let left = total * Math.min(1, Math.max(0, p.strikeP ?? 1))
    ctx.save()
    ctx.strokeStyle = strike.color
    ctx.lineWidth = Math.max(1, strike.width * k)
    ctx.lineCap = 'round'
    for (const g of segs) {
      if (left <= 0.5) break
      const len = Math.min(left, g.x1 - g.x0)
      left -= len
      const y = g.y + L.lineH * 0.02
      ctx.beginPath()
      ctx.moveTo(g.x0, y)
      ctx.lineTo(g.x0 + len, y)
      ctx.stroke()
    }
    ctx.restore()
  }
  return cv
}

/** Vẽ một trạng thái chữ → canvas kích thước CỐ ĐỊNH cho mọi trạng thái của clip */
export function drawTextState(L: TextLayout, p: TextFrameParams): RasterText {
  const box = drawBox(L, p)
  let canvas = box
  let w = L.boxW
  let h = L.boxH
  if (L.popMargin !== 1 || p.scale !== 1 || p.alpha !== 1) {
    w = Math.ceil(L.boxW * L.popMargin)
    h = Math.ceil(L.boxH * L.popMargin)
    canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const c2 = canvas.getContext('2d')!
    c2.globalAlpha = p.alpha
    c2.translate(w / 2, h / 2)
    c2.scale(p.scale, p.scale)
    c2.drawImage(box, -L.boxW / 2, -L.boxH / 2)
  }
  if (L.rotation % 360 !== 0) {
    const rad = (L.rotation * Math.PI) / 180
    const rw = Math.ceil(Math.abs(w * Math.cos(rad)) + Math.abs(h * Math.sin(rad)))
    const rh = Math.ceil(Math.abs(w * Math.sin(rad)) + Math.abs(h * Math.cos(rad)))
    const rot = document.createElement('canvas')
    rot.width = rw
    rot.height = rh
    const c3 = rot.getContext('2d')!
    c3.translate(rw / 2, rh / 2)
    c3.rotate(rad)
    c3.drawImage(canvas, -w / 2, -h / 2)
    canvas = rot
    w = rw
    h = rh
  }
  return { canvas, x: Math.round(L.cx - w / 2), y: Math.round(L.cy - h / 2), w, h }
}

export function rasterizeText(clip: TextClip, W: number, H: number, ar: AspectRatio): RasterText {
  return drawTextState(layoutText(clip, W, H, ar), { scale: 1, alpha: 1 })
}

// ───────── Preview (có cache) ─────────
const layoutCache = new Map<string, TextLayout>()
/**
 * Bitmap chữ đã vẽ (LRU) — giới hạn theo DUNG LƯỢNG chứ không theo số ảnh: tít to / hiệu ứng pop, karaoke, đánh máy… mỗi trạng thái
 * một canvas cỡ khung hình (vài MB → vài chục MB). Giữ theo số lượng thì máy RAM ít / card onboard (Windows) dễ hết bộ nhớ rồi văng.
 */
const stateCache = new Map<string, RasterText>()
const STATE_CACHE_BYTES = 160 * 2 ** 20
let stateBytes = 0
const rasterBytes = (r: RasterText): number => r.canvas.width * r.canvas.height * 4

/** Xoá cache (khi phông vừa tải xong) */
export function clearTextCache(): void {
  layoutCache.clear()
  stateCache.clear()
  stateBytes = 0
}

function cachedLayout(clip: TextClip, W: number, H: number, ar: AspectRatio): { key: string; L: TextLayout } {
  const key = JSON.stringify([clip.text, clip.style, clip.transform, clip.formatOverrides, clip.animationIn?.type, clip.animationOut?.type, clip.reveal, clip.counter, W, H, ar])
  let L = layoutCache.get(key)
  if (!L) {
    L = layoutText(clip, W, H, ar)
    layoutCache.set(key, L)
    if (layoutCache.size > 300) layoutCache.delete(layoutCache.keys().next().value as string)
  }
  L.clip = clip
  return { key, L }
}

/** Bitmap chữ tại thời điểm local (µs từ đầu clip) cho Preview */
export function rasterizeAt(clip: TextClip, W: number, H: number, ar: AspectRatio, local: number): RasterText {
  const { key, L } = cachedLayout(clip, W, H, ar)
  const params = textNeedsSequence(clip) ? textFrameParams(clip, local, L.totalChars, L.words, { lines: L.lines.length, items: L.items }) : { scale: 1, alpha: 1 }
  const sk = `${key}#${textParamsKey(params)}#${clip.words ? JSON.stringify(clip.words) : ''}`
  let r = stateCache.get(sk)
  if (r) {
    // dùng lại → đưa về cuối (mới dùng nhất)
    stateCache.delete(sk)
    stateCache.set(sk, r)
    return r
  }
  r = drawTextState(L, params)
  stateCache.set(sk, r)
  stateBytes += rasterBytes(r)
  // bỏ bớt ảnh lâu không dùng (luôn giữ ảnh vừa vẽ)
  while ((stateBytes > STATE_CACHE_BYTES || stateCache.size > 600) && stateCache.size > 1) {
    const k = stateCache.keys().next().value as string
    stateBytes -= rasterBytes(stateCache.get(k)!)
    stateCache.delete(k)
  }
  return r
}

const toB64 = (c: HTMLCanvasElement): string => c.toDataURL('image/png').split(',')[1]

/** Dữ liệu chữ cho Export: ảnh tĩnh, hoặc chuỗi ảnh có thời lượng khi có pop/đánh máy/karaoke/hiện dần/gạch chạy/bộ đếm */
export function exportTextOverlay(clip: TextClip, W: number, H: number, ar: AspectRatio, fps: number) {
  const L = layoutText(clip, W, H, ar)
  const still = drawTextState(L, { scale: 1, alpha: 1 })
  const base = { clipId: clip.id, pngBase64: toB64(still.canvas), x: still.x, y: still.y, width: still.w, height: still.h }
  if (!textNeedsSequence(clip)) return base
  const step = frameUs(fps)
  const images: string[] = []
  const imageIndex = new Map<string, number>()
  const frames: { image: number; duration: number }[] = []
  let first: RasterText | null = null
  for (let t = 0; t < clip.duration; t += step) {
    const params = textFrameParams(clip, t + step / 2, L.totalChars, L.words, { lines: L.lines.length, items: L.items })
    const key = textParamsKey(params)
    let idx = imageIndex.get(key)
    if (idx === undefined) {
      const r = drawTextState(L, params)
      first = first ?? r
      idx = images.length
      images.push(toB64(r.canvas))
      imageIndex.set(key, idx)
    }
    const d = Math.min(step, clip.duration - t)
    const last = frames[frames.length - 1]
    if (last && last.image === idx) last.duration += d
    else frames.push({ image: idx, duration: d })
  }
  const r = first ?? still
  return { ...base, x: r.x, y: r.y, width: r.w, height: r.h, sequence: { images, frames: frames.map((f) => ({ ...f, duration: Math.round(f.duration) })) } }
}

export { isFrameTextAnim }
