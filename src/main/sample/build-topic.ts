/**
 * EDIT THEO MẪU + CHỦ ĐỀ (0.9): mẫu đã học là KHUÔN (số đoạn, nhịp hook / thân / kết, ô chữ đúng số dòng + số chữ,
 * có lời đọc hay chỉ nhạc) — chủ đề người dùng nhập là KHOÁ xuyên suốt. Claude viết nội dung mới đúng khuôn →
 * kịch bản cho Director (lời đọc, chữ trên màn hình, gợi ý hình). Không bịa số liệu mới: chủ đề cần số liệu (giá vàng,
 * chiến sự…) mà người dùng không đưa → để «[…]» và báo người dùng điền.
 * Thiếu cảnh → nguồn AI (Seedance → ảnh AI), có trần số cảnh; chạm trần thì dùng lại cảnh AI đã tạo (không khung tạm).
 */
import { createHash } from 'node:crypto'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { z } from 'zod'
import type { SampleProfile, SampleText } from '@shared/schema/sample'
import { claudeClient, type UsageMeter } from '../brain/claude/client'
import type { FootageClient, GeneratedFootage } from '../ai/providers/types'
import { aiOnlySources } from '../ai/fill-missing'

export interface TopicBrief {
  topic: string
  details?: string
  /** giây; bỏ trống = theo độ dài mẫu */
  durationSec?: number
  /** có lời đọc (AI đọc) */
  voice: boolean
  /** (0.9.2) hook người dùng chốt — đoạn HOOK dùng nguyên văn */
  hook?: string
  /** (0.9.2) nội dung / lời đọc có sẵn — chia vào các đoạn, giữ lời */
  script?: string
  /** (0.9.2) video thứ mấy trong lượt nhiều video cùng chủ đề */
  variant?: { index: number; total: number }
}

export const TopicReplySchema = z.object({
  title: z.string().describe('Tên dự án ngắn (≤ 8 từ, tiếng Việt)'),
  kicker: z.string().describe('Nhãn nhỏ dính trên box (chỉ khi mẫu có nhãn): ≤ 3 từ IN HOA hợp chủ đề (vd "GIÁ VÀNG", "NÓNG"); rỗng nếu mẫu không có nhãn'),
  scenes: z
    .array(
      z.object({
        part: z.enum(['hook', 'body', 'cta']),
        voice: z.string().describe('Lời đọc của đoạn (tiếng Việt tự nhiên); rỗng nếu không có lời đọc'),
        text: z.string().describe('Chữ trên màn hình của đoạn — đúng khuôn ô chữ của phần này (KHÔNG vượt số chữ tối đa của ô, in hoa nếu mẫu in hoa); rỗng nếu đoạn này không có chữ'),
        visual: z.string().describe('Hình cần có (tiếng Việt, 1 câu cụ thể: chủ thể, hành động, bối cảnh, góc máy) — bám CHỦ ĐỀ'),
        sec: z.number().describe('Độ dài đoạn (giây)'),
      }),
    )
    .describe('Các đoạn theo đúng thứ tự: 1 đoạn hook, các đoạn thân, (đoạn kết nếu mẫu có kêu gọi)'),
  missingFacts: z.array(z.string()).describe('Số liệu / thông tin mới người dùng cần điền (đã để «[…]» trong chữ / lời); rỗng nếu không thiếu'),
})
export type TopicReply = z.infer<typeof TopicReplySchema>

export interface TopicScene {
  part: 'hook' | 'body' | 'cta'
  voice: string
  text: string
  visual: string
  sec: number
}

export interface TopicPlan {
  title: string
  kicker: string
  scenes: TopicScene[]
  missingFacts: string[]
}

const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v))
const r1 = (v: number): number => Math.round(v * 10) / 10

/** Khuôn của mẫu (hàm thuần): tổng giây, nhịp hook, số đoạn, ô chữ */
export interface TopicMould {
  totalSec: number
  hookSec: number
  scenes: number
  shotSec: number
  hasCta: boolean
  slots: { role: SampleText['role']; timing: string; lines: number; wordsPerLine: number; uppercase: boolean; example: string; kicker: string }[]
}

