/**
 * KÊNH IPC CỦA BỘ NÃO DỰNG (0.5): dựng theo thư mục dự án / A-roll, thẻ "AI hiểu được", dự án chuẩn & kịch bản mẫu,
 * báo cáo, "Sửa bằng lời", "Đổi lần quay", tự cân màu & khớp màu clip mẫu.
 * Các dịch vụ dùng chung của ipc.ts (ffmpeg, cache, Mắt Thần, quyền đọc file) được tiêm vào qua BrainIpcHelpers.
 */
import type { SampleMusicPick } from '../sample/apply'
import { uprightNote, uprightProject, type UprightLook } from '../media/upright'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { dialog, ipcMain, BrowserWindow, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { newId } from '@shared/ids'
import { localStamp } from '@shared/time'
import type { BrainReport } from '@shared/brain/report'
import {
  IPC,
  type AutoEditRequest,
  type AutoEditResult,
  type BrainReviseRequest,
  type BrainSwapRequest,
  type DirectorStage,
  type GradeAutoResult,
  type ProgressEvent,
  type ProjectScanResult,
  type ProjectSpeechPlan,
  type QuickScriptInfo,
  type VoiceSourceInfo,
} from '@shared/ipc'
import { allLines, deliveryOf, type ScriptSpec } from '@shared/brain/script-spec'
import { voiceKey } from '@shared/brain/voice-ai'
import type { BrandKit } from '@shared/library'
import type { AssetEye, ColorAdjust, Project } from '@shared/schema/project'
import { DEFAULT_DIRECTOR } from '@shared/schema/settings'
import type { EditingStyle } from '@shared/schema/style'
import { estimateSpeechSec } from '../ai/align'
import { buildProviders, buildTts, localWhisper } from '../ai/providers/registry'
import { listLibrary } from '../library'
import { analyzeVideo, type VideoAnalysis } from '../media/analyze'
import type { FfmpegBins } from '../media/ffmpeg'
import { probeMedia, scanMediaFolderDetailed } from '../media/probe'
import { inspectVoiceSource } from '../media/voice-prep'
import { allowPath } from '../protocol'
import { ensureSfx } from '../sfx'
import { addRecent, getSecret, listStyles, loadSettings, paths, secretSnapshot } from '../store'
import { runDirectorAgent } from './agent/director-agent'
import { autoBalanceColors, matchReferenceColor } from './compile/grade'
import type { FinishDeps } from './finish'
import { buildMediaIndex, roleCounts } from './index/build-index'
import type { CacheFn } from './index/shot-log'
import { findScriptFiles, framesFor, loadScriptCandidates, runBrainEdit, type BrainDeps, type DirectorConfig } from './pipeline'
import { loadBrainState, rebuildFromEdl, reviseEdl, swapTakeInEdl, type BrainState } from './rebuild'
import { BRAIN_DIR } from './report'
import { STANDARD_DIRS, createStandardProject } from './workflow/standard-project'
import { writeScriptTemplate } from './workflow/template-xlsx'
import { readVoiceManifest } from './voice/generate'
import { registerVoiceIpc } from './voice/ipc-voice'
import { registerScriptIpc } from './script/ipc-script'
import { voiceAiDir, voiceAiFiles } from './voice/tts-stage'

export interface BrainIpcHelpers {
  bins(): Promise<FfmpegBins>
  cached: CacheFn
  eyeLooker(b: FfmpegBins): (path: string, kind: 'video' | 'image', durationSec?: number) => Promise<AssetEye>
  allowProjectAssets(p: Project, file: string | null): void
  runs: Map<string, AbortController>
  /** (0.9) kiểm tra clip quay nghiêng (null = máy không có Mắt Thần) */
  upright?: UprightLook
}

type Settings = Awaited<ReturnType<typeof loadSettings>>

/** Dựng bằng bộ não mới khi: chọn thư mục dự án, hoặc A-roll có file host (lần quay). TTS/voice/montage giữ đường cũ. */
export function shouldUseBrain(req: AutoEditRequest): boolean {
  return req.mode !== 'montage' && (Boolean(req.projectFolder) || (Boolean(req.aroll) && req.voicePaths.length > 0))
}

const safeName = (s: string): string => s.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Du-an'

const directorConfig = (s: Settings): DirectorConfig => ({ ...DEFAULT_DIRECTOR, ...(s.director ?? {}) })

/** model đạo diễn: model Claude người dùng đã chọn, mặc định Opus 5.5 */
const claudeModel = (s: Settings): string => (s.providers.llm.type === 'anthropic' && s.providers.llm.model ? s.providers.llm.model : 'claude-opus-5-5')

async function claudeKey(s: Settings): Promise<string | null> {
  if (s.providers.llm.type !== 'anthropic') return null
  return (await getSecret('anthropic')) || null
}

function sender(wc: WebContents, runId: string): (stage: DirectorStage, progress: number, message: string, level?: ProgressEvent['level']) => void {
  return (stage, progress, message, level = 'info') => {
    if (!wc.isDestroyed()) wc.send(IPC.aiProgress, { runId, stage, progress, message, level } satisfies ProgressEvent)
  }
}

/** thư mục dự án chuẩn NSV = có ít nhất 3 thư mục con chuẩn */
function isStandardRoot(root: string): boolean {
  return STANDARD_DIRS.filter((d) => d.role !== 'app' && existsSync(join(root, d.dir))).length >= 3
}

async function brainDeps(h: BrainIpcHelpers, b: FfmpegBins, settings: Settings, style: EditingStyle, signal: AbortSignal, say: ReturnType<typeof sender>, req?: AutoEditRequest): Promise<BrainDeps> {
  const asr = settings.providers.asr
  const whisper = asr.type === 'whisper-cpp' && asr.binaryPath && asr.modelPath ? { binaryPath: asr.binaryPath, modelPath: asr.modelPath, language: asr.language || 'vi' } : null
  const secrets = await secretSnapshot()
  // nguồn footage (Replicate, ComfyUI, stock…) để lấp cảnh thiếu hình; ASR của bộ này chỉ dùng khi chưa có whisper
  const providers = await buildProviders(settings, secrets, b, style.footage.sourcePriority)
  // giọng AI: chọn tại chỗ trong hộp Dựng, không thì theo Cài đặt AI
  const ttsCfg = req?.tts ?? settings.providers.tts
  const tts = req?.missingVoice === 'silent' ? null : await buildTts(ttsCfg, secrets, b, { asr: localWhisper(settings, b) }).catch(() => null)
  return {
    bins: b,
    cache: h.cached,
    tmpDir: join(paths.cache, 'tmp'),
    probe: (p) => probeMedia(b, p),
    analyze: (p) => h.cached<VideoAnalysis>('analysis', p, 'v1', () => analyzeVideo(b, p)),
    eye: h.eyeLooker(b),
    speechRatio: (p) => h.cached<VoiceSourceInfo>('voiceinfo', p, 'v1', () => inspectVoiceSource(b, p)).then((r) => r.speechRatio),
    whisper,
    asr: whisper ? null : providers.asr,
    tts,
    footage: req?.generateFootage === false ? [] : providers.footage,
    ttsCfg,
    apiKey: await claudeKey(settings),
    claudeModel: claudeModel(settings),
    director: directorConfig(settings),
    agent: runDirectorAgent,
    sfx: (id) => ensureSfx(b, id),
    onProgress: say,
    signal,
  }
}

async function saveBuild(h: BrainIpcHelpers, project: Project, file: string, original: boolean): Promise<string[]> {
  // clip quay nghiêng (máy ghi sai hướng) → xoay thẳng trên timeline trước khi ghi
  const straight = h.upright ? await uprightProject(project, h.upright, dirname(file)).catch(() => [] as string[]) : []
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify(project, null, 2))
  // bản AI gốc — để so với bản người dùng sửa và học kiểu edit
  if (original) await writeFile(join(dirname(file), 'project.ai-original.json'), JSON.stringify(project))
  await addRecent({ name: project.name, file, updatedAt: project.updatedAt })
  h.allowProjectAssets(project, file)
  return straight
}

