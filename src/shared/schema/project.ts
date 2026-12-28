/**
 * TIMELINE / PROJECT SCHEMA (v1)
 * ------------------------------------------------------------------
 * Nguồn sự thật duy nhất cho cấu trúc dự án. Từ file này sinh ra:
 *   - kiểu TypeScript (z.infer) dùng ở main, renderer, test
 *   - JSON Schema (schemas/timeline.schema.json) qua `npm run schema`
 *
 * Quy ước quan trọng:
 *   1. Thời gian là SỐ NGUYÊN micro-giây (µs). 1 giây = 1_000_000.
 *      Không phụ thuộc fps → đổi fps/đổi voice không làm lệch dữ liệu.
 *   2. Không có giới hạn trên cho thời lượng: tổng thời lượng dự án =
 *      điểm kết thúc lớn nhất của các clip (tự co giãn theo voice/kịch bản).
 *   3. Toạ độ hình học CHUẨN HOÁ 0..1 theo khung hình → cùng một dự án
 *      chuyển 16:9 ⇄ 9:16 mà bố cục vẫn hợp lý; có thể ghi đè theo tỉ lệ
 *      qua `formatOverrides`.
 *   4. Thứ tự `tracks` = thứ tự xếp lớp hình ảnh từ DƯỚI lên TRÊN.
 *   5. Mỗi clip có thể gắn `sceneId` → liên kết với phân cảnh của kịch bản
 *      để AI căn nhịp lại (reflow) khi voice thay đổi.
 */
import { z } from 'zod'
import { CapcutStyleSchema } from '../capcut-style'

export const SCHEMA_VERSION = '1.5.0'

/** Mốc thời gian (µs), số nguyên ≥ 0 */
export const TimeUs = z.number().int().min(0)
/** Thời lượng (µs) > 0 — KHÔNG có giới hạn trên */
export const DurationUs = z.number().int().min(1)

export const AspectRatioSchema = z.enum(['16:9', '9:16'])
export const FitSchema = z.enum(['cover', 'contain', 'fill'])

export const TransformSchema = z.object({
  /** Tâm theo chiều ngang, chuẩn hoá theo chiều rộng khung hình (0 = mép trái, 1 = mép phải) */
  x: z.number(),
  /** Tâm theo chiều dọc, chuẩn hoá theo chiều cao khung hình */
  y: z.number(),
  /** Hệ số phóng to so với kích thước sau khi "fit" vào khung */
  scale: z.number().positive(),
  /** Góc xoay (độ) */
  rotation: z.number(),
  opacity: z.number().min(0).max(1),
})
export const TransformPatchSchema = TransformSchema.partial()

/** Ghi đè bố cục riêng cho từng tỉ lệ khung hình (16:9 / 9:16) */
export const FormatOverrideSchema = z.object({
  fit: FitSchema.optional(),
  transform: TransformPatchSchema.optional(),
})
export const FormatOverridesSchema = z.partialRecord(AspectRatioSchema, FormatOverrideSchema)

