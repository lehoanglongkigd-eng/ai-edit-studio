/**
 * AI DIRECTOR — đọc kịch bản + media + voice và DỰNG TOÀN BỘ VIDEO lên Timeline.
 *
 *  ingest   → quét & đọc thông tin media
 *  script   → chia phân cảnh, đọc chỉ dẫn; LLM (nếu có) suy luận hình ảnh/từ khoá/gợi ý media
 *  voice    → căn voice có sẵn (ASR hoặc khoảng lặng) | tạo voice TTS | ước lượng tốc độ đọc
 *  plan     → thời lượng từng phân cảnh THEO VOICE; chia shot theo nhịp của kiểu edit; khớp media
 *  footage  → tự tìm/tạo footage cho chỉ dẫn kịch bản & chỗ thiếu hình (stock/AI/local cmd/placeholder)
 *  assemble → track video chính, footage bổ sung, phụ đề, tiêu đề, voice, nhạc (ducking), chuyển cảnh
 *
 * Mọi clip AI tạo đều mang `ai` (độ tin cậy, lý do, cần xem lại) để người dùng sửa tiếp trên Timeline.
 */
import { mkdir } from 'node:fs/promises'
import { basename, join, relative, resolve } from 'node:path'
import { ASPECT_PRESETS, subtitleAnchorY } from '@shared/aspect'
import { hashString, newId } from '@shared/ids'
import type { AutoEditRequest, BeatInfo, DirectorStage, ProbeResult, RedoSceneResult } from '@shared/ipc'
import {
  SCHEMA_VERSION,
  validateProjectIntegrity,
  type Asset,
  type Clip,
  type Directive,
  type Project,
  type Scene,
  type TextClip,
  type VideoClip,
  type WordTiming,
} from '@shared/schema/project'
import type { EditingStyle } from '@shared/schema/style'
import { applyCorrections } from '@shared/styles/lessons'
import { extractKeywords } from '@shared/text-vi'
import { sec } from '@shared/time'
import { assetFromProbe, createAudioClip, createEffectClip, createProject, createTextClip, createTrack, createVideoClip } from '@shared/timeline/factory'
import { EFFECT_LABEL } from '@shared/timeline/effects'
import { clipEnd, cloneDeep } from '@shared/timeline/ops'
import { fitMusicToDuration } from '@shared/timeline/reflow'
import { resolveAssetPath } from '@shared/paths'
import type { VideoAnalysis } from '../media/analyze'
import type { ARollResult, PreparedVoice } from '../media/voice-prep'
import type { FfmpegBins } from '../media/ffmpeg'
import { detectSilences, mapLimit, probeMedia, scanMediaFolder } from '../media/probe'
import { alignProportional, alignWithWords, estimateSpeechSec, type AsrWord, type Span } from './align'
import { looksLikeMusic } from './matcher'
import { planWithLlm, type ScenePlan } from './planner'
import type { FootageRequest, ProviderSet } from './providers/types'
import { parseScript } from './script'
import { balanceLines, chunkNarration, timeChunks, type TimedWord } from '@shared/subtitles'
import { VisualPlanner } from './visuals'

export interface DirectorDeps {
  bins: FfmpegBins
  providers: ProviderSet
  onProgress: (stage: DirectorStage, progress: number, message: string, level?: 'info' | 'warn' | 'error') => void
  signal?: AbortSignal
  probe?: (path: string) => Promise<ProbeResult>
  /** AI thị giác (có cache) — mô tả nội dung một media */
  describe?: (asset: Asset) => Promise<{ description: string; tags: string[] } | null>
  /** Phân tích đoạn đẹp của video (có cache) */
  analyze?: (path: string) => Promise<VideoAnalysis | null>
  /** Phát hiện nhịp nhạc (có cache) */
  beats?: (path: string) => Promise<BeatInfo | null>
  /** Tách & làm sạch voice từ file âm thanh/VIDEO (lọc ồn, cân âm lượng, rút khoảng lặng) */
  prepareVoice?: (path: string, outDir: string, opts: { clean: boolean; compactPauses: boolean; maxPauseSec: number }) => Promise<PreparedVoice | null>
  /** A-roll: làm sạch tiếng + tìm đoạn có giọng nói để cắt lặng đồng bộ hình/tiếng của video tự quay */
  prepareARoll?: (path: string, outDir: string, opts: { clean: boolean; compactPauses: boolean; maxPauseSec: number }) => Promise<ARollResult | null>
}

/** Ngưỡng độ dài video (µs) để chạy phân tích đoạn đẹp */
const ANALYZE_MIN_US = 6_000_000

export interface DirectorInput {
  req: AutoEditRequest
  scriptText: string
  style: EditingStyle
  projectDir: string
  runId: string
}

interface VoiceSeg {
  asset: Asset
  sourceIn: number
  duration: number
  /** mốc từ theo thời gian nguồn (µs) */
  words: WordTiming[]
  source: 'file' | 'tts'
  /** A-roll: đoạn này là HÌNH + TIẾNG người nói (clip video trên track chính) */
  aroll?: boolean
}

/** AI thị giác + phân tích đoạn đẹp cho danh sách media (giới hạn song song) */
async function enrichMedia(
  assets: Asset[],
  deps: DirectorDeps,
  opts: { vision: boolean; segments: boolean; resolvePath: (a: Asset) => string },
  say: (p: number, m: string) => void,
  warn: (m: string) => void,
): Promise<Map<string, VideoAnalysis>> {
  const analysis = new Map<string, VideoAnalysis>()
  const visual = assets.filter((a) => a.kind !== 'audio' && a.origin.type !== 'placeholder')
  if (opts.vision && deps.describe) {
    let done = 0
    let fails = 0
    await mapLimit(visual.filter((a) => !a.description), 3, async (a) => {
      try {
        const r = await deps.describe!(a)
        if (r) {
          a.description = r.description
          a.tags = [...new Set([...a.tags, ...r.tags])].slice(0, 16)
        }
      } catch (e) {
        if (fails++ < 3) warn(`AI thị giác lỗi (${a.name}): ${(e as Error).message.slice(0, 120)}`)
      }
      done++
      say(done / Math.max(1, visual.length), `AI thị giác mô tả media ${done}/${visual.length}`)
    })
  }
  if (opts.segments && deps.analyze) {
    const vids = visual.filter((a) => a.kind === 'video' && (a.meta.duration ?? 0) >= ANALYZE_MIN_US)
    let done = 0
    await mapLimit(vids, 2, async (a) => {
      try {
        const r = await deps.analyze!(opts.resolvePath(a))
        if (r) analysis.set(a.id, r)
      } catch {
        // bỏ qua: dùng cách chọn đoạn mặc định
      }
      done++
      say(done / Math.max(1, vids.length), `Phân tích đoạn đẹp ${done}/${vids.length}`)
    })
  }
  return analysis
}