/** autoEdit → bộ não mới (gọi từ handler autoEdit của ipc.ts) */
export async function brainAutoEdit(
  h: BrainIpcHelpers,
  e: IpcMainInvokeEvent,
  req: AutoEditRequest,
  ctx: { style: EditingStyle; brand: BrandKit | null; runId: string; signal: AbortSignal; settings: Settings; sampleMusic?: SampleMusicPick | null },
): Promise<AutoEditResult> {
  const b = await h.bins()
  const say = sender(e.sender, ctx.runId)
  const stamp = localStamp(new Date())
  let projectDir = req.projectDir ? resolve(req.projectDir) : join(paths.projectsDir(ctx.settings), `${safeName(req.projectName)}-${stamp}`)
  // dự án chuẩn NSV: bản dựng nằm trong <dự án>/_NSV (nếu ghi được), mọi thứ của một video ở một chỗ
  if (!req.projectDir && req.projectFolder && isStandardRoot(req.projectFolder)) {
    const inside = join(resolve(req.projectFolder), '_NSV', `${safeName(req.projectName)}-${stamp}`)
    if (await mkdir(inside, { recursive: true }).then(() => true, () => false)) projectDir = inside
  }
  if (req.projectFolder) allowPath(resolve(req.projectFolder))
  allowPath(projectDir)
  // A-roll (form cũ): "Dùng Claude" quyết định bộ não; thư mục dự án: mặc định dùng Claude nếu đã kết nối
  const offlineBrain = req.offlineBrain ?? (req.projectFolder ? false : !(req.useLlm || req.direct))
  const deps = await brainDeps(h, b, ctx.settings, ctx.style, ctx.signal, say, req)
  if (ctx.sampleMusic !== undefined) deps.sampleMusic = ctx.sampleMusic
  const r = await runBrainEdit({ req: { ...req, offlineBrain }, style: ctx.style, brand: ctx.brand, projectDir, runId: ctx.runId }, deps)
  const file = join(projectDir, 'project.json')
  const straight = await saveBuild(h, r.project, file, true)
  if (straight.length) r.warnings.push(uprightNote(straight))
  return { runId: ctx.runId, project: r.project, file, warnings: r.warnings, report: r.report }
}

