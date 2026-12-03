/**
 * AGENT ĐẠO DIỄN (Claude Opus 5.5 + tool runner của SDK): đọc kịch bản đã hiểu + trí nhớ media + lần quay ứng viên,
 * tự tra lời, tìm shot, NHÌN khung hình thật, dựng thử + QA, rồi nộp EDL. Trình dựng tất định biến EDL thành timeline.
 *  - Phần đầu cố định (tools → system → bối cảnh dự án) được cache → các vòng sau chỉ trả phần mới.
 *  - Không ép tool_choice (Opus 5.5 trả 400) → hết lượt mà chưa nộp: nhắc một lần, rồi lấy bản hợp lệ gần nhất.
 *  - Dừng khi đã nộp, vượt ngân sách (maxUsd), hết số vòng hoặc người dùng huỷ.
 */
import { betaZodTool } from '@anthropic-ai/sdk/helpers/beta/zod'
import type { BetaContentBlockParam, BetaMessage, BetaToolResultContentBlockParam } from '@anthropic-ai/sdk/resources/beta/messages/messages'
import { z } from 'zod'
import { ASPECT_PRESETS } from '@shared/aspect'
import { EdlSchema, type Edl } from '@shared/brain/edl'
import { ShotTypeSchema, type MediaEntry } from '@shared/brain/media-index'
import type { QaProblem } from '@shared/brain/report'
import { claudeClient } from '../claude/client'
import { findShots } from '../index/shot-search'
import type { AgentContext, AgentOutcome } from '../pipeline'
import { REVISE_ADDENDUM, SYSTEM_PROMPT, draftText, mediaText, specText, styleText, takesText } from './prompts'

/** EDL agent viết: bỏ các trường hệ thống (app tự điền) */
export const AgentEdlSchema = EdlSchema.omit({ v: true, by: true, scriptHash: true, indexHash: true, aspect: true })
export type AgentEdl = z.infer<typeof AgentEdlSchema>

export const MAX_VIEWS = 20

const fmt = (v: number): string => v.toFixed(2)

/** Điền trường hệ thống cho EDL của agent */
export function fullEdl(e: AgentEdl, ctx: Pick<AgentContext, 'spec' | 'index' | 'aspect'>): Edl {
  return EdlSchema.parse({ ...e, v: 1, by: 'claude', scriptHash: ctx.spec.hash, indexHash: ctx.index.hash, aspect: ctx.aspect })
}

/** Lỗi tham chiếu không cần dựng: mediaId/lineId/sceneId sai, src vượt file */
export function refProblems(e: Edl, ctx: Pick<AgentContext, 'spec' | 'index'>): string[] {
  const media = new Map(ctx.index.media.map((m) => [m.id, m]))
  const lines = new Set(ctx.spec.scenes.flatMap((s) => s.lines.map((l) => l.id)))
  const scenes = new Set(ctx.spec.scenes.map((s) => s.id))
  const out: string[] = []
  const src = (where: string, s: { mediaId: string; in: number; out: number }, still = false): void => {
    const m = media.get(s.mediaId)
    if (!m) return void out.push(`${where}: mediaId "${s.mediaId}" không có trong media`)
    if (m.kind === 'image' || still) return
    if (s.out <= s.in) out.push(`${where}: out (${s.out}) phải lớn hơn in (${s.in})`)
    if (m.durationSec && s.out > m.durationSec + 0.05) out.push(`${where}: out ${s.out}s vượt độ dài file ${m.name} (${fmt(m.durationSec)}s)`)
  }
  const anchor = (where: string, a: { at: string; lineId?: string }): void => {
    if (a.at === 'line' && a.lineId && !lines.has(a.lineId)) out.push(`${where}: lineId "${a.lineId}" không có trong kịch bản`)
  }
  for (const sc of e.scenes) {
    if (!scenes.has(sc.sceneId)) out.push(`sceneId "${sc.sceneId}" không có trong kịch bản`)
    for (const a of sc.aroll) {
      src(`${sc.sceneId} aroll ${a.id}`, a.src)
      for (const l of a.lineIds) if (!lines.has(l)) out.push(`${sc.sceneId} aroll ${a.id}: lineId "${l}" không có`)
      const m = media.get(a.src.mediaId)
      if (m && m.kind !== 'video') out.push(`${sc.sceneId} aroll ${a.id}: ${m.name} là file âm thanh (voice) — đưa câu này vào vo[] và phủ B-roll`)
    }
    for (const v of sc.vo ?? []) {
      src(`${sc.sceneId} vo ${v.id}`, v.src)
      for (const l of v.lineIds) if (!lines.has(l)) out.push(`${sc.sceneId} vo ${v.id}: lineId "${l}" không có`)
      const m = media.get(v.src.mediaId)
      if (m && !m.hasAudio) out.push(`${sc.sceneId} vo ${v.id}: ${m.name} không có tiếng`)
    }
    for (const b of sc.broll) {
      src(`${sc.sceneId} broll ${b.id}`, b.src)
      anchor(`${sc.sceneId} broll ${b.id}`, b.anchor)
    }
    for (const g of sc.graphics) anchor(`${sc.sceneId} graphic ${g.id}`, g.anchor)
    for (const f of sc.fx) anchor(`${sc.sceneId} fx ${f.kind}`, f.anchor)
  }
  if (e.music && !media.has(e.music.mediaId)) out.push(`music: mediaId "${e.music.mediaId}" không có`)
  return out
}

