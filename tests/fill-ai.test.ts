/**
 * Bộ não + nguồn footage (0.8): cảnh thiếu B-roll → Claude viết mô tả hình tiếng Anh → Replicate / stock tạo / tìm →
 * gắn đúng chỗ trống của cảnh. Không gọi mạng (Claude giả, nguồn footage giả).
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { Edl } from '@shared/brain/edl'
import type { MediaIndex } from '@shared/brain/media-index'
import type { QaProblem } from '@shared/brain/report'
import type { ScriptSpec } from '@shared/brain/script-spec'
import type { FootageClient } from '../src/main/ai/providers/types'
import { setClaudeFactory } from '../src/main/brain/claude/client'
import { fillGaps, fillWithAi, sceneBrief } from '../src/main/brain/fill-ai'
import { fakeClaude } from './helpers/fake-claude'

afterEach(() => setClaudeFactory(null))

const scene = (id: string, text: string, visual = ''): ScriptSpec['scenes'][number] => ({
  id,
  index: Number(id.slice(1)),
  label: id,
  lines: [{ id: `${id}.l1`, text, codes: [], numbers: [] }],
  screenTexts: [],
  visual: { raw: visual, acting: [], intents: [] },
  productCodes: [],
  notes: [],
})
const SPEC: ScriptSpec = { v: 1, source: 'text', scenes: [scene('s1', 'Chào cả nhà'), scene('s2', 'Nồi chiên không dầu chiên gà giòn rụm', 'cận cảnh gà vàng ruộm trong nồi chiên')], lint: [], interpreted: false, hash: 'h' }
const EDL = { v: 1, by: 'offline', scenes: [{ sceneId: 's1', status: 'ok', aroll: [], vo: [], broll: [], graphics: [], fx: [] }, { sceneId: 's2', status: 'ok', aroll: [], vo: [], broll: [], graphics: [], fx: [] }], notes: [] } as unknown as Edl

describe('lấp cảnh thiếu hình bằng AI', () => {
  it('chỗ trống: chỉ «lời chưa có hình» / «thiếu hình lấp», mỗi cảnh lấy chỗ lớn nhất, lời voice trước, bỏ chỗ < 0,5 s', () => {
    const p: QaProblem[] = [
      { severity: 'warn', code: 'fill-short', sceneId: 's1', message: '', at: 2, gapSec: 3 },
      { severity: 'block', code: 'vo-uncovered', sceneId: 's2', message: '', at: 12, gapSec: 4.2 },
      { severity: 'block', code: 'vo-uncovered', sceneId: 's2', message: '', at: 15, gapSec: 1 },
      { severity: 'warn', code: 'fill-short', sceneId: 's3', message: '', at: 30, gapSec: 0.3 },
      { severity: 'warn', code: 'music-short', sceneId: 's1', message: '', at: 1 },
    ]
    const g = fillGaps(p, (id) => ({ s1: 0, s2: 10, s3: 28 } as Record<string, number>)[id])
    expect(g).toEqual([
      { sceneId: 's2', at: 12, offset: 2, gapSec: 4.2 },
      { sceneId: 's1', at: 2, offset: 2, gapSec: 3 },
    ])
  })

  it('Claude viết mô tả tiếng Anh → nguồn đầu tiên tạo được thì dùng; lỗi nguồn trước → thử nguồn sau; gắn đúng chỗ trống', async () => {
    const f = fakeClaude([{ content: [{ type: 'text', text: '{"s2":"Close-up of golden crispy fried chicken in an air fryer basket, slow push-in, warm light"}' }], usage: { input_tokens: 200, output_tokens: 40 } }])
    setClaudeFactory(f.factory)
    const asked: { id: string; prompt: string; promptEn?: string; dur: number }[] = []
    const failing: FootageClient = { id: 'replicate:bytedance/seedance-1-lite', source: 'ai-video', supports: (k) => k === 'video', generate: async () => { throw new Error('402 Payment Required') } }
    const stock: FootageClient = {
      id: 'pexels',
      source: 'stock',
      supports: () => true,
      generate: async (r) => {
        asked.push({ id: 'pexels', prompt: r.prompt, promptEn: r.promptEn, dur: r.durationSec })
        return { path: '/tmp/ai/ga.mp4', kind: 'video', provider: 'pexels', prompt: r.promptEn ?? r.prompt }
      },
    }
    const placeholder: FootageClient = { id: 'placeholder', source: 'placeholder', supports: () => true, generate: async () => { throw new Error('không được gọi') } }
    const index = { v: 1, root: '/x', media: [], hash: '' } as unknown as MediaIndex
    const said: string[] = []
    const r = await fillWithAi([{ sceneId: 's2', at: 12, offset: 2, gapSec: 4.2 }], SPEC, EDL, index, {
      footage: [failing, stock, placeholder],
      probe: async () => ({ path: '/tmp/ai/ga.mp4', meta: { duration: 6_000_000, width: 1080, height: 1920 } }) as never,
      apiKey: 'sk-test',
      promptModel: 'claude-haiku-5-5',
      stylePrompt: 'cinematic',
      aspect: '9:16',
      outDir: '/tmp/ai',
      say: (m) => said.push(m),
    })
    expect(JSON.stringify(f.requests[0].body)).toContain('cận cảnh gà vàng ruộm')
    expect(asked).toEqual([{ id: 'pexels', prompt: sceneBrief(SPEC, 's2'), promptEn: 'Close-up of golden crispy fried chicken in an air fryer basket, slow push-in, warm light', dur: 5 }])
    expect(r.errors[0]).toMatch(/replicate.*402/)
    expect(r.added).toEqual([{ sceneId: 's2', provider: 'pexels', path: '/tmp/ai/ga.mp4' }])
    expect(index.media[0]).toMatchObject({ kind: 'video', role: 'broll', durationSec: 6, hasAudio: false })
    const b = r.edl.scenes[1].broll[0]
    expect(b).toMatchObject({ src: { mediaId: index.media[0].id, in: 0 }, anchor: { at: 'scene', offset: 2 }, motion: 'none' })
    expect(b.dur).toBeCloseTo(4.5)
    expect(EDL.scenes[1].broll).toHaveLength(0) // EDL cũ giữ nguyên
    expect(said[0]).toMatch(/Thiếu hình ở 1 cảnh/)
  })

  it('không có Claude → dùng lời gốc; không có nguồn nào (chỉ khung tạm) → không làm gì', async () => {
    const got: (string | undefined)[] = []
    const img: FootageClient = { id: 'openai-image', source: 'ai-image', supports: (k) => k === 'image', generate: async (r) => (got.push(r.promptEn ?? r.prompt + '|' + r.kind), { path: '/tmp/a.png', kind: 'image', provider: 'img', prompt: r.prompt }) }
    const index = { v: 1, root: '/x', media: [], hash: '' } as unknown as MediaIndex
    const deps = { probe: async () => ({ path: '/tmp/a.png', meta: { width: 1024, height: 1792 } }) as never, apiKey: null, promptModel: 'm', stylePrompt: '', aspect: '9:16' as const, outDir: '/tmp', say: () => undefined }
    const r = await fillWithAi([{ sceneId: 's1', at: 2, offset: 2, gapSec: 3 }], SPEC, EDL, index, { ...deps, footage: [img] })
    expect(got).toEqual(['Chào cả nhà|image'])
    expect(r.edl.scenes[0].broll[0]).toMatchObject({ motion: 'kenburns', dur: 3 })
    const none = await fillWithAi([{ sceneId: 's1', at: 2, offset: 2, gapSec: 3 }], SPEC, EDL, index, { ...deps, footage: [{ id: 'placeholder', source: 'placeholder', supports: () => true, generate: async () => null }] })
    expect(none.added).toHaveLength(0)
    expect(none.edl).toBe(EDL)
  })
})