/** cất bản dựng hiện tại vào brain/history trước khi dựng lại (để quay lại được) */
async function snapshot(projectDir: string, project: Project): Promise<void> {
  const dir = join(projectDir, BRAIN_DIR, 'history')
  await mkdir(dir, { recursive: true })
  const stamp = localStamp(new Date())
  await writeFile(join(dir, `${stamp}-project.json`), JSON.stringify(project))
  const edl = join(projectDir, BRAIN_DIR, 'edl.json')
  if (existsSync(edl)) await copyFile(edl, join(dir, `${stamp}-edl.json`))
}

async function styleAndBrand(project: Project): Promise<{ style: EditingStyle; brand: BrandKit | null }> {
  const styles = await listStyles()
  const style = styles.find((s) => s.id === project.generation?.styleId) ?? styles[0]
  if (!style) throw new Error('Chưa có kiểu edit nào')
  const brandId = project.settings.brandId
  const brand = brandId ? ((await listLibrary('brands')) as BrandKit[]).find((x) => x.id === brandId) ?? null : null
  return { style, brand }
}

function finishDeps(b: FfmpegBins, say: ReturnType<typeof sender>, signal?: AbortSignal): FinishDeps {
  return {
    bins: b,
    probe: (p) => probeMedia(b, p),
    sfx: (id) => ensureSfx(b, id),
    signal,
    say: (st, p, m) => say(st, p, m),
    warn: (m) => say('qa', -1, m, 'warn'),
  }
}