const problemText = (ps: QaProblem[]): string =>
  ps.length ? ps.map((p) => `- [${p.severity}] ${p.code}${p.sceneId ? ` (${p.sceneId})` : ''}: ${p.message}`).join('\n') : '(không có lỗi)'

function transcriptText(m: MediaEntry, from = 0, to = Infinity): string {
  const out: string[] = []
  for (const c of m.transcript ?? []) {
    if (c.out < from || c.in > to) continue
    out.push(`chunk ${fmt(c.in)}–${fmt(c.out)}${c.flags.length ? ` [${c.flags.join(',')}]` : ''}: "${c.text}"`)
    if (!c.flags.includes('hallucination')) out.push(`  words: ${c.words.filter((w) => w.e >= from && w.s <= to).map((w) => `${fmt(w.s)}-${fmt(w.e)} ${w.t}`).join(' | ')}`)
  }
  return out.join('\n') || '(không có lời trong đoạn này)'
}

const fold = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()

/** Bối cảnh dự án — khối đầu tin nhắn user (cache) */
export function contextText(ctx: AgentContext): string {
  const media = new Map(ctx.index.media.map((m) => [m.id, m]))
  const p = ASPECT_PRESETS[ctx.aspect]
  return [
    `PROJECT: aspect ${ctx.aspect} (${p.width}x${p.height}).`,
    ctx.brief ? `NOTES FROM THE APP:\n${ctx.brief}` : '',
    '=== SCRIPT (understood) ===',
    specText(ctx.spec),
    '=== MEDIA MEMORY ===',
    mediaText(ctx.index),
    '=== TAKES ===',
    takesText(ctx.spec, ctx.takes, media),
    ...(ctx.revise
      ? ['=== CURRENT EDL (what the user sees now) ===', draftText(ctx.draft), `=== USER REQUEST ===\n"${ctx.revise.instruction.replace(/"/g, "'")}"`]
      : ['=== OFFLINE DRAFT EDL (starting point; improve it) ===', draftText(ctx.draft)]),
    'Write the final EDL with the same structure (scenes[] with aroll[], vo[], broll[], graphics[], fx[]; subtitles, music?, grade?, notes[]). Use ids like "s1.a1", "s1.v1", "s1.b1", "s1.g1".',
  ]
    .filter(Boolean)
    .join('\n\n')
}

