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
import { autoPickable, chooseMusicWindow, pickTrack, type LibTrack, type MusicFeatures, type MusicMood } from '@shared/music-mood'
import type { RecentProject } from '@shared/ipc'
import type { Project } from '@shared/schema/project'
import type { TtsProvider } from '@shared/schema/settings'
import type { EditingStyle } from '@shared/schema/style'
import { wordingOn } from '@shared/templates/wording'
import { costLine, TemplateJobSchema, withHookHeadline, type JobCosts, type JobState, type JobStatus, type NewsParams, type TemplateJob, type TemplateJobInput } from '@shared/templates/job'
import { estimateSpeechSec, sectionTiming, speechTarget, type SectionTiming } from '@shared/templates/timing'
import type { VoiceEmotion } from '@shared/tts-voices'
import { localStamp } from '@shared/time'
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
import { buildCatalog, type Catalog, type CatalogDeps } from './catalog'
import { applySourceFilter, offTopicCheck } from './source-filter'
import { writeNarration } from './narration'
import { shownEntry, shownText, toSpoken } from './wording'
import { directEdit, type Directives } from './directives'
import { notesSfxRules } from '@shared/templates/sfx-cues'
import { pickSpeech, type BrainCache, type SpeechClip, type SpeechPlan } from './editor'
import type { ClipInfo } from './grid'
import { gossipStyle, redSubStyle, smallSubStyle, wordRevealSubs } from './look'
import { guessMood, pickMusic, shortlist } from './music-director'
import { planNews, type PlannedCard, type PlannedInsert } from './news/plan'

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
  /** giọng AI: `voice` của job (bỏ trống = giọng trong Cài đặt) → client + cấu hình; ném lỗi rõ ràng nếu chưa dùng được */
  tts(voice?: TtsProvider): Promise<{ client: TtsClient; cfg: TtsProvider }>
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
  sfx(id: string): Promise<string>
  style(id?: string): Promise<EditingStyle>
  brand(id?: string): Promise<BrandKit | null>
  /** thư mục chứa dự án (mỗi bản một thư mục con) */
  projectsDir(): Promise<string>
  /** thư mục xuất mặc định (~/Movies/NSV Edit) */
  outDir(): Promise<string>
  /** xuất MP4 không cần mở cửa sổ (chưa có = chỉ lưu dự án) */
  exportVideo?(r: ExportRequest): Promise<void>
  /** ảnh xem trước (vài khung ghép) từ MP4 đã xuất */
  preview?(videoFile: string, out: string): Promise<void>
  /** (0.9) thumbnail cho nền tảng: Claude chọn khung → AI vẽ lại (không chữ) → dán tít app vẽ; trả đường dẫn + cảnh báo */
  thumbnail?(r: { video: string; out: string; note: string; title: string; kicker?: string; project: Project; hookSec: number; signal: AbortSignal; meter?: UsageMeter }): Promise<{ path: string; warnings: string[]; imageUsd?: number; imageTokens?: number; redrawn?: boolean }>
  addRecent?(item: RecentProject): Promise<void>
  /** (0.9) xoay thẳng clip quay nghiêng trong dự án vừa dựng (sửa tại chỗ) — trả tên file đã xoay */
  upright?(project: Project, projectDir: string): Promise<string[]>
  /**
   * (0.9) nguồn AI tạo cảnh thiếu theo ghi chú (Seedance / ảnh OpenAI) — null = chưa bật nguồn nào.
   * `maxAi` = trần số cảnh AI mỗi lần dựng (Cài đặt → Nguồn media)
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
const safeName = (s: string): string => s.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Video'
const newJobId = (): string => `job_${Date.now().toString(36)}${randomBytes(3).toString('hex')}`

/** Ước lượng thời gian chạy (giây) — để Claude/người dùng biết chờ bao lâu */
export function estimateJobSec(job: TemplateJob, cachedSource: boolean): number {
  const p = job.template.params
  const len = p.durationSec ?? 30
  const source = cachedSource ? 5 : 40
  const voice = 6
  const perVideo = 8 + (job.export.on ? len * (job.export.hardware ? 0.5 : 1.2) : 0)
  return Math.round(source + voice + (perVideo * job.count) / (job.export.on ? 2 : 1) + 5)
}

interface Running {
  ctrl: AbortController
}

