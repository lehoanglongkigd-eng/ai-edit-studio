/**
 * EDL — "bảng quyết định dựng": hợp đồng trung tâm giữa BỘ NÃO (Claude hoặc offline) và TRÌNH DỰNG.
 * Bộ não chỉ quyết định: lấy đoạn nào, đặt chữ gì, hiệu ứng gì, ở đâu. Trình dựng (tất định) biến nó
 * thành timeline. Thời gian = GIÂY; `src.in/out` theo file gốc, offset/dur theo timeline.
 */
import { z } from 'zod'
import { AspectRatioSchema, TransitionTypeSchema } from '../schema/project'

export const SrcSchema = z.object({
  mediaId: z.string(),
  in: z.number().min(0),
  out: z.number().min(0),
})
export type Src = z.infer<typeof SrcSchema>

/** Neo một sự kiện: theo câu thoại (từ thứ `word` của câu, lệch `offset` giây) hoặc theo cảnh (offset âm = tính từ cuối cảnh) */
export const AnchorSchema = z.discriminatedUnion('at', [
  z.object({ at: z.literal('line'), lineId: z.string(), word: z.number().int().min(0).optional(), offset: z.number().optional() }),
  z.object({ at: z.literal('scene'), offset: z.number() }),
])
export type Anchor = z.infer<typeof AnchorSchema>

export const GraphicSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('headline'), text: z.string() }),
  z.object({ kind: z.literal('price'), label: z.string().optional(), old: z.number().optional(), new: z.number(), code: z.string().optional() }),
  z.object({ kind: z.literal('code'), code: z.string(), label: z.string().optional() }),
  z.object({ kind: z.literal('datetime'), date: z.string(), time: z.string().optional() }),
  z.object({ kind: z.literal('cta'), text: z.string() }),
  z.object({ kind: z.literal('list'), items: z.array(z.string()).min(1), reveal: z.enum(['item', 'all']) }),
  z.object({ kind: z.literal('voucher'), values: z.array(z.string()).min(1) }),
  z.object({ kind: z.literal('countdown'), from: z.number(), to: z.number(), unit: z.enum(['sec', 'days', 'hms']) }),
  z.object({ kind: z.literal('keyword'), text: z.string(), reveal: z.enum(['word', 'line', 'none']) }),
  z.object({ kind: z.literal('endcard'), text: z.string().optional(), logo: z.boolean() }),
])
export type Graphic = z.infer<typeof GraphicSchema>
export type GraphicKind = Graphic['kind']

export const EdlArollSchema = z.object({
  id: z.string(),
  /** câu kịch bản mà đoạn này nói */
  lineIds: z.array(z.string()),
  src: SrcSchema,
  /** phóng cố định (punch-in) 1..1.4 */
  zoom: z.number().min(1).max(1.4).optional(),
  why: z.string().optional(),
})
export type EdlAroll = z.infer<typeof EdlArollSchema>

/**
 * VOICE-OVER: câu đọc thuyết minh — chỉ lấy TIẾNG (file voice thu / voice AI / tiếng của file host),
 * hình là B-roll phủ kín đoạn này. Xếp nối tiếp với A-roll theo thứ tự câu trong cảnh.
 */
export const EdlVoSchema = z.object({
  id: z.string(),
  /** câu kịch bản mà đoạn tiếng này đọc */
  lineIds: z.array(z.string()),
  src: SrcSchema,
  why: z.string().optional(),
})
export type EdlVo = z.infer<typeof EdlVoSchema>

export const BrollMotionSchema = z.enum(['none', 'push-in', 'kenburns', 'zoom-product'])
export const EdlBrollSchema = z.object({
  id: z.string(),
  src: SrcSchema,
  anchor: AnchorSchema,
  /** thời lượng trên timeline (giây) */
  dur: z.number().positive(),
  motion: BrollMotionSchema,
  why: z.string().optional(),
})
export type EdlBroll = z.infer<typeof EdlBrollSchema>

export const GraphicSlotSchema = z.enum(['auto', 'top', 'middle', 'lower'])
export const EdlGraphicSchema = z.object({
  id: z.string(),
  graphic: GraphicSchema,
  anchor: AnchorSchema,
  /** bỏ trống = tới hết câu/cảnh */
  dur: z.number().positive().optional(),
  slot: GraphicSlotSchema,
  /** lấy từ cột chữ của kịch bản (true) hay bộ não tự thêm */
  fromScript: z.boolean(),
})
export type EdlGraphic = z.infer<typeof EdlGraphicSchema>

export const FxKindSchema = z.enum(['punch-in', 'flash', 'shake', 'whoosh', 'pop'])
export const EdlFxSchema = z.object({ kind: FxKindSchema, anchor: AnchorSchema, dur: z.number().positive().optional() })
export type EdlFx = z.infer<typeof EdlFxSchema>

export const SceneStatusSchema = z.enum(['ok', 'partial', 'not_shot'])
export const EdlSceneSchema = z.object({
  sceneId: z.string(),
  status: SceneStatusSchema,
  aroll: z.array(EdlArollSchema),
  /** câu voice-over (tiếng không hình) — B-roll phủ kín; thiếu = [] (edl.json cũ) */
  vo: z.array(EdlVoSchema).default([]),
  /** cảnh không có lời (cả host lẫn voice): độ dài dựng bằng B-roll + chữ (giây) */
  fillSec: z.number().positive().optional(),
  broll: z.array(EdlBrollSchema),
  graphics: z.array(EdlGraphicSchema),
  fx: z.array(EdlFxSchema),
  transitionIn: TransitionTypeSchema.optional(),
  why: z.string().optional(),
})
export type EdlScene = z.infer<typeof EdlSceneSchema>

export const GradeSchema = z.object({
  /** id bộ lọc có sẵn (COLOR_LOOKS) */
  look: z.string().optional(),
  /** cường độ bộ lọc 0..1 */
  amount: z.number().min(0).max(1),
  adjust: z
    .object({
      brightness: z.number().min(-1).max(1).optional(),
      contrast: z.number().min(0).max(3).optional(),
      saturation: z.number().min(0).max(3).optional(),
      temperature: z.number().min(-1).max(1).optional(),
    })
    .optional(),
  /** tự cân sáng/cân trắng từng clip trước khi áp màu chung */
  autoBalance: z.boolean(),
  /** khớp màu theo clip mẫu của kiểu edit */
  matchRef: z.boolean(),
})
export type Grade = z.infer<typeof GradeSchema>

export const EdlSchema = z.object({
  v: z.literal(1),
  by: z.enum(['claude', 'heuristic']),
  scriptHash: z.string(),
  indexHash: z.string(),
  aspect: AspectRatioSchema,
  scenes: z.array(EdlSceneSchema),
  subtitles: z.object({ on: z.boolean(), mode: z.enum(['line', 'karaoke']) }),
  music: z.object({ mediaId: z.string(), gain: z.number().min(0).max(2), duck: z.boolean() }).optional(),
  grade: GradeSchema.optional(),
  notes: z.array(z.string()),
})
export type Edl = z.infer<typeof EdlSchema>

export const newEdlId = (prefix: string, n: number): string => `${prefix}${n}`
