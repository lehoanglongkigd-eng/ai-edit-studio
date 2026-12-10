/**
 * Một nơi duy nhất tạo client Claude cho cả app.
 *  - Test tiêm client giả (`setClaudeFactory`) → chạy đúng mã SDK thật mà không gọi mạng.
 *  - `UsageMeter` cộng token/chi phí theo từng model → hiện trong báo cáo, chặn vượt ngân sách.
 */
import Anthropic from '@anthropic-ai/sdk'
import { costUsd, type UsageLike } from './pricing'

export type ClaudeFactory = (opts: { apiKey: string | null; maxRetries?: number; timeout?: number }) => Anthropic

const defaultFactory: ClaudeFactory = ({ apiKey, maxRetries, timeout }) =>
  new Anthropic({ ...(apiKey ? { apiKey } : {}), ...(maxRetries != null ? { maxRetries } : {}), ...(timeout != null ? { timeout } : {}) })

let factory: ClaudeFactory = defaultFactory

/** Chỉ dùng trong test: thay cách tạo client (null = trả về mặc định) */
export function setClaudeFactory(f: ClaudeFactory | null): void {
  factory = f ?? defaultFactory
}

export function claudeClient(apiKey: string | null, opts: { maxRetries?: number; timeout?: number } = {}): Anthropic {
  return factory({ apiKey, ...opts })
}

export interface UsageTotals {
  calls: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  usd: number
  byModel: Record<string, { calls: number; usd: number }>
}

export class UsageMeter {
  readonly totals: UsageTotals = { calls: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, usd: 0, byModel: {} }

  add(model: string, u: UsageLike | null | undefined): number {
    if (!u) return 0
    const usd = costUsd(model, u)
    const t = this.totals
    t.calls++
    t.inputTokens += u.input_tokens ?? 0
    t.outputTokens += u.output_tokens ?? 0
    t.cacheReadTokens += u.cache_read_input_tokens ?? 0
    t.cacheWriteTokens += u.cache_creation_input_tokens ?? 0
    t.usd += usd
    const m = (t.byModel[model] ??= { calls: 0, usd: 0 })
    m.calls++
    m.usd += usd
    return usd
  }

  get usd(): number {
    return this.totals.usd
  }
}

/** Đồng hồ chi phí của lượt dựng hiện tại (null = không đo) — các adapter cũ ghi vào nếu có */
let current: UsageMeter | null = null
export function setActiveMeter(m: UsageMeter | null): void {
  current = m
}
export function activeMeter(): UsageMeter | null {
  return current
}

/**
 * Đo tiền Claude của một việc chạy dài (Director, AI thị giác, viết câu lệnh ảnh…) qua đồng hồ chung:
 * các adapter cũ ghi vào activeMeter(). Xong trả lại đồng hồ trước đó (nếu chưa ai đổi giữa chừng).
 */
export async function withMeter<T>(m: UsageMeter, fn: () => Promise<T>): Promise<T> {
  const prev = current
  current = m
  try {
    return await fn()
  } finally {
    if (current === m) current = prev
  }
}

/** Ghép text từ các khối nội dung của một message */
export function messageText(content: readonly { type: string; text?: string }[]): string {
  return content.flatMap((b) => (b.type === 'text' && typeof b.text === 'string' ? [b.text] : [])).join('')
}
