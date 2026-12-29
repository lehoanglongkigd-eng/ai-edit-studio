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

const TEXT_ROLE = z.enum(['subtitle', 'title', 'caption']).describe('subtitle = phụ đề chạy theo lời; title = chữ lớn / tít nhấn; caption = chú thích nhỏ, nhãn, giá')

/** kiểu chữ (học từ 0.8) */
const TEXT_STYLE = {
  role: TEXT_ROLE,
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
}

/** 0.9: đo kỹ để chép y chang (vị trí, khối nền, viền, bóng lệch, nhãn) */
const TEXT_LAYOUT = {
  y: z.number().describe('Tâm DỌC của khối chữ (kể cả khối nền) đo trên ảnh: 0 = mép trên, 1 = mép dưới (vd box giữa màn hình ≈ 0.45, phụ đề sát đáy ≈ 0.78)'),
  x: z.number().describe('Tâm NGANG của khối chữ: 0 = mép trái, 1 = mép phải (giữa = 0.5)'),
  widthFrac: z.number().describe('Bề rộng khối chữ / khối nền so với chiều rộng khung (0..1, vd 0.8)'),
  align: z.enum(['left', 'center', 'right']),
  lines: z.number().int().describe('Số dòng chữ thường thấy (1–6)'),
  wordsPerLine: z.number().int().describe('Số chữ (từ) mỗi dòng thường thấy'),
  example: z.string().describe('Chép đúng một đoạn chữ thấy trong mẫu (giữ dấu tiếng Việt); rỗng nếu không đọc được'),
  timing: z
    .enum(['hook', 'video', 'scene', 'end', 'speech'])
    .describe('hook = chỉ đầu video; video = khối chữ GIỮ NGUYÊN suốt video; scene = mỗi đoạn một chữ mới; end = cuối video (kêu gọi); speech = chạy theo lời'),
  boxPadding: z.number().describe('Đệm trong khối nền, px trên khung 1080 (0 nếu không có khối)'),
  boxBorderColor: z.string().describe('Màu viền khối nền #RRGGBB; rỗng nếu không viền'),
  boxBorderWidth: z.number().describe('Độ dày viền khối nền px trên khung 1080 (0 = không viền)'),
  boxShadowColor: z.string().describe('Màu bóng của khối nền #RRGGBB (vd bóng đỏ lệch kiểu tin tức); rỗng nếu không có'),
  boxShadowOffset: z.number().describe('Bóng khối nền lệch xuống-phải bao nhiêu px trên khung 1080 (0 = không có)'),
  boxShadowBlur: z.number().describe('Độ mờ bóng khối nền px (0 = bóng đặc, sắc nét)'),
  textShadowColor: z.string().describe('Màu bóng chữ #RRGGBB; rỗng nếu không có bóng chữ'),
  kickerText: z.string().describe('Nhãn nhỏ dính trên khối chữ (vd "CHẤN ĐỘNG", "TIN NÓNG"); rỗng nếu không có'),
  kickerColor: z.string().describe('Màu chữ của nhãn #RRGGBB; rỗng nếu không có nhãn'),
  kickerBoxColor: z.string().describe('Màu nền của nhãn #RRGGBB; rỗng nếu không có nhãn'),
}

export const SampleTextLookSchema = z.object({ ...TEXT_STYLE, ...TEXT_LAYOUT })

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
export type SampleAnalysis = z.infer<typeof SampleAnalysisSchema> & { /** (0.17) */ about?: SampleAboutWire }
export type SampleTextLook = z.infer<typeof SampleTextLookSchema>

