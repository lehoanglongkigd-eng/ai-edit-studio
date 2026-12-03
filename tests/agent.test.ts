/**
 * AGENT ĐẠO DIỄN với Claude giả (SSE thật qua SDK): xem lần quay → nhìn khung hình → nộp sai bị trả lỗi → nộp đúng;
 * nhắc khi quên nộp; giới hạn vòng; vượt ngân sách; lỗi API.
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { Edl } from '@shared/brain/edl'
import { setClaudeFactory, UsageMeter } from '../src/main/brain/claude/client'
import { runDirectorAgent, type AgentEdl } from '../src/main/brain/agent/director-agent'
import type { AgentContext, DirectorConfig } from '../src/main/brain/pipeline'
import { fakeClaude, type FakeRequest } from './helpers/fake-claude'
import { makeWorld, type World } from './helpers/brain-world'

const CONFIG: DirectorConfig = { shotModel: 'claude-haiku-5-5', effort: 'high', maxUsd: 3, maxIterations: 8, shotLog: false }

const agentEdl = (e: Edl): AgentEdl => {
  const { v: _v, by: _by, scriptHash: _s, indexHash: _i, aspect: _a, ...rest } = e
  return rest
}

function ctxOf(w: World, over: Partial<AgentContext> = {}): AgentContext & { said: string[]; frameCalls: number } {
  const said: string[] = []
  const c = {
    spec: w.spec,
    index: w.index,
    takes: w.takes,
    style: w.style,
    aspect: '9:16' as const,
    draft: w.draft,
    check: w.check,
    apiKey: 'sk-test',
    model: 'claude-opus-5-5',
    config: CONFIG,
    meter: new UsageMeter(),
    say: (m: string) => void said.push(m),
    frames: async () => {
      c.frameCalls++
      return { data: Buffer.from('fake-jpeg').toString('base64'), times: [1, 2, 3] }
    },
    said,
    frameCalls: 0,
    ...over,
  }
  return c
}

/** tool_result (theo tool_use_id) trong tin nhắn user cuối của một request */
function toolResults(req: FakeRequest): { tool_use_id: string; is_error?: boolean; content: unknown }[] {
  const msgs = (req.body.messages ?? []) as { role: string; content: unknown }[]
  const last = msgs[msgs.length - 1]
  return Array.isArray(last?.content) ? (last.content as { type: string }[]).filter((b) => b.type === 'tool_result') as never : []
}

afterEach(() => setClaudeFactory(null))

