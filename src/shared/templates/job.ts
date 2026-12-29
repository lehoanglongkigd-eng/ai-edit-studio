/**
 * «MẪU NHANH» — một job dựng tự động theo template, dùng chung cho hộp Dựng, hàng đợi job ở main và công cụ MCP
 * (Claude Desktop / Claude Code ra lệnh "edit vài clip thời sự từ thư mục X").
 *
 * Thời sự = HOOK (voice AI đọc lời mở đầu + khung tít) → THÂN (giọng của mẫu do Claude chọn lời, hoặc chỉ nhạc, hoặc
 * nhạc + voice đọc tiếp; chữ rải đều nếu bật) → KẾT (CTA chữ mạnh + SFX chốt hạ).
 * Kiến thức / Beauty (0.10) = HOOK → 3–5 Ý (mỗi ý một tít + lời đọc + cảnh khớp ý đó) → LỜI KẾT; chỉ cần chủ đề + thư mục,
 * Claude viết phần còn trống, ý nào source không có cảnh thì app tạo thẻ chữ (hoặc cảnh AI nếu người dùng chọn).
 */
import { z } from 'zod'
import { WordingSchema } from './wording'
import { SfxLevelSchema, VideoFormSchema, type VideoForm } from './form'
import { hasTopics, TOPIC_MAX } from './takes'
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

/** (0.15) chủ đề riêng cho từng video, theo thứ tự; '' = Claude tự chọn góc kể cho video đó. Chỉ dùng cho phần Claude viết */
const TopicsSchema = z.array(z.string().trim().max(TOPIC_MAX)).max(20).optional()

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
    /**
     * (0.14) nhiều video thì mỗi video một lời: video 1 đọc đúng câu mở đầu đã ghi, các video sau Claude viết câu mở đầu, tít và lời
     * thân khác cho cùng chuyện (chỉ khi thân «giọng AI đọc tiếp» + «AI viết»)
     */
    vary: z.boolean().optional(),
    /** (0.15) chủ đề riêng từng video; video 1 vẫn mở bằng câu đã ghi, chủ đề của nó dùng cho lời thân */
    topics: TopicsSchema,
    /** (0.14) người dùng tự viết sẵn lời cho từng video: video thứ k đọc `scripts[k]` thay cho hook + lời thân ở trên */
    scripts: z
      .array(z.object({ hook: z.string().trim().min(2).max(400), headline: z.string().trim().max(200).optional(), narration: z.string().trim().min(2).max(4000) }))
      .max(20)
      .optional(),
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

// ───────── (0.10) mẫu theo Ý: Kiến thức · Beauty ─────────

export const POINT_KINDS = ['knowledge', 'beauty'] as const
export type PointKind = (typeof POINT_KINDS)[number]

/** một ý của video: nhãn nhỏ («Bí quyết 1», «Bước 2»), tít ngắn trên hình, lời đọc */
export const PointSchema = z.object({
  label: z.string().trim().max(24).optional(),
  title: z.string().trim().min(1).max(90),
  say: z.string().trim().min(2).max(700),
  /** (0.11) tít app tự rút từ lời người dùng → Claude được đặt lại cho gọn */
  auto: z.boolean().optional(),
})
export type Point = z.infer<typeof PointSchema>

/** (0.14) kịch bản người dùng tự viết cho riêng một video */
export const PointsTakeSchema = z.object({
  hook: z.string().trim().min(2).max(400),
  hookTitle: z.string().trim().max(90).default(''),
  points: z.array(PointSchema).min(1).max(12),
  ending: z.string().trim().max(400).default(''),
})

/**
 * (0.13) kiểu chữ của Kiến thức / Beauty: 'box' = tít trong hộp trắng viền đen bóng đỏ, phụ đề đỏ viền trắng như «Mẫu nhanh» ·
 * 'slim' = tít trắng gọn, không hộp · 'sample' = đúng phông, màu của mẫu đã học · 'auto' = app chọn theo kiểu video và mẫu
 */
export const TextLookSchema = z.enum(['auto', 'box', 'slim', 'sample'])
export type TextLook = z.infer<typeof TextLookSchema>