/**
 * Dạng GỬI CLAUDE (0.9): API structured output từ chối lược đồ quá lớn («compiled grammar is too large»). Một lược đồ
 * gộp kiểu chữ + số đo bố cục + danh sách dài (41 phông, 72 chuyển cảnh, 72 SFX) vượt giới hạn → tách 2 lượt hỏi song
 * song trên cùng khung hình: (1) phong cách chung — danh sách dài thành chữ tự do (danh sách hợp lệ nằm trong lời
 * nhắn), màu tuỳ chọn là chuỗi rỗng; (2) đo bố cục từng loại chữ. `normalizeSampleAnalysis` ghép + đưa về dạng chuẩn.
 */
const COLOR_OR_EMPTY = z.string().describe('Mã màu #RRGGBB; rỗng nếu không có')
export const SampleTextStyleWireSchema = z.object({
  ...TEXT_STYLE,
  fontId: z.string().describe('Phông CÓ SẴN trong app giống nhất — đúng một id trong danh sách phông ở lời nhắn'),
  strokeColor: COLOR_OR_EMPTY.describe('Màu viền chữ #RRGGBB; rỗng nếu không viền'),
  boxColor: COLOR_OR_EMPTY.describe('Màu khối nền sau chữ #RRGGBB; rỗng nếu không có khối'),
  highlightColor: COLOR_OR_EMPTY.describe('Màu tô từ / từ khoá #RRGGBB; rỗng nếu không tô'),
})
export const SampleAnalysisWireSchema = SampleAnalysisSchema.extend({
  texts: z.array(SampleTextStyleWireSchema).describe('Mỗi loại chữ một mục (phụ đề, tít, chú thích) — kể cả loại không có (present=false)'),
  transitions: z
    .array(z.object({ type: z.string().describe('Một id chuyển cảnh trong danh sách ở lời nhắn'), share: z.number().describe('tỉ lệ 0..1 trong các lần chuyển cảnh'), speed: z.enum(['fast', 'normal', 'slow']) }))
    .describe('Kiểu chuyển cảnh, nhiều nhất đứng đầu; chỉ cắt thẳng → [{type:"none", share:1}]'),
  sfx: z
    .array(
      z.object({
        trigger: SfxTriggerSchema,
        sound: z.string().describe('Id âm có sẵn giống nhất (danh sách ở lời nhắn); "other" nếu không âm nào giống'),
        otherQuery: z.string().describe('Chỉ khi sound="other": 2–4 từ TIẾNG ANH tả âm để tìm SFX miễn phí (vd "cash register ding"); còn lại để rỗng'),
        offsetSec: z.number().describe('lệch so với mốc, giây (âm = trước mốc)'),
        every: z.number().int().describe('1 = mọi mốc'),
        why: z.string(),
      }),
    )
    .describe('SFX nên chèn để giống mẫu (mốc + âm giống nhất); rỗng nếu mẫu không dùng SFX'),
})
/** (0.17) clip này là loại video gì. Hỏi chung lượt đo bố cục vì lược đồ kia đã sát giới hạn của API */
const ABOUT = z.object({
  form: z
    .enum(['voice', 'text', 'music', 'live'])
    .describe('voice = có giọng đọc / lồng tiếng kể chuyện trên các cảnh; text = chỉ nhạc và chữ trên hình, không ai nói; music = chỉ nhạc, trên hình không có câu chữ nào (logo, chữ in sẵn trên sản phẩm không tính); live = người trong hình nói thật và lời đó là nội dung chính (livestream, bán hàng, phỏng vấn, nói trước máy)'),
  subject: z.enum(['knowledge', 'beauty']).describe('beauty = làm đẹp: tóc, da, trang điểm, mỹ phẩm, thời trang; knowledge = mọi chuyện khác'),
  name: z.string().describe('Tên 2–4 chữ tiếng Việt gọi đúng KIỂU video này, để lần sau nhìn vào là biết dùng cho loại bài nào: chất của nó cộng với loại chuyện (vd "Cảnh báo kịch tính", "Cận cảnh son bóng", "Mẹo bếp vui", "Kể chuyện chậm rãi"). Không chép tên video, không ghi tên người, tên kênh, tên hãng; không dùng chữ "mẫu", "video", "clip"'),
  coverSec: z.number().describe('Giây của khung dễ nhận ra và đẹp nhất trong các khung ở trên (tít hoặc chủ thể rõ) — đúng một số giây đã ghi'),
})
export type SampleAboutWire = z.infer<typeof ABOUT>

