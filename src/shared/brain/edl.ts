/**
 * EDL — "bảng quyết định dựng": hợp đồng trung tâm giữa BỘ NÃO (Claude hoặc offline) và TRÌNH DỰNG.
 * Bộ não chỉ quyết định: lấy đoạn nào, đặt chữ gì, hiệu ứng gì, ở đâu. Trình dựng (tất định) biến nó
 * thành timeline. Thời gian = GIÂY; `src.in/out` theo file gốc, offset/dur theo timeline.
 */
import { z } from 'zod'
import { BoxToneSchema } from '../box-tones'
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
  /** thanh tít kiểu bản tin (khối màu brand + dòng phụ) */
  z.object({ kind: z.literal('lowerthird'), title: z.string(), sub: z.string().optional() }),
  /** khung tít kiểu thời sự / hóng biến: nhãn đỏ (VD «CHẤN ĐỘNG») đè lên hộp trắng viền đậm chữ đỏ */
  z.object({ kind: z.literal('newscard'), kicker: z.string().optional(), headline: z.string() }),
  /**
   * box tin tức cố định (0.9, Mẫu nhanh): nhãn chữ đỏ nền trắng + hộp trắng bo góc viền đen dày, bóng đỏ lệch không mờ,
   * chữ đỏ in hoa viền trắng 3–4 dòng (tự thu cỡ cho vừa)
   */
  z.object({
    kind: z.literal('newsbox'),
    kicker: z.string().optional(),
    headline: z.string(),
    /** (0.13) hộp nhỏ ≤ 2 dòng cho tít từng ý của mẫu Kiến thức / Beauty */
    compact: z.boolean().optional(),
    /** (0.13) 'soft' = tông hồng nâu của Beauty; bỏ trống = đỏ đen như kênh tin. (0.18) thêm vài bộ màu cho các mẫu có sẵn */
    tone: BoxToneSchema.optional(),
  }),
  /** chữ tóm ý 2 dòng: dòng 1 trắng viền đen, dòng 2 màu chính to hơn (dòng 1 có "|" thì tự tách) */
  z.object({ kind: z.literal('punch'), line1: z.string(), line2: z.string().optional() }),
  /** (0.10) tít một ý của mẫu Kiến thức / Beauty: nhãn nhỏ («BÍ QUYẾT 1») + tít ≤ 2 dòng, viền đậm cùng tông */
  z.object({ kind: z.literal('pointcard'), tone: z.enum(['knowledge', 'beauty']), /** tít mở đầu: chữ màu viền trắng cho nổi */ hook: z.boolean().optional(), label: z.string().optional(), title: z.string() }),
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
  /** nhân âm lượng tiếng gốc (cân lời thật ngang giọng AI) */
  gain: z.number().min(0).max(4).optional(),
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
  /** tốc độ phát (0.5 = quay chậm 2×) — bỏ trống = 1 */
  speed: z.number().min(0.25).max(1).optional(),
  /** (0.10) chuyển cảnh vào shot này (Mẫu nhanh đặt ở đầu mỗi ý) */
  transitionIn: TransitionTypeSchema.optional(),
  why: z.string().optional(),
})
export type EdlBroll = z.infer<typeof EdlBrollSchema>

/** 'low' (0.17) = chỗ của phụ đề, cho video chỉ có nhạc và chữ */
export const GraphicSlotSchema = z.enum(['auto', 'top', 'middle', 'lower', 'low'])
export const EdlGraphicSchema = z.object({
  id: z.string(),
  graphic: GraphicSchema,
  anchor: AnchorSchema,
  /** bỏ trống = tới hết câu/cảnh */
  dur: z.number().positive().optional(),
  slot: GraphicSlotSchema,
  /** lấy từ cột chữ của kịch bản (true) hay bộ não tự thêm */
  fromScript: z.boolean(),
  /** 'video' = hiện từ mốc neo tới HẾT VIDEO (box tin tức cố định), không cắt theo cảnh */
  span: z.enum(['scene', 'video']).optional(),
})
export type EdlGraphic = z.infer<typeof EdlGraphicSchema>

