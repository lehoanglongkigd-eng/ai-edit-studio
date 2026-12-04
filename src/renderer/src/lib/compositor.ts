/**
 * COMPOSITOR PREVIEW — vẽ khung hình tại thời điểm t lên canvas, đồng bộ <video>/<audio>.
 * Dùng chung công thức với Export (render-model, aspect) nên preview ≈ video xuất.
 */
import { kenBurnsAt, placeRect } from '@shared/aspect'
import type { Asset, AudioFxType, EffectClip, Project, Track } from '@shared/schema/project'
import { clipEnd } from '@shared/timeline/ops'
import { spanStateAt, textStateAt, visualSpans, volumeAt, type VisualSpan } from '@shared/timeline/render-model'
import { rasterizeAt } from './textRaster'
import { GLITCH_SHIFT, maskPath } from '@shared/timeline/transitions'
import { bwContrast, colorMatrix, glowOpacity, glowSigma1080, grainAlpha, letterboxBar, rgbSplitPx, shakeAt, shakeZoom } from '@shared/timeline/effects'
import { colorFilter, grainTile, matrixFilter, rgbSplitFilter } from './svgFx'
import { vignetteAngle } from '@shared/color'
import { isNeutralHsl } from '@shared/hsl'
import { hslPass } from './lutGL'

type Resolve = (a: Asset) => string

/** ảnh không được vẽ quá 30 giây → nhả khỏi bộ nhớ (vẽ lại thì tải lại) */
const IMAGE_IDLE_MS = 30_000

/** dừng + tháo nguồn để trình duyệt nhả bộ giải mã & bộ đệm ngay (không chờ dọn rác) */
function release(el: HTMLMediaElement): void {
  el.pause()
  el.removeAttribute('src')
  el.load()
}

/** video không giải mã được (HEVC / ProRes trên máy thiếu codec…) → ghi nhật ký, preview chờ bản proxy */
const reported = new Set<string>()
function mediaError(el: HTMLMediaElement): void {
  const src = el.dataset.src ?? el.currentSrc
  if (!src || reported.has(src) || !el.getAttribute('src')) return
  reported.add(src)
  console.warn(`[preview] không phát được ${decodeURIComponent(src.split('/').pop() ?? src)}: mã lỗi ${el.error?.code ?? '?'} ${el.error?.message ?? ''}`)
}
/** URL file âm thanh đã áp hiệu ứng (null = chưa sẵn sàng → phát tiếng gốc) */
type FxResolve = (a: Asset, fx: AudioFxType) => string | null

export class MediaPool {
  private videos = new Map<string, HTMLVideoElement>()
  private audios = new Map<string, HTMLAudioElement>()
  private images = new Map<string, HTMLImageElement>()
  onLoaded: () => void = () => undefined

  video(key: string, src: string): HTMLVideoElement {
    let v = this.videos.get(key)
    if (!v || v.dataset.src !== src) {
      // đổi nguồn (VD proxy vừa xong) → nhả hẳn phần tử cũ (bộ giải mã phần cứng trên Windows có hạn), không chỉ tạm dừng
      if (v) release(v)
      v = document.createElement('video')
      v.crossOrigin = 'anonymous'
      v.preload = 'auto'
      v.playsInline = true
      v.dataset.src = src
      v.src = src
      v.addEventListener('loadeddata', () => this.onLoaded())
      v.addEventListener('seeked', () => this.onLoaded())
      v.addEventListener('error', () => mediaError(v!))
      this.videos.set(key, v)
    }
    return v
  }

  audio(key: string, src: string): HTMLAudioElement {
    let a = this.audios.get(key)
    if (!a || a.dataset.src !== src) {
      if (a) release(a)
      a = document.createElement('audio')
      a.crossOrigin = 'anonymous'
      a.preload = 'auto'
      a.dataset.src = src
      a.src = src
      this.audios.set(key, a)
    }
    return a
  }

  image(src: string): HTMLImageElement {
    let img = this.images.get(src)
    if (!img) {
      img = new Image()
      img.crossOrigin = 'anonymous'
      img.decoding = 'async'
      img.onload = () => this.onLoaded()
      img.src = src
      this.images.set(src, img)
    }
    this.imageUsed.set(src, performance.now())
    return img
  }

