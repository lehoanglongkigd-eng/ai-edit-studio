/** Ô xem trước chuyển cảnh: vẽ hình A → B bằng đúng công thức của Preview/Export; rê chuột để chạy thử */
import { useEffect, useRef, useState } from 'react'
import type { TransitionType, VisualClip } from '@shared/schema/project'
import { needsUnderlay, pushOutOffset, spanStateAt, type VisualSpan } from '@shared/timeline/render-model'
import { GLITCH_SHIFT, maskPath, motionOf } from '@shared/timeline/transitions'

const TW = 96
const TH = 54
const DUR = 900_000 // µs

function paintCard(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, from: string, to: string, text: string): void {
  const grd = g.createLinearGradient(x, y, x + w, y + h)
  grd.addColorStop(0, from)
  grd.addColorStop(1, to)
  g.fillStyle = grd
  g.fillRect(x, y, w, h)
  g.fillStyle = 'rgba(255,255,255,0.9)'
  g.font = `700 ${Math.round(h * 0.42)}px Inter, sans-serif`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(text, x + w / 2, y + h / 2 + 1)
}

function draw(g: CanvasRenderingContext2D, type: TransitionType, p: number): void {
  g.setTransform(1, 0, 0, 1, 0, 0)
  g.globalAlpha = 1
  g.filter = 'none'
  g.fillStyle = '#000'
  g.fillRect(0, 0, TW, TH)
  const clip = {
    id: 'thumb',
    type: 'image',
    assetId: 'b',
    start: 0,
    duration: DUR * 2,
    enabled: true,
    fit: 'cover',
    transform: { x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1 },
  } as unknown as VisualClip
  const span = { clip, track: undefined, trackIndex: 0, showStart: 0, showEnd: DUR * 2, inType: type, inDur: DUR, outFade: 0 } as unknown as VisualSpan
  const t = Math.min(DUR - 1, p * DUR)
  const underlay = needsUnderlay(type)
  if (underlay || p <= 0) {
    // đẩy: hình A bị đẩy ra theo hướng ngược
    const push = motionOf(type).push
    const [ax, ay] = push ? pushOutOffset(-push[0], -push[1], p, TW, TH) : [0, 0]
    paintCard(g, ax, ay, TW, TH, '#0f766e', '#134e4a', 'A')
  }
  if (type === 'dip' && p < 0.5) {
    g.globalAlpha = 1 - p * 2
    paintCard(g, 0, 0, TW, TH, '#0f766e', '#134e4a', 'A')
    return
  }
  const st = spanStateAt(type === 'dip' ? { ...span, inDur: DUR / 2 } : span, type === 'dip' ? t - DUR / 2 : t, TW, TH, '16:9')
  if (!st) return
  g.save()
  g.globalAlpha = st.alpha
  if (st.blur > 0) g.filter = `blur(${((st.blur * TH) / 1080).toFixed(1)}px)`
  g.translate(TW / 2 + st.offsetX, TH / 2 + st.offsetY)
  if (st.mask) {
    g.beginPath()
    maskPath(g, st.mask.kind, st.mask.p, TW, TH)
    g.clip()
  }
  g.rotate((st.rotationAdd * Math.PI) / 180)
  g.scale(st.scaleMul, st.scaleMul)
  paintCard(g, -TW / 2, -TH / 2, TW, TH, '#f97316', '#be185d', 'B')
  if (st.glitch > 0) {
    g.globalCompositeOperation = 'lighter'
    g.globalAlpha = 0.5 * st.glitch
    const dx = GLITCH_SHIFT * TW * st.glitch * 3
    g.fillStyle = '#ff0040'
    g.fillRect(-TW / 2 - dx, -TH / 2, TW, TH * 0.5)
    g.fillStyle = '#00a0ff'
    g.fillRect(-TW / 2 + dx, 0, TW, TH * 0.5)
    g.globalCompositeOperation = 'source-over'
  }
  if (st.flash > 0) {
    g.globalAlpha = st.flash
    g.fillStyle = st.flashColor ?? '#fff'
    g.fillRect(-TW / 2, -TH / 2, TW, TH)
  }
  g.restore()
}

export function TransitionThumb({ type }: { type: TransitionType }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [hover, setHover] = useState(false)
  useEffect(() => {
    const g = ref.current?.getContext('2d')
    if (!g) return
    if (!hover) {
      draw(g, type, 0.45)
      return
    }
    let raf = 0
    const t0 = performance.now()
    const loop = (): void => {
      // chạy 0 → 1 rồi dừng một nhịp ở hình B
      const ph = ((performance.now() - t0) % 1500) / 1100
      draw(g, type, Math.min(1, ph))
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [hover, type])
  return (
    <canvas
      ref={ref}
      width={TW}
      height={TH}
      className="transition-thumb"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    />
  )
}
