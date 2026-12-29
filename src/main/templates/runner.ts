/**
 * HÀNG ĐỢI JOB «MẪU NHANH» — một job = một mẻ N video từ cùng source, chạy không cần người:
 *   source (1 lần cho cả mẻ) → [thân «giọng của mẫu»: nghe lời nói các clip (whisper, cache) → Claude chọn đoạn lời
 *   hay cho từng bản] → Claude chọn nhạc theo hook (thiếu thì tìm Openverse bằng câu tìm Claude viết) → voice AI
 *   (song song, cache theo chữ + giọng + cảm xúc) → mỗi bản: canh nhạc, lập EDL, dựng (finishEdit: QA + báo cáo), lưu
 *   dự án → xuất MP4 (2 bản xuất cùng lúc, chồng với bước lập bản kế tiếp).
 * Job lưu ở <dataDir>/<id>/job.json — tắt app mở lại vẫn thấy; job đang chạy dở được chạy lại từ đầu (đã có cache).
 * Tiến độ phát ra `onEvent` cho cửa sổ app và cổng điều khiển (Claude qua MCP).
 */
import { randomBytes } from 'node:crypto'
import { uprightNote } from '../media/upright'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { renameRetry } from '../fs-retry'
import { basename, join } from 'node:path'
import type { HookSfx } from '@shared/brain/edl'
import type { MediaEntry, TranscriptChunk } from '@shared/brain/media-index'
import { spreadWords } from '@shared/brain/voice-ai'
import type { BrandKit } from '@shared/library'
import { autoPickable, chooseMusicWindow, isTenseMood, moodAsked, moodFit, moodLabel, moodLean, musicVolume, pickTrack, windowLufs, type LibTrack, type MusicFeatures, type MusicMood } from '@shared/music-mood'
import type { RecentProject } from '@shared/ipc'
import { TransitionTypeSchema, type Project, type StickerPlace, type TransitionType } from '@shared/schema/project'
import type { TtsProvider } from '@shared/schema/settings'
import type { EditingStyle } from '@shared/schema/style'
import { REEL_TOPIC } from '@shared/templates/form'
import { presetOf } from '@shared/templates/presets'
import { wordingOn, type Wording } from '@shared/templates/wording'
import { costLine, pointsAsNews, scriptsIn, type PointKind, shareImages, TemplateJobSchema, templateLabel, withHookHeadline, type JobCosts, type JobPlan, type JobState, type JobStatus, type NewsParams, type PlanScript, type PointsParams, type TemplateJob, type TemplateJobInput } from '@shared/templates/job'
import { scriptSec, shortTitle } from '@shared/templates/own-script'
import { reelSfx, sfxAmount, type SfxTone } from '@shared/templates/sfx-plan'
import { textSec, textTiming } from '@shared/templates/text-form'
import { aboutMinutes, buildPart, SCAN_FROM, SCAN_TO, VIDEO_ALL, VIDEO_FROM } from '@shared/templates/progress'
import { noteByVideo } from '@shared/templates/variety'
import { estimateSpeechSec, readSec, sectionTiming, speechPace, speechTarget, type SectionTiming, type Span } from '@shared/templates/timing'
import type { VoiceEmotion } from '@shared/tts-voices'
import { localStamp } from '@shared/time'
import { coverName } from '@shared/cover'
import { thumbPath } from '@shared/thumbnail'
import type { TtsClient } from '../ai/providers/types'
import { UsageMeter } from '../brain/claude/client'
import { finishEdit } from '../brain/finish'
import { generateVoices } from '../brain/voice/generate'
import { ttsMediaEntry } from '../brain/voice/tts-stage'
import type { MotionAnalysis } from '../media/analyze'
import type { FfmpegBins } from '../media/ffmpeg'
import type { ProbeResult, SourceFilterItem } from '@shared/ipc'
import { fillMissing } from '../ai/fill-missing'
import type { FootageClient } from '../ai/providers/types'
import { batchPicks } from './batch-memory'
import { compactTitle } from './headline'
import { buildCatalog, EmptySourceError, type Catalog, type CatalogDeps } from './catalog'
import { applySourceFilter, offTopicCheck } from './source-filter'
import { writeNarration, writeNewsTakes } from './narration'
import { shownEntry, shownText, toSpoken } from './wording'
import { directEdit, type Directives } from './directives'
import { notesSfxRules } from '@shared/templates/sfx-cues'
import { pickSpeech, type BrainCache, type SpeechClip, type SpeechPlan } from './editor'
import type { Assigned, ClipInfo, ForcedHook } from './grid'
import { boxSubStyle, gossipStyle, pointSubStyle, redSubStyle, smallSubStyle, wordRevealSubs } from './look'
import { guessMood, musicPool, pickMusic, shortlist, type MusicBrief } from './music-director'
import { planNews, type NewsPlan, type NewsPlanInput, type PlannedCard, type PlannedInsert } from './news/plan'
import { planPoints } from './points/plan'
import { soundTone } from './points/sounds'
import { planText, textLines } from './points/text'
import { longestReel, planReel, reelTiming, type ReelCut } from './points/reel'
import { pickReels, type ReelSet } from './points/reel-ask'
import { liveTiming, planLive } from './points/live'
import { cutLive, type Listener, type LiveTake } from './points/live-cut'
import { applyStyle } from '../capcut/style'
import { hookShotOf, moodOfStyle, musicUnder, textLookOf, vibeOf, type CapcutStyle } from '@shared/capcut-style'
import { pointsNarration, writeScripts, type PointsScript } from './points/script'
import { nearPoints, supplyPoints, type Supply } from './points/supply'
import { POINT_INK } from '@shared/brain/graphics'
import { SUB_TONES } from '@shared/box-tones'

/** một hình đã lấy làm bìa: file gốc và giây trong file */
type CoverShot = { path: string; at: number }

export interface ExportRequest {
  project: Project
  projectFile: string
  outFile: string
  quality: TemplateJob['export']['quality']
  hardware: boolean
  signal: AbortSignal
  onProgress(p: number): void
}

export interface RunnerDeps {
  /** <userData>/jobs */
  dataDir: string
  /** thư mục voice AI dùng chung giữa các job (dùng lại câu đã đọc) */
  voiceDir: string
  bins: FfmpegBins
  probe(path: string): Promise<ProbeResult>
  motion(path: string): Promise<MotionAnalysis | null>
  /** chuyển động + lưới khung hình trong một lượt giải mã (tuỳ chọn) */
  motionSheet?: CatalogDeps['motionSheet']
  camera?: CatalogDeps['camera']
  /** (0.9.4) Mắt Thần cho cả loạt clip source (cache theo file) — thiếu = bỏ qua */
  eye?: CatalogDeps['eye']
  /** (0.9.4) điểm đã học từ những lần người dùng sửa video Mẫu nhanh (theo đường dẫn file nguồn) */
  prefs?(files: string[]): Promise<Map<string, { s: number; h: number }>>
  /** Claude (null = chưa kết nối) — model rẻ để xem khung hình */
  claude(): Promise<{ apiKey: string; model: string } | null>
  /** Claude làm «bộ não» biên tập (chọn lời, chọn nhạc, viết tít) — model chính trong Cài đặt AI; thiếu = dùng `claude` */
  brain?(): Promise<{ apiKey: string; model: string } | null>
  /** cache kết quả bộ não theo nội dung */
  brainCache?: BrainCache
  /** nghe lời nói một clip (whisper, cache) — null/thiếu = chưa cài nhận lời nói */
  asr?(path: string, signal: AbortSignal): Promise<TranscriptChunk[] | null>
  /** (0.17) nghe bản ghi dài để cắt livestream (null / thiếu = chưa cài bộ nghe) */
  listen?(): Promise<Listener | null>
  /** giọng AI: `voice` của job (bỏ trống = giọng trong Cài đặt) → client + cấu hình; ném lỗi rõ ràng nếu chưa dùng được */
  tts(voice?: TtsProvider): Promise<{ client: TtsClient; cfg: TtsProvider }>
  /** (0.16) giọng trong Cài đặt: job không chọn giọng thì tính độ dài lời theo giọng này */
  voice?(): Promise<TtsProvider>
  music: {
    /** kho nhạc đã quét (gắn mood) */
    library(): Promise<LibTrack[]>
    features(path: string): Promise<MusicFeatures>
    /** mood thiếu bài → tìm + tải nhạc cho phép dùng thương mại (null = tắt / không tìm được) */
    online?(mood: MusicMood, needSec: number, signal: AbortSignal): Promise<LibTrack[]>
    /** tìm + tải nhạc theo câu tìm Claude viết từ hook (gán mood `mood`) */
    search?(queries: string[], needSec: number, mood: MusicMood, signal: AbortSignal): Promise<LibTrack[]>
  }
  /** độ to (LUFS tích hợp) đoạn [from, to] giây của file — cân lời gốc ngang giọng AI (null = không đo được) */
  loudness?(path: string, from: number, to: number, signal: AbortSignal): Promise<number | null>
  /** `pick` = bài thu thứ mấy của loại tiếng này trong kho */
  sfx(id: string, pick?: number): Promise<string>
  style(id?: string): Promise<EditingStyle>
  brand(id?: string): Promise<BrandKit | null>
  /** thư mục chứa dự án (mỗi bản một thư mục con) */
  projectsDir(): Promise<string>
  /** thư mục xuất mặc định (~/Movies/CUKCUK) */
  outDir(): Promise<string>
  /** xuất MP4 không cần mở cửa sổ (chưa có = chỉ lưu dự án) */
  exportVideo?(r: ExportRequest): Promise<void>
  /** ảnh xem trước (vài khung ghép) từ MP4 đã xuất */
  preview?(videoFile: string, out: string): Promise<void>
  /** (0.9) thumbnail cho nền tảng: Claude chọn khung → AI vẽ lại (không chữ) → dán tít app vẽ; trả đường dẫn + cảnh báo */
  thumbnail?(r: { video: string; out: string; note: string; title: string; kicker?: string; project: Project; hookSec: number; signal: AbortSignal; meter?: UsageMeter }): Promise<{ path: string; warnings: string[]; imageUsd?: number; imageTokens?: number; redrawn?: boolean }>
  addRecent?(item: RecentProject): Promise<void>
  /** (0.10) «mẫu của tôi» theo mã (null = đã xoá) */
  capcutStyle?(id: string): Promise<CapcutStyle | null>
  /** (0.17) ảnh bìa lấy từ các cảnh của dự án vừa xếp, dán tít của chính video đó */
  cover?(r: { project: Project; projectFile: string; out: string; title: string; kicker?: string; /** (0.18) chỉ lấy khung đẹp, không dán tít */ plain?: boolean; taken: CoverShot[]; meter: UsageMeter; signal: AbortSignal }): Promise<{ path: string; shot: CoverShot }>
  /** (0.10) tạo dự án CapCut từ dự án vừa dựng (thiếu = máy không dùng được); `cover` = ảnh bìa đã làm */
  capcut?(project: Project, projectFile: string, cover?: string): Promise<{ name: string; folder: string; notes: string[] }>
  /** (0.17) chọn và đặt nhãn dán trong kho CapCut cho dự án vừa dựng; null = máy này chưa có nhãn nào app hiểu */
  stickers?(project: Project, projectFile: string, o: { tone: SfxTone; seed: number; signal: AbortSignal }): Promise<StickerPlace[] | null>
  /** (0.9) xoay thẳng clip quay nghiêng trong dự án vừa dựng (sửa tại chỗ) — trả tên file đã xoay */
  upright?(project: Project, projectDir: string): Promise<string[]>
  /**
   * (0.9) nguồn AI tạo cảnh thiếu theo ghi chú (Seedance / ảnh OpenAI) — null = chưa bật nguồn nào.
   * `maxAi` = trần số cảnh AI mỗi lần dựng (Cài đặt → Ảnh và nhạc)
   */
  aiFootage?(): Promise<{ footage: FootageClient[]; maxAi: number } | null>
  onEvent(state: JobState): void
  log?(msg: string): void
}

/** độ to nhắm cho lời gốc — ngang giọng AI đã chuẩn hoá (≈ −16 LUFS) */
export const SPEECH_LUFS = -16
/** hệ số âm lượng đưa một đoạn lời đo được `lufs` về SPEECH_LUFS (kẹp 0.25–2.5; đoạn quá nhỏ / không đo được → null = giữ nguyên) */
export function speechGain(lufs: number | null): number | null {
  if (lufs === null || !Number.isFinite(lufs) || lufs < -50) return null
  return Math.round(Math.min(2.5, Math.max(0.25, 10 ** ((SPEECH_LUFS - lufs) / 20))) * 100) / 100
}

const EMOTION_BY_MOOD: Record<MusicMood, Exclude<VoiceEmotion, 'auto'>> = { dramatic: 'dramatic', news: 'news', happy: 'excited', review: 'warm', daily: 'warm', calm: 'warm', epic: 'dramatic' }
/** (0.13) nói rõ bài nhạc lấy ở đâu */
const SOURCE_LABEL: Record<LibTrack['source'], string> = { capcut: 'kho CapCut', library: 'kho nhạc của app', folder: 'thư mục nhạc của bạn', openverse: 'nhạc tải từ Openverse' }
const safeName = (s: string): string => s.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Video'
const musicKey = (p: string): string => p.replace(/\\/g, '/').toLowerCase()
const newJobId = (): string => `job_${Date.now().toString(36)}${randomBytes(3).toString('hex')}`

interface Running {
  ctrl: AbortController
}

/** (0.14) lời và cảnh riêng của một video; các video đọc chung một bài thì dùng chung một cái */
interface Talk {
  p: NewsParams
  /** lời đọc sau câu mở đầu */
  narr: string
  cat: Catalog
  script?: PointsScript
  supply?: Supply
  /** nhãn và tít Claude viết riêng cho video này (Thời sự) */
  title?: { kicker?: string; headline?: string }
  /** (0.17) các đoạn nói thật cắt từ livestream */
  live?: LiveTake
  /** (0.18) bộ cảnh của video chỉ có nhạc */
  reel?: ReelCut[]
}

/** giọng đọc của một video + chữ hiện trên hình */
interface Voiced {
  hookEntry: MediaEntry
  bodyEntry: MediaEntry | null
  hookShown: string
  bodyShown: string
  shownP: NewsParams
  /** độ to của giọng, để cân nhạc */
  lufs: number | null
}