  /** lần cuối mỗi ảnh được vẽ — ảnh lâu không dùng thì bỏ (ảnh 12 MP giải mã ~48 MB RAM) */
  private imageUsed = new Map<string, number>()

  /** Dừng & giải phóng các phần tử không còn dùng */
  prune(keep: Set<string>): void {
    for (const [k, v] of this.videos) if (!keep.has(k)) {
      release(v)
      this.videos.delete(k)
    }
    for (const [k, a] of this.audios) if (!keep.has(k)) {
      release(a)
      this.audios.delete(k)
    }
    const now = performance.now()
    for (const [src, img] of this.images)
      if (now - (this.imageUsed.get(src) ?? 0) > IMAGE_IDLE_MS) {
        img.onload = null
        img.removeAttribute('src')
        this.images.delete(src)
        this.imageUsed.delete(src)
      }
  }

  pauseAll(): void {
    this.videos.forEach((v) => v.pause())
    this.audios.forEach((a) => a.pause())
  }
}

const LOOKAHEAD_US = 2_000_000

/** Đồng bộ thời gian/âm lượng của media với đầu phát */
export function syncMedia(p: Project, t: number, playing: boolean, pool: MediaPool, resolve: Resolve, spans: VisualSpan[], fxResolve?: FxResolve): void {
  const keep = new Set<string>()
  const assets = new Map(p.assets.map((a) => [a.id, a]))
  for (const s of spans) {
    if (s.clip.type !== 'video') continue
    const c = s.clip
    const asset = assets.get(c.assetId)
    if (!asset) continue
    const near = t >= s.showStart - LOOKAHEAD_US && t < s.showEnd
    if (!near) continue
    keep.add(c.id)
    const v = pool.video(c.id, resolve(asset))
    const active = t >= s.showStart
    const target = (c.sourceIn + (Math.max(t, s.showStart) - c.start) * c.speed) / 1e6
    const muted = c.muted || s.track.muted || t >= clipEnd(c)
    const volume = Math.max(0, Math.min(1, volumeAt(c, Math.max(0, t - c.start)) * s.track.volume))
    // có hiệu ứng âm thanh: tắt tiếng video, phát file đã xử lý song song
    const fxSrc = c.audioFx && c.audioFx !== 'none' && asset.meta.hasAudio && fxResolve ? fxResolve(asset, c.audioFx) : null
    v.muted = fxSrc ? true : muted
    v.volume = volume
    v.playbackRate = c.speed
    syncElement(v, target, playing && active)
    if (fxSrc) {
      const key = `${c.id}#fx`
      keep.add(key)
      const a = pool.audio(key, fxSrc)
      a.muted = muted
      a.volume = volume
      a.playbackRate = c.speed
      syncElement(a, target, playing && active)
    }
  }
  for (const track of p.tracks) {
    if (track.type !== 'audio') continue
    for (const c of track.clips) {
      if (c.type !== 'audio' || !c.enabled) continue
      const near = t >= c.start - LOOKAHEAD_US && t < clipEnd(c)
      if (!near) continue
      const asset = assets.get(c.assetId)
      if (!asset) continue
      keep.add(c.id)
      const fxSrc = c.audioFx && c.audioFx !== 'none' && fxResolve ? fxResolve(asset, c.audioFx) : null
      const a = pool.audio(c.id, fxSrc ?? resolve(asset))
      const active = t >= c.start
      const local = Math.max(0, t - c.start)
      const target = (c.sourceIn + local * c.speed) / 1e6
      let vol = volumeAt(c, local) * track.volume
      if (c.fadeIn > 0 && local < c.fadeIn) vol *= local / c.fadeIn
      const remain = clipEnd(c) - t
      if (c.fadeOut > 0 && remain < c.fadeOut) vol *= Math.max(0, remain / c.fadeOut)
      a.muted = c.muted || track.muted
      a.volume = Math.max(0, Math.min(1, vol))
      a.playbackRate = c.speed
      syncElement(a, target, playing && active)
    }
  }
  pool.prune(keep)
}

