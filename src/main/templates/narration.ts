/**
 * AI VIẾT LỜI THÂN (Mẫu nhanh 0.9.2) — thân «Nhạc + giọng AI đọc tiếp» mà người dùng chọn «AI viết»: một lượt Claude
 * (model chính, cache theo nội dung) đọc hook + tít + ghi chú + danh sách clip → viết lời đọc tiếp sau hook, đúng độ dài.
 * Không bịa: chỉ nói điều có trong hook / ghi chú / hình; thiếu số liệu thì nói chung, không đặt số.
 * (0.14) Dựng nhiều video cùng một chuyện: `writeNewsTakes` viết câu mở đầu, tít và lời thân khác hẳn cho các video sau.
 * (0.15) Video nào có chủ đề riêng thì lời video đó nói đúng chủ đề ấy.
 */
import { createHash } from 'node:crypto'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { z } from 'zod'
import { strayNumbers } from '@shared/templates/claims'
import { shortTitle } from '@shared/templates/own-script'
import { topicBrief } from '@shared/templates/takes'
import { noteByVideo, writeApart } from '@shared/templates/variety'
import { claudeClient } from '../brain/claude/client'
import type { BrainCache, BrainClaude } from './editor'
import type { ClipInfo } from './grid'

export interface NarrationInput {
  hook: string
  headline?: string
  notes?: string
  topic?: string
  /** (0.15) chủ đề riêng người dùng chọn cho video này */
  about?: string
  clips: ClipInfo[]
  /** giây lời thân cần đọc */
  targetSec: number
  /** (0.16) tốc độ đọc của giọng đã chọn, xem `speechPace` */
  pace?: number
  /** video thứ mấy trong lượt nhiều video (khác bản → viết góc khác) */
  variant?: { index: number; total: number }
}

/** số chữ (âm tiết) đọc vừa `sec` giây; mỗi nguồn giọng nhanh chậm khác nhau nên đưa thêm `pace` (0.16) */
export const narrationWords = (sec: number, pace = 4): number => Math.max(12, Math.round(sec * pace))

const ReplySchema = z.object({
  narration: z.string().describe('lời đọc tiếp sau hook, tiếng Việt có dấu, câu ngắn dễ đọc, không ký hiệu lạ, không emoji'),
})
type Reply = z.infer<typeof ReplySchema>

const seenIn = (clips: ClipInfo[]): string =>
  clips
    .filter((c) => !c.unusable)
    .slice(0, 40)
    .map((c) => `- ${c.subject || c.name}${c.highlights.length ? ` (${[...c.highlights].sort((a, b) => b.importance - a.importance).slice(0, 2).map((h) => h.what).join('; ')})` : ''}`)
    .join('\n')

export function narrationPrompt(inp: NarrationInput): string {
  const clips = seenIn(inp.clips)
  const words = narrationWords(inp.targetSec, inp.pace)
  return [
    'Bạn viết lời thuyết minh cho video ngắn tiếng Việt (TikTok / Reels / Shorts, kiểu kênh tin nóng / hóng biến).',
    'Video mở bằng HOOK (giọng AI đọc), ngay sau đó giọng AI đọc tiếp LỜI THÂN — bạn viết phần lời thân này.',
    inp.topic ? `Chủ đề footage: ${inp.topic}` : '',
    `Lời hook (đã đọc trước, KHÔNG lặp lại): ${inp.hook}`,
    inp.headline ? `Tít trên màn hình: ${inp.headline}` : '',
    inp.variant && inp.variant.total > 1 ? `Đây là video ${inp.variant.index + 1}/${inp.variant.total} cùng footage — mỗi video một hook riêng, viết đúng theo hook của video này.` : '',
    `GHI CHÚ CỦA NGƯỜI DỰNG: ${inp.notes?.trim() || '(không có)'}`,
    inp.about ? `CHỦ ĐỀ RIÊNG CỦA VIDEO NÀY do người dùng chọn: ${inp.about}. Cả lời thân nói về đúng phần này của câu chuyện, không lan sang phần khác.` : '',
    '',
    'Hình có trong footage (để lời khớp hình):',
    clips || '(không rõ)',
    '',
    'Yêu cầu:',
    `- Dài khoảng ${words} chữ (đọc ~${Math.round(inp.targetSec)} giây). Nối mạch tự nhiên từ hook, giữ nhịp giật, câu ngắn.`,
    '- Kể theo hình có trong footage; KHÔNG bịa số liệu, tên người, ngày giờ, thương vong… không có trong hook / ghi chú. Thiếu số liệu thì nói chung chung.',
    '- Không chào hỏi, không kêu gọi theo dõi / bấm follow (app có CTA riêng ở cuối).',
    '- Chỉ trả lời đọc thuần (không tiêu đề, không gạch đầu dòng, không ngoặc kép).',
  ]
    .filter(Boolean)
    .join('\n')
}

