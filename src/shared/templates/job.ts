/**
 * «MẪU NHANH» — một job dựng tự động theo template, dùng chung cho hộp Dựng, hàng đợi job ở main và công cụ MCP
 * (Claude Desktop / Claude Code ra lệnh "edit vài clip thời sự từ thư mục X").
 *
 * Thời sự = HOOK (voice AI đọc lời mở đầu + khung tít) → THÂN (giọng của mẫu do Claude chọn lời, hoặc chỉ nhạc, hoặc
 * nhạc + voice đọc tiếp; chữ rải đều nếu bật) → KẾT (CTA chữ mạnh + SFX chốt hạ). Beauty / Hàng loạt cắm thêm vào
 * `template` sau.
 */
import { z } from 'zod'
import { MusicMoodSchema } from '../music-mood'
import { AspectRatioSchema } from '../schema/project'
import { TtsProviderSchema } from '../schema/settings'
import { VoiceEmotionSchema } from '../tts-voices'

/** SFX chốt hạ ở CTA (id trong src/shared/sfx.ts) */
export const CtaSfxSchema = z.enum(['cine-hit', 'hit', 'boom', 'bass-drop', 'punch'])
export type CtaSfx = z.infer<typeof CtaSfxSchema>

/** mood nhạc của mẫu: 'auto' = Claude chọn theo hook (không có Claude thì đoán theo từ khoá của hook) */
export const MoodChoiceSchema = z.union([z.literal('auto'), MusicMoodSchema])
export type MoodChoice = z.infer<typeof MoodChoiceSchema>

/** kiểu chữ: «Hóng biến» (khung tít nhãn đỏ, chữ tóm ý 2 dòng, phụ đề hiện từng chữ) hay «Bản tin» (kiểu cũ) */
export const NewsLookSchema = z.enum(['gossip', 'news'])
export type NewsLook = z.infer<typeof NewsLookSchema>

/** nhãn gợi ý cho khung tít */
export const KICKER_SUGGESTIONS = ['CHẤN ĐỘNG', 'NÓNG', 'TOANG THẬT RỒI', 'BIẾN CĂNG', 'TIN MỚI', 'SỐC'] as const

export const NewsParamsSchema = z
  .object({
    hook: z.object({
      /** lời mở đầu — voice AI đọc */
      text: z.string().trim().min(2).max(400),
      /** giọng cho cả video; bỏ trống = giọng trong Cài đặt AI */
      voice: TtsProviderSchema.optional(),
      emotion: VoiceEmotionSchema.default('auto'),
      /**
       * khung tít (kiểu «Hóng biến»): nhãn đỏ + tít. Tít trống = Claude viết từ lời hook (không có Claude: dùng lời hook).
       * Nhãn 'auto' = Claude chọn (không có Claude: «CHẤN ĐỘNG»), '' = không có nhãn.
       */
      card: z
        .object({
          kicker: z.string().trim().max(40).default('auto'),
          headline: z.string().trim().max(200).optional(),
          slot: z.enum(['lower', 'top']).default('lower'),
        })
        .default({ kicker: 'auto', slot: 'lower' }),
    }),
    /** kiểu chữ toàn video */
    look: NewsLookSchema.default('gossip'),
    /**
     * tổng thời lượng mỗi clip (giây) — bắt buộc với thân "nhạc"; thân "voice" thì theo độ dài lời (đây là trần);
     * thân "speech" là MỤC TIÊU (Claude chọn lời gần đúng mức này, mặc định 30s)
     */
    durationSec: z.number().min(8).max(300).optional(),
    body: z.discriminatedUnion('form', [
      z.object({ form: z.literal('music') }),
      /** nhạc + voice đọc tiếp lời thân (cùng giọng với hook) */
      z.object({ form: z.literal('voice'), narration: z.string().trim().min(2).max(4000) }),
      /** giọng của mẫu: nghe lời nói trong các clip, Claude chọn đoạn hay, giữ tiếng thật (+ chữ tóm ý từng đoạn) */
      z.object({ form: z.literal('speech'), captions: z.boolean().default(true) }),
    ]),
    mood: MoodChoiceSchema.default('auto'),
    /** chỉ định bài nhạc (bỏ trống = app tự chọn theo mood) */
    musicPath: z.string().optional(),
    /** chữ rải đều trong thân, mỗi dòng xuất hiện đúng một lần */
    texts: z
      .object({ on: z.boolean().default(false), lines: z.array(z.string().trim().min(1).max(140)).max(30).default([]) })
      .default({ on: false, lines: [] }),
    /** câu chốt cuối: chữ mạnh + SFX */
    cta: z
      .object({ on: z.boolean().default(false), text: z.string().trim().max(80).optional(), sfx: CtaSfxSchema.default('cine-hit') })
      .default({ on: false, sfx: 'cine-hit' }),
    /** phụ đề cho lời thân — voice AI đọc tiếp hoặc giọng của mẫu (hook luôn có tít) */
    subtitles: z.enum(['off', 'narration']).default('narration'),
  })
  .superRefine((p, ctx) => {
    if (p.body.form === 'music' && !p.durationSec) ctx.addIssue({ code: 'custom', path: ['durationSec'], message: 'Thân "chỉ nhạc" cần tổng thời lượng clip (giây).' })
    if (p.texts.on && !p.texts.lines.length) ctx.addIssue({ code: 'custom', path: ['texts', 'lines'], message: 'Đã bật chữ nhưng chưa có dòng nào.' })
    if (p.cta.on && !p.cta.text?.trim()) ctx.addIssue({ code: 'custom', path: ['cta', 'text'], message: 'Đã bật CTA nhưng chưa có câu chốt.' })
  })
