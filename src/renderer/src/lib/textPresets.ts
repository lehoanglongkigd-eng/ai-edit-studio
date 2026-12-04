/** Kiểu chữ cài sẵn (giống "Text templates" của CapCut) + kiểu theo bộ nhận diện thương hiệu */
import type { CSSProperties } from 'react'
import type { TextPreset } from '@shared/library'
import type { TextClip, TextStyle } from '@shared/schema/project'
import { textClipFromPreset as presetToClip, textTrackRole } from '@shared/brain/text-presets'
import { ensureTrack, placeClip } from '@shared/timeline/ops'
import { editor } from '../store/editor'

// dữ liệu kiểu chữ nằm ở @shared/brain/text-presets (main cũng dùng để dựng đồ hoạ chữ)
export { BUILTIN_TEXT_PRESETS, brandTextPresets, textTrackRole } from '@shared/brain/text-presets'

/** Tạo clip chữ từ kiểu (đặt tại `start`) theo tỉ lệ khung của dự án đang mở */
export function textClipFromPreset(p: TextPreset, start: number, text?: string): TextClip {
  return presetToClip(p, start, editor().project!.settings.aspectRatio, text)
}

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
    border: st.background?.border && st.background.border.width > 0 ? `${Math.max(1, st.background.border.width * k)}px solid ${st.background.border.color}` : undefined,
    boxShadow: st.background?.shadow ? `${st.background.shadow.offsetX * k}px ${st.background.shadow.offsetY * k}px ${st.background.shadow.blur * k}px ${st.background.shadow.color}` : undefined,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    maxWidth: '100%',
    lineHeight: 1.15,
  }
}