export const TransitionTypeSchema = z.enum([
  'none',
  'fade', // hoà tan chéo (cross-dissolve)
  'dip', // mờ qua nền (dip to background)
  'slide-left',
  'slide-right',
  'slide-up',
  'slide-down',
  'wipe-left', // quét: mép lộ hình mới chạy từ phải sang trái
  'wipe-right',
  'wipe-up',
  'wipe-down',
  'circle', // mở vòng tròn từ tâm
  'zoom-in', // hình mới phóng nhẹ rồi về đúng cỡ + hoà tan
  'blur', // hình mới hiện ra từ trạng thái nhoè
  // ── v1.2: thêm chuyển cảnh ──
  'zoom-out', // hình mới từ nhỏ phóng về đúng cỡ + hoà tan
  'spin', // xoay + phóng vào
  'whip-left', // lia máy nhanh (trượt nhanh + nhoè ngang)
  'whip-right',
  'flash', // loé sáng trắng rồi hiện hình mới
  'glitch', // nhiễu số: lệch kênh màu + rung
  'diamond', // mở hình thoi từ tâm
  'iris', // mở khung chữ nhật từ tâm
  'split-h', // tách đôi ngang (mở như cửa)
  'split-v', // tách đôi dọc
  'clock', // quét kim đồng hồ
  'blinds-h', // rèm ngang
  'blinds-v', // rèm dọc
  'diag-tl', // quét chéo từ góc trên-trái
  'diag-br', // quét chéo từ góc dưới-phải
  'checker', // ô bàn cờ
  // ── v1.3: kho chuyển cảnh mở rộng (≥ 70 kiểu) ──
  'slide-ul', // trượt chéo (lên-trái / lên-phải / xuống-trái / xuống-phải)
  'slide-ur',
  'slide-dl',
  'slide-dr',
  'push-left', // đẩy: hình mới đẩy hình cũ ra khỏi khung
  'push-right',
  'push-up',
  'push-down',
  'whip-up', // lia nhanh dọc
  'whip-down',
  'zoom-blur', // phóng vào + nhoè
  'spin-back', // xoay ngược chiều
  'twirl', // xoáy nửa vòng từ nhỏ
  'pop-in', // nảy vào (phóng vượt rồi về)
  'shake', // rung lắc mạnh rồi đứng yên
  'flash-black', // chớp đen
  'burn', // loé cam kiểu cháy phim
  'rise', // nổi lên + hoà tan
  'drop', // hạ xuống + hoà tan
  'drift-left', // lướt ngang + hoà tan
  'drift-right',
  'diag-tr', // quét chéo từ góc trên-phải
  'diag-bl', // quét chéo từ góc dưới-trái
  'cross', // mở hình chữ thập
  'x-wipe', // mở hình chữ X
  'barn-h', // khép cửa ngang (từ hai mép vào)
  'barn-v', // khép cửa dọc
  'iris-out', // khép khung chữ nhật từ mép vào
  'circle-out', // khép vòng tròn từ mép vào
  'diamond-out', // khép hình thoi từ mép vào
  'clock-ccw', // quét ngược kim đồng hồ
  'fan', // quạt mở từ 12 giờ
  'windmill', // chong chóng 4 cánh
  'stripes', // sọc chéo
  'blocks', // tan ô ngẫu nhiên
  'bars-v', // thanh dọc rơi so le
  'bars-h', // thanh ngang trượt so le
  'wave-right', // quét mép gợn sóng
  'wave-down',
  'zigzag', // quét mép răng cưa
  'hexagon', // mở lục giác
  'triangle', // mở tam giác
])
/** Chuyển cảnh VÀO clip (từ clip liền trước trên cùng track) */
export const TransitionSchema = z.object({ type: TransitionTypeSchema, duration: DurationUs })

export const TextAnimationTypeSchema = z.enum(['none', 'fade', 'slide-up', 'slide-down', 'pop', 'typewriter'])
export const TextAnimationSchema = z.object({ type: TextAnimationTypeSchema, duration: DurationUs })

/** Hiệu ứng zoom/pan chậm (Ken Burns). Tâm (x, y) chuẩn hoá 0..1 */
export const KenBurnsSchema = z.object({
  fromScale: z.number().min(1),
  toScale: z.number().min(1),
  fromX: z.number().min(0).max(1),
  fromY: z.number().min(0).max(1),
  toX: z.number().min(0).max(1),
  toY: z.number().min(0).max(1),
})

export const HslBandIdSchema = z.enum(['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta'])
const HslBandSchema = z.object({ h: z.number().min(-1).max(1), s: z.number().min(-1).max(1), l: z.number().min(-1).max(1) })
/** HSL theo dải màu: tông / bão hoà / độ sáng riêng cho từng dải */
export const HslAdjustSchema = z.object({
  red: HslBandSchema.optional(),
  orange: HslBandSchema.optional(),
  yellow: HslBandSchema.optional(),
  green: HslBandSchema.optional(),
  aqua: HslBandSchema.optional(),
  blue: HslBandSchema.optional(),
  purple: HslBandSchema.optional(),
  magenta: HslBandSchema.optional(),
})

export const ColorAdjustSchema = z.object({
  brightness: z.number().min(-1).max(1),
  contrast: z.number().min(0).max(3),
  saturation: z.number().min(0).max(3),
  /** phơi sáng (stop) */
  exposure: z.number().min(-2).max(2).optional(),
  /** nhiệt độ màu: âm = lạnh, dương = ấm */
  temperature: z.number().min(-1).max(1).optional(),
  /** sắc độ: âm = xanh lá, dương = tím hồng */
  tint: z.number().min(-1).max(1).optional(),
  highlights: z.number().min(-1).max(1).optional(),
  shadows: z.number().min(-1).max(1).optional(),
  /** xoay tông màu (độ) */
  hue: z.number().min(-180).max(180).optional(),
  /** phai màu (nâng điểm đen) */
  fade: z.number().min(0).max(1).optional(),
  /** tối góc */
  vignette: z.number().min(0).max(1).optional(),
  /** điểm trắng / điểm đen (làm sáng/tối vùng sáng nhất, tối nhất) */
  whites: z.number().min(-1).max(1).optional(),
  blacks: z.number().min(-1).max(1).optional(),
  /** HSL theo dải màu */
  hsl: HslAdjustSchema.optional(),
  /** bộ lọc có sẵn đã áp (id) & cường độ */
  look: z.string().optional(),
  lookAmount: z.number().min(0).max(1).optional(),
})

