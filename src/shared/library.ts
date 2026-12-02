/**
 * THƯ VIỆN CỦA TÔI — kiểu chữ đã lưu, template (cụm clip dựng sẵn) và bộ nhận diện thương hiệu.
 * Lưu trong thư mục dữ liệu của app (không nằm trong dự án) → dùng lại cho mọi video.
 */
import { z } from 'zod'
import { fontCssById } from './fonts'
import type { TextStyle } from './schema/project'
import {
  AssetSchema,
  ClipSchema,
  TextAnimationSchema,
  TextKindSchema,
  TextStyleSchema,
  TrackRoleSchema,
  TrackTypeSchema,
  TransformSchema,
} from './schema/project'

export type LibraryKind = 'textPresets' | 'templates' | 'brands'

/** Kiểu chữ người dùng lưu lại (phông, màu, viền, nền, hiệu ứng vào/ra, vị trí) */
export const TextPresetSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  kind: TextKindSchema,
  sample: z.string(),
  style: TextStyleSchema,
  transform: TransformSchema.partial().optional(),
  animationIn: TextAnimationSchema.optional(),
  animationOut: TextAnimationSchema.optional(),
  createdAt: z.string().optional(),
})
export type TextPreset = z.infer<typeof TextPresetSchema>

/** Template: cụm clip (chữ, sticker, logo, hiệu ứng…) với thời gian tương đối, chèn lại tại đầu phát */
export const TemplateItemSchema = z.object({
  track: z.object({ type: TrackTypeSchema, role: TrackRoleSchema }),
  /** clip.start tính từ đầu template */
  clip: ClipSchema,
  asset: AssetSchema.optional(),
})
export const ClipTemplateSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  description: z.string().optional(),
  duration: z.number().nonnegative(),
  items: z.array(TemplateItemSchema),
  createdAt: z.string().optional(),
})
export type TemplateItem = z.infer<typeof TemplateItemSchema>
export type ClipTemplate = z.infer<typeof ClipTemplateSchema>

/** Phông thương hiệu: tên phông theo guideline + phông dự phòng có sẵn trong app + file phông (nếu nạp) */
export const BrandFontSchema = z.object({
  name: z.string(),
  /** id phông trong app dùng khi máy chưa có phông thương hiệu */
  fallbackId: z.string(),
  /** file .ttf/.otf/.woff đã chép vào thư viện */
  file: z.string().optional(),
  weight: z.number().int().min(100).max(900).optional(),
})
export type BrandFont = z.infer<typeof BrandFontSchema>

export const BrandLogoSchema = z.object({
  id: z.string(),
  name: z.string(),
  file: z.string(),
  /** nền phù hợp: logo màu dùng trên nền sáng, logo trắng dùng trên nền tối */
  onDark: z.boolean().optional(),
})
export type BrandLogo = z.infer<typeof BrandLogoSchema>

const HEX = z.string().regex(/^#[0-9a-fA-F]{6}$/)

export const BrandKitSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  /** màu chính, màu phụ, màu nhấn, màu chữ trên nền màu chính */
  primary: HEX,
  secondary: HEX.optional(),
  accent: HEX.optional(),
  textOnPrimary: HEX.optional(),
  /** bảng màu đầy đủ theo guideline */
  colors: z.array(z.object({ name: z.string(), hex: HEX })),
  heading: BrandFontSchema,
  body: BrandFontSchema,
  logos: z.array(BrandLogoSchema),
  slogan: z.string().optional(),
  hotline: z.string().optional(),
  website: z.string().optional(),
  /** quy tắc guideline (AI đọc khi dựng; người dùng sửa được) */
  rules: z.array(z.string()),
  /** nguồn (tên file guideline) */
  source: z.string().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
})
export type BrandKit = z.infer<typeof BrandKitSchema>

export const LIBRARY_SCHEMAS = {
  textPresets: TextPresetSchema,
  templates: ClipTemplateSchema,
  brands: BrandKitSchema,
} as const

export type LibraryItem<K extends LibraryKind> = z.infer<(typeof LIBRARY_SCHEMAS)[K]>

/** File bộ nhận diện chia sẻ được (.aibrand): kit + file logo/phông nhúng base64 */
export interface BrandFile {
  format: 'aibrand'
  version: 1
  kit: BrandKit
  files: Record<string, string>
}

/** CSS font-family cho phông thương hiệu (phông riêng trước, phông dự phòng sau) */
export function brandFontCss(f: BrandFont, fallbackCss: string): string {
  return `"${f.name}", ${fallbackCss}`
}

/** Tóm tắt bộ nhận diện thành chỉ dẫn cho AI dựng */
export function brandBrief(k: BrandKit): string {
  const lines = [
    `Thương hiệu: ${k.name}.`,
    `Màu chính ${k.primary}${k.secondary ? `, màu phụ ${k.secondary}` : ''}${k.accent ? `, màu nhấn ${k.accent}` : ''}; bảng màu: ${k.colors.map((c) => `${c.name} ${c.hex}`).join(', ')}.`,
    `Phông tiêu đề: ${k.heading.name}; phông nội dung: ${k.body.name}.`,
  ]
  if (k.slogan) lines.push(`Slogan: ${k.slogan}.`)
  if (k.hotline) lines.push(`Hotline: ${k.hotline}.`)
  if (k.website) lines.push(`Website: ${k.website}.`)
  if (k.rules.length) lines.push('Quy tắc guideline:', ...k.rules.map((r) => `- ${r}`))
  return lines.join('\n')
}

/** Kiểu chữ theo thương hiệu: tiêu đề dùng phông tiêu đề + màu chính; phụ đề dùng phông nội dung */
export function brandTextStyle(st: TextStyle, b: BrandKit, role: 'heading' | 'body'): TextStyle {
  const f = role === 'heading' ? b.heading : b.body
  const out: TextStyle = JSON.parse(JSON.stringify(st)) as TextStyle
  out.fontFamily = brandFontCss(f, fontCssById(f.fallbackId))
  if (role === 'heading') {
    if (out.background) {
      out.background.color = b.primary
      out.color = b.textOnPrimary ?? '#FFFFFF'
    } else if (out.stroke && out.stroke.width > 0) out.stroke.color = b.primary
  }
  if (out.highlight) out.highlight.color = b.primary
  return out
}
