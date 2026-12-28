/**
 * HOÀN TẤT MỘT BẢN DỰNG từ EDL: SFX → trình dựng tất định → màu (tự cân / khớp clip mẫu) → QA → báo cáo → lưu
 * <dự án>/brain/*.json. Dùng chung cho lần dựng đầu, "Sửa bằng lời" và "Đổi lần quay".
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { isSoundFx, soundKey, type Edl } from '@shared/brain/edl'
import type { MediaIndex, TakeIndex } from '@shared/brain/media-index'
import type { BrainReport, QaProblem } from '@shared/brain/report'
import type { ScriptSpec } from '@shared/brain/script-spec'
import type { ProbeResult } from '@shared/ipc'
import type { BrandKit } from '@shared/library'
import type { Asset, Project } from '@shared/schema/project'
import type { EditingStyle } from '@shared/schema/style'
import { assetFromProbe } from '@shared/timeline/factory'
import { projectGrade, setProjectGrade } from '@shared/timeline/ops'
import type { FfmpegBins } from '../media/ffmpeg'
import { soundShape, type SoundShape } from '../media/sound-shape'
import { compileEdl, type CompileResult } from './compile/compile'
import { autoBalanceColors, matchReferenceColor } from './compile/grade'
import { applySample, type SampleMusicPick } from '../sample/apply'
import { mediaChecks } from './qa/media-checks'
import { blocking, qaCheck } from './qa/qa'
import { BRAIN_DIR, buildReport } from './report'

export interface FinishInput {
  edl: Edl
  spec: ScriptSpec
  index: MediaIndex
  takes: TakeIndex
  style: EditingStyle
  brand: BrandKit | null
  runId: string
  projectName: string
  projectDir: string
  referencePaths?: string[]
  summary: string
  model?: string
  costUsd: number
  startedAt: Date
  timings: Record<string, number>
  warnings: string[]
}

export interface FinishDeps {
  bins: FfmpegBins
  probe(path: string): Promise<ProbeResult>
  /** `pick` = bài thu thứ mấy của loại tiếng này, khi kho có nhiều bài */
  sfx?(id: string, pick?: number): Promise<string>
  /** «Edit theo mẫu»: nhạc theo mẫu */
  sampleMusic?: SampleMusicPick | null
  signal?: AbortSignal
  /** tiến độ (p < 0 = chỉ ghi log) */
  say(stage: 'assemble' | 'qa', p: number, m: string): void
  warn(m: string): void
}

export interface FinishResult {
  project: Project
  report: BrainReport
  compiled: CompileResult
  qa: QaProblem[]
}