/** Siêu dữ liệu AI gắn trên clip — để người dùng biết chỗ nào AI làm & học từ chỉnh sửa */
export const AiInfoSchema = z.object({
  generated: z.boolean(),
  runId: z.string().optional(),
  /** Độ tin cậy 0..1 khi AI chọn media cho cảnh này */
  confidence: z.number().min(0).max(1).optional(),
  /** Vì sao AI đặt clip này (VD: "khớp từ khoá: biển, hoàng hôn") */
  reason: z.string().optional(),
  /** Đánh dấu chỗ AI làm chưa chắc chắn → cần người dùng xem lại */
  needsReview: z.boolean().optional(),
  /** Người dùng đã chỉnh tay → không ghi đè khi AI dựng lại, dùng để học kiểu edit */
  userModified: z.boolean().optional(),
})

/** Keyframe: t tính từ ĐẦU CLIP (µs); ease áp cho đoạn bắt đầu tại keyframe này */
export const MotionTypeSchema = z.enum(['none', 'bounce', 'wobble', 'pulse', 'float', 'spin', 'shake'])
export const MotionSchema = z.object({
  type: MotionTypeSchema,
  /** nảy vào khi xuất hiện */
  pop: z.boolean().optional(),
  /** độ mạnh (1 = chuẩn) */
  amount: z.number().min(0).max(3).optional(),
})

export const KeyframeSchema = z.object({
  t: TimeUs,
  v: z.number(),
  ease: z.enum(['linear', 'ease']).optional(),
})
export const KeyframePropSchema = z.enum(['x', 'y', 'scale', 'rotation', 'opacity', 'volume'])
/** Có keyframe cho thuộc tính nào thì giá trị động thay thế giá trị tĩnh (transform / volume) */
export const KeyframesSchema = z.partialRecord(KeyframePropSchema, z.array(KeyframeSchema))

const clipBase = {
  id: z.string().min(1),
  /** Vị trí bắt đầu trên timeline (µs) */
  start: TimeUs,
  /** Thời lượng trên timeline (µs) */
  duration: DurationUs,
  /** Liên kết phân cảnh kịch bản */
  sceneId: z.string().optional(),
  name: z.string().optional(),
  enabled: z.boolean(),
  ai: AiInfoSchema.optional(),
}

const visualProps = {
  assetId: z.string().min(1),
  fit: FitSchema,
  transform: TransformSchema,
  formatOverrides: FormatOverridesSchema.optional(),
  color: ColorAdjustSchema.optional(),
  kenBurns: KenBurnsSchema.optional(),
  transitionIn: TransitionSchema.optional(),
  keyframes: KeyframesSchema.optional(),
  /** chuyển động có sẵn (sticker…): trải thành keyframe khi vẽ/xuất */
  motion: MotionSchema.optional(),
}

export const AudioFxSchema = z.enum([
  'none',
  'chipmunk',
  'kid',
  'deep',
  'monster',
  'robot',
  'echo',
  'hall',
  'underwater',
  'telephone',
  'radio',
  'megaphone',
  'lofi',
  'bass',
  'chorus',
  'vibrato',
  'tremolo',
  'clear',
  'denoise',
  'loud',
])

export const VideoClipSchema = z.object({
  ...clipBase,
  type: z.literal('video'),
  ...visualProps,
  /** Điểm vào trong file nguồn (µs) */
  sourceIn: TimeUs,
  speed: z.number().min(0.1).max(10),
  volume: z.number().min(0).max(4),
  muted: z.boolean(),
  /** Hiệu ứng âm thanh (đổi giọng, vang…) */
  audioFx: AudioFxSchema.optional(),
})

export const ImageClipSchema = z.object({
  ...clipBase,
  type: z.literal('image'),
  ...visualProps,
})

