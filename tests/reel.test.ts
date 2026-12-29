/** (0.18) video chỉ có nhạc: chọn khúc quay êm, xếp cảnh, cắt theo nhịp, dựng ra không giọng không chữ */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MediaEntry } from '@shared/brain/media-index'
import type { CapcutStyle } from '@shared/capcut-style'
import { buildCommand, commandGaps, commandMinutes, coverOf, draftOfJob, draftTitle, emptyCommand, needsClaude, pickOf, sizeOf, takeTopics, targetOf, varietyText, wantsVoice, withPick, type CommandDraft } from '@shared/command'
import type { LibTrack, MusicFeatures } from '@shared/music-mood'
import type { Project, VideoClip } from '@shared/schema/project'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
import { REEL_TOPIC } from '@shared/templates/form'
import { formOfJob, TemplateJobSchema, type JobState, type PointsParams, type PointsParamsInput, type TemplateJobInput } from '@shared/templates/job'
import { stepNames } from '@shared/templates/progress'
import { reelSfx } from '@shared/templates/sfx-plan'
import { hookShot } from '@shared/templates/shots'
import { pickFor, topicChoices } from '@shared/templates/takes'
import { projectDuration } from '@shared/timeline/ops'
import { setClaudeFactory, UsageMeter } from '../src/main/brain/claude/client'
import { compileEdl } from '../src/main/brain/compile/compile'
import { qaCheck } from '../src/main/brain/qa/qa'
import type { MotionAnalysis } from '../src/main/media/analyze'
import { calmIn, type CameraAnalysis } from '../src/main/media/camera'
import { resolveFfmpeg, type FfmpegBins } from '../src/main/media/ffmpeg'
import type { ClipInfo } from '../src/main/templates/grid'
import { applyStyle } from '../src/main/capcut/style'
import { calmParts, fillCuts, goodShots, longestReel, moving, orderShots, planReel, reelTiming, roughCuts, SHOT_MIN, shotKey, type ReelCut, type ReelPlanInput } from '../src/main/templates/points/reel'
import { cutsOf, pickReels, reelPrompt } from '../src/main/templates/points/reel-ask'
import { exactCuts, JobQueue } from '../src/main/templates/runner'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir(), getVersion: () => '0', isPackaged: false } }))
const dir = mkdtempSync(join(tmpdir(), 'nsv-reel-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

// ───────── clip giả: biết trước đoạn nào rung, đoạn nào lia ─────────

type Kind = 'still' | 'shaky' | 'right' | 'left' | 'push' | 'unknown'
/** máy quay theo từng đoạn: [tới giây thứ mấy, đang làm gì] */
function camera(marks: [number, Kind][]): CameraAnalysis {
  const n = Math.round(marks[marks.length - 1][0] * 10)
  const at = (i: number): Kind => marks.find(([to]) => (i + 0.5) / 10 < to)![1]
  const kinds = Array.from({ length: n }, (_, i) => at(i))
  return {
    step: 0.1,
    shake: kinds.map((k) => (k === 'unknown' ? -1 : k === 'shaky' ? 6 : 0.2)),
    panX: kinds.map((k) => (k === 'right' ? 25 : k === 'left' ? -25 : 0)),
    panY: kinds.map(() => 0),
    push: kinds.map((k) => (k === 'push' ? 14 : 0)),
  }
}
const motionOf = (marks: [number, Kind][], cuts: number[] = []): MotionAnalysis => {
  const n = Math.round(marks[marks.length - 1][0] * 10)
  return { step: 0.1, duration: n / 10, motion: Array.from({ length: n }, (_, i) => 3 + Math.sin(i / 4)), luma: Array(n).fill(120), sat: Array(n).fill(60), cuts, camera: camera(marks) }
}
let order = 0
const clip = (id: string, marks: [number, Kind][], o: Partial<ClipInfo> = {}, cuts: number[] = []): ClipInfo => {
  const motion = motionOf(marks, cuts)
  return { id, name: `${id}.MOV`, path: `/src/${id}.MOV`, kind: 'video', durationSec: motion.duration, order: order++, subject: `cảnh ${id}`, highlights: [], motion, fps: 60, ...o }
}
const good = (from: number, to: number, what: string, importance = 4, kind = 'detail') => ({ from, to, what, importance, kind }) as ClipInfo['highlights'][number]

/** một buổi quay: 8 clip, mỗi clip một kiểu */
const SHOOT: ClipInfo[] = [
  clip('toan-canh', [[1, 'shaky'], [6, 'still']], { highlights: [good(2, 4, 'cô gái ngồi trước gương', 3, 'establishing')] }),
  clip('lia-ban', [[0.6, 'still'], [3.6, 'right'], [5, 'still']]),
  clip('vuot-toc', [[7, 'still']], { highlights: [good(3, 4.5, 'tay vuốt tóc', 5, 'action')] }),
  clip('may-uon', [[2, 'still'], [3.4, 'shaky'], [6, 'still']], { highlights: [good(2.2, 3.2, 'cầm máy uốn', 5)] }),
  clip('day-vao', [[4, 'push']]),
  clip('soi-guong', [[5, 'still']], { fps: 30, highlights: [good(1, 3, 'soi gương mỉm cười', 4, 'reaction')] }),
  clip('rung-het', [[3, 'shaky']]),
  clip('toc-xong', [[6, 'still']], { highlights: [good(2, 4, 'tóc bóng, vào nếp', 5, 'result')] }),
]
const beats = Array.from({ length: 200 }, (_, i) => Math.round((0.12 + i * 0.5) * 1000) / 1000)
const downbeats = beats.filter((_, i) => i % 4 === 0)
const params = (o: Partial<PointsParamsInput> = {}): PointsParams => TemplateJobSchema.parse({ sourceFolders: ['/src'], template: { id: 'beauty', params: { topic: REEL_TOPIC, form: 'music', durationSec: 15, ...o } } }).template.params as PointsParams

describe('chọn khúc đẹp', () => {
  const shots = goodShots(SHOOT)
  it('không lấy một giây rung nào, clip rung cả bài thì bỏ, khúc nào cũng đủ dài để nhìn', () => {
    expect(shots.length).toBeGreaterThanOrEqual(7)
    expect(shots.some((s) => s.clip.id === 'rung-het')).toBe(false)
    for (const s of shots) {
      expect(calmIn(s.clip.motion!.camera, s.from, s.to).shaky, `${s.clip.id} ${s.from}-${s.to}`).toBe(0)
      expect(s.to - s.from).toBeGreaterThanOrEqual(0.9)
      // lúc vừa bấm quay và lúc sắp bấm dừng tay hay giật
      expect(s.from).toBeGreaterThanOrEqual(0.2)
      expect(s.to).toBeLessThanOrEqual(s.clip.durationSec - 0.19)
    }
    // Claude khen đúng chỗ rung: dời sang phần êm sát đó chứ không lấy nguyên
    const iron = shots.filter((s) => s.clip.id === 'may-uon')
    expect(iron.length).toBeGreaterThan(0)
    for (const s of iron) expect(s.to <= 2.1 || s.from >= 3.3).toBe(true)
  })
  it('cú lia được lấy trọn, có tên hướng; khoảnh khắc Claude chấm cao đứng trên', () => {
    const pan = shots.find((s) => s.clip.id === 'lia-ban')!
    expect(pan.camera).toEqual({ kind: 'pan', way: 'right' })
    expect(pan.from).toBeLessThanOrEqual(0.9)
    expect(pan.to).toBeGreaterThanOrEqual(3.3)
    expect(shots.find((s) => s.clip.id === 'day-vao')!.camera?.kind).toBe('push')
    const hair = shots.find((s) => s.clip.id === 'vuot-toc' && s.what === 'tay vuốt tóc')!
    expect(hair.from).toBeLessThanOrEqual(3)
    expect(hair.to).toBeGreaterThanOrEqual(4.5)
    expect(hair.score).toBeGreaterThan(shots.find((s) => s.clip.id === 'toan-canh')!.score)
  })
  it('các khúc trong một clip không đè nhau, không vắt qua chỗ đổi cảnh; mã theo thứ tự quay', () => {
    const cut = clip('hai-canh', [[8, 'still']], { highlights: [good(3, 5, 'giữa hai cảnh', 5)] }, [4])
    const list = goodShots([cut, ...SHOOT], { need: 60 })
    for (const s of list.filter((x) => x.clip.id === 'hai-canh')) expect(s.to <= 3.95 || s.from >= 4.05).toBe(true)
    for (const id of new Set(list.map((s) => s.clip.id))) {
      const mine = list.filter((s) => s.clip.id === id)
      mine.slice(1).forEach((s, i) => expect(s.from).toBeGreaterThanOrEqual(mine[i].to - 0.06))
    }
    expect(list.map((s) => s.code)).toEqual(list.map((_, i) => `k${i + 1}`))
    // xếp theo thứ tự quay chứ không theo thứ tự đưa vào
    const seen = list.map((s) => s.clip.order)
    expect(seen).toEqual([...seen].sort((a, b) => a - b))
  })
  it('thiếu cảnh thì lấy thêm phần êm còn lại, vẫn thiếu mới tới phần chưa đo; không bao giờ lấy chỗ rung', () => {
    const long = clip('dai', [[3, 'still'], [4, 'shaky'], [20, 'unknown']])
    expect(calmParts(long).every((p) => p.to <= 3.1)).toBe(true)
    expect(longestReel(goodShots([long]))).toBeLessThan(8)
    const more = goodShots([long], { need: 15 })
    expect(more.length).toBeGreaterThan(3)
    for (const s of more) expect(s.to <= 3.1 || s.from >= 3.9).toBe(true)
  })
  it('đông clip quá thì clip nào cũng còn ít nhất một khúc', () => {
    const many = Array.from({ length: 40 }, (_, i) => clip(`c${i}`, [[8, 'still']], { highlights: [good(1, 3, 'a', 5), good(5, 7, 'b', 2)] }))
    const list = goodShots(many, { max: 50 })
    expect(list).toHaveLength(50)
    expect(new Set(list.map((s) => s.clip.id)).size).toBe(40)
  })
})

describe('cắt theo nhịp', () => {
  const shots = goodShots(SHOOT, { need: 20 })
  const cuts = fillCuts(orderShots(shots, { sec: 15, avg: 2, variant: 0 }), [...shots].sort((a, b) => b.score - a.score), 15)
  it('mở bằng cảnh hút mắt, kết bằng thành phẩm, hai cảnh liền nhau khác clip', () => {
    expect(cuts[0].clip.id).toBe('vuot-toc')
    expect(cuts[cuts.length - 1].clip.id).toBe('toc-xong')
    expect(new Set(cuts.map(shotKey)).size).toBe(cuts.length)
    cuts.slice(1, -1).forEach((c, i) => expect(c.clip.id).not.toBe(cuts[i].clip.id))
  })
  it('đúng độ dài đã đặt, đổi cảnh trúng phách, không cảnh nào dài quá khúc êm của nó', () => {
    const t = reelTiming(cuts, { sec: 15, beats, downbeats })
    expect(t.error).toBeUndefined()
    expect(Math.abs(t.total - 15)).toBeLessThanOrEqual(0.5)
    expect(t.spans[0].start).toBe(0)
    expect(t.spans[t.spans.length - 1].end).toBe(t.total)
    t.spans.forEach((s, i) => {
      const len = s.end - s.start
      expect(len).toBeGreaterThanOrEqual(SHOT_MIN - 0.001)
      if (i) expect(s.start).toBe(t.spans[i - 1].end)
      const c = t.cuts[i]
      expect(len).toBeLessThanOrEqual((c.to - c.from) / (c.slow || c.slowable ? 0.5 : 1) + 0.01)
    })
    const on = t.spans.slice(1).filter((s) => beats.some((b) => Math.abs(b - s.start) < 0.002)).length
    expect(on / (t.spans.length - 1)).toBeGreaterThanOrEqual(0.7)
    // không đều tăm tắp như máy cắt
    const lens = t.spans.map((s) => s.end - s.start)
    expect(Math.max(...lens) - Math.min(...lens)).toBeGreaterThan(0.4)
  })
  it('thiếu cảnh êm thì chiếu chậm khúc chậm được, vẫn thiếu thì video ngắn lại và nói rõ', () => {
    const few = goodShots([SHOOT[2]])
    const t = reelTiming(few, { sec: 30 })
    expect(t.total).toBeLessThan(30)
    expect(t.warnings[0]).toMatch(/^Source chỉ đủ \d+ giây cảnh quay êm.*thay vì 30 giây/)
    expect(reelTiming([], { sec: 15 }).error).toMatch(/đủ êm/)
    const tiny = goodShots([clip('ngan', [[1.2, 'still']], { fps: 30 })])
    expect(reelTiming(tiny, { sec: 15 }).error).toMatch(/chưa đủ một video/)
  })
  it('một khúc duy nhất vẫn dựng được: chia đôi, chiếu liền nhau', () => {
    const one = goodShots([clip('mot', [[7, 'right']])]).slice(0, 1)
    const t = reelTiming(one, { sec: 6 })
    expect(t.cuts).toHaveLength(2)
    expect(t.cuts[1].from).toBe(t.cuts[0].to)
  })
})

// ───────── từ bộ cảnh tới bản dựng ─────────

const entry = (c: ClipInfo): MediaEntry => ({ id: c.id, path: `/src/${c.name}`, name: c.name, kind: 'video', role: 'broll', durationSec: c.durationSec, width: 1080, height: 1920, hasAudio: true, codes: [] })
const song: MediaEntry = { id: 'nhac', path: '/m/nhac.mp3', name: 'nhac.mp3', kind: 'audio', role: 'music', durationSec: 90, hasAudio: true, codes: [] }
const plan = (cuts: ReelCut[], o: Partial<ReelPlanInput> = {}, sec = 15) => {
  const t = reelTiming(cuts, { sec, beats, downbeats })
  return planReel({
    job: TemplateJobSchema.parse({ name: 'Beauty', sourceFolders: ['/src'], template: { id: 'beauty', params: { topic: REEL_TOPIC, form: 'music' } } }),
    jobId: 'job_thu',
    variant: 1,
    seed: 5,
    mood: 'review',
    kind: 'beauty',
    media: SHOOT.map(entry),
    music: { entry: song, window: { segments: [{ in: 10, out: 10 + t.total }], fadeInSec: 0.1, fadeOutSec: 1, endsNaturally: false } as never },
    used: new Map(),
    hookUsed: new Set(),
    cuts: t.cuts,
    timing: t,
    color: 'auto',
    ...o,
  })
}
const compiled = (p: ReturnType<typeof plan>) => compileEdl({ edl: p.edl, spec: p.spec, index: p.index, style: BUILTIN_STYLES[0], runId: 't', projectName: 'Beauty' })
const clipsOf = (p: Project, role: string) => p.tracks.filter((t) => t.role === role).flatMap((t) => t.clips).sort((a, b) => a.start - b.start)

describe('bản dựng chỉ có nhạc', () => {
  const shots = goodShots(SHOOT, { need: 20 })
  const cuts = fillCuts(orderShots(shots, { sec: 15, avg: 2, variant: 0 }), shots, 15)
  it('không giọng, không chữ, không phụ đề; hình kín từ đầu tới cuối; kiểm tra không báo lỗi chặn', () => {
    const p = plan(cuts)
    const r = compiled(p)
    expect(r.problems.filter((x) => x.severity === 'block')).toEqual([])
    expect(qaCheck({ edl: p.edl, spec: p.spec, index: p.index, takes: p.takes, compiled: r }).filter((x) => x.severity === 'block')).toEqual([])
    const all = r.project.tracks.flatMap((t) => t.clips)
    expect(all.filter((c) => c.type === 'text')).toEqual([])
    expect(clipsOf(r.project, 'voice')).toEqual([])
    const main = clipsOf(r.project, 'main') as VideoClip[]
    expect(main).toHaveLength(cuts.length)
    main.slice(1).forEach((c, i) => expect(Math.abs(c.start - main[i].start - main[i].duration)).toBeLessThan(40_000))
    expect(projectDuration(r.project) / 1e6).toBeCloseTo(p.assigned.reduce((a, x) => a + x.dur, 0), 0)
    // tiếng thật trong clip tắt hết, nhạc chạy một mình và không bị nén xuống
    expect(main.every((c) => c.muted || (c.volume ?? 1) === 0)).toBe(true)
    expect(p.edl.music).toMatchObject({ mediaId: 'nhac', duck: false })
    // mẫu đã học áp lên một dự án không có chữ thì không hỏng gì
    const style = { id: 'cc_a', name: 'Mẫu', kind: 'beauty', from: [], createdAt: '', shotSec: 1.5, transPerMin: 8, transitions: [], music: [], guide: [] } as unknown as CapcutStyle
    expect(applyStyle(r.project, style, { titles: true, text: true }).tracks.flatMap((t) => t.clips).filter((c) => c.type === 'text')).toEqual([])
  })
  it('cảnh lấy đúng trong khúc êm; chỉ clip quay đủ khung mới chiếu chậm; đang lia thì không đẩy thêm', () => {
    const p = plan(cuts.map((c) => ({ ...c, slow: c.slowable && c.clip.id === 'vuot-toc' })))
    p.assigned.forEach((a, i) => {
      expect(a.in).toBeGreaterThanOrEqual(cuts[i].from - 0.001)
      expect(a.out).toBeLessThanOrEqual(cuts[i].to + 0.001)
      if (a.speed < 1) expect(cuts[i].clip.fps).toBeGreaterThanOrEqual(48)
      if (moving(cuts[i])) expect(a.motion).toBe('none')
    })
    expect(p.assigned.find((a) => a.clipId === 'vuot-toc')!.speed).toBe(0.5)
    expect(p.assigned.some((a) => a.motion === 'push-in')).toBe(true)
  })
  it('phần lớn cắt thẳng; hai cú lia cùng hướng nối nhau thì không chèn chuyển cảnh; tắt chuyển cảnh thì không còn', () => {
    const p = plan(cuts)
    const soft = p.assigned.filter((a) => a.transition).length
    expect(soft).toBeGreaterThan(0)
    expect(soft).toBeLessThanOrEqual(Math.ceil(cuts.length / 2))
    expect(plan(cuts, { transitions: false }).assigned.some((a) => a.transition)).toBe(false)
    const pans = goodShots(Array.from({ length: 6 }, (_, i) => clip(`lia${i}`, [[4, 'right']])))
    expect(plan(pans, { media: pans.map((s) => entry(s.clip)), transPerMin: 60 }).assigned.some((a) => a.transition)).toBe(false)
  })
  it('bình thường không có tiếng động; bảo có thì vài tiếng', () => {
    const sounds = (x: ReturnType<typeof plan>): number => x.edl.scenes.flatMap((s) => s.fx).filter((f) => f.kind !== 'punch-in').length
    expect(sounds(plan(cuts))).toBe(0)
    expect(sounds(plan(cuts, { sounds: 'less' }))).toBeGreaterThan(0)
    expect([reelSfx('auto'), reelSfx(undefined, 'few'), reelSfx('auto', 'many'), reelSfx('more'), reelSfx('off', 'many')]).toEqual(['off', 'off', 'less', 'more', 'off'])
    expect(reelSfx('auto', undefined, 'thêm tiếng động nhẹ')).toBe('less')
    expect(reelSfx('auto', 'many', 'đừng cho tiếng động')).toBe('off')
  })
  it('ghi nhớ khúc đã dùng để video sau né; không có nhạc thì nói rõ', () => {
    const used = new Map<string, number>()
    const hookUsed = new Set<string>()
    const p = plan(cuts, { used, hookUsed })
    expect(used.size).toBe(cuts.length)
    expect([...hookUsed]).toEqual(['vuot-toc'])
    expect(p.warnings).toEqual([])
    expect(plan(cuts, { music: null }).warnings.join()).toMatch(/Chưa có bài nhạc/)
    const next = orderShots(shots, { sec: 15, avg: 2, variant: 1, used, opened: hookUsed })
    expect(next[0].clip.id).not.toBe('vuot-toc')
  })
  it('giây ghi trong bảng xem trước gần đúng với giây cắt thật, cắt xong thì ghi lại đúng', () => {
    const rough = roughCuts(cuts, 15)
    const real = plan(cuts).assigned
    rough.forEach((x, i) => {
      expect(Math.abs(x.from - real[i].in)).toBeLessThan(0.9)
      expect(Math.abs(x.to - real[i].out)).toBeLessThan(0.9)
    })
    const script = { hook: 'a', hookTitle: 'a', ending: '', points: rough.map((at, i) => ({ title: `${i}`, say: '', clipIds: ['x'], at: { from: at.from, to: at.to } })) }
    const was = { topic: '', clips: [], script, scripts: [script, script], sec: 15, costUsd: 0, warnings: [] }
    const now = exactCuts(was, 1, real)
    expect(now.scripts![1].points.map((p) => p.at!.from)).toEqual(real.map((a) => Math.round(a.in * 100) / 100))
    expect(now.scripts![0]).toBe(script)
    expect(now.script).toBe(script)
    expect(exactCuts({ ...was, scripts: undefined }, 0, real).script!.points[0].at!.to).toBeCloseTo(real[0].out, 2)
  })
})

// ───────── Claude xếp cảnh ─────────

describe('Claude xếp cảnh', () => {
  const asked: string[] = []
  const answer = (f: (prompt: string, n: number) => unknown): void => {
    asked.length = 0
    setClaudeFactory((() => ({
      messages: {
        parse: async (q: { messages: { content: string }[] }) => {
          asked.push(q.messages[0].content)
          return { model: 'claude-test', usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: 'end_turn', parsed_output: f(q.messages[0].content, asked.length) }
        },
      },
    })) as never)
  }
  const claude = () => ({ apiKey: 'x', model: 'claude-test', meter: new UsageMeter() })
  const signal = new AbortController().signal
  const shots = goodShots(SHOOT, { need: 21 })
  /** mã khúc tuỳ số khúc đưa ra, mà số khúc tuỳ số video cần dựng */
  const code = (id: string, n = 1): string => (n === 1 ? shots : goodShots(SHOOT, { need: 21 * n })).find((s) => s.clip.id === id)!.code
  const reel = (title: string, ids: string[], spare: string[] = [], n = 1) => ({ title, angle: 'Từ toàn vào cận', shots: ids.map((id, i) => ({ id: code(id, n), long: i === 0, slow: i === 1 })), spare: spare.map((id) => code(id, n)) })

  it('mã lạ, mã lặp bị bỏ; chiếu chậm chỉ khi khúc đó chậm được', () => {
    const r = cutsOf({ shots: [{ id: ` ${code('vuot-toc').toUpperCase()} `, long: true, slow: true }, { id: 'k99', long: false, slow: false }, { id: code('vuot-toc'), long: false, slow: false }, { id: code('soi-guong'), long: false, slow: true }], spare: [code('toc-xong'), code('vuot-toc')] }, shots)
    expect(r.cuts.map((c) => [c.clip.id, c.long, c.slow])).toEqual([['vuot-toc', true, true], ['soi-guong', undefined, undefined]])
    expect(r.spare.map((s) => s.clip.id)).toEqual(['toc-xong'])
  })
  it('câu hỏi kể rõ từng khúc và điều người dùng muốn thấy, không hỏi gì về lời', () => {
    const p = params({ topic: 'tóc uốn xong bóng mượt', notes: 'nhịp chậm', durationSec: 20 })
    const text = reelPrompt('beauty', p, shots, 'uốn tóc tại nhà', { at: [0], others: [], dropped: [] }, { avg: 2, guide: ['Mở bằng cận cảnh'] })
    expect(text).toContain('không giọng đọc, không chữ')
    expect(text).toContain('NGƯỜI DÙNG MUỐN THẤY: tóc uốn xong bóng mượt')
    expect(text).toContain('nhịp chậm')
    expect(text).toContain('- Mở bằng cận cảnh')
    expect(text).toMatch(new RegExp(`${code('lia-ban')} · clip \\d+ · [\\d,]+ giây · lia sang phải êm · chậm được`))
    expect(text).toContain('tay vuốt tóc')
    // clip rung cả bài không được đưa ra cho chọn
    expect(text).not.toContain('rung-het')
  })
  it('đúng thứ tự Claude xếp, thiếu giây thì lấy khúc Claude bảo hợp chèn trước cảnh kết', async () => {
    answer(() => ({ reels: [reel('Tóc sáng nay', ['lia-ban', 'vuot-toc', 'toc-xong'], ['soi-guong'])], missing: [] }))
    const r = await pickReels('beauty', params({ topic: 'tóc', durationSec: 15 }), 1, SHOOT, 'tóc', { claude: claude(), signal })
    const ids = r.reels[0].map((c) => c.clip.id)
    expect(ids[0]).toBe('lia-ban')
    expect(ids[ids.length - 1]).toBe('toc-xong')
    expect(ids).toEqual(['lia-ban', 'vuot-toc', 'soi-guong', 'toc-xong'])
    expect(r.scripts[0]).toMatchObject({ hook: 'Tóc sáng nay', angle: 'Từ toàn vào cận', by: 'claude', ai: true, hookClip: 'lia-ban' })
    expect(r.scripts[0].points.every((p) => p.at && p.at.to > p.at.from)).toBe(true)
    expect(r.warnings).toEqual([])
  })
  it('nhiều video hỏi một lần; bấm «Chọn lại cảnh» thì chỉ hỏi lại video đó, kể rõ bộ vừa bỏ; lặp lại ra y như cũ', async () => {
    const cache = new Map<string, unknown>()
    const box = { get: async <T,>(k: string) => (cache.get(k) as T) ?? null, set: async (k: string, v: unknown) => void cache.set(k, v) }
    answer((p) => (/đã bỏ/.test(p) ? { reels: [reel('Bộ mới', ['day-vao', 'soi-guong', 'toan-canh'], [], 2)], missing: [] } : { reels: [reel('Một', ['vuot-toc', 'lia-ban', 'toc-xong'], [], 2), reel('Hai', ['toan-canh', 'may-uon', 'soi-guong'], [], 2)], missing: ['cảnh gội đầu'] }))
    const o = { claude: claude(), signal, cache: box as never }
    const p = params({ topic: 'tóc', durationSec: 15, redo: [1] })
    const r = await pickReels('beauty', p, 2, SHOOT, 'tóc', o)
    expect(asked).toHaveLength(2)
    expect(asked[1]).toContain('Người dùng đã bỏ')
    expect(r.scripts.map((s) => s.hook)).toEqual(['Một', 'Bộ mới'])
    expect(r.reels[1][0].clip.id).toBe('day-vao')
    expect(r.warnings.join()).toMatch(/Source không có cảnh: cảnh gội đầu/)
    const again = await pickReels('beauty', p, 2, SHOOT, 'tóc', o)
    expect(asked).toHaveLength(2)
    expect(again.scripts).toEqual(r.scripts)
  })
  it('lượt hỏi đầu Claude xếp thiếu video thì lượt sau vẫn hỏi tiếp được', async () => {
    answer(() => ({ reels: [reel('Một', ['vuot-toc', 'lia-ban', 'toc-xong'], [], 4)], missing: [] }))
    const r = await pickReels('beauty', params({ topic: 'tóc', durationSec: 60 }), 4, SHOOT, 'tóc', { claude: claude(), signal })
    expect(asked).toHaveLength(2)
    expect(r.warnings.join()).not.toContain('chưa xếp được cảnh')
    expect(r.reels).toHaveLength(4)
  })
  it('Claude lỗi hoặc chưa kết nối thì app tự xếp, nói rõ là chưa theo được lời dặn', async () => {
    answer(() => {
      throw new Error('mất mạng')
    })
    const p = params({ topic: 'vuốt tóc', notes: 'nhịp nhanh', durationSec: 15 })
    const bad = await pickReels('beauty', p, 1, SHOOT, 'tóc', { claude: claude(), signal })
    expect(bad.warnings.join()).toMatch(/mất mạng.*tự chọn theo số đo/)
    const none = await pickReels('beauty', p, 3, SHOOT, 'tóc', { claude: null, signal })
    expect(none.warnings.join()).toMatch(/Chưa kết nối Claude/)
    expect(none.reels.map((x) => x[0].clip.id)).toEqual([...new Set(none.reels.map((x) => x[0].clip.id))])
    for (const x of none.reels) expect(longestReel(x)).toBeGreaterThan(4)
    await expect(pickReels('beauty', p, 1, [SHOOT[6]], '', { claude: null, signal })).rejects.toThrow(/đủ êm/)
  })
})

// ───────── lệnh dựng: từ màn hình tới job và ngược lại ─────────

describe('lệnh «Beauty, chỉ nhạc»', () => {
  const draft = (o: Partial<CommandDraft> = {}): CommandDraft => ({ ...emptyCommand(), folders: ['/src'], mode: 'music', ...o })
  const build = (d: CommandDraft, styles: CapcutStyle[] = []) => TemplateJobSchema.parse(buildCommand(d, targetOf(d.pick, styles, d.mode), { capcut: true }))

  it('để trống mọi ô vẫn dựng được: 20 giây, không giọng, không chữ, không nhãn, không ảnh vẽ, không cần Claude', () => {
    const d = draft({ look: 'box', images: 'each', facts: '1800W', stickers: true, voice: { type: 'capcut', voice: 'A' }, script: 'own' })
    const to = targetOf(d.pick, [], d.mode)
    expect(commandGaps(d, to)).toEqual([])
    expect(needsClaude(d)).toBe(false)
    const j = build(d)
    expect(j.template.id).toBe('beauty')
    expect(j.template.params).toMatchObject({ topic: REEL_TOPIC, form: 'music', durationSec: 20, facts: '', illustrate: 'off', textLook: 'auto' })
    expect((j.template.params as PointsParams).voice).toBeUndefined()
    expect(j.stickers).toBeUndefined()
    expect(formOfJob(j)).toBe('music')
    expect(stepNames(j)).toContain('Chọn khúc đẹp')
    expect(coverOf(d, to).look).toBe('none')
    expect(commandMinutes(d, to, { capcut: true, seen: false })).not.toBe('')
  })
  it('lấy lại lệnh cũ ra đúng lệnh đó, ô chủ đề trống vẫn trống', () => {
    for (const d of [draft({ pick: 'beauty' }), draft({ pick: 'beauty', topic: 'cận cảnh tay thoa kem', text: 'nhịp chậm', count: 2, takes: [{ pick: 'Thành phẩm', text: '' }, { pick: '', text: 'lúc bôi kem' }], sfx: 'less', drop: ['/src/a.mov'] })]) {
      const back = draftOfJob(build(d))!
      expect(back).not.toBeNull()
      expect([back.mode, back.topic, back.text, back.takes, back.sfx, back.drop]).toEqual([d.mode, d.topic, d.text, d.takes, d.sfx, d.drop])
    }
  })
  it('Kiến thức, Thời sự không dựng chỉ nhạc được: lúc đó dùng Beauty, về dạng khác là lại đúng mẫu cũ', () => {
    expect([pickOf('knowledge', [], 'music'), pickOf('news', [], 'music'), pickOf('beauty', [], 'music'), pickOf('mất rồi', [], 'music')]).toEqual(['beauty', 'beauty', 'beauty', 'beauty'])
    expect([pickOf('knowledge', []), pickOf('news', [], 'text'), pickOf('mất rồi', [])]).toEqual(['knowledge', 'news', 'knowledge'])
    expect(targetOf('news', [], 'music')).toMatchObject({ kind: 'beauty', label: 'Beauty' })
    // đang chỉ nhạc mà bấm Kiến thức thì về dạng có giọng đọc
    expect(withPick(draft({ pick: 'beauty' }), 'knowledge', []).mode).toBe('voice')
    expect(withPick(draft(), 'beauty', []).mode).toBe('music')
    const mine = { id: 'cc_a', name: 'Mẫu', kind: 'knowledge', form: 'music' } as CapcutStyle
    expect(withPick(draft({ mode: 'voice' }), 'cc_a', [mine]).mode).toBe('music')
    expect(targetOf('cc_a', [mine], 'music').kind).toBe('knowledge')
  })
  it('chủ đề từng video là kiểu cảnh; đổi chữ trên khung và câu giải thích theo dạng', () => {
    const d = draft({ count: 2, takes: [{ pick: 'Trước và sau', text: '' }] })
    expect(topicChoices('beauty', 'music')).toContain('Trước và sau')
    expect(topicChoices('beauty')).not.toContain('Trước và sau')
    expect([0, 1].map((i) => draftTitle(d, 'beauty', i))).toEqual(['Trước và sau', REEL_TOPIC])
    // đang có giọng đọc đã chọn «Nguyên nhân» rồi chuyển sang chỉ nhạc: ô hiện «AI tự chọn» thì cũng không gửi «Nguyên nhân» đi; quay lại thì còn
    const was = draft({ mode: 'voice', count: 2, takes: [{ pick: 'Nguyên nhân', text: '' }, { pick: 'Từng bước làm', text: 'lau bếp' }] })
    expect(takeTopics(was, 'knowledge')).toEqual(['Nguyên nhân', 'Từng bước làm: lau bếp'])
    expect(takeTopics({ ...was, mode: 'music' }, 'beauty')).toEqual(['', 'Từng bước làm: lau bếp'])
    expect(draftTitle({ ...was, mode: 'music' }, 'beauty', 0)).toBe(REEL_TOPIC)
    // đổi giữa hai mẫu cùng có lời thì chủ đề vẫn giữ, dù danh sách kia không có
    expect([pickFor('Dấu hiệu nhận biết', 'beauty', 'voice'), pickFor('Từng bước làm', 'beauty', 'voice'), pickFor('Hậu trường', 'beauty', 'voice'), pickFor('Hậu trường', 'news', 'music')]).toEqual(['Dấu hiệu nhận biết', 'Từng bước làm', '', ''])
    expect(varietyText(d, 'beauty')).toBe('Mỗi video một bộ cảnh, một bài nhạc.')
    expect(sizeOf(draft({ text: 'dài 30 giây' }), 'beauty').sec).toBe(30)
  })
  it('dặn về giọng đọc mà đang để chỉ nhạc thì hỏi lại; «không cần giọng» thì thôi', () => {
    const to = targetOf('beauty', [], 'music')
    expect(wantsVoice(draft({ text: 'giọng nữ miền Nam đọc chậm' }), to)).toBe(true)
    expect(wantsVoice(draft({ text: 'không cần giọng đọc, nhạc nhẹ' }), to)).toBe(false)
    expect(wantsVoice(draft({ topic: 'cận cảnh tóc' }), to)).toBe(false)
  })
})

// ───────── cả lượt: hàng đợi thật ─────────

describe('dựng cả lượt chỉ có nhạc', () => {
  let bins: FfmpegBins
  let queue: JobQueue
  const src = join(dir, 'quay')
  const feat = { v: 1, durationSec: 100, bpm: 120, beats, barSec: 2, downbeats, loudness: Array.from({ length: 100 }, () => 0.6), energy: 0.6, brightness: 0.6, dynamics: 0.3, onsetRate: 2, naturalEnd: false } as never as MusicFeatures
  const songs = ['Một', 'Hai', 'Ba'].map((n): LibTrack => ({ path: join(dir, `${n}.mp3`), title: n, durationSec: 100, bpm: 120, mood: 'review', scores: {} as LibTrack['scores'], source: 'capcut', naturalEnd: false, energy: 0.6 }))
  const drafts: Project[] = []
  const covers: { title: string; plain?: boolean }[] = []
  let tts = 0
  let stickers = 0

  beforeAll(async () => {
    bins = await resolveFfmpeg()
    mkdirSync(src, { recursive: true })
    for (const c of SHOOT) writeFileSync(join(src, c.name), c.id)
    for (const s of songs) writeFileSync(s.path, 'x')
    const of = (path: string): ClipInfo => SHOOT.find((c) => path.endsWith(c.name))!
    queue = new JobQueue({
      dataDir: join(dir, 'jobs'),
      voiceDir: join(dir, 'voice'),
      bins,
      probe: async (path) => ({ path, kind: 'video', meta: { duration: of(path).durationSec * 1e6, width: 1080, height: 1920, fps: of(path).fps, hasAudio: true } }) as never,
      motion: async (path) => of(path).motion!,
      claude: async () => null,
      brain: async () => null,
      loudness: async () => -14,
      tts: async () => (tts++, { cfg: { type: 'none' }, client: null }) as never,
      music: { library: async () => songs, features: async () => feat },
      sfx: async (id) => join(dir, `${id}.wav`),
      style: async (id) => BUILTIN_STYLES.find((s) => s.id === id) ?? BUILTIN_STYLES[0],
      brand: async () => null,
      projectsDir: async () => join(dir, 'du-an'),
      outDir: async () => join(dir, 'ra'),
      stickers: async () => (stickers++, []),
      cover: async (i) => (covers.push({ title: i.title, ...(i.plain ? { plain: true } : {}) }), { path: join(dir, 'bia.jpg'), shot: { file: 'a', at: 1 } as never }),
      capcut: async (project) => (drafts.push(project), { name: project.name, folder: dir, notes: [] }),
      onEvent: () => undefined,
    })
    await queue.init()
  }, 60_000)
  beforeEach(() => {
    drafts.length = 0
    covers.length = 0
    tts = 0
    stickers = 0
  })
  const wait = async (id: string): Promise<JobState> => {
    for (;;) {
      const s = await queue.waitFor(id, 30)
      if (s.status !== 'queued' && s.status !== 'running') return s
    }
  }
  const command = (o: Partial<CommandDraft> = {}): TemplateJobInput => {
    const d: CommandDraft = { ...emptyCommand(), folders: [src], pick: 'beauty', mode: 'music', sec: 15, ...o }
    return { ...buildCommand(d, targetOf(d.pick, [], d.mode), { capcut: true }), seed: 3 }
  }

  it('hai video hai bộ cảnh, chỉ có nhạc và hình, ảnh bìa không chữ, không gọi giọng đọc', async () => {
    const s = await wait(queue.submit(command({ count: 2 })).id)
    expect(s.status, s.error ?? s.message).toBe('done')
    expect([tts, stickers]).toEqual([0, 0])
    expect(drafts).toHaveLength(2)
    for (const p of drafts) {
      expect(p.tracks.flatMap((t) => t.clips).filter((c) => c.type === 'text')).toEqual([])
      expect(clipsOf(p, 'voice')).toEqual([])
      expect(clipsOf(p, 'music').length).toBeGreaterThan(0)
      expect(projectDuration(p) / 1e6).toBeGreaterThan(9)
    }
    expect(covers.map((c) => c.plain)).toEqual([true, true])
    expect(s.variants.map((v) => v.music?.title)).toHaveLength(2)
    expect(new Set(s.variants.map((v) => v.music?.title)).size).toBe(2)
    // mở đầu khác clip, bảng cảnh ghi đúng giây đã cắt
    expect(s.variants[0].picks!.hook!.clipId).not.toBe(s.variants[1].picks!.hook!.clipId)
    expect(s.plan!.scripts).toHaveLength(2)
    for (const k of [0, 1]) {
      const main = clipsOf(drafts[k], 'main') as VideoClip[]
      expect(s.plan!.scripts![k].points.map((p) => p.at!.from)).toEqual(main.map((c) => expect.closeTo(c.sourceIn / 1e6, 1)))
    }
    expect(hookShot(s.plan, 0)?.path).toMatch(/quay/)
    // không lấy giây rung nào
    for (const v of s.plan!.scripts!) for (const p of v.points) expect(p.clipIds[0]).not.toBe(s.plan!.clips.find((c) => c.name.startsWith('rung-het'))?.id)
    expect(s.variants.flatMap((v) => v.warnings).join(' ')).not.toMatch(/chữ|giọng|phụ đề/)
  }, 120_000)

  it('xem trước ra đúng bộ cảnh sẽ dựng; bỏ clip nào thì clip đó không còn', async () => {
    const drop = [join(src, 'vuot-toc.MOV')]
    const cmd = command({ drop })
    const plan = await queue.preview(TemplateJobSchema.parse(cmd), { say: () => undefined, signal: new AbortController().signal })
    expect(plan.clips.some((c) => c.name === 'vuot-toc.MOV')).toBe(false)
    const s = await wait(queue.submit(cmd).id)
    expect(s.status, s.error ?? s.message).toBe('done')
    expect(s.plan!.script!.points.map((p) => p.clipIds[0])).toEqual(plan.script!.points.map((p) => p.clipIds[0]))
    expect(plan.warnings.join()).toMatch(/Chưa kết nối Claude/)
  }, 120_000)

  it('thư mục không có clip nào thì báo lỗi dễ hiểu chứ không dựng ra video trống', async () => {
    const empty = join(dir, 'rong')
    mkdirSync(empty, { recursive: true })
    const s = await wait(queue.submit(command({ folders: [empty] })).id)
    expect(s.status).toBe('error')
    expect(s.error).toBeTruthy()
  }, 60_000)
})
