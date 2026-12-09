/**
 * CLAUDE XEM MẪU: khung hình (giữa shot + ngay sau điểm cắt) của 1–5 clip mẫu + số đo (nhịp, hoà tan, BPM, độ to, lời nói)
 * + câu lệnh của người dùng → phân tích có cấu trúc: từng loại chữ (phông nhìn thấy, phông có sẵn gần nhất, phông Google
 * có tiếng Việt, màu, viền, hiệu ứng vào/ra + tốc độ, số chữ mỗi lần hiện), chuyển cảnh, zoom, nhạc (mood + câu tìm),
 * SFX hay gặp, quy tắc dựng. Chỉ có câu lệnh (không clip) → cùng cấu trúc, suy ra từ lời mô tả.
 * Claude KHÔNG nghe được âm thanh: SFX ở đây là đoán theo hình + số đo; phần nghe thật ở audio.ts.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { z } from 'zod'
import { COLOR_LOOKS } from '@shared/color'
import { FONT_CATALOG } from '@shared/fonts'
import { MusicMoodSchema } from '@shared/music-mood'
import { EffectTypeSchema, TextAnimationTypeSchema, TransitionTypeSchema } from '@shared/schema/project'
import { SfxTriggerSchema } from '@shared/schema/sample'
import { SFX } from '@shared/sfx'
import { claudeClient } from '../brain/claude/client'
import { costUsd } from '../brain/claude/pricing'
import { runFfmpegCapture, type FfmpegBins } from '../media/ffmpeg'
import { DEFAULT_CLAUDE_MODEL } from '../ai/providers/llm'
import { sampleTimes } from '../ai/copystyle'

const HEX = z.string().describe('Mã màu dạng #RRGGBB')
const FONT_IDS = FONT_CATALOG.map((f) => f.id) as [string, ...string[]]
const LOOK_IDS = COLOR_LOOKS.map((l) => l.id) as [string, ...string[]]
const SFX_IDS = SFX.map((s) => s.id) as [string, ...string[]]

export const SampleTextLookSchema = z.object({
  role: z.enum(['subtitle', 'title', 'caption']).describe('subtitle = phụ đề chạy theo lời; title = chữ lớn / tít nhấn; caption = chú thích nhỏ, nhãn, giá'),
  present: z.boolean(),
  position: z.enum(['top', 'middle', 'bottom']),
  fontSeen: z.string().describe('Tên phông nếu nhận ra (vd "Bungee", "Montserrat ExtraBold", "SVN-Gilroy"); không chắc thì mô tả ngắn (vd "không chân, rất đậm, bo tròn")'),
  fontId: z.enum(FONT_IDS).describe('Phông CÓ SẴN trong app giống nhất'),
  googleFont: z.string().describe('Tên họ phông trên Google Fonts CÓ tiếng Việt giống nhất (đúng tên trên fonts.google.com, vd "Be Vietnam Pro", "Bungee"); rỗng nếu phông có sẵn đã đúng'),
  paidFont: z.boolean().describe('Phông trong mẫu là phông trả phí / riêng (SVN-, UTM-, phông riêng của CapCut…) nên không tải miễn phí được'),
  weight: z.enum(['regular', 'semibold', 'bold', 'black']),
  italic: z.boolean(),
  color: HEX.describe('Màu chữ chính'),
  strokeColor: HEX.optional(),
  strokeWidth: z.number().describe('Độ dày viền chữ px trên khung 1080 (0 = không viền)'),
  boxColor: HEX.optional().describe('Màu khối nền sau chữ (nếu có)'),
  boxRadius: z.number().describe('Bo góc khối nền px (0 = vuông)'),
  shadow: z.boolean().describe('Có bóng đổ chữ'),
  uppercase: z.boolean(),
  size: z.enum(['small', 'medium', 'large', 'huge']),
  letterSpacing: z.enum(['tight', 'normal', 'wide']),
  animIn: TextAnimationTypeSchema.describe('Hiệu ứng chữ hiện ra gần nhất'),
  animInSpeed: z.enum(['instant', 'fast', 'normal', 'slow']),
  animOut: TextAnimationTypeSchema,
  wordsMin: z.number().int().describe('Phụ đề: ít nhất bao nhiêu chữ mỗi lần hiện (tít: 0)'),
  wordsMax: z.number().int().describe('Phụ đề: nhiều nhất bao nhiêu chữ mỗi lần hiện (tít: 0)'),
  highlight: z.enum(['none', 'karaoke', 'keywords']).describe('karaoke = tô màu từng từ đang đọc; keywords = vài từ khoá đổi màu'),
  highlightColor: HEX.optional(),
  holdSec: z.number().describe('Tít / chú thích hiện bao nhiêu giây (0 = theo cảnh)'),
  note: z.string().describe('Mô tả 1 câu tiếng Việt kiểu chữ này'),
})

export const SampleAnalysisSchema = z.object({
  summary: z.string().describe('1–2 câu tiếng Việt mô tả phong cách dựng'),
  texts: z.array(SampleTextLookSchema).describe('Mỗi loại chữ một mục (phụ đề, tít, chú thích) — kể cả loại không có (present=false)'),
  transitions: z
    .array(z.object({ type: TransitionTypeSchema, share: z.number().describe('tỉ lệ 0..1 trong các lần chuyển cảnh'), speed: z.enum(['fast', 'normal', 'slow']) }))
    .describe('Kiểu chuyển cảnh, nhiều nhất đứng đầu; chỉ cắt thẳng → [{type:"none", share:1}]'),
  stickers: z.enum(['none', 'few', 'many']),
  stickerNotes: z.string(),
  colorLook: z.enum(LOOK_IDS),
  overlays: z.array(z.object({ effect: EffectTypeSchema, intensity: z.number().describe('0..1') })),
  zoom: z.object({ punchIn: z.boolean().describe('đẩy zoom nhanh vào chủ thể'), slowZoom: z.boolean().describe('zoom chậm liên tục'), shake: z.boolean().describe('rung hình nhấn mạnh') }),
  music: z.object({
    present: z.boolean(),
    mood: MusicMoodSchema,
    genre: z.string().describe('Thể loại nhạc đoán được (tiếng Việt)'),
    query: z.string().describe('3–6 từ TIẾNG ANH để tìm nhạc miễn phí giống (vd "upbeat electronic pop energetic")'),
  }),
  energy: z.enum(['calm', 'medium', 'fast']),
  sfx: z
    .array(
      z.object({
        trigger: SfxTriggerSchema,
        sound: z.enum([...SFX_IDS, 'other'] as [string, ...string[]]).describe('Âm có sẵn giống nhất; "other" nếu không âm nào giống (vd tiếng máy tính tiền, tiếng camera cổ)'),
        otherQuery: z.string().describe('Chỉ khi sound="other": 2–4 từ TIẾNG ANH tả âm để tìm SFX miễn phí (vd "cash register ding"); còn lại để rỗng'),
        offsetSec: z.number().describe('lệch so với mốc, giây (âm = trước mốc)'),
        every: z.number().int().describe('1 = mọi mốc'),
        why: z.string(),
      }),
    )
    .describe('SFX nên chèn để giống mẫu (mốc + âm giống nhất); rỗng nếu mẫu không dùng SFX'),
  rules: z.array(z.string()).describe('5–10 quy tắc dựng cụ thể, đo được (tiếng Việt)'),
})
export type SampleAnalysis = z.infer<typeof SampleAnalysisSchema>
export type SampleTextLook = z.infer<typeof SampleTextLookSchema>

/** Số đo gửi kèm cho Claude (đã đo bằng FFmpeg) */
export interface ClipFacts {
  name: string
  path: string
  width: number
  height: number
  durationSec: number
  cuts: number[]
  dissolves: { t: number; durationSec: number }[]
  flashes: number[]
  medianShotSec: number | null
  bpm: number | null
  cutsOnBeat: number | null
  lufs: number | null
  speechRatio: number | null
  underVoiceDb: number | null
  /** SFX nghe được trong âm thanh (đã đo) — tóm tắt cho Claude */
  sfxHeard?: string
}