export async function runDirector(input: DirectorInput, deps: DirectorDeps): Promise<{ project: Project; warnings: string[] }> {
  const { req, style, runId } = input
  const projectDir = resolve(input.projectDir)
  const genDir = join(projectDir, 'generated')
  await mkdir(genDir, { recursive: true })
  const probe = deps.probe ?? ((p: string) => probeMedia(deps.bins, p))
  const providers = deps.providers
  const warnings: string[] = []
  let stage: DirectorStage = 'ingest'
  const say = (progress: number, message: string): void => deps.onProgress(stage, progress, message, 'info')
  const warn = (message: string): void => {
    warnings.push(message)
    deps.onProgress(stage, -1, message, 'warn')
  }
  const checkAbort = (): void => {
    if (deps.signal?.aborted) throw new Error('Đã huỷ')
  }
  const preset = ASPECT_PRESETS[req.aspectRatio]
  const W = preset.width
  const H = preset.height
  const startedAt = new Date().toISOString()
  const relPath = (abs: string): string => {
    const r = relative(projectDir, abs)
    return r && !r.startsWith('..') && !r.includes(':') ? r.split('\\').join('/') : abs
  }

  // ───────────── 1. INGEST ─────────────
  say(0, 'Đang quét thư mục media…')
  const voiceSet = new Set(req.voicePaths.map((p) => resolve(p)))
  const scanned = (await Promise.all(req.mediaFolders.map((f) => scanMediaFolder(f).catch(() => [] as string[])))).flat()
  const mediaPaths = [...new Set([...req.mediaFiles, ...scanned].map((p) => resolve(p)))].filter((p) => !voiceSet.has(p))
  let done = 0
  const probed = await mapLimit(mediaPaths, 4, async (p) => {
    checkAbort()
    try {
      return await probe(p)
    } catch (e) {
      warn(`Bỏ qua ${basename(p)}: ${(e as Error).message.split('\n')[0]}`)
      return null
    } finally {
      done++
      say(done / Math.max(1, mediaPaths.length), `Đọc media ${done}/${mediaPaths.length}`)
    }
  })
  const project = createProject({ name: req.projectName, aspectRatio: req.aspectRatio })
  project.tracks = []
  const localAssets = probed.filter((r): r is ProbeResult => r !== null).map((r) => assetFromProbe(r.path, r.kind, r.meta))
  project.assets.push(...localAssets)
  const visualCount = localAssets.filter((a) => a.kind !== 'audio').length
  say(1, `Đã đọc ${localAssets.length} media (${visualCount} hình/video)`)
  const useVision = req.useVision !== false && Boolean(deps.describe)
  if (req.useVision && !deps.describe) warn('Chưa cấu hình AI thị giác → khớp hình theo tên file/thư mục.')
  const analysis = await enrichMedia(localAssets, deps, { vision: useVision, segments: req.smartSegments !== false, resolvePath: (a) => a.path }, say, warn)
  checkAbort()

  // ───────────── 2. SCRIPT ─────────────
  stage = 'script'
  checkAbort()
  say(0, 'Đang đọc hiểu kịch bản…')
  const parsed = parseScript(input.scriptText)
  if (!parsed.length) throw new Error('Kịch bản trống hoặc không đọc được nội dung.')
  const scenes: Scene[] = parsed.map((s, index) => {
    const visualDirective = s.directives.find((d) => d.type === 'footage' || d.type === 'image' || d.type === 'video')
    return {
      id: newId('scn'),
      index,
      title: s.title,
      narration: s.narration,
      visual: visualDirective?.value,
      keywords: extractKeywords(`${s.narration} ${s.directives.map((d) => d.value).join(' ')}`, 8),
      directives: s.directives,
      start: 0,
      duration: 1,
      timingSource: 'estimated',
    }
  })
  let plan: ScenePlan | null = null
  if (req.useLlm && providers.llm) {
    try {
      say(0.2, `AI (${providers.llm.id}) đang phân tích ${scenes.length} phân cảnh…`)
      plan = await planWithLlm(providers.llm, parsed, project.assets, style, req.aspectRatio, deps.signal)
    } catch (e) {
      warn(`AI đọc kịch bản lỗi → dùng phân tích cơ bản: ${(e as Error).message.slice(0, 200)}`)
    }
  } else if (req.useLlm) {
    warn('Chưa cấu hình LLM → dùng phân tích kịch bản cơ bản (từ khoá). Cấu hình trong Cài đặt AI để khớp hình thông minh hơn.')
  }
  const suggested = new Map<number, string[]>()
  const needsFootage = new Map<number, boolean>()
  /** AI quyết định footage cần tạo là video (có chuyển động) hay ảnh */
  const footageKind = new Map<number, 'video' | 'image'>()
  for (const ps of plan?.scenes ?? []) {
    const sc = scenes[ps.index]
    if (!sc) continue
    sc.title = sc.title ?? ps.title
    sc.visual = sc.visual ?? ps.visual
    sc.visualPrompt = ps.visualPromptEn
    sc.mood = ps.mood
    sc.keywords = [...new Set([...ps.keywords, ...sc.keywords])].slice(0, 12)
    suggested.set(ps.index, ps.assetIds)
    needsFootage.set(ps.index, ps.needsFootage)
    footageKind.set(ps.index, ps.footageKind)
  }
  project.scenes = scenes
  say(1, `${scenes.length} phân cảnh`)

  // ───────────── 3. VOICE ─────────────
  stage = 'voice'
  checkAbort()
  const narrIdx = scenes.map((s, i) => (s.narration ? i : -1)).filter((i) => i >= 0)
  const segs = new Map<number, VoiceSeg[]>()
  let mode = req.voiceMode
  let continuousVoice = false
  let asrUsed = false
  if (mode === 'files' && !req.voicePaths.length) {
    warn('Chưa chọn file voice → ước lượng thời lượng theo tốc độ đọc (có thể thêm voice sau và tự căn nhịp lại).')
    mode = 'estimate'
  }
  if (mode === 'tts' && !providers.tts) {
    warn('Chưa cấu hình TTS → ước lượng thời lượng theo tốc độ đọc.')
    mode = 'estimate'
  }
  const toWordTimings = (words: AsrWord[], offsetSec = 0): WordTiming[] =>
    words.map((w) => ({ text: w.text, start: Math.max(0, Math.round((w.start - offsetSec) * 1e6)), end: Math.max(0, Math.round((w.end - offsetSec) * 1e6)) }))

  const prep = req.voicePrep ?? { clean: true, compactPauses: true }
  const maxPauseSec = style.audio.maxPauseSec ?? Math.min(0.9, Math.max(0.4, style.pacing.avgShotSec * 0.22))
  // ── A-ROLL: video tự quay → dùng luôn HÌNH người nói, cắt lặng đồng bộ hình + tiếng ──
  let aroll = false
  if (mode === 'files' && req.aroll && deps.prepareARoll) {
    const prepped: { r: ARollResult; asset: Asset }[] = []
    for (const [vi, p] of req.voicePaths.entries()) {
      checkAbort()
      say(vi / req.voicePaths.length, `A-roll: tách & làm sạch ${basename(p)}…`)
      const r = await deps.prepareARoll(resolve(p), join(projectDir, 'voice'), { ...prep, maxPauseSec }).catch((e: Error) => {
        warn(`A-roll lỗi (${basename(p)}): ${e.message.split('\n')[0].slice(0, 160)}`)
        return null
      })
      if (!r) {
        warn(`${basename(p)} không phải video có giọng nói → dùng chế độ chỉ lấy giọng.`)
        prepped.length = 0
        break
      }
      const pr = await probe(r.video)
      const asset = assetFromProbe(relPath(pr.path), 'video', pr.meta, { type: 'generated', provider: 'aroll', prompt: basename(p), createdAt: new Date().toISOString() }, { tags: ['voice', 'aroll'] })
      asset.name = `${basename(p)} (người nói)`
      prepped.push({ r, asset })
      say((vi + 1) / req.voicePaths.length, `${basename(p)}: ${r.steps.join(' · ')}`)
    }
    if (prepped.length) {
      aroll = true
      continuousVoice = true
      project.assets.push(...prepped.map((x) => x.asset))
      // các đoạn giữ lại nối liền nhau → "thời gian dựng" (đã bỏ khoảng lặng dài)
      const pieces: { asset: Asset; src0: number; src1: number; tl0: number }[] = []
      let tl = 0
      for (const x of prepped)
        for (const sg of x.r.segments) {
          pieces.push({ asset: x.asset, src0: sg.start, src1: sg.end, tl0: tl })
          tl += sg.end - sg.start
        }
      const total = tl
      const toTl = (asset: Asset, x: number): number | null => {
        const pc = pieces.find((q) => q.asset === asset && x >= q.src0 - 0.02 && x < q.src1)
        return pc ? pc.tl0 + Math.max(0, x - pc.src0) : null
      }
      // nhận dạng giọng nói (theo thời gian nguồn) → đổi sang thời gian dựng để căn kịch bản
      const srcWords = new Map<Asset, AsrWord[]>()
      const tlWords: AsrWord[] = []
      if (providers.asr) {
        say(0.6, `Nhận dạng giọng nói (${providers.asr.id})…`)
        try {
          for (const x of prepped) {
            const ws = (await providers.asr.transcribe(x.r.audio, { language: 'vi', signal: deps.signal })).words
            srcWords.set(x.asset, ws)
            for (const w of ws) {
              const a = toTl(x.asset, w.start)
              if (a === null) continue
              tlWords.push({ ...w, start: a, end: Math.max(a + 0.02, toTl(x.asset, Math.min(w.end, w.start + 3)) ?? a + (w.end - w.start)) })
            }
          }
        } catch (e) {
          warn(`ASR lỗi → căn theo khoảng lặng: ${(e as Error).message.slice(0, 160)}`)
        }
      }
      const narrations = narrIdx.map((i) => scenes[i].narration)
      let spans: Span[] | null = null
      if (prepped.length > 1 && prepped.length === narrIdx.length) {
        // mỗi phân cảnh một video
        let acc = 0
        spans = prepped.map((x) => {
          const len = x.r.segments.reduce((a, g) => a + g.end - g.start, 0)
          const sp = { start: acc, end: acc + len }
          acc += len
          return sp
        })
      } else if (tlWords.length) {
        const al = alignWithWords(narrations, tlWords, total)
        if (al.matchedRatio >= 0.3) {
          spans = al.spans
          asrUsed = true
          say(0.8, `Đã căn lời theo giọng nói (khớp ${Math.round(al.matchedRatio * 100)}% từ)`)
        }
      }
      if (!spans) {
        // chỗ cắt lặng là ranh giới câu tự nhiên → ưu tiên đặt ranh giới phân cảnh tại đó
        const silences: Span[] = pieces.slice(1).map((pc) => ({ start: Math.max(0, pc.tl0 - 0.15), end: pc.tl0 + 0.15 }))
        for (const x of prepped) {
          const ss = await detectSilences(deps.bins, x.r.audio).catch(() => [])
          for (const q of ss) {
            const a = toTl(x.asset, q.start)
            const b = toTl(x.asset, Math.max(q.start, q.end - 0.01))
            if (a !== null && b !== null && b > a) silences.push({ start: a, end: b })
          }
        }
        spans = alignProportional(narrations, total, silences.sort((p, q) => p.start - q.start))
      }
      snapToJoints(spans, pieces.slice(1).map((pc) => pc.tl0), 0.35)
      narrIdx.forEach((sceneIdx, k) => {
        const sp = spans![k]
        const list: VoiceSeg[] = []
        for (const pc of pieces) {
          const s0 = Math.max(sp.start, pc.tl0)
          const e0 = Math.min(sp.end, pc.tl0 + (pc.src1 - pc.src0))
          // bỏ mẩu vụn (< 0,1s) sinh ra khi ranh giới phân cảnh lệch nhẹ chỗ cắt
          if (e0 - s0 < 0.1) continue
          const srcS = pc.src0 + (s0 - pc.tl0)
          const srcE = srcS + (e0 - s0)
          const ws = (srcWords.get(pc.asset) ?? []).filter((w) => w.start >= srcS - 0.01 && w.end <= srcE + 0.01)
          list.push({ asset: pc.asset, sourceIn: Math.round(srcS * 1e6), duration: Math.round((e0 - s0) * 1e6), words: toWordTimings(ws, 0), source: 'file', aroll: true })
        }
        segs.set(sceneIdx, list)
      })
      const kept = prepped.reduce((a, x) => a + x.r.keptSec, 0)
      const src = prepped.reduce((a, x) => a + x.r.sourceSec, 0)
      say(1, `A-roll: ${pieces.length} đoạn nói, ${src.toFixed(1)}s → ${kept.toFixed(1)}s`)
    }
  }

  if (mode === 'files' && !aroll) {
    say(0, 'Đang đọc file voice…')
    const voiceAssets: Asset[] = []
    // đường dẫn tuyệt đối để xử lý (asset của voice đã tách lưu đường dẫn tương đối theo thư mục dự án)
    const vabs = new Map<string, string>()
    const voiceAbs = (a: Asset): string => vabs.get(a.id) ?? a.path
    for (const [vi, p] of req.voicePaths.entries()) {
      checkAbort()
      try {
        let path = resolve(p)
        let origin: Asset['origin'] = { type: 'local' }
        // voice thu sẵn hoặc VIDEO tự quay → tách tiếng, lọc ồn, cân âm lượng, rút khoảng lặng dài
        if (deps.prepareVoice && (prep.clean || prep.compactPauses)) {
          say(vi / Math.max(1, req.voicePaths.length), `Đang tách & làm sạch giọng: ${basename(p)}…`)
          try {
            const pv = await deps.prepareVoice(path, join(projectDir, 'voice'), { ...prep, maxPauseSec })
            if (pv) {
              path = pv.path
              origin = { type: 'generated', provider: 'voice-prep', prompt: basename(p), createdAt: new Date().toISOString() }
              say(vi / Math.max(1, req.voicePaths.length), `${basename(p)}: ${pv.steps.join(' · ')}${pv.removedSec >= 0.5 ? ` (bớt ${pv.removedSec.toFixed(1)}s lặng)` : ''}`)
            }
          } catch (e) {
            warn(`Không xử lý được giọng ${basename(p)} → dùng nguyên bản: ${(e as Error).message.split('\n')[0].slice(0, 160)}`)
          }
        }
        const r = await probe(path)
        if (!r.meta.duration || !r.meta.hasAudio) throw new Error('không có âm thanh')
        const va = assetFromProbe(origin.type === 'local' ? r.path : relPath(r.path), 'audio', { ...r.meta, hasVideo: false }, origin, { tags: ['voice'] })
        vabs.set(va.id, r.path)
        voiceAssets.push(va)
      } catch (e) {
        warn(`Không đọc được voice ${basename(p)}: ${(e as Error).message.split('\n')[0]}`)
      }
    }
    project.assets.push(...voiceAssets)
    if (!voiceAssets.length) {
      mode = 'estimate'
    } else if (voiceAssets.length === narrIdx.length && voiceAssets.length > 1) {
      // mỗi phân cảnh một file voice (sắp xếp tự nhiên theo tên)
      for (let k = 0; k < narrIdx.length; k++) {
        const a = voiceAssets[k]
        let words: WordTiming[] = []
        if (providers.asr) {
          try {
            words = toWordTimings((await providers.asr.transcribe(voiceAbs(a), { language: 'vi', signal: deps.signal })).words)
            asrUsed = true
          } catch (e) {
            warn(`ASR lỗi (${basename(a.path)}): ${(e as Error).message.slice(0, 120)}`)
          }
        }
        segs.set(narrIdx[k], [{ asset: a, sourceIn: 0, duration: a.meta.duration ?? 1, words, source: 'file' }])
        say((k + 1) / narrIdx.length, `Voice ${k + 1}/${narrIdx.length}`)
      }
    } else {
      // một (hoặc nhiều) file voice liền mạch → căn lời theo ASR hoặc khoảng lặng
      continuousVoice = true
      const offsets: number[] = []
      let total = 0
      for (const a of voiceAssets) {
        offsets.push(total)
        total += (a.meta.duration ?? 0) / 1e6
      }
      let words: AsrWord[] = []
      if (providers.asr) {
        say(0.2, `Nhận dạng giọng nói (${providers.asr.id})…`)
        try {
          for (let i = 0; i < voiceAssets.length; i++) {
            const r = await providers.asr.transcribe(voiceAbs(voiceAssets[i]), { language: 'vi', signal: deps.signal })
            words.push(...r.words.map((w) => ({ ...w, start: w.start + offsets[i], end: w.end + offsets[i] })))
          }
        } catch (e) {
          warn(`ASR lỗi → căn theo khoảng lặng: ${(e as Error).message.slice(0, 160)}`)
          words = []
        }
      }
      const narrations = narrIdx.map((i) => scenes[i].narration)
      let spans: Span[] | null = null
      if (words.length) {
        const al = alignWithWords(narrations, words, total)
        if (al.matchedRatio >= 0.3) {
          spans = al.spans
          asrUsed = true
          say(0.6, `Đã căn lời theo giọng nói (khớp ${Math.round(al.matchedRatio * 100)}% từ)`)
        } else {
          warn(`Lời đọc khác kịch bản nhiều (khớp ${Math.round(al.matchedRatio * 100)}%) → căn theo khoảng lặng.`)
        }
      }
      if (!spans) {
        say(0.5, 'Đang dò khoảng lặng để căn phân cảnh…')
        const silences: Span[] = []
        for (let i = 0; i < voiceAssets.length; i++) {
          const ss = await detectSilences(deps.bins, voiceAbs(voiceAssets[i])).catch(() => [])
          silences.push(...ss.map((s) => ({ start: s.start + offsets[i], end: s.end + offsets[i] })))
        }
        spans = alignProportional(narrations, total, silences)
      }
      // cắt voice tại ranh giới phân cảnh → mỗi phân cảnh 1 (hoặc vài) clip voice (sửa/đổi từng đoạn dễ dàng)
      narrIdx.forEach((sceneIdx, k) => {
        const sp = spans![k]
        const list: VoiceSeg[] = []
        voiceAssets.forEach((a, fi) => {
          const fs = offsets[fi]
          const fe = fs + (a.meta.duration ?? 0) / 1e6
          const s = Math.max(sp.start, fs)
          const e = Math.min(sp.end, fe)
          if (e - s < 0.04) return
          const ws = words.filter((w) => w.start >= s - 0.01 && w.end <= e + 0.01)
          list.push({ asset: a, sourceIn: Math.round((s - fs) * 1e6), duration: Math.round((e - s) * 1e6), words: toWordTimings(ws, fs), source: 'file' })
        })
        segs.set(sceneIdx, list)
      })
    }
  }
  if (mode === 'tts' && providers.tts) {
    for (let k = 0; k < narrIdx.length; k++) {
      checkAbort()
      const i = narrIdx[k]
      say(k / narrIdx.length, `Tạo voice (${providers.tts.voice}) ${k + 1}/${narrIdx.length}…`)
      try {
        const tr = await providers.tts.synthesize(scenes[i].narration, join(genDir, `voice_${String(i + 1).padStart(3, '0')}_${runId.slice(-6)}`), deps.signal)
        const r = await probe(tr.path)
        const a = assetFromProbe(relPath(r.path), 'audio', r.meta, { type: 'tts', provider: providers.tts.id, prompt: scenes[i].narration, sceneId: scenes[i].id, createdAt: new Date().toISOString() }, { tags: ['voice'] })
        project.assets.push(a)
        let words: WordTiming[] = tr.words?.length ? toWordTimings(tr.words) : []
        if (!words.length && providers.asr) {
          try {
            words = toWordTimings((await providers.asr.transcribe(r.path, { language: 'vi', signal: deps.signal })).words)
          } catch {
            // phụ đề sẽ chia theo tỉ lệ
          }
        }
        if (words.length) asrUsed = true
        segs.set(i, [{ asset: a, sourceIn: 0, duration: r.meta.duration ?? sec(1), words, source: 'tts' }])
      } catch (e) {
        warn(`TTS lỗi ở phân cảnh ${i + 1}: ${(e as Error).message.slice(0, 160)}`)
      }
    }
  }

  // Đặt phân cảnh lên timeline: thời lượng = voice (+ khoảng thở), KHÔNG giới hạn cứng
  // A-roll: hình người nói bắt đầu ngay, không để khung đen đầu/cuối
  const lead = aroll ? 0 : sec(style.pacing.leadInSec)
  const pad = continuousVoice ? 0 : sec(style.pacing.scenePaddingSec)
  const tail = aroll ? 0 : sec(style.pacing.tailSec)
  const voiceTrack = createTrack('audio', 'voice')
  /** clip người nói (hình + tiếng) cho track chính — chế độ A-roll */
  const arollClips: VideoClip[] = []
  const voiceIntervals = new Map<number, { start: number; end: number; words: TimedWord[] }>()
  let t = 0
  scenes.forEach((sc, i) => {
    const list = segs.get(i) ?? []
    const startPad = i === 0 ? lead : 0
    const voiceDur = list.reduce((a, s) => a + s.duration, 0)
    const content =
      voiceDur > 0
        ? voiceDur
        : sc.narration
          ? sec(estimateSpeechSec(sc.narration, style.audio.speakingRate))
          : sec(parsed[i].fixedSec ?? Math.max(2, style.pacing.avgShotSec))
    const after = (i === scenes.length - 1 ? tail : 0) + (sc.narration ? pad : 0)
    sc.start = t
    sc.duration = Math.max(sec(0.5), startPad + content + after)
    sc.timingSource = list.length ? (list[0].source === 'tts' ? 'tts' : asrUsed ? 'voice-aligned' : 'voice-file') : 'estimated'
    let vt = t + startPad
    const tw: TimedWord[] = []
    for (const s of list) {
      if (s.aroll) {
        arollClips.push(
          createVideoClip(s.asset, vt, {
            sourceIn: s.sourceIn,
            duration: Math.max(1, s.duration),
            sceneId: sc.id,
            volume: style.audio.voiceVolume,
            name: `Người nói ${i + 1}`,
            ai: { generated: true, runId, reason: 'A-roll: người nói (đã cắt lặng đồng bộ hình + tiếng)' },
          }),
        )
        for (const w of s.words) {
          if (w.end <= s.sourceIn || w.start >= s.sourceIn + s.duration) continue
          tw.push({ text: w.text, start: vt + (w.start - s.sourceIn), end: vt + (w.end - s.sourceIn) })
        }
        vt += s.duration
        continue
      }
      const clip = createAudioClip(s.asset, vt, {
        sourceIn: s.sourceIn,
        duration: Math.max(1, s.duration),
        sceneId: sc.id,
        volume: style.audio.voiceVolume,
        name: `Voice ${i + 1}`,
        voice: { text: sc.narration, source: s.source, words: s.words.length ? s.words : undefined, autoReflow: true },
        ai: { generated: true, runId },
      })
      if (s.source === 'tts' && providers.tts && clip.voice) clip.voice.tts = { provider: providers.tts.id, voice: providers.tts.voice }
      voiceTrack.clips.push(clip)
      for (const w of s.words) {
        if (w.end <= s.sourceIn || w.start >= s.sourceIn + s.duration) continue
        tw.push({ text: w.text, start: vt + (w.start - s.sourceIn), end: vt + (w.end - s.sourceIn) })
      }
      vt += s.duration
    }
    voiceIntervals.set(i, { start: t + startPad, end: t + startPad + content, words: tw })
    t += sc.duration
  })
  const total = t
  say(1, `Tổng thời lượng theo voice/kịch bản: ${(total / 1e6).toFixed(1)}s`)

  // ───────────── 4. PLAN SHOTS ─────────────
  stage = 'plan'
  checkAbort()
  const genEnabled = req.generateFootage && style.footage.autoGenerate
  // Nhạc nền chọn TRƯỚC để cắt cảnh theo nhịp
  let music: Asset | undefined
  if (style.audio.music.enabled) {
    const musics = project.assets.filter((a) => a.kind === 'audio' && !a.tags.includes('voice') && (a.meta.duration ?? 0) > sec(3))
    musics.sort((a, b) => Number(looksLikeMusic(b)) - Number(looksLikeMusic(a)))
    music = musics[0]
  }
  let beatsUs: number[] | undefined
  if (music && style.pacing.beatSync && deps.beats) {
    const bi = await deps.beats(music.path).catch(() => null)
    if (bi?.beats.length) {
      const md = music.meta.duration ?? 0
      // nhạc lặp lại nếu ngắn hơn video
      beatsUs = []
      for (let off = 0; off < total; off += Math.max(md, 1)) {
        for (const b of bi.beats) {
          const t = Math.round(off + b * 1e6)
          if (t < total) beatsUs.push(t)
        }
        if (!md) break
      }
      say(0.3, `Nhịp nhạc ${bi.bpm} BPM — cắt cảnh theo nhịp`)
    }
  }
  const planner = new VisualPlanner({
    style,
    scenes,
    assets: project.assets,
    aspect: req.aspectRatio,
    width: W,
    height: H,
    genDir,
    genEnabled,
    runId,
    seed: hashString(runId),
    analysis,
    beats: beatsUs,
    suggested,
    needsFootage,
    footageKind,
  })
  // A-roll: track chính là người nói → chỉ lên kế hoạch B-roll ở các "cửa sổ" giữa phân cảnh
  const brollWins = aroll ? arollBrollWindows(scenes, voiceIntervals, parsed, style) : []
  const shots = aroll
    ? brollWins.flatMap((w) => planner.planInterval(w.sceneIdx, w.start, w.end, voiceIntervals.get(w.sceneIdx)?.words ?? []))
    : scenes.flatMap((sc, i) => planner.planInterval(i, sc.start, sc.start + sc.duration, voiceIntervals.get(i)?.words ?? []))
  say(1, aroll ? `${brollWins.length} cửa sổ B-roll · ${planner.jobs.size} yêu cầu footage` : `${shots.length} shot · ${planner.jobs.size} yêu cầu footage`)

  // ───────────── 5. FOOTAGE ─────────────
  stage = 'footage'
  const created = await planner.runJobs(providers, probe, relPath, {
    warn,
    signal: deps.signal,
    progress: (d, n, prov) => say(d / Math.max(1, n), `Footage ${d}/${n}${prov ? ` · ${prov}` : ''}`),
  })
  project.assets.push(...created)

  // ───────────── 6. ASSEMBLE ─────────────
  stage = 'assemble'
  checkAbort()
  say(0, 'Đang dựng timeline…')
  const main = createTrack('video', 'main')
  const overlay = createTrack('video', 'overlay', 'Footage bổ sung (AI)')
  const titleTrack = createTrack('text', 'title')
  const subTrack = createTrack('text', 'subtitle')
  const musicTrack = createTrack('audio', 'music')
  if (aroll) {
    // track chính = người nói; zoom xen kẽ ở mỗi chỗ cắt lặng cho đỡ "giật hình"
    applyPunchIns(arollClips, 1.08 + 0.08 * style.effects.kenBurnsStrength)
    main.clips.push(...arollClips)
    // B-roll: bỏ khung tạm (trừ chỗ kịch bản yêu cầu footage) — thà thấy người nói còn hơn nền tạm
    const keep = shots.filter((sh) => {
      if (!sh.footageKey || sh.directive) return true
      const r = planner.jobs.get(sh.footageKey)?.result
      return r !== undefined && r.origin.type !== 'placeholder'
    })
    const broll = planner.clipsFor(keep)
    broll.sort((x, y) => x.start - y.start)
    broll.forEach((c, k) => {
      const prev = broll[k - 1]
      // vào cửa sổ B-roll: hoà tan nhẹ; trong cửa sổ giữ cắt thẳng
      if (!prev || Math.abs(clipEnd(prev) - c.start) > 2000) c.transitionIn = { type: 'fade', duration: sec(0.25) }
      else delete c.transitionIn
      if (c.ai) c.ai.reason = `B-roll: ${c.ai.reason ?? ''}`.slice(0, 200)
    })
    overlay.clips.push(...broll)
  } else {
    const mainClips = planner.clipsFor(shots)
    planner.applyTransitions(mainClips)
    main.clips.push(...mainClips)
    overlay.clips.push(...planner.broll(mainClips, 0, total))
  }

  // Phụ đề theo lời thoại & mốc từ
  const subs = style.text.subtitles
  if (subs.enabled) {
    scenes.forEach((sc, i) => {
      const vi = voiceIntervals.get(i)
      if (!sc.narration || !vi) return
      const chunks = chunkNarration(applyCorrections(sc.narration, style.corrections), subs.maxCharsPerLine, subs.maxLines)
      for (const ch of timeChunks(chunks, vi.start, vi.end, vi.words)) {
        const text = balanceLines(subs.style.uppercase ? ch.text.toUpperCase() : ch.text, subs.maxCharsPerLine, subs.maxLines)
        const clip: TextClip = createTextClip(text, ch.start, {
          kind: 'subtitle',
          duration: Math.max(1, ch.end - ch.start),
          sceneId: sc.id,
          style: cloneDeep(subs.style),
          ai: { generated: true, runId },
        })
        clip.transform.y = subtitleAnchorY(req.aspectRatio, subs.position)
        const ws = vi.words.filter((w) => w.start >= ch.start - 50_000 && w.start < ch.end)
        if (ws.length) clip.words = ws.map((w) => ({ text: w.text, start: Math.max(0, w.start - ch.start), end: Math.max(1, w.end - ch.start) }))
        const animDur = subs.animation === 'typewriter' ? Math.min(sec(0.8), Math.round((ch.end - ch.start) * 0.4)) : subs.animation === 'pop' ? sec(0.3) : sec(0.18)
        clip.animationIn = subs.animation !== 'none' ? { type: subs.animation, duration: animDur } : undefined
        clip.animationOut = { type: 'fade', duration: sec(0.12) }
        if (!clip.animationIn) delete clip.animationIn
        subTrack.clips.push(clip)
      }
    })
  }
  // Tiêu đề phân cảnh & chữ theo chỉ dẫn [TEXT: …]
  const titles = style.text.titles
  scenes.forEach((sc, i) => {
    const texts = sc.directives.filter((d) => d.type === 'text').map((d) => d.value)
    if (titles.showSceneTitles && sc.title && !texts.length) texts.push(sc.title)
    let at = sc.start + (i === 0 ? lead : 0)
    for (const tx of texts) {
      const dur = Math.min(sec(titles.durationSec), sc.start + sc.duration - at)
      if (dur < sec(0.5)) break
      const clip = createTextClip(tx, at, { kind: 'title', duration: dur, sceneId: sc.id, style: cloneDeep(titles.style), ai: { generated: true, runId } })
      clip.transform.y = req.aspectRatio === '9:16' ? 0.3 : 0.4
      clip.animationIn = titles.animation !== 'none' ? { type: titles.animation, duration: sec(0.35) } : undefined
      if (!clip.animationIn) delete clip.animationIn
      titleTrack.clips.push(clip)
      at += dur
    }
  })

  // Nhạc nền (tự lặp cho đủ thời lượng, có ducking khi xuất)
  if (music) {
    musicTrack.clips.push(
      createAudioClip(music, 0, {
        duration: Math.min(music.meta.duration ?? total, total),
        volume: style.audio.music.volume,
        fadeIn: sec(style.audio.music.fadeInSec),
        fadeOut: sec(style.audio.music.fadeOutSec),
        name: music.name,
        ai: { generated: true, runId, reason: beatsUs ? 'Nhạc nền theo kiểu edit · cắt cảnh theo nhịp' : 'Nhạc nền theo kiểu edit' },
      }),
    )
  } else if (style.audio.music.enabled) {
    say(0.5, 'Không thấy file nhạc nền trong thư mục media — bỏ qua nhạc.')
  }

  // hiệu ứng phủ toàn video theo kiểu edit (hạt phim, viền điện ảnh, tối góc…) — mỗi hiệu ứng một track
  const fxTracks = (style.effects.overlays ?? [])
    .filter((o) => o.intensity > 0)
    .map((o) => {
      const tr = createTrack('effect', 'effect', `Hiệu ứng: ${EFFECT_LABEL[o.effect] ?? o.effect}`)
      const fx = createEffectClip(o.effect, 0, total)
      fx.intensity = o.intensity
      fx.ai = { generated: true, runId, reason: `Hiệu ứng của kiểu "${style.name}"` }
      tr.clips.push(fx)
      return tr
    })
  if (fxTracks.length) say(0.8, `Thêm hiệu ứng: ${fxTracks.map((t) => t.name.replace('Hiệu ứng: ', '')).join(', ')}`)
  project.tracks = [main, overlay, ...fxTracks, titleTrack, subTrack, voiceTrack, musicTrack].filter((tr) => tr.clips.length > 0 || tr.role === 'main')
  fitMusicToDuration(project, total)
  // Marker cần xem lại
  for (const tr of project.tracks) {
    for (const c of tr.clips) {
      if (c.ai?.needsReview) {
        project.markers.push({ id: newId('mk'), time: c.start, label: `Cần xem lại: ${c.ai.reason ?? c.name ?? ''}`.slice(0, 120), kind: 'review', color: '#f59e0b' })
      }
    }
  }
  const now = new Date().toISOString()
  project.schemaVersion = SCHEMA_VERSION
  project.createdAt = startedAt
  project.updatedAt = now
  project.style = { id: style.id, name: style.name, version: style.version }
  project.source = { scriptPath: req.scriptPath, mediaFolders: req.mediaFolders, voicePaths: req.voicePaths }
  const providersUsed: Record<string, string> = {
    llm: plan && providers.llm ? providers.llm.id : 'heuristic',
    vision: useVision && providers.vision ? providers.vision.id : 'none',
    asr: asrUsed && providers.asr ? providers.asr.id : continuousVoice ? 'silence-detect' : 'none',
    tts: mode === 'tts' && providers.tts ? `${providers.tts.id} (${providers.tts.voice})` : 'none',
    footage: [...new Set([...planner.jobs.values()].map((r) => r.result?.origin.provider).filter(Boolean))].join(', ') || 'local',
  }
  project.generation = {
    runId,
    startedAt,
    finishedAt: now,
    styleId: style.id,
    styleVersion: style.version,
    providers: providersUsed,
    warnings,
    stats: {
      scenes: scenes.length,
      shots: main.clips.length,
      generatedFootage: [...planner.jobs.values()].filter((r) => r.result && r.result.origin.type !== 'placeholder').length,
      placeholders: [...planner.jobs.values()].filter((r) => r.result?.origin.type === 'placeholder').length,
      durationSec: Math.round(total / 1e4) / 100,
      localAssets: localAssets.length,
      described: localAssets.filter((a) => a.description).length,
      analyzedVideos: analysis.size,
      beatSync: beatsUs ? 1 : 0,
    },
  }
  const integrity = validateProjectIntegrity(project)
  for (const e of integrity.errors) warn(`Lỗi dữ liệu: ${e}`)
  stage = 'done'
  say(1, 'Hoàn tất dựng tự động')
  return { project, warnings }
}

