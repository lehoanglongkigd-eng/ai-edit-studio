/**
 * DỰNG LẠI từ bản dựng đã lưu (<dự án>/brain/*.json):
 *  - "Đổi lần quay" (tất định, không gọi model): thay lần quay của một câu → dựng lại.
 *  - "Sửa bằng lời" (Claude): agent sửa EDL hiện tại theo yêu cầu → dựng lại.
 * Giữ phần người dùng tự làm: màu toàn bài đã chỉnh, clip người dùng tự thêm (không phải AI tạo), cài đặt dự án.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { EdlSchema, type Edl } from '@shared/brain/edl'
import type { MediaIndex, TakeCandidate, TakeIndex } from '@shared/brain/media-index'
import type { BrainReport } from '@shared/brain/report'
import { deliveryOf, type ScriptSpec } from '@shared/brain/script-spec'
import type { BrandKit } from '@shared/library'
import type { Clip, Project, TextClip, Track } from '@shared/schema/project'
import type { EditingStyle } from '@shared/schema/style'
import { ensureGradeSpan, insertTrack, isGradeClip, projectGrade, setProjectGrade } from '@shared/timeline/ops'
import { UsageMeter, setActiveMeter } from './claude/client'
import { applyStyle } from '../capcut/style'
import { finishEdit, type FinishDeps } from './finish'
import { speechFromTakes } from './heuristic/offline-brain'
import { foldVi } from './script/numbers-vi'
import { compileEdl } from './compile/compile'
import { qaCheck } from './qa/qa'
import { BRAIN_DIR } from './report'
import type { AgentContext, AgentRunner, DirectorConfig } from './pipeline'

export interface BrainState {
  edl: Edl
  spec: ScriptSpec
  index: MediaIndex
  takes: TakeIndex
}

export async function loadBrainState(projectDir: string): Promise<BrainState> {
  const dir = join(projectDir, BRAIN_DIR)
  const read = async <T>(f: string): Promise<T> => {
    try {
      return JSON.parse(await readFile(join(dir, f), 'utf8')) as T
    } catch {
      throw new Error(`Bản dựng này không có dữ liệu bộ não (${BRAIN_DIR}/${f}) — chỉ bản dựng tự động 0.5 trở lên mới sửa bằng lời/đổi lần quay được.`)
    }
  }
  const [edl, spec, index, takes] = await Promise.all([read<unknown>('edl.json'), read<ScriptSpec>('spec.json'), read<MediaIndex>('media-index.json'), read<TakeIndex>('takes.json')])
  return { edl: EdlSchema.parse(edl), spec, index, takes }
}

/** Đổi lần quay của một câu: dựng lại A-roll của cảnh từ lần quay từng câu (câu khác giữ nguyên) */
export function swapTakeInEdl(state: BrainState, sceneId: string, lineId: string, takeId: string): Edl {
  const sc = state.spec.scenes.find((s) => s.id === sceneId)
  if (!sc) throw new Error(`Không có cảnh ${sceneId}`)
  const take = (state.takes.lines[lineId] ?? []).find((t) => t.takeId === takeId)
  if (!take) throw new Error(`Không có lần quay ${takeId} của câu ${lineId}`)
  const edl = JSON.parse(JSON.stringify(state.edl)) as Edl
  const es = edl.scenes.find((s) => s.sceneId === sceneId)
  if (!es) throw new Error(`Bản dựng không có cảnh ${sceneId}`)
  // lần quay hiện tại của từng câu = ứng viên nằm trong đoạn A-roll đang dùng
  const picks = new Map<string, TakeCandidate>()
  for (const l of sc.lines) {
    if (l.id === lineId) {
      picks.set(l.id, take)
      continue
    }
    const a = es.aroll.find((x) => x.lineIds.includes(l.id))
    const v = a ? undefined : (es.vo ?? []).find((x) => x.lineIds.includes(l.id))
    const item = a ?? v
    if (!item) continue
    const cur = (state.takes.lines[l.id] ?? []).find((t) => t.mediaId === item.src.mediaId && t.in >= item.src.in - 0.35 && t.out <= item.src.out + 0.35)
    if (cur) picks.set(l.id, v && !cur.kind ? { ...cur, kind: deliveryOf(l) === 'vo' ? 'host' : 'voice' } : cur)
    // không tách được câu khỏi đoạn: giữ nguyên đoạn, trừ khi đoạn đó cũng chứa câu vừa đổi (tránh nghe câu đó hai lần)
    else if (!item.lineIds.includes(lineId))
      picks.set(l.id, { takeId: `${item.src.mediaId}@keep`, mediaId: item.src.mediaId, kind: v ? 'voice' : 'host', in: item.src.in, out: item.src.out, lineIds: [l.id], heard: '', coverage: 1, fluency: 1, complete: true, flags: [], attempt: 1, attempts: 1, score: 1 })
  }
  const media = new Map(state.index.media.map((m) => [m.id, m]))
  const mark = <T extends { lineIds: string[]; why?: string }>(x: T): T => ({ ...x, why: x.lineIds.includes(lineId) ? `${x.why ?? ''} · bạn chọn lần quay này`.trim() : x.why })
  // A-roll = video; câu đọc thuyết minh / file voice → voice-over (vo) + B-roll phủ (trình dựng tự lấp)
  const forHost = new Map([...picks].map(([id, c]) => [id, media.get(c.mediaId)?.kind === 'audio' ? { ...c, kind: 'voice' as const } : c]))
  const sp = speechFromTakes(sceneId, sc.lines, forHost, media)
  es.aroll = sp.aroll.map(mark)
  es.vo = sp.vo.map(mark)
  const hostByVoice = sc.lines.some((l) => deliveryOf(l) === 'host' && picks.has(l.id) && !es.aroll.some((x) => x.lineIds.includes(l.id)))
  es.status = sc.lines.length && (es.aroll.length || es.vo.length) ? (sc.lines.every((l) => picks.has(l.id)) && !hostByVoice ? 'ok' : 'partial') : es.status
  if (es.status !== 'not_shot') delete es.fillSec
  return edl
}

