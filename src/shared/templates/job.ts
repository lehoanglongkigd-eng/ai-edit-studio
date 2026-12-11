/**
 * «MẪU NHANH» — một job dựng tự động theo template, dùng chung cho hộp Dựng, hàng đợi job ở main và công cụ MCP
 * (Claude Desktop / Claude Code ra lệnh "edit vài clip thời sự từ thư mục X").
 *
 * Thời sự = HOOK (voice AI đọc lời mở đầu + khung tít) → THÂN (giọng của mẫu do Claude chọn lời, hoặc chỉ nhạc, hoặc
 * nhạc + voice đọc tiếp; chữ rải đều nếu bật) → KẾT (CTA chữ mạnh + SFX chốt hạ). Beauty / Hàng loạt cắm thêm vào
 * `template` sau.
 */
import { z } from 'zod'
import { WordingSchema } from './wording'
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

/** cảnh mở đầu (hook): AI chọn khoảnh khắc khớp lời hook, hoặc người dùng chỉ định file (+ giây bắt đầu) */
export const HookClipSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('auto') }),
  z.object({ mode: z.literal('file'), path: z.string().min(1), from: z.number().min(0).optional() }),
])
export type HookClip = z.infer<typeof HookClipSchema>

/**
 * box tin tức cố định (0.9): nhãn đỏ nền trắng + hộp trắng viền đen dày, bóng đỏ lệch, chữ đỏ in hoa 3–4 dòng —
 * thay khung tít ở hook (nhãn + tít lấy từ hook.card). span 'video' = hiện suốt video, 'hook' = chỉ đoạn mở đầu.
 */