export function topicMould(sample: SampleProfile, brief: Pick<TopicBrief, 'durationSec'>): TopicMould {
  const srcSec = sample.sources.map((s) => s.durationSec).filter((x) => x > 0)
  const sampleSec = srcSec.length ? srcSec.sort((a, b) => a - b)[srcSec.length >> 1] : 30
  const totalSec = r1(clamp(brief.durationSec && brief.durationSec > 0 ? brief.durationSec : sampleSec, 8, 180))
  const shotSec = r1(clamp(sample.pacing.medianShotSec || 2.5, 0.5, 8))
  const hookSec = r1(clamp(Math.max(2.5, (sample.pacing.hookShotSec ?? shotSec) * 3), 2, 6))
  // mỗi đoạn = một ý (một chữ trên màn hình / một câu lời) — vài shot mỗi đoạn
  const scenes = Math.round(clamp(totalSec / Math.max(3.5, shotSec * 2), 3, 12))
  const hasCta = sample.texts.some((t) => t.timing === 'end') || /kêu gọi|follow|theo dõi|đặt hàng|mua ngay/i.test(sample.summary)
  const slots = sample.texts.map((t) => ({
    role: t.role,
    timing: t.timing ?? (t.role === 'subtitle' ? 'speech' : 'scene'),
    lines: t.lines ?? (t.role === 'title' ? 2 : 1),
    wordsPerLine: t.wordsPerLine ?? (t.role === 'subtitle' ? (t.wordsPerChunk?.max ?? 4) : 5),
    uppercase: t.style.uppercase,
    example: t.example ?? '',
    kicker: t.kicker?.text ?? '',
  }))
  return { totalSec, hookSec, scenes, shotSec, hasCta, slots }
}

/** số chữ tối đa của một ô (dòng × chữ mỗi dòng) */
const maxWords = (s: TopicMould['slots'][number]): number => Math.max(1, s.lines * s.wordsPerLine)

const ROLE_VI: Record<SampleText['role'], string> = { title: 'tít / box chữ lớn', subtitle: 'phụ đề theo lời', caption: 'chú thích nhỏ' }
const TIMING_VI: Record<string, string> = { hook: 'chỉ đầu video', video: 'GIỮ NGUYÊN suốt video (một box duy nhất)', scene: 'mỗi đoạn một chữ mới', end: 'cuối video', speech: 'chạy theo lời đọc' }

export function topicPrompt(sample: SampleProfile, brief: TopicBrief, m: TopicMould, media: string[]): string {
  const slotLines = m.slots.map(
    (s) =>
      `- ${ROLE_VI[s.role]}: ${TIMING_VI[s.timing] ?? s.timing}; ${s.lines} dòng × ~${s.wordsPerLine} chữ = TỐI ĐA ${maxWords(s)} chữ${s.uppercase ? ', IN HOA' : ''}${s.example ? `; chữ trong mẫu: «${s.example}»` : ''}${s.kicker ? `; có nhãn dính trên box (mẫu ghi «${s.kicker}»)` : ''}`,
  )
  const pinned = m.slots.some((s) => s.timing === 'video' && s.role !== 'subtitle')
  return [
    'Bạn viết nội dung cho một video ngắn tiếng Việt dựng Y CHANG một video mẫu đã học (khung chữ, vị trí, nhạc, SFX, nhịp cắt giữ nguyên) — CHỈ KHÁC CHỦ ĐỀ.',
    `CHỦ ĐỀ (khoá xuyên suốt, mọi chữ / lời / hình đều bám chủ đề này): «${brief.topic.trim()}»`,
    brief.details?.trim() ? `Chi tiết người dùng cung cấp (dùng đúng, không đổi số liệu): «${brief.details.trim()}»` : 'Người dùng không đưa thêm chi tiết.',
    brief.hook?.trim()
      ? `HOOK người dùng chốt: «${brief.hook.trim()}» — đoạn 1 (HOOK) dùng NGUYÊN VĂN câu này${brief.voice ? ' làm lời đọc' : ''}; text của đoạn HOOK là tít giật theo đúng ý câu này.`
      : '',
    brief.script?.trim()
      ? `NỘI DUNG người dùng viết sẵn (bám đúng nội dung này, chia vào các đoạn thân theo thứ tự${brief.voice ? '; lời đọc giữ nguyên câu chữ, chỉ sửa lỗi chính tả, có thể tách câu' : ''}; không thêm ý ngoài): «${brief.script.trim()}»`
      : '',
    brief.variant && brief.variant.total > 1
      ? `Đây là video ${brief.variant.index + 1}/${brief.variant.total} cùng chủ đề — ${brief.hook?.trim() ? 'bám hook riêng của video này' : 'viết hook, góc nhìn và chữ KHÁC hẳn các video còn lại (không lặp câu mở đầu)'}.`
      : '',
    '',
    `Phong cách mẫu: ${sample.summary}`,
    `Khuôn: tổng ~${m.totalSec} giây, ${m.scenes} đoạn (đoạn 1 là HOOK ~${m.hookSec} giây giật tít; các đoạn thân${m.hasCta ? '; đoạn cuối là kêu gọi hành động' : ''}). Mẫu cắt ~${m.shotSec} giây / shot.`,
    'Ô chữ trên màn hình của mẫu (viết chữ ĐÚNG khuôn này — số dòng, số chữ, in hoa):',
    ...(slotLines.length ? slotLines : ['- (mẫu không có chữ trên màn hình → để text rỗng)']),
    slotLines.length
      ? 'Mỗi đoạn chỉ có MỘT text: đoạn HOOK theo ô «chỉ đầu video» (hoặc box giữ suốt video), đoạn thân theo ô «mỗi đoạn một chữ mới» (mẫu có nhiều ô thân → chọn ô hợp nội dung), đoạn kết theo ô «cuối video». ĐẾM CHỮ: text KHÔNG vượt số chữ tối đa của ô — ý dài để ở lời đọc.'
      : '',
    pinned ? 'Box giữ suốt video: text của đoạn HOOK là nội dung box đó (giật tít, đủ ý cả video); các đoạn sau để text rỗng trừ khi mẫu còn ô chữ khác.' : '',
    brief.voice
      ? `Có LỜI ĐỌC: mỗi đoạn một câu voice tự nhiên, đọc vừa đúng độ dài đoạn (~3,5 chữ / giây). Chữ trên màn hình KHÔNG chép lại lời đọc.`
      : 'KHÔNG có lời đọc (mẫu chỉ nhạc + chữ): voice để rỗng, nội dung nằm ở chữ trên màn hình.',
    media.length
      ? `Thư mục footage có ${media.length} file (tên file có thể gợi nội dung): ${media.slice(0, 80).join(', ')}. Ưu tiên cảnh có trong thư mục; cảnh không có sẽ được tạo bằng AI.`
      : 'Không có thư mục footage — mọi cảnh sẽ được tạo bằng AI: mô tả hình cụ thể, quay được (không chữ, không logo, không người nổi tiếng thật).',
    'KHÔNG bịa số liệu / sự kiện mới (giá, ngày, thương vong, tên người…): không có trong chi tiết người dùng đưa thì viết «[…]» đúng chỗ cần số và liệt kê vào missingFacts.',
    'sec của các đoạn cộng lại ≈ tổng giây. Viết tiếng Việt có dấu, giọng văn giống mẫu.',
  ]
    .filter(Boolean)
    .join('\n')
}