export const WordTimingSchema = z.object({
  text: z.string(),
  /** Thời gian theo FILE NGUỒN (không phải timeline) → không đổi khi cắt/di chuyển clip */
  start: TimeUs,
  end: TimeUs,
})

export const VoiceInfoSchema = z.object({
  /** Lời thoại tương ứng đoạn voice */
  text: z.string(),
  source: z.enum(['file', 'tts', 'recording']),
  tts: z
    .object({
      provider: z.string(),
      voice: z.string(),
      model: z.string().optional(),
      speed: z.number().optional(),
    })
    .optional(),
  words: z.array(WordTimingSchema).optional(),
  /** Khi một file voice phủ nhiều phân cảnh: mốc từng phân cảnh theo thời gian nguồn */
  segments: z
    .array(z.object({ sceneId: z.string(), start: TimeUs, end: TimeUs }))
    .optional(),
  /** Sửa/đổi voice → tự căn lại nhịp các clip liên quan */
  autoReflow: z.boolean(),
})

export const AudioClipSchema = z.object({
  ...clipBase,
  type: z.literal('audio'),
  assetId: z.string().min(1),
  sourceIn: TimeUs,
  speed: z.number().min(0.1).max(10),
  volume: z.number().min(0).max(4),
  muted: z.boolean(),
  fadeIn: TimeUs,
  fadeOut: TimeUs,
  voice: VoiceInfoSchema.optional(),
  /** Hiệu ứng âm thanh (đổi giọng, vang…) */
  audioFx: AudioFxSchema.optional(),
  /** Đường cong âm lượng (chỉ dùng thuộc tính 'volume') */
  keyframes: KeyframesSchema.optional(),
})

export const TextStyleSchema = z.object({
  fontFamily: z.string(),
  /** Cỡ chữ (px) quy đổi theo cạnh ngắn = 1080 → tự co giãn theo độ phân giải/tỉ lệ */
  fontSize: z.number().positive(),
  fontWeight: z.number().int().min(100).max(900),
  italic: z.boolean(),
  color: z.string(),
  align: z.enum(['left', 'center', 'right']),
  lineHeight: z.number().positive(),
  letterSpacing: z.number(),
  /** Bề rộng tối đa trước khi xuống dòng, tỉ lệ theo chiều rộng khung hình */
  maxWidth: z.number().min(0.1).max(1),
  /** (0.9) số dòng tối đa — chữ dài hơn thì bộ vẽ tự thu cỡ (đo chữ thật, tối đa còn 55%) */
  maxLines: z.number().int().min(1).max(12).optional(),
  uppercase: z.boolean(),
  stroke: z.object({ color: z.string(), width: z.number().min(0) }).optional(),
  shadow: z
    .object({ color: z.string(), blur: z.number().min(0), offsetX: z.number(), offsetY: z.number() })
    .optional(),
  background: z
    .object({
      color: z.string(),
      padding: z.number().min(0),
      radius: z.number().min(0),
      // ── v1.4: khung tít kiểu thời sự ──
      /** Viền hộp nền (px@1080) */
      border: z.object({ color: z.string(), width: z.number().min(0) }).optional(),
      /** Bóng đổ của hộp nền (khác `shadow` là bóng của chữ) */
      shadow: z.object({ color: z.string(), blur: z.number().min(0), offsetX: z.number(), offsetY: z.number() }).optional(),
    })
    .optional(),
  /** Karaoke: tô màu từng từ theo mốc lời đọc */
  highlight: z.object({ color: z.string() }).optional(),
  // ── v1.3: chữ đồ hoạ ──
  /** Gạch ngang (giá cũ). animUs > 0 = nét gạch chạy dần trong khoảng này tính từ đầu clip */
  strike: z.object({ color: z.string(), width: z.number().min(0), animUs: TimeUs.optional() }).optional(),
  /** Tô màu riêng vài từ khoá (chỉ số từ, tính theo khoảng trắng, bắt đầu từ 0) */
  emphasis: z.object({ words: z.array(z.number().int().min(0)), color: z.string() }).optional(),
})

export const TextKindSchema = z.enum(['subtitle', 'title', 'caption', 'lower-third'])

