/**
 * MẪU NHANH trong main: hàng đợi job (JobQueue) + kho nhạc theo mood + giọng ElevenLabs + cổng điều khiển cho Claude (MCP).
 * Cửa sổ app và Claude dùng chung một hàng đợi → job Claude ra lệnh hiện ngay trong bảng job của app.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { renameRetry } from '../fs-retry'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { app, ipcMain, powerSaveBlocker, shell } from 'electron'
import { APP_NAME } from '@shared/app'
import type { ControlHandlers, MusicInfo, SourceScan, VoiceInfo } from '@shared/control'
import { IPC, type ClipSteady, type ControlInfo, type ElevenListQuery, type ElevenListResult, type JobPlanProgress, type MusicLibInfo, type ProbeResult, type VbeeListResult } from '@shared/ipc'
import type { CapcutLearnRequest } from '@shared/capcut-style'
import { resolveAssetPath } from '@shared/paths'
import type { Asset, Project } from '@shared/schema/project'
import type { BrandKit } from '@shared/library'
import { MOODS, topMood, type LibTrack, type MusicMood } from '@shared/music-mood'
import { DEFAULT_DIRECTOR, type TtsProvider } from '@shared/schema/settings'
import type { TranscriptChunk } from '@shared/brain/media-index'
import type { JobState, TemplateJobInput } from '@shared/templates/job'
import { ttsLabel, ttsProblem, viVoices, VBEE_VOICES, vbeeChild, VIETTEL_VOICES, type ElevenVoice, type VbeeVoice, type VnVoice } from '@shared/tts-voices'
import { isSweet, type VoiceTraits } from '@shared/voice-match'
import { addSharedVoice, listElevenVoices, listSharedVoices } from '../ai/providers/eleven-voices'
import { aiOnlySources } from '../ai/fill-missing'
import { buildProviders, buildTts, localWhisper, ttsKeys } from '../ai/providers/registry'
import { fetchBytes, type TtsClient } from '../ai/providers/types'
import { listVbeeVoices } from '../ai/providers/vbee-voices'
import { measureVoice } from '../media/voice-traits'
import { listSystemVoices } from '../ai/providers/speech'
import { ttsMissingReason } from '../brain/voice/ipc-voice'
import { DEFAULT_CLAUDE_MODEL } from '../ai/providers/llm'
import { readHookScript, readPlainScript } from './script-file'
import { transcribeHost, type WhisperCfg } from '../brain/index/asr-v2'
import { listenClose, listenFast, type ListenOptions } from './listen'
import type { Listener } from './points/live-cut'
import { cached, cacheGet, cacheSet, isCached } from '../cache'
import { lookUpright, uprightProject, type UprightCheck } from '../media/upright'
import { visionBin } from '../resources'
import { buildServerEntry, claudeCodeCommand, claudeDesktopConfigPath, claudeDesktopEntry, installClaudeDesktop, uninstallClaudeDesktop } from '../control/install'
import type { PhoneDeps } from '../phone/host'
import { startControlServer, type ControlServer } from '../control/server'
import { listLibrary } from '../library'
import { analyzeMotion, measureCamera, motionDecodePlan, type MotionAnalysis } from '../media/analyze'
import { mergeCamera, steadyOf, type CameraAnalysis } from '../media/camera'
import { contactSheet, type SheetGrid } from '../media/sheets'
import { rasterHost } from '../render/service'
import { makePlatformThumbnail, thumbImageCfg } from '../render/thumbnail'
import { thumbTitleProject } from '@shared/thumbnail'
import { gridFor } from '../ai/montage-plan'
import { resolveFfmpeg, runFfmpeg, runFfmpegCapture, type FfmpegBins } from '../media/ffmpeg'
import { limiter, mapLimit, probeMedia, scanMediaFolderDetailed } from '../media/probe'
import { thumbFile } from '../media/thumb-file'
import { musicDir } from '../music'
import { analyzeMusic, parseLoudnessLog } from '../music-lib/features'
import { moodCounts, musicLibraryFolders, scanMusicLibrary, setTrackMood } from '../music-lib/library'
import { downloadOpenverseTrack, searchOpenverse } from '../music-lib/openverse'
import { copyIntoLibrary, insideDir } from '../music-lib/my-music'
import { allowPath } from '../protocol'
import { videoPreview } from '../render/preview'
import { exportHeadless } from '../render/service'
import { ensureSfx } from '../sfx'
import { capcutAuto, capcutDrafts, capcutLibrary as scanLibrary, capcutStyles, learnCapcutStyle, openCapcut, removeCapcutStyle, renameCapcutStyle, sendToCapcut } from '../capcut/host'
import { EMPTY_LIBRARY, nearSfx, type CapcutLibrary } from '../capcut/library'
import { capcutTts, VOICE_MARK } from '../capcut/voice'
import { placeStickers, stickerLook } from '../capcut/stickers'
import { stillOf } from '../media/still'
import { makeCover } from '../render/cover'
import { addRecent, getSecret, listStyles, loadSettings, paths, secretSnapshot, updateSettings } from '../store'
import { speechExcerpt } from './editor'
import { noticeFar, noticeOf, type Notice } from './notice'
import { estimateJobSec } from '@shared/templates/progress'
import { PRESETS } from '@shared/templates/presets'
import { sourceFiles } from '@shared/templates/shots'
import { JobQueue } from './runner'
import { prefsFor } from './learn'
import { lookClips } from './source-eye'

export interface TemplateHooks {
  /** gửi sự kiện tới mọi cửa sổ giao diện */
  broadcast(channel: string, payload: unknown): void
  /** mở dự án trong cửa sổ chính (đang chạy nền → mở cửa sổ) */
  openProject(file: string): Promise<boolean>
  /** có hoạt động (job/lệnh từ Claude) → app chạy nền chưa tự thoát */
  touch?(): void
  /** (0.16) thông báo góc màn hình, chỉ hiện khi người dùng đang ở cửa sổ khác */
  notify?(n: Notice): void
  /** (0.18) báo về điện thoại chuyện của lượt dựng `id` */
  notifyPhone?(id: string, n: Notice): void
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

