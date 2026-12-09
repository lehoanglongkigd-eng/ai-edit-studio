/**
 * PIPELINE BỘ NÃO DỰNG (0.5): thư mục dự án → trí nhớ media → hiểu kịch bản (TỰ CHỌN kịch bản khớp lời đã quay)
 * → bộ não (Claude agent hoặc offline) → EDL → trình dựng → màu → QA → báo cáo. Lưu <dự án>/brain/*.json.
 * Mọi dịch vụ nặng được tiêm vào (cache ở phía gọi) để test chạy bằng dịch vụ giả.
 */
import type { SampleMusicPick } from '../sample/apply'
import { mkdir, readFile, readdir, stat } from 'node:fs/promises'
import { basename, extname, join, resolve } from 'node:path'
import type { Edl } from '@shared/brain/edl'
import { EdlSchema } from '@shared/brain/edl'
import type { MediaIndex, MediaRole, TakeIndex } from '@shared/brain/media-index'
import type { BrainReport, QaProblem } from '@shared/brain/report'
import { allLines, type ScriptSpec } from '@shared/brain/script-spec'
import type { AutoEditRequest, DirectorStage, ProbeResult } from '@shared/ipc'
import type { BrandKit } from '@shared/library'
import type { Asset, AssetEye, Project } from '@shared/schema/project'
import type { TtsProvider } from '@shared/schema/settings'
import type { EditingStyle } from '@shared/schema/style'
import type { AsrClient, FootageClient, TtsClient } from '../ai/providers/types'
import { fillGaps, fillWithAi } from './fill-ai'
import type { FfmpegBins } from '../media/ffmpeg'
import { kindFromExt, scanMediaFolderDetailed } from '../media/probe'
import { finishEdit } from './finish'
import { rangeSheet, stillThumb } from '../media/sheets'
import { UsageMeter, setActiveMeter } from './claude/client'
import { compileEdl, type CompileResult } from './compile/compile'
import { offlineEdl, referencePace } from './heuristic/offline-brain'
import { chunkKey, crossFileRepeats, textSimilarity } from './index/asr-guard'
import { transcribeHost, type WhisperCfg } from './index/asr-v2'
import { buildMediaIndex, indexHash } from './index/build-index'
import { reclassifyBySpeech } from './index/reclassify'
import { voiceAiDir, voiceAiFiles, voiceAiStage } from './voice/tts-stage'
import { junkDirReason } from './index/scan-rules'
import type { CacheFn } from './index/shot-log'
import type { AnalysisLike } from './index/shots'
import { buildTakeIndex, markOffscript } from './index/take-index'
import { qaCheck } from './qa/qa'
import { buildScriptSpec } from './script/spec'
import { readScriptRows } from '../ai/script'

export { BRAIN_DIR, buildReport, type ReportInput } from './report'
import { BRAIN_DIR } from './report'

export interface DirectorConfig {
  shotModel: string
  effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  maxUsd: number
  maxIterations: number
  shotLog: boolean
}

/** Mọi thứ agent Claude cần để tự dựng (E) */
export interface AgentContext {
  spec: ScriptSpec
  index: MediaIndex
  takes: TakeIndex
  style: EditingStyle
  aspect: Project['settings']['aspectRatio']
  /** EDL offline để agent tham khảo/làm điểm xuất phát */
  draft: Edl
  /** dựng thử + QA (không lưu) */
  check(edl: Edl): QaProblem[]
  apiKey: string
  model: string
  config: DirectorConfig
  meter: UsageMeter
  signal?: AbortSignal
  say(message: string): void
  /** lưới khung hình JPEG (base64) của một đoạn file — "mắt thật" cho agent */
  frames?(mediaId: string, inSec: number, outSec: number, n: number): Promise<{ data: string; times: number[] }>
  /** ghi chú của app cho agent (kịch bản được chọn, độ khớp, cảnh báo) */
  brief?: string
  /** "Sửa bằng lời": `draft` là bản dựng HIỆN TẠI, agent chỉ đổi đúng điều người dùng yêu cầu */
  revise?: { instruction: string }
}

export interface AgentOutcome {
  edl: Edl
  summary: string
  /** số vòng suy nghĩ */
  turns: number
  model: string
}