export type NewsParams = z.output<typeof NewsParamsSchema>
export type NewsParamsInput = z.input<typeof NewsParamsSchema>

export const TemplateExportSchema = z.object({
  /** tự xuất MP4 sau khi dựng */
  on: z.boolean().default(true),
  /** thư mục ra (bỏ trống = ~/Movies/NSV Edit) */
  dir: z.string().optional(),
  quality: z.enum(['draft', 'standard', 'high']).default('standard'),
  hardware: z.boolean().default(true),
})

export const TemplateSpecSchema = z.discriminatedUnion('id', [z.object({ id: z.literal('news'), params: NewsParamsSchema })])
export type TemplateSpec = z.output<typeof TemplateSpecSchema>
export type TemplateId = TemplateSpec['id']

export const TemplateJobSchema = z.object({
  v: z.literal(1).default(1),
  name: z.string().trim().min(1).max(80).default('Video'),
  /** ai ra lệnh: hộp Dựng hay Claude qua MCP */
  origin: z.enum(['ui', 'mcp']).default('ui'),
  /** thư mục source thô (clip quay, B-roll, ảnh…) */
  sourceFolders: z.array(z.string().min(1)).min(1).max(20),
  /** số video khác nhau dựng từ cùng source */
  count: z.number().int().min(1).max(20).default(1),
  aspect: AspectRatioSchema.default('9:16'),
  styleId: z.string().optional(),
  brandId: z.string().optional(),
  /** cùng seed → cùng kết quả (dựng lại y hệt) */
  seed: z.number().int().optional(),
  /** dùng Claude để chấm đoạn hay / chọn cảm xúc (khi đã kết nối) */
  useClaude: z.boolean().default(true),
  export: TemplateExportSchema.default({ on: true, quality: 'standard', hardware: true }),
  template: TemplateSpecSchema,
})
export type TemplateJob = z.output<typeof TemplateJobSchema>
export type TemplateJobInput = z.input<typeof TemplateJobSchema>

export interface TemplateKind {
  id: 'news' | 'beauty' | 'batch'
  label: string
  hint: string
  ready: boolean
}

export const TEMPLATE_KINDS: TemplateKind[] = [
  { id: 'news', label: 'Thời sự', hint: 'Hook voice AI + khung tít → giọng của mẫu / nhạc (Claude chọn) → CTA chốt hạ', ready: true },
  { id: 'beauty', label: 'Beauty', hint: 'Sắp có', ready: false },
  { id: 'batch', label: 'Hàng loạt', hint: 'Sắp có', ready: false },
]

// ───────── trạng thái job (hàng đợi ở main, hiện ở bảng job và trả cho Claude qua MCP) ─────────

export const JobStatusSchema = z.enum(['queued', 'running', 'done', 'error', 'cancelled'])
export type JobStatus = z.infer<typeof JobStatusSchema>

export interface JobVariant {
  index: number
  status: JobStatus
  /** file dự án (mở lại để chỉnh / «Sửa bằng lời») */
  projectFile?: string
  /** MP4 đã xuất */
  videoFile?: string
  /** ảnh xem trước (vài khung ghép) */
  previewFile?: string
  durationSec?: number
  /** nhạc đã dùng (+ lý do Claude chọn theo hook) */
  music?: { title: string; path: string; license?: string; attribution?: string; why?: string }
  /** thân «giọng của mẫu»: các đoạn lời đã dùng (giây trong clip nguồn) */
  speech?: { clip: string; in: number; out: number; text: string }[]
  warnings: string[]
  error?: string
}

export interface JobState {
  id: string
  job: TemplateJob
  status: JobStatus
  /** 0..1 */
  progress: number
  stage: string
  message: string
  variants: JobVariant[]
  outDir?: string
  createdAt: number
  startedAt?: number
  finishedAt?: number
  costUsd?: number
  error?: string
  /** thời gian từng bước (giây) — đo hiệu năng */
  timings?: Record<string, number>
}