function syncElement(el: HTMLMediaElement, target: number, shouldPlay: boolean): void {
  if (!Number.isFinite(target)) return
  // đích quá cuối file (đuôi chuyển cảnh đẩy / trượt) → trình duyệt kẹp về cuối, lệch mãi > 0,04 s → tua lặp vô hạn; kẹp trước
  if (Number.isFinite(el.duration) && el.duration > 0) target = Math.min(target, Math.max(0, el.duration - 0.01))
  if (shouldPlay) {
    if (el.paused) {
      if (Math.abs(el.currentTime - target) > 0.05) el.currentTime = target
      void el.play().catch(() => undefined)
    } else if (Math.abs(el.currentTime - target) > 0.3) {
      el.currentTime = target
    }
  } else {
    if (!el.paused) el.pause()
    if (Math.abs(el.currentTime - target) > 0.04 && el.readyState >= 1) el.currentTime = target
  }
}

export interface DrawOptions {
  /** Hiện nhãn "Khung tạm" trên footage giữ chỗ (chỉ preview) */
  labels?: boolean
  /** Tỉ lệ canvas so với độ phân giải dự án (preview vẽ nhỏ hơn cho mượt) */
  scale?: number
  /** id asset bị thiếu file (media offline) */
  missing?: Set<string>
}

let scratch: HTMLCanvasElement | null = null

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, fs: number, color: string): void {
  ctx.font = `600 ${fs}px Inter, sans-serif`
  ctx.fillStyle = 'rgba(0,0,0,0.6)'
  const tw = ctx.measureText(text).width
  ctx.fillRect(x, y, tw + fs, fs * 1.8)
  ctx.fillStyle = color
  ctx.fillText(text, x + fs * 0.5, y + fs * 1.25)
}

