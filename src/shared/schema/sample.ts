/**
 * «EDIT THEO MẪU» — hồ sơ học được từ clip mẫu và/hoặc câu lệnh, gắn vào kiểu edit (`EditingStyle.sample`).
 * Kiểu edit vẫn là nơi pipeline đọc (nhịp, chuyển cảnh, chữ, màu…); khối này giữ phần CHÍNH XÁC hơn mà kiểu edit
 * chưa diễn tả được: phông thấy trong mẫu, hiệu ứng chữ + thời lượng, cách ngắt phụ đề, nhạc (BPM, drop, mức so với giọng),
 * luật chèn SFX, thời lượng chuyển cảnh đo được, thống kê màu tham chiếu, tài nguyên cần tải.
 * Lưu ý: zod bỏ key lạ → mọi trường mới phải khai báo ở đây.
 */
import { z } from 'zod'
import { TextAnimationTypeSchema, TextStyleSchema, TransitionTypeSchema } from './project'

export const SAMPLE_VERSION = 1

/** Thống kê màu tham chiếu (giống RgbStats ở main) — khớp màu được cả khi clip mẫu đã bị xoá */
export const SampleColorStatsSchema = z.object({
  r: z.number(),
  g: z.number(),
  b: z.number(),
  luma: z.number(),
  contrast: z.number(),
  chroma: z.number(),
  n: z.number().int(),
})

export const SampleFontSchema = z.object({
  /** tên phông nhìn thấy / đoán trong mẫu (vd «Bungee», «SVN-Gilroy») */
  seen: z.string(),
  /** CSS font-family đang dùng trong app */
  family: z.string(),
  /** bundled = có sẵn trong app · google = Google Fonts (tải được) · user = phông bạn tự thêm · missing = phông trả phí / chưa có → dùng phông gần nhất */
  source: z.enum(['bundled', 'google', 'user', 'missing']),
  /** tên họ phông trên Google Fonts (để tải) */
  googleFamily: z.string().optional(),
})

export const SampleTextRoleSchema = z.enum(['subtitle', 'title', 'caption'])

export const SampleTextSchema = z.object({
  role: SampleTextRoleSchema,
  font: SampleFontSchema,
  style: TextStyleSchema,
  position: z.enum(['top', 'middle', 'bottom']),
  animIn: TextAnimationTypeSchema,
  /** thời lượng hiệu ứng vào (giây) */
  animInSec: z.number().min(0).max(3),
  animOut: TextAnimationTypeSchema,
  animOutSec: z.number().min(0).max(3),
  /** phụ đề: số chữ mỗi lần hiện */
  wordsPerChunk: z.object({ min: z.number().int().min(1).max(20), max: z.number().int().min(1).max(30) }).optional(),
  /** tô từ: karaoke (từng từ theo lời) / từ khoá */
  highlight: z.enum(['none', 'karaoke', 'keywords']),
  /** tít: hiện bao lâu (giây) */
  holdSec: z.number().min(0).max(20).optional(),
  /** mô tả ngắn để hiện ở màn xem lại */
  note: z.string(),
  // ── 0.9: ô chữ chép y chang (không có ở mẫu 0.8 → áp theo kiểu cũ) ──
  /** vị trí đo được trong mẫu: tâm khối chữ (tỉ lệ khung) + bề rộng tối đa + canh lề */
  layout: z
    .object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), maxWidth: z.number().min(0.1).max(1), align: z.enum(['left', 'center', 'right']) })
    .optional(),
  /** hiện lúc nào: hook = đầu video · video = giữ suốt video · scene = mỗi đoạn · end = cuối video · speech = theo lời */
  timing: z.enum(['hook', 'video', 'scene', 'end', 'speech']).optional(),
  /** số dòng thường thấy + số chữ mỗi dòng (để Claude viết đúng độ dài) */
  lines: z.number().int().min(1).max(8).optional(),
  wordsPerLine: z.number().int().min(1).max(20).optional(),
  /** chữ thấy trong mẫu (tham khảo giọng văn / độ dài) */
  example: z.string().max(200).optional(),
  /** nhãn nhỏ dính trên khối chữ (vd «CHẤN ĐỘNG») */
  kicker: z.object({ text: z.string().max(40), style: TextStyleSchema }).optional(),
})

export const SfxTriggerSchema = z.enum(['cut', 'title-in', 'subtitle-in', 'number', 'emphasis', 'video-start', 'before-drop', 'drop', 'end', 'beat'])

/** Một âm SFX: sẵn có (72 âm tự tạo), tải từ Openverse, cắt từ chính clip mẫu (clip của bạn), hoặc file của bạn */
export const SfxRefSchema = z.object({
  kind: z.enum(['builtin', 'openverse', 'sample', 'user']),
  /** builtin: id trong SFX · openverse: id bài · sample/user: tên */
  id: z.string(),
  name: z.string(),
  /** file trên máy (openverse đã tải / cắt từ mẫu / của bạn) */
  path: z.string().optional(),
  license: z.string().optional(),
  attribution: z.string().optional(),
  /** openverse: câu tìm (tiếng Anh) khi chưa tải */
  query: z.string().optional(),
  /** âm có sẵn dùng tạm khi chưa tải / tải lỗi */
  fallbackId: z.string().optional(),
})

export const SfxRuleSchema = z.object({
  trigger: SfxTriggerSchema,
  sfx: SfxRefSchema,
  /** lệch so với mốc (giây; âm = trước mốc, vd riser kết thúc đúng lúc drop) */
  offsetSec: z.number().min(-4).max(2),
  /** chèn 1 lần mỗi N mốc (1 = mọi mốc) */
  every: z.number().int().min(1).max(8),
  gainDb: z.number().min(-24).max(6),
  /** câu mô tả cho người dùng (vd «whoosh trước mỗi lần cắt») */
  label: z.string(),
  enabled: z.boolean(),
  /** true = thời điểm đo từ âm thanh clip mẫu (chính xác hơn đoán từ hình) */
  measured: z.boolean().optional(),
})

