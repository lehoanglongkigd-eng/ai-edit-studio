/**
 * SCRIPT SPEC — kịch bản sau khi app "đọc hiểu".
 *  - lines: câu thoại phải nói (cột "Lời thoại Host") — phần CHÍNH để cắt đối chiếu lần quay
 *  - screenTexts: chữ trên màn hình đã phân loại (giá, mã SP, ngày giờ, CTA…)
 *  - visual: cột "Hình ảnh/Diễn xuất" — mẫu diễn xuất, cách sản phẩm hiện ra, ý đồ hiệu ứng
 */
import { z } from 'zod'

export const EffectIntentSchema = z.enum([
  'punch-in', // phóng cận mặt host nhấn câu
  'zoom-product', // zoom vào sản phẩm
  'product-reveal', // sản phẩm hiện ra (nảy/trượt vào)
  'strike-price', // gạch giá cũ → giá mới
  'countdown', // đếm ngược / đếm số
  'reveal-word', // chữ hiện theo từng từ lời đọc
  'reveal-line', // chữ hiện từng dòng
  'logo-end', // logo / thẻ kết
  'flash',
  'shake',
  'whoosh',
  'pop',
])
export type EffectIntent = z.infer<typeof EffectIntentSchema>

export const ScreenTextKindSchema = z.enum(['price', 'code', 'datetime', 'cta', 'headline', 'list', 'voucher', 'countdown', 'keyword'])
export type ScreenTextKind = z.infer<typeof ScreenTextKindSchema>

export const ScreenTextSchema = z.object({
  /** chữ gốc trong kịch bản */
  raw: z.string(),
  kind: ScreenTextKindSchema,
  /** headline / cta / keyword: nội dung hiển thị */
  text: z.string().optional(),
  /** price: tên/nhãn sản phẩm (vd "Máy làm sữa hạt"), giá cũ & mới (VND) */
  label: z.string().optional(),
  oldPrice: z.number().optional(),
  newPrice: z.number().optional(),
  /** code: mã sản phẩm */
  code: z.string().optional(),
  /** datetime */
  date: z.string().optional(),
  time: z.string().optional(),
  /** list / voucher */
  items: z.array(z.string()).optional(),
  /** câu thoại mà chữ này đi kèm (nếu xác định được) */
  lineId: z.string().optional(),
})
export type ScreenText = z.infer<typeof ScreenTextSchema>

export const SpecLineSchema = z.object({
  /** "s3.l2" */
  id: z.string(),
  text: z.string(),
  /** mã sản phẩm nhắc trong câu */
  codes: z.array(z.string()),
  /** con số (giá, giờ…) đã chuẩn hoá từ chữ/số trong câu */
  numbers: z.array(z.number()),
  /**
   * cách nói: 'host' = host nói trước máy (cắt từ clip quay) · 'vo' = voice đọc thuyết minh (file thu / AI đọc)
   * · 'auto' / bỏ trống = host nếu tìm được lần quay, không thì voice
   */
  delivery: z.enum(['host', 'vo', 'auto']).optional(),
})
export type SpecLine = z.infer<typeof SpecLineSchema>
export type LineDelivery = NonNullable<SpecLine['delivery']>
/** cách nói thực tế của câu ('auto' khi bỏ trống) */
export const deliveryOf = (l: Pick<SpecLine, 'delivery'>): LineDelivery => l.delivery ?? 'auto'

export const SpecVisualSchema = z.object({
  raw: z.string(),
  /** ghi chú diễn xuất (biểu cảm, động tác) */
  acting: z.array(z.string()),
  /** sản phẩm xuất hiện thế nào */
  productAppearance: z.string().optional(),
  intents: z.array(EffectIntentSchema),
})

export const SpecSceneSchema = z.object({
  /** "s1", "s2"… */
  id: z.string(),
  index: z.number().int().min(0),
  /** nhãn cảnh trong kịch bản ("Cảnh 1", "Mở đầu"…) */
  label: z.string(),
  /** gợi ý thời lượng/thời điểm trong kịch bản ("0-3s") */
  timeHint: z.string().optional(),
  targetSec: z.number().positive().optional(),
  lines: z.array(SpecLineSchema),
  screenTexts: z.array(ScreenTextSchema),
  visual: SpecVisualSchema,
  productCodes: z.array(z.string()),
  notes: z.array(z.string()),
})
export type SpecScene = z.infer<typeof SpecSceneSchema>

export const LintSchema = z.object({
  sceneId: z.string().optional(),
  severity: z.enum(['error', 'warn', 'info']),
  code: z.string(),
  message: z.string(),
})
export type ScriptLint = z.infer<typeof LintSchema>

export const ScriptSpecSchema = z.object({
  v: z.literal(1),
  title: z.string().optional(),
  source: z.enum(['table', 'text']),
  /** cột nào được hiểu là gì (bảng) */
  columns: z.record(z.string(), z.string()).optional(),
  scenes: z.array(SpecSceneSchema),
  lint: z.array(LintSchema),
  /** đã được Claude đọc hiểu bổ sung */
  interpreted: z.boolean(),
  hash: z.string(),
  /** lời dặn cách edit người dùng gõ trong hộp Dựng — Claude đạo diễn làm theo (cả khi «Sửa bằng lời» sau đó) */
  editNotes: z.string().optional(),
})
export type ScriptSpec = z.infer<typeof ScriptSpecSchema>

export const allLines = (spec: ScriptSpec): SpecLine[] => spec.scenes.flatMap((s) => s.lines)
export const sceneOfLine = (spec: ScriptSpec, lineId: string): SpecScene | undefined => spec.scenes.find((s) => s.lines.some((l) => l.id === lineId))