export interface ClaudeSampleOptions {
  bins: FfmpegBins
  apiKey: string
  model?: string
  clips: ClipFacts[]
  prompt?: string
  signal?: AbortSignal
}

/** Tổng số ảnh gửi Claude cho mọi clip (chi phí ~0,15–0,25 USD) */
const MAX_IMAGES = 24

function factsText(c: ClipFacts, i: number): string {
  const f = (v: number | null, d = 2): string => (v == null ? '?' : v.toFixed(d))
  return [
    `Clip mẫu ${i + 1} «${c.name}»: ${c.width}×${c.height}, dài ${c.durationSec.toFixed(1)}s, ${c.cuts.length + 1} shot, trung vị ${f(c.medianShotSec)}s/shot.`,
    c.dissolves.length ? `Hoà tan / mờ dần đo được: ${c.dissolves.length} lần, dài ${c.dissolves.map((d) => d.durationSec.toFixed(2)).join(', ')}s.` : 'Không đo thấy hoà tan (chủ yếu cắt thẳng hoặc chuyển cảnh nhanh).',
    c.flashes.length ? `Chớp sáng: ${c.flashes.length} lần.` : '',
    c.bpm ? `Nhạc ~${Math.round(c.bpm)} BPM, ${Math.round((c.cutsOnBeat ?? 0) * 100)}% điểm cắt trúng nhịp. Độ to ${f(c.lufs, 1)} LUFS.` : 'Không đo được nhịp nhạc.',
    c.speechRatio != null ? `Có lời ${Math.round(c.speechRatio * 100)}% thời lượng${c.underVoiceDb != null ? `, nhạc thấp hơn giọng ~${c.underVoiceDb.toFixed(0)} dB` : ''}.` : '',
    c.sfxHeard ? `SFX nghe được (đo từ âm thanh): ${c.sfxHeard}` : '',
  ]
    .filter(Boolean)
    .join(' ')
}