export const PointsParamsSchema = z.object({
  /** chủ đề video (VD «3 lỗi khiến tóc khô khi sấy»); dạng 'live' = muốn lấy đoạn nói về gì; dạng 'music' = muốn thấy cảnh gì */
  topic: z.string().trim().min(2).max(400),
  /** (0.17) xem `VideoFormSchema`. 'text': `points[].title` là chữ hiện trên hình, `say` chép lại đúng chữ đó */
  form: VideoFormSchema.default('voice'),
  /** lời mở đầu giọng AI đọc; trống = Claude viết */
  hook: z.string().trim().max(400).default(''),
  /** tít ngắn trên hình ở đoạn mở đầu; trống = Claude viết (không có Claude: rút từ lời mở đầu) */
  hookTitle: z.string().trim().max(90).default(''),
  /** các ý theo thứ tự; trống = Claude viết 3–5 ý theo chủ đề + footage. (0.17) dạng 'text' nhiều câu ngắn nên tới 12 */
  points: z.array(PointSchema).max(12).default([]),
  /** lời kết giọng AI đọc; trống = Claude viết (người dùng tự ghi các ý thì trống = không có lời kết) */
  ending: z.string().trim().max(400).default(''),
  /**
   * (0.14) nhiều video: người dùng tự viết sẵn kịch bản cho từng video, video thứ k đọc `scripts[k]` (thay cho hook, points, ending ở
   * trên). Bỏ trống và để Claude viết → Claude cũng viết cho mỗi video một kịch bản khác nhau
   */
  scripts: z.array(PointsTakeSchema).max(20).optional(),
  /**
   * (0.14) nhiều video có đọc lời khác nhau không. Bỏ trống: Claude viết thì mỗi video một kịch bản, người dùng tự ghi các ý thì cả
   * lượt đọc chung bài đó. true = video 1 đọc đúng bài tự ghi, các video sau Claude viết khác đi. false = cả lượt chung một bài
   */
  vary: z.boolean().optional(),
  topics: TopicsSchema,
  /**
   * (0.16) «Viết lại bài này»: video (đếm từ 0) người dùng đã bấm viết lại, theo đúng thứ tự bấm. Lúc dựng làm lại y các bước đó nên ra
   * đúng những bài đã xem (Claude trả lời gì app đều nhớ). Chỉ tính cho bài Claude viết trọn
   */
  redo: z.array(z.number().int().min(0).max(19)).max(30).optional(),
  /** thông tin thật về sản phẩm / chủ đề — Claude chỉ được dùng con số, công dụng có ở đây */
  facts: z.string().trim().max(6000).default(''),
  voice: TtsProviderSchema.optional(),
  emotion: VoiceEmotionSchema.default('auto'),
  /** độ dài mong muốn (giây) khi Claude viết lời; độ dài thật theo giọng đọc */
  durationSec: z.number().min(15).max(120).default(40),
  /**
   * ý không có cảnh khớp trong source: 'card' = app vẽ thẻ chữ (miễn phí; (0.15) thiếu từ hai ý thì lấy cảnh gần nhất Claude chọn) ·
   * 'reuse' = dùng cảnh khác đang có ·
   * 'ai' = tạo cảnh bằng Seedance / ảnh OpenAI (TỐN PHÍ, chỉ khi người dùng chọn; chưa bật nguồn nào thì dùng thẻ chữ)
   */
  missing: z.enum(['card', 'reuse', 'ai']).default('card'),
  /**
   * (0.11) ảnh AI minh hoạ (TỐN PHÍ, chỉ khi người dùng chọn): 'missing' = ý không có cảnh khớp thì vẽ ảnh thay thẻ chữ ·
   * 'each' = mỗi ý một ảnh tả đúng lời đang đọc, xen với cảnh quay. Tối đa AI_IMAGE_MAX ảnh mỗi lần dựng.
   */
  illustrate: z.enum(['off', 'missing', 'each']).default('off'),
  /** chuyển cảnh ở đầu mỗi ý (đưa sang CapCut thành chuyển cảnh trong kho CapCut) */
  transitions: z.boolean().default(true),
  subtitles: z.boolean().default(true),
  subtitleWordByWord: z.boolean().default(false),
  /** (0.13) kiểu chữ trên hình, xem `textLookOf` */
  textLook: TextLookSchema.default('auto'),
  mood: MoodChoiceSchema.default('auto'),
  musicPath: z.string().optional(),
  color: z.enum(['original', 'auto']).default('auto'),
  cta: z
    .object({ on: z.boolean().default(false), text: z.string().trim().max(80).optional(), sfx: CtaSfxSchema.default('punch') })
    .default({ on: false, sfx: 'punch' })
    .refine((c) => !c.on || Boolean(c.text?.trim()), { path: ['text'], message: 'Đã bật CTA nhưng chưa có câu chốt.' }),
  notes: z.string().trim().max(1000).optional(),
  wording: WordingSchema.optional(),
})
/** trần số ảnh AI mỗi lần dựng */
export const AI_IMAGE_MAX = 6
/**
 * ý nào của từng kịch bản sẽ có ảnh AI (hàm thuần): thiếu cảnh trước, còn chỗ mới tới ý đã có cảnh. (0.14) Trần ảnh tính cho cả lượt dựng
 * nên nhiều kịch bản chia nhau lần lượt, mỗi kịch bản một ảnh trước rồi mới tới ảnh thứ hai
 */