async function rebuild(
  h: BrainIpcHelpers,
  e: IpcMainInvokeEvent,
  o: { runId: string; projectFile: string; project: Project; state: BrainState; edl: BrainState['edl']; summary: string; model?: string; costUsd: number; signal?: AbortSignal },
): Promise<AutoEditResult> {
  const b = await h.bins()
  const say = sender(e.sender, o.runId)
  const projectDir = dirname(o.projectFile)
  const { style, brand } = await styleAndBrand(o.project)
  await snapshot(projectDir, o.project)
  const r = await rebuildFromEdl(
    { projectDir, old: o.project, state: o.state, edl: o.edl, style, brand, runId: o.runId, summary: o.summary, model: o.model, costUsd: o.costUsd },
    finishDeps(b, say, o.signal),
  )
  const kept = [r.merged.kept ? `giữ ${r.merged.kept} clip bạn tự thêm` : '', r.merged.restyled ? `giữ ${r.merged.restyled} chữ bạn đã sửa` : ''].filter(Boolean)
  if (kept.length) r.warnings.unshift(`Đã ${kept.join(', ')}.`)
  await saveBuild(h, r.project, o.projectFile, false)
  say('done', 1, `Xong · ${o.summary}${o.costUsd > 0 ? ` · chi phí Claude ~$${o.costUsd.toFixed(2)}` : ''}`)
  return { runId: o.runId, project: r.project, file: o.projectFile, warnings: r.warnings, report: r.report }
}

const win = (e: IpcMainInvokeEvent): BrowserWindow | undefined => BrowserWindow.fromWebContents(e.sender) ?? undefined

/** ước tính chi phí Claude cho một lần dựng (USD, làm tròn 0,05) */
export function estimateCostUsd(o: { videos: number; scenes: number; shotLog: boolean; maxUsd: number }): number {
  const shot = o.shotLog ? o.videos * 0.004 : 0
  const agent = 0.35 + o.scenes * 0.06
  return Math.min(o.maxUsd, Math.round((shot + agent) * 20) / 20)
}

/** Nguồn tiếng dự kiến: số câu host / voice / chung, file voice thu sẵn, câu đã có voice AI */
async function speechPlan(spec: ScriptSpec, voiceFiles: number, aiDir: string): Promise<ProjectSpeechPlan> {
  const lines = allLines(spec)
  const m = await readVoiceManifest(aiDir)
  const keys = new Set(m.items.map((it) => it.key))
  const n = (d: string): number => lines.filter((l) => deliveryOf(l) === d).length
  return { host: n('host'), vo: n('vo'), auto: n('auto'), voiceFiles, aiReady: lines.filter((l) => keys.has(voiceKey(l.text))).length, aiTts: m.tts ?? null, aiDir }
}