/** Dọn câu trả lời (hàm thuần): đúng thứ tự, đủ hook, giây hợp lý, cắt chữ quá dài */
export function cleanTopicReply(r: TopicReply, m: TopicMould, brief: TopicBrief): TopicPlan {
  const scenes = r.scenes
    .map((s) => ({ part: s.part, voice: brief.voice ? s.voice.trim() : '', text: s.text.replace(/\s+/g, ' ').trim().slice(0, 160), visual: s.visual.trim().slice(0, 240), sec: r1(clamp(Number(s.sec) || m.shotSec * 2, 1.5, 20)) }))
    .filter((s) => s.voice || s.text || s.visual)
    .slice(0, 16)
  if (scenes.length && scenes[0].part !== 'hook') scenes[0].part = 'hook'
  // hook người dùng chốt → lời đọc đoạn HOOK đúng nguyên văn (Claude đôi khi sửa câu)
  if (scenes.length && brief.voice && brief.hook?.trim()) scenes[0].voice = brief.hook.trim()
  const title = r.title.trim().slice(0, 60) || brief.topic.trim().slice(0, 60)
  const kicker = m.slots.some((s) => s.kicker) ? r.kicker.trim().toUpperCase().slice(0, 30) : ''
  return { title, kicker, scenes, missingFacts: r.missingFacts.map((x) => x.trim()).filter(Boolean).slice(0, 8) }
}

