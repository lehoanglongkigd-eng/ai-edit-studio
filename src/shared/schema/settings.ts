/**
 * Cấu hình nhà cung cấp AI — hỗ trợ cả AI LOCAL (Ollama/LM Studio, whisper.cpp, TTS hệ điều hành,
 * lệnh tuỳ chỉnh gọi ComfyUI/SDXL/Wan…) lẫn API đám mây (Claude, dịch vụ tương thích OpenAI, Pexels).
 * API key KHÔNG lưu ở đây mà lưu mã hoá bằng safeStorage của hệ điều hành (xem main/store/settings.ts).
 */
import { z } from 'zod'
import { SEEDANCE_DEFAULT } from '../seedance'

export const LlmProviderSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('none') }),
  z.object({ type: z.literal('anthropic'), model: z.string(), effort: z.enum(['low', 'medium', 'high']) }),
  z.object({ type: z.literal('openai-compatible'), baseUrl: z.string(), model: z.string() }),
])

export const AsrProviderSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('none') }),
  z.object({ type: z.literal('openai-compatible'), baseUrl: z.string(), model: z.string(), language: z.string() }),
  z.object({ type: z.literal('whisper-cpp'), binaryPath: z.string(), modelPath: z.string(), language: z.string() }),
])

export const TtsProviderSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('none') }),
  /** TTS có sẵn của hệ điều hành: macOS `say`, Windows SAPI */
  z.object({ type: z.literal('system'), voice: z.string(), rate: z.number() }),
  z.object({ type: z.literal('openai-compatible'), baseUrl: z.string(), model: z.string(), voice: z.string() }),
  /** FPT.AI TTS v5 — giọng Việt: banmai, lannhi, leminh, myan, thuminh, giahuy, linhsan; speed -3..+3 */
  z.object({ type: z.literal('fpt'), voice: z.string(), speed: z.number().int().min(-3).max(3) }),
  /** ElevenLabs — có mốc thời gian từng ký tự → karaoke chính xác; `name` chỉ để hiển thị */
  z.object({ type: z.literal('elevenlabs'), voiceId: z.string(), model: z.string(), name: z.string().optional() }),
  /**
   * Vbee AIVoice — voice = mã giọng (vd hn_female_hermer_stor_48k-fhg); key = token + App ID. Đọc mọi giọng (Batch), 5 giọng có Realtime.
   * pace: snappy = ngắt nghỉ ngắn kiểu TikTok, natural = mặc định Vbee · emphasis: nhấn nhá 0..100 (vài giọng hỗ trợ) · name: chỉ để hiển thị
   */
  z.object({
    type: z.literal('vbee'),
    voice: z.string(),
    speed: z.number().min(0.25).max(1.9),
    pace: z.enum(['snappy', 'natural']).optional(),
    emphasis: z.number().int().min(0).max(100).optional(),
    name: z.string().optional(),
  }),
  /** Viettel AI TTS — 16 giọng Việt (hn-phuongtrang, hcm-diemmy…); speed 0.8..1.2 */
  z.object({ type: z.literal('viettel'), voice: z.string(), speed: z.number().min(0.8).max(1.2) }),
  /** (0.10) giọng của CapCut, app lấy file về (chỉ dùng ở Mẫu nhanh). (0.12) voice = tên giọng để app tự bấm; bỏ trống = giọng hay dùng nhất; '' = người dùng tự bấm trong CapCut */
  z.object({ type: z.literal('capcut'), voice: z.string().max(80).optional() }),
])

/** AI thị giác: mô tả nội dung media để khớp hình theo ngữ nghĩa */
export const VisionProviderSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('none') }),
  z.object({ type: z.literal('anthropic'), model: z.string() }),
  /** Ollama/LM Studio với model thị giác (qwen2.5vl, llava…) hoặc dịch vụ tương thích OpenAI */
  z.object({ type: z.literal('openai-compatible'), baseUrl: z.string(), model: z.string() }),
])