export const SampleLayoutWireSchema = z.object({
  about: ABOUT.optional(),
  texts: z.array(z.object({ role: TEXT_ROLE, ...TEXT_LAYOUT })).describe('Mỗi loại chữ THẤY trong mẫu một mục (phụ đề, tít, chú thích)'),
})
export type SampleLayoutWire = z.infer<typeof SampleLayoutWireSchema>
export type SampleAnalysisWire = z.infer<typeof SampleAnalysisWireSchema>

const HEX_RE = /^#[0-9a-f]{6}$/i
const hexOrNone = (v: string | undefined): string | undefined => {
  const s = (v ?? '').trim()
  if (HEX_RE.test(s)) return s
  return /^#[0-9a-f]{3}$/i.test(s) ? `#${[...s.slice(1)].map((c) => c + c).join('')}`.toUpperCase() : undefined
}
const TRANSITION_IDS = new Set<string>(TransitionTypeSchema.options)
const fold = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '')

/** đoán id phông: đúng id → giữ; trùng tên họ (fontId / googleFont / fontSeen) → id đó; không thì phông đầu danh sách */
function pickFontId(t: { fontId: string; googleFont: string; fontSeen: string }): string {
  if (FONT_IDS.includes(t.fontId)) return t.fontId
  for (const name of [t.fontId, t.googleFont, t.fontSeen]) {
    const k = fold(name ?? '')
    if (!k) continue
    const hit = FONT_CATALOG.find((f) => fold(f.id) === k || fold(f.family) === k) ?? FONT_CATALOG.find((f) => k.includes(fold(f.family)))
    if (hit) return hit.id
  }
  return FONT_IDS[0]
}

type TextLayout = SampleLayoutWire['texts'][number]

/** bố cục mặc định khi lượt đo không trả loại chữ này (hàm thuần) */
export function defaultTextLayout(t: Pick<SampleTextLook, 'role' | 'position' | 'wordsMax'>): Omit<TextLayout, 'role'> {
  return {
    y: t.position === 'top' ? 0.18 : t.position === 'middle' ? 0.45 : 0.78,
    x: 0.5,
    widthFrac: t.role === 'caption' ? 0.6 : 0.84,
    align: 'center',
    lines: t.role === 'title' ? 2 : 1,
    wordsPerLine: t.wordsMax > 0 ? t.wordsMax : 5,
    example: '',
    timing: t.role === 'subtitle' ? 'speech' : t.role === 'title' ? 'hook' : 'scene',
    boxPadding: 0,
    boxBorderColor: '',
    boxBorderWidth: 0,
    boxShadowColor: '',
    boxShadowOffset: 0,
    boxShadowBlur: 0,
    textShadowColor: '',
    kickerText: '',
    kickerColor: '',
    kickerBoxColor: '',
  }
}

/**
 * Câu trả lời dạng gửi Claude → dạng chuẩn (hàm thuần): ghép số đo bố cục theo loại chữ (theo thứ tự), id lạ → gần nhất / bỏ,
 * màu sai → không có. Không có số đo (lượt đo không thấy loại chữ đó) → bố cục mặc định theo vị trí.
 */