/** Tạo lại voice cho một đoạn (Inspector → "Tạo lại voice") */
export async function synthesizeVoice(
  providers: ProviderSet,
  bins: FfmpegBins,
  text: string,
  projectDir: string,
  sceneId?: string,
  probe: (p: string) => Promise<ProbeResult> = (p) => probeMedia(bins, p),
): Promise<{ asset: Asset; words?: WordTiming[] }> {
  if (!providers.tts) throw new Error('Chưa cấu hình TTS trong Cài đặt AI.')
  const genDir = join(projectDir, 'generated')
  await mkdir(genDir, { recursive: true })
  const tr = await providers.tts.synthesize(text, join(genDir, `voice_regen_${Date.now()}`))
  const r = await probe(tr.path)
  const rel = relative(projectDir, r.path).split('\\').join('/')
  const asset = assetFromProbe(rel, 'audio', r.meta, { type: 'tts', provider: providers.tts.id, prompt: text, sceneId, createdAt: new Date().toISOString() }, { tags: ['voice'] })
  let words: WordTiming[] | undefined = tr.words?.length ? tr.words.map((w) => ({ text: w.text, start: Math.round(w.start * 1e6), end: Math.round(w.end * 1e6) })) : undefined
  if (!words && providers.asr) {
    try {
      words = (await providers.asr.transcribe(r.path, { language: 'vi' })).words.map((w) => ({ text: w.text, start: Math.round(w.start * 1e6), end: Math.round(w.end * 1e6) }))
    } catch {
      words = undefined
    }
  }
  return { asset, words }
}