export const FxKindSchema = z.enum([
  'punch-in',
  'flash',
  'shake',
  'whoosh',
  'pop',
  'swoosh',
  'riser',
  'riser-short',
  'hit',
  'boom',
  'cine-hit',
  'bass-drop',
  'ding',
  'punch',
  'whoosh-deep',
  'tape-stop',
  'glitch',
  'heartbeat',
  'drum-roll',
  // 0.9.3: thêm tiếng cho sinh động (xoay vòng ở điểm cắt / chữ hiện)
  'whoosh-double',
  'swipe',
  'zoom',
  'bubble',
  'tap',
  'sparkle',
  // 0.9.4: tiếng theo NỘI DUNG lời đọc (giá → ka-ching, cảnh báo → còi…) — xem shared/templates/sfx-cues.ts
  'cash',
  'coin',
  'alarm',
  'wrong',
  'ticktock',
  'notify',
  'shutter',
  'drop',
  // 0.17: thêm tiếng cho mỗi chỗ một khác — xem shared/templates/sfx-plan.ts
  'page',
  'reverse',
  'success',
  'typing',
  'click',
  'message',
  'level-up',
  'chime',
  'gong',
  'magic',
  'tada',
  'swell',
  'water-drop',
  'wind',
  'applause',
])
export type FxKind = z.infer<typeof FxKindSchema>
/** fx là tiếng (SFX) — id trùng id trong src/shared/sfx.ts */
export const SOUND_FX: readonly FxKind[] = ['whoosh', 'pop', 'swoosh', 'riser', 'riser-short', 'hit', 'boom', 'cine-hit', 'bass-drop', 'ding', 'punch', 'whoosh-deep', 'tape-stop', 'glitch', 'heartbeat', 'drum-roll', 'whoosh-double', 'swipe', 'zoom', 'bubble', 'tap', 'sparkle', 'cash', 'coin', 'alarm', 'wrong', 'ticktock', 'notify', 'shutter', 'drop', 'page', 'reverse', 'success', 'typing', 'click', 'message', 'level-up', 'chime', 'gong', 'magic', 'tada', 'swell', 'water-drop', 'wind', 'applause']
/** (0.9.3) tiếng "vút" ở điểm cắt — xoay vòng cho đỡ nhàm (whoosh vẫn chiếm nửa) */
export const CUT_SFX: readonly FxKind[] = ['whoosh', 'swipe', 'whoosh', 'whoosh-double', 'whoosh', 'zoom']
/** (0.9.3) tiếng khi chữ hiện ra — xoay vòng */
export const TEXT_SFX: readonly FxKind[] = ['swoosh', 'pop', 'swoosh', 'bubble']
/** tiếng mở màn hook (Claude chọn theo không khí hook) */
export const HOOK_SFX = ['hit', 'boom', 'cine-hit', 'bass-drop', 'whoosh-deep', 'tape-stop', 'glitch', 'heartbeat', 'drum-roll'] as const satisfies readonly FxKind[]
export type HookSfx = (typeof HOOK_SFX)[number]
export const isSoundFx = (k: FxKind): boolean => SOUND_FX.includes(k)
/** riser: tiếng dâng KẾT THÚC đúng điểm neo (bắt đầu sớm bằng độ dài file) */
export const ENDS_AT_ANCHOR: readonly FxKind[] = ['riser', 'riser-short', 'reverse', 'swell']
/** (0.17) tiếng lướt qua: chỗ TO NHẤT của tiếng trùng điểm neo; các tiếng khác thì chỗ bắt đầu kêu trùng điểm neo */
export const PASSES_ANCHOR: readonly FxKind[] = ['whoosh', 'swoosh', 'whoosh-double', 'swipe', 'zoom', 'whoosh-deep', 'page', 'wind']
/** (0.17) tiếng nhỏ nhẹ: để thấp hơn các tiếng nện */
export const SOFT_SFX: readonly FxKind[] = ['whoosh', 'swoosh', 'pop', 'ding', 'whoosh-double', 'swipe', 'zoom', 'bubble', 'tap', 'sparkle', 'page', 'success', 'typing', 'click', 'message', 'level-up', 'chime', 'magic', 'tada', 'water-drop', 'wind', 'applause']
export const EdlFxSchema = z.object({
  kind: FxKindSchema,
  anchor: AnchorSchema,
  dur: z.number().positive().optional(),
  /** độ to SFX (1 = chuẩn) */
  gain: z.number().min(0).max(2).optional(),
  /** (0.17) một loại tiếng có nhiều bài thu trong kho CapCut: lấy bài thứ mấy (vượt số bài thì quay vòng) */
  pick: z.number().int().min(0).optional(),
})
export type EdlFx = z.infer<typeof EdlFxSchema>
/** (0.17) khoá của một file tiếng: loại tiếng, kèm bài thu nếu có chọn */
export const soundKey = (f: Pick<EdlFx, 'kind' | 'pick'>): string => (f.pick === undefined ? f.kind : `${f.kind}#${f.pick}`)