export function normalizeSampleAnalysis(w: SampleAnalysisWire, layout?: SampleLayoutWire | null): SampleAnalysis {
  const pool = [...(layout?.texts ?? [])]
  const texts = w.texts.map((t) => {
    const { strokeColor, boxColor, highlightColor, ...rest } = t
    const sc = hexOrNone(strokeColor)
    const bc = hexOrNone(boxColor)
    const hc = hexOrNone(highlightColor)
    const i = pool.findIndex((l) => l.role === t.role)
    const { role: _r, ...lay } = i >= 0 ? pool.splice(i, 1)[0] : { role: t.role, ...defaultTextLayout(t) }
    return { ...rest, ...lay, fontId: pickFontId(t), ...(sc ? { strokeColor: sc } : {}), ...(bc ? { boxColor: bc } : {}), ...(hc ? { highlightColor: hc } : {}) }
  })
  const transitions = w.transitions
    .map((x) => ({ ...x, type: x.type.trim().toLowerCase() }))
    .filter((x): x is SampleAnalysis['transitions'][number] => TRANSITION_IDS.has(x.type))
  const sfx = w.sfx.map((x) => {
    const id = x.sound.trim()
    if (id === 'other' || SFX_IDS.includes(id)) return { ...x, sound: id }
    // id lạ → tìm SFX miễn phí theo chính câu Claude ghi
    return { ...x, sound: 'other', otherQuery: x.otherQuery.trim() || id.replace(/[-_]+/g, ' ') }
  })
  return { ...w, texts, transitions: transitions.length ? transitions : [{ type: 'none', share: 1, speed: 'normal' }], sfx, ...(layout?.about ? { about: layout.about } : {}) }
}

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