export const TextClipSchema = z.object({
  ...clipBase,
  type: z.literal('text'),
  kind: TextKindSchema,
  text: z.string(),
  style: TextStyleSchema,
  transform: TransformSchema,
  formatOverrides: FormatOverridesSchema.optional(),
  animationIn: TextAnimationSchema.optional(),
  animationOut: TextAnimationSchema.optional(),
  /** Mốc từng từ (µs, tính từ đầu clip) — cho karaoke */
  words: z.array(WordTimingSchema).optional(),
  /** Keyframe: x, y, opacity */
  keyframes: KeyframesSchema.optional(),
  // ── v1.3 ──
  /** Hiện dần: từng từ (theo `words` nếu có, không thì chia đều), từng dòng, hoặc từng mục (mỗi dòng là một mục) */
  reveal: z.object({ unit: z.enum(['word', 'line', 'item']) }).optional(),
  /** Bộ đếm số: chạy từ `from` tới `to` trong suốt clip; `text` có thể chứa {n} để chèn số */
  counter: z
    .object({ from: z.number(), to: z.number(), format: z.enum(['int', 'vnd', 'k', 'mm:ss', 'hh:mm:ss', 'days']) })
    .optional(),
})

export const EffectTypeSchema = z.enum([
  'grayscale',
  'blur',
  'vignette',
  'sepia',
  // ── v1.2 ──
  'warm',
  'cool',
  'vintage',
  'bw-contrast',
  'grain',
  'letterbox',
  'glow',
  'rgb-split',
  'vhs',
  'shake',
  // ── v1.3 ──
  'grade', // chỉnh màu toàn bài (lớp điều chỉnh) — tham số ở `color`
])
export const EffectClipSchema = z.object({
  ...clipBase,
  type: z.literal('effect'),
  effect: EffectTypeSchema,
  intensity: z.number().min(0).max(1),
  /** effect 'grade': bộ chỉnh màu áp cho mọi lớp hình nằm dưới */
  color: ColorAdjustSchema.optional(),
})

export const ClipSchema = z.discriminatedUnion('type', [
  VideoClipSchema,
  ImageClipSchema,
  AudioClipSchema,
  TextClipSchema,
  EffectClipSchema,
])

export const TrackTypeSchema = z.enum(['video', 'audio', 'text', 'effect'])
export const TrackRoleSchema = z.enum([
  'main', // track video chính (có nam châm)
  'overlay', // video/ảnh chồng lớp, footage bổ sung
  'voice',
  'music',
  'sfx',
  'subtitle',
  'title',
  'effect',
  'sticker', // sticker / ảnh trang trí nằm trên chữ
])

export const TrackSchema = z.object({
  id: z.string().min(1),
  type: TrackTypeSchema,
  role: TrackRoleSchema,
  name: z.string(),
  muted: z.boolean(),
  hidden: z.boolean(),
  locked: z.boolean(),
  volume: z.number().min(0).max(4),
  clips: z.array(ClipSchema),
})

export const AssetKindSchema = z.enum(['video', 'image', 'audio'])

export const AssetMetaSchema = z.object({
  /** µs — với video/audio */
  duration: TimeUs.optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  fps: z.number().positive().optional(),
  hasAudio: z.boolean(),
  hasVideo: z.boolean(),
  codec: z.string().optional(),
  sizeBytes: z.number().int().min(0).optional(),
})

/** Kết quả kiểm tra bản quyền nhạc */
export const MusicRightsSchema = z.object({
  /** licensed = có giấy phép dùng · copyrighted = nhạc thương mại có bản quyền · unknown = chưa rõ */
  status: z.enum(['licensed', 'copyrighted', 'unknown']),
  note: z.string(),
  /** căn cứ: giấy phép nguồn tải, thẻ trong file, tên file, nhận diện bài hát (AudD), người dùng tự đánh dấu */
  basis: z.enum(['license', 'tags', 'filename', 'fingerprint', 'manual']),
  title: z.string().optional(),
  artist: z.string().optional(),
  label: z.string().optional(),
  link: z.string().optional(),
  checkedAt: z.string(),
})

export const AssetOriginSchema = z.object({
  type: z.enum(['local', 'generated', 'stock', 'tts', 'placeholder']),
  provider: z.string().optional(),
  prompt: z.string().optional(),
  sceneId: z.string().optional(),
  sourceUrl: z.string().optional(),
  license: z.string().optional(),
  createdAt: z.string().optional(),
})

