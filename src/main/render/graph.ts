/**
 * BỘ DỰNG FILTER GRAPH FFMPEG từ Timeline JSON (hàm thuần → dễ test).
 *
 * Xuất video theo KHÚC (chunk) để không giới hạn thời lượng: mỗi khúc chỉ mở các clip
 * giao với khúc đó; âm thanh xuất một lượt riêng rồi ghép (mux) → không bị hở tiếng ở mối nối.
 * Mọi công thức hình học/chuyển cảnh/hoạt ảnh chữ dùng chung `@shared/timeline/render-model`
 * và `@shared/aspect` với Preview.
 */
import { ffmpegColorFilters } from '@shared/color'
import { isNeutralHsl } from '@shared/hsl'
import { audioFxFilters } from '@shared/audiofx'
import { even, kenBurnsAt, placeRect, resolveLayout } from '@shared/aspect'
import type { Asset, AudioClip, EffectClip, HslAdjust, Project, TextClip, Track, VideoClip } from '@shared/schema/project'
import { keyframeExpr } from '@shared/timeline/keyframes'
import { clipEnd } from '@shared/timeline/ops'
import {
  TEXT_SLIDE_RATIO,
  fadesAlpha,
  isFrameTextAnim,
  visualSpans,
  type VisualSpan,
} from '@shared/timeline/render-model'
import { frameUs } from '@shared/time'
import {
  bwContrast,
  colorMatrix,
  glowOpacity,
  glowSigma1080,
  grainStrength,
  letterboxBar,
  rgbSplitPx,
  SHAKE_FX,
  SHAKE_FY,
  shakeZoom,
} from '@shared/timeline/effects'
import {
  GLITCH_FREQ,
  GLITCH_JITTER,
  GLITCH_SHIFT,
  isMaskTransition,
  maskGeq,
  motionOf,
  POP_OVERSHOOT,
  SHAKE_AMP,
  SHAKE_WX,
  SHAKE_WY,
} from '@shared/timeline/transitions'

export interface Window {
  from: number
  to: number
}

export interface OverlayFile {
  path: string
  /** Danh sách concat (chuỗi ảnh có thời lượng) cho chữ động pop/đánh máy/karaoke */
  sequence?: string
  x: number
  y: number
  width: number
  height: number
}

export interface VideoJob {
  /** Tham số đầu vào (mỗi phần tử là nhóm tham số trước & gồm '-i path') */
  inputArgs: string[]
  graph: string
  outLabel: string
  inputCount: number
  frames: number
}

