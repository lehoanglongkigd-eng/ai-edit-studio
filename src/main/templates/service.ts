/**
 * MẪU NHANH trong main: hàng đợi job (JobQueue) + kho nhạc theo mood + giọng ElevenLabs + cổng điều khiển cho Claude (MCP).
 * Cửa sổ app và Claude dùng chung một hàng đợi → job Claude ra lệnh hiện ngay trong bảng job của app.
 */
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { app, ipcMain } from 'electron'
import { APP_NAME } from '@shared/app'
import type { ControlHandlers, MusicInfo, SourceScan, VoiceInfo } from '@shared/control'
import { IPC, type ControlInfo, type ElevenListQuery, type ElevenListResult, type MusicLibInfo, type ProbeResult } from '@shared/ipc'
import type { BrandKit } from '@shared/library'
import { MOODS, topMood, type LibTrack, type MusicMood } from '@shared/music-mood'
import { DEFAULT_DIRECTOR, type TtsProvider } from '@shared/schema/settings'
import type { JobState, TemplateJobInput } from '@shared/templates/job'
import { ttsLabel, ttsProblem, type ElevenVoice } from '@shared/tts-voices'
import { addSharedVoice, listElevenVoices, listSharedVoices } from '../ai/providers/eleven-voices'
import { buildTts } from '../ai/providers/registry'
import type { TtsClient } from '../ai/providers/types'
import { listSystemVoices } from '../ai/providers/speech'
import { ttsMissingReason } from '../brain/voice/ipc-voice'
import { cached } from '../cache'
import { buildServerEntry, claudeCodeCommand, claudeDesktopConfigPath, claudeDesktopEntry, installClaudeDesktop, uninstallClaudeDesktop } from '../control/install'
import { startControlServer, type ControlServer } from '../control/server'
import { listLibrary } from '../library'
import { analyzeMotion, type MotionAnalysis } from '../media/analyze'
import { contactSheet, type SheetGrid } from '../media/sheets'
import { hwDecodable } from '../render/graph'
import { gridFor } from '../ai/montage-plan'
import { resolveFfmpeg, runFfmpeg, type FfmpegBins } from '../media/ffmpeg'
import { mapLimit, probeMedia, scanMediaFolderDetailed } from '../media/probe'
import { musicDir } from '../music'
import { analyzeMusic } from '../music-lib/features'
import { moodCounts, musicLibraryFolders, scanMusicLibrary, setTrackMood } from '../music-lib/library'
import { downloadOpenverseTrack, searchOpenverse } from '../music-lib/openverse'
import { allowPath } from '../protocol'
import { videoPreview } from '../render/preview'
import { exportHeadless } from '../render/service'
import { ensureSfx } from '../sfx'
import { addRecent, getSecret, listStyles, loadSettings, paths, secretSnapshot, updateSettings } from '../store'
import { JobQueue, estimateJobSec } from './runner'

export interface TemplateHooks {
  /** gửi sự kiện tới mọi cửa sổ giao diện */
  broadcast(channel: string, payload: unknown): void
  /** mở dự án trong cửa sổ chính (đang chạy nền → mở cửa sổ) */
  openProject(file: string): Promise<boolean>
  /** có hoạt động (job/lệnh từ Claude) → app chạy nền chưa tự thoát */
  touch?(): void
  log?(msg: string): void
}

let hooks: TemplateHooks | null = null
let queue: JobQueue | null = null
let server: ControlServer | null = null
let serverStarting: Promise<void> | null = null

async function bins(): Promise<FfmpegBins> {
  const s = await loadSettings()
  return resolveFfmpeg({ ffmpegPath: s.ffmpegPath, ffprobePath: s.ffprobePath })
}

const probe = async (b: FfmpegBins, p: string): Promise<ProbeResult> => cached<ProbeResult>('probe', p, 'v1', () => probeMedia(b, p))

export const defaultOutDir = (): string => join(app.getPath('videos') || join(homedir(), 'Movies'), APP_NAME)

async function outDir(): Promise<string> {
  const s = await loadSettings()
  return s.templates?.outDir?.trim() || defaultOutDir()
}

// ───────── Kho nhạc ─────────

let lib: MusicLibInfo | null = null
let libScan: Promise<MusicLibInfo> | null = null

