/** Kiểu chữ cài sẵn (giống "Text templates" của CapCut) + kiểu theo bộ nhận diện thương hiệu */
import type { CSSProperties } from 'react'
import { fontCssById } from '@shared/fonts'
import { brandFontCss, type BrandKit, type TextPreset } from '@shared/library'
import type { TextClip, TextKind, TextStyle } from '@shared/schema/project'
import { sec } from '@shared/time'
import { createTextClip, defaultTextStyle } from '@shared/timeline/factory'
import { ensureTrack, placeClip } from '@shared/timeline/ops'
import { editor } from '../store/editor'

const NO_STROKE = { color: '#000000', width: 0 }

function preset(id: string, name: string, kind: TextKind, sample: string, patch: Partial<TextStyle>, extra: Partial<TextPreset> = {}): TextPreset {
  return { id, name, kind, sample, style: { ...defaultTextStyle(kind), ...patch }, ...extra }
}

const pop = { type: 'pop' as const, duration: sec(0.3) }
const fade = { type: 'fade' as const, duration: sec(0.25) }

export const BUILTIN_TEXT_PRESETS: TextPreset[] = [
  preset('title', 'Tiêu đề lớn', 'title', 'Tiêu đề', {}),
  preset('subtitle', 'Phụ đề', 'subtitle', 'Phụ đề mặc định', {}),
  preset('caption', 'Chữ có nền', 'caption', 'Chú thích', { fontSize: 46, stroke: NO_STROKE, background: { color: 'rgba(0,0,0,0.65)', padding: 14, radius: 8 } }),
  preset(
    'lower-third',
    'Lower third',
    'lower-third',
    'Tên nhân vật',
    { fontSize: 44, align: 'left', stroke: NO_STROKE, background: { color: 'rgba(34,199,184,0.9)', padding: 12, radius: 4 }, color: '#06201d' },
    { transform: { x: 0.3, y: 0.7 } },
  ),
  preset('tiktok', 'Viền đậm TikTok', 'title', 'CỰC ĐỈNH', { fontFamily: fontCssById('montserrat'), fontWeight: 900, fontSize: 104, uppercase: true, stroke: { color: '#000000', width: 12 }, shadow: undefined }, { animationIn: pop }),
  preset('yellow-box', 'Hộp vàng', 'title', 'ƯU ĐÃI HÔM NAY', { fontFamily: fontCssById('be-vietnam-pro'), fontWeight: 900, fontSize: 70, color: '#111111', uppercase: true, stroke: NO_STROKE, shadow: undefined, background: { color: '#FFD23F', padding: 20, radius: 12 } }, { animationIn: pop }),
  preset('price', 'Giá nổi bật', 'title', '199.000đ', { fontFamily: fontCssById('anton'), fontWeight: 400, fontSize: 150, color: '#FFE14D', stroke: { color: '#C1121F', width: 12 }, shadow: { color: 'rgba(0,0,0,0.6)', blur: 14, offsetX: 0, offsetY: 6 } }, { animationIn: pop }),
  preset('cta', 'Nút kêu gọi', 'title', 'MUA NGAY', { fontFamily: fontCssById('montserrat'), fontWeight: 900, fontSize: 72, uppercase: true, letterSpacing: 2, stroke: NO_STROKE, shadow: undefined, background: { color: '#E11D2E', padding: 24, radius: 60 } }, { animationIn: pop, transform: { y: 0.72 } }),
  preset('neon', 'Neon', 'title', 'NEON', { fontFamily: fontCssById('bungee'), fontWeight: 400, fontSize: 110, color: '#FFFFFF', stroke: NO_STROKE, shadow: { color: '#22D3EE', blur: 34, offsetX: 0, offsetY: 0 } }, { animationIn: fade }),
  preset('pop3d', 'Chữ 3D', 'title', 'BÙNG NỔ', { fontFamily: fontCssById('dela-gothic-one'), fontWeight: 400, fontSize: 100, color: '#FFD23F', stroke: { color: '#111111', width: 6 }, shadow: { color: '#E11D2E', blur: 0, offsetX: 7, offsetY: 7 } }, { animationIn: pop }),
  preset('hashtag', 'Hashtag', 'caption', '#xuhuong', { fontFamily: fontCssById('montserrat'), fontWeight: 900, fontSize: 52, stroke: NO_STROKE, shadow: undefined, background: { color: '#FE2C55', padding: 16, radius: 40 } }, { animationIn: pop }),
  preset('quote', 'Trích dẫn', 'title', '“Ngon như nhà làm”', { fontFamily: fontCssById('playfair-display'), fontWeight: 700, italic: true, fontSize: 76, stroke: NO_STROKE, shadow: { color: 'rgba(0,0,0,0.6)', blur: 16, offsetX: 0, offsetY: 4 } }, { animationIn: fade }),
  preset('handwrite', 'Viết tay', 'title', 'Cảm ơn bạn!', { fontFamily: fontCssById('dancing-script'), fontWeight: 700, fontSize: 104, stroke: NO_STROKE, shadow: { color: 'rgba(0,0,0,0.5)', blur: 12, offsetX: 0, offsetY: 3 } }, { animationIn: fade }),
  preset('typewriter', 'Gõ chữ', 'caption', 'Đang gõ từng chữ…', { fontFamily: fontCssById('patrick-hand'), fontWeight: 400, fontSize: 60, stroke: NO_STROKE, background: { color: 'rgba(255,255,255,0.92)', padding: 14, radius: 6 }, color: '#111111', shadow: undefined }, { animationIn: { type: 'typewriter', duration: sec(1.2) } }),
  preset('comic', 'Truyện tranh', 'title', 'BOOM!', { fontFamily: fontCssById('bangers'), fontWeight: 400, fontSize: 130, color: '#FFFFFF', letterSpacing: 3, stroke: { color: '#111111', width: 10 }, shadow: { color: '#2563EB', blur: 0, offsetX: 6, offsetY: 6 } }, { animationIn: pop }),
  preset('soft-sub', 'Phụ đề nền mờ', 'subtitle', 'Phụ đề dễ đọc trên mọi nền', { stroke: NO_STROKE, shadow: undefined, background: { color: 'rgba(0,0,0,0.55)', padding: 10, radius: 6 }, fontSize: 50 }),
]

