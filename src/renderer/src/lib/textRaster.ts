/**
 * Vẽ chữ thành bitmap — DÙNG CHUNG cho Preview và Export (gửi PNG sang FFmpeg)
 * → font, tiếng Việt có dấu, viền, bóng, nền, hoạt ảnh pop/đánh máy/karaoke giống hệt nhau.
 */
import { findFont, nearestWeight } from '@shared/fonts'
import { resolveLayout, textScale } from '@shared/aspect'
import type { AspectRatio, TextClip } from '@shared/schema/project'
import { POP_MARGIN, isFrameTextAnim, textFrameParams, textNeedsSequence, textParamsKey, type TextFrameParams } from '@shared/timeline/render-model'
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
}

export interface TextLayout {
  clip: TextClip
  font: string
  k: number
  lineH: number
  lines: LLine[]
  words: string[]
  totalChars: number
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

export function layoutText(clip: TextClip, W: number, H: number, ar: AspectRatio): TextLayout {
  const tr = resolveLayout(ar, 'contain', clip.transform, clip.formatOverrides).transform
  const st = clip.style
  const k = textScale(W, H) * tr.scale
  const fontPx = Math.max(4, st.fontSize * k)
  const font = `${st.italic ? 'italic ' : ''}${nearestWeight(findFont(st.fontFamily), st.fontWeight)} ${fontPx}px ${st.fontFamily}`
  measureCtx = measureCtx ?? document.createElement('canvas').getContext('2d')!
  const m = measureCtx
  m.font = font
  setSpacing(m, st.letterSpacing * k)
  const text = st.uppercase ? clip.text.toUpperCase() : clip.text
  const maxW = Math.max(fontPx * 2, st.maxWidth * W)
  const rawLines = text.split('\n').flatMap((l) => wrapLine(m, l, maxW))
  let wi = 0
  let chars = 0
  const lines: LLine[] = rawLines.map((l) => {
    const words: LWord[] = []
    const re = /\S+/g
    let mm: RegExpExecArray | null
    while ((mm = re.exec(l)) !== null) words.push({ text: mm[0], offset: mm.index, index: wi++ })
    const line = { text: l, width: m.measureText(l).width, charStart: chars, words }
    chars += l.length
    return line
  })
  const lineH = fontPx * st.lineHeight
  const textW = Math.max(1, ...lines.map((l) => l.width))
  const pad = (st.background?.padding ?? 0) * k
  const stroke = (st.stroke?.width ?? 0) * k
  const sh = st.shadow
  const shadowExt = sh ? sh.blur * k + Math.max(Math.abs(sh.offsetX), Math.abs(sh.offsetY)) * k : 0
  const margin = Math.ceil(stroke + shadowExt + 4)
  const usesPop = clip.animationIn?.type === 'pop' || clip.animationOut?.type === 'pop'
  return {
    clip,
    font,
    k,
    lineH,
    lines,
    words: lines.flatMap((l) => l.words.map((w) => w.text)),
    totalChars: chars,
    boxW: Math.ceil(textW + pad * 2 + margin * 2),
    boxH: Math.ceil(lines.length * lineH + pad * 2 + margin * 2),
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
  if (st.background) {
    ctx.fillStyle = st.background.color
    roundRect(ctx, L.margin, L.margin, L.boxW - L.margin * 2, L.boxH - L.margin * 2, st.background.radius * k)
    ctx.fill()
  }
  const sh = st.shadow
  const visible = p.chars ?? L.totalChars
  // danh sách từ cần vẽ (cắt bớt nếu đang "đánh máy")
  const items: { text: string; x: number; y: number; index: number }[] = []
  L.lines.forEach((line, li) => {
    const y = L.margin + L.pad + li * L.lineH + L.lineH / 2
    const x0 = st.align === 'left' ? L.margin + L.pad : st.align === 'right' ? L.boxW - L.margin - L.pad - line.width : (L.boxW - line.width) / 2
    for (const w of line.words) {
      const shown = Math.max(0, Math.min(w.text.length, visible - (line.charStart + w.offset)))
      if (!shown) continue
      items.push({ text: w.text.slice(0, shown), x: x0 + ctx.measureText(line.text.slice(0, w.offset)).width, y, index: w.index })
    }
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
  for (const it of items) {
    const hi = st.highlight && p.activeWord !== undefined && it.index <= p.activeWord
    ctx.fillStyle = hi ? st.highlight!.color : st.color
    ctx.fillText(it.text, it.x, it.y)
  }
  ctx.restore()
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
const stateCache = new Map<string, RasterText>()

/** Xoá cache (khi phông vừa tải xong) */
export function clearTextCache(): void {
  layoutCache.clear()
  stateCache.clear()
}

function cachedLayout(clip: TextClip, W: number, H: number, ar: AspectRatio): { key: string; L: TextLayout } {
  const key = JSON.stringify([clip.text, clip.style, clip.transform, clip.formatOverrides, clip.animationIn?.type, clip.animationOut?.type, W, H, ar])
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
  const params = textNeedsSequence(clip) ? textFrameParams(clip, local, L.totalChars, L.words) : { scale: 1, alpha: 1 }
  const sk = `${key}#${textParamsKey(params)}#${clip.words ? JSON.stringify(clip.words) : ''}`
  let r = stateCache.get(sk)
  if (!r) {
    r = drawTextState(L, params)
    stateCache.set(sk, r)
    if (stateCache.size > 600) stateCache.delete(stateCache.keys().next().value as string)
  }
  return r
}

const toB64 = (c: HTMLCanvasElement): string => c.toDataURL('image/png').split(',')[1]

/** Dữ liệu chữ cho Export: ảnh tĩnh, hoặc chuỗi ảnh có thời lượng khi có pop/đánh máy/karaoke */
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
    const params = textFrameParams(clip, t + step / 2, L.totalChars, L.words)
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