/** Gọi Claude phân tích mẫu → kết quả + chi phí (USD) */
export async function claudeAnalyzeSample(o: ClaudeSampleOptions): Promise<{ analysis: SampleAnalysis; costUsd: number }> {
  const model = o.model || DEFAULT_CLAUDE_MODEL
  const content: Anthropic.Beta.BetaContentBlockParam[] = []
  const dir = o.clips.length ? await mkdtemp(join(tmpdir(), 'nsv-sample-')) : null
  try {
    const per = o.clips.length ? Math.max(6, Math.floor(MAX_IMAGES / o.clips.length)) : 0
    for (const [ci, c] of o.clips.entries()) {
      content.push({ type: 'text', text: factsText(c, ci) })
      const nShot = Math.max(4, Math.round(per * 0.65))
      const times = sampleTimes(c.cuts, Math.min(c.durationSec, 180), nShot, per - nShot)
      for (const [i, { t, kind }] of times.entries()) {
        const f = join(dir!, `c${ci}-f${i}.jpg`)
        await runFfmpegCapture(o.bins, ['-loglevel', 'error', '-ss', t.toFixed(2), '-i', c.path, '-frames:v', '1', '-vf', 'scale=720:720:force_original_aspect_ratio=decrease', '-q:v', '4', f], o.signal).catch((e) => {
          if (o.signal?.aborted) throw e
        })
        const data = await readFile(f).catch(() => null)
        if (!data) continue
        content.push({ type: 'text', text: `Clip ${ci + 1} — giây ${t.toFixed(1)}${kind === 'cut' ? ' (ngay sau điểm cắt)' : ''}` })
        content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: data.toString('base64') } })
      }
    }
    const fonts = FONT_CATALOG.map((f) => `${f.id} (${f.family})`).join(', ')
    content.push({
      type: 'text',
      text: [
        o.clips.length
          ? 'Người dùng muốn app dựng video mới Y CHANG phong cách các clip mẫu trên («edit theo mẫu»). Phân tích thật kỹ từng loại chữ trên màn hình: phông (tên nếu nhận ra), độ đậm, màu, viền, khối nền, bóng, in hoa, cỡ, giãn chữ, vị trí, hiệu ứng hiện/ẩn và tốc độ, mỗi lần hiện mấy chữ, có tô màu từ không, tít hiện bao lâu.'
          : 'Người dùng KHÔNG gửi clip mẫu, chỉ mô tả bằng lời kiểu edit mong muốn. Suy ra đầy đủ các trường cho đúng ý họ; chỗ họ không nói thì chọn kiểu phổ biến nhất của video ngắn TikTok / Reels Việt Nam hợp với mô tả.',
        o.prompt?.trim() ? `Lời dặn của người dùng (ưu tiên hơn mẫu khi mâu thuẫn): «${o.prompt.trim()}»` : '',
        `Phông có sẵn trong app (chọn fontId trong số này): ${fonts}.`,
        'googleFont: chỉ ghi phông Google Fonts CÓ bộ chữ tiếng Việt, đúng chính tả tên họ; nếu phông trong mẫu là phông trả phí (SVN-, UTM-, phông riêng CapCut) thì paidFont=true và googleFont là phông miễn phí gần nhất.',
        'Chuyển cảnh: dựa cả vào số đo hoà tan / chớp sáng ở trên. Zoom: đẩy nhanh, zoom chậm, rung.',
        'Nhạc: Claude không nghe được — dựa vào BPM / độ to đo được + hình ảnh để đoán mood và câu tìm nhạc. SFX: nếu có dòng «SFX nghe được» thì đó là thời điểm THẬT (đo từ âm thanh) — chọn loại âm hợp với hình lúc đó (vd whoosh ở chuyển cảnh nhanh, pop khi chữ bật ra, ding khi hiện giá); không có thì chỉ đoán khi kiểu video này thường dùng SFX.',
        'Quy tắc dựng: cụ thể, đo được (vd "3 giây đầu cắt 0,5s/shot kèm tít lớn", "phụ đề 2–3 chữ mỗi lần, chữ vàng viền đen").',
      ]
        .filter(Boolean)
        .join('\n'),
    })
    const fmt = zodOutputFormat(SampleAnalysisSchema)
    const stream = claudeClient(o.apiKey).beta.messages.stream(
      {
        model,
        max_tokens: 12000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        thinking: { type: 'adaptive' },
        output_config: { effort: 'medium', format: { type: 'json_schema', schema: fmt.schema } },
        messages: [{ role: 'user', content }],
      },
      { signal: o.signal },
    )
    const msg = await stream.finalMessage()
    if (msg.stop_reason === 'refusal') throw new Error('Claude từ chối phân tích mẫu này.')
    if (msg.stop_reason === 'max_tokens') throw new Error('Claude trả lời bị cắt ngang — thử lại với ít clip hơn.')
    const text = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('')
    return { analysis: fmt.parse(text) as SampleAnalysis, costUsd: costUsd(model, msg.usage) }
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}