const outDir = async (): Promise<string> => paths.outDir(await loadSettings())

// ───────── Kho nhạc ─────────

let lib: MusicLibInfo | null = null
let libScan: Promise<MusicLibInfo> | null = null

let ccLib: Promise<CapcutLibrary> | null = null
/** (0.10) kho CapCut trên máy; người dùng tắt trong Cài đặt → rỗng */
async function capcutLibrary(refresh = false): Promise<CapcutLibrary> {
  if ((await loadSettings()).musicLibrary?.capcut === false) return EMPTY_LIBRARY
  if (refresh) ccLib = null
  ccLib ??= scanLibrary()
  return ccLib
}

export async function musicLibrary(refresh = false): Promise<MusicLibInfo> {
  if (!refresh && lib && Date.now() - lib.scannedAt < 10 * 60_000) return lib
  libScan ??= (async () => {
    const settings = await loadSettings()
    const folders = musicLibraryFolders(settings)
    for (const f of folders) allowPath(f)
    const cc = await capcutLibrary(refresh)
    for (const d of new Set([...cc.music, ...cc.sfx].map((m) => dirname(m.path)))) allowPath(d)
    const tracks = await scanMusicLibrary(await bins(), folders, { extra: cc.music.map((m) => ({ file: m.path, title: m.name, words: m.category, uses: m.uses })) })
    lib = { tracks, byMood: moodCounts(tracks), folders, online: settings.musicLibrary?.online ?? true, scannedAt: Date.now() }
    return lib
  })().finally(() => {
    libScan = null
  })
  return libScan
}

/**
 * Kho thiếu bài → tìm trên Openverse (chỉ giấy phép cho phép thương mại), tải về kho và gán mood.
 * Tìm theo mood (không có Claude, tải 2 bài) hoặc theo câu tìm Claude viết từ hook (tải 3 bài).
 */