export const NewsboxSchema = z.object({
  on: z.boolean().default(false),
  /** 'lower' (mặc định 0.9.1) khung dọc = chỗ cố định người dùng đã chốt (tâm hộp 0,751) */
  position: z.enum(['middle', 'top', 'lower']).default('lower'),
  span: z.enum(['video', 'hook']).default('video'),
})
export type Newsbox = z.infer<typeof NewsboxSchema>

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
          /** (0.9.5) tít = đúng lời hook (giọng đọc gì, tít ghi y chang) — đè `headline`, Claude không viết tít */
          fromHook: z.boolean().optional(),
          slot: z.enum(['lower', 'top']).default('lower'),
        })
        .default({ kicker: 'auto', slot: 'lower' }),
      /** cảnh mở đầu: AI chọn (mặc định) hoặc file người dùng chọn */
      clip: HookClipSchema.default({ mode: 'auto' }),
    }),
    /** box tin tức cố định (bật = thay khung tít) */
    newsbox: NewsboxSchema.default({ on: false, position: 'lower', span: 'video' }),
    /** kiểu chữ toàn video */
    look: NewsLookSchema.default('gossip'),
    /**
     * tổng thời lượng mỗi clip (giây) — bắt buộc với thân "nhạc"; thân "voice" thì theo độ dài lời (đây là trần);
     * thân "speech" là MỤC TIÊU (Claude chọn lời gần đúng mức này, mặc định 30s)
     */
    durationSec: z.number().min(8).max(300).optional(),
    body: z.discriminatedUnion('form', [
      z.object({ form: z.literal('music') }),
      /**
       * nhạc + voice đọc tiếp lời thân (cùng giọng với hook). `ai` (0.9.2) = Claude viết lời thân theo hook + footage + ghi chú
       * (dùng khi `narration` trống; độ dài theo `durationSec`, mặc định 30s)
       */
      z.object({
        form: z.literal('voice'),
        narration: z.string().trim().max(4000).default(''),
        ai: z.boolean().default(false),
        /**
         * (0.9.4) file giọng thu sẵn cho lời thân (mp3 / wav / m4a…) — dùng thay giọng AI; phụ đề lấy theo lời nghe được
         * (whisper) hoặc theo `narration` nếu có
         */
        voiceFile: z.string().min(1).optional(),
      }),
      /**
       * giọng của mẫu: nghe lời nói trong các clip, Claude chọn đoạn hay, giữ tiếng thật. (0.9.6) bỏ chữ tóm ý từng đoạn
       * (Claude viết, hay che mặt người nói) — job cũ có `captions` vẫn đọc được, trường đó bị bỏ qua
       */
      z.object({ form: z.literal('speech') }),
    ]),
    mood: MoodChoiceSchema.default('auto'),
    /** chỉ định bài nhạc (bỏ trống = app tự chọn theo mood) */
    musicPath: z.string().optional(),
    /**
     * (0.9.4) màu: 'original' = giữ màu gốc của clip (không look, không tự cân — video HDR điện thoại vẫn được chuyển về
     * SDR cho đúng màu) · 'auto' = tự cân an toàn (không đẩy sáng làm cháy vùng sáng) + look nhẹ theo mood
     */
    color: z.enum(['original', 'auto']).default('auto'),
    /**
     * chữ người dùng tự ghi, rải đều trong thân, mỗi dòng xuất hiện đúng một lần. `ai` (0.9 – 0.9.5: Claude tự viết) đã bỏ ở
     * 0.9.6 vì chữ AI hay che mặt — còn trong schema để đọc job cũ; `ai: true` = coi như tắt chữ thân
     */
    texts: z
      .object({ on: z.boolean().default(false), ai: z.boolean().default(false), lines: z.array(z.string().trim().min(1).max(140)).max(30).default([]) })
      .default({ on: false, ai: false, lines: [] }),
    /** câu chốt cuối: chữ mạnh + SFX */
    cta: z
      .object({ on: z.boolean().default(false), text: z.string().trim().max(80).optional(), sfx: CtaSfxSchema.default('cine-hit') })
      .default({ on: false, sfx: 'cine-hit' }),
    /** phụ đề cho lời thân — voice AI đọc tiếp hoặc giọng của mẫu (hook luôn có tít) */
    subtitles: z.enum(['off', 'narration']).default('narration'),
    /**
     * kiểu phụ đề: 'red' (0.9.1, mặc định) = chữ đỏ in hoa viền trắng từng cụm 2–4 chữ như clip mẫu · 'small' = nhỏ gọn
     * trắng 2 dòng · 'big' = kiểu hóng biến to từng cụm. Cả 3 đều có đáy sát mép an toàn.
     */
    subtitleSize: z.enum(['red', 'small', 'big']).default('red'),
    /** (0.9.4) phụ đề hiện từng chữ theo giọng đọc (nói tới đâu hiện tới đó), mỗi cụm một dòng ngắn */
    subtitleWordByWord: z.boolean().default(true),
    /**
     * ghi chú khi dựng — AI đọc và làm theo: nhịp (nhanh / chậm), hiệu ứng (bắt mắt / tối giản), cảnh mở đầu, chỗ thiếu
     * cảnh cần chèn (tạo bằng Seedance / ảnh AI), chữ cần nhấn…
     */
    notes: z.string().trim().max(1000).optional(),
    /** (0.9.5) lưu ý chữ & giọng đọc: «9 ngàn đồng» hiện «9k», giá từ 1 triệu hiện «1xxx», «9k» đọc «9 nghìn»… */
    wording: WordingSchema.optional(),
  })
  .superRefine((p, ctx) => {
    if (p.body.form === 'music' && !p.durationSec) ctx.addIssue({ code: 'custom', path: ['durationSec'], message: 'Thân "chỉ nhạc" cần tổng thời lượng clip (giây).' })
    if (p.body.form === 'voice' && !p.body.ai && !p.body.voiceFile && p.body.narration.length < 2)
      ctx.addIssue({ code: 'custom', path: ['body', 'narration'], message: 'Nhập lời đọc tiếp sau hook (hoặc chọn «AI viết»).' })
    if (p.texts.on && !p.texts.ai && !p.texts.lines.length) ctx.addIssue({ code: 'custom', path: ['texts', 'lines'], message: 'Đã bật chữ «Tự ghi» nhưng chưa có dòng nào.' })
    if (p.cta.on && !p.cta.text?.trim()) ctx.addIssue({ code: 'custom', path: ['cta', 'text'], message: 'Đã bật CTA nhưng chưa có câu chốt.' })
  })
export type NewsParams = z.output<typeof NewsParamsSchema>
export type NewsParamsInput = z.input<typeof NewsParamsSchema>

/** (0.9.5) lời hook → tít: gọn khoảng trắng, tối đa 200 ký tự (cắt ở ranh giới từ) — hàm thuần */
export function hookHeadline(hook: string): string {
  const t = hook.replace(/\s+/g, ' ').trim()
  if (t.length <= 200) return t
  const cut = t.slice(0, 200)
  const sp = cut.lastIndexOf(' ')
  return (sp > 120 ? cut.slice(0, sp) : cut).replace(/[\s,;:–—-]+$/, '')
}

/** (0.9.5) «tít giống lời hook» → điền tít bằng lời hook (bản sao, không sửa job gốc) — hàm thuần */
export function withHookHeadline(p: NewsParams): NewsParams {
  if (!p.hook.card.fromHook) return p
  return { ...p, hook: { ...p.hook, card: { ...p.hook.card, headline: hookHeadline(p.hook.text) } } }
}

