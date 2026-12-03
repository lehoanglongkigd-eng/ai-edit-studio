/** Kiểm tra kết nối Claude: key đúng không, có quyền dùng model không, còn hạn mức không */
import Anthropic from '@anthropic-ai/sdk'
import { getSecret } from '../store'
import { claudeClient } from '../brain/claude/client'
import { DEFAULT_CLAUDE_MODEL } from './providers/llm'

export async function testClaude(key?: string, model?: string): Promise<{ ok: boolean; message: string }> {
  const k = key?.trim() || (await getSecret('anthropic'))
  if (!k) return { ok: false, message: 'Chưa có API key — dán key bắt đầu bằng "sk-ant-".' }
  const m = model || DEFAULT_CLAUDE_MODEL
  try {
    const client = claudeClient(k, { maxRetries: 1, timeout: 30_000 })
    const r = await client.messages.create({ model: m, max_tokens: 16, messages: [{ role: 'user', content: 'Trả lời đúng một từ: OK' }] })
    return { ok: true, message: `Đã kết nối Claude (${r.model}).` }
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return { ok: false, message: 'API key không đúng hoặc đã bị thu hồi.' }
    if (e instanceof Anthropic.PermissionDeniedError) return { ok: false, message: `Key này không có quyền dùng ${m}.` }
    if (e instanceof Anthropic.NotFoundError) return { ok: false, message: `Không tìm thấy model ${m} — chọn model khác.` }
    if (e instanceof Anthropic.RateLimitError) return { ok: false, message: 'Đã chạm giới hạn tốc độ/hạn mức — thử lại sau ít phút hoặc kiểm tra số dư tài khoản.' }
    if (e instanceof Anthropic.APIConnectionError) return { ok: false, message: 'Không kết nối được tới Anthropic — kiểm tra mạng.' }
    if (e instanceof Anthropic.APIError) return { ok: false, message: `Lỗi từ Anthropic (${e.status ?? '?'}): ${e.message}` }
    return { ok: false, message: e instanceof Error ? e.message : String(e) }
  }
}
