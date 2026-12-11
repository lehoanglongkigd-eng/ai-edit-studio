/**
 * (0.9.6) TÍT GỌN — tít trong box tin tức / khung tít dài quá (lời hook dài khi chọn «Giống lời hook», tít Claude viết dài,
 * tít trong file kịch bản…) thì chữ co nhỏ khó đọc hoặc hộp phình che nửa khung. Tít không vừa khung ở cỡ dễ đọc → Claude
 * viết lại gọn (giữ ý chính, mọi con số / giá / tên riêng, không thêm gì); không có Claude hoặc Claude trả sai → app tự cắt
 * ở ranh giới cụm / chữ. Giọng đọc không đổi — chỉ chữ trên hình gọn lại.
 */
import { createHash } from 'node:crypto'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { z } from 'zod'
import type { AspectRatio } from '@shared/schema/project'
import { keepsNumbers, rulesCompact, titleBudget, titleFits, type TitleKind } from '@shared/templates/title-fit'
import { claudeClient } from '../brain/claude/client'
import type { BrainCache, BrainClaude } from './editor'

const ReplySchema = z.object({ title: z.string().describe('tít đã rút gọn') })

export function compactPrompt(text: string, hook: string, ar: AspectRatio): string {
  const n = titleBudget(ar)
  return [
    'Bạn là biên tập viên tít của kênh TikTok tin nóng / hóng biến tiếng Việt.',
    `Tít dưới đây quá dài để nằm gọn trong box tít trên video ${ar === '9:16' ? 'dọc' : 'ngang'} (chữ phải co rất nhỏ, che nhiều hình):`,
    `Tít: "${text}"`,
    hook && hook.trim() !== text.trim() ? `Lời hook giọng đọc (để hiểu ý): "${hook.slice(0, 400)}"` : '',
    '',
    `Viết lại tít GỌN, tối đa ${n} ký tự (khoảng 6–10 chữ), vừa 2–3 dòng:`,
    '- Giữ đúng ý chính và chỗ «giật» nhất; bỏ chữ đệm, chữ lặp, vế phụ.',
    '- Giữ NGUYÊN mọi con số, giá, %, tên riêng, thương hiệu đang có (viết y như tít gốc). KHÔNG thêm số, tên hay chi tiết không có.',
    '- Tiếng Việt có dấu đúng, kiểu giật tít tin nóng. Không cần in hoa, không ngoặc kép, không emoji.',
  ]
    .filter(Boolean)
    .join('\n')
}

export interface CompactResult {
  text: string
  by: 'fit' | 'claude' | 'rules'
}

/**
 * Tít vừa khung → giữ nguyên. Không vừa → Claude rút gọn (cache theo nội dung); Claude lỗi / bịa số / vẫn quá dài → cắt
 * theo luật.
 */
export async function compactTitle(
  inp: { text: string; hook: string; ar: AspectRatio; kind: TitleKind; hasKicker?: boolean },
  o: { claude: BrainClaude | null; cache?: BrainCache; signal?: AbortSignal; warn?(m: string): void },
): Promise<CompactResult> {
  const fits = (t: string): boolean => titleFits(t, inp.ar, inp.kind, inp.hasKicker ?? true)
  const text = inp.text.replace(/\s+/g, ' ').trim()
  if (!text || fits(text)) return { text, by: 'fit' }
  const rules = (): CompactResult => ({ text: rulesCompact(text, fits), by: 'rules' })
  if (!o.claude) return rules()
  const key = `title1:${createHash('sha1').update(JSON.stringify([o.claude.model, text, inp.hook.slice(0, 400), inp.ar])).digest('hex').slice(0, 24)}`
  let title = (await o.cache?.get<string>(key)) ?? null
  if (!title) {
    try {
      const msg = await claudeClient(o.claude.apiKey).messages.parse(
        {
          model: o.claude.model,
          max_tokens: 1500,
          thinking: { type: 'adaptive' },
          output_config: { effort: 'low', format: zodOutputFormat(ReplySchema) },
          messages: [{ role: 'user', content: compactPrompt(text, inp.hook, inp.ar) }],
        },
        { signal: o.signal },
      )
      o.claude.meter.add(msg.model, msg.usage)
      if (msg.stop_reason === 'refusal') throw new Error('Claude từ chối')
      title = msg.parsed_output?.title.replace(/\s+/g, ' ').replace(/^["“«]+|["”»]+$/g, '').trim() || null
      if (!title) throw new Error('Claude trả về rỗng')
      await o.cache?.set(key, title)
    } catch (e) {
      if (o.signal?.aborted) throw e
      o.warn?.(`Claude rút gọn tít lỗi (${(e as Error).message.split('\n')[0].slice(0, 100)}) → app tự cắt tít cho vừa khung.`)
      return rules()
    }
  }
  if (!keepsNumbers(title, `${text} ${inp.hook}`)) return rules()
  return fits(title) ? { text: title, by: 'claude' } : { text: rulesCompact(title, fits), by: 'claude' }
}