export function drawFrame(ctx: CanvasRenderingContext2D, p: Project, t: number, pool: MediaPool, resolve: Resolve, spans: VisualSpan[], opts: DrawOptions = {}): void {
  const W = p.settings.width
  const H = p.settings.height
  const ar = p.settings.aspectRatio
  const k = opts.scale ?? 1
  const blurK = Math.min(W, H) / 1080
  ctx.save()
  ctx.setTransform(k, 0, 0, k, 0, 0)
  ctx.globalAlpha = 1
  ctx.filter = 'none'
  ctx.fillStyle = p.settings.background
  ctx.fillRect(0, 0, W, H)
  const assets = new Map(p.assets.map((a) => [a.id, a]))
  p.tracks.forEach((track: Track, ti) => {
    if (track.hidden) return
    if (track.type === 'video') {
      for (const s of spans) {
        if (s.trackIndex !== ti) continue
        const st = spanStateAt(s, t, W, H, ar)
        if (!st || st.alpha <= 0.001) continue
        const c = s.clip
        const asset = assets.get(c.assetId)
        if (!asset) continue
        const offline = opts.missing?.has(asset.id)
        let source: CanvasImageSource | null = null
        let sw = asset.meta.width ?? W
        let sh = asset.meta.height ?? H
        if (!offline && c.type === 'video') {
          const v = pool.video(c.id, resolve(asset))
          if (v.readyState >= 2 && v.videoWidth) {
            source = v
            sw = v.videoWidth
            sh = v.videoHeight
          }
        } else if (!offline) {
          const img = pool.image(resolve(asset))
          if (img.complete && img.naturalWidth) {
            source = img
            sw = img.naturalWidth
            sh = img.naturalHeight
          }
        }
        // HSL theo dải màu: đổi màu nguồn bằng WebGL2 (cùng LUT với file .cube khi xuất)
        if (source && c.color?.hsl && !isNeutralHsl(c.color.hsl)) {
          const g = hslPass(source as TexImageSource, sw, sh, c.color.hsl)
          if (g) {
            source = g
            sw = g.width
            sh = g.height
          }
        }
        const tf = st.transform
        const r = placeRect(sw, sh, W, H, st.fit, { ...tf, scale: tf.scale * st.scaleMul })
        ctx.save()
        ctx.globalAlpha = st.alpha
        const f = [colorFilter(c.color), st.blur > 0 ? `blur(${(st.blur * blurK).toFixed(1)}px)` : ''].filter(Boolean).join(' ')
        ctx.filter = f || 'none'
        ctx.translate(r.x + r.w / 2 + st.offsetX, r.y + r.h / 2 + st.offsetY)
        if (st.mask) {
          // mặt nạ chuyển cảnh theo hộp bao của lớp (giống geq ở Export)
          const rad = (tf.rotation * Math.PI) / 180
          const bw = Math.abs(r.w * Math.cos(rad)) + Math.abs(r.h * Math.sin(rad))
          const bh = Math.abs(r.w * Math.sin(rad)) + Math.abs(r.h * Math.cos(rad))
          ctx.beginPath()
          maskPath(ctx, st.mask.kind, st.mask.p, bw, bh)
          ctx.clip()
        }
        ctx.rotate(((tf.rotation + st.rotationAdd) * Math.PI) / 180)
        if (source) {
          if (c.kenBurns) {
            const kb = kenBurnsAt(c.kenBurns, st.progress)
            const vw = sw / kb.zoom
            const vh = sh / kb.zoom
            ctx.drawImage(source, (sw - vw) * kb.fx, (sh - vh) * kb.fy, vw, vh, -r.w / 2, -r.h / 2, r.w, r.h)
          } else {
            ctx.drawImage(source, -r.w / 2, -r.h / 2, r.w, r.h)
          }
          if (st.glitch > 0) {
            // nhiễu số: thêm 2 bản lệch màu đỏ/xanh (gần đúng rgbashift của Export)
            const dx = GLITCH_SHIFT * W * st.glitch
            const base = ctx.globalAlpha
            ctx.globalCompositeOperation = 'lighter'
            ctx.globalAlpha = base * 0.45 * st.glitch
            ctx.filter = 'sepia(1) saturate(6) hue-rotate(-50deg)'
            ctx.drawImage(source, -r.w / 2 - dx, -r.h / 2, r.w, r.h)
            ctx.filter = 'sepia(1) saturate(6) hue-rotate(170deg)'
            ctx.drawImage(source, -r.w / 2 + dx, -r.h / 2, r.w, r.h)
            ctx.globalCompositeOperation = 'source-over'
            ctx.globalAlpha = base
            ctx.filter = 'none'
          }
          if (c.color?.vignette && c.color.vignette > 0.001) drawVignette(ctx, r.w, r.h, c.color.vignette)
          if (st.flash > 0) {
            // loé sáng/chớp: lớp màu phủ lên hình mới, mờ dần
            ctx.filter = 'none'
            ctx.fillStyle = st.flashColor ?? '#ffffff'
            ctx.globalAlpha = ctx.globalAlpha * st.flash
            ctx.fillRect(-r.w / 2, -r.h / 2, r.w, r.h)
          }
        } else {
          ctx.fillStyle = offline ? '#3a1212' : '#1b1b20'
          ctx.fillRect(-r.w / 2, -r.h / 2, r.w, r.h)
        }
        if (opts.labels && (offline || asset.origin.type === 'placeholder')) {
          ctx.filter = 'none'
          ctx.globalAlpha = 1
          const fs = Math.round(Math.min(W, H) / 32)
          if (offline) label(ctx, `⛔ Thiếu media: ${asset.name}`.slice(0, 70), -r.w / 2 + fs, -r.h / 2 + fs, fs, '#fca5a5')
          else label(ctx, `⚠ Khung tạm — cần footage: ${asset.origin.prompt ?? ''}`.slice(0, 80), -r.w / 2 + fs, -r.h / 2 + fs, fs, '#fbbf24')
        }
        ctx.restore()
      }
    } else if (track.type === 'text') {
      for (const c of track.clips) {
        if (c.type !== 'text' || !c.enabled || c.start > t || clipEnd(c) <= t) continue
        const st = textStateAt(c, t, H, W)
        if (!st || st.alpha <= 0.001) continue
        const r = rasterizeAt(c, W, H, ar, t - c.start)
        ctx.save()
        ctx.globalAlpha = st.alpha
        ctx.drawImage(r.canvas, r.x + st.offsetX, r.y + st.offsetY)
        ctx.restore()
      }
    } else if (track.type === 'effect') {
      for (const c of track.clips) {
        if (c.type !== 'effect' || !c.enabled || c.start > t || clipEnd(c) <= t) continue
        drawEffect(ctx, c, W, H, k, t)
      }
    }
  })
  ctx.restore()
}

/** Tối góc trong khung của lớp (tâm 0,0) — cùng công thức vignette của FFmpeg: hệ số cos(góc·d)^4 */
function drawVignette(ctx: CanvasRenderingContext2D, w: number, h: number, amount: number): void {
  const R = Math.hypot(w / 2, h / 2)
  const a = vignetteAngle(amount)
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, R)
  for (let i = 0; i <= 8; i++) {
    const d = i / 8
    const c = Math.cos(a * d)
    g.addColorStop(d, `rgba(0,0,0,${(1 - c * c * c * c).toFixed(4)})`)
  }
  ctx.save()
  ctx.filter = 'none'
  ctx.fillStyle = g
  ctx.fillRect(-w / 2, -h / 2, w, h)
  ctx.restore()
}

