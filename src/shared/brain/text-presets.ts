/**
 * KIỂU CHỮ CÀI SẴN (giống "Text templates" của CapCut) + kiểu theo bộ nhận diện thương hiệu.
 * Dữ liệu thuần — dùng chung cho renderer (tab Văn bản, template) và main (bộ não dựng đồ hoạ chữ).
 */
import { fontCssById } from '../fonts'
import { brandFontCss, type BrandKit, type TextPreset } from '../library'
import type { AspectRatio, TextClip, TextKind, TextStyle } from '../schema/project'
import { sec } from '../time'
import { createTextClip, defaultTextStyle } from '../timeline/factory'

export const NO_STROKE = { color: '#000000', width: 0 }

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
  // ── 0.5: thêm kiểu chữ
  preset('red-box', 'Hộp đỏ', 'title', 'GIẢM ĐẾN 70%', { fontFamily: fontCssById('be-vietnam-pro'), fontWeight: 900, fontSize: 68, color: '#FFFFFF', uppercase: true, stroke: NO_STROKE, shadow: undefined, background: { color: '#E11D2E', padding: 20, radius: 10 } }, { animationIn: pop }),
  preset('black-box', 'Hộp đen', 'title', 'POV: bạn vừa tìm ra món hời', { fontFamily: fontCssById('montserrat'), fontWeight: 900, fontSize: 56, color: '#FFFFFF', stroke: NO_STROKE, shadow: undefined, background: { color: 'rgba(0,0,0,0.85)', padding: 18, radius: 8 } }, { animationIn: fade }),
  preset('white-box', 'Hộp trắng', 'title', 'Cam kết chính hãng', { fontFamily: fontCssById('montserrat'), fontWeight: 900, fontSize: 58, color: '#111111', stroke: NO_STROKE, shadow: undefined, background: { color: '#FFFFFF', padding: 18, radius: 10 } }, { animationIn: pop }),
  preset('gold', 'Vàng kim', 'title', 'ƯU ĐÃI VÀNG', { fontFamily: fontCssById('big-shoulders-display'), fontWeight: 900, fontSize: 112, color: '#FFD700', uppercase: true, stroke: { color: '#7A4B00', width: 6 }, shadow: { color: 'rgba(0,0,0,0.55)', blur: 12, offsetX: 0, offsetY: 5 } }, { animationIn: pop }),
  preset('outline', 'Viền rỗng', 'title', 'OUTLINE', { fontFamily: fontCssById('montserrat'), fontWeight: 900, fontSize: 112, color: 'rgba(0,0,0,0)', uppercase: true, stroke: { color: '#FFFFFF', width: 5 }, shadow: undefined }, { animationIn: fade }),
  preset('big-number', 'Số thật lớn', 'title', '10.000+', { fontFamily: fontCssById('anton'), fontWeight: 400, fontSize: 190, color: '#FFFFFF', stroke: { color: '#111111', width: 10 }, shadow: { color: 'rgba(0,0,0,0.5)', blur: 16, offsetX: 0, offsetY: 6 } }, { animationIn: pop }),
  preset('old-price', 'Giá cũ (gạch)', 'title', '1.500.000đ', { fontFamily: fontCssById('anton'), fontWeight: 400, fontSize: 84, color: '#E5E5E5', stroke: { color: '#111111', width: 6 }, shadow: undefined, strike: { color: '#E11D2E', width: 8, animUs: sec(0.35) } }, { animationIn: fade }),
  preset('discount', 'Phần trăm giảm', 'title', '-50%', { fontFamily: fontCssById('anton'), fontWeight: 400, fontSize: 100, color: '#FFFFFF', stroke: NO_STROKE, shadow: undefined, background: { color: '#E11D2E', padding: 18, radius: 60 } }, { animationIn: pop }),
  preset('news', 'Tin nhanh', 'lower-third', 'THÔNG BÁO QUAN TRỌNG', { fontFamily: fontCssById('be-vietnam-pro'), fontWeight: 900, fontSize: 42, align: 'left', uppercase: true, color: '#FFFFFF', stroke: NO_STROKE, shadow: undefined, background: { color: '#C1121F', padding: 12, radius: 2 } }, { transform: { x: 0.34, y: 0.8 }, animationIn: { type: 'slide-up', duration: sec(0.3) } }),
  preset('chapter', 'Đề mục', 'title', '01. GIỚI THIỆU', { fontFamily: fontCssById('montserrat'), fontWeight: 900, fontSize: 58, align: 'left', color: '#FFD23F', uppercase: true, stroke: { color: '#111111', width: 5 }, shadow: undefined }, { transform: { x: 0.32, y: 0.14 }, animationIn: { type: 'slide-up', duration: sec(0.3) } }),
  preset('sub-yellow', 'Phụ đề vàng', 'subtitle', 'Phụ đề chữ vàng viền đen', { fontWeight: 800, color: '#FFE14D', stroke: { color: '#000000', width: 6 }, shadow: undefined }),
  preset('karaoke', 'Phụ đề karaoke', 'subtitle', 'Chữ sáng theo lời đọc', { fontWeight: 800, color: '#FFFFFF', stroke: { color: '#000000', width: 6 }, shadow: undefined, highlight: { color: '#FFD23F' } }),
  preset('minimal', 'Tối giản', 'title', 'TỐI GIẢN', { fontFamily: fontCssById('lexend'), fontWeight: 400, fontSize: 64, color: '#FFFFFF', letterSpacing: 8, uppercase: true, stroke: NO_STROKE, shadow: { color: 'rgba(0,0,0,0.45)', blur: 10, offsetX: 0, offsetY: 2 } }, { animationIn: fade }),
  preset('elegant', 'Sang trọng', 'title', 'SANG TRỌNG', { fontFamily: fontCssById('cormorant-garamond'), fontWeight: 700, fontSize: 88, color: '#F5E6C8', letterSpacing: 6, uppercase: true, stroke: NO_STROKE, shadow: { color: 'rgba(0,0,0,0.55)', blur: 14, offsetX: 0, offsetY: 3 } }, { animationIn: fade }),
  preset('retro', 'Retro', 'title', 'RETRO', { fontFamily: fontCssById('bungee'), fontWeight: 400, fontSize: 96, color: '#FFD23F', stroke: { color: '#111111', width: 4 }, shadow: { color: '#F97316', blur: 0, offsetX: 6, offsetY: 6 } }, { animationIn: pop }),
  preset('neon-pink', 'Neon hồng', 'title', 'Neon', { fontFamily: fontCssById('lobster'), fontWeight: 400, fontSize: 104, color: '#FFFFFF', stroke: NO_STROKE, shadow: { color: '#EC4899', blur: 34, offsetX: 0, offsetY: 0 } }, { animationIn: fade }),
  preset('neon-green', 'Neon xanh lá', 'title', 'ONLINE', { fontFamily: fontCssById('exo-2'), fontWeight: 900, fontSize: 100, color: '#ECFEFF', stroke: NO_STROKE, shadow: { color: '#22C55E', blur: 30, offsetX: 0, offsetY: 0 } }, { animationIn: fade }),
  preset('cute', 'Dễ thương', 'title', 'Dễ thương quá', { fontFamily: fontCssById('baloo-2'), fontWeight: 800, fontSize: 92, color: '#FFFFFF', stroke: { color: '#EC4899', width: 10 }, shadow: undefined }, { animationIn: pop }),
  preset('tech', 'Công nghệ', 'title', 'CÔNG SUẤT 1500W', { fontFamily: fontCssById('exo-2'), fontWeight: 700, fontSize: 64, color: '#22D3EE', letterSpacing: 4, uppercase: true, stroke: NO_STROKE, shadow: undefined, background: { color: 'rgba(2,6,23,0.8)', padding: 14, radius: 4 } }, { animationIn: fade }),
  preset('question', 'Câu hỏi', 'title', 'BẠN CÓ BIẾT?', { fontFamily: fontCssById('paytone-one'), fontWeight: 400, fontSize: 78, color: '#111111', uppercase: true, stroke: NO_STROKE, shadow: undefined, background: { color: '#FFFFFF', padding: 22, radius: 40 } }, { animationIn: pop }),
  preset('warning', 'Cảnh báo', 'title', '⚠ LƯU Ý', { fontFamily: fontCssById('oswald'), fontWeight: 700, fontSize: 66, color: '#111111', uppercase: true, stroke: NO_STROKE, shadow: undefined, background: { color: '#FACC15', padding: 16, radius: 4 } }, { animationIn: pop }),
  preset('hotline-red', 'Hotline đỏ', 'lower-third', '📞 1900 xxxx', { fontFamily: fontCssById('montserrat'), fontWeight: 900, fontSize: 46, align: 'left', color: '#FFFFFF', stroke: NO_STROKE, shadow: undefined, background: { color: '#E11D2E', padding: 14, radius: 40 } }, { transform: { x: 0.32, y: 0.84 }, animationIn: { type: 'slide-up', duration: sec(0.3) } }),
  preset('speech', 'Lời thoại', 'caption', '“Dùng thích lắm luôn!”', { fontFamily: fontCssById('nunito'), fontWeight: 900, fontSize: 50, color: '#111111', stroke: NO_STROKE, shadow: undefined, background: { color: '#FFFFFF', padding: 16, radius: 22 } }, { animationIn: pop }),
  preset('keyword', 'Nhấn từ khoá', 'title', 'SIÊU TIỆN LỢI', { fontFamily: fontCssById('montserrat'), fontWeight: 900, fontSize: 92, color: '#FFFFFF', uppercase: true, stroke: { color: '#000000', width: 9 }, shadow: undefined, emphasis: { words: [1, 2], color: '#FFD23F' } }, { animationIn: pop }),
  preset('impact', 'Đập mạnh', 'title', 'WOW', { fontFamily: fontCssById('dela-gothic-one'), fontWeight: 400, fontSize: 124, color: '#FFFFFF', stroke: { color: '#E11D2E', width: 10 }, shadow: undefined }, { animationIn: pop }),
  preset('marker', 'Bút dạ vàng', 'title', 'Ghi nhớ nhé!', { fontFamily: fontCssById('sriracha'), fontWeight: 400, fontSize: 96, color: '#FFD23F', stroke: { color: '#111111', width: 5 }, shadow: undefined }, { animationIn: fade }),
  preset('datetime', 'Ngày giờ', 'title', '27/11 · 20:00', { fontFamily: fontCssById('saira-condensed'), fontWeight: 700, fontSize: 66, color: '#FFFFFF', stroke: NO_STROKE, shadow: undefined, background: { color: 'rgba(225,29,46,0.92)', padding: 14, radius: 6 } }, { animationIn: pop }),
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

/** Tạo clip chữ từ kiểu (đặt tại `start`, theo tỉ lệ khung `ar`) */
export function textClipFromPreset(p: TextPreset, start: number, ar: AspectRatio, text?: string): TextClip {
  const c = createTextClip(text ?? p.sample, start, { kind: p.kind, aspectRatio: ar })
  c.style = JSON.parse(JSON.stringify(p.style)) as TextStyle
  if (p.transform) c.transform = { ...c.transform, ...p.transform }
  if (p.kind === 'lower-third' && !p.transform) c.transform = { ...c.transform, x: 0.3, y: ar === '9:16' ? 0.62 : 0.78 }
  if (p.animationIn) c.animationIn = { ...p.animationIn }
  if (p.animationOut) c.animationOut = { ...p.animationOut }
  return c
}

export const textTrackRole = (kind: TextKind): 'subtitle' | 'title' => (kind === 'subtitle' ? 'subtitle' : 'title')