export async function musicLibrary(refresh = false): Promise<MusicLibInfo> {
  if (!refresh && lib && Date.now() - lib.scannedAt < 10 * 60_000) return lib
  libScan ??= (async () => {
    const settings = await loadSettings()
    const folders = musicLibraryFolders(settings)
    for (const f of folders) allowPath(f)
    const tracks = await scanMusicLibrary(await bins(), folders)
    lib = { tracks, byMood: moodCounts(tracks), folders, online: settings.musicLibrary?.online ?? true, scannedAt: Date.now() }
    return lib
  })().finally(() => {
    libScan = null
  })
  return libScan
}

/** Mood thiếu bài → tìm trên Openverse (chỉ giấy phép cho phép thương mại), tải 2 bài về kho */
async function onlineMusic(mood: MusicMood, needSec: number, signal: AbortSignal): Promise<LibTrack[]> {
  const settings = await loadSettings()
  if (settings.musicLibrary?.online === false) return []
  const found = await searchOpenverse(mood, { minSec: Math.min(needSec, 60), signal })
  const dest = join(musicDir(), 'openverse')
  const files: string[] = []
  for (const t of found) {
    if (files.length >= 2 || signal.aborted) break
    try {
      const f = await downloadOpenverseTrack(t, dest, { signal })
      files.push(resolve(f))
      // tìm theo mood → gán đúng mood đó (đặc trưng âm thanh có thể chấm lệch)
      await setTrackMood(f, mood).catch(() => undefined)
    } catch (e) {
      hooks?.log?.(`[music] tải ${t.title}: ${(e as Error).message}`)
    }
  }
  if (!files.length) return []
  const info = await musicLibrary(true)
  return info.tracks.filter((x) => files.includes(resolve(x.path)))
}

// ───────── Giọng ElevenLabs ─────────

const elevenCache = new Map<string, { at: number; voices: ElevenVoice[] }>()
/** giọng cộng đồng đã thấy (id → chủ) — dùng lần đầu thì tự thêm vào tài khoản */
const sharedSeen = new Map<string, { ownerId: string; name: string }>()

export async function elevenList(q: ElevenListQuery): Promise<ElevenListResult> {
  const key = await getSecret('elevenlabs')
  if (!key) return { voices: [], error: 'Chưa nhập ElevenLabs API key (Cài đặt → AI).' }
  const ck = `${q.shared ? 'shared' : 'mine'}|${q.search ?? ''}`
  try {
    let hit = elevenCache.get(ck)
    if (!hit || q.refresh || Date.now() - hit.at > 3600_000) {
      const mine = await listElevenVoices(key)
      const shared = q.shared ? await listSharedVoices(key, { language: 'vi', search: q.search, pageSize: 60 }).catch(() => [] as ElevenVoice[]) : []
      const ids = new Set(mine.map((v) => v.id))
      for (const v of shared) if (v.ownerId) sharedSeen.set(v.id, { ownerId: v.ownerId, name: v.name })
      hit = { at: Date.now(), voices: [...mine, ...shared.filter((v) => !ids.has(v.id))] }
      elevenCache.set(ck, hit)
    }
    const s = q.search?.trim().toLowerCase()
    const voices = hit.voices.filter((v) => (!q.region || v.region === q.region) && (!s || `${v.name} ${v.accent ?? ''} ${v.description ?? ''}`.toLowerCase().includes(s)))
    return { voices }
  } catch (e) {
    return { voices: [], error: (e as Error).message }
  }
}

export async function elevenAdd(v: { ownerId: string; id: string; name: string }): Promise<string> {
  const key = await getSecret('elevenlabs')
  if (!key) throw new Error('Chưa nhập ElevenLabs API key.')
  const id = await addSharedVoice(key, v)
  elevenCache.clear()
  return id
}

/** giọng của job: bỏ trống = Cài đặt; giọng cộng đồng chưa có trong tài khoản → tự thêm */
async function jobTts(voice?: TtsProvider): Promise<{ client: TtsClient; cfg: TtsProvider }> {
  const settings = await loadSettings()
  let cfg = voice ?? settings.providers.tts
  if (cfg.type === 'elevenlabs') {
    const el = cfg
    const shared = sharedSeen.get(el.voiceId)
    const key = await getSecret('elevenlabs')
    if (shared && key) {
      const mine = await listElevenVoices(key).catch(() => [] as ElevenVoice[])
      if (!mine.some((v) => v.id === el.voiceId || v.name === shared.name)) cfg = { ...el, voiceId: await addSharedVoice(key, { ...shared, id: el.voiceId }) }
    }
  }
  const client = await buildTts(cfg, await secretSnapshot(), await bins()).catch(() => null)
  if (!client) throw new Error(ttsMissingReason(cfg))
  return { client, cfg }
}