export function shareImages(mode: PointsParams['illustrate'], scripts: { points: { clipIds: string[] }[] }[]): number[][] {
  const want = scripts.map(({ points }) => {
    if (mode === 'off') return []
    const idx = points.map((_, i) => i)
    return [...idx.filter((i) => !points[i].clipIds.length), ...(mode === 'each' ? idx.filter((i) => points[i].clipIds.length) : [])]
  })
  const out = want.map(() => [] as number[])
  for (let left = AI_IMAGE_MAX; left > 0 && want.some((w) => w.length); )
    want.forEach((w, k) => {
      if (w.length && left > 0) {
        out[k].push(w.shift()!)
        left--
      }
    })
  return out.map((x) => x.sort((a, b) => a - b))
}
/** ý nào sẽ có ảnh AI khi chỉ có một kịch bản (hàm thuần) */
export const imagePoints = (mode: PointsParams['illustrate'], points: { clipIds: string[] }[]): number[] => shareImages(mode, [{ points }])[0]
export type PointsParams = z.output<typeof PointsParamsSchema>
export type PointsParamsInput = z.input<typeof PointsParamsSchema>

/**
 * Mẫu theo ý dùng chung đường ống giọng / nhạc / xuất của Thời sự: hook + lời thân (các ý nối nhau) → tham số dạng «nhạc +
 * giọng AI đọc tiếp», không khung tít tin tức (tít từng ý do planner của mẫu tự đặt) — hàm thuần
 */
export function pointsAsNews(p: PointsParams, s: { hook: string; narration: string }): NewsParams {
  return NewsParamsSchema.parse({
    hook: { text: s.hook.slice(0, 400), ...(p.voice ? { voice: p.voice } : {}), emotion: p.emotion, card: { kicker: '' } },
    look: 'news',
    body: { form: 'voice', narration: s.narration.slice(0, 4000), ai: !s.narration },
    mood: p.mood,
    ...(p.musicPath ? { musicPath: p.musicPath } : {}),
    color: p.color,
    cta: p.cta,
    subtitles: p.subtitles ? 'narration' : 'off',
    subtitleSize: 'small',
    subtitleWordByWord: p.subtitleWordByWord,
    ...(p.notes ? { notes: p.notes } : {}),
    ...(p.wording ? { wording: p.wording } : {}),
  })
}