const isUserClip = (c: Clip): boolean => !c.ai?.generated && !isGradeClip(c)

/** độ giống hai chuỗi (Dice trên cặp ký tự, bỏ dấu) — nhận ra chữ AI mà người dùng chỉ sửa lỗi chính tả */
function textSim(a: string, b: string): number {
  const fa = foldVi(a).replace(/\s+/g, ' ').trim()
  const fb = foldVi(b).replace(/\s+/g, ' ').trim()
  if (fa === fb) return 1
  const grams = (s: string): Map<string, number> => {
    const m = new Map<string, number>()
    for (let i = 0; i < s.length - 1; i++) m.set(s.slice(i, i + 2), (m.get(s.slice(i, i + 2)) ?? 0) + 1)
    return m
  }
  const ga = grams(fa)
  const gb = grams(fb)
  let hit = 0
  for (const [k, n] of ga) hit += Math.min(n, gb.get(k) ?? 0)
  const tot = Math.max(1, fa.length - 1 + fb.length - 1)
  return (2 * hit) / tot
}

export interface MergeStats {
  /** clip người dùng tự thêm được giữ */
  kept: number
  /** chữ AI người dùng đã chỉnh tay → áp lại kiểu/vị trí/nội dung lên chữ tương ứng ở bản mới */
  restyled: number
}

/**
 * Giữ phần người dùng đã làm trên bản cũ:
 *  - màu toàn bài;
 *  - clip tự thêm (không phải AI tạo) → track cùng loại tên "… (của bạn)", đúng tầng;
 *  - chữ AI đã chỉnh tay (kiểu, vị trí, hiệu ứng, sửa chính tả) → áp lên chữ cùng loại, cùng nội dung ở bản mới;
 *  - cài đặt dự án (thương hiệu, fps, xuất…), trừ khung hình.
 */
export function mergeUserWork(oldP: Project, next: Project): MergeStats {
  const stats: MergeStats = { kept: 0, restyled: 0 }
  const grade = projectGrade(oldP)
  if (grade) setProjectGrade(next, grade)
  next.id = oldP.id
  next.name = oldP.name
  next.settings = { ...next.settings, ...oldP.settings, width: next.settings.width, height: next.settings.height, aspectRatio: next.settings.aspectRatio }
  const keepAssets = new Set<string>()
  for (const t of oldP.tracks) {
    const mine = t.clips.filter(isUserClip)
    if (!mine.length) continue
    const name = `${t.name || 'Track'} (của bạn)`
    const dst = next.tracks.find((x) => x.type === t.type && x.name === name) ?? insertTrack(next, { ...t, id: `${t.id}-user`, name, role: t.role === 'main' ? 'overlay' : t.role, clips: [] } as Track)
    for (const c of mine) {
      dst.clips.push(c)
      stats.kept++
      if ('assetId' in c && c.assetId) keepAssets.add(c.assetId)
    }
    dst.clips.sort((a, b) => a.start - b.start)
  }
  for (const a of oldP.assets) if (keepAssets.has(a.id) && !next.assets.some((x) => x.id === a.id)) next.assets.push(a)

  const texts = (p: Project): TextClip[] => p.tracks.flatMap((t) => t.clips).filter((c): c is TextClip => c.type === 'text' && Boolean(c.ai?.generated))
  const fresh = texts(next)
  const used = new Set<string>()
  for (const o of texts(oldP).filter((c) => c.ai?.userModified)) {
    let best: TextClip | null = null
    let bestSim = 0.75
    for (const n of fresh) {
      if (used.has(n.id) || n.kind !== o.kind) continue
      const sim = textSim(n.text, o.text)
      if (sim > bestSim || (sim === bestSim && best && Math.abs(n.start - o.start) < Math.abs(best.start - o.start))) {
        best = n
        bestSim = sim
      }
    }
    if (!best) continue
    used.add(best.id)
    best.text = o.text
    best.style = o.style
    best.transform = o.transform
    best.formatOverrides = o.formatOverrides
    best.animationIn = o.animationIn
    best.animationOut = o.animationOut
    if (o.keyframes) best.keyframes = o.keyframes
    best.ai = { ...best.ai!, userModified: true }
    stats.restyled++
  }
  ensureGradeSpan(next)
  return stats
}