/** Tổng số ảnh gửi Claude cho mọi clip — gửi 2 lượt (phong cách + bố cục chữ), chi phí ~0,25–0,45 USD */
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
    const transitionIds = TransitionTypeSchema.options.join(', ')
    const sfxIds = SFX.map((s) => `${s.id} (${s.label})`).join(', ')
    const shared = content.slice()
    content.push({
      type: 'text',
      text: [
        o.clips.length
          ? 'Người dùng muốn app dựng video mới Y CHANG phong cách các clip mẫu trên («edit theo mẫu»). Phân tích thật kỹ từng loại chữ trên màn hình: phông (tên nếu nhận ra), độ đậm, màu, viền, khối nền, bóng, in hoa, cỡ, giãn chữ, vị trí, hiệu ứng hiện/ẩn và tốc độ, mỗi lần hiện mấy chữ, có tô màu từ không, tít hiện bao lâu.'
          : 'Người dùng KHÔNG gửi clip mẫu, chỉ mô tả bằng lời kiểu edit mong muốn. Suy ra đầy đủ các trường cho đúng ý họ; chỗ họ không nói thì chọn kiểu phổ biến nhất của video ngắn TikTok / Reels Việt Nam hợp với mô tả.',
        o.prompt?.trim() ? `Lời dặn của người dùng (ưu tiên hơn mẫu khi mâu thuẫn): «${o.prompt.trim()}»` : '',
        `Phông có sẵn trong app (chọn fontId trong số này): ${fonts}.`,
        `Chuyển cảnh có sẵn (transitions[].type chọn trong số này): ${transitionIds}.`,
        `Âm SFX có sẵn (sfx[].sound chọn trong số này, hoặc "other"): ${sfxIds}.`,
        'googleFont: chỉ ghi phông Google Fonts CÓ bộ chữ tiếng Việt, đúng chính tả tên họ; nếu phông trong mẫu là phông trả phí (SVN-, UTM-, phông riêng CapCut) thì paidFont=true và googleFont là phông miễn phí gần nhất.',
        'Chuyển cảnh: dựa cả vào số đo hoà tan / chớp sáng ở trên. Zoom: đẩy nhanh, zoom chậm, rung.',
        'Nhạc: Claude không nghe được — dựa vào BPM / độ to đo được + hình ảnh để đoán mood và câu tìm nhạc. SFX: nếu có dòng «SFX nghe được» thì đó là thời điểm THẬT (đo từ âm thanh) — chọn loại âm hợp với hình lúc đó (vd whoosh ở chuyển cảnh nhanh, pop khi chữ bật ra, ding khi hiện giá); không có thì chỉ đoán khi kiểu video này thường dùng SFX.',
        'Quy tắc dựng: cụ thể, đo được (vd "3 giây đầu cắt 0,5s/shot kèm tít lớn", "phụ đề 2–3 chữ mỗi lần, chữ vàng viền đen").',
      ]
        .filter(Boolean)
        .join('\n'),
    })
    // lượt 2: đo bố cục chữ trên cùng khung hình (lược đồ riêng — gộp chung thì API từ chối vì quá lớn)
    const layoutContent: Anthropic.Beta.BetaContentBlockParam[] = [
      ...shared,
      {
        type: 'text',
        text: [
          o.clips.length
            ? 'Người dùng muốn app dựng video mới Y CHANG các clip mẫu trên. ĐO bố cục từng loại chữ thấy trên màn hình (phụ đề, tít, chú thích) để app chép đúng vị trí và khối nền.'
            : 'Người dùng KHÔNG gửi clip mẫu, chỉ mô tả kiểu edit bằng lời. Suy ra bố cục chữ hợp ý họ; chỗ không nói thì chọn kiểu phổ biến của video ngắn TikTok / Reels Việt Nam.',
          o.prompt?.trim() ? `Lời dặn của người dùng: «${o.prompt.trim()}»` : '',
          'y/x là tâm khối chữ (gồm cả khối nền): 0 = mép trên / trái, 1 = mép dưới / phải; widthFrac là bề rộng khối so với khung. Px đo trên khung rộng 1080.',
          'Khối nền có viền dày / bóng đặc lệch (kiểu box tin tức) thì ghi đủ màu viền, độ dày, màu bóng, độ lệch, độ mờ (0 = bóng đặc). Nhãn nhỏ dính trên box (vd «CHẤN ĐỘNG») ghi vào kickerText + màu.',
          'timing = "video" khi cùng một box giữ nguyên suốt video; example: chép đúng chữ thấy được (giữ dấu tiếng Việt).',
          'about (bắt buộc ghi): clip là loại video gì. «Có lời» đo từ âm thanh có thể là lời bài hát: không thấy ai nói, không có phụ đề chạy theo lời thì vẫn là "text".',
        ]
          .filter(Boolean)
          .join('\n'),
      },
    ]
    const ask = async <T,>(schema: z.ZodType<T>, blocks: Anthropic.Beta.BetaContentBlockParam[], maxTokens: number): Promise<{ value: T; usd: number }> => {
      const fmt = zodOutputFormat(schema)
      const stream = claudeClient(o.apiKey).beta.messages.stream(
        {
          model,
          max_tokens: maxTokens,
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          thinking: { type: 'adaptive' },
          output_config: { effort: 'medium', format: { type: 'json_schema', schema: fmt.schema } },
          messages: [{ role: 'user', content: blocks }],
        },
        { signal: o.signal },
      )
      const msg = await stream.finalMessage()
      if (msg.stop_reason === 'refusal') throw new Error('Claude từ chối phân tích mẫu này.')
      if (msg.stop_reason === 'max_tokens') throw new Error('Claude trả lời bị cắt ngang — thử lại với ít clip hơn.')
      const text = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('')
      return { value: fmt.parse(text) as T, usd: costUsd(model, msg.usage) }
    }
    const [style, layout] = await Promise.allSettled([ask(SampleAnalysisWireSchema, content, 12000), ask(SampleLayoutWireSchema, layoutContent, 6000)])
    // lỗi lượt phong cách báo trước (thông báo ổn định); lượt đo bố cục lỗi cũng dừng — không lưu mẫu thiếu số đo vào cache
    if (style.status === 'rejected') throw style.reason
    if (layout.status === 'rejected') throw new Error(`Claude đo bố cục chữ lỗi: ${(layout.reason as Error)?.message ?? layout.reason}`)
    return { analysis: normalizeSampleAnalysis(style.value.value, layout.value.value), costUsd: style.value.usd + layout.value.usd }
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}