/** "Mắt Thần": kết quả đọc hiểu media (mặt người, chữ trên hình, nhãn nội dung, tiếng nói, điểm cắt) */
export const AssetEyeSchema = z.object({
  v: z.number().int(),
  /** talking = người nói (clip quay thô) · person = có người · product = sản phẩm/đồ vật · graphic = ảnh chữ/đồ hoạ
   *  · scene = cảnh · edited = video đã dựng sẵn (nhiều điểm cắt — không dùng làm voice/B-roll) */
  role: z.enum(['talking', 'person', 'product', 'graphic', 'scene', 'edited']),
  /** tỉ lệ khung hình thấy mặt người (0..1) */
  face: z.number().min(0).max(1),
  /** vùng mặt điển hình [x, y, w, h] (0..1, gốc trên-trái, theo hướng hiển thị) */
  faceBox: z.array(z.number()).length(4).optional(),
  /** tỉ lệ khung hình có người (mặt hoặc dáng người) */
  people: z.number().min(0).max(1),
  /** tỉ lệ thời gian có tiếng nói (video có âm thanh) */
  speech: z.number().min(0).max(1).optional(),
  /** số điểm cắt cảnh mỗi phút (video) */
  cutsPerMin: z.number().min(0).optional(),
  /** chữ đọc được trên hình (bao bì, thông số, mã sản phẩm…) */
  text: z.array(z.string()),
  /** nhãn nội dung (Apple Vision, tiếng Anh: people, cookware…) */
  labels: z.array(z.string()),
  /** vùng chủ thể nổi bật [x, y, w, h] */
  subject: z.array(z.number()).length(4).optional(),
  /** true = có phân tích hình bằng Apple Vision; false = chỉ tiếng nói/điểm cắt */
  native: z.boolean(),
  /** (0.9) clip quay nghiêng (cờ xoay sai): góc cần xoay để đứng thẳng, độ, dương = theo chiều kim đồng hồ */
  upright: z.union([z.literal(90), z.literal(-90), z.literal(180)]).optional(),
})

export const AssetSchema = z.object({
  id: z.string().min(1),
  kind: AssetKindSchema,
  /** Đường dẫn tuyệt đối, hoặc tương đối so với thư mục dự án (footage AI tạo) */
  path: z.string().min(1),
  name: z.string(),
  meta: AssetMetaSchema,
  origin: AssetOriginSchema,
  tags: z.array(z.string()),
  /** Mô tả nội dung (người dùng nhập hoặc AI thị giác) — dùng để khớp với kịch bản */
  description: z.string().optional(),
  eye: AssetEyeSchema.optional(),
  /** proxy xem trước: 'on' = luôn tạo bản nhẹ, 'off' = không dùng proxy cho file này */
  proxy: z.enum(['on', 'off']).optional(),
  /** bản quyền nhạc (âm thanh) */
  rights: MusicRightsSchema.optional(),
})

export const DirectiveTypeSchema = z.enum(['footage', 'image', 'video', 'text', 'music', 'note'])
export const DirectiveSchema = z.object({ type: DirectiveTypeSchema, value: z.string() })

export const SceneSchema = z.object({
  id: z.string().min(1),
  index: z.number().int().min(0),
  title: z.string().optional(),
  /** Lời thoại (đọc thành voice) */
  narration: z.string(),
  /** Mô tả hình ảnh mong muốn (từ chỉ dẫn kịch bản hoặc AI suy luận) */
  visual: z.string().optional(),
  /** Prompt tiếng Anh cho AI tạo ảnh/video */
  visualPrompt: z.string().optional(),
  keywords: z.array(z.string()),
  directives: z.array(DirectiveSchema),
  mood: z.string().optional(),
  start: TimeUs,
  duration: DurationUs,
  /** Nguồn của thời lượng: theo file voice, căn bằng ASR, TTS, ước lượng tốc độ đọc, hay chỉnh tay */
  timingSource: z.enum(['voice-file', 'voice-aligned', 'tts', 'estimated', 'manual']),
})

export const MarkerSchema = z.object({
  id: z.string().min(1),
  time: TimeUs,
  label: z.string(),
  kind: z.enum(['review', 'note', 'scene']),
  color: z.string().optional(),
})

export const GenerationInfoSchema = z.object({
  runId: z.string(),
  startedAt: z.string(),
  finishedAt: z.string().optional(),
  styleId: z.string(),
  styleVersion: z.number().int(),
  providers: z.record(z.string(), z.string()),
  warnings: z.array(z.string()),
  stats: z.record(z.string(), z.number()),
  /** chủ đề video (montage: AI tự nhận ra) */
  topic: z.string().optional(),
  /** v1.3: bộ não dựng — ai quyết định, chi phí, nơi lưu EDL/báo cáo (tương đối so với thư mục dự án) */
  brain: z
    .object({
      by: z.enum(['claude', 'heuristic', 'template']),
      costUsd: z.number().min(0).optional(),
      edlFile: z.string().optional(),
      reportFile: z.string().optional(),
    })
    .optional(),
})