/** đang làm gì ở bước kịch bản (`n` = số kịch bản khác nhau) */
const scriptStep = (p: PointsParams, n: number, claude: boolean): string =>
  p.form === 'music' ? (!claude ? 'Đang chọn những khúc quay đẹp…' : n > 1 ? `Claude đang chọn cảnh cho ${n} video khác nhau…` : 'Claude đang chọn và xếp cảnh đẹp…') : p.form === 'text' ? (!claude || p.scripts?.length || (p.points.length && n < 2) ? 'Đang ghép cảnh cho từng câu chữ…' : n > 1 ? `Claude đang viết chữ cho ${n} video khác nhau…` : 'Claude đang viết chữ theo chủ đề và footage…') : !claude ? 'Đang ghép cảnh cho từng ý…' : p.scripts?.length || (p.points.length && n < 2) ? 'Claude đang ghép cảnh cho từng ý…' : n > 1 ? `Claude đang viết ${n} kịch bản khác nhau…` : 'Claude đang viết kịch bản theo chủ đề và footage…'

/** chuyện của video, để bỏ clip lạc đề. Video chỉ có nhạc mà không dặn muốn thấy gì thì clip nào cũng được (rỗng) */
const storyIn = (job: TemplateJob): string => {
  if (job.template.id === 'news') return job.template.params.hook.text
  const { hook, topic, form } = job.template.params
  return hook || (form === 'music' && topic === REEL_TOPIC ? '' : topic)
}

/** cùng bộ tham số Thời sự, đổi câu mở đầu và tít */
const withLine = (p: NewsParams, hook: string, headline?: string): NewsParams => ({ ...p, hook: { ...p.hook, text: hook, card: { ...p.hook.card, headline } } })

const NO_ASR = 'App chưa nghe được lời nói trong clip. Vào Cài đặt, mục AI, bấm cài ở phần «Nghe lời nói trong clip» (một lần, miễn phí) rồi dựng lại.'

const NOT_SENT = 'Chưa đưa được sang CapCut'
const notSent = (e: Error): string => `${NOT_SENT}: ${e.message.split('\n')[0].slice(0, 200)}`

export class JobQueue {
  private jobs = new Map<string, JobState>()
  private order: string[] = []
  private running: Running | null = null
  private runningId: string | null = null
  /** app đang tắt: không lưu trạng thái huỷ dở, không chạy job tiếp */
  private closing = false
  private waiters = new Map<string, Set<() => void>>()
  /** (0.16) lượt dựng người dùng vừa bấm «Cho app bấm lại» */
  private pressAgain = new Set<string>()
  /** (0.17) lượt đang được đưa lại sang CapCut */
  private sending = new Set<string>()
  private lastSave = new Map<string, number>()
  /** source đã hiểu gần nhất (theo thư mục) — job sau cùng source dùng lại ngay */
  private catalogs = new Map<string, { at: number; cat: Catalog }>()
  /** (0.9.4) catalog đang dựng — bước «Lọc source» và job cùng thư mục không đọc source hai lần */
  private building = new Map<string, Promise<Catalog>>()

  constructor(private deps: RunnerDeps) {}

  /** (0.16) giọng sẽ đọc video. Mỗi giọng nhanh chậm khác nhau nên phải biết trước khi viết lời, thì video mới vừa số giây đã đặt */
  private async reader(picked?: TtsProvider): Promise<TtsProvider | undefined> {
    return picked ?? (await this.deps.voice?.().catch(() => undefined))
  }

  /** (0.9.4) hiểu source (giữ 10 phút trong bộ nhớ, dùng chung giữa job và bước «Lọc source») */
  private async catalogFor(
    folders: string[],
    claude: { apiKey: string; model: string } | null,
    o: { meter: UsageMeter; tmpDir: string; /** (0.18) file người dùng đã bỏ */ drop?: string[]; /** (0.17) chỉ cần danh sách file, không xem hình */ light?: boolean; signal?: AbortSignal; say?(p: number, m: string): void; warn?(m: string): void },
  ): Promise<Catalog> {
    if (o.light) claude = null
    const catKey = [...folders].sort().join('|') + `|${o.light ? 'l' : claude ? 'c' : 'h'}` + [...(o.drop ?? [])].sort().map((f) => `|-${f}`).join('')
    const hit = this.catalogs.get(catKey)
    if (hit && Date.now() - hit.at < 10 * 60_000 && hit.cat.folders.every((f) => existsSync(f))) return hit.cat
    const run = this.building.get(catKey)
    if (run) {
      o.say?.(0.5, 'Đang đọc source…')
      try {
        return await run
      } catch (e) {
        // bên kia bị huỷ thì tự đọc tiếp, đừng hỏng theo
        if (o.signal?.aborted || e instanceof EmptySourceError) throw e
      }
    }
    const p = buildCatalog(folders, {
      bins: this.deps.bins,
      probe: this.deps.probe,
      motion: this.deps.motion,
      motionSheet: this.deps.motionSheet,
      camera: this.deps.camera,
      ...(o.drop?.length ? { drop: o.drop } : {}),
      ...(o.light ? { light: true } : { eye: this.deps.eye }),
      claude: claude ? { ...claude, meter: o.meter } : null,
      tmpDir: o.tmpDir,
      signal: o.signal,
      say: o.say,
      warn: o.warn,
    })
    this.building.set(catKey, p)
    try {
      const cat = await p
      this.catalogs.set(catKey, { at: Date.now(), cat })
      return cat
    } finally {
      this.building.delete(catKey)
    }
  }