/** Tạo footage mới theo prompt (Inspector → "Tạo footage AI") */
export async function generateFootageAsset(
  providers: ProviderSet,
  bins: FfmpegBins,
  req: Omit<FootageRequest, 'outDir' | 'variant' | 'stylePrompt' | 'width' | 'height'> & { projectDir: string; stylePrompt?: string },
  probe: (p: string) => Promise<ProbeResult> = (p) => probeMedia(bins, p),
): Promise<Asset | null> {
  const preset = ASPECT_PRESETS[req.aspect]
  const full: FootageRequest = {
    ...req,
    width: preset.width,
    height: preset.height,
    outDir: join(req.projectDir, 'generated'),
    variant: Math.floor(Math.random() * 1000),
    stylePrompt: req.stylePrompt ?? '',
  }
  for (const prov of providers.footage) {
    if (!prov.supports(full.kind)) continue
    try {
      const got = await prov.generate(full)
      if (!got) continue
      const pr = await probe(got.path)
      const rel = relative(req.projectDir, pr.path).split('\\').join('/')
      return assetFromProbe(rel, pr.kind, pr.meta, {
        type: got.provider === 'placeholder' ? 'placeholder' : got.provider === 'pexels' ? 'stock' : 'generated',
        provider: got.provider,
        prompt: got.prompt,
        sourceUrl: got.sourceUrl,
        license: got.license,
        createdAt: new Date().toISOString(),
      })
    } catch {
      // thử nguồn tiếp theo
    }
  }
  return null
}