export const TemplateExportSchema = z.object({
  /** tự xuất MP4 sau khi dựng */
  on: z.boolean().default(true),
  /** thư mục ra (bỏ trống = ~/Movies/CUKCUK) */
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

export const TemplateSpecSchema = z.discriminatedUnion('id', [
  z.object({ id: z.literal('news'), params: NewsParamsSchema }),
  z.object({ id: z.literal('knowledge'), params: PointsParamsSchema }),
  z.object({ id: z.literal('beauty'), params: PointsParamsSchema }),
])
export type TemplateSpec = z.output<typeof TemplateSpecSchema>
export type TemplateId = TemplateSpec['id']

export const TemplateJobSchema = z.object({
  v: z.literal(1).default(1),
  name: z.string().trim().min(1).max(80).default('Video'),
  /** ai ra lệnh: hộp Dựng hay Claude qua MCP */
  /** ui = trên app · mcp = Claude ra lệnh · phone = gửi từ điện thoại (0.10) */
  origin: z.enum(['ui', 'mcp', 'phone']).default('ui'),
  /** thư mục source thô (clip quay, B-roll, ảnh…) */
  sourceFolders: z.array(z.string().min(1)).min(1).max(20),
  /** (0.9.4) file source KHÔNG dùng (đường dẫn) — từ bước «Lọc source». Có danh sách này thì nó là quyết định cuối
   *  (app không tự lọc thêm, clip bị gợi ý bỏ mà bạn bật lại vẫn được dùng); không có → app tự lọc theo gợi ý. */
  excludeFiles: z.array(z.string()).max(500).optional(),
  /** (0.18) file người dùng bỏ khỏi lệnh bằng dấu X: coi như không có trong thư mục. Khác `excludeFiles`: phần còn lại app vẫn tự lọc */
  dropFiles: z.array(z.string().max(1000)).max(2000).optional(),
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
  /** (0.10) dựng xong tự tạo dự án CapCut (Windows) · `style` = mã «mẫu của tôi» học từ dự án CapCut của người dùng */
  capcut: z.object({ on: z.boolean().default(false), style: z.string().max(40).optional() }).optional(),
  /** (0.17) tiếng động; bỏ trống = 'auto' */
  sfx: SfxLevelSchema.optional(),
  /** (0.17) nhãn dán trong kho CapCut, chỉ đặt ở chỗ hợp lời */
  stickers: z.boolean().optional(),
  /** (0.17) ảnh bìa: khung hình mạnh nhất kèm tít, đặt làm bìa dự án CapCut và lưu thành ảnh riêng để đăng */
  cover: z.boolean().optional(),
  template: TemplateSpecSchema,
})
export type TemplateJob = z.output<typeof TemplateJobSchema>
export type TemplateJobInput = z.input<typeof TemplateJobSchema>

/** (0.14) lượt dựng này có mấy lời đọc khác nhau; 1 = các video đọc chung một bài (hàm thuần) */
export function scriptsIn(job: Pick<TemplateJob, 'count' | 'template'>): number {
  const t = job.template
  if (job.count < 2) return 1
  if (t.params.scripts?.length) return Math.min(job.count, t.params.scripts.length)
  // (0.15) đã ghi chủ đề riêng từng video thì tức là muốn mỗi video một bài
  const topics = hasTopics(t.params)
  const differ = t.id === 'news' ? (t.params.vary ?? topics) && t.params.body.form === 'voice' && !t.params.body.voiceFile : (t.params.vary ?? (topics || !t.params.points.length))
  return differ ? job.count : 1
}

export interface TemplateKind {
  id: TemplateId | 'batch'
  label: string
  hint: string
  ready: boolean
}

export const TEMPLATE_KINDS: TemplateKind[] = [
  { id: 'news', label: 'Thời sự', hint: 'Hook voice AI + khung tít → giọng của mẫu / nhạc (Claude chọn) → CTA chốt hạ', ready: true },
  { id: 'knowledge', label: 'Kiến thức', hint: 'Chủ đề + thư mục → mở đầu, 3–5 ý có tít + cảnh khớp từng ý, lời kết', ready: true },
  { id: 'beauty', label: 'Beauty', hint: 'Như Kiến thức, tông hồng nhẹ, giữ lời đúng với thông tin sản phẩm', ready: true },
  { id: 'batch', label: 'Hàng loạt', hint: 'Sắp có', ready: false },
]

export const templateLabel = (id: TemplateId): string => TEMPLATE_KINDS.find((k) => k.id === id)?.label ?? id
/**
 * (0.17) lượt dựng thuộc dạng nào; Thời sự kiểu cũ giữ giọng trong clip cũng là cắt lời thật nhưng vẫn mở bằng giọng AI. Lượt dựng từ bản 0.16
 * trở về trước đọc thẳng từ đĩa nên chưa có mục này: hồi đó chỉ có đọc lời
 */
export const formOfJob = (job: Pick<TemplateJob, 'template'>): VideoForm => (job.template.id === 'news' ? 'voice' : (job.template.params.form ?? 'voice'))

// ───────── trạng thái job (hàng đợi ở main, hiện ở bảng job và trả cho Claude qua MCP) ─────────

export const JobStatusSchema = z.enum(['queued', 'running', 'done', 'error', 'cancelled'])
export type JobStatus = z.infer<typeof JobStatusSchema>

export interface JobVariant {
  index: number
  status: JobStatus
  /** (0.14) tít của riêng video này, khi mỗi video một kịch bản */
  title?: string
  /** file dự án (mở lại để chỉnh / «Sửa bằng lời») */
  projectFile?: string
  /** MP4 đã xuất */
  videoFile?: string
  /** ảnh xem trước (vài khung ghép) */
  previewFile?: string
  /** (0.9) thumbnail cho nền tảng `_vN_thumb.jpg` · (0.17) hoặc ảnh bìa app ghép từ khung hình và tít */
  thumbnailFile?: string
  /** (0.10) dự án CapCut đã tạo */
  capcut?: { name: string; folder: string; notes: string[] }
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

/** kịch bản một video trong kế hoạch */
export interface PlanScript {
  /** (0.15) chủ đề người dùng chọn cho video này */
  topic?: string
  /** (0.14) góc kể của video này, khi mỗi video một kịch bản */
  angle?: string
  hook: string
  hookTitle: string
  /** (0.16) nhãn và tít trong hộp chữ lớn lúc mở đầu, có khi khác `hookTitle` */
  kicker?: string
  headline?: string
  hookClip?: string
  /** (0.17) cắt livestream: câu mở màn nằm ở giây này của `hookClip` */
  hookAt?: number
  /** (0.16) Claude viết bài này nên bấm «Viết lại» được; bài người dùng tự viết thì không */
  ai?: boolean
  points: { label?: string; title: string; say: string; clipIds: string[]; /** (0.15) source không có cảnh đúng việc, `clipIds` là cảnh gần nhất */ near?: boolean; /** mô tả ảnh AI sẽ vẽ cho ý này */ image?: string; /** (0.18) video chỉ có nhạc: lấy từ giây nào đến giây nào trong clip */ at?: { from: number; to: number }; /** (0.18) cảnh này chiếu chậm */ slow?: boolean }[]
  ending: string
  /** thời lượng đọc ước tính (giây) */
  sec?: number
}

/** (0.11) app hiểu gì trong source và định xếp thế nào — xem trước khi dựng, và xem lại ở lệnh đã dựng */
export interface JobPlan {
  /** source nói về gì */
  topic: string
  clips: { id: string; name: string; path?: string; kind: 'video' | 'image'; durationSec: number; what: string; /** lý do không dùng */ skip?: string }[]
  /** kịch bản (của video đầu); null = Thời sự: lời và thứ tự cảnh chọn lúc dựng */
  script: PlanScript | null
  /** (0.14) mỗi video một kịch bản → đủ kịch bản theo thứ tự video; không có = các video chung `script` */
  scripts?: PlanScript[]
  /** thời lượng đọc ước tính (giây) */
  sec: number
  costUsd: number
  warnings: string[]
}

/** (0.16) lượt dựng đang cần người dùng: máy tính, điện thoại và thông báo Windows cùng đọc chỗ này */
export interface JobNeed {
  /** hands = app đang tự bấm trong CapCut, rời chuột ra · open = CapCut đang mở dự án khác, chờ về trang chủ (0.17) · voice = chờ người dùng tạo giọng trong CapCut */
  kind: 'hands' | 'open' | 'voice'
  /** tên dự án giọng trong CapCut */
  project: string
  /** giọng cần chọn */
  voice?: string
  /** vì sao app không tự bấm được */
  why?: string
  /** có nút cho app làm tiếp (voice: bấm lại, open: đóng dự án đang mở). Chỉ khi chưa bấm «Tạo lời nói» lần nào nên không lo trừ điểm hai lần */
  retry?: boolean
  /** CapCut đã tạo được mấy câu trên tổng số */
  have?: number
  total?: number
}

export interface JobState {
  id: string
  job: TemplateJob
  status: JobStatus
  /** 0..1 */
  progress: number
  stage: string
  message: string
  need?: JobNeed
  /** (0.10) lưu ý chung của cả mẻ (thiếu cảnh, nhạc…) — hiện ở bảng Job và màn hình ra lệnh */
  notes?: string[]
  /** (0.11) kịch bản + cảnh cho từng ý (mẫu theo ý) */
  plan?: JobPlan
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
  /** (0.17) nghe bản ghi dài: dự kiến nghe xong lúc nào (ms), tính theo tốc độ thật đang chạy */
  heardAt?: number
}
