/**
 * Mẫu nhanh «Thời sự»: lưới điểm cắt theo nhịp, chọn clip (hook mạnh nhất, không lặp, các bản khác nhau),
 * planner → trình dựng: đúng tổng thời lượng, hook có tít chạy theo chữ, chữ rải đủ một lần, CTA có SFX chốt hạ.
 */
import { describe, expect, it } from 'vitest'
import type { MediaEntry } from '@shared/brain/media-index'
import type { TextClip, VisualClip } from '@shared/schema/project'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
import { TemplateJobSchema, type NewsParams } from '@shared/templates/job'
import { sectionTiming } from '@shared/templates/timing'
import { clipEnd } from '@shared/timeline/ops'
import { compileEdl } from '../src/main/brain/compile/compile'
import { qaCheck } from '../src/main/brain/qa/qa'
import { assignClips, cutGrid, type ClipInfo } from '../src/main/templates/grid'
import { planNews } from '../src/main/templates/news/plan'
import { mapBeats } from '../src/main/templates/runner'

const S = (us: number): number => us / 1e6

function world(n = 8): { clips: ClipInfo[]; media: MediaEntry[] } {
  const clips: ClipInfo[] = []
  const media: MediaEntry[] = []
  for (let i = 0; i < n; i++) {
    const id = `c${i + 1}`
    const dur = 6 + (i % 3) * 3
    clips.push({
      id,
      name: `C00${i + 1}.MP4`,
      kind: 'video',
      durationSec: dur,
      order: i,
      highlights: [
        { from: 1, to: 2.5, what: `hành động ${i + 1}`, importance: i === 3 ? 5 : 2 + (i % 3), kind: i === 3 ? 'action' : i === 6 ? 'result' : 'detail' },
        { from: dur - 3, to: dur - 1.5, what: `chi tiết ${i + 1}`, importance: 2, kind: 'detail' },
      ],
      motion: null,
    })
    media.push({ id, path: `/src/C00${i + 1}.MP4`, name: `C00${i + 1}.MP4`, kind: 'video', role: 'broll', durationSec: dur, width: 1080, height: 1920, hasAudio: false, codes: [] })
  }
  return { clips, media }
}

const tts = (id: string, text: string, dur: number): MediaEntry => {
  const words = text.split(/\s+/)
  const step = (dur - 0.2) / words.length
  return {
    id,
    path: `/voice/${id}.m4a`,
    name: `${id}.m4a`,
    kind: 'audio',
    role: 'voice',
    durationSec: dur + 0.2,
    hasAudio: true,
    codes: [],
    transcript: [{ in: 0.1, out: dur, text, words: words.map((t, i) => ({ t, s: 0.1 + i * step, e: 0.1 + (i + 1) * step })), flags: [] }],
    tts: { engine: 'fake', voice: 'Adam' },
  }
}

const beats = Array.from({ length: 140 }, (_, i) => Math.round(i * 0.5 * 1000) / 1000)
const downbeats = beats.filter((_, i) => i % 4 === 0)

function params(o: Partial<NewsParams> = {}): NewsParams {
  return TemplateJobSchema.parse({
    sourceFolders: ['/src'],
    template: {
      id: 'news',
      params: {
        hook: { text: 'Chấn động: cháy lớn giữa trung tâm!' },
        durationSec: 30,
        body: { form: 'music' },
        mood: 'dramatic',
        texts: { on: true, lines: ['Hàng trăm người đổ ra đường', 'Lực lượng chức năng có mặt', 'Chưa ghi nhận thương vong', 'Nguyên nhân đang được điều tra'] },
        cta: { on: true, text: 'Theo dõi để cập nhật', sfx: 'cine-hit' },
        ...o,
      },
    },
  }).template.params as NewsParams
}

