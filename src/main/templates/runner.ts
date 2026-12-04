/**
 * HÀNG ĐỢI JOB «MẪU NHANH» — một job = một mẻ N video từ cùng source, chạy không cần người:
 *   source (1 lần cho cả mẻ) → voice AI (song song, cache theo chữ + giọng + cảm xúc) → mỗi bản: chọn nhạc theo mood,
 *   canh nhạc, lập EDL, dựng (finishEdit: QA + báo cáo), lưu dự án → xuất MP4 (2 bản xuất cùng lúc, chồng với bước
 *   lập bản kế tiếp).
 * Job lưu ở <dataDir>/<id>/job.json — tắt app mở lại vẫn thấy; job đang chạy dở được chạy lại từ đầu (đã có cache).
 * Tiến độ phát ra `onEvent` cho cửa sổ app và cổng điều khiển (Claude qua MCP).
 */
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { MediaEntry } from '@shared/brain/media-index'
import type { BrandKit } from '@shared/library'
import { autoPickable, chooseMusicWindow, pickTrack, type LibTrack, type MusicFeatures, type MusicMood } from '@shared/music-mood'
import type { RecentProject } from '@shared/ipc'
import type { Project } from '@shared/schema/project'
import type { TtsProvider } from '@shared/schema/settings'
import type { EditingStyle } from '@shared/schema/style'
import { TemplateJobSchema, type JobState, type JobStatus, type NewsParams, type TemplateJob, type TemplateJobInput } from '@shared/templates/job'
import { estimateSpeechSec, sectionTiming, type SectionTiming } from '@shared/templates/timing'
import type { VoiceEmotion } from '@shared/tts-voices'
import { localStamp } from '@shared/time'
import type { TtsClient } from '../ai/providers/types'
import { UsageMeter } from '../brain/claude/client'
import { finishEdit } from '../brain/finish'
import { generateVoices } from '../brain/voice/generate'
import { ttsMediaEntry } from '../brain/voice/tts-stage'
import type { MotionAnalysis } from '../media/analyze'
import type { FfmpegBins } from '../media/ffmpeg'
import type { ProbeResult } from '@shared/ipc'
import { buildCatalog, type Catalog, type CatalogDeps } from './catalog'
import { planNews } from './news/plan'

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
  /** Claude (null = chưa kết nối) — model rẻ để xem khung hình */
  claude(): Promise<{ apiKey: string; model: string } | null>
  /** giọng AI: `voice` của job (bỏ trống = giọng trong Cài đặt) → client + cấu hình; ném lỗi rõ ràng nếu chưa dùng được */
  tts(voice?: TtsProvider): Promise<{ client: TtsClient; cfg: TtsProvider }>
  music: {
    /** kho nhạc đã quét (gắn mood) */
    library(): Promise<LibTrack[]>
    features(path: string): Promise<MusicFeatures>
    /** mood thiếu bài → tìm + tải nhạc cho phép dùng thương mại (null = tắt / không tìm được) */
    online?(mood: MusicMood, needSec: number, signal: AbortSignal): Promise<LibTrack[]>
  }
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
  addRecent?(item: RecentProject): Promise<void>
  onEvent(state: JobState): void
  log?(msg: string): void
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

export class JobQueue {
  private jobs = new Map<string, JobState>()
  private order: string[] = []
  private running: Running | null = null
  private runningId: string | null = null
  private waiters = new Map<string, Set<() => void>>()
  private lastSave = new Map<string, number>()
  /** source đã hiểu gần nhất (theo thư mục) — job sau cùng source dùng lại ngay */
  private catalogs = new Map<string, { at: number; cat: Catalog }>()

  constructor(private deps: RunnerDeps) {}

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
    void this.save(s, true)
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
    const now = Date.now()
    if (!force && now - (this.lastSave.get(s.id) ?? 0) < 1500) return
    this.lastSave.set(s.id, now)
    const dir = join(this.deps.dataDir, s.id)
    await mkdir(dir, { recursive: true })
    const f = join(dir, 'job.json')
    const tmp = `${f}.${process.pid}.tmp`
    await writeFile(tmp, JSON.stringify(s, null, 2))
    await rename(tmp, f)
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