/**
 * DỰNG LẠI HÌNH ẢNH MỘT PHÂN CẢNH — giữ nguyên voice/phụ đề và mọi clip người dùng đã chỉnh tay;
 * chỉ thay các clip AI tạo (chưa sửa) trên track chính & lớp phủ trong phân cảnh đó.
 * `variant` tăng → tránh lại media đang dùng để ra phương án khác.
 */
export async function redoScene(
  input: { project: Project; projectFile: string | null; sceneId: string; style: EditingStyle; variant: number; generateFootage: boolean; projectDir: string },
  deps: Omit<DirectorDeps, 'onProgress'> & { onProgress?: DirectorDeps['onProgress'] },
): Promise<RedoSceneResult> {
  const p = input.project
  const sceneIdx = p.scenes.findIndex((s) => s.id === input.sceneId)
  if (sceneIdx < 0) throw new Error('Không tìm thấy phân cảnh.')
  const sc = p.scenes[sceneIdx]
  const S = sc.start
  const E = sc.start + sc.duration
  const warnings: string[] = []
  const say = (progress: number, msg: string): void => deps.onProgress?.('plan', progress, msg, 'info')
  const warn = (m: string): void => {
    warnings.push(m)
    deps.onProgress?.('plan', -1, m, 'warn')
  }
  const probe = deps.probe ?? ((x: string) => probeMedia(deps.bins, x))
  const genDir = join(resolve(input.projectDir), 'generated')
  await mkdir(genDir, { recursive: true })
  const relPath = (abs: string): string => {
    const r = relative(resolve(input.projectDir), abs)
    return r && !r.startsWith('..') && !r.includes(':') ? r.split('\\').join('/') : abs
  }
  const absOf = (a: Asset): string => resolveAssetPath(input.projectFile, a.path)
  const inScene = (c: Clip): boolean => c.start < E && clipEnd(c) > S && (c.sceneId === sc.id || !c.sceneId)
  const arollIds = new Set(p.assets.filter((a) => a.tags.includes('aroll')).map((a) => a.id))
  const isAroll = (c: Clip): boolean => 'assetId' in c && arollIds.has(c.assetId)
  // clip người nói (A-roll) không bao giờ bị thay — chỉ làm lại B-roll phủ lên
  const replaceable = (c: Clip): boolean => inScene(c) && Boolean(c.ai?.generated) && !c.ai?.userModified && !isAroll(c)
  const mainTrack = p.tracks.find((t) => t.role === 'main')
  const overlayTracks = p.tracks.filter((t) => t.type === 'video' && t.role === 'overlay')
  const arollScene = (mainTrack?.clips ?? []).some((c) => inScene(c) && isAroll(c))
  const removeIds = [...(mainTrack?.clips ?? []), ...overlayTracks.flatMap((t) => t.clips)].filter(replaceable).map((c) => c.id)
  const current = new Set((mainTrack?.clips ?? []).filter(replaceable).map((c) => ('assetId' in c ? c.assetId : '')))
  // khoảng trống trên track chính sau khi bỏ clip AI chưa sửa
  const kept = (mainTrack?.clips ?? []).filter((c) => inScene(c) && !replaceable(c)).sort((a, b) => a.start - b.start)
  const free: [number, number][] = []
  let cur = S
  for (const k of kept) {
    if (k.start > cur + 50_000) free.push([cur, Math.min(k.start, E)])
    cur = Math.max(cur, clipEnd(k))
  }
  if (E > cur + 50_000) free.push([cur, E])
  // phân tích đoạn đẹp cho video (có cache)
  const visual = p.assets.filter((a) => a.kind !== 'audio')
  const analysis = await enrichMedia(visual, deps as DirectorDeps, { vision: false, segments: true, resolvePath: absOf }, say, warn)
  // nhịp nhạc
  let beatsUs: number[] | undefined
  const musicClip = p.tracks.filter((t) => t.role === 'music').flatMap((t) => t.clips).find((c) => c.type === 'audio')
  if (input.style.pacing.beatSync && musicClip && musicClip.type === 'audio' && deps.beats) {
    const ma = p.assets.find((a) => a.id === musicClip.assetId)
    const bi = ma ? await deps.beats(absOf(ma)).catch(() => null) : null
    if (bi) beatsUs = bi.beats.map((b) => Math.round(musicClip.start + (b * 1e6 - musicClip.sourceIn) / musicClip.speed)).filter((t) => t >= S && t <= E)
  }
  // mốc từ của voice trong phân cảnh
  const words: TimedWord[] = []
  for (const t of p.tracks.filter((x) => x.role === 'voice')) {
    for (const c of t.clips) {
      if (c.type !== 'audio' || c.sceneId !== sc.id || !c.voice?.words) continue
      for (const w of c.voice.words) words.push({ text: w.text, start: c.start + (w.start - c.sourceIn) / c.speed, end: c.start + (w.end - c.sourceIn) / c.speed })
    }
  }
  const preset = ASPECT_PRESETS[p.settings.aspectRatio]
  const planner = new VisualPlanner({
    style: input.style,
    scenes: p.scenes,
    assets: p.assets.map((a) => ({ ...a, path: absOf(a) })),
    aspect: p.settings.aspectRatio,
    width: preset.width,
    height: preset.height,
    genDir,
    // chỉ tạo footage mới khi có nguồn thật (stock/AI); nếu chỉ có khung tạm → dùng lại media có sẵn
    genEnabled: input.generateFootage && input.style.footage.autoGenerate && deps.providers.footage.some((f) => f.source !== 'placeholder'),
    runId: `redo_${hashString(`${sc.id}#${input.variant}`).toString(36)}`,
    seed: hashString(`${sc.id}#${input.variant}`),
    analysis,
    beats: beatsUs,
  })
  // tránh media đang dùng ở phân cảnh khác; phương án sau tránh cả media hiện tại của phân cảnh
  for (const t of p.tracks) for (const c of t.clips) if ('assetId' in c && (c.type === 'video' || c.type === 'image') && !removeIds.includes(c.id)) planner.markUsed(c.assetId)
  if (input.variant > 0) for (const id of current) planner.markUsed(id, 2 + input.variant)
  if (arollScene) {
    // A-roll: giữ người nói, lên lại B-roll cho phân cảnh (tránh B-roll cũ ở phương án sau)
    const oldBroll = overlayTracks.flatMap((t) => t.clips).filter(replaceable)
    if (input.variant > 0) for (const c of oldBroll) if ('assetId' in c) planner.markUsed(c.assetId, 2 + input.variant)
    const wins = arollBrollWindows([sc], new Map([[0, { start: S, end: E }]]), [sc], input.style)
    const shotsA = wins.flatMap((w) => planner.planInterval(sceneIdx, w.start, w.end, words.filter((x) => x.start >= w.start && x.end <= w.end)))
    say(0.4, `${wins.length} cửa sổ B-roll mới`)
    const createdA = await planner.runJobs(deps.providers, probe, relPath, { warn, signal: deps.signal, progress: (d, n) => say(0.4 + (0.5 * d) / Math.max(1, n), `Footage ${d}/${n}`) })
    const keep = shotsA.filter((sh) => {
      if (!sh.footageKey || sh.directive) return true
      const r = planner.jobs.get(sh.footageKey)?.result
      return r !== undefined && r.origin.type !== 'placeholder'
    })
    const broll = planner.clipsFor(keep).sort((x, y) => x.start - y.start)
    broll.forEach((c, k) => {
      const prev = broll[k - 1]
      if (!prev || Math.abs(clipEnd(prev) - c.start) > 2000) c.transitionIn = { type: 'fade', duration: sec(0.25) }
      else delete c.transitionIn
    })
    if (!broll.length) warn('Không tìm được B-roll phù hợp cho phân cảnh này — giữ hình người nói.')
    say(1, 'Xong')
    return { main: [], overlay: broll, assets: createdA, warnings, removeIds: oldBroll.map((c) => c.id) }
  }
  const shots = free.flatMap(([a, b], k) => planner.planInterval(sceneIdx, a, b, words.filter((w) => w.start >= a && w.end <= b), { directives: k === 0 }))
  say(0.4, `${shots.length} shot mới`)
  const created = await planner.runJobs(deps.providers, probe, relPath, { warn, signal: deps.signal, progress: (d, n) => say(0.4 + (0.5 * d) / Math.max(1, n), `Footage ${d}/${n}`) })
  const mainClips = planner.clipsFor(shots)
  // giữ chuyển cảnh với phân cảnh trước: clip đầu tiên nối với clip đứng trước nó trên track chính
  const before = (mainTrack?.clips ?? []).filter((c) => clipEnd(c) <= S + 50_000 && !removeIds.includes(c.id)).sort((a, b) => b.start - a.start)[0]
  planner.applyTransitions(mainClips, (_c, k) => (k > 0 ? mainClips[k - 1].sceneId : before?.sceneId))
  const overlay = planner.broll(mainClips, S, E, 4)
  say(1, 'Xong')
  return { main: mainClips, overlay, assets: created, warnings, removeIds }
}