export const TemplateExportSchema = z.object({
  /** tự xuất MP4 sau khi dựng */
  on: z.boolean().default(true),
  /** thư mục ra (bỏ trống = ~/Movies/NSV Edit) */
  dir: z.string().optional(),
  quality: z.enum(['draft', 'standard', 'high']).default('standard'),
  hardware: z.boolean().default(true),
  /** (0.9) thumbnail cho nền tảng: AI vẽ lại từ khung hình theo ghi chú + tít app vẽ → `_vN_thumb.jpg` cạnh MP4 */
  thumbnail: z
    .object({
      on: z.boolean().default(false),
      /** ghi chú kiểu ảnh (vd «mặt người ngạc nhiên, nền đỏ») */
      note: z.string().max(500).default(''),
    })
    .optional(),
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
  /** (0.9.4) file source KHÔNG dùng (đường dẫn) — từ bước «Lọc source». Có danh sách này thì nó là quyết định cuối
   *  (app không tự lọc thêm, clip bị gợi ý bỏ mà bạn bật lại vẫn được dùng); không có → app tự lọc theo gợi ý. */
  excludeFiles: z.array(z.string()).max(500).optional(),
  /** số video khác nhau dựng từ cùng source */
  count: z.number().int().min(1).max(20).default(1),
  /**
   * (0.9.2) video thứ `index` trong một lượt «mỗi video một hook» (mỗi hook một job, chung thư mục xuất `name-id`, file
   * `name_v{index+1}.mp4`; cảnh mở đầu / bài nhạc xoay theo `index` để các video không trùng nhau)
   */
  batch: z
    .object({ id: z.string().trim().min(1).max(40), index: z.number().int().min(0).max(19), total: z.number().int().min(1).max(20), name: z.string().trim().min(1).max(80) })
    .optional(),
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
  /** (0.9) thumbnail cho nền tảng `_vN_thumb.jpg` */
  thumbnailFile?: string
  durationSec?: number
  /** nhạc đã dùng (+ lý do Claude chọn theo hook) */
  music?: { title: string; path: string; license?: string; attribution?: string; why?: string }
  /** thân «giọng của mẫu»: các đoạn lời đã dùng (giây trong clip nguồn) */
  speech?: { clip: string; in: number; out: number; text: string }[]
  /**
   * (0.9.6) những gì bản này đã chọn — các video khác trong cùng lượt «mỗi video một hook» đọc để né (không trùng cảnh,
   * cảnh mở đầu, đoạn lời). `moments` = khoá khoảnh khắc `clipId@giây`, mã clip theo đường dẫn file (ổn định giữa các job)
   */
  picks?: { moments: string[]; hook?: { clipId: string; from: number }; speech?: SpeechPick[] }
  warnings: string[]
  error?: string
}

/** (0.9.6) đoạn lời một bản đã dùng (mã clip + giây nguồn + lời) */
export interface SpeechPick {
  clipId: string
  in: number
  out: number
  text: string
}

export interface JobCosts {
  claudeUsd: number
  aiScenes: number
  aiCredits: number
  aiUsd: number
  aiTokens: number
  thumbImages: number
  thumbUsd: number
  thumbTokens: number
}

/** chuỗi chi phí ngắn cho thông báo job (hàm thuần): «Claude ~$0.11 · ảnh thumbnail ~$0.05 · 1 cảnh AI (75 credit)» */
export function costLine(c: JobCosts): string {
  const parts: string[] = []
  if (c.claudeUsd) parts.push(`Claude ~$${c.claudeUsd.toFixed(2)}`)
  if (c.thumbImages) parts.push(`ảnh thumbnail ${c.thumbUsd ? `~$${c.thumbUsd.toFixed(2)}` : c.thumbTokens ? `${Math.round(c.thumbTokens / 1000)}k token` : '(chưa rõ giá)'}`)
  if (c.aiScenes) parts.push(`${c.aiScenes} cảnh AI${c.aiUsd ? ` ~$${c.aiUsd.toFixed(2)}` : c.aiCredits ? ` (${c.aiCredits} credit)` : c.aiTokens ? ` (${Math.round(c.aiTokens / 1000)}k token)` : ''}`)
  return parts.join(' · ')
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
  /** tiền Claude (USD) — cả phần chọn khung thumbnail */
  costUsd?: number
  /** (0.9) chi phí ngoài Claude: cảnh AI (Seedance / ảnh) theo ghi chú, ảnh thumbnail OpenAI. Dùng lại file cũ → không tính */
  costs?: JobCosts
  error?: string
  /** thời gian từng bước (giây) — đo hiệu năng */
  timings?: Record<string, number>
}