export function registerBrainIpc(h: BrainIpcHelpers): void {
  registerVoiceIpc(h)
  registerScriptIpc(h.runs)
  // ── thẻ "AI hiểu được" ──
  ipcMain.handle(IPC.projectScan, async (e, folder: string, scriptPath?: string, scriptVariant?: number): Promise<ProjectScanResult> => {
    const root = resolve(folder)
    allowPath(root)
    const settings = await loadSettings()
    const b = await h.bins()
    const say = sender(e.sender, 'scan')
    const warnings: string[] = []
    const scan0 = await scanMediaFolderDetailed(root)
    // voice AI app đã tạo (03_Voice/AI) không phải source — đếm riêng
    const aiDir = voiceAiDir(root)
    const aiFiles = await voiceAiFiles(aiDir)
    const scan = { ...scan0, files: scan0.files.filter((p) => !aiFiles.has(resolve(p))) }
    const candidates = await findScriptFiles(root)
    const paths0 = scriptPath ? [resolve(scriptPath), ...candidates.filter((p) => p !== resolve(scriptPath))] : candidates
    const cands = paths0.length ? await loadScriptCandidates(paths0.slice(0, 1), undefined, (m) => warnings.push(m)) : []
    const best =
      (scriptVariant != null ? cands.find((c) => c.variant === scriptVariant) : undefined) ??
      [...cands].sort((a, b2) => b2.spec.scenes.reduce((n, s) => n + s.lines.length, 0) - a.spec.scenes.reduce((n, s) => n + s.lines.length, 0))[0]
    const knownCodes = [...new Set(cands.flatMap((c) => c.spec.scenes.flatMap((s) => [...s.productCodes, ...s.lines.flatMap((l) => l.codes)])))]
    const index = await buildMediaIndex(
      { root, files: scan.files, ignored: scan.ignored, knownCodes, quick: true },
      {
        probe: (p) => probeMedia(b, p),
        speechRatio: (p) => h.cached<VoiceSourceInfo>('voiceinfo', p, 'v1', () => inspectVoiceSource(b, p)).then((r) => r.speechRatio),
        onProgress: (p, m) => say('ingest', p, m),
      },
    )
    const counts = roleCounts(index)
    const speech = best ? await speechPlan(best.spec, counts.voice, aiDir) : null
    if (!best) warnings.push('Chưa thấy file kịch bản (.xlsx/.docx) có cột lời thoại trong thư mục này.')
    if (!counts.host && (!speech || speech.host + speech.auto > 0)) warnings.push('Chưa nhận ra file quay host nào — đặt các file host vào thư mục 02_Quay-Host (hoặc tên có chữ "host").')
    const asr = settings.providers.asr
    if (asr.type === 'none') warnings.push('Chưa cài nhận lời nói (whisper.cpp) — app sẽ không nghe được lời host để chọn lần quay. Bấm «Tự cài nhận lời nói» trong Cài đặt → AI.')
    const key = await claudeKey(settings)
    const dir = directorConfig(settings)
    const videos = index.media.filter((m) => m.kind === 'video' && m.role !== 'music').length
    return {
      root,
      standard: isStandardRoot(root),
      script: best
        ? {
            path: best.path ?? paths0[0],
            scenes: best.spec.scenes.length,
            lines: best.spec.scenes.reduce((n, s) => n + s.lines.length, 0),
            screenTexts: best.spec.scenes.reduce((n, s) => n + s.screenTexts.length, 0),
            lint: best.spec.lint,
            variants: cands.length,
          }
        : null,
      scriptCandidates: candidates,
      files: index.media.map((m) => ({ path: m.path, name: m.name, kind: m.kind, role: m.role, why: m.roleWhy ?? '', ...(m.durationSec != null ? { durationSec: m.durationSec } : {}) })),
      ignored: index.ignored,
      estimateUsd: key ? estimateCostUsd({ videos, scenes: best?.spec.scenes.length ?? 6, shotLog: dir.shotLog, maxUsd: dir.maxUsd }) : null,
      speech,
      warnings,
    }
  })

  // ── ô «Ghi nhanh» của hộp Dựng: đếm ngay khi gõ (cùng bộ đọc với lúc dựng) ──
  ipcMain.handle(IPC.quickScript, async (_e, text: string, root: string | null, voiceFiles: number, speakingRate: number): Promise<QuickScriptInfo> => {
    const c = (await loadScriptCandidates([], text, () => undefined, { quick: true }))[0]
    if (!c) return { script: null, speech: null, estSec: 0 }
    const spec = c.spec
    const lines = allLines(spec)
    const speech = root ? await speechPlan(spec, voiceFiles, voiceAiDir(resolve(root))) : null
    return {
      script: { path: '', scenes: spec.scenes.length, lines: lines.length, screenTexts: spec.scenes.reduce((n, s) => n + s.screenTexts.length, 0), lint: spec.lint, variants: 1, quick: true },
      speech,
      estSec: Math.round(lines.reduce((n, l) => n + estimateSpeechSec(l.text, speakingRate > 0 ? speakingRate : 4), 0) * 10) / 10,
    }
  })

  // ── quy trình chuẩn ──
  ipcMain.handle(IPC.createStandardProject,async (_e, parentDir: string, name: string): Promise<string> => {
    const root = await createStandardProject(resolve(parentDir), name)
    allowPath(root)
    return root
  })
  ipcMain.handle(IPC.saveScriptTemplate, async (e, path?: string): Promise<string | null> => {
    let out = path
    if (!out) {
      const r = await dialog.showSaveDialog(win(e)!, { title: 'Lưu kịch bản mẫu NSV', defaultPath: 'Kich-ban-mau-NSV.xlsx', filters: [{ name: 'Excel', extensions: ['xlsx'] }] })
      out = r.filePath
    }
    if (!out) return null
    await writeScriptTemplate(out)
    return out
  })

  // ── báo cáo ──
  ipcMain.handle(IPC.brainReport, async (_e, projectFile: string): Promise<BrainReport | null> => {
    const f = join(dirname(projectFile), BRAIN_DIR, 'report.json')
    try {
      return JSON.parse(await readFile(f, 'utf8')) as BrainReport
    } catch {
      return null
    }
  })

  // ── "Đổi lần quay": tất định, không gọi AI ──
  ipcMain.handle(IPC.brainSwapTake, async (e, r: BrainSwapRequest): Promise<AutoEditResult> => {
    const runId = newId('run')
    const state = await loadBrainState(dirname(r.projectFile))
    const edl = swapTakeInEdl(state, r.sceneId, r.lineId, r.takeId)
    const take = state.takes.lines[r.lineId]?.find((t) => t.takeId === r.takeId)
    const file = take ? state.index.media.find((m) => m.id === take.mediaId)?.name : undefined
    return rebuild(h, e, { runId, projectFile: r.projectFile, project: r.project, state, edl, summary: `Đổi lần quay câu ${r.lineId}${file ? ` sang ${file} ${take!.in.toFixed(1)}s` : ''}`, costUsd: 0 })
  })

  // ── "Sửa bằng lời": Claude sửa bản dựng hiện tại ──
  ipcMain.handle(IPC.brainRevise, async (e, r: BrainReviseRequest): Promise<AutoEditResult> => {
    const runId = r.runId ?? newId('run')
    const ctrl = new AbortController()
    h.runs.set(runId, ctrl)
    try {
      const instruction = r.instruction.trim()
      if (!instruction) throw new Error('Gõ điều bạn muốn sửa, ví dụ: "cảnh 2 lấy lần quay khác, giá to hơn".')
      const settings = await loadSettings()
      const key = await claudeKey(settings)
      if (!key) throw new Error('"Sửa bằng lời" cần kết nối Claude — dán API key ở thẻ Kết nối Claude. (Đổi lần quay vẫn dùng được không cần Claude.)')
      const b = await h.bins()
      const say = sender(e.sender, runId)
      const projectDir = dirname(r.projectFile)
      const state = await loadBrainState(projectDir)
      const { style } = await styleAndBrand(r.project)
      say('think', 0, 'Claude đang đọc bản dựng hiện tại…')
      const tmp = join(paths.cache, 'tmp')
      await mkdir(tmp, { recursive: true })
      const rv = await reviseEdl(state, style, instruction, {
        apiKey: key,
        model: claudeModel(settings),
        director: directorConfig(settings),
        agent: runDirectorAgent,
        frames: framesFor(state.index, b, tmp, `revise-${runId}`, ctrl.signal),
        signal: ctrl.signal,
        say: (m) => say('think', -1, m),
      })
      return await rebuild(h, e, { runId, projectFile: r.projectFile, project: r.project, state, edl: rv.edl, summary: rv.summary, model: rv.model, costUsd: rv.costUsd, signal: ctrl.signal })
    } finally {
      h.runs.delete(runId)
    }
  })

  // ── màu ──
  ipcMain.handle(IPC.gradeAuto, async (_e, project: Project): Promise<GradeAutoResult> => ({ clips: await autoBalanceColors(project, await h.bins()) }))
  ipcMain.handle(IPC.gradeMatch, async (_e, project: Project, referencePath: string): Promise<ColorAdjust> => {
    const st = await stat(referencePath).catch(() => null)
    if (!st?.isFile()) throw new Error(`Không mở được clip mẫu ${basename(referencePath)}`)
    allowPath(dirname(referencePath))
    return matchReferenceColor(project, referencePath, await h.bins())
  })
}