const S = (us: number): string => (us / 1e6).toFixed(6).replace(/\.?0+$/, '') || '0'
const N = (x: number): string => {
  const v = Number(x.toFixed(6))
  return Object.is(v, -0) ? '0' : String(v)
}
const colorHex = (c: string): string => (/^#[0-9a-f]{6}$/i.test(c) ? `0x${c.slice(1)}` : 'black')

export function framesBetween(fromUs: number, toUs: number, fps: number): number {
  return Math.max(0, Math.round((toUs - fromUs) / frameUs(fps)))
}

/** Chia toàn bộ thời lượng thành các khúc thẳng hàng theo khung hình */
export function planWindows(totalUs: number, fps: number, chunkSec = 60): Window[] {
  const totalFrames = Math.max(1, Math.ceil(totalUs / frameUs(fps) - 1e-6))
  const per = Math.max(1, Math.round(chunkSec * fps))
  const out: Window[] = []
  for (let f = 0; f < totalFrames; f += per) {
    const g = Math.min(totalFrames, f + per)
    out.push({ from: Math.round(f * frameUs(fps)), to: Math.round(g * frameUs(fps)) })
  }
  return out
}

/** Chuỗi lọc FFmpeg cho hiệu ứng toàn khung (n: số thứ tự để đặt nhãn nội bộ duy nhất; from: giây bắt đầu khúc) */
function effectFilter(c: EffectClip, ctx: { W: number; H: number; n: number; fromSec: number }): string {
  const i = c.intensity
  const { W, H, n } = ctx
  const cm = colorMatrix(c.effect, i)
  if (cm) {
    const [rr, rg, rb, gr, gg, gb, br, bg, bb] = cm.map(N)
    return `colorchannelmixer=rr=${rr}:rg=${rg}:rb=${rb}:gr=${gr}:gg=${gg}:gb=${gb}:br=${br}:bg=${bg}:bb=${bb}`
  }
  switch (c.effect) {
    case 'grade':
      // màu toàn bài: cùng công thức với chỉnh màu clip (curves + colorchannelmixer + vignette).
      // HSL theo dải chưa áp ở lớp này (v1) — Preview cũng bỏ qua cho khớp.
      return ffmpegColorFilters(c.color).join(',') || 'null'
    case 'blur':
      return `gblur=sigma=${N(2 + 14 * i)}`
    case 'vignette':
      return `vignette=a=${N((Math.PI / 5) * (0.6 + 0.8 * i))}`
    case 'bw-contrast':
      return `hue=s=0,eq=contrast=${N(bwContrast(i))}`
    case 'grain':
      return `noise=alls=${grainStrength(i)}:allf=t+u`
    case 'letterbox': {
      const bar = letterboxBar(i, W >= H)
      return `drawbox=x=0:y=0:w=iw:h=ih*${N(bar)}:color=black:t=fill,drawbox=x=0:y=ih*${N(1 - bar)}:w=iw:h=ih*${N(bar) }:color=black:t=fill`
    }
    case 'rgb-split': {
      const px = rgbSplitPx(i, W)
      return `rgbashift=rh=${-px}:bh=${px}:edge=smear`
    }
    case 'vhs': {
      const px = rgbSplitPx(i * 0.6, W)
      return `rgbashift=rh=${-px}:bh=${px}:edge=smear,noise=alls=${grainStrength(i * 0.6)}:allf=t+u,gblur=sigma=${N(0.6 + 0.6 * i)},eq=saturation=${N(1 + 0.25 * i)}`
    }
    case 'glow': {
      const sg = glowSigma1080(i) * (Math.min(W, H) / 1080)
      return `split[gwa${n}][gwb${n}];[gwb${n}]gblur=sigma=${N(sg)}[gwc${n}];[gwa${n}][gwc${n}]blend=all_mode=screen:all_opacity=${N(glowOpacity(i))}`
    }
    case 'shake': {
      // phóng nhẹ rồi cắt khung lệch theo thời gian tuyệt đối (giống Preview)
      const z = shakeZoom(i)
      const T = `(t+${N(ctx.fromSec)})`
      const sx = `(0.6*sin(${T}*${SHAKE_FX[0]})+0.4*sin(${T}*${SHAKE_FX[1]}))`
      const sy = `(0.6*sin(${T}*${SHAKE_FY[0]}+1.7)+0.4*sin(${T}*${SHAKE_FY[1]}))`
      return `crop=w=iw/${N(z)}:h=ih/${N(z)}:x='(iw-ow)/2*(1+${sx})':y='(ih-oh)/2*(1+${sy})',scale=${W}:${H},setsar=1`
    }
    default:
      return 'null'
  }
}

/** Số đầu vào (video/ảnh/chữ) mà một khúc cần mở — dùng để chia nhỏ khúc khi quá nhiều */
export function countInputs(p: Project, win: Window, overlays: Map<string, OverlayFile>): number {
  let n = 0
  for (const s of visualSpans(p)) if (s.showStart < win.to && s.showEnd > win.from) n++
  for (const t of p.tracks) {
    if (t.type !== 'text' || t.hidden) continue
    for (const c of t.clips) if (c.enabled && overlays.has(c.id) && c.start < win.to && clipEnd(c) > win.from) n++
  }
  return n
}

/** codec video có thể mang kênh trong suốt (ProRes 4444, PNG/QuickTime Animation, VP8/VP9 webm…) */
const ALPHA_CODECS = /^(prores|qtrle|png|apng|vp8|vp9|hap|ffv1|rawvideo|utvideo|cfhd|dnxhd|gif|webp|tiff)/i

/**
 * Phần nhìn thấy của một lớp đứng yên (tâm cx,cy; cỡ w×h) trong khung W×H.
 * overlay (nền yuv420) làm tròn vị trí: (int)x & ~1 → tính y hệt để điểm ảnh trùng khớp; mọi biên đều chẵn.
 * null = lớp nằm gọn trong khung (không cần cắt) hoặc không thấy gì.
 */
export function visibleCrop(cx: number, cy: number, w: number, h: number, W: number, H: number): { sx: number; sy: number; w: number; h: number; x: number; y: number } | null {
  const lx = Math.trunc(cx - w / 2) & ~1
  const ly = Math.trunc(cy - h / 2) & ~1
  const sx = Math.max(0, -lx) & ~1
  const sy = Math.max(0, -ly) & ~1
  const ex = Math.min(w, W - lx)
  const ey = Math.min(h, H - ly)
  const cw = Math.min(w - sx, Math.ceil((ex - sx) / 2) * 2)
  const ch = Math.min(h - sy, Math.ceil((ey - sy) / 2) * 2)
  if (cw <= 0 || ch <= 0 || (cw >= w && ch >= h)) return null
  return { sx, sy, w: cw, h: ch, x: lx + sx, y: ly + sy }
}

/** codec đáng giải mã bằng phần cứng (chưa rõ codec → phần mềm cho chắc) */
export const hwDecodable = (codec: string | undefined): boolean => !!codec && /^(hevc|h265|prores)$/i.test(codec)

/** định dạng điểm ảnh cho zoompan: YUV 8-bit (nhanh), có alpha khi nguồn có thể trong suốt */
export function zoomFormat(type: string, codec: string | undefined, path: string): 'yuv420p' | 'yuva420p' {
  if (type === 'video') return codec && ALPHA_CODECS.test(codec) ? 'yuva420p' : 'yuv420p'
  return /\.(jpe?g|jfif|heic|heif|bmp)$/i.test(path) ? 'yuv420p' : 'yuva420p'
}

export function buildVideoJob(
  p: Project,
  win: Window,
  resolvePath: (a: Asset) => string,
  overlays: Map<string, OverlayFile>,
  opts: {
    hwDecode?: string | null
    decodeThreads?: number
    lutFile?: (adj: HslAdjust) => string | null
    /** false = không cắt phần ngoài khung (để so sánh / gỡ lỗi) */
    visibleCrop?: boolean
    /** (0.9.4) file video HDR (HLG / PQ) → chuỗi filter chuyển về SDR BT.709 (xem media/hdr.ts) */
    hdr?: (path: string) => string | null
  } = {},
): VideoJob {
  const W = p.settings.width
  const H = p.settings.height
  const F = p.settings.fps
  const ar = p.settings.aspectRatio
  const fUs = frameUs(F)
  const dur = win.to - win.from
  const frames = framesBetween(win.from, win.to, F)
  const assets = new Map(p.assets.map((a) => [a.id, a]))
  const spans = visualSpans(p)
  const inputArgs: string[] = []
  const lines: string[] = []
  let inputIndex = 0
  let cur = 'bg'
  let layer = 0
  lines.push(`color=c=${colorHex(p.settings.background)}:s=${W}x${H}:r=${F}:d=${S(dur + 2 * fUs)},format=yuv420p[bg]`)

  const pushOverlay = (label: string, x: string, y: string, la: number, lb: number): void => {
    const next = `v${layer++}`
    lines.push(
      `[${cur}][${label}]overlay=x='${x}':y='${y}':eof_action=repeat:enable='gte(t,${S(la)})*lt(t,${S(lb)})'[${next}]`,
    )
    cur = next
  }

  /** Độ đục động: tách kênh alpha, nhân hệ số theo thời gian (eq eval=frame), ghép lại */
  const opacityChain = (label: string, kExpr: string): string => {
    const n = layer++
    lines.push(`[${label}]split[oc${n}][oa${n}]`)
    lines.push(`[oa${n}]alphaextract,eq=contrast='${kExpr}':brightness='0.5*(${kExpr})-0.5':eval=frame[om${n}]`)
    lines.push(`[oc${n}][om${n}]alphamerge[op${n}]`)
    return `op${n}`
  }

  const addVisual = (span: VisualSpan): void => {
    const c = span.clip
    const a = Math.max(span.showStart, win.from)
    const b = Math.min(span.showEnd, win.to)
    if (b - a < fUs / 2) return
    const asset = assets.get(c.assetId)
    if (!asset) return
    // Khúc bắt đầu giữa lúc chuyển cảnh/keyframe → giải mã từ đầu clip để hiệu ứng chạy đúng, rồi cắt phần thừa
    const L = a > c.start && a < c.start + span.inDur ? c.start : a
    const pre = a - L
    const len = b - L
    const O = S(L - c.start) // stream time t → thời gian trong clip = t + O
    const path = resolvePath(asset)
    const stillOnce = c.type !== 'video' && !/\.gif$/i.test(path)
    const stillFrames = Math.ceil((len + 2 * fUs) / fUs)
    if (c.type === 'video') {
      const v = c as VideoClip
      const srcStart = v.sourceIn + (L - v.start) * v.speed
      // giải mã phần cứng chỉ cho HEVC / ProRes: nhanh hơn ~1,5×. H.264 thì CPU giải mã nhanh hơn, còn VideoToolbox
      // làm RƠI KHUNG với một số file (Sony XAVC 4K: mất ~7% khung → giật) nên luôn giải mã phần mềm
      if (opts.hwDecode && asset.kind === 'video' && hwDecodable(asset.meta.codec)) inputArgs.push('-hwaccel', opts.hwDecode)
      inputArgs.push('-threads', String(opts.decodeThreads ?? 2), '-ss', S(Math.max(0, srcStart)), '-t', S((len + 2 * fUs) * v.speed), '-i', path)
    } else if (stillOnce) {
      // ảnh tĩnh: giải mã & thu phóng MỘT lần rồi lặp khung trong filter (nhanh hơn nhiều so với -loop 1 giải mã lại từng khung)
      inputArgs.push('-i', path)
    } else {
      inputArgs.push('-loop', '1', '-framerate', String(F), '-t', S(len + 2 * fUs), '-i', path)
    }
    const k = inputIndex++
    const kf = c.keyframes
    const layout = resolveLayout(ar, c.fit, c.transform, c.formatOverrides)
    const tf = layout.transform
    const srcW = asset.meta.width ?? W
    const srcH = asset.meta.height ?? H
    const hasScaleKf = Boolean(kf?.scale?.length)
    const inTr = span.inDur > 0 && L < c.start + span.inDur // khúc này có đoạn chuyển cảnh vào
    const mo = motionOf(span.inType) // công thức chuyển động dùng chung với Preview
    const zoomTr = inTr && (mo.scaleFrom !== undefined || mo.popFrom !== undefined)
    const spinTr = inTr && Boolean(mo.rotateFrom)
    // kích thước ban đầu: nếu scale động thì dựng ở scale 1, phóng theo thời gian ở cuối chuỗi
    const rect = placeRect(srcW, srcH, W, H, layout.fit, hasScaleKf ? { ...tf, scale: 1 } : tf)
    const dw = even(rect.w)
    const dh = even(rect.h)
    const f: string[] = []
    // Lớp đứng yên mà tràn khung (VD footage 16:9 phủ khung 9:16 → rộng 3414px, chỉ thấy 1080px):
    // cắt phần ngoài khung NGAY sau bước thu phóng → chỉnh màu / đổi RGBA / ghép lớp làm trên ít điểm ảnh hơn ~3×.
    // Chỉ làm khi vị trí & kích thước không đổi theo thời gian → kết quả trùng từng điểm ảnh với cách cũ.
    const still = !kf?.x?.length && !kf?.y?.length && !hasScaleKf && !zoomTr && !kf?.rotation?.length && !spinTr && tf.rotation % 360 === 0
    const moving = span.inDur > 0 && Boolean(mo.slide || mo.push || mo.whip || mo.shake || mo.glitch)
    const spatialFx = inTr && (Boolean(mo.blur) || Boolean(mo.glitch) || isMaskTransition(span.inType))
    const vis = opts.visibleCrop !== false && still && !moving && !spatialFx && !(span.outPush && b > clipEnd(c)) ? visibleCrop(Number(N(tf.x * W)), Number(N(tf.y * H)), dw, dh, W, H) : null
    const cropF = vis ? `crop=w=${vis.w}:h=${vis.h}:x=${vis.sx}:y=${vis.sy}:exact=1` : null
    // họa tiết tối góc (vignette) tính theo khung của lớp → cắt SAU chỉnh màu để giữ đúng hình cũ
    const cropAfterColor = (c.color?.vignette ?? 0) > 0.001
    // (0.9.4) video HDR điện thoại (HLG / PQ, BT.2020) → SDR BT.709 trước mọi chỉnh màu — làm ngay SAU lần thu nhỏ đầu
    // (ít điểm ảnh hơn) và TRƯỚC zoompan (sau zoompan zscale báo «no path between colorspaces»); không chuyển thì màu nhạt
    // và vùng sáng cháy khi chỉnh thêm
    const sdr = c.type === 'video' && opts.hdr ? opts.hdr(path) : null
    const sdrF = sdr ? `,${sdr}` : ''
    // ảnh tĩnh: thu phóng một lần (ở cỡ cần cho Ken Burns nếu có) rồi lặp thành chuỗi khung
    const loopStill = (w: number, h: number): void => {
      // Ken Burns: đổi sang YUV MỘT lần trước khi lặp khung (xem ghi chú zoompan bên dưới)
      const fmt = c.kenBurns ? `,format=${zoomFormat(c.type, asset.meta.codec, path)}` : ''
      // không Ken Burns: cắt phần ngoài khung một lần, trước khi lặp
      const crop = !c.kenBurns && cropF && !cropAfterColor ? `,${cropF}` : ''
      f.push(`scale=${w}:${h}:flags=bicubic,setsar=1${sdrF}${fmt}${crop}`, `loop=loop=${stillFrames - 1}:size=1:start=0`, `setpts=N/${F}/TB`)
    }
    if (stillOnce) loopStill(c.kenBurns ? dw * 2 : dw, c.kenBurns ? dh * 2 : dh)
    else {
      f.push(c.type === 'video' && (c as VideoClip).speed !== 1 ? `setpts=(PTS-STARTPTS)/${N((c as VideoClip).speed)}` : 'setpts=PTS-STARTPTS')
      f.push(`fps=${F}`)
    }
    if (c.kenBurns) {
      const total = Math.max(1, Math.round(c.duration / fUs))
      const off = Math.round((L - c.start) / fUs)
      const pr = `min(1,(on+${off})/${total})`
      const kb0 = kenBurnsAt(c.kenBurns, 0)
      const kb1 = kenBurnsAt(c.kenBurns, 1)
      // zoompan thu phóng từng khung bằng swscale; để ffmpeg tự chọn định dạng thì hay rơi vào RGB ở cỡ 2× → chậm gần 3 lần.
      // Ép YUV (giữ alpha khi nguồn có thể trong suốt) — hình như cũ (SSIM 0,99), xuất nhanh hơn ~2,6×.
      if (!stillOnce) f.push(`scale=${dw * 2}:${dh * 2}:flags=bicubic,setsar=1${sdrF},format=${zoomFormat(c.type, asset.meta.codec, path)}`)
      f.push(
        `zoompan=z='${N(kb0.zoom)}+${N(kb1.zoom - kb0.zoom)}*${pr}':` +
          `x='(iw-iw/zoom)*(${N(kb0.fx)}+${N(kb1.fx - kb0.fx)}*${pr})':` +
          `y='(ih-ih/zoom)*(${N(kb0.fy)}+${N(kb1.fy - kb0.fy)}*${pr})':d=1:s=${dw}x${dh}:fps=${F}`,
      )
    } else if (!stillOnce) {
      f.push(`scale=${dw}:${dh}:flags=bicubic,setsar=1${sdrF}`)
    }
    if (cropF && !cropAfterColor && (c.kenBurns || !stillOnce)) f.push(cropF)
    // HSL theo dải màu (LUT 3D) — trước các chỉnh màu khác, cùng thứ tự với Preview
    if (c.color?.hsl && opts.lutFile && !isNeutralHsl(c.color.hsl)) {
      const lut = opts.lutFile(c.color.hsl)
      if (lut) f.push(`lut3d=file=${ffQuotePath(lut)}:interp=trilinear`)
    }
    f.push(...ffmpegColorFilters(c.color))
    if (cropF && cropAfterColor) f.push(cropF)
    f.push('format=rgba')
    const t0 = c.start - L // thời điểm (stream) bắt đầu chuyển cảnh vào
    const Pin = `clip((t-${S(t0)})/${S(Math.max(1, span.inDur))},0,1)` // tiến độ chuyển cảnh theo thời gian stream
    if (kf?.rotation?.length || spinTr) {
      const hyp = even(Math.ceil(Math.hypot(dw, dh)))
      const base = kf?.rotation?.length ? `(${keyframeExpr(kf.rotation, `(t+${O})`)})` : N(tf.rotation)
      const spin = spinTr ? `+(${N(mo.rotateFrom!)})*pow(1-${Pin},3)` : ''
      f.push(`rotate=a='(${base}${spin})*PI/180':c=black@0:ow=${hyp}:oh=${hyp}`)
    } else if (tf.rotation % 360 !== 0) {
      const rad = N((tf.rotation * Math.PI) / 180)
      f.push(`rotate=a=${rad}:c=black@0:ow='rotw(${rad})':oh='roth(${rad})'`)
    }
    if (mo.blur && inTr) {
      // nhoè giảm dần (đều 2 chiều, hoặc chỉ theo hướng lia)
      const dir = mo.blur.dir
      const maxSigma = mo.blur.sigma * (Math.min(W, H) / 1080)
      const sh = (sg: number): number => (dir === 'v' ? 0.01 : sg)
      const sv = (sg: number): number => (dir === 'h' ? 0.01 : sg)
      const steps = Math.max(2, Math.round(span.inDur / fUs))
      const cmds: string[] = []
      for (let i = 0; i <= steps; i++) {
        const at = (t0 + (span.inDur * i) / steps) / 1e6
        const sg = Math.max(0.01, maxSigma * (1 - i / steps))
        cmds.push(`${N(Math.max(0, at))} gblur@bl${k} sigma ${N(sh(sg))}, gblur@bl${k} sigmaV ${N(sv(sg))}`)
      }
      f.push(`sendcmd=c='${cmds.join(';')}'`)
      f.push(`gblur@bl${k}=sigma=${N(sh(maxSigma))}:sigmaV=${N(sv(maxSigma))}:enable='between(t,${S(t0)},${S(t0 + span.inDur)})'`)
    }
    if (mo.glitch && inTr) {
      // lệch kênh đỏ/xanh giảm dần
      const maxPx = Math.max(1, Math.round(GLITCH_SHIFT * W))
      const steps = Math.max(2, Math.round(span.inDur / fUs))
      const cmds: string[] = []
      for (let i = 0; i <= steps; i++) {
        const at = (t0 + (span.inDur * i) / steps) / 1e6
        const px = Math.round(maxPx * (1 - i / steps))
        cmds.push(`${N(Math.max(0, at))} rgbashift@gl${k} rh ${-px}, rgbashift@gl${k} bh ${px}`)
      }
      f.push(`sendcmd=c='${cmds.join(';')}'`)
      f.push(`rgbashift@gl${k}=rh=${-maxPx}:bh=${maxPx}:edge=smear:enable='between(t,${S(t0)},${S(t0 + span.inDur)})'`)
    }
    if (!kf?.opacity?.length && tf.opacity < 1) f.push(`colorchannelmixer=aa=${N(tf.opacity)}`)
    if (inTr && fadesAlpha(span.inType)) {
      f.push(`fade=t=in:st=${S(t0)}:d=${S(span.inDur)}:alpha=1`)
    }
    if (inTr && mo.flash) {
      // loé sáng/chớp: hình mới hiện ra từ một màu (giống lớp màu mờ dần ở Preview)
      f.push(`fade=t=in:st=${S(t0)}:d=${S(span.inDur)}:color=0x${mo.flash.replace('#', '')}`)
    }
    if (span.outFade > 0 && b > clipEnd(c) - span.outFade) {
      f.push(`fade=t=out:st=${S(clipEnd(c) - span.outFade - L)}:d=${S(span.outFade)}:alpha=1`)
    }
    if (inTr && isMaskTransition(span.inType)) {
      const P = `clip((T-${S(t0)})/${S(span.inDur)},0,1)`
      const cond = maskGeq(span.inType, P)
      f.push('format=gbrap')
      f.push(`geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*gt(${cond},0)':enable='between(t,${S(t0)},${S(t0 + span.inDur)})'`)
    }
    let label = `l${k}`
    lines.push(`[${k}:v]${f.join(',')}[${label}]`)
    if (kf?.opacity?.length) label = opacityChain(label, keyframeExpr(kf.opacity, `(t+${O})`, (v) => Math.max(0, Math.min(1, v))))
    // phóng to/thu nhỏ theo thời gian (keyframe scale và/hoặc chuyển cảnh zoom-in)
    const scaleParts: string[] = []
    if (hasScaleKf) scaleParts.push(`(${keyframeExpr(kf!.scale!, `(t+${O})`)})`)
    if (zoomTr) {
      const e = `pow(1-${Pin},3)`
      if (mo.scaleFrom !== undefined) scaleParts.push(`(1-(${N(1 - mo.scaleFrom)})*${e})`)
      if (mo.popFrom !== undefined) {
        // easeOutBack — cùng công thức backOut() ở Preview
        const q = `(${Pin}-1)`
        scaleParts.push(`(${N(mo.popFrom)}+${N(1 - mo.popFrom)}*(1+${N(POP_OVERSHOOT + 1)}*${q}*${q}*${q}+${N(POP_OVERSHOOT)}*${q}*${q}))`)
      }
    }
    const post: string[] = []
    if (scaleParts.length) {
      const sExpr = scaleParts.join('*')
      post.push(`scale=w='max(2,trunc(iw*${sExpr}/2)*2)':h='max(2,trunc(ih*${sExpr}/2)*2)':eval=frame`)
    }
    if (pre > 0) post.push(`trim=start=${S(pre)}`)
    post.push(`setpts=PTS-STARTPTS+${S(a - win.from)}/TB`)
    const fin = `f${k}`
    lines.push(`[${label}]${post.join(',')}[${fin}]`)

    const T0 = S(c.start - win.from) // overlay time t → thời gian trong clip = t - T0
    const cx = kf?.x?.length ? `(${keyframeExpr(kf.x, `(t-${T0})`, (v) => v * W)})` : N(tf.x * W)
    const cy = kf?.y?.length ? `(${keyframeExpr(kf.y, `(t-${T0})`, (v) => v * H)})` : N(tf.y * H)
    // lớp đã cắt theo khung → đặt đúng chỗ phần nhìn thấy (đã tính sẵn, số chẵn như overlay làm tròn)
    let x = vis ? String(vis.x) : `${cx}-w/2`
    let y = vis ? String(vis.y) : `${cy}-h/2`
    const mv = mo.slide ?? mo.push
    if (span.inDur > 0 && mv) {
      const e = `pow(1-clip((t-${T0})/${S(span.inDur)},0,1),3)`
      if (mv[0]) x += `+W*(${N(mv[0])})*${e}`
      if (mv[1]) y += `+H*(${N(mv[1])})*${e}`
    }
    if (span.inDur > 0 && mo.whip) {
      const e = `pow(1-clip((t-${T0})/${S(span.inDur)},0,1),4)`
      if (mo.whip[0]) x += `+W*(${N(mo.whip[0])})*${e}`
      if (mo.whip[1]) y += `+H*(${N(mo.whip[1])})*${e}`
    }
    if (span.inDur > 0 && mo.shake) {
      // rung lắc theo thời gian tuyệt đối, tắt dần theo easeOutCubic (giống Preview)
      const e = `pow(1-clip((t-${T0})/${S(span.inDur)},0,1),3)`
      x += `+W*${N(SHAKE_AMP)}*${e}*sin((t+${S(win.from)})*${SHAKE_WX})`
      y += `+H*${N(SHAKE_AMP)}*${e}*cos((t+${S(win.from)})*${SHAKE_WY})`
    }
    if (span.outPush && b > clipEnd(c)) {
      // bị clip kế tiếp đẩy ra khỏi khung (push-*)
      const Te = S(clipEnd(c) - win.from)
      const q = `(1-pow(1-clip((t-${Te})/${S(span.outPush.dur)},0,1),3))`
      if (span.outPush.dx) x += `+W*(${N(span.outPush.dx)})*${q}`
      if (span.outPush.dy) y += `+H*(${N(span.outPush.dy)})*${q}`
    }
    if (span.inDur > 0 && mo.glitch) {
      // rung ngang theo thời gian tuyệt đối (giống Preview)
      x += `+W*${N(GLITCH_JITTER)}*(1-clip((t-${T0})/${S(span.inDur)},0,1))*sin((t+${S(win.from)})*${GLITCH_FREQ})*lt(t-${T0},${S(span.inDur)})`
    }
    pushOverlay(fin, x, y, a - win.from, b - win.from)
  }

  const addText = (c: TextClip): void => {
    const ov = overlays.get(c.id)
    if (!ov || !c.enabled) return
    const a = Math.max(c.start, win.from)
    const b = Math.min(clipEnd(c), win.to)
    if (b - a < fUs / 2) return
    const ain = c.animationIn && c.animationIn.type !== 'none' && !isFrameTextAnim(c.animationIn.type) ? c.animationIn : undefined
    const aout = c.animationOut && c.animationOut.type !== 'none' && !isFrameTextAnim(c.animationOut.type) ? c.animationOut : undefined
    const inDur = ain ? Math.min(ain.duration, c.duration) : 0
    const outDur = aout ? Math.min(aout.duration, c.duration) : 0
    // chuỗi ảnh (pop/đánh máy/karaoke) luôn tính từ đầu clip
    const L = ov.sequence ? c.start : a > c.start && a < c.start + inDur ? c.start : a
    const pre = a - L
    if (ov.sequence) inputArgs.push('-f', 'concat', '-safe', '0', '-i', ov.sequence)
    else inputArgs.push('-i', ov.path)
    const k = inputIndex++
    const kf = c.keyframes
    const O = S(L - c.start)
    // ảnh chữ tĩnh: giải mã một lần rồi lặp khung trong filter
    const f: string[] = ov.sequence
      ? [`fps=${F}`, 'setpts=PTS-STARTPTS', 'format=rgba']
      : ['format=rgba', `loop=loop=${Math.ceil((b - L + 2 * fUs) / fUs) - 1}:size=1:start=0`, `setpts=N/${F}/TB`]
    if (!kf?.opacity?.length && c.transform.opacity < 1) f.push(`colorchannelmixer=aa=${N(c.transform.opacity)}`)
    if (inDur > 0 && L < c.start + inDur) f.push(`fade=t=in:st=${S(c.start - L)}:d=${S(inDur)}:alpha=1`)
    if (outDur > 0 && b > clipEnd(c) - outDur) f.push(`fade=t=out:st=${S(clipEnd(c) - outDur - L)}:d=${S(outDur)}:alpha=1`)
    let label = `l${k}`
    lines.push(`[${k}:v]${f.join(',')}[${label}]`)
    if (kf?.opacity?.length) label = opacityChain(label, keyframeExpr(kf.opacity, `(t+${O})`, (v) => Math.max(0, Math.min(1, v))))
    const fin = `f${k}`
    const post: string[] = []
    if (pre > 0) post.push(`trim=start=${S(pre)}`)
    post.push(`setpts=PTS-STARTPTS+${S(a - win.from)}/TB`)
    lines.push(`[${label}]${post.join(',')}[${fin}]`)
    const amp = N(H * TEXT_SLIDE_RATIO)
    const t0 = S(c.start - win.from)
    const t1 = S(clipEnd(c) - win.from)
    let x = N(ov.x)
    let y = N(ov.y)
    if (kf?.x?.length) x += `+(${keyframeExpr(kf.x, `(t-${t0})`, (v) => (v - c.transform.x) * W)})`
    if (kf?.y?.length) y += `+(${keyframeExpr(kf.y, `(t-${t0})`, (v) => (v - c.transform.y) * H)})`
    if (inDur > 0 && ain) {
      const e = `pow(1-clip((t-${t0})/${S(inDur)},0,1),3)`
      if (ain.type === 'slide-up') y += `+${amp}*${e}`
      if (ain.type === 'slide-down') y += `-${amp}*${e}`
    }
    if (outDur > 0 && aout) {
      const e = `pow(1-clip((${t1}-t)/${S(outDur)},0,1),3)`
      if (aout.type === 'slide-up') y += `-${amp}*${e}`
      if (aout.type === 'slide-down') y += `+${amp}*${e}`
    }
    pushOverlay(fin, x, y, a - win.from, b - win.from)
  }

  const addEffect = (c: EffectClip): void => {
    const a = Math.max(c.start, win.from)
    const b = Math.min(clipEnd(c), win.to)
    if (b - a < fUs / 2) return
    const n = layer++
    lines.push(`[${cur}]split[ea${n}][eb${n}]`)
    lines.push(`[eb${n}]${effectFilter(c, { W, H, n, fromSec: win.from / 1e6 })}[ec${n}]`)
    lines.push(`[ea${n}][ec${n}]overlay=enable='gte(t,${S(a - win.from)})*lt(t,${S(b - win.from)})'[v${n}]`)
    cur = `v${n}`
  }

  p.tracks.forEach((track: Track, ti) => {
    if (track.hidden) return
    if (track.type === 'video') {
      for (const span of spans.filter((s) => s.trackIndex === ti)) addVisual(span)
    } else if (track.type === 'text') {
      for (const c of [...track.clips].sort((x, y) => x.start - y.start)) if (c.type === 'text') addText(c)
    } else if (track.type === 'effect') {
      for (const c of [...track.clips].sort((x, y) => x.start - y.start)) if (c.type === 'effect' && c.enabled) addEffect(c)
    }
  })
  lines.push(`[${cur}]format=yuv420p[vout]`)
  return { inputArgs, graph: lines.join(';\n'), outLabel: 'vout', inputCount: inputIndex, frames }
}

/**
 * Đường dẫn file làm giá trị tham số bộ lọc FFmpeg. Thoát 2 tầng: tầng tham số (\ ' :) rồi tầng đồ thị (\ ' [ ] , ;).
 * Đổi \ → / để ổ "C:\…" trên Windows vẫn đúng.
 */
export function ffQuotePath(p: string): string {
  const opt = p.replace(/\\/g, '/').replace(/[\\':]/g, (m) => `\\${m}`)
  return opt.replace(/[\\'[\],;]/g, (m) => `\\${m}`)
}

export interface AudioJob {
  inputArgs: string[]
  graph: string | null
  outLabel: string
  inputCount: number
}

function atempoChain(speed: number): string[] {
  const out: string[] = []
  let s = speed
  while (s > 2) {
    out.push('atempo=2')
    s /= 2
  }
  while (s < 0.5) {
    out.push('atempo=0.5')
    s /= 0.5
  }
  if (Math.abs(s - 1) > 1e-3) out.push(`atempo=${N(s)}`)
  return out
}

/** Một lượt trộn toàn bộ âm thanh: voice + nhạc (tự hạ nhạc khi có lời — ducking) + tiếng từ video/sfx */
export function buildAudioJob(
  p: Project,
  totalUs: number,
  resolvePath: (a: Asset) => string,
  opts: { ducking: boolean },
): AudioJob {
  const assets = new Map(p.assets.map((a) => [a.id, a]))
  const inputArgs: string[] = []
  const lines: string[] = []
  const buses: Record<'voice' | 'music' | 'other', string[]> = { voice: [], music: [], other: [] }
  let k = 0
  for (const track of p.tracks) {
    if (track.muted || track.volume <= 0) continue
    for (const clip of track.clips) {
      if (!clip.enabled) continue
      let src: AudioClip | VideoClip | null = null
      if (clip.type === 'audio' && !clip.muted && clip.volume > 0) src = clip
      if (clip.type === 'video' && !clip.muted && clip.volume > 0 && !track.hidden) {
        const as = assets.get(clip.assetId)
        if (as?.meta.hasAudio) src = clip
      }
      if (!src) continue
      const asset = assets.get(src.assetId)
      if (!asset || src.start >= totalUs) continue
      const dur = Math.min(src.duration, totalUs - src.start)
      inputArgs.push('-ss', S(src.sourceIn), '-t', S(dur * src.speed), '-i', resolvePath(asset))
      const vol = src.keyframes?.volume?.length
        ? `volume='${keyframeExpr(src.keyframes.volume, 't', (v) => v * track.volume)}':eval=frame`
        : `volume=${N(src.volume * track.volume)}`
      // hiệu ứng âm thanh chạy trên thời gian NGUỒN (trước đổi tốc độ) — giống file "nướng" cho Preview; cắt đuôi vang
      const fx = audioFxFilters(src.audioFx)
      const fxChain = fx.length ? [...fx, `atrim=end=${S(dur * src.speed)}`, 'asetpts=PTS-STARTPTS'] : []
      const f: string[] = ['asetpts=PTS-STARTPTS', ...fxChain, ...atempoChain(src.speed), vol]
      if (src.type === 'audio') {
        if (src.fadeIn > 0) f.push(`afade=t=in:st=0:d=${S(Math.min(src.fadeIn, dur))}`)
        if (src.fadeOut > 0) f.push(`afade=t=out:st=${S(Math.max(0, dur - src.fadeOut))}:d=${S(Math.min(src.fadeOut, dur))}`)
      }
      const FMT = 'aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo'
      f.push(FMT)
      // (0.9.8) đặt đoạn tiếng vào đúng chỗ bằng KHOẢNG LẶNG THẬT phía trước (đúng từng mẫu, ghép nối), không dùng adelay:
      // FFmpeg 6.1 (bản Windows) dời mốc thời gian thay vì chèn lặng → amix lấy mốc đoạn đầu tiên làm điểm 0 → rơi giọng
      // hook, cả phần tiếng sớm hơn hình đúng bằng độ dài hook
      const lead = Math.round((src.start / 1e6) * 48000)
      if (lead > 0) {
        lines.push(`anullsrc=r=48000:cl=stereo:d=${S(src.start + 100_000)},atrim=end_sample=${lead},${FMT}[z${k}]`)
        lines.push(`[${k}:a]${f.join(',')}[c${k}]`)
        lines.push(`[z${k}][c${k}]concat=n=2:v=0:a=1[a${k}]`)
      } else lines.push(`[${k}:a]${f.join(',')}[a${k}]`)
      // tiếng người nói trong video A-roll (asset gắn thẻ 'voice') cũng là "lời" → nhạc tự hạ
      const bus = track.role === 'voice' || asset.tags.includes('voice') ? 'voice' : track.role === 'music' ? 'music' : 'other'
      buses[bus].push(`a${k}`)
      k++
    }
  }
  if (k === 0) return { inputArgs: [], graph: null, outLabel: '', inputCount: 0 }
  const mix = (labels: string[], out: string): string | null => {
    if (!labels.length) return null
    if (labels.length === 1) lines.push(`[${labels[0]}]anull[${out}]`)
    else lines.push(`${labels.map((l) => `[${l}]`).join('')}amix=inputs=${labels.length}:normalize=0:dropout_transition=0:duration=longest[${out}]`)
    return out
  }
  const voice = mix(buses.voice, 'busv')
  let music = mix(buses.music, 'busm')
  const other = mix(buses.other, 'buso')
  const finals: string[] = []
  if (voice && music && opts.ducking) {
    // lời ngắn hơn video (vd chỉ có hook) → kéo dài bằng khoảng lặng, nếu không sidechaincompress dừng nhạc ngay khi hết lời
    lines.push(`[busv]apad=whole_dur=${S(totalUs)},asplit=2[busv1][busvsc]`)
    lines.push('[busm][busvsc]sidechaincompress=threshold=0.04:ratio=6:attack=15:release=350[busmd]')
    finals.push('busv1')
    music = 'busmd'
  } else if (voice) {
    finals.push(voice)
  }
  if (music) finals.push(music)
  if (other) finals.push(other)
  const T = S(totalUs)
  if (finals.length === 1) lines.push(`[${finals[0]}]anull[mix]`)
  else lines.push(`${finals.map((l) => `[${l}]`).join('')}amix=inputs=${finals.length}:normalize=0:dropout_transition=0:duration=longest[mix]`)
  lines.push(`[mix]apad=whole_dur=${T},atrim=0:${T},alimiter=limit=0.97[aout]`)
  return { inputArgs, graph: lines.join(';\n'), outLabel: 'aout', inputCount: k }
}