const NO_ASR = 'Chưa cài nhận lời nói (whisper.cpp) — bấm «Tự cài nhận lời nói» trong Mẫu nhanh hoặc Cài đặt AI, hoặc chọn thân «Chỉ nhạc» / «Nhạc + giọng AI».'

export class JobQueue {
  private jobs = new Map<string, JobState>()
  private order: string[] = []
  private running: Running | null = null
  private runningId: string | null = null
  /** app đang tắt: không lưu trạng thái huỷ dở, không chạy job tiếp */
  private closing = false
  private waiters = new Map<string, Set<() => void>>()
  private lastSave = new Map<string, number>()
  /** source đã hiểu gần nhất (theo thư mục) — job sau cùng source dùng lại ngay */
  private catalogs = new Map<string, { at: number; cat: Catalog }>()
  /** (0.9.4) catalog đang dựng — bước «Lọc source» và job cùng thư mục không đọc source hai lần */
  private building = new Map<string, Promise<Catalog>>()

  constructor(private deps: RunnerDeps) {}

  /** (0.9.4) hiểu source (giữ 10 phút trong bộ nhớ, dùng chung giữa job và bước «Lọc source») */
  private async catalogFor(
    folders: string[],
    claude: { apiKey: string; model: string } | null,
    o: { meter: UsageMeter; tmpDir: string; signal?: AbortSignal; say?(p: number, m: string): void; warn?(m: string): void },
  ): Promise<Catalog> {
    const catKey = [...folders].sort().join('|') + `|${claude ? 'c' : 'h'}`
    const hit = this.catalogs.get(catKey)
    if (hit && Date.now() - hit.at < 10 * 60_000 && hit.cat.folders.every((f) => existsSync(f))) return hit.cat
    const run = this.building.get(catKey)
    if (run) {
      o.say?.(0.5, 'Đang đọc source (bước «Lọc source» đang đọc dở)…')
      return run
    }
    const p = buildCatalog(folders, {
      bins: this.deps.bins,
      probe: this.deps.probe,
      motion: this.deps.motion,
      motionSheet: this.deps.motionSheet,
      eye: this.deps.eye,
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

  /** Đọc job đã lưu; job đang chạy dở khi app tắt → xếp hàng lại */
  async init(): Promise<void> {
    await mkdir(this.deps.dataDir, { recursive: true })
    const dirs = await readdir(this.deps.dataDir).catch(() => [] as string[])
    const loaded: JobState[] = []
    for (const d of dirs) {
      try {
        const s = JSON.parse(await readFile(join(this.deps.dataDir, d, 'job.json'), 'utf8')) as JobState
        if (!s?.id || !s.job) continue
        if (s.status === 'running') Object.assign(s, { status: 'queued' as JobStatus, stage: 'queued', message: 'Chạy lại sau khi app mở lại', progress: 0 })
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
    if (job.template.id !== 'news') throw new Error('Mẫu này chưa có — hiện dùng được: Thời sự.')
    const id = newJobId()
    const s: JobState = {
      id,
      job: { ...job, seed: job.seed ?? Math.floor(Math.random() * 1e9) },
      status: 'queued',
      progress: 0,
      stage: 'queued',
      message: this.running ? 'Đang chờ job trước xong' : 'Bắt đầu…',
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
    this.update(s, { status, message, stage: status, finishedAt: Date.now(), ...(status === 'done' ? { progress: 1 } : {}), ...(error ? { error } : {}) }, true)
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
      if (t) warnings.push('Chưa cài nhận lời nói (whisper) — phụ đề của giọng thu sẵn được rải đều theo lời bạn gõ, có thể lệch nhịp. Bấm «Tự cài nhận lời nói» để phụ đề khớp từng chữ.')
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
    const p = withHookHeadline(job.template.params as NewsParams)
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
      signal,
      say: (pr, m) => say(0.02 + pr * 0.27, 'source', m),
      warn: (m) => warnings.push(m),
    })
    if (job.useClaude && !claude) warnings.push('Chưa kết nối Claude → chọn khoảnh khắc theo chuyển động hình (kết nối Claude để AI xem và hiểu từng clip).')
    // (0.9.4) LỌC SOURCE + ĐIỂM ĐÃ HỌC: clip hỏng / đã dựng sẵn / trùng cảnh / lạc đề (hoặc người dùng bỏ chọn ở bước
    // «Lọc source») không dùng; clip người dùng hay bỏ / hay chèn ở lần sửa trước được chấm lại khi chọn cảnh
    say(0.29, 'source', job.excludeFiles ? 'Áp danh sách lọc source…' : claude && p.hook.text.trim() ? 'Lọc source: Claude soát clip lạc đề…' : 'Đang lọc source…')
    const [offTopic, prefs] = await Promise.all([
      claude && !job.excludeFiles && p.hook.text.trim()
        ? offTopicCheck(cat0.clips.map((c) => ({ id: c.id, name: c.name, subject: c.subject ?? '' })), p.hook.text, cat0.topic, { claude: { ...claude, meter }, cache: this.deps.brainCache, signal })
        : Promise.resolve(new Map<string, string>()),
      this.deps.prefs ? this.deps.prefs(cat0.media.map((m) => m.path)).catch(() => new Map<string, { s: number; h: number }>()) : Promise.resolve(new Map<string, { s: number; h: number }>()),
    ])
    const filtered = applySourceFilter(cat0, { exclude: job.excludeFiles, offTopic, prefs, keep: p.hook.clip.mode === 'file' ? [p.hook.clip.path] : [] })
    const cat = filtered.cat
    if (filtered.warning) warnings.push(filtered.warning)
    if (prefs.size) this.deps.log?.(`[job ${s.id}] đã học từ lần sửa trước: ${prefs.size} clip có điểm riêng`)
    lap('source')
    check()

    // ── 2. LỜI NÓI CỦA MẪU (thân «giọng của mẫu»): nghe từng clip có tiếng (whisper, cache) ──
    let speechPlan: SpeechPlan | null = null
    const speechMedia = new Map<string, MediaEntry>()
    const brainCfg = job.useClaude ? await (this.deps.brain ?? this.deps.claude)() : null
    const brainC = brainCfg ? { ...brainCfg, meter } : null
    const userKicker = p.hook.card.kicker.trim()
    const needCard = (p.look === 'gossip' || p.newsbox.on) && !p.hook.card.headline?.trim()
    const notes = p.notes?.trim() || undefined
    const hookEst = estimateSpeechSec(p.hook.text)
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
      if (!brainC) throw new Error('«AI viết lời thân» cần kết nối Claude (Cài đặt → Kết nối Claude) — hoặc chọn «Tự ghi» rồi gõ lời.')
      say(0.355, 'brain', 'Claude đang viết lời thân theo hook + footage…')
      const target = Math.max(6, (p.durationSec ?? 30) - hookEst - 0.95 - (p.cta.on ? 3 : 0))
      narr = await writeNarration(
        {
          hook: p.hook.text,
          ...(p.hook.card.headline?.trim() ? { headline: p.hook.card.headline.trim() } : {}),
          ...(notes ? { notes } : {}),
          ...(cat.topic ? { topic: cat.topic } : {}),
          clips: cat.clips,
          targetSec: target,
          ...(job.batch ? { variant: { index: job.batch.index, total: job.batch.total } } : {}),
        },
        { claude: brainC, ...(this.deps.brainCache ? { cache: this.deps.brainCache } : {}), signal },
      )
      this.deps.log?.(`[job ${s.id}] lời thân Claude viết (${narr.split(' ').length} chữ): ${narr}`)
      lap('brain')
      check()
    }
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
    const needSec0 =
      p.body.form === 'music' ? p.durationSec! : p.body.form === 'speech' ? hookEst + 0.35 + (speechPlan?.cuts[0]?.sec ?? 20) + ctaEst : hookEst + 0.35 + (voiceFileSec || estimateSpeechSec(narr)) + 0.6 + ctaEst

    // ── 5a. (0.9.4) ĐẠO DIỄN THEO GHI CHÚ chạy SONG SONG với chọn nhạc (hai lượt Claude độc lập — trước đây nối đuôi nhau).
    // Tít đưa cho đạo diễn: tít người dùng gõ / Claude viết khi chọn lời mẫu (tít Claude viết lúc chọn nhạc chưa có ở đây).
    let forceHook: { clipId: string; from?: number; what?: string } | undefined
    const hc = p.hook.clip
    if (hc.mode === 'file') {
      const want = hc.path.normalize('NFC')
      const m = cat.media.find((x) => x.path.normalize('NFC') === want) ?? cat.media.find((x) => basename(x.path).normalize('NFC') === basename(want))
      if (m) forceHook = { clipId: m.id, ...(hc.from !== undefined ? { from: hc.from } : {}) }
      else warnings.push(`Không thấy file mở đầu «${basename(hc.path)}» trong thư mục source → AI tự chọn cảnh mở đầu.`)
    }
    const ai = this.deps.aiFootage ? await this.deps.aiFootage().catch(() => null) : null
    const wantDirect = Boolean(notes || (hc.mode === 'auto' && brainC))
    const directT0 = Date.now()
    const dirP: Promise<Directives | null> = wantDirect
      ? directEdit(
          {
            hook: p.hook.text,
            ...((p.hook.card.headline?.trim() || speechPlan?.headline) ? { headline: p.hook.card.headline?.trim() || speechPlan?.headline } : {}),
            ...(notes ? { notes } : {}),
            bodyForm: p.body.form,
            ...((p.body.form === 'voice' ? narr : speechPlan?.cuts[0]?.segments.map((x) => x.text).join(' ')) ? { bodyText: p.body.form === 'voice' ? narr : speechPlan?.cuts[0]?.segments.map((x) => x.text).join(' ') } : {}),
            totalSec: needSec0,
            wantHook: hc.mode === 'auto' && !forceHook,
            ...(mem.hooks.length ? { avoidHooks: mem.hooks } : {}),
            clips: cat.clips,
            ...(cat.topic ? { topic: cat.topic } : {}),
            // chưa bật nguồn AI vẫn cho Claude chỉ ra chỗ thiếu cảnh → báo rõ cần bật Seedance / OpenAI (không tạo gì)
            maxMissing: ai ? ai.maxAi : 3,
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
    const userMood = p.mood === 'auto' ? undefined : p.mood
    let mood: MusicMood = userMood ?? guessMood(`${p.hook.text} ${p.hook.card.headline ?? ''}`)
    let hookSfx: HookSfx | undefined
    let ranked: string[] = []
    const whyOf = new Map<string, string>()
    let cardFromMusic: { kicker?: string; headline?: string } = {}
    let tracks: LibTrack[] = []
    if (p.musicPath) {
      const f = await this.deps.music.features(p.musicPath).catch(() => null)
      if (f) tracks = [{ path: p.musicPath, title: basename(p.musicPath), durationSec: f.durationSec, bpm: f.bpm, mood, scores: {} as LibTrack['scores'], manual: true, source: 'folder', naturalEnd: f.naturalEnd, energy: f.energy }]
      else warnings.push(`Không đọc được file nhạc ${basename(p.musicPath)} — app tự chọn nhạc.`)
    }
    if (!tracks.length) {
      const lib = (await this.deps.music.library().catch(() => [] as LibTrack[])).filter(autoPickable)
      const pool = userMood && lib.some((t) => t.mood === userMood) ? lib.filter((t) => t.mood === userMood) : lib
      const cands = shortlist(pool, needSec0)
      const bodyText = p.body.form === 'voice' ? narr : (speechPlan?.cuts[0]?.segments.map((x) => x.text).join(' ') ?? '')
      const brief = { hook: p.hook.text, headline: p.hook.card.headline?.trim() || speechPlan?.headline, bodyForm: p.body.form, bodyText, totalSec: needSec0, count: job.count, mood: userMood, topic: cat.topic, card: needCard && !speechPlan?.headline, ...(notes ? { notes } : {}) }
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
        if (ranked.length < Math.min(job.count, 2) && this.deps.music.search) {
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
        if (ranked.length && ranked.length < job.count) warnings.push(`Chỉ có ${ranked.length} bài nhạc hợp hook cho ${job.count} bản — các bản sau dùng bài gần nhất theo mood (có thể trùng). Thêm nhạc vào Kho nhạc để mỗi bản một bài.`)
        if (!ranked.length) warnings.push('Claude thấy kho nhạc không có bài hợp hook — tạm dùng bài gần nhất theo mood. Thêm nhạc hợp vào Kho nhạc để video hay hơn.')
      } else {
        // không có Claude: như cũ — đúng mood, thiếu thì tìm online theo mood
        tracks = lib.filter((t) => t.mood === mood)
        if (tracks.length < Math.min(job.count, 2) && this.deps.music.online) {
          say(0.37, 'music', 'Kho nhạc thiếu mood này — đang tìm nhạc cho phép dùng thương mại…')
          const got = await this.deps.music.online(mood, needSec0, signal).catch((e: Error) => {
            warnings.push(`Không tìm được nhạc online: ${e.message.split('\n')[0]}`)
            return [] as LibTrack[]
          })
          tracks = [...tracks, ...got]
        }
        if (!tracks.length) tracks = lib
      }
    }
    lap('music')
    check()

    // khung tít (kiểu «Hóng biến»): tít người dùng → Claude viết → lời hook; nhãn người dùng ('auto' = Claude chọn)
    const claudeCard = speechPlan?.headline ? { kicker: speechPlan.kicker, headline: speechPlan.headline } : cardFromMusic
    const card: PlannedCard | null =
      p.look === 'gossip' || p.newsbox.on
        ? {
            kicker: userKicker === 'auto' ? claudeCard.kicker || 'CHẤN ĐỘNG' : userKicker || undefined,
            headline: shownText(p.hook.card.headline?.trim() || claudeCard.headline || p.hook.text, wd),
            slot: p.hook.card.slot,
          }
        : null
    // (0.9.6) tít dài / to quá khung (hook dài «Giống lời hook», tít Claude / file kịch bản dài) → Claude rút gọn cho chữ
    // trong box đủ to, hộp không che nửa khung. Giọng đọc vẫn đọc đủ lời hook
    if (card) {
      const c = await compactTitle(
        { text: card.headline, hook: p.hook.text, ar: job.aspect, kind: p.newsbox.on ? 'newsbox' : 'newscard', hasKicker: Boolean(card.kicker) },
        { claude: brainC, ...(this.deps.brainCache ? { cache: this.deps.brainCache } : {}), signal, warn: (m) => warnings.push(m) },
      )
      if (c.by !== 'fit' && c.text && c.text !== card.headline) {
        warnings.push(`Tít dài quá khung → ${c.by === 'claude' ? 'Claude' : 'app'} rút gọn cho chữ đủ to: «${c.text}» (giọng đọc vẫn đọc đủ lời hook).`)
        this.deps.log?.(`[job ${s.id}] tít rút gọn (${c.by}): «${card.headline}» → «${c.text}»`)
        card.headline = shownText(c.text, wd)
      }
      check()
    }

    // ── 4. VOICE: hook (+ lời thân) — song song, dùng lại câu đã đọc cùng giọng & cảm xúc ──
    say(0.38, 'voice', 'Đang tạo voice AI…')
    const { client, cfg } = await this.deps.tts(p.hook.voice)
    const emotion: VoiceEmotion = p.hook.emotion === 'auto' ? EMOTION_BY_MOOD[mood] : p.hook.emotion
    // giọng AI chỉ đọc lời thân khi KHÔNG có file giọng thu sẵn
    const bodyText = p.body.form === 'voice' && !voiceFile ? narr : ''
    // (0.9.5) lưu ý giọng đọc: «9k» → «9 nghìn», luật người dùng ghi — chữ trên màn hình vẫn như đã gõ
    const hookSay = toSpoken(p.hook.text, wd)
    const bodySay = toSpoken(bodyText, wd)
    if (hookSay.swaps.length + bodySay.swaps.length) this.deps.log?.(`[job ${s.id}] giọng đọc đổi ${hookSay.swaps.length + bodySay.swaps.length} chỗ: ${[...hookSay.swaps, ...bodySay.swaps].map((x) => `${x.written} → ${x.spoken}`).join('; ').slice(0, 200)}`)
    const lines = [
      { text: hookSay.text, lineId: 'hook', scene: 'hook', emotion, ...(bodyText ? { nextText: bodySay.text.slice(0, 300) } : {}) },
      ...(bodyText ? [{ text: bodySay.text, lineId: 'body', scene: 'body', emotion, previousText: hookSay.text }] : []),
    ]
    const vr = await generateVoices(lines, { dir: this.deps.voiceDir, tts: client, cfg, bins: this.deps.bins, sameVoiceOnly: true, signal })
    if (!vr.items[0]) throw new Error(`Không tạo được voice hook: ${vr.errors[0] ?? 'lỗi giọng AI'}`)
    if (bodyText && !vr.items[1]) throw new Error(`Không tạo được voice lời thân: ${vr.errors[0] ?? 'lỗi giọng AI'}`)
    // chữ hiện (phụ đề, mốc từng chữ) theo lưu ý chữ: gộp lại chỗ đổi khi đọc, giá gọn / che giá, luật chữ
    const hookEntry = shownEntry(ttsMediaEntry(this.deps.voiceDir, vr.items[0]), wd, hookSay.swaps)
    const bodyEntry = recBody ? shownEntry(recBody, wd) : bodyText && vr.items[1] ? shownEntry(ttsMediaEntry(this.deps.voiceDir, vr.items[1]), wd, bodySay.swaps) : null
    // giọng thu sẵn: phụ đề theo lời người dùng gõ (đúng chính tả) nếu có, mốc từng chữ theo lời nghe được
    const bodyShown = shownText(voiceFile ? narr : bodyText, wd)
    const hookShown = shownText(p.hook.text, wd)
    // chữ thân / CTA người dùng gõ → chữ hiện (tít đã áp ở `card`)
    const shownP: NewsParams = wd
      ? { ...p, texts: { ...p.texts, lines: p.texts.lines.map((x) => shownText(x, wd)) }, cta: { ...p.cta, ...(p.cta.text ? { text: shownText(p.cta.text, wd) } : {}) } }
      : p
    const speechOf = (m: MediaEntry): number => {
      const ch = m.transcript?.[0]
      return ch ? Math.min(m.durationSec ?? ch.out + 0.1, ch.out + 0.1) - Math.max(0, ch.in - 0.04) : (m.durationSec ?? estimateSpeechSec(m.description ?? ''))
    }
    lap('voice')
    check()

    // ── 4. TỪNG BẢN: lập EDL → dựng → lưu → xuất (2 bản xuất song song, chồng với bước lập bản kế) ──
    const brand = await this.deps.brand(job.brandId)
    const style0 = await this.deps.style(job.styleId)
    const style1 = p.look === 'gossip' && p.subtitleSize === 'big' ? gossipStyle(style0, brand) : style0
    // phụ đề đỏ viền trắng như mẫu (0.9.1, mặc định) · nhỏ gọn trắng (0.9) · «big» = kiểu hóng biến to từng cụm như 0.8
    const style2 = p.subtitleSize === 'red' ? redSubStyle(style1) : p.subtitleSize === 'small' ? smallSubStyle(style1, brand) : style1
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
    const claudeHook = !forceHook && dir.hook ? { clipId: dir.hook.clipId, from: dir.hook.from, what: dir.hook.why } : undefined
    if (dir.missing.length && !ai) warnings.push(`Ghi chú cần ${dir.missing.length} cảnh không có trong source (${dir.missing.map((m) => m.prompt).join('; ').slice(0, 160)}) nhưng app CHƯA tạo được vì chưa bật nguồn AI — dán khoá Seedance (BytePlus) / OpenAI ở Cài đặt → Nguồn media rồi dựng lại.`)
    const inserts: PlannedInsert[] = []
    let aiNote = ''
    const extra = { aiScenes: 0, aiCredits: 0, aiUsd: 0, aiTokens: 0, thumbImages: 0, thumbUsd: 0, thumbTokens: 0 }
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
      Object.assign(extra, { aiScenes: res.made, aiCredits: res.credits ?? 0, aiUsd: res.usd ?? 0, aiTokens: res.tokens ?? 0 })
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
    const usedTracks = new Set<string>(mem.tracks)
    const exports: Promise<void>[] = []
    const active = new Set<Promise<void>>()
    const vShare = 0.58 / job.count
    const attributions: string[] = []

    for (let k = 0; k < job.count; k++) {
      check()
      const v = s.variants[k]
      v.status = 'running'
      const v0 = 0.4 + k * vShare
      say(v0, 'build', `Dựng bản ${k + 1}/${job.count}…`)
      const seed = (job.seed ?? 1) + (vNo(k) - 1) * 7919
      // lời của mẫu cho bản này (Claude cắt ít cách hơn số bản → dùng lại vòng tròn)
      const cut = speechPlan ? speechPlan.cuts[k % speechPlan.cuts.length] : null
      // nhạc của bản này: theo thứ tự Claude xếp, mỗi bản một bài; hết thì app tự chọn theo mood
      // lượt nhiều hook: bài các video khác đã dùng bị loại (0.9.6, sổ của lượt) → lấy bài hợp nhất còn lại. Chưa có video
      // nào xong (job cũ / chạy lại lẻ) thì như trước: video thứ i lấy bài hạng (i mod 3)
      const freeRanked = ranked.filter((x) => !usedTracks.has(x))
      const rankedPath = freeRanked[batch && !mem.videos ? batch.index % Math.min(3, Math.max(1, freeRanked.length)) : 0]
      const track = (rankedPath && tracks.find((t) => t.path === rankedPath)) || pickTrack(tracks, mood, needSec0, { exclude: usedTracks, seed })
      let feat: MusicFeatures | null = null
      if (track) {
        usedTracks.add(track.path)
        feat = await this.deps.music.features(track.path).catch(() => null)
      }
      // thời lượng 3 phần ↔ cửa sổ nhạc (2 vòng: canh CTA vào phách mạnh, rồi chọn lại đoạn nhạc cho đúng tổng)
      const bodyIn =
        p.body.form === 'music'
          ? ({ form: 'music', durationSec: p.durationSec! } as const)
          : p.body.form === 'speech'
            ? ({ form: 'speech', speechSec: cut?.sec ?? 0 } as const)
            : ({ form: 'voice', narrationSec: speechOf(bodyEntry!), durationSec: p.durationSec } as const)
      let timing: SectionTiming = sectionTiming({ hookVoiceSec: speechOf(hookEntry), body: bodyIn, cta: p.cta })
      if (timing.error) throw new Error(timing.error)
      let tlBeats: number[] = []
      let window = feat ? chooseMusicWindow(feat, timing.total, timing.cta ? { anchorSec: timing.cta.start } : {}) : null
      for (let pass = 0; pass < 2 && feat && window; pass++) {
        const mapped = mapBeats(window.segments, feat.beats)
        const down = mapBeats(window.segments, feat.downbeats)
        tlBeats = mapped
        timing = sectionTiming({ hookVoiceSec: speechOf(hookEntry), body: bodyIn, cta: p.cta, beats: mapped, downbeats: down })
        if (timing.error) throw new Error(timing.error)
        if (pass === 0) window = chooseMusicWindow(feat, timing.total, timing.cta ? { anchorSec: timing.cta.start } : {})
      }
      const musicEntry: MediaEntry | null =
        track && feat ? { id: `mus${hashId(track.path)}`, path: track.path, name: basename(track.path), kind: 'audio', role: 'music', durationSec: feat.durationSec, hasAudio: true, codes: [], description: track.title } : null
      const plan = planNews({
        job,
        params: shownP,
        mood,
        card,
        ...(hookSfx ? { hookSfx } : {}),
        speech: cut
          ? {
              segments: wd ? cut.segments.map((x) => ({ ...x, shown: shownText(x.shown || x.text, wd) })) : cut.segments,
              media: [...new Set(cut.segments.map((x) => x.clipId))].flatMap((id) => (speechMedia.get(id) ? [shownEntry(speechMedia.get(id)!, wd)] : [])),
            }
          : null,
        jobId: s.id,
        variant: vNo(k),
        seed,
        clips: cat.clips,
        media: cat.media,
        hook: { entry: hookEntry, text: hookShown },
        body: bodyEntry ? { entry: bodyEntry, text: bodyShown } : null,
        music: musicEntry && window ? { entry: musicEntry, window } : null,
        timing,
        beats: tlBeats,
        used,
        hookUsed,
        ...(forceHook ? { forceHook } : k === 0 && claudeHook ? { forceHook: claudeHook } : {}),
        pace: dir.pace,
        fx: dir.fx,
        // (0.9.4) SFX theo nội dung: luật trong ghi chú («khi nhắc đến giá có sfx tiền») + chữ Claude chọn theo lời
        sfxRules: [...notesSfxRules(p.notes), ...dir.sfx],
        ...(inserts.length ? { inserts } : {}),
      })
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
          projectName: batch ? `${batch.name} — video ${vNo(k)}` : job.count > 1 ? `${job.name} — bản ${k + 1}` : job.name,
          projectDir,
          summary: `Mẫu nhanh Thời sự · ${timing.total.toFixed(1)}s · mood ${mood}${cut ? ` · ${cut.segments.length} đoạn lời mẫu` : ''}${track ? ` · nhạc «${track.title}»` : ''}${aiNote}`,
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
            if (pr >= 0) say(v0 + vShare * 0.35 * pr, 'build', `Bản ${k + 1}: ${m}`)
          },
          warn: (m) => v.warnings.push(m),
        },
      )
      const project = fin.project
      project.settings.brandId = brand?.id ?? project.settings.brandId
      const straight = this.deps.upright ? await this.deps.upright(project, projectDir).catch(() => [] as string[]) : []
      if (straight.length) v.warnings.push(uprightNote(straight))
      const projectFile = join(projectDir, 'project.json')
      await writeFile(projectFile, JSON.stringify(project, null, 2))
      await writeFile(join(projectDir, 'project.ai-original.json'), JSON.stringify(project))
      await this.deps.addRecent?.({ name: project.name, file: projectFile, updatedAt: project.updatedAt }).catch(() => undefined)
      v.projectFile = projectFile
      v.durationSec = Math.round(timing.total * 100) / 100
      if (cut) v.speech = cut.segments.map((x) => ({ clip: cat.media.find((m) => m.id === x.clipId)?.name ?? x.clipId, in: x.in, out: x.out, text: x.shown ?? x.text }))
      // (0.9.6) ghi lại lựa chọn của bản này — video sau cùng lượt (và lần dựng lại) đọc để né
      const hookShot = plan.assigned.find((a) => a.section === 'hook')
      v.picks = {
        moments: plan.assigned.map((a) => a.key),
        ...(hookShot ? { hook: { clipId: hookShot.clipId, from: hookShot.in } } : {}),
        ...(cut ? { speech: cut.segments.map((x) => ({ clipId: x.clipId, in: x.in, out: x.out, text: (x.shown ?? x.text).slice(0, 200) })) } : {}),
      }
      v.warnings = [...new Set([...plan.warnings, ...v.warnings])]
      if (track) {
        v.music = { title: track.title, path: track.path, ...(track.license ? { license: track.license.code, attribution: track.license.attribution } : {}), ...(whyOf.get(track.path) ? { why: whyOf.get(track.path) } : {}) }
        if (track.license && track.license.code !== 'cc0' && track.license.code !== 'pdm') attributions.push(track.license.attribution)
      }
      if (!job.export.on || !this.deps.exportVideo) {
        v.status = 'done'
        say(v0 + vShare, 'build', `Xong bản ${k + 1}/${job.count}`)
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
          onProgress: (pr) => say(v0 + vShare * (0.35 + 0.65 * pr), 'export', `Xuất bản ${k + 1}/${job.count}${hardware ? '' : ' (phần mềm)'}: ${Math.round(pr * 100)}%`),
        })
      const exp = run(job.export.hardware)
        .catch(async (e: Error) => {
          if (signal.aborted) throw e
          // lỗi mã hoá (VD mã 222: VideoToolbox từ chối, máy đang bận) → thử lại MỘT lần bằng mã hoá phần mềm
          say(v0 + vShare * 0.35, 'export', `Bản ${k + 1}: xuất lỗi → đang xuất lại bằng mã hoá phần mềm…`)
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
            say(v0 + vShare, 'export', `Bản ${k + 1}: đang tạo thumbnail…`)
            await this.deps
              .thumbnail({ video: outFile, out: thumbPath(outFile), note: th.note, title: card?.headline ?? hookShown, ...(card?.kicker ? { kicker: card.kicker } : {}), project, hookSec: hookEndSec, signal, meter })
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

    // ── 5. BÁO CÁO MẺ ──
    if (attributions.length && job.export.on) await writeFile(join(outDir, batch ? `attribution_v${batch.index + 1}.txt` : 'attribution.txt'), `Nhạc dùng trong các video (giấy phép yêu cầu ghi nguồn):\n${[...new Set(attributions)].map((a) => `- ${a}`).join('\n')}\n`)
    const report = {
      job: s.id,
      name: job.name,
      template: 'news',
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
    this.update(s, { timings, costUsd: meter.usd || undefined, costs: c })
    const cl = costLine(c)
    this.finishState(s, 'done', `Xong ${ok}/${job.count} video${cl ? ` · ${cl}` : ''}${warnings.length ? ` · ${warnings.length} lưu ý` : ''}`)
  }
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