export type AgentRunner = (ctx: AgentContext) => Promise<AgentOutcome>

/** "Mắt thật" cho agent: lưới khung hình JPEG (base64) của một đoạn file trong chỉ mục (ảnh tĩnh → một khung) */
export function framesFor(index: MediaIndex, bins: FfmpegBins, tmpDir: string, prefix: string, signal?: AbortSignal): NonNullable<AgentContext['frames']> {
  let n0 = 0
  return async (id, a, b, n) => {
    const m = index.media.find((x) => x.id === id)
    if (!m) throw new Error(`mediaId "${id}" không có`)
    const out = join(tmpDir, `${prefix}-${++n0}.jpg`)
    const portrait = (m.height ?? 0) > (m.width ?? 0)
    if (m.kind === 'image') {
      await stillThumb(bins, m.path, out, signal)
      return { data: (await readFile(out)).toString('base64'), times: [] }
    }
    const r = await rangeSheet(bins, m.path, a, Math.max(b, a + 0.2), Math.max(1, Math.min(12, n)), out, { portrait, signal })
    return { data: (await readFile(out)).toString('base64'), times: r.times }
  }
}

export interface BrainDeps {
  bins: FfmpegBins
  /** «Edit theo mẫu»: nhạc theo mẫu đã chọn (canh đoạn bùng nổ sau khi dựng) */
  sampleMusic?: SampleMusicPick | null
  cache: CacheFn
  /** thư mục tạm (cache/tmp) */
  tmpDir: string
  probe(path: string): Promise<ProbeResult>
  analyze?(path: string): Promise<AnalysisLike>
  eye?(path: string, kind: 'video' | 'image', durationSec?: number): Promise<AssetEye | null>
  speechRatio?(path: string): Promise<number>
  whisper: WhisperCfg | null
  asr: AsrClient | null
  /** giọng AI đọc câu chưa có tiếng (null = chưa cấu hình / không dùng) */
  tts?: TtsClient | null
  /** nguồn footage đã bật (Replicate, ComfyUI, ảnh AI, stock…) — cảnh thiếu hình thì tạo / tìm để lấp; rỗng = không */
  footage?: FootageClient[]
  /** cấu hình của giọng `tts` (ghi vào manifest voice AI) */
  ttsCfg?: TtsProvider
  apiKey: string | null
  claudeModel: string
  director: DirectorConfig
  agent?: AgentRunner
  sfx?(id: string): Promise<string>
  onProgress(stage: DirectorStage, progress: number, message: string, level?: 'info' | 'warn' | 'error'): void
  signal?: AbortSignal
}

export interface BrainInput {
  req: AutoEditRequest
  style: EditingStyle
  brand: BrandKit | null
  projectDir: string
  runId: string
}

export interface BrainResult {
  project: Project
  warnings: string[]
  report: BrainReport
  edl: Edl
  index: MediaIndex
  spec: ScriptSpec
}

const SCRIPT_EXT = new Set(['.xlsx', '.docx', '.md', '.txt'])

/** File kịch bản trong thư mục dự án (bỏ thư mục rác/dự án Premiere), tối đa 8 file, ưu tiên tên "kịch bản" */
export async function findScriptFiles(root: string, maxDepth = 2): Promise<string[]> {
  const out: string[] = []
  const walk = async (dir: string, depth: number): Promise<void> => {
    let ents: import('node:fs').Dirent[]
    try {
      ents = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of ents) {
      if (e.name.startsWith('.') || e.name.startsWith('~$')) continue
      const p = join(dir, e.name)
      if (e.isDirectory()) {
        if (depth < maxDepth && !junkDirReason(e.name) && !/^(gốc|goc|raw|footage|_nsv|generated|voice)$/i.test(e.name.normalize('NFC'))) await walk(p, depth + 1)
      } else if (SCRIPT_EXT.has(extname(e.name).toLowerCase())) {
        const st = await stat(p).catch(() => null)
        if (st && st.size > 0 && st.size < 20e6) out.push(p)
      }
    }
  }
  await walk(root, 0)
  const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  out.sort((a, b) => Number(/kich.?ban|script|kb/.test(fold(basename(b)))) - Number(/kich.?ban|script|kb/.test(fold(basename(a)))) || a.localeCompare(b))
  return out.slice(0, 8)
}