export const FootageSettingsSchema = z.object({
  pexels: z.object({ enabled: z.boolean() }),
  image: z.discriminatedUnion('type', [
    z.object({ type: z.literal('none') }),
    z.object({ type: z.literal('openai-compatible'), baseUrl: z.string(), model: z.string(), size: z.string() }),
  ]),
  /** Gọi bất kỳ công cụ AI local nào qua dòng lệnh. Tham số hỗ trợ {prompt} {out} {seconds} {width} {height} {aspect} */
  command: z.object({
    enabled: z.boolean(),
    kind: z.enum(['image', 'video']),
    command: z.string(),
    args: z.array(z.string()),
    timeoutSec: z.number().positive(),
  }),
  pixabay: z.object({ enabled: z.boolean() }).optional(),
  /** ComfyUI (local): workflow dạng API có biến {{prompt}} {{negative}} {{seed}} {{width}} {{height}} {{frames}} {{fps}} */
  comfyui: z
    .object({
      enabled: z.boolean(),
      baseUrl: z.string(),
      workflowPath: z.string(),
      kind: z.enum(['image', 'video']),
      timeoutSec: z.number().positive(),
    })
    .optional(),
  /** Replicate: tạo VIDEO AI (Wan 2.2, Seedance, Kling, Veo…) — tính phí theo lượt; maxPerRun giới hạn số clip mỗi lần dựng */
  replicate: z.object({ enabled: z.boolean(), model: z.string(), maxPerRun: z.number().int().min(1).max(50) }).optional(),
  /**
   * Seedance (BytePlus ModelArk, 0.9): tạo VIDEO AI cho cảnh thiếu hình — tính phí theo token; maxPerRun = số clip tối đa mỗi lần dựng.
   * pricePerMTokens: đơn giá USD / 1 triệu token (tuỳ chọn) để báo cáo quy ra tiền. baseUrl: đổi vùng (mặc định ap-southeast).
   */
  seedance: z
    .object({
      enabled: z.boolean(),
      model: z.string(),
      resolution: z.enum(['480p', '720p', '1080p']),
      maxPerRun: z.number().int().min(1).max(30),
      pricePerMTokens: z.number().min(0).max(1000).optional(),
      baseUrl: z.string().optional(),
      /** (0.9) đường gọi: BytePlus ModelArk / Seevio — bỏ trống = tự nhận theo dạng khoá (`sk_live_…` = Seevio) */
      via: z.enum(['byteplus', 'seevio']).optional(),
      /** (0.9) Seevio: đơn giá USD / credit (tuỳ gói) để báo cáo quy ra tiền */
      usdPerCredit: z.number().min(0).max(10).optional(),
    })
    .optional(),
})

export const ProviderSettingsSchema = z.object({
  llm: LlmProviderSchema,
  asr: AsrProviderSchema,
  tts: TtsProviderSchema,
  footage: FootageSettingsSchema,
  vision: VisionProviderSchema.optional(),
})

export const AppSettingsSchema = z.object({
  providers: ProviderSettingsSchema,
  ffmpegPath: z.string().optional(),
  ffprobePath: z.string().optional(),
  projectsDir: z.string().optional(),
  lastStyleId: z.string().optional(),
  /** Tự cập nhật ứng dụng */
  updates: z.object({ autoCheck: z.boolean() }).optional(),
  /** Xem trước: proxy nhẹ — 'auto' = video nặng (4K, HEVC, ProRes…), 'all' = mọi video; xuất luôn dùng file gốc */
  preview: z.object({ proxy: z.enum(['auto', 'all', 'off']) }).optional(),
  /** Xuất video: tăng tốc phần cứng (GPU) nếu máy có */
  render: z.object({ hardware: z.boolean() }).optional(),
  /** Bộ não Kiểu Edit: tự học kiểu edit sau mỗi lần xuất video */
  brain: z.object({ autoLearn: z.boolean() }).optional(),
  /** Bộ não dựng (0.5): Claude đạo diễn + model "mắt" xem từng shot, giới hạn chi phí mỗi lần dựng */
  director: z
    .object({
      /** model xem lưới khung hình từng shot (rẻ, nhanh) */
      shotModel: z.string(),
      /** độ sâu suy nghĩ của đạo diễn */
      effort: z.enum(['low', 'medium', 'high']),
      /** trần chi phí mỗi lần dựng (USD) — vượt thì dừng và dùng bản tốt nhất đã có */
      maxUsd: z.number().min(0.1).max(50),
      maxIterations: z.number().int().min(4).max(60),
      /** xem từng shot bằng Claude (tắt = chỉ dùng Mắt Thần + lời nói) */
      shotLog: z.boolean(),
    })
    .optional(),
  /** Xử lý voice: tách giọng khỏi nhạc nền bằng công cụ ngoài (Demucs / audio-separator…) — biến {in} {out} {outDir} */
  voice: z
    .object({
      isolate: z.object({ enabled: z.boolean(), command: z.string(), args: z.array(z.string()), timeoutSec: z.number().int().min(10) }).optional(),
    })
    .optional(),
  /** Kho nhạc theo mood (Mẫu nhanh): thư mục nhạc thêm ngoài kho của app; online = mood thiếu bài thì tìm nhạc cho phép dùng thương mại */
  musicLibrary: z
    .object({
      folders: z.array(z.string()),
      online: z.boolean(),
      /** (0.10) dùng nhạc + tiếng động trong kho CapCut trên máy (mặc định bật) */
      capcut: z.boolean().optional(),
    })
    .optional(),
  /** Cổng cho Claude (MCP): cho phép Claude Desktop / Claude Code ra lệnh dựng video */
  control: z.object({ enabled: z.boolean() }).optional(),
  /** Mẫu nhanh: thư mục xuất video mặc định (bỏ trống = ~/Movies/CUKCUK) */
  templates: z.object({ outDir: z.string().optional() }).optional(),
  /** Chung: tự lưu bản khôi phục mỗi N giây (mặc định 20) */
  general: z.object({ autosaveSec: z.number().int().min(5).max(300) }).optional(),
  /** (0.18) màu nhấn của giao diện (shared/accent.ts). Để chuỗi tự do: gặp màu lạ thì app dùng màu đầu, không bỏ cả file cài đặt */
  look: z.object({ accent: z.string() }).optional(),
})