export async function finishEdit(input: FinishInput, deps: FinishDeps): Promise<FinishResult> {
  const { edl, spec, index, takes, style } = input
  const check = (): void => {
    if (deps.signal?.aborted) throw new Error('Đã huỷ')
  }
  let mark = Date.now()
  const lap = (k: string): void => {
    input.timings[k] = Math.round((Date.now() - mark) / 100) / 10
    mark = Date.now()
  }

  // ── dựng ──
  check()
  const sfx = new Map<string, Asset>()
  const sfxShape = new Map<string, SoundShape>()
  const wanted = new Map(edl.scenes.flatMap((s) => s.fx.filter((f) => isSoundFx(f.kind)).map((f) => [soundKey(f), f] as const)))
  if (deps.sfx) {
    const files = new Map<string, string>()
    await Promise.all([...wanted].map(async ([key, f]) => deps.sfx!(f.kind, f.pick).then((p) => files.set(key, p)).catch(() => undefined)))
    // hai bài thu khác số có khi vẫn là một file (kho chỉ có chừng ấy) → một media thôi
    const assets = new Map<string, Asset>()
    await Promise.all(
      [...new Set(files.values())].map(async (p) => {
        try {
          const [pr, shape] = await Promise.all([deps.probe(p), soundShape(deps.bins, p)])
          const id = wanted.get([...files].find(([, x]) => x === p)![0])!.kind
          if (shape) sfxShape.set(p, shape)
          assets.set(p, assetFromProbe(pr.path, 'audio', { ...pr.meta, hasVideo: false }, { type: 'generated', provider: 'nsv-sfx', license: 'SFX dựng sẵn của CUKCUK', createdAt: input.startedAt.toISOString() }, { tags: ['sfx'], name: `SFX · ${id}` }))
        } catch {
          // không có SFX vẫn dựng được
        }
      }),
    )
    for (const key of wanted.keys()) {
      const a = assets.get(files.get(key) ?? '')
      if (a) sfx.set(key, a)
    }
  }
  const compiled = compileEdl({ edl, spec, index, style, brand: input.brand, runId: input.runId, projectName: input.projectName, sfx, sfxShape, startedAt: input.startedAt.toISOString() })
  const project = compiled.project
  for (const a of new Set(sfx.values())) if (project.tracks.some((t) => t.clips.some((c) => c.type === 'audio' && c.assetId === a.id))) project.assets.push(a)
  deps.say('assemble', 0.6, `Đã xếp xong cảnh, dài ${Math.round(Math.max(0, ...compiled.scenes.map((s) => s.end)) / 1e6)} giây`)

  // ── màu: tự cân từng clip → khớp clip mẫu ──
  if (edl.grade?.autoBalance) {
    try {
      const per = await autoBalanceColors(project, deps.bins, deps.signal)
      for (const t of project.tracks) for (const c of t.clips) if ((c.type === 'video' || c.type === 'image') && per[c.id]) c.color = { ...(c.color ?? {}), ...per[c.id] }
      deps.say('assemble', 0.8, `Tự cân màu ${Object.keys(per).length} clip`)
    } catch (e) {
      if (deps.signal?.aborted) throw e
      deps.warn(`Không tự cân màu được: ${(e as Error).message.split('\n')[0]}`)
    }
  }
  let matchedRef = false
  if (edl.grade?.matchRef) {
    const ref = (input.referencePaths ?? [])[0] ?? index.media.find((m) => m.role === 'reference' && m.kind === 'video')?.path
    if (ref) {
      try {
        const m = await matchReferenceColor(project, ref, deps.bins, deps.signal)
        const cur = projectGrade(project)
        setProjectGrade(project, cur ? { ...cur, ...m, look: cur.look, lookAmount: cur.lookAmount } : m)
        matchedRef = true
        deps.say('assemble', 0.9, `Khớp màu theo clip mẫu ${basename(ref)}`)
      } catch (e) {
        if (deps.signal?.aborted) throw e
        deps.warn(`Không khớp màu clip mẫu được: ${(e as Error).message.split('\n')[0]}`)
      }
    }
  }
  // «Edit theo mẫu»: hiệu ứng chữ + thời lượng như mẫu, khớp màu theo tông mẫu (nếu chưa khớp theo clip mẫu thật)
  if (style.sample) {
    const r = await applySample(project, style, { bins: deps.bins, signal: deps.signal, color: !matchedRef, probe: deps.probe, sfx: deps.sfx, music: deps.sampleMusic, runId: input.runId })
    if (r.notes.length) deps.say('assemble', 0.95, `Theo mẫu «${style.name}»: ${r.notes.join(', ')}`)
    r.warnings.forEach((w) => deps.warn(w))
  }
  lap('assemble')

  // ── kiểm tra ──
  check()
  deps.say('qa', 0, 'Kiểm tra bản dựng…')
  const qa = [...qaCheck({ edl, spec, index, takes, compiled }), ...(await mediaChecks(project, deps.bins, (p) => p, deps.signal).catch(() => []))]
  const blocks = blocking(qa)
  if (blocks.length) deps.warn(`Bản dựng còn ${blocks.length} lỗi cần xem: ${blocks.slice(0, 3).map((b) => b.message).join('; ')}`)
  lap('qa')

  // ── báo cáo & lưu ──
  const report = buildReport({ edl, spec, index, takes, compiled, qa, summary: input.summary, model: input.model, costUsd: input.costUsd, startedAt: input.startedAt, timings: input.timings, warnings: input.warnings, ignored: index.ignored })
  const dir = join(input.projectDir, BRAIN_DIR)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'edl.json'), JSON.stringify(edl, null, 2))
  await writeFile(join(dir, 'media-index.json'), JSON.stringify(index))
  await writeFile(join(dir, 'takes.json'), JSON.stringify(takes))
  await writeFile(join(dir, 'spec.json'), JSON.stringify(spec, null, 2))
  await writeFile(join(dir, 'report.json'), JSON.stringify(report, null, 2))
  return { project, report, compiled, qa }
}