export interface ScriptChoice {
  path?: string
  variant: number
  spec: ScriptSpec
  /** độ khớp với lời đã quay 0..1 (trung bình độ phủ câu) */
  fit: number
  /** số câu có lần quay */
  covered: number
  label: string
}

/** Đọc mọi phương án kịch bản ứng viên */
export async function loadScriptCandidates(paths: string[], text: string | undefined, onWarn: (m: string) => void, opts: { quick?: boolean } = {}): Promise<ScriptChoice[]> {
  const out: ScriptChoice[] = []
  if (text?.trim()) {
    // ô "Ghi nhanh" của hộp Dựng: dòng thường = câu voice (AI đọc / file voice khớp), "Host:" = câu host
    const spec = await buildScriptSpec({ text, ...(opts.quick ? { defaultDelivery: 'vo' as const, perLine: true } : {}) })
    if (opts.quick && !spec.title) spec.title = 'Ghi nhanh'
    if (spec.scenes.some((s) => s.lines.length)) out.push({ variant: 0, spec, fit: 0, covered: 0, label: opts.quick ? 'Ghi nhanh' : 'Kịch bản dán vào' })
  }
  for (const p of paths) {
    try {
      const head = await readScriptRows(p, 0)
      for (let v = 0; v < Math.min(6, head.variants); v++) {
        const spec = await buildScriptSpec({ path: p, variant: v })
        if (!spec.scenes.some((s) => s.lines.length)) continue
        out.push({ path: p, variant: v, spec, fit: 0, covered: 0, label: `${basename(p)}${head.variants > 1 ? ` · ${spec.title || `phương án ${v + 1}`}` : ''}` })
      }
    } catch (e) {
      onWarn(`Không đọc được kịch bản ${basename(p)}: ${(e as Error).message.split('\n')[0]}`)
    }
  }
  return out
}

/** Chấm độ khớp từng phương án với lời host đã quay */
export function scoreScripts(cands: ScriptChoice[], hosts: MediaIndex['media']): void {
  for (const c of cands) {
    const lines = allLines(c.spec)
    if (!lines.length) continue
    const { index } = buildTakeIndex(lines, hosts)
    let sum = 0
    let covered = 0
    for (const l of lines) {
      const best = index.lines[l.id]?.[0]
      if (best) {
        covered++
        sum += best.coverage
      }
    }
    c.covered = covered
    c.fit = Math.round((sum / lines.length) * 1000) / 1000
  }
}

/** Câu y hệt ở ≥ 3 file mà không khớp câu kịch bản nào → lời bịa của máy nhận lời */
export function markCrossFileRepeats(index: MediaIndex, specs: ScriptSpec[]): number {
  const hosts = index.media.filter((m) => m.transcript?.length)
  const rep = crossFileRepeats(hosts.map((m) => m.transcript!))
  if (!rep.size) return 0
  const lines = specs.flatMap((s) => allLines(s).map((l) => l.text))
  let n = 0
  for (const m of hosts)
    for (const c of m.transcript!) {
      if (!rep.has(chunkKey(c.text)) || c.flags.includes('hallucination')) continue
      if (lines.some((l) => textSimilarity(l, c.text) >= 0.5)) continue
      c.flags.push('hallucination')
      n++
    }
  return n
}

const pct = (v: number): string => `${Math.round(v * 100)}%`

