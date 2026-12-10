/**
 * EDITING STYLE ("Kiểu edit") — bộ quy tắc AI dùng khi dựng tự động.
 * Mỗi kiểu edit quy định: nhịp cắt, chuyển cảnh/hiệu ứng, chữ/phụ đề, âm thanh,
 * mức chèn footage bổ sung, và các quy tắc dạng câu chữ cho LLM.
 * Kiểu edit "học dần": từ dự án người dùng đã sửa, từ video tham chiếu, hoặc nhập file quy tắc.
 */
import { z } from 'zod'
import {
  AspectRatioSchema,
  EffectTypeSchema,
  TextAnimationTypeSchema,
  TextStyleSchema,
  TransitionTypeSchema,
} from './project'
import { SampleProfileSchema } from './sample'

export const FootageSourceSchema = z.enum(['local', 'stock', 'ai-image', 'ai-video', 'placeholder'])

export const LearningEntrySchema = z.object({
  at: z.string(),
  source: z.enum(['project', 'reference-video', 'import', 'manual']),
  ref: z.string(),
  observed: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])),
  changes: z.array(z.string()),
})

export const StyleExampleSchema = z.object({
  at: z.string(),
  kind: z.enum(['visual', 'pacing', 'text', 'audio', 'transition']),
  /** Ngữ cảnh: lời thoại/tiêu đề phân cảnh */
  context: z.string(),
  ai: z.string(),
  user: z.string(),
})

