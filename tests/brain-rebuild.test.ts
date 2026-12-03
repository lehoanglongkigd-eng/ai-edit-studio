/**
 * DỰNG LẠI: đổi lần quay (tất định), giữ phần người dùng đã làm (màu, clip tự thêm, chữ đã sửa),
 * đọc lại trạng thái bộ não đã lưu, "Sửa bằng lời" với Claude giả, dựng lại trọn vẹn (không cần ffmpeg thật).
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Project, TextClip } from '@shared/schema/project'
import { createTextClip, createTrack } from '@shared/timeline/factory'
import { projectGrade, setProjectGrade } from '@shared/timeline/ops'
import { setClaudeFactory } from '../src/main/brain/claude/client'
import { runDirectorAgent } from '../src/main/brain/agent/director-agent'
import { loadBrainState, mergeUserWork, rebuildFromEdl, reviseEdl, swapTakeInEdl, type BrainState } from '../src/main/brain/rebuild'
import { fakeClaude } from './helpers/fake-claude'
import { makeWorld, type World } from './helpers/brain-world'

const stateOf = (w: World): BrainState => ({ edl: w.draft, spec: w.spec, index: w.index, takes: w.takes })
const BINS = { ffmpeg: '/khong-co/ffmpeg', ffprobe: '/khong-co/ffprobe', major: 7, version: '7.0', probeVersion: '7.0' }
const texts = (p: Project): TextClip[] => p.tracks.flatMap((t) => t.clips).filter((c): c is TextClip => c.type === 'text')

const dirs: string[] = []
const tmp = async (): Promise<string> => {
  const d = await mkdtemp(join(tmpdir(), 'nsv-rebuild-'))
  dirs.push(d)
  return d
}
afterEach(async () => {
  setClaudeFactory(null)
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })))
})

describe('dựng lại', () => {
  it('đổi lần quay một câu: chỉ câu đó đổi, các câu khác giữ nguyên', async () => {
    const w = await makeWorld()
    const sc = w.draft.scenes.find((s) => s.sceneId === 's2')!
    const line = 's2.l1'
    const usedSeg = sc.aroll.find((a) => a.lineIds.includes(line))!
    const other = (w.takes.lines[line] ?? []).find((t) => !(t.mediaId === usedSeg.src.mediaId && t.in >= usedSeg.src.in - 0.35 && t.out <= usedSeg.src.out + 0.35))
    expect(other, 'cần một lần quay khác để đổi').toBeTruthy()
    const before = JSON.stringify(w.draft)
    const edl = swapTakeInEdl(stateOf(w), 's2', line, other!.takeId)
    expect(JSON.stringify(w.draft)).toBe(before) // không sửa bản gốc
    const seg = edl.scenes.find((s) => s.sceneId === 's2')!.aroll.find((a) => a.lineIds.includes(line))!
    expect(seg.src.mediaId).toBe(other!.mediaId)
    expect(seg.src.in).toBeLessThanOrEqual(other!.in + 0.01)
    expect(seg.why).toContain('bạn chọn')
    // câu còn lại vẫn có tiếng
    expect(edl.scenes.find((s) => s.sceneId === 's2')!.aroll.some((a) => a.lineIds.includes('s2.l2'))).toBe(true)
    // cảnh khác giữ nguyên
    expect(JSON.stringify(edl.scenes.find((s) => s.sceneId === 's1'))).toBe(JSON.stringify(w.draft.scenes.find((s) => s.sceneId === 's1')))
    // bản dựng mới vẫn sạch lỗi chặn
    expect(w.check(edl).filter((p) => p.severity === 'block')).toEqual([])
    expect(() => swapTakeInEdl(stateOf(w), 's2', line, 'khong-co')).toThrow(/Không có lần quay/)
  })

  it('giữ màu toàn bài, clip tự thêm và chữ AI đã sửa tay', async () => {
    const w = await makeWorld()
    const old = w.compile(w.draft).project
    setProjectGrade(old, { brightness: 0.12, contrast: 0, saturation: 0.2 })
    const mineTrack = createTrack('text', 'title', 'Chữ')
    const mine = createTextClip('Theo dõi kênh nhé', 1_000_000, { duration: 2_000_000 })
    mineTrack.clips.push(mine)
    old.tracks.push(mineTrack)
    const ai = texts(old).find((c) => c.ai?.generated && c.kind !== 'subtitle')!
    expect(ai).toBeTruthy()
    const fixedText = `${ai.text} `.replace(/\s+$/, '') + '!'
    ai.text = fixedText
    ai.style = { ...ai.style, fontSize: (ai.style.fontSize ?? 60) + 17 }
    ai.ai = { ...ai.ai!, userModified: true }

    const next = w.compile(w.draft).project
    const stats = mergeUserWork(old, next)
    expect(stats).toEqual({ kept: 1, restyled: 1 })
    expect(projectGrade(next)).toMatchObject({ brightness: 0.12, saturation: 0.2 })
    expect(next.id).toBe(old.id)
    const kept = texts(next).find((c) => c.id === mine.id)!
    expect(kept.text).toBe('Theo dõi kênh nhé')
    expect(next.tracks.find((t) => t.clips.includes(kept))!.name).toContain('(của bạn)')
    const restyled = texts(next).find((c) => c.text === fixedText)!
    expect(restyled.style.fontSize).toBe(ai.style.fontSize)
    expect(restyled.ai?.userModified).toBe(true)
    // lớp màu nằm dưới chữ, phủ hết timeline
    const gi = next.tracks.findIndex((t) => t.clips.some((c) => c.type === 'effect' && c.effect === 'grade'))
    const lastText = next.tracks.map((t) => t.type).lastIndexOf('text')
    expect(gi).toBeGreaterThanOrEqual(0)
    expect(gi).toBeLessThan(lastText)
  })

  it('đọc lại trạng thái bộ não đã lưu; báo rõ khi bản dựng cũ không có', async () => {
    const w = await makeWorld()
    const dir = await tmp()
    await expect(loadBrainState(dir)).rejects.toThrow(/0\.5 trở lên/)
    const old = w.compile(w.draft).project
    const r = await rebuildFromEdl(
      { projectDir: dir, old, state: stateOf(w), edl: w.draft, style: w.style, brand: null, runId: 'r2', summary: 'Dựng lại', costUsd: 0 },
      { bins: BINS, probe: async () => Promise.reject(new Error('không có ffprobe')), say: () => {}, warn: () => {} },
    )
    expect(r.project.id).toBe(old.id)
    expect(r.report.scenes.length).toBe(3)
    expect(r.project.generation?.brain?.edlFile).toBe('brain/edl.json')
    const st = await loadBrainState(dir)
    expect(st.edl.scenes.map((s) => s.sceneId)).toEqual(['s1', 's2', 's3'])
    expect(st.spec.hash).toBe(w.spec.hash)
    expect(Object.keys(st.takes.lines).length).toBeGreaterThan(0)
  })

  it('sửa bằng lời: Claude nhận EDL hiện tại + yêu cầu, chỉ đổi phần được yêu cầu', async () => {
    const w = await makeWorld()
    const { v: _v, by: _by, scriptHash: _s, indexHash: _i, aspect: _a, ...cur } = w.draft
    const changed = JSON.parse(JSON.stringify(cur)) as typeof cur
    changed.scenes[0].why = 'Claude: mở đầu nhanh hơn'
    const fake = fakeClaude([
      { content: [{ type: 'tool_use', name: 'get_current_edl', input: {} }] },
      { content: [{ type: 'tool_use', name: 'submit_edit', input: { edl: changed, summary: 'Đã làm cảnh 1 nhanh hơn.' } }] },
    ])
    setClaudeFactory(fake.factory)
    const said: string[] = []
    const r = await reviseEdl(stateOf(w), w.style, 'cảnh 1 nhanh hơn', {
      apiKey: 'sk-test',
      model: 'claude-opus-5-5',
      director: { shotModel: 'claude-haiku-5-5', effort: 'high', maxUsd: 3, maxIterations: 24, shotLog: false },
      agent: runDirectorAgent,
      say: (m) => void said.push(m),
    })
    expect(r.summary).toContain('cảnh 1')
    expect(r.edl.scenes[0].why).toBe('Claude: mở đầu nhanh hơn')
    expect(JSON.stringify(r.edl.scenes.slice(1))).toBe(JSON.stringify(w.draft.scenes.slice(1)))
    expect(r.costUsd).toBeGreaterThan(0)
    const b0 = fake.requests[0].body as Record<string, unknown>
    expect(JSON.stringify(b0.system)).toContain('REVISION MODE')
    const first = JSON.stringify((b0.messages as unknown[])[0])
    expect(first).toContain('USER REQUEST')
    expect(first).toContain('cảnh 1 nhanh hơn')
    // công cụ đọc EDL hiện tại trả về bản dựng đang có
    const msgs = fake.requests[1].body.messages as { content: unknown }[]
    expect(JSON.stringify(msgs[msgs.length - 1])).toContain('s1')
  })
})

describe('học từ bản sửa của bộ não', () => {
  it('đổi lần quay, phóng to chữ đồ hoạ → bài học cho lần dựng sau', async () => {
    const { edlLessonsFromEdit, lessonsPrompt } = await import('@shared/styles/lessons')
    const w = await makeWorld()
    const orig = w.compile(w.draft).project
    orig.generation = { ...orig.generation!, brain: { by: 'heuristic' } }
    const edited = JSON.parse(JSON.stringify(orig)) as Project
    const main = edited.tracks.find((t) => t.role === 'main')!.clips.find((c) => c.type === 'video')!
    if (main.type === 'video') main.sourceIn += 2_000_000
    const gfx = texts(edited).filter((c) => c.ai?.generated && c.kind !== 'subtitle')
    expect(gfx.length).toBeGreaterThanOrEqual(2)
    for (const c of gfx.slice(0, 2)) c.style = { ...c.style, fontSize: c.style.fontSize * 1.4 }
    const ex = edlLessonsFromEdit(orig, edited)
    expect(ex.some((e) => e.kind === 'visual' && e.user.startsWith('đổi sang'))).toBe(true)
    expect(ex.some((e) => e.kind === 'text' && e.user.includes('to hơn'))).toBe(true)
    // không phải bản của bộ não → không rút bài học kiểu này
    expect(edlLessonsFromEdit({ ...orig, generation: { ...orig.generation!, brain: undefined } }, edited)).toEqual([])
    // bài học vào prompt của agent
    const style = { ...w.style, examples: ex }
    expect(lessonsPrompt(style).join('\n')).toContain('đổi sang')
  })
})