/** Kiểu chữ theo bộ nhận diện thương hiệu */
export function brandTextPresets(b: BrandKit): TextPreset[] {
  const head = brandFontCss(b.heading, fontCssById(b.heading.fallbackId))
  const body = brandFontCss(b.body, fontCssById(b.body.fallbackId))
  const on = b.textOnPrimary ?? '#FFFFFF'
  const out: TextPreset[] = [
    preset(`brand-title-${b.id}`, 'Tiêu đề nền màu', 'title', b.slogan?.split('/')[0]?.trim() || b.name.toUpperCase(), { fontFamily: head, fontWeight: 900, fontSize: 78, color: on, uppercase: true, stroke: NO_STROKE, shadow: undefined, background: { color: b.primary, padding: 22, radius: 10 } }, { animationIn: pop }),
    preset(`brand-color-${b.id}`, 'Tiêu đề màu chính', 'title', 'Tiêu đề', { fontFamily: head, fontWeight: 900, fontSize: 100, color: b.primary, stroke: { color: '#FFFFFF', width: 9 }, shadow: { color: 'rgba(0,0,0,0.45)', blur: 14, offsetX: 0, offsetY: 4 } }, { animationIn: pop }),
    preset(`brand-sub-${b.id}`, 'Phụ đề thương hiệu', 'subtitle', 'Phụ đề theo phông thương hiệu', { fontFamily: body, fontWeight: 700 }),
    preset(`brand-cta-${b.id}`, 'Nút kêu gọi', 'title', 'MUA NGAY', { fontFamily: head, fontWeight: 900, fontSize: 70, color: on, uppercase: true, letterSpacing: 2, stroke: NO_STROKE, shadow: undefined, background: { color: b.primary, padding: 24, radius: 60 } }, { animationIn: pop, transform: { y: 0.72 } }),
  ]
  if (b.hotline)
    out.push(
      preset(`brand-hotline-${b.id}`, 'Hotline', 'lower-third', `Hotline: ${b.hotline}`, { fontFamily: head, fontWeight: 800, fontSize: 46, align: 'left', color: on, stroke: NO_STROKE, shadow: undefined, background: { color: b.primary, padding: 14, radius: 6 } }, { transform: { x: 0.34, y: 0.82 }, animationIn: { type: 'slide-up', duration: sec(0.3) } }),
    )
  if (b.slogan)
    out.push(
      preset(`brand-slogan-${b.id}`, 'Slogan', 'title', b.slogan.replace(/\s*\/\s*/g, '\n'), { fontFamily: head, fontWeight: 800, fontSize: 64, letterSpacing: 4, uppercase: true, color: '#FFFFFF', stroke: NO_STROKE, shadow: { color: 'rgba(0,0,0,0.55)', blur: 16, offsetX: 0, offsetY: 4 } }, { animationIn: fade }),
    )
  if (b.website)
    out.push(
      preset(`brand-web-${b.id}`, 'Website', 'caption', b.website, { fontFamily: body, fontWeight: 700, fontSize: 42, color: '#FFFFFF', stroke: NO_STROKE, shadow: undefined, background: { color: b.secondary && b.secondary !== b.primary ? b.secondary : '#111111', padding: 12, radius: 30 } }, { transform: { y: 0.88 } }),
    )
  return out
}