export async function runDirectorAgent(ctx: AgentContext): Promise<AgentOutcome> {
  const client = claudeClient(ctx.apiKey, { maxRetries: 2, timeout: 600_000 })
  const media = new Map(ctx.index.media.map((m) => [m.id, m]))
  const preset = ASPECT_PRESETS[ctx.aspect]
  let views = 0
  let lastValid: Edl | null = null
  let current: Edl = ctx.draft
  let submitted: { edl: Edl; summary: string } | null = null

  /** Kiểm tra EDL: schema + tham chiếu + dựng thử + QA */
  const evaluate = (raw: AgentEdl): { edl: Edl | null; text: string; blocks: number } => {
    let edl: Edl
    try {
      edl = fullEdl(raw, ctx)
    } catch (e) {
      return { edl: null, text: `EDL không hợp lệ: ${(e as Error).message.slice(0, 1500)}`, blocks: 1 }
    }
    const refs = refProblems(edl, ctx)
    if (refs.length) return { edl: null, text: `Tham chiếu sai:\n${refs.map((r) => `- [block] ${r}`).join('\n')}`, blocks: refs.length }
    let ps: QaProblem[]
    try {
      ps = ctx.check(edl)
    } catch (e) {
      return { edl: null, text: `Dựng thử lỗi: ${(e as Error).message.slice(0, 600)}`, blocks: 1 }
    }
    const blocks = ps.filter((p) => p.severity === 'block').length
    current = edl
    if (!blocks) lastValid = edl
    return { edl, text: `${blocks ? `${blocks} lỗi CHẶN — phải sửa.` : 'Không có lỗi chặn.'}\n${problemText(ps)}`, blocks }
  }

  const tools = [
    betaZodTool({
      name: 'list_takes',
      description: 'List every candidate take (attempt) of one script line across all host files and voice files (VOICE = recorded voice file, AI-VOICE = voice the app generated), best first, with what was heard and quality scores.',
      inputSchema: z.object({ lineId: z.string().describe('script line id, e.g. "s2.l1"') }),
      run: ({ lineId }) => {
        const cs = ctx.takes.lines[lineId]
        if (!cs) throw new Error(`lineId "${lineId}" không có`)
        if (!cs.length) return `${lineId}: không tìm thấy lần quay nào.`
        return cs
          .slice(0, 10)
          .map((c) => `${c.takeId} ${c.kind === 'voice' ? (media.get(c.mediaId)?.tts ? 'AI-VOICE ' : 'VOICE ') : ''}${media.get(c.mediaId)?.name ?? c.mediaId} [${c.mediaId}] ${fmt(c.in)}–${fmt(c.out)} cov ${c.coverage.toFixed(2)} flu ${c.fluency.toFixed(2)}${c.complete ? ' complete' : ''} attempt ${c.attempt}/${c.attempts} score ${c.score.toFixed(2)}${c.flags.length ? ` [${c.flags.join(',')}]` : ''}\n   heard: "${c.heard}"`)
          .join('\n')
      },
    }),
    betaZodTool({
      name: 'search_transcript',
      description: 'Search all transcripts (diacritics-insensitive) for words; returns matching chunks with times. Use to find a line said differently from the script.',
      inputSchema: z.object({ query: z.string().min(2), mediaId: z.string().optional() }),
      run: ({ query, mediaId }) => {
        const q = fold(query).split(/[^a-z0-9]+/).filter((t) => t.length >= 2)
        const out: string[] = []
        for (const m of ctx.index.media) {
          if (mediaId && m.id !== mediaId) continue
          for (const c of m.transcript ?? []) {
            const t = fold(c.text)
            const n = q.filter((x) => t.includes(x)).length
            if (n >= Math.max(1, Math.ceil(q.length * 0.6))) out.push(`${m.name} [${m.id}] ${fmt(c.in)}–${fmt(c.out)}${c.flags.length ? ` [${c.flags.join(',')}]` : ''}: "${c.text}"`)
          }
        }
        return out.slice(0, 30).join('\n') || 'Không thấy.'
      },
    }),
    betaZodTool({
      name: 'get_transcript',
      description: 'Word-level transcript of one file (optionally a time range) to set exact in/out at word boundaries.',
      inputSchema: z.object({ mediaId: z.string(), from: z.number().min(0).optional(), to: z.number().min(0).optional() }),
      run: ({ mediaId, from, to }) => {
        const m = media.get(mediaId)
        if (!m) throw new Error(`mediaId "${mediaId}" không có`)
        return `${m.name} (${fmt(m.durationSec ?? 0)}s)\n${transcriptText(m, from ?? 0, to ?? Infinity)}`
      },
    }),
    betaZodTool({
      name: 'find_shots',
      description: 'Find B-roll / product shots by product code, shot type and Vietnamese keywords. Returns usable ranges. Videos rank above stills; small stills are penalised.',
      inputSchema: z.object({
        query: z.string().optional(),
        codes: z.array(z.string()).optional(),
        types: z.array(ShotTypeSchema).optional(),
        unusedOnly: z.boolean().optional().describe('skip shots already used in the latest checked EDL'),
        images: z.boolean().optional().describe('include product stills (default true)'),
      }),
      run: ({ query, codes, types, unusedOnly, images }) => {
        const used = (h: { media: MediaEntry; range: [number, number] }): boolean =>
          current.scenes.some((s) => s.broll.some((b) => b.src.mediaId === h.media.id && (h.media.kind === 'image' || (b.src.in < h.range[1] && b.src.out > h.range[0]))))
        const hits = findShots(ctx.index, { query, codes, types, images: images ?? true, canvas: { w: preset.width, h: preset.height }, limit: 30 }).filter((h) => !unusedOnly || !used(h))
        return (
          hits
            .slice(0, 12)
            .map((h) => `${h.media.name} [${h.media.id}] shot ${h.shot.id.split('#')[1]} ${h.media.kind === 'image' ? 'still' : `usable ${fmt(h.range[0])}–${fmt(h.range[1])}`} ${h.shot.type}${h.shot.summary ? ` "${h.shot.summary}"` : ''} score ${h.score.toFixed(2)} (${h.why})`)
            .join('\n') || 'Không có shot phù hợp.'
        )
      },
    }),
    betaZodTool({
      name: 'view_frames',
      description: `Look at real frames: a contact sheet of n frames evenly spaced over [in, out] of one file (stills: the image). Use to verify a B-roll choice or a doubtful take. Budget ${MAX_VIEWS} calls.`,
      inputSchema: z.object({ mediaId: z.string(), in: z.number().min(0), out: z.number().min(0), n: z.number().int().min(1).max(12).optional() }),
      run: async ({ mediaId, in: a, out: b, n }): Promise<BetaToolResultContentBlockParam[] | string> => {
        const m = media.get(mediaId)
        if (!m) throw new Error(`mediaId "${mediaId}" không có`)
        if (!ctx.frames) return 'Không xem được khung hình trong môi trường này — dựa vào nhật ký shot.'
        if (views >= MAX_VIEWS) return `Đã hết lượt xem (${MAX_VIEWS}). Hãy quyết định bằng thông tin hiện có.`
        views++
        const end = m.kind === 'image' ? 0 : Math.min(m.durationSec ?? b, Math.max(b, a + 0.2))
        ctx.say(`Claude đang xem ${m.name}${m.kind === 'image' ? '' : ` ${fmt(a)}–${fmt(end)}s`}`)
        const sheet = await ctx.frames(mediaId, a, end, n ?? 6)
        return [
          { type: 'text', text: `${m.name}${m.kind === 'image' ? ' (still)' : ` frames at ${sheet.times.map(fmt).join(', ')}s (left→right, top→bottom)`}` },
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: sheet.data } },
        ]
      },
    }),
    betaZodTool({
      name: 'get_current_edl',
      description: 'The latest EDL: the one you last checked, or the starting EDL if you have not checked any yet.',
      inputSchema: z.object({}),
      run: () => draftText(current),
    }),
    betaZodTool({
      name: 'get_style',
      description: 'The editing style profile: pacing, transitions, effects, subtitles, music, rules and lessons learned from the user’s past corrections.',
      inputSchema: z.object({}),
      run: () => styleText(ctx.style),
    }),
    betaZodTool({
      name: 'check_edit',
      description: 'Compile the EDL into a timeline (not saved) and run QA. Returns problems; fix every "block" before submitting.',
      inputSchema: z.object({ edl: AgentEdlSchema }),
      eager_input_streaming: true,
      run: ({ edl }) => {
        ctx.say('Claude đang dựng thử và kiểm tra…')
        return evaluate(edl).text
      },
    }),
    betaZodTool({
      name: 'submit_edit',
      description: 'Submit the final EDL with a 1–3 sentence Vietnamese summary for the user. Rejected (with the problems) if any block problem remains. Call exactly once.',
      inputSchema: z.object({ edl: AgentEdlSchema, summary: z.string().min(5).max(600) }),
      eager_input_streaming: true,
      run: ({ edl, summary }) => {
        const r = evaluate(edl)
        if (!r.edl || r.blocks) throw new Error(`Chưa nộp được — còn lỗi:\n${r.text}`)
        submitted = { edl: r.edl, summary }
        return 'Đã nhận bản dựng. Cảm ơn — kết thúc.'
      },
    }),
  ]

  const runner = client.beta.messages.toolRunner(
    {
      model: ctx.model,
      max_tokens: 32000,
      thinking: { type: 'adaptive' },
      output_config: { effort: ctx.config.effort },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: [{ type: 'text', text: ctx.revise ? SYSTEM_PROMPT + REVISE_ADDENDUM : SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
      tools,
      messages: [{ role: 'user', content: [{ type: 'text', text: contextText(ctx), cache_control: { type: 'ephemeral' } }] }],
      max_iterations: ctx.config.maxIterations,
      stream: true,
      thread: false,
    },
    { signal: ctx.signal },
  )

  let turns = 0
  let model = ctx.model
  let nudged = false
  let overBudget = false
  for await (const stream of runner) {
    const msg: BetaMessage = await stream.finalMessage()
    turns++
    model = msg.model ?? model
    ctx.meter.add(msg.model ?? ctx.model, msg.usage)
    const uses = msg.content.filter((b): b is Extract<BetaMessage['content'][number], { type: 'tool_use' }> => b.type === 'tool_use')
    for (const u of uses) {
      if (u.name === 'list_takes') ctx.say(`Claude đang so các lần quay của ${(u.input as { lineId?: string }).lineId ?? ''}`)
      else if (u.name === 'find_shots') ctx.say('Claude đang tìm B-roll…')
      else if (u.name === 'get_transcript' || u.name === 'search_transcript') ctx.say('Claude đang đọc lời host…')
    }
    if (uses.some((u) => u.name === 'submit_edit')) {
      await runner.generateToolResponse()
      if (submitted) break
    }
    if (ctx.meter.usd > ctx.config.maxUsd) {
      overBudget = true
      break
    }
    if (!uses.length && !submitted) {
      if (nudged) break
      nudged = true
      // lượt kết thúc mà chưa nộp → nhắc một lần (giữ hội thoại chỉ nối thêm)
      const nudge: BetaContentBlockParam[] = [{ type: 'text', text: 'Bạn chưa nộp bản dựng. Hãy gọi check_edit nếu cần, rồi gọi submit_edit với EDL cuối cùng và tóm tắt.' }]
      runner.pushMessages({ role: 'assistant', content: msg.content }, { role: 'user', content: nudge })
    }
  }

  const done = submitted as { edl: Edl; summary: string } | null
  if (done) return { edl: done.edl, summary: done.summary, turns, model }
  if (lastValid) {
    const why = overBudget ? `vượt ngân sách $${ctx.config.maxUsd}` : `hết ${turns} vòng`
    return { edl: lastValid, summary: `Claude chưa nộp (${why}) — dùng bản dựng hợp lệ gần nhất của Claude.`, turns, model }
  }
  throw new Error(overBudget ? `Claude vượt ngân sách $${ctx.config.maxUsd} mà chưa có bản dựng hợp lệ` : 'Claude không nộp bản dựng hợp lệ')
}