describe('agent đạo diễn (Claude giả)', () => {
  it('xem lần quay → nhìn khung hình → nộp sai bị trả lỗi → nộp đúng', async () => {
    const w = await makeWorld()
    const good = agentEdl(w.draft)
    good.scenes[1].why = 'Claude: một mạch C002'
    const bad = JSON.parse(JSON.stringify(good)) as AgentEdl
    bad.scenes[0].aroll[0].src.mediaId = 'khong-co'
    const fake = fakeClaude([
      { content: [{ type: 'text', text: 'Xem lần quay câu giá.' }, { type: 'tool_use', id: 'tu1', name: 'list_takes', input: { lineId: 's2.l1' } }] },
      { content: [{ type: 'tool_use', id: 'tu2', name: 'view_frames', input: { mediaId: 'broll1', in: 0.5, out: 4, n: 4 } }] },
      { content: [{ type: 'tool_use', id: 'tu3', name: 'submit_edit', input: { edl: bad, summary: 'Bản dựng thử.' } }] },
      { content: [{ type: 'tool_use', id: 'tu4', name: 'submit_edit', input: { edl: good, summary: 'Dựng 3 cảnh, cảnh 3 bằng B-roll.' } }] },
    ])
    setClaudeFactory(fake.factory)
    const ctx = ctxOf(w)
    const r = await runDirectorAgent(ctx)
    expect(r.edl.by).toBe('claude')
    expect(r.edl.scriptHash).toBe(w.spec.hash)
    expect(r.edl.scenes[1].why).toBe('Claude: một mạch C002')
    expect(r.summary).toContain('3 cảnh')
    expect(r.turns).toBe(4)
    expect(fake.requests).toHaveLength(4)
    // request: Opus, adaptive thinking, không ép tool_choice, phần đầu được cache, tool EDL stream sớm
    const b0 = fake.requests[0].body as Record<string, unknown>
    expect(b0.model).toBe('claude-opus-5-5')
    expect(b0.thinking).toEqual({ type: 'adaptive' })
    expect(b0.tool_choice).toBeUndefined()
    expect(JSON.stringify(b0.system)).toContain('ephemeral')
    expect(JSON.stringify((b0.messages as unknown[])[0])).toContain('ephemeral')
    const tools = b0.tools as { name: string; eager_input_streaming?: boolean }[]
    expect(tools.map((t) => t.name)).toEqual(['list_takes', 'search_transcript', 'get_transcript', 'find_shots', 'view_frames', 'get_current_edl', 'get_style', 'check_edit', 'submit_edit'])
    expect(tools.find((t) => t.name === 'submit_edit')?.eager_input_streaming).toBe(true)
    // kết quả tool: lần quay → ảnh thật → lỗi khi nộp sai
    expect(JSON.stringify(toolResults(fake.requests[1])[0].content)).toContain('C002.MP4')
    const img = JSON.stringify(toolResults(fake.requests[2])[0].content)
    expect(img).toContain('"type":"image"')
    expect(ctx.frameCalls).toBe(1)
    const rejected = toolResults(fake.requests[3])[0]
    expect(rejected.is_error).toBe(true)
    expect(JSON.stringify(rejected.content)).toContain('khong-co')
    // tiến độ + chi phí
    expect(ctx.said.some((m) => m.includes('C010.MP4'))).toBe(true)
    expect(ctx.meter.totals.calls).toBe(4)
  })

  it('quên nộp → nhắc một lần → nộp', async () => {
    const w = await makeWorld()
    const fake = fakeClaude([
      { content: [{ type: 'text', text: 'Tôi nghĩ bản nháp đã ổn.' }] },
      { content: [{ type: 'tool_use', name: 'submit_edit', input: { edl: agentEdl(w.draft), summary: 'Giữ bản nháp.' } }] },
    ])
    setClaudeFactory(fake.factory)
    const r = await runDirectorAgent(ctxOf(w))
    expect(r.summary).toBe('Giữ bản nháp.')
    const msgs = fake.requests[1].body.messages as { role: string; content: unknown }[]
    expect(JSON.stringify(msgs[msgs.length - 1])).toContain('submit_edit')
    expect(msgs[msgs.length - 2].role).toBe('assistant')
  })

  it('hết số vòng mà chưa nộp → dùng bản hợp lệ gần nhất đã check', async () => {
    const w = await makeWorld()
    const fake = fakeClaude((_req, i) =>
      i === 0 ? { content: [{ type: 'tool_use', name: 'check_edit', input: { edl: agentEdl(w.draft) } }] } : { content: [{ type: 'tool_use', name: 'list_takes', input: { lineId: 's1.l1' } }] },
    )
    setClaudeFactory(fake.factory)
    const r = await runDirectorAgent(ctxOf(w, { config: { ...CONFIG, maxIterations: 3 } }))
    expect(fake.requests.length).toBe(3)
    expect(r.edl.by).toBe('claude')
    expect(r.summary).toContain('chưa nộp')
  })

  it('vượt ngân sách → dừng ngay', async () => {
    const w = await makeWorld()
    const fake = fakeClaude(() => ({ content: [{ type: 'tool_use', name: 'get_style', input: {} }], usage: { input_tokens: 2_000_000, output_tokens: 10 } }))
    setClaudeFactory(fake.factory)
    await expect(runDirectorAgent(ctxOf(w, { config: { ...CONFIG, maxUsd: 1 } }))).rejects.toThrow(/ngân sách/)
    expect(fake.requests.length).toBe(1)
  })

  it('lỗi API → ném lỗi (pipeline chuyển sang bộ não offline)', async () => {
    const w = await makeWorld()
    const fake = fakeClaude([{ status: 500 }])
    setClaudeFactory(fake.factory)
    await expect(runDirectorAgent(ctxOf(w))).rejects.toThrow()
  })
})