export const ProjectSettingsSchema = z.object({
  aspectRatio: AspectRatioSchema,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  fps: z.number().positive().max(120),
  sampleRate: z.number().int().positive(),
  background: z.string(),
  /** 'auto' = thời lượng theo nội dung (voice/kịch bản). 'fixed' chỉ khi người dùng tự chọn. */
  durationMode: z.enum(['auto', 'fixed']),
  fixedDuration: DurationUs.optional(),
  /** Bộ nhận diện thương hiệu đang dùng cho video này (id trong thư viện) */
  brandId: z.string().optional(),
  /** (0.9.8) thư mục lưu video chọn ngay lúc tạo dự án → Xuất ra «<thư mục>/<tên dự án>.mp4», Lưu dự án gợi ý cùng chỗ */
  exportDir: z.string().optional(),
})

/** (0.17) một nhãn dán trong kho CapCut của người dùng, dán lên hình ở một lúc; chỉ có trong dự án CapCut, bản xem trong app không vẽ */
export const StickerPlaceSchema = z.object({
  /** mã trong kho CapCut */
  id: z.string(),
  name: z.string(),
  start: TimeUs,
  duration: DurationUs,
  /** tâm hình (0–1 của khung) */
  x: z.number(),
  y: z.number(),
  /** bề ngang hình so với bề ngang khung */
  width: z.number().positive(),
  /** độ, chiều kim đồng hồ */
  rotation: z.number(),
  flip: z.boolean().optional(),
  /** chữ nào trong lời khiến app dán nhãn này */
  why: z.string().optional(),
})
export type StickerPlace = z.infer<typeof StickerPlaceSchema>

export const ProjectSchema = z.object({
  schemaVersion: z.string(),
  id: z.string().min(1),
  name: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  settings: ProjectSettingsSchema,
  style: z.object({ id: z.string(), name: z.string(), version: z.number().int() }).optional(),
  source: z
    .object({
      scriptPath: z.string().optional(),
      scriptText: z.string().optional(),
      mediaFolders: z.array(z.string()),
      voicePaths: z.array(z.string()),
    })
    .optional(),
  scenes: z.array(SceneSchema),
  assets: z.array(AssetSchema),
  tracks: z.array(TrackSchema),
  markers: z.array(MarkerSchema),
  generation: GenerationInfoSchema.optional(),
  /** 1.5 — phông tải thêm mà dự án dùng (Google Fonts): mở trên máy chưa có → hỏi «Bạn có muốn tải không?» */
  fonts: z.array(z.object({ family: z.string(), source: z.literal('google') })).optional(),
  /** (0.10) «mẫu của tôi» đã áp: lúc sang CapCut gắn đúng phông, hiệu ứng chữ, chuyển cảnh; `families` = phông app của chữ đã đổi kiểu */
  capcut: z.object({ style: CapcutStyleSchema, families: z.array(z.string()) }).optional(),
  stickers: z.array(StickerPlaceSchema).optional(),
})

