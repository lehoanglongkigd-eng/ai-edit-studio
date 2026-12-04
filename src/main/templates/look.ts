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