export const SceneStatusSchema = z.enum(['ok', 'partial', 'not_shot'])
export const EdlSceneSchema = z.object({
  sceneId: z.string(),
  status: SceneStatusSchema,
  aroll: z.array(EdlArollSchema),
  /** câu voice-over (tiếng không hình) — B-roll phủ kín; thiếu = [] (edl.json cũ) */
  vo: z.array(EdlVoSchema).default([]),
  /** cảnh không có lời (cả host lẫn voice): độ dài dựng bằng B-roll + chữ (giây) */
  fillSec: z.number().positive().optional(),
  /** độ dài CỐ ĐỊNH của cảnh (giây, Mẫu nhanh) — cảnh dài đúng chừng này (không ngắn hơn phần lời), bỏ giới hạn lấp 2–8s */
  lengthSec: z.number().positive().max(600).optional(),
  /** false = không phụ đề cho lời của cảnh này (vd. hook đã có tít chạy theo chữ) */
  subtitles: z.boolean().optional(),
  /** (0.13) phụ đề chỉ hiện từ giây này của cảnh (trước đó hộp tít đang nói thay) */
  subtitlesFrom: z.number().min(0).optional(),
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

/** Nhạc nền theo EDL. Mặc định: phát từ đầu bài, lặp nếu thiếu, mức = style × gain. */
export const EdlMusicSchema = z.object({
  mediaId: z.string(),
  gain: z.number().min(0).max(2),
  duck: z.boolean(),
  /** điểm vào bài (giây nguồn) */
  in: z.number().min(0).optional(),
  /** các đoạn nguồn phát nối tiếp từ đầu video (canh nhạc / lặp theo ô nhịp) — có thì bỏ qua `in` */
  segments: z.array(z.object({ in: z.number().min(0), out: z.number().min(0) })).max(64).optional(),
  /** mức nhạc tuyệt đối 0..1 (đè mức của kiểu edit) */
  volume: z.number().min(0).max(1).optional(),
  /** mức nhạc theo đoạn: tại giây `at` của video, nhân mức với `gain` (nội suy tuyến tính giữa các mốc) */
  keys: z.array(z.object({ at: z.number().min(0), gain: z.number().min(0).max(2) })).max(64).optional(),
  fadeInSec: z.number().min(0).max(10).optional(),
  fadeOutSec: z.number().min(0).max(10).optional(),
})
export type EdlMusic = z.infer<typeof EdlMusicSchema>

export const EdlSchema = z.object({
  v: z.literal(1),
  by: z.enum(['claude', 'heuristic', 'template']),
  /** dựng bằng Mẫu nhanh: mẫu nào, job nào, bản thứ mấy, seed (dựng lại y hệt) */
  template: z.object({ id: z.string(), jobId: z.string().optional(), variant: z.number().int().optional(), seed: z.number().int().optional() }).optional(),
  scriptHash: z.string(),
  indexHash: z.string(),
  aspect: AspectRatioSchema,
  scenes: z.array(EdlSceneSchema),
  subtitles: z.object({ on: z.boolean(), mode: z.enum(['line', 'karaoke']) }),
  music: EdlMusicSchema.optional(),
  grade: GradeSchema.optional(),
  notes: z.array(z.string()),
})
export type Edl = z.infer<typeof EdlSchema>

export const newEdlId = (prefix: string, n: number): string => `${prefix}${n}`