export const EditingStyleSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  version: z.number().int().min(1),
  builtIn: z.boolean(),
  updatedAt: z.string(),
  pacing: z.object({
    /** Độ dài shot trung bình (giây) — nhịp cắt */
    avgShotSec: z.number().positive(),
    minShotSec: z.number().positive(),
    maxShotSec: z.number().positive(),
    /** Cắt ưu tiên tại: hết câu / hết cụm (dấu phẩy) / chia đều */
    cutOn: z.enum(['sentence', 'phrase', 'even']),
    /** Khoảng nghỉ sau mỗi phân cảnh (giây) */
    scenePaddingSec: z.number().min(0),
    leadInSec: z.number().min(0),
    tailSec: z.number().min(0),
    /** Ưu tiên cắt cảnh đúng nhịp nhạc nền */
    beatSync: z.boolean().optional(),
  }),
  transitions: z.object({
    betweenScenes: TransitionTypeSchema,
    withinScene: TransitionTypeSchema,
    durationSec: z.number().min(0),
    /** Xác suất dùng chuyển cảnh giữa các shot trong cùng phân cảnh */
    withinProbability: z.number().min(0).max(1),
    /** Bộ chuyển cảnh AI chọn xen kẽ giữa các phân cảnh (không lặp liền) — trống = chỉ dùng betweenScenes */
    betweenPool: z.array(TransitionTypeSchema).optional(),
    /** Bộ chuyển cảnh trong phân cảnh — trống = chỉ dùng withinScene */
    withinPool: z.array(TransitionTypeSchema).optional(),
    /** (Edit theo mẫu) tỉ lệ cắt thẳng ở MỌI chỗ nối, đo từ clip mẫu — có thì ghi đè cách chọn theo phân cảnh ở trên */
    cutShare: z.number().min(0).max(1).optional(),
  }),
  effects: z.object({
    kenBurnsOnImages: z.boolean(),
    kenBurnsOnVideo: z.boolean(),
    /** 0..1 → mức zoom 1.0..1.3 */
    kenBurnsStrength: z.number().min(0).max(1),
    colorPreset: z.enum(['none', 'vivid', 'warm', 'cool', 'mono']),
    /** Bộ lọc màu (id trong COLOR_LOOKS) — ưu tiên hơn colorPreset; chép từ video mẫu */
    colorLook: z.string().optional(),
    /** Mức dùng sticker (Claude đạo diễn dựa vào đây) */
    stickers: z.enum(['none', 'few', 'many']).optional(),
    /** Hiệu ứng phủ toàn video AI tự thêm (hạt phim, viền điện ảnh, tối góc…) */
    overlays: z.array(z.object({ effect: EffectTypeSchema, intensity: z.number().min(0).max(1) })).optional(),
  }),
  text: z.object({
    subtitles: z.object({
      enabled: z.boolean(),
      maxCharsPerLine: z.number().int().min(8).max(80),
      maxLines: z.number().int().min(1).max(3),
      position: z.enum(['bottom', 'middle', 'top']),
      /** (0.9) vị trí 'bottom': đặt đáy phụ đề sát mép an toàn chung của TikTok / Shorts / Reels (thấp hơn 0,7 mặc định) */
      safeBottom: z.boolean().optional(),
      /** (0.9.1) giữ nguyên kiểu chữ phụ đề (kiểu cố định như mẫu) — Brand kit không đổi font */
      lockStyle: z.boolean().optional(),
      style: TextStyleSchema,
      animation: TextAnimationTypeSchema,
      /** Edit theo mẫu: số chữ mỗi lần hiện phụ đề (bỏ trống = theo số ký tự / dòng) */
      wordsPerChunk: z.object({ min: z.number().int().min(1).max(20), max: z.number().int().min(1).max(30) }).optional(),
      /** (0.9.4) 'word' = trong mỗi cụm, chữ hiện dần đúng lúc giọng đọc tới (nói tới đâu hiện tới đó) */
      reveal: z.enum(['word']).optional(),
    }),
    titles: z.object({
      showSceneTitles: z.boolean(),
      durationSec: z.number().positive(),
      style: TextStyleSchema,
      animation: TextAnimationTypeSchema,
    }),
  }),
  audio: z.object({
    voiceVolume: z.number().min(0).max(4),
    music: z.object({
      enabled: z.boolean(),
      volume: z.number().min(0).max(4),
      ducking: z.boolean(),
      fadeInSec: z.number().min(0),
      fadeOutSec: z.number().min(0),
    }),
    /** Tốc độ đọc (âm tiết/giây) để ước lượng thời lượng khi chưa có voice */
    speakingRate: z.number().positive(),
    /** Voice thu sẵn/tách từ video: khoảng lặng dài hơn mức này (giây) được rút gọn — bỏ trống = theo nhịp cắt */
    maxPauseSec: z.number().min(0.2).max(3).optional(),
  }),
  footage: z.object({
    sourcePriority: z.array(FootageSourceSchema),
    /** Điểm khớp tối thiểu (0..1) để dùng media có sẵn; thấp hơn → tìm/tạo footage */
    minMatchScore: z.number().min(0).max(1),
    autoGenerate: z.boolean(),
    /** Chèn footage bổ sung định kỳ (giây); 0 = tắt */
    extraBrollEverySec: z.number().min(0),
    brollDurationSec: z.number().positive(),
    preferVideo: z.boolean(),
    /** Phong cách hình ảnh khi AI tạo footage (nối vào prompt) */
    generationStyle: z.string(),
    avoidReuse: z.boolean(),
  }),
  format: z.object({ preferredAspect: AspectRatioSchema.optional() }),
  /** Quy tắc dạng câu chữ — đưa nguyên văn vào prompt của LLM */
  rules: z.array(z.string()),
  /** Bài học few-shot rút ra từ cặp (bản AI dựng → bản người dùng sửa) */
  examples: z.array(StyleExampleSchema).optional(),
  /** Từ điển sửa lỗi phụ đề học được (vd "Nhơn Lí" → "Nhơn Lý") */
  corrections: z.array(z.object({ from: z.string(), to: z.string(), count: z.number().int().min(1) })).optional(),
  /** «Edit theo mẫu»: hồ sơ học từ clip mẫu / câu lệnh (phông, chữ, nhạc, SFX, nhịp, màu) */
  sample: SampleProfileSchema.optional(),
  learning: z.object({
    /** Tốc độ học (0..1): mức ảnh hưởng của mỗi mẫu mới */
    learnRate: z.number().min(0).max(1),
    samples: z.number().int().min(0),
    history: z.array(LearningEntrySchema),
  }),
})

export type FootageSource = z.infer<typeof FootageSourceSchema>
export type LearningEntry = z.infer<typeof LearningEntrySchema>
export type StyleExample = z.infer<typeof StyleExampleSchema>
export type EditingStyle = z.infer<typeof EditingStyleSchema>
