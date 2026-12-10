/**
 * AI VIẾT LỜI THÂN (Mẫu nhanh 0.9.2) — thân «Nhạc + giọng AI đọc tiếp» mà người dùng chọn «AI viết»: một lượt Claude
 * (model chính, cache theo nội dung) đọc hook + tít + ghi chú + danh sách clip → viết lời đọc tiếp sau hook, đúng độ dài.
 * Không bịa: chỉ nói điều có trong hook / ghi chú / hình; thiếu số liệu thì nói chung, không đặt số.
 */
import { createHash } from 'node:crypto'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { z } from 'zod'
import { claudeClient } from '../brain/claude/client'
import type { BrainCache, BrainClaude } from './editor'
import type { ClipInfo } from './grid'

export interface NarrationInput {
  hook: string
  headline?: string
  notes?: string
  topic?: string
  clips: ClipInfo[]
  /** giây lời thân cần đọc */
  targetSec: number
  /** video thứ mấy trong lượt nhiều video (khác bản → viết góc khác) */
  variant?: { index: number; total: number }
}

/** ~4 chữ (âm tiết) / giây — khớp tốc độ đọc ước lượng của app */
export const narrationWords = (sec: number): number => Math.max(12, Math.round(sec * 4))

const ReplySchema = z.object({
  narration: z.string().describe('lời đọc tiếp sau hook, tiếng Việt có dấu, câu ngắn dễ đọc, không ký hiệu lạ, không emoji'),
})
type Reply = z.infer<typeof ReplySchema>

export function narrationPrompt(inp: NarrationInput): string {
  const clips = inp.clips
    .filter((c) => !c.unusable)
    .slice(0, 40)
    .map((c) => `- ${c.subject || c.name}${c.highlights.length ? ` (${[...c.highlights].sort((a, b) => b.importance - a.importance).slice(0, 2).map((h) => h.what).join('; ')})` : ''}`)
    .join('\n')
  const words = narrationWords(inp.targetSec)
  return [
    'Bạn viết lời thuyết minh cho video ngắn tiếng Việt (TikTok / Reels / Shorts, kiểu kênh tin nóng / hóng biến).',
    'Video mở bằng HOOK (giọng AI đọc), ngay sau đó giọng AI đọc tiếp LỜI THÂN — bạn viết phần lời thân này.',
    inp.topic ? `Chủ đề footage: ${inp.topic}` : '',
    `Lời hook (đã đọc trước, KHÔNG lặp lại): ${inp.hook}`,
    inp.headline ? `Tít trên màn hình: ${inp.headline}` : '',
    inp.variant && inp.variant.total > 1 ? `Đây là video ${inp.variant.index + 1}/${inp.variant.total} cùng footage — mỗi video một hook riêng, viết đúng theo hook của video này.` : '',
    `GHI CHÚ CỦA NGƯỜI DỰNG: ${inp.notes?.trim() || '(không có)'}`,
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
export function cleanNarration(s: string, targetSec: number): string {
  const t = s
    .replace(/^[\s"“”«»'-]+|[\s"“”«»']+$/g, '')
    .replace(/^\s*[-*•]\s*/gm, '')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
  // trần mềm: gấp rưỡi số chữ cần, cắt ở cuối câu gần nhất
  const max = Math.round(narrationWords(targetSec) * 1.5)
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
  const text = cleanNarration(reply.narration, inp.targetSec)
  if (text.length < 2) throw new Error('Claude không viết được lời thân — thử ghi hook cụ thể hơn hoặc tự ghi lời.')
  return text
}
