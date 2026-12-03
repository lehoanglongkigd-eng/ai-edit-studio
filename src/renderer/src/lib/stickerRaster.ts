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
      if (r.text) fitText(ctx, r.text, W / 2, H / 2, m * 0.62, m * 0.44, color)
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
    case 'seal': {
      // tem răng cưa + vòng chỉ trong
      shadow(ctx, m)
      starPath(ctx, W / 2, H / 2, 26, m / 2 - pad, (m / 2 - pad) * 0.9)
      ctx.fillStyle = fill
      ctx.fill()
      noShadow(ctx)
      if (stroke) {
        ctx.setLineDash([m * 0.025, m * 0.018])
        ctx.lineWidth = m * 0.018
        ctx.strokeStyle = stroke
        ctx.beginPath()
        ctx.arc(W / 2, H / 2, (m / 2 - pad) * 0.76, 0, Math.PI * 2)
        ctx.stroke()
        ctx.setLineDash([])
      }
      if (r.text) fitText(ctx, r.text, W / 2, H / 2, m * 0.56, m * 0.4, color)
      break
    }
    case 'stamp': {
      // con dấu: viền đôi + chữ cùng màu mực, nghiêng nhẹ, mực hơi loang
      ctx.save()
      ctx.translate(W / 2, H / 2)
      ctx.rotate(-0.12)
      const bw = W * 0.86
      const bh = H * 0.62
      ctx.strokeStyle = fill
      ctx.lineWidth = bh * 0.09
      roundRect(ctx, -bw / 2, -bh / 2, bw, bh, bh * 0.14)
      ctx.stroke()
      ctx.lineWidth = bh * 0.035
      roundRect(ctx, -bw / 2 + bh * 0.12, -bh / 2 + bh * 0.12, bw - bh * 0.24, bh - bh * 0.24, bh * 0.08)
      ctx.stroke()
      if (r.text) fitText(ctx, r.text, 0, 0, bw - bh * 0.5, bh * 0.5, fill)
      // vệt mực khuyết
      ctx.globalCompositeOperation = 'destination-out'
      ctx.fillStyle = '#000'
      for (let i = 0; i < 26; i++) {
        const x = Math.sin(i * 12.9898) * bw * 0.5
        const y = Math.sin(i * 78.233) * bh * 0.5
        ctx.globalAlpha = 0.35 + 0.4 * Math.abs(Math.sin(i * 3.1))
        ctx.beginPath()
        ctx.arc(x, y, bh * (0.02 + 0.03 * Math.abs(Math.sin(i * 7.7))), 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = 'source-over'
      ctx.restore()
      break
    }
    case 'banner': {
      // băng rôn: thân giữa + 2 đuôi gấp phía sau (màu tối hơn)
      const h = (H - 2 * pad) * 0.72
      const top = (H - h) / 2 - h * 0.08
      const tail = h * 0.75
      const back = stroke ?? '#00000088'
      ctx.fillStyle = back
      for (const dir of [-1, 1]) {
        const x0 = dir < 0 ? pad : W - pad
        const xi = dir < 0 ? pad + tail : W - pad - tail
        ctx.beginPath()
        ctx.moveTo(xi, top + h * 0.3)
        ctx.lineTo(x0, top + h * 0.3)
        ctx.lineTo(x0 - dir * tail * 0.35, top + h * 0.8) // khía chữ V hướng vào trong
        ctx.lineTo(x0, top + h * 1.3)
        ctx.lineTo(xi, top + h * 1.3)
        ctx.closePath()
        ctx.fill()
      }
      shadow(ctx, m * 2)
      ctx.fillStyle = fill
      ctx.fillRect(pad + tail * 0.55, top, W - 2 * pad - tail * 1.1, h)
      noShadow(ctx)
      if (r.text) fitText(ctx, r.text, W / 2, top + h / 2, W - 2 * pad - tail * 1.5, h * 0.62, color)
      break
    }
    case 'box': {
      shadow(ctx, m * 2)
      roundRect(ctx, pad, pad, W - 2 * pad, H - 2 * pad, m * 0.08)
      ctx.fillStyle = fill
      ctx.fill()
      noShadow(ctx)
      if (stroke) {
        ctx.lineWidth = m * 0.035
        ctx.strokeStyle = stroke
        roundRect(ctx, pad + m * 0.05, pad + m * 0.05, W - 2 * pad - m * 0.1, H - 2 * pad - m * 0.1, m * 0.05)
        ctx.stroke()
      }
      if (r.text) fitText(ctx, r.text, W / 2, H / 2, W - 2 * pad - m * 0.3, H - 2 * pad - m * 0.34, color)
      break
    }
    case 'bolt': {
      const pts: [number, number][] = [
        [0.58, 0.02],
        [0.18, 0.56],
        [0.46, 0.56],
        [0.36, 0.98],
        [0.84, 0.4],
        [0.55, 0.4],
        [0.7, 0.02],
      ]
      shadow(ctx, m)
      ctx.beginPath()
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x * W, y * H) : ctx.moveTo(x * W, y * H)))
      ctx.closePath()
      ctx.fillStyle = fill
      ctx.fill()
      noShadow(ctx)
      if (stroke) {
        ctx.lineWidth = m * 0.04
        ctx.strokeStyle = stroke
        ctx.stroke()
      }
      break
    }
    case 'crown': {
      const x0 = pad
      const x1 = W - pad
      const yb = H - pad - H * 0.06
      const yt = pad + H * 0.12
      const ym = H * 0.5
      shadow(ctx, m)
      ctx.beginPath()
      ctx.moveTo(x0, yt + H * 0.08)
      ctx.lineTo(x0 + (x1 - x0) * 0.27, ym)
      ctx.lineTo(W / 2, yt)
      ctx.lineTo(x1 - (x1 - x0) * 0.27, ym)
      ctx.lineTo(x1, yt + H * 0.08)
      ctx.lineTo(x1 - (x1 - x0) * 0.06, yb)
      ctx.lineTo(x0 + (x1 - x0) * 0.06, yb)
      ctx.closePath()
      ctx.fillStyle = fill
      ctx.fill()
      noShadow(ctx)
      if (stroke) {
        ctx.lineWidth = m * 0.035
        ctx.strokeStyle = stroke
        ctx.stroke()
      }
      ctx.fillStyle = stroke ?? '#fff'
      for (const [x, y] of [
        [x0, yt + H * 0.08],
        [W / 2, yt],
        [x1, yt + H * 0.08],
      ] as const) {
        ctx.beginPath()
        ctx.arc(x, y, m * 0.06, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.fillRect(x0 + (x1 - x0) * 0.1, yb - H * 0.16, (x1 - x0) * 0.8, H * 0.05)
      break
    }
    case 'brackets': {
      // khung ngắm 4 góc
      const L = m * 0.28
      ctx.strokeStyle = fill
      ctx.lineCap = 'round'
      ctx.lineWidth = m * 0.06
      ctx.shadowColor = 'rgba(0,0,0,0.45)'
      ctx.shadowBlur = m * 0.03
      const c = [
        [pad, pad, 1, 1],
        [W - pad, pad, -1, 1],
        [pad, H - pad, 1, -1],
        [W - pad, H - pad, -1, -1],
      ] as const
      for (const [x, y, dx, dy] of c) {
        ctx.beginPath()
        ctx.moveTo(x, y + dy * L)
        ctx.lineTo(x, y)
        ctx.lineTo(x + dx * L, y)
        ctx.stroke()
      }
      noShadow(ctx)
      break
    }
    case 'curve-arrow': {
      // mũi tên cong vẽ tay (180° = lật ngang, vẫn cong lên)
      ctx.save()
      if (Math.abs((r.angle ?? 0) % 360) === 180) {
        ctx.translate(W, 0)
        ctx.scale(-1, 1)
      }
      const x0 = pad + W * 0.04
      const y0 = H * 0.78
      const x1 = W - pad - m * 0.12
      const y1 = H * 0.36
      const draw = (col: string, lw: number): void => {
        ctx.strokeStyle = col
        ctx.lineWidth = lw
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        ctx.beginPath()
        ctx.moveTo(x0, y0)
        ctx.quadraticCurveTo(W * 0.42, H * 0.08, x1, y1)
        ctx.stroke()
        // đầu mũi tên theo hướng tiếp tuyến cuối
        const a = Math.atan2(y1 - H * 0.08, x1 - W * 0.42)
        const hl = m * 0.22
        ctx.beginPath()
        ctx.moveTo(x1 - hl * Math.cos(a - 0.5), y1 - hl * Math.sin(a - 0.5))
        ctx.lineTo(x1, y1)
        ctx.lineTo(x1 - hl * Math.cos(a + 0.5), y1 - hl * Math.sin(a + 0.5))
        ctx.stroke()
      }
      if (stroke) draw(stroke, m * 0.13)
      draw(fill, m * 0.075)
      ctx.restore()
      break
    }
    case 'cursor': {
      // con trỏ chuột + tia bấm
      const s = m / 2 - pad
      const ox = W / 2 - s * 0.35
      const oy = H / 2 - s * 0.45
      ctx.strokeStyle = fill
      ctx.lineCap = 'round'
      ctx.lineWidth = m * 0.035
      for (const a of [-2.2, -1.57, -0.95, 2.7]) {
        ctx.beginPath()
        ctx.moveTo(ox + Math.cos(a) * s * 0.22, oy + Math.sin(a) * s * 0.22)
        ctx.lineTo(ox + Math.cos(a) * s * 0.42, oy + Math.sin(a) * s * 0.42)
        ctx.stroke()
      }
      const P: [number, number][] = [
        [0, 0],
        [0, 1.25],
        [0.3, 0.98],
        [0.52, 1.42],
        [0.72, 1.32],
        [0.5, 0.88],
        [0.9, 0.86],
      ]
      shadow(ctx, m)
      ctx.beginPath()
      P.forEach(([x, y], i) => (i ? ctx.lineTo(ox + x * s, oy + y * s) : ctx.moveTo(ox + x * s, oy + y * s)))
      ctx.closePath()
      ctx.fillStyle = fill
      ctx.fill()
      noShadow(ctx)
      ctx.lineWidth = m * 0.035
      ctx.strokeStyle = stroke ?? '#000'
      ctx.lineJoin = 'round'
      ctx.stroke()
      break
    }
    case 'bell': {
      const s = m / 2 - pad
      const cx = W / 2
      const cy = H / 2 - s * 0.05
      shadow(ctx, m)
      ctx.beginPath()
      ctx.moveTo(cx - s * 0.75, cy + s * 0.5)
      ctx.quadraticCurveTo(cx - s * 0.55, cy + s * 0.35, cx - s * 0.55, cy - s * 0.05)
      ctx.bezierCurveTo(cx - s * 0.55, cy - s * 0.75, cx + s * 0.55, cy - s * 0.75, cx + s * 0.55, cy - s * 0.05)
      ctx.quadraticCurveTo(cx + s * 0.55, cy + s * 0.35, cx + s * 0.75, cy + s * 0.5)
      ctx.closePath()
      ctx.fillStyle = fill
      ctx.fill()
      noShadow(ctx)
      ctx.lineJoin = 'round'
      ctx.lineWidth = m * 0.035
      ctx.strokeStyle = stroke ?? '#000'
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(cx, cy + s * 0.66, s * 0.16, 0, Math.PI * 2)
      ctx.fillStyle = fill
      ctx.fill()
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(cx, cy - s * 0.66, s * 0.09, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      // vạch rung
      ctx.lineCap = 'round'
      for (const dir of [-1, 1]) {
        ctx.beginPath()
        ctx.arc(cx, cy, s * 0.82, dir < 0 ? Math.PI * 1.05 : -Math.PI * 0.25, dir < 0 ? Math.PI * 1.25 : -Math.PI * 0.05)
        ctx.stroke()
      }
      break
    }
    case 'confetti': {
      const cols = [fill, color, stroke ?? '#22C55E', '#22C55E', '#F472B6', '#38BDF8']
      // băm giả ngẫu nhiên (tất định) → rải đều, không thành đường cong
      const rnd = (i: number, k: number): number => {
        const v = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453
        return v - Math.floor(v)
      }
      for (let i = 0; i < 34; i++) {
        const x = (0.08 + 0.84 * rnd(i, 1)) * W
        const y = (0.08 + 0.84 * rnd(i, 2)) * H
        const sz = m * (0.03 + 0.04 * rnd(i, 3))
        ctx.save()
        ctx.translate(x, y)
        ctx.rotate(rnd(i, 4) * Math.PI * 2)
        ctx.fillStyle = cols[i % cols.length]
        if (i % 3 === 0) {
          ctx.beginPath()
          ctx.arc(0, 0, sz * 0.6, 0, Math.PI * 2)
          ctx.fill()
        } else ctx.fillRect(-sz, -sz * 0.4, sz * 2, sz * 0.8)
        ctx.restore()
      }
      break
    }
    case 'cloud': {
      // bong bóng suy nghĩ: mây + 2 chấm nhỏ
      const bw = W - 2 * pad
      const bh = (H - 2 * pad) * 0.78
      const cx = W / 2
      const cy = pad + bh / 2
      const blobs: [number, number, number][] = [
        [-0.3, 0.08, 0.3],
        [-0.08, -0.16, 0.34],
        [0.2, -0.08, 0.32],
        [0.32, 0.14, 0.26],
        [0.04, 0.2, 0.3],
        [-0.36, -0.08, 0.2],
      ]
      const path = (): void => {
        ctx.beginPath()
        for (const [x, y, rr] of blobs) {
          ctx.moveTo(cx + x * bw + rr * bh, cy + y * bh)
          ctx.arc(cx + x * bw, cy + y * bh, rr * bh, 0, Math.PI * 2)
        }
        ctx.moveTo(W * 0.28 + bh * 0.08, pad + bh + bh * 0.08)
        ctx.arc(W * 0.28, pad + bh + bh * 0.08, bh * 0.08, 0, Math.PI * 2)
        ctx.moveTo(W * 0.2 + bh * 0.05, H - pad - bh * 0.05)
        ctx.arc(W * 0.2, H - pad - bh * 0.05, bh * 0.05, 0, Math.PI * 2)
      }
      if (stroke) {
        path()
        ctx.lineWidth = m * 0.05
        ctx.strokeStyle = stroke
        ctx.stroke()
      }
      shadow(ctx, m)
      path()
      ctx.fillStyle = fill
      ctx.fill()
      noShadow(ctx)
      if (r.text) fitText(ctx, r.text, cx, cy + bh * 0.02, bw * 0.62, bh * 0.5, color)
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