export interface RebuildInput {
  projectDir: string
  old: Project
  state: BrainState
  edl: Edl
  style: EditingStyle
  brand: BrandKit | null
  runId: string
  summary: string
  model?: string
  costUsd: number
  referencePaths?: string[]
}

export async function rebuildFromEdl(input: RebuildInput, deps: FinishDeps): Promise<{ project: Project; report: BrainReport; warnings: string[]; merged: MergeStats }> {
  const warnings: string[] = []
  const startedAt = new Date()
  const { project, report } = await finishEdit(
    { edl: input.edl, ...pick(input.state), style: input.style, brand: input.brand, runId: input.runId, projectName: input.old.name, projectDir: input.projectDir, referencePaths: input.referencePaths, summary: input.summary, model: input.model, costUsd: input.costUsd, startedAt, timings: {}, warnings },
    { ...deps, warn: (m) => (warnings.push(m), deps.warn(m)) },
  )
  // giữ «mẫu của tôi» khi dựng lại. (0.13) bản đang giữ chữ của app (tít trong hộp) thì không khoác lại kiểu chữ của mẫu
  if (input.old.capcut) Object.assign(project, applyStyle(project, input.old.capcut.style, { titles: input.edl.template?.id !== 'news', text: input.old.capcut.families.length > 0 }))
  const merged = mergeUserWork(input.old, project)
  project.generation = {
    ...(input.old.generation ?? project.generation!),
    runId: input.runId,
    warnings,
    brain: { by: input.edl.by, costUsd: Math.round(((input.old.generation?.brain?.costUsd ?? 0) + input.costUsd) * 10000) / 10000, edlFile: `${BRAIN_DIR}/edl.json`, reportFile: `${BRAIN_DIR}/report.json` },
  }
  if (input.old.source) project.source = input.old.source
  return { project, report, warnings, merged }
}

const pick = (s: BrainState): { spec: ScriptSpec; index: MediaIndex; takes: TakeIndex } => ({ spec: s.spec, index: s.index, takes: s.takes })

export interface ReviseDeps {
  apiKey: string
  model: string
  director: DirectorConfig
  agent: AgentRunner
  frames?: AgentContext['frames']
  signal?: AbortSignal
  say(m: string): void
}

/** "Sửa bằng lời": Claude sửa EDL hiện tại theo yêu cầu → EDL mới + tóm tắt + chi phí */
export async function reviseEdl(state: BrainState, style: EditingStyle, instruction: string, deps: ReviseDeps): Promise<{ edl: Edl; summary: string; model: string; costUsd: number }> {
  const meter = new UsageMeter()
  setActiveMeter(meter)
  try {
    const compile = (e: Edl) => compileEdl({ edl: e, spec: state.spec, index: state.index, style, runId: 'revise-check', projectName: 'check' })
    const r = await deps.agent({
      spec: state.spec,
      index: state.index,
      takes: state.takes,
      style,
      aspect: state.edl.aspect,
      draft: state.edl,
      check: (e) => qaCheck({ edl: e, spec: state.spec, index: state.index, takes: state.takes, compiled: compile(e) }),
      apiKey: deps.apiKey,
      model: deps.model,
      config: { ...deps.director, maxIterations: Math.min(deps.director.maxIterations, 12) },
      meter,
      signal: deps.signal,
      say: deps.say,
      frames: deps.frames,
      revise: { instruction },
    })
    return { edl: EdlSchema.parse(r.edl), summary: r.summary, model: r.model, costUsd: Math.round(meter.usd * 10000) / 10000 }
  } finally {
    setActiveMeter(null)
  }
}