/** Kịch bản dạng Director (hàm thuần): mỗi đoạn một phân cảnh; không lời → giữ đúng số giây */
export function topicScript(plan: TopicPlan): string {
  const head = (s: TopicScene, i: number): string => (s.part === 'hook' ? 'Hook' : s.part === 'cta' ? 'Kết' : `Đoạn ${i}`)
  return plan.scenes
    .map((s, i) =>
      [
        `# ${head(s, i)}${s.voice ? '' : ` [Ghi chú: ${s.part} | ${s.sec}s]`}`,
        s.text ? `Text: ${s.text}` : '',
        s.visual ? `Hình: ${s.visual}` : '',
        s.voice ? `VO: ${s.voice}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
    )
    .join('\n\n')
}

export interface TopicDeps {
  apiKey: string
  model: string
  meter?: UsageMeter
  signal?: AbortSignal
  cache?: { get<T>(k: string): Promise<T | null>; set(k: string, v: unknown): Promise<void> }
}

/** Claude viết nội dung theo khuôn mẫu + chủ đề */
export async function writeTopicPlan(sample: SampleProfile, brief: TopicBrief, media: string[], d: TopicDeps): Promise<TopicPlan> {
  if (!brief.topic.trim()) throw new Error('Chưa nhập chủ đề.')
  const m = topicMould(sample, brief)
  const prompt = topicPrompt(sample, brief, m, media)
  const key = `topic:${createHash('sha1').update(`${d.model}|${prompt}`).digest('hex').slice(0, 20)}`
  let reply = (await d.cache?.get<TopicReply>(key)) ?? null
  if (!reply) {
    const msg = await claudeClient(d.apiKey).messages.parse(
      {
        model: d.model,
        max_tokens: 8000,
        thinking: { type: 'adaptive' },
        output_config: { effort: 'medium', format: zodOutputFormat(TopicReplySchema) },
        messages: [{ role: 'user', content: prompt }],
      },
      { signal: d.signal },
    )
    d.meter?.add(msg.model, msg.usage)
    if (msg.stop_reason === 'refusal') throw new Error('Claude từ chối viết nội dung cho chủ đề này.')
    if (!msg.parsed_output) throw new Error('Claude trả về không đúng định dạng — thử lại.')
    reply = msg.parsed_output
    await d.cache?.set(key, reply)
  }
  const plan = cleanTopicReply(reply, m, brief)
  if (!plan.scenes.length) throw new Error('Claude không viết được đoạn nào cho chủ đề này — thử ghi chủ đề cụ thể hơn.')
  return plan
}

/**
 * Nguồn footage «luôn tạo bằng AI» có trần (hàm thuần trừ lời gọi nguồn): tạo tối đa `max` cảnh; chạm trần (hoặc nguồn lỗi)
 * → dùng lại cảnh AI đã tạo (cùng mô tả trước, rồi lần lượt) thay vì khung tạm. Không có nguồn AI → mảng rỗng.
 */
/** dòng chi phí lần dựng «mẫu + chủ đề» (hàm thuần) */
export function buildCostText(c: { topicUsd: number; directorUsd: number; scenes: number; credits: number; usd: number }): string {
  const claude = c.topicUsd + c.directorUsd
  const head = `Chi phí lần dựng: Claude ~$${claude.toFixed(3)} (viết nội dung $${c.topicUsd.toFixed(3)} + đạo diễn / xem hình $${c.directorUsd.toFixed(3)})`
  const ai = c.scenes ? ` · ${c.scenes} cảnh AI tạo mới${c.credits ? ` (${c.credits} credit${c.usd ? `, ~$${c.usd.toFixed(2)}` : ''})` : c.usd ? ` (~$${c.usd.toFixed(2)})` : ''}` : ' · không tạo cảnh AI mới'
  return `${head}${ai} — phần lấy lại từ bộ nhớ đệm không tính`
}

export function cappedAiFootage(clients: FootageClient[], max: number, onMade?: (n: number, got: GeneratedFootage) => void): FootageClient[] {
  const src = aiOnlySources(clients)
  if (!src.length) return []
  const made: { prompt: string; got: GeneratedFootage }[] = []
  const inflight = new Set<Promise<unknown>>()
  let reserved = 0
  let turn = 0
  const reuse = async (prompt: string): Promise<GeneratedFootage | null> => {
    // chưa có cảnh nào xong nhưng đang tạo dở → chờ (dựng song song 2 cảnh một lúc)
    if (!made.length && inflight.size) await Promise.allSettled([...inflight])
    if (!made.length) return null
    const same = made.find((x) => x.prompt === prompt)
    return (same ?? made[turn++ % made.length]).got
  }
  const wrapped: FootageClient[] = src.map((c) => ({
    id: c.id,
    source: c.source,
    supports: (k) => c.supports(k),
    generate: async (req, signal) => {
      if (reserved >= max) return null
      reserved++
      const job = c.generate(req, signal)
      inflight.add(job)
      try {
        const got = await job
        if (!got) {
          reserved--
          return null
        }
        made.push({ prompt: req.prompt, got })
        onMade?.(made.length, got)
        return got
      } catch (e) {
        reserved--
        throw e
      } finally {
        inflight.delete(job)
      }
    },
  }))
  // đứng cuối chuỗi: mọi nguồn đã chạm trần / lỗi → dùng lại cảnh đã tạo
  const again: FootageClient = { id: 'ai-reuse', source: src[0].source, supports: () => true, generate: (req) => reuse(req.prompt) }
  return [...wrapped, again]
}