async function onlineMusic(mood: MusicMood, needSec: number, signal: AbortSignal, queries?: string[]): Promise<LibTrack[]> {
  const settings = await loadSettings()
  if (settings.musicLibrary?.online === false) return []
  const minSec = Math.min(needSec, 60)
  // câu tìm của Claude không ra bài (Openverse khớp mọi từ) → tìm lại theo mood
  let found = queries?.length ? await searchOpenverse({ queries }, { minSec, signal }) : []
  if (!found.length) found = await searchOpenverse(mood, { minSec, signal })
  const dest = join(musicDir(), 'openverse')
  const files: string[] = []
  const max = queries?.length ? 3 : 2
  for (const t of found) {
    if (files.length >= max || signal.aborted) break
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

// ───────── Nghe lời nói trong clip (whisper.cpp, cache chung với bộ não dựng) ─────────

/** null = chưa cài whisper.cpp trong Cài đặt AI */
async function whisperCfg(): Promise<WhisperCfg | null> {
  const a = (await loadSettings()).providers.asr
  return a.type === 'whisper-cpp' && a.binaryPath && a.modelPath ? { binaryPath: a.binaryPath, modelPath: a.modelPath, language: a.language || 'vi' } : null
}

/** (0.17) bộ nghe bản ghi dài để cắt livestream; null = chưa cài. Nghe khúc nào nhớ khúc đó nên dừng giữa chừng hay dựng lại không mất công nghe lần nữa */
async function longListener(): Promise<Listener | null> {
  const whisper = await whisperCfg()
  if (!whisper) return null
  const [b, tmpDir] = [await bins(), join(paths.cache, 'tmp')]
  await mkdir(tmpDir, { recursive: true })
  const options = (path: string, signal: AbortSignal): ListenOptions & { keep: NonNullable<ListenOptions['keep']> } => ({
    bins: b,
    whisper,
    path,
    tmpDir,
    signal,
    keep: (key, make) => {
      const run = (): ReturnType<typeof make> => cached('live', path, `v1|${whisper.modelPath}|${key}`, make)
      // có thể đang chờ chung một khúc với lượt «xem trước» vừa bị tắt: lượt đó hỏng thì tự nghe lấy
      return run().catch((e) => {
        if (signal.aborted) throw e
        return run()
      })
    },
  })
  return {
    fast: (path, sec, signal, say) => listenFast(options(path, signal), sec, say),
    close: (path, clip, spans, signal) => {
      const o = options(path, signal)
      return o.keep(`ky|${createHash('sha1').update(JSON.stringify(spans)).digest('hex').slice(0, 20)}`, () => listenClose(o, clip, spans))
    },
  }
}

async function hostAsr(p: string, signal?: AbortSignal): Promise<TranscriptChunk[] | null> {
  const whisper = await whisperCfg()
  if (!whisper) return null
  const b = await bins()
  const tmpDir = join(paths.cache, 'tmp')
  await mkdir(tmpDir, { recursive: true })
  return cached('asr2', p, `v1|${whisper.modelPath}`, () => transcribeHost({ bins: b, whisper, asr: null, audioPath: p, sourcePath: p, tmpDir, signal, log: (m) => hooks?.log?.(`[asr] ${m}`) }))
}

/** độ to (LUFS tích hợp) một đoạn tiếng trong file — để cân lời gốc ngang giọng AI */
async function segLoudness(p: string, from: number, to: number, signal?: AbortSignal): Promise<number | null> {
  const log = await runFfmpegCapture(await bins(), ['-nostats', '-ss', from.toFixed(3), '-t', Math.max(0.5, to - from).toFixed(3), '-i', p, '-vn', '-af', 'ebur128', '-f', 'null', '-'], signal)
  return parseLoudnessLog(log).integrated
}

// ───────── Giọng ElevenLabs ─────────

const elevenCache = new Map<string, { at: number; voices: ElevenVoice[] }>()
/** giọng cộng đồng đã thấy (id → chủ) — dùng lần đầu thì tự thêm vào tài khoản */
const sharedSeen = new Map<string, { ownerId: string; name: string }>()

export async function elevenList(q: ElevenListQuery): Promise<ElevenListResult> {
  const key = await getSecret('elevenlabs')
  if (!key) return { voices: [], error: 'Chưa nhập ElevenLabs API key (Cài đặt → Giọng đọc).' }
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

// ───────── Giọng Vbee: danh sách từ tài khoản, nghe mẫu, đo đặc điểm giọng ─────────

let vbeeCache: { at: number; voices: VbeeVoice[] } | null = null
/** link nghe mẫu đã biết (chỉ tải link nằm trong danh sách giọng — không tải link tuỳ ý renderer gửi) */
const knownDemos = new Set(VBEE_VOICES.map((v) => v.demo).filter((x): x is string => !!x))

/** giọng Vbee của tài khoản (VBEE + PERSONAL, cache 6 giờ); chưa có key / lỗi → danh sách mẫu + lý do */
export async function vbeeList(q: { refresh?: boolean } = {}): Promise<VbeeListResult> {
  const secret = await secretSnapshot()
  const token = secret('vbee')?.trim()
  const appId = secret('vbeeApp')?.trim()
  if (!token || !appId) return { voices: VBEE_VOICES, fromAccount: false, error: 'Chưa nhập token + App ID Vbee (Cài đặt → Giọng đọc) — đang hiện danh sách giọng mẫu.' }
  try {
    if (!vbeeCache || q.refresh || Date.now() - vbeeCache.at > 6 * 3600_000) {
      const voices = await listVbeeVoices({ token, appId })
      if (!voices.length) throw new Error('Tài khoản Vbee chưa có giọng tiếng Việt nào')
      vbeeCache = { at: Date.now(), voices }
    }
    for (const v of vbeeCache.voices) if (v.demo) knownDemos.add(v.demo)
    return { voices: vbeeCache.voices, fromAccount: true }
  } catch (e) {
    return { voices: VBEE_VOICES, fromAccount: false, error: `${(e as Error).message.replace(/\.$/, '')} — đang hiện danh sách giọng mẫu.` }
  }
}

const demoDir = (): string => join(paths.cache, 'voice-demo')

/** tải file nghe mẫu về máy (cache theo link) → đường dẫn để phát / đo */
export async function voiceDemo(url: string): Promise<string> {
  if (!knownDemos.has(url) || !/^https:\/\//i.test(url)) throw new Error('Link nghe mẫu không nằm trong danh sách giọng.')
  const dir = demoDir()
  await mkdir(dir, { recursive: true })
  allowPath(dir)
  const ext = (/\.(mp3|wav|m4a|ogg)(?:[?#]|$)/i.exec(url)?.[1] ?? 'mp3').toLowerCase()
  const f = join(dir, `${createHash('sha1').update(url).digest('hex').slice(0, 16)}.${ext}`)
  if (existsSync(f)) return f
  const bytes = await fetchBytes(url, { timeoutMs: 60_000 })
  if (bytes.length < 500 || bytes.length > 30 * 1024 * 1024) throw new Error('File nghe mẫu không hợp lệ.')
  const tmp = `${f}.${process.pid}.tmp`
  await writeFile(tmp, bytes)
  await renameRetry(tmp, f)
  return f
}

const traitsFile = (): string => join(paths.cache, 'voice-traits.json')
let traitsMem: Record<string, VoiceTraits> | null = null
async function traitsStore(): Promise<Record<string, VoiceTraits>> {
  if (!traitsMem) traitsMem = await readFile(traitsFile(), 'utf8').then((t) => JSON.parse(t) as Record<string, VoiceTraits>, () => ({}))
  return traitsMem
}
async function traitsSave(): Promise<void> {
  const tmp = `${traitsFile()}.${process.pid}.tmp`
  await writeFile(tmp, JSON.stringify(traitsMem ?? {}))
  await renameRetry(tmp, traitsFile())
}

/** đặc điểm giọng của một link nghe mẫu (tải + đo một lần, nhớ mãi) */
export async function demoTraits(url: string): Promise<VoiceTraits> {
  const store = await traitsStore()
  if (store[url]) return store[url]
  const t = await measureVoice(await bins(), await voiceDemo(url))
  store[url] = t
  await traitsSave().catch(() => undefined)
  return t
}

/** đặc điểm giọng của một file bạn chọn (giọng mình thích — để tìm giọng Vbee giống) */
export async function fileTraits(path: string): Promise<VoiceTraits> {
  const st = await stat(path)
  const key = `file:${resolve(path)}:${st.size}:${Math.round(st.mtimeMs)}`
  const store = await traitsStore()
  if (store[key]) return store[key]
  const t = await measureVoice(await bins(), path, 60)
  if (t.voiced < 0.05) throw new Error('File này gần như không có tiếng nói rõ — chọn đoạn có giọng đọc.')
  store[key] = t
  await traitsSave().catch(() => undefined)
  return t
}

/** nhãn «ngọt, trẻ» cho giọng đã đo (để Claude / danh sách thấy) */
export async function sweetMark(v: VbeeVoice): Promise<boolean> {
  const t = v.demo ? (await traitsStore())[v.demo] : undefined
  return v.gender === 'female' && !vbeeChild(v.value) && !!t && isSweet(t)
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
  if (cfg.type === 'capcut') {
    const lib = await capcutLibrary()
    const client = capcutTts({
      bins: await bins(),
      indexFile: join(paths.userData, 'jobs', 'capcut-voice.json'),
      favorites: lib.voices,
      // (0.12) tự bấm tạo giọng; voice '' = người dùng muốn tự bấm
      auto: capcutAuto(cfg.voice ?? lib.voices[0] ?? ''),
      ...(cfg.voice ? { want: cfg.voice } : {}),
      create: (p) => bins().then((b) => sendToCapcut(p, null, b, { rawText: true, mark: VOICE_MARK })),
    })
    return { client, cfg }
  }
  if (cfg.type === 'system' || cfg.type === 'none') {
    // (0.10) máy không có giọng tiếng Việt → báo để người dùng chọn Vbee / CapCut, không đọc giọng Anh, không tự chọn thay
    const problem = ttsProblem(cfg, ttsKeys(await secretSnapshot()), viVoices(await listSystemVoices().catch(() => [])))
    if (problem) throw new Error(problem)
  }
  if (cfg.type === 'elevenlabs') {
    const el = cfg
    const shared = sharedSeen.get(el.voiceId)
    const key = await getSecret('elevenlabs')
    if (shared && key) {
      const mine = await listElevenVoices(key).catch(() => [] as ElevenVoice[])
      if (!mine.some((v) => v.id === el.voiceId || v.name === shared.name)) cfg = { ...el, voiceId: await addSharedVoice(key, { ...shared, id: el.voiceId }) }
    }
  }
  const b = await bins()
  const client = await buildTts(cfg, await secretSnapshot(), b, { asr: localWhisper(settings, b) }).catch(() => null)
  if (!client) throw new Error(ttsMissingReason(cfg))
  return { client, cfg }
}

// ───────── Quét source (form + Claude) ─────────

/**
 * Cache 'motion' v2: bản cũ (v1) đo độ sáng footage 10-bit sai thang (~520 thay vì ~130) và chưa có độ nhoè / vân tay hình.
 * v3 (0.18): có thêm đường đo máy quay (rung, lia, đẩy), và nhanh hơn vì bỏ khung không cần.
 */
const MOTION_VERSION = 'v3'

/** số clip tối đa nghe lời khi quét (lần đầu mỗi clip tốn vài giây; lần sau lấy cache) */
const SCAN_SPEECH_MAX = 30
/** quét có hạn ~38 giây (lệnh MCP tự huỷ sau 60 giây) — quá hạn thì trả phần đã nghe, whisper nghe tiếp trong nền rồi cache */
const SCAN_BUDGET_MS = 38_000
/** Claude hỏi qua MCP thì danh sách dài quá đọc không nổi */
const SCAN_FILES = 400
/** màn chính và điện thoại thì phải thấy được mọi clip sẽ dùng, vì lúc dựng app đọc hết thư mục */
const SCREEN_FILES = 3000

export async function scanSource(folder: string, sheet: boolean, withSpeech = false, most = SCAN_FILES): Promise<SourceScan> {
  const deadline = Date.now() + SCAN_BUDGET_MS
  const root = resolve(folder.replace(/^~(?=$|\/)/, homedir()))
  if (!existsSync(root)) throw new Error(`Không thấy thư mục ${root}`)
  allowPath(root)
  const b = await bins()
  const scan = await scanMediaFolderDetailed(root)
  // (0.17) source là một file (bản ghi livestream) thì tên file tính theo thư mục chứa nó
  const base = scan.files[0] === root ? dirname(root) : root
  const warnings: string[] = []
  const probed = await mapLimit(scan.files.slice(0, most), 6, async (p) => probe(b, p).catch(() => null))
  const ok = probed.filter((x): x is ProbeResult => !!x && (x.kind === 'video' || x.kind === 'image' || x.kind === 'audio'))
  if (scan.files.length > most) warnings.push(`Có ${scan.files.length} file, ở đây chỉ hiện ${most} file đầu. Lúc dựng app vẫn đọc hết.`)
  if (probed.length > ok.length) warnings.push(`${probed.length - ok.length} file không đọc được.`)
  const known = await Promise.all(ok.map((x) => x.kind !== 'video' || isCached('motion', x.path, MOTION_VERSION)))
  const files: SourceScan['files'] = ok.map((x, i) => ({
    name: x.path.slice(base.length + 1) || basename(x.path),
    kind: x.kind as 'video' | 'image' | 'audio',
    ...(x.meta.duration ? { durationSec: Math.round(x.meta.duration / 1e4) / 100 } : {}),
    ...(x.meta.width ? { width: x.meta.width, height: x.meta.height } : {}),
    ...(known[i] ? {} : { fresh: true as const }),
  }))
  const totals = {
    video: files.filter((f) => f.kind === 'video').length,
    image: files.filter((f) => f.kind === 'image').length,
    audio: files.filter((f) => f.kind === 'audio').length,
    durationSec: Math.round(files.filter((f) => f.kind === 'video').reduce((a, f) => a + (f.durationSec ?? 0), 0) * 10) / 10,
  }
  if (!totals.video && !totals.image) warnings.push('Không có video/ảnh nào để dựng.')
  if (withSpeech) {
    const talk = ok.map((x, i) => ({ x, f: files[i] })).filter(({ x }) => x.kind === 'video' && x.meta.hasAudio)
    if (talk.length > SCAN_SPEECH_MAX) warnings.push(`Chỉ nghe lời ${SCAN_SPEECH_MAX}/${talk.length} clip có tiếng đầu tiên.`)
    const todo = talk.slice(0, SCAN_SPEECH_MAX)
    let closed = false
    let heard = 0
    // nghe tuần tự; quá hạn thì vòng này vẫn chạy tiếp trong nền (chỉ ghi cache), lần quét sau lấy ngay
    const all = (async () => {
      for (const { x, f } of todo) {
        const tr = await hostAsr(x.path).catch((e: Error) => {
          if (!closed) warnings.push(`Không nghe được lời ở ${f.name}: ${e.message.split('\n')[0].slice(0, 100)}`)
          return [] as TranscriptChunk[]
        })
        if (tr === null) {
          if (!closed) warnings.push('Chưa cài bộ nghe lời nói (whisper) nên không trích được lời trong clip. Mở app, vào Cài đặt, mục AI, cài ở phần «Nghe lời nói trong clip».')
          return
        }
        if (closed) continue
        f.speech = speechExcerpt(tr)
        heard++
      }
    })().catch(() => undefined)
    let timer: NodeJS.Timeout | undefined
    await Promise.race([all, new Promise<void>((r) => (timer = setTimeout(r, Math.max(0, deadline - Date.now()))))])
    clearTimeout(timer)
    closed = true
    if (heard < todo.length && !warnings.some((w) => w.startsWith('Chưa cài')))
      warnings.push(`Mới nghe lời ${heard}/${todo.length} clip (lần đầu whisper nghe chậm) — app đang nghe tiếp trong nền; gọi lại nsv_scan_source withSpeech sau 1–2 phút để có đủ. Job body "speech" tự nghe, không cần chờ.`)
  }
  const out: SourceScan = { folder: base, files, totals, warnings }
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
      await renameRetry(f.out, join(seq, `${String(i).padStart(3, '0')}.jpg`))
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
  if (!queue) throw new Error('App đang khởi động, thử lại sau vài giây.')
  return queue
}

let ready: Promise<JobQueue> | null = null
/** (0.18) clip rung chỗ nào, lia đẹp chỗ nào; có sau khi hàng đợi khởi động */
let steadyFor: ((path: string) => Promise<ClipSteady | null>) | null = null

/** chờ hàng đợi khởi động xong (giao diện / Claude gọi ngay lúc app vừa mở); lần trước khởi động hỏng → thử lại */
const q = (): Promise<JobQueue> => ready ?? (hooks ? initTemplates(hooks) : Promise.reject(new Error('App đang khởi động, thử lại sau vài giây.')))

export function initTemplates(h: TemplateHooks): Promise<JobQueue> {
  hooks = h
  // khởi động hỏng (VD tìm FFmpeg quá hạn lúc Defender quét file lần đầu) → không giữ lỗi mãi, lần gọi sau thử lại
  ready ??= startQueue(h).catch((e: unknown) => {
    ready = null
    throw e
  })
  return ready
}

/** tìm FFmpeg có thử lại: lần đầu trên Windows, Defender quét ffmpeg.exe (~80 MB, chưa ký số) có khi quá 15 giây */
async function binsPatient(): Promise<FfmpegBins> {
  for (let i = 0; ; i++) {
    try {
      return await bins()
    } catch (e) {
      if (i >= 2) throw e
      hooks?.log?.(`[templates] chưa tìm được FFmpeg (${(e as Error).message}) — thử lại`)
      await new Promise((r) => setTimeout(r, 3000))
    }
  }
}

async function startQueue(h: TemplateHooks): Promise<JobQueue> {
  hooks = h
  // (0.9.4) cách giải mã khi đo hình: clip dài chỉ giải mã khung khoá, HEVC từ ~1080p giải mã phần cứng (motionDecodePlan)
  const planFor = async (p: string, forSheet = false): Promise<ReturnType<typeof motionDecodePlan> & { durationSec: number }> => {
    const pr = await probe(await bins(), p).catch(() => null)
    const durationSec = (pr?.meta.duration ?? 0) / 1e6
    return { ...motionDecodePlan({ codec: pr?.meta.codec, width: pr?.meta.width, height: pr?.meta.height, durationSec }, process.platform, forSheet), durationSec }
  }
  const motionOf = async (p: string): Promise<MotionAnalysis | null> => {
    const b = await bins()
    return cached<MotionAnalysis>('motion', p, MOTION_VERSION, async () => {
      const pl = await planFor(p)
      return analyzeMotion(b, p, pl.step, { hwaccel: pl.hwaccel, keyframes: pl.keyframes, durationSec: pl.durationSec, camera: true })
    }).catch(() => null)
  }
  // chuyển động (cache) + lưới khung hình: chưa có cache chuyển động → gộp một lượt giải mã; có rồi → chỉ dựng lưới
  const motionSheet = async (p: string, durSec: number, out: string, signal?: AbortSignal): Promise<{ motion: MotionAnalysis | null; grid: SheetGrid | null }> => {
    const b = await bins()
    const g = gridFor(durSec)
    const pl = await planFor(p, true)
    let made = false
    const motion = await cached<MotionAnalysis>('motion', p, MOTION_VERSION, async () => {
      const m = await analyzeMotion(b, p, pl.step, { sheet: { out, ...g }, signal, hwaccel: pl.hwaccel, keyframes: pl.keyframes, durationSec: pl.durationSec || durSec, camera: true })
      made = true
      return m
    }).catch(() => null)
    if (made && existsSync(out)) return { motion, grid: g }
    if (signal?.aborted) throw new Error('Đã huỷ')
    const grid = await contactSheet(b, p, durSec, out, signal, { hwaccel: pl.hwaccel, keyframes: pl.keyframes }).catch(() => null)
    return { motion, grid }
  }
  // (0.18) clip dài: đo máy quay riêng ở vài đoạn quanh khoảnh khắc hay
  const cameraOf = async (p: string, durSec: number, ranges: [number, number][], signal?: AbortSignal): Promise<CameraAnalysis | null> => {
    const b = await bins()
    const pl = await planFor(p)
    let got: CameraAnalysis | null = null
    const all = cached<CameraAnalysis | null>('camera', p, `v1|${ranges.map((r) => r.map((v) => v.toFixed(1)).join('-')).join('|')}`, async () => {
      const parts: { from: number; cam: CameraAnalysis }[] = []
      for (const [from, to] of ranges) {
        const cam = await measureCamera(b, p, from, to - from, { signal, ...(pl.hwaccel ? { hwaccel: pl.hwaccel } : {}) })
        if (signal?.aborted) throw new Error('Đã huỷ')
        if (cam) parts.push({ from, cam })
      }
      got = mergeCamera(parts, durSec)
      if (parts.length < ranges.length) throw new Error('chưa đo đủ')
      return got
    })
    // có đoạn đo hỏng (máy đang bận, ổ tạm đầy) thì dùng tạm phần đo được, không ghi nhớ để lần sau đo lại
    return all.catch((e: unknown) => {
      if (got && !signal?.aborted) return got
      throw e
    })
  }
  // (0.18) xem trước ở tấm Source: đo từng clip một cho máy khỏi nặng; clip dài chỉ có khung khoá nên không nói được
  const one = limiter(1)
  steadyFor = async (p) => {
    const pl = await planFor(p)
    if (pl.keyframes || !pl.durationSec) return null
    const m = await one(() => motionOf(p))
    return m?.camera ? steadyOf(m.camera) : null
  }
  const seen = new Map<string, JobState>()
  // (0.17) đang dựng thì giữ màn hình sáng: máy ngủ giữa chừng là hỏng lượt, màn hình khoá thì app không bấm được trong CapCut
  let awake: number | null = null
  const stayAwake = (on: boolean): void => {
    if (on && awake === null) awake = powerSaveBlocker.start('prevent-display-sleep')
    else if (!on && awake !== null) {
      powerSaveBlocker.stop(awake)
      awake = null
    }
  }
  queue = new JobQueue({
    dataDir: join(paths.userData, 'jobs'),
    voiceDir: join(paths.userData, 'voice-ai'),
    bins: await binsPatient(),
    probe: async (p) => probe(await bins(), p),
    motion: motionOf,
    motionSheet,
    camera: cameraOf,
    eye: (clips, signal) => lookClips(visionBin(), clips, { signal }),
    prefs: prefsFor,
    claude: async () => {
      const key = await getSecret('anthropic')
      if (!key) return null
      const s = await loadSettings()
      return { apiKey: key, model: s.director?.shotModel ?? DEFAULT_DIRECTOR.shotModel }
    },
    // bộ não biên tập (chọn lời mẫu, chọn nhạc theo hook): model Claude chính trong Cài đặt AI
    brain: async () => {
      const key = await getSecret('anthropic')
      if (!key) return null
      const s = await loadSettings()
      return { apiKey: key, model: s.providers.llm.type === 'anthropic' && s.providers.llm.model ? s.providers.llm.model : DEFAULT_CLAUDE_MODEL }
    },
    brainCache: { get: (k) => cacheGet('tplbrain', k), set: (k, v) => cacheSet('tplbrain', k, v) },
    // nghe lời nói trong clip: whisper.cpp trong Cài đặt AI, cache chung với bộ não dựng ('asr2')
    asr: hostAsr,
    listen: longListener,
    loudness: segLoudness,
    tts: jobTts,
    voice: async () => (await loadSettings()).providers.tts,
    music: {
      library: async () => (await musicLibrary()).tracks,
      features: async (p) => analyzeMusic(await bins(), p),
      online: onlineMusic,
      search: (queries, needSec, mood, signal) => onlineMusic(mood, needSec, signal, queries),
    },
    sfx: async (id, pick) => nearSfx((await capcutLibrary()).sfx, id, pick)?.path ?? ensureSfx(await bins(), id),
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
    // 0.9 — thumbnail: tít vẽ bằng cửa sổ vẽ chữ ẩn (đúng dấu), Claude chọn khung, ảnh OpenAI vẽ lại
    thumbnail: async (r) => {
      const tp = thumbTitleProject(r.project.settings.aspectRatio, r.title, r.kicker, { width: r.project.settings.width, height: r.project.settings.height })
      const overlays = tp ? await rasterHost().rasterize(tp, r.signal) : []
      const s = await loadSettings()
      const secret = await secretSnapshot()
      const key = secret('anthropic')
      const res = await makePlatformThumbnail(
        { video: r.video, out: r.out, width: r.project.settings.width, height: r.project.settings.height, durationSec: ((await probeMedia(await bins(), r.video)).meta.duration ?? 0) / 1e6, note: r.note, overlays, hookSec: r.hookSec },
        { bins: await bins(), tmpDir: app.getPath('temp'), claude: key ? { apiKey: key } : null, image: thumbImageCfg(s.providers.footage.image, secret('image')), signal: r.signal, ...(r.meter ? { meter: r.meter } : {}) },
      )
      return { path: res.path, warnings: res.warnings, redrawn: res.redrawn, ...(res.imageUsd != null ? { imageUsd: res.imageUsd } : {}), ...(res.imageTokens ? { imageTokens: res.imageTokens } : {}) }
    },
    addRecent,
    // (0.17) nhãn dán: xem khung hình thu nhỏ đúng lúc dán để tránh mặt người
    stickers: async (project, projectFile, o) => {
      const { stickers } = await capcutLibrary()
      if (!stickers.length) return null
      const b = await bins()
      const size = project.settings.height > project.settings.width ? { w: 54, h: 96 } : { w: 96, h: 54 }
      const path = (a: Asset): string | null => ((p) => (existsSync(p) ? p : null))(resolveAssetPath(projectFile, a.path))
      return placeStickers(project, stickers, o, {
        view: async (sec) => stillOf(project, sec, size, { bins: b, path, signal: o.signal }).then((data) => data && { ...size, data }, () => null),
        look: (s) => stickerLook(b, s),
      })
    },
    capcutStyle: async (id) => (await capcutStyles()).find((s) => s.id === id) ?? null,
    ...(process.platform === 'win32' ? { capcut: async (project: Project, file: string, cover?: string) => sendToCapcut(project, file, await bins(), cover ? { cover } : {}) } : {}),
    // (0.17) ảnh bìa cho lệnh dựng: ghép từ các cảnh của dự án, không cần đợi xuất video, không gọi AI vẽ
    cover: async (r) => {
      const [b, key] = [await bins(), await getSecret('anthropic')]
      const path = (a: Asset): string | null => ((p) => (existsSync(p) ? p : null))(resolveAssetPath(r.projectFile, a.path))
      const { projectFile: _f, meter, signal, ...i } = r
      return makeCover(i, { bins: b, tmpDir: join(paths.cache, 'tmp'), path, rasterize: (p, s) => rasterHost().rasterize(p, s), claude: key ? { apiKey: key } : null, meter, signal })
    },
    // clip quay nghiêng (máy ghi sai hướng) → xoay thẳng trên timeline; kiểm tra có cache theo file, chỉ trên macOS
    upright: async (project, projectDir) => {
      const bin = visionBin()
      if (!bin) return []
      return uprightProject(project, (p, kind, dur) => cached<UprightCheck>('upright', p, 'v1', () => lookUpright(bin, p, kind, dur)), projectDir)
    },
    // ghi chú «thiếu cảnh, tìm và chèn» → chỉ nguồn AI (Seedance → ảnh OpenAI), trần theo Cài đặt → Ảnh và nhạc
    aiFootage: async () => {
      const s = await loadSettings()
      const secret = await secretSnapshot()
      const set = await buildProviders(s, secret, await bins(), [])
      // ảnh OpenAI chính hãng mà chưa dán khoá → bỏ (máy chủ tự chạy thì có thể không cần khoá)
      const img = s.providers.footage.image
      const noKey = img.type === 'openai-compatible' && /api\.openai\.com/.test(img.baseUrl) && !secret('image')
      const footage = aiOnlySources(set.footage).filter((c) => !(noKey && c.id.startsWith('ai-image:')))
      return footage.length ? { footage, maxAi: s.providers.footage.seedance?.maxPerRun ?? 6 } : null
    },
    onEvent: (s) => {
      h.touch?.()
      if (s.outDir) allowPath(s.outDir)
      h.broadcast(IPC.jobsEvent, s)
      const was = seen.get(s.id)
      const n = noticeOf(was, s)
      // điện thoại chỉ biết những lượt gửi từ điện thoại
      const far = s.job.origin === 'phone' ? noticeFar(was, s) : null
      if (far) h.notifyPhone?.(s.id, far)
      seen.set(s.id, s)
      stayAwake([...seen.values()].some((x) => x.status === 'running'))
      if (n) h.notify?.(n)
    },
    log: h.log,
  })
  await queue.init()
  return queue
}

/** (0.10) đường nhận lệnh từ điện thoại */
export const phoneDeps = (log?: (m: string) => void): PhoneDeps => ({
  submit,
  list: async (n) => (await q()).list(n),
  cancel: async (id) => (await q()).cancel(id),
  retryVoice: async (id) => (await q()).retryVoice(id),
  scan: async (folder) => {
    const r = await scanSource(folder, false, false, SCREEN_FILES)
    return { video: r.totals.video, image: r.totals.image, files: sourceFiles(r) }
  },
  picture: async (shot, width) => {
    const f = await thumbFile(bins, shot.path, shot.sec, width)
    return f ? readFile(f) : null
  },
  touch: () => hooks?.touch?.(),
  log,
})

/** (0.13) thư mục đổi tên / chuyển chỗ / ổ đĩa chưa cắm: báo ngay lúc bấm, đừng lặng lẽ dựng ra video toàn thẻ chữ */
function checkFolders(job: TemplateJobInput): void {
  const all = Array.isArray(job?.sourceFolders) ? job.sourceFolders : []
  if (all.length && !all.some((f) => existsSync(f))) throw new Error(`Không thấy thư mục source ${all.map((f) => `«${f}»`).join(', ')}. Có thể đã đổi tên, chuyển chỗ hoặc ổ đĩa chưa cắm. Bạn chọn lại thư mục nhé.`)
}

async function submit(input: TemplateJobInput): Promise<JobState> {
  hooks?.touch?.()
  checkFolders(input)
  return (await q()).submit(input)
}

// ───────── Cổng điều khiển (Claude qua MCP) ─────────

const handlers: ControlHandlers = {
  async status() {
    const [settings, secret, info] = await Promise.all([loadSettings(), secretSnapshot(), musicLibrary().catch(() => null)])
    const tts = settings.providers.tts
    const vi = tts.type === 'system' ? viVoices(await listSystemVoices().catch(() => [])) : 1
    const problem = ttsProblem(tts, ttsKeys(secret), vi)
    return {
      app: APP_NAME,
      version: app.getVersion(),
      claude: !!secret('anthropic'),
      speech: settings.providers.asr.type === 'whisper-cpp' && !!settings.providers.asr.binaryPath && !!settings.providers.asr.modelPath,
      tts: { engine: tts.type, voice: ttsLabel(tts), ok: !problem, ...(problem ? { problem } : {}) },
      music: { tracks: info?.tracks.length ?? 0, byMood: info?.byMood ?? (Object.fromEntries(MOODS.map((m) => [m.id, 0])) as Record<MusicMood, number>), online: settings.musicLibrary?.online ?? true },
      capcutStyles: [...(await capcutStyles().catch(() => [])), ...PRESETS.map((x) => x.style)].map((x) => ({ id: x.id, name: x.name, kind: x.kind, ...(x.form ? { form: x.form } : {}) })),
      jobs: (await q()).busy,
      outDir: await outDir(),
    }
  },
  scanSource: (p) => scanSource(p.folder, p.sheet, p.withSpeech),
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
    const keys = ttsKeys(secret)
    const vn = (engine: 'viettel' | 'vbee', list: VnVoice[]): void => {
      for (const v of list) {
        const style = v.label.split(' · ')[1]
        const name = `${v.label.split(' — ')[0]}${style ? ` (${style})` : ''}`
        if ((!p.region || p.region === v.region) && (!p.search || v.label.toLowerCase().includes(p.search.toLowerCase()))) out.push({ engine, id: v.value, name, region: v.region, gender: v.gender, source: engine })
      }
    }
    if (keys.viettel) vn('viettel', VIETTEL_VOICES)
    if (keys.vbee) {
      const list = (await vbeeList()).voices
      for (const v of list) {
        const sweet = await sweetMark(v)
        const style = [sweet ? 'ngọt, trẻ' : '', v.style ?? ''].filter(Boolean).join(', ')
        const name = `${v.label.split(' — ')[0]}${style ? ` (${style})` : ''}`
        if ((!p.region || p.region === v.region) && (!p.search || `${v.label} ${sweet ? 'ngọt trẻ' : ''}`.toLowerCase().includes(p.search.toLowerCase())))
          out.push({ engine: 'vbee', id: v.value, name, region: v.region, gender: v.gender, source: v.ownership === 'PERSONAL' ? 'vbee-personal' : 'vbee', ...(v.demo ? { previewUrl: v.demo } : {}) })
      }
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

/** app chắc chắn thoát (will-quit): dừng job đang chạy, giữ trạng thái để lần mở sau chạy lại */
export function stopJobs(): void {
  queue?.shutdown()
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
  ipcMain.handle(IPC.jobsRetryVoice, async (_e, id: string) => (await q()).retryVoice(String(id)))
  ipcMain.handle(IPC.jobsToCapcut, async (_e, id: string) => (await q()).toCapcut(String(id)))
  ipcMain.handle(IPC.jobsScanSource, (_e, folder: string) => scanSource(folder, false, false, SCREEN_FILES))
  ipcMain.handle(IPC.jobsSteady, async (_e, path: string) => {
    await q()
    return (await steadyFor?.(String(path)).catch(() => null)) ?? null
  })
  ipcMain.handle(IPC.jobsReadScript, (_e, path: string) => readHookScript(String(path)))
  ipcMain.handle(IPC.jobsReadText, (_e, path: string) => readPlainScript(String(path)))
  ipcMain.handle(IPC.jobsFilterSource, async (_e, folders: string[], hook?: string) => {
    const fs = (Array.isArray(folders) ? folders : []).map(String).filter(Boolean).slice(0, 20)
    if (!fs.length) return []
    return (await q()).filterSource(fs, typeof hook === 'string' ? hook : undefined)
  })
  const previews = new Map<string, AbortController>()
  ipcMain.handle(IPC.jobsPreview, async (e, runId: string, job: TemplateJobInput) => {
    checkFolders(job)
    const ctrl = new AbortController()
    const id = String(runId)
    previews.set(id, ctrl)
    try {
      return await (await q()).preview(job, { signal: ctrl.signal, say: (progress, message) => void (e.sender.isDestroyed() || e.sender.send(IPC.jobsPreviewProgress, { runId: id, progress, message } satisfies JobPlanProgress)) })
    } finally {
      previews.delete(id)
    }
  })
  ipcMain.handle(IPC.jobsPreviewCancel, (_e, runId: string) => void previews.get(String(runId))?.abort())
  ipcMain.handle(IPC.voiceElevenList, (_e, q: ElevenListQuery) => elevenList(q ?? {}))
  ipcMain.handle(IPC.voiceVbeeList, (_e, q?: { refresh?: boolean }) => vbeeList(q ?? {}))
  ipcMain.handle(IPC.voiceDemo, (_e, url: string) => voiceDemo(String(url)))
  ipcMain.handle(IPC.voiceDemoTraits, (_e, url: string) => demoTraits(String(url)))
  ipcMain.handle(IPC.voiceFileTraits, (_e, path: string) => fileTraits(String(path)))
  ipcMain.handle(IPC.voiceElevenAdd, (_e, v: { ownerId: string; id: string; name: string }) => elevenAdd(v))
  ipcMain.handle(IPC.musicLibList, (_e, refresh?: boolean) => musicLibrary(!!refresh))
  // (0.9.3) nhạc nền đã nhập → tự lưu vào Kho nhạc của app
  ipcMain.handle(IPC.musicLibSave, async (_e, files: string[]) => {
    const r = await copyIntoLibrary((Array.isArray(files) ? files : []).map(String), musicDir())
    if (r.saved.length) {
      allowPath(musicDir())
      lib = null // quét lại lần tới
    }
    return r
  })
  ipcMain.handle(IPC.musicLibRemove, async (_e, file: string) => {
    const f = String(file)
    if (!insideDir(f, musicDir())) return false
    await shell.trashItem(f)
    await shell.trashItem(`${f}.license.json`).catch(() => undefined)
    if (lib) {
      lib.tracks = lib.tracks.filter((t) => t.path !== f)
      lib.byMood = moodCounts(lib.tracks)
    }
    return true
  })
  ipcMain.handle(IPC.musicLibSetMood, async (_e, path: string, mood: MusicMood | null) => {
    await setTrackMood(path, mood)
    if (lib) {
      const t = lib.tracks.find((x) => x.path === path)
      if (t && mood) Object.assign(t, { mood, manual: true })
      else if (t) Object.assign(t, { mood: topMood(t.scores), manual: false })
      lib.byMood = moodCounts(lib.tracks)
    }
  })
  ipcMain.handle(IPC.capcutOpen, () => openCapcut())
  ipcMain.handle(IPC.capcutDrafts, () => capcutDrafts())
  ipcMain.handle(IPC.capcutStyles, () => capcutStyles())
  ipcMain.handle(IPC.capcutLearn, (_e, r: CapcutLearnRequest) =>
    learnCapcutStyle({ drafts: (Array.isArray(r?.drafts) ? r.drafts : []).map(String), name: String(r?.name ?? ''), kind: r?.kind === 'beauty' ? 'beauty' : 'knowledge' }),
  )
  ipcMain.handle(IPC.capcutStyleRemove, (_e, id: string) => removeCapcutStyle(String(id)))
  ipcMain.handle(IPC.capcutStyleRename, (_e, id: string, name: string) => renameCapcutStyle(String(id), String(name ?? '')))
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