describe('lưới điểm cắt + chọn clip', () => {
  it('lưới phủ kín 0→T, liền nhau, điểm cắt thân bám nhịp', () => {
    const t = sectionTiming({ hookVoiceSec: 3, body: { form: 'music', durationSec: 30 }, cta: { on: true, text: 'Theo dõi' }, beats, downbeats })
    const g = cutGrid(t, beats, 'dramatic', 1)
    expect(g[0].start).toBe(0)
    for (let i = 1; i < g.length; i++) expect(g[i].start).toBeCloseTo(g[i - 1].start + g[i - 1].dur, 3)
    const last = g[g.length - 1]
    expect(last.start + last.dur).toBeCloseTo(30, 2)
    expect(last.section).toBe('cta')
    const bodyCuts = g.filter((x) => x.section === 'body').slice(1).map((x) => x.start)
    const onBeat = bodyCuts.filter((c) => beats.some((b) => Math.abs(b - c) < 0.002)).length
    expect(onBeat / bodyCuts.length).toBeGreaterThan(0.7)
    // dramatic nhanh hơn calm
    expect(g.filter((x) => x.section === 'body').length).toBeGreaterThan(cutGrid(t, beats, 'calm', 1).filter((x) => x.section === 'body').length)
  })

  it('hook lấy khoảnh khắc mạnh nhất; một video không lặp đoạn; cùng seed cùng kết quả', () => {
    const { clips } = world()
    const t = sectionTiming({ hookVoiceSec: 3, body: { form: 'music', durationSec: 30 }, cta: { on: true, text: 'Theo dõi' } })
    const g = cutGrid(t, beats, 'news', 3)
    const a = assignClips(g, clips, { seed: 3, mood: 'news' }).assigned
    expect(a[0].clipId).toBe('c4')
    const keys = a.map((x) => x.key)
    expect(new Set(keys).size).toBe(keys.length)
    for (let i = 1; i < a.length; i++) if (a[i].section === 'body' && a[i - 1].section === 'body') expect(a[i].clipId).not.toBe(a[i - 1].clipId)
    const b = assignClips(g, clips, { seed: 3, mood: 'news' }).assigned
    expect(b.map((x) => x.key)).toEqual(keys)
    for (const x of a) {
      const c = clips.find((c) => c.id === x.clipId)!
      expect(x.out).toBeLessThanOrEqual(c.durationSec + 1e-6)
      expect(x.out - x.in).toBeCloseTo(Math.min(c.durationSec, x.dur * x.speed), 2)
    }
  })

  it('các bản trong cùng mẻ khác nhau: mở đầu khác, bộ đoạn khác (Jaccard < 0.6)', () => {
    const { clips } = world(10)
    const t = sectionTiming({ hookVoiceSec: 3, body: { form: 'music', durationSec: 30 }, cta: { on: true, text: 'Theo dõi' } })
    const used = new Map<string, number>()
    const hookUsed = new Set<string>()
    const runs = [1, 2, 3].map((k) => assignClips(cutGrid(t, beats, 'news', k), clips, { seed: k * 7919, mood: 'news', used, hookUsed }).assigned)
    expect(new Set(runs.map((r) => r[0].clipId)).size).toBe(3)
    const jac = (x: string[], y: string[]): number => {
      const a = new Set(x)
      const b = new Set(y)
      return [...a].filter((k) => b.has(k)).length / new Set([...a, ...b]).size
    }
    expect(jac(runs[0].map((x) => x.key), runs[1].map((x) => x.key))).toBeLessThan(0.6)
    expect(jac(runs[1].map((x) => x.key), runs[2].map((x) => x.key))).toBeLessThan(0.6)
  })

  it('source quá ít → vẫn phủ kín, báo dùng lại đoạn', () => {
    const { clips } = world(2)
    const t = sectionTiming({ hookVoiceSec: 3, body: { form: 'music', durationSec: 40 }, cta: { on: true, text: 'Theo dõi' } })
    const r = assignClips(cutGrid(t, beats, 'dramatic', 1), clips, { seed: 1, mood: 'dramatic' })
    expect(r.assigned.length).toBeGreaterThan(10)
    expect(r.warnings.join(' ')).toMatch(/dùng lại/)
  })

  it('nhịp nhạc → timeline theo đoạn nhạc nối tiếp', () => {
    expect(mapBeats([{ in: 10, out: 12 }, { in: 4, out: 6 }], [4, 4.5, 10, 10.5, 11, 11.5, 12])).toEqual([0, 0.5, 1, 1.5, 2, 2.5])
  })
})