/** làm sạch lời Claude viết: bỏ ngoặc / gạch đầu dòng / emoji, gộp khoảng trắng, cắt theo trần (hàm thuần) */
export function cleanNarration(s: string, targetSec: number, pace?: number): string {
  const t = s
    .replace(/^[\s"“”«»'-]+|[\s"“”«»']+$/g, '')
    .replace(/^\s*[-*•]\s*/gm, '')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
  // trần mềm: gấp rưỡi số chữ cần, cắt ở cuối câu gần nhất
  const max = Math.round(narrationWords(targetSec, pace) * 1.5)
  const words = t.split(' ')
  if (words.length <= max) return t
  const cutAt = words.slice(0, max).join(' ')
  const end = Math.max(cutAt.lastIndexOf('.'), cutAt.lastIndexOf('!'), cutAt.lastIndexOf('?'))
  return end > cutAt.length * 0.5 ? cutAt.slice(0, end + 1) : `${cutAt}.`
}

export async function writeNarration(inp: NarrationInput, o: { claude: BrainClaude; cache?: BrainCache; signal?: AbortSignal }): Promise<string> {
  const prompt = narrationPrompt(inp)
  const key = `narr:${createHash('sha1').update(`${o.claude.model}|${prompt}`).digest('hex').slice(0, 24)}`
  let reply = (await o.cache?.get<Reply>(key)) ?? null
  if (!reply) {
    const msg = await claudeClient(o.claude.apiKey).messages.parse(
      {
        model: o.claude.model,
        max_tokens: 3000,
        thinking: { type: 'adaptive' },
        output_config: { effort: 'low', format: zodOutputFormat(ReplySchema) },
        messages: [{ role: 'user', content: prompt }],
      },
      { signal: o.signal },
    )
    o.claude.meter.add(msg.model, msg.usage)
    if (msg.stop_reason === 'refusal') throw new Error('Claude từ chối viết lời thân cho hook này.')
    if (!msg.parsed_output) throw new Error('Claude trả về không đúng định dạng — thử lại.')
    reply = msg.parsed_output
    await o.cache?.set(key, reply)
  }
  const text = cleanNarration(reply.narration, inp.targetSec, inp.pace)
  if (text.length < 2) throw new Error('Claude không viết được lời thân — thử ghi hook cụ thể hơn hoặc tự ghi lời.')
  return text
}

/** (0.14) lời của một video trong loạt nhiều video cùng một chuyện */
export interface NewsTake {
  /** (0.15) chủ đề người dùng chọn */
  about?: string
  /** góc kể */
  angle?: string
  hook: string
  kicker?: string
  headline?: string
  narration: string
}

const TakesSchema = z.object({
  videos: z
    .array(
      z.object({
        angle: z.string().describe('góc kể riêng của video này, tối đa 60 ký tự'),
        hook: z.string().describe('câu mở đầu giọng AI đọc, 1–2 câu ngắn, tối đa 25 chữ'),
        kicker: z.string().describe('nhãn 1–3 chữ IN HOA trên khung tít, VD «CẢNH BÁO», «SỰ THẬT», «CẦN BIẾT»; tối đa 16 ký tự'),
        headline: z.string().describe('tít trên hình 6–12 chữ, tối đa 50 ký tự'),
        narration: z.string().describe('lời đọc tiếp sau câu mở đầu, câu ngắn dễ đọc, không ký hiệu lạ, không emoji'),
      }),
    )
    .describe('mỗi video một phần tử, theo thứ tự'),
})

export interface NewsTakesInput {
  /** lời video 1 (và các video đã viết): không được viết giống */
  first: NewsTake
  notes?: string
  topic?: string
  clips: ClipInfo[]
  targetSec: number
  /** (0.16) tốc độ đọc của giọng đã chọn */
  pace?: number
  /** tổng số video, tính cả video 1 */
  count: number
  /** (0.15) chủ đề riêng theo thứ tự video, tính cả video 1; '' = Claude tự chọn */
  topics?: string[]
}

/** `at` = viết cho những video nào (số thứ tự từ 0) */
export function newsTakesPrompt(inp: NewsTakesInput, done: NewsTake[], at: number[], again: boolean): string {
  const words = narrationWords(inp.targetSec, inp.pace)
  const topics = topicBrief(inp.topics, at)
  return [
    'Bạn viết lời cho một loạt video ngắn tiếng Việt (TikTok / Reels / Shorts, kiểu kênh tin nóng) nói về CÙNG MỘT CHUYỆN, đăng trên cùng một kênh.',
    inp.topic ? `Chủ đề footage: ${inp.topic}` : '',
    `GHI CHÚ CỦA NGƯỜI DỰNG: ${inp.notes?.trim() || '(không có)'}`,
    '',
    'CÁC VIDEO ĐÃ CÓ (lấy thông tin được, nhưng không chép lại câu nào, không dùng lại góc kể, câu mở đầu hay tít):',
    ...done.map((x, i) => `- Video ${i + 1}${x.angle || x.about ? ` (${[x.about, x.angle].filter(Boolean).join(' · ')})` : ''}. Mở đầu: ${x.hook}${x.headline ? ` | Tít: ${x.headline}` : ''} | Lời thân: ${x.narration.slice(0, 900)}`),
    '',
    'Hình có trong footage (để lời khớp hình):',
    seenIn(inp.clips) || '(không rõ)',
    '',
    `VIẾT THÊM ${at.length} VIDEO. Người xem lướt gặp cả loạt phải thấy đây là những video khác hẳn nhau, không phải một bài đọc lại.${again ? ' Lần viết trước có bài gần như chép lại bài khác, lần này phải khác rõ.' : ''}`,
    ...topics,
    '- Mỗi video một góc kể riêng (angle), vẫn đúng chuyện này. VD: chuyện xảy ra thế nào · vì sao lại vậy · người trong cuộc cần làm gì · điều nhiều người hiểu lầm · hỏi và đáp · lời khuyên để tránh.',
    '- Câu mở đầu (hook) mỗi video một kiểu: câu hỏi, lời cảnh báo, một cảnh cụ thể, một sự thật; không hai video nào mở bằng cùng mấy chữ đầu.',
    '- Nhãn, tít, lời thân đều khác nhau. Cùng một thông tin cần nhắc lại thì nói bằng câu khác. Mỗi video đứng một mình, không nhắc «video trước», «phần 2».',
    `- Lời thân mỗi video khoảng ${words} chữ (đọc ~${Math.round(inp.targetSec)} giây), nối mạch tự nhiên từ câu mở đầu của chính nó, câu ngắn.`,
    '- KHÔNG bịa số liệu, tên người, ngày giờ, thương vong… không có trong ghi chú và các video đã có. Thiếu số liệu thì nói chung chung.',
    '- Không chào hỏi, không kêu gọi theo dõi / bấm follow (app có câu chốt riêng ở cuối). Lời đọc thuần: không gạch đầu dòng, không ngoặc kép.',
  ]
    .filter((x, i, a) => x || a[i - 1])
    .join('\n')
}

/** (0.14) viết lời cho video 2…N, khác video 1 và khác nhau. Trả về các video sau (có thể thiếu) và lưu ý */
export async function writeNewsTakes(inp: NewsTakesInput, o: { claude: BrainClaude; cache?: BrainCache; signal?: AbortSignal }): Promise<{ takes: NewsTake[]; warnings: string[] }> {
  const known = [inp.first.hook, inp.first.headline ?? '', inp.first.narration, inp.notes ?? '', inp.topic ?? '', ...(inp.topics ?? []), ...inp.clips.flatMap((c) => c.onScreenText ?? [])]
  const plain = (s: string): string => s.replace(/\p{Extended_Pictographic}/gu, '').replace(/["“”«»]/g, '').replace(/\s+/g, ' ').trim()
  const about = (i: number): { about?: string } => (inp.topics?.[i] ? { about: inp.topics[i] } : {})
  const write = async (at: number[], done: NewsTake[], again: boolean): Promise<(NewsTake | undefined)[]> => {
    const prompt = newsTakesPrompt(inp, done, at, again)
    const key = `newsset:${createHash('sha1').update(`${o.claude.model}|${prompt}`).digest('hex').slice(0, 24)}`
    let r = (await o.cache?.get<z.infer<typeof TakesSchema>>(key)) ?? null
    if (!r) {
      const msg = await claudeClient(o.claude.apiKey).messages.parse(
        { model: o.claude.model, max_tokens: 4000 + 3200 * at.length, thinking: { type: 'adaptive' }, output_config: { effort: 'low', format: zodOutputFormat(TakesSchema) }, messages: [{ role: 'user', content: prompt }] },
        { signal: o.signal },
      )
      o.claude.meter.add(msg.model, msg.usage)
      if (msg.stop_reason === 'refusal') throw new Error('Claude từ chối viết lời cho các video sau.')
      if (!msg.parsed_output) throw new Error('Claude trả về không đúng định dạng — thử lại.')
      r = msg.parsed_output
      await o.cache?.set(key, r)
    }
    return r.videos
      .slice(0, at.length)
      .map((x, k) => ({
        ...about(at[k]),
        ...(plain(x.angle) ? { angle: shortTitle(plain(x.angle), 70) } : {}),
        hook: plain(x.hook).slice(0, 400),
        ...(plain(x.kicker) ? { kicker: plain(x.kicker).slice(0, 18) } : {}),
        ...(plain(x.headline) ? { headline: shortTitle(plain(x.headline), 80) } : {}),
        narration: cleanNarration(x.narration, inp.targetSec, inp.pace),
      }))
      .map((x) => (x.hook.length >= 2 && x.narration.length >= 2 ? x : undefined))
  }
  const { list, same } = await writeApart([{ ...about(0), ...inp.first }], inp.count, 5, write, (x) => ({ hook: x.hook, title: x.headline ?? '', text: `${x.hook} ${x.narration}` }))
  const stray = list.map((x, i) => (i ? strayNumbers([x.hook, x.headline ?? '', x.narration].join('\n'), known) : []))
  return {
    takes: list.slice(1),
    warnings: [
      ...noteByVideo(stray.map((xs) => (xs.length ? [`Lời Claude viết có số không thấy trong thông tin bạn đưa: ${xs.join(', ')} — kiểm tra lại trước khi đăng.`] : []))),
      ...(same.length ? [`Lời video ${same.map((i) => i + 1).join(', ')} còn khá giống video khác. Ghi thêm thông tin hoặc yêu cầu để Claude có nhiều chuyện để kể hơn.`] : []),
      ...(list.length < inp.count ? [`Claude chỉ viết được lời cho ${list.length}/${inp.count} video, các video sau đọc lại từ đầu.`] : []),
    ],
  }
}
