/**
 * "CLAUDE ĐẠO DIỄN TOÀN BỘ" + BỘ NHẬN DIỆN khi dựng tự động: chuyển cảnh & màu từng cảnh, sticker,
 * logo thương hiệu suốt video, lời kêu gọi + hotline cuối video.
 * Sticker: ghi sẵn đường dẫn PNG (theo tên chung với renderer) — giao diện vẽ file khi mở dự án.
 */
import { copyFile, mkdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { fitSize } from '@shared/aspect'
import { applyLook, COLOR_LOOKS } from '@shared/color'
import { newId } from '@shared/ids'
import { brandFontCss, type BrandKit } from '@shared/library'
import { fontCssById } from '@shared/fonts'
import type { AspectRatio, Asset, ImageClip, Scene, TextClip, Track } from '@shared/schema/project'
import { brandSticker, stickerById, stickerFileName, stickerKey, stickerPlacement, stickerSize, type StickerRecipe } from '@shared/stickers'
import { sec } from '@shared/time'
import { assetFromProbe, createImageClip, createTextClip, createTrack, defaultTransform } from '@shared/timeline/factory'
import { clipEnd } from '@shared/timeline/ops'
import type { ScenePlan } from './planner'

export interface DirectionCtx {
  plan: ScenePlan | null
  direct: boolean
  brand: BrandKit | null
  scenes: Scene[]
  projectDir: string
  relPath: (abs: string) => string
  W: number
  H: number
  ar: AspectRatio
  total: number
  runId: string
  main: Track
  overlay: Track
  titleTrack: Track
  assets: Asset[]
}

const sceneOf = (ctx: DirectionCtx, sceneId: string | undefined): number => (sceneId ? ctx.scenes.findIndex((s) => s.id === sceneId) : -1)

/** Bề rộng/scale sticker trong khung (fit contain) */
function scaleFor(w: number, h: number, W: number, H: number, widthFrac: number): number {
  const base = fitSize(w, h, W, H, 'contain')
  let s = (widthFrac * W) / base.w
  if (base.h * s > H * 0.4) s = (H * 0.4) / base.h
  return Math.round(s * 1000) / 1000
}

export async function applyDirection(ctx: DirectionCtx): Promise<{ tracks: Track[]; notes: string[] }> {
  const notes: string[] = []
  const tracks: Track[] = []
  const { plan, brand } = ctx
  const dirOf = (i: number): ScenePlan['scenes'][number] | undefined => plan?.scenes.find((s) => s.index === i)

  if (ctx.direct && plan) {
    // ── Chuyển cảnh: clip đầu tiên của mỗi phân cảnh trên track chính ──
    let tr = 0
    const seen = new Set<number>()
    for (const c of [...ctx.main.clips].sort((a, b) => a.start - b.start)) {
      if (c.type !== 'video' && c.type !== 'image') continue
      const i = sceneOf(ctx, c.sceneId)
      if (i < 0 || seen.has(i)) continue
      seen.add(i)
      const t = dirOf(i)?.transition
      if (!t || c.start === 0) continue
      if (t === 'none') delete c.transitionIn
      else {
        c.transitionIn = { type: t, duration: c.transitionIn?.duration ?? sec(0.4) }
        tr++
      }
    }
    // ── Màu: bộ lọc chung + riêng từng cảnh ──
    const lookIds = new Set(COLOR_LOOKS.map((l) => l.id))
    let colored = 0
    for (const c of [...ctx.main.clips, ...ctx.overlay.clips]) {
      if (c.type !== 'video' && c.type !== 'image') continue
      const id = dirOf(sceneOf(ctx, c.sceneId))?.colorLook ?? plan.colorLook
      if (!id || id === 'none' || !lookIds.has(id)) continue
      c.color = applyLook(COLOR_LOOKS.find((l) => l.id === id)!, 0.85)
      colored++
    }
    if (tr) notes.push(`${tr} chuyển cảnh do Claude chọn`)
    if (colored) notes.push(`chỉnh màu ${colored} clip (${COLOR_LOOKS.find((l) => l.id === plan.colorLook)?.name ?? 'theo cảnh'})`)

    // ── Sticker từng cảnh ──
    const stickerTrack = createTrack('video', 'sticker')
    const dir = join(ctx.projectDir, 'stickers')
    for (const [i, sc] of ctx.scenes.entries()) {
      const id = dirOf(i)?.sticker
      if (!id || id === 'none') continue
      const base = stickerById(id)
      if (!base) continue
      const r: StickerRecipe = brand && base.shape !== 'emoji' ? brandSticker(base, { primary: brand.primary, accent: brand.accent ?? brand.secondary, text: brand.textOnPrimary }) : base
      const dur = Math.min(sec(2.6), sc.duration - sec(0.5))
      if (dur < sec(0.8)) continue
      const start = sc.start + Math.min(sec(0.4), sc.duration * 0.15)
      const key = stickerKey(r)
      const size = stickerSize(r)
      const asset = assetFromProbe(ctx.relPath(join(dir, stickerFileName(key))), 'image', { ...size, hasAudio: false, hasVideo: true }, { type: 'stock', provider: 'sticker', prompt: JSON.stringify(r) }, { name: `Sticker ${r.name}` })
      const existing = ctx.assets.find((a) => a.path === asset.path)
      const a = existing ?? (ctx.assets.push(asset), asset)
      // cảnh có chữ lớn → đưa sticker xuống nửa dưới cho khỏi đè chữ
      const hasTitle = ctx.titleTrack.clips.some((t) => t.sceneId === sc.id)
      const pl = stickerPlacement(r)
      const place = hasTitle && pl.y < 0.45 ? { ...pl, y: 0.58 } : pl
      const clip: ImageClip = createImageClip(a, start, {
        name: a.name,
        fit: 'contain',
        duration: dur,
        sceneId: sc.id,
        transform: { ...defaultTransform(), x: place.x, y: place.y, scale: scaleFor(size.width, size.height, ctx.W, ctx.H, place.widthFrac) },
        motion: { type: r.motion ?? 'none', pop: true },
        ai: { generated: true, runId: ctx.runId, reason: `Sticker "${r.name}" do Claude chọn cho cảnh ${i + 1}` },
      })
      stickerTrack.clips.push(clip)
    }
    if (stickerTrack.clips.length) {
      tracks.push(stickerTrack)
      notes.push(`${stickerTrack.clips.length} sticker`)
    }
  }

  // ── Logo thương hiệu suốt video ──
  if (brand?.logos.length) {
    const logo = brand.logos.find((l) => l.onDark) ?? brand.logos[0]
    try {
      const destDir = join(ctx.projectDir, 'brand')
      await mkdir(destDir, { recursive: true })
      const dest = join(destDir, basename(logo.file))
      await copyFile(logo.file, dest)
      const size = await imageDims(dest)
      const a = assetFromProbe(ctx.relPath(dest), 'image', { ...size, hasAudio: false, hasVideo: true }, { type: 'stock', provider: 'brand' }, { name: `Logo ${logo.name}` })
      ctx.assets.push(a)
      const left = brand.rules.some((r) => /trên\s+(bên\s+)?trái/i.test(r))
      const logoTrack = createTrack('video', 'sticker', 'Logo')
      logoTrack.clips.push(
        createImageClip(a, 0, {
          name: a.name,
          fit: 'contain',
          duration: ctx.total,
          transform: { ...defaultTransform(), x: left ? 0.17 : 0.83, y: ctx.ar === '9:16' ? 0.06 : 0.09, scale: scaleFor(size.width, size.height, ctx.W, ctx.H, ctx.ar === '9:16' ? 0.24 : 0.16) },
          ai: { generated: true, runId: ctx.runId, reason: `Logo ${brand.name} theo guideline` },
        }),
      )
      tracks.unshift(logoTrack)
      notes.push(`logo ${brand.name}`)
    } catch {
      notes.push('không chép được file logo')
    }
  }

  // ── Kêu gọi hành động + hotline cuối video ──
  const cta = ctx.direct ? plan?.cta?.trim() : ''
  if ((cta || brand?.hotline) && ctx.total > sec(3)) {
    const last = ctx.scenes[ctx.scenes.length - 1]
    const end = ctx.total
    const start = Math.max(last ? last.start : 0, end - sec(3))
    const head = brand ? brandFontCss(brand.heading, fontCssById(brand.heading.fallbackId)) : fontCssById('montserrat')
    const primary = brand?.primary ?? '#E11D2E'
    const on = brand?.textOnPrimary ?? '#FFFFFF'
    const free = (y0: number): boolean => !ctx.titleTrack.clips.some((t) => t.type === 'text' && t.start < end && clipEnd(t) > start && Math.abs(t.transform.y - y0) < 0.1)
    const mk = (text: string, y: number, big: boolean): TextClip => {
      const c = createTextClip(text, start, { kind: 'title', duration: end - start, aspectRatio: ctx.ar })
      c.style = {
        ...c.style,
        fontFamily: head,
        fontWeight: 900,
        fontSize: big ? 70 : 46,
        color: on,
        uppercase: big,
        letterSpacing: big ? 2 : 0,
        stroke: { color: '#000000', width: 0 },
        background: { color: primary, padding: big ? 24 : 14, radius: big ? 60 : 8 },
      }
      delete c.style.shadow
      c.transform = { ...c.transform, y }
      c.animationIn = { type: 'pop', duration: sec(0.3) }
      c.ai = { generated: true, runId: ctx.runId, reason: big ? 'Lời kêu gọi cuối video' : 'Hotline thương hiệu' }
      c.id = newId('clip')
      return c
    }
    const y1 = ctx.ar === '9:16' ? 0.42 : 0.4
    // mỗi chữ một track riêng (không chồng lên tiêu đề đang có cùng lúc trên track Tiêu đề)
    if (cta && free(y1)) {
      const t = createTrack('text', 'title', 'Kêu gọi')
      t.clips.push(mk(cta, y1, true))
      tracks.unshift(t)
    }
    if (brand?.hotline) {
      const y2 = y1 + (ctx.ar === '9:16' ? 0.09 : 0.13)
      const t = createTrack('text', 'title', 'Hotline')
      t.clips.push(mk(`Hotline: ${brand.hotline}`, y2, false))
      tracks.unshift(t)
    }
    notes.push(cta ? `lời kêu gọi "${cta}"` : 'hotline cuối video')
  }
  return { tracks, notes }
}

/** Kích thước ảnh PNG/JPEG (đọc phần đầu file, không cần thư viện) */
async function imageDims(path: string): Promise<{ width: number; height: number }> {
  const { readFile } = await import('node:fs/promises')
  const b = await readFile(path)
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2
    while (i < b.length) {
      if (b[i] !== 0xff) break
      const m = b[i + 1]
      const len = b.readUInt16BE(i + 2)
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) }
      i += 2 + len
    }
  }
  return { width: 800, height: 400 }
}