  private pump(): void {
    if (this.running) return
    const next = this.order.map((id) => this.jobs.get(id)!).find((s) => s?.status === 'queued')
    if (!next) return
    const ctrl = new AbortController()
    this.running = { ctrl }
    this.runningId = next.id
    void this.run(next, ctrl.signal)
      .catch((e: Error) => {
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
    const p = job.template.params as NewsParams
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
    const say = (progress: number, stage: string, message: string): void => this.update(s, { progress: Math.max(s.progress, Math.min(0.999, progress)), stage, message, costUsd: meter.usd || undefined, timings })
    this.update(s, { status: 'running', startedAt: Date.now(), stage: 'source', message: 'Đang đọc source…', progress: 0.01 }, true)

    // ── 1. SOURCE: hiểu một lần cho cả mẻ ──
    const claude = job.useClaude ? await this.deps.claude() : null
    const catKey = [...job.sourceFolders].sort().join('|') + `|${claude ? 'c' : 'h'}`
    const hit = this.catalogs.get(catKey)
    let cat: Catalog
    if (hit && Date.now() - hit.at < 10 * 60_000 && hit.cat.folders.every((f) => existsSync(f))) cat = hit.cat
    else {
      cat = await buildCatalog(job.sourceFolders, {
        bins: this.deps.bins,
        probe: this.deps.probe,
        motion: this.deps.motion,
        motionSheet: this.deps.motionSheet,
        claude: claude ? { ...claude, meter } : null,
        tmpDir: join(this.deps.dataDir, s.id, 'tmp'),
        signal,
        say: (pr, m) => say(0.02 + pr * 0.28, 'source', m),
        warn: (m) => warnings.push(m),
      })
      this.catalogs.set(catKey, { at: Date.now(), cat })
    }
    if (job.useClaude && !claude) warnings.push('Chưa kết nối Claude → chọn khoảnh khắc theo chuyển động hình (kết nối Claude để AI xem và hiểu từng clip).')
    lap('source')
    check()

    // ── 2. VOICE: hook (+ lời thân) — song song, dùng lại câu đã đọc cùng giọng & cảm xúc ──
    say(0.31, 'voice', 'Đang tạo voice AI…')
    const { client, cfg } = await this.deps.tts(p.hook.voice)
    const emotion: VoiceEmotion = p.hook.emotion === 'auto' ? EMOTION_BY_MOOD[p.mood] : p.hook.emotion
    const bodyText = p.body.form === 'voice' ? p.body.narration : ''
    const lines = [
      { text: p.hook.text, lineId: 'hook', scene: 'hook', emotion, ...(bodyText ? { nextText: bodyText.slice(0, 300) } : {}) },
      ...(bodyText ? [{ text: bodyText, lineId: 'body', scene: 'body', emotion, previousText: p.hook.text }] : []),
    ]
    const vr = await generateVoices(lines, { dir: this.deps.voiceDir, tts: client, cfg, bins: this.deps.bins, sameVoiceOnly: true, signal })
    if (!vr.items[0]) throw new Error(`Không tạo được voice hook: ${vr.errors[0] ?? 'lỗi giọng AI'}`)
    if (bodyText && !vr.items[1]) throw new Error(`Không tạo được voice lời thân: ${vr.errors[0] ?? 'lỗi giọng AI'}`)
    const hookEntry = ttsMediaEntry(this.deps.voiceDir, vr.items[0])
    const bodyEntry = bodyText && vr.items[1] ? ttsMediaEntry(this.deps.voiceDir, vr.items[1]) : null
    const speechOf = (m: MediaEntry): number => {
      const ch = m.transcript?.[0]
      return ch ? Math.min(m.durationSec ?? ch.out + 0.1, ch.out + 0.1) - Math.max(0, ch.in - 0.04) : (m.durationSec ?? estimateSpeechSec(m.description ?? ''))
    }
    lap('voice')
    check()

    // ── 3. NHẠC: kho theo mood (+ online nếu thiếu) ──
    say(0.36, 'music', 'Đang chọn nhạc theo mood…')
    const needSec0 = sectionTiming({ hookVoiceSec: speechOf(hookEntry), body: p.body.form === 'music' ? { form: 'music', durationSec: p.durationSec! } : { form: 'voice', narrationSec: speechOf(bodyEntry!), durationSec: p.durationSec }, cta: p.cta }).total
    let tracks: LibTrack[] = []
    if (p.musicPath) {
      const f = await this.deps.music.features(p.musicPath).catch(() => null)
      if (f) tracks = [{ path: p.musicPath, title: basename(p.musicPath), durationSec: f.durationSec, bpm: f.bpm, mood: p.mood, scores: {} as LibTrack['scores'], manual: true, source: 'folder', naturalEnd: f.naturalEnd, energy: f.energy }]
      else warnings.push(`Không đọc được file nhạc ${basename(p.musicPath)} — app tự chọn theo mood.`)
    }
    if (!tracks.length) {
      const lib = await this.deps.music.library().catch(() => [] as LibTrack[])
      // bài BY-SA không tính là có sẵn (app không tự chọn) → thiếu thì vẫn tìm online
      tracks = lib.filter((t) => t.mood === p.mood && autoPickable(t))
      if (tracks.length < Math.min(job.count, 2) && this.deps.music.online) {
        say(0.37, 'music', 'Kho nhạc thiếu mood này — đang tìm nhạc cho phép dùng thương mại…')
        const got = await this.deps.music.online(p.mood, needSec0, signal).catch((e: Error) => {
          warnings.push(`Không tìm được nhạc online: ${e.message.split('\n')[0]}`)
          return [] as LibTrack[]
        })
        tracks = [...tracks, ...got]
      }
      if (!tracks.length) tracks = lib.filter(autoPickable)
    }
    lap('music')

    // ── 4. TỪNG BẢN: lập EDL → dựng → lưu → xuất (2 bản xuất song song, chồng với bước lập bản kế) ──
    const style = await this.deps.style(job.styleId)
    const brand = await this.deps.brand(job.brandId)
    const stamp = localStamp(new Date())
    const base = safeName(job.name)
    const projRoot = join(await this.deps.projectsDir(), `${base}-${stamp}`)
    const outDir = join(job.export.dir || (await this.deps.outDir()), `${base}-${stamp}`)
    if (job.export.on) await mkdir(outDir, { recursive: true })
    this.update(s, { outDir: job.export.on ? outDir : projRoot })
    const used = new Map<string, number>()
    const hookUsed = new Set<string>()
    const usedTracks = new Set<string>()
    const exports: Promise<void>[] = []
    const active = new Set<Promise<void>>()
    const vShare = 0.6 / job.count
    const attributions: string[] = []

    for (let k = 0; k < job.count; k++) {
      check()
      const v = s.variants[k]
      v.status = 'running'
      const v0 = 0.38 + k * vShare
      say(v0, 'build', `Dựng bản ${k + 1}/${job.count}…`)
      const seed = (job.seed ?? 1) + k * 7919
      // nhạc của bản này
      const track = pickTrack(tracks, p.mood, needSec0, { exclude: usedTracks, seed })
      let feat: MusicFeatures | null = null
      if (track) {
        usedTracks.add(track.path)
        feat = await this.deps.music.features(track.path).catch(() => null)
      }
      // thời lượng 3 phần ↔ cửa sổ nhạc (2 vòng: canh CTA vào phách mạnh, rồi chọn lại đoạn nhạc cho đúng tổng)
      const bodyIn = p.body.form === 'music' ? ({ form: 'music', durationSec: p.durationSec! } as const) : ({ form: 'voice', narrationSec: speechOf(bodyEntry!), durationSec: p.durationSec } as const)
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
        params: p,
        jobId: s.id,
        variant: k + 1,
        seed,
        clips: cat.clips,
        media: cat.media,
        hook: { entry: hookEntry, text: p.hook.text },
        body: bodyEntry ? { entry: bodyEntry, text: bodyText } : null,
        music: musicEntry && window ? { entry: musicEntry, window } : null,
        timing,
        beats: tlBeats,
        used,
        hookUsed,
      })
      const projectDir = join(projRoot, `${base}_v${k + 1}`)
      await mkdir(projectDir, { recursive: true })
      const fin = await finishEdit(
        {
          edl: plan.edl,
          spec: plan.spec,
          index: plan.index,
          takes: plan.takes,
          style,
          brand,
          runId: `${s.id}_v${k + 1}`,
          projectName: job.count > 1 ? `${job.name} — bản ${k + 1}` : job.name,
          projectDir,
          summary: `Mẫu nhanh Thời sự · ${timing.total.toFixed(1)}s · mood ${p.mood}${track ? ` · nhạc «${track.title}»` : ''}`,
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
      const projectFile = join(projectDir, 'project.json')
      await writeFile(projectFile, JSON.stringify(project, null, 2))
      await writeFile(join(projectDir, 'project.ai-original.json'), JSON.stringify(project))
      await this.deps.addRecent?.({ name: project.name, file: projectFile, updatedAt: project.updatedAt }).catch(() => undefined)
      v.projectFile = projectFile
      v.durationSec = Math.round(timing.total * 100) / 100
      v.warnings = [...new Set([...plan.warnings, ...v.warnings])]
      if (track) {
        v.music = { title: track.title, path: track.path, ...(track.license ? { license: track.license.code, attribution: track.license.attribution } : {}) }
        if (track.license && track.license.code !== 'cc0' && track.license.code !== 'pdm') attributions.push(track.license.attribution)
      }
      if (!job.export.on || !this.deps.exportVideo) {
        v.status = 'done'
        say(v0 + vShare, 'build', `Xong bản ${k + 1}/${job.count}`)
        continue
      }
      // xuất (không chờ — bản kế tiếp lập EDL trong lúc này); tối đa 2 bản xuất cùng lúc
      while (active.size >= 2) await Promise.race(active)
      const outFile = join(outDir, `${base}_v${k + 1}.mp4`)
      const exp = this.deps
        .exportVideo({
          project,
          projectFile,
          outFile,
          quality: job.export.quality,
          hardware: job.export.hardware,
          signal,
          onProgress: (pr) => say(v0 + vShare * (0.35 + 0.65 * pr), 'export', `Xuất bản ${k + 1}/${job.count}: ${Math.round(pr * 100)}%`),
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
    if (attributions.length && job.export.on) await writeFile(join(outDir, 'attribution.txt'), `Nhạc dùng trong các video (giấy phép yêu cầu ghi nguồn):\n${[...new Set(attributions)].map((a) => `- ${a}`).join('\n')}\n`)
    const report = {
      job: s.id,
      name: job.name,
      template: 'news',
      createdAt: new Date(s.createdAt).toISOString(),
      timings,
      costUsd: Math.round(meter.usd * 1000) / 1000,
      source: { folders: cat.folders, clips: cat.clips.length, claudeSeen: cat.seen, claudeFresh: cat.fresh, topic: cat.topic, timings: cat.timings },
      variants: s.variants,
      warnings,
    }
    if (job.export.on) await writeFile(join(outDir, 'report.json'), JSON.stringify(report, null, 2))
    else await writeFile(join(projRoot, 'report.json'), JSON.stringify(report, null, 2))
    const ok = s.variants.filter((v) => v.status === 'done').length
    if (!ok) throw new Error(s.variants.find((v) => v.error)?.error ?? 'Không dựng được bản nào')
    this.update(s, { timings, costUsd: meter.usd || undefined })
    this.finishState(s, 'done', `Xong ${ok}/${job.count} video${meter.usd ? ` · Claude ~$${meter.usd.toFixed(2)}` : ''}${warnings.length ? ` · ${warnings.length} lưu ý` : ''}`)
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