describe('planner Thời sự → trình dựng', () => {
  const build = (p: NewsParams, variant = 1, shared?: { used: Map<string, number>; hookUsed: Set<string> }) => {
    const { clips, media } = world()
    const hook = tts('aiHook', p.hook.text, 3)
    const body = p.body.form === 'voice' ? tts('aiBody', p.body.narration, 14) : null
    const timing = sectionTiming({ hookVoiceSec: 3.04, body: p.body.form === 'music' ? { form: 'music', durationSec: p.durationSec! } : { form: 'voice', narrationSec: 14, durationSec: p.durationSec }, cta: p.cta, beats, downbeats })
    const music = { entry: { id: 'mus1', path: '/m/news.mp3', name: 'news.mp3', kind: 'audio', role: 'music', durationSec: 120, hasAudio: true, codes: [] } as MediaEntry, window: { mode: 'peak' as const, segments: [{ in: 20, out: 20 + timing.total }], fadeInSec: 0.1, fadeOutSec: 1.5, endsNaturally: false } }
    const job = TemplateJobSchema.parse({ sourceFolders: ['/src'], template: { id: 'news', params: p } })
    const plan = planNews({ job, params: p, mood: p.mood === 'auto' ? 'dramatic' : p.mood, jobId: 'j', variant, seed: 11 * variant, clips, media, hook: { entry: hook, text: p.hook.text }, body: body ? { entry: body, text: p.body.form === 'voice' ? p.body.narration : '' } : null, music, timing, beats, used: shared?.used ?? new Map(), hookUsed: shared?.hookUsed ?? new Set() })
    const r = compileEdl({ edl: plan.edl, spec: plan.spec, index: plan.index, style: BUILTIN_STYLES[0], runId: 't', projectName: 'Tin' })
    return { plan, r, timing }
  }

  it('thân "chỉ nhạc": dài đúng 30s, phủ kín hình, không lỗi chặn', () => {
    const { plan, r } = build(params())
    const vis = r.project.tracks.find((t) => t.role === 'main')!.clips.slice().sort((a, b) => a.start - b.start) as VisualClip[]
    expect(vis[0].start).toBe(0)
    for (let i = 1; i < vis.length; i++) expect(vis[i].start - clipEnd(vis[i - 1])).toBeLessThan(50_000)
    expect(S(clipEnd(vis[vis.length - 1]))).toBeCloseTo(30, 1)
    const qa = qaCheck({ edl: plan.edl, spec: plan.spec, index: plan.index, takes: plan.takes, compiled: r })
    expect(qa.filter((q) => q.severity === 'block')).toEqual([])
    // nhạc kéo đúng tới hết video, vào giữa bài
    const mus = r.project.tracks.find((t) => t.role === 'music')!.clips
    expect(S(mus[0].start)).toBe(0)
    expect(S(clipEnd(mus[mus.length - 1]))).toBeCloseTo(30, 2)
  })

  it('hook: voice ở đầu, tít chạy theo từng chữ (khớp mốc voice), không phụ đề trùng', () => {
    const { r } = build(params())
    const voice = r.project.tracks.find((t) => t.role === 'voice')!.clips
    expect(S(voice[0].start)).toBe(0)
    const texts = r.project.tracks.flatMap((t) => t.clips).filter((c): c is TextClip => c.type === 'text')
    const title = texts.find((c) => c.sceneId === 'hook' && c.kind !== 'subtitle')!
    expect(title.text).toBe('Chấn động: cháy lớn giữa trung tâm!')
    expect(title.words?.length).toBe(title.text.split(/\s+/).length)
    expect(texts.filter((c) => c.sceneId === 'hook' && c.kind === 'subtitle')).toEqual([])
  })

  it('chữ thân: mỗi dòng đúng một lần, theo thứ tự, trong thân, trước CTA', () => {
    const p = params()
    const { r, timing } = build(p)
    const texts = r.project.tracks
      .flatMap((t) => t.clips)
      .filter((c): c is TextClip => c.type === 'text' && c.sceneId === 'body' && c.kind !== 'subtitle')
      .sort((a, b) => a.start - b.start)
    expect(texts.map((c) => c.text)).toEqual(p.texts.lines)
    for (const c of texts) {
      expect(S(c.start)).toBeGreaterThanOrEqual(timing.body.start - 1e-3)
      expect(S(clipEnd(c))).toBeLessThanOrEqual(timing.cta!.start + 1e-3)
    }
  })

  it('CTA: riser kết đúng đầu CTA (cần file SFX), chữ CTA, loé sáng ở điểm vào CTA', () => {
    const { plan, r, timing } = build(params())
    const cta = plan.edl.scenes.find((s) => s.sceneId === 'cta')!
    expect(cta.fx.map((f) => f.kind)).toEqual(['riser', 'cine-hit', 'flash', 'shake'])
    const ctaText = r.project.tracks.flatMap((t) => t.clips).find((c): c is TextClip => c.type === 'text' && c.sceneId === 'cta')!
    expect(ctaText.text).toBe('Theo dõi để cập nhật')
    const first = r.project.tracks.find((t) => t.role === 'main')!.clips.find((c) => Math.abs(S(c.start) - timing.cta!.start) < 0.01) as VisualClip
    expect(first.transitionIn?.type).toBe('flash')
  })

  it('thân "nhạc + voice": lời thân nối ngay sau hook, có phụ đề, nhạc nhỏ hơn bản chỉ nhạc', () => {
    const p = params({ body: { form: 'voice', narration: 'Đám cháy bùng phát lúc chiều tối, lan nhanh sang các dãy nhà lân cận. Lực lượng cứu hoả đã có mặt kịp thời.', ai: false }, durationSec: undefined })
    const { plan, r, timing } = build(p)
    const voice = r.project.tracks.find((t) => t.role === 'voice')!.clips.slice().sort((a, b) => a.start - b.start)
    expect(voice.length).toBe(2)
    expect(S(voice[1].start)).toBeCloseTo(timing.body.start, 3)
    expect(r.project.tracks.flatMap((t) => t.clips).some((c) => c.type === 'text' && (c as TextClip).kind === 'subtitle' && c.sceneId === 'body')).toBe(true)
    expect(plan.edl.music!.volume!).toBeLessThan(build(params()).plan.edl.music!.volume!)
  })

  it('3 bản cùng mẻ: hook khác nhau', () => {
    const shared = { used: new Map<string, number>(), hookUsed: new Set<string>() }
    const hooks = [1, 2, 3].map((k) => build(params(), k, shared).plan.assigned[0].clipId)
    expect(new Set(hooks).size).toBe(3)
  })
})