// ───────── Quét source (form + Claude) ─────────

export async function scanSource(folder: string, sheet: boolean): Promise<SourceScan> {
  const root = resolve(folder.replace(/^~(?=$|\/)/, homedir()))
  if (!existsSync(root)) throw new Error(`Không thấy thư mục ${root}`)
  allowPath(root)
  const b = await bins()
  const scan = await scanMediaFolderDetailed(root)
  const warnings: string[] = []
  const probed = await mapLimit(scan.files.slice(0, 400), 6, async (p) => probe(b, p).catch(() => null))
  const ok = probed.filter((x): x is ProbeResult => !!x && (x.kind === 'video' || x.kind === 'image' || x.kind === 'audio'))
  if (scan.files.length > 400) warnings.push(`Thư mục có ${scan.files.length} file — chỉ đọc 400 file đầu.`)
  if (probed.length > ok.length) warnings.push(`${probed.length - ok.length} file không đọc được.`)
  const files: SourceScan['files'] = ok.map((x) => ({
    name: x.path.slice(root.length + 1) || basename(x.path),
    kind: x.kind as 'video' | 'image' | 'audio',
    ...(x.meta.duration ? { durationSec: Math.round(x.meta.duration / 1e4) / 100 } : {}),
    ...(x.meta.width ? { width: x.meta.width, height: x.meta.height } : {}),
  }))
  const totals = {
    video: files.filter((f) => f.kind === 'video').length,
    image: files.filter((f) => f.kind === 'image').length,
    audio: files.filter((f) => f.kind === 'audio').length,
    durationSec: Math.round(files.filter((f) => f.kind === 'video').reduce((a, f) => a + (f.durationSec ?? 0), 0) * 10) / 10,
  }
  if (!totals.video && !totals.image) warnings.push('Không có video/ảnh nào để dựng.')
  const out: SourceScan = { folder: root, files, totals, warnings }
  if (sheet && (totals.video || totals.image)) out.sheet = await overviewSheet(b, ok.filter((x) => x.kind !== 'audio')).catch(() => undefined)
  return out
}