export type AspectRatio = z.infer<typeof AspectRatioSchema>
export type Fit = z.infer<typeof FitSchema>
export type Transform = z.infer<typeof TransformSchema>
export type FormatOverride = z.infer<typeof FormatOverrideSchema>
export type TransitionType = z.infer<typeof TransitionTypeSchema>
export type Transition = z.infer<typeof TransitionSchema>
export type TextAnimationType = z.infer<typeof TextAnimationTypeSchema>
export type TextAnimation = z.infer<typeof TextAnimationSchema>
export type KenBurns = z.infer<typeof KenBurnsSchema>
export type Keyframe = z.infer<typeof KeyframeSchema>
export type KeyframeProp = z.infer<typeof KeyframePropSchema>
export type Keyframes = z.infer<typeof KeyframesSchema>
export type ColorAdjust = z.infer<typeof ColorAdjustSchema>
export type MotionType = z.infer<typeof MotionTypeSchema>
export type Motion = z.infer<typeof MotionSchema>
export type AiInfo = z.infer<typeof AiInfoSchema>
export type VideoClip = z.infer<typeof VideoClipSchema>
export type ImageClip = z.infer<typeof ImageClipSchema>
export type WordTiming = z.infer<typeof WordTimingSchema>
export type VoiceInfo = z.infer<typeof VoiceInfoSchema>
export type AudioClip = z.infer<typeof AudioClipSchema>
export type TextStyle = z.infer<typeof TextStyleSchema>
export type TextKind = z.infer<typeof TextKindSchema>
export type TextClip = z.infer<typeof TextClipSchema>
export type EffectType = z.infer<typeof EffectTypeSchema>
export type EffectClip = z.infer<typeof EffectClipSchema>
export type Clip = z.infer<typeof ClipSchema>
export type ClipType = Clip['type']
export type VisualClip = VideoClip | ImageClip
export type SourcedClip = VideoClip | AudioClip
export type TrackType = z.infer<typeof TrackTypeSchema>
export type TrackRole = z.infer<typeof TrackRoleSchema>
export type AudioFxType = z.infer<typeof AudioFxSchema>
export type Track = z.infer<typeof TrackSchema>
export type AssetKind = z.infer<typeof AssetKindSchema>
export type AssetMeta = z.infer<typeof AssetMetaSchema>
export type AssetOrigin = z.infer<typeof AssetOriginSchema>
export type MusicRights = z.infer<typeof MusicRightsSchema>
export type HslAdjust = z.infer<typeof HslAdjustSchema>
export type HslBandId = z.infer<typeof HslBandIdSchema>
export type Asset = z.infer<typeof AssetSchema>
export type AssetEye = z.infer<typeof AssetEyeSchema>
export type Directive = z.infer<typeof DirectiveSchema>
export type DirectiveType = z.infer<typeof DirectiveTypeSchema>
export type Scene = z.infer<typeof SceneSchema>
export type Marker = z.infer<typeof MarkerSchema>
export type GenerationInfo = z.infer<typeof GenerationInfoSchema>
export type ProjectSettings = z.infer<typeof ProjectSettingsSchema>
export type Project = z.infer<typeof ProjectSchema>

/** Loại clip được phép trên từng loại track */
export const TRACK_CLIP_TYPES: Record<TrackType, ClipType[]> = {
  video: ['video', 'image'],
  audio: ['audio'],
  text: ['text'],
  effect: ['effect'],
}

export const isVisualClip = (c: Clip): c is VisualClip => c.type === 'video' || c.type === 'image'
export const isSourcedClip = (c: Clip): c is SourcedClip => c.type === 'video' || c.type === 'audio'

/** Parse + kiểm tra dữ liệu (ném lỗi nếu sai cấu trúc) */
export function parseProject(data: unknown): Project {
  return ProjectSchema.parse(data)
}

/** Kiểm tra tính toàn vẹn ngoài cấu trúc: id trùng, tham chiếu asset, loại clip/track, chồng lấn */
export function validateProjectIntegrity(p: Project): { errors: string[]; warnings: string[] } {
  const errors: string[] = []
  const warnings: string[] = []
  const ids = new Set<string>()
  const assetIds = new Set(p.assets.map((a) => a.id))
  const sceneIds = new Set(p.scenes.map((s) => s.id))
  const seen = (id: string, what: string): void => {
    if (ids.has(id)) errors.push(`Trùng id ${what}: ${id}`)
    ids.add(id)
  }
  p.assets.forEach((a) => seen(a.id, 'asset'))
  p.scenes.forEach((s) => seen(s.id, 'scene'))
  for (const t of p.tracks) {
    seen(t.id, 'track')
    const sorted = [...t.clips].sort((a, b) => a.start - b.start)
    for (let i = 0; i < sorted.length; i++) {
      const c = sorted[i]
      seen(c.id, 'clip')
      if (!TRACK_CLIP_TYPES[t.type].includes(c.type)) {
        errors.push(`Clip ${c.id} (${c.type}) không hợp lệ trên track ${t.name} (${t.type})`)
      }
      if ('assetId' in c && !assetIds.has(c.assetId)) {
        errors.push(`Clip ${c.id} tham chiếu asset không tồn tại: ${c.assetId}`)
      }
      if (c.sceneId && !sceneIds.has(c.sceneId)) {
        warnings.push(`Clip ${c.id} gắn phân cảnh không tồn tại: ${c.sceneId}`)
      }
      const next = sorted[i + 1]
      if (next && c.start + c.duration > next.start + 1) {
        warnings.push(`Clip ${c.id} chồng lấn ${next.id} trên track ${t.name}`)
      }
    }
  }
  return { errors, warnings }
}
