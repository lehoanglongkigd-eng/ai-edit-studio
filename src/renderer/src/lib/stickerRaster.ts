/**
 * Vẽ sticker từ công thức (@shared/stickers) lên canvas — dùng cho ảnh thu nhỏ trong thư viện và ảnh PNG
 * độ phân giải cao khi chèn vào timeline (xuất video đọc PNG này như ảnh thường).
 */
import { fontCssById } from '@shared/fonts'
import { stickerSize, type StickerRecipe } from '@shared/stickers'
import { canvasFont, loadFonts } from './fonts'

const FONT = { fontFamily: fontCssById('montserrat'), fontWeight: 900, italic: false }

/** Nạp phông dùng cho chữ trên sticker (gọi trước khi vẽ) */
export const ensureStickerFonts = (): Promise<void> => loadFonts([FONT])

function starPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, spikes: number, rOut: number, rIn: number, rot = -Math.PI / 2): void {
  ctx.beginPath()
  for (let i = 0; i < spikes * 2; i++) {
    const r = i % 2 === 0 ? rOut : rIn
    const a = rot + (i * Math.PI) / spikes
    const x = cx + Math.cos(a) * r
    const y = cy + Math.sin(a) * r
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.closePath()
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
}

/** Chữ vừa khung (tự giảm cỡ), nhiều dòng */
function fitText(ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, maxW: number, maxH: number, color: string, stroke?: string): void {
  const lines = text.split('\n')
  let px = maxH / lines.length / 1.05
  ctx.font = canvasFont(FONT, px)
  const widest = (): number => Math.max(...lines.map((l) => ctx.measureText(l).width))
  while (px > 8 && widest() > maxW) {
    px *= 0.92
    ctx.font = canvasFont(FONT, px)
  }
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const lh = px * 1.05
  const y0 = cy - ((lines.length - 1) * lh) / 2
  lines.forEach((l, i) => {
    if (stroke) {
      ctx.lineJoin = 'round'
      ctx.lineWidth = px * 0.14
      ctx.strokeStyle = stroke
      ctx.strokeText(l, cx, y0 + i * lh + px * 0.04)
    }
    ctx.fillStyle = color
    ctx.fillText(l, cx, y0 + i * lh + px * 0.04)
  })
}

const shadow = (ctx: CanvasRenderingContext2D, s: number): void => {
  ctx.shadowColor = 'rgba(0,0,0,0.35)'
  ctx.shadowBlur = s * 0.03
  ctx.shadowOffsetY = s * 0.015
}
const noShadow = (ctx: CanvasRenderingContext2D): void => {
  ctx.shadowColor = 'transparent'
  ctx.shadowBlur = 0
  ctx.shadowOffsetY = 0
}

/** Vẽ sticker; `size` = cạnh dài (pixel). Nền trong suốt. */
export function drawSticker(r: StickerRecipe, size = 512): HTMLCanvasElement {
  const { width: W, height: H } = stickerSize(r, size)
  const cv = document.createElement('canvas')
  cv.width = W
  cv.height = H
  const ctx = cv.getContext('2d')!
  const m = Math.min(W, H)
  const fill = r.fill ?? '#E11D2E'
  const color = r.color ?? '#FFFFFF'
  const stroke = r.stroke
  const pad = m * 0.06
  ctx.lineJoin = 'round'
  switch (r.shape) {
    case 'burst': {
      shadow(ctx, m)
      starPath(ctx, W / 2, H / 2, 14, m / 2 - pad, m * 0.36)
      ctx.fillStyle = fill
      ctx.fill()
      noShadow(ctx)
      if (stroke) {
        ctx.lineWidth = m * 0.035
        ctx.strokeStyle = stroke
        ctx.stroke()
      }
      if (r.text) fitText(ctx, r.text, W / 2, H / 2, m * 0.58, m * 0.36, color)
      break
    }
    case 'badge': {
      shadow(ctx, m)
      ctx.beginPath()
      ctx.arc(W / 2, H / 2, m / 2 - pad, 0, Math.PI * 2)
      ctx.fillStyle = fill
      ctx.fill()
      noShadow(ctx)
      if (stroke) {
        ctx.lineWidth = m * 0.03
        ctx.strokeStyle = stroke
        ctx.beginPath()
        ctx.arc(W / 2, H / 2, m / 2 - pad - m * 0.05, 0, Math.PI * 2)
        ctx.stroke()
      }
      if (r.text) fitText(ctx, r.text, W / 2, H / 2, m * 0.62, m * 0.36, color)
      break
    }
    case 'pill': {
      shadow(ctx, m * 2)
      roundRect(ctx, pad, pad, W - 2 * pad, H - 2 * pad, (H - 2 * pad) / 2)
      ctx.fillStyle = fill
      ctx.fill()
      noShadow(ctx)
      if (stroke) {
        ctx.lineWidth = H * 0.07
        ctx.strokeStyle = stroke
        ctx.stroke()
      }
      if (r.text) fitText(ctx, r.text, W / 2, H / 2, W - H * 0.9, H * 0.5, color)
      break
    }
    case 'ribbon': {
      const h = H - 2 * pad
      const notch = h * 0.35
      shadow(ctx, m * 2)
      ctx.beginPath()
      ctx.moveTo(pad, pad)
      ctx.lineTo(W - pad, pad)
      ctx.lineTo(W - pad - notch, H / 2)
      ctx.lineTo(W - pad, H - pad)
      ctx.lineTo(pad, H - pad)
      ctx.lineTo(pad + notch, H / 2)
      ctx.closePath()
      ctx.fillStyle = fill
      ctx.fill()
      noShadow(ctx)
      if (stroke) {
        ctx.lineWidth = H * 0.05
        ctx.strokeStyle = stroke
        ctx.stroke()
      }
      if (r.text) fitText(ctx, r.text, W / 2, H / 2, W - 2 * pad - 2.4 * notch, h * 0.55, color)
      break
    }
    case 'tag': {
      const h = H - 2 * pad
      const tip = h * 0.45
      shadow(ctx, m * 2)
      ctx.beginPath()
      ctx.moveTo(pad + tip, pad)
      ctx.lineTo(W - pad, pad)
      ctx.lineTo(W - pad, H - pad)
      ctx.lineTo(pad + tip, H - pad)
      ctx.lineTo(pad, H / 2)
      ctx.closePath()
      ctx.fillStyle = fill
      ctx.fill()
      noShadow(ctx)
      if (stroke) {
        ctx.lineWidth = H * 0.05
        ctx.strokeStyle = stroke
        ctx.stroke()
      }
      // lỗ treo thẻ
      ctx.globalCompositeOperation = 'destination-out'
      ctx.beginPath()
      ctx.arc(pad + tip * 0.75, H / 2, h * 0.09, 0, Math.PI * 2)
      ctx.fill()
      ctx.globalCompositeOperation = 'source-over'
      if (r.text) fitText(ctx, r.text, (pad + tip + W - pad) / 2 + tip * 0.1, H / 2, W - 2 * pad - tip * 1.6, h * 0.55, color)
      break
    }
    case 'bubble': {
      const bw = W - 2 * pad
      const bh = (H - 2 * pad) * 0.78
      shadow(ctx, m)
      roundRect(ctx, pad, pad, bw, bh, bh * 0.35)
      ctx.moveTo(W * 0.3, pad + bh - 2)
      ctx.lineTo(W * 0.22, H - pad)
      ctx.lineTo(W * 0.46, pad + bh - 2)
      ctx.fillStyle = fill
      ctx.fill()
      noShadow(ctx)
      if (stroke) {
        ctx.lineWidth = m * 0.03
        ctx.strokeStyle = stroke
        ctx.stroke()
      }
      if (r.text) fitText(ctx, r.text, W / 2, pad + bh / 2, bw * 0.8, bh * 0.55, color)
      break
    }
    case 'arrow': {
      // vẽ mũi tên sang phải trong khung xoay theo góc
      ctx.save()
      ctx.translate(W / 2, H / 2)
      ctx.rotate(((r.angle ?? 0) * Math.PI) / 180)
      const len = Math.abs(Math.cos(((r.angle ?? 0) * Math.PI) / 180)) > 0.5 ? Math.max(W, H) : Math.max(W, H)
      const L = len / 2 - pad
      const t = m * 0.16
      shadow(ctx, m)
      ctx.beginPath()
      ctx.moveTo(-L, -t / 2)
      ctx.lineTo(L - t * 1.6, -t / 2)
      ctx.lineTo(L - t * 1.6, -t * 1.3)
      ctx.lineTo(L, 0)
      ctx.lineTo(L - t * 1.6, t * 1.3)
      ctx.lineTo(L - t * 1.6, t / 2)
      ctx.lineTo(-L, t / 2)
      ctx.closePath()
      ctx.fillStyle = fill
      ctx.fill()
      noShadow(ctx)
      if (stroke) {
        ctx.lineWidth = m * 0.03
        ctx.strokeStyle = stroke
        ctx.stroke()
      }
      ctx.restore()
      break
    }
    case 'ring': {
      // vòng khoanh tay (2 nét lệch nhau cho giống vẽ tay)
      ctx.strokeStyle = fill
      ctx.lineCap = 'round'
      ctx.lineWidth = m * 0.06
      ctx.beginPath()
      ctx.ellipse(W / 2, H / 2, W / 2 - pad * 1.5, H / 2 - pad * 2, -0.08, 0.15, Math.PI * 2 + 0.05)
      ctx.stroke()
      ctx.lineWidth = m * 0.03
      ctx.beginPath()
      ctx.ellipse(W / 2 + m * 0.01, H / 2 - m * 0.01, W / 2 - pad * 1.2, H / 2 - pad * 1.7, -0.12, 0.3, Math.PI * 1.7)
      ctx.stroke()
      break
    }
    case 'underline': {
      ctx.strokeStyle = fill
      ctx.lineCap = 'round'
      ctx.lineWidth = H * 0.22
      ctx.beginPath()
      ctx.moveTo(pad + H * 0.15, H * 0.55)
      ctx.quadraticCurveTo(W / 2, H * 0.35, W - pad - H * 0.15, H * 0.5)
      ctx.stroke()
      break
    }
    case 'check':
    case 'cross': {
      shadow(ctx, m)
      ctx.beginPath()
      ctx.arc(W / 2, H / 2, m / 2 - pad, 0, Math.PI * 2)
      ctx.fillStyle = fill
      ctx.fill()
      noShadow(ctx)
      ctx.strokeStyle = stroke ?? '#fff'
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.lineWidth = m * 0.11
      ctx.beginPath()
      if (r.shape === 'check') {
        ctx.moveTo(W / 2 - m * 0.2, H / 2)
        ctx.lineTo(W / 2 - m * 0.05, H / 2 + m * 0.15)
        ctx.lineTo(W / 2 + m * 0.22, H / 2 - m * 0.15)
      } else {
        const d = m * 0.17
        ctx.moveTo(W / 2 - d, H / 2 - d)
        ctx.lineTo(W / 2 + d, H / 2 + d)
        ctx.moveTo(W / 2 + d, H / 2 - d)
        ctx.lineTo(W / 2 - d, H / 2 + d)
      }
      ctx.stroke()
      break
    }
    case 'sparkle': {
      ctx.fillStyle = fill
      const one = (x: number, y: number, s: number): void => {
        starPath(ctx, x, y, 4, s, s * 0.22)
        ctx.fill()
      }
      ctx.shadowColor = fill
      ctx.shadowBlur = m * 0.06
      one(W * 0.45, H * 0.45, m * 0.32)
      one(W * 0.78, H * 0.24, m * 0.13)
      one(W * 0.74, H * 0.76, m * 0.1)
      noShadow(ctx)
      break
    }
    case 'star': {
      shadow(ctx, m)
      starPath(ctx, W / 2, H / 2 + m * 0.03, 5, m / 2 - pad, m * 0.2)
      ctx.fillStyle = fill
      ctx.fill()
      noShadow(ctx)
      if (stroke) {
        ctx.lineWidth = m * 0.03
        ctx.strokeStyle = stroke
        ctx.stroke()
      }
      break
    }
    case 'heart': {
      const s = m / 2 - pad
      shadow(ctx, m)
      ctx.beginPath()
      ctx.moveTo(W / 2, H / 2 + s * 0.85)
      ctx.bezierCurveTo(W / 2 - s * 1.4, H / 2 - s * 0.1, W / 2 - s * 0.6, H / 2 - s * 1.1, W / 2, H / 2 - s * 0.45)
      ctx.bezierCurveTo(W / 2 + s * 0.6, H / 2 - s * 1.1, W / 2 + s * 1.4, H / 2 - s * 0.1, W / 2, H / 2 + s * 0.85)
      ctx.fillStyle = fill
      ctx.fill()
      noShadow(ctx)
      if (stroke) {
        ctx.lineWidth = m * 0.03
        ctx.strokeStyle = stroke
        ctx.stroke()
      }
      break
    }
    case 'emoji': {
      const px = m * 0.8
      ctx.font = `${px}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(r.text ?? '🙂', W / 2, H / 2 + px * 0.06)
      break
    }
  }
  return cv
}

/** Ảnh thu nhỏ (data URL) cho thư viện — có bộ nhớ đệm */
const thumbs = new Map<string, string>()
export function stickerThumb(r: StickerRecipe, key: string): string {
  let u = thumbs.get(key)
  if (!u) {
    u = drawSticker(r, 160).toDataURL('image/png')
    thumbs.set(key, u)
  }
  return u
}
