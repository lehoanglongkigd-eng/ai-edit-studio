/**
 * AI THỊ GIÁC — mô tả nội dung ảnh/video để khớp hình theo ngữ nghĩa (không phụ thuộc tên file).
 *  - Claude (Anthropic SDK, ảnh base64, structured outputs, effort thấp cho tác vụ đơn giản)
 *  - Model thị giác local/tương thích OpenAI (Ollama qwen2.5vl, llava; LM Studio…)
 */
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { z } from 'zod'
import { DEFAULT_CLAUDE_MODEL } from './llm'
import { activeMeter, claudeClient } from '../../brain/claude/client'
import { fetchJson, trimSlash, type VisionClient, type VisionResult } from './types'

const VisionSchema = z.object({
  description: z.string(),
  tags: z.array(z.string()),
})

const INSTRUCTION = (hint: string): string =>
  `Đây là ${hint}. Mô tả NGẮN nội dung hình ảnh bằng tiếng Việt (≤ 25 từ): chủ thể, bối cảnh, hành động, thời điểm/ánh sáng, góc máy. ` +
  `Sau đó liệt kê 6–10 từ khoá (tiếng Việt có dấu và tiếng Anh) để tìm kiếm cảnh này. Không bịa chi tiết không thấy trong hình.`

export function anthropicVision(cfg: { model: string }, apiKey: string | null): VisionClient {
  const client = claudeClient(apiKey)
  return {
    id: `anthropic-vision:${cfg.model}`,
    async describe(images, hint, signal): Promise<VisionResult> {
      const fmt = zodOutputFormat(VisionSchema)
      const stream = client.beta.messages.stream(
        {
          model: cfg.model || DEFAULT_CLAUDE_MODEL,
          max_tokens: 4000,
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          thinking: { type: 'adaptive' },
          output_config: { effort: 'low', format: { type: 'json_schema', schema: fmt.schema } },
          messages: [
            {
              role: 'user',
              content: [
                ...images.map((data) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/jpeg' as const, data } })),
                { type: 'text' as const, text: INSTRUCTION(hint) },
              ],
            },
          ],
        },
        { signal },
      )
      const msg = await stream.finalMessage()
      activeMeter()?.add(msg.model, msg.usage)
      if (msg.stop_reason === 'refusal') throw new Error('Claude từ chối mô tả hình này')
      const text = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('')
      return fmt.parse(text) as VisionResult
    },
  }
}

interface ChatResponse {
  choices?: { message?: { content?: string } }[]
}

export function openAiCompatibleVision(cfg: { baseUrl: string; model: string }, apiKey: string | null): VisionClient {
  return {
    id: `openai-compatible-vision:${cfg.model}`,
    async describe(images, hint, signal): Promise<VisionResult> {
      const res = await fetchJson<ChatResponse>(`${trimSlash(cfg.baseUrl)}/chat/completions`, {
        method: 'POST',
        signal,
        timeoutMs: 300_000,
        headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
        body: JSON.stringify({
          model: cfg.model,
          temperature: 0.2,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'user',
              content: [
                ...images.map((d) => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${d}` } })),
                { type: 'text', text: `${INSTRUCTION(hint)}\nChỉ trả về JSON dạng {"description": "...", "tags": ["..."]}.` },
              ],
            },
          ],
        }),
      })
      const content = (res.choices?.[0]?.message?.content ?? '').replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')
      const start = content.indexOf('{')
      return VisionSchema.parse(JSON.parse(start > 0 ? content.slice(start) : content))
    },
  }
}