/** Tạo clip chữ từ kiểu (đặt tại `start`) */
export function textClipFromPreset(p: TextPreset, start: number, text?: string): TextClip {
  const ar = editor().project!.settings.aspectRatio
  const c = createTextClip(text ?? p.sample, start, { kind: p.kind, aspectRatio: ar })
  c.style = JSON.parse(JSON.stringify(p.style)) as TextStyle
  if (p.transform) c.transform = { ...c.transform, ...p.transform }
  if (p.kind === 'lower-third' && !p.transform) c.transform = { ...c.transform, x: 0.3, y: ar === '9:16' ? 0.62 : 0.78 }
  if (p.animationIn) c.animationIn = { ...p.animationIn }
  if (p.animationOut) c.animationOut = { ...p.animationOut }
  return c
}

export const textTrackRole = (kind: TextKind): 'subtitle' | 'title' => (kind === 'subtitle' ? 'subtitle' : 'title')

/** Chèn chữ theo kiểu tại đầu phát */
export function addTextPreset(p: TextPreset): void {
  const s = editor()
  if (!s.project) return
  const c = textClipFromPreset(p, s.playhead)
  s.apply(`Thêm chữ: ${p.name}`, (d) => void placeClip(d, c, ensureTrack(d, 'text', textTrackRole(p.kind)).id))
  s.select([c.id])
}

/** Ảnh xem nhanh của kiểu chữ bằng CSS (gần đúng với khung hình) */
export function presetCss(st: TextStyle, px = 17): CSSProperties {
  const k = px / Math.max(20, st.fontSize)
  const sh = st.shadow ? `${st.shadow.offsetX * k}px ${st.shadow.offsetY * k}px ${st.shadow.blur * k}px ${st.shadow.color}` : undefined
  return {
    fontFamily: st.fontFamily,
    fontWeight: st.fontWeight,
    fontStyle: st.italic ? 'italic' : undefined,
    fontSize: px,
    color: st.color,
    letterSpacing: st.letterSpacing * k,
    textTransform: st.uppercase ? 'uppercase' : undefined,
    WebkitTextStroke: st.stroke && st.stroke.width > 0 ? `${Math.max(0.6, st.stroke.width * k)}px ${st.stroke.color}` : undefined,
    paintOrder: 'stroke fill',
    textShadow: sh,
    background: st.background?.color,
    padding: st.background ? `${Math.max(2, st.background.padding * k)}px ${Math.max(4, st.background.padding * k * 1.4)}px` : undefined,
    borderRadius: st.background ? st.background.radius * k : undefined,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    maxWidth: '100%',
    lineHeight: 1.15,
  }
}
