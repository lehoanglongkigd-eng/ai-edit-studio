/**
 * KIỂU CHỮ «HÓNG BIẾN» cho lần dựng Mẫu nhanh — vá style dựng (không đổi style người dùng đã lưu):
 * phụ đề hiện từng cụm 1–3 chữ, chữ to đậm in hoa viền đen, bật (pop), từ đang nói tô màu chính (đỏ).
 */
import { fontCssById } from '@shared/fonts'
import type { BrandKit } from '@shared/library'
import type { EditingStyle } from '@shared/schema/style'

export function gossipStyle(style: EditingStyle, brand: BrandKit | null): EditingStyle {
  const subs = style.text.subtitles
  return {
    ...style,
    text: {
      ...style.text,
      subtitles: {
        ...subs,
        enabled: true,
        maxCharsPerLine: 12,
        maxLines: 1,
        position: 'bottom',
        animation: 'pop',
        style: {
          ...subs.style,
          fontFamily: fontCssById('montserrat'),
          fontWeight: 900,
          fontSize: 78,
          lineHeight: 1.1,
          uppercase: true,
          color: '#FFFFFF',
          stroke: { color: '#000000', width: 9 },
          shadow: { color: 'rgba(0,0,0,0.45)', blur: 10, offsetX: 0, offsetY: 3 },
          background: undefined,
          highlight: { color: brand?.primary ?? '#FF2A2A' },
        },
      },
    },
  }
}

/**
 * PHỤ ĐỀ NHỎ GỌN (Mẫu nhanh 0.9, mặc định): chữ thường đậm vừa, trắng viền đen mảnh, tối đa 2 dòng, không nằm giữa
 * khung — đáy phụ đề sát mép an toàn chung của TikTok / Shorts / Reels (compile dùng `subtitleSafeY`), bề rộng chừa cột
 * nút bên phải. Từ đang nói tô vàng nhạt (karaoke) cho dễ theo.
 */
export function smallSubStyle(style: EditingStyle, brand: BrandKit | null): EditingStyle {
  const subs = style.text.subtitles
  return {
    ...style,
    text: {
      ...style.text,
      subtitles: {
        ...subs,
        enabled: true,
        maxCharsPerLine: 30,
        maxLines: 2,
        position: 'bottom',
        safeBottom: true,
        animation: 'fade',
        wordsPerChunk: undefined,
        style: {
          ...subs.style,
          fontFamily: brand ? subs.style.fontFamily : fontCssById('be-vietnam-pro'),
          fontWeight: 700,
          fontSize: 46,
          lineHeight: 1.2,
          uppercase: false,
          align: 'center',
          maxWidth: 0.74,
          color: '#FFFFFF',
          stroke: { color: '#000000', width: 4 },
          shadow: { color: 'rgba(0,0,0,0.5)', blur: 6, offsetX: 0, offsetY: 2 },
          background: undefined,
          highlight: { color: '#FFE14D' },
        },
      },
    },
  }
}

/**
 * (0.10) PHỤ ĐỀ MẪU KIẾN THỨC / BEAUTY: như kiểu nhỏ gọn nhưng to hơn, viền dày cùng tông với tít từng ý (tím than / nâu
 * hồng) — đọc rõ cả trên thẻ chữ nền sáng.
 */
export function pointSubStyle(style: EditingStyle, brand: BrandKit | null, ink: string): EditingStyle {
  const s = smallSubStyle(style, brand)
  const subs = s.text.subtitles
  return {
    ...s,
    text: {
      ...s.text,
      subtitles: { ...subs, maxCharsPerLine: 24, style: { ...subs.style, fontWeight: 700, fontSize: 56, maxWidth: 0.78, stroke: { color: ink, width: 6 }, shadow: undefined, highlight: undefined } },
    },
  }
}

/** màu đỏ phụ đề đo từ clip mẫu kênh tin (chữ đỏ in hoa viền trắng) */
export const SUB_RED = '#E8302D'

/**
 * PHỤ ĐỀ ĐỎ VIỀN TRẮNG (Mẫu nhanh 0.9.1, mặc định — y clip mẫu): chữ đỏ in hoa siêu đậm, viền trắng dày, không nền,
 * hiện từng cụm 2–4 chữ, đáy sát mép an toàn chung (compile dùng `subtitleSafeY`). Cố định kiểu: Brand kit không đổi font.
 */
export function redSubStyle(style: EditingStyle): EditingStyle {
  const subs = style.text.subtitles
  return {
    ...style,
    text: {
      ...style.text,
      subtitles: {
        ...subs,
        enabled: true,
        maxCharsPerLine: 16,
        maxLines: 2,
        position: 'bottom',
        safeBottom: true,
        lockStyle: true,
        animation: 'pop',
        wordsPerChunk: { min: 2, max: 4 },
        style: {
          ...subs.style,
          fontFamily: fontCssById('montserrat'),
          fontWeight: 900,
          fontSize: 72,
          lineHeight: 1.12,
          letterSpacing: 0,
          uppercase: true,
          italic: false,
          align: 'center',
          maxWidth: 0.8,
          color: SUB_RED,
          stroke: { color: '#FFFFFF', width: 8 },
          shadow: undefined,
          background: undefined,
          highlight: undefined,
          emphasis: undefined,
        },
      },
    },
  }
}

/** (0.13) phụ đề đi cùng hộp tít của Kiến thức / Beauty: đỏ viền trắng như «Mẫu nhanh», mỗi lần một dòng 2–4 chữ */
export function boxSubStyle(style: EditingStyle, color: string = SUB_RED, /** (0.18) màu viền chữ, khi chữ sáng thì viền phải tối */ edge = '#FFFFFF'): EditingStyle {
  const s = redSubStyle(style)
  const subs = s.text.subtitles
  return { ...s, text: { ...s.text, subtitles: { ...subs, maxLines: 1, style: { ...subs.style, color, stroke: { color: edge, width: subs.style.stroke?.width ?? 8 } } } } }
}

/**
 * (0.9.4) PHỤ ĐỀ NÓI TỚI ĐÂU HIỆN TỚI ĐÓ: mỗi cụm chỉ MỘT dòng ngắn (không xuống dòng), chữ trong cụm hiện dần đúng
 * lúc giọng đọc tới chữ đó (mốc từng chữ của giọng; giọng không có mốc thì rải đều). Áp lên kiểu phụ đề đã chọn.
 */
export function wordRevealSubs(style: EditingStyle): EditingStyle {
  const subs = style.text.subtitles
  const big = subs.style.fontSize >= 60
  return {
    ...style,
    text: {
      ...style.text,
      subtitles: {
        ...subs,
        maxLines: 1,
        // chữ to (đỏ viền trắng, hóng biến): cụm 2–4 chữ; chữ nhỏ gọn: tối đa ~6 chữ một dòng
        maxCharsPerLine: big ? Math.min(subs.maxCharsPerLine, 16) : Math.min(subs.maxCharsPerLine, 28),
        wordsPerChunk: big ? { min: 2, max: 4 } : { min: 3, max: 6 },
        reveal: 'word',
      },
    },
  }
}