  /**
   * (0.9.4) Bước «Lọc source» trên giao diện: hiểu source (dùng lại cho job ngay sau) → gợi ý file nên bỏ + lý do.
   * Có hook + Claude → thêm clip lạc đề. Kết quả theo thứ tự file trong source.
   */
  async filterSource(folders: string[], hook?: string, useClaude = true): Promise<SourceFilterItem[]> {
    const claude = useClaude ? await this.deps.claude() : null
    const meter = new UsageMeter()
    const tmpDir = join(this.deps.dataDir, `_filter-${Date.now().toString(36)}`)
    try {
      const cat = await this.catalogFor(folders, claude, { meter, tmpDir })
      const off =
        claude && hook?.trim()
          ? await offTopicCheck(cat.clips.map((c) => ({ id: c.id, name: c.name, subject: c.subject ?? '' })), hook, cat.topic, { claude: { ...claude, meter }, cache: this.deps.brainCache })
          : new Map<string, string>()
      return cat.verdicts.map((v, i) => {
        const c = cat.clips[i]
        const offWhy = v.keep ? off.get(v.id) : undefined
        return {
          path: v.path,
          name: v.name,
          kind: c?.kind ?? 'video',
          durationSec: Math.round((c?.durationSec ?? 0) * 10) / 10,
          keep: v.keep && !offWhy,
          why: offWhy ? `lạc đề: ${offWhy.slice(0, 80)}` : v.why,
          ...(v.note ? { note: v.note } : {}),
        }
      })
    } finally {
      await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  /**
   * (0.11) «Xem kế hoạch»: hiểu source → viết kịch bản → ghép cảnh cho từng ý, CHƯA dựng gì, không giọng, không ảnh AI. Kết quả đọc
   * source và kịch bản được nhớ nên bấm Dựng ngay sau đó dùng lại đúng kịch bản này, không tính tiền Claude lần nữa.
   */
  async preview(input: TemplateJobInput, o: { signal: AbortSignal; say(p: number, m: string): void }): Promise<JobPlan> {
    const job = TemplateJobSchema.parse(input)
    const pts = job.template.id === 'news' ? null : { kind: job.template.id, params: { ...job.template.params, voice: await this.reader(job.template.params.voice) } }
    const mine = await this.styleOf(job)
    const claude = job.useClaude ? await this.deps.claude() : null
    const brain = job.useClaude ? await (this.deps.brain ?? this.deps.claude)() : null
    const meter = new UsageMeter()
    const warnings: string[] = []
    const tmpDir = join(this.deps.dataDir, `_plan-${randomBytes(4).toString('hex')}`)
    const light = pts?.params.form === 'live'
    const reels = pts?.params.form === 'music'
    try {
      o.say(0.02, 'Đang đọc source…')
      const cat0 = await this.catalogFor(job.sourceFolders, claude, { meter, tmpDir, drop: job.dropFiles, signal: o.signal, ...(light ? { light } : { say: (p, m) => o.say(0.02 + p * 0.68, m) }), warn: (m) => warnings.push(m) }).catch((e: Error): Catalog => {
        if (!pts || light || reels || !(e instanceof EmptySourceError)) throw e
        warnings.push(job.dropFiles?.length ? e.message : 'Thư mục source không có video / ảnh nào.')
        return emptyCatalog(job.sourceFolders)
      })
      if (o.signal.aborted) throw new Error('Đã huỷ')
      if (pts && light) {
        const got = await this.liveCut(job, pts.params, cat0, { claude: brain ? { ...brain, meter } : null, signal: o.signal, guide: mine?.guide, quick: true }, {
          hear: (x, m, left) => o.say(0.03 + 0.72 * x, left > 40 ? `${m}, còn ${aboutMinutes(left)}` : m),
          pick: (x, m) => o.say(0.76 + 0.24 * x, `${m}…`),
        })
        return planOf(got.cat, got.scripts, 'off', meter.usd, [...warnings, ...got.warnings], 'reuse', undefined, 'live')
      }
      o.say(0.72, 'Đang lọc clip không hợp…')
      const { cat, warning } = await this.pickSource(job, cat0, storyIn(job), claude ? { ...claude, meter } : null, o.signal)
      if (warning) warnings.push(warning)
      if (pts && reels) {
        o.say(0.78, scriptStep(pts.params, job.count, Boolean(brain)))
        const set = await this.reelsFor(pts.kind, pts.params, job.count, cat, mine, { claude: brain ? { ...brain, meter } : null, signal: o.signal })
        return planOf(cat, set.scripts, 'off', meter.usd, [...warnings, ...set.warnings], 'reuse', undefined, 'music')
      }
      let scripts: PointsScript[] = []
      if (pts) {
        o.say(0.78, scriptStep(pts.params, scriptsIn(job), Boolean(brain)))
        const set = await writeScripts(pts.kind, pts.params, job.count, cat.clips, cat.topic, { claude: brain ? { ...brain, meter } : null, ...(this.deps.brainCache ? { cache: this.deps.brainCache } : {}), signal: o.signal, ...(mine?.guide ? { guide: mine.guide } : {}) })
        scripts = set.scripts
        warnings.push(...set.warnings)
      }
      return planOf(cat, scripts, pts?.params.illustrate ?? 'off', meter.usd, warnings, pts?.params.missing, pts?.params.voice, pts?.params.form)
    } finally {
      await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  /** (0.17) cắt livestream: bỏ file người dùng bỏ chọn, rồi nghe, chọn đoạn, nghe kỹ lại */
  private async liveCut(job: TemplateJob, params: PointsParams, cat0: Catalog, o: { claude: { apiKey: string; model: string; meter: UsageMeter } | null; signal: AbortSignal; guide?: string[]; quick?: boolean }, say: Parameters<typeof cutLive>[4]) {
    const ear = await this.deps.listen?.()
    if (!ear) throw new Error(NO_ASR)
    const { cat } = applySourceFilter(cat0, { exclude: job.excludeFiles ?? [] })
    const got = await cutLive(cat, params, job.count, { ...o, ear, ...(this.deps.brainCache ? { cache: this.deps.brainCache } : {}), ...(this.deps.loudness ? { loudness: this.deps.loudness } : {}) }, say)
    return { cat, ...got }
  }

  /** mẫu đã chọn: mẫu người dùng dạy, (0.18) hoặc mẫu có sẵn. null = không chọn, hoặc đã xoá */
  private async styleOf(job: TemplateJob): Promise<CapcutStyle | null> {
    const id = job.capcut?.style
    if (!id) return null
    return (await this.deps.capcutStyle?.(id).catch(() => null)) ?? presetOf(id)?.style ?? null
  }

  /** (0.18) bộ cảnh cho từng video chỉ có nhạc: lúc xem trước và lúc dựng ra cùng một bộ */
  private reelsFor(kind: PointKind, p: PointsParams, count: number, cat: Catalog, mine: CapcutStyle | null, o: { claude: { apiKey: string; model: string; meter: UsageMeter } | null; signal: AbortSignal; used?: Map<string, number>; opened?: Set<string> }): Promise<ReelSet> {
    return pickReels(kind, p, count, cat.clips, cat.topic, { ...o, ...(this.deps.brainCache ? { cache: this.deps.brainCache } : {}), ...(mine?.guide ? { guide: mine.guide } : {}), ...(mine ? { shotSec: mine.shotSec } : {}) })
  }

  /** lọc source + điểm đã học — dùng chung cho lúc dựng và «Xem kế hoạch» để hai bên ra cùng một kịch bản */
  private async pickSource(job: TemplateJob, cat0: Catalog, hook: string, claude: { apiKey: string; model: string; meter: UsageMeter } | null, signal: AbortSignal): Promise<{ cat: Catalog; warning?: string; learned: number }> {
    const keep = job.template.id === 'news' && job.template.params.hook.clip.mode === 'file' ? [job.template.params.hook.clip.path] : []
    // (0.15) clip hợp với chủ đề riêng của một video nào đó thì không phải lạc đề
    const about = [hook, ...(job.template.params.topics ?? [])].filter((x) => x.trim()).join('. ')
    const [offTopic, prefs] = await Promise.all([
      claude && !job.excludeFiles && hook.trim()
        ? offTopicCheck(cat0.clips.map((c) => ({ id: c.id, name: c.name, subject: c.subject ?? '' })), about, cat0.topic, { claude, cache: this.deps.brainCache, signal })
        : Promise.resolve(new Map<string, string>()),
      this.deps.prefs ? this.deps.prefs(cat0.media.map((m) => m.path)).catch(() => new Map<string, { s: number; h: number }>()) : Promise.resolve(new Map<string, { s: number; h: number }>()),
    ])
    const f = applySourceFilter(cat0, { exclude: job.excludeFiles, offTopic, prefs, keep })
    return { cat: f.cat, ...(f.warning ? { warning: f.warning } : {}), learned: prefs.size }
  }

  /** Đọc job đã lưu; job đang chạy dở khi app tắt → xếp hàng lại */
  async init(): Promise<void> {
    await mkdir(this.deps.dataDir, { recursive: true })
    const dirs = await readdir(this.deps.dataDir).catch(() => [] as string[])
    const loaded: JobState[] = []
    for (const d of dirs) {
      try {
        const s = JSON.parse(await readFile(join(this.deps.dataDir, d, 'job.json'), 'utf8')) as JobState
        if (!s?.id || !s.job) continue
        if (s.status === 'running') Object.assign(s, { status: 'queued' as JobStatus, stage: 'queued', message: 'Chạy lại sau khi app mở lại', progress: 0, need: undefined })
        loaded.push(s)
      } catch {
        // job hỏng → bỏ qua
      }
    }
    loaded.sort((a, b) => a.createdAt - b.createdAt)
    for (const s of loaded) {
      this.jobs.set(s.id, s)
      this.order.push(s.id)
    }
    this.pump()
  }

  submit(input: TemplateJobInput): JobState {
    const job = TemplateJobSchema.parse(input)
    const id = newJobId()
    const s: JobState = {
      id,
      job: { ...job, seed: job.seed ?? Math.floor(Math.random() * 1e9) },
      status: 'queued',
      progress: 0,
      stage: 'queued',
      message: this.running ? 'Đang chờ lượt trước dựng xong' : 'Bắt đầu…',
      variants: Array.from({ length: job.count }, (_, i) => ({ index: i + 1, status: 'queued' as JobStatus, warnings: [] })),
      createdAt: Date.now(),
    }
    this.jobs.set(id, s)
    this.order.push(id)
    void this.save(s, true).catch(() => undefined)
    this.emit(s)
    this.pump()
    return s
  }

  get(id: string): JobState | undefined {
    return this.jobs.get(id)
  }

  list(limit = 20): JobState[] {
    return [...this.order]
      .reverse()
      .slice(0, limit)
      .map((id) => this.jobs.get(id)!)
      .filter(Boolean)
  }

  /**
   * App tắt: dừng job đang chạy (tín hiệu huỷ giết ffmpeg / whisper con — Windows không tự giết tiến trình con khi app thoát,
   * mở lại app thì hai bộ cùng chạy, tranh RAM và khoá file) nhưng giữ trên đĩa trạng thái «đang chạy» để lần mở sau chạy lại.
   */
  shutdown(): void {
    this.closing = true
    this.running?.ctrl.abort()
  }

  /** Huỷ job (đang chạy → dừng ngay; đang chờ → bỏ) */
  cancel(id: string): boolean {
    const s = this.jobs.get(id)
    if (!s || s.status === 'done' || s.status === 'error' || s.status === 'cancelled') return false
    if (this.runningId === id) this.running?.ctrl.abort()
    else this.finishState(s, 'cancelled', 'Đã huỷ')
    return true
  }

  /** (0.16) «Cho app bấm lại»: app thử tự tạo giọng trong CapCut lần nữa. false = không còn đứng ở bước đó */
  retryVoice(id: string): boolean {
    const s = this.jobs.get(id)
    const n = s?.need
    if (!s || !n || this.runningId !== id || n.kind === 'hands' || !n.retry) return false
    this.pressAgain.add(id)
    this.update(s, { message: n.kind === 'open' ? 'App đang đóng dự án trong CapCut, rời chuột ra nhé…' : 'App sắp bấm lại trong CapCut, rời chuột ra nhé…', need: { kind: 'hands', project: n.project, ...(n.voice ? { voice: n.voice } : {}) } })
    return true
  }

  /** (0.17) lượt đã xong mà có video chưa sang được CapCut (chưa cài, đang cập nhật, ổ đĩa đầy…): đưa lại, khỏi dựng lại từ đầu */
  async toCapcut(id: string): Promise<boolean> {
    const s = this.jobs.get(id)
    const send = this.deps.capcut
    const left = s?.status === 'done' ? s.variants.filter((v) => v.status === 'done' && v.projectFile && !v.capcut) : []
    if (!s || !send || !left.length || this.sending.has(id)) return false
    this.sending.add(id)
    let bad: Error | null = null
    for (const v of left) {
      v.warnings = v.warnings.filter((w) => !w.startsWith(NOT_SENT))
      try {
        const r = await send(JSON.parse(await readFile(v.projectFile!, 'utf8')) as Project, v.projectFile!, v.thumbnailFile)
        v.capcut = { name: r.name, folder: r.folder, notes: r.notes }
      } catch (e) {
        bad = e as Error
        v.warnings.push(notSent(bad))
      }
    }
    this.sending.delete(id)
    this.update(s, {}, true)
    if (bad && left.every((v) => !v.capcut)) throw bad
    return true
  }

  /** Xoá job đã kết thúc khỏi danh sách (video/dự án đã xuất giữ nguyên) */
  async remove(id: string): Promise<boolean> {
    const s = this.jobs.get(id)
    if (!s || s.status === 'running' || s.status === 'queued') return false
    this.jobs.delete(id)
    this.order = this.order.filter((x) => x !== id)
    this.lastSave.delete(id)
    await rm(join(this.deps.dataDir, id), { recursive: true, force: true }).catch(() => undefined)
    return true
  }

  /** Chờ (tối đa waitSec) tới khi job xong hoặc có thay đổi đáng kể — cho Claude hỏi trạng thái kiểu long-poll */
  async waitFor(id: string, waitSec: number): Promise<JobState> {
    const s = this.jobs.get(id)
    if (!s) throw new Error(`Không có job ${id}`)
    if (waitSec <= 0 || s.status === 'done' || s.status === 'error' || s.status === 'cancelled') return s
    const done0 = s.variants.filter((v) => v.status === 'done').length
    await new Promise<void>((res) => {
      const set = this.waiters.get(id) ?? new Set()
      const timer = setTimeout(finish, waitSec * 1000)
      function finish(): void {
        clearTimeout(timer)
        set.delete(check)
        res()
      }
      const check = (): void => {
        const cur = this.jobs.get(id)!
        if (cur.status === 'done' || cur.status === 'error' || cur.status === 'cancelled' || cur.variants.filter((v) => v.status === 'done').length > done0) finish()
      }
      set.add(check)
      this.waiters.set(id, set)
    })
    return this.jobs.get(id)!
  }

  get busy(): { running: number; queued: number } {
    const all = [...this.jobs.values()]
    return { running: all.filter((s) => s.status === 'running').length, queued: all.filter((s) => s.status === 'queued').length }
  }

  // ───────── nội bộ ─────────

  private emit(s: JobState): void {
    this.deps.onEvent(structuredClone(s))
    for (const w of this.waiters.get(s.id) ?? []) w()
  }

  private async save(s: JobState, force = false): Promise<void> {
    if (this.closing) return
    const now = Date.now()
    if (!force && now - (this.lastSave.get(s.id) ?? 0) < 1500) return
    this.lastSave.set(s.id, now)
    const dir = join(this.deps.dataDir, s.id)
    await mkdir(dir, { recursive: true })
    const f = join(dir, 'job.json')
    // tên tạm riêng từng lần ghi: hai lần lưu chồng nhau không giật mất file tạm của nhau
    const tmp = `${f}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`
    await writeFile(tmp, JSON.stringify(s, null, 2))
    await renameRetry(tmp, f)
  }

  private update(s: JobState, patch: Partial<JobState>, force = false): void {
    Object.assign(s, patch)
    void this.save(s, force).catch(() => undefined)
    this.emit(s)
  }

  private finishState(s: JobState, status: JobStatus, message: string, error?: string): void {
    for (const v of s.variants) if (v.status === 'queued' || v.status === 'running') v.status = status === 'done' ? 'error' : status
    this.pressAgain.delete(s.id)
    this.update(s, { status, message, stage: status, need: undefined, finishedAt: Date.now(), ...(status === 'done' ? { progress: 1 } : {}), ...(error ? { error } : {}) }, true)
  }

  /**
   * (0.9.4) file giọng thu sẵn cho lời thân → mục media «voice»: nghe lại bằng whisper để phụ đề khớp từng chữ; chưa cài
   * whisper thì rải chữ người dùng gõ đều theo độ dài file (báo rõ có thể lệch nhịp)
   */
  private async recordedVoice(path: string, typed: string, signal: AbortSignal, warnings: string[]): Promise<MediaEntry> {
    if (!existsSync(path)) throw new Error(`Không thấy file giọng thu sẵn «${basename(path)}» — file bị dời hoặc xoá?`)
    const pr = await this.deps.probe(path)
    const dur = (pr.meta.duration ?? 0) / 1e6
    if (!pr.meta.hasAudio || dur < 0.5) throw new Error(`File «${basename(path)}» không có tiếng để làm giọng lời thân.`)
    let tr: TranscriptChunk[] | null = null
    if (this.deps.asr) {
      try {
        tr = await this.deps.asr(path, signal)
      } catch (e) {
        if (signal.aborted) throw e
        warnings.push(`Không nghe được lời trong «${basename(path)}»: ${(e as Error).message.split('\n')[0].slice(0, 120)}`)
      }
    }
    let chunk: TranscriptChunk
    if (tr?.length) {
      const words = tr.flatMap((c) => (c.words.length ? c.words : spreadWords(c.text, c.in, c.out)))
      chunk = { in: tr[0].in, out: tr[tr.length - 1].out, text: tr.map((c) => c.text.trim()).join(' ').trim(), words, flags: [] }
    } else {
      const t = typed.trim()
      if (t) warnings.push('Chưa cài bộ nghe lời nói nên phụ đề của giọng thu sẵn được rải đều theo lời bạn gõ, có thể lệch nhịp. Cài ở Cài đặt, mục AI.')
      else warnings.push('Chưa cài nhận lời nói (whisper) và chưa gõ lời cho giọng thu sẵn — video không có phụ đề phần thân.')
      chunk = { in: 0, out: dur, text: t, words: t ? spreadWords(t, 0.15, Math.max(0.3, dur - 0.15)) : [], flags: [] }
    }
    return {
      id: `vf${hashId(path)}`,
      path,
      name: basename(path),
      kind: 'audio',
      role: 'voice',
      roleWhy: 'giọng thu sẵn người dùng nhập',
      durationSec: dur,
      hasAudio: true,
      codes: [],
      description: chunk.text.slice(0, 200),
      transcript: [chunk],
    }
  }

  /** (0.14) giọng đọc cho mọi video của lượt, tạo trong một lần: CapCut chỉ phải mở và bấm một lần. Video nào hỏng giọng thì chỗ đó là null */
  private async readAll(
    s: JobState,
    job: TemplateJob,
    p: NewsParams,
    talks: Talk[],
    o: { moods: MusicMood[]; wd: Wording | undefined; recBody: MediaEntry | null; signal: AbortSignal; say(p: number, stage: string, m: string): void; warnings: string[] },
  ): Promise<{ voiced: (Voiced | null)[]; error: string }> {
    const { moods, wd, recBody, signal, say, warnings } = o
    say(0.38, 'voice', 'Đang tạo voice AI…')
    const { client, cfg } = await this.deps.tts(p.hook.voice)
    // giọng AI chỉ đọc lời thân khi KHÔNG có file giọng thu sẵn
    const aiBody = p.body.form === 'voice' && !p.body.voiceFile
    // (0.9.5) lưu ý giọng đọc: «9k» → «9 nghìn», luật người dùng ghi — chữ trên màn hình vẫn như đã gõ
    const spoken = talks.map((t) => ({ hook: toSpoken(t.p.hook.text, wd), body: toSpoken(aiBody ? t.narr : '', wd) }))
    const swaps = spoken.flatMap((x) => [...x.hook.swaps, ...x.body.swaps])
    if (swaps.length) this.deps.log?.(`[job ${s.id}] giọng đọc đổi ${swaps.length} chỗ: ${swaps.map((x) => `${x.written} → ${x.spoken}`).join('; ').slice(0, 200)}`)
    // (0.14) lời của mọi video tạo trong một lượt: CapCut chỉ phải mở và bấm một lần
    const lines = spoken.flatMap((x, i) => {
      const n = i ? `-${i + 1}` : ''
      const emotion: VoiceEmotion = p.hook.emotion === 'auto' ? EMOTION_BY_MOOD[moods[i]] : p.hook.emotion
      return [
        { text: x.hook.text, lineId: `hook${n}`, scene: `hook${n}`, emotion, ...(x.body.text ? { nextText: x.body.text.slice(0, 300) } : {}) },
        ...(x.body.text ? [{ text: x.body.text, lineId: `body${n}`, scene: `body${n}`, emotion, previousText: x.hook.text }] : []),
      ]
    })
    // (0.10) giọng CapCut: chờ người dùng tạo giọng trong CapCut rồi đi tiếp
    await client.prepare?.([...new Set(lines.map((l) => l.text))], {
      name: job.name?.trim() || p.hook.text.slice(0, 40),
      signal,
      say: (m) => say(0.38, 'voice', m),
      need: (n) => this.update(s, { need: n ?? undefined }, true),
      again: () => this.pressAgain.delete(s.id),
    })
    warnings.push(...(client.notes ?? []))
    const vr = await generateVoices(lines, { dir: this.deps.voiceDir, tts: client, cfg, bins: this.deps.bins, sameVoiceOnly: true, keepOld: true, force: client.fresh ?? false, signal })
    const voiceOf = (id: string): (typeof vr.items)[number] | undefined => vr.items[lines.findIndex((l) => l.lineId === id)]
    const voiced = await Promise.all(
      talks.map(async (t, i): Promise<Voiced | null> => {
        const n = i ? `-${i + 1}` : ''
        const { hook, body } = spoken[i]
        const [hookItem, bodyItem] = [voiceOf(`hook${n}`), body.text ? voiceOf(`body${n}`) : undefined]
        if (!hookItem || (body.text && !bodyItem)) return null
        // chữ hiện (phụ đề, mốc từng chữ) theo lưu ý chữ: gộp lại chỗ đổi khi đọc, giá gọn / che giá, luật chữ
        const hookEntry = shownEntry(ttsMediaEntry(this.deps.voiceDir, hookItem), wd, hook.swaps)
        const bodyEntry = recBody ? shownEntry(recBody, wd) : bodyItem ? shownEntry(ttsMediaEntry(this.deps.voiceDir, bodyItem), wd, body.swaps) : null
        return {
          hookEntry,
          bodyEntry,
          hookShown: shownText(t.p.hook.text, wd),
          // giọng thu sẵn: phụ đề theo lời người dùng gõ (đúng chính tả) nếu có, mốc từng chữ theo lời nghe được
          bodyShown: shownText(p.body.form === 'voice' ? t.narr : '', wd),
          // chữ thân / CTA người dùng gõ → chữ hiện (tít đã áp ở `card`)
          shownP: wd ? { ...t.p, texts: { ...t.p.texts, lines: t.p.texts.lines.map((x) => shownText(x, wd)) }, cta: { ...t.p.cta, ...(t.p.cta.text ? { text: shownText(t.p.cta.text, wd) } : {}) } } : t.p,
          // (0.13) giọng CapCut và giọng Vbee to nhỏ khác nhau → đo một lần để cân nhạc
          lufs: job.template.id !== 'news' && bodyEntry && this.deps.loudness ? await this.deps.loudness(bodyEntry.path, 0, Math.min(60, bodyEntry.durationSec ?? 60), signal).catch(() => null) : null,
        }
      }),
    )
    if (!voiced.some(Boolean)) throw new Error(`Không tạo được voice ${vr.items[0] ? 'lời thân' : 'hook'}: ${vr.errors[0] ?? 'lỗi giọng AI'}`)
    return { voiced, error: vr.errors[0] ?? 'lỗi giọng AI' }
  }

  private pump(): void {
    if (this.running || this.closing) return
    const next = this.order.map((id) => this.jobs.get(id)!).find((s) => s?.status === 'queued')
    if (!next) return
    const ctrl = new AbortController()
    this.running = { ctrl }
    this.runningId = next.id
    void this.run(next, ctrl.signal)
      .catch((e: Error) => {
        if (this.closing) return
        if (ctrl.signal.aborted) this.finishState(next, 'cancelled', 'Đã huỷ')
        else this.finishState(next, 'error', e.message.split('\n')[0].slice(0, 300), e.message.slice(0, 2000))
        this.deps.log?.(`[job ${next.id}] ${e.stack ?? e.message}`)
      })
      .finally(() => {
        this.running = null
        this.runningId = null
        this.pump()
      })
  }

  private async run(s: JobState, signal: AbortSignal): Promise<void> {
    const job = s.job
    // (0.9.5) «tít giống lời hook» → tít = lời hook của video này
    // (0.10) Kiến thức / Beauty: kịch bản theo ý viết xong (sau khi hiểu source) thì đổi ra tham số dạng «nhạc + giọng AI
    // đọc tiếp» → các bước giọng, nhạc, xuất bên dưới dùng chung; trước đó tạm lấy chủ đề làm lời mở đầu
    const pts = job.template.id === 'news' ? null : { kind: job.template.id, params: { ...job.template.params, voice: await this.reader(job.template.params.voice) } }
    const mine = await this.styleOf(job)
    const mineMusic = new Set((mine?.music ?? []).map((m) => musicKey(m.path)))
    // (0.13) kiểu chữ: hộp như «Mẫu nhanh» / gọn / theo mẫu đã học
    const look = pts ? textLookOf(pts.params.textLook, pts.kind, mine) : null
    // (0.18) mẫu có sẵn: bộ màu của hộp tít và vài kiểu chuyển cảnh riêng
    const boxTone = mine?.tone ? { tone: mine.tone } : {}
    const moves = (mine?.moves ?? []).filter((x): x is TransitionType => TransitionTypeSchema.safeParse(x).success)
    // (0.17) chỉ nhạc và chữ: không tạo giọng, nhịp do nhạc dẫn
    const textOnly = pts?.params.form === 'text'
    // (0.17) cắt livestream: tiếng là lời thật trong clip, không tạo giọng
    const liveOnly = pts?.params.form === 'live'
    // (0.18) chỉ có nhạc: không giọng, không chữ, hình tự kể
    const reelOnly = pts?.params.form === 'music'
    let p: NewsParams = job.template.id === 'news' ? withHookHeadline(job.template.params) : pointsAsNews(job.template.params, { hook: job.template.params.hook || job.template.params.topic, narration: '' })
    // (0.9.5) lưu ý chữ & giọng đọc (không bật gì → undefined, mọi bước giữ nguyên như cũ)
    const wd = wordingOn(p.wording) ? p.wording : undefined
    const timings: Record<string, number> = {}
    let mark = Date.now()
    const lap = (k: string): void => {
      timings[k] = Math.round((Date.now() - mark) / 100) / 10
      mark = Date.now()
    }
    const check = (): void => {
      if (signal.aborted) throw new Error('Đã huỷ')
    }
    const meter = new UsageMeter()
    const warnings: string[] = []
    if (job.capcut?.style && !mine) warnings.push('Không còn «mẫu của tôi» đã chọn (đã xoá?) nên dựng theo mẫu gốc.')
    // (0.9.6) lượt «mỗi video một hook»: những gì các video khác của lượt đã chọn (cảnh, mở đầu, lời, nhạc) → video này né
    const mem = batchPicks(s, this.jobs.values())
    if (mem.videos) this.deps.log?.(`[job ${s.id}] lượt ${job.batch?.id}: né ${mem.moments.size} cảnh, ${mem.hooks.length} cảnh mở đầu, ${mem.speech.length} đoạn lời, ${mem.tracks.size} bài nhạc của ${mem.videos} video khác`)
    const say = (progress: number, stage: string, message: string): void => this.update(s, { progress: Math.max(s.progress, Math.min(0.999, progress)), stage, message, costUsd: meter.usd || undefined, timings })
    this.update(s, { status: 'running', startedAt: Date.now(), stage: 'source', message: 'Đang đọc source…', progress: 0.01 }, true)

    // ── 1. SOURCE: hiểu một lần cho cả mẻ ──
    const claude = job.useClaude ? await this.deps.claude() : null
    const cat0 = await this.catalogFor(job.sourceFolders, claude, {
      meter,
      tmpDir: join(this.deps.dataDir, s.id, 'tmp'),
      drop: job.dropFiles,
      signal,
      ...(liveOnly ? { light: true } : { say: (pr, m) => say(SCAN_FROM + pr * (SCAN_TO - SCAN_FROM), 'source', m) }),
      warn: (m) => warnings.push(m),
    }).catch((e: Error): Catalog => {
      // mẫu theo ý: thư mục trống vẫn dựng được bằng thẻ chữ / cảnh AI
      if (!pts || liveOnly || reelOnly || !(e instanceof EmptySourceError)) throw e
      warnings.push('Thư mục source không có video / ảnh nào → dựng bằng thẻ chữ. Thêm footage để video thật hơn.')
      return emptyCatalog(job.sourceFolders)
    })
    if (job.useClaude && !claude && !liveOnly) warnings.push('Chưa kết nối Claude → chọn khoảnh khắc theo chuyển động hình (kết nối Claude để AI xem và hiểu từng clip).')
    // (0.9.4) LỌC SOURCE + ĐIỂM ĐÃ HỌC: clip hỏng / đã dựng sẵn / trùng cảnh / lạc đề (hoặc người dùng bỏ chọn ở bước
    // «Lọc source») không dùng; clip người dùng hay bỏ / hay chèn ở lần sửa trước được chấm lại khi chọn cảnh
    if (!liveOnly) say(SCAN_TO, 'source', job.excludeFiles ? 'Áp danh sách lọc source…' : claude && storyIn(job).trim() ? 'Lọc source: Claude soát clip lạc đề…' : 'Đang lọc source…')
    const picked = liveOnly ? { cat: cat0, learned: 0, warning: '' } : await this.pickSource(job, cat0, storyIn(job), claude ? { ...claude, meter } : null, signal)
    const cat = picked.cat
    if (picked.warning) warnings.push(picked.warning)
    if (picked.learned) this.deps.log?.(`[job ${s.id}] đã học từ lần sửa trước: ${picked.learned} clip có điểm riêng`)
    lap('source')
    check()

    // ── 2. LỜI NÓI CỦA MẪU (thân «giọng của mẫu»): nghe từng clip có tiếng (whisper, cache) ──
    let speechPlan: SpeechPlan | null = null
    const speechMedia = new Map<string, MediaEntry>()
    const brainCfg = job.useClaude ? await (this.deps.brain ?? this.deps.claude)() : null
    const brainC = brainCfg ? { ...brainCfg, meter } : null
    // ── (0.10) KỊCH BẢN THEO Ý: viết / ghép clip cho từng ý → bù cảnh thiếu (thẻ chữ, hoặc AI nếu người dùng chọn) ──
    // (0.14) dựng nhiều video thì mỗi video một kịch bản, kéo theo giọng đọc, tít và cảnh riêng
    let talks: Talk[] = []
    let ownMusic: MediaEntry[] = []
    if (pts && liveOnly) {
      let heard = false
      const got = await this.liveCut(job, pts.params, cat, { claude: brainC, signal, guide: mine?.guide }, {
        hear: (x, m, left) => {
          s.heardAt = Date.now() + left * 1000
          say(0.03 + 0.26 * x, 'speech', m)
        },
        pick: (x, m, left) => {
          if (!heard) lap('listen')
          heard = true
          if (left) s.heardAt = Date.now() + left * 1000
          else delete s.heardAt
          say(0.3 + 0.055 * x, 'brain', `${m}…`)
        },
      })
      delete s.heardAt
      this.update(s, { plan: planOf(got.cat, got.scripts, 'off', meter.usd, [], 'reuse', undefined, 'live') }, true)
      warnings.push(...got.warnings)
      if (got.takes.length < job.count) warnings.push(`Lời trong source chỉ đủ cho ${got.takes.length} video khác nhau, nên app dựng ${got.takes.length} thay vì ${job.count}.`)
      talks = got.takes.map((live, i): Talk => {
        const script = got.scripts[i]
        const narr = script.points.map((x) => x.say).join(' ') || script.hook
        this.deps.log?.(`[job ${s.id}] đoạn ${i + 1} (${live.moment.by}, ${live.moment.about}): ${live.moment.segments.map((x) => `${x.in.toFixed(1)}-${x.out.toFixed(1)} ${x.shown ?? x.text}`).join(' | ')}`)
        return { p: pointsAsNews(pts.params, { hook: script.hook, narration: narr }), narr, cat: got.cat, script, live }
      })
    } else if (pts && reelOnly) {
      say(0.3, 'brain', scriptStep(pts.params, job.count, Boolean(brainC)))
      const set = await this.reelsFor(pts.kind, pts.params, job.count, cat, mine, { claude: brainC, signal, used: mem.moments, opened: mem.hookClips })
      this.update(s, { plan: planOf(cat, set.scripts, 'off', meter.usd, [], 'reuse', undefined, 'music') }, true)
      warnings.push(...set.warnings)
      set.reels.forEach((x, i) => this.deps.log?.(`[job ${s.id}] bộ cảnh ${i + 1} (${set.scripts[i].by}, ${set.scripts[i].hook}): ${x.map((c) => `${c.clip.name} ${c.from.toFixed(1)}-${c.to.toFixed(1)}${c.slow ? ' chậm' : ''}${c.long ? ' lâu' : ''}`).join(' | ')}`))
      talks = set.scripts.map((script, i): Talk => ({ p: pointsAsNews(pts.params, { hook: script.hook, narration: script.hook }), narr: '', cat, script, reel: set.reels[i] }))
    } else if (pts) {
      say(0.3, 'brain', scriptStep(pts.params, scriptsIn(job), Boolean(brainC)))
      const set = await writeScripts(pts.kind, pts.params, job.count, cat.clips, cat.topic, { claude: brainC, ...(this.deps.brainCache ? { cache: this.deps.brainCache } : {}), signal, ...(mine?.guide ? { guide: mine.guide } : {}) })
      this.update(s, { plan: planOf(cat, set.scripts, pts.params.illustrate, meter.usd, [], pts.params.missing, pts.params.voice, pts.params.form) }, true)
      warnings.push(...set.warnings)
      set.scripts.forEach((x, i) => this.deps.log?.(`[job ${s.id}] kịch bản ${i + 1} (${[x.by, x.about, x.angle].filter(Boolean).join(', ')}): ${x.hook} | ${x.points.map((y) => `${y.title}: ${y.say}`).join(' | ')} | ${x.ending}`))
      check()
      const paid = pts.params.missing === 'ai' || pts.params.illustrate !== 'off'
      const maker = paid && this.deps.aiFootage ? await this.deps.aiFootage().catch(() => null) : null
      const stylePrompt = paid ? (await this.deps.style(job.styleId)).footage.generationStyle : ''
      const draw = shareImages(pts.params.illustrate, set.scripts)
      // trần cảnh AI tính cho cả lượt dựng
      let scenes = maker?.maxAi ?? 0
      for (const [i, script] of set.scripts.entries()) {
        // các video trước đã vẽ hết trần thì video này dùng thẻ chữ, khỏi báo «đã chạm trần» lần nữa
        const missing = i > 0 && pts.params.missing === 'ai' && maker && scenes <= 0 ? 'card' : pts.params.missing
        const supply = await supplyPoints(pts.kind, missing, script.points, cat.clips.some((c) => !c.unusable), job.aspect, {
          dataDir: this.deps.dataDir,
          probe: this.deps.probe,
          ai: maker && { ...maker, maxAi: scenes },
          stylePrompt,
          signal,
          say: (m) => say(0.33, 'footage', set.scripts.length > 1 ? `Video ${i + 1}: ${m}` : m),
        }, pts.params.illustrate, { draw: draw[i], ...(i ? { tag: `v${i + 1}` } : {}) })
        scenes -= supply.ai.scenes
        talks.push({
          p: pointsAsNews(pts.params, { hook: script.hook, narration: pointsNarration(script) }),
          narr: pointsNarration(script),
          cat: { ...cat, clips: [...cat.clips, ...supply.clips], media: [...cat.media, ...supply.media] },
          script,
          supply,
        })
      }
      warnings.push(
        ...noteByVideo(
          talks.map(({ supply: x }) => [
            ...x!.warnings,
            ...(x!.near.length ? [`${x!.near.length} ý không có cảnh quay đúng việc trong source → app lấy cảnh gần nhất: ${x!.near.map((i) => `«${x!.points[i].title}»`).join(', ')}.`] : []),
            ...(x!.cards ? [`${x!.cards} ý không có cảnh khớp trong source → app dùng thẻ chữ: ${x!.points.filter((y) => y.clipIds[0]?.startsWith('card')).map((y) => `«${y.title}»`).join(', ')}.`] : []),
          ]),
        ),
      )
    }
    if (pts) {
      p = talks[0].p
      // nhạc người dùng để sẵn trong thư mục → dùng luôn, có nhiều bài thì mỗi video một bài
      if (!p.musicPath) ownMusic = cat.audio.filter((m) => m.role === 'music').slice(0, job.count)
      if (ownMusic.length) warnings.push(`Dùng nhạc có sẵn trong thư mục: ${ownMusic.map((m) => `«${m.name}»`).join(', ')} — nhớ kiểm tra quyền dùng.`)
      lap('brain')
      check()
    }
    const userKicker = p.hook.card.kicker.trim()
    const needCard = (p.look === 'gossip' || p.newsbox.on) && !p.hook.card.headline?.trim()
    const notes = p.notes?.trim() || undefined
    const reader = await this.reader(p.hook.voice)
    const hookEst = readSec(p.hook.text, reader)
    // (0.15) chủ đề riêng từng video; các video đọc chung một bài thì không dùng được
    const topics = !pts && (job.count === 1 || scriptsIn(job) > 1) ? p.topics : undefined
    // (0.9.2) thân «giọng AI đọc tiếp» + «AI viết»: Claude viết lời thân theo hook + footage + ghi chú, đúng độ dài
    let narr = p.body.form === 'voice' ? p.body.narration : ''
    // (0.9.4) lời thân bằng file giọng thu sẵn → không cần giọng AI / Claude viết; đo độ dài để chọn nhạc đủ dài
    const voiceFile = p.body.form === 'voice' ? p.body.voiceFile : undefined
    // nghe file ngay từ đầu: Claude (chọn nhạc, đọc ghi chú, chọn chỗ SFX) cần biết lời trong file
    if (voiceFile) say(0.35, 'voice', 'Đang nghe file giọng thu sẵn…')
    const recBody = voiceFile ? await this.recordedVoice(voiceFile, narr, signal, warnings) : null
    const voiceFileSec = recBody?.durationSec ?? 0
    // lời người dùng gõ cho giọng thu sẵn để trống → dùng lời nghe được trong file
    if (recBody && !narr.trim()) narr = recBody.transcript?.[0]?.text ?? ''
    if (p.body.form === 'voice' && !narr && p.body.ai && !voiceFile) {
      if (!brainC) throw new Error('«AI viết lời thân» cần kết nối Claude (Cài đặt → AI) — hoặc chọn «Tự ghi» rồi gõ lời.')
      say(0.355, 'brain', 'Claude đang viết lời thân theo hook + footage…')
      const target = Math.max(6, (p.durationSec ?? 30) - hookEst - 0.95 - (p.cta.on ? 3 : 0))
      narr = await writeNarration(
        {
          hook: p.hook.text,
          ...(p.hook.card.headline?.trim() ? { headline: p.hook.card.headline.trim() } : {}),
          ...(notes ? { notes } : {}),
          ...(cat.topic ? { topic: cat.topic } : {}),
          ...(topics?.[0] ? { about: topics[0] } : {}),
          clips: cat.clips,
          targetSec: target,
          pace: speechPace(reader),
          ...(job.batch ? { variant: { index: job.batch.index, total: job.batch.total } } : {}),
        },
        { claude: brainC, ...(this.deps.brainCache ? { cache: this.deps.brainCache } : {}), signal },
      )
      this.deps.log?.(`[job ${s.id}] lời thân Claude viết (${narr.split(' ').length} chữ): ${narr}`)
      lap('brain')
      check()
    }
    if (!pts) {
      talks = [{ p, narr, cat }]
      if (p.body.form === 'voice' && scriptsIn(job) > 1) {
        const base = p
        if (p.scripts?.length) talks = p.scripts.slice(0, job.count).map((x) => ({ p: withHookHeadline(withLine(base, x.hook, x.headline)), narr: x.narration, cat }))
        else if (!brainC) warnings.push(`Chưa kết nối Claude nên ${job.count} video đọc chung một bài. Kết nối Claude để mỗi video một lời khác nhau.`)
        else {
          say(0.357, 'brain', `Claude đang viết lời riêng cho ${job.count - 1} video còn lại…`)
          const more = await writeNewsTakes(
            { first: { hook: p.hook.text, ...(p.hook.card.headline?.trim() ? { headline: p.hook.card.headline.trim() } : {}), narration: narr }, ...(notes ? { notes } : {}), ...(cat.topic ? { topic: cat.topic } : {}), clips: cat.clips, targetSec: Math.max(6, readSec(narr, reader)), pace: speechPace(reader), count: job.count, ...(topics ? { topics } : {}) },
            { claude: brainC, ...(this.deps.brainCache ? { cache: this.deps.brainCache } : {}), signal },
          )
          warnings.push(...more.warnings)
          talks.push(...more.takes.map((x) => ({ p: withHookHeadline(withLine(base, x.hook, x.headline)), narr: x.narration, cat, title: { ...(x.kicker ? { kicker: x.kicker } : {}), ...(x.headline ? { headline: x.headline } : {}) } })))
          more.takes.forEach((x, i) => this.deps.log?.(`[job ${s.id}] lời video ${i + 2} (${[x.about, x.angle].filter(Boolean).join(', ')}): ${x.hook} | ${x.narration}`))
          lap('brain')
          check()
        }
      }
    }
    /** các video trong lượt này đọc lời khác nhau */
    const several = talks.length > 1
    if (p.body.form === 'speech') {
      if (!this.deps.asr) throw new Error(NO_ASR)
      const vids = cat.media.filter((m) => m.kind === 'video' && m.hasAudio !== false && !cat.clips.find((c) => c.id === m.id)?.unusable)
      const clips: SpeechClip[] = []
      for (let i = 0; i < vids.length; i++) {
        check()
        const m = vids[i]
        say(0.3 + (0.05 * i) / Math.max(1, vids.length), 'speech', `Đang nghe lời nói ${i + 1}/${vids.length}: ${m.name}`)
        let tr: TranscriptChunk[] | null
        try {
          tr = await this.deps.asr(m.path, signal)
        } catch (e) {
          if (signal.aborted) throw e
          warnings.push(`Không nghe được lời ở ${m.name}: ${(e as Error).message.split('\n')[0].slice(0, 120)}`)
          continue
        }
        if (tr === null) throw new Error(NO_ASR)
        const ci = cat.clips.find((c) => c.id === m.id)
        if (!tr?.length || !ci) continue
        speechMedia.set(m.id, { ...m, role: 'host', transcript: tr })
        clips.push({ id: m.id, name: m.name, durationSec: ci.durationSec, order: ci.order, subject: ci.subject, highlights: ci.highlights, transcript: tr })
      }
      lap('speech')
      say(0.355, 'brain', brainC ? 'Claude đang chọn đoạn lời hay…' : 'Đang chọn đoạn lời…')
      const target = speechTarget(p.durationSec, hookEst, p.cta)
      speechPlan = await pickSpeech(
        { hook: p.hook.text, ...(userKicker && userKicker !== 'auto' ? { kicker: userKicker } : {}), ...(p.hook.card.headline?.trim() ? { headline: p.hook.card.headline.trim() } : {}), needHeadline: needCard, targetSec: target, count: job.count, clips, topic: cat.topic, ...(notes ? { notes } : {}), ...(mem.speech.length ? { avoid: mem.speech, ...(job.batch ? { variant: { index: job.batch.index, total: job.batch.total } } : {}) } : {}) },
        { claude: brainC, cache: this.deps.brainCache, signal },
      )
      warnings.push(...speechPlan.warnings)
      // lời gốc thu to / nhỏ khác nhau (livestream thường rất to) → đo từng đoạn, cân về ngang giọng AI ở hook
      if (this.deps.loudness) {
        const gains = new Map<string, number | null>()
        for (const sg of speechPlan.cuts.flatMap((c) => c.segments)) {
          check()
          const k = `${sg.clipId}|${sg.in}|${sg.out}`
          if (!gains.has(k)) {
            const m = cat.media.find((x) => x.id === sg.clipId)
            const lufs = m ? await this.deps.loudness(m.path, sg.in, sg.out, signal).catch(() => null) : null
            gains.set(k, speechGain(lufs))
          }
          const g = gains.get(k)
          if (g) sg.gain = g
        }
      }
      lap('brain')
      check()
    }

    const ctaEst = p.cta.on ? 3 : 0
    const needSec0 = liveOnly
      ? Math.max(...talks.map((t) => t.live!.moment.sec))
      : reelOnly
      ? Math.max(...talks.map((t) => Math.min(pts!.params.durationSec, longestReel(t.reel!))))
      : textOnly
      ? Math.max(...talks.map((t, i) => orderedSec(job, i) ?? (t.script ? textSec(t.script) : 30)))
      : p.body.form === 'music'
        ? p.durationSec!
        : p.body.form === 'speech'
          ? hookEst + 0.35 + (speechPlan?.cuts[0]?.sec ?? 20) + ctaEst
          : Math.max(...talks.map((t) => estimateSpeechSec(t.p.hook.text) + 0.35 + (voiceFileSec || estimateSpeechSec(t.narr)) + 0.6 + ctaEst))

    // ── 5a. (0.9.4) ĐẠO DIỄN THEO GHI CHÚ chạy SONG SONG với chọn nhạc (hai lượt Claude độc lập — trước đây nối đuôi nhau).
    // Tít đưa cho đạo diễn: tít người dùng gõ / Claude viết khi chọn lời mẫu (tít Claude viết lúc chọn nhạc chưa có ở đây).
    let forceHook: ForcedHook | undefined
    const hc = p.hook.clip
    if (hc.mode === 'file') {
      const want = hc.path.normalize('NFC')
      const m = cat.media.find((x) => x.path.normalize('NFC') === want) ?? cat.media.find((x) => basename(x.path).normalize('NFC') === basename(want))
      if (m) forceHook = { clipId: m.id, ...(hc.from !== undefined ? { from: hc.from } : {}) }
      else warnings.push(`Không thấy file mở đầu «${basename(hc.path)}» trong thư mục source → AI tự chọn cảnh mở đầu.`)
    }
    const ai = this.deps.aiFootage ? await this.deps.aiFootage().catch(() => null) : null
    // (0.18) video chỉ có nhạc: lời dặn đã đưa cho Claude lúc xếp cảnh
    const wantDirect = !reelOnly && Boolean(notes || (hc.mode === 'auto' && brainC && !pts))
    const directT0 = Date.now()
    // nhiều lời khác nhau → đưa đủ lời từng video, để tiếng hiệu ứng khớp chữ ở video nào cũng có
    const directBody = p.body.form !== 'voice' ? speechPlan?.cuts[0]?.segments.map((x) => x.text).join(' ') : several ? talks.map((t, i) => `[Video ${i + 1}] ${t.p.hook.text} ${t.narr}`).join('\n') : narr
    const scripted = Boolean(brainC && p.body.form === 'voice' && (pts ? !pts.params.points.length && !pts.params.scripts?.length : p.body.ai && !p.body.narration))
    const dirP: Promise<Directives | null> = wantDirect
      ? directEdit(
          {
            hook: p.hook.text,
            ...((p.hook.card.headline?.trim() || speechPlan?.headline) ? { headline: p.hook.card.headline?.trim() || speechPlan?.headline } : {}),
            ...(notes ? { notes } : {}),
            bodyForm: textOnly ? 'music' : liveOnly ? 'speech' : p.body.form,
            ...(directBody ? { bodyText: directBody } : {}),
            ...(several ? { parts: talks.length } : {}),
            ...(scripted ? { scripted } : {}),
            totalSec: needSec0,
            wantHook: hc.mode === 'auto' && !forceHook && !pts,
            ...(mem.hooks.length ? { avoidHooks: mem.hooks } : {}),
            clips: several ? cat.clips : talks[0].cat.clips,
            ...(cat.topic ? { topic: cat.topic } : {}),
            // chưa bật nguồn AI vẫn cho Claude chỉ ra chỗ thiếu cảnh → báo rõ cần bật Seedance / OpenAI (không tạo gì)
            maxMissing: liveOnly ? 0 : ai ? ai.maxAi : 3,
          },
          { claude: brainC, ...(this.deps.brainCache ? { cache: this.deps.brainCache } : {}), signal, warn: (m) => warnings.push(m) },
        ).finally(() => (timings.notes = Math.round((Date.now() - directT0) / 100) / 10))
      : Promise.resolve(null)
    // chọn nhạc lỗi trước khi đạo diễn xong → không để lời hứa bị bỏ rơi
    dirP.catch(() => undefined)

    // ── 3. NHẠC: Claude chọn theo hook (kho → thiếu thì tìm Openverse bằng câu Claude viết); không có Claude → theo mood ──
    say(
      0.36,
      'music',
      brainC ? (wantDirect ? `Claude đang chọn nhạc + ${notes ? 'đọc ghi chú' : 'chọn cảnh mở đầu'} (song song)…` : 'Claude đang chọn nhạc theo hook…') : 'Đang chọn nhạc theo mood…',
    )
    const userMood = p.mood === 'auto' ? (moodAsked(notes ?? '') ?? undefined) : p.mood
    // (0.10) Kiến thức / Beauty: không rõ thì nhạc tươi, đừng lấy nhạc căng của Thời sự
    const fallback: MusicMood = reelOnly ? (pts!.kind === 'beauty' ? 'review' : 'daily') : pts ? 'happy' : 'dramatic'
    // (0.13) chuyện tai nạn / cảnh báo, hoặc có video mẫu → không khí nhạc chốt luôn, không để đoán
    const leans = talks.map((t) =>
      moodLean({
        user: userMood,
        sample: moodOfStyle(mine),
        // lời livestream hay có «cháy hàng», «sập giá»: chỉ xét tít và chủ đề, đừng để cả lời kéo sang nhạc căng
        head: (liveOnly ? [t.script?.headline, t.script?.about] : [t.p.hook.text, t.p.hook.card.headline, pts?.params.topic, pts?.params.hookTitle]).filter(Boolean).join('. '),
        body: p.body.form === 'voice' && !liveOnly ? t.narr : undefined,
      }),
    )
    // nhiều lời khác nhau: không khí chung theo số đông, bằng nhau thì theo video đầu
    const votes = (x: (typeof leans)[number]): number => leans.filter((y) => y?.mood === x?.mood).length
    const lean = leans.reduce((a, b) => (votes(b) > votes(a) ? b : a))
    let mood: MusicMood = lean?.mood ?? guessMood(`${p.hook.text} ${p.hook.card.headline ?? ''}`, fallback)
    let hookSfx: HookSfx | undefined
    let ranked: string[] = []
    const whyOf = new Map<string, string>()
    let cardFromMusic: { kicker?: string; headline?: string } = {}
    let tracks: LibTrack[] = []
    /** cả kho, để tìm thêm bài khi bài hợp nhất đã dùng hết (rỗng = nhạc người dùng chỉ định, không thay) */
    let library: LibTrack[] = []
    const chosen = p.musicPath ? [p.musicPath] : ownMusic.map((m) => m.path)
    for (const path of chosen) {
      const f = await this.deps.music.features(path).catch(() => null)
      if (f) tracks.push({ path, title: basename(path), durationSec: f.durationSec, bpm: f.bpm, mood, scores: {} as LibTrack['scores'], manual: true, source: 'folder', naturalEnd: f.naturalEnd, energy: f.energy })
      else warnings.push(`Không đọc được file nhạc ${basename(path)} — app tự chọn nhạc.`)
    }
    if (!tracks.length) {
      const own = (await this.deps.music.library().catch(() => [] as LibTrack[])).filter(autoPickable).map((t) => (mineMusic.has(musicKey(t.path)) ? { ...t, uses: 1000 } : t))
      // (0.10) có kho nhạc CapCut trên máy → chọn trong kho đó (và bài người dùng tự gán mood)
      // (0.13) không khí đã chốt thì chỉ đưa ra bài đúng phía; kho CapCut không có mới dùng bài của app, rồi mới tìm trên mạng
      library = own
      const cc = own.some((t) => t.source === 'capcut')
      const need = Math.min(job.count, 2)
      const found = musicPool(own, lean?.mood ?? null, need)
      const exact = userMood ? found.tracks.filter((t) => t.mood === userMood) : []
      const lib = exact.length >= need ? exact : found.tracks
      const online = !cc || !found.sure
      const cands = shortlist(lib, needSec0)
      const bodyText = reelOnly ? talks.map((t) => t.script!.points.slice(0, 12).map((x) => x.title).join('; ')).join(' | ') : several ? talks.map((t) => t.p.hook.text).join(' ') : p.body.form === 'voice' ? narr : (speechPlan?.cuts[0]?.segments.map((x) => x.text).join(' ') ?? '')
      const vibe = vibeOf(mine)
      const brief: MusicBrief = { ...(pts ? { kind: templateLabel(pts.kind) } : {}), ...(lean && lean.by !== 'user' ? { lean: { mood: lean.mood, by: lean.by } } : {}), ...(vibe ? { vibe } : {}), hook: p.hook.text, headline: p.hook.card.headline?.trim() || speechPlan?.headline, ...(reelOnly ? { silent: true } : {}), bodyForm: textOnly || reelOnly ? 'music' : liveOnly ? 'speech' : p.body.form, bodyText, totalSec: needSec0, count: job.count, mood: userMood, fallback, topic: cat.topic, card: needCard && !speechPlan?.headline, ...(notes ? { notes } : {}) }
      const pick = await pickMusic(brief, cands, { claude: brainC, cache: this.deps.brainCache, signal })
      if (pick.warning) warnings.push(pick.warning)
      mood = pick.mood
      hookSfx = pick.hookSfx
      ranked = pick.ranked.map((r) => r.path)
      for (const r of pick.ranked) whyOf.set(r.path, r.why)
      cardFromMusic = { kicker: pick.kicker, headline: pick.headline }
      tracks = lib
      if (pick.by === 'claude') {
        if (pick.why) this.deps.log?.(`[job ${s.id}] nhạc: ${pick.why}${pick.queries.length ? ` · câu tìm: ${pick.queries.join(' | ')}` : ''}`)
        // kho thiếu bài hợp → tìm thêm theo câu tìm Claude viết (Claude không viết thì tìm theo mood), rồi Claude xếp hạng lại
        if (online && ranked.length < need && this.deps.music.search) {
          say(0.37, 'music', `Tìm nhạc hợp hook trên Openverse: ${pick.queries.length ? pick.queries.join(' · ') : `mood ${mood}`}…`)
          const got = await this.deps.music.search(pick.queries, needSec0, mood, signal).catch((e: Error) => {
            if (signal.aborted) throw e
            warnings.push(`Không tìm được nhạc online: ${e.message.split('\n')[0]}`)
            return [] as LibTrack[]
          })
          if (got.length) {
            const again = await pickMusic({ ...brief, card: false }, shortlist([...got, ...cands.filter((t) => ranked.includes(t.path))], needSec0), { claude: brainC, cache: this.deps.brainCache, signal })
            ranked = [...new Set([...again.ranked.map((r) => r.path), ...ranked])]
            for (const r of again.ranked) whyOf.set(r.path, r.why)
            tracks = [...lib, ...got.filter((g) => !lib.some((t) => t.path === g.path))]
          }
        }
        if (!ranked.length) warnings.push('Claude thấy kho nhạc không có bài hợp hook — tạm dùng bài gần nhất theo mood. Thêm nhạc hợp vào Kho nhạc để video hay hơn.')
      } else {
        // không có Claude: như cũ — đúng mood, thiếu thì tìm online theo mood
        tracks = lib.filter((t) => t.mood === mood)
        if (online && tracks.length < need && this.deps.music.online) {
          say(0.37, 'music', 'Kho nhạc thiếu mood này — đang tìm nhạc cho phép dùng thương mại…')
          const got = await this.deps.music.online(mood, needSec0, signal).catch((e: Error) => {
            warnings.push(`Không tìm được nhạc online: ${e.message.split('\n')[0]}`)
            return [] as LibTrack[]
          })
          tracks = [...tracks, ...got]
        }
        if (!tracks.length) tracks = lib
      }
      // không còn bài nào để chọn → cả kho, còn hơn video không nhạc
      if (!tracks.length) tracks = own
      if (lean && !tracks.some((t) => moodFit(t, lean.mood) === 'yes')) {
        warnings.push(`Chưa có bài nào chắc chắn hợp không khí «${moodLabel(lean.mood)}» → tạm dùng bài gần nhất. Thêm vài bài ${moodLabel(lean.mood).toLowerCase()} vào một dự án CapCut bất kỳ (hoặc vào Kho nhạc) rồi dựng lại.`)
      }
    }
    lap('music')
    check()

    // khung tít (kiểu «Hóng biến»): tít người dùng → Claude viết → lời hook; nhãn người dùng ('auto' = Claude chọn)
    const claudeCard = speechPlan?.headline ? { kicker: speechPlan.kicker, headline: speechPlan.headline } : cardFromMusic
    // (0.14) video nào có lời riêng thì tít riêng
    const cards: (PlannedCard | null)[] = []
    for (const [i, t] of talks.entries()) {
      if (p.look !== 'gossip' && !p.newsbox.on) {
        cards.push(null)
        continue
      }
      const wrote = t.title ?? (i ? { kicker: claudeCard.kicker } : claudeCard)
      const card: PlannedCard = {
        kicker: userKicker === 'auto' ? wrote.kicker || 'CHẤN ĐỘNG' : userKicker || undefined,
        headline: shownText(t.p.hook.card.headline?.trim() || wrote.headline || t.p.hook.text, wd),
        slot: p.hook.card.slot,
      }
      // (0.9.6) tít dài / to quá khung (hook dài «Giống lời hook», tít Claude / file kịch bản dài) → Claude rút gọn cho chữ
      // trong box đủ to, hộp không che nửa khung. Giọng đọc vẫn đọc đủ lời hook
      const c = await compactTitle(
        { text: card.headline, hook: t.p.hook.text, ar: job.aspect, kind: p.newsbox.on ? 'newsbox' : 'newscard', hasKicker: Boolean(card.kicker) },
        { claude: brainC, ...(this.deps.brainCache ? { cache: this.deps.brainCache } : {}), signal, warn: (m) => warnings.push(m) },
      )
      if (c.by !== 'fit' && c.text && c.text !== card.headline) {
        warnings.push(`${several ? `Video ${i + 1}: tít` : 'Tít'} dài quá khung → ${c.by === 'claude' ? 'Claude' : 'app'} rút gọn cho chữ đủ to: «${c.text}» (giọng đọc vẫn đọc đủ lời hook).`)
        this.deps.log?.(`[job ${s.id}] tít rút gọn (${c.by}): «${card.headline}» → «${c.text}»`)
        card.headline = shownText(c.text, wd)
      }
      cards.push(card)
      check()
    }

    // không khí từng video: cả lượt nhạc vui mà riêng video này kể chuyện tai nạn, cảnh báo → nhạc căng cho nó
    const moods = leans.map((x) => (x?.by === 'topic' && isTenseMood(x.mood) && !isTenseMood(mood) ? x.mood : mood))

    // ── 4. VOICE: hook (+ lời thân) — song song, dùng lại câu đã đọc cùng giọng & cảm xúc ──
    const speechOf = (m: MediaEntry): number => {
      const ch = m.transcript?.[0]
      return ch ? Math.min(m.durationSec ?? ch.out + 0.1, ch.out + 0.1) - Math.max(0, ch.in - 0.04) : (m.durationSec ?? estimateSpeechSec(m.description ?? ''))
    }
    const { voiced, error: voiceError } = textOnly || liveOnly || reelOnly ? { voiced: [], error: '' } : await this.readAll(s, job, p, talks, { moods, wd, recBody, signal, say, warnings })
    if (!textOnly && !liveOnly && !reelOnly) lap('voice')
    check()

    // ── 4. TỪNG BẢN: lập EDL → dựng → lưu → xuất (2 bản xuất song song, chồng với bước lập bản kế) ──
    const brand = await this.deps.brand(job.brandId)
    const style0 = await this.deps.style(job.styleId)
    const style1 = p.look === 'gossip' && p.subtitleSize === 'big' ? gossipStyle(style0, brand) : style0
    // phụ đề đỏ viền trắng như mẫu (0.9.1, mặc định) · nhỏ gọn trắng (0.9) · «big» = kiểu hóng biến to từng cụm như 0.8
    const sub = SUB_TONES[mine?.tone ?? (pts?.kind === 'beauty' ? 'soft' : 'hot')]
    const style2 = pts ? (look === 'box' ? boxSubStyle(style0, sub.color, sub.edge) : pointSubStyle(style0, brand, POINT_INK[pts.kind])) : p.subtitleSize === 'red' ? redSubStyle(style1) : p.subtitleSize === 'small' ? smallSubStyle(style1, brand) : style1
    // (0.9.4) nói tới đâu hiện tới đó, mỗi cụm một dòng ngắn
    const style = p.subtitleWordByWord ? wordRevealSubs(style2) : style2

    // ── 5. ĐẠO DIỄN THEO GHI CHÚ (0.9): cảnh mở đầu, nhịp, hiệu ứng, cảnh thiếu → tạo bằng AI ──
    // (0.9.4) đã chạy song song với chọn nhạc (5a) — ở đây chỉ chờ kết quả
    let dir: Directives = { pace: 'normal', fx: 'normal', missing: [], sfx: [], todo: [], by: 'none' }
    if (wantDirect) {
      say(0.39, 'brain', notes ? 'Claude đang đọc ghi chú khi dựng…' : 'Claude đang chọn cảnh mở đầu khớp hook…')
      dir = (await dirP) ?? dir
      for (const t of dir.todo) warnings.push(`Ghi chú chưa tự làm được: ${t}`)
      if (dir.pace !== 'normal' || dir.fx !== 'normal') this.deps.log?.(`[job ${s.id}] ghi chú → nhịp ${dir.pace}, hiệu ứng ${dir.fx}`)
      mark = Date.now()
      check()
    }
    // cảnh mở đầu Claude chọn → bản 1; các bản sau tự chọn khác đi (mỗi bản một mở đầu). File người dùng chọn → mọi bản
    const claudeHook: NewsPlanInput['forceHook'] = dir.hook && { clipId: dir.hook.clipId, from: dir.hook.from, what: dir.hook.why, soft: true }
    if (dir.missing.length && !ai) warnings.push(`Ghi chú cần ${dir.missing.length} cảnh không có trong source (${dir.missing.map((m) => m.prompt).join('; ').slice(0, 160)}) nhưng app CHƯA tạo được vì chưa bật nguồn AI — dán khoá Seedance (BytePlus) / OpenAI ở Cài đặt → Ảnh và nhạc rồi dựng lại.`)
    const inserts: PlannedInsert[] = []
    let aiNote = ''
    const paidFor = (k: 'made' | 'credits' | 'usd' | 'tokens'): number => talks.reduce((a, t) => a + (t.supply?.ai[k] ?? 0), 0)
    const extra = { aiScenes: paidFor('made'), aiCredits: paidFor('credits'), aiUsd: paidFor('usd'), aiTokens: paidFor('tokens'), thumbImages: 0, thumbUsd: 0, thumbTokens: 0 }
    const costs = (): JobCosts => ({ claudeUsd: Math.round(meter.usd * 1000) / 1000, ...extra, aiUsd: Math.round(extra.aiUsd * 1000) / 1000, thumbUsd: Math.round(extra.thumbUsd * 1000) / 1000 })
    if (dir.missing.length && ai) {
      say(0.395, 'footage', `Đang tạo ${Math.min(dir.missing.length, ai.maxAi)} cảnh AI cho chỗ thiếu…`)
      const res = await fillMissing(
        dir.missing.map((m, i) => ({ id: `n${i + 1}`, prompt: m.prompt, ...(m.promptEn ? { promptEn: m.promptEn } : {}), kind: 'video' as const, sec: m.sec })),
        { footage: ai.footage, outDir: join(this.deps.dataDir, 'ai-footage'), aspect: job.aspect, stylePrompt: style0.footage.generationStyle, maxAi: ai.maxAi, signal, say: (m) => say(0.395, 'footage', m) },
      )
      for (const row of res.shots) {
        const plan = dir.missing[Number(row.id.slice(1)) - 1]
        if (!row.footage) {
          if (row.errors.length) warnings.push(`Không tạo được cảnh AI «${plan.prompt.slice(0, 60)}»: ${row.errors[0].slice(0, 160)}`)
          continue
        }
        const f = row.footage
        const pr = await this.deps.probe(f.path).catch(() => null)
        const dur = f.kind === 'image' ? 0 : pr?.meta.duration ? pr.meta.duration / 1e6 : plan.sec
        const id = `ai${hashId(f.path)}`
        const clip: ClipInfo = { id, name: basename(f.path), kind: f.kind, durationSec: f.kind === 'image' ? 0 : dur, order: 10_000 + inserts.length, subject: plan.prompt, highlights: [{ from: 0, to: Math.max(0.5, dur), what: plan.prompt.slice(0, 120), importance: 4, kind: 'detail' }], motion: null }
        const media: MediaEntry = { id, path: f.path, name: basename(f.path), kind: f.kind, role: 'broll', ...(f.kind === 'video' ? { durationSec: dur } : {}), ...(pr?.meta.width ? { width: pr.meta.width } : {}), ...(pr?.meta.height ? { height: pr.meta.height } : {}), hasAudio: false, codes: [], description: `Cảnh AI (${f.provider}): ${plan.prompt}`.slice(0, 300) }
        inserts.push({ section: plan.section, at: plan.at, sec: plan.sec, clip, media, prompt: plan.prompt })
      }
      if (res.skipped.length) warnings.push(`Đã chạm trần ${ai.maxAi} cảnh AI / lần dựng — bỏ ${res.skipped.length} cảnh.`)
      extra.aiScenes += res.made
      extra.aiCredits += res.credits ?? 0
      extra.aiUsd += res.usd ?? 0
      extra.aiTokens += res.tokens ?? 0
      if (res.made) aiNote = ` · ${res.made} cảnh AI${res.usd ? ` (≈ ${res.usd.toFixed(2)} USD)` : res.credits ? ` (${res.credits} credit Seevio)` : res.tokens ? ` (${Math.round(res.tokens / 1000)}k token)` : ''}`
      lap('footage')
      check()
    }
    const stamp = localStamp(new Date())
    // (0.9.2) lượt «mỗi video một hook»: các job chung thư mục `tên-mã lượt`, file đánh số theo vị trí trong lượt
    const batch = job.batch
    const base = safeName(batch ? batch.name : job.name)
    const folder = batch ? `${base}-${safeName(batch.id)}` : `${base}-${stamp}`
    const vNo = (k: number): number => (batch ? batch.index : 0) + k + 1
    const projRoot = join(await this.deps.projectsDir(), folder)
    const outDir = join(job.export.dir || (await this.deps.outDir()), folder)
    if (job.export.on) await mkdir(outDir, { recursive: true })
    this.update(s, { outDir: job.export.on ? outDir : projRoot })
    // sổ «đã dùng» bắt đầu từ những gì các video khác cùng lượt đã chọn (0.9.6) — không còn 5 video cùng cảnh / cùng nhạc
    const used = new Map<string, number>(mem.moments)
    const hookUsed = new Set<string>(mem.hookClips)
    const covers: CoverShot[] = []
    const usedTracks = new Set<string>(mem.tracks)
    const exports: Promise<void>[] = []
    const active = new Set<Promise<void>>()
    const vShare = VIDEO_ALL / job.count
    const built = buildPart(job)
    const attributions: string[] = []

    /** đoạn nhạc đã phát ở các video trước, để video phải dùng lại bài thì lấy đoạn khác */
    const played = new Map<string, { in: number; out: number }[]>()

    for (let k = 0; k < job.count; k++) {
      check()
      const v = s.variants[k]
      // (0.14) video thứ k: lời, giọng, tít, cảnh riêng (ít bài hơn số video thì đọc lại vòng tròn)
      const n = k % talks.length
      const [t, voice, card, moodK] = [talks[n], voiced[n], cards[n], moods[n]]
      if (several) v.title = card?.headline ?? (t.script ? shownText(t.script.hookTitle, wd) : shortTitle(t.p.hook.text))
      /** (0.17) chữ lên hình của video chỉ có nhạc và chữ */
      const text = textOnly && pts && t.script && t.supply ? { kind: pts.kind, script: t.script, ...textLines(t.script, t.supply.points, p.cta.on ? p.cta.text : undefined, (x) => shownText(x, wd)) } : null
      const live = t.live
      if (live && k >= talks.length) {
        v.status = 'error'
        v.error = `Lời trong source chỉ đủ cho ${talks.length} video khác nhau. Thêm clip livestream khác rồi dựng lại.`
        continue
      }
      if (!voice && !text && !live && !t.reel) {
        v.status = 'error'
        v.error = `Không tạo được giọng đọc cho video ${k + 1}: ${voiceError}`.slice(0, 300)
        continue
      }
      v.status = 'running'
      const v0 = VIDEO_FROM + k * vShare
      say(v0, 'build', `Dựng video ${k + 1}/${job.count}…`)
      const seed = (job.seed ?? 1) + (vNo(k) - 1) * 7919
      // lời của mẫu cho bản này (Claude cắt ít cách hơn số bản → dùng lại vòng tròn)
      const cut = speechPlan ? speechPlan.cuts[k % speechPlan.cuts.length] : null
      /** các đoạn nói thật dùng trong video này */
      const spoken = live?.moment.segments ?? cut?.segments
      // nhạc của bản này: theo thứ tự Claude xếp, mỗi bản một bài; hết thì app tự chọn theo mood
      // lượt nhiều hook: bài các video khác đã dùng bị loại (0.9.6, sổ của lượt) → lấy bài hợp nhất còn lại. Chưa có video
      // nào xong (job cũ / chạy lại lẻ) thì như trước: video thứ i lấy bài hạng (i mod 3)
      const freeRanked = moodK === mood ? ranked.filter((x) => !usedTracks.has(x)) : []
      const rankedPath = freeRanked[batch && !mem.videos ? batch.index % Math.min(3, Math.max(1, freeRanked.length)) : 0]
      const heavier = moodK === mood ? [] : musicPool(library, moodK, 1).tracks
      let track = (rankedPath && tracks.find((x) => x.path === rankedPath)) || pickTrack(heavier.length ? heavier : tracks, moodK, needSec0, { exclude: usedTracks, seed, near: true })
      // (0.14) kho CapCut hết bài mới → bài chắc chắn cùng không khí ở kho khác, còn hơn phát lại
      if (track && usedTracks.has(track.path)) {
        const other = pickTrack(library.filter((x) => moodFit(x, moodK) === 'yes'), moodK, needSec0, { exclude: usedTracks, seed, near: true })
        if (other && !usedTracks.has(other.path)) track = other
      }
      let feat: MusicFeatures | null = null
      if (track) {
        // bài vừa dùng xuống cuối sổ: hết bài thì quay lại bài dùng lâu nhất
        usedTracks.delete(track.path)
        usedTracks.add(track.path)
        feat = await this.deps.music.features(track.path).catch(() => null)
      }
      // thời lượng 3 phần ↔ cửa sổ nhạc (2 vòng: canh CTA vào phách mạnh, rồi chọn lại đoạn nhạc cho đúng tổng)
      const bodyIn =
        p.body.form === 'music'
          ? ({ form: 'music', durationSec: p.durationSec! } as const)
          : p.body.form === 'speech'
            ? ({ form: 'speech', speechSec: cut?.sec ?? 0 } as const)
            : ({ form: 'voice', narrationSec: voice?.bodyEntry ? speechOf(voice.bodyEntry) : 0, durationSec: p.durationSec } as const)
      const timingOn = (on: { beats?: number[]; downbeats?: number[] } = {}): SectionTiming & { spans?: Span[]; cuts?: ReelCut[] } =>
        t.reel ? reelTiming(t.reel, { sec: pts!.params.durationSec, ...on }) : live ? liveTiming(live.moment.segments) : voice ? sectionTiming({ hookVoiceSec: speechOf(voice.hookEntry), body: bodyIn, cta: p.cta, ...on }) : textTiming(text?.shown ?? [], { sec: orderedSec(job, n), ...on })
      let timing = timingOn()
      if (timing.error) throw new Error(timing.error)
      let tlBeats: number[] = []
      const skip = track ? played.get(track.path) : undefined
      const windowFor = (f: MusicFeatures): ReturnType<typeof chooseMusicWindow> => chooseMusicWindow(f, timing.total, { ...(timing.cta ? { anchorSec: timing.cta.start } : {}), ...(skip ? { skip } : {}) })
      let window = feat ? windowFor(feat) : null
      for (let pass = 0; pass < 2 && feat && window; pass++) {
        tlBeats = mapBeats(window.segments, feat.beats)
        timing = timingOn({ beats: tlBeats, downbeats: mapBeats(window.segments, feat.downbeats) })
        if (timing.error) throw new Error(timing.error)
        if (pass === 0) window = windowFor(feat)
      }
      if (track && window) played.set(track.path, [...(skip ?? []), ...window.segments])
      const musicEntry: MediaEntry | null =
        track && feat ? { id: `mus${hashId(track.path)}`, path: track.path, name: basename(track.path), kind: 'audio', role: 'music', durationSec: feat.durationSec, hasAudio: true, codes: [], description: track.title } : null
      // mỗi kịch bản một cảnh mở đầu; clip đó đã mở đầu video khác thì app tự chọn cảnh khác
      const opening = k < talks.length && t.script?.hookClip && (k === 0 || !hookUsed.has(t.script.hookClip)) ? t.script.hookClip : undefined
      const common = {
        job,
        mood: moodK,
        jobId: s.id,
        variant: vNo(k),
        seed,
        clips: t.cat.clips,
        media: t.cat.media,
        music: musicEntry && window ? { entry: musicEntry, window } : null,
        beats: tlBeats,
        used,
        hookUsed,
        ...(forceHook ? { forceHook } : k === 0 && claudeHook ? { forceHook: claudeHook } : opening ? { forceHook: { clipId: opening } } : {}),
        pace: dir.pace,
        // (0.9.4) SFX theo nội dung: luật trong ghi chú («khi nhắc đến giá có sfx tiền») + chữ Claude chọn theo lời
        sfxRules: [...notesSfxRules(p.notes), ...dir.sfx],
        ...(inserts.length ? { inserts } : {}),
      }
      /** phần riêng của mẫu theo ý: cảnh hợp mở đầu và kết, chuyển cảnh, nhịp của mẫu đã học, tiếng động */
      const byPoint = pts && {
        ...(t.script?.hookClips ? { hookClipIds: [...new Set([...(t.script.hookClip ? [t.script.hookClip] : []), ...t.script.hookClips])] } : {}),
        ...(t.script?.endingClips ? { endingClipIds: t.script.endingClips } : {}),
        transitions: pts.params.transitions,
        ...(mine ? { rhythm: { shotSec: mine.shotSec, transPerMin: mine.transPerMin, ...(hookShotOf(mine) ? { hookShotSec: hookShotOf(mine) } : {}), ...(moves.length ? { moves } : {}) } } : {}),
        sounds: sfxAmount(job.sfx, mine?.sfx, dir.fx),
      }
      const musicLufs = feat && window ? windowLufs(feat, window.segments) : undefined
      const shownSegs = (list: NonNullable<typeof spoken>): NonNullable<typeof spoken> => (wd ? list.map((y) => ({ ...y, shown: shownText(y.shown || y.text, wd) })) : list)
      const readOut = (x: Voiced): NewsPlan => {
        const planInput: NewsPlanInput = {
          ...common,
          params: x.shownP,
          card,
          ...(hookSfx ? { hookSfx } : {}),
          speech: cut
            ? {
                segments: shownSegs(cut.segments),
                media: [...new Set(cut.segments.map((y) => y.clipId))].flatMap((id) => (speechMedia.get(id) ? [shownEntry(speechMedia.get(id)!, wd)] : [])),
              }
            : null,
          hook: { entry: x.hookEntry, text: x.hookShown },
          body: x.bodyEntry ? { entry: x.bodyEntry, text: x.bodyShown } : null,
          timing,
          fx: dir.fx,
        }
        if (!pts || !byPoint || !t.script || !t.supply) return planNews(planInput)
        return planPoints({
          ...planInput,
          ...byPoint,
          kind: pts.kind,
          hookTitle: shownText(t.script.hookTitle, wd),
          ...(look === 'box' ? { boxed: { ...boxTone, ...(t.script.kicker ? { kicker: t.script.kicker } : {}), ...(t.script.headline ? { headline: shownText(t.script.headline, wd) } : {}) } } : {}),
          points: t.supply.points.map((y) => ({ ...(y.label ? { label: y.label } : {}), title: shownText(y.title, wd), say: shownText(y.say, wd), clipIds: y.clipIds })),
          ending: shownText(t.script.ending, wd),
          subtitles: pts.params.subtitles,
          ...(musicLufs === undefined ? {} : { musicVolume: musicVolume({ music: musicLufs, voice: x.lufs, mood: moodK, under: musicUnder(mine) }) }),
        })
      }
      if (live?.noisy) v.warnings.push('Trong clip đã có sẵn nhạc hoặc tiếng ồn to gần bằng giọng nói, nên app để bài nhạc thêm vào rất nhỏ.')
      const plan = t.reel
        ? planReel({
            ...common,
            kind: pts!.kind,
            cuts: timing.cuts!,
            timing: { ...timing, spans: timing.spans! },
            color: p.color,
            transitions: pts!.params.transitions,
            ...(mine ? { transPerMin: mine.transPerMin } : {}),
            ...(moves.length ? { moves } : {}),
            sounds: reelSfx(job.sfx, mine?.sfx, pts!.params.notes),
            ...(musicLufs === undefined ? {} : { musicLufs }),
          })
        : live
        ? planLive({
            ...common,
            kind: pts!.kind,
            segments: shownSegs(live.moment.segments),
            speech: live.speech.map((m) => shownEntry(m, wd)),
            title: shownText(t.script!.hookTitle, wd),
            ...(look === 'box' ? { boxed: { ...boxTone, ...(t.script!.kicker ? { kicker: t.script!.kicker } : {}) } } : {}),
            ...(p.cta.on && p.cta.text ? { cta: shownText(p.cta.text, wd) } : {}),
            subtitles: pts!.params.subtitles,
            color: p.color,
            sounds: byPoint!.sounds,
            ...(musicLufs === undefined ? {} : { musicVolume: musicVolume({ music: musicLufs, voice: SPEECH_LUFS, mood: moodK, under: musicUnder(mine) }) * (live.noisy ? 0.45 : 1) }),
          })
        : voice
        ? readOut(voice)
        : planText({
            ...common,
            ...byPoint,
            kind: text!.kind,
            hook: text!.hook,
            points: text!.points,
            ending: text!.ending,
            timing: { ...timing, spans: timing.spans! },
            color: p.color,
            ...(look === 'box' ? { boxed: { ...boxTone, ...(text!.script.kicker ? { kicker: text!.script.kicker } : {}) } } : {}),
            ...(musicLufs === undefined ? {} : { musicLufs }),
          })
      if (t.reel && s.plan) this.update(s, { plan: exactCuts(s.plan, k, plan.assigned) })
      const projectDir = join(projRoot, `${base}_v${vNo(k)}`)
      await mkdir(projectDir, { recursive: true })
      const fin = await finishEdit(
        {
          edl: plan.edl,
          spec: plan.spec,
          index: plan.index,
          takes: plan.takes,
          style,
          brand,
          runId: `${s.id}_v${vNo(k)}`,
          // (0.14) mỗi video một chuyện → dự án mang tít của chính nó, dễ tìm trong CapCut
          projectName: batch ? `${batch.name} — video ${vNo(k)}` : v.title ? `${shortTitle(v.title, 50)} — video ${k + 1}` : job.count > 1 ? `${job.name} — bản ${k + 1}` : job.name,
          projectDir,
          summary: `${templateLabel(job.template.id)} · ${timing.total.toFixed(1)}s · mood ${moodK}${spoken ? ` · ${spoken.length} đoạn lời thật` : ''}${track ? ` · nhạc «${track.title}»` : ''}${aiNote}`,
          costUsd: meter.usd,
          startedAt: new Date(),
          timings: { ...timings },
          warnings: [...warnings, ...plan.warnings],
        },
        {
          bins: this.deps.bins,
          probe: this.deps.probe,
          sfx: this.deps.sfx,
          signal,
          say: (_st, pr, m) => {
            if (pr >= 0) say(v0 + vShare * built * pr, 'build', `Video ${k + 1}: ${m}`)
          },
          warn: (m) => v.warnings.push(m),
        },
      )
      const project = mine ? applyStyle(fin.project, mine, { titles: !!pts, text: look !== 'box' && look !== 'slim' }) : fin.project
      project.settings.brandId = brand?.id ?? project.settings.brandId
      const straight = this.deps.upright ? await this.deps.upright(project, projectDir).catch(() => [] as string[]) : []
      if (straight.length) v.warnings.push(uprightNote(straight))
      const projectFile = join(projectDir, 'project.json')
      if (job.stickers && !t.reel && job.capcut?.on && this.deps.stickers) {
        const put = await this.deps.stickers(project, projectFile, { tone: pts ? soundTone(pts.kind, moodK) : 'tense', seed, signal }).catch(() => [])
        check()
        if (put?.length) project.stickers = put
        if (!put) warnings.push(NO_STICKERS)
      }
      await writeFile(projectFile, JSON.stringify(project, null, 2))
      await writeFile(join(projectDir, 'project.ai-original.json'), JSON.stringify(project))
      await this.deps.addRecent?.({ name: project.name, file: projectFile, updatedAt: project.updatedAt }).catch(() => undefined)
      v.projectFile = projectFile
      v.durationSec = Math.round(timing.total * 100) / 100
      // video chỉ có nhạc: thiếu cảnh êm thì bản dựng đã nói rõ vì sao ngắn
      const off = t.reel ? null : offTarget(v.durationSec, orderedSec(job, n))
      if (off) v.warnings.push(off)
      if (spoken) v.speech = spoken.map((x) => ({ clip: cat.media.find((m) => m.id === x.clipId)?.name ?? x.clipId, in: x.in, out: x.out, text: x.shown ?? x.text }))
      // (0.9.6) ghi lại lựa chọn của bản này — video sau cùng lượt (và lần dựng lại) đọc để né
      const hookShot = plan.assigned.find((a) => a.section === 'hook')
      v.picks = {
        moments: plan.assigned.map((a) => a.key),
        ...(hookShot ? { hook: { clipId: hookShot.clipId, from: hookShot.in } } : {}),
        ...(spoken ? { speech: spoken.map((x) => ({ clipId: x.clipId, in: x.in, out: x.out, text: (x.shown ?? x.text).slice(0, 200) })) } : {}),
      }
      if (job.cover && this.deps.cover) {
        const head = card?.headline ?? (t.script ? shownText(t.script.hookTitle, wd) : (voice?.hookShown ?? ''))
        await this.deps.cover({ project, projectFile, out: join(projRoot, coverName(vNo(k), head)), title: head, ...(card?.kicker ? { kicker: card.kicker } : {}), ...(t.reel ? { plain: true } : {}), taken: covers, meter, signal }).then(
          (r) => {
            v.thumbnailFile = r.path
            covers.push(r.shot)
          },
          (e: Error) => v.warnings.push(`Chưa làm được ảnh bìa: ${e.message.split('\n')[0].slice(0, 160)}.`),
        )
        check()
      }
      if (job.capcut?.on && this.deps.capcut) {
        say(v0 + vShare * built, 'capcut', `Video ${k + 1}: đang đưa sang CapCut…`)
        await this.deps.capcut(project, projectFile, v.thumbnailFile).then(
          (r) => (v.capcut = { name: r.name, folder: r.folder, notes: r.notes }),
          (e: Error) => v.warnings.push(notSent(e)),
        )
      }
      v.warnings = [...new Set([...plan.warnings, ...v.warnings])]
      if (track) {
        v.music = { title: track.title, path: track.path, ...(track.license ? { license: track.license.code, attribution: track.license.attribution } : {}), why: track.path === p.musicPath ? 'bài bạn chọn' : chosen.includes(track.path) ? 'nhạc trong thư mục source' : [moodLabel(moodK), SOURCE_LABEL[track.source], whyOf.get(track.path)].filter(Boolean).join(' · ') }
        if (track.license && track.license.code !== 'cc0' && track.license.code !== 'pdm') attributions.push(track.license.attribution)
      }
      if (!job.export.on || !this.deps.exportVideo) {
        v.status = 'done'
        say(v0 + vShare, 'build', `Xong video ${k + 1}/${job.count}`)
        continue
      }
      // xuất (không chờ — bản kế tiếp lập EDL trong lúc này); tối đa 2 bản xuất cùng lúc
      while (active.size >= 2) await Promise.race(active)
      const outFile = join(outDir, `${base}_v${vNo(k)}.mp4`)
      const hookEndSec = timing.hook.end
      const exportVideo = this.deps.exportVideo
      const run = (hardware: boolean): Promise<void> =>
        exportVideo({
          project,
          projectFile,
          outFile,
          quality: job.export.quality,
          hardware,
          signal,
          onProgress: (pr) => say(v0 + vShare * (built + (1 - built) * pr), 'export', `Xuất video ${k + 1}/${job.count}${hardware ? '' : ' (phần mềm)'}: ${Math.round(pr * 100)}%`),
        })
      const exp = run(job.export.hardware)
        .catch(async (e: Error) => {
          if (signal.aborted) throw e
          // lỗi mã hoá (VD mã 222: VideoToolbox từ chối, máy đang bận) → thử lại MỘT lần bằng mã hoá phần mềm
          say(v0 + vShare * built, 'export', `Video ${k + 1}: xuất lỗi → đang xuất lại bằng mã hoá phần mềm…`)
          await run(false)
          v.warnings.push(`Lần xuất đầu lỗi (${e.message.split('\n')[0].slice(0, 160)}) → đã tự xuất lại bằng mã hoá phần mềm, video vẫn đầy đủ.`)
        })
        .then(async () => {
          v.videoFile = outFile
          if (this.deps.preview) {
            const pf = outFile.replace(/\.mp4$/i, '.jpg')
            await this.deps.preview(outFile, pf).then(
              () => (v.previewFile = pf),
              () => undefined,
            )
          }
          const th = job.export.thumbnail
          if (th?.on && this.deps.thumbnail && !signal.aborted) {
            say(v0 + vShare, 'export', `Video ${k + 1}: đang tạo thumbnail…`)
            await this.deps
              .thumbnail({ video: outFile, out: thumbPath(outFile), note: th.note, title: card?.headline ?? (t.script ? shownText(t.script.hookTitle, wd) : (voice?.hookShown ?? '')), ...(card?.kicker ? { kicker: card.kicker } : {}), project, hookSec: hookEndSec, signal, meter })
              .then(
                (r) => {
                  v.thumbnailFile = r.path
                  if (r.redrawn) extra.thumbImages++
                  extra.thumbUsd += r.imageUsd ?? 0
                  extra.thumbTokens += r.imageTokens ?? 0
                  v.warnings.push(...r.warnings)
                },
                (e: Error) => v.warnings.push(`Không tạo được thumbnail: ${e.message.split('\n')[0].slice(0, 200)}`),
              )
          }
          v.status = 'done'
          this.update(s, {}, true)
        })
        .catch((e: Error) => {
          v.status = signal.aborted ? 'cancelled' : 'error'
          v.error = e.message.split('\n')[0].slice(0, 300)
          this.update(s, {}, true)
        })
      const tracked = exp.finally(() => active.delete(tracked))
      active.add(tracked)
      exports.push(tracked)
    }
    await Promise.all(exports)
    check()
    lap('variants')
    const songs = new Set(s.variants.flatMap((v) => (v.music ? [v.music.path] : []))).size
    if (!p.musicPath && songs && songs < s.variants.filter((v) => v.music).length)
      warnings.push(`Kho nhạc chỉ có ${songs} bài hợp không khí này cho ${job.count} video, nên có video dùng lại bài (bài đủ dài thì lấy đoạn khác). Muốn mỗi video một bài thì thêm vài bài ${moodLabel(mood).toLowerCase()} vào một dự án CapCut bất kỳ.`)

    // ── 5. BÁO CÁO MẺ ──
    if (attributions.length && job.export.on) await writeFile(join(outDir, batch ? `attribution_v${batch.index + 1}.txt` : 'attribution.txt'), `Nhạc dùng trong các video (giấy phép yêu cầu ghi nguồn):\n${[...new Set(attributions)].map((a) => `- ${a}`).join('\n')}\n`)
    const told = talks.flatMap(({ script: x }) => (x ? [{ ...(x.angle ? { angle: x.angle } : {}), hook: x.hook, hookTitle: x.hookTitle, points: x.points.map((y) => ({ ...(y.label ? { label: y.label } : {}), title: y.title, say: y.say })), ending: x.ending, by: x.by }] : []))
    const report = {
      job: s.id,
      name: job.name,
      template: job.template.id,
      ...(told.length ? { script: told[0] } : {}),
      ...(told.length > 1 ? { scripts: told } : {}),
      createdAt: new Date(s.createdAt).toISOString(),
      timings,
      costUsd: Math.round(meter.usd * 1000) / 1000,
      costs: costs(),
      source: { folders: cat.folders, clips: cat.clips.length, claudeSeen: cat.seen, claudeFresh: cat.fresh, topic: cat.topic, timings: cat.timings },
      variants: s.variants,
      warnings,
    }
    if (job.export.on) await writeFile(join(outDir, batch ? `report_v${batch.index + 1}.json` : 'report.json'), JSON.stringify(report, null, 2))
    else await writeFile(join(projRoot, batch ? `report_v${batch.index + 1}.json` : 'report.json'), JSON.stringify(report, null, 2))
    const ok = s.variants.filter((v) => v.status === 'done').length
    if (!ok) throw new Error(s.variants.find((v) => v.error)?.error ?? 'Không dựng được bản nào')
    const c = costs()
    this.update(s, { timings, costUsd: meter.usd || undefined, costs: c, notes: [...new Set(warnings)] })
    const cl = costLine(c)
    this.finishState(s, 'done', `Xong ${ok}/${job.count} video${s.variants.some((v) => v.capcut) ? ' · đã có trong CapCut' : ''}${cl ? ` · ${cl}` : ''}${warnings.length ? ` · ${warnings.length} lưu ý` : ''}`)
  }
}

const NO_STICKERS = 'CapCut trên máy này chưa có nhãn dán nào app dùng được. Dán thử vài nhãn trong một dự án CapCut bất kỳ, lần dựng sau app tự lấy.'

const emptyCatalog = (folders: string[]): Catalog => ({ folders, clips: [], media: [], audio: [], ignored: [], topic: '', seen: 0, fresh: 0, timings: {}, eyes: {}, verdicts: [] })

/** (0.16) số giây người dùng đặt cho video này; lời người dùng tự ghi thì dài ngắn theo lời, không so (hàm thuần) */
function orderedSec(job: TemplateJob, talk: number): number | undefined {
  if (job.template.id !== 'news') {
    const { points, scripts, durationSec } = job.template.params
    return scripts?.length || (points.length && !talk) ? undefined : durationSec
  }
  const { body, scripts, durationSec } = job.template.params
  return body.form === 'voice' && body.ai && !body.narration && !body.voiceFile && !scripts?.length ? durationSec : undefined
}
/** (0.16) lệch hơn 15% thì nói thẳng ở đúng video đó, đừng để người dùng mở CapCut ra mới biết (hàm thuần) */
export const offTarget = (sec: number, want?: number): string | null =>
  !want || Math.abs(sec - want) <= want * 0.15 ? null : `Dài ${Math.round(sec)} giây, ${sec < want ? 'ngắn' : 'dài'} hơn ${Math.round(want)} giây bạn đặt.`

/** những gì app hiểu + cách xếp, để người dùng đọc; `scripts` = kịch bản theo thứ tự video, rỗng = Thời sự (hàm thuần) */
export function planOf(cat: Pick<Catalog, 'clips' | 'topic'>, scripts: PointsScript[], illustrate: PointsParams['illustrate'], costUsd: number, warnings: string[], missing: PointsParams['missing'] = 'card', voice?: TtsProvider, form: PointsParams['form'] = 'voice'): JobPlan {
  const draw = shareImages(illustrate, scripts)
  // chọn tạo cảnh AI thì ý thiếu cảnh chờ cảnh AI, chưa lấy cảnh gần nhất
  const near = scripts.map((x, k) => (missing === 'ai' || form === 'live' || form === 'music' ? [] : nearPoints(missing, x.points, draw[k])))
  const list = scripts.map(
    (x, k): PlanScript => ({
      ...(x.about ? { topic: x.about } : {}),
      ...(x.angle ? { angle: x.angle } : {}),
      hook: x.hook,
      hookTitle: x.hookTitle,
      ...(x.kicker ? { kicker: x.kicker } : {}),
      ...(x.headline ? { headline: x.headline } : {}),
      ...(x.hookClip ? { hookClip: x.hookClip } : {}),
      ...(x.hookAt === undefined ? {} : { hookAt: x.hookAt }),
      ...(x.ai ? { ai: true } : {}),
      points: x.points.map((y, i) => ({ ...(y.label ? { label: y.label } : {}), title: y.title, say: y.say, ...(near[k].includes(i) ? { clipIds: y.nearIds ?? [], near: true } : { clipIds: y.clipIds }), ...(draw[k].includes(i) ? { image: y.scene || y.title } : {}), ...(y.at ? { at: y.at } : {}), ...(y.slow ? { slow: true } : {}) })),
      ending: x.ending,
      sec: x.sec ?? (form === 'text' ? textSec(x) : scriptSec(x, voice)),
    }),
  )
  // source quá nhiều clip thì bảng kế hoạch vẫn phải có đủ những clip sẽ dùng
  const uses = new Set(list.flatMap((x) => [x.hookClip, ...x.points.flatMap((y) => y.clipIds)]))
  const clips = cat.clips.length <= 200 ? cat.clips : [...cat.clips.filter((c) => uses.has(c.id)), ...cat.clips.filter((c) => !uses.has(c.id))].slice(0, 200)
  return {
    topic: cat.topic,
    clips: clips.map((c) => {
      const seen = [c.subject, ...[...c.highlights].sort((a, b) => b.importance - a.importance).slice(0, 2).map((h) => h.what)].filter((x): x is string => !!x?.trim())
      return {
        id: c.id,
        name: c.name,
        ...(c.path ? { path: c.path } : {}),
        kind: c.kind,
        durationSec: Math.round(c.durationSec * 10) / 10,
        what: [...new Set(seen)].join('; ').slice(0, 180),
        ...(c.unusable ? { skip: c.filtered ?? 'clip không dùng được' } : {}),
      }
    }),
    script: list[0] ?? null,
    ...(list.length > 1 ? { scripts: list } : {}),
    sec: list[0]?.sec ?? 0,
    costUsd: Math.round(costUsd * 1000) / 1000,
    warnings: [...new Set(warnings)],
  }
}

/** (0.18) cắt theo nhạc xong thì bảng cảnh ghi đúng giây đã lấy, không còn là số ước lúc chưa có nhạc (hàm thuần) */
export function exactCuts(plan: JobPlan, k: number, cuts: Pick<Assigned, 'in' | 'out' | 'speed'>[]): JobPlan {
  const r2 = (v: number): number => Math.round(v * 100) / 100
  const fix = (x: PlanScript): PlanScript => (x.points.length !== cuts.length ? x : { ...x, points: x.points.map((p, i) => (p.at ? { ...p, at: { from: r2(cuts[i].in), to: r2(cuts[i].out) }, slow: cuts[i].speed < 1 } : p)) })
  return { ...plan, ...(plan.scripts ? { scripts: plan.scripts.map((x, i) => (i === k ? fix(x) : x)) } : {}), ...(k === 0 && plan.script ? { script: fix(plan.script) } : {}) }
}

const hashId = (s: string): string => {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return (h >>> 0).toString(36)
}

/** nhịp theo file nhạc → nhịp trên timeline theo các đoạn phát nối tiếp */
export function mapBeats(segments: { in: number; out: number }[], beats: number[]): number[] {
  const out: number[] = []
  let t0 = 0
  for (const sg of segments) {
    for (const b of beats) if (b >= sg.in - 1e-6 && b < sg.out - 1e-6) out.push(Math.round((t0 + b - sg.in) * 1000) / 1000)
    t0 += sg.out - sg.in
  }
  return out
}