/** Hiệu ứng toàn khung — cùng tham số với effectFilter() của Export */
function drawEffect(ctx: CanvasRenderingContext2D, c: EffectClip, W: number, H: number, k: number, t: number): void {
  const i = c.intensity
  const blurK = Math.min(W, H) / 1080
  const copy = (): HTMLCanvasElement => {
    scratch = scratch ?? document.createElement('canvas')
    scratch.width = ctx.canvas.width
    scratch.height = ctx.canvas.height
    scratch.getContext('2d')!.drawImage(ctx.canvas, 0, 0)
    return scratch
  }
  /** vẽ lại toàn khung (toạ độ thiết bị) với bộ lọc */
  const redraw = (filter: string, op: GlobalCompositeOperation = 'source-over', alpha = 1): void => {
    const src = copy()
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.filter = filter
    ctx.globalCompositeOperation = op
    ctx.globalAlpha = alpha
    ctx.drawImage(src, 0, 0)
    ctx.restore()
  }
  const grain = (amount: number): void => {
    const tile = grainTile()
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalCompositeOperation = 'overlay'
    ctx.globalAlpha = grainAlpha(amount)
    const pat = ctx.createPattern(tile, 'repeat')!
    pat.setTransform(new DOMMatrix().translate(Math.random() * 256, Math.random() * 256))
    ctx.fillStyle = pat
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height)
    ctx.restore()
  }
  const cm = colorMatrix(c.effect, i)
  if (cm) return redraw(matrixFilter(cm))
  switch (c.effect) {
    case 'grade': {
      // màu toàn bài: cùng công thức với chỉnh màu clip (đường cong + bão hoà/tông) + tối góc toàn khung.
      // HSL theo dải chưa áp ở lớp này (v1) — Export cũng bỏ qua cho khớp.
      const f = colorFilter(c.color)
      if (f) redraw(f)
      const vg = c.color?.vignette ?? 0
      if (vg > 0.001) {
        ctx.save()
        ctx.translate(W / 2, H / 2)
        drawVignette(ctx, W, H, vg)
        ctx.restore()
      }
      return
    }
    case 'vignette': {
      const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.25, W / 2, H / 2, Math.max(W, H) * 0.7)
      g.addColorStop(0, 'rgba(0,0,0,0)')
      g.addColorStop(1, `rgba(0,0,0,${0.35 + 0.5 * i})`)
      ctx.fillStyle = g
      ctx.fillRect(0, 0, W, H)
      return
    }
    case 'blur':
      return redraw(`blur(${Math.round((2 + 14 * i) * k)}px)`)
    case 'bw-contrast':
      return redraw(`grayscale(1) contrast(${bwContrast(i)})`)
    case 'grain':
      return grain(i)
    case 'letterbox': {
      const bar = letterboxBar(i, W >= H) * H
      ctx.save()
      ctx.globalAlpha = 1
      ctx.filter = 'none'
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, W, bar)
      ctx.fillRect(0, H - bar, W, bar)
      ctx.restore()
      return
    }
    case 'rgb-split':
      return redraw(rgbSplitFilter(rgbSplitPx(i, W) * k))
    case 'vhs':
      redraw(`${rgbSplitFilter(rgbSplitPx(i * 0.6, W) * k)} blur(${((0.6 + 0.6 * i) * k).toFixed(2)}px) saturate(${1 + 0.25 * i})`)
      return grain(i * 0.6)
    case 'glow':
      return redraw(`blur(${(glowSigma1080(i) * blurK * k).toFixed(1)}px)`, 'screen', glowOpacity(i))
    case 'shake': {
      const src = copy()
      const z = shakeZoom(i)
      const { sx, sy } = shakeAt(t / 1e6)
      const cw = src.width
      const ch = src.height
      const w = cw / z
      const h = ch / z
      ctx.save()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.filter = 'none'
      ctx.drawImage(src, ((cw - w) / 2) * (1 + sx), ((ch - h) / 2) * (1 + sy), w, h, 0, 0, cw, ch)
      ctx.restore()
      return
    }
    default:
      return
  }
}

export { visualSpans }