export const SampleMusicSchema = z.object({
  present: z.boolean(),
  bpm: z.number().min(0).max(300),
  /** 0..1 */
  energy: z.number().min(0).max(1),
  brightness: z.number().min(0).max(1),
  mood: z.string(),
  /** câu tìm nhạc miễn phí giống (tiếng Anh, cho Openverse) */
  query: z.string(),
  /** tên bài nhận diện được (AudD) — chỉ để tham khảo, KHÔNG tự tải bài có bản quyền */
  identified: z.object({ title: z.string(), artist: z.string() }).optional(),
  /** giây (trong clip mẫu) của đoạn bùng nổ / drop */
  dropSec: z.number().min(0).optional(),
  /** % điểm cắt trúng nhịp nhạc (0..1) */
  cutsOnBeat: z.number().min(0).max(1),
  /** nhạc thấp hơn giọng bao nhiêu dB khi có lời (null = không đo được) */
  underVoiceDb: z.number().nullable(),
  /** cách lấy nhạc khi dựng */
  choice: z.enum(['match-free', 'sample-original', 'library', 'none']),
  /** bài đã chọn (file trên máy) */
  track: z.object({ path: z.string(), title: z.string(), license: z.string().optional(), attribution: z.string().optional() }).optional(),
})

export const SampleTransitionSchema = z.object({ type: TransitionTypeSchema, durationSec: z.number().min(0).max(3), share: z.number().min(0).max(1) })

export const SampleSourceSchema = z.object({
  kind: z.enum(['file', 'link', 'prompt']),
  /** đường dẫn file / link / câu lệnh */
  ref: z.string(),
  name: z.string(),
  durationSec: z.number().min(0),
  /** clip của bạn → được dùng âm thanh gốc */
  own: z.boolean(),
  /** sha1 rút gọn của nội dung (để cache / nhận ra clip đã học) */
  hash: z.string().optional(),
  /** link: file đã tải về máy — chỉ giữ khi là clip của bạn (để dùng âm thanh gốc) */
  file: z.string().optional(),
})

export const AssetNeedSchema = z.object({
  kind: z.enum(['font', 'sfx', 'music', 'tool']),
  /** khoá duy nhất (vd font:Bungee, sfx:openverse:123) */
  key: z.string(),
  name: z.string(),
  source: z.string(),
  sizeMB: z.number().min(0).optional(),
  license: z.string().optional(),
  status: z.enum(['needed', 'downloaded', 'skipped', 'failed']),
})

export const SampleProfileSchema = z.object({
  v: z.literal(SAMPLE_VERSION),
  createdAt: z.string(),
  /** câu lệnh người dùng gõ (nếu có) */
  prompt: z.string().optional(),
  /** tóm tắt 1–2 câu phong cách mẫu */
  summary: z.string(),
  sources: z.array(SampleSourceSchema),
  texts: z.array(SampleTextSchema),
  music: SampleMusicSchema.optional(),
  sfx: z.object({ rules: z.array(SfxRuleSchema), perMinute: z.number().min(0) }).optional(),
  pacing: z.object({
    medianShotSec: z.number().min(0),
    shotCount: z.number().int().min(0),
    /** nhịp đầu clip (3 giây đầu) — hook thường cắt nhanh hơn */
    hookShotSec: z.number().min(0).optional(),
  }),
  transitions: z.array(SampleTransitionSchema),
  zoom: z.object({ punchIn: z.boolean(), slowZoom: z.boolean(), shake: z.boolean() }),
  color: z.object({ stats: SampleColorStatsSchema.nullable(), look: z.string() }),
  /** độ to toàn bài (LUFS) */
  loudnessLufs: z.number().nullable(),
  /** 0.9 — tỉ lệ thời lượng có lời nói trong mẫu (0..1; không đo được → bỏ trống) */
  speechRatio: z.number().min(0).max(1).optional(),
  assets: z.array(AssetNeedSchema),
  /** chi phí Claude đã dùng (USD) */
  costUsd: z.number().min(0),
})

export type SampleColorStats = z.infer<typeof SampleColorStatsSchema>
export type SampleFont = z.infer<typeof SampleFontSchema>
export type SampleText = z.infer<typeof SampleTextSchema>
export type SampleTextRole = z.infer<typeof SampleTextRoleSchema>
export type SfxTrigger = z.infer<typeof SfxTriggerSchema>
export type SfxRef = z.infer<typeof SfxRefSchema>
export type SfxRule = z.infer<typeof SfxRuleSchema>
export type SampleMusic = z.infer<typeof SampleMusicSchema>
export type SampleTransition = z.infer<typeof SampleTransitionSchema>
export type SampleSource = z.infer<typeof SampleSourceSchema>
export type AssetNeed = z.infer<typeof AssetNeedSchema>
export type SampleProfile = z.infer<typeof SampleProfileSchema>

export const SFX_TRIGGER_LABEL: Record<SfxTrigger, string> = {
  cut: 'mỗi lần cắt cảnh',
  'title-in': 'khi tít hiện',
  'subtitle-in': 'khi phụ đề hiện',
  number: 'khi có số / giá',
  emphasis: 'khi chữ nhấn mạnh',
  'video-start': 'đầu video',
  'before-drop': 'trước đoạn bùng nổ',
  drop: 'đúng đoạn bùng nổ',
  end: 'cuối video',
  beat: 'theo nhịp nhạc',
}