/**
 * A-roll: chọn các khoảng thời gian chèn B-roll trong mỗi phân cảnh — luôn để thấy mặt người nói
 * ở đầu video & đầu phân cảnh; phân cảnh dài có nhiều cửa sổ; phân cảnh có chỉ dẫn [FOOTAGE] luôn có B-roll.
 */
export function arollBrollWindows(
  scenes: Scene[],
  voice: Map<number, { start: number; end: number }>,
  parsed: { directives: Directive[] }[],
  style: EditingStyle,
): { sceneIdx: number; start: number; end: number }[] {
  const out: { sceneIdx: number; start: number; end: number }[] = []
  const every = sec(Math.max(6, style.footage.extraBrollEverySec || 8))
  scenes.forEach((sc, i) => {
    const v = voice.get(i) ?? { start: sc.start, end: sc.start + sc.duration }
    const D = v.end - v.start
    const directive = (parsed[i]?.directives ?? []).some((d) => d.type === 'footage' || d.type === 'image' || d.type === 'video')
    if (D < sec(2.8) && !directive) return
    // đầu video: để người xem thấy mặt ≥ 2 giây; phân cảnh có chỉ dẫn [FOOTAGE] luôn được chèn (vào sớm hơn, ngắn hơn được)
    const lead = directive ? Math.min(i === 0 ? sec(1.2) : sec(0.4), D * (i === 0 ? 0.3 : 0.15)) : i === 0 ? Math.max(sec(2), D * 0.3) : Math.min(sec(1), D * 0.2)
    const tailGap = directive ? sec(0.2) : sec(0.6)
    const minLen = directive ? sec(0.8) : sec(1.6)
    const len = directive ? Math.min(sec(7), Math.max(sec(2.5), D * 0.6)) : Math.min(sec(5), Math.max(sec(2), D * 0.45))
    let a = v.start + lead
    for (;;) {
      const b = Math.min(v.end - tailGap, a + len)
      if (b - a < minLen) break
      out.push({ sceneIdx: i, start: Math.round(a), end: Math.round(b) })
      a = b + every
    }
  })
  return out
}