/** Ảnh ghép tổng quan: mỗi clip 1 khung (ô vuông 256px, tối đa 24 ô) để Claude nhìn source */
async function overviewSheet(b: FfmpegBins, items: ProbeResult[]): Promise<NonNullable<SourceScan['sheet']>> {
  const pick = items.length <= 24 ? items : Array.from({ length: 24 }, (_, i) => items[Math.floor((i * items.length) / 24)])
  const dir = await mkdtemp(join(tmpdir(), 'nsv-sheet-'))
  try {
    const legend: string[] = []
    const frames = await mapLimit(pick, 4, async (x, i) => {
      const out = join(dir, `${String(i).padStart(3, '0')}.jpg`)
      const dur = (x.meta.duration ?? 0) / 1e6
      const seek = x.kind === 'video' ? ['-ss', (dur * 0.4).toFixed(2)] : []
      await runFfmpeg(b, [...seek, '-i', x.path, '-frames:v', '1', '-vf', 'scale=256:256:force_original_aspect_ratio=decrease,pad=256:256:(ow-iw)/2:(oh-ih)/2:color=black', '-q:v', '5', out]).catch(() => null)
      return existsSync(out) ? { out, name: basename(x.path) } : null
    })
    const okFrames = frames.filter((f): f is { out: string; name: string } => !!f)
    if (!okFrames.length) throw new Error('không trích được khung nào')
    // đánh số lại liên tục cho bộ đọc chuỗi ảnh
    const seq = join(dir, 'seq')
    await mkdir(seq)
    for (const [i, f] of okFrames.entries()) {
      await rename(f.out, join(seq, `${String(i).padStart(3, '0')}.jpg`))
      legend.push(`${i + 1}. ${f.name}`)
    }
    const cols = Math.min(6, okFrames.length)
    const rows = Math.ceil(okFrames.length / cols)
    const sheetFile = join(dir, 'sheet.jpg')
    await runFfmpeg(b, ['-framerate', '1', '-i', join(seq, '%03d.jpg'), '-vf', `tile=${cols}x${rows}:padding=4:color=0x202020`, '-frames:v', '1', '-q:v', '5', sheetFile])
    return { mime: 'image/jpeg', base64: (await readFile(sheetFile)).toString('base64'), legend }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

// ───────── Hàng đợi job ─────────

export function jobQueue(): JobQueue {
  if (!queue) throw new Error('Mẫu nhanh chưa khởi động.')
  return queue
}

let ready: Promise<JobQueue> | null = null
/** chờ hàng đợi khởi động xong (giao diện / Claude gọi ngay lúc app vừa mở) */
const q = (): Promise<JobQueue> => ready ?? Promise.reject(new Error('Mẫu nhanh chưa khởi động.'))

export function initTemplates(h: TemplateHooks): Promise<JobQueue> {
  ready ??= startQueue(h)
  return ready
}

async function startQueue(h: TemplateHooks): Promise<JobQueue> {
  hooks = h
  // HEVC 4K (quay điện thoại) giải mã phần cứng nhanh ~1,4× (đo: 4K60 23s 15,8 → 11,2s, kết quả giống hệt).
  // HEVC 1080p: CPU nhanh hơn; H.264: VideoToolbox còn rơi khung → phần mềm
  const hwFor = async (p: string): Promise<string | undefined> => {
    if (process.platform !== 'darwin') return undefined
    const pr = await probe(await bins(), p).catch(() => null)
    const px = (pr?.meta.width ?? 0) * (pr?.meta.height ?? 0)
    return hwDecodable(pr?.meta.codec) && px >= 3840 * 2160 * 0.9 ? 'videotoolbox' : undefined
  }
  const motionOf = async (p: string): Promise<MotionAnalysis | null> => {
    const b = await bins()
    return cached<MotionAnalysis>('motion', p, 'v1', async () => analyzeMotion(b, p, 0.25, { hwaccel: await hwFor(p) })).catch(() => null)
  }
  // chuyển động (cache) + lưới khung hình: chưa có cache chuyển động → gộp một lượt giải mã; có rồi → chỉ dựng lưới
  const motionSheet = async (p: string, durSec: number, out: string, signal?: AbortSignal): Promise<{ motion: MotionAnalysis | null; grid: SheetGrid | null }> => {
    const b = await bins()
    const g = gridFor(durSec)
    let made = false
    const motion = await cached<MotionAnalysis>('motion', p, 'v1', async () => {
      const m = await analyzeMotion(b, p, 0.25, { sheet: { out, ...g }, signal, hwaccel: await hwFor(p) })
      made = true
      return m
    }).catch(() => null)
    if (made && existsSync(out)) return { motion, grid: g }
    if (signal?.aborted) throw new Error('Đã huỷ')
    const grid = await contactSheet(b, p, durSec, out, signal).catch(() => null)
    return { motion, grid }
  }
  queue = new JobQueue({
    dataDir: join(paths.userData, 'jobs'),
    voiceDir: join(paths.userData, 'voice-ai'),
    bins: await bins(),
    probe: async (p) => probe(await bins(), p),
    motion: motionOf,
    motionSheet,
    claude: async () => {
      const key = await getSecret('anthropic')
      if (!key) return null
      const s = await loadSettings()
      return { apiKey: key, model: s.director?.shotModel ?? DEFAULT_DIRECTOR.shotModel }
    },
    tts: jobTts,
    music: {
      library: async () => (await musicLibrary()).tracks,
      features: async (p) => analyzeMusic(await bins(), p),
      online: onlineMusic,
    },
    sfx: async (id) => ensureSfx(await bins(), id),
    style: async (id) => {
      const styles = await listStyles()
      return styles.find((s) => s.id === id) ?? styles.find((s) => s.id === 'style_news_explainer') ?? styles[0]
    },
    brand: async (id) => (id ? (((await listLibrary('brands')) as BrandKit[]).find((x) => x.id === id) ?? null) : null),
    projectsDir: async () => paths.projectsDir(await loadSettings()),
    outDir,
    exportVideo: async (r) => {
      allowPath(dirname(r.outFile))
      const base = basename(r.outFile, extname(r.outFile))
      await exportHeadless({ key: `job:${r.outFile}`, label: base, project: r.project, projectFile: r.projectFile, outFile: r.outFile, quality: r.quality, hardware: r.hardware, signal: r.signal, onProgress: r.onProgress }, await bins())
    },
    preview: async (video, out) => videoPreview(await bins(), video, out),
    addRecent,
    onEvent: (s) => {
      h.touch?.()
      if (s.outDir) allowPath(s.outDir)
      h.broadcast(IPC.jobsEvent, s)
    },
    log: h.log,
  })
  await queue.init()
  return queue
}

async function submit(input: TemplateJobInput): Promise<JobState> {
  hooks?.touch?.()
  return (await q()).submit(input)
}

// ───────── Cổng điều khiển (Claude qua MCP) ─────────

const handlers: ControlHandlers = {
  async status() {
    const [settings, secret, info] = await Promise.all([loadSettings(), secretSnapshot(), musicLibrary().catch(() => null)])
    const tts = settings.providers.tts
    const system = tts.type === 'system' ? await listSystemVoices().catch(() => []) : []
    const problem = ttsProblem(tts, { fpt: !!secret('fpt'), elevenlabs: !!secret('elevenlabs'), tts: !!secret('tts') }, system.length || 1)
    return {
      app: APP_NAME,
      version: app.getVersion(),
      claude: !!secret('anthropic'),
      tts: { engine: tts.type, voice: ttsLabel(tts), ok: !problem, ...(problem ? { problem } : {}) },
      music: { tracks: info?.tracks.length ?? 0, byMood: info?.byMood ?? (Object.fromEntries(MOODS.map((m) => [m.id, 0])) as Record<MusicMood, number>), online: settings.musicLibrary?.online ?? true },
      jobs: (await q()).busy,
      outDir: await outDir(),
    }
  },
  scanSource: (p) => scanSource(p.folder, p.sheet),
  async listVoices(p) {
    const out: VoiceInfo[] = []
    const el = await elevenList({ shared: true, search: p.search, region: p.region })
    for (const v of el.voices) out.push({ engine: 'elevenlabs', id: v.id, name: v.name, source: v.source, ...(v.region ? { region: v.region } : {}), ...(v.gender ? { gender: v.gender } : {}), ...(v.accent ? { accent: v.accent } : {}), ...(v.previewUrl ? { previewUrl: v.previewUrl } : {}) })
    const secret = await secretSnapshot()
    if (secret('fpt')) {
      const fpt: [string, string, 'bac' | 'trung' | 'nam', string][] = [
        ['banmai', 'Ban Mai', 'bac', 'female'],
        ['thuminh', 'Thu Minh', 'bac', 'female'],
        ['leminh', 'Lê Minh', 'bac', 'male'],
        ['giahuy', 'Gia Huy', 'trung', 'male'],
        ['myan', 'Mỹ An', 'trung', 'female'],
        ['lannhi', 'Lan Nhi', 'nam', 'female'],
        ['linhsan', 'Linh San', 'nam', 'female'],
      ]
      for (const [id, name, region, gender] of fpt) if ((!p.region || p.region === region) && (!p.search || name.toLowerCase().includes(p.search.toLowerCase()))) out.push({ engine: 'fpt', id, name, region, gender, source: 'fpt' })
    }
    if (!p.region) for (const v of (await listSystemVoices().catch(() => [])).filter((x) => /^vi/i.test(x.lang))) if (!p.search || v.name.toLowerCase().includes(p.search.toLowerCase())) out.push({ engine: 'system', id: v.name, name: v.name, source: 'system' })
    return out
  },
  async listMusic(p) {
    const info = await musicLibrary()
    return info.tracks
      .filter((t) => !p.mood || t.mood === p.mood)
      .slice(0, 200)
      .map((t): MusicInfo => ({ path: t.path, title: t.title, mood: t.mood, durationSec: Math.round(t.durationSec), bpm: Math.round(t.bpm), source: t.source, ...(t.license ? { license: t.license.code } : {}) }))
  },
  async createVideos(p) {
    const s = await submit(p)
    const warnings: string[] = []
    for (const f of s.job.sourceFolders) if (!existsSync(f)) warnings.push(`Không thấy thư mục ${f}`)
    const cachedSource = false
    return { jobId: s.id, estimateSec: estimateJobSec(s.job, cachedSource), outDir: s.job.export.dir || (await outDir()), warnings }
  },
  jobStatus: async (p) => (await q()).waitFor(p.jobId, p.waitSec),
  cancelJob: async (p) => ({ ok: (await q()).cancel(p.jobId) }),
  listJobs: async (p) => (await q()).list(p.limit),
  openProject: async (p) => ({ ok: await (hooks?.openProject(p.file) ?? Promise.resolve(false)) }),
}

const bridgePath = (): string => join(app.getAppPath(), 'out', 'mcp', 'nsv-mcp.cjs')
const serverEntry = () => buildServerEntry({ execPath: process.execPath, bridgePath: bridgePath(), userDataDir: app.getPath('userData'), ...(app.isPackaged ? { appPath: process.execPath } : {}) })

/** bật/tắt cổng điều khiển theo Cài đặt */
export async function syncControlServer(): Promise<void> {
  if (serverStarting) await serverStarting.catch(() => undefined)
  const on = (await loadSettings()).control?.enabled ?? true
  if (on && !server) {
    serverStarting = startControlServer({
      dir: app.getPath('userData'),
      version: app.getVersion(),
      handlers: new Proxy(handlers, {
        get(t, k: keyof ControlHandlers) {
          const f = t[k]
          // mọi lệnh từ Claude giữ app chạy nền thêm một lúc
          return typeof f === 'function'
            ? (...a: unknown[]) => {
                hooks?.touch?.()
                return (f as (...x: unknown[]) => unknown).apply(t, a)
              }
            : f
        },
      }),
    })
      .then((s) => {
        server = s
        hooks?.log?.(`[control] 127.0.0.1:${s.port}`)
      })
      .finally(() => {
        serverStarting = null
      })
    await serverStarting
  } else if (!on && server) {
    const s = server
    server = null
    await s.close()
  }
}

export async function closeTemplates(): Promise<void> {
  const s = server
  server = null
  await s?.close().catch(() => undefined)
}

async function controlInfo(): Promise<ControlInfo> {
  const settings = await loadSettings()
  const configPath = claudeDesktopConfigPath()
  const entry = await claudeDesktopEntry(configPath).catch(() => null)
  const want = serverEntry()
  return {
    enabled: settings.control?.enabled ?? true,
    running: !!server,
    ...(server ? { port: server.port } : {}),
    bridgeReady: existsSync(bridgePath()),
    claudeDesktop: { configPath, installed: !!entry, stale: !!entry && JSON.stringify(entry.args) !== JSON.stringify(want.args) },
    claudeCodeCommand: claudeCodeCommand(want),
  }
}

// ───────── IPC cho giao diện ─────────

export function registerTemplateIpc(): void {
  ipcMain.handle(IPC.jobsSubmit, (_e, job: TemplateJobInput) => submit({ ...job, origin: 'ui' }))
  ipcMain.handle(IPC.jobsList, async (_e, limit?: number) => (await q()).list(limit ?? 30))
  ipcMain.handle(IPC.jobsCancel, async (_e, id: string) => (await q()).cancel(id))
  ipcMain.handle(IPC.jobsRemove, async (_e, id: string) => (await q()).remove(id))
  ipcMain.handle(IPC.jobsScanSource, (_e, folder: string) => scanSource(folder, false))
  ipcMain.handle(IPC.voiceElevenList, (_e, q: ElevenListQuery) => elevenList(q ?? {}))
  ipcMain.handle(IPC.voiceElevenAdd, (_e, v: { ownerId: string; id: string; name: string }) => elevenAdd(v))
  ipcMain.handle(IPC.musicLibList, (_e, refresh?: boolean) => musicLibrary(!!refresh))
  ipcMain.handle(IPC.musicLibSetMood, async (_e, path: string, mood: MusicMood | null) => {
    await setTrackMood(path, mood)
    if (lib) {
      const t = lib.tracks.find((x) => x.path === path)
      if (t && mood) Object.assign(t, { mood, manual: true })
      else if (t) Object.assign(t, { mood: topMood(t.scores), manual: false })
      lib.byMood = moodCounts(lib.tracks)
    }
  })
  ipcMain.handle(IPC.controlInfo, () => controlInfo())
  ipcMain.handle(IPC.controlSetEnabled, async (_e, on: boolean) => {
    await updateSettings({ settings: { ...(await loadSettings()), control: { enabled: !!on } } })
    await syncControlServer()
    return controlInfo()
  })
  ipcMain.handle(IPC.controlInstall, async () => {
    if (!existsSync(bridgePath())) return { ok: false, message: 'Bản này chưa có cầu MCP (chạy npm run build trước).' }
    const r = await installClaudeDesktop(serverEntry())
    if (!r.ok) return { ok: false, message: r.error }
    await syncControlServer()
    return { ok: true, message: `Đã thêm "nsv-edit" vào Claude Desktop${r.backup ? ` (bản sao lưu: ${basename(r.backup)})` : ''}. Khởi động lại Claude Desktop để dùng.` }
  })
  ipcMain.handle(IPC.controlUninstall, async () => {
    const r = await uninstallClaudeDesktop()
    if (!r.ok) return { ok: false, message: r.error }
    return { ok: true, message: r.removed ? 'Đã gỡ "nsv-edit" khỏi Claude Desktop.' : 'Claude Desktop chưa có "nsv-edit".' }
  })
}