export async function runBrainEdit(input: BrainInput, deps: BrainDeps): Promise<BrainResult> {
  const { req, style } = input
  const startedAt = new Date()
  const timings: Record<string, number> = {}
  let mark = Date.now()
  const lap = (k: string): void => {
    timings[k] = Math.round((Date.now() - mark) / 100) / 10
    mark = Date.now()
  }
  const warnings: string[] = []
  let stage: DirectorStage = 'ingest'
  const say = (p: number, m: string): void => deps.onProgress(stage, p, m, 'info')
  const warn = (m: string): void => {
    warnings.push(m)
    deps.onProgress(stage, -1, m, 'warn')
  }
  const check = (): void => {
    if (deps.signal?.aborted) throw new Error('Đã huỷ')
  }
  const meter = new UsageMeter()
  setActiveMeter(meter)
  try {
    // ───────── 1. QUÉT ─────────
    const root = req.projectFolder ? resolve(req.projectFolder) : req.mediaFolders[0] ? resolve(req.mediaFolders[0]) : undefined
    say(0, 'Đang quét thư mục dự án…')
    const folders = [...new Set([...(req.projectFolder ? [req.projectFolder] : []), ...req.mediaFolders].map((f) => resolve(f)))]
    const scans = await Promise.all(folders.map((f) => scanMediaFolderDetailed(f).catch(() => ({ files: [] as string[], ignored: [] }))))
    const overrides: Record<string, MediaRole> = {}
    // file voice người dùng chọn: video = host (hình + tiếng) · file âm thanh = voice (chỉ tiếng, phủ B-roll)
    for (const p of req.voicePaths) overrides[resolve(p)] = kindFromExt(p) === 'audio' ? 'voice' : 'host'
    for (const p of req.referencePaths ?? []) overrides[resolve(p)] = 'reference'
    // voice AI đã tạo (trang Kịch bản & Voice / lần dựng trước): không nghe lại bằng ASR — bước Voice AI dùng lại theo chữ
    const aiDir = req.projectFolder ? voiceAiDir(resolve(req.projectFolder)) : join(input.projectDir, BRAIN_DIR, 'voice-ai')
    const aiFiles = await voiceAiFiles(aiDir)
    const files = [...new Set([...scans.flatMap((s) => s.files), ...req.mediaFiles, ...req.voicePaths, ...(req.referencePaths ?? [])].map((p) => resolve(p)))].filter((p) => !aiFiles.has(p))
    const ignored = scans.flatMap((s) => s.ignored)
    say(1, `${files.length} file media · bỏ qua ${ignored.length} file không phải source`)
    lap('scan')

    // ───────── 2. KỊCH BẢN ỨNG VIÊN ─────────
    stage = 'script'
    check()
    // ghi nhanh trong hộp Dựng → chỉ dùng đúng nội dung đó (bỏ qua file kịch bản trong thư mục)
    const quick = req.quickScript?.trim() ?? ''
    const scriptPaths = quick ? [] : [...new Set([...(req.scriptPath ? [resolve(req.scriptPath)] : []), ...(root && req.scriptVariant === undefined ? await findScriptFiles(root) : [])])]
    const cands = await loadScriptCandidates(scriptPaths, quick || req.scriptText, warn, { quick: Boolean(quick) })
    if (!cands.length) throw new Error(quick ? 'Ô ghi nhanh chưa có câu nào để đọc — gõ lời voice (mỗi dòng một câu) rồi dựng lại.' : 'Không tìm thấy kịch bản có lời thoại. Chọn file kịch bản (.xlsx/.docx) hoặc dán kịch bản.')
    const knownCodes = [...new Set(cands.flatMap((c) => c.spec.scenes.flatMap((s) => [...s.productCodes, ...s.lines.flatMap((l) => l.codes)])))]
    say(1, `Đọc ${cands.length} phương án kịch bản`)
    lap('script')

    // ───────── 3. TRÍ NHỚ MEDIA ─────────
    stage = 'index'
    const tmpDir = join(deps.tmpDir, `brain-${input.runId}`)
    await mkdir(tmpDir, { recursive: true })
    const useClaude = Boolean(deps.apiKey) && !req.offlineBrain
    const index = await buildMediaIndex(
      { root, files, ignored, overrides, knownCodes },
      {
        probe: deps.probe,
        analyze: deps.analyze,
        eye: deps.eye,
        speechRatio: deps.speechRatio,
        transcribe: (path) =>
          deps.cache('asr2', path, `v1|${deps.whisper?.modelPath ?? deps.asr?.id ?? 'none'}`, () =>
            transcribeHost({ bins: deps.bins, whisper: deps.whisper, asr: deps.asr, audioPath: path, sourcePath: path, tmpDir, signal: deps.signal, log: (m) => say(-1, m) }),
          ),
        shotLog: useClaude && deps.director.shotLog ? { bins: deps.bins, apiKey: deps.apiKey, model: deps.director.shotModel, tmpDir, cache: deps.cache, meter, knownCodes, signal: deps.signal } : null,
        onProgress: (p, m) => say(p, m),
        warn,
        signal: deps.signal,
      },
    )
    if (!deps.whisper && !deps.asr) warn('Chưa cài nhận lời nói (whisper.cpp) — app không nghe được lời host nên không chọn được lần quay.')
    lap('index')

    // ───────── 4. CHỌN KỊCH BẢN KHỚP LỜI ĐÃ QUAY ─────────
    stage = 'script'
    // nguồn lời: file quay host (hình + tiếng) và file voice thu riêng (chỉ tiếng)
    const hosts = index.media.filter((m) => (m.role === 'host' || m.role === 'voice') && m.transcript?.length)
    const fake = markCrossFileRepeats(index, cands.map((c) => c.spec))
    if (fake) say(-1, `Loại ${fake} đoạn lời "bịa" lặp ở nhiều file`)
    scoreScripts(cands, hosts)
    const forced = req.scriptVariant !== undefined && req.scriptPath ? cands.find((c) => c.path === resolve(req.scriptPath!) && c.variant === req.scriptVariant) : undefined
    const best = [...cands].sort((a, b) => b.fit - a.fit || b.covered - a.covered)[0]
    const chosen = forced ?? best
    const given = req.scriptPath ? cands.filter((c) => c.path === resolve(req.scriptPath!)).sort((a, b) => b.fit - a.fit)[0] : undefined
    if (cands.length > 1) {
      say(1, `Độ khớp lời đã quay: ${cands.map((c) => `${c.label} ${pct(c.fit)}`).join(' · ')}`)
      if (!forced && given && chosen !== given && chosen.fit - given.fit >= 0.1)
        warn(`Lời host đã quay khớp «${chosen.label}» (${pct(chosen.fit)}) hơn kịch bản bạn chọn «${given.label}» (${pct(given.fit)}) → app dựng theo «${chosen.label}». Muốn giữ kịch bản của bạn: chọn lại phương án trong hộp Dựng tự động.`)
    }
    if (hosts.length && chosen.fit < 0.35 && !quick) warn(`Lời đã quay chỉ khớp ${pct(chosen.fit)} kịch bản «${chosen.label}» — nhiều cảnh sẽ dựng bằng B-roll + chữ. Kiểm tra lại file kịch bản.`)
    // lời dặn cách edit đi kèm kịch bản (lưu trong spec.json → «Sửa bằng lời» sau này vẫn thấy)
    const editNotes = req.editNotes?.trim() ?? ''
    const spec = editNotes ? { ...chosen.spec, editNotes } : chosen.spec
    if (editNotes && !(useClaude && deps.agent)) warn('Lời dặn cách edit chỉ Claude đạo diễn làm theo — lần này dựng bằng bộ não offline nên chưa áp dụng (kết nối Claude rồi dựng lại).')
    const lines = allLines(spec)
    const ti = buildTakeIndex(lines, hosts)
    markOffscript(hosts, ti.offscript)
    const takes = ti.index
    say(1, `Kịch bản «${chosen.label}»: ${spec.scenes.length} cảnh, ${lines.length} câu, ${lines.filter((l) => takes.lines[l.id]?.length).length} câu có lần quay / file voice`)
    // source thô lẫn lộn: clip có người nói nhưng không khớp kịch bản → B-roll; "voice" không khớp → nhạc/âm thanh
    const rc = reclassifyBySpeech(index, takes, root)
    if (rc.toBroll.length) say(-1, `${rc.toBroll.length} clip có tiếng nói nhưng không khớp kịch bản → dùng làm B-roll (tắt tiếng)`)
    if (rc.toMusic.length) say(-1, `${rc.toMusic.length} file âm thanh không khớp câu nào → coi là nhạc/âm thanh`)
    for (const id of rc.unusedVoice) warn(`File voice ${index.media.find((m) => m.id === id)?.name ?? id} không khớp câu nào trong kịch bản — kiểm tra lại lời đọc.`)
    if (rc.toBroll.length || rc.toMusic.length) index.hash = indexHash(index.media)
    lap('match')

    // ───────── 4b. VOICE AI: câu chưa có tiếng → dùng lại voice đã tạo / AI đọc ─────────
    stage = 'voice'
    const sceneOfLine = new Map(spec.scenes.flatMap((sc) => sc.lines.map((l) => [l.id, sc.label] as const)))
    const wantTts = req.missingVoice !== 'silent'
    const vs = await voiceAiStage({
      lines,
      sceneOf: (id) => sceneOfLine.get(id),
      index,
      takes,
      dir: aiDir,
      tts: wantTts ? (deps.tts ?? null) : null,
      cfg: deps.ttsCfg,
      bins: deps.bins,
      signal: deps.signal,
      say: (p, m) => say(p, m),
    })
    if (vs.missing) {
      const got = vs.reused + vs.created
      if (got) say(1, `Voice AI: ${got}/${vs.missing} câu (${vs.reused} dùng lại, ${vs.created} tạo mới)`)
      if (vs.aiForHost.length) warn(`${vs.aiForHost.length} câu host chưa quay được (${vs.aiForHost.slice(0, 6).join(', ')}${vs.aiForHost.length > 6 ? '…' : ''}) — AI đọc thay, đã đánh dấu "nên quay bổ sung" trên timeline.`)
      for (const e of vs.errors.slice(0, 3)) warn(`Voice AI lỗi ${e}`)
      if (vs.still.length)
        warn(
          wantTts && !deps.tts
            ? `${vs.still.length} câu chưa có tiếng và chưa cấu hình giọng AI (Cài đặt → Giọng đọc) — các cảnh này chỉ có B-roll + chữ.`
            : `${vs.still.length} câu chưa có tiếng (${vs.still.slice(0, 6).join(', ')}) — các cảnh này chỉ có B-roll + chữ.`,
        )
    }
    lap('voice')

    // ───────── 5. BỘ NÃO ─────────
    stage = 'think'
    check()
    const hasReference = index.media.some((m) => m.role === 'reference' && m.kind === 'video')
    const pace = referencePace(index)
    if (pace) say(-1, `Học nhịp clip mẫu ${pace.name}: ${pace.shots} shot, ~${pace.medianShotSec}s/shot`)
    const draft = offlineEdl({ spec, index, takes, style, aspect: req.aspectRatio, hasReference })
    let edl = draft
    let summary = ''
    let model: string | undefined
    let turns = 0
    const runCompile = (e: Edl, sfx?: Map<string, Asset>): CompileResult =>
      compileEdl({ edl: e, spec, index, style, brand: input.brand, runId: input.runId, projectName: req.projectName, sfx, startedAt: startedAt.toISOString() })
    const framesOf = framesFor(index, deps.bins, deps.tmpDir, `agent-view-${input.runId}`, deps.signal)
    if (useClaude && deps.agent) {
      say(0, 'Claude đang đọc kịch bản & source…')
      try {
        const r = await deps.agent({
          spec,
          index,
          takes,
          style,
          aspect: req.aspectRatio,
          draft,
          check: (e) => qaCheck({ edl: e, spec, index, takes, compiled: runCompile(e) }),
          apiKey: deps.apiKey!,
          model: deps.claudeModel,
          config: deps.director,
          meter,
          signal: deps.signal,
          say: (m) => say(-1, m),
          frames: framesOf,
          brief: [
            `Script chosen: «${chosen.label}» — ${Math.round(chosen.fit * 100)}% of its lines were found in the footage${cands.length > 1 ? ` (other variants: ${cands.filter((c) => c !== chosen).map((c) => `«${c.label}» ${Math.round(c.fit * 100)}%`).join(', ')})` : ''}.`,
            ...(pace ? [`Reference clip «${pace.name}» (${pace.durationSec}s, ${pace.shots} shots, median shot ${pace.medianShotSec}s): the user wants this edit to feel like it — match its cut rhythm (B-roll length, punch-in density) and look.`] : []),
            ...warnings.slice(0, 8).map((w) => `Warning: ${w}`),
          ].join('\n'),
        })
        edl = EdlSchema.parse(r.edl)
        summary = r.summary
        model = r.model
        turns = r.turns
      } catch (e) {
        if (deps.signal?.aborted) throw e
        warn(`Bộ não Claude lỗi (${(e as Error).message.split('\n')[0].slice(0, 160)}) → dùng bộ não offline.`)
      }
    }
    if (!summary) {
      const counts = { ok: edl.scenes.filter((s) => s.status === 'ok').length, partial: edl.scenes.filter((s) => s.status === 'partial').length, not: edl.scenes.filter((s) => s.status === 'not_shot').length }
      summary = `Dựng ${edl.scenes.length} cảnh: ${counts.ok} cảnh đủ lời, ${counts.partial} cảnh thiếu một phần, ${counts.not} cảnh chưa quay (dựng bằng B-roll + chữ).`
    }
    for (const n of edl.notes) warn(n)
    lap('think')

    // ───────── 5b. THIẾU HÌNH → AI TẠO / TÌM FOOTAGE (nguồn đã bật trong Cài đặt: Replicate, ComfyUI, stock…) ─────────
    if (deps.footage?.some((f) => f.source !== 'placeholder') && req.generateFootage && style.footage.autoGenerate !== false) {
      const pre = runCompile(edl)
      const gaps = fillGaps(pre.problems, (id) => {
        const sp = pre.scenes.find((s) => s.sceneId === id)
        return sp ? sp.start / 1e6 : undefined
      })
      if (gaps.length) {
        stage = 'footage'
        check()
        const r = await fillWithAi(gaps, spec, edl, index, {
          footage: deps.footage,
          probe: deps.probe,
          apiKey: deps.apiKey,
          promptModel: deps.director.shotModel,
          stylePrompt: style.footage.generationStyle,
          aspect: req.aspectRatio,
          outDir: join(input.projectDir, BRAIN_DIR, 'ai-footage'),
          ...(spec.title ? { topic: spec.title } : {}),
          signal: deps.signal,
          say: (m) => say(-1, m),
        })
        for (const e of r.errors.slice(0, 4)) warn(`Tạo footage AI lỗi: ${e}`)
        if (r.added.length) {
          edl = r.edl
          index.hash = indexHash(index.media)
          say(1, `AI lấp hình ${r.added.length}/${gaps.length} cảnh thiếu B-roll (${[...new Set(r.added.map((a) => a.provider.split(':')[0]))].join(', ')})`)
        }
        lap('footage')
      }
    }

    // ───────── 6–8. DỰNG → MÀU → KIỂM TRA → BÁO CÁO & LƯU ─────────
    stage = 'assemble'
    const costUsd = (): number => Math.round(meter.usd * 10000) / 10000
    const { project, report } = await finishEdit(
      { edl, spec, index, takes, style, brand: input.brand, runId: input.runId, projectName: req.projectName, projectDir: input.projectDir, referencePaths: req.referencePaths, summary, model, costUsd: costUsd(), startedAt, timings, warnings },
      {
        bins: deps.bins,
        probe: deps.probe,
        sfx: deps.sfx,
        sampleMusic: deps.sampleMusic,
        signal: deps.signal,
        say: (st, p, m) => {
          stage = st
          say(p, m)
        },
        warn,
      },
    )
    project.generation = {
      ...project.generation!,
      providers: { brain: edl.by, ...(model ? { llm: model } : {}), ...(index.media.some((m) => m.shots?.some((s) => s.source === 'claude')) ? { vision: deps.director.shotModel } : {}), asr: deps.whisper ? 'whisper.cpp' : deps.asr?.id ?? 'none' },
      warnings,
      stats: { ...project.generation!.stats, turns, costMilliUsd: Math.round(costUsd() * 1000), scriptFit: Math.round(chosen.fit * 100) },
      brain: { by: edl.by, costUsd: costUsd(), edlFile: `${BRAIN_DIR}/edl.json`, reportFile: `${BRAIN_DIR}/report.json` },
    }
    project.source = { scriptPath: chosen.path ?? req.scriptPath, mediaFolders: folders, voicePaths: req.voicePaths }
    stage = 'done'
    say(1, `Hoàn tất · ${summary}${costUsd() > 0 ? ` · chi phí Claude ~$${costUsd().toFixed(2)}` : ''}`)
    return { project, warnings, report, edl, index, spec }
  } finally {
    setActiveMeter(null)
  }
}