/** Zoom xen kẽ (1× / z×) tại mỗi chỗ cắt nhảy của cùng nguồn — kỹ thuật "punch-in" cho video nói chuyện */
export function applyPunchIns(clips: VideoClip[], z: number): void {
  let zoomed = false
  clips.forEach((c, k) => {
    const p = clips[k - 1]
    const continuous = p !== undefined && p.assetId === c.assetId && Math.abs(p.sourceIn + p.duration - c.sourceIn) < 2000
    if (k > 0 && !continuous) zoomed = !zoomed
    if (zoomed) {
      // giữ phần trên khung (mặt người thường ở 1/3 trên)
      c.transform = { ...c.transform, scale: Math.round(z * 1000) / 1000, y: Math.round((0.5 + (z - 1) / 4) * 1000) / 1000 }
    }
  })
}

/** Kéo ranh giới phân cảnh (giây) về chỗ cắt lặng gần nhất nếu lệch ≤ tol — tránh mẩu clip vụn */
export function snapToJoints(spans: { start: number; end: number }[], joints: number[], tol: number): void {
  for (let k = 0; k < spans.length - 1; k++) {
    const b = spans[k].end
    let best: number | null = null
    for (const j of joints) if (Math.abs(j - b) <= tol && (best === null || Math.abs(j - b) < Math.abs(best - b))) best = j
    if (best !== null && best > spans[k].start + 0.2 && best < spans[k + 1].end - 0.2) {
      spans[k].end = best
      spans[k + 1].start = best
    }
  }
}
