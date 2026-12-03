/**
 * CLAUDE GIẢ cho test: client Anthropic THẬT nhưng `fetch` trả lời theo kịch bản
 * (JSON cho lời gọi thường, SSE cho stream) → chạy đúng mã SDK mà không gọi mạng, không tốn tiền.
 */
import Anthropic from '@anthropic-ai/sdk'
import type { ClaudeFactory } from '../../src/main/brain/claude/client'

export type FakeBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id?: string; name: string; input: unknown }

export interface FakeTurn {
  content?: FakeBlock[]
  stop_reason?: 'end_turn' | 'tool_use' | 'max_tokens' | 'refusal'
  usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }
  model?: string
  /** trả lỗi HTTP (vd 500, 529) thay vì message */
  status?: number
}

export interface FakeRequest {
  url: string
  body: Record<string, unknown> & { model?: string; messages?: unknown[]; stream?: boolean; tools?: unknown[] }
}

let seq = 0
const id = (p: string): string => `${p}_${(++seq).toString(36).padStart(6, '0')}`

function messageJson(t: FakeTurn, model: string): Record<string, unknown> {
  const content = (t.content ?? []).map((b) => (b.type === 'tool_use' ? { type: 'tool_use', id: b.id ?? id('toolu'), name: b.name, input: b.input } : b))
  return {
    id: id('msg'),
    type: 'message',
    role: 'assistant',
    model: t.model ?? model,
    content,
    stop_reason: t.stop_reason ?? (content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn'),
    stop_sequence: null,
    usage: { input_tokens: 100, output_tokens: 50, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, ...t.usage },
  }
}

function sse(msg: Record<string, unknown>): string {
  const ev = (type: string, data: unknown): string => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`
  const usage = msg.usage as Record<string, number>
  let out = ev('message_start', { type: 'message_start', message: { ...msg, content: [], stop_reason: null, usage: { ...usage, output_tokens: 1 } } })
  ;(msg.content as Record<string, unknown>[]).forEach((b, i) => {
    if (b.type === 'tool_use') {
      out += ev('content_block_start', { type: 'content_block_start', index: i, content_block: { type: 'tool_use', id: b.id, name: b.name, input: {} } })
      out += ev('content_block_delta', { type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } })
    } else {
      out += ev('content_block_start', { type: 'content_block_start', index: i, content_block: { type: 'text', text: '' } })
      out += ev('content_block_delta', { type: 'content_block_delta', index: i, delta: { type: 'text_delta', text: b.text } })
    }
    out += ev('content_block_stop', { type: 'content_block_stop', index: i })
  })
  out += ev('message_delta', { type: 'message_delta', delta: { stop_reason: msg.stop_reason, stop_sequence: null }, usage: { output_tokens: usage.output_tokens } })
  out += ev('message_stop', { type: 'message_stop' })
  return out
}

/**
 * Tạo factory Claude giả. `script` = danh sách lượt trả lời theo thứ tự, hoặc hàm (request, lần) → lượt.
 * `requests` ghi lại mọi request để test kiểm tra.
 */
export function fakeClaude(script: FakeTurn[] | ((req: FakeRequest, i: number) => FakeTurn)): { factory: ClaudeFactory; requests: FakeRequest[] } {
  const requests: FakeRequest[] = []
  const fetchImpl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as FakeRequest['body']
    const req = { url, body }
    requests.push(req)
    const i = requests.length - 1
    const turn = typeof script === 'function' ? script(req, i) : script[i]
    if (!turn) return new Response(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: `fake: hết kịch bản ở lượt ${i + 1}` } }), { status: 400, headers: { 'content-type': 'application/json' } })
    if (turn.status && turn.status >= 400)
      return new Response(JSON.stringify({ type: 'error', error: { type: turn.status === 529 ? 'overloaded_error' : 'api_error', message: 'fake error' } }), { status: turn.status, headers: { 'content-type': 'application/json' } })
    const msg = messageJson(turn, String(body.model ?? 'claude-opus-5-5'))
    if (body.stream) return new Response(sse(msg), { status: 200, headers: { 'content-type': 'text/event-stream' } })
    return new Response(JSON.stringify(msg), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const factory: ClaudeFactory = () => new Anthropic({ apiKey: "sk-test", maxRetries: 0, fetch: fetchImpl as typeof fetch })
  return { factory, requests }
}