export const SECRET_NAMES = ['anthropic', 'llm', 'asr', 'tts', 'pexels', 'image', 'vision', 'fpt', 'elevenlabs', 'pixabay', 'replicate', 'audd', 'vbee', 'vbeeApp', 'viettel', 'seedance'] as const
export type SecretName = (typeof SECRET_NAMES)[number]

/**
 * Làm sạch khoá API dán vào (hàm thuần): bỏ khoảng trắng / xuống dòng / ký tự ẩn, dấu nháy bao ngoài,
 * tiền tố «Bearer » và «Authorization:» — khoá API không bao giờ chứa khoảng trắng.
 */
export function cleanSecret(v: string): string {
  let s = v.replace(/[\s\u200B-\u200D\uFEFF]+/g, ' ').trim()
  s = s.replace(/^authorization\s*:\s*/i, '').replace(/^bearer\s+/i, '')
  s = s.replace(/^["'`«“]+|["'`»”]+$/g, '')
  return s.replace(/\s+/g, '')
}

export type LlmProvider = z.infer<typeof LlmProviderSchema>
export type AsrProvider = z.infer<typeof AsrProviderSchema>
export type TtsProvider = z.infer<typeof TtsProviderSchema>
export type VisionProvider = z.infer<typeof VisionProviderSchema>
export type FootageSettings = z.infer<typeof FootageSettingsSchema>
export type ProviderSettings = z.infer<typeof ProviderSettingsSchema>
export type AppSettings = z.infer<typeof AppSettingsSchema>

export const DEFAULT_DIRECTOR = { shotModel: 'claude-haiku-5-5', effort: 'high', maxUsd: 3, maxIterations: 24, shotLog: true } as const satisfies NonNullable<AppSettings['director']>

export const DEFAULT_SETTINGS: AppSettings = {
  providers: {
    llm: { type: 'none' },
    asr: { type: 'none' },
    tts: { type: 'system', voice: '', rate: 1 },
    footage: {
      pexels: { enabled: false },
      image: { type: 'none' },
      command: {
        enabled: false,
        kind: 'image',
        command: 'python3',
        args: ['gen_footage.py', '--prompt', '{prompt}', '--out', '{out}', '--width', '{width}', '--height', '{height}'],
        timeoutSec: 600,
      },
      pixabay: { enabled: false },
      comfyui: { enabled: false, baseUrl: 'http://127.0.0.1:8188', workflowPath: '', kind: 'image', timeoutSec: 900 },
      replicate: { enabled: false, model: 'wan-video/wan-2.2-t2v-fast', maxPerRun: 6 },
      seedance: { ...SEEDANCE_DEFAULT },
    },
    vision: { type: 'none' },
  },
  updates: { autoCheck: true },
  preview: { proxy: 'auto' },
  render: { hardware: true },
  brain: { autoLearn: true },
  director: { ...DEFAULT_DIRECTOR },
  musicLibrary: { folders: [], online: true },
  control: { enabled: true },
}

/** Bản cấu hình gửi sang giao diện: chỉ cho biết key đã có hay chưa, không lộ giá trị */
export interface PublicSettings extends AppSettings {
  secrets: Record<SecretName, boolean>
}

export interface SettingsUpdate {
  settings?: AppSettings
  /** chuỗi = đặt key mới; null = xoá key */
  secrets?: Partial<Record<SecretName, string | null>>
}
