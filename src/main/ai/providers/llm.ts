/**
 * LLM adapters:
 *  - Claude (Anthropic API, SDK chính thức) — mặc định claude-opus-5-5, structured outputs,
 *    adaptive thinking, streaming + fallback phía máy chủ khi model từ chối.
 *  - Dịch vụ tương thích OpenAI Chat Completions — dùng cho AI LOCAL (Ollama, LM Studio, vLLM…)
 *    hoặc nhà cung cấp khác. (Không dùng để gọi Claude.)
 */
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { z } from 'zod'
import { activeMeter, claudeClient } from '../../brain/claude/client'
import { fetchJson, trimSlash, type LlmClient } from './types'

export const DEFAULT_CLAUDE_MODEL = 'claude-opus-5-5'

export function anthropicLlm(cfg: { model: string; effort: 'low' | 'medium' | 'high' }, apiKey: string | null): LlmClient {
  const client = claudeClient(apiKey)
  return {
    id: `anthropic:${cfg.model}`,
    async json({ system, prompt, schema, maxTokens = 32000, signal }) {
      const fmt = zodOutputFormat(schema)
      const stream = client.beta.messages.stream(
        {
          model: cfg.model || DEFAULT_CLAUDE_MODEL,
          max_tokens: maxTokens,
          // Model từ chối vì bộ lọc an toàn → máy chủ tự chạy lại trên model dự phòng
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          thinking: { type: 'adaptive' },
          output_config: { effort: cfg.effort, format: { type: 'json_schema', schema: fmt.schema } },
          system,
          messages: [{ role: 'user', content: prompt }],
        },
        { signal },
      )
      const msg = await stream.finalMessage()
      activeMeter()?.add(msg.model, msg.usage)
      if (msg.stop_reason === 'refusal') {
        throw new Error(`Claude từ chối yêu cầu${msg.stop_details?.category ? ` (${msg.stop_details.category})` : ''}`)
      }
      if (msg.stop_reason === 'max_tokens') throw new Error('Kết quả vượt giới hạn độ dài — hãy chia nhỏ kịch bản.')
      const text = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('')
      return fmt.parse(text) as z.infer<typeof schema>
    },
  }
}

interface ChatResponse {
  choices?: { message?: { content?: string } }[]
}

export function openAiCompatibleLlm(cfg: { baseUrl: string; model: string }, apiKey: string | null): LlmClient {
  return {
    id: `openai-compatible:${cfg.model}`,
    async json({ system, prompt, schema, signal }) {
      const jsonSchema = z.toJSONSchema(schema)
      const res = await fetchJson<ChatResponse>(`${trimSlash(cfg.baseUrl)}/chat/completions`, {
        method: 'POST',
        signal,
        timeoutMs: 600_000,
        headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
        body: JSON.stringify({
          model: cfg.model,
          temperature: 0.3,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content: `${system}\n\nChỉ trả về MỘT đối tượng JSON hợp lệ theo JSON Schema sau, không kèm giải thích:\n${JSON.stringify(jsonSchema)}`,
            },
            { role: 'user', content: prompt },
          ],
        }),
      })
      const content = res.choices?.[0]?.message?.content ?? ''
      const cleaned = content.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim()
      const start = cleaned.indexOf('{')
      const parsed = JSON.parse(start > 0 ? cleaned.slice(start) : cleaned) as unknown
      return schema.parse(parsed)
    },
  }
}
